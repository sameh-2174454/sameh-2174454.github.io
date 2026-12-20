/* offline shell + asset cache for sameh-2174454.github.io */
const V='v2026-12-16-5';
const SHELL='shell-'+V, EXT='ext-'+V;
const OCR='ocr-v1';   /* OCR assets live in their own cache: a worker version bump never drops them */
const HTML_FILES=['./','./index.html','./papers.html','./sw.js'];
const LATE_FILES=['./papers2.html'];
const IMGS=['./pg-1.jpg','./pg-2.jpg','./pg-3.jpg','./pg-4.jpg','./pg-5.jpg'];
const STATE_URL=new URL('__offline.json',self.registration.scope).href;
const SYNC_HOST='folder-sync.sameh-sameh486-ss-8c3.workers.dev';
const TILES='tiles-v2';
const OCR_ASSETS=[
  'https://cdn.jsdelivr.net/npm/tesseract.js@v5.1.1/dist/tesseract.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js@v5.1.1/dist/worker.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@v5.1.1/tesseract-core-simd-lstm.wasm.js',
  'https://tessdata.projectnaptha.com/4.0.0/eng.traineddata.gz'
];
const OCR_STATE_KEY='/__ocr.json';
const TILE_CAP=1200;

async function putState(st){
  try{
    const c=await caches.open(SHELL);
    await c.put(STATE_URL,new Response(JSON.stringify(st),{headers:{'Content-Type':'application/json'}}));
  }catch(e){}
  try{
    const cs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    cs.forEach(function(cl){ try{ cl.postMessage({type:'OFFLINE_STATE',state:st}); }catch(e){} });
  }catch(e){}
}
async function readState(){
  try{ const c=await caches.open(SHELL); const r=await c.match(STATE_URL); if(r) return await r.json(); }catch(e){}
  return null;
}
async function grab(c,u){
  for(let i=0;i<3;i++){
    try{ const r=await fetch(u,{cache:'reload'}); if(r&&r.ok){ await c.put(u,r); return true; } }catch(e){}
    if(i<2) await new Promise(function(res){ setTimeout(res,1200*(i+1)); });
  }
  return false;
}

/* install: store the pages first so the app opens offline as early as possible.
   one file at a time, each with retries - a missing background never blocks the app */
self.addEventListener('install',function(e){
  e.waitUntil((async function(){
    await ensureHtml();
    await self.skipWaiting();
  })());
});

/* activate: take control straight away (so the next load is served from cache),
   then fill whatever is missing - backgrounds one at a time, with retries */
self.addEventListener('activate',function(e){
  e.waitUntil((async function(){
    const ks=await caches.keys();
    await Promise.all(ks.map(function(k){ if(k!==SHELL&&k!==EXT&&k!==TILES&&k!==OCR) return caches.delete(k); }));
    await self.clients.claim();
    await ensure();
  })());
});

let busy=false;
async function ensureHtml(){
  const c=await caches.open(SHELL);
  const st=(await readState())||{v:V,html:false,imgs:[false,false,false,false,false],done:false};
  st.v=V; st.imgs=st.imgs||[false,false,false,false,false];
  for(const u of HTML_FILES){
    if(await c.match(u)){ st.html=true; continue; }
    if(await grab(c,u)) st.html=true;
  }
  st.at=Date.now();
  await putState(st);
  return st;
}
async function ensure(){
  if(busy) return;
  busy=true;
  try{
    const st=await ensureHtml();
    const c=await caches.open(SHELL);
    for(const u of LATE_FILES){ if(!(await c.match(u))) await grab(c,u); }
    for(let i=0;i<IMGS.length;i++){
      if(await c.match(IMGS[i])){ st.imgs[i]=true; }
      else { st.imgs[i]=await grab(c,IMGS[i]); }
      st.done=st.imgs.every(Boolean); st.at=Date.now();
      await putState(st);
      if(!st.imgs[i]) await new Promise(function(r){ setTimeout(r,3000); });
    }
    st.done=st.imgs.every(Boolean);
    await putState(st);
  }catch(e){} finally{ busy=false; }
}

function isExt(u){ return u.hostname.indexOf('jsdelivr.net')>=0||u.hostname.indexOf('unpkg.com')>=0||u.hostname.indexOf('tessdata.projectnaptha.com')>=0||u.hostname.indexOf('cdnjs.cloudflare.com')>=0; }

