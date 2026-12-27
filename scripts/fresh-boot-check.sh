#!/usr/bin/env bash
# fresh-boot-check.sh — end-to-end fresh-tarball boot verification (isolated).
#
# Proves a published-shaped tarball boots the TUI outside this repo:
#   npm pack -> npm install -g into a temp prefix -> dsh-setup --defaults ->
#   local fake LLM provider -> dsh --dump-config -> PTY TUI turn -> /exit ->
#   session log read.
# Everything runs under a temp HOME / DSH_HOME / prefix; the live ~/.dsh and
# the live profile are never touched. No network: the tarball is local and the
# installed package declares no runtime dependencies.
#
# Session logs are multi-frame zstd; they are decoded through
# tests/golden/analyze.py's fallback chain (zstd CLI -> zstandard -> 3.14 API)
# because this host has no python `zstandard` module.
#
# Evidence: .claude/tasks/evidence/TG-DSH-PROD-GAPS-20261227/fresh-boot.json
# Exit 0 only when install, setup, dump-config, TUI boot, and session checks
# are all green. Idempotent / re-runnable (fresh temp dirs each run).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
EVIDENCE_DIR="$REPO_ROOT/.claude/tasks/evidence/TG-DSH-PROD-GAPS-20261227"
EVIDENCE="$EVIDENCE_DIR/fresh-boot.json"

TMP="$(mktemp -d /tmp/dsh-fresh-boot.XXXXXX)"
export HOME="$TMP/home"
export DSH_HOME="$TMP/dsh-home"
export DSH_TUI_HOME="$TMP/dsh-tui-home"
export FAKE_LLM_KEY="fake-key"
mkdir -p "$HOME" "$DSH_HOME" "$TMP/work"
PREFIX="$TMP/prefix"

FAKE_PID=""
TGZ=""
install_rc=1
setup_rc=1
dump_rc=1
boot_verified=false
answer_seen=false
exit_rc=""
session_events=0
session_fake_text=false
cordis_version=""
tarball=""
rc=1

write_evidence() {
  mkdir -p "$EVIDENCE_DIR"
  cat > "$EVIDENCE" <<JSON
{
  "rc": $rc,
  "install_rc": $install_rc,
  "setup_rc": $setup_rc,
  "dump_config_rc": $dump_rc,
  "boot_verified": $boot_verified,
  "answer_seen": $answer_seen,
  "exit_rc": ${exit_rc:-null},
  "session_events": $session_events,
  "session_fake_text": $session_fake_text,
  "cordis_version": "$cordis_version",
  "tarball": "$tarball",
  "host": "$(hostname)",
  "node": "$(node --version)",
  "timestamp": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
JSON
}

cleanup() {
  local status=$?
  if [ -n "$FAKE_PID" ]; then
    kill "$FAKE_PID" 2>/dev/null || true
    wait "$FAKE_PID" 2>/dev/null || true
  fi
  [ -n "$TGZ" ] && rm -f "$TGZ" || true
  write_evidence
  echo "== fresh-boot: evidence -> $EVIDENCE"
  return "$status"
}
trap cleanup EXIT

# --- 1. Pack the built tree --------------------------------------------------
echo "== fresh-boot: npm pack"
cd "$REPO_ROOT"
[ -d "$REPO_ROOT/dist/node_modules/@deepseek-ai/dsh" ] \
  || { echo "FAIL: dist/ not built (run scripts/build-package.sh first)"; exit 1; }
tarball="$(npm pack --silent | tail -n1)"
TGZ="$REPO_ROOT/$tarball"
[ -f "$TGZ" ] || { echo "FAIL: tarball not produced"; exit 1; }
echo "  tarball: $tarball ($(du -h "$TGZ" | awk '{print $1}'))"

# --- 2. Global install into the temp prefix ---------------------------------
echo "== fresh-boot: npm install -g (temp prefix)"
if npm install -g --prefix "$PREFIX" "$TGZ" > "$TMP/install.log" 2>&1; then
  install_rc=0
else
  echo "FAIL: npm install -g rc=$?"
  tail -20 "$TMP/install.log"
  exit 1
fi
[ -x "$PREFIX/bin/dsh" ] && [ -x "$PREFIX/bin/dsh-setup" ] \
  || { echo "FAIL: bin shims missing under $PREFIX/bin"; exit 1; }

# --- 3. First-run setup (isolated HOME/DSH_HOME) -----------------------------
echo "== fresh-boot: dsh-setup --defaults"
if (cd "$TMP/work" && "$PREFIX/bin/dsh-setup" --defaults > "$TMP/setup.log" 2>&1); then
  setup_rc=0
else
  echo "FAIL: dsh-setup rc=$?"
  tail -20 "$TMP/setup.log"
  exit 1
fi

# --- 4. Local fake LLM provider ---------------------------------------------
# Ephemeral free port via raw write: console.log under FORCE_COLOR wraps numbers
# in ANSI escapes, which would poison PORT and drop the server to its 8787
# default (often already taken on a shared host).
PORT="${FAKE_LLM_PORT:-$(node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close();})")}"
PORT="${PORT//[^0-9]/}"
[ -n "$PORT" ] || { echo "FAIL: no free port for fake-llm"; exit 1; }
echo "== fresh-boot: fake-llm on 127.0.0.1:$PORT"
LOG_DIR="$TMP/fake-logs" PORT="$PORT" \
  node "$REPO_ROOT/tools/dsh-fake-llm/server.mjs" > "$TMP/fake-llm.log" 2>&1 &
