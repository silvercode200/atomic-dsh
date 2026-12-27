<p align="center"><img src="../assets/logo.png" width="140" alt="atomic-dsh logo"></p>

# atomic-dsh — терминальный чат-интерфейс для DeepSeek

[English README](../README.md)

atomic-dsh — форк dsh-tui 0.10.0-beta.4 с патч-стеком SUBSYS.FF.B (144 патча) и 12 core-патчами, применёнными в дереве. Харнесс и TUI вендорены — рантайм-зависимости от `@deepseek-ai/*` нет, один `npm install` ставит готовый клиент. forkVersion +p144.

## Демо

![atomic-dsh demo](../docs/screenshots/demo.gif)

## Возможности

- 144 патча SUBSYS.FF.B поверх dsh-tui 0.10.0-beta.4 (`PATCH-SERIES`) + 12 core-патчей на пакетах `@deepseek-ai/*`
- 50+ тем (signature = true black, `#000000`, контраст текста WCAG AA)
- 58 спиннеров, анимированный powerline-статус-бар, эффекты escape-оверлея
- Рекурсивное дерево задач с карточками субагентов
- Детекция стопора стрима + бюджет ретраев — ответы не обрезаются на флаки-соединениях
- Работает в kitty, WezTerm, Termux, zellij

## Требования

- **Node ≥ 22** — на более старой версии установка падает с engine error
- **pnpm** (включить `corepack enable`) — нужен только для `dsh plugin`

## Установка

atomic-dsh пока не опубликован в npm (`https://registry.npmjs.org/atomic-dsh` отдаёт 404). Установка из исходников:

```bash
git clone https://github.com/silvercode200/atomic-dsh.git
cd atomic-dsh
bash scripts/build-package.sh
npm pack && npm install -g ./atomic-dsh-0.10.0-beta.4-p144.tgz
dsh-setup && dsh
```

Для сборки нужен доступ к npm registry. `build-package.sh` скачивает закреплённые upstream-пакеты (`@deepseek-ai/dsh@0.1.1-rc.2`, `@deepseek-harness-tui/dsh-tui@0.10.0-beta.4`, peer-замыкание харнесса и пакеты моста CC-хуков), применяет 12 core-патчей + 144 патча SUBSYS.FF.B (`failed=0`) и собирает `dist/`, `plugins/`, `themes/` (~326 МБ). `npm pack` упаковывает собранное дерево в самодостаточный tarball; `npm install -g` кладёт `dsh` и `dsh-setup` в PATH. `npm install -g .` тоже работает, но глобальная запись будет ссылаться на каталог клона.

`dsh-setup` запускает мастер первого запуска: провайдер, API-ключ, маршрутизация моделей. Он пишет `~/.dsh/settings.yaml` и `~/.dsh-tui/settings.yaml` + `env.sh`, копирует темы и создаёт профиль `dsh-tui` в `~/.dsh/profiles/dsh-tui/` (манифест `package.json`, `cordis.patch.yml`, `lazy-config.json`). `dsh` запускает TUI из этого профиля.

Сквозной прогон в чистой установке во временный prefix (sora-node, Node 22.23.5): сборка → `dist/` 326 МБ (33640 файлов) → tarball 52 МБ → `npm install -g` OK → `dsh-setup --defaults` создаёт файлы настроек, манифест профиля, `cordis.patch.yml`, `lazy-config.json` и 51 тему → `dsh --profile dsh-tui --dump-config` завершается с кодом 0 (собранное дерево 668 строк; в stderr остаются известные предупреждения `plugin-package-inventory-deepseek` / `mcp-lazy-manager` not found) → TUI поднимается в PTY, отвечает на промпт через локальный fake-провайдер, `/exit` возвращает 0, а лог сессии фиксирует ход (34 события). `scripts/fresh-boot-check.sh` воспроизводит всю цепочку на временных `HOME`/`DSH_HOME`/prefix; сеть — только npm registry и локальный fake-провайдер. Граница: boot доказан с fake-провайдером; ручная сессия TUI с реальной моделью в этот прогон не входит.

