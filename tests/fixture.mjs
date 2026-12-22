import {DatabaseSync} from "node:sqlite";
import {Riders} from "../cloudflare/community.mjs";
export function fixture(options={}) {
  const db=new DatabaseSync(":memory:");
  const storage={
    sql:{exec(sql,...args){if(sql.startsWith("CREATE")){db.exec(sql);return [];}return db.prepare(sql).all(...args);}},
    transactionSync(fn){db.exec("BEGIN");try{fn();db.exec("COMMIT");}catch(err){db.exec("ROLLBACK");throw err;}}
  };
  const env={ADMIN_USERNAME:"Owner",ADMIN_EMAIL:"owner@example.test",ADMIN_PASSWORD_SHA256:"0".repeat(64),ADMIN_SESSION_SECRET:crypto.randomUUID(),...options};
  const riders=new Riders({storage},env);
  env.RIDERS={getByName:()=>({fetch:(url,opts)=>riders.fetch(new Request(url,opts))})};
  return {db,env};
}


export function localApi(env){
  return async(action,data={},token="",extra={})=>{
    const response=await env.RIDERS.getByName("community").fetch("https://riders/",{method:"POST",
      body:JSON.stringify({action,data,token,ip:"local",...extra})});
    return {status:response.status,...await response.json()};
  };
}
