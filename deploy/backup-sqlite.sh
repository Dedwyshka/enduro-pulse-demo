#!/usr/bin/env bash
# Онлайн-резервное копирование и восстановление SQLite БД ENDURO.PULSE (riders.sqlite, cover-history.sqlite).
# Использование:
#   ./deploy/backup-sqlite.sh                           # создать согласованный бэкап в $BACKUP_DIR
#   ./deploy/backup-sqlite.sh --restore /path/to/backup # восстановить из каталога бэкапа (или файла .sqlite)

set -euo pipefail
umask 077

DATA_DIR="${DATA_DIR:-./deploy/data}"
BACKUP_DIR="${BACKUP_DIR:-./deploy/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
NODE_BIN="${NODE_BIN:-node}"

check_integrity() {
  local db_file="$1"
  local result
  if command -v sqlite3 >/dev/null 2>&1; then
    result="$(sqlite3 "$db_file" "PRAGMA integrity_check;")"
  else
    result="$("$NODE_BIN" -e '
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(process.argv[1], { readOnly: true });
      try { console.log(db.prepare("PRAGMA integrity_check").get().integrity_check); }
      finally { db.close(); }
    ' "$db_file")"
  fi
  if [[ "$result" != "ok" ]]; then
    echo "[backup-sqlite] ОШИБКА: integrity_check для $db_file вернул: $result" >&2
    return 1
  fi
}

backup_to_temp() {
  local src="$1"
  local tmp="$2"
  rm -f "$tmp"

  if command -v "$NODE_BIN" >/dev/null 2>&1; then
    "$NODE_BIN" -e '
      const { DatabaseSync, backup } = require("node:sqlite");
      (async () => {
        const db = new DatabaseSync(process.argv[1]);
        try {
          db.exec("PRAGMA busy_timeout = 5000;");
          await backup(db, process.argv[2]);
        } finally {
          db.close();
        }
      })().catch((err) => { console.error(err); process.exit(1); });
    ' "$src" "$tmp"
  elif command -v sqlite3 >/dev/null 2>&1; then
    if [[ "$tmp" == *$'\n'* || "$tmp" == *$'\r'* ]]; then
      echo "[backup-sqlite] ОШИБКА: недопустимый путь назначения: $tmp" >&2
      return 1
    fi
    local escaped_tmp="${tmp//\\/\\\\}"
    escaped_tmp="${escaped_tmp//\"/\\\"}"
    sqlite3 "$src" ".timeout 5000" ".backup \"$escaped_tmp\""
  else
    echo "[backup-sqlite] ОШИБКА: не найден ни node, ни sqlite3" >&2
    return 1
  fi

  chmod 600 "$tmp" 2>/dev/null || true
  check_integrity "$tmp"
}

online_backup_one() {
  local src="$1"
  local dst="$2"
  local tmp="${dst}.tmp"
  backup_to_temp "$src" "$tmp"
  mv -f "$tmp" "$dst"
}

restore_one() {
  local src="$1"
  local dst="$2"
  if [[ ! -f "$src" ]]; then
    echo "[backup-sqlite] Пропуск: файл $src не найден"
    return 0
  fi
  check_integrity "$src"
  mkdir -p "$(dirname "$dst")"

  if [[ -f "$dst" ]]; then
    local pre_dir="${BACKUP_DIR}/pre-restore-$(date -u +%Y%m%dT%H%M%SZ)"
    mkdir -p "$pre_dir"
    online_backup_one "$dst" "${pre_dir}/$(basename "$dst")"
    echo "[backup-sqlite] Текущая база сохранена в ${pre_dir}/$(basename "$dst")"
  fi

  # Сначала собираем и проверяем новый файл во временном пути, не трогая текущие WAL/SHM.
  local tmp="${dst}.tmp"
  backup_to_temp "$src" "$tmp"

  # Только после успешной сборки и проверки целостности убираем старые WAL/SHM и атомарно заменяем БД.
  rm -f "${dst}-wal" "${dst}-shm"
  mv -f "$tmp" "$dst"
  check_integrity "$dst"
  echo "[backup-sqlite] Восстановлено: $src -> $dst (integrity_check=ok)"
}

if [[ "${1:-}" == "--restore" ]]; then
  TARGET="${2:-}"
  if [[ -z "$TARGET" ]]; then
    echo "Использование: $0 --restore <путь_к_каталогу_бэкапа_или_файлу.sqlite>" >&2
    exit 1
  fi
  echo "[backup-sqlite] ВНИМАНИЕ: перед восстановлением остановите сервер ENDURO.PULSE!"
  if [[ -d "$TARGET" ]]; then
    restore_one "${TARGET}/riders.sqlite" "${DATA_DIR}/riders.sqlite"
    restore_one "${TARGET}/cover-history.sqlite" "${DATA_DIR}/cover-history.sqlite"
  elif [[ -f "$TARGET" ]]; then
    base="$(basename "$TARGET")"
    if [[ "$base" != "riders.sqlite" && "$base" != "cover-history.sqlite" ]]; then
      echo "[backup-sqlite] ОШИБКА: ожидался riders.sqlite или cover-history.sqlite, получен: $base" >&2
      exit 1
    fi
    restore_one "$TARGET" "${DATA_DIR}/${base}"
  else
    echo "[backup-sqlite] ОШИБКА: путь не найден: $TARGET" >&2
    exit 1
  fi
  exit 0
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="${BACKUP_DIR}/${STAMP}"
if [[ -e "$DEST" ]]; then
  sleep 1
  STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
  DEST="${BACKUP_DIR}/${STAMP}"
fi
mkdir -p "$DEST"

backed_up=0
for name in riders.sqlite cover-history.sqlite; do
  src="${DATA_DIR}/${name}"
  if [[ -f "$src" ]]; then
    online_backup_one "$src" "${DEST}/${name}"
    echo "[backup-sqlite] OK: ${DEST}/${name}"
    backed_up=$((backed_up + 1))
  fi
done

if [[ "$backed_up" -eq 0 ]]; then
  rmdir "$DEST" 2>/dev/null || true
  echo "[backup-sqlite] ОШИБКА: в ${DATA_DIR} не найдено файлов riders.sqlite / cover-history.sqlite" >&2
  exit 1
fi

if [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] && [[ "$RETENTION_DAYS" -gt 0 ]]; then
  while IFS= read -r dir; do
    base="$(basename "$dir")"
    if [[ "$base" =~ ^20[0-9]{6}T[0-9]{6}Z$ ]]; then
      rm -rf "$dir"
    fi
  done < <(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -mtime +"$RETENTION_DAYS")
fi

echo "[backup-sqlite] Завершено успешно: ${DEST} (файлов: ${backed_up})"
