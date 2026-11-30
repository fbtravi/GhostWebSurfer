'use strict';

const { HttpStatusError, classifyError } = require('./errors');
const { pickDevice, buildContextOptions } = require('./context-options');
const { applyThrottling } = require('./throttling');

/**
 * @typedef {object} RequestInfo
 * @property {string} url
 * @property {string} method
 * @property {string} resourceType
 * @property {number} duration Milliseconds, -1 when unknown.
 * @property {number|null} status HTTP status, null when no response was received.
 * @property {boolean} failed True when the request failed at network level.
 * @property {string|null} failure Failure reason reported by the browser.
 * @property {number|null} bytes Transferred bytes (headers + body) when known.
 */

/**
 * @typedef {object} UserResult
 * @property {number} userId
 * @property {number} iteration
 * @property {string} scenario
 * @property {string} url
 * @property {string} finalUrl
 * @property {number|null} status Main document HTTP status.
 * @property {number} loadTime Real page load time in ms (navigation `load` event).
 * @property {number} settleTime Time spent waiting after load (network idle, WAIT_MS, buffer).
 * @property {number} totalTime Wall-clock duration of the whole session.
 * @property {{ttfb: number|null, domContentLoaded: number|null, load: number|null}} navigation
 * @property {{fcp: number|null, lcp: number|null, cls: number|null}} vitals
 * @property {RequestInfo[]} requests
 * @property {string} startedAt ISO timestamp.
 * @property {string} finishedAt ISO timestamp.
 * @property {boolean} ok
 * @property {Error} [error]
 * @property {string} [errorType]
 */

const WEB_VITALS_SCRIPT = `(() => {
  const vitals = (window.__gwsVitals = { fcp: null, lcp: null, cls: 0 });
  const observe = (type, handler) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(handler)).observe({ type, buffered: true });
    } catch (e) {}
  };
  observe('paint', (entry) => { if (entry.name === 'first-contentful-paint') vitals.fcp = entry.startTime; });
  observe('largest-contentful-paint', (entry) => { vitals.lcp = entry.startTime; });
  observe('layout-shift', (entry) => { if (!entry.hadRecentInput) vitals.cls += entry.value; });
})();`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function randomBetween({ min, max }) {
  return min === max ? min : Math.round(min + Math.random() * (max - min));
}

/**
 * Computes the request duration in ms. In Playwright `timing.startTime` is an epoch
 * timestamp and every other field (including `responseEnd`) is relative to it, so
 * the duration is `responseEnd` itself.
 * @param {{startTime: number, responseEnd: number}|null} timing
 * @param {number|undefined} fallbackStart Epoch ms recorded when the request started.
 * @param {number} [now] Epoch ms, injectable for tests.
 */
function computeDuration(timing, fallbackStart, now = Date.now()) {
  if (timing && timing.responseEnd > -1) return timing.responseEnd;
  if (fallbackStart) return now - fallbackStart;
  return -1;
}

async function runStep(page, step, timeout) {
  switch (step.action) {
    case 'goto':
      return page.goto(step.url, { waitUntil: 'load', timeout });
    case 'click':
      return page.click(step.selector, { timeout });
    case 'fill':
      return page.fill(step.selector, String(step.value), { timeout });
    case 'press':
      return page.press(step.selector, step.key, { timeout });
    case 'waitForSelector':
      return page.waitForSelector(step.selector, { timeout });
    case 'wait':
      return page.waitForTimeout(Number(step.ms));
    case 'scroll':
      return page.evaluate((y) => window.scrollBy(0, y === 'bottom' ? document.body.scrollHeight : Number(y)), step.y ?? 'bottom');
    default:
      throw new Error(`Unknown step action: ${step.action}`);
  }
}

async function readBrowserMetrics(page, collectVitals) {
  try {
    return await page.evaluate((withVitals) => {
      const nav = performance.getEntriesByType('navigation')[0];
      const vitals = withVitals ? window.__gwsVitals : null;
      return {
        navigation: nav
          ? {
              ttfb: nav.responseStart,
              domContentLoaded: nav.domContentLoadedEventEnd,
              load: nav.loadEventEnd,
            }
          : null,
        vitals: vitals ? { fcp: vitals.fcp, lcp: vitals.lcp, cls: vitals.cls } : null,
      };
    }, collectVitals);
  } catch {
    return { navigation: null, vitals: null };
  }
}

/**
 * @param {number} userId
 * @param {number} iteration
 * @param {{name: string, url: string}} scenario
 * @returns {UserResult}
 */
function createEmptyResult(userId, iteration, scenario) {
  return {
    userId,
    iteration,
    scenario: scenario.name,
    url: scenario.url,
    finalUrl: scenario.url,
    status: null,
    loadTime: 0,
    settleTime: 0,
    totalTime: 0,
    navigation: { ttfb: null, domContentLoaded: null, load: null },
    vitals: { fcp: null, lcp: null, cls: null },
    requests: [],
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    ok: true,
  };
}

