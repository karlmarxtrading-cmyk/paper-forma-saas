import {createHash} from 'node:crypto';
import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
const prefix='evidence/homepage';
const titles=['Ukuran huruf','Hierarki','Pembesaran','Reflow','Text spacing','Kontras','Target kontrol','Keyboard dan fokus','Bahasa dan tema','Pemisahan UI dan dokumen','Cakupan interaksi','Alur pengguna','Resource dan offline','Identitas dan rilis'];
export function homepageGates(base,identity,local,legacy,rehearsal,archiveVerified=false){
 const read=name=>{try{return JSON.parse(readFileSync(join(base,name)));}catch{return null;}};
 const ui=read(prefix+'/observations.json'),doc=read(prefix+'/documents.json');
 const match=r=>r&&r.candidateSha256===identity.candidateSha256&&r.distTreeSha256===identity.distTreeSha256;
 const after=match(ui)?ui.rows?.filter(r=>r.phase==='after')??[]:[];
 const widths=[320,360,390,430,768,1024,1280,1440];
 const grid=widths.every(w=>['id','en'].every(l=>['dark','light'].every(t=>after.some(r=>r.width===w&&r.lang===l&&r.theme===t))));
 const screen=ui?.screens?.length>=24&&ui.screens.every(s=>/^[\w-]+$/.test(s.name)&&existsSync(join(base,prefix,'screens',s.name+'.png'))&&createHash('sha256').update(readFileSync(join(base,prefix,'screens',s.name+'.png'))).digest('hex')===s.sha256);
 const fits=r=>r.scroll<=r.width+1&&!r.clipped.length&&!r.collisions.length;
 const sizes=(r,name,lo,hi)=>r.roles[name]?.length>0&&r.roles[name].every(e=>e.size>=lo&&e.size<=hi);
 const pairs=new Set((ui?.resize||[]).map(r=>r.lang+r.theme));
 const pdfMatches=(phase,p)=>['before','after'].includes(phase)&&['offline-synthetic.pdf','synthetic-book.pdf'].includes(p.name)&&existsSync(join(base,prefix,phase,p.name))&&createHash('sha256').update(readFileSync(join(base,prefix,phase,p.name))).digest('hex')===p.bytesSha256;
 const requiredChecks=['localImport','edit','templateAndFonts','math','mermaid','pagination','htmlExport','zipExport','publicationExport','enhancedPublication','pdfOutput','book','projectSaveRestore'];
 const positive=match(doc)&&doc.cases?.length===2&&['before','after'].every((phase,i)=>{
   const c=doc.cases[i];
   return c?.phase===phase&&!c.error&&requiredChecks.every(key=>c.checks?.[key]===true)&&
     Object.values(c.checks).every(value=>value===true)&&c.readback?.length===2&&
     new Set(c.readback.map(pdf=>pdf.name)).size===2&&c.readback.every(p=>pdfMatches(phase,p));
 });
 const cleanUI=match(ui)&&Array.isArray(ui.errors)&&ui.errors.length===0&&
   ['light','dark'].every(theme=>ui.axe?.some(item=>item.theme===theme))&&
   ui.axe.every(item=>Array.isArray(item.violations)&&item.violations.length===0);
 const evidence=[prefix+'/observations.json',prefix+'/documents.json'];
 const rows=[];
 function add(n,ok,dependency,reason){
  if ([1,2,3,4,5,6,7,8,9,11,12].includes(n) && !cleanUI) ok=false;
  rows.push({id:'HP-'+String(n).padStart(2,'0'),requirement:titles[n-1],required:true,status:dependency?(ok?'PASS':'FAIL'):'NOT_RUN',reason:ok&&dependency?'Bukti aktual memenuhi pemeriksaan.':reason,evidence,...identity});
 }
 add(1,grid&&screen&&after.every(r=>sizes(r,'body',r.width<=768?18:20,r.width<=768?18:20)&&Object.values(r.roles).flat().every(e=>e.size>=16)&&sizes(r,'cta',18,18)&&sizes(r,'label',18,18)),match(ui),'Ukuran, screenshot atau cakupan matriks belum memenuhi kontrak.');
 add(2,grid&&after.every(r=>sizes(r,'h1',r.width<=768?36:56,r.width<=768?40:64)&&sizes(r,'h2',r.width<=768?28:36,r.width<=768?32:40)&&sizes(r,'h3',r.width<=768?22:24,r.width<=768?22:26)&&r.headings.filter(h=>h[0]==='H1').length===1&&r.headings.every(h=>h[1])),match(ui),'Hierarki atau matriks tidak lengkap.');
 add(3,pairs.size===4&&ui?.resize.every(r=>r.root===32&&r.roles.body.every(e=>e.size===40)&&fits(r))&&[1,1.25,1.5,1.75,2,4].every(f=>ui?.zoom.some(z=>z.actual===f&&fits(z))),match(ui),'Periksa ukuran root aktual, zoom native dan clipping.');
 add(4,grid&&after.every(fits)&&ui?.zoom.some(z=>z.actual===4&&z.width<=320&&fits(z)),match(ui),'Periksa scroll, clipping, overlap dan zoom 400%.');
 add(5,ui?.spacing.length===4&&new Set(ui.spacing.map(r=>r.lang+r.theme)).size===4&&ui.spacing.every(r=>r.width===320&&fits(r)&&Math.abs(parseFloat(r.spacingValues.letter)/parseFloat(r.spacingValues.size)-.12)<.001&&Math.abs(parseFloat(r.spacingValues.word)/parseFloat(r.spacingValues.size)-.16)<.001&&parseFloat(r.spacingValues.line)===1.5*parseFloat(r.spacingValues.size)&&parseFloat(r.spacingValues.paragraph)===2*parseFloat(r.spacingValues.size)),match(ui),'Periksa override dan geometri per bahasa dan tema.');
 add(6,grid&&after.every(r=>Object.values(r.roles).flat().every(e=>e.contrast>=((e.size>=24||(Number(e.weight)>=700&&e.size>=18.67))?3:4.5))&&r.boxes.every(b=>b.edge===null||b.edge>=3))&&ui?.contrastStates?.length>=4&&ui.contrastStates.every(s=>s.ratio>=3),match(ui),'Kontras teks, batas dan indikator fokus keadaan interaktif.');
 add(7,grid&&after.every(r=>r.boxes.length>=12&&r.boxes.every(b=>b.w>=44&&b.h>=44)),match(ui),'Seluruh bounding box kontrol primer harus mencapai 44 px.');
 add(8,ui?.keyboard?.some(e=>e.key==='skip'&&e.active==='main-landing')&&ui.keyboard.some(e=>e.active==='hero-title')&&ui.tabOrder?.length>=12&&ui.tabOrder.every(e=>e.visible&&e.focus),match(ui),'Urutan keyboard, indikator dan fokus kembali harus dibuktikan.');
 add(9,grid&&after.every(fits)&&['light','dark'].every(t=>ui?.themes?.some(r=>r.system===t&&r.actual===t&&r.pref==='system'&&r.lang==='en')),match(ui),'Matriks atau persistensi bahasa/tema sistem belum terbukti.');
 const [before,now]=doc?.cases??[];
 add(10,positive&&before.details.document.sourceSha256===now.details.document.sourceSha256&&before.readback.every(p=>now.readback.some(q=>q.name===p.name&&q.textSha256===p.textSha256&&q.pages===p.pages)),match(doc),'Sumber, halaman dan isi PDF kedua versi harus setara.');
 add(11,ui?.homeGuard===false&&ui?.studioGuard===true&&ui?.reading?.selectable&&ui?.reading?.context&&ui?.reading?.copied&&ui?.reading?.studioEditor,match(ui),'Periksa perilaku baca beranda dan editor Studio.');
 add(12,['sample','template'].every(a=>ui?.actions?.some(x=>x.action===a&&x.route==='#/workspace'))&&['id','en'].every(l=>ui?.actions?.some(x=>x.action==='guide'&&x.lang===l&&x.actual===l))&&positive,match(ui)&&match(doc),'Periksa CTA, panduan, pemulihan, dan ekspor.');
 add(13,['LOC-01','LOC-02','LOC-03','LOC-04','LOC-07'].every(id=>local.some(g=>g.id===id&&g.status==='PASS')),true,'Bukti offline, jaringan dan performa harus cocok pada kandidat.');
 if(rows[12].status==='FAIL')rows[12].status='BLOCKED';
 add(14,archiveVerified&&rehearsal.status==='PASS'&&legacy.length===24&&legacy.every(g=>g.status==='PASS')&&local.every(g=>!g.required||g.status==='PASS')&&rows.every(g=>g.status==='PASS'),true,'Menunggu gerbang wajib, rehearsal dan ekstraksi independen ZIP final.');
 if(rows[13].status==='FAIL')rows[13].status='BLOCKED';
 return rows;
}
