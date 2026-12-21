package com.chrono.chrono.services;

import com.chrono.chrono.entities.*;
import com.chrono.chrono.repositories.*;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import org.junit.jupiter.api.Test;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Optional;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class PayrollApprovalGuardTest {
    private final UserRepository users = mock(UserRepository.class);
    private final PayslipRepository slips = mock(PayslipRepository.class);
    private final EntityManager entities = mock(EntityManager.class);
    private final TimeTrackingService tracking = mock(TimeTrackingService.class);
    private final PayrollApprovalGuard guard = new PayrollApprovalGuard(users, slips, entities, mock(PayrollCalculationService.class), tracking);

    private Payslip draft(long id) {
        User user = new User(); user.setId(7L); user.setTrackingBalanceInMinutes(120);
        when(users.findByIdForUpdate(7L)).thenReturn(Optional.of(user));
        Payslip slip = new Payslip(); slip.setId(id); slip.setUser(user);
        slip.setPeriodStart(LocalDate.of(2026, 9, 1)); slip.setPeriodEnd(LocalDate.of(2026, 9, 30));
        slip.setGrossSalary(5000.0); slip.setDeductions(650.0); slip.setNetSalary(4350.0); slip.setEmployerContributions(700.0);
        slip.setEarnings(List.of(new PayComponent("Lohn", 5000.0)));
        slip.setDeductionsList(List.of(new PayComponent("AHV", 265.0), new PayComponent("Weitere", 385.0)));
        slip.setEmployerContribList(List.of(new PayComponent("Beiträge", 700.0)));
        return slip;
    }

    @Test void acceptsBalancedAmountsAndDoesNotChangeThePayslip() {
        Payslip slip = draft(1);
        guard.validate(List.of(slip));
        assertFalse(slip.isApproved());
        assertEquals(4350.0, slip.getNetSalary());
        verify(entities).refresh(slip, LockModeType.PESSIMISTIC_WRITE);
        verify(slips, never()).save(any());
    }
    @Test void rejectsNegativeNetBeforeAnyWrite() {
        Payslip slip = draft(1); slip.setNetSalary(-1.0);
        assertThrows(IllegalStateException.class, () -> guard.validate(List.of(slip)));
        verify(slips, never()).save(any());
    }
    @Test void rejectsNonFiniteAndMissingMoney() {
        Payslip slip = draft(1); slip.setGrossSalary(Double.NaN);
        assertThrows(IllegalStateException.class, () -> PayrollApprovalGuard.validateAmounts(slip));
        slip.setGrossSalary(Double.POSITIVE_INFINITY);
        assertThrows(IllegalStateException.class, () -> PayrollApprovalGuard.validateAmounts(slip));
        slip.setGrossSalary(null);
        assertThrows(IllegalStateException.class, () -> PayrollApprovalGuard.validateAmounts(slip));
    }
    @Test void checksNetAndComponentsIndependently() {
        Payslip slip = draft(1); slip.setNetSalary(4349.99);
        assertThrows(IllegalStateException.class, () -> PayrollApprovalGuard.validateAmounts(slip));
        slip.setNetSalary(4350.0); slip.setDeductionsList(List.of(new PayComponent("Abzug", 649.99)));
        assertThrows(IllegalStateException.class, () -> PayrollApprovalGuard.validateAmounts(slip));
    }
    @Test void acceptsBinaryFloatingPointResidueAtTheCentBoundary() {
        Payslip slip = draft(1); slip.setGrossSalary(0.1 + 0.2); slip.setDeductions(0.1); slip.setNetSalary(0.2);
        slip.setEarnings(List.of(new PayComponent("A", 0.1), new PayComponent("B", 0.2)));
        slip.setDeductionsList(List.of(new PayComponent("Abzug", 0.1)));
        assertDoesNotThrow(() -> PayrollApprovalGuard.validateAmounts(slip));
    }
    @Test void rejectsOverlapWithAnApprovedPeriodIncludingSharedBoundary() {
        Payslip existing = draft(1); existing.setApproved(true); existing.setPeriodEnd(LocalDate.of(2026, 9, 1));
        Payslip next = draft(2);
        when(slips.findApprovedForUpdate(next.getUser())).thenReturn(List.of(existing));
        assertThrows(IllegalStateException.class, () -> guard.validate(List.of(next)));
    }
    @Test void rejectsOverlappingDraftsInOneBatch() {
        Payslip a = draft(1); Payslip b = draft(2);
        assertThrows(IllegalStateException.class, () -> guard.validate(List.of(a, b)));
        assertFalse(a.isApproved()); assertFalse(b.isApproved());
    }
    @Test void rejectsSharedWorkDayAcrossDifferentPayrollMonths() {
        Payslip november = draft(1);
        rolling(november, 11, "2026-10-20", "2026-11-19");
        november.setApproved(true);
        Payslip december = draft(2);
        rolling(december, 12, "2026-11-19", "2026-12-21");
        when(slips.findOriginalsForWorkPeriodCheckForUpdate(december.getUser(), true)).thenReturn(List.of(november));
        when(slips.findApprovedForUpdate(december.getUser())).thenReturn(List.of(november));

        var creation = assertThrows(IllegalStateException.class, () -> guard.validateWorkPeriodForCreation(december));
        var approval = assertThrows(IllegalStateException.class, () -> guard.validate(List.of(december)));
        assertTrue(creation.getMessage().contains("Arbeitszeitraum"));
        assertEquals(creation.getMessage(), approval.getMessage());

        december.setWorkPeriodStart(LocalDate.of(2026, 11, 20));
        assertDoesNotThrow(() -> guard.validateWorkPeriodForCreation(december));
        assertDoesNotThrow(() -> guard.validate(List.of(december)));
    }
    @Test void hoursClosingCanReuseOnlyTheBoundaryOfAnApprovedHoursClosing() {
        LocalDate first = LocalDate.of(2026, 12, 1);
        LocalDate boundary = LocalDate.of(2026, 12, 21);
        Payslip previous = hoursClosing(1, first, boundary);
        previous.setApproved(true);
        Payslip next = hoursClosing(2, boundary, boundary.plusDays(1));
        when(slips.findOriginalsForWorkPeriodCheckForUpdate(next.getUser(), true)).thenReturn(List.of(previous));
        when(slips.findApprovedForUpdate(next.getUser())).thenReturn(List.of(previous));

        assertEquals(boundary, PayrollApprovalGuard.hoursClosingBoundary(previous, boundary, boundary.plusDays(1)));
        assertEquals(first, PayrollApprovalGuard.hoursClosingBoundary(previous, first.minusDays(1), first));
        assertDoesNotThrow(() -> guard.validateWorkPeriodForCreation(next));
        assertDoesNotThrow(() -> guard.validate(List.of(next)));

        next.setWorkPeriodStart(boundary.minusDays(1));
        assertThrows(IllegalStateException.class, () -> guard.validateWorkPeriodForCreation(next));
        assertThrows(IllegalStateException.class, () -> guard.validate(List.of(next)));
    }
    @Test void twoPendingHoursClosingsCannotShareBoundaryAtCreationOrBatchApproval() {
        LocalDate boundary = LocalDate.of(2026, 12, 21);
        Payslip previous = hoursClosing(1, boundary.minusDays(1), boundary);
        Payslip next = hoursClosing(2, boundary, boundary.plusDays(1));
        when(slips.findOriginalsForWorkPeriodCheckForUpdate(next.getUser(), true)).thenReturn(List.of(previous));

        assertNull(PayrollApprovalGuard.hoursClosingBoundary(previous, boundary, boundary.plusDays(1)));
        assertThrows(IllegalStateException.class, () -> guard.validateWorkPeriodForCreation(next));
        assertThrows(IllegalStateException.class, () -> guard.validate(List.of(previous, next)));
    }
    @Test void rejectsTwoDraftsInTheSamePayrollMonthEvenWithDisjointWork() {
        Payslip first = draft(1);
        rolling(first, 12, "2026-11-20", "2026-11-30");
        Payslip second = draft(2);
        rolling(second, 12, "2026-12-01", "2026-12-21");
        when(slips.findOriginalsForWorkPeriodCheckForUpdate(second.getUser(), true)).thenReturn(List.of(first));

        var error = assertThrows(IllegalStateException.class, () -> guard.validateWorkPeriodForCreation(second));
        assertTrue(error.getMessage().contains("Lohnmonat"));
        assertTrue(error.getMessage().contains("Entwurf #1"));
    }
    @Test void rollingWorkMustAdjoinBothApprovedNeighborsWhenBackfilled() {
        Payslip october = draft(1);
        rolling(october, 10, "2026-09-20", "2026-10-20");
        october.setApproved(true);
        Payslip december = draft(3);
        rolling(december, 12, "2026-11-21", "2026-12-21");
        december.setApproved(true);
        Payslip november = draft(2);
        rolling(november, 11, "2026-10-22", "2026-11-19");
        var neighbors = List.of(october, december);

        assertTrue(PayrollApprovalGuard.workPeriodConflict(november, neighbors).contains("2026-10-21 beginnen"));
        november.setWorkPeriodStart(LocalDate.of(2026, 10, 21));
        assertTrue(PayrollApprovalGuard.workPeriodConflict(november, neighbors).contains("2026-11-20 enden"));
        november.setWorkPeriodEnd(LocalDate.of(2026, 11, 20));
        assertNull(PayrollApprovalGuard.workPeriodConflict(november, neighbors));
    }
    @Test void preservesOverlapRulesForOrdinaryDraftsAndDoesNotInferContinuityFromLegacyDates() {
        Payslip legacy = draft(1);
        legacy.setApproved(true);
        Payslip ordinary = draft(2);
        assertNull(PayrollApprovalGuard.workPeriodConflict(ordinary, List.of(legacy)));

        Payslip firstRolling = draft(3);
        rolling(firstRolling, 11, "2026-10-21", "2026-11-20");
        assertNull(PayrollApprovalGuard.workPeriodConflict(firstRolling, List.of(legacy)));
    }

    private static void rolling(Payslip slip, int payrollMonth, String workStart, String workEnd) {
        YearMonth month = YearMonth.of(2026, payrollMonth);
        slip.setPeriodStart(month.atDay(1));
        slip.setPeriodEnd(month.atEndOfMonth());
        slip.setWorkPeriodStart(LocalDate.parse(workStart));
        slip.setWorkPeriodEnd(LocalDate.parse(workEnd));
    }

    private Payslip hoursClosing(long id, LocalDate workStart, LocalDate workEnd) {
        Payslip slip = draft(id);
        slip.setPeriodStart(workStart);
        slip.setPeriodEnd(workEnd);
        slip.setWorkPeriodStart(workStart);
        slip.setWorkPeriodEnd(workEnd);
        slip.setSettledWorkMinutes(60);
        slip.setGrossSalary(0.0);
        slip.setDeductions(0.0);
        slip.setNetSalary(0.0);
        slip.setEmployerContributions(0.0);
        slip.setEarnings(List.of());
        slip.setDeductionsList(List.of());
        slip.setEmployerContribList(List.of());
        return slip;
    }

    @Test void rejectsAccumulatedOvertimeBeyondBalance() {
        Payslip a = draft(1); Payslip b = draft(2);
        a.setPeriodStart(LocalDate.of(2026, 8, 1)); a.setPeriodEnd(LocalDate.of(2026, 8, 31));
        for (Payslip slip : List.of(a,b)) { slip.setPayoutOvertime(true); slip.setOvertimeHours(1.5); }
        when(tracking.getPayrollOvertimeBalance(any(), any())).thenReturn(120);
        assertThrows(IllegalStateException.class, () -> guard.validate(List.of(a,b)));
    }
    @Test void acceptsAnExactMinuteAndRejectsFractionalMinutes() {
        Payslip a = draft(1); a.setPayoutOvertime(true); a.setOvertimeHours(1.0 / 60);
        when(tracking.getPayrollOvertimeBalance(any(), any())).thenReturn(1);
        assertDoesNotThrow(() -> guard.validate(List.of(a)));
        a.setOvertimeHours(0.001);
        assertThrows(IllegalArgumentException.class, () -> guard.validate(List.of(a)));
    }
    @Test void cumulativeBatchCannotSpendLaterEarnedHoursOnEarlierPeriods() {
        Payslip a = draft(1), b = draft(2);
        a.setPeriodStart(LocalDate.of(2026, 8, 1)); a.setPeriodEnd(LocalDate.of(2026, 8, 31));
        for (Payslip slip : List.of(a,b)) { slip.setPayoutOvertime(true); slip.setOvertimeHours(1.0); }
        when(tracking.getPayrollOvertimeBalance(any(), eq(a.getPeriodEnd()))).thenReturn(60);
        when(tracking.getPayrollOvertimeBalance(any(), eq(b.getPeriodEnd()))).thenReturn(90);
        var error = assertThrows(IllegalStateException.class, () -> guard.validate(List.of(b,a)));
        assertTrue(error.getMessage().contains("gesammelten Auszahlungen"));
        when(tracking.getPayrollOvertimeBalance(any(), eq(b.getPeriodEnd()))).thenReturn(120);
        assertDoesNotThrow(() -> guard.validate(List.of(b,a)));
    }
    @Test void leavesAlreadyApprovedHistoricalValuesUntouched() {
        Payslip old = draft(1); old.setApproved(true); old.setNetSalary(-10.0);
        assertDoesNotThrow(() -> guard.validate(List.of(old)));
        assertEquals(-10.0, old.getNetSalary());
    }
    @Test void reversalFromAnEarlierTimeAccountCannotFinanceAPayoutInTheNewAccount() {
        Payslip correction = draft(1), next = draft(2), original = draft(99);
        User user = next.getUser(); user.setTrackingBalanceInMinutes(0);
        when(users.findByIdForUpdate(7L)).thenReturn(Optional.of(user));
        for (Payslip slip : List.of(correction, next, original)) slip.setUser(user);
        correction.setPeriodStart(LocalDate.of(2026, 1, 1)); correction.setPeriodEnd(LocalDate.of(2026, 1, 31));
        original.setPeriodStart(correction.getPeriodStart()); original.setPeriodEnd(correction.getPeriodEnd()); original.setApproved(true);
        correction.setCorrectionOfId(99L); correction.setCorrectionBatch("old-account"); correction.setPayoutOvertime(true); correction.setOvertimeHours(-1.5);
        next.setPeriodStart(LocalDate.of(2026, 2, 1)); next.setPeriodEnd(LocalDate.of(2026, 2, 28)); next.setPayoutOvertime(true); next.setOvertimeHours(1.0);
        when(slips.findByCorrectionBatch("old-account")).thenReturn(List.of(correction));
        when(slips.findApprovedForUpdate(user)).thenReturn(List.of(original));
        when(tracking.getPayrollOvertimeAccountStart(eq(user), any())).thenAnswer(i -> ((LocalDate) i.getArgument(1)).getMonthValue() == 1
                ? LocalDate.of(2026, 1, 1) : LocalDate.of(2026, 2, 1));
        var error = assertThrows(IllegalStateException.class, () -> guard.validate(List.of(correction, next)));
        assertTrue(error.getMessage().contains("gesammelten Auszahlungen"));
        assertFalse(correction.isApproved()); assertFalse(next.isApproved());
    }
}
