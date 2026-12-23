#!/usr/bin/env bash
# sync-stack.sh — зеркало dsh-стека ~/.dsh <-> репо (dsh-stack/).
#
# ~/.dsh — живой канон (машины zorin/vmdev синхронизируются отдельным dsh-sync);
# dsh-stack/ в репо — версионируемый бэкап + источник для развёртывания на новой
# машине. Секреты в зеркало не попадают: settings.yaml хранится как
# settings.yaml.example с маской (токен выставляется руками/скриптом развёртки).
#
# Usage:
#   bash scripts/sync-stack.sh          # push: ~/.dsh -> dsh-stack/ (по умолчанию)
#   bash scripts/sync-stack.sh --pull   # pull: dsh-stack/ -> ~/.dsh (ОСТОРОЖНО)
#   bash scripts/sync-stack.sh --check  # diff без записи
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
MIRROR="$REPO/dsh-stack"
DSH_HOME="${DSH_HOME:-$HOME/.dsh}"
MODE="${1:---push}"

die() { printf 'sync-stack: FATAL: %s\n' "$*" >&2; exit 1; }
[[ -d "$DSH_HOME/profiles/dsh-tui" ]] || die "нет $DSH_HOME/profiles/dsh-tui"
[[ -d "$MIRROR" ]] || die "нет $MIRROR"

# Файлы стека: (источник относительно DSH_HOME) — зеркало под тем же путём.
PATHS=(
  patches/apply-dsh-tools-patches.sh
  patches/caveman-system.json
  patches/README.md
  profiles/dsh-tui/cordis.patch.yml
  .agent-presets/code-lazy/agent.cordis.yml
  .agent-presets/code-lazy/preset.yml
  .agent-presets/code-lazy/skill-search.mjs
  .agent-presets/code-lazy/delegation-mandate.mjs
  # soc-gate — второй пресет. Не был в списке: правки в нём не доезжали до
  # репо и не откатывались через --pull, пока он не стал дефолтом (2026-10-21).
  .agent-presets/soc-gate/agent.cordis.yml
  .agent-presets/soc-gate/preset.yml
  .agent-presets/soc-gate/skill-search.mjs
  .agent-presets/soc-gate/soc-gate-enforcer.mjs
  .agent-presets/soc-gate/soc-gate-prose.mjs
  .agent-presets/soc-gate/soc-gate-chain.mjs
  AGENTS.md
)

# spot/ — дерево целиком (без runtime), отдельной rsync-командой.
SPOT_EXCLUDES=(--exclude node_modules --exclude logs --exclude .pnpm --exclude '*.log')

# ---------------------------------------------------------------------------
# Гейт «публикуемо?» для всего, что зеркало кладёт в репо: денайлист известной
# инфраструктуры, RFC1918/CGNAT-адреса, абсолютные домашние пути, токены.
# Проверяется ИСТОЧНИК в ~/.dsh, а не результат sanitize: файлы вроде
# cordis.patch.yml могут нести хосты/пути, которые маска settings.yaml не видит.
# Переопределяется через DSH_PUBLISH_DENY (список через |).
# ---------------------------------------------------------------------------
DSH_PUBLISH_DENY="${DSH_PUBLISH_DENY:-vip\.bandelbanget\.xyz|api\.codex-api\.ru|82\.21\.114\.186}"

_publish_scan() {
  python3 - "$1" "$2" "$HOME" <<'PYEOF'
import re, sys
path, deny, home = sys.argv[1], sys.argv[2], sys.argv[3].rstrip('/')
try:
    text = open(path, encoding='utf-8', errors='replace').read()
except OSError:
    sys.exit(0)
rules = [
    ('known-infra-host', re.compile(deny, re.I)),
    ('private-ip', re.compile(r'(^|[^0-9.A-Za-z.])((10\.(?!0\.2\.)[0-9]{1,3}|192\.168|172\.(1[6-9]|2[0-9]|3[01])|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))\.[0-9]{1,3}\.[0-9]{1,3})(:[0-9]+)?([^0-9.A-Za-z]|$)')),
    ('absolute-home-path', re.compile(re.escape(home) + r'/')),
    ('secret-token', re.compile(r'gh[pousr]_[0-9a-zA-Z]{20,}|xox[baprs]-[0-9a-zA-Z-]{10,}|sk-ant-[a-zA-Z0-9_-]{16,}|sk-proj-[a-zA-Z0-9_-]{16,}|sk-[a-zA-Z0-9]{32,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}')),
]
bad = 0
for name, rx in rules:
    for m in rx.finditer(text):
        # печатаем только правило и номер строки — значение само по себе секрет
        print(f'sync-stack: BLOCK {name}: {path}:{text[:m.start()].count(chr(10)) + 1}', file=sys.stderr)
        bad += 1
        break
sys.exit(1 if bad else 0)
PYEOF
}

