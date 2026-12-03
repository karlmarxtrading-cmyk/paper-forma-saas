type Status = 'absent' | 'install' | 'check' | 'ready' | 'reopen' | 'waiting' | 'incomplete' | 'denied' | 'quota' | 'unsupported' | 'updateFailedReady';
type Answer = {ready:boolean; id:string; version:string; files:number; bytes:number; code?:string};

const labels = {
  title: ['Aplikasi luring', 'Offline application'],
  absent: ['Belum dipasang. Pasang saat terhubung untuk membuka kembali studio tanpa jaringan.', 'Not installed. Install while connected to reopen the studio offline.'],
  install: ['Mengunduh dan memeriksa berkas aplikasi…', 'Downloading and checking application files…'],
  check: ['Memeriksa integritas berkas…', 'Checking file integrity…'],
  ready: ['Siap luring', 'Ready offline'],
  reopen: ['Pemasangan terverifikasi. Buka kembali studio agar tab memakai aplikasi luring.', 'Installation verified. Reopen the studio to use the offline installation in this tab.'],
  waiting: ['Pembaruan terverifikasi menunggu. Simpan pekerjaan dan selesaikan cetak. Tutup seluruh tab PaperForma, lalu buka kembali.', 'Verified update waiting. Save your work and finish printing. Close all PaperForma tabs, then reopen.'],
  incomplete: ['Berkas luring hilang, rusak, atau unduhan gagal. Sambungkan kembali dan pilih Pasang / perbaiki.', 'Offline files are missing, damaged, or the download failed. Reconnect and select Install / repair.'],
  denied: ['Peramban menolak penyimpanan aplikasi. Izinkan penyimpanan situs lalu coba lagi.', 'The browser denied application storage. Allow site storage, then retry.'],
  quota: ['Ruang untuk aplikasi tidak cukup. Sediakan ruang dan coba lagi. Simpan cadangan proyek sebelum mengubah data situs.', 'Not enough space for the application. Free space and retry. Back up projects before changing site data.'],
  unsupported: ['Pemasangan luring memerlukan HTTPS atau localhost dan peramban dengan Service Worker serta Cache Storage.', 'Offline installation needs HTTPS or localhost and a browser with Service Worker and Cache Storage.'],
  updateFailedReady: ['Pembaruan gagal. Versi terpasang tetap terverifikasi untuk penggunaan luring. Periksa pembaruan saat terhubung.', 'Update failed. Your installed version is still verified for offline use. Check for updates when connected.'],
  installAction: ['Pasang / perbaiki', 'Install / repair'], checkAction: ['Periksa berkas', 'Verify files'], updateAction: ['Periksa pembaruan', 'Check for updates'],
};
const failure = (code?:string):Status => code === 'DENIED' ? 'denied' : code === 'QUOTA' ? 'quota' : 'incomplete';

function ask(worker: ServiceWorker, repair: boolean): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => { channel.port1.close(); reject(new Error('Verification timed out')); }, 120000);
    channel.port1.onmessage = event => { clearTimeout(timeout); channel.port1.close(); resolve(event.data); };
    worker.postMessage(repair ? 'pf-offline-repair' : 'pf-offline-verify',[channel.port2]);
  });
}

function installed(worker: ServiceWorker):Promise<void> {
  return new Promise((resolve,reject) => {
    const changed = () => {
      if (!['installed','activating','activated','redundant'].includes(worker.state)) return;
      worker.removeEventListener('statechange',changed);
      if (worker.state === 'redundant') reject(new Error('Install failed')); else resolve();
    };
    worker.addEventListener('statechange',changed); changed();
  });
}

