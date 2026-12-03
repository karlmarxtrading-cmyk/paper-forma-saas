"""Build an isolated Laravel browser fixture before starting any PHP process."""
import base64
import os
import secrets
from pathlib import Path


def isolated_database_env(root, temp, inherited):
    temp = temp.resolve(strict=True)
    for value in ('bootstrap/cache/config.php', inherited.get('APP_CONFIG_CACHE')):
        if value and os.path.lexists(root / value):
            raise RuntimeError('Browser qualification requires a checkout without a cached Laravel configuration.')
    database = temp / 'paperforma_browser_test.sqlite'
    database.touch(mode=0o600, exist_ok=False)
    views = temp / 'views'
    views.mkdir()
    return {
        'DB_CONNECTION': 'sqlite', 'DB_URL': '', 'DB_DATABASE': str(database),
        'PF_BROWSER_DATABASE': str(database), 'APP_CONFIG_CACHE': str(temp / 'config.php'),
        'APP_ROUTES_CACHE': str(temp / 'routes.php'), 'APP_EVENTS_CACHE': str(temp / 'events.php'),
        'APP_SERVICES_CACHE': str(temp / 'services.php'), 'APP_PACKAGES_CACHE': str(temp / 'packages.php'),
        'VIEW_COMPILED_PATH': str(views), 'APP_ENV': 'testing', 'APP_DEBUG': 'false',
        'APP_KEY': 'base64:' + base64.b64encode(secrets.token_bytes(32)).decode('ascii'),
        'APP_PREVIOUS_KEYS': '', 'PF_BROWSER_FIXTURE': 'isolated',
    }
