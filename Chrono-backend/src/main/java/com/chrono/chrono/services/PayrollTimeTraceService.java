package com.chrono.chrono.services;

import com.chrono.chrono.dto.CorrectionOriginalEntry;
import com.chrono.chrono.dto.CorrectionImpactDTO;
import com.chrono.chrono.dto.DailyTimeSummaryDTO;
import com.chrono.chrono.entities.PayComponent;
import com.chrono.chrono.entities.PayrollTimeTraceOutcome;
import com.chrono.chrono.entities.Payslip;
import com.chrono.chrono.entities.TimeCorrectionTrace;
import com.chrono.chrono.entities.User;
import com.chrono.chrono.repositories.CorrectionRequestRepository;
import com.chrono.chrono.repositories.PayrollTimeTraceOutcomeRepository;
import com.chrono.chrono.repositories.PayslipRepository;
import com.chrono.chrono.repositories.TimeCorrectionTraceRepository;
import com.chrono.chrono.repositories.TimeTrackingEntryRepository;
import com.chrono.chrono.repositories.UserRepository;
import com.chrono.chrono.security.CompanyScope;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class PayrollTimeTraceService {
    private static final String BASE = "Base salary";
    private final TimeCorrectionTraceRepository traces;
    private final TimeTrackingEntryRepository punches;
    private final PayrollTimeTraceOutcomeRepository outcomes;
    private final PayslipRepository payslips;
    private final CorrectionRequestRepository requests;
    private final UserRepository users;
    private final AccessControlService access;
    private final UserPermissionService permissions;
    private final EmploymentModelHistoryService employment;
    private final PayrollCalculationService calculations;
    private final PayrollTimeImpactCalculator impactCalculator;
    private final CorrectionRequestService corrections;

    public PayrollTimeTraceService(TimeCorrectionTraceRepository traces, TimeTrackingEntryRepository punches, PayrollTimeTraceOutcomeRepository outcomes,
            PayslipRepository payslips, CorrectionRequestRepository requests, UserRepository users, AccessControlService access,
            UserPermissionService permissions, EmploymentModelHistoryService employment, PayrollCalculationService calculations,
            PayrollTimeImpactCalculator impactCalculator, CorrectionRequestService corrections) {
        this.traces = traces;
        this.punches = punches;
        this.outcomes = outcomes;
        this.payslips = payslips;
        this.requests = requests;
        this.users = users;
        this.access = access;
        this.permissions = permissions;
        this.employment = employment;
        this.calculations = calculations;
        this.impactCalculator = impactCalculator;
        this.corrections = corrections;
    }

    public enum Status { WAITING_PAYROLL, IN_PAYSLIP, CORRECTION_REQUIRED, TIME_ACCOUNT, NO_PAYROLL_CHANGE,
        SUPERSEDED, UNKNOWN, EXPORTED, EXTERNAL_CONFIRMED, PROCESSING_OVERLAP }

    public record View(String traceId, Long requestId, LocalDate workDate, Long userId, String employeeName,
            Status status, BigDecimal amount, String currency, String component, LocalDate periodStart,
            LocalDate periodEnd, Long payslipId, LocalDate settlementDate, String reason, String reference,
            Integer workedMinutesDelta, Integer balanceMinutesDelta, BigDecimal groupAmount, Integer groupSize) {}

    public record Estimate(BigDecimal amount, String currency, String component, String revision,
                           LocalDate periodStart, LocalDate periodEnd) {}

    @Transactional(readOnly = true)
    public Estimate estimate(Long requestId, User actor) {
        var request = requests.findById(requestId).orElseThrow(PayrollTimeTraceService::notFound);
        requireRead(actor, request.getUser());
        var impact = corrections.getImpact(requestId, actor.getUsername());
        if (impact.status() != CorrectionImpactDTO.Status.PENDING || impact.date() == null) return null;
        if (coveringOriginal(approvedOriginals(request.getUser()), impact.date()) != null) return null;
        var estimate = impactCalculator.estimate(request.getUser(), impact);
        return estimate == null ? null : new Estimate(estimate.amount(), estimate.currency(), BASE,
                impact.revision(), estimate.periodStart(), estimate.periodEnd());
    }

    @Transactional(readOnly = true)
    public View findByRequest(Long requestId, User actor) {
        var request = requests.findById(requestId).orElseThrow(PayrollTimeTraceService::notFound);
        User subject = request.getUser();
        requireRead(actor, subject);
        if (request.getTraceId() == null) return null;
        TimeCorrectionTrace trace = traces.findById(request.getTraceId()).orElseThrow(PayrollTimeTraceService::notFound);
        if (!belongsTo(trace, subject)) throw notFound();
        return resolve(trace, subject, outcomes.findById(trace.getId()).orElse(null), approvedOriginals(subject),
                traces.findByUserIdAndWorkDateBetween(subject.getId(), trace.getWorkDate(), trace.getWorkDate()));
    }

    @Transactional(readOnly = true)
    public List<View> findForPayslip(Long payslipId, User actor) {
        Payslip slip = payslips.findById(payslipId).filter(Payslip::isApproved).orElseThrow(PayrollTimeTraceService::notFound);
        requireRead(actor, slip.getUser());
        return outcomes.findByPayslipId(payslipId).stream().map(outcome -> traces.findById(outcome.getTraceId())
                .filter(trace -> belongsTo(trace, slip.getUser()))
                .map(trace -> view(trace, slip.getUser(), nativeStatus(outcome), outcome, slip, null)).orElse(null))
                .filter(Objects::nonNull).sorted(Comparator.comparing(View::workDate).thenComparing(View::requestId)).toList();
    }

    @Transactional(readOnly = true)
    public List<View> findOpen(User actor) {
        Long companyId = requireCompany(actor, UserPermissionService.ACCESS_VIEW);
        List<TimeCorrectionTrace> companyTraces = traces.findByCompanyIdOrderByWorkDateDescIdDesc(companyId, Pageable.unpaged());
        Map<String, PayrollTimeTraceOutcome> byId = outcomes.findAllById(companyTraces.stream().map(TimeCorrectionTrace::getId).toList())
                .stream().collect(Collectors.toMap(PayrollTimeTraceOutcome::getTraceId, Function.identity()));
        var byDay = companyTraces.stream().collect(Collectors.groupingBy(TraceDay::of));
        Map<Long, List<Payslip>> originals = new HashMap<>();
        Map<Long, User> subjects = users.findAllById(companyTraces.stream().map(TimeCorrectionTrace::getUserId).distinct().toList())
                .stream().collect(Collectors.toMap(User::getId, Function.identity()));
        return companyTraces.stream().filter(trace -> belongsTo(trace, subjects.get(trace.getUserId())))
                .filter(trace -> { var outcome = byId.get(trace.getId()); return !isClosed(outcome) || nativeStatus(outcome) == Status.PROCESSING_OVERLAP; })
                .map(trace -> {
                    User subject = subjects.get(trace.getUserId());
                    return resolve(trace, subject, byId.get(trace.getId()), originals.computeIfAbsent(subject.getId(), id -> approvedOriginals(subject)), byDay.get(TraceDay.of(trace)));
                })
                .filter(value -> value.status() == Status.WAITING_PAYROLL || value.status() == Status.CORRECTION_REQUIRED
                        || value.status() == Status.UNKNOWN || value.status() == Status.EXPORTED || value.status() == Status.PROCESSING_OVERLAP).toList();
    }

    /** Only invoked inside the normal, successfully validated payroll approval transaction. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void recordApproval(Payslip slip) {
        if (!slip.isApproved() || !PayrollCalculationService.VERSION.equals(slip.getCalculationVersion())
                || slip.getCalculationSnapshot() == null || slip.getUser().getCompany() == null) return;
        List<TimeCorrectionTrace> candidates = traces.findByUserIdAndWorkDateBetween(slip.getUser().getId(),
                        slip.effectiveWorkPeriodStart(), slip.effectiveWorkPeriodEnd())
                .stream().filter(trace -> belongsTo(trace, slip.getUser())).toList();
        if (candidates.isEmpty()) return;
        var snapshot = readableSnapshot(slip);
        if (snapshot == null || snapshot.terms() == null || !snapshot.terms().hourly() || snapshot.days() == null
                || snapshot.remuneration() != null) return;

        var existing = outcomes.findAllById(candidates.stream().map(TimeCorrectionTrace::getId).toList()).stream()
                .collect(Collectors.toMap(PayrollTimeTraceOutcome::getTraceId, Function.identity()));
        var byDay = candidates.stream().collect(Collectors.groupingBy(TimeCorrectionTrace::getWorkDate));
        List<TimeCorrectionTrace> matched = candidates.stream()
                .filter(trace -> existing.get(trace.getId()) == null || existing.get(trace.getId()).getPayslipId() == null)
                .filter(trace -> trace.getAfterWorkedMinutes() != null && snapshot.days().stream().anyMatch(day -> matches(day, trace, false)))
                .filter(trace -> !sameWorkedMinutes(trace) || byDay.get(trace.getWorkDate()).stream().anyMatch(previous ->
                        previous.getApprovedAt().isBefore(trace.getApprovedAt()) && !isClosed(existing.get(previous.getId()))
                                && previous.getBeforeWorkedMinutes() != null && !previous.getBeforeWorkedMinutes().equals(trace.getAfterWorkedMinutes())))
                .toList();
        if (matched.isEmpty()) return;

        PayrollCalculationService.Calculation prior = null;
        if (slip.isCorrection()) {
            Long priorId = slip.getSupersedesCorrectionId() == null ? slip.getCorrectionOfId() : slip.getSupersedesCorrectionId();
            Payslip previous = payslips.findById(priorId).filter(Payslip::isApproved).orElse(null);
            prior = readableSnapshot(previous);
            if (prior == null || prior.days() == null || prior.terms() == null || !prior.terms().hourly()) return;
            List<DailyTimeSummaryDTO> previousDays = prior.days();
            matched = matched.stream().filter(trace -> previousDays.stream().anyMatch(day -> trace.getWorkDate().equals(day.getDate())
                    && !day.isNeedsCorrection() && !Objects.equals(day.getWorkedMinutes(), trace.getAfterWorkedMinutes()))).toList();
        }
        boolean baseLine = slip.getEarnings().stream().anyMatch(component -> BASE.equals(component.getType()));
        if (!baseLine || matched.isEmpty()) return;
        BigDecimal combinedAmount = null;
        if (matched.stream().noneMatch(PayrollTimeTraceService::sameWorkedMinutes)
                && (!slip.isCorrection() || matchingBaseline(prior, snapshot, matched))) {
            combinedAmount = impactCalculator.componentDifferences(snapshot, matched).get(BASE);
            if (slip.isCorrection() && !matchesDocumentAmount(slip.getEarnings(), combinedAmount)) combinedAmount = null;
        }

        for (TimeCorrectionTrace trace : matched) {
            var outcome = existing.getOrDefault(trace.getId(), new PayrollTimeTraceOutcome(trace.getId()));
            outcome.linkPayslip(slip.getId(), BASE, combinedAmount, matched.size());
            outcomes.save(outcome);
        }
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public String createExport(List<String> traceIds, User actor) {
        Long companyId = requireCompany(actor, UserPermissionService.ACCESS_MANAGE);
        if (traceIds == null || traceIds.isEmpty() || traceIds.size() > 200
                || traceIds.stream().anyMatch(id -> id == null || !id.matches("[0-9a-f-]{36}"))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Bitte 1 bis 200 Zeitkorrekturen auswählen.");
        }
        var ids = traceIds.stream().distinct().sorted().toList();
        List<TimeCorrectionTrace> selected = traces.findAllById(ids);
        if (selected.size() != ids.size() || selected.stream().anyMatch(trace -> !Objects.equals(trace.getCompanyId(), companyId))) throw notFound();
        Map<Long, User> locked = new HashMap<>();
        selected.stream().map(TimeCorrectionTrace::getUserId).distinct().sorted().forEach(id -> locked.put(id, lockUser(id)));
        StringBuilder csv = new StringBuilder("Referenz;Mitarbeiter-ID;Arbeitstag;Arbeitsminuten-Differenz\r\n");
        for (TimeCorrectionTrace trace : selected.stream().sorted(Comparator.comparing(TimeCorrectionTrace::getWorkDate).thenComparing(TimeCorrectionTrace::getId)).toList()) {
            User subject = locked.get(trace.getUserId());
            if (!belongsTo(trace, subject)) throw notFound();
            var outcome = outcomes.findById(trace.getId()).orElseGet(() -> new PayrollTimeTraceOutcome(trace.getId()));
            var status = resolve(trace, subject, outcome, approvedOriginals(subject), traces.findByUserIdAndWorkDateBetween(subject.getId(), trace.getWorkDate(), trace.getWorkDate())).status();
            if ((status != Status.WAITING_PAYROLL && status != Status.CORRECTION_REQUIRED && status != Status.EXPORTED)
                    || workedDelta(trace) == null || workedDelta(trace) == 0) throw conflict("Diese Zeitkorrektur ist nicht für eine externe Übergabe verfügbar.");
            outcome.registerExport(Instant.now(), actor.getId());
            outcomes.save(outcome);
            csv.append(trace.getId()).append(';').append(subject.getId()).append(';').append(trace.getWorkDate())
                    .append(';').append(workedDelta(trace)).append("\r\n");
        }
        return csv.toString();
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public View confirmExternal(String traceId, String reference, LocalDate date, User actor) {
        Long companyId = requireCompany(actor, UserPermissionService.ACCESS_MANAGE);
        TimeCorrectionTrace trace = traces.findById(traceId).filter(item -> Objects.equals(companyId, item.getCompanyId())).orElseThrow(PayrollTimeTraceService::notFound);
        User subject = lockUser(trace.getUserId());
        if (!belongsTo(trace, subject)) throw notFound();
        if (reference == null || reference.isBlank() || reference.strip().length() > 128 || reference.chars().anyMatch(Character::isISOControl)
                || date == null || date.isBefore(trace.getWorkDate()) || date.isAfter(calculations.payrollToday())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Belegreferenz und gültiges Abrechnungsdatum sind erforderlich.");
        }
        var outcome = outcomes.findById(traceId).orElseThrow(PayrollTimeTraceService::notFound);
        if (outcome.getExportedAt() == null || outcome.getPayslipId() != null) throw conflict("Für diese Zeitkorrektur ist keine externe Bestätigung offen.");
        if (outcome.getConfirmedAt() == null) {
            outcome.confirmExternal(reference.strip(), date, Instant.now(), actor.getId());
            outcomes.save(outcome);
        } else if (!outcome.getExternalReference().equals(reference.strip()) || !outcome.getSettlementDate().equals(date)) {
            throw conflict("Für diese Zeitkorrektur besteht bereits eine externe Bestätigung.");
        }
        return view(trace, subject, Status.EXTERNAL_CONFIRMED, outcome, null, null);
    }

    private View resolve(TimeCorrectionTrace trace, User subject, PayrollTimeTraceOutcome outcome,
                         List<Payslip> originals, List<TimeCorrectionTrace> related) {
        if (outcome != null && outcome.getPayslipId() != null) {
            return payslips.findById(outcome.getPayslipId()).filter(Payslip::isApproved)
                    .filter(slip -> belongsTo(trace, slip.getUser()))
                    .map(slip -> view(trace, subject, nativeStatus(outcome), outcome, slip, null))
                    .orElseGet(() -> view(trace, subject, Status.UNKNOWN, null, null, "DOCUMENT_UNAVAILABLE"));
        }
        if (outcome != null && outcome.getConfirmedAt() != null) return view(trace, subject, Status.EXTERNAL_CONFIRMED, outcome, null, null);
        if (outcome != null && outcome.getExportedAt() != null) return view(trace, subject, Status.EXPORTED, outcome, null, null);
        if (related.stream().anyMatch(later -> later.getWorkDate().equals(trace.getWorkDate()) && later.getApprovedAt().isAfter(trace.getApprovedAt()))) {
            return view(trace, subject, Status.SUPERSEDED, null, null, null);
        }
        var datedEmployment = employment.resolveUserSnapshotForDate(subject, trace.getWorkDate());
        if (!Boolean.TRUE.equals(datedEmployment.getIsHourly()) && trace.getBalanceMinutesDelta() != null
                && trace.getBalanceMinutesDelta() != 0) return view(trace, subject, Status.TIME_ACCOUNT, null, null, null);
        if (Boolean.TRUE.equals(datedEmployment.getIsHourly()) && related.stream().anyMatch(earlier ->
                !earlier.getId().equals(trace.getId()) && !sameWorkedMinutes(earlier) && !hasResolvedPredecessor(trace, earlier))) {
            return view(trace, subject, Status.UNKNOWN, null, null, "REPEATED_CORRECTION");
        }
        if (sameWorkedMinutes(trace) || !Boolean.TRUE.equals(datedEmployment.getIsHourly()) && trace.getBalanceMinutesDelta() != null) {
            return view(trace, subject, Status.NO_PAYROLL_CHANGE, null, null, null);
        }
        if (trace.getAfterWorkedMinutes() == null) return view(trace, subject, Status.UNKNOWN, null, null, "TIME_IMPACT_UNAVAILABLE");
        Payslip original = coveringOriginal(originals, trace.getWorkDate());
        var calculation = readableSnapshot(original);
        if (calculation != null && calculation.days() != null && calculation.days().stream().anyMatch(day -> matches(day, trace, false))) {
            return view(trace, subject, Status.UNKNOWN, null, original, "DOCUMENT_LINK_UNAVAILABLE");
        }
        if (!matchesLivePunches(trace, subject)) return view(trace, subject, Status.UNKNOWN, null, null, "LIVE_PUNCHES_CHANGED");
        return view(trace, subject, original == null ? Status.WAITING_PAYROLL : Status.CORRECTION_REQUIRED, null, original, null);
    }

    private static View view(TimeCorrectionTrace trace, User user, Status status, PayrollTimeTraceOutcome outcome, Payslip slip, String reason) {
        return new View(trace.getId(), trace.getAnchorRequestId(), trace.getWorkDate(), user.getId(), fullName(user), status,
                outcome == null ? null : outcome.getAmount(), slip == null ? null : slip.getCurrency(), outcome == null ? null : outcome.getComponent(),
                slip == null ? null : slip.effectiveWorkPeriodStart(), slip == null ? null : slip.effectiveWorkPeriodEnd(), slip == null ? null : slip.getId(),
                status == Status.EXTERNAL_CONFIRMED ? outcome.getSettlementDate() : status == Status.IN_PAYSLIP && slip.isCorrection() ? slip.getPayoutDate() : null,
                reason, outcome == null ? null : outcome.getExternalReference(), workedDelta(trace), trace.getBalanceMinutesDelta(),
                outcome == null ? null : outcome.getGroupAmount(), outcome == null ? null : outcome.getGroupSize());
    }

    private void requireRead(User actor, User subject) {
        CompanyScope.requireTarget(subject);
        if (access.isSelf(actor, subject)) return;
        if (!access.isPayrollAdmin(actor)) throw new AccessDeniedException("Keine Lohnberechtigung für diese Zeitkorrektur.");
        permissions.assertPageAccess(actor, UserPermissionService.PAGE_ADMIN_PAYSLIPS, UserPermissionService.ACCESS_VIEW, "Keine Lohnberechtigung.");
        access.requirePayrollAccess(actor, subject);
    }

    private Long requireCompany(User actor, String level) {
        if (!access.isPayrollAdmin(actor)) throw new AccessDeniedException("Keine Lohnberechtigung.");
        permissions.assertPageAccess(actor, UserPermissionService.PAGE_ADMIN_PAYSLIPS, level, "Keine Lohnberechtigung.");
        var company = CompanyScope.companyFor(actor);
        if (company == null || company.getId() == null) throw new AccessDeniedException("Bitte zuerst eine Firma auswählen.");
        return company.getId();
    }

    private User lockUser(Long id) { return users.findByIdForUpdate(id).orElseThrow(PayrollTimeTraceService::notFound); }

    private List<Payslip> approvedOriginals(User user) {
        return payslips.findByUserAndApproved(user, true).stream().filter(slip -> !slip.isCorrection() && !slip.isHoursOnly()).toList();
    }

    private PayrollCalculationService.Calculation readableSnapshot(Payslip slip) {
        if (slip == null || slip.getCalculationSnapshot() == null || !PayrollCalculationService.VERSION.equals(slip.getCalculationVersion())) return null;
        try {
            return calculations.savedCalculation(slip);
        } catch (IllegalStateException invalid) {
            // A missing or unreadable historical snapshot cannot support a new provenance claim.
            return null;
        }
    }

    private static Payslip coveringOriginal(List<Payslip> originals, LocalDate date) {
        return originals.stream().filter(slip -> !date.isBefore(slip.effectiveWorkPeriodStart())
                        && !date.isAfter(slip.effectiveWorkPeriodEnd()))
                .max(Comparator.comparing(Payslip::getId)).orElse(null);
    }

    private static boolean belongsTo(TimeCorrectionTrace trace, User user) {
        return user != null && Objects.equals(trace.getUserId(), user.getId())
                && Objects.equals(trace.getCompanyId(), user.getCompany() == null ? null : user.getCompany().getId());
    }

    private static boolean matches(DailyTimeSummaryDTO day, TimeCorrectionTrace trace, boolean before) {
        if (!trace.getWorkDate().equals(day.getDate()) || day.getEntries() == null || day.isNeedsCorrection()) return false;
        List<CorrectionOriginalEntry> punches = before ? trace.getBeforePunches() : trace.getAfterPunches();
        var expected = punches.stream().map(entry -> new PunchKey(entry.getId(), entry.getEntryTimestamp(), entry.getPunchType())).toList();
        var actual = day.getEntries().stream().map(entry -> new PunchKey(entry.getId(), entry.getEntryTimestamp(), entry.getPunchType())).toList();
        Integer minutes = before ? trace.getBeforeWorkedMinutes() : trace.getAfterWorkedMinutes();
        return (before || !expected.isEmpty()) && Objects.equals(day.getWorkedMinutes(), minutes)
                && expected.stream().noneMatch(entry -> entry.id() == null) && expected.equals(actual);
    }

    private boolean matchesLivePunches(TimeCorrectionTrace trace, User subject) {
        var expected = trace.getAfterPunches().stream()
                .map(punch -> new PunchKey(punch.getId(), punch.getEntryTimestamp(), punch.getPunchType())).toList();
        var actual = punches.findByUserAndEntryTimestampBetweenOrderByEntryTimestampAsc(subject,
                        trace.getWorkDate().atStartOfDay(), trace.getWorkDate().plusDays(1).atStartOfDay()).stream()
                .map(punch -> new PunchKey(punch.getId(), punch.getEntryTimestamp(), punch.getPunchType())).toList();
        return !expected.isEmpty() && expected.equals(actual);
    }

    private record PunchKey(Long id, java.time.LocalDateTime timestamp, com.chrono.chrono.entities.TimeTrackingEntry.PunchType type) {}
    private record TraceDay(Long userId, LocalDate workDate) {
        static TraceDay of(TimeCorrectionTrace trace) { return new TraceDay(trace.getUserId(), trace.getWorkDate()); }
    }

    private boolean hasResolvedPredecessor(TimeCorrectionTrace trace, TimeCorrectionTrace previous) {
        if (!previous.getApprovedAt().isBefore(trace.getApprovedAt())) return false;
        var outcome = outcomes.findById(previous.getId()).orElse(null);
        return isClosed(outcome);
    }

    private static boolean matchesDocumentAmount(List<PayComponent> earnings, BigDecimal amount) {
        return amount != null && earnings.stream().filter(item -> BASE.equals(item.getType()))
                .anyMatch(item -> BigDecimal.valueOf(item.getAmount()).compareTo(amount) == 0);
    }

    private static boolean matchingBaseline(PayrollCalculationService.Calculation before,
            PayrollCalculationService.Calculation after, List<TimeCorrectionTrace> matched) {
        if (before == null || before.days() == null || before.terms() == null || !before.terms().hourly() || before.remuneration() != null
                || !Objects.equals(before.terms().country(), after.terms().country())
                || before.terms().amount().compareTo(after.terms().amount()) != 0) return false;
        if (!matched.stream().allMatch(trace -> before.days().stream().anyMatch(day -> matches(day, trace, true)))) return false;
        var changedDates = matched.stream().map(TimeCorrectionTrace::getWorkDate).collect(Collectors.toSet());
        Function<PayrollCalculationService.Calculation, List<String>> unaffected = calculation -> calculation.days().stream()
                .filter(day -> !changedDates.contains(day.getDate())).sorted(Comparator.comparing(DailyTimeSummaryDTO::getDate))
                .map(day -> day.getDate() + ":" + day.getWorkedMinutes()).toList();
        return unaffected.apply(before).equals(unaffected.apply(after));
    }

    private static Integer workedDelta(TimeCorrectionTrace trace) {
        return trace.getBeforeWorkedMinutes() == null || trace.getAfterWorkedMinutes() == null ? null : trace.getAfterWorkedMinutes() - trace.getBeforeWorkedMinutes();
    }

    private static boolean sameWorkedMinutes(TimeCorrectionTrace trace) { return Integer.valueOf(0).equals(workedDelta(trace)); }

    private static boolean isClosed(PayrollTimeTraceOutcome outcome) {
        return outcome != null && (outcome.getPayslipId() != null || outcome.getConfirmedAt() != null);
    }

    private static Status nativeStatus(PayrollTimeTraceOutcome outcome) {
        return outcome != null && outcome.getPayslipId() != null && outcome.getExportedAt() != null ? Status.PROCESSING_OVERLAP : Status.IN_PAYSLIP;
    }

    private static String fullName(User user) {
        String name = ((user.getFirstName() == null ? "" : user.getFirstName()) + " " + (user.getLastName() == null ? "" : user.getLastName())).strip();
        return name.isBlank() ? user.getUsername() : name;
    }

    private static ResponseStatusException notFound() { return new ResponseStatusException(HttpStatus.NOT_FOUND, "Zeitkorrektur oder Beleg nicht gefunden."); }
    private static ResponseStatusException conflict(String message) { return new ResponseStatusException(HttpStatus.CONFLICT, message); }
}
