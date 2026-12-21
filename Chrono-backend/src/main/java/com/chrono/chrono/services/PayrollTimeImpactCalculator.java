package com.chrono.chrono.services;

import com.chrono.chrono.dto.CorrectionImpactDTO;
import com.chrono.chrono.dto.CorrectionImpactDTO.Punch;
import com.chrono.chrono.dto.CorrectionImpactDTO.Snapshot;
import com.chrono.chrono.dto.CorrectionOriginalEntry;
import com.chrono.chrono.dto.DailyTimeSummaryDTO;
import com.chrono.chrono.entities.TimeCorrectionTrace;
import com.chrono.chrono.entities.User;
import com.chrono.chrono.services.payroll.PayrollGrossCalculator;
import com.chrono.chrono.services.payroll.PayrollPeriodData;
import com.chrono.chrono.services.payroll.PayrollTerms;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.TemporalAdjusters;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

@Service
public class PayrollTimeImpactCalculator {
    private final PayrollTermsService payrollTerms;
    private final TimeTrackingService tracking;
    private final EmploymentModelHistoryService employment;

    public PayrollTimeImpactCalculator(PayrollTermsService payrollTerms, TimeTrackingService tracking,
                                       EmploymentModelHistoryService employment) {
        this.payrollTerms = payrollTerms;
        this.tracking = tracking;
        this.employment = employment;
    }

    /** An estimate of the hourly base component for the recorded portion of the month. */
    public record Estimate(BigDecimal amount, String currency, LocalDate periodStart, LocalDate periodEnd) {}

    @Transactional(readOnly = true)
    public Estimate estimate(User user, CorrectionImpactDTO impact) {
        if (user == null || impact == null || impact.date() == null || impact.reason() != null
                || !usable(impact.before()) || !usable(impact.after())
                || (impact.status() != CorrectionImpactDTO.Status.PENDING
                && impact.status() != CorrectionImpactDTO.Status.APPROVED)) {
            return null;
        }
        LocalDate date = impact.date();
        LocalDate cutoff = tracking.getCurrentBerlinDate().minusDays(1);
        if (date.isAfter(cutoff)) return null;

        try {
            var resolved = payrollTerms.resolve(user, date, date);
            PayrollTerms terms = resolved.terms();
            if (!terms.hourly() || date.isBefore(terms.entryDate()) || afterExit(date, terms)) return null;

            YearMonth month = YearMonth.from(date);
            LocalDate start = later(month.atDay(1), terms.entryDate());
            LocalDate end = earlier(month.atEndOfMonth(), cutoff);
            if (terms.exitDate() != null) end = earlier(end, terms.exitDate());
            LocalDate timeStart = later(start.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)), terms.entryDate());
            if (!resolved.versionId().equals(payrollTerms.resolve(user, timeStart, end).versionId())
                    || employment.resolveUserSnapshotsForRange(user, timeStart, end).values().stream()
                    .anyMatch(day -> !Boolean.TRUE.equals(day.getIsHourly()))) return null;

            List<DailyTimeSummaryDTO> days = tracking.getUserPeriodSummary(user, timeStart, end).getDailySummaries();
            var basis = impact.status() == CorrectionImpactDTO.Status.PENDING ? impact.before() : impact.after();
            if (days.stream().noneMatch(day -> day.getDate().equals(date) && matches(day, basis))) return null;

