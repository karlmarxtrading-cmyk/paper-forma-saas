#!/usr/bin/env python3
"""Real local SMTP + Laravel database-worker failure/crash qualification.

Uses a new disposable SQLite database and ephemeral APP_KEY, loopback SMTP only.
All children must run in this same execution/network namespace. Never reads or
modifies the configured application database. No message body or secret is saved.
"""
from __future__ import annotations

import argparse
import base64
import email
import email.policy
import hashlib
import json
import os
import re
from pathlib import Path
import signal
import socket
import socketserver
import sqlite3
import subprocess
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[1]


class SmtpState:
    def __init__(self):
        self.mode = "normal"
        self.boundary = threading.Event()
        self.release = threading.Event()
        self.messages = []
        self.lock = threading.Lock()


class SmtpHandler(socketserver.StreamRequestHandler):
    def handle(self):
        state = self.server.state
        self.request.settimeout(70)

        def reply(value):
            self.wfile.write(value.encode("ascii") + b"\r\n")
            self.wfile.flush()

        try:
            reply("220 fixture.local ESMTP")
            recipient = ""
            while line := self.rfile.readline(1_000_000):
                command = line.decode("utf-8", "replace").strip()
                verb = command.split(" ", 1)[0].upper()
                if verb in {"EHLO", "HELO"}:
                    reply("250-fixture.local")
                    reply("250 8BITMIME")
                elif verb == "RCPT":
                    recipient = command.split(":", 1)[1].strip().strip("<>")
                    reply("250 recipient accepted")
                elif verb in {"MAIL", "RSET", "NOOP"}:
                    reply("250 ok")
                elif verb == "DATA":
                    mode = state.mode
                    if mode == "before-data":
                        state.boundary.set()
                        state.release.wait(65)
                    reply("354 end with dot")
                    content = bytearray()
                    while data := self.rfile.readline(1_000_000):
                        if data == b".\r\n":
                            break
                        content.extend(data[1:] if data.startswith(b"..") else data)
                    else:
                        return
                    parsed = email.message_from_bytes(bytes(content), policy=email.policy.default)
                    with state.lock:
                        state.messages.append({
                            "recipient": recipient,
                            "message_id": str(parsed.get("Message-ID", "")),
                            "subject": str(parsed.get("Subject", "")),
                            "body_sha256": hashlib.sha256(content).hexdigest(),
                        })
                    if mode == "after-accept":
                        # Remote transport accepted the data, but its acknowledgement
                        # has not reached the worker. This is the duplicate window.
                        state.boundary.set()
                        state.release.wait(65)
                    reply("250 accepted")
                elif verb == "QUIT":
                    reply("221 bye")
                    return
                else:
                    reply("502 unsupported fixture command")
        except (BrokenPipeError, ConnectionResetError, TimeoutError, OSError):
            return


class SmtpServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--php", default="php")
    parser.add_argument("--output", type=Path, default=ROOT / "evidence/implementation/auth-mail-worker.json")
    parser.add_argument("--only-failure-replay", action="store_true",
                        help="Exercise five failures and queue:retry with explicitly accelerated availability timestamps.")
    args = parser.parse_args()
    started = time.monotonic()
    report = {"fixture": "local SMTP / disposable SQLite / real queue-worker processes", "cases": [], "scope": "Not Cloud deployment or external mail-provider qualification."}
    children = []
    smtp = None

    def phase(name):
        print(json.dumps({"phase": name, "elapsed_seconds": round(time.monotonic() - started, 2)}), flush=True)

    try:
        with tempfile.TemporaryDirectory(prefix="paperforma-mail-worker-") as temporary:
            temporary = Path(temporary)
            database = temporary / "fixture.sqlite"
            database.touch()
            with socket.socket() as reservation:
                reservation.bind(("127.0.0.1", 0))
                port = reservation.getsockname()[1]
            env = os.environ.copy()
            env.update({
                "APP_ENV": "testing", "APP_DEBUG": "false", "APP_URL": "https://portal.fixture.test",
                "APP_KEY": "base64:" + base64.b64encode(os.urandom(32)).decode(),
                "APP_CONFIG_CACHE": str(temporary / "unused-config.php"),
                "DB_CONNECTION": "sqlite", "DB_DATABASE": str(database), "DB_URL": "",
                "SESSION_DRIVER": "database", "CACHE_STORE": "array", "QUEUE_CONNECTION": "database",
                "DB_QUEUE_CONNECTION": "sqlite", "DB_QUEUE": "account-mail-fixture", "DB_QUEUE_RETRY_AFTER": "90",
                "MAIL_MAILER": "smtp", "MAIL_HOST": "127.0.0.1", "MAIL_PORT": str(port), "MAIL_SCHEME": "smtp",
                "MAIL_URL": "", "MAIL_USERNAME": "", "MAIL_PASSWORD": "", "MAIL_TIMEOUT": "15",
                "MAIL_FROM_ADDRESS": "sender@fixture.test", "MAIL_FROM_NAME": "Fixture", "LOG_CHANNEL": "stderr",
            })

            def command(arguments, timeout=80):
                result = subprocess.run([args.php, *arguments], cwd=ROOT, env=env, capture_output=True, timeout=timeout)
                if "queue:work" in arguments:
                    diagnostic = (result.stdout + result.stderr).decode("utf-8", "replace")
                    diagnostic = re.sub(r"https?://[^\s\"<>]+", "[redacted-url]", diagnostic)
                    diagnostic = re.sub(r"[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+", "[fixture-address]", diagnostic)
                    report.setdefault("worker_diagnostics", []).append(diagnostic[:16000])
                if result.returncode:
                    raise RuntimeError(f"PHP fixture command failed with exit {result.returncode}: {arguments[0]}")
                return result.stdout

            def rows(sql, values=()):
                with sqlite3.connect(database) as connection:
                    return connection.execute(sql, values).fetchall()

            def state_hash():
                return hashlib.sha256(repr(rows("select email,password,security_stamp,email_change_generation from users order by id")).encode()).hexdigest()

            def wait_for_epoch(epoch, label):
                phase(label)
                while time.time() <= epoch:
                    time.sleep(min(0.5, max(0.01, epoch - time.time() + 0.05)))

            worker = ["artisan", "queue:work", "database", "--queue=account-mail-fixture", "--sleep=1", "--timeout=60", "--tries=5", "--no-interaction"]
            command(["artisan", "migrate", "--force", "--no-interaction"], timeout=60)
            driver = temporary / "driver.php"
            driver.write_text(r'''<?php
require $argv[1].'/vendor/autoload.php';
$app = require $argv[1].'/bootstrap/app.php';
$app->make(\Illuminate\Contracts\Console\Kernel::class)->bootstrap();
if (config('database.default') !== 'sqlite' || config('database.connections.sqlite.database') !== $argv[3]) {
    throw new RuntimeException('Isolated fixture database mismatch');
}
if ($argv[2] === 'seed') {
    $user = \App\Models\User::create(['name'=>'SMTP fixture','email'=>'before@fixture.test','password'=>'Fixture-only_370!']);
    \Illuminate\Support\Facades\DB::transaction(function () use ($user) {
        $user->update(['email'=>'after@fixture.test']);
        foreach ([['before@fixture.test', false], ['after@fixture.test', true]] as [$recipient, $verify]) {
            \Illuminate\Support\Facades\Bus::dispatch((new \App\Jobs\DeliverEmailChange($user->id, $recipient, $user->email_change_generation, $verify))->onConnection('database')->beforeCommit());
        }
    });
    // Verification must survive these later session-stamp changes.
    $user->update(['password'=>'Changed-fixture_370!']);
    $user->forceFill(['two_factor_secret'=>encrypt('JBSWY3DPEHPK3PXP'), 'two_factor_confirmed_at'=>now()])->save();
} else {
    $user = \App\Models\User::firstOrFail();
    \Illuminate\Support\Facades\Bus::dispatch((new \App\Jobs\DeliverEmailChange($user->id, 'before@fixture.test', $user->email_change_generation, false))->onConnection('database')->beforeCommit());
}
echo json_encode(['queued'=>\Illuminate\Support\Facades\DB::table('jobs')->count()]);
''')
            command([str(driver), str(ROOT), "seed", str(database)])
            signature = state_hash()
            assert rows("select count(*) from jobs")[0][0] == 2
            if args.only_failure_replay:
                phase("five-real-worker-attempts-per-job-with-accelerated-availability")
                observed = []
                for _ in range(10):
                    # The real backoff delay was measured by the other mode. This
                    # bounded case checks every configured delay, then advances
                    # only disposable fixture availability to exercise exhaustion.
                    rows("update jobs set available_at = ? where reserved_at is null", (int(time.time()),))
                    selected = rows("select payload,attempts from jobs order by id limit 1")
                    assert selected, "Jobs failed before their configured retry budget"
                    payload, previous_attempts = selected[0]
                    job_uuid = json.loads(payload)["uuid"]
                    before = time.time()
                    command(worker + ["--once"])
                    assert "Connection could not be established" in report["worker_diagnostics"][-1]
                    # DatabaseQueue release deletes/reinserts the row. Match its
                    # durable payload UUID, not the changing database row ID.
                    pending = [row[:3] for row in rows("select attempts,available_at,reserved_at,payload from jobs")
                               if json.loads(row[3])["uuid"] == job_uuid]
                    if previous_attempts < 4:
                        assert len(pending) == 1 and pending[0][0] == previous_attempts + 1 and pending[0][2] is None
                        expected = [30, 120, 300, 900][previous_attempts]
                        assert expected - 2 <= pending[0][1] - before <= expected + 2
                        observed.append(expected)
                    else:
                        assert not pending
                    assert state_hash() == signature
                assert rows("select count(*) from jobs")[0][0] == 0
                failed = rows("select payload from failed_jobs")
                assert len(failed) == 2
                assert all("before@fixture.test" not in payload and "after@fixture.test" not in payload for (payload,) in failed)
                state = SmtpState()
                smtp = SmtpServer(("127.0.0.1", port), SmtpHandler)
                smtp.state = state
                threading.Thread(target=smtp.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
                command(["artisan", "queue:retry", "all", "--no-interaction"])
                assert rows("select count(*) from jobs")[0][0] == 2
                assert rows("select count(*) from failed_jobs")[0][0] == 0
                command(worker + ["--stop-when-empty", "--max-time=15"])
                assert rows("select count(*) from jobs")[0][0] == 0
                assert {message["recipient"] for message in state.messages} == {"before@fixture.test", "after@fixture.test"}
                assert len(state.messages) == 2 and state_hash() == signature
                report["status"] = "PASS"
                report["cases"].append({
                    "case": "five-attempt exhaustion, durable encrypted failure, actual queue:retry and delivery",
                    "status": "PASS", "real_worker_attempts_before_failure": 10, "jobs": 2,
                    "configured_backoffs_observed": observed, "failed_payload_recipients_encrypted": True,
                    "manual_replay_received_messages": 2, "business_state_unchanged": True,
                    "clock_scope": "Availability timestamps advanced between attempts; this case does not measure elapsed backoff waits.",
                })
                return
            phase("smtp-down-first-attempt")
            command(worker + ["--once"])
            assert "Connection could not be established" in report["worker_diagnostics"][-1], "Expected an actual SMTP connection refusal"
            pending = rows("select attempts,available_at,reserved_at from jobs where attempts > 0")
            assert len(pending) == 1 and pending[0][0] == 1 and pending[0][2] is None
            assert pending[0][1] > time.time() + 15, "Backoff was not applied"
            assert rows("select count(*) from failed_jobs")[0][0] == 0
            assert state_hash() == signature
            state = SmtpState()
            smtp = SmtpServer(("127.0.0.1", port), SmtpHandler)
            smtp.state = state
            threading.Thread(target=smtp.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
            wait_for_epoch(pending[0][1] + 0.2, "waiting-for-real-30-second-backoff")
            command(worker + ["--stop-when-empty", "--max-time=15"])
            assert rows("select count(*) from jobs")[0][0] == 0, "SMTP recovery left queued jobs; inspect worker_diagnostics"
            assert {message["recipient"] for message in state.messages} == {"before@fixture.test", "after@fixture.test"}
            assert state_hash() == signature
            report["cases"].append({"case": "SMTP failure/recovery; verification after password/MFA change", "status": "PASS", "real_backoff_seconds": 30, "received_messages": len(state.messages), "business_state_unchanged": True})

            for boundary in ["before-data", "after-accept"]:
                command([str(driver), str(ROOT), "notice", str(database)])
                state.mode = boundary
                state.boundary.clear()
                state.release.clear()
                before = len(state.messages)
                phase("worker-crash-" + boundary)
                child = subprocess.Popen([args.php, *worker, "--once"], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                children.append(child)
                if not state.boundary.wait(20):
                    child.kill()
                    child.communicate(timeout=10)
                    raise RuntimeError("Worker did not reach the requested SMTP boundary")
                child.send_signal(signal.SIGKILL)
                child.communicate(timeout=10)
                state.release.set()
                state.mode = "normal"
                reserved = rows("select reserved_at,attempts from jobs")
                assert len(reserved) == 1 and reserved[0][0] is not None and reserved[0][1] == 1
                accepted_before_restart = len(state.messages) - before
                assert accepted_before_restart == (1 if boundary == "after-accept" else 0)
                wait_for_epoch(reserved[0][0] + 91, "waiting-for-real-reservation-expiry-" + boundary)
                command(worker + ["--once"])
                assert rows("select count(*) from jobs")[0][0] == 0
                delivered = state.messages[before:]
                assert len(delivered) == (2 if boundary == "after-accept" else 1)
                assert len({message["message_id"] for message in delivered}) == 1
                assert delivered[0]["message_id"], "Security notice lacks its stable message ID"
                assert state_hash() == signature
                report["cases"].append({"case": "worker kill " + boundary, "status": "PASS", "reservation_seconds": 90, "transport_acceptances": len(delivered), "stable_message_id": True, "business_state_unchanged": True})
            assert rows("select count(*) from failed_jobs")[0][0] == 0
            report["status"] = "PASS"
            report["delivery_semantics"] = "At least once: the acceptance/acknowledgement crash produced a harmless duplicate, not a second account mutation."
    except Exception as exception:
        report["status"] = "FAIL"
        report["failure"] = str(exception)
        raise
    finally:
        for child in children:
            if child.poll() is None:
                child.kill()
                child.communicate(timeout=10)
        if smtp:
            smtp.state.release.set()
            smtp.shutdown()
            smtp.server_close()
        report["duration_seconds"] = round(time.monotonic() - started, 2)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, indent=2) + "\n")
        print(json.dumps(report), flush=True)


if __name__ == "__main__":
    main()
