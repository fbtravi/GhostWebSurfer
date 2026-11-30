'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { redactConfig } = require('./config');
const { version } = require('../package.json');

const CSV_COLUMNS = [
  'userId',
  'iteration',
  'scenario',
  'url',
  'status',
  'ok',
  'errorType',
  'error',
  'loadTime',
  'settleTime',
  'totalTime',
  'ttfb',
  'domContentLoaded',
  'fcp',
  'lcp',
  'cls',
  'requests',
  'failedRequests',
  'bytes',
  'startedAt',
];

const fmtMs = (value) => (value === null || value === undefined ? 'n/a' : `${Math.round(value)}ms`);

function fmtBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

/**
 * Builds the machine-readable report of a run. Secrets are never included.
 * @param {{config: object, stats: import('./stats-collector'), durationSeconds: number, interrupted?: boolean, resources?: object, warnings?: string[], comparison?: object|null, thresholds?: object|null}} input
 */
function buildReport({
  config,
  stats,
  durationSeconds,
  interrupted = false,
  resources = null,
  warnings = [],
  comparison = null,
  thresholds = null,
}) {
  const topN = config.TOP_N || 10;
  return {
    schemaVersion: 1,
    tool: 'ghost-web-surfer',
    version,
    startedAt: config.STARTED_AT,
    durationSeconds: Number(durationSeconds),
    interrupted,
    config: redactConfig(config),
    overall: stats.getOverallStats(),
    slowestRequests: stats.getSlowestRequests(topN),
    slowestUrls: stats.getSlowestUrls(topN),
    topDomains: stats.getTopDomains(topN),
    sessions: stats.getSessions(),
    resources,
    warnings,
    comparison,
    thresholds,
  };
}

/**
 * Plain text summary used by the log file and the console.
 * @param {ReturnType<typeof buildReport>} report
 */
