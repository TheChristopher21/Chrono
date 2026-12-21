package com.chrono.chrono.repositories;

import com.chrono.chrono.entities.PayrollTimeTraceOutcome;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface PayrollTimeTraceOutcomeRepository extends JpaRepository<PayrollTimeTraceOutcome, String> {
    List<PayrollTimeTraceOutcome> findByPayslipId(Long payslipId);
}
