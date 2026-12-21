package com.chrono.chrono.controller;

import com.chrono.chrono.security.CompanyScope;
import com.chrono.chrono.dto.DailyTimeSummaryDTO;
import com.chrono.chrono.dto.TimePeriodSummaryDTO;
import com.chrono.chrono.dto.TimeTrackingEntryDTO;
import com.chrono.chrono.dto.TimeTrackingImportRowDTO;
import com.chrono.chrono.entities.User;
import com.chrono.chrono.repositories.UserRepository;
import com.chrono.chrono.services.TimeTrackingService;
import com.chrono.chrono.services.UserPermissionService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import java.security.Principal;
import java.time.LocalDate;
import java.util.*;
import java.util.stream.Collectors;

@RestController
@RequestMapping("/api/admin/timetracking")
public class AdminTimeTrackingController {

    private static final Logger logger = LoggerFactory.getLogger(AdminTimeTrackingController.class);

    @Autowired
    private UserRepository userRepository;
    @Autowired
    private TimeTrackingService timeTrackingService;

    @Autowired
    private UserPermissionService userPermissionService;

    @GetMapping("/all-summaries")
    @PreAuthorize("hasRole('ADMIN') or hasRole('SUPERADMIN')")
    public ResponseEntity<?> getAllTimeTrackSummaries(Principal principal) {
        User adminUser = userRepository.findByUsername(principal.getName())
                .orElseThrow(() -> new RuntimeException("Admin not found: " + principal.getName()));
        userPermissionService.assertPageAccess(
                adminUser,
                UserPermissionService.PAGE_ADMIN_DASHBOARD,
                UserPermissionService.ACCESS_VIEW,
                "Keine Berechtigung für das Admin-Dashboard."
        );
        Long adminCompanyId = (CompanyScope.companyFor(adminUser) != null) ? CompanyScope.companyFor(adminUser).getId() : null;
        boolean isSuperAdmin = CompanyScope.isUnrestrictedSuperAdmin(adminUser);

        List<User> usersToList;
        if (isSuperAdmin) {
            usersToList = userRepository.findTimeOverviewUsersDeletedFalse();
        } else if (adminCompanyId != null) {
            usersToList = userRepository.findTimeOverviewUsersByCompanyIdAndDeletedFalse(adminCompanyId);
        } else {
            logger.warn("Admin {} has no company assigned. Denying time summaries.", principal.getName());
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("message", "Admin has no company assigned."));
        }
        List<DailyTimeSummaryDTO> result = usersToList.stream()
                .flatMap(u -> timeTrackingService.getUserHistory(u.getUsername()).stream())
                .sorted(Comparator.comparing(DailyTimeSummaryDTO::getUsername).thenComparing(DailyTimeSummaryDTO::getDate).reversed())
                .collect(Collectors.toList());
        return ResponseEntity.ok(result);
    }

    @PostMapping("/import")
    @PreAuthorize("hasRole('ADMIN') or hasRole('SUPERADMIN')")
    public ResponseEntity<?> importTimestamps(@RequestParam("file") MultipartFile file, Principal principal) {
        String contentType = file.getContentType();
        if (file.isEmpty() || contentType == null ||
            (!contentType.equals("application/vnd.ms-excel") &&
             !contentType.equals("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") &&
             !contentType.equals("application/CDFV2"))) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(Map.of("error", "Ungültiger Dateityp oder leere Datei. Erhaltener Typ: " + contentType));
        }
        try {
            User currentUser = userRepository.findByUsername(principal.getName())
                    .orElseThrow(() -> new RuntimeException("Admin user not found: " + principal.getName()));
            boolean isSuperAdmin = CompanyScope.isUnrestrictedSuperAdmin(currentUser);
            if (!isSuperAdmin && CompanyScope.companyFor(currentUser) == null) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "Admin has no company assigned."));
            }
            Long companyIdForImport = isSuperAdmin ? null : CompanyScope.companyFor(currentUser).getId();
            Map<String, Object> importResult = timeTrackingService.importTimeTrackingFromExcel(file.getInputStream(), companyIdForImport);
            
            List<?> errors = (List<?>) importResult.getOrDefault("errorMessages", Collections.emptyList());
            if (!errors.isEmpty()) {
                 importResult.put("message", "Import mit Fehlern abgeschlossen.");
                return ResponseEntity.status(HttpStatus.UNPROCESSABLE_ENTITY).body(importResult);
            }
            importResult.put("message", "Stempelzeiten erfolgreich importiert/aktualisiert.");
            return ResponseEntity.ok(importResult);
        } catch (Exception e) {
            logger.error("Fehler beim Import der Stempelzeiten: " + e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(Map.of("error", "Fehler beim Import: " + e.getMessage()));
        }
    }

    @PostMapping("/import/json")
    @PreAuthorize("hasRole('ADMIN') or hasRole('SUPERADMIN')")
    public ResponseEntity<?> importTimestampsJson(@RequestBody List<TimeTrackingImportRowDTO> rows, Principal principal) {
        try {
            User currentUser = userRepository.findByUsername(principal.getName())
                    .orElseThrow(() -> new RuntimeException("Admin user not found: " + principal.getName()));
            boolean isSuperAdmin = CompanyScope.isUnrestrictedSuperAdmin(currentUser);
            if (!isSuperAdmin && CompanyScope.companyFor(currentUser) == null) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "Admin has no company assigned."));
            }
            Long companyIdForImport = isSuperAdmin ? null : CompanyScope.companyFor(currentUser).getId();
            Map<String, Object> importResult = timeTrackingService.importTimeTrackingFromRows(rows, companyIdForImport);

            List<?> errors = (List<?>) importResult.getOrDefault("errorMessages", Collections.emptyList());
            if (!errors.isEmpty()) {
                importResult.put("message", "Import mit Fehlern abgeschlossen.");
                return ResponseEntity.status(HttpStatus.UNPROCESSABLE_ENTITY).body(importResult);
            }
            importResult.put("message", "Stempelzeiten erfolgreich importiert/aktualisiert.");
            return ResponseEntity.ok(importResult);
        } catch (Exception e) {
            logger.error("Fehler beim JSON-Import der Stempelzeiten: " + e.getMessage(), e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(Map.of("error", "Fehler beim Import: " + e.getMessage()));
        }
    }

    @PostMapping("/rebuild-balances")
    @PreAuthorize("hasRole('ADMIN') or hasRole('SUPERADMIN')")
    public ResponseEntity<String> rebuildBalances(Principal principal) {
        User adminUser = userRepository.findByUsername(principal.getName()).orElseThrow();
        boolean isSuperAdmin = CompanyScope.isUnrestrictedSuperAdmin(adminUser);
        if (!isSuperAdmin) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body("Nur SUPERADMIN darf alle Salden neu berechnen.");
        }
        timeTrackingService.rebuildAllUserBalancesOnce();
        return ResponseEntity.accepted().body("Balance-Rebuild erfolgreich angestoßen.");
    }

    @GetMapping("/admin/weekly-balance")
    @PreAuthorize("hasRole('ADMIN') or hasRole('SUPERADMIN')")
    public ResponseEntity<?> getAdminWeeklyBalances(@RequestParam String monday, Principal principal) {
        LocalDate mondayDate = LocalDate.parse(monday);
        User adminUser = userRepository.findByUsername(principal.getName()).orElseThrow();
        userPermissionService.assertPageAccess(
                adminUser,
                UserPermissionService.PAGE_ADMIN_DASHBOARD,
                UserPermissionService.ACCESS_VIEW,
                "Keine Berechtigung für das Admin-Dashboard."
        );
        boolean isSuperAdmin = CompanyScope.isUnrestrictedSuperAdmin(adminUser);
        List<User> usersToList;
        if (isSuperAdmin) {
            usersToList = userRepository.findTimeOverviewUsersDeletedFalse();
        } else if (CompanyScope.companyFor(adminUser) != null) {
            usersToList = userRepository.findTimeOverviewUsersByCompanyIdAndDeletedFalse(CompanyScope.companyFor(adminUser).getId());
        } else {
            logger.warn("Admin {} has no company assigned. Denying weekly balances.", principal.getName());
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("message", "Admin has no company assigned."));
        }
        if (usersToList.isEmpty()) {
            return ResponseEntity.ok(Collections.emptyList());
        }
        List<Map<String, Object>> result = usersToList.stream().map(u -> {
            Map<String, Object> entry = new HashMap<>();
            entry.put("username", u.getUsername());
            entry.put("weeklyBalance", timeTrackingService.getWeeklyBalance(u, mondayDate));
            entry.put("isHourly", u.getIsHourly());
            entry.put("color", u.getColor());
            return entry;
        }).collect(Collectors.toList());
        return ResponseEntity.ok(result);
    }

    @GetMapping("/admin/tracking-balances")
    @PreAuthorize("hasRole('ADMIN') or hasRole('SUPERADMIN')")
    public ResponseEntity<?> getAllCurrentTrackingBalances(Principal principal) {
        User adminUser = userRepository.findByUsername(principal.getName()).orElseThrow();
        userPermissionService.assertPageAccess(
                adminUser,
                UserPermissionService.PAGE_ADMIN_DASHBOARD,
                UserPermissionService.ACCESS_VIEW,
                "Keine Berechtigung für das Admin-Dashboard."
        );
        boolean isSuperAdmin = CompanyScope.isUnrestrictedSuperAdmin(adminUser);
        List<User> usersToList;
        if (isSuperAdmin) {
            usersToList = userRepository.findTimeOverviewUsersDeletedFalse();
        } else if (CompanyScope.companyFor(adminUser) != null) {
            usersToList = userRepository.findTimeOverviewUsersByCompanyIdAndDeletedFalse(CompanyScope.companyFor(adminUser).getId());
        } else {
            logger.warn("Admin {} has no company assigned. Denying tracking balances.", principal.getName());
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("message", "Admin has no company assigned."));
        }
        if (usersToList.isEmpty()) {
            return ResponseEntity.ok(Collections.emptyList());
        }
        List<Map<String, Object>> result = usersToList.stream().map(u -> {
            Map<String, Object> entry = new HashMap<>();
            entry.put("username", u.getUsername());
            entry.put("trackingBalance", u.getTrackingBalanceInMinutes());
            entry.put("isHourly", u.getIsHourly());
            entry.put("color", u.getColor());
            return entry;
        }).collect(Collectors.toList());
        return ResponseEntity.ok(result);
    }

    @GetMapping("/admin/period-summary")
    @PreAuthorize("hasRole('ADMIN') or hasRole('SUPERADMIN')")
    public ResponseEntity<?> getAdminPeriodSummaries(
            @RequestParam @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) LocalDate startDate,
            @RequestParam @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) LocalDate endDate,
            @RequestParam(required = false) String username,
            Principal principal
    ) {
        User adminUser = userRepository.findByUsername(principal.getName()).orElseThrow();
        userPermissionService.assertPageAccess(
                adminUser,
                UserPermissionService.PAGE_ADMIN_DASHBOARD,
                UserPermissionService.ACCESS_VIEW,
                "Keine Berechtigung fÃ¼r das Admin-Dashboard."
        );
        boolean isSuperAdmin = CompanyScope.isUnrestrictedSuperAdmin(adminUser);
        List<User> usersToList;
        if (isSuperAdmin) {
            usersToList = userRepository.findTimeOverviewUsersDeletedFalse();
        } else if (CompanyScope.companyFor(adminUser) != null) {
            usersToList = userRepository.findTimeOverviewUsersByCompanyIdAndDeletedFalse(CompanyScope.companyFor(adminUser).getId());
        } else {
            logger.warn("Admin {} has no company assigned. Denying period summaries.", principal.getName());
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("message", "Admin has no company assigned."));
        }

        if (username != null && !username.isBlank()) {
            usersToList = usersToList.stream().filter(user -> username.equals(user.getUsername())).toList();
            if (usersToList.isEmpty()) return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("message", "Die Person ist in dieser Zeitübersicht nicht verfügbar."));
        }
        try {
            return ResponseEntity.ok(timeTrackingService.getDashboardPeriodSummaries(usersToList, startDate, endDate));
        } catch (IllegalArgumentException error) {
            return ResponseEntity.badRequest().body(Map.of("message", error.getMessage()));
        }
    }

    @PutMapping("/editDay/{targetUsername}/{date}")
    @PreAuthorize("hasRole('ADMIN') or hasRole('SUPERADMIN')")
    public ResponseEntity<?> editDayTimeEntries(
            @PathVariable String targetUsername,
            @PathVariable @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestBody List<TimeTrackingEntryDTO> updatedEntries, Principal principal) {
        try {
            String adminUsername = principal.getName();
            User adminUser = userRepository.findByUsername(adminUsername).orElseThrow();
            userPermissionService.assertPageAccess(
                    adminUser,
                    UserPermissionService.PAGE_ADMIN_DASHBOARD,
                    UserPermissionService.ACCESS_MANAGE,
                    "Keine Berechtigung für Änderungen im Admin-Dashboard."
            );
            User targetUser = userRepository.findByUsername(targetUsername).orElseThrow(() -> new RuntimeException("Zielbenutzer nicht gefunden."));
            if (targetUser.getRoles().stream().anyMatch(role -> "ROLE_SUPERADMIN".equals(role.getRoleName()))) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("message", "Superadmin-Konten werden nicht in operativen Zeitübersichten verwaltet."));
            }

            if (!CompanyScope.isUnrestrictedSuperAdmin(adminUser) &&
                (CompanyScope.companyFor(adminUser) == null || targetUser.getCompany() == null || !CompanyScope.companyFor(adminUser).getId().equals(targetUser.getCompany().getId()))) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("message", "Admin kann keine Benutzer anderer Firmen bearbeiten."));
            }
            String result = timeTrackingService.updateDayTimeEntries(targetUsername, date.toString(), updatedEntries, adminUsername);
            return ResponseEntity.ok(Map.of("message", result));
        } catch (SecurityException ex) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("message", ex.getMessage()));
        } catch (IllegalArgumentException ex) {
            logger.warn("IllegalArgumentException in editDayTimeEntries for User {} on {}: {}", targetUsername, date, ex.getMessage());
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(Map.of("message", ex.getMessage()));
        } catch (RuntimeException ex) {
            logger.error("RuntimeException in editDayTimeEntries for User {} on {}: {}", targetUsername, date, ex.getMessage(), ex);
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(Map.of("message", "Fehler beim Bearbeiten der Zeiteinträge: " + ex.getMessage()));
        }
    }
}
