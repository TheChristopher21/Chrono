import { spawnSync } from 'node:child_process';

const npmExecutable = process.env.npm_execpath ? process.execPath : 'npm';
const npmArguments = process.env.npm_execpath
    ? [process.env.npm_execpath, 'audit', '--omit=dev', '--json']
    : ['audit', '--omit=dev', '--json'];
const audit = spawnSync(
    npmExecutable,
    npmArguments,
    { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 },
);

if (audit.error) {
    throw audit.error;
}

let report;
try {
    report = JSON.parse(audit.stdout);
} catch {
    process.stderr.write(audit.stderr || audit.stdout);
    throw new Error('npm audit did not return a valid JSON report.');
}

if (report.error || !report.vulnerabilities || !report.metadata?.vulnerabilities
    || ![0, 1].includes(audit.status)) {
    console.error('[audit] npm audit failed to complete; dependency safety could not be checked.');
    process.exit(1);
}

const vulnerabilities = Object.entries(report.vulnerabilities);
if (vulnerabilities.length === 0 && audit.status !== 0) {
    console.error('[audit] npm audit returned a failure without a vulnerability report.');
    process.exit(1);
}
if (vulnerabilities.length > 0) {
    for (const [name, finding] of vulnerabilities) {
        console.error(`[audit] ${finding.severity}: ${name}`);
    }
    process.exit(1);
}

console.log('[audit] No known production dependency vulnerabilities.');
