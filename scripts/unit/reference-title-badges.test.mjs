/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadBadgesModule() {
  const versionsSource = await readFile(new URL('../../src/util/contentVersions.ts', import.meta.url), 'utf8');
  const versionsCode = ts.transpileModule(versionsSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const versionsUrl = `data:text/javascript;base64,${Buffer.from(versionsCode).toString('base64')}`;

  const source = (await readFile(new URL('../../src/util/referenceTitleBadges.ts', import.meta.url), 'utf8')).replace(
    "from '@/util/contentVersions'",
    `from '${versionsUrl}'`,
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

const refExtras = { id: 'extras:b1:chapter:c1', sourcePath: ['番外', '书A'] };
const refTheater = { id: 'theater:entry:t1', sourcePath: ['小剧场', '日常'] };
const refForum = { id: 'forum:bd1:thread:th1:full', sourcePath: ['论坛', '主版', '热帖'] };
const refDiary = { id: 'diary:d1:entry:e1', sourcePath: ['日记', '主角日记'] };

test('formats cross-reference prefix badges for diary, forum, extras, and theater according to matrix', async () => {
  const mod = await loadBadgesModule();

  // Diary: extras / theater / forum + preserves 📖 for read-reaction
  assert.equal(
    mod.formatDiaryDisplayTitle({
      activeVersionId: '',
      generationRecord: { replay: { references: [refExtras] } },
      kind: 'normal',
      title: '雪夜随笔',
      versions: [],
    }),
    '📚 雪夜随笔',
  );
  assert.equal(
    mod.formatDiaryDisplayTitle({
      activeVersionId: '',
      generationRecord: { replay: { references: [refForum, refTheater, refExtras] } },
      kind: 'read-reaction',
      title: '读后感',
      versions: [],
    }),
    '📖📚🎭💬 读后感',
  );
  assert.equal(
    mod.formatDiaryDisplayTitle({
      activeVersionId: '',
      generationRecord: { replay: { references: [refDiary] } },
      kind: 'normal',
      title: '普通日记',
      versions: [],
    }),
    '普通日记',
  );

  // Forum: extras / theater only (self-referencing forum gets no badge)
  assert.equal(
    mod.formatForumDisplayTitle({
      activeVersionId: '',
      generationRecord: { replay: { references: [refExtras, refTheater, refForum] } },
      title: '震惊贴',
      versions: [],
    }),
    '📚🎭 震惊贴',
  );
  assert.equal(
    mod.formatForumDisplayTitle({
      activeVersionId: '',
      generationReplay: { references: [refForum] },
      title: '纯论坛续帖',
      versions: [],
    }),
    '纯论坛续帖',
  );

  // Extras: theater / forum only (reads both record.references and replay.references; self extras ignored)
  assert.equal(
    mod.formatExtraChapterDisplayTitle(
      {
        activeVersionId: 'v1',
        chapterNumber: 3,
        generationRecords: [],
        title: '雾中重逢',
        versions: [
          {
            id: 'v1',
            title: '雾中重逢',
            content: '正文',
            createdAt: '2026-12-28T00:00:00.000Z',
            origin: 'original',
            generationRecord: { references: [refTheater, refExtras] },
          },
        ],
      },
      { includeChapterPrefix: true },
    ),
    '🎭 第 3 章 · 雾中重逢',
  );
  assert.equal(
    mod.formatExtraChapterDisplayTitle(
      {
        activeVersionId: '',
        chapterNumber: 1,
        generationRecords: [{ replay: { references: [refForum] } }],
        title: '流言蜚语',
        versions: [],
      },
      { includeChapterPrefix: false },
    ),
    '💬 流言蜚语',
  );

  // Theater: extras / forum only (self theater ignored)
  assert.equal(
    mod.formatTheaterDisplayTitle({
      activeVersionId: '',
      generationRecord: { replay: { references: [refExtras, refForum, refTheater] } },
      title: '幕后彩蛋',
      versions: [],
    }),
    '📚💬 幕后彩蛋',
  );

  // Active version switch follows the selected version's references
  const versionedThread = {
    activeVersionId: 'v2',
    title: '版本切换帖',
    versions: [
      { id: 'v1', title: '版本切换帖', content: '', createdAt: '', origin: 'original', generationRecord: { replay: { references: [] } } },
      { id: 'v2', title: '版本切换帖', content: '', createdAt: '', origin: 'rewrite', generationRecord: { replay: { references: [refTheater] } } },
    ],
  };
  assert.equal(mod.formatForumDisplayTitle(versionedThread), '🎭 版本切换帖');
  assert.equal(
    mod.formatForumDisplayTitle(versionedThread, { generationRecord: versionedThread.versions[0].generationRecord }),
    '版本切换帖',
  );
});

test('reference picker, favorites, content sources, and all four apps wire cross-reference title badges', async () => {
  const files = await Promise.all([
    readFile(new URL('../../src/apps/builtinReferences.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/builtinFavorites.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/builtinContentSources.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/diary/DiaryBookPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/diary/DiaryEntryDetailPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/forum/ForumBoardPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/forum/ForumThreadDetailPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/extras/ExtrasBookOverviewPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/extras/ExtrasChapterDetailPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/theater/TheaterHistoryPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/theater/TheaterEntryDetailPage.vue', import.meta.url), 'utf8'),
  ]);
  for (const content of files) {
    assert.match(content, /format(?:Diary|Forum|ExtraChapter|Theater)DisplayTitle/u);
  }
});
