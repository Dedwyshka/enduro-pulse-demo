const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const Crop = require("../assets/profile-crop.js");
const app = require("./helpers/modules.cjs")("storage", "ui", "art", "profile", "dialogs", "modal-events");
const section = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));
const fn = name => section("  function " + name + "(", "\n  }") + "\n  }";
const center = {x: 50, y: 50, zoom: 100};

test("Старое фото занимает центр, повреждённые параметры не дают пустых краёв и произвольных стилей", () => {
  assert.deepEqual(Crop.normalize(), center);
  assert.deepEqual(Crop.normalize({x:150, y:-14, zoom:45}), {x:100, y:0, zoom:100});
  assert.deepEqual(Crop.normalize({x:Infinity, y:"20%;color:red", zoom:1000}), {...center,zoom:300});
  assert.equal(Crop.style({x:25,y:80,zoom:145}), "object-position:25% 80%;transform-origin:25% 80%;transform:scale(1.45);");
});

test("Перетаскивание: панорама в квадрате, портрет в шапке, увеличение и ограничение по краям", () => {
  const box = {width:100, height:100, imageWidth:800, imageHeight:400};
  assert.deepEqual(Crop.cropAfterDrag(center, 20, 50, box), {...center, x:30});
  assert.deepEqual(Crop.cropAfterDrag(center, -300, -20, box), {...center, x:100});
  assert.deepEqual(Crop.cropAfterDrag({...center,zoom:200}, 30, -20, box), {x:40, y:70, zoom:200});
  const banner = {width:300, height:100, imageWidth:400, imageHeight:800};
  assert.deepEqual(Crop.cropAfterDrag(center, -30, -50, banner), {...center, y:60});
  assert.deepEqual(Crop.cropAfterDrag(center, -30, -50, {...banner,width:0}), center);
});

function fileControl() {
  const attrs = new Set();
  return {files:[{type:"image/jpeg",size:256}], isConnected:true, attrs,
    setAttribute: name => attrs.add(name), removeAttribute: name => attrs.delete(name)};
}

test("Последняя загрузка выигрывает: A → B, пресет и закрытие модалки не дают старому декоду вернуть фото", async () => {
  const input = fileControl(), saves = [], callbacks = [];
  const upload = () => Crop.upload(input, "avatar", value => saves.push(value), assert.fail,
    () => new Promise(resolve => callbacks.push(resolve)));
  const a = upload(), b = upload();
  assert.ok(input.attrs.has("data-photo-pending"));
  callbacks[1]("B"); await b;
  callbacks[0]("A"); await a;
  assert.deepEqual(saves,["B"]);
  assert.ok(!input.attrs.has("data-photo-pending"));
  const c = upload(); Crop.cancel(input); callbacks[2]("C"); await c;
  const d = upload(); input.isConnected = false; callbacks[3]("D"); await d;
  assert.deepEqual(saves,["B"]);
  assert.equal(input.attrs.size,0);
});

test("Слишком большой и битый файл сохраняют предыдущий результат и не блокируют форму", async () => {
  const input = fileControl(), errors = [];
  let previous = "предыдущий фон";
  const upload = decode => Crop.upload(input,"banner",v=>{previous=v;},err=>errors.push(err),decode);
  input.files[0].size = 25 * 1024 * 1024;
  await upload();
  assert.match(errors[0], /24 МБ/);
  input.files[0].size = 320;
  await upload(async () => { throw new Error("Битый файл"); });
  assert.equal(errors[1],"Битый файл");
  assert.equal(previous,"предыдущий фон");
  assert.equal(input.attrs.size,0);
});

test("U43 регистрация не запрашивает фото и не сбрасывает сохранённый аватар",()=>{
  assert.doesNotMatch(app,/authDraftAvatar|regAvatarFile|regPreviewAvatar/);
  assert.match(app,/id="setAvatarFile"/);
});

test("Аватар и фон настраиваются отдельно; локальная перезагрузка сохраняет оба кадра и соседние поля", () => {
  const db = new Map(), nick = "Райдер";
  const localStorage = {getItem:k=>db.get(k)??null,setItem:(k,v)=>db.set(k,v)};
  const state = {session:{nick},favorites:{},settingsDraftAvatarPreset:"helmet", settingsDraftBannerPreset:"forest",
    settingsDraftAvatarUrl:"data:image/png;base64,AAA", settingsDraftBannerUrl:"data:image/png;base64,BBB",
    settingsDraftCrop:{avatar:{x:13,y:43,zoom:165},banner:{x:72,y:82,zoom:228}}};
  const DATA = {users:{[nick]:{nick,city:"Коломна",bike:"Эндуро"}},news:[],rentals:[]};
  const user = DATA.users[nick];
  const ctx = vm.createContext({DATA,state,user,EnduroProfileCrop:Crop,window:{localStorage},localStorage,
    structuredClone, getCurrentUser:()=>DATA.users[nick], normalizeAvatarPreset:x=>x,normalizeBannerPreset:x=>x});
  vm.runInContext(['const USERDATA_STORAGE_KEY="prefs";',section("  function prefKey()", "  function getCurrentUser()"),
    fn("esc"),fn("renderAvatarInner"),fn("renderBannerArtwork"),"loadUserData();",
    section('      user.avatarPreset = state.settingsDraftAvatarPreset', '      user.avatarRing =')].join("\n"),ctx);
  assert.ok(ctx.saveUserData());
  DATA.users[nick]={nick};
  ctx.loadUserData();
  const current=DATA.users[nick];
  assert.equal(current.avatarPreset,"helmet");
  assert.equal(current.bannerPreset,"forest");
  assert.equal(current.city,"Коломна");
  assert.equal(current.bike,"Эндуро");
  assert.match(ctx.renderAvatarInner(current),/object-position:13% 43%;.*scale\(1\.65\)/);
  assert.match(ctx.renderBannerArtwork(current),/object-position:72% 82%;.*scale\(2\.28\)/);
});

