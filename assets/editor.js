window.EnduroEditor=(()=>{
  const schema={
    rentals:["Прокаты","name","address","website","priceNote"],
    products:["Товары","name","brand"],news:["Новости","title","category"],
    events:["События","title","location","url"],channels:["Источники","title","url"],
    users:["Пользователи","blocked"],support:["Поддержка проекта","url"]
  };
  const labels={name:"Название",title:"Заголовок",brand:"Бренд",address:"Адрес",location:"Место",website:"Сайт",priceNote:"Примечание к ориентиру",url:"HTTPS-ссылка",category:"Рубрика",blocked:"Блокировка публикаций"};
  const categories={gear_parts:"Экип и запчасти",tournaments:"Турниры",new_bikes:"Новые байки",ru_scene:"РФ-сцена",adv_tour:"Турэндуро"};
  const original=new WeakMap();
  let active=[];
  function apply(data,rows=active){
    const changed=JSON.stringify(rows)!==JSON.stringify(active);
    for(const row of active){
      const entity=data[row.kind]?.find?.(e=>e.id===row.target);
      const old=entity&&original.get(entity);
      if(old&&Object.hasOwn(old,row.field)){
        entity[row.field]=old[row.field];
        if(row.field==="category")entity.categoryLabel=old.categoryLabel;
      }
    }
    active=rows;
    const support=document.querySelector("#projectSupport");
    if(support){support.hidden=true;support.querySelector("[data-support-link]").replaceChildren()}
    for(const {kind,target,field,value} of rows){
      if(!Object.hasOwn(schema,kind)||!schema[kind].slice(1).includes(field)||typeof value!=="string")continue;
      if(field==="url"||field==="website"){
        try{const u=new URL(value);if(u.protocol!=="https:"||u.username||u.password)continue}catch{continue}
      }
      if(kind==="support"){
        if(support){const a=document.createElement("a");
          Object.assign(a,{href:value,target:"_blank",className:"btn",rel:"noopener noreferrer",textContent:"Поддержать проект"});
          support.querySelector("[data-support-link]").replaceChildren(a);support.hidden=false}
        continue;
      }
      if(kind==="users")continue;
      const entity=data[kind]?.find(e=>e.id===target);
      if(!entity)continue;
      if(!original.has(entity))original.set(entity,{});
      const old=original.get(entity);
      if(!Object.hasOwn(old,field))old[field]=entity[field];
      if(field==="category"){
        if(!Object.hasOwn(categories,value))continue;
        if(!Object.hasOwn(old,"categoryLabel"))old.categoryLabel=entity.categoryLabel;
        entity.categoryLabel=categories[value];
      }
      entity[field]=value;
    }
    return changed;
  }
  function open({data,request,refresh}){
    const dialog=document.createElement("dialog");
    dialog.className="club-dialog edit-catalog";
    dialog.innerHTML=`<h2>Редактор сайта</h2><form class="form-stack">
      <label>Раздел<select name="kind"></select></label>
      <label>Карточка или ник<input list="edit-items" name="target" required maxlength="200" autocomplete="off"></label>
      <datalist id="edit-items"></datalist>
      <label>Поле<select name="field"></select></label>
      <label>Новое значение<input name="value" maxlength="500" required></label>
      <label><input type="checkbox" name="hide"> Снять исправление, скрыть поддержку или разблокировать</label>
      <button class="btn" type="submit">Предпросмотр</button></form>
      <p role="status"></p><button class="btn btn-primary" data-apply hidden>Сохранить</button>
      <div data-history-error role="status" hidden>Журнал не загрузился. <button class="link-btn" data-history-retry>Повторить загрузку</button></div>
      <details><summary>Журнал изменений</summary><div data-history></div></details>
      <button class="btn" data-close>Закрыть</button>`;
    const form=dialog.querySelector("form"),f=form.elements,save=dialog.querySelector("[data-apply]"),info=dialog.querySelector("p");
    const api=data=>request("editor",data);
    const historyError=dialog.querySelector("[data-history-error]");
    const retry=dialog.querySelector("[data-history-retry]");
    let historyVersion=0;
    const history=async()=>{
      const current=++historyVersion;
      retry.disabled=true;
      const result=await request("editor",{mode:"history"},true);
      if(current!==historyVersion)return;
      retry.disabled=false;
      historyError.hidden=Array.isArray(result?.history);
      if(!historyError.hidden)return;
      dialog.querySelector("[data-history]").replaceChildren(...result.history.map(row=>{
        const el=document.createElement("p"),btn=document.createElement("button");
        el.textContent=new Date(row.created).toLocaleString("ru-RU")+" · "+row.author+" · "+row.target+" · "+labels[row.field]+" → "+(row.value??"сброс")+" ";
        btn.textContent="Откатить";btn.className="link-btn";
        btn.onclick=async()=>{if(confirm("Вернуть предыдущее значение?"))await commit({mode:"undo",id:row.id})};
        el.append(btn);return el;
      }));
    };
    retry.onclick=history;
    const commit=async payload=>{
      save.hidden=true;
      const result=await api(payload);
      if(!result){info.textContent="Не удалось сохранить. Обнови журнал.";return}
      apply(data,result.corrections);refresh();info.textContent="Изменения сохранены.";await history();
    };
    for(const [key,[name]] of Object.entries(schema))f.kind.add(new Option(name,key));
    function select(){
      const kind=f.kind.value;
      f.field.replaceChildren(...schema[kind].slice(1).map(key=>new Option(labels[key],key)));
      f.target.value=kind==="support"?"footer":"";f.target.readOnly=kind==="support";
      f.value.value=kind==="users"?"1":"";f.value.readOnly=kind==="users";
      f.hide.checked=false;f.value.disabled=false;
      const items=Array.isArray(data[kind])?data[kind]:[];
      dialog.querySelector("datalist").replaceChildren(...items.map(e=>new Option(e.name||e.title||e.id,e.id)));
    }
    f.kind.onchange=select;select();
    f.field.onchange=()=>{
      if(f.field.value==="category")info.textContent=Object.entries(categories).map(([v,k])=>k+" — "+v).join(", ");
    };
    f.hide.onchange=()=>{f.value.disabled=f.hide.checked};
    let version=0;
    form.oninput=()=>{version++;save.hidden=true;info.textContent=""};
    form.onsubmit=async e=>{
      e.preventDefault();
      const seq=++version;
      save.hidden=true;
      info.textContent="Проверяем изменения…";
      const change={kind:f.kind.value,target:f.target.value.trim(),field:f.field.value,value:f.hide.checked?null:f.value.value};
      const current=data[change.kind]?.find?.(row=>row.id===change.target);
      if(!current&&!["support","users"].includes(change.kind)){info.textContent="Выбери ID из списка загруженных карточек.";return}
      const preview=await api({...change,mode:"preview"});
      if(version!==seq)return;
      if(!preview){
        save.hidden=true;
        info.textContent="Предпросмотр недоступен. Повтори попытку.";
        return;
      }
      info.textContent=labels[change.field]+" · "+(preview.previous??current?.[change.field]??"нет")+" → "+(preview.value??"сброс");
      save.hidden=false;save.onclick=()=>commit({...change,mode:"save",version:preview.version});
    };
    dialog.querySelector("[data-close]").onclick=()=>dialog.close();
    dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();void history();
  }
  return {open,apply};
})();
