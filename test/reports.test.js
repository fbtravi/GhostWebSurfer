'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const StatsCollector = require('../src/stats-collector');
const { loadConfig } = require('../src/config');
const { buildReport, formatSummary, toCsv, toHtml, writeReports } = require('../src/reports');
const { formatUserEntry, displayUrl } = require('../src/logger');
const { toPrometheus, toStatsd, toInflux, exportMetrics } = require('../src/metrics-export');

const config = loadConfig({
  argv: ['--url', 'https://example.test', '--basic-auth', 'u:topsecret'],
  env: {},
  now: new Date(2025, 0, 1),
  cwd: os.tmpdir(),
});

const sampleResult = (userId, error) => ({
  userId,
  iteration: 1,
  scenario: 'https://example.test',
  url: 'https://example.test/?q=' + 'x'.repeat(150),
  status: error ? 503 : 200,
  loadTime: 1200 + userId * 100,
  settleTime: 2500,
  totalTime: 3800,
  navigation: { ttfb: 120, domContentLoaded: 800, load: 1200 },
  vitals: { fcp: 400, lcp: 900, cls: 0.01 },
  startedAt: '2025-01-01T00:00:00.000Z',
  finishedAt: '2025-01-01T00:00:04.000Z',
  requests: [
    {
      url: 'https://example.test/a.js?v=1&token=abc',
      method: 'GET',
      resourceType: 'script',
      duration: 300,
      status: 200,
      failed: false,
      failure: null,
      bytes: 2048,
    },
    {
      url: 'https://cdn.test/b.png',
      method: 'GET',
      resourceType: 'image',
      duration: 90,
      status: null,
      failed: true,
      failure: 'net::ERR_FAILED',
      bytes: null,
    },
  ],
  ...(error ? { error: new Error('HTTP 503, "bad"'), errorType: 'http' } : {}),
});

function makeReport() {
  const stats = new StatsCollector(config);
  [sampleResult(1), sampleResult(2), sampleResult(3, true)].forEach((r) => stats.processResult(r));
  return buildReport({ config, stats, durationSeconds: '12.34', thresholds: { passed: false, violations: ['too slow'] } });
}

test('log entries keep full URLs, show status/failures and a timestamp', () => {
  const entry = formatUserEntry(sampleResult(1));
  assert.match(entry, /@ 2025-01-01T00:00:04.000Z/);
  assert.ok(entry.includes('x'.repeat(150)), 'URL is not truncated by default');
  assert.match(entry, /\[0\.300s\] 200 https:\/\/example\.test\/a\.js\?v=1&token=abc/);
  assert.match(entry, /FAILED net::ERR_FAILED https:\/\/cdn\.test\/b\.png/);
  assert.match(entry, /Page Load Time: 1\.300s \(TTFB 120ms/);
  assert.match(entry, /Settle Time: 2\.500s/);

  const errorEntry = formatUserEntry(sampleResult(3, true));
  assert.match(errorEntry, /URL: https:\/\/example\.test/);
  assert.match(errorEntry, /ERROR \[http\]: HTTP 503/);
  assert.equal(displayUrl('abcdefghij', 6), 'abc...');
  assert.equal(displayUrl('abc', 0), 'abc');
});

test('summary lists percentiles, status codes and threshold violations', () => {
  const text = formatSummary(makeReport());
  assert.match(text, /Errors\s+: 1 \(33\.33%\)/);
  assert.match(text, /Error types\s+: http=1/);
  assert.match(text, /Page load\s+1300\s+1300\s+1350/);
  assert.match(text, /Status codes: 200=3, failed=3/);
  assert.match(text, /THRESHOLD VIOLATED: too slow/);
});

test('report json never contains secrets', () => {
  assert.ok(!JSON.stringify(makeReport()).includes('topsecret'));
});

test('csv quotes cells and has one row per session', () => {
  const csv = toCsv(makeReport().sessions);
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, 4);
  assert.match(lines[0], /^userId,iteration,scenario,url,status,ok,errorType,error,/);
  assert.ok(lines[3].includes('"HTTP 503, ""bad"""'));
});

test('html report escapes content', () => {
  const stats = new StatsCollector(config);
  stats.processResult({ ...sampleResult(1), url: 'https://example.test/<script>alert(1)</script>' });
  const html = toHtml(buildReport({ config, stats, durationSeconds: '1' }));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('writeReports writes the requested formats next to the log', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gws-'));
  const cfg = loadConfig({ argv: ['--url', 'https://example.test', '--format', 'json,csv,html', '--output', dir], env: {} });
  const stats = new StatsCollector(cfg);
  stats.processResult(sampleResult(1));
  const files = writeReports(buildReport({ config: cfg, stats, durationSeconds: '1' }), cfg);
  assert.deepEqual(
    files.map((f) => path.extname(f)),
    ['.json', '.csv', '.html'],
  );
  assert.equal(JSON.parse(fs.readFileSync(files[0], 'utf8')).overall.successCount, 1);
  fs.rmSync(dir, { recursive: true });
});

test('metrics exporters render prometheus, statsd and influx formats', () => {
  const report = makeReport();
  const prom = toPrometheus(report, 'example.test');
  assert.match(prom, /ghostwebsurfer_sessions_total\{result="success",target="example.test"\} 2/);
  assert.match(prom, /ghostwebsurfer_load_time_ms\{stat="p95",target="example.test"\} 1400/);
  assert.ok(toStatsd(report).includes('ghostwebsurfer.sessions_total_error:1|g'));
  const influx = toInflux(report, 'my host', 1000);
  assert.match(influx, /^ghostwebsurfer,target=my\\ host sessions_total_success=2,/);
  assert.match(influx, / 1000000000\n$/);
});

test('exportMetrics pushes to a Pushgateway and reports failures without throwing', async () => {
  let received;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      received = { url: req.url, body };
      res.writeHead(req.url.includes('fail') ? 500 : 200).end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const report = makeReport();

  const ok = await exportMetrics(report, { ...config, PUSHGATEWAY_URL: `${base}/` });
  assert.deepEqual(ok, [{ target: 'pushgateway', ok: true }]);
  assert.equal(received.url, '/metrics/job/ghostwebsurfer/instance/example.test');
  assert.match(received.body, /ghostwebsurfer_error_rate_percent/);

  const failed = await exportMetrics(report, { ...config, INFLUX_URL: `${base}/fail`, INFLUX_TOKEN: 't' });
  assert.equal(failed[0].ok, false);
  assert.match(failed[0].error, /HTTP 500/);
  server.close();
});

test('Logger fails fast with a clear message when the log file cannot be written', () => {
  const Logger = require('../src/logger');
  assert.throws(() => new Logger({ LOG_FILE: '/dev/null/nope/out.log' }), /Cannot write the log file .*Check the permissions/);
});
