/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [viteConfigSource, readerShellSource, customAppSource, profilesAppSource, forumAppSource] = await Promise.all([
  readFile(new URL('../../vite.config.ts', import.meta.url), 'utf8'),
  readFile(new URL('../../src/components/ReaderDetailShell.vue', import.meta.url), 'utf8'),
  readFile(new URL('../../src/apps/app-builder/CustomAppHost.vue', import.meta.url), 'utf8'),
  readFile(new URL('../../src/apps/profiles/ProfilesApp.vue', import.meta.url), 'utf8'),
  readFile(new URL('../../src/apps/forum/ForumApp.vue', import.meta.url), 'utf8'),
]);

test('lazy component CSS chunks use content-hashed filenames while entry index.css stays stable', () => {
  assert.match(viteConfigSource, /fileName !== 'index\.css'/u);
  assert.match(viteConfigSource, /fileName !== 'visual-harness\.css'/u);
  assert.match(viteConfigSource, /return '\[name\]\.\[hash\]\.chunk\.\[ext\]'/u);
});

test('ReaderDetailShell ignores external page text selection, tolerates tap micro-jitter on touchmove, and uses visible height for tap zone', () => {
  assert.match(readerShellSource, /shell\.contains\(anchor\)/u);
  assert.match(readerShellSource, /@touchmove\.passive="handleReaderTouchMove"/u);
  assert.match(readerShellSource, /if \(readerTap\.pointerId !== -1 && !readerTap\.moved\) return;/u);
  assert.match(readerShellSource, /const visibleHeight = visibleBottom - visibleTop;/u);
  assert.match(readerShellSource, /async function scrollContentToBottom\(\)/u);
});

test('all detail page hosts constrain ReaderDetailShell height and wire top/bottom footer actions', () => {
  assert.match(customAppSource, /class="pc-custom-app pc-app-fill"/u);
  assert.match(customAppSource, /\.pc-custom-detail-page\s*\{[\s\S]*height:\s*100%;[\s\S]*min-height:\s*0;/u);
  assert.match(forumAppSource, /class="pc-forum-app pc-app-fill"/u);
  assert.match(profilesAppSource, /@bottom="scrollRowDetailToBottom\(\)"/u);
  assert.match(profilesAppSource, /@top="scrollRowDetailToTop\(\)"/u);
});
