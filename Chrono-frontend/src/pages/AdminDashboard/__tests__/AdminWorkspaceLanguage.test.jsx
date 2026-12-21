import { useContext } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageContext, LanguageProvider } from '../../../context/LanguageContext.jsx';
import { adminWorkspaceTranslations } from '../../../context/adminWorkspaceTranslations.js';
import { AdminWorkspaceHeader, AdminWorkspaceSidebar } from '../AdminWorkspaceChrome.jsx';
import AdminWorkspaceOverview, { workspaceIssueLabel } from '../AdminWorkspaceOverview.jsx';
import AdminWorkspaceRequests from '../AdminWorkspaceRequests.jsx';
import AdminWorkspaceEmployees from '../AdminWorkspaceEmployees.jsx';

const api = vi.hoisted(() => ({ get: vi.fn(), delete: vi.fn() }));
vi.mock('../../../utils/api', () => ({ default: api }));
const workspaceSources = import.meta.glob('../*.{js,jsx}', { query: '?raw', import: 'default', eager: true });

const admin = { id: 1, username: 'admin', roles: ['ROLE_SUPERADMIN'] };
const users = [{ username: 'anna', firstName: 'Anna', lastName: 'Test', departmentName: 'Team A' }];
const correction = { id: 7, username: 'anna', requestDate: '2026-11-24',
  originalTimestamp: '2026-11-24T16:00:00', desiredTimestamp: '2026-11-24T16:15:00',
  originalPunchType: 'ENDE', desiredPunchType: 'ENDE', approved: false, denied: false };
const vacation = { id: 8, username: 'anna', startDate: '2026-12-01', endDate: '2026-12-02', approved: false, denied: false };

function Translate({ children }) {
  const { t, setLanguage } = useContext(LanguageContext);
  return <><button onClick={() => setLanguage('en')}>Switch to English</button>
    <button onClick={() => setLanguage('de')}>Auf Deutsch wechseln</button>{children(t)}</>;
}
const mount = children => render(<MemoryRouter><LanguageProvider><Translate>{children}</Translate></LanguageProvider></MemoryRouter>);
const switchToEnglish = () => fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
const switchToGerman = () => fireEvent.click(screen.getByRole('button', { name: 'Auf Deutsch wechseln' }));
const readTranslation = (language, key) => key.split('.').reduce((value, part) => value?.[part], adminWorkspaceTranslations[language]);

beforeEach(() => {
  api.get.mockReset().mockResolvedValue({ data: 12 });
  api.delete.mockReset();
  localStorage.clear();
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); delete HTMLElement.prototype.scrollIntoView; vi.restoreAllMocks(); });

