#!/usr/bin/env bash
set -euo pipefail
if [[ $# -ne 1 || "$1" != "--scope=portal-only-staging" ]]; then
    printf '%s\n' 'Usage: bash deploy/portal-staging.sh --scope=portal-only-staging' >&2
    exit 64
fi
cd "$(dirname "$0")/.."
# Compatibility with the historical staging command. Use release.sh for the current Premium profile.
php artisan config:clear
php artisan paperforma:preflight-portal-staging "$1" --json
php tools/catalog-public-studio.php --check
php tools/verify_core.php
php artisan migrate --force --no-interaction
php artisan config:cache
php artisan route:cache
php artisan view:cache
# This command does not activate the private adapter, checkout or payment review.
