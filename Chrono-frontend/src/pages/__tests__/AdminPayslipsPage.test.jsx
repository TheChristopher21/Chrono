/** @vitest-environment jsdom */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));

const translateMock = vi.hoisted(() => vi.fn((key, fallback, options = {}) => (
  String(fallback ?? key).replace(/{{\s*(\w+)\s*}}/g, (match, token) => (
    Object.prototype.hasOwnProperty.call(options, token) ? String(options[token] ?? '') : match
  ))
)));

vi.mock('../../utils/api', () => ({ default: apiMock }));
vi.mock('../../components/Navbar', () => ({ default: () => <div>Navbar</div> }));
vi.mock('../../components/ScheduleAllModal', () => ({ default: () => null }));
vi.mock('../../context/LanguageContext', async () => {
  const { createContext } = await import('react');
  return {
    LanguageContext: createContext({ language: 'de' }),
    useTranslation: () => ({ t: translateMock }),
  };
});

import AdminPayslipsPage from '../AdminPayslipsPage.jsx';

const pendingSlip = {
  id: 11,
  userId: 101,
  firstName: 'Anna',
  lastName: 'Offen',
  periodStart: '2026-07-01',
  periodEnd: '2026-07-31',
  payoutDate: '2026-08-05',
  grossSalary: 5000,
  deductions: 800,
  netSalary: 4200,
  employerContributions: 500,
  approved: false,
  currency: 'CHF',
};

const warningSlip = {
  ...pendingSlip,
  id: 12,
  userId: 102,
  firstName: 'Reto',
  lastName: 'Pruefung',
  payoutDate: '2026-08-04',
  grossSalary: -200,
  netSalary: -150,
};

const approvedSlip = {
  ...pendingSlip,
  id: 13,
  userId: 103,
  firstName: 'Bea',
  lastName: 'Freigegeben',
  payoutDate: '2026-08-03',
  approved: true,
};

const users = [
  { id: 101, firstName: 'Anna', lastName: 'Offen', monthlySalary: 5000 },
  { id: 102, firstName: 'Reto', lastName: 'Pruefung', monthlySalary: 4800 },
  { id: 103, firstName: 'Bea', lastName: 'Freigegeben', monthlySalary: 5100 },
  { id: 104, firstName: 'Mila', lastName: 'Stundenlohn', isHourly: true },
];

const rowFor = (name) => screen.getByText(name).closest('tr');

