/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const readSource = relativePath => readFile(new URL(`../../${relativePath}`, import.meta.url), 'utf8');

async function loadExportedFunction(relativePath, fnName) {
  const source = await readSource(relativePath);
  const pattern = new RegExp(`export function ${fnName}[\\s\\S]*?\\n\\}`, 'u');
  const match = source.match(pattern);
  assert.ok(match, `${fnName} should be exported from ${relativePath}`);
  const compiled = ts.transpileModule(match[0], {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
  return mod[fnName];
}

test('resolveExtraTypeName follows renamed type prompt by typeId and falls back cleanly', async () => {
  const resolveExtraTypeName = await loadExportedFunction('src/store/extras.ts', 'resolveExtraTypeName');
  const promptNames = new Map([['tp_extra_1', '现代婚后日常']]);
  const resolvePrompt = id => promptNames.get(id);

  assert.equal(resolveExtraTypeName({ typeId: 'tp_extra_1', typeName: '现代甜宠' }, resolvePrompt), '现代婚后日常');
  assert.equal(resolveExtraTypeName({ typeId: 'tp_deleted', typeName: '已删番外类型' }, resolvePrompt), '已删番外类型');
  assert.equal(resolveExtraTypeName({ typeName: '自定义番外' }, resolvePrompt), '自定义番外');
  assert.equal(resolveExtraTypeName({ typeName: '   ' }, resolvePrompt), '未分类番外');
});

test('resolveForumTypeName follows renamed type prompt by typeId and preserves untyped boards', async () => {
  const resolveForumTypeName = await loadExportedFunction('src/store/forum.ts', 'resolveForumTypeName');
  const promptNames = new Map([['tp_forum_1', '吃瓜广场']]);
  const resolvePrompt = id => promptNames.get(id);

  assert.equal(
    resolveForumTypeName({ typeId: 'tp_forum_1', typeName: '八卦区', typePrompt: '旧规则' }, resolvePrompt),
    '吃瓜广场',
  );
  assert.equal(
    resolveForumTypeName({ typeId: 'tp_deleted', typeName: '已删板块类型', typePrompt: '旧规则' }, resolvePrompt),
    '已删板块类型',
  );
  assert.equal(resolveForumTypeName({ typeId: '', typeName: '', typePrompt: '自定义规则' }, resolvePrompt), '自定义');
  assert.equal(resolveForumTypeName({ typeId: '', typeName: '', typePrompt: '' }, resolvePrompt), '');
});

test('Extras, Forum, favorites, content sources, receivers, and workbench resolve live type names', async () => {
  const [extrasApp, forumApp, favorites, sources, receivers, runner] = await Promise.all([
    readSource('src/apps/extras/ExtrasApp.vue'),
    readSource('src/apps/forum/ForumApp.vue'),
    readSource('src/apps/builtinFavorites.ts'),
    readSource('src/apps/builtinContentSources.ts'),
    readSource('src/apps/contentReceivers.ts'),
    readSource('src/apps/workbench/runner.ts'),
  ]);

  assert.match(extrasApp, /function getBookTypeName[\s\S]*resolveExtraTypeName/u);
  assert.match(extrasApp, /subtitle: `\$\{getBookTypeName\(book\)\} · \$\{book\.chapters\.length\} 章`/u);
  assert.match(extrasApp, /bookDraft\.typeName = editingBook\.value \? getBookTypeName\(editingBook\.value\) : ''/u);
  assert.match(extrasApp, /chapterGenerationDraft\.typeName = prompt\?\.name \|\| book\?\.typeName \|\| ''/u);
  assert.match(extrasApp, /chapterGenerationDraft\.typeName = liveRecordPrompt\?\.name \|\| generationRecord\.typeName/u);

  assert.match(forumApp, /resolveForumTypeName\(board, resolveForumPromptName\)/u);
  assert.match(favorites, /resolveExtraTypeName\(book,/u);
  assert.match(sources, /resolveExtraTypeName\(book,/u);
  assert.match(sources, /resolveForumTypeName\(board,/u);
  assert.match(receivers, /resolveExtraTypeName\(book,/u);
  assert.match(runner, /resolveExtraTypeName\(book,/u);
  assert.match(runner, /resolveForumTypeName\(board,/u);
});
