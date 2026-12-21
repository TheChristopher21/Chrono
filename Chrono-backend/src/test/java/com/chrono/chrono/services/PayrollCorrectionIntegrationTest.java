package com.chrono.chrono.services;

import com.chrono.chrono.entities.*;
import com.chrono.chrono.repositories.*;
import com.chrono.chrono.services.payroll.*;
import com.chrono.chrono.dto.TimePeriodSummaryDTO;
import com.chrono.chrono.dto.CorrectionImpactDTO;
import com.chrono.chrono.dto.DailyTimeSummaryDTO;
import com.chrono.chrono.dto.PayslipDTO;
import com.chrono.chrono.dto.TimeTrackingEntryDTO;
import com.chrono.chrono.services.accounting.AccountingService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@DataJpaTest(showSql=false,properties={"spring.jpa.hibernate.ddl-auto=create-drop","spring.flyway.enabled=false"})
@ActiveProfiles("test")
@Import({PayrollService.class,PayrollCorrectionService.class,PayrollCalculationService.class,PayrollLedgerService.class,PayrollReviewService.class,
        PayrollApprovalGuard.class,TaxCalculationService.class,SwissSourceTax.class,PayrollTermsIntegrationTest.Json.class,
        PayrollTimeTraceService.class,PayrollTimeImpactCalculator.class,AccessControlService.class})
class PayrollCorrectionIntegrationTest {
    @MockitoBean PayrollTermsService terms;
    @MockitoBean PayrollConfigurationService configuration;
    @MockitoBean TimeTrackingService tracking;
    @MockitoBean EmploymentModelHistoryService employment;
    @MockitoBean EmailService mail;
    @MockitoBean PdfService pdf;
    @MockitoBean AccountingService accounting;
    @MockitoBean CorrectionRequestService correctionRequests;
    @MockitoBean UserPermissionService permissions;
    @Autowired PayrollService payroll;
    @Autowired PayrollReviewService review;
    @Autowired PayrollCorrectionService corrections;
    @Autowired PayrollLedgerService ledger;
    @Autowired PayslipRepository slips;
    @Autowired CompanyRepository companies;
    @Autowired UserRepository users;
    @Autowired TimeCorrectionTraceRepository timeCorrectionTraces;
    @Autowired TimeTrackingEntryRepository timeTrackingEntries;
    @Autowired PayrollTimeTraceOutcomeRepository timeCorrectionOutcomes;
    @Autowired PayrollTimeTraceService timeTraceService;
    @Autowired jakarta.persistence.EntityManager entities;
    @Autowired ObjectMapper json;
    @MockitoSpyBean PayrollCalculationService calculations;
    User user;
    Map<Integer,PayrollTerms> rules;
    @BeforeEach void setup() {
        var company=companies.saveAndFlush(new Company("Correction fixture"));
        user=new User(); user.setUsername("correction-"+company.getId()); user.setPersonnelNumber("fixture-"+company.getId()); user.setPassword("test-only"); user.setCountry("CH"); user.setCompany(company);
        user.setIsHourly(false); user.setDailyWorkHours(8.0); user.setExpectedWorkDays(5); user.setTrackingBalanceInMinutes(0); user=users.saveAndFlush(user);
        rules=new HashMap<>(); for(int month=1;month<=12;month++) rules.put(month,PayrollExtendedCalculationTest.terms("VD","ANNUAL"));
        when(terms.resolve(any(),any(),any())).thenAnswer(i->new PayrollTermsService.Resolved(1L,rules.get(((LocalDate)i.getArgument(1)).getMonthValue())));
        when(configuration.resolve(any(),any(),any())).thenReturn(PayrollExtendedCalculationTest.coverage());
        when(employment.resolveUserSnapshotsForRange(any(),any(),any())).thenReturn(Map.of(LocalDate.of(2026,1,1),user));
        when(tracking.getUserPeriodSummary(any(),any(),any())).thenAnswer(i->new TimePeriodSummaryDTO("fixture",i.getArgument(1),i.getArgument(2),0,0,0,0,0,List.of()));
        when(pdf.generatePayslipPdf(any())).thenAnswer(i->"fixture-"+((Payslip)i.getArgument(0)).getId()+".pdf");
    }
    Payslip approve(int month) {
        var start=LocalDate.of(2026,month,1); var slip=payroll.generatePayslip(user.getId(),start,start.withDayOfMonth(start.lengthOfMonth()),null);
        payroll.approvePayslip(slip.getId(),"fixture"); return slip;
    }
    PayrollCorrectionService.Request request() { return new PayrollCorrectionService.Request("Vertrag rückwirkend berichtigt",LocalDate.of(2026,10,16),null); }

    @Test void timeCorrectionLinksOnlyTheNewApprovedDeltaWithoutRewritingTheOriginal() {
        user.setIsHourly(true);
        users.saveAndFlush(user);
        rules.put(1, PayrollTestTerms.change(PayrollTestTerms.swiss(), Map.of("payType", "HOURLY", "amount", "30")));
        LocalDate day = LocalDate.of(2026, 1, 12);
        var before = workedDay(day, 101L, 102L, 8);
        var after = workedDay(day, 103L, 104L, 9);
        var unchanged = workedDay(day.plusDays(1), 105L, 106L, 8);
        var current = new java.util.concurrent.atomic.AtomicReference<>(before);
        when(tracking.getUserPeriodSummary(any(), any(), any())).thenAnswer(args -> new TimePeriodSummaryDTO(
                "fixture", args.getArgument(1), args.getArgument(2), 0, 0, 0, 0, 0, List.of(current.get(), unchanged)));
        var original = approve(1);
        Long originalId = original.getId();
        var originalFingerprint = fingerprint(original);
        var originalEarnings = original.getEarnings().stream().map(p -> p.getType() + ":" + p.getAmount()).toList();
        var trace = timeCorrectionTraces.saveAndFlush(new TimeCorrectionTrace(user, 1L, day, Instant.now(),
                proofSnapshot(before), proofSnapshot(after), 60, null));
        current.set(after);

        var batch = corrections.generate(original.getId(), request(), "test-admin");
        var delta = batch.get(0);
        assertFalse(timeCorrectionOutcomes.existsById(trace.getId()));
        payroll.approveBatch(List.of(delta.getId()), "time correction reviewed");
        var proof = timeTraceService.findForPayslip(delta.getId(), user).get(0);
        assertEquals(trace.getId(), proof.traceId());
        assertEquals(PayrollTimeTraceService.Status.IN_PAYSLIP, proof.status());
        assertEquals("Base salary", proof.component());
        assertEquals(0, new BigDecimal("30.00").compareTo(proof.amount()));
        assertTrue(timeTraceService.findForPayslip(originalId, user).isEmpty());

        entities.flush();
        entities.clear();
        var originalFromDatabase = slips.findById(originalId).orElseThrow();
        assertEquals(originalFingerprint, fingerprint(originalFromDatabase));
        assertEquals(originalEarnings, originalFromDatabase.getEarnings().stream().map(p -> p.getType() + ":" + p.getAmount()).toList());
    }

