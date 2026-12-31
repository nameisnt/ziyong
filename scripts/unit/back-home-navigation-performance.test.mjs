/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const readSource = relativePath => readFile(new URL(`../../${relativePath}`, import.meta.url), 'utf8');

async function loadTranspiledModule(relativePath, replacements = [], preamble = '') {
  let code = await readSource(relativePath);
  for (const [pattern, replacement] of replacements) {
    code = code.replace(pattern, replacement);
  }
  const transpiled = ts.transpileModule(`${preamble}\n${code}`, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    fileName: relativePath,
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(transpiled).toString('base64')}`);
}

test('builtinArchive collects all 6 content domains structurally without Zod parse and tolerates invalid payloads', async () => {
  const source = await readSource('src/apps/builtinArchive.ts');
  assert.doesNotMatch(source, /ScopeDataSchema\.(?:safeParse|parse)/u);

  const mod = await loadTranspiledModule(
    'src/apps/builtinArchive.ts',
    [
      [/^import .*?;\r?\n/gmu, ''],
    ],
    `
      const diaryField = 'diary';
      const extrasField = 'extras';
      const forumField = 'forum';
      const lettersField = 'letters';
      const summaryField = 'summary';
      const theaterField = 'theater';
    `,
  );

  const ctx = { currentScopeKey: 'scope', scopeKey: 'scope' };

  const summary = mod.createSummaryArchiveProvider().collect(
    { books: [{ title: '主线', entries: [{ id: 's1', title: '第一章', rangeLabel: '1-10楼' }] }] },
    ctx,
  );
  assert.equal(summary.collections, 1);
  assert.equal(summary.items, 1);
  assert.deepEqual(summary.entries, [{ id: 's1', subtitle: '主线 · 1-10楼', title: '第一章' }]);

  const diary = mod.createDiaryArchiveProvider().collect(
    { books: [{ title: '阿晴', entries: [{ id: 'd1', title: '雨夜', occurredAt: '周三' }] }] },
    ctx,
  );
  assert.deepEqual(diary.entries, [{ id: 'd1', subtitle: '阿晴 · 周三', title: '雨夜' }]);

  const extras = mod.createExtrasArchiveProvider().collect(
    {
      books: [
        {
          title: '番外集',
          chapters: [{ id: 'c1', chapterNumber: 2, title: '重逢' }],
          summaries: [{ id: 'sum1', coveredChapterIds: ['c1', 'c2'] }],
        },
      ],
    },
    ctx,
  );
  assert.equal(extras.collections, 1);
  assert.equal(extras.items, 2);
  assert.deepEqual(extras.entries, [
    { id: 'c1', subtitle: '番外集', title: '第 2 章 · 重逢' },
    { id: 'sum1', subtitle: '番外集 · 2 章', title: '章节总结' },
  ]);

  const forum = mod.createForumArchiveProvider().collect(
    { boards: [{ name: '灌水区', threads: [{ id: 't1', author: '楼主', title: '新帖' }] }] },
    ctx,
  );
  assert.deepEqual(forum.entries, [{ id: 't1', subtitle: '灌水区 · 楼主', title: '新帖' }]);

  const theater = mod.createTheaterArchiveProvider().collect(
    { entries: [{ id: 'th1', typeName: '甜饼', title: '午后' }] },
    ctx,
  );
  assert.equal(theater.collections, 1);
  assert.deepEqual(theater.entries, [{ id: 'th1', subtitle: '甜饼', title: '午后' }]);

  const letters = mod.createLettersArchiveProvider().collect(
    {
      books: [
        {
          title: '往来信件',
          entries: [{ id: 'l1', title: '致你', sender: { name: '甲' }, receiver: { name: '乙' } }],
        },
      ],
    },
    ctx,
  );
  assert.deepEqual(letters.entries, [{ id: 'l1', subtitle: '往来信件 · 甲 → 乙', title: '致你' }]);

  for (const broken of [undefined, null, 'bad', 123, { books: 'not-array' }]) {
    assert.equal(mod.createDiaryArchiveProvider().collect(broken, ctx).items, 0);
    assert.equal(mod.createForumArchiveProvider().collect(broken, ctx).items, 0);
  }
});

test('usePhoneRouteScroll skips getComputedStyle when no child region is scrolled and restores scrolled inner regions', async () => {
  let watchCallback = null;
  let getComputedStyleCalls = 0;
  const timers = [];

  const originalWindow = globalThis.window;
  const originalGetComputedStyle = globalThis.getComputedStyle;
  globalThis.window = {
    setTimeout(fn) {
      timers.push(fn);
      return timers.length;
    },
  };
  globalThis.getComputedStyle = el => {
    getComputedStyleCalls += 1;
    return { overflowY: el.__overflowY ?? 'visible' };
  };

  try {
    const mod = await loadTranspiledModule(
      'src/composables/usePhoneRouteScroll.ts',
      [[/^import .*?;\r?\n/gmu, '']],
      `
        const nextTick = async () => {};
        const watch = (_sources, cb) => { globalThis.__routeScrollWatchCb = cb; };
      `,
    );
    const childPlain = { tagName: 'DIV', clientHeight: 100, scrollHeight: 300, scrollTop: 0, __overflowY: 'visible' };
    const childScrolled = { tagName: 'DIV', clientHeight: 100, scrollHeight: 300, scrollTop: 0, __overflowY: 'auto' };
    const screen = {
      scrollTop: 180,
      querySelectorAll: () => [childPlain, childScrolled],
    };

    const routeA = { appId: 'diary', page: 'book', title: '书' };
    const routeB = { appId: 'diary', page: 'entry', title: '篇' };
    const currentRoute = { value: routeA };
    const mountedAppId = { value: 'diary' };
    const screenEl = { value: screen };

    mod.usePhoneRouteScroll({ currentRoute, mountedAppId, screenEl });
    watchCallback = globalThis.__routeScrollWatchCb;

    // Leave routeA with only outer screen scrolled (no inner scrollTop > 0)
    await watchCallback([routeB, 'diary'], [routeA, 'diary']);
    assert.equal(getComputedStyleCalls, 0);
    assert.equal(screen.scrollTop, 0);

    // Return to routeA: restores outer screenTop without calling getComputedStyle
    screen.scrollTop = 0;
    await watchCallback([routeA, 'diary'], [routeB, 'diary']);
    assert.equal(screen.scrollTop, 180);
    assert.equal(getComputedStyleCalls, 0);
    while (timers.length) timers.shift()();
    assert.equal(getComputedStyleCalls, 0);

    // Leave routeA when an inner scrollable container IS scrolled
    childScrolled.scrollTop = 95;
    await watchCallback([routeB, 'diary'], [routeA, 'diary']);
    assert.ok(getComputedStyleCalls > 0);

    // Return to routeA: restores both outer screen and inner scrolled container
    screen.scrollTop = 0;
    childScrolled.scrollTop = 0;
    await watchCallback([routeA, 'diary'], [routeB, 'diary']);
    assert.equal(screen.scrollTop, 180);
    assert.equal(childScrolled.scrollTop, 95);
  } finally {
    delete globalThis.__routeScrollWatchCb;
    globalThis.window = originalWindow;
    globalThis.getComputedStyle = originalGetComputedStyle;
  }
});

test('back and home navigation performance contracts stay wired across overlay, home, archive, and stores', async () => {
  const [overlay, home, activity, archive, chatScoped, phone, deferredMount, relationship, worldSlots, readerApp, detailShell] =
    await Promise.all([
      readSource('src/components/PhoneOverlay.vue'),
      readSource('src/components/PhoneHome.vue'),
      readSource('src/components/home/HomeActivityPage.vue'),
      readSource('src/util/chatArchive.ts'),
      readSource('src/store/chatScoped.ts'),
      readSource('src/store/phone.ts'),
      readSource('src/composables/useDeferredAppMount.ts'),
      readSource('src/apps/relationship/index.ts'),
      readSource('src/apps/world-slots/index.ts'),
      readSource('src/apps/reader/ReaderApp.vue'),
      readSource('src/components/ReaderDetailShell.vue'),
    ]);

  assert.match(overlay, /<KeepAlive v-if="isOpen" :max="1">[\s\S]*?<PhoneHome/u);
  assert.match(home, /onActivated\(refreshHomeArchiveDomains\)/u);
  assert.doesNotMatch(home, /watch\(\s*\(\) => currentRoute\.value,[\s\S]*?deep:\s*true/u);
  assert.match(home, /debouncedContentSearchQuery/u);
  assert.match(activity, /onActivated\(\(\) => void refreshActivityItems\(\)\)/u);
  assert.match(archive, /let domainsReaderCache:/u);
  assert.match(chatScoped, /if \(!configError\.value && !isSameAsDefaultScope\(writeTracker\.toPlainRoot\(rawData\.value\)\)\) \{/u);
  assert.match(phone, /if \(currentRoute\.value\.appId !== previousAppId && currentRoute\.value\.appId !== 'home'\)/u);
  assert.match(deferredMount, /if \(cachedAppIds\.includes\(nextAppId\)\)/u);
  assert.doesNotMatch(relationship, /safeParse\(raw\)\.success\s*\?\s*RelationshipScopeDataSchema\.parse\(raw\)/u);
  assert.doesNotMatch(worldSlots, /safeParse\(raw\)\.success\s*\?\s*WorldSlotsScopeDataSchema\.parse\(raw\)/u);
  assert.match(readerApp, /current\.page === 'shelf'[\s\S]{0,220}loadReaderBooks\(owner, false\)/u);
  assert.match(detailShell, /scheduleFlushReaderScrollMemory\(\)/u);
});
