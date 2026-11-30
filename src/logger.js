'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { formatSummary, fmtMs } = require('./reports');

/**
 * Truncates a URL for display only. `0` disables truncation.
 * @param {string} url
 * @param {number} max
 */
function displayUrl(url, max) {
  return max > 0 && url.length > max ? `${url.slice(0, max - 3)}...` : url;
}

function requestLine(req, maxUrl) {
  const outcome = req.failed ? `FAILED ${req.failure}` : req.status === null ? 'n/a' : String(req.status);
  const duration = req.duration >= 0 ? `${(req.duration / 1000).toFixed(3)}s` : 'n/a';
  return `  - [${duration}] ${outcome} ${displayUrl(req.url, maxUrl)}`;
}

/**
 * Formats the log entry of one user session.
 * @param {import('./simulator').UserResult} result
 * @param {{maxUrl?: number}} [options]
 */
function formatUserEntry(result, { maxUrl = 0 } = {}) {
  const { userId, iteration = 1, url, loadTime, requests = [], error } = result;
  const lines = [`--- User ${userId} (iteration ${iteration}) @ ${result.finishedAt || new Date().toISOString()} ---`];
  lines.push(`URL: ${url}`);
  if (result.status !== null && result.status !== undefined) lines.push(`Status: ${result.status}`);
  if (error) lines.push(`ERROR [${result.errorType || 'unknown'}]: ${error.message}`);

  if (!error) {
    const nav = result.navigation || {};
    const detail = [
      nav.ttfb != null && `TTFB ${fmtMs(nav.ttfb)}`,
      nav.domContentLoaded && `DOMContentLoaded ${fmtMs(nav.domContentLoaded)}`,
    ].filter(Boolean);
    lines.push(`Page Load Time: ${(loadTime / 1000).toFixed(3)}s${detail.length ? ` (${detail.join(', ')})` : ''}`);
    if (result.settleTime != null)
      lines.push(`Settle Time: ${(result.settleTime / 1000).toFixed(3)}s (waits after load, not part of load time)`);
    if (result.totalTime != null) lines.push(`Total Session Time: ${(result.totalTime / 1000).toFixed(3)}s`);
    const v = result.vitals;
    if (v && (v.fcp != null || v.lcp != null)) {
      lines.push(`Web Vitals: FCP ${fmtMs(v.fcp)}, LCP ${fmtMs(v.lcp)}, CLS ${v.cls == null ? 'n/a' : v.cls.toFixed(3)}`);
    }
  }

  const sorted = [...requests].sort((a, b) => b.duration - a.duration);
  lines.push(`Captured Requests (${sorted.length}):`);
  for (const req of sorted) lines.push(requestLine(req, maxUrl));
  return `${lines.join('\n')}\n\n`;
}

/**
 * Writes user entries and the final summary to the log file.
 * Entries are written in completion order; each one carries its finish timestamp.
 */
class Logger {
  constructor(config) {
    this.config = config;
    // Open synchronously so an unwritable output directory fails fast with a clear message.
    let fd;
    try {
      fs.mkdirSync(path.dirname(config.LOG_FILE), { recursive: true });
      fd = fs.openSync(config.LOG_FILE, 'w');
    } catch (error) {
      throw new Error(`Cannot write the log file ${config.LOG_FILE}: ${error.message}. Check the permissions of the output directory.`);
    }
    this.logStream = fs.createWriteStream(null, { fd });
    this.streamError = null;
    this.logStream.on('error', (error) => {
      this.streamError = error;
    });
    this.closed = false;
  }

  logUserResult(result) {
    if (this.closed) return;
    this.logStream.write(formatUserEntry(result, { maxUrl: this.config.LOG_URL_MAX_LENGTH }));
  }

  /**
   * Writes the summary and resolves once everything is flushed to disk.
   * @param {ReturnType<typeof import('./reports').buildReport>} report
   * @returns {Promise<void>}
   */
  close(report) {
    if (this.closed) return Promise.resolve();
    this.closed = true;
    return new Promise((resolve, reject) => {
      this.logStream.once('error', reject);
      this.logStream.end(`\n${formatSummary(report)}\n`, () => (this.streamError ? reject(this.streamError) : resolve()));
    });
  }
}

module.exports = Logger;
module.exports.formatUserEntry = formatUserEntry;
module.exports.displayUrl = displayUrl;
