# Docker Guide

This guide only covers running GhostWebSurfer in containers. For all options see the [README](README.md) or run
`docker run --rm ghostwebsurfer:latest --help`.

## Image

The image is built on the official Playwright image. Its tag **must** match the exact `playwright` version in
`package.json` (the `PLAYWRIGHT_VERSION` build argument in the [Dockerfile](Dockerfile)); `test/project.test.js` enforces this.

```bash
make docker-build                # or: docker build -t ghostwebsurfer:latest .
docker build --build-arg PLAYWRIGHT_VERSION=1.63.0 -t ghostwebsurfer:latest .
```

- Two stages: `deps` (`npm ci --omit=dev`) and `runtime` (only `node_modules`, `bin/` and `src/`).
- The entrypoint is `node bin/cli.js`, so **everything after the image name is passed to the CLI**.
- Runs as the non-root `pwuser`, output volume at `/app/output` (`OUTPUT_DIR`).
- `HEALTHCHECK` verifies that the bundled Chromium is where the installed Playwright expects it.

## Running

### Docker CLI

```bash
docker run --rm --ipc=host \
  --security-opt seccomp=docker/seccomp_profile.json \
  --user "$(id -u):$(id -g)" \
  -v "$PWD/output:/app/output" \
  ghostwebsurfer:latest --url https://example.com --users 10 --concurrency 5 --format json,html

# Dashboard (interactive terminal)
docker run --rm -it --ipc=host --security-opt seccomp=docker/seccomp_profile.json \
  --user "$(id -u):$(id -g)" ghostwebsurfer:latest --url https://example.com --mode dashboard
```

Environment variables work too (`-e TARGET_URL=... -e TOTAL_USERS=10`); CLI flags win over them.

### Helper script

[`docker-run.sh`](docker-run.sh) wraps the command above. It builds the image if it is missing, resolves relative and
absolute output directories, forwards `WAIT_MS` / `PAGE_LOAD_TIMEOUT_MS`, runs as your user and returns the
container exit code. Everything after `--` goes to the CLI.

```bash
./docker-run.sh -u https://example.com -n 10 -c 3
./docker-run.sh -d -u https://example.com
./docker-run.sh -u https://example.com -o /tmp/results -- --format json,html --max-p95 3000
```

### Docker Compose

```bash
cp .env.example .env              # edit it
GWS_USER=$(id -u):$(id -g) docker compose up ghostwebsurfer
GWS_USER=$(id -u):$(id -g) docker compose --profile dashboard run --rm ghostwebsurfer-dashboard
```

Both services share one definition (YAML anchors). `make docker-run` / `make docker-dashboard` set `GWS_USER` for you.
Compose passes `TARGET_URL`, `TOTAL_USERS`, `CONCURRENCY`, `WAIT_MS`, `PAGE_LOAD_TIMEOUT_MS`, `REPORT_FORMAT`,
`OUTPUT_MODE` and `LOG_FILE` from your shell/`.env`; for any other option pass flags with `command:` or
`docker compose run --rm ghostwebsurfer --users 10 --max-p95 3000`.

## Security options

`seccomp=unconfined` is not used. Chromium needs more syscalls than Docker's default profile allows, so the repository
ships [Playwright's recommended seccomp profile](https://playwright.dev/docs/docker#seccomp-profile) in
[`docker/seccomp_profile.json`](docker/seccomp_profile.json), together with `--ipc=host` (Chromium recommendation, avoids
an oversized `shm_size`). If your platform cannot use the profile, `--cap-add SYS_ADMIN` is the fallback; use it only for
sites you trust. Never run against untrusted websites without the sandbox profile.

## Resource limits

Compose sets `cpus: 2` / `mem_limit: 4g` (plus `deploy.resources` for Swarm). A single Chromium per 1-2 concurrent users is
a good rule of thumb: when `CONCURRENCY` exceeds twice the available cores GhostWebSurfer warns that the load generator
may skew the timings, and the report includes CPU/memory samples of the load generator. Use `--browser-instances` to
spread users over several browser processes.

## Troubleshooting

| Problem                             | Fix                                                                                                                  |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `Executable doesn't exist`          | Image tag and `playwright` version differ. Rebuild with matching `PLAYWRIGHT_VERSION`.                               |
| Chromium crashes / `Target crashed` | Use `--ipc=host` (or `--shm-size=2gb`) and the seccomp profile; reduce `CONCURRENCY`. Crashes are retried once.      |
| `EACCES` writing to `/app/output`   | Run with `--user "$(id -u):$(id -g)"` (or `GWS_USER`), or make the host directory writable.                          |
| Volume is empty on macOS            | Mount a directory inside a path shared with Docker (e.g. under your home directory), not `/tmp` on some VM runtimes. |
| Container exits immediately         | Check `docker compose logs`; invalid configuration exits with code 2 and a message.                                  |
| Cannot reach a service on your host | Use `host.docker.internal` (or `--network host` on Linux) instead of `localhost`.                                    |

## CI/CD

The exit code is non-zero when thresholds are violated (`--max-error-rate`, `--max-p95`, `--max-regression`), so the container can gate a pipeline directly:

```yaml
# GitHub Actions
- run: |
    docker run --rm --ipc=host --security-opt seccomp=docker/seccomp_profile.json \
      -v "$PWD/output:/app/output" --user "$(id -u):$(id -g)" \
      ghcr.io/fbtravi/ghostwebsurfer:latest \
      --url https://staging.example.com --users 5 --max-p95 3000 --format json,html
- uses: actions/upload-artifact@v4
  with: { name: ghostwebsurfer-report, path: output/ }
```

```yaml
# GitLab CI
load-test:
  image: { name: ghcr.io/fbtravi/ghostwebsurfer:latest, entrypoint: [''] }
  script: node /app/bin/cli.js --url "$STAGING_URL" --users 5 --max-p95 3000 --format json,html --output output
  artifacts: { paths: [output/], when: always }
```

This repository's own [CI workflow](.github/workflows/ci.yml) builds the image and smoke-tests it against a local mock
server. Pushing a `vX.Y.Z` tag runs the [release workflow](.github/workflows/release.yml), which publishes
`ghcr.io/fbtravi/ghostwebsurfer:{version,major.minor,latest}`. `make docker-push` does the same manually.

## Network throttling

Use the built-in profiles instead of container traffic shaping: `--network slow-3g|fast-3g|4g` and `--cpu-slowdown 4`
(Chromium only).
