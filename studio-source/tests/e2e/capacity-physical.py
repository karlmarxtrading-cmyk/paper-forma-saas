"""Reopen every Chromium PDF captured by the capacity suite after timing ends.

The oracle reads the original generated Markdown and retained PDF bytes. For a
synthetic stress document, the ordered section, paragraph and table identifiers
can be checked exactly, even when a paragraph or a table spans pages.
"""
import hashlib
import json
from pathlib import Path
import re
import sys

import fitz


IDENTIFIER = re.compile(r"START_SECTION_\d{4}|END_SECTION_\d{4}|Paragraf\s+\d{4}\.\d+:|S\d{4}R\d{2}")
SOURCE_CELL = re.compile(r"\| (S\d{4}R\d{2}) \| (-?\d+) \|")
PDF_CELL = re.compile(r"\b(S\d{4}R\d{2})\s+(-?\d+)\b")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def markers(text):
    return [re.sub(r"\s+", " ", token) for token in IDENTIFIER.findall(text)]


def paragraphs_in_pdf(text):
    tokens = list(IDENTIFIER.finditer(text))
    paragraphs = []
    for token, following in zip(tokens, tokens[1:]):
        if not token.group().startswith("Paragraf"):
            continue
        body = text[token.end():following.start()]
        # Page-number and column-heading lines can appear across a wrapped
        # prose paragraph. The generator does not use them as its contents.
        lines = [line.strip() for line in body.splitlines() if not re.fullmatch(r"\s*\d+\s*", line)]
        if following.group().endswith("R01"):
            while lines and lines[-1] in ("", "ID", "Nilai", "ID Nilai"):
                lines.pop()
        paragraphs.append(" ".join(" ".join(lines).split()))
    return paragraphs


def inspect(pdf_bytes, source_bytes, run):
    markdown = source_bytes.decode("utf-8")
    with fitz.open(stream=pdf_bytes, filetype="pdf") as document:
        pages = len(document)
        body = "\n".join(page.get_text() for page in document)
        xrefs = {font[0] for page in document for font in page.get_fonts()}
        fonts = [document.extract_font(ref) for ref in sorted(xrefs)]
        font_names = sorted({font[0] for font in fonts})
        all_fonts_embedded = bool(fonts) and all(font[3] for font in fonts)
    expected = markers(markdown)
    actual = markers(body)
    expected_cells = SOURCE_CELL.findall(markdown)
    physical_cells = PDF_CELL.findall(body)
    expected_paragraphs = re.findall(r"^Paragraf \d{4}\.\d+: (.*)$", markdown, re.M)
    expected_paragraphs = [line.rstrip() for line in expected_paragraphs]
    physical_paragraphs = paragraphs_in_pdf(body)
    expected_sentences = markdown.count("Kalimat contoh")
    physical_starts = len(re.findall(r"\bKalimat\b", body))
    physical_ends = len(re.findall(r"\bhalaman\.", body, re.I))
    # The fixture's initial instruction contains one additional occurrence of
    # 'halaman' without a full stop, so it contributes to neither sentinel.
    checks = {
        "pdfDigest": digest(pdf_bytes) == run["pdfSha256"],
        "pdfBytes": len(pdf_bytes) == run["pdfBytes"],
        "sourceDigest": digest(source_bytes) == run["sourceSha256"],
        "physicalPages": pages == run["pages"] and pages > 0,
        "orderedMarkers": actual == expected and len(expected) == run["sections"] * 16,
        "orderedTableValues": physical_cells == expected_cells and len(expected_cells) == run["sections"] * 8,
        "sentenceStartsAndEnds": expected_sentences == physical_starts == physical_ends == run["sections"] * 60,
        "completeOrderedProse": physical_paragraphs == expected_paragraphs and len(expected_paragraphs) == run["sections"] * 6,
        "embeddedFonts": all_fonts_embedded,
    }
    return {"sections": run["sections"], "rep": run["rep"], "pdfSha256": digest(pdf_bytes),
            "pages": pages, "bytes": len(pdf_bytes), "fontNames": font_names,
            "expectedMarkers": len(expected), "observedMarkers": len(actual),
            "expectedCells": len(expected_cells), "observedCells": len(physical_cells),
            "expectedParagraphs": len(expected_paragraphs), "physicalParagraphs": len(physical_paragraphs),
            "expectedProseSha256": digest("\n".join(expected_paragraphs).encode()),
            "physicalProseSha256": digest("\n".join(physical_paragraphs).encode()),
            "sentences": expected_sentences, "physicalSentenceStarts": physical_starts,
            "physicalSentenceEnds": physical_ends, "checks": checks, "pass": all(checks.values())}


def main():
    raw_dir, manifest = map(Path, sys.argv[1:3])
    runs = json.loads(manifest.read_bytes())["rows"]
    reports = []
    controls = {}
    for row in runs:
        for run in row["runs"]:
            if not run.get("pdfBytes"):
                continue
            stem = f"{run['sections']}-r{run['rep']}"
            try:
                pdf = (raw_dir / (stem + ".pdf")).read_bytes()
                source = (raw_dir / f"{run['sections']}.md").read_bytes()
                result = inspect(pdf, source, run)
                if result["pass"] and not controls:
                    # Rehash altered source as the expected input. The physical
                    # comparison must detect disagreements independently of SHA.
                    for name, old, new, field in [
                        ("alteredSection", b"START_SECTION_0001", b"START_SECTION_0000", "orderedMarkers"),
                        ("alteredSignedCell", b"| S0001R03 | -3 |", b"| S0001R03 | 3 |", "orderedTableValues"),
                        ("alteredInternalWord", b"memeriksa urutan,", b"mengubah urutan,", "completeOrderedProse"),
                    ]:
                        altered = source.replace(old, new, 1)
                        changed = inspect(pdf, altered, {**run, "sourceSha256": digest(altered)})
                        controls[name] = altered != source and changed["checks"]["sourceDigest"] and not changed["checks"][field]
                    controls["incorrectPageCount"] = not inspect(pdf, source, {**run, "pages": run["pages"] + 1})["checks"]["physicalPages"]
            except (ValueError, KeyError, OSError, RuntimeError) as error:
                result = {"sections": run["sections"], "rep": run["rep"], "pass": False, "error": str(error)}
            reports.append(result)
    print(json.dumps({"oracle": "PyMuPDF", "version": fitz.VersionBind, "negativeControls": controls, "reports": reports}))


if __name__ == "__main__":
    main()
