#!/usr/bin/env bash
# check_dsh_parity.sh — CC ↔ DSH atomic parity gate (Zorin + VMdev).
#
# Verifies the deployed parity stack end-to-end:
#   - JSON validity: lazy-config.json + tui-hooks.json (both hosts)
#   - dump-config: hooks-cc bridge + key MCP servers (both hosts)
#   - live lazyCordis source-of-truth keeps hooks-cc on /settings regenerate
#   - repo source-of-truth: dsh-setup.js + HB.08 patch carry hooks-cc/MCP list
#   - tui-hooks.json and cc_bridge*.py sha equality Zorin ↔ VMdev
#   - AGENTS.md canon greps (publish_static / localhost ban / TaskGate) + size
#   - core patch 12 marker applied on both hosts
#
# Exit 0 only when every required check passes. WARN does not fail the gate.
# Override hosts for local dry-runs: DSH_REMOTE=local check_dsh_parity.sh
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REMOTE="${DSH_REMOTE:-vmdev}"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=10)
PASS=0
FAIL=0
WARN=0

ok()   { PASS=$((PASS + 1)); echo "[OK]   $*"; }
fail() { FAIL=$((FAIL + 1)); echo "[FAIL] $*"; }
warn() { WARN=$((WARN + 1)); echo "[WARN] $*"; }

need_grep() { # label file pattern
  if grep -q -- "$3" "$2" 2>/dev/null; then ok "$1"; else fail "$1 ($2 missing '$3')"; fi
}

TMP="$(mktemp -d)"
trap 'rm -f "$TMP"/* 2>/dev/null || true; rmdir "$TMP" 2>/dev/null || true' EXIT

Z_DSH="$HOME/.dsh"
Z_PROFILE="$Z_DSH/profiles/dsh-tui"
Z_HOOKS="$HOME/.claude/hooks/dsh"
Z_AGENTS="$Z_DSH/AGENTS.md"
Z_LAZY_MOD="$Z_PROFILE/node_modules/@deepseek-harness-tui/dsh-tui/lib/types/components/lazyCordis.mjs"
Z_PATCH12="$Z_PROFILE/node_modules/@deepseek-ai/dsh-hook-protocol/lib/index.js"
REQUIRED_MCP=(taskgate octa soc updater tavily deep-research termseer desktop-snapshot)

# --- 1. Local JSON validity -------------------------------------------------
check_local_json() { # label path
  if python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$2" 2>/dev/null; then
    ok "json $1"
  else
    fail "json $1 ($2 invalid or missing)"
  fi
}
check_local_json "zorin lazy-config.json" "$Z_PROFILE/lazy-config.json"
check_local_json "zorin tui-hooks.json" "$Z_HOOKS/tui-hooks.json"

# --- 2. Local dump-config ---------------------------------------------------
DSH_BIN="${DSH_BIN:-$HOME/.local/bin/dsh}"
if [ ! -x "$DSH_BIN" ]; then
  DSH_BIN="$(command -v dsh 2>/dev/null || true)"
fi
LOCAL_DUMP="$TMP/zorin-dump.yml"
if [ -n "$DSH_BIN" ] && [ -x "$DSH_BIN" ]; then
  if DSH_HOME="$Z_DSH" timeout 90 "$DSH_BIN" --profile dsh-tui --dump-config \
      >"$LOCAL_DUMP" 2>"$TMP/zorin-dump.err"; then
    ok "zorin dump-config rc=0 ($DSH_BIN)"
  else
    fail "zorin dump-config rc=$? ($DSH_BIN); stderr: $(tail -c 300 "$TMP/zorin-dump.err" | tr '\n' ' ')"
  fi
else
  fail "zorin dsh wrapper not found (expected \$HOME/.local/bin/dsh or DSH_BIN)"
fi

if [ -s "$LOCAL_DUMP" ]; then
  need_grep "zorin dump hooks-cc id" "$LOCAL_DUMP" 'id: hooks-cc'
  need_grep "zorin dump hooks-cc plugin" "$LOCAL_DUMP" '@deepseek-ai/dsh-hooks-claude-code'
  need_grep "zorin dump hooks-cc configPath" "$LOCAL_DUMP" 'configPath: .*tui-hooks\.json'
  for m in "${REQUIRED_MCP[@]}"; do
    need_grep "zorin dump serverName $m" "$LOCAL_DUMP" "serverName: $m"
  done
  if grep -q 'serverName: dcm' "$LOCAL_DUMP"; then
    ok "zorin dump optional serverName dcm present"
  else
    warn "zorin dump optional serverName dcm absent"
  fi
fi

