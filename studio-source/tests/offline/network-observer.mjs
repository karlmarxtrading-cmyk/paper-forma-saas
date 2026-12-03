// Separate DevTools connection attaches before frames and workers start executing.
// It only records a synthetic fixture. Binary/data URL bodies are never saved.
import { createHash } from 'node:crypto';
const sha = data => createHash('sha256').update(data).digest('hex');
const safeUrl = raw => /^(?:blob|data):/.test(raw) ? raw.split(':')[0]+':'+sha(raw) : raw;
export async function observeNetwork(browser, capture, phase, offline = false, nestedWorkers = false) {
  const ws = new WebSocket(browser.wsEndpoint());
  await new Promise((resolve,reject) => {ws.onopen=resolve;ws.onerror=reject;});
  const sessions=new Map(), pending=new Map(), targets=new Map(), inflight=new Map();
  let next=0;
  function send(method,params={},sessionId) {
    const id=++next;
    return new Promise((resolve,reject) => {
      pending.set(id,{resolve,reject}); ws.send(JSON.stringify({id,method,params,...(sessionId ? {sessionId}: {})}));
    });
  }
  async function attach(id,info,parentSession) {
    sessions.set(id,info);
    const row={phase:phase(),id:info.targetId,type:info.type,url:safeUrl(info.url)}; targets.set(info.targetId,row);capture.targets.push(row);
    if(nestedWorkers)row.parentTargetId=sessions.get(parentSession)?.targetId??null;
    try {
      const enabling=send('Network.enable',{maxPostDataSize:1048576},id);
      // Chromium starts the worker runtime before it can acknowledge Network.enable.
      if (info.type.endsWith('worker')) void send('Runtime.runIfWaitingForDebugger',{},id).catch(()=>{});
      await enabling; row.networkEnabled=true;
      await send('Network.setCacheDisabled',{cacheDisabled:true},id);
      if (offline) {
        try { await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0},id); row.offlineEmulation=true; }
        catch (error) { row.offlineEmulationError=String(error); }
      }
      if (info.type === 'page' || info.type === 'iframe') await send('Page.enable',{},id);
    } catch (error) { row.networkError=String(error); }
    if (info.type==='page' || info.type==='iframe' || (nestedWorkers && info.type==='worker')) {
      try {await send('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:true,flatten:true,filter:[{type:'service_worker',exclude:true},{}]},id);} catch { /* closed target */ }
    }
    try {await send('Runtime.runIfWaitingForDebugger',{},id);} catch { /* already closed */ }
  }
  ws.onmessage = ({data}) => {
    const m=JSON.parse(data);
    if (m.id) { const p=pending.get(m.id); if(p){pending.delete(m.id);if(m.error)p.reject(new Error(m.error.message));else p.resolve(m.result);}return; }
    const {method,params:v,sessionId}=m;
    if(method==='Target.attachedToTarget'){void attach(v.sessionId,v.targetInfo,sessionId);return;}
    if(method==='Target.targetInfoChanged'){const t=targets.get(v.targetInfo.targetId);if(t)t.url=safeUrl(v.targetInfo.url);return;}
    const target=sessions.get(sessionId);
    if(!target)return;
    if (method==='Network.webSocketCreated' || method==='Network.webTransportCreated' ||
        method==='Network.directTCPSocketCreated' || method==='Network.directUDPSocketCreated') {
      capture.transports.push({phase:phase(),target:target.type,targetId:target.targetId,
        type:method.slice('Network.'.length),url:safeUrl(String(v.url||v.remoteAddr||v.remoteAddress||''))});
      return;
    }
    const rid=sessionId+':'+v.requestId;
    if(method==='Network.requestWillBeSent'){
      const req=v.request, row={phase:phase(),target:target.type,targetId:target.targetId,frameId:v.frameId||null,kind:v.type,url:safeUrl(req.url),method:req.method,hasBody:!!req.hasPostData,bodyBytes:(req.postData||'').length,markerInHeaders:capture.markers.some(x=>JSON.stringify(req.headers).includes(x)),markerInBody:capture.markers.some(x=>(req.postData||'').includes(x)),markerInHttpUrl:/^https?:/.test(req.url)&&capture.markers.some(x=>decodeURI(req.url).includes(x))};
      capture.requests.push(row); inflight.set(rid,row);
    }else if(method==='Network.responseReceived'){const row=inflight.get(rid);if(row){row.status=v.response.status;row.fromWorker=!!v.response.fromServiceWorker;row.diskCache=!!v.response.fromDiskCache;}}
    else if(method==='Network.loadingFailed'){const row=inflight.get(rid);if(row)row.failed=v.errorText;}
    else if(method==='Page.frameNavigated')capture.frames.push({phase:phase(),id:v.frame.id,parentId:v.frame.parentId||null,url:safeUrl(v.frame.url)});
  };
  const auto={autoAttach:true,waitForDebuggerOnStart:true,flatten:true};
  await send('Target.setDiscoverTargets',{discover:true});await send('Target.setAutoAttach',auto);
  return {async close(){try{await send('Target.setAutoAttach',{...auto,autoAttach:false,waitForDebuggerOnStart:false});}finally{ws.close();}}};
}
