// Публичные параметры одной сборки. Секреты и служебные ключи сюда не помещать.
(() => {
  const DEFAULT_SITE = "https://dedwyshka.github.io/enduro-pulse-demo";
  const DEFAULT_API = "https://enduro-pulse-admin.enduro-pulse-ops-95eb.workers.dev";

  function deployment(site, api, opts = {}) {
    const base = new URL(site);
    const worker = new URL(api);
    for (const url of [base, worker]) {
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
        throw Error("Некорректный адрес проекта");
      }
    }
    if (worker.pathname !== "/") throw Error("Для API укажи только origin");
    const path = base.pathname.replace(/\/+$/, "") + "/";
    const normalizedSite = base.origin + path.slice(0, -1);
    return Object.freeze({
      site: normalizedSite,
      siteUrl: normalizedSite,
      siteOrigin: base.origin,
      path,
      api: worker.origin,
      apiOrigin: worker.origin,
      adminOrigin: worker.origin,
      selfHosted: Boolean(opts?.selfHosted),
      matches(href) {
        const url = new URL(href);
        return url.origin === base.origin && (url.pathname === path.slice(0, -1) || url.pathname.startsWith(path));
      }
    });
  }

  function isManagedOrLocalHost(hostname) {
    const host = String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (!host) return true;
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "0.0.0.0") return true;
    if (/^127\.\d+\.\d+\.\d+$/.test(host)) return true;
    if (host === "github.io" || host.endsWith(".github.io")) return true;
    if (host === "workers.dev" || host.endsWith(".workers.dev")) return true;
    return false;
  }

  function readExplicitOverride() {
    const override = globalThis.EnduroDeploymentOverride;
    if (override && typeof override === "object" && override.site && override.api) {
      return { site: String(override.site), api: String(override.api), selfHosted: Boolean(override.selfHosted) };
    }
    if (typeof document !== "undefined" && typeof document?.querySelector === "function") {
      const siteMeta = document.querySelector('meta[name="enduro-site"]')?.content?.trim();
      const apiMeta = document.querySelector('meta[name="enduro-api"]')?.content?.trim();
      if (siteMeta && apiMeta) return { site: siteMeta, api: apiMeta, selfHosted: true };
    }
    return null;
  }

  function resolveDeployment(loc, override) {
    const explicit = override || readExplicitOverride();
    if (explicit) {
      try {
        return deployment(explicit.site, explicit.api, { selfHosted: explicit.selfHosted });
      } catch {}
    }
    if (loc && loc.protocol === "https:" && loc.origin && !isManagedOrLocalHost(loc.hostname)) {
      try {
        return deployment(loc.origin, loc.origin, { selfHosted: true });
      } catch {}
    }
    return deployment(DEFAULT_SITE, DEFAULT_API, { selfHosted: false });
  }

  deployment.resolve = resolveDeployment;
  const currentLocation = typeof window !== "undefined" && window?.location ? window.location : null;
  globalThis.EnduroDeployment = resolveDeployment(currentLocation);
  if (typeof module !== "undefined") module.exports = deployment;
})();
