# Makefile for GhostWebSurfer
# Pass CLI flags with ARGS, e.g.:  make run ARGS="--users 10 --format json"

SHELL := /bin/bash

# Minimum supported Node.js version (see "engines" in package.json).
NODE_MIN_MAJOR := 20
NODE_MIN_MINOR := 0

IMAGE ?= ghostwebsurfer
VERSION := $(shell node -p "require('./package.json').version" 2>/dev/null)
REGISTRY ?= ghcr.io/fbtravi

.PHONY: all run dashboard test lint format clean help check_node setup \
	docker-build docker-run docker-dashboard docker-push docker-clean

all: run

# --- Dependency management ---

# Fails with instructions instead of installing Node.js behind your back.
check_node:
	@if ! command -v node >/dev/null 2>&1; then \
		echo "Error: Node.js is not installed. Install Node.js $(NODE_MIN_MAJOR).$(NODE_MIN_MINOR)+ (see .nvmrc):"; \
		echo "  - macOS : brew install node   |   Linux: https://nodejs.org/en/download or nvm"; \
		exit 1; \
	fi
	@node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a>$(NODE_MIN_MAJOR)||(a===$(NODE_MIN_MAJOR)&&b>=$(NODE_MIN_MINOR))?0:1)" || { \
		echo "Error: Node.js $$(node -v) is too old. GhostWebSurfer needs $(NODE_MIN_MAJOR).$(NODE_MIN_MINOR)+ (required by Playwright)."; \
		exit 1; \
	}

node_modules: check_node package.json package-lock.json
	npm ci
	@touch node_modules

# Downloads the Playwright browser (and system dependencies; may require sudo on Linux).
setup: node_modules
	npm run setup

# --- Main targets ---

run: node_modules
	@node bin/cli.js $(ARGS)

dashboard: node_modules
	@node bin/cli.js --mode dashboard $(ARGS)

test: node_modules
	@npm test

lint: node_modules
	@npm run lint && npm run format:check

format: node_modules
	@npm run format

clean:
	@echo "Cleaning the project..."
	@rm -rf node_modules output/*.log output/*.json output/*.csv output/*.html
	@rm -f output-log.txt

# --- Docker targets ---

docker-build:
	@echo "Building Docker image $(IMAGE):$(VERSION)..."
	@docker build -t $(IMAGE):latest -t $(IMAGE):$(VERSION) .

docker-run: docker-build
	@GWS_USER=$$(id -u):$$(id -g) docker compose up ghostwebsurfer

docker-dashboard: docker-build
	@GWS_USER=$$(id -u):$$(id -g) docker compose --profile dashboard run --rm ghostwebsurfer-dashboard

docker-push: docker-build
	@docker tag $(IMAGE):$(VERSION) $(REGISTRY)/$(IMAGE):$(VERSION)
	@docker tag $(IMAGE):latest $(REGISTRY)/$(IMAGE):latest
	@docker push $(REGISTRY)/$(IMAGE):$(VERSION)
	@docker push $(REGISTRY)/$(IMAGE):latest

docker-clean:
	@docker compose down -v
	@docker rmi $(IMAGE):latest $(IMAGE):$(VERSION) 2>/dev/null || true

help:
	@echo ""
	@echo "GhostWebSurfer - available commands"
	@echo "==================================="
	@echo ""
	@echo "LOCAL"
	@echo "  make run [ARGS=...]      Run a simulation (file mode)"
	@echo "  make dashboard           Run with the interactive terminal dashboard"
	@echo "  make setup               Download the Playwright browser (npm run setup)"
	@echo "  make test                Run the test suite"
	@echo "  make lint | format       ESLint + Prettier check / Prettier write"
	@echo "  make clean               Remove node_modules and generated reports"
	@echo "  make check_node          Verify the Node.js version"
	@echo ""
	@echo "DOCKER"
	@echo "  make docker-build        Build the image ($(IMAGE):latest and $(IMAGE):$(VERSION))"
	@echo "  make docker-run          Build and run in file mode"
	@echo "  make docker-dashboard    Build and run the interactive dashboard"
	@echo "  make docker-push         Tag and push to $(REGISTRY) (needs docker login)"
	@echo "  make docker-clean        Remove containers, volumes and images"
	@echo ""
	@echo "EXAMPLES"
	@echo "  make run ARGS=\"--url https://example.com --users 10 --format json,html\""
	@echo "  TARGET_URL=https://example.com make run"
	@echo "  make docker-run TARGET_URL=https://example.com"
	@echo ""
