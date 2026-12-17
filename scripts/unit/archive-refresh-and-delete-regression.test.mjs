/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = relativePath => readFile(new URL(`../../${relativePath}`, import.meta.url), 'utf8');

test('floor backup cache invalidates on every write, delete, replace, and manual plugin refresh', async () => {
  const floorBackup = await read('src/util/chatFloorBackup.ts');
  const session = await read('src/apps/archive/useChatArchiveCatalogSession.ts');
  const contextBar = await read('src/components/home/HomeContextBar.vue');

  assert.match(floorBackup, /export function getChatFloorBackupRevision\(/u);
  assert.match(floorBackup, /export function bumpChatFloorBackupRevision\(/u);
  for (const fn of ['saveChatFloorBackup', 'deleteChatFloorBackup', 'replaceChatFloorBackups']) {
    const start = floorBackup.indexOf(`export async function ${fn}`);
    const end = floorBackup.indexOf('\n}', start);
    assert.ok(start >= 0 && end > start, `${fn} function must exist`);
    assert.match(floorBackup.slice(start, end), /bumpChatFloorBackupRevision\(\)/u, `${fn} must bump floor backup revision`);
  }

  assert.doesNotMatch(session, /let floorBackupsPromise\b/u, 'permanent resolved promise cache must not return');
  assert.match(session, /floorBackupsLoadedRevision === currentRevision/u);
  assert.match(session, /loadFloorBackupsSafe\(force \|\| stale\)/u);
  assert.match(session, /loadFloorBackupsSafe\(forceFloorBackups\)/u);
  assert.match(contextBar, /bumpChatFloorBackupRevision\(\)/u);
  assert.match(contextBar, /phone\.markPhoneDataRefreshed\(\)/u);
});

test('chat archive delete button stays accurate across chat deletion, chat switching, and KeepAlive reactivation', async () => {
  const app = await read('src/apps/archive/ChatArchiveApp.vue');
  const session = await read('src/apps/archive/useChatArchiveCatalogSession.ts');
  const chatScoped = await read('src/store/chatScoped.ts');

  assert.match(app, /generationTasks\.runningTasks\.length > 0/u);
  assert.doesNotMatch(app, /generationTasks\.activeTasks\.length/u);
  assert.match(app, /onTavernEvent\('GENERATION_STARTED',[\s\S]*?if \(dryRun\) return;[\s\S]*?syncNativeGenerationBusy\(\)/u);
  assert.doesNotMatch(app, /onTavernEvent\('GENERATION_STARTED',[\s\S]*?nativeGenerationBusy\.value = true/u);
  assert.match(app, /onActivated\(\(\) => \{[\s\S]*?syncNativeGenerationBusy\(\)[\s\S]*?refreshActiveArchiveView\(\)/u);
  assert.match(
    app,
    /async function afterChatDeletion\(\)[\s\S]*?loadCharacters\(true, \{ refreshTavernCharacters: false \}\)[\s\S]*?loadCurrentOwnerChats\(true\)/u,
  );
  assert.match(session, /\[activeTab, currentOwner, \(\) => currentScope\.value\.chatId\]/u);
  assert.match(session, /loadedChatsOwnerKey === owner\.key/u);
  assert.doesNotMatch(session, /route\.value\.params\?\.ownerKey === owner\.key\) return/u);
  assert.match(chatScoped, /export function reloadChatScopedDomains\(\) \{[\s\S]*?bumpChatScopedRevision\(\)/u);
});

test('workbench dryRun, delete-modal stay-in-archive, fileRepository isGenerating, reader refresh, and recovery bulk delete safeguards hold', async () => {
  const runner = await read('src/apps/workbench/runner.ts');
  const phone = await read('src/store/phone.ts');
  const deleteModal = await read('src/apps/archive/ChatDeleteModal.vue');
  const fileRepo = await read('src/store/fileRepository.ts');
  const readerSession = await read('src/apps/reader/useReaderLibrarySession.ts');
  const readerApp = await read('src/apps/reader/ReaderApp.vue');
  const recoveryApp = await read('src/apps/recovery/RecoveryApp.vue');

  assert.match(runner, /function isDryRunGenerationEvent\(/u);
  assert.match(runner, /handleGenerationStarted[\s\S]*?if \(isDryRunGenerationEvent\(eventArgs\)\) return;/u);
  assert.match(runner, /handleChatChanged[\s\S]*?anonymousGenerationKinds\.length = 0;/u);

  assert.match(phone, /async function runWithoutChatChangedGoHome</u);
  assert.match(phone, /if \(chatChangedGoHomeSuppressDepth === 0\) \{\s*void goHome\(\{ skipConfirm: true \}\);/u);
  assert.match(deleteModal, /runWithoutChatChangedGoHome\(async \(\) => \{/u);

  assert.doesNotMatch(fileRepo, /activeGenerationCount/u);
  assert.match(fileRepo, /async function syncNativeGenerationBusy\(\)/u);
  assert.match(fileRepo, /if \(dryRun\) return;/u);

  assert.match(readerSession, /refreshTavernCharacters\?: boolean/u);
  assert.match(readerApp, /\(\) => phone\.dataRefreshVersion/u);
  assert.match(readerApp, /loadReaderOwners\(true, \{ refreshTavernCharacters: false \}\)/u);

  assert.doesNotMatch(recoveryApp, /phone\.replacePage\('root', '酒馆备份管理'\)/u);
  assert.match(recoveryApp, /已删除 \$\{deletedCount\} 份，\$\{failed\.length\} 份失败/u);
});
