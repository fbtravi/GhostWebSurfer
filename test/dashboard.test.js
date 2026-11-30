'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const blessed = require('blessed');

const Dashboard = require('../src/dashboard');
const StatsCollector = require('../src/stats-collector');
const { loadConfig } = require('../src/config');

function createDashboard(onQuit) {
  const output = new PassThrough();
  output.columns = 80;
  output.rows = 40;
  output.resume();
  const screen = blessed.screen({ input: new PassThrough(), output, terminal: 'xterm', smartCSR: true });
  const config = loadConfig({ argv: ['--url', 'https://example.test', '--basic-auth', 'u:topsecret'], env: {} });
  const stats = new StatsCollector(config);
  return { dashboard: new Dashboard(config, stats, { screen, onQuit }), stats, screen, config };
}

const result = (userId, error) => ({
  userId,
  loadTime: 1500,
  error,
  errorType: error ? 'timeout' : undefined,
  requests: [
    { url: 'https://example.test/' + 'a'.repeat(300), resourceType: 'script', duration: 400, status: 200, failed: false, bytes: 10 },
  ],
  navigation: {},
  vitals: {},
});

test('dashboard shows live results, routes messages to the event log and never prints secrets', () => {
  const { dashboard, stats } = createDashboard();
  const logged = [];
  dashboard.logPanel.log = (line) => logged.push(line);

  const ok = result(1);
  stats.processResult(ok);
  dashboard.logUserResult(ok);
  const failed = result(2, new Error('Timeout 5000ms exceeded.\nCall log: ...'));
  stats.processResult(failed);
  dashboard.logUserResult(failed);
  dashboard.logMessage('something odd', 'warn');

  assert.match(logged[0], /OK.*User 1 loaded in 1\.50s/);
  assert.match(logged[1], /ERROR.*User 2 \[timeout\]: Timeout 5000ms exceeded\.$/);
  assert.match(logged[2], /WARN/);
  assert.equal(dashboard.responseTimeData.y.length, 2);
  assert.ok(!dashboard.configPanel.getContent().includes('topsecret'));
  dashboard.destroy();
});

test('table columns follow the terminal width and slowest requests are live', () => {
  const { dashboard, stats, screen } = createDashboard();
  const ok = result(1);
  stats.processResult(ok);
  dashboard.logUserResult(ok);
  assert.equal(dashboard.slowestRequestsTable.options.columnWidth[1], 60);

  screen.program.cols = 140;
  dashboard.refreshTables();
  assert.equal(dashboard.slowestRequestsTable.options.columnWidth[1], 120);
  dashboard.destroy();
});

test('quit key requests shutdown through the callback instead of exiting the process', async () => {
  let quits = 0;
  const { dashboard, screen } = createDashboard(() => quits++);
  screen.emit('key q', 'q', { name: 'q', full: 'q' });
  await dashboard.waitForQuit();
  dashboard.requestQuit();
  assert.equal(quits, 1);
  dashboard.destroy();
  dashboard.destroy();
});
