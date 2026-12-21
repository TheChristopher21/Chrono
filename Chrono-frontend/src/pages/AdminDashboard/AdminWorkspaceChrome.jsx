import { useEffect, useId, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import WorkspaceLink from '../../components/workspace/WorkspaceLink.jsx';
import { useWorkspacePaneActive } from '../../components/workspace/WorkspacePaneContext.jsx';
import usePointerReorder from '../../hooks/usePointerReorder.js';
import { hasFeatureAccess, hasPageAccess, translatePageDefinition } from '../../utils/pageAccess.js';
import { defaultShortcutIcons, sidebarPages, useAdminWorkspaceShortcuts } from './AdminWorkspaceShortcuts.jsx';

const ICON_PATHS = {
    grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    inbox: 'M4 4h16l2 11v5H2v-5L4 4z M2 15h6l2 3h4l2-3h6',
    clock: 'M12 8v5l3 2 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
    calendar: 'M8 2v4 M16 2v4 M3 9h18 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2 M7 13h2 M12 13h2 M17 13h1 M7 17h2 M12 17h2',
    users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M17 3a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-3.87',
    modules: 'M3 3h18v18H3z M3 10h18 M10 3v18',
    schedule: 'M8 2v4 M16 2v4 M3 9h18 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2 M7 13h4 M14 13h3 M7 17h3 M13 17h4',
    payroll: 'M20 8V5a2 2 0 0 0-2-2H5a3 3 0 0 0 0 6h15v12H5a3 3 0 0 1-3-3V6 M20 12h-6v5h6 M17 14.5h.01',
    chart: 'M4 20V10 M10 20v-5 M16 20V9 M22 20V3 M2 7l7 5 7-8 6-3',
    search: 'M21 21l-6-6 M17 9a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
    punch: 'M10 17l5-5-5-5 M3 12h12 M15 3h5a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-5',
    arrow: 'M5 12h14 M12 5l7 7-7 7',
    chevron: 'M9 5l7 7-7 7',
    plus: 'M12 5v14 M5 12h14',
    swap: 'M3 7h18 M17 3l4 4-4 4 M21 17H3 M7 13l-4 4 4 4',
    check: 'm5 12 4 4L19 6',
    print: 'M6 9V3h12v6 M6 18H3V9h18v9h-3 M6 14h12v8H6z M17 11h.01',
    settings: 'M3 6h6 M13 6h8 M3 12h12 M19 12h2 M3 18h2 M9 18h12 M9 3v6 M15 9v6 M5 15v6',
    more: 'M5 12h.01 M12 12h.01 M19 12h.01',
};

/** Decorative icons follow the native Navbar's currentColor SVG convention. */
export function AdminWorkspaceIcon({ name, className = '' }) {
    return (
        <svg className={`aw-icon ${className}`} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
            {name === 'more' ? <g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></g> : <path d={ICON_PATHS[name] || ICON_PATHS.grid} />}
        </svg>
    );
}

AdminWorkspaceIcon.propTypes = { name: PropTypes.string.isRequired, className: PropTypes.string };

const TAB_ICONS = { overview: 'grid', requests: 'inbox', time: 'clock', calendar: 'calendar', employees: 'users', modules: 'modules' };
const SHORTCUTS_END = 'shortcuts-end';
const OTHER_PAGES = 'other-pages';

export function AdminWorkspaceSidebar({
    t, currentUser, activeTab, tabs, onOpenTab, onOpenEmployees, onCommand,
    onPunch, canPunch = false, isPunching = false, activePageKey,
}) {
    const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
    const [pageSearch, setPageSearch] = useState('');
    const [shortcutEditing, setShortcutEditing] = useState(false);
    const [shortcutAnnouncement, setShortcutAnnouncement] = useState('');
    const secondaryNavId = useId();
    const secondaryNavRef = useRef(null);
    const preferences = useAdminWorkspaceShortcuts();
    const paneActive = useWorkspacePaneActive();
    const accessiblePages = useMemo(() => {
        const paths = new Set();
        return sidebarPages
            .filter(page => currentUser && hasFeatureAccess(currentUser, page.featureKey) && hasPageAccess(currentUser, page.key))
            .filter(page => { if (paths.has(page.path)) return false; paths.add(page.path); return true; })
            .map(page => ({ ...translatePageDefinition(page, t), icon: defaultShortcutIcons.get(page.key) || 'modules' }));
    }, [currentUser, t]);
    const pagesByKey = new Map(accessiblePages.map(page => [page.key, page]));
    const shortcutKeys = preferences ? preferences.layout.filter(item => item.visible).map(item => item.id) : [...defaultShortcutIcons.keys()];
    const shortcutKeySet = new Set(shortcutKeys);
    const matchingPages = accessiblePages.filter(page => `${page.label} ${page.description || ''}`.toLocaleLowerCase().includes(pageSearch.trim().toLocaleLowerCase()));
    const matchingByKey = new Map(matchingPages.map(page => [page.key, page]));
    const shortcuts = shortcutKeys.map(key => matchingByKey.get(key)).filter(Boolean);
    const otherPages = matchingPages.filter(page => !shortcutKeySet.has(page.key));
    const canEditShortcuts = Boolean(preferences && accessiblePages.length);
    const editingShortcuts = paneActive && canEditShortcuts && shortcutEditing;
    const showShortcuts = shortcuts.length > 0 || (canEditShortcuts && (!pageSearch || editingShortcuts));

    useEffect(() => {
        if (!paneActive || !canEditShortcuts) setShortcutEditing(false);
    }, [paneActive, canEditShortcuts]);

    const moveShortcut = (key, target) => {
        const page = pagesByKey.get(key);
        if (!preferences || !page || !target || key === target) return;
        const pinned = shortcutKeySet.has(key);
        if (target === OTHER_PAGES && !pinned) return;
        if (target !== OTHER_PAGES && target !== SHORTCUTS_END && !shortcutKeySet.has(target)) return;

        const next = preferences.updateLayout(current => {
            if (target === OTHER_PAGES) return current.map(item => item.id === key ? { ...item, visible: false } : item);
            const originalIndex = current.findIndex(item => item.id === key);
            if (originalIndex < 0) return current;
            const ordered = [...current];
            const [item] = ordered.splice(originalIndex, 1);
            const targetIndex = target === SHORTCUTS_END
                ? ordered.findLastIndex(entry => entry.visible) + 1
                : (item.visible ? current : ordered).findIndex(entry => entry.id === target);
            if (targetIndex < 0) return current;
            ordered.splice(targetIndex, 0, { ...item, visible: true });
            return ordered.map((entry, order) => ({ ...entry, order }));
        });

        if (target === OTHER_PAGES) {
            setShortcutAnnouncement(t('adminWorkspace.shortcutRemoved', '{{name}} wurde aus dem Schnellzugriff entfernt.', { name: page.label }));
        } else {
            const position = next.filter(item => item.visible && pagesByKey.has(item.id)).findIndex(item => item.id === key) + 1;
            setShortcutAnnouncement(t('adminWorkspace.moduleMoved', '{{name}} steht jetzt an Position {{position}}.', { name: page.label, position }));
        }
    };
    const { draggedId, targetId, gripProps } = usePointerReorder({ enabled: editingShortcuts, rootRef: secondaryNavRef, onDrop: moveShortcut });

    const changeShortcutMembership = (key, target) => {
        moveShortcut(key, target);
        window.requestAnimationFrame(() => secondaryNavRef.current?.querySelector(`[data-shortcut-key="${key}"] a`)?.focus());
    };
    const orderedTabs = ['overview', 'requests', 'time', 'calendar']
        .map(id => tabs.find(tab => tab.id === id)).filter(Boolean);
    const employeeTab = tabs.find(tab => tab.id === 'employees');
    const moduleTab = tabs.find(tab => tab.id === 'modules');
    const closeSecondaryNav = () => { setMobileMoreOpen(false); setShortcutEditing(false); };
    const openTab = id => { onOpenTab(id); closeSecondaryNav(); };
    const renderTab = tab => (
        <button
            key={tab.id}
            type="button"
            className={`aw-nav-item${activeTab === tab.id ? ' is-active' : ''}`}
            onClick={() => openTab(tab.id)}
            aria-current={activeTab === tab.id ? 'page' : undefined}
        >
            <AdminWorkspaceIcon name={TAB_ICONS[tab.id]} />
            <span>{tab.id === 'modules' ? t('adminWorkspace.allModules', 'Alle Module') : tab.label}</span>
            {Number(tab.count) > 0 && <span className="aw-nav-count">{tab.count}</span>}
        </button>
    );
    const renderLink = page => (
        <WorkspaceLink key={page.key} to={page.path}
            className={`aw-nav-item${activePageKey === page.key ? ' is-active' : ''}`}
            aria-current={activePageKey === page.key ? 'page' : undefined}
            draggable={editingShortcuts ? false : undefined}
            onClick={closeSecondaryNav}>
            <AdminWorkspaceIcon name={page.icon} />
            <span>{page.label}</span>
        </WorkspaceLink>
    );
    const renderPage = (page, index, pinned) => editingShortcuts ? (
        <div key={page.key} data-shortcut-key={page.key} data-reorder-target={pinned ? page.key : undefined}
            className={`aw-shortcut-entry${draggedId === page.key ? ' is-dragging' : ''}${targetId === page.key && draggedId !== page.key ? ' is-drop-target' : ''}`}>
            <span className="aw-shortcut-grip" aria-hidden="true" {...gripProps(page.key)}>⠿</span>
            {renderLink(page)}
            <div className="aw-shortcut-actions">
                {pinned && <>
                    <button type="button" aria-label={t('adminWorkspace.moveModuleUp', '{{name}} nach oben verschieben', { name: page.label })}
                        aria-disabled={index === 0} onClick={() => moveShortcut(page.key, shortcuts[index - 1]?.key)}>↑</button>
                    <button type="button" aria-label={t('adminWorkspace.moveModuleDown', '{{name}} nach unten verschieben', { name: page.label })}
                        aria-disabled={index === shortcuts.length - 1} onClick={() => moveShortcut(page.key, shortcuts[index + 1]?.key)}>↓</button>
                </>}
                <button type="button" aria-label={pinned
                    ? t('adminWorkspace.removeShortcut', 'Aus dem Schnellzugriff entfernen: {{name}}', { name: page.label })
                    : t('adminWorkspace.addShortcut', 'Zum Schnellzugriff hinzufügen: {{name}}', { name: page.label })}
                    onClick={() => changeShortcutMembership(page.key, pinned ? OTHER_PAGES : SHORTCUTS_END)}>{pinned ? '−' : '+'}</button>
            </div>
        </div>
    ) : renderLink(page);

    return (
        <aside className="aw-sidebar" aria-label={t('adminWorkspace.navigation', 'Arbeitsplatz-Navigation')}>
            <div className="aw-sidebar-label">{t('adminWorkspace.workplace', 'Arbeitsplatz')}</div>
            <nav className="aw-primary-nav" aria-label={t('adminDashboard.tabs.label', 'Admin-Dashboard Bereiche')}>
                {orderedTabs.map(renderTab)}
                {(employeeTab || onOpenEmployees) && (
                    <button
                        type="button"
                        className={`aw-nav-item${activeTab === 'employees' ? ' is-active' : ''}`}
                        aria-current={activeTab === 'employees' ? 'page' : undefined}
                        onClick={() => { if (onOpenEmployees) onOpenEmployees(); else onOpenTab('employees'); closeSecondaryNav(); }}
                    >
                        <AdminWorkspaceIcon name="users" />
                        <span>{employeeTab?.label || t('adminWorkspace.employees', 'Mitarbeitende')}</span>
                    </button>
                )}
                {moduleTab && renderTab(moduleTab)}
            </nav>
            <button type="button" className="aw-mobile-more aw-nav-item" aria-expanded={mobileMoreOpen} aria-controls={secondaryNavId}
                onClick={() => { if (mobileMoreOpen) closeSecondaryNav(); else setMobileMoreOpen(true); }}>
                <AdminWorkspaceIcon name="more" />
                <span>{t('adminWorkspace.quickAccessMore', 'Schnellzugriff & mehr')}</span>
            </button>
            <div ref={secondaryNavRef} id={secondaryNavId} className={`aw-sidebar-secondary${mobileMoreOpen ? ' is-open' : ''}${editingShortcuts ? ' is-editing-shortcuts' : ''}`}>
                <label className="aw-nav-search"><span>{t('adminWorkspace.searchPages', 'Bereich suchen')}</span>
                    <input type="search" value={pageSearch} onChange={event => setPageSearch(event.target.value)} placeholder={t('adminWorkspace.searchPages', 'Bereich suchen')} />
                </label>
                {pageSearch && !matchingPages.length && <p className="aw-sidebar-label">{t('adminWorkspace.noPages', 'Kein passender Bereich')}</p>}
                {showShortcuts && (
                    <div className="aw-shortcuts">
                        <div className="aw-shortcut-heading">
                            <div className="aw-sidebar-label">{t('adminDashboard.quickAccess', 'Schnellzugriff')}</div>
                            {canEditShortcuts && <button className="aw-shortcut-toggle" type="button" onClick={() => setShortcutEditing(value => !value)}
                                aria-label={editingShortcuts ? t('adminWorkspace.finishModuleSort', 'Fertig') : t('adminWorkspace.sortShortcuts', 'Schnellzugriff sortieren')}>
                                {editingShortcuts ? t('adminWorkspace.finishModuleSort', 'Fertig') : t('adminWorkspace.sortShortcutsShort', 'Sortieren')}
                            </button>}
                        </div>
                        {editingShortcuts && <p className="aw-shortcut-hint">{t('adminWorkspace.sortShortcutsHint', 'Ziehe Module hierher oder nutze die Pfeile und das Plus.')}</p>}
                        <nav aria-label={t('adminDashboard.quickAccess', 'Schnellzugriff')} data-reorder-target={SHORTCUTS_END}
                            className={targetId === SHORTCUTS_END ? 'is-drop-target' : undefined}>
                            {shortcuts.map((page, index) => renderPage(page, index, true))}
                        </nav>
                    </div>
                )}
                {(otherPages.length > 0 || editingShortcuts) && <div className="aw-shortcuts">
                    <div className="aw-sidebar-label">{t('adminWorkspace.availablePages', 'Weitere Bereiche')}</div>
                    <nav aria-label={t('adminWorkspace.availablePages', 'Weitere Bereiche')} data-reorder-target={OTHER_PAGES}
                        className={targetId === OTHER_PAGES && shortcutKeySet.has(draggedId) ? 'is-drop-target' : undefined}>
                        {otherPages.map((page, index) => renderPage(page, index, false))}
                    </nav>
                </div>}
                <span className="aw-shortcut-announcement" role="status">{shortcutAnnouncement}</span>
                <div className="aw-sidebar-bottom">
                    {canPunch && onPunch && (
                        <button type="button" className="aw-nav-item aw-punch-action" onClick={onPunch} disabled={isPunching} aria-busy={isPunching}>
                            <AdminWorkspaceIcon name="punch" />
                            <span>{isPunching ? t('adminDashboard.punching', 'Wird gestempelt …') : t('manualPunchButton', 'Einstempeln')}</span>
                        </button>
                    )}
                    {onCommand && <button type="button" className="aw-nav-item" onClick={onCommand}>
                        <AdminWorkspaceIcon name="search" />
                        <span>{t('adminWorkspace.commands', 'Befehle suchen')}</span>
                        <kbd>⌘/Ctrl K</kbd>
                    </button>}
                    <WorkspaceLink to="/admin/dashboard" className="aw-legacy-link">
                        {t('adminWorkspace.legacyDashboard', 'Zur bisherigen Übersicht')}
                        <AdminWorkspaceIcon name="arrow" />
                    </WorkspaceLink>
                </div>
            </div>
        </aside>
    );
}

AdminWorkspaceSidebar.propTypes = {
    t: PropTypes.func.isRequired,
    currentUser: PropTypes.object,
    activeTab: PropTypes.string.isRequired,
    tabs: PropTypes.arrayOf(PropTypes.shape({ id: PropTypes.string.isRequired, label: PropTypes.string.isRequired, count: PropTypes.number })).isRequired,
    onOpenTab: PropTypes.func.isRequired,
    onOpenEmployees: PropTypes.func,
    onCommand: PropTypes.func,
    onPunch: PropTypes.func,
    canPunch: PropTypes.bool,
    isPunching: PropTypes.bool,
    activePageKey: PropTypes.string,
};

export function AdminWorkspaceHeader({ t, activeTab, onCreateVacation, onPrint, onCommand, canManage = false, context }) {
    const titles = {
        overview: t('adminWorkspace.title', 'Arbeitsübersicht'),
        requests: t('adminDashboard.tabs.requests', 'Anträge'),
        time: t('adminDashboard.tabs.timeReview', 'Zeitprüfung'),
        calendar: t('adminDashboard.tabs.calendar', 'Kalender'),
        modules: t('adminDashboard.tabs.modules', 'Module'),
        employees: t('adminWorkspace.employees', 'Mitarbeitende'),
    };
    const closeMenu = event => event.currentTarget.closest('details')?.removeAttribute('open');
    return (
        <header className="aw-header">
            <div className="aw-header-copy">
                <h1>{titles[activeTab] || titles.overview}</h1>
            </div>
            {context && <div className="aw-header-context">{context}</div>}
            <div className="aw-header-actions">
                {onCreateVacation && <button type="button" className="aw-button aw-button-primary" onClick={onCreateVacation} disabled={!canManage}>
                    <AdminWorkspaceIcon name="plus" />
                    {t('adminWorkspace.createVacation', 'Urlaub eintragen')}
                </button>}
                {(onPrint || onCommand) && <details className="aw-header-more">
                    <summary aria-label={t('adminWorkspace.moreActions', 'Weitere Aktionen')} title={t('adminWorkspace.moreActions', 'Weitere Aktionen')}>
                        <AdminWorkspaceIcon name="more" />
                    </summary>
                    <div className="aw-header-menu">
                        {onPrint && <button type="button" onClick={event => { closeMenu(event); onPrint(); }}><AdminWorkspaceIcon name="print" />{t('adminDashboard.header.printTimes', 'Zeiten drucken')}</button>}
                        {onCommand && <button type="button" onClick={event => { closeMenu(event); onCommand(); }}><AdminWorkspaceIcon name="search" />{t('adminWorkspace.commands', 'Befehle suchen')}<kbd>Ctrl K</kbd></button>}
                    </div>
                </details>}
            </div>
        </header>
    );
}

AdminWorkspaceHeader.propTypes = {
    t: PropTypes.func.isRequired,
    activeTab: PropTypes.string.isRequired,
    onCreateVacation: PropTypes.func,
    onPrint: PropTypes.func,
    onCommand: PropTypes.func,
    canManage: PropTypes.bool,
    context: PropTypes.node,
};
