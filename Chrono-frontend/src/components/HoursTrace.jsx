import { useEffect, useId, useState } from 'react';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { useTranslation } from '../context/LanguageContext';
import { useRefreshOnMutation } from '../hooks/useRefreshOnMutation';
import { hasFeatureAccess, hasPageAccess } from '../utils/pageAccess';
import WorkspaceLink from './workspace/WorkspaceLink';
import './HoursTrace.css';

const REFRESH_SCOPES = ['requests', 'time', 'payroll'];

export function useHoursTrace(path) {
    const [lastPath, setLastPath] = useState(path);
    const [version, setVersion] = useState(0);
    const [result, setResult] = useState(null);
    const reload = () => setVersion(value => value + 1);
    if (lastPath !== path) {
        setLastPath(path);
        setResult(null);
    }

    useRefreshOnMutation(REFRESH_SCOPES, reload, { enabled: Boolean(path) });

    useEffect(() => {
        if (!path) return undefined;
        const controller = new AbortController();
        api.get(path, { signal: controller.signal }).then(({ data }) => {
            if (!controller.signal.aborted) setResult({ path, version, data });
        }).catch(() => {
            if (!controller.signal.aborted) setResult({ path, version, error: true });
        });
        return () => controller.abort();
    }, [path, version]);

    const current = result?.path === path && result.version === version ? result : null;
    return { data: current?.data, error: current?.error ?? false, loading: Boolean(path && !current), reload };
}

function TraceLoading({ query, t }) {
    if (query.loading) return <p role="status">{t('hoursTrace.loading', 'Nachweis wird geladen …')}</p>;
    if (query.error) return <div className="hours-trace-load-error" role="alert">
        <p>{t('hoursTrace.loadFailed', 'Der Nachweis konnte nicht geladen werden.')}</p>
        <button type="button" className="hours-trace-button" onClick={query.reload}>{t('retry', 'Erneut versuchen')}</button>
    </div>;
    return null;
}

