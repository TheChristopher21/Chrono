import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import CompanySettingsPage from '../../pages/CompanySettingsPage.jsx';
import AdminWorkspaceModuleShell from '../../pages/AdminDashboard/AdminWorkspaceModuleShell.jsx';
import { useAdminWorkspaceShell } from '../../pages/AdminDashboard/AdminWorkspaceShellContext.jsx';

const mocks = vi.hoisted(() => ({ tabs: [], get: vi.fn(), post: vi.fn(), put: vi.fn(), openRoute: vi.fn() }));
vi.mock('../../utils/api', () => ({ default: { get: mocks.get, post: mocks.post, put: mocks.put } }));
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: { id: 1, roles: ['ROLE_SUPERADMIN'] } }) }));
vi.mock('../../context/LanguageContext.jsx', () => ({ useTranslation: () => ({ t: (_key, fallback) => fallback }) }));
vi.mock('../workspace/WorkspaceTabsContext.jsx', () => ({ useWorkspaceTabs: () => ({ allTabs: mocks.tabs, openRoute: mocks.openRoute, canHandleRoute: () => false }) }));
vi.mock('../Navbar.jsx', () => ({ default: () => useAdminWorkspaceShell() ? null : <nav aria-label="App navigation" /> }));

const endpoint = '/api/admin/company/payroll-configuration';
const tree = () => <MemoryRouter initialEntries={['/admin/company-settings']}><Routes>
  <Route element={<AdminWorkspaceModuleShell />}><Route path="/admin/company-settings" element={<CompanySettingsPage />} /></Route>
</Routes></MemoryRouter>;
const fill = (scope, values) => Object.entries(values).forEach(([label, value]) => fireEvent.change(scope.getByLabelText(label, { exact: true }), { target: { value } }));
const select = (scope, label, value) => userEvent.selectOptions(scope.getByLabelText(label, { exact: true }), value);
const click = (scope, name) => userEvent.click(scope.getByRole('button', { name, exact: true }));

beforeEach(() => {
  vi.clearAllMocks(); mocks.tabs = []; mocks.openRoute.mockReturnValue(true);
  mocks.get.mockImplementation(url => Promise.resolve({ data: url === endpoint ? { versions: [], employees: [{ id: 7, name: 'Anna Test' }] }
    : url === '/api/admin/company/settings' ? { holidayPreferences: [], customHolidaySelectionEnabled: false } : [] }));
  mocks.post.mockImplementation((url, payload) => {
    const version = { id: 10 + mocks.post.mock.calls.length, userId: payload.userId, effectiveFrom: payload.effectiveFrom,
      periodStart: payload.start, periodEnd: payload.end, source: payload.source, payrollStart: payload.payrollStart,
      parameters: payload.terms ? JSON.stringify(payload.terms) : undefined, ...payload };
    return Promise.resolve({ data: url.endsWith('/openings/corrections') ? { opening: { ...payload.opening, id: version.id, active: false } } : version });
  });
});

async function open(mode) {
  mocks.tabs = mode === 'new' ? [{ id: 'new', url: '/admin/dashboard-neu' }] : [{ id: 'old', url: '/admin/dashboard' }];
  const view = render(tree());
  await screen.findByRole('form', { name: 'Firmenversicherungen' });
  await screen.findByRole('form', { name: 'Lohn- und Steuerregeln' });
  expect(screen.queryByRole('complementary', { name: 'Arbeitsplatz-Navigation' }) !== null).toBe(mode === 'new');
  if (mode === 'new') {
    const sidebar = within(screen.getByRole('complementary', { name: 'Arbeitsplatz-Navigation' }));
    expect(sidebar.getByRole('link', { name: 'Firmeneinstellungen' })).toHaveAttribute('aria-current', 'page');
    expect(sidebar.getByRole('link', { name: 'Lohnabrechnungen verwalten' })).toHaveAttribute('href', '/admin/payslips');
  }
  return view;
}
async function periodForm() {
  await click(screen, 'Zusätzliche Monatsgrundlagen erfassen / anzeigen');
  return within(await screen.findByRole('form', { name: 'Zusätzliche Monatsgrundlagen' }));
}
async function basicPeriod(scope, start = '2026-03-01', end = '2026-03-31') {
  await select(scope, 'Mitarbeitende für Monatsgrundlagen', '7');
  fill(scope, { 'Beginn der Lohnperiode': start, 'Ende der Lohnperiode': end, 'Grundlage der Monatsdaten / Durchschnittsberechnung': 'Bestätigte synthetische Unterlagen' });
}

