'use strict';

const os = require('node:os');

function cpuTimes(cpus) {
  return cpus.reduce(
    (acc, { times }) => {
      const total = times.user + times.nice + times.sys + times.idle + times.irq;
      return { idle: acc.idle + times.idle, total: acc.total + total };
    },
    { idle: 0, total: 0 },
  );
}

/**
 * Samples local CPU and memory while the simulation runs, so that results skewed by
 * an overloaded load generator can be detected.
 */
class ResourceMonitor {
  constructor({ intervalMs = 1000, osModule = os, processRef = process } = {}) {
    this.intervalMs = intervalMs;
    this.os = osModule;
    this.process = processRef;
    this.cpuSamples = [];
    this.memSamples = [];
    this.rssMaxBytes = 0;
    this.timer = null;
    this.previous = null;
  }

  start() {
    this.previous = cpuTimes(this.os.cpus());
    this.timer = setInterval(() => this.sample(), this.intervalMs);
    this.timer.unref();
  }

  sample() {
    const current = cpuTimes(this.os.cpus());
    const totalDelta = current.total - this.previous.total;
    if (totalDelta > 0) {
      this.cpuSamples.push((1 - (current.idle - this.previous.idle) / totalDelta) * 100);
    }
    this.previous = current;
    this.memSamples.push((1 - this.os.freemem() / this.os.totalmem()) * 100);
    this.rssMaxBytes = Math.max(this.rssMaxBytes, this.process.memoryUsage().rss);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  summary() {
    const avg = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
    const max = (values) => (values.length ? Math.max(...values) : null);
    return {
      samples: this.cpuSamples.length,
      cpuAvgPercent: avg(this.cpuSamples),
      cpuMaxPercent: max(this.cpuSamples),
      memoryAvgPercent: avg(this.memSamples),
      memoryMaxPercent: max(this.memSamples),
      nodeRssMaxMb: this.rssMaxBytes / 1024 / 1024,
      cpuCores: this.os.cpus().length,
    };
  }
}

module.exports = ResourceMonitor;
