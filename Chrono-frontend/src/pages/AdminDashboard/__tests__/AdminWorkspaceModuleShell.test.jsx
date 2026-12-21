import { act, render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminWorkspaceModuleShell from '../AdminWorkspaceModuleShell.jsx';
import { AdminWorkspaceSidebar } from '../AdminWorkspaceChrome.jsx';
import { AdminWorkspaceShortcutsProvider } from '../AdminWorkspaceShortcuts.jsx';
import { useAdminWorkspaceShell } from '../AdminWorkspaceShellContext.jsx';
import api from '../../../utils/api.js';

const mocks = vi.hoisted(() => ({ user: null, tabs: [], openRoute: vi.fn() }));
vi.mock('../../../context/AuthContext.jsx', () => ({ useAuth: () => ({ currentUser: mocks.user }) }));
vi.mock('../../../context/LanguageContext.jsx', () => ({ useTranslation: () => ({ t: (_key, fallback) => fallback }) }));
vi.mock('../../../components/workspace/WorkspaceTabsContext.jsx', () => ({ useWorkspaceTabs: () => ({
    allTabs: mocks.tabs, openRoute: mocks.openRoute, canHandleRoute: () => false,
}) }));
vi.mock('../../../components/Navbar.jsx', () => ({ default: () => useAdminWorkspaceShell() ? null : <nav aria-label="App navigation" /> }));
vi.mock('../../../utils/api.js', () => ({ default: { get: vi.fn(), put: vi.fn() } }));

function Module() {
    const location = useLocation();
    const [draft, setDraft] = useState('');
    return <><MockNavbar /><h1>Module content</h1><output>{location.pathname}</output>
        <input aria-label="Module draft" value={draft} onChange={event => setDraft(event.target.value)} /></>;
}
function MockNavbar() {
    return useAdminWorkspaceShell() ? null : <nav aria-label="App navigation" />;
}
const moduleTree = () => <MemoryRouter initialEntries={['/admin/schedule']}>
    <Routes><Route element={<AdminWorkspaceModuleShell />}>
        <Route path="/admin/schedule" element={<Module />} />
    </Route></Routes>
</MemoryRouter>;
const renderModule = () => render(moduleTree());

beforeEach(() => {
    mocks.user = { roles: ['ROLE_SUPERADMIN'] };
    mocks.tabs = [{ id: 'new', url: '/admin/dashboard-neu?tab=calendar' }];
    mocks.openRoute.mockReset().mockReturnValue(true);
    window.localStorage.clear();
    api.get.mockReset().mockRejectedValue(new Error('Offline'));
    api.put.mockReset().mockRejectedValue(new Error('Offline'));
});

describe('Shared admin workspace navigation', () => {
    it('keeps navigation when the same workspace tab has moved to a module and filters the page list', () => {
        mocks.tabs = [{ id: 'new', url: '/admin/schedule', navigationRoot: '/admin/dashboard-neu' }];
        renderModule();
        const sidebar = screen.getByRole('complementary', { name: 'Arbeitsplatz-Navigation' });
        fireEvent.change(within(sidebar).getByRole('searchbox', { name: 'Bereich suchen' }), { target: { value: 'Meine Daten' } });
        expect(within(sidebar).getByRole('link', { name: 'Meine Daten' })).toBeInTheDocument();
        expect(within(sidebar).queryByRole('link', { name: 'Dienstplan' })).not.toBeInTheDocument();
        expect(within(sidebar).getByRole('button', { name: 'Kalender' })).toBeInTheDocument();
    });

    it('keeps canonical module routes and one app navbar while showing the shared sidebar', () => {
        renderModule();
        expect(screen.getAllByRole('navigation', { name: 'App navigation' })).toHaveLength(1);
        expect(screen.getByText('/admin/schedule')).toBeInTheDocument();
        const sidebar = screen.getByRole('complementary', { name: 'Arbeitsplatz-Navigation' });
        expect(within(sidebar).getByRole('link', { name: 'Dienstplan' })).toHaveAttribute('aria-current', 'page');
        expect(within(sidebar).getByRole('link', { name: 'Firmenverwaltung' })).toBeInTheDocument();
        expect(within(sidebar).getByRole('link', { name: 'Meine Daten' })).toBeInTheDocument();
        fireEvent.click(within(sidebar).getByRole('button', { name: 'Kalender' }));
        expect(mocks.openRoute).toHaveBeenCalledWith('/admin/dashboard-neu?tab=calendar', { restoreDashboardView: true });
    });

    it('retains the existing module presentation without an open new dashboard', () => {
        mocks.tabs = [{ id: 'old', url: '/admin/dashboard' }];
        renderModule();
        expect(screen.queryByRole('complementary', { name: 'Arbeitsplatz-Navigation' })).not.toBeInTheDocument();
        expect(screen.getByRole('navigation', { name: 'App navigation' })).toBeInTheDocument();
    });

    it('does not enable the new shell from a stale tab without shared dashboard access', () => {
        mocks.user = { roles: ['ROLE_ADMIN'], pagePermissions: { adminDashboardWorkspace: 'MANAGE', adminSchedule: 'MANAGE' }, companyFeatureKeys: ['roster'] };
        renderModule();
        expect(screen.queryByRole('complementary', { name: 'Arbeitsplatz-Navigation' })).not.toBeInTheDocument();
    });

    it('keeps the new shell for an authorized ordinary admin with inherited dashboard permission', () => {
        mocks.user = { roles: ['ROLE_ADMIN'], pagePermissions: { adminDashboard: 'VIEW', adminSchedule: 'VIEW' }, companyFeatureKeys: ['roster'] };
        renderModule();
        expect(screen.getByRole('complementary', { name: 'Arbeitsplatz-Navigation' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Dienstplan' })).toHaveAttribute('aria-current', 'page');
        expect(screen.queryByRole('link', { name: 'Firmenverwaltung' })).not.toBeInTheDocument();
    });

    it('preserves unsaved module input when opening and closing the new dashboard', () => {
        mocks.tabs = [];
        const view = renderModule();
        fireEvent.change(screen.getByRole('textbox', { name: 'Module draft' }), { target: { value: 'Unsaved changes' } });
        mocks.tabs = [{ id: 'new', url: '/admin/dashboard-neu' }];
        view.rerender(moduleTree());
        expect(screen.getByRole('textbox', { name: 'Module draft' })).toHaveValue('Unsaved changes');
        mocks.tabs = [];
        view.rerender(moduleTree());
        expect(screen.getByRole('textbox', { name: 'Module draft' })).toHaveValue('Unsaved changes');
    });

    it('lists only permitted pages and enabled modules, including pages outside the admin dashboard catalog', () => {
        const user = { roles: ['ROLE_ADMIN'], companyFeatureKeys: ['roster'], pagePermissions: {
            personalData: 'VIEW', adminSchedule: 'VIEW', adminAnalytics: 'VIEW', adminUsers: 'NONE', pms: 'VIEW',
        } };
        render(<MemoryRouter><AdminWorkspaceSidebar t={(_key, fallback) => fallback} currentUser={user}
            activeTab="overview" tabs={[]} onOpenTab={() => {}} /></MemoryRouter>);
        expect(screen.getByRole('link', { name: 'Meine Daten' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Dienstplan' })).toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Analytics' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Benutzerverwaltung' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Hotelverwaltung (PMS)' })).not.toBeInTheDocument();
    });

    it('reorders, pins and removes shortcuts and restores them independently of the module grid', async () => {
        const user = userEvent.setup();
        const profile = {
            id: 7, companyId: 12, roles: ['ROLE_ADMIN'], companyFeatureKeys: ['roster', 'payroll'],
            pagePermissions: { adminDashboard: 'VIEW', adminSchedule: 'VIEW', adminPayslips: 'VIEW', personalData: 'VIEW' },
        };
        const t = (_key, fallback, params = {}) => fallback.replace(/{{(\w+)}}/g, (_match, name) => params[name]);
        const renderSidebar = () => render(<MemoryRouter>
            <AdminWorkspaceShortcutsProvider identity="12:7" enabled>
                <AdminWorkspaceSidebar t={t} currentUser={profile} activeTab="overview" tabs={[]} onOpenTab={() => {}} />
            </AdminWorkspaceShortcutsProvider>
        </MemoryRouter>);
        const shortcuts = () => within(screen.getByRole('navigation', { name: 'Schnellzugriff' }));
        const morePages = () => within(screen.getByRole('navigation', { name: 'Weitere Bereiche' }));
        const shortcutPaths = () => shortcuts().getAllByRole('link').map(link => link.getAttribute('href'));
        const moduleOrderKey = 'chrono.dashboard-layout.12%3A7.ADMIN.workspace-module-order';
        const moduleOrder = JSON.stringify({ schemaVersion: 1, layout: [{ id: 'adminSchedule', order: 0, visible: true, size: 'full' }] });
        window.localStorage.setItem(moduleOrderKey, moduleOrder);

        const sidebar = renderSidebar();
        expect(shortcutPaths()).toEqual(['/admin/schedule', '/admin/payslips']);
        expect(morePages().getByRole('link', { name: 'Meine Daten' })).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Schnellzugriff sortieren' }));
        await user.click(screen.getByRole('button', { name: 'Dienstplan nach unten verschieben' }));
        expect(shortcutPaths()).toEqual(['/admin/payslips', '/admin/schedule']);

        await user.click(screen.getByRole('button', { name: 'Zum Schnellzugriff hinzufügen: Meine Daten' }));
        expect(shortcuts().getByRole('link', { name: 'Meine Daten' })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Aus dem Schnellzugriff entfernen: Dienstplan' }));
        expect(shortcutPaths()).toEqual(['/admin/payslips', '/personal-data']);
        expect(morePages().getByRole('link', { name: 'Dienstplan' })).toBeInTheDocument();
        expect(window.localStorage.getItem(moduleOrderKey)).toBe(moduleOrder);

        sidebar.unmount();
        await act(async () => { renderSidebar(); });
        expect(shortcutPaths()).toEqual(['/admin/payslips', '/personal-data']);
        expect(morePages().getByRole('link', { name: 'Dienstplan' })).toBeInTheDocument();
    });
});
