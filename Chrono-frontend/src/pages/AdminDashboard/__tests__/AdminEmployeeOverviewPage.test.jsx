import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    publishDataRefresh,
    resetDataRefreshCoordinator,
} from '../../../utils/dataRefresh';

const mocks = vi.hoisted(() => ({
    api: { get: vi.fn(), post: vi.fn() },
    notify: vi.fn(),
    t: (_key, fallback) => fallback ?? _key,
    user: { roles: ['ROLE_ADMIN'], pagePermissions: { adminDashboard: 'MANAGE' } },
}));

vi.mock('../../../utils/api', () => ({ default: mocks.api }));
vi.mock('../../../context/AuthContext', () => ({ useAuth: () => ({ currentUser: mocks.user }) }));
vi.mock('../../../context/LanguageContext', () => ({
    useTranslation: () => ({ t: mocks.t, language: 'de' }),
}));
vi.mock('../../../context/NotificationContext', () => ({
    useNotification: () => ({ notify: mocks.notify }),
}));
vi.mock('../../../components/Navbar', () => ({ default: () => null }));
vi.mock('../EditTimeModal', () => ({ default: () => null }));
vi.mock('../../../components/VacationCalendarAdmin', () => ({
    default: ({ vacationRequests, focusUsername, onReloadVacations, canManage }) => {
        const [month, setMonth] = useState('September');
        const [draft, setDraft] = useState('');
        const [refreshed, setRefreshed] = useState(false);
        return (
            <section data-testid="vacation-calendar" aria-label={`Kalender für ${focusUsername}`}>
                <output data-testid="calendar-can-manage">{String(canManage)}</output>
                <button onClick={() => setMonth('Oktober')}>Nächster Kalendermonat</button>
                <span>{month}</span>
                <input aria-label="Offener Urlaubsentwurf" value={draft} onChange={(event) => setDraft(event.target.value)} />
                <button onClick={async () => { publishDataRefresh(['absence']); setRefreshed(true); }}>Nach Speicherung aktualisieren</button>
                {refreshed && <span>Aktualisierung abgeschlossen</span>}
                <output data-testid="calendar-entries">{vacationRequests.map((entry) => entry.id).join(',')}</output>
            </section>
        );
    },
}));

import AdminEmployeeOverviewPage from '../AdminEmployeeOverviewPage';

const employee = { username: 'Mirjam', firstName: 'Mirjam', lastName: 'Burkart', annualVacationDays: 25 };
const vacation = (id) => ({ id, username: 'Mirjam', startDate: '2026-10-05', endDate: '2026-10-09', approved: true });
const deferred = () => {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, resolve };
};
const requestsFor = (path) => mocks.api.get.mock.calls.filter(([url]) => url === path);
const renderOverview = (dashboardBasePath = '/admin/dashboard') => render(
    <MemoryRouter initialEntries={['/admin/dashboard/mitarbeiter/Mirjam']}>
        <Routes>
            <Route path="/admin/dashboard/mitarbeiter/:username" element={<AdminEmployeeOverviewPage dashboardBasePath={dashboardBasePath} />} />
        </Routes>
    </MemoryRouter>,
);

beforeEach(() => {
    mocks.user = { roles: ['ROLE_ADMIN'], pagePermissions: { adminDashboard: 'MANAGE' } };
    resetDataRefreshCoordinator();
    mocks.notify.mockReset();
    mocks.api.get.mockReset().mockImplementation((url) => {
        if (url === '/api/admin/users') return Promise.resolve({ data: [employee] });
        if (url === '/api/holidays/details' || url === '/api/timetracking/period-summary') return Promise.resolve({ data: {} });
        return Promise.resolve({ data: [] });
    });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
});

afterEach(() => {
    cleanup();
    resetDataRefreshCoordinator();
    vi.restoreAllMocks();
});

