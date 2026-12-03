"""Run the upstream fallback checks with additional independent math and Unicode assertions."""
from pathlib import Path
import hashlib
import json
import os
import subprocess
import sys

base=Path.cwd()
size=int(sys.argv[1])
assert size in (6,28,30,59,118,295,590)
out=Path(sys.argv[2]).resolve()
out.mkdir(exist_ok=True,parents=True)
source=base/'tests/offline/primary-fallback.mjs'
harness=source.read_text()
original=hashlib.sha256(source.read_bytes()).hexdigest()
def replace_once(old,new):
    global harness
    assert harness.count(old)==1,old
    harness=harness.replace(old,new)
# Resolve the unchanged upstream helpers from a module executed at the project root.
harness=harness.replace("from '../../scripts/","from './scripts/")
for module in ['network-observer','native-proof']:
    replace_once("from './"+module+".mjs'", "from './tests/offline/"+module+".mjs'")
title='Studi Unicode café Δοκιμή русский 👩‍💻'
formula='x^2+y^2=z^2'
extra=title+'\n\n$'+formula+'$\n\n'
replace_once('const manuscript=generateStress(sections)', 'const manuscript=generateStress(sections).replace("## Bagian 0001",'+json.dumps(extra+'## Bagian 0001',ensure_ascii=False)+')')
helper="""async function mathAndUnicode(page) {
 const observed=await page.$eval('article',article=>({
   text:article.textContent.includes(TITLE),
   tex:[...article.querySelectorAll('.pf-math[data-tex]')].map(node=>node.getAttribute('data-tex')),
   typeset:article.querySelectorAll('.pf-math .katex').length
 }));
 assert.ok(observed.text && observed.tex.includes(FORMULA) && observed.typeset>0,JSON.stringify(observed));
 return observed;
}
""".replace('TITLE',json.dumps(title,ensure_ascii=False)).replace('FORMULA',json.dumps(formula))
replace_once('const article=await (await p.',helper+'const article=await (await p.')
needle="assert.deepEqual(await article.$eval('article',captureArticle),expected);"
replace_once(needle,needle+"report.mixedPreview=await mathAndUnicode(article);")
needle="assert.deepEqual(await html.$eval('article',captureArticle),expected);"
replace_once(needle,needle+'report.mixedReopenedHTML=await mathAndUnicode(html);')
needle="const physicalInput={"
replace_once(needle,"const actualText=execFileSync('pdftotext',['-raw',join(out,'recovered.pdf'),'-'],{encoding:'utf8',maxBuffer:128*1024*1024}).normalize('NFC');\n  report.mixedPDFText="+json.dumps(title,ensure_ascii=False)+".split(' ').map(token=>({token,found:actualText.includes(token)}));\n  assert.ok(report.mixedPDFText.every(row=>row.found),JSON.stringify(report.mixedPDFText));\n  "+needle)
receipt={'upstream':str(source.relative_to(base)),'upstreamSha256':original,'sections':size,'extraMarkdown':extra,'independentChecks':['preview Unicode and KaTeX with exact TeX','reopened HTML Unicode and KaTeX with exact TeX','physical PDF Unicode text including ZWJ'],'originalChecksRetained':True,'runId':os.environ['PF_RUN_ID']}
(out/'protocol.json').write_text(json.dumps(receipt,indent=2,ensure_ascii=False))
proc=subprocess.run(['node','--input-type=module','-','dist',str(out),'--sections='+str(size)],input=harness,text=True)
sys.exit(proc.returncode)
