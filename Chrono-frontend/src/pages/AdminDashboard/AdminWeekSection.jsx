// src/pages/AdminDashboard/AdminWeekSection.jsx
import React, {
    useState,
    useMemo,
    useEffect,
    useRef,
    useCallback,
    forwardRef,
    useImperativeHandle,
} from "react";
import ModalOverlay from '../../components/ModalOverlay';
import PropTypes from "prop-types";
import "../../styles/AdminDashboardScoped.css";
import api from "../../utils/api"; // Assuming api is configured
import { useAuth } from "../../context/AuthContext"; // Assuming useAuth is available
import { useNotification } from "../../context/NotificationContext"; // Assuming useNotification is available

import {
    formatLocalDateYMD,
    formatDate, // Your existing formatDate
    formatTime, // <--- HIER HINZUFÜGEN
    minutesToHHMM,
    // isLateTime, // isLateTime might be used internally by formatTimeEntryForDisplay or similar
    getDetailedGlobalProblemIndicators,
    getMondayOfWeek,
    addDays,
    getDatesUpToReferenceDate,
    selectTrackableUsers,
} from "./adminDashboardUtils"; // Ensure this path is correct
import { parseISO, isValid } from "date-fns"; // Make sure date-fns is installed
import { sortEntries } from '../../utils/timeUtils';
import { getUserDisplayName, getUserSearchText } from '../../utils/userDisplay';
import { formatEntrySourceIndicator } from '../../utils/correctionActor';
import { deriveWorkspaceIssueRows } from './adminWorkspaceData';
import { AdminWorkspaceIcon } from './AdminWorkspaceChrome';
import CalculationStatusNotice, {
    CALCULATION_STATUS,
    formatCalculatedMinutes,
} from '../../components/CalculationStatusNotice.jsx';

const HOLIDAY_OPTIONS_LOCAL_STORAGE_KEY = 'adminDashboard_holidayOptions_v1';
const HIDDEN_USERS_LOCAL_STORAGE_PREFIX = 'adminDashboard_hiddenUsers_v3';
const MONTH_RANGE_SETTINGS_LOCAL_STORAGE_PREFIX = 'adminDashboard_monthRangeSettings_v1';
const WEEKLY_DELTA_ACKNOWLEDGED_LOCAL_STORAGE_KEY = 'adminDashboard_weeklyDeltaAcknowledged_v1';
const UNUSUAL_WEEKLY_DELTA_THRESHOLD_MINUTES = 240;

const DEFAULT_MONTH_RANGE_SETTINGS = {
    mode: 'calendar',
    customStartDay: 1,
    manualStart: '',
    manualEnd: '',
};

const isBrowserEnvironment = () => typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';

const getAbsenceDayFlipKey = (username, isoDate) => `${username || ''}::${isoDate}`;

const areSetsEqual = (setA, setB) => {
    if (setA === setB) return true;
    if (!setA || !setB || setA.size !== setB.size) return false;
    for (const value of setA) {
        if (!setB.has(value)) return false;
    }
    return true;
};

const parseHiddenUsersFromStorage = (rawValue) => {
    if (!rawValue) return new Set();
    try {
        const parsed = JSON.parse(rawValue);
        if (Array.isArray(parsed)) return new Set(parsed);
        return new Set();
    } catch (error) {
        console.error('Error parsing hidden users from localStorage:', error);
        return new Set();
    }
};

const normalizeHolidayOptionsList = (optionsList) => {
    if (!Array.isArray(optionsList)) return [];
    return optionsList
        .map(option => {
            if (!option) return null;
            try {
                const normalizedDate = typeof option.holidayDate === 'string'
                    ? option.holidayDate
                    : formatLocalDateYMD(new Date(option.holidayDate));
                if (!normalizedDate) return null;
                return { ...option, holidayDate: normalizedDate };
            } catch (error) {
                console.error('Error normalizing holiday option entry:', error, option);
                return null;
            }
        })
        .filter(Boolean);
};

const getIsoDatesForWeek = (mondayDate) => {
    if (!(mondayDate instanceof Date) || Number.isNaN(mondayDate.getTime())) return [];
    const mondayClone = new Date(mondayDate.getTime());
    mondayClone.setHours(0, 0, 0, 0);
    const isoDates = [];
    for (let i = 0; i < 7; i += 1) {
        const day = new Date(mondayClone.getTime());
        day.setDate(mondayClone.getDate() + i);
        isoDates.push(formatLocalDateYMD(day));
    }
    return isoDates;
};

const areHolidayOptionRecordsEqual = (optionA, optionB) => {
    if (optionA === optionB) return true;
    if (!optionA || !optionB) return false;
    const keys = new Set([...Object.keys(optionA), ...Object.keys(optionB)]);
    for (const key of keys) {
        if (optionA[key] !== optionB[key]) return false;
    }
    return true;
};

const parseHolidayOptionsFromStorage = (rawValue) => {
    if (!rawValue) return {};
    try {
        const parsed = JSON.parse(rawValue);
        if (!parsed || typeof parsed !== 'object') return {};
        return Object.entries(parsed).reduce((acc, [username, dateMap]) => {
            if (dateMap && typeof dateMap === 'object') {
                acc[username] = Object.entries(dateMap).reduce((userAcc, [dateKey, option]) => {
                    if (option && typeof option === 'object' && typeof option.holidayDate === 'string') {
                        userAcc[dateKey] = option;
                    }
                    return userAcc;
                }, {});
            }
            return acc;
        }, {});
    } catch (error) {
        console.error('Error parsing stored holiday options from localStorage:', error);
        return {};
    }
};



const parseWeeklyDeltaAcknowledgedFromStorage = (rawValue) => {
    if (!rawValue) return {};
    try {
        const parsed = JSON.parse(rawValue);
        if (!parsed || typeof parsed !== 'object') return {};
        return Object.entries(parsed).reduce((acc, [username, weekMap]) => {
            if (!username || !weekMap || typeof weekMap !== 'object') return acc;
            const normalizedWeekMap = Object.entries(weekMap).reduce((userAcc, [weekIso, isAcknowledged]) => {
                if (typeof weekIso === 'string' && weekIso && isAcknowledged === true) {
                    userAcc[weekIso] = true;
                }
                return userAcc;
            }, {});
            if (Object.keys(normalizedWeekMap).length > 0) {
                acc[username] = normalizedWeekMap;
            }
            return acc;
        }, {});
    } catch (error) {
        console.error('Error parsing weekly delta acknowledgements from localStorage:', error);
        return {};
    }
};

const clampMonthStartDay = (value) => {
    if (value === null || value === undefined) return 1;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return 1;
    const wholeNumber = Math.trunc(numeric);
    if (Number.isNaN(wholeNumber) || wholeNumber < 1) return 1;
    if (wholeNumber > 31) return 31;
    return wholeNumber;
};

const getDaysInMonth = (year, monthIndex) => {
    return new Date(year, monthIndex + 1, 0).getDate();
};

const parseMonthRangeSettingsFromStorage = (rawValue) => {
    const defaults = { ...DEFAULT_MONTH_RANGE_SETTINGS };
    if (!rawValue) return defaults;
    try {
        const parsed = JSON.parse(rawValue);
        const mode = ['calendar', 'customCycle', 'manual'].includes(parsed?.mode)
            ? parsed.mode
            : defaults.mode;
        const customStartDay = clampMonthStartDay(parsed?.customStartDay);
        const manualStart = typeof parsed?.manualStart === 'string' ? parsed.manualStart : defaults.manualStart;
        const manualEnd = typeof parsed?.manualEnd === 'string' ? parsed.manualEnd : defaults.manualEnd;
        return {
            mode,
            customStartDay,
            manualStart,
            manualEnd,
        };
    } catch (error) {
        console.error('Error parsing month range settings from localStorage:', error);
        return defaults;
    }
};

const getCustomCycleStartDate = (referenceDate, startDay) => {
    if (!(referenceDate instanceof Date) || Number.isNaN(referenceDate.getTime())) {
        return null;
    }
    const normalizedDay = clampMonthStartDay(startDay);
    let year = referenceDate.getFullYear();
    let monthIndex = referenceDate.getMonth();
    const dayOfMonth = referenceDate.getDate();

    if (dayOfMonth < normalizedDay) {
        monthIndex -= 1;
        if (monthIndex < 0) {
            monthIndex = 11;
            year -= 1;
        }
    }

    const daysInMonth = getDaysInMonth(year, monthIndex);
    const clampedDay = Math.min(normalizedDay, daysInMonth);
    const startDate = new Date(year, monthIndex, clampedDay);
    startDate.setHours(0, 0, 0, 0);
    return startDate;
};

const getCustomCycleRangeForDate = (referenceDate, startDay) => {
    const startDate = getCustomCycleStartDate(referenceDate, startDay);
    if (!startDate) {
        return { startIso: '', endIso: '' };
    }
    const nextCycleBase = addDays(startDate, 40);
    const nextCycleStart = getCustomCycleStartDate(nextCycleBase, startDay);
    if (!nextCycleStart) {
        return { startIso: '', endIso: '' };
    }
    const endDate = addDays(nextCycleStart, -1);
    endDate.setHours(0, 0, 0, 0);
    return {
        startIso: formatLocalDateYMD(startDate),
        endIso: formatLocalDateYMD(endDate),
    };
};

const computeMonthRangeBoundaries = (referenceDate, mode, customStartDay, manualStart, manualEnd) => {
    if (mode === 'manual') {
        return {
            startIso: manualStart || '',
            endIso: manualEnd || '',
        };
    }

    if (mode === 'customCycle') {
        return getCustomCycleRangeForDate(referenceDate, customStartDay);
    }

    return {
        startIso: getMonthRangeStartIso(referenceDate),
        endIso: getMonthRangeEndIso(referenceDate),
    };
};

const getMonthRangeStartIso = (referenceDate) => {
    if (!(referenceDate instanceof Date) || Number.isNaN(referenceDate.getTime())) {
        return '';
    }
    const start = new Date(referenceDate.getTime());
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    return formatLocalDateYMD(start);
};

const getMonthRangeEndIso = (referenceDate) => {
    if (!(referenceDate instanceof Date) || Number.isNaN(referenceDate.getTime())) {
        return '';
    }
    const end = new Date(referenceDate.getTime());
    end.setMonth(end.getMonth() + 1);
    end.setDate(0);
    end.setHours(0, 0, 0, 0);
    return formatLocalDateYMD(end);
};

const EMPTY_PROBLEM_INDICATORS = {
    missingEntriesCount: 0,
    incompleteDaysCount: 0,
    autoCompletedUncorrectedCount: 0,
    holidayPendingCount: 0,
    unusualWeeklyDeltaCount: 0,
    problematicDays: [],
};

const doesProblemMatchType = (problem, problemType) => {
    if (!problem || !problem.type) return false;

    if (problemType === 'any_incomplete') {
        return problem.type.startsWith('incomplete_');
    }

    if (problemType === 'auto_completed') {
        return problem.type === 'auto_completed_uncorrected'
            || problem.type === 'auto_completed_incomplete_uncorrected';
    }

    if (problemType === 'any_problem') {
        return !['holiday_pending_decision'].includes(problem.type);
    }

    if (problemType === 'weekly_delta') {
        return problem.type === 'weekly_delta_unusual';
    }

    return problem.type === problemType;
};

const sortUserCollection = (collection, sortConfig) => {
    const items = Array.isArray(collection) ? [...collection] : [];
    if (sortConfig?.fixedOrder) {
        const { fixedOrder } = sortConfig;
        const positions = new Map(fixedOrder.map((username, index) => [username, index]));
        return items.sort((a, b) => {
            const positionA = positions.get(a.username) ?? fixedOrder.length;
            const positionB = positions.get(b.username) ?? fixedOrder.length;
            return positionA - positionB || a.username.localeCompare(b.username);
        });
    }
    if (!sortConfig?.key) {
        return items;
    }

    items.sort((a, b) => {
        if (!a || !b) return 0;
        let valA = a[sortConfig.key];
        let valB = b[sortConfig.key];

        if (sortConfig.key === 'problemIndicators') {
            const totalA = (a.problemIndicators?.missingEntriesCount || 0)
                + (a.problemIndicators?.incompleteDaysCount || 0)
                + (a.problemIndicators?.autoCompletedUncorrectedCount || 0)
                + (a.problemIndicators?.holidayPendingCount || 0)
                + (a.problemIndicators?.unusualWeeklyDeltaCount || 0);
            const totalB = (b.problemIndicators?.missingEntriesCount || 0)
                + (b.problemIndicators?.incompleteDaysCount || 0)
                + (b.problemIndicators?.autoCompletedUncorrectedCount || 0)
                + (b.problemIndicators?.holidayPendingCount || 0)
                + (b.problemIndicators?.unusualWeeklyDeltaCount || 0);
            valA = totalA;
            valB = totalB;
        } else if (sortConfig.key === 'username') {
            valA = (a.displayName || a.username || '').toLowerCase();
            valB = (b.displayName || b.username || '').toLowerCase();
        } else if (typeof valA === 'string' && typeof valB === 'string') {
            valA = valA.toLowerCase();
            valB = valB.toLowerCase();
        }

        if (valA < valB) return sortConfig.direction === 'ascending' ? -1 : 1;
        if (valA > valB) return sortConfig.direction === 'ascending' ? 1 : -1;
        return 0;
    });

    return items;
};


const ISSUE_FILTER_KEYS = {
    missing: 'missingEntriesCount',
    incomplete: 'incompleteDaysCount',
    autoCompleted: 'autoCompletedUncorrectedCount',
    holidayPending: 'holidayPendingCount',
    weeklyDelta: 'unusualWeeklyDeltaCount',
};

const DEFAULT_ISSUE_FILTER_STATE = {
    missing: true,
    incomplete: true,
    autoCompleted: true,
    holidayPending: true,
    weeklyDelta: true,
};


