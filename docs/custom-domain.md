# Чек-лист переезда ENDURO.PULSE на свой домен

Краткое руководство по переносу текущего стека (**GitHub Pages** + **Cloudflare Worker `enduro-pulse-admin`** + статическая сборка `scripts/public-pages.cjs` / `scripts/seo-pages.cjs` + PWA `sw.js`) с `https://dedwyshka.github.io/enduro-pulse-demo` на собственный домен (далее для примера — `example.ru` и `api.example.ru`).

---

## 1. Подготовка DNS

У регистратора или в **Cloudflare DNS** добавь записи:

| Тип | Имя | Значение | Примечание |
| --- | --- | --- | --- |
| `A` | `@` | `185.199.108.153` | Apex-домен на GitHub Pages |
| `A` | `@` | `185.199.109.153` | Apex-домен на GitHub Pages |
| `A` | `@` | `185.199.110.153` | Apex-домен на GitHub Pages |
| `A` | `@` | `185.199.111.153` | Apex-домен на GitHub Pages |
| `AAAA` | `@` | `2606:50c0:8000::153` … `2606:50c0:8003::153` | IPv6 для GitHub Pages (4 записи) |
| `CNAME` | `www` | `dedwyshka.github.io` | Редирект `www` → apex |
| Custom Domain | `api` | Worker `enduro-pulse-admin` | Создаётся автоматически в Cloudflare Workers |

> **Если DNS в Cloudflare:** на время выпуска TLS-сертификата GitHub Pages поставь для `@` и `www` режим **DNS only (серое облако)**. Если позже включишь прокси (оранжевое облако), выставляй **SSL/TLS → Full (Strict)**.

---

## 2. GitHub Pages, `CNAME` и HTTPS

1. В репозитории `Dedwyshka/enduro-pulse-demo` открой **Settings → Pages → Custom domain**, введи `example.ru` и нажми **Save**.
2. Убедись, что файл `CNAME` попадает в артефакт `public/` при каждом деплое:
   - либо положи файл `CNAME` (одна строка: `example.ru`) в корень репозитория и добавь его копирование в `.github/workflows/pages.yml` (`cp -f CNAME public/`) и/или `scripts/public-pages.cjs`,
   - либо генерируй `public/CNAME` в `.github/workflows/pages.yml` на шаге сборки.
3. После проверки DNS GitHub выпустит сертификат — включи галочку **Enforce HTTPS**.

---

## 3. Обновление адресов, базового пути, SEO и PWA

При переезде с `/enduro-pulse-demo` в корень домена базовый путь меняется с `"/enduro-pulse-demo/"` на `"/"` (`BASE_PATH = ""`).

1. **`assets/deployment.js`** — обнови константы по умолчанию:
   ```js
   const DEFAULT_SITE = "https://example.ru";
   const DEFAULT_API = "https://api.example.ru";
   ```
   > **Важно про `resolveDeployment()`:** сейчас `assets/deployment.js` на любом стороннем HTTPS-домене без явного override считает, что API находится на том же `location.origin` (`selfHosted: true`). Если фронт на GitHub Pages (`https://example.ru`), а API — на отдельном поддомене Cloudflare Worker (`https://api.example.ru`), обязательно добавь в `<head>` файла `index.html`:
   > ```html
   > <meta name="enduro-site" content="https://example.ru">
   > <meta name="enduro-api" content="https://api.example.ru">
   > ```
   > Иначе запросы `/api/riders/*` пойдут на GitHub Pages и вернут `404`.
2. **`.github/workflows/pages.yml` + `scripts/public-pages.cjs` / `scripts/seo-pages.cjs`**:
   - В шаге сборки (`Сборка сайта и обновление лент`) передай `SITE_URL: https://example.ru` (или полагайся на обновлённый `DEFAULT_SITE` в `assets/deployment.js`).
   - `resolveSiteBase()` в `scripts/seo-pages.cjs` автоматически пересоберёт:
     - `<link rel="canonical">`, `og:url`, `og:image`, `twitter:image` и JSON-LD на всех статических карточках (`rentals/`, `events/`, `shops/`, `news/`, `info/`);
     - `sitemap.xml` и `robots.txt` (ссылка `Sitemap: https://example.ru/sitemap.xml`).