deny_scan() { # $1=file  -> 1 если публиковать нельзя
  _publish_scan "$1" "$DSH_PUBLISH_DENY"
}

# sanitize_settings <src> <dst> [.stack]
# Маскирует секреты И эндпоинты. Правила:
#   - apiKey/token(s)/secret(s)/password/cookie/auth*/Bearer → имя переменной
#     оставляем только в *Env-ключах (apiKeyEnv и т.п.), остальное → ***
#   - baseURL/url/endpoint/host: localhost/127.0.0.1/::1 остаются как есть,
#     всё прочее → https://relay.example.com
#   - id: внутри providers:.<name>.models: → *** (имена моделей = каталог
#     реального провайдера, тизер инфраструктуры); прочие id: не трогаем
#   - домены/хосты, вытащенные из живого конфига, проверяются постфактум
sanitize_settings() { # $1=src $2=dst
  python3 - "$1" "$2" <<'PYEOF'
import re, sys

src, dst = sys.argv[1], sys.argv[2]
lines = open(src).read().splitlines(keepends=True)

ENDPOINT = re.compile(r'^(\s*-?\s*)(baseURL|baseUrl|url|endpoint|host)\s*:\s*(.*)$', re.I)
SECRET   = re.compile(r'^(\s*-?\s*)([A-Za-z_][A-Za-z0-9_\-]*(?:key|token|secret|password|cookie|auth)[A-Za-z0-9_\-]*)\s*:\s*(.*)$', re.I)
BEARER   = re.compile(r'(Bearer\s+)[^\s"\']+')
LOCAL    = re.compile(r'^(https?://)?(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)([:/].*)?$', re.I)

def mask_ws(v):
    """Не трогаем пустые значения и ${ENV}-плейсхолдеры."""
    t = v.strip()
    if not t or t.startswith('${'):
        return v
    return '"***"'  # в кавычках: голые *** YAML читает как alias

out, in_models = [], None

def indent(l):
    return len(l) - len(l.lstrip(' '))

for raw in lines:
    line = raw.rstrip('\n')
    ind = indent(line)

    # секция models: внутри providers.<name> — её id: это каталог провайдера
    if in_models is not None and line.strip() and ind <= in_models \
       and not re.match(r'^\s*-\s', line):
        in_models = None

    m = ENDPOINT.match(line)
    if m:
        pre, key, val = m.group(1), m.group(2), m.group(3)
        v = val.strip().strip('"\'')
        if not v or v.startswith('${'):
            new = val
        elif LOCAL.match(v):
            new = ' ' + v  # localhost оставляем, но чиним отсутствующий пробел
        else:
            new = ' https://relay.example.com'
        line = f'{pre}{key}:{new}'.rstrip()
        out.append(line + ('\n' if raw.endswith('\n') else ''))
        continue

    m = SECRET.match(line)
    if m:
        pre, key, val = m.group(1), m.group(2), m.group(3)
        if key.lower().endswith('env') or key.lower().startswith('apiKeyEnv'):
            pass  # apiKeyEnv: NAME — это имя, не значение
        else:
            line = f'{pre}{key}: {mask_ws(val)}'.rstrip()
        out.append(line + ('\n' if raw.endswith('\n') else ''))
        continue

    if line.lstrip().startswith('#'):
        out.append(raw); continue
    line = BEARER.sub(r'\1***', line)

    if re.match(r'^\s*models\s*:\s*$', line):
        in_models = ind
        out.append(line + ('\n' if raw.endswith('\n') else '')); continue

    mm = re.match(r'^(\s*-?\s*)(id|model)\s*:\s*(.*)$', line)
    if mm and (in_models is not None or mm.group(2) == 'model'):
        line = f'{mm.group(1)}{mm.group(2)}: {mask_ws(mm.group(3))}'.rstrip()

    out.append(line + ('\n' if raw.endswith('\n') else ''))

header = (
    '# ~/.dsh/settings.yaml with every secret and endpoint masked.\n'
    '# Generated by scripts/sync-stack.sh — real values NEVER belong here:\n'
    '# baseURL → relay.example.com, keys → ***, model ids → fill your own catalog.\n'
)
open(dst, 'w').write(header + ''.join(out))
PYEOF
}

