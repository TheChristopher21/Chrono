import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AuthContext } from '../../context/AuthContext';
import { EmployeeHoursTrace, PayrollCaseStatus, PayrollHoursCases, PayrollImpactEstimate, PayslipHoursComposition } from '../HoursTrace';
import api from '../../utils/api';
import { submitDayCorrection } from '../../utils/correctionRequests';

vi.mock('../../utils/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const trace = {
    traceId: 'trace-42', requestId: 42, workDate: '2026-11-25', employeeName: 'Anna Keller',
    status: 'IN_PAYSLIP', amount: 60, currency: 'CHF', payslipId: 18,
};

const currentUser = { roles: ['ROLE_USER'], companyFeatureKeys: ['payroll'], pagePermissions: { payslips: 'VIEW' } };

beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
});

describe('Hours trace', () => {
    it('submits one complete workday in a single request with the original entry link', async () => {
        api.post.mockResolvedValue({ data: [] });
        await submitDayCorrection('anna', '2026-11-25', 'Arbeitsende korrigieren', [
            { type: 'START', time: '08:00', targetEntryId: 1 },
            { type: 'ENDE', time: '17:30:00' },
        ]);
        expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/correction/create-group', {
            username: 'anna', requestDate: '2026-11-25', reason: 'Arbeitsende korrigieren',
            entries: [
                { desiredPunchType: 'START', desiredTimestamp: '2026-11-25T08:00:00', targetEntryId: 1 },
                { desiredPunchType: 'ENDE', desiredTimestamp: '2026-11-25T17:30:00', targetEntryId: null },
            ],
        });
    });

    it('shows the approved effect and links the released payslip without calling it paid', async () => {
        api.get.mockImplementation(path => Promise.resolve({ data: path.endsWith('/impact') ? {
            status: 'APPROVED', before: { workedMinutes: 420 }, after: { workedMinutes: 540 },
            workedMinutesDelta: 120, balanceMinutesDelta: null,
        } : trace }));
        const user = userEvent.setup();
        render(<MemoryRouter><AuthContext.Provider value={{ currentUser }}>
            <EmployeeHoursTrace requestId={42} />
        </AuthContext.Provider></MemoryRouter>);
        expect(api.get).not.toHaveBeenCalled();
        await user.click(screen.getByText('Was ist aus meinen Stunden geworden?'));
        expect(await screen.findByRole('table', { name: 'Zeitvergleich in Stunden und Minuten' })).toHaveTextContent('+2:00');
        expect(await screen.findByText('Auf der freigegebenen Lohnabrechnung berücksichtigt')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Lohnabrechnung öffnen' })).toHaveAttribute('href', '/payslips?payslipId=18');
        expect(screen.queryByText(/bereits ausbezahlt|bezahlt am/i)).not.toBeInTheDocument();
    });

    it('hides a payroll estimate from an earlier time preview', () => {
        const query = { data: { amount: 12, currency: 'CHF', revision: 'earlier' } };
        const t = (_key, fallback) => fallback;
        const { rerender } = render(<PayrollImpactEstimate query={query} revision="current" t={t} />);
        expect(screen.queryByText('Voraussichtliche Grundlohndifferenz (brutto)')).not.toBeInTheDocument();
        rerender(<PayrollImpactEstimate query={query} revision="earlier" t={t} />);
        expect(screen.getByText('Voraussichtliche Grundlohndifferenz (brutto)')).toBeInTheDocument();
    });

    it('loads the owner’s matching estimate while a correction is pending', async () => {
        api.get.mockImplementation(path => Promise.resolve({ data: path.endsWith('/impact') ? {
            status: 'PENDING', revision: 'workday', before: { workedMinutes: 420 },
            after: { workedMinutes: 450 }, workedMinutesDelta: 30,
        } : { amount: 15, currency: 'CHF', revision: 'workday' } }));
        const user = userEvent.setup();
        render(<MemoryRouter><AuthContext.Provider value={{ currentUser }}>
            <EmployeeHoursTrace requestId={42} />
        </AuthContext.Provider></MemoryRouter>);
        await user.click(screen.getByText('Was ist aus meinen Stunden geworden?'));
        expect(await screen.findByText('Voraussichtliche Grundlohndifferenz (brutto)')).toBeInTheDocument();
        expect(api.get).toHaveBeenCalledWith('/api/payroll/time-corrections/42/estimate', expect.anything());
        expect(api.get).not.toHaveBeenCalledWith('/api/payroll/time-corrections/42', expect.anything());
    });

    it('shows unknown time and pay provenance for an approved legacy request', async () => {
        api.get.mockImplementation(path => Promise.resolve({ data: path.endsWith('/impact') ? {
            status: 'APPROVED_NO_TRACE', reason: 'HISTORY_UNAVAILABLE', before: null, after: null,
        } : { status: 'UNKNOWN' } }));
        const user = userEvent.setup();
        render(<MemoryRouter><AuthContext.Provider value={{ currentUser }}>
            <EmployeeHoursTrace requestId={42} />
        </AuthContext.Provider></MemoryRouter>);
        await user.click(screen.getByText('Was ist aus meinen Stunden geworden?'));
        expect(await screen.findByText('Für diesen Antrag ist kein vollständiger Zeitvergleich belegt.')).toBeInTheDocument();
        expect(await screen.findByText('Lohnwirkung nicht belegt')).toBeInTheDocument();
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
        expect(screen.queryByText(/Grundlohndifferenz/)).not.toBeInTheDocument();
    });

    it('distinguishes a confirmed external payroll record from a bank payment', () => {
        const t = (_key, fallback) => fallback;
        render(<PayrollCaseStatus t={t} payrollCase={{
            ...trace, status: 'EXTERNAL_CONFIRMED', reference: 'EXT-2026-35', settlementDate: '2026-11-29', payslipId: null,
        }} />);
        expect(screen.getByText('In der externen Lohnabrechnung bestätigt')).toBeInTheDocument();
        expect(screen.getByText(/EXT-2026-35/)).toBeInTheDocument();
        expect(screen.queryByText(/bezahlt|Bank/)).not.toBeInTheDocument();
    });

    it('displays only one shared base-pay difference for several corrections on the same payslip', async () => {
        api.get.mockResolvedValue({ data: [
            { ...trace, amount: null, groupAmount: 90, groupSize: 2 },
            { ...trace, traceId: 'trace-43', amount: null, groupAmount: 90, groupSize: 2 },
        ] });
        render(<PayslipHoursComposition payslipId={18} />);
        expect(await screen.findByText('Grundlohn-Gesamtdifferenz (2 Korrekturen)')).toBeInTheDocument();
        expect(screen.queryByText(/Grundlohndifferenz \(brutto\)/)).not.toBeInTheDocument();
        expect(screen.getAllByRole('listitem')).toHaveLength(2);
    });

    it('opens original payroll items from the queue and limits external actions to managers', async () => {
        const onOpenPayslip = vi.fn();
        api.get.mockResolvedValue({ data: [{ ...trace, status: 'CORRECTION_REQUIRED' },
            { ...trace, traceId: 'case-waiting', status: 'WAITING_PAYROLL', payslipId: null, workedMinutesDelta: 30 },
            { ...trace, traceId: 'case-exported', status: 'EXPORTED', payslipId: null }] });
        const user = userEvent.setup();
        render(<PayrollHoursCases canManage={false} canOpenPayslip={id => id === 18} onOpenPayslip={onOpenPayslip} />);
        await user.click(screen.getByText('Offene Zeitkorrekturen für den Lohn'));
        const queue = await screen.findByRole('list');
        const items = within(queue).getAllByRole('listitem');
        expect(items[0]).toHaveTextContent('Lohnkorrektur erforderlich');
        await user.click(within(items[0]).getByRole('button', { name: 'Lohnabrechnung öffnen' }));
        expect(onOpenPayslip).toHaveBeenCalledExactlyOnceWith(18);
        expect(screen.queryByRole('button', { name: 'Externe Abrechnung bestätigen' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Ausgewählte Fälle als CSV exportieren' })).not.toBeInTheDocument();
    });

    it('only offers export selection when the open case has a verified work-time change', async () => {
        api.get.mockResolvedValue({ data: [
            { ...trace, traceId: 'case-unknown', status: 'WAITING_PAYROLL', workedMinutesDelta: null },
            { ...trace, traceId: 'case-no-change', status: 'WAITING_PAYROLL', workedMinutesDelta: 0 },
            { ...trace, traceId: 'case-with-change', status: 'WAITING_PAYROLL', workedMinutesDelta: -20 },
        ] });
        const user = userEvent.setup();
        render(<PayrollHoursCases canManage />);
        await user.click(screen.getByText('Offene Zeitkorrekturen für den Lohn'));
        const queue = await screen.findByRole('list');
        const items = within(queue).getAllByRole('listitem');
        expect(within(items[0]).queryByRole('checkbox')).not.toBeInTheDocument();
        expect(within(items[1]).queryByRole('checkbox')).not.toBeInTheDocument();
        await user.click(within(items[2]).getByRole('checkbox'));
        expect(screen.getByRole('button', { name: 'Ausgewählte Fälle als CSV exportieren' })).toBeEnabled();
    });
});
