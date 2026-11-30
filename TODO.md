# GhostWebSurfer – Improvement TODO

Result of a full project review. Items are grouped by priority; file references point to where the issue lives.

## 🔴 P0 – Bugs / correctness

- [x] **Playwright version mismatch in Docker.** [Dockerfile](Dockerfile) uses `mcr.microsoft.com/playwright:v1.44.0-jammy`, but `package-lock.json` resolves Playwright `1.53.2`. The bundled browsers will not match the installed library, so the container can fail with "Executable doesn't exist". Pin both to the same version (e.g. `"playwright": "1.53.2"` exact + matching image tag) and use `npm ci` instead of `npm install`.
- [x] **Verify request duration calculation.** [simulator.js](simulator.js) computes `timing.responseEnd - timing.startTime`. In Playwright, `startTime` is an epoch timestamp and `responseEnd` is *relative* to it, so the correct duration is `timing.responseEnd` alone. Add a unit/integration check against a local server with a known delay and fix if confirmed.
- [x] **`loadTime` is inflated by artificial waits.** It currently includes `networkidle` wait (up to 15 s), `WAIT_MS` and a fixed 500 ms buffer. Measure the real navigation time separately (e.g. `performance.timing` / `PerformanceNavigationTiming`: TTFB, DOMContentLoaded, load) and report the "settle" time as a different metric.
- [x] **HTTP errors are counted as successes.** The result of `page.goto()` is ignored, so 4xx/5xx main documents are "OK". Capture `response.status()`, treat `>= 400` as failure (configurable), and also record status codes for sub-requests.
- [x] **Failed requests lose their reason.** `requestfailed` and `requestfinished` share one listener; store `request.failure()?.errorText`, HTTP status, and a `failed` flag so failures are visible in logs/stats.
- [x] **Config parsing swallows `0`.** `parseInt(x, 10) || default` in [config.js](config.js) makes `WAIT_MS=0` become `2000`. Use an explicit "is defined and finite" check and validate ranges (`TOTAL_USERS >= 1`, `CONCURRENCY >= 1`, valid URL, `OUTPUT_MODE` in `file|dashboard`) with a clear error message.
- [x] **Unclean shutdown.** No `SIGINT`/`SIGTERM` handler: in file mode the log stream is not flushed and no summary is written; in dashboard mode `process.exit(0)` ([dashboard.js](dashboard.js)) leaves Chromium orphaned. Add a graceful shutdown that closes the browser, flushes the log and prints the partial summary.
- [x] **Exit code is always 0** even when users failed. Return non-zero when the error rate exceeds a configurable threshold (needed for CI usage).
- [x] **`docker-run.sh` absolute output path bug.** `-v "$(pwd)/$OUTPUT_DIR:/app/output"` breaks for absolute `-o /some/dir`. Resolve the path with `realpath`/`cd ... && pwd`. The script also ignores `WAIT_MS`, `PAGE_LOAD_TIMEOUT_MS`, and does not build the image if missing.
- [x] **Unhandled `new URL()` in dead code** ([stats_collector.js](stats_collector.js)) – see cleanup below; if kept, wrap in try/catch like [analysis.js](analysis.js).

## 🟠 P1 – Repository cleanup

- [x] Delete [simular-usuarios.js](simular-usuarios.js): byte-identical duplicate of [simulate-users.js](simulate-users.js).
- [x] Delete [stats_collector.js](stats_collector.js): unused, and it reads config keys that do not exist (`MIN_DURATION_FOR_SLOWEST_MS`, `EXCLUDED_DOMAINS`). [analysis.js](analysis.js) is the one in use. Rename `analysis.js` → `stats-collector.js` for clarity.
- [x] Remove [log-saida.txt](log-saida.txt) from git (real output from a third-party site) and add it to `.gitignore`; keep only an anonymised sample in the docs.
- [x] Add the missing `LICENSE` file (README links to it, `package.json` says ISC) and fill `author`, `repository`, `bugs`, `homepage` in [package.json](package.json).
- [x] Translate remaining Portuguese comment in [simulator.js](simulator.js) ("Ouve tanto requisições…") and file names to English for consistency.
- [x] Move source into `src/` (`simulator.js`, `logger.js`, `dashboard.js`, `stats-collector.js`, `config.js`) and keep a thin `bin/` entrypoint; update README "Project Structure".
- [x] Make `package.json` `main`/`bin` meaningful (`"bin": { "ghost-web-surfer": "bin/cli.js" }`) and add `"engines": { "node": ">=18" }` plus an `.nvmrc`.
- [x] Remove `postinstall: npx playwright install --with-deps` – it needs sudo/apt, runs inside Docker where browsers already exist, and surprises consumers. Replace with an explicit `npm run setup` script.
- [x] Remove the `.github/workflows/docker-build.yml.example` suffix by turning it into a real workflow (see CI section) or delete it.

