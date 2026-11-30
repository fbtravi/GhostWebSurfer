'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadConfig, redactConfig, ConfigError } = require('../src/config');

const load = (argv = [], env = {}) => loadConfig({ argv, env, now: new Date(2025, 0, 2, 3, 4, 5), cwd: '/tmp/gws' });

test('uses defaults when nothing is configured', () => {
  const config = load();
  assert.equal(config.TOTAL_USERS, 5);
  assert.equal(config.WAIT_MS, 2000);
  assert.equal(config.OUTPUT_MODE, 'file');
  assert.equal(config.HEADLESS, true);
  assert.equal(config.FAIL_ON_HTTP_STATUS, 400);
  assert.equal(config.LOG_FILE, '/tmp/gws/output/ghostwebsurfer-20250102-030405.log');
});

test('WAIT_MS=0 is honoured instead of falling back to the default', () => {
  assert.equal(load([], { WAIT_MS: '0' }).WAIT_MS, 0);
  assert.equal(load(['--wait', '0']).WAIT_MS, 0);
});

test('CLI flags take precedence over environment variables', () => {
  const config = load(['--users', '7', '--url', 'https://a.test'], { TOTAL_USERS: '3', TARGET_URL: 'https://b.test' });
  assert.equal(config.TOTAL_USERS, 7);
  assert.equal(config.URL, 'https://a.test');
});

test('rejects invalid values with a clear message', () => {
  assert.throws(() => load([], { TOTAL_USERS: '0' }), /TOTAL_USERS must be >= 1/);
  assert.throws(() => load([], { CONCURRENCY: 'abc' }), /CONCURRENCY must be an integer/);
  assert.throws(() => load([], { TARGET_URL: 'not a url' }), /not a valid URL/);
  assert.throws(() => load([], { TARGET_URL: 'ftp://x.test' }), /must use http or https/);
  assert.throws(() => load([], { OUTPUT_MODE: 'pdf' }), /OUTPUT_MODE must be one of file, dashboard, quiet, json/);
  assert.throws(() => load(['--bogus']), ConfigError);
  assert.throws(() => load([], { MAX_ERROR_RATE: '101' }), /<= 100/);
});

test('supports several URLs, headed mode and quiet shortcut', () => {
  const config = load(['-u', 'https://a.test,https://b.test', '--headed', '-q']);
  assert.deepEqual(config.URLS, ['https://a.test', 'https://b.test']);
  assert.equal(config.HEADLESS, false);
  assert.equal(config.OUTPUT_MODE, 'quiet');
});

test('parses think time, viewport, headers and cookies', () => {
  const config = load(['--think-time', '100-300', '--viewport', '1280x720', '--header', 'X-Test: 1', '--cookie', 'a=b; c=d'], {
    EXTRA_HEADERS: '{"X-Env":"2"}',
  });
  assert.deepEqual(config.THINK_TIME, { min: 100, max: 300 });
  assert.deepEqual(config.VIEWPORT, { width: 1280, height: 720 });
  assert.deepEqual(config.EXTRA_HEADERS, { 'X-Env': '2', 'X-Test': '1' });
  assert.deepEqual(
    config.COOKIES.map((c) => [c.name, c.value]),
    [
      ['a', 'b'],
      ['c', 'd'],
    ],
  );
});

test('an explicit LOG_FILE disables the timestamped name; report files share its base', () => {
  const config = load(['--format', 'json,csv'], { LOG_FILE: 'run.txt' });
  assert.equal(config.LOG_FILE, '/tmp/gws/run.txt');
  assert.equal(config.REPORT_BASE, '/tmp/gws/run');
  assert.deepEqual(config.REPORT_FORMATS, ['json', 'csv']);
});

test('network throttling is chromium only', () => {
  assert.throws(() => load(['--browser', 'firefox', '--network', '4g']), /only supported with the chromium/);
});

test('redactConfig never leaks secrets', () => {
  const config = load(
    [
      '--basic-auth',
      'bob:s3cret',
      '--header',
      'Authorization: Bearer abc',
      '--cookie',
      'sid=topsecret',
      '--proxy',
      'http://u:pw@proxy.test:3128',
    ],
    {
      INFLUX_TOKEN: 'tok123',
    },
  );
  const dump = JSON.stringify(redactConfig(config));
  for (const secret of ['s3cret', 'Bearer abc', 'topsecret', 'pw@', 'tok123']) assert.ok(!dump.includes(secret), `${secret} leaked`);
  assert.ok(dump.includes('Authorization'));
});
