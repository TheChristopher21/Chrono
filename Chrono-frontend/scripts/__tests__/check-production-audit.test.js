// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ spawnSync: vi.fn() }));
vi.mock('node:child_process', () => ({ spawnSync: mocks.spawnSync }));

const auditReport = (vulnerabilities = {}, status = Object.keys(vulnerabilities).length ? 1 : 0) => {
    mocks.spawnSync.mockReturnValue({ status, stdout: JSON.stringify({
        vulnerabilities, metadata: { vulnerabilities: { total: Object.keys(vulnerabilities).length } },
    }) });
};
const runAudit = () => import('../check-production-audit.mjs');

beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.spyOn(process, 'exit').mockImplementation(code => { throw new Error(`audit exited with ${code}`); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    auditReport();
});
afterEach(() => vi.restoreAllMocks());

describe('production dependency audit gate', () => {
    it('accepts a clean production audit report', async () => {
        await runAudit();
        expect(console.log).toHaveBeenCalledWith('[audit] No known production dependency vulnerabilities.');
    });

    it.each([
        ['axios', { severity: 'high', via: [{ url: 'https://github.com/advisories/GHSA-r4gj-5m52-g5wh' }] }],
        ['cross-spawn', { severity: 'critical', via: [{ url: 'https://github.com/advisories/GHSA-ghv9-86vm-4v8m' }] }],
        ['dompurify', { severity: 'moderate', via: [{ url: 'https://github.com/advisories/GHSA-55q2-fjhq-7xh7' }] }],
        ['dompurify', { severity: 'low', via: [{ url: 'https://github.com/advisories/GHSA-6688-9rhm-gjv2' }] }],
        ['jspdf', { severity: 'moderate', via: ['dompurify'] }],
        ['react-router', { severity: 'high', via: [{ url: 'https://github.com/advisories/GHSA-qwww-vcr4-c8h2' }] }],
        ['react-router-dom', { severity: 'high', via: ['react-router'] }],
    ])('rejects the production finding in %s', async (name, finding) => {
        auditReport({ [name]: finding });
        await expect(runAudit()).rejects.toThrow('audit exited with 1');
        expect(console.error).toHaveBeenCalledWith(`[audit] ${finding.severity}: ${name}`);
    });

    it.each([
        { status: 1, stdout: JSON.stringify({ error: { code: 'ENOTFOUND' } }) },
        { status: 1, stdout: '{}' },
        { status: 2, stdout: JSON.stringify({ vulnerabilities: {}, metadata: { vulnerabilities: {} } }) },
        { status: 1, stdout: JSON.stringify({ vulnerabilities: {}, metadata: { vulnerabilities: {} } }) },
    ])('rejects an incomplete or failed audit: %j', async result => {
        mocks.spawnSync.mockReturnValue(result);
        await expect(runAudit()).rejects.toThrow('audit exited with 1');
        expect(console.log).not.toHaveBeenCalled();
    });

    it('rejects malformed JSON', async () => {
        mocks.spawnSync.mockReturnValue({ status: 1, stdout: '{"vulnerabilities":' });
        await expect(runAudit()).rejects.toThrow('valid JSON report');
    });
});
