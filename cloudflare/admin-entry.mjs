import {handleAdminRequest} from "./admin.mjs";
import files,{version} from "./admin-ui.generated.mjs";
export {CoverHistory,Riders} from "./admin.mjs";

function adminAsset(raw){
  const url=new URL(raw);
  const {path:prefix}=globalThis.EnduroDeployment;
  const relative=url.pathname.startsWith(prefix)?"/"+url.pathname.slice(prefix.length):url.pathname;
  const path=relative==="/"?"/index.html":relative;
  if(Object.hasOwn(files,path)){
    const type=path.endsWith(".js")?"text/javascript":path.endsWith(".css")?"text/css":"text/html";
    return new Response(files[path],{headers:{"Content-Type":type+"; charset=utf-8","Cache-Control":"no-store","X-Enduro-Version":version}});
  }
  // Only public feeds and media can come from Pages. Executable assets are bundled.
  if(!/^\/assets\/.+\.(?:json|png|jpe?g|webp|svg|gif|avif|woff2?)$/i.test(path))return new Response(null,{status:404});
  return fetch(url);
}
export default {fetch:requestHandler};
function requestHandler(request,env){
  return handleAdminRequest(request,env,adminAsset);
}
