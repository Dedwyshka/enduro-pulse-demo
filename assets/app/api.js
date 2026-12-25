"use strict";
globalThis.EnduroModules = Object.create(null);
globalThis.EnduroModules.api = function createApi() {
  function loadAsset(src){
    return new Promise((resolve,reject)=>{
      const tag=document.createElement("script");
      tag.src=src;
      tag.onload=resolve;
      tag.onerror=(err)=>{tag.remove();reject(err);};
      document.head.appendChild(tag);
    });
  }
  let mapLoader;
  function loadMap(){
    if(window.L)return Promise.resolve(true);
    return mapLoader??=loadAsset("./assets/vendor/leaflet.js").then(()=>Boolean(window.L)).catch(()=>{mapLoader=null;return false});
  }

  async function getNewsJson(url, timeout = 6500) {
    try{
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeout) });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const payload=await response.json();
      window.EnduroDiagnostics?.feed(url,payload);
      return payload;
    }catch(error){window.EnduroDiagnostics?.feed(url,null);throw error}
  }

  function parsePublisherJsonText(rawText) {
    const text = String(rawText || "").replace(/^\uFEFF/, "").trim();
    if (!text) throw new Error("Empty publisher JSON");
    try {
      return JSON.parse(text);
    } catch (_) {
      // Some WordPress hosts (e.g. Enduro.de) prepend <style>...</style> or HTML warnings before the JSON payload.
    }
    const stripped = text
      .replace(/^\s*(?:<(?:style|script)\b[^>]*>[\s\S]*?<\/(?:style|script)>\s*)+/gi, "")
      .trim();
    if (stripped && stripped !== text) {
      try {
        return JSON.parse(stripped);
      } catch (_) {
        // Fall through to bracket scan.
      }
    }
    const arrayStart = stripped.search(/\[\s*(?:\{|\]|"|\d|true|false|null)/);
    if (arrayStart >= 0) {
      return JSON.parse(stripped.slice(arrayStart));
    }
    const firstBracket = text.indexOf("[");
    if (firstBracket >= 0) {
      return JSON.parse(text.slice(firstBracket));
    }
    throw new Error("Invalid publisher JSON");
  }

  async function getPublisherJson(url, timeout = 9000) {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeout) });
    if (!response.ok) throw new Error("HTTP " + response.status);
    return parsePublisherJsonText(await response.text());
  }

  async function fetchShopCatalogJson(url, timeout = 15000) {
    if (!url || typeof fetch !== "function") return null;
    try {
      const opts = { mode: "same-origin" };
      if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
        opts.signal = AbortSignal.timeout(timeout);
      }
      const response = await fetch(url, opts);
      if (!response?.ok) return null;
      const data = await response.json();
      if (!Array.isArray(data?.products) || !data.products.length) return null;
      return data;
    } catch {
      return null;
    }
  }

  return { loadAsset, loadMap, getNewsJson, getPublisherJson, fetchShopCatalogJson };
};