Три дефекта свежей установки, которые закрывает прогон: семейство cordis закреплено точными версиями (`@deepseek-ai/cordis` 4.0.1, loader 1.0.2, hmr 1.0.16, include 1.0.6, timer 1.1.3), поэтому range-пины не могут утянуть дерево на cordis 4.3.0 — мажор, на котором профиль TUI не валидировался; `bin/dsh-bin.js` однократно перезапускает себя с `--expose-internals` (cordis-plugin-hmr нужен Node internals-хук, `NODE_OPTIONS` этот флаг отвергает); `dsh-setup` линкует `@deepseek-harness-tui/dsh-tui` в `~/.dsh/profiles/node_modules` и ставит `@yilinxiao/dsh-mcp-lazy` реальной копией в `~/.dsh/profiles/dsh-tui/spot/mcp-lazy` с `node_modules`-линком обратно в дерево установки — schemaDelivery плагина ищет `cordis.patch.yml`-предка по своему realpath, символической ссылки в `dist/` недостаточно.

### Инструменты патч-стека

`apply-dsh-overrides.sh` идемпотентен по маркерам — повторный запуск безопасен. Патчит установленный пакет dsh-tui (по умолчанию `~/.dsh/profiles/dsh-tui/node_modules/@deepseek-harness-tui/dsh-tui`; переопределяется `TUI_BASE`). Проверка целостности по pristine-манифесту:

```bash
TUI_BASE=<installed dsh-tui package> bash scripts/apply-dsh-overrides.sh --verify
```

## Ленивый режим (lazy mode)

В `/settings` есть секция **MCP & Tools** с переключателями того, как MCP-серверы и скиллы попадают в контекст модели. По умолчанию загружаются все MCP-серверы и все схемы скиллов сразу, и блок схем инструментов растёт с каждым добавлением. Lazy-режим переключает это: серверы и скиллы загружаются по требованию, а не все сразу — схемы инструментов меньше на ~94% (9727 → 581 токен на ход).

Четыре переключателя:

| Переключатель | Что делает |
|---|---|
| **manager** | ON оборачивает TaskGate/octa за `@yilinxiao/dsh-mcp-lazy` (`mode: manager`). Менеджер регистрирует два управляющих инструмента — `activate` и `deactivate` — плюс роутер, так что модель подтягивает сервер только когда реально вызывает его инструмент. OFF оставляет TaskGate/octa прямыми stdio-записями (запись менеджера — `disabled: true`). |
| **lazy-skills** | Переключает `~/.dsh-tui/agent-preset.json` между `code-lazy` и `dsh-default`. Под `code-lazy` скиллы появляются через lazy MCP вместо загрузки всех схем в контекст сразу. Персистится через `presetPrefs.js` — поля `agent-presets.default` в `settings.yaml` нет. |
| **spot** | ON добавляет `./spot/plugin.mjs` (cold-discovery gate, ленивая активация). OFF убирает его. |
| **per-server mode** | Каждый MCP-сервер в `lazy-config.json` переключается по циклу `always-on → lazy → off → always-on`. `always-on` = прямая запись `@deepseek-ai/dsh-mcp-client` (всегда видна модели). `lazy` = запись `@yilinxiao/dsh-mcp-lazy` (авто-активация при вызове инструмента, освобождение в конце хода). `off` = запись убрана целиком. |

Изменения применяются после перезапуска dsh. `cordis.patch.yml` пересобирается из `lazy-config.json` при каждом переключении; dsh загружает его как `homePatchPath` при старте. Подсказка в хабе напоминает о перезапуске.

`activate` / `deactivate` — рантайм-инструменты управления, которые lazy-менеджер даёт модели: она вызывает их посреди хода, чтобы подтянуть сервер в контекст или освободить его в конце хода.

