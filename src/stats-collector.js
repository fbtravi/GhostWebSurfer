'use strict';

/**
 * Nearest-rank percentile of an ascending-sorted array.
 * @param {number[]} sorted
 * @param {number} p Percentile, 0-100.
 */
function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1];
}

/**
 * @param {Array<number|null|undefined>} values
 * @returns {{count: number, min: number|null, max: number|null, mean: number|null, median: number|null, p90: number|null, p95: number|null, p99: number|null}}
 */
function summarize(values) {
  const sorted = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) {
    return { count: 0, min: null, max: null, mean: null, median: null, p90: null, p95: null, p99: null };
  }
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    mean: sum / sorted.length,
    median: percentile(sorted, 50),
    p90: percentile(sorted, 90),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
  };
}

function urlKey(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return `${url.origin}${url.pathname}`;
  } catch {
    return rawUrl;
  }
}

/**
 * Collects and aggregates statistics from all user simulations.
 * Memory use is bounded: raw requests are never stored, only counters,
 * a top-N list of slow requests, per-URL aggregates and one row per session.
 */
class StatsCollector {
  constructor(config = {}) {
    this.config = config;
    this.topN = config.TOP_N || 10;
    this.excludeTypes = config.EXCLUDE_RESOURCE_TYPES || [];
    this.successCount = 0;
    this.errorCount = 0;
    this.totalLoadTime = 0;
    this.totalRequests = 0;
    this.failedRequests = 0;
    this.httpErrorRequests = 0;
    this.transferredBytes = 0;
    this.domainCounts = new Map();
    this.statusCodes = new Map();
    this.resourceTypes = new Map();
    this.errorsByType = new Map();
    this.urlStats = new Map();
    this.slowest = [];
    this.sessions = [];
    this.samples = { loadTime: [], settleTime: [], totalTime: [], ttfb: [], fcp: [], lcp: [], cls: [] };
  }

  /**
   * @param {import('./simulator').UserResult} result
   */
  processResult(result) {
    const { requests = [], error } = result;

    if (error) {
      this.errorCount++;
      const type = result.errorType || 'unknown';
      this.errorsByType.set(type, (this.errorsByType.get(type) || 0) + 1);
    } else {
      this.successCount++;
      this.totalLoadTime += result.loadTime;
      this.samples.loadTime.push(result.loadTime);
      this.samples.settleTime.push(result.settleTime);
      this.samples.totalTime.push(result.totalTime);
      this.samples.ttfb.push(result.navigation?.ttfb);
      this.samples.fcp.push(result.vitals?.fcp);
      this.samples.lcp.push(result.vitals?.lcp);
      this.samples.cls.push(result.vitals?.cls);
    }

    let sessionBytes = 0;
    let sessionFailed = 0;
    for (const req of requests) {
      this.totalRequests++;
      this.recordRequest(req);
      sessionBytes += req.bytes || 0;
      if (req.failed) sessionFailed++;
    }

    this.sessions.push({
      userId: result.userId,
      iteration: result.iteration ?? 1,
      scenario: result.scenario ?? result.url,
      url: result.url,
      status: result.status ?? null,
      ok: !error,
      errorType: error ? result.errorType || 'unknown' : null,
      error: error ? error.message : null,
      loadTime: result.loadTime,
      settleTime: result.settleTime ?? null,
      totalTime: result.totalTime ?? null,
      ttfb: result.navigation?.ttfb ?? null,
      domContentLoaded: result.navigation?.domContentLoaded ?? null,
      fcp: result.vitals?.fcp ?? null,
      lcp: result.vitals?.lcp ?? null,
      cls: result.vitals?.cls ?? null,
      requests: requests.length,
      failedRequests: sessionFailed,
      bytes: sessionBytes,
      startedAt: result.startedAt ?? null,
    });
  }

