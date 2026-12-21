import { useContext, useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../../../context/AuthContext.jsx';
import { LanguageContext, LanguageProvider } from '../../../context/LanguageContext.jsx';
import { WorkspaceTabsProvider, useWorkspaceTabs } from '../WorkspaceTabsContext.jsx';
import WorkspaceRouteViews from '../WorkspaceRouteViews.jsx';
import WorkspaceTabStrip from '../WorkspaceTabStrip.jsx';

vi.mock('../../../components/Navbar.jsx', () => ({ default: () => null }));
vi.mock('../../../utils/api.js', () => ({ default: {
    get: vi.fn().mockResolvedValue({ data: { revision: 0, payload: { tabs: [] } } }),
    put: vi.fn().mockImplementation((_url, body) => Promise.resolve({ data: body })),
} }));

const admin = { id: 7, username: 'language-admin', roles: ['ROLE_ADMIN'], companyId: 20,
    companyFeatureKeys: ['payroll'], pagePermissions: { adminDashboard: 'MANAGE', adminPayslips: 'VIEW' } };

function DraftPage() {
    const [draft, setDraft] = useState('');
    return <label>Draft<input value={draft} onChange={event => setDraft(event.target.value)} /></label>;
}

function Harness() {
    const { setLanguage } = useContext(LanguageContext);
    const workspace = useWorkspaceTabs();
    const location = useLocation();
    return <>
        <button onClick={() => setLanguage('en')}>English</button>
        <button onClick={() => setLanguage('de')}>Deutsch</button>
        <button onClick={() => workspace.openRoute('/admin/payslips', { forceNew: true })}>Open payroll tab</button>
        <output data-testid="localized-workspace">{JSON.stringify({
            activeId: workspace.activeTabId, url: `${location.pathname}${location.search}`,
            tabs: workspace.allTabs.map(({ id, title, url, pinned }) => ({ id, title, url, pinned })),
        })}</output>
        <WorkspaceTabStrip />
        <WorkspaceRouteViews>
            <Route path="/admin/dashboard-neu" element={<DraftPage />} />
            <Route path="/admin/payslips" element={<DraftPage />} />
        </WorkspaceRouteViews>
    </>;
}

beforeEach(() => {
    sessionStorage.clear();
    window.scrollTo = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
});

it('translates active and inactive real tabs on language switch without changing identities, routes or cached drafts', async () => {
    render(<MemoryRouter initialEntries={['/admin/dashboard-neu?tab=calendar']}>
        <AuthContext.Provider value={{ authToken: 'test-token', currentUser: admin }}>
            <LanguageProvider><WorkspaceTabsProvider><Harness /></WorkspaceTabsProvider></LanguageProvider>
        </AuthContext.Provider>
    </MemoryRouter>);
    const state = () => JSON.parse(screen.getByTestId('localized-workspace').textContent);
    await screen.findByRole('tab', { name: 'Neues Dashboard · Kalender' });
    const calendarInput = screen.getByRole('textbox', { name: 'Draft' });
    fireEvent.change(calendarInput, { target: { value: 'Calendar draft stays' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open payroll tab' }));
    await screen.findByRole('tab', { name: 'Lohnabrechnungen verwalten' });
    const payrollInput = screen.getByRole('textbox', { name: 'Draft' });
    fireEvent.change(payrollInput, { target: { value: 'Payroll draft stays' } });
    const before = state();

    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    await screen.findByRole('tab', { name: 'New dashboard · Calendar' });
    expect(screen.getByRole('tab', { name: 'Manage payslips' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(payrollInput);
    expect(payrollInput).toHaveValue('Payroll draft stays');
    expect(state().activeId).toBe(before.activeId);
    expect(state().url).toBe(before.url);
    expect(state().tabs.map(({ id, url, pinned }) => ({ id, url, pinned })))
        .toEqual(before.tabs.map(({ id, url, pinned }) => ({ id, url, pinned })));

    fireEvent.click(screen.getByRole('tab', { name: 'New dashboard · Calendar' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(calendarInput));
    expect(calendarInput).toHaveValue('Calendar draft stays');
    fireEvent.click(screen.getByRole('button', { name: 'Deutsch' }));
    await screen.findByRole('tab', { name: 'Neues Dashboard · Kalender' });
    expect(screen.getByRole('tab', { name: 'Lohnabrechnungen verwalten' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(calendarInput);
    expect(calendarInput).toHaveValue('Calendar draft stays');
});
