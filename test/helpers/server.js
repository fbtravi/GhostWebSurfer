'use strict';

const http = require('node:http');

/** Returns a port nothing listens on (Chromium blocks low "unsafe" ports such as 1). */
async function getClosedPort() {
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/**
 * Local server with deterministic delays, status codes and a failing sub-resource.
 * @returns {Promise<{baseUrl: string, closedPort: number, close: () => Promise<void>}>}
 */
async function startServer() {
  const closedPort = await getClosedPort();
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const reply = (status, type, body, delay = 0) =>
      setTimeout(() => {
        res.writeHead(status, { 'Content-Type': type });
        res.end(body);
      }, delay);

    switch (pathname) {
      case '/':
        return reply(
          200,
          'text/html',
          '<html><body><h1>Home</h1><script src="/delayed.js"></script><img src="/missing.png"></body></html>',
        );
      case '/delayed.js':
        return reply(200, 'application/javascript', 'window.loaded = true;', 500);
      case '/missing.png':
        return reply(404, 'image/png', 'nope');
      case '/slow':
        return reply(200, 'text/html', '<html><body>slow</body></html>', 400);
      case '/error':
        return reply(503, 'text/html', '<html><body>down</body></html>');
      case '/broken-subresource':
        return reply(200, 'text/html', `<html><body><img src="http://127.0.0.1:${closedPort}/never.png"></body></html>`);
      case '/steps':
        return reply(
          200,
          'text/html',
          '<html><body><button id="go" onclick="fetch(\'/clicked\')">go</button><input id="name"></body></html>',
        );
      case '/clicked':
        return reply(200, 'text/plain', 'clicked');
      default:
        return reply(404, 'text/plain', 'not found');
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    closedPort,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  };
}

module.exports = { startServer };
