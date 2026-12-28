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

async function loadChatScopedFilesModule() {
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

  return loadTsModule('../../src/util/chatScopedFiles.ts', [
    ["from '@/util/backupZip'", `from '${zipUrl}'`],
    ["from '@/util/scopeStorageCodec'", `from '${codecUrl}'`],
    ['// eslint-disable-next-line import-x/no-nodejs-modules\n', ''],
    ["import { getRequestHeaders } from '@sillytavern/script';", "const getRequestHeaders = () => ({ 'Content-Type': 'application/json' });"],
    ["import { klona } from 'klona';", 'const klona = value => (value === undefined ? undefined : structuredClone(value));'],
  ]);
}

test('buildChatScopeFileName is deterministic across repeated saves so settings.json never drifts to a deleted revision', async () => {
  const mod = await loadChatScopedFilesModule();

  const first = mod.buildChatScopeFileName('sillytavern_phone_forum', 'char:galgame游戏.png:chat:后悔联姻');
  const second = mod.buildChatScopeFileName('sillytavern_phone_forum', 'char:galgame游戏.png:chat:后悔联姻');
  assert.equal(first, second);
  assert.match(first, /^phone-scope-forum-[0-9a-f]{8}-v2\.json$/u);
});

test('chatScoped guards canonical v2 files against self-deletion, avoids export upload storms, and prevents inline bloat', async () => {
  const [chatScoped, chatScopedFiles, backup, fileRepository] = await Promise.all([
    readFile(new URL('../../src/store/chatScoped.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/util/chatScopedFiles.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/util/backup.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/store/fileRepository.ts', import.meta.url), 'utf8'),
  ]);

  assert.match(chatScopedFiles, /async function bytesToBase64Async\(/u);
  assert.match(chatScopedFiles, /BASE64_CHUNK_BYTES = 3 \* 16384/u);
  assert.match(chatScopedFiles, /export function getCanonicalChatScopeFilePath\(/u);
  assert.match(chatScopedFiles, /export async function readChatScopeFileWithFallback\(/u);
  assert.match(chatScopedFiles, /scopeUploadChains/u);
  assert.doesNotMatch(chatScoped, /scheduleDeferredScopeFileDelete/u);
  assert.match(chatScoped, /MAX_INLINE_FALLBACK_BYTES/u);
  assert.match(chatScoped, /flushPendingChatScopedDomains\(\);/u);
  assert.match(chatScoped, /recoveredFromCanonical/u);
  assert.match(chatScoped, /normalizeScopeFilePath\(uploaded\.path\) !== getCanonicalChatScopeFilePath\(/u);
  assert.match(chatScoped, /HYDRATION_RETRY_DELAY_MS/u);
  assert.match(chatScoped, /shouldRetryCurrent/u);
  assert.match(chatScoped, /tolerateMissingFiles\?: boolean;/u);
  assert.match(chatScoped, /__v_skip === true/u);
  assert.match(chatScoped, /if \(key === 'replies' && Array\.isArray\(child\)\)/u);
  assert.match(chatScoped, /const isEncodedFresh =/u);
  assert.match(backup, /tolerateMissingFiles\?: boolean;/u);
  assert.match(backup, /existingPrevPaths/u);
  assert.match(fileRepository, /tolerateMissingFiles: true/u);
  assert.match(fileRepository, /AUTO_FAILURE_BACKOFF_MS/u);
  assert.match(fileRepository, /仓库文件为空（0 字节）/u);
  assert.match(fileRepository, /dataJson = JSON\.stringify\(backup\.data\);/u);
  assert.match(fileRepository, /buildIndexedPhoneBackup\(/u);
  assert.match(fileRepository, /cleanupUnreferencedBlobs/u);
  assert.match(fileRepository, /uploadSnapshotZip\(/u);
  assert.match(fileRepository, /readSnapshotEnvelope\(/u);
  assert.match(fileRepository, /uploadCompressedRepositoryBlob\(/u);
  assert.match(backup, /export async function buildIndexedPhoneBackup\(/u);
  assert.match(backup, /adoptedIndexedFiles/u);
  assert.match(backup, /export async function buildCompletePhoneBackupZip\(/u);
  assert.match(backup, /openLazyZipArchive\(/u);
  const dataPage = await readFile(new URL('../../src/apps/settings/SettingsDataManagementPage.vue', import.meta.url), 'utf8');
  assert.match(dataPage, /accept="application\/zip,\.zip,application\/json,\.json"/u);
  const repoPage = await readFile(new URL('../../src/apps/file-repository/FileRepositoryApp.vue', import.meta.url), 'utf8');
  assert.match(repoPage, /accept="application\/zip,\.zip,application\/json,\.json"/u);
});

test('streaming ZIP builder and lazy ZIP reader round-trip multi-file Chinese backups without full unzip', async () => {
  const fflateUrl = import.meta.resolve('fflate');
  const mod = await loadTsModule('../../src/util/backupZip.ts', [[/import\('fflate'\)/gu, `import('${fflateUrl}')`]]);
  const encoder = new TextEncoder();
  const builder = await mod.createStreamingZipBuilder();

  const smallScope = { formatVersion: 2, replayPool: {}, data: { text: '短条目' } };
  const largeScope = {
    formatVersion: 2,
    replayPool: { r1: '提示词'.repeat(100) },
    data: {
      boards: [
        {
          id: 'b1',
          threads: [
            {
              id: 't1',
              title: '后悔联姻测试长帖',
              replies: Array.from({ length: 120 }, (_, i) => ({
                id: `r${i}`,
                content: `第 ${i + 1} 楼中文长内容测试，包含标点与重复文本。`.repeat(40),
              })),
            },
          ],
        },
      ],
    },
  };
  const manifest = {
    backupKind: 'full',
    schemaVersion: 4,
    exportedAt: '2026-12-28T03:30:00.000Z',
    scopes: ['scopes/diaries/001-aaaa1111.json', 'scopes/forum/001-68a67aa8.json'],
  };

  await builder.addFile('scopes/diaries/001-aaaa1111.json', encoder.encode(JSON.stringify(smallScope)));
  await builder.addFile('scopes/forum/001-68a67aa8.json', encoder.encode(JSON.stringify(largeScope)));
  await builder.addFile('manifest.json', encoder.encode(JSON.stringify(manifest)));
  const zipBlob = await builder.finish();

  assert.equal(await mod.isZipBlob(zipBlob), true);
  assert.equal(await mod.isZipBlob(new Blob(['{"backupKind":"full"}'], { type: 'application/json' })), false);
  // Deflate compression should shrink repetitive Chinese JSON dramatically
  assert.ok(zipBlob.size < JSON.stringify(largeScope).length / 4);

  const archive = await mod.openLazyZipArchive(zipBlob);
  assert.equal(archive.has('manifest.json'), true);
  assert.equal(archive.has('scopes/forum/001-68a67aa8.json'), true);
  assert.deepEqual(await archive.readEntryJson('manifest.json'), manifest);
  assert.deepEqual(await archive.readEntryJson('scopes/diaries/001-aaaa1111.json'), smallScope);
  assert.deepEqual(await archive.readEntryJson('scopes/forum/001-68a67aa8.json'), largeScope);
});

test('freezeChatScopeFileForSnapshot skips immutable legacy files, freezes mutable -v2.json into compressed .zip blobs, deduplicates, and reads back losslessly', async () => {
  const stored = new Map();
  let fetchCount = 0;
  let uploadCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === '/api/files/upload') {
      uploadCount += 1;
      const body = JSON.parse(String(init?.body || '{}'));
      const path = `user/files/${body.name}`;
      stored.set(path, Buffer.from(body.data, 'base64'));
      return new Response(JSON.stringify({ path }), { status: 200 });
    }
    fetchCount += 1;
    const key = url.replace(/^\/+/, '');
    if (!stored.has(key)) return new Response('not found', { status: 404 });
    return new Response(stored.get(key), { status: 200 });
  };

  try {
    const mod = await loadChatScopedFilesModule();

    // 1. Legacy random-suffix file is immutable -> 0 fetches, 0 uploads
    const legacy = await mod.freezeChatScopeFileForSnapshot('sillytavern_phone_forum', 'char:a:chat:c1', {
      bytes: 7900000,
      collections: 1,
      items: 10,
      path: 'user/files/phone-scope-forum-68a67aa8-my6n6ect-44nl.json',
      updatedAt: '2026-12-28T02:12:00.000Z',
    });
    assert.equal(fetchCount, 0);
    assert.equal(uploadCount, 0);
    assert.equal(legacy.entry.path, 'user/files/phone-scope-forum-68a67aa8-my6n6ect-44nl.json');
    assert.equal(legacy.uploaded, false);

    // 2. Mutable -v2.json file is frozen as compressed .zip blob (>3x smaller than raw JSON)
    const scopeKey = 'char:galgame游戏.png:chat:掌门清修录';
    const payload = {
      boards: [
        {
          id: 'b1',
          threads: [
            {
              id: 't1',
              title: '压缩块往返验证',
              content: '这是一段很长的中文正文，用来验证压缩率与无损解压。'.repeat(200),
            },
          ],
        },
      ],
    };
    const v2Entry = await mod.uploadChatScopeFile('sillytavern_phone_forum', scopeKey, payload);
    uploadCount = 0;
    fetchCount = 0;
    const knownBlobs = new Set();
    const reusableMap = {};

    const firstFreeze = await mod.freezeChatScopeFileForSnapshot('sillytavern_phone_forum', scopeKey, v2Entry, {
      knownBlobPaths: knownBlobs,
      reusableMutableMap: reusableMap,
    });
    assert.equal(fetchCount, 1);
    assert.equal(uploadCount, 1);
    assert.equal(firstFreeze.uploaded, true);
    assert.match(firstFreeze.entry.path, /^user\/files\/phone-repo-blob-forum-[0-9a-f]{8}-[0-9a-f]{16}\.zip$/u);
    const compressedBlobSize = stored.get(firstFreeze.entry.path).byteLength;
    assert.ok(compressedBlobSize < v2Entry.bytes / 3, `expected zip blob (${compressedBlobSize}) < raw/3 (${v2Entry.bytes / 3})`);
    knownBlobs.add(firstFreeze.blobPath);
    reusableMap[firstFreeze.mutableCacheKey] = firstFreeze.blobPath;

    // 3. Re-snapshotting unchanged -v2.json reuses blob with 0 fetches & 0 uploads
    const secondFreeze = await mod.freezeChatScopeFileForSnapshot('sillytavern_phone_forum', scopeKey, v2Entry, {
      knownBlobPaths: knownBlobs,
      reusableMutableMap: reusableMap,
    });
    assert.equal(fetchCount, 1);
    assert.equal(uploadCount, 1);
    assert.equal(secondFreeze.entry.path, firstFreeze.entry.path);
    assert.equal(secondFreeze.uploaded, false);

    // 4. Transparent lossless readback from compressed .zip blob
    const readBack = await mod.readChatScopeFile(firstFreeze.entry.path);
    assert.deepEqual(readBack, payload);
    const rawBack = await mod.readChatScopeFileRawBytesWithFallback('sillytavern_phone_forum', scopeKey, firstFreeze.entry.path);
    assert.equal(rawBack.bytes.byteLength, v2Entry.bytes);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('readChatScopeFileWithFallback recovers from canonical -v2.json when legacy random-suffix pointer returns 404', async () => {
  const stored = new Map();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === '/api/files/upload') {
      const body = JSON.parse(String(init?.body || '{}'));
      const path = `user/files/${body.name}`;
      stored.set(path, Buffer.from(body.data, 'base64').toString('utf8'));
      return new Response(JSON.stringify({ path }), { status: 200 });
    }
    const key = url.replace(/^\/+/, '');
    if (!stored.has(key)) return new Response('not found', { status: 404 });
    return new Response(stored.get(key), { status: 200 });
  };

  try {
    const mod = await loadChatScopedFilesModule();

    const scopeKey = 'char:galgame游戏.png:chat:后悔联姻';
    const canonical = await mod.uploadChatScopeFile('sillytavern_phone_forum', scopeKey, { boards: [{ id: 'b1', threads: [] }] });
    const staleLegacyPath = canonical.path.replace(/-v2\.json$/u, '-my6kcu3v-o20q.json');
    assert.notEqual(staleLegacyPath, canonical.path);

    const resolved = await mod.readChatScopeFileWithFallback('sillytavern_phone_forum', scopeKey, staleLegacyPath);
    assert.equal(resolved.recoveredFromCanonical, true);
    assert.equal(resolved.resolvedPath, canonical.path);
    assert.deepEqual(resolved.data, { boards: [{ id: 'b1', threads: [] }] });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('chunked Base64 encoding matches Node Buffer base64 across multi-chunk payloads and all mod-3 tails', async () => {
  let capturedBase64 = '';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body || '{}'));
    capturedBase64 = body.data;
    return new Response(JSON.stringify({ path: `user/files/${body.name}` }), { status: 200 });
  };

  try {
    const mod = await loadChatScopedFilesModule();

    for (const pad of ['', 'a', 'ab']) {
      const payload = { text: '中文字节测试1234567890'.repeat(6000) + pad };
      await mod.uploadChatScopeFile('sillytavern_phone_forum', 'char:test:chat:c', payload);
      const roundTripped = JSON.parse(Buffer.from(capturedBase64, 'base64').toString('utf8'));
      assert.equal(roundTripped.data.text, payload.text);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('long forum threads render replies progressively and expand all floors before jumping to bottom', async () => {
  const [replyList, detailPage] = await Promise.all([
    readFile(new URL('../../src/apps/forum/ForumReplyList.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/forum/ForumThreadDetailPage.vue', import.meta.url), 'utf8'),
  ]);
  assert.match(replyList, /const INITIAL_RENDER_COUNT = 40;/u);
  assert.match(replyList, /v-for="reply in renderedReplies"/u);
  assert.match(replyList, /new IntersectionObserver\(/u);
  assert.match(replyList, /defineExpose\(\{ loadMoreReplies, revealAll \}\);/u);
  assert.match(detailPage, /replyListRef\.value\?\.revealAll\(\);/u);
});
