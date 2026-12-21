package com.chrono.chrono.dto;

import com.chrono.chrono.entities.TimeTrackingEntry;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

public record CorrectionGroupSubmission(String username, LocalDate requestDate, String reason, List<Stamp> entries) {
    public record Stamp(LocalDateTime desiredTimestamp, TimeTrackingEntry.PunchType desiredPunchType, Long targetEntryId) {}
}
