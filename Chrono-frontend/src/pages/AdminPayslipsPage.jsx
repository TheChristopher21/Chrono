import { useContext, useEffect, useMemo, useState } from 'react';
import Navbar from '../components/Navbar';
import api from '../utils/api';
import '../styles/AdminPayslipsPageScoped.css';
import { useTranslation, LanguageContext } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import ScheduleAllModal from '../components/ScheduleAllModal';
import { PayrollHoursCases } from '../components/HoursTrace';
import PayrollReview from '../components/PayrollReview';
import PayrollCorrectionForm from '../components/PayrollCorrectionForm';
import { useRefreshOnMutation } from '../hooks/useRefreshOnMutation.js';
import { useAdminWorkspaceShell } from './AdminDashboard/AdminWorkspaceShellContext.jsx';
import { ACCESS_MANAGE, hasPageAccess } from '../utils/pageAccess';
import {
  canEditPayslipPayout, formatPayrollMinutes, getPayslipPayoutDate, getPayslipPeriod,
  hasRecordedPayout, isPayrollRequestValid, parseRecordedPayoutAmount, payrollReviewKey,
} from '../utils/payrollPeriods';

const emptyForm = {
  userId: '',
  start: '',
  end: '',
  payoutDate: '',
  recordedPayoutAmount: '',
  payoutOvertime: false,
  overtimeHours: ''
};

const hasPayrollWarning = (slip) => !slip?.hoursOnly && !slip?.correctionOfId
  && (Number(slip?.grossSalary) < 0 || Number(slip?.netSalary) < 0);

const parseHoursMinutes = (value) => {
  const match = String(value ?? '').trim().match(/^(\d+)(?:[.:]([0-5]?\d))?$/);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  const totalMinutes = hours * 60 + minutes;
  return totalMinutes > 0 ? totalMinutes / 60 : null;
};

const formatHoursMinutes = (decimalHours) => {
  const totalMinutes = Math.round(Number(decimalHours) * 60);
  if (!Number.isFinite(totalMinutes) || totalMinutes === 0) return '-';
  const absoluteMinutes = Math.abs(totalMinutes);
  return `${totalMinutes < 0 ? '-' : ''}${Math.floor(absoluteMinutes / 60)}:${String(absoluteMinutes % 60).padStart(2, '0')}`;
};

const formatMinutes = (minutes) => {
  if (!Number.isFinite(minutes)) return '–';
  const absoluteMinutes = Math.abs(Math.round(minutes));
  return `${minutes < 0 ? '-' : ''}${Math.floor(absoluteMinutes / 60)}:${String(absoluteMinutes % 60).padStart(2, '0')}`;
};

const toComparableDate = (value) => {
  if (!value) return '';
  return String(value).slice(0, 10);
};

const formatSlipPeriod = (slip, formatDate) => {
  const { start, end } = getPayslipPeriod(slip);
  return `${formatDate(start)} - ${formatDate(end)}`;
};

const getEmployeeName = (slip) => {
  const name = `${slip?.firstName ?? ''} ${slip?.lastName ?? ''}`.trim();
  return name || `User ${slip?.userId ?? '-'}`;
};

const getSlipStatus = (slip) => {
  if (slip?.lifecycleStatus) return slip.lifecycleStatus;
  if (slip?.approved) return 'approved';
  return hasPayrollWarning(slip) ? 'review' : 'open';
};

const getStatusMeta = (status, t = (key, fallback) => fallback ?? key) => {
  const map = {
    open: { label: t('adminPayslips.status.open', 'Offen'), tone: 'open' },
    review: { label: t('adminPayslips.status.review', 'In Pruefung'), tone: 'review' },
    approved: { label: t('adminPayslips.status.approved', 'Freigegeben'), tone: 'approved' },
    paid: { label: t('adminPayslips.status.paid', 'Ausbezahlt'), tone: 'paid' },
    archive: { label: t('adminPayslips.status.archive', 'Archiviert'), tone: 'archive' }
  };
  return map[status] ?? map.open;
};