## 🟡 P2 – Features

- [x] **CLI arguments** (`--url`, `--users`, `--concurrency`, `--wait`, `--timeout`, `--headed`, `--output`) with env vars as fallback (e.g. via `commander`/`yargs` or `node:util.parseArgs`). Make `PLAYWRIGHT_OPTIONS.headless` configurable via env/flag.
- [x] **Multiple URLs / scenarios**: accept a list or a JSON/YAML file, weighted selection, simple scripted steps (click, scroll, form fill). _(JSON files only; YAML was not added to avoid a dependency.)_
- [x] **Ramp-up and think time**: gradual user start (`RAMP_UP_SECONDS`), random delay between actions, optional per-user repetitions/duration instead of fixed `TOTAL_USERS`.
- [x] **Better statistics**: min / max / median / p90 / p95 / p99 of load time, error rate, status-code breakdown, requests by resource type, transferred bytes, slowest *URLs aggregated* (avg per URL).
- [x] **Structured outputs**: `--format json|csv|html` report, plus the existing text log. Timestamp the output file name instead of overwriting it each run.
- [x] **Web Vitals**: capture FCP/LCP/CLS/TTFB through `PerformanceObserver` for a more realistic user-centric metric.
- [x] **Network/CPU throttling profiles** (3G/4G, CPU slowdown via CDP) and optional device emulation (mobile viewport/UA).
- [x] **Configurable User-Agent/viewport/headers** and optional auth (cookies, basic auth, extra headers) with secrets never printed in the config dump.
- [x] **Browser choice** (`chromium | firefox | webkit`).
- [x] **Metrics export** (Prometheus pushgateway / StatsD / InfluxDB) for dashboards over time, and run-to-run comparison (baseline vs current).
- [x] Thresholds/SLOs (`--max-p95 3000`, `--max-error-rate 5`) that fail the run, for CI pipelines.

## 🟡 P2 – Design / robustness

- [x] **Cache-busting headers**: `setExtraHTTPHeaders` adds `Cache-Control/Pragma/Expires` to *every* request including cross-origin ones, which can trigger CORS preflights and change server behaviour. Since each user already uses a fresh context (empty cache), consider removing it or making it opt-in.
- [x] **Bot-evasion defaults**: the hard-coded Chrome/109 UA and `--disable-blink-features=AutomationControlled` are hidden defaults. Make them opt-in, keep the UA in sync with the real Chromium version, and document that the tool must only be used against systems you own or are authorised to test.
- [x] **Single shared browser** skews timings when `CONCURRENCY` is high (client CPU becomes the bottleneck). Add a warning/guidance, optional multi-browser or worker-process mode, and report local CPU/memory during the run. _(Multi-browser via `--browser-instances`; no separate worker-process mode.)_
- [x] **Memory growth**: [analysis.js](analysis.js) keeps every request of every user in `allRequests` and `getSlowestRequests` sorts that array in place on each call. Keep a bounded top-N heap (or sort a copy) and aggregate per URL.
- [x] Extract magic numbers (15 s `networkidle` timeout, 500 ms buffer, top-10 limits, 50-point chart window) into [config.js](config.js).
- [x] Per-user error handling: classify errors (timeout, DNS, TLS, HTTP, browser crash) and retry the browser launch/context on crash instead of aborting everything in `main`.
- [x] Logger: it truncates URLs to 100 chars (loses query strings), omits the URL on errors, and writes in completion order. Log full URLs (optionally truncated for display only) and include timestamps.
- [x] Use `chromium.launch` args/`ignoreHTTPSErrors` as options rather than constants; allow proxy configuration (`HTTP_PROXY`).
- [x] Replace `blessed`/`blessed-contrib` (unmaintained) with a maintained TUI (e.g. `ink`) or keep them but isolate behind an interface so a plain/JSON "quiet" mode exists (`OUTPUT_MODE=quiet|file|dashboard|json`). _(Kept blessed, isolated behind the output-handler interface.)_
- [x] Dashboard: table column width `120` overflows small terminals – size columns from `screen.width`; `console.error` in `main` corrupts the screen in dashboard mode – route errors to the event log; show the slowest requests live, not only at the end; handle terminal resize.
- [x] Convert to a single module style (all CommonJS now, with a dynamic `import()` workaround for `p-limit@4`). Either pin `p-limit@3` (CJS) or migrate the project to ESM.

