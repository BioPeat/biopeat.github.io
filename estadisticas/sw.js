const CACHE='estadisticas-v12.3-20261229r3';
const CORE=['./','./index.html','./styles.css?v=20261229r3','./styles-extra.css?v=20261229r3','./app.js?v=20261229r3','./app-extra.js?v=20261229r3','./config.js?v=12.3','./manifest.json?v=12.7'];
const OPTIONAL=['./acta-pdf.js?v=20261229r3','./qr.js?v=12.3','./assets/jszip.min.js','./instalar.html','./landing/equipo.webp','./assets/icon-192.png?v=12.4','./assets/icon-512.png?v=12.4','./assets/icon-maskable-512.png?v=12.4'];
const SHARE_CACHE='estadisticas-shared-files';
const STATIC_RE=/\.(css|js|png|webp|svg|json|woff2?)$/i;
let _cacheP=null;
const openCache=()=>_cacheP||(_cacheP=caches.open(CACHE).catch(err=>{_cacheP=null;throw err;}));
self.addEventListener('install',e=>e.waitUntil(openCache().then(c=>c.addAll(CORE.map(u=>new Request(u,{cache:'reload'}))).then(()=>Promise.allSettled(OPTIONAL.slice(0,3).map(a=>c.add(a))))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('estadisticas-')&&k!==CACHE&&k!==SHARE_CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('message',e=>{if(e.data==='SKIP_WAITING')self.skipWaiting();});
self.addEventListener('fetch',e=>{
  const req=e.request;const url=new URL(req.url);
  if(req.method==='POST'&&url.origin===self.location.origin&&url.searchParams.get('share-target')==='1'){
    e.respondWith((async()=>{
      try{
        const fd=await req.formData(),files=fd.getAll('acta').filter(f=>f&&typeof f.arrayBuffer==='function');
        if(files.length){
          const sc=await caches.open(SHARE_CACHE),prev=await sc.keys();
          await Promise.all(prev.map(k=>sc.delete(k)));
          for(let i=0;i<files.length;i++){
            const f=files[i],buf=await f.arrayBuffer(),name=encodeURIComponent(f.name||`acta-${i}.pdf`);
            await sc.put(`./__shared__/${i}?name=${name}`,new Response(buf,{headers:{'Content-Type':f.type||'application/octet-stream','X-File-Name':name}}));
          }
          return Response.redirect('./?shared-acta=1',303);
        }
      }catch(_){}
      return Response.redirect('./',303);
    })());
    return;
  }
  if(req.method!=='GET')return;
  if(url.origin!==self.location.origin||url.pathname.startsWith('/api/')||url.pathname.endsWith('.mp4'))return;
  const cacheable=!url.searchParams.has('token');
  const putSafe=res=>{if(cacheable&&res&&res.status===200&&res.type==='basic'){const copy=res.clone();openCache().then(c=>c.put(req,copy)).catch(()=>{});}return res;};
  if(req.mode!=='navigate'&&STATIC_RE.test(url.pathname)){
    e.respondWith(caches.match(req).then(cached=>{
      const net=fetch(req).then(putSafe).catch(()=>cached||Response.error());
      if(cached){e.waitUntil(net.catch(()=>{}));return cached;}
      return net;
    }));
    return;
  }
  const fallback=req.mode==='navigate'?'./index.html':req;
  e.respondWith(fetch(req,{cache:'no-cache'}).then(putSafe).catch(async()=>await caches.match(req)||await caches.match(fallback)||Response.error()));
});
