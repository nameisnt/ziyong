/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadTsModule(relativePath, replacements = {}) {
  let source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  for (const [specifier, target] of Object.entries(replacements)) {
    source = source.replaceAll(`'${specifier}'`, `'${target}'`);
    source = source.replaceAll(`"${specifier}"`, `"${target}"`);
  }
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const encoded = Buffer.from(transpiled, 'utf8').toString('base64');
  return import(`data:text/javascript;base64,${encoded}`);
}

const emptyStubUrl = `data:text/javascript;base64,${Buffer.from('export default {};', 'utf8').toString('base64')}`;

const pickerHelpers = await loadTsModule('../../src/components/referencePickerHelpers.ts', {
  '@/core/appRegistry': emptyStubUrl,
  '@/util/references': emptyStubUrl,
});

const storeStubUrl = `data:text/javascript;base64,${Buffer.from(
  `export function useDiaryStore() { return { getEntry: () => null }; }
export function useExtrasStore() { return { getChapter: () => null }; }
export function useForumStore() { return { getThread: () => null }; }
export function useLettersStore() { return { getEntry: () => null }; }
export function usePhoneStore() { return {}; }
export function useSummaryStore() { return { getEntry: () => null }; }
export function useTheaterStore() { return { getEntry: () => null }; }`,
  'utf8',
).toString('base64')}`;

const referenceNav = await loadTsModule('../../src/util/referenceNavigation.ts', {
  '@/components/referencePickerHelpers': `data:text/javascript;base64,${Buffer.from(
    'export function formatSelectedReferenceTitle(item) { return item.title; }',
    'utf8',
  ).toString('base64')}`,
  '@/store/diary': storeStubUrl,
  '@/store/extras': storeStubUrl,
  '@/store/forum': storeStubUrl,
  '@/store/letters': storeStubUrl,
  '@/store/phone': storeStubUrl,
  '@/store/summary': storeStubUrl,
  '@/store/theater': storeStubUrl,
  '@/type/forum': emptyStubUrl,
  '@/type/generation': emptyStubUrl,
  '@/util/generationReplay': `data:text/javascript;base64,${Buffer.from(
    'export function resolveSavedGenerationReferences(refs) { return refs; }',
    'utf8',
  ).toString('base64')}`,
});

const homeSearchStub = `data:text/javascript;base64,${Buffer.from(
  `export function useDiaryStore() { return { books: [] }; }
export function useExtrasStore() { return { books: [] }; }
export function resolveExtraTypeName() { return ''; }
export function useForumStore() { return { boards: [] }; }
export function useLettersStore() { return { books: [] }; }
export function usePromptStore() { return { getTypePrompt: () => undefined }; }
export function useSummaryStore() { return { books: [] }; }
export function useTheaterStore() { return { entries: [] }; }
export function resolveTheaterTypeName() { return ''; }
export function formatDiaryDisplayTitle(e) { return e.title; }
export function formatExtraChapterDisplayTitle(c) { return c.title; }
export function formatForumDisplayTitle(t) { return t.title; }
export function formatTheaterDisplayTitle(e) { return e.title; }`,
  'utf8',
).toString('base64')}`;

const homeContentSearch = await loadTsModule('../../src/util/homeContentSearch.ts', {
  '@/store/diary': homeSearchStub,
  '@/store/extras': homeSearchStub,
  '@/store/forum': homeSearchStub,
  '@/store/letters': homeSearchStub,
  '@/store/prompts': homeSearchStub,
  '@/store/summary': homeSearchStub,
  '@/store/theater': homeSearchStub,
  '@/util/referenceTitleBadges': homeSearchStub,
});

test('forum selected references display thread title with main or reply count', () => {
  assert.equal(
    pickerHelpers.formatSelectedReferenceTitle({
      id: 'forum:b1:thread:t1:main',
      sourcePath: ['论坛', '吃瓜区', '📚 联姻翻车现场'],
      title: '仅引用主题',
    }),
    '📚 联姻翻车现场 · 仅主楼',
  );
  assert.equal(
    pickerHelpers.formatSelectedReferenceTitle({
      id: 'forum:b1:thread:t1:full',
      sourcePath: ['论坛', '吃瓜区', '联姻翻车现场'],
      title: '引用主题和全部回复（215）',
    }),
    '联姻翻车现场 · 含 215 回复',
  );
  assert.equal(
    pickerHelpers.formatSelectedReferenceTitle({
      id: 'diary:d1:entry:e1',
      sourcePath: ['日记', '他的日记'],
      title: '📖 偷看日记',
    }),
    '📖 偷看日记',
  );
});

