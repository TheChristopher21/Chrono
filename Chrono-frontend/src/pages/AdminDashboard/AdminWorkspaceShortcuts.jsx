import { createContext, useContext } from 'react';
import useDashboardPreferences from '../../hooks/useDashboardPreferences.js';
import { PAGE_CATALOG } from '../../utils/pageAccess.js';

export const defaultShortcutIcons = new Map([
    ['adminSchedule', 'schedule'],
    ['adminPayslips', 'payroll'],
    ['adminAnalytics', 'chart'],
]);

export const sidebarPages = PAGE_CATALOG
    .filter(page => !['adminDashboard', 'adminDashboardWorkspace'].includes(page.key))
    .sort((left, right) => left.order - right.order);

const shortcutRegistry = [
    ...Array.from(defaultShortcutIcons.keys(), id => ({ id })),
    ...sidebarPages.filter(page => !defaultShortcutIcons.has(page.key))
        .map(page => ({ id: page.key, defaultVisible: false })),
];

const ShortcutPreferences = createContext(null);

export function AdminWorkspaceShortcutsProvider({ children, identity, enabled }) {
    const preferences = useDashboardPreferences({
        context: 'ADMIN',
        scope: 'workspace-shortcut-order',
        registry: shortcutRegistry,
        storageIdentity: identity,
        remoteEnabled: enabled,
    });

    return <ShortcutPreferences.Provider value={enabled ? preferences : null}>{children}</ShortcutPreferences.Provider>;
}

export const useAdminWorkspaceShortcuts = () => useContext(ShortcutPreferences);