## Темы

![51 themes gallery](../docs/screenshots/themes-gallery.png)

50+ тем в `dsh-overrides/themes/`. Signature-тема (`signature.json`):

- True black фон: `appBackground: #000000`
- Цвета с поправкой на WCAG AA — контраст текста проверен ≥ 4.5:1
- Фон рендерится из темы (env > settings > theme)

`/theme` в TUI открывает пикер: поиск-фильтр по имени, 8 свотчей для быстрого выбора, живое превью; на широком терминале (≥ 60 колонок) — полноэкранный манифест с превью.

![Theme picker](../docs/screenshots/02-theme-picker.png)

## Патч-стек SUBSYS.FF.B

144 патча с иерархической нумерацией `subsystem.family.branch` (например, `IL.03.1`). Формат DEP-3, метаданные в шапке каждого патча.

### 12 кодов подсистем

| Код | Домен |
|---|---|
| IL | inline-рендер, скроллбек, log-update |
| SB | статус-бар / футер-слоты |
| CH | компоновка чата: пустой экран, интро, fs-футер |
| MS | MessageList / высоты сообщений |
| TG | панель задач / карточки субагентов |
| HB | хабы и панели настроек |
| EF | эффекты / анимации / спиннеры |
| TH | темы / внешний вид / превью |
| PR | провайдер / модель / канал |
| PI | промпт-инпут |
| TR | терминальная инфраструктура / клавиатура / трейс |
| ID | идентификация форка: лого, версия, уведомление об обновлении |

Порядок применения зафиксирован в `dsh-overrides/patches/PATCH-SERIES` — одна строка на патч, строгий порядок. Карта old-ID → SUBSYS.FF.B — в `dsh-overrides/PATCH-MAP.md`.

### Инварианты

| # | Инвариант | Инструмент |
|---|---|---|
| I1 | Pristine-hash: sha256 upstream совпадает до/после revert-all | `apply-dsh-overrides.sh --verify` |
| I2 | Ноль правок live вне патчей | `dsh-drift-detect.sh` |
| I3 | Fresh-apply: revert-all → apply-all, failed=0 | `apply-dsh-overrides.sh` |
| I4 | Golden-gate: сьют GREEN перед merge | `tests/colab/dsh-tui-inline.yaml` |
| I5 | Метаданные в шапках: DEP-3 / Family / Status / series↔files | `patch-stack-lint.sh` |

`dsh-drift-detect.sh`, `patch-stack-lint.sh`, `patch-stack-regen.sh` и `generate-pristine-manifest.sh` — проверки мейнтейнера, они живут вне публичного дерева; публичное дерево поставляет `apply-dsh-overrides.sh`, `apply-dsh-core-overrides.sh`, `build-package.sh` и `colab-dsh-up.sh`.

```bash
bash tests/patch-stack/test-series-apply.sh
# checks: series order, PATCH-SERIES↔files 1:1, apply idempotency, --verify I1 gate, Requires-gate
```

## Тестирование

### Golden-сьют

`tests/colab/dsh-tui-inline.yaml` v14 — замороженный E2E-набор, 21 детектор: 11 setup-шагов + 67 test-шагов (78 исполняемых; SOC-агрегат 100 подшагов).

v14: GREEN — 21 passed / 0 failed / 0 errors / 0 skipped за 4686.4 с (job `program_job_20261223T005403314964Z`, 2026-12-23).

Исторический: v11 GREEN 2026-10-29 (job `program_job_20261029T033347369117Z`, 20 детекторов, 2199.6 с); первый прогон v11 — 19/20: `e7_todo_scrollback` ожидал старый литерал `C-q`, исправлено только в тесте (коммит `31822db`).

