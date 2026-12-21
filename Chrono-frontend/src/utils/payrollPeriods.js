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
  return !slip.hoursOnly && !slip.approved && !(hasWorkPeriod(slip) && !slip.correctionOfId);
}

export function formatPayrollMinutes(value) {
  if (!Number.isFinite(value)) return '–';
  const absoluteMinutes = Math.abs(value);
  return `${value < 0 ? '−' : ''}${Math.floor(absoluteMinutes / 60)}:${String(absoluteMinutes % 60).padStart(2, '0')}`;
}

export function isPayrollRequestValid({ userId, start, end, payoutDate }, rollingHourly) {
  return Boolean(userId && start && end && start <= end && (!rollingHourly || payoutDate));
}

export function payrollReviewKey({ userId, start, end, hoursOnly, rollingHourly, payoutDate }) {
  const periodKey = `${userId}:${start}:${end}`;
  if (hoursOnly) return `${periodKey}:hours-only`;
  return rollingHourly ? `${periodKey}:hourly:${payoutDate}` : periodKey;
}
