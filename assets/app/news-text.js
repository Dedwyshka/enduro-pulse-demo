"use strict";
globalThis.EnduroModules.newsText = function createNewsText() {
  function isNewsDigest(item) {
    if (!item) return false;
    const type = /^(?:news[-_ ]?)?(?:digest|round[-_ ]?up)$|^дайджест$/iu;
    if ([item.kind, item.type, item.category].some(value => type.test(String(value || "").trim()))) return true;
    const title = String(item.title || "").trim();
    return /^[\s«"'“„]*(?:(?:(?:новостной|еженедельный|ежемесячный|мото|эндуро)[-\s]+)?дайджест|мотодайджест|эндуродайджест)(?=$|[^\p{L}\p{N}])/iu.test(title)
      || /^[\s«"'“„]*(?:(?:news|weekly|monthly|enduro)\s+)+(?:digest|round[- ]?up)\b/iu.test(title);
  }

  const CYRILLIC_RE = /[А-Яа-яЁё]/;

  const PROMO_NEWS_URL_RE = /\/enduro-de-|streckenfinder|merchandise-kollektion|enduro-tour-[a-z0-9-]+-powerride|gift-ideas|holiday-gift|dirt-bike-gifts|black-friday|cyber-monday|sweepstakes/i;
  const PROMO_NEWS_TEXT_RE = /\b(?:enduro\.de\s+merchandise|verzeichnis\s+von\s+enduro\.de|angebote\s+auf\s+enduro\.de|offroad-wochenendplaner\s+auf\s+enduro\.de|neu\s+im\s+streckenfinder|im\s+enduro-streckenfinder|enduro-reisen\s+finden|enduro-training\s+finden|enduro-modellübersicht\s*[–—-]\s*wie\s+man|enduro-zeitenrechner)\b|в\s+каталоге\s+enduro\.de|предложения\s+на\s+enduro\.de|мерч\p{L}*\s+enduro\.de|поиск\s+эндуро-путешествий|найдите\s+обучение\s+эндуро|обзор\s+моделей\s+эндуро\s*[–—-]\s*как\s+найти|(?:geführte\s+touren|туры\s+с\s+гидом)[\s\S]{0,120}(?:leihmotorrad|mietenduro|аренда\s+(?:эндуро|мотоцикл)|прокат\p{L}*\s+мотоцикл|nächte|ночей)|enduro-tour\s+in\s+brasilien\s+mit\s+powerride|эндуро-тур\s+по\s+бразилии\s+с\s+powerride|\b(?:holiday\s+gift\s+guide|gift\s+ideas\s+for|gifts\s+(?:for\s+the\s+\d{4}\s+holiday|riders\s+will)|black\s+friday\s+sale|cyber\s+monday\s+sale|\d+%\s+off\s+in-stock|sweepstakes|left\s+to\s+win)\b|идеи\s+подарков|подарки\s+для\s+райдер|чёрн\p{L}+\s+пятниц/iu;
  const PROMO_TG_TEXT_RE = /#реклама|\berid\b|рекламн\p{L}*\s+(?:информац|интеграц|пост|блок|слот)|под\s+вашу\s+реклам|по\s+вопросам\s+реклам|\bпромокод\b|\bрозыгрыш\b|\bпродам\b|\bfor\s+sale\b|\bскидк[аиу]\b|приложени[еяи]\s+(?:enduro[\s.]?family|еnduro[\s.]?family)|тур\s+(?:с\s+)?ерино\s+родео|запись\s+по\s+телефону|выпуск[а]?\s+рилсов|как\s+оно\s+было\s+на\s+самом\s+деле/iu;
  const WP_RESIZE_SUFFIX_RE = /-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp|gif)$)/i;

  function isPromoNews(url, title, text) {
    const cleanUrl = String(url || "");
    if (cleanUrl && PROMO_NEWS_URL_RE.test(cleanUrl)) return true;
    const combined = `${title || ""} ${text || ""}`.trim();
    if (!combined) return false;
    if (PROMO_NEWS_TEXT_RE.test(combined)) return true;
    if (/t\.me\//i.test(cleanUrl) && PROMO_TG_TEXT_RE.test(combined)) return true;
    return false;
  }

  function isPromoNormalizedNews(item) {
    if (!item || typeof item !== "object") return false;
    if (String(item.id || "").startsWith("live_tgvseenduro_") ||
        (item.sources || []).some(src => /^[#@]?vsev?enduro$/i.test(src?.name || "") ||
          /t\.me\/(?:s\/)?vsev?enduro(?:[/?#]|$)/i.test(src?.url || ""))) return true;
    const urls = (item.sources || []).map((source) => source?.url || "").filter(Boolean);
    const summaryText = Array.isArray(item.summary) ? item.summary.join(" ") : String(item.summary || "");
    const fullText = Array.isArray(item.fullText) ? item.fullText.join(" ") : String(item.fullText || "");
    const combined = `${summaryText} ${fullText}`.trim();
    if (urls.length) return urls.some((url) => isPromoNews(url, item.title, combined));
    return isPromoNews("", item.title, combined);
  }

  function pickHdPublisherCover(post, size) {
    function eligibleUrl(value, width, height) {
      const w = Number(width);
      const h = Number(height);
      const hasDims = Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0;
      return !hasDims || (w >= 640 && h >= 360 && w / h >= 0.72) ? feedUrl(value) : "";
    }

    const og = post?.yoast_head_json?.og_image?.[0];
    const ogUrl = eligibleUrl(og?.url, og?.width, og?.height);
    const embedded = post?._embedded?.["wp:featuredmedia"]?.[0];
    if (size) {
      const variant = embedded?.media_details?.sizes?.[size];
      return eligibleUrl(variant?.source_url, variant?.width, variant?.height);
    }
    const embeddedUrl = eligibleUrl(embedded?.source_url, embedded?.media_details?.width, embedded?.media_details?.height);
    const jetpackUrl = feedUrl(post?.jetpack_featured_media_url);
    const chosen = embeddedUrl || ogUrl || jetpackUrl;
    if (!chosen) return "";
    try {
      const parsed = new URL(chosen);
      if (WP_RESIZE_SUFFIX_RE.test(parsed.pathname)) {
        parsed.pathname = parsed.pathname.replace(WP_RESIZE_SUFFIX_RE, "");
        return parsed.href;
      }
    } catch (_) {
      // keep original URL
    }
    return chosen;
  }

  const pagesNewsSources = [
    { name: "Enduro.de", rss: "https://www.enduro.de/feed/", slug: "endurode", category: "tournaments", label: "Турниры", postLookup: "include", language: "de" },
    { name: "ADV Pulse", rss: "https://www.advpulse.com/category/adv-news/feed/", slug: "advpulse", category: "adv_tour", label: "Турэндуро", postLookup: "slug", language: "en" },
    { name: "SuperEnduro", rss: "https://superenduro.org/feed/", slug: "superenduro", category: "tournaments", label: "Турниры", postLookup: "wp", language: "en" },
    { name: "Dirt Hub", rss: "https://www.dirthub.co.uk/category/enduro/feed/", slug: "dirthub", category: "tournaments", label: "Турниры", postLookup: "wp", categories: "6", language: "en" },
    {
      name: "Zona Enduro", rss: "https://zonaenduro.ro/feed/", slug: "zonaenduro", category: "tournaments", label: "Турниры", postLookup: "wp", categories: "3007,11,10,5,25", language: "en",
      coverSizes: ["ze-article-840", "large"],
      topic: /superenduro|hard\s*enduro|extreme\s*enduro|endurogp|isde|rally|dakar|\benduro\b/i
    },
    {
      name: "Мотосалон №1", rss: "https://news.msn1.ru/rss.xml", slug: "1", category: "ru_scene", label: "РФ-сцена", language: "ru",
      topic: /эндуро|турэндуро|хард[\s-]?эндуро|суперэндуро|мотокросс|суперкросс|кросс-?кантри|ралли-?рейд|внедорожн\p{L}*\s+мотоцикл|supercross|motocross|\benduro\b|(?<![\p{L}\p{N}_])дакк?ар(?:а|у|ом|е)?(?![\p{L}\p{N}_])/iu
    },
    {
      name: "Hard-Enduro.ru", rss: "https://hard-enduro.ru/feed/", slug: "hardenduroru", category: "ru_scene", label: "РФ-сцена", postLookup: "wp", language: "ru"
    }
  ];

  function decodeNewsHtmlEntities(value) {
    const named = {
      amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
      ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»",
      lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•",
      middot: "·", copy: "©", reg: "®", trade: "™"
    };
    return String(value || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, token) => {
      const lower = token.toLowerCase();
      if (lower.startsWith("#x")) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : match;
      }
      if (lower.startsWith("#")) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : match;
      }
      return Object.prototype.hasOwnProperty.call(named, lower) ? named[lower] : match;
    });
  }

  function feedText(html) {
    const stripped = String(html || "")
      .replace(/<(?:script|style|noscript)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript)>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/\[\/?vc_[^\]]*\]/gi, " ");
    if (typeof document !== "undefined" && document && typeof document.createElement === "function") {
      const decoder = document.createElement("textarea");
      decoder.innerHTML = stripped;
      return decoder.value.replace(/\s+/g, " ").trim();
    }
    return decodeNewsHtmlEntities(stripped).replace(/\s+/g, " ").trim();
  }

  function feedUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === "https:" ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  function normalizeNewsCompareText(text) {
    return String(text || "")
      .replace(/\s*(?:\[\s*(?:\.{2,3}|…)\s*\]|\.{2,3}|…)\s*$/gu, "")
      .replace(/[ёЁ]/g, "е")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isNewsStubText(text) {
    const clean = String(text || "").trim();
    if (!clean) return true;
    return /^свежий\s+материал\s+из\s+ленты(?:\s|:|—|–|-|$)/iu.test(clean);
  }

  function isDuplicateOrOverlapNewsText(a, b) {
    const na = normalizeNewsCompareText(a);
    const nb = normalizeNewsCompareText(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    const shorter = na.length <= nb.length ? na : nb;
    const longer = na.length <= nb.length ? nb : na;
    if (shorter.length >= 24 && longer.startsWith(shorter)) return true;
    if (shorter.length >= 48 && longer.includes(shorter)) return true;
    return false;
  }

  function dedupeNewsTextList(items) {
    const list = Array.isArray(items) ? items : items ? [items] : [];
    const result = [];
    for (const raw of list) {
      const text = String(raw || "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      const norm = normalizeNewsCompareText(text);
      if (!norm) continue;
      const matchIdx = result.findIndex((existing) => isDuplicateOrOverlapNewsText(existing, text));
      if (matchIdx === -1) {
        result.push(text);
      } else if (norm.length > normalizeNewsCompareText(result[matchIdx]).length) {
        result[matchIdx] = text;
      }
    }
    return result;
  }

  function truncateNewsPreview(text, maxLen = 240) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean || clean.length <= maxLen) return clean;
    const slice = clean.slice(0, maxLen);
    const sentenceCut = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "));
    if (sentenceCut >= Math.floor(maxLen * 0.5)) {
      return slice.slice(0, sentenceCut + 1).trim();
    }
    const wordCut = slice.lastIndexOf(" ");
    const head = (wordCut >= Math.floor(maxLen * 0.55) ? slice.slice(0, wordCut) : slice).replace(/[,:;—–\-\s]+$/u, "");
    return /[.!?…]$/.test(head) ? head : head + "…";
  }

  function splitLongNewsParagraph(text, maxLen = 620) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return [];
    if (clean.length <= maxLen) return [clean];
    const sentences = clean.split(/(?<=[.!?])\s+(?=[A-ZА-ЯЁ0-9"«“])/u).filter(Boolean);
    if (sentences.length <= 1) return [clean];
    const chunks = [];
    let current = "";
    for (const sentence of sentences) {
      if (current && (current.length + 1 + sentence.length) > maxLen) {
        chunks.push(current.trim());
        current = sentence;
      } else {
        current = current ? `${current} ${sentence}` : sentence;
      }
    }
    if (current.trim()) chunks.push(current.trim());
    return chunks;
  }

  function extractNewsHtmlParagraphs(html, fallbackHtml = "", maxParagraphs = 6) {
    const junkRe = /^(?:cookie|cookies|we use cookies|this site uses cookies|accept all|privacy policy|subscribe to|sign up for|follow us|share this|related posts|read also|read more|continue reading|photo:|photos?:|image:|source:|quelle:|bilder?:|weiterlesen|mehr lesen|читать также|читать далее|подробнее|подписывайт|поделиться|источник фото|фото:)/iu;
    const rssTailRe = /\s*The post\b[\s\S]*?\bappeared first on\b[\s\S]*$/i;
    const readMoreTailRe = /\s*(?:Continue reading|Read more|Weiterlesen|Mehr lesen|Читать далее|Подробнее)\s*(?:\[?(?:\.{2,3}|…)\]?|→|»|↗)?\s*$/iu;

    function parseBlocks(raw) {
      if (!raw) return [];
      const prepared = String(raw)
        .replace(/<(?:script|style|noscript|iframe|svg|figcaption|aside|nav|form)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript|iframe|svg|figcaption|aside|nav|form)>/gi, "\n\n")
        .replace(/\[\/?(?:vc_[a-z0-9_-]*|caption|gallery|embed|rev_slider|contact-form-7|gravityform|wp_[^\]]*|su_[^\]]*|et_pb_[^\]]*|fusion_[^\]]*)[^\]]*\]/gi, " ")
        .replace(/<br\s*\/?>\s*<br\s*\/?>/gi, "\n\n")
        .replace(/<\/(?:p|div|li|blockquote|h[1-6]|article|section|tr)>/gi, "\n\n")
        .replace(/<(?:p|div|li|blockquote|h[1-6])\b[^>]*>/gi, "\n\n")
        .replace(/<[^>]*>/g, " ");
      const decoded = decodeNewsHtmlEntities(prepared);
      const blocks = decoded.split(/\r?\n\s*\r?\n|\r?\n+/);
      const out = [];
      for (const block of blocks) {
        const cleaned = block
          .replace(rssTailRe, "")
          .replace(readMoreTailRe, "")
          .replace(/\s+/g, " ")
          .trim();
        if (!cleaned || cleaned.length < 35) continue;
        if (/^https?:\/\/\S+$/i.test(cleaned)) continue;
        if (junkRe.test(cleaned) || /\bappeared first on\b/i.test(cleaned)) continue;
        for (const piece of splitLongNewsParagraph(cleaned, 620)) {
          if (piece.length >= 35) out.push(piece);
        }
      }
      return dedupeNewsTextList(out);
    }

    let paragraphs = parseBlocks(html);
    if (!paragraphs.length && fallbackHtml) paragraphs = parseBlocks(fallbackHtml);
    if (!paragraphs.length) {
      const plain = feedText(html || fallbackHtml)
        .replace(rssTailRe, "")
        .replace(readMoreTailRe, "")
        .trim();
      if (plain) paragraphs = splitLongNewsParagraph(plain, 620);
    }
    return paragraphs.slice(0, maxParagraphs);
  }

  function buildNewsExpandedViewModel(item) {
    const title = String(item?.title || "").trim();
    const titleNorm = normalizeNewsCompareText(title);
    const isStubOrTitle = (text) => {
      if (isNewsStubText(text)) return true;
      const norm = normalizeNewsCompareText(text);
      return !norm || (Boolean(titleNorm) && norm === titleNorm);
    };

    const rawSummary = dedupeNewsTextList(item?.summary);
    const rawFull = dedupeNewsTextList(item?.fullText);
    const realSummary = rawSummary.filter((s) => !isStubOrTitle(s));
    const realFull = rawFull.filter((s) => !isStubOrTitle(s));
    const sources = Array.isArray(item?.sources)
      ? item.sources
          .map((s) => {
            const url = feedUrl(s?.url);
            return url ? { ...s, url } : null;
          })
          .filter(Boolean)
      : [];
    const primarySource = sources[0] || null;
    const sourceName = primarySource?.name || "";

    const rawPreview = realSummary[0] || realFull[0] || "";
    const previewText = rawPreview
      ? truncateNewsPreview(rawPreview, 240)
      : (sourceName ? `Анонс из ленты ${sourceName}. Подробности — в оригинальном материале.` : "Подробности доступны в оригинальном материале.");

    let bullets = [];
    let paragraphs = [];

    if (realSummary.length >= 2 && realFull.length > 0) {
      const distinctBullets = realSummary.filter(
        (bullet) => !realFull.some((para) => isDuplicateOrOverlapNewsText(bullet, para))
      );
      if (distinctBullets.length >= 2) {
        bullets = distinctBullets;
        paragraphs = realFull.filter((para) => !bullets.some((bullet) => isDuplicateOrOverlapNewsText(bullet, para)));
      } else {
        paragraphs = dedupeNewsTextList([...realFull, ...realSummary]);
      }
    } else if (realFull.length > 0) {
      if (realSummary.length === 1) {
        const lead = realSummary[0];
        const overlapIdx = realFull.findIndex((para) => isDuplicateOrOverlapNewsText(lead, para));
        if (overlapIdx !== -1) {
          paragraphs = realFull.slice();
          if (normalizeNewsCompareText(lead).length > normalizeNewsCompareText(paragraphs[overlapIdx]).length) {
            paragraphs[overlapIdx] = lead;
          }
        } else {
          paragraphs = [lead, ...realFull];
        }
      } else {
        paragraphs = realFull.slice();
      }
    } else if (realSummary.length >= 2) {
      bullets = realSummary.slice();
      paragraphs = [];
    } else if (realSummary.length === 1) {
      paragraphs = [realSummary[0]];
    }

    paragraphs = dedupeNewsTextList(paragraphs);

    const isStubOnly = bullets.length === 0 && paragraphs.length === 0;
    const totalChars = [...bullets, ...paragraphs].join(" ").length;
    const isShortNote = !isStubOnly && bullets.length === 0 && paragraphs.length <= 1 && totalChars < 420;
    const metaNote = isStubOnly
      ? (sourceName
          ? `Издание ${sourceName} отдаёт в ленту только заголовок и анонс. Полный текст, фото и подробности доступны в оригинальном материале.`
          : "В ленте доступен только краткий анонс. Полный текст и детали — в первоисточнике.")
      : isShortNote
        ? (sourceName
            ? `Краткая публикация из ленты ${sourceName}. Полные подробности, фото и контекст — в оригинальном материале.`
            : "Краткая заметка из ленты. Полные подробности доступны в первоисточнике.")
        : "";

    return { previewText, bullets, paragraphs, isStubOnly, isShortNote, totalChars, metaNote, primarySource, sources };
  }

  function isIncomingNewsContentRicher(existing, incoming) {
    if (!existing || !incoming) return false;
    const oldVm = buildNewsExpandedViewModel(existing);
    const newVm = buildNewsExpandedViewModel(incoming);
    if (newVm.isStubOnly) return false;
    if (oldVm.isStubOnly && newVm.totalChars > 0) return true;
    if (newVm.paragraphs.length > oldVm.paragraphs.length && newVm.totalChars >= oldVm.totalChars) return true;
    if (newVm.totalChars >= oldVm.totalChars + 60) return true;
    if (newVm.bullets.length >= 2 && oldVm.bullets.length < 2 && newVm.totalChars >= oldVm.totalChars - 20) return true;
    const oldRawFull = Array.isArray(existing.fullText) ? existing.fullText : [];
    const oldRawSummary = Array.isArray(existing.summary) ? existing.summary : [];
    const newRawFull = Array.isArray(incoming.fullText) ? incoming.fullText : [];
    const oldWasExactDup =
      oldRawFull.length === 1 &&
      oldRawSummary.length === 1 &&
      isDuplicateOrOverlapNewsText(oldRawSummary[0], oldRawFull[0]);
    if (oldWasExactDup && newRawFull.length > 1 && newVm.totalChars >= oldVm.totalChars) return true;
    return false;
  }

  function upgradeExistingNewsContent(existing, incoming) {
    if (!isIncomingNewsContentRicher(existing, incoming)) return false;
    if (Array.isArray(incoming.summary) && incoming.summary.length) existing.summary = incoming.summary.slice();
    if (Array.isArray(incoming.fullText) && incoming.fullText.length) existing.fullText = incoming.fullText.slice();
    if ((!Array.isArray(existing.sources) || !existing.sources.length) && Array.isArray(incoming.sources) && incoming.sources.length) {
      existing.sources = incoming.sources.slice();
    }
    return true;
  }

  return {
    isNewsDigest, CYRILLIC_RE, isPromoNews, isPromoNormalizedNews, pickHdPublisherCover,
    pagesNewsSources, feedText, feedUrl, isDuplicateOrOverlapNewsText, dedupeNewsTextList,
    truncateNewsPreview, extractNewsHtmlParagraphs, buildNewsExpandedViewModel,
    upgradeExistingNewsContent
  };
};
