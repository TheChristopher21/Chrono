import { useEffect, useState } from 'react';
import api from '../utils/api';
import { formatPayrollMinutes, isPayrollRequestValid, parseRecordedPayoutAmount, payrollReviewKey } from '../utils/payrollPeriods';

export default function PayrollReview({
  userId, start, end, recordedHourlyPayout = false, rollingHourly = false, payoutDate, recordedPayoutAmount, formatCurrency, formatDate, t, onResult,
}) {
  const key = payrollReviewKey({ userId, start, end, recordedHourlyPayout, rollingHourly, payoutDate, recordedPayoutAmount });
  const requiresPayout = recordedHourlyPayout || rollingHourly;
  const amount = parseRecordedPayoutAmount(recordedPayoutAmount);
  const valid = isPayrollRequestValid({ userId, start, end, payoutDate, recordedPayoutAmount }, { rollingHourly, recordedHourlyPayout });
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!valid) return undefined;
    let active = true;
    const params = { userId, start, end };
    if (recordedHourlyPayout) {
      params.payoutOvertime = true;
      params.payoutDate = payoutDate;
      params.recordedPayoutAmount = amount;
    } else if (rollingHourly) {
      params.rollingHourly = true;
      params.payoutDate = payoutDate;
    }
    api.get('/api/payslips/admin/review', { params })
      .then(({ data }) => {
        if (!Array.isArray(data?.issues) || !Array.isArray(data?.days)) throw new Error('Invalid review');
        if (active) { const value={ key, data }; setResult(value); onResult?.(value); }
      })
      .catch((error) => {
        if (active) {
          const value = { key, error: true, message: error?.response?.data?.message };
          setResult(value);
          onResult?.(value);
        }
      });
    return () => { active = false; };
  }, [key, valid, userId, start, end, recordedHourlyPayout, rollingHourly, payoutDate, amount, onResult]);

  if (requiresPayout && !payoutDate) return <p role="alert">{t('adminPayslips.hourlyPayoutDateRequired', 'Bitte ein Auszahlungsdatum angeben.')}</p>;
  if (recordedHourlyPayout && end && payoutDate < end) return <p role="alert">{t('adminPayslips.recordedPayoutDateTooEarly', 'Das Auszahlungsdatum muss am oder nach dem letzten Arbeitstag liegen.')}</p>;
  if (recordedHourlyPayout && !amount) return <p role="alert">{t('adminPayslips.recordedPayoutAmountRequired', 'Bitte einen positiven Auszahlungsbetrag mit bis zu zwei Nachkommastellen angeben.')}</p>;
  if (!valid) return <p role="alert">{t('payrollReview.choosePeriod', 'Bitte Mitarbeitende und einen gültigen Zeitraum auswählen.')}</p>;
  if (result?.key !== key) return <p role="status">{recordedHourlyPayout
    ? t('adminPayslips.recordedPayoutPreviewLoading', 'Arbeitszeiten und Auszahlung werden geprüft …')
    : t('payrollReview.loading', 'Zeitdaten und Abrechnungsgrundlagen werden geprüft …')}</p>;
  if (result.error) return <p role="alert">{recordedHourlyPayout
    ? result.message || t('adminPayslips.recordedPayoutPreviewFailed', 'Die Prüfung der Stundenauszahlung ist fehlgeschlagen.')
    : t('payrollReview.failed', 'Die Prüfung konnte nicht geladen werden. Es wird kein geschätzter Nettolohn angezeigt.')}</p>;
  const { data } = result;
  const title = recordedHourlyPayout ? t('adminPayslips.recordedPayoutPreviewTitle', 'Stundenauszahlung prüfen')
    : t('payrollReview.title', 'Abrechnungsprüfung');
  return <section className="run-preview payroll-review" aria-label={title}>
    <h3>{title}</h3>
    <p>{t('payrollReview.readOnly', 'Diese Prüfung verändert keine Zeiten, Salden oder Abrechnungen.')}</p>
    <dl>
      <div><dt>{recordedHourlyPayout ? t('adminPayslips.payableWork', 'Auszahlbare Arbeitszeit')
        : t('payrollReview.worked', 'Erfasste Arbeitszeit')}</dt><dd>{formatPayrollMinutes(data.workedMinutes)}</dd></div>
      {!recordedHourlyPayout && <>
        <div><dt>{t('payrollReview.expected', 'Sollzeit laut Zeitübersicht')}</dt><dd>{formatPayrollMinutes(data.expectedMinutes)}</dd></div>
        <div><dt>{t('payrollReview.difference', 'Differenz im Zeitraum')}</dt><dd>{formatPayrollMinutes(data.differenceMinutes)}</dd></div>
        <div><dt>{t('payrollReview.net', 'Verifizierter Nettolohn')}</dt><dd>{t('payrollReview.notVerified', 'Noch nicht verfügbar')}</dd></div>
      </>}
      {recordedHourlyPayout && data.recordedPayout && <>
        <div><dt>{t('payslips.recordedPayoutAmount', 'Erfasste Auszahlung')}</dt><dd>{formatCurrency(data.recordedPayout.amount, data.recordedPayout.currency)}</dd></div>
        <div><dt>{t('payslips.payoutDate', 'Auszahlungsdatum')}</dt><dd>{formatDate(data.recordedPayout.payoutDate)}</dd></div>
      </>}
    </dl>
    {!recordedHourlyPayout && <p className="payroll-review-note">{t('payrollReview.netHint', 'Zeitprüfung und vollständige Stammdaten ersetzen keine validierte Steuer- und Beitragsberechnung. Ein pauschaler Netto-Schätzwert wird deshalb nicht angezeigt.')}</p>}
    <ul className="payroll-review-issues">
      {data.issues.map((issue, index) => <li key={`${issue.code}:${issue.date}:${issue.payslipId}:${index}`} className={issue.severity === 'BLOCKER' ? 'review-blocker' : 'review-warning'}>
        <strong>{issue.severity === 'BLOCKER' ? t('payrollReview.resolve', 'Zu klären') : t('payrollReview.check', 'Prüfhinweis')}: </strong>
        {issue.date && <time dateTime={issue.date}>{issue.date} · </time>}{issue.message}
        {issue.payslipId && <span> ({t('payrollReview.payslip', 'Abrechnung')} #{issue.payslipId})</span>}
      </li>)}
    </ul>
    {(!recordedHourlyPayout || data.days.length > 0) && <details>
      <summary>{t('payrollReview.explain', 'Tageswerte nachvollziehen')}</summary>
      <div className="payroll-review-table"><table><thead><tr>
        <th>{t('date', 'Datum')}</th><th>{t('payrollReview.worked', 'Erfasste Arbeitszeit')}</th><th>{t('payrollReview.expected', 'Sollzeit laut Zeitübersicht')}</th><th>{t('payrollReview.difference', 'Differenz im Zeitraum')}</th>
      </tr></thead><tbody>{data.days.map(day => <tr key={day.date}>
        <td>{day.date}</td><td>{formatPayrollMinutes(day.workedMinutes)}</td><td>{formatPayrollMinutes(day.expectedMinutes)}</td><td>{formatPayrollMinutes(day.differenceMinutes)}</td>
      </tr>)}</tbody></table></div>
    </details>}
  </section>;
}
