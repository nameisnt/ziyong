/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const readSource = relativePath => readFile(new URL(`../../${relativePath}`, import.meta.url), 'utf8');

async function loadGenerationReplayHelpers() {
  const source = (await readSource('src/util/generationReplay.ts')).replace(
    /^import .*from '@\/core\/appRegistry';$/mu,
    'const getRegisteredPhoneAppReferenceCatalog = () => ({ nodes: [] });',
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

test('resolveReplayPinnedFloorHint extracts original floor ranges for dynamic modes only', async () => {
  const { resolveReplayPinnedFloorHint, resolveDynamicFloorRangeText } = await loadGenerationReplayHelpers();

  assert.deepEqual(
    resolveReplayPinnedFloorHint({
      mode: 'all',
      messageIds: Array.from({ length: 15 }, (_, index) => index),
      ranges: [{ start: 0, end: 14 }],
    }),
    {
      originalMode: 'all',
      originalModeLabel: '全部楼层',
      pinnedRangeText: '0-14',
    },
  );

  // Supports non-contiguous hidden-floor gaps via messageIds fallback (e.g. legacy Extras records)
  assert.deepEqual(
    resolveReplayPinnedFloorHint({
      mode: 'recent',
      messageIds: [5, 6, 7, 9, 10],
    }),
    {
      originalMode: 'recent',
      originalModeLabel: '最近 N 楼',
      pinnedRangeText: '5-7, 9-10',
    },
  );

  assert.deepEqual(
    resolveReplayPinnedFloorHint({
      mode: 'latest',
      messageIds: [14],
      ranges: [{ start: 14, end: 14 }],
    }),
    {
      originalMode: 'latest',
      originalModeLabel: '最新楼层',
      pinnedRangeText: '14',
    },
  );

  // Fixed modes do not drift as chat grows, so no extra shortcut bar is shown
  assert.equal(resolveReplayPinnedFloorHint({ mode: 'range', messageIds: [0, 1], ranges: [{ start: 0, end: 1 }] }), null);
  assert.equal(resolveReplayPinnedFloorHint({ mode: 'fromStart', messageIds: [0, 14], ranges: [{ start: 0, end: 14 }] }), null);
  assert.equal(resolveReplayPinnedFloorHint({ mode: 'single', messageIds: [14], ranges: [{ start: 14, end: 14 }] }), null);
  assert.equal(resolveReplayPinnedFloorHint({ mode: 'none', messageIds: [], ranges: [] }), null);
  assert.equal(resolveReplayPinnedFloorHint(null), null);

  const visibleIds = Array.from({ length: 21 }, (_, index) => index);
  assert.equal(resolveDynamicFloorRangeText('all', visibleIds, 5), '0-20');
  assert.equal(resolveDynamicFloorRangeText('latest', visibleIds, 5), '20');
  assert.equal(resolveDynamicFloorRangeText('recent', visibleIds, 5), '16-20');
});

test('plan B keeps default dynamic mode on rewrite and wires one-click lock button across all 6 rewrite apps', async () => {
  const [panel, formPage, contentForm, theater, diary, summary, letters, forum, extras] = await Promise.all([
    readSource('src/components/GenerationPanel.vue'),
    readSource('src/components/GenerationFormPage.vue'),
    readSource('src/components/ContentGenerateForm.vue'),
    readSource('src/apps/theater/TheaterApp.vue'),
    readSource('src/apps/diary/DiaryApp.vue'),
    readSource('src/apps/summary/SummaryApp.vue'),
    readSource('src/apps/letters/LettersApp.vue'),
    readSource('src/apps/forum/ForumApp.vue'),
    readSource('src/apps/extras/ExtrasApp.vue'),
  ]);

  assert.match(panel, /pc-replay-floor-bar/u);
  assert.match(panel, /锁回原楼层/u);
  assert.match(panel, /改用当前/u);
  assert.match(panel, /toggleReplayOriginalFloors/u);
  assert.match(formPage, /:replay-source="replaySource"/u);
  assert.match(contentForm, /:replay-source="replaySource"/u);
  assert.match(theater, /:replay-source="rewriteGenerationReplay\?\.source \?\? null"/u);
  assert.match(diary, /:replay-source="rewriteDiaryReplaySource"/u);
  assert.match(summary, /:replay-source="rewriteSummaryReplaySource"/u);
  assert.match(letters, /:replay-source="rewriteLetterReplay\?\.source \?\? null"/u);
  assert.match(forum, /:replay-source="rewriteForumReplay\?\.source \?\? null"/u);
  assert.match(extras, /:replay-source="rewriteChapterReplaySource"/u);
});
