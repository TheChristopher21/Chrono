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

export function parseRecordedPayoutAmount(value) {
  const decimal = String(value ?? '').trim().replace(',', '.');
  return /^\d+(?:\.\d{1,2})?$/.test(decimal) && /[1-9]/.test(decimal) ? decimal : null;
}

export function formatPayrollMinutes(value) {
  if (!Number.isFinite(value)) return '–';
  const absoluteMinutes = Math.abs(value);
  return `${value < 0 ? '−' : ''}${Math.floor(absoluteMinutes / 60)}:${String(absoluteMinutes % 60).padStart(2, '0')}`;
}

export function isPayrollRequestValid({ userId, start, end, payoutDate, recordedPayoutAmount }, { rollingHourly, recordedHourlyPayout }) {
  return Boolean(userId && start && end && start <= end
    && (!(rollingHourly || recordedHourlyPayout) || payoutDate)
    && (!recordedHourlyPayout || (payoutDate >= end && parseRecordedPayoutAmount(recordedPayoutAmount))));
}

export function payrollReviewKey({ userId, start, end, recordedHourlyPayout, rollingHourly, payoutDate, recordedPayoutAmount }) {
  const periodKey = `${userId}:${start}:${end}`;
  if (recordedHourlyPayout) return `${periodKey}:recorded:${payoutDate}:${recordedPayoutAmount}`;
  return rollingHourly ? `${periodKey}:hourly:${payoutDate}` : periodKey;
}
