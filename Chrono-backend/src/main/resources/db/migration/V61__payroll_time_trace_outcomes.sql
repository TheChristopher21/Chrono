CREATE TABLE payroll_time_trace_outcomes (
    trace_id VARCHAR(36) NOT NULL PRIMARY KEY,
    payslip_id BIGINT NULL,
    amount DECIMAL(19,2) NULL,
    group_amount DECIMAL(19,2) NULL,
    group_size INT NULL,
    component VARCHAR(64) NULL,
    exported_at DATETIME(6) NULL,
    exported_by BIGINT NULL,
    confirmed_at DATETIME(6) NULL,
    confirmed_by BIGINT NULL,
    external_reference VARCHAR(128) NULL,
    settlement_date DATE NULL,
    INDEX idx_payroll_time_trace_payslip (payslip_id),
    CONSTRAINT fk_payroll_time_trace_outcome FOREIGN KEY (trace_id) REFERENCES time_correction_traces (id) ON DELETE CASCADE
);
