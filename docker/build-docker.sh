#!/usr/bin/env bash
# Build the PTNotes web-server image for linux/amd64 + linux/arm64.
#
# Default: builds each platform separately and loads them into the local image
# store as ptnotes-web:local-amd64 / ptnotes-web:local-arm64 (and tags the
# current machine's arch as ptnotes-web:local for `docker compose up`).
#
# --push: builds a single multi-arch manifest and pushes it to a registry.
set -euo pipefail

PLATFORMS="linux/amd64,linux/arm64"
MODE="local"
TAG=""
REGISTRY=""
NO_CACHE=0

usage() {
  cat <<'EOF'
Usage: docker/build-docker.sh [options]

Builds the PTNotes web-server Docker image for linux/amd64 and linux/arm64.

Options:
  --push                Build a multi-arch manifest and push (requires --registry)
  --registry <prefix>   Registry/repository prefix for --push (e.g. ghcr.io/you)
  --tag <tag>           Tag: default "local" (local mode) or "latest" (--push)
  --no-cache            Pass --no-cache to the build
  -h, --help            Show this help

Examples:
  docker/build-docker.sh
  docker/build-docker.sh --registry ghcr.io/you --push
  docker/build-docker.sh --registry ghcr.io/you --tag 0.28.0 --push
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --push)
      MODE="push"
      shift
      ;;
    --registry)
      REGISTRY="${2:?--registry requires a value}"
      shift 2
      ;;
    --tag)
      TAG="${2:?--tag requires a value}"
      shift 2
      ;;
    --no-cache)
      NO_CACHE=1
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      echo "" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: docker is not installed or not on PATH." >&2
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "Error: the Docker daemon is not running. Start Docker Desktop / dockerd first." >&2
  exit 1
fi
if ! docker buildx version >/dev/null 2>&1; then
  echo "Error: docker buildx is required (Docker Desktop includes it)." >&2
  exit 1
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

run_build() {
  local image="$1"
  local platform="$2"
  local args=(buildx build --platform "$platform" -t "$image")
  if [[ "$NO_CACHE" == "1" ]]; then
    args+=(--no-cache)
  fi
  args+=(.)
  docker "${args[@]}"
}

if [[ "$MODE" == "push" ]]; then
  if [[ -z "$REGISTRY" ]]; then
    echo "Error: --push requires --registry <prefix> (e.g. ghcr.io/you)." >&2
    exit 1
  fi
  TAG="${TAG:-latest}"
  IMAGE="${REGISTRY%/}/ptnotes-web:${TAG}"
  echo "Building and pushing ${IMAGE} for ${PLATFORMS}..."
  args=(buildx build --platform "$PLATFORMS" -t "$IMAGE")
  if [[ "$NO_CACHE" == "1" ]]; then
    args+=(--no-cache)
  fi
  args+=(--push .)
  docker "${args[@]}"
  echo ""
  echo "Pushed ${IMAGE}"
  echo "  docker run --rm -p 9380:9380 -v ptnotes-config:/data/config -v ~/.ptnotes/notes:/data/notes ${IMAGE}"
  exit 0
fi

TAG="${TAG:-local}"
for entry in "linux/amd64:amd64" "linux/arm64:arm64"; do
  platform="${entry%%:*}"
  arch="${entry##*:}"
  image="ptnotes-web:${TAG}-${arch}"
  echo ""
  echo "==> Building ${image} (${platform})"
  run_build "$image" "$platform"
done

case "$(uname -m)" in
  x86_64 | amd64) host_arch="amd64" ;;
  arm64 | aarch64) host_arch="arm64" ;;
  *) host_arch="" ;;
esac
if [[ -n "$host_arch" ]]; then
  docker tag "ptnotes-web:${TAG}-${host_arch}" "ptnotes-web:${TAG}"
fi

echo ""
echo "Built:"
echo "  ptnotes-web:${TAG}-amd64  (linux/amd64)"
echo "  ptnotes-web:${TAG}-arm64  (linux/arm64)"
if [[ -n "$host_arch" ]]; then
  echo "  ptnotes-web:${TAG}        (current machine: ${host_arch})"
fi
echo ""
echo "Run with compose (from the repo root, uses the locally built image):"
echo "  docker compose -f docker/docker-compose.yml up -d --no-build"
echo ""
echo "Test the amd64 image on an Apple Silicon Mac:"
echo "  docker run --rm -p 9381:9380 ptnotes-web:${TAG}-amd64"
