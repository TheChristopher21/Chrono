package com.chrono.chrono.controller;

import com.chrono.chrono.services.AccessControlService;
import com.chrono.chrono.services.PayrollTimeTraceService;
import com.chrono.chrono.services.PayrollTimeTraceService.Estimate;
import com.chrono.chrono.services.PayrollTimeTraceService.View;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.security.Principal;
import java.time.LocalDate;
import java.util.List;

@RestController
@RequestMapping("/api/payroll/time-corrections")
@PreAuthorize("isAuthenticated()")
public class PayrollTimeTraceController {
    private final PayrollTimeTraceService traces;
    private final AccessControlService access;

    public PayrollTimeTraceController(PayrollTimeTraceService traces, AccessControlService access) {
        this.traces = traces;
        this.access = access;
    }

    @GetMapping("/{requestId}/estimate")
    public ResponseEntity<Estimate> estimate(@PathVariable Long requestId, Principal principal) {
        Estimate result = traces.estimate(requestId, access.requireAuthenticatedUser(principal));
        return result == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(result);
    }

    @GetMapping("/{requestId}")
    public ResponseEntity<View> findByRequest(@PathVariable Long requestId, Principal principal) {
        View result = traces.findByRequest(requestId, access.requireAuthenticatedUser(principal));
        return result == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(result);
    }

    @GetMapping("/for-payslip/{payslipId}")
    public List<View> findForPayslip(@PathVariable Long payslipId, Principal principal) {
        return traces.findForPayslip(payslipId, access.requireAuthenticatedUser(principal));
    }

    @GetMapping("/open")
    public List<View> findOpen(Principal principal) {
        return traces.findOpen(access.requireAuthenticatedUser(principal));
    }

    public record ExportRequest(List<String> traceIds) {}

    @PostMapping("/exports")
    public ResponseEntity<String> createExport(@RequestBody ExportRequest request, Principal principal) {
        String csv = traces.createExport(request.traceIds(), access.requireAuthenticatedUser(principal));
        return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=zeitkorrekturen.csv")
                .contentType(MediaType.parseMediaType("text/csv; charset=UTF-8")).body(csv);
    }

    public record ExternalConfirmation(String reference, LocalDate settlementDate) {}

    @PostMapping("/{traceId}/external-confirmation")
    public View confirmExternal(@PathVariable String traceId, @RequestBody ExternalConfirmation request, Principal principal) {
        return traces.confirmExternal(traceId, request.reference(), request.settlementDate(), access.requireAuthenticatedUser(principal));
    }
}
