#!/usr/bin/env bash
# GhostWebSurfer Docker helper: runs a simulation in the container with common options.
# Extra arguments after "--" are forwarded to the CLI, e.g.:  ./docker-run.sh -u https://example.com -- --format json,html

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IMAGE="${IMAGE:-ghostwebsurfer:latest}"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

TARGET_URL="${TARGET_URL:-https://google.com/}"
TOTAL_USERS="${TOTAL_USERS:-5}"
CONCURRENCY="${CONCURRENCY:-5}"
WAIT_MS="${WAIT_MS:-2000}"
PAGE_LOAD_TIMEOUT_MS="${PAGE_LOAD_TIMEOUT_MS:-60000}"
OUTPUT_DIR="${OUTPUT_DIR:-./output}"
DASHBOARD_MODE=false
EXTRA_ARGS=()

usage() {
    cat <<EOF
Usage: $0 [OPTIONS] [-- CLI_ARGS...]

Options:
  -u, --url URL          Target URL to test (default: $TARGET_URL)
  -n, --users NUM        Total number of users to simulate (default: $TOTAL_USERS)
  -c, --concurrency NUM  Maximum concurrent users (default: $CONCURRENCY)
  -w, --wait MS          Extra wait after page load in ms (default: $WAIT_MS)
  -t, --timeout MS       Page load timeout in ms (default: $PAGE_LOAD_TIMEOUT_MS)
  -d, --dashboard        Run in dashboard mode (interactive)
  -o, --output DIR       Output directory for logs/reports, relative or absolute (default: $OUTPUT_DIR)
  -h, --help             Show this help message

Everything after "--" is passed unchanged to the GhostWebSurfer CLI
(see "docker run --rm $IMAGE --help").

Examples:
  $0 -u https://example.com -n 10 -c 3
  $0 --dashboard -u https://example.com
  $0 -u https://example.com -o /tmp/results -- --format json,html --max-p95 3000
EOF
}

require_value() {
    if [[ $# -lt 2 || -z "${2:-}" ]]; then
        echo -e "${RED}Option $1 requires a value${NC}" >&2
        exit 1
    fi
}

while [[ $# -gt 0 ]]; do
    case $1 in
        -u|--url) require_value "$@"; TARGET_URL="$2"; shift 2 ;;
        -n|--users) require_value "$@"; TOTAL_USERS="$2"; shift 2 ;;
        -c|--concurrency) require_value "$@"; CONCURRENCY="$2"; shift 2 ;;
        -w|--wait) require_value "$@"; WAIT_MS="$2"; shift 2 ;;
        -t|--timeout) require_value "$@"; PAGE_LOAD_TIMEOUT_MS="$2"; shift 2 ;;
        -d|--dashboard) DASHBOARD_MODE=true; shift ;;
        -o|--output) require_value "$@"; OUTPUT_DIR="$2"; shift 2 ;;
        -h|--help) usage; exit 0 ;;
        --) shift; EXTRA_ARGS=("$@"); break ;;
        *) echo -e "${RED}Unknown option: $1${NC}" >&2; usage >&2; exit 1 ;;
    esac
done

# Resolve to an absolute path so both relative and absolute -o values work with `docker run -v`.
mkdir -p "$OUTPUT_DIR"
OUTPUT_DIR="$(cd "$OUTPUT_DIR" && pwd)"

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo -e "${YELLOW}Image $IMAGE not found, building it...${NC}"
    docker build -t "$IMAGE" "$SCRIPT_DIR"
fi

echo -e "${GREEN}Starting GhostWebSurfer in Docker...${NC}"
echo "  URL:         $TARGET_URL"
echo "  Users:       $TOTAL_USERS (concurrency $CONCURRENCY)"
echo "  Wait:        ${WAIT_MS}ms, timeout ${PAGE_LOAD_TIMEOUT_MS}ms"
echo "  Output:      $OUTPUT_DIR"

DOCKER_ARGS=(
    --rm
    --security-opt "seccomp=$SCRIPT_DIR/docker/seccomp_profile.json"
    --ipc=host
    --user "$(id -u):$(id -g)"
    -e "TARGET_URL=$TARGET_URL"
    -e "TOTAL_USERS=$TOTAL_USERS"
    -e "CONCURRENCY=$CONCURRENCY"
    -e "WAIT_MS=$WAIT_MS"
    -e "PAGE_LOAD_TIMEOUT_MS=$PAGE_LOAD_TIMEOUT_MS"
    -v "$OUTPUT_DIR:/app/output"
)

if [ "$DASHBOARD_MODE" = true ]; then
    echo -e "  Mode:        ${GREEN}Dashboard (interactive)${NC}\n"
    docker run -it "${DOCKER_ARGS[@]}" -e OUTPUT_MODE=dashboard "$IMAGE" ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}
else
    echo -e "  Mode:        ${GREEN}File output${NC}\n"
    # Keep the container's exit code (non-zero when thresholds are violated) after printing the result.
    set +e
    docker run "${DOCKER_ARGS[@]}" -e OUTPUT_MODE=file "$IMAGE" ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}
    STATUS=$?
    set -e
    if [ "$STATUS" -eq 0 ]; then
        echo -e "${GREEN}Simulation complete!${NC} Results in ${YELLOW}$OUTPUT_DIR${NC}"
    else
        echo -e "${RED}Simulation finished with exit code $STATUS${NC} (see $OUTPUT_DIR)"
    fi
    exit "$STATUS"
fi
