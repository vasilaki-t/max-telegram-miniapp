"use strict";
const el=(id)=>document.getElementById(id);
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
let access="", demo=false, peer="", rows=[], older=false, dialogs=[], phase="", busy=false, booted=false;
let apiOrigin=location.origin;
let chatSeq=0,lastList=0,lastPref=0,blockedUntil=0,bg=false,notifying=false;
const drafts=new Map(), pending=new Map();
const pictureCache=new Map(), pictureJobs=new Map();
let pictureWorker=false,pictureEpoch=0,pictureController=null,pictureRetry=0,pictureBlockedUntil=0;
const dateFormat=new Intl.DateTimeFormat("ru-RU",{hour:"2-digit",minute:"2-digit"});
const show=(id,on)=>{el(id).hidden=!on;};
function notice(text=""){el("banner").textContent=text;show("banner",!!text);}
function apiUrl(path){return apiOrigin+"/api/"+path;}
function apiCredentials(){return apiOrigin===location.origin?"same-origin":"omit";}
function launchData(){
  const bridge=globalThis.WebApp?.initData;
  if(typeof bridge==="string"&&bridge)return bridge;
  function fromHash(hash){
    const values=new URLSearchParams(hash.replace(/^#/,"")).getAll("WebAppData");
    return values.length===1?values[0]:"";
  }
  const current=fromHash(location.hash);
  if(current)return current;
  try{
    const navigation=performance.getEntriesByType("navigation")[0];
    return navigation?fromHash(new URL(navigation.name).hash):"";
  }catch{return "";}
}
function showMaxLaunch(){
  const link=el("open-in-max");
  if(!link?.getAttribute("href"))return false;
  notice();booted=false;
  show("workspace",false);show("gate",true);show("link",false);show("retry-load",false);
  if(el("direct-load"))show("direct-load",false);
  el("gate-title").textContent="Откройте приложение в MAX";
  el("gate-copy").textContent="Чтобы войти, запустите мини-приложение из своего бота MAX.";
  show("open-in-max",true);
  return true;
}
function timeoutSignal(ms){
  if(typeof AbortSignal.timeout==="function")return AbortSignal.timeout(ms);
  const controller=new AbortController();setTimeout(()=>controller.abort(),ms);return controller.signal;
}
async function configureApi(){
  const link=document.querySelector('meta[name="api-origin-config"]');
  if(!link)return;
  const configUrl=new URL(link.content,location.href);configUrl.searchParams.set("v",String(Date.now()));
  const response=await fetch(configUrl.href,{cache:"no-store",credentials:"omit",signal:timeoutSignal(15000)});
  if(!response.ok)throw new Error("Сервер Telegram временно недоступен. Откройте приложение позже.");
  const config=await response.json(), candidate=new URL(config.apiOrigin);
  if(candidate.protocol!=="https:"||!candidate.hostname.endsWith(".trycloudflare.com")||candidate.origin!==config.apiOrigin)
    throw new Error("Не удалось проверить адрес сервера Telegram.");
  apiOrigin=candidate.origin;
}
async function api(path,method="GET",data){
  const hdr={Accept:"application/json"};
  if(access)hdr.Authorization="Bearer "+access;
  if(method==="POST")hdr["Content-Type"]="application/json";
  let r;
  try{r=await fetch(apiUrl(path),{method,headers:hdr,credentials:apiCredentials(),cache:"no-store",signal:timeoutSignal(28000),...(method==="POST"?{body:JSON.stringify(data??{})}:{})});}
  catch{throw new Error("Не удалось связаться с сервером Telegram. Попробуйте ещё раз.");}
  if(!r.ok){
    let msg="Не удалось выполнить запрос.";
    try{msg=(await r.json()).detail??msg;}catch{}
    const retry=r.headers.get("Retry-After");
    const e=new Error(typeof msg==="string"?msg:"Проверьте данные запроса.");
    e.status=r.status;e.retry=Number(retry)||0;throw e;
  }
  return r.json();
}
function handle(e){
  if(e.status===401 && booted){booted=false;access="";reset();gate({phase:"idle"});el("link").disabled=true;}
  if(e.status===429 && e.retry)blockedUntil=Date.now()+e.retry*1000;
  notice(e.message);
}
function gate(data){
  phase=data.phase;
  const linked=phase==="linked", qr=phase==="qr", password=phase==="password";
  show("workspace",linked);show("gate",!linked);show("unlink",linked&&!demo);
  if(!linked)show("notify",false);
  show("qr-panel",qr);show("password-panel",password);show("cancel",qr||password);show("link",!linked&&!qr&&!password);
  el("link").disabled=!booted||phase==="other";
  el("link").textContent=demo?"Открыть демочаты":phase==="expired"||phase==="failed"?"Получить новый QR":"Показать QR-код";
  el("gate-title").textContent=demo?"Попробуйте клиент":password?"Двухэтапная проверка":"Подключите Telegram";
  if(demo)el("gate-copy").textContent="Здесь только вымышленные чаты. Вход в Telegram и отправка наружу отключены.";
  else if(phase==="other")el("gate-copy").textContent="Подключение уже идёт в другом окне.";
  else el("gate-copy").textContent="Сообщения отправляются в ваш Telegram. Они не пересылаются в чаты MAX.";
  if(qr&&typeof data.qr==="string"&&data.qr.startsWith("data:image/png;base64,")){
    if(el("qr").getAttribute("src")!==data.qr)el("qr").src=data.qr;
    el("expiry").textContent="Код действует ещё "+data.seconds+" с";
  }else el("qr").removeAttribute("src");
  if(!password)el("password").value="";
}
function route(id){return "dialogs/"+encodeURIComponent(id);}
const pictureObserver=typeof IntersectionObserver==="function"?new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting)queuePicture(entry.target);
},{rootMargin:"100px"}):null;

