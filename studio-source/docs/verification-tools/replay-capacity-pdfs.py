"""Reopen the 45 retained public PDFs against freshly regenerated source fixtures.

Run from any directory with the qualification Python. Use --output to place the
replay outside a read-only extracted release. No browser or network is needed.
"""
import argparse
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / "evidence/rc15"
SIZES = {"formal": [6, 30, 118], "extended": [6, 30, 59, 118, 295, 590]}
sys.dont_write_bytecode = True


def read(path):
    return json.loads(path.read_bytes())


def inspect_group(oracle, group, start, sources, errors):
    sizes = SIZES[group]
    filename = "capacity.json" if group == "formal" else "capacity-extended.json"
    raw = read(EVIDENCE / "performance" / filename)
    before = raw["before"]
    identity = start["identity"]
    if (raw["runId"] != start["runId"] or raw["after"] != before
            or any(before["candidate"][k] != identity[k] for k in ("candidateSha256", "distTreeSha256"))
            or before["qa"]["candidateSha256"] != identity["candidateSha256"]
            or before["protocol"] != identity["settingsSha256"]
            or raw["mode"] != ("G10" if group == "formal" else group)):
        raise ValueError(f"{group}: inconsistent run bindings")
    if [row["sections"] for row in raw["rows"]] != sizes:
        raise ValueError(f"{group}: wrong fixture roster")

    reports = []
    for case in raw["rows"]:
        sections = case["sections"]
        source = sources[sections]
        source_sha = sha256(source).hexdigest()
        if [r["rep"] for r in case["runs"]] != [1, 2, 3, 4, 5]:
            raise ValueError(f"{group}/{sections}: wrong repetition roster")
        for run in case["runs"]:
            rep = run["rep"]
            relative = f"examples/rc15/capacity/{group}/stress-{sections}-rep{rep}.pdf"
            report = {"sections": sections, "rep": rep, "path": relative, "sourceSha256": source_sha,
                      "matchesRecorded": False, "physical": None, "pdfBytes": None, "pdfSha256": None}
            try:
                if run["sections"] != sections or run.get("retainedPdf") != relative:
                    raise ValueError("missing or incorrect retained PDF binding")
                data = (ROOT / relative).read_bytes()
                report["pdfBytes"] = len(data)
                report["pdfSha256"] = sha256(data).hexdigest()
                reopened = oracle.inspect(data, source, run)
                report["physical"] = reopened
                report["matchesRecorded"] = reopened == run.get("physical")
                if (not reopened["pass"] or not report["matchesRecorded"]
                        or source_sha != run["sourceSha256"] or len(source) != run["sourceBytes"]
                        or report["pdfSha256"] != run["pdfSha256"] or len(data) != run["pdfBytes"]):
                    raise ValueError("PDF bytes, source, or physical reading disagrees with recorded observation")
            except Exception as exc:
                report["error"] = f"{type(exc).__name__}: {exc}"
                errors.append(f"{group}/{sections}/{rep}: {report['error']}")
            reports.append(report)
    return reports


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=EVIDENCE / "performance/capacity-replay.json")
    args = parser.parse_args()
    start = read(EVIDENCE / "acceptance/start.json")
    spec = importlib.util.spec_from_file_location("capacity_physical", ROOT / "tests/e2e/capacity-physical.py")
    oracle = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(oracle)
    errors = []
    out = {"schema": 1, "runId": start["runId"], "readerVersion": oracle.fitz.VersionBind,
           **{k: start["identity"][k] for k in ("candidateSha256", "distTreeSha256")}}
    with TemporaryDirectory(prefix="paperforma-public-replay-") as directory:
        sources = {}
        for n in SIZES["extended"]:
            md = Path(directory) / f"{n}.md"
            subprocess.run(["node", str(ROOT / "scripts/generate-stress.mjs"), "--sections", str(n),
                            "--output", str(md)], check=True, stdout=subprocess.DEVNULL)
            sources[n] = md.read_bytes()
        for group in SIZES:
            try:
                out[group] = inspect_group(oracle, group, start, sources, errors)
            except (ValueError, KeyError, TypeError, OSError) as exc:
                out[group] = []
                errors.append(f"{group}: {type(exc).__name__}: {exc}")
    out["errors"] = errors
    out["pass"] = not errors and len(out["formal"]) == 15 and len(out["extended"]) == 30
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    print(f"Physical replay: {len(out['formal'])} formal, {len(out['extended'])} extended, {len(errors)} differences")
    return 0 if out["pass"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