describe.each(['classic', 'new'])('Payroll parity in %s dashboard', mode => {
  it('exposes the real CH/DE, hourly and opening correction branches through the same settings route', async () => {
    await open(mode); const terms = within(screen.getByRole('form', { name: 'Lohn- und Steuerregeln' }));
    await select(terms, 'Schweizer Steuerpflicht', 'CH_SOURCE');
    expect(terms.getByLabelText('Quellensteuerkanton (z. B. ZH)')).toBeVisible();
    expect(terms.getByLabelText('Persönlicher Tarif (z. B. A0N)')).toBeVisible();
    await select(terms, 'Weitere Erwerbs- oder Ersatzeinkünfte', 'TOTAL_PERCENT');
    expect(terms.getByLabelText('Offengelegtes Gesamtpensum (%)')).toBeVisible();
    await select(terms, 'Weitere Erwerbs- oder Ersatzeinkünfte', 'UNKNOWN_TOTAL_PERCENT');
    expect(terms.getByLabelText('Eigenes Pensum für die Satzbestimmung (%)')).toBeVisible();
    expect(terms.queryByLabelText('Offengelegtes Gesamtpensum (%)')).not.toBeInTheDocument();
    await select(terms, 'Weitere Erwerbs- oder Ersatzeinkünfte', 'KNOWN_OTHER_INCOME');
    expect(terms.getByLabelText('Bekanntes weiteres periodisches Einkommen als Monatswert inkl. 13. Monatslohn-Anteil')).toBeVisible();
    await select(terms, 'Lohnart', 'HOURLY'); await select(terms, 'Ferien-/Abwesenheitsbezahlung im Stundenlohn', 'CASH_ALLOWANCE');
    expect(terms.getByRole('checkbox', { name: /laufende Ferienabgeltung/ })).toBeVisible();
    expect(terms.getByLabelText('Bezahlte Abwesenheiten im Anspruch auf den 13. Monatslohn')).toBeVisible();
    await select(terms, 'Abrechnungsland', 'DE'); await select(terms, '13. Monatslohn: Auszahlung gemäss Vertrag', 'NONE');
    for (const label of ['ELStAM-Steuerklasse', 'Elterneigenschaft in der Pflegeversicherung', 'Pflegeversicherung nach Sachsen-Regelung', 'Monatlicher ELStAM-Freibetrag (0 falls keiner)', 'Brutto früherer Arbeitgeber im Abrechnungsjahr (0 nur bei nachgewiesen keiner Vorbeschäftigung)']) expect(terms.getByLabelText(label)).toBeVisible();
    await select(terms, 'Weitere Erwerbs- oder Ersatzeinkünfte', 'DE_OTHER_EMPLOYER');
    expect(terms.getByLabelText('Dieses deutsche Arbeitsverhältnis')).toBeVisible();
    await click(screen, 'Eröffnungswerte erfassen / anzeigen'); const opening = within(await screen.findByRole('form', { name: 'Eröffnungswerte' }));
    await select(opening, 'Land der Vorperioden', 'DE'); await select(opening, 'Eröffnungsvorgang', 'CORRECTION');
    fill(opening, { 'Verrechnungsdatum der Eröffnungsberichtigung': '2027-01-31' });
    expect(opening.getByLabelText('Grund der Eröffnungsberichtigung')).toBeVisible();
    expect(opening.getByLabelText('Bereits belastete RV-/ALV-Basis · Vorperiode 1')).toBeVisible();
    expect(opening.getByRole('checkbox', { name: /Bruttolöhne waren bereits/ })).toBeVisible();
    expect(opening.getByRole('checkbox', { name: /Lohnsteuerbescheinigung wurde noch nicht/ })).toBeVisible();
    expect(opening.getByRole('checkbox', { name: /deutsche Jahresausgleich ist zulässig/ })).toBeVisible();
  });

  it('saves insurer pools and personal pension values from the real forms', async () => {
    await open(mode); const insurance = within(screen.getByRole('form', { name: 'Firmenversicherungen' }));
    fill(insurance, { 'Gültig ab': '2026-01-01', 'Grundlage / Begründung': 'Police synthetisch', 'BU · Arbeitgeber (%)': '1', 'NBU · Arbeitnehmer (%)': '2', 'KTG · Arbeitnehmer (%)': '0.5', 'KTG · Arbeitgeber (%)': '0.5', 'FAK · Arbeitgeber (%)': '1.2', 'FAK · Arbeitnehmer (%)': '0', 'AHV-Verwaltungskosten (auf AHV/IV/EO-Gesamtbeitrag) (%)': '0.1', 'KTG-Jahreslohngrenze (CHF; 0 = vertraglich unbeschränkt)': '148200', 'KTG-Abrechnungskreis bei getrenntem Vertrag (optional)': 'K-2026', 'UVG-Versicherer-/Codekreis bei getrenntem Vertrag (optional)': 'U-2026' });
    fill(insurance, { 'KTG-Vertragsbeginn': '2026-01-01', 'KTG-Vertragsende': '2026-12-31', 'UVG-Deckungsbeginn': '2026-01-01', 'UVG-Deckungsende': '2026-12-31' });
    await click(insurance, 'Versicherungsversion anlegen');
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(`${endpoint}/insurance`, expect.objectContaining({ uvgBuRate: '0.01000000', uvgNbuRate: '0.02000000', ktgPool: { key: 'K-2026', from: '2026-01-01', through: '2026-12-31' }, uvgPool: { key: 'U-2026', from: '2026-01-01', through: '2026-12-31' } })));
    const pension = within(screen.getByRole('form', { name: 'Persönliche BVG-Beiträge' })); await select(pension, 'Mitarbeitende', '7');
    fill(pension, { 'Gültig ab': '2026-01-01', 'Grundlage / Begründung': 'Vorsorgebestätigung', 'BVG Arbeitnehmer (CHF / Monat)': '100', 'BVG Arbeitgeber (CHF / Monat)': '150' }); await click(pension, 'BVG-Version anlegen');
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(`${endpoint}/pension`, expect.objectContaining({ userId: 7, bvgEmployee: '100', bvgEmployer: '150' })));
  });

  it('submits real dated Swiss and German payroll terms with their own conditional fields', async () => {
    await open(mode); const form = within(screen.getByRole('form', { name: 'Lohn- und Steuerregeln' }));
    const commonTerms = async () => {
      await select(form, 'Mitarbeitende für Lohnregeln', '7');
      fill(form, { 'Lohnregeln gültig ab': '2026-01-01', 'Vertrag / Steuergrundlage': 'Bestätigter synthetischer Vertrag', 'Vertraglicher Monatslohn (für das tatsächliche Pensum)': '5000', 'Vertragliche Wochenstunden': '40', 'Grundansatz pro ausbezahlter Überstunde': '30', 'Vereinbarter Überstundenzuschlag (%)': '25', 'Geburtsdatum für Beiträge': '1990-01-01', 'Eintrittsdatum für die Lohnabrechnung': '2026-01-01' });
      await select(form, 'Vertragliche Lohnkürzung im Teilmonat', 'CALENDAR_DAYS'); await select(form, 'BVG im Teilmonat gemäss Pensionskasse', 'FULL'); await select(form, '13. Monatslohn: Auszahlung gemäss Vertrag', 'NONE');
    };
    await commonTerms();
    await select(form, 'Gesetzliche Wochenhöchstzeit', '45'); await select(form, 'Schweizer Steuerpflicht', 'CH_SOURCE'); fill(form, { 'Quellensteuerkanton (z. B. ZH)': 'VD', 'Persönlicher Tarif (z. B. A0N)': 'A0N' });
    await userEvent.click(form.getByRole('checkbox', { name: /Regelmässige monatliche Zahlung/ })); await click(form, 'Lohnregel als neue Version speichern');
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(`${endpoint}/terms`, expect.objectContaining({ terms: expect.objectContaining({ country: 'CH', taxMode: 'CH_SOURCE', canton: 'VD', tariffCode: 'A0N', weeklyHours: '40', overtimePremiumRate: '0.250000' }) })));
    await commonTerms(); await select(form, 'Abrechnungsland', 'DE'); await select(form, 'Deutscher Versicherungsstatus', 'DE_STANDARD'); await select(form, 'ELStAM-Steuerklasse', '1'); await select(form, 'Kirchensteuer (%)', '0'); await select(form, 'Elterneigenschaft in der Pflegeversicherung', 'false'); await select(form, 'Pflegeversicherung nach Sachsen-Regelung', 'false');
    fill(form, { 'ELStAM-Kinderfreibeträge': '0', 'Voller Zusatzbeitrag der Krankenkasse (%)': '2.9', 'Berücksichtigungsfähige Kinder unter 25': '0', 'Monatlicher ELStAM-Freibetrag (0 falls keiner)': '0', 'Monatlicher ELStAM-Hinzurechnungsbetrag (0 falls keiner)': '0', 'ELStAM-Faktor (1 ohne Faktorverfahren)': '1', 'U1-Umlage (%) · 0 bei Befreiung': '0', 'U2-Umlage (%)': '0', 'Insolvenzgeldumlage (%) · 0 bei Befreiung': '0.15', 'Brutto früherer Arbeitgeber im Abrechnungsjahr (0 nur bei nachgewiesen keiner Vorbeschäftigung)': '0' });
    await userEvent.click(form.getByRole('checkbox', { name: /Regelmässige monatliche Zahlung/ }));
    await click(form, 'Lohnregel als neue Version speichern');
    await waitFor(() => expect(mocks.post).toHaveBeenLastCalledWith(`${endpoint}/terms`, expect.objectContaining({ terms: expect.objectContaining({ country: 'DE', taxMode: 'DE_STANDARD', taxClass: 1, healthAdditionalRate: '0.029000', parent: false, saxony: false, contract: expect.objectContaining({ germanPreviousEmploymentGross: '0' }) }) })));
  });

  it('saves explicit 2025 originals and separately dated 2026 arrears without losing their inputs', async () => {
    await open(mode); const form = await periodForm(); await basicPeriod(form, '2025-12-01', '2025-12-31'); await select(form, 'Land der Altgrundlagen 2025', 'CH');
    expect(form.getByRole('button', { name: 'Nachzahlung hinzufügen' })).toBeDisabled();
    fill(form, { 'Tatsächlicher Grundlohn 2025': '5000', 'Tatsächliche Zuschläge 2025': '0', 'Tatsächlich bezahlte Überstunden 2025': '0', 'Tatsächlich bezahlter 13. Monatslohn 2025': '0', 'Anspruchsbasis des 13. Monatslohns 2025': '0', 'Tatsächlich abgezogene Lohn-/Quellensteuer 2025': '287.50', 'Belegte Versicherungstage 2025': '30', 'Belegte ALV-/UVG-Basis 2025': '5000', 'Belegte KTG-Basis 2025': '5000', 'Vertragliche KTG-Jahreslohngrenze 2025 (0 = unbeschränkt)': '0' });
    await click(form, 'Ursprüngliche Steuerzuordnung hinzufügen'); fill(form, { 'Kanton der ursprünglichen Steuer 1': 'zh', 'Beginn des ursprünglichen Kantonsabschnitts 1': '2025-12-01', 'Ursprünglicher Steuerabzug / Erstattung 1': '287.50' });
    await userEvent.click(form.getByRole('checkbox', { name: /Die Daten enthalten/ })); await click(form, 'Monatsgrundlagen als neue Version speichern');
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(`${endpoint}/period-inputs`, expect.objectContaining({ data: expect.objectContaining({ historicalBaseline: expect.objectContaining({ base: '5000', withholding: '287.50', taxAllocations: [{ canton: 'ZH', from: '2025-12-01', amount: '287.50' }] }) }) })));
    await basicPeriod(form); await click(form, 'Nachzahlung hinzufügen');
    fill(form, { 'Eindeutige Zahlungsreferenz 1': 'OLD-2025-01', 'Arbeitsperiode ab · Nachzahlung 1': '2025-12-01', 'Arbeitsperiode bis · Nachzahlung 1': '2025-12-31', 'Tatsächlicher Zufluss · Nachzahlung 1': '2026-03-15', 'Rechtsanspruch entstanden am · Nachzahlung 1': '2025-12-31', 'Vollständige Bruttozahlung 1': '500', 'BVG-Zusatz Arbeitnehmer · Nachzahlung 1': '0', 'BVG-Zusatz Arbeitgeber · Nachzahlung 1': '0' });
    await select(form, 'Art der Nachzahlung 1', 'RETROACTIVE_RAISE'); expect(form.getByText(/tatsächliche Abschluss der rückwirkenden Vereinbarung/)).toBeVisible();
    await select(form, 'Art der Nachzahlung 1', 'ONE_OFF'); await select(form, 'Art der Nachzahlung 1', 'REGULAR_ARREARS');
    await userEvent.click(form.getByRole('checkbox', { name: /Die vollständige Zahlung samt/ })); await click(form, 'Monatsgrundlagen als neue Version speichern');
    await waitFor(() => expect(mocks.post).toHaveBeenLastCalledWith(`${endpoint}/period-inputs`, expect.objectContaining({ start: '2026-03-01', data: expect.objectContaining({ payments: [expect.objectContaining({ reference: 'OLD-2025-01', kind: 'REGULAR_ARREARS', earnedFrom: '2025-12-01', receivedOn: '2026-03-15', bvgEmployeeExtra: '0', bvgEmployerExtra: '0', thirteenthSettled: true })] }) })));
    expect(mocks.post.mock.calls.at(-1)[1].data).not.toHaveProperty('historicalBaseline');
  });

  it('saves original and revised coverage sections plus evidenced German prior-year and concurrent-employment fields', async () => {
    await open(mode); const form = await periodForm(); await basicPeriod(form, '2026-01-01', '2026-01-31');
    await click(form, 'Versicherungsabschnitt hinzufügen'); await click(form, 'Ursprünglichen Versicherungsabschnitt hinzufügen');
    fill(form, { 'Deckungsbeginn · Abschnitt 1': '2026-01-01', 'Deckungsende · Abschnitt 1': '2026-01-31', 'SV-Bruttolohn · Abschnitt 1': '5500', 'BVG Arbeitnehmer · Abschnitt 1': '100', 'BVG Arbeitgeber · Abschnitt 1': '150', 'Ursprünglicher Deckungsbeginn 1': '2026-01-01', 'Ursprüngliches Deckungsende 1': '2026-01-31', 'Ursprüngliches SV-Brutto 1': '5000', 'Ursprüngliches BVG Arbeitnehmer 1': '100', 'Ursprüngliches BVG Arbeitgeber 1': '150' });
    await userEvent.click(form.getByRole('checkbox', { name: /Die Daten enthalten/ })); await click(form, 'Monatsgrundlagen als neue Version speichern');
    await waitFor(() => expect(mocks.post).toHaveBeenLastCalledWith(`${endpoint}/period-inputs`, expect.objectContaining({ data: expect.objectContaining({ swissInsuranceAllocations: [{ from: '2026-01-01', through: '2026-01-31', gross: '5500', pensionEmployee: '100', pensionEmployer: '150' }], historicalInsuranceAllocations: [{ from: '2026-01-01', through: '2026-01-31', gross: '5000', pensionEmployee: '100', pensionEmployer: '150' }] }) })));
    await click(form, 'Versicherungsabschnitt 1 entfernen'); await click(form, 'Ursprünglichen Abschnitt 1 entfernen');
    await select(form, 'Weitere Monatsgrundlagen', 'DE'); await click(form, 'Arbeitgeber mit abweichenden SV-Daten hinzufügen');
    fill(form, { 'Eindeutige Arbeitgeberbezeichnung · Arbeitgeber 1': 'Arbeitgeber B', 'SV-Beginn · Arbeitgeber 1': '2026-01-16', 'SV-Ende · Arbeitgeber 1': '2026-01-31', 'Tatsächliches RV-/ALV-Entgelt · Arbeitgeber 1': '2000', 'Tatsächliches KV-/PV-Entgelt · Arbeitgeber 1': '2000' });
    await userEvent.click(form.getByRole('checkbox', { name: /Einzugsstellenmeldung bestätigt/ })); await userEvent.click(form.getByRole('checkbox', { name: /Belegte reguläre SV-Grundlagen 2025/ }));
    fill(form, { 'Letzter SV-Zuordnungstag 2025': '2025-12-31', 'Belegte SV-Tage 2025': '30', 'Bereits belegte RV-/ALV-Basis 2025': '5000', 'Bereits belegte KV-/PV-Basis 2025': '5000', 'Voller Krankenkassen-Zusatzbeitrag am Zuordnungstag 2025 (%)': '2.9', 'Berücksichtigungsfähige Kinder unter 25 am Zuordnungstag 2025': '0', 'Beleg der Vorjahres-SV': 'Bestätigtes ursprüngliches SV-Lohnkonto' });
    await select(form, 'Elterneigenschaft am Zuordnungstag 2025', 'false'); await select(form, 'Sachsen-Regelung am Zuordnungstag 2025', 'false');
    fill(form, { 'Bestätigte eigene RV-/ALV-Einmalzahlungsbasis 2025 bei Mehrfachbeschäftigung oder ursprünglichem Eröffnungsbezug': '0', 'Bestätigte eigene KV-/PV-Einmalzahlungsbasis 2025 bei Mehrfachbeschäftigung oder ursprünglichem Eröffnungsbezug': '0' });
    await userEvent.click(form.getByRole('checkbox', { name: /Die Angaben entsprechen dem belegten/ })); await click(form, 'Monatsgrundlagen als neue Version speichern');
    await waitFor(() => expect(mocks.post).toHaveBeenLastCalledWith(`${endpoint}/period-inputs`, expect.objectContaining({ data: expect.objectContaining({ germanConcurrentIncome: expect.objectContaining({ otherPensionGross: null, employments: [{ employer: 'Arbeitgeber B', from: '2026-01-16', through: '2026-01-31', pensionGross: '2000', healthGross: '2000' }] }), germanPriorYearSocial: expect.objectContaining({ insuranceDays: 30, healthAdditionalRate: '0.02900000', parent: false, saxony: false, confirmed: true }) }) })));
  });

  it('saves a complete opening and submits a distinct used-opening correction', async () => {
    await open(mode); await click(screen, 'Eröffnungswerte erfassen / anzeigen'); const form = within(await screen.findByRole('form', { name: 'Eröffnungswerte' }));
    await select(form, 'Mitarbeitende für Eröffnungswerte', '7');
    fill(form, { 'Erste neue Lohnperiode ab': '2026-02-01', 'Grundlage der Eröffnungswerte': 'Bestätigter Januarabschluss', 'Periodischer Grundlohn inkl. bezahlter Abwesenheiten/Zuschläge · Vorperiode 1': '5000', 'Überstundenzuschläge · Vorperiode 1': '0', 'Überstundenauszahlungen · Vorperiode 1': '0', 'Bereits bezahlter 13. Monatslohn · Vorperiode 1': '0', 'Anspruchsberechtigte Basis für den 13. Monatslohn · Vorperiode 1': '5000', 'Bereits abgezogene Quellen-/Lohnsteuer (Erstattung negativ) · Vorperiode 1': '400', 'Bereits belastete ALV-/UVG-Basis · Vorperiode 1': '5000', 'Bereits belastete KTG-Basis · Vorperiode 1': '5000', 'Vertragliche KTG-Jahreslohngrenze (0 = unbeschränkt) · Vorperiode 1': '0', 'Versicherungstage · Vorperiode 1': '30' });
    await userEvent.click(form.getByRole('checkbox', { name: /Vorperioden sind vollständig/ })); await click(form, 'Eröffnungswerte als neue Version speichern');
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(`${endpoint}/openings`, expect.objectContaining({ payrollStart: '2026-02-01', periods: [expect.objectContaining({ base: '5000', withholding: '400', insuranceDays: 30 })] })));
    await select(form, 'Eröffnungsvorgang', 'CORRECTION'); fill(form, { 'Grund der Eröffnungsberichtigung': 'Belegten ursprünglichen Steuerabzug berichtigt', 'Verrechnungsdatum der Eröffnungsberichtigung': '2026-03-15', 'Bereits abgezogene Quellen-/Lohnsteuer (Erstattung negativ) · Vorperiode 1': '300' });
    await click(form, 'Eröffnungsberichtigung mit Korrekturlauf erstellen');
    await waitFor(() => expect(mocks.post).toHaveBeenLastCalledWith(`${endpoint}/openings/corrections`, expect.objectContaining({ opening: expect.objectContaining({ periods: [expect.objectContaining({ withholding: '300' })] }), correction: expect.objectContaining({ reason: 'Belegten ursprünglichen Steuerabzug berichtigt', payoutDate: '2026-03-15' }) })));
    expect(await screen.findByText(/Wartet auf vollständige Korrekturfreigabe/)).toBeVisible();
  });
});

