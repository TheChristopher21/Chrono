package com.chrono.chrono.entities;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

/** Processing evidence for a time correction, stored independently of payroll documents. */
@Entity
@Table(name = "payroll_time_trace_outcomes")
public class PayrollTimeTraceOutcome {
    @Id
    @Column(length = 36)
    private String traceId;
    private Long payslipId;
    @Column(precision = 19, scale = 2)
    private BigDecimal amount;
    @Column(precision = 19, scale = 2)
    private BigDecimal groupAmount;
    private Integer groupSize;
    @Column(length = 64)
    private String component;
    private Instant exportedAt;
    private Long exportedBy;
    private Instant confirmedAt;
    private Long confirmedBy;
    @Column(length = 128)
    private String externalReference;
    private LocalDate settlementDate;

    protected PayrollTimeTraceOutcome() {}

    public PayrollTimeTraceOutcome(String traceId) { this.traceId = traceId; }

    public void linkPayslip(Long payslipId, String component, BigDecimal combinedAmount, int caseCount) {
        if (this.payslipId != null) throw new IllegalStateException("Die Zeitkorrektur ist bereits einem Beleg zugeordnet.");
        this.payslipId = payslipId;
        this.component = component;
        if (caseCount == 1) {
            this.amount = combinedAmount;
        } else if (combinedAmount != null) {
            this.groupAmount = combinedAmount;
            this.groupSize = caseCount;
        }
    }

    public void registerExport(Instant at, Long actorId) {
        if (exportedAt == null) {
            exportedAt = at;
            exportedBy = actorId;
        }
    }

    public void confirmExternal(String reference, LocalDate date, Instant at, Long actorId) {
        externalReference = reference;
        settlementDate = date;
        confirmedAt = at;
        confirmedBy = actorId;
    }

    public String getTraceId() { return traceId; }
    public Long getPayslipId() { return payslipId; }
    public BigDecimal getAmount() { return amount; }
    public BigDecimal getGroupAmount() { return groupAmount; }
    public Integer getGroupSize() { return groupSize; }
    public String getComponent() { return component; }
    public Instant getExportedAt() { return exportedAt; }
    public Instant getConfirmedAt() { return confirmedAt; }
    public String getExternalReference() { return externalReference; }
    public LocalDate getSettlementDate() { return settlementDate; }
}
