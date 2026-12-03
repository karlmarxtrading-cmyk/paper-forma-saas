#!/usr/bin/env bash
set -eu
base=evidence/local15/integrity
test ! -e "$base/mixed/result.json"
node --input-type=module -e "import {readFileSync} from 'node:fs';import assert from 'node:assert/strict';import {candidateSha256,distTreeSha256} from './scripts/fingerprint.mjs';const m=JSON.parse(readFileSync('dist.build-manifest.json'));assert.equal(m.profile,'production');assert.equal(m.candidateSha256,candidateSha256());assert.equal(m.distTreeSha256,distTreeSha256())"
PF_CODE_WHITESPACE_EVIDENCE="$base/matrix60.json" PF_COMPAT_RESULT="$base/compat.json" node_modules/.bin/vitest run --reporter=json --outputFile="$base/units.json" tests/unit/render/code-whitespace.test.ts tests/unit/render/rc13-clipboard-code.test.ts tests/unit/render/rc11-clipboard-guard.test.ts tests/unit/core/rc8-compat-corpus.test.ts tests/unit/core/rc13-svg-raster-budget.test.ts tests/unit/render/rc12-diagram-raster.test.ts tests/unit/core/assets-zip.test.ts tests/unit/core/projects-storage.test.ts tests/unit/core/budget-hash.test.ts tests/unit/core/rc8-svg-assets.test.ts >"$base/units.log" 2>&1
node_modules/.bin/vitest run --config "$base/probes/vitest.config.mts" >"$base/corpus.log" 2>&1
node tests/e2e/rc12-clipboard-semantics.mjs "$base/mixed" >"$base/mixed.log" 2>&1
node "$base/probes/safe-image.mjs" "$base/safe-image" >"$base/safe-image.log" 2>&1
node "$base/probes/templates.mjs" "$base/templates" >"$base/templates.log" 2>&1
"${PF_PDF_PYTHON:-python}" "$base/probes/pdf-review.py" "$base"
"${PF_PDF_PYTHON:-python}" "$base/probes/summarize.py"
