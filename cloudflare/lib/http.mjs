export const encoder = new TextEncoder();

export function hex(bytes) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function randomHex(byteLength = 24) {
  return hex(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export async function sha256Hex(text) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

export function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const fail = (error, status = 400) => Response.json({ error }, { status });

export const clean = (value, len) => (typeof value === "string" ? value.trim().slice(0, len) : "");

export function securityHeaders(extra = {}) {
  return {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    ...extra,
  };
}

export function siteApiHeaders(siteOrigin) {
  return securityHeaders({ "Access-Control-Allow-Origin": siteOrigin, Vary: "Origin" });
}

export function siteApiPreflight(corsHeaders) {
  return new Response(null, {
    status: 204,
    headers: {
      ...corsHeaders,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Max-Age": "600",
    },
  });
}

export function redirect(location, cookie) {
  return new Response(null, {
    status: 303,
    headers: securityHeaders({ Location: location, "Set-Cookie": cookie }),
  });
}

export async function readRequestText(request, maxBytes) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(value, { stream: true });
  }
  return body + decoder.decode();
}

export function bearerToken(request) {
  const authorization = request.headers.get("authorization") || "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
}

export function cookieToken(request, name) {
  const prefix = name + "=";
  const cookie = (request.headers.get("cookie") || "").split(/;\s*/).find((entry) => entry.startsWith(prefix));
  return cookie?.slice(prefix.length) || "";
}

export function stripCookie(request, name) {
  const prefix = name + "=";
  const kept = (request.headers.get("cookie") || "")
    .split(/;\s*/)
    .filter((entry) => entry && !entry.startsWith(prefix));
  const headers = new Headers(request.headers);
  if (kept.length) headers.set("cookie", kept.join("; "));
  else headers.delete("cookie");
  return new Request(request, { headers });
}

export function resolveDeployment(env) {
  const raw = typeof env?.SITE_URL === "string" ? env.SITE_URL.trim() : "";
  if (raw) {
    try {
      const base = new URL(raw);
      if ((base.protocol === "https:" || base.protocol === "http:") && !base.username && !base.password && !base.search && !base.hash) {
        const path = base.pathname.replace(/\/+$/, "") + "/";
        return {
          site: base.origin + path.slice(0, -1),
          siteOrigin: base.origin,
          path,
        };
      }
    } catch {}
  }
  return globalThis.EnduroDeployment;
}
