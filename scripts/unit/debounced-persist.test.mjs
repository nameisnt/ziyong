/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadDebouncedPersist() {
  const source = await readFile(new URL('../../src/util/debouncedPersist.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

test('createDebouncedPersist coalesces rapid mutations and flushes synchronously on demand', async () => {
  const { createDebouncedPersist, flushPendingSettingsPersists } = await loadDebouncedPersist();

  let calls = 0;
  let lastValue = 0;
  let current = 0;
  const ctrl = createDebouncedPersist(() => {
    calls += 1;
    lastValue = current;
  }, 40);

  for (let i = 1; i <= 10; i += 1) {
    current = i;
    ctrl.schedule();
  }
  assert.equal(calls, 0);

  // Global flush immediately commits latest value once
  flushPendingSettingsPersists();
  assert.equal(calls, 1);
  assert.equal(lastValue, 10);

  // Flushing again when nothing is pending is a no-op
  flushPendingSettingsPersists();
  assert.equal(calls, 1);

  // Timer-based coalescing fires once after delay
  current = 20;
  ctrl.schedule();
  current = 21;
  ctrl.schedule();
  await new Promise(resolve => setTimeout(resolve, 75));
  assert.equal(calls, 2);
  assert.equal(lastValue, 21);

  // Cancel drops pending write
  current = 99;
  ctrl.schedule();
  ctrl.cancel();
  await new Promise(resolve => setTimeout(resolve, 75));
  assert.equal(calls, 2);

  ctrl.dispose();
});

test('all deep-watched settings stores and preview drafts coalesce writes via createDebouncedPersist', async () => {
  const storePaths = [
    'src/store/settings.ts',
    'src/store/prompts.ts',
    'src/store/bagu.ts',
    'src/store/reader.ts',
    'src/store/mvuModifier.ts',
    'src/apps/card-writer/store.ts',
    'src/apps/chat-insert/store.ts',
    'src/apps/content-converter/store.ts',
    'src/apps/entry-library/store.ts',
    'src/apps/worldbook-link/store.ts',
    'src/apps/regex-display/store.ts',
    'src/apps/status-display/store.ts',
    'src/apps/preset-link/store.ts',
    'src/util/previewDrafts.ts',
  ];

  for (const relativePath of storePaths) {
    const source = await readFile(new URL(`../../${relativePath}`, import.meta.url), 'utf8');
    assert.match(source, /createDebouncedPersist\(/u, `${relativePath} should use createDebouncedPersist`);
    assert.match(source, /\.schedule\(\)/u, `${relativePath} should schedule debounced persist`);
  }
});

test('global DOM observers and viewport listeners avoid permanent subtree/layout jank', async () => {
  const [appSource, launcherSource, selectOverlaySource, floatingBallSource] = await Promise.all([
    readFile(new URL('../../src/App.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/core/nativeLauncher.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/components/SearchableSelectOverlay.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/components/FloatingBall.vue', import.meta.url), 'utf8'),
  ]);

  assert.match(appSource, /observeMenuContainer\(menu, false\)/u);
  assert.match(appSource, /scheduleTeleportTargetSync/u);
  assert.match(launcherSource, /launcher\.style\.display === 'none'/u);
  assert.match(launcherSource, /window\.requestAnimationFrame\(applyPosition\)/u);
  assert.match(launcherSource, /addEventListener\('scroll', syncPosition, \{ passive: true \}\)/u);
  assert.match(selectOverlaySource, /addEventListener\('scroll', requestPositionUpdate, \{ capture: true, passive: true \}\)/u);
  assert.match(floatingBallSource, /\.pc-float-ball\.is-snapping\s*\{/u);
  assert.match(floatingBallSource, /will-change:\s*transform,\s*opacity/u);
});
