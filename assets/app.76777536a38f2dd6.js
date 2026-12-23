"use strict";
const el=(id)=>document.getElementById(id);
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
let access="", demo=false, peer="", rows=[], older=false, dialogs=[], phase="", busy=false, booted=false;
let standaloneEnabled=false;
let apiOrigin=location.origin, accessOrigin="", sessionEpoch=0, booting=false;
let chatSeq=0,lastList=0,lastPref=0,blockedUntil=0,bg=false,notifying=false;
let unreadWhileBrowsing=0,dialogRenderKey="",roomAvatarKey="";
let historyTail=Promise.resolve(),historyController=null;
let messageMatches=[],messageMatch=null,lastRenderedDay="";
let dialogFilter="all";
let lastSync=0,syncProblem=false,syncManual=false;
let viewerKey=null;
const drafts=new Map(), pending=new Map();
const pictureCache=new Map(), pictureJobs=new Map();
let pictureWorker=false,pictureEpoch=0,pictureController=null,pictureRetry=0,pictureBlockedUntil=0;
const dateFormat=new Intl.DateTimeFormat("ru-RU",{hour:"2-digit",minute:"2-digit"});
const dayFormat=new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"long",year:"numeric"});
function localDay(d){
  return d&&!Number.isNaN(d.getTime())?[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-"):"";
}
function calendarLabel(d,now){
  if(localDay(d)===localDay(now))return "Сегодня";
  const yesterday=new Date(now.getFullYear(),now.getMonth(),now.getDate()-1);
  return localDay(d)===localDay(yesterday)?"Вчера":dayFormat.format(d);
}
const show=(id,on)=>{el(id).hidden=!on;};
function notice(text=""){el("banner").textContent=text;show("banner",!!text);}
function apiUrl(path){return apiOrigin+"/api/"+path;}
function apiCredentials(){return apiOrigin===location.origin?"same-origin":"omit";}
function staleRequest(){const e=new Error("Запрос относится к закрытому сеансу.");e.stale=true;return e;}
function checkSession(epoch,origin){if(epoch!==sessionEpoch||origin!==apiOrigin)throw staleRequest();}
function invalidateAuth(){
  sessionEpoch++;access="";accessOrigin="";booted=false;busy=false;bg=false;notifying=false;lastPref=0;lastList=0;blockedUntil=0;
  lastSync=0;syncProblem=false;syncManual=false;
  reset();gate({phase:"idle"});
}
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
  show("workspace",false);show("sync-bar",false);show("gate",true);show("link",false);show("retry-load",false);
  if(el("direct-load"))show("direct-load",false);
  el("gate-title").textContent="Вход в Telegram";
  el("gate-copy").textContent="Откройте Telegram напрямую или используйте MAX.";
  const direct=el("open-browser-client");
  const available=standaloneEnabled&&apiOrigin!==location.origin;
  if(available)direct.href=new URL("/",apiOrigin).href;else direct.removeAttribute("href");
  show("open-browser-client",available);
  el("standalone-status").textContent=available?"Вход в отдельный клиент на приватном сервере, без MAX.":"Отдельный вход без MAX ещё не включён на сервере.";
  show("standalone-status",true);
  show("open-in-max",true);show("open-web-max",true);show("browser-entry-help",true);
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
  if(candidate.protocol!=="https:"||(candidate.origin!=="https://max.vasilaki.ru"&&!candidate.hostname.endsWith(".trycloudflare.com"))||candidate.origin!==config.apiOrigin)
    throw new Error("Не удалось проверить адрес сервера Telegram.");
  if(access&&accessOrigin!==candidate.origin)invalidateAuth();
  apiOrigin=candidate.origin;
}
async function api(path,method="GET",data,signal){
  const epoch=sessionEpoch,origin=apiOrigin;
  const hdr={Accept:"application/json"};
  if(access){if(accessOrigin!==origin)throw staleRequest();hdr.Authorization="Bearer "+access;}
  if(method==="POST")hdr["Content-Type"]="application/json";
  let r;
  try{r=await fetch(apiUrl(path),{method,headers:hdr,credentials:apiCredentials(),cache:"no-store",signal:signal??timeoutSignal(28000),...(method==="POST"?{body:JSON.stringify(data??{})}:{})});}
  catch{checkSession(epoch,origin);throw new Error("Не удалось связаться с сервером Telegram. Попробуйте ещё раз.");}
  checkSession(epoch,origin);
  if(!r.ok){
    let msg="Не удалось выполнить запрос.";
    try{msg=(await r.json()).detail??msg;}catch{}
    checkSession(epoch,origin);
    const retry=r.headers.get("Retry-After");
    const e=new Error(typeof msg==="string"?msg:"Проверьте данные запроса.");
    e.status=r.status;e.retry=r.status===429?Math.max(1,Number(retry)||15):0;throw e;
  }
  const result=await r.json();checkSession(epoch,origin);return result;
}
function handle(e){
  if(e.stale)return;
  if(e.status===401 && booted){
    invalidateAuth();el("link").disabled=true;
    if(launchData()){show("retry-load",true);el("link").textContent="Сеанс истёк";}
    else showMaxLaunch();
    notice("Сеанс истёк. Откройте приложение заново из MAX или повторите вход.");return;
  }
  if(e.status===429 && e.retry)blockedUntil=Date.now()+e.retry*1000;
  notice(e.message);
}
function gate(data){
  phase=data.phase;
  const linked=phase==="linked", qr=phase==="qr", password=phase==="password";
  show("workspace",linked);show("gate",!linked);show("unlink",linked&&!demo);paintSync();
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
function composerState(){
  const text=el("write").value,p=peer?pending.get(peer):undefined,send=el("send");
  const status=p?.status==="sending"?"Отправка сообщения…":p?.status==="failed"?(p.text===text?"Отправка не подтверждена. Повторите отправку с тем же запросом.":"Предыдущая отправка не подтверждена; новый текст будет отдельным сообщением."):"";
  el("send-status").textContent=status;show("send-status",!!status);
  send.disabled=!peer||phase!=="linked"||busy||!text.trim();
  send.setAttribute("aria-busy",String(p?.status==="sending"));
  if(peer)rememberDraft(peer,text);
  renderDialogs();
}
const pictureObserver=typeof IntersectionObserver==="function"?new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting)queuePicture(entry.target);
},{rootMargin:"100px"}):null;