| Категория | Детекторы | Что проверяют |
|---|---|---|
| Baseline | `mode_inline` | база inline-рендера |
| E1 scrollback | `e1_garbage_long`, `e1_garbage_resize`, `e1_garbage_shorts`, `e1_focus_probe` | скроллбек без копий chrome |
| E2 slash-menu | `e2_slash_menu_w47`, `e2_slash_menu_w180` | слэш-меню на узкой/широкой ширине |
| E2 панели | `e2_panels_artifacts` | артефакты в кадрах `/settings` и `/theme` |
| E5 контраст | `e5_color_contrast_menu` | контраст текста WCAG |
| Статус-бар | `sweep_statusbar_invariants`, `sweep_w47_minimum` | инварианты статус-бара на разных ширинах |
| Геометрия | `geometry_fuzz` | стресс геометрии вьюпорта |
| Сценарий | `scenario_smoke` | сквозной сценарий |
| Карточки | `cards_render` | карточка субагента = 2 строки: `● label · done/total · duration · Nkt` + вторая строка; без `Subagent:`/`tokens`/`✓run_code`/waterfall |
| Стрим | `stream_stall` | детекция стопора стрима |
| Анимации | `animations_gate` | гейт эффектов/анимаций |
| Скролл | `scroll_jitter` | джиттер высоты при скролле |
| E7 todo | `e7_todo_scrollback` | панель задач в скроллбеке |
| Компакция | `compact_visible` | видимость фазы компакции |
| Панель | `panel_visible_no_todos` | заголовок панели субагентов виден над строкой ввода при живых агентах |
| Выход | `exit_clean` | чистый выход |

### Fake-LLM

`tools/dsh-fake-llm/` — сервер на :8787, эмулирует модель, чтобы TUI тестировался без реального API. Сценарии: streaming, tool-use, subagents, errors.

### Запуск golden-сьюта

```bash
bash scripts/colab-dsh-up.sh --target current   # деплой стека на тестовую VM
# затем прогнать tests/colab/dsh-tui-inline.yaml через тест-раннер
# порог зелёного: 21/21 детекторов PASS (v14 GREEN: job program_job_20261223T005403314964Z)
```

## Скриншоты

| Экран | Файл |
|---|---|
| Интро: логотип, версия, подсказка | ![intro](../docs/screenshots/01-intro-whale.png) |
| Powerline-статус-бар, карточки инструментов | ![status bar](../docs/screenshots/03-statusbar-powerline.png) |
| Хаб `/settings` | ![settings hub](../docs/screenshots/04-settings-hub.png) |
| `/effects` — группа хаба эффектов | ![effects](../docs/screenshots/05-effects.png) |

Захвачены на Colab VM (стек 144, fake-LLM) в 124×50 — типовой пользовательской широкой геометрии.

## Конфигурация

### Команды интерфейса

| Команда | Что открывает |
|---|---|
| `/settings` | хаб настроек: модель, внешний вид, MCP & Tools, группы эффектов |
| `/theme` | пикер тем с живым превью (полноэкранный манифест при ≥ 60 колонок × 24 строки, компактное превью ниже) |
| `/effects` | группа эффектов хаба настроек: spinnerRainbow, inputBorderBreath, todoProgressBar, … |
| `/context` | разбивка загруженного контекста |

### settings.yaml

Основной конфиг TUI (`~/.dsh/settings.yaml`):

- `llm-pi-ai.providers` — маршруты провайдеров (api, apiKeyEnv, baseURL, models)
- `agent-default-model` — модель по умолчанию
- `compaction-basic` — авто-компакция (`thresholdRatio`)
- `dsh-tui.retryBudgetMin` — бюджет ретраев запроса по wall-clock в минутах (`unset` = 60; `0` отключает бюджет → ванильный `maxRetries`; клампится 0..1440). Внешний env `DSH_RETRY_BUDGET_MIN` всегда главнее (`0` kill-switch)

Пример:

