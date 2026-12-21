import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Navbar from '../../components/Navbar';
import AccessiblePagesPanel from '../../components/AccessiblePagesPanel.jsx';
import ConfigurableDashboard from '../../components/dashboard/ConfigurableDashboard.jsx';
import { useAuth } from '../../context/AuthContext';
import { useNotification } from '../../context/NotificationContext';
import { useTranslation } from '../../context/LanguageContext';
import api from '../../utils/api';
import { useRefreshOnMutation } from '../../hooks/useRefreshOnMutation';
import { ACCESS_MANAGE, hasPageAccess } from '../../utils/pageAccess.js';
import { getUserDisplayName } from '../../utils/userDisplay';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useWorkspaceTabs } from '../../components/workspace/WorkspaceTabsContext.jsx';
import { useWorkspacePaneActive } from '../../components/workspace/WorkspacePaneContext.jsx';
import { WORKSPACE_TAB_STATE_KEY } from '../../components/workspace/workspaceRoutes.js';
import '../../styles/AdminDashboardScoped.css';
import jsPDF from "jspdf";

import AdminWeekSection from './AdminWeekSection';
import EditTimeModal from './EditTimeModal';
import PrintUserTimesModal from './PrintUserTimesModal';
import VacationCalendarAdmin from '../../components/VacationCalendarAdmin';
import AdminDashboardKpis from './AdminDashboardKpis';
import AdminDashboardOverview from './AdminDashboardOverview';
import AdminVacationRequests from './AdminVacationRequests';
import AdminCorrectionsList from './AdminCorrectionsList';
import AdminWorkspaceOverview from './AdminWorkspaceOverview';
import { AdminWorkspaceSidebar, AdminWorkspaceHeader } from './AdminWorkspaceChrome';
import AdminWorkspaceEmployees from './AdminWorkspaceEmployees';
import AdminWorkspaceRequests from './AdminWorkspaceRequests';
import { groupWorkspaceCorrections, isWorkspacePending, workspaceDepartment } from './adminWorkspaceData.js';
import './AdminWorkspace.css';
import { loadWorkspacePrintDays } from './adminWorkspaceLoading';

import {
    getMondayOfWeek,
    formatLocalDateYMD,
    addDays,
    minutesToHHMM,
    formatDate,
    formatDateWithWeekday,
    formatTime,
    isCurrentUserIncludedInTimeTracking,
    processEntriesForReport,
    selectTrackableUsers,
} from './adminDashboardUtils';

const INBOX_FILTER_STORAGE_KEY = 'adminDashboard_inboxFilters_v1';
const INBOX_VIEWS_STORAGE_KEY = 'adminDashboard_savedViews_v1';
const DASHBOARD_TAB_KEYS = ['overview', 'time', 'requests', 'calendar', 'modules'];
const getWorkspaceTeamKey = (user) => workspaceDepartment(user) || '__unassigned__';
const WORKSPACE_ACTION_STATE_KEY = 'adminDashboardAction';
// Only presentation actions can travel between dashboard panes; never mutations.
const WORKSPACE_ACTION_TABS = {
    createVacation: 'calendar', openAbsence: 'calendar',
    printOverview: 'time', focusNegativeBalances: 'time', focusPositiveBalances: 'time',
    focusIssueType: 'time', focusUser: 'time', focusUserDate: 'time',
    openVacations: 'requests', openCorrections: 'requests',
};
const ADMIN_DASHBOARD_REFRESH_SCOPES = [
    'time',
    'absence',
    'requests',
    'people',
    'holidays',
    'company',
];

const DEFAULT_INBOX_FILTERS = {
    status: 'pending',
    types: ['vacation', 'correction'],
    user: null,
    department: null,
    lowRiskOnly: false,
    savedViewId: 'builtin:pending',
};

const isBrowserEnvironment = () => typeof window !== 'undefined' && !!window.localStorage;

const getValidDashboardTab = (tabId, workspace = false) => (
    DASHBOARD_TAB_KEYS.includes(tabId) || (workspace && tabId === 'employees') ? tabId : 'overview'
);

const extractIsoDate = (value) => {
    if (!value) return null;
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        return formatLocalDateYMD(value);
    }
    if (typeof value === 'string') {
        const directMatch = value.match(/^(\d{4}-\d{2}-\d{2})/);
        if (directMatch) return directMatch[1];
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    return formatLocalDateYMD(parsed);
};

