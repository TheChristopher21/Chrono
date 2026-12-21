package com.chrono.chrono.entities;

import com.chrono.chrono.dto.CorrectionImpactDTO;
import com.chrono.chrono.dto.CorrectionOriginalEntry;
import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.OrderColumn;
import jakarta.persistence.Table;
import org.hibernate.annotations.Immutable;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Entity
@Immutable
@Table(name = "time_correction_traces")
public class TimeCorrectionTrace {
    @Id
    @Column(length = 36)
    private String id;
    @Column(nullable = false)
    private Long userId;
    private Long companyId;
    @Column(nullable = false)
    private Long anchorRequestId;
    @Column(nullable = false)
    private LocalDate workDate;
    @Column(nullable = false)
    private Instant approvedAt;

    private Integer beforeWorkedMinutes;
    private Integer afterWorkedMinutes;
    private Integer beforeBreakMinutes;
    private Integer afterBreakMinutes;
    private Integer beforeExpectedMinutes;
    private Integer afterExpectedMinutes;
    private Integer balanceMinutesDelta;
    @Column(length = 64)
    private String reason;

    @ElementCollection
    @CollectionTable(name = "time_correction_trace_before_punches", joinColumns = @JoinColumn(name = "trace_id"))
    @OrderColumn(name = "punch_position", nullable = false)
    private List<CorrectionOriginalEntry> beforePunches = new ArrayList<>();

    @ElementCollection
    @CollectionTable(name = "time_correction_trace_after_punches", joinColumns = @JoinColumn(name = "trace_id"))
    @OrderColumn(name = "punch_position", nullable = false)
    private List<CorrectionOriginalEntry> afterPunches = new ArrayList<>();

    protected TimeCorrectionTrace() {}

    public TimeCorrectionTrace(User user, Long anchorRequestId, LocalDate date, Instant approvedAt,
            CorrectionImpactDTO.Snapshot before, CorrectionImpactDTO.Snapshot after, Integer balanceMinutesDelta,
            String reason) {
        this.id = UUID.randomUUID().toString();
        this.userId = user.getId();
        this.companyId = user.getCompany() == null ? null : user.getCompany().getId();
        this.anchorRequestId = anchorRequestId;
        this.workDate = date;
        this.approvedAt = approvedAt;
        this.beforeWorkedMinutes = before.workedMinutes();
        this.afterWorkedMinutes = after.workedMinutes();
        this.beforeBreakMinutes = before.breakMinutes();
        this.afterBreakMinutes = after.breakMinutes();
        this.beforeExpectedMinutes = before.expectedMinutes();
        this.afterExpectedMinutes = after.expectedMinutes();
        this.beforePunches = storedPunches(before.punches());
        this.afterPunches = storedPunches(after.punches());
        this.balanceMinutesDelta = balanceMinutesDelta;
        this.reason = reason;
    }

    private static List<CorrectionOriginalEntry> storedPunches(List<CorrectionImpactDTO.Punch> punches) {
        return new ArrayList<>(punches.stream().map(punch -> new CorrectionOriginalEntry(
                punch.id(), punch.timestamp(), punch.type())).toList());
    }

    public String getId() { return id; }
    public Long getUserId() { return userId; }
    public Long getCompanyId() { return companyId; }
    public Long getAnchorRequestId() { return anchorRequestId; }
    public LocalDate getWorkDate() { return workDate; }
    public Instant getApprovedAt() { return approvedAt; }
    public Integer getBalanceMinutesDelta() { return balanceMinutesDelta; }
    public String getReason() { return reason; }
    public List<CorrectionOriginalEntry> getBeforePunches() { return List.copyOf(beforePunches); }
    public List<CorrectionOriginalEntry> getAfterPunches() { return List.copyOf(afterPunches); }
    public Integer getBeforeWorkedMinutes() { return beforeWorkedMinutes; }
    public Integer getAfterWorkedMinutes() { return afterWorkedMinutes; }
    public Integer getBeforeBreakMinutes() { return beforeBreakMinutes; }
    public Integer getAfterBreakMinutes() { return afterBreakMinutes; }
    public Integer getBeforeExpectedMinutes() { return beforeExpectedMinutes; }
    public Integer getAfterExpectedMinutes() { return afterExpectedMinutes; }
}
