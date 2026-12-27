/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const readSource = relativePath => readFile(new URL(`../../${relativePath}`, import.meta.url), 'utf8');

async function loadReaderScrollMemory() {
  const source = await readSource('src/util/readerScrollMemory.ts');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

test('readerScrollMemory builds stable keys, remembers positions, clears top positions, and enforces LRU bound', async () => {
  const { buildReaderScrollKey, clearReaderScrollPosition, getReaderScrollPosition, saveReaderScrollPosition } =
    await loadReaderScrollMemory();

  assert.equal(buildReaderScrollKey('theater', ['entry-1', 'v2']), 'theater::entry-1:v2');
  assert.equal(buildReaderScrollKey('', ['entry-1']), '');
  assert.equal(buildReaderScrollKey('theater', []), '');

  const key = buildReaderScrollKey('theater', ['entry-1', 'v1']);
  assert.equal(getReaderScrollPosition(key), 0);

  saveReaderScrollPosition(key, 420.6);
  assert.equal(getReaderScrollPosition(key), 421);

  // Near-top scroll clears entry instead of keeping noise
  saveReaderScrollPosition(key, 10);
  assert.equal(getReaderScrollPosition(key), 0);

  // Explicit clear works
  saveReaderScrollPosition(key, 300);
  clearReaderScrollPosition(key);
  assert.equal(getReaderScrollPosition(key), 0);

  // LRU cap evicts oldest entries past 80
  for (let i = 0; i < 85; i += 1) {
    saveReaderScrollPosition(`diary::e${i}`, 100 + i);
  }
  assert.equal(getReaderScrollPosition('diary::e0'), 0);
  assert.equal(getReaderScrollPosition('diary::e4'), 0);
  assert.equal(getReaderScrollPosition('diary::e5'), 105);
  assert.equal(getReaderScrollPosition('diary::e84'), 184);
});

test('mid-stream interruption preserves partial output as failed draft and ReaderDetailShell wires scroll memory', async () => {
  const [service, shell] = await Promise.all([
    readSource('src/core/generationService.ts'),
    readSource('src/components/ReaderDetailShell.vue'),
  ]);

  assert.match(service, /let lastStreamedRaw = ''/u);
  assert.match(service, /生成中途中断（已保留已输出的半截内容/u);
  assert.match(service, /if \(wasManuallyStopped \|\| !partialRaw\) throw error/u);

  assert.match(shell, /buildReaderScrollKey/u);
  assert.match(shell, /restoreOrResetReaderScroll/u);
  assert.match(shell, /flushCurrentScrollPosition/u);
  assert.match(shell, /saveReaderScrollPosition\(key, scroller\.scrollTop, \{ persist: false \}\)/u);
  assert.match(shell, /\.pc-reader-tool\.snapping\s*\{/u);
  assert.match(shell, /will-change:\s*transform,\s*opacity/u);
});

test('readerScrollMemory defers sessionStorage writes when persist is false until explicitly flushed', async () => {
  let setItemCalls = 0;
  let stored = '';
  const prevStorage = globalThis.sessionStorage;
  globalThis.sessionStorage = {
    getItem: () => stored || null,
    setItem: (_k, value) => {
      setItemCalls += 1;
      stored = value;
    },
  };
  try {
    const { flushReaderScrollMemory, getReaderScrollPosition, saveReaderScrollPosition } =
      await loadReaderScrollMemory();
    saveReaderScrollPosition('reader::chat:1', 320, { persist: false });
    saveReaderScrollPosition('reader::chat:1', 640, { persist: false });
    assert.equal(getReaderScrollPosition('reader::chat:1'), 640);
    assert.equal(setItemCalls, 0);

    flushReaderScrollMemory();
    assert.equal(setItemCalls, 1);
    assert.match(stored, /"reader::chat:1",640/u);

    // Calling flush again when clean does not re-write sessionStorage
    flushReaderScrollMemory();
    assert.equal(setItemCalls, 1);
  } finally {
    globalThis.sessionStorage = prevStorage;
  }
});
