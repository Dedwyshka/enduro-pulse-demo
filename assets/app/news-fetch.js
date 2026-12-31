"use strict";
globalThis.EnduroModules.newsFetch = function createNewsFetch({
    getEntityImages, CYRILLIC_RE, isPromoNews, pickHdPublisherCover, feedText, feedUrl,
    getNewsJson, getPublisherJson, isDuplicateOrOverlapNewsText, dedupeNewsTextList,
    truncateNewsPreview, extractNewsHtmlParagraphs, loadMotoGlossary, translateMotoNews,
    sanitizeNewsRuText, classifyNewsRegionAndCategory
  }) {
  function publisherApi(source, resource) {
    const origin = new URL(source.rss).origin;
    if (source.postLookup === "slug") {
      const url = new URL("/", origin);
      url.searchParams.set("rest_route", "/wp/v2/" + resource);
      return url;
    }
    return new URL("/wp-json/wp/v2/" + resource, origin);
  }

  async function fetchPublisherCovers(source, links) {
    if (typeof window === "object" && /^https?:$/i.test(String(window?.location?.protocol || "")) && globalThis.ENDURO_ENABLE_BROWSER_LIVE_NEWS !== true) {
      return new Map();
    }
    const endpoint = publisherApi(source, "posts");
    const lookup = source.postLookup === "wp" ? "slug" : source.postLookup;
    const keys = new Map();
    for (const link of links) {
      let article;
      try { article = new URL(link); } catch (_) { continue; }
      if (article.origin !== endpoint.origin) continue;
      const slug = article.pathname.split("/").filter(Boolean).at(-1) || "";
      const key = lookup === "include" ? slug.match(/-(\d+)$/)?.[1] : slug;
      if (key && /^[a-z0-9-]+$/i.test(key)) keys.set(key, link);
    }
    if (!keys.size) return new Map();

    endpoint.searchParams.set(lookup, [...keys.keys()].join(","));
    endpoint.searchParams.set("_fields", "id,slug,featured_media,yoast_head_json.og_image,jetpack_featured_media_url");
    const rawPosts = await getPublisherJson(endpoint, 9000);
    const posts = Array.isArray(rawPosts) ? rawPosts : [];
    const covers = new Map();
    const mediaLinks = new Map();
    for (const post of posts) {
      const link = keys.get(String(lookup === "include" ? post.id : post.slug));
      if (!link) continue;
      const cover = pickHdPublisherCover(post);
      if (cover) covers.set(link, cover);
      else if (Number.isSafeInteger(post.featured_media) && post.featured_media > 0) {
        const articles = mediaLinks.get(post.featured_media) || [];
        articles.push(link);
        mediaLinks.set(post.featured_media, articles);
      }
    }

    if (mediaLinks.size) {
      const media = publisherApi(source, "media");
      media.searchParams.set("include", [...mediaLinks.keys()].join(","));
      media.searchParams.set("_fields", "id,source_url");
      const rawImages = await getNewsJson(media).catch(() => []);
      const images = Array.isArray(rawImages) ? rawImages : [];
      for (const image of images) {
        const url = feedUrl(image.source_url);
        if (url) for (const link of mediaLinks.get(image.id) || []) covers.set(link, url);
      }
    }
    return covers;
  }

  async function fetchPublisherItems(source) {
    if (typeof window === "object" && /^https?:$/i.test(String(window?.location?.protocol || "")) && globalThis.ENDURO_ENABLE_BROWSER_LIVE_NEWS !== true) {
      return null;
    }
    async function fetchRssItems() {
      const endpoint = new URL("https://api.rss2json.com/v1/api.json");
      endpoint.searchParams.set("rss_url", source.rss);
      const feed = await getNewsJson(endpoint).catch(() => null);
      if (feed?.status !== "ok" || !Array.isArray(feed.items)) return null;
      return feed.items
        .filter((item) => {
          const title = feedText(item.title);
          const desc = feedText(item.content || item.description || "");
          if (isPromoNews(item.link, title, desc)) return false;
          return !source.topic || source.topic.test(`${title} ${desc}`);
        })
        .slice(0, 8);
    }

    if (!source.postLookup) return fetchRssItems();
    const buildDirectUrl = (includeContent) => {
      const direct = publisherApi(source, "posts");
      if (source.categories) direct.searchParams.set("categories", source.categories);
      direct.searchParams.set("per_page", "12");
      direct.searchParams.set("_embed", "wp:featuredmedia");
      direct.searchParams.set(
        "_fields",
        includeContent
          ? "date_gmt,link,title,excerpt,content,yoast_head_json.og_image,jetpack_featured_media_url,_embedded,_links"
          : "date_gmt,link,title,excerpt,yoast_head_json.og_image,jetpack_featured_media_url,_embedded,_links"
      );
      return direct;
    };

    let posts = null;
    try {
      posts = await getPublisherJson(buildDirectUrl(true));
      if (!Array.isArray(posts) || !posts.length) posts = null;
    } catch (_) {
      posts = null;
    }

    if (!posts) {
      try {
        posts = await getPublisherJson(buildDirectUrl(false));
        if (!Array.isArray(posts) || !posts.length) posts = null;
      } catch (_) {
        posts = null;
      }
    }

    if (!posts) return fetchRssItems();

    return posts
      .filter((post) => !isPromoNews(post.link, feedText(post.title?.rendered), feedText(post.excerpt?.rendered || post.content?.rendered)))
      .map((post) => ({
        title: post.title?.rendered,
        description: post.excerpt?.rendered,
        content: post.content?.rendered || "",
        pubDate: post.date_gmt,
        link: post.link,
        coverVariants: source.coverSizes?.map((size) => pickHdPublisherCover(post, size)),
        thumbnail: pickHdPublisherCover(post)
      }));
  }

  async function fetchPagesNews(source, knownByUrl, checkCover) {
    if (typeof window === "object" && /^https?:$/i.test(String(window?.location?.protocol || "")) && globalThis.ENDURO_ENABLE_BROWSER_LIVE_NEWS !== true) {
      return { failed: false, incomplete: false, items: [] };
    }
    const emptyGlossary = { titleOverrides: {}, summaryOverrides: {} };
    const [posts, glossary] = await Promise.all([
      fetchPublisherItems(source),
      loadMotoGlossary().catch((err) => {
        if (source.language === "ru") return emptyGlossary;
        throw err;
      })
    ]);
    if (!posts) return { failed: true, incomplete: true, items: [] };
    const entries = posts.map((item) => ({
      item,
      link: feedUrl(item.link),
      article: { title: feedText(item.title), source: source.name, stage: "Издатель" },
      images: [item.coverVariants, feedUrl(item.enclosure?.link), feedUrl(item.thumbnail)].flat().filter(Boolean)
    })).filter(({ item, link }) => {
      if (!link || isPromoNews(link, feedText(item.title), feedText(item.description || item.content))) return false;
      const known = knownByUrl.get(link);
      return !known || !getEntityImages(known).length;
    });
    const directCovers = [];
    if (source.coverSizes) {
      const batchSize = 3;
      for (let start = 0; start < entries.length; start += batchSize) {
        const covers = await Promise.all(entries.slice(start, start + batchSize).map(async ({ images, article }) => {
          for (const url of new Set(images)) {
            if (await checkCover(url, article)) return url;
          }
        }));
        directCovers.push(...covers);
      }
    } else {
      directCovers.push(...await Promise.all(entries.map(async ({ images, article }) => {
        const valid = await Promise.all(images.map((url) => checkCover(url, article)));
        return images.find((_, index) => valid[index]);
      })));
    }
    const coversRequest = source.postLookup
      ? fetchPublisherCovers(source, entries.filter((_, index) => !directCovers[index]).map(({ link }) => link)).catch(() => new Map())
      : Promise.resolve(new Map());
    const items = await Promise.allSettled(entries.map(async ({ item, link, article }, index) => {
      const cover = directCovers[index] || (await coversRequest).get(link);
      if (!directCovers[index] && !(await checkCover(cover, { ...article, stage: "Запасной источник" }))) return null;
      const known = knownByUrl.get(link);
      if (known) return { id: known.id, title: known.title, image: cover, sources: known.sources };
      const rawTitle = feedText(item.title);
      const extractedParagraphs = extractNewsHtmlParagraphs(item.content, item.description, 6);
      const rawDesc = extractedParagraphs[0] || feedText(item.description);
      if (isPromoNews(link, rawTitle, extractedParagraphs.join(" ") || rawDesc)) return null;
      const rawDate = String(item.pubDate || "").trim();
      const isoCandidate = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(rawDate)
        ? rawDate.replace(" ", "T")
        : "";
      const date = new Date(
        isoCandidate
          ? (/(?:Z|[+-]\d\d:\d\d)$/.test(isoCandidate) ? isoCandidate : isoCandidate + "Z")
          : rawDate
      );
      if (!rawTitle || !Number.isFinite(+date)) return null;

      let key;
      if (typeof crypto !== "undefined" && crypto?.subtle?.digest) {
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(item.link));
        key = Array.from(new Uint8Array(digest).slice(0, 10), (byte) => byte.toString(16).padStart(2, "0")).join("");
      } else {
        let h1 = 2166136261, h2 = 33554467;
        for (const ch of String(item.link || "")) {
          const c = ch.charCodeAt(0);
          h1 = Math.imul(h1 ^ c, 16777619);
          h2 = Math.imul(h2 ^ c, 2246822519);
        }
        key = ((h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0")).slice(0, 20);
      }
      const id = "live_" + source.slug + "_" + key;
      const originalRussian = source.language === "ru";
      const context = rawTitle + " " + rawDesc;
      const rawTitleTranslated = glossary.titleOverrides[id] || (originalRussian ? rawTitle
        : await translateMotoNews(rawTitle.slice(0, 260), context, glossary, source.language));
      const title = glossary.titleOverrides[id]
        || (typeof sanitizeNewsRuText === "function" ? sanitizeNewsRuText(rawTitleTranslated, context, true) : rawTitleTranslated);
      if (!CYRILLIC_RE.test(title)) throw new Error("Russian translation unavailable");
      const summaryOverride = glossary.summaryOverrides[id];
      const sourceParagraphs = [];
      let totalSourceChars = 0;
      for (const para of extractedParagraphs) {
        if (sourceParagraphs.length >= 6) break;
        if (sourceParagraphs.length >= 2 && totalSourceChars + para.length > 2600) break;
        sourceParagraphs.push(para);
        totalSourceChars += para.length;
      }

      let fullText = [];
      if (originalRussian) {
        fullText = dedupeNewsTextList(sourceParagraphs.filter((para) => CYRILLIC_RE.test(para)));
      } else if (sourceParagraphs.length) {
        const translatedParts = await Promise.all(
          sourceParagraphs.map((para) =>
            translateMotoNews(para, context, glossary, source.language).catch(() => "")
          )
        );
        fullText = dedupeNewsTextList(translatedParts.filter((para) => CYRILLIC_RE.test(para)));
      }

      const rawExcerpt = feedText(item.description);
      let summary = [];
      if (summaryOverride) {
        summary = [summaryOverride];
        if (fullText.length < 2) fullText = [summaryOverride];
      } else if (fullText.length) {
        const lead = truncateNewsPreview(fullText[0], 240);
        if (lead) summary.push(lead);
        if (fullText.length >= 2 && lead.length < 130) {
          const secondLead = truncateNewsPreview(fullText[1], 140);
          if (secondLead && !isDuplicateOrOverlapNewsText(lead, secondLead)) {
            summary.push(secondLead);
          }
        }
      } else if (rawExcerpt) {
        const translatedLead = originalRussian
          ? rawExcerpt
          : await translateMotoNews(rawExcerpt.slice(0, 420), context, glossary, source.language).catch(() => "");
        if (CYRILLIC_RE.test(translatedLead)) {
          summary = [truncateNewsPreview(translatedLead, 240)];
          fullText = [translatedLead];
        }
      }

      if (isPromoNews(link, title, [...summary, ...fullText].join(" "))) return null;
      const built = {
        id,
        title,
        image: cover,
        publishedIso: date.toISOString(),
        published: new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium" }).format(date),
        summary: summary.length ? summary : [title],
        fullText,
        category: source.category,
        categoryLabel: source.label,
        region: source.category === "ru_scene" ? "РФ" : "Мир",
        sources: [{ name: source.name, url: link }]
      };
      return typeof classifyNewsRegionAndCategory === "function" ? classifyNewsRegionAndCategory(built) : built;
    }));
    return {
      items: items.flatMap((item) => item.status === "fulfilled" && item.value ? [item.value] : []),
      incomplete: items.some((item) => item.status === "rejected")
    };
  }

  function adaptApprovedNewsPayload(entry) {
    if (!entry || typeof entry !== "object") return null;
    const raw = entry.payload && typeof entry.payload === "object"
      ? { ...entry.payload, id: entry.payload.id || entry.id }
      : entry;
    const id = String(raw.id || "").trim();
    const title = String(raw.title || "").trim();
    if (!id || !title) return null;
    const rawSources = Array.isArray(raw.sources) && raw.sources.length
      ? raw.sources
      : (raw.sourceUrl ? [{ name: raw.source || "Источник", url: raw.sourceUrl }] : []);
    const summary = Array.isArray(raw.summary)
      ? raw.summary
      : (typeof raw.summary === "string" && raw.summary.trim() ? raw.summary.split(/\n+/).map((s) => s.trim()).filter(Boolean) : [title]);
    const fullText = Array.isArray(raw.fullText) && raw.fullText.length
      ? raw.fullText
      : (typeof raw.fullText === "string" && raw.fullText.trim() ? raw.fullText.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean) : summary);
    const cover = raw.image || raw.imageUrl || "";
    const images = Array.isArray(raw.images) && raw.images.length
      ? raw.images.filter(Boolean)
      : (cover ? [cover] : []);
    return {
      ...raw,
      id,
      title,
      summary,
      fullText,
      image: cover || images[0] || "",
      images,
      sources: rawSources,
      publishedIso: raw.publishedIso || raw.publishedAt || "",
      published: raw.published || raw.date || "",
      manualCategory: true,
      editorial: true
    };
  }

  async function fetchApprovedNewsQueue(timeout = 4000) {
    if (typeof fetch !== "function") return null;
    const dedicated = typeof document === "object" && document.querySelector?.('meta[name="enduro-admin"]')?.content === "1";
    let origin = "";
    if (dedicated && typeof location === "object" && location?.origin && location.origin !== "null") {
      origin = location.origin;
    } else {
      const dep = globalThis.EnduroDeployment;
      origin = String(dep?.apiOrigin || dep?.api || "");
    }
    origin = origin.replace(/\/+$/, "");
    if (!origin) return null;
    if (!dedicated && globalThis.ENDURO_ENABLE_LOCAL_APPROVED_NEWS !== true) {
      try {
        const loc = typeof location === "object" ? location : (typeof window !== "undefined" ? window.location : null);
        const host = String(loc?.hostname || "").toLowerCase();
        if (loc && (loc.protocol === "file:" || host === "localhost" || host === "127.0.0.1" || host === "[::1]")) {
          return null;
        }
      } catch {}
    }
    try {
      const res = await fetch(`${origin}/api/news/approved`, {
        cache: "no-store",
        signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(timeout) : undefined
      });
      if (!res?.ok) return null;
      const data = await res.json().catch(() => null);
      return data && typeof data === "object" ? data : null;
    } catch {
      return null;
    }
  }

  function applyApprovedNewsOverlay(overlay, { DATA, existingById, normalizeLiveNewsItem, publishable, add }) {
    const hiddenIds = new Set();
    let changed = false;
    if (!overlay || typeof overlay !== "object") return { hiddenIds, changed };
    for (const id of [...(Array.isArray(overlay.rejectedIds) ? overlay.rejectedIds : []), ...(Array.isArray(overlay.pendingIds) ? overlay.pendingIds : [])]) {
      const s = String(id || "").trim();
      if (s) hiddenIds.add(s);
    }
    if (hiddenIds.size) {
      const before = DATA.news.length;
      DATA.news = DATA.news.filter((item) => !hiddenIds.has(String(item?.id || "")));
      if (DATA.news.length !== before) {
        changed = true;
        for (const id of hiddenIds) existingById.delete(id);
      }
    }
    const approvedList = Array.isArray(overlay.approved) ? overlay.approved : [];
    for (let i = 0; i < approvedList.length; i++) {
      const adapted = adaptApprovedNewsPayload(approvedList[i]);
      if (!adapted || hiddenIds.has(String(adapted.id))) continue;
      const norm = normalizeLiveNewsItem(adapted, i);
      if (!norm || !publishable(norm)) continue;
      const prev = existingById.get(norm.id);
      if (prev) {
        const diff = ["title", "category", "categoryLabel", "region", "image"].some((k) => norm[k] && prev[k] !== norm[k])
          || JSON.stringify(prev.summary || []) !== JSON.stringify(norm.summary || []);
        if (diff) {
          Object.assign(prev, {
            title: norm.title, category: norm.category, categoryLabel: norm.categoryLabel,
            region: norm.region, summary: norm.summary,
            fullText: norm.fullText.length ? norm.fullText : prev.fullText,
            image: norm.image || prev.image, images: norm.images.length ? norm.images : prev.images
          });
          changed = true;
        }
      } else {
        add(norm, true);
      }
    }
    return { hiddenIds, changed };
  }

  return { publisherApi, fetchPublisherCovers, fetchPublisherItems, fetchPagesNews, adaptApprovedNewsPayload, fetchApprovedNewsQueue, applyApprovedNewsOverlay };
};
