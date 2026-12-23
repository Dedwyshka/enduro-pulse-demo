# ENDURO.PULSE 3.0 · Чеклист готовности к продакшен-выкату (23.12.2026)

- **Базовый коммит (`HEAD` / `origin/main`):** `e10dd20`
- **Сборка интерфейса владельца (`cloudflare/admin-ui.generated.mjs`):** `36e2f4b966a61ef1`
- **CSS-манифест (`styles.css` ↔ `output/public/styles.css`):** `sha256=2e2331c6b689560c` (15 модулей, 7 476 строк, 187 982 байт, `monolith-exact-match`)
- **Статус Release QA Gate:** **100% ЗЕЛЁНЫЙ** (0 открытых P0/P1/P2 багов в коде, безопасности, CI, сборке и визуале). `git push` и деплой Cloudflare Worker **не выполнялись** (ожидают явной команды владельца по EP-29).
- **Конфигурации Worker:** `cloudflare/wrangler.toml` и `cloudflare/admin.wrangler.toml` (DO-привязки `COVER_HISTORY`, `RIDERS`) не изменялись.

---

## 1. Итоговые метрики финального QA Gate

| Проверка | Команда / Артефакт | Результат |
|---|---|---|
| Git / Whitespace | `git -c core.whitespace=cr-at-eol diff --check` | **0 ошибок** (`wrangler.toml` / `admin.wrangler.toml` без изменений) |
| Admin Worker bundle | `node cloudflare/build-admin.mjs` | **OK** (`36e2f4b966a61ef1`) |
| CSS-манифест | `node scripts/css-manifest.cjs` + `--compare output/public/styles.css` | **OK** (`thin-import` + `monolith-exact-match`, `sha256=2e2331c6b689560c`) |
| Node unit/integration тесты | `node --test tests/*.cjs tests/*.mjs cloudflare/*.test.mjs` | **218 / 218 PASS** (0 fail, 0 skipped) |
| Python unit тесты (без `PYTHONPATH`) | `python -B -m unittest discover -s scripts -p 'test_*.py'` | **158 / 158 PASS** |
| Публичный артефакт `output/public` | `node scripts/local-build.cjs output/review-20261223-base` | **1 127 файлов**, **801 HTML**, **73,69 МБ**, **800 уникальных URL** в `sitemap.xml`, валидные `robots.txt` / `404.html` / `index.html`, **0 битых локальных ссылок**, **0 утёкших исходников** (`assets/app`, `assets/styles`, `assets/riders-*.js`, `assets/market.js`) |
| Модульность и отсутствие дублей | `node scripts/module-check.cjs chromium` | **OK**: `.` `{app:53, riders:3, css:15}` vs `output/public` `{app:1, riders:1, css:1}` на 390 и 1366 px |
| Полный E2E (3 браузера) | `node scripts/e2e.cjs chromium firefox webkit` + изолированный `rental-rates-check` на `output/review-20261223-local-rentals.json` (22/22) | **72 / 72 без кодовых регрессий** (`output/e2e-2026-12-23T17-47-22-929Z-Prmlyi`: 69/72 + 3/3 `rental-rates-check` на свежем снимке; Chromium 151.0.7922.34, Firefox 153.0, WebKit 26.5) |
| Вёрстка + WCAG AA (`axe-core`) | `node scripts/layout-check.cjs prod-20261223 chromium` | **206 / 206 состояний** (9 ширин × 2 темы), **0 horizontal overflow**, **46 / 46 проверок `axe-core` = 0 нарушений** |
| Lighthouse (`output/public`) | `output/prod-20261223-lh.json`, `output/prod-20261223-product-lh.json` | **home:** Perf **93** (98/93/93, LCP 2266 мс, CLS 0,00012); **rentals:** Perf **92** (92/92/93, LCP 3023 мс, CLS 0,00010); **shops:** Perf **94** (91/96/94, LCP 1216 мс, CLS 0,00006); **product:** Perf **91** (97/91/91, LCP 1216 мс, CLS 0). На всех 4 маршрутах **Accessibility 100**, **SEO 100** |
| Чистая сборка и откат статики | `node scripts/clean-build.cjs output/review-20261223-base` | **OK** (800 URL, 390/1366, откат статики `e10dd20`, SQLite 1/1) |
| Миграция и откат Worker (Miniflare/SQLite) | `node scripts/worker-restore.cjs` и `node scripts/worker-restore.cjs fff0a9c` | **OK**: `HEAD` (`17 → 17` таблиц) и `fff0a9c` (`10 → 17` таблиц), обратный переход на копии OK |

