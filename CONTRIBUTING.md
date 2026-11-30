# Contributing

Thanks for helping improve GhostWebSurfer!

## Setup

```bash
git clone https://github.com/fbtravi/GhostWebSurfer.git
cd GhostWebSurfer
nvm use          # Node 20+ (see .nvmrc)
npm ci
npm run setup    # downloads Chromium (may need sudo on Linux)
```

## Workflow

- `npm test` – unit and integration tests (`node:test`). Integration tests start a local HTTP server and launch
  Chromium, so run `npm run setup` first. Never point tests at real websites.
- `npm run lint` / `npm run format` – ESLint and Prettier. A pre-commit hook (husky + lint-staged) runs them on staged files.
- `make docker-build` – build the image; `./docker-run.sh --help` to try it.

## Guidelines

- Keep changes focused and add tests for new behaviour or bug fixes.
- Playwright is pinned exactly. When bumping it, update `package.json`, the lockfile **and** the
  `PLAYWRIGHT_VERSION` build argument in the `Dockerfile` (`test/project.test.js` enforces this).
- Document new options in `src/config.js` (flag + env var), `.env.example` and the README configuration table.
- Add an entry to `CHANGELOG.md` under "Unreleased".
- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:` ...).

## Releasing

1. Move the "Unreleased" changelog entries under a new version heading and bump `version` in `package.json`.
2. Commit, then tag: `git tag v1.2.3 && git push --tags`.
3. The `Release` workflow publishes the Docker image to `ghcr.io/fbtravi/ghostwebsurfer`.
