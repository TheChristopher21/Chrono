import { describe, it, expect, vi } from 'vitest';
import { loadWorkspacePrintDays } from '../adminWorkspaceLoading';

describe('bounded workspace report loading', () => {
    it('loads just the requested person and dates, retaining tracked days and rejecting unrelated response rows', async () => {
        const api = { get: vi.fn().mockResolvedValue({data:[{username:'Alice', dailySummaries:[
            {username:'Alice',date:'2026-01-01',entries:[{}],workedMinutes:420},
            {username:'Alice',date:'2026-01-02',entries:[]},
            {username:'Bob',date:'2026-01-02',entries:[{}]},
            {username:'Alice',date:'2025-12-31',entries:[{}]},
        ]}]}) };
        expect(await loadWorkspacePrintDays(api,'Alice','2026-01-01','2026-01-31')).toEqual([
            {username:'Alice',date:'2026-01-01',entries:[{}],workedMinutes:420},
        ]);
        expect(api.get).toHaveBeenCalledExactlyOnceWith('/api/admin/timetracking/admin/period-summary',{
            params:{username:'Alice',startDate:'2026-01-01',endDate:'2026-01-31'},
        });
    });
    it('covers a multi-year report in non-overlapping slices of at most 366 days', async () => {
        const api = {get:vi.fn(async (_url,{params})=>({data:[{username:'Alice',dailySummaries:[
            {username:'Alice',date:params.startDate,entries:[{}]},
        ]}]}))};
        const days = await loadWorkspacePrintDays(api,'Alice','2024-01-01','2026-01-01');
        expect(api.get.mock.calls.map(([,value])=>value.params)).toEqual([
            {username:'Alice',startDate:'2024-01-01',endDate:'2024-12-31'},
            {username:'Alice',startDate:'2025-01-01',endDate:'2026-01-01'},
        ]);
        expect(days).toHaveLength(2);
    });
    it('does not return a partial report when a later chunk fails', async () => {
        const api={get:vi.fn().mockResolvedValueOnce({data:[{username:'Alice',dailySummaries:[]}]}).mockRejectedValueOnce(new Error('Offline'))};
        await expect(loadWorkspacePrintDays(api,'Alice','2024-01-01','2026-01-01')).rejects.toThrow('Offline');
    });
    it.each([['2026-02-30','2026-03-01'],['2026-02-02','2026-02-01'],['','2026-01-01']])('rejects invalid or reversed %s to %s before requesting data',async(start,end)=>{
        const api={get:vi.fn()}; await expect(loadWorkspacePrintDays(api,'Alice',start,end)).rejects.toThrow();
        expect(api.get).not.toHaveBeenCalled();
    });
    it('rejects incomplete data instead of silently producing an empty report',async()=>{
        const api={get:vi.fn().mockResolvedValue({data:[]})};
        await expect(loadWorkspacePrintDays(api,'Alice','2026-01-01','2026-01-01')).rejects.toThrow('Incomplete report data');
    });
});
