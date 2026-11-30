'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const { startServer } = require('./helpers/server');
const { loadConfig } = require('../src/config');
const { simulateUser, computeDuration } = require('../src/simulator');

let server;
let browser;
let browserError;

test.before(async () => {
  server = await startServer();
  try {
    browser = await chromium.launch();
  } catch (error) {
    browserError = error.message.split('\n')[0];
  }
});

test.after(async () => {
  if (browser) await browser.close();
  await server.close();
});

const makeConfig = (url, env = {}) =>
  loadConfig({ argv: ['--url', url], env: { WAIT_MS: '0', SETTLE_BUFFER_MS: '100', NETWORK_IDLE_TIMEOUT_MS: '3000', ...env } });

test('computeDuration treats responseEnd as relative to startTime', () => {
  assert.equal(computeDuration({ startTime: 1_700_000_000_000, responseEnd: 250 }, undefined), 250);
  assert.equal(computeDuration({ startTime: 1_700_000_000_000, responseEnd: -1 }, 1000, 1400), 400);
  assert.equal(computeDuration(null, undefined), -1);
});

test('request duration matches the known server delay', async (t) => {
  if (!browser) return t.skip(browserError);
  const result = await simulateUser(browser, 1, makeConfig(`${server.baseUrl}/`));
  assert.equal(result.ok, true);
  const script = result.requests.find((r) => r.url.endsWith('/delayed.js'));
  assert.ok(script, 'delayed.js request captured');
  assert.ok(script.duration >= 450 && script.duration < 2000, `unexpected duration ${script.duration}`);
  assert.equal(script.status, 200);
  assert.ok(script.bytes > 0);
});

test('records sub-request status codes and keeps the page successful', async (t) => {
  if (!browser) return t.skip(browserError);
  const result = await simulateUser(browser, 1, makeConfig(`${server.baseUrl}/`));
  const missing = result.requests.find((r) => r.url.endsWith('/missing.png'));
  assert.equal(missing.status, 404);
  assert.equal(missing.failed, false);
  assert.equal(result.status, 200);
  assert.equal(result.ok, true);
});

test('loadTime excludes artificial waits and settleTime reports them separately', async (t) => {
  if (!browser) return t.skip(browserError);
  const result = await simulateUser(browser, 1, makeConfig(`${server.baseUrl}/slow`, { WAIT_MS: '1500' }));
  assert.ok(result.loadTime >= 350, `load time ${result.loadTime}`);
  assert.ok(result.loadTime < 1200, `load time should not include WAIT_MS, got ${result.loadTime}`);
  assert.ok(result.settleTime >= 1500, `settle time ${result.settleTime}`);
  assert.ok(result.totalTime >= result.loadTime + 1500);
  assert.ok(result.navigation.ttfb >= 350);
  assert.ok(result.navigation.load > 0);
});

test('HTTP errors on the main document are failures', async (t) => {
  if (!browser) return t.skip(browserError);
  const result = await simulateUser(browser, 1, makeConfig(`${server.baseUrl}/error`));
  assert.equal(result.ok, false);
  assert.equal(result.status, 503);
  assert.equal(result.errorType, 'http');
  assert.match(result.error.message, /HTTP 503/);
});

test('FAIL_ON_HTTP_STATUS=0 disables the HTTP status check', async (t) => {
  if (!browser) return t.skip(browserError);
  const result = await simulateUser(browser, 1, makeConfig(`${server.baseUrl}/error`, { FAIL_ON_HTTP_STATUS: '0' }));
  assert.equal(result.ok, true);
  assert.equal(result.status, 503);
});

test('failed requests keep their failure reason', async (t) => {
  if (!browser) return t.skip(browserError);
  const result = await simulateUser(browser, 1, makeConfig(`${server.baseUrl}/broken-subresource`));
  const failed = result.requests.find((r) => r.failed);
  assert.ok(failed, 'a failed request is recorded');
  assert.match(failed.failure, /ERR_CONNECTION_REFUSED|ERR_/);
  assert.equal(failed.status, null);
  assert.equal(result.ok, true);
});

test('connection errors are classified', async (t) => {
  if (!browser) return t.skip(browserError);
  const result = await simulateUser(browser, 1, makeConfig(`http://127.0.0.1:${server.closedPort}/`));
  assert.equal(result.ok, false);
  assert.equal(result.errorType, 'connection');
});

test('scripted steps run after the navigation', async (t) => {
  if (!browser) return t.skip(browserError);
  const scenario = {
    name: 'steps',
    url: `${server.baseUrl}/steps`,
    steps: [
      { action: 'goto', url: `${server.baseUrl}/steps` },
      { action: 'fill', selector: '#name', value: 'ghost' },
      { action: 'click', selector: '#go' },
      { action: 'scroll', y: 100 },
    ],
  };
  const result = await simulateUser(browser, 1, makeConfig(scenario.url), { scenario });
  assert.equal(result.ok, true, result.error?.message);
  assert.ok(
    result.requests.some((r) => r.url.endsWith('/clicked')),
    'click triggered a request',
  );

  const broken = { ...scenario, steps: [scenario.steps[0], { action: 'click', selector: '#nope' }] };
  const failed = await simulateUser(browser, 1, makeConfig(scenario.url, { PAGE_LOAD_TIMEOUT_MS: '500' }), { scenario: broken });
  assert.equal(failed.ok, false);
  assert.equal(failed.errorType, 'timeout');
  assert.match(failed.error.message, /Step 2 \(click\) failed/);
});

test('web vitals are collected on chromium', async (t) => {
  if (!browser) return t.skip(browserError);
  const result = await simulateUser(browser, 1, makeConfig(`${server.baseUrl}/`));
  assert.ok(result.vitals.fcp > 0, 'FCP collected');
  assert.equal(typeof result.vitals.cls, 'number');
});

test('extra headers are sent and cache-busting headers are opt-in', async (t) => {
  if (!browser) return t.skip(browserError);
  const seen = [];
  const context = await browser.newContext();
  await context.close();

  const config = makeConfig(`${server.baseUrl}/`, { DISABLE_CACHE: 'true', EXTRA_HEADERS: '{"X-Run":"1"}' });
  const original = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const ctx = await original(options);
    const setHeaders = ctx.setExtraHTTPHeaders.bind(ctx);
    ctx.setExtraHTTPHeaders = (headers) => (seen.push(headers), setHeaders(headers));
    return ctx;
  };
  try {
    await simulateUser(browser, 1, config);
    await simulateUser(browser, 2, makeConfig(`${server.baseUrl}/`));
  } finally {
    browser.newContext = original;
  }
  assert.equal(seen.length, 1, 'default run sets no extra headers');
  assert.equal(seen[0]['X-Run'], '1');
  assert.match(seen[0]['Cache-Control'], /no-cache/);
});