    @Test void rollingHourlyCorrectionUsesTheActualWorkDatesAndPreservesBothApprovedOriginals() {
        user.setIsHourly(true);
        users.saveAndFlush(user);
        var january = LocalDate.of(2026, 1, 1);
        var february = LocalDate.of(2026, 2, 1);
        var firstCutoff = LocalDate.of(2026, 1, 19);
        var secondStart = firstCutoff.plusDays(1);
        var secondCutoff = LocalDate.of(2026, 2, 20);
        var firstPayout = LocalDate.of(2026, 1, 24);
        var secondPayout = LocalDate.of(2026, 2, 24);
        var correctionDate = LocalDate.of(2026, 3, 3);
        var rule = PayrollTestTerms.change(PayrollTestTerms.swiss(),
                Map.of("payType", "HOURLY", "amount", "30", "entryDate", january.toString()));
        rules.put(1, rule);
        rules.put(2, rule);
        var correctionDay = LocalDate.of(2026, 1, 27);
        var before = workedDay(correctionDay, 203L, 204L, 8);
        var after = workedDay(correctionDay, 207L, 208L, 9);
        var current = new java.util.concurrent.atomic.AtomicReference<>(before);
        var januaryWork = workedDay(LocalDate.of(2026, 1, 12), 201L, 202L, 8);
        var moreJanuaryWork = workedDay(LocalDate.of(2026, 1, 13), 209L, 210L, 8);
        var februaryWork = workedDay(LocalDate.of(2026, 2, 12), 205L, 206L, 8);
        when(tracking.getUserPeriodSummary(any(), any(), any())).thenAnswer(args -> {
            LocalDate from = args.getArgument(1);
            LocalDate through = args.getArgument(2);
            var days = List.of(januaryWork, moreJanuaryWork, current.get(), februaryWork).stream()
                    .filter(day -> !day.getDate().isBefore(from) && !day.getDate().isAfter(through)).toList();
            return new TimePeriodSummaryDTO("fixture", from, through, 0, 0, 0, 0, 0, days);
        });

        doReturn(firstPayout).when(calculations).payrollToday();
        var first = payroll.generateRollingHourlyPayslip(user.getId(), january, firstCutoff, firstPayout, null, false);
        payroll.approvePayslip(first.getId(), "January verified");
        doReturn(secondPayout).when(calculations).payrollToday();
        var second = payroll.generateRollingHourlyPayslip(user.getId(), secondStart, secondCutoff, secondPayout, null, false);
        payroll.approvePayslip(second.getId(), "February verified");
        assertEquals(480.0, first.getGrossSalary(), 0.000001);
        assertEquals(480.0, second.getGrossSalary(), 0.000001);
        var firstFingerprint = fingerprint(first);
        var secondFingerprint = fingerprint(second);
        var trace = timeCorrectionTraces.saveAndFlush(new TimeCorrectionTrace(user, 1L, correctionDay, Instant.now(),
                proofSnapshot(before), proofSnapshot(after), 60, null));
        current.set(after);
        doReturn(correctionDate).when(calculations).payrollToday();

        var batch = corrections.generate(second.getId(),
                new PayrollCorrectionService.Request("January work corrected", correctionDate, null), "test-admin");
        assertEquals(1, batch.size());
        var delta = batch.get(0);
        assertFalse(timeCorrectionOutcomes.existsById(trace.getId()));
        payroll.approveBatch(List.of(delta.getId()), "Time correction verified");

        entities.flush();
        entities.clear();
        var januaryOriginal = slips.findById(first.getId()).orElseThrow();
        var februaryOriginal = slips.findById(second.getId()).orElseThrow();
        var approvedDelta = slips.findById(delta.getId()).orElseThrow();
        assertEquals(january, januaryOriginal.getWorkPeriodStart());
        assertEquals(firstCutoff, januaryOriginal.getWorkPeriodEnd());
        assertEquals(secondStart, februaryOriginal.getWorkPeriodStart());
        assertEquals(secondCutoff, februaryOriginal.getWorkPeriodEnd());
        assertEquals(february, februaryOriginal.getPeriodStart());
        assertEquals(LocalDate.of(2026, 2, 28), februaryOriginal.getPeriodEnd());
        assertEquals(secondPayout, februaryOriginal.getPayoutDate());
        assertEquals(firstFingerprint, fingerprint(januaryOriginal));
        assertEquals(secondFingerprint, fingerprint(februaryOriginal));
        assertTrue(approvedDelta.isApproved());
        assertEquals(februaryOriginal.getId(), approvedDelta.getCorrectionOfId());
        assertEquals(secondStart, approvedDelta.getWorkPeriodStart());
        assertEquals(secondCutoff, approvedDelta.getWorkPeriodEnd());
        assertEquals(30.0, approvedDelta.getGrossSalary(), 0.000001);
        var proof = timeTraceService.findForPayslip(approvedDelta.getId(), februaryOriginal.getUser()).get(0);
        assertEquals(trace.getId(), proof.traceId());
        assertEquals(PayrollTimeTraceService.Status.IN_PAYSLIP, proof.status());
        assertEquals("Base salary", proof.component());
        assertEquals(0, new BigDecimal("30.00").compareTo(proof.amount()));
    }

