"""Synthetic contract tests for the evidence reader. They do not prove deployment."""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from g8_evidence import APP, ENV, OFFLINE, STEPS, DEFAULT_ORIGIN, PORTAL_INPUTS, digest, gate, portal_identity

def dump(p, v):
    p.write_text(json.dumps(v))


class GateTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup)
        root=Path(tmp.name);self.app=root/'app';studio=self.app/'studio-source';dist=studio/'dist';dist.mkdir(parents=True)
        for name in PORTAL_INPUTS:
            path=self.app/name
            path.parent.mkdir(parents=True,exist_ok=True)
            if name.endswith(('.php','.lock','.json')):path.write_text('synthetic')
            else:path.mkdir(parents=True,exist_ok=True)
        self.output=root/'deployment';self.output.mkdir();self.offline=root/'offline.json';self.retained=root/'retained.json'
        self.commit='e'*40;self.origin=DEFAULT_ORIGIN;deployment='dep-synthetic'
        catalog={'version':'1.2.3','files':{}}
        http=[]
        for name,b in [('index.html',b'<html>'),('print.html',b'<p>print</p>')]:
            (dist/name).write_bytes(b);catalog['files'][name]={'sha256':digest(b),'headers':{'Content-Type':'text/html; charset=UTF-8'}}
            http.append({'name':name,'url':self.origin+'/studio/'+name,'status':200,'sha256':digest(b),'bytes':len(b),'mime':'text/html'})
        (studio/'scripts').mkdir()
        fingerprint=studio/'scripts/fingerprint.mjs'
        shutil.copyfile(Path(__file__).resolve().parents[3]/'studio-source/scripts/fingerprint.mjs',fingerprint)
        (studio/'package-lock.json').write_text('{}')
        identities=json.loads(subprocess.check_output(['node',str(fingerprint)],cwd=studio))
        self.build={'profile':'production','version':'1.2.3',**identities}
        dump(studio/'dist.build-manifest.json',self.build);dump(studio/'http-manifest.json',catalog)
        dump(self.offline,self.build|{'status':'PASS','errors':[],'checks':dict.fromkeys(OFFLINE,True)})
        rows=[{'path':p,'status':s,'sha256':h} for p,s,h in [('/studio/print.html?release=1.2.3',200,catalog['files']['print.html']['sha256']),('/studio/print.html?release=1.2.2',200,'3'*64),('/studio/',200,catalog['files']['index.html']['sha256']),('/studio/print.html?release=0.0.0-unavailable',404,digest(b''))]]
        dump(self.retained,{'current':'1.2.3','prior':'1.2.2','currentBuild':self.build,'priorBuild':{'version':'1.2.2'},'status':'PASS','rows':rows})
        raw=' '.join([APP,ENV,DEFAULT_ORIGIN,self.commit,deployment]).encode()
        (self.output/'control-plane-observation.txt').write_bytes(raw)
        dump(self.output/'control-plane.json',{'application':APP,'environment':ENV,'origin':self.origin,'commit':self.commit,'deploymentId':deployment,'status':'active','completedAt':'2026-12-01T12:00:00Z','observationSha256':digest(raw)})
        run='fixture-uuid';marker='PFS-'+run;source=(marker+' hello').encode()
        with ZipFile(self.output/'normalized.pfproj','w') as z:z.writestr('source.md',source)
        (self.output/'normalized.html').write_bytes(source);screens={}
        for name in ['login-id','login-en','registered','studio','restored']:
            file=self.output/(name+'.png');file.write_bytes(name.encode());screens[file.name]=digest(file.read_bytes())
        steps={k:{'name':k} for k in STEPS}
        for k in ('guestStudio-id','guestStudio-en','nonPremiumStudio'):
            steps[k].update(url=self.origin+'/studio/#/workspace',links=[{'label':'Open Studio','destination':self.origin+'/studio/#/workspace'}])
        for k in ('loginAgain','registrationLanding'):steps[k]['path']='/account'
        steps['logoutEndsSession']['path']='/login';steps['servedRelease']['files']=len(http)
        for k in ('autosaveReload','freshProjectRestore'):steps[k]['sourceSha256']=digest(source)
        visits=[{'method':m,'path':p,'status':s} for m,p,s in [('GET','/login',200),('POST','/login',302),('GET','/register',200),('POST','/register',302),('GET','/account',200),('POST','/logout',302),('GET','/studio/',200)]]
        self.capture={'portal':{'sha256':portal_identity(self.app)},'scope':'staging','status':'PASS','errors':[],'build':self.build,'deploymentId':deployment,'origin':self.origin,'commit':self.commit,'startedAt':'2026-12-01T12:01:00Z','finishedAt':'2026-12-01T12:02:00Z','steps':list(steps.values()),'http':visits,'exports':{'marker':marker,'projectSha256':digest((self.output/'normalized.pfproj').read_bytes()),'htmlSha256':digest(source),'sourceSha256':digest(source)},'runId':run,'screenshots':screens}
        dump(self.output/'journey.json',self.capture);dump(self.output/'http-assets.json',http)

    def verdict(self):
        return gate(self.app,self.offline,self.retained,self.output,self.commit,self.origin)['status']

    def test_complete_contract(self):
        self.assertEqual(self.verdict(),'PASS')

    def test_unrun_and_pending(self):
        (self.output/'control-plane.json').unlink();self.assertEqual(self.verdict(),'BLOCKED')
        self.offline.unlink();self.assertEqual(self.verdict(),'NOT_RUN')

    def test_local_labels_cannot_pass_target(self):
        for change in [{'scope':'loopback'},{'commit':'c'*40},{'deploymentId':'other-deploy'},{'origin':'https://other.test'},{'steps':[]},{'portal':{'sha256':'1'*64}},{'http':[]},{'errors':['browser failure']},{'startedAt':'2026-01-01T00:00:00Z'}]:
            with self.subTest(change=change):
                dump(self.output/'journey.json',self.capture|change);self.assertEqual(self.verdict(),'FAIL')

    def test_incomplete_inventory(self):
        dump(self.output/'http-assets.json',[]);self.assertEqual(self.verdict(),'FAIL')

    def test_altered_export(self):
        (self.output/'normalized.html').write_bytes(b'wrong');self.assertEqual(self.verdict(),'FAIL')

    def test_changed_control_observation(self):
        (self.output/'control-plane-observation.txt').write_bytes(b'other');self.assertEqual(self.verdict(),'FAIL')

    def test_numbered_cloud_deployment(self):
        cloud=json.loads((self.output/'control-plane.json').read_bytes())
        raw=(self.output/'control-plane-observation.txt').read_bytes().replace(b'dep-synthetic',b'#11')
        (self.output/'control-plane-observation.txt').write_bytes(raw)
        dump(self.output/'control-plane.json',cloud|{'deploymentId':11,'observationSha256':digest(raw)})
        dump(self.output/'journey.json',self.capture|{'deploymentId':'11'})
        self.assertEqual(self.verdict(),'PASS')

    def test_placeholder_deployment_rejected(self):
        cloud=json.loads((self.output/'control-plane.json').read_bytes())
        for value in (0,'0','00000','pending','unknown','not-deployed',None,False):
            with self.subTest(value=value):
                dump(self.output/'control-plane.json',cloud|{'deploymentId':value})
                self.assertEqual(self.verdict(),'FAIL')

    def test_older_offline_build(self):
        row=json.loads(self.offline.read_bytes());row['candidateSha256']='f'*64;dump(self.offline,row);self.assertEqual(self.verdict(),'FAIL')

    def test_partial_offline_checks(self):
        row=json.loads(self.offline.read_bytes());del row['checks']['storageDenied'];dump(self.offline,row);self.assertEqual(self.verdict(),'FAIL')

    def test_changed_local_inputs(self):
        (self.app/'studio-source/package-lock.json').write_text('different')
        self.assertEqual(self.verdict(),'FAIL')

    def test_unlisted_dist_bytes(self):
        (self.app/'studio-source/dist/stale.js').write_bytes(b'unlisted')
        self.assertEqual(self.verdict(),'FAIL')


if __name__=='__main__':
    unittest.main(verbosity=2)