function showPicture(target,url,building=false){
  if(!url||(!building&&!target.isConnected))return;
  const img=target.querySelector("img");
  img.src=url;img.hidden=false;
  target.querySelector(".image-fallback").hidden=true;
  if(target.classList.contains("photo-preview")){target.disabled=false;if(viewerKey)paintPhotoViewer();}
}
function watchPicture(target,key,path){
  target.dataset.pictureKey=key;
  target.dataset.picturePath=path;
  if(pictureCache.has(key)){
    const url=pictureCache.get(key);
    if(url)showPicture(target,url,true);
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
        const headers=access&&accessOrigin===apiOrigin?{Authorization:"Bearer "+access}:{};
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
  closePhotoViewer(false);pictureEpoch++;pictureController?.abort();clearTimeout(pictureRetry);pictureBlockedUntil=0;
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
  const key=d?JSON.stringify([d.id,d.title,d.avatar_id]):"";
  if(key===roomAvatarKey)return;roomAvatarKey=key;
  const mount=el("room-avatar");forgetPictureNodes(mount);mount.replaceChildren();
  if(d)mount.append(avatar(d));
  mount.hidden=!d;
}
function photoPreview(m){
  const wrap=node("button",undefined,"photo-preview"),img=node("img");img.alt="Фото из Telegram";img.hidden=true;
  wrap.type="button";wrap.disabled=true;wrap.setAttribute("aria-label","Открыть фото");
  wrap.append(node("span","Фото","image-fallback"),img);
  watchPicture(wrap,"photo:"+peer+":"+m.id+":"+m.media.image_id,route(peer)+"/photo/"+m.id);
  return wrap;
}
function availablePhotos(){
  return rows.filter(m=>m.media?.image_id).map(m=>{
    const key="photo:"+peer+":"+m.id+":"+m.media.image_id;
    return {key,url:pictureCache.get(key)};
  }).filter(p=>!!p.url);
}
function paintPhotoViewer(){
  if(!viewerKey)return;
  const photos=availablePhotos(),i=photos.findIndex(p=>p.key===viewerKey);
  if(i<0){closePhotoViewer(false);return;}
  const img=el("photo-viewer-image");
  if(img.getAttribute("src")!==photos[i].url)img.src=photos[i].url;
  el("photo-viewer-count").textContent=(i+1)+" из "+photos.length+" загруженных фото";
  el("photo-viewer-prev").disabled=i===0;
  el("photo-viewer-next").disabled=i===photos.length-1;
  if(el("photo-viewer").open&&document.activeElement?.disabled)el("photo-viewer-close").focus();
}
function openPhotoViewer(key){
  if(phase!=="linked"||!peer||!availablePhotos().some(p=>p.key===key))return;
  viewerKey=key;paintPhotoViewer();
  const dialog=el("photo-viewer");
  if(!dialog.open)dialog.showModal();
  el("photo-viewer-close").focus();
}
function stepPhotoViewer(delta){
  const photos=availablePhotos(),i=photos.findIndex(p=>p.key===viewerKey);
  if(i<0||!photos[i+delta])return;
  viewerKey=photos[i+delta].key;paintPhotoViewer();
}
function closePhotoViewer(restoreFocus=true){
  const key=viewerKey;viewerKey=null;
  const dialog=el("photo-viewer");if(dialog.open)dialog.close();
  el("photo-viewer-image").removeAttribute("src");
  if(restoreFocus&&key)Array.from(el("messages").querySelectorAll(".photo-preview")).find(b=>b.dataset.pictureKey===key)?.focus({preventScroll:true});
}
function rememberDraft(id,text){
  if(text)drafts.set(id,text);else drafts.delete(id);
}
function hasDraft(id){return !!drafts.get(id)?.trim();}
function renderDialogs(){
  const term=el("search").value.trim().toLocaleLowerCase("ru");
  const root=el("dialogs");
  const unreadCount=dialogs.filter(d=>d.unread>0).length;
  const draftCount=dialogs.filter(d=>hasDraft(d.id)).length;
  for(const b of el("dialog-filters").querySelectorAll("[data-filter]")){
    const f=b.dataset.filter,count=f==="unread"?unreadCount:f==="draft"?draftCount:null;
    const label=f==="all"?"Все":f==="unread"?"Новые":"Черновики";
    b.textContent=label+(count?" ("+count+")":"");
    b.setAttribute("aria-pressed",String(f===dialogFilter));
  }
  const list=dialogs.filter(d=>(!term||d.title.toLocaleLowerCase("ru").includes(term))&&
    (dialogFilter==="all"||dialogFilter==="unread"&&d.unread>0||dialogFilter==="draft"&&hasDraft(d.id)));
  const key=JSON.stringify([term,dialogFilter,peer,list.map(d=>[d.id,d.title,d.preview,d.unread,d.avatar_id,hasDraft(d.id)])]);
  if(key===dialogRenderKey)return;
  dialogRenderKey=key;const focus=document.activeElement?.dataset?.peer;
  forgetPictureNodes(root);root.replaceChildren();
  for(const d of list){
    const li=node("li"), btn=node("button");
    btn.type="button";btn.dataset.peer=d.id;btn.setAttribute("aria-current",String(d.id===peer));
    btn.append(avatar(d),node("strong",d.title));
    if(d.unread>0)btn.append(node("small",String(d.unread),"badge"));
    btn.append(node("span",hasDraft(d.id)?"Черновик":d.preview||"Нет текста","dialog-preview"+(hasDraft(d.id)?" draft-indicator":"")));
    li.append(btn);root.append(li);
  }
  if(!list.length)root.append(node("li",term?"Ничего не найдено":dialogFilter==="unread"?"Нет непрочитанных чатов":dialogFilter==="draft"?"Нет черновиков":"Нет недавних диалогов","fine"));
  if(focus)Array.from(root.querySelectorAll("[data-peer]")).find(b=>b.dataset.peer===focus)?.focus({preventScroll:true});
}
async function listDialogs(){
  dialogs=(await api("dialogs")).dialogs;lastList=Date.now();renderDialogs();
  if(peer)roomAvatar(dialogs.find(d=>d.id===peer));
}
function nearLatest(){const rail=el("timeline");return rail.scrollHeight-rail.scrollTop-rail.clientHeight<65;}
function updateJump(){
  const b=el("jump-latest");show("jump-latest",!!peer&&unreadWhileBrowsing>0);
  b.textContent="↓ Новые сообщения: "+unreadWhileBrowsing;
}
function toLatest(){el("timeline").scrollTop=el("timeline").scrollHeight;unreadWhileBrowsing=0;updateJump();}
function renderMessages({anchor=false,forceBottom=false}={}){
  const rail=el("timeline"), root=el("messages"), pos=rail.scrollTop, height=rail.scrollHeight;
  const wasBottom=height-pos-rail.clientHeight<65;
  forgetPictureNodes(root);root.replaceChildren();
  const now=new Date();lastRenderedDay=localDay(now);let previousDay="";
  for(const m of rows){
    const date=m.at?new Date(m.at):null,dateKey=localDay(date);
    if(dateKey&&dateKey!==previousDay){
      const separator=node("li",undefined,"day-divider"),stamp=node("time",calendarLabel(date,now));
      stamp.dateTime=dateKey;stamp.title=dayFormat.format(date);separator.append(stamp);root.append(separator);
      previousDay=dateKey;
    }
    const entry=node("li",undefined,m.out?"mine":"");
    entry.dataset.messageId=String(m.id);
    if(m.media?.image_id)entry.append(photoPreview(m));
    if(m.text)entry.append(node("div",m.text));
    if(m.media){
      const name=m.media.label||"Вложение";
      if(m.media.download){
        const b=node("button","↓ "+name,"quiet");b.type="button";b.dataset.file=String(m.id);entry.append(b);
      }else entry.append(node("small",name+" · просмотр в Telegram"));
    }
    const time=dateKey?dateFormat.format(date):"";
    entry.append(node("small",[m.out?"Вы":m.sender_name||"",time].filter(Boolean).join(" · ")));root.append(entry);
  }
  el("blank").textContent=peer?"Нет сообщений":"Откройте диалог, чтобы увидеть историю.";
  show("blank",!rows.length);show("older",!!peer&&older&&rows.length<240);
  show("history-limit",!!peer&&older&&rows.length>=240);
  rail.scrollTop=anchor?pos+rail.scrollHeight-height:(forceBottom||wasBottom?rail.scrollHeight:pos);
  if(forceBottom||wasBottom&&!anchor)unreadWhileBrowsing=0;updateJump();
  updateMessageSearch(false);paintPhotoViewer();
}
function jumpToMatch(){
  if(messageMatch===null)return;
  const rail=el("timeline"),target=Array.from(el("messages").children).find(n=>n.dataset.messageId===messageMatch);
  if(!target)return;
  const r=rail.getBoundingClientRect(),t=target.getBoundingClientRect();
  rail.scrollTop+=t.top-r.top-(rail.clientHeight-t.height)/2;
}
function updateMessageSearch(move=false){
  const q=el("message-query").value.trim().toLocaleLowerCase("ru");
  const active=!el("message-search").hidden&&!!q;
  messageMatches=active?rows.filter(m=>[m.text,m.media?.label,m.sender_name].some(x=>typeof x==="string"&&x.toLocaleLowerCase("ru").includes(q))).map(m=>String(m.id)):[];
  if(!messageMatches.includes(messageMatch))messageMatch=messageMatches.at(-1)??null;
  for(const n of el("messages").children){
    n.classList.toggle("message-match",messageMatches.includes(n.dataset.messageId));
    n.classList.toggle("message-match-current",messageMatch!==null&&n.dataset.messageId===messageMatch);
  }
  const index=messageMatches.indexOf(messageMatch);
  el("message-prev").disabled=index<=0;
  el("message-next").disabled=index<0||index===messageMatches.length-1;
  el("message-search-count").textContent=!active?"Поиск только в загруженной истории.":index<0?"В загруженной истории не найдено.":(index+1)+" из "+messageMatches.length+" · загруженная история";
  if(move)jumpToMatch();
}
function stepMessageSearch(delta){
  const index=messageMatches.indexOf(messageMatch)+delta;
  if(index<0||index>=messageMatches.length)return;
  messageMatch=messageMatches[index];updateMessageSearch(true);
}
function closeMessageSearch(restoreFocus=false){
  show("message-search",false);el("find-message").setAttribute("aria-expanded","false");
  el("message-query").value="";messageMatch=null;updateMessageSearch(false);
  if(restoreFocus&&peer)el("find-message").focus();
}
function openMessageSearch(){
  if(!peer)return;
  show("message-search",true);el("find-message").setAttribute("aria-expanded","true");el("message-query").focus();
  updateMessageSearch(false);
}
function mergeRows(items){
  const map=new Map(rows.map(m=>[m.id,m]));
  for(const m of items)map.set(m.id,m);
  rows=Array.from(map.values()).sort((a,b)=>a.id-b.id).slice(-240);
}
function cancelHistory(){
  historyController?.abort();historyController=null;
  historyTail=Promise.resolve();
}
function history(kind="latest"){
  const seq=chatSeq,id=peer;
  if(!id)return Promise.resolve();
  // Every response for a selected dialogue is applied in request order. A
  // post-send refresh must wait for, not reuse, a pre-send snapshot.
  const run=historyTail.catch(()=>{}).then(()=>readHistory(kind,seq,id));
  historyTail=run;return run;
}
async function readHistory(kind,seq,id){
  if(seq!==chatSeq||id!==peer)return;
  const first=kind==="older"&&rows.length?rows[0].id:0;
  if(kind==="older"&&rows.length>=240){
    notice("Загружено 240 сообщений. Более раннюю историю откройте в Telegram.");
    return;
  }
  const controller=new AbortController();historyController=controller;
  const timer=setTimeout(()=>controller.abort(),28000);
  let data;
  try{data=await api(route(id)+"/history"+(first?"?before="+first:""),"GET",undefined,controller.signal);}
  catch(e){if(seq!==chatSeq||id!==peer)return;throw e;}
  finally{clearTimeout(timer);if(historyController===controller)historyController=null;}
  if(seq!==chatSeq||id!==peer)return;
  const previous=JSON.stringify(rows),previousOlder=older,wasBottom=nearLatest(),lastId=rows.at(-1)?.id;
  if(kind==="open"||kind==="older"||!rows.length)older=data.older;
  if(kind==="latest" && rows.length && data.messages.length){
    const firstRecent=data.messages[0].id,lastRecent=data.messages.at(-1).id,have=new Set(data.messages.map(x=>x.id));
    rows=rows.filter(m=>m.id<firstRecent||m.id>lastRecent||have.has(m.id));
  }
  if(kind==="latest"&&!wasBottom&&lastId!==undefined){
    const seen=new Set(rows.map(m=>m.id));unreadWhileBrowsing+=data.messages.filter(m=>m.id>lastId&&!m.out&&!seen.has(m.id)).length;
  }
  mergeRows(data.messages);
  if(kind==="latest"&&previous===JSON.stringify(rows)&&previousOlder===older&&lastRenderedDay===localDay(new Date())){updateJump();return;}
  renderMessages({anchor:kind==="older",forceBottom:kind==="open"});
}
async function select(id){
  if(phase!=="linked")return;
  const d=dialogs.find(x=>x.id===id);if(!d)return;
  if(peer)rememberDraft(peer,el("write").value);
  closePhotoViewer(false);closeMessageSearch();cancelHistory();peer=id;chatSeq++;rows=[];older=false;unreadWhileBrowsing=0;notice();
  el("room-name").textContent=d.title;roomAvatar(d);el("write").value=drafts.get(id)||"";
  show("find-message",true);show("composer",true);composerState();el("workspace").classList.add("show-chat");renderDialogs();renderMessages();
  try{await history("open");}catch(e){handle(e);}
}
function back(){
  if(peer)rememberDraft(peer,el("write").value);
  closePhotoViewer(false);closeMessageSearch();show("find-message",false);cancelHistory();peer="";chatSeq++;rows=[];older=false;unreadWhileBrowsing=0;
  el("workspace").classList.remove("show-chat");el("room-name").textContent="Выберите чат";roomAvatar(null);show("composer",false);composerState();renderMessages();renderDialogs();
}
function reset(){dialogs=[];dialogFilter="all";back();clearPictures();drafts.clear();pending.clear();el("write").value="";el("search").value="";composerState();renderDialogs();}
async function showNotifications(){
  if(demo||phase!=="linked")return;
  const p=await api("telegram/notifications");
  lastPref=Date.now();notifying=p.enabled;show("notify",p.available);
  el("notify").setAttribute("aria-pressed",String(p.enabled));
  el("notify").title=p.last==="error"?"Последнее уведомление MAX не принял. Проверьте настройки бота.":p.enabled?"Уведомления в MAX включены":"Уведомления в MAX выключены";
}
function paintSync(){
  const linked=phase==="linked";
  show("sync-bar",linked);
  if(!linked)return;
  const offline=navigator.onLine===false,wait=Date.now()<blockedUntil;
  let label=lastSync?"Обновлено в "+dateFormat.format(new Date(lastSync)):"Загрузка чатов…";
  if(offline)label=lastSync?"Нет сети · показаны предыдущие данные":"Нет сети";
  else if(wait)label="Сервер просит подождать";
  else if(bg&&(syncManual||!lastSync))label="Обновляем чаты…";
  else if(syncProblem)label=lastSync?"Не удалось обновить · показаны предыдущие данные":"Не удалось загрузить чаты";
  if(el("sync-label").textContent!==label)el("sync-label").textContent=label;
  el("sync-label").classList.toggle("sync-error",offline||syncProblem||wait);
  el("refresh-chats").disabled=offline||wait||bg;
  el("refresh-chats").setAttribute("aria-busy",String(bg));
}
async function refreshLinked(force=false,initial=false){
  paintSync();
  if(!booted||phase!=="linked"||bg||(!initial&&busy)||navigator.onLine===false||Date.now()<blockedUntil)return;
  const epoch=sessionEpoch;
  bg=true;syncManual=force;paintSync();
  try{
    let updated=false;
    if(force||Date.now()-lastList>14000){await listDialogs();updated=true;}
    if(epoch!==sessionEpoch)return;
    if(peer){await history();updated=true;}
    if(epoch!==sessionEpoch)return;
    if(updated){lastSync=Date.now();syncProblem=false;}
    if(!demo&&Date.now()-lastPref>45000){
      try{await showNotifications();}catch(e){if(e.status===401||e.status===429)throw e;}
    }
  }catch(e){
    if(epoch!==sessionEpoch||e.stale)return;
    if(e.status===401){handle(e);return;}
    if(e.status===429&&e.retry)blockedUntil=Date.now()+e.retry*1000;
    syncProblem=true;
  }finally{
    if(epoch===sessionEpoch){bg=false;syncManual=false;paintSync();}
  }
}
async function refreshState(){
  const state=await api("telegram/status");
  const before=phase;gate(state);
  if(state.phase==="linked"&&before!=="linked")await refreshLinked(true,true);
}
async function boot(){
  if(location.protocol!=="https:"&&location.hostname==="max.vasilaki.ru"){
    location.replace("https://vasilaki-t.github.io/max-telegram-direct/"+location.hash);return;
  }
  if(booting)return;booting=true;
  try{
  notice();show("retry-load",false);if(el("direct-load"))show("direct-load",false);el("link").disabled=true;
  show("open-in-max",false);show("open-web-max",false);show("browser-entry-help",false);show("open-browser-client",false);show("standalone-status",false);
  const init=launchData();
  try{
    await configureApi();
    const mode=await api("mode");demo=mode.demo;standaloneEnabled=mode.browser_login===true;
    if(access){await api("web/session");}
    else if(!demo&&!init){
      if(apiOrigin!==location.origin){showMaxLaunch();return;}
      try{await api("web/session");}catch(e){if(e.status===401){showMaxLaunch();return;}throw e;}
    }else{
      const auth=await api("auth","POST",{init_data:demo?"":init});
      if(typeof auth.access!=="string"||!auth.access)throw new Error("Сервер не выдал сеанс.");
      access=auth.access;accessOrigin=apiOrigin;
    }
    if(init && location.hash)try{historyReplace();}catch{}
    booted=true;el("subtitle").textContent=demo?"Демо · без реальных сообщений":"Ваши чаты · приватный пилот";
    await refreshState();
  }catch(e){
    if(e.stale)return;
    if(e.status===401)invalidateAuth();
    booted=false;el("link").disabled=true;el("link").textContent="Вход недоступен";
    show("retry-load",true);
    if(el("direct-load"))show("direct-load",apiOrigin!==location.origin&&!access);
    handle(e);
  }
  }finally{booting=false;}
}
function historyReplace(){globalThis.history.replaceState(null,"",location.pathname+location.search);}
el("retry-load").addEventListener("click",()=>void boot());
el("direct-load")?.addEventListener("click",()=>{
  if(apiOrigin===location.origin)return;
  if(access)return;
  const data=launchData(),launch=new URLSearchParams();
  if(data)launch.set("WebAppData",data);
  if(!launch.get("WebAppData")){notice("Закройте приложение и откройте его заново из MAX.");return;}
  const target=new URL(apiOrigin);target.hash=launch.toString();location.replace(target.href);
});
el("link").addEventListener("click",async()=>{
  if(busy||!booted)return;busy=true;notice();el("link").disabled=true;
  try{gate(await api("telegram/qr","POST"));if(phase==="linked")await refreshLinked(true,true);}
  catch(e){handle(e);}
  finally{busy=false;el("link").disabled=!booted||phase==="other";}
});
el("password-panel").addEventListener("submit",async e=>{
  e.preventDefault();if(busy)return;busy=true;notice();
  const input=el("password"), password=input.value;input.value="";
  try{gate(await api("telegram/password","POST",{password}));if(phase==="linked")await refreshLinked(true,true);}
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
  try{await api("telegram/logout","POST");invalidateAuth();el("link").disabled=true;notice("Сеанс отключён. Для входа снова откройте мини‑апп из MAX.");}
  catch(e){handle(e);}finally{busy=false;}
});
el("dialogs").addEventListener("click",e=>{const btn=e.target.closest("[data-peer]");if(btn)void select(btn.dataset.peer);});
el("search").addEventListener("input",renderDialogs);
el("dialog-filters").addEventListener("click",e=>{
  const b=e.target.closest("[data-filter]");if(!b)return;
  dialogFilter=b.dataset.filter;renderDialogs();
});
el("back").addEventListener("click",back);
el("jump-latest").addEventListener("click",toLatest);
el("find-message").addEventListener("click",()=>el("message-search").hidden?openMessageSearch():closeMessageSearch(true));
el("message-query").addEventListener("input",()=>{messageMatch=null;updateMessageSearch(true);});
el("message-prev").addEventListener("click",()=>stepMessageSearch(-1));
el("message-next").addEventListener("click",()=>stepMessageSearch(1));
el("message-close").addEventListener("click",()=>closeMessageSearch(true));
el("message-query").addEventListener("keydown",e=>{
  if(e.key==="Escape"){e.preventDefault();closeMessageSearch(true);}
  if(e.key==="Enter"){e.preventDefault();stepMessageSearch(e.shiftKey?1:-1);}
});
el("timeline").addEventListener("scroll",()=>{if(unreadWhileBrowsing&&nearLatest()){unreadWhileBrowsing=0;updateJump();}},{passive:true});
el("older").addEventListener("click",async()=>{
  const b=el("older");if(b.disabled)return;b.disabled=true;
  try{await history("older");}catch(e){handle(e);}finally{b.disabled=false;}
});
el("write").addEventListener("input",composerState);
el("composer").addEventListener("submit",async e=>{
  e.preventDefault();if(!peer||busy||phase!=="linked")return;
  const epoch=sessionEpoch,id=peer,text=el("write").value;
  if(!text.trim())return;
  busy=true;notice();
  const prior=pending.get(id);
  const requestId=prior?.text===text?prior.key:crypto.randomUUID();
  pending.set(id,{text,key:requestId,status:"sending"});composerState();
  try{
    await api(route(id)+"/send","POST",{text,request_id:requestId});
    pending.delete(id);
    if(drafts.get(id)===text)drafts.delete(id);
    if(peer===id&&el("write").value===text)el("write").value="";
    if(peer===id){
      try{await history();}catch(err){handle(err);}
    }
  }catch(err){
    if(epoch===sessionEpoch&&!err.stale){
      pending.set(id,{text,key:requestId,status:"failed"});
      if(peer===id)handle(err);else if(err.status===401)handle(err);
    }
  }finally{
    if(epoch===sessionEpoch){busy=false;composerState();}
  }
});
el("photo-viewer-close").addEventListener("click",()=>closePhotoViewer());
el("photo-viewer-prev").addEventListener("click",()=>stepPhotoViewer(-1));
el("photo-viewer-next").addEventListener("click",()=>stepPhotoViewer(1));
el("photo-viewer").addEventListener("cancel",e=>{e.preventDefault();closePhotoViewer();});
el("photo-viewer").addEventListener("click",e=>{if(e.target===el("photo-viewer"))closePhotoViewer();});
document.addEventListener("keydown",e=>{
  if(!el("photo-viewer").open)return;
  if(e.key==="ArrowLeft"){e.preventDefault();stepPhotoViewer(-1);}
  if(e.key==="ArrowRight"){e.preventDefault();stepPhotoViewer(1);}
});
el("messages").addEventListener("click",async(e)=>{
  const photo=e.target.closest(".photo-preview");if(photo&&!photo.disabled){openPhotoViewer(photo.dataset.pictureKey);return;}
  const b=e.target.closest("[data-file]");if(!b||!peer||b.disabled)return;
  b.disabled=true;
  const epoch=sessionEpoch,origin=apiOrigin,selected=peer;
  try{
    const headers=access&&accessOrigin===apiOrigin?{Authorization:"Bearer "+access}:{};
    const r=await fetch(apiUrl(route(peer)+"/file/"+b.dataset.file),{headers,credentials:apiCredentials(),signal:timeoutSignal(25000)});
    checkSession(epoch,origin);if(!r.ok)throw new Error("Не удалось скачать вложение.");
    const blob=await r.blob();checkSession(epoch,origin);if(peer!==selected)throw staleRequest();
    const url=URL.createObjectURL(blob), a=node("a");
    a.href=url;a.download=r.headers.get("Content-Disposition")?.match(/filename="([A-Za-z0-9._-]+)"/)?.[1]||"telegram.bin";
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);
  }catch(err){handle(err);}finally{b.disabled=false;}
});
el("refresh-chats").addEventListener("click",()=>void refreshLinked(true));
window.addEventListener("offline",paintSync);
window.addEventListener("online",()=>{paintSync();if(phase==="linked")void refreshLinked(true);});
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&phase==="linked")void refreshLinked(true);});
setInterval(async()=>{
  if(phase==="linked"){paintSync();if(!document.hidden)await refreshLinked();return;}
  if(!booted||busy||bg||document.hidden||Date.now()<blockedUntil||navigator.onLine===false)return;
  const epoch=sessionEpoch;bg=true;
  try{if(phase==="qr"||phase==="other")await refreshState();}
  catch(e){if(epoch===sessionEpoch)handle(e);}
  finally{if(epoch===sessionEpoch){bg=false;paintSync();if(phase==="linked"&&!lastSync)void refreshLinked(true,true);}}
},4000);
void boot();
