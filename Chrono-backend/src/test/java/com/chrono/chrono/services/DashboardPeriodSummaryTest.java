package com.chrono.chrono.services;

import com.chrono.chrono.dto.TimePeriodSummaryDTO;
import com.chrono.chrono.entities.*;
import com.chrono.chrono.repositories.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class DashboardPeriodSummaryTest {
    @Mock TimeTrackingEntryRepository timeTrackingEntryRepository;
    @Mock DailyNoteRepository dailyNoteRepository;
    @Mock VacationRequestRepository vacationRequestRepository;
    @Mock UserRepository userRepository;
    @Mock EmploymentModelHistoryService employmentModelHistoryService;
    @Mock WorkScheduleService workScheduleService;
    @InjectMocks TimeTrackingService service;

    User person(long id, String name) { User user = new User(); user.setId(id); user.setUsername(name); return user; }
    TimeTrackingEntry punch(User user, LocalDateTime time, TimeTrackingEntry.PunchType type) {
        TimeTrackingEntry entry = new TimeTrackingEntry(); entry.setUser(user); entry.setEntryTimestamp(time); entry.setPunchType(type); return entry;
    }

    @Test void batchesOnlyTheRequestedPeopleAndDaysWhileKeepingNotesModelsAndEmptyDays() {
        User alice = person(1, "Alice"), bob = person(2, "Bob"), oldModel = person(1, "Alice");
        LocalDate start = LocalDate.of(2026, 1, 5), end = start.plusDays(1);
        alice.setTrackingBalanceInMinutes(-45);
        var entries = List.of(punch(alice, start.atTime(9,0), TimeTrackingEntry.PunchType.START),
                punch(alice, start.atTime(12,0), TimeTrackingEntry.PunchType.ENDE),
                punch(alice, start.atTime(13,0), TimeTrackingEntry.PunchType.START),
                punch(alice, start.atTime(17,0), TimeTrackingEntry.PunchType.ENDE));
        DailyNote note = new DailyNote(); note.setUser(alice); note.setNoteDate(start); note.setContent("Historische Notiz");
        when(timeTrackingEntryRepository.findDashboardEntries(List.of(1L, 2L), start.atStartOfDay(), end.plusDays(1).atStartOfDay())).thenReturn(entries);
        when(dailyNoteRepository.findDashboardNotes(List.of(1L,2L), start,end)).thenReturn(List.of(note));
        when(vacationRequestRepository.findDashboardApprovedVacations(List.of(1L,2L),start,end)).thenReturn(List.of());
        when(employmentModelHistoryService.resolveUserSnapshotsForRange(alice,start,end)).thenReturn(Map.of(start,oldModel));
        when(workScheduleService.computeExpectedWorkMinutes(eq(oldModel),eq(start),anyList())).thenReturn(480);
        when(workScheduleService.computeExpectedWorkMinutes(eq(alice),eq(end),anyList())).thenReturn(240);

        List<TimePeriodSummaryDTO> result = service.getDashboardPeriodSummaries(List.of(alice,bob),start,end);

        assertThat(result).extracting(TimePeriodSummaryDTO::getUsername).containsExactly("Alice","Bob");
        var first = result.get(0);
        assertThat(first.getWorkedMinutes()).isEqualTo(420);
        assertThat(first.getBreakMinutes()).isEqualTo(60);
        assertThat(first.getExpectedMinutes()).isEqualTo(720);
        assertThat(first.getDifferenceMinutes()).isEqualTo(-300);
        assertThat(first.getTrackingBalance()).isEqualTo(-45);
        assertThat(first.getDailySummaries()).hasSize(2);
        assertThat(first.getDailySummaries().get(0).getDailyNote()).isEqualTo("Historische Notiz");
        assertThat(first.getDailySummaries().get(1).getEntries()).isEmpty();
        assertThat(result.get(1).getDailySummaries()).hasSize(2);
        verify(timeTrackingEntryRepository).findDashboardEntries(anyList(),any(),any());
        verify(dailyNoteRepository).findDashboardNotes(anyList(),any(),any());
        verify(vacationRequestRepository).findDashboardApprovedVacations(anyList(),any(),any());
        verifyNoMoreInteractions(timeTrackingEntryRepository,dailyNoteRepository,vacationRequestRepository);
        verifyNoInteractions(userRepository); // No reload per person; no writes or balance rebuild.
    }

    @Test void futureDaysKeepDetailsButDoNotChargeFutureTargetsOrWorkIntoTotals() {
        User alice = person(1,"Alice");
        LocalDate start = LocalDate.now(java.time.ZoneId.of("Europe/Berlin")).plusDays(2);
        when(timeTrackingEntryRepository.findDashboardEntries(anyList(),any(),any())).thenReturn(List.of(
                punch(alice,start.atTime(9,0),TimeTrackingEntry.PunchType.START),
                punch(alice,start.atTime(17,0),TimeTrackingEntry.PunchType.ENDE)));
        when(workScheduleService.computeExpectedWorkMinutes(eq(alice),eq(start),anyList())).thenReturn(480);
        var summary = service.getDashboardPeriodSummaries(List.of(alice),start,start).get(0);
        assertThat(summary.getWorkedMinutes()).isZero(); assertThat(summary.getExpectedMinutes()).isZero();
        assertThat(summary.getDailySummaries().get(0).getWorkedMinutes()).isEqualTo(480);
        assertThat(summary.getDailySummaries().get(0).getExpectedMinutes()).isEqualTo(480);
    }

    @Test void returnsExactlyTheExistingPerPersonCalculationWithTheSameConfirmedInputs() {
        User alice = person(1,"Alice"); alice.setTrackingBalanceInMinutes(73);
        LocalDate start = LocalDate.of(2026,1,5), end = start.plusDays(1);
        var entries = List.of(punch(alice,start.atTime(8,0),TimeTrackingEntry.PunchType.START),
                punch(alice,start.atTime(16,30),TimeTrackingEntry.PunchType.ENDE));
        DailyNote note = new DailyNote(); note.setUser(alice); note.setNoteDate(start); note.setContent("Originalnote");
        VacationRequest vacation = new VacationRequest(); vacation.setUser(alice); vacation.setStartDate(end); vacation.setEndDate(end); vacation.setApproved(true);
        var context = mock(WorkScheduleService.ExpectedWorkContext.class);
        when(timeTrackingEntryRepository.findDashboardEntries(anyList(),any(),any())).thenReturn(entries);
        when(dailyNoteRepository.findDashboardNotes(anyList(),any(),any())).thenReturn(List.of(note));
        when(vacationRequestRepository.findDashboardApprovedVacations(anyList(),any(),any())).thenReturn(List.of(vacation));
        when(workScheduleService.loadExpectedWorkContext(alice,start,end)).thenReturn(context);
        when(workScheduleService.computeExpectedWorkMinutes(eq(alice),eq(start),anyList(),eq(context))).thenReturn(510);
        when(workScheduleService.computeExpectedWorkMinutes(eq(alice),eq(end),anyList(),eq(context))).thenReturn(0);
        var batch = service.getDashboardPeriodSummaries(List.of(alice),start,end).get(0);

        when(userRepository.findById(1L)).thenReturn(Optional.of(alice));
        when(timeTrackingEntryRepository.findByUserAndEntryTimestampBetweenOrderByEntryTimestampAsc(alice,start.atStartOfDay(),end.plusDays(1).atStartOfDay())).thenReturn(entries);
        when(vacationRequestRepository.findByUserAndApprovedTrue(alice)).thenReturn(List.of(vacation));
        when(dailyNoteRepository.findByUserAndNoteDate(alice,start)).thenReturn(Optional.of(note));
        assertThat(batch).usingRecursiveComparison().isEqualTo(service.getUserPeriodSummary(alice,start,end));
    }

    @Test void rejectsMissingReversedOrUnboundedDatesBeforeReadingAnyHistory() {
        LocalDate start = LocalDate.of(2026,1,1);
        assertThatThrownBy(() -> service.getDashboardPeriodSummaries(List.of(),null,start)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.getDashboardPeriodSummaries(List.of(),start.plusDays(1),start)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.getDashboardPeriodSummaries(List.of(),start,start.plusDays(366))).isInstanceOf(IllegalArgumentException.class);
        assertThat(service.getDashboardPeriodSummaries(List.of(),start,start.plusDays(365))).isEmpty();
        verifyNoInteractions(timeTrackingEntryRepository,dailyNoteRepository,vacationRequestRepository,userRepository);
    }
}
