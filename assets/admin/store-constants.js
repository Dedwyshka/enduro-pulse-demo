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
      pitbike: "Питбайки",
      soft_enduro: "Софт-эндуро",
      hard_enduro: "Хард-эндуро",
      adv: "Турэндуро",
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
      scam: { code: "scam", label: "Мошенничество", pillClass: "pill-bad" }
    };

    const DECISION_LABELS = {
      hide: "Скрыто",
      hideDirect: "Скрыто",
      restore: "Восстановлено",
      restoreDirect: "Восстановлено",
      dismiss: "Отклонено",
      resolve: "Решено",
      delete: "Удалено",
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
      blocked: "Блокировка публикаций"
    };

    const COLLECTIONS = ["news", "events", "rentals", "products", "forumPosts", "channels"];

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
      try {
        const parsed = JSON.parse(raw);
        return String(parsed?.text || parsed?.reason || raw);
      } catch {
        return String(raw);
      }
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
      return DECISION_LABELS[code] || "Обработано";
    }

    function getStatusMeta(code) {
      return REPORT_STATUSES[code] || REPORT_STATUSES.new;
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
      ENTITY_STATUSES,
      REPORT_STATUSES,
      REASON_META,
      DECISION_LABELS,
      FIELD_LABELS,
      COLLECTIONS,
      clone,
      isValidHttpsUrl,
      formatTime,
      parseBodyText,
      classifyReason,
      getDecisionLabel,
      getStatusMeta
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
