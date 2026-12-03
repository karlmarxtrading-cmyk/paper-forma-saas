#!/usr/bin/env bash
set -euo pipefail

# Build-time installation only. This script does not start a listener.
cd "$(dirname "$0")/../.."
for command in curl tar sha256sum install mktemp uname; do
    command -v "$command" >/dev/null || { echo "Required build command unavailable: $command" >&2; exit 1; }
done
case "$(uname -m)" in
    x86_64|amd64)
        architecture=amd64
        archive_sha=018fb5d931f8d3725ea46839622fcb89ab2440a104186c7f410a74ada04895cc
        binary_sha=8756bfce5f97d5ff7d0ac588b8b9df3ed78290bd6acf482a27a5efdddd1ef7b4
        ;;
    aarch64|arm64)
        architecture=arm64
        archive_sha=0561a0dd94fa42836854c10eaadce02d176e8ff0cbfb556243d92ccc5dbf473b
        binary_sha=1e1db2b963c1635ec6b0551035d6b6c2046286e1cf88972dccba8a6f9132e65b
        ;;
    *) echo 'Unsupported Mailpit build architecture.' >&2; exit 1 ;;
esac
temporary=$(mktemp -d)
trap 'rm -rf -- "$temporary"' EXIT
archive="mailpit-linux-${architecture}.tar.gz"
curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
    --connect-timeout 15 --max-time 120 --retry 2 --max-filesize 16000000 \
    "https://github.com/axllent/mailpit/releases/download/v1.34.1/${archive}" \
    --output "$temporary/$archive"
printf '%s  %s\n' "$archive_sha" "$temporary/$archive" | sha256sum --check --status
tar -xzf "$temporary/$archive" -C "$temporary" mailpit
printf '%s  %s\n' "$binary_sha" "$temporary/mailpit" | sha256sum --check --status
install -d -m 0755 tools/bin
install -m 0755 "$temporary/mailpit" tools/bin/mailpit
printf 'Installed Mailpit v1.34.1 (%s); pinned archive and binary SHA-256 verified.\n' "$architecture"
