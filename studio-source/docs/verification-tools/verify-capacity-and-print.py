"""Recount PF-LOCAL-1.0 capacity and print evidence for the active release.

Run from the root of an extracted candidate after G09/G10, extended capacity,
all U cases, local print lifecycle and target-device receipts have completed.
"""
import hashlib
import json
import math
from pathlib import Path
import platform

ROOT = Path(__file__).resolve().parents[2]
RELEASE = "rc15"
E = ROOT / "evidence" / RELEASE
X = ROOT / "examples" / RELEASE
A = E / "acceptance"


def read(path):
    return json.loads(path.read_bytes())


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def ref(path):
    return {"path": path.relative_to(ROOT).as_posix(), "sha256": sha(path)}


def limit(value, maximum):
    return isinstance(value, (int, float)) and math.isfinite(value) and 0 <= value <= maximum


def recount(run, policy):
    gaps = run.get("maxEventLoopGapMs", {})
    events = run.get("progressEvents", [])
    stamps = [0] + [event["ms"] for event in events] + [run.get("layoutWallMs", -1)]
    progress_ok = bool(events) and all(event.get("text", "").strip() and limit(event["ms"], stamps[-1] + 2) for event in events)
    progress_ok = progress_ok and all(a["ms"] <= b["ms"] for a,b in zip(events, events[1:]))
    physical = run.get("physical") or {}
    heap = [item.get("bytes") for item in run.get("heapSamples", [])]
    retained = [run.get("heapAfterGcBytes"), run.get("closedProjectHeapAfterGcBytes")]
    memory = len(heap) >= 2 and all(isinstance(v, int) and v > 0 for v in heap + retained)
    checks = {
        "completion": not run.get("error") and run.get("layoutStatus") == "done" and run.get("verification") == "pass"
                      and run.get("blocking") == [] and run.get("errors") == [],
        "pdf": physical.get("pass") is True and run.get("pdfSha256") == physical.get("pdfSha256")
               and physical.get("pages", 0) > 0 and physical.get("pages") == run.get("pages")
               and physical.get("bytes") == run.get("pdfBytes"),
        "preview": limit(run.get("previewMs"), policy["previewMs"]),
        "reedit": limit(run.get("reeditPreviewMs"), policy["reeditPreviewMs"]),
        "printReady": limit(run.get("printReadyMs"), policy["printReadyMs"]),
        "firstProgress": bool(events) and limit(events[0]["ms"], policy["firstProgressMs"]),
        "progressGap": progress_ok and all(max(0,t - s) <= policy["maxProgressGapMs"] for s, t in zip(stamps, stamps[1:])),
        "responsiveness": all(limit(gaps.get(phase), policy["maxEventLoopGapMs"]) for phase in ("preview","layout","reedit")),
        "cancel": limit(run.get("cancelToIdleMs"), policy["cancelToIdleMs"])
                  and any(s in run.get("cancelOutcome", "").lower() for s in ("dibatalkan","cancelled","canceled"))
                  and "printSessionAfterCancel" in run and run["printSessionAfterCancel"] is None
                  and run.get("cancelPreservedSource") is True,
        "heap": memory and run.get("maximumSampledTargetHeapBytes") == max(heap + retained),
    }
    return {"rep": run["rep"], "pages": run.get("pages"), "pdf": checks["pdf"],
            "checks": checks, "pass": all(checks.values())}


def capacity(path, sizes, policy, start):
    doc = read(path)
    state = start["identity"]
    assert doc["runId"] == start["runId"] and doc["before"] == doc["after"] and doc["protocol"] == policy
    assert doc["before"]["candidate"]["candidateSha256"] == state["candidateSha256"]
    assert doc["before"]["candidate"]["distTreeSha256"] == state["distTreeSha256"]
    assert doc["before"]["qa"]["candidateSha256"] == state["candidateSha256"]
    assert doc["before"]["protocol"] == state["settingsSha256"]
    assert [row["sections"] for row in doc["rows"]] == sizes
    groups = []
    for row in doc["rows"]:
        runs = row["runs"]
        assert [run["rep"] for run in runs] == list(range(1, policy["reps"] + 1))
        checked = [recount(run, policy) for run in runs]
        retained = [run.get("closedProjectHeapAfterGcBytes") for run in runs]
        drift = retained[-1] - retained[0] if all(isinstance(n, int) for n in retained) else None
        drift_ok = drift is not None and drift == row["closedProjectHeapDriftBytes"] and drift <= policy["afterCloseRetainedDriftBytes"]
        saved = []
        for run in runs:
            if run.get("retainedPdf"):
                pdf = ROOT / run["retainedPdf"]
                assert sha(pdf) == run["pdfSha256"]
                saved.append(ref(pdf))
        groups.append({"sections": row["sections"], "pagesObserved": sorted({r["pages"] for r in checked if r["pages"]}),
                       "scheduled": len(checked), "physicalPdfs": sum(r["pdf"] for r in checked),
                       "allThresholdsAndPhysical": sum(r["pass"] for r in checked),
                       "closedProjectHeapDriftBytes": drift, "heapDriftPass": drift_ok,
                       "retainedExamples": saved, "repetitions": checked,
                       "pass": drift_ok and all(r["pass"] for r in checked)})
    controls = doc["physicalOracle"]["negativeControls"]
    assert set(controls) == {"alteredSection", "alteredSignedCell", "alteredInternalWord", "incorrectPageCount"}
    actual = all(group["pass"] for group in groups) and all(controls.values())
    assert (doc["status"] == "PASS") == actual, "Benchmark decision disagrees with independently recounted rows"
    return {"source":ref(path), "groups":groups, "negativeControls":controls, "pass":actual}