test("Щипок сохраняет пиксель под серединой жеста и возвращается к 1× при сведении", () => {
  const box = {width:160,height:160,imageWidth:800,imageHeight:800};
  const from = {x:52,y:38}, to = {x:62,y:64};
  assert.deepEqual(Crop.cropAfterPinch(center, from, to, 2, box), {x:26.25,y:7.5,zoom:200});
  const zoomed = {x:41,y:43,zoom:200};
  assert.equal(Crop.cropAfterPinch(zoomed, from, to, 10, box).zoom,300);
  assert.equal(Crop.cropAfterPinch(zoomed, from, to, 0, box).zoom,100);
});

function editorFixture({hasPhoto = true} = {}) {
  const element = (dataset={}) => ({
    dataset,style:{},handlers:{},attrs:new Map(),
    setAttribute(k,v){this.attrs.set(k,v);},removeAttribute(k){this.attrs.delete(k);},
    hasAttribute(k){return this.attrs.has(k);},getAttribute(k){return this.attrs.get(k);},
    toggleAttribute(k,forced){if(forced)this.setAttribute(k,"");else this.removeAttribute(k);},
    addEventListener(name,fn){this.handlers[name]=fn;}, scrollIntoView(){},
    focus(){this.focused = true;}, click(){this.clicked = (this.clicked || 0) + 1;}
  });
  const form=element(), panel=element(), workspace=element(), title=element(), launcher=element({frameSelect:"avatar"});
  const stage=element(), stageImg=element(), img=element(), input=Object.assign(element(),{isConnected:true}), pencil=element();
  const captures=new Set(), classes=new Set();
  stage.setPointerCapture=id=>captures.add(id);
  stage.hasPointerCapture=id=>captures.has(id);
  stage.releasePointerCapture=id=>captures.delete(id);
  stage.classList={add:n=>classes.add(n),remove:n=>classes.delete(n)};
  stage.getBoundingClientRect=()=>({left:0,top:0,width:160,height:160});
  stage.querySelector=()=>stageImg;
  workspace.querySelector=()=>element();
  stageImg.naturalWidth=800;
  stageImg.naturalHeight=800;
  img.setAttribute("src","test.jpg");
  form.querySelector=s=>s==="[data-photo-editor]"?panel:
    s.includes("#setAvatarFile")?input:
    s.includes('data-photo-pencil="avatar"')?pencil:
    hasPhoto && s.includes('data-frame-target="avatar"')?img:null;
  panel.querySelector=s=>s===".frame-workspace"?workspace:s==="#pictureFrameTitle"?title:s.includes("stage")?stage:launcher;
  panel.querySelectorAll=s=>s==="[data-frame-select]"?[launcher]:[];
  const draft={avatar:{...center}}, editor=Crop.install(form,draft);
  const event=(type,id,x,y)=>stage.handlers[type]({pointerId:id,clientX:x,clientY:y,pointerType:"touch",button:0});
  const button=attr=>panel.handlers.click({target:{closest:()=>({dataset:{},hasAttribute:k=>k===attr})}});
  return {form,editor,draft,event,button,workspace,captures, input, img, pencil, panel};
}

test("Два пальца, отпускание одного и отмена возвращают исходный кадр без скачка",()=>{
  const {editor,draft,event,button,form,workspace,captures}=editorFixture();
  let restored = false;
  editor.begin("avatar",{previous:{...center},restore:()=>{restored=true;}});
  assert.ok(form.attrs.has("data-photo-editing"));
  event("pointerdown",1,65,80);
  event("pointerdown",2,95,80);
  event("pointermove",1,50,80);
  event("pointermove",2,110,80);
  assert.deepEqual(draft.avatar,{x:50,y:50,zoom:200});
  event("pointerup",2,110,80);
  captures.delete(2); // Native implicit release after pointerup.
  event("lostpointercapture",2,110,80);
  event("pointermove",1,65,80);
  assert.deepEqual(draft.avatar,{x:40.63,y:50,zoom:200});
  button("data-frame-cancel");
  assert.deepEqual(draft.avatar,center);
  assert.ok(restored && workspace.hidden);
  assert.equal(form.attrs.size,0);
  assert.equal(captures.size,0);
});

