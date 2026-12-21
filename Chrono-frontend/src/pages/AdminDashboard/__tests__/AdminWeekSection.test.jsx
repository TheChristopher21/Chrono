import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import api from '../../../utils/api';
import AdminWeekSection from '../AdminWeekSection';
import { formatLocalDateYMD } from '../adminDashboardUtils';

vi.mock('../../../utils/api', () => ({ default: { get: vi.fn() } }));
vi.mock('../../../context/AuthContext', () => ({ useAuth: () => ({ currentUser: { username: 'admin' } }) }));
vi.mock('../../../context/NotificationContext', () => ({ useNotification: () => ({ notify: vi.fn() }) }));

const users = [
    { username: 'ada', firstName: 'Ada', includeInTimeTracking: true, scheduleEffectiveDate: '2024-01-01' },
    { username: 'zoe', firstName: 'Zoe', includeInTimeTracking: true, scheduleEffectiveDate: '2024-01-01' },
];
const weeks = [8, 15].map(monday => Array.from({ length: 7 }, (_, i) => new Date(2024, 0, monday + i)));
const noItems = [];
const noHolidays = {};
const noop = () => {};
const translate = (key, fallback) => fallback ?? key;

function weekSummary(weekDates, userWithMissingTime) {
    return users.map(({ username }) => {
        const expectedMinutes = username === userWithMissingTime ? 480 : 0;
        return {
            username,
            workedMinutes: 0,
            expectedMinutes,
            differenceMinutes: -expectedMinutes,
            dailySummaries: weekDates.map((date, index) => ({
                username,
                date: formatLocalDateYMD(date),
                expectedMinutes: index === 0 ? expectedMinutes : 0,
                workedMinutes: 0,
                entries: [],
                primaryTimes: { isOpen: false },
            })),
        };
    });
}

function WeekFixture() {
    const [weekIndex, setWeekIndex] = useState(0);
    const weekDates = weeks[weekIndex];

    return <AdminWeekSection
        isWorkspace
        showSmartOverview={false}
        t={translate}
        weekDates={weekDates}
        selectedMonday={weekDates[0]}
        handlePrevWeek={() => setWeekIndex(0)}
        handleNextWeek={() => setWeekIndex(1)}
        handleWeekJump={noop}
        handleCurrentWeek={noop}
        onFocusProblemWeek={noop}
        users={users}
        defaultExpectedHours={8}
        dailySummariesForWeekSection={noItems}
        allVacations={noItems}
        allSickLeaves={noItems}
        allHolidays={noHolidays}
        rawUserTrackingBalances={noItems}
        openEditModal={noop}
        openNewEntryModal={noop}
        openPrintUserModal={noop}
    />;
}

function userOrder() {
    return screen.getAllByRole('row')
        .filter(row => row.classList.contains('user-row'))
        .map(row => within(row).getAllByRole('cell')[0].textContent);
}

afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.resetAllMocks();
});

it('keeps the current user order and expanded row while changing weeks, then restores problem sorting', async () => {
    const summaries = new Map([
        ['2024-01-08', weekSummary(weeks[0], 'zoe')],
        ['2024-01-15', weekSummary(weeks[1], 'ada')],
    ]);
    api.get.mockImplementation(async (path, options) => ({
        data: path.endsWith('/period-summary') ? summaries.get(options.params.startDate) ?? [] : [],
    }));

    render(<WeekFixture />);

    await waitFor(() => expect(userOrder()).toEqual(['Zoe', 'Ada']));
    const zoe = screen.getByRole('cell', { name: 'Zoe' }).closest('tr');
    const detailsButton = within(zoe).getByTitle('Details Anzeigen');
    await act(async () => { fireEvent.click(detailsButton); });
    expect(detailsButton).toHaveAttribute('aria-expanded', 'true');

    const lock = screen.getByRole('button', { name: 'Reihenfolge fixieren' });
    expect(lock).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(lock);
    expect(lock).toHaveAttribute('aria-pressed', 'true');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Nächste Woche' })); });
    const ada = screen.getByRole('cell', { name: 'Ada' }).closest('tr');
    await waitFor(() => expect(within(ada).getByTitle('1 Tag(e) ohne Eintrag')).toBeInTheDocument());
    expect(userOrder()).toEqual(['Zoe', 'Ada']);
    expect(detailsButton).toHaveAttribute('aria-expanded', 'true');
    expect(zoe.nextElementSibling).toHaveTextContent('15.01.2024');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Vorige Woche' })); });
    expect(userOrder()).toEqual(['Zoe', 'Ada']);
    expect(zoe.nextElementSibling).toHaveTextContent('08.01.2024');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Nächste Woche' })); });

    fireEvent.click(lock);
    expect(lock).toHaveAttribute('aria-pressed', 'false');
    expect(userOrder()).toEqual(['Ada', 'Zoe']);
    expect(detailsButton).toHaveAttribute('aria-expanded', 'true');
});