function formatSummary(report) {
  const { overall: o } = report;
  const topN = report.config.TOP_N || 10;
  const lines = [];
  lines.push('--- Simulation Summary ---');
  lines.push(`Total Duration: ${report.durationSeconds}s${report.interrupted ? ' (INTERRUPTED - partial results)' : ''}`);
  lines.push('');
  lines.push('Overall Stats:');
  lines.push(`  - Successes      : ${o.successCount}`);
  lines.push(`  - Errors         : ${o.errorCount} (${o.errorRate.toFixed(2)}%)`);
  const errorTypes = Object.entries(o.errorsByType);
  if (errorTypes.length > 0) lines.push(`  - Error types    : ${errorTypes.map(([type, n]) => `${type}=${n}`).join(', ')}`);
  lines.push(`  - Total Requests : ${o.totalRequests} (failed: ${o.failedRequests}, HTTP >= 400: ${o.httpErrorRequests})`);
  lines.push(`  - Transferred    : ${fmtBytes(o.transferredBytes)}`);
  lines.push(`  - Avg Reqs/User  : ${o.avgRequestsPerUser}`);
  lines.push(`  - Avg Time/User  : ${o.avgTimeInSeconds}s`);

  const metricRows = [
    ['Page load', o.loadTime],
    ['TTFB', o.ttfb],
    ['FCP', o.fcp],
    ['LCP', o.lcp],
    ['Settle time', o.settleTime],
    ['Session total', o.totalTime],
  ].filter(([, s]) => s.count > 0);
  if (metricRows.length > 0) {
    lines.push('');
    lines.push('Timings (ms):');
    lines.push(`  ${'metric'.padEnd(14)} ${['min', 'median', 'mean', 'p90', 'p95', 'p99', 'max'].map((h) => h.padStart(8)).join('')}`);
    for (const [name, s] of metricRows) {
      const values = [s.min, s.median, s.mean, s.p90, s.p95, s.p99, s.max].map((v) => String(Math.round(v)).padStart(8));
      lines.push(`  ${name.padEnd(14)} ${values.join('')}`);
    }
    if (o.cls.count > 0) lines.push(`  CLS median: ${o.cls.median.toFixed(3)}  p95: ${o.cls.p95.toFixed(3)}`);
  }

  const statuses = Object.entries(o.statusCodes);
  if (statuses.length > 0) {
    lines.push('');
    lines.push(`Status codes: ${statuses.map(([code, n]) => `${code}=${n}`).join(', ')}`);
  }
  const types = Object.entries(o.resourceTypes);
  if (types.length > 0) {
    lines.push('Resource types: ' + types.map(([type, s]) => `${type}=${s.count} (${fmtBytes(s.bytes)})`).join(', '));
  }

  if (report.slowestRequests.length > 0) {
    lines.push('');
    lines.push(`--- Top ${topN} Slowest Requests ---`);
    for (const req of report.slowestRequests) lines.push(`${`${req.duration.toFixed(0)}ms`.padStart(8)} | ${req.url}`);
  }
  if (report.slowestUrls.length > 0) {
    lines.push('');
    lines.push(`--- Top ${topN} Slowest URLs (average) ---`);
    for (const item of report.slowestUrls) {
      lines.push(`${`${item.avgDuration.toFixed(0)}ms`.padStart(8)} avg | ${String(item.count).padStart(4)}x | ${item.url}`);
    }
  }
  if (report.topDomains.length > 0) {
    lines.push('');
    lines.push(`--- Top ${topN} Accessed Domains ---`);
    for (const item of report.topDomains) lines.push(`${String(item.count).padStart(5)} reqs | ${item.domain}`);
  }

  if (report.resources && report.resources.samples > 0) {
    const r = report.resources;
    lines.push('');
    lines.push(
      `Load generator: CPU avg ${r.cpuAvgPercent.toFixed(0)}% / max ${r.cpuMaxPercent.toFixed(0)}% (${r.cpuCores} cores), ` +
        `memory max ${r.memoryMaxPercent.toFixed(0)}%, node RSS max ${r.nodeRssMaxMb.toFixed(0)}MB`,
    );
  }
  if (report.comparison) {
    lines.push('');
    lines.push(`--- Comparison with baseline (${report.comparison.baselineStartedAt || 'unknown date'}) ---`);
    const num = (v) => String(v === null ? 'n/a' : v.toFixed(2)).padStart(10);
    for (const m of report.comparison.metrics) {
      const change = m.changePercent === null ? 'n/a' : `${m.changePercent >= 0 ? '+' : ''}${m.changePercent.toFixed(1)}%`;
      lines.push(`  ${m.name.padEnd(16)} ${num(m.baseline)} -> ${num(m.current)}  (${change})`);
    }
  }
  if (report.warnings.length > 0) {
    lines.push('');
    for (const warning of report.warnings) lines.push(`WARNING: ${warning}`);
  }
  if (report.thresholds) {
    lines.push('');
    if (report.thresholds.passed) lines.push('Thresholds: PASSED');
    else for (const violation of report.thresholds.violations) lines.push(`THRESHOLD VIOLATED: ${violation}`);
  }
  lines.push('--------------------------');
  return lines.join('\n');
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * @param {object[]} sessions
 */
function toCsv(sessions) {
  const rows = sessions.map((session) => CSV_COLUMNS.map((column) => csvCell(session[column])).join(','));
  return [CSV_COLUMNS.join(','), ...rows].join('\n') + '\n';
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function table(headers, rows) {
  const head = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
  const body = rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('');
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/**
 * Self-contained HTML report.
 * @param {ReturnType<typeof buildReport>} report
 */
function toHtml(report) {
  const { overall: o } = report;
  const stat = (name, s) => [
    name,
    s.count,
    fmtMs(s.min),
    fmtMs(s.median),
    fmtMs(s.mean),
    fmtMs(s.p90),
    fmtMs(s.p95),
    fmtMs(s.p99),
    fmtMs(s.max),
  ];
  const timingRows = [
    stat('Page load', o.loadTime),
    stat('TTFB', o.ttfb),
    stat('FCP', o.fcp),
    stat('LCP', o.lcp),
    stat('Settle time', o.settleTime),
    stat('Session total', o.totalTime),
  ];
  const verdict = report.thresholds ? (report.thresholds.passed ? 'PASSED' : 'FAILED') : 'n/a';

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>GhostWebSurfer report</title>
<style>
body{font-family:system-ui,sans-serif;margin:2rem auto;max-width:1100px;padding:0 1rem;color:#222}
table{border-collapse:collapse;margin:.5rem 0 1.5rem;width:100%}th,td{border:1px solid #ddd;padding:.3rem .6rem;text-align:left;font-size:.9rem}
th{background:#f3f3f3}td{word-break:break-all}.kpi{display:flex;gap:1rem;flex-wrap:wrap}.kpi div{background:#f3f3f3;padding:.6rem 1rem;border-radius:6px}
.bad{color:#b00020}.good{color:#0a7d32}
</style></head><body>
<h1>GhostWebSurfer report</h1>
<p>Started ${escapeHtml(report.startedAt)} &middot; duration ${escapeHtml(report.durationSeconds)}s &middot; ${escapeHtml(report.config.URLS.join(', '))}${report.interrupted ? ' &middot; <b class="bad">interrupted</b>' : ''}</p>
<div class="kpi">
<div>Sessions<br><b>${o.totalSessions}</b></div>
<div>Successes<br><b class="good">${o.successCount}</b></div>
<div>Errors<br><b class="${o.errorCount ? 'bad' : 'good'}">${o.errorCount} (${o.errorRate.toFixed(2)}%)</b></div>
<div>Requests<br><b>${o.totalRequests}</b></div>
<div>Transferred<br><b>${escapeHtml(fmtBytes(o.transferredBytes))}</b></div>
<div>Thresholds<br><b class="${verdict === 'FAILED' ? 'bad' : 'good'}">${verdict}</b></div>
</div>
<h2>Timings</h2>
${table(['Metric', 'Samples', 'min', 'median', 'mean', 'p90', 'p95', 'p99', 'max'], timingRows)}
<h2>Status codes</h2>
${table(['Status', 'Requests'], Object.entries(o.statusCodes))}
<h2>Resource types</h2>
${table(
  ['Type', 'Requests', 'Bytes'],
  Object.entries(o.resourceTypes).map(([t, s]) => [t, s.count, fmtBytes(s.bytes)]),
)}
<h2>Errors by type</h2>
${table(['Type', 'Sessions'], Object.entries(o.errorsByType))}
<h2>Slowest requests</h2>
${table(
  ['Duration', 'Status', 'URL'],
  report.slowestRequests.map((r) => [fmtMs(r.duration), r.status ?? 'n/a', r.url]),
)}
<h2>Slowest URLs (average)</h2>
${table(
  ['Avg', 'Max', 'Count', 'URL'],
  report.slowestUrls.map((u) => [fmtMs(u.avgDuration), fmtMs(u.maxDuration), u.count, u.url]),
)}
<h2>Top domains</h2>
${table(
  ['Domain', 'Requests'],
  report.topDomains.map((d) => [d.domain, d.count]),
)}
<h2>Sessions</h2>
${table(
  ['User', 'Iter', 'URL', 'Status', 'Result', 'Load', 'TTFB', 'Requests'],
  report.sessions.map((s) => [
    s.userId,
    s.iteration,
    s.url,
    s.status ?? 'n/a',
    s.ok ? 'ok' : `${s.errorType}: ${s.error}`,
    fmtMs(s.loadTime),
    fmtMs(s.ttfb),
    s.requests,
  ]),
)}
${report.warnings.length ? `<h2>Warnings</h2><ul>${report.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>` : ''}
${report.thresholds && !report.thresholds.passed ? `<h2>Threshold violations</h2><ul>${report.thresholds.violations.map((v) => `<li class="bad">${escapeHtml(v)}</li>`).join('')}</ul>` : ''}
</body></html>
`;
}

/**
 * Writes the requested report formats next to the log file.
 * @returns {string[]} Paths written.
 */
function writeReports(report, config) {
  const written = [];
  for (const format of config.REPORT_FORMATS) {
    const file = `${config.REPORT_BASE}.${format}`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const content = format === 'json' ? `${JSON.stringify(report, null, 2)}\n` : format === 'csv' ? toCsv(report.sessions) : toHtml(report);
    fs.writeFileSync(file, content);
    written.push(file);
  }
  return written;
}

module.exports = { buildReport, formatSummary, toCsv, toHtml, writeReports, fmtMs, fmtBytes, CSV_COLUMNS };
