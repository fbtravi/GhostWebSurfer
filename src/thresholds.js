'use strict';

function percentChange(baseline, current) {
  if (baseline === null || baseline === undefined || current === null || current === undefined) return null;
  if (baseline === 0) return current === 0 ? 0 : null;
  return ((current - baseline) / baseline) * 100;
}

/**
 * Compares the current report with a previous JSON report (baseline).
 * Positive `changePercent` means the current run is worse/higher.
 * @param {object} current
 * @param {object} baseline
 */
function compareReports(current, baseline) {
  const pick = (report) => ({
    loadTimeMean: report.overall?.loadTime?.mean ?? null,
    loadTimeMedian: report.overall?.loadTime?.median ?? null,
    loadTimeP95: report.overall?.loadTime?.p95 ?? null,
    errorRate: report.overall?.errorRate ?? null,
  });
  const base = pick(baseline);
  const now = pick(current);
  return {
    baselineStartedAt: baseline.startedAt ?? null,
    metrics: Object.keys(now).map((name) => ({
      name,
      baseline: base[name],
      current: now[name],
      changePercent: percentChange(base[name], now[name]),
    })),
  };
}

/**
 * Checks the run against the configured SLOs.
 * @param {object} report
 * @param {object} config
 * @returns {{passed: boolean, violations: string[]}}
 */
function evaluateThresholds(report, config) {
  const violations = [];
  const { overall } = report;

  if (overall.errorRate > config.MAX_ERROR_RATE) {
    violations.push(
      `Error rate ${overall.errorRate.toFixed(2)}% exceeds the maximum of ${config.MAX_ERROR_RATE}% (${overall.errorCount}/${overall.totalSessions} sessions failed)`,
    );
  }

  const p95 = overall.loadTime.p95;
  if (config.MAX_P95_MS !== null && p95 !== null && p95 > config.MAX_P95_MS) {
    violations.push(`p95 load time ${Math.round(p95)}ms exceeds the maximum of ${config.MAX_P95_MS}ms`);
  }

  if (config.MAX_REGRESSION_PERCENT !== null && report.comparison) {
    const p95Change = report.comparison.metrics.find((m) => m.name === 'loadTimeP95')?.changePercent;
    if (p95Change !== null && p95Change !== undefined && p95Change > config.MAX_REGRESSION_PERCENT) {
      violations.push(`p95 load time regressed ${p95Change.toFixed(1)}% vs baseline (maximum ${config.MAX_REGRESSION_PERCENT}%)`);
    }
  }

  return { passed: violations.length === 0, violations };
}

module.exports = { compareReports, evaluateThresholds, percentChange };
