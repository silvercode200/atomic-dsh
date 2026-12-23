#!/usr/bin/env node
// tests/settings-hub.test.js — unit-тесты патча 46 «settings-hub» (узел 1
// TG-DSH-HUB-SETTINGS-20260918): хаб кастомизации живёт ВНУТРИ нативного
// /settings (секции через tuiSettingsSections-seam, seam расширен custom
// demo-рядами), мёртвые ключи заwiredены (тема → theme-цепочка /theme,
// спиннеры → channel.setSpinnerPrefs, ctxBarMode → statusBar.ctxBarMode),
// /effects — алиас, открывающий /settings на группе Эффекты.
//
// КОНТРАКТ (TDD red):
//   1. hubSections: каждая секция хаба {id, title, group} → группа /settings
//      (effects→hub-effects, statusrow→status-bar, appearance→hub-appearance,
//      theme→hub-theme, border→hub-border, spinner→hub-spinner,
//      progress→hub-progress);
//   2. hubSettings.js: hubSettingsSectionParts() (группы+поля секции),
//      HubCustomRow, HUB_FIELD_DEMOS, writeDshSettings (host-write с retry
//      на SETTINGS_CONFLICT), cycleStyle;
//   3. plugin.js: регистрация dsh-tui растянута хаб-частями; applyAppearance
//      больше НЕ читает appearance.json-слой хаба (effects.json остаётся);
//   4. Chat.js: /effects открывает /settings (алиас + прыжки по секциям),
//      оверлей kind 'effects' и CustomizationHub удалены;
//   5. ThemeProvider: useTheme() возвращает [theme, setTheme, previewTheme,
//      revertTheme] — 4 элемента (латентный баг патча 37: Chat
//      деструктурировал 4 из 2-элементного массива);
//   6. EffectsPanel: EffectDemo экспортирован (демо эффектов переиспользуются);
//   7. Settings.js: custom-поля рендерятся HubCustomRow (form их не видит),
//      demo-ряды под сфокусированным полем, initialGroup-проп;
//   8. CustomizationHub.js удалён (модуль больше не существует).
// Запуск: node --test tests/settings-hub.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const live = (rel) => readFileSync(realpathSync(`${TUI_BASE}/${rel}`), 'utf8');

// --- 1. реестр секций → группы /settings ---------------------------------------
test('HUB_SECTIONS: каждая секция несёт группу /settings ({id, title, group})', async () => {
    const hub = await importTuiModule('lib/types/hubSections.js');
    assert.ok(Array.isArray(hub.HUB_SECTIONS));
    assert.ok(hub.HUB_SECTIONS.length >= 6, `${hub.HUB_SECTIONS.length}`);
    const expected = {
        appearance: 'hub-appearance',
        effects: 'hub-effects',
        theme: 'hub-theme',
        border: 'hub-border',
        spinner: 'hub-spinner',
        statusrow: 'status-bar',
        progress: 'hub-progress',
    };
    for (const section of hub.HUB_SECTIONS) {
        assert.ok(typeof section.id === 'string' && section.id.length > 0, 'id');
        assert.ok(typeof section.title === 'string' && section.title.length > 0, `title ${section.id}`);
        assert.ok(typeof section.group === 'string' && section.group.length > 0, `group ${section.id}`);
    }
    for (const [id, group] of Object.entries(expected)) {
        const hit = hub.HUB_SECTIONS.find(s => s.id === id);
        assert.ok(hit !== undefined, `нет секции ${id}`);
        assert.strictEqual(hit.group, group, `${id}.group`);
    }
    assert.ok(typeof hub.hubSectionById === 'function');
    assert.strictEqual(hub.hubSectionById('effects')?.group, 'hub-effects');
});

// --- 2. hubSettings.js: модуль, экспорты, поведение ----------------------------
test('hubSettings.js: модуль существует с контрактом (parts/rows/demos/write/cycle)', async () => {
    const hubSettings = await importTuiModule('lib/types/components/hubSettings.js');
    assert.ok(typeof hubSettings.hubSettingsSectionParts === 'function', 'hubSettingsSectionParts');
    assert.ok(typeof hubSettings.HubCustomEntry === 'function', 'HubCustomEntry (ряд + демо одним компонентом)');
    assert.ok(hubSettings.HUB_FIELD_DEMOS !== null && typeof hubSettings.HUB_FIELD_DEMOS === 'object', 'HUB_FIELD_DEMOS');
    assert.ok(typeof hubSettings.writeDshSettings === 'function', 'writeDshSettings');
    assert.ok(typeof hubSettings.cycleStyle === 'function', 'cycleStyle');
});

