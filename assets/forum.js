// Открытые ветки используют привычные ссылки и серверные ID ответов.
window.EnduroForum=(()=>{
  const stickers={trail:["В путь","m3 17 6-10 4 6 3-4 5 8H3Z"],flag:["Финиш","M5 21V3l14 3-14 5"],tools:["В гараже","m4 18 9-9a5 5 0 0 1 6-6l-3 3 2 2 3-3a5 5 0 0 1-6 6l-9 9Z"]};
  function sticker(id){
    if(!Object.hasOwn(stickers,id))return "";
    const [label,d]=stickers[id];
    return '<span class="forum-sticker"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+d+'"/></svg>'+label+'</span>';
  }
  function controls(){
    return '<div class="sticker-row" role="group" aria-label="Бесплатные стикеры">'+Object.keys(stickers).map(id=>
      '<button class="chip" type="button" aria-pressed="false" data-sticker="'+id+'">'+sticker(id)+'</button>').join("")+'</div>';
  }
  function actions(row,user,esc){
    if(!user||user.nick!==row.author)return "";
    const id=esc(row.id);
    const until=row.bumped?row.bumped+36*3600000:0;
    return '<div class="forum-actions">'+
      (row.kind==="post"?'<button class="link-btn" type="button" data-entry-action="bump" data-entry="'+id+'" '+(until>Date.now()?'disabled>Поднять после '+new Date(until).toLocaleString("ru-RU"):'>Поднять мой пост')+'</button>':"")+
      '<button class="link-btn" type="button" data-entry-action="editEntry" data-entry="'+id+'">Изменить</button>'+
      '<button class="link-btn" type="button" data-entry-action="removeEntry" data-entry="'+id+'">Удалить</button></div>';
  }
  function install({root,request,update,state,data}){
    root.addEventListener("click",async e=>{
      const choice=e.target.closest("button[data-sticker]");
      if(choice){
        const form=choice.form;
        if(!form)return;
        form.dataset.sticker=form.dataset.sticker===choice.dataset.sticker?"":choice.dataset.sticker;
        for(const btn of form.querySelectorAll("button[data-sticker]"))btn.setAttribute("aria-pressed",String(btn.dataset.sticker===form.dataset.sticker));
        form.querySelector("input")?.focus();
        return;
      }
      const button=e.target.closest("[data-entry-action]");
      if(!button)return;
      const {entry:target,entryAction:action}=button.dataset;
      const item=data.forumPosts.flatMap(p=>[p,...(p.replies||[])]).find(x=>x.id===target);
      if(!item||item.author!==state.session?.nick)return;
      if(action==="removeEntry"&&!confirm("Убрать запись из обсуждения?"))return;
      const text=action==="editEntry"?prompt("Текст сообщения",item.text):undefined;
      if(text===null||(action==="editEntry"&&!String(text).trim()))return;
      button.disabled=true;
      try{if(await request(action,{target,text}))await update()}finally{button.disabled=false}
    });
    const isLocalOffline=()=>{
      if(document.querySelector('meta[name="enduro-admin"]')?.content==="1")return false;
      try{
        const host=String(location?.hostname||"").toLowerCase();
        return location?.protocol==="file:"||host==="localhost"||host==="127.0.0.1"||host==="[::1]";
      }catch{return false;}
    };
    let polling=false,backoffUntil=0,fails=0;
    const poll=async()=>{
      if(polling||document.hidden||state.activeTab!=="forum"||isLocalOffline()||Date.now()<backoffUntil)return;
      polling=true;
      try{
        const result=await request("revision",{},true);
        if(!result){
          fails=Math.min(fails+1,5);
          backoffUntil=Date.now()+Math.min(120000,7000*Math.pow(2,fails));
          return;
        }
        fails=0;backoffUntil=0;
        if(state.forumStatus!=="ready"||result.revision!==state.forumRevision)await update();
      }finally{polling=false}
    };
    window.addEventListener("online",()=>{fails=0;backoffUntil=0;void poll();});
    setInterval(poll,7000);
  }
  function redraw(root,render){
    const drafts=[...root.querySelectorAll("#forumComposerForm,.forum-reply-form")];
    const focused=document.activeElement;
    const active=drafts.find(f=>f.contains(focused));
    const top=active?.getBoundingClientRect().top;
    const positions=new Map([...root.querySelectorAll("[data-chat]")].map(el=>[el.dataset.chat,el.scrollHeight-el.scrollTop-el.clientHeight<20?null:el.scrollTop]));
    render();
    for(const form of drafts){
      const selector=form.id?"#forumComposerForm":'.forum-reply-form[data-forum-id="'+CSS.escape(form.dataset.forumId)+'"]';
      if(form===active||form.dataset.sending||form.dataset.sticker||form.querySelector("input,textarea")?.value||form.id)
        root.querySelector(selector)?.replaceWith(form);
    }
    for(const el of root.querySelectorAll("[data-chat]"))el.scrollTop=positions.get(el.dataset.chat)??el.scrollHeight;
    if(active?.isConnected){focused.focus({preventScroll:true});window.scrollBy(0,active.getBoundingClientRect().top-top)}
  }
  return {install,redraw,controls,sticker,actions,caption:id=>Object.hasOwn(stickers,id)?stickers[id][0]:""};
})();
