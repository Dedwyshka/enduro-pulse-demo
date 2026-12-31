"use strict";
// Constants, dictionaries, and pure formatting/classification helpers for EnduroAdminStore.
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.storeConstants = function createStoreConstants() {
    const STORAGE_KEY = "ep_admin_store_v1";
    const ACCOUNTS_KEY = "enduro_accounts_v1";
    const OWNER_PROFILE_KEY = "ep-owner-profile";

    const KIND_META = {
      news: { plural: "Новости", singular: "Новость", route: "news", adminSection: "news" },
      events: { plural: "Прохваты и турниры", singular: "Событие", route: "events", adminSection: "events" },
      rentals: { plural: "Прокаты МО", singular: "Прокат", route: "rentals", adminSection: "rentals" },
      products: { plural: "Магазины и товары", singular: "Товар", route: "shops", adminSection: "shops" },
      forumPosts: { plural: "Форум", singular: "Пост форума", route: "forum", adminSection: "forum" },
      channels: { plural: "Каналы и источники", singular: "Источник", route: "news", adminSection: "forum" },
      comments: { plural: "Комментарии и отзывы", singular: "Комментарий", route: "news", adminSection: "comments" },
      support: { plural: "Поддержка проекта", singular: "Поддержка проекта", route: "admin", adminSection: "settings" },
      users: { plural: "Пользователи", singular: "Пользователь", route: "profile", adminSection: "settings" }
    };

    const NEWS_CATEGORIES = {
      new_bikes: "Новые байки",
      gear_parts: "Экип и запчасти",
      tournaments: "Турниры",
      ru_scene: "РФ-сцена",
      adv_tour: "Турэндуро"
    };

    const EVENT_LEVELS = {
      novice: "Новичок",
      light: "Лайт",
      hard: "Хард",
      pro: "Pro",
      adv: "Турэндуро"
    };

    const EVENT_TYPES = ["Турнир РФ", "Турнир Мир", "Прохват МО"];

    const RENTAL_CLASSES = {
      pitbike: "Питбайк",
      soft_enduro: "Софт-эндуро",
      hard_enduro: "Хард-эндуро",
      adv_tour: "Турэндуро",
      kids: "Детская техника",
      electric: "Электро"
    };

    const SHOP_CATEGORIES = {
      equip: "Экипировка",
      parts: "Запчасти и расходники",
      tires: "Резина и муссы",
      electronics: "Электроника и свет",
      luggage: "Багаж и туризм",
      tools: "Инструмент и химия"
    };

    const SHOP_SUBCATEGORIES = {
      boots: "Мотоботы",
      helmets: "Шлемы",
      goggles: "Маски и очки",
      protection: "Защита тела и коленей",
      jerseys: "Джерси и штаны",
      gloves: "Перчатки",
      consumables: "Фильтры, цепи, звёзды",
      suspension: "Подвеска",
      brakes: "Тормоза",
      tires: "Покрышки",
      mousses: "Муссы и камеры",
      lights: "Фары и свет",
      nav: "Навигация",
      bags: "Сумки и рюкзаки",
      oils: "Масла и смазки",
      tools: "Инструмент"
    };

    const SHOP_CATEGORY_SUBCATEGORIES = {
      equip: ["boots", "helmets", "goggles", "protection", "jerseys", "gloves"],
      parts: ["consumables", "suspension", "brakes"],
      tires: ["tires", "mousses"],
      electronics: ["lights", "nav"],
      luggage: ["bags"],
      tools: ["oils", "tools"]
    };

    const ENTITY_STATUSES = {
      published: "Опубликовано",
      draft: "Черновик",
      hidden: "Скрыто"
    };

    const REPORT_STATUSES = {
      new: { code: "new", label: "Новая", className: "is-status-new" },
      progress: { code: "progress", label: "В работе", className: "is-status-progress" },
      resolved: { code: "resolved", label: "Решена", className: "is-status-resolved" },
      dismissed: { code: "dismissed", label: "Отклонена", className: "is-status-dismissed" }
    };

    const REASON_META = {
      spam: { code: "spam", label: "Спам", pillClass: "pill-warn" },
      insult: { code: "insult", label: "Оскорбление", pillClass: "pill-bad" },
      fake: { code: "fake", label: "Фейк", pillClass: "pill-warn" },
      outdated: { code: "outdated", label: "Неактуально", pillClass: "pill-neutral" },
      rules: { code: "rules", label: "Нарушение правил", pillClass: "pill-bad" },
      scam: { code: "scam", label: "Мошенничество", pillClass: "pill-bad" },
      media: { code: "media", label: "Медиавложение", pillClass: "pill-neutral" }
    };

    const DECISION_LABELS = {
      hide: "Скрыто",
      hideDirect: "Скрыто",
      restore: "Восстановлено",
      restoreDirect: "Восстановлено",
      dismiss: "Отклонено",
      resolve: "Решено",
      delete: "Удалено",
      deleteReport: "Жалоба удалена",
      approveMedia: "Медиа одобрено",
      hideMedia: "Медиа скрыто",
      progress: "Взято в работу"
    };

    const FIELD_LABELS = {
      name: "Название",
      title: "Заголовок",
      brand: "Бренд",
      address: "Адрес",
      district: "Направление",
      location: "Локация",
      website: "Сайт",
      vk: "VK",
      telegram: "Telegram",
      priceNote: "Примечание к тарифу",
      minPrice: "Минимальная цена",
      url: "HTTPS-ссылка",
      category: "Рубрика",
      subcategory: "Подкатегория",
      region: "Регион",
      published: "Дата публикации",
      image: "Обложка / фото",
      summary: "Тезисы",
      fullText: "Полный текст",
      sources: "Источники",
      type: "Тип события",
      level: "Уровень",
      day: "День",
      month: "Месяц",
      startDate: "Дата начала",
      endDate: "Дата окончания",
      details: "Подробности",
      hasGear: "Экипировка включена",
      hasGuide: "Выезд с гидом",
      bikes: "Парк байков",
      freshUpdate: "Свежее обновление",
      variants: "Варианты и цены",
      tag: "Тег",
      text: "Текст",
      pinned: "Закреплено",
      platform: "Платформа",
      autoParse: "Автопарсинг",
      status: "Статус",
      blocked: "Блокировка публикаций",
      record: "Запись",
      create: "Создание",
      update: "Редактирование",
      delete: "Удаление",
      publish_queue: "Публикация из очереди",
      lat: "Широта",
      lng: "Долгота",
      mapUrl: "Ссылка на карту",
      classes: "Классы техники",
      images: "Галерея фото",
      sourceName: "Источник",
      tags: "Теги",
      description: "Описание",
      route: "Маршрут",
      requirements: "Требования",
      schedule: "Расписание",
      cost: "Стоимость / взнос",
      meetingPoint: "Точка сбора",
      ownerProfile: "Профиль администратора",
      featuredRentalId: "Рекомендуемый прокат"
    };

    const COLLECTIONS = ["news", "events", "rentals", "products", "forumPosts", "channels"];
    const BLOCKED_IMAGE_HOST_RE = /(?:^|\.)(?:sevenmx\.com|images\.cmsnl\.com|rozetka\.com\.ua|skybike\.ua|avantsb\.ru)$/i;

    function clone(v) {
      if (v === null || v === undefined || typeof v !== "object") return v;
      try { return JSON.parse(JSON.stringify(v)); } catch { return v; }
    }

    function isValidHttpsUrl(value) {
      if (typeof value !== "string" || !value.trim()) return false;
      try {
        const u = new URL(value.trim());
        return u.protocol === "https:" && !u.username && !u.password;
      } catch {
        return false;
      }
    }

    function isValidImageUrl(value) {
      const s = String(value || "").trim();
      if (!s || /[\u0000-\u001f"'<>]/.test(s)) return false;
      if (s.startsWith("./assets/") && !s.includes("..")) return true;
      return isValidHttpsUrl(s);
    }

    function isBlockedImageUrl(value) {
      const s = String(value || "").trim();
      if (!isValidImageUrl(s)) return true;
      if (s.startsWith("./assets/")) return false;
      try {
        return BLOCKED_IMAGE_HOST_RE.test(new URL(s).hostname);
      } catch {
        return true;
      }
    }

    function getSafeImageUrl(item) {
      if (!item || typeof item !== "object") return "";
      const list = [];
      if (item.image) list.push(item.image);
      if (Array.isArray(item.images)) list.push(...item.images);
      for (const u of list) {
        if (u && !isBlockedImageUrl(u)) return String(u).trim();
      }
      return "";
    }

    function getReviewId(review) {
      if (review?.id) return String(review.id);
      let hash = 2166136261;
      const payload = JSON.stringify([review?.author, review?.text, review?.rating, review?.time]);
      for (const ch of payload) {
        hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
      }
      return "demo-" + (hash >>> 0).toString(16);
    }

    function normalizeKind(kind) {
      const map = {
        rental: "rentals", rentals: "rentals",
        product: "products", products: "products", shop: "products", shops: "products",
        event: "events", events: "events",
        news: "news",
        forum: "forumPosts", post: "forumPosts", forumPosts: "forumPosts",
        channel: "channels", channels: "channels",
        comment: "comments", comments: "comments",
        support: "support", users: "users", user: "users"
      };
      return Object.hasOwn(map, kind) ? map[kind] : kind;
    }

    function formatTime(ts) {
      if (!Number.isFinite(Number(ts))) return "";
      try {
        return new Date(Number(ts)).toLocaleString("ru-RU", {
          day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"
        });
      } catch {
        return "";
      }
    }

    function parseBodyText(raw) {
      if (!raw) return "";
      if (typeof raw === "object") return String(raw.text || raw.reason || "");
      const str = String(raw).trim();
      if (str.startsWith("{") || str.startsWith("[")) {
        try {
          const parsed = JSON.parse(str);
          if (parsed && typeof parsed === "object") return String(parsed.text || parsed.reason || "");
        } catch {
          return str;
        }
      }
      return str;
    }

    function classifyReason(rawText, reasonCode) {
      if (reasonCode && Object.hasOwn(REASON_META, reasonCode)) return REASON_META[reasonCode];
      const t = String(rawText || "").toLowerCase();
      if (/мошен|развод|кидал|обман|фишинг|scam/.test(t)) return REASON_META.scam;
      if (/спам|реклам|гараж|куплю|продам|рассыл|бот|spam/.test(t)) return REASON_META.spam;
      if (/оскорб|травл|мат|хам|груб|униж|insult/.test(t)) return REASON_META.insult;
      if (/фейк|накрут|выдум|лож|недостовер|fake/.test(t)) return REASON_META.fake;
      if (/неактуал|устарел|закрыт|не работа|старые цен|outdated/.test(t)) return REASON_META.outdated;
      return REASON_META.rules;
    }

    function getDecisionLabel(code) {
      return Object.hasOwn(DECISION_LABELS, code) ? DECISION_LABELS[code] : "Обработано";
    }

    function getStatusMeta(code) {
      return Object.hasOwn(REPORT_STATUSES, code) ? REPORT_STATUSES[code] : REPORT_STATUSES.new;
    }

    function getFieldLabel(field) {
      return Object.hasOwn(FIELD_LABELS, field) ? FIELD_LABELS[field] : "Параметр";
    }

    function formatFieldValue(kind, field, val) {
      if (val === null || val === undefined || val === "") return "";
      const s = String(val);
      if (field === "status" && Object.hasOwn(ENTITY_STATUSES, s)) return ENTITY_STATUSES[s];
      if (field === "category") {
        if (kind === "news" && Object.hasOwn(NEWS_CATEGORIES, s)) return NEWS_CATEGORIES[s];
        if (kind === "products" && Object.hasOwn(SHOP_CATEGORIES, s)) return SHOP_CATEGORIES[s];
      }
      if (field === "subcategory" && Object.hasOwn(SHOP_SUBCATEGORIES, s)) return SHOP_SUBCATEGORIES[s];
      if (field === "level" && Object.hasOwn(EVENT_LEVELS, s)) return EVENT_LEVELS[s];
      if (field === "blocked") return s === "1" || s === "true" ? "Заблокирован" : "Разблокирован";
      if (["hasGear", "hasGuide", "autoParse", "pinned"].includes(field)) {
        return s === "1" || s === "true" ? "Да" : "Нет";
      }
      return s;
    }

    return {
      STORAGE_KEY,
      ACCOUNTS_KEY,
      OWNER_PROFILE_KEY,
      KIND_META,
      NEWS_CATEGORIES,
      EVENT_LEVELS,
      EVENT_TYPES,
      RENTAL_CLASSES,
      SHOP_CATEGORIES,
      SHOP_SUBCATEGORIES,
      SHOP_CATEGORY_SUBCATEGORIES,
      ENTITY_STATUSES,
      REPORT_STATUSES,
      REASON_META,
      DECISION_LABELS,
      FIELD_LABELS,
      COLLECTIONS,
      clone,
      isValidHttpsUrl,
      isValidImageUrl,
      isBlockedImageUrl,
      getSafeImageUrl,
      getReviewId,
      normalizeKind,
      formatTime,
      parseBodyText,
      classifyReason,
      getDecisionLabel,
      getStatusMeta,
      getFieldLabel,
      formatFieldValue
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