test('hubSettingsSectionParts: 6 хаб-групп + поля (powerline/animations/theme/inputBorder/spinner/effects/ctxBarMode)', async () => {
    const hubSettings = await importTuiModule('lib/types/components/hubSettings.js');
    const parts = hubSettings.hubSettingsSectionParts();
    const groupIds = parts.groups.map(g => g.id);
    for (const id of ['hub-appearance', 'hub-effects', 'hub-theme', 'hub-border', 'hub-spinner', 'hub-progress']) {
        assert.ok(groupIds.includes(id), `группа ${id}`);
    }
    const paths = parts.fields.map(f => f.path.join('.'));
    // Оформление: powerline/background/animations (настройки, live через watch).
    for (const p of ['appearance.powerline', 'appearance.background', 'appearance.animations']) {
        assert.ok(paths.includes(p), `поле ${p}`);
    }
    // Рамка: inputBorder.
    assert.ok(paths.includes('appearance.inputBorder'), 'поле appearance.inputBorder');
    // Статус-ряд (группа status-bar): ctxBarMode (мёртвый ключ → statusBar),
    // cwdMode, спарклайны (переиспользуют effectEnabled, НЕ дубли гейтов).
    for (const p of ['statusBar.ctxBarMode', 'appearance.cwdMode']) {
        assert.ok(paths.includes(p), `поле ${p}`);
    }
    // Спиннеры и тема — custom-ряды (live-применение вне формы).
    const customFields = parts.fields.filter(f => f.kind === 'custom');
    const customPaths = customFields.map(f => f.path.join('.'));
    assert.ok(customPaths.includes('spinner.main'), 'custom spinner.main');
    assert.ok(customPaths.includes('spinner.subagent'), 'custom spinner.subagent');
    assert.ok(customPaths.includes('spinner.toolCard'), 'custom spinner.toolCard');
    assert.ok(customPaths.includes('hub.theme'), 'custom hub.theme');
    // Эффекты — custom-ряды по ключам реестра (тумблер пишет effects.<key> +
    // animations=custom одним write — семантика effectEnabled не меняется).
    const { EFFECT_KEYS } = await importTuiModule('lib/types/animationsMode.js');
    for (const key of EFFECT_KEYS) {
        assert.ok(customPaths.includes(`hub.effect.${key}`), `custom эффект ${key}`);
    }
    // Демо: у каждого оформительского поля есть demo-ид (live-демо в /settings).
    // HB.11.1: hub.showExamples — исключение: это сам гейт примеров, его
    // собственное демо пряталось бы за собой (рекурсия); чип-значения хватит.
    for (const field of parts.fields) {
        if (field.kind === 'custom') {
            assert.ok(field.custom !== null && typeof field.custom === 'object', `custom-описатель ${field.path.join('.')}`);
            assert.ok(typeof field.custom.type === 'string', `custom.type ${field.path.join('.')}`);
        }
        else if (field.path.join('.') !== 'hub.showExamples') {
            assert.ok(typeof field.demo === 'string' && field.demo.length > 0, `demo ${field.path.join('.')}`);
        }
    }
    // ctxBarMode — select с тремя режимами (ключ statusBar, не appearance).
    const ctxBar = parts.fields.find(f => f.path.join('.') === 'statusBar.ctxBarMode');
    assert.strictEqual(ctxBar.kind, 'select');
    assert.deepEqual(ctxBar.options.map(o => o.value), ['full', 'narrow', 'percent-only']);
});

