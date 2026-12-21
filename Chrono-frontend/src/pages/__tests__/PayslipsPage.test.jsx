/** @vitest-environment jsdom */
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import PayslipsPage from '../PayslipsPage.jsx';

const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../../utils/api', () => ({ default: api }));
vi.mock('../../components/Navbar', () => ({ default: () => null }));
vi.mock('../../context/AuthContext', () => {
  const currentUser = { roles: ['ROLE_USER'] };
  return { useAuth: () => ({ currentUser }) };
});
vi.mock('../../context/LanguageContext', () => ({
  useTranslation: () => ({
    t: (key, fallback, values) => (fallback ?? key).replace(/{{(\w+)}}/g, (_, name) => values?.[name] ?? ''),
  }),
}));

it('shows both recorded hourly payouts and previous hours-only statements', async () => {
  const hoursOnly = {
    id: 18,
    periodStart: '2026-12-01',
    periodEnd: '2026-12-31',
    workPeriodStart: '2026-11-20',
    workPeriodEnd: '2026-12-21',
    hoursOnly: true,
    settledWorkMinutes: 1014,
    grossSalary: 0,
    netSalary: 0,
    currency: 'CHF',
  };
  api.get.mockResolvedValue({ data: [
    hoursOnly,
    { ...hoursOnly, id: 19, recordedPayoutAmount: 259.75, payoutDate: '2026-12-24' },
  ] });
  render(<MemoryRouter><PayslipsPage /></MemoryRouter>);

  const summary = await screen.findByText('Stundenabschluss · 16:54 Std:Min.');
  const row = summary.closest('tr');
  expect(row).toHaveTextContent('2026-11-20 – 2026-12-21');
  expect(row).not.toHaveTextContent('CHF');
  expect(within(row).getByRole('button', { name: 'payslips.print' })).toBeEnabled();
  const recorded = screen.getByText('Stundenauszahlung · 16:54 Std:Min.').closest('tr');
  expect(recorded).toHaveTextContent('Erfasste Auszahlung · 259.75 CHF');
  expect(recorded).toHaveTextContent('2026-12-24');
  expect(within(recorded).getByRole('button', { name: 'payslips.print' })).toBeEnabled();
});
