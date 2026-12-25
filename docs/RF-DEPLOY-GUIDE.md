# Переезд ENDURO.PULSE на свой домен и РФ-VPS (152-ФЗ)

Пошаговое руководство по переносу проекта с временной связки `https://dedwyshka.github.io/enduro-pulse-demo` + `*.workers.dev` на собственный домен и автономный сервер в Российской Федерации.

Зачем переезжать:
- Полное снятие зависимости от `workers.dev` (периодически недоступного из сетей РФ).
- Локализация первичной записи и хранения данных пользователей (аккаунты, сессии, `rider_prefs`, форум, отзывы) на сервере в РФ в соответствии с требованиями ст. 18 ч. 5 152-ФЗ.
- Единый origin (`https://enduropulse.ru`): нет проблем с third-party cookies в Safari/Firefox, работает корневой `/robots.txt`, проще CSP и Telegram OIDC.
- Автономные файлы SQLite (`riders.sqlite`, `cover-history.sqlite`) с онлайн-бэкапами без vendor lock-in.

---

## 1. Требования к РФ-VPS

Минимальная конфигурация для уверенной работы (1–10 тыс. уников/сутки):
- **Локация:** ЦОД на территории РФ (Москва / СПб / Новосибирск, например Selectel, Timeweb Cloud, Yandex Cloud, VK Cloud, FirstVDS, Beget).
- **Ресурсы:** 1–2 vCPU, 1–2 ГБ RAM, 20 ГБ NVMe/SSD.
- **ОС:** Ubuntu 24.04 LTS или Debian 12.
- **Вариант запуска:**
  - **Рекомендуемый:** Docker + Docker Compose v2 (`deploy/docker-compose.yml` + Caddy с авто-HTTPS).
  - **Альтернативный (без Docker):** Node.js 24+ (со встроенным `node:sqlite`) + Nginx (`deploy/nginx.conf`) + Certbot + systemd.

---

## 2. Настройка DNS и TLS

1. У регистратора домена (REG.RU, RU-CENTER, Timeweb и др.) создайте DNS-записи:
   - `A` для `@` (корневого домена, например `enduropulse.ru`) -> `<IPv4 вашего РФ-VPS>`
   - `A` для `www` -> `<IPv4 вашего РФ-VPS>` (для 301-редиректа на основной домен)
   - Опционально `AAAA` -> `<IPv6 вашего РФ-VPS>`
   - Опционально `A` для `admin` (`admin.enduropulse.ru`), если хотите выделить отдельную админку (`ADMIN_HOST=admin.enduropulse.ru`).
2. Проверьте распространение DNS:
   ```bash
   dig +short A enduropulse.ru
   ```
3. Откройте на фаерволе (UFW / панель провайдера) только порты `22` (SSH), `80/tcp` и `443/tcp` (`443/udp` для HTTP/3 в Caddy). Порт `3000` наружу **не открывать**.

---

## 3. Пересборка `assets/deployment.js` и статики под свой домен

Перед сборкой публичной статики и образа замените публичные адреса в `assets/deployment.js` на ваш домен (оба параметра — `site` и `api` — при едином домене совпадают):

```js
// assets/deployment.js (строка 16)
globalThis.EnduroDeployment = deployment("https://enduropulse.ru", "https://enduropulse.ru");
```

> Если выделяете отдельный поддомен для API/админки, укажите:
> `deployment("https://enduropulse.ru", "https://api.enduropulse.ru")`

После правки `assets/deployment.js` выполните сборку (с указанием `SITE_URL` для генерации статических SEO-страниц `/rentals/*`, `/events/*`, `/shops/*`, JSON-LD, `sitemap.xml` и `robots.txt` под ваш РФ-домен):

```bash
# 1. Обновить бандл админ-интерфейса (если используется)
node cloudflare/build-admin.mjs

# 2. Проверить CSS-манифест
node scripts/css-manifest.cjs

# 3. Собрать публичную статику и SEO-страницы под ваш домен
SITE_URL=https://enduropulse.ru node scripts/local-build.cjs
# либо напрямую в ./public (с автоподготовкой и копированием PWA-файлов manifest.webmanifest / sw.js):
SITE_URL=https://enduropulse.ru node scripts/public-pages.cjs
```

Проверьте, что в `output/public/robots.txt`, `output/public/sitemap.xml` и статических карточках (`rentals/*/index.html`, `events/*/index.html`, `shops/*/index.html`) прописан новый домен `https://enduropulse.ru/`.

---

## 4. Подготовка секретов (`deploy/.env`)

Скопируйте шаблон и ограничьте права доступа:

