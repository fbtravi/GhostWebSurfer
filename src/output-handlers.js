'use strict';

const cliProgress = require('cli-progress');

const Logger = require('./logger');
const { redactConfig } = require('./config');
const { formatSummary } = require('./reports');

/**
 * Output handlers share one interface so the runner does not care how results are shown:
 *   start(), logUserResult(result), logMessage(message, level), complete(report), close()
 */

function printConfig(config) {
  console.log('--- Simulation Configuration ---');
  for (const [key, value] of Object.entries(redactConfig(config))) {
    if (key === 'SCENARIOS') continue;
    const shown = value !== null && typeof value === 'object' ? JSON.stringify(value) : value;
    console.log(`${key.padEnd(30)}: ${shown}`);
  }
  console.log('--------------------------------\n');
}

/** Progress bar on the console plus a detailed text log file. */
class FileHandler {
  constructor(config) {
    this.config = config;
    this.logger = new Logger(config);
    this.progress = new cliProgress.SingleBar({}, cliProgress.Presets.shades_classic);
    this.total = config.TOTAL_USERS * config.ITERATIONS;
    this.done = 0;
  }

  start() {
    printConfig(this.config);
    console.log('Starting user simulation...');
    this.progress.start(this.total, 0);
  }

  logUserResult(result) {
    this.logger.logUserResult(result);
    this.done++;
    if (this.done > this.total) {
      this.total = this.done;
      this.progress.setTotal(this.total);
    }
    this.progress.update(this.done);
  }

  logMessage(message, level = 'info') {
    console.error(`\n${level.toUpperCase()}: ${message}`);
  }

  async complete(report) {
    this.progress.stop();
    await this.logger.close(report);
    console.log(`\n${formatSummary(report)}`);
    console.log(
      `\nSimulation ${report.interrupted ? 'interrupted' : 'complete'} in ${report.durationSeconds}s. Log saved to ${this.config.LOG_FILE}`,
    );
  }

  async close() {}
}

/** No console output (except warnings/errors on stderr); still writes the log file. */
class QuietHandler {
  constructor(config) {
    this.logger = new Logger(config);
  }

  start() {}

  logUserResult(result) {
    this.logger.logUserResult(result);
  }

  logMessage(message, level = 'info') {
    if (level !== 'info') console.error(`${level.toUpperCase()}: ${message}`);
  }

  async complete(report) {
    await this.logger.close(report);
  }

  async close() {}
}

/** Prints the JSON report on stdout only; diagnostics go to stderr. */
class JsonHandler {
  start() {}

  logUserResult() {}

  logMessage(message, level = 'info') {
    if (level !== 'info') console.error(`${level.toUpperCase()}: ${message}`);
  }

  async complete(report) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  }

  async close() {}
}

/** Adapter around the blessed dashboard (loaded lazily). */
class DashboardHandler {
  constructor(config, stats, { onQuit } = {}) {
    const Dashboard = require('./dashboard');
    this.dashboard = new Dashboard(config, stats, { onQuit });
    this.lastReport = null;
  }

  start() {}

  logUserResult(result) {
    this.dashboard.logUserResult(result);
  }

  logMessage(message, level = 'info') {
    this.dashboard.logMessage(message, level);
  }

  async complete(report) {
    this.lastReport = report;
    this.dashboard.setCompleteStatus(report.durationSeconds, report.interrupted);
    if (!report.interrupted) await this.dashboard.waitForQuit();
  }

  async close() {
    this.dashboard.destroy();
    if (this.lastReport) console.log(formatSummary(this.lastReport));
  }
}

/**
 * @param {object} config
 * @param {import('./stats-collector')} stats
 * @param {{onQuit?: () => void}} [hooks]
 */
function createOutputHandler(config, stats, hooks = {}) {
  switch (config.OUTPUT_MODE) {
    case 'dashboard':
      return new DashboardHandler(config, stats, hooks);
    case 'quiet':
      return new QuietHandler(config);
    case 'json':
      return new JsonHandler();
    default:
      return new FileHandler(config);
  }
}

module.exports = { createOutputHandler, FileHandler, QuietHandler, JsonHandler, DashboardHandler };
