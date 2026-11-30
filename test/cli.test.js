'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { startServer } = require('./helpers/server');

const CLI = path.join(__dirname, '..', 'bin', 'cli.js');
const FAST = ['--wait', '0', '--timeout', '15000'];
const FAST_ENV = { SETTLE_BUFFER_MS: '100', NETWORK_IDLE_TIMEOUT_MS: '2000' };

let server;
let outDir;

test.before(async () => {
  server = await startServer();
  outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gws-cli-'));
});

test.after(async () => {
  await server.close();
  fs.rmSync(outDir, { recursive: true, force: true });
});

function runCli(args, { env = {}, onSpawn } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...FAST_ENV, ...env }, cwd: outDir });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    if (onSpawn) onSpawn(child, () => stdout + stderr);
  });
}

test('--help and --version exit 0', async () => {
  const help = await runCli(['--help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /Usage: ghost-web-surfer/);
  assert.match((await runCli(['--version'])).stdout, /^\d+\.\d+\.\d+/);
});

test('invalid configuration exits with code 2 and a clear message', async () => {
  const result = await runCli(['--users', '0']);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Configuration error: --users must be >= 1/);
});

test('file mode writes a timestamped log plus json/csv/html reports and exits 0', async () => {
  const dir = path.join(outDir, 'file-mode');
  const result = await runCli([
    '--url',
    `${server.baseUrl}/`,
    '--users',
    '2',
    '--concurrency',
    '2',
    '--output',
    dir,
    '--format',
    'json,csv,html',
    ...FAST,
  ]);
  assert.equal(result.code, 0, result.stderr + result.stdout);

  const files = fs.readdirSync(dir);
  assert.equal(files.filter((f) => /^ghostwebsurfer-\d{8}-\d{6}\.(log|json|csv|html)$/.test(f)).length, 4, files.join());
  const log = fs.readFileSync(
    path.join(
      dir,
      files.find((f) => f.endsWith('.log')),
    ),
    'utf8',
  );
  assert.match(log, /--- User \d \(iteration 1\)/);
  assert.match(log, /--- Simulation Summary ---/);
  assert.match(log, /\/delayed\.js/);

  const report = JSON.parse(
    fs.readFileSync(
      path.join(
        dir,
        files.find((f) => f.endsWith('.json')),
      ),
      'utf8',
    ),
  );
  assert.equal(report.overall.successCount, 2);
  assert.equal(report.overall.statusCodes['404'], 2);
  assert.ok(report.overall.loadTime.p95 > 0);
});

test('json mode prints only the report on stdout', async () => {
  const result = await runCli([
    '--url',
    `${server.baseUrl}/slow`,
    '--users',
    '1',
    '--mode',
    'json',
    '--output',
    path.join(outDir, 'json-mode'),
    ...FAST,
  ]);
  assert.equal(result.code, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.overall.successCount, 1);
  assert.ok(report.overall.loadTime.median >= 350);
});

test('failed users produce a non-zero exit code unless the error rate is allowed', async () => {
  const args = ['--url', `${server.baseUrl}/error`, '--users', '2', '--mode', 'quiet', '--output', path.join(outDir, 'errors'), ...FAST];
  const failing = await runCli(args);
  assert.equal(failing.code, 1);
  assert.match(failing.stderr, /Threshold violated: Error rate 100\.00%/);

  const allowed = await runCli([...args, '--max-error-rate', '100']);
  assert.equal(allowed.code, 0);

  const ignoredStatus = await runCli([...args, '--fail-on-status', '0']);
  assert.equal(ignoredStatus.code, 0);
});

test('--max-p95 fails the run when the page is slower than the SLO', async () => {
  const result = await runCli([
    '--url',
    `${server.baseUrl}/slow`,
    '--users',
    '1',
    '--max-p95',
    '50',
    '--mode',
    'quiet',
    '--output',
    path.join(outDir, 'slo'),
    ...FAST,
  ]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /p95 load time \d+ms exceeds the maximum of 50ms/);
});

test('iterations, ramp-up and multiple scenarios are honoured', async () => {
  const dir = path.join(outDir, 'multi');
  const result = await runCli([
    '--url',
    `${server.baseUrl}/slow,${server.baseUrl}/`,
    '--users',
    '2',
    '--iterations',
    '2',
    '--ramp-up',
    '1',
    '--think-time',
    '10',
    '--mode',
    'json',
    '--output',
    dir,
    ...FAST,
  ]);
  assert.equal(result.code, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.overall.totalSessions, 4);
  assert.deepEqual(report.sessions.map((s) => s.iteration).sort(), [1, 1, 2, 2]);
});

test('SIGINT shuts down gracefully: partial summary, log flushed, exit 130', async () => {
  const dir = path.join(outDir, 'sigint');
  const result = await runCli(
    ['--url', `${server.baseUrl}/slow`, '--users', '40', '--concurrency', '1', '--mode', 'quiet', '--output', dir, ...FAST],
    {
      onSpawn(child, output) {
        const timer = setInterval(() => {
          if (
            fs.existsSync(dir) &&
            fs.readdirSync(dir).some((f) => f.endsWith('.log') && fs.readFileSync(path.join(dir, f), 'utf8').includes('--- User 1 '))
          ) {
            clearInterval(timer);
            child.kill('SIGINT');
          }
        }, 100);
        child.on('close', () => clearInterval(timer));
        void output;
      },
    },
  );
  assert.equal(result.code, 130, result.stderr);
  const log = fs.readFileSync(
    path.join(
      dir,
      fs.readdirSync(dir).find((f) => f.endsWith('.log')),
    ),
    'utf8',
  );
  assert.match(
    log,
    /--- Simulation Summary ---/,
    `stderr: ${result.stderr}\nstdout: ${result.stdout}\nfiles: ${fs.readdirSync(dir)}\nlog: ${log}`,
  );
  assert.match(log, /INTERRUPTED/);
  assert.ok((log.match(/--- User \d+ /g) || []).length < 40);
});

test('an unlaunchable browser reports a fatal error and exits 1', async () => {
  const result = await runCli(['--url', `${server.baseUrl}/`, '--mode', 'quiet', '--output', path.join(outDir, 'nobrowser'), ...FAST], {
    env: { PLAYWRIGHT_BROWSERS_PATH: path.join(outDir, 'empty-browsers') },
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Could not launch chromium/);
});
