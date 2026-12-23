#!/usr/bin/env node
// tests/th05-saturation.test.mjs — unit-тест логики патча TH.05.1
// «saturation-option» (TG-DSH-REBUILD-20260921, node 7, TH.05).
//
// Тестирует: rgbToHsl, hslToRgb, adjustSaturation — чистые функции
// преобразования цвета (RGB↔HSL + регулировка насыщенности).
// Запуск: node tests/th05-saturation.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const mod = await importTuiModule('lib/types/components/Spinner/spinnerUtils.js');
const { rgbToHsl, hslToRgb, adjustSaturation, parseRGB } = mod;
const prefs = await importTuiModule('lib/types/tuiDisplayPrefs.js');
const themeMod = await importTuiModule('lib/types/customTheme.js');
const themeJs = await importTuiModule('lib/types/theme.js');

describe('rgbToHsl → hslToRgb round-trip', () => {
    test('round-trip {r:200,g:100,b:50} — ±2 per channel', () => {
        const orig = { r: 200, g: 100, b: 50 };
        const hsl = rgbToHsl(orig.r, orig.g, orig.b);
        const back = hslToRgb(hsl.h, hsl.s, hsl.l);
        assert.ok(Math.abs(back.r - orig.r) <= 2, `r: ${back.r} vs ${orig.r}`);
        assert.ok(Math.abs(back.g - orig.g) <= 2, `g: ${back.g} vs ${orig.g}`);
        assert.ok(Math.abs(back.b - orig.b) <= 2, `b: ${back.b} vs ${orig.b}`);
    });

    test('round-trip {r:50,g:200,b:100} — ±2 per channel', () => {
        const orig = { r: 50, g: 200, b: 100 };
        const hsl = rgbToHsl(orig.r, orig.g, orig.b);
        const back = hslToRgb(hsl.h, hsl.s, hsl.l);
        assert.ok(Math.abs(back.r - orig.r) <= 2, `r: ${back.r} vs ${orig.r}`);
        assert.ok(Math.abs(back.g - orig.g) <= 2, `g: ${back.g} vs ${orig.g}`);
        assert.ok(Math.abs(back.b - orig.b) <= 2, `b: ${back.b} vs ${orig.b}`);
    });
});

describe('adjustSaturation', () => {
    test('multiplier 0.6 — chroma decreased (s_after < s_before)', () => {
        const orig = { r: 200, g: 100, b: 50 };
        const before = rgbToHsl(orig.r, orig.g, orig.b);
        const result = adjustSaturation(orig, 0.6);
        const after = rgbToHsl(result.r, result.g, result.b);
        assert.ok(after.s < before.s, `s: ${after.s} should be < ${before.s}`);
    });

    test('multiplier 1.4 — chroma increased (s_after > s_before)', () => {
        const orig = { r: 200, g: 100, b: 50 };
        const before = rgbToHsl(orig.r, orig.g, orig.b);
        const result = adjustSaturation(orig, 1.4);
        const after = rgbToHsl(result.r, result.g, result.b);
        assert.ok(after.s > before.s, `s: ${after.s} should be > ${before.s}`);
    });

    test('gray {r:128,g:128,b:128} multiplier 1.4 — identity (s=0 stays 0)', () => {
        const orig = { r: 128, g: 128, b: 128 };
        const result = adjustSaturation(orig, 1.4);
        assert.equal(result.r, orig.r);
        assert.equal(result.g, orig.g);
        assert.equal(result.b, orig.b);
    });

    test('multiplier 1.0 — identity (no change)', () => {
        const orig = { r: 200, g: 100, b: 50 };
        const result = adjustSaturation(orig, 1.0);
        assert.equal(result.r, orig.r);
        assert.equal(result.g, orig.g);
        assert.equal(result.b, orig.b);
    });
});

