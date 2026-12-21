package com.chrono.chrono.services;

import com.chrono.chrono.dto.CorrectionRequest;
import com.chrono.chrono.dto.CorrectionGroupSubmission;
import com.chrono.chrono.dto.CorrectionImpactDTO;
import com.chrono.chrono.dto.DailyTimeSummaryDTO;
import com.chrono.chrono.entities.TimeTrackingEntry;
import com.chrono.chrono.entities.User;
import com.chrono.chrono.repositories.CorrectionRequestRepository;
import com.chrono.chrono.repositories.TimeTrackingEntryRepository;
import com.chrono.chrono.repositories.TimeCorrectionTraceRepository;
import com.chrono.chrono.repositories.UserRepository;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.server.ResponseStatusException;
import java.time.LocalDate;
import java.time.Duration;
import java.util.List;
import java.util.Objects;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.when;

@DataJpaTest(showSql = false, properties = {"spring.jpa.hibernate.ddl-auto=create-drop", "spring.flyway.enabled=false"})
@ActiveProfiles("test")
@Import({CorrectionRequestService.class, CorrectionImpactCalculator.class})
class CorrectionRequestPersistenceTest {
    @Autowired CorrectionRequestService service;
    @Autowired CorrectionRequestRepository requests;
    @Autowired TimeTrackingEntryRepository entries;
    @Autowired TimeCorrectionTraceRepository traces;
    @Autowired UserRepository users;
    @Autowired EntityManager em;
    @MockitoBean TimeTrackingService timeTrackingService;
    @MockitoBean AccessControlService accessControlService;
    @MockitoBean UserPermissionService userPermissionService;

    @Test
    void approvalReplacesTheDayOnceAndKeepsOriginalSnapshotsAfterDeletingTheOldStamps() {
        LocalDate day = LocalDate.of(2026, 10, 6);
        User employee = user("snapshot-employee");
        User admin = user("snapshot-admin");
        when(accessControlService.isSuperAdmin(any(User.class))).thenReturn(true);
        when(accessControlService.isSelf(any(), any())).thenAnswer(call ->
                Objects.equals(call.<User>getArgument(0).getId(), call.<User>getArgument(1).getId()));
        useKnownDaySummaries();
        employee.setTrackingBalanceInMinutes(-999);
        doAnswer(call -> {
            User subject = call.getArgument(0);
            subject.setTrackingBalanceInMinutes(summary(entriesFor(subject, day)).getWorkedMinutes());
            return null;
        }).when(timeTrackingService).rebuildUserBalance(any());
        TimeTrackingEntry start = entries.save(new TimeTrackingEntry(employee, day.atTime(8, 0), TimeTrackingEntry.PunchType.START, TimeTrackingEntry.PunchSource.MANUAL_PUNCH));
        TimeTrackingEntry end = entries.save(new TimeTrackingEntry(employee, day.atTime(17, 0), TimeTrackingEntry.PunchType.ENDE, TimeTrackingEntry.PunchSource.MANUAL_PUNCH));
        // A historical request may still reference the soon-to-be-deleted stamp.
        CorrectionRequest history = new CorrectionRequest(employee, day, end, day.atTime(17, 15), "Früherer Antrag");
        history.setDenied(true);
        requests.saveAndFlush(history);

        CorrectionRequest first = service.createCorrectionRequest(employee.getUsername(), start.getId(), day.atTime(8, 0), "START", "Tag korrigieren", day);
        CorrectionRequest second = service.createCorrectionRequest(employee.getUsername(), end.getId(), day.atTime(18, 0), "ENDE", "Tag korrigieren", day);
        requests.flush();
        assertThat(entriesFor(employee, day)).extracting(TimeTrackingEntry::getEntryTimestamp).containsExactly(day.atTime(8, 0), day.atTime(17, 0));

        CorrectionImpactDTO preview = service.getImpact(first.getId(), employee.getUsername());
        assertThat(preview.status()).isEqualTo(CorrectionImpactDTO.Status.PENDING);
        assertThat(preview.requestIds()).containsExactly(first.getId(), second.getId());
        assertThat(preview.workedMinutesDelta()).isEqualTo(60);
        assertThat(traces.count()).isZero();

        service.approveRequest(first.getId(), "Passt", admin.getUsername(), preview.revision());
        em.flush();
        em.clear();
        assertThat(entriesFor(employee, day)).extracting(TimeTrackingEntry::getEntryTimestamp).containsExactly(day.atTime(8, 0), day.atTime(18, 0));
        assertThat(entries.findById(end.getId())).isEmpty();
        CorrectionRequest accepted = requests.findById(second.getId()).orElseThrow();
        assertThat(accepted.isApproved()).isTrue();
        CorrectionImpactDTO impact = service.getImpact(second.getId(), employee.getUsername());
        assertThat(impact.status()).isEqualTo(CorrectionImpactDTO.Status.APPROVED);
        assertThat(impact.traceId()).isEqualTo(accepted.getTraceId());
        assertThat(impact.requestIds()).containsExactly(first.getId(), second.getId());
        assertThat(impact.before().punches()).extracting(CorrectionImpactDTO.Punch::id).containsExactly(start.getId(), end.getId());
        assertThat(impact.after().punches()).extracting(CorrectionImpactDTO.Punch::id)
                .containsExactlyElementsOf(entriesFor(employee, day).stream().map(TimeTrackingEntry::getId).toList());
        assertThat(impact.workedMinutesDelta()).isEqualTo(60);
        assertThat(impact.balanceMinutesDelta()).isEqualTo(60);
        assertThat(accepted.getOriginalTimestamp()).isEqualTo(day.atTime(17, 0));
        assertThat(accepted.getOriginalDayEntries()).extracting(stamp -> stamp.getEntryTimestamp()).containsExactly(day.atTime(8, 0), day.atTime(17, 0));
        assertThat(requests.findById(history.getId()).orElseThrow().getTargetEntry()).isNull();
        service.approveRequest(first.getId(), "Wiederholt", admin.getUsername());
        em.flush();
        assertThat(entriesFor(employee, day)).hasSize(2);
        assertThat(traces.count()).isEqualTo(1);
    }

