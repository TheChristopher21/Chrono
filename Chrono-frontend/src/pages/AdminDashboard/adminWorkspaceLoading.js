const isoDate = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) throw new Error('Invalid report period');
    const date = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('Invalid report period');
    return date;
};

// Reports may span years, but each read is limited to one person's 366-day slice.
// Fetch every slice before creating the PDF so a failed read cannot produce a partial report.
export async function loadWorkspacePrintDays(api, username, startDate, endDate) {
    let cursor = isoDate(startDate);
    const end = isoDate(endDate);
    if (!username || cursor > end) throw new Error('Invalid report period');
    const days = [];
    while (cursor <= end) {
        const chunkEnd = new Date(Math.min(end.getTime(), cursor.getTime() + 365 * 86400000));
        const from = cursor.toISOString().slice(0, 10), through = chunkEnd.toISOString().slice(0, 10);
        const response = await api.get('/api/admin/timetracking/admin/period-summary', {
            params: { username, startDate: from, endDate: through },
        });
        const summary = Array.isArray(response.data) && response.data.find(row => row.username === username);
        if (!summary || !Array.isArray(summary.dailySummaries)) throw new Error('Incomplete report data');
        days.push(...summary.dailySummaries.filter(day => day.username === username && day.date >= from
            && day.date <= through && Array.isArray(day.entries) && day.entries.length > 0));
        cursor = new Date(chunkEnd.getTime() + 86400000);
    }
    return days;
}
