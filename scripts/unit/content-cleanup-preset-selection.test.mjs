/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');

test('cleanup snapshot follows the preset that actually generated the content', async () => {
  const cleanup = await read('src/util/contentCleanup.ts');
  assert.match(cleanup, /export function captureContentCleanupSnapshot\(presetName = ''\)/u);
  assert.match(cleanup, /presetName\.trim\(\) \|\| settings\.value\.generation\.tavernPresetName\.trim\(\)/u);
  assert.match(cleanup, /getReaderProfile\(presetKey\)/u);
  assert.match(cleanup, /export function contentCleanupForPreview/u);
  assert.match(cleanup, /generationRecord\?\.replay\?\.tavernPresetName/u);
});

test('every generation adapter passes the replay preset when saving', async () => {
  for (const path of [
    'src/core/diaryGeneration.ts',
    'src/core/lettersGeneration.ts',
    'src/core/theaterGeneration.ts',
    'src/core/extrasGeneration.ts',
    'src/core/forumGeneration.ts',
    'src/core/summaryGeneration.ts',
  ]) {
    const source = await read(path);
    assert.match(source, /captureContentCleanupSnapshot\(context\.replay\.tavernPresetName\)/u, path);
  }
});

test('every preview save resolves cleanup through the preview record', async () => {
  for (const path of [
    'src/apps/diary/DiaryApp.vue',
    'src/apps/letters/LettersApp.vue',
    'src/apps/theater/TheaterApp.vue',
    'src/apps/summary/SummaryApp.vue',
    'src/apps/forum/useForumPreviewSession.ts',
    'src/apps/extras/useExtrasChapterPreviewSession.ts',
  ]) {
    const source = await read(path);
    assert.match(source, /contentCleanupForPreview\(preview\)/u, path);
  }
});

test('stores accept an explicit cleanup snapshot for new versions', async () => {
  for (const path of [
    'src/store/diary.ts',
    'src/store/letters.ts',
    'src/store/theater.ts',
    'src/store/extras.ts',
    'src/store/forum.ts',
    'src/store/summary.ts',
  ]) {
    const source = await read(path);
    assert.match(source, /input\.cleanup \?\? captureContentCleanupSnapshot\(\)/u, path);
    assert.match(source, /cleanup\?: ContentCleanupSnapshot/u, path);
  }
});