            BigDecimal before = gross(terms, start, end, replace(days, Map.of(date, impact.before())), null).base();
            BigDecimal after = gross(terms, start, end, replace(days, Map.of(date, impact.after())), null).base();
            return new Estimate(after.subtract(before), terms.currency(), start, end);
        } catch (IllegalArgumentException | IllegalStateException | ArithmeticException | ResponseStatusException unavailable) {
            return null;
        }
    }

    /** Calculates the combined hourly effect with all other inputs held at the saved calculation. */
    public Map<String, BigDecimal> componentDifferences(PayrollCalculationService.Calculation snapshot,
                                                        List<TimeCorrectionTrace> traces) {
        if (snapshot == null || snapshot.terms() == null || !snapshot.terms().hourly()
                || snapshot.gross() == null || snapshot.days() == null || snapshot.remuneration() != null
                || snapshot.periodStart() == null || snapshot.periodEnd() == null
                || snapshot.terms().thirteenthMonths() != 0 || snapshot.gross().thirteenthAmount().signum() != 0
                || snapshot.gross().paidOvertimeMinutes() != 0 || traces == null || traces.isEmpty()) {
            return Map.of();
        }

        var work = snapshot.workPeriod();
        LocalDate start = work == null ? snapshot.periodStart() : work.start();
        LocalDate end = work == null ? snapshot.periodEnd() : work.end();
        Map<LocalDate, Snapshot> replacements = new LinkedHashMap<>();
        var first = traces.get(0);
        if (first == null) return Map.of();
        for (var trace : traces) {
            if (trace == null || trace.getReason() != null || !Objects.equals(first.getUserId(), trace.getUserId())
                    || !Objects.equals(first.getCompanyId(), trace.getCompanyId())) return Map.of();
            LocalDate date = trace.getWorkDate();
            if (date == null || date.isBefore(start) || date.isAfter(end)) return Map.of();
            var before = new Snapshot(punches(trace.getBeforePunches()), trace.getBeforeWorkedMinutes(),
                    trace.getBeforeBreakMinutes(), trace.getBeforeExpectedMinutes());
            var after = new Snapshot(punches(trace.getAfterPunches()), trace.getAfterWorkedMinutes(),
                    trace.getAfterBreakMinutes(), trace.getAfterExpectedMinutes());
            if (!usable(before) || !usable(after) || replacements.putIfAbsent(date, before) != null
                    || snapshot.days().stream().noneMatch(day -> day.getDate().equals(date) && matches(day, after))) {
                return Map.of();
            }
        }

        try {
            var after = gross(snapshot, snapshot.days());
            var afterEarnings = PayrollGrossCalculator.earnings(after);
            if (!afterEarnings.equals(PayrollGrossCalculator.earnings(snapshot.gross()))
                    || after.total().compareTo(snapshot.gross().total()) != 0) return Map.of();
            var before = gross(snapshot, replace(snapshot.days(), replacements));
            var afterComponents = components(after);
            var beforeComponents = components(before);
            Map<String, BigDecimal> differences = new LinkedHashMap<>();
            beforeComponents.keySet().forEach(key -> afterComponents.putIfAbsent(key, BigDecimal.ZERO));
            afterComponents.forEach((key, amount) -> {
                BigDecimal difference = amount.subtract(beforeComponents.getOrDefault(key, BigDecimal.ZERO));
                if (difference.signum() != 0) differences.put(key, difference);
            });
            return Collections.unmodifiableMap(differences);
        } catch (IllegalArgumentException | IllegalStateException | ArithmeticException | ResponseStatusException unavailable) {
            return Map.of();
        }
    }

    private static boolean usable(Snapshot snapshot) {
        return snapshot != null && snapshot.punches() != null && snapshot.workedMinutes() != null
                && snapshot.workedMinutes() >= 0 && snapshot.breakMinutes() != null && snapshot.breakMinutes() >= 0
                && snapshot.expectedMinutes() != null && snapshot.expectedMinutes() >= 0;
    }

    private static boolean matches(DailyTimeSummaryDTO day, Snapshot snapshot) {
        return !day.isNeedsCorrection() && (day.getPrimaryTimes() == null || !day.getPrimaryTimes().isOpen())
                && snapshot.workedMinutes() == day.getWorkedMinutes() && snapshot.breakMinutes() == day.getBreakMinutes()
                && Objects.equals(snapshot.expectedMinutes(), day.getExpectedMinutes()) && day.getEntries() != null
                && snapshot.punches().equals(day.getEntries().stream()
                .map(entry -> new Punch(entry.getId(), entry.getEntryTimestamp(), entry.getPunchType())).toList());
    }

    private static List<Punch> punches(List<CorrectionOriginalEntry> entries) {
        return entries.stream().map(entry -> new Punch(entry.getId(), entry.getEntryTimestamp(), entry.getPunchType())).toList();
    }

    private static List<DailyTimeSummaryDTO> replace(List<DailyTimeSummaryDTO> days, Map<LocalDate, Snapshot> replacements) {
        return days.stream().map(day -> {
            var replacement = replacements.get(day.getDate());
            if (replacement == null) return day;
            var updated = new DailyTimeSummaryDTO(day.getUsername(), day.getDate(), replacement.workedMinutes(),
                    replacement.breakMinutes(), List.of(), null, false, null);
            updated.setHasTrackedEntries(!replacement.punches().isEmpty());
            updated.setExpectedMinutes(replacement.expectedMinutes());
            return updated;
        }).toList();
    }

    private static PayrollGrossCalculator.Result gross(PayrollTerms terms, LocalDate start, LocalDate end,
                                                        List<DailyTimeSummaryDTO> days, PayrollPeriodData inputs) {
        return PayrollGrossCalculator.calculate(terms, start, end, days, null, false, null, inputs);
    }

    private static PayrollGrossCalculator.Result gross(PayrollCalculationService.Calculation snapshot, List<DailyTimeSummaryDTO> days) {
        var work = snapshot.workPeriod();
        if (work != null) {
            return PayrollGrossCalculator.calculateRollingHourly(snapshot.terms(), work.start(), work.end(), days, work.absencePayments());
        }
        var inputs = snapshot.periodInputs() == null ? null : snapshot.periodInputs().data();
        return gross(snapshot.terms(), snapshot.periodStart(), snapshot.periodEnd(), days, inputs);
    }

    private static Map<String, BigDecimal> components(PayrollGrossCalculator.Result gross) {
        Map<String, BigDecimal> amounts = new LinkedHashMap<>();
        amounts.put("Base salary", gross.base());
        amounts.put("Overtime premium", gross.premium());
        amounts.putAll(gross.extraEarnings());
        return amounts;
    }

    private static boolean afterExit(LocalDate date, PayrollTerms terms) {
        return terms.exitDate() != null && date.isAfter(terms.exitDate());
    }

    private static LocalDate earlier(LocalDate first, LocalDate second) {
        return first.isBefore(second) ? first : second;
    }

    private static LocalDate later(LocalDate first, LocalDate second) {
        return first.isAfter(second) ? first : second;
    }
}
