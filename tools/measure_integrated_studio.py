"""Paired browser measurements of original static RC15 and authenticated Laravel.

The caller supplies one real, already-authenticated synchronous Playwright
BrowserContext and two local HTTPS fixture origins. No login, cookie injection,
application source edit, QA hook, or service-worker bypass occurs here.
"""
from __future__ import annotations

import datetime as dt
import hashlib
from html.parser import HTMLParser
import json
import math
from pathlib import Path
import random
import re
import statistics
import time
import unicodedata
from urllib.parse import urlsplit

from playwright.sync_api import expect


FIXTURE_SHA256 = "35c43cc36cea14198c216259900433620e5c2dd29bee8b3617edafdb1e5a52e3"
END_MARKER = "PENUTUP-AKHIR-DOKUMEN"
METRICS = ("editor_ready_ms", "preview_ready_ms", "warm_preview_ms", "html_export_ms")
ORDER_SEED = 20261202


def _normalize(value):
    return re.sub(r"[\s\u00ad\u200b]", "", unicodedata.normalize("NFC", value))


def _statistics(values):
    ordered = sorted(values)
    return {"n": len(ordered), "p50_ms": round(statistics.median(ordered), 3),
            "p95_ms": round(ordered[math.ceil(len(ordered) * .95) - 1], 3),
            "min_ms": round(ordered[0], 3), "max_ms": round(ordered[-1], 3)} if ordered else {"n": 0}