    @Test void approvedHoursClosingStaysOutOfFinancialPayrollAndCannotBeDuplicated() {
        var start = LocalDate.of(2026, 11, 20);
        var end = LocalDate.of(2026, 12, 20);
        user.setIsHourly(true);
        user.setTrackingBalanceInMinutes(960);
        users.saveAndFlush(user);
        doReturn(end.plusDays(1)).when(calculations).payrollToday();
        var userId = user.getId();
        when(tracking.getUnsettledHourlyMinutes(argThat(subject -> subject != null && userId.equals(subject.getId())), any()))
                .thenReturn(960);
        var days = List.of(workedDay(start, 301L, 302L, 8), workedDay(end, 303L, 304L, 8));
        when(tracking.getUserPeriodSummary(any(), any(), any())).thenAnswer(args ->
                new TimePeriodSummaryDTO("fixture", args.getArgument(1), args.getArgument(2), 960, 0, 0, 960, 960, days));

        var draft = payroll.generateHoursClosing(userId, start, end);
        assertTrue(draft.isHoursOnly());
        assertFalse(draft.isApproved());
        assertEquals(960, draft.getSettledWorkMinutes());
        assertNotNull(draft.getCalculationSnapshot());
        var snapshot = draft.getCalculationSnapshot();

        payroll.approvePayslip(draft.getId(), "Hours verified");
        payroll.approvePayslip(draft.getId(), "Repeated approval");
        entities.flush();
        entities.clear();
        var approved = slips.findById(draft.getId()).orElseThrow();
        assertTrue(approved.isApproved());
        assertEquals(start, approved.effectiveWorkPeriodStart());
        assertEquals(end, approved.effectiveWorkPeriodEnd());
        assertEquals(960, approved.getSettledWorkMinutes());
        assertEquals(snapshot, approved.getCalculationSnapshot());
        assertNull(approved.getPayoutDate());
        assertEquals(0.0, approved.getGrossSalary());
        assertEquals(0.0, approved.getNetSalary());
        assertTrue(ledger.originals(approved.getUser()).isEmpty());
        verify(pdf, times(1)).generatePayslipPdf(any());
        verifyNoInteractions(terms, configuration, accounting);

        assertThrows(IllegalStateException.class, () -> payroll.generateHoursClosing(userId, start, end));
        assertEquals(1, slips.count());
    }

    @Test void hoursClosingsCanShareTodaysCutoffWithoutSettlingTheSamePunchesTwice() {
        var start = LocalDate.of(2026, 11, 20);
        var today = LocalDate.of(2026, 12, 21);
        user.setIsHourly(true);
        users.saveAndFlush(user);
        var userId = user.getId();
        doReturn(today).when(calculations).payrollToday();
        var unsettledMinutes = new java.util.concurrent.atomic.AtomicInteger(480);
        when(tracking.getUnsettledHourlyMinutes(any(), eq(today))).thenAnswer(args -> unsettledMinutes.get());
        var firstShift = workedDay(today, 401L, 402L, 8);
        var laterShift = workedDay(today, 403L, 404L, 17, 2);
        var current = new java.util.concurrent.atomic.AtomicReference<>(firstShift);
        when(tracking.getUserPeriodSummary(any(), any(), any())).thenAnswer(args -> {
            int minutes = current.get().getWorkedMinutes();
            return new TimePeriodSummaryDTO("fixture", args.getArgument(1), args.getArgument(2), minutes, 0, 0,
                    minutes, unsettledMinutes.get(), List.of(current.get()));
        });

        var first = payroll.generateHoursClosing(userId, start, today);
        assertEquals(480, first.getSettledWorkMinutes());
        payroll.approvePayslip(first.getId(), "First shift verified");
        var original = fingerprint(first);

        var punches = new ArrayList<>(firstShift.getEntries());
        punches.addAll(laterShift.getEntries());
        var completeDay = new DailyTimeSummaryDTO(user.getUsername(), today, 600, 0, punches, null, false,
                new DailyTimeSummaryDTO.PrimaryTimes(today.atTime(8, 0).toLocalTime(), today.atTime(19, 0).toLocalTime(), false));
        completeDay.setExpectedMinutes(0);
        current.set(completeDay);
        unsettledMinutes.set(120);

        var second = payroll.generateHoursClosing(userId, today, today);
        assertEquals(120, second.getSettledWorkMinutes());
        payroll.approvePayslip(second.getId(), "Later shift verified");

        entities.flush();
        entities.clear();
        var firstReceipt = slips.findById(first.getId()).orElseThrow();
        var secondReceipt = slips.findById(second.getId()).orElseThrow();
        assertTrue(firstReceipt.isApproved());
        assertTrue(secondReceipt.isApproved());
        assertEquals(today, firstReceipt.effectiveWorkPeriodEnd());
        assertEquals(today, secondReceipt.effectiveWorkPeriodStart());
        assertEquals(today, secondReceipt.effectiveWorkPeriodEnd());
        assertEquals(original, fingerprint(firstReceipt));
        assertEquals(600, firstReceipt.getSettledWorkMinutes() + secondReceipt.getSettledWorkMinutes());
        verifyNoInteractions(terms, configuration, accounting);

        assertThrows(IllegalStateException.class, () -> payroll.generateHoursClosing(userId, today, today));
        assertEquals(2, slips.count());
    }