const AdminPayslipsPage = () => {
  const inWorkspace = useAdminWorkspaceShell();
  const [payslips, setPayslips] = useState([]);
  const [approvedSlips, setApprovedSlips] = useState([]);
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [filter, setFilter] = useState({ name: '', start: '', end: '', payoutDate: '' });
  const [logoFile, setLogoFile] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [activeTab, setActiveTab] = useState('all');
  const [detailSlip, setDetailSlip] = useState(null);
  const [correctionOriginal, setCorrectionOriginal] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [wizardPreview, setWizardPreview] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menuOpenId, setMenuOpenId] = useState(null);
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [actionError, setActionError] = useState('');
  const { t } = useTranslation();
  const { currentUser } = useAuth() ?? {};
  const { language } = useContext(LanguageContext);
  const [printLang, setPrintLang] = useState('de');
  const [scheduleVisible, setScheduleVisible] = useState(false);
  const hourlyEmployee = users.some(user => String(user.id) === form.userId && user.isHourly === true);
  const crossesMonth = Boolean(form.start && form.end && form.start <= form.end
    && form.start.slice(0, 7) !== form.end.slice(0, 7));
  const recordedHourlyPayout = hourlyEmployee && form.payoutOvertime;
  const rollingHourly = hourlyEmployee && !recordedHourlyPayout && crossesMonth;

  const locale = language === 'en' ? 'en-US' : 'de-CH';
  const processSteps = [
    t('adminPayslips.process.prepare', 'Vorbereiten'),
    t('adminPayslips.process.review', 'Pruefen'),
    t('adminPayslips.process.approve', 'Freigeben'),
    t('adminPayslips.process.pay', 'Auszahlen'),
    t('adminPayslips.process.archive', 'Archiv'),
  ];

  const fetchPending = () => api.get('/api/payslips/admin/pending').then(res => {
    setPayslips(Array.isArray(res.data) ? res.data : []);
  });

  const fetchApproved = () => api.get('/api/payslips/admin/approved').then(res => {
    setApprovedSlips(Array.isArray(res.data) ? res.data : []);
  });

  const refreshPayslips = () => {
    setLoading(true);
    return Promise.all([fetchPending(), fetchApproved()])
      .finally(() => setLoading(false));
  };

  useRefreshOnMutation(['payroll', 'people'], refreshPayslips, {
    refreshOnLocalMutation: false,
    refreshOnFocus: true,
    focusThrottleMs: 30_000,
  });

  const approve = (id, comment) => {
    setActionError('');
    const slip = payslips.find(item => item.id === id);
    const request = slip?.correctionBatch
      ? api.post('/api/payslips/approve-batch', { ids: payslips.filter(item => item.correctionBatch === slip.correctionBatch).map(item => item.id), comment })
      : api.post(`/api/payslips/approve/${id}`, null, { params: { comment } });
    return request.then(() => {
      refreshPayslips();
      return true;
    }).catch(error => {
      setActionError(error?.response?.data?.message || t('payrollReview.approvalFailed', 'Die Abrechnung konnte nicht freigegeben werden.'));
      return false;
    });
  };

  const deletePayslip = (id) => {
    const slip = payslips.find(item => item.id === id);
    if (!window.confirm(slip?.correctionBatch ? 'Den gesamten unfreigegebenen Korrekturlauf verwerfen? Originalbelege bleiben erhalten.' : t('payslips.deleteConfirm', 'Abrechnung wirklich loeschen?'))) return;

    setActionError('');
    return api.delete(`/api/payslips/${id}${slip?.correctionBatch ? '/corrections' : ''}`)
      .then(() => refreshPayslips())
      .catch((error) => {
        const message = error?.response?.status === 409
          ? t(
              'payslips.approvedImmutable',
              'Freigegebene Abrechnungen bleiben erhalten. Korrekturen benötigen einen separaten Korrekturbeleg.'
            )
          : error?.response?.data?.message || t(
              'payslips.deleteError',
              'Die Abrechnung konnte nicht geloescht werden.'
            );
        setActionError(message);
      });
  };

  const editPayoutDate = (id, current) => {
    const val = prompt(t('payslips.enterPayoutDate', 'Auszahlungsdatum eingeben'), current || '');
    if (val) {
      api.post(`/api/payslips/set-payout/${id}`, null, { params: { payoutDate: val } })
        .then(() => refreshPayslips())
        .catch(error => setActionError(error?.response?.data?.message || 'Das Auszahlungsdatum konnte nicht geändert werden.'));
    }
  };

  const approveAll = () => {
    const comment = prompt(t('payslips.approveAll', 'Alle freigeben'));
    if (comment !== null) {
      api.post('/api/payslips/approve-all', null, { params: { comment } }).then(() => {
        setSelectedIds([]);
        refreshPayslips();
      }).catch(error => {
        setActionError(error?.response?.data?.message || t('payrollReview.approvalFailed', 'Die Abrechnung konnte nicht freigegeben werden.'));
        refreshPayslips();
      });
    }
  };

  const scheduleAll = () => {
    setScheduleVisible(true);
  };

  const confirmScheduleAll = (day) => {
    api.post('/api/payslips/schedule-all', null, { params: { day } }).then(() => refreshPayslips());
    setScheduleVisible(false);
  };

  const exportCsv = () => {
    api.get('/api/payslips/admin/export', { responseType: 'blob', params: { lang: printLang } }).then(res => {
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'payslips.csv');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    });
  };

  const printPdf = (id) => {
    api.get(`/api/payslips/admin/pdf/${id}`, { responseType: 'blob', params: { lang: printLang } })
      .then(res => {
        const url = window.URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
        const win = window.open(url);
        setTimeout(() => {
          win?.print();
        }, 500);
      })
      .catch(() => alert(t('payslips.printError', 'PDF konnte nicht geoeffnet werden.')));
  };

  const createPayslip = () => {
    if (!isPayrollRequestValid(form, { rollingHourly, recordedHourlyPayout })) return;
    const payoutOvertime = !hourlyEmployee && form.payoutOvertime;
    const overtimeHours = payoutOvertime ? parseHoursMinutes(form.overtimeHours) : null;
    if (payoutOvertime && overtimeHours === null) {
      setActionError(t(
        'payslips.invalidOvertimeTime',
        'Bitte die Überstunden als Stunden:Minuten eingeben, zum Beispiel 16:41.'
      ));
      return;
    }
    setActionError('');
    api.post('/api/payslips/generate', null, {
      params: {
        userId: form.userId,
        start: form.start,
        end: form.end,
        payoutDate: form.payoutDate,
        ...(recordedHourlyPayout
          ? { payoutOvertime: true, recordedPayoutAmount: parseRecordedPayoutAmount(form.recordedPayoutAmount) }
          : { payoutOvertime, overtimeHours, ...(rollingHourly && { rollingHourly }) })
      }
    })
      .then(() => {
        setForm(emptyForm);
        setWizardPreview(false);
        setCreateOpen(false);
        refreshPayslips();
      })
      .catch((error) => {
        setActionError(
          error?.response?.data?.message
          || t('payslips.generateError', 'Die Abrechnung konnte nicht erstellt werden.')
        );
      });
  };

  useEffect(() => {
    refreshPayslips();
    api.get('/api/admin/users').then(res => setUsers(Array.isArray(res.data) ? res.data : []));
  }, []);

  const backup = () => {
    api.get('/api/payslips/admin/backup');
  };

  const formatBilledOvertime = (slip) => {
    if (!slip?.payoutOvertime || !slip?.overtimeHours || slip.overtimeHours <= 0) {
      return '-';
    }
    return `${formatHoursMinutes(slip.overtimeHours)} ${t('payslips.hoursMinutesUnit', 'Std:Min.')}`;
  };

  const uploadLogo = () => {
    if (!logoFile) return;
    const formData = new FormData();
    formData.append('file', logoFile);
    api.put('/api/admin/company/logo', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    }).then(() => {
      alert(t('payslips.logoSaved', 'Logo gespeichert'));
      setLogoFile(null);
      setSettingsOpen(false);
    }).catch(() => {
      alert(t('payslips.logoSaveError', 'Fehler beim Speichern'));
    });
  };

  const formatCurrency = (value, currency = 'CHF') => {
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) return '-';

    try {
      return new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      }).format(numericValue);
    } catch {
      return `${numericValue.toFixed(2)} ${currency}`;
    }
  };

  const formatDate = (value) => {
    if (!value) return '-';
    const isoDate = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    const date = isoDate
      ? new Date(Number(isoDate[1]), Number(isoDate[2]) - 1, Number(isoDate[3]))
      : new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    }).format(date);
  };

  const allPayslips = useMemo(() => {
    const pending = payslips.map(slip => ({
      ...slip,
      lifecycleStatus: hasPayrollWarning(slip) ? 'review' : 'open',
      approved: false
    }));
    const approved = approvedSlips.map(slip => ({
      ...slip,
      lifecycleStatus: 'approved',
      approved: true
    }));

    return [...pending, ...approved].sort((a, b) => {
      const aDate = toComparableDate(a.payoutDate || a.periodEnd || a.periodStart);
      const bDate = toComparableDate(b.payoutDate || b.periodEnd || b.periodStart);
      return bDate.localeCompare(aDate);
    });
  }, [approvedSlips, payslips]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const filteredPayslips = useMemo(() => {
    const query = filter.name.trim().toLowerCase();

    return allPayslips.filter((slip) => {
      const status = getSlipStatus(slip);
      const name = getEmployeeName(slip).toLowerCase();
      const { start, end } = getPayslipPeriod(slip);
      const periodStart = toComparableDate(start);
      const periodEnd = toComparableDate(end);
      const payoutDate = toComparableDate(getPayslipPayoutDate(slip));
      const matchesTab = activeTab === 'all' || status === activeTab;
      const matchesName = !query || name.includes(query);
      const matchesStart = !filter.start || periodStart >= filter.start;
      const matchesEnd = !filter.end || periodEnd <= filter.end;
      const matchesPayout = !filter.payoutDate || payoutDate === filter.payoutDate;

      return matchesTab && matchesName && matchesStart && matchesEnd && matchesPayout;
    });
  }, [activeTab, allPayslips, filter]);

  const totalPages = Math.max(1, Math.ceil(filteredPayslips.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const visiblePayslips = filteredPayslips.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => {
    setPage(1);
  }, [activeTab, filter.name, filter.start, filter.end, filter.payoutDate, pageSize]);

  const counts = useMemo(() => ({
    all: allPayslips.length,
    open: allPayslips.filter(slip => getSlipStatus(slip) === 'open').length,
    review: allPayslips.filter(slip => getSlipStatus(slip) === 'review').length,
    approved: allPayslips.filter(slip => getSlipStatus(slip) === 'approved').length,
    paid: 0,
    archive: 0
  }), [allPayslips]);

  const totals = useMemo(() => {
    const financialSlips = allPayslips.filter(slip => !slip.hoursOnly);
    const byCurrency = new Map();
    financialSlips.forEach(slip => {
      const currency = slip.currency || 'Unbekannt';
      const amounts = byCurrency.get(currency) || { currency, payoutTotal: 0, employerTotal: 0 };
      amounts.payoutTotal += Number(slip.netSalary) || 0;
      amounts.employerTotal += Number(slip.employerContributions) || 0;
      byCurrency.set(currency, amounts);
    });
    const firstPayout = financialSlips.find(slip => slip.payoutDate)?.payoutDate;
    const uniqueUsers = new Set(allPayslips.map(slip => slip.userId).filter(Boolean)).size;

    return { currencies: [...byCurrency.values()], firstPayout, uniqueUsers };
  }, [allPayslips]);

  const tabs = [
    { id: 'all', label: t('all', 'Alle'), count: counts.all },
    { id: 'open', label: t('adminPayslips.status.open', 'Offen'), count: counts.open },
    { id: 'review', label: t('adminPayslips.status.review', 'In Pruefung'), count: counts.review },
    { id: 'approved', label: t('adminPayslips.status.approved', 'Freigegeben'), count: counts.approved },
    { id: 'paid', label: t('adminPayslips.status.paid', 'Ausbezahlt'), count: counts.paid },
    { id: 'archive', label: t('adminPayslips.tabs.archive', 'Archiv'), count: counts.archive }
  ];

  const selectedSlips = useMemo(
    () => allPayslips.filter(slip => selectedSet.has(slip.id)),
    [allPayslips, selectedSet]
  );

  const selectedPending = selectedSlips.filter(slip => getSlipStatus(slip) !== 'approved');
  const canEditSelectedPayouts = selectedSlips.length > 0 && selectedSlips.every(canEditPayslipPayout);

  const toggleSelected = (id) => {
    setSelectedIds(current => (
      current.includes(id)
        ? current.filter(selectedId => selectedId !== id)
        : [...current, id]
    ));
  };

  const toggleVisibleSelection = () => {
    const visibleIds = visiblePayslips.map(slip => slip.id);
    const allVisibleSelected = visibleIds.every(id => selectedSet.has(id));

    if (allVisibleSelected) {
      setSelectedIds(current => current.filter(id => !visibleIds.includes(id)));
    } else {
      setSelectedIds(current => Array.from(new Set([...current, ...visibleIds])));
    }
  };

  const bulkApprove = () => {
    if (!selectedPending.length) return;
    const comment = prompt(t('payslips.approveBulkComment', 'Kommentar fuer Freigabe (optional)'));
    if (comment === null) return;

    setActionError('');
    api.post('/api/payslips/approve-batch', { ids: selectedPending.map(slip => slip.id), comment }).then(() => {
      setSelectedIds([]);
      refreshPayslips();
    }).catch(error => {
      setActionError(error?.response?.data?.message || t('payrollReview.batchFailed', 'Die Auswahl konnte nicht freigegeben werden. Bitte die Abrechnungsprüfung öffnen.'));
      refreshPayslips();
    });
  };

  const bulkSetPayout = () => {
    if (!canEditSelectedPayouts) return;
    const payoutDate = prompt(t('payslips.enterPayoutDate', 'Auszahlungsdatum eingeben'), selectedSlips[0]?.payoutDate || '');
    if (!payoutDate) return;

    Promise.all(
      selectedSlips.map(slip => api.post(`/api/payslips/set-payout/${slip.id}`, null, { params: { payoutDate } }))
    ).then(() => {
      setSelectedIds([]);
      refreshPayslips();
    });
  };

  const bulkPrintPdf = () => {
    selectedSlips.forEach(slip => printPdf(slip.id));
  };

  const bulkDelete = () => {
    if (!selectedSlips.length) return;

    if (selectedSlips.some(slip => getSlipStatus(slip) === 'approved')) {
      setActionError(t(
          'payslips.approvedImmutable',
          'Freigegebene Abrechnungen bleiben erhalten. Korrekturen benötigen einen separaten Korrekturbeleg.'
      ));
      return;
    }

    const correctionBatches = new Set(selectedSlips.map(slip => slip.correctionBatch).filter(Boolean));
    const discardedSlips = payslips.filter(slip => selectedIds.includes(slip.id) || correctionBatches.has(slip.correctionBatch));
    if (!window.confirm((correctionBatches.size ? 'Zugehörige Korrekturläufe werden vollständig verworfen. Originalbelege bleiben erhalten. ' : '') + t(
      'adminPayslips.bulkDeleteConfirm',
      '{{count}} Abrechnung(en) wirklich loeschen?',
      { count: discardedSlips.length }
    ))) return;

    setActionError('');
    const seenBatches = new Set();
    const requests = selectedSlips.filter(slip => {
      if (!slip.correctionBatch) return true;
      if (seenBatches.has(slip.correctionBatch)) return false;
      seenBatches.add(slip.correctionBatch);
      return true;
    });
    Promise.all(requests.map(slip => api.delete(`/api/payslips/${slip.id}${slip.correctionBatch ? '/corrections' : ''}`)))
      .then(() => {
        setSelectedIds([]);
        refreshPayslips();
      })
      .catch((error) => {
        const message = error?.response?.status === 409
          ? t(
              'payslips.deleteApprovedError',
              'Freigegebene Abrechnungen bleiben erhalten. Korrekturen benötigen einen separaten Korrekturbeleg.'
            )
          : error?.response?.data?.message || t(
              'payslips.deleteError',
              'Die Abrechnungen konnten nicht geloescht werden.'
            );
        setActionError(message);
        refreshPayslips();
      });
  };

  return (
    <div className={`admin-payslips-page scoped-dashboard${inWorkspace ? ' payroll-workspace-view' : ''}`}>
      <Navbar />

      <header className="payroll-hero">
        <div className="payroll-title-block">
          {!inWorkspace && <p className="payroll-eyebrow">{t('adminPayslips.centerEyebrow', 'Payroll-Center')}</p>}
          <h1>{t('adminPayslips.centerTitle', 'Lohnabrechnung')}</h1>
          {!inWorkspace && <p>{t('adminPayslips.centerSubtitle', 'Lohnabrechnungen erstellen, prüfen, freigeben und archivieren.')}</p>}
          <div className="payroll-run-summary">
            <span>{t('adminPayslips.employeeCount', '{{count}} Mitarbeitende', { count: totals.uniqueUsers || allPayslips.length })}</span>
            {totals.firstPayout && <span>{t('adminPayslips.nextPayout', 'Auszahlung {{date}}', { date: formatDate(totals.firstPayout) })}</span>}
            {(loading || !inWorkspace) && <span role={inWorkspace ? 'status' : undefined}>{loading ? t('adminPayslips.refreshing', 'Aktualisiere...') : t('adminPayslips.ready', 'Bereit')}</span>}
          </div>
        </div>
        <div className="payroll-hero-actions">
          <button type="button" className="secondary-btn" onClick={() => setSettingsOpen(true)}>
            {t('adminPayslips.documentDesign', 'Dokumentdesign')}
          </button>
          <button type="button" className="primary-btn" aria-expanded={createOpen} aria-controls="create-payslip-section" onClick={() => { setActionError(''); setCreateOpen(true); }}>
            {t('adminPayslips.newPayrollRun', '+ Neue Abrechnung')}
          </button>
        </div>
      </header>

      {createOpen && (
        <CreatePayslipSection
          form={form}
          setForm={setForm}
          users={users}
          hourlyEmployee={hourlyEmployee}
          recordedHourlyPayout={recordedHourlyPayout}
          rollingHourly={rollingHourly}
          wizardPreview={wizardPreview}
          setWizardPreview={setWizardPreview}
          onCreate={createPayslip}
          error={actionError}
          clearError={() => setActionError('')}
          onClose={() => {
            setCreateOpen(false);
            setWizardPreview(false);
          }}
          formatCurrency={formatCurrency}
          formatDate={formatDate}
          t={t}
        />
      )}

      {!inWorkspace && <section className="payroll-process" aria-label={t('adminPayslips.process.ariaLabel', 'Payroll Prozess')}>
        {processSteps.map((step, index) => (
          <div className={`process-step ${index < 3 ? 'is-active' : ''}`} key={step}>
            <span>{index + 1}</span>
            <strong>{step}</strong>
          </div>
        ))}
      </section>}

      <section className="payroll-kpi-grid" aria-label={t('adminPayslips.kpis.ariaLabel', 'Payroll Kennzahlen')}>
        <article className="payroll-kpi">
          <span>{t('adminPayslips.status.open', 'Offen')}</span>
          <strong>{counts.open}</strong>
          <small>{t('adminPayslips.kpis.openHint', 'Abrechnungen bereit')}</small>
        </article>
        <article className="payroll-kpi kpi-warning">
          <span>{t('adminPayslips.status.review', 'In Pruefung')}</span>
          <strong>{counts.review}</strong>
          <small>{t('adminPayslips.kpis.reviewHint', 'Warnungen oder negative Werte')}</small>
        </article>
        <article className="payroll-kpi kpi-success">
          <span>{t('adminPayslips.status.approved', 'Freigegeben')}</span>
          <strong>{counts.approved}</strong>
          <small>{t('adminPayslips.kpis.approvedHint', 'PDF verfügbar')}</small>
        </article>
        <article className="payroll-kpi payroll-kpi-total">
          <span>{t('adminPayslips.kpis.totalPayout', 'Auszahlung gesamt')}</span>
          {totals.currencies.length === 0 && <strong>–</strong>}
          {totals.currencies.map(amounts => <div key={amounts.currency}>
            <strong>{formatCurrency(amounts.payoutTotal, amounts.currency)}</strong>
            <small>{t('adminPayslips.kpis.employerContributions', 'AG-Beitraege {{amount}}', { amount: formatCurrency(amounts.employerTotal, amounts.currency) })}</small>
          </div>)}
        </article>
      </section>

      <PayrollHoursCases canManage={hasPageAccess(currentUser, 'adminPayslips', ACCESS_MANAGE)}
        canOpenRequest={hasPageAccess(currentUser, 'adminDashboardWorkspace')}
        canOpenPayslip={id => approvedSlips.some(item => item.id === id)}
        onOpenPayslip={id => setDetailSlip(approvedSlips.find(item => item.id === id))} />

      <section className="payroll-workspace">
        <div className="payroll-tabs" role="tablist" aria-label={t('adminPayslips.statusFilter', 'Status Filter')}>
          {tabs.map(tab => (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={activeTab === tab.id ? 'is-active' : ''}
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
              <span>{tab.count}</span>
            </button>
          ))}
        </div>

        <div className="payroll-toolbar">
          <label>
            <span>{t('search', 'Suche')}</span>
            <input
              value={filter.name}
              placeholder="Name"
              onChange={event => setFilter({ ...filter, name: event.target.value })}
            />
          </label>
          <label>
            <span>{t('start', 'Start')}</span>
            <input
              type="date"
              value={filter.start}
              onChange={event => setFilter({ ...filter, start: event.target.value })}
            />
          </label>
          <label>
            <span>{t('end', 'Ende')}</span>
            <input
              type="date"
              value={filter.end}
              onChange={event => setFilter({ ...filter, end: event.target.value })}
            />
          </label>
          <label>
            <span>{t('adminPayslips.payout', 'Auszahlung')}</span>
            <input
              type="date"
              value={filter.payoutDate}
              onChange={event => setFilter({ ...filter, payoutDate: event.target.value })}
            />
          </label>
          <label>
            <span>{t('adminPayslips.printLanguage', 'Drucksprache')}</span>
            <select value={printLang} onChange={event => setPrintLang(event.target.value)}>
              <option value="de">DE</option>
              <option value="en">EN</option>
            </select>
          </label>
          <div className="toolbar-actions">
            <button type="button" onClick={approveAll}>{t('adminPayslips.approveAllButton', 'Alle freigeben')}</button>
            <button type="button" onClick={scheduleAll}>{t('adminPayslips.scheduleAllButton', 'Alle planen')}</button>
            <button type="button" onClick={exportCsv}>CSV Export</button>
            <button type="button" onClick={backup}>Backup</button>
          </div>
        </div>

        <div className="saved-views" aria-label={t('adminPayslips.savedViews', 'Gespeicherte Ansichten')}>
          <button type="button" onClick={() => setActiveTab('open')}>{t('adminPayslips.savedViewOpen', 'Offene Abrechnungen')}</button>
          <button type="button" onClick={() => setActiveTab('review')}>{t('adminPayslips.savedViewReview', 'Fehlerhafte')}</button>
          <button type="button" onClick={() => setFilter({ ...filter, payoutDate: new Date().toISOString().slice(0, 10) })}>{t('adminPayslips.savedViewToday', 'Auszahlung heute')}</button>
          <button type="button" onClick={() => setActiveTab('archive')}>{t('adminPayslips.tabs.archive', 'Archiv')}</button>
        </div>

        {actionError && !createOpen && (
          <div className="payroll-action-error" role="alert">
            <span>{actionError}</span>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => setActionError('')}
              aria-label={t('payslips.dismissError', 'Fehlermeldung schliessen')}
            >
              {t('close', 'Schliessen')}
            </button>
          </div>
        )}

        {selectedIds.length > 0 && (
          <div className="bulk-action-bar">
            <strong>{t('adminPayslips.selectedCount', '{{count}} ausgewaehlt', { count: selectedIds.length })}</strong>
            <button type="button" onClick={bulkApprove}>{t('adminPayslips.approveButton', 'Freigeben')}</button>
            {canEditSelectedPayouts && <button type="button" onClick={bulkSetPayout}>{t('adminPayslips.schedulePayout', 'Auszahlung planen')}</button>}
            <button type="button" onClick={bulkPrintPdf}>{t('adminPayslips.generatePdf', 'PDF generieren')}</button>
            <button type="button" onClick={exportCsv}>CSV Export</button>
            <button type="button" className="danger-btn" onClick={bulkDelete}>{t('delete', 'Loeschen')}</button>
            <button type="button" className="ghost-btn" onClick={() => setSelectedIds([])}>{t('adminPayslips.clearSelection', 'Auswahl aufheben')}</button>
          </div>
        )}

        <ScheduleAllModal
          visible={scheduleVisible}
          onConfirm={confirmScheduleAll}
          onClose={() => setScheduleVisible(false)}
        />

        <div className="payroll-table-wrap">
          <table className="payslip-table">
            <thead>
              <tr>
                <th className="check-col">
                  <label className="select-visible">
                    <input
                      type="checkbox"
                      aria-label={t('adminPayslips.selectVisible', 'Alle sichtbaren Abrechnungen auswaehlen')}
                      checked={visiblePayslips.length > 0 && visiblePayslips.every(slip => selectedSet.has(slip.id))}
                      onChange={toggleVisibleSelection}
                    />
                    {inWorkspace && <span aria-hidden="true">{t('common.selectAll', 'Alle auswählen')}</span>}
                  </label>
                </th>
                <th>{t('employee', 'Mitarbeiter')}</th>
                <th>{t('period', 'Zeitraum')}</th>
                <th className="amount-col">{t('adminPayslips.gross', 'Brutto')}</th>
                <th className="amount-col net-col">{t('adminPayslips.net', 'Netto')}</th>
                <th>{t('common.status', 'Status')}</th>
                <th>{t('adminPayslips.payout', 'Auszahlung')}</th>
                <th className="actions-col">{t('actions', 'Aktion')}</th>
              </tr>
            </thead>
            <tbody>
              {visiblePayslips.map((slip) => {
                const status = getSlipStatus(slip);
                const statusMeta = getStatusMeta(status, t);
                const warning = hasPayrollWarning(slip);
                const currency = slip.currency || 'CHF';

                return (
                  <tr key={slip.id} className={warning ? 'has-warning' : ''}>
                    <td data-label={t('selection', 'Auswahl')} className="check-col">
                      <input
                        type="checkbox"
                        checked={selectedSet.has(slip.id)}
                        onChange={() => toggleSelected(slip.id)}
                        aria-label={t('adminPayslips.selectEmployeeSlip', '{{name}} auswaehlen', { name: getEmployeeName(slip) })}
                      />
                    </td>
                    <td data-label={t('employee', 'Mitarbeiter')} className="employee-col">
                      <button type="button" className="employee-link" onClick={() => setDetailSlip(slip)}>
                        <strong>{getEmployeeName(slip)}</strong>
                        {slip.correctionOfId && <span>Differenzbeleg zu #{slip.correctionOfId}</span>}
                        <span>{hasRecordedPayout(slip)
                          ? t('payslips.recordedPayoutHours', 'Stundenauszahlung · {{hours}} Std:Min.', { hours: formatPayrollMinutes(slip.settledWorkMinutes) })
                          : slip.hoursOnly
                          ? t('payslips.hoursOnlySummary', 'Stundenabschluss · {{hours}} Std:Min.', { hours: formatPayrollMinutes(slip.settledWorkMinutes) })
                          : slip.payoutOvertime || Number(slip.overtimeHours)
                          ? t('adminPayslips.billedOvertime', '{{hours}} abgerechnete Ueberstunden', { hours: formatBilledOvertime(slip) })
                          : t('adminPayslips.financialPayroll', 'Lohnabrechnung')}</span>
                      </button>
                    </td>
                    <td data-label={t('period', 'Zeitraum')} className="period-col">{formatSlipPeriod(slip, formatDate)}</td>
                    <td data-label={t('adminPayslips.gross', 'Brutto')} className={`amount-col${Number(slip.grossSalary) < 0 ? ' amount-negative' : ''}`}>
                      {slip.hoursOnly ? '–' : formatCurrency(slip.grossSalary, currency)}
                    </td>
                    <td data-label={t('adminPayslips.net', 'Netto')} className={`amount-col net-col${Number(slip.netSalary) < 0 ? ' amount-negative' : ''}`}>
                      {slip.hoursOnly ? '–' : formatCurrency(slip.netSalary, currency)}
                      {!slip.hoursOnly && Number(slip.netSalary) < 0 && <span className="inline-warning">{slip.correctionOfId ? 'Rückforderung / Verrechnung' : t('adminPayslips.negativeNetSalary', 'Negativer Nettolohn')}</span>}
                    </td>
                    <td data-label={t('common.status', 'Status')}>
                      <span className={`status-chip status-${statusMeta.tone}`}>{statusMeta.label}</span>
                    </td>
                    <td data-label={t('adminPayslips.payout', 'Auszahlung')} className="date-col">
                      {formatDate(getPayslipPayoutDate(slip))}
                      {hasRecordedPayout(slip) && <div>{t('payslips.recordedPayoutSummary', 'Erfasste Auszahlung · {{amount}}', {
                        amount: formatCurrency(slip.recordedPayoutAmount, currency),
                      })}</div>}
                    </td>
                    <td data-label={t('actions', 'Aktion')} className="actions-col">
                      {status === 'approved' ? (
                        <button type="button" className="compact-action" onClick={() => printPdf(slip.id)}>PDF</button>
                      ) : (
                        <button type="button" className="compact-action" onClick={() => setDetailSlip(slip)}>{t('adminPayslips.reviewButton', 'Pruefen')}</button>
                      )}
                      <button
                        type="button"
                        className="icon-action"
                        aria-label={t('adminPayslips.moreActions', 'Weitere Aktionen')}
                        aria-expanded={menuOpenId === slip.id}
                        onClick={() => setMenuOpenId(menuOpenId === slip.id ? null : slip.id)}
                      >
                        ...
                      </button>
                      {menuOpenId === slip.id && (
                        <div className="row-menu">
                          <button type="button" onClick={() => { setDetailSlip(slip); setMenuOpenId(null); }}>{t('adminPayslips.showDetails', 'Details anzeigen')}</button>
                          <button type="button" onClick={() => { printPdf(slip.id); setMenuOpenId(null); }}>{t('adminPayslips.printPdf', 'PDF drucken')}</button>
                          {canEditPayslipPayout(slip) && <button type="button" onClick={() => { editPayoutDate(slip.id, slip.payoutDate); setMenuOpenId(null); }}>{t('adminPayslips.changePayout', 'Auszahlung aendern')}</button>}
                          {status !== 'approved' && !slip.correctionBatch && (
                            <button type="button" onClick={() => { approve(slip.id); setMenuOpenId(null); }}>{t('adminPayslips.approveButton', 'Freigeben')}</button>
                          )}
                          {status !== 'approved' && (
                            <button type="button" className="danger-text" onClick={() => { deletePayslip(slip.id); setMenuOpenId(null); }}>{t('delete', 'Loeschen')}</button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {visiblePayslips.length === 0 && (
                <tr>
                  <td colSpan="8" className="empty-state">
                    {t('adminPayslips.emptyView', 'Keine Abrechnungen in dieser Ansicht.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <footer className="payroll-pagination">
          <span>{t('adminPayslips.payslipCount', '{{count}} Abrechnungen', { count: filteredPayslips.length })}</span>
          <label>
            <span>{t('adminPayslips.perPage', 'Pro Seite')}</span>
            <select value={pageSize} onChange={event => setPageSize(Number(event.target.value))}>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </label>
          <div>
            <button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>{t('back', 'Zurueck')}</button>
            <span>{t('adminPayslips.pageIndicator', 'Seite {{current}} / {{total}}', { current: currentPage, total: totalPages })}</span>
            <button type="button" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>{t('next', 'Weiter')}</button>
          </div>
        </footer>
      </section>

      {detailSlip && (
        <PayslipDrawer
          slip={detailSlip}
          formatCurrency={formatCurrency}
          formatDate={formatDate}
          onClose={() => setDetailSlip(null)}
          onApprove={() => approve(detailSlip.id).then(success => { if (success) setDetailSlip(null); })}
          onPrint={() => printPdf(detailSlip.id)}
          onEditPayout={() => editPayoutDate(detailSlip.id, detailSlip.payoutDate)}
          onCorrect={() => { setCorrectionOriginal(detailSlip); setDetailSlip(null); }}
          error={actionError}
          correctionMembers={payslips.filter(item => detailSlip.correctionBatch && item.correctionBatch === detailSlip.correctionBatch)}
          t={t}
        />
      )}
      {correctionOriginal && <PayrollCorrectionForm original={correctionOriginal} onClose={() => setCorrectionOriginal(null)} onCreated={async (created) => {
        await refreshPayslips(); setCorrectionOriginal(null); setSelectedIds(created.map(item => item.id));
        setActiveTab('all'); setDetailSlip(created[0] || null);
      }} />}

      {settingsOpen && (
        <DocumentSettingsModal
          logoFile={logoFile}
          setLogoFile={setLogoFile}
          onSave={uploadLogo}
          onClose={() => setSettingsOpen(false)}
          t={t}
        />
      )}
    </div>
  );
};

const PayslipDrawer = ({ slip, formatCurrency, formatDate, onClose, onApprove, onPrint, onEditPayout, onCorrect, correctionMembers = [], error, t }) => {
  const status = getSlipStatus(slip);
  const statusMeta = getStatusMeta(status, t);
  const employeeName = getEmployeeName(slip);
  const recordedPayout = hasRecordedPayout(slip);
  const drawerTitle = recordedPayout
    ? t('adminPayslips.recordedPayoutDrawerTitle', 'Stundenauszahlung: {{name}}', { name: employeeName })
    : slip.hoursOnly
      ? t('adminPayslips.hoursOnlyDrawerTitle', 'Stundenabschluss: {{name}}', { name: employeeName })
      : t('adminPayslips.drawerTitle', 'Lohnabrechnung: {{name}}', { name: employeeName });
  const currency = slip.currency || 'CHF';
  const contributions = Array.isArray(slip.employerContribList) ? slip.employerContribList : [];

  return (
    <div className="drawer-layer" role="presentation">
      <button type="button" className="drawer-backdrop" aria-label={t('adminPayslips.closeDetails', 'Details schliessen')} onClick={onClose} />
      <aside className="payslip-drawer" role="dialog" aria-modal="true" aria-label={slip.hoursOnly
        ? drawerTitle : t('adminPayslips.drawerAria', 'Lohnabrechnung {{name}}', { name: employeeName })}>
        <div className="drawer-head">
          <div>
            <span className={`status-chip status-${statusMeta.tone}`}>{statusMeta.label}</span>
            <h2>{drawerTitle}</h2>
            <p>{formatSlipPeriod(slip, formatDate)}</p>
          </div>
          <button type="button" className="icon-action" onClick={onClose} aria-label={t('close', 'Schliessen')}>x</button>
        </div>

        {slip.correctionOfId && <section className="drawer-section">
          <h3>Differenzbeleg zu Original #{slip.correctionOfId}</h3>
          <p>{slip.correctionReason}</p>
          {slip.correctedGrossSalary != null && <p>Neuer Gesamtstand des Monats: Brutto {formatCurrency(slip.correctedGrossSalary, currency)}, Netto {formatCurrency(slip.correctedNetSalary, currency)}.</p>}
          <p>Die ausgewiesenen Beträge sind Änderungen zum bisherigen Stand. Negative Nettodifferenzen sind Rückforderungen oder Verrechnungen.</p>
          {correctionMembers.length > 0 && <><h4>Gemeinsam freizugebender Korrekturlauf</h4><ul>{correctionMembers.map(member => <li key={member.id}>
            Original #{member.correctionOfId} · {formatDate(member.periodStart)} · Nettodifferenz {formatCurrency(member.netSalary, member.currency)}
          </li>)}</ul></>}
        </section>}

        {!slip.hoursOnly && [['Lohnbestandteile', slip.earnings], ['Abzugspositionen', slip.deductionsList]].map(([label, entries]) => <section className="drawer-section" key={label}>
          <h3>{label}</h3><ul className="contribution-list">{(entries || []).map((entry, index) => <li key={`${entry.type}-${index}`}><span>{entry.type}</span><strong>{formatCurrency(entry.amount, currency)}</strong></li>)}</ul>
        </section>)}

        {slip.hoursOnly ? <dl className="drawer-metrics">
          <div>
            <dt>{t('payslips.settledWorkingTime', 'Abgeschlossene Arbeitszeit')}</dt>
            <dd>{formatPayrollMinutes(slip.settledWorkMinutes)} {t('payslips.hoursMinutesUnit', 'Std:Min.')}</dd>
          </div>
          {recordedPayout && <>
            <div>
              <dt>{t('payslips.recordedPayoutAmount', 'Erfasste Auszahlung')}</dt>
              <dd>{formatCurrency(slip.recordedPayoutAmount, currency)}</dd>
            </div>
            <div>
              <dt>{t('payslips.payoutDate', 'Auszahlungsdatum')}</dt>
              <dd>{formatDate(slip.payoutDate)}</dd>
            </div>
          </>}
        </dl> : <dl className="drawer-metrics">
          <div>
            <dt>{t('adminPayslips.gross', 'Brutto')}</dt>
            <dd className={Number(slip.grossSalary) < 0 ? 'amount-negative' : ''}>{formatCurrency(slip.grossSalary, currency)}</dd>
          </div>
          <div>
            <dt>{t('adminPayslips.net', 'Netto')}</dt>
            <dd className={Number(slip.netSalary) < 0 ? 'amount-negative' : ''}>{formatCurrency(slip.netSalary, currency)}</dd>
          </div>
          <div>
            <dt>{t('adminPayslips.deductions', 'Abzuege')}</dt>
            <dd>{formatCurrency(slip.deductions, currency)}</dd>
          </div>
          <div>
            <dt>{t('adminPayslips.payout', 'Auszahlung')}</dt>
            <dd>{formatDate(slip.payoutDate)}</dd>
          </div>
        </dl>}

        {!slip.hoursOnly && <section className="drawer-section">
          <h3>{t('adminPayslips.employerContributionsTitle', 'Arbeitgeberbeitraege')}</h3>
          {contributions.length > 0 ? (
            <ul className="contribution-list">
              {contributions.map((entry, index) => (
                <li key={`${entry.type}-${index}`}>
                  <span>{entry.type}</span>
                  <strong>{formatCurrency(entry.amount, currency)}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted-text">{t('adminPayslips.noEmployerContributions', 'Keine einzelnen Arbeitgeberbeitraege vorhanden.')}</p>
          )}
          <div className="drawer-total">
            <span>{t('adminPayslips.employerContributionsTotal', 'Summe AG-Beitraege')}</span>
            <strong>{formatCurrency(slip.employerContributions, currency)}</strong>
          </div>
        </section>}

        {!slip.hoursOnly && <section className="drawer-section">
          <h3>{t('adminPayslips.moreDetails', 'Weitere Angaben')}</h3>
          <dl className="drawer-grid">
            <dt>{t('overtime', 'Ueberstunden')}</dt>
            <dd>{slip.payoutOvertime ? `${formatHoursMinutes(slip.overtimeHours)} Std:Min.` : '-'}</dd>
            <dt>{t('adminPayslips.allowances', 'Zulagen')}</dt>
            <dd>{formatCurrency(slip.allowances, currency)}</dd>
            <dt>Bonus</dt>
            <dd>{formatCurrency(slip.bonuses, currency)}</dd>
            <dt>Version</dt>
            <dd>{slip.version ?? '-'}</dd>
          </dl>
        </section>}

        <div className="drawer-actions">
          {error && <p role="alert">{error}</p>}
          <button type="button" onClick={onPrint}>{t('adminPayslips.openPdf', 'PDF oeffnen')}</button>
          {status === 'approved' && !slip.hoursOnly && (
            <><p>Freigegebene Abrechnungen bleiben unverändert. Eine Berichtigung benötigt einen separaten Korrekturbeleg.</p>
            {!slip.correctionOfId && <button type="button" onClick={onCorrect}>Rückrechnung erstellen</button>}</>
          )}
          {status !== 'approved' && (
            <button type="button" className="primary-btn" onClick={onApprove}>{slip.correctionBatch ? `Korrekturlauf freigeben (${correctionMembers.length} Belege)` : t('adminPayslips.approveButton', 'Freigeben')}</button>
          )}
          {canEditPayslipPayout(slip) && <button type="button" onClick={onEditPayout}>{t('adminPayslips.correct', 'Korrigieren')}</button>}
        </div>
      </aside>
    </div>
  );
};

const OvertimeSummary = ({ userId, start, end, onApply, t }) => {
  const hasPeriod = Boolean(start && end && start <= end);
  const requestKey = `${userId}:${hasPeriod ? `${start}:${end}` : ''}`;
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!userId) return undefined;
    let active = true;
    api.get('/api/payslips/admin/time-summary', {
      params: { userId, ...(hasPeriod ? { start, end } : {}) },
    }).then(({ data }) => {
      if (active) setResult({ key: requestKey, data });
    }).catch(() => {
      if (active) setResult({ key: requestKey, error: true });
    });
    return () => { active = false; };
  }, [userId, start, end, hasPeriod, requestKey]);

  if (!userId) return <p className="muted-text">{t('adminPayslips.chooseUserForBalance', 'Benutzer auswählen, um den Überstundensaldo anzuzeigen.')}</p>;
  if (result?.key !== requestKey) return <p role="status">{t('adminPayslips.loadingTimeSummary', 'Stunden werden geladen …')}</p>;
  if (result.error) return <p role="alert">{t('adminPayslips.timeSummaryError', 'Die Stunden konnten nicht geladen werden. Die manuelle Eingabe ist weiterhin möglich.')}</p>;

  const summary = result.data;
  const metrics = [
    { key: 'currentBalanceMinutes', label: t('adminPayslips.currentBalance', 'Aktueller Überstundensaldo'), apply: t('adminPayslips.applyCurrentBalance', 'Aktuellen Saldo übernehmen') },
    ...(hasPeriod ? [
      { key: 'differenceMinutes', label: t('adminPayslips.periodBalance', 'Überstunden im Zeitraum'), apply: t('adminPayslips.applyPeriodBalance', 'Zeitraumwert übernehmen') },
      { key: 'workedMinutes', label: t('adminPayslips.periodWorked', 'Iststunden im Zeitraum') },
      { key: 'expectedMinutes', label: t('adminPayslips.periodExpected', 'Sollstunden im Zeitraum') },
    ] : []),
  ];

  return <div className="payroll-time-summary" aria-live="polite">
    <dl>
      {metrics.map(metric => <div key={metric.key}>
        <dt>{metric.label}</dt>
        <dd>{formatMinutes(summary?.[metric.key])} {t('payslips.hoursMinutesUnit', 'Std:Min.')}</dd>
        {metric.apply && <button type="button" disabled={!Number.isFinite(summary?.[metric.key]) || summary[metric.key] <= 0} onClick={() => onApply(summary[metric.key])}>{metric.apply}</button>}
      </div>)}
    </dl>
    <p className="muted-text">{hasPeriod
      ? t('adminPayslips.periodBalanceHint', 'Die Zeitraumsdifferenz berücksichtigt die Zeitübersicht bis heute. Bereits ausgezahlte Überstunden sind im aktuellen Saldo berücksichtigt, nicht in der Zeitraumsdifferenz.')
      : t('adminPayslips.choosePeriodForBalance', 'Start- und Enddatum auswählen, um zusätzlich die Stunden im Zeitraum anzuzeigen.')}</p>
  </div>;
};

const CreatePayslipSection = ({
  form,
  setForm,
  users,
  hourlyEmployee,
  recordedHourlyPayout,
  rollingHourly,
  wizardPreview,
  setWizardPreview,
  onCreate,
  error,
  clearError,
  onClose,
  formatCurrency,
  formatDate,
  t
}) => {
  const [review,setReview]=useState(null);
  const [reviewAttempt,setReviewAttempt]=useState(0);
  const requiresPayoutDate = recordedHourlyPayout || rollingHourly;
  const previewPayoutDate = requiresPayoutDate ? form.payoutDate : undefined;
  const previewAmount = recordedHourlyPayout ? form.recordedPayoutAmount : undefined;
  const reviewKey = payrollReviewKey({ ...form, recordedHourlyPayout, rollingHourly });
  const reviewBlocked = wizardPreview && (review?.key !== reviewKey || review?.data?.ready !== true);
  const updatePeriodField = (field, value) => {
    if (field !== 'payoutDate' || requiresPayoutDate) setReview(null);
    setForm({ ...form, [field]: value });
  };
  return (
    <section className="payroll-create-section" id="create-payslip-section" aria-labelledby="create-payslip-title">
      <div className="modal-head">
        <div>
          <p className="payroll-eyebrow">{t('adminPayslips.newRunEyebrow', 'Neue Abrechnung')}</p>
          <h2 id="create-payslip-title">{recordedHourlyPayout
            ? t('adminPayslips.recordedPayoutCreateTitle', 'Stundenauszahlung vorbereiten')
            : t('adminPayslips.createRunTitle', 'Neue Lohnabrechnung erstellen')}</h2>
        </div>
        <button type="button" className="icon-action" onClick={onClose} aria-label={t('close', 'Schliessen')}>x</button>
      </div>

      <div className="wizard-grid">
        <fieldset>
          <legend>{(recordedHourlyPayout || rollingHourly)
            ? t('adminPayslips.stepHourlyWorkPeriod', '1. Arbeitszeitraum (Stundenlohn)')
            : t('adminPayslips.stepPeriod', '1. Zeitraum')}</legend>
          <label>
            <span>{t('adminPayslips.startDate', 'Startdatum')}</span>
            <input type="date" value={form.start} max={form.end || undefined} onChange={event => updatePeriodField('start', event.target.value)} />
          </label>
          <label>
            <span>{t('adminPayslips.endDate', 'Enddatum')}</span>
            <input type="date" value={form.end} min={form.start || undefined} onChange={event => updatePeriodField('end', event.target.value)} />
          </label>
          <label>
            <span>{recordedHourlyPayout ? t('payslips.payoutDate', 'Auszahlungsdatum') : t('adminPayslips.payout', 'Auszahlung')}</span>
            <input type="date" value={form.payoutDate} required={requiresPayoutDate} min={recordedHourlyPayout ? form.end || undefined : undefined}
              onChange={event => updatePeriodField('payoutDate', event.target.value)} />
          </label>
          {recordedHourlyPayout && <label>
            <span>{t('adminPayslips.recordedPayoutAmount', 'Auszahlungsbetrag')}</span>
            <input type="text" inputMode="decimal" value={form.recordedPayoutAmount} required aria-describedby="recorded-payout-hint"
              onChange={event => updatePeriodField('recordedPayoutAmount', event.target.value)} />
          </label>}
          {rollingHourly && <p className="muted-text">{t('adminPayslips.hourlyWorkPeriodHint', 'Die Abrechnung verwendet die erfassten Arbeitszeiten im gewählten Zeitraum. Das Auszahlungsdatum ist erforderlich.')}</p>}
          {recordedHourlyPayout && <p className="muted-text" id="recorded-payout-hint">{t(
            'adminPayslips.recordedPayoutHint',
            'Den bestätigten Betrag aus der externen Lohnabrechnung eingeben. Für die Auszahlung zählen ausgestempelte, bisher unbezahlte Stunden im gewählten Zeitraum.'
          )}</p>}
          {form.start && form.end && form.start > form.end && (
            <p role="alert">{t('adminPayslips.invalidPeriod', 'Das Enddatum muss am oder nach dem Startdatum liegen.')}</p>
          )}
        </fieldset>

        <fieldset>
          <legend>{t('adminPayslips.stepEmployees', '2. Mitarbeitende')}</legend>
          <label>
            <span>{t('employee', 'Mitarbeiter')}</span>
            <select value={form.userId} onChange={event => {
              setForm({ ...form, userId: event.target.value, overtimeHours: '', recordedPayoutAmount: '' });
              setWizardPreview(false);
            }}>
              <option value="">{t('adminPayslips.chooseUser', 'Benutzer waehlen')}</option>
              {users.map(user => (
                <option key={user.id} value={user.id}>{user.firstName || user.username} {user.lastName || ''}</option>
              ))}
            </select>
          </label>
          <div className="segmented-control" aria-label={t('adminPayslips.employeeSelection', 'Mitarbeitenden-Auswahl')}>
            <button type="button" className="is-active">{t('adminPayslips.singleEmployee', 'Einzeln')}</button>
            <button type="button" disabled>{t('adminPayslips.allActiveEmployees', 'Alle aktiven')}</button>
            <button type="button" disabled>{t('adminPayslips.department', 'Abteilung')}</button>
          </div>
        </fieldset>

        <fieldset>
          <legend>{t('adminPayslips.stepOptions', '3. Optionen')}</legend>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={form.payoutOvertime}
              onChange={event => {
                if (hourlyEmployee) {
                  setReview(null);
                  clearError();
                }
                setForm({ ...form, payoutOvertime: event.target.checked });
              }}
            />
            <span>{t('adminPayslips.payOutOvertime', 'Ueberstunden auszahlen')}</span>
          </label>
          {!recordedHourlyPayout && <p className="muted-text">{t('payrollReview.draftHint', 'Die Vorschau prüft Zeitdaten und Abrechnungsgrundlagen. Die Nettolohnberechnung ist noch nicht fachlich verifiziert.')}</p>}
        </fieldset>
      </div>

      {!hourlyEmployee && form.payoutOvertime && (
        <div className="payroll-overtime-fields">
            <label>
              <span>{t('adminPayslips.overtimeHours', 'Ueberstunden (Std:Min.)')}</span>
              <input
                type="text"
                inputMode="numeric"
                placeholder="16:41"
                pattern="[0-9]+([.:][0-5]?[0-9])?"
                value={form.overtimeHours}
                onChange={event => setForm({ ...form, overtimeHours: event.target.value })}
              />
            </label>
            <OvertimeSummary
              userId={form.userId}
              start={form.start}
              end={form.end}
              onApply={(minutes) => setForm(previous => ({ ...previous, overtimeHours: formatMinutes(minutes) }))}
              t={t}
            />
        </div>
      )}

      {wizardPreview && <PayrollReview key={`${reviewAttempt}:${reviewKey}`} userId={form.userId} start={form.start} end={form.end}
        recordedHourlyPayout={recordedHourlyPayout} rollingHourly={rollingHourly} payoutDate={previewPayoutDate}
        recordedPayoutAmount={previewAmount} formatCurrency={formatCurrency} formatDate={formatDate} t={t} onResult={setReview} />}

      {error && <div className="payroll-action-error" role="alert">{error}</div>}
      <div className="modal-actions">
        <button type="button" onClick={() => { setReview(null);setReviewAttempt(v=>v+1);setWizardPreview(true); }}>{t('adminPayslips.calculatePreview', 'Vorschau berechnen')}</button>
        <button type="button" onClick={onClose}>{t('cancel', 'Abbrechen')}</button>
        <button type="button" className="primary-btn" onClick={onCreate} disabled={reviewBlocked || !isPayrollRequestValid(form, { rollingHourly, recordedHourlyPayout })}>
          {recordedHourlyPayout ? t('adminPayslips.recordedPayoutCreateButton', 'Stundenauszahlung erfassen')
            : t('adminPayslips.createRunButton', 'Abrechnung erstellen')}
        </button>
      </div>
    </section>
  );
};

const DocumentSettingsModal = ({ logoFile, setLogoFile, onSave, onClose, t }) => (
  <div className="modal-layer" role="presentation">
    <button type="button" className="modal-backdrop" aria-label={t('adminPayslips.closeDialog', 'Dialog schliessen')} onClick={onClose} />
    <section className="payroll-modal compact-modal" role="dialog" aria-modal="true" aria-labelledby="document-settings-title">
      <div className="modal-head">
        <div>
          <p className="payroll-eyebrow">{t('adminPayslips.documentDesign', 'Dokumentdesign')}</p>
          <h2 id="document-settings-title">PDF-Layout</h2>
        </div>
        <button type="button" className="icon-action" onClick={onClose} aria-label={t('close', 'Schliessen')}>x</button>
      </div>
      <div className="settings-grid">
        <label>
          <span>{t('adminPayslips.companyLogo', 'Firmenlogo')}</span>
          <input type="file" accept="image/*" onChange={event => setLogoFile(event.target.files?.[0] ?? null)} />
        </label>
        <label>
          <span>{t('language', 'Sprache')}</span>
          <select defaultValue="de">
            <option value="de">Deutsch</option>
            <option value="en">English</option>
          </select>
        </label>
        <label>
          <span>{t('adminPayslips.defaultPayoutDay', 'Standard-Auszahlungsdatum')}</span>
          <input type="number" min="1" max="31" defaultValue="25" />
        </label>
        <label>
          <span>{t('adminPayslips.numberRange', 'Nummernkreis')}</span>
          <input defaultValue="PAY-2026" />
        </label>
      </div>
      <div className="modal-actions">
        <button type="button" onClick={onClose}>{t('cancel', 'Abbrechen')}</button>
        <button type="button" className="primary-btn" onClick={onSave} disabled={!logoFile}>{t('adminPayslips.saveLogo', 'Logo speichern')}</button>
      </div>
    </section>
  </div>
);

export default AdminPayslipsPage;