3. **`manifest.webmanifest`**:
   - Уже использует относительные `start_url: "./"` и `scope: "./"` — в корне домена подхватится без правки путей. Проверь иконки и `theme_color`, если меняется брендинг.
4. **`sw.js` (Service Worker)**:
   - Новый домен получает чистый origin и отдельный SW-кэш со scope `/`.
   - При последующих релизах динамический `CACHE_VERSION` в сборке `public-pages.cjs` (либо инкремент `CACHE_VERSION` в `sw.js`) автоматически сбросит старый кэш.

---

## 4. Настройка Cloudflare Worker (`enduro-pulse-admin`)

1. В **`cloudflare/admin.wrangler.toml`**:
   - В секции `[vars]` задай новый адрес сайта (его читает `resolveDeployment(env)` в `cloudflare/lib/http.mjs` и подставляет в CORS-заголовок `Access-Control-Allow-Origin` через `siteApiHeaders(siteOrigin)`):
     ```toml
     [vars]
     ADMIN_USERNAME = "Dedwyshka"
     SITE_URL = "https://example.ru"
     ```
   - Привяжи собственный поддомен для API (защищает от блокировок `*.workers.dev` и убирает кросс-доменные проблемы с cookie):
     ```toml
     routes = [
       { pattern = "api.example.ru", custom_domain = true }
     ]
     ```
   - Если используешь `ALLOWED_ORIGINS` или дополнительные секреты (`ADMIN_EMAIL`, `ADMIN_PASSWORD_PBKDF2`, `ADMIN_SESSION_SECRET`), убедись, что они выставлены в окружении Worker (`wrangler secret list`).
2. Пересобери бандл интерфейса владельца (чтобы обновился встроенный `EnduroDeployment.path = "/"` для `cloudflare/admin-entry.mjs`) и задеплой Worker:
   ```powershell
   D:\huy\node\node.exe scripts/css-manifest.cjs
   D:\huy\node\node.exe cloudflare/build-admin.mjs
   D:\huy\node\node.exe --test tests/*.cjs tests/*.mjs cloudflare/*.test.mjs
   D:\huy\node\node.exe D:\huy\node_modules\npm\bin\npx-cli.js wrangler deploy -c cloudflare/admin.wrangler.toml
   ```

---

## 5. Чек-лист проверки после переключения

- [ ] **HTTPS и редиректы:** `http://example.ru`, `http://www.example.ru` и `https://www.example.ru` отдают `301` на `https://example.ru/` с валидным TLS-сертификатом; старый URL `https://dedwyshka.github.io/enduro-pulse-demo/` также редиректит на новый домен.
- [ ] **CORS и API Worker:** `https://api.example.ru/api/riders/...` отвечает с `Access-Control-Allow-Origin: https://example.ru` и без ошибок в консоли браузера.
- [ ] **SW-кэш и PWA:** в DevTools → Application → Service Workers зарегистрирован `https://example.ru/sw.js`, `manifest.webmanifest` загружается без предупреждений, после повторного деплоя подтягивается свежий билд.
- [ ] **SEO и OG-превью:** проверь `https://example.ru/robots.txt`, `https://example.ru/sitemap.xml` и предпросмотр ссылок (`/rentals/r5/`, `/events/...`, `/shops/item/...`) в Telegram (через `@WebpageBot`) и VK — должны подтягиваться `og:title`, `og:description`, `og:image` с нового домена.
- [ ] **Авторизация владельца (`Dedwyshka`):** вход по почте/паролю работает, вкладка «Админка» и инлайн-редактор доступны, после «Выйти» админка полностью размонтируется.
- [ ] **Обычный аккаунт «с улицы»:** регистрация/вход обычного пользователя проходит через `api.example.ru`, админские контролы скрыты, выход работает чисто.
- [ ] **Заявка в модерацию:** отправка формы «Сообщить неточность / предложить» (от гостя и от авторизованного) появляется в `#/admin/reports` в человекочитаемом виде без сырых ID.
