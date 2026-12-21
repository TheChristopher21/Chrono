package com.chrono.chrono.entities;

import jakarta.persistence.*;
import jakarta.persistence.Convert;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

@Entity
@Table(name = "payslips")
public class Payslip {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne
    @JoinColumn(name = "user_id")
    private User user;

    private LocalDate periodStart;
    private LocalDate periodEnd;
    @Column(name = "work_period_start")
    private LocalDate workPeriodStart;
    @Column(name = "work_period_end")
    private LocalDate workPeriodEnd;
    private Double grossSalary;
    private Double deductions;
    private Double netSalary;
    private Double allowances;
    private Double bonuses;
    private Double oneTimePayments;
    private Double taxFreeAllowances;
    private Double overtimeHours;
    private boolean payoutOvertime = false;
    @Column(name = "settled_work_minutes")
    private Integer settledWorkMinutes;
    @Column(name = "recorded_payout_amount", precision = 15, scale = 2)
    private BigDecimal recordedPayoutAmount;

    @ElementCollection
    @CollectionTable(name = "payslip_earnings", joinColumns = @JoinColumn(name = "payslip_id"))
    private List<PayComponent> earnings = new ArrayList<>();

    @ElementCollection
    @CollectionTable(name = "payslip_deductions", joinColumns = @JoinColumn(name = "payslip_id"))
    private List<PayComponent> deductionsList = new ArrayList<>();

    @ElementCollection
    @CollectionTable(name = "payslip_employer_contribs", joinColumns = @JoinColumn(name = "payslip_id"))
    private List<PayComponent> employerContribList = new ArrayList<>();

    private Double employerContributions;
    private LocalDate payoutDate;

    @Convert(converter = com.chrono.chrono.utils.EncryptionConverter.class)
    private String bankAccount;
    @Convert(converter = com.chrono.chrono.utils.EncryptionConverter.class)
    private String socialSecurityNumber;

    private String payType;
    @Column(length = 40)
    private String calculationVersion;
    @Lob @Column(columnDefinition = "longtext")
    @com.fasterxml.jackson.annotation.JsonIgnore
    private String calculationSnapshot;
    @Column(length = 3)
    private String currency;
    private Long correctionOfId;
    private Long supersedesCorrectionId;
    @Column(length = 36)
    private String correctionBatch;
    private boolean locked = false;
    private String pdfPath;

    @Version
    private Integer version;

