'use strict';

const fs = require('node:fs');
const os = require('node:os');
const pLimit = require('p-limit');

const { ConfigError } = require('./config');
const { BrowserPool } = require('./browser-pool');
const { classifyError } = require('./errors');
const { createOutputHandler } = require('./output-handlers');
const { buildReport, writeReports } = require('./reports');
const { createEmptyResult, simulateUser } = require('./simulator');
const { pickScenario } = require('./scenarios');
const { pickDevice } = require('./context-options');
const { compareReports, evaluateThresholds } = require('./thresholds');
const { exportMetrics } = require('./metrics-export');
const ResourceMonitor = require('./resource-monitor');
const StatsCollector = require('./stats-collector');

const HIGH_CPU_PERCENT = 90;

/** Sleeps for `ms`, resolving early when the signal is aborted. */
function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (ms <= 0 || signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

function thinkDelay({ min, max }) {
  return min === max ? min : Math.round(min + Math.random() * (max - min));
}

function readBaseline(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * Runs the whole simulation: launches browsers, runs users with the configured
 * concurrency / ramp-up / iterations, aggregates stats and produces the reports.
 *
 * Aborting the signal stops scheduling new sessions, drops in-flight ones, closes the
 * browsers and still writes the partial results.
 *
 * @param {object} config Resolved configuration (see `loadConfig`).
 * @param {{signal?: AbortSignal, onQuit?: () => void, handler?: object, pool?: BrowserPool}} [options]
 */
async function runSimulation(config, options = {}) {
  const signal = options.signal || new AbortController().signal;
  try {
    pickDevice(config);
  } catch (error) {
    throw new ConfigError(error.message);
  }

  const stats = new StatsCollector(config);
  const handler = options.handler || createOutputHandler(config, stats, { onQuit: options.onQuit });
  const pool = options.pool || new BrowserPool(config);
  const monitor = new ResourceMonitor();
  const warnings = [];
  const startTime = Date.now();

  try {
    handler.start();

    const cores = os.cpus().length;
    if (config.CONCURRENCY > cores * 2) {
      warnings.push(
        `CONCURRENCY=${config.CONCURRENCY} is more than twice the ${cores} CPU cores available: the load generator may become the bottleneck and skew timings. ` +
          'Use fewer concurrent users, BROWSER_INSTANCES, or several machines.',
      );
    }
    warnings.forEach((warning) => handler.logMessage(warning, 'warn'));

    const onAbort = () => pool.close();
    signal.addEventListener('abort', onAbort, { once: true });

    try {
      await pool.start();
    } catch (error) {
      signal.removeEventListener('abort', onAbort);
      if (signal.aborted) return await finish();
      throw new Error(`Could not launch ${config.BROWSER}: ${error.message.split('\n')[0]} (did you run "npm run setup"?)`);
    }

    monitor.start();
    const limit = pLimit(config.CONCURRENCY);
    const deadline = config.DURATION_SECONDS > 0 ? startTime + config.DURATION_SECONDS * 1000 : null;
    const rampMs = config.RAMP_UP_SECONDS * 1000;

    const runSession = async (userId, iteration, scenario) => {
      for (let attempt = 0; ; attempt++) {
        let result;
        try {
          const browser = await pool.acquire(userId);
          result = await simulateUser(browser, userId, config, { scenario, iteration });
        } catch (error) {
          result = createEmptyResult(userId, iteration, scenario);
          result.ok = false;
          result.error = error;
          result.errorType = classifyError(error);
        }
        if (result.errorType === 'browser-crash' && attempt < config.BROWSER_RETRIES && !signal.aborted) {
          handler.logMessage(`User ${userId}: browser crashed, retrying (${attempt + 1}/${config.BROWSER_RETRIES})`, 'warn');
          continue;
        }
        return result;
      }
    };

    const runUser = async (userId) => {
      await sleep(startTime + Math.floor(((userId - 1) / config.TOTAL_USERS) * rampMs) - Date.now(), signal);
      for (let iteration = 1; !signal.aborted; iteration++) {
        const result = await runSession(userId, iteration, pickScenario(config.SCENARIOS));
        // Sessions that were cut short by a shutdown are not real results.
        if (signal.aborted) return;
        stats.processResult(result);
        handler.logUserResult(result);

        const finished = deadline ? Date.now() >= deadline : iteration >= config.ITERATIONS;
        if (finished) return;
        await sleep(thinkDelay(config.THINK_TIME), signal);
      }
    };

    try {
      await Promise.all(Array.from({ length: config.TOTAL_USERS }, (_, i) => limit(() => runUser(i + 1))));
    } finally {
      signal.removeEventListener('abort', onAbort);
      monitor.stop();
      await pool.close();
    }
    return await finish();
  } finally {
    await handler.close();
  }

  async function finish() {
    const interrupted = signal.aborted;
    const resources = monitor.summary();
    if (resources.cpuMaxPercent !== null && resources.cpuMaxPercent >= HIGH_CPU_PERCENT) {
      warnings.push(
        `Load generator CPU reached ${resources.cpuMaxPercent.toFixed(0)}%: timings may be inflated by the client, not the server.`,
      );
    }
    if (pool.relaunches > 0) warnings.push(`The browser was relaunched ${pool.relaunches} time(s) after crashing.`);

    let comparison = null;
    if (config.BASELINE_FILE) {
      try {
        comparison = compareReports({ overall: stats.getOverallStats() }, readBaseline(config.BASELINE_FILE));
      } catch (error) {
        warnings.push(`Could not read baseline "${config.BASELINE_FILE}": ${error.message}`);
      }
    }

    const durationSeconds = ((Date.now() - startTime) / 1000).toFixed(2);
    const report = buildReport({ config, stats, durationSeconds, interrupted, resources, warnings, comparison });
    // Partial (interrupted) runs are not judged against the thresholds.
    report.thresholds = interrupted ? null : evaluateThresholds(report, config);

    const files = writeReports(report, config);
    const exports = await exportMetrics(report, config);
    for (const failed of exports.filter((e) => !e.ok))
      handler.logMessage(`Metrics export to ${failed.target} failed: ${failed.error}`, 'warn');
    await handler.complete(report);

    return { report, stats, files, exports };
  }
}

module.exports = { runSimulation, sleep };
