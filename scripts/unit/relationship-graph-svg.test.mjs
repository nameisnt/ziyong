/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadSvgRenderer() {
  const source = await readFile(
    new URL('../../src/apps/relationship/relationshipGraphSvg.ts', import.meta.url),
    'utf8',
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

test('renderRelationshipGraphSvg renders LR nodes, bidirectional links, cycles, self-loops, and escapes XML', async () => {
  const { renderRelationshipGraphSvg } = await loadSvgRenderer();

  assert.equal(renderRelationshipGraphSvg([], []), '');

  const svg = renderRelationshipGraphSvg(
    [
      { id: 'a', name: '甲<script>' },
      { id: 'b', name: '乙 & 丙' },
      { id: 'c', name: '孤立角色' },
    ],
    [
      { id: 'l1', fromId: 'a', toId: 'b', label: '信任' },
      { id: 'l2', fromId: 'b', toId: 'a', label: '防备' },
      { id: 'l3', fromId: 'a', toId: 'a', label: '自省' },
    ],
    'test-rel',
  );

  assert.match(svg, /^<svg\b/u);
  assert.match(svg, /<\/svg>$/u);
  assert.doesNotMatch(svg, /<script>/u);
  assert.match(svg, /甲&lt;script&gt;/u);
  assert.match(svg, /乙 &amp; 丙/u);
  assert.match(svg, /孤立角色/u);
  assert.match(svg, /信任/u);
  assert.match(svg, /防备/u);
  assert.match(svg, /自省/u);
  assert.equal((svg.match(/class="pc-rel-node"/gu) || []).length, 3);
  assert.equal((svg.match(/class="pc-rel-edge"/gu) || []).length, 3);
  assert.equal((svg.match(/class="pc-rel-edge-label"/gu) || []).length, 3);
});
