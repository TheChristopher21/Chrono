import api from './api';

export const submitDayCorrection = (username, requestDate, reason, entries) => api.post('/api/correction/create-group', {
    username,
    requestDate,
    reason,
    entries: entries.map(({ time, type, targetEntryId }) => ({
        desiredTimestamp: `${requestDate}T${time}${time.length === 5 ? ':00' : ''}`,
        desiredPunchType: type,
        targetEntryId: targetEntryId ?? null,
    })),
});
