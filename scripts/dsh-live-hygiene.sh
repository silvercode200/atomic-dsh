#!/usr/bin/env bash
# dsh-live-hygiene.sh — гигиена live-данных dsh-профиля (TG-DSH-DEBTS-20261222 d8).
#
# 1. Удаляет stale patch-by-products (*.orig, *.rej) под $HOME/.dsh/profiles:
#    перечисляет путь + размер до удаления, исходники/маркеры не трогает.
# 2. Подрезает effect-ledger.jsonl (по умолчанию $HOME/.dsh-tui/
#    effect-ledger.jsonl, либо $DSH_TUI_DATA_DIR) до cap TR.11.1:
#    EFFECT_LEDGER_MAX_BYTES=1048576, EFFECT_LEDGER_MAX_LINES=2000. Оставляет
#    новейший валидный JSONL-хвост (битые строки выкидываются), пишет атомарно
#    temp+rename (0600), печатает размер до/после. Файл в пределах cap не
#    переписывается.
#
# Идемпотентно: повторный запуск ничего не удаляет и не меняет ledger.
# Запуск: bash scripts/dsh-live-hygiene.sh [--dry-run]
set -euo pipefail

HOME_DIR="${HOME:-}"
PROFILES_DIR="${HOME_DIR}/.dsh/profiles"
DATA_DIR="${DSH_TUI_DATA_DIR:-${HOME_DIR}/.dsh-tui}"
LEDGER="${DATA_DIR}/effect-ledger.jsonl"
MAX_BYTES="${DSH_EFFECT_LEDGER_MAX_BYTES:-1048576}"
MAX_LINES="${DSH_EFFECT_LEDGER_MAX_LINES:-2000}"
DRY_RUN=0
if [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=1
fi

echo "== stale patch by-products (*.orig, *.rej) under ${PROFILES_DIR}"
removed=0
if [ -d "${PROFILES_DIR}" ]; then
  while IFS= read -r -d '' f; do
    size="$(stat -c '%s' "$f" 2>/dev/null || echo '?')"
    if [ "${DRY_RUN}" -eq 1 ]; then
      echo "  would remove ${size}B ${f}"
    else
      echo "  remove ${size}B ${f}"
      rm -f -- "$f"
    fi
    removed=$((removed + 1))
  done < <(find "${PROFILES_DIR}" -type f \( -name '*.orig' -o -name '*.rej' \) -print0 2>/dev/null | sort -z)
else
  echo "  (нет ${PROFILES_DIR})"
fi
echo "  removed=${removed}"

echo "== effect ledger: ${LEDGER} (cap ${MAX_BYTES}B / ${MAX_LINES} lines)"
if [ -f "${LEDGER}" ]; then
  before_bytes="$(stat -c '%s' "${LEDGER}")"
  before_lines="$(grep -c '' "${LEDGER}" 2>/dev/null || true)"
  echo "  before: ${before_bytes}B lines=${before_lines:-0}"
  if [ "${DRY_RUN}" -eq 1 ]; then
    echo "  (dry-run — не меняется)"
  else
    node - "${LEDGER}" "${MAX_BYTES}" "${MAX_LINES}" <<'NODE'
const fs = require('node:fs');
const [file, maxBytesRaw, maxLinesRaw] = process.argv.slice(2);
const maxBytes = Number(maxBytesRaw);
const maxLines = Number(maxLinesRaw);
const text = fs.readFileSync(file, 'utf8');
const valid = [];
for (const line of text.split('\n')) {
  if (line.trim() === '') continue;
  try {
    JSON.parse(line);
    valid.push(line);
  } catch {
    // битая строка выкидывается при подрезке — результат остаётся валидным JSONL
  }
}
const kept = [];
let bytes = 0;
for (let i = valid.length - 1; i >= 0 && kept.length < maxLines; i -= 1) {
  const b = Buffer.byteLength(valid[i], 'utf8') + 1;
  if (kept.length > 0 && bytes + b > maxBytes) break;
  kept.push(valid[i]);
  bytes += b;
}
kept.reverse();
const next = kept.length === 0 ? '' : `${kept.join('\n')}\n`;
if (next !== text) {
  const tmp = `${file}.hygiene.tmp`;
  fs.writeFileSync(tmp, next, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
NODE
  fi
  after_bytes="$(stat -c '%s' "${LEDGER}")"
  after_lines="$(grep -c '' "${LEDGER}" 2>/dev/null || true)"
  echo "  after: ${after_bytes}B lines=${after_lines:-0}"
else
  echo "  (файла нет — пропущено)"
fi
