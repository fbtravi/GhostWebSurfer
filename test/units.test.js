'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { buildScenarios, pickScenario, ScenarioError } = require('../src/scenarios');
const { classifyError, HttpStatusError } = require('../src/errors');
const { compareReports, evaluateThresholds } = require('../src/thresholds');
const { BrowserPool, parseProxy, buildLaunchOptions } = require('../src/browser-pool');
const { toNetworkConditions } = { toNetworkConditions: require('../src/throttling').toCdpNetworkConditions };

test('buildScenarios prepends a goto step and validates input', () => {
  const [scenario] = buildScenarios({ urls: ['https://a.test'] });
  assert.deepEqual(scenario.steps, [{ action: 'goto', url: 'https://a.test' }]);
  assert.equal(scenario.weight, 1);

  assert.throws(() => buildScenarios({ urls: ['nope'] }), ScenarioError);
  assert.throws(() => buildScenarios({ urls: [{ url: 'https://a.test', weight: 0 }] }), /weight/);
  assert.throws(() => buildScenarios({ urls: [{ url: 'https://a.test', steps: [{ action: 'click' }] }] }), /requires "selector"/);
  assert.throws(() => buildScenarios({ urls: [{ url: 'https://a.test', steps: [{ action: 'dance' }] }] }), /action/);
});

test('buildScenarios reads scenario files (array or {scenarios})', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gws-'));
  fs.writeFileSync(
    path.join(dir, 's.json'),
    JSON.stringify({ scenarios: ['https://a.test', { name: 'b', url: 'https://b.test', weight: 3, steps: [{ action: 'wait', ms: 10 }] }] }),
  );
  const scenarios = buildScenarios({ file: 's.json', baseDir: dir });
  assert.deepEqual(
    scenarios.map((s) => s.name),
    ['https://a.test', 'b'],
  );
  assert.equal(scenarios[1].steps.length, 2);
  assert.throws(() => buildScenarios({ file: 'missing.json', baseDir: dir }), /Cannot read scenario file/);
  fs.rmSync(dir, { recursive: true });
});

test('pickScenario honours weights', () => {
  const scenarios = [
    { name: 'a', weight: 1 },
    { name: 'b', weight: 3 },
  ];
  assert.equal(pickScenario(scenarios, () => 0).name, 'a');
  assert.equal(pickScenario(scenarios, () => 0.24).name, 'a');
  assert.equal(pickScenario(scenarios, () => 0.26).name, 'b');
  assert.equal(pickScenario(scenarios, () => 0.999).name, 'b');
});

test('classifyError groups failures', () => {
  const cases = [
    [new Error('page.goto: net::ERR_NAME_NOT_RESOLVED at https://x'), 'dns'],
    [new Error('page.goto: net::ERR_CERT_AUTHORITY_INVALID'), 'tls'],
    [new Error('page.goto: net::ERR_CONNECTION_REFUSED'), 'connection'],
    [new Error('Target page, context or browser has been closed'), 'browser-crash'],
    [Object.assign(new Error('page.goto: Timeout 5000ms exceeded.'), { name: 'TimeoutError' }), 'timeout'],
    [new HttpStatusError(503, 'https://x'), 'http'],
    [new Error('something else'), 'unknown'],
  ];
  for (const [error, expected] of cases) assert.equal(classifyError(error), expected, error.message);
});

const report = (p95, errorRate = 0) => ({
  startedAt: 'then',
  overall: { loadTime: { p95, mean: p95, median: p95 }, errorRate, errorCount: 0, totalSessions: 1 },
});

test('thresholds flag error rate, p95 and regressions', () => {
  const base = { MAX_ERROR_RATE: 0, MAX_P95_MS: null, MAX_REGRESSION_PERCENT: null };
  assert.equal(evaluateThresholds(report(100), base).passed, true);
  assert.equal(evaluateThresholds(report(100, 10), base).passed, false);
  assert.equal(evaluateThresholds(report(100, 10), { ...base, MAX_ERROR_RATE: 20 }).passed, true);
  assert.match(evaluateThresholds(report(3500), { ...base, MAX_P95_MS: 3000 }).violations[0], /p95 load time 3500ms/);

  const current = report(150);
  current.comparison = compareReports(current, report(100));
  assert.equal(current.comparison.metrics.find((m) => m.name === 'loadTimeP95').changePercent, 50);
  assert.equal(evaluateThresholds(current, { ...base, MAX_REGRESSION_PERCENT: 20 }).passed, false);
  assert.equal(evaluateThresholds(current, { ...base, MAX_REGRESSION_PERCENT: 60 }).passed, true);
});

test('BrowserPool spreads users and relaunches crashed browsers', async () => {
  let launches = 0;
  const makeBrowser = () => ({
    id: ++launches,
    connected: true,
    isConnected() {
      return this.connected;
    },
    async close() {
      this.connected = false;
    },
  });
  const pool = new BrowserPool({ BROWSER_INSTANCES: 2 }, { launch: async () => makeBrowser() });
  await pool.start();
  assert.equal(launches, 2);

  const first = await pool.acquire(1);
  const second = await pool.acquire(2);
  assert.notEqual(first, second);
  assert.equal(await pool.acquire(3), first);

  first.connected = false;
  const [a, b] = await Promise.all([pool.acquire(1), pool.acquire(3)]);
  assert.equal(a, b, 'concurrent users share the single relaunched browser');
  assert.equal(launches, 3);
  assert.equal(pool.relaunches, 1);

  await pool.close();
  await assert.rejects(pool.acquire(1), /closed/);
});

test('launch options: proxy credentials and stealth are opt-in', () => {
  assert.deepEqual(parseProxy('http://bob:p%40ss@proxy.test:3128'), {
    server: 'http://proxy.test:3128',
    username: 'bob',
    password: 'p@ss',
  });
  const base = { BROWSER: 'chromium', BROWSER_ARGS: ['--x'], HEADLESS: true, STEALTH: false, PROXY_SERVER: null };
  assert.deepEqual(buildLaunchOptions(base).args, ['--x']);
  assert.ok(buildLaunchOptions({ ...base, STEALTH: true }).args.includes('--disable-blink-features=AutomationControlled'));
  assert.equal(buildLaunchOptions({ ...base, PROXY_SERVER: 'http://p.test:1' }).proxy.server, 'http://p.test:1');
});

test('network profiles map to CDP throughput in bytes per second', () => {
  assert.deepEqual(toNetworkConditions('4g'), { offline: false, latency: 170, downloadThroughput: 1125000, uploadThroughput: 1125000 });
  assert.equal(toNetworkConditions('none'), null);
});