    @Test void recordedHoursPayoutUsesTheSameRoundedAmountInPreviewAndTheApprovedReceipt() throws Exception {
        var earlierStart = LocalDate.of(2026, 11, 20);
        var earlierEnd = LocalDate.of(2026, 12, 19);
        var start = earlierEnd.plusDays(1);
        var end = start.plusDays(1);
        var payoutDate = end.plusDays(3);
        var rate = new BigDecimal("27.75");
        var amount = new BigDecimal("468.98");
        user.setIsHourly(true);
        user.setHourlyRate(rate.doubleValue());
        users.saveAndFlush(user);
        var userId = user.getId();
        doReturn(end).when(calculations).payrollToday();
        stubUnsettledWork(1014, List.of(workedDay(earlierEnd, 501L, 502L, 8), workedDay(start, 503L, 504L, 8),
                workedMinutes(end, 505L, 506L, 8, 534)));
        var earlier = payroll.generateHoursClosing(userId, earlierStart, earlierEnd);
        payroll.approvePayslip(earlier.getId(), "Earlier hours verified");
        var earlierFingerprint = fingerprint(earlier);

        var quote = review.reviewRecordedHoursPayout(user, start, end, null);
        assertTrue(quote.ready(), () -> quote.issues().toString());
        assertNull(quote.recordedPayout().payoutDate());
        assertEquals(0, amount.compareTo(quote.recordedPayout().amount()));

        var preview = review.reviewRecordedHoursPayout(user, start, end, payoutDate);
        assertTrue(preview.ready(), () -> preview.issues().toString());
        assertEquals(1014, preview.workedMinutes());
        assertEquals(0, rate.compareTo(preview.recordedPayout().hourlyRate()));
        assertEquals(0, amount.compareTo(preview.recordedPayout().amount()));
        var draft = payroll.generateRecordedHoursPayout(userId, start, end, payoutDate);
        assertTrue(draft.isHoursOnly());
        assertTrue(draft.isRecordedHoursPayout());
        assertFalse(draft.isApproved());
        assertEquals(1014, draft.getSettledWorkMinutes());
        assertEquals(0, preview.recordedPayout().amount().compareTo(draft.getRecordedPayoutAmount()));
        var snapshot = draft.getCalculationSnapshot();
        assertNotNull(snapshot);
        assertEquals(0, rate.compareTo(json.readTree(snapshot).path("recordedPayout").path("hourlyRate").decimalValue()));
        payroll.approvePayslip(draft.getId(), "Recorded payout verified");
        payroll.approvePayslip(draft.getId(), "Repeated approval");

        entities.flush();
        entities.clear();
        var previous = slips.findById(earlier.getId()).orElseThrow();
        var recorded = slips.findById(draft.getId()).orElseThrow();
        var dto = new PayslipDTO(recorded);
        assertEquals(earlierFingerprint, fingerprint(previous));
        assertFalse(previous.isRecordedHoursPayout());
        assertTrue(dto.isApproved());
        assertTrue(dto.isHoursOnly());
        assertEquals(start, dto.getWorkPeriodStart());
        assertEquals(end, dto.getWorkPeriodEnd());
        assertEquals(payoutDate, dto.getPayoutDate());
        assertEquals(0, amount.compareTo(dto.getRecordedPayoutAmount()));
        assertEquals(0.0, dto.getGrossSalary());
        assertEquals(0.0, dto.getNetSalary());
        assertEquals(snapshot, recorded.getCalculationSnapshot());
        assertTrue(ledger.originals(recorded.getUser()).isEmpty());
        var approved = slips.findByUser(recorded.getUser()).stream().filter(Payslip::isApproved).toList();
        assertEquals(1L, approved.stream().filter(Payslip::isRecordedHoursPayout).count());
        assertEquals(1494, approved.stream().mapToInt(Payslip::getSettledWorkMinutes).sum());
        verify(pdf).generatePayslipPdf(argThat(Payslip::isRecordedHoursPayout));
        verifyNoInteractions(terms, configuration, accounting);

        assertThrows(IllegalStateException.class,
                () -> payroll.generateRecordedHoursPayout(userId, start, end, payoutDate));
        assertEquals(2, slips.count());
    }

    @Test void recordedHoursPayoutRejectsADateBeforeTheCutoff() {
        var start = LocalDate.of(2026, 12, 20);
        var end = start.plusDays(1);
        user.setIsHourly(true);
        user.setHourlyRate(27.75);
        users.saveAndFlush(user);
        var userId = user.getId();

        assertThrows(IllegalArgumentException.class, () -> payroll.generateRecordedHoursPayout(userId, start, end, start));
        assertEquals(0, slips.count());
    }

    @Test void recordedHoursPayoutRequiresAHourlyRate() {
        var day = LocalDate.of(2026, 12, 21);
        user.setIsHourly(true);
        users.saveAndFlush(user);
        var userId = user.getId();
        doReturn(day).when(calculations).payrollToday();
        stubUnsettledWork(480, List.of(workedDay(day, 511L, 512L, 8)));

        var preview = review.reviewRecordedHoursPayout(user, day, day, day.plusDays(3));
        assertFalse(preview.ready());
        assertNull(preview.recordedPayout());
        assertThrows(IllegalStateException.class, () -> payroll.generateRecordedHoursPayout(userId, day, day, day.plusDays(3)));
        assertEquals(0, slips.count());
    }

    @Test void recordedHoursPayoutDraftCannotBeApprovedAfterTheHourlyRateChanges() {
        var day = LocalDate.of(2026, 12, 21);
        user.setIsHourly(true);
        user.setHourlyRate(27.75);
        users.saveAndFlush(user);
        doReturn(day).when(calculations).payrollToday();
        stubUnsettledWork(480, List.of(workedDay(day, 521L, 522L, 8)));
        var draft = payroll.generateRecordedHoursPayout(user.getId(), day, day, day.plusDays(3));
        var snapshot = draft.getCalculationSnapshot();
        user.setHourlyRate(30.0);
        users.saveAndFlush(user);

        assertThrows(IllegalStateException.class, () -> payroll.approvePayslip(draft.getId(), "Stale rate"));

        assertFalse(draft.isApproved());
        assertEquals(snapshot, draft.getCalculationSnapshot());
        assertEquals(0, new BigDecimal("222.00").compareTo(draft.getRecordedPayoutAmount()));
        verify(tracking, never()).rebuildUserBalance(any());
        verifyNoInteractions(terms, configuration, accounting);
    }

    @Test void oldRecordedHoursPayoutDraftKeepsItsSavedManualAmount() throws Exception {
        var day = LocalDate.of(2026, 12, 21);
        user.setIsHourly(true);
        user.setHourlyRate(27.75);
        users.saveAndFlush(user);
        doReturn(day).when(calculations).payrollToday();
        stubUnsettledWork(480, List.of(workedDay(day, 531L, 532L, 8)));
        var draft = payroll.generateRecordedHoursPayout(user.getId(), day, day, day.plusDays(3));
        var saved = json.readTree(draft.getCalculationSnapshot());
        var payout = (com.fasterxml.jackson.databind.node.ObjectNode) saved.path("recordedPayout");
        var manualAmount = new BigDecimal("73.25");
        payout.remove("hourlyRate");
        payout.put("amount", manualAmount);
        var legacySnapshot = json.writeValueAsString(saved);
        draft.setRecordedPayoutAmount(manualAmount);
        draft.setCalculationSnapshot(legacySnapshot);
        slips.saveAndFlush(draft);
        user.setHourlyRate(null);
        users.saveAndFlush(user);

        payroll.approvePayslip(draft.getId(), "Legacy amount verified");

        assertTrue(draft.isApproved());
        assertEquals(legacySnapshot, draft.getCalculationSnapshot());
        assertEquals(0, manualAmount.compareTo(draft.getRecordedPayoutAmount()));
        verifyNoInteractions(terms, configuration, accounting);
    }