test('writeDshSettings: пишет ops; на SETTINGS_CONFLICT — один retry со свежей ревизией', async () => {
    const hubSettings = await importTuiModule('lib/types/components/hubSettings.js');
    const written = [];
    let conflictOnce = true;
    const revisions = [{ ns: 'dsh-tui', revision: 7 }];
    const host = {
        listNamespaces: () => revisions,
        write: async (ns, ops, revision) => {
            if (conflictOnce) {
                conflictOnce = false;
                const err = new Error('conflict');
                err.code = 'SETTINGS_CONFLICT';
                throw err;
            }
            written.push({ ns, ops, revision });
        },
    };
    const channel = { settingsHost: () => host };
    const ok = await hubSettings.writeDshSettings(channel, [{ op: 'set', path: ['spinner', 'main'], value: 'dots' }]);
    assert.strictEqual(ok, true);
    assert.strictEqual(written.length, 1, 'после конфликта — retry');
    assert.strictEqual(written[0].revision, 7, 'retry со свежей ревизией');
    assert.deepEqual(written[0].ops, [{ op: 'set', path: ['spinner', 'main'], value: 'dots' }]);
    // Полный отказ (не-конфликтная ошибка) — false, без retry.
    const host2 = {
        listNamespaces: () => revisions,
        write: async () => { throw new Error('boom'); },
    };
    const ok2 = await hubSettings.writeDshSettings({ settingsHost: () => host2 }, [{ op: 'set', path: ['x'], value: 1 }]);
    assert.strictEqual(ok2, false);
});

test('cycleStyle: цикл по каталогу с пустым стилем (встроенный) в списке', async () => {
    const hubSettings = await importTuiModule('lib/types/components/hubSettings.js');
    const { SPINNER_NAMES } = await importTuiModule('lib/types/spinnerCatalog.js');
    const list = ['', ...SPINNER_NAMES];
    assert.strictEqual(hubSettings.cycleStyle('dots', 1, list), 'dots2');
    assert.strictEqual(hubSettings.cycleStyle(list[list.length - 1], 1, list), '');
    assert.strictEqual(hubSettings.cycleStyle('', -1, list), list[list.length - 1]);
    // Неизвестное текущее значение → первый элемент.
    assert.strictEqual(hubSettings.cycleStyle('nope', 1, list), list[1]);
});

// --- 3. plugin.js: регистрация + applyAppearance --------------------------------
test('plugin.js: хаб-части в регистрации dsh-tui; appearance.json-слой убран, effects.json жив', async () => {
    const src = live('lib/types/dsh-adapter/plugin.js');
    assert.ok(src.includes('hubSettingsSectionParts'), 'регистрация растянута хаб-частями');
    assert.ok(src.includes('...hubParts.groups,'), 'группы хаба спредятся в регистрацию');
    assert.ok(src.includes('...hubParts.fields,'), 'поля хаба спредятся в регистрацию');
    // Мёртвый appearance.json-слой (патч 44) убран из applyAppearance...
    assert.ok(!src.includes('mergeAppearanceOver(settingsAppearance'), 'appearance.json не мерджится поверх settings');
    // ...но effects.json (патч 38) продолжает жить поверх appearance.effects.
    assert.ok(src.includes('readEffectsPref()'), 'effects.json-слой сохранён');
});

// --- 4. Chat.js: /effects — алиас в /settings ------------------------------------
test('Chat.js: /effects открывает /settings на группе; оверлей effects и CustomizationHub удалены', async () => {
    const src = live('lib/types/screens/Chat.js');
    assert.ok(!src.includes("overlay: { kind: 'effects'"), 'нет dispatch effects-оверлея');
    assert.ok(!src.includes("from '../components/CustomizationHub.js'"), 'CustomizationHub не импортируется');
    assert.ok(!src.includes('jsx(CustomizationHub'), 'CustomizationHub не рендерится');
    // Код-использование удалено (в комментариях имена могут упоминаться).
    assert.ok(!src.includes('hubEnterAction('), 'hubEnterAction не вызывается');
    assert.ok(!/\bHUB_SECTION_COUNT\b(?!,)/.test(src.split('// dsh-overrides 46:')[0]) || !/\bconst HUB_SECTION_COUNT\b/.test(src), 'HUB_SECTION_COUNT не определяется и не читается в коде');
    // Алиас: /effects → setSettingsOpen + группа Эффекты.
    const effectsCase = src.slice(src.indexOf("case 'effects':"), src.indexOf("case 'color':"));
    assert.ok(effectsCase.includes('setSettingsOpen(true)'), 'алиас открывает /settings');
    assert.ok(effectsCase.includes('hub-effects') || effectsCase.includes('hubSectionById'), 'прыжок через реестр секций');
    // Настройки: Settings получает initialGroup.
    assert.ok(src.includes('initialGroup'), 'Settings маунтится с initialGroup');
});

