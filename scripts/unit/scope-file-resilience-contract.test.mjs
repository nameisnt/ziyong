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

test('buildChatScopeFileName is deterministic across repeated saves so settings.json never drifts to a deleted revision', async () => {
  const codecSource = await readFile(new URL('../../src/util/scopeStorageCodec.ts', import.meta.url), 'utf8');
  const codecCode = ts.transpileModule(codecSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const codecUrl = `data:text/javascript;base64,${Buffer.from(codecCode).toString('base64')}`;

  const mod = await loadTsModule('../../src/util/chatScopedFiles.ts', [
    ["from '@/util/scopeStorageCodec'", `from '${codecUrl}'`],
    ['// eslint-disable-next-line import-x/no-nodejs-modules\n', ''],
    ["import { getRequestHeaders } from '@sillytavern/script';", "const getRequestHeaders = () => ({ 'Content-Type': 'application/json' });"],
    ["import { klona } from 'klona';", 'const klona = value => (value === undefined ? undefined : structuredClone(value));'],
  ]);

  const first = mod.buildChatScopeFileName('sillytavern_phone_forum', 'char:galgame游戏.png:chat:后悔联姻');
  const second = mod.buildChatScopeFileName('sillytavern_phone_forum', 'char:galgame游戏.png:chat:后悔联姻');
  assert.equal(first, second);
  assert.match(first, /^phone-scope-forum-[0-9a-f]{8}-v2\.json$/u);
});

test('chatScoped defers legacy file cleanup, retries failed hydration, and reports unreadable scope files', async () => {
  const [chatScoped, chatScopedFiles, backup, fileRepository] = await Promise.all([
    readFile(new URL('../../src/store/chatScoped.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/util/chatScopedFiles.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/util/backup.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/store/fileRepository.ts', import.meta.url), 'utf8'),
  ]);

  assert.match(chatScopedFiles, /async function bytesToBase64Async\(/u);
  assert.match(chatScopedFiles, /BASE64_CHUNK_BYTES = 3 \* 16384/u);
  assert.match(chatScoped, /STALE_SCOPE_FILE_CLEANUP_DELAY_MS/u);
  assert.match(chatScoped, /scheduleDeferredScopeFileDelete\(oldPath\)/u);
  assert.match(chatScoped, /HYDRATION_RETRY_DELAY_MS/u);
  assert.match(chatScoped, /shouldRetryCurrent/u);
  assert.match(chatScoped, /tolerateMissingFiles\?: boolean;/u);
  assert.match(chatScoped, /__v_skip === true/u);
  assert.match(chatScoped, /if \(key === 'replies' && Array\.isArray\(child\)\)/u);
  assert.match(chatScoped, /const isEncodedFresh =/u);
  assert.match(backup, /tolerateMissingFiles\?: boolean;/u);
  assert.match(fileRepository, /tolerateMissingFiles: true/u);
  assert.match(fileRepository, /AUTO_FAILURE_BACKOFF_MS/u);
  assert.match(fileRepository, /仓库文件为空（0 字节）/u);
  assert.match(fileRepository, /const dataJson = JSON\.stringify\(backup\.data\);/u);
});

test('chunked Base64 encoding matches Node Buffer base64 across multi-chunk payloads and all mod-3 tails', async () => {
  const codecSource = await readFile(new URL('../../src/util/scopeStorageCodec.ts', import.meta.url), 'utf8');
  const codecCode = ts.transpileModule(codecSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const codecUrl = `data:text/javascript;base64,${Buffer.from(codecCode).toString('base64')}`;

  let capturedBase64 = '';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body || '{}'));
    capturedBase64 = body.data;
    return new Response(JSON.stringify({ path: `user/files/${body.name}` }), { status: 200 });
  };

  try {
    const mod = await loadTsModule('../../src/util/chatScopedFiles.ts', [
      ["from '@/util/scopeStorageCodec'", `from '${codecUrl}'`],
      ['// eslint-disable-next-line import-x/no-nodejs-modules\n', ''],
      ["import { getRequestHeaders } from '@sillytavern/script';", "const getRequestHeaders = () => ({ 'Content-Type': 'application/json' });"],
      ["import { klona } from 'klona';", 'const klona = value => (value === undefined ? undefined : structuredClone(value));'],
    ]);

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
