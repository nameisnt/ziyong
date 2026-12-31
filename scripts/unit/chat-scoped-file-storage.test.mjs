/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadTsModule(relativePath, transforms = []) {
  let source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  for (const [pattern, replacement] of transforms) {
    source = source.replace(pattern, replacement);
  }
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: relativePath,
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`);
}

test('deleteContentVersionWithConfirmation supports 3-choice keep-only-current-version', async () => {
  const { deleteContentVersionWithConfirmation } = await loadTsModule('../../src/util/deleteContentVersion.ts');
  const versions = [{ id: 'v1' }, { id: 'v2' }, { id: 'v3' }];
  let keptCalled = false;
  let removedCalled = false;
  const notices = [];
  let capturedActions = [];

  const outcome = await deleteContentVersionWithConfirmation({
    confirmNotice: async () => false,
    entityLabel: '日记',
    keepOnly: () => {
      keptCalled = true;
      return { activeVersionId: 'v2' };
    },
    notifySuccess: msg => notices.push(msg),
    remove: () => {
      removedCalled = true;
      return { activeVersionId: 'v1' };
    },
    selectNoticeOption: async (_message, options) => {
      capturedActions = options.actions;
      return 'keep-only';
    },
    versionId: 'v2',
    versions,
  });

  assert.equal(outcome.status, 'kept-only');
  assert.equal(outcome.keptVersionId, 'v2');
  assert.equal(outcome.removedCount, 2);
  assert.equal(keptCalled, true);
  assert.equal(removedCalled, false);
  assert.deepEqual(
    capturedActions.map(action => action.id),
    ['keep-only', 'cancel', 'delete-current'],
  );
  assert.match(notices[0], /清理了 2 个旧版本/u);
});

test('chatScopedFiles uploads encoded scope payload, deduplicates reads, and cleans up on delete', async () => {
  const fflateUrl = import.meta.resolve('fflate');
  const zipSource = (await readFile(new URL('../../src/util/backupZip.ts', import.meta.url), 'utf8')).replace(
    /import\('fflate'\)/gu,
    `import('${fflateUrl}')`,
  );
  const zipCode = ts.transpileModule(zipSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const zipUrl = `data:text/javascript;base64,${Buffer.from(zipCode).toString('base64')}`;
  const codecSource = await readFile(new URL('../../src/util/scopeStorageCodec.ts', import.meta.url), 'utf8');
  const codecCode = ts.transpileModule(codecSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const codecUrl = `data:text/javascript;base64,${Buffer.from(codecCode).toString('base64')}`;

  const storedFiles = new Map();
  let getCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === '/api/files/upload') {
      const req = JSON.parse(String(init?.body || '{}'));
      const decoded = Buffer.from(req.data, 'base64').toString('utf8');
      const path = `user/files/${req.name}`;
      storedFiles.set(path, JSON.parse(decoded));
      return new Response(JSON.stringify({ path }), { status: 200 });
    }
    if (url === '/api/files/delete') {
      const req = JSON.parse(String(init?.body || '{}'));
      storedFiles.delete(req.path);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    getCalls += 1;
    const key = url.replace(/^\/+/, '');
    if (!storedFiles.has(key)) return new Response('not found', { status: 404 });
    return new Response(JSON.stringify(storedFiles.get(key)), { status: 200 });
  };

  try {
    const mod = await loadTsModule('../../src/util/chatScopedFiles.ts', [
      ["from '@/util/backupZip'", `from '${zipUrl}'`],
      ["from '@/util/scopeStorageCodec'", `from '${codecUrl}'`],
      ['// eslint-disable-next-line import-x/no-nodejs-modules\n', ''],
      ["import { getRequestHeaders } from '@sillytavern/script';", "const getRequestHeaders = () => ({ 'Content-Type': 'application/json' });"],
      ["import { klona } from 'klona';", 'const klona = value => (value === undefined ? undefined : structuredClone(value));'],
    ]);

    const scopeData = {
      books: [
        {
          id: 'b1',
          entries: [
            {
              id: 'e1',
              title: '第一篇',
              content: '正文'.repeat(80),
              activeVersionId: 'v1',
              versions: [
                {
                  id: 'v1',
                  title: '第一篇',
                  content: '正文'.repeat(80),
                  generationRecord: {
                    reasoning: '思考内容保留',
                    replay: {
                      references: [{ id: 'ref1', title: '引用1', sourcePath: ['日记'], content: '很长正文'.repeat(50) }],
                      request: { appPrompt: '统一提示词'.repeat(20), userRequirement: '统一要求'.repeat(20) },
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
      failedDrafts: [],
    };

    const uploaded = await mod.uploadChatScopeFile('sillytavern_phone_diaries', 'char:a:chat:c1', scopeData);
    assert.match(uploaded.path, /^user\/files\/phone-scope-diaries-[0-9a-f]{8}-.+\.json$/u);
    assert.equal(uploaded.collections, 1);
    assert.equal(uploaded.items, 1);
    assert.ok(storedFiles.has(uploaded.path));

    // Stored JSON on disk must be compact encoded (top-level content mirror stripped, reference body stripped)
    const rawOnDisk = storedFiles.get(uploaded.path);
    assert.equal(rawOnDisk.formatVersion, 2);
    assert.equal(rawOnDisk.data.books[0].entries[0].content, '');
    assert.equal(rawOnDisk.data.books[0].entries[0].versions[0].generationRecord.replay.references[0].content, '');
    assert.equal(rawOnDisk.data.books[0].entries[0].versions[0].generationRecord.reasoning, '思考内容保留');

    // Concurrent reads deduplicate and decode back to full original shape
    const [r1, r2] = await Promise.all([
      mod.loadChatScopeFileCached('sillytavern_phone_diaries', 'char:a:chat:c1', uploaded),
      mod.loadChatScopeFileCached('sillytavern_phone_diaries', 'char:a:chat:c1', uploaded),
    ]);
    assert.equal(getCalls, 1);
    assert.equal(r1.books[0].entries[0].content, '正文'.repeat(80));
    assert.equal(r2.books[0].entries[0].versions[0].generationRecord.reasoning, '思考内容保留');

    await mod.deleteChatScopeFile(uploaded.path);
    assert.equal(storedFiles.has(uploaded.path), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('storage overhaul contracts are wired across settings, backup, archive, and apps', async () => {
  const [backup, archive, deletion, dataPage, genPanel, reasoning, detailShell, versionModal] = await Promise.all([
    readFile(new URL('../../src/util/backup.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/util/chatArchive.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/archive/chatDeletion.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/settings/SettingsDataManagementPage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/settings/SettingsGenerationPanel.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/components/ReasoningDisclosure.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/components/ReaderDetailShell.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/components/VersionManagerModal.vue', import.meta.url), 'utf8'),
  ]);

  assert.match(backup, /externalizeStagedChatDomains/u);
  assert.match(backup, /hydrateChatDomainsForBackupExport/u);
  assert.match(archive, /envelope\.scopeFiles/u);
  assert.match(deletion, /deleteChatScopeFile/u);
  assert.match(dataPage, /runBulkReasoningCleanup/u);
  assert.match(dataPage, /runBulkVersionsCleanup/u);
  assert.match(genPanel, /saveReasoning/u);
  assert.match(reasoning, /删除思维链/u);
  assert.match(reasoning, /pc-reasoning-quick-delete/u);
  assert.match(detailShell, /pc-version-manage-trigger/u);
  assert.match(versionModal, /仅保留当前版/u);
  assert.match(versionModal, /选其余旧版/u);
});

test('deleteContentVersions and clearContentVersionReasonings support selective keep/delete', async () => {
  const versionsMod = await loadTsModule('../../src/util/contentVersions.ts');
  const versionsUrl = `data:text/javascript;base64,${Buffer.from(
    ts.transpileModule(await readFile(new URL('../../src/util/contentVersions.ts', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText,
  ).toString('base64')}`;
  const versionFavoritesUrl = `data:text/javascript;base64,${Buffer.from(
    ts.transpileModule(await readFile(new URL('../../src/util/contentVersionFavorites.ts', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText.replaceAll("from '@/util/contentVersions'", `from '${versionsUrl}'`),
  ).toString('base64')}`;
  void versionsMod;
  const storeUtil = await loadTsModule('../../src/util/contentVersionStore.ts', [
    ["import type { ContentVersionBase } from '@/type/contentVersion';", ''],
    ["from '@/util/contentVersions'", `from '${versionsUrl}'`],
    ["from '@/util/contentVersionFavorites'", `from '${versionFavoritesUrl}'`],
  ]);

  const holder = {
    activeVersionId: 'v4',
    versions: [
      { id: 'v1', origin: 'original', createdAt: '2026-01-01', generationRecord: { reasoning: 'r1' } },
      { id: 'v2', origin: 'rewrite', createdAt: '2026-01-02', generationRecord: { reasoning: 'r2' } },
      { id: 'v3', origin: 'rewrite', createdAt: '2026-01-03', generationRecord: { reasoning: 'r3' } },
      { id: 'v4', origin: 'rewrite', createdAt: '2026-01-04', generationRecord: { reasoning: 'r4' } },
    ],
  };

  // Clear reasoning only on v2 and v3, keeping v1 and v4 intact
  const cleared = storeUtil.clearContentVersionReasonings(holder, ['v2', 'v3'], () => {});
  assert.equal(cleared.removedCount, 2);
  assert.equal(holder.versions[0].generationRecord.reasoning, 'r1');
  assert.equal(holder.versions[1].generationRecord.reasoning, undefined);
  assert.equal(holder.versions[2].generationRecord.reasoning, undefined);
  assert.equal(holder.versions[3].generationRecord.reasoning, 'r4');

  // Cannot delete all 4 versions
  assert.equal(storeUtil.deleteContentVersions(holder, ['v1', 'v2', 'v3', 'v4'], () => {}), null);

  // Delete v1 and v3, keeping v2 and v4
  const removedIds = [];
  const deleted = storeUtil.deleteContentVersions(holder, ['v1', 'v3'], () => {}, {
    onVersionRemoved: id => removedIds.push(id),
  });
  assert.equal(deleted.removedCount, 2);
  assert.deepEqual(
    holder.versions.map(v => v.id),
    ['v2', 'v4'],
  );
  assert.deepEqual(removedIds, ['v1', 'v3']);
  assert.equal(holder.activeVersionId, 'v4');
});