describe('AdminPayslipsPage', () => {
  it('keeps CHF and EUR totals separate without presenting a currency conversion', async () => {
    apiMock.get.mockImplementation(url => Promise.resolve({ data: url === '/api/payslips/admin/pending'
      ? [{ ...pendingSlip, netSalary: 100, employerContributions: 10 }, { ...warningSlip, grossSalary: 300, netSalary: 200, employerContributions: 20, currency: 'EUR' }]
      : [] }));
    render(<AdminPayslipsPage />);
    const total = screen.getByText('Auszahlung gesamt').closest('article');
    await waitFor(() => expect(total).toHaveTextContent('EUR'));
    expect(total).toHaveTextContent(/CHF\s*100[.,]00/);
    expect(total).toHaveTextContent(/EUR\s*200[.,]00/);
    expect(total).not.toHaveTextContent(/CHF\s*300[.,]00/);
  });

  beforeEach(() => {
    apiMock.get.mockReset();
    apiMock.post.mockReset();
    apiMock.put.mockReset();
    apiMock.delete.mockReset();
    translateMock.mockClear();

    apiMock.get.mockImplementation((url) => {
      if (url === '/api/payslips/admin/pending') {
        return Promise.resolve({ data: [pendingSlip, warningSlip] });
      }
      if (url === '/api/payslips/admin/approved') {
        return Promise.resolve({ data: [approvedSlip] });
      }
      if (url === '/api/admin/users') {
        return Promise.resolve({ data: users });
      }
      if (url === '/api/payslips/admin/time-summary') {
        return Promise.resolve({ data: { currentBalanceMinutes: 1001, workedMinutes: 10770, expectedMinutes: 9600, differenceMinutes: 1170 } });
      }
      return Promise.resolve({ data: [] });
    });
    apiMock.post.mockResolvedValue({ data: {} });
    apiMock.delete.mockResolvedValue({ data: {} });
    vi.spyOn(window, 'confirm').mockClear().mockReturnValue(true);
  });

  it('loads pending and approved payslips, marks warnings, and filters by employee', async () => {
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);

    await screen.findByText('Anna Offen');
    expect(screen.getByText('Reto Pruefung')).toBeInTheDocument();
    expect(screen.getByText('Bea Freigegeben')).toBeInTheDocument();
    expect(screen.getByText('Negativer Nettolohn')).toBeInTheDocument();
    expect(apiMock.get).toHaveBeenCalledWith('/api/payslips/admin/pending');
    expect(apiMock.get).toHaveBeenCalledWith('/api/payslips/admin/approved');
    expect(apiMock.get).toHaveBeenCalledWith('/api/admin/users');

    await user.type(screen.getByPlaceholderText('Name'), 'Anna');

    expect(screen.getByText('Anna Offen')).toBeInTheDocument();
    expect(screen.queryByText('Reto Pruefung')).not.toBeInTheDocument();
    expect(screen.queryByText('Bea Freigegeben')).not.toBeInTheDocument();
  });
  it('does not describe a financial payment without hours as an overtime payout',async()=>{
    render(<AdminPayslipsPage />);await screen.findByText('Anna Offen');
    expect(within(rowFor('Anna Offen')).getByText('Lohnabrechnung')).toBeInTheDocument();
    expect(within(rowFor('Anna Offen')).queryByText(/abgerechnete Ueberstunden/)).not.toBeInTheDocument();
  });

  it('reviews signed corrections and approves the entire linked run', async () => {
    const user = userEvent.setup();
    const corrections = [1, 2, 3].map(month => ({ ...pendingSlip, id: 20 + month,
      periodStart: `2026-0${month}-01`, correctionOfId: month, correctionBatch: 'batch-1',
      correctionReason: 'Vertrag berichtigt', grossSalary: -500, netSalary: -400,
      correctedGrossSalary: 4500, correctedNetSalary: 3800, payoutOvertime: true, overtimeHours: -1.5 }));
    apiMock.get.mockImplementation(url => Promise.resolve({ data: url === '/api/payslips/admin/pending' ? corrections : [] }));
    render(<AdminPayslipsPage />);
    await screen.findByText('Differenzbeleg zu #1');
    expect(screen.queryByText('Negativer Nettolohn')).not.toBeInTheDocument();
    await user.click(screen.getByText('Differenzbeleg zu #1').closest('button'));
    const drawer = within(screen.getByRole('dialog'));
    expect(drawer.getByText('Vertrag berichtigt')).toBeInTheDocument();
    expect(drawer.getByText('-1:30 Std:Min.')).toBeInTheDocument();
    await user.click(drawer.getByRole('button', { name: 'Korrekturlauf freigeben (3 Belege)' }));
    await waitFor(() => expect(apiMock.post).toHaveBeenCalledWith('/api/payslips/approve-batch', expect.objectContaining({ ids: [21, 22, 23] })));
    expect(apiMock.post.mock.calls.some(([url]) => /approve\/\d/.test(url))).toBe(false);
  });

  it('discards a selected correction run once and never deletes its original', async () => {
    const user = userEvent.setup();
    const corrections = [21, 22].map(id => ({ ...pendingSlip, id, correctionOfId: id - 20, correctionBatch: 'batch-1' }));
    apiMock.get.mockImplementation(url => Promise.resolve({ data: url === '/api/payslips/admin/pending' ? corrections : [] }));
    render(<AdminPayslipsPage />);
    await screen.findByText('Differenzbeleg zu #1');
    for (const checkbox of screen.getAllByRole('checkbox', { name: 'Anna Offen auswaehlen' })) await user.click(checkbox);
    await user.click(screen.getByRole('button', { name: 'Loeschen' }));
    await waitFor(() => expect(apiMock.delete).toHaveBeenCalledExactlyOnceWith('/api/payslips/21/corrections'));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('vollständig verworfen'));
  });

  it('deletes an open payslip after confirmation and refreshes the lists', async () => {
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);

    await screen.findByText('Anna Offen');
    const row = rowFor('Anna Offen');
    await user.click(within(row).getByRole('button', { name: 'Weitere Aktionen' }));
    await user.click(within(row).getByRole('button', { name: /L(?:ö|oe)schen/ }));

    await waitFor(() => expect(apiMock.delete).toHaveBeenCalledWith('/api/payslips/11'));
    await waitFor(() => {
      expect(apiMock.get.mock.calls.filter(([url]) => url === '/api/payslips/admin/pending')).toHaveLength(2);
      expect(apiMock.get.mock.calls.filter(([url]) => url === '/api/payslips/admin/approved')).toHaveLength(2);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not delete when the confirmation is cancelled', async () => {
    const user = userEvent.setup();
    window.confirm.mockReturnValue(false);
    render(<AdminPayslipsPage />);

    await screen.findByText('Anna Offen');
    const row = rowFor('Anna Offen');
    await user.click(within(row).getByRole('button', { name: 'Weitere Aktionen' }));
    await user.click(within(row).getByRole('button', { name: /L(?:ö|oe)schen/ }));

    expect(apiMock.delete).not.toHaveBeenCalled();
  });

  it('catches a 409 delete response and preserves approved documents', async () => {
    const user = userEvent.setup();
    apiMock.delete.mockRejectedValue({ response: { status: 409 } });
    render(<AdminPayslipsPage />);

    await screen.findByText('Anna Offen');
    const row = rowFor('Anna Offen');
    await user.click(within(row).getByRole('button', { name: 'Weitere Aktionen' }));
    await user.click(within(row).getByRole('button', { name: /L(?:ö|oe)schen/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Freigegebene Abrechnungen bleiben erhalten.*Korrekturbeleg/);
  });

  it('offers no reopening deletion or payment-date change for an approved payslip', async () => {
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);

    await screen.findByText('Bea Freigegeben');
    const row = rowFor('Bea Freigegeben');
    await user.click(within(row).getByRole('button', { name: 'Weitere Aktionen' }));

    expect(within(row).queryByRole('button', { name: /L(?:ö|oe)schen/ })).not.toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /Zur(?:ü|ue)ckziehen/ })).not.toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /Auszahlung aendern/ })).not.toBeInTheDocument();
    expect(apiMock.post).not.toHaveBeenCalled();
    expect(apiMock.delete).not.toHaveBeenCalled();
  });

  it('blocks bulk deletion when the selection contains an approved payslip', async () => {
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);

    await screen.findByText('Anna Offen');
    await user.click(within(rowFor('Anna Offen')).getByRole('checkbox'));
    await user.click(within(rowFor('Bea Freigegeben')).getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: /L(?:ö|oe)schen/ }));

    expect(apiMock.delete).not.toHaveBeenCalled();
    expect(window.confirm).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent(/separaten Korrekturbeleg/);
  });

  it('creates a new payslip with the entered period and employee', async () => {
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);

    await screen.findByText('Anna Offen');
    await user.click(screen.getByRole('button', { name: '+ Neue Abrechnung' }));

    const dialog = screen.getByRole('region', { name: 'Neue Lohnabrechnung erstellen' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText('Mitarbeiter'), '101');
    await user.type(within(dialog).getByLabelText('Startdatum'), '2026-08-01');
    await user.type(within(dialog).getByLabelText('Enddatum'), '2026-08-31');
    await user.type(within(dialog).getByLabelText('Auszahlung'), '2026-09-05');
    await user.click(within(dialog).getByRole('button', { name: 'Abrechnung erstellen' }));

    await waitFor(() => {
      expect(apiMock.post).toHaveBeenCalledWith('/api/payslips/generate', null, {
        params: {
          userId: '101',
          start: '2026-08-01',
          end: '2026-08-31',
          payoutDate: '2026-09-05',
          payoutOvertime: false,
          overtimeHours: null,
        },
      });
    });
  });

  it('previews and creates a rolling hourly payslip using work dates and the current payout date', async () => {
    const previous = apiMock.get.getMockImplementation();
    const reviewData = {
      ready: true,
      days: [],
      issues: [{ code: 'OPEN_WORK_DAY', severity: 'WARNING', message: 'Der heutige Arbeitstag ist noch offen.' }],
    };
    let resolveReview;
    apiMock.get.mockImplementation((url, ...args) => {
      if (url !== '/api/payslips/admin/review') return previous(url, ...args);
      if (args[0].params.payoutDate === '2026-12-24') return Promise.resolve({ data: reviewData });
      return new Promise(resolve => { resolveReview = resolve; });
    });
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);

    await screen.findByText('Anna Offen');
    await user.click(screen.getByRole('button', { name: '+ Neue Abrechnung' }));
    const section = within(screen.getByRole('region', { name: 'Neue Lohnabrechnung erstellen' }));
    await user.selectOptions(section.getByLabelText('Mitarbeiter'), '104');
    fireEvent.change(section.getByLabelText('Startdatum'), { target: { value: '2026-11-20' } });
    fireEvent.change(section.getByLabelText('Enddatum'), { target: { value: '2026-12-21' } });

    expect(section.queryByLabelText('Separaten Arbeitszeitraum verwenden')).not.toBeInTheDocument();
    expect(section.getByLabelText('Ueberstunden auszahlen')).not.toBeChecked();
    const create = section.getByRole('button', { name: 'Abrechnung erstellen' });
    expect(create).toBeDisabled();
    await user.click(section.getByRole('button', { name: 'Vorschau berechnen' }));
    expect(section.getByRole('alert')).toHaveTextContent('Bitte ein Auszahlungsdatum angeben.');

    const payout = section.getByLabelText('Auszahlung');
    fireEvent.change(payout, { target: { value: '2026-12-24' } });
    expect(await section.findByText('Der heutige Arbeitstag ist noch offen.')).toBeInTheDocument();
    const period = { userId: '104', start: '2026-11-20', end: '2026-12-21', rollingHourly: true };
    expect(apiMock.get).toHaveBeenCalledWith('/api/payslips/admin/review', {
      params: { ...period, payoutDate: '2026-12-24' },
    });
    expect(create).toBeEnabled();

    fireEvent.change(payout, { target: { value: '2026-12-25' } });
    expect(create).toBeDisabled();
    expect(apiMock.get).toHaveBeenCalledWith('/api/payslips/admin/review', {
      params: { ...period, payoutDate: '2026-12-25' },
    });
    await act(async () => resolveReview({ data: reviewData }));
    await user.click(create);
    expect(apiMock.post).toHaveBeenCalledWith('/api/payslips/generate', null, {
      params: { ...period, payoutDate: '2026-12-25', payoutOvertime: false, overtimeHours: null },
    });
  });

  it('keeps the standard payroll option available for hourly employees', async () => {
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);
    await screen.findByText('Anna Offen');
    await user.click(screen.getByRole('button', { name: '+ Neue Abrechnung' }));
    const section = within(screen.getByRole('region', { name: 'Neue Lohnabrechnung erstellen' }));
    await user.selectOptions(section.getByLabelText('Mitarbeiter'), '104');
    fireEvent.change(section.getByLabelText('Startdatum'), { target: { value: '2026-08-01' } });
    fireEvent.change(section.getByLabelText('Enddatum'), { target: { value: '2026-08-31' } });
    expect(section.getByLabelText('Ueberstunden auszahlen')).not.toBeChecked();
    expect(section.getByLabelText('Auszahlung')).not.toBeRequired();
    await user.click(section.getByRole('button', { name: 'Abrechnung erstellen' }));
    expect(apiMock.post).toHaveBeenCalledWith('/api/payslips/generate', null, {
      params: {
        userId: '104',
        start: '2026-08-01',
        end: '2026-08-31',
        payoutDate: '',
        payoutOvertime: false,
        overtimeHours: null,
      },
    });
  });

  it('records the confirmed hourly payout and refreshes the preview when the amount changes', async () => {
    const previous = apiMock.get.getMockImplementation();
    let resolveReview;
    const financialError = 'Für diesen Zeitraum fehlen bestätigte Schweizer Lohnregeln.';
    apiMock.post.mockRejectedValueOnce({ response: { data: { message: financialError } } });
    apiMock.get.mockImplementation((url, options) => {
      if (url !== '/api/payslips/admin/review') return previous(url, options);
      if (options.params.recordedPayoutAmount) return new Promise(resolve => { resolveReview = resolve; });
      return Promise.resolve({ data: {
        ready: false,
        days: [],
        issues: [{ code: 'CALCULATION_BLOCKED', severity: 'BLOCKER', message: 'Bestätigte Lohnregeln fehlen.' }],
      } });
    });
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);
    await screen.findByText('Anna Offen');
    await user.click(screen.getByRole('button', { name: '+ Neue Abrechnung' }));
    const wizard = screen.getByRole('region', { name: 'Neue Lohnabrechnung erstellen' });
    const section = within(wizard);
    await user.selectOptions(section.getByLabelText('Mitarbeiter'), '104');
    fireEvent.change(section.getByLabelText('Startdatum'), { target: { value: '2026-11-20' } });
    fireEvent.change(section.getByLabelText('Enddatum'), { target: { value: '2026-12-21' } });
    fireEvent.change(section.getByLabelText('Auszahlung'), { target: { value: '2026-12-24' } });
    const mode = section.getByLabelText('Ueberstunden auszahlen');
    expect(mode).not.toBeChecked();
    expect(section.queryByLabelText('Nur Stunden abschliessen')).not.toBeInTheDocument();
    await user.click(section.getByRole('button', { name: 'Abrechnung erstellen' }));
    expect(await section.findByRole('alert')).toHaveTextContent(financialError);
    await user.click(section.getByRole('button', { name: 'Vorschau berechnen' }));
    expect(await section.findByText('Bestätigte Lohnregeln fehlen.')).toBeInTheDocument();
    expect(section.getByRole('button', { name: 'Abrechnung erstellen' })).toBeDisabled();

    await user.click(mode);
    const payoutDate = section.getByLabelText('Auszahlungsdatum');
    expect(payoutDate).toHaveValue('2026-12-24');
    expect(section.queryByLabelText('Ueberstunden (Std:Min.)')).not.toBeInTheDocument();
    expect(section.queryByText('Bestätigte Lohnregeln fehlen.')).not.toBeInTheDocument();
    expect(section.queryByText(financialError)).not.toBeInTheDocument();
    const amount = section.getByLabelText('Auszahlungsbetrag');
    const create = section.getByRole('button', { name: 'Stundenauszahlung erfassen' });
    expect(create).toBeDisabled();
    fireEvent.change(payoutDate, { target: { value: '2026-12-20' } });
    expect(section.getByRole('alert')).toHaveTextContent('am oder nach dem letzten Arbeitstag');
    fireEvent.change(payoutDate, { target: { value: '2026-12-24' } });
    fireEvent.change(amount, { target: { value: '259,753' } });
    expect(section.getByRole('alert')).toHaveTextContent('positiven Auszahlungsbetrag');
    expect(create).toBeDisabled();
    fireEvent.change(amount, { target: { value: '259,75' } });
    const period = { userId: '104', start: '2026-11-20', end: '2026-12-21', payoutOvertime: true, payoutDate: '2026-12-24' };
    expect(apiMock.get).toHaveBeenLastCalledWith('/api/payslips/admin/review', {
      params: { ...period, recordedPayoutAmount: '259.75' },
    });
    const preview = { ready: true, workedMinutes: 1014, days: [], issues: [] };
    await act(async () => resolveReview({ data: {
      ...preview, recordedPayout: { payoutDate: '2026-12-24', amount: 259.75, currency: 'CHF' },
    } }));
    expect(section.getByText('16:54')).toBeInTheDocument();
    expect(section.getByText(/CHF\s*259[.,]75/)).toBeInTheDocument();
    expect(section.getByText('24.12.2026')).toBeInTheDocument();
    expect(section.queryByText('Sollzeit laut Zeitübersicht')).not.toBeInTheDocument();
    expect(create).toBeEnabled();

    fireEvent.change(amount, { target: { value: '260.25' } });
    expect(create).toBeDisabled();
    const params = { ...period, recordedPayoutAmount: '260.25' };
    expect(apiMock.get).toHaveBeenLastCalledWith('/api/payslips/admin/review', { params });
    await act(async () => resolveReview({ data: {
      ...preview, recordedPayout: { payoutDate: '2026-12-24', amount: 260.25, currency: 'CHF' },
    } }));
    expect(section.queryByText('Verifizierter Nettolohn')).not.toBeInTheDocument();
    await user.click(create);
    expect(apiMock.post).toHaveBeenLastCalledWith('/api/payslips/generate', null, { params });
  });

  it('displays and filters rolling payslips by their recorded work period', async () => {
    const previous = apiMock.get.getMockImplementation();
    apiMock.get.mockImplementation((url, ...args) => url === '/api/payslips/admin/pending'
      ? Promise.resolve({ data: [{
        ...pendingSlip,
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        workPeriodStart: '2026-11-20',
        workPeriodEnd: '2026-12-21',
      }] })
      : previous(url, ...args));
    render(<AdminPayslipsPage />);

    await screen.findByText('Anna Offen');
    expect(within(rowFor('Anna Offen')).getByText('20.11.2026 - 21.12.2026')).toBeInTheDocument();
    expect(within(rowFor('Bea Freigegeben')).getByText('01.07.2026 - 31.07.2026')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Start'), { target: { value: '2026-11-20' } });
    fireEvent.change(screen.getByLabelText('Ende'), { target: { value: '2026-12-21' } });
    expect(screen.getByText('Anna Offen')).toBeInTheDocument();
    expect(screen.queryByText('Bea Freigegeben')).not.toBeInTheDocument();
  });

  it('omits payout changes for rolling original drafts and offers them for corrections', async () => {
    const previous = apiMock.get.getMockImplementation();
    const original = { ...pendingSlip, workPeriodStart: '2026-06-20', workPeriodEnd: '2026-07-21' };
    const correction = { ...original, id: 14, firstName: 'Mila', correctionOfId: original.id };
    apiMock.get.mockImplementation((url, ...args) => url === '/api/payslips/admin/pending'
      ? Promise.resolve({ data: [original, correction] })
      : previous(url, ...args));
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);

    await screen.findByText('Anna Offen');
    const originalRow = within(rowFor('Anna Offen'));
    await user.click(originalRow.getByRole('button', { name: 'Weitere Aktionen' }));
    expect(originalRow.queryByRole('button', { name: 'Auszahlung aendern' })).not.toBeInTheDocument();
    await user.click(originalRow.getByRole('button', { name: 'Details anzeigen' }));
    const drawer = within(screen.getByRole('dialog'));
    expect(drawer.queryByRole('button', { name: 'Korrigieren' })).not.toBeInTheDocument();
    await user.click(drawer.getByRole('button', { name: 'Schliessen' }));
    await user.click(originalRow.getByRole('checkbox'));
    expect(screen.queryByRole('button', { name: 'Auszahlung planen' })).not.toBeInTheDocument();

    const correctionRow = within(rowFor('Mila Offen'));
    await user.click(correctionRow.getByRole('button', { name: 'Weitere Aktionen' }));
    expect(correctionRow.getByRole('button', { name: 'Auszahlung aendern' })).toBeInTheDocument();
  });

  it('shows hours-only records as hours while retaining approval and PDF actions', async () => {
    const previous = apiMock.get.getMockImplementation();
    const draft = {
      ...pendingSlip,
      hoursOnly: true,
      settledWorkMinutes: 1014,
      workPeriodStart: '2026-06-20',
      workPeriodEnd: '2026-07-21',
      payoutDate: null,
      grossSalary: 0,
      netSalary: 0,
      employerContributions: 0,
    };
    const approved = {
      ...draft, id: 14, firstName: 'Bea', lastName: 'Freigegeben', approved: true,
      recordedPayoutAmount: 259.75, payoutDate: '2026-07-24',
    };
    apiMock.get.mockImplementation((url, ...args) => {
      if (url === '/api/payslips/admin/pending') return Promise.resolve({ data: [draft] });
      if (url === '/api/payslips/admin/approved') return Promise.resolve({ data: [approved] });
      return previous(url, ...args);
    });
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);
    await screen.findByText('Anna Offen');

    const draftRow = within(rowFor('Anna Offen'));
    expect(draftRow.getByText('Stundenabschluss · 16:54 Std:Min.')).toBeInTheDocument();
    expect(draftRow.queryByText(/CHF/)).not.toBeInTheDocument();
    expect(screen.getByText('Auszahlung gesamt').closest('article')).not.toHaveTextContent('CHF');
    await user.click(draftRow.getByRole('checkbox'));
    expect(screen.queryByRole('button', { name: 'Auszahlung planen' })).not.toBeInTheDocument();
    await user.click(draftRow.getByRole('button', { name: 'Pruefen' }));
    const draftDrawer = within(screen.getByRole('dialog', { name: 'Stundenabschluss: Anna Offen' }));
    expect(draftDrawer.getByText('Abgeschlossene Arbeitszeit')).toBeInTheDocument();
    expect(draftDrawer.getByRole('button', { name: 'Freigeben' })).toBeEnabled();
    expect(draftDrawer.getByRole('button', { name: 'PDF oeffnen' })).toBeEnabled();
    expect(draftDrawer.queryByRole('button', { name: 'Korrigieren' })).not.toBeInTheDocument();
    await user.click(draftDrawer.getByRole('button', { name: 'Schliessen' }));

    fireEvent.change(screen.getByLabelText('Auszahlung'), { target: { value: '2026-07-24' } });
    expect(screen.queryByText('Anna Offen')).not.toBeInTheDocument();
    const approvedRow = within(rowFor('Bea Freigegeben'));
    expect(approvedRow.getByText('Stundenauszahlung · 16:54 Std:Min.')).toBeInTheDocument();
    expect(approvedRow.getByText(/Erfasste Auszahlung · CHF\s*259[.,]75/)).toBeInTheDocument();
    expect(approvedRow.getByText('24.07.2026')).toBeInTheDocument();
    await user.click(approvedRow.getByRole('button', { name: 'Weitere Aktionen' }));
    await user.click(approvedRow.getByRole('button', { name: 'Details anzeigen' }));
    const approvedDrawer = within(screen.getByRole('dialog', { name: 'Stundenauszahlung: Bea Freigegeben' }));
    expect(approvedDrawer.getByText('Erfasste Auszahlung')).toBeInTheDocument();
    expect(approvedDrawer.getByText('24.07.2026')).toBeInTheDocument();
    expect(approvedDrawer.queryByRole('button', { name: 'Rückrechnung erstellen' })).not.toBeInTheDocument();
    expect(approvedDrawer.getByRole('button', { name: 'PDF oeffnen' })).toBeEnabled();
  });

  it('converts overtime entered as hours and minutes before creating the payslip', async () => {
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);

    await screen.findByText('Anna Offen');
    await user.click(screen.getByRole('button', { name: '+ Neue Abrechnung' }));

    const dialog = screen.getByRole('region', { name: 'Neue Lohnabrechnung erstellen' });
    await user.selectOptions(within(dialog).getByLabelText('Mitarbeiter'), '101');
    await user.type(within(dialog).getByLabelText('Startdatum'), '2026-08-01');
    await user.type(within(dialog).getByLabelText('Enddatum'), '2026-08-31');
    await user.click(within(dialog).getByLabelText('Ueberstunden auszahlen'));
    await user.type(within(dialog).getByLabelText('Ueberstunden (Std:Min.)'), '16:41');
    await user.click(within(dialog).getByRole('button', { name: 'Abrechnung erstellen' }));

    await waitFor(() => expect(apiMock.post).toHaveBeenCalledWith(
      '/api/payslips/generate',
      null,
      expect.objectContaining({
        params: expect.objectContaining({
          payoutOvertime: true,
          overtimeHours: 1001 / 60,
        }),
      })
    ));
  });

  it('blocks creation while the preview loads, when it rejects arrears, and after a failed refresh', async () => {
    const previous=apiMock.get.getMockImplementation();let resolveReview;
    apiMock.get.mockImplementation((url,...args)=>url==='/api/payslips/admin/review'
      ? new Promise(resolve=>{resolveReview=resolve;}) : previous(url,...args));
    const user=userEvent.setup();render(<AdminPayslipsPage />);
    await screen.findByText('Anna Offen');await user.click(screen.getByRole('button',{name:'+ Neue Abrechnung'}));
    const section=within(screen.getByRole('region',{name:'Neue Lohnabrechnung erstellen'}));
    await user.selectOptions(section.getByLabelText('Mitarbeiter'),'101');
    await user.type(section.getByLabelText('Startdatum'),'2026-08-01');await user.type(section.getByLabelText('Enddatum'),'2026-08-31');
    await user.click(section.getByRole('button',{name:'Vorschau berechnen'}));
    const create=section.getByRole('button',{name:'Abrechnung erstellen'});expect(create).toBeDisabled();
    await act(async()=>resolveReview({data:{ready:false,days:[],issues:[{code:'CALCULATION_BLOCKED',severity:'BLOCKER',message:'Zuerst Januar-Korrekturen freigeben.'}]}}));
    expect(await section.findByText('Zuerst Januar-Korrekturen freigeben.')).toBeInTheDocument();expect(create).toBeDisabled();
    apiMock.get.mockImplementation((url,...args)=>url==='/api/payslips/admin/review'?Promise.reject(new Error('offline')):previous(url,...args));
    await user.click(section.getByRole('button',{name:'Vorschau berechnen'}));
    expect(create).toBeDisabled();expect(await section.findByRole('alert')).toHaveTextContent('Prüfung konnte nicht geladen');
    expect(create).toBeDisabled();expect(apiMock.post).not.toHaveBeenCalled();
  });

  it('allows creation after a successful preview despite a verification warning', async () => {
    const previous=apiMock.get.getMockImplementation();
    apiMock.get.mockImplementation((url,...args)=>url==='/api/payslips/admin/review'?Promise.resolve({data:{ready:true,days:[],issues:[{code:'CALCULATION_AVAILABLE',severity:'WARNING',message:'Grundlagen prüfen'}]}}):previous(url,...args));
    const user=userEvent.setup();render(<AdminPayslipsPage />);await screen.findByText('Anna Offen');
    await user.click(screen.getByRole('button',{name:'+ Neue Abrechnung'}));const section=within(screen.getByRole('region',{name:'Neue Lohnabrechnung erstellen'}));
    await user.selectOptions(section.getByLabelText('Mitarbeiter'),'101');await user.type(section.getByLabelText('Startdatum'),'2026-08-01');await user.type(section.getByLabelText('Enddatum'),'2026-08-31');
    await user.click(section.getByRole('button',{name:'Vorschau berechnen'}));await section.findByText('Grundlagen prüfen');
    expect(section.getByRole('button',{name:'Abrechnung erstellen'})).toBeEnabled();
  });

  it('rejects an overtime entry whose minute part is invalid', async () => {
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);

    await screen.findByText('Anna Offen');
    await user.click(screen.getByRole('button', { name: '+ Neue Abrechnung' }));

    const dialog = screen.getByRole('region', { name: 'Neue Lohnabrechnung erstellen' });
    await user.selectOptions(within(dialog).getByLabelText('Mitarbeiter'), '101');
    await user.type(within(dialog).getByLabelText('Startdatum'), '2026-08-01');
    await user.type(within(dialog).getByLabelText('Enddatum'), '2026-08-31');
    await user.click(within(dialog).getByLabelText('Ueberstunden auszahlen'));
    await user.type(within(dialog).getByLabelText('Ueberstunden (Std:Min.)'), '16:75');
    await user.click(within(dialog).getByRole('button', { name: 'Abrechnung erstellen' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Stunden:Minuten/);
    expect(apiMock.post).not.toHaveBeenCalledWith('/api/payslips/generate', null, expect.anything());
  });

  it('shows the backend validation when an hourly rate is missing', async () => {
    const user = userEvent.setup();
    apiMock.post.mockRejectedValueOnce({
      response: {
        data: {
          message: 'Für Stundenlohn-Mitarbeitende muss ein positiver Stundenansatz hinterlegt sein.',
        },
      },
    });
    render(<AdminPayslipsPage />);

    await screen.findByText('Anna Offen');
    await user.click(screen.getByRole('button', { name: '+ Neue Abrechnung' }));

    const dialog = screen.getByRole('region', { name: 'Neue Lohnabrechnung erstellen' });
    await user.selectOptions(within(dialog).getByLabelText('Mitarbeiter'), '101');
    await user.type(within(dialog).getByLabelText('Startdatum'), '2026-08-01');
    await user.type(within(dialog).getByLabelText('Enddatum'), '2026-08-31');
    await user.click(within(dialog).getByRole('button', { name: 'Abrechnung erstellen' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/positiver Stundenansatz/);
  });

  it('shows current and period hours inline and preserves manual edits when dates change', async () => {
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);
    await screen.findByText('Anna Offen');
    await user.click(screen.getByRole('button', { name: '+ Neue Abrechnung' }));
    const section = within(screen.getByRole('region', { name: 'Neue Lohnabrechnung erstellen' }));
    await user.selectOptions(section.getByLabelText('Mitarbeiter'), '101');
    await user.click(section.getByLabelText('Ueberstunden auszahlen'));
    expect(await section.findByText('16:41 Std:Min.')).toBeInTheDocument();
    expect(apiMock.get).toHaveBeenCalledWith('/api/payslips/admin/time-summary', { params: { userId: '101' } });
    await user.click(section.getByRole('button', { name: 'Aktuellen Saldo übernehmen' }));
    const input = section.getByLabelText('Ueberstunden (Std:Min.)');
    expect(input).toHaveValue('16:41');
    await user.clear(input);
    await user.type(input, '5:30');
    fireEvent.change(section.getByLabelText('Startdatum'), { target: { value: '2026-08-01' } });
    fireEvent.change(section.getByLabelText('Enddatum'), { target: { value: '2026-08-31' } });
    expect(await section.findByText('19:30 Std:Min.')).toBeInTheDocument();
    expect(section.getByText('179:30 Std:Min.')).toBeInTheDocument();
    expect(section.getByText('160:00 Std:Min.')).toBeInTheDocument();
    expect(apiMock.get).toHaveBeenCalledWith('/api/payslips/admin/time-summary', {
      params: { userId: '101', start: '2026-08-01', end: '2026-08-31' },
    });
    expect(input).toHaveValue('5:30');
    await user.click(section.getByRole('button', { name: 'Zeitraumwert übernehmen' }));
    expect(input).toHaveValue('19:30');
    await user.selectOptions(section.getByLabelText('Mitarbeiter'), '102');
    expect(input).toHaveValue('');
    await user.click(section.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('region', { name: 'Neue Lohnabrechnung erstellen' })).not.toBeInTheDocument();
  });

  it('keeps manual entry available when loading hours fails', async () => {
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);
    await screen.findByText('Anna Offen');
    await user.click(screen.getByRole('button', { name: '+ Neue Abrechnung' }));
    const section = within(screen.getByRole('region', { name: 'Neue Lohnabrechnung erstellen' }));
    await user.selectOptions(section.getByLabelText('Mitarbeiter'), '101');
    apiMock.get.mockRejectedValueOnce(new Error('offline'));
    await user.click(section.getByLabelText('Ueberstunden auszahlen'));
    expect(await section.findByRole('alert')).toHaveTextContent(/manuelle Eingabe/);
    await user.type(section.getByLabelText('Ueberstunden (Std:Min.)'), '3:15');
    expect(section.getByLabelText('Ueberstunden (Std:Min.)')).toHaveValue('3:15');
  });

  it('ignores stale requests after changing employees and shows zero and negative balances', async () => {
    const user = userEvent.setup();
    render(<AdminPayslipsPage />);
    await screen.findByText('Anna Offen');
    await user.click(screen.getByRole('button', { name: '+ Neue Abrechnung' }));
    const section = within(screen.getByRole('region', { name: 'Neue Lohnabrechnung erstellen' }));
    await user.selectOptions(section.getByLabelText('Mitarbeiter'), '101');
    fireEvent.change(section.getByLabelText('Startdatum'), { target: { value: '2026-08-01' } });
    fireEvent.change(section.getByLabelText('Enddatum'), { target: { value: '2026-08-31' } });
    let resolveOld;
    apiMock.get.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
    await user.click(section.getByLabelText('Ueberstunden auszahlen'));
    apiMock.get.mockResolvedValueOnce({ data: { currentBalanceMinutes: -90, differenceMinutes: 0, workedMinutes: 9600, expectedMinutes: 9600 } });
    await user.selectOptions(section.getByLabelText('Mitarbeiter'), '102');
    expect(await section.findByText('-1:30 Std:Min.')).toBeInTheDocument();
    expect(section.getByText('0:00 Std:Min.')).toBeInTheDocument();
    await act(async () => resolveOld({ data: { currentBalanceMinutes: 9999 } }));
    expect(section.getByText('-1:30 Std:Min.')).toBeInTheDocument();
    expect(section.queryByText('166:39 Std:Min.')).not.toBeInTheDocument();
    expect(section.getByRole('button', { name: 'Aktuellen Saldo übernehmen' })).toBeDisabled();
    expect(section.getByRole('button', { name: 'Zeitraumwert übernehmen' })).toBeDisabled();
  });
});