## 🟡 P2 – Docker / DevOps

- [x] [Dockerfile](Dockerfile) says "Multi-stage build" but is single-stage – fix the comment or really split deps/runtime stages; add `LABEL`s and a `HEALTHCHECK`/`ENTRYPOINT` that forwards CLI args.
- [x] Avoid `seccomp:unconfined` in compose/`docker-run.sh`; use the [Playwright-recommended seccomp profile](https://playwright.dev/docs/docker) or `--cap-add SYS_ADMIN` only if needed, and add `--ipc=host` instead of oversized `shm_size` where appropriate.
- [x] [docker-compose.yml](docker-compose.yml): remove obsolete `version:`; deduplicate the two services with YAML anchors/`extends`; `deploy.resources` is ignored outside Swarm in many setups – use `cpus`/`mem_limit` too; the dashboard service does not pass `WAIT_MS`/`LOG_FILE` consistently.
- [x] Merge `.env.docker` and `.env.example` (they only differ by `LOG_FILE`) or document the difference clearly.
- [x] Activate CI (GitHub Actions): lint, unit tests, Docker build + smoke test against a local mock server (not google.com), `npm audit`, Dependabot/Renovate for npm + Docker base image.
- [x] Publish the image to GHCR/Docker Hub on tagged releases; add semantic versioning and a `CHANGELOG.md`.
- [x] Makefile: add `test`, `lint`, `docker-push`; `check_node` installs Node via brew/apt automatically – prefer failing with instructions, and enforce the minimum version (README says 16+, `p-limit@4` needs 14.16+, Playwright 1.53 needs 18+).

## 🟢 P3 – Quality, tests and docs

- [x] **Tests** (`npm test` currently just exits 1): add `node:test`/Vitest unit tests for `config` parsing, `StatsCollector` (counts, averages, percentiles, top-N), `Logger` formatting, and an integration test of `simulateUser` against a local `http.createServer` with fixed delays/status codes/failures.
- [x] Add ESLint + Prettier (`npm run lint`, `npm run format`), `.editorconfig`, and a pre-commit hook (husky/lint-staged).
- [x] Add JSDoc types (or migrate to TypeScript / `// @ts-check`) for result objects shared between simulator, collector, logger and dashboard (`UserResult`, `RequestInfo`). _(JSDoc typedefs in `src/simulator.js`.)_
- [x] Dependencies: bump `playwright`, `p-limit`, `cli-progress`; run `npm audit`; pin exact versions for Playwright. _(Playwright 1.63.0 pinned; `p-limit` stays on the CommonJS 3.x line; `npm audit` is clean via overrides.)_
- [x] README/DOCKER.md: reduce duplication between the two files, document every config key (including `EXCLUDE_RESOURCE_TYPES`, which is not env-configurable), add a "Responsible use" section, a metrics glossary (what `Total Load Time` means), and refresh the screenshot/sample output after metric fixes. _(Sample output refreshed; `image.png` is the previous dashboard screenshot and should be re-captured manually.)_
- [x] Add `CONTRIBUTING.md`, issue/PR templates and a `SECURITY.md`.