    @Test void externalExportIsRetryableAndConfirmationDoesNotCreateOrModifyPayrollDocuments() {
        user.setIsHourly(true);
        users.saveAndFlush(user);
        when(employment.resolveUserSnapshotForDate(any(), any())).thenReturn(user);
        LocalDate day = LocalDate.of(2026, 1, 12);
        var clockIn = timeTrackingEntries.saveAndFlush(new TimeTrackingEntry(user, day.atTime(8, 0), TimeTrackingEntry.PunchType.START, TimeTrackingEntry.PunchSource.USER_CORRECTION));
        var clockOut = timeTrackingEntries.saveAndFlush(new TimeTrackingEntry(user, day.atTime(17, 0), TimeTrackingEntry.PunchType.ENDE, TimeTrackingEntry.PunchSource.USER_CORRECTION));
        var trace = timeCorrectionTraces.saveAndFlush(new TimeCorrectionTrace(user, 1L, day, Instant.now(),
                proofSnapshot(workedDay(day, 101L, 102L, 8)), proofSnapshot(workedDay(day, clockIn.getId(), clockOut.getId(), 9)), 60, null));
        User admin = new User();
        admin.setId(500L);
        admin.setCompany(user.getCompany());
        admin.setRoles(Set.of(new Role("ROLE_PAYROLL_ADMIN")));
        User otherAdmin = new User();
        otherAdmin.setId(501L);
        otherAdmin.setRoles(admin.getRoles());
        otherAdmin.setCompany(companies.saveAndFlush(new Company("Unrelated payroll")));
        assertTrue(timeTraceService.findOpen(otherAdmin).isEmpty());
        assertThrows(org.springframework.web.server.ResponseStatusException.class,
                () -> timeTraceService.createExport(List.of(trace.getId()), otherAdmin));
        assertEquals(PayrollTimeTraceService.Status.WAITING_PAYROLL, timeTraceService.findOpen(admin).get(0).status());
        String csv = timeTraceService.createExport(List.of(trace.getId()), admin);
        assertEquals(csv, timeTraceService.createExport(List.of(trace.getId()), admin));
        assertTrue(csv.contains(trace.getId() + ";" + user.getId() + ";" + day + ";60"));
        assertEquals(PayrollTimeTraceService.Status.EXPORTED, timeTraceService.findOpen(admin).get(0).status());

        var confirmed = timeTraceService.confirmExternal(trace.getId(), "LOHN-001", day.plusDays(19), admin);
        assertEquals(PayrollTimeTraceService.Status.EXTERNAL_CONFIRMED, confirmed.status());
        assertEquals("LOHN-001", confirmed.reference());
        assertNull(confirmed.payslipId());
        assertTrue(timeTraceService.findOpen(admin).isEmpty());
        assertEquals(0, slips.count());

        rules.put(1, PayrollTestTerms.change(PayrollTestTerms.swiss(), Map.of("payType", "HOURLY", "amount", "30")));
        var accountedDay = workedDay(day, clockIn.getId(), clockOut.getId(), 9);
        var unchangedDay = workedDay(day.plusDays(1), 107L, 108L, 8);
        when(tracking.getUserPeriodSummary(any(), any(), any())).thenAnswer(args -> new TimePeriodSummaryDTO(
                "fixture", args.getArgument(1), args.getArgument(2), 0, 0, 0, 0, 0, List.of(accountedDay, unchangedDay)));
        var internal = approve(1);
        var overlap = timeTraceService.findOpen(admin).get(0);
        assertEquals(PayrollTimeTraceService.Status.PROCESSING_OVERLAP, overlap.status());
        assertEquals(internal.getId(), overlap.payslipId());
        assertEquals("LOHN-001", overlap.reference());
    }

    @Test void repeatedOrReplacedPunchesDoNotProduceAPartialOrStaleExport() {
        user.setIsHourly(true);
        users.saveAndFlush(user);
        when(employment.resolveUserSnapshotForDate(any(), any())).thenReturn(user);
        LocalDate day = LocalDate.of(2026, 1, 12);
        var before = proofSnapshot(workedDay(day, 101L, 102L, 8));
        var firstAfter = proofSnapshot(workedDay(day, 103L, 104L, 9));
        var first = timeCorrectionTraces.saveAndFlush(new TimeCorrectionTrace(user, 1L, day,
                Instant.parse("2026-01-13T08:00:00Z"), before, firstAfter, 60, null));
        User admin = new User();
        admin.setId(500L);
        admin.setCompany(user.getCompany());
        admin.setRoles(Set.of(new Role("ROLE_PAYROLL_ADMIN")));

        assertEquals("LIVE_PUNCHES_CHANGED", timeTraceService.findOpen(admin).get(0).reason());
        assertThrows(org.springframework.web.server.ResponseStatusException.class, () -> timeTraceService.createExport(List.of(first.getId()), admin));
        var second = timeCorrectionTraces.saveAndFlush(new TimeCorrectionTrace(user, 2L, day,
                Instant.parse("2026-01-14T08:00:00Z"), firstAfter, proofSnapshot(workedDay(day, 105L, 106L, 9)), 0, null));
        var open = timeTraceService.findOpen(admin);
        assertEquals(1, open.size());
        assertEquals(second.getId(), open.get(0).traceId());
        assertEquals("REPEATED_CORRECTION", open.get(0).reason());
        assertThrows(org.springframework.web.server.ResponseStatusException.class, () -> timeTraceService.createExport(List.of(second.getId()), admin));
        assertEquals(0, timeCorrectionOutcomes.count());
    }

    private DailyTimeSummaryDTO workedDay(LocalDate day, long startId, long endId, int durationHours) {
        return workedDay(day, startId, endId, 8, durationHours);
    }

    private DailyTimeSummaryDTO workedDay(LocalDate day, long startId, long endId, int startHour, int durationHours) {
        return workedMinutes(day, startId, endId, startHour, durationHours * 60);
    }

    private DailyTimeSummaryDTO workedMinutes(LocalDate day, long startId, long endId, int startHour, int minutes) {
        var startTime = day.atTime(startHour, 0);
        var endTime = startTime.plusMinutes(minutes);
        var start = new TimeTrackingEntry(user, startTime, TimeTrackingEntry.PunchType.START, TimeTrackingEntry.PunchSource.USER_CORRECTION);
        start.setId(startId);
        var end = new TimeTrackingEntry(user, endTime, TimeTrackingEntry.PunchType.ENDE, TimeTrackingEntry.PunchSource.USER_CORRECTION);
        end.setId(endId);
        var primaryTimes = new DailyTimeSummaryDTO.PrimaryTimes(startTime.toLocalTime(), endTime.toLocalTime(), false);
        var result = new DailyTimeSummaryDTO(user.getUsername(), day, minutes, 0,
                List.of(TimeTrackingEntryDTO.fromEntity(start), TimeTrackingEntryDTO.fromEntity(end)), null, false, primaryTimes);
        result.setExpectedMinutes(0);
        return result;
    }

