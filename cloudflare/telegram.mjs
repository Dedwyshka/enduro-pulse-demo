// OpenID Connect, authorization code + PKCE. Не запрашиваем телефон или профиль.
const issuer="https://oauth.telegram.org";
const enc=new TextEncoder();
const decode=s=>Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")),x=>x.charCodeAt(0));
const json=s=>JSON.parse(new TextDecoder().decode(decode(s)));
export async function beginTelegram(client,redirect,state,verifier){
  const hash=await crypto.subtle.digest("SHA-256",enc.encode(verifier));
  const challenge=btoa(String.fromCharCode(...new Uint8Array(hash))).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
  return issuer+"/auth?"+new URLSearchParams({client_id:client,redirect_uri:redirect,response_type:"code",
    scope:"openid",state,code_challenge:challenge,code_challenge_method:"S256"});
}
export async function telegramSubject({client,secret,redirect,code,verifier},transport=fetch){
  const signal=AbortSignal.timeout(9000);
  const token=await transport(issuer+"/token",{method:"POST",signal,redirect:"error",
    headers:{Authorization:"Basic "+btoa(client+":"+secret)},
    body:new URLSearchParams({grant_type:"authorization_code",code,redirect_uri:redirect,client_id:client,code_verifier:verifier})});
  if(!token.ok)throw Error("Telegram");
  const parts=(await token.json()).id_token.split(".");
  if(parts.length!==3)throw Error("JWT");
  const [h,p,s]=parts,header=json(h);
  if(header.alg!=="RS256"||!header.kid)throw Error("JWT");
  const keys=await transport(issuer+"/.well-known/jwks.json",{signal,redirect:"error"});
  if(!keys.ok)throw Error("JWKS");
  const jwk=(await keys.json()).keys.find(k=>k.kid===header.kid&&k.kty==="RSA"&&(!k.use||k.use==="sig"));
  const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  if(!await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,decode(s),enc.encode(h+"."+p)))throw Error("JWT");
  const claims=json(p),now=Date.now()/1000;
  if(claims.iss!==issuer||String(claims.aud)!==client||!Number.isSafeInteger(claims.exp)||claims.exp<=now||
     !Number.isSafeInteger(claims.iat)||claims.iat>now+60||claims.iat<now-600||typeof claims.sub!=="string"||
     !claims.sub||claims.sub.length>255)throw Error("JWT");
  return claims.sub;
}
