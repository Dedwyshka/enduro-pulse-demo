// Community client, initialized after the main application state.
window.createRiderClub = function ({state, DATA, esc, showToast, saveUserData, renderNotifications,
  getUserProfile, renderActiveView, requireAuth, navigateTo, canViewNewsCoverLog, access, endpoint}) {
  let entries=[], reputation=[], joins=[], reports=[], map=null, origin=[55.751,37.618], radius=0;
  let mapOpen=false, nearMe=false, onlyBike=false;
  const money=n=>Number(n).toLocaleString("ru-RU")+" ₽";
  const terms=s=>s.toLowerCase().split(",").map(x=>x.trim()).filter(Boolean);
  async function request(action,data={},silent=false) {
    try {
      const headers={"Content-Type":"application/json"};
      if(access()) headers.Authorization="Bearer "+access();
      const res=await fetch(endpoint+action,{method:"POST",headers,credentials:"include",signal:AbortSignal.timeout(14000),
        body:JSON.stringify({...data,as:state.session?.nick})});
      const result=await res.json();
      if(!res.ok){if(!silent)showToast(result.error||"Не удалось сохранить. Попробуй ещё раз.");return null;}
      return result;
    } catch { if(!silent)showToast("Нет ответа сервера. Данные не отправлены.");return null; }
  }
  function recovery(code){
    const dialog=document.createElement("dialog");
    dialog.className="club-dialog";
    dialog.innerHTML='<h2>Сохрани резервный код</h2><p>Он понадобится при потере пароля. Код работает один раз и больше не будет показан.</p><code></code><button class="btn btn-primary">Код сохранён</button>';
    dialog.querySelector("code").textContent=code;
    dialog.querySelector("button").onclick=()=>dialog.close();
    dialog.oncancel=e=>e.preventDefault();
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);dialog.showModal();
  }
  function notify(id,title,meta,nav,targetId,extra={}){
    if(!state.session||Object.hasOwn(state.seen,id))return;
    state.seen[id]=Date.now();
    if(!state.channelsConfig.site)return;
    state.notifications.unshift({id,title,meta,nav,targetId,unread:true,time:new Date().toLocaleString("ru-RU"),...extra});
    state.notifications.length=Math.min(80,state.notifications.length);
  }
  function evaluate(){
    const nick=state.session?.nick;
    if(!nick)return;
    for(const entry of entries){
      if(entry.author===nick)continue;
      const parent=entries.find(x=>x.id===entry.target);
      if(entry.replyTo===nick||parent?.author===nick){
        const forum=entry.kind==="reply";
        notify(entry.id,entry.author+" ответил",entry.text.slice(0,100),forum?"forum":"news",entry.target,{openThread:forum,openComments:!forum});
      }
    }
    for(const wish of state.wishlist){
      const p=DATA.products.find(x=>x.id===wish.productId);
      const idx=p?.variants.findIndex(v=>v.label===wish.variantLabel);
      if(!(idx>=0))continue;
      const best=p.variants[idx].offers.filter(o=>o.inStock===true&&o.price>0).sort((a,b)=>a.price-b.price)[0];
      const key="price:"+wish.id;
      const previous=state.seen[key];
      const hit=best&&(wish.mode==="below"?best.price<=wish.targetPrice:wish.mode==="discount"?best.price<best.oldPrice||best.price<previous:true);
      if(hit&&previous!==best.price)notify(key+":"+best.price+":"+best.priceCheckedAt,p.name,wish.variantLabel+" · "+money(best.price),"shops",p.id,{variantIdx:idx});
      state.seen[key]=best?.price||0;
    }
    for(const ev of DATA.events){
      if(!state.favorites.events.includes(ev.id)&&!joins.some(j=>j.author===nick&&j.event===ev.id))continue;
      const key="race:"+ev.id, prev=state.seen[key];
      if(prev&&prev!==ev.startDate)notify(key+ev.startDate,"Дата изменилась",ev.title+" · "+ev.startDate,"events",ev.id);
      const days=(Date.parse(ev.startDate)-Date.now())/86400000;
      if(days>=-1&&days<=2)notify("soon:"+key+ev.startDate,"Скоро старт",ev.title+" · "+ev.startDate,"events",ev.id);
      state.seen[key]=ev.startDate;
    }
    saveUserData();renderNotifications();
  }
  function merge(){
    for(const x of [...entries].reverse()){
      const row={...x,time:new Date(x.created).toLocaleString("ru-RU"),likes:0};
      if(x.kind==="post"&&!DATA.forumPosts.some(p=>p.id===x.id)){
        DATA.forumPosts.unshift({...row,handle:"@"+x.author,replies:[],reposts:0,views:1,accent:"#ff493e"});
      }
    }
    for(const x of [...entries].reverse()){
      const row={...x,time:new Date(x.created).toLocaleString("ru-RU"),likes:0};
      const review=["products","events","rentals"].includes(x.kind);
      const items=review?DATA[x.kind]:x.kind==="reply"?DATA.forumPosts:x.kind==="comment"?DATA.news:null;
      const parent=items?.find(i=>i.id===x.target);
      if(!parent)continue;
      const list=parent[review?"reviews":x.kind==="reply"?"replies":"comments"]??=[];
      if(list.some(i=>i.id===x.id))continue;
      if(review){
        const n=parent.reviewsCount??list.length;
        parent.rating=Math.round(((parent.rating||0)*n+x.rating)*10/(n+1))/10;
        parent.reviewsCount=n+1;
        list.unshift(row);
      }else list.push(row);
    }
  }
  function apply(result){
    entries=result.entries;reputation=result.reputation||[];joins=result.joins;reports=result.reports;
    merge();evaluate();
  }
  async function publish(form,kind,target,text,extra={}){
    if(form.dataset.sending)return false;
    form.dataset.sending="1";
    const r=await request("publish",{kind,target,text,...extra});
    delete form.dataset.sending;
    if(!r)return false;
    if(["post","reply","comment"].includes(kind)){
      entries.unshift({...r,kind,target,text,author:state.session.nick,...extra});merge();
    }
    return r;
  }
  function panel(title,body,open=false){
    return '<details class="club-panel" '+(open?'open':'')+'><summary>'+esc(title)+'</summary><div class="club-body">'+body+'</div></details>';
  }
  const applications=window.RIDER_PARTS||{};
  const models=[...new Set(Object.values(applications).flat().map(x=>x[0]))].sort();
  const normalized=s=>String(s).toLowerCase().replace(/[^a-zа-яё0-9]/gi,"");
  const partCode=p=>/^hiflo$/i.test(p.brand)?p.name.toUpperCase().replaceAll("С","C").match(/\bHFF?\d{3,4}C?\b/)?.[0]:"";
  let candidates=false;
  function fit(p){
    const code=partCode(p),rows=applications[code]||[];
    for(const bike of state.garage){
      const exact=rows.filter(([name])=>normalized(name)===normalized(bike.model));
      const match=exact.find(([,start,end])=>bike.year>=start&&bike.year<=end);
      if(match)return {confirmed:true,bike,match,code};
    }
    return {confirmed:false,code};
  }
  function fitLabel(p,details=false){
    const {confirmed,bike,match,code}=fit(p);
    let result="";
    if(confirmed){
      const [model,from,to,note]=match;
      result='<small class="fit-good">В каталоге Hiflofiltro · '+esc(model)+' · '+bike.year+(note?' · '+esc(note):'')+'</small>';
      if(details)result+='<p>Годы выпуска '+from+'–'+to+'. Проверь модификацию и обозначение двигателя по каталогу.</p>';
    }else if(state.garage.length&&(details||onlyBike)){
      result='<small class="fit-unknown">Совместимость по году не подтверждена</small>';
    }
    if(details&&applications[code])result+='<p><a class="link-btn" href="https://www.hiflofiltro.com/catalogue/filter/'+code+'" target="_blank" rel="noopener">Проверить '+code+' у производителя</a></p>';
    return result;
  }
  function garage(){
    const bikes=state.garage.map((b,i)=>'<div class="club-line"><strong>'+esc(b.model)+' · '+b.year+'</strong><button class="btn btn-sm" data-bike-remove="'+i+'">Убрать</button></div>').join("");
    const suggestions=models.map(m=>'<option value="'+esc(m)+'"></option>').join("");
    const count=state.garage.length?DATA.products.filter(p=>!p.archived&&fit(p).confirmed).length:0;
    return panel("Мой гараж"+(state.garage.length?" · "+state.garage.length:""),bikes+
      '<form class="club-line" id="clubBike"><input required name="model" list="clubModels" aria-label="Марка и модель" maxlength="120" placeholder="Например, KTM 250 EXC-F"><datalist id="clubModels">'+suggestions+'</datalist><input name="year" type="number" aria-label="Год выпуска" required min="1960" max="'+(new Date().getFullYear()+1)+'" placeholder="Год"><button class="btn btn-primary">Добавить</button></form><p>Выбери модель из подсказок и укажи год. Для восьми фильтров есть данные Hiflofiltro. У остальных товаров можно искать упоминания модели.</p>'+
      (bikes?'<div class="club-line"><button class="chip '+(onlyBike&&!candidates?'is-active':'')+'" data-fit="verified">По каталогу · '+count+'</button><button class="chip '+(onlyBike&&candidates?'is-active':'')+'" data-fit="possible">По упоминанию</button><button class="chip '+(!onlyBike?'is-active':'')+'" data-fit="all">Все товары</button></div>':'') ,onlyBike);
  }
  function bikeMatch(p){
    if(!onlyBike||!state.garage.length)return true;
    if(!candidates)return fit(p).confirmed;
    const s=[p.name,p.details?.description,...(p.details?.specifications||[]).map(x=>x.value)].join(" ").toLowerCase();
    return state.garage.some(({model,year})=>{
      const years=[...s.matchAll(/\b((?:19|20)\d\d)(?:\s*[-–—]\s*((?:19|20)\d\d))?\b/g)];
      return model.toLowerCase().split(/[\s-]+/).every(t=>s.includes(t))&&(!years.length||years.some(m=>year>=+m[1]&&year<=+(m[2]||m[1])));
    });
  }
  function history(variant){
    return panel("История цен · 30 дней",(variant?.offers||[]).map(o=>{
      const rows=new Map(o.history||[]);
      if(o.priceCheckedAt&&o.price)rows.set(o.priceCheckedAt.slice(0,10),o.price);
      const points=[...rows].filter(([d])=>Date.parse(d)>Date.now()-30*86400000).sort();
      const prices=points.map(r=>r[1]),min=Math.min(...prices),max=Math.max(...prices);
      const coords=points.map(([d,p])=>[10+340*(1-(Date.now()-Date.parse(d))/2592000000),max===min?45:80-70*(p-min)/(max-min)]);
      const chart=points.length>1?'<svg viewBox="0 0 360 90" role="img" aria-label="Изменение цены по дням"><polyline stroke="var(--accent)" stroke-width="2" fill="none" points="'+coords.join(" ")+'"/>'+coords.map(([x,y],i)=>'<circle cx="'+x+'" cy="'+y+'" r="3" fill="currentColor"><title>'+esc(points[i][0])+' · '+money(points[i][1])+'</title></circle>').join("")+'</svg>' : points.length?'<p>Пока есть одна проверка. График появится после следующей сверки в другой день.</p>':'<p>Магазин пока не подтвердил цену за последние 30 дней.</p>';
      const delta=prices.at(-1)-prices[0];
      const summary=points.length>1?'<p>Минимум '+money(min)+' · Максимум '+money(max)+' · '+(delta===0?'Без изменений':(delta>0?'+':'')+money(delta))+'</p>':'';
      return '<strong>'+esc(o.store)+' · '+esc(variant.label)+'</strong>'+summary+chart+'<p>'+points.map(([d,p])=>esc(d.slice(5).split("-").reverse().join("."))+" · "+money(p)).join(" / ")+'</p>';
    }).join("")||"Проверенных предложений пока нет.");
  }
  function interests(){
    return panel("Моя лента"+(state.interests?" · "+state.interests:""),'<form id="clubFeed" class="club-line"><input aria-label="Интересы через запятую" name="topics" maxlength="120" value="'+esc(state.interests)+'" placeholder="KTM, ралли, Москва"><button class="btn btn-primary">Сохранить</button><button type="button" class="btn" data-all-news>Все новости</button></form><p>Укажи марки, дисциплины или регионы через запятую.</p>',state.newsFilter==="personal");
  }
  function matches(n){
    const text=[n.title,n.summary,n.categoryLabel,n.category,n.text,n.body,...(n.paragraphs||[])].join(" ").toLowerCase();
    return terms(state.interests).some(t=>text.includes(t));
  }
  function ranks(){
    const scores=new Map();
    function stats(nick){if(!scores.has(nick))scores.set(nick,{posts:0,replies:0,rides:0});return scores.get(nick);}
    for(const e of entries){
      if(e.kind==="post")stats(e.author).posts++;
      if(e.kind==="reply"&&entries.some(p=>p.id===e.target&&p.author!==e.author))stats(e.author).replies++;
    }
    for(const j of joins)stats(j.author).rides++;
    for(const vote of reputation)Object.assign(stats(vote.recipient),vote);
    const rows=[...scores].map(([nick,s])=>({...s,nick,score:s.posts+2*s.replies+s.rides+3*(s.total||0)})).sort((a,b)=>b.score-a.score).slice(0,20);
    const queue=canViewNewsCoverLog()?panel("Жалобы · "+reports.length,reports.map(x=>'<div class="club-line">'+esc(x.target)+" · "+esc(JSON.parse(x.body).text)+'<button class="btn" data-resolve="'+esc(x.id)+'">Закрыть</button></div>').join("")||"Новых жалоб нет."):"";
    return queue+panel("Рейтинг райдеров",'<p>Пост и отметка участия дают по баллу, ответ другому райдеру — два. Участие отмечают сами райдеры. За полезные посты можно один раз дать автору три балла репутации.</p>'+
      (rows.map((r,i)=>'<div class="club-line"><strong>'+(i+1)+'. '+esc(r.nick)+'</strong><span>'+r.score+' б. · '+r.posts+' пост. · '+r.replies+' отв. · '+r.rides+' заезд.</span><small>'+[r.posts&&"Автор",r.replies>=3&&"Наставник",r.rides>=1&&"На старте"].filter(Boolean).join(" / ")+'</small>'+(r.nick!==state.session?.nick&&(r.posts||r.replies)?'<button class="btn btn-sm" aria-pressed="'+Boolean(r.mine)+'" data-respect="'+esc(r.nick)+'">'+(r.mine?'Отозвать голос':'Полезный автор')+' · '+(r.total||0)+'</button>':'<span>Репутация · '+(r.total||0)+'</span>')+'</div>').join("")||"Здесь появятся первые участники форума и заездов."));
  }
  function joinButton(ev){
    const people=joins.filter(j=>j.event===ev.id);
    return '<button class="btn btn-sm" data-join="'+esc(ev.id)+'">'+(people.some(j=>j.author===state.session?.nick)?"Снять отметку":"Участвую")+' · '+people.length+'</button>';
  }
  // GeoNames cities500 (CC BY 4.0), settlement centres only. Never use as a start pin.
  const placesByEvent={
    e2:[47.543,14.887,"Айзенерц",2780207],
    e5:[45.8,24.15,"Сибиу",667268],
    e8:[36.59778,30.56056,"Кемер",308220],
    e9:[56.273296,37.557675,"Курово, район Сорочан","https://kamaran.ru/moskovskaya-oblast/dmitrov/sportivnyj-kompleks-sorochany-876"],
    e10:[55.93389,37.18917,"Брёхово",571661],
    "ec-1286":[55.47426,65.08449,"Введенское",1486677],
    "ec-1281":[44.2626,38.8585,"Новомихайловский",518585],
    "tg-raceenduro-2985":[44.2626,38.8585,"Новомихайловский",518585]
  };
  const placesByCity={
    "уфа":[54.74306,55.96779,"Уфа",479561],
    "новороссийск":[44.73188,37.76176,"Новороссийск",518255],
    "электросталь":[55.78647,38.45713,"Электросталь",563523],
    "кабардинка":[44.65202,37.93661,"Кабардинка",554668],
    "гудермес":[43.35082,46.10095,"Гудермес",558118]
  };
  function locateEvent(ev){
    if(Number.isFinite(ev.coords?.lat)&&Number.isFinite(ev.coords?.lng)&&Math.abs(ev.coords.lat)<=90&&Math.abs(ev.coords.lng)<=180)return ev;
    const loc=placesByEvent[ev.id]||placesByCity[String(ev.city||"").trim().toLowerCase()];
    if(!loc)return null;
    const [lat,lng,place,source]=loc;
    return {...ev,coords:{lat,lng},place,geoSource:typeof source==="string"?source:"https://www.geonames.org/"+source};
  }
  function mapPanel(list){
    mapped=list.map(locateEvent).filter(Boolean);
    const n=mapped.length,approx=mapped.filter(e=>e.place).length;
    return panel("Карта событий · "+n+" из "+list.length,'<div class="club-line"><button class="btn" data-locate>От меня</button><button class="btn" data-moscow>От Москвы</button><select aria-label="Радиус поиска" id="clubRadius">'+[0,50,100,250,500,1000].map(r=>'<option value="'+r+'" '+(r===radius?'selected':'')+'>'+(r?r+" км":"Все расстояния")+'</option>').join("")+'</select></div><div class="club-line"><span><i style="background:#ff493e"></i>По данным организаторов · '+(n-approx)+'</span><span><i style="background:#f6b644"></i>Район события · '+approx+'</span></div><p>Расстояние по прямой '+(nearMe?"от тебя":"от центра Москвы")+'. Жёлтые метки показывают только населённый пункт. Уточни место старта у организатора.</p><div id="clubMap"></div><div id="clubPlaces"></div><small>Ориентиры по данным <a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a></small>',mapOpen);
  }
  let mapped=[];
  function draw(){
    const root=document.querySelector("#clubMap");if(!root?.isConnected||!window.L)return;
    map?.remove();
    map=L.map(root,{scrollWheelZoom:false,zoomAnimation:false,fadeAnimation:false}).setView(origin,7);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{attribution:"© OpenStreetMap contributors",maxZoom:18}).addTo(map);
    const points=[];
    const places=document.querySelector("#clubPlaces");places.replaceChildren();
    const groups=new Map();
    for(const e of mapped.map(ev=>({...ev,km:map.distance(origin,[ev.coords.lat,ev.coords.lng])/1000})).filter(e=>!radius||e.km<=radius).sort((a,b)=>a.km-b.km)){
      const pos=[e.coords.lat,e.coords.lng];
      const b=document.createElement("button");b.className="link-btn";b.dataset.lkOpenEvent=e.id;
      b.textContent=(e.place?"≈ ":"")+Math.round(e.km)+" км · "+e.startDate+" · "+e.title;
      if(e.place)b.style.color="var(--text-primary)";
      const row=document.createElement("div");row.append(b);
      if(e.place){
        const src=document.createElement("a");src.href=e.geoSource;src.target="_blank";src.rel="noopener";
        src.textContent="Ориентир · "+e.place;src.style.cssText="display:block;font-size:12px;margin:3px 0;color:var(--text-secondary)";
        row.append(src);
      }
      places.append(row);
      const key=pos.join(",");
      if(!groups.has(key)){
        const box=document.createElement("div");groups.set(key,box);
        L.circleMarker(pos,{radius:8,color:e.place?"#f6b644":"#ff493e",fillOpacity:.85}).addTo(map).bindPopup(box);
        points.push(pos);
      }
      const popup=row.cloneNode(true);
      popup.querySelector("button").onclick=()=>navigateTo("#/events/"+encodeURIComponent(e.id));
      groups.get(key).append(popup);
    }
    if(points.length)map.fitBounds(points,{padding:[22,22],maxZoom:11,animate:false});
    else places.textContent="Рядом нет событий с координатами. Увеличь радиус.";
  }
  function mount(){
    map?.remove();map=null;
    const root=document.querySelector("#clubMap");
    if(root){
      const panel=root.closest("details");
      panel.ontoggle=()=>{if(!panel.isConnected)return;mapOpen=panel.open;if(mapOpen && !map)draw();};
      if(panel.open && !map)draw();
      document.querySelector("#clubRadius").onchange=e=>{radius=+e.target.value;draw();};
    }
  }
  document.addEventListener("submit",e=>{
    if(!["clubFeed","clubBike"].includes(e.target.id))return;
    e.preventDefault();if(!requireAuth("Войди, чтобы сохранить настройки."))return;
    const form=new FormData(e.target);
    if(e.target.id==="clubFeed"){
      state.interests=form.get("topics").trim();state.newsPage=1;state.newsFilter=state.interests?"personal":"all";
    }else{
      const model=form.get("model").trim();if(!model)return;
      const year=Number(form.get("year"));
      if(state.garage.some(b=>normalized(b.model)===normalized(model)&&b.year===year))return showToast("Этот мотоцикл уже в гараже");
      state.garage.push({model,year});onlyBike=true;
      candidates=!DATA.products.some(p=>!p.archived&&fit(p).confirmed);
    }
    saveUserData();renderActiveView();
  });
  document.addEventListener("click",async e=>{
    const d=e.target.closest("button")?.dataset;if(!d)return;
    if("locate" in d){
      navigator.geolocation.getCurrentPosition(p=>{origin=[p.coords.latitude,p.coords.longitude];nearMe=true;renderActiveView();},()=>showToast("Геопозиция недоступна. Можно считать от Москвы."),{timeout:8000});return;
    }else if("moscow" in d){origin=[55.751,37.618];nearMe=false;}
    else if("allNews" in d){state.newsFilter="all";state.newsPage=1;}
    else if(d.fit){onlyBike=d.fit!=="all";candidates=d.fit==="possible";}
    else if("bikeRemove" in d){state.garage.splice(+d.bikeRemove,1);onlyBike=!!state.garage.length;saveUserData();}
    else if(d.join){
      if(!requireAuth("Войди, чтобы отметить участие."))return;
      const author=state.session.nick,event=d.join;
      const join=!joins.some(x=>x.event===event&&x.author===author);
      if(!await request("join",{target:event,join}))return;
      joins=joins.filter(x=>x.event!==event||x.author!==author);
      if(join)joins.push({event,author});evaluate();
    }else if(d.respect){
      if(!requireAuth("Войди, чтобы оценить автора."))return;
      const vote=!reputation.find(v=>v.recipient===d.respect)?.mine;
      if(!await request("respect",{target:d.respect,vote}))return;
      const result=await request("load");if(result)apply(result);
      showToast(vote?"Голос учтён":"Голос отозван");
    }else if(d.resolve){
      if(!await request("resolve",{target:d.resolve}))return;
      reports=reports.filter(x=>x.id!==d.resolve);
    }else return;
    renderActiveView();
  });
  return {request,apply,publish,recovery,garage,bikeMatch,history,interests,matches,ranks,joinButton,mount,merge,evaluate,
    mapPanel,fitLabel,fit,locateEvent};
};

