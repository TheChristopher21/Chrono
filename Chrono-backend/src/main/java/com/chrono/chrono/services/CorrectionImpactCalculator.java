package com.chrono.chrono.services;

import com.chrono.chrono.dto.CorrectionImpactDTO.Punch;
import com.chrono.chrono.dto.CorrectionImpactDTO.Snapshot;
import com.chrono.chrono.dto.DailyTimeSummaryDTO;
import com.chrono.chrono.entities.TimeTrackingEntry;
import com.chrono.chrono.entities.User;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;

@Component
class CorrectionImpactCalculator {
    private static final Comparator<TimeTrackingEntry> PUNCH_ORDER = Comparator
            .comparing(TimeTrackingEntry::getEntryTimestamp)
            .thenComparing(TimeTrackingEntry::getId, Comparator.nullsLast(Comparator.naturalOrder()));

    private final TimeTrackingService tracking;

    CorrectionImpactCalculator(TimeTrackingService tracking) {
        this.tracking = tracking;
    }

    record Comparison(Snapshot before, Snapshot after, String reason) {}

    Comparison compare(User user, LocalDate date, List<TimeTrackingEntry> before, List<TimeTrackingEntry> after) {
        TimeTrackingService.CorrectionDaySummaries days = tracking.compareCorrectionDay(user, date, before, after);
        boolean beforeComplete = completeSequence(punches(before), date) && !days.before().isNeedsCorrection();
        boolean afterComplete = !after.isEmpty() && completeSequence(punches(after), date);
        String reason = !afterComplete ? "PROPOSED_STAMPS_INVALID" : !beforeComplete ? "BASELINE_INCOMPLETE" : null;
        return new Comparison(snapshot(before, days.before(), beforeComplete), snapshot(after, days.after(), afterComplete), reason);
    }

    static List<Punch> punches(List<TimeTrackingEntry> entries) {
        return entries.stream().sorted(PUNCH_ORDER).map(entry -> new Punch(
                entry.getId(), entry.getEntryTimestamp(), entry.getPunchType())).toList();
    }

    private static Snapshot snapshot(List<TimeTrackingEntry> entries, DailyTimeSummaryDTO day, boolean complete) {
        return new Snapshot(punches(entries), complete ? day.getWorkedMinutes() : null,
                complete ? day.getBreakMinutes() : null, day.getExpectedMinutes());
    }

    static boolean completeSequence(List<Punch> punches, LocalDate date) {
        TimeTrackingEntry.PunchType expected = TimeTrackingEntry.PunchType.START;
        LocalDateTime previous = null;
        for (Punch punch : punches) {
            if (punch.type() != expected || !date.equals(punch.timestamp().toLocalDate())
                    || previous != null && !punch.timestamp().isAfter(previous)) {
                return false;
            }
            previous = punch.timestamp();
            expected = expected == TimeTrackingEntry.PunchType.START
                    ? TimeTrackingEntry.PunchType.ENDE : TimeTrackingEntry.PunchType.START;
        }
        return expected == TimeTrackingEntry.PunchType.START;
    }

    static String revision(Long userId, LocalDate date, List<Long> requestIds, Comparison comparison) {
        String data = "1|" + userId + "|" + date + "|" + requestIds + "|" + comparison;
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(data.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable.", exception);
        }
    }
}