```bash
cp deploy/.env.example deploy/.env
chmod 600 deploy/.env
```

Сгенерируйте случайные секреты и PBKDF2-хэш пароля владельца:

```bash
# ADMIN_SESSION_SECRET (64 hex-символа)
openssl rand -hex 32

# RIDER_PEPPER (64 hex-символа; НЕ МЕНЯТЬ после запуска, иначе сбросятся пароли пользователей!)
openssl rand -hex 32

# ADMIN_PASSWORD_PBKDF2 (подставьте свой надёжный пароль вместо CHANGE_ME)
node -e '
const c = require("node:crypto");
const pass = process.argv[1];
const salt = c.randomBytes(16).toString("hex");
const hash = c.pbkdf2Sync(pass, salt, 100000, 32, "sha256").toString("hex");
console.log(`pbkdf2-sha256:${salt}:${hash}`);
' 'CHANGE_ME_STRONG_PASSWORD'
```

Заполните `deploy/.env`:
- `SITE_DOMAIN=enduropulse.ru`
- `SITE_URL=https://enduropulse.ru`
- `ACME_EMAIL=admin@enduropulse.ru`
- `TRUST_PROXY=1`
- `ADMIN_USERNAME=Dedwyshka`, `ADMIN_EMAIL`, `ADMIN_PASSWORD_PBKDF2`, `ADMIN_SESSION_SECRET`, `RIDER_PEPPER`
- По желанию `ADMIN_TOTP_BASE32` (32 символа Base32 для 2FA входа владельца)

Перед запуском прогоните автоматическую preflight-проверку конфигурации, секретов, SEO/PWA-артефактов и конфигов Caddy/Nginx:

```bash
# Проверка реального deploy/.env и собранной статики
node deploy/preflight.mjs

# Сухой прогон по шаблону .env.example (без реальных секретов)
node deploy/preflight.mjs --example
```

---

## 5. Запуск на РФ-VPS

### Вариант A: Docker Compose + Caddy (авто-HTTPS)

```bash
cd deploy
docker compose up -d --build
```

SQLite БД и бэкапы хранятся в именованных Docker-volumes `ep_data` и `ep_backups` (автоматически с правами `node:node` без `EACCES` на первом запуске). Caddy автоматически выпустит и будет продлевать TLS-сертификат Let's Encrypt на `ACME_EMAIL`, раздаст статику из `../output/public` (включая SEO-страницы `/rentals/*`, `/events/*`, `/shops/*`, PWA `manifest.webmanifest`, `sw.js` и `/robots.txt`) и проксирует `/api/*`, `/login`, `/logout`, `/reports`, `/admin-handoff`, `/connect-site`, `/healthz` на контейнер `app:3000`.

Проверка логов и состояния:
```bash
docker compose ps
docker compose logs -f app caddy
curl -fsS https://enduropulse.ru/healthz
curl -fsS https://enduropulse.ru/robots.txt
```

### Вариант B: Bare-metal Node.js 24+ + Nginx + Certbot

1. Установите Node.js 24+, Nginx, Certbot и `sqlite3`.
2. Скопируйте собранную статику в `/var/www/enduro-pulse/public`, а код проекта в `/opt/enduro-pulse`.
3. Настройте systemd-сервис `/etc/systemd/system/enduro-pulse.service`:
   ```ini
   [Unit]
   Description=ENDURO.PULSE RF Server
   After=network-online.target

   [Service]
   Type=simple
   User=www-data
   Group=www-data
   WorkingDirectory=/opt/enduro-pulse
   EnvironmentFile=/opt/enduro-pulse/deploy/.env
   Environment=HOST=127.0.0.1
   Environment=PORT=3000
   Environment=TRUST_PROXY=1
   Environment=DATA_DIR=/var/lib/enduro-pulse
   Environment=PUBLIC_DIR=/var/www/enduro-pulse/public
   ExecStart=/usr/bin/node /opt/enduro-pulse/deploy/rf-server.mjs
   Restart=on-failure
   RestartSec=3

   [Install]
   WantedBy=multi-user.target
   ```
   ```bash
   sudo mkdir -p /var/lib/enduro-pulse /var/backups/enduro-pulse
   sudo chown -R www-data:www-data /var/lib/enduro-pulse /var/backups/enduro-pulse
   sudo systemctl daemon-reload
   sudo systemctl enable --now enduro-pulse
   ```
4. Скопируйте `deploy/nginx.conf` в `/etc/nginx/sites-available/enduro-pulse.conf`, подставьте ваш домен, выпустите сертификат через `certbot --nginx -d enduropulse.ru -d www.enduropulse.ru` и перезагрузите Nginx:
   ```bash
   sudo ln -s /etc/nginx/sites-available/enduro-pulse.conf /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```

