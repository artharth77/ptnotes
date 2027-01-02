#!/usr/bin/env bash
# Generate a self-signed TLS certificate for the nginx compose service.
#
# Writes docker/certs/fullchain.pem + docker/certs/privkey.pem with SAN entries
# for localhost, 127.0.0.1 and every name/IP passed on the command line.
#
# Usage: docker/gen-cert.sh [host-or-ip ...]
# Example: docker/gen-cert.sh ptnotes.local 192.168.1.20
set -euo pipefail

if ! command -v openssl >/dev/null 2>&1; then
  echo "Error: openssl is required." >&2
  exit 1
fi

DOCKER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CERTS_DIR="$DOCKER_DIR/certs"
mkdir -p "$CERTS_DIR"

san="DNS:localhost,IP:127.0.0.1"
cn="localhost"
for name in "$@"; do
  if [[ "$name" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ || "$name" == *:* ]]; then
    san+=",IP:${name}"
  else
    san+=",DNS:${name}"
  fi
  if [[ "$cn" == "localhost" ]]; then
    cn="$name"
  fi
done

openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 825 \
  -keyout "$CERTS_DIR/privkey.pem" \
  -out "$CERTS_DIR/fullchain.pem" \
  -subj "/CN=${cn}" \
  -addext "subjectAltName=${san}" \
  -addext "basicConstraints=critical,CA:FALSE" \
  -addext "keyUsage=critical,digitalSignature,keyEncipherment" \
  -addext "extendedKeyUsage=serverAuth" >/dev/null 2>&1

chmod 600 "$CERTS_DIR/privkey.pem"

echo "Created self-signed certificate for:"
echo "  CN=${cn}"
echo "  SAN=${san}"
echo "  $CERTS_DIR/fullchain.pem"
echo "  $CERTS_DIR/privkey.pem"
echo ""
echo "Browsers will warn until you trust this certificate (or replace it with a"
echo "CA-issued fullchain.pem/privkey.pem). Then run: docker compose up -d"