/**
 * Simulates a single user session.
 * @param {import('playwright').Browser} browser
 * @param {number} userId
 * @param {object} config
 * @param {{scenario?: {name: string, url: string, steps: object[]}, iteration?: number}} [options]
 * @returns {Promise<UserResult>}
 */
async function simulateUser(browser, userId, config, options = {}) {
  const scenario = options.scenario || config.SCENARIOS[0];
  const iteration = options.iteration || 1;
  const timeout = config.PAGE_LOAD_TIMEOUT_MS;
  const startedMs = Date.now();

  const pending = new Set();
  const startTimes = new WeakMap();
  const result = createEmptyResult(userId, iteration, scenario);
  const requests = result.requests;
  result.startedAt = new Date(startedMs).toISOString();

  let context;
  try {
    context = await browser.newContext(buildContextOptions(browser, config, pickDevice(config)));
    if (config.COOKIES.length > 0) await context.addCookies(config.COOKIES);

    const headers = { ...config.EXTRA_HEADERS };
    if (config.DISABLE_CACHE) {
      Object.assign(headers, { 'Cache-Control': 'no-cache, no-store, must-revalidate', Pragma: 'no-cache', Expires: '0' });
    }
    if (Object.keys(headers).length > 0) await context.setExtraHTTPHeaders(headers);

    const page = await context.newPage();
    if (config.COLLECT_WEB_VITALS) await page.addInitScript(WEB_VITALS_SCRIPT);
    await applyThrottling(context, page, config);

    page.on('request', (request) => startTimes.set(request, Date.now()));

    page.on('requestfinished', (request) => {
      if (request.url().startsWith('data:')) return;
      const task = (async () => {
        const [response, sizes] = await Promise.all([request.response().catch(() => null), request.sizes().catch(() => null)]);
        requests.push({
          url: request.url(),
          method: request.method(),
          resourceType: request.resourceType(),
          duration: computeDuration(request.timing(), startTimes.get(request)),
          status: response ? response.status() : null,
          failed: false,
          failure: null,
          bytes: sizes ? sizes.responseBodySize + sizes.responseHeadersSize : null,
        });
      })().finally(() => pending.delete(task));
      pending.add(task);
    });

    page.on('requestfailed', (request) => {
      if (request.url().startsWith('data:')) return;
      requests.push({
        url: request.url(),
        method: request.method(),
        resourceType: request.resourceType(),
        duration: computeDuration(request.timing(), startTimes.get(request)),
        status: null,
        failed: true,
        failure: request.failure()?.errorText || 'unknown failure',
        bytes: null,
      });
    });

    const think = config.THINK_TIME;
    let navigated = false;
    let settleStart = 0;

    for (const [index, step] of scenario.steps.entries()) {
      if (index > 0 && think.max > 0) await sleep(randomBetween(think));
      let response;
      try {
        response = await runStep(page, step, timeout);
      } catch (error) {
        if (!navigated) throw error;
        error.message = `Step ${index + 1} (${step.action}) failed: ${error.message}`;
        error.isStepError = true;
        throw error;
      }

      if (step.action === 'goto' && !navigated) {
        navigated = true;
        result.loadTime = Date.now() - startedMs;
        result.status = response ? response.status() : null;
        const failStatus = config.FAIL_ON_HTTP_STATUS;
        if (failStatus > 0 && result.status !== null && result.status >= failStatus) {
          result.error = new HttpStatusError(result.status, step.url);
        }

        settleStart = Date.now();
        if (!result.error) {
          // Pages that never go idle are fine: most requests were captured already.
          await page.waitForLoadState('networkidle', { timeout: config.NETWORK_IDLE_TIMEOUT_MS }).catch(() => {});
        }
        const metrics = await readBrowserMetrics(page, config.COLLECT_WEB_VITALS);
        if (metrics.navigation) {
          result.navigation = metrics.navigation;
          if (metrics.navigation.load > 0) result.loadTime = metrics.navigation.load;
        }
        if (metrics.vitals) result.vitals = metrics.vitals;
        if (result.error) break;
      }
    }

    if (!result.error) {
      if (config.WAIT_MS > 0) await page.waitForTimeout(config.WAIT_MS);
      result.finalUrl = page.url();
    }
    // Let pending 'requestfinished' handlers record before the context closes.
    if (config.SETTLE_BUFFER_MS > 0) await page.waitForTimeout(config.SETTLE_BUFFER_MS);
    await Promise.allSettled([...pending]);
    result.settleTime = settleStart ? Date.now() - settleStart : 0;
  } catch (error) {
    result.error = error;
    result.loadTime = result.loadTime || Date.now() - startedMs;
    await Promise.allSettled([...pending]);
  } finally {
    if (context) await context.close().catch(() => {});
  }

  if (result.error) {
    result.ok = false;
    result.errorType = classifyError(result.error);
  }
  result.totalTime = Date.now() - startedMs;
  result.finishedAt = new Date().toISOString();
  return result;
}

module.exports = { simulateUser, createEmptyResult, computeDuration, WEB_VITALS_SCRIPT };