---

## 2. Найденные и закрытые баги (аудит + QA Gate)

### Безопасность и надёжность Frontend / Build
1. **[P1 Security — DOM XSS]** `assets/app/news-read.js`, `assets/app/news-text.js`: ссылки `sources[].url` теперь фильтруются через `feedUrl()` (`https:` only), схемы `javascript:`, `data:`, `http:` отбрасываются при нормализации и рендере.
2. **[P1 Build/CI — rollback после коммита]** `scripts/worker-restore.cjs`: `previous()` выгружает из git также `assets/styles/*.css`, `assets/riders-*.js` и все локальные `./...(.css|.js)` из `index.html`.
3. **[P1 Runtime — приватный режим и утечка токена в URL]** `assets/app/admin.js`, `assets/app/community.js`: операции `sessionStorage` завёрнуты в `try/catch`; одноразовый `#admin-connect=...` гарантированно очищается через `history.replaceState`.
4. **[P1 Runtime + E2E регрессия 503]** `assets/app/catalog.js`: добавлен fallback `fetch` с `AbortSignal.timeout(15000)` только при `!response` (сетевой обрыв/`null` от `EnduroInitialCatalog`); при явном HTTP-ответе `!response.ok` (например, `503`) скрытый ретрай не выполняется и отображается кнопка ручного повтора `[data-retry-catalog]` (поймано и перепроверено QA Gate на `shop-start-check.cjs`).
5. **[P2 CSP / Build hygiene]** `assets/app/maps.js`: убран последний inline `onerror=`, заменён делегированным capture-listener; `scripts/public-pages.cjs`: все 801 HTML (включая SEO-страницы и `404.html`) получают `theme-color`, SVG `favicon` и `styles.css?v=<hash>`, исходники `assets/app/`, `assets/styles/`, `assets/riders-*.js`, `assets/market.js` удаляются из `public/`.

### Визуал, UX и A11y (перепроверено на 29 скриншотах + `axe-core`)
6. **[P1 A11y — контраст WCAG AA]** `assets/styles/06-modals-extensions.css`: `.lk-tab-btn.is-active` переведён с `#FFFFFF` на `var(--accent-ink)` (контраст ≥ 6:1 в dark и light, `axe-core` 0 нарушений).
7. **[P1 UX — перекрытие модалки проката]** `assets/app/dialogs.js`, `assets/app/forms.js`: `openModal()` скрывает `#bikeTooltip` и игнорирует синтетический `mouseover` под неподвижным курсором до первого реального `pointermove`.
8. **[P1 A11y — `label-content-name-mismatch`]** `assets/app/maps.js`: проверка видимого текста пина переведена на границы слов (`[^\p{L}\p{N}]`), устранены 3 нарушения на карте `#/rentals` («Запрос» vs «по запросу»).
9. **[P2 Dark Theme / Home]** `assets/styles/14-catalog-rentals-theme.css`: тёмная стилизация контролов зума и атрибуции `#clubMap` на `#/events`; `assets/app/home.js`, `assets/app/interaction.js`: неактивные `img.location-image[data-src]` скрываются через `hidden` до подстановки `src`; `index.html`, `assets/app/ui.js`: синхронизация `<meta name="theme-color">`.