function traceMinutes(value, signed = false) {
    if (!Number.isFinite(value)) return '–';
    const minutes = Math.abs(value);
    const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
    return `${sign}${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

export function formatTraceDate(value, language) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return '–';
    const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
    if (!Number.isFinite(date.getTime())) return '–';
    return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-CH', { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
}

export function TimeCorrectionImpact({ query, t, showPunches = false }) {
    const impact = query.data;
    const minutes = [
        ['workedMinutes', 'worked', 'Arbeitszeit'],
        ['breakMinutes', 'break', 'Pause'],
        ['expectedMinutes', 'expected', 'Sollzeit'],
        ['balanceMinutes', 'balance', 'Zeitkonto'],
    ];
    const hasComparison = impact && minutes.some(([key]) => [impact.before?.[key], impact.after?.[key], impact[`${key}Delta`]].some(Number.isFinite));
    const pending = impact?.status === 'PENDING';

    return <section className="hours-trace-block">
        <h4>{t('hoursTrace.impact', 'Auswirkung auf die Zeit')}</h4>
        <TraceLoading query={query} t={t} />
        {impact?.reason === 'PROPOSED_STAMPS_INVALID' && <p>{t('hoursTrace.invalidPunches', 'Die beantragten Stempel ergeben keinen vollständigen Arbeitstag.')}</p>}
        {impact?.reason === 'BASELINE_INCOMPLETE' && <p>{t('hoursTrace.incompleteBaseline', 'Für den bisherigen Tag fehlen vollständige Stempel.')}</p>}
        {!query.loading && !query.error && (hasComparison ? <div className="hours-trace-table-wrap">
            <table className="hours-trace-table" aria-label={t('hoursTrace.comparison', 'Zeitvergleich in Stunden und Minuten')}>
                <thead><tr><td /><th scope="col">{t('hoursTrace.before', 'Vorher')}</th><th scope="col">{pending ? t('hoursTrace.proposed', 'Vorschau') : t('hoursTrace.after', 'Nachher')}</th><th scope="col">{t('hoursTrace.change', 'Differenz')}</th></tr></thead>
                <tbody>{minutes.map(([key, label, fallback]) => <tr key={key}>
                    <th scope="row">{t(`hoursTrace.${label}`, fallback)}</th>
                    <td>{traceMinutes(impact.before?.[key])}</td>
                    <td>{traceMinutes(impact.after?.[key])}</td>
                    <td>{traceMinutes(impact[`${key}Delta`], true)}</td>
                </tr>)}</tbody>
            </table>
        </div> : <p>{impact?.status === 'DENIED'
            ? t('hoursTrace.deniedImpact', 'Der Antrag wurde abgelehnt. Die beantragte Änderung wurde nicht übernommen.')
            : t('hoursTrace.unknownImpact', 'Für diesen Antrag ist kein vollständiger Zeitvergleich belegt.')}</p>)}
        {hasComparison && pending && !Number.isFinite(impact.balanceMinutesDelta) && <p>{t('hoursTrace.balanceAfterApproval', 'Die Änderung am Zeitkonto steht nach der Genehmigung fest.')}</p>}
        {showPunches && (impact?.before?.punches?.length > 0 || impact?.after?.punches?.length > 0) && <details className="hours-trace-punches">
            <summary>{t('hoursTrace.punches', 'Stempel aus der Berechnung')}</summary>
            <dl>{[['before', 'Vorher'], ['after', 'Nachher']].map(([field, fallback]) => <div key={field}>
                <dt>{field === 'after' && pending ? t('hoursTrace.proposed', 'Vorschau') : t(`hoursTrace.${field}`, fallback)}</dt>
                <dd>{(impact[field]?.punches ?? []).map(punch => typeof punch.timestamp === 'string'
                    ? `${punch.timestamp.slice(11, 16)} ${t(`punchTypes.${punch.type}`, punch.type)}` : '').filter(Boolean).join(' · ') || '–'}</dd>
            </div>)}</dl>
        </details>}
    </section>;
}

const payrollStatuses = {
    IN_PAYSLIP: ['inPayslip', 'Auf der freigegebenen Lohnabrechnung berücksichtigt'],
    WAITING_PAYROLL: ['waitingPayroll', 'Offen für die Lohnabrechnung'],
    CORRECTION_REQUIRED: ['correctionRequired', 'Lohnkorrektur erforderlich'],
    TIME_ACCOUNT: ['timeAccount', 'Im Zeitkonto berücksichtigt'],
    NO_PAYROLL_CHANGE: ['noPayrollChange', 'Keine Änderung am Lohn'],
    SUPERSEDED: ['superseded', 'Durch eine spätere Korrektur ersetzt'],
    EXPORTED: ['exported', 'Für die externe Lohnabrechnung exportiert'],
    EXTERNAL_CONFIRMED: ['externalConfirmed', 'In der externen Lohnabrechnung bestätigt'],
    PROCESSING_OVERLAP: ['processingOverlap', 'Interne Abrechnung und externer Export vorhanden. Bitte Doppelverrechnung prüfen.'],
    UNKNOWN: ['unknownPayroll', 'Lohnwirkung nicht belegt'],
};
const unknownPayrollReasons = {
    DOCUMENT_UNAVAILABLE: ['documentUnavailable', 'Die zugehörige Lohnabrechnung ist nicht verfügbar.'],
    DOCUMENT_LINK_UNAVAILABLE: ['documentLinkUnavailable', 'Die Korrektur lässt sich keiner Position im Lohnbeleg eindeutig zuordnen.'],
    TIME_IMPACT_UNAVAILABLE: ['timeImpactUnavailable', 'Die Änderung der Arbeitszeit ist nicht vollständig belegt.'],
    REPEATED_CORRECTION: ['repeatedCorrection', 'Für diesen Tag gibt es mehrere Korrekturen. Der Lohnbezug muss geprüft werden.'],
    LIVE_PUNCHES_CHANGED: ['livePunchesChanged', 'Stempelungen wurden seit der Freigabe erneut geändert.'],
};

function formatGross({ amount, currency } = {}, language) {
    return Number.isFinite(amount) && /^[A-Z]{3}$/.test(currency ?? '')
        ? new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-CH', { style: 'currency', currency, signDisplay: 'exceptZero' }).format(amount)
        : null;
}

export function PayrollImpactEstimate({ query, revision, t }) {
    const { language } = useTranslation();
    if (query.data?.revision !== revision || !revision) return null;
    const gross = formatGross(query.data, language);
    if (!gross) return null;
    return <p className="hours-trace-estimate"><strong>{t('hoursTrace.estimatedGross', 'Voraussichtliche Grundlohndifferenz (brutto)')}</strong> {gross}</p>;
}

export function PayrollCaseStatus({ payrollCase, t, language }) {
    const [key, fallback] = payrollStatuses[payrollCase?.status] ?? payrollStatuses.UNKNOWN;
    const confirmed = payrollCase?.status === 'IN_PAYSLIP' || payrollCase?.status === 'EXTERNAL_CONFIRMED';
    const gross = confirmed || ['WAITING_PAYROLL', 'CORRECTION_REQUIRED', 'EXPORTED'].includes(payrollCase?.status)
        ? formatGross(payrollCase, language) : null;
    const reason = unknownPayrollReasons[payrollCase?.reason];
    return <>
        <strong>{t(`hoursTrace.${key}`, fallback)}</strong>
        {reason && <span className="hours-trace-pay-amount">{t(`hoursTrace.${reason[0]}`, reason[1])}</span>}
        {gross && <span className="hours-trace-pay-amount">{confirmed ? t('hoursTrace.grossChange', 'Grundlohndifferenz (brutto)')
            : t('hoursTrace.estimatedGross', 'Voraussichtliche Grundlohndifferenz (brutto)')} {gross}</span>}
        {['IN_PAYSLIP', 'EXTERNAL_CONFIRMED'].includes(payrollCase?.status) && payrollCase.settlementDate && <span className="hours-trace-pay-amount">
            {payrollCase.status === 'IN_PAYSLIP' ? t('hoursTrace.plannedSettlement', 'Geplantes Verrechnungsdatum')
                : t('hoursTrace.settlementDate', 'Datum der externen Abrechnung')} {formatTraceDate(payrollCase.settlementDate, language)}
        </span>}
        {['EXTERNAL_CONFIRMED', 'PROCESSING_OVERLAP'].includes(payrollCase?.status) && payrollCase.reference && <span className="hours-trace-pay-amount">
            {t('hoursTrace.externalReference', 'Externe Abrechnungsreferenz')} {payrollCase.reference}
        </span>}
    </>;
}

function PayrollGroupAmount({ item, t, language }) {
    if (!item || !Number.isInteger(item.groupSize) || item.groupSize < 2) return null;
    const gross = formatGross({ amount: item.groupAmount, currency: item.currency }, language);
    return gross && <p><strong>{t('hoursTrace.groupGross', 'Grundlohn-Gesamtdifferenz ({{count}} Korrekturen)', { count: item.groupSize })}</strong> {gross}</p>;
}

export function EmployeeHoursTrace({ requestId, includePayroll = true }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    if (!requestId) return null;

    return <details className="hours-trace" onToggle={event => setOpen(event.currentTarget.open)}>
        <summary>{includePayroll ? t('hoursTrace.title', 'Was ist aus meinen Stunden geworden?')
            : t('hoursTrace.openTimeTrace', 'Zeitkorrektur nachvollziehen')}</summary>
        {open && <EmployeeHoursTraceDetails key={requestId} requestId={requestId} includePayroll={includePayroll} />}
    </details>;
}

function EmployeeHoursTraceDetails({ requestId, includePayroll }) {
    const { currentUser } = useAuth() ?? {};
    const { t, language } = useTranslation();
    const impact = useHoursTrace(`/api/correction/${requestId}/impact`);
    const payrollAccess = includePayroll && hasFeatureAccess(currentUser, 'payroll') && hasPageAccess(currentUser, 'payslips');
    const approved = impact.data?.status === 'APPROVED' || impact.data?.status === 'APPROVED_NO_TRACE';
    const payroll = useHoursTrace(approved && payrollAccess ? `/api/payroll/time-corrections/${requestId}` : null);
    const revision = impact.data?.status === 'PENDING' ? impact.data.revision : null;
    const estimate = useHoursTrace(revision && payrollAccess ? `/api/payroll/time-corrections/${requestId}/estimate` : null);

    return <div className="hours-trace-content">
        <TimeCorrectionImpact query={impact} t={t} showPunches />
        {payrollAccess && <PayrollImpactEstimate query={estimate} revision={revision} t={t} />}
        {payrollAccess && approved && <section className="hours-trace-block">
            <h4>{t('hoursTrace.payroll', 'Lohnabrechnung')}</h4>
            <TraceLoading query={payroll} t={t} />
            {!payroll.loading && !payroll.error && <>
                <PayrollCaseStatus payrollCase={payroll.data} t={t} language={language} />
                <PayrollGroupAmount item={payroll.data} t={t} language={language} />
                {['IN_PAYSLIP', 'PROCESSING_OVERLAP'].includes(payroll.data?.status) && Number.isInteger(payroll.data.payslipId) && <div>
                    <WorkspaceLink to={`/payslips?payslipId=${payroll.data.payslipId}`}>{t('hoursTrace.openPayslip', 'Lohnabrechnung öffnen')}</WorkspaceLink>
                </div>}
            </>}
        </section>}
    </div>;
}

function PayrollCasesList({ cases, t, language, showPerson = false, renderActions }) {
    return <ul className="hours-trace-cases">{cases.map(item => <li key={item.traceId ?? item.requestId}>
        <div>
            {showPerson && item.employeeName && <strong>{item.employeeName}</strong>}
            <time dateTime={item.workDate}>{formatTraceDate(item.workDate, language)}</time>
            {Number.isFinite(item.workedMinutesDelta) && <span>{t('hoursTrace.worked', 'Arbeitszeit')} {traceMinutes(item.workedMinutesDelta, true)}</span>}
        </div>
        <div><PayrollCaseStatus payrollCase={item} t={t} language={language} /></div>
        {renderActions?.(item)}
    </li>)}</ul>;
}

export function PayslipHoursComposition({ payslipId }) {
    const { t, language } = useTranslation();
    const query = useHoursTrace(`/api/payroll/time-corrections/for-payslip/${payslipId}`);
    const cases = Array.isArray(query.data) ? query.data : [];
    return <section className="hours-trace-block">
        <TraceLoading query={query} t={t} />
        {!query.loading && !query.error && (cases.length
            ? <><PayrollGroupAmount item={cases.find(item => Number.isFinite(item.groupAmount))} t={t} language={language} />
                <PayrollCasesList cases={cases} t={t} language={language}
                    renderActions={item => <EmployeeHoursTrace requestId={item.requestId} includePayroll={false} />} /></>
            : <p>{t('hoursTrace.noPayslipCases', 'Auf diesem Beleg sind keine Zeitkorrekturen verknüpft.')}</p>)}
    </section>;
}

export function PayrollHoursCases({ canManage, canOpenRequest, onOpenPayslip, canOpenPayslip }) {
    const { t, language } = useTranslation();
    const [open, setOpen] = useState(false);
    const [selectedIds, setSelectedIds] = useState([]);
    const [confirmId, setConfirmId] = useState(null);
    const [reference, setReference] = useState('');
    const [settlementDate, setSettlementDate] = useState('');
    const [saving, setSaving] = useState(false);
    const [actionError, setActionError] = useState('');
    const [feedback, setFeedback] = useState('');
    const titleId = useId();
    const query = useHoursTrace(open ? '/api/payroll/time-corrections/open' : null);
    const cases = Array.isArray(query.data) ? query.data : [];
    const exportableIds = canManage ? cases.filter(item => ['WAITING_PAYROLL', 'CORRECTION_REQUIRED', 'EXPORTED'].includes(item.status) && item.traceId
        && Number.isFinite(item.workedMinutesDelta) && item.workedMinutesDelta !== 0).map(item => item.traceId) : [];
    const selectedExportIds = selectedIds.filter(id => exportableIds.includes(id));

    const runAction = async (action, success) => {
        setActionError('');
        setFeedback('');
        setSaving(true);
        try {
            await action();
            setFeedback(success);
            query.reload();
        } catch (error) {
            setActionError(error?.response?.data?.message || t('hoursTrace.actionFailed', 'Die Aktion konnte nicht abgeschlossen werden. Lade die Fälle erneut und versuche es nochmals.'));
        } finally {
            setSaving(false);
        }
    };

    const exportSelected = () => runAction(async () => {
        const { data } = await api.post('/api/payroll/time-corrections/exports', { traceIds: selectedExportIds }, { responseType: 'blob' });
        const url = window.URL.createObjectURL(new Blob([data], { type: 'text/csv;charset=UTF-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'chrono-zeitkorrekturen.csv';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => window.URL.revokeObjectURL(url), 1000);
        setSelectedIds([]);
    }, t('hoursTrace.exportReady', 'Der Export wurde erstellt.'));

    const confirmExternal = event => {
        event.preventDefault();
        if (!reference.trim() || !settlementDate) return;
        return runAction(async () => {
            await api.post(`/api/payroll/time-corrections/${encodeURIComponent(confirmId)}/external-confirmation`, {
                reference: reference.trim(), settlementDate,
            });
            setConfirmId(null);
        }, t('hoursTrace.confirmationSaved', 'Die externe Abrechnung wurde bestätigt.'));
    };
    return <section className="hours-trace-payroll" aria-labelledby={titleId}>
        <details className="hours-trace" onToggle={event => setOpen(event.currentTarget.open)}>
            <summary id={titleId}>{t('hoursTrace.openCases', 'Offene Zeitkorrekturen für den Lohn')}</summary>
            {open && <div className="hours-trace-content">
                <TraceLoading query={query} t={t} />
                {actionError && <p role="alert">{actionError} <button type="button" className="hours-trace-button" onClick={query.reload}>{t('retry', 'Erneut versuchen')}</button></p>}
                {feedback && <p role="status">{feedback}</p>}
                {!query.loading && !query.error && (cases.length
                    ? <>
                        {exportableIds.length > 0 && <div><button type="button" className="hours-trace-button" disabled={saving || !selectedExportIds.length} onClick={exportSelected}>
                            {t('hoursTrace.exportSelected', 'Ausgewählte Fälle als CSV exportieren')}
                        </button></div>}
                        <PayrollCasesList cases={cases} t={t} language={language} showPerson renderActions={item => <div className="hours-trace-links">
                            {canOpenRequest && Number.isInteger(item.requestId) && <WorkspaceLink to={`/admin/dashboard-neu?tab=requests&requestType=correction&requestId=${item.requestId}`}>
                                {t('hoursTrace.openRequest', 'Zeitkorrektur öffnen')}
                            </WorkspaceLink>}
                            {canOpenPayslip?.(item.payslipId) && <button type="button" className="hours-trace-button" onClick={() => onOpenPayslip(item.payslipId)}>
                                {t('hoursTrace.openPayslip', 'Lohnabrechnung öffnen')}
                            </button>}
                            {exportableIds.includes(item.traceId) && <label>
                                <input type="checkbox" disabled={saving} checked={selectedIds.includes(item.traceId)}
                                    aria-label={t('hoursTrace.selectExport', '{{name}} am {{date}} für Export auswählen', { name: item.employeeName, date: formatTraceDate(item.workDate, language) })}
                                    onChange={event => { const selected = event.target.checked; setSelectedIds(ids => selected ? [...ids, item.traceId] : ids.filter(id => id !== item.traceId)); }} />
                                {t('hoursTrace.selectForExport', 'Für Export auswählen')}
                            </label>}
                            {canManage && item.status === 'EXPORTED' && item.traceId && (confirmId === item.traceId ? <form className="hours-trace-confirm" onSubmit={confirmExternal}>
                                <label>{t('hoursTrace.externalReference', 'Externe Abrechnungsreferenz')}<input value={reference} onChange={event => setReference(event.target.value)} maxLength={128} required disabled={saving} /></label>
                                <label>{t('hoursTrace.settlementDate', 'Datum der externen Abrechnung')}<input type="date" min={item.workDate} value={settlementDate} onChange={event => setSettlementDate(event.target.value)} required disabled={saving} /></label>
                                <button type="submit" className="hours-trace-button" disabled={saving}>{t('hoursTrace.confirmExternal', 'Externe Abrechnung bestätigen')}</button>
                                <button type="button" className="hours-trace-button" disabled={saving} onClick={() => setConfirmId(null)}>{t('cancel', 'Abbrechen')}</button>
                            </form> : <button type="button" className="hours-trace-button" disabled={saving} onClick={() => {
                                setConfirmId(item.traceId); setReference(''); setSettlementDate('');
                            }}>{t('hoursTrace.confirmExternal', 'Externe Abrechnung bestätigen')}</button>)}
                        </div>} />
                    </>
                    : <p>{t('hoursTrace.noOpenCases', 'Keine Zeitkorrekturen für den Lohn offen.')}</p>)}
            </div>}
        </details>
    </section>;
}
