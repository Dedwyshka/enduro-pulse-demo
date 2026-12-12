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
      CREATE INDEX IF NOT EXISTS bytime ON entries(created);
      CREATE TABLE IF NOT EXISTS limits(key TEXT PRIMARY KEY,n INTEGER,expires INTEGER);
      CREATE TABLE IF NOT EXISTS respect(sender TEXT,recipient TEXT,PRIMARY KEY(sender,recipient));
      CREATE TABLE IF NOT EXISTS joins(event TEXT,author TEXT,PRIMARY KEY(event,author));`);
  }
  async fetch(request) {
    const {action,data={},token,admin,ip,moderator}=await request.json();
    const q=this.query, now=Date.now();
    const session=await digest(token||"");
    const me=admin ? {nick:this.owner,created:null} : q("SELECT nick,created FROM riders JOIN sessions ON uid=id WHERE token=? AND expires>?",session,now)[0];
    const limited=(key,max)=>{
      q("DELETE FROM limits WHERE expires<=?",now);
      return q("INSERT INTO limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET n=n+1 RETURNING n",key,now+600000)[0].n>max;
    };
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
      if(action==="reports")return Response.json({reports:q("SELECT * FROM entries WHERE kind='report' ORDER BY created DESC LIMIT 200")});
      q("UPDATE entries SET kind='closed' WHERE kind='report' AND id=?",clean(data.target,200));
      return Response.json({ok:true});
    }
    if(action==="load"){
      const entries=q("SELECT * FROM entries WHERE kind NOT IN ('report','closed') ORDER BY created DESC LIMIT 2000").map(x=>({...JSON.parse(x.body),id:x.id,kind:x.kind,target:x.target,author:x.author,created:x.created}));
      const reputation=q("SELECT recipient,count(*) AS total,max(sender=?) AS mine FROM respect GROUP BY recipient",me?.nick||"");
      return Response.json({me,entries,reputation,joins:q("SELECT * FROM joins LIMIT 5000")});
    }
    if(!me||data.as!==me.nick)return fail("Сессия изменилась. Обнови страницу и войди снова.",401);
    if(limited("write:"+me.nick,70))return fail("Слишком много действий, попробуй позже.",429);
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
    if(!text||text.length>4000||(!target&&kind!=="post"))return fail("Проверь текст (1–4000 символов) и получателя.");
    const body={text,replyTo:clean(data.replyTo,32),tag:clean(data.tag,32),motif:["bike","gear","map"].includes(data.motif)?data.motif:null,rating:[1,2,3,4,5].includes(data.rating)?data.rating:5};
    const id=crypto.randomUUID();
    q("INSERT INTO entries VALUES(?,?,?,?,?,?)",id,kind,target,me.nick,JSON.stringify(body),now);
    return Response.json({id,created:now});
  }
}