describe('new admin workspace language switching', () => {
  it('registers every workspace translation used by the real components in both languages', () => {
    const usedKeys = new Set();
    const sharedKeys = new Set();
    for (const [file, source] of Object.entries(workspaceSources)) {
      for (const match of source.matchAll(/\bt\(\s*['"](adminWorkspace(?:Requests)?\.[^'"]+)['"]/g)) usedKeys.add(match[1]);
      if (/\/AdminWorkspace[^/]+\.jsx$/.test(file)) {
        for (const match of source.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)) sharedKeys.add(match[1]);
      }
    }
    // These issue labels use a dynamic key selected from the actual issue type.
    const issueTypes = ['missing', 'incomplete', 'incomplete_work_end_missing', 'incomplete_duplicate_punch_times',
      'auto_completed', 'auto_completed_uncorrected', 'auto_completed_incomplete_uncorrected',
      'holiday_pending_decision', 'weekly_delta_unusual', 'unknown-type'];
    mount(t => <><output data-testid="translations">{JSON.stringify([...usedKeys].map(key => [key, t(key, 'MISSING TRANSLATION')]))}</output>
      <output data-testid="shared-translations">{JSON.stringify([...sharedKeys].map(key => [key, t(key, 'MISSING TRANSLATION')]))}</output>
      <output data-testid="issues">{JSON.stringify(issueTypes.map(type => workspaceIssueLabel(type, t)))}</output></>);
    expect(usedKeys.size).toBeGreaterThan(200);
    for (const language of ['de', 'en']) {
      if (language === 'en') switchToEnglish();
      const values = JSON.parse(screen.getByTestId('translations').textContent);
      for (const [key, value] of values) {
        expect(readTranslation(language, key), `${language}: ${key}`).toEqual(expect.any(String));
        expect(value, `${language}: ${key}`).toBe(readTranslation(language, key));
        expect(value).not.toBe('MISSING TRANSLATION');
      }
      const missingShared = JSON.parse(screen.getByTestId('shared-translations').textContent).filter(([, value]) => value === 'MISSING TRANSLATION');
      expect(missingShared, `${language}: untranslated shared labels used by workspace components`).toEqual([]);
      const labels = JSON.parse(screen.getByTestId('issues').textContent);
      expect(labels[2]).toBe(language === 'de' ? 'Arbeitsende fehlt' : 'Work end is missing');
      expect(labels[7]).toBe(language === 'de' ? 'Feiertagsentscheidung offen' : 'Public holiday decision pending');
      expect(labels.at(-1)).toBe(language === 'de' ? 'Zeiteinträge prüfen' : 'Review time entries');
    }
  });

  it('translates the actual header, sidebar and module search without losing the search value', () => {
    mount(t => <><AdminWorkspaceSidebar t={t} currentUser={admin} activeTab="overview"
      tabs={[{ id: 'overview', label: t('adminDashboard.tabs.overview') }, { id: 'employees', label: t('adminWorkspace.employees') }]}
      onOpenTab={vi.fn()} /><AdminWorkspaceHeader t={t} activeTab="overview" canManage onCreateVacation={vi.fn()} /></>);
    expect(screen.getByRole('heading', { name: 'Arbeitsübersicht' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Bereich suchen' }), { target: { value: 'abc-no-section' } });
    expect(screen.getByText('Kein passender Bereich')).toBeInTheDocument();
    switchToEnglish();
    expect(screen.getByRole('heading', { name: 'Work overview' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Workspace navigation' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add leave' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quick access & more' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Find a section' })).toHaveValue('abc-no-section');
    expect(screen.getByText('No matching section')).toBeInTheDocument();
    switchToGerman();
    expect(screen.getByRole('heading', { name: 'Arbeitsübersicht' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Bereich suchen' })).toHaveValue('abc-no-section');
  });

  it('translates request decisions, filters and leave balances while retaining the entered decision comment', async () => {
    mount(t => <AdminWorkspaceRequests t={t} currentUser={admin} users={users}
      allVacations={[vacation]} allCorrections={[correction]} allSickLeaves={[]}
      onApproveVacation={vi.fn()} onDenyVacation={vi.fn()} onApproveCorrection={vi.fn()} onDenyCorrection={vi.fn()}
      onEmployeeFilterChange={vi.fn()} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Kommentar zur Entscheidung' }), { target: { value: 'Notiz bleibt erhalten' } });
    switchToEnglish();
    expect(screen.getByRole('heading', { name: 'Request centre' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Request type' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Decision comment' })).toHaveValue('Notiz bleibt erhalten');
    expect(screen.getByRole('button', { name: 'Approve', exact: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'More filters', exact: true }));
    expect(screen.getByRole('combobox', { name: 'Date basis' })).toBeInTheDocument();
    expect(screen.getByText('Related corrections remain visible as a complete group.', { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next request', exact: true }));
    const balance = screen.getByRole('region', { name: 'Leave balance' });
    await waitFor(() => expect(within(balance).getByText('days available', { exact: false })).toBeInTheDocument());
    expect(within(balance).getByText('Approved leave is included. Pending requests have not yet been deducted.')).toBeInTheDocument();
    switchToGerman();
    expect(screen.getByRole('heading', { name: 'Antragscenter' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Urlaubskonto' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Vorheriger Antrag' }));
    expect(screen.getByRole('textbox', { name: 'Kommentar zur Entscheidung' })).toHaveValue('Notiz bleibt erhalten');
  });

  it('translates stale-data warnings and employee actions using the real provider', () => {
    mount(t => <><AdminWorkspaceOverview t={t} currentUser={admin} users={users}
      issueRows={[]} loadError="API offline" loading={false} initialLoading={false} onRetry={vi.fn()} />
      <AdminWorkspaceEmployees t={t} users={users} issueRows={null} balances={[]} vacations={[]} corrections={[]} sickLeaves={[]}
        loading={false} loadError="API offline" onOpenEmployee={vi.fn()} onOpenTime={vi.fn()} /></>);
    switchToEnglish();
    expect(screen.getByText('The overview is currently out of date')).toBeInTheDocument();
    expect(screen.getByText('The data could not be fully refreshed. Decisions are blocked until it has been refreshed.')).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Find employees' })).toBeInTheDocument();
    expect(screen.getByText('The data has not been fully refreshed. The information shown may be out of date.')).toBeInTheDocument();
    expect(screen.getByText('Loading time review …')).toBeInTheDocument();
    expect(screen.queryByText('Keine Zeitprobleme')).not.toBeInTheDocument();
  });
});
