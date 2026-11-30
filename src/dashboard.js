'use strict';

const blessed = require('blessed');
const contrib = require('blessed-contrib');

const { displayUrl } = require('./logger');
const { redactConfig } = require('./config');

/**
 * Terminal dashboard (blessed). It is only loaded in dashboard mode and is used through
 * the output-handler interface, so it can be replaced without touching the runner.
 */
class Dashboard {
  /**
   * @param {object} config
   * @param {import('./stats-collector')} statsCollector
   * @param {{onQuit?: () => void, screen?: object}} [options]
   */
  constructor(config, statsCollector, { onQuit, screen } = {}) {
    this.config = config;
    this.statsCollector = statsCollector;
    this.onQuit = onQuit || (() => {});
    this.screen =
      screen ||
      blessed.screen({
        smartCSR: true,
        title: 'GhostWebSurfer - Load Simulation Dashboard',
      });
    this.destroyed = false;
    this.quitRequested = false;
    this.quitPromise = new Promise((resolve) => {
      this.resolveQuit = resolve;
    });

    this.grid = new contrib.grid({ rows: 15, cols: 12, screen: this.screen });
    this.grid.set(0, 0, 1, 12, blessed.box, {
      content: '{center}{bold}GhostWebSurfer{/bold}{/center}',
      tags: true,
      style: { fg: 'white', bg: 'blue' },
    });

    this.responseTimeData = { title: 'Load Time (s)', x: [], y: [], style: { line: 'cyan' } };
    this.lineChart = this.grid.set(1, 0, 4, 8, contrib.line, {
      label: `Load Times (s) (last ${config.CHART_WINDOW})`,
      showLegend: true,
      legend: { width: 25 },
      style: { text: 'green', baseline: 'black' },
    });
    this.statsTable = this.grid.set(1, 8, 4, 4, contrib.table, {
      keys: true,
      fg: 'white',
      label: 'Request Stats',
      columnSpacing: 1,
      columnWidth: [18, 15],
      tags: true,
    });
    this.logPanel = this.grid.set(5, 0, 4, 8, contrib.log, { label: 'Event Log', fg: 'green', tags: true });
    this.domainTable = this.grid.set(5, 8, 4, 4, contrib.table, {
      keys: true,
      fg: 'white',
      label: 'Top Accessed Domains',
      columnSpacing: 1,
      columnWidth: [25, 8],
      tags: true,
    });
    this.slowestRequestsTable = this.grid.set(9, 0, 4, 12, contrib.table, {
      keys: true,
      fg: 'white',
      label: 'Top Slowest Requests (live)',
      columnSpacing: 1,
      columnWidth: [12, 100],
      tags: true,
    });
    this.configPanel = this.grid.set(13, 0, 2, 8, blessed.box, {
      label: 'Configuration',
      tags: true,
      style: { fg: 'white', border: { fg: 'cyan' } },
    });
    this.statusPanel = this.grid.set(13, 8, 2, 4, blessed.box, {
      label: 'Status',
      tags: true,
      style: { fg: 'white', border: { fg: 'cyan' } },
    });

    this.currentStatus = 'Executing...';
    this.updateStatusPanel();
    this.clockInterval = setInterval(() => this.updateStatusPanel(), 1000);

    this.screen.key(['escape', 'q', 'C-c'], () => this.requestQuit());
    this.screen.on('resize', () => this.refreshTables());

    this.renderConfig();
    this.refreshTables();
  }

  requestQuit() {
    if (this.quitRequested) return;
    this.quitRequested = true;
    this.onQuit();
    this.resolveQuit();
  }

  /** Resolves when the user pressed q / Esc / Ctrl+C. */
  waitForQuit() {
    return this.quitPromise;
  }

  renderConfig() {
    const safe = redactConfig(this.config);
    const items = [];
    for (const [key, value] of Object.entries(safe)) {
      if (value === null || (typeof value === 'object' && !Array.isArray(value))) continue;
      const shown = Array.isArray(value) ? `[${value.length} items]` : value;
      items.push(`{bold}${key}{/bold}: {white-fg}${shown}{/white-fg}`);
    }
    const lines = [];
    for (let i = 0; i < items.length; i += 4) lines.push(items.slice(i, i + 4).join(' | '));
    this.configPanel.setContent(lines.join('\n'));
  }

