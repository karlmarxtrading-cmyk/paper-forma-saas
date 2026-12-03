from pathlib import Path
from hashlib import sha256
from subprocess import check_output
from PIL import Image,ImageChops,ImageStat
import fitz
import json

import sys
root=Path(sys.argv[1])
cases=json.loads((root/'cases.json').read_text())
report=dict(cases=cases['examples'],artifact=cases['chunk'],artifactSha256=cases['chunkSha256'],**cases['fingerprint'])
for n in ['firefox','chrome']:
 results={}
 report[n]=results
 images=[]
 for state in ('original','repaired'):
  file=root/f'{state}-{n}.pdf'
  text=check_output(['pdftotext','-raw',file,'-']).decode().split('\f')[0].splitlines()
  doc=fitz.open(file)
  oracle=[]
  samples=[]
  extracted=[]
  # Isolate each row geometrically as missing and combined graphemes cannot
  # be compared by presence anywhere on the page.
  for i,s in enumerate(cases['examples']):
   raw=check_output(['pdftotext','-raw','-x','0','-y',str(i*30),'-W','80','-H','30',file,'-']).decode().strip()
   oracle.append(raw==s);extracted.append(raw)
   pix=doc[0].get_pixmap(matrix=fitz.Matrix(2,2),clip=fitz.Rect(0,30*i,48,30*(i+1)))
   samples.append(Image.frombytes('RGB',(pix.width,pix.height),pix.samples))
  results[state]={'file':file.name,'sha256':sha256(file.read_bytes()).hexdigest(),'rawText':text,'orderedExact':text==cases['examples'],'rowExact':oracle,'rowExtracted':extracted,'count':sum(oracle)}
  images.append(samples)
 results['meanAbsolutePixelDeltaRGBByRow']=[round(sum(ImageStat.Stat(ImageChops.difference(a,b)).mean)/3,3) for a,b in zip(*images)]
 results['chromaticPixelsBefore']=[sum(max(x)-min(x)>4 for x in im.getdata()) for im in images[0]]
 results['chromaticPixelsAfter']=[sum(max(x)-min(x)>4 for x in im.getdata()) for im in images[1]]
(root/'inspection.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
print({n:(report[n]['repaired']['orderedExact'],report[n]['repaired']['count']) for n in ['firefox','chrome']})
