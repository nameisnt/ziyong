/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadDebouncedPersist() {
  const source = await readFile(new URL('../../src/util/debouncedPersist.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

test('createDebouncedPersist coalesces rapid mutations and flushes synchronously on demand', async () => {
  const { createDebouncedPersist, flushPendingSettingsPersists } = await loadDebouncedPersist();

  let calls = 0;
  let lastValue = 0;
  let current = 0;
  const ctrl = createDebouncedPersist(() => {
    calls += 1;
    lastValue = current;
  }, 40);

  for (let i = 1; i <= 10; i += 1) {
    current = i;
    ctrl.schedule();
  }
  assert.equal(calls, 0);

  // Global flush immediately commits latest value once
  flushPendingSettingsPersists();
  assert.equal(calls, 1);
  assert.equal(lastValue, 10);

  // Flushing again when nothing is pending is a no-op
  flushPendingSettingsPersists();
  assert.equal(calls, 1);

  // Timer-based coalescing fires once after delay
  current = 20;
  ctrl.schedule();
  current = 21;
  ctrl.schedule();
  await new Promise(resolve => setTimeout(resolve, 75));
  assert.equal(calls, 2);
  assert.equal(lastValue, 21);

  // Cancel drops pending write
  current = 99;
  ctrl.schedule();
  ctrl.cancel();
  await new Promise(resolve => setTimeout(resolve, 75));
  assert.equal(calls, 2);

  ctrl.dispose();
});