  /**
   * Table columns follow the terminal width so URLs never overflow small terminals.
   */
  urlColumnWidth() {
    return Math.max(20, (this.screen.width || 80) - 20);
  }

  refreshTables() {
    if (this.destroyed) return;
    const width = this.urlColumnWidth();
    this.slowestRequestsTable.options.columnWidth = [12, width];

    const stats = this.statsCollector.getOverallStats();
    const p95 = stats.loadTime.p95;
    this.statsTable.setData({
      headers: ['Metric', 'Value'],
      data: [
        ['Successes', String(stats.successCount)],
        ['Errors', `${stats.errorCount} (${stats.errorRate.toFixed(1)}%)`],
        ['Total Reqs', String(stats.totalRequests)],
        ['Failed Reqs', String(stats.failedRequests)],
        ['Avg Reqs/User', stats.avgRequestsPerUser],
        ['Avg Load', `${stats.avgTimeInSeconds} s`],
        ['p95 Load', p95 === null ? 'n/a' : `${(p95 / 1000).toFixed(2)} s`],
      ],
    });
    this.domainTable.setData({
      headers: ['Domain', 'Count'],
      data: this.statsCollector.getTopDomains(this.config.TOP_N).map((item) => [item.domain, String(item.count)]),
    });
    this.slowestRequestsTable.setData({
      headers: ['Duration', 'URL'],
      data: this.statsCollector
        .getSlowestRequests(this.config.TOP_N)
        .map((req) => [`${req.duration.toFixed(0).padStart(7)} ms`, displayUrl(req.url, width)]),
    });
    this.screen.render();
  }

  /**
   * @param {import('./simulator').UserResult} result
   */
  logUserResult({ userId, loadTime, error, errorType }) {
    if (error) {
      this.logPanel.log(
        `{red-fg}ERROR{/red-fg} | User ${userId} [${errorType || 'unknown'}]: ${error.message.split('\n')[0].substring(0, 80)}`,
      );
    } else {
      this.logPanel.log(`{green-fg}OK{/green-fg}    | User ${userId} loaded in ${(loadTime / 1000).toFixed(2)}s.`);
    }

    this.responseTimeData.x.push(String(userId));
    this.responseTimeData.y.push(error ? 0 : loadTime / 1000);
    if (this.responseTimeData.x.length > this.config.CHART_WINDOW) {
      this.responseTimeData.x.shift();
      this.responseTimeData.y.shift();
    }
    this.lineChart.setData([this.responseTimeData]);
    this.refreshTables();
  }

  /**
   * @param {string} message
   * @param {'info'|'warn'|'error'} [level]
   */
  logMessage(message, level = 'info') {
    const color = level === 'error' ? 'red-fg' : level === 'warn' ? 'yellow-fg' : 'blue-fg';
    this.logPanel.log(`{${color}}${level.toUpperCase().padEnd(5)} | ${message}{/${color}}`);
    this.screen.render();
  }

  updateStatusPanel() {
    const now = new Date();
    const color = this.currentStatus === 'Executing...' ? 'yellow-fg' : 'green-fg';
    this.statusPanel.setContent(
      `{center}{${color}}${this.currentStatus}{/${color}}\n${now.toLocaleDateString('en-US')} ${now.toLocaleTimeString('en-US')}{/center}`,
    );
    this.screen.render();
  }

  setCompleteStatus(totalDurationSeconds, interrupted = false) {
    clearInterval(this.clockInterval);
    this.currentStatus = interrupted ? 'Interrupted' : 'Complete!';
    this.statusPanel.setContent(
      `{center}{green-fg}${this.currentStatus}{/green-fg}\nFinished at ${new Date().toLocaleTimeString('en-US')}\nTotal Time: ${totalDurationSeconds}s\n\nPress q to exit.{/center}`,
    );
    this.logMessage('Simulation finished.');
    this.refreshTables();
  }

  /** Restores the terminal. Safe to call more than once. */
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearInterval(this.clockInterval);
    this.screen.destroy();
  }
}

module.exports = Dashboard;