    @Column(name = "approved", nullable = false)
    private boolean approved = false;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }

    public User getUser() { return user; }
    public void setUser(User user) { this.user = user; }

    public LocalDate getPeriodStart() { return periodStart; }
    public void setPeriodStart(LocalDate periodStart) { this.periodStart = periodStart; }

    public LocalDate getPeriodEnd() { return periodEnd; }
    public void setPeriodEnd(LocalDate periodEnd) { this.periodEnd = periodEnd; }
    public LocalDate getWorkPeriodStart() { return workPeriodStart; }
    public void setWorkPeriodStart(LocalDate workPeriodStart) { this.workPeriodStart = workPeriodStart; }
    public LocalDate getWorkPeriodEnd() { return workPeriodEnd; }
    public void setWorkPeriodEnd(LocalDate workPeriodEnd) { this.workPeriodEnd = workPeriodEnd; }
    public boolean hasRollingWorkPeriod() { return workPeriodStart != null && workPeriodEnd != null; }
    public LocalDate effectiveWorkPeriodStart() { return workPeriodStart == null ? periodStart : workPeriodStart; }
    public LocalDate effectiveWorkPeriodEnd() { return workPeriodEnd == null ? periodEnd : workPeriodEnd; }

    public Double getGrossSalary() { return grossSalary; }
    public void setGrossSalary(Double grossSalary) { this.grossSalary = grossSalary; }

    public Double getDeductions() { return deductions; }
    public void setDeductions(Double deductions) { this.deductions = deductions; }

    public Double getNetSalary() { return netSalary; }
    public void setNetSalary(Double netSalary) { this.netSalary = netSalary; }

    public Double getAllowances() { return allowances; }
    public void setAllowances(Double allowances) { this.allowances = allowances; }

    public Double getBonuses() { return bonuses; }
    public void setBonuses(Double bonuses) { this.bonuses = bonuses; }

    public Double getOneTimePayments() { return oneTimePayments; }
    public void setOneTimePayments(Double oneTimePayments) { this.oneTimePayments = oneTimePayments; }

    public Double getTaxFreeAllowances() { return taxFreeAllowances; }
    public void setTaxFreeAllowances(Double taxFreeAllowances) { this.taxFreeAllowances = taxFreeAllowances; }

    public Double getOvertimeHours() { return overtimeHours; }
    public void setOvertimeHours(Double overtimeHours) { this.overtimeHours = overtimeHours; }

    public boolean isPayoutOvertime() { return payoutOvertime; }
    public void setPayoutOvertime(boolean payoutOvertime) { this.payoutOvertime = payoutOvertime; }
    public Integer getSettledWorkMinutes() { return settledWorkMinutes; }
    public void setSettledWorkMinutes(Integer settledWorkMinutes) { this.settledWorkMinutes = settledWorkMinutes; }
    public boolean isHoursOnly() { return settledWorkMinutes != null; }
    public BigDecimal getRecordedPayoutAmount() { return recordedPayoutAmount; }
    public void setRecordedPayoutAmount(BigDecimal recordedPayoutAmount) { this.recordedPayoutAmount = recordedPayoutAmount; }
    public boolean isRecordedHoursPayout() { return recordedPayoutAmount != null; }

    public List<PayComponent> getEarnings() { return earnings; }
    public void setEarnings(List<PayComponent> earnings) { this.earnings = earnings; }

    public List<PayComponent> getDeductionsList() { return deductionsList; }
    public void setDeductionsList(List<PayComponent> deductionsList) { this.deductionsList = deductionsList; }

    public List<PayComponent> getEmployerContribList() { return employerContribList; }
    public void setEmployerContribList(List<PayComponent> employerContribList) { this.employerContribList = employerContribList; }

    public Double getEmployerContributions() { return employerContributions; }
    public void setEmployerContributions(Double employerContributions) { this.employerContributions = employerContributions; }

    public LocalDate getPayoutDate() { return payoutDate; }
    public void setPayoutDate(LocalDate payoutDate) { this.payoutDate = payoutDate; }

    public String getBankAccount() { return bankAccount; }
    public void setBankAccount(String bankAccount) { this.bankAccount = bankAccount; }

    public String getSocialSecurityNumber() { return socialSecurityNumber; }
    public void setSocialSecurityNumber(String socialSecurityNumber) { this.socialSecurityNumber = socialSecurityNumber; }

    public String getPayType() { return payType; }
    public String getCalculationVersion() { return calculationVersion; }
    public void setCalculationVersion(String v) { calculationVersion = v; }
    public String getCalculationSnapshot() { return calculationSnapshot; }
    public void setCalculationSnapshot(String v) { calculationSnapshot = v; }
    public String getCurrency() { return currency; }
    public Long getCorrectionOfId() { return correctionOfId; }
    public void setCorrectionOfId(Long value) { correctionOfId = value; }
    public Long getSupersedesCorrectionId() { return supersedesCorrectionId; }
    public void setSupersedesCorrectionId(Long value) { supersedesCorrectionId = value; }
    public String getCorrectionBatch() { return correctionBatch; }
    public void setCorrectionBatch(String value) { correctionBatch = value; }
    public boolean isCorrection() { return correctionOfId != null; }
    public void setCurrency(String v) { currency = v; }
    public void setPayType(String payType) { this.payType = payType; }

    public boolean isLocked() { return locked; }
    public void setLocked(boolean locked) { this.locked = locked; }

    public String getPdfPath() { return pdfPath; }
    public void setPdfPath(String pdfPath) { this.pdfPath = pdfPath; }

    public Integer getVersion() { return version; }
    public void setVersion(Integer version) { this.version = version; }

    public boolean isApproved() { return approved; }
    public void setApproved(boolean approved) { this.approved = approved; }
}
