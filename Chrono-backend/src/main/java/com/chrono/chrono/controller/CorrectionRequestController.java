package com.chrono.chrono.controller;

import com.chrono.chrono.security.CompanyScope;
import com.chrono.chrono.dto.AdminCorrectionRequestDTO;
import com.chrono.chrono.dto.CorrectionGroupSubmission;
import com.chrono.chrono.dto.CorrectionImpactDTO;
import com.chrono.chrono.dto.CorrectionRequest;
import com.chrono.chrono.entities.User;
import com.chrono.chrono.repositories.RoleRepository;
import com.chrono.chrono.repositories.UserRepository;
import com.chrono.chrono.services.CorrectionRequestService;
import com.chrono.chrono.services.UserPermissionService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import java.security.Principal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;
import java.util.Collections;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/correction")
public class CorrectionRequestController {

    private static final Logger logger = LoggerFactory.getLogger(CorrectionRequestController.class);

    @Autowired
    private RoleRepository roleRepository;

    @Autowired
    private UserRepository userRepo;

    @Autowired
    private CorrectionRequestService correctionRequestService;

    @Autowired
    private UserPermissionService userPermissionService;

    @PostMapping("/create")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<?> createCorrectionRequest(
            @RequestParam String username,
            @RequestParam @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) LocalDate requestDate,
            @RequestParam @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE_TIME) LocalDateTime desiredTimestamp,
            @RequestParam String desiredPunchType,
            @RequestParam String reason,
            @RequestParam(required = false) Long targetEntryId,
            Principal principal
    ) {
        if (!principal.getName().equals(username)) {
             var requestingUser = correctionRequestService.getUserRepo().findByUsername(principal.getName())
                .orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(HttpStatus.UNAUTHORIZED, "Anfragender Benutzer nicht gefunden."));
            var targetUser = correctionRequestService.getUserRepo().findByUsername(username)
                .orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(HttpStatus.NOT_FOUND, "Zielbenutzer nicht gefunden."));

            boolean isSuperAdmin = requestingUser.getRoles().stream().anyMatch(r -> r.getRoleName().equals("ROLE_SUPERADMIN"));
            boolean isAdminOfSameCompany = false;
            if (requestingUser.getRoles().stream().anyMatch(r -> r.getRoleName().equals("ROLE_ADMIN"))) {
                if (CompanyScope.companyFor(requestingUser) != null && targetUser.getCompany() != null &&
                    CompanyScope.companyFor(requestingUser).getId().equals(targetUser.getCompany().getId())) {
                    isAdminOfSameCompany = true;
                }
            }
            if (!isSuperAdmin && !isAdminOfSameCompany) {
                 return ResponseEntity.status(HttpStatus.FORBIDDEN)
                        .body(Map.of("message", "Sie dürfen keine Korrekturanträge für andere Benutzer erstellen."));
            }
        }

        try {
            CorrectionRequest createdRequest = correctionRequestService.createCorrectionRequest(
                    username,
                    targetEntryId,
                    desiredTimestamp,
                    desiredPunchType,
                    reason,
                    requestDate
            );
            return ResponseEntity.status(HttpStatus.CREATED).body(createdRequest);
        } catch (DateTimeParseException e) {
            logger.warn("Fehler beim Parsen des Datums/Zeit für Korrekturantrag von {}: {}", username, e.getMessage());
            return ResponseEntity.badRequest().body(Map.of("message", "Ungültiges Datums- oder Zeitformat. Erwartet: yyyy-MM-dd für requestDate, yyyy-MM-dd'T'HH:mm:ss für desiredTimestamp."));
        } catch (IllegalArgumentException e) {
            logger.warn("Ungültiges Argument beim Erstellen des Korrekturantrags für {}: {}", username, e.getMessage());
            return ResponseEntity.badRequest().body(Map.of("message", e.getMessage()));
        } catch (RuntimeException e) {
            logger.error("Fehler beim Erstellen des Korrekturantrags für {}: {}", username, e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(Map.of("message", "Interner Fehler beim Erstellen des Antrags."));
        }
    }

    @PostMapping("/create-group")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<?> createCorrectionGroup(@RequestBody CorrectionGroupSubmission submission, Principal principal) {
        if (submission.username() == null || submission.username().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Der Benutzername fehlt."));
        }
        try {
            if (!canAccessUserRecords(principal, submission.username())) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN)
                        .body(Map.of("message", "Sie dürfen keine Korrekturanträge für andere Benutzer erstellen."));
            }
            return ResponseEntity.status(HttpStatus.CREATED).body(correctionRequestService.createGroup(submission));
        } catch (ResponseStatusException exception) {
            return ResponseEntity.status(exception.getStatusCode()).body(Map.of("message", exception.getReason()));
        } catch (AccessDeniedException | SecurityException exception) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("message", exception.getMessage()));
        } catch (IllegalArgumentException exception) {
            return ResponseEntity.badRequest().body(Map.of("message", exception.getMessage()));
        }
    }


    @GetMapping("/all")
    @PreAuthorize("hasRole('ADMIN') or hasRole('SUPERADMIN')")
    public ResponseEntity<List<AdminCorrectionRequestDTO>> getAllPendingRequests(Principal principal) {
        String principalName = principal != null ? principal.getName() : null;
        if (principalName == null) {
            Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
            if (authentication != null && authentication.isAuthenticated()) {
                principalName = authentication.getName();
            }
        }

        if (principalName == null || principalName.isBlank()) {
            logger.warn("Korrekturanträge konnten nicht geladen werden: kein authentifizierter Benutzer im SecurityContext.");
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Collections.emptyList());
        }

        try {
            User currentUser = userRepo.findByUsername(principalName)
                    .orElseThrow(() -> new SecurityException("Authentifizierter Benutzer nicht in der Datenbank gefunden."));
            userPermissionService.assertPageAccess(
                    currentUser,
                    UserPermissionService.PAGE_ADMIN_DASHBOARD,
                    UserPermissionService.ACCESS_VIEW,
                    "Keine Berechtigung für das Admin-Dashboard."
            );

            List<AdminCorrectionRequestDTO> requests;

            // KORREKTUR: Verwendet jetzt die korrekte Methode .getRoles()
            boolean isSuperAdmin = currentUser.getRoles().stream()
                    .anyMatch(role -> "ROLE_SUPERADMIN".equals(role.getRoleName()));

            if (isSuperAdmin && CompanyScope.selection() == null) {
                requests = correctionRequestService.getAllRequestsForAdminDashboard();
            } else {
                if (CompanyScope.companyFor(currentUser) == null) {
                    return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Collections.emptyList());
                }
                requests = correctionRequestService.getRequestsByCompanyForAdminDashboard(CompanyScope.companyFor(currentUser).getId());
            }

            return ResponseEntity.ok(requests);

        } catch (AccessDeniedException | SecurityException ex) {
            logger.warn("Sicherheitsverletzung beim Abrufen aller Korrekturanträge durch {}: {}", principalName, ex.getMessage());
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Collections.emptyList());
        } catch (Exception e) {
            logger.error("Fehler beim Abrufen aller Korrekturanträge durch {}: {}", principalName, e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(Collections.emptyList());
        }
    }
    @GetMapping("/my")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<?> getMyRequests(
            Principal principal,
            @RequestParam(value = "username", required = false) String requestedUsername
    ) {
        String effectivePrincipal = principal != null ? principal.getName() : null;
        String effectiveUsername = (requestedUsername != null && !requestedUsername.isBlank())
                ? requestedUsername.trim()
                : effectivePrincipal;

        if (effectiveUsername == null) {
            logger.warn("Korrekturanträge konnten nicht geladen werden: kein authentifizierter Benutzer oder Benutzername.");
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Kein authentifizierter Benutzer vorhanden."));
        }

        if (effectivePrincipal != null && !effectivePrincipal.equals(effectiveUsername)) {
            logger.warn("Benutzer {} versuchte auf Korrekturanträge von {} zuzugreifen, Zugriff verweigert.",
                    effectivePrincipal, effectiveUsername);
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("message", "Sie dürfen nur Ihre eigenen Korrekturanträge abrufen."));
        }

        try {
            List<CorrectionRequest> requests = correctionRequestService.getRequestsForUser(effectiveUsername);
            return ResponseEntity.ok(requests);
        } catch (RuntimeException e) {
            logger.error("Fehler beim Abrufen der Korrekturanträge für {}: {}", effectiveUsername, e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("message", "Benutzer oder Korrekturanträge nicht gefunden."));
        }
    }

    // Add this new method inside the CorrectionRequestController class

    @GetMapping("/user/{username}")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<List<CorrectionRequest>> getRequestsForUser(@PathVariable String username, Principal principal) {
        if (!canAccessUserRecords(principal, username)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }
        return ResponseEntity.ok(correctionRequestService.getRequestsForUser(username));
    }

    private boolean canAccessUserRecords(Principal principal, String targetUsername) {
        if (principal == null || targetUsername == null || targetUsername.isBlank()) {
            return false;
        }
        User requester = userRepo.findByUsername(principal.getName())
                .orElseThrow(() -> new SecurityException("Authentifizierter Benutzer nicht in der Datenbank gefunden."));
        User target = userRepo.findByUsername(targetUsername)
                .orElseThrow(() -> new SecurityException("Zielbenutzer nicht in der Datenbank gefunden."));
        CompanyScope.requireTarget(target);
        if (requester.getUsername().equals(target.getUsername())) {
            return true;
        }
        if (hasRole(requester, "ROLE_SUPERADMIN")) {
            return true;
        }
        return hasRole(requester, "ROLE_ADMIN")
                && CompanyScope.companyFor(requester) != null
                && target.getCompany() != null
                && CompanyScope.companyFor(requester).getId().equals(target.getCompany().getId());
    }

    private boolean hasRole(User user, String roleName) {
        return user != null && user.getRoles() != null && user.getRoles().stream()
                .anyMatch(role -> roleName.equals(role.getRoleName()));
    }

    @GetMapping("/{id}/impact")
    @PreAuthorize("isAuthenticated()")
    public CorrectionImpactDTO getImpact(@PathVariable Long id, Principal principal) {
        return correctionRequestService.getImpact(id, principal.getName());
    }

    @PostMapping("/approve/{id}")
    @PreAuthorize("hasRole('ADMIN') or hasRole('SUPERADMIN')")
    public ResponseEntity<?> approveRequest(
            @PathVariable Long id,
            @RequestParam(required = false) String comment,
            @RequestParam(required = false) String revision,
            Principal principal
    ) {
        try {
            User currentUser = userRepo.findByUsername(principal.getName())
                    .orElseThrow(() -> new SecurityException("Authentifizierter Benutzer nicht in der Datenbank gefunden."));
            userPermissionService.assertPageAccess(
                    currentUser,
                    UserPermissionService.PAGE_ADMIN_DASHBOARD,
                    UserPermissionService.ACCESS_MANAGE,
                    "Keine Berechtigung für Änderungen im Admin-Dashboard."
            );
            CorrectionRequest approvedRequest = revision == null
                    ? correctionRequestService.approveRequest(id, comment, principal.getName())
                    : correctionRequestService.approveRequest(id, comment, principal.getName(), revision);
            return ResponseEntity.ok(approvedRequest);
        } catch (AccessDeniedException | SecurityException e) {
            logger.warn("Sicherheitsverletzung beim Genehmigen des Korrekturantrags ID {} durch {}: {}", id, principal.getName(), e.getMessage());
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("message", e.getMessage()));
        } catch (ResponseStatusException e) {
            return ResponseEntity.status(e.getStatusCode()).body(Map.of("message", e.getReason()));
        } catch (RuntimeException e) {
            logger.error("Fehler beim Genehmigen des Korrekturantrags ID {} durch {}: {}", id, principal.getName(), e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(Map.of("message", e.getMessage()));
        }
    }


    @PostMapping("/deny/{id}")
    @PreAuthorize("hasRole('ADMIN') or hasRole('SUPERADMIN')")
    public ResponseEntity<?> denyRequest(
            @PathVariable Long id,
            @RequestParam(required = false) String comment,
            Principal principal
    ) {
         try {
            User currentUser = userRepo.findByUsername(principal.getName())
                    .orElseThrow(() -> new SecurityException("Authentifizierter Benutzer nicht in der Datenbank gefunden."));
            userPermissionService.assertPageAccess(
                    currentUser,
                    UserPermissionService.PAGE_ADMIN_DASHBOARD,
                    UserPermissionService.ACCESS_MANAGE,
                    "Keine Berechtigung für Änderungen im Admin-Dashboard."
            );
            CorrectionRequest deniedRequest = correctionRequestService.denyRequest(id, comment, principal.getName());
            return ResponseEntity.ok(deniedRequest);
        } catch (AccessDeniedException | SecurityException e) {
            logger.warn("Sicherheitsverletzung beim Ablehnen des Korrekturantrags ID {} durch {}: {}", id, principal.getName(), e.getMessage());
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("message", e.getMessage()));
        } catch (RuntimeException e) {
            logger.error("Fehler beim Ablehnen des Korrekturantrags ID {} durch {}: {}", id, principal.getName(), e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(Map.of("message", e.getMessage()));
        }
    }
}
