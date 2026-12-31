const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const INFO_KEYS = ["contacts", "forum-rules", "terms", "privacy", "reports", "sources", "choices"];

test("docs/site-info.json содержит 7 разделов, требования 152-ФЗ и не содержит фейковых ИНН/ОГРН", () => {
  const info = JSON.parse(read("docs/site-info.json").replace(/^\uFEFF/, ""));
  assert.deepEqual(Object.keys(info), INFO_KEYS);
  for (const key of INFO_KEYS) {
    assert.ok(Array.isArray(info[key]) && info[key].length >= 3, `Раздел ${key} должен содержать заголовок, вводку и абзацы`);
    for (const part of info[key]) {
      assert.equal(typeof part, "string");
      assert.ok(part.trim().length > 0, `Пустой абзац в ${key}`);
      assert.doesNotMatch(part, /\b(?:ИНН|ОГРН|ОГРНИП)\s*[:№]?\s*\d{10,15}\b/i, `Нельзя выдумывать реквизиты в ${key}`);
    }
  }
  const privacyText = info.privacy.join(" ");
  assert.match(privacyText, /152-ФЗ/);
  assert.match(privacyText, /Цели обработки/i);
  assert.match(privacyText, /Состав обрабатываемых данных/i);
  assert.match(privacyText, /отзыв[а-я]* согласия/i);
  assert.match(privacyText, /удалени[а-я]* аккаунта/i);
  assert.match(privacyText, /на территории Российской Федерации|российском сервере/i);

  const termsText = info.terms.join(" ");
  assert.match(termsText, /Отказ от ответственности/i);
  assert.match(termsText, /бронирован/i);

  const contactsText = info.contacts.join(" ");
  assert.match(contactsText, /форм[а-я]* жалобы/i);
  assert.match(contactsText, /GitHub/i);
});

test("index.html содержит referrer meta-тег и ссылки на правовые страницы в футере", () => {
  const html = read("index.html");
  assert.match(html, /<meta\s+name="referrer"\s+content="strict-origin-when-cross-origin">/);
  const footerMatch = html.match(/<footer class="site-footer">[\s\S]*?<\/footer>/);
  assert.ok(footerMatch, "В index.html должен быть <footer class=\"site-footer\">");
  const footer = footerMatch[0];
  for (const key of ["privacy", "terms", "contacts", "forum-rules", "reports", "sources", "choices"]) {
    assert.match(footer, new RegExp(`href="\\./info/${key}/"`), `В футере index.html нет ссылки ./info/${key}/`);
  }
});

