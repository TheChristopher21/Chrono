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
    t: (key, fallback, values) => (fallback ?? key).replace('{{hours}}', values?.hours ?? ''),
  }),
}));

it('shows the recorded hours and PDF action for a personal hours-only statement', async () => {
  api.get.mockResolvedValue({ data: [{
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
  }] });
  render(<MemoryRouter><PayslipsPage /></MemoryRouter>);

  const summary = await screen.findByText('Stundenabschluss · 16:54 Std:Min.');
  const row = summary.closest('tr');
  expect(row).toHaveTextContent('2026-11-20 – 2026-12-21');
  expect(row).not.toHaveTextContent('CHF');
  expect(within(row).getByRole('button', { name: 'payslips.print' })).toBeEnabled();
});
