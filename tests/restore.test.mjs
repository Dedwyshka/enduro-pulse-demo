import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync,backup} from "node:sqlite";
import {mkdtempSync,unlinkSync,rmdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fixture,localApi} from "./fixture.mjs";
test("EP-07 резервная копия синтетической базы и проверка связей после восстановления",async()=>{
 const {env,db}=fixture(),api=localApi(env),as="TestPilot";
 const {next}=await api("register",{nick:as,password:crypto.randomUUID()});
 const parent=await api("publish",{kind:"post",as,text:"Проверка"},next);
 await api("publish",{kind:"reply",as,text:"Ответ",target:parent.id},next);
 await api("join",{as,target:"event",join:true},next);
 const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(row=>row.name);
 const counts=con=>tables.map(name=>con.prepare("SELECT count(*) n FROM "+name).get().n);
 const dir=mkdtempSync(join(tmpdir(),"ep-restore-")),file=join(dir,"test.sqlite");
 await backup(db,file);
 const restored=new DatabaseSync(file);
 try{
   assert.deepEqual(counts(restored),counts(db));
   assert.equal(restored.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
   assert.equal(restored.prepare("SELECT count(*) n FROM entries r JOIN entries p ON r.target=p.id WHERE r.kind='reply'").get().n,1);
   assert.equal(restored.prepare("SELECT count(*) n FROM sessions s JOIN riders r ON r.id=s.uid").get().n,1);
   assert.equal(restored.prepare("SELECT count(*) n FROM joins j JOIN riders r ON r.nick=j.author").get().n,1);
 }finally{restored.close();db.close();unlinkSync(file);rmdirSync(dir)}
});