it('retains actual unsaved payroll drafts and expanded sections when changing dashboard shells', async () => {
  const view = await open('classic'); const terms = within(screen.getByRole('form', { name: 'Lohn- und Steuerregeln' }));
  fill(terms, { 'Vertrag / Steuergrundlage': 'Noch nicht gespeicherter Vertrag', 'Vertragliche Wochenstunden': '14.025' });
  await click(screen, 'Eröffnungswerte erfassen / anzeigen'); const opening = within(await screen.findByRole('form', { name: 'Eröffnungswerte' })); fill(opening, { 'Grundlage der Eröffnungswerte': 'Noch nicht gespeicherte Eröffnung' });
  const period = await periodForm(); await basicPeriod(period); await click(period, 'Nachzahlung hinzufügen'); fill(period, { 'Eindeutige Zahlungsreferenz 1': 'UNSAVED-ARREAR', 'Vollständige Bruttozahlung 1': '125.50' });
  for (const tabs of [[{ id: 'new', url: '/admin/dashboard-neu' }], [{ id: 'old', url: '/admin/dashboard' }]]) {
    mocks.tabs = tabs; view.rerender(tree());
    expect(screen.getByLabelText('Vertrag / Steuergrundlage')).toHaveValue('Noch nicht gespeicherter Vertrag');
    expect(screen.getByLabelText('Vertragliche Wochenstunden')).toHaveValue(14.025);
    expect(screen.getByLabelText('Grundlage der Eröffnungswerte')).toHaveValue('Noch nicht gespeicherte Eröffnung');
    expect(screen.getByLabelText('Eindeutige Zahlungsreferenz 1')).toHaveValue('UNSAVED-ARREAR');
    expect(screen.getByLabelText('Vollständige Bruttozahlung 1')).toHaveValue(125.5);
  }
  expect(mocks.post).not.toHaveBeenCalled();
});
