const fs = require("node:fs");
const path = require("node:path");

const GROUPS = {
  shop: ["shop-wishlist", "shop-detail", "shop"],
  dialogs: ["dialogs-rental", "dialogs-settings", "dialogs"],
  rentals: ["rentals-feed", "rentals"],
  art: ["art-profile", "art"],
  interaction: ["interaction-shop", "interaction-club", "interaction"],
  "modal-events": ["modal-submit", "modal-events"],
  account: ["account", "account-bulk", "account-lk"],
  topbar: ["topbar-panels", "topbar"],
  "news-feed": ["news-fetch", "news-feed"],
  search: ["search-index", "search"],
  "news-text": ["news-text", "news-translate"],
  admin: ["admin", "admin-history"]
};

// Старые изолированные тесты извлекают отдельные функции для запуска в vm.
module.exports = (...names) => {
  const expanded = [];
  const seen = new Set();
  for (const name of names) {
    const parts = GROUPS[name] || [name];
    for (const part of parts) {
      if (seen.has(part)) continue;
      seen.add(part);
      expanded.push(part);
    }
  }
  return expanded.map(name => {
    const file = name === "app" ? "app.js" : "assets/app/" + name + ".js";
    return fs.readFileSync(path.join(__dirname, "../..", file), "utf8").replaceAll("\r", "");
  }).join("\n");
};
