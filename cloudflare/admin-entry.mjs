import {handleAdminRequest} from "./admin.mjs";
import files,{version} from "./admin-ui.generated.mjs";
import {securityHeaders} from "./lib/http.mjs";
export {CoverHistory,Riders} from "./admin.mjs";

async function adminAsset(raw){
  const url=new URL(raw);
  const {path:prefix}=globalThis.EnduroDeployment;
  const relative=url.pathname.startsWith(prefix)?"/"+url.pathname.slice(prefix.length):url.pathname;
  const path=relative==="/"?"/index.html":relative;
  if(Object.hasOwn(files,path)){
    const type=path.endsWith(".js")?"text/javascript":path.endsWith(".css")?"text/css":"text/html";
    return new Response(files[path],{headers:securityHeaders({"Content-Type":type+"; charset=utf-8","X-Enduro-Version":version})});
  }
  // Only public feeds and media can come from Pages. Executable assets are bundled.
  if(/\.\.|%2e/i.test(path)||!/^\/assets\/.+\.(?:json|png|jpe?g|webp|svg|gif|avif|woff2?)$/i.test(path)){
    return new Response(null,{status:404,headers:securityHeaders()});
  }
  let upstream;
  try{
    upstream=await fetch(url,{signal:AbortSignal.timeout(8000)});
  }catch{
    return new Response("Ресурс временно недоступен.",{status:502,headers:securityHeaders({"Content-Type":"text/plain; charset=utf-8"})});
  }
  const extra={};
  const contentType=upstream.headers.get("content-type");
  if(contentType)extra["Content-Type"]=contentType;
  if(/\.svg$/i.test(path))extra["Content-Security-Policy"]="default-src 'none'; sandbox";
  return new Response(upstream.body,{status:upstream.status,headers:securityHeaders(extra)});
}
export default {fetch:requestHandler};
function requestHandler(request,env){
  return handleAdminRequest(request,env,adminAsset);
}
