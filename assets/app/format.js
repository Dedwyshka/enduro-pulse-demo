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
    return timestamp.format(date);
  }

  const priceFormatter = new Intl.NumberFormat("ru-RU");
  function formatPrice(value) {
    return priceFormatter.format(Number(value)) + " ₽";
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
