# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- CLI flags for every setting (`--url`, `--users`, `--concurrency`, `--wait`, `--timeout`, `--headed`, `--output`, ...) with environment variables as fallback.
- Multiple URLs and JSON scenario files with weights and scripted steps (goto, click, fill, press, scroll, wait).
- Ramp-up, think time, per-user iterations and duration-based runs.
- Statistics: min/max/mean/median/p90/p95/p99, error rate and types, status-code and resource-type breakdown, transferred bytes, slowest URLs aggregated.
- Web Vitals (FCP, LCP, CLS) and navigation timing (TTFB, DOMContentLoaded, load).
- JSON, CSV and HTML reports (`--format`), timestamped output files and `quiet`/`json` output modes.
- Network and CPU throttling, device emulation, custom viewport/User-Agent/headers/cookies/basic auth, proxy, browser choice, multiple browser instances.
- Thresholds (`--max-error-rate`, `--max-p95`, `--max-regression` with `--baseline`) that fail the run with a non-zero exit code.
- Metrics export to StatsD, Prometheus Pushgateway and InfluxDB.
- Graceful shutdown on SIGINT/SIGTERM with a partial summary; CPU/memory sampling of the load generator.
- ESLint, Prettier, husky pre-commit hook, unit and integration tests, GitHub Actions CI, Dependabot and a GHCR release workflow.
- LICENSE, CONTRIBUTING, SECURITY, issue and pull request templates.

### Changed

- Source moved to `src/` with a thin `bin/cli.js` entrypoint (`ghost-web-surfer` binary).
- Request duration now uses `timing.responseEnd` (previously computed from a mixed epoch/relative pair).
- `loadTime` is the real navigation load time; waits are reported separately as `settleTime`.
- Main document HTTP status >= 400 is a failure (configurable); failed requests keep their failure reason.
- `WAIT_MS=0` and other zero values are honoured; invalid configuration fails with a clear message (exit code 2).
- Cache-busting headers, custom User-Agent and bot-evasion flags are opt-in instead of hidden defaults.
- Playwright pinned to 1.63.0 (matching the Docker image), Node.js 20+ required, `p-limit` pinned to the CommonJS 3.x line.
- Docker: real multi-stage build, `npm ci`, forwarded CLI arguments, labels, healthcheck, Playwright seccomp profile and `--ipc=host` instead of `seccomp=unconfined`.
- `docker-run.sh` resolves absolute output paths, forwards all settings, builds the image when missing and runs as your user.
- Makefile no longer installs Node.js automatically; it checks the version and explains how to install it.
- The text log keeps full URLs, adds timestamps, status codes and error details.
- `.env.docker` merged into `.env.example`.

### Removed

- Duplicate `simular-usuarios.js`, unused `stats_collector.js`, committed `log-saida.txt` and the `postinstall` browser download (use `npm run setup`).

### Fixed

- Playwright/Docker image version mismatch.
- Dashboard no longer calls `process.exit` (orphaning Chromium), overflows small terminals or corrupts the screen with `console.error`.
- Unbounded memory growth and in-place sorting of all requests.