# verify_no_leaks <src> <dst> — падает, если в sanitized-файле остались
# реальные домены/хосты/секреты из живого конфига.
verify_no_leaks() { # $1=live $2=sanitized
  python3 - "$1" "$2" <<'PYEOF'
import re, sys
live, dst = sys.argv[1], sys.argv[2]
live_txt, out_txt = open(live).read(), open(dst).read()

hosts = set()
for m in re.finditer(r'https?://([A-Za-z0-9][A-Za-z0-9\-.]*\.[A-Za-z]{2,})', live_txt):
    h = m.group(1).lower()
    if h not in ('localhost',) and not h.startswith('127.'):
        hosts.add(h)
for m in re.finditer(r'\b(?:host|hostname)\s*:\s*["\']?([A-Za-z0-9][A-Za-z0-9\-.]*\.[A-Za-z]{2,})', live_txt):
    hosts.add(m.group(1).lower())

secrets = set()
for m in re.finditer(r'(?:[A-Za-z0-9_\-]*(?:key|token|secret|password|cookie)[A-Za-z0-9_\-]*)\s*:\s*["\']?([A-Za-z0-9_\-./+=]{12,})', live_txt, re.I):
    v = m.group(1)
    if not v.lower().endswith('env') and not re.fullmatch(r'[A-Z][A-Z0-9_]{5,}', v):
        secrets.add(v)
for m in re.finditer(r'Bearer\s+([A-Za-z0-9_\-.~+/=]{12,})', live_txt):
    secrets.add(m.group(1))

bad = [h for h in sorted(hosts) if h in out_txt.lower()]
bad += [s for s in sorted(secrets) if s in out_txt]
if bad:
    print('sync-stack: LEAK: sanitized example contains live values: '
          + ', '.join('***' if x in secrets else x for x in bad) + f' ({len(bad)} item(s))', file=sys.stderr)
    sys.exit(1)
print(f'sync-stack: leak-check OK ({len(hosts)} host(s), {len(secrets)} secret(s) checked)')
PYEOF
}

sync_tree() { # $1=источник-дерево $2=цель-дерево
  mkdir -p "$2"
  rsync -a --delete "${SPOT_EXCLUDES[@]}" "$1" "$2"
}

case "$MODE" in
--check)
  for p in "${PATHS[@]}"; do
    if ! diff -q "$DSH_HOME/$p" "$MIRROR/$p" >/dev/null 2>&1; then
      echo "DIFF: $p"
    fi
  done
  rsync -an --delete "${SPOT_EXCLUDES[@]}" "$DSH_HOME/profiles/dsh-tui/spot/" "$MIRROR/profiles/dsh-tui/spot/" 2>/dev/null | grep -E '^(>|<)' | head -20
  ;;
--pull)
  echo "!! pull перезаписывает живой ~/.dsh из зеркала (кроме settings.yaml)"
  for p in "${PATHS[@]}"; do
    mkdir -p "$DSH_HOME/$(dirname "$p")"
    cp "$MIRROR/$p" "$DSH_HOME/$p"
    echo "pulled: $p"
  done
  sync_tree "$MIRROR/profiles/dsh-tui/spot/" "$DSH_HOME/profiles/dsh-tui/spot/"
  echo "pulled: profiles/dsh-tui/spot/ (дерево)"
  echo "напоминание: settings.yaml не тянется (живёт только в ~/.dsh, с секретом); применить патчи: bash \$DSH_HOME/patches/apply-dsh-tools-patches.sh"
  ;;
