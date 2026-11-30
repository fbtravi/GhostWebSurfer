'use strict';

const dgram = require('node:dgram');

const PREFIX = 'ghostwebsurfer';
const STAT_KEYS = ['min', 'median', 'mean', 'p90', 'p95', 'p99', 'max'];
const TIMING_GROUPS = { loadTime: 'load_time_ms', ttfb: 'ttfb_ms', fcp: 'fcp_ms', lcp: 'lcp_ms', cls: 'cls' };

/**
 * Flattens a report into `{name, value, labels}` gauges shared by all exporters.
 * @param {object} report
 */
function collectMetrics(report) {
  const { overall: o } = report;
  const metrics = [
    { name: 'sessions_total', value: o.successCount, labels: { result: 'success' } },
    { name: 'sessions_total', value: o.errorCount, labels: { result: 'error' } },
    { name: 'error_rate_percent', value: o.errorRate, labels: {} },
    { name: 'requests_total', value: o.totalRequests, labels: {} },
    { name: 'requests_failed_total', value: o.failedRequests, labels: {} },
    { name: 'transferred_bytes', value: o.transferredBytes, labels: {} },
    { name: 'duration_seconds', value: report.durationSeconds, labels: {} },
  ];
  for (const [key, name] of Object.entries(TIMING_GROUPS)) {
    if (o[key].count === 0) continue;
    for (const stat of STAT_KEYS) metrics.push({ name, value: o[key][stat], labels: { stat } });
  }
  return metrics;
}

const fieldName = (metric) => [metric.name, ...Object.values(metric.labels)].join('_');

function toPrometheus(report, target) {
  const lines = collectMetrics(report).map((metric) => {
    const labels = { ...metric.labels, target };
    const text = Object.entries(labels)
      .map(([k, v]) => `${k}="${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
      .join(',');
    return `${PREFIX}_${metric.name}{${text}} ${metric.value}`;
  });
  return `${lines.join('\n')}\n`;
}

function toStatsd(report) {
  return collectMetrics(report).map((metric) => `${PREFIX}.${fieldName(metric)}:${metric.value}|g`);
}

function escapeTag(value) {
  return String(value).replace(/([,= ])/g, '\\$1');
}

function toInflux(report, target, timestampMs = Date.now()) {
  const fields = collectMetrics(report)
    .map((metric) => `${fieldName(metric)}=${Number(metric.value)}`)
    .join(',');
  return `${PREFIX},target=${escapeTag(target)} ${fields} ${timestampMs * 1e6}\n`;
}

function sendUdp(host, port, lines) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    socket.send(Buffer.from(lines.join('\n')), port, host, (error) => {
      socket.close();
      if (error) reject(error);
      else resolve();
    });
  });
}

async function post(url, body, headers = {}) {
  const response = await fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'text/plain', ...headers } });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
}

/**
 * Exports metrics to every configured backend. Failures never abort the run.
 * @returns {Promise<{target: string, ok: boolean, error?: string}[]>}
 */
async function exportMetrics(report, config) {
  const target = new URL(config.URL).hostname;
  const tasks = [];

  if (config.STATSD_ADDR) {
    tasks.push(['statsd', () => sendUdp(config.STATSD_ADDR.host, config.STATSD_ADDR.port, toStatsd(report))]);
  }
  if (config.PUSHGATEWAY_URL) {
    const base = config.PUSHGATEWAY_URL.replace(/\/+$/, '');
    const url = `${base}/metrics/job/${PREFIX}/instance/${encodeURIComponent(target)}`;
    tasks.push(['pushgateway', () => post(url, toPrometheus(report, target))]);
  }
  if (config.INFLUX_URL) {
    const headers = config.INFLUX_TOKEN ? { Authorization: `Token ${config.INFLUX_TOKEN}` } : {};
    tasks.push(['influxdb', () => post(config.INFLUX_URL, toInflux(report, target), headers)]);
  }

  return Promise.all(
    tasks.map(async ([name, run]) => {
      try {
        await run();
        return { target: name, ok: true };
      } catch (error) {
        return { target: name, ok: false, error: error.message };
      }
    }),
  );
}

module.exports = { collectMetrics, toPrometheus, toStatsd, toInflux, exportMetrics };
