#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
php tools/check_lockfiles.php
composer validate --strict --no-check-publish
composer install --no-dev --prefer-dist --optimize-autoloader --no-interaction
composer check-platform-reqs --no-dev
npm ci --include=dev --no-fund
npm run build
(
  cd studio-source
  npm ci --include=dev --no-fund
  npm run build
)
php tools/catalog-public-studio.php
php tools/verify_core.php
test -s public/portal/build/manifest.json
# Configuration, secrets and database connectivity belong to the deployment phase.
# Never run tests, dependency updates, key rotation or destructive migrations here.
