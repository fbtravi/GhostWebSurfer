'use strict';

const playwright = require('playwright');

/**
 * Converts a proxy URL (optionally with credentials) into Playwright's proxy option.
 * @param {string} server e.g. http://user:pass@host:3128
 */
function parseProxy(server) {
  const url = new URL(server);
  const proxy = { server: `${url.protocol}//${url.host}` };
  if (url.username) {
    proxy.username = decodeURIComponent(url.username);
    proxy.password = decodeURIComponent(url.password);
  }
  return proxy;
}

function buildLaunchOptions(config) {
  const args = [...config.BROWSER_ARGS];
  // Opt-in: removes the `navigator.webdriver` hint that some sites use for bot detection.
  if (config.STEALTH && config.BROWSER === 'chromium') args.push('--disable-blink-features=AutomationControlled');
  const options = { headless: config.HEADLESS, args };
  if (config.PROXY_SERVER) options.proxy = parseProxy(config.PROXY_SERVER);
  return options;
}

/**
 * A fixed set of browser processes. Users are spread round-robin over the slots and a
 * slot whose browser crashed is transparently relaunched on the next `acquire`.
 */
class BrowserPool {
  /**
   * @param {object} config
   * @param {{launch?: (config: object) => Promise<import('playwright').Browser>}} [options]
   */
  constructor(config, { launch } = {}) {
    this.config = config;
    this.size = config.BROWSER_INSTANCES || 1;
    this.launch = launch || ((cfg) => playwright[cfg.BROWSER].launch(buildLaunchOptions(cfg)));
    this.slots = new Array(this.size).fill(null);
    this.relaunches = 0;
    this.closed = false;
  }

  async start() {
    await Promise.all(Array.from({ length: this.size }, (_, i) => this.acquire(i + 1)));
  }

  /**
   * @param {number} userId
   * @returns {Promise<import('playwright').Browser>}
   */
  async acquire(userId) {
    for (;;) {
      if (this.closed) throw new Error('Browser pool is closed');
      const index = (userId - 1) % this.size;
      let promise = this.slots[index];
      if (!promise) {
        promise = this.launch(this.config);
        this.slots[index] = promise;
      }

      let browser;
      try {
        browser = await promise;
      } catch (error) {
        if (this.slots[index] === promise) this.slots[index] = null;
        throw error;
      }
      if (browser.isConnected()) return browser;

      if (this.slots[index] === promise) {
        this.slots[index] = null;
        this.relaunches++;
      }
    }
  }

  async close() {
    this.closed = true;
    const slots = this.slots.splice(0);
    await Promise.all(
      slots.map(async (promise) => {
        const browser = await Promise.resolve(promise).catch(() => null);
        if (browser) await browser.close().catch(() => {});
      }),
    );
  }
}

module.exports = { BrowserPool, buildLaunchOptions, parseProxy };