function showPicture(target,url){
  if(!url||!target.isConnected)return;
  const img=target.querySelector("img");
  img.src=url;img.hidden=false;
  target.querySelector(".image-fallback").hidden=true;
}
function watchPicture(target,key,path){
  target.dataset.pictureKey=key;
  target.dataset.picturePath=path;
  if(pictureCache.has(key)){
    const url=pictureCache.get(key);
    if(url){const img=target.querySelector("img");img.src=url;img.hidden=false;target.querySelector(".image-fallback").hidden=true;}
  }else if(pictureObserver)pictureObserver.observe(target);
  else queueMicrotask(()=>queuePicture(target));
}
function forgetPictureNodes(root){
  if(pictureObserver)for(const n of root.querySelectorAll("[data-picture-key]"))pictureObserver.unobserve(n);
}
function queuePicture(target){
  pictureObserver?.unobserve(target);
  const key=target.dataset.pictureKey;
  if(pictureCache.has(key)){showPicture(target,pictureCache.get(key));return;}
  let job=pictureJobs.get(key);
  if(!job){job={path:target.dataset.picturePath,targets:new Set()};pictureJobs.set(key,job);}
  job.targets.add(target);
  void processPictures();
}
function savePicture(key,url){
  pictureCache.set(key,url);
  while(pictureCache.size>240){
    const oldest=pictureCache.keys().next().value, oldUrl=pictureCache.get(oldest);
    if(oldUrl)URL.revokeObjectURL(oldUrl);
    pictureCache.delete(oldest);
  }
}
async function processPictures(){
  if(pictureWorker||Date.now()<pictureBlockedUntil)return;
  pictureWorker=true;
  try{
    while(pictureJobs.size){
      const [key,job]=pictureJobs.entries().next().value;
      if(!Array.from(job.targets).some(target=>target.isConnected&&target.getClientRects().length)){
        pictureJobs.delete(key);continue;
      }
      const epoch=pictureEpoch,controller=new AbortController();pictureController=controller;
      const timer=setTimeout(()=>controller.abort(),25000);
      try{
        const headers=access?{Authorization:"Bearer "+access}:{};
        const r=await fetch(apiUrl(job.path),{headers,credentials:apiCredentials(),cache:"no-store",signal:controller.signal});
        if(epoch!==pictureEpoch)continue;
        if(r.status===429){
          pictureBlockedUntil=Date.now()+Math.max(5,Number(r.headers.get("Retry-After"))||60)*1000;
          clearTimeout(pictureRetry);pictureRetry=setTimeout(()=>void processPictures(),pictureBlockedUntil-Date.now()+100);
          break;
        }
        if(r.status===404||r.status===422)savePicture(key,null);
        else if(r.ok&&r.headers.get("Content-Type")?.startsWith("image/jpeg")){
          const blob=await r.blob();
          if(epoch!==pictureEpoch)continue;
          const url=URL.createObjectURL(blob);savePicture(key,url);
          for(const target of job.targets)showPicture(target,url);
        }
      }catch{}finally{
        clearTimeout(timer);pictureController=null;
        if(pictureJobs.get(key)===job)pictureJobs.delete(key);
      }
    }
  }finally{pictureWorker=false;}
}
function clearPictures(){
  pictureEpoch++;pictureController?.abort();clearTimeout(pictureRetry);pictureBlockedUntil=0;
  pictureJobs.clear();
  for(const url of pictureCache.values())if(url)URL.revokeObjectURL(url);
  pictureCache.clear();
}
function avatar(d){
  const initials=d.title.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join("").toLocaleUpperCase("ru")||"?";
  const wrap=node("span",undefined,"avatar");wrap.setAttribute("aria-hidden","true");
  const label=node("span",initials,"image-fallback"), img=node("img");img.alt="";img.hidden=true;
  wrap.append(label,img);
  if(d.avatar_id)watchPicture(wrap,"avatar:"+d.id+":"+d.avatar_id,route(d.id)+"/avatar");
  return wrap;
}
function roomAvatar(d){
  const mount=el("room-avatar");forgetPictureNodes(mount);mount.replaceChildren();
  if(d)mount.append(avatar(d));
  mount.hidden=!d;
}
function photoPreview(m){
  const wrap=node("div",undefined,"photo-preview"),img=node("img");img.alt="Фото из Telegram";img.hidden=true;
  wrap.append(node("span","Фото","image-fallback"),img);
  watchPicture(wrap,"photo:"+peer+":"+m.id+":"+m.media.image_id,route(peer)+"/photo/"+m.id);
  return wrap;
}
function renderDialogs(){
  const term=el("search").value.toLocaleLowerCase("ru");
  const root=el("dialogs");
  const list=dialogs.filter(d=>!term||d.title.toLocaleLowerCase("ru").includes(term));
  forgetPictureNodes(root);root.replaceChildren();
  for(const d of list){
    const li=node("li"), btn=node("button");
    btn.type="button";btn.dataset.peer=d.id;btn.setAttribute("aria-current",String(d.id===peer));
    btn.append(avatar(d),node("strong",d.title));
    if(d.unread>0)btn.append(node("small",String(d.unread),"badge"));
    btn.append(node("span",d.preview||"Нет текста","dialog-preview"));
    li.append(btn);root.append(li);
  }
  if(!list.length)root.append(node("li",term?"Ничего не найдено":"Нет недавних диалогов","fine"));
}
async function listDialogs(){
  dialogs=(await api("dialogs")).dialogs;lastList=Date.now();renderDialogs();
  if(peer)roomAvatar(dialogs.find(d=>d.id===peer));
}
function renderMessages({anchor=false,forceBottom=false}={}){
  const rail=el("timeline"), root=el("messages"), pos=rail.scrollTop, height=rail.scrollHeight;
  const wasBottom=height-pos-rail.clientHeight<65;
  forgetPictureNodes(root);root.replaceChildren();
  for(const m of rows){
    const entry=node("li",undefined,m.out?"mine":"");
    if(m.media?.image_id)entry.append(photoPreview(m));
    if(m.text)entry.append(node("div",m.text));
    if(m.media){
      const name=m.media.label||"Вложение";
      if(m.media.download){
        const b=node("button","↓ "+name,"quiet");b.type="button";b.dataset.file=String(m.id);entry.append(b);
      }else entry.append(node("small",name+" · просмотр в Telegram"));
    }
    const time=m.at?dateFormat.format(new Date(m.at)):"";
    entry.append(node("small",[m.out?"Вы":m.sender_name||"",time].filter(Boolean).join(" · ")));root.append(entry);
  }
  el("blank").textContent=peer?"Нет сообщений":"Откройте диалог, чтобы увидеть историю.";
  show("blank",!rows.length);show("older",!!peer&&older);
  rail.scrollTop=anchor?pos+rail.scrollHeight-height:(forceBottom||wasBottom?rail.scrollHeight:pos);
}
function mergeRows(items){
  const map=new Map(rows.map(m=>[m.id,m]));
  for(const m of items)map.set(m.id,m);
  rows=Array.from(map.values()).sort((a,b)=>a.id-b.id).slice(-240);
}
async function history(kind="latest"){
  const seq=chatSeq,id=peer;
  if(!id)return;
  const first=kind==="older"&&rows.length?rows[0].id:0;
  if(kind==="older"&&rows.length>=240){
    notice("Загружено 240 сообщений. Более раннюю историю откройте в Telegram.");
    return;
  }
  const data=await api(route(id)+"/history"+(first?"?before="+first:""));
  if(seq!==chatSeq||id!==peer)return;
  if(kind==="open"||kind==="older"||!rows.length)older=data.older;
  if(kind==="latest" && rows.length && data.messages.length){
    const firstRecent=data.messages[0].id,lastRecent=data.messages.at(-1).id,have=new Set(data.messages.map(x=>x.id));
    rows=rows.filter(m=>m.id<firstRecent||m.id>lastRecent||have.has(m.id));
  }
  mergeRows(data.messages);
  renderMessages({anchor:kind==="older",forceBottom:kind==="open"});
}
async function select(id){
  if(phase!=="linked")return;
  const d=dialogs.find(x=>x.id===id);if(!d)return;
  if(peer)drafts.set(peer,el("write").value);
  peer=id;chatSeq++;rows=[];older=false;notice();
  el("room-name").textContent=d.title;roomAvatar(d);el("write").value=drafts.get(id)||"";
  show("composer",true);el("workspace").classList.add("show-chat");renderDialogs();renderMessages();
  try{await history("open");}catch(e){handle(e);}
}
function back(){
  if(peer)drafts.set(peer,el("write").value);
  peer="";chatSeq++;rows=[];older=false;
  el("workspace").classList.remove("show-chat");el("room-name").textContent="Выберите чат";roomAvatar(null);show("composer",false);renderMessages();renderDialogs();
}
function reset(){dialogs=[];back();clearPictures();drafts.clear();pending.clear();el("search").value="";renderDialogs();}
async function showNotifications(){
  if(demo||phase!=="linked")return;
  const p=await api("telegram/notifications");
  lastPref=Date.now();notifying=p.enabled;show("notify",p.available);
  el("notify").setAttribute("aria-pressed",String(p.enabled));
  el("notify").title=p.last==="error"?"Последнее уведомление MAX не принял. Проверьте настройки бота.":p.enabled?"Уведомления в MAX включены":"Уведомления в MAX выключены";
}
async function refreshState(){
  const state=await api("telegram/status");
  const before=phase;gate(state);
  if(state.phase==="linked"&&before!=="linked"){await listDialogs();await showNotifications();}
}
async function boot(){
  if(location.protocol!=="https:"&&location.hostname==="max.vasilaki.ru"){
    location.replace("https://vasilaki-t.github.io/max-telegram-direct/"+location.hash);return;
  }
  notice();show("retry-load",false);if(el("direct-load"))show("direct-load",false);el("link").disabled=true;
  if(el("open-in-max"))show("open-in-max",false);
  const init=launchData();
  if(!access&&!init&&showMaxLaunch())return;
  try{
    await configureApi();
    demo=(await api("mode")).demo;
    if(access){await api("web/session");}
    else if(!demo&&!init){
      try{await api("web/session");}catch(e){gate({phase:"idle"});el("gate-copy").textContent="Откройте приложение из подключённого бота MAX.";throw e;}
    }else{
      const auth=await api("auth","POST",{init_data:demo?"":init});access=auth.access;
    }
    if(init && location.hash)try{historyReplace();}catch{}
    booted=true;el("subtitle").textContent=demo?"Демо · без реальных сообщений":"Ваши чаты · приватный пилот";
    await refreshState();
  }catch(e){
    if(e.status===401)access="";
    booted=false;el("link").disabled=true;el("link").textContent="Вход недоступен";
    show("retry-load",true);
    if(el("direct-load"))show("direct-load",apiOrigin!==location.origin&&!access);
    handle(e);
  }
}
function historyReplace(){globalThis.history.replaceState(null,"",location.pathname+location.search);}
el("retry-load").addEventListener("click",()=>void boot());
el("direct-load")?.addEventListener("click",()=>{
  if(apiOrigin===location.origin)return;
  const launch=new URLSearchParams(location.hash.slice(1));
  if(!launch.get("WebAppData")){const data=launchData();if(data)launch.set("WebAppData",data);}
  if(!launch.get("WebAppData")){notice("Закройте приложение и откройте его заново из MAX.");return;}
  const target=new URL(apiOrigin);target.hash=launch.toString();location.replace(target.href);
});
el("link").addEventListener("click",async()=>{
  if(busy||!booted)return;busy=true;notice();el("link").disabled=true;
  try{gate(await api("telegram/qr","POST"));if(phase==="linked"){await listDialogs();await showNotifications();}}
  catch(e){handle(e);}
  finally{busy=false;el("link").disabled=!booted||phase==="other";}
});
el("password-panel").addEventListener("submit",async e=>{
  e.preventDefault();if(busy)return;busy=true;notice();
  const input=el("password"), password=input.value;input.value="";
  try{gate(await api("telegram/password","POST",{password}));await listDialogs();await showNotifications();}
  catch(err){handle(err);}finally{busy=false;}
});
el("cancel").addEventListener("click",async()=>{
  if(busy)return;busy=true;
  try{gate(await api("telegram/cancel","POST"));notice();}catch(e){handle(e);}finally{busy=false;}
});
el("notify").addEventListener("click",async()=>{
  if(busy||demo||phase!=="linked")return;
  const enable=!notifying;
  if(enable&&!confirm("Бот MAX будет присылать только «В Telegram есть новое сообщение», без авторов, чатов и текста. Включить?"))return;
  busy=true;
  try{
    await api("telegram/notifications","POST",{enabled:enable});
    await showNotifications();
    notice(enable?"Уведомления включены. Проверьте, что чат бота MAX открыт.":"Уведомления выключены.");
  }catch(e){handle(e);}finally{busy=false;}
});
el("unlink").addEventListener("click",async()=>{
  if(busy||!confirm("Отозвать Telegram-сеанс этого мини-аппа? Остальные устройства сохранятся."))return;
  busy=true;
  try{gate(await api("telegram/logout","POST"));booted=false;access="";reset();el("link").disabled=true;notice("Сеанс отключён. Для входа снова откройте мини‑апп из MAX.");}
  catch(e){handle(e);}finally{busy=false;}
});
el("dialogs").addEventListener("click",e=>{const btn=e.target.closest("[data-peer]");if(btn)void select(btn.dataset.peer);});
el("search").addEventListener("input",renderDialogs);
el("back").addEventListener("click",back);
el("older").addEventListener("click",async()=>{
  const b=el("older");if(b.disabled)return;b.disabled=true;
  try{await history("older");}catch(e){handle(e);}finally{b.disabled=false;}
});
el("composer").addEventListener("submit",async e=>{
  e.preventDefault();if(!peer||busy)return;
  const id=peer,text=el("write").value;
  if(!text.trim())return;
  busy=true; el("send").disabled=true; notice();
  const prior=pending.get(id);
  const requestId=prior?.text===text?prior.key:crypto.randomUUID();
  pending.set(id,{text,key:requestId});
  try{
    await api(route(id)+"/send","POST",{text,request_id:requestId});
    pending.delete(id);drafts.delete(id);
    if(peer===id&&el("write").value===text)el("write").value="";
    await history();
  }
  catch(err){handle(err);}
  finally{busy=false;el("send").disabled=false;}
});
el("messages").addEventListener("click",async(e)=>{
  const b=e.target.closest("[data-file]");if(!b||!peer||b.disabled)return;
  b.disabled=true;
  try{
    const headers=access?{Authorization:"Bearer "+access}:{};
    const r=await fetch(apiUrl(route(peer)+"/file/"+b.dataset.file),{headers,credentials:apiCredentials(),signal:timeoutSignal(25000)});
    if(!r.ok)throw new Error("Не удалось скачать вложение.");
    const blob=await r.blob(), url=URL.createObjectURL(blob), a=node("a");
    a.href=url;a.download=r.headers.get("Content-Disposition")?.match(/filename="([A-Za-z0-9._-]+)"/)?.[1]||"telegram.bin";
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);
  }catch(err){handle(err);}finally{b.disabled=false;}
});
setInterval(async()=>{
  if(!booted||busy||bg||document.hidden||Date.now()<blockedUntil)return;
  bg=true;
  try{
    if(phase==="linked"){
      if(peer)await history();
      if(Date.now()-lastList>14000)await listDialogs();
      if(!demo&&Date.now()-lastPref>45000)await showNotifications();
    }else if(phase==="qr"||phase==="other")await refreshState();
  }catch(e){handle(e);}finally{bg=false;}
},4000);
void boot();
