/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const readSource = relativePath => readFile(new URL(`../../${relativePath}`, import.meta.url), 'utf8');

async function loadFloatBallEdgeDockModule() {
  const source = await readSource('src/util/floatBallEdgeDock.ts');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

test('floatBallEdgeDock detects mobile viewports and resolves edge-snapped vs free positions', async () => {
  const { isMobileFloatBallViewport, resolveFloatBallDockSide, resolveFloatBallPosition, shouldFloatBallEdgeDock } =
    await loadFloatBallEdgeDockModule();

  assert.equal(isMobileFloatBallViewport({ innerWidth: 390, matchMediaFn: () => ({ matches: false }) }), true);
  assert.equal(isMobileFloatBallViewport({ innerWidth: 1280, matchMediaFn: () => ({ matches: true }) }), true);
  assert.equal(isMobileFloatBallViewport({ innerWidth: 1280, matchMediaFn: () => ({ matches: false }) }), false);

  assert.equal(shouldFloatBallEdgeDock('mobile', true), true);
  assert.equal(shouldFloatBallEdgeDock('mobile', false), false);
  assert.equal(shouldFloatBallEdgeDock('always', false), true);
  assert.equal(shouldFloatBallEdgeDock('off', true), false);

  assert.equal(resolveFloatBallDockSide(20, 44, 390), 'left');
  assert.equal(resolveFloatBallDockSide(300, 44, 390), 'right');

  // Snapped to right edge when edge dock is active
  assert.deepEqual(
    resolveFloatBallPosition({
      x: 240,
      y: 420,
      size: 44,
      viewportWidth: 390,
      viewportHeight: 844,
      edgeDockActive: true,
      snapToEdge: true,
    }),
    { x: 346, y: 420, side: 'right' },
  );

  // Snapped to left edge when dragged past center to the left half
  assert.deepEqual(
    resolveFloatBallPosition({
      x: 110,
      y: 300,
      size: 44,
      viewportWidth: 390,
      viewportHeight: 844,
      edgeDockActive: true,
      snapToEdge: true,
    }),
    { x: 0, y: 300, side: 'left' },
  );

  // While dragging, allows moving smoothly anywhere from 0 to viewportWidth - size
  assert.deepEqual(
    resolveFloatBallPosition({
      x: 200,
      y: 300,
      size: 44,
      viewportWidth: 390,
      viewportHeight: 844,
      edgeDockActive: true,
      snapToEdge: false,
    }),
    { x: 200, y: 300, side: 'right' },
  );

  // Classic desktop mode keeps the 12px safety margin
  assert.deepEqual(
    resolveFloatBallPosition({
      x: 380,
      y: 300,
      size: 44,
      viewportWidth: 1280,
      viewportHeight: 800,
      edgeDockActive: false,
      snapToEdge: false,
    }),
    { x: 380, y: 300, side: 'left' },
  );
  assert.deepEqual(
    resolveFloatBallPosition({
      x: 1280,
      y: 300,
      size: 44,
      viewportWidth: 1280,
      viewportHeight: 800,
      edgeDockActive: false,
      snapToEdge: false,
    }),
    { x: 1224, y: 300, side: 'right' },
  );
});

test('floatBallEdgeDockMode is wired through settings schema, interface panel, and FloatingBall without horizontal overflow', async () => {
  const [schema, panel, ball] = await Promise.all([
    readSource('src/type/settings.ts'),
    readSource('src/apps/settings/SettingsInterfacePanel.vue'),
    readSource('src/components/FloatingBall.vue'),
  ]);

  assert.match(schema, /floatBallEdgeDockMode:\s*FloatBallEdgeDockMode\.default\('mobile'\)/u);
  assert.match(panel, /settings\.floatBallEdgeDockMode/u);
  assert.match(panel, /贴边半隐藏/u);
  assert.match(ball, /is-edge-tucked/u);
  assert.match(ball, /translateX\(48%\)/u);
  assert.match(ball, /translateX\(-48%\)/u);
  assert.match(ball, /\.pc-float-ball-root\s*\{[^}]*overflow:\s*hidden/u);
  assert.match(ball, /\.pc-float-ball\s*\{[^}]*position:\s*absolute/u);
});

test('reader tool positioning skips zero-size hidden containers and persists edge-dock vs free ratios', async () => {
  const { clampReaderToolDragPosition, resolveReaderToolPosition } = await loadFloatBallEdgeDockModule();

  // Hidden / unmounted container must never collapse tool position to (6, 6)
  assert.equal(
    resolveReaderToolPosition({
      containerWidth: 0,
      containerHeight: 0,
      toolWidth: 36,
      toolHeight: 36,
      side: 'right',
      xRatio: null,
      yRatio: 0.7,
      edgeDockActive: true,
    }),
    null,
  );
  assert.equal(
    clampReaderToolDragPosition({
      x: 100,
      y: 200,
      containerWidth: 0,
      containerHeight: 600,
      toolWidth: 36,
      toolHeight: 36,
      edgeDockActive: true,
      snapToEdge: true,
    }),
    null,
  );

  // Edge-dock restores right/left flush edge and proportional Y
  assert.deepEqual(
    resolveReaderToolPosition({
      containerWidth: 390,
      containerHeight: 700,
      toolWidth: 36,
      toolHeight: 36,
      side: 'right',
      xRatio: null,
      yRatio: 0.5,
      edgeDockActive: true,
    }),
    { x: 354, y: 332, side: 'right' },
  );
  assert.deepEqual(
    resolveReaderToolPosition({
      containerWidth: 390,
      containerHeight: 700,
      toolWidth: 36,
      toolHeight: 36,
      side: 'left',
      xRatio: 0,
      yRatio: 0.75,
      edgeDockActive: true,
    }),
    { x: 0, y: 495, side: 'left' },
  );

  // Dragging to the left half snaps to left edge and produces persisted ratios
  const snapped = clampReaderToolDragPosition({
    x: 90,
    y: 500,
    containerWidth: 390,
    containerHeight: 700,
    toolWidth: 36,
    toolHeight: 36,
    edgeDockActive: true,
    snapToEdge: true,
  });
  assert.equal(snapped.x, 0);
  assert.equal(snapped.side, 'left');
  assert.equal(snapped.xRatio, 0);
  assert.ok(snapped.yRatio > 0.7 && snapped.yRatio < 0.8);

  // Free desktop mode preserves custom xRatio and yRatio with safety margin
  const freeRestored = resolveReaderToolPosition({
    containerWidth: 500,
    containerHeight: 800,
    toolWidth: 36,
    toolHeight: 36,
    side: 'right',
    xRatio: 0.8,
    yRatio: 0.25,
    edgeDockActive: false,
  });
  assert.deepEqual(freeRestored, { x: 368, y: 194, side: 'right' });
});

test('ReaderDetailShell shares floatBallEdgeDockMode, persists global tool position, and tucks only the trigger', async () => {
  const [schema, store, shell] = await Promise.all([
    readSource('src/type/settings.ts'),
    readSource('src/store/settings.ts'),
    readSource('src/components/ReaderDetailShell.vue'),
  ]);

  assert.match(schema, /readerToolSide:\s*z\.enum\(\['left', 'right'\]\)\.default\('right'\)/u);
  assert.match(schema, /readerToolYRatio:\s*z\.number\(\)\.min\(0\)\.max\(1\)\.nullable\(\)\.default\(null\)/u);
  assert.match(store, /function setReaderToolPosition\(/u);
  assert.match(shell, /shouldFloatBallEdgeDock\(settingsStore\.settings\.floatBallEdgeDockMode/u);
  assert.match(shell, /settingsStore\.setReaderToolPosition\(/u);
  assert.match(shell, /shell\.clientWidth <= 0 \|\| shell\.clientHeight <= 0/u);
  assert.match(shell, /\.pc-reader-tool\.is-edge-tucked\.dock-right \.pc-reader-tool-trigger/u);
  assert.match(shell, /\.pc-reader-tool\.is-edge-tucked\.dock-left \.pc-reader-tool-trigger/u);
});
