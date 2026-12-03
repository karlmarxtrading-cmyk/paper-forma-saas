#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
php artisan paperforma:health --json
php artisan paperforma:reconcile --json
php artisan schedule:list --no-ansi