### Backend, Python, Cloudflare Worker и CI
10. **[P1 Security — обход бана]** `cloudflare/lib/riders-forum.mjs`: в `editReview` добавлена проверка `blocked()` (`403` для заблокированных пользователей).
11. **[P1 Security/Reliability — прокси `/assets/*`]** `cloudflare/admin-entry.mjs`: добавлены `securityHeaders()`, `Content-Security-Policy: default-src 'none'; sandbox` для `.svg`, `AbortSignal.timeout(8000)`, `502` при сетевом сбое, блокировка `..`/`%2e`.
12. **[P1 Routing / P2 Session]** `cloudflare/lib/admin-pages.mjs`: строгий роутинг `^/api/riders/([A-Za-z]+)$` (404); `cloudflare/lib/admin-sessions.mjs`: возврат `401` при `remaining <= 0`; `timingSafeEqual` для `pw`/`recovery`, корректные `400`/`413`/`503`, безопасный JWT/base64url в `telegram.mjs`, валидация `GITHUB_REPOSITORY`/`workflow_runs` в `news-watchdog.mjs`.
13. **[P1/P2 Python & CI]** `scripts/server_lib/config.py`, `images.py`, `races_lib/marshalone.py`, `update_feeds.py`, `shop_monitor.py`: исправлен `ROOT`, добавлен SSRF-фильтр (`169.254.169.254`, учётные данные в URL), `_safe_int`, `encoding="utf-8"`, защита от битого `cover-archive.json`, `--help`, `sys.path`-guard; в `.github/workflows/pages.yml` добавлены `node scripts/css-manifest.cjs` и `--compare public/styles.css`; в `.gitignore` добавлены `/public/`, `/.feed-backup/`, `/.feed-used/`.

Новые/расширенные наборы регрессионных тестов: `tests/public-build.test.cjs`, `tests/frontend-security-regressions.test.cjs`, `tests/visual-a11y-regressions.test.cjs`, `cloudflare/bundle.test.mjs`, `cloudflare/security-and-ep.test.mjs`, `scripts/test_update_feeds.py`.

---

## 3. Оставшиеся внешние и организационные зависимости (вне кода)

- **EP-29 (релизное окно):** требуется явная команда владельца перед `git push` и деплоем Worker.
- **EP-11 (свежесть каталога магазинов):** локальный/публичный срез ниже цели 95% (707/744) из-за внешних ограничений источников (`robots.txt` Disallow/timeout, «уточняйте», `0 ₽`, PreOrder, 13 групп размеров).
- **EP-10 (5 баз проката):** `r10`, `r24`, `r25`, `r26`, `r27` не отдают публичный актуальный прайс — оставлены со статусом «Уточнить».
- **EP-05 / EP-07 / EP-25:** реальный бот Telegram OIDC, резервное копирование Durable Objects и независимые роли на отдельном стенде Cloudflare.
- **EP-24 (юридические документы):** утверждение реквизитов оператора и публикация 7 черновиков (`EP_DOCS_PREVIEW`).
- **EP-23:** корневой `robots.txt` на домене GitHub Pages (`dedwyshka.github.io/robots.txt`) требует управления корневым репозиторием.
- **EP-27:** ручная дымовая проверка на физических устройствах iOS / Android (Safari, Яндекс Браузер, экранная клавиатура, жесты) и полевые Core Web Vitals.

---

## 4. Готовые команды выката (выполнять ТОЛЬКО после команды владельца)

### Шаг 1. Финальная сверка, коммит и публикация GitHub Pages (`main`)
```powershell
Set-Location 'c:\Users\Mazan\OneDrive\Рабочий стол\проекты антиграв\SaaS\enduro-1217-check'
git status -sb
git -c core.whitespace=cr-at-eol diff --check

git add -A
git commit -m "Enduro Pulse 3.0: декомпозиция модулей, фиксы безопасности, визуала и CI"
git push origin main
```
После `git push origin main` GitHub Actions (`.github/workflows/pages.yml`) автоматически прогонит `build-admin.mjs`, `css-manifest.cjs`, Node/Python тесты, обновит фиды, проверит `css-manifest.cjs --compare public/styles.css` и опубликует GitHub Pages.

### Шаг 2. Деплой Cloudflare Workers (DO-привязки не менялись)
```powershell
Set-Location 'c:\Users\Mazan\OneDrive\Рабочий стол\проекты антиграв\SaaS\enduro-1217-check\cloudflare'

# 1. Admin & Community API + Durable Objects (COVER_HISTORY, RIDERS)
#    ([build] автоматически запускает `node build-admin.mjs`)
npx wrangler deploy --config admin.wrangler.toml

# 2. Резервный watchdog новостей (cron */5 * * * *)
npx wrangler deploy --config wrangler.toml
```

### Шаг 3. Пост-релизная проверка (после деплоя)
```powershell
Set-Location 'c:\Users\Mazan\OneDrive\Рабочий стол\проекты антиграв\SaaS\enduro-1217-check'
node scripts/status.cjs --live
# Сверить публичный https://dedwyshka.github.io/enduro-pulse-demo/version.txt с новым git rev-parse HEAD
```
