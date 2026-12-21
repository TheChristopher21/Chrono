/** @vitest-environment jsdom */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../components/ActionButtons.jsx', () => ({ default: () => null }));
vi.mock('../components/MobileTabBar.jsx', () => ({ default: () => null }));
vi.mock('../components/ErrorBoundary.jsx', () => ({
    default: ({ children }) => <>{children}</>,
}));

vi.mock('../pages/LandingPage.jsx', () => ({ default: () => <div>Landing page</div> }));
vi.mock('../pages/AboutChrono.jsx', () => ({ default: () => <div>About Chrono page</div> }));
vi.mock('../pages/Login.jsx', () => ({ default: () => <div>Login page</div> }));
vi.mock('../pages/Registration.jsx', () => ({ default: () => <div>Registration page</div> }));
vi.mock('../pages/UserDashboard/UserDashboard.jsx', () => ({ default: () => <div>User dashboard</div> }));
vi.mock('../pages/PercentageDashboard/PercentageDashboard.jsx', () => ({ default: () => <div>Percentage punch</div> }));
vi.mock('../pages/PersonalDataPage.jsx', () => ({ default: () => <div>Personal data</div> }));
vi.mock('../pages/AdminDashboard/AdminDashboard.jsx', () => ({
    default: ({ experience }) => <div>{experience === 'workspace' ? 'New admin dashboard' : 'Admin dashboard'}</div>,
}));
vi.mock('../pages/AdminDashboard/AdminEmployeeOverviewPage.jsx', () => ({
    default: ({ dashboardBasePath = '/admin/dashboard' }) => <div data-dashboard-base={dashboardBasePath}>Admin employee overview</div>,
}));
vi.mock('../pages/AdminUserManagement/AdminUserManagementPage.jsx', () => ({ default: () => <div>Admin users</div> }));
vi.mock('../pages/AdminChangePassword.jsx', () => ({ default: () => <div>Admin change password</div> }));
vi.mock('../pages/AdminCustomers/AdminCustomersPage.jsx', () => ({ default: () => <div>Admin customers</div> }));
vi.mock('../pages/AdminProjects/AdminProjectsPage.jsx', () => ({ default: () => <div>Admin projects</div> }));
vi.mock('../pages/AdminProjectReport/AdminProjectReportPage.jsx', () => ({ default: () => <div>Admin project report</div> }));
vi.mock('../pages/AdminTasks/AdminTasksPage.jsx', () => ({ default: () => <div>Admin tasks</div> }));
vi.mock('../pages/AdminPayslipsPage.jsx', () => ({ default: () => <div>Admin payslips</div> }));
vi.mock('../pages/AdminSchedulePlanner/AdminSchedulePlannerPage.jsx', () => ({ default: () => <div>Admin schedule</div> }));
vi.mock('../pages/AdminAnalytics/AdminAnalyticsPage.jsx', () => ({ default: () => <div>Admin analytics</div> }));
vi.mock('../pages/AdminSchedulePlanner/AdminScheduleRulesPage.jsx', () => ({ default: () => <div>Admin shift rules</div> }));
vi.mock('../pages/AdminSchedulePlanner/PrintSchedule.jsx', () => ({ default: () => <div>Print schedule</div> }));
vi.mock('../pages/AdminKnowledge/AdminKnowledgePage.jsx', () => ({ default: () => <div>Admin knowledge</div> }));
vi.mock('../pages/CompanyManagementPage.jsx', () => ({ default: () => <div>Company management</div> }));
vi.mock('../pages/CompanySelectionPage.jsx', async (importOriginal) => ({
    ...await importOriginal(),
    default: () => <div>Company selection</div>,
}));
vi.mock('../TimeTrackingImport.jsx', () => ({ default: () => <div>Time import</div> }));
vi.mock('../pages/PrintReport.jsx', () => ({ default: () => <div>Print report page</div> }));
vi.mock('../pages/WhatsNewPage.jsx', () => ({ default: () => <div>Whats new</div> }));
vi.mock('../pages/AGB.jsx', () => ({ default: () => <div>AGB</div> }));
vi.mock('../pages/Impressum.jsx', () => ({ default: () => <div>Impressum</div> }));
vi.mock('../pages/Datenschutz.jsx', () => ({ default: () => <div>Datenschutz</div> }));
vi.mock('../pages/CompanySettingsPage.jsx', () => ({ default: () => <div>Company settings</div> }));
vi.mock('../pages/PayslipsPage.jsx', () => ({ default: () => <div>Payslips</div> }));
vi.mock('../pages/DemoTour.jsx', () => ({ default: () => <div>Demo tour</div> }));
vi.mock('../pages/AdminAccounting/AdminAccountingPage.jsx', () => ({ default: () => <div>Admin accounting</div> }));
vi.mock('../pages/SupplyChain/SupplyChainDashboard.jsx', () => ({ default: () => <div>Supply chain</div> }));
vi.mock('../pages/ChronoTwo/ChronoTwoDashboard.jsx', () => ({ default: () => <div>Chrono two</div> }));
vi.mock('../pages/CRM/CrmDashboard.jsx', () => ({ default: () => <div>CRM</div> }));
vi.mock('../pages/AdminBanking/BankingOperationsPage.jsx', () => ({ default: () => <div>Banking</div> }));
vi.mock('../pages/Pms/PmsDashboard.jsx', () => ({ default: () => <div>Hotelverwaltung (PMS)</div> }));
vi.mock('../pages/Pms/PmsGuestCheckInPage.jsx', () => ({ default: () => <div>Digitaler Meldeschein</div> }));
vi.mock('../pages/Pms/PmsBookingPage.jsx', () => ({ default: () => <div>Direktbuchung</div> }));