    @Test
    void revisionRejectsAdditionalRequestsWithoutChangingStampsOrCreatingTrace() {
        LocalDate day = LocalDate.of(2026, 10, 6);
        User employee = user("stale-employee");
        User admin = user("stale-admin");
        when(accessControlService.isSuperAdmin(any(User.class))).thenReturn(true);
        when(accessControlService.isSelf(any(), any())).thenReturn(true);
        useKnownDaySummaries();
        CorrectionRequest first = service.createCorrectionRequest(employee.getUsername(), null, day.atTime(8, 0), "START", "Stempel", day);
        service.createCorrectionRequest(employee.getUsername(), null, day.atTime(17, 0), "ENDE", "Stempel", day);
        var preview = service.getImpact(first.getId(), employee.getUsername());
        service.createCorrectionRequest(employee.getUsername(), null, day.atTime(18, 0), "START", "Stempel", day);

        assertThatThrownBy(() -> service.approveRequest(first.getId(), "Passt", admin.getUsername(), preview.revision()))
                .isInstanceOfSatisfying(ResponseStatusException.class, exception -> assertThat(exception.getStatusCode().value()).isEqualTo(409));
        assertThat(entriesFor(employee, day)).isEmpty();
        assertThat(traces.count()).isZero();
        assertThat(requests.findById(first.getId()).orElseThrow().isApproved()).isFalse();
    }

    @Test
    void completeGroupIsAtomicAndIdenticalRetriesKeepOneSetOfRequests() {
        LocalDate day = LocalDate.of(2026, 10, 6);
        User employee = user("atomic-employee");
        var start = new CorrectionGroupSubmission.Stamp(day.atTime(8, 0), TimeTrackingEntry.PunchType.START, null);
        var wrongEnd = new CorrectionGroupSubmission.Stamp(day.atTime(17, 0), TimeTrackingEntry.PunchType.ENDE, Long.MAX_VALUE);
        assertThatThrownBy(() -> service.createGroup(new CorrectionGroupSubmission(
                employee.getUsername(), day, "Fehlende Stempel", List.of(start, wrongEnd)))).isInstanceOf(IllegalArgumentException.class);
        assertThat(requests.findByUser(employee)).isEmpty();

        var end = new CorrectionGroupSubmission.Stamp(day.atTime(17, 0), TimeTrackingEntry.PunchType.ENDE, null);
        var submission = new CorrectionGroupSubmission(employee.getUsername(), day, "Fehlende Stempel", List.of(end, start));
        List<CorrectionRequest> first = service.createGroup(submission);
        assertThat(first).extracting(CorrectionRequest::getDesiredTimestamp).containsExactly(start.desiredTimestamp(), end.desiredTimestamp());
        assertThat(service.createGroup(submission)).extracting(CorrectionRequest::getId)
                .containsExactlyElementsOf(first.stream().map(CorrectionRequest::getId).toList());

        var different = new CorrectionGroupSubmission(employee.getUsername(), day, "Andere Änderung", List.of(start, end));
        assertThatThrownBy(() -> service.createGroup(different)).isInstanceOfSatisfying(ResponseStatusException.class,
                exception -> assertThat(exception.getStatusCode().value()).isEqualTo(409));
        assertThat(requests.findByUser(employee)).hasSize(2);
    }

    private void useKnownDaySummaries() {
        when(timeTrackingService.compareCorrectionDay(any(), any(), any(), any())).thenAnswer(call ->
                new TimeTrackingService.CorrectionDaySummaries(summary(call.getArgument(2)), summary(call.getArgument(3))));
    }

    private DailyTimeSummaryDTO summary(List<TimeTrackingEntry> stamps) {
        int minutes = stamps.size() < 2 ? 0 : (int) Duration.between(stamps.get(0).getEntryTimestamp(),
                stamps.get(stamps.size() - 1).getEntryTimestamp()).toMinutes();
        return new DailyTimeSummaryDTO(null, null, minutes, 0, List.of(), null, false, null);
    }

    private java.util.List<TimeTrackingEntry> entriesFor(User user, LocalDate day) {
        return entries.findByUserAndEntryTimestampBetweenOrderByEntryTimestampAsc(user, day.atStartOfDay(), day.plusDays(1).atStartOfDay());
    }

    private User user(String username) {
        User user = new User();
        user.setUsername(username);
        user.setPassword("test-password");
        user.setPersonnelNumber(username);
        user.setCountry("CH");
        return users.saveAndFlush(user);
    }
}