describe('employee overview background reconciliation', () => {
    it('previews the saved original day and only the requested times without duplicating old stamps', async () => {
        const initialImplementation = mocks.api.get.getMockImplementation();
        const originalDayEntries = [
            { id: 51, entryTimestamp: '2026-09-21T08:00:00', punchType: 'START' },
            { id: 52, entryTimestamp: '2026-09-21T16:00:00', punchType: 'ENDE' },
        ];
        mocks.api.get.mockImplementation((url, config) => url === '/api/correction/all'
            ? Promise.resolve({ data: [
                { id: 1, username: 'Mirjam', requestDate: '2026-09-21', desiredTimestamp: '2026-09-21T08:15:00', desiredPunchType: 'START', originalDayEntries },
                { id: 2, username: 'Mirjam', requestDate: '2026-09-21', desiredTimestamp: '2026-09-21T17:00:00', desiredPunchType: 'ENDE', originalDayEntries },
            ] }) : initialImplementation(url, config));
        const { container } = renderOverview();
        await screen.findAllByRole('button', { name: 'Genehmigen' });
        const original = container.querySelector('.entry-original');
        const requested = container.querySelector('.entry-requested');
        expect(original).toHaveTextContent('08:00');
        expect(original).toHaveTextContent('16:00');
        expect(requested).toHaveTextContent('08:15');
        expect(requested).toHaveTextContent('17:00');
        expect(requested).not.toHaveTextContent('08:00');
        expect(requested).not.toHaveTextContent('16:00');
    });

    it('keeps the calendar, selected month and draft mounted while loading saved vacations', async () => {
        const { container } = renderOverview();
        const calendar = await screen.findByTestId('vacation-calendar');
        fireEvent.click(screen.getByRole('button', { name: 'Nächster Kalendermonat' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Offener Urlaubsentwurf' }), { target: { value: 'Nächster Urlaub' } });
        const periodRequestsBeforeRefresh = requestsFor('/api/timetracking/period-summary').length;

        const refreshedVacations = deferred();
        const initialImplementation = mocks.api.get.getMockImplementation();
        mocks.api.get.mockImplementation((url, config) => url === '/api/vacation/all'
            ? refreshedVacations.promise
            : initialImplementation(url, config));

        act(() => publishDataRefresh(['absence']));
        await waitFor(() => expect(requestsFor('/api/vacation/all')).toHaveLength(2));
        expect(screen.getByTestId('vacation-calendar')).toBe(calendar);
        expect(container.querySelector('.employee-overview-skeleton-grid')).not.toBeInTheDocument();
        expect(screen.getByText('Oktober')).toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'Offener Urlaubsentwurf' })).toHaveValue('Nächster Urlaub');

        await act(async () => refreshedVacations.resolve({ data: [vacation(17)] }));
        expect(screen.getByTestId('calendar-entries')).toHaveTextContent('17');
        expect(screen.getByTestId('vacation-calendar')).toBe(calendar);
        expect(screen.getByText('Oktober')).toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'Offener Urlaubsentwurf' })).toHaveValue('Nächster Urlaub');
        expect(requestsFor('/api/timetracking/period-summary')).toHaveLength(periodRequestsBeforeRefresh + 1);
    });

    it('ignores an old initial response when a mutation refresh finishes first', async () => {
        const initialVacations = deferred();
        const initialImplementation = mocks.api.get.getMockImplementation();
        let vacationRequestCount = 0;
        mocks.api.get.mockImplementation((url, config) => {
            if (url !== '/api/vacation/all') return initialImplementation(url, config);
            vacationRequestCount += 1;
            return vacationRequestCount === 1 ? initialVacations.promise : Promise.resolve({ data: [vacation(22)] });
        });
        renderOverview();
        const initialSignal = requestsFor('/api/vacation/all')[0][1].signal;
        act(() => publishDataRefresh(['absence']));
        await screen.findByTestId('vacation-calendar');
        expect(initialSignal.aborted).toBe(true);
        expect(screen.getByTestId('calendar-entries')).toHaveTextContent('22');

        await act(async () => initialVacations.resolve({ data: [vacation(11)] }));
        expect(screen.getByTestId('calendar-entries')).toHaveTextContent('22');
        expect(mocks.notify).not.toHaveBeenCalled();
    });

    it('retains the calendar and unsaved draft when a background request fails', async () => {
        renderOverview();
        const calendar = await screen.findByTestId('vacation-calendar');
        fireEvent.change(screen.getByRole('textbox', { name: 'Offener Urlaubsentwurf' }), { target: { value: 'Bleibt offen' } });
        const initialImplementation = mocks.api.get.getMockImplementation();
        mocks.api.get.mockImplementation((url, config) => url === '/api/vacation/all'
            ? Promise.reject(new Error('Temporär nicht erreichbar'))
            : initialImplementation(url, config));
        vi.spyOn(console, 'error').mockImplementation(() => {});

        act(() => publishDataRefresh(['absence']));
        await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith('Mitarbeiter-Übersicht konnte nicht geladen werden.', 'error'));
        expect(screen.getByTestId('vacation-calendar')).toBe(calendar);
        expect(screen.getByRole('textbox', { name: 'Offener Urlaubsentwurf' })).toHaveValue('Bleibt offen');
    });

    it('uses one background refresh after the calendar saves', async () => {
        renderOverview();
        await screen.findByTestId('vacation-calendar');
        const refresh = deferred();
        const initialImplementation = mocks.api.get.getMockImplementation();
        mocks.api.get.mockImplementation((url, config) => url === '/api/vacation/all'
            ? refresh.promise : initialImplementation(url, config));
        fireEvent.click(screen.getByRole('button', { name: 'Nach Speicherung aktualisieren' }));
        await waitFor(() => expect(requestsFor('/api/vacation/all')).toHaveLength(2));
        await act(async () => refresh.resolve({ data: [vacation(20)] }));
        expect(screen.getByTestId('calendar-entries')).toHaveTextContent('20');
        expect(requestsFor('/api/vacation/all')).toHaveLength(2);
    });

    it('keeps the new employee profile read-only when only the classic dashboard allows management', async () => {
        mocks.user = { roles: ['ROLE_ADMIN'], pagePermissions: { adminDashboard: 'MANAGE', adminDashboardWorkspace: 'VIEW' } };
        const initialImplementation = mocks.api.get.getMockImplementation();
        mocks.api.post.mockReset();
        mocks.api.get.mockImplementation((url, config) => url === '/api/vacation/all'
            ? Promise.resolve({ data: [{ ...vacation(55), approved: false }] }) : initialImplementation(url, config));
        renderOverview('/admin/dashboard-neu');
        const approve = await screen.findByRole('button', { name: 'Genehmigen' });
        expect(approve).toBeDisabled();
        expect(screen.getByTestId('calendar-can-manage')).toHaveTextContent('false');
        fireEvent.click(approve);
        expect(mocks.api.post).not.toHaveBeenCalled();
    });

    it('approves a grouped correction day with only one write', async () => {
        const initialImplementation = mocks.api.get.getMockImplementation();
        mocks.api.post.mockReset().mockResolvedValue({ data: { approved: true } });
        mocks.api.get.mockImplementation((url, config) => url === '/api/correction/all'
            ? Promise.resolve({ data: [
                { id: 1, username: 'Mirjam', requestDate: '2026-09-21', desiredTimestamp: '2026-09-21T08:00:00', desiredPunchType: 'START', approved: false, denied: false },
                { id: 2, username: 'Mirjam', requestDate: '2026-09-21', desiredTimestamp: '2026-09-21T17:00:00', desiredPunchType: 'ENDE', approved: false, denied: false },
            ] }) : initialImplementation(url, config));
        renderOverview();
        const approve = await screen.findAllByRole('button', { name: 'Genehmigen' });
        await act(async () => fireEvent.click(approve[0]));
        expect(mocks.api.post).toHaveBeenCalledTimes(1);
        expect(mocks.api.post).toHaveBeenCalledWith('/api/correction/approve/1', null, { params: { comment: '' } });
    });
});