describe('normalizeSaturationStyle', () => {
    test('accepts the three modes verbatim', () => {
        for (const value of ['muted', 'moderate', 'vivid']) {
            assert.equal(prefs.normalizeSaturationStyle(value), value);
        }
    });

    test('junk drops to undefined', () => {
        for (const value of ['loud', '', 0, null, undefined, {}, ['muted']]) {
            assert.equal(prefs.normalizeSaturationStyle(value), undefined, `value: ${String(value)}`);
        }
    });

    test('saturationSetting schema field exists (boundary accepts the enum)', () => {
        assert.ok(prefs.saturationSetting, 'saturationSetting export missing');
        assert.equal(typeof prefs.saturationSetting.required, 'function');
    });
});

describe('buildTheme saturation application', () => {
    const spec = { base: 'dark', colors: { claude: 'rgb(200,100,50)' } };
    const chroma = color => {
        const rgb = parseRGB(color);
        assert.ok(rgb, `unparsable color ${color}`);
        return rgbToHsl(rgb.r, rgb.g, rgb.b).s;
    };

    test('moderate — identity relative to the unsalted palette', () => {
        assert.equal(themeMod.buildTheme(spec, 'moderate').claude, themeMod.buildTheme(spec).claude);
    });

    test('muted lowers claude chroma, vivid raises it', () => {
        const base = themeMod.buildTheme(spec);
        const muted = themeMod.buildTheme(spec, 'muted');
        const vivid = themeMod.buildTheme(spec, 'vivid');
        assert.ok(chroma(muted.claude) < chroma(base.claude), `muted ${chroma(muted.claude)} vs ${chroma(base.claude)}`);
        assert.ok(chroma(vivid.claude) > chroma(base.claude), `vivid ${chroma(vivid.claude)} vs ${chroma(base.claude)}`);
    });

    test('non-color values pass through untouched (dark-ansi palette)', () => {
        const plain = themeMod.buildTheme({ base: 'dark-ansi', colors: {} });
        const muted = themeMod.buildTheme({ base: 'dark-ansi', colors: {} }, 'muted');
        const ansiKeys = Object.keys(plain).filter(key => typeof plain[key] === 'string' && plain[key].startsWith('ansi:'));
        assert.ok(ansiKeys.length > 0, 'expected ansi: palette values in dark-ansi');
        for (const key of ansiKeys) {
            assert.equal(muted[key], plain[key], `ansi value changed: ${key}`);
        }
    });
});

describe('theme application — getTheme() is the live chokepoint', () => {
    const chroma = color => {
        const rgb = parseRGB(color);
        assert.ok(rgb, `unparsable color ${color}`);
        return rgbToHsl(rgb.r, rgb.g, rgb.b).s;
    };

    test('setSettingsSaturationPref drives every getTheme() palette', () => {
        themeJs.setSettingsSaturationPref(undefined);
        const base = themeJs.getTheme('dark');
        const baseLight = themeJs.getTheme('light');
        assert.equal(themeJs.getTheme('auto'), base);
        // Identity modes keep the shared palette reference (isLightThemeActive
        // relies on it) and produce no allocation.
        themeJs.setSettingsSaturationPref('moderate');
        assert.equal(themeJs.getTheme('dark'), base);
        themeJs.setSettingsSaturationPref(undefined);
        assert.equal(themeJs.getTheme('dark'), base);
        // muted/vivid rebuild the palette; chroma moves in the right direction.
        themeJs.setSettingsSaturationPref('vivid');
        const vivid = themeJs.getTheme('dark');
        const vividLight = themeJs.getTheme('light');
        assert.notEqual(vivid, base);
        assert.ok(chroma(vivid.claude) > chroma(base.claude), `vivid ${chroma(vivid.claude)} vs ${chroma(base.claude)}`);
        assert.ok(chroma(vividLight.claude) > chroma(baseLight.claude), 'vivid must reach the light palette too');
        themeJs.setSettingsSaturationPref('muted');
        const muted = themeJs.getTheme('dark');
        assert.ok(chroma(muted.claude) < chroma(base.claude), `muted ${chroma(muted.claude)} vs ${chroma(base.claude)}`);
        // Mode switch round-trips to the untouched shared palette.
        themeJs.setSettingsSaturationPref(undefined);
        assert.equal(themeJs.getTheme('dark'), base);
    });

    test('junk normalizes to unset (identity), never crashes', () => {
        themeJs.setSettingsSaturationPref(undefined);
        const base = themeJs.getTheme('dark');
        themeJs.setSettingsSaturationPref('loud');
        assert.equal(themeJs.getTheme('dark'), base);
        themeJs.setSettingsSaturationPref(42);
        assert.equal(themeJs.getTheme('dark'), base);
        themeJs.setSettingsSaturationPref(undefined);
    });

    test('runtime theme: identity modes return the resolver palette as-is', () => {
        // Pre-TH.05.1 contract: the runtime-resolver branch had no contrast
        // floor. Identity modes (unset/moderate) must keep that exact
        // reference; only muted/vivid may rebuild the palette.
        themeJs.setSettingsSaturationPref(undefined);
        const runtimePalette = { ...themeJs.getTheme('dark'), text: 'rgb(1, 1, 1)' };
        const dispose = themeJs.registerRuntimeThemeResolver(
            name => (name === 'runtime-probe' ? runtimePalette : undefined));
        try {
            assert.equal(themeJs.getTheme('runtime-probe'), runtimePalette);
            themeJs.setSettingsSaturationPref('moderate');
            assert.equal(themeJs.getTheme('runtime-probe'), runtimePalette);
            themeJs.setSettingsSaturationPref('vivid');
            const vivid = themeJs.getTheme('runtime-probe');
            assert.notEqual(vivid, runtimePalette);
            assert.ok(chroma(vivid.claude) > chroma(runtimePalette.claude), 'vivid must rebuild the runtime palette');
        } finally {
            dispose();
            themeJs.setSettingsSaturationPref(undefined);
        }
    });
});