def gate(name, start):
    path = A / "receipts" / (name + ".json")
    receipt = read(path)
    assert receipt["runId"] == start["runId"] and receipt["identity"] == start["identity"]
    return {"id":name, "status":receipt["status"], "source":ref(path)}


def main():
    start = read(A / "start.json")
    policy = read(ROOT / "tests/bench/performance-protocol.json")["capacity"]
    common = {"runId": start["runId"], "candidateSha256": start["identity"]["candidateSha256"],
              "distTreeSha256": start["identity"]["distTreeSha256"], "profile":"PF-LOCAL-1.0"}
    out = E / "local-print-capacity"
    out.mkdir(parents=True, exist_ok=True)
    admission = [gate(id, start) for id in ["G09", "G10", "U02"]]
    formal = capacity(E/"performance/capacity.json", policy["sections"], policy, start)
    extended = capacity(E/"performance/capacity-extended.json", [6,30,59,118,295,590], policy, start)
    cap = {**common, "id":"LOC-07", "status":"PASS" if formal["pass"] and extended["pass"] and all(x["status"]=="PASS" for x in admission) else "FAIL",
           "policy":ref(ROOT/"tests/bench/performance-protocol.json"), "gates":admission, "formal":formal, "extended":extended}
    (out/"LOC-07.json").write_text(json.dumps(cap, indent=2)+"\n")
    targets = [gate(id, start) for id in ["G12", "G13", "G14"]]
    books = []
    for path in sorted((E/"book").glob("*.json")):
        row = read(path)
        assert all(row[k] == common[k] for k in ("runId","candidateSha256","distTreeSha256"))
        p = row["physical"]
        item = {"case":row["case"],"source":ref(path),"status":row["status"],
                "htmlSha256":row["htmlSha256"],"bookHtmlSha256":row["bookHtmlSha256"],
                "pdfSha256":row["pdfSha256"],"bytes":row["pdfBytes"],"pages":p["pages"],
                "textBlocks":p["confirmedTextBlocks"],"sourceTextBlocks":p["sourceTextBlocks"],
                "fontPayloads":p["bookAssets"]["fontPayloads"],"differences":p["differences"]}
        assert row["bookHtmlSha256"] == row["receiptSha256"] == row["printResponseSha256"]
        assert row["pdfSha256"] == row["savedPdfSha256"] == p["pdfSha256"]
        if row["case"] != "original-default":
            folder = X / "book" / row["case"]
            for filename, field in [("buku.html","bookHtmlSha256"),("dokumen.html","htmlSha256"),("dokumen.pdf","pdfSha256")]:
                assert sha(folder/filename) == item[field]
        books.append(item)
    assert len(books) == 6
    path = E/"lifecycle/print-boundary.json"
    boundary = read(path)
    assert boundary["runId"] == start["runId"] and boundary["identity"] == start["identity"]
    ordinary = read(E/"lifecycle/ordinary-large-print.json")
    assert ordinary["build"]["candidateSha256"] == common["candidateSha256"] and ordinary["build"]["distTreeSha256"] == common["distTreeSha256"]
    local_pass = all(b["status"] == "PASS" and not b["differences"] for b in books) and boundary["status"] == "PASS" and ordinary["pass"]
    target_statuses = {x["status"] for x in targets}
    status = "FAIL" if not local_pass or "FAIL" in target_statuses else "PASS" if target_statuses == {"PASS"} else "BLOCKED"
    printing = {**common,"id":"LOC-08","status":status,"targetGates":targets,
                "linuxHarness":platform.platform(),"physicalBookPdfs":books,
                "nativeLifecycle":ref(path),"ordinaryPrint":ref(E/"lifecycle/ordinary-large-print.json"),
                "hostObservedScope":"Local headless Chromium PDF bytes physically reopened by an independent oracle. The app's print lifecycle observes a request and closure or unknown status. Native destination, Save/Cancel and target assistive technology are covered separately by target-device receipts."}
    (out/"LOC-08.json").write_text(json.dumps(printing, indent=2)+"\n")
    print("LOC-07",cap["status"],"LOC-08",printing["status"])


if __name__=="__main__":
    main()
