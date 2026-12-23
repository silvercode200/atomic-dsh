# Octa в DSH: нуджи, правила, проверка MCP, телеметрия

Дата: 2026-12-22. Хост проверки: sora-node; вторая машина: vmdev.
Источник задачи: `docs/OCTA_ADOPTION_TASK.md`.

## Что изменено

### sora-node

| Путь | Изменение |
|---|---|
| `/home/oleg/.claude/hooks/dsh/octa_dsh_nudge_core.py` | new: state/log (`<cwd>/.claude/octa-nudge-dsh/`), окна 90/30 мин, JSONL-лог решений |
| `/home/oleg/.claude/hooks/dsh/octa_dsh_nudge.py` | new: `SessionStart` inject, `UserPromptSubmit` append, `PostToolUse` prepend для `read/grep/glob`, mark по `mcp__octa__*`; fail-open rc 0; kill switch `OCTA_DSH_NUDGE_OFF` |
| `/home/oleg/.claude/hooks/dsh/test_octa_dsh_nudge.py` | new: 14 unittest-тестов (stdlib, без сети) |
| `/home/oleg/.claude/hooks/dsh/tui-hooks.json` | edited: записи octa-hook; backup `tui-hooks.json.bak-20261222-202124` |
| `/home/oleg/.dsh/AGENTS.md` | edited: §12 «Code search (octa)» переписан; backup `AGENTS.md.bak-20261222-202124-pre-octa` |
| `/home/oleg/.dsh/profiles/dsh-tui/cordis.patch.yml`, `package.json`, `node_modules/@deepseek-ai/{dsh-hooks-claude-code,dsh-hook-protocol}` | восстановлена регистрация `hooks-cc`; плагин 0.1.1-rc.2 поставлен вручную через `npm pack` (без `pnpm install`, чтобы не перетереть патч-стек `@deepseek-harness-tui/dsh-tui`) |
| `/home/oleg/.dsh/profiles/headless/cordis.patch.yml`, `package.json`, `node_modules/@deepseek-ai/{dsh-hooks-claude-code,dsh-hook-protocol}` | то же для headless |
| `/home/oleg/.dsh/profiles/recheck-stand/` | new: стенд-профиль (`package.json`, `cordis.patch.yml`, `dsh-hooks.stand.json`) |

Хуки в `tui-hooks.json`:
- `SessionStart`: `python3 /home/oleg/.claude/hooks/dsh/octa_dsh_nudge.py`
- `UserPromptSubmit`: то же
- `PostToolUse`, matcher `grep|glob|read|mcp__octa__.*`: то же

Тексты:
- SessionStart: «код: концептуальный поиск — `mcp__octa__discover_code_context` (k=5–10), точная строка — grep/read; память прошлых решений — `mcp__octa__memory_search`».
- UserPromptSubmit: «код: концептуальный поиск — `mcp__octa__discover_code_context` (k=5–10); точная строка — grep/read; память — `mcp__octa__memory_search`».
- PostToolUse: «поиск был `<tool>`; для концептуального запроса — `mcp__octa__discover_code_context`».

### vmdev

- `/home/oleg/.claude/hooks/dsh/{tui-hooks.json,octa_dsh_nudge.py,octa_dsh_nudge_core.py,test_octa_dsh_nudge.py}` доставлены tar-архивом через ssh; sha1 совпали с sora-node.
- `/home/oleg/.dsh/AGENTS.md` §12 обновлён той же формулировкой; backup `AGENTS.md.bak-20261222-pre-octa`.
- `/home/oleg/.dsh/cordis.patch.yml` — зарегистрирован `mcp-octa` (stdio, `failOnStartupError: false`) после `mcp-taskgate`; backup `cordis.patch.yml.bak-20261222-pre-octa`. Формат совпадает с sora-node (общий stderr-враппер + аргументы octa + скрипт), путь скрипта локальный vmdev:
  ```yaml
      - id: mcp-octa
        name: '@deepseek-ai/dsh-mcp-client'
        config:
          serverName: octa
          transport: stdio
          command: /home/oleg/.dsh/bin/mcp-stderr-to-log
          args:
            - octa
            - /home/oleg/SysDev/Programms/MCP/Octa/scripts/run_octa_mcp.sh
          failOnStartupError: false
  ```