// --- 5. ThemeProvider: useTheme отдаёт 4 элемента --------------------------------
test('ThemeProvider: useTheme возвращает [theme, setTheme, previewTheme, revertTheme]', async () => {
    const src = live('lib/types/components/design-system/ThemeProvider.js');
    assert.ok(src.includes('return [theme, setTheme, previewTheme, revertTheme];'), 'useTheme — 4 элемента (фикс патча 37)');
});

// --- 6. EffectsPanel: EffectDemo экспортирован -----------------------------------
test('EffectsPanel: EffectDemo экспортирован для переиспользования в /settings', async () => {
    const panel = await importTuiModule('lib/types/components/EffectsPanel.js');
    assert.ok(typeof panel.EffectDemo === 'function', 'EffectDemo export');
});

// --- 7. Settings.js: custom-поля + demo-ряды + initialGroup ----------------------
test('Settings.js: seam расширен — custom-ряды, demo-ряды, initialGroup', async () => {
    const src = live('lib/types/screens/Settings.js');
    assert.ok(src.includes("kind !== 'custom'"), 'форма не получает custom-поля');
    assert.ok(src.includes('HubCustomEntry'), 'custom-поля рендерятся HubCustomEntry');
    assert.ok(src.includes('HUB_FIELD_DEMOS'), 'demo-реестр подключён');
    assert.ok(src.includes('initialGroup'), 'initialGroup-проп');
    assert.ok(src.includes("field.kind === 'custom'"), 'activateEntry игнорирует custom (клавиши — внутри ряда)');
});

// --- 8. CustomizationHub.js удалён ------------------------------------------------
test('CustomizationHub.js: модль удалён (хаб переехал в /settings)', async () => {
    await assert.rejects(() => importTuiModule('lib/types/components/CustomizationHub.js'), /Cannot find|ERR_MODULE/, 'файл должен быть удалён');
});

// --- 9. Мёртвый ключ appearance.ctxBarMode больше не пишется ----------------------
test('хаб больше не пишет мёртвый appearance.ctxBarMode (только statusBar.ctxBarMode)', async () => {
    const hubSettings = await importTuiModule('lib/types/components/hubSettings.js');
    const parts = hubSettings.hubSettingsSectionParts();
    const paths = parts.fields.map(f => f.path.join('.'));
    assert.ok(!paths.includes('appearance.ctxBarMode'), 'мёртвого ключа нет');
    assert.ok(paths.includes('statusBar.ctxBarMode'), 'живой ключ statusBar.ctxBarMode');
});

// ═══ HB.11.1 — DSH-SETTINGS-SPLIT (TG-DSH-WAVE3-20261103, node #6):
// две команды /settings-appearance + /settings-system, поле section у групп
// хаба, тумблер hub.showExamples (default true) гейтит demo И hint. ═════════

// --- 10. LOCAL_COMMANDS: обе команды зарегистрированы ---------------------------
test('HB.11.1(a): /settings-appearance и /settings-system в LOCAL_COMMANDS', async () => {
    const commands = await importTuiModule('lib/types/commands.js');
    const names = commands.LOCAL_COMMANDS.map(c => c.name);
    assert.ok(names.indexOf('settings-appearance') >= 0, 'settings-appearance в LOCAL_COMMANDS');
    assert.ok(names.indexOf('settings-system') >= 0, 'settings-system в LOCAL_COMMANDS');
    // /settings остаётся (алиас-меню, НЕ ломаем).
    assert.ok(names.indexOf('settings') >= 0, '/settings сохранён');
    // Дефолтные описания на месте (i18n через cmd-desc-<name> подхватит позже).
    for (const name of ['settings-appearance', 'settings-system']) {
        const cmd = commands.LOCAL_COMMANDS.find(c => c.name === name);
        assert.ok(typeof cmd.description === 'string' && cmd.description.length > 0, `${name}.description`);
    }
    // Дефис в имени не ломает разбор: parseCommandName принимает [a-z0-9_-]*.
    const parsed = commands.parseCommandName('/settings-appearance');
    assert.strictEqual(parsed?.name, 'settings-appearance');
    assert.strictEqual(commands.parseCommandName('/settings-system')?.name, 'settings-system');
});

