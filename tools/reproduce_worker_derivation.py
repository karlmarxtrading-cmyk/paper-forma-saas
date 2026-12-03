"""Reproduce the two inherited staging worker changes without editing the core.

Only authenticated original files are extracted, and all build writes occur in a
temporary directory. This proves byte derivation, not production authorization,
browser behavior, or an offline licensing decision.
"""
from __future__ import annotations

import argparse
import datetime as dt
import difflib
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tempfile
import time
import zipfile


ROOT = Path(__file__).resolve().parents[1]
ORIGINAL_ARCHIVE_SHA256 = "7cc816f928088ce9a2baca99a7f88bfb789c1409b4b4b6a283dfd2f9a5adb6e3"
VERSION = "3.0.0-rc.15"
DERIVATIVES = {"dist/sw.js", "dist/offline-inventory.json"}


def sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def dist_hashes(directory: Path) -> dict[str, str]:
    if not directory.is_dir() or directory.is_symlink():
        raise RuntimeError("Expected a real distribution directory.")
    result = {}
    for path in sorted(directory.rglob("*")):
        if path.is_symlink():
            raise RuntimeError("Distribution must not contain symlinks: " + str(path))
        if path.is_file():
            result["dist/" + path.relative_to(directory).as_posix()] = sha256(path)
    return result


