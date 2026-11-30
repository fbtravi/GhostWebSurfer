'use strict';

/**
 * Network profiles for Chromium CDP `Network.emulateNetworkConditions`.
 * Throughput values are in kilobits per second, latency in milliseconds.
 */
const NETWORK_PROFILES = {
  'slow-3g': { downloadKbps: 500, uploadKbps: 500, latencyMs: 400 },
  'fast-3g': { downloadKbps: 1600, uploadKbps: 750, latencyMs: 150 },
  '4g': { downloadKbps: 9000, uploadKbps: 9000, latencyMs: 170 },
};

function toCdpNetworkConditions(profileName) {
  const profile = NETWORK_PROFILES[profileName];
  if (!profile) return null;
  return {
    offline: false,
    latency: profile.latencyMs,
    downloadThroughput: Math.round((profile.downloadKbps * 1000) / 8),
    uploadThroughput: Math.round((profile.uploadKbps * 1000) / 8),
  };
}

/**
 * Applies network and CPU throttling to a page (Chromium only).
 * @param {import('playwright').BrowserContext} context
 * @param {import('playwright').Page} page
 * @param {{NETWORK_PROFILE: string, CPU_SLOWDOWN: number}} config
 */
async function applyThrottling(context, page, config) {
  const network = toCdpNetworkConditions(config.NETWORK_PROFILE);
  const cpu = config.CPU_SLOWDOWN > 1;
  if (!network && !cpu) return;

  const session = await context.newCDPSession(page);
  if (network) await session.send('Network.emulateNetworkConditions', network);
  if (cpu) await session.send('Emulation.setCPUThrottlingRate', { rate: config.CPU_SLOWDOWN });
}

module.exports = { NETWORK_PROFILES, toCdpNetworkConditions, applyThrottling };
