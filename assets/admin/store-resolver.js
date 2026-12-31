"use strict";
// Entity merging, collection queries, metadata formatting, resolution, and report target parsing.
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.storeResolver = function createStoreResolver({ constants, persistence }) {
    const {
      KIND_META,
      NEWS_CATEGORIES,
      EVENT_LEVELS,
      RENTAL_CLASSES,
      SHOP_CATEGORIES,
      COLLECTIONS,
      clone,
      normalizeKind,
      parseBodyText
    } = constants;
    const { loadStore, ensureBaseSnapshot, getBaseSnapshot, syncSnapshotExternalItems } = persistence;
    if (constants.REASON_META && !constants.REASON_META.inaccuracy) {
      constants.REASON_META.inaccuracy = { code: "inaccuracy", label: "Неточность", pillClass: "pill-warn" };
    }

    function mergeEntity(baseItem, patch, kind) {
      const merged = clone(baseItem);
      if (patch && typeof patch === "object") {
        for (const [key, val] of Object.entries(patch)) {
          if (val === undefined) continue;
          if ((key === "details" || key === "freshUpdate") && val && typeof val === "object" && !Array.isArray(val)) {
            merged[key] = { ...(merged[key] || {}), ...clone(val) };
          } else {
            merged[key] = clone(val);
          }
        }
      }
      if (!merged.status) merged.status = "published";
      if (kind === "news" && merged.category && Object.hasOwn(NEWS_CATEGORIES, merged.category)) {
        merged.categoryLabel = NEWS_CATEGORIES[merged.category];
      }
      if (kind === "events" && merged.level && Object.hasOwn(EVENT_LEVELS, merged.level)) {
        merged.levelLabel = EVENT_LEVELS[merged.level];
      }
      if (kind === "products" && merged.category && Object.hasOwn(SHOP_CATEGORIES, merged.category)) {
        merged.categoryLabel = SHOP_CATEGORIES[merged.category];
      }
      if (kind === "rentals" && Array.isArray(merged.classes)) {
        const aliases = { adv: "Турэндуро", adv_tour: "Турэндуро" };
        merged.classLabels = merged.classes.map((c) => RENTAL_CLASSES[c] || aliases[c] || c);
      }
      return merged;
    }

    function getAllItems(kind, DATA, storeArg) {
      if (!COLLECTIONS.includes(kind)) return [];
      const snap = syncSnapshotExternalItems(DATA);
      const store = storeArg || loadStore();
      const deletedSet = new Set([...(store.deleted[kind] || []), ...(store.deletedEntryIds || [])]);
      const overrides = store.overrides[kind] || {};
      const list = [];
      const seen = new Set();

      const baseList = snap ? [...snap[kind]] : (Array.isArray(DATA?.[kind]) ? clone(DATA[kind]) : []);
      if (kind === "news" && snap && Array.isArray(snap.newsIncomingQueue)) {
        const pubIds = new Set(store.publishedQueueIds || []);
        for (const qItem of snap.newsIncomingQueue) {
          if (pubIds.has(qItem.id) && !baseList.some((x) => x.id === qItem.id)) {
            baseList.unshift(clone(qItem));
          }
        }
      }

      for (const item of store.created[kind] || []) {
        if (!item?.id || deletedSet.has(item.id) || seen.has(item.id)) continue;
        seen.add(item.id);
        list.push(mergeEntity(item, overrides[item.id], kind));
      }

      for (const item of baseList) {
        if (!item?.id || deletedSet.has(item.id) || seen.has(item.id)) continue;
        seen.add(item.id);
        list.push(mergeEntity(item, overrides[item.id], kind));
      }
      return list;
    }

    function getQueueItems(DATA) {
      const snap = ensureBaseSnapshot(DATA);
      const store = loadStore();
      const pubIds = new Set(store.publishedQueueIds || []);
      const delIds = new Set(store.deleted.news || []);
      const queue = snap?.newsIncomingQueue || (Array.isArray(DATA?.newsIncomingQueue) ? DATA.newsIncomingQueue : []);
      return queue.filter((q) => q?.id && !pubIds.has(q.id) && !delIds.has(q.id)).map(clone);
    }

    function getItemTitle(kind, item) {
      if (!item) return "";
      if (kind === "forumPosts") {
        const txt = String(item.text || item.title || "").trim();
        return txt ? (txt.length > 72 ? txt.slice(0, 72) + "…" : txt) : "Пост на форуме";
      }
      return String(item.name || item.title || "").trim();
    }

    function getItemSubtitle(kind, item) {
      if (!item) return "";
      if (kind === "rentals") return [item.district, item.priceNote].filter(Boolean).join(" · ");
      if (kind === "products") return [item.brand, item.categoryLabel || SHOP_CATEGORIES[item.category]].filter(Boolean).join(" · ");
      if (kind === "news") return [item.categoryLabel || NEWS_CATEGORIES[item.category], item.region, item.published].filter(Boolean).join(" · ");
      if (kind === "events") return [item.type, item.location, item.day && item.month ? `${item.day} ${item.month}` : item.startDate].filter(Boolean).join(" · ");
      if (kind === "forumPosts") return [item.tag, item.author ? `Автор: ${item.author}` : ""].filter(Boolean).join(" · ");
      if (kind === "channels") return [item.platform, item.region].filter(Boolean).join(" · ");
      return "";
    }

    function getItemHash(kind, id) {
      if (!id) return "#/home";
      const enc = encodeURIComponent(id);
      if (kind === "rentals") return `#/rentals/${enc}`;
      if (kind === "products") return `#/shops/item/${enc}`;
      if (kind === "news") return `#/news/${enc}`;
      if (kind === "events") return `#/events/${enc}`;
      if (kind === "forumPosts") return `#/forum/${enc}`;
      if (kind === "channels") return "#/news";
      if (kind === "users") return `#/profile/${enc}`;
      return "#/home";
    }

    function findItemInAnySource(kind, id, DATA, storeArg) {
      if (!id) return null;
      const cleanKind = normalizeKind(kind);
      if (!COLLECTIONS.includes(cleanKind)) return null;
      const store = storeArg || loadStore();
      const overrides = store.overrides[cleanKind] || {};
      const createdHit = (store.created[cleanKind] || []).find((x) => x.id === id);
      if (createdHit) return mergeEntity(createdHit, overrides[id], cleanKind);
      const snap = getBaseSnapshot(DATA);
      const snapHit = snap?.[cleanKind]?.find((x) => x.id === id);
      if (snapHit) return mergeEntity(snapHit, overrides[id], cleanKind);
      if (cleanKind === "news" && snap?.newsIncomingQueue) {
        const qHit = snap.newsIncomingQueue.find((x) => x.id === id);
        if (qHit) return mergeEntity(qHit, overrides[id], cleanKind);
      }
      const liveHit = Array.isArray(DATA?.[cleanKind]) ? DATA[cleanKind].find((x) => x.id === id) : null;
      if (liveHit) return mergeEntity(liveHit, overrides[id], cleanKind);
      return null;
    }

    function resolveEntity(kind, id, DATA, storeArg) {
      const cleanKind = normalizeKind(kind);
      const meta = KIND_META[cleanKind] || { plural: "Раздел", singular: "Запись", route: "home", adminSection: "overview" };
      if (cleanKind === "support") {
        return {
          found: true, kind: "support", kindLabel: "Поддержка проекта", id: id || "footer",
          title: "Блок поддержки проекта (футер)", subtitle: "Ссылка в подвале сайта",
          hash: "#/admin/settings", adminSection: "settings", image: "", status: "published", entity: null
        };
      }
      if (cleanKind === "users") {
        return {
          found: true, kind: "users", kindLabel: "Пользователь", id: String(id || ""),
          title: id ? `Профиль «${id}»` : "Пользователь", subtitle: "Участник сообщества",
          hash: id ? `#/profile/${encodeURIComponent(id)}` : "#/admin/settings",
          adminSection: "settings", image: "", status: "published", entity: null
        };
      }
      const entity = findItemInAnySource(cleanKind, id, DATA, storeArg);
      if (!entity) {
        return {
          found: false, kind: cleanKind, kindLabel: meta.singular, id: String(id || ""),
          title: "Материал удалён (архивная запись)", subtitle: meta.plural,
          hash: `#/${meta.route}`, adminSection: meta.adminSection, image: "", status: "hidden", entity: null
        };
      }
      const title = getItemTitle(cleanKind, entity) || `${meta.singular} без названия`;
      return {
        found: true,
        kind: cleanKind,
        kindLabel: meta.singular,
        id: entity.id,
        title,
        subtitle: getItemSubtitle(cleanKind, entity),
        hash: getItemHash(cleanKind, entity.id),
        adminSection: meta.adminSection,
        image: entity.image || (Array.isArray(entity.images) ? entity.images[0] : "") || "",
        status: entity.status || "published",
        entity
      };
    }

    function parseTargetDescriptor(row, DATA, storeArg) {
      const target = String(row?.target || "");
      const parts = target.split(":");
      const prefix = parts[0] || "";
      const ctxKind = row?.context?.kind || "";

      // inaccuracy:<rental|event|shop|news|forum|site>:<id|slug> (also handles legacy suggest:*)
      if (prefix === "inaccuracy" || ctxKind === "inaccuracy" || prefix === "suggest" || ctxKind === "suggest") {
        const rawKind = prefix === "inaccuracy" || prefix === "suggest" ? (parts[1] || "site") : (row?.context?.entityKind || row?.context?.suggestKind || "site");
        const entityId = String(row?.context?.entityId || (prefix === "inaccuracy" ? parts.slice(2).join(":") : "") || "").trim();
        const kindMap = {
          rental: "rentals", rentals: "rentals", event: "events", events: "events",
          shop: "products", product: "products", products: "products",
          news: "news", forum: "forumPosts", forumPosts: "forumPosts"
        };
        const resolvedKind = kindMap[rawKind] || null;
        const resolved = resolvedKind && entityId ? resolveEntity(resolvedKind, entityId, DATA, storeArg) : null;
        const sectionMap = { rentals: "Прокаты МО", events: "Прохваты и турниры", products: "Магазины", news: "Новости", forumPosts: "Форум" };
        const rawBody = parseBodyText(row?.body || row?.complaintText || "");
        const fromBody = rawBody.split(/\s+[·—]\s+/)[0].replace(/^(?:Неточность(?: на сайте)?|Предложение проката|Предложение гонки)\s*:\s*/i, "").trim().slice(0, 90);
        const rawTitle = String((resolved?.found ? resolved.title : "") || row?.context?.title || (row?.title && !/^(?:inaccuracy|suggest):/.test(String(row.title)) ? row.title : "") || fromBody || "").trim();
        const title = rawTitle ? `Неточность: «${rawTitle}»` : "Сообщение о неточности";
        return {
          typeCode: "inaccuracy", typeLabel: "Неточность", sectionLabel: sectionMap[resolvedKind] || "Каталог и сайт", title,
          entityKind: resolved?.found ? resolvedKind : null, entityId: resolved?.found ? entityId : "",
          entryId: row?.id || "", openHash: resolved?.found ? resolved.hash : "#/home",
          editSection: resolved?.found ? resolved.adminSection : "overview", editId: resolved?.found ? entityId : ""
        };
      }

      // review:<rentals|products|events>:<entityId>:<revId>
      if (prefix === "review" || ["rentals", "products", "events", "rental", "product", "event", "shops"].includes(ctxKind)) {
        const subKind = normalizeKind(prefix === "review" ? parts[1] : ctxKind);
        const entityId = prefix === "review" ? parts[2] : (row?.context?.target || "");
        const reviewId = prefix === "review" ? parts.slice(3).join(":") : (row?.context?.id || "");
        const resolved = resolveEntity(subKind, entityId, DATA, storeArg);
        const map = {
          rentals: { typeCode: "review_rental", typeLabel: "Жалоба на отзыв о прокате", sectionLabel: "Прокаты МО", titlePrefix: "Отзыв о прокате" },
          products: { typeCode: "review_product", typeLabel: "Жалоба на отзыв о товаре", sectionLabel: "Магазины", titlePrefix: "Отзыв о товаре" },
          events: { typeCode: "review_event", typeLabel: "Жалоба на отзыв о событии", sectionLabel: "Прохваты и турниры", titlePrefix: "Отзыв о событии" }
        }[subKind] || { typeCode: "other", typeLabel: "Жалоба на отзыв", sectionLabel: "Отзывы", titlePrefix: "Отзыв" };

        const title = resolved.found
          ? `${map.titlePrefix} «${resolved.title}»`
          : `${map.titlePrefix} (архивная запись)`;
        return {
          ...map,
          title,
          entityKind: subKind,
          entityId,
          entryId: row?.context?.id || reviewId || target,
          openHash: resolved.hash,
          editSection: resolved.adminSection,
          editId: resolved.found ? entityId : ""
        };
      }

      // comment:<newsId>:<commentId>
      if (prefix === "comment" || ctxKind === "comment") {
        const newsId = prefix === "comment" ? parts[1] : (row?.context?.target || "");
        const commentId = prefix === "comment" ? parts.slice(2).join(":") : (row?.context?.id || "");
        const resolved = resolveEntity("news", newsId, DATA, storeArg);
        const title = resolved.found
          ? `Комментарий к новости «${resolved.title}»`
          : "Комментарий к новости (материал удалён)";
        return {
          typeCode: "comment",
          typeLabel: "Жалоба на комментарий",
          sectionLabel: "Новости",
          title,
          entityKind: "news",
          entityId: newsId,
          entryId: row?.context?.id || commentId || target,
          openHash: resolved.hash,
          editSection: "news",
          editId: resolved.found ? newsId : ""
        };
      }

      // freply:<postId>:<replyId>
      if (prefix === "freply" || ctxKind === "reply") {
        const postId = prefix === "freply" ? parts[1] : (row?.context?.target || "");
        const replyId = prefix === "freply" ? parts.slice(2).join(":") : (row?.context?.id || "");
        const resolved = resolveEntity("forumPosts", postId, DATA, storeArg);
        const title = resolved.found
          ? `Ответ в теме «${resolved.title}»`
          : "Ответ в теме форума";
        return {
          typeCode: "reply",
          typeLabel: "Жалоба на ответ в форуме",
          sectionLabel: "Форум",
          title,
          entityKind: "forumPosts",
          entityId: postId,
          entryId: row?.context?.id || replyId || target,
          openHash: resolved.hash,
          editSection: "forum",
          editId: resolved.found ? postId : ""
        };
      }

      // forum-media:<postId> (media attachments moderation for forum posts)
      if (prefix === "forum-media" || ctxKind === "forum_media") {
        const postId = prefix === "forum-media" ? parts.slice(1).join(":") : (row?.context?.target || row?.context?.id || "");
        const resolved = resolveEntity("forumPosts", postId, DATA, storeArg);
        const rawCtxText = row?.context?.text ? String(row.context.text).trim() : "";
        const snippet = rawCtxText.slice(0, 64);
        const title = resolved.found
          ? `Медиа в посте «${resolved.title}»`
          : (snippet ? `Медиа в посте «${snippet}${rawCtxText.length > 64 ? "…" : ""}»` : "Медиавложение на форуме");
        return {
          typeCode: "forum_media",
          typeLabel: "Модерация медиа форума",
          sectionLabel: "Форум",
          title,
          entityKind: "forumPosts",
          entityId: postId,
          entryId: postId || row?.context?.id || target,
          openHash: resolved.hash,
          editSection: "forum",
          editId: resolved.found ? postId : ""
        };
      }

      // forum:<postId> | post:<postId> | forumPosts:<postId>
      if (prefix === "forum" || prefix === "post" || prefix === "forumPosts" || ctxKind === "post") {
        const postId = ["forum", "post", "forumPosts"].includes(prefix) ? parts.slice(1).join(":") : (row?.context?.id || "");
        const resolved = resolveEntity("forumPosts", postId, DATA, storeArg);
        const rawCtxText = row?.context?.text ? String(row.context.text).trim() : "";
        const snippet = rawCtxText.slice(0, 64);
        const title = resolved.found
          ? `Пост форума «${resolved.title}»`
          : (snippet ? `Пост форума «${snippet}${rawCtxText.length > 64 ? "…" : ""}»` : "Пост на форуме (архивная запись)");
        return {
          typeCode: "post",
          typeLabel: "Жалоба на пост форума",
          sectionLabel: "Форум",
          title,
          entityKind: "forumPosts",
          entityId: postId,
          entryId: row?.context?.id || postId || target,
          openHash: resolved.hash,
          editSection: "forum",
          editId: resolved.found ? postId : ""
        };
      }

      // Direct entity reports: rental:<id>, event:<id>, news:<id>, product:<id>
      const directMap = {
        rental: { kind: "rentals", typeCode: "rental", typeLabel: "Жалоба на прокат", sectionLabel: "Прокаты МО", prefix: "Прокат" },
        rentals: { kind: "rentals", typeCode: "rental", typeLabel: "Жалоба на прокат", sectionLabel: "Прокаты МО", prefix: "Прокат" },
        event: { kind: "events", typeCode: "event", typeLabel: "Жалоба на событие", sectionLabel: "Прохваты и турниры", prefix: "Событие" },
        events: { kind: "events", typeCode: "event", typeLabel: "Жалоба на событие", sectionLabel: "Прохваты и турниры", prefix: "Событие" },
        news: { kind: "news", typeCode: "news", typeLabel: "Жалоба на новость", sectionLabel: "Новости", prefix: "Новость" },
        product: { kind: "products", typeCode: "product", typeLabel: "Жалоба на товар", sectionLabel: "Магазины", prefix: "Товар" },
        products: { kind: "products", typeCode: "product", typeLabel: "Жалоба на товар", sectionLabel: "Магазины", prefix: "Товар" }
      };
      if (Object.hasOwn(directMap, prefix)) {
        const dm = directMap[prefix];
        const entityId = parts.slice(1).join(":");
        const resolved = resolveEntity(dm.kind, entityId, DATA, storeArg);
        return {
          typeCode: dm.typeCode,
          typeLabel: dm.typeLabel,
          sectionLabel: dm.sectionLabel,
          title: resolved.found ? `${dm.prefix} «${resolved.title}»` : `${dm.prefix} (удалён)`,
          entityKind: dm.kind,
          entityId,
          entryId: row?.context?.id || entityId || target,
          openHash: resolved.hash,
          editSection: resolved.adminSection,
          editId: resolved.found ? entityId : ""
        };
      }

      return {
        typeCode: "other",
        typeLabel: "Жалоба на материал",
        sectionLabel: "Сайт",
        title: row?.title || "Материал на сайте",
        entityKind: null,
        entityId: "",
        entryId: row?.context?.id || row?.id || "",
        openHash: "#/home",
        editSection: "overview",
        editId: ""
      };
    }

    return {
      mergeEntity,
      getAllItems,
      getQueueItems,
      getItemTitle,
      getItemSubtitle,
      getItemHash,
      findItemInAnySource,
      resolveEntity,
      parseTargetDescriptor
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
