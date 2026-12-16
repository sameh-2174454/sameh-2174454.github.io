/* offline shell + asset cache for sameh-2174454.github.io */
const V='v2026-12-16-3';
const SHELL='shell-'+V, EXT='ext-'+V;
const SHELL_FILES=['./','./index.html','./papers.html','./papers2.html','./pg-1.jpg','./pg-2.jpg','./pg-3.jpg','./pg-4.jpg','./pg-5.jpg'];
const SYNC_HOST='folder-sync.sameh-sameh486-ss-8c3.workers.dev';
const TILES='tiles-v1';
const TILE_CAP=600;

self.addEventListener('install',function(e){
  e.waitUntil((async function(){
    const c=await caches.open(SHELL);
    await Promise.all(SHELL_FILES.map(function(u){
      return fetch(u,{cache:'reload'}).then(function(r){ if(r&&r.ok) return c.put(u,r); }).catch(function(){});
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate',function(e){
  e.waitUntil((async function(){
    const ks=await caches.keys();
    await Promise.all(ks.map(function(k){ if(k!==SHELL&&k!==EXT&&k!==TILES) return caches.delete(k); }));
    await self.clients.claim();
  })());
});

function isExt(u){ return u.hostname.indexOf('jsdelivr.net')>=0||u.hostname.indexOf('unpkg.com')>=0||u.hostname.indexOf('tessdata.projectnaptha.com')>=0||u.hostname.indexOf('cdnjs.cloudflare.com')>=0; }

self.addEventListener('fetch',function(e){
  const req=e.request;
  if(req.method!=='GET') return;
  let u; try{ u=new URL(req.url); }catch(err){ return; }
  if(u.hostname===SYNC_HOST) return;                    /* sync always goes to the network */

  /* map tiles: keep the ones he actually looked at, bounded, no bulk pre-download */
  if(u.hostname==='tile.openstreetmap.org'){
    e.respondWith((async function(){
      const c=await caches.open(TILES);
      const hit=await c.match(req);
      if(hit) return hit;
      try{
        const r=await fetch(req,{mode:'no-cors'});
        if(r) await c.put(req,r.clone());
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
        return (await c.match(req,{ignoreSearch:true})) || (await c.match('./index.html')) || Response.error();
      }
    })());
    return;
  }

  /* third-party libraries and OCR data: cache first, fill on first use */
  if(isExt(u)){
    e.respondWith((async function(){
      const c=await caches.open(EXT);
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

self.addEventListener('message',function(e){
  const d=e.data||{};
  if(d.type==='VERSION'&&e.source) e.source.postMessage({type:'VERSION',version:V});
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