self.addEventListener('fetch',function(e){
  const req=e.request;
  if(req.method!=='GET') return;
  let u; try{ u=new URL(req.url); }catch(err){ return; }
  if(u.hostname===SYNC_HOST) return;                    /* sync always goes to the network */

  /* map tiles: keep the ones he actually looked at, bounded, no bulk pre-download */
  if(u.hostname==='tile.openstreetmap.org'||u.hostname==='server.arcgisonline.com'){
    e.respondWith((async function(){
      const c=await caches.open(TILES);
      const hit=await c.match(req);
      if(hit) return hit;
      try{
        const r=await fetch(req);
        if(r&&(r.ok||r.type==='opaque')) await c.put(req,r.clone());
        try{
          const keys=await c.keys();
          for(let i=0;i<keys.length-TILE_CAP;i++) await c.delete(keys[i]);
        }catch(err){}
        return r;
      }catch(err){ return Response.error(); }
    })());
    return;
  }
  if(u.protocol!=='http:'&&u.protocol!=='https:') return;

  /* navigations: network first, cache as fallback, so a new build is picked up while online */
  if(req.mode==='navigate'){
    e.respondWith((async function(){
      const c=await caches.open(SHELL);
      try{
        const r=await fetch(req,{cache:'no-store'});
        if(r&&r.ok){ c.put(req,r.clone()); return r; }
        const hit=await c.match(req,{ignoreSearch:true});
        if(hit) return hit;
        return r;
      }catch(err){
        const hit=await c.match(req,{ignoreSearch:true});
        if(hit) return hit;
        /* papers2.html is the same app as papers.html: if it was not cached yet, open the other one */
        if(/papers2\.html$/.test(u.pathname)){ const alt=await c.match('./papers.html'); if(alt) return alt; }
        return (await c.match('./index.html')) || Response.error();
      }
    })());
    return;
  }

  /* third-party libraries and OCR data: cache first, fill on first use */
  if(isExt(u)){
    e.respondWith((async function(){
      const c=await caches.open(OCR);
      const hit=await c.match(req);
      if(hit) return hit;
      try{
        const r=await fetch(req);
        if(r&&(r.ok||r.type==='opaque')) c.put(req,r.clone());
        return r;
      }catch(err){ return hit||Response.error(); }
    })());
    return;
  }

  /* same-origin assets: cache first, refresh in the background */
  if(u.origin===self.location.origin){
    e.respondWith((async function(){
      const c=await caches.open(SHELL);
      const hit=await c.match(req,{ignoreSearch:false});
      const net=fetch(req).then(function(r){ if(r&&r.ok) c.put(req,r.clone()); return r; }).catch(function(){ return null; });
      if(hit){ net.catch(function(){}); return hit; }
      const r=await net;
      return r|| (await c.match(req,{ignoreSearch:true})) || Response.error();
    })());
  }
});

let ocrBusy=false;
async function ocrState(){
  try{ const c=await caches.open(OCR); const r=await c.match(OCR_STATE_KEY); if(r) return await r.json(); }catch(e){}
  return null;
}
async function putOcrState(st){
  try{ const c=await caches.open(OCR); await c.put(OCR_STATE_KEY,new Response(JSON.stringify(st),{headers:{'Content-Type':'application/json'}})); }catch(e){}
  try{
    const cs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    cs.forEach(function(cl){ try{ cl.postMessage({type:'OCR_STATE',state:st}); }catch(e){} });
  }catch(e){}
}
async function prepareOcr(){
  if(ocrBusy) return;
  ocrBusy=true;
  try{
    const c=await caches.open(OCR);
    let st=(await ocrState())||{v:1,files:{}};
    st.files=st.files||{};
    let done=0;
    const total=OCR_ASSETS.length;
    for(const u of OCR_ASSETS){
      if((st.files[u]&&st.files[u].ok)||(await c.match(u))){ st.files[u]={ok:true,size:(st.files[u]&&st.files[u].size)||0}; done++; continue; }
      let ok=false,size=0;
      for(let i=0;i<3;i++){
        try{ const r=await fetch(u,{cache:'reload'}); if(r&&r.ok){ size=Number(r.headers.get('content-length')||0); await c.put(u,r); ok=true; break; } }catch(e){}
        await new Promise(function(x){ setTimeout(x,1500*(i+1)); });
      }
      st.files[u]={ok:ok,size:size};
      if(ok) done++;
      st.done=Object.keys(st.files).filter(function(k){return st.files[k].ok}).length>=total;
      st.at=Date.now();
      await putOcrState(st);
      if(!ok) await new Promise(function(x){ setTimeout(x,2500); });
    }
    st.done=OCR_ASSETS.every(function(u){ return st.files[u]&&st.files[u].ok; });
    st.at=Date.now();
    await putOcrState(st);
  }catch(e){} finally{ ocrBusy=false; }
}

self.addEventListener('message',function(e){
  const d=e.data||{};
  if(d.type==='VERSION'&&e.source) e.source.postMessage({type:'VERSION',version:V});
  if(d.type==='ENSURE'&&e.source){ e.waitUntil(ensure()); }
  if(d.type==='PREPARE_OCR'&&e.source){ e.waitUntil(prepareOcr()); }
  if(d.type==='OCR_STATE?'&&e.source){ (async function(){ const st=await ocrState(); try{ e.source.postMessage({type:'OCR_STATE',state:st}); }catch(err){} })(); }
  if(d.type==='OFFLINE_STATE?'&&e.source){
    (async function(){
      const st=await readState();
      try{ e.source.postMessage({type:'OFFLINE_STATE',state:st}); }catch(err){}
    })();
  }
  if(d.type==='MANIFEST'&&e.source){
    (async function(){
      const out={version:V,shell:[],ext:[]};
      const s=await caches.open(SHELL);
      for(const r of await s.keys()) out.shell.push([r.url,((await s.match(r))||{headers:new Headers()}).headers.get('content-length')||'']);
      const x=await caches.open(EXT);
      for(const r of await x.keys()) out.ext.push(r.url);
      e.source.postMessage({type:'MANIFEST',data:out});
    })();
  }
});
