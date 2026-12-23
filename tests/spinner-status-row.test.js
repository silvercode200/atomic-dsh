#!/usr/bin/env node
// tests/spinner-status-row.test.js — регресс на EF.08.2 (spinner-status-nowrap):
// строка рабочего спиннера остаётся ОДНОЙ строкой при включённых токенах.
//
// Контракт: `parts` содержит Box-группу токенов; обёртка статуса в Text даёт
// высоту 0 (Box внутри Text не рендерится), и весь ряд спиннера пропадает
// через 30 с ответа. Тест рендерит реальный компонент с verbose=true (токены
// форсированы) и требует высоту 2 = marginTop 1 + одна строка контента.
//
// Запуск: node --test tests/spinner-status-row.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

// React must be the exact instance the component resolves (pnpm nests it under
// the package realpath); a hoisted copy yields a different hook dispatcher and
// the component renders empty.
const requireFromTui = createRequire(`${realpathSync(TUI_BASE)}/index.js`);
const React = requireFromTui('react');

const ref = (value) => ({ current: value });

function renderSpinner(props) {
    const el = React.createElement(props.component, props);
    return props.renderToScreen(el, 120);
}

test('spinner status: токены не обнуляют ряд (height 2 = margin + строка)', async () => {
    const { renderToScreen, scanPositions } = await importTuiModule(
        'lib/types/ink/render-to-screen.js',
    );
    const { SpinnerAnimationRow } = await importTuiModule(
        'lib/types/components/Spinner/SpinnerAnimationRow.js',
    );
    const padded = {
        component: SpinnerAnimationRow,
        renderToScreen,
        mode: 'responding',
        reducedMotion: true,
        hasActiveTools: false,
        responseLengthRef: ref(4000),
        uploadTokensRef: ref(1200),
        message: 'MSGHEAD',
        messageColor: 'white',
        shimmerColor: 'white',
        loadingStartTimeRef: ref(Date.now() - 40_000),
        totalPausedMsRef: ref(0),
        pauseStartTimeRef: ref(0),
        spinnerSuffix: undefined,
        verbose: true,
        columns: 120,
        thinkingStatus: null,
    };
    const screen = renderSpinner(padded);
    assert.equal(
        screen.height,
        2,
        'ряд спиннера должен занимать marginTop(1) + одну строку; 0/1 значит статус не отрисован',
    );
    // Height 2 alone would also pass if only the message rendered — the token
    // group is the part that used to vanish, so assert its text is on screen.
    assert.ok(
        scanPositions(screen.screen, 'tokens').length > 0,
        'статус с токенами должен быть отрисован, а не поглощён Text-обёрткой',
    );
});

test('spinner status: без токенов ряд тоже виден (height 2)', async () => {
    const { renderToScreen } = await importTuiModule('lib/types/ink/render-to-screen.js');
    const { SpinnerAnimationRow } = await importTuiModule(
        'lib/types/components/Spinner/SpinnerAnimationRow.js',
    );
    const plain = {
        component: SpinnerAnimationRow,
        renderToScreen,
        mode: 'responding',
        reducedMotion: true,
        hasActiveTools: false,
        responseLengthRef: ref(0),
        uploadTokensRef: ref(0),
        message: 'MSGHEAD',
        messageColor: 'white',
        shimmerColor: 'white',
        loadingStartTimeRef: ref(Date.now()),
        totalPausedMsRef: ref(0),
        pauseStartTimeRef: ref(0),
        spinnerSuffix: undefined,
        verbose: false,
        columns: 120,
        thinkingStatus: null,
    };
    assert.equal(renderSpinner(plain).height, 2);
});
