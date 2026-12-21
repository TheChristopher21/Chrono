import { useEffect, useRef } from 'react';

const focusableElements = dialog => [...dialog.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')]
    .filter(element => {
        if (element.matches(':disabled') || element.tabIndex < 0 || element.closest('[hidden], [inert]')) return false;
        for (let node = element; node && node !== dialog.parentElement; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden') return false;
        }
        return true;
    });

/** Opt-in focus management for a dialog, including a temporarily covered parent dialog. */
export default function useDialogFocus(dialogRef, open, active = open, openerRef) {
    const lastFocused = useRef(null);

    useEffect(() => {
        if (!open) return undefined;
        const opener = openerRef?.current || document.activeElement;
        lastFocused.current = null;
        return () => {
            if (opener?.isConnected && !opener.closest('[inert]')) opener.focus();
        };
    }, [open, openerRef]);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!open || !active || !dialog) return undefined;
        const controls = focusableElements(dialog);
        const previous = dialog.contains(document.activeElement) ? document.activeElement : lastFocused.current;
        const initial = previous && controls.includes(previous) ? previous
            : controls.find(element => element.hasAttribute('data-dialog-initial-focus')) || controls[0] || dialog;
        initial.focus();

        const handleTab = event => {
            if (event.key !== 'Tab') return;
            const currentControls = focusableElements(dialog);
            const first = currentControls[0] || dialog;
            const last = currentControls.at(-1) || dialog;
            const focused = document.activeElement;
            if (!dialog.contains(focused) || focused === dialog
                    || event.shiftKey && focused === first || !event.shiftKey && focused === last) {
                event.preventDefault();
                (event.shiftKey ? last : first).focus();
            }
        };
        document.addEventListener('keydown', handleTab, true);
        return () => {
            if (dialog.contains(document.activeElement)) lastFocused.current = document.activeElement;
            document.removeEventListener('keydown', handleTab, true);
        };
    }, [dialogRef, open, active]);
}
