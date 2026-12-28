/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../../src/util/markdown.ts', import.meta.url), 'utf8');
const output = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  fileName: 'markdown.ts',
}).outputText;
const { renderMarkdown } = await import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`);

test('consecutive ordered Markdown items remain one numbered list', () => {
  assert.equal(renderMarkdown('1. first\n2. second'), '<ol><li>first</li><li>second</li></ol>');
});

test('switching between unordered and ordered lists preserves both list types', () => {
  assert.equal(
    renderMarkdown('- alpha\n- beta\n1. first\n2. second'),
    '<ul><li>alpha</li><li>beta</li></ul><ol><li>first</li><li>second</li></ol>',
  );
});

test('inline markdown supports bold-italic, underscore bold, strikethrough, inner single star, and protects inline code', () => {
  assert.equal(renderMarkdown('***重点斜体***'), '<p><strong><em>重点斜体</em></strong></p>');
  assert.equal(renderMarkdown('**3*4=12** 和 **“引用”**'), '<p><strong>3*4=12</strong> 和 <strong>“引用”</strong></p>');
  assert.equal(renderMarkdown('他__真的很强__，但 foo__bar__baz 不变'), '<p>他<strong>真的很强</strong>，但 foo__bar__baz 不变</p>');
  assert.equal(renderMarkdown('~~划掉~~ 和 `**code**`'), '<p><del>划掉</del> 和 <code>**code**</code></p>');
});

test('splitLinesAsParagraphs emits separate paragraph elements for every line so first-line indent applies to all paragraphs', () => {
  assert.equal(
    renderMarkdown('第一段\n第二段\n第三段', { splitLinesAsParagraphs: true }),
    '<p>第一段</p><p>第二段</p><p>第三段</p>',
  );
  assert.equal(renderMarkdown('第一段\n第二段'), '<p>第一段<br>第二段</p>');
});