- Скрипт `/home/oleg/SysDev/Programms/MCP/Octa/scripts/run_octa_mcp.sh` существует, режим `755`, preflight с пустым stdin завершился `RC=0`; враппер `/home/oleg/.dsh/bin/mcp-stderr-to-log` на vmdev исполним (`/bin/mkdir` есть).
- `/home/oleg/.dsh/profiles/{dsh-tui,headless}/cordis.patch.yml` уже содержали `hooks-cc`; `--dump-config` rc=0, `hooks-cc` count=1.

## Evidence

### 1. Нуджи: красный/зелёный стенд и боевой `dsh-tui`

Красный прогон (стенд-конфиг `{}`): `rc=0`, каталог `<cwd>/.claude/octa-nudge-dsh` не создан, записей хуков в сессии нет.

Зелёный стенд-прогон (`--profile recheck-stand`, локальная fake-модель + реальный MCP Octa):

```
$ cd /tmp/octa-stand/work && env DSH_HOME=/home/oleg/.dsh FAKE_LLM_KEY=fake-local-key \
    OCTA_NUDGE_ROOTS=/tmp/octa-stand/work \
    node --expose-internals /mnt/xeon-nvme/dsh-metodist/node_modules/@deepseek-ai/dsh/lib/bin.js \
    --profile recheck-stand --patch /tmp/octa-stand/patch-settings.yml "SCENARIO:octa проверь стенд"
rc=0
stdout: Цепочка стенда завершена: grep, read, octa, read.
```

Стендовая сессия: `/home/oleg/.dsh/sessions/--tmp-octa-stand-work--/session-1f974da5-ca3f-4b69-ad71-656185b2b84b/session.jsonl.zstd`.
В ней зафиксированы `hook/invoked`/`hook/result` (`UserPromptSubmit`, `PostToolUse`), инъекции `user/message` от `hooks-claude-code`:
- SessionStart-строка;
- UserPromptSubmit-напоминание;
- `поиск был \`grep\`; для концептуального запроса — \`mcp__octa__discover_code_context\`` после grep.

Лог решений стенда (`/tmp/octa-stand/work/.claude/octa-nudge-dsh/decisions.jsonl`):

```json
{"event":"SessionStart","tool":"session_start","decision":"nudge"}
{"event":"UserPromptSubmit","tool":"user_prompt","decision":"nudge"}
{"event":"PostToolUse","tool":"grep","decision":"nudge","paths":["/tmp/octa-stand/work/src"]}
{"event":"UserPromptSubmit","tool":"user_prompt","decision":"skip_cooldown"}
{"event":"PostToolUse","tool":"read","decision":"skip_cooldown","paths":["/tmp/octa-stand/work/src/app.py"]}
{"event":"PostToolUse","tool":"mcp__octa__discover_code_context","decision":"mark"}
{"event":"PostToolUse","tool":"read","decision":"skip_already","paths":["/tmp/octa-stand/work/src/app.py"]}
```

Боевой `dsh-tui` прогон (PTY-драйвер `tests/golden/drive_session.py`, локальная fake-модель через `--patch` settings, реальные хуки из `tui-hooks.json`):

```
$ python3 tests/golden/drive_session.py --dsh-home /home/oleg/.dsh \
    --work-dir /tmp/octa-stand/tui-work --scenario octatui \
    --plan /tmp/octa-stand/plan-octa.json --dsh-bin /tmp/octa-stand/dsh-tui-wrapper.sh
rc=0
RESULT:{"session": ".../--tmp-octa-stand-tui-work--/bca97a63-1716-4d06-9a61-1e16e47b90cf/session.jsonl.zstd", "turns_done": 1, "ok": true}
```

В TUI-сессии `bca97a63-...`:
- `user/message` #16: SessionStart-строка (source plugin `hooks-claude-code`);
- `user/message` #21: UserPromptSubmit-напоминание;
- `hook/result` #42 и `user/message` #54: «поиск был `grep`; для концептуального запроса — `mcp__octa__discover_code_context`»;
- `decisions.jsonl` в `/tmp/octa-stand/tui-work/.claude/octa-nudge-dsh/`: та же цепочка `nudge → nudge → nudge → skip_cooldown → skip_cooldown → mark → skip_already`.

Модульные тесты:

