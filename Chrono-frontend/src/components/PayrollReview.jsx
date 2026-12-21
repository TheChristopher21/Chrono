import { useEffect, useState } from 'react';
import api from '../utils/api';
import { formatPayrollMinutes, isPayrollRequestValid, payrollReviewKey } from '../utils/payrollPeriods';

export default function PayrollReview({ userId, start, end, hoursOnly = false, rollingHourly = false, payoutDate, t, onResult }) {
  const key = payrollReviewKey({ userId, start, end, hoursOnly, rollingHourly, payoutDate });
  const requiresPayout = !hoursOnly && rollingHourly;
  const valid = isPayrollRequestValid({ userId, start, end, payoutDate }, requiresPayout);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!valid) return undefined;
    let active = true;
    const params = { userId, start, end };
    if (hoursOnly) params.hoursOnly = true;
    else if (requiresPayout) {
      params.rollingHourly = true;
      params.payoutDate = payoutDate;
    }
    api.get('/api/payslips/admin/review', { params })
      .then(({ data }) => {
        if (!Array.isArray(data?.issues) || !Array.isArray(data?.days)) throw new Error('Invalid review');
        if (active) { const value={ key, data }; setResult(value); onResult?.(value); }
      })
      .catch(() => { if (active) { const value={ key, error: true }; setResult(value); onResult?.(value); } });
    return () => { active = false; };
  }, [key, valid, userId, start, end, hoursOnly, requiresPayout, payoutDate, onResult]);

  if (requiresPayout && !payoutDate) return <p role="alert">{t('adminPayslips.hourlyPayoutDateRequired', 'Bitte ein Auszahlungsdatum angeben.')}</p>;
  if (!valid) return <p role="alert">{t('payrollReview.choosePeriod', 'Bitte Mitarbeitende und einen gültigen Zeitraum auswählen.')}</p>;
  if (result?.key !== key) return <p role="status">{hoursOnly
    ? t('adminPayslips.hoursOnlyPreviewLoading', 'Arbeitszeiten werden geprüft …')
    : t('payrollReview.loading', 'Zeitdaten und Abrechnungsgrundlagen werden geprüft …')}</p>;
  if (result.error) return <p role="alert">{hoursOnly
    ? t('adminPayslips.hoursOnlyPreviewFailed', 'Die Prüfung der Arbeitszeiten ist fehlgeschlagen.')
    : t('payrollReview.failed', 'Die Prüfung konnte nicht geladen werden. Es wird kein geschätzter Nettolohn angezeigt.')}</p>;
  const { data } = result;
  const title = hoursOnly ? t('adminPayslips.hoursOnlyPreviewTitle', 'Stundenabschluss prüfen')
    : t('payrollReview.title', 'Abrechnungsprüfung');
  return <section className="run-preview payroll-review" aria-label={title}>
    <h3>{title}</h3>
    <p>{t('payrollReview.readOnly', 'Diese Prüfung verändert keine Zeiten, Salden oder Abrechnungen.')}</p>
    <dl>
      <div><dt>{t('payrollReview.worked', 'Erfasste Arbeitszeit')}</dt><dd>{formatPayrollMinutes(data.workedMinutes)}</dd></div>
      <div><dt>{t('payrollReview.expected', 'Sollzeit laut Zeitübersicht')}</dt><dd>{formatPayrollMinutes(data.expectedMinutes)}</dd></div>
      <div><dt>{t('payrollReview.difference', 'Differenz im Zeitraum')}</dt><dd>{formatPayrollMinutes(data.differenceMinutes)}</dd></div>
      {!hoursOnly && <div><dt>{t('payrollReview.net', 'Verifizierter Nettolohn')}</dt><dd>{t('payrollReview.notVerified', 'Noch nicht verfügbar')}</dd></div>}
    </dl>
    {!hoursOnly && <p className="payroll-review-note">{t('payrollReview.netHint', 'Zeitprüfung und vollständige Stammdaten ersetzen keine validierte Steuer- und Beitragsberechnung. Ein pauschaler Netto-Schätzwert wird deshalb nicht angezeigt.')}</p>}
    <ul className="payroll-review-issues">
      {data.issues.map((issue, index) => <li key={`${issue.code}:${issue.date}:${issue.payslipId}:${index}`} className={issue.severity === 'BLOCKER' ? 'review-blocker' : 'review-warning'}>
        <strong>{issue.severity === 'BLOCKER' ? t('payrollReview.resolve', 'Zu klären') : t('payrollReview.check', 'Prüfhinweis')}: </strong>
        {issue.date && <time dateTime={issue.date}>{issue.date} · </time>}{issue.message}
        {issue.payslipId && <span> ({t('payrollReview.payslip', 'Abrechnung')} #{issue.payslipId})</span>}
      </li>)}
    </ul>
    <details>
      <summary>{t('payrollReview.explain', 'Tageswerte nachvollziehen')}</summary>
      <div className="payroll-review-table"><table><thead><tr>
        <th>{t('date', 'Datum')}</th><th>{t('payrollReview.worked', 'Erfasste Arbeitszeit')}</th><th>{t('payrollReview.expected', 'Sollzeit laut Zeitübersicht')}</th><th>{t('payrollReview.difference', 'Differenz im Zeitraum')}</th>
      </tr></thead><tbody>{data.days.map(day => <tr key={day.date}>
        <td>{day.date}</td><td>{formatPayrollMinutes(day.workedMinutes)}</td><td>{formatPayrollMinutes(day.expectedMinutes)}</td><td>{formatPayrollMinutes(day.differenceMinutes)}</td>
      </tr>)}</tbody></table></div>
    </details>
  </section>;
}