// --- 11. section у групп хаба: appearance | system -------------------------------
test('HB.11.1(b): группы хаба несут section (appearance|system), раскладка по спеке', async () => {
    const hubSettings = await importTuiModule('lib/types/components/hubSettings.js');
    const parts = hubSettings.hubSettingsSectionParts();
    const byId = new Map(parts.groups.map(g => [g.id, g]));
    const expected = {
        'hub-appearance': 'appearance',
        'hub-effects': 'appearance',
        'hub-theme': 'appearance',
        'hub-border': 'appearance',
        'hub-spinner': 'appearance',
        'hub-progress': 'appearance',
        // Статус-ряд — нативная группа; её section задаёт plugin.js-регистрация.
        'hub-lazy': 'system',
    };
    for (const [id, section] of Object.entries(expected)) {
        const group = byId.get(id);
        assert.ok(group !== undefined, `группа ${id}`);
        assert.strictEqual(group.section, section, `${id}.section`);
    }
    // У КАЖДОЙ хаб-группы поле section есть (Settings.js фильтрует по нему).
    for (const group of parts.groups) {
        assert.ok(group.section === 'appearance' || group.section === 'system', `${group.id}.section ∈ {appearance,system}`);
    }
});

// --- 12. тумблер hub.showExamples: поле, default, гейт в Settings.js -------------
test('HB.11.1(c): hub.showExamples — boolean-поле в наборе + гейт demo/hint в Settings.js', async () => {
    const hubSettings = await importTuiModule('lib/types/components/hubSettings.js');
    const parts = hubSettings.hubSettingsSectionParts();
    const toggle = parts.fields.find(f => f.path.join('.') === 'hub.showExamples');
    assert.ok(toggle !== undefined, 'поле hub.showExamples');
    assert.strictEqual(toggle.kind, 'boolean', 'kind boolean');
    assert.strictEqual(toggle.group, 'hub-appearance', 'живёт в группе hub-appearance');
    assert.ok(typeof toggle.hint === 'string' && toggle.hint.length > 0, 'hint');

    // Settings.js: гейт demo-рядов и hint-строки читает значение через форму.
    const src = live('lib/types/screens/Settings.js');
    assert.ok(src.includes("'showExamples'") || src.includes('showExamples'), 'Settings.js знает ключ showExamples');
    // demoLines гейтится один раз (обе ветки: custom и plain читают флаг).
    const demoLinesHits = src.match(/showExamples/g) ?? [];
    assert.ok(demoLinesHits.length >= 3, `showExamples упомянут в demo-ветках и hint: ${demoLinesHits.length}`);

    // Поведенческая проверка гейта на реальной функции-резолвере.
    assert.ok(typeof hubSettings.hubExamplesEnabled === 'function', 'hubExamplesEnabled экспортирован');
    assert.strictEqual(hubSettings.hubExamplesEnabled({ showExamples: 'false' }), false);
    assert.strictEqual(hubSettings.hubExamplesEnabled({ showExamples: 'true' }), true);
    assert.strictEqual(hubSettings.hubExamplesEnabled({}), true, 'default true');
    assert.strictEqual(hubSettings.hubExamplesEnabled(undefined), true, 'неизвестно — true');
});

// --- 13. section-фильтр в Settings.js --------------------------------------------
test('HB.11.1(d): Settings.js фильтрует группы по section при заданном section-пропе', async () => {
    const src = live('lib/types/screens/Settings.js');
    // Проп объявлен и учтён в списке групп.
    assert.ok(src.includes('section'), 'Settings.js принимает section');
    assert.ok(/section\s*=\s*null/.test(src) || /section\s*=\s*undefined/.test(src), 'section default null/undefined');
    // Фильтр групп по индексу секций.
    assert.ok(src.includes('HUB_GROUP_SECTION'), 'карта групп→секция (HUB_GROUP_SECTION) из hubSections.js');
    const hubSections = await importTuiModule('lib/types/hubSections.js');
    assert.ok(hubSections.HUB_GROUP_SECTION !== undefined, 'HUB_GROUP_SECTION экспортирован из hubSections.js');
    assert.strictEqual(hubSections.HUB_GROUP_SECTION['hub-appearance'], 'appearance');
    assert.strictEqual(hubSections.HUB_GROUP_SECTION['hub-lazy'], 'system');
    assert.strictEqual(hubSections.HUB_GROUP_SECTION['status-bar'], 'system');
});

