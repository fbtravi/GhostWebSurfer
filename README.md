# 👻 GhostWebSurfer

**Simulate concurrent real-browser users against a URL and measure how your site performs.**

GhostWebSurfer drives real browser instances (Playwright) instead of plain HTTP clients: JavaScript runs, redirects
are followed, every resource is loaded and the metrics a real visitor would experience are captured.

[![CI](https://github.com/fbtravi/GhostWebSurfer/actions/workflows/ci.yml/badge.svg)](https://github.com/fbtravi/GhostWebSurfer/actions/workflows/ci.yml)
[![License: ISC](https://img.shields.io/badge/License-ISC-blue.svg)](LICENSE)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org/)
[![Playwright](https://img.shields.io/badge/Playwright-1.63.0-45ba4b)](https://playwright.dev/)

> ⚠️ **Responsible use** – GhostWebSurfer generates real traffic. Only run it against systems you own or are
> explicitly authorised to test. Load-testing third-party sites without permission may be illegal and can harm others.
> Features such as `--stealth` exist for testing your own bot-protection rules, not for evading someone else's.

---

## ✨ Features

- 🌐 **Real browsers** – Chromium, Firefox or WebKit with full JavaScript execution.
- 🎯 **Concurrent users** – users, concurrency, ramp-up, think time, repetitions or fixed duration.
- 🧭 **Scenarios** – several URLs, weighted selection and scripted steps (click, fill, press, scroll, wait).
- 📈 **Rich metrics** – page load, TTFB, FCP, LCP, CLS, percentiles (p90/p95/p99), error rate and types, status codes, bytes.
- 🧾 **Reports** – text log, JSON, CSV and HTML, timestamped per run, plus run-to-run baseline comparison.
- 🚦 **CI friendly** – SLO thresholds change the exit code; JSON mode prints the report on stdout.
- 🖥️ **Interactive dashboard** – live terminal UI (blessed).
- 🌍 **Emulation** – 3G/4G network profiles, CPU slowdown, devices, viewport, headers, cookies, basic auth, proxy.
- 📤 **Metrics export** – StatsD, Prometheus Pushgateway, InfluxDB.
- 🐳 **Docker** – matching Playwright image, helper script, compose file.

---

## 🚀 Quick start

### Local

Requires **Node.js 20+** (`nvm use` reads `.nvmrc`).

```bash
git clone https://github.com/fbtravi/GhostWebSurfer.git
cd GhostWebSurfer
npm ci
npm run setup        # downloads Chromium (+ system dependencies, may need sudo on Linux)

npx ghost-web-surfer --url https://your-site.example --users 10 --concurrency 5
# or:  make run ARGS="--url https://your-site.example --users 10"
# or:  node bin/cli.js --help
```

### Docker

```bash
./docker-run.sh -u https://your-site.example -n 10 -c 5
# everything after "--" goes to the CLI:
./docker-run.sh -u https://your-site.example -- --format json,html --max-p95 3000
```

See [DOCKER.md](DOCKER.md) for compose, security options, CI examples and troubleshooting.

---

## ⚙️ Configuration

Every setting is resolved as **CLI flag > environment variable > default**. `0` and `false` are valid values; invalid
values fail with a clear message and exit code `2`. Copy [`.env.example`](.env.example) to start with environment variables
(`node --env-file=.env bin/cli.js`). Run `ghost-web-surfer --help` for the complete flag list.

| Environment variable          | Flag                    | Default                                | Description                                                             |
| ----------------------------- | ----------------------- | -------------------------------------- | ----------------------------------------------------------------------- |
| `TARGET_URL`                  | `-u, --url`             | `https://google.com/`                  | URL(s) to visit; repeat the flag or comma-separate for several          |
| `SCENARIO_FILE`               | `--scenario`            | –                                      | JSON scenario file (see below)                                          |
| `TOTAL_USERS`                 | `-n, --users`           | `5`                                    | Number of simulated users                                               |
| `CONCURRENCY`                 | `-c, --concurrency`     | `5`                                    | Users running at once                                                   |
| `ITERATIONS`                  | `--iterations`          | `1`                                    | Sessions per user                                                       |
| `DURATION_SECONDS`            | `--duration`            | `0`                                    | Keep every user looping for N seconds (overrides `ITERATIONS`)          |
| `RAMP_UP_SECONDS`             | `--ramp-up`             | `0`                                    | Spread user start times over N seconds                                  |
| `THINK_TIME_MS`               | `--think-time`          | `0`                                    | Random pause between steps/iterations: `500` or `500-1500`              |
| `WAIT_MS`                     | `-w, --wait`            | `2000`                                 | Extra wait after the page loaded (reported as _settle time_)            |
| `PAGE_LOAD_TIMEOUT_MS`        | `-t, --timeout`         | `60000`                                | Navigation/step timeout                                                 |
| `OUTPUT_MODE`                 | `-m, --mode`            | `file`                                 | `file`, `dashboard`, `quiet` or `json` (`-d`/`-q` are shortcuts)        |
| `OUTPUT_DIR`                  | `-o, --output`          | `output`                               | Directory for logs and reports                                          |
| `LOG_FILE`                    | `--log-file`            | `<dir>/ghostwebsurfer-<timestamp>.log` | Exact log path (disables the timestamped name)                          |
| `REPORT_FORMAT`               | `--format`              | –                                      | Extra reports next to the log: `json,csv,html`                          |
| `LOG_URL_MAX_LENGTH`          | –                       | `0`                                    | Truncate URLs in the log (0 = never)                                    |
| `EXCLUDE_RESOURCE_TYPES`      | `--exclude-type`        | `xhr,fetch,other`                      | Resource types ignored by slowest-request lists (`none` = no filter)    |
| `BROWSER`                     | `--browser`             | `chromium`                             | `chromium`, `firefox`, `webkit`                                         |
| `HEADLESS`                    | `--headed`              | `true`                                 | Show the browser window with `--headed`                                 |
| `BROWSER_INSTANCES`           | `--browser-instances`   | `1`                                    | Browser processes users are spread over                                 |
| `BROWSER_ARGS`                | `--browser-arg`         | –                                      | Extra launch arguments (repeatable)                                     |
| `BROWSER_RETRIES`             | `--retries`             | `1`                                    | Retries of a session after a browser crash                              |
| `PROXY` / `HTTP_PROXY`        | `--proxy`               | –                                      | Proxy URL (credentials allowed)                                         |
| `IGNORE_HTTPS_ERRORS`         | `--ignore-https-errors` | `false`                                | Accept invalid TLS certificates                                         |
| `NETWORK_PROFILE`             | `--network`             | `none`                                 | `slow-3g`, `fast-3g`, `4g` (Chromium)                                   |
| `CPU_SLOWDOWN`                | `--cpu-slowdown`        | `1`                                    | CPU throttling factor, e.g. `4` (Chromium)                              |
| `DEVICE`                      | `--device`              | –                                      | Playwright device, e.g. `iPhone 13`                                     |
| `VIEWPORT`                    | `--viewport`            | `1920x1080`                            | Viewport size                                                           |
| `USER_AGENT`                  | `--user-agent`          | browser default                        | Custom User-Agent                                                       |
| `EXTRA_HEADERS`               | `--header "K: V"`       | –                                      | Extra request headers (env: JSON object)                                |
| `COOKIES`                     | `--cookie "k=v"`        | –                                      | Cookies for the target (env: `a=b; c=d` or JSON array)                  |
| `BASIC_AUTH`                  | `--basic-auth`          | –                                      | `user:password`                                                         |
| `DISABLE_CACHE`               | `--no-cache`            | `false`                                | Send `Cache-Control`/`Pragma`/`Expires` on every request (opt-in)       |
| `STEALTH`                     | `--stealth`             | `false`                                | Hide automation hints (opt-in; the UA matches the real browser version) |
| `COLLECT_WEB_VITALS`          | `--no-web-vitals`       | `true`                                 | Collect FCP/LCP/CLS                                                     |
| `FAIL_ON_HTTP_STATUS`         | `--fail-on-status`      | `400`                                  | Main-document status counted as failure (`0` disables)                  |
| `MAX_ERROR_RATE`              | `--max-error-rate`      | `0`                                    | Allowed % of failed users before the exit code is non-zero              |
| `MAX_P95_MS`                  | `--max-p95`             | –                                      | Maximum p95 page load time                                              |
| `BASELINE_FILE`               | `--baseline`            | –                                      | Previous JSON report to compare with                                    |
| `MAX_REGRESSION_PERCENT`      | `--max-regression`      | –                                      | Maximum p95 regression vs the baseline                                  |
| `STATSD_ADDR`                 | `--statsd`              | –                                      | `host:port` for StatsD (UDP)                                            |
| `PUSHGATEWAY_URL`             | `--pushgateway`         | –                                      | Prometheus Pushgateway base URL                                         |
| `INFLUX_URL` / `INFLUX_TOKEN` | `--influx-url`          | –                                      | InfluxDB v2 write URL and token (token via environment only)            |
| `NETWORK_IDLE_TIMEOUT_MS`     | –                       | `15000`                                | Max wait for network idle after load                                    |
| `SETTLE_BUFFER_MS`            | –                       | `500`                                  | Buffer so late `requestfinished` events are recorded                    |
| `TOP_N` / `CHART_WINDOW`      | –                       | `10` / `50`                            | Size of top lists / dashboard chart window                              |

Secrets (basic auth, header and cookie values, proxy credentials, `INFLUX_TOKEN`, `fill` values) are never printed or
written to reports.

### Scenarios

```json
{
  "scenarios": [
    "https://example.com/",
    {
      "name": "search",
      "url": "https://example.com/",
      "weight": 3,
      "steps": [
        { "action": "fill", "selector": "#q", "value": "ghost" },
        { "action": "press", "selector": "#q", "key": "Enter" },
        { "action": "waitForSelector", "selector": ".results" },
        { "action": "scroll", "y": "bottom" }
      ]
    }
  ]
}
```

Actions: `goto`, `click`, `fill`, `press`, `scroll`, `wait`, `waitForSelector`. The first `goto` (implicit when `url` is
set) is the measured navigation. Each user picks a scenario by weight on every iteration.

---

## 📊 Output

| Mode        | What you get                                                                 |
| ----------- | ---------------------------------------------------------------------------- |
| `file`      | progress bar, timestamped text log, summary on the console                   |
| `dashboard` | live terminal UI; `q`/`Esc` quits; the summary is printed after leaving      |
| `quiet`     | no console output (warnings/errors on stderr); still writes the log          |
| `json`      | only the JSON report on stdout (diagnostics on stderr) – ideal for pipelines |

`--format json,csv,html` additionally writes `ghostwebsurfer-<timestamp>.{json,csv,html}` next to the log.

![Dashboard](image.png)

### Exit codes

| Code      | Meaning                                                                                     |
| --------- | ------------------------------------------------------------------------------------------- |
| `0`       | Finished and all thresholds passed                                                          |
| `1`       | A threshold was violated (including any failed user by default) or a fatal error occurred   |
| `2`       | Invalid configuration                                                                       |
| `130/143` | Interrupted by `SIGINT`/`SIGTERM` – browsers are closed and the partial results are written |

### Metrics glossary

| Metric                     | Meaning                                                                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Page load** (`loadTime`) | Real navigation time: start of navigation until the `load` event finished (`PerformanceNavigationTiming`). Excludes every artificial wait.              |
| **TTFB**                   | Time until the first byte of the main document.                                                                                                         |
| **Settle time**            | Time spent _after_ the load event waiting for network idle, `WAIT_MS` and the settle buffer. Not part of load time.                                     |
| **Session total**          | Wall-clock duration of the whole session (load + settle + scripted steps + think time).                                                                 |
| **FCP / LCP / CLS**        | First/Largest Contentful Paint and Cumulative Layout Shift (Chromium for LCP/CLS).                                                                      |
| **Request duration**       | `request.timing().responseEnd` – time from request start to the last response byte; wall-clock fallback when the browser gives no timing.               |
| **Error rate**             | Failed sessions / all sessions. A session fails on navigation errors, timeouts, main-document status >= `FAIL_ON_HTTP_STATUS` or failed scripted steps. |
| **Failed request**         | Network-level failure of a sub-request (reason recorded); sub-requests with HTTP >= 400 are counted separately and do **not** fail the session.         |
| **p90/p95/p99**            | Nearest-rank percentiles over successful sessions.                                                                                                      |

### Sample log

```text
--- User 3 (iteration 1) @ 2026-11-30T23:20:06.009Z ---
URL: http://example.com/
Status: 200
Page Load Time: 0.534s (TTFB 9ms, DOMContentLoaded 534ms)
Settle Time: 1.010s (waits after load, not part of load time)
Total Session Time: 1.751s
Web Vitals: FCP 44ms, LCP 44ms, CLS 0.000
Captured Requests (3):
  - [0.510s] 200 http://example.com/delayed.js
  - [0.010s] 404 http://example.com/missing.png
  - [0.009s] 200 http://example.com/

--- Simulation Summary ---
Total Duration: 2.06s

Overall Stats:
  - Successes      : 3
  - Errors         : 0 (0.00%)
  - Total Requests : 9 (failed: 0, HTTP >= 400: 3)
  - Transferred    : 1.9 KB
  - Avg Reqs/User  : 3.00
  - Avg Time/User  : 0.54s

Timings (ms):
  metric              min  median    mean     p90     p95     p99     max
  Page load           535     535     535     536     536     536     536
  TTFB                  9       9       9      10      10      10      10
  FCP                  44      48      47      48      48      48      48
  ...
```

---

## 🚦 Using it in CI

```bash
ghost-web-surfer --url https://staging.example.com --users 5 --max-p95 3000 --max-error-rate 5 \
  --format json,html --output reports
# non-zero exit code when the SLOs are violated

# compare with the previous run and fail on a >20% p95 regression
ghost-web-surfer --url https://staging.example.com --baseline reports/baseline.json --max-regression 20
```

Metrics can be exported after each run to build dashboards over time: `--statsd localhost:8125`,
`--pushgateway http://localhost:9091` or `--influx-url "http://localhost:8086/api/v2/write?org=o&bucket=b"` (with `INFLUX_TOKEN`).

---

## ⚠️ Accuracy notes

- **The load generator is a bottleneck too.** Each user is a browser context; with high `CONCURRENCY` the local CPU skews
  timings. GhostWebSurfer warns when `CONCURRENCY` is more than twice the CPU cores, samples CPU/memory during the run
  (see the summary and JSON `resources`) and lets you spread users over `--browser-instances`. For large loads use several machines or a dedicated load-testing tool such as k6.
- Every user gets a fresh browser context (empty cache, cookies, storage); service workers are blocked so cached
  responses do not hide network timings.
- Cache-busting headers are **off** by default because they change server behaviour and can trigger CORS pre-flights.
- Throttling and LCP/CLS are Chromium features.

---

## 📁 Project structure

```text
GhostWebSurfer/
├── bin/cli.js               # thin executable entrypoint (ghost-web-surfer)
├── src/
│   ├── cli.js               # argument handling, signals, exit codes
│   ├── config.js            # flags/env parsing, validation, redaction
│   ├── runner.js            # orchestration: users, ramp-up, retries, shutdown
│   ├── simulator.js         # one user session (timings, requests, vitals, steps)
│   ├── context-options.js   # browser context options (UA, viewport, device)
│   ├── browser-pool.js      # browser launch/relaunch, proxy, multiple instances
│   ├── scenarios.js         # scenario file parsing and weighted selection
│   ├── throttling.js        # network/CPU profiles (CDP)
│   ├── stats-collector.js   # aggregation, percentiles, bounded top-N
│   ├── errors.js            # error classification
│   ├── reports.js           # summary text, JSON/CSV/HTML reports
│   ├── thresholds.js        # SLO evaluation and baseline comparison
│   ├── metrics-export.js    # StatsD / Pushgateway / InfluxDB
│   ├── resource-monitor.js  # load-generator CPU/memory sampling
│   ├── logger.js            # text log writer
│   ├── output-handlers.js   # file | quiet | json | dashboard handlers
│   └── dashboard.js         # blessed terminal UI
├── test/                    # node:test unit + integration tests (local mock server)
├── docker/seccomp_profile.json
├── Dockerfile, docker-compose.yml, docker-run.sh, Makefile
├── .env.example
└── CHANGELOG.md, CONTRIBUTING.md, SECURITY.md, LICENSE
```

The library API (`require('ghost-web-surfer')`) exports `loadConfig`, `runSimulation`, `simulateUser`, `StatsCollector` and friends.
Shared result shapes (`UserResult`, `RequestInfo`) are documented with JSDoc in [`src/simulator.js`](src/simulator.js).

---

## 🛠️ Troubleshooting

| Problem                                   | Fix                                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------------ |
| `Could not launch chromium`               | Run `npm run setup` (browsers are no longer downloaded by `npm install`).            |
| `Executable doesn't exist` in Docker      | Rebuild the image; its Playwright tag must match `package.json`.                     |
| Timeouts                                  | Increase `--timeout`, check the network or reduce `--concurrency`.                   |
| High memory/CPU, noisy timings            | Lower `--concurrency` or use several machines/`--browser-instances`.                 |
| Permission errors writing output (Docker) | Run as your user: `--user "$(id -u):$(id -g)"` or use `docker-run.sh`.               |
| Sites block the traffic                   | Use only on systems you control; `--stealth` and a custom `--user-agent` are opt-in. |

---

## 🧪 Development

```bash
npm test          # unit + integration tests (needs `npm run setup` once)
npm run lint      # ESLint
npm run format    # Prettier
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## 📝 License

[ISC](LICENSE)

---

**Tech stack:** [Node.js](https://nodejs.org/), [Playwright](https://playwright.dev/), [blessed](https://github.com/chjj/blessed) /
[blessed-contrib](https://github.com/yaronn/blessed-contrib) (dashboard, isolated behind the output-handler interface),
[cli-progress](https://github.com/npkgz/cli-progress), [p-limit](https://github.com/sindresorhus/p-limit).
