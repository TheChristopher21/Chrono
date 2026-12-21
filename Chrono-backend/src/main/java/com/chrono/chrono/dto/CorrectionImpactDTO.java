package com.chrono.chrono.dto;

import com.chrono.chrono.entities.TimeTrackingEntry;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

public record CorrectionImpactDTO(
        LocalDate date, List<Long> requestIds, String revision, Snapshot before, Snapshot after,
        Integer workedMinutesDelta, Integer breakMinutesDelta, Integer expectedMinutesDelta,
        Integer balanceMinutesDelta, Status status, String reason, String traceId, Instant decisionAt
) {
    public enum Status { PENDING, APPROVED, APPROVED_NO_TRACE, DENIED }

    public record Snapshot(List<Punch> punches, Integer workedMinutes, Integer breakMinutes, Integer expectedMinutes) {}

    public record Punch(Long id, LocalDateTime timestamp, TimeTrackingEntry.PunchType type) {}

    public static CorrectionImpactDTO comparison(LocalDate date, List<Long> requestIds, String revision,
            Snapshot before, Snapshot after, Integer balanceMinutesDelta, Status status, String reason,
            String traceId, Instant decisionAt) {
        return new CorrectionImpactDTO(date, requestIds, revision, before, after,
                difference(before.workedMinutes(), after.workedMinutes()),
                difference(before.breakMinutes(), after.breakMinutes()),
                difference(before.expectedMinutes(), after.expectedMinutes()),
                balanceMinutesDelta, status, reason, traceId, decisionAt);
    }

    public static CorrectionImpactDTO unavailable(LocalDate date, Long requestId, Status status, String reason) {
        return new CorrectionImpactDTO(date, List.of(requestId), null, null, null,
                null, null, null, null, status, reason, null, null);
    }

    private static Integer difference(Integer before, Integer after) {
        return before == null || after == null ? null : after - before;
    }
}
