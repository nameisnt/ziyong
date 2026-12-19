/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const readSource = relativePath => readFile(new URL(`../../${relativePath}`, import.meta.url), 'utf8');

test('ReasoningDisclosure lazily renders reasoning Markdown only when expanded', async () => {
  const source = await readSource('src/components/ReasoningDisclosure.vue');
  assert.match(source, /@toggle="onToggle"/u);
  assert.match(source, /const renderedContent = computed\(\(\) => \(isOpen\.value && !editing\.value \? renderMarkdown\(props\.content\) : ''\)\);/u);
  assert.match(source, /<template v-else-if="isOpen">/u);
});

test('TheaterMixedContent memoizes Markdown rendering in a computed property', async () => {
  const source = await readSource('src/apps/theater/TheaterMixedContent.vue');
  assert.match(source, /const renderedSegments = computed\(/u);
  assert.doesNotMatch(source, /v-html="renderMarkdown\(/u);
});

test('diary, summary, and digest stores use shallow sync normalization watchers instead of deep watchers', async () => {
  const [diary, summary, digest] = await Promise.all([
    readSource('src/store/diary.ts'),
    readSource('src/store/summary.ts'),
    readSource('src/apps/digest/store.ts'),
  ]);
  assert.doesNotMatch(diary, /normalizeEntryVersions\(\);\s*\}, \{ deep: true/u);
  assert.match(diary, /normalizeEntryVersions\(\);\s*\}, \{ deep: false, flush: 'sync', immediate: true \}/u);
  assert.doesNotMatch(summary, /normalizeEntryVersions\(\);\s*\},\s*\{ deep: true/u);
  assert.match(summary, /normalizeEntryVersions\(\);\s*\},\s*\{ deep: false, flush: 'sync', immediate: true \}/u);
  assert.doesNotMatch(digest, /watch\(data, normalizeDirectoryOrders, \{ deep: true/u);
  assert.match(digest, /watch\(data, normalizeDirectoryOrders, \{ deep: false, flush: 'sync', immediate: true \}\);/u);
});

test('chatScoped marks immutable replay subtrees raw without marking generationRecord itself raw', async () => {
  let source = await readSource('src/store/chatScoped.ts');
  source = source
    .replace("import { parsePrettified } from '@/util/zod';", '')
    .replace("import { getOptionalGlobalFunction, getOptionalGlobalValue, onTavernEvent } from '@/util/runtime';", '')
    .replace(/import \{[\s\S]*?\} from '@\/util\/chatScopedFiles';\n?/u, '')
    .replace("import { decodeScopePayload, encodeScopePayload } from '@/util/scopeStorageCodec';", '')
    .replace("export { renameCachedChatScopeKeys };", '')
    .replace("export type { ChatScopedFileEntry };", '')
    .replace('// eslint-disable-next-line import-x/no-nodejs-modules\n', '')
    .replace("import { saveSettingsDebounced } from '@sillytavern/script';", '')
    .replace("import { extension_settings } from '@sillytavern/scripts/extensions';", '')
    .replace("import type { ZodType } from 'zod';", '');

  const rawMarked = new WeakSet();
  const runtime = `
    const canUseChatScopedFileApi = () => false;
    const deleteCachedChatScopeData = () => {};
    const deleteChatScopeFile = async () => {};
    const flushAllChatScopeFileUploads = async () => {};
    const getCachedChatScopeData = () => undefined;
    const getChatScopeWriteSeq = () => 0;
    const isChatScopedFileEntry = () => false;
    const isScopeValueEffectivelyEmpty = () => false;
    const loadChatScopeFileCached = async () => undefined;
    const nextChatScopeWriteSeq = () => 1;
    const setCachedChatScopeData = () => {};
    const trackPendingChatScopeUpload = (_f, _k, task) => task;
    const updateCachedChatScopePath = () => {};
    const uploadChatScopeFile = async () => { throw new Error('unsupported'); };
    const decodeScopePayload = value => value;
    const encodeScopePayload = value => value;
    const extension_settings = {};
    const saveSettingsDebounced = () => {};
    const parsePrettified = (_s, v) => v;
    const getOptionalGlobalFunction = () => undefined;
    const getOptionalGlobalValue = () => undefined;
    const onTavernEvent = () => ({ stop() {} });
    const SillyTavern = { chatId: 'chat', groupId: '' };
    const klona = value => value === undefined ? undefined : structuredClone(value);
    const _ = { get: () => undefined, isEqual: () => false, set: () => {} };
    const ref = value => ({ value });
    const shallowRef = ref;
    const customRef = factory => factory(() => {}, () => {});
    const markRaw = value => { globalThis.__testRawMarked.add(value); return value; };
    const toRaw = value => value;
    const computed = getter => ({ get value() { return getter(); } });
    const watch = () => {};
    const onScopeDispose = () => {};
  `;
  globalThis.__testRawMarked = rawMarked;
  const output = ts.transpileModule(`${runtime}\n${source}`, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    fileName: 'chat-scoped-raw-test.ts',
  }).outputText;
  const mod = await import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`);

  const payload = {
    entries: [
      {
        id: 'entry_1',
        generationReplay: { request: { systemPrompt: 'legacy' } },
        versions: [
          {
            id: 'ver_1',
            generationRecord: {
              id: 'rec_1',
              reasoning: 'editable reasoning',
              replay: {
                config: { userRequirement: 'test' },
                request: { systemPrompt: 'huge prompt' },
              },
            },
          },
        ],
      },
    ],
  };

  mod.markImmutableScopeSubtrees(payload);
  assert.equal(rawMarked.has(payload.entries[0].versions[0].generationRecord.replay), true);
  assert.equal(rawMarked.has(payload.entries[0].generationReplay), true);
  assert.equal(rawMarked.has(payload.entries[0].versions[0].generationRecord), false);
});

test('chatScoped writeTracker replaces deep watch and catches deep mutations across find/filter/push/splice', async () => {
  let source = await readSource('src/store/chatScoped.ts');
  assert.doesNotMatch(source, /watch\(\s*data[\s\S]*?deep:\s*true/u);

  const vue = await import('vue');
  const timers = [];
  globalThis.window = {
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimeout: () => {},
  };

  source = source
    .replace("import { parsePrettified } from '@/util/zod';", '')
    .replace("import { getOptionalGlobalFunction, getOptionalGlobalValue, onTavernEvent } from '@/util/runtime';", '')
    .replace(/import \{[\s\S]*?\} from '@\/util\/chatScopedFiles';\n?/u, '')
    .replace("import { decodeScopePayload, encodeScopePayload } from '@/util/scopeStorageCodec';", '')
    .replace("export { renameCachedChatScopeKeys };", '')
    .replace("export type { ChatScopedFileEntry };", '')
    .replace('// eslint-disable-next-line import-x/no-nodejs-modules\n', '')
    .replace("import { saveSettingsDebounced } from '@sillytavern/script';", '')
    .replace("import { extension_settings } from '@sillytavern/scripts/extensions';", '')
    .replace("import type { ZodType } from 'zod';", '');

  globalThis.__testVue = vue;
  const runtime = `
    const { computed, customRef, markRaw, ref, shallowRef, toRaw, watch } = globalThis.__testVue;
    const canUseChatScopedFileApi = () => false;
    const deleteCachedChatScopeData = () => {};
    const deleteChatScopeFile = async () => {};
    const flushAllChatScopeFileUploads = async () => {};
    const getCachedChatScopeData = () => undefined;
    const getChatScopeWriteSeq = () => 0;
    const isChatScopedFileEntry = () => false;
    const isScopeValueEffectivelyEmpty = () => false;
    const loadChatScopeFileCached = async () => undefined;
    const nextChatScopeWriteSeq = () => 1;
    const setCachedChatScopeData = () => {};
    const trackPendingChatScopeUpload = (_f, _k, task) => task;
    const updateCachedChatScopePath = () => {};
    const uploadChatScopeFile = async () => { throw new Error('unsupported'); };
    const decodeScopePayload = value => value;
    const encodeScopePayload = value => value;
    const extension_settings = {};
    const saveSettingsDebounced = () => {};
    const parsePrettified = (_s, v) => v;
    const getOptionalGlobalFunction = name => name === 'getCurrentChatId' ? () => 'chat1' : name === 'getCurrentCharacterId' ? () => 'char1' : undefined;
    const getOptionalGlobalValue = () => undefined;
    const onTavernEvent = () => ({ stop() {} });
    const SillyTavern = { chatId: 'chat1', groupId: '' };
    const klona = value => value === undefined ? undefined : structuredClone(value);
    const _ = { get: (o, k) => o?.[k], isEqual: (a, b) => JSON.stringify(a) === JSON.stringify(b), set: (o, k, v) => { o[k] = v; } };
    const onScopeDispose = () => {};
  `;
  const output = ts.transpileModule(`${runtime}\n${source}`, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    fileName: 'chat-scoped-write-tracker-test.ts',
  }).outputText;
  const mod = await import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`);

  const scope = mod.useChatScopedDomain({
    createDefault: () => ({ entries: [] }),
    field: 'sillytavern_phone_perf_test',
    schema: { safeParse: v => ({ data: v, success: true }) },
  });
  await vue.nextTick();
  timers.length = 0;

  const spreadIds = vue.computed(() => [...scope.data.value.entries].map(item => `${item.id}:${item.favorite}`));
  assert.deepEqual(spreadIds.value, []);

  scope.data.value.entries.push({ id: 'a', favorite: false });
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 900);
  await vue.nextTick();
  assert.deepEqual(spreadIds.value, ['a:false']);

  scope.data.value.entries.find(item => item.id === 'a').favorite = true;
  assert.equal(timers.length, 2);
  await vue.nextTick();
  assert.deepEqual(spreadIds.value, ['a:true']);

  for (const item of scope.data.value.entries) {
    item.favorite = false;
  }
  assert.equal(timers.length, 3);
  await vue.nextTick();
  assert.deepEqual(spreadIds.value, ['a:false']);

  scope.data.value.entries.filter(item => item.id === 'a')[0].favorite = true;
  assert.equal(timers.length, 4);
  await vue.nextTick();
  assert.deepEqual(spreadIds.value, ['a:true']);

  scope.data.value.entries.splice(0, 1);
  assert.equal(timers.length, 5);
  assert.equal(scope.data.value.entries.length, 0);
  await vue.nextTick();
  assert.deepEqual(spreadIds.value, []);
  assert.equal(vue.toRaw(scope.data.value) === vue.toRaw(vue.toRaw(scope.data.value)), true);
});

