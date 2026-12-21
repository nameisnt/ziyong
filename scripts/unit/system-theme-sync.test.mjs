/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const readSource = relativePath => readFile(new URL(`../../${relativePath}`, import.meta.url), 'utf8');

async function loadSystemThemeModule() {
  const source = await readSource('src/util/systemTheme.ts');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

test('systemTheme detects prefers-color-scheme and notifies only on real OS transitions', async () => {
  const { detectSystemTheme, subscribeSystemTheme } = await loadSystemThemeModule();

  assert.equal(detectSystemTheme(null), null);
  assert.equal(detectSystemTheme({ matches: false }), 'light');
  assert.equal(detectSystemTheme({ matches: true }), 'dark');

  let mediaListener = null;
  let visibilityListener = null;
  const query = {
    matches: false,
    addEventListener(type, listener) {
      if (type === 'change') mediaListener = listener;
    },
    removeEventListener(type, listener) {
      if (type === 'change' && mediaListener === listener) mediaListener = null;
    },
  };
  const visibilitySource = {
    visibilityState: 'visible',
    addEventListener(type, listener) {
      if (type === 'visibilitychange') visibilityListener = listener;
    },
    removeEventListener(type, listener) {
      if (type === 'visibilitychange' && visibilityListener === listener) visibilityListener = null;
    },
  };

  const events = [];
  const stop = subscribeSystemTheme(next => events.push(next), { query, visibilitySource });

  // Returning to foreground when OS stayed light must NOT emit (preserves manual temporary toggle).
  visibilityListener();
  assert.deepEqual(events, []);

  // Real OS transition to dark emits once.
  query.matches = true;
  mediaListener({ matches: true });
  assert.deepEqual(events, ['dark']);

  // Duplicate visibility wake while still dark does not re-emit.
  visibilityListener();
  assert.deepEqual(events, ['dark']);

  // Background OS transition back to light caught on visibility wake.
  query.matches = false;
  visibilitySource.visibilityState = 'hidden';
  visibilityListener();
  assert.deepEqual(events, ['dark']);
  visibilitySource.visibilityState = 'visible';
  visibilityListener();
  assert.deepEqual(events, ['dark', 'light']);

  stop();
  assert.equal(mediaListener, null);
  assert.equal(visibilityListener, null);
});

test('followSystemTheme is wired through schema, settings store, lifecycle, and ThemeApp without blocking manual toggle', async () => {
  const [schema, store, lifecycle, themeApp] = await Promise.all([
    readSource('src/type/settings.ts'),
    readSource('src/store/settings.ts'),
    readSource('src/core/phoneLifecycle.ts'),
    readSource('src/apps/theme/ThemeApp.vue'),
  ]);

  assert.match(schema, /followSystemTheme:\s*z\.boolean\(\)\.default\(false\)/u);
  assert.match(store, /function setFollowSystemTheme\(enabled: boolean\)/u);
  assert.match(store, /function installSystemThemeSync\(\)/u);
  // Manual toggleTheme must keep followSystemTheme intact (temporary override).
  assert.match(store, /function toggleTheme\(\) \{\s*setTheme\(settings\.value\.theme === 'light' \? 'dark' : 'light'\);\s*\}/u);
  assert.match(lifecycle, /useSettingsStore\(pinia\)\.installSystemThemeSync\(\)/u);
  assert.match(themeApp, /跟随系统日夜/u);
  assert.match(themeApp, /systemThemeStatusLabel/u);
});
