import {createRequire} from 'node:module';
import {resolve,join,extname} from 'node:path';
import {readFileSync,readdirSync,writeFileSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
const core=resolve('studio-source'),req=createRequire(core+'/package.json'),puppet=req('puppeteer-core'),out=process.argv[2];
mkdirSync(out,{recursive:true});
const assets=core+'/dist/assets';
const chunk=readdirSync(assets).find(n=>/^joined-print-[\w-]+\.js$/.test(n));
const sha=data=>createHash('sha256').update(data).digest('hex');
const server=createServer((request,response)=>{
  const name=new URL(request.url,'http://localhost').pathname;
  if(name==='/')return response.end('<html><body></body></html>');
  const file='/studio/assets/';
  if(!name.startsWith(file)||!/^[-\w.]+$/.test(name.slice(file.length))){response.writeHead(404);return response.end();}
  try{const d=readFileSync(join(assets,name.slice(file.length)));response.setHeader('Content-Type',extname(name)==='.js'?'application/javascript':'application/octet-stream');response.end(d);}catch{response.writeHead(404);response.end();}
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const file=readdirSync(core+'/node_modules/@fontsource/noto-emoji/files').find(n=>n.match(/-emoji-400-normal.woff2$/));
const font=readFileSync(core+'/node_modules/@fontsource/noto-emoji/files/'+file).toString('base64');
const examples=['👩‍💻','👨‍💻','👩‍🚀','👨‍👩‍👧‍👦','👩‍👩‍👧','👩🏽‍💻','👩‍🔬','👨‍🚒','👩‍⚕️','👩‍🦯','🏳️‍🌈','👩‍⚕','👩‍❤️‍👩','👨‍👨‍👧‍👧','👨‍👦','🧑‍💻'];
const facts=[];
try{
for(const name of ['firefox','chrome']){
 const b=await puppet.launch(name==='firefox'?{browser:'firefox',executablePath:process.env.PF_FIREFOX,headless:true}:{executablePath:process.env.PF_CHROME,headless:true,args:['--no-sandbox']});
 try{
 const p=await b.newPage();
 const html='<style>@font-face{font-family:E;src:url(data:font/woff2;base64,'+font+')}@page{size:400px 700px;margin:0}html,body{margin:0}div{height:40px;line-height:40px;font-family:E;font-size:32px}</style><article>'+examples.map(k=>'<div>'+k+'</div>').join('')+'</article>';
 await p.goto('http://127.0.0.1:'+server.address().port+'/');await p.setContent(html);await p.evaluate(()=>document.fonts.ready);
 writeFileSync(out+'/original-'+name+'.pdf',await p.pdf({preferCSSPageSize:true,printBackground:true}));
 const data=await p.evaluate(async path=>{const module=await import(path);const t=document.createElement('template'),article=document.querySelector('article');t.innerHTML=article.innerHTML;
 const r=await module.embedJoinedPrintFonts(t.content);
 article.replaceChildren(t.content);const style=document.createElement('style');style.textContent=r.css;document.head.append(style);
 await Promise.all([...document.fonts].map(f=>f.load()));await document.fonts.ready;
 return {families:r.fonts.map(x=>x.family),lines:[...article.children].map(x=>({text:x.textContent,styled:!!x.firstElementChild,rect:x.firstElementChild?.getBoundingClientRect().width}))};},'/studio/assets/'+chunk);
 writeFileSync(out+'/repaired-'+name+'.pdf',await p.pdf({preferCSSPageSize:true,printBackground:true}));data.version=await b.version();facts.push(data);
 }finally{await b.close()}
}
}finally{server.close();}
const fingerprint=JSON.parse(readFileSync(core+'/dist.build-manifest.json'));
writeFileSync(out+'/cases.json',JSON.stringify({examples,facts,fingerprint,chunk,chunkSha256:sha(readFileSync(join(assets,chunk)))},null,2));