# --- 3. Local source + files -----------------------------------------------
need_grep "live lazyCordis emitHooksEntry" "$Z_LAZY_MOD" 'emitHooksEntry'
need_grep "live lazyCordis hooks-cc" "$Z_LAZY_MOD" 'id: hooks-cc'
need_grep "live lazyCordis defaultHooksConfig" "$Z_LAZY_MOD" 'defaultHooksConfig'
need_grep "repo HB.08 patch emitHooksEntry" "$ROOT/dsh-overrides/patches/HB.08-lazy-hub.patch" 'emitHooksEntry'
need_grep "repo HB.08 patch hooks-cc" "$ROOT/dsh-overrides/patches/HB.08-lazy-hub.patch" 'id: hooks-cc'
need_grep "repo dsh-setup hooks-cc" "$ROOT/bin/dsh-setup.js" 'hooks-cc'
need_grep "repo dsh-setup hooksCcConfig" "$ROOT/bin/dsh-setup.js" 'hooksCcConfig'
need_grep "repo dsh-setup lazy updater" "$ROOT/bin/dsh-setup.js" "'updater'"
need_grep "repo dsh-setup lazy soc" "$ROOT/bin/dsh-setup.js" "'soc'"
need_grep "core patch 12 marker zorin" "$Z_PATCH12" 'dsh-overrides core 12'

LOCAL_BRIDGE_COUNT="$(ls "$Z_HOOKS"/cc_bridge*.py 2>/dev/null | wc -l | tr -d ' ')"
if [ "$LOCAL_BRIDGE_COUNT" -ge 5 ]; then
  ok "zorin cc_bridge modules ($LOCAL_BRIDGE_COUNT)"
else
  fail "zorin cc_bridge modules (found $LOCAL_BRIDGE_COUNT, need >=5)"
fi
LOCAL_BRIDGE_SHA="$(sha1sum "$Z_HOOKS"/cc_bridge*.py 2>/dev/null | awk '{print $1}' | sort | sha1sum | awk '{print $1}')"
LOCAL_TUI_SHA="$(sha1sum "$Z_HOOKS/tui-hooks.json" 2>/dev/null | awk '{print $1}')"

check_agents_file() { # label path
  local label="$1" path="$2" size
  if [ ! -f "$path" ]; then
    fail "$label missing ($path)"
    return
  fi
  size="$(wc -c <"$path" | tr -d ' ')"
  if [ "$size" -le 65536 ]; then ok "$label size $size <= 65536"; else fail "$label size $size > 65536"; fi
  local tok
  for tok in publish_static 127.0.0.1 TaskGate; do
    if grep -q -- "$tok" "$path"; then ok "$label grep $tok"; else fail "$label grep $tok missing"; fi
  done
}
check_agents_file "zorin AGENTS.md" "$Z_AGENTS"

# --- 4. Remote (VMdev) checks via single bash -s ----------------------------
VM_INFO=""
if VM_INFO="$(ssh "${SSH_OPTS[@]}" "$REMOTE" bash -s 2>"$TMP/vm.err" <<'REMOTE'
set -uo pipefail
echo "sha_tui=$(sha1sum "$HOME/.claude/hooks/dsh/tui-hooks.json" 2>/dev/null | awk '{print $1}')"
echo "sha_bridge=$(sha1sum "$HOME/.claude/hooks/dsh"/cc_bridge*.py 2>/dev/null | awk '{print $1}' | sort | sha1sum | awk '{print $1}')"
echo "bridge_count=$(ls "$HOME/.claude/hooks/dsh"/cc_bridge*.py 2>/dev/null | wc -l | tr -d ' ')"
echo "agents_size=$(wc -c < "$HOME/.dsh/AGENTS.md" 2>/dev/null | tr -d ' ')"
for tok in publish_static 127.0.0.1 TaskGate; do
  echo "agents_${tok}=$(grep -c -- "$tok" "$HOME/.dsh/AGENTS.md" 2>/dev/null || true)"
done
echo "lazycordis_hooks=$(grep -c 'emitHooksEntry' "$HOME/.dsh/profiles/dsh-tui/node_modules/@deepseek-harness-tui/dsh-tui/lib/types/components/lazyCordis.mjs" 2>/dev/null || true)"
echo "lazycordis_id=$(grep -c 'id: hooks-cc' "$HOME/.dsh/profiles/dsh-tui/node_modules/@deepseek-harness-tui/dsh-tui/lib/types/components/lazyCordis.mjs" 2>/dev/null || true)"
echo "patch12=$(grep -c 'dsh-overrides core 12' "$HOME/.dsh/profiles/dsh-tui/node_modules/@deepseek-ai/dsh-hook-protocol/lib/index.js" 2>/dev/null || true)"
for pair in "lazy-config:$HOME/.dsh/profiles/dsh-tui/lazy-config.json" "tui-hooks:$HOME/.claude/hooks/dsh/tui-hooks.json"; do
  key="${pair%%:*}"; file="${pair#*:}"
  if python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$file" 2>/dev/null; then
    echo "json_${key}=ok"
  else
    echo "json_${key}=fail"
  fi
done
REMOTE
)"; then
  ok "vmdev ssh info collected"
else
  fail "vmdev ssh info failed: $(tail -c 300 "$TMP/vm.err" | tr '\n' ' ')"
fi

