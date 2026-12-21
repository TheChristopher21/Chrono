package com.chrono.chrono.services;

import com.chrono.chrono.dto.DailyTimeSummaryDTO;
import com.chrono.chrono.dto.TimePeriodSummaryDTO;
import com.chrono.chrono.entities.*;
import com.chrono.chrono.services.payroll.PayrollGrossCalculator;
import com.chrono.chrono.services.payroll.PayrollPeriodData;
import com.chrono.chrono.services.payroll.PayrollTerms;
import com.chrono.chrono.services.payroll.SwissSourceTax;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class PayrollCalculationServiceTest {
    final PayrollTermsService terms=mock(PayrollTermsService.class);
    final TimeTrackingService tracking=mock(TimeTrackingService.class);
    final TaxCalculationService tax=mock(TaxCalculationService.class);
    final EmploymentModelHistoryService history=mock(EmploymentModelHistoryService.class);
    final PayrollLedgerService ledger=mock(PayrollLedgerService.class);
    final ObjectMapper json=new ObjectMapper().findAndRegisterModules();
    final PayrollCalculationService service=new PayrollCalculationService(terms,tracking,tax,json,history,ledger);
    final LocalDate start=LocalDate.of(2026,1,1),end=LocalDate.of(2026,1,31);
    final User user=new User();
    private Payslip draft() {
        var rule=PayrollTestTerms.swiss();
        when(terms.resolve(user,start,end)).thenReturn(new PayrollTermsService.Resolved(1L,rule));
        when(tracking.getUserPeriodSummary(user,start,end)).thenReturn(new TimePeriodSummaryDTO("fixture",start,end,480,0,480,0,0,List.of(PayrollGrossCalculatorTest.day(start,480))));
        when(ledger.before(eq(user),any(),any(),anyMap())).thenReturn(new PayrollLedgerService.History(List.of(),List.of(),true));
        when(ledger.thirteenth(any(),any(),any(),any(),any())).thenReturn(java.math.BigDecimal.ZERO);
        readStoredSnapshot();
        when(tax.calculateRun(eq(user),any(),eq(start),eq(end),eq(rule),any())).thenReturn(new TaxCalculationService.Result(Map.of("AHV",265.0),Map.of("AHV",265.0),"rules 2026"));
        var calculation=service.calculate(user,start,end,null,false);
        Payslip slip=new Payslip(); slip.setUser(user); slip.setPeriodStart(start); slip.setPeriodEnd(end);
        slip.setGrossSalary(5000.0); slip.setDeductions(265.0); slip.setNetSalary(4735.0); slip.setEmployerContributions(265.0); slip.setCurrency("CHF");
        slip.setEarnings(List.of(new PayComponent("Base salary",5000.0))); slip.setDeductionsList(List.of(new PayComponent("AHV",265.0))); slip.setEmployerContribList(List.of(new PayComponent("AHV",265.0)));
        slip.setCalculationVersion(PayrollCalculationService.VERSION); slip.setCalculationSnapshot(service.snapshot(calculation)); return slip;
    }
    @Test void validatesUnchangedSnapshotButRejectsEditedComponentsEvenIfTotalMatches() {
        var slip=draft(); assertDoesNotThrow(()->service.validateDraft(slip));
        slip.setEarnings(List.of(new PayComponent("Base salary",4900.0),new PayComponent("Invented premium",100.0)));
        assertThrows(IllegalStateException.class,()->service.validateDraft(slip));
    }
    @Test void changedTimeOrNewEffectiveRulesRequireNewDraftWithoutMutatingOldAmounts() {
        var slip=draft(); String original=slip.getCalculationSnapshot();
        when(tracking.getUserPeriodSummary(user,start,end)).thenReturn(new TimePeriodSummaryDTO("fixture",start,end,600,0,480,120,0,List.of(PayrollGrossCalculatorTest.day(start,600))));
        assertThrows(IllegalStateException.class,()->service.validateDraft(slip));
        assertEquals(original,slip.getCalculationSnapshot()); assertEquals(5000.0,slip.getGrossSalary());
    }
    @Test void refusesLegacyDraftInsteadOfRecalculatingItInPlace() {
        var slip=new Payslip(); slip.setGrossSalary(5000.01);
        assertThrows(IllegalStateException.class,()->service.validateDraft(slip));
        assertEquals(5000.01,slip.getGrossSalary()); verifyNoInteractions(terms,tracking,tax);
    }
    @Test void overtimeCannotUseHoursEarnedAfterPeriodEnd() {
        var slip=draft(); user.setTrackingBalanceInMinutes(600);
        when(tracking.getPayrollOvertimeBalance(user,end)).thenReturn(60);
        assertThrows(IllegalStateException.class,()->service.calculate(user,start,end,2.0,true));
    }
    @Test void hourlyPayCannotApplyNewMonthlyRulesToThePreviousPartOfTheSameWeek() {
        var rule=PayrollTestTerms.change(PayrollTestTerms.swiss(),Map.of("payType","HOURLY","amount","30"));
        when(terms.resolve(user,start,end)).thenReturn(new PayrollTermsService.Resolved(2L,rule));
        when(terms.resolve(user,LocalDate.of(2025,12,29),end)).thenThrow(new IllegalStateException("Lohnregeln ändern innerhalb des Zeitraums"));
        assertThrows(IllegalStateException.class,()->service.calculate(user,start,end,null,false));
        verifyNoInteractions(tracking,tax);
    }

    @Test void rollingHourlyUsesThePayoutMonthAndPaysOnlyWorkWithinTheCutoff() {
        var workStart = LocalDate.of(2026, 11, 20);
        var workEnd = LocalDate.of(2026, 12, 21);
        var payoutDate = LocalDate.of(2026, 12, 24);
        var financialStart = LocalDate.of(2026, 12, 1);
        var financialEnd = LocalDate.of(2026, 12, 31);
        var configuration = mock(PayrollConfigurationService.class);
        when(configuration.resolve(user, financialStart, financialEnd)).thenReturn(PayrollExtendedCalculationTest.coverage());
        var rolling = rollingHourlyService(workEnd, configuration);
        stubWorkedDays(List.of(
                PayrollGrossCalculatorTest.day(workStart.minusDays(4), 120),
                PayrollGrossCalculatorTest.day(workStart, 480),
                PayrollGrossCalculatorTest.day(workEnd.minusDays(3), 480),
                PayrollGrossCalculatorTest.day(workEnd, 54)));

        var result = rolling.calculateRollingHourly(user, workStart, workEnd, payoutDate);

        assertEquals(financialStart, result.periodStart());
        assertEquals(financialEnd, result.periodEnd());
        assertEquals(new PayrollCalculationService.WorkPeriod(workStart, workEnd, payoutDate, List.of()), result.workPeriod());
        assertEquals(0, new BigDecimal("507.00").compareTo(result.gross().base()));
        assertEquals(0, result.gross().payout().signum());
        assertEquals(0, result.gross().paidOvertimeMinutes());
        assertEquals(30, result.swissBasis().insuranceDays());
        assertTrue(result.employee().containsKey("AHV/IV/EO"));
        verify(tracking).getUserPeriodSummary(user, workStart.minusDays(4), workEnd);
        verify(tracking, never()).getPayrollOvertimeBalance(eq(user), any());
    }

    @Test void rollingHourlyUsesDecemberPayrollForWorkEntirelyInNovember() {
        var workStart = LocalDate.of(2026, 11, 1);
        var workEnd = LocalDate.of(2026, 11, 30);
        var payoutDate = LocalDate.of(2026, 12, 5);
        var financialStart = LocalDate.of(2026, 12, 1);
        var financialEnd = LocalDate.of(2026, 12, 31);
        var configuration = mock(PayrollConfigurationService.class);
        when(configuration.resolve(user, financialStart, financialEnd)).thenReturn(PayrollExtendedCalculationTest.coverage());
        var rolling = rollingHourlyService(payoutDate, configuration);
        stubWorkedDays(List.of(PayrollGrossCalculatorTest.day(workEnd, 480)));

        var result = rolling.calculateRollingHourly(user, workStart, workEnd, payoutDate);

        assertEquals(financialStart, result.periodStart());
        assertEquals(financialEnd, result.periodEnd());
        assertEquals(new PayrollCalculationService.WorkPeriod(workStart, workEnd, payoutDate, List.of()), result.workPeriod());
        assertEquals(0, new BigDecimal("240.00").compareTo(result.gross().base()));
        verify(terms).resolve(user, financialStart, financialEnd);
        verify(tracking).getUserPeriodSummary(user, LocalDate.of(2026, 10, 26), workEnd);
    }

    @Test void rollingHourlyRejectsAnOpenPunchOnTheCurrentDay() {
        var today = LocalDate.of(2026, 12, 21);
        var configuration = mock(PayrollConfigurationService.class);
        var rolling = rollingHourlyService(today, configuration);
        var openDay = new DailyTimeSummaryDTO("fixture", today, 0, 0, List.of(), null, false,
                new DailyTimeSummaryDTO.PrimaryTimes(null, null, true));
        stubWorkedDays(List.of(openDay));

        assertThrows(IllegalStateException.class,
                () -> rolling.calculateRollingHourly(user, today.minusWeeks(4), today, today.plusDays(3)));
        verify(tracking).getUserPeriodSummary(eq(user), any(), eq(today));
        verifyNoInteractions(configuration);
    }

    @Test void rollingHourlyRejectsFutureWorkEvenWhenThePayoutDateIsLater() {
        var today = LocalDate.of(2026, 12, 21);
        var configuration = mock(PayrollConfigurationService.class);
        var rolling = rollingHourlyService(today, configuration);

        assertThrows(IllegalStateException.class,
                () -> rolling.calculateRollingHourly(user, today.minusWeeks(4), today.plusDays(1), today.plusDays(3)));
        verifyNoInteractions(tracking, configuration);
    }

    @Test void rollingHourlyDraftCanBeApprovedOnTheDayAfterTheCutoff() {
        var cutoff = LocalDate.of(2026, 12, 21);
        var rolling = rollingHourlyService(cutoff, decemberCoverage());
        var slip = rollingDraft(rolling, cutoff);

        var tooEarly = assertThrows(IllegalStateException.class, () -> rolling.validateDraft(slip));
        assertTrue(tooEarly.getMessage().contains("Tag nach dem letzten Arbeitstag"));

        doReturn(cutoff.plusDays(1)).when(rolling).payrollToday();
        assertDoesNotThrow(() -> rolling.validateDraft(slip));
    }

    @Test void rollingHourlyDraftCannotBeApprovedAfterRecordedWorkChanges() {
        var cutoff = LocalDate.of(2026, 12, 21);
        var rolling = rollingHourlyService(cutoff, decemberCoverage());
        var slip = rollingDraft(rolling, cutoff);
        var savedSnapshot = slip.getCalculationSnapshot();

        doReturn(cutoff.plusDays(1)).when(rolling).payrollToday();
        stubWorkedDays(List.of(PayrollGrossCalculatorTest.day(cutoff, 540)));
        var stale = assertThrows(IllegalStateException.class, () -> rolling.validateDraft(slip));

        assertTrue(stale.getMessage().contains("Zeitdaten oder Lohngrundlagen"));
        assertEquals(savedSnapshot, slip.getCalculationSnapshot());
        assertEquals(240.0, slip.getGrossSalary());
    }

    @Test void rollingHourlyCarriesReviewedAbsencesAcrossMonthsOnlyWithinTheWorkDates() {
        var workStart = LocalDate.of(2026, 11, 20);
        var cutoff = LocalDate.of(2026, 12, 21);
        var november = workStart.withDayOfMonth(1);
        var december = cutoff.withDayOfMonth(1);
        var inputs = mock(PayrollPeriodInputService.class);
        var rule = hourlyRule(Map.of("contract", Map.of(
                "salaryProration", "THIRTY_DAYS", "pensionProration", "FULL", "thirteenthFrequency", "NONE",
                "hourlyAllowance", Map.of("vacationMode", "PAID_ABSENCE", "vacationRate", "0", "holidayRate", "0",
                        "allowanceBase", "BASE_ONLY", "allowancesInThirteenth", false, "paidAbsencesInThirteenth", false))));
        var novemberReview = new PayrollPeriodInputService.Reference(3L, "November review", new PayrollPeriodData(List.of(
                vacation(workStart.minusDays(1), 240), vacation(workStart, 120)), null));
        var decemberReview = new PayrollPeriodInputService.Reference(4L, "December review", new PayrollPeriodData(List.of(
                vacation(cutoff.minusDays(1), 60), vacation(cutoff.plusDays(1), 240)), null));
        when(inputs.resolve(user, november, december.minusDays(1))).thenReturn(Optional.of(novemberReview));
        when(inputs.resolve(user, december, december.plusDays(30))).thenReturn(Optional.of(decemberReview));
        var rolling = rollingHourlyService(cutoff, decemberCoverage(), rule, Optional.of(inputs));
        stubWorkedDays(List.of(PayrollGrossCalculatorTest.day(cutoff, 480)));

        var result = rolling.calculateRollingHourly(user, workStart, cutoff, cutoff.plusDays(3));

        assertEquals(0, new BigDecimal("90.00").compareTo(result.gross().extraEarnings().get("Paid vacation")));
        assertEquals(0, new BigDecimal("330.00").compareTo(result.gross().total()));
        assertEquals(List.of(novemberReview, decemberReview), result.workPeriod().inputs());
        verify(inputs).requireHourlyAbsenceReview(user, workStart, december.minusDays(1), rule, novemberReview);
        verify(inputs).requireHourlyAbsenceReview(user, december, cutoff, rule, decemberReview);
    }

    private PayrollCalculationService rollingHourlyService(LocalDate today, PayrollConfigurationService configuration) {
        return rollingHourlyService(today, configuration, hourlyRule(Map.of()), Optional.empty());
    }

    private static PayrollTerms hourlyRule(Map<String, ?> additions) {
        Map<String, Object> changes = new HashMap<>(Map.of("payType", "HOURLY", "amount", "30"));
        changes.putAll(additions);
        return PayrollTestTerms.change(PayrollTestTerms.swiss(), changes);
    }

    private PayrollCalculationService rollingHourlyService(LocalDate today, PayrollConfigurationService configuration,
            PayrollTerms rule, Optional<PayrollPeriodInputService> inputs) {
        user.setIsHourly(true);
        when(terms.resolve(eq(user), any(), any())).thenReturn(new PayrollTermsService.Resolved(2L, rule));
        when(history.resolveUserSnapshotsForRange(eq(user), any(), any())).thenReturn(Map.of(start, user));
        when(ledger.before(eq(user), eq(rule), any(), anyMap())).thenReturn(new PayrollLedgerService.History(List.of(), List.of(), true));
        when(ledger.thirteenth(eq(rule), any(), any(), any(), any())).thenReturn(BigDecimal.ZERO);
        var taxes = new TaxCalculationService(configuration, terms, new SwissSourceTax());
        var rolling = spy(new PayrollCalculationService(terms, tracking, taxes, json, history, ledger, inputs));
        doReturn(today).when(rolling).payrollToday();
        return rolling;
    }

    private PayrollConfigurationService decemberCoverage() {
        var configuration = mock(PayrollConfigurationService.class);
        when(configuration.resolve(user, LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 31)))
                .thenReturn(PayrollExtendedCalculationTest.coverage());
        return configuration;
    }

    private Payslip rollingDraft(PayrollCalculationService rolling, LocalDate cutoff) {
        stubWorkedDays(List.of(PayrollGrossCalculatorTest.day(cutoff, 480)));
        readStoredSnapshot();
        var calculation = rolling.calculateRollingHourly(user, cutoff.minusWeeks(4), cutoff, cutoff.plusDays(3));
        var deductions = new TaxCalculationService.Result(calculation.employee(), calculation.employer());
        var slip = new Payslip();
        slip.setUser(user);
        slip.setPeriodStart(calculation.periodStart());
        slip.setPeriodEnd(calculation.periodEnd());
        slip.setWorkPeriodStart(calculation.workPeriod().start());
        slip.setWorkPeriodEnd(calculation.workPeriod().end());
        slip.setPayoutDate(calculation.workPeriod().payoutDate());
        slip.setCurrency(calculation.terms().currency());
        slip.setCalculationVersion(PayrollCalculationService.VERSION);
        slip.setCalculationSnapshot(rolling.snapshot(calculation));
        slip.setGrossSalary(calculation.gross().total().doubleValue());
        slip.setDeductions(deductions.getEmployeeTotal());
        slip.setEmployerContributions(deductions.getEmployerTotal());
        slip.setEarnings(payComponents(PayrollGrossCalculator.earnings(calculation.gross())));
        slip.setDeductionsList(payComponents(calculation.employee()));
        slip.setEmployerContribList(payComponents(calculation.employer()));
        return slip;
    }

    private void readStoredSnapshot() {
        when(ledger.read(any())).thenAnswer(request -> json.readValue(
                request.<Payslip>getArgument(0).getCalculationSnapshot(), PayrollCalculationService.Calculation.class));
    }

    private static List<PayComponent> payComponents(Map<String, Double> amounts) {
        return amounts.entrySet().stream().map(item -> new PayComponent(item.getKey(), item.getValue())).toList();
    }

    private static PayrollPeriodData.AbsencePayment vacation(LocalDate date, int minutes) {
        return new PayrollPeriodData.AbsencePayment(date, "VACATION", minutes, new BigDecimal("30"), BigDecimal.ONE);
    }

    private void stubWorkedDays(List<DailyTimeSummaryDTO> days) {
        when(tracking.getUserPeriodSummary(eq(user), any(), any())).thenAnswer(request ->
                new TimePeriodSummaryDTO("fixture", request.getArgument(1), request.getArgument(2), 0, 0, 0, 0, 0, days));
    }

    @Test void payoutRejectsAContractWhoseWeeklyHoursDisagreeWithTheTimeAccount() {
        draft(); user.setTrackingBalanceInMinutes(600); user.setIsHourly(false);
        user.setDailyWorkHours(8.5); user.setExpectedWorkDays(5);
        when(history.resolveUserSnapshotsForRange(user,start,end)).thenReturn(Map.of(start,user));
        var failure=assertThrows(IllegalStateException.class,()->service.calculate(user,start,end,1.0,true));
        assertTrue(failure.getMessage().contains("Arbeitszeitmodell"));
        user.setDailyWorkHours(8.0);
        when(tracking.getPayrollOvertimeBalance(user,end)).thenReturn(600);
        assertEquals(60, service.calculate(user,start,end,1.0,true).gross().paidOvertimeMinutes());
    }
    @Test void provisionalReversalCannotFundAnotherEmploymentModelTimeAccount() {
        LocalDate february = LocalDate.of(2026, 2, 1), februaryEnd = LocalDate.of(2026, 2, 28);
        user.setTrackingBalanceInMinutes(0);
        when(terms.resolve(user, february, februaryEnd)).thenReturn(new PayrollTermsService.Resolved(1L, PayrollTestTerms.swiss()));
        when(tracking.getUserPeriodSummary(user, february, februaryEnd)).thenReturn(new TimePeriodSummaryDTO("fixture", february, februaryEnd, 0, 0, 0, 0, 0, List.of()));
        when(tracking.getPayrollOvertimeAccountStart(eq(user), any())).thenAnswer(i -> ((LocalDate) i.getArgument(1)).getMonthValue() == 1 ? start : february);
        var reversal = new Payslip(); reversal.setPeriodEnd(end); reversal.setPayoutOvertime(true); reversal.setOvertimeHours(-1.5);
        assertThrows(IllegalStateException.class, () -> service.calculate(user, february, februaryEnd, 1.0, true, Map.of(1L, reversal), 0));
        verifyNoInteractions(tax);
    }

    @ParameterizedTest
    @CsvSource({"100,42.5", "80,34", "33,14.025", "15,6.375"})
    void percentagePayoutUsesTheTimeModelsContractual425HourBasis(int percent, String weeklyHours) {
        draft(); user.setIsHourly(false); user.setIsPercentage(true); user.setWorkPercentage(percent);
        user.setExpectedWorkDays(5); user.setTrackingBalanceInMinutes(600);
        var rule = PayrollTestTerms.change(PayrollTestTerms.swiss(), Map.of("weeklyHours", weeklyHours));
        assertDoesNotThrow(() -> PayrollTermsService.validate(rule));
        when(terms.resolve(user,start,end)).thenReturn(new PayrollTermsService.Resolved(2L,rule));
        when(history.resolveUserSnapshotsForRange(user,start,end)).thenReturn(Map.of(start,user));
        when(tracking.getPayrollOvertimeBalance(user,end)).thenReturn(600);
        when(tax.calculateRun(eq(user),any(),eq(start),eq(end),eq(rule),any()))
                .thenReturn(new TaxCalculationService.Result(Map.of(),Map.of()));
        var result = service.calculate(user,start,end,1.0,true);
        assertEquals(60,result.gross().paidOvertimeMinutes());
        assertEquals(new java.math.BigDecimal("37.50"),result.gross().payout());
    }

    @Test void percentagePayoutRejectsTheOld40HourAssumptionAndZeroPercentage() {
        draft(); user.setIsHourly(false); user.setIsPercentage(true); user.setWorkPercentage(100);
        user.setExpectedWorkDays(5); user.setTrackingBalanceInMinutes(600);
        when(history.resolveUserSnapshotsForRange(user,start,end)).thenReturn(Map.of(start,user));
        assertTrue(assertThrows(IllegalStateException.class, () -> service.calculate(user,start,end,1.0,true))
                .getMessage().contains("Arbeitszeitmodell"));
        user.setWorkPercentage(0);
        assertTrue(assertThrows(IllegalStateException.class, () -> service.calculate(user,start,end,1.0,true))
                .getMessage().contains("Arbeitspensum"));
    }
}