export function initOfflineInstallation():void {
  const hosts = [...document.querySelectorAll<HTMLElement>('[data-offline-panel]')];
  if (!hosts.length) return;
  let status:Status = 'absent', active:Answer|undefined, registration:ServiceWorkerRegistration|undefined;
  let busy = false, lastFailure:string|undefined;
  const supported = window.isSecureContext && 'serviceWorker' in navigator && 'caches' in window;
  const panels = hosts.map(host => {
    const heading = document.createElement('h3'), message = document.createElement('p'), actions = document.createElement('div');
    message.setAttribute('role','status'); message.className = 'hint';
    const buttons = (['installAction','checkAction','updateAction'] as const).map(label => {
      const element = document.createElement('button'); element.type = 'button'; element.className = 'btn btn-secondary btn-sm';
      element.dataset.offlineAction = label;
      element.addEventListener('click',() => void operate(label));
      actions.append(element,' '); return {label,element};
    });
    host.append(heading,message,actions);
    return {host,heading,message,buttons};
  });
  function draw() {
    const lang = document.documentElement.lang === 'en' ? 1 : 0;
    for (const {host,heading,message,buttons} of panels) {
      heading.textContent = labels.title[lang];
      host.dataset.offlineState = status;
      message.textContent = labels[status][lang] + (active?.ready && ['ready','reopen','waiting'].includes(status) ?
        ' · '+active.version+' · '+active.files+' '+(lang?'files':'berkas')+' · '+(active.bytes/1048576).toFixed(1)+' MiB' : '');
      for (const {label,element} of buttons) {
        element.textContent = labels[label][lang]; element.disabled = busy || !supported;
        element.hidden = label === 'checkAction' || label === 'updateAction' ? !registration?.active : !!active?.ready && ['ready','reopen','waiting'].includes(status);
      }
    }
  }
  new MutationObserver(draw).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  function watch(reg:ServiceWorkerRegistration) {
    if (registration === reg) return;
    registration = reg;
    reg.addEventListener('updatefound',() => {
      const worker = reg.installing;
      if (worker) void installed(worker).then(() => { if (!busy) void operate('checkAction'); },() => { if (!busy) { status=failure(lastFailure); draw(); } });
    });
  }
  async function operate(action:'installAction'|'checkAction'|'updateAction') {
    if (busy || !supported) return;
    busy = true; lastFailure = undefined;
    status = action === 'installAction' ? 'install' : 'check'; draw();
    try {
      if (!registration?.active && !registration?.installing) {
        watch(await navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js',{scope:import.meta.env.BASE_URL,updateViaCache:'none'}));
      } else if (action === 'updateAction') await registration.update();
      if (registration?.installing) await installed(registration.installing);
      const reg = registration?.active ? registration : await navigator.serviceWorker.ready;
      watch(reg);
      if (!reg.active) throw new Error('No active worker');
      active = await ask(reg.active,action === 'installAction');
      if (!active.ready) status = failure(active.code);
      else if (reg.waiting) {
        const next = await ask(reg.waiting,false);
        status = next.ready ? 'waiting' : failure(next.code);
      } else status = navigator.serviceWorker.controller ? 'ready' : 'reopen';
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (action === 'updateAction' && registration?.active) {
        try { active = await ask(registration.active,false); } catch { active=undefined; }
      }
      status = action === 'updateAction' && active?.ready ? 'updateFailedReady' : name === 'SecurityError' || name === 'NotAllowedError' ? 'denied' : failure(lastFailure);
    } finally { busy = false; draw(); }
  }
  if (!supported) { status='unsupported'; draw(); return; }
  navigator.serviceWorker.addEventListener('message',event => {
    if (event.origin !== location.origin) return;
    if (event.data?.type === 'pf-offline-assets-missing') { active=undefined; status='incomplete'; draw(); return; }
    if (event.data?.type !== 'pf-offline-install-failed') return;
    lastFailure = event.data.code; if (!busy) { status = active?.ready ? 'updateFailedReady' : failure(lastFailure); draw(); }
  });
  draw();
  void navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL).then(reg => {
    if (reg && reg.scope === new URL(import.meta.env.BASE_URL, location.origin).href && !busy) { watch(reg); if (reg.active || reg.installing) void operate('checkAction'); }
  }).catch(() => { if (!busy) { status='denied'; draw(); } });
}
