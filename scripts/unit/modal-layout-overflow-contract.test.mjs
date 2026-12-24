/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const readSource = relativePath => readFile(new URL(`../../${relativePath}`, import.meta.url), 'utf8');

test('global modal backdrop bounds its grid cell so tall modals cannot be pushed off-screen', async () => {
  const globalCss = await readSource('src/global.css');
  const match = globalCss.match(/\.pc-phone-root \.pc-modal-backdrop\s*\{([^}]*)\}/u);
  assert.ok(match, 'expected .pc-phone-root .pc-modal-backdrop rule in src/global.css');
  const body = match[1];
  assert.match(body, /grid-template-columns:\s*minmax\(0,\s*1fr\)/u);
  assert.match(body, /grid-template-rows:\s*minmax\(0,\s*1fr\)/u);
  assert.match(body, /overflow:\s*hidden/u);
});

test('VersionManagerModal teleports to the phone shell and constrains card overflow', async () => {
  const source = await readSource('src/components/VersionManagerModal.vue');
  assert.match(source, /<Teleport v-if="open" to="#tavern-phone-root \.pc-phone-shell">/u);
  const match = source.match(/\.pc-version-manager-card\s*\{([^}]*)\}/u);
  assert.ok(match, 'expected .pc-version-manager-card rule');
  const body = match[1];
  assert.match(body, /min-height:\s*0/u);
  assert.match(body, /overflow:\s*hidden/u);
  assert.match(body, /max-height:\s*min\(/u);
});

test('ForumReplyEditDialog declares an explicit responsive width so it does not shrink-wrap inside the grid backdrop', async () => {
  const source = await readSource('src/apps/forum/ForumReplyEditDialog.vue');
  const match = source.match(/\.pc-forum-reply-edit-dialog\s*\{([^}]*)\}/u);
  assert.ok(match, 'expected .pc-forum-reply-edit-dialog rule in ForumReplyEditDialog.vue');
  const body = match[1];
  assert.match(body, /width:\s*min\(/u);
  assert.match(body, /max-height:/u);
});

test('WorkbenchCopyModal uses a bounded flex column so long workflow lists scroll instead of clipping actions', async () => {
  const source = await readSource('src/apps/workbench/WorkbenchCopyModal.vue');
  const dialogMatch = source.match(/\.pc-workbench-copy-dialog\s*\{([^}]*)\}/u);
  const listMatch = source.match(/\.pc-workbench-copy-list\s*\{([^}]*)\}/u);
  assert.ok(dialogMatch && listMatch, 'expected WorkbenchCopyModal dialog and list rules');
  assert.match(dialogMatch[1], /display:\s*flex/u);
  assert.match(dialogMatch[1], /flex-direction:\s*column/u);
  assert.match(dialogMatch[1], /min-height:\s*0/u);
  assert.match(listMatch[1], /flex:\s*1 1 auto/u);
  assert.match(listMatch[1], /min-height:\s*0/u);
  assert.match(listMatch[1], /overflow-y:\s*auto/u);
});

test('ExtensionTransfer detail modal teleports to the phone shell and uses card surface spacing', async () => {
  const source = await readSource('src/apps/extension-transfer/ExtensionTransferApp.vue');
  assert.match(source, /<Teleport v-if="detailDraft" to="#tavern-phone-root \.pc-phone-shell">/u);
  assert.match(source, /class="pc-section-card pc-modal-dialog pc-extension-detail"/u);
  const backdropMatch = source.match(/\.pc-extension-detail-backdrop\s*\{([^}]*)\}/u);
  assert.ok(backdropMatch, 'expected .pc-extension-detail-backdrop rule');
  assert.match(backdropMatch[1], /--pc-modal-z:/u);
});
