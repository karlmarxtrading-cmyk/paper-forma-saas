"""Windows Herd backend qualification; invoke from an extracted release."""
import argparse
import base64
import datetime as dt
import getpass
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import uuid
import zipfile

ROOT = Path(__file__).resolve().parents[2]
STAGES = ("check", "build", "test", "race", "all")


def runner(stage):
    output = ROOT / "local-results" / (dt.datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6])
    output.mkdir(parents=True)
    log = output / "run.log"
    report = {"requested": stage, "steps": [], "status": "FAIL"}
    # Allow machine/tool settings but discard inherited application/database configuration.
    env = {k: v for k, v in os.environ.items() if k.upper() in {
        "PATH","PATHEXT","SYSTEMROOT","SYSTEMDRIVE","WINDIR","COMSPEC","TEMP","TMP",
        "USERPROFILE","APPDATA","LOCALAPPDATA","PROGRAMFILES","PROGRAMFILES(X86)",
        "PROGRAMDATA","HOMEDRIVE","HOMEPATH","PROCESSOR_ARCHITECTURE","NUMBER_OF_PROCESSORS"
    }}
    key = "base64:" + base64.b64encode(secrets.token_bytes(32)).decode()
    env.update(APP_BASE_PATH=str(ROOT), APP_ENV="testing", APP_KEY=key, APP_DEBUG="false", APP_URL="http://localhost",
               DB_CONNECTION="mysql", DB_HOST="127.0.0.1", DB_PORT="3306",
               DB_DATABASE="paperforma_test", DB_USERNAME="pf_local_test",
               SESSION_DRIVER="array", CACHE_STORE="array", MAIL_MAILER="array", QUEUE_CONNECTION="sync",
               LOG_CHANNEL="stderr", PAPERFORMA_CHECKOUT_ENABLED="false", APP_TIMEZONE="UTC")
    private = [key]

    def record(line):
        for value in private:
            if value:
                line = line.replace(value, "[REDACTED]")
        print(line, flush=True)
        with log.open("a", encoding="utf-8") as f:
            f.write(line + "\n")

    def run(label, args, db=False):
        executable = shutil.which(args[0])
        if not executable:
            raise RuntimeError("Missing from PATH: " + args[0])
        child = env.copy()
        if not db:
            child.pop("DB_PASSWORD", None)
        record(">>> " + label)
        with subprocess.Popen([executable, *args[1:]], cwd=ROOT, env=child, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, text=True, errors="replace") as proc:
            for line in proc.stdout:
                record(line.rstrip())
            code = proc.wait()
        report["steps"].append({"step": label, "exit": code})
        if code:
            raise RuntimeError(f"{label} failed ({code})")

    try:
        if any((ROOT / p).exists() for p in (".env", ".env.testing", "bootstrap/cache/config.php")):
            raise RuntimeError("Extract this release to a fresh folder; existing environment or config cache detected.")
        run("PHP CLI", ["php", "-v"])
        run("Composer 2", ["composer", "--version", "--no-ansi"])
        if "Composer version 2." not in log.read_text(encoding="utf-8"):
            raise RuntimeError("Composer 2 required")
        run("Node 24", ["node", "-e", "process.exit(Number(process.versions.node.split('.')[0])===24?0:1)"])
        run("Node version", ["node", "--version"])
        run("npm version", ["npm", "--version"])
        pw = getpass.getpass("Password MySQL lokal pf_local_test: ")
        if not pw:
            raise RuntimeError("Password required")
        env["DB_PASSWORD"] = pw
        private.append(pw)
        run("PHP extensions and MySQL target", ["php","tools/windows/preflight.php"], True)
        if stage in ("all","build"):
            if (ROOT / "vendor").exists():
                raise RuntimeError("Clean-install proof needs an empty vendor location. Use a fresh extraction.")
            if (ROOT / "rename_livewire_files.php").is_file():
                run("Initialize Livewire filenames", ["php","rename_livewire_files.php"])
            if not (ROOT / "composer.lock").is_file():
                run("Resolve original constraints", ["composer","update","--no-install","--no-scripts","--no-interaction"])
            lock = ROOT / "composer.lock"
            before = hashlib.sha256(lock.read_bytes()).hexdigest()
            run("Clean install from Composer lock", ["composer","install","--prefer-dist","--no-interaction"])
            if before != hashlib.sha256(lock.read_bytes()).hexdigest():
                raise RuntimeError("Lock changed during install")
            run("Installed platform requirements", ["composer","check-platform-reqs"])
            if not (ROOT / "package-lock.json").is_file():
                run("Resolve npm lock", ["npm","install","--package-lock-only"])
            run("Clean npm install", ["npm","ci"])
            run("Portal build", ["npm","run","build"])
        if stage in ("all","test"):
            run("Require empty disposable DB", ["php","tools/windows/preflight.php","empty"], True)
            run("Laravel routes", ["php","artisan","route:list"], True)
            run("Migrations", ["php","artisan","migrate","--env=testing","--no-interaction"], True)
            run("Laravel suite on MySQL", ["php","vendor/bin/phpunit","-c","tools/windows/phpunit.mysql.xml","--testdox"], True)
        if stage in ("all","test","race"):
            run("Two PHP processes on MySQL", ["php","tools/mysql-race.php"], True)
        report["status"] = "PASS"
    except (OSError, RuntimeError, KeyboardInterrupt, EOFError) as error:
        record(str(error))
    finally:
        (output/"summary.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        with zipfile.ZipFile(output/"hasil.zip","w",zipfile.ZIP_DEFLATED) as z:
            for name in ("run.log","summary.json"):
                if (output/name).exists():
                    z.write(output/name,name)
            for name in ("composer.json","composer.lock","package-lock.json"):
                if (ROOT/name).is_file():
                    z.write(ROOT/name,name)
        print("Hasil:", output/"hasil.zip")
    return 0 if report["status"] == "PASS" else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("stage", choices=STAGES, default="all", nargs="?")
    sys.exit(runner(parser.parse_args().stage))
