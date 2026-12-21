/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const readSource = relativePath => readFile(new URL(`../../${relativePath}`, import.meta.url), 'utf8');

async function loadResolveTheaterTypeName() {
  const source = await readSource('src/store/theater.ts');
  const match = source.match(/export function resolveTheaterTypeName[\s\S]*?\n\}/u);
  assert.ok(match, 'resolveTheaterTypeName should be exported from src/store/theater.ts');
  const compiled = ts.transpileModule(match[0], {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
  return mod.resolveTheaterTypeName;
}

test('resolveTheaterTypeName follows renamed type prompt by typeId and falls back cleanly', async () => {
  const resolveTheaterTypeName = await loadResolveTheaterTypeName();
  const promptNames = new Map([['tp_1', '古代甜日常']]);
  const resolvePrompt = id => promptNames.get(id);

  // Renamed type prompt: uses current name rather than stale generation-time typeName.
  assert.equal(resolveTheaterTypeName({ typeId: 'tp_1', typeName: '古风日常' }, resolvePrompt), '古代甜日常');

  // Deleted type prompt: falls back to saved entry.typeName.
  assert.equal(resolveTheaterTypeName({ typeId: 'tp_deleted', typeName: '已删类型' }, resolvePrompt), '已删类型');

  // Custom type without typeId: keeps custom name or defaults to 未分类小剧场.
  assert.equal(resolveTheaterTypeName({ typeName: '自定义类型' }, resolvePrompt), '自定义类型');
  assert.equal(resolveTheaterTypeName({ typeName: '   ' }, resolvePrompt), '未分类小剧场');
});

test('TheaterApp, detail page, references, favorites, and content sources resolve live type names', async () => {
  const [theaterApp, detailPage, references, favorites, sources] = await Promise.all([
    readSource('src/apps/theater/TheaterApp.vue'),
    readSource('src/apps/theater/TheaterEntryDetailPage.vue'),
    readSource('src/apps/builtinReferences.ts'),
    readSource('src/apps/builtinFavorites.ts'),
    readSource('src/apps/builtinContentSources.ts'),
  ]);

  assert.match(theaterApp, /function getEntryTypeName[\s\S]*resolveTheaterTypeName/u);
  assert.match(theaterApp, /const label = getEntryTypeName\(entry\);/u);
  assert.match(theaterApp, /const typeKey = getEntryTypeName\(entry\);/u);
  assert.match(theaterApp, /entry\.title\.toLowerCase\(\)\.includes\(normalized\) \|\| typeKey\.toLowerCase\(\)\.includes\(normalized\)/u);
  assert.match(detailPage, /const resolvedTypeName = computed\(\(\) => resolveTheaterTypeName/u);
  assert.match(detailPage, /:context-label="resolvedTypeName"/u);
  assert.match(detailPage, /:label="resolvedTypeName"/u);
  assert.match(references, /resolveTheaterTypeName\(entry, id => prompts\.getTypePrompt\(id\)\?\.name\)/u);
  assert.match(favorites, /resolveTheaterTypeName\(entry, id => prompts\.getTypePrompt\(id\)\?\.name\)/u);
  assert.match(sources, /resolveTheaterTypeName\(entry, id => prompts\.getTypePrompt\(id\)\?\.name\)/u);
});
