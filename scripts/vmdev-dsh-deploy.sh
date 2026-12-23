#!/usr/bin/env bash
# vmdev-dsh-deploy.sh — dual-deploy dsh-профиля на VMdev (канон: каждый деплой
# Zorin+VMdev). Источник = Zorin live-профиль (stack применяется на Zorin
# apply-dsh-overrides.sh; VMdev получает зеркальный пакет).
# Идемпотентен. Boot-smoke через util-linux script (pty; tmux на VMdev нет).
set -euo pipefail

SRC_PROFILE="$HOME/.dsh/profiles/dsh-tui"
SRC_PKG="$SRC_PROFILE/node_modules/@deepseek-harness-tui/dsh-tui"
DST="vmdev"
DST_PROFILE='.dsh/profiles/dsh-tui'
DST_PKG="$DST_PROFILE/node_modules/@deepseek-harness-tui/dsh-tui"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=10)
LOG_PREFIX="[vmdev-dsh-deploy]"

log() { echo "$LOG_PREFIX $*"; }

[ -f "$SRC_PKG/lib/types/components/forkVersion.js" ] || { log "FATAL: Zorin-профиль без forkVersion.js (apply не прогнан)"; exit 1; }
EXPECT_PATCH="$(grep -oP 'patch\s*=\s*\K[0-9]+' "$SRC_PKG/lib/types/components/forkVersion.js" | head -1)"

log "деплой dsh-tui пакета (stack $EXPECT_PATCH) → $DST"

for i in 1 2 3; do
  if timeout 300 rsync -a --delete --partial --info=stats1 -e "ssh ${SSH_OPTS[*]}" \
      "$SRC_PKG/" "$DST:$DST_PKG/" 2>&1 | tail -1; then
    break
  fi
  log "rsync попытка $i не удалась, ждём 15с"; sleep 15
  [ "$i" = 3 ] && { log "rsync 3× не удался"; exit 1; }
done

# + core-патчи (@deepseek-ai/*): в Zorin-профиле они патчатся в node_modules
# пакета (pnpm store живёт внутри профиля) — уже в rsync-наборе. Проверяем целостность:
timeout 60 ssh "${SSH_OPTS[@]}" "$DST" "grep -oP 'patch\s*=\s*\K[0-9]+' '$DST_PKG/lib/types/components/forkVersion.js' | head -1" 2>/dev/null \
  | { read -r got; [ "$got" = "$EXPECT_PATCH" ] && log "forkVersion на VMdev = $got OK" || { log "FATAL: forkVersion на VMdev = '${got:-отсутствует}' ≠ $EXPECT_PATCH"; exit 1; }; }

# boot-smoke: pty через script, TUI 18с, кадр-греп как в colab boot_smoke
log "boot-smoke (pty, 18с)..."
SMOKE="$(timeout 40 ssh "${SSH_OPTS[@]}" "$DST" "timeout 22 script -qec 'node $DST_PKG/bin/dsh-tui.js --profile dsh-tui' /dev/null 2>&1 | head -c 4000" 2>/dev/null || true)"
if printf '%s' "$SMOKE" | grep -qE '❯|for shortcuts|╭|▀|▄|█'; then
  log "boot-smoke: TUI живой (кадр содержит рамку/hint/лого-глифы)"
elif printf '%s' "$SMOKE" | grep -qiE 'auth|credential|api[ _-]?key|unauthorized|403|401'; then
  log "boot-smoke: auth-ошибка (bg-провайдер ключа нет на VMdev — не блокер для геометрии)"
else
  log "boot-smoke: кадр без признаков TUI; вывод (хвост):"
  printf '%s' "$SMOKE" | tail -c 600
  exit 1
fi

log "OK: VMdev профиль dsh-tui = stack $EXPECT_PATCH, boot-smoke прошёл"
