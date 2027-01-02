#!/usr/bin/env bash
# Build the PTNotes web-server image for linux/amd64 + linux/arm64.
#
# Default (local): builds each platform separately and loads them into the
# local image store as artharth/ptnotes-web:<tag>-amd64 / -arm64, and tags the
# current machine's arch as artharth/ptnotes-web:<tag> for `docker compose up`.
#
# Tags: default tag is "local"; --latest tags "latest"; --tag <tag> picks a
# specific tag; both together produce both tags.
#
# --push: builds one multi-arch manifest per tag and pushes all of them.
set -euo pipefail

PLATFORMS="linux/amd64,linux/arm64"
MODE="local"
TAG=""
LATEST=0
REGISTRY=""
NO_CACHE=0

usage() {
  cat <<'EOF'
Usage: docker/build-docker.sh [options]

Builds the PTNotes web-server Docker image for linux/amd64 and linux/arm64.

Options:
  --tag <tag>           Build a specific tag (default "local")
  --latest              Also tag "latest" (or use only "latest" when --tag is omitted)
  --push                Push the built image(s) (requires --registry)
  --registry <prefix>   Registry/repository prefix for --push (e.g. docker.io/you)
  --no-cache            Pass --no-cache to the build
  -h, --help            Show this help

Examples:
  docker/build-docker.sh
  docker/build-docker.sh --latest
  docker/build-docker.sh --tag 0.29.0 --latest
  docker/build-docker.sh --registry docker.io/you --latest --push
  docker/build-docker.sh --registry docker.io/you --tag 0.29.0 --latest --push
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --push)
      MODE="push"
      shift
      ;;
    --latest)
      LATEST=1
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

TAGS=()
if [[ -n "$TAG" && "$LATEST" == "1" ]]; then
  TAGS+=("$TAG")
  if [[ "$TAG" != "latest" ]]; then
    TAGS+=("latest")
  fi
elif [[ "$LATEST" == "1" ]]; then
  TAGS+=("latest")
elif [[ -n "$TAG" ]]; then
  TAGS+=("$TAG")
else
  TAGS+=("local")
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if [[ "$MODE" == "push" ]]; then
  if [[ -z "$REGISTRY" ]]; then
    echo "Error: --push requires --registry <prefix> (e.g. docker.io/you)." >&2
    exit 1
  fi
  REPO="${REGISTRY%/}/ptnotes-web"
  echo "Building and pushing ${REPO} (${TAGS[*]}) for ${PLATFORMS}..."
  args=(buildx build --platform "$PLATFORMS")
  for tag in "${TAGS[@]}"; do
    args+=(-t "${REPO}:${tag}")
  done
  if [[ "$NO_CACHE" == "1" ]]; then
    args+=(--no-cache)
  fi
  args+=(--push .)
  docker "${args[@]}"
  echo ""
  echo "Pushed:"
  for tag in "${TAGS[@]}"; do
    echo "  ${REPO}:${tag}"
  done
  echo "  docker run --rm -p 9380:9380 -v ptnotes-config:/data/config -v ~/.ptnotes/notes:/data/notes ${REPO}:${TAGS[0]}"
  exit 0
fi

REPO="artharth/ptnotes-web"
case "$(uname -m)" in
  x86_64 | amd64) host_arch="amd64" ;;
  arm64 | aarch64) host_arch="arm64" ;;
  *) host_arch="" ;;
esac

for entry in "linux/amd64:amd64" "linux/arm64:arm64"; do
  platform="${entry%%:*}"
  arch="${entry##*:}"
  echo ""
  echo "==> Building ${REPO} (${TAGS[*]}) for ${platform}"
  args=(buildx build --platform "$platform" --load)
  for tag in "${TAGS[@]}"; do
    args+=(-t "${REPO}:${tag}-${arch}")
  done
  if [[ "$NO_CACHE" == "1" ]]; then
    args+=(--no-cache)
  fi
  args+=(.)
  docker "${args[@]}"
done

if [[ -n "$host_arch" ]]; then
  for tag in "${TAGS[@]}"; do
    docker tag "${REPO}:${tag}-${host_arch}" "${REPO}:${tag}"
  done
fi

echo ""
echo "Built:"
for tag in "${TAGS[@]}"; do
  echo "  ${REPO}:${tag}-amd64  (linux/amd64)"
  echo "  ${REPO}:${tag}-arm64  (linux/arm64)"
  if [[ -n "$host_arch" ]]; then
    echo "  ${REPO}:${tag}        (current machine: ${host_arch})"
  fi
done
echo ""
echo "Run with compose (from the repo root, uses the locally built image):"
echo "  docker compose -f docker/docker-compose.yml up -d --no-build"
echo ""
echo "Test the amd64 image on an Apple Silicon Mac:"
echo "  docker run --rm -p 9381:9380 ${REPO}:${TAGS[0]}-amd64"
