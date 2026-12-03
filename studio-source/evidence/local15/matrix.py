"""Export the combined decision and its commands as a spreadsheet-readable CSV."""
import csv
import hashlib
import json
import shlex
from pathlib import Path

folder=Path(__file__).resolve().parent
root=folder.parents[1]
def read(p):return json.loads(p.read_bytes())
release=read(folder/'release.json')
identity=release['identity']
required={x['id']:x for x in read(folder/'contract-before-testing.json')['criteria']}
rows=[]
label=lambda data:json.dumps(data,ensure_ascii=False,separators=(',',':')) if not isinstance(data,str) else data

def add(gate,title,kind,state,env,cmd,expected,observed,refs):
    rows.append([gate,title,kind,state,identity['version'],identity['candidateSha256'],identity['distTreeSha256'],release['runId'],label(env),label(cmd),expected,label(observed),' | '.join(refs)])
a=root/'evidence/rc15/acceptance'
for gate in release['legacy']:
    gid=gate['id'];receipt=a/'receipts'/(gid+'.json');d=read(receipt);assert d['runId']==release['runId']
    files=[receipt.relative_to(root).as_posix()];cmds=[];env=[];out=[]
    if d.get('facts'):files.append(d['facts'])
    observed_hashes=dict(d.get('observationHashes',{}))
    if not observed_hashes:
        patterns={'G09':['g09-*'],'G10':['capacity-*'],'U02':['lifecycle-*'],'G12':['host-capabilities*'],'G13':['host-capabilities*'],'G14':['host-capabilities*']}
        for pattern in patterns.get(gid,[]):
            for path in sorted((a/'observations').glob(pattern+'.json')):
                observed_hashes[path.stem]=hashlib.sha256(path.read_bytes()).hexdigest()
        for rel in {'G09':['performance/cohort-recount.json'],'G10':['performance/capacity.json'],'U02':['lifecycle/client-timing.json']}.get(gid,[]):
            path=root/'evidence/rc15'/rel
            if path.is_file():files.append(path.relative_to(root).as_posix())
    for name,digest in observed_hashes.items():
        path=a/'observations'/(name+'.json')
        ob=read(path);assert ob['runId']==release['runId'] and ob['before']==ob['after'] and hashlib.sha256(path.read_bytes()).hexdigest()==digest
        files.append(path.relative_to(root).as_posix());cmds.append(shlex.join(ob['command']) if isinstance(ob['command'],list) else label(ob['command']))
        platform=ob.get('environment',{});target=' '.join(str(platform.get(k,'')) for k in ('platform','osRelease','arch','node')).strip()
        if target not in env:env.append(target)
        out.append(name+' → exit '+str(ob.get('exitCode')))
    if not cmds:
        cmds=['npm run verify:legacy'];env=['Lihat batas target pada receipt.']
    x=required[gid]
    add(gid,x['requirement'],'Wajib',gate['status'],env,cmds,x['requirement'],d.get('reason') or out,files)
for row in release['rows']:
    gid=row['id'];x=required[gid]
    parts=row.get('parts',[])
    if gid.startswith('IG-'):
        from collections import Counter
        summary=dict(Counter(q['status'] for q in parts))
    else:summary=row.get('actual')
    add(gid,row['requirement'],'Wajib' if row['required'] else 'Bersyarat',row['status'],row['environment'],row['command'],x['requirement'],summary,row.get('evidence') or ['docs/local/PF-LOCAL-1.0.json'])
for gid,name in [('A07','Penutupan 24 gerbang'),('A08','Rehearsal deployment Pages')]:
    row=release['followOn'][gid]
    add(gid,name,'Prasyarat promosi',row['status'],'Pemeriksa kandidat dan target Pages','npm run verify:release',name,row.get('reason') or row,['evidence/local15/release.json','docs/DEPLOY_CLOUDFLARE.md'])
assert len(rows)==49
with (folder/'MATRIKS_KUALIFIKASI.csv').open('w',encoding='utf-8-sig',newline='') as f:
    w=csv.writer(f);w.writerow(['ID','Kriteria','Kewajiban','Status','Versi','SHA256_source','SHA256_dist_produksi','Run','Lingkungan','Perintah','Harapan','Hasil teramati','Lokasi bukti']);w.writerows(rows)
print('Matriks',len(rows),'baris')