import App from '../App.jsx';
import { AuthContext } from '../context/AuthContext.jsx';

function renderApp(authValue, initialPath) {
    return render(
        <AuthContext.Provider value={authValue}>
            <MemoryRouter initialEntries={[initialPath]}>
                <App />
            </MemoryRouter>
        </AuthContext.Provider>
    );
}

describe('App admin dashboard routing', () => {
    const authenticated = (roles, overrides = {}) => ({
        authToken: 'token',
        currentUser: {
            username: 'dashboard-tester',
            roles,
            pagePermissions: { adminDashboard: 'MANAGE', adminDashboardWorkspace: 'MANAGE' },
            ...overrides,
        },
        isAuthLoading: false,
    });

    it('opens the workspace experience through the new company-scoped superadmin route', () => {
        renderApp(authenticated(['ROLE_SUPERADMIN'], { pagePermissions: {}, selectedCompanyId: 20 }), '/admin/dashboard-neu?tab=time');
        expect(screen.getByText('New admin dashboard')).toBeInTheDocument();
        expect(screen.queryByText('Admin dashboard')).not.toBeInTheDocument();
    });

    it.each(['ROLE_ADMIN', 'ROLE_SUPERADMIN'])('keeps the classic dashboard unchanged for %s', (role) => {
        renderApp(authenticated([role]), '/admin/dashboard');
        expect(screen.getByText('Admin dashboard')).toBeInTheDocument();
        expect(screen.queryByText('New admin dashboard')).not.toBeInTheDocument();
    });

    it.each(['/admin/dashboard-neu', '/admin/dashboard-neu/mitarbeiter/mirjam'])('opens %s for authorized ordinary admins', (path) => {
        renderApp(authenticated(['ROLE_ADMIN']), path);
        expect(screen.getByText(path.includes('/mitarbeiter/') ? 'Admin employee overview' : 'New admin dashboard')).toBeInTheDocument();
        expect(screen.queryByText('Admin dashboard')).not.toBeInTheDocument();
    });

    it.each(['/admin/dashboard-neu', '/admin/dashboard-neu/mitarbeiter/mirjam'])('retains the classic fallback when workspace access to %s is denied', (path) => {
        renderApp(authenticated(['ROLE_ADMIN'], { pagePermissions: { adminDashboard: 'MANAGE', adminDashboardWorkspace: 'NONE' } }), path);
        expect(screen.getByText('Admin dashboard')).toBeInTheDocument();
        expect(screen.queryByText('New admin dashboard')).not.toBeInTheDocument();
        expect(screen.queryByText('Admin employee overview')).not.toBeInTheDocument();
    });

    it('opens a direct link for an existing view-only admin without a newly stored grant', () => {
        renderApp(authenticated(['ROLE_ADMIN'], { pagePermissions: { adminDashboard: 'VIEW' } }), '/admin/dashboard-neu');
        expect(screen.getByText('New admin dashboard')).toBeInTheDocument();
    });

    it.each(['ROLE_USER', 'ROLE_PAYROLL_ADMIN'])('rejects a %s even with both dashboard permissions', (role) => {
        renderApp(authenticated([role]), '/admin/dashboard-neu');
        expect(screen.getByText('Landing page')).toBeInTheDocument();
        expect(screen.queryByText('New admin dashboard')).not.toBeInTheDocument();
    });

    it('keeps superadmin employee navigation inside the new dashboard', () => {
        renderApp(authenticated(['ROLE_SUPERADMIN'], { selectedCompanyId: 20 }), '/admin/dashboard-neu/mitarbeiter/mirjam');
        expect(screen.getByText('Admin employee overview')).toHaveAttribute('data-dashboard-base', '/admin/dashboard-neu');
    });

    it('keeps the existing employee route on the classic dashboard', () => {
        renderApp(authenticated(['ROLE_ADMIN']), '/admin/dashboard/mitarbeiter/mirjam');
        expect(screen.getByText('Admin employee overview')).toHaveAttribute('data-dashboard-base', '/admin/dashboard');
    });

    it.each(['/admin/dashboard-neu', '/admin/dashboard-neu/mitarbeiter/mirjam'])('requires a company before opening %s', (path) => {
        renderApp(authenticated(['ROLE_SUPERADMIN']), path);
        expect(screen.getByText('Company selection')).toBeInTheDocument();
        expect(screen.queryByText('New admin dashboard')).not.toBeInTheDocument();
        expect(screen.queryByText('Admin employee overview')).not.toBeInTheDocument();
    });

    it('requires authentication for a direct link to the new dashboard', () => {
        renderApp({ authToken: null, currentUser: null, isAuthLoading: false }, '/admin/dashboard-neu');
        expect(screen.getByText('Login page')).toBeInTheDocument();
        expect(screen.queryByText('New admin dashboard')).not.toBeInTheDocument();
    });

    it('waits for the authenticated profile before evaluating the role', () => {
        renderApp({ authToken: 'token', currentUser: null, isAuthLoading: true }, '/admin/dashboard-neu');
        expect(screen.getByTestId('route-auth-loading')).toBeInTheDocument();
        expect(screen.queryByText('New admin dashboard')).not.toBeInTheDocument();
        expect(screen.queryByText('Landing page')).not.toBeInTheDocument();
    });
});

