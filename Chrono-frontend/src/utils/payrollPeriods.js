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
  return !slip.approved && !(hasWorkPeriod(slip) && !slip.correctionOfId);
}

export function isPayrollRequestValid({ userId, start, end, payoutDate }, rollingHourly) {
  return Boolean(userId && start && end && start <= end && (!rollingHourly || payoutDate));
}

export function payrollReviewKey({ userId, start, end, rollingHourly, payoutDate }) {
  const periodKey = `${userId}:${start}:${end}`;
  return rollingHourly ? `${periodKey}:hourly:${payoutDate}` : periodKey;
}
