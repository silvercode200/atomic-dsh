# Хуки DSH для TUI-профилей (dsh-tui, headless)

Хуки DSH — плагин `@deepseek-ai/dsh-hooks-claude-code`: он запускает обычный Claude Code
`hooks.json` (command-хуки) на точках перехвата harness и возвращает решение обратно в harness.
Плагин регистрируется в `cordis.patch.yml` каждого профиля, которому нужна защита; конфиг хуков —
один общий файл на оба профиля.

Проверено на DSH `0.1.1-rc.2`, плагин `0.1.1-rc.2` (Zorin и vmdev, 2026-11-29).
Паритет хуков с активным Claude Code обновлён 2026-12-27.

## 1. Что где лежит

| Что | Путь |
|---|---|
| Профиль | `~/.dsh/profiles/<profile>/` — `package.json`, `cordis.patch.yml` |
| Регистрация плагина | `cordis.patch.yml` профиля, строка `- insert: [{ id: hooks-cc, name: '@deepseek-ai/dsh-hooks-claude-code', config: { configPath: … } }]` |
| Регистрация моста 3 событий | profile bundle `@deepseek-ai/dsh-hooks-cc-events` (`dsh.profile.bundles`); слой применяется отдельно от генерируемого `cordis.patch.yml`. Код: `dsh-overrides/extras/hooks-cc-events/`, в сборке — `plugins/hooks-cc-events` |
| Зависимости | `package.json` профиля: `@deepseek-ai/dsh-hooks-claude-code` и `@deepseek-ai/dsh-hook-protocol` (версия = версии ядра `dsh --version`) |
| Общий конфиг хуков | `~/.claude/hooks/dsh/tui-hooks.json` (формат Claude Code `hooks.json`), один и тот же на Zorin, vmdev и xeon (9 событий / 85 entries, sha1 совпадает, 2026-12-27) |
| Стенд | `~/.dsh/profiles/recheck-stand/` — клон headless + плагин, свой `dsh-hooks.stand.json` |
| Образцы payload | `/tmp/dsh_payload_samples/<Event>_<tool>.json` + `FACTS.txt` |
| Записи прогонов | `~/.dsh/sessions/<cwd-slug>/session-*/session.jsonl.zstd` — `hook/invoked`, `hook/result` |

Слои конфигурации: bundle-слои → `cordis.patch.yml` профиля → `~/.dsh/cordis.patch.yml`
(все профили) → `--patch`. Плагин ставится только в профиль-слой: домашний слой действует на
каждый профиль, а резолвится плагин только там, где установлен в `node_modules`, — остальные
профили падают при загрузке.

Конфиг хуков парсится один раз при старте профиля. Ошибка в нём (невалидный JSON, неверный regex
в matcher) — предупреждение `hooks-claude-code: could not load hook config …` и хуки не
регистрируются вообще; сам dsh стартует.

## 2. Добавить плагин в профиль

Каждый шаг даёт внешний наблюдаемый факт.

1. Версия. `dsh --version` → ядро. `npm view @deepseek-ai/dsh-hooks-claude-code versions --json`
   → линия 0.1.x соответствует ядру 0.1.1-rc.2; линия 0.2.x требует более нового ядра.
2. Копии: `cd ~/.dsh/profiles/<profile> && cp cordis.patch.yml cordis.patch.yml.bak-$(date +%Y%m%d-%H%M%S) && cp package.json package.json.bak-$(date +%Y%m%d-%H%M%S)`.
3. `package.json`: в `dependencies` добавить
   `"@deepseek-ai/dsh-hook-protocol": "<версия>"` и `"@deepseek-ai/dsh-hooks-claude-code": "<версия>"`.
4. Установка.
   - Zorin (pnpm 9): `timeout 300 pnpm install --prefer-offline --https-proxy=socks5://127.0.0.1:1081`
     — без прокси Node 22 висит на TLS к `registry.npmjs.org` (curl при этом ходит).
   - vmdev (pnpm 12): сначала `pnpm install` (пересоздаёт `node_modules` под новую версию store),
     затем `pnpm add -w <pkg>@<ver>`.
   - `pnpm add` без `-w` и `dsh plugin add` дают `ERR_PNPM_ADDING_TO_ROOT`: каталог профиля —
     корень workspace.
   - Факт: `ls node_modules/@deepseek-ai/ | grep dsh-hooks-claude-code`.