    private void stubUnsettledWork(int available, List<DailyTimeSummaryDTO> days) {
        when(tracking.getUnsettledHourlyMinutes(any(), any())).thenReturn(available);
        when(tracking.getUserPeriodSummary(any(), any(), any())).thenAnswer(args -> {
            LocalDate from = args.getArgument(1);
            LocalDate through = args.getArgument(2);
            var included = days.stream().filter(day -> !day.getDate().isBefore(from) && !day.getDate().isAfter(through)).toList();
            int minutes = included.stream().mapToInt(DailyTimeSummaryDTO::getWorkedMinutes).sum();
            return new TimePeriodSummaryDTO("fixture", from, through, minutes, 0, 0, minutes, available, included);
        });
    }

    private static CorrectionImpactDTO.Snapshot proofSnapshot(DailyTimeSummaryDTO day) {
        return new CorrectionImpactDTO.Snapshot(day.getEntries().stream().map(punch -> new CorrectionImpactDTO.Punch(
                punch.getId(), punch.getEntryTimestamp(), punch.getPunchType())).toList(),
                day.getWorkedMinutes(), day.getBreakMinutes(), day.getExpectedMinutes());
    }

    @Test void chainRecomputesAllFollowingMonthsAndPreservesOriginalsAndApprovals() throws Exception {
        var originals=List.of(approve(1),approve(2),approve(3));
        var before=originals.stream().map(this::fingerprint).toList();
        rules.put(1,PayrollTestTerms.change(rules.get(1),Map.of("amount","6000")));
        var batch=corrections.generate(originals.get(0).getId(),request(),"test-admin");
        assertEquals(3,batch.size()); assertEquals(before,originals.stream().map(this::fingerprint).toList());
        assertTrue(batch.stream().noneMatch(Payslip::isApproved));
        assertThrows(IllegalStateException.class,()->payroll.approvePayslip(batch.get(0).getId(),"incomplete"));
        payroll.approveBatch(batch.stream().map(Payslip::getId).toList(),"reviewed");
        assertTrue(batch.stream().allMatch(Payslip::isApproved));
        assertEquals(before,originals.stream().map(this::fingerprint).toList());
        for(int i=0;i<3;i++) {
            var delta=batch.get(i); var original=originals.get(i); var effective=ledger.read(delta);
            assertEquals(effective.gross().total().doubleValue(), original.getGrossSalary()+delta.getGrossSalary(),0.0000001);
            double deductions=new TaxCalculationService.Result(effective.employee(),effective.employer()).getEmployeeTotal();
            assertEquals(effective.gross().total().doubleValue()-deductions, original.getNetSalary()+delta.getNetSalary(),0.0000001);
            assertEquals(original.getId(),delta.getCorrectionOfId());
        }
        // The following month's annual correction changes even though its monthly salary is unchanged.
        assertEquals(0.0,batch.get(1).getGrossSalary()); assertNotEquals(0.0,batch.get(1).getDeductions());
        payroll.approveBatch(batch.stream().map(Payslip::getId).toList(),"retry");
        verify(accounting,times(6)).recordPayrollPosting(any());
    }
    @Test void staleOrCompetingCorrectionCannotOverwriteTheApprovedRevision() {
        var original=approve(1); var before=fingerprint(original);
        rules.put(1,PayrollTestTerms.change(rules.get(1),Map.of("amount","4000")));
        var first=corrections.generate(original.getId(),request(),"test-admin");
        var competing=corrections.generate(original.getId(),request(),"test-admin");
        assertTrue(first.get(0).getNetSalary()<0); // valid refund/receivable, not a corrupted original
        payroll.approveBatch(first.stream().map(Payslip::getId).toList(),"reviewed");
        assertThrows(IllegalStateException.class,()->payroll.approveBatch(competing.stream().map(Payslip::getId).toList(),"stale"));
        assertEquals(before,fingerprint(original)); assertFalse(competing.get(0).isApproved());
        assertThrows(IllegalStateException.class,()->payroll.deletePayslip(first.get(0).getId()));
        assertThrows(IllegalStateException.class,()->corrections.discard(first.get(0).getId()));
    }
    @Test void changedConfigurationOrNewFollowingMonthRequiresNewCorrectionRun() {
        var original=approve(1); var batch=corrections.generate(original.getId(),request(),"test-admin");
        approve(2);
        assertThrows(IllegalStateException.class,()->payroll.approveBatch(batch.stream().map(Payslip::getId).toList(),"stale history"));
        corrections.discard(batch.get(0).getId());
        assertTrue(slips.findById(original.getId()).orElseThrow().isApproved()); assertFalse(slips.existsById(batch.get(0).getId()));
        var fresh=corrections.generate(original.getId(),request(),"test-admin");
        rules.put(2,PayrollTestTerms.change(rules.get(2),Map.of("amount","5500")));
        assertThrows(IllegalStateException.class,()->payroll.approveBatch(fresh.stream().map(Payslip::getId).toList(),"changed terms"));
        assertTrue(fresh.stream().noneMatch(Payslip::isApproved));
    }
    @Test void legacyWithoutSnapshotCanBeAdoptedByExplicitDeltaButNeverRewritten() {
        var old=new Payslip(); old.setUser(user); old.setPeriodStart(LocalDate.of(2026,1,1)); old.setPeriodEnd(LocalDate.of(2026,1,31)); old.setCurrency("CHF");
        old.setGrossSalary(5000.01);old.setDeductions(1000.0);old.setNetSalary(4000.01);old.setEmployerContributions(600.0);old.setApproved(true);old.setPdfPath("original.pdf");
        old=slips.saveAndFlush(old); var before=fingerprint(old);
        var batch=corrections.generate(old.getId(),request(),"test-admin"); payroll.approveBatch(batch.stream().map(Payslip::getId).toList(),"reviewed legacy");
        assertEquals(before,fingerprint(old));assertNull(old.getCalculationSnapshot());assertEquals("original.pdf",old.getPdfPath());
        assertEquals(5000.0,old.getGrossSalary()+batch.get(0).getGrossSalary(),0.000001);
        assertTrue(batch.get(0).getEarnings().stream().anyMatch(c->c.getType().equals("Legacy earnings difference")));
        assertDoesNotThrow(()->approve(2));
    }
    @Test void missingJanuaryBlocksAnnualFebruaryInsteadOfInventingOpeningBalances() {
        assertThrows(IllegalStateException.class,()->approve(2)); assertEquals(0,slips.count());
    }
    @Test void crossYearCorrectionIsBlockedAtCreationAndAgainAtApproval() {
        var original=approve(1);
        assertThrows(IllegalStateException.class,()->corrections.generate(original.getId(),new PayrollCorrectionService.Request("Vorjahr",LocalDate.of(2027,1,1),null),"fixture"));
        assertEquals(1,slips.count());
        var batch=corrections.generate(original.getId(),request(),"fixture");
        batch.get(0).setPayoutDate(LocalDate.of(2027,1,1)); slips.saveAndFlush(batch.get(0));
        assertThrows(IllegalStateException.class,()->payroll.approveBatch(batch.stream().map(Payslip::getId).toList(),"invalid year"));
        assertFalse(batch.get(0).isApproved());
    }
    @Test void reversingPaidOvertimeCreditsMinutesWithoutChangingOriginalPayout() {
        user.setTrackingBalanceInMinutes(120); users.saveAndFlush(user);
        when(tracking.getPayrollOvertimeBalance(any(),any())).thenReturn(120);
        var original=payroll.generatePayslip(user.getId(),LocalDate.of(2026,1,1),LocalDate.of(2026,1,31),null,1.5,true);
        payroll.approvePayslip(original.getId(),"paid overtime"); var before=fingerprint(original);
        user.setTrackingBalanceInMinutes(30); users.saveAndFlush(user);
        when(tracking.getPayrollOvertimeBalance(any(),any())).thenReturn(30);
        var batch=corrections.generate(original.getId(),new PayrollCorrectionService.Request("Überstunden bleiben im Zeitkonto",LocalDate.of(2026,10,16),0.0),"fixture");
        assertEquals(-1.5,batch.get(0).getOvertimeHours());
        assertEquals(0,ledger.read(batch.get(0)).gross().paidOvertimeMinutes());
        payroll.approveBatch(batch.stream().map(Payslip::getId).toList(),"reviewed");
        assertEquals(before,fingerprint(original));
        assertEquals(0.0,slips.findByUserAndApproved(user,true).stream().filter(Payslip::isPayoutOvertime).mapToDouble(Payslip::getOvertimeHours).sum());
    }
    @Test void salaryCorrectionRetainsPreviouslyPaidMinutesDespiteLaterTimeAccountDebt() {
        user.setTrackingBalanceInMinutes(120); users.saveAndFlush(user);
        when(tracking.getPayrollOvertimeBalance(any(),any())).thenReturn(120);
        var original=payroll.generatePayslip(user.getId(),LocalDate.of(2026,1,1),LocalDate.of(2026,1,31),null,1.5,true);
        payroll.approvePayslip(original.getId(),"paid overtime"); var before=fingerprint(original);
        user.setTrackingBalanceInMinutes(-600); users.saveAndFlush(user);
        when(tracking.getPayrollOvertimeBalance(any(),any())).thenReturn(-600);
        rules.put(1,PayrollTestTerms.change(rules.get(1),Map.of("amount","6000")));
        var batch=corrections.generate(original.getId(),request(),"fixture");
        assertEquals(0.0,batch.get(0).getOvertimeHours()); assertFalse(batch.get(0).isPayoutOvertime());
        assertEquals(90,ledger.read(batch.get(0)).gross().paidOvertimeMinutes());
        payroll.approveBatch(batch.stream().map(Payslip::getId).toList(),"reviewed");
        assertEquals(before,fingerprint(original));
        assertThrows(IllegalStateException.class,()->corrections.generate(original.getId(),new PayrollCorrectionService.Request("Mehr auszahlen",LocalDate.of(2026,10,16),2.0),"fixture"));
    }
    @Test void changedGermanOneOffCannotBeRecalculatedForADifferentReceiptMonth() {
        configureGermanExitWithThirteenth();
        var original = approve(1); var before = fingerprint(original);
        rules.put(1, PayrollTestTerms.change(rules.get(1), Map.of("amount", "6000")));
        var error = assertThrows(IllegalStateException.class, () -> corrections.generate(original.getId(), request(), "fixture"));
        assertTrue(error.getMessage().contains("Zuflussmonats"));
        assertEquals(1, slips.count()); assertEquals(before, fingerprint(original));
        var batch = corrections.generate(original.getId(), new PayrollCorrectionService.Request("Korrektur im Zuflussmonat", LocalDate.of(2026, 1, 31), null), "fixture");
        assertTrue(batch.get(0).getEarnings().stream().anyMatch(p -> "Thirteenth salary".equals(p.getType()) && p.getAmount() > 0));
        // A later date edit must not bypass the same validation at approval.
        payroll.setPayoutDate(batch.get(0).getId(), LocalDate.of(2026, 2, 28));
        var approvalError = assertThrows(IllegalStateException.class, () -> payroll.approveBatch(batch.stream().map(Payslip::getId).toList(), "different receipt month"));
        assertTrue(approvalError.getMessage().contains("Zuflussmonats"));
        assertFalse(batch.get(0).isApproved()); assertEquals(before, fingerprint(original));
    }
    @Test void unchangedGermanOneOffDoesNotPreventASeparateTaxCorrection() {
        configureGermanExitWithThirteenth();
        var original = approve(1); var before = fingerprint(original);
        rules.put(1, PayrollTestTerms.change(rules.get(1), Map.of("taxClass", 2)));
        var batch = corrections.generate(original.getId(), request(), "fixture");
        assertEquals(0.0, batch.get(0).getGrossSalary());
        assertTrue(batch.get(0).getEarnings().stream().noneMatch(p -> "Thirteenth salary".equals(p.getType())));
        payroll.approveBatch(batch.stream().map(Payslip::getId).toList(), "tax correction");
        assertTrue(batch.get(0).isApproved()); assertEquals(before, fingerprint(original));
    }
    @Test void swissClosedEmploymentCanCorrectPriorYearWithholdingWithout2027TariffsOrChangesToOriginals() {
        doReturn(LocalDate.of(2027,1,10)).when(calculations).payrollToday();
        for(int month=1;month<=3;month++)rules.put(month,PayrollTestTerms.change(rules.get(month),Map.of("contract",Map.of(
                "exitDate","2026-03-31","salaryProration","THIRTY_DAYS","pensionProration","FULL","thirteenthFrequency","ANNUAL"))));
        var originals=List.of(approve(1),approve(2),approve(3));var before=originals.stream().map(this::fingerprint).toList();
        for(int month=1;month<=3;month++)rules.put(month,PayrollTestTerms.change(rules.get(month),Map.of("tariffCode","B0N")));
        var assignment=new PayrollYearAssignment("Bank payment records and corrected personal tariff 2026",true,false,false);
        var batch=corrections.generate(originals.get(0).getId(),new PayrollCorrectionService.Request("Original-year tariff error",LocalDate.of(2027,1,31),null,assignment),"fixture");
        assertEquals(3,batch.size());assertTrue(batch.stream().allMatch(p->p.getGrossSalary()==0.0));
        payroll.approveBatch(batch.stream().map(Payslip::getId).toList(),"year assignment checked");
        assertEquals(before,originals.stream().map(this::fingerprint).toList());assertTrue(batch.stream().allMatch(Payslip::isApproved));
        assertTrue(batch.stream().mapToDouble(Payslip::getDeductions).sum()<0);
        assertEquals(2026,ledger.read(batch.get(2)).periodStart().getYear());assertEquals(2027,batch.get(2).getPayoutDate().getYear());
    }
    @Test void germanPriorYearBatchUsesAnnualPAPAndPreservesAllTwelveOriginals() throws Exception {
        doReturn(LocalDate.of(2027,1,10)).when(calculations).payrollToday();user.setCountry("DE");users.saveAndFlush(user);
        for(int month=1;month<=12;month++)rules.put(month,PayrollTestTerms.change(PayrollTestTerms.german(),Map.of("entryDate","2026-01-01","amount",month==12?"10000":"5000")));
        List<Payslip> originals=new ArrayList<>();for(int month=1;month<=12;month++)originals.add(approve(month));
        var before=originals.stream().map(this::fingerprint).toList();
        for(int month=1;month<=12;month++)rules.put(month,PayrollTestTerms.change(rules.get(month),Map.of("taxClass",4,"childAllowance","1.5","churchRate","0.09","parent",true,"childrenUnder25",2)));
        var assignment=new PayrollYearAssignment("Original gross unchanged; complete year/certificate status verified",true,true,true);
        var batch=corrections.generate(originals.get(0).getId(),new PayrollCorrectionService.Request("Correct 2026 ELStAM and insurance characteristics",LocalDate.of(2027,1,31),null,assignment),"fixture");
        payroll.approveBatch(batch.stream().map(Payslip::getId).toList(),"annual adjustment checked");
        assertEquals(before,originals.stream().map(this::fingerprint).toList());assertEquals(12,batch.size());assertTrue(batch.stream().allMatch(p->p.getGrossSalary()==0.0));
        BigDecimal annualIncomeTax=BigDecimal.ZERO,annualSoli=BigDecimal.ZERO,annualChurch=BigDecimal.ZERO;
        for(Payslip p:batch) {
            var c=ledger.read(p);annualIncomeTax=annualIncomeTax.add(BigDecimal.valueOf(c.employee().getOrDefault("Income tax",0.0)));
            annualSoli=annualSoli.add(BigDecimal.valueOf(c.employee().getOrDefault("Solidarity surcharge",0.0)));
            annualChurch=annualChurch.add(BigDecimal.valueOf(c.employee().getOrDefault("Church tax",0.0)));
        }
        var reference=json.readTree(getClass().getResourceAsStream("/payroll/bmf-2026-year-end-reference.json")).path("cases").get(3).path("outputs");
        assertEquals(0,new BigDecimal(reference.path("LSTLZZ").asText()).movePointLeft(2).compareTo(annualIncomeTax));
        assertEquals(0,new BigDecimal(reference.path("SOLZLZZ").asText()).movePointLeft(2).compareTo(annualSoli));
        assertEquals(0,new BigDecimal(reference.path("BK").asText()).movePointLeft(2).multiply(new BigDecimal("0.09")).setScale(2,java.math.RoundingMode.HALF_UP).compareTo(annualChurch));
        assertTrue(ledger.read(batch.get(11)).taxReference().contains("Jahresausgleich"));
    }
    @Test void priorYearGrossChangeCannotBeSmuggledIntoAnOriginalYearTaxRepair() {
        doReturn(LocalDate.of(2027,1,10)).when(calculations).payrollToday();
        for(int month=1;month<=3;month++)rules.put(month,PayrollTestTerms.change(rules.get(month),Map.of("contract",Map.of(
                "exitDate","2026-03-31","salaryProration","THIRTY_DAYS","pensionProration","FULL","thirteenthFrequency","ANNUAL"))));
        var original=approve(1);approve(2);approve(3);var before=fingerprint(original);
        rules.put(1,PayrollTestTerms.change(rules.get(1),Map.of("amount","6000")));
        var error=assertThrows(IllegalStateException.class,()->corrections.generate(original.getId(),new PayrollCorrectionService.Request("Different wage",LocalDate.of(2027,1,31),null,new PayrollYearAssignment("Claim",true,false,false)),"fixture"));
        assertTrue(error.getMessage().contains("Vorjahresbruttolohn"));assertEquals(before,fingerprint(original));
    }
    private void configureGermanExitWithThirteenth() {
        user.setCountry("DE"); users.saveAndFlush(user);
        rules.put(1, PayrollTestTerms.change(PayrollTestTerms.german(), Map.of("entryDate", "2026-01-01", "contract", Map.of(
                "exitDate", "2026-01-31", "salaryProration", "CALENDAR_DAYS", "pensionProration", "FULL",
                "thirteenthFrequency", "ANNUAL", "germanPreviousEmploymentGross", 0))));
    }
    private String fingerprint(Payslip p) { return p.getId()+":"+p.getVersion()+":"+p.getGrossSalary()+":"+p.getNetSalary()+":"+p.getDeductions()+":"+p.isApproved()+":"+p.getCalculationSnapshot()+":"+p.getPdfPath(); }
}