vm_get() { printf '%s\n' "$VM_INFO" | sed -n "s/^$1=//p" | head -1; }
VM_SHA_TUI="$(vm_get sha_tui)"
VM_SHA_BRIDGE="$(vm_get sha_bridge)"
VM_BRIDGE_COUNT="$(vm_get bridge_count)"
VM_AGENTS_SIZE="$(vm_get agents_size)"
VM_LAZY_HOOKS="$(vm_get lazycordis_hooks)"
VM_LAZY_ID="$(vm_get lazycordis_id)"
VM_PATCH12="$(vm_get patch12)"
VM_JSON_LAZY="$(vm_get json_lazy-config)"
VM_JSON_HOOKS="$(vm_get json_tui-hooks)"

if [ "$VM_JSON_LAZY" = "ok" ]; then ok "json vmdev lazy-config.json"; else fail "json vmdev lazy-config.json"; fi
if [ "$VM_JSON_HOOKS" = "ok" ]; then ok "json vmdev tui-hooks.json"; else fail "json vmdev tui-hooks.json"; fi
if [ -n "$VM_SHA_TUI" ] && [ "$VM_SHA_TUI" = "$LOCAL_TUI_SHA" ]; then
  ok "tui-hooks.json sha1 equal Zorin=VMdev ($LOCAL_TUI_SHA)"
else
  fail "tui-hooks.json sha1 mismatch Zorin=$LOCAL_TUI_SHA VMdev=${VM_SHA_TUI:-missing}"
fi
if [ -n "$VM_SHA_BRIDGE" ] && [ "$VM_SHA_BRIDGE" = "$LOCAL_BRIDGE_SHA" ]; then
  ok "cc_bridge*.py set sha1 equal Zorin=VMdev"
else
  fail "cc_bridge*.py set sha1 mismatch Zorin=$LOCAL_BRIDGE_SHA VMdev=${VM_SHA_BRIDGE:-missing}"
fi
if [ "${VM_BRIDGE_COUNT:-0}" -ge 5 ]; then
  ok "vmdev cc_bridge modules ($VM_BRIDGE_COUNT)"
else
  fail "vmdev cc_bridge modules (found ${VM_BRIDGE_COUNT:-0}, need >=5)"
fi
if [ -n "$VM_AGENTS_SIZE" ] && [ "$VM_AGENTS_SIZE" -le 65536 ]; then
  ok "vmdev AGENTS.md size $VM_AGENTS_SIZE <= 65536"
else
  fail "vmdev AGENTS.md size ${VM_AGENTS_SIZE:-missing} > 65536 or missing"
fi
for tok in publish_static 127.0.0.1 TaskGate; do
  n="$(vm_get "agents_${tok}")"
  if [ "${n:-0}" -ge 1 ]; then ok "vmdev AGENTS.md grep $tok"; else fail "vmdev AGENTS.md grep $tok missing"; fi
done
if [ "${VM_LAZY_HOOKS:-0}" -ge 1 ] && [ "${VM_LAZY_ID:-0}" -ge 1 ]; then
  ok "vmdev live lazyCordis emitHooksEntry + hooks-cc"
else
  fail "vmdev live lazyCordis hooks-cc markers missing (emit=$VM_LAZY_HOOKS id=$VM_LAZY_ID)"
fi
if [ "${VM_PATCH12:-0}" -ge 1 ]; then ok "core patch 12 marker vmdev"; else fail "core patch 12 marker vmdev missing"; fi

# --- 5. VMdev dump-config ---------------------------------------------------
VM_DUMP="$TMP/vmdev-dump.yml"
if ssh "${SSH_OPTS[@]}" "$REMOTE" bash -s >"$VM_DUMP" 2>"$TMP/vmdev-dump.err" <<'REMOTE'
set -uo pipefail
timeout 60 env DSH_HOME="$HOME/.dsh" TZ_VIEW_DISABLE=1 node --expose-internals \
  "$HOME/.npm-global/bin/dsh" --profile dsh-tui --dump-config
REMOTE
then
  ok "vmdev dump-config rc=0"
else
  fail "vmdev dump-config rc=$?; stderr: $(tail -c 300 "$TMP/vmdev-dump.err" | tr '\n' ' ')"
fi

if [ -s "$VM_DUMP" ]; then
  need_grep "vmdev dump hooks-cc id" "$VM_DUMP" 'id: hooks-cc'
  need_grep "vmdev dump hooks-cc plugin" "$VM_DUMP" '@deepseek-ai/dsh-hooks-claude-code'
  need_grep "vmdev dump hooks-cc configPath" "$VM_DUMP" 'configPath: .*tui-hooks\.json'
  for m in "${REQUIRED_MCP[@]}"; do
    need_grep "vmdev dump serverName $m" "$VM_DUMP" "serverName: $m"
  done
  if grep -q 'serverName: dcm' "$VM_DUMP"; then
    ok "vmdev dump optional serverName dcm present"
  else
    warn "vmdev dump optional serverName dcm absent"
  fi
fi

echo
echo "SUMMARY: pass=$PASS fail=$FAIL warn=$WARN"
[ "$FAIL" -eq 0 ]
