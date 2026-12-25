import {handleAdminRequest} from "./admin.mjs";
import files,{version} from "./admin-ui.generated.mjs";
import {securityHeaders} from "./lib/http.mjs";
export {CoverHistory,Riders} from "./admin.mjs";

const ASSET_MIME={
  json:"application/json; charset=utf-8",
  png:"image/png",
  jpg:"image/jpeg",
  jpeg:"image/jpeg",
  webp:"image/webp",
  svg:"image/svg+xml",
  gif:"image/gif",
  avif:"image/avif",
  woff:"font/woff",
  woff2:"font/woff2",
};

const ADMIN_HTML_CSP=[
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

async function adminAsset(raw){
  const url=new URL(raw);
  const {path:prefix}=globalThis.EnduroDeployment;
  if(!url.pathname.startsWith(prefix)){
    return new Response(null,{status:404,headers:securityHeaders()});
  }
  const relative="/"+url.pathname.slice(prefix.length);
  const path=relative==="/"?"/index.html":relative;
  if(Object.hasOwn(files,path)){
    const type=path.endsWith(".js")?"text/javascript":path.endsWith(".css")?"text/css":"text/html";
    const extra={"Content-Type":type+"; charset=utf-8","X-Enduro-Version":version};
    if(type==="text/html"){
      extra["Referrer-Policy"]="strict-origin-when-cross-origin";
      extra["Content-Security-Policy"]=ADMIN_HTML_CSP;
    }
    return new Response(files[path],{headers:securityHeaders(extra)});
  }
  // Only public feeds and media can come from Pages. Executable assets are bundled.
  const extMatch=/^\/assets\/.+\.(json|png|jpe?g|webp|svg|gif|avif|woff2?)$/i.exec(path);
  if(/\.\.|%2e/i.test(path)||!extMatch){
    return new Response(null,{status:404,headers:securityHeaders()});
  }
  let upstream;
  try{
    upstream=await fetch(url,{signal:AbortSignal.timeout(8000)});
  }catch{
    return new Response("Ресурс временно недоступен.",{status:502,headers:securityHeaders({"Content-Type":"text/plain; charset=utf-8"})});
  }
  if(!upstream.ok){
    const status=upstream.status===404?404:502;
    return new Response(status===404?"Ресурс не найден.":"Ресурс временно недоступен.",{
      status,
      headers:securityHeaders({"Content-Type":"text/plain; charset=utf-8"}),
    });
  }
  const ext=extMatch[1].toLowerCase();
  const extra={"Content-Type":ASSET_MIME[ext]||"application/octet-stream"};
  if(ext==="svg")extra["Content-Security-Policy"]="default-src 'none'; sandbox";
  return new Response(upstream.body,{status:upstream.status,headers:securityHeaders(extra)});
}
export default {fetch:requestHandler};
function requestHandler(request,env){
  return handleAdminRequest(request,env,adminAsset);
}
