import hashlib
import json
import platform
import sys
from pathlib import Path

root = Path('evidence/local15/integrity')
def read(path): return json.loads(path.read_text())
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def suite(name):
    group = next(group for group in unit['testResults'] if Path(group['name']).name == name + '.test.ts')
    return bool(group['assertionResults']) and all(row['status'] == 'passed' for row in group['assertionResults'])

manifest = read(Path('dist.build-manifest.json'))
unit = read(root/'units.json')
matrix = read(root/'matrix60.json')['observations']
corpus = read(root/'corpus-results.json')
native = read(root/'mixed/result.json')
asset = read(root/'safe-image/result.json')
templates = read(root/'templates/results.json')
pdf = read(root/'pdf-inspection.json')
for report in [native,templates,pdf]:
    assert all(report[key] == manifest[key] for key in ('candidateSha256','distTreeSha256'))
assert asset['candidate'] == manifest['candidateSha256'] and asset['dist'] == manifest['distTreeSha256']
assert manifest['profile'] == templates['profile'] == 'production'
native_rows = native['results']
assert [r['mode'] for r in native_rows] == ['html-standalone','print','print-book']
assert all(sha(root/'mixed'/r['mode']/'content.html') == r['htmlSha256'] for r in native_rows)
assert all(sha(root/'mixed'/r['mode']/'content.pdf') == r['pdfSha256'] for r in native_rows if r['mode'] != 'html-standalone')
assert len(pdf['pages']) >= 2 and all(r['allWordBoundsInside'] for r in pdf['pages'])
assert sha(root/'safe-image'/'standalone.html') == asset['html']['sha256']
bundle = next((root/'safe-image').glob('*.pfproj'))
assert sha(bundle) == asset['project']['sha256']
for image in asset['fixture']:
    assert sha(root/'safe-image'/(image['name']+'.svg')) == image['svgSha256']
    assert sha(Path('fixtures/rc12/raster')/(str(image['size'])+'px.png')) == image['pngSha256']
tuples = set()
for row in templates['rows']:
    path=root/'templates/outputs'/(row['template']+'-'+row['lang'])
    assert row['status']=='PASS' and row['live']==row['expected']==row['reopened']==row['offline']
    assert not row['offlineNetworkRequests'] and not row['errors']
    assert sha(path/'standalone.html')==row['htmlSha256'] and sha(path/'project.pfproj')==row['bundleSha256'] and sha(path/'original.md')==row['inputSha256']
    tuples.add((row['template'],row['lang']))
assert tuples=={(t,lang) for t in ['EDU-01','BUS-01','EDT-01','CON-01'] for lang in ['id','en']}
fixtures=read(root/'probes/corpus.json')
expected_input={r['id']:r['expected'] for r in fixtures['cases']}
cases=corpus['cases']
assert set(expected_input)=={r['id'] for r in cases}
assert all(r['expected']==expected_input[r['id']] and all(v==r['expected'] for v in r['actual'].values()) for r in cases)
assert unit['numTotalTests']==unit['numPassedTests'] and unit['success']
checks={
    'doc01':sum(r['pass'] and not r['id'].startswith('clipboard') for r in cases)==81 and matrix['matrix']['blocks']==60 and matrix['matrix']['passed'],
    'doc02':sum(r['pass'] and r['id'].startswith('clipboard') for r in cases)==10 and suite('rc13-clipboard-code'),
    'sec01':suite('rc13-svg-raster-budget') and asset['status']=='PASS' and set(asset['results'])=={'uploadPreview','projectReopen','offlineStandalone'},
    'sanitizer':suite('rc8-svg-assets') and suite('rc11-clipboard-guard'),
    'zipImport':suite('assets-zip') and suite('projects-storage'),
    'budget':suite('budget-hash') and suite('rc12-diagram-raster'),
    'negativeControls':matrix['mutation']['blocked'] and len(corpus['negative'])==4 and all(not r['ok'] and 'INTEGRITY_CODE_CHANGED' in r['issues'] for r in corpus['negative']),
    'nativeOutput':all(r['status']=='PASS' for r in native_rows) and len(tuples)==8
}
assert all(checks.values()),checks
support=[{'path':str(path),'sha256':sha(path)} for path in sorted(root.rglob('*')) if path.is_file() and path.name!='results.json' and '__pycache__' not in path.parts]
support.append({'path':str(root/'templates/results.json'),'sha256':sha(root/'templates/results.json')})
out={'candidateSha256':manifest['candidateSha256'],'distTreeSha256':manifest['distTreeSha256'],'checks':checks,'support':support,'environment':platform.system()+' / '+platform.machine()+' · '+native['browser']+' · Node '+manifest['node']+' · Vitest/jsdom · pdftotext + PyMuPDF',
     'details':{'unitTests':unit['numPassedTests'],'independentDocRenderCases':81,'independentClipboardCases':10,'focusedWhitespaceBlocks':60,'independentNegativeControls':corpus['negative'],
       'nativeDocumentModes':[r['mode'] for r in native_rows],'verifiedPdfPages':len(pdf['pages']),'matchesHistoricalPageRasters':sum(r['matchesHistoricalPageRaster'] is True for r in pdf['pages']),
       'safeImagePixelsCompared':['uploadPreview','projectReopen','offlineStandalone'],'productionTemplateLanguageOutputs':len(tuples),
       'scope':'Public synthetic source and user-selected images. PDFs produced by the Chromium print pipeline. Native system print-dialog acceptance is recorded separately.'}}
(root/'results.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({'checks':checks,'support':len(support),'native':len(native_rows),'templates':len(tuples)}))