```
$ python3 /home/oleg/.claude/hooks/dsh/test_octa_dsh_nudge.py
Ran 14 tests in 0.813s
OK
```

`ast.parse` для `octa_dsh_nudge.py`, `octa_dsh_nudge_core.py`, `test_octa_dsh_nudge.py` — OK.

### 2. `~/.dsh/AGENTS.md` §12

Новый §12:

```markdown
## 12. Code search (octa)
- «где логика X / кто вызывает Y / стектрейс» → `mcp__octa__discover_code_context` СНАЧАЛА (k=5–10, `queries[]` 1–3, `quality=balanced`).
- Точная строка, имя символа, путь → `grep`/`read` можно сразу.
- `mcp__octa__memory_search` — в начале нетривиальной задачи (1–2 запроса); `mcp__octa__memory_add` — неочевидный факт/корень бага/канон владельца сразу.
- `rg`/`bash` не блокировать: octa — мягкое правило, `index_status` — когда индекс мог не покрыть область.
```

Подхват в TUI: свежая сессия `bca97a63-...` содержит `user/message` #18 — `<system-reminder> ... Instructions from: ~/.dsh/AGENTS.md` с новым §12 (проверено поиском `## 12. Code search` и `queries[] 1–3` в `request` контексте сессии). Механизм: `@deepseek-ai/dsh-agent-instructions` (`USER_GLOBAL_FILE = "AGENTS.md"`, `lib/index.js:140`) читает `$DSH_HOME/AGENTS.md` как user-global и инжектит system-reminder в модель до первого запроса; в `request/header.system` строки нет. В `~/.dsh` нет `CLAUDE.md` (`ls`: только `AGENTS.md`); workspace-файлы `AGENTS.md`/`CLAUDE.md` — отдельный scope, в тестовом cwd их не было.

### 3. MCP Octa в `dsh-tui`

Живой прогон в профиле `dsh-tui` (сессия `bca97a63-...`):
- в списке инструментов запроса: 31 инструмент, включая `mcp__octa__discover_code_context`, `mcp__octa__memory_search`, `mcp__octa__health`, `mcp__octa__search_code`, `mcp__octa__index_codebase`, `mcp__octa__index_status`;
- `tool/call` #80: `mcp__octa__discover_code_context {"queries":["Octa nudge hook decisions"],"k":5,"quality":"balanced"}`;
- `tool/result` #87: 5929 chars, JSON `{"status":"success","version":"1.1","profile":"balanced","responses":[{"query":"Octa nudge hook decisions","status":"success","count":1,...,"code_hits":1,...}]}`, `top_hits` содержит `/tmp/octa-stand/tui-work/src/app.py:1`.

Стендовый прогон (headless-профиль) дал тот же результат: 5264 chars, `status:"success"`, `count:1`.

Пути скрипта MCP:
- sora-node: `/mnt/xeon-nvme/programms/MCP/Octa/scripts/run_octa_mcp.sh` существует; `~/.dsh/cordis.patch.yml` монтирует `mcp-octa` через него.
- vmdev: `/home/oleg/SysDev/Programms/MCP/Octa/scripts/run_octa_mcp.sh` существует и исполним; `mcp-octa` зарегистрирован в `~/.dsh/cordis.patch.yml`, `dsh --profile dsh-tui --dump-config` rc=0, строка 681 `- id: mcp-octa`. `--profile headless --dump-config` rc=0, строка 413 `- id: mcp-octa`.

vmdev, живой вызов MCP (прямой JSON-RPC через враппер `mcp-stderr-to-log` со скриптом Octa):

```
INIT_OK {'name': 'Octa', 'version': '1.1.0'} 2025-06-18
TOOLS 6 True True
OCTA_TOOLS discover_code_context,index_codebase,index_status,memory_search
CALL_OK chars 7921
PAYLOAD success balanced responses 1
RESP success 5 code_hits 5 top ['/home/oleg/SysDev/Programms/deepseek_harness/docs/OCTA_ADOPTION_REPORT.md:12']
```

vmdev, headless fake-llm стенд (реальные хуки `hooks-cc`, реальный `mcp-octa`, локальная fake-модель):