// --- 14. Chat.js: case-ветки новых команд ----------------------------------------
test('HB.11.1(e): Chat.js диспатчит /settings-appearance и /settings-system', async () => {
    const src = live('lib/types/screens/Chat.js');
    const apIdx = src.indexOf("case 'settings-appearance':");
    const sysIdx = src.indexOf("case 'settings-system':");
    assert.ok(apIdx > 0, "case 'settings-appearance' в Chat.js");
    assert.ok(sysIdx > 0, "case 'settings-system' в Chat.js");
    const apCase = src.slice(apIdx, sysIdx > apIdx ? sysIdx : apIdx + 400);
    assert.ok(apCase.includes('setSettingsOpen(true)'), 'appearance-ветка открывает /settings');
    const sysCaseEnd = src.indexOf('case ', sysIdx + 30);
    const sysCase = src.slice(sysIdx, sysCaseEnd > sysIdx ? sysCaseEnd : sysIdx + 400);
    assert.ok(sysCase.includes('setSettingsOpen(true)'), 'system-ветка открывает /settings');
    // Обе ветки ставят section до открытия экрана.
    assert.ok(apCase.includes('setSettingsSection'), 'appearance-ветка ставит section');
    assert.ok(sysCase.includes('setSettingsSection'), 'system-ветка ставит section');
    // Settings получает section-проп.
    assert.ok(src.includes('section={settingsSection}') || /section:\s*settingsSection/.test(src), 'section прокинут в Settings');
    // Сброс при закрытии (Ф4-правило: закрытие снимает entry-состояние).
    const closeIdx = src.indexOf('setSettingsEntryGroup(null)');
    assert.ok(closeIdx > 0, 'закрытие сбрасывает entry');
    assert.ok(src.slice(Math.max(0, closeIdx - 400), closeIdx + 400).includes('setSettingsSection(null)'), 'закрытие сбрасывает section');
});

// --- 15. A10 (TG-DSH-BUGS-P2-20261221): мёртвые в inline тумблеры ---------------
test('A10: supplemental-тумблеры без inline-консьюмера скрыты в inline, fullscreen — видны', async () => {
    const hubSettings = await importTuiModule('lib/types/components/hubSettings.js');
    // Канон STATUS-BAR §3: мёртвые в inline тумблеры помечены и спрятаны.
    assert.ok(typeof hubSettings.inlineDeadField === 'function', 'inlineDeadField экспортирован');
    assert.ok(Array.isArray(hubSettings.INLINE_DEAD_FIELD_PATHS), 'INLINE_DEAD_FIELD_PATHS экспортирован');
    assert.strictEqual(hubSettings.inlineDeadField({ path: ['statusBar', 'trajectory'] }), true, 'trajectory мёртв в inline');
    assert.strictEqual(hubSettings.inlineDeadField({ path: ['statusBar', 'shortcutHint'] }), true, 'shortcutHint мёртв в inline');
    // activity НЕ скрыт: с EF.09.1 он свапается в единственный статус-ряд и в inline.
    assert.strictEqual(hubSettings.inlineDeadField({ path: ['statusBar', 'activity'] }), false, 'activity жив в inline (row-swap EF.09.1)');
    assert.strictEqual(hubSettings.inlineDeadField({ path: ['statusBar', 'timer'] }), false, 'прочие поля не тронуты');
    assert.strictEqual(hubSettings.inlineDeadField(null), false, 'null безопасен');
    assert.strictEqual(hubSettings.inlineDeadField({}), false, 'без path — не мёртвое');

    const src = live('lib/types/screens/Settings.js');
    assert.ok(src.includes('inlineDeadField'), 'Settings.js использует inlineDeadField');
    assert.ok(/fullscreen\s*=\s*true/.test(src), 'Settings: fullscreen default true — неизвестный режим не прячет строки');
    assert.ok(src.includes('fullscreen !== true && inlineDeadField(field)'), 'гейт: скрытие только при явном inline');
    // Оба места (focusable и отрисовка группы) фильтруют одинаково.
    const filterHits = src.match(/field\.group === activeGroupSpec\.id && !deadInInline\(field\)/g) ?? [];
    assert.strictEqual(filterHits.length, 2, `фильтр в focusable и в entries: ${filterHits.length}`);
    // Chat прокидывает живой layout-флаг в экран настроек.
    const chat = live('lib/types/screens/Chat.js');
    const settingsAt = chat.indexOf('_jsx(Settings,');
    assert.ok(settingsAt > 0, 'Chat рендерит Settings');
    assert.ok(/fullscreen:\s*fullscreen/.test(chat.slice(settingsAt, settingsAt + 500)), 'fullscreen прокинут в Settings');
});