test('parseReferenceRouteTarget maps all content reference IDs to navigable routes', () => {
  assert.deepEqual(referenceNav.parseReferenceRouteTarget('diary:book1:entry:e1'), {
    appId: 'diary',
    page: 'entry',
    params: { bookId: 'book1', entryId: 'e1' },
  });
  assert.deepEqual(referenceNav.parseReferenceRouteTarget('forum:board1:thread:t1:full'), {
    appId: 'forum',
    page: 'thread',
    params: { boardId: 'board1', threadId: 't1' },
  });
  assert.deepEqual(referenceNav.parseReferenceRouteTarget('extras:eb1:chapter:c2'), {
    appId: 'extras',
    page: 'chapter',
    params: { bookId: 'eb1', chapterId: 'c2' },
  });
  assert.deepEqual(referenceNav.parseReferenceRouteTarget('theater:entry:th1'), {
    appId: 'theater',
    page: 'entry',
    params: { entryId: 'th1' },
  });
  assert.deepEqual(referenceNav.parseReferenceRouteTarget('letters:lb1:entry:l1'), {
    appId: 'letters',
    page: 'entry',
    params: { bookId: 'lb1', entryId: 'l1' },
  });
  assert.deepEqual(referenceNav.parseReferenceRouteTarget('summary:sb1:entry:s1'), {
    appId: 'summary',
    page: 'entry',
    params: { bookId: 'sb1', entryId: 's1' },
  });
  assert.equal(referenceNav.parseReferenceRouteTarget('unknown:abc'), null);
});

test('matchReferencedVersion resolves exact versionId and falls back to content/forum/title match for historical references', () => {
  const chapterVersions = [
    { id: 'v1', title: '旧版结局', content: '版本一的正文内容非常独特，用来测试精确匹配。' },
    { id: 'v2', title: '新版结局', content: '版本二的正文内容已经重写。' },
  ];

  // 1. Exact versionId wins even when activeVersionId moved to v2
  assert.deepEqual(
    referenceNav.matchReferencedVersion(chapterVersions, 'v2', {
      id: 'extras:b1:chapter:c1',
      title: '新版结局',
      content: '已改过的正文',
      versionId: 'v1',
    }),
    {
      deletedOriginalVersion: false,
      totalVersions: 2,
      versionId: 'v1',
      versionIndex: 1,
      versionTitle: '旧版结局',
    },
  );

  // 2. Historical reference (no versionId) matches v1 by saved content even though activeVersionId is v2
  assert.deepEqual(
    referenceNav.matchReferencedVersion(chapterVersions, 'v2', {
      id: 'extras:b1:chapter:c1',
      title: '第 1 章 旧版结局',
      content: '版本一的正文内容非常独特，用来测试精确匹配。',
    }),
    {
      deletedOriginalVersion: false,
      totalVersions: 2,
      versionId: 'v1',
      versionIndex: 1,
      versionTitle: '旧版结局',
    },
  );

  // 3. Historical forum :full reference still matches v1 after extra replies were appended to v1
  const forumVersions = [
    {
      id: 'fv1',
      author: '楼主A',
      title: '原版热帖',
      content: '这是第一版主楼正文。',
      replies: [
        { author: '路人1', content: '前排围观', isOriginalPoster: false },
        { author: '路人2', content: '后来追加的新回复', isOriginalPoster: false },
      ],
    },
    {
      id: 'fv2',
      author: '楼主A',
      title: '重写热帖',
      content: '这是第二版完全不同的主楼。',
      replies: [],
    },
  ];
  assert.equal(
    referenceNav.matchReferencedVersion(
      forumVersions,
      'fv2',
      {
        id: 'forum:bd1:thread:t1:full',
        sourcePath: ['论坛', '八卦', '原版热帖'],
        title: '引用主题和全部回复（1）',
        content: '帖子标题：原版热帖\n\n主楼作者：楼主A（楼主）\n\n这是第一版主楼正文。\n\n第 1 层 · 路人1\n\n前排围观',
      },
      { isForum: true },
    )?.versionId,
    'fv1',
  );

  // 4. Deleted versionId flags deletedOriginalVersion and falls back to activeVersionId
  assert.deepEqual(
    referenceNav.matchReferencedVersion(chapterVersions, 'v2', {
      id: 'extras:b1:chapter:c1',
      title: '已删除的版本',
      content: '完全找不到的旧正文',
      versionId: 'v_deleted',
    }),
    {
      deletedOriginalVersion: true,
      totalVersions: 2,
      versionId: 'v2',
      versionIndex: 2,
      versionTitle: '新版结局',
    },
  );
});

