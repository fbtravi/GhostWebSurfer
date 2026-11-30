'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));

test('playwright is pinned exactly and matches the lockfile and the Docker image tag', () => {
  const pinned = pkg.dependencies.playwright;
  assert.match(pinned, /^\d+\.\d+\.\d+$/, 'must be an exact version, no ^ or ~');
  assert.equal(lock.packages['node_modules/playwright'].version, pinned);
  assert.equal(lock.packages['node_modules/playwright-core'].version, pinned);

  const dockerfile = read('Dockerfile');
  assert.equal(/^ARG PLAYWRIGHT_VERSION=(.+)$/m.exec(dockerfile)[1], pinned);
  assert.ok(dockerfile.includes('mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}'));
});

test('Dockerfile installs from the lockfile', () => {
  assert.match(read('Dockerfile'), /npm ci /);
});

test('package metadata is complete and has no postinstall hook', () => {
  assert.equal(pkg.bin['ghost-web-surfer'], 'bin/cli.js');
  assert.ok(fs.existsSync(path.join(root, pkg.main)));
  assert.ok(fs.existsSync(path.join(root, 'LICENSE')));
  assert.ok(pkg.author && pkg.repository && pkg.bugs && pkg.homepage);
  assert.equal(pkg.scripts.postinstall, undefined);
  assert.ok(pkg.scripts.setup);
  assert.ok(pkg.engines.node);
});