```yaml
llm-pi-ai:
  providers:
    bg:
      api: anthropic-messages
      apiKeyEnv: DSH_BG_API_KEY
      baseURL: https://your-relay.example
      models:
        - id: glm-5.3
cli:
  api: anthropic-messages
  apiKeyEnv: DSH_CLI_AUTH_TOKEN
  baseURL: http://localhost:8350
  models:
    - id: opus
    - id: sonnet
agent-default-model: bg/glm-5.3
```

### appearance.json

Переключатели эффектов и настройки темы:

- `animationsMode` — гейт эффектов (spinnerRainbow, inputBreathe, todoPulse и т.д.)
- `appBackground` — цвет фона (env > settings > theme)

### Переменные окружения

| Переменная | Назначение |
|---|---|
| `DSH_TUI_GEOMETRY_TRACE` | Трейс геометрии кадров (always-on); ротация 8 МБ. `=0` kill-switch, `=<file>` оверрайд пути лога |
| `DSH_TUI_SYNC_OUTPUT` | Синхронизированный вывод для терминалов с фликером |
| `DSH_RETRY_BUDGET_MIN` | Бюджет ретраев по wall-clock в минутах; перекрывает `dsh-tui.retryBudgetMin` и дефолт 60 минут (`=0` отключает бюджет → ванильный `maxRetries`) |

Секреты (`DSH_BG_API_KEY`, `DSH_CLI_AUTH_TOKEN`) живут в credentials-файле, никогда не коммитятся.

## Структура

```
deepseek_harness/
├── dsh-overrides/
│   ├── patches/              # 144 SUBSYS.FF.B .patch + PATCH-SERIES
│   ├── core-patches/         # 12 патчей на пакеты @deepseek-ai/* + manifest.conf
│   ├── themes/               # 51 сгенерированная тема (50 тем + signature.json)
│   ├── PATCH-MAP.md          # old-ID → SUBSYS.FF.B
│   └── settings/             # settings.yaml, cordis-патч-оверлеи, mcp-stderr-to-log
├── scripts/
│   ├── apply-dsh-overrides.sh       # применяет TUI-стек (--verify для I1)
│   ├── apply-dsh-core-overrides.sh  # применяет core-патчи
│   ├── build-package.sh             # вендоренная сборка dist/ (npm publish)
│   └── colab-dsh-up.sh              # деплой стека на тестовую VM
├── tests/
│   ├── colab/dsh-tui-inline.yaml # golden-сьют v14
│   └── patch-stack/test-series-apply.sh
├── tools/
│   └── dsh-fake-llm/             # сервер :8787, сценарии для TUI-тестов
├── docs/
│   ├── screenshots/              # 5 PNG поверхностей, галерея тем, demo.gif
│   └── README.ru.md              # русская документация
└── README.md
```

## Контрибьюторам

### Правила патч-стека

1. Никогда не редактировать live-файлы вне патчей (I2). Любое изменение upstream-файла — через новый или правленый `.patch`.
2. После правки патча: revert-all → apply-all (I3). Проверь `failed=0` в выводе `apply-dsh-overrides.sh`.
3. Golden-gate перед merge (I4). Сьют должен быть GREEN на тестовой VM.
4. DEP-3-шапки обязательны (I5). Каждый патч несёт `Subsystem`, `Family`, `Status` и series↔files mapping.
5. Новый патч = новая запись в `PATCH-SERIES` + маркер в `apply-dsh-overrides.sh`.

### TDD

Нетривиальная логика (ветвления, парсинг, расчёты) — сначала тест (red), потом реализация (green). Тесты живут в `tests/`. После каждого изменения — `node --check`.

### Git

- Коммит после каждого шага.
- Никогда не коммитить секреты, `.env`, токены, большие логи.
- Push в origin после волны изменений.

---

forkVersion +p144 · upstream dsh-tui 0.10.0-beta.4 · 12 подсистем SUBSYS.FF.B · 12 core-патчей