def differences(actual: dict[str, str], expected: dict[str, str]) -> list[str]:
    return sorted(name for name in actual.keys() | expected.keys() if actual.get(name) != expected.get(name))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True, type=Path, help="Authenticated original RC15 9020-member ZIP")
    parser.add_argument("--output", type=Path, default=ROOT / "evidence/implementation/worker-derivation")
    parser.add_argument("--node", default=shutil.which("node"))
    args = parser.parse_args()
    if not args.node:
        parser.error("Node is required; no dependency installation is performed.")
    archive = args.archive.resolve(strict=True)
    output = args.output.resolve()
    current_dist = ROOT / "private/dist"
    if output.is_relative_to(current_dist.resolve()) or output == archive or output.is_relative_to(ROOT / "scripts/offline"):
        raise RuntimeError("Evidence destination cannot overlap frozen/core inputs.")
    output.mkdir(parents=True, exist_ok=False)
    started = time.monotonic()
    report = {
        "result": "FAIL", "tool": "tools/reproduce_worker_derivation.py",
        "started_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "scope": "Reproduce only inherited staging worker derivation; no core edit or production/offline policy authorization",
        "version": VERSION, "expected_original_archive_sha256": ORIGINAL_ARCHIVE_SHA256,
        "command": ["python", "tools/reproduce_worker_derivation.py", "--archive", str(archive), "--output", str(output)],
        "steps": [],
    }
    original_hash = None
    before = None

    def save_json(name: str, value: object) -> None:
        (output / name).write_text(json.dumps(value, indent=2, sort_keys=True) + "\n")

    def run(label: str, command: list[str], directory: Path) -> str:
        tick = time.monotonic()
        completed = subprocess.run(command, cwd=directory, text=True, stdout=subprocess.PIPE,
                                   stderr=subprocess.STDOUT, timeout=30)
        (output / (label + ".log")).write_text(completed.stdout)
        report["steps"].append({"label": label, "command": command, "exit_code": completed.returncode,
                                "seconds": round(time.monotonic() - tick, 3), "log": label + ".log"})
        if completed.returncode:
            raise RuntimeError(label + " failed; inspect its log.")
        return completed.stdout

    try:
        original_hash = sha256(archive)
        report["original_archive_sha256"] = original_hash
        if original_hash != ORIGINAL_ARCHIVE_SHA256:
            raise RuntimeError("Original archive digest is not the authenticated frozen RC15 input.")
        frozen_path = ROOT / "evidence/CORE_FROZEN_MANIFEST.json"
        staging_path = ROOT / "evidence/STAGING_DIST.json"
        frozen = json.loads(frozen_path.read_text())
        if frozen["archive_sha256"] != ORIGINAL_ARCHIVE_SHA256:
            raise RuntimeError("Frozen manifest archive identity changed.")
        frozen_files = {item["path"]: item["sha256"] for item in frozen["files"]}
        original_dist = {name: digest for name, digest in frozen_files.items() if name.startswith("dist/")}
        staging = json.loads(staging_path.read_text())
        if len(original_dist) != 186 or len(staging) != 186:
            raise RuntimeError("Expected exactly 186 original and staged distribution entries.")
        before = dist_hashes(current_dist)
        save_json("staging-before.json", before)
        mismatch = differences(before, staging)
        if mismatch:
            raise RuntimeError("Installed staging distribution differs from STAGING_DIST: " + ", ".join(mismatch))
        if set(differences(staging, original_dist)) != DERIVATIVES:
            raise RuntimeError("Manifest must preserve 184 original files and exactly two inherited derivatives.")
        scripts = {"scripts/offline/release.mjs", "scripts/offline/worker.js"}
        selected = set(original_dist) | scripts
        node_version = run("node-version", [args.node, "--version"], ROOT).strip()
        report["node_version"] = node_version
        with tempfile.TemporaryDirectory(prefix="pf-worker-derivation-") as temporary:
            temporary_root = Path(temporary)
            with zipfile.ZipFile(archive) as bundle:
                names = [item.filename for item in bundle.infolist() if not item.is_dir()]
                dist_names = [name for name in names if name.startswith("dist/")]
                if len(dist_names) != 186 or set(dist_names) != set(original_dist):
                    raise RuntimeError("Archive distribution membership differs from the frozen manifest.")
                for name in sorted(selected):
                    if names.count(name) != 1:
                        raise RuntimeError("Missing or duplicate selected archive input: " + name)
                    member = bundle.getinfo(name)
                    path = PurePosixPath(name)
                    if path.is_absolute() or ".." in path.parts or ((member.external_attr >> 16) & 0o170000) == 0o120000:
                        raise RuntimeError("Unsafe selected archive member.")
                    raw = bundle.read(member)
                    if hashlib.sha256(raw).hexdigest() != frozen_files[name]:
                        raise RuntimeError("Selected archive member digest mismatch: " + name)
                    destination = temporary_root.joinpath(*path.parts)
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    destination.write_bytes(raw)
                package = json.loads(bundle.read("package.json"))
                if package["version"] != VERSION:
                    raise RuntimeError("Authenticated archive version differs from RC15.")
            extracted = dist_hashes(temporary_root / "dist")
            if extracted != original_dist:
                raise RuntimeError("Extracted original distribution mismatch.")
            save_json("original-dist-hashes.json", extracted)
            release_source = temporary_root / "scripts/offline/release.mjs"
            worker_source = temporary_root / "scripts/offline/worker.js"
            original_source = worker_source.read_text()
            invocation = ("import {pathToFileURL} from 'node:url'; "
                          "const {writeOfflineRelease}=await import(pathToFileURL(process.argv[1])); "
                          "const result=await writeOfflineRelease(process.argv[2],process.argv[3]); "
                          "console.log(JSON.stringify({id:result.id,version:result.version,entries:result.entries.length}));")
            build_command = [args.node, "--input-type=module", "--eval", invocation,
                             str(release_source), str(temporary_root / "dist"), VERSION]
            control = json.loads(run("original-control-build", build_command, temporary_root))
            if dist_hashes(temporary_root / "dist") != original_dist:
                raise RuntimeError("Unmodified original release function does not reproduce its original distribution.")
            report["original_control"] = {"result": "PASS", "matched_files": 186, **control}
            old_credentials = "credentials:'omit'"
            anchor = "  if (request.mode === 'navigate' && request.destination === 'document' && url.origin !== ORIGIN) return;\n"
            exception = ("  if (url.origin === ORIGIN && url.pathname === '/_access/exchange' && !url.search &&\n"
                         "      request.method === 'POST' && request.mode === 'navigate') return;\n")
            if original_source.count(old_credentials) != 1 or original_source.count(anchor) != 1:
                raise RuntimeError("Original worker does not match the two exact inherited patch anchors.")
            patched = original_source.replace(old_credentials, "credentials:'same-origin'", 1).replace(anchor, anchor + exception, 1)
            worker_source.write_text(patched)
            staged_source = ROOT / "scripts/offline/worker.js"
            if patched.encode() != staged_source.read_bytes():
                raise RuntimeError("Derived worker source differs from the inherited staged source artifact.")
            (output / "worker-source.diff").write_text("".join(difflib.unified_diff(
                original_source.splitlines(keepends=True), patched.splitlines(keepends=True),
                fromfile="a/scripts/offline/worker.js", tofile="b/scripts/offline/worker.js")))
            derived_release = json.loads(run("staging-derivation-build", build_command, temporary_root))
            derived = dist_hashes(temporary_root / "dist")
            save_json("derived-dist-hashes.json", derived)
            mismatch = differences(derived, staging)
            report["mismatched_files"] = mismatch
            if mismatch:
                raise RuntimeError("Derived files do not reproduce STAGING_DIST: " + ", ".join(mismatch))
            changes = differences(derived, original_dist)
            if set(changes) != DERIVATIVES:
                raise RuntimeError("Derivation changed files outside the two inherited derivatives.")
            sources = {"authenticated_release_mjs": sha256(release_source),
                       "authenticated_worker_source": hashlib.sha256(original_source.encode()).hexdigest(),
                       "derived_worker_source": sha256(worker_source), "staged_worker_source": sha256(staged_source),
                       "frozen_manifest": sha256(frozen_path), "staging_manifest": sha256(staging_path),
                       "reproduction_tool": sha256(Path(__file__))}
            save_json("source-hashes.json", sources)
            report["derivation"] = {"result": "PASS", "matched_staged_files": len(derived), "unchanged_original_files": 184,
                                     "changed_from_original": changes, "source_artifact_matches": True, **derived_release}
            report["result"] = "PASS"
    except Exception as error:
        report["error"] = str(error)
    finally:
        if before is not None:
            after = dist_hashes(current_dist)
            save_json("staging-after.json", after)
            report["staging_core_unchanged"] = after == before
            if after != before:
                report["result"] = "FAIL_INPUT_CHANGED"
        if original_hash is not None:
            report["original_archive_unchanged"] = sha256(archive) == original_hash
            if not report["original_archive_unchanged"]:
                report["result"] = "FAIL_INPUT_CHANGED"
        report["temporary_build_removed"] = True
        report["seconds"] = round(time.monotonic() - started, 3)
        report["finished_utc"] = dt.datetime.now(dt.timezone.utc).isoformat()
        save_json("report.json", report)
    print(json.dumps({"result": report["result"], "report": str(output / "report.json"), "seconds": report["seconds"]}))
    return 0 if report["result"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