describe('App print report routing', () => {
    it('redirects anonymous users from print report to login', () => {
        renderApp(
            {
                authToken: null,
                currentUser: null,
                isAuthLoading: false,
            },
            '/print-report'
        );

        expect(screen.getByText('Login page')).toBeInTheDocument();
        expect(screen.queryByText('Print report page')).not.toBeInTheDocument();
    });

    it('allows authenticated users to open print report', () => {
        renderApp(
            {
                authToken: 'token',
                currentUser: {
                    username: 'alice',
                    roles: ['ROLE_USER'],
                    companyFeatureKeys: [],
                    pagePermissions: { printReport: 'VIEW' },
                },
                isAuthLoading: false,
            },
            '/print-report'
        );

        expect(screen.getByText('Print report page')).toBeInTheDocument();
        expect(screen.queryByText('Login page')).not.toBeInTheDocument();
    });
});

describe('App projects feature alias routing', () => {
    const projectUser = (overrides) => ({
        username: 'project-user',
        companyId: 12,
        roles: ['ROLE_USER'],
        pagePermissions: { adminProjects: 'VIEW' },
        ...overrides,
    });

    it('accepts the legacy customer-tracking flag while feature keys roll out', () => {
        renderApp(
            {
                authToken: 'token',
                currentUser: projectUser({
                    customerTrackingEnabled: true,
                    companyFeatureKeys: [],
                }),
                isAuthLoading: false,
            },
            '/admin/projects'
        );

        expect(screen.getByText('Admin projects')).toBeInTheDocument();
    });

    it('accepts the canonical projects feature when the legacy flag is stale', () => {
        renderApp(
            {
                authToken: 'token',
                currentUser: projectUser({
                    customerTrackingEnabled: false,
                    companyFeatureKeys: ['projects'],
                }),
                isAuthLoading: false,
            },
            '/admin/projects'
        );

        expect(screen.getByText('Admin projects')).toBeInTheDocument();
    });
});

describe('App PMS routing', () => {
    it('opens the public direct-booking route without authentication', () => {
        renderApp({ authToken: null, currentUser: null, isAuthLoading: false }, '/book/ZRH');
        expect(screen.getByText('Direktbuchung')).toBeInTheDocument();
    });

    it('opens the digital registration form on its clear public route', () => {
        renderApp(
            {
                authToken: null,
                currentUser: null,
                isAuthLoading: false,
            },
            '/guest-registration/single-use-token'
        );

        expect(screen.getByText('Digitaler Meldeschein')).toBeInTheDocument();
    });

    it('keeps previously issued guest-check-in links compatible', () => {
        renderApp(
            {
                authToken: null,
                currentUser: null,
                isAuthLoading: false,
            },
            '/guest-check-in/legacy-token'
        );

        expect(screen.getByText('Digitaler Meldeschein')).toBeInTheDocument();
    });

    it('allows the PMS test user to open the protected PMS route', () => {
        renderApp(
            {
                authToken: 'token',
                currentUser: {
                    username: 'Christopher',
                    roles: ['ROLE_USER'],
                    companyFeatureKeys: ['pms'],
                    pagePermissions: { pms: 'MANAGE' },
                },
                isAuthLoading: false,
            },
            '/pms'
        );

        expect(screen.getByText('Hotelverwaltung (PMS)')).toBeInTheDocument();
    });

    it('blocks authenticated users without PMS access', () => {
        renderApp(
            {
                authToken: 'token',
                currentUser: {
                    username: 'alice',
                    roles: ['ROLE_USER'],
                    companyFeatureKeys: [],
                    pagePermissions: { pms: 'NONE' },
                },
                isAuthLoading: false,
            },
            '/pms'
        );

        expect(screen.getByText('Landing page')).toBeInTheDocument();
        expect(screen.queryByText('Hotelverwaltung (PMS)')).not.toBeInTheDocument();
    });

    it('blocks a stale PMS page grant when the company feature is disabled', () => {
        renderApp(
            {
                authToken: 'token',
                currentUser: {
                    username: 'alice',
                    roles: ['ROLE_USER'],
                    companyFeatureKeys: [],
                    pagePermissions: { pms: 'MANAGE' },
                },
                isAuthLoading: false,
            },
            '/pms'
        );

        expect(screen.getByText('Landing page')).toBeInTheDocument();
        expect(screen.queryByText('Hotelverwaltung (PMS)')).not.toBeInTheDocument();
    });
});
