'use strict';

const { devices } = require('playwright');

const DEFAULT_VIEWPORT = { width: 1920, height: 1080 };

/**
 * @param {object} config
 * @returns {object|null} The Playwright device descriptor, if a device is configured.
 */
function pickDevice(config) {
  if (!config.DEVICE) return null;
  const device = devices[config.DEVICE];
  if (!device) {
    throw new Error(`Unknown device "${config.DEVICE}". See https://playwright.dev/docs/emulation#devices`);
  }
  return device;
}

/**
 * Builds a Chromium-like User-Agent that matches the real browser version.
 * @param {import('playwright').Browser} browser
 */
function stealthUserAgent(browser) {
  const major = String(browser.version()).split('.')[0];
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

/**
 * Builds the Playwright context options for one simulated user.
 * Each user gets a fresh context (empty cache, cookies and storage).
 * @param {import('playwright').Browser} browser
 * @param {object} config
 * @param {object|null} device
 */
function buildContextOptions(browser, config, device = null) {
  const options = {
    ...(device || { viewport: DEFAULT_VIEWPORT }),
    // Service workers would serve cached responses and hide real network timings.
    serviceWorkers: 'block',
    ignoreHTTPSErrors: config.IGNORE_HTTPS_ERRORS,
  };
  if (config.VIEWPORT) options.viewport = config.VIEWPORT;
  if (config.USER_AGENT) {
    options.userAgent = config.USER_AGENT;
  } else if (config.STEALTH && !device && browser.browserType().name() === 'chromium') {
    options.userAgent = stealthUserAgent(browser);
  }
  if (config.BASIC_AUTH) options.httpCredentials = config.BASIC_AUTH;
  return options;
}

module.exports = { pickDevice, buildContextOptions, stealthUserAgent, DEFAULT_VIEWPORT };
