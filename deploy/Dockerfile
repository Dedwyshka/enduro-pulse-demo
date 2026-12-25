# syntax=docker/dockerfile:1
# Автономный РФ-сервер ENDURO.PULSE (Node.js 24+ со встроенным node:sqlite, без внешних npm-зависимостей)
FROM node:24-alpine

WORKDIR /app

# sqlite-клиент и curl нужны для online-бэкапов (.backup) и healthcheck
RUN apk add --no-cache sqlite curl bash

# Копируем только runtime-код сервера (без *.test.mjs и без 3.2MB Cloudflare admin-ui.generated.mjs)
COPY cloudflare/admin.mjs cloudflare/community.mjs cloudflare/editor.mjs cloudflare/telegram.mjs ./cloudflare/
COPY cloudflare/lib/ ./cloudflare/lib/
COPY assets/deployment.js ./assets/deployment.js
COPY deploy/rf-server.mjs deploy/rf-storage.mjs deploy/rf-static.mjs deploy/rf-http.mjs ./deploy/
COPY deploy/backup-sqlite.sh ./deploy/backup-sqlite.sh

RUN chmod +x ./deploy/backup-sqlite.sh \
  && mkdir -p /data /srv/public /backups \
  && chown -R node:node /app /data /srv/public /backups

USER node

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    TRUST_PROXY=0 \
    DATA_DIR=/data \
    PUBLIC_DIR=/srv/public

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/healthz || exit 1

CMD ["node", "deploy/rf-server.mjs"]