test("dialogs.js рендерит неотмеченный чекбокс ПДн, поле почты и уведомление на входе", () => {
  const env = vm.createContext({
    EnduroModules: {},
    HTMLElement: class {},
    document: { body: { classList: { toggle() {} }, children: [] }, activeElement: null },
    window: { location: { hash: "" }, history: { back() {}, replaceState() {} } },
  });
  vm.runInContext(read("assets/app/dialogs.js"), env);

  const state = {
    modal: { type: "auth", id: null, meta: null },
    authModalTab: "register",
    authDraftNick: "",
    authDraftPhone: "",
    authError: "",
    rememberMe: true,
    showPass: { login: false, reg: false, regConfirm: false, forgot: false },
  };
  const modalBody = {
    innerHTML: "",
    querySelector: () => null,
  };
  const dialogs = env.EnduroModules.dialogs({
    state,
    viewRoot: { querySelectorAll: () => [], focus() {} },
    authOpenBtn: { focus() {} },
    profileBtn: { focus() {} },
    modalOverlay: { classList: { contains: () => true, remove() {}, add() {} }, contains: () => false },
    modalShell: { classList: { toggle() {}, remove() {} }, scrollTop: 0 },
    modalBody,
    modalCloseBtn: { focus() {} },
    lightboxOverlay: { classList: { contains: () => true, remove() {}, add() {} } },
    lightboxImg: {},
    lightboxCaption: {},
    legacyProfile: () => null,
    settingsVersion: () => "1",
    getCurrentUser: () => null,
    esc: (s) => String(s ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;"),
    iconEye: () => "",
    enhanceCustomSelects() {},
    hideBikeTooltip() {},
    renderRentalModalHtml: () => "",
    renderReportModalHtml: () => "",
    renderSettingsModalHtml: () => "",
  });

  dialogs.renderModalContent();
  const regHtml = modalBody.innerHTML;
  const checkboxTag = regHtml.match(/<input\b[^>]*id="regLegalConsent"[^>]*>/);
  assert.ok(checkboxTag, "На вкладке регистрации должен быть чекбокс #regLegalConsent");
  assert.match(checkboxTag[0], /\btype="checkbox"/);
  assert.match(checkboxTag[0], /\brequired\b/);
  assert.match(checkboxTag[0], /\baria-required="true"/);
  assert.match(checkboxTag[0], /\baria-describedby="regConsentError"/);
  assert.doesNotMatch(checkboxTag[0], /\bchecked\b/, "Чекбокс ПДн не должен быть отмечен по умолчанию");
  assert.match(regHtml, /<label\b[^>]*for="regLegalConsent"[\s\S]*?href="\.\/info\/privacy\/"[\s\S]*?href="\.\/info\/terms\/"[\s\S]*?href="\.\/info\/forum-rules\/"/);
  assert.match(regHtml, /id="regConsentError"/);
  assert.doesNotMatch(regHtml, /резервный код/i);
  assert.match(regHtml, /Почта \(необязательно\)/);
  assert.doesNotMatch(regHtml.match(/<input[^>]*id="authEmail"[^>]*>/)[0], /required/);

  state.authModalTab = "login";
  dialogs.renderModalContent();
  const loginHtml = modalBody.innerHTML;
  assert.match(loginHtml, /id="authLoginForm"/);
  assert.match(loginHtml, /href="\.\/info\/privacy\/"/);
  assert.match(loginHtml, /href="\.\/info\/terms\/"/);
});

test("modal-submit.js блокирует регистрацию без галочки ПДн и пропускает после согласия", async () => {
  const toasts = [];
  const requests = [];
  let completedNick = null;
  let focusedConsent = false;

  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      toggle: (c, force) => (force === undefined ? (set.has(c) ? set.delete(c) : set.add(c)) : (force ? set.add(c) : set.delete(c))),
      contains: (c) => set.has(c),
    };
  };

  const attrs = new Map();
  const consentEl = {
    id: "regLegalConsent",
    checked: false,
    setAttribute(k, v) { attrs.set(k, String(v)); },
    removeAttribute(k) { attrs.delete(k); },
    focus() { focusedConsent = true; },
  };
  const consentErr = {
    id: "regConsentError",
    textContent: "",
    classList: makeClassList(["hidden"]),
  };
  const elements = new Map([
    ["regNick", { value: "TrailRider99" }],
    ["regPassword", { value: "StrongPass123!" }],
    ["authEmail", { value: "user@example.test" }],
    ["mailCode", { value: "123456", focus() {} }],
    ["regLegalConsent", consentEl],
    ["regConsentError", consentErr],
  ]);

  const modalListeners = new Map();
  const modalBody = {
    addEventListener(type, fn) { modalListeners.set(type, fn); },
  };
  const viewRoot = { addEventListener() {} };

  const env = vm.createContext({
    EnduroModules: {},
    AbortController,
    document: { getElementById: (id) => elements.get(id) || null },
    window: { location: { hash: "" } },
  });
  vm.runInContext(read("assets/app/modal-submit.js"), env);
  vm.runInContext(read("assets/app/forms.js"), env);

  const state = { modal: { type: "auth" }, session: null, rememberMe: false, authError: "" };
  const authDialog = { pendingAuth: null };

  env.EnduroModules.forms({
    DATA: {},
    state,
    viewRoot,
    modalBody,
    saveChange() {},
    getCurrentUser() {},
    showToast(msg) { toasts.push(msg); },
    requireAuth() {},
    getProfileLikedVisibleKeys: () => [],
    acceptReview() {},
    restoreFilterFocus() {},
    showBikeTooltip() {},
    hideBikeTooltip() {},
    getProductMinInStock() {},
    openWishlistPopover() {},
    renderActiveView() {},
    publishEntry() {},
  });

  const { handleModalSubmit } = env.EnduroModules.modalSubmit({
    DATA: { rentals: [], users: {} },
    catalogStore: {},
    ensureCatalog() {},
    state,
    logoutPending: () => false,
    finishLogout: async () => true,
    modalBody,
    isValidEmail: () => true,
    loadAccounts: () => [],
    saveAccounts() {},
    legacyProfile: () => null,
    importDemo: () => false,
    settingsVersion: () => "1",
    saveChange: () => true,
    getCurrentUser: () => null,
    getInitials: () => "TR",
    getUserProfile: (nick) => ({ nick }),
    showToast(msg) { toasts.push(msg); },
    navigateTo() {},
    syncFromHash() {},
    updateAuthTopbar() {},
    requireAuth: () => true,
    acceptReview() {},
    isLinkedOwnerEmail: async () => false,
    signInAsLinkedOwner: async () => {},
    authDialog,
    closeModal() {},
    renderModalContent() {},
    renderActiveView() {},
    completeLogin(profile) { completedNick = profile.nick; },
    club: { visibility: new Map() },
    riderRequest: async (action, payload) => {
      requests.push({ action, payload });
      if (action === "sendCode") return { sent:true };
      if (action === "register") return { nick: payload.nick, created: Date.now() };
      if (action === "load") return { me: { nick: "TrailRider99" } };
      return null;
    },
    applyCommunity() {},
    publishEntry: async () => null,
    showRecovery() {},
    refreshCommunity: async () => {},
  });

  const submitBtn = { disabled: false };
  const form = {
    id: "authRegisterForm",
    isConnected: true, classList: makeClassList(), querySelectorAll: () => [],
    querySelector: (sel) => (sel === "button[type=submit]" ? submitBtn : sel === ".auth-verify p" ? {} : null),
    hasAttribute: () => false,
  };

  // 1. Без галочки регистрация блокируется до сетевого запроса
  await handleModalSubmit({ target: form, preventDefault() {} });
  assert.equal(requests.length, 0, "Без галочки ПДн не должно быть запроса регистрации");
  assert.equal(completedNick, null);
  assert.equal(attrs.get("aria-invalid"), "true");
  assert.equal(focusedConsent, true);
  assert.equal(consentErr.classList.contains("hidden"), false);
  assert.match(consentErr.textContent, /согласие/i);
  assert.match(toasts.at(-1), /согласие/i);

  // 2. После отметки чекбокса обработчик change в forms.js снимает ошибку
  consentEl.checked = true;
  modalListeners.get("change")({ target: consentEl });
  assert.equal(attrs.has("aria-invalid"), false);
  assert.equal(consentErr.classList.contains("hidden"), true);
  assert.equal(consentErr.textContent, "");

  // 3. С галочкой регистрация проходит
  await handleModalSubmit({ target: form, preventDefault() {} });
  assert.equal(requests[0]?.action, "sendCode");
  assert.equal(requests[0].payload.password, undefined);
  await handleModalSubmit({ target: form, preventDefault() {} });
  assert.equal(requests[1]?.action, "register");
  assert.equal(completedNick, "TrailRider99");
  form.classList.remove("is-verifying");
  elements.get("authEmail").value = "";
  elements.get("mailCode").value = "";
  requests.length = 0;
  await handleModalSubmit({ target: form, preventDefault() {} });
  assert.deepEqual(requests.map(r=>r.action), ["register", "load"]);
});