```
$ cd /tmp/octa-stand/work && env DSH_HOME=/home/oleg/.dsh FAKE_LLM_KEY=fake-local-key \
    OCTA_NUDGE_ROOTS=/tmp/octa-stand/work \
    /home/oleg/.local/bin/dsh --profile headless \
    --patch /tmp/octa-stand/patch-settings.yml "SCENARIO:octa проверь стенд"
rc=0
stdout: Цепочка стенда завершена: grep, read, octa, read.
```

Сессия vmdev: `/home/oleg/.dsh/sessions/--tmp-octa-stand-work--/session-33a2492d-941c-4376-adc8-ea3f3b5a9850/session.jsonl.zstd` (112 событий):
- `tool/call` #76, `time=1797973234084`: `mcp__octa__discover_code_context {"queries":["Octa nudge hook decisions"],"k":5,"quality":"balanced"}`;
- `tool/result` #83, `time=1797973235298`: `status:"success"`, `profile:"balanced"`, `count:1`, `code_hits:1`, `top_hits:["/tmp/octa-stand/work/src/app.py:1"]`, `response_chars:5234`;
- `user/message` #52/#53: SessionStart-строка и «поиск был `grep`; для концептуального запроса — `mcp__octa__discover_code_context`»;
- `decisions.jsonl` в `/tmp/octa-stand/work/.claude/octa-nudge-dsh/`: `nudge → nudge → nudge → skip_cooldown → skip_cooldown → mark → skip_already`;
- `turn/end` #111: `reason.kind=completed`.

Сравнение профилей качества `discover_code_context` (запрос `["Octa nudge hook decisions"]`, `k=5`):

| quality | response_chars | truncated_hits | примечание |
|---|---:|---:|---|
| fast | 7470 | 5 | больше метаданных/слоёв |
| balanced | 5665 | 4 | самый компактный |
| overdrive | 7903 | 4 | truth-проба + доп. слои |

Рекомендация для DSH: `k=5–10`, `queries[]` 1–3, `quality=balanced`.

### 4. Телеметрия

Лог сессий: `~/.dsh/sessions/<encoded-cwd>/<session-id>/session.jsonl.zstd` (multi-frame zstd; читается `zstd -dc`). Включён по умолчанию, отдельных настроек не потребовалось. Примеры: TUI `--tmp-octa-stand-tui-work--/bca97a63-...`, headless `--tmp-octa-stand-work--/session-1f974da5-...`.

Формат: JSONL-события, у первого `session`-record поля плоские:
`{"type":"session","version":0,"id":"<uuid|session-uuid>","createdAt":<epoch_ms>,"cwd":"/abs/path","delegationDepth":0,"agentPreset":"standard"}`.
События вызовов:
```json
{"type":"tool/call","seq":50,"time":1797971903256,
 "data":{"turn":1,"step":1,"callId":"toolu_...","name":"bash",
         "arguments":"{\"command\":\"echo telemetry-probe\"}"}}
{"type":"tool/call","time":1797971904455,"data":{"name":"write","arguments":"{\"file_path\":\".../probe.txt\",\"content\":\"hi\\n\"}"}}
{"type":"tool/call","time":1797971906101,"data":{"name":"edit","arguments":"{\"file_path\":\".../probe.txt\",\"old_string\":\"hi\",\"new_string\":\"bye\"}"}}
{"type":"tool/result","time":1797971903910,"data":{"message":{"source":{"kind":"tool","callId":"toolu_..."},...}}}
{"type":"turn/end","time":1797971906822,"data":{"turn":1,"reason":{"kind":"completed"}}}
```
Проверено на TUI-сессии `0bd2aafd-...`: `bash.command`, `write/edit.file_path` извлекаются из `arguments` (JSON-строка); `time` — epoch ms; `callId` связывает `tool/call` ↔ `tool/result`; также пишутся `turn/start`, `step/start`, `assistant/message`, `hook/invoked`, `hook/result`, `user/message`, `request/header`.

Извлечение:
```bash
f=$(ls -t ~/.dsh/sessions/*/*/session.jsonl.zstd | head -1)
zstd -dc "$f" | python3 -c '
import sys,json
for line in sys.stdin:
 e=json.loads(line)
 if e.get("type")=="session": print("session",e["id"],e["cwd"])
 if e.get("type")=="tool/call":
  d=e["data"]; a=json.loads(d.get("arguments") or "{}")
  print(e["time"], d["name"], a.get("command") or a.get("file_path") or "")
'
```
`~/.dsh-tui/history.jsonl` — только команды TUI; `~/.dsh-tui/trace/geometry-*.jsonl` — перф UI без вызовов; для метрики поисковых раундов/доли octa использовать `session.jsonl.zstd` (`tool/call` до первого `edit`/`write`, `time` от первого `user/message` до `turn/end`).

