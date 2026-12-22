// Редактор хранит только разрешённые переопределения. Исходная лента не переписывается.
const fields={rentals:["name","address","website","priceNote"],products:["name","brand"],news:["title","category"],
  events:["title","location","url"],channels:["title","url"],support:["url"],users:["blocked"]};
export function publicEdits(q){
  return q("SELECT kind,target,field,value FROM corrections WHERE kind!='users' AND value IS NOT NULL");
}
export function edit(q,storage,data,owner){
  const fail=(error,status=400)=>Response.json({error},{status});
  if(data.mode==="history")return Response.json({history:q("SELECT * FROM correction_log ORDER BY id DESC LIMIT 100")});
  let {kind,target,field,value,mode}=data;
  if(mode==="undo"){
    const previous=q("SELECT * FROM correction_log WHERE id=?",Number(data.id))[0];
    if(!previous)return fail("Изменение не найдено.");
    ({kind,target,field}=previous);value=previous.before_value;
  }
  if(!Object.hasOwn(fields,kind)||!fields[kind].includes(field)||typeof target!=="string"||
     !target||target.length>200||/[\u0000-\u001f]/.test(target))return fail("Проверь раздел и идентификатор.");
  if(kind==="support"&&target!=="footer")return fail("Проверь адрес блока.");
  if(kind==="users"&&(target===owner||!q("SELECT 1 FROM riders WHERE nick=?",target).length))return fail("Неизвестный или защищённый профиль.");
  if(value!==null){
    if(typeof value!=="string"||!value.trim()||value.length>500)return fail("Нужно от 1 до 500 символов.");
    value=value.trim();
    if(field==="blocked"&&value!=="1")return fail("Проверь решение.");
    if(["website","url"].includes(field)){
      let url;
      try{url=new URL(value)}catch{return fail("Нужна HTTPS-ссылка.")}
      if(url.protocol!=="https:"||url.username||url.password)return fail("Нужна HTTPS-ссылка без учётных данных.");
      value=url.href;
    }
    if(field==="category"&&!["gear_parts","tournaments","new_bikes","ru_scene","adv_tour"].includes(value))return fail("Неизвестная рубрика.");
  }
  const old=q("SELECT value,version FROM corrections WHERE kind=? AND target=? AND field=?",kind,target,field)[0];
  if(mode==="preview")return Response.json({value,version:old?.version||0,previous:old?.value??null});
  if(!["save","undo"].includes(mode)||Number(mode==="undo"?data.id:data.version)!==(old?.version||0))return fail("Карточка изменилась. Обнови предпросмотр.",409);
  const now=Date.now();
  storage.transactionSync(()=>{
    const id=q("INSERT INTO correction_log(kind,target,field,before_value,value,author,created) VALUES(?,?,?,?,?,?,?) RETURNING id",
      kind,target,field,old?.value??null,value,owner,now)[0].id;
    q("INSERT OR REPLACE INTO corrections VALUES(?,?,?,?,?)",kind,target,field,value,id);
    if(kind==="users"){
      if(value)q("INSERT OR REPLACE INTO forum_blocks VALUES(?,?,?)",target,"Решение владельца",now);
      else q("DELETE FROM forum_blocks WHERE nick=?",target);
    }
  });
  return Response.json({ok:true,corrections:publicEdits(q)});
}
