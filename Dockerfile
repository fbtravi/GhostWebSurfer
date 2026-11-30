# GhostWebSurfer Dockerfile
# Two stages: `deps` installs production dependencies, `runtime` only copies what is needed to run.
# The image tag MUST match the exact "playwright" version in package.json, otherwise the
# bundled browsers do not match the library ("Executable doesn't exist").
ARG PLAYWRIGHT_VERSION=1.63.0

FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-jammy AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Browsers already ship with the base image, so lifecycle scripts are not needed.
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-jammy AS runtime
ARG PLAYWRIGHT_VERSION
LABEL org.opencontainers.image.title="GhostWebSurfer" \
      org.opencontainers.image.description="Simulate concurrent real-browser users and collect performance metrics" \
      org.opencontainers.image.source="https://github.com/fbtravi/GhostWebSurfer" \
      org.opencontainers.image.licenses="ISC" \
      io.ghostwebsurfer.playwright-version="${PLAYWRIGHT_VERSION}"

WORKDIR /app
ENV NODE_ENV=production \
    OUTPUT_DIR=/app/output

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY bin ./bin
COPY src ./src

RUN mkdir -p /app/output && chown -R pwuser:pwuser /app/output
USER pwuser
VOLUME ["/app/output"]

# Verifies that the installed Playwright library can find its bundled browser.
HEALTHCHECK --interval=1m --timeout=10s --start-period=10s \
  CMD node -e "const p=require('playwright');process.exit(require('fs').existsSync(p.chromium.executablePath())?0:1)"

# Arguments passed to `docker run <image> ...` are forwarded to the CLI (e.g. --url, --users).
ENTRYPOINT ["node", "bin/cli.js"]
CMD []