---

## 6. Включение Telegram OIDC (BotFather)

После того как ваш домен заработал по HTTPS:

1. Откройте `@BotFather` в Telegram -> `/newbot` (или выберите существующего бота) -> настройте Web Login / OIDC.
2. В настройках домена / Redirect URI укажите **точный** корневой URL со слешем на конце:
   ```
   https://enduropulse.ru/
   ```
   > Этот URL должен посимвольно совпадать с `globalThis.EnduroDeployment.site + "/"` из `assets/deployment.js`.
3. Получите `Client ID` и `Client Secret` и добавьте их в `deploy/.env`:
   ```env
   TELEGRAM_CLIENT_ID=123456789
   TELEGRAM_CLIENT_SECRET=ваш_секрет_из_BotFather
   ```
4. Перезапустите приложение:
   ```bash
   docker compose up -d app
   # или: sudo systemctl restart enduro-pulse
   ```
5. Проверьте, что `/api/riders/load` возвращает `"telegramEnabled": true`, и протестируйте вход/привязку в реальном браузере.
6. Чтобы отключить вход через Telegram без потери привязок в БД, просто закомментируйте `TELEGRAM_CLIENT_ID` / `TELEGRAM_CLIENT_SECRET` и перезапустите сервер.

---

## 7. Автоматические бэкапы SQLite и восстановление

**Нельзя** копировать работающие SQLite-файлы (особенно в режиме WAL) обычным `cp` — так можно получить повреждённый снимок. Используйте `deploy/backup-sqlite.sh` (Linux) или `deploy/backup-sqlite.ps1` (Windows), которые выполняют согласованный online backup (`.backup` / `node:sqlite` `backup()`) и сразу проверяют `PRAGMA integrity_check`.

### Настройка cron на РФ-VPS (ежедневно в 03:30 МСК)

```bash
crontab -e
```
Добавьте строку (для Docker-варианта):
```cron
30 3 * * * DATA_DIR=/opt/enduro-pulse/deploy/data BACKUP_DIR=/opt/enduro-pulse/deploy/backups RETENTION_DAYS=14 /opt/enduro-pulse/deploy/backup-sqlite.sh >> /var/log/enduro-pulse-backup.log 2>&1
```

Рекомендуется дополнительно синхронизировать `/opt/enduro-pulse/deploy/backups` в шифрованное объектное хранилище в РФ (например Yandex Object Storage / Selectel S3 через `rclone` с клиентским шифрованием) для защиты от отказа диска VPS.

### Процедура восстановления

1. Остановите сервер приложений:
   ```bash
   docker compose stop app
   # или: sudo systemctl stop enduro-pulse
   ```
2. Выполните восстановление из нужного снимка (скрипт автоматически сохранит копию текущей БД в `pre-restore-*` и проверит `PRAGMA integrity_check` до и после):
   ```bash
   DATA_DIR=/opt/enduro-pulse/deploy/data BACKUP_DIR=/opt/enduro-pulse/deploy/backups \
     /opt/enduro-pulse/deploy/backup-sqlite.sh --restore /opt/enduro-pulse/deploy/backups/20261224T033000Z
   ```
3. Запустите сервер и проверьте `/healthz`, вход и данные сообщества:
   ```bash
   docker compose start app
   curl -fsS https://enduropulse.ru/healthz
   ```

---

## 8. Чеклист соответствия 152-ФЗ и финальной проверки

- [ ] VPS и резервное хранилище физически расположены в ЦОД на территории РФ.
- [ ] `assets/deployment.js` пересобран на собственный домен; в `Network` браузера нет обращений к `workers.dev` или `github.io`.
- [ ] `https://<домен>/healthz` возвращает `200 OK` и `{"ok":true,"db":{"riders":"ok","coverHistory":"ok"}}`.
- [ ] `https://<домен>/robots.txt` отвечает `200 OK` в корне домена и указывает правильный `Sitemap`.
- [ ] Проверены заголовки ответа главной страницы (`Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`).
- [ ] Проверена регистрация, вход, сохранение настроек профиля (`/api/riders/prefsSave` и `/api/riders/prefsGet`) и публикация на форуме.
- [ ] Настроен cron-бэкап SQLite и один раз отрепетировано восстановление на тестовой копии.
- [ ] В правовых документах сайта (`info/privacy/`, `info/terms/`, `info/contacts/`) указаны актуальные контакты оператора и порядок обращений по ПДн.
