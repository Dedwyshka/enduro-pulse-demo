// Производные миниатюры, оригиналы остаются для просмотра в полном разрешении.
const sharp=require("sharp"),fs=require("node:fs"),path=require("node:path");
const root=path.resolve(__dirname,"..");
global.window={};require("../data.js");
async function run(){
 fs.mkdirSync(path.join(root,"assets/thumbs"),{recursive:true});
 async function make(src,name,width){
   await sharp(path.resolve(root,src)).rotate().resize({width,withoutEnlargement:true}).webp({quality:79}).toFile(path.join(root,"assets/thumbs/"+name+".webp"));
 }
 for(const r of window.ENDURO_DATA.rentals){
   if(!/^\.\/assets\/rentals\/r\d+\.\w+$/.test(r.photo))continue;
   await make(r.photo,r.id,560);
   await sharp(path.resolve(root,r.photo)).rotate().resize({width:560,withoutEnlargement:true})
     .avif({quality:55,effort:5}).toFile(path.join(root,"assets/thumbs/"+r.id+".avif"));
   if(["r2","r4","r12"].includes(r.id))await make(r.photo,r.id+"-cover",960);
 }
 await make("assets/news/n1.jpg","n1",620);
}
run().catch(e=>{console.error(e);process.exitCode=1});
