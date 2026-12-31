/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadTsModule(relativePath, replacements = {}) {
  let source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  for (const [specifier, target] of Object.entries(replacements)) {
    source = source.replaceAll(`'${specifier}'`, `'${target}'`).replaceAll(`"${specifier}"`, `"${target}"`);
  }
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`);
}

const emptyStubUrl = `data:text/javascript;base64,${Buffer.from('export {};', 'utf8').toString('base64')}`;

const contentVersionsSource = await readFile(new URL('../../src/util/contentVersions.ts', import.meta.url), 'utf8');
const contentVersionsCode = ts.transpileModule(
  contentVersionsSource.replace("'@/type/contentVersion'", `'${emptyStubUrl}'`),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const contentVersionsUrl = `data:text/javascript;base64,${Buffer.from(contentVersionsCode, 'utf8').toString('base64')}`;

const favoritesMod = await loadTsModule('../../src/util/contentVersionFavorites.ts', {
  '@/type/contentVersion': emptyStubUrl,
  '@/util/contentVersions': contentVersionsUrl,
});

const favoritesSource = await readFile(new URL('../../src/util/contentVersionFavorites.ts', import.meta.url), 'utf8');
const favoritesCode = ts.transpileModule(
  favoritesSource
    .replace("'@/type/contentVersion'", `'${emptyStubUrl}'`)
    .replace("'@/util/contentVersions'", `'${contentVersionsUrl}'`),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const favoritesUrl = `data:text/javascript;base64,${Buffer.from(favoritesCode, 'utf8').toString('base64')}`;

const versionStoreMod = await loadTsModule('../../src/util/contentVersionStore.ts', {
  '@/type/contentVersion': emptyStubUrl,
  '@/util/contentVersions': contentVersionsUrl,
  '@/util/contentVersionFavorites': favoritesUrl,
});

const scopeCodecMod = await loadTsModule('../../src/util/scopeStorageCodec.ts', {
  '@/util/chatArchive': emptyStubUrl,
});

test('toggles favorite independently per version and lists each favorited version separately', () => {
  const entry = {
    activeVersionId: 'v2',
    favorite: false,
    updatedAt: '2026-12-30T10:00:00.000Z',
    versions: [
      { id: 'v1', title: '第一版', content: '版本一内容', createdAt: '2026-12-29T10:00:00.000Z', origin: 'original' },
      { id: 'v2', title: '第二版', content: '版本二内容', createdAt: '2026-12-30T10:00:00.000Z', origin: 'rewrite' },
    ],
  };

  // Favorite only v1 while v2 is active
  assert.equal(favoritesMod.toggleContentVersionFavorite(entry, 'v1', '2026-12-31T01:00:00.000Z'), true);
  assert.equal(favoritesMod.isContentVersionFavorited(entry, 'v1'), true);
  assert.equal(favoritesMod.isContentVersionFavorited(entry, 'v2'), false);
  assert.equal(entry.favorite, false);

  let list = favoritesMod.getFavoritedContentVersions(entry);
  assert.equal(list.length, 1);
  assert.equal(list[0].versionId, 'v1');
  assert.equal(list[0].versionIndex, 1);
  assert.equal(list[0].totalVersions, 2);
  assert.equal(favoritesMod.formatFavoriteVersionLabel(list[0].versionIndex, list[0].totalVersions), '版本 1/2');
  assert.equal(favoritesMod.resolveFavoriteVersionUpdatedAt(entry, list[0].version), '2026-12-31T01:00:00.000Z');

  // Favorite v2 as well -> two separate favorite records
  assert.equal(favoritesMod.toggleContentVersionFavorite(entry, 'v2', '2026-12-31T02:00:00.000Z'), true);
  assert.equal(entry.favorite, true);
  list = favoritesMod.getFavoritedContentVersions(entry);
  assert.deepEqual(
    list.map(item => ({ id: item.versionId, label: favoritesMod.formatFavoriteVersionLabel(item.versionIndex, item.totalVersions) })),
    [
      { id: 'v1', label: '版本 1/2' },
      { id: 'v2', label: '版本 2/2' },
    ],
  );

  // Unfavorite v1 -> v2 stays favorited
  assert.equal(favoritesMod.toggleContentVersionFavorite(entry, 'v1', '2026-12-31T03:00:00.000Z'), false);
  assert.equal(favoritesMod.isContentVersionFavorited(entry, 'v1'), false);
  assert.equal(favoritesMod.isContentVersionFavorited(entry, 'v2'), true);
  assert.equal(entry.favorite, true);
  assert.deepEqual(
    favoritesMod.getFavoritedContentVersions(entry).map(item => item.versionId),
    ['v2'],
  );
});

test('preserves legacy entry-level favorite on the active version across reads, switches, appends, and toggles', () => {
  const legacyEntry = {
    activeVersionId: 'v2',
    favorite: true,
    updatedAt: '2026-12-30T10:00:00.000Z',
    versions: [
      { id: 'v1', title: '旧版', content: 'A', createdAt: '2026-12-29T10:00:00.000Z', origin: 'original' },
      { id: 'v2', title: '当前版', content: 'B', createdAt: '2026-12-30T10:00:00.000Z', origin: 'rewrite' },
    ],
  };

  assert.equal(favoritesMod.isContentVersionFavorited(legacyEntry, 'v1'), false);
  assert.equal(favoritesMod.isContentVersionFavorited(legacyEntry, 'v2'), true);
  assert.deepEqual(
    favoritesMod.getFavoritedContentVersions(legacyEntry).map(item => item.versionId),
    ['v2'],
  );

  // Switching active version to v1 must NOT transfer legacy favorite from v2 to v1
  versionStoreMod.activateContentVersion(legacyEntry, 'v1', version => {
    legacyEntry.favorite = favoritesMod.isContentVersionFavorited(legacyEntry, version.id);
  });
  assert.equal(legacyEntry.activeVersionId, 'v1');
  assert.equal(legacyEntry.favorite, false);
  assert.equal(favoritesMod.isContentVersionFavorited(legacyEntry, 'v1'), false);
  assert.equal(favoritesMod.isContentVersionFavorited(legacyEntry, 'v2'), true);

  // Appending v3 keeps v2 favorited and leaves v3 unfavorited
  const v3 = versionStoreMod.appendContentVersion(legacyEntry, 'test_ver', {
    createOriginal: () => ({ title: '旧版', content: 'A' }),
    buildVersion: () => ({ title: '第三版', content: 'C' }),
    syncFromVersion: version => {
      legacyEntry.favorite = favoritesMod.isContentVersionFavorited(legacyEntry, version.id);
    },
  });
  assert.equal(legacyEntry.activeVersionId, v3.id);
  assert.equal(legacyEntry.favorite, false);
  assert.deepEqual(
    favoritesMod.getFavoritedContentVersions(legacyEntry).map(item => item.versionId),
    ['v2'],
  );

  // Deleting v2 clears its favorite cleanly
  versionStoreMod.deleteContentVersion(legacyEntry, 'v2', version => {
    legacyEntry.favorite = favoritesMod.isContentVersionFavorited(legacyEntry, version.id);
  });
  assert.deepEqual(favoritesMod.getFavoritedContentVersions(legacyEntry), []);
});

test('preserves legacy favorite when bootstrapping versions on pre-versioned entries', () => {
  const preVersioned = {
    activeVersionId: '',
    favorite: true,
    updatedAt: '2026-12-28T10:00:00.000Z',
    versions: [],
  };

  assert.equal(favoritesMod.getFavoritedContentVersions(preVersioned).length, 1);
  assert.equal(favoritesMod.formatFavoriteVersionLabel(1, 1), '');

  const v2 = versionStoreMod.appendContentVersion(preVersioned, 'test_ver', {
    createOriginal: () => ({ title: '原稿', content: '原正文' }),
    buildVersion: () => ({ title: '重写', content: '新正文' }),
    syncFromVersion: version => {
      preVersioned.favorite = favoritesMod.isContentVersionFavorited(preVersioned, version.id);
    },
  });

  assert.equal(preVersioned.versions.length, 2);
  assert.equal(preVersioned.activeVersionId, v2.id);
  assert.equal(preVersioned.favorite, false);
  assert.equal(favoritesMod.isContentVersionFavorited(preVersioned, preVersioned.versions[0].id), true);
  assert.equal(favoritesMod.isContentVersionFavorited(preVersioned, v2.id), false);
});

test('keepOnlyActiveVersionsInScope keeps entry favorite aligned with the kept active version', () => {
  const scope = {
    books: [
      {
        entries: [
          {
            id: 'e_non_active_fav',
            activeVersionId: 'v2',
            favorite: false,
            content: 'v2',
            versions: [
              { id: 'v1', content: 'v1', favorite: true },
              { id: 'v2', content: 'v2', favorite: false },
            ],
          },
          {
            id: 'e_legacy_fav',
            activeVersionId: 'v2',
            favorite: true,
            content: 'v2',
            versions: [
              { id: 'v1', content: 'v1' },
              { id: 'v2', content: 'v2' },
            ],
          },
        ],
      },
    ],
  };

  const res = scopeCodecMod.keepOnlyActiveVersionsInScope(scope);
  assert.equal(res.changed, true);
  assert.equal(scope.books[0].entries[0].favorite, false);
  assert.equal(scope.books[0].entries[0].versions[0].favorite, false);
  assert.equal(scope.books[0].entries[1].favorite, true);
  assert.equal(scope.books[0].entries[1].versions[0].favorite, true);
});

test('all six versioned apps and builtinFavorites wire version-scoped favorites and versionId routing', async () => {
  const appSources = await Promise.all([
    readFile(new URL('../../src/apps/diary/DiaryApp.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/extras/ExtrasApp.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/forum/ForumApp.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/letters/LettersApp.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/summary/SummaryApp.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/theater/TheaterApp.vue', import.meta.url), 'utf8'),
  ]);
  for (const src of appSources) {
    assert.match(src, /isContentVersionFavorited\(/u);
    assert.match(src, /toggleFavorite\([^)]*VersionId\)/u);
  }

  const forumApp = appSources[2];
  assert.match(forumApp, /:favorite="viewedForumThread\.favorite"/u);

  const theaterDetail = await readFile(new URL('../../src/apps/theater/TheaterEntryDetailPage.vue', import.meta.url), 'utf8');
  assert.match(theaterDetail, /:favorite-active="viewedEntry\.favorite"/u);

  const builtinFavorites = await readFile(new URL('../../src/apps/builtinFavorites.ts', import.meta.url), 'utf8');
  assert.match(builtinFavorites, /getFavoritedContentVersions\(/u);
  assert.match(builtinFavorites, /formatFavoriteVersionLabel\(/u);
  assert.match(builtinFavorites, /versionId \? \{ versionId \} : \{\}/u);
});
