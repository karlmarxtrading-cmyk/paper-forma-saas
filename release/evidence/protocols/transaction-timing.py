"""Measure the HTTP timings of the existing synthetic staff journey without changing the application or assertions."""
import json,sys,re,subprocess
from tempfile import TemporaryDirectory
from pathlib import Path
import shutil,os
root=Path(sys.argv[1]).resolve();output=Path(sys.argv[2]).resolve()
with TemporaryDirectory(prefix='pf-timing-',dir=root/'tools/qualification') as temp:
    folder=Path(temp)
    for name in ('premium-journey.mjs','local-journey.py','local-fixture.php','staff-flow.mjs'):
        shutil.copy2(root/'tools/qualification/rc17'/name,folder/name)
    for f in (root/'tools/qualification/rc17').glob('*.mjs'):
        if not (folder/f.name).exists():shutil.copy2(f,folder/f.name)
    runner=folder/'premium-journey.mjs';s=runner.read_text()
    key="if(r.url().startsWith(base+'/')&&['/'"
    assert s.count(key)==1
    s=s.replace(key,"if(r.url().startsWith(base+'/')&&(/^\\/(upgrade|orders|admin\\/payments)(?:\\/|$)/.test(new URL(r.url()).pathname)||['/'")
    end=".includes(new URL(r.url()).pathname)){"
    assert s.count(end)==1
    runner.write_text(s.replace(end,".includes(new URL(r.url()).pathname))){"))
    # The helper derives the checkout path from its depth, as does the unmodified original.
    subprocess.run([sys.executable,str(folder/'local-journey.py'),'--mode','staff','--output',str(output)],check=True)
    j=json.loads((output/'staff/journey.json').read_text());assert j['status']=='PASS'
    rows=[dict(method=v['method'],path=re.sub(r'[a-f0-9-]{36}','{order}',v['path']),status=v['status'],ttfbMs=v['ttfbMs']) for v in j['http'] if re.search(r'^/(upgrade|orders|admin/payments)(/|$)',v['path'])]
    for p in ('/orders','/orders/{order}/claim','/admin/payments/{order}'):
        assert any(v['path']==p and v['method']=='POST' and 200<=v['status']<400 and v['ttfbMs']>=0 for v in rows)
    (output/'transaction-ttfb.json').write_text(json.dumps({'status':'PASS','runId':j['runId'],'portal':j['portal'],'build':j['build'],'browser':j['browser'],'scope':'loopback TLS synthetic financial workflow','observations':rows},indent=2)+'\n')