test('searchHomeContentRecords ranks title matches ahead of body matches and caps results', () => {
  const records = [
    {
      appId: 'diary',
      appLabel: '日记',
      content: '今天路过雨巷，想起了那把伞。',
      key: 'diary:1',
      page: 'entry',
      params: { bookId: 'b1', entryId: 'e1' },
      routeTitle: '普通一天',
      subtitle: '主日记',
      title: '普通一天',
      updatedAt: '2026-12-28T10:00:00Z',
    },
    {
      appId: 'forum',
      appLabel: '论坛',
      content: '无关正文',
      key: 'forum:1',
      page: 'thread',
      params: { boardId: 'bd1', threadId: 't1' },
      routeTitle: '雨巷偶遇后续',
      subtitle: '八卦版',
      title: '雨巷偶遇后续',
      updatedAt: '2026-12-27T10:00:00Z',
    },
    {
      appId: 'theater',
      appLabel: '小剧场',
      content: '正文里也有雨巷两个字',
      key: 'theater:1',
      page: 'entry',
      params: { entryId: 'th1' },
      routeTitle: '番外小剧场',
      subtitle: '日常',
      title: '番外小剧场',
      updatedAt: '2026-12-28T12:00:00Z',
    },
  ];

  const result = homeContentSearch.searchHomeContentRecords(records, '雨巷', 2);
  assert.equal(result.total, 3);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].key, 'forum:1');
  assert.equal(result.items[1].key, 'theater:1');
  assert.match(result.items[1].snippet, /雨巷/u);
});

test('static wiring contracts for the seven UX polish upgrades', async () => {
  const [
    referencePicker,
    readerShell,
    phoneHome,
    dataManagement,
    storageCleanup,
    fileRepo,
    chatArchive,
    recoveryApp,
    diaryCatalog,
    forumCatalog,
    extrasCatalog,
    theaterHistory,
  ] = await Promise.all([
    readFile(new URL('../../src/components/ReferencePicker.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/components/ReaderDetailShell.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/components/PhoneHome.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/settings/SettingsDataManagementPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/util/storageCleanup.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/file-repository/FileRepositoryApp.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/archive/ChatArchiveApp.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/recovery/RecoveryApp.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/diary/DiaryCatalogPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/forum/ForumCatalogPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/extras/ExtrasCatalogPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/theater/TheaterHistoryPage.vue', import.meta.url), 'utf8'),
  ]);

  assert.match(referencePicker, /formatSelectedReferenceTitle\(/u);
  assert.match(readerShell, /class="pc-reader-references"/u);
  assert.match(readerShell, /openDetailReference/u);
  assert.match(phoneHome, /searchCurrentChatHomeContent/u);
  assert.match(phoneHome, /当前聊天内容/u);
  assert.match(dataManagement, /usePhoneModalLifecycle/u);
  assert.doesNotMatch(dataManagement, /promptNotice/u);
  assert.match(dataManagement, /listChatStorageBreakdown/u);
  assert.match(dataManagement, /按聊天定向瘦身/u);
  assert.match(storageCleanup, /export function listChatStorageBreakdown/u);
  assert.match(storageCleanup, /targetScopeKeys\?: readonly string\[\]/u);
  assert.match(fileRepo, /平时防丢用这里/u);
  assert.match(dataManagement, /换设备或存电脑用这里/u);
  assert.match(chatArchive, /原生聊天楼层/u);
  assert.match(recoveryApp, /酒馆原生 backups 目录/u);
  for (const [name, src] of [
    ['DiaryCatalogPage', diaryCatalog],
    ['ForumCatalogPage', forumCatalog],
    ['ExtrasCatalogPage', extrasCatalog],
    ['TheaterHistoryPage', theaterHistory],
  ]) {
    assert.match(src, /正在读取当前聊天数据/u, `${name} missing loading state`);
  }
});
