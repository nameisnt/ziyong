/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { z } from 'zod';

const diaryGenerationSource = await readFile(new URL('../../src/core/diaryGeneration.ts', import.meta.url), 'utf8');
const diaryAppSource = await readFile(new URL('../../src/apps/diary/DiaryApp.vue', import.meta.url), 'utf8');
const diaryPreviewSource = await readFile(new URL('../../src/apps/diary/DiaryPreviewPage.vue', import.meta.url), 'utf8');

async function loadDiaryGenerationModule() {
  globalThis.z = z;
  const stubbed = diaryGenerationSource
    .replace(
      "import { captureContentCleanupSnapshot } from '@/util/contentCleanup';",
      'const captureContentCleanupSnapshot = name => ({ presetName: name || "" });',
    )
    .replace(
      "import { GenerationRequestPartsSchema } from '@/type/generation';",
      'const GenerationRequestPartsSchema = z.object({ appPrompt: z.string(), context: z.string().default(""), outputFormat: z.string(), taskInstruction: z.string(), taskTemplateVariables: z.record(z.string(), z.string()).default({}), userRequirement: z.string().default("") });',
    )
    .replace(
      "import { parseSimpleXmlResult } from '@/util/generation';",
      'const parseSimpleXmlResult = raw => ({ ok: false, raw, warnings: [] });',
    )
    .replace(
      "import { parseConfiguredOutput } from '@/util/outputParsing';",
      'const parseConfiguredOutput = (_id, _raw, _schema, fallback) => fallback();',
    )
    .replace("import { getSourceLastFloor } from '@/util/sourceFloor';", 'const getSourceLastFloor = () => 12;')
    .replace(
      "import { parseTaggedOutputCandidates } from '@/util/parseCandidates';",
      'const parseTaggedOutputCandidates = (raw, _tag, parseCandidate) => parseCandidate(raw);',
    )
    .replace(
      "import { parsePrettified } from '@/util/zod';",
      'const parsePrettified = (schema, value) => schema.parse(value);',
    );

  const transpiled = ts.transpileModule(stubbed, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  return import(`data:text/javascript;base64,${Buffer.from(transpiled, 'utf8').toString('base64')}`);
}

test('read-reaction adapter keeps specialPrompt, sourceContent context, and read-reaction task instruction', async () => {
  const { createDiaryReadReactionGenerationAdapter } = await loadDiaryGenerationModule();
  const adapter = createDiaryReadReactionGenerationAdapter({
    createEntry: () => null,
  });

  const request = adapter.buildRequest({
    appPrompt: '普通日记预设',
    bookId: 'book-1',
    bookTitle: '爱丽丝的日记',
    entryId: 'entry-1',
    occurredAt: '雨夜',
    outputFormat: '<日记>格式</日记>',
    perspective: { name: '爱丽丝' },
    sourceBookId: 'book-0',
    sourceContent: '今天我其实一直想跟她道歉。',
    sourceEntryId: 'entry-0',
    sourceTitle: '未寄出的话',
    specialPrompt: '请写出读完日记后的私密反应。',
    userRequirement: '克制一点',
    versionId: 'v-1',
  });

  assert.equal(request.appPrompt, '请写出读完日记后的私密反应。');
  assert.match(request.context, /以下是被阅读的日记正文，请先读完再写读后反应：/u);
  assert.match(request.context, /今天我其实一直想跟她道歉。/u);
  assert.match(request.taskInstruction, /请严格以爱丽丝的第一人称书写读后反应/u);
  assert.match(request.taskInstruction, /反应发生或写作时间：雨夜/u);
  assert.equal(request.userRequirement, '克制一点');

  const emptyContextRequest = adapter.buildRequest({
    appPrompt: '普通日记预设',
    bookId: 'book-1',
    bookTitle: '爱丽丝的日记',
    entryId: 'entry-1',
    occurredAt: '',
    outputFormat: '<日记>格式</日记>',
    perspective: { name: '爱丽丝' },
    sourceBookId: '',
    sourceContent: '   ',
    sourceEntryId: '',
    sourceTitle: '',
    specialPrompt: '请写出读完日记后的私密反应。',
    userRequirement: '',
    versionId: '',
  });
  assert.equal(emptyContextRequest.context, '');
});

test('read-reaction and normal diary adapters append a version on auto-save rewrite', async () => {
  const { createDiaryGenerationAdapter, createDiaryReadReactionGenerationAdapter } = await loadDiaryGenerationModule();
  const calls = [];
  const storeStub = {
    appendEntryVersion: (bookId, entryId, input) => {
      calls.push({ type: 'append', bookId, entryId, input });
      return {
        entry: { id: entryId, title: input.title, content: input.content },
        version: { id: 'ver-2' },
      };
    },
    createEntry: input => {
      calls.push({ type: 'create', input });
      return {
        book: { id: input.bookId || 'book-new' },
        entry: { id: 'entry-new', title: input.title, content: input.content },
      };
    },
  };

  const reactionAdapter = createDiaryReadReactionGenerationAdapter(storeStub);
  const rewrittenReaction = await reactionAdapter.save(
    { title: '重写后的读后感', content: '她指尖微微发凉。', occurredAt: '当晚' },
    {
      config: {
        appPrompt: '普通日记',
        bookId: 'book-reader',
        bookTitle: '爱丽丝的日记',
        entryId: 'reaction-entry-1',
        occurredAt: '当晚',
        outputFormat: '',
        perspective: { name: '爱丽丝' },
        sourceBookId: 'book-author',
        sourceContent: '原日记正文',
        sourceEntryId: 'diary-1',
        sourceTitle: '原日记',
        specialPrompt: '阅读反应预设',
        userRequirement: '',
        versionId: 'ver-1',
      },
      generationRecord: { actionId: 'read-reaction' },
      replay: { tavernPresetName: 'preset-a' },
      source: { messages: [] },
    },
  );
  assert.equal(rewrittenReaction.entityId, 'reaction-entry-1');
  assert.equal(rewrittenReaction.versionId, 'ver-2');
  assert.equal(calls[0]?.type, 'append');
  assert.equal(calls[0]?.bookId, 'book-reader');
  assert.equal(calls[0]?.entryId, 'reaction-entry-1');

  const diaryAdapter = createDiaryGenerationAdapter(storeStub);
  const rewrittenDiary = await diaryAdapter.save(
    { title: '重写后的日记', content: '今天下雨了。', occurredAt: '雨夜' },
    {
      config: {
        appPrompt: '普通日记',
        bookId: 'book-1',
        bookTitle: '日记本',
        entryId: 'diary-entry-1',
        occurredAt: '雨夜',
        outputFormat: '',
        perspective: { name: '主角' },
        userRequirement: '',
        versionId: 'ver-1',
      },
      generationRecord: { actionId: 'generate' },
      replay: { tavernPresetName: 'preset-a' },
      source: { messages: [] },
    },
  );
  assert.equal(rewrittenDiary.entityId, 'diary-entry-1');
  assert.equal(rewrittenDiary.versionId, 'ver-2');
  assert.equal(calls[1]?.type, 'append');

  const createdReaction = await reactionAdapter.save(
    { title: '新读后感', content: '新内容', occurredAt: '' },
    {
      config: {
        appPrompt: '普通日记',
        bookId: '',
        bookTitle: '爱丽丝的日记',
        entryId: '',
        occurredAt: '',
        outputFormat: '',
        perspective: { name: '爱丽丝' },
        sourceBookId: 'book-author',
        sourceContent: '原日记正文',
        sourceEntryId: 'diary-1',
        sourceTitle: '原日记',
        specialPrompt: '阅读反应预设',
        userRequirement: '',
        versionId: '',
      },
      generationRecord: { actionId: 'read-reaction' },
      replay: { tavernPresetName: '' },
      source: { messages: [] },
    },
  );
  assert.equal(createdReaction.entityId, 'entry-new');
  assert.equal(calls[2]?.type, 'create');
});

test('DiaryApp routes read-reaction rewrites through reaction-generate with replay, sourceContent, and failed-draft recovery', () => {
  assert.match(diaryAppSource, /if \(entry\.kind === 'read-reaction'\) \{\s*phone\.pushPage\('reaction-generate', '重写阅读反应'/u);
  assert.match(diaryAppSource, /restoreGenerationReplayDraft\(replay, reactionDraft\)/u);
  assert.match(diaryAppSource, /savedSourceContent = typeof replayConfig\.sourceContent === 'string'/u);
  assert.match(diaryAppSource, /:replay-source="rewriteReactionReplaySource"/u);
  assert.match(diaryAppSource, /referenceItems: selectedReferences\.value\.map/u);
  assert.match(diaryAppSource, /if \(preview\.rewriteKind === 'read-reaction'\)/u);
  assert.match(diaryAppSource, /const target = readFailedDraftTarget\(draft\.context\);/u);
  assert.match(diaryPreviewSource, /isReaction\?: boolean;/u);
});
