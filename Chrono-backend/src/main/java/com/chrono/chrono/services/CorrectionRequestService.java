package com.chrono.chrono.services;

import com.chrono.chrono.security.CompanyScope;
import com.chrono.chrono.dto.AdminCorrectionRequestDTO;
import com.chrono.chrono.dto.CorrectionGroupSubmission;
import com.chrono.chrono.dto.CorrectionImpactDTO;
import com.chrono.chrono.dto.CorrectionImpactDTO.Status;
import com.chrono.chrono.dto.CorrectionRequest;
import com.chrono.chrono.dto.CorrectionOriginalEntry;
import com.chrono.chrono.entities.Company;
import com.chrono.chrono.entities.TimeCorrectionTrace;
import com.chrono.chrono.entities.TimeTrackingEntry;
import com.chrono.chrono.entities.User;
import com.chrono.chrono.exceptions.UserNotFoundException;
import com.chrono.chrono.repositories.CorrectionRequestRepository;
import com.chrono.chrono.repositories.TimeCorrectionTraceRepository;
import com.chrono.chrono.repositories.TimeTrackingEntryRepository;
import com.chrono.chrono.repositories.UserRepository;
import com.chrono.chrono.utils.UserInitials;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import jakarta.persistence.PersistenceContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.hibernate.Hibernate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.security.Principal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.stream.Collectors;

@Service
public class CorrectionRequestService {

    private static final Logger logger = LoggerFactory.getLogger(CorrectionRequestService.class);

    @Autowired
    private CorrectionRequestRepository correctionRepo;
    @Autowired
    private UserRepository userRepo;
    @Autowired
    private TimeTrackingEntryRepository timeTrackingEntryRepo;
    @Autowired
    private TimeTrackingService timeTrackingService;
    @Autowired
    private AccessControlService accessControlService;
    @Autowired
    private UserPermissionService userPermissionService;
    @Autowired
    private TimeCorrectionTraceRepository traceRepository;
    @Autowired
    private CorrectionImpactCalculator impactCalculator;