const parseIsoDateAsLocal = (isoDate) => {
    if (!isoDate || typeof isoDate !== 'string') return null;
    const parsed = new Date(`${isoDate}T00:00:00`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const getMondayIsoForDate = (isoDate) => {
    const parsed = parseIsoDateAsLocal(isoDate);
    return parsed ? formatLocalDateYMD(getMondayOfWeek(parsed)) : null;
};

const getCorrectionTargetDateIso = (correctionLike) => {
    if (!correctionLike) return null;
    const entries = Array.isArray(correctionLike.entries) ? correctionLike.entries : [];
    const firstEntry = entries[0] || correctionLike;
    return extractIsoDate(firstEntry?.desiredTimestamp)
        || extractIsoDate(correctionLike.desiredTimestamp)
        || extractIsoDate(correctionLike.requestDate)
        || extractIsoDate(firstEntry?.originalTimestamp)
        || extractIsoDate(correctionLike.originalTimestamp);
};

const makeDashboardSearch = (baseParams, updates = {}, options = {}) => {
    const params = options.preserve ? new URLSearchParams(baseParams) : new URLSearchParams();
    Object.entries(updates).forEach(([key, value]) => {
        if (value === null || value === undefined || value === '') {
            params.delete(key);
        } else {
            params.set(key, String(value));
        }
    });
    if (params.get('tab') === 'overview') {
        params.delete('tab');
    }
    return params.toString();
};

const loadStoredFilters = () => {
    if (!isBrowserEnvironment()) return null;
    try {
        const raw = window.localStorage.getItem(INBOX_FILTER_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        const types = Array.isArray(parsed.types) && parsed.types.length > 0
            ? parsed.types.filter((type) => ['vacation', 'correction'].includes(type))
            : DEFAULT_INBOX_FILTERS.types;
        return {
            ...DEFAULT_INBOX_FILTERS,
            ...parsed,
            types,
        };
    } catch (error) {
        console.error('Failed to parse stored inbox filters', error);
        return null;
    }
};

const loadStoredViews = () => {
    if (!isBrowserEnvironment()) return [];
    try {
        const raw = window.localStorage.getItem(INBOX_VIEWS_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((view) => view && typeof view === 'object' && view.id && view.filters);
    } catch (error) {
        console.error('Failed to parse stored inbox views', error);
        return [];
    }
};

const persistFilters = (filters, searchValue) => {
    if (!isBrowserEnvironment()) return;
    try {
        window.localStorage.setItem(INBOX_FILTER_STORAGE_KEY, JSON.stringify({ ...filters, query: searchValue }));
    } catch (error) {
        console.error('Failed to persist inbox filters', error);
    }
};

const persistViews = (views) => {
    if (!isBrowserEnvironment()) return;
    try {
        window.localStorage.setItem(INBOX_VIEWS_STORAGE_KEY, JSON.stringify(views));
    } catch (error) {
        console.error('Failed to persist inbox views', error);
    }
};

const isLowRiskCorrection = (corr) => {
    if (!corr) return false;
    const entries = Array.isArray(corr.entries) && corr.entries.length > 0 ? corr.entries : [corr];
    const firstEntry = entries[0] || {};
    const desired = new Date(firstEntry.desiredTimestamp || corr.desiredTimestamp || 0);
    const original = new Date(firstEntry.originalTimestamp || corr.originalTimestamp || 0);
    if (Number.isNaN(desired.getTime()) || Number.isNaN(original.getTime())) return false;
    const deltaMinutes = Math.abs(desired.getTime() - original.getTime()) / 60000;
    const desiredHour = desired.getHours();
    const withinWindow = desiredHour >= 6 && desiredHour <= 22;
    const singlePair = (entries?.length ?? 1) <= 2;
    return deltaMinutes <= 15 && withinWindow && singlePair && !corr.denied && !corr.approved;
};

const AdminDashboard = ({ experience = 'classic' }) => {
    const isWorkspace = experience === 'workspace';
    const dashboardBasePath = isWorkspace ? '/admin/dashboard-neu' : '/admin/dashboard';
    const { currentUser } = useAuth();
    const { notify } = useNotification();
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const workspace = useWorkspaceTabs();
    const paneActive = useWorkspacePaneActive();
    const workspaceRootRef = useRef(null);
    useEffect(() => {
        if (!isWorkspace || !paneActive) return;
        const root = workspaceRootRef.current;
        const chrome = root?.querySelector('.chrono-navbar-shell');
        if (!chrome) return;
        const measure = () => root.style.setProperty('--aw-chrome-height', `${chrome.getBoundingClientRect().height}px`);
        measure();
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        observer?.observe(chrome);
        window.addEventListener('resize', measure);
        return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
    }, [isWorkspace, paneActive]);
    const [searchParams] = useSearchParams();
    const canManageAdminDashboard = hasPageAccess(currentUser, 'adminDashboard', ACCESS_MANAGE)
        && (!isWorkspace || hasPageAccess(currentUser, 'adminDashboardWorkspace', ACCESS_MANAGE));

    const notifyAdminDashboardReadOnly = useCallback(() => {
        notify(
            t(
                'adminDashboard.readOnlyPermissions',
                'Nur Ansicht: Dieser Benutzer darf das Admin-Dashboard sehen, aber keine Freigaben oder Änderungen ausführen.'
            ),
            'warning'
        );
    }, [notify, t]);

    const [dailySummaries, setDailySummaries] = useState([]);
    const [allVacations, setAllVacations] = useState([]);
    const [allCorrections, setAllCorrections] = useState([]);
    const [users, setUsers] = useState([]);
    const [allSickLeaves, setAllSickLeaves] = useState([]);
    const [holidaysByCanton, setHolidaysByCanton] = useState({});
    const [isAdminPunching, setIsAdminPunching] = useState(false);
    const [workspaceIssueRows, setWorkspaceIssueRows] = useState(null);
    const [workspaceLoading, setWorkspaceLoading] = useState(isWorkspace);
    const [workspaceLoadError, setWorkspaceLoadError] = useState('');
    const [workspaceUpdatedAt, setWorkspaceUpdatedAt] = useState(null);
    const workspaceRequestRef = useRef(null);
    const workspaceDataReadyRef = useRef(false);
    const workspaceCalendarRef = useRef(null);
    const consumedWorkspaceActionRef = useRef(null);
    const consumedWorkspaceFocusRef = useRef(null);
    const [workspaceTargetsReady, setWorkspaceTargetsReady] = useState({ time: false, calendar: false });
    const workspaceTeam = isWorkspace ? (searchParams.get('team') || '') : '';
    const ensureDecisionAllowed = useCallback((throwOnError = false) => {
        if (isWorkspace && (workspaceLoading || workspaceLoadError || !workspaceDataReadyRef.current)) {
            const message = t('adminWorkspace.decisionsUnavailable', 'Freigaben sind erst nach dem vollständigen Laden der Daten möglich. Bitte erneut laden.');
            notify(message, 'warning');
            if (throwOnError) throw new Error(message);
            return false;
        }
        if (!canManageAdminDashboard) {
            notifyAdminDashboardReadOnly();
            if (throwOnError) throw new Error('Dashboard is read-only');
            return false;
        }
        return true;
    }, [isWorkspace, workspaceLoading, workspaceLoadError, canManageAdminDashboard, notifyAdminDashboardReadOnly, notify, t]);

    const [selectedMonday, setSelectedMonday] = useState(getMondayOfWeek(new Date()));
    const [editModalVisible, setEditModalVisible] = useState(false);
    const [editDate, setEditDate] = useState(null);
    const [editTargetUsername, setEditTargetUsername] = useState('');
    const [editDayEntries, setEditDayEntries] = useState([]);

    const [printUserModalVisible, setPrintUserModalVisible] = useState(false);
    const [printingUserTimes, setPrintingUserTimes] = useState(false);
    const [printUser, setPrintUser] = useState('');
    const [printUserStartDate, setPrintUserStartDate] = useState(formatLocalDateYMD(new Date()));
    const [printUserEndDate, setPrintUserEndDate] = useState(formatLocalDateYMD(new Date()));
    const [weeklyBalances, setWeeklyBalances] = useState([]);
    const defaultExpectedHours = 8.5;

    const {
        trackableUsers,
        fallbackApplied: didFallbackTrackableUsers,
        excludedUsernames,
    } = useMemo(
        () => selectTrackableUsers(users),
        [users]
    );

    const trackableUsernames = useMemo(() => {
        if (!Array.isArray(trackableUsers) || trackableUsers.length === 0) {
            return new Set();
        }
        return new Set(
            trackableUsers
                .map(user => user?.username)
                .filter(Boolean)
        );
    }, [trackableUsers]);

    const canCurrentAdminPunch = useMemo(
        () => isCurrentUserIncludedInTimeTracking(currentUser, users),
        [currentUser, users]
    );

    const storedFilters = useMemo(() => loadStoredFilters(), []);
    const [inboxFilters, setInboxFilters] = useState(storedFilters || DEFAULT_INBOX_FILTERS);
    const [inboxSearch, setInboxSearch] = useState(() => (storedFilters?.query ? String(storedFilters.query) : ''));
    const [customViews, setCustomViews] = useState(() => loadStoredViews());
    const [activeMainTab, setActiveMainTab] = useState(() => getValidDashboardTab(searchParams.get('tab'), isWorkspace));
    const [vacationOpenSignal, setVacationOpenSignal] = useState(0);
    const [correctionOpenSignal, setCorrectionOpenSignal] = useState(0);

    const weekSectionRef = useRef(null);
    const attachWorkspaceWeek = useCallback((instance) => {
        weekSectionRef.current = instance;
        if (instance) setWorkspaceTargetsReady(previous => previous.time ? previous : { ...previous, time: true });
    }, []);
    const attachWorkspaceCalendar = useCallback((instance) => {
        workspaceCalendarRef.current = instance;
        if (instance) setWorkspaceTargetsReady(previous => previous.calendar ? previous : { ...previous, calendar: true });
    }, []);
    const vacationSectionRef = useRef(null);
    const correctionSectionRef = useRef(null);
    const gSequenceRef = useRef({ last: 0, count: 0 });

    const queueScrollTo = useCallback((ref) => {
        if (typeof window === 'undefined') return;
        window.setTimeout(() => {
            ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 0);
    }, []);

    const navigateDashboard = useCallback((updates = {}, options = {}) => {
        const search = makeDashboardSearch(searchParams, {
            ...(isWorkspace && workspaceTeam ? { team: workspaceTeam } : {}),
            ...updates,
        }, { preserve: options.preserve });
        navigate({
            pathname: dashboardBasePath,
            search: search ? `?${search}` : '',
        }, {
            replace: !!options.replace,
            state: options.state,
        });
    }, [navigate, searchParams, dashboardBasePath, isWorkspace, workspaceTeam]);

    const workspaceTabSearches = useRef(new Map());
    if (isWorkspace && paneActive) workspaceTabSearches.current.set(getValidDashboardTab(searchParams.get('tab'), true), searchParams.toString());
    const openDashboardTab = useCallback((tabId, options = {}) => {
        const normalizedTab = getValidDashboardTab(tabId, isWorkspace);
        if (isWorkspace) {
            const saved = new URLSearchParams(workspaceTabSearches.current.get(normalizedTab) || '');
            if ((saved.get('team') || '') !== workspaceTeam) {
                ['focusUser', 'focusDate', 'requestUser', 'requestType', 'requestId'].forEach(key => saved.delete(key));
            }
            const search = makeDashboardSearch(saved, { tab: normalizedTab, team: workspaceTeam }, { preserve: true });
            navigate({ pathname: dashboardBasePath, search: search ? `?${search}` : '' }, options);
            return;
        }
        setActiveMainTab(normalizedTab);
        setActiveIssuePill(null);
        navigateDashboard({
            tab: normalizedTab,
            week: null,
            focusUser: null,
            focusDate: null,
            requestType: null,
            requestId: null,
            ...(isWorkspace && workspaceTeam ? { team: workspaceTeam } : {}),
        }, options);
    }, [navigateDashboard, isWorkspace, workspaceTeam, navigate, dashboardBasePath]);

    const navigateWorkspaceAction = useCallback((type, value, updates = {}) => {
        const tab = WORKSPACE_ACTION_TABS[type];
        if (!tab) return;
        navigateDashboard({ tab, ...updates }, {
            state: { [WORKSPACE_ACTION_STATE_KEY]: {
                id: crypto.randomUUID(), type, value,
            } },
        });
    }, [navigateDashboard]);

    const handleNavigateToVacations = useCallback(() => {
        if (isWorkspace) return navigateWorkspaceAction('openVacations');
        openDashboardTab('requests');
        setVacationOpenSignal((prev) => prev + 1);
        queueScrollTo(vacationSectionRef);
    }, [isWorkspace, navigateWorkspaceAction, openDashboardTab, queueScrollTo]);

    const handleNavigateToCorrections = useCallback(() => {
        if (isWorkspace) return navigateWorkspaceAction('openCorrections');
        openDashboardTab('requests');
        setCorrectionOpenSignal((prev) => prev + 1);
        queueScrollTo(correctionSectionRef);
    }, [isWorkspace, navigateWorkspaceAction, openDashboardTab, queueScrollTo]);

    const handleOpenUserOverview = useCallback((username) => {
        if (!username) return;
        navigate(`${dashboardBasePath}/mitarbeiter/${encodeURIComponent(username)}`, {
            state: isWorkspace ? { dashboardReturnTo: `${dashboardBasePath}${location.search}` } : undefined,
        });
    }, [navigate, dashboardBasePath, isWorkspace, location.search]);

    const filteredWeeklyBalances = useMemo(() => {
        if (!Array.isArray(weeklyBalances) || weeklyBalances.length === 0) {
            return [];
        }

        if (trackableUsernames.size === 0) {
            if (didFallbackTrackableUsers || excludedUsernames.size === 0) {
                return weeklyBalances.filter(entry => entry?.username);
            }

            return weeklyBalances.filter(
                entry => entry?.username && !excludedUsernames.has(entry.username)
            );
        }

        return weeklyBalances.filter(entry => entry?.username && trackableUsernames.has(entry.username));
    }, [weeklyBalances, trackableUsernames, didFallbackTrackableUsers, excludedUsernames]);

    const userMap = useMemo(() => {
        const map = new Map();
        users.forEach((user) => {
            if (user?.username) {
                map.set(user.username, user);
            }
        });
        return map;
    }, [users]);

    const myDepartment = currentUser?.departmentName || null;

    const inboxItems = useMemo(() => {
        const vacationItems = (Array.isArray(allVacations) ? allVacations : []).map((vac) => {
            const user = userMap.get(vac.username);
            const priorityDate = vac.startDate || vac.createdAt || vac.requestedAt;
            const parsedPriority = priorityDate ? new Date(priorityDate) : null;
            const priority = parsedPriority && !Number.isNaN(parsedPriority.getTime())
                ? parsedPriority.getTime()
                : Number.MAX_SAFE_INTEGER;
            return {
                id: `vac-${vac.id}`,
                entityId: vac.id,
                type: 'vacation',
                status: vac.approved ? 'approved' : vac.denied ? 'denied' : 'pending',
                username: vac.username,
                displayName: user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() : vac.username,
                department: user?.departmentName || null,
                startDate: vac.startDate,
                endDate: vac.endDate,
                createdAt: vac.createdAt || vac.requestedAt,
                requestedAt: vac.requestedAt,
                priority,
                flags: {
                    halfDay: !!vac.halfDay,
                    usesOvertime: !!vac.usesOvertime,
                    companyVacation: !!vac.companyVacation,
                },
                isLowRisk: false,
                raw: vac,
            };
        });

        const correctionItems = (Array.isArray(allCorrections) ? allCorrections : []).map((corr) => {
            const user = userMap.get(corr.username);
            const priorityDate = corr.requestDate || corr.desiredTimestamp || corr.originalTimestamp;
            const parsedPriority = priorityDate ? new Date(priorityDate) : null;
            const priority = parsedPriority && !Number.isNaN(parsedPriority.getTime())
                ? parsedPriority.getTime()
                : Number.MAX_SAFE_INTEGER;
            const normalizedEntries = Array.isArray(corr.entries) ? corr.entries : [];
            return {
                id: `corr-${corr.id}`,
                entityId: corr.id,
                type: 'correction',
                status: corr.approved ? 'approved' : corr.denied ? 'denied' : 'pending',
                username: corr.username,
                displayName: user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() : corr.username,
                department: user?.departmentName || null,
                createdAt: corr.requestDate,
                reason: corr.reason,
                priority,
                flags: {
                    entryCount: normalizedEntries.length,
                },
                entries: normalizedEntries,
                isLowRisk: isLowRiskCorrection(corr),
                raw: corr,
            };
        });

        return [...vacationItems, ...correctionItems].sort((a, b) => a.priority - b.priority);
    }, [allVacations, allCorrections, userMap]);

    const belongsToActiveTeam = useCallback(item => !isWorkspace || !workspaceTeam
        || getWorkspaceTeamKey(userMap.get(item.username)) === workspaceTeam, [isWorkspace, workspaceTeam, userMap]);

    const filteredInboxItems = useMemo(() => {
        let list = inboxItems.filter(belongsToActiveTeam);
        const { status, types, user, department, lowRiskOnly } = inboxFilters;
        if (status && status !== 'all') {
            list = list.filter((item) => item.status === status);
        }
        if (Array.isArray(types) && types.length > 0) {
            list = list.filter((item) => types.includes(item.type));
        }
        if (user) {
            list = list.filter((item) => item.username === user);
        }
        if (department) {
            list = list.filter((item) => (item.department || null) === department);
        }
        if (lowRiskOnly) {
            list = list.filter((item) => item.isLowRisk);
        }
        if (inboxSearch) {
            const query = inboxSearch.toLowerCase();
            list = list.filter((item) => {
                return [
                    item.username,
                    item.displayName,
                    item.reason,
                    item.type,
                    item.raw?.startDate,
                    item.raw?.endDate,
                ].some((value) => (value || '').toString().toLowerCase().includes(query));
            });
        }
        return list;
    }, [inboxItems, inboxFilters, inboxSearch, belongsToActiveTeam]);

    const [paletteOpen, setPaletteOpen] = useState(false);
    const [paletteQuery, setPaletteQuery] = useState('');
    const [paletteActiveIndex, setPaletteActiveIndex] = useState(0);
    const paletteInputRef = useRef(null);
    const searchInputRef = useRef(null);
    const searchDebounceRef = useRef(null);

    const [selectedInboxIds, setSelectedInboxIds] = useState([]);
    const [focusedInboxId, setFocusedInboxId] = useState(null);
    const [lastFocusedIndex, setLastFocusedIndex] = useState(null);
    const [activeQuickFilter, setActiveQuickFilter] = useState(inboxFilters.savedViewId || 'builtin:pending');
    const [decisionDrafts, setDecisionDrafts] = useState({});

    const lowRiskPending = useMemo(() => inboxItems.filter((item) => belongsToActiveTeam(item)
        && item.type === 'correction' && item.isLowRisk && item.status === 'pending'), [inboxItems, belongsToActiveTeam]);

    useEffect(() => {
        setSelectedInboxIds((prev) => prev.filter((id) => filteredInboxItems.some((item) => item.id === id)));
        if (filteredInboxItems.length === 0) {
            setFocusedInboxId(null);
            setLastFocusedIndex(null);
            return;
        }
        if (!focusedInboxId || !filteredInboxItems.some((item) => item.id === focusedInboxId)) {
            setFocusedInboxId(filteredInboxItems[0].id);
            setLastFocusedIndex(0);
        } else {
            const idx = filteredInboxItems.findIndex((item) => item.id === focusedInboxId);
            setLastFocusedIndex(idx);
        }
    }, [filteredInboxItems, focusedInboxId]);

    const focusedInboxItem = useMemo(() => {
        if (!focusedInboxId) return null;
        return filteredInboxItems.find((item) => item.id === focusedInboxId) || null;
    }, [filteredInboxItems, focusedInboxId]);

    const applyFilter = useCallback((modifier, savedViewId = null) => {
        setInboxFilters((prev) => {
            const draft = typeof modifier === 'function' ? modifier({ ...prev }) : { ...prev, ...modifier };
            const next = { ...prev, ...draft };
            if (!Array.isArray(next.types) || next.types.length === 0) {
                next.types = [...DEFAULT_INBOX_FILTERS.types];
            } else {
                next.types = Array.from(new Set(next.types));
            }
            next.savedViewId = savedViewId;
            return next;
        });
        setActiveQuickFilter(savedViewId || 'custom');
    }, []);

    const clearSelection = useCallback(() => {
        setSelectedInboxIds([]);
    }, []);

    const clearSavedView = useCallback(() => {
        setInboxFilters((prev) => {
            if (!prev.savedViewId) return prev;
            return { ...prev, savedViewId: null };
        });
        setActiveQuickFilter('custom');
    }, []);

    const applyQuickFilter = useCallback((filterId) => {
        clearSelection();
        setInboxSearch('');
        switch (filterId) {
            case 'builtin:pending':
                applyFilter({
                    status: 'pending',
                    types: ['vacation', 'correction'],
                    user: null,
                    department: null,
                    lowRiskOnly: false,
                }, 'builtin:pending');
                break;
            case 'builtin:vacations':
                applyFilter({
                    status: 'pending',
                    types: ['vacation'],
                    user: null,
                    department: null,
                    lowRiskOnly: false,
                }, 'builtin:vacations');
                break;
            case 'builtin:corrections':
                applyFilter({
                    status: 'pending',
                    types: ['correction'],
                    user: null,
                    department: null,
                    lowRiskOnly: false,
                }, 'builtin:corrections');
                break;
            case 'builtin:lowRisk':
                applyFilter({
                    status: 'pending',
                    types: ['correction'],
                    lowRiskOnly: true,
                    user: null,
                    department: null,
                }, 'builtin:lowRisk');
                break;
            case 'builtin:department':
                if (myDepartment) {
                    applyFilter({
                        status: 'pending',
                        department: myDepartment,
                        user: null,
                        lowRiskOnly: false,
                    }, 'builtin:department');
                }
                break;
            case 'builtin:approved':
                applyFilter({
                    status: 'approved',
                    lowRiskOnly: false,
                }, 'builtin:approved');
                break;
            case 'builtin:denied':
                applyFilter({
                    status: 'denied',
                    lowRiskOnly: false,
                }, 'builtin:denied');
                break;
            default:
                applyFilter({}, filterId);
        }
    }, [applyFilter, clearSelection, myDepartment]);

    const builtInViews = useMemo(() => {
        const views = [
            {
                id: 'builtin:pending',
                label: t('adminDashboard.inbox.views.pending', 'Alle offen'),
                description: t('adminDashboard.inbox.views.pendingHint', 'Urlaub + Korrekturen · Status offen'),
                action: () => applyQuickFilter('builtin:pending'),
            },
            {
                id: 'builtin:vacations',
                label: t('adminDashboard.inbox.views.vacations', 'Urlaubscenter'),
                description: t('adminDashboard.inbox.views.vacationsHint', 'Nur Urlaubsanträge anzeigen'),
                action: () => applyQuickFilter('builtin:vacations'),
            },
            {
                id: 'builtin:corrections',
                label: t('adminDashboard.inbox.views.corrections', 'Korrekturcenter'),
                description: t('adminDashboard.inbox.views.correctionsHint', 'Nur Korrekturanträge anzeigen'),
                action: () => applyQuickFilter('builtin:corrections'),
            },
            {
                id: 'builtin:lowRisk',
                label: t('adminDashboard.inbox.views.lowRisk', '≤15 Min Low-Risk'),
                description: t('adminDashboard.inbox.views.lowRiskHint', 'Schnell genehmigbare Änderungen'),
                action: () => applyQuickFilter('builtin:lowRisk'),
            },
        ];
        if (myDepartment) {
            views.push({
                id: 'builtin:department',
                label: t('adminDashboard.inbox.views.myDepartment', 'Meine Abteilung'),
                description: t('adminDashboard.inbox.views.myDepartmentHint', 'Filter auf eigenes Team setzen'),
                action: () => applyQuickFilter('builtin:department'),
            });
        }
        views.push(
            {
                id: 'builtin:approved',
                label: t('adminDashboard.inbox.views.approved', 'Genehmigt'),
                description: t('adminDashboard.inbox.views.approvedHint', 'Historie genehmigter Anträge'),
                action: () => applyQuickFilter('builtin:approved'),
            },
            {
                id: 'builtin:denied',
                label: t('adminDashboard.inbox.views.denied', 'Abgelehnt'),
                description: t('adminDashboard.inbox.views.deniedHint', 'Abgelehnte Anträge im Blick behalten'),
                action: () => applyQuickFilter('builtin:denied'),
            },
        );
        return views;
    }, [applyQuickFilter, myDepartment, t]);

    const handleApplyCustomView = useCallback((view) => {
        if (!view) return;
        clearSelection();
        setInboxSearch(view.query || '');
        const filters = view.filters ? { ...view.filters } : {};
        delete filters.savedViewId;
        applyFilter(filters, view.id);
    }, [applyFilter, clearSelection]);

    const handleSaveCurrentView = useCallback(() => {
        if (!isBrowserEnvironment()) return;
        const name = window.prompt(t('adminDashboard.inbox.saveViewPrompt', 'Ansicht speichern als…'));
        if (!name) return;
        const filtersToStore = { ...inboxFilters };
        delete filtersToStore.savedViewId;
        const newView = {
            id: `custom-${Date.now()}`,
            label: name,
            filters: filtersToStore,
            query: inboxSearch,
        };
        setCustomViews((prev) => [...prev, newView]);
        applyFilter(filtersToStore, newView.id);
        setInboxSearch(inboxSearch);
    }, [inboxFilters, inboxSearch, applyFilter, t]);

    const handleDeleteView = useCallback((viewId) => {
        setCustomViews((prev) => prev.filter((view) => view.id !== viewId));
        if (inboxFilters.savedViewId === viewId) {
            applyQuickFilter('builtin:pending');
        }
    }, [applyQuickFilter, inboxFilters.savedViewId]);

    const handleRequestFocus = useCallback((item, index) => {
        if (!item) return;
        setFocusedInboxId(item.id);
        setLastFocusedIndex(index);
    }, []);

    const handleToggleSelect = useCallback((item) => {
        if (!item) return;
        setSelectedInboxIds((prev) => {
            if (prev.includes(item.id)) {
                return prev.filter((id) => id !== item.id);
            }
            return [...prev, item.id];
        });
    }, []);

    const handleToggleRange = useCallback((indexA, indexB) => {
        if (typeof indexA !== 'number' || typeof indexB !== 'number') return;
        const [start, end] = indexA < indexB ? [indexA, indexB] : [indexB, indexA];
        const idsInRange = filteredInboxItems.slice(start, end + 1).map((item) => item.id);
        setSelectedInboxIds((prev) => Array.from(new Set([...prev, ...idsInRange])));
    }, [filteredInboxItems]);

    const updateDecisionDraft = useCallback((itemId, value) => {
        setDecisionDrafts((prev) => ({ ...prev, [itemId]: value }));
    }, []);

    const approveItem = useCallback(async (item, comment = '', options = {}) => {
        if (!item) return;
        if (item.type === 'vacation') {
            await handleApproveVacation(item.entityId, comment, options);
        } else {
            await handleApproveCorrection(item.entityId, comment, options);
        }
        setDecisionDrafts((prev) => {
            const next = { ...prev };
            delete next[item.id];
            return next;
        });
    }, [handleApproveVacation, handleApproveCorrection]);

    const denyItem = useCallback(async (item, comment = '', options = {}) => {
        if (!item) return;
        if (item.type === 'vacation') {
            await handleDenyVacation(item.entityId, comment, options);
        } else {
            await handleDenyCorrection(item.entityId, comment, options);
        }
        setDecisionDrafts((prev) => {
            const next = { ...prev };
            delete next[item.id];
            return next;
        });
    }, [handleDenyVacation, handleDenyCorrection]);

    const handleBulkApproveSelection = useCallback(async () => {
        if (!ensureDecisionAllowed()) return;
        const candidates = filteredInboxItems.filter((item) => selectedInboxIds.includes(item.id) && item.status === 'pending');
        if (candidates.length === 0) return;
        await Promise.all(candidates.map((item) => approveItem(
            item,
            decisionDrafts[item.id] || '',
            { reload: false },
        )));
        clearSelection();
    }, [approveItem, ensureDecisionAllowed, clearSelection, decisionDrafts, filteredInboxItems, selectedInboxIds]);

    const handleBulkDenySelection = useCallback(async () => {
        if (!ensureDecisionAllowed()) return;
        const candidates = filteredInboxItems.filter((item) => selectedInboxIds.includes(item.id) && item.status === 'pending');
        if (candidates.length === 0) return;
        await Promise.all(candidates.map((item) => denyItem(
            item,
            decisionDrafts[item.id] || '',
            { reload: false },
        )));
        clearSelection();
    }, [ensureDecisionAllowed, clearSelection, decisionDrafts, denyItem, filteredInboxItems, selectedInboxIds]);

    const handleAutoApproveLowRisk = useCallback(async () => {
        if (!ensureDecisionAllowed()) return;
        const candidates = lowRiskPending.filter((item) => item.status === 'pending' && item.isLowRisk);
        if (candidates.length === 0) {
            notify(t('adminDashboard.actionStream.noLowRisk', 'Keine Low-Risk-Korrekturen gefunden.'), 'info');
            return;
        }
        await Promise.all(candidates.map((item) => approveItem(
            item,
            decisionDrafts[item.id] || '',
            { reload: false },
        )));
        clearSelection();
        notify(
            t('adminDashboard.bulkDone', {
                count: candidates.length,
                defaultValue: '{{count}} Anträge verarbeitet',
                returnObjects: false,
            }),
            'success',
        );
    }, [approveItem, ensureDecisionAllowed, clearSelection, decisionDrafts, lowRiskPending, notify, t]);

    const commandList = useMemo(() => {
        const base = [
            {
                id: 'cmd-vacations',
                label: t('adminDashboard.commandPalette.openVacations', 'Urlaubscenter öffnen'),
                action: () => handleNavigateToVacations(),
            },
            {
                id: 'cmd-corrections',
                label: t('adminDashboard.commandPalette.openCorrections', 'Korrekturcenter öffnen'),
                action: () => handleNavigateToCorrections(),
            },
            {
                id: 'cmd-today-week',
                label: t('adminDashboard.commandPalette.jumpToday', 'Zu aktueller Woche springen'),
                action: () => handleCurrentWeek(),
            },
            {
                id: 'cmd-low-risk',
                label: t('adminDashboard.commandPalette.fixLowRisk', 'Offene ≤15 Min fixen'),
                action: () => handleAutoApproveLowRisk(),
            },
        ];
        const userCommands = users
            .filter((user) => user?.username)
            .slice(0, 25)
            .map((user) => ({
                id: `user-${user.username}`,
                label: t('adminDashboard.commandPalette.focusUser', 'User {{name}} fokussieren', {
                    name: `${user.firstName || ''} ${user.lastName || user.username}`.trim(),
                }),
                action: () => handleFocusUserFromTask(user.username),
            }));
        return [...base, ...userCommands];
    }, [handleAutoApproveLowRisk, handleFocusUserFromTask, handleCurrentWeek, handleNavigateToCorrections, handleNavigateToVacations, t, users]);

    const filteredCommands = useMemo(() => {
        if (!paletteQuery) return commandList;
        const query = paletteQuery.toLowerCase();
        return commandList.filter((command) => command.label.toLowerCase().includes(query));
    }, [commandList, paletteQuery]);

    const handleExecuteCommand = useCallback((command) => {
        if (!command) return;
        setPaletteOpen(false);
        command.action?.();
    }, []);

    useEffect(() => {
        if (paletteOpen) {
            setPaletteQuery('');
            setPaletteActiveIndex(0);
            requestAnimationFrame(() => {
                paletteInputRef.current?.focus();
            });
        }
    }, [paletteOpen]);

    useEffect(() => {
        if (paletteActiveIndex >= filteredCommands.length) {
            setPaletteActiveIndex(Math.max(filteredCommands.length - 1, 0));
        }
    }, [filteredCommands, paletteActiveIndex]);

    useEffect(() => () => {
        if (searchDebounceRef.current) {
            clearTimeout(searchDebounceRef.current);
        }
    }, []);

    const handleSearchTermChange = useCallback((value) => {
        if (searchDebounceRef.current) {
            clearTimeout(searchDebounceRef.current);
        }
        searchDebounceRef.current = setTimeout(() => {
            searchDebounceRef.current = null;
            setInboxSearch(value);
            if (value && inboxFilters.savedViewId) {
                clearSavedView();
            }
            if (value) {
                setActiveQuickFilter('custom');
            }
        }, 120);
    }, [clearSavedView, inboxFilters.savedViewId]);

    useEffect(() => {
        const handleKey = (event) => {
            const target = event.target;
            const isTypingTarget = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
                event.preventDefault();
                setPaletteOpen((prev) => !prev);
                return;
            }

            if (event.key === '?' && !paletteOpen && !isTypingTarget) {
                event.preventDefault();
                notify(t('adminDashboard.shortcutCheatsheet', 'Shortcuts: J/K=Zeile · O=Öffnen · A=Approve · D=Deny · B=Bulk-Select · /=Suche · G G=Heute · H/L=Woche ±'), 'info');
                return;
            }

            if (paletteOpen) {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    setPaletteOpen(false);
                    return;
                }
                if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setPaletteActiveIndex((prev) => Math.min(prev + 1, Math.max(filteredCommands.length - 1, 0)));
                    return;
                }
                if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setPaletteActiveIndex((prev) => Math.max(prev - 1, 0));
                    return;
                }
                if (event.key === 'Enter') {
                    event.preventDefault();
                    const command = filteredCommands[paletteActiveIndex];
                    if (command) {
                        handleExecuteCommand(command);
                    }
                    return;
                }
                return;
            }

            if (isTypingTarget) return;

            const key = event.key.toLowerCase();

            if (key === '/') {
                event.preventDefault();
                clearSavedView();
                searchInputRef.current?.focus();
                return;
            }

            if (key === 'h') {
                event.preventDefault();
                weekSectionRef.current?.handlePrevWeek?.();
                return;
            }

            if (key === 'l') {
                event.preventDefault();
                weekSectionRef.current?.handleNextWeek?.();
                return;
            }

            if (key === 'g') {
                const now = Date.now();
                if (now - gSequenceRef.current.last < 600) {
                    gSequenceRef.current.count += 1;
                } else {
                    gSequenceRef.current.count = 1;
                }
                gSequenceRef.current.last = now;
                if (gSequenceRef.current.count >= 2) {
                    event.preventDefault();
                    handleCurrentWeek();
                    gSequenceRef.current.count = 0;
                }
                return;
            }

            if (key === 'j') {
                event.preventDefault();
                if (filteredInboxItems.length === 0) return;
                const nextIndex = Math.min((lastFocusedIndex ?? 0) + 1, filteredInboxItems.length - 1);
                handleRequestFocus(filteredInboxItems[nextIndex], nextIndex);
                return;
            }

            if (key === 'k') {
                event.preventDefault();
                if (filteredInboxItems.length === 0) return;
                const nextIndex = Math.max((lastFocusedIndex ?? 0) - 1, 0);
                handleRequestFocus(filteredInboxItems[nextIndex], nextIndex);
                return;
            }

            if (key === 'o' || key === 'enter') {
                if (focusedInboxItem) {
                    event.preventDefault();
                    handleToggleSelect(focusedInboxItem);
                }
                return;
            }

            if (key === 'a') {
                if (focusedInboxItem && focusedInboxItem.status === 'pending') {
                    event.preventDefault();
                    approveItem(focusedInboxItem, decisionDrafts[focusedInboxItem.id] || '');
                }
                return;
            }

            if (key === 'd') {
                if (focusedInboxItem && focusedInboxItem.status === 'pending') {
                    event.preventDefault();
                    denyItem(focusedInboxItem, decisionDrafts[focusedInboxItem.id] || '');
                }
                return;
            }

            if (key === 'b') {
                if (focusedInboxItem) {
                    event.preventDefault();
                    handleToggleSelect(focusedInboxItem);
                }
            }
        };

        window.addEventListener('keydown', handleKey);
        return () => window.removeEventListener('keydown', handleKey);
    }, [approveItem, clearSavedView, decisionDrafts, denyItem, filteredCommands, filteredInboxItems, focusedInboxItem, handleCurrentWeek, handleExecuteCommand, handleRequestFocus, handleToggleSelect, lastFocusedIndex, notify, paletteActiveIndex, paletteOpen, t]);

    const [issueSummary, setIssueSummary] = useState({
        missing: 0,
        incomplete: 0,
        autoCompleted: 0,
        holidayPending: 0,
        totalWithIssue: 0,
    });
    const [activeIssuePill, setActiveIssuePill] = useState(null);

    const scheduleNextFrame = useCallback((callback) => {
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
            window.requestAnimationFrame(callback);
        } else {
            setTimeout(callback, 0);
        }
    }, []);

    const handleIssueSummaryUpdate = useCallback((summary) => {
        if (!summary) {
            return;
        }

        setIssueSummary(prevSummary => {
            if (!prevSummary) {
                return summary;
            }

            const keysToCompare = ['missing', 'incomplete', 'autoCompleted', 'holidayPending', 'totalWithIssue'];
            const hasChanges = keysToCompare.some(key => (prevSummary[key] || 0) !== (summary[key] || 0));

            return hasChanges ? summary : prevSummary;
        });
    }, []);

    const handleFocusIssues = useCallback((filterKey) => {
        if (isWorkspace) return navigateWorkspaceAction('focusIssueType', filterKey);
        openDashboardTab('time');
        setActiveIssuePill(filterKey);
        scheduleNextFrame(() => {
            if (weekSectionRef.current?.focusIssueType) {
                weekSectionRef.current.focusIssueType(filterKey);
            }
        });
    }, [isWorkspace, navigateWorkspaceAction, openDashboardTab, scheduleNextFrame]);

    const handleResetIssueFilters = useCallback(() => {
        setActiveIssuePill(null);
        weekSectionRef.current?.resetIssueFilters?.();
    }, []);

    const handleShowIssueOverview = useCallback(() => {
        handleFocusIssues('all');
    }, [handleFocusIssues]);

    const handleFocusNegativeBalances = useCallback(() => {
        if (isWorkspace) return navigateWorkspaceAction('focusNegativeBalances');
        openDashboardTab('time');
        setActiveIssuePill(null);
        scheduleNextFrame(() => {
            weekSectionRef.current?.focusNegativeBalances?.();
        });
    }, [isWorkspace, navigateWorkspaceAction, openDashboardTab, scheduleNextFrame]);

    const handleFocusPositiveBalances = useCallback(() => {
        if (isWorkspace) return navigateWorkspaceAction('focusPositiveBalances');
        openDashboardTab('time');
        setActiveIssuePill(null);
        scheduleNextFrame(() => {
            weekSectionRef.current?.focusPositiveBalances?.();
        });
    }, [isWorkspace, navigateWorkspaceAction, openDashboardTab, scheduleNextFrame]);

    function handleFocusUserFromTask(username) {
        if (!username) return;
        if (isWorkspace) return navigateWorkspaceAction('focusUser', username);
        openDashboardTab('time');
        setActiveIssuePill(null);
        scheduleNextFrame(() => {
            weekSectionRef.current?.focusUser?.(username);
        });
    }

    useEffect(() => {
        persistFilters(inboxFilters, inboxSearch);
    }, [inboxFilters, inboxSearch]);

    useEffect(() => {
        persistViews(customViews);
    }, [customViews]);

    const isSuperAdmin = !!currentUser?.roles?.includes('ROLE_SUPERADMIN');

    const companyFeatureSet = useMemo(() => {
        const keys = currentUser?.companyFeatureKeys;
        if (!keys) return new Set();
        if (Array.isArray(keys)) return new Set(keys);
        return new Set(Object.values(keys));
    }, [currentUser?.companyFeatureKeys]);

    const hasFeature = useCallback((featureKey) => {
        if (!featureKey) return true;
        if (isSuperAdmin) return true;
        return companyFeatureSet.has(featureKey);
    }, [companyFeatureSet, isSuperAdmin]);

    const handleOpenAnalytics = useCallback(() => {
        navigate('/admin/analytics');
    }, [navigate]);

    const issueChipConfig = useMemo(() => ([
        {
            key: 'missing',
            icon: '❗',
            label: t('adminDashboard.issueRibbon.missing', 'Fehlende Zeiten'),
            count: issueSummary.missing,
        },
        {
            key: 'incomplete',
            icon: '⚠️',
            label: t('adminDashboard.issueRibbon.incomplete', 'Unvollständig'),
            count: issueSummary.incomplete,
        },
        {
            key: 'autoCompleted',
            icon: '🤖',
            label: t('adminDashboard.issueRibbon.autoCompleted', 'Auto beendet'),
            count: issueSummary.autoCompleted,
        },
        {
            key: 'holidayPending',
            icon: '🎉',
            label: t('adminDashboard.issueRibbon.holidayPending', 'Feiertag offen'),
            count: issueSummary.holidayPending,
        },
    ]), [issueSummary, t]);

    const hasIssues = issueSummary.totalWithIssue > 0;

    useEffect(() => {
        if (!hasIssues && activeIssuePill !== null) {
            setActiveIssuePill(null);
        }
    }, [hasIssues, activeIssuePill]);

    const dashboardSearchKey = searchParams.toString();

    const focusedRequest = useMemo(() => {
        const params = new URLSearchParams(dashboardSearchKey);
        if (getValidDashboardTab(params.get('tab')) !== 'requests') {
            return null;
        }
        const type = params.get('requestType');
        const id = params.get('requestId');
        if (!['vacation', 'correction'].includes(type) || !id) {
            return null;
        }
        return { type, id };
    }, [dashboardSearchKey]);

    const timeFocusTarget = useMemo(() => {
        const params = new URLSearchParams(dashboardSearchKey);
        if (getValidDashboardTab(params.get('tab')) !== 'time') {
            return null;
        }
        const username = params.get('focusUser');
        const dateIso = extractIsoDate(params.get('focusDate'));
        if (!username) return null;
        return { username, dateIso };
    }, [dashboardSearchKey]);

    useEffect(() => {
        const params = new URLSearchParams(dashboardSearchKey);
        const nextTab = getValidDashboardTab(params.get('tab'), isWorkspace);
        setActiveMainTab(prev => (prev === nextTab ? prev : nextTab));

        const weekIso = extractIsoDate(params.get('week'));
        if (weekIso) {
            const parsedWeekDate = parseIsoDateAsLocal(weekIso);
            if (parsedWeekDate) {
                const nextMonday = getMondayOfWeek(parsedWeekDate);
                setSelectedMonday(prev => (
                    prev.getTime() === nextMonday.getTime() ? prev : nextMonday
                ));
            }
        }
    }, [dashboardSearchKey, isWorkspace]);

    useEffect(() => {
        if (isWorkspace || activeMainTab !== 'time' || !timeFocusTarget?.username) return undefined;

        let cancelled = false;
        const runFocus = () => {
            if (cancelled) return;
            weekSectionRef.current?.focusUserDate?.(
                timeFocusTarget.username,
                timeFocusTarget.dateIso,
                'request_focus'
            );
        };

        scheduleNextFrame(runFocus);
        const timeoutId = window.setTimeout(runFocus, 120);

        return () => {
            cancelled = true;
            window.clearTimeout(timeoutId);
        };
    }, [
        isWorkspace,
        activeMainTab,
        timeFocusTarget,
        selectedMonday,
        users.length,
        dailySummaries.length,
        scheduleNextFrame,
    ]);

    const handlePrintTimesFromHeader = useCallback(() => {
        if (isWorkspace) return navigateWorkspaceAction('printOverview');
        openDashboardTab('time');
        scheduleNextFrame(() => {
            weekSectionRef.current?.printOverview?.();
        });
    }, [isWorkspace, navigateWorkspaceAction, openDashboardTab, scheduleNextFrame]);

    const fetchUsers = useCallback(async () => {
        try {
            const res = await api.get('/api/admin/users');
            setUsers(Array.isArray(res.data) ? res.data : []);
        } catch (err) {
            console.error('Error loading users', err);
            notify(t('errors.fetchUsersError', 'Fehler beim Laden der Benutzer.'), 'error');
        }
    }, [notify, t]);

    const fetchAllDailySummaries = useCallback(async () => {
        try {
            const res = await api.get('/api/admin/timetracking/all-summaries');
            setDailySummaries(Array.isArray(res.data) ? res.data : []);
        } catch (err) {
            console.error('Error loading daily summaries', err);
            setDailySummaries([]);
            notify(t('errors.fetchDailySummariesError', 'Fehler beim Laden der Tagesübersichten.'), 'error');
        }
    }, [notify, t]);

    const fetchAllVacations = useCallback(async () => {
        try {
            const res = await api.get('/api/vacation/all');
            setAllVacations(Array.isArray(res.data) ? res.data : []);
        } catch (err) {
            console.error('Error loading vacation requests', err);
            setAllVacations([]);
            notify(t('errors.fetchVacationsError', 'Fehler beim Laden der Urlaubsanträge.'), 'error');
        }
    }, [notify, t]);

    const fetchAllCorrections = useCallback(async () => {
        try {
            const res = await api.get('/api/correction/all');
            setAllCorrections(Array.isArray(res.data) ? res.data : []);
        } catch (err) {
            console.error('Error loading correction requests', err);
            setAllCorrections([]);
            notify(t('errors.fetchCorrectionsError', 'Fehler beim Laden der Korrekturanträge.'), 'error');
        }
    }, [notify, t]);

    const fetchTrackingBalances = useCallback(async () => {
        try {
            const res = await api.get('/api/admin/timetracking/admin/tracking-balances');
            setWeeklyBalances(Array.isArray(res.data) ? res.data : []);
        } catch (err) {
            console.error("Fehler beim Laden der Tracking-Bilanzen:", err);
            setWeeklyBalances([]);
            notify(t('errors.fetchBalancesError', 'Fehler beim Laden der Salden.'), 'error');
        }
    }, [notify, t]);

    const fetchAllSickLeavesForAdmin = useCallback(async () => {
        try {
            const params = {};
            const res = await api.get('/api/sick-leave/company', { params });
            setAllSickLeaves(Array.isArray(res.data) ? res.data : []);
        } catch (err) {
            console.error('Error loading sick leaves for admin dashboard', err);
            setAllSickLeaves([]);
            notify(t('errors.fetchSickLeaveErrorAdmin', 'Fehler beim Laden der Krankmeldungen für das Dashboard.'), 'error');
        }
    }, [notify, t]);

    const fetchHolidaysForAllRelevantCantons = useCallback(async () => {
        const currentYear = selectedMonday.getFullYear();
        const yearStartDate = `${currentYear}-01-01`;
        const yearEndDate = `${currentYear}-12-31`;

        const cantonsToFetch = new Set();
        if (currentUser?.companyCantonAbbreviation) {
            cantonsToFetch.add(currentUser.companyCantonAbbreviation);
        }
        users.forEach(user => {
            if (user.companyCantonAbbreviation) {
                cantonsToFetch.add(user.companyCantonAbbreviation);
            }
        });

        if (cantonsToFetch.size === 0) {
            cantonsToFetch.add('');
        }

        const newHolidaysByCantonState = { ...holidaysByCanton };
        let fetchOccurredForNewData = false;

        for (const canton of cantonsToFetch) {
            const cantonKey = canton || 'GENERAL';
            const yearFromState = holidaysByCanton[cantonKey]?.year;
            if (!newHolidaysByCantonState[cantonKey] || yearFromState !== currentYear) {
                try {
                    const params = { year: currentYear, cantonAbbreviation: canton, startDate: yearStartDate, endDate: yearEndDate };
                    const response = await api.get('/api/holidays/details', { params });
                    newHolidaysByCantonState[cantonKey] = { data: response.data || {}, year: currentYear };
                    fetchOccurredForNewData = true;
                } catch (error) {
                    console.error(t('errors.fetchHolidaysErrorForCanton', `Fehler beim Laden der Feiertage für Kanton ${cantonKey}:`), error);
                    if (!newHolidaysByCantonState[cantonKey]) {
                        newHolidaysByCantonState[cantonKey] = { data: {}, year: currentYear };
                    }
                }
            }
        }
        if (fetchOccurredForNewData) {
            setHolidaysByCanton(newHolidaysByCantonState);
        }
    }, [selectedMonday, currentUser, users, t, holidaysByCanton]);

    const handleDataReloadNeeded = useCallback(async () => {
        if (isWorkspace) {
            workspaceRequestRef.current?.abort();
            const controller = new AbortController();
            workspaceRequestRef.current = controller;
            workspaceDataReadyRef.current = false;
            setWorkspaceLoading(true);
            const resources = [
                ['/api/vacation/all', setAllVacations],
                ['/api/correction/all', setAllCorrections],
                ['/api/sick-leave/company', setAllSickLeaves],
                ['/api/admin/timetracking/admin/tracking-balances', setWeeklyBalances],
                ['/api/admin/users', setUsers],
            ];
            const results = await Promise.allSettled(resources.map(([url]) => api.get(url, { signal: controller.signal })));
            if (controller.signal.aborted || workspaceRequestRef.current !== controller) return;
            const failed = results.some((result) => result.status !== 'fulfilled' || !Array.isArray(result.value.data));
            workspaceDataReadyRef.current = !failed;
            if (!failed) setWorkspaceUpdatedAt(Date.now());
            results.forEach((result, index) => {
                if (result.status === 'fulfilled' && Array.isArray(result.value.data)) resources[index][1](result.value.data);
            });
            setWorkspaceLoadError(failed
                ? t('adminWorkspace.loadError', 'Einige Daten konnten nicht aktualisiert werden. Die angezeigten Informationen sind möglicherweise unvollständig oder nicht aktuell.')
                : '');
            setWorkspaceLoading(false);
            setHolidaysByCanton({});
            return;
        }
        // Feiertage werden pro Jahr/Kanton gecacht. Bei fachlichen Änderungen und
        // Fokus-Revalidierungen muss auch dieser Cache bewusst neu aufgebaut werden.
        setHolidaysByCanton({});
        await Promise.all([
            fetchAllDailySummaries(),
            fetchAllVacations(),
            fetchAllCorrections(),
            fetchAllSickLeavesForAdmin(),
            fetchTrackingBalances(),
            fetchUsers(),
        ]);
    }, [fetchAllDailySummaries, fetchAllVacations, fetchAllCorrections, fetchAllSickLeavesForAdmin, fetchTrackingBalances, fetchUsers, isWorkspace, t]);

    useEffect(() => () => workspaceRequestRef.current?.abort(), []);

    useRefreshOnMutation(
        ADMIN_DASHBOARD_REFRESH_SCOPES,
        handleDataReloadNeeded,
        {
            enabled: Boolean(currentUser),
            debounceMs: 120,
            refreshOnFocus: true,
            focusThrottleMs: 30_000,
        },
    );

    const handleAdminPunch = useCallback(async () => {
        if (!canCurrentAdminPunch || !currentUser?.username || isAdminPunching) return;

        setIsAdminPunching(true);
        try {
            const response = await api.post('/api/timetracking/punch', null, {
                params: { username: currentUser.username, source: 'MANUAL_PUNCH' },
            });
            const newEntry = response.data;
            const punchType = newEntry?.punchType;
            const punchTime = newEntry?.entryTimestamp
                ? formatTime(new Date(newEntry.entryTimestamp))
                : null;
            const punchDetails = [
                punchType ? t(`punchTypes.${punchType}`, punchType) : null,
                punchTime,
            ].filter(Boolean).join(' @ ');

            notify(
                `${t('manualPunchMessage', 'Manuell eingestempelt')} ${currentUser.username}${punchDetails ? ` (${punchDetails})` : ''}`,
                'success'
            );
        } catch (error) {
            console.error('Admin punch error:', error);
            notify(t('manualPunchError', 'Fehler beim manuellen Einstempeln.'), 'error');
        } finally {
            setIsAdminPunching(false);
        }
    }, [canCurrentAdminPunch, currentUser?.username, isAdminPunching, notify, t]);


    useEffect(() => {
        if (currentUser) {
            handleDataReloadNeeded();
        }
    }, [currentUser, handleDataReloadNeeded]);

    useEffect(() => {
        if (!isWorkspace) return;
        const focusKey = timeFocusTarget
            ? JSON.stringify([timeFocusTarget, searchParams.get('week'), workspaceTeam]) : null;
        if (!focusKey && searchParams.get('tab') === 'time') consumedWorkspaceFocusRef.current = null;

        // Route views briefly render an unbound route while a new tab is created.
        // Only the active, bound destination may consume its navigation action.
        if (!paneActive || (workspace && (!location.state?.[WORKSPACE_TAB_STATE_KEY]
            || workspace.activeTabId !== location.state[WORKSPACE_TAB_STATE_KEY]))) return;
        if (workspaceLoading || workspaceLoadError || !workspaceDataReadyRef.current) return;
        const routeTab = getValidDashboardTab(searchParams.get('tab'), true);
        if (activeMainTab !== routeTab) return;
        const targetWeek = getMondayIsoForDate(searchParams.get('week'));
        if (routeTab === 'time' && targetWeek && formatLocalDateYMD(selectedMonday) !== targetWeek) return;

        const action = location.state?.[WORKSPACE_ACTION_STATE_KEY];
        if (action?.id && WORKSPACE_ACTION_TABS[action.type] === routeTab
            && consumedWorkspaceActionRef.current !== action.id) {
            const target = routeTab === 'time' ? weekSectionRef.current : workspaceCalendarRef.current;
            if (routeTab !== 'requests' && typeof target?.[action.type] !== 'function') return;
            consumedWorkspaceActionRef.current = action.id;
            if (action.type === 'openVacations') {
                setVacationOpenSignal(previous => previous + 1);
                queueScrollTo(vacationSectionRef);
            } else if (action.type === 'openCorrections') {
                setCorrectionOpenSignal(previous => previous + 1);
                queueScrollTo(correctionSectionRef);
            } else if (action.type === 'focusUserDate') {
                target.focusUserDate(action.value?.username, action.value?.dateIso, 'request_focus');
            } else {
                target[action.type](action.value);
            }
            setActiveIssuePill(action.type === 'focusIssueType' ? action.value : null);
            consumedWorkspaceFocusRef.current = focusKey;
            const nextState = { ...location.state };
            delete nextState[WORKSPACE_ACTION_STATE_KEY];
            navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, {
                replace: true, state: nextState,
            });
        } else if (!action && focusKey && consumedWorkspaceFocusRef.current !== focusKey
            && typeof weekSectionRef.current?.focusUserDate === 'function') {
            // Bookmarked request/employee links still focus once, without replaying
            // on a mutation refresh or when returning to the cached pane.
            consumedWorkspaceFocusRef.current = focusKey;
            weekSectionRef.current.focusUserDate(timeFocusTarget.username, timeFocusTarget.dateIso, 'request_focus');
        }
    }, [isWorkspace, paneActive, workspace?.activeTabId, location, navigate, workspaceLoading,
        workspaceLoadError, activeMainTab, searchParams, selectedMonday, timeFocusTarget,
        workspaceTeam, workspaceTargetsReady, queueScrollTo]);

    useEffect(() => {
        if (currentUser) {
            fetchHolidaysForAllRelevantCantons();
        }
    }, [selectedMonday, users, currentUser, fetchHolidaysForAllRelevantCantons]);

    const updateSelectedWeek = useCallback((dateForWeek) => {
        if (!dateForWeek || Number.isNaN(dateForWeek.getTime())) return;
        const nextMonday = getMondayOfWeek(dateForWeek);
        setSelectedMonday(nextMonday);
        if (activeMainTab === 'time') {
            navigateDashboard({
                tab: 'time',
                week: formatLocalDateYMD(nextMonday),
                focusDate: null,
            }, { preserve: true, replace: true });
        }
    }, [activeMainTab, navigateDashboard]);

    const handleOpenRequestInTimeReview = useCallback((request) => {
        if (!request?.type || request.id === undefined || request.id === null || !request.username) {
            return;
        }

        const requestType = request.type === 'vacation' ? 'vacation' : 'correction';
        const requestId = String(request.id);
        const targetDateIso = extractIsoDate(request.dateIso)
            || (requestType === 'correction'
                ? getCorrectionTargetDateIso(request)
                : extractIsoDate(request.startDate));
        const targetWeekIso = getMondayIsoForDate(targetDateIso);

        if (!targetDateIso || !targetWeekIso) {
            notify(t('adminDashboard.requestJumpMissingDate', 'FÃ¼r diesen Antrag konnte kein gÃ¼ltiges PrÃ¼fdatum gefunden werden.'), 'warning');
            return;
        }

        if (isWorkspace) {
            navigateWorkspaceAction('focusUserDate', { username: request.username, dateIso: targetDateIso }, {
                focusUser: request.username, focusDate: targetDateIso, week: targetWeekIso,
            });
            return;
        }

        navigateDashboard({
            tab: 'requests',
            requestType,
            requestId,
            week: null,
            focusUser: null,
            focusDate: null,
        }, {
            replace: true,
            state: { focusedRequest: { type: requestType, id: requestId } },
        });

        scheduleNextFrame(() => {
            const parsedWeekDate = parseIsoDateAsLocal(targetWeekIso);
            if (parsedWeekDate) {
                setSelectedMonday(parsedWeekDate);
            }
            setActiveMainTab('time');
            setActiveIssuePill(null);
            navigateDashboard({
                tab: 'time',
                week: targetWeekIso,
                focusUser: request.username,
                focusDate: targetDateIso,
            }, {
                state: {
                    fromRequest: {
                        type: requestType,
                        id: requestId,
                    },
                },
            });
        });
    }, [isWorkspace, navigateWorkspaceAction, navigateDashboard, notify, scheduleNextFrame, t]);

    function handlePrevWeek() {
        updateSelectedWeek(addDays(selectedMonday, -7));
    }
    function handleNextWeek() {
        updateSelectedWeek(addDays(selectedMonday, 7));
    }
    function handleWeekJump(e) {
        const picked = new Date(e.target.value);
        if (!isNaN(picked.getTime())) {
            updateSelectedWeek(picked);
        }
    }

    function handleCurrentWeek() {
        updateSelectedWeek(new Date());
    }

    async function handleApproveVacation(id, adminNote = '', { reload = false, throwOnError = false } = {}) {
        if (!ensureDecisionAllowed(throwOnError)) return;
        try {
            await api.put(`/api/vacation/${id}`, {
                approved: true,
                denied: false,
                adminNote,
            });
            notify(t('adminDashboard.vacationApprovedMsg', 'Urlaub genehmigt.'), 'success');
            if (reload) {
                await handleDataReloadNeeded();
            }
        } catch (err) {
            console.error('Error approving vacation', err);
            notify(t('adminDashboard.vacationApproveErrorMsg', 'Fehler beim Genehmigen des Urlaubs: ') + (err.response?.data?.message || err.message), 'error');
            if (throwOnError) throw err;
        }
    }
    async function handleDenyVacation(id, adminNote = '', { reload = false, throwOnError = false } = {}) {
        if (!ensureDecisionAllowed(throwOnError)) return;
        try {
            await api.put(`/api/vacation/${id}`, {
                approved: false,
                denied: true,
                adminNote,
            });
            notify(t('adminDashboard.vacationDeniedMsg', 'Urlaub abgelehnt.'), 'success');
            if (reload) {
                await handleDataReloadNeeded();
            }
        } catch (err) {
            console.error('Error denying vacation', err);
            notify(t('adminDashboard.vacationDenyErrorMsg', 'Fehler beim Ablehnen des Urlaubs: ') + (err.response?.data?.message || err.message), 'error');
            if (throwOnError) throw err;
        }
    }

    async function handleApproveCorrection(id, comment, { reload = false, throwOnError = false, revision } = {}) {
        if (!ensureDecisionAllowed(throwOnError)) return;
        try {
            const response = await api.post(`/api/correction/approve/${id}`, null, { params: { comment, ...(revision ? { revision } : {}) } });
            // The API also returns HTTP 200 when another admin already decided.
            // Refresh that decision instead of acknowledging an approval that did not happen.
            if (response.data?.denied === true || response.data?.approved === false) {
                await handleDataReloadNeeded();
                throw new Error(t('adminWorkspace.correctionAlreadyDecided', 'Der Antrag wurde inzwischen anders bearbeitet. Die aktuelle Entscheidung wurde neu geladen.'));
            }
            notify(`${t('adminDashboard.correctionApprovedMsg')} #${id}`, "success");
            if (reload) {
                await handleDataReloadNeeded();
            }
            return response.data;
        } catch (error) {
            console.error(`Fehler beim Genehmigen von Antrag #${id}:`, error);
            notify(`${t('adminDashboard.correctionErrorMsg')} #${id}`, "error");
            if (throwOnError) throw error;
        }
    }

    async function handleDenyCorrection(id, comment, { reload = false, throwOnError = false } = {}) {
        if (!ensureDecisionAllowed(throwOnError)) return;
        try {
            await api.post(`/api/correction/deny/${id}`, null, { params: { comment } });
            notify(`${t('adminDashboard.correctionDeniedMsg')} #${id}`, "success");
            if (reload) {
                await handleDataReloadNeeded();
            }
        } catch (error) {
            console.error(`Fehler beim Ablehnen von Antrag #${id}:`, error);
            notify(`${t('adminDashboard.correctionErrorMsg')} #${id}`, "error");
            if (throwOnError) throw error;
        }
    }

    function openEditModal(targetUsername, dateObj, dailySummaryForDay) {
        if (!canManageAdminDashboard) {
            notifyAdminDashboardReadOnly();
            return;
        }
        setEditTargetUsername(targetUsername);
        setEditDate(dateObj);
        setEditDayEntries(dailySummaryForDay ? dailySummaryForDay.entries || [] : []);
        setEditModalVisible(true);
    }

    function openNewEntryModal(targetUsername, dateObj) {
        if (!canManageAdminDashboard) {
            notifyAdminDashboardReadOnly();
            return;
        }
        setEditTargetUsername(targetUsername);
        setEditDate(dateObj);
        setEditDayEntries([]);
        setEditModalVisible(true);
    }

    async function handleEditSubmit(updatedEntriesForDay) {
        if (!canManageAdminDashboard) {
            notifyAdminDashboardReadOnly();
            return;
        }
        if (!editDate || !editTargetUsername) {
            notify(t('adminDashboard.noValidDateOrUser', "Kein gültiges Datum oder Benutzer ausgewählt."), 'error');
            return;
        }
        const formattedDate = formatLocalDateYMD(editDate);

        try {
            await api.put(`/api/admin/timetracking/editDay/${editTargetUsername}/${formattedDate}`, updatedEntriesForDay);
            setEditModalVisible(false);
            notify(t('adminDashboard.editSuccessfulMsg', 'Zeiten erfolgreich bearbeitet.'), 'success');
        } catch (err) {
            console.error('Edit failed', err);
            const errorMsg = err.response?.data?.message || err.response?.data || err.message || t('errors.unknownError');
            notify(t('adminDashboard.editFailed', "Fehler beim Bearbeiten") + ': ' + errorMsg, 'error');
        }
    }

    const focusWeekForProblem = useCallback((dateForWeek) => {
        if (dateForWeek && !isNaN(new Date(dateForWeek).getTime())) {
            updateSelectedWeek(new Date(dateForWeek));
        }
    }, [updateSelectedWeek]);

    function openPrintUserModal(username) {
        setPrintUser(username);
        const now = new Date();
        const firstDayOfMonth = formatLocalDateYMD(new Date(now.getFullYear(), now.getMonth(), 1));
        const lastDayOfMonth = formatLocalDateYMD(new Date(now.getFullYear(), now.getMonth() + 1, 0));
        setPrintUserStartDate(firstDayOfMonth);
        setPrintUserEndDate(lastDayOfMonth);
        setPrintUserModalVisible(true);
    }
    const calculateCardHeight = (doc, dayData, width) => {
        let height = 25; // Header + initial padding
        let leftHeight = 30;
        let rightHeight = 30;

        if(dayData.note) {
            leftHeight += doc.splitTextToSize(dayData.note, (width/2.5) - 10).length * 5 + 10;
        }

        dayData.blocks.work.forEach(block => {
            const text = `${block.description ? `${block.description}:` : ''} ${block.start} - ${block.end} (${block.duration})`;
            rightHeight += doc.splitTextToSize(text, width - (width/2.5) - 5).length * 5 + 2;
        });
        height += Math.max(leftHeight, rightHeight);
        return height;
    };
    async function handlePrintUserTimesPeriodSubmit() {
        if (printingUserTimes || !printUser || !printUserStartDate || !printUserEndDate) return;
        setPrintingUserTimes(true);
        try {

        const reportDays = isWorkspace ? await loadWorkspacePrintDays(api, printUser, printUserStartDate, printUserEndDate) : dailySummaries;
        const userSummariesForPrint = reportDays.filter(summary =>
            summary.username === printUser &&
            summary.date >= printUserStartDate &&
            summary.date <= printUserEndDate
        );

        const sortedSummaries = userSummariesForPrint.sort(
            (a, b) => new Date(a.date) - new Date(b.date)
        );

        const userDetails = users.find(u => u.username === printUser);
        const userNameDisplay = getUserDisplayName(userDetails || printUser, users, printUser);
        const balanceRecord = filteredWeeklyBalances.find(b => b.username === printUser);
        const overtimeStr = minutesToHHMM(balanceRecord?.trackingBalance || 0);

        const doc = new jsPDF("p", "mm", "a4");
        const pageMargin = 15;
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        const contentWidth = pageWidth - (2 * pageMargin);
        let yPos = 20;

        doc.setFontSize(22);
        doc.setFont("helvetica", "bold");
        doc.text(t('adminDashboard.print.reportTitle', 'Zeitenbericht'), pageWidth / 2, yPos, { align: "center" });
        yPos += 10;

        doc.setFontSize(12);
        doc.setFont("helvetica", "normal");
        doc.text(t('adminDashboard.print.forUser', 'für {{name}}', { name: userNameDisplay }), pageWidth / 2, yPos, { align: "center" });
        yPos += 6;
        doc.text(t(
            'adminDashboard.print.period',
            'Zeitraum: {{start}} - {{end}}',
            {
                start: formatDate(new Date(printUserStartDate)),
                end: formatDate(new Date(printUserEndDate)),
            }
        ), pageWidth / 2, yPos, { align: "center" });
        yPos += 6;
        doc.text(`${t('overtimeBalance', 'Überstundensaldo')}: ${overtimeStr}`, pageWidth / 2, yPos, { align: "center" });
        yPos += 15;

        const totalWork = sortedSummaries.reduce((sum, day) => sum + day.workedMinutes, 0);
        const totalPause = sortedSummaries.reduce((sum, day) => sum + day.breakMinutes, 0);

        doc.setFillColor(248, 249, 250);
        doc.rect(pageMargin, yPos, contentWidth, 25, 'F');
        const summaryTextY = yPos + 15;
        const summaryCol1 = pageMargin + contentWidth / 4;
        const summaryCol2 = pageMargin + (contentWidth / 4) * 3;

        doc.setFontSize(10);
        doc.setTextColor(108, 117, 125);
        doc.text(t('adminDashboard.print.totalWork', 'Gesamte Arbeitszeit'), summaryCol1, summaryTextY - 8, { align: 'center' });
        doc.text(t('adminDashboard.print.totalBreak', 'Gesamte Pausenzeit'), summaryCol2, summaryTextY - 8, { align: 'center' });

        doc.setFontSize(16);
        doc.setFont("helvetica", "bold");
        doc.setTextColor(41, 128, 185);
        doc.text(minutesToHHMM(totalWork), summaryCol1, summaryTextY, { align: 'center' });
        doc.setTextColor(44, 62, 80);
        doc.text(minutesToHHMM(totalPause), summaryCol2, summaryTextY, { align: 'center' });
        yPos += 35;

        sortedSummaries.forEach(day => {
            const dayData = {
                date: day.date,
                workedMinutes: day.workedMinutes,
                breakMinutes: day.breakMinutes,
                blocks: processEntriesForReport(day.entries),
                note: day.dailyNote || ""
            };

            const cardHeight = calculateCardHeight(doc, dayData, contentWidth);

            if (yPos + cardHeight > pageHeight - pageMargin) {
                doc.addPage();
                yPos = 20;
            }

            const cardStartY = yPos;
            doc.setFillColor(236, 240, 241);
            doc.roundedRect(pageMargin, yPos, contentWidth, 10, 3, 3, 'F');
            doc.setFontSize(14);
            doc.setFont("helvetica", "bold");
            doc.setTextColor(44, 62, 80);
            doc.text(formatDateWithWeekday(new Date(dayData.date), isWorkspace ? t('calendarLocale', 'de-DE') : undefined), pageMargin + 5, yPos + 7);
            yPos += 10;

            const bodyYStart = yPos;
            let leftColY = bodyYStart + 10;
            let rightColY = bodyYStart + 10;
            const rightColX = pageMargin + contentWidth / 2.5;

            doc.setFontSize(11);
            doc.setFont("helvetica", "bold");
            doc.text(t('overview', 'Übersicht'), pageMargin + 5, leftColY);
            leftColY += 7;

            doc.setFontSize(10);
            doc.setFont("helvetica", "normal");
            doc.text(t('adminDashboard.print.worked', 'Gearbeitet: {{time}}', { time: minutesToHHMM(dayData.workedMinutes) }), pageMargin + 5, leftColY);
            leftColY += 6;
            doc.text(t('adminDashboard.print.break', 'Pause: {{time}}', { time: minutesToHHMM(dayData.breakMinutes) }), pageMargin + 5, leftColY);
            leftColY += 10;

            if (dayData.note) {
                doc.setFont("helvetica", "bold");
                doc.text(t('noteWithColon', 'Notiz:'), pageMargin + 5, leftColY);
                leftColY += 6;
                doc.setFont("helvetica", "italic");
                const noteLines = doc.splitTextToSize(dayData.note, (contentWidth / 2.5) - 10);
                doc.text(noteLines, pageMargin + 5, leftColY);
                leftColY += noteLines.length * 5;
            }

            doc.setFontSize(11);
            doc.setFont("helvetica", "bold");
            doc.text(t('adminDashboard.print.workBlocks', 'Arbeitsblöcke'), rightColX, rightColY);
            rightColY += 7;

            doc.setFontSize(10);
            doc.setFont("helvetica", "normal");
            dayData.blocks.work.forEach(block => {
                const text = `${block.description ? `${block.description}:` : t('adminDashboard.print.workLabel', 'Arbeit:')} ${block.start} - ${block.end} (${block.duration})`;
                const textLines = doc.splitTextToSize(text, contentWidth - rightColX - 5);
                doc.text(textLines, rightColX, rightColY);
                rightColY += textLines.length * 5 + 2;
            });

            const cardEndY = Math.max(leftColY, rightColY) + 5;
            doc.setDrawColor(222, 226, 230);
            doc.roundedRect(pageMargin, cardStartY, contentWidth, cardEndY - cardStartY, 3, 3, 'S');

            yPos = cardEndY + 10;
        });

        doc.save(`Zeitenbericht_${printUser}_${printUserStartDate}_bis_${printUserEndDate}.pdf`);
        setPrintUserModalVisible(false);
        } catch (error) {
            notify(t('adminWorkspace.printLoadFailed', 'Der Zeitbericht konnte nicht vollständig geladen werden. Bitte Zeitraum prüfen und erneut versuchen.'), 'error');
        } finally {
            setPrintingUserTimes(false);
        }
    }

    const workspaceTeams = useMemo(() => [...new Set(users.filter(user => user?.username).map(getWorkspaceTeamKey))]
        .sort((a, b) => a.localeCompare(b, 'de'))
        .map(value => ({ value, label: value === '__unassigned__' ? t('adminWorkspace.noTeam', 'Ohne Team') : value })), [users, t]);
    const workspaceUsers = useMemo(() => workspaceTeam ? users.filter(user => getWorkspaceTeamKey(user) === workspaceTeam) : users, [workspaceTeam, users]);
    const workspaceUsernames = useMemo(() => new Set(workspaceUsers.map(user => user.username)), [workspaceUsers]);
    const inWorkspaceTeam = useCallback((record) => !workspaceTeam || workspaceUsernames.has(record.username), [workspaceTeam, workspaceUsernames]);
    const workspaceVacations = useMemo(() => allVacations.filter(inWorkspaceTeam), [allVacations, inWorkspaceTeam]);
    const workspaceCorrections = useMemo(() => allCorrections.filter(inWorkspaceTeam), [allCorrections, inWorkspaceTeam]);
    const workspaceSickLeaves = useMemo(() => allSickLeaves.filter(inWorkspaceTeam), [allSickLeaves, inWorkspaceTeam]);
    const workspaceBalances = useMemo(() => filteredWeeklyBalances.filter(inWorkspaceTeam), [filteredWeeklyBalances, inWorkspaceTeam]);
    const dashboardTabs = useMemo(() => ([
        { id: 'overview', label: t('adminDashboard.tabs.overview', 'Übersicht') },
        { id: 'time', label: t('adminDashboard.tabs.timeReview', 'Zeitprüfung') },
        { id: 'requests', label: t('adminDashboard.tabs.requests', 'Anträge'), count: isWorkspace
            ? workspaceVacations.filter(isWorkspacePending).length + groupWorkspaceCorrections(workspaceCorrections).length
            : inboxItems.filter(item => item.status === 'pending').length },
        { id: 'calendar', label: t('adminDashboard.tabs.calendar', 'Kalender') },
        { id: 'modules', label: t('adminDashboard.tabs.modules', 'Module') },
    ]), [inboxItems, isWorkspace, workspaceVacations, workspaceCorrections, t]);
    const handleWorkspaceTeamChange = (team) => navigateDashboard({ team, focusUser: null, focusDate: null, requestUser: null }, { preserve: true });
    const handleWorkspaceCalendarAction = (action, value) => {
        navigateWorkspaceAction(action, action === 'openAbsence' ? { startDate: value?.startDate }
            : value?.username ? { username: value.username } : undefined);
    };
    const handleWorkspaceFocusEmployee = (username, dateIso) => {
        if (!username) return;
        navigateWorkspaceAction('focusUserDate', { username, dateIso }, {
            focusUser: username, focusDate: dateIso, week: getMondayIsoForDate(dateIso),
        });
    };

    const adminOverviewProps = {
        t,
        currentUser,
        allVacations,
        allCorrections,
        allSickLeaves,
        weeklyBalances: filteredWeeklyBalances,
        users,
        issueSummary,
        onOpenTime: () => openDashboardTab('time'),
        onOpenRequests: () => openDashboardTab('requests'),
        onOpenCalendar: () => openDashboardTab('calendar'),
        onOpenModules: () => openDashboardTab('modules'),
        onNavigateToVacations: handleNavigateToVacations,
        onNavigateToCorrections: handleNavigateToCorrections,
        onShowIssueOverview: handleShowIssueOverview,
        onFocusNegativeBalances: handleFocusNegativeBalances,
        onFocusOvertimeLeaders: handleFocusPositiveBalances,
        onFocusEmployee: handleFocusUserFromTask,
        onOpenAnalytics: hasFeature('analytics') ? handleOpenAnalytics : null,
    };

    return (
        <div ref={workspaceRootRef} data-workspace-tab={isWorkspace ? activeMainTab : undefined} className={`admin-dashboard scoped-dashboard${isWorkspace ? ' admin-workspace' : ''}`}>
            <Navbar />
            <div className="admin-dashboard-shell">
                {isWorkspace && <AdminWorkspaceSidebar
                    t={t} currentUser={currentUser} activeTab={activeMainTab} tabs={dashboardTabs}
                    onOpenTab={openDashboardTab} onOpenEmployees={() => openDashboardTab('employees')}
                    onCommand={() => setPaletteOpen(true)} onPunch={handleAdminPunch}
                    canPunch={canCurrentAdminPunch} isPunching={isAdminPunching}
                />}
                {isWorkspace ? <AdminWorkspaceHeader
                    t={t} activeTab={activeMainTab} canManage={canManageAdminDashboard && !workspaceLoadError && !workspaceLoading}
                    onCreateVacation={() => handleWorkspaceCalendarAction('createVacation')}
                    onPrint={handlePrintTimesFromHeader} onCommand={() => setPaletteOpen(true)}
                    context={activeMainTab !== 'overview' ? <div className="aw-context-row">
                        <span>{formatDateWithWeekday(new Date(), t('calendarLocale', 'de-DE'))}</span>
                        <label>{t('adminWorkspace.team', 'Team')} <select value={workspaceTeam} onChange={event => handleWorkspaceTeamChange(event.target.value)}>
                            <option value="">{t('adminWorkspace.allTeams', 'Alle Teams')}</option>
                            {workspaceTeams.map(team => <option key={team.value} value={team.value}>{team.label}</option>)}
                        </select></label>
                    </div> : null}
                /> : <header className="dashboard-header admin-command-header">
                    <div className="header-info">
                        <span className="header-eyebrow">{t('adminDashboard.header.eyebrow', 'Arbeitszentrale')}</span>
                        <h2>{t('adminDashboard.title', 'Admin-Dashboard')}</h2>
                        <p>
                            {t('adminDashboard.header.today', 'Heute')}: {formatDateWithWeekday(new Date())} {' - '}
                            {t('adminDashboard.header.range', 'Aktuelle Woche')}: {formatDate(selectedMonday)} - {formatDate(addDays(selectedMonday, 6))} {' - '}
                            {t('adminDashboard.header.team', 'Alle Teams')}
                        </p>
                        {currentUser && (
                            <p className="header-login-context">{t('adminDashboard.loggedInAs')} {getUserDisplayName(currentUser)}</p>
                        )}
                    </div>
                    <div className="dashboard-header-actions" aria-label={t('adminDashboard.header.actions', 'Dashboard-Aktionen')}>
                        {canCurrentAdminPunch && (
                            <button
                                type="button"
                                className="header-action-button time-punch-action"
                                onClick={handleAdminPunch}
                                disabled={isAdminPunching}
                            >
                                {isAdminPunching
                                    ? t('adminDashboard.punching', 'Wird gestempelt …')
                                    : t('manualPunchButton', 'Einstempeln')}
                            </button>
                        )}
                        <span className="context-chip">{t('adminDashboard.header.teamChip', 'Team: Alle')}</span>
                        <span className="context-chip">{t('adminDashboard.header.periodChip', 'Zeitraum: Diese Woche')}</span>
                        <button type="button" className="header-action-button ghost" onClick={handleShowIssueOverview}>
                            {t('adminDashboard.issueFilters.onlyIssues', 'Nur Problemfälle')}
                        </button>
                        <button type="button" className="header-action-button" onClick={handlePrintTimesFromHeader}>
                            {t('adminDashboard.header.printTimes', 'Zeiten drucken')}
                        </button>
                        <button
                            type="button"
                            className="command-palette-trigger"
                            onClick={() => setPaletteOpen(true)}
                        >
                            {t('adminDashboard.commandPalette.buttonLabel', 'Befehle (Strg+K)')}
                        </button>
                    </div>
                </header>}

            {!canManageAdminDashboard && (
                <section className="admin-permission-banner" aria-live="polite">
                    <strong>{t('adminDashboard.readOnlyLabel', 'Nur Ansicht')}</strong>
                    <span>
                        {t(
                            'adminDashboard.readOnlyPermissions',
                            'Dieser Benutzer darf das Admin-Dashboard sehen, aber keine Freigaben oder Änderungen ausführen.'
                        )}
                    </span>
                </section>
            )}

                {!isWorkspace && <nav className="dashboard-tab-navigation" aria-label={t('adminDashboard.tabs.label', 'Admin-Dashboard Bereiche')}>
                    {dashboardTabs.map((tab) => (
                        <button
                            key={tab.id}
                            type="button"
                            className={`dashboard-tab-button ${activeMainTab === tab.id ? 'is-active' : ''}`}
                            onClick={() => openDashboardTab(tab.id)}
                            aria-current={activeMainTab === tab.id ? 'page' : undefined}
                        >
                            <span>{tab.label}</span>
                            {tab.count > 0 && <span className="tab-count">{tab.count}</span>}
                        </button>
                    ))}
                </nav>}

                <main className="admin-dashboard-panels">
                    {isWorkspace && activeMainTab !== 'overview' && workspaceLoadError && <div className="aw-load-error" role="alert">
                        <p>{workspaceLoadError}</p><button type="button" onClick={handleDataReloadNeeded} disabled={workspaceLoading}>{t('retry', 'Erneut versuchen')}</button>
                    </div>}
                    <section className={`dashboard-tab-panel ${activeMainTab === 'overview' ? 'is-active' : ''}`}>
                        {isWorkspace ? <AdminWorkspaceOverview
                            t={t} currentUser={currentUser} users={workspaceUsers}
                            allVacations={workspaceVacations} allCorrections={workspaceCorrections} allSickLeaves={workspaceSickLeaves}
                            weeklyBalances={workspaceBalances} issueRows={workspaceIssueRows?.filter(inWorkspaceTeam) ?? null}
                            selectedTeam={workspaceTeam} teams={workspaceTeams} onTeamChange={handleWorkspaceTeamChange}
                            loading={workspaceLoading} loadError={workspaceLoadError} onRetry={handleDataReloadNeeded}
                            initialLoading={workspaceUpdatedAt === null} dataUpdatedAt={workspaceUpdatedAt}
                            timeRangeStart={formatLocalDateYMD(selectedMonday)} timeRangeEnd={formatLocalDateYMD(addDays(selectedMonday, 6))}
                            onOpenTime={() => openDashboardTab('time')} onOpenRequests={() => openDashboardTab('requests')}
                            onOpenCalendar={() => openDashboardTab('calendar')} onOpenModules={() => openDashboardTab('modules')}
                            onFocusEmployee={handleWorkspaceFocusEmployee} onOpenEmployee={handleOpenUserOverview}
                            onOpenAbsence={absence => handleWorkspaceCalendarAction('openAbsence', absence)}
                            onApproveVacation={(id, note) => handleApproveVacation(id, note, { reload: true, throwOnError: true })}
                            onDenyVacation={(id, note) => handleDenyVacation(id, note, { reload: true, throwOnError: true })}
                            onApproveCorrection={(id, note) => handleApproveCorrection(id, note, { reload: true, throwOnError: true })}
                            onDenyCorrection={(id, note) => handleDenyCorrection(id, note, { reload: true, throwOnError: true })}
                            onPrint={handlePrintTimesFromHeader} onFocusNegativeBalances={handleFocusNegativeBalances}
                            onFocusOvertimeLeaders={handleFocusPositiveBalances}
                        /> : <ConfigurableDashboard
                            context="ADMIN"
                            scope="overview"
                            permissionContext={currentUser}
                            storageIdentity={currentUser?.id || currentUser?.username}
                            registry={[
                                {
                                    id: 'admin-intro',
                                    title: t('dashboardWidgets.adminIntro', 'Begrüßung & Zeitraum'),
                                    description: t('dashboardWidgets.adminIntroDescription', 'Persönliche Wochenzusammenfassung und aktueller Zeitraum.'),
                                    requiredPagePermission: 'adminDashboard',
                                    defaultSize: 'full',
                                    sizes: ['full'],
                                    component: <AdminDashboardOverview {...adminOverviewProps} section="intro" />,
                                },
                                {
                                    id: 'admin-action-center',
                                    title: t('dashboardWidgets.adminActionCenter', 'Action Center'),
                                    description: t('dashboardWidgets.adminActionCenterDescription', 'Offene Aufgaben, Zeitprobleme und Team-Salden.'),
                                    requiredPagePermission: 'adminDashboard',
                                    defaultSize: 'full',
                                    sizes: ['L', 'full'],
                                    component: <AdminDashboardOverview {...adminOverviewProps} section="actionCenter" />,
                                },
                                {
                                    id: 'admin-critical-employees',
                                    title: t('dashboardWidgets.adminCriticalEmployees', 'Kritische Mitarbeitende'),
                                    requiredPagePermission: 'adminDashboard',
                                    defaultSize: 'M',
                                    sizes: ['M', 'L', 'full'],
                                    component: <AdminDashboardOverview {...adminOverviewProps} section="criticalEmployees" />,
                                },
                                {
                                    id: 'admin-absences',
                                    title: t('dashboardWidgets.adminAbsences', 'Abwesenheiten im Team'),
                                    requiredPagePermission: 'adminDashboard',
                                    defaultSize: 'M',
                                    sizes: ['M', 'L', 'full'],
                                    component: <AdminDashboardOverview {...adminOverviewProps} section="absences" />,
                                },
                                {
                                    id: 'admin-open-requests',
                                    title: t('dashboardWidgets.adminOpenRequests', 'Offene Anträge'),
                                    requiredPagePermission: 'adminDashboard',
                                    defaultSize: 'M',
                                    sizes: ['M', 'L', 'full'],
                                    component: <AdminDashboardOverview {...adminOverviewProps} section="requests" />,
                                },
                                {
                                    id: 'admin-module-shortcuts',
                                    title: t('dashboardWidgets.adminModuleShortcuts', 'Admin-Module'),
                                    requiredPagePermission: 'adminDashboard',
                                    defaultSize: 'M',
                                    sizes: ['M', 'L', 'full'],
                                    component: <AdminDashboardOverview {...adminOverviewProps} section="shortcuts" />,
                                },
                            ]}
                        />}
                    </section>

                    {isWorkspace && <section className={`dashboard-tab-panel ${activeMainTab === 'employees' ? 'is-active' : ''}`}>
                        <AdminWorkspaceEmployees t={t} users={workspaceUsers} balances={workspaceBalances}
                            vacations={workspaceVacations} corrections={workspaceCorrections} sickLeaves={workspaceSickLeaves}
                            issueRows={workspaceIssueRows?.filter(inWorkspaceTeam) ?? null}
                            loading={workspaceLoading} loadError={workspaceLoadError} canManage={canManageAdminDashboard}
                            onOpenEmployee={handleOpenUserOverview} onOpenTime={handleWorkspaceFocusEmployee}
                            onOpenRequests={username => navigateDashboard({ tab: 'requests', requestUser: username })}
                            onCreateVacation={username => handleWorkspaceCalendarAction('createVacation', { username })} />
                    </section>}

                    <section className={`dashboard-tab-panel ${activeMainTab === 'time' ? 'is-active' : ''}`}>
                        <ConfigurableDashboard
                            context="ADMIN"
                            scope={isWorkspace ? 'workspace-time' : 'time'}
                            permissionContext={currentUser}
                            storageIdentity={currentUser?.id || currentUser?.username}
                            registry={[{
                                id: 'team-time-review',
                                lockedVisibility: isWorkspace,
                                title: t('dashboardWidgets.teamTime', 'Team-Zeitprüfung'),
                                requiredPagePermission: 'adminDashboard',
                                defaultSize: 'full',
                                sizes: ['full'],
                                component: (
                                    <div className="team-overview-content">
                                        <section className="team-overview-main">
                                            <AdminWeekSection
                                                canManage={canManageAdminDashboard && (!isWorkspace || (!workspaceLoadError && !workspaceLoading))}
                                                isWorkspace={isWorkspace}
                                                key={isWorkspace ? workspaceTeam : undefined}
                                                ref={isWorkspace ? attachWorkspaceWeek : weekSectionRef}
                                                t={t}
                                                weekDates={Array.from({ length: 7 }, (_, i) => addDays(selectedMonday, i))}
                                                selectedMonday={selectedMonday}
                                                handlePrevWeek={handlePrevWeek}
                                                handleNextWeek={handleNextWeek}
                                                handleWeekJump={handleWeekJump}
                                                handleCurrentWeek={handleCurrentWeek}
                                                onFocusProblemWeek={focusWeekForProblem}
                                                dailySummariesForWeekSection={dailySummaries}
                                                allVacations={allVacations}
                                                allSickLeaves={allSickLeaves}
                                                allHolidays={holidaysByCanton}
                                                users={isWorkspace ? workspaceUsers : users}
                                                defaultExpectedHours={defaultExpectedHours}
                                                openEditModal={openEditModal}
                                                openPrintUserModal={openPrintUserModal}
                                                rawUserTrackingBalances={filteredWeeklyBalances}
                                                openNewEntryModal={openNewEntryModal}
                                                onIssueSummaryChange={handleIssueSummaryUpdate}
                                                onIssueRowsChange={isWorkspace ? setWorkspaceIssueRows : undefined}
                                                showSmartOverview={false}
                                                onOpenUserOverview={handleOpenUserOverview}
                                            />
                                        </section>
                                    </div>
                                ),
                            }]}
                        />
                    </section>

                    <section className={`dashboard-tab-panel ${activeMainTab === 'requests' ? 'is-active' : ''}`}>
                        {isWorkspace ? <AdminWorkspaceRequests
                            t={t} currentUser={currentUser} users={workspaceUsers}
                            active={activeMainTab === 'requests'}
                            allVacations={workspaceVacations} allCorrections={workspaceCorrections} allSickLeaves={workspaceSickLeaves}
                            loading={workspaceLoading} loadError={workspaceLoadError}
                            onRetry={handleDataReloadNeeded}
                            onReload={handleDataReloadNeeded}
                            onApproveVacation={(id, note) => handleApproveVacation(id, note, { reload: false, throwOnError: true })}
                            onDenyVacation={(id, note) => handleDenyVacation(id, note, { reload: false, throwOnError: true })}
                            onApproveCorrection={(id, note, revision) => handleApproveCorrection(id, note, { reload: false, throwOnError: true, revision })}
                            onDenyCorrection={(id, note) => handleDenyCorrection(id, note, { reload: false, throwOnError: true })}
                            onOpenEmployee={handleOpenUserOverview} onOpenInTimeReview={handleOpenRequestInTimeReview}
                            vacationOpenSignal={vacationOpenSignal} correctionOpenSignal={correctionOpenSignal}
                            focusedRequest={focusedRequest} employeeFilter={searchParams.get('requestUser') || ''}
                            onEmployeeFilterChange={username => navigateDashboard({ requestUser: username }, { preserve: true, replace: true })}
                        /> : <>
                        <div className="dashboard-panel-intro">
                            <span>{t('adminDashboard.tabs.requests', 'Anträge')}</span>
                            <h3>{t('adminDashboard.requestsCenterTitle', 'Antragscenter')}</h3>
                            <p>{t('adminDashboard.requestsCenterSubtitle', 'Offene Korrekturen und Urlaub zuerst prüfen, erledigte Vorgänge bleiben erreichbar.')}</p>
                        </div>
                        <ConfigurableDashboard
                            context="ADMIN"
                            scope={isWorkspace ? 'workspace-requests' : 'requests'}
                            permissionContext={currentUser}
                            storageIdentity={currentUser?.id || currentUser?.username}
                            registry={[
                                {
                                    id: 'vacation-requests',
                                    title: t('dashboardWidgets.vacationRequests', 'Urlaubsanträge'),
                                    requiredPagePermission: 'adminDashboard',
                                    defaultSize: 'full',
                                    sizes: ['M', 'L', 'full'],
                                    component: (
                                        <div ref={vacationSectionRef}>
                                            <AdminVacationRequests
                                                t={t}
                                                allVacations={isWorkspace ? workspaceVacations : allVacations}
                                                handleApproveVacation={handleApproveVacation}
                                                handleDenyVacation={handleDenyVacation}
                                                openSignal={vacationOpenSignal}
                                                canManage={canManageAdminDashboard && (!isWorkspace || (!workspaceLoadError && !workspaceLoading))}
                                                users={users}
                                                focusedRequest={focusedRequest}
                                                onOpenInTimeReview={handleOpenRequestInTimeReview}
                                            />
                                        </div>
                                    ),
                                },
                                {
                                    id: 'correction-requests',
                                    title: t('dashboardWidgets.correctionRequests', 'Korrekturanträge'),
                                    requiredPagePermission: 'adminDashboard',
                                    defaultSize: 'full',
                                    sizes: ['M', 'L', 'full'],
                                    component: (
                                        <div ref={correctionSectionRef}>
                                            <AdminCorrectionsList
                                                t={t}
                                                allCorrections={isWorkspace ? workspaceCorrections : allCorrections}
                                                onApprove={handleApproveCorrection}
                                                onDeny={handleDenyCorrection}
                                                openSignal={correctionOpenSignal}
                                                canManage={canManageAdminDashboard && (!isWorkspace || (!workspaceLoadError && !workspaceLoading))}
                                                users={users}
                                                focusedRequest={focusedRequest}
                                                onOpenInTimeReview={handleOpenRequestInTimeReview}
                                            />
                                        </div>
                                    ),
                                },
                            ]}
                        />
                        </>}
                    </section>

                    <section className={`dashboard-tab-panel ${activeMainTab === 'calendar' ? 'is-active' : ''}`}>
                        <ConfigurableDashboard
                            context="ADMIN"
                            scope={isWorkspace ? 'workspace-calendar' : 'calendar'}
                            permissionContext={currentUser}
                            storageIdentity={currentUser?.id || currentUser?.username}
                            registry={[{
                                id: 'absence-calendar',
                                lockedVisibility: isWorkspace,
                                title: t('adminDashboard.vacationCalendarTitle', 'Abwesenheitskalender'),
                                requiredPagePermission: 'adminDashboard',
                                defaultSize: 'full',
                                sizes: ['full'],
                                component: (
                                    <section
                                        className="admin-calendar-section"
                                        aria-label={t('adminDashboard.vacationCalendarAria', 'Abwesenheitskalender Übersicht')}
                                    >
                                        <div className="admin-calendar-card">
                                            <div className="dashboard-panel-intro compact">
                                                <span>{t('adminDashboard.tabs.calendar', 'Kalender')}</span>
                                                <h3>{t('adminDashboard.vacationCalendarTitle')}</h3>
                                                <p>{t('adminDashboard.calendarPanelSubtitle', 'Detailansicht für Urlaub, Krankheit und geplante Abwesenheiten.')}</p>
                                            </div>
                                            <VacationCalendarAdmin
                                                canManage={canManageAdminDashboard && (!isWorkspace || (!workspaceLoadError && !workspaceLoading))}
                                                ref={isWorkspace ? attachWorkspaceCalendar : undefined}
                                                vacationRequests={(isWorkspace ? workspaceVacations : allVacations).filter(v => v.approved)}
                                                companyUsers={isWorkspace ? workspaceUsers : users}
                                                visibleUsernames={isWorkspace && workspaceTeam ? [...workspaceUsernames] : null}
                                            />
                                        </div>
                                    </section>
                                ),
                            }]}
                        />
                    </section>

                    <section className={`dashboard-tab-panel ${activeMainTab === 'modules' ? 'is-active' : ''}`}>
                        <ConfigurableDashboard
                            context="ADMIN"
                            scope={isWorkspace ? 'workspace-modules' : 'modules'}
                            permissionContext={currentUser}
                            storageIdentity={currentUser?.id || currentUser?.username}
                            registry={[{
                                id: 'admin-modules',
                                title: t('adminDashboard.modulesTitle', 'Freigegebene Admin-Seiten'),
                                requiredPagePermission: 'adminDashboard',
                                defaultSize: 'full',
                                sizes: ['M', 'L', 'full'],
                                component: (
                                    <AccessiblePagesPanel
                                        context="admin"
                                        reorderable={isWorkspace && activeMainTab === 'modules'}
                                        title={t('adminDashboard.modulesTitle', 'Freigegebene Admin-Seiten')}
                                        subtitle={t('adminDashboard.modulesSubtitle', 'Kompakter Zugriff auf die Module, die für diesen Benutzer freigegeben sind.')}
                                    />
                                ),
                            }]}
                        />
                    </section>
                </main>

            </div>
            {paletteOpen && (
                <div className="command-palette-overlay" role="dialog" aria-modal="true">
                    <div className="command-palette">
                        <input
                            type="search"
                            ref={paletteInputRef}
                            value={paletteQuery}
                            onChange={(event) => {
                                setPaletteQuery(event.target.value);
                                setPaletteActiveIndex(0);
                            }}
                            placeholder={t('adminDashboard.commandPalette.placeholder', 'Befehl suchen …')}
                            aria-label={t('adminDashboard.commandPalette.placeholder', 'Befehl suchen …')}
                        />
                        <ul>
                            {filteredCommands.length === 0 && (
                                <li className="empty">{t('adminDashboard.commandPalette.empty', 'Keine Treffer')}</li>
                            )}
                            {filteredCommands.map((command, index) => (
                                <li key={command.id} className={index === paletteActiveIndex ? 'is-active' : ''}>
                                    <button
                                        type="button"
                                        onMouseEnter={() => setPaletteActiveIndex(index)}
                                        onClick={() => handleExecuteCommand(command)}
                                    >
                                        {command.label}
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </div>
                </div>
            )}
            <EditTimeModal
                t={t}
                isVisible={editModalVisible}
                targetDate={editDate}
                dayEntries={editDayEntries}
                targetUsername={editTargetUsername}
                onSubmit={handleEditSubmit}
                onClose={() => setEditModalVisible(false)}
                users={users}
            />
            <PrintUserTimesModal
                printing={printingUserTimes}
                printUserModalVisible={printUserModalVisible}
                printUser={printUser}
                availableUsers={users}
                printUserStartDate={printUserStartDate}
                printUserEndDate={printUserEndDate}
                setPrintUser={setPrintUser}
                setPrintUserStartDate={setPrintUserStartDate}
                setPrintUserEndDate={setPrintUserEndDate}
                handlePrintUserTimesPeriodSubmit={handlePrintUserTimesPeriodSubmit}
                setPrintUserModalVisible={setPrintUserModalVisible}
                t={t}
            />
        </div>
    );
};

export default AdminDashboard;
