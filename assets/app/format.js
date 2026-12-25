"use strict";
globalThis.EnduroModules.format = function createFormat() {
  const timeZone = "Europe/Moscow";
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone });
  const timestamp = new Intl.DateTimeFormat("ru-RU", {
    timeZone, dateStyle: "short", timeStyle: "short"
  });

  function moscowDay(date = new Date()) {
    return day.format(date);
  }

  function formatMoscowTime(date) {
    const parsed = date instanceof Date ? date : new Date(date);
    if (!Number.isFinite(parsed.getTime())) return "";
    return timestamp.format(parsed);
  }

  const priceFormatter = new Intl.NumberFormat("ru-RU");
  function formatPrice(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return "";
    return priceFormatter.format(num) + " ₽";
  }

  function matchesQuery(fields, query) {
    const normalize=value=>String(value??"").toLowerCase().replace(/ё/g,"е").replace(/\s+/g," ").trim();
    const q=normalize(query);
    if(!q)return true;
    const haystack=fields.map(normalize);
    return q.split(" ").every(term=>haystack.some(field=>field.includes(term)));
  }

  return { moscowDay, formatMoscowTime, formatPrice, matchesQuery };
};