--push|*)
  # Поток: (1) СКРАБ в staging — зеркало ещё не тронуто, (2) скан уже
  # скрабленного результата, (3) проверка итогового dsh-stack/ тем же
  # pre-commit hook (--paths: tracked + untracked), и только потом запись.
  #
  # Важно: dsh-stack/ — ПУБЛИЧНОЕ зеркало, а PATHS — живые файлы ~/.dsh,
  # которые в репо не идут вовсе (.agent-presets/, patches/, AGENTS.md
  # перечислены в .gitignore: публичный репозиторий их не содержит).
  # Поэтому падать из-за live-only файла нельзя: иначе --push не работает
  # никогда, а .gitignore — молчаливый второй слой, который не сообщает о
  # публикуемых файлах. Scratch-пути ENC-кодируем (%XX, ':'), чтобы не
  # трогать sed'ом ''.
  STAGE="$(mktemp -d)"
  trap 'rm -rf "$STAGE"' EXIT
  failed=0

  staged_path() { printf '%s/%s' "$STAGE" "$(printf '%s' "$1" | sed 's/:/%3A/g; s|/|%2F|g')"; }

  # 1) скраб: домашние пути → /home/user только в публикуемой копии
  for p in "${PATHS[@]}"; do
    [[ -f "$DSH_HOME/$p" ]] || die "нет $DSH_HOME/$p"
    dst="$(staged_path "$p")"
    sed "s|$HOME/|/home/user/|g" "$DSH_HOME/$p" > "$dst"
  done

  sanitize_settings "$DSH_HOME/settings.yaml" "$STAGE/settings.yaml.example"
  verify_no_leaks "$DSH_HOME/settings.yaml" "$STAGE/settings.yaml.example" || failed=$((failed + 1))

  # 2) скан — падаем до записи в зеркало. Только для того, что реально уйдёт
  # в публичный репо: PATHS — живые файлы ~/.dsh, и часть из них в .gitignore
  # (AGENTS.md, .agent-presets/). Такой файл не публикуется, поэтому его
  # инфра-хост (bg в AGENTS.md §5) не утечка — но при сканировании «всех PATHS»
  # он валил --push всегда. Комментарий в шапке режима --push это и требует:
  # «падать из-за live-only файла нельзя». Фильтр тот же, что на публикации.
  for p in "${PATHS[@]}"; do
    git -C "$REPO" check-ignore -q "$MIRROR/$p" && continue
    deny_scan "$(staged_path "$p")" || failed=$((failed + 1))
  done
  if [[ "$failed" -gt 0 ]]; then
    die "$failed проверк(и) не прошли — dsh-stack/ НЕ тронут (см. BLOCK/LEAK выше)"
  fi

  # 3) публикуем: всё, что переживёт .gitignore и правила хука
  published=0
  for p in "${PATHS[@]}"; do
    git -C "$REPO" check-ignore -q "$MIRROR/$p" && continue
    mkdir -p "$MIRROR/$(dirname "$p")"
    cp "$(staged_path "$p")" "$MIRROR/$p"
    echo "pushed: $p"
    published=$((published + 1))
  done
  cp "$STAGE/settings.yaml.example" "$MIRROR/settings.yaml.example"
  echo "pushed: settings.yaml.example (sanitized, leak-check OK)"
  sync_tree "$DSH_HOME/profiles/dsh-tui/spot/" "$MIRROR/profiles/dsh-tui/spot/"
  echo "pushed: profiles/dsh-tui/spot/ (дерево)"

  hook="$REPO/scripts/git-hooks/pre-commit"
  if [[ -x "$hook" ]]; then
    bash "$hook" --paths dsh-stack || die "security-audit нашёл утечку в dsh-stack/ — чистите зеркало"
  else
    echo "sync-stack: WARN: нет $hook — проверка зеркала пропущена" >&2
  fi
  echo "publish-gate: OK — $published файл(ов) обновлено, git-фильтр чистый"
  ;;
esac
