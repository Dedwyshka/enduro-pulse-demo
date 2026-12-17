const enc = new TextEncoder();
const hex = data => Array.from(new Uint8Array(data), n => n.toString(16).padStart(2,"0")).join("");
const random = () => hex(crypto.getRandomValues(new Uint8Array(24)));
const digest = async text => hex(await crypto.subtle.digest("SHA-256",enc.encode(text)));
async function derive(password,salt,secret) {
  const key = await crypto.subtle.importKey("raw",enc.encode(password),"PBKDF2",false,["deriveBits"]);
  const hash = await crypto.subtle.deriveBits({name:"PBKDF2",salt:enc.encode(salt),hash:"SHA-256",iterations:100000},key,256);
  const mac = await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return hex(await crypto.subtle.sign("HMAC",mac,hash));
}
const fail = (error,status=400) => Response.json({error},{status});
const clean = (v,len) => typeof v==="string" ? v.trim().slice(0,len) : "";
const newsId = value => typeof value==="string" && /^[A-Za-z0-9_-]{1,120}$/.test(value);
export class Riders {
  constructor(state,env) {
    this.state=state;
    this.secret=env.RIDER_PEPPER || env.ADMIN_SESSION_SECRET;
    this.owner=env.ADMIN_USERNAME;
    const sql=state.storage.sql;
    this.query=(q,...args)=>Array.from(sql.exec(q,...args));
    sql.exec(`CREATE TABLE IF NOT EXISTS riders(id INTEGER PRIMARY KEY,nick TEXT,key TEXT UNIQUE,salt TEXT,pw TEXT,recovery TEXT,created INTEGER);
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER,expires INTEGER);
      CREATE TABLE IF NOT EXISTS entries(id TEXT PRIMARY KEY,kind TEXT,target TEXT,author TEXT,body TEXT,created INTEGER);
      CREATE TABLE IF NOT EXISTS hidden(entry TEXT PRIMARY KEY,report TEXT UNIQUE);
      CREATE TABLE IF NOT EXISTS decisions(report TEXT,entry TEXT,decision TEXT,reason TEXT,moderator TEXT,created INTEGER);
      CREATE INDEX IF NOT EXISTS bytime ON entries(created);
      CREATE TABLE IF NOT EXISTS limits(key TEXT PRIMARY KEY,n INTEGER,expires INTEGER);
      CREATE TABLE IF NOT EXISTS respect(sender TEXT,recipient TEXT,PRIMARY KEY(sender,recipient));
      CREATE TABLE IF NOT EXISTS joins(event TEXT,author TEXT,PRIMARY KEY(event,author));
      CREATE TABLE IF NOT EXISTS news_likes(article TEXT,uid INTEGER,PRIMARY KEY(article,uid));
      CREATE INDEX IF NOT EXISTS news_likes_by_user ON news_likes(uid);`);
  }
  async fetch(request) {
    const {action,data={},token,admin,ip,moderator,adminControl}=await request.json();
    const q=this.query, now=Date.now();
    const session=await digest(token||"");
    const actor=admin ? {nick:this.owner,created:null,uid:0} : q("SELECT nick,created,id AS uid FROM riders JOIN sessions ON uid=id WHERE token=? AND expires>?",session,now)[0];
    const me=actor && {nick:actor.nick,created:actor.created};
    const limited=(key,max)=>{
      q("DELETE FROM limits WHERE expires<=?",now);
      return q("INSERT INTO limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET n=n+1 RETURNING n",key,now+600000)[0].n>max;
    };
    // Only the Worker can set adminControl. Public request fields stay inside data.
    if(adminControl){
      if(adminControl==="attempt")return Response.json({allowed:!limited("owner:"+ip,10)});
      if(adminControl==="otp")return Response.json({allowed:!limited("owner-code:"+data.step,1)});
      const key="revoked:"+session;
      if(adminControl==="revoke"){
        q("DELETE FROM limits WHERE expires<=?",now);
        q("INSERT OR REPLACE INTO limits VALUES(?,1,?)",key,data.expires);
      }
      return Response.json({revoked:!!q("SELECT 1 FROM limits WHERE key=? AND expires>?",key,now).length});
    }
    const articleStats=id=>({
      article:id,
      likes:q("SELECT count(*) AS n FROM news_likes WHERE article=?",id)[0].n,
      liked:!!actor&&!!q("SELECT 1 FROM news_likes WHERE article=? AND uid=?",id,actor.uid).length
    });
    if(action==="newsStats"){
      if(!Array.isArray(data.articles)||data.articles.length>80||!data.articles.every(newsId))return fail("Проверь список новостей.");
      const stats=q(`SELECT value AS article,
        (SELECT count(*) FROM news_likes WHERE article=value) AS likes,
        EXISTS(SELECT 1 FROM news_likes WHERE article=value AND uid=?) AS liked
        FROM json_each(?)`,actor?.uid??-1,JSON.stringify([...new Set(data.articles)]))
        .map(row=>({...row,liked:Boolean(row.liked)}));
      return Response.json({stats});
    }
    if(action==="newsLike"){
      if(!actor)return fail("Войди, чтобы действие было учтено.",401);
      const article=data.article,uid=actor.uid;
      if(!newsId(article)||typeof data.active!=="boolean")return fail("Проверь действие.");
      if(limited("news:"+uid,100))return fail("Слишком много действий, попробуй позже.",429);
      if(data.active){
        if(q("SELECT count(*) AS n FROM news_likes WHERE uid=?",uid)[0].n>=500
            && !q("SELECT 1 FROM news_likes WHERE article=? AND uid=?",article,uid).length)
          return fail("Достигнут лимит понравившихся новостей.",409);
        q("INSERT OR IGNORE INTO news_likes VALUES(?,?)",article,uid);
      }else q("DELETE FROM news_likes WHERE article=? AND uid=?",article,uid);
      return Response.json({stat:articleStats(article)});
    }
    if(action==="logout"){
      q("DELETE FROM sessions WHERE token=? OR expires<=?",session,now);
      return Response.json({clear:true});
    }
    if(["register","login","recover"].includes(action)){
      const nick=clean(data.nick,33), key=nick.toLowerCase(), pass=data.password;
      if(limited("ip:"+ip,30)||limited("nick:"+key,12))return fail("Слишком много попыток. Попробуй через 10 минут.",429);
      if(!/^[\p{L}][\p{L}0-9_-]{2,31}$/u.test(nick)||["constructor","prototype","tostring",this.owner.toLowerCase()].includes(key))return fail("Выбери другой ник. От 3 до 32 букв, цифр, дефисов или подчёркиваний, первая — буква.");
      if(typeof pass!=="string"||pass.length<12||pass.length>128)return fail("Пароль должен содержать от 12 до 128 символов.");
      const row=q("SELECT * FROM riders WHERE key=?",key)[0];
      const invalid=()=>fail("Проверь ник, пароль или резервный код.",401);
      if(action==="register"&&row)return fail("Этот ник уже занят.");
      if(action==="recover"&&(!row||row.recovery!==await digest(clean(data.code,64))))return invalid();
      const salt=action==="login"&&row?row.salt:random();
      const pw=await derive(pass,salt,this.secret);
      const recovery=action==="login"?null:random();
      const rh=recovery && await digest(recovery);
      const next=random(), th=await digest(next);
      const days=data.remember?30:1;
      const current=q("SELECT * FROM riders WHERE key=?",key)[0];
      if(action==="login"&&(!current||current.pw!==pw))return invalid();
      if(action==="register"&&current)return fail("Этот ник уже занят.");
      if(action==="recover"&&current?.recovery!==row.recovery)return invalid();
      this.state.storage.transactionSync(()=>{
        if(action==="register")q("INSERT INTO riders(nick,key,salt,pw,recovery,created) VALUES(?,?,?,?,?,?)",nick,key,salt,pw,rh,now);
        if(action==="recover"){
          q("UPDATE riders SET salt=?,pw=?,recovery=? WHERE id=?",salt,pw,rh,row.id);
          q("DELETE FROM sessions WHERE uid=?",row.id);
        }
        q("DELETE FROM sessions WHERE token=? OR expires<=?",session,now);
        q("INSERT INTO sessions SELECT ?,id,? FROM riders WHERE key=?",th,now+days*86400000,key);
      });
      return Response.json({nick:current?.nick||nick,created:current?.created||now,recovery,next});
    }
    if(action==="reports"||action==="resolve"){
      if(!moderator)return fail("Нет доступа",403);
      const context=row=>{
        const parts=row.target.split(":");
        const type=parts.shift(),id=parts.pop();
        const kind=type==="review"?parts.shift():({forum:"post",freply:"reply",comment:"comment"})[type];
        if(!id||!["post","reply","comment","products","events","rentals"].includes(kind))return;
        const source=q("SELECT * FROM entries WHERE id=? AND kind=?",id,kind)[0];
        if(!source || (kind!=="post" && source.target!==parts.join(":")))return;
        const hidden=q("SELECT report FROM hidden WHERE entry=?",id)[0];
        return {...JSON.parse(source.body),id,author:source.author,kind,hiddenBy:hidden?.report};
      };
      if(action==="reports"){
        const cursor=clean(data.cursor,200);
        const reports=q("SELECT * FROM entries WHERE kind='report' AND (?='' OR (created,id)<(SELECT created,id FROM entries WHERE id=?)) ORDER BY created DESC,id DESC LIMIT 201",cursor,cursor);
        const nextCursor=reports.length>200?reports[199].id:null;
        reports.length=Math.min(200,reports.length);
        for(const row of reports)row.context=context(row);
        const decisions=q("SELECT * FROM decisions ORDER BY rowid DESC LIMIT 50");
        return Response.json({reports,nextCursor,decisions});
      }
      const report=clean(data.target,200),decision=data.decision;
      const reason=clean(data.reason,500);
      const row=q("SELECT * FROM entries WHERE kind='report' AND id=?",report)[0];
      if(!row||!["dismiss","hide","restore"].includes(decision))return fail("Проверь жалобу.");
      const source=context(row);
      if(!reason)return fail("Укажите причину решения.");
      if(decision!=="dismiss"&&!source)return fail("Материал не найден.");
      if(decision==="restore"?source.hiddenBy!==report:source?.hiddenBy===report || (decision==="hide"&&source?.hiddenBy))
        return fail("Решение уже изменилось.",409);
      this.state.storage.transactionSync(()=>{
        if(decision==="hide")q("INSERT INTO hidden VALUES(?,?)",source.id,report);
        else{
          if(decision==="restore")q("DELETE FROM hidden WHERE report=?",report);
          q("UPDATE entries SET kind='closed' WHERE id=?",report);
        }
        q("INSERT INTO decisions VALUES(?,?,?,?,?,?)",report,source?.id||null,decision,reason,this.owner,now);
      });
      return Response.json({ok:true});
    }
    if(action==="load"){
      const cursor=clean(data.cursor,200);
      const rows=q("SELECT * FROM entries WHERE kind NOT IN ('report','closed') AND id NOT IN (SELECT entry FROM hidden) AND (kind!='reply' OR target NOT IN (SELECT entry FROM hidden)) AND (?='' OR (created,id)<(SELECT created,id FROM entries WHERE id=? AND kind NOT IN ('closed','report'))) ORDER BY created DESC,id DESC LIMIT 2001",cursor,cursor);
      const nextCursor=rows.length>2000?rows[1999].id:null;
      rows.length=Math.min(rows.length,2000);
      const ids=new Set(rows.map(x=>x.id));
      const missing=[...new Set(rows.filter(x=>x.kind==="reply"&&!ids.has(x.target)).map(x=>x.target))];
      if(missing.length)rows.push(...q("SELECT * FROM entries WHERE kind='post' AND id NOT IN (SELECT entry FROM hidden) AND id IN (SELECT value FROM json_each(?)) ORDER BY created DESC,id DESC",JSON.stringify(missing)));
      const entries=rows.map(x=>({...JSON.parse(x.body),id:x.id,kind:x.kind,target:x.target,author:x.author,created:x.created}));
      const ratings=q("SELECT kind,target,count(*) AS total,sum(json_extract(body,'$.rating')) AS points FROM entries WHERE id NOT IN (SELECT entry FROM hidden) AND kind IN ('products','events','rentals') GROUP BY kind,target");
      const reputation=q("SELECT recipient,count(*) AS total,max(sender=?) AS mine FROM respect GROUP BY recipient",me?.nick||"");
      const joins=q("SELECT event,count(*) AS count,max(author=?) AS mine FROM joins GROUP BY event ORDER BY event",me?.nick||"")
        .map(({event,count,mine})=>me?{event,count,mine:Boolean(mine)}:{event,count});
      const hiddenIds=q("SELECT entry FROM hidden").map(row=>row.entry);
      return Response.json({me,entries,reputation,joins,ratings,nextCursor,hiddenIds});
    }
    if(!me||data.as!==me.nick)return fail("Сессия изменилась. Обнови страницу и войди снова.",401);
    if(limited("write:"+me.nick,70))return fail("Слишком много действий, попробуй позже.",429);
    if(action==="renewRecovery" && !admin){
      if(limited("renew:"+me.nick,6))return fail("Повтори через 10 минут.",429);
      const row=q("SELECT id,salt,pw FROM riders WHERE nick=?",me.nick)[0];
      if(!row||typeof data.password!=="string"||data.password.length>128||
          await derive(data.password,row.salt,this.secret)!==row.pw)return fail("Проверь текущий пароль.",401);
      const recovery=random(), hash=await digest(recovery);
      if(!q("UPDATE riders SET recovery=? WHERE id=? AND pw=? AND EXISTS (SELECT 1 FROM sessions WHERE token=? AND uid=? AND expires>?) RETURNING id",
        hash,row.id,row.pw,session,row.id,Date.now()).length)return fail("Войди повторно.",401);
      return Response.json({recovery});
    }
    const target=clean(data.target,200),kind=data.kind;
    if(action==="respect"&&target&&target!==me.nick){
      if(!q("SELECT id FROM entries WHERE author=? AND kind IN ('post','reply') LIMIT 1",target).length)return fail("Нет публикаций этого райдера");
      if(data.vote)q("INSERT OR IGNORE INTO respect VALUES(?,?)",me.nick,target);
      else q("DELETE FROM respect WHERE sender=? AND recipient=?",me.nick,target);
      return Response.json({ok:true});
    }
    if(action==="join"&&target){
      if(data.join)q("INSERT OR IGNORE INTO joins VALUES(?,?)",target,me.nick);
      else q("DELETE FROM joins WHERE event=? AND author=?",target,me.nick);
      return Response.json({ok:true});
    }
    if(action!=="publish"||!["post","reply","comment","report","products","rentals","events"].includes(kind))return fail("Неизвестная операция.");
    const text=clean(data.text,4001);
    const review=["products","events","rentals"].includes(kind);
    if(review&&![1,2,3,4,5].includes(data.rating))return fail("Поставь оценку от 1 до 5.");
    if((!review&&!text)||text.length>4000||(!target&&kind!=="post"))return fail("Проверь текст (1–4000 символов) и получателя.");
    const body={text,replyTo:clean(data.replyTo,32),tag:clean(data.tag,32),motif:["bike","gear","map"].includes(data.motif)?data.motif:null,rating:[1,2,3,4,5].includes(data.rating)?data.rating:5};
    const operation=clean(data.operation,64);
    const id=operation?await digest(JSON.stringify([me.nick,operation])):crypto.randomUUID();
    const previous=q("SELECT * FROM entries WHERE id=?",id)[0];
    if(previous){
      if((previous.kind!==kind&&!(previous.kind==="closed"&&kind==="report"))||
          previous.target!==target||previous.body!==JSON.stringify(body))return fail("Данные операции изменились.",409);
      return Response.json({id,created:previous.created,repeated:true});
    }
    q("INSERT INTO entries VALUES(?,?,?,?,?,?)",id,kind,target,me.nick,JSON.stringify(body),now);
    return Response.json({id,created:now});
  }
}
