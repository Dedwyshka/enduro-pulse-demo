// Community client, initialized after the main application state.
window.createRiderClub = function ({state, DATA, esc, showToast, saveUserData, renderNotifications,
  getUserProfile, renderActiveView, requireAuth, navigateTo, access, endpoint, yandexTiles, loadMap, testTransport}) {
  let entries=[], recentEntries=[], reputation=[], joins=[], map=null;
  let mapOpen=false, onlyBike=false;
  const money=n=>Number(n).toLocaleString("ru-RU")+" ₽";
  const terms=s=>s.toLowerCase().split(",").map(x=>x.trim()).filter(Boolean);
  async function request(action,data={},silent=false,signal) {
    try {
      const headers={"Content-Type":"application/json"};
      if(access()) headers.Authorization="Bearer "+access();
      const res=await fetch(endpoint+action,{method:"POST",headers,credentials:"include",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(14000)]):AbortSignal.timeout(14000),
        body:JSON.stringify({...data,as:state.session?.nick,profile:action==="load"&&state.activeTab==="profile"?state.viewingProfileNick:undefined})});
      const result=await res.json();
      if(signal?.aborted)return null;
      if(!res.ok){
        if(res.status>=500)window.EnduroDiagnostics?.count("api_error");
        if(action==="publish"&&data.kind==="post"&&result.retryAfter){
          const btn=document.querySelector("#forumComposerForm [type=submit]");
          if(btn){
            const until=Date.now()+result.retryAfter*1000;
            const countdown=()=>{
              if(!btn.isConnected)return;
              const left=Math.ceil((until-Date.now())/1000);
              btn.disabled=left>0;
              btn.textContent=left>0?"Новая тема через "+left+" с":"Опубликовать";
              if(left>0)setTimeout(countdown,1000);
            };
            countdown();
          }
        }
        if(!silent)showToast(result.error||(action==="editor"&&data.mode==="preview"
          ? "Предпросмотр недоступен. Повтори попытку." : "Не удалось сохранить. Попробуй ещё раз."));
        return null;
      }
      return result;
    } catch { if(!signal?.aborted)window.EnduroDiagnostics?.count("api_error");if(!silent&&!signal?.aborted)showToast("Нет ответа сервера. Результат неизвестен. Проверь данные перед повтором.");return null; }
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
    testTransport?.({id,nav});
    state.notifications.unshift({id,title,meta,nav,targetId,unread:true,time:new Date().toLocaleString("ru-RU"),...extra});
    state.notifications.length=Math.min(80,state.notifications.length);
  }
  function evaluate(){
    const nick=state.session?.nick;
    if(!nick)return;
    const byId=new Map(entries.map(x=>[x.id,x]));
    // Only the latest page can generate alerts. Archive rows still resolve parents.
    for(const entry of recentEntries){
      if(entry.author===nick||!["reply","post","comment"].includes(entry.kind))continue;
      const parent=byId.get(entry.target);
      const reply=entry.replyTo===nick||parent?.author===nick;
      const mentioned=[...String(entry.text||"").matchAll(/(?:^|[^\p{L}\p{N}_@-])@([\p{L}][\p{L}\p{N}_-]*)/gu)]
        .some(match=>match[1].toLowerCase()===nick.toLowerCase());
      if(reply||mentioned){
        const forum=entry.kind!=="comment";
        const target=entry.kind==="post"?entry.id:entry.target;
        notify(entry.id,entry.author+(reply?" ответил":" упомянул тебя"),(entry.text||"Стикер").slice(0,100),
          forum?"forum":"news",target,{openThread:forum,openComments:!forum});
      }
    }
    for(const wish of state.wishlist){
      const p=DATA.products.find(x=>x.id===wish.productId);
      const idx=p?.variants.findIndex(v=>v.label===wish.variantLabel);
      if(!(idx>=0))continue;
      const {isGroupedShopVariant,shopFieldIsConfirmed}=globalThis.EnduroMarket;
      if(isGroupedShopVariant(p.variants[idx]))continue;
      const now=Date.now();
      const offers=p.variants[idx].offers;
      const stock=offers.filter(o=>typeof o.inStock==="boolean"&&shopFieldIsConfirmed(o,"stock",now));
      if(!stock.length)continue;
      const best=stock.filter(o=>o.inStock===true&&o.price>0&&shopFieldIsConfirmed(o,"price",now)).sort((a,b)=>a.price-b.price)[0];
      const key="price:"+wish.id;
      const prev=state.seen[key];
      const available=stock.some(o=>o.inStock===true);
      const absent=stock.length===offers.length&&stock.every(o=>o.inStock===false);
      const price=best?.price;
      const previous=typeof prev==="number"?prev:prev?.price;
      const before=typeof prev==="number"?prev>0:prev?.available;
      const hit=wish.mode==="instock"?available&&before===false:
        wish.mode==="below"?wish.targetPrice>0&&previous>wish.targetPrice&&price<=wish.targetPrice:
        wish.mode==="discount"&&previous>0&&price<previous;
      if(hit){
        // The same observation has one ID across tabs.
        const observed=wish.mode==="instock"
          ? Math.max(...stock.filter(o=>o.inStock===true).map(o=>Date.parse(o.stockCheckedAt)))
          : Date.parse(best.priceCheckedAt);
        notify(key+":"+wish.mode+":"+observed+":"+(wish.mode==="instock"?"stock":price),p.name,
          wish.variantLabel+(price?" · "+money(price):" · В наличии"),"shops",p.id,{variantIdx:idx});
      }
      state.seen[key]={price:price??previous,available:available?true:absent?false:before};
    }
    for(const ev of DATA.events){
      const key="race:"+ev.id, prev=state.seen[key],statusKey=key+":status";
      if(!state.favorites.events.includes(ev.id)&&!joins.some(j=>j.mine&&j.event===ev.id)){
        delete state.seen[key];delete state.seen[statusKey];continue;
      }
      if(ev.stale||!ev.startDate)continue;
      const moved=prev&&prev!==ev.startDate;
      const status=ev.registrationStatus&&ev.registrationStatus!=="unknown"?ev.registrationStatus:null;
      const changed=status&&state.seen[statusKey]&&state.seen[statusKey]!==status;
      const today=new Date(Date.now()+3*3600000).toISOString().slice(0,10);
      const days=(Date.parse(ev.startDate)-Date.parse(today))/86400000;
      const soon="soon:"+key+ev.startDate;
      if(moved||changed){
        const revision=state.seen[key+":revision"]=(state.seen[key+":revision"]||0)+1;
        const title=changed?(moved?"Дата и статус изменились":"Статус изменился"):"Дата изменилась";
        notify(key+":"+revision+":"+ev.startDate,title,[ev.title,ev.startDate,changed&&ev.registrationLabel].filter(Boolean).join(" · "),"events",ev.id);
        if(days>=0&&days<=2)state.seen[soon]=Date.now();
      }else if(days>=0&&days<=2&&status!=="cancelled")notify(soon,"Скоро старт",ev.title+" · "+ev.startDate,"events",ev.id);
      if(status)state.seen[statusKey]=status;
      state.seen[key]=ev.startDate;
    }
    saveUserData();renderNotifications();
  }
  let nextCursor=null,ratings=[],pending=[],loadedOlder=false;
  const operations=new Map(), baseline=new WeakMap();
  function merge(){
    if(!pending.length&&!ratings.length)return;
    const indexes=new Map(),known=new WeakMap();
    const lookup=field=>{
      if(!indexes.has(field))indexes.set(field,new Map((DATA[field]||[]).map(x=>[x.id,x])));
      return indexes.get(field);
    };
    const format=x=>({...x,time:x.created!=null && Number.isFinite(new Date(x.created).getTime())
      ? new Date(x.created).toLocaleString("ru-RU") : "Дата неизвестна",likes:0});
    const posts=lookup("forumPosts"),fresh=[];
    for(const x of pending){
      if(x.kind!=="post"||posts.has(x.id))continue;
      const post={...format(x),handle:"@"+x.author,replies:[],reposts:0,views:0,accent:"#ff493e"};
      posts.set(x.id,post);fresh.push(post);
    }
    if(fresh.length){
      DATA.forumPosts.unshift(...fresh);
      DATA.forumPosts.sort((a,b)=>(b.created||0)-(a.created||0));
    }
    const waiting=[];
    for(const x of [...pending].reverse()){
      const review=["products","events","rentals"].includes(x.kind);
      const field=review?x.kind:x.kind==="reply"?"forumPosts":x.kind==="comment"?"news":null;
      if(!field)continue;
      const parent=lookup(field).get(x.target);
      if(!parent){waiting.push(x);continue;}
      const list=parent[review?"reviews":x.kind==="reply"?"replies":"comments"]??=[];
      if(!known.has(list))known.set(list,new Set(list.map(v=>v.id)));
      if(known.get(list).has(x.id))continue;
      known.get(list).add(x.id);
      if(review){
        rememberRating(parent);
        list.unshift(format(x));
      }else list.push(format(x));
    }
    pending=waiting.reverse();
    for(const row of ratings){
      const parent=lookup(row.kind).get(row.target);
      if(!parent)continue;
      const base=rememberRating(parent);
      parent.reviewsCount=base.count+row.total;
      parent.rating=Math.round((base.points+row.points)*10/parent.reviewsCount)/10;
    }
  }
  function rememberRating(parent){
    if(!baseline.has(parent)){
      const count=parent.reviewsCount??parent.reviews?.length??0;
      baseline.set(parent,{count,points:count*(parent.rating||0)});
    }
    return baseline.get(parent);
  }
  function removeHidden(ids){
    if(!ids?.length)return false;
    const hidden=new Set(ids);
    const visible=x=>!hidden.has(x.id)&&!(x.kind==="reply"&&hidden.has(x.target));
    entries=entries.filter(visible);
    recentEntries=recentEntries.filter(visible);
    pending=pending.filter(visible);
    let changed=false;
    const prune=list=>{
      for(let i=(list?.length||0)-1;i>=0;i--){
        if(!hidden.has(list[i].id))continue;
        list.splice(i,1);
        changed=true;
      }
    };
    prune(DATA.forumPosts);
    for(const post of DATA.forumPosts||[])prune(post.replies);
    for(const item of DATA.news||[])prune(item.comments);
    for(const field of ["products","events","rentals"]){
      for(const parent of DATA[field]||[]){
        if(!parent.reviews?.some(x=>hidden.has(x.id)))continue;
        prune(parent.reviews);
        const base=baseline.get(parent);
        if(base){
          parent.reviewsCount=base.count;
          parent.rating=base.count?base.points/base.count:0;
        }
      }
    }
    if(state.notifications){
      prune(state.notifications);
      state.notifications=state.notifications.filter(n=>n.nav!=="forum"||!hidden.has(n.targetId));
    }
    return changed;
  }
  const visibility=new Map(),awardCounts=new Map();
  function apply(result,older=false){
    const viewed=state.activeTab==="profile" && (state.viewingProfileNick||state.session?.nick);
    const signature=()=>viewed && JSON.stringify([visibility.get(viewed),awardCounts.get(viewed),
      reputation.find(r=>r.recipient===viewed)]);
    const before=signature();
    if (!older && !result.nextCursor) awardCounts.clear();
    for(const row of result.visibility||[]){
      if (!row.public || !row.awards) awardCounts.delete(row.nick);
      visibility.set(row.nick,{profilePublic:!!row.public,showAwards:!!row.awards});
      if(row.nick===state.session?.nick&&DATA.users?.[row.nick]){
        const user=DATA.users[row.nick];
        user.privacy={...user.privacy,...visibility.get(row.nick)};
      }
    }
    for(const row of result.awardCounts||[]) awardCounts.set(row.nick,row);
    const changed=removeHidden(result.hiddenIds);
    const displayed=new Map();
    for(const topic of DATA.forumPosts||[]){
      displayed.set(topic.id,topic);
      for(const row of topic.replies||[])displayed.set(row.id,row);
    }
    for(const row of result.entries){
      const item=displayed.get(row.id);
      if(item)Object.assign(item,{text:row.text,bumped:row.bumped,edited:row.edited});
    }
    const previous=new Set(entries.map(x=>x.id));
    const incoming=result.entries.filter(x=>!previous.has(x.id));
    for(const row of result.entries){
      if(!previous.has(row.id)||!["rentals","events","products"].includes(row.kind))continue;
      const item=DATA[row.kind]?.find(p=>p.id===row.target)?.reviews?.find(r=>r.id===row.id);
      if(item)Object.assign(item,{rating:row.rating,text:row.text});
    }
    if(older)loadedOlder=true;
    else recentEntries=result.entries.slice().reverse().sort((a,b)=>a.created-b.created);
    entries=[...new Map([...entries,...result.entries].map(x=>[x.id,x])).values()];
    if(older||!loadedOlder)nextCursor=result.nextCursor||null;
    ratings=result.ratings||[];
    pending.push(...incoming);
    reputation=result.reputation||[];
    const totals=new Map();
    for(const row of result.joins||[]){
      const current=totals.get(row.event)||{event:row.event,count:0,mine:false};
      current.count+=row.count??1;
      current.mine ||= row.mine===true || Boolean(row.author&&row.author===state.session?.nick);
      totals.set(row.event,current);
    }
    joins=[...totals.values()];
    merge();
    DATA.forumPosts?.sort((a,b)=>(b.bumped||b.created||0)-(a.bumped||a.created||0));
    for(const topic of DATA.forumPosts||[])topic.replies?.sort((a,b)=>a.created-b.created||String(a.id).localeCompare(String(b.id)));
    if(!older)evaluate();
    return changed || before!==signature();
  }
  async function publish(form,kind,target,text,extra={}){
    if(form.dataset.sending)return false;
    const session=state.session;
    form.dataset.sending="1";
    const key=JSON.stringify([session?.nick,kind,target,text,extra]);
    if(!operations.has(key))operations.set(key,crypto.randomUUID());
    const r=await request("publish",{kind,target,text,...extra,operation:operations.get(key)});
    delete form.dataset.sending;
    if(!r||session!==state.session)return false;
    operations.delete(key);
    if(["products","events","rentals"].includes(kind)){
      const parent=DATA[kind].find(x=>x.id===target);
      if(parent){
        rememberRating(parent);
        if(r.summary)ratings=ratings.filter(x=>x.kind!==kind||x.target!==target).concat(r.summary);
      }
    }
    if(["post","reply","comment"].includes(kind)){
      if(!entries.some(x=>x.id===r.id)){
        const row={...r,kind,target,text,author:session.nick,...extra};
        entries.unshift(row);pending.push(row);merge();
      }
    }
    return r;
  }
  function panel(title,body,open=false){
    return '<details class="club-panel" '+(open?'open':'')+'><summary>'+esc(title)+'</summary><div class="club-body">'+body+'</div></details>';
  }

  const normalized=s=>String(s).toLowerCase().replace(/[^a-zа-яё0-9]/gi,"");
  const partCode=p=>/^hiflo$/i.test(p.brand)?p.name.toUpperCase().replaceAll("С","C").match(/\bHFF?\d{3,4}C?\b/)?.[0]:"";
  let candidates=false;
  function selectedBikes(){
    if(!state.session||!getUserProfile)return state.garage;
    const value=getUserProfile(state.session.nick)?.bike?.trim()||"";
    const match=value.match(/^(.+?)\s+((?:19|20)\d{2})$/);
    if(!match||+match[2]>new Date().getFullYear()+1)return state.garage;
    const bike={model:match[1],year:+match[2]};
    return state.garage.some(b=>normalized(b.model)===normalized(bike.model)&&+b.year===bike.year)
      ? state.garage : [...state.garage,bike];
  }
  function fit(p){
    const code=partCode(p),rows=window.RIDER_PARTS?.[code]||[];
    for(const bike of selectedBikes()){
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
    }else if(selectedBikes().length&&(details||onlyBike)){
      result='<small class="fit-unknown">Совместимость по году не подтверждена</small>';
    }
    if(details&&window.RIDER_PARTS?.[code])result+='<p><a class="link-btn" href="https://www.hiflofiltro.com/catalogue/filter/'+code+'" target="_blank" rel="noopener">Проверить '+code+' у производителя</a></p>';
    return result;
  }
  function garage(){
    const bikes=state.garage.map((b,i)=>'<div class="club-line"><strong>'+esc(b.model)+' · '+b.year+'</strong><button class="btn btn-sm" data-bike-remove="'+i+'">Убрать</button></div>').join("");
    const count=selectedBikes().length?DATA.products.filter(p=>!p.archived&&fit(p).confirmed).length:0;
    const fromProfile=selectedBikes().length>state.garage.length?'<p>Из профиля · '+esc(getUserProfile(state.session.nick).bike)+'</p>':"";
    return panel("Мой гараж"+(state.garage.length?" · "+state.garage.length:""),bikes+fromProfile+
      '<form class="club-line" id="clubBike"><input required name="model" list="clubModels" aria-label="Марка и модель" maxlength="120" placeholder="Например, KTM 250 EXC-F"><datalist id="clubModels"></datalist><input name="year" type="number" aria-label="Год выпуска" required min="1960" max="'+(new Date().getFullYear()+1)+'" placeholder="Год"><button class="btn btn-primary">Добавить</button></form><p>Выбери модель из подсказок и укажи год. Для восьми фильтров есть данные Hiflofiltro. У остальных товаров можно искать упоминания модели.</p>'+
      (selectedBikes().length?'<div class="club-line"><button class="chip '+(onlyBike&&!candidates?'is-active':'')+'" data-fit="verified">По каталогу · '+count+'</button><button class="chip '+(onlyBike&&candidates?'is-active':'')+'" data-fit="possible">По упоминанию</button><button class="chip '+(!onlyBike?'is-active':'')+'" data-fit="all">Все товары</button></div>':'') ,onlyBike);
  }
  function bikeMatch(p){
    if(!onlyBike||!selectedBikes().length)return true;
    if(!candidates)return fit(p).confirmed;
    const s=[p.name,p.details?.description,...(p.details?.specifications||[]).map(x=>x.value)].join(" ").toLowerCase();
    return selectedBikes().some(({model,year})=>{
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
  function matches(n){
    const text=[n.title,n.summary,n.categoryLabel,n.category,n.text,n.body,...(n.paragraphs||[])].join(" ").toLowerCase();
    return terms(state.interests).some(t=>text.includes(t));
  }
  function respectButton(nick){
    const mine=Boolean(reputation.find(x=>x.recipient===nick)?.mine);
    const archived=awardCounts.get(nick);
    if(!mine&&!archived?.posts&&!archived?.replies&&!entries.some(x=>x.author===nick&&(x.kind==="post"||x.kind==="reply")))return "";
    return `<button type="button" class="btn rider-edit" aria-pressed="${mine}" data-respect="${esc(nick)}">${mine?"Отозвать голос":"Полезный автор"}</button>`;
  }
  function medal(icon){
    const paths={
      pen:'<path d="M5 19l1-5L16 4l4 4L10 18zM14 6l4 4M4 21h16"/>',
      flag:'<path d="M5 21V4m0 1c5-5 9 4 15 0v10c-6 4-10-5-15 0M10 5v9m5-8v10M5 10c6-4 9 4 15 0"/>',
      advice:'<path d="M4 4h16v12h-9l-5 4v-4H4zM8 10l3 3 5-6"/>',
      star:'<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z"/>'
    };
    return '<svg class="medal" viewBox="0 0 42 46" aria-hidden="true"><path d="M21 1 40 8v22L21 45 2 30V8Z" fill="currentColor"/><path d="M21 4 37 10v18L21 41 5 28V10Z" fill="#17181d"/><path d="M8 27 21 37 34 27v2L21 39 8 29Z" fill="currentColor"/><g transform="translate(9 7)" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+paths[icon]+'</g></svg>';
  }
  function awardStyle(profile){
    return ["patch","progress"].includes(profile.awardStyle) ? profile.awardStyle : "compact";
  }
  function achievements(profile,own){
    const nick=profile.nick;
    const privacy=visibility.get(nick)||profile.privacy;
    if(!own&&(privacy?.showAwards===false||privacy?.profilePublic===false))return "";
    const archive=awardCounts.get(nick);
    const foreignPosts=archive?null:new Set(entries.filter(x=>x.kind==="post"&&x.author!==nick).map(x=>x.id));
    const r={
      posts:archive?.posts??entries.filter(x=>x.kind==="post"&&x.author===nick).length,
      replies:archive?.replies??entries.filter(x=>x.kind==="reply"&&x.author===nick&&foreignPosts.has(x.target)).length,
      rides:own&&nick===state.session?.nick?joins.filter(j=>j.mine).length:0,
      total:reputation.find(x=>x.recipient===nick)?.total||0
    };
    const awards=[
      ["pen","Автор",r.posts,1,"Опубликовать пост","#ff785d"],
      ["flag","На старте",r.rides,1,"Отметить участие в заезде","#60d8ba"],
      ["advice","Наставник",r.replies,3,"Ответить на чужие посты три раза","#8cbfff"],
      ["star","Признание",r.total||0,1,"Получить голос «Полезный автор»","#ffca58"]
    ];
    const style=awardStyle(profile);
    const earned=awards.filter(a=>a[2]>=a[3]);
    const shown=own&&style==="progress"?awards:earned;
    const marks=shown.map(([icon,name,value,goal,hint,color])=>`<span class="award${value<goal?" pending":""}" style="--metal:${color}" title="${hint}">${medal(icon)}<span>${name}</span>${style==="progress"?'<small>'+Math.min(value,goal)+' / '+goal+'</small>':""}</span>`).join("");
    if(!marks&&!own)return "";
    return `<div class="achievements awards-${style}" aria-label="Достижения">
      ${marks?'<div class="award-set">'+marks+'</div>':'<small>Опубликуй первый пост, чтобы получить нашивку «Автор».</small>'}
    </div>`;
  }
  function joinButton(ev){
    const row=joins.find(j=>j.event===ev.id);
    return '<button class="btn btn-sm" data-join="'+esc(ev.id)+'">'+(row?.mine&&state.session?"Снять отметку":"Участвую")+' · '+(row?.count||0)+'</button>';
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
    return panel("Карта за месяц · "+n+" из "+list.length,'<div class="club-line"><span><i style="background:#ff493e"></i>По данным организаторов · '+(n-approx)+'</span><span><i style="background:#f6b644"></i>Район события · '+approx+'</span></div><p>Без координат: '+(list.length-n)+'. Все выезды остаются в календаре. Метки с одинаковыми координатами объединены. Жёлтые метки показывают населённый пункт. Уточни место старта у организатора.</p><div id="clubMap"></div><div id="clubPlaces"></div><small>Ориентиры по данным <a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a></small>',mapOpen);
  }
  let mapped=[];
  // Адреса и маршруты остаются доступными без библиотеки карты и её тайлов.
  function showPlaces(){
    const places=document.querySelector("#clubPlaces");places.replaceChildren();
    const rows=[];
    for(const e of [...mapped].sort((a,b)=>a.startDate.localeCompare(b.startDate)||a.title.localeCompare(b.title,"ru"))){
      const pos=[e.coords.lat,e.coords.lng];
      const b=document.createElement("button");b.className="link-btn";b.dataset.lkOpenEvent=e.id;
      b.textContent=e.startDate.split("-").reverse().join(".")+" · "+e.title;
      if(e.place)b.style.color="var(--text-primary)";
      const row=document.createElement("div");row.append(b);
      if(e.place){
        const src=document.createElement("a");src.href=e.geoSource;src.target="_blank";src.rel="noopener";
        src.textContent="Ориентир · "+e.place;src.style.cssText="display:block;font-size:12px;margin:3px 0;color:var(--text-secondary)";
        row.append(src);
      }
      const route=document.createElement("a");
      route.href="https://yandex.ru/maps/?rtext=~"+pos.join(",");
      route.textContent=e.place?"Маршрут до ориентира":"Построить маршрут";
      route.className="source-link";route.target="_blank";route.rel="noopener noreferrer";
      row.append(document.createElement("br"),document.createTextNode((e.location||e.city||e.place||pos.join(", "))+" · "),route);
      places.append(row);
      rows.push({e,pos,row});
    }
    return rows;
  }
  function draw(prepared){
    const root=document.querySelector("#clubMap");if(!root?.isConnected)return;
    const rows=prepared || showPlaces();
    root.classList.add("is-map-message");
    if (!rows.length) {
      root.textContent="Нет точек для карты за этот месяц. Проверь календарь и выбранные фильтры.";
      return;
    }
    if(!window.L){
      root.textContent="Загружаем карту…";
      loadMap().then(ok=>{
        if(!root.isConnected)return;
        if(!ok){root.textContent="Карта недоступна. Адреса и маршруты доступны ниже.";return}
        root.textContent="";
        if(mapOpen&&!map)draw(rows);
      });return;
    }
    root.classList.remove("is-map-message");
    map?.remove();
    map=L.map(root,{crs:L.CRS.EPSG3395,scrollWheelZoom:false,zoomAnimation:false,fadeAnimation:false}).setView([55.7558,37.6176],7);
    map.attributionControl.setPrefix(false);
    L.tileLayer(yandexTiles,{attribution:'<a href="https://yandex.ru/maps/" target="_blank" rel="noopener">© Яндекс</a>',maxZoom:18}).on("tileerror",()=>{
      if(!root.isConnected||root.previousElementSibling?.hasAttribute("data-tile-error"))return;
      const warning=document.createElement("p");warning.setAttribute("data-tile-error","");
      warning.textContent="Не все участки карты загрузились. Адреса и маршруты есть под картой.";
      root.before(warning);
    }).addTo(map);
    const points=[],groups=new Map();
    for(const {e,pos,row} of rows){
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
    map.fitBounds(points,{padding:[22,22],maxZoom:11,animate:false});
  }
  function mount(){
    const list=document.getElementById("clubModels");
    if(list){
      const panel=list.closest("details");
      const fill=()=>{
        if(!panel.open || list.childElementCount)return;
        const models=[...new Set(Object.values(window.RIDER_PARTS||{}).flat().map(x=>x[0]))].sort();
        list.innerHTML=models.map(m=>'<option value="'+esc(m)+'"></option>').join("");
      };
      panel.ontoggle=fill;
      fill();
    }
    map?.remove();map=null;
    const root=document.querySelector("#clubMap");
    if(root){
      const panel=root.closest("details");
      panel.ontoggle=()=>{if(!panel.isConnected)return;mapOpen=panel.open;if(mapOpen && !map)draw();};
      if(panel.open && !map)draw();
    }
  }
  document.addEventListener("submit",e=>{
    if(e.target.id!=="clubBike")return;
    e.preventDefault();if(!requireAuth("Войди, чтобы сохранить настройки."))return;
    const form=new FormData(e.target);
    const model=form.get("model").trim();if(!model)return;
    const year=Number(form.get("year"));
    if(state.garage.some(b=>normalized(b.model)===normalized(model)&&b.year===year))return showToast("Этот мотоцикл уже в гараже");
    state.garage.push({model,year});onlyBike=true;
    candidates=!DATA.products.some(p=>!p.archived&&fit(p).confirmed);
    saveUserData();renderActiveView();
  });
  document.addEventListener("click",async e=>{
    const d=e.target.closest("button")?.dataset;if(!d)return;
    if("olderEntries" in d){
      const button=e.target.closest("button"),session=state.session;
      if(!nextCursor||button.disabled)return;
      button.disabled=true;
      const result=await request("load",{cursor:nextCursor});
      button.disabled=false;
      if(!result||session!==state.session)return;
      apply(result,true);
    }else if(d.fit){onlyBike=d.fit!=="all";candidates=d.fit==="possible";}
    else if("bikeRemove" in d){state.garage.splice(+d.bikeRemove,1);onlyBike=!!state.garage.length;saveUserData();}
    else if(d.join){
      if(!requireAuth("Войди, чтобы отметить участие."))return;
      const session=state.session,event=d.join;
      const join=!joins.some(x=>x.event===event&&x.mine);
      if(!await request("join",{target:event,join})||session!==state.session)return;
      const result=await request("load");
      if(!result||session!==state.session||result.me?.nick!==session.nick)return;
      apply(result);
    }else if(d.respect){
      if(!requireAuth("Войди, чтобы оценить автора."))return;
      const session=state.session;
      const vote=!reputation.find(v=>v.recipient===d.respect)?.mine;
      if(!await request("respect",{target:d.respect,vote})||session!==state.session)return;
      const result=await request("load");
      if(!result||session!==state.session||result.me?.nick!==session.nick)return;
      apply(result);
      showToast(vote?"Голос учтён":"Голос отозван");
    }else return;
    renderActiveView();
  });
  return {visibility,hasProfile:nick=>awardCounts.has(nick)||visibility.has(nick),moreButton:()=>nextCursor?'<button class="btn" type="button" data-older-entries>Загрузить более ранние записи</button>':"",resetBikeFilter(){onlyBike=false;candidates=false;},resetSession(){operations.clear();awardCounts.clear();joins=joins.map(({event,count})=>({event,count}));reputation=[];onlyBike=false;},request,apply,publish,recovery,garage,bikeMatch,history,matches,awardStyle,achievements,respectButton,joinButton,mount,merge,evaluate,
    mapPanel,fitLabel,fit,locateEvent};
};

