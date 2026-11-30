'use strict';

class HttpStatusError extends Error {
  constructor(status, url) {
    super(`HTTP ${status} received from ${url}`);
    this.name = 'HttpStatusError';
    this.status = status;
  }
}

/**
 * Classifies a Playwright/Node error so failures can be grouped in reports.
 * @param {Error} error
 * @returns {'http'|'timeout'|'dns'|'tls'|'connection'|'browser-crash'|'step'|'unknown'}
 */
function classifyError(error) {
  if (!error) return 'unknown';
  if (error instanceof HttpStatusError) return 'http';
  const message = String(error.message || error);

  if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND|getaddrinfo|NS_ERROR_UNKNOWN_HOST|Could not resolve host/i.test(message)) {
    return 'dns';
  }
  if (/ERR_CERT|ERR_SSL|SSL_ERROR|SEC_ERROR|certificate|\bTLS\b/i.test(message)) return 'tls';
  if (
    /Target (page, context or browser|crashed)|browser has been closed|Browser closed|Page crashed|Connection closed|has been closed/i.test(
      message,
    )
  ) {
    return 'browser-crash';
  }
  if (error.name === 'TimeoutError' || /Timeout \d+ms exceeded|timed out/i.test(message)) return 'timeout';
  if (/ERR_CONNECTION|ECONNREFUSED|ECONNRESET|NS_ERROR_CONNECTION|ERR_EMPTY_RESPONSE|ERR_ADDRESS/i.test(message)) {
    return 'connection';
  }
  if (error.isStepError) return 'step';
  return 'unknown';
}

module.exports = { HttpStatusError, classifyError };