FAKE_PID=$!
for _ in $(seq 1 100); do
  curl -sf "http://127.0.0.1:$PORT/health" > /dev/null 2>&1 && break
  sleep 0.2
done
if ! curl -sf "http://127.0.0.1:$PORT/health" > /dev/null 2>&1; then
  echo "FAIL: fake-llm did not start"
  cat "$TMP/fake-llm.log"
  exit 1
fi

# Fake provider settings (temp DSH_HOME only; overwrites the setup defaults).
cat > "$DSH_HOME/settings.yaml" <<YAML
# fresh-boot-check: fake local provider (no secrets)
agent-default-model:
  provider: fake
  model: fake-sonnet
llm-pi-ai:
  providers:
    fake:
      displayName: Fake LLM (local)
      api: anthropic-messages
      apiKeyEnv: FAKE_LLM_KEY
      baseURL: http://127.0.0.1:$PORT
      models:
      - id: fake-sonnet
        name: Fake Sonnet (local)
        contextWindow: 262144
        maxTokens: 32768
dsh-tui:
  minimal: true
YAML

# --- 5. Config dump ----------------------------------------------------------
echo "== fresh-boot: dsh --dump-config"
if timeout 180 "$PREFIX/bin/dsh" --dump-config \
    > "$TMP/dump-config.txt" 2> "$TMP/dump-config.err"; then
  dump_rc=0
else
  echo "FAIL: dsh --dump-config rc=$?"
  tail -20 "$TMP/dump-config.err"
fi

# --- 6. PTY TUI boot (fake answer + /exit) ----------------------------------
echo "== fresh-boot: PTY TUI boot"
timeout 300 python3 "$REPO_ROOT/tools/fresh-boot-driver.py" \
  --dsh-bin "$PREFIX/bin/dsh" \
  --cwd "$TMP/work" \
  --log "$TMP/driver.log" \
  > "$TMP/driver.out" 2>&1 || true
grep -o 'RESULT:.*' "$TMP/driver.out" | tail -n1 | sed 's/^RESULT://' \
  > "$TMP/driver-result.json" 2> /dev/null || true
if [ -s "$TMP/driver-result.json" ]; then
  read -r boot_ready answer_seen exit_rc <<< "$(python3 - "$TMP/driver-result.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
exit_rc = d.get("exit_rc")
print(
    str(bool(d.get("boot_ready"))).lower(),
    str(bool(d.get("answer_seen"))).lower(),
    "null" if exit_rc is None else exit_rc,
)
PY
)"
  if [ "$boot_ready" = "true" ] && [ "$answer_seen" = "true" ] && [ "$exit_rc" = "0" ]; then
    boot_verified=true
  fi
else
  echo "FAIL: driver produced no RESULT line"
fi
echo "  boot_verified=$boot_verified answer_seen=$answer_seen exit_rc=${exit_rc:-null}"

# --- 7. Session log ----------------------------------------------------------
SESSION_FILE="$(ls -t "$DSH_HOME"/sessions/*/*/session.jsonl.zstd 2>/dev/null | head -n1 || true)"
if [ -n "$SESSION_FILE" ]; then
  python3 - "$SESSION_FILE" "$REPO_ROOT" > "$TMP/session-summary.json" <<'PY'
import json, sys
sys.path.insert(0, sys.argv[2] + "/tests/golden")
import analyze  # multi-frame zstd fallback chain, see module docstring
data = analyze._decompress_zstd_bytes(sys.argv[1])
text = data.decode("utf-8", errors="replace")
events = sum(1 for line in text.splitlines() if line.strip())
fake = "dsh-fake-llm" in text or "фиктивная" in text
print(json.dumps({"events": events, "fake_text": fake}))
PY
  read -r session_events session_fake_text <<< "$(python3 - "$TMP/session-summary.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
print(d["events"], str(bool(d["fake_text"])).lower())
PY
)"
  echo "  session: $SESSION_FILE (events=$session_events fake_text=$session_fake_text)"
else
  echo "FAIL: no session.jsonl.zstd under $DSH_HOME/sessions"
fi

# --- 8. Bundled cordis version ----------------------------------------------
CORDIS_PKG="$PREFIX/lib/node_modules/atomic-dsh/dist/node_modules/@deepseek-ai/cordis/package.json"
if [ -f "$CORDIS_PKG" ]; then
  cordis_version="$(node -e "console.log(require(process.argv[1]).version)" "$CORDIS_PKG")"
fi

# --- 9. Verdict --------------------------------------------------------------
rc=1
if [ "$install_rc" -eq 0 ] && [ "$setup_rc" -eq 0 ] && [ "$dump_rc" -eq 0 ] \
   && [ "$boot_verified" = "true" ] && [ "$session_events" -gt 0 ] \
   && [ "$session_fake_text" = "true" ] && [ "$cordis_version" = "4.0.1" ]; then
  rc=0
fi
echo "== fresh-boot summary: rc=$rc install=$install_rc setup=$setup_rc dump=$dump_rc" \
  "boot=$boot_verified events=$session_events cordis=$cordis_version"
exit "$rc"
