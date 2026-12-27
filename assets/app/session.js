"use strict";
globalThis.EnduroModules.session = function createSession({
    DATA, state, notifList, topbarAvatar, topbarNick, profileDropdown, saveSession, loadUserData,
    showToast, navigateTo, updateAuthTopbar, toggleNotifDropdown, clearBulkUndo, toggleLkPanel,
    loadReadNews, dedicatedNewsAdmin, adminSession, clearSiteAdminSession, disconnectSiteAdminBrowser,
    closeWishlistPopover, closeModal, renderActiveView, club, riderRequest
  }) {
  const cleanPrefs=structuredClone(Object.fromEntries(["favorites","wishlist","notifications","channelsConfig","seen","garage","interests","likedNewsIds","likedCommentKeys","likedForumPostIds","likedForumReplyKeys","likedReviewKeys","repostedNewsIds","repostedForumIds","reportedKeys"].map(k=>[k,state[k]])));
  function clearPrivateView(){
    const nick=state.session?.nick;
    if(nick)delete DATA.users[nick];
    clearBulkUndo();
    state.profileSelectedKeys.clear();
    state.commentDrafts.clear();
    state.shopReviewDrafts.clear();
    state.replyingTo={newsId:null,commentId:null,author:null};
    toggleLkPanel(false);
    profileDropdown.replaceChildren();
    topbarAvatar.replaceChildren();
    topbarNick.textContent="";
    toggleNotifDropdown(false);
    notifList.replaceChildren();
    closeWishlistPopover();
    if(state.modal.type)closeModal(true);
    document.querySelectorAll("dialog.club-dialog").forEach(d=>d.remove());
    state.settingsDraftAvatarUrl=state.settingsDraftBannerUrl=null;
    state.authDraftNick=state.authDraftPhone="";
    club.resetSession();
  }

  function expireRider(){
    clearPrivateView();
    state.session=null;
    switchPrefs();
    if(typeof adminSession!=="undefined")adminSession?.syncOwnerUi?.();
    updateAuthTopbar();
    if(state.activeTab==="admin"&&typeof navigateTo==="function")navigateTo("#/home");
    else renderActiveView();
  }

  const logoutKey="ep-rider-logout-pending";
  const ownerLogoutKey="ep-owner-logout-pending";
  let logoutTask=null, localLogout=false, pendingOwnerProof="";
  function ownerLogoutPending(){
    try{return pendingOwnerProof || localStorage.getItem(ownerLogoutKey) || "";}
    catch{return pendingOwnerProof;}
  }
  function logoutPending(){
    try{return !!ownerLogoutPending()||localLogout||!!localStorage.getItem(logoutKey);}
    catch{return true;}
  }
  async function finishLogout(token=""){
    if(logoutTask)return logoutTask;
    if(!logoutPending())return true;
    const proof=ownerLogoutPending();
    if(proof){
      logoutTask=disconnectSiteAdminBrowser(token,proof).then(ok=>{
        if(!ok)return false;
        try{
          if(localStorage.getItem(ownerLogoutKey)===proof)localStorage.removeItem(ownerLogoutKey);
        }catch{return false;}
        if(pendingOwnerProof===proof)pendingOwnerProof="";
        if(!token)showToast("Сервер подтвердил выход владельца.");
        return !logoutPending();
      }).finally(()=>{logoutTask=null;});
      return logoutTask;
    }
    logoutTask=riderRequest("logout",{},true).then(result=>{
      if(!result)return false;
      localLogout=false;
      try{localStorage.removeItem(logoutKey);}catch{return false;}
      return true;
    }).finally(()=>{logoutTask=null;});
    return logoutTask;
  }

  async function logoutProfile(){
    const session=state.session;
    if(!session)return;
    try{localStorage.setItem("ep-logged-out","1");}catch{}
    if(typeof dedicatedNewsAdmin!=="undefined"&&dedicatedNewsAdmin&&session.serverOwner){
      clearSiteAdminSession(true);
      saveSession();
      const form=document.createElement("form");
      form.method="post";
      form.action="/logout";
      document.body.append(form);
      try{form.submit();}finally{form.remove();}
      return;
    }
    if(typeof adminSession!=="undefined"&&adminSession?.isLocalOrigin?.()){
      if(session.serverOwner)clearSiteAdminSession(true);
      else expireRider();
      saveSession();
      try { localStorage.setItem("ep-logout",JSON.stringify({nick:session.nick,time:Date.now()})); } catch {}
      showToast("Вы вышли из аккаунта");
      return;
    }
    if(session.serverOwner){
      pendingOwnerProof=adminSession.newsAdminLogoutProof;
      if(pendingOwnerProof){
        try{localStorage.setItem(ownerLogoutKey,pendingOwnerProof);}catch{}
      }
    }else{
      localLogout=true;
      try{localStorage.setItem(logoutKey,"1");}catch{}
    }
    const pending=session.serverOwner
      ? (pendingOwnerProof ? finishLogout(adminSession.newsAdminToken) : disconnectSiteAdminBrowser(adminSession.newsAdminToken))
      : finishLogout();
    if(!session.serverOwner)void disconnectSiteAdminBrowser();
    if(session.serverOwner)clearSiteAdminSession(true);
    else expireRider();
    saveSession();
    try { localStorage.setItem("ep-logout",JSON.stringify({nick:session.nick,time:Date.now()})); } catch {}
    if(!await pending)return showToast(session.serverOwner?"Профиль закрыт локально. Выход владельца ждёт связи с сервером.":"Профиль закрыт. Сервер не подтвердил выход. После подключения попробуем ещё раз.");
    showToast("Вы вышли из аккаунта");
  }

  function switchPrefs(){
    Object.assign(state,structuredClone(cleanPrefs));
    state.newsFilter="all";state.newsPage=1;
    state.readNewsMap=loadReadNews();
    loadUserData();
  }

  return {
    clearPrivateView, expireRider, ownerLogoutPending, logoutPending, finishLogout, logoutProfile,
    switchPrefs
  };
};
