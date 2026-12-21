package com.chrono.chrono.services;

import com.chrono.chrono.dto.CorrectionImpactDTO;
import com.chrono.chrono.dto.CorrectionImpactDTO.Punch;
import com.chrono.chrono.dto.CorrectionImpactDTO.Snapshot;
import com.chrono.chrono.dto.DailyTimeSummaryDTO;
import com.chrono.chrono.dto.TimePeriodSummaryDTO;
import com.chrono.chrono.dto.TimeTrackingEntryDTO;
import com.chrono.chrono.entities.TimeCorrectionTrace;
import com.chrono.chrono.entities.TimeTrackingEntry.PunchType;
import com.chrono.chrono.entities.User;
import com.chrono.chrono.services.payroll.PayrollGrossCalculator;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class PayrollTimeImpactCalculatorTest {
    private final LocalDate date = LocalDate.of(2026, 9, 7);
    private final LocalDate start = date.withDayOfMonth(1);
    private final LocalDate end = date.plusDays(1);
    private final User user = new User();
    private final PayrollTermsService payrollTerms = mock(PayrollTermsService.class);
    private final TimeTrackingService tracking = mock(TimeTrackingService.class);
    private final EmploymentModelHistoryService employment = mock(EmploymentModelHistoryService.class);
    private final PayrollTimeImpactCalculator calculator = new PayrollTimeImpactCalculator(payrollTerms, tracking, employment);
    private final com.chrono.chrono.services.payroll.PayrollTerms terms = PayrollTestTerms.change(
            PayrollTestTerms.swiss(), Map.of("payType", "HOURLY", "amount", "30", "weeklyHours", "10"));

    @Test
    void estimateComparesHourlyBaseAcrossTheSameRecordedPeriod() {
        var before = punches(date, 1L, 360);
        var after = punches(date, null, 480);
        var impact = CorrectionImpactDTO.comparison(date, List.of(4L), "revision", before, after, null,
                CorrectionImpactDTO.Status.PENDING, null, null, null);
        LocalDate timeStart = start.minusDays(1);
        user.setIsHourly(true);
        when(tracking.getCurrentBerlinDate()).thenReturn(end.plusDays(1));
        var resolved = new PayrollTermsService.Resolved(5L, terms);
        when(payrollTerms.resolve(user, date, date)).thenReturn(resolved);
        when(payrollTerms.resolve(user, timeStart, end)).thenReturn(resolved);
        when(employment.resolveUserSnapshotsForRange(user, timeStart, end)).thenReturn(Map.of(date, user));
        when(tracking.getUserPeriodSummary(user, timeStart, end)).thenReturn(new TimePeriodSummaryDTO("fixture",
                timeStart, end, 840, 0, 0, 840, 840, List.of(day(date, before), day(end, punches(end, 5L, 480)))));

        assertEquals(new PayrollTimeImpactCalculator.Estimate(new BigDecimal("60.00"), "CHF", start, end),
                calculator.estimate(user, impact));
        var mismatch = CorrectionImpactDTO.comparison(date, List.of(4L), "revision", punches(date, 11L, 360),
                after, null, CorrectionImpactDTO.Status.PENDING, null, null, null);
        assertNull(calculator.estimate(user, mismatch));
    }

    @Test
    void componentDifferencesIncludeTheWeeklyPremiumOnlyWhenTheSavedDayMatches() {
        var before = punches(date, 1L, 360);
        var after = punches(date, 3L, 480);
        var days = List.of(day(date, after), day(end, punches(end, 5L, 480)));
        var gross = PayrollGrossCalculator.calculate(terms, start, end, days, null, false, null);
        var saved = new PayrollCalculationService.Calculation(1L, terms, start, end, days, gross, Map.of(), Map.of(), "");
        var trace = new TimeCorrectionTrace(user, 4L, date, Instant.EPOCH, before, after, null, null);

        assertEquals(Map.of("Base salary", new BigDecimal("60.00"), "Overtime premium", new BigDecimal("15.00")),
                calculator.componentDifferences(saved, List.of(trace)));
        assertTrue(calculator.componentDifferences(saved, List.of(trace, trace)).isEmpty());
        var unconfirmed = new TimeCorrectionTrace(user, 4L, date, Instant.EPOCH, before, punches(date, 9L, 480), null, null);
        assertTrue(calculator.componentDifferences(saved, List.of(unconfirmed)).isEmpty());
    }

    private static Snapshot punches(LocalDate date, Long initialId, int minutes) {
        var start = date.atTime(8, 0);
        return new Snapshot(List.of(new Punch(initialId, start, PunchType.START),
                new Punch(initialId == null ? null : initialId + 1, start.plusMinutes(minutes), PunchType.ENDE)),
                minutes, 0, 0);
    }

    private static DailyTimeSummaryDTO day(LocalDate date, Snapshot snapshot) {
        var entries = snapshot.punches().stream().map(punch -> new TimeTrackingEntryDTO(punch.id(), "fixture",
                null, null, null, null, null, null, null, null, true, punch.timestamp(), punch.type(),
                null, false, null)).toList();
        var day = new DailyTimeSummaryDTO("fixture", date, snapshot.workedMinutes(), snapshot.breakMinutes(),
                entries, null, false, null);
        day.setExpectedMinutes(snapshot.expectedMinutes());
        return day;
    }
}