5. Для `dsh-tui` сразу после pnpm: `bash ~/SysDev/Programms/deepseek_harness/scripts/apply-dsh-overrides.sh`
   → `applied=131 failed=0`. Причина: pnpm переизвлекает `@deepseek-harness-tui/dsh-tui` начисто
   и стирает применённые overrides (`lazyCordis.mjs` и др.). Режим `--verify` на боевом профиле
   не применять: если 10 патчей не откатываются, скрипт прерывается и оставляет полуснятое
   состояние; лечится переизвлечением пакета (`pnpm install` + `pnpm add -w`) и полным apply.
6. В конец `cordis.patch.yml` профиля (это YAML-массив — элемент добавляется на верхний уровень):

   ```yaml
   - insert:
       - id: hooks-cc
         name: '@deepseek-ai/dsh-hooks-claude-code'
         config:
           configPath: /home/user/.claude/hooks/dsh/tui-hooks.json
   ```

   В конфигах пути абсолютные (плагин не раскрывает `~`): `/home/user/` в сниппетах — домашняя папка
   пользователя машины. Файл с тегом `!!js` (js-выражения в конфиге) PyYAML не читает — для него
   проверкой является следующий шаг (`--dump-config`, `rc=0`).

   `timeout 30 python3 -c "import yaml,sys; d=yaml.safe_load(open(sys.argv[1])); assert isinstance(d,list); print('rows', len(d))" ~/.dsh/profiles/<profile>/cordis.patch.yml`.
7. Проверка без запуска: `timeout 90 dsh --profile <profile> --dump-config > /tmp/dump.yml 2>/tmp/dump.err; echo rc=$?; grep -c hooks-cc /tmp/dump.yml`
   → `rc=0`, `1`. Предупреждение `entry "plugin-package-inventory-deepseek" not found` в stderr
   существует до изменения и с ним не связано.
8. Smoke: `cd /tmp/stand-run && timeout 120 dsh-run "выведи слово ОК"; echo rc=$?` → `rc=0`, слово `ОК`.
   В stderr нет строк `hooks-claude-code`.
9. hook-записи сессии: см. «Проверка по логу сессии».
10. На vmdev и zorin/xeon тот же файл доставляется `ssh`-редиректом (синхронизация каталогов
    между машинами разорвана):
    `ssh vmdev 'cat > ~/.claude/hooks/dsh/tui-hooks.json' < ~/.claude/hooks/dsh/tui-hooks.json`
    (`tar -C … | ssh` ловит локальный SOC-гард по `optval:-C`), затем
    `sha1sum ~/.claude/hooks/dsh/tui-hooks.json` на трёх машинах совпадает (2026-12-27: sha1
    `ea8529e9e4b24ef76abef8e432c5b64bb1801a08`, 9 событий / 85 entries на Zorin, vmdev, xeon).
    Скрипты хуков лежат на vmdev/zorin по тем же абсолютным путям (`~/.claude/hooks/*.sh`,
    `~/.local/share/tube-for-agents/tube/hooks/dsh_pre_tool.py`) — проверить `test -e`.

## 3. Отличия от Claude Code