  recordRequest(req) {
    try {
      const { hostname } = new URL(req.url);
      this.domainCounts.set(hostname, (this.domainCounts.get(hostname) || 0) + 1);
    } catch {
      // Ignore URLs that cannot be parsed.
    }

    const statusKey = req.failed ? 'failed' : String(req.status ?? 'unknown');
    this.statusCodes.set(statusKey, (this.statusCodes.get(statusKey) || 0) + 1);
    if (req.failed) this.failedRequests++;
    else if (req.status >= 400) this.httpErrorRequests++;

    const type = req.resourceType || 'other';
    const typeStats = this.resourceTypes.get(type) || { count: 0, bytes: 0 };
    typeStats.count++;
    typeStats.bytes += req.bytes || 0;
    this.resourceTypes.set(type, typeStats);
    this.transferredBytes += req.bytes || 0;

    if (req.duration > -1 && !this.excludeTypes.includes(req.resourceType)) {
      this.trackSlowest(req);
      this.trackUrl(req);
    }
  }

  trackSlowest(req) {
    const last = this.slowest[this.slowest.length - 1];
    if (this.slowest.length >= this.topN && req.duration <= last.duration) return;
    this.slowest.push({ url: req.url, duration: req.duration, resourceType: req.resourceType, status: req.status });
    this.slowest.sort((a, b) => b.duration - a.duration);
    if (this.slowest.length > this.topN) this.slowest.pop();
  }

  trackUrl(req) {
    const key = urlKey(req.url);
    const entry = this.urlStats.get(key) || { url: key, count: 0, totalDuration: 0, maxDuration: 0, failed: 0 };
    entry.count++;
    entry.totalDuration += req.duration;
    entry.maxDuration = Math.max(entry.maxDuration, req.duration);
    if (req.failed || req.status >= 400) entry.failed++;
    this.urlStats.set(key, entry);
  }

  getOverallStats() {
    const total = this.successCount + this.errorCount;
    const avgTimeInSeconds = this.successCount > 0 ? (this.totalLoadTime / this.successCount / 1000).toFixed(2) : '0.00';
    const avgRequestsPerUser = total > 0 ? (this.totalRequests / total).toFixed(2) : '0.00';

    return {
      successCount: this.successCount,
      errorCount: this.errorCount,
      totalSessions: total,
      errorRate: total > 0 ? (this.errorCount / total) * 100 : 0,
      totalRequests: this.totalRequests,
      failedRequests: this.failedRequests,
      httpErrorRequests: this.httpErrorRequests,
      transferredBytes: this.transferredBytes,
      avgRequestsPerUser,
      avgTimeInSeconds,
      loadTime: summarize(this.samples.loadTime),
      settleTime: summarize(this.samples.settleTime),
      totalTime: summarize(this.samples.totalTime),
      ttfb: summarize(this.samples.ttfb),
      fcp: summarize(this.samples.fcp),
      lcp: summarize(this.samples.lcp),
      cls: summarize(this.samples.cls),
      statusCodes: Object.fromEntries([...this.statusCodes].sort()),
      resourceTypes: Object.fromEntries([...this.resourceTypes].sort((a, b) => b[1].count - a[1].count)),
      errorsByType: Object.fromEntries(this.errorsByType),
    };
  }

  /**
   * @param {number} [count]
   * @returns {{url: string, duration: number, resourceType: string, status: number|null}[]}
   */
  getSlowestRequests(count = 10) {
    return this.slowest.slice(0, count).map((req) => ({ ...req }));
  }

  /**
   * URLs ranked by average request duration (query strings are ignored).
   * @returns {{url: string, count: number, avgDuration: number, maxDuration: number, failed: number}[]}
   */
  getSlowestUrls(count = 10) {
    return [...this.urlStats.values()]
      .map((e) => ({ url: e.url, count: e.count, avgDuration: e.totalDuration / e.count, maxDuration: e.maxDuration, failed: e.failed }))
      .sort((a, b) => b.avgDuration - a.avgDuration)
      .slice(0, count);
  }

  /**
   * @returns {{domain: string, count: number}[]}
   */
  getTopDomains(count = 10) {
    return [...this.domainCounts]
      .map(([domain, n]) => ({ domain, count: n }))
      .sort((a, b) => b.count - a.count)
      .slice(0, count);
  }

  getSessions() {
    return this.sessions;
  }
}

module.exports = StatsCollector;
module.exports.StatsCollector = StatsCollector;
module.exports.summarize = summarize;
module.exports.percentile = percentile;
