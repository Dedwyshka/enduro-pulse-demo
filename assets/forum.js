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
    const isPost=row.kind==="post"||!row.target;
    return '<div class="forum-actions">'+
      (isPost?'<button class="link-btn" type="button" data-entry-action="bump" data-entry="'+id+'" '+(until>Date.now()?'disabled>Поднять после '+new Date(until).toLocaleString("ru-RU"):'>Поднять мой пост')+'</button>':"")+
      '<button class="link-btn" type="button" data-entry-action="editEntry" data-entry="'+id+'">Изменить</button>'+
      '<button class="link-btn" type="button" data-entry-action="removeEntry" data-entry="'+id+'">Удалить</button></div>';
  }
  function isLocalOffline(){
    if(typeof document!=="undefined"&&document.querySelector?.('meta[name="enduro-admin"]')?.content==="1")return false;
    try{
      const host=String(location?.hostname||"").toLowerCase();
      return location?.protocol==="file:"||host==="localhost"||host==="127.0.0.1"||host==="[::1]";
    }catch{return false;}
  }
  function askEditText(initialText,trigger){
    if(typeof document==="undefined"||typeof document.createElement!=="function"){
      return Promise.resolve(typeof prompt==="function"?prompt("Текст сообщения",initialText):null);
    }
    const probe=document.createElement("dialog");
    if(typeof probe.showModal!=="function"){
      return Promise.resolve(typeof prompt==="function"?prompt("Текст сообщения",initialText):null);
    }
    return new Promise(resolve=>{
      let settled=false;
      const done=val=>{if(settled)return;settled=true;resolve(val);};
      probe.className="club-dialog";
      const form=document.createElement("form");
      const h2=document.createElement("h2");
      h2.textContent="Изменить запись";
      const label=document.createElement("label");
      label.textContent="Текст сообщения";
      const area=document.createElement("textarea");
      area.name="body";
      area.maxLength=4000;
      area.rows=4;
      area.required=true;
      area.value=String(initialText||"");
      label.append(area);
      const saveBtn=document.createElement("button");
      saveBtn.className="btn btn-primary";
      saveBtn.type="submit";
      saveBtn.textContent="Сохранить";
      const cancelBtn=document.createElement("button");
      cancelBtn.className="btn";
      cancelBtn.type="button";
      cancelBtn.textContent="Отмена";
      cancelBtn.onclick=()=>{done(null);probe.close();};
      form.append(h2,label,saveBtn," ",cancelBtn);
      form.onsubmit=ev=>{
        ev.preventDefault();
        const next=area.value.trim();
        if(!next){area.focus();return;}
        done(next);
        probe.close();
      };
      probe.append(form);
      probe.onclose=()=>{probe.remove();if(trigger?.isConnected)trigger.focus();done(null);};
      document.body.append(probe);
      probe.showModal();
      area.focus();
    });
  }
  function findEntry(data,target){
    const posts=Array.isArray(data?.forumPosts)?data.forumPosts:[];
    for(let i=0;i<posts.length;i++){
      const p=posts[i];
      if(p?.id===target)return {post:p,postIndex:i,parentPost:null,replyIndex:-1,item:p};
      const replies=Array.isArray(p?.replies)?p.replies:[];
      for(let j=0;j<replies.length;j++){
        if(replies[j]?.id===target)return {post:null,postIndex:-1,parentPost:p,replyIndex:j,item:replies[j]};
      }
    }
    return null;
  }
  function cleanupPostState(state,target){
    if(!state)return;
    if(Array.isArray(state.openForumThreadIds))state.openForumThreadIds=state.openForumThreadIds.filter(id=>id!==target);
    if(Array.isArray(state.likedForumPostIds))state.likedForumPostIds=state.likedForumPostIds.filter(id=>id!==target);
    if(Array.isArray(state.repostedForumIds))state.repostedForumIds=state.repostedForumIds.filter(id=>id!==target);
    if(state.replyingForumTo?.postId===target)state.replyingForumTo={postId:null,author:null};
  }
  function install({root,request,update,refresh,showToast,openUndo,state,data,club}){
    const rerender=()=>{
      if(typeof refresh==="function")redraw(root,refresh);
      else if(typeof update==="function")return update();
    };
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
      e.stopPropagation();
      const {entry:target,entryAction:action}=button.dataset;
      const found=findEntry(data,target);
      if(!found||found.item.author!==state.session?.nick)return;
      const {post,parentPost,item}=found;
      const store=typeof window!=="undefined"?window.EnduroAdminStore:globalThis.EnduroAdminStore;
      const isLocalEntry=String(target).startsWith("fp-adm-")||String(target).startsWith("fr-adm-")||isLocalOffline();
      const nick=state.session?.nick||item.author||"Dedwyshka";

      if(action==="removeEntry"){
        button.disabled=true;
        try{
          let serverOk=false;
          if(!isLocalEntry&&typeof request==="function"){
            serverOk=Boolean(await request("removeEntry",{target},true));
          }
          if(post){
            store?.deleteEntity?.("forumPosts",target,data,nick);
            club?.removeHidden?.([target],serverOk);
            if(Array.isArray(data.forumPosts)){
              const idx=data.forumPosts.findIndex(p=>p.id===target);
              if(idx>=0)data.forumPosts.splice(idx,1);
            }
            cleanupPostState(state,target);
          }else if(parentPost){
            store?.updateCommentItem?.(`freply:${parentPost.id}:${target}`,{deleted:true},target);
            club?.removeHidden?.([target],serverOk);
            if(Array.isArray(parentPost.replies)){
              parentPost.replies=parentPost.replies.filter(r=>r.id!==target);
            }
            if(Array.isArray(state?.likedForumReplyKeys)){
              state.likedForumReplyKeys=state.likedForumReplyKeys.filter(k=>k!==`${parentPost.id}:${target}`);
            }
          }
          store?.applyToData?.(data,state);
          if(serverOk&&!isLocalOffline()&&typeof update==="function")await update();
          await rerender();
          if(!serverOk&&typeof openUndo==="function"&&store){
            openUndo("Запись удалена",()=>{
              if(post)store.restoreDeletedEntity?.("forumPosts",target);
              else if(parentPost)store.updateCommentItem?.(`freply:${parentPost.id}:${target}`,{deleted:false},target);
              store.applyToData?.(data,state);
              void rerender();
            });
          }else if(typeof showToast==="function"){
            showToast("Запись удалена");
          }
        }finally{if(button.isConnected)button.disabled=false;}
        return;
      }

      if(action==="editEntry"){
        const text=await askEditText(item.text,button);
        if(text===null||!String(text).trim())return;
        const cleanText=String(text).trim();
        if(cleanText===String(item.text||"").trim())return;
        button.disabled=true;
        try{
          let serverOk=false;
          if(!isLocalEntry&&typeof request==="function"){
            serverOk=Boolean(await request("editEntry",{target,text:cleanText},true));
          }
          item.text=cleanText;
          item.edited=Date.now();
          if(post&&store?.saveEntity){
            store.saveEntity("forumPosts",{...post,text:cleanText,edited:item.edited},data,nick);
            store.applyToData?.(data,state);
          }else if(parentPost&&store?.updateCommentItem){
            store.updateCommentItem(`freply:${parentPost.id}:${target}`,{text:cleanText},target);
            store.applyToData?.(data,state);
          }
          if(serverOk&&!isLocalOffline()&&typeof update==="function")await update();
          await rerender();
          showToast?.("Запись обновлена");
        }finally{if(button.isConnected)button.disabled=false;}
        return;
      }

      if(action==="bump"&&post){
        button.disabled=true;
        try{
          let serverOk=false;
          if(!isLocalEntry&&typeof request==="function"){
            serverOk=Boolean(await request("bump",{target},true));
          }
          post.bumped=Date.now();
          if(store?.saveEntity){
            store.saveEntity("forumPosts",{...post,bumped:post.bumped},data,nick);
            store.applyToData?.(data,state);
          }
          if(Array.isArray(data.forumPosts)){
            data.forumPosts.sort((a,b)=>(b.bumped||b.created||0)-(a.bumped||a.created||0));
          }
          if(serverOk&&!isLocalOffline()&&typeof update==="function")await update();
          await rerender();
          showToast?.("Пост поднят в ленте");
        }finally{if(button.isConnected)button.disabled=false;}
      }
    });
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