describe('source contract — the feature is wired through every surface', () => {
    const read = rel => readFileSync(`${TUI_BASE}/${rel}`, 'utf8');

    test('schema + normalizer in tuiDisplayPrefs.js', () => {
        const src = read('lib/types/tuiDisplayPrefs.js');
        assert.match(src, /export const saturationSetting = Schema\.union\(\['muted', 'moderate', 'vivid'\]\)/);
        assert.match(src, /export function normalizeSaturationStyle\(value\)/);
        assert.match(src, /normalized\.saturation = normalizeSaturationStyle\(input\.saturation\)/);
    });

    test('hub row, demo registry, plugin boundary schema', () => {
        const hub = read('lib/types/components/hubSettings.js');
        assert.match(hub, /path: \['appearance', 'saturation'\]/);
        assert.match(hub, /demo: 'saturation'/);
        const examples = read('lib/types/components/SettingsExamples.js');
        assert.match(examples, /function SaturationExample\(\{ value \}\)/);
        assert.match(examples, /^\s+saturation: SaturationExample,$/m);
        const plugin = read('lib/types/dsh-adapter/plugin.js');
        assert.match(plugin, /saturation: saturationSetting\.required\(false\)/);
    });

    test('theme application point in customTheme.js', () => {
        const src = read('lib/types/customTheme.js');
        assert.match(src, /applySaturationToPalette/);
        assert.match(src, /export function buildTheme\(spec, saturation\)/);
    });

    test('settings apply + getTheme chokepoint (theme.js)', () => {
        const theme = read('lib/types/theme.js');
        assert.match(theme, /export function setSettingsSaturationPref\(value\)/);
        assert.match(theme, /function saturatePalette\(palette\)/);
        assert.match(theme, /function saturatedBuiltin\(name, palette\)/);
        // getTheme must route its built-in branches through the saturation
        // helper — a bare `return darkTheme;` would bypass the preference.
        assert.match(theme, /case 'dark':\s*\n\s*return saturatedBuiltin\('dark', darkTheme\);/);
        const plugin = read('lib/types/dsh-adapter/plugin.js');
        assert.match(plugin, /setSettingsSaturationPref\(normalizeSaturationStyle\(value\.appearance\?\.saturation\)\)/);
    });
});
