"""Reduce Chromium's captured public-fixture timelines. gzip files are raw CDP streams."""
import argparse
import collections
import gzip
import hashlib
import heapq
import json
from pathlib import Path

def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()

def duration_by_slice(events,start,end):
    # At each boundary charge only the innermost currently active slice.
    # This separates JS self-time from native layout synchronously called by JS.
    edges=collections.defaultdict(list)
    for index,e in enumerate(events):
        if e.get('ph')!='X' or e.get('dur',0)<=0: continue
        l=max(start,e['ts']); r=min(end,e['ts']+e['dur'])
        if l>=r: continue
        edges[l].append((index,True,e));edges[r].append((index,False,e))
    edges[start];edges[end]
    active=set(); stack=[]; totals=collections.Counter(); prev=start
    for t,updates in sorted(edges.items()):
        while stack and stack[0][2] not in active: heapq.heappop(stack)
        key=stack[0][3] if stack else '(no recorded slice)'
        totals[key]+=(t-prev)/1000
        for i,opening,e in updates:
            if opening:
                active.add(i);heapq.heappush(stack,(-e['ts'],e['dur'],i,e['name']))
            else: active.discard(i)
        prev=t
    return {k:round(v,2) for k,v in totals.most_common() if v>=0.1}

def arm(folder,row):
    record=folder/row['raw']; assert digest(record)==row['rawSha256']
    data=json.loads(record.read_bytes())
    result={k:data[k] for k in ['name','wallMs','maxEventLoopGapMs','hasEnd','editorBefore','editorAfter']}
    result['rawSha256']=row['rawSha256']
    if 'priorPdf' in data:result['priorPdf']=data['priorPdf']
    if not row['trace']:return result
    trace=folder/row['trace']['path']
    assert digest(trace)==row['trace']['sha256']
    events=json.load(gzip.open(trace))['traceEvents']
    anchor=next(e for e in events if e['name']=='PF15:begin')
    marks=data['marks']; origin=next(t for n,t in marks if n=='begin')
    start,end=[anchor['ts']+(at-origin)*1000 for at in data['gap']]
    target=[e for e in events if (e['pid'],e['tid'])==(anchor['pid'],anchor['tid'])]
    ref=data['domIds']; ids=folder/ref['file']
    assert digest(ids)==ref['sha256']
    nodeids={n for n,tag,parent in json.load(gzip.open(ids))}
    assert data['editorAfter']['backendNodeId'] in nodeids
    invalid=collections.Counter(); parents=collections.Counter()
    for e in target:
        if not start<=e['ts']<=end or 'InvalidationTracking' not in e['name']:continue
        fields=e.get('args',{}).get('data',{})
        invalid[e['name']]+=1
        if fields.get('nodeId') in nodeids:parents[(e['name'],fields.get('nodeName',''),fields.get('reason',''))]+=1
    layouts=[{'ms':round(e['dur']/1000,2),'afterBeginMs':round((e['ts']-anchor['ts'])/1000,2),
           'dirtyObjects':e['args'].get('beginData',{}).get('dirtyObjects'),
           'totalObjects':e['args'].get('beginData',{}).get('totalObjects'),
           'roots':[(r.get('nodeId'),r.get('nodeName')) for r in e['args'].get('endData',{}).get('layoutRoots',[])]}
          for e in target if e['name']=='Layout' and e.get('dur',0)>0 and e['ts']<end and e['ts']+e['dur']>start]
    result.update(trace=row['trace'],editorDom=ref,elementNodesMatched=sum(parents.values()),
        byEditorInvalidation=[{'name':k[0],'node':k[1],'reason':k[2],'count':v} for k,v in parents.most_common(12)],
        allInvalidations=dict(invalid),mainThread=[anchor['pid'],anchor['tid']],layoutInGap=layouts,
        gapAfterBeginMs=[round((t-anchor['ts'])/1000,2) for t in [start,end]],
        stagesAfterBeginMs={n:round(t-origin,2) for n,t in marks},recordedExclusiveMs=duration_by_slice(target,start,end))
    return result

if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('--root',type=Path,default=Path(__file__).resolve().parent)
    cli.add_argument('--output',type=Path)
    cli.add_argument('cohorts',nargs='*',default=['before','after','before-plain','after-plain'])
    opts=cli.parse_args();results={}
    for name in opts.cohorts:
        folder=opts.root/name; manifest=json.loads((folder/'profile.json').read_bytes())
        assert manifest['fixture']['sha256']=='eefd116818e339f7129735b07f43acb1080ea529c3726899108c7ee3db2a5cde'
        results[name]={**{k:v for k,v in manifest.items() if k!='arms'},'arms':[arm(folder,r) for r in manifest['arms']]}
    (opts.output or opts.root/'attribution.json').write_text(json.dumps(results,indent=2)+'\n')
    if not opts.output and set(opts.cohorts)=={'before','after','before-plain','after-plain'}:
        development=[]
        for manifest_file in sorted((opts.root/'development').glob('*/profile.json')):
            m=json.loads(manifest_file.read_bytes())
            items=[]
            for row in m['arms']:
                assert digest(manifest_file.parent/row['raw'])==row['rawSha256']
                if row.get('trace'): assert digest(manifest_file.parent/row['trace']['path'])==row['trace']['sha256']
                items.append({k:row.get(k) for k in ('name','raw','rawSha256','wallMs','maxEventLoopGapMs','trace')})
            development.append({'path':str(manifest_file.relative_to(opts.root)),'sha256':digest(manifest_file),
                'dist':m['dist'],'distTreeSha256':m['distTreeSha256'],'sourceSha256':m['sourceSha256'],'arms':items})
        report={'status':'COMPLETE','scope':'Independent development diagnostics using a public generated fixture. Release authority lies with the frozen official capacity measurements.',
            'fixture':results['before']['fixture'],'attribution':{'path':'attribution.json','sha256':digest(opts.root/'attribution.json')},
            'cohorts':{},'developmentAttempts':development,
            'interpretation':[
                'Backend node IDs from the native source editor and its user-agent descendants were matched to Chromium invalidation events during measured heartbeat intervals.',
                'The corrected many-line field keeps the complete text in native plaintext-editable blocks. Its viewport can skip offscreen layout. Ordinary and unsupported controls remain textareas.',
                'A previous native print/export completed 1000 verified pages before each post-pdf preview. These six instrumented and six untraced observations are diagnostic and do not estimate a production percentile.'
            ]}
        for name,m in results.items():
            report['cohorts'][name]={'manifest':'%s/profile.json'%name,'sha256':digest(opts.root/name/'profile.json'),
                'sourceSha256':m['sourceSha256'],'distTreeSha256':m['distTreeSha256'],'browserSha256':m['browserSha256'],
                'arms':[{'name':a['name'],'previewWallMs':round(a['wallMs'],2),'maxEventLoopGapMs':round(a['maxEventLoopGapMs'],2),
                         'trace':a.get('trace'),'matchedEditorInvalidations':a.get('elementNodesMatched'),'priorPdf':a.get('priorPdf')} for a in m['arms']]}
        (opts.root/'results.json').write_text(json.dumps(report,indent=2)+'\n')