class _ExportInventory(HTMLParser):
    """Inspect downloaded HTML bytes without executing their scripts."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.in_article = False
        self.in_cell = False
        self.text = []
        self.rows = []
        self.row = []
        self.cell = []
        self.math = 0
        self.katex = 0
        self.images = []
        self.scripts = 0

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "script":
            self.scripts += 1
        if tag == "article":
            self.in_article = True
        if not self.in_article:
            return
        classes = (attrs.get("class") or "").split()
        self.math += int("pf-math" in classes and "data-tex" in attrs)
        self.katex += int("katex" in classes)
        if tag == "img":
            self.images.append({"embedded": (attrs.get("src") or "").startswith("data:")})
        if tag == "tr":
            self.row = []
        if tag in ("td", "th"):
            self.in_cell, self.cell = True, []

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self.in_cell:
            self.row.append("".join(self.cell))
            self.in_cell = False
        if tag == "tr" and self.in_article:
            self.rows.append(self.row)
        if tag == "article":
            self.in_article = False

    def handle_data(self, data):
        if self.in_article:
            self.text.append(data)
            if self.in_cell:
                self.cell.append(data)

    def inventory(self):
        return {"text": "".join(self.text), "rows": self.rows, "math": self.math,
                "katex": self.katex, "images": self.images, "scripts": self.scripts}


_LIVE_INVENTORY = """async () => {
  await document.fonts.ready;
  const article = document.querySelector('article');
  if (!article) throw new Error('No rendered article');
  const images = [...article.querySelectorAll('img')];
  await Promise.all(images.map(async image => { if (image.decode) await image.decode(); }));
  return {text: article.textContent,
    rows: [...article.querySelectorAll('tr')].map(row => [...row.cells].map(cell => cell.textContent)),
    math: article.querySelectorAll('.pf-math[data-tex]').length,
    katex: article.querySelectorAll('.katex').length,
    images: images.map(image => ({embedded: image.src.startsWith('data:'), complete: image.complete,
      width: image.naturalWidth, height: image.naturalHeight})),
    loaded_fonts: [...document.fonts].filter(font => font.status === 'loaded').length,
    scripts: document.scripts.length};
}"""


def measure_integrated(context, baseline_url, studio_url, output_dir, fixture_text, pairs=30):
    """Return a truthful summary and retain every attempted paired observation.

    Timing scope: navigation plus real workspace activation; input through actual
    math/font/image preview readiness; publish click through complete HTML file.
    Authentication/launch, printing, production edge capacity, and Mermaid are
    separate checks. A failed pair stops the series and remains in the report.
    """
    if not isinstance(pairs, int) or not 1 <= pairs <= 100:
        raise ValueError("pairs must be an integer from 1 to 100")
    fixture_bytes = fixture_text.encode()
    fixture_hash = hashlib.sha256(fixture_bytes).hexdigest()
    if fixture_hash != FIXTURE_SHA256:
        raise ValueError("This source-derived oracle requires the authenticated mixed-known-glyphs fixture.")
    origins = {"baseline": baseline_url.rstrip("/"), "candidate": studio_url.rstrip("/")}
    for origin in origins.values():
        parsed = urlsplit(origin)
        if parsed.scheme != "https" or not parsed.hostname or not (
            parsed.hostname.endswith(".localhost") or parsed.hostname in ("localhost", "127.0.0.1", "::1")
        ) or parsed.query or parsed.fragment or parsed.path not in ("", "/"):
            raise ValueError("Only local HTTPS fixture origins are accepted.")
    if origins["baseline"] == origins["candidate"]:
        raise ValueError("Baseline and authenticated candidate need distinct origins.")
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=False)
    long_rows = [[cell.strip() for cell in line.strip("|").split("|")]
                 for line in fixture_text.splitlines() if re.match(r"\| R\d{3} \|", line)]
    wide_cells = re.findall(r"\bv\d+\.\d+\b", fixture_text)
    code = re.search(r"^```python\n(.*?)\n```$", fixture_text, re.M | re.S).group(1).splitlines()
    unicode_line = next(line for line in fixture_text.splitlines() if line.startswith("Bahasa Indonesia,"))
    assert len(long_rows) == 70 and len(wide_cells) == 60 and len(code) == 112

    def content_check(inventory, *, live):
        text = _normalize(inventory["text"])
        actual_rows = {_normalize("".join(row)) for row in inventory["rows"]}
        missing_rows = [row[0] for row in long_rows if _normalize("".join(row)) not in actual_rows]
        missing_cells = [cell for cell in wide_cells if _normalize(cell) not in text]
        missing_code = [index + 1 for index, line in enumerate(code) if _normalize(line) not in text]
        checks = {
            "terminal_marker": END_MARKER in inventory["text"],
            "long_table_rows": len(long_rows), "missing_long_rows": missing_rows,
            "wide_table_cells": len(wide_cells), "missing_wide_cells": missing_cells,
            "code_lines": len(code), "missing_code_lines": missing_code,
            "unicode_paragraph_exact": _normalize(unicode_line) in text,
            "math_nodes": inventory["math"], "katex_nodes": inventory["katex"],
            "images": inventory["images"],
        }
        passed = (checks["terminal_marker"] and not missing_rows and not missing_cells and not missing_code
                  and checks["unicode_paragraph_exact"] and inventory["math"] == 3 and inventory["katex"] == 3
                  and len(inventory["images"]) == 2 and all(image["embedded"] for image in inventory["images"]))
        if live:
            checks["loaded_fonts"] = inventory["loaded_fonts"]
            passed = passed and inventory["loaded_fonts"] > 0 and all(
                image["complete"] and image["width"] > 0 and image["height"] > 0 for image in inventory["images"])
        else:
            checks["scripts"] = inventory["scripts"]
            passed = passed and inventory["scripts"] == 0
        checks["pass"] = passed
        return checks

    # Declare one reproducible, balanced shuffled order before observing timings.
    # The earlier alternating 30-pair series remains a separate retained series.
    first_variants = ["baseline"] * ((pairs + 1) // 2) + ["candidate"] * (pairs // 2)
    random.Random(ORDER_SEED).shuffle(first_variants)
    order_schedule = [[first, "candidate" if first == "baseline" else "baseline"]
                      for first in first_variants]
    report = {
        "result": "RUNNING", "requested_pairs": pairs, "observations": [],
        "started_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "browser": context.browser.version if context.browser is not None else "recorded by calling harness",
        "fixture_sha256": fixture_hash, "fixture_bytes": len(fixture_bytes),
        "scope": "Same Chromium context, local TLS fixture: original static core versus real cookie/DB-gated Laravel core; no login repetition, production edge, PDF, Mermaid or OS-native claim",
        "method": {"order": "balanced first-variant list shuffled once with a fixed predeclared seed",
                   "order_seed": ORDER_SEED, "order_schedule": order_schedule,
                   "new_page_per_variant": True, "http_cache": "disabled through CDP for startup/first preview; normal policy restored for warm edits and export",
                   "service_worker": "require no controller; no bypass", "browser_process_and_connections": "reused; not reset between pairs",
                   "editor_ready": "navigation start through visible editable blank workspace and source revision indicator",
                   "preview_ready": "input fill through end marker, math, loaded fonts and decoded images",
                   "warm_preview": "normal HTTP cache enabled, one unmeasured edit, then a second edit through actual preview readiness; reused JS/modules, no SW, not pure CPU",
                   "warm_cache_policy": "normal observed response headers: baseline static policy versus authenticated candidate private no-store; no cache header is changed",
                   "html_export": "after warm edits, publish click through complete downloaded file under normal cache policy; any explicit review acknowledgement is recorded",
                   "statistics": "median and nearest-rank p95 of successful observations; full-series status requires all requested pairs"},
    }
    started = time.perf_counter()

    def persist():
        (output / "summary.json").write_text(json.dumps(report, indent=2) + "\n")

    persist()
    for pair, order in enumerate(order_schedule, 1):
        failed_pair = False
        for position, variant in enumerate(order, 1):
            row = {"pair": pair, "variant": variant, "order_position": position,
                   "started_utc": dt.datetime.now(dt.timezone.utc).isoformat(), "status": "FAIL",
                   "console_errors": [], "page_errors": [], "document_sent_in_http": False}
            page = context.new_page()
            download = None
            cdp = context.new_cdp_session(page)
            warm_window = [False]
            warm_network = {}
            page.set_default_timeout(60000)
            page.on("pageerror", lambda error: row["page_errors"].append(str(error)))
            page.on("console", lambda message: row["console_errors"].append(message.text) if message.type == "error" else None)

            def observe_request(request):
                if request.url.startswith(("https://", "http://")):
                    markers = [END_MARKER, row.get("prime_marker"), row.get("warm_marker")]
                    if any(marker and (marker in request.url or marker in (request.post_data or "")) for marker in markers):
                        row["document_sent_in_http"] = True

            page.on("request", observe_request)

            def warm_request(event):
                request = event.get("request", {})
                parsed = urlsplit(request.get("url", ""))
                if warm_window[0] and parsed.scheme in ("http", "https"):
                    warm_network[event["requestId"]] = {
                        "url": parsed._replace(query="", fragment="").geturl(),
                        "method": request["method"], "from_cache": False, "response_received": False,
                    }

            def warm_response(event):
                item = warm_network.get(event["requestId"])
                if item is not None:
                    response = event["response"]
                    item.update({"status": response["status"], "response_received": True,
                                 "from_cache": item["from_cache"] or response.get("fromDiskCache", False)
                                 or response.get("fromPrefetchCache", False),
                                 "from_service_worker": response.get("fromServiceWorker", False),
                                 "cache_control": next((value for key, value in response.get("headers", {}).items()
                                                        if key.lower() == "cache-control"), None)})

            def warm_cached(event):
                if event["requestId"] in warm_network:
                    warm_network[event["requestId"]]["from_cache"] = True

            def warm_finished(event):
                if event["requestId"] in warm_network:
                    warm_network[event["requestId"]]["encoded_data_bytes"] = event["encodedDataLength"]

            def warm_failed(event):
                if event["requestId"] in warm_network:
                    warm_network[event["requestId"]]["failure"] = event["errorText"]

            cdp.on("Network.requestWillBeSent", warm_request)
            cdp.on("Network.responseReceived", warm_response)
            cdp.on("Network.requestServedFromCache", warm_cached)
            cdp.on("Network.loadingFinished", warm_finished)
            cdp.on("Network.loadingFailed", warm_failed)
            try:
                cdp.send("Network.enable")
                cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})
                tick = time.perf_counter()
                response = page.goto(origins[variant] + "/", wait_until="load")
                if response is None or response.status != 200 or urlsplit(page.url).netloc != urlsplit(origins[variant]).netloc:
                    raise AssertionError("Expected direct 200 from the intended origin.")
                row["navigation_status"] = response.status
                page.locator('[data-action="open-workspace"]').first.click()
                editor = page.locator("#editor")
                expect(editor).to_be_editable()
                expect(page.locator("#src-hash")).to_contain_text(re.compile(r"rev\s+\d+"))
                row["editor_ready_ms"] = round((time.perf_counter() - tick) * 1000, 3)
                if editor.input_value() != "":
                    raise AssertionError("Fresh page unexpectedly restored a document; benchmark would not be comparable.")
                sw = page.evaluate("() => Boolean(navigator.serviceWorker?.controller)")
                row["service_worker_controlled"] = sw
                if sw:
                    raise AssertionError("Measurements must run before worker installation, without a worker bypass.")
                tick = time.perf_counter()
                editor.fill(fixture_text)
                expect(page.locator("#src-hash")).to_contain_text(fixture_hash[:10])
                article = page.frame_locator("#live-frame").locator("article")
                expect(article).to_contain_text(END_MARKER, timeout=90000)
                expect(article.locator(".katex")).to_have_count(3, timeout=90000)
                frame = page.locator("#live-frame").element_handle().content_frame()
                inventory = frame.evaluate(_LIVE_INVENTORY)
                row["preview_ready_ms"] = round((time.perf_counter() - tick) * 1000, 3)
                row["preview"] = content_check(inventory, live=True)
                if not row["preview"]["pass"]:
                    raise AssertionError("Rendered preview differs from the source-derived oracle.")
                if editor.input_value() != fixture_text:
                    raise AssertionError("Editor source changed during rendering.")
                # Measure real same-document edits with the site's normal HTTP
                # caching policy. The candidate's private no-store headers remain
                # effective; browser/JS reuse is intentionally part of this path.
                cdp.send("Network.setCacheDisabled", {"cacheDisabled": False})
                row["warm_cache_disabled"] = False
                prime_marker = f"PF-WARM-{pair:02d}-PRIME"
                warm_marker = f"PF-WARM-{pair:02d}-MEASURED"
                prime_source = fixture_text + "\n\n" + prime_marker + "\n"
                final_source = fixture_text + "\n\n" + warm_marker + "\n"
                row["prime_marker"] = prime_marker
                row["warm_marker"] = warm_marker
                row["warm_source_sha256"] = hashlib.sha256(final_source.encode()).hexdigest()
                editor.fill(prime_source)
                expect(page.locator("#src-hash")).to_contain_text(hashlib.sha256(prime_source.encode()).hexdigest()[:10])
                expect(article).to_contain_text(prime_marker, timeout=90000)
                expect(article.locator(".katex")).to_have_count(3, timeout=90000)
                frame = page.locator("#live-frame").element_handle().content_frame()
                prime_check = content_check(frame.evaluate(_LIVE_INVENTORY), live=True)
                if not prime_check["pass"]:
                    raise AssertionError("Unmeasured warm-up edit failed the rich-content oracle.")
                warm_window[0] = True
                tick = time.perf_counter()
                editor.fill(final_source)
                expect(page.locator("#src-hash")).to_contain_text(row["warm_source_sha256"][:10])
                expect(article).to_contain_text(warm_marker, timeout=90000)
                expect(article.locator(".katex")).to_have_count(3, timeout=90000)
                frame = page.locator("#live-frame").element_handle().content_frame()
                warm_inventory = frame.evaluate(_LIVE_INVENTORY)
                row["warm_preview_ms"] = round((time.perf_counter() - tick) * 1000, 3)
                warm_window[0] = False
                row["warm_preview"] = content_check(warm_inventory, live=True)
                row["warm_preview"]["measured_marker_present"] = warm_marker in warm_inventory["text"]
                if not row["warm_preview"]["pass"] or not row["warm_preview"]["measured_marker_present"]:
                    raise AssertionError("Measured warm edit failed the source/content oracle.")
                if editor.input_value() != final_source:
                    raise AssertionError("Warm editor source changed during rendering.")
                page.locator('[data-action="publish"]').click()
                page.locator('input[name="pub-kind"][value="html-standalone"]').check()
                acknowledgement = page.locator("#pub-ack")
                if acknowledgement.is_visible():
                    acknowledgement.check()
                expect(page.locator("#pub-go")).to_be_enabled()
                with page.expect_download(timeout=120000) as event:
                    tick = time.perf_counter()
                    page.locator("#pub-go").click()
                    result = page.locator("#publish-result")
                    expect(result).to_be_visible(timeout=120000)
                    review = page.locator("#pub-review-ack")
                    row["review_required"] = review.is_visible()
                    if row["review_required"]:
                        row["review_notes"] = result.inner_text()
                        review.check()
                        result.locator(".btn-primary").first.click()
                download = event.value
                downloaded_path = Path(download.path())
                row["html_export_ms"] = round((time.perf_counter() - tick) * 1000, 3)
                raw = downloaded_path.read_bytes()
                row["html_bytes"] = len(raw)
                row["html_sha256"] = hashlib.sha256(raw).hexdigest()
                expect(page.locator("#publish-result")).to_have_class(re.compile(r"banner-ok"))
                row["receipt_matches_download"] = row["html_sha256"] in page.locator("#publish-result").inner_text()
                parser = _ExportInventory()
                html = raw.decode("utf-8")
                parser.feed(html)
                row["export"] = content_check(parser.inventory(), live=False)
                row["export"]["measured_marker_present"] = warm_marker in parser.inventory()["text"]
                row["export"]["embedded_font_faces"] = len(re.findall(r"@font-face", html))
                if not row["receipt_matches_download"] or not row["export"]["pass"] \
                    or not row["export"]["measured_marker_present"] or row["export"]["embedded_font_faces"] == 0:
                    raise AssertionError("Downloaded standalone content/font/receipt checks failed.")
                if pair == 1:
                    artifact = output / ("representative-" + variant + ".html")
                    artifact.write_bytes(raw)
                    row["retained_html"] = artifact.name
                if row["console_errors"] or row["page_errors"] or row["document_sent_in_http"]:
                    raise AssertionError("Browser error or document-content HTTP leak observed.")
                row["status"] = "PASS"
            except Exception as error:
                row["error"] = type(error).__name__ + ": " + str(error)
                failed_pair = True
                try:
                    page.screenshot(path=str(output / (f"failure-{pair:02d}-{variant}.png")))
                except Exception:
                    pass
            finally:
                warm_window[0] = False
                warm_requests = list(warm_network.values())
                row["warm_network"] = {
                    "request_events": len(warm_requests),
                    "cached_responses": sum(item["from_cache"] for item in warm_requests),
                    "network_responses": sum(item["response_received"] and not item["from_cache"] for item in warm_requests),
                    "incomplete_responses": sum(not item["response_received"] for item in warm_requests),
                    "requests": warm_requests,
                    "scope": "CDP page-target HTTP(S) requests during the measured warm edit; cache flags distinguish request events from network responses; no bodies/cookies/headers retained except Cache-Control",
                }
                cleanup = ([download.delete] if download is not None else []) + [cdp.detach, page.close]
                for action in cleanup:
                    try:
                        action()
                    except Exception as error:
                        row.setdefault("cleanup_errors", []).append(type(error).__name__ + ": " + str(error))
                        row["status"] = "FAIL"
                        failed_pair = True
                row["finished_utc"] = dt.datetime.now(dt.timezone.utc).isoformat()
                report["observations"].append(row)
                with (output / "observations.jsonl").open("a") as stream:
                    stream.write(json.dumps(row) + "\n")
                persist()
                print(json.dumps({"integrated_pair": pair, "variant": variant, "status": row["status"],
                                  **{metric: row[metric] for metric in METRICS if metric in row}}), flush=True)
        if failed_pair:
            break

    completed = {}
    for row in report["observations"]:
        completed.setdefault(row["pair"], {})[row["variant"]] = row
    paired = [rows for rows in completed.values()
              if len(rows) == 2 and all(row["status"] == "PASS" for row in rows.values())]
    report["completed_pairs"] = len(paired)
    report["observed_runs"] = len(report["observations"])
    report["export_byte_identical_pairs"] = sum(
        rows["baseline"]["html_sha256"] == rows["candidate"]["html_sha256"] for rows in paired)
    report["metrics"] = {}
    for metric in METRICS:
        values = {variant: [rows[variant][metric] for rows in paired] for variant in origins}
        stats = {variant: _statistics(series) for variant, series in values.items()}
        stats["paired_candidate_minus_baseline_ms"] = _statistics([
            rows["candidate"][metric] - rows["baseline"][metric] for rows in paired])
        if paired:
            stats["p95_change_percent"] = round((stats["candidate"]["p95_ms"] / stats["baseline"]["p95_ms"] - 1) * 100, 3)
        report["metrics"][metric] = stats
    report["review_acknowledgements"] = sum(bool(row.get("review_required")) for row in report["observations"])
    report["result"] = "PASS" if len(paired) == pairs else "FAIL_INCOMPLETE_SERIES"
    if report["result"] == "PASS" and report["review_acknowledgements"]:
        report["result"] = "COMPLETE_WITH_REVIEW_NOTES"
    report["full_integrated_production_qualification"] = False
    report["performance_acceptance_threshold_applied"] = False
    report["finished_utc"] = dt.datetime.now(dt.timezone.utc).isoformat()
    report["seconds"] = round(time.perf_counter() - started, 3)
    persist()
    return report