test("public-pages.cjs собирает все 7 info-страниц по умолчанию, добавляет их в футер и sitemap, а EP_DOCS_PREVIEW=0 отключает их", () => {
  const buildInTmp = (extraEnv = {}) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ep-legal-build-"));
    for (const item of ["index.html", "styles.css", "app.js", "data.js", "assets"]) {
      fs.cpSync(path.join(root, item), path.join(tmp, item), { recursive: true });
    }
    const env = { ...process.env };
    delete env.EP_DOCS_PREVIEW;
    Object.assign(env, extraEnv);
    cp.execFileSync(process.execPath, [path.join(root, "scripts/public-pages.cjs"), tmp], {
      cwd: root,
      stdio: "pipe",
      env,
    });
    return tmp;
  };

  const tmpProd = buildInTmp();
  try {
    const builtIndex = fs.readFileSync(path.join(tmpProd, "index.html"), "utf8");
    const sitemap = fs.readFileSync(path.join(tmpProd, "sitemap.xml"), "utf8");
    const robots = fs.readFileSync(path.join(tmpProd, "robots.txt"), "utf8");

    assert.match(robots, /Sitemap:\s+https:\/\/.+\/sitemap\.xml/);
    assert.match(builtIndex, /<meta\s+name="referrer"\s+content="strict-origin-when-cross-origin">/);
    assert.equal((builtIndex.match(/aria-label="Информация"/g) || []).length, 1, "В футере index.html не должно быть дубля nav[aria-label=Информация]");

    for (const key of INFO_KEYS) {
      const infoFile = path.join(tmpProd, "info", key, "index.html");
      assert.equal(fs.existsSync(infoFile), true, `Должен быть собран info/${key}/index.html`);
      const infoHtml = fs.readFileSync(infoFile, "utf8");
      assert.match(infoHtml, /<meta\s+name="referrer"\s+content="strict-origin-when-cross-origin">/, key);
      assert.match(infoHtml, new RegExp(`<link rel="canonical" href="https://[^"]+/info/${key}/">`), key);
      assert.match(infoHtml, /<meta\s+property="og:title"\s+content="/, key);
      assert.doesNotMatch(infoHtml, /<meta\s+name="robots"\s+content="noindex">/, `Публичная страница info/${key} не должна иметь noindex`);
      assert.match(infoHtml, /<footer class="site-footer">[\s\S]*?aria-label="Информация"[\s\S]*?<\/footer>/, key);
      assert.match(sitemap, new RegExp(`<loc>https://[^<]+/info/${key}/</loc>`), `info/${key}/ должна быть в sitemap.xml`);
      assert.match(builtIndex, new RegExp(`href="https://[^"]+/info/${key}/"`), `info/${key}/ должна быть в футере index.html`);
    }

    for (const rel of ["rentals/index.html", "404.html"]) {
      const pageHtml = fs.readFileSync(path.join(tmpProd, rel), "utf8");
      assert.match(pageHtml, /<meta\s+name="referrer"\s+content="strict-origin-when-cross-origin">/, rel);
      const footerMatch = pageHtml.match(/<footer class="site-footer">[\s\S]*?<\/footer>/);
      assert.ok(footerMatch, `В ${rel} должен быть <footer class="site-footer">`);
      for (const key of ["privacy", "terms", "contacts", "forum-rules"]) {
        assert.match(footerMatch[0], new RegExp(`info/${key}/`), `В футере ${rel} нет info/${key}/`);
      }
    }
  } finally {
    fs.rmSync(tmpProd, { recursive: true, force: true });
  }

  const tmpOptOut = buildInTmp({ EP_DOCS_PREVIEW: "0" });
  try {
    assert.equal(fs.existsSync(path.join(tmpOptOut, "info")), false, "EP_DOCS_PREVIEW=0 должен отключать генерацию info/");
    const builtOptOut = fs.readFileSync(path.join(tmpOptOut, "index.html"), "utf8");
    assert.doesNotMatch(builtOptOut, /info\/privacy\//, "При EP_DOCS_PREVIEW=0 в футере не должно быть битых ссылок на info/");
  } finally {
    fs.rmSync(tmpOptOut, { recursive: true, force: true });
  }
});