test("Карандаш открывает кадр своего фото или системный выбор файла без дублирующей кнопки", () => {
  const own = editorFixture();
  assert.ok(own.panel.hidden);
  own.editor.open("avatar");
  assert.ok(!own.workspace.hidden && !own.panel.hidden);
  assert.equal(own.input.clicked,undefined);
  assert.equal(own.pencil.getAttribute("aria-expanded"),"true");
  own.button("data-frame-replace");
  assert.equal(own.input.clicked,1);
  own.button("data-frame-done");
  assert.ok(own.panel.hidden && own.pencil.focused);
  const preset = editorFixture({hasPhoto:false});
  preset.editor.open("avatar");
  assert.equal(preset.input.clicked,1);
  assert.ok(preset.panel.hidden && preset.pencil.focused);
});

test("Отмена цепочки замен возвращает исходный кадр и гасит ещё не загруженный файл", async () => {
  const {editor,draft,button,input,img,form} = editorFixture();
  draft.avatar = {x:23,y:75,zoom:182};
  editor.open("avatar");
  draft.avatar = {...center};
  img.setAttribute("src","B");
  editor.begin("avatar",{previous:{x:1,y:2,zoom:100},restore:()=>img.setAttribute("src","A")});
  img.setAttribute("src","C");
  editor.begin("avatar",{previous:{...center},restore:()=>img.setAttribute("src","B")});
  let decode;
  input.files=[{type:"image/jpeg",size:256}];
  const pending = Crop.upload(input,"avatar",v=>img.setAttribute("src",v),assert.fail,()=>new Promise(resolve=>decode=resolve));
  button("data-frame-done");
  assert.ok(form.attrs.has("data-photo-editing"));
  button("data-frame-cancel");
  decode("D"); await pending;
  assert.equal(img.getAttribute("src"),"A");
  assert.deepEqual(draft.avatar,{x:23,y:75,zoom:182});
  assert.equal(form.attrs.size,0);
});

test("В собственном профиле и настройках переиспользуется доступный карандаш; у чужого он не выводится", () => {
  const pencilHtml = vm.runInNewContext(fn("renderProfilePhotoPencil")+"\nrenderProfilePhotoPencil('banner',true)");
  assert.match(pencilHtml,/type="button" data-open-photo-settings="banner"/);
  assert.match(pencilHtml,/aria-label="Редактировать фон"/);
  assert.match(pencilHtml,/<svg[^>]*aria-hidden="true"/);
  const profile = section("<section class=\"profile-card rider-card\">",'<section class="rider-activity">');
  assert.match(profile,/isOwn \? renderProfilePhotoPencil\("avatar", true\) : ""/);
  assert.match(profile,/isOwn \? renderProfilePhotoPencil\("banner", true\) : ""/);
  const settings = section('id="settingsPanel-appearance"','id="settingsPanel-privacy"');
  assert.match(settings,/id="setAvatarFile"[^>]+hidden/);
  assert.match(settings,/id="setBannerFile"[^>]+hidden/);
  assert.doesNotMatch(settings,/Загрузить фон|Загрузить фото/);

  const avatarPencilHtml = vm.runInNewContext(fn("renderProfilePhotoPencil")+"\nrenderProfilePhotoPencil('avatar',true)");
  assert.match(pencilHtml,/<svg width="12" height="12"/);
  assert.match(avatarPencilHtml,/<svg width="11" height="11"/);
  const css = require("../scripts/css-manifest.cjs").readCombinedCss();
  const pencilCss = [...css.matchAll(/[^{}]*\.profile-photo-(?:anchor|pencil)[^{}]*\{[^{}]*\}/g)].map(match=>match[0]).join("\n");
  assert.match(pencilCss,/\.profile-photo-pencil--banner\s*\{[^}]*width:\s*26px;\s*height:\s*26px;/);
  assert.match(pencilCss,/\.profile-photo-pencil--avatar\s*\{[^}]*width:\s*21px;\s*height:\s*21px;/);
  assert.match(pencilCss,/\.profile-photo-pencil::after\s*\{/);
  assert.match(pencilCss,/\[data-theme="light"\]\s*\.profile-photo-pencil--avatar/);
  assert.doesNotMatch(pencilCss,/width:\s*4[04]px/);
});

test("Пустой MIME в WebKit допускает настоящий WebP и JPEG, но не подмену расширения",async()=>{
 const webp=fs.readFileSync(require.resolve("../assets/thumbs/r1.webp"));
 assert.equal(await Crop.supportedPhoto(new File([webp],"photo.webp")),true);
 assert.equal(await Crop.supportedPhoto(new File([Uint8Array.of(255,216,255)],"x")),true);
 assert.equal(await Crop.supportedPhoto(new File([webp],"x",{type:"text/plain"})),false);
 for(const body of ["текст","<svg></svg>","RIFF1234WAVE","RIFF"]){
   await assert.rejects(Crop.prepare(new File([body],"photo.webp"),"avatar"),/Выберите фотографию/);
 }
});