    @PersistenceContext
    private EntityManager entityManager;

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public CorrectionRequest createCorrectionRequest(String username, Long targetEntryId,
                                           LocalDateTime desiredTimestamp, String desiredPunchTypeStr,
                                           String reason, LocalDate requestDate) {
        User user = userRepo.findByUsername(username)
                .orElseThrow(() -> new RuntimeException("User '" + username + "' not found"));
        CompanyScope.requireTarget(user);
        user = lockUser(user.getId());
        CompanyScope.requireTarget(user);

        TimeTrackingEntry.PunchType desiredPunchType;
        try {
            desiredPunchType = TimeTrackingEntry.PunchType.valueOf(desiredPunchTypeStr.toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Ungültiger desiredPunchType: " + desiredPunchTypeStr);
        }
        var stamp = new CorrectionGroupSubmission.Stamp(desiredTimestamp, desiredPunchType, targetEntryId);
        return correctionRepo.save(buildRequest(user, requestDate, reason, stamp, entriesForDay(user, desiredTimestamp.toLocalDate())));
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public List<CorrectionRequest> createGroup(CorrectionGroupSubmission submission) {
        LocalDate date = submission.requestDate();
        String reason = submission.reason() == null ? "" : submission.reason().strip();
        List<CorrectionGroupSubmission.Stamp> stamps = submission.entries();
        if (date == null || stamps == null || stamps.isEmpty() || reason.isBlank() || reason.length() > 1000
                || stamps.stream().anyMatch(stamp -> stamp == null || stamp.desiredTimestamp() == null || stamp.desiredPunchType() == null)) {
            throw new IllegalArgumentException("Ein Arbeitstag, vollständige Stempel und eine Begründung sind erforderlich.");
        }
        Comparator<CorrectionGroupSubmission.Stamp> byTimestamp = Comparator.comparing(CorrectionGroupSubmission.Stamp::desiredTimestamp);
        List<CorrectionGroupSubmission.Stamp> ordered = stamps.stream().sorted(byTimestamp).toList();
        if (!CorrectionImpactCalculator.completeSequence(ordered.stream().map(stamp -> new CorrectionImpactDTO.Punch(
                null, stamp.desiredTimestamp(), stamp.desiredPunchType())).toList(), date)) {
            throw new IllegalArgumentException("Die Stempel müssen am selben Tag liegen und gültige Start-/Ende-Paare bilden.");
        }
        User user = userRepo.findByUsername(submission.username())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Zielbenutzer nicht gefunden."));
        CompanyScope.requireTarget(user);
        User locked = lockUser(user.getId());
        CompanyScope.requireTarget(locked);
        List<CorrectionRequest> existing = pendingRequests(locked, date);
        if (!existing.isEmpty()) {
            List<CorrectionGroupSubmission.Stamp> prior = existing.stream().map(request -> new CorrectionGroupSubmission.Stamp(
                    request.getDesiredTimestamp(), request.getDesiredPunchType(), request.getTargetEntryId())).sorted(byTimestamp).toList();
            if (ordered.equals(prior) && existing.stream().allMatch(request -> reason.equals(request.getReason()))) {
                return existing;
            }
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Für diesen Tag ist bereits eine Zeitkorrektur offen.");
        }
        List<TimeTrackingEntry> original = entriesForDay(locked, date);
        return correctionRepo.saveAll(ordered.stream().map(stamp -> buildRequest(locked, date, reason, stamp, original)).toList());
    }

    private CorrectionRequest buildRequest(User user, LocalDate requestDate, String reason,
            CorrectionGroupSubmission.Stamp stamp, List<TimeTrackingEntry> originalDay) {
        Long targetEntryId = stamp.targetEntryId();
        LocalDateTime desiredTimestamp = stamp.desiredTimestamp();
        TimeTrackingEntry targetEntry = null;
        if (targetEntryId != null) {
            targetEntry = timeTrackingEntryRepo.findById(targetEntryId)
                    .orElseThrow(() -> new IllegalArgumentException("Der ursprüngliche Stempel existiert nicht mehr. Bitte den Tag neu laden."));
            if (targetEntry.getUser() == null || !user.getId().equals(targetEntry.getUser().getId())
                    || !desiredTimestamp.toLocalDate().equals(targetEntry.getEntryTimestamp().toLocalDate())) {
                throw new IllegalArgumentException("Der ursprüngliche Stempel gehört nicht zu diesem Benutzer und Tag.");
            }
        }

        CorrectionRequest req;
        if (targetEntry != null) {
            req = new CorrectionRequest(user, requestDate, targetEntry, desiredTimestamp, reason);
            req.setDesiredPunchType(stamp.desiredPunchType());
        } else {
            req = new CorrectionRequest(user, requestDate, desiredTimestamp, stamp.desiredPunchType(), reason);
        }

        req.captureOriginalDay(originalDay);
        // Keep the old values on the request, without preventing later replacement
        // of the live time entries by an approved correction or an admin edit.
        req.setTargetEntry(null);

        return req;
    }

    public List<CorrectionRequest> getOpenRequests() {
        return correctionRepo.findByApprovedFalseAndDeniedFalse();
    }

    public List<CorrectionRequest> getAllRequestsForPrincipal(Principal principal) {
        User requestingUser = userRepo.findByUsername(principal.getName())
                .orElseThrow(() -> new RuntimeException("Anfragender Benutzer nicht gefunden: " + principal.getName()));
        if (CompanyScope.selection() != null) {
            return correctionRepo.findAllByCompanyId(CompanyScope.companyFor(requestingUser).getId());
        }

        boolean isSuperAdmin = requestingUser.getRoles().stream()
                .anyMatch(role -> role.getRoleName().equals("ROLE_SUPERADMIN"));

        // Ein SUPERADMIN sieht alles
        if (isSuperAdmin) {
            return correctionRepo.findAll();
        }

        boolean isAdmin = requestingUser.getRoles().stream()
                .anyMatch(role -> role.getRoleName().equals("ROLE_ADMIN"));

        // Ein normaler ADMIN sieht nur Anträge aus der eigenen Firma
        if (isAdmin) {
            if (CompanyScope.companyFor(requestingUser) == null) {
                // Admin ohne Firma kann keine firmenbezogenen Anträge sehen.
                return Collections.emptyList();
            }
            Long companyId = CompanyScope.companyFor(requestingUser).getId();
            return correctionRepo.findAllByCompanyId(companyId); // Hier wird die neue Repository-Methode verwendet
        }

        // Benutzer ohne Admin-Rolle sollten hier gar nicht erst hinkommen (dank @PreAuthorize),
        // aber zur Sicherheit eine leere Liste zurückgeben.
        return Collections.emptyList();
    }

    public List<CorrectionRequest> getRequestsForUser(String username) {
        // Die Logik zum Finden des Benutzers bleibt gleich.
        userRepo.findByUsername(username)
                .orElseThrow(() -> new RuntimeException("User not found: " + username));
        // RUFEN SIE STATTDESSEN DIE NEUE REPOSITORY-METHODE AUF
        return correctionRepo.findByUserWithDetails(username);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public CorrectionRequest approveRequest(Long requestId, String comment, String adminUsername) {
        return approveRequest(requestId, comment, adminUsername, null);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public CorrectionRequest approveRequest(Long requestId, String comment, String adminUsername, String revision) {

        CorrectionRequest initialRequest = correctionRepo.findById(requestId)
                .orElseThrow(() -> new RuntimeException("Correction Request with ID " + requestId + " not found"));

        User adminUser = userRepo.findByUsername(adminUsername)
                .orElseThrow(() -> new SecurityException("Admin not found: " + adminUsername));
        CompanyScope.requireTarget(initialRequest.getUser());
        if (!accessControlService.isSuperAdmin(adminUser)) {
            if (!accessControlService.isAdmin(adminUser)
                    || !accessControlService.sameCompany(adminUser, initialRequest.getUser())) {
                throw new SecurityException("Admin cannot approve correction requests from another company.");
            }
        }

        User targetUser = lockUser(initialRequest.getUser().getId());
        CompanyScope.requireTarget(targetUser);
        if (!accessControlService.isSuperAdmin(adminUser) && !accessControlService.sameCompany(adminUser, targetUser)) {
            throw new SecurityException("Admin cannot approve correction requests from another company.");
        }
        entityManager.refresh(initialRequest, LockModeType.PESSIMISTIC_WRITE);

        if (initialRequest.isApproved() || initialRequest.isDenied()) {
            if (revision != null) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Der Korrekturantrag wurde inzwischen entschieden.");
            }
            logger.warn("Admin {}: Korrekturantrag ID {} wurde bereits von einer anderen Transaktion bearbeitet. Überspringe doppelte Genehmigung.",
                    adminUsername, requestId);
            return initialRequest;
        }

        LocalDate correctionDate = correctionDay(initialRequest);
        if (correctionDate == null) {
            throw new IllegalArgumentException("Der beantragte Arbeitstag fehlt.");
        }
        List<CorrectionRequest> allRequestsForDay = pendingRequests(targetUser, correctionDate);

        if (allRequestsForDay.isEmpty()) {
            throw new IllegalStateException("Keine gültigen Korrekturanfragen für den Tag gefunden.");
        }

        List<TimeTrackingEntry> entriesToDelete = entriesForDay(targetUser, correctionDate);
        List<TimeTrackingEntry> replacements = proposedEntries(targetUser, allRequestsForDay);
        List<Long> requestIds = requestIds(allRequestsForDay);
        var comparison = impactCalculator.compare(targetUser, correctionDate, entriesToDelete, replacements);
        if (revision != null) {
            String currentRevision = CorrectionImpactCalculator.revision(targetUser.getId(), correctionDate, requestIds, comparison);
            if (!revision.equals(currentRevision)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Die Grundlage der Vorschau hat sich geändert. Bitte neu prüfen.");
            }
            if (comparison.after().workedMinutes() == null) {
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Die beantragten Stempel ergeben keinen vollständigen Arbeitstag.");
            }
        }
        Integer balanceBefore = null;
        if (comparison.before().workedMinutes() != null && comparison.after().workedMinutes() != null) {
            timeTrackingService.rebuildUserBalance(targetUser);
            balanceBefore = targetUser.getTrackingBalanceInMinutes();
        }
        for (CorrectionRequest req : allRequestsForDay) {
            req.captureOriginalDay(entriesToDelete);
        }
        if (!entriesToDelete.isEmpty()) {
            // Also preserve older requests that still hold live foreign keys.
            for (CorrectionRequest linked : correctionRepo.findByTargetEntryIn(entriesToDelete)) {
                linked.setTargetEntry(linked.getTargetEntry());
                linked.setTargetEntry(null);
                correctionRepo.save(linked);
            }
            correctionRepo.flush();
            // A refreshed User can already hold this orphan-removing collection.
            // Remove the entries from a loaded collection so a later flush cannot save them again.
            if (Hibernate.isInitialized(targetUser.getTimeTrackingEntries())) {
                targetUser.getTimeTrackingEntries().removeAll(entriesToDelete);
            }
            timeTrackingEntryRepo.deleteAll(entriesToDelete);
            timeTrackingEntryRepo.flush();
            logger.info("Admin {}: {} bestehende Einträge für Benutzer {} am {} gelöscht.",
                    adminUsername, entriesToDelete.size(), targetUser.getUsername(), correctionDate);
        }

        List<TimeTrackingEntry> savedEntries = new ArrayList<>();
        for (TimeTrackingEntry newEntry : replacements) {
            newEntry.setSystemGeneratedNote("Korrektur genehmigt von " + adminUsername + ".");
            newEntry.setCorrectionAdminUsername(adminUser.getUsername());
            newEntry.setCorrectionAdminInitials(UserInitials.from(adminUser));
            savedEntries.add(timeTrackingEntryRepo.save(newEntry));
            logger.info("Admin {}: Neuen korrigierten TimeTrackingEntry für Benutzer {} erstellt: {} {}",
                    adminUsername, targetUser.getUsername(), newEntry.getEntryTimestamp(), newEntry.getPunchType());
        }

        timeTrackingService.rebuildUserBalance(targetUser);
        Integer balanceAfter = targetUser.getTrackingBalanceInMinutes();
        Integer balanceDelta = balanceBefore == null || balanceAfter == null ? null : balanceAfter - balanceBefore;
        var proposed = comparison.after();
        var applied = new CorrectionImpactDTO.Snapshot(CorrectionImpactCalculator.punches(savedEntries),
                proposed.workedMinutes(), proposed.breakMinutes(), proposed.expectedMinutes());
        TimeCorrectionTrace trace = new TimeCorrectionTrace(targetUser, requestIds.get(0), correctionDate,
                Instant.now(), comparison.before(), applied, balanceDelta, comparison.reason());
        traceRepository.saveAndFlush(trace);

        for (CorrectionRequest req : allRequestsForDay) {
            req.setApproved(true);
            req.setDenied(false);
            req.setAdminComment(comment);
            req.setProcessedByAdminUsername(adminUser.getUsername());
            req.setProcessedByAdminInitials(UserInitials.from(adminUser));
            req.setTraceId(trace.getId());
            correctionRepo.save(req);
        }

        return initialRequest;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public CorrectionImpactDTO getImpact(Long requestId, String actorUsername) {
        CorrectionRequest request = correctionRepo.findById(requestId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Korrekturantrag nicht gefunden."));
        User user = request.getUser();
        User actor = userRepo.findByUsername(actorUsername)
                .orElseThrow(() -> new AccessDeniedException("Anmeldung erforderlich."));
        CompanyScope.requireTarget(user);
        boolean self = accessControlService.isSelf(actor, user);
        if (!self) {
            boolean companyAccess = accessControlService.isSuperAdmin(actor) || accessControlService.sameCompany(actor, user);
            boolean timeViewer = accessControlService.isAdmin(actor) && userPermissionService.hasPageAccess(actor,
                    UserPermissionService.PAGE_ADMIN_DASHBOARD, UserPermissionService.ACCESS_VIEW);
            boolean payrollViewer = accessControlService.isPayrollAdmin(actor) && userPermissionService.hasPageAccess(actor,
                    UserPermissionService.PAGE_ADMIN_PAYSLIPS, UserPermissionService.ACCESS_VIEW);
            if (!companyAccess || !timeViewer && !payrollViewer) {
                throw new AccessDeniedException("Keine Berechtigung für diesen Korrekturantrag.");
            }
        }
        LocalDate date = correctionDay(request);
        if (request.isDenied()) return CorrectionImpactDTO.unavailable(date, requestId, Status.DENIED, null);
        if (request.isApproved()) {
            if (request.getTraceId() == null) {
                return CorrectionImpactDTO.unavailable(date, requestId, Status.APPROVED_NO_TRACE, "HISTORY_UNAVAILABLE");
            }
            TimeCorrectionTrace trace = traceRepository.findById(request.getTraceId())
                    .filter(candidate -> Objects.equals(candidate.getUserId(), user.getId()))
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Korrekturbeleg nicht gefunden."));
            Company actorCompany = CompanyScope.companyFor(actor);
            if (!self && !CompanyScope.isUnrestrictedSuperAdmin(actor)
                    && (actorCompany == null || !Objects.equals(actorCompany.getId(), trace.getCompanyId()))) {
                throw new AccessDeniedException("Der Korrekturbeleg gehört zu einer anderen Firma.");
            }
            return CorrectionImpactDTO.comparison(trace.getWorkDate(), correctionRepo.findIdsByTraceId(trace.getId()), null,
                    traceSnapshot(trace.getBeforePunches(), trace.getBeforeWorkedMinutes(), trace.getBeforeBreakMinutes(), trace.getBeforeExpectedMinutes()),
                    traceSnapshot(trace.getAfterPunches(), trace.getAfterWorkedMinutes(), trace.getAfterBreakMinutes(), trace.getAfterExpectedMinutes()),
                    trace.getBalanceMinutesDelta(), Status.APPROVED, trace.getReason(), trace.getId(), trace.getApprovedAt());
        }
        if (date == null) {
            return CorrectionImpactDTO.unavailable(null, requestId, Status.PENDING, "WORK_DATE_UNAVAILABLE");
        }

        List<CorrectionRequest> pending = pendingRequests(user, date);
        List<Long> requestIds = requestIds(pending);
        var comparison = impactCalculator.compare(user, date, entriesForDay(user, date), proposedEntries(user, pending));
        String revision = CorrectionImpactCalculator.revision(user.getId(), date, requestIds, comparison);
        return CorrectionImpactDTO.comparison(date, requestIds, revision, comparison.before(), comparison.after(),
                null, Status.PENDING, comparison.reason(), null, null);
    }

    private static CorrectionImpactDTO.Snapshot traceSnapshot(List<CorrectionOriginalEntry> punches,
            Integer workedMinutes, Integer breakMinutes, Integer expectedMinutes) {
        return new CorrectionImpactDTO.Snapshot(punches.stream().map(punch -> new CorrectionImpactDTO.Punch(
                punch.getId(), punch.getEntryTimestamp(), punch.getPunchType())).toList(),
                workedMinutes, breakMinutes, expectedMinutes);
    }

    private static LocalDate correctionDay(CorrectionRequest request) {
        return request.getDesiredTimestamp() == null ? null : request.getDesiredTimestamp().toLocalDate();
    }

    private List<CorrectionRequest> pendingRequests(User user, LocalDate date) {
        return correctionRepo.findByUserAndDesiredTimestampBetweenAndApprovedIsFalseAndDeniedIsFalse(
                user, date.atStartOfDay(), date.plusDays(1).atStartOfDay());
    }

    private static List<Long> requestIds(List<CorrectionRequest> requests) {
        return requests.stream().map(CorrectionRequest::getId).sorted().toList();
    }

    private static List<TimeTrackingEntry> proposedEntries(User user, List<CorrectionRequest> requests) {
        return requests.stream().map(request -> {
            var entry = new TimeTrackingEntry(user, request.getDesiredTimestamp(), request.getDesiredPunchType(),
                    TimeTrackingEntry.PunchSource.USER_CORRECTION);
            entry.setCorrectedByUser(true);
            return entry;
        }).toList();
    }

    private User lockUser(Long id) {
        User lockedUser = userRepo.findByIdForUpdate(id)
                .orElseThrow(() -> new UserNotFoundException("Benutzer mit ID " + id + " nicht gefunden."));
        entityManager.refresh(lockedUser, LockModeType.PESSIMISTIC_WRITE);
        return lockedUser;
    }

    @Transactional(readOnly = true)
    public List<AdminCorrectionRequestDTO> getAllRequestsForAdminDashboard() {
        return correctionRepo.findAllWithDetails()
                .stream()
                .filter(request -> !isSuperAdminUser(request.getUser()))
                .map(this::toAdminDto)
                .collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public List<AdminCorrectionRequestDTO> getRequestsByCompanyForAdminDashboard(Long companyId) {
        return correctionRepo.findAllByCompanyId(companyId)
                .stream()
                .filter(request -> !isSuperAdminUser(request.getUser()))
                .map(this::toAdminDto)
                .collect(Collectors.toList());
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public CorrectionRequest denyRequest(Long requestId, String comment) {
        return denyRequest(requestId, comment, null);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public CorrectionRequest denyRequest(Long requestId, String comment, String adminUsername) {
        CorrectionRequest req = correctionRepo.findById(requestId)
                .orElseThrow(() -> new RuntimeException("Correction Request with ID " + requestId + " not found"));
        User adminUser = null;
        CompanyScope.requireTarget(req.getUser());
        if (adminUsername != null) {
            adminUser = userRepo.findByUsername(adminUsername)
                    .orElseThrow(() -> new SecurityException("Admin not found: " + adminUsername));
            if (!accessControlService.isSuperAdmin(adminUser)) {
                if (!accessControlService.isAdmin(adminUser)
                        || !accessControlService.sameCompany(adminUser, req.getUser())) {
                    throw new SecurityException("Admin cannot deny correction requests from another company.");
                }
            }
        }
        User target = lockUser(req.getUser().getId());
        CompanyScope.requireTarget(target);
        if (adminUser != null && !accessControlService.isSuperAdmin(adminUser) && !accessControlService.sameCompany(adminUser, target)) {
            throw new SecurityException("Admin cannot deny correction requests from another company.");
        }
        entityManager.refresh(req, LockModeType.PESSIMISTIC_WRITE);
        if (req.isApproved() || req.isDenied()) {
            throw new RuntimeException("Request with ID " + requestId + " has already been processed.");
        }
        req.setDenied(true);
        req.setApproved(false);
        req.setAdminComment(comment);
        if (adminUser != null) {
            req.setProcessedByAdminUsername(adminUser.getUsername());
            req.setProcessedByAdminInitials(UserInitials.from(adminUser));
        }
        return correctionRepo.save(req);
    }

    public UserRepository getUserRepo() { return userRepo; }

    private boolean isSuperAdminUser(User user) {
        return user != null
                && user.getRoles() != null
                && user.getRoles().stream().anyMatch(role -> "ROLE_SUPERADMIN".equals(role.getRoleName()));
    }

    private AdminCorrectionRequestDTO toAdminDto(CorrectionRequest request) {
        AdminCorrectionRequestDTO dto = new AdminCorrectionRequestDTO(
                request.getId(),
                request.getUsername(),
                request.getRequestDate(),
                request.getDesiredTimestamp(),
                request.getDesiredPunchType(),
                request.getReason(),
                request.isApproved(),
                request.isDenied(),
                request.getAdminComment(),
                request.getProcessedByAdminUsername(),
                request.getProcessedByAdminInitials(),
                request.getOriginalTimestamp(),
                request.getOriginalPunchType(),
                request.getTargetEntryId()
        );
        if (request.isOriginalDayCaptured()) {
            dto.setOriginalDayEntries(request.getOriginalDayEntries());
        } else if (!request.isApproved() && !request.isDenied() && request.getDesiredTimestamp() != null) {
            // Legacy requests without an entry ID: show the real current day,
            // never guess a pairing or reconstruct history from corrected times.
            dto.setOriginalDayEntries(entriesForDay(request.getUser(), request.getDesiredTimestamp().toLocalDate())
                    .stream().map(CorrectionOriginalEntry::new).toList());
        }
        return dto;
    }

    private List<TimeTrackingEntry> entriesForDay(User user, LocalDate day) {
        return timeTrackingEntryRepo.findByUserAndEntryTimestampBetweenOrderByEntryTimestampAsc(
                user, day.atStartOfDay(), day.plusDays(1).atStartOfDay());
    }
}
