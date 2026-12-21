function hasWorkPeriod(slip) {
  return Boolean(slip.workPeriodStart && slip.workPeriodEnd);
}

export function getPayslipPeriod(slip) {
  if (hasWorkPeriod(slip)) {
    return { start: slip.workPeriodStart, end: slip.workPeriodEnd };
  }
  return { start: slip.periodStart, end: slip.periodEnd };
}

export function canEditPayslipPayout(slip) {
  return !slip.hoursOnly && !hasRecordedPayout(slip) && !slip.approved && !(hasWorkPeriod(slip) && !slip.correctionOfId);
}

export function hasRecordedPayout(slip) {
  return slip.recordedPayoutAmount != null;
}

export function getPayslipPayoutDate(slip) {
  return !slip.hoursOnly || hasRecordedPayout(slip) ? slip.payoutDate : null;
}

export function formatPayrollMinutes(value) {
  if (!Number.isFinite(value)) return '–';
  const absoluteMinutes = Math.abs(value);
  return `${value < 0 ? '−' : ''}${Math.floor(absoluteMinutes / 60)}:${String(absoluteMinutes % 60).padStart(2, '0')}`;
}

export function isPayrollPeriodValid({ userId, start, end }) {
  return Boolean(userId && start && end && start <= end);
}

export function isPayrollRequestValid(form, { rollingHourly, recordedHourlyPayout, preview = false }) {
  const { end, payoutDate } = form;
  const requiresPayoutDate = rollingHourly || (recordedHourlyPayout && !preview);
  return isPayrollPeriodValid(form)
    && (!requiresPayoutDate || Boolean(payoutDate))
    && (!recordedHourlyPayout || !payoutDate || payoutDate >= end);
}

export function payrollReviewKey({ userId, start, end, recordedHourlyPayout, rollingHourly, payoutDate }) {
  const periodKey = `${userId}:${start}:${end}`;
  if (recordedHourlyPayout) return `${periodKey}:recorded:${payoutDate ?? ''}`;
  return rollingHourly ? `${periodKey}:hourly:${payoutDate}` : periodKey;
}
