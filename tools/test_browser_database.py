import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from browser_database import isolated_database_env


class BrowserDatabaseTest(unittest.TestCase):
    def test_cached_checkout_and_custom_cache_rejected_before_db_creation(self):
        for custom in (False, True):
            with self.subTest(custom=custom), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                work = root / 'work'
                work.mkdir()
                sentinel = root / 'sentinel.sqlite'
                with sqlite3.connect(sentinel) as db:
                    db.execute('create table sentinel (marker text)')
                    db.execute("insert into sentinel values ('preserve')")
                before = sentinel.read_bytes()
                cache = root / ('custom/config.php' if custom else 'bootstrap/cache/config.php')
                cache.parent.mkdir(parents=True)
                cache.write_text("<?php return ['database'=>['default'=>'sqlite','connections'=>['sqlite'=>['driver'=>'sqlite','database'=>'" + str(sentinel) + "']]]];")
                env = {'APP_CONFIG_CACHE': str(cache)} if custom else {}
                with self.assertRaisesRegex(RuntimeError, 'cached'):
                    isolated_database_env(root, work, env)
                self.assertEqual(list(work.iterdir()), [])
                self.assertEqual(before, sentinel.read_bytes())

    def test_clean_fixture_uses_fresh_file_and_private_caches(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            with tempfile.TemporaryDirectory(dir=root) as work:
                env = isolated_database_env(root, Path(work), {'APP_KEY': 'inherited'})
                self.assertEqual(Path(env['DB_DATABASE']).parent, Path(work))
                self.assertEqual(env['DB_DATABASE'], env['PF_BROWSER_DATABASE'])
                self.assertNotEqual(env['APP_KEY'], 'inherited')
                self.assertEqual(env['DB_CONNECTION'], 'sqlite')
                self.assertFalse(os.path.exists(env['APP_CONFIG_CACHE']))
                with self.assertRaises(FileExistsError):
                    isolated_database_env(root, Path(work), {})


if __name__ == '__main__':
    unittest.main()
