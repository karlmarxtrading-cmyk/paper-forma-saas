from pathlib import Path
import hashlib
import json
import sys

import fitz

target = Path(sys.argv[1])
case = json.loads((target / 'mixed/result.json').read_text())
reference = json.loads(Path('evidence/rc13-work/doc01/native-final-60c7/pdf-page-comparison.json').read_text())
by_page = {(row['mode'], row['page']):row for row in reference['pages']}
rows = []
for mode in ['print','print-book']:
    filename = target / 'mixed' / mode / 'content.pdf'
    row = next(row for row in case['results'] if row['mode'] == mode)
    assert hashlib.sha256(filename.read_bytes()).hexdigest() == row['pdfSha256']
    with fitz.open(filename) as pdf:
        text = ''.join(page.get_text() for page in pdf)
        assert all(term in text for term in ['Clipboard semantics','CLIP-CODE','MD-CODE','END-SEMANTICS','North','42'])
        assert '\ufffd' not in text
        for index,page in enumerate(pdf,1):
            words = page.get_text('words')
            image = page.get_pixmap(matrix=fitz.Matrix(.92,.92),alpha=False)
            digest = hashlib.sha256(image.samples).hexdigest()
            old = by_page.get((mode,index))
            rows.append({'mode':mode,'page':index,'words':len(words),'allWordBoundsInside':all(page.rect.contains(fitz.Rect(*word[:4])) for word in words),
                         'rgbSha256':digest,'matchesHistoricalPageRaster':digest==old['sha256rgb'] if old else None})
assert all(row['allWordBoundsInside'] and row['words'] for row in rows)
(target/'pdf-inspection.json').write_text(json.dumps({'candidateSha256':case['candidateSha256'],'distTreeSha256':case['distTreeSha256'],
  'historicalVisualReference':reference['candidateSha256'],'method':'Each freshly produced PDF page is rasterized and checked for searchable text and word bounds. Prior page raster digests supply a separate visual comparison.','pages':rows},indent=2)+'\n')
