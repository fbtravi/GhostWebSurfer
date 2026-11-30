'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const StatsCollector = require('../src/stats-collector');
const { percentile, summarize } = StatsCollector;

const req = (url, duration, extra = {}) => ({
  url,
  duration,
  resourceType: 'script',
  status: 200,
  failed: false,
  failure: null,
  bytes: 100,
  ...extra,
});
const session = (userId, loadTime, extra = {}) => ({
  userId,
  loadTime,
  settleTime: 10,
  totalTime: loadTime + 10,
  requests: [],
  navigation: { ttfb: 5 },
  vitals: {},
  ...extra,
});

test('percentile uses nearest rank', () => {
  const values = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(values, 50), 50);
  assert.equal(percentile(values, 95), 95);
  assert.equal(percentile(values, 99), 99);
  assert.equal(percentile([], 95), null);
});

test('summarize ignores non-numeric values', () => {
  const s = summarize([10, null, 30, undefined, 20]);
  assert.equal(s.count, 3);
  assert.equal(s.min, 10);
  assert.equal(s.max, 30);
  assert.equal(s.mean, 20);
  assert.equal(s.median, 20);
});

test('counts successes, errors, error rate and error types', () => {
  const stats = new StatsCollector({});
  stats.processResult(session(1, 1000));
  stats.processResult(session(2, 3000));
  stats.processResult({ ...session(3, 500), error: new Error('boom'), errorType: 'timeout' });
  const o = stats.getOverallStats();
  assert.equal(o.successCount, 2);
  assert.equal(o.errorCount, 1);
  assert.equal(o.errorRate.toFixed(2), '33.33');
  assert.equal(o.avgTimeInSeconds, '2.00');
  assert.deepEqual(o.errorsByType, { timeout: 1 });
  assert.equal(o.loadTime.count, 2, 'failed sessions are excluded from timing stats');
  assert.equal(o.loadTime.p95, 3000);
});

test('tracks status codes, failures, resource types and bytes', () => {
  const stats = new StatsCollector({});
  stats.processResult(
    session(1, 100, {
      requests: [
        req('https://a.test/x.js', 10),
        req('https://a.test/y.png', 20, { status: 404, resourceType: 'image', bytes: 50 }),
        req('https://b.test/z.js', -1, { status: null, failed: true, failure: 'net::ERR_FAILED', bytes: null }),
      ],
    }),
  );
  const o = stats.getOverallStats();
  assert.deepEqual(o.statusCodes, { 200: 1, 404: 1, failed: 1 });
  assert.equal(o.failedRequests, 1);
  assert.equal(o.httpErrorRequests, 1);
  assert.equal(o.transferredBytes, 150);
  assert.deepEqual(o.resourceTypes.image, { count: 1, bytes: 50 });
  assert.deepEqual(stats.getTopDomains(1), [{ domain: 'a.test', count: 2 }]);
});

test('slowest requests are bounded to TOP_N, sorted and honour excluded types', () => {
  const stats = new StatsCollector({ TOP_N: 3, EXCLUDE_RESOURCE_TYPES: ['xhr'] });
  const requests = Array.from({ length: 50 }, (_, i) => req(`https://a.test/${i}.js`, i));
  requests.push(req('https://a.test/api', 9999, { resourceType: 'xhr' }));
  stats.processResult(session(1, 1, { requests }));

  assert.deepEqual(
    stats.getSlowestRequests(10).map((r) => r.duration),
    [49, 48, 47],
  );
  assert.equal(stats.slowest.length, 3);
});

test('getSlowestRequests does not reorder internal state (no in-place sort)', () => {
  const stats = new StatsCollector({ TOP_N: 5 });
  stats.processResult(session(1, 1, { requests: [req('https://a.test/1', 5), req('https://a.test/2', 50)] }));
  const copy = stats.getSlowestRequests(5);
  copy.reverse();
  assert.equal(stats.getSlowestRequests(5)[0].duration, 50);
});

test('aggregates average duration per URL ignoring query strings', () => {
  const stats = new StatsCollector({});
  stats.processResult(
    session(1, 1, {
      requests: [req('https://a.test/app.js?v=1', 100), req('https://a.test/app.js?v=2', 300), req('https://a.test/b.js', 50)],
    }),
  );
  const [top] = stats.getSlowestUrls(1);
  assert.equal(top.url, 'https://a.test/app.js');
  assert.equal(top.count, 2);
  assert.equal(top.avgDuration, 200);
  assert.equal(top.maxDuration, 300);
});

test('tolerates invalid URLs', () => {
  const stats = new StatsCollector({});
  assert.doesNotThrow(() => stats.processResult(session(1, 1, { requests: [req('not-a-url', 5)] })));
});