### 5. `--dump-config` и доставка

```
$ node /mnt/xeon-nvme/dsh-metodist/node_modules/@deepseek-ai/dsh/lib/bin.js \
    --profile dsh-tui --dump-config > /tmp/octa-stand/dump-dsh-tui.out; echo $?
0
514:- id: hooks-cc
515-  name: '@deepseek-ai/dsh-hooks-claude-code'
516-  config:
517-    configPath: /home/oleg/.claude/hooks/dsh/tui-hooks.json
```

`headless` — rc=0, `- id: hooks-cc` (configPath `.../tui-hooks.json`), count=1. `recheck-stand` — rc=0, `- id: hooks-cc` (configPath `.../recheck-stand/dsh-hooks.stand.json`), count=1. В stderr `dsh --dump-config` печатает предупреждение профиля `patch: entry "plugin-package-inventory-deepseek" not found` (rc=0, на hooks-cc не влияет; то же предупреждение на vmdev).

sha1 доставленных на vmdev файлов (совпадают с sora-node):

```
0cf3ff7ec8232feabecd1c4b0bad98c3f8a9d4c0  tui-hooks.json
49b536e11fa0a674ac9cd037856e8f1a4bf56022  octa_dsh_nudge.py
45a3fa954c4a293f64b2d7632652f2d2c0bd9b8e  octa_dsh_nudge_core.py
8a14586d3c9a54e7420eb733f4112ed8171a3d1f  test_octa_dsh_nudge.py
```

`dsh --dump-config` на vmdev: `--profile dsh-tui` rc=0, `hooks-cc` line 668 count=1, `mcp-octa` line 681:
```
681:- id: mcp-octa
682-  name: '@deepseek-ai/dsh-mcp-client'
683-  config:
684-    serverName: octa
685-    transport: stdio
686-    command: /home/oleg/.dsh/bin/mcp-stderr-to-log
687-    args:
688-      - octa
689-      - /home/oleg/SysDev/Programms/MCP/Octa/scripts/run_octa_mcp.sh
690-    failOnStartupError: false
```
`--profile headless` rc=0, `mcp-octa` line 413. В stderr то же предупреждение `patch: entry "plugin-package-inventory-deepseek" not found` (rc=0).

## Ограничения и открытые пункты

- vmdev `dsh-tui` не проходит boot: падает в `@deepseek-harness-tui/dsh-tui` (`lib/types/dsh-adapter/plugin.js:419`) с `preset "code-lazy" failed to mount: prompt section "deployment:persona" is already registered` (`~/.dsh/.agent-presets/code-lazy/agent.cordis.yml`). Ошибка пресета агента, не `mcp-octa`/`hooks-cc`; поэтому TUI fake-llm стенд на vmdev не выполнен (`drive_session.py` timeout rc=124, PTY-проба без патча и с патчем — одинаковый crash rc=1). Живой вызов `mcp__octa__discover_code_context` на vmdev подтверждён headless fake-llm стендом и прямым MCP-пробником (hits выше).
- Стендовые прогоны (sora-node и vmdev) использовали локальную fake-модель `dsh-fake-llm` (копия в `/tmp/octa-stand/fake-llm` с обходом инъекций хуков в истории сообщений); реальный MCP Octa вызывался по-настоящему и вернул hits. Headless-прогон с реальным провайдером `cli` завершился по timeout (rc=124, ответа модели нет) — в доказательствах не использован.
- `dsh` отсутствует в PATH sora-node: CLI запускался как `node --expose-internals /mnt/xeon-nvme/dsh-metodist/node_modules/@deepseek-ai/dsh/lib/bin.js` (без `--expose-internals` реальный запуск падает на HMR).
- В `~/.dsh/bin/mcp-stderr-to-log` на NixOS отсутствует `/bin/mkdir`; предупреждения в stderr существовали до изменений, файл вне write-set не правился.
