// Редактор хранит только разрешённые переопределения. Исходная лента не переписывается.
const fields = {
  rentals: [
    "name", "district", "address", "website", "vk", "telegram",
    "priceNote", "minPrice", "lat", "lng", "hasGear", "hasGuide",
    "freshUpdate", "image", "status"
  ],
  products: [
    "name", "brand", "category", "subcategory", "image", "status"
  ],
  news: [
    "title", "category", "region", "published", "image",
    "summary", "fullText", "status"
  ],
  events: [
    "title", "type", "level", "day", "month", "startDate", "endDate",
    "location", "sourceName", "url", "image",
    "description", "route", "requirements", "schedule", "cost", "meetingPoint", "status"
  ],
  channels: [
    "title", "platform", "region", "url", "autoParse", "status"
  ],
  forumPosts: [
    "tag", "text", "pinned", "status"
  ],
  support: ["url"],
  users: ["blocked"]
};

const HTTPS_URL_FIELDS = new Set(["website", "url", "vk", "telegram"]);
const LONG_TEXT_FIELDS = new Set(["summary", "fullText", "description", "route", "requirements", "schedule", "cost", "meetingPoint", "freshUpdate", "text"]);
const BOOLEAN_FIELDS = new Set(["hasGear", "hasGuide", "autoParse", "pinned"]);
const NUMBER_FIELDS = new Set(["minPrice", "lat", "lng"]);
const NEWS_CATEGORIES = new Set(["gear_parts", "tournaments", "new_bikes", "ru_scene", "adv_tour"]);
const EVENT_LEVELS = new Set(["novice", "light", "hard", "pro", "adv"]);
const ENTITY_STATUSES = new Set(["published", "draft", "hidden"]);

export function publicEdits(q) {
  return q("SELECT kind,target,field,value FROM corrections WHERE kind!='users' AND value IS NOT NULL");
}

export function edit(q, storage, data, owner) {
  const fail = (error, status = 400) => Response.json({ error }, { status });
  if (data.mode === "history") return Response.json({ history: q("SELECT * FROM correction_log ORDER BY id DESC LIMIT 100") });
  let { kind, target, field, value, mode } = data;
  if (mode === "undo") {
    const previous = q("SELECT * FROM correction_log WHERE id=?", Number(data.id))[0];
    if (!previous) return fail("Изменение не найдено.");
    ({ kind, target, field } = previous);
    value = previous.before_value;
  }
  if (
    !Object.hasOwn(fields, kind) ||
    !fields[kind].includes(field) ||
    typeof target !== "string" ||
    !target ||
    target.length > 200 ||
    /[\u0000-\u001f]/.test(target)
  ) return fail("Проверь раздел и идентификатор.");
  if (kind === "support" && target !== "footer") return fail("Проверь адрес блока.");
  if (kind === "users" && (target.toLowerCase() === String(owner || "").toLowerCase() || !q("SELECT 1 FROM riders WHERE nick=?", target).length)) {
    return fail("Неизвестный или защищённый профиль.");
  }
  if (value !== null) {
    const maxLen = LONG_TEXT_FIELDS.has(field) ? 4000 : 500;
    if (typeof value !== "string" || !value.trim() || value.length > maxLen) {
      return fail(`Нужно от 1 до ${maxLen} символов.`);
    }
    value = value.trim();
    if (field === "blocked" && value !== "1") return fail("Проверь решение.");
    if (HTTPS_URL_FIELDS.has(field)) {
      let url;
      try { url = new URL(value); } catch { return fail("Нужна HTTPS-ссылка."); }
      if (url.protocol !== "https:" || url.username || url.password) return fail("Нужна HTTPS-ссылка без учётных данных.");
      value = url.href;
    }
    if (field === "image") {
      if (value.startsWith("./assets/")) {
        if (value.includes("..") || !/^\.\/assets\/[A-Za-z0-9/_.-]+\.(?:png|jpe?g|webp|avif|gif|svg)$/i.test(value)) {
          return fail("Некорректный локальный путь к изображению ./assets/...");
        }
      } else {
        let url;
        try { url = new URL(value); } catch { return fail("Нужна HTTPS-ссылка или путь ./assets/..."); }
        if (url.protocol !== "https:" || url.username || url.password) return fail("Нужна HTTPS-ссылка без учётных данных.");
        value = url.href;
      }
    }
    if (kind === "news" && field === "category" && !NEWS_CATEGORIES.has(value)) return fail("Неизвестная рубрика.");
    if (kind === "events" && field === "level" && !EVENT_LEVELS.has(value)) return fail("Неизвестный уровень сложности.");
    if (field === "status" && !ENTITY_STATUSES.has(value)) return fail("Неизвестный статус публикации.");
    if (BOOLEAN_FIELDS.has(field) && !["0", "1", "true", "false"].includes(value)) return fail("Проверь логическое значение.");
    if (NUMBER_FIELDS.has(field) && !Number.isFinite(Number(value))) return fail("Нужно корректное число.");
  }
  const old = q("SELECT value,version FROM corrections WHERE kind=? AND target=? AND field=?", kind, target, field)[0];
  if (mode === "preview") return Response.json({ value, version: old?.version || 0, previous: old?.value ?? null });
  if (!["save", "undo"].includes(mode) || Number(mode === "undo" ? data.id : data.version) !== (old?.version || 0)) {
    return fail("Карточка изменилась. Обнови предпросмотр.", 409);
  }
  const now = Date.now();
  storage.transactionSync(() => {
    const id = q(
      "INSERT INTO correction_log(kind,target,field,before_value,value,author,created) VALUES(?,?,?,?,?,?,?) RETURNING id",
      kind, target, field, old?.value ?? null, value, owner, now,
    )[0].id;
    q("INSERT OR REPLACE INTO corrections VALUES(?,?,?,?,?)", kind, target, field, value, id);
    if (kind === "users") {
      if (value) q("INSERT OR REPLACE INTO forum_blocks VALUES(?,?,?)", target, "Решение владельца", now);
      else q("DELETE FROM forum_blocks WHERE nick=?", target);
    }
  });
  return Response.json({ ok: true, corrections: publicEdits(q) });
}
