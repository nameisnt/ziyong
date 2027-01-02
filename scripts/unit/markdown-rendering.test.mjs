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
const readerContentSource = await readFile(new URL('../../src/util/readerContent.ts', import.meta.url), 'utf8');
const readerContentOutput = ts.transpileModule(readerContentSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  fileName: 'readerContent.ts',
}).outputText;
const { formatReaderContent } = await import(
  `data:text/javascript;base64,${Buffer.from(readerContentOutput).toString('base64')}`
);

test('consecutive ordered Markdown items remain one numbered list', () => {
  assert.equal(renderMarkdown('1. first\n2. second'), '<ol><li>first</li><li>second</li></ol>');
});

test('ordered lists separated by blank lines or paragraphs preserve their starting numbers', () => {
  assert.equal(
    renderMarkdown('1. 第一条\n\n2. 第二条\n\n3. 第三条'),
    '<ol><li>第一条</li></ol><ol start="2"><li>第二条</li></ol><ol start="3"><li>第三条</li></ol>',
  );
  assert.equal(
    renderMarkdown('1. 第一条\n补充说明\n2. 第二条\n3. 第三条'),
    '<ol><li>第一条</li></ol><p>补充说明</p><ol start="2"><li>第二条</li><li>第三条</li></ol>',
  );
  assert.equal(
    renderMarkdown('0. 序言\n1. 正文'),
    '<ol start="0"><li>序言</li><li>正文</li></ol>',
  );
  assert.equal(
    renderMarkdown('2) 第二项\n3) 第三项'),
    '<ol start="2"><li>第二项</li><li>第三项</li></ol>',
  );
});

test('blankLineBetweenLines formatting keeps ordered list numbering instead of resetting every line to 1.', () => {
  const formatted = formatReaderContent('1. 第一条\n2. 第二条\n3. 第三条', {
    blankLineBetweenLines: true,
    firstLineIndent: false,
  });
  assert.equal(
    renderMarkdown(formatted),
    '<ol><li>第一条</li></ol><ol start="2"><li>第二条</li></ol><ol start="3"><li>第三条</li></ol>',
  );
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
