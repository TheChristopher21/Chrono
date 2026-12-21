package com.chrono.chrono.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/** Read-only evidence. Passing these checks does not certify tax calculations. */
public record PayrollReviewDTO(Long userId, LocalDate start, LocalDate end,
                               Integer workedMinutes, Integer expectedMinutes, Integer differenceMinutes,
                               List<DailyTimeSummaryDTO> days, List<Issue> issues,
                               boolean ready, boolean taxCalculationVerified,
                               @JsonInclude(JsonInclude.Include.NON_NULL) RecordedPayout recordedPayout) {
    public PayrollReviewDTO(Long userId, LocalDate start, LocalDate end,
            Integer workedMinutes, Integer expectedMinutes, Integer differenceMinutes,
            List<DailyTimeSummaryDTO> days, List<Issue> issues, boolean ready, boolean taxCalculationVerified) {
        this(userId, start, end, workedMinutes, expectedMinutes, differenceMinutes, days, issues, ready, taxCalculationVerified, null);
    }

    public record Issue(String code, String severity, String message, LocalDate date, Long payslipId) {}
    public record RecordedPayout(LocalDate payoutDate, BigDecimal amount, String currency,
            @JsonInclude(JsonInclude.Include.NON_NULL) BigDecimal hourlyRate) {}
}
