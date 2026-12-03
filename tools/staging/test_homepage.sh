#!/bin/sh
# Run only the changed Laravel tests in a disposable copy, using in-memory SQLite.
set -eu
umask 077
source_dir=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
test_dir=$(mktemp -d "${TMPDIR:-/tmp}/pf-homepage-XXXXXXXX")
trap 'rm -rf -- "$test_dir"' EXIT
mkdir "$test_dir/app" "$test_dir/composer"
cd "$source_dir"
for item in app artisan bootstrap composer.json composer.lock config database lang phpunit.xml public resources routes storage tests tools private; do
    case "$item" in
        bootstrap) mkdir -p "$test_dir/app/bootstrap/cache"; cp bootstrap/*.php "$test_dir/app/bootstrap/" ;;
        storage) mkdir -p "$test_dir/app/storage/framework/cache/data" "$test_dir/app/storage/framework/views" "$test_dir/app/storage/framework/sessions" "$test_dir/app/storage/logs" ;;
        database) mkdir "$test_dir/app/database"; cp -R database/migrations database/factories database/seeders "$test_dir/app/database/" ;;
        *) cp -R -- "$item" "$test_dir/app/" ;;
    esac
done
cd "$test_dir/app"
env -i PATH="$PATH" TMPDIR="$test_dir" COMPOSER_HOME="$test_dir/composer" \
    APP_ENV=testing APP_DEBUG=false APP_URL=https://portal.paperforma.test APP_KEY="base64:$(php -r 'echo base64_encode(random_bytes(32));')" \
    DB_CONNECTION=sqlite DB_DATABASE=:memory: DB_URL='' SESSION_DRIVER=array CACHE_STORE=array \
    QUEUE_CONNECTION=sync MAIL_MAILER=array LOG_CHANNEL=stderr \
    sh -eu -c '
        composer install --prefer-dist --no-interaction --no-progress --no-scripts
        php artisan package:discover --no-ansi
        vendor/bin/phpunit tests/Feature/OwnerGovernanceTest.php tests/Feature/HomepagePresentationTest.php tests/Feature/Settings/ProfileUpdateTest.php tests/Feature/Auth/EmailVerificationTest.php tests/Feature/Auth/CredentialRevocationTest.php tests/Feature/StudioAccessTest.php tests/Feature/StudioHttpBoundaryTest.php
    '
