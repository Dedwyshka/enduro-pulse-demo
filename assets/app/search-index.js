"use strict";
globalThis.EnduroModules.searchIndex = function createSearchIndex({
    DATA, catalogStore, esc, matchesQuery, ratingLabel, getEntityImages, getSortedNews,
    formatRentalMinPrice, summarizeShopProduct, shopSummaryLabel
  }) {
  const pluralRu = (n, forms) => `${n} ${forms[new Intl.PluralRules("ru").select(n)] || forms.many}`;

  function getSearchSectionDefs() {
    return [
      {
        id: "rentals",
        label: "Прокаты",
        cta: `Перейти в раздел «Прокаты» (${pluralRu(DATA.rentals.length, { one: "база", few: "базы", many: "баз" })})`,
        keywords: ["прокат", "прокаты", "прокатов", "аренда", "база", "базы", "мотопрокат"]
      },
      {
        id: "shops",
        label: "Магазины",
        cta: `Перейти в раздел «Магазины» (${pluralRu(catalogStore.shopCatalogProducts.length, { one: "товар", few: "товара", many: "товаров" })})`,
        keywords: ["магазин", "магазины", "купить", "экип", "экипировка", "запчасти", "расходники", "аксессуары", "химия", "резина", "шины"]
      },
      {
        id: "events",
        label: "Прохваты и турниры",
        cta: `Перейти в раздел «Прохваты и турниры» (${pluralRu(DATA.events.length, { one: "событие", few: "события", many: "событий" })})`,
        keywords: ["прохват", "прохваты", "турнир", "турниры", "гонка", "гонки", "календарь", "выезд", "выезды"]
      },
      {
        id: "forum",
        label: "Форум",
        cta: `Перейти в раздел «Форум» (${pluralRu(DATA.forumPosts.length, { one: "тема", few: "темы", many: "тем" })})`,
        keywords: ["форум", "чат", "обсуждение", "посты", "темы"]
      },
      {
        id: "news",
        label: "Новости",
        cta: `Перейти в раздел «Новости» (${DATA.news.length})`,
        keywords: ["новости", "новость", "статьи"]
      }
    ];
  }

  function matchSearchSections(query) {
    const q = (query || "").trim().toLowerCase();
    if (q.length < 2) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    return getSearchSectionDefs().filter((sec) =>
      sec.keywords.some((kw) => kw.startsWith(q) || q.includes(kw) || tokens.some((t) => t.length >= 3 && (kw.startsWith(t) || t.startsWith(kw))))
    );
  }

  function collectGlobalSearchMatches(query) {
    const q = (query || "").trim();
    if (!q) return { rentals: [], products: [], events: [], news: [], forum: [] };
    return {
      rentals: DATA.rentals
        .filter((r) =>
          matchesQuery(
            [
              r.name, r.district, r.address, r.description,
              ...(r.fleet || []), ...(r.classLabels || []),
              ...(r.bikes || []).map((b) => b && b.name)
            ],
            q
          )
        )
        .map((r) => {
          const ratingStr = ratingLabel(r.rating, r.reviewsCount);
          const priceStr = formatRentalMinPrice(r, "all");
          const fleetSnippet = (r.fleet && r.fleet.length ? `Техника: ${r.fleet.slice(0, 4).join(", ")}` : "");
          return {
            sectionKey: "rentals",
            sectionLabel: "Прокаты",
            title: r.name,
            detail: r.district || r.address || "",
            meta: [ratingStr, priceStr].filter(Boolean).join(" · "),
            action: "data-open-rental",
            id: r.id,
            photo: r.photo || getEntityImages(r)[0] || "",
            isProduct: false,
            snippet: r.description || (r.freshUpdate && r.freshUpdate.text) || fleetSnippet || r.address || "",
            cta: "Открыть прокат",
            raw: r
          };
        }),
      products: catalogStore.shopCatalogProducts
        .filter((p) =>
          matchesQuery(
            [
              p.name, p.brand, p.categoryLabel, p.category, p.subcategory, p.sku, p.mpn, p.article,
              ...(p.variants || []).flatMap(v => [v.label, v.sku, v.mpn, v.gtin, ...(v.offers || []).flatMap(o => [o.sku, o.mpn, o.article])]),
              ...(p.variants || []).flatMap((v) => (v.offers || []).map((o) => o.store))
            ],
            q
          )
        )
        .map((p) => {
          const imgs = Array.isArray(p.images) ? p.images.filter(Boolean) : [];
          const stores = [...new Set((p.variants || []).flatMap((v) => (v.offers || []).map((o) => o.store)).filter(Boolean))];
          const variantsCount = (p.variants || []).length;
          const snippetParts = [
            p.brand ? `Бренд: ${p.brand}` : "",
            variantsCount ? `Вариантов: ${variantsCount}` : "",
            stores.length ? `Магазины: ${stores.slice(0, 3).join(", ")}` : ""
          ].filter(Boolean);
          return {
            sectionKey: "products",
            sectionLabel: "Магазины",
            title: p.name,
            detail: [p.categoryLabel, p.brand].filter(Boolean).join(" · "),
            meta: [shopSummaryLabel(summarizeShopProduct(p)), ratingLabel(p.rating, p.reviewsCount)].join(" · "),
            action: "data-open-shop-product",
            id: p.id,
            photo: imgs[0] || "",
            isProduct: true,
            snippet: snippetParts.join(" · "),
            cta: "Открыть товар",
            raw: p
          };
        }),
      events: DATA.events
        .filter((ev) => matchesQuery([ev.title, ev.type, ev.levelLabel, ev.location, ev.sourceName], q))
        .map((ev) => ({
          sectionKey: "events",
          sectionLabel: "Прохваты и турниры",
          title: ev.title,
          detail: [ev.location, ev.levelLabel].filter(Boolean).join(" · "),
          meta: [`${ev.day} ${ev.month}`, ratingLabel(ev.rating, ev.reviewsCount)].join(" · "),
          action: "data-lk-open-event",
          id: ev.id,
          photo: getEntityImages(ev)[0] || "",
          isProduct: false,
          snippet: [ev.type, ev.levelLabel, ev.location, ev.sourceName].filter(Boolean).join(" · "),
          cta: "Открыть событие",
          raw: ev
        })),
      news: getSortedNews()
        .filter((n) => matchesQuery([n.title, n.categoryLabel, n.region, ...(n.summary || []), ...(n.fullText || [])], q))
        .map((n) => ({
          sectionKey: "news",
          sectionLabel: "Новости",
          title: n.title,
          detail: [n.categoryLabel, n.region].filter(Boolean).join(" · "),
          meta: n.published,
          action: "data-jump-news",
          id: n.id,
          photo: getEntityImages(n)[0] || "",
          isProduct: false,
          snippet: (Array.isArray(n.summary) && n.summary[0]) || (Array.isArray(n.fullText) && n.fullText[0]) || "",
          cta: "Читать новость",
          raw: n
        })),
      forum: DATA.forumPosts
        .filter((p) => matchesQuery([p.author, p.tag, p.text, ...(p.replies || []).map((r) => r.text)], q))
        .map((p) => {
          const repliesCount = Array.isArray(p.replies) ? p.replies.length : 0;
          return {
            sectionKey: "forum",
            sectionLabel: "Форум",
            title: p.text,
            detail: `${p.author} · ${p.tag}`,
            meta: repliesCount ? `${repliesCount} отв.` : p.time,
            action: "data-jump-forum",
            id: p.id,
            photo: p.photo || getEntityImages(p)[0] || "",
            isProduct: false,
            snippet: p.text,
            cta: "Перейти в обсуждение",
            raw: p
          };
        })
    };
  }

  function highlightSearchMatch(text, query) {
    const raw = String(text || "");
    const q = String(query || "").trim();
    if (!q) return esc(raw);
    const terms = q
      .split(/\s+/)
      .filter((t) => t.length >= 2)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!terms.length) return esc(raw);
    const re = new RegExp(`(${terms.join("|")})`, "gi");
    const parts = raw.split(re);
    return parts
      .map((part, i) => (i % 2 === 1 ? `<mark class="search-hl">${esc(part)}</mark>` : esc(part)))
      .join("");
  }

  function renderSearchSectionIcon(key) {
    const common = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
    if (key === "products") {
      return `<svg ${common}><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`;
    }
    if (key === "rentals") {
      return `<svg ${common}><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg>`;
    }
    if (key === "news") {
      return `<svg ${common}><path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/><path d="M10 6h8"/><path d="M10 10h8"/><path d="M10 14h5"/></svg>`;
    }
    if (key === "events") {
      return `<svg ${common}><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/></svg>`;
    }
    return `<svg ${common}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/></svg>`;
  }

  return {
    matchSearchSections, collectGlobalSearchMatches, highlightSearchMatch, renderSearchSectionIcon
  };
};
