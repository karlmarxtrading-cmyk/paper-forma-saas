#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
php artisan config:clear
php artisan paperforma:preflight --json
php tools/catalog-public-studio.php --check
php tools/verify_core.php
php artisan migrate --force --no-interaction
php artisan config:cache
php artisan route:cache
php artisan view:cache
# Laravel Cloud restarts its supervised background processes after deployment.
# Do not run migration rollback, database refresh, APP_KEY rotation or tests here.
