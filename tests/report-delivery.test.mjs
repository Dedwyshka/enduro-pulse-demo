import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {fixture,localApi} from "./fixture.mjs";
const script=file=>readFileSync(new URL("../assets/"+file,import.meta.url),"utf8");

function formCase(session,request,id="inaccuracyForm"){
  const local=[],messages=[],closed=[],state={session,modal:{},reportedKeys:[]};
  const ctx=vm.createContext({crypto,EnduroModules:{},location:{protocol:"https:",hostname:"site.test"},
    window:{location:{hash:"#/news"},EnduroAdminStore:{addReport:r=>local.push(r)}}});
  vm.runInContext(script("app/modal-submit.js"),ctx);
  const fields={inaccuracyTitle:{value:"База"},inaccuracyDetails:{value:"Адрес"},inaccuracyContact:{value:"@qa"},inaccuracyError:{}};
  const form={id,dataset:{inaccuracyKind:"rental",inaccuracyId:"r5",submitReportKey:"comment:n:1"},
    hasAttribute:()=>false,querySelector:s=>fields[s.slice(1)]||null};
  const app=ctx.EnduroModules.modalSubmit({state,DATA:{},showToast:s=>messages.push(s),closeModal:()=>closed.push(1),
    riderRequest:request,publishEntry:request,saveChange(){},renderActiveView(){}});
  return {local,messages,closed,state,fields,send:()=>app.handleModalSubmit({target:form,preventDefault(){}})};
}
for(const session of [null,{nick:"Tester"}])test("Одна отправка неточности и одно решение: "+(session?.nick||"гость"),async()=>{
  const api=localApi(fixture().env),user=session?await api("register",{...session,password:crypto.randomUUID()}):{};
  const submit=async(action,data)=>api(action,{...data,as:session?.nick},user.next);
  const form=formCase(session,submit);
  await Promise.all([form.send(),form.send()]);
  assert.equal(form.local.length,0);
  assert.equal(form.closed.length,1);
  const admin=(action,data)=>api(action,data,"",{moderator:true});
  const {reports}=await admin("reports");
  assert.equal(reports.length,1);
  assert.equal(reports[0].author,session?.nick||"Гость");
  assert.equal(reports[0].target,"inaccuracy:rental:r5");
  assert.equal(reports[0].context.contact,"@qa");
  assert.equal((await api("load")).entries.length,0);
  assert.equal((await admin("resolve",{target:reports[0].id,decision:"dismiss",reason:"Тест"})).ok,true);
  const after=await admin("reports");
  assert.equal(after.reports.length,0);
  assert.equal(after.decisions.length,1);
});
for(const id of ["inaccuracyForm","reportForm"])test("Нет ложного успеха при недоступном сервере: "+id,async()=>{
  for(const send of [async()=>null,async()=>{throw Error("offline")},async()=>({ok:false})]){
    const f=formCase({nick:"Tester"},send,id);
    await f.send();
    assert.equal(f.local.length,0);assert.equal(f.closed.length,0);
    assert.deepEqual(f.state.reportedKeys,[]);assert.ok(f.messages.length);
    assert.equal(f.fields.inaccuracyDetails.value,"Адрес");
  }
});
test("Сбой решения не изменяет статус и журнал",async()=>{
  const ctx=vm.createContext({});
  vm.runInContext(script("admin/ui-moderation.js"),ctx);
  const changed=[],messages=[];
  const ui=ctx.EnduroAdminModules.uiModeration({shared:{getStore:()=>({updateReportState:()=>changed.push(1)}),
    getActiveData:()=>({}),getActiveNick:()=>"Owner",notify:m=>messages.push(m),rt:{}},
    actions:{rebuildReportIndex(){},updateOwnerBarCounts(){}},hooks:{}});
  for(const action of ["dismiss","resolve","delete-report","restore","delete","approve-media","hide-media"]){
    const ok=await ui.performModerationAction({request:async()=>null},{id:"123",source:"server"},action);
    assert.equal(ok,false);assert.equal(changed.length,0);
  }
  assert.equal(messages.length,7);
});

test("Повтор после потери ответа не дублирует жалобу, другая форма независима",async()=>{
  const api=localApi(fixture().env),ids=[];
  const request=async(action,data)=>{
    const result=await api(action,data);
    ids.push(result.id);
    return ids.length===1 ? null : result;
  };
  const form=formCase(null,request);
  await form.send();
  assert.equal(form.closed.length,0);
  assert.match(form.fields.inaccuracyError.textContent,/не подтверждена/);
  await form.send();
  assert.equal(form.closed.length,1);
  assert.ok(ids[0]);assert.equal(ids[0],ids[1]);
  await formCase(null,request).send();
  assert.notEqual(ids[0],ids[2]);
  assert.equal((await api("reports",{},"",{moderator:true})).reports.length,2);
});
test("Обычная жалоба не получает локальную копию после подтверждения",async()=>{
  const form=formCase({nick:"Tester"},async()=>({id:"report-1"}),"reportForm");
  await form.send();
  assert.equal(form.local.length,0);assert.equal(form.closed.length,1);
  assert.deepEqual(form.state.reportedKeys,["comment:n:1"]);
});
test("Гостевая форма принимает только неточности и ограничивает частоту",async()=>{
  const api=localApi(fixture().env);
  const data={title:"Клуб",details:"Адрес",target:"inaccuracy:rental:r5",operation:crypto.randomUUID()};
  assert.equal((await api("inaccuracy",{...data,target:"other"})).status,400);
  const other=localApi(fixture().env);
  for(let i=0;i<6;i++)assert.equal((await other("inaccuracy",{...data,operation:crypto.randomUUID()})).status,200);
  assert.equal((await other("inaccuracy",data)).status,429);
});
test("Если очередь не обновилась, сохраняются предыдущие данные и показывается ошибка",async()=>{
  const ctx=vm.createContext({});
  vm.runInContext(script("admin/ui-actions.js"),ctx);
  const rt={reportsReqId:0,reportsState:{reports:[{id:"old"}],decisions:[{id:"event"}]}};
  const ui=ctx.EnduroAdminModules.uiActions({shared:{rt,getStore:()=>({getMergedReports:()=>[]}),getActiveData:()=>({})},hooks:{}});
  await ui.refreshReports({request:async()=>null});
  assert.equal(rt.reportsState.error,true);
  assert.equal(rt.reportsState.reports[0].id,"old");
  assert.equal(rt.reportsState.decisions[0].id,"event");
  await ui.refreshReports({request:async()=>({reports:[],decisions:[]})});
  assert.equal(rt.reportsState.error,false);
  assert.equal(rt.reportsState.reports.length,0);
});