const AdminWeekSection = forwardRef(({ 
                                         t,
                                         weekDates,
                                         selectedMonday,
                                         handlePrevWeek,
                                         handleNextWeek,
                                         handleWeekJump,
                                         handleCurrentWeek,
                                         onFocusProblemWeek,
                                         dailySummariesForWeekSection, // This will be DailyTimeSummaryDTO[]
                                         allVacations,
                                         allSickLeaves,
                                         allHolidays, // This is now holidaysByCanton
                                         users,
                                         defaultExpectedHours,
                                         openEditModal, // This will pass the list of entries now
                                         openPrintUserModal,
                                         rawUserTrackingBalances, // Consider renaming if structure changed
                                         openNewEntryModal, // For creating entries for a day from scratch
                                         onDataReloadNeeded,
                                         onIssueSummaryChange,
                                         onIssueRowsChange,
                                         showSmartOverview = true,
                                         onOpenUserOverview,
                                         canManage = true,
                                         isWorkspace = false,
                                     }, ref) => {
    const { notify } = useNotification();
    const { currentUser } = useAuth();

    const browserHasStorage = isBrowserEnvironment();
    const hiddenUsersStorageKey = useMemo(
        () => `${HIDDEN_USERS_LOCAL_STORAGE_PREFIX}_${currentUser?.username || 'anonymous'}`,
        [currentUser?.username]
    );

    const [searchTerm, setSearchTerm] = useState("");
    const [detailedUser, setDetailedUser] = useState(null); // Username of the user whose details are expanded
    const [sortConfig, setSortConfig] = useState({ key: 'problemIndicators', direction: 'descending' });
    const [focusedProblem, setFocusedProblem] = useState({ username: null, dateIso: null, type: null });
    const [showOnlyIssues, setShowOnlyIssues] = useState(false);
    const [issueTypeFilters, setIssueTypeFilters] = useState(() => ({ ...DEFAULT_ISSUE_FILTER_STATE }));
    const [weekJumpInputValue, setWeekJumpInputValue] = useState(() => formatLocalDateYMD(selectedMonday));
    const [flippedAbsenceDayCards, setFlippedAbsenceDayCards] = useState(() => new Set());
    const [backendWeekPeriodSummaries, setBackendWeekPeriodSummaries] = useState([]);
    const [backendMonthPeriodSummaries, setBackendMonthPeriodSummaries] = useState([]);
    const [backendWeekStatus, setBackendWeekStatus] = useState(CALCULATION_STATUS.IDLE);
    const [backendMonthStatus, setBackendMonthStatus] = useState(CALCULATION_STATUS.IDLE);
    const [periodSummaryRefreshKey, setPeriodSummaryRefreshKey] = useState(0);
    const [workdaySwaps, setWorkdaySwaps] = useState([]);
    const [workdaySwapModal, setWorkdaySwapModal] = useState(null);
    const [workdaySwapSaving, setWorkdaySwapSaving] = useState(false);

    useEffect(() => {
        setWeekJumpInputValue(formatLocalDateYMD(selectedMonday));
    }, [selectedMonday]);

    const toggleAbsenceDayCard = useCallback((username, isoDate) => {
        const flipKey = getAbsenceDayFlipKey(username, isoDate);
        setFlippedAbsenceDayCards(prev => {
            const next = new Set(prev);
            if (next.has(flipKey)) {
                next.delete(flipKey);
            } else {
                next.add(flipKey);
            }
            return next;
        });
    }, []);

    const readHiddenUsersFromStorage = useCallback(() => {
        if (!browserHasStorage) return new Set();
        return parseHiddenUsersFromStorage(window.localStorage.getItem(hiddenUsersStorageKey));
    }, [browserHasStorage, hiddenUsersStorageKey]);

    const [hiddenUsers, setHiddenUsers] = useState(() => readHiddenUsersFromStorage());
    const [showHiddenUsersManager, setShowHiddenUsersManager] = useState(false);
    const [weeklyDeltaAcknowledged, setWeeklyDeltaAcknowledged] = useState(() => {
        if (!isBrowserEnvironment()) return {};
        return parseWeeklyDeltaAcknowledgedFromStorage(window.localStorage.getItem(WEEKLY_DELTA_ACKNOWLEDGED_LOCAL_STORAGE_KEY));
    });

    useEffect(() => {
        if (!isBrowserEnvironment()) return;
        try {
            window.localStorage.setItem(WEEKLY_DELTA_ACKNOWLEDGED_LOCAL_STORAGE_KEY, JSON.stringify(weeklyDeltaAcknowledged));
        } catch (error) {
            console.error('Error persisting weekly delta acknowledgements:', error);
        }
    }, [weeklyDeltaAcknowledged]);
    const detailSectionRef = useRef(null); // For scrolling to problem
    const sectionRef = useRef(null);

    // State for holiday options for the currently detailed percentage user
    const [currentUserHolidayOptions, setCurrentUserHolidayOptions] = useState([]);
    const [holidayOptionsByUser, setHolidayOptionsByUser] = useState(() => {
        if (!browserHasStorage) return {};
        return parseHolidayOptionsFromStorage(window.localStorage.getItem(HOLIDAY_OPTIONS_LOCAL_STORAGE_KEY));
    });

    const monthRangeSettingsStorageKey = `${MONTH_RANGE_SETTINGS_LOCAL_STORAGE_PREFIX}_${currentUser?.username || 'anonymous'}`;

    const [activeTab, setActiveTab] = useState('week');
    const [monthRangeMode, setMonthRangeMode] = useState(DEFAULT_MONTH_RANGE_SETTINGS.mode);
    const [customMonthStartDay, setCustomMonthStartDay] = useState(DEFAULT_MONTH_RANGE_SETTINGS.customStartDay);
    const [manualMonthRangeStart, setManualMonthRangeStart] = useState(DEFAULT_MONTH_RANGE_SETTINGS.manualStart);
    const [manualMonthRangeEnd, setManualMonthRangeEnd] = useState(DEFAULT_MONTH_RANGE_SETTINGS.manualEnd);
    const [monthSortConfig, setMonthSortConfig] = useState({ key: 'problemIndicators', direction: 'descending' });

    const {
        trackableUsers,
        reactivatedOptOutUsernames,
        allUsersOptedOut,
    } = useMemo(

        () => selectTrackableUsers(users),
        [users]
    );

    useEffect(() => {
        if (!browserHasStorage) return;
        try {
            const stored = window.localStorage.getItem(monthRangeSettingsStorageKey);
            if (!stored) return;
            const parsed = parseMonthRangeSettingsFromStorage(stored);
            setMonthRangeMode(parsed.mode);
            setCustomMonthStartDay(parsed.customStartDay);
            setManualMonthRangeStart(parsed.manualStart);
            setManualMonthRangeEnd(parsed.manualEnd);
        } catch (error) {
            console.error('Error restoring month range settings:', error);
        }
    }, [browserHasStorage, monthRangeSettingsStorageKey]);

    useEffect(() => {
        if (!browserHasStorage) return;
        try {
            const payload = JSON.stringify({
                mode: monthRangeMode,
                customStartDay: customMonthStartDay,
                manualStart: manualMonthRangeStart,
                manualEnd: manualMonthRangeEnd,
            });
            window.localStorage.setItem(monthRangeSettingsStorageKey, payload);
        } catch (error) {
            console.error('Error saving month range settings to localStorage:', error);
        }
    }, [browserHasStorage, monthRangeSettingsStorageKey, monthRangeMode, customMonthStartDay, manualMonthRangeStart, manualMonthRangeEnd]);


    // Fetch holiday options when a percentage user's details are expanded for the current week
    const fetchHolidayOptionsForUser = useCallback(async (username, mondayDate) => {
        const userConf = trackableUsers.find(u => u.username === username);
        if (userConf && userConf.isPercentage) {
            try {
                const response = await api.get('/api/admin/user-holiday-options/week', {
                    params: { username: username, mondayInWeek: formatLocalDateYMD(mondayDate) }
                });
                const normalizedOptions = normalizeHolidayOptionsList(response.data);
                const weekDatesToReset = getIsoDatesForWeek(mondayDate);

                setHolidayOptionsByUser(prev => {
                    const prevForUser = prev[username] ? { ...prev[username] } : {};
                    const updatedForUser = { ...prevForUser };
                    let userChanged = false;
                    const optionDateSet = new Set(normalizedOptions.map(opt => opt.holidayDate).filter(Boolean));

                    weekDatesToReset.forEach(dateKey => {
                        if (!optionDateSet.has(dateKey) && updatedForUser[dateKey]) {
                            delete updatedForUser[dateKey];
                            userChanged = true;
                        }
                    });

                    normalizedOptions.forEach(option => {
                        if (!option?.holidayDate) return;
                        if (!areHolidayOptionRecordsEqual(updatedForUser[option.holidayDate], option)) {
                            updatedForUser[option.holidayDate] = option;
                            userChanged = true;
                        }
                    });

                    if (!userChanged) return prev;

                    const next = { ...prev };
                    if (Object.keys(updatedForUser).length > 0) {
                        next[username] = updatedForUser;
                    } else {
                        delete next[username];
                    }
                    return next;
                });

            } catch (error) {
                console.error("Error fetching holiday options for user's week:", error);
                setCurrentUserHolidayOptions([]); // Reset on error
            }
        } else {
            setCurrentUserHolidayOptions([]); // Not a percentage user or no user
        }
    }, [trackableUsers]);

    useEffect(() => {
        if (detailedUser) {
            fetchHolidayOptionsForUser(detailedUser, selectedMonday);
        } else {
            setCurrentUserHolidayOptions([]); // Clear when no user details are open
        }
    }, [detailedUser, selectedMonday, fetchHolidayOptionsForUser]);

    useEffect(() => {
        if (!detailedUser) return;
        const storedOptionsForUser = holidayOptionsByUser[detailedUser];
        const sortedOptions = storedOptionsForUser
            ? Object.values(storedOptionsForUser).sort((a, b) => a.holidayDate.localeCompare(b.holidayDate))
            : [];
        setCurrentUserHolidayOptions(sortedOptions);
    }, [detailedUser, holidayOptionsByUser]);

    useEffect(() => {
        if (!browserHasStorage) return;
        const storedHiddenUsers = readHiddenUsersFromStorage();
        setHiddenUsers(prev => (areSetsEqual(prev, storedHiddenUsers) ? prev : storedHiddenUsers));
    }, [browserHasStorage, readHiddenUsersFromStorage]);

    useEffect(() => {
        if (!browserHasStorage) return;
        try {
            window.localStorage.setItem(hiddenUsersStorageKey, JSON.stringify(Array.from(hiddenUsers)));
        } catch (error) {
            console.error('Error persisting hidden users to localStorage:', error);
        }
    }, [browserHasStorage, hiddenUsersStorageKey, hiddenUsers]);

    useEffect(() => {
        if (!browserHasStorage) return;
        try {
            window.localStorage.setItem(HOLIDAY_OPTIONS_LOCAL_STORAGE_KEY, JSON.stringify(holidayOptionsByUser));
        } catch (error) {
            console.error('Error persisting holiday options to localStorage:', error);
        }
    }, [browserHasStorage, holidayOptionsByUser]);

    useEffect(() => {
        if (!selectedMonday || trackableUsers.length === 0) return;
        const percentageUsers = trackableUsers.filter(user => user?.isPercentage);
        if (percentageUsers.length === 0) return;

        const isoDatesForWeek = getIsoDatesForWeek(selectedMonday);
        if (isoDatesForWeek.length === 0) return;

        let cancelled = false;

        const preloadHolidayOptions = async () => {
            const requests = percentageUsers.map(user =>
                api.get('/api/admin/user-holiday-options/week', {
                    params: { username: user.username, mondayInWeek: formatLocalDateYMD(selectedMonday) }
                })
                    .then(response => ({ username: user.username, options: normalizeHolidayOptionsList(response.data) }))
                    .catch(error => {
                        console.error(`Error preloading holiday options for ${user.username}:`, error);
                        return { username: user.username, options: null };
                    })
            );

            const results = await Promise.all(requests);
            if (cancelled) return;

            setHolidayOptionsByUser(prev => {
                let hasChanges = false;
                const next = { ...prev };

                results.forEach(({ username, options }) => {
                    if (!username || options === null) return;

                    const prevForUser = prev[username] ? { ...prev[username] } : {};
                    const updatedForUser = { ...prevForUser };
                    let userChanged = false;
                    const optionDateSet = new Set(options.map(opt => opt.holidayDate).filter(Boolean));

                    isoDatesForWeek.forEach(dateKey => {
                        if (!optionDateSet.has(dateKey) && updatedForUser[dateKey]) {
                            delete updatedForUser[dateKey];
                            userChanged = true;
                        }
                    });

                    options.forEach(option => {
                        if (!option?.holidayDate) return;
                        if (!areHolidayOptionRecordsEqual(updatedForUser[option.holidayDate], option)) {
                            updatedForUser[option.holidayDate] = option;
                            userChanged = true;
                        }
                    });

                    if (userChanged) {
                        if (Object.keys(updatedForUser).length > 0) {
                            next[username] = updatedForUser;
                        } else {
                            delete next[username];
                        }
                        hasChanges = true;
                    }
                });

                return hasChanges ? next : prev;
            });
        };

        preloadHolidayOptions();

        return () => {
            cancelled = true;
        };
    }, [selectedMonday, trackableUsers]);

    const resolvedMonthRange = useMemo(
        () => computeMonthRangeBoundaries(
            selectedMonday,
            monthRangeMode,
            customMonthStartDay,
            manualMonthRangeStart,
            manualMonthRangeEnd,
        ),
        [selectedMonday, monthRangeMode, customMonthStartDay, manualMonthRangeStart, manualMonthRangeEnd]
    );

    const monthRangeStart = resolvedMonthRange.startIso;
    const monthRangeEnd = resolvedMonthRange.endIso;
    const monthRangeIsManual = monthRangeMode === 'manual';
    const monthRangeIsCustomCycle = monthRangeMode === 'customCycle';
    const hasCustomMonthSettings = monthRangeMode !== DEFAULT_MONTH_RANGE_SETTINGS.mode
        || customMonthStartDay !== DEFAULT_MONTH_RANGE_SETTINGS.customStartDay
        || manualMonthRangeStart !== DEFAULT_MONTH_RANGE_SETTINGS.manualStart
        || manualMonthRangeEnd !== DEFAULT_MONTH_RANGE_SETTINGS.manualEnd;

    const monthRangeDates = useMemo(() => {
        if (!monthRangeStart || !monthRangeEnd) return [];
        if (monthRangeStart > monthRangeEnd) return [];
        try {
            const startDate = parseISO(monthRangeStart);
            const endDate = parseISO(monthRangeEnd);
            if (!startDate || !endDate || Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
                return [];
            }
            startDate.setHours(0, 0, 0, 0);
            endDate.setHours(0, 0, 0, 0);
            if (startDate.getTime() > endDate.getTime()) return [];
            const dates = [];
            for (let cursor = new Date(startDate.getTime()); cursor.getTime() <= endDate.getTime(); cursor.setDate(cursor.getDate() + 1)) {
                dates.push(new Date(cursor.getTime()));
            }
            return dates;
        } catch (error) {
            console.error('Error constructing month range dates:', error);
            return [];
        }
    }, [monthRangeStart, monthRangeEnd]);

    const monthRangeIsValid = monthRangeDates.length > 0;
    const accountingMonthRangeDates = useMemo(
        () => getDatesUpToReferenceDate(monthRangeDates),
        [monthRangeDates]
    );
    const todayIsoForAccounting = formatLocalDateYMD(new Date());
    const shouldShowWeeklyDeltaIssues = useMemo(() => {
        if (!(selectedMonday instanceof Date) || Number.isNaN(selectedMonday.getTime())) return false;
        const weekEndDate = addDays(selectedMonday, 6);
        weekEndDate.setHours(0, 0, 0, 0);

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        return today.getTime() >= weekEndDate.getTime();
    }, [selectedMonday]);

    const monthRangeLabel = useMemo(() => {
        if (!monthRangeStart || !monthRangeEnd) return '';
        return `${formatDate(monthRangeStart)} – ${formatDate(monthRangeEnd)}`;
    }, [monthRangeStart, monthRangeEnd]);

    const weekStartIso = useMemo(() => formatLocalDateYMD(weekDates[0]), [weekDates]);
    const weekEndIso = useMemo(() => formatLocalDateYMD(weekDates[weekDates.length - 1]), [weekDates]);
    const selectedWeekIsCurrent = weekStartIso <= todayIsoForAccounting && todayIsoForAccounting <= weekEndIso;
    const selectedWeekIsFuture = weekStartIso > todayIsoForAccounting;
    const weekActualLabel = selectedWeekIsCurrent
        ? t('adminDashboard.weekView.actualThroughToday', 'Ist (bis heute)')
        : t('actualHours', 'Ist (Wo)');
    const weekExpectedLabel = selectedWeekIsCurrent
        ? t('adminDashboard.weekView.expectedThroughToday', 'Soll (bis heute)')
        : t('expectedHours', 'Soll (Wo)');
    const weekBalanceLabel = selectedWeekIsCurrent
        ? t('adminDashboard.weekView.balanceThroughToday', 'Saldo (bis heute)')
        : selectedWeekIsFuture
            ? t('adminDashboard.weekView.balanceOpen', 'Saldo (noch offen)')
            : t('balanceWeek', 'Saldo (Wo)');
    const formatWeeklyMinutes = useCallback((value) => {
        if (selectedWeekIsFuture) return '–';
        return formatCalculatedMinutes(value, backendWeekStatus, minutesToHHMM);
    }, [backendWeekStatus, selectedWeekIsFuture]);
    const accountingMonthStartIso = accountingMonthRangeDates.length > 0
        ? formatLocalDateYMD(accountingMonthRangeDates[0])
        : '';
    const accountingMonthEndIso = accountingMonthRangeDates.length > 0
        ? formatLocalDateYMD(accountingMonthRangeDates[accountingMonthRangeDates.length - 1])
        : '';

    useEffect(() => {
        if (!weekStartIso || !weekEndIso) {
            setBackendWeekPeriodSummaries([]);
            setBackendWeekStatus(CALCULATION_STATUS.IDLE);
            return undefined;
        }
        let cancelled = false;
        setBackendWeekPeriodSummaries([]);
        setBackendWeekStatus(CALCULATION_STATUS.LOADING);
        api.get('/api/admin/timetracking/admin/period-summary', {
            params: { startDate: weekStartIso, endDate: weekEndIso },
        })
            .then((response) => {
                if (!cancelled) {
                    setBackendWeekPeriodSummaries(Array.isArray(response.data) ? response.data : []);
                    setBackendWeekStatus(Array.isArray(response.data) ? CALCULATION_STATUS.READY : CALCULATION_STATUS.ERROR);
                }
            })
            .catch((error) => {
                if (!cancelled) {
                    console.error('Failed to load backend week period summaries', error);
                    setBackendWeekPeriodSummaries([]);
                    setBackendWeekStatus(CALCULATION_STATUS.ERROR);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [weekStartIso, weekEndIso, periodSummaryRefreshKey]);

    useEffect(() => {
        if (!monthRangeIsValid || !accountingMonthStartIso || !accountingMonthEndIso) {
            setBackendMonthPeriodSummaries([]);
            setBackendMonthStatus(CALCULATION_STATUS.IDLE);
            return undefined;
        }
        let cancelled = false;
        setBackendMonthPeriodSummaries([]);
        setBackendMonthStatus(CALCULATION_STATUS.LOADING);
        api.get('/api/admin/timetracking/admin/period-summary', {
            params: { startDate: accountingMonthStartIso, endDate: accountingMonthEndIso },
        })
            .then((response) => {
                if (!cancelled) {
                    setBackendMonthPeriodSummaries(Array.isArray(response.data) ? response.data : []);
                    setBackendMonthStatus(Array.isArray(response.data) ? CALCULATION_STATUS.READY : CALCULATION_STATUS.ERROR);
                }
            })
            .catch((error) => {
                if (!cancelled) {
                    console.error('Failed to load backend month period summaries', error);
                    setBackendMonthPeriodSummaries([]);
                    setBackendMonthStatus(CALCULATION_STATUS.ERROR);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [monthRangeIsValid, accountingMonthStartIso, accountingMonthEndIso, periodSummaryRefreshKey]);

    const fetchWorkdaySwaps = useCallback(async (username = detailedUser) => {
        if (!username || !weekStartIso || !weekEndIso) {
            setWorkdaySwaps([]);
            return;
        }
        try {
            const response = await api.get('/api/admin/timetracking/workday-swaps', {
                params: { username, startDate: weekStartIso, endDate: weekEndIso },
            });
            setWorkdaySwaps(Array.isArray(response.data) ? response.data : []);
        } catch (error) {
            console.error('Failed to load workday swaps', error);
            setWorkdaySwaps([]);
        }
    }, [detailedUser, weekStartIso, weekEndIso]);

    useEffect(() => {
        fetchWorkdaySwaps();
    }, [fetchWorkdaySwaps, periodSummaryRefreshKey]);

    const backendWeekSummaryMap = useMemo(() => {
        const map = new Map();
        backendWeekPeriodSummaries.forEach(summary => {
            if (summary?.username) map.set(summary.username, summary);
        });
        return map;
    }, [backendWeekPeriodSummaries]);

    const backendMonthSummaryMap = useMemo(() => {
        const map = new Map();
        backendMonthPeriodSummaries.forEach(summary => {
            if (summary?.username) map.set(summary.username, summary);
        });
        return map;
    }, [backendMonthPeriodSummaries]);

    const userAnalytics = useMemo(() => {
        const selectedWeekIso = formatLocalDateYMD(selectedMonday);

        // dailySummariesForWeekSection is now a list of DailyTimeSummaryDTO
        return trackableUsers
            .map((user) => {
                const userConfig = user; // UserDTO from backend
                // Get all DailyTimeSummaryDTOs for this user (can be for multiple days/weeks if AdminDashboard fetches more)
                const allUserSummariesList = dailySummariesForWeekSection.filter(s => s.username === user.username);
                const backendWeekSummary = backendWeekSummaryMap.get(user.username);
                const backendWeekDailyMap = new Map(
                    (backendWeekSummary?.dailySummaries || [])
                        .filter(summary => summary?.date)
                        .map(summary => [summary.date, summary])
                );

                // Create a map of summaries for the current display week for easy lookup
                const userDayMapCurrentWeek = {};
                weekDates.forEach(date => {
                    const isoDate = formatLocalDateYMD(date);
                    const summaryForDay = backendWeekDailyMap.get(isoDate) || allUserSummariesList.find(s => s.date === isoDate);
                    userDayMapCurrentWeek[isoDate] = summaryForDay ||
                        { date: isoDate, username: user.username, entries: [], workedMinutes: 0, breakMinutes: 0, needsCorrection: false, primaryTimes: {isOpen: false, firstStartTime: null, lastEndTime: null}, dailyNote: null };
                });

                const userApprovedVacations = allVacations.filter(vac => vac.username === user.username && vac.approved);
                const userCurrentSickLeaves = allSickLeaves.filter(sl => sl.username === user.username);

                // Get holidays for the user's canton, or general if not specified
                const userCantonKey = userConfig.companyCantonAbbreviation || 'GENERAL';
                const holidaysForThisUserYearObj = allHolidays[userCantonKey] || allHolidays['GENERAL']; // allHolidays is now holidaysByCanton
                const holidaysForThisUserYear = holidaysForThisUserYearObj?.data || {}; // Ensure data field is accessed

                const weeklyActualMinutes = Number.isFinite(backendWeekSummary?.workedMinutes) ? backendWeekSummary.workedMinutes : null;

                const storedHolidayOptions = holidayOptionsByUser[user.username] || {};
                const allHolidayOptionsForUser = Object.values(storedHolidayOptions);
                const weeklyExpectedMinutes = Number.isFinite(backendWeekSummary?.expectedMinutes) ? backendWeekSummary.expectedMinutes : null;
                const currentWeekOvertimeMinutes = Number.isFinite(backendWeekSummary?.differenceMinutes) ? backendWeekSummary.differenceMinutes : null;
                // Use rawUserTrackingBalances or fetch/calculate cumulativeBalance differently if needed
                const cumulativeBalanceRecord = rawUserTrackingBalances.find(b => b.username === user.username);
                const cumulativeBalanceMinutes = cumulativeBalanceRecord ? cumulativeBalanceRecord.trackingBalance : (userConfig.trackingBalanceInMinutes ?? 0);


                const problemSummaries = Array.isArray(backendWeekSummary?.dailySummaries)
                    ? backendWeekSummary.dailySummaries
                    : Object.values(userDayMapCurrentWeek);
                const problemIndicators = getDetailedGlobalProblemIndicators(
                    problemSummaries,
                    userApprovedVacations, userConfig, defaultExpectedHours,
                    userCurrentSickLeaves, holidaysForThisUserYear,
                    allHolidayOptionsForUser,
                    weekStartIso,
                    weekEndIso
                );

                const unusualWeeklyDelta = shouldShowWeeklyDeltaIssues
                    && Number.isFinite(currentWeekOvertimeMinutes)
                    && Math.abs(currentWeekOvertimeMinutes) >= UNUSUAL_WEEKLY_DELTA_THRESHOLD_MINUTES;
                const weeklyDeltaAlreadyAcknowledged = !!weeklyDeltaAcknowledged?.[user.username]?.[selectedWeekIso];
                const adjustedProblemIndicators = {
                    ...problemIndicators,
                    unusualWeeklyDeltaCount: 0,
                    problematicDays: Array.isArray(problemIndicators.problematicDays) ? [...problemIndicators.problematicDays] : [],
                };
                if (unusualWeeklyDelta && !weeklyDeltaAlreadyAcknowledged) {
                    adjustedProblemIndicators.unusualWeeklyDeltaCount = 1;
                    adjustedProblemIndicators.problematicDays.push({ dateIso: selectedWeekIso, type: 'weekly_delta_unusual' });
                }

                return {
                    username: user.username,
                    displayName: getUserDisplayName(user),
                    searchText: getUserSearchText(user),
                    userColor: /^#[0-9A-F]{6}$/i.test(userConfig.color || "") ? userConfig.color : "#007BFF", // Default color
                    weeklyActualMinutes,
                    weeklyExpectedMinutes,
                    currentWeekOvertimeMinutes,
                    cumulativeBalanceMinutes,
                    problemIndicators: adjustedProblemIndicators,
                    userConfig, // Pass the full UserDTO
                    userDayMap: userDayMapCurrentWeek, // Summaries for the currently displayed week
                    userApprovedVacations,
                    userCurrentSickLeaves, // Pass sick leaves for display
                    holidayOptions: allHolidayOptionsForUser,
                };
            });
    }, [trackableUsers, dailySummariesForWeekSection, allVacations, allSickLeaves, allHolidays, weekDates, defaultExpectedHours, rawUserTrackingBalances, holidayOptionsByUser, selectedMonday, weeklyDeltaAcknowledged, shouldShowWeeklyDeltaIssues, backendWeekSummaryMap, weekStartIso, weekEndIso]);

    const userAnalyticsMap = useMemo(() => {
        const map = new Map();
        userAnalytics.forEach(entry => {
            if (entry?.username) {
                map.set(entry.username, entry);
            }
        });
        return map;
    }, [userAnalytics]);

    const monthlyUserAnalytics = useMemo(() => {
        if (!Array.isArray(trackableUsers) || trackableUsers.length === 0) return [];
        if (!monthRangeIsValid) return [];

        return trackableUsers.map(user => {
            const baseData = userAnalyticsMap.get(user.username) || null;
            const backendMonthSummary = backendMonthSummaryMap.get(user.username);
            const userConfig = baseData?.userConfig || user;
            const monthlyActualMinutes = Number.isFinite(backendMonthSummary?.workedMinutes) ? backendMonthSummary.workedMinutes : null;

            const userApprovedVacations = allVacations.filter(vac => vac.username === user.username && vac.approved);
            const userCurrentSickLeaves = allSickLeaves.filter(sl => sl.username === user.username);
            const monthlyExpectedMinutes = Number.isFinite(backendMonthSummary?.expectedMinutes) ? backendMonthSummary.expectedMinutes : null;

            const cumulativeBalanceMinutes = baseData?.cumulativeBalanceMinutes ?? (user.trackingBalanceInMinutes ?? 0);
            const monthlyProblemIndicators = getDetailedGlobalProblemIndicators(
                Array.isArray(backendMonthSummary?.dailySummaries) ? backendMonthSummary.dailySummaries : [],
                userApprovedVacations,
                userConfig,
                defaultExpectedHours,
                userCurrentSickLeaves,
                (allHolidays[userConfig.companyCantonAbbreviation || 'GENERAL'] || allHolidays.GENERAL)?.data || {},
                Object.values(holidayOptionsByUser[user.username] || {}),
                accountingMonthStartIso,
                accountingMonthEndIso,
            );
            const problemIndicators = backendMonthSummary ? monthlyProblemIndicators : (baseData?.problemIndicators || EMPTY_PROBLEM_INDICATORS);
            const userColor = baseData?.userColor || (/^#[0-9A-F]{6}$/i.test(user.color || "") ? user.color : "#007BFF");

            return {
                ...(baseData || {
                    username: user.username,
                    displayName: getUserDisplayName(user),
                    searchText: getUserSearchText(user),
                    userConfig,
                    weeklyActualMinutes: null,
                    weeklyExpectedMinutes: null,
                    currentWeekOvertimeMinutes: null,
                }),
                username: user.username,
                displayName: baseData?.displayName || getUserDisplayName(user),
                searchText: baseData?.searchText || getUserSearchText(user),
                userColor,
                userApprovedVacations,
                userCurrentSickLeaves,
                cumulativeBalanceMinutes,
                problemIndicators,
                monthlyActualMinutes,
                monthlyExpectedMinutes,
                monthlyOvertimeMinutes: Number.isFinite(backendMonthSummary?.differenceMinutes) ? backendMonthSummary.differenceMinutes : null,
            };
        });
    }, [trackableUsers, userAnalyticsMap, monthRangeIsValid, dailySummariesForWeekSection, accountingMonthRangeDates, allVacations, allSickLeaves, allHolidays, holidayOptionsByUser, defaultExpectedHours, backendMonthSummaryMap, accountingMonthStartIso, accountingMonthEndIso]);


    const issueSummary = useMemo(() => {
        const summary = {
            missing: 0,
            incomplete: 0,
            autoCompleted: 0,
            holidayPending: 0,
            weeklyDelta: 0,
            totalWithIssue: 0,
        };

        userAnalytics.forEach(userData => {
            const indicators = userData.problemIndicators || {};
            let hasAny = false;
            if ((indicators.missingEntriesCount || 0) > 0) {
                summary.missing += 1;
                hasAny = true;
            }
            if ((indicators.incompleteDaysCount || 0) > 0) {
                summary.incomplete += 1;
                hasAny = true;
            }
            if ((indicators.autoCompletedUncorrectedCount || 0) > 0) {
                summary.autoCompleted += 1;
                hasAny = true;
            }
            if ((indicators.holidayPendingCount || 0) > 0) {
                summary.holidayPending += 1;
                hasAny = true;
            }
            if ((indicators.unusualWeeklyDeltaCount || 0) > 0) {
                summary.weeklyDelta += 1;
                hasAny = true;
            }
            if (hasAny) {
                summary.totalWithIssue += 1;
            }
        });

        return summary;
    }, [userAnalytics]);

    const lastIssueSummaryRef = useRef(issueSummary);

    const workspaceIssueRows = useMemo(
        () => typeof onIssueRowsChange === 'function'
            ? deriveWorkspaceIssueRows(userAnalytics, weekStartIso, weekEndIso)
            : null,
        [userAnalytics, weekStartIso, weekEndIso, onIssueRowsChange],
    );
    const lastWorkspaceIssueRowsRef = useRef(null);

    useEffect(() => {
        if (!workspaceIssueRows || typeof onIssueRowsChange !== 'function') return;
        const serialized = JSON.stringify(workspaceIssueRows);
        if (serialized === lastWorkspaceIssueRowsRef.current) return;
        lastWorkspaceIssueRowsRef.current = serialized;
        onIssueRowsChange(workspaceIssueRows);
    }, [workspaceIssueRows, onIssueRowsChange]);

    useEffect(() => {
        const previousSummary = lastIssueSummaryRef.current;
        const summaryKeys = ['missing', 'incomplete', 'autoCompleted', 'holidayPending', 'weeklyDelta', 'totalWithIssue'];
        const hasMeaningfulChanges = !previousSummary || summaryKeys.some((key) => {
            const previousValue = previousSummary?.[key] ?? 0;
            const nextValue = issueSummary?.[key] ?? 0;
            return previousValue !== nextValue;
        });

        if (hasMeaningfulChanges && typeof onIssueSummaryChange === 'function') {
            onIssueSummaryChange(issueSummary);
        }

        lastIssueSummaryRef.current = issueSummary;
    }, [issueSummary, onIssueSummaryChange]);

    const filterUserCollection = useCallback((collection) => {
        if (!Array.isArray(collection)) return [];
        const normalizedSearch = searchTerm.trim().toLowerCase();
        const activeFilters = Object.entries(issueTypeFilters)
            .filter(([, enabled]) => enabled)
            .map(([key]) => key);

        return collection.filter(userData => {
            if (!userData?.username) return false;
            if (normalizedSearch && !(userData.searchText || userData.username.toLowerCase()).includes(normalizedSearch)) {
                return false;
            }
            if (hiddenUsers.has(userData.username)) {
                return false;
            }
            if (!showOnlyIssues) {
                return true;
            }

            const indicators = userData.problemIndicators || {};
            const hasAnyIssue = Object.values(ISSUE_FILTER_KEYS).some(key => (indicators[key] || 0) > 0);
            if (!hasAnyIssue) {
                return false;
            }

            if (activeFilters.length === 0) {
                return true;
            }

            return activeFilters.some(filterKey => {
                const indicatorKey = ISSUE_FILTER_KEYS[filterKey];
                return indicatorKey ? (indicators[indicatorKey] || 0) > 0 : false;
            });
        });
    }, [searchTerm, hiddenUsers, showOnlyIssues, issueTypeFilters]);

    const processedUserData = useMemo(
        () => filterUserCollection(userAnalytics),
        [userAnalytics, filterUserCollection]
    );

    const processedMonthlyUserData = useMemo(
        () => filterUserCollection(monthlyUserAnalytics),
        [monthlyUserAnalytics, filterUserCollection]
    );

    const sortedUserData = useMemo(
        () => sortUserCollection(processedUserData, sortConfig),
        [processedUserData, sortConfig]
    );
    const isWeekOrderFixed = Boolean(sortConfig.fixedOrder);

    const sortedMonthlyUserData = useMemo(
        () => sortUserCollection(processedMonthlyUserData, monthSortConfig),
        [processedMonthlyUserData, monthSortConfig]
    );

    const handlePrintOverview = useCallback(() => {
        const fallbackUser = sortedUserData[0]?.username;
        const targetUser = detailedUser || fallbackUser;

        if (!targetUser) {
            notify({
                message: t('adminDashboard.noUserDataForWeek', 'Keine Benutzerdaten für diese Woche.'),
                type: 'warn',
            });
            return;
        }

        openPrintUserModal(targetUser);
    }, [detailedUser, notify, openPrintUserModal, sortedUserData, t]);

    const isPrintOverviewDisabled = sortedUserData.length === 0;

    const toggleFixedWeekOrder = () => {
        setSortConfig(({ key, direction, fixedOrder }) => {
            const columnSort = { key, direction };
            if (fixedOrder) return columnSort;
            // Capture the full list so filtering does not change a user's saved position.
            const orderedUsers = sortUserCollection(userAnalytics, columnSort);
            return { ...columnSort, fixedOrder: orderedUsers.map(user => user.username) };
        });
    };

    const requestSort = (key) => {
        let direction = 'ascending';
        if (!isWeekOrderFixed && sortConfig.key === key && sortConfig.direction === 'ascending') {
            direction = 'descending';
        }
        setSortConfig({ key, direction });
    };

    const getSortIndicator = (key) => {
        if (!isWeekOrderFixed && sortConfig.key === key) {
            return sortConfig.direction === 'ascending' ? ' ▲' : ' ▼';
        }
        return '';
    };

    const requestMonthSort = (key) => {
        let direction = 'ascending';
        if (monthSortConfig.key === key && monthSortConfig.direction === 'ascending') {
            direction = 'descending';
        }
        setMonthSortConfig({ key, direction });
    };

    const getMonthSortIndicator = (key) => {
        if (monthSortConfig.key === key) {
            return monthSortConfig.direction === 'ascending' ? ' ▲' : ' ▼';
        }
        return '';
    };

    const handleMonthRangeModeSelect = useCallback((value) => {
        const nextMode = ['calendar', 'customCycle', 'manual'].includes(value) ? value : 'calendar';
        if (nextMode === 'manual') {
            setManualMonthRangeStart((prev) => prev || monthRangeStart || getMonthRangeStartIso(selectedMonday));
            setManualMonthRangeEnd((prev) => prev || monthRangeEnd || getMonthRangeEndIso(selectedMonday));
        }
        setMonthRangeMode(nextMode);
    }, [monthRangeEnd, monthRangeStart, selectedMonday]);

    const handleMonthRangeStartChange = (value) => {
        setMonthRangeMode('manual');
        setManualMonthRangeStart(value);
    };

    const handleMonthRangeEndChange = (value) => {
        setMonthRangeMode('manual');
        setManualMonthRangeEnd(value);
    };

    const handleCustomMonthStartDayChange = (value) => {
        const sanitized = clampMonthStartDay(value);
        setCustomMonthStartDay(sanitized);
    };

    const resetMonthRangeToDefault = useCallback(() => {
        setMonthRangeMode(DEFAULT_MONTH_RANGE_SETTINGS.mode);
        setCustomMonthStartDay(DEFAULT_MONTH_RANGE_SETTINGS.customStartDay);
        setManualMonthRangeStart(DEFAULT_MONTH_RANGE_SETTINGS.manualStart);
        setManualMonthRangeEnd(DEFAULT_MONTH_RANGE_SETTINGS.manualEnd);
    }, []);

    const openWorkdaySwapModal = (userData, originalWorkDate) => {
        if (!canManage) return;
        const candidates = weekDates
            .map(date => {
                const dateIso = formatLocalDateYMD(date);
                const summary = userData.userDayMap?.[dateIso];
                return {
                    dateIso,
                    expectedMinutes: Number.isFinite(summary?.expectedMinutes) ? summary.expectedMinutes : null,
                    hasEntries: Array.isArray(summary?.entries) && summary.entries.length > 0,
                };
            })
            .filter(candidate => candidate.dateIso !== originalWorkDate
                && candidate.expectedMinutes === 0
                && !workdaySwaps.some(swap => swap.originalWorkDate === candidate.dateIso || swap.replacementWorkDate === candidate.dateIso))
            .sort((left, right) => Number(right.hasEntries) - Number(left.hasEntries));

        if (candidates.length === 0) {
            notify(t('adminDashboard.workdaySwap.noReplacement', 'In dieser Woche ist kein freier Ersatztag verfügbar.'), 'warning');
            return;
        }
        setWorkdaySwapModal({
            username: userData.username,
            originalWorkDate,
            replacementWorkDate: candidates[0].dateIso,
            note: '',
            candidates,
        });
    };

    const handleCreateWorkdaySwap = async () => {
        if (!canManage) return;
        if (!workdaySwapModal?.replacementWorkDate) return;
        setWorkdaySwapSaving(true);
        try {
            await api.post('/api/admin/timetracking/workday-swaps', {
                username: workdaySwapModal.username,
                originalWorkDate: workdaySwapModal.originalWorkDate,
                replacementWorkDate: workdaySwapModal.replacementWorkDate,
                note: workdaySwapModal.note,
            });
            notify(t('adminDashboard.workdaySwap.created', 'Arbeitstag wurde erfolgreich getauscht.'), 'success');
            const username = workdaySwapModal.username;
            setWorkdaySwapModal(null);
            setPeriodSummaryRefreshKey(value => value + 1);
            await fetchWorkdaySwaps(username);
            onDataReloadNeeded?.();
        } catch (error) {
            notify(error.response?.data?.message || t('adminDashboard.workdaySwap.createError', 'Arbeitstagtausch konnte nicht gespeichert werden.'), 'error');
        } finally {
            setWorkdaySwapSaving(false);
        }
    };

    const handleDeleteWorkdaySwap = async (swap) => {
        if (!canManage) return;
        if (!window.confirm(t('adminDashboard.workdaySwap.deleteConfirm', 'Diesen Arbeitstagtausch wirklich entfernen?'))) return;
        try {
            await api.delete(`/api/admin/timetracking/workday-swaps/${swap.id}`);
            notify(t('adminDashboard.workdaySwap.deleted', 'Arbeitstagtausch wurde entfernt.'), 'success');
            setPeriodSummaryRefreshKey(value => value + 1);
            await fetchWorkdaySwaps(swap.username);
            onDataReloadNeeded?.();
        } catch (error) {
            notify(error.response?.data?.message || t('adminDashboard.workdaySwap.deleteError', 'Arbeitstagtausch konnte nicht entfernt werden.'), 'error');
        }
    };

    const renderProblemIndicatorsCell = (userData) => {
        const indicators = userData?.problemIndicators || EMPTY_PROBLEM_INDICATORS;
        const hasProblems = (indicators.missingEntriesCount || 0) > 0
            || (indicators.incompleteDaysCount || 0) > 0
            || (indicators.autoCompletedUncorrectedCount || 0) > 0
            || (indicators.holidayPendingCount || 0) > 0
            || (indicators.unusualWeeklyDeltaCount || 0) > 0;

        if (!hasProblems) {
            return <span role="img" aria-label={t('adminDashboard.noIssues', 'Keine Probleme')} className="text-green-500">✅</span>;
        }

        return (
            <div className="flex gap-1 items-center justify-center">
                {indicators.missingEntriesCount > 0 && (
                    <span
                        title={`${indicators.missingEntriesCount} ${t('adminDashboard.problemTooltips.missingEntries', 'Tag(e) ohne Eintrag')}`}
                        onClick={() => handleProblemIndicatorClick(userData.username, "missing")}
                        className="problem-icon cursor-pointer"
                        role="button"
                        tabIndex={0}
                        onKeyPress={(e) => e.key === 'Enter' && handleProblemIndicatorClick(userData.username, "missing")}
                    >
                        ❗
                    </span>
                )}
                {indicators.incompleteDaysCount > 0 && (
                    <span
                        title={`${indicators.incompleteDaysCount} ${t('adminDashboard.problemTooltips.incompleteDays', 'Tag(e) unvollständig (z.B. fehlendes Ende)')}`}
                        onClick={() => handleProblemIndicatorClick(userData.username, "any_incomplete")}
                        className="problem-icon cursor-pointer"
                        role="button"
                        tabIndex={0}
                        onKeyPress={(e) => e.key === 'Enter' && handleProblemIndicatorClick(userData.username, "any_incomplete")}
                    >
                        ⚠️
                    </span>
                )}
                {indicators.autoCompletedUncorrectedCount > 0 && (
                    <span
                        title={`${indicators.autoCompletedUncorrectedCount}${t('adminDashboard.problemTooltips.autoCompletedDaysUncorrected', ' Tag(e) automatisch beendet & unkorrigiert')}`}
                        onClick={() => handleProblemIndicatorClick(userData.username, "auto_completed")}
                        className="problem-icon auto-completed-icon cursor-pointer"
                        role="button"
                        tabIndex={0}
                        onKeyPress={(e) => e.key === 'Enter' && handleProblemIndicatorClick(userData.username, "auto_completed")}
                    >
                        🤖
                    </span>
                )}
                {indicators.holidayPendingCount > 0 && (
                    <span
                        title={`${indicators.holidayPendingCount} ${t('adminDashboard.problemTooltips.holidayPending', 'Feiertagsoption(en) ausstehend')}`}
                        onClick={() => handleProblemIndicatorClick(userData.username, "holiday_pending_decision")}
                        className="problem-icon holiday-pending-icon cursor-pointer"
                        role="button"
                        tabIndex={0}
                        onKeyPress={(e) => e.key === 'Enter' && handleProblemIndicatorClick(userData.username, "holiday_pending_decision")}
                    >
                        🎉❓
                    </span>
                )}
                {indicators.unusualWeeklyDeltaCount > 0 && (
                    <span
                        title={t('adminDashboard.problemTooltips.unusualWeeklyDelta', 'Unübliche Abweichung vom Wochensoll')}
                        onClick={() => handleProblemIndicatorClick(userData.username, 'weekly_delta', formatLocalDateYMD(selectedMonday))}
                        className="problem-icon cursor-pointer"
                        role="button"
                        tabIndex={0}
                        onKeyPress={(e) => e.key === 'Enter' && handleProblemIndicatorClick(userData.username, 'weekly_delta', formatLocalDateYMD(selectedMonday))}
                    >
                        ↕️
                    </span>
                )}
            </div>
        );
    };

    const activeSortedData = activeTab === 'week' ? sortedUserData : sortedMonthlyUserData;

    const toggleIssueTypeFilter = (filterKey) => {
        setIssueTypeFilters(prev => ({
            ...prev,
            [filterKey]: !prev[filterKey],
        }));
    };

    const resetIssueTypeFilters = () => {
        setIssueTypeFilters({ ...DEFAULT_ISSUE_FILTER_STATE });
    };

    const issueFilterButtons = useMemo(() => ([
        {
            key: 'missing',
            label: t('adminDashboard.issueFilters.missing', 'Fehlende Stempel (keine Zeiten)'),

            count: issueSummary.missing,
            icon: '❗',
        },
        {
            key: 'incomplete',
            label: t('adminDashboard.issueFilters.incomplete', 'Unvollständige Tage (z.B. Ende fehlt)'),

            count: issueSummary.incomplete,
            icon: '⚠️',
        },
        {
            key: 'autoCompleted',
            label: t('adminDashboard.issueFilters.autoCompleted', 'Automatisch beendet (noch prüfen)'),

            count: issueSummary.autoCompleted,
            icon: '🤖',
        },
        {
            key: 'holidayPending',
            label: t('adminDashboard.issueFilters.holidayPending', 'Feiertag offen (Entscheid fehlt)'),

            count: issueSummary.holidayPending,
            icon: '🎉',
        },
        ...(shouldShowWeeklyDeltaIssues ? [{
            key: 'weeklyDelta',
            label: t('adminDashboard.issueFilters.weeklyDelta', 'Unübliche Plus/Minusstunden zum Wochensoll'),
            count: issueSummary.weeklyDelta,
            icon: '↕️',
        }] : []),
    ]), [issueSummary, shouldShowWeeklyDeltaIssues, t]);

    const handleWeeklyDeltaAcknowledgementChange = useCallback((username, weekIso, isChecked) => {
        if (!username || !weekIso) return;
        setWeeklyDeltaAcknowledged(prev => {
            const next = { ...prev };
            const userMap = { ...(next[username] || {}) };
            if (isChecked) {
                userMap[weekIso] = true;
                next[username] = userMap;
                return next;
            }

            delete userMap[weekIso];
            if (Object.keys(userMap).length > 0) {
                next[username] = userMap;
            } else {
                delete next[username];
            }
            return next;
        });
    }, []);

    const activeIssueFilterCount = Object.values(issueTypeFilters).filter(Boolean).length;

    const smartOverviewCards = useMemo(() => {
        const totalUsersCount = Array.isArray(trackableUsers) ? trackableUsers.length : 0;
        const stats = {
            activeUsers: 0,
            negativeBalanceUsers: 0,
            missingDays: 0,
            incompleteDays: 0,
            autoCompletedDays: 0,
        };

        userAnalytics.forEach(userData => {
            if (!userData) return;
            const expectedMinutes = userData.weeklyExpectedMinutes || 0;
            const actualMinutes = userData.weeklyActualMinutes || 0;
            if (expectedMinutes > 0 || actualMinutes > 0) {
                stats.activeUsers += 1;
            }
            if ((userData.cumulativeBalanceMinutes || 0) < 0) {
                stats.negativeBalanceUsers += 1;
            }
            const indicators = userData.problemIndicators || {};
            stats.missingDays += indicators.missingEntriesCount || 0;
            stats.incompleteDays += indicators.incompleteDaysCount || 0;
            stats.autoCompletedDays += indicators.autoCompletedUncorrectedCount || 0;
        });

        const totalCorrections = stats.missingDays + stats.incompleteDays + stats.autoCompletedDays;
        const activeRatio = totalUsersCount > 0
            ? `${stats.activeUsers}/${totalUsersCount}`
            : `${stats.activeUsers}`;

        return [
            {
                key: 'active',
                accent: 'accent-primary',
                title: t('adminDashboard.smartOverview.cards.active.title', 'Aktive Personen'),
                value: stats.activeUsers,
                description: `${activeRatio} ${t('adminDashboard.smartOverview.cards.active.subtitle', 'mit Sollzeit in dieser Woche')}`,
            },
            {
                key: 'issues',
                accent: 'accent-warning',
                title: t('adminDashboard.smartOverview.cards.issues.title', 'Problemfälle'),
                value: issueSummary.totalWithIssue,
                description: t('adminDashboard.smartOverview.cards.issues.subtitle', 'Benutzer mit Handlungsbedarf'),
            },
            {
                key: 'corrections',
                accent: 'accent-info',
                title: t('adminDashboard.smartOverview.cards.corrections.title', 'Offene Korrekturen'),
                value: totalCorrections,
                description: t('adminDashboard.smartOverview.cards.corrections.subtitle', 'Tage prüfen (fehlend/unklar)'),
            },
            {
                key: 'negative',
                accent: 'accent-danger',
                title: t('adminDashboard.smartOverview.cards.negative.title', 'Negative Salden'),
                value: stats.negativeBalanceUsers,
                description: t('adminDashboard.smartOverview.cards.negative.subtitle', 'Personen unter Soll'),
            },
        ];
    }, [trackableUsers, userAnalytics, issueSummary, t]);

    const scrollSectionIntoView = useCallback(() => {
        if (sectionRef.current) {
            sectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }, []);

    const setFiltersExclusive = useCallback((filterKey) => {
        if (!filterKey || filterKey === 'all') {
            setIssueTypeFilters({ ...DEFAULT_ISSUE_FILTER_STATE });
            return;
        }

        if (Object.prototype.hasOwnProperty.call(DEFAULT_ISSUE_FILTER_STATE, filterKey)) {
            const nextState = { ...DEFAULT_ISSUE_FILTER_STATE };
            Object.keys(nextState).forEach(key => {
                nextState[key] = key === filterKey;
            });
            setIssueTypeFilters(nextState);
        }
    }, []);

    const toggleDetails = (username) => {
        const newDetailedUser = detailedUser === username ? null : username;
        setDetailedUser(newDetailedUser);
        if (!newDetailedUser) { // If closing details, reset focused problem
            setFocusedProblem({ username: null, dateIso: null, type: null });
        }
    };

    const handleProblemIndicatorClick = (username, problemType, dateIso = null) => {
        let targetDateIso = dateIso;

        // If no specific date is provided, open the first matching day, then cycle through
        // further matches on repeated clicks of the same symbol.
        if (!targetDateIso) {
            const userProcData = processedUserData.find(ud => ud.username === username);
            if (userProcData?.problemIndicators?.problematicDays?.length > 0) {
                const problemDays = userProcData.problemIndicators.problematicDays;
                const matchingProblems = problemDays.filter(p => doesProblemMatchType(p, problemType));

                if (matchingProblems.length > 0) {
                    const isRepeatClickOnSameIcon = focusedProblem.username === username
                        && focusedProblem.type === problemType
                        && focusedProblem.dateIso;

                    if (isRepeatClickOnSameIcon) {
                        const currentIndex = matchingProblems.findIndex(p => p.dateIso === focusedProblem.dateIso);
                        const nextIndex = currentIndex >= 0
                            ? (currentIndex + 1) % matchingProblems.length
                            : 0;
                        targetDateIso = matchingProblems[nextIndex]?.dateIso || matchingProblems[0]?.dateIso;
                    } else {
                        targetDateIso = matchingProblems[0]?.dateIso;
                    }
                } else if (problemType === 'holiday_pending_decision') {
                    // Specifically look for holiday_pending_decision if that was clicked
                    const firstHolidayPending = problemDays.find(p => p.type === 'holiday_pending_decision');
                    if (firstHolidayPending) targetDateIso = firstHolidayPending.dateIso;
                } else if (problemDays.length > 0) {
                    // Fallback to first problem if specific type not found but problems exist
                    targetDateIso = problemDays[0].dateIso;
                }
            }
        }

        if (targetDateIso) {
            const problemDate = parseISO(targetDateIso); // Use date-fns parseISO
            const problemWeekMonday = getMondayOfWeek(problemDate);

            // Check if the week needs to change
            if (problemWeekMonday.getTime() !== selectedMonday.getTime()) {
                if (onFocusProblemWeek) { // Call the prop function to change the week
                    onFocusProblemWeek(problemDate);
                }
            }
            // Set user and problem details
            setDetailedUser(username);
            setFocusedProblem({ username, dateIso: targetDateIso, type: problemType });
        } else {
            // If no specific problem day found, just open details for the user
            setDetailedUser(username);
            setFocusedProblem({ username, dateIso: null, type: problemType });
        }
    };

    useEffect(() => {
        let highlightTimeoutId = null;
        if (focusedProblem.username && focusedProblem.dateIso && detailSectionRef.current) {
            const elementId = `day-card-${focusedProblem.username}-${focusedProblem.dateIso}`;
            const elementToScrollTo = detailSectionRef.current.querySelector(`#${elementId}`);

            if (elementToScrollTo) {
                elementToScrollTo.scrollIntoView({ behavior: 'smooth', block: 'center' }); // 'center' might be better

                let highlightClass = 'highlight-problem-generic'; // Default or general problem
                if (focusedProblem.type === 'auto_completed_uncorrected' || focusedProblem.type === 'auto_completed_incomplete_uncorrected') {
                    highlightClass = 'highlight-autocompleted';
                } else if (focusedProblem.type === 'holiday_pending_decision') {
                    highlightClass = 'highlight-holiday-pending';
                } else if (focusedProblem.type === 'missing') {
                    highlightClass = 'highlight-missing-entry';
                } else if (focusedProblem.type.startsWith('incomplete_')) {
                    highlightClass = 'highlight-incomplete-day';
                }

                elementToScrollTo.classList.add(highlightClass);
                highlightTimeoutId = setTimeout(() => {
                    elementToScrollTo.classList.remove(highlightClass);
                }, 3000); // Highlight for 3 seconds
            }
        }
        return () => clearTimeout(highlightTimeoutId); // Cleanup timeout on unmount or if focusedProblem changes
    }, [focusedProblem, detailedUser, weekDates, sortedUserData]); // Re-run when focused target or rendered week data changes


    const handleHideUser = (usernameToHide) => {
        setHiddenUsers(prev => new Set(prev).add(usernameToHide));
        if(detailedUser === usernameToHide) setDetailedUser(null); // Close details if hidden
    };
    const handleUnhideUser = (usernameToUnhide) => {
        setHiddenUsers(prev => {
            const next = new Set(prev);
            next.delete(usernameToUnhide);
            return next;
        });
    };
    const handleUnhideAllUsers = () => {
        setHiddenUsers(new Set());
        setShowHiddenUsersManager(false);
    };

    // State for sick leave deletion modal
    const [showDeleteSickLeaveModal, setShowDeleteSickLeaveModal] = useState(false);
    const [sickLeaveToDelete, setSickLeaveToDelete] = useState(null);

    const openDeleteSickLeaveConfirmationModal = (sickLeaveEntry) => {
        setSickLeaveToDelete(sickLeaveEntry);
        setShowDeleteSickLeaveModal(true);
    };

    const handleDeleteSickLeave = async () => {
        if (!canManage) return;
        if (!sickLeaveToDelete || !currentUser?.username) {
            notify(t('errors.genericError', 'Ein Fehler ist aufgetreten.'), 'error');
            return;
        }
        try {
            // Assuming adminUsername is required for deletion by the backend
            await api.delete(`/api/sick-leave/${sickLeaveToDelete.id}`, {
                // params: { adminUsername: currentUser.username } // If backend needs it
            });
            notify(t('adminDashboard.sickLeaveDeleteSuccess', 'Krankmeldung erfolgreich gelöscht.'), 'success');
            setShowDeleteSickLeaveModal(false);
            setSickLeaveToDelete(null);
            if (onDataReloadNeeded) onDataReloadNeeded(); // Reload data
            // If detailedUser is affected, re-fetch their holiday options as sick leave impacts expected hours
            if (detailedUser === sickLeaveToDelete.username) {
                fetchHolidayOptionsForUser(detailedUser, selectedMonday);
            }
        } catch (err) {
            console.error("Error deleting sick leave:", err);
            notify(t('errors.deleteError', 'Fehler beim Löschen der Krankmeldung:') + (err.response?.data?.message || err.message), 'error');
        }
    };

    const handleHolidayOptionChange = async (username, dateIso, newOptionValue) => {
        if (!canManage) return;
        try {
            const response = await api.post('/api/admin/user-holiday-options', null, {
                params: { username, date: dateIso, option: newOptionValue }
            });
            notify(t('adminDashboard.holidayOptionUpdateSuccess', 'Feiertagsoption erfolgreich aktualisiert.'), 'success');
            const normalizedDateIso = typeof dateIso === 'string' ? dateIso : formatLocalDateYMD(new Date(dateIso));

            setHolidayOptionsByUser(prev => {
                const previousForUser = prev[username] ? { ...prev[username] } : {};
                const updatedOptionData = response?.data && typeof response.data === 'object'
                    ? {
                        ...response.data,
                        holidayDate: typeof response.data.holidayDate === 'string'
                            ? response.data.holidayDate
                            : normalizedDateIso,
                        holidayHandlingOption: newOptionValue,
                    }
                    : {
                        ...(previousForUser[normalizedDateIso] || {}),
                        holidayDate: normalizedDateIso,
                        holidayHandlingOption: newOptionValue,
                        username,
                    };
                previousForUser[normalizedDateIso] = updatedOptionData;
                return { ...prev, [username]: previousForUser };
            });
            if (detailedUser === username) {
                setCurrentUserHolidayOptions(prev => {
                    const updated = prev.some(opt => opt.holidayDate === normalizedDateIso)
                        ? prev.map(opt => opt.holidayDate === normalizedDateIso
                            ? { ...opt, holidayHandlingOption: newOptionValue }
                            : opt)
                        : [...prev, {
                            holidayDate: normalizedDateIso,
                            holidayHandlingOption: newOptionValue,
                            username,
                            ...(response?.data && typeof response.data === 'object' ? response.data : {}),
                        }];
                    return updated.sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));
                });
            }
            // Re-fetch options for the current detailed user if it matches
            if (detailedUser === username) {
                fetchHolidayOptionsForUser(username, selectedMonday);
            }
            // Reload all data as this might affect balances
            if (onDataReloadNeeded) {
                onDataReloadNeeded();
            }
        } catch (error) {
            console.error("Error updating holiday option:", error);
            notify(t('errors.holidayOptionUpdateError', 'Fehler beim Aktualisieren der Feiertagsoption:') + (error.response?.data?.message || error.message), 'error');
        }
    };

    useImperativeHandle(ref, () => ({
        focusIssueType(filterKey) {
            setSearchTerm('');
            setDetailedUser(null);
            setFocusedProblem({ username: null, dateIso: null, type: null });
            setShowOnlyIssues(true);
            setFiltersExclusive(filterKey);
            scrollSectionIntoView();
        },
        showOnlyIssuesView() {
            setSearchTerm('');
            setDetailedUser(null);
            setFocusedProblem({ username: null, dateIso: null, type: null });
            setShowOnlyIssues(true);
            scrollSectionIntoView();
        },
        resetIssueFilters() {
            setSearchTerm('');
            setDetailedUser(null);
            setFocusedProblem({ username: null, dateIso: null, type: null });
            setShowOnlyIssues(false);
            setIssueTypeFilters({ ...DEFAULT_ISSUE_FILTER_STATE });
            scrollSectionIntoView();
        },
        focusUser(username) {
            if (!username) return;
            setHiddenUsers(prev => {
                if (!prev.has(username)) return prev;
                const next = new Set(prev);
                next.delete(username);
                return next;
            });
            setShowOnlyIssues(false);
            setSearchTerm(username);
            setDetailedUser(username);
            setFocusedProblem({ username, dateIso: null, type: 'direct_focus' });
            scrollSectionIntoView();
        },
        focusUserDate(username, dateIso = null, focusType = 'request_focus') {
            if (!username) return;
            setHiddenUsers(prev => {
                if (!prev.has(username)) return prev;
                const next = new Set(prev);
                next.delete(username);
                return next;
            });
            setActiveTab('week');
            setShowOnlyIssues(false);
            setSearchTerm(username);
            setDetailedUser(username);
            setFocusedProblem({ username, dateIso, type: focusType || 'request_focus' });
            scrollSectionIntoView();
        },
        focusNegativeBalances() {
            setSearchTerm('');
            setDetailedUser(null);
            setFocusedProblem({ username: null, dateIso: null, type: null });
            setShowOnlyIssues(false);
            setSortConfig({ key: 'cumulativeBalanceMinutes', direction: 'ascending' });
            scrollSectionIntoView();
        },
        focusPositiveBalances() {
            setSearchTerm('');
            setDetailedUser(null);
            setFocusedProblem({ username: null, dateIso: null, type: null });
            setShowOnlyIssues(false);
            setSortConfig({ key: 'cumulativeBalanceMinutes', direction: 'descending' });
            scrollSectionIntoView();
        },
        printOverview() {
            handlePrintOverview();
        },
    }), [handlePrintOverview, scrollSectionIntoView, setFiltersExclusive]);

    const commitWeekJumpInput = useCallback((rawValue) => {
        if (!rawValue) {
            setWeekJumpInputValue(formatLocalDateYMD(selectedMonday));
            return;
        }

        const parsedDate = parseISO(rawValue);
        if (isValid(parsedDate)) {
            handleWeekJump({ target: { value: rawValue } });
            return;
        }

        setWeekJumpInputValue(formatLocalDateYMD(selectedMonday));
    }, [handleWeekJump, selectedMonday]);

    const weekNavigationControls = activeTab === 'week' ? (
        <div className="week-navigation table-week-navigation">
            <button onClick={handlePrevWeek} aria-label={t('adminDashboard.prevWeek', 'Vorige Woche')}>←</button>
            <input
                type="date"
                value={weekJumpInputValue}
                onChange={(e) => setWeekJumpInputValue(e.target.value)}
                onBlur={(e) => commitWeekJumpInput(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        commitWeekJumpInput(e.currentTarget.value);
                        e.currentTarget.blur();
                    }
                }}
                aria-label={t('adminDashboard.jumpToDate', 'Datum auswählen')}
            />
            <button onClick={handleNextWeek} aria-label={t('adminDashboard.nextWeek', 'Nächste Woche')}>→</button>
            <button onClick={handleCurrentWeek} aria-label={t('adminDashboard.currentWeek', 'Aktuelle Woche')}>
                {t('currentWeek', 'Aktuelle Woche')}
            </button>
        </div>
    ) : null;


    return (
        <> {/* Added scoped-dashboard here */}
            <section ref={sectionRef} className="week-section content-section">
                <div className="section-header-controls">
                    <div className="section-header-top-row">
                        <button
                            type="button"
                            className="print-times-button"
                            onClick={handlePrintOverview}
                            disabled={isPrintOverviewDisabled}
                        >
                            <span aria-hidden="true">🖨️</span>
                            {t('adminDashboard.printButton', 'Zeiten drucken')}
                        </button>
                    </div>
                    <h3>
                        {activeTab === 'week'
                            ? t("adminDashboard.timeTrackingCurrentWeek", "Zeiterfassung Aktuelle Woche")
                            : t("adminDashboard.timeTrackingRangeTitle", "Zeiterfassung Zeitraum")}
                    </h3>
                    {activeTab === 'month' && (
                        <div className="month-range-controls">
                            <label className="month-range-field month-range-mode">
                                <span>{t('adminDashboard.monthView.modeLabel', 'Zeitraum-Modus')}</span>
                                <select
                                    value={monthRangeMode}
                                    onChange={(e) => handleMonthRangeModeSelect(e.target.value)}
                                    aria-label={t('adminDashboard.monthView.modeLabel', 'Zeitraum-Modus')}
                                >
                                    <option value="calendar">{t('adminDashboard.monthView.modeCalendar', 'Kalendermonat')}</option>
                                    <option value="customCycle">{t('adminDashboard.monthView.modeCustomCycle', 'Benutzerdefinierte Monatsgrenzen')}</option>
                                    <option value="manual">{t('adminDashboard.monthView.modeManual', 'Manuell wählen')}</option>
                                </select>
                            </label>
                            {monthRangeIsCustomCycle && (
                                <label className="month-range-field month-range-custom-day">
                                    <span>{t('adminDashboard.monthView.customStartLabel', 'Starttag im Monat')}</span>
                                    <input
                                        type="number"
                                        min="1"
                                        max="31"
                                        value={customMonthStartDay}
                                        onChange={(e) => handleCustomMonthStartDayChange(e.target.value)}
                                        aria-label={t('adminDashboard.monthView.customStartLabel', 'Starttag im Monat')}
                                    />
                                </label>
                            )}
                            <label className="month-range-field">
                                <span>{t('adminDashboard.monthView.startLabel', 'Startdatum')}</span>
                                <input
                                    type="date"
                                    value={monthRangeStart}
                                    onChange={(e) => handleMonthRangeStartChange(e.target.value)}
                                    aria-label={t('adminDashboard.monthView.startLabel', 'Startdatum')}
                                    disabled={!monthRangeIsManual}
                                />
                            </label>
                            <label className="month-range-field">
                                <span>{t('adminDashboard.monthView.endLabel', 'Enddatum')}</span>
                                <input
                                    type="date"
                                    value={monthRangeEnd}
                                    onChange={(e) => handleMonthRangeEndChange(e.target.value)}
                                    aria-label={t('adminDashboard.monthView.endLabel', 'Enddatum')}
                                    disabled={!monthRangeIsManual}
                                />
                            </label>
                            <button
                                type="button"
                                className="month-range-reset"
                                onClick={resetMonthRangeToDefault}
                                disabled={!hasCustomMonthSettings}
                            >
                                {t('adminDashboard.monthView.resetRange', 'Monatsgrenzen zurücksetzen')}
                            </button>
                        </div>
                    )}
                </div>


                {trackableUsers.length === 0 && allUsersOptedOut && (
                    <div className="mt-3 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-700">
                        {t(
                            'adminDashboard.weekView.allOptedOutWarning',
                            'Alle bekannten Benutzer sind derzeit von den Zeitübersichten ausgeschlossen. Passe die Einstellung „In Zeiterfassung anzeigen“ in der Benutzerverwaltung an, um diese Ansicht wieder zu füllen.'
                        )}
                    </div>
                )}

                <div className="timeframe-tab-bar">
                    <button
                        type="button"
                        className={`timeframe-tab ${activeTab === 'week' ? 'active' : ''}`}
                        onClick={() => setActiveTab('week')}
                    >
                        {t('adminDashboard.weekTabLabel', 'Wochenansicht')}
                    </button>
                    <button
                        type="button"
                        className={`timeframe-tab ${activeTab === 'month' ? 'active' : ''}`}
                        onClick={() => setActiveTab('month')}
                    >
                        {t('adminDashboard.monthTabLabel', 'Monatsansicht')}
                    </button>
                </div>

                {activeTab === 'week' && showSmartOverview && (
                <div className="smart-week-overview" role="region" aria-label={t('adminDashboard.smartOverview.title', 'Wochenüberblick')}>
                    <div className="smart-overview-header">
                        <div>
                            <h4>{t('adminDashboard.smartOverview.title', 'Wochenüberblick')}</h4>
                            <p>{t('adminDashboard.smartOverview.subtitle', 'Direkter Blick auf wichtige Kennzahlen und offene Themen.')}</p>
                        </div>
                        <button
                            type="button"
                            className="smart-overview-issues-toggle"
                            onClick={() => {
                                scrollSectionIntoView();
                                setShowOnlyIssues(true);
                                setFiltersExclusive('all');
                            }}
                            disabled={issueSummary.totalWithIssue === 0}
                        >
                            {t('adminDashboard.smartOverview.showIssuesButton', 'Problemfälle anzeigen')}
                            {issueSummary.totalWithIssue > 0 && ` (${issueSummary.totalWithIssue})`}
                        </button>
                    </div>
                    <div className="smart-overview-layout">
                        <div className="smart-cards-grid">
                            {smartOverviewCards.map(card => (
                                <div key={card.key} className={`smart-overview-card ${card.accent}`}>
                                    <span className="card-title">{card.title}</span>
                                    <span className="card-value">{card.value}</span>
                                    <span className="card-description">{card.description}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
                )}

                {activeTab === 'month' && (
                    <div className="month-range-summary">
                        <p>
                            <strong>{t('adminDashboard.monthView.currentRangeTitle', 'Aktueller Zeitraum')}:</strong>{' '}
                            {monthRangeIsValid
                                ? monthRangeLabel
                                : t('adminDashboard.monthView.noRangeSelected', 'Bitte gültigen Zeitraum auswählen.')}
                        </p>
                        <p className="month-range-hint">
                            {monthRangeIsCustomCycle
                                ? t(
                                    'adminDashboard.monthView.customCycleHint',
                                    'Automatischer Zeitraum: ab dem {day}. eines Monats bis zum Vortag des Folgemonats.',
                                    { day: customMonthStartDay }
                                )
                                : monthRangeIsManual
                                    ? t(
                                        'adminDashboard.monthView.manualHint',
                                        'Manueller Zeitraum – Start und Ende bleiben unverändert, bis erneut angepasst.'
                                    )
                                    : t(
                                        'adminDashboard.monthView.adjustHint',
                                        'Standard: 1. bis letzter Tag des Monats. Wähle „Benutzerdefinierte Monatsgrenzen“ oder „Manuell“, um z. B. vom 26. bis 26. auszuwerten.'
                                    )}
                        </p>
                    </div>
                )}

                <div className="user-search-controls">
                    <div className="user-search-row">
                        <input
                            type="text"
                            placeholder={t("adminDashboard.searchUser", "Benutzer suchen...")}
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="user-search-input"
                        />
                        {trackableUsers.length > 0 && ( // Only show if there are users to manage
                            <button
                                type="button"
                                onClick={() => setShowHiddenUsersManager(!showHiddenUsersManager)}
                                className="manage-hidden-users-button text-sm"
                                title={t('adminDashboard.manageHiddenUsersTooltip', 'Ausgeblendete Benutzer verwalten')}
                            >
                                {showHiddenUsersManager
                                    ? t('adminDashboard.hideHiddenUsersList', 'Liste verbergen')
                                    : t('adminDashboard.showHiddenUsersList', 'Ausgeblendete zeigen')}
                                ({hiddenUsers.size})

                            </button>
                        )}
                        <button
                            type="button"
                            className={`issue-filter-toggle ${showOnlyIssues ? 'active' : ''}`}
                            onClick={() => setShowOnlyIssues(prev => !prev)}
                            aria-pressed={showOnlyIssues}
                        >
                            {showOnlyIssues
                                ? t('adminDashboard.issueFilters.showAll', 'Alle anzeigen')
                                : t('adminDashboard.issueFilters.onlyIssues', 'Nur Problemfälle')}
                            {issueSummary.totalWithIssue > 0 && ` (${issueSummary.totalWithIssue})`}
                        </button>
                        {isWorkspace && activeTab === 'week' && trackableUsers.length > 0 && (
                            <button
                                type="button"
                                className="aw-button week-order-toggle"
                                aria-pressed={isWeekOrderFixed}
                                title={t('adminWorkspace.fixWeekOrderHint', 'Behält die aktuelle Benutzerreihenfolge beim Wochenwechsel bei.')}
                                onClick={toggleFixedWeekOrder}
                            >
                                {isWeekOrderFixed && <AdminWorkspaceIcon name="check" />}
                                {t('adminWorkspace.fixWeekOrder', 'Reihenfolge fixieren')}
                            </button>
                        )}
                    </div>
                    {showOnlyIssues && (
                        <div
                            className="issue-type-filter-group"
                            role="group"
                            aria-label={t('adminDashboard.issueFilters.groupLabel', 'Problemtypen filtern')}
                        >
                            {issueFilterButtons.map(filter => (
                                <button
                                    type="button"
                                    key={filter.key}
                                    className={`issue-type-pill ${issueTypeFilters[filter.key] ? 'active' : ''}`}
                                    onClick={() => toggleIssueTypeFilter(filter.key)}
                                    aria-pressed={issueTypeFilters[filter.key]}
                                >
                                    <span className="pill-icon" aria-hidden="true">{filter.icon}</span>
                                    <span className="pill-label">{filter.label}</span>
                                    <span className="pill-count">{filter.count}</span>
                                </button>
                            ))}
                            <button
                                type="button"
                                className="issue-type-pill reset-pill"
                                onClick={resetIssueTypeFilters}
                                disabled={activeIssueFilterCount === Object.keys(DEFAULT_ISSUE_FILTER_STATE).length}
                            >
                                {t('adminDashboard.issueFilters.reset', 'Alle Typen')}
                            </button>
                        </div>
                    )}
                </div>

                {showHiddenUsersManager && (
                    <div className="hidden-users-manager card-style p-3 my-2 bg-gray-50 rounded shadow">
                        <h4 className="text-sm font-semibold mb-1">{t('adminDashboard.hiddenUsersTitle', 'Ausgeblendete Benutzer')}</h4>
                        {hiddenUsers.size === 0 ? (
                            <p className="text-xs italic">{t('adminDashboard.noHiddenUsers', 'Aktuell sind keine Benutzer ausgeblendet.')}</p>
                        ) : (
                            <>
                                <ul className="hidden-users-list list-disc list-inside ml-1 text-xs">
                                    {Array.from(hiddenUsers).sort().map(username => (
                                        <li key={username} className="flex justify-between items-center py-0.5">
                                            <span>{getUserDisplayName(username, users, username)}</span>
                                            <button onClick={() => handleUnhideUser(username)} className="action-button unhide-button text-xs p-0.5 bg-blue-100 hover:bg-blue-200 rounded">
                                                {t('adminDashboard.unhideUser', 'Einblenden')}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                                <button onClick={handleUnhideAllUsers} className="action-button unhide-all-button mt-2 text-xs p-1 bg-gray-200 hover:bg-gray-300 rounded">
                                    {t('adminDashboard.unhideAllUsers', 'Alle einblenden')}
                                </button>
                            </>
                        )}
                    </div>
                )}

                {weekNavigationControls}

                {(activeTab === 'week' ? backendWeekStatus : backendMonthStatus) === CALCULATION_STATUS.ERROR && (
                    <CalculationStatusNotice status={CALCULATION_STATUS.ERROR} />
                )}
                {activeTab === 'week' && (selectedWeekIsCurrent || selectedWeekIsFuture) && (
                    <p className="week-evaluation-hint" role="status">
                        {selectedWeekIsFuture
                            ? t('adminDashboard.weekView.futureHint', 'Diese Woche liegt in der Zukunft und hat deshalb noch keinen Saldo.')
                            : t('adminDashboard.weekView.currentHint', 'Laufende Woche: Ist, Soll und Saldo werden nur bis heute berechnet.')}
                    </p>
                )}

                {activeTab === 'month' && !monthRangeIsValid ? (
                    <p className="no-data-message italic text-gray-600 p-4 text-center">
                        {t('adminDashboard.monthView.invalidRange', 'Bitte wählen Sie einen gültigen Zeitraum.')}
                    </p>
                ) : (activeSortedData.length === 0 && !showHiddenUsersManager ? (
                    <p className="no-data-message italic text-gray-600 p-4 text-center">
                        {activeTab === 'week'
                            ? (hiddenUsers.size > 0 && searchTerm.trim() === ""
                                ? t("adminDashboard.allVisibleUsersHiddenOrNoData", "Alle sichtbaren Benutzer sind ausgeblendet oder es sind keine Daten für die aktuelle Woche vorhanden.")
                                : (searchTerm.trim() === "" ? t("adminDashboard.noUserDataForWeek", "Keine Benutzerdaten für diese Woche.") : t("adminDashboard.noMatch", "Keine Benutzer entsprechen der Suche.")))
                            : (searchTerm.trim() === "" ? t('adminDashboard.monthView.noUserData', 'Keine Benutzerdaten für diesen Zeitraum.') : t('adminDashboard.noMatch', 'Keine Benutzer entsprechen der Suche.'))}
                    </p>
                ) : (
                    activeTab === 'week' ? (
                        <div className="table-responsive-wrapper">
                            <table className="admin-week-table">
                                <thead>
                                <tr>
                                    <th onClick={() => requestSort('username')} className="sortable-header th-user">
                                        {t('user', 'Benutzer')} {getSortIndicator('username')}
                                    </th>
                                    <th onClick={() => requestSort('weeklyActualMinutes')} className="sortable-header th-numeric">
                                        {weekActualLabel} {getSortIndicator('weeklyActualMinutes')}
                                    </th>
                                    <th onClick={() => requestSort('weeklyExpectedMinutes')} className="sortable-header th-numeric">
                                        {weekExpectedLabel} {getSortIndicator('weeklyExpectedMinutes')}
                                    </th>
                                    <th onClick={() => requestSort('currentWeekOvertimeMinutes')} className="sortable-header th-numeric">
                                        {weekBalanceLabel} {getSortIndicator('currentWeekOvertimeMinutes')}
                                    </th>
                                    <th onClick={() => requestSort('cumulativeBalanceMinutes')} className="sortable-header th-numeric">
                                        {t('balanceTotal', 'Gesamtüberstunden')} {getSortIndicator('cumulativeBalanceMinutes')}
                                    </th>
                                    <th onClick={() => requestSort('problemIndicators')} className="sortable-header th-center">
                                        {t('issues', 'Probleme')} {getSortIndicator('problemIndicators')}
                                    </th>
                                    <th className="th-actions">{t('actions', 'Aktionen')}</th>
                                </tr>
                                </thead>
                                <tbody>
                                {sortedUserData.map((userData) => (
                                    <React.Fragment key={userData.username}>
                                        <tr className={`user-row ${detailedUser === userData.username ? "user-row-detailed" : ""} ${hiddenUsers.has(userData.username) ? "user-row-hidden" : ""}`}>
                                            <td data-label={t('user', 'Benutzer')} className="td-user" style={{ borderLeft: `4px solid ${userData.userColor}` }}>{userData.displayName || userData.username}</td>
                                            <td data-label={weekActualLabel} className="td-numeric">{formatWeeklyMinutes(userData.weeklyActualMinutes)}</td>
                                            <td data-label={weekExpectedLabel} className="td-numeric">{formatWeeklyMinutes(userData.weeklyExpectedMinutes)}</td>
                                            <td data-label={weekBalanceLabel} className={`td-numeric ${Number.isFinite(userData.currentWeekOvertimeMinutes) && userData.currentWeekOvertimeMinutes < 0 ? 'negative-balance' : 'positive-balance'}`}>{formatWeeklyMinutes(userData.currentWeekOvertimeMinutes)}</td>
                                            <td data-label={t('balanceTotal', 'Gesamtüberstunden')} className={`td-numeric ${userData.cumulativeBalanceMinutes < 0 ? 'negative-balance' : 'positive-balance'}`}>{minutesToHHMM(userData.cumulativeBalanceMinutes)}</td>
                                            <td data-label={t('issues', 'Probleme')} className="problem-indicators-cell td-center">
                                                {renderProblemIndicatorsCell(userData)}
                                            </td>
                                            <td data-label={t('actions', 'Aktionen')} className="actions-cell">
                                                <button onClick={() => toggleDetails(userData.username)} className="action-button details-toggle-button" title={detailedUser === userData.username ? t('hideDetails', 'Details Ausblenden') : t('showDetails', 'Details Anzeigen')} aria-expanded={detailedUser === userData.username}>
                                                    {detailedUser === userData.username ? '📂' : '📄'}
                                                </button>
                                                <button onClick={() => onOpenUserOverview?.(userData.username)} className="action-button overview-user-button" title={t('adminDashboard.openOverview', 'Mitarbeiter-Übersicht öffnen')}>
                                                    {t('overview', 'Übersicht')}
                                                </button>
                                                <button onClick={() => openPrintUserModal(userData.username)} className="action-button print-user-button" title={t('printButtonUser', 'Zeiten dieses Benutzers drucken')}>
                                                    🖨️
                                                </button>
                                                <button onClick={() => handleHideUser(userData.username)} className="action-button hide-user-row-button" title={t('hideUserInTable', 'Diesen Benutzer in der Tabelle ausblenden')}>
                                                    🙈
                                                </button>
                                            </td>
                                        </tr>
                                        {detailedUser === userData.username && (
                                            <tr className="user-detail-row">
                                                <td colSpan="7" ref={detailSectionRef}>
                                                    <div className="admin-week-display-detail p-2 bg-slate-50 rounded-b-md shadow-inner">
                                                        <div className="user-weekly-balance-detail text-xs mb-2 font-medium">
                                                            <span>{t('balanceTotal', 'Gesamtüberstunden')}: {minutesToHHMM(userData.cumulativeBalanceMinutes)}</span>
                                                            <span className="mx-2">|</span>
                                                            <span>{weekBalanceLabel}: {formatWeeklyMinutes(userData.currentWeekOvertimeMinutes)}</span>
                                                        </div>
                                                        {shouldShowWeeklyDeltaIssues && Math.abs(userData.currentWeekOvertimeMinutes || 0) >= UNUSUAL_WEEKLY_DELTA_THRESHOLD_MINUTES && (
                                                            <label className="text-xs flex items-center gap-2 mb-2">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={!!weeklyDeltaAcknowledged?.[userData.username]?.[formatLocalDateYMD(selectedMonday)]}
                                                                    onChange={(event) => handleWeeklyDeltaAcknowledgementChange(userData.username, formatLocalDateYMD(selectedMonday), event.target.checked)}
                                                                />
                                                                <span>{t('adminDashboard.weeklyDeltaAcknowledgeLabel', 'Unübliche Plus/Minusstunden für diese Woche sind geprüft und in Ordnung.')}</span>
                                                            </label>
                                                        )}
                                                        <div className="admin-days-grid">
                                                            {weekDates.map((d) => {
                                                                const isoDate = formatLocalDateYMD(d);
                                                                const dailySummary = userData.userDayMap[isoDate];
                                                                const userCantonKeyForDay = userData.userConfig.companyCantonAbbreviation || 'GENERAL';
                                                                const holidaysDataForDay = allHolidays[userCantonKeyForDay]?.data || allHolidays['GENERAL']?.data || {};
                                                                const holidayNameOnThisDay = holidaysDataForDay[isoDate];
                                                                const holidayOptionForThisDay = userData.holidayOptions?.find(option => option.holidayDate === isoDate);
                                                                const actualMinsToday = dailySummary?.workedMinutes || 0;
                                                                const expectedMinsToday = Number.isFinite(dailySummary?.expectedMinutes) ? dailySummary.expectedMinutes : null;
                                                                const workdaySwapForDay = workdaySwaps.find(swap =>
                                                                    swap.originalWorkDate === isoDate || swap.replacementWorkDate === isoDate
                                                                );
                                                                const isWorkdaySwapOrigin = workdaySwapForDay?.originalWorkDate === isoDate;
                                                                const isFutureDate = isoDate > todayIsoForAccounting;
                                                                const hasTrackedEntries = !!(dailySummary?.entries && dailySummary.entries.length > 0);
                                                                const diffMinsToday = isFutureDate && !hasTrackedEntries && actualMinsToday === 0
                                                                    ? 0
                                                                    : (Number.isFinite(dailySummary?.differenceMinutes) ? dailySummary.differenceMinutes : null);

                                                                const isFocused = focusedProblem.username === userData.username && focusedProblem.dateIso === isoDate;
                                                                let cardClass = `admin-day-card ${isFocused ? (focusedProblem.type.includes('auto_completed') ? 'highlight-autocompleted' : (focusedProblem.type === 'holiday_pending_decision' ? 'highlight-holiday-pending' : 'focused-problem')) : ''}`;
                                                                if (dailySummary?.needsCorrection && !isFocused) cardClass += ' auto-completed-day-card';

                                                                const vacationRecordOnThisDay = userData.userApprovedVacations.find(vac => isoDate >= vac.startDate && isoDate <= vac.endDate);
                                                                const vacationOnThisDay = hasTrackedEntries ? null : vacationRecordOnThisDay;
                                                                const sickOnThisDay = userData.userCurrentSickLeaves.find(sick => isoDate >= sick.startDate && isoDate <= sick.endDate);
                                                                const absenceWithTrackedEntries = !!(hasTrackedEntries && (vacationRecordOnThisDay || sickOnThisDay));
                                                                const showTrackedTimesForAbsenceDay = flippedAbsenceDayCards.has(getAbsenceDayFlipKey(userData.username, isoDate));
                                                                const trackedTimesContent = hasTrackedEntries ? (
                                                                    <>
                                                                        <div className="admin-day-card-header justify-between items-start mb-1">
                                                                            <div className="text-xs">
                                                                                {!userData.userConfig.isHourly && <span className="expected-hours">({t('expectedTimeShort', 'Soll')}: {formatCalculatedMinutes(expectedMinsToday, backendWeekStatus, minutesToHHMM)})</span>}
                                                                                {!userData.userConfig.isHourly && <span className={`daily-diff ml-1 ${Number.isFinite(diffMinsToday) && diffMinsToday < 0 ? 'text-red-600' : 'text-green-600'}`}>({t('diffTimeShort', 'Diff')}: {formatCalculatedMinutes(diffMinsToday, backendWeekStatus, minutesToHHMM)})</span>}
                                                                                {dailySummary.needsCorrection && <span className="auto-completed-tag ml-1 text-red-600 font-bold" title={t('adminDashboard.needsCorrectionTooltip', 'Automatisch beendet und unkorrigiert')}>KORR?</span>}
                                                                            </div>
                                                                            <button disabled={!canManage} className="edit-day-button text-xs py-0.5 px-1 bg-gray-200 hover:bg-gray-300 rounded" onClick={() => openEditModal(userData.username, d, dailySummary)}>
                                                                                {t("adminDashboard.editButton", "Bearb.")}
                                                                            </button>
                                                                        </div>
                                                                        <ul className="time-entry-list-condensed text-xs">
                                                                            {sortEntries(dailySummary.entries).map(entry => {
                                                                                let typeLabel = entry.punchType;
                                                                                try {
                                                                                    typeLabel = t(`punchTypes.${entry.punchType}`, entry.punchType);
                                                                                } catch (e) { /* Fallback */ }

                                                                                const sourceIndicator = formatEntrySourceIndicator(entry, t);

                                                                                return (
                                                                                    <li key={entry.id || entry.key} className="py-0.5">
                                                                                        {`${typeLabel}: ${formatTime(entry.entryTimestamp)}${sourceIndicator}`}
                                                                                    </li>
                                                                                );
                                                                            })}
                                                                        </ul>
                                                                        <p className="text-xs mt-1">
                                                                            <strong>{t('actualTime', 'Ist')}:</strong> {minutesToHHMM(actualMinsToday)} | <strong>{t('breakTime', 'Pause')}:</strong> {minutesToHHMM(dailySummary.breakMinutes)}
                                                                        </p>
                                                                        {dailySummary.dailyNote && <p className="text-xs mt-1 italic">📝 {dailySummary.dailyNote}</p>}
                                                                    </>
                                                                ) : null;

                                                                let dayCardContent;
                                                                if (holidayNameOnThisDay) {
                                                                    cardClass += ' admin-day-card-holiday';
                                                                    const currentHolidayHandling = holidayOptionForThisDay?.holidayHandlingOption || 'PENDING_DECISION';
                                                                    dayCardContent = (
                                                                        <>
                                                                            <p className="holiday-indicator text-xs">🎉 {t('holiday', 'Feiertag')}: {holidayNameOnThisDay}</p>
                                                                            {userData.userConfig.isPercentage && (
                                                                                <div className="holiday-handling-select mt-1">
                                                                                    <label htmlFor={`holiday-opt-${isoDate}-${userData.username}`} className="text-xs block mb-0.5">{t('adminDashboard.holidayOptionLabel', 'Option:')}</label>
                                                                                    <select
                                                                                        id={`holiday-opt-${isoDate}-${userData.username}`}
                                                                                        disabled={!canManage}
                                                                                        value={currentHolidayHandling}
                                                                                        onChange={(e) => handleHolidayOptionChange(userData.username, isoDate, e.target.value)}
                                                                                        className={`text-xs p-1 border rounded ${isFocused && focusedProblem.type === 'holiday_pending_decision' ? 'highlight-select' : ''}`}
                                                                                    >
                                                                                        <option value="PENDING_DECISION">{t('adminDashboard.holidayOption.pending', 'Ausstehend')}</option>
                                                                                        <option value="DEDUCT_FROM_WEEKLY_TARGET">{t('adminDashboard.holidayOption.deduct', 'Soll reduzieren')}</option>
                                                                                        <option value="DO_NOT_DEDUCT_FROM_WEEKLY_TARGET">{t('adminDashboard.holidayOption.doNotDeduct', 'Soll nicht reduzieren')}</option>
                                                                                    </select>
                                                                                </div>
                                                                            )}
                                                                        </>
                                                                    );
                                                                } else if (absenceWithTrackedEntries) {
                                                                    cardClass += ' admin-day-card-absence-conflict';
                                                                    if (vacationRecordOnThisDay) cardClass += ' admin-day-card-vacation';
                                                                    if (sickOnThisDay) cardClass += ' admin-day-card-sick';

                                                                    dayCardContent = showTrackedTimesForAbsenceDay ? (
                                                                        <>
                                                                            <div className="day-card-flip-toolbar">
                                                                                <span className="day-card-flip-label text-xs">{t('adminDashboard.trackedTimesLabel', 'Stempelzeiten')}</span>
                                                                                <button type="button" className="edit-day-button flip-day-button secondary" onClick={() => toggleAbsenceDayCard(userData.username, isoDate)}>
                                                                                    {t('adminDashboard.showAbsenceButton', 'Abwesenheit anzeigen')}
                                                                                </button>
                                                                            </div>
                                                                            {trackedTimesContent}
                                                                        </>
                                                                    ) : (
                                                                        <div className="absence-conflict-summary">
                                                                            {vacationRecordOnThisDay && (
                                                                                <p className="vacation-indicator text-xs">🏖️ {t('adminDashboard.onVacation', 'Im Urlaub')}{vacationRecordOnThisDay.halfDay ? ` (${t('adminDashboard.halfDayShort', '½ Tag')})` : ''}{vacationRecordOnThisDay.usesOvertime ? ` (${t('adminDashboard.overtimeVacationShort', 'ÜS')})` : ''}</p>
                                                                            )}
                                                                            {sickOnThisDay && (
                                                                                <p className="sick-indicator text-xs">🤒 {t('adminDashboard.onSickLeave', 'Krank gemeldet')}{sickOnThisDay.halfDay ? ` (${t('adminDashboard.halfDayShort', '½ Tag')})` : ''}</p>
                                                                            )}
                                                                            <p className="absence-conflict-note text-xs">{t('adminDashboard.absenceWithEntriesNote', 'Stempelzeiten vorhanden - bitte prüfen.')}</p>
                                                                            <button type="button" className="edit-day-button flip-day-button" onClick={() => toggleAbsenceDayCard(userData.username, isoDate)}>
                                                                                {t('adminDashboard.showTrackedTimesButton', 'Zeiten anzeigen')}
                                                                            </button>
                                                                        </div>
                                                                    );
                                                                } else if (vacationOnThisDay) {
                                                                    cardClass += ' admin-day-card-vacation';
                                                                    dayCardContent = (
                                                                        <>
                                                                            <p className="vacation-indicator text-xs">🏖️ {t('adminDashboard.onVacation', 'Im Urlaub')}{vacationOnThisDay.halfDay ? ` (${t('adminDashboard.halfDayShort', '½ Tag')})` : ''}{vacationOnThisDay.usesOvertime ? ` (${t('adminDashboard.overtimeVacationShort', 'ÜS')})` : ''}</p>
                                                                            {vacationOnThisDay.halfDay && !userData.userConfig.isHourly && (
                                                                                <p className="text-xs">{t('adminDashboard.halfDayNote', 'Halbtägiger Urlaub – Restzeiten prüfen.')}</p>
                                                                            )}
                                                                        </>
                                                                    );
                                                                } else if (sickOnThisDay) {
                                                                    cardClass += ' admin-day-card-sick';
                                                                    dayCardContent = (
                                                                        <>
                                                                            <p className="sick-indicator text-xs">🤒 {t('adminDashboard.onSickLeave', 'Krank gemeldet')}{sickOnThisDay.halfDay ? ` (${t('adminDashboard.halfDayShort', '½ Tag')})` : ''}</p>
                                                                            {dailySummary && dailySummary.entries && dailySummary.entries.length > 0 && (
                                                                                <p className="text-xs">{t('adminDashboard.sickWithEntries', 'Zeiten vorhanden – bitte prüfen.')}</p>
                                                                            )}
                                                                        </>
                                                                    );
                                                                } else if (!dailySummary || !dailySummary.entries || dailySummary.entries.length === 0) {
                                                                    let showNewEntryButton = expectedMinsToday > 0
                                                                        || (userData.userConfig.isPercentage && (d.getDay() >= 1 && d.getDay() <= (userData.userConfig.expectedWorkDays || 5)))
                                                                        || (userData.userConfig.isHourly && (d.getDay() >= 1 && d.getDay() <= 5));
                                                                    const effectiveDate = userData.userConfig.scheduleEffectiveDate ? parseISO(userData.userConfig.scheduleEffectiveDate) : null;
                                                                    if (effectiveDate && d < effectiveDate) {
                                                                        showNewEntryButton = false;
                                                                    }
                                                                    const showWorkdaySwapButton = !workdaySwapForDay
                                                                        && expectedMinsToday > 0
                                                                        && !userData.userConfig.isHourly
                                                                        && !userData.userConfig.isPercentage;
                                                                    dayCardContent = (
                                                                        <>
                                                                            <p className="no-entries text-xs italic">{t('adminDashboard.noEntries')}</p>
                                                                            {(showNewEntryButton || showWorkdaySwapButton) && (
                                                                                <div className="aw-day-actions">
                                                                                    {showNewEntryButton && (
                                                                                        <button
                                                                                            type="button"
                                                                                            className={isWorkspace ? 'aw-button aw-day-action-entry' : 'edit-day-button new-entry text-xs py-0.5 px-1 mt-1 bg-blue-500 hover:bg-blue-600 text-white rounded'}
                                                                                            disabled={!canManage}
                                                                                            onClick={() => openNewEntryModal(userData.username, d)}
                                                                                        >
                                                                                            {isWorkspace && <AdminWorkspaceIcon name="plus" />}
                                                                                            <span>{t('adminDashboard.newEntryButton', 'Neuer Eintrag')}</span>
                                                                                        </button>
                                                                                    )}
                                                                                    {showWorkdaySwapButton && (
                                                                                        <button
                                                                                            type="button"
                                                                                            className={isWorkspace ? 'aw-button aw-day-action-swap' : 'edit-day-button workday-swap-button text-xs py-0.5 px-1 mt-1'}
                                                                                            disabled={!canManage}
                                                                                            onClick={() => openWorkdaySwapModal(userData, isoDate)}
                                                                                        >
                                                                                            {isWorkspace && <AdminWorkspaceIcon name="swap" />}
                                                                                            <span>{t('adminDashboard.workdaySwap.action', 'Arbeitstag tauschen')}</span>
                                                                                        </button>
                                                                                    )}
                                                                                </div>
                                                                            )}
                                                                        </>
                                                                    );
                                                                } else {
                                                                    dayCardContent = trackedTimesContent;
                                                                }

                                                                return (
                                                                    <div id={`day-card-${userData.username}-${isoDate}`} key={isoDate} className={`${cardClass} p-2 border rounded shadow-sm bg-white`}>
                                                                        <div className="admin-day-card-header-date font-semibold text-sm mb-1 text-gray-700">
                                                                            {d.toLocaleDateString("de-DE", { weekday: "short" }).toUpperCase()}, {formatDate(d)}
                                                                            {userData.userConfig.isPercentage && holidayNameOnThisDay && holidayOptionForThisDay?.holidayHandlingOption === 'PENDING_DECISION' && (
                                                                                <span className="holiday-pending-icon-small ml-1 text-orange-500 animate-pulse" title={t('adminDashboard.holidayOptionPendingTooltip', 'Feiertagsoption ausstehend')}>❓</span>
                                                                            )}
                                                                        </div>
                                                                        <div className="admin-day-content">
                                                                            {workdaySwapForDay && (
                                                                                <div className="workday-swap-indicator text-xs">
                                                                                    <strong>{isWorkdaySwapOrigin
                                                                                        ? t('adminDashboard.workdaySwap.freeInstead', 'Getauscht: heute frei')
                                                                                        : t('adminDashboard.workdaySwap.workingInstead', 'Getauschter Arbeitstag')}</strong>
                                                                                    <span>
                                                                                        {t('adminDashboard.workdaySwap.pairedWith', 'mit {{date}}', {
                                                                                            date: formatDate(parseISO(isWorkdaySwapOrigin
                                                                                                ? workdaySwapForDay.replacementWorkDate
                                                                                                : workdaySwapForDay.originalWorkDate)),
                                                                                        })}
                                                                                    </span>
                                                                                    {workdaySwapForDay.note && <span>{workdaySwapForDay.note}</span>}
                                                                                    {isWorkdaySwapOrigin && (
                                                                                        <button type="button" disabled={!canManage} onClick={() => handleDeleteWorkdaySwap(workdaySwapForDay)}>
                                                                                            {t('adminDashboard.workdaySwap.remove', 'Tausch entfernen')}
                                                                                        </button>
                                                                                    )}
                                                                                </div>
                                                                            )}
                                                                            {dayCardContent}
                                                                        </div>
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </React.Fragment>
                                ))}
                                </tbody>
                            </table>
                        </div>
                    ) : (
                        <div className="table-responsive-wrapper">
                            <table className="admin-week-table">
                                <thead>
                                <tr>
                                    <th onClick={() => requestMonthSort('username')} className="sortable-header th-user">
                                        {t('user', 'Benutzer')} {getMonthSortIndicator('username')}
                                    </th>
                                    <th onClick={() => requestMonthSort('monthlyActualMinutes')} className="sortable-header th-numeric">
                                        {t('adminDashboard.monthView.actualHours', 'Ist (Zeitraum)')} {getMonthSortIndicator('monthlyActualMinutes')}
                                    </th>
                                    <th onClick={() => requestMonthSort('monthlyExpectedMinutes')} className="sortable-header th-numeric">
                                        {t('adminDashboard.monthView.expectedHours', 'Soll (Zeitraum)')} {getMonthSortIndicator('monthlyExpectedMinutes')}
                                    </th>
                                    <th onClick={() => requestMonthSort('monthlyOvertimeMinutes')} className="sortable-header th-numeric">
                                        {t('adminDashboard.monthView.balanceRange', 'Saldo (Zeitraum)')} {getMonthSortIndicator('monthlyOvertimeMinutes')}
                                    </th>
                                    <th onClick={() => requestMonthSort('cumulativeBalanceMinutes')} className="sortable-header th-numeric">
                                        {t('balanceTotal', 'Gesamtüberstunden')} {getMonthSortIndicator('cumulativeBalanceMinutes')}
                                    </th>
                                    <th onClick={() => requestMonthSort('problemIndicators')} className="sortable-header th-center">
                                        {t('issues', 'Probleme')} {getMonthSortIndicator('problemIndicators')}
                                    </th>
                                    <th className="th-actions">{t('actions', 'Aktionen')}</th>
                                </tr>
                                </thead>
                                <tbody>
                                {sortedMonthlyUserData.map((userData) => (
                                    <tr key={userData.username} className={`user-row ${hiddenUsers.has(userData.username) ? "user-row-hidden" : ""}`}>
                                        <td data-label={t('user', 'Benutzer')} className="td-user" style={{ borderLeft: `4px solid ${userData.userColor}` }}>{userData.displayName || userData.username}</td>
                                        <td data-label={t('adminDashboard.monthView.actualHours', 'Ist (Zeitraum)')} className="td-numeric">{formatCalculatedMinutes(userData.monthlyActualMinutes, backendMonthStatus, minutesToHHMM)}</td>
                                        <td data-label={t('adminDashboard.monthView.expectedHours', 'Soll (Zeitraum)')} className="td-numeric">{formatCalculatedMinutes(userData.monthlyExpectedMinutes, backendMonthStatus, minutesToHHMM)}</td>
                                        <td data-label={t('adminDashboard.monthView.balanceRange', 'Saldo (Zeitraum)')} className={`td-numeric ${Number.isFinite(userData.monthlyOvertimeMinutes) && userData.monthlyOvertimeMinutes < 0 ? 'negative-balance' : 'positive-balance'}`}>{formatCalculatedMinutes(userData.monthlyOvertimeMinutes, backendMonthStatus, minutesToHHMM)}</td>
                                        <td data-label={t('balanceTotal', 'Gesamtüberstunden')} className={`td-numeric ${userData.cumulativeBalanceMinutes < 0 ? 'negative-balance' : 'positive-balance'}`}>{minutesToHHMM(userData.cumulativeBalanceMinutes)}</td>
                                        <td data-label={t('issues', 'Probleme')} className="problem-indicators-cell td-center">
                                            {renderProblemIndicatorsCell(userData)}
                                        </td>
                                        <td data-label={t('actions', 'Aktionen')} className="actions-cell">
                                            <button onClick={() => onOpenUserOverview?.(userData.username)} className="action-button overview-user-button" title={t('adminDashboard.openOverview', 'Mitarbeiter-Übersicht öffnen')}>
                                                {t('overview', 'Übersicht')}
                                            </button>
                                            <button onClick={() => openPrintUserModal(userData.username)} className="action-button print-user-button" title={t('printButtonUser', 'Zeiten dieses Benutzers drucken')}>
                                                🖨️
                                            </button>
                                            <button onClick={() => handleHideUser(userData.username)} className="action-button hide-user-row-button" title={t('hideUserInTable', 'Diesen Benutzer in der Tabelle ausblenden')}>
                                                🙈
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                                </tbody>
                            </table>
                        </div>
                    )
                ))}

            </section>
            {workdaySwapModal && (
                <ModalOverlay visible className="bg-black bg-opacity-50">
                    <div className="modal-content workday-swap-modal bg-white p-6 rounded-lg shadow-xl max-w-md w-full">
                        <h3>{t('adminDashboard.workdaySwap.title', 'Arbeitstag tauschen')}</h3>
                        <p className="text-sm mb-4">
                            {t(
                                'adminDashboard.workdaySwap.description',
                                'Die Sollzeit von {{originalDate}} wird einmalig auf einen freien Tag derselben Woche verschoben.',
                                { originalDate: formatDate(parseISO(workdaySwapModal.originalWorkDate)) },
                            )}
                        </p>
                        <div className="form-group">
                            <label htmlFor="workday-swap-replacement">
                                {t('adminDashboard.workdaySwap.replacementLabel', 'Ersatztag')}
                            </label>
                            <select
                                id="workday-swap-replacement"
                                value={workdaySwapModal.replacementWorkDate}
                                onChange={event => setWorkdaySwapModal(current => ({
                                    ...current,
                                    replacementWorkDate: event.target.value,
                                }))}
                            >
                                {workdaySwapModal.candidates.map(candidate => (
                                    <option key={candidate.dateIso} value={candidate.dateIso}>
                                        {parseISO(candidate.dateIso).toLocaleDateString('de-DE', {
                                            weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric',
                                        })}{candidate.hasEntries ? ` – ${t('adminDashboard.workdaySwap.hasEntries', 'Zeiten vorhanden')}` : ''}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="form-group">
                            <label htmlFor="workday-swap-note">
                                {t('adminDashboard.workdaySwap.noteLabel', 'Notiz (optional)')}
                            </label>
                            <textarea
                                id="workday-swap-note"
                                maxLength={500}
                                value={workdaySwapModal.note}
                                onChange={event => setWorkdaySwapModal(current => ({ ...current, note: event.target.value }))}
                                placeholder={t('adminDashboard.workdaySwap.notePlaceholder', 'z. B. Dienstag statt Donnerstag gearbeitet')}
                            />
                        </div>
                        <div className="modal-buttons">
                            <button
                                type="button"
                                className="button-primary"
                                disabled={!canManage || workdaySwapSaving}
                                onClick={handleCreateWorkdaySwap}
                            >
                                {workdaySwapSaving
                                    ? t('adminDashboard.workdaySwap.saving', 'Speichert …')
                                    : t('adminDashboard.workdaySwap.confirm', 'Tausch speichern')}
                            </button>
                            <button
                                type="button"
                                className="button-cancel"
                                disabled={workdaySwapSaving}
                                onClick={() => setWorkdaySwapModal(null)}
                            >
                                {t('cancel', 'Abbrechen')}
                            </button>
                        </div>
                    </div>
                </ModalOverlay>
            )}
            {/* Modal for deleting sick leave */}
            {showDeleteSickLeaveModal && sickLeaveToDelete && (
                <ModalOverlay visible className="bg-black bg-opacity-50">
                    <div className="modal-content delete-confirmation-modal bg-white p-6 rounded-lg shadow-xl max-w-md w-full">
                        <h3 className="text-lg font-semibold mb-4">{t('adminDashboard.deleteSickLeaveConfirmTitle', 'Krankmeldung löschen bestätigen')}</h3>
                        <p className="mb-4 text-sm">
                            {t('adminDashboard.deleteSickLeaveConfirmMessage', 'Möchten Sie die Krankmeldung für')}
                            <strong> {getUserDisplayName(sickLeaveToDelete.username, users, sickLeaveToDelete.username)} </strong>
                            ({formatDate(parseISO(sickLeaveToDelete.startDate))} - {formatDate(parseISO(sickLeaveToDelete.endDate))})
                            {sickLeaveToDelete.halfDay ? ` (${t('adminDashboard.halfDayShort', '½ Tag')})` : ''}
                            {t('adminDashboard.deleteSickLeaveIrreversible', ' wirklich löschen? Das Tagessoll und der Saldo werden neu berechnet.')}
                        </p>
                        <div className="modal-buttons flex justify-end gap-3">
                            <button disabled={!canManage} onClick={handleDeleteSickLeave} className="button-danger bg-red-500 hover:bg-red-600 text-white">
                                {t('delete', 'Ja, löschen')}
                            </button>
                            <button onClick={() => setShowDeleteSickLeaveModal(false)} className="button-cancel bg-gray-300 hover:bg-gray-400">
                                {t('cancel', 'Abbrechen')}
                            </button>
                        </div>
                    </div>
                </ModalOverlay>
            )}
        </>
    );
});

AdminWeekSection.propTypes = {
    t: PropTypes.func.isRequired,
    weekDates: PropTypes.arrayOf(PropTypes.instanceOf(Date)).isRequired,
    selectedMonday: PropTypes.instanceOf(Date).isRequired,
    handlePrevWeek: PropTypes.func.isRequired,
    handleNextWeek: PropTypes.func.isRequired,
    handleWeekJump: PropTypes.func.isRequired,
    handleCurrentWeek: PropTypes.func.isRequired,
    onFocusProblemWeek: PropTypes.func.isRequired,
    dailySummariesForWeekSection: PropTypes.arrayOf(
        PropTypes.shape({ // This should match DailyTimeSummaryDTO
            username: PropTypes.string.isRequired,
            date: PropTypes.string.isRequired, // YYYY-MM-DD
            workedMinutes: PropTypes.number.isRequired,
            breakMinutes: PropTypes.number.isRequired,
            entries: PropTypes.arrayOf( // This should match TimeTrackingEntryDTO
                PropTypes.shape({
                    id: PropTypes.number, // Can be null for new entries before saving
                    entryTimestamp: PropTypes.string.isRequired, // ISO String like "2023-10-26T08:00:00"
                    punchType: PropTypes.oneOf(['START', 'ENDE']).isRequired,
                    source: PropTypes.string, // e.g., 'NFC_SCAN', 'MANUAL_PUNCH', 'SYSTEM_AUTO_END', 'ADMIN_CORRECTION'
                    correctedByUser: PropTypes.bool, // Indicates if an admin or system correction was then user-corrected
                    systemGeneratedNote: PropTypes.string,
                    correctionAdminUsername: PropTypes.string,
                    correctionAdminInitials: PropTypes.string,
                    key: PropTypes.string // Client-side key for React lists, optional
                })
            ).isRequired,
            needsCorrection: PropTypes.bool, // If SYSTEM_AUTO_END happened and not user corrected
            primaryTimes: PropTypes.shape({ // For quick access to main start/end
                firstStartTime: PropTypes.string, // HH:mm or null
                lastEndTime: PropTypes.string,    // HH:mm or null
                isOpen: PropTypes.bool.isRequired // True if the last punch of the day was START
            }),
            dailyNote: PropTypes.string
        })
    ).isRequired,
    allVacations: PropTypes.arrayOf(
        PropTypes.shape({
            username: PropTypes.string,
            startDate: PropTypes.string.isRequired, // YYYY-MM-DD
            endDate: PropTypes.string.isRequired,   // YYYY-MM-DD
            approved: PropTypes.bool,
            halfDay: PropTypes.bool,
            usesOvertime: PropTypes.bool
        })
    ).isRequired,
    allSickLeaves: PropTypes.arrayOf(
        PropTypes.shape({
            username: PropTypes.string.isRequired,
            startDate: PropTypes.string.isRequired, // YYYY-MM-DD
            endDate: PropTypes.string.isRequired,   // YYYY-MM-DD
            halfDay: PropTypes.bool,
            comment: PropTypes.string
        })
    ).isRequired,
    allHolidays: PropTypes.objectOf( // Keyed by canton (e.g., "SG", "GENERAL")
        PropTypes.shape({
            data: PropTypes.objectOf(PropTypes.string).isRequired, // Key: "YYYY-MM-DD", Value: "Holiday Name"
            year: PropTypes.number.isRequired
        })
    ).isRequired,
    users: PropTypes.arrayOf(
        PropTypes.shape({ // Matches UserDTO more closely
            username: PropTypes.string.isRequired,
            firstName: PropTypes.string,
            lastName: PropTypes.string,
            trackingBalanceInMinutes: PropTypes.number,
            isPercentage: PropTypes.bool,
            isHourly: PropTypes.bool,
            expectedWorkDays: PropTypes.number,
            workPercentage: PropTypes.number,
            dailyWorkHours: PropTypes.number,
            companyCantonAbbreviation: PropTypes.string,
            color: PropTypes.string,
            scheduleEffectiveDate: PropTypes.string, // YYYY-MM-DD
            // other user fields...
        })
    ).isRequired,
    defaultExpectedHours: PropTypes.number.isRequired,
    openEditModal: PropTypes.func.isRequired,
    openPrintUserModal: PropTypes.func.isRequired,
    rawUserTrackingBalances: PropTypes.arrayOf(PropTypes.shape({
        username: PropTypes.string.isRequired,
        trackingBalance: PropTypes.number.isRequired, // Assuming this structure
    })),
    openNewEntryModal: PropTypes.func.isRequired,
    onDataReloadNeeded: PropTypes.func,
    onIssueSummaryChange: PropTypes.func,
    onIssueRowsChange: PropTypes.func,
    showSmartOverview: PropTypes.bool,
    onOpenUserOverview: PropTypes.func,
    canManage: PropTypes.bool,
    isWorkspace: PropTypes.bool,
};

AdminWeekSection.displayName = 'AdminWeekSection';

export default AdminWeekSection;
