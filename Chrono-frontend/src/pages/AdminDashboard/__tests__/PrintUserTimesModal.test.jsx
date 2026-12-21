import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PrintUserTimesModal from '../PrintUserTimesModal';

function Harness({ printing = false, suffix = '' }) {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>Open report{suffix}</button>
        <PrintUserTimesModal printUserModalVisible={open} setPrintUserModalVisible={setOpen}
            printUser="anna" availableUsers={[{ username: 'anna', firstName: 'Anna', lastName: 'Test' }]}
            printUserStartDate="2026-11-01" printUserEndDate="2026-11-25" setPrintUser={vi.fn()}
            setPrintUserStartDate={vi.fn()} setPrintUserEndDate={vi.fn()}
            handlePrintUserTimesPeriodSubmit={vi.fn()} printing={printing} t={(_key, fallback) => fallback} />
    </>;
}

describe('time report dialog keyboard access', () => {
    it('has an accessible name, traps Tab and restores the opener on Escape', async () => {
        const user = userEvent.setup();
        render(<Harness />);
        const opener = screen.getByRole('button', { name: 'Open report' });
        await user.click(opener);
        const dialog = screen.getByRole('dialog', { name: 'Zeiten drucken für' });
        const first = within(dialog).getByRole('combobox', { name: 'Benutzer auswählen:' });
        const last = within(dialog).getByRole('button', { name: 'Abbrechen' });
        expect(first).toHaveFocus();
        last.focus();
        await user.tab();
        expect(first).toHaveFocus();
        await user.tab({ shift: true });
        expect(last).toHaveFocus();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(opener).toHaveFocus();
    });

    it('keeps the dialog open and keyboard focus inside while the report is loading', async () => {
        const user = userEvent.setup();
        render(<Harness printing />);
        await user.click(screen.getByRole('button', { name: 'Open report' }));
        const dialog = screen.getByRole('dialog', { name: 'Zeiten drucken für' });
        expect(dialog).toHaveFocus();
        expect(within(dialog).getByRole('button', { name: 'Abbrechen' })).toBeDisabled();
        await user.keyboard('{Escape}');
        expect(dialog).toBeInTheDocument();
        await user.tab();
        expect(dialog).toHaveFocus();
    });

    it('uses distinct title and input labels for separate report instances', async () => {
        const user = userEvent.setup();
        render(<><Harness suffix=" A" /><Harness suffix=" B" /></>);
        await user.click(screen.getByRole('button', { name: 'Open report A' }));
        await user.click(screen.getByRole('button', { name: 'Open report B' }));
        const dialogs = screen.getAllByRole('dialog', { name: 'Zeiten drucken für' });
        expect(new Set(dialogs.map(dialog => dialog.getAttribute('aria-labelledby'))).size).toBe(2);
        expect(new Set(dialogs.map(dialog => within(dialog).getByLabelText('Startdatum:').id)).size).toBe(2);
    });
});
