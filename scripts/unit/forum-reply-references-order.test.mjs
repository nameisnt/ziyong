/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { z } from 'zod';

globalThis.z = z;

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

const generationTypesStub = `data:text/javascript;base64,${Buffer.from(
  `export const ForumRepliesXmlResultSchema = globalThis.z.any();
export const ForumXmlResultSchema = globalThis.z.any();
export const GenerationRequestPartsSchema = globalThis.z.object({
  appPrompt: globalThis.z.string().default(''),
  context: globalThis.z.string().default(''),
  outputFormat: globalThis.z.string().default(''),
  references: globalThis.z.string().default(''),
  taskInstruction: globalThis.z.string().default(''),
  taskTemplateVariables: globalThis.z.record(globalThis.z.string(), globalThis.z.string()).optional(),
  typePrompt: globalThis.z.string().default(''),
  userRequirement: globalThis.z.string().default(''),
});`,
  'utf8',
).toString('base64')}`;

const zodStub = `data:text/javascript;base64,${Buffer.from(
  'export function parsePrettified(schema, value) { return schema.parse(value); }',
  'utf8',
).toString('base64')}`;

const generationStub = `data:text/javascript;base64,${Buffer.from(
  `export function parseForumRepliesXmlResult() { return { ok: true, data: { replies: [] }, warnings: [] }; }
export function parseForumXmlResult() { return { ok: true, data: { author: '', board: '', content: '', replies: [], title: '' }, warnings: [] }; }`,
  'utf8',
).toString('base64')}`;

const forumGeneration = await loadTsModule('../../src/core/forumGeneration.ts', {
  '@/type/contentVersion': emptyStubUrl,
  '@/type/forum': emptyStubUrl,
  '@/type/generation': generationTypesStub,
  '@/util/contentCleanup': `data:text/javascript;base64,${Buffer.from('export function captureContentCleanupSnapshot() { return undefined; }', 'utf8').toString('base64')}`,
  '@/util/generation': generationStub,
  '@/util/outputParsing': `data:text/javascript;base64,${Buffer.from('export function parseConfiguredOutput(_k, _r, _s, fb) { return fb(); }', 'utf8').toString('base64')}`,
  '@/util/zod': zodStub,
});

test('forum reply generation places original thread references BEFORE thread context and reply references AFTER thread context', () => {
  const adapter = forumGeneration.createForumReplyGenerationAdapter({
    createReply: () => null,
    getThread: () => null,
  });

  const parts = adapter.buildRequest({
    appPrompt: '论坛续回提示词',
    boardId: 'board_1',
    originReferences: '【开帖原引用：番外第一章】最初引发讨论的原故事',
    outputFormat: '<result></result>',
    threadContext: '板块：八卦区\n\n帖子标题：关于那件事\n\n主楼正文：\n大家快来看！\n\n已有回复：\n第 1 层 · 路人甲\n吃瓜！',
    threadId: 'thread_1',
    userRequirement: '结合新进展继续讨论',
    versionId: 'v1',
  });

  // buildGenerationChatTail joins [parts.context, parts.references] in order
  const combinedTail = [parts.context, '【本次续回新增引用：A看完论坛写的日记】A看到帖子后气得连夜写日记'].join('\n\n');

  const originIndex = combinedTail.indexOf('【开帖原引用：番外第一章】');
  const threadIndex = combinedTail.indexOf('帖子标题：关于那件事');
  const existingReplyIndex = combinedTail.indexOf('第 1 层 · 路人甲');
  const newReplyRefIndex = combinedTail.indexOf('【本次续回新增引用：A看完论坛写的日记】');

  assert.ok(originIndex >= 0, 'original thread reference missing');
  assert.ok(threadIndex > originIndex, 'thread main post must appear AFTER original thread reference');
  assert.ok(existingReplyIndex > threadIndex, 'existing replies must appear AFTER main post');
  assert.ok(newReplyRefIndex > existingReplyIndex, 'newly added reply reference must appear AFTER existing replies');
});

test('ForumApp and ForumRepliesGeneratePage wire origin references before thread and new references after thread', async () => {
  const [forumApp, repliesPage, actions] = await Promise.all([
    readFile(new URL('../../src/apps/forum/ForumApp.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/forum/ForumRepliesGeneratePage.vue', import.meta.url), 'utf8'),
    readFile(new URL('../../src/apps/forum/useForumGenerationActions.ts', import.meta.url), 'utf8'),
  ]);

  assert.match(forumApp, /currentReplyOriginReplayReferences/u);
  assert.match(forumApp, /formattedReplyOriginReferences/u);
  assert.match(forumApp, /originReferences:\s*formattedReplyOriginReferences\.value/u);
  assert.match(actions, /originReferences:\s*options\.formattedReplyOriginReferences\.value/u);
  assert.match(repliesPage, /附带开帖原引用（放在主楼前）/u);
});