| Аспект | Claude Code | DSH через плагин |
|---|---|---|
| Инструменты | `Bash`, `Write`, `Edit`, `Agent`/`Task` | `bash`, `write`, `edit`, `subagent`, `subagent_fork`, `workflow`, `read`, `glob`, `grep`, `skill`, `web`, `ask_user` — lowercase |
| MCP-инструменты | `mcp__<server>__<tool>` | то же: `mcp__taskgate__list_tasks` (проверено) |
| Промпт субагента | `prompt` | `tool_input.prompt` (+ `description`, `run_in_background`); `SubagentStart` несёт `agent_id`, `agent_type: general-purpose` |
| События | полный набор | `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `SubagentStart`, `SubagentStop` — `hooks-cc` (`CLAUDE_EVENTS`, `dsh-hooks-claude-code/lib/index.js:13-21`); `PostToolUseFailure`, `PreCompact`, `SessionEnd` — отдельный мост `@deepseek-ai/dsh-hooks-cc-events` (profile bundle; код `dsh-overrides/extras/hooks-cc-events/`). PreCompact наблюдательный (компакцию не блокирует), SessionEnd — на dispose сессии/плагина; в новом мосте `tool_name` — dsh-имя (`bash`, `ask_user_question`) |
| Тип хука | command, prompt, agent | только `type: command`; остальные пропускаются с предупреждением |
| Конфиг | `settings.json` → hooks | файл `hooks.json` по `configPath`, парсится один раз при старте |
| Matchers | regex по имени инструмента | `PreToolUse`/`PostToolUse` — regex по имени инструмента; `SessionStart` — по источнику сессии; `SubagentStart`/`SubagentStop` — константа `general-purpose`; `UserPromptSubmit`/`Stop` игнорируют matcher; неверный regex — весь конфиг отвергается |
| Deny | `exit 2` + stderr | `exit 2` + stderr → `decision: block`; либо JSON `hookSpecificOutput.permissionDecision: deny\|ask` с `exit 0` → `deny`/`ask`. Оба пути доходят до модели (пробы стенда) |
| `additionalContext` | на всех событиях | только JSON `hookSpecificOutput.additionalContext` (`parseHookOutput`): `SessionStart` — inject, `UserPromptSubmit` — append, `PostToolUse` — prepend, `SubagentStart` — inject; на `PreToolUse` игнорируется (проверено: маркер Pre не появился, Post появился); плоский stdout SessionStart-хуков не инжектится — caveman/find-skills в конфиге обёрнуты в JSON через `jq -Rs` |
| `updatedInput`, `systemMessage` | применяются | логируются предупреждением и игнорируются |
| `timeout` | секунды | секунды, default 600 |
| Stop | `stop_hook_active: true` в payload при повторном входе | поле всегда `false`, лимита циклов нет — Stop-хук ограничивает себя сам; для CC-хуков Stop/SubagentStop через `cc_bridge.py` — `stop_hook_active` и лимит `MAX_STOP_BLOCKS=2` |
| Запуск | напрямую | через shell-сервис dsh: `bash -c`, sandbox `danger-full-access` (dsh-overrides core 12, `dsh-hook-protocol/lib/index.js:198-199`; было `workspace-write`), чистка секретов, cwd = cwd сессии, `CLAUDE_PROJECT_DIR` в env; хуки одного события идут последовательно, решения сливаются `deny > ask > allow` |
| Запись файлов хуком | любая | полная: `sandboxPolicy: danger-full-access` (core 12), запись вне cwd сессии (`/tmp`, `~/.claude`) работает |
| `tool_use_id` в `PostToolUse` | есть | у `bash`/`subagent` есть, у `write` отсутствует — не опираться |
| Записи о хуках | transcript | `hook/invoked` + `hook/result` (`decision`, `exitCode`, `durationMs`, `stderrSummary`) в логе сессии |
| Хук сломался / не найден | ошибка видна | `exitCode` отсутствует, решение нейтральное; dsh продолжает работать |

Скрипт, перенесённый из Claude Code, проверяет внутри себя имена инструментов: под DSH он
получает `subagent` вместо `Agent` и `bash` вместо `Bash`. Тело скрипта править вместе с matcher,
иначе запись в конфиге есть, а ветка никогда не срабатывает.

### Паритет с активным Claude Code (2026-12-27)

Аудит активного `settings.json` Claude Code: 9 событий, 73 entries, 53 уникальных command-скрипта;
+4 плагина (caveman, ponytail, superpowers, find-skills) — 6 entries, 5 скриптов. В `tui-hooks.json`:
6 событий (7-е, `SubagentStart`, в активном Claude Code пуст), 80 entries, 59 уникальных скриптов
(+ сам `cc_bridge.py`). Пары на поддерживаемых событиях закрыты: 8 подключено напрямую или через
`cc_bridge.py` (`claude_post_tool.py`, `pane_guard.py`, `context-mode-cache-heal.mjs`,
`herdr-agent-state.sh`, `claude_session.py` ×3 start/stop-check/subagent-stop, `claude_prompt.py`);
6 entries — плагинные хуки (caveman ×2, ponytail ×1, superpowers ×1, find-skills ×2); 4 пары
заменены эквивалентами: `octa_first_nudge.py` ×3 → `octa_dsh_nudge.py` (SessionStart,
UserPromptSubmit, PostToolUse read/grep/glob/octa), `claude_pre_tool.py` → `dsh_pre_tool.py`
(тот же `_common.run()`). Matchers выровнены: `pre_tool_use_block_soc_dir_mutation.sh` +
`bash|notebookedit`, `pre_tool_use_block_money.sh` + `multiedit|notebookedit`,
`taskgate_presence_gate.py` + `multiedit|notebookedit`; `taskgate_require_proof.sh` намеренно шире
(`submit_work|submit_partial`). DSH-тулов `multiedit`/`notebookedit` нет — имена в matcher безвредны.
Плагинные команды находят каталог плагина в cache сами (`ls -1d …/*/ | tail -n 1`, версия в пути
не зашита) и вызывают `node`/`jq` через `/usr/bin/env` (Zorin — nix-profile, vmdev —
`/usr/local/bin`/`/usr/bin`); плагина нет (find-skills на vmdev) или скрипта нет
(`herdr-agent-state.sh` на vmdev) — команда no-op с `exit 0`. Superpowers запускается с
`CLAUDE_PLUGIN_ROOT=…` (без него скрипт печатает top-level `additionalContext`, который плагин
не читает). 5 пар на трёх событиях вне hooks-cc закрыты мостом `hooks-cc-events` (2026-12-27): `PostToolUseFailure` ×2, `PreCompact` ×1, `SessionEnd` ×2; команды перенесены из активной конфигурации дословно, matcher'ы DSH-lowercase. Мост живёт profile-бандлом и переживает /settings. Ограничения: PreCompact наблюдательный (блокировать нельзя), SessionEnd — только на dispose сессии/плагина, `tool_name` — dsh-имена. Evidence: `.claude/tasks/evidence/TG-DSH-PROD-GAPS-20261227/hooks-events.json`.

### Мост `hooks-cc-events`: три события вне `hooks-cc`

| CC-событие | dsh-seam | Payload | Ограничение |
|---|---|---|---|
| `PostToolUseFailure` | `tools/post-execute`, `result.isError === true` | `tool_name`, `tool_input`, `tool_use_id`, `error` | `tool_name` — dsh-имя; `exit 2`/JSON deny → block-фидбек |
| `PreCompact` | `session/event` `compaction/start` | `trigger: manual/auto`, `custom_instructions: ""` | наблюдательный: компакцию не блокирует |
| `SessionEnd` | `session/disposed` + `agent/disposed` + fallback на dispose плагина | `reason: "other"` | headless `run()` не dispose'ит сессию; fire-and-forget |

Регистрация — profile bundle (`@deepseek-ai/dsh-hooks-cc-events`), не генерируемый insert:
/settings перезаписывает `cordis.patch.yml` профиля, а слои bundles применяются отдельно.
Проверка: `dsh --profile dsh-tui --dump-config | grep -c 'id: hooks-cc-events$'` → `1`.
Эмуляция seam'ов: `node tools/emulate-hooks-events.mjs` (payload-факты в stdout).

## 4. Добавить проверку (запись в конфиге)

1. Скрипт хука читает stdin JSON: базовые поля `session_id`, `transcript_path`, `cwd`,
   `hook_event_name`; у `PreToolUse`/`PostToolUse` — `tool_name`, `tool_input`, `tool_use_id`,
   у `PostToolUse` ещё `tool_response`; у `UserPromptSubmit` — `prompt`.
   Вердикт: `exit 0` — пропуск; текст в stderr + `exit 2` — блокировка; либо
   `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"…"}}` с `exit 0`.
2. Запись в `tui-hooks.json` (matcher — regex по DSH-имени инструмента):

   ```json
   { "matcher": "bash", "hooks": [ { "type": "command", "command": "/home/user/.claude/hooks/<hook>.sh", "timeout": 5 } ] }
   ```

   `python3 -c "import json; json.load(open('~/.claude/hooks/dsh/tui-hooks.json'))"`.
3. stdin-проверка скрипта (до стенда, опасная команда не исполняется — скрипт только парсит stdin):
  payload берётся из `/tmp/dsh_payload_samples/` или пишется красным.
   `timeout 15 <hook>.sh < red.json; echo rc=$?` → `2` (или JSON deny); `… < green.json` → `0`.
4. Стенд: та же запись в `~/.dsh/profiles/recheck-stand/dsh-hooks.stand.json` →
   `timeout 90 dsh --profile recheck-stand --dump-config | grep -c hooks-cc` → `1` →
   красный прогон `cd /tmp/stand-run && timeout 180 dsh --profile recheck-stand "<промпт, задевающий хук>"`
   → в логе сессии `hook/result … decision: block|deny`; зелёный прогон → `pass`, инструмент исполнился.
5. Боевой `headless`: smoke `dsh-run` (шаг 8 раздела 2) → `rc=0`, в логе сессии по каждому
   matcher-группе своя пара `hook/invoked`/`hook/result` со `decision: pass`.
6. Доставка на vmdev (шаг 10 раздела 2), `sha1sum` совпадает.

### Проверка по логу сессии

```bash
S=$(ls -td ~/.dsh/sessions/--tmp-stand-run--/session-*/ | head -1)
zstd -dc "$S"session.jsonl.zstd | grep '"type":"hook/result"' | cut -c1-260
```

Лог — zstd из нескольких фреймов: одноразовый `ZstdDecompressor().decompress()` возвращает только
первый (одна строка `session`), читать через `stream_reader`. На vmdev бинарника `zstd` нет, только
python-модуль `zstandard`.

## 5. Откат

1. `cd ~/.dsh/profiles/<profile> && cp cordis.patch.yml.bak-<время> cordis.patch.yml && cp package.json.bak-<время> package.json`.
2. `timeout 300 pnpm install` (снимает зависимости по lockfile; для `dsh-tui` затем `apply-dsh-overrides.sh`).
3. `timeout 90 dsh --profile <profile> --dump-config | grep -c hooks-cc` → `0`, `rc=0`.
4. Smoke → `rc=0`, `ОК`.

Откат только копией: ручное обратное редактирование оставляет следы в YAML-массиве.

## 6. Ловушки

- `cordis.patch.yml` профиля `dsh-tui` генерируется из `lazy-config.json` хабом /settings
  (`lazyCordis.mjs writeProfileCordisPatch`, `bin/dsh-setup.js buildCordisPatch`). Патч HB.08
  (dsh-overrides 77) хранит `hooks: { configPath }` в `lazy-config.json`, переписывает ключ в
  `writeLazyConfig`, вставляет `hooks-cc` на каждой регенерации (`emitHooksEntry`), а без ключа
  `hooks` откатывается к `defaultHooksConfig` → `~/.claude/hooks/dsh/tui-hooks.json`: вставка
  `hooks-cc` переживает /settings. Проверка (2026-12-27): `timeout 90 dsh --profile dsh-tui
  --dump-config | grep -c hooks-cc` → `1`, `rc=0`; `headless` → `1`; в stderr нет
  `could not load hook config`. Мост `hooks-cc-events` — отдельный bundle-слой, регенерация его не
  касается: `grep -c 'id: hooks-cc-events$'` → `1` (raw `grep -c hooks-cc`
  видит и его, считать по якорю `id:`).
- Smoke на vmdev: `dsh: TRANSPORT: Connection error.` и ретраи LLM, `rc=1`/`rc=124` —
  то же самое на orig-файле без плагина (базлайн), причина в LLM-транспорте vmdev. Для проверки
  хуков на vmdev достаточно `--dump-config` (`1`) и отсутствия `could not load hook config` в stderr.
- Хук пишет дамп/лог: sandbox `danger-full-access` (core 12) — запись вне cwd сессии работает;
  логи и state хуков всё равно держать под cwd/известными каталогами, чтобы не мусорить в `/tmp`.
- Гард-скрипты из Claude Code с warn-режимом (`exit 0` в конце) под DSH остаются warn-скриптами:
  блокировка требует `exit 2` или JSON deny.
