"""Run PaperForma qualification against a new, disposable loopback MySQL server.

The server and every client stay in this process's network namespace. This tool
never connects to a caller-supplied database and never reads production secrets.
No MySQL account credentials or application key are written into release evidence.
"""
from __future__ import annotations

import argparse
import base64
from contextlib import ExitStack
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import signal
import socket
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime-dir", type=Path, default=ROOT.parent / "runtime")
    parser.add_argument("--runs", type=int, default=20)
    parser.add_argument("--suite", choices=("payment", "all"), default="payment")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--prior-source", type=Path, default=ROOT.parent / "handoff/00_INPUT/PaperForma_RC15_Qualification.zip")
    args = parser.parse_args()
    if not 1 <= args.runs <= 100:
        parser.error("--runs must be 1..100")
    if (ROOT / "bootstrap/cache/config.php").exists():
        raise RuntimeError("Refusing cached application configuration; clear the test checkout's config cache first.")
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    output = args.output or ROOT / "evidence/implementation" / f"mysql-{args.suite}-{stamp}"
    output.mkdir(parents=True, exist_ok=False)
    runtime_bin = args.runtime_dir / "bin"

    def binary(name: str) -> str:
        candidate = runtime_bin / name
        found = str(candidate) if candidate.is_file() else shutil.which(name)
        if not found:
            raise RuntimeError(f"Required runtime executable not found: {name}")
        return found

    php, mysql, mysqld, mysqldump = (binary(name) for name in ("php", "mysql", "mysqld", "mysqldump"))
    basedirs = sorted((args.runtime_dir / "mysql").glob("mysql-8.4*-minimal"))
    basedir_options = [f"--basedir={basedirs[0]}"] if len(basedirs) == 1 else []
    password = secrets.token_hex(32)
    username = "pf_test_" + secrets.token_hex(5)
    app_key = "base64:" + base64.b64encode(secrets.token_bytes(32)).decode()
    redact_values = [password, username, app_key]

    def clean(value: str) -> str:
        for secret in redact_values:
            value = value.replace(secret, "[REDACTED]")
        return value

    inherited = {k: v for k, v in os.environ.items() if not (
        k.startswith(("DB_", "MYSQL", "APP_", "SESSION_", "CACHE_", "QUEUE_", "MAIL_", "PAPERFORMA_"))
    )}
    child_env = inherited | {
        "PATH": str(runtime_bin) + os.pathsep + os.environ.get("PATH", ""),
        "APP_ENV": "testing", "APP_KEY": app_key, "APP_DEBUG": "false",
        "APP_URL": "https://portal.paperforma.test", "APP_TIMEZONE": "UTC",
        "DB_CONNECTION": "mysql", "DB_HOST": "127.0.0.1", "DB_DATABASE": "paperforma_test",
        "DB_USERNAME": username, "DB_PASSWORD": password, "DB_URL": "",
        "SESSION_DRIVER": "array", "CACHE_STORE": "array", "MAIL_MAILER": "array",
        "QUEUE_CONNECTION": "database", "DB_QUEUE_CONNECTION": "mysql",
        "PAPERFORMA_CHECKOUT_ENABLED": "false", "PAPERFORMA_REVIEW_ENABLED": "false",
        "PAPERFORMA_STUDIO_PRODUCTION_APPROVED": "false", "PAPERFORMA_STUDIO_STAGING": "false",
        "PAPERFORMA_STUDIO_ORIGIN": "https://studio.paperforma.test",
        "PAPERFORMA_EXPECT_DB_DRIVER": "mysql", "BCRYPT_ROUNDS": "4",
        "LOG_CHANNEL": "stderr", "PULSE_ENABLED": "false", "TELESCOPE_ENABLED": "false",
        "NIGHTWATCH_ENABLED": "false",
    }
    report = {"result": "FAIL", "scope": "new disposable MySQL instance; no externally supplied target",
              "suite": args.suite, "requested_race_repetitions": args.runs, "steps": [], "started_utc": stamp}
    server = None
    started = time.monotonic()

    def source_hashes() -> dict[str, str]:
        paths = set()
        for folder in ("app", "bootstrap", "config", "database", "resources", "routes", "tests", "tools", "public", "private/dist"):
            for path in (ROOT / folder).rglob("*"):
                relative = path.relative_to(ROOT).as_posix()
                if path.is_file() and "__pycache__" not in path.parts and not relative.startswith("bootstrap/cache/"):
                    if folder != "database" or path.suffix == ".php":
                        paths.add(path)
        for name in ("composer.json", "composer.lock", "package.json", "package-lock.json", "phpunit.xml"):
            path = ROOT / name
            if path.is_file():
                paths.add(path)
        return {path.relative_to(ROOT).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest() for path in sorted(paths)}

    before_hashes = source_hashes()
    (output / "source-before.json").write_text(json.dumps(before_hashes, indent=2) + "\n")
    report["source_fingerprint_before"] = hashlib.sha256(json.dumps(before_hashes, sort_keys=True).encode()).hexdigest()

    def run_step(label: str, command: list[str], *, input_text: str | None = None, timeout: int = 180,
                 input_path: Path | None = None, output_path: Path | None = None,
                 env_override: dict[str, str] | None = None) -> subprocess.CompletedProcess:
        print(json.dumps({"step": label, "state": "RUNNING"}), flush=True)
        tick = time.monotonic()
        with ExitStack() as streams:
            input_stream = streams.enter_context(input_path.open()) if input_path is not None else None
            output_stream = streams.enter_context(output_path.open("w")) if output_path is not None else subprocess.PIPE
            completed = subprocess.run(command, input=input_text, stdin=input_stream, text=True, stdout=output_stream,
                                       stderr=subprocess.PIPE if output_path is not None else subprocess.STDOUT,
                                       cwd=ROOT, env=child_env | (env_override or {}), timeout=timeout)
        # SQL dumps are streamed only into the protected temporary directory.
        captured = completed.stderr if output_path is not None else completed.stdout
        log_name = label + ".log"
        (output / log_name).write_text(clean(captured or ""))
        step = {"step": label, "command": [clean(arg) for arg in command], "exit_code": completed.returncode,
                "duration_seconds": round(time.monotonic() - tick, 3), "log": log_name}
        report["steps"].append(step)
        print(json.dumps(step), flush=True)
        if completed.returncode:
            print(clean(captured or "")[-12000:], flush=True)
            raise RuntimeError(f"{label} failed; see {log_name}")
        return completed

    with tempfile.TemporaryDirectory(prefix="pf-disposable-mysql-") as temporary:
        temp = Path(temporary)
        os.chmod(temp, 0o700)
        data = temp / "data"
        server_log = temp / "mysqld.log"
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as reservation:
                reservation.bind(("127.0.0.1", 0))
                port = reservation.getsockname()[1]
            child_env["DB_PORT"] = str(port)
            common = [*basedir_options, f"--datadir={data}", "--socket=", "--mysqlx=OFF", "--skip-log-bin"]
            run_step("initialize", [mysqld, "--no-defaults", *common, "--initialize-insecure"], timeout=120)
            command = [mysqld, "--no-defaults", *common, "--bind-address=127.0.0.1", f"--port={port}",
                       f"--pid-file={temp / 'mysqld.pid'}", f"--log-error={server_log}",
                       f"--secure-file-priv={temp}"]
            server = subprocess.Popen(command, cwd=ROOT, env=child_env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            root_config = temp / "root-client.cnf"
            root_config.write_text(f"[client]\nprotocol=TCP\nhost=127.0.0.1\nport={port}\nuser=root\nconnect-timeout=2\n")
            os.chmod(root_config, 0o600)
            root_client = [mysql, f"--defaults-file={root_config}", "--batch", "--skip-column-names"]
            deadline = time.monotonic() + 60
            while True:
                if server.poll() is not None:
                    raise RuntimeError("Disposable mysqld exited before readiness.")
                probe = subprocess.run(root_client, input="SELECT 1;\n", text=True, stdout=subprocess.PIPE,
                                       stderr=subprocess.PIPE, env=child_env, timeout=4)
                if probe.returncode == 0:
                    break
                if time.monotonic() > deadline:
                    raise RuntimeError("Disposable MySQL did not become ready over loopback TCP.")
                time.sleep(0.2)
            report["server"] = {"bind": "127.0.0.1", "port": port, "unix_socket": False,
                                "mysqlx": False, "externally_supplied_target": False}
            sql = ("SET GLOBAL partial_revokes = ON;\n"
                   "CREATE DATABASE paperforma_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\n"
                   f"CREATE USER '{username}'@'127.0.0.1' IDENTIFIED BY '{password}';\n"
                   f"GRANT ALL PRIVILEGES ON `paperforma_test`.* TO '{username}'@'127.0.0.1';\n")
            run_step("create-scoped-fixture", root_client, input_text=sql)
            target_probe = r'''require 'vendor/autoload.php'; $app=require 'bootstrap/app.php'; $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap(); $c=Illuminate\Support\Facades\DB::connection(); $r=$c->selectOne('SELECT DATABASE() AS db, VERSION() AS version, @@default_storage_engine AS engine'); if (!app()->environment('testing') || $c->getDriverName()!=='mysql' || $r->db!=='paperforma_test' || !str_starts_with($r->version,'8.4.') || strtolower($r->engine)!=='innodb') {throw new RuntimeException('Unsafe or incompatible effective test target');} echo json_encode(['driver'=>$c->getDriverName(),'database'=>$r->db,'version'=>$r->version,'engine'=>$r->engine,'host'=>$c->getConfig('host')], JSON_THROW_ON_ERROR), PHP_EOL;'''
            run_step("effective-target", [php, "-r", target_probe])
            # Force the PHPUnit process to this same database, independently of
            # phpunit.xml's portable SQLite defaults. All test paths become absolute.
            tree = ET.parse(ROOT / "phpunit.xml")
            xml_root = tree.getroot()
            xml_root.set("bootstrap", str(ROOT / "vendor/autoload.php"))
            for directory in xml_root.iter("directory"):
                directory.text = str(ROOT / directory.text)
            env_nodes = {node.attrib["name"]: node for node in xml_root.findall("php/env")}
            for name, value in {"APP_ENV": "testing", "DB_CONNECTION": "mysql", "DB_DATABASE": "paperforma_test", "DB_URL": ""}.items():
                node = env_nodes[name]
                node.set("value", value)
                node.set("force", "true")
            phpunit_config = temp / "phpunit.mysql.xml"
            tree.write(phpunit_config, encoding="utf-8", xml_declaration=True)
            shutil.copyfile(phpunit_config, output / "phpunit.mysql.xml")
            test_command = [php, "vendor/bin/phpunit", "-c", str(phpunit_config), "--colors=never",
                            "--log-junit", str(output / "phpunit.junit.xml")]
            if args.suite == "payment":
                test_command += ["--filter", "Payment"]
            run_step("phpunit-mysql", test_command, timeout=600)
            run_step("migrate", [php, "artisan", "migrate", "--env=testing", "--no-interaction"], timeout=120)
            race = run_step("http-kernel-race", [php, "tools/mysql-race.php", f"--runs={args.runs}"], timeout=900)
            records = [json.loads(line) for line in race.stdout.splitlines() if line.startswith("{")]
            if (not records or records[-1].get("result") != "PASS"
                    or records[-1].get("renewal_repetitions") != args.runs
                    or records[-1].get("concurrent_replay_attempts") != 100
                    or sum(row.get("case") == "two-approved-payments" and row.get("status") == "PASS" for row in records) != args.runs
                    or any(row.get("status", "PASS") != "PASS" for row in records)):
                raise RuntimeError("Incomplete or failed payment race evidence")
            report["payment_race"] = records[-1]
            owner = run_step("owner-race", [php, "tools/owner_race.php"])
            owner_record = json.loads(owner.stdout)
            if owner_record != {"grants": ["created", "noop"], "outcomes": ["protected", "suspended"], "active": 1, "events": 2}:
                raise RuntimeError("Owner concurrency invariants failed")
            report["owner_race"] = owner_record
            before_restore = run_step("fingerprint-original-before", [php, "tools/database_fingerprint.php"])
            original_snapshot = json.loads(before_restore.stdout)
            original_ledger = run_step("reconcile-original", [php, "artisan", "paperforma:reconcile", "--json"])
            original_reconciliation = json.loads(original_ledger.stdout)
            scoped_config = temp / "source-client.cnf"
            scoped_config.write_text(f"[client]\nprotocol=TCP\nhost=127.0.0.1\nport={port}\nuser={username}\npassword={password}\n")
            os.chmod(scoped_config, 0o600)
            dump = temp / "synthetic-backup.sql"
            run_step("backup", [mysqldump, f"--defaults-file={scoped_config}", "--single-transaction", "--no-tablespaces",
                                "--set-gtid-purged=OFF", "--column-statistics=0", "--skip-comments", "--hex-blob", "paperforma_test"],
                     output_path=dump, timeout=180)
            os.chmod(dump, 0o600)
            restore_user, restore_password = "pf_restore_" + secrets.token_hex(4), secrets.token_hex(32)
            reader_user, reader_password = "pf_reader_" + secrets.token_hex(4), secrets.token_hex(32)
            redact_values += [restore_user, restore_password, reader_user, reader_password]
            restore_sql = (
                "CREATE DATABASE paperforma_restore_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\n"
                f"CREATE USER '{restore_user}'@'127.0.0.1' IDENTIFIED BY '{restore_password}';\n"
                f"GRANT ALL PRIVILEGES ON `paperforma_restore_test`.* TO '{restore_user}'@'127.0.0.1';\n"
                f"CREATE USER '{reader_user}'@'127.0.0.1' IDENTIFIED BY '{reader_password}';\n"
                f"GRANT SELECT ON `paperforma_restore_test`.* TO '{reader_user}'@'127.0.0.1';\n"
            )
            run_step("create-separate-restore-target", root_client, input_text=restore_sql)
            restore_config = temp / "restore-client.cnf"
            restore_config.write_text(f"[client]\nprotocol=TCP\nhost=127.0.0.1\nport={port}\nuser={restore_user}\npassword={restore_password}\n")
            os.chmod(restore_config, 0o600)
            restore_env = {"DB_DATABASE": "paperforma_restore_test", "DB_USERNAME": restore_user, "DB_PASSWORD": restore_password}
            run_step("restore-separate-target", [mysql, f"--defaults-file={restore_config}", "--database=paperforma_restore_test"],
                     input_path=dump, timeout=180)
            restored = run_step("fingerprint-restored", [php, "tools/database_fingerprint.php"], env_override=restore_env)
            restored_snapshot = json.loads(restored.stdout)
            if restored_snapshot["tables"] != original_snapshot["tables"] or restored_snapshot["table_count"] != original_snapshot["table_count"]:
                raise RuntimeError("Restored schema/ordered row fingerprints do not exactly match the original.")
            restored_ledger = run_step("reconcile-restored", [php, "artisan", "paperforma:reconcile", "--json"], env_override=restore_env)
            restored_reconciliation = json.loads(restored_ledger.stdout)
            for name in ("result", "counts", "totals", "issues"):
                if restored_reconciliation[name] != original_reconciliation[name]:
                    raise RuntimeError("Restored ledger reconciliation differs: " + name)
            report["backup_restore"] = {"result": "PASS", "schema_and_ordered_rows_equal": True,
                                        "ledger_invariants_equal": True, "table_count": original_snapshot["table_count"],
                                        "dump_bytes": dump.stat().st_size, "raw_dump_retained": False,
                                        "restore_target": "paperforma_restore_test", "source_target": "paperforma_test"}
            report["backup_restore"]["schema_comparison"] = "Information-schema metadata including charset/collation; SHOW CREATE may spell inherited CHARACTER SET explicitly after restore."

            if args.prior_source.is_file():
                archive_hash = hashlib.sha256(args.prior_source.read_bytes()).hexdigest()
                legacy_dir = temp / "prior-source"
                legacy_dir.mkdir()
                with zipfile.ZipFile(args.prior_source) as archive:
                    for member in archive.infolist():
                        member_path = Path(member.filename)
                        if member_path.is_absolute() or ".." in member_path.parts or ((member.external_attr >> 16) & 0o170000) == 0o120000:
                            raise RuntimeError("Unsafe prior-source archive member.")
                    archive.extractall(legacy_dir)
                candidates = [path.parent for path in legacy_dir.rglob("artisan") if (path.parent / "bootstrap/app.php").is_file()]
                if len(candidates) != 1:
                    raise RuntimeError("Prior-source archive must contain exactly one Laravel application.")
                legacy_root = candidates[0]
                for path in ("bootstrap/cache", "storage/framework/cache/data", "storage/framework/sessions", "storage/framework/views", "storage/logs"):
                    (legacy_root / path).mkdir(parents=True, exist_ok=True)
                read_env = restore_env | {"DB_USERNAME": reader_user, "DB_PASSWORD": reader_password}
                rollback = run_step("prior-code-readonly-compatibility", [php, "tools/rollback_readonly_smoke.php", str(legacy_root)], env_override=read_env)
                report["rollback_compatibility"] = json.loads(rollback.stdout) | {"prior_source_sha256": archive_hash,
                    "writable_rollback": "NOT_QUALIFIED: prior code lacks the new review pause and settlement identity enforcement"}
            else:
                report["rollback_compatibility"] = {"result": "NOT_RUN", "reason": "Prior source archive unavailable"}
            original_after = run_step("fingerprint-original-after", [php, "tools/database_fingerprint.php"])
            restored_after = run_step("fingerprint-restored-after", [php, "tools/database_fingerprint.php"], env_override=restore_env)
            if json.loads(original_after.stdout) != original_snapshot or json.loads(restored_after.stdout) != restored_snapshot:
                raise RuntimeError("Backup, restore, reconciliation or compatibility smoke changed financial/source data.")
            report["backup_restore"]["original_preserved"] = True
            report["backup_restore"]["restored_preserved_after_readonly_smoke"] = True
            report["result"] = "PASS"
        except Exception as error:
            report["error"] = clean(str(error))
            print(json.dumps({"result": "FAIL", "error": report["error"]}), flush=True)
        finally:
            if server is not None:
                if server.poll() is None:
                    server.send_signal(signal.SIGTERM)
                    try:
                        server.wait(timeout=30)
                    except subprocess.TimeoutExpired:
                        server.kill()
                        server.wait(timeout=10)
                report["server_exit_code"] = server.returncode
            if server_log.exists():
                (output / "mysqld.log").write_text(clean(server_log.read_text(errors="replace")))
            report["duration_seconds"] = round(time.monotonic() - started, 3)
            report["credentials_persisted"] = False
            after_hashes = source_hashes()
            (output / "source-after.json").write_text(json.dumps(after_hashes, indent=2) + "\n")
            report["source_fingerprint_after"] = hashlib.sha256(json.dumps(after_hashes, sort_keys=True).encode()).hexdigest()
            report["source_changed_during_run"] = sorted(name for name in before_hashes.keys() | after_hashes.keys()
                                                        if before_hashes.get(name) != after_hashes.get(name))
            if report["result"] == "PASS" and report["source_changed_during_run"]:
                report["result"] = "INCONCLUSIVE_SOURCE_CHANGED"
            (output / "summary.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({"result": report["result"], "evidence": str(output), "seconds": report["duration_seconds"]}), flush=True)
    return 0 if report["result"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