test('chatScoped debounces at 900ms, yields async uploads, and PhoneOverlay flushes pending saves on hide', async () => {
  const [chatScoped, overlay] = await Promise.all([
    readSource('src/store/chatScoped.ts'),
    readSource('src/components/PhoneOverlay.vue'),
  ]);
  assert.match(chatScoped, /window\.setTimeout\(\(\) => commitCurrentScope\(false\), 900\)/u);
  assert.match(chatScoped, /await yieldToMainThread\(\);/u);
  assert.match(chatScoped, /export function flushPendingChatScopedDomains\(\)/u);
  assert.match(overlay, /flushPendingChatScopedDomains/u);
  assert.match(overlay, /visibilitychange/u);
  assert.match(overlay, /pagehide/u);
});

test('mobile WebView list rows use content-visibility and avoid GPU-heavy backdrop-filter blur', async () => {
  const [reader, stats, globalCss] = await Promise.all([
    readSource('src/apps/reader/ReaderApp.vue'),
    readSource('src/apps/stats/StatsApp.vue'),
    readSource('src/global.css'),
  ]);
  assert.doesNotMatch(reader, /backdrop-filter:\s*blur/u);
  assert.doesNotMatch(stats, /backdrop-filter:\s*blur/u);
  assert.match(reader, /\.pc-message-card\s*\{[^}]*content-visibility:\s*auto/u);
  assert.match(globalCss, /\.pc-phone-root \.pc-list-row\s*\{[^}]*content-visibility:\s*auto/u);
});
