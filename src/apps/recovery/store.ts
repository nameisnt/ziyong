import {
  confirmCharacterChatVisible,
  deleteNativeChatBackup,
  deleteSettingsSnapshotsByHashes,
  downloadNativeChatBackup,
  finalizeSettingsCleanupToken,
  importNativeCharacterBackup,
  listNativeChatBackups,
  listNativeSettingsSnapshots,
  loadNativeSettingsSnapshot,
  makeNativeSettingsSnapshot,
  refreshRecoveryCharacters,
  requestSettingsCleanupToken,
  restoreNativeSettingsSnapshot,
} from '@/apps/recovery/api';
import {
  createRecoveryCharacters,
  createSingleFlight,
  describeBackupMessageCountMismatch,
  groupChatBackups,
  assertCleanupThreshold,
  createContainedBackupGroups,
  createDuplicateBackupGroups,
  createSimilarBackupGroups,
  getBackupMessageSimilarity,
  isCleanupCandidate,
  isStrictMessagePrefix,
  parseChatBackupJsonl,
  type CleanupDeleteResult,
  type CleanupScanResult,
  type ChatBackupSummary,
  type DuplicateBackupFingerprint,
  type DuplicateDeleteResult,
  type DuplicateScanResult,
  type ParsedChatBackup,
  type RecoveryCharacter,
  type SettingsDeleteResult,
  type SettingsDuplicateScanResult,
  type SettingsSnapshotSummary,
} from '@/apps/recovery/model';
import { selectSettingsCleanup } from '@/apps/recovery/settingsComparison';
import { createSettingsComparisonClient } from '@/apps/recovery/settingsComparisonClient';

export interface LoadedChatBackup {
  blob: Blob;
  messageCountMismatch: string;
  parsed: ParsedChatBackup;
  summary: ChatBackupSummary;
}

export interface RecoveryImportResult {
  fileName: string;
  target: RecoveryCharacter;
  verified: boolean;
}

export const useChatRecoveryStore = defineStore('chat-recovery', () => {
  const backups = ref<ChatBackupSummary[]>([]);
  const characters = ref<RecoveryCharacter[]>([]);
  const activeBackup = shallowRef<LoadedChatBackup | null>(null);
  const error = ref('');
  const loading = ref(false);
  const reading = ref(false);
  const importing = ref(false);
  const deletingFileName = ref('');
  const cleanupScanning = ref(false);
  const cleanupScanCompleted = ref(0);
  const cleanupScanTotal = ref(0);
  const cleanupDeleting = ref(false);
  const cleanupScanResult = shallowRef<CleanupScanResult | null>(null);
  const cleanupDeleteResult = shallowRef<CleanupDeleteResult | null>(null);
  const duplicateScanning = ref(false);
  const duplicateDeleting = ref(false);
  const duplicateScanCompleted = ref(0);
  const duplicateScanTotal = ref(0);
  const duplicateScanResult = shallowRef<DuplicateScanResult | null>(null);
  const duplicateDeleteResult = shallowRef<DuplicateDeleteResult | null>(null);
  const settingsSnapshots = ref<SettingsSnapshotSummary[]>([]);
  const settingsLoading = ref(false);
  const settingsMaking = ref(false);
  const settingsRestoring = ref(false);
  const settingsDeleting = ref(false);
  const settingsDuplicateScanning = ref(false);
  const settingsDuplicateScanCompleted = ref(0);
  const settingsDuplicateScanTotal = ref(0);
  const settingsDuplicateScanResult = shallowRef<SettingsDuplicateScanResult | null>(null);
  const settingsDeleteResult = shallowRef<SettingsDeleteResult | null>(null);
  const settingsError = ref('');
  const importResult = ref<RecoveryImportResult | null>(null);
  const status = ref<'idle' | 'ready' | 'unsupported'>('idle');
  const importedSources = new Map<string, RecoveryImportResult>();
  const runImportSingleFlight = createSingleFlight();

  const groups = computed(() => groupChatBackups(backups.value, characters.value));
  const managementBusy = computed(
    () =>
      Boolean(deletingFileName.value) ||
      cleanupScanning.value ||
      cleanupDeleting.value ||
      duplicateScanning.value ||
      duplicateDeleting.value ||
      settingsLoading.value ||
      settingsMaking.value ||
      settingsRestoring.value ||
      settingsDeleting.value ||
      settingsDuplicateScanning.value,
  );

  async function hashText(value: string) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest))
      .map(item => item.toString(16).padStart(2, '0'))
      .join('');
  }

  async function refreshSettingsSnapshots() {
    settingsLoading.value = true;
    settingsError.value = '';
    try {
      settingsSnapshots.value = await listNativeSettingsSnapshots();
      return settingsSnapshots.value;
    } catch (caughtError) {
      settingsError.value = caughtError instanceof Error ? caughtError.message : '读取设置快照失败';
      throw caughtError;
    } finally {
      settingsLoading.value = false;
    }
  }

  async function makeSettingsSnapshot() {
    if (managementBusy.value) throw new Error('已有备份任务正在执行');
    settingsMaking.value = true;
    try {
      await makeNativeSettingsSnapshot();
      await refreshSettingsSnapshots();
    } finally {
      settingsMaking.value = false;
    }
  }

  async function restoreSettingsSnapshot(summary: SettingsSnapshotSummary) {
    if (managementBusy.value) throw new Error('已有备份任务正在执行');
    const current = settingsSnapshots.value.find(item => item.name === summary.name);
    if (!current) throw new Error('这份设置快照已经不存在，请刷新后重试');
    settingsRestoring.value = true;
    try {
      await restoreNativeSettingsSnapshot(current.name);
      await refreshSettingsSnapshots();
    } finally {
      settingsRestoring.value = false;
    }
  }

  async function deleteSettingsSnapshot(summary: SettingsSnapshotSummary) {
    if (managementBusy.value) throw new Error('已有备份任务正在执行');
    const current = settingsSnapshots.value.find(item => item.name === summary.name);
    if (!current) throw new Error('这份设置快照已经不存在，请刷新后重试');
    settingsDeleting.value = true;
    let cleanupToken = '';
    try {
      const cleanup = await requestSettingsCleanupToken();
      cleanupToken = cleanup.token;
      const matched = cleanup.settingsBackups.find(item => item.name === current.name);
      if (!matched) throw new Error('酒馆清理报告中没有这份设置快照，已停止删除');
      if (typeof matched.size === 'number' && matched.size !== current.size) {
        throw new Error('设置快照大小在确认后发生变化，已停止删除');
      }
      await deleteSettingsSnapshotsByHashes(cleanupToken, [matched.hash]);
      await refreshSettingsSnapshots();
      if (settingsSnapshots.value.some(item => item.name === current.name)) {
        throw new Error('酒馆没有删除这份设置快照');
      }
      return current;
    } finally {
      if (cleanupToken) {
        try {
          await finalizeSettingsCleanupToken(cleanupToken);
        } catch {
          // 删除后的列表复核结果更权威；令牌由酒馆侧限制为当前用户与本次报告。
        }
      }
      settingsDeleting.value = false;
    }
  }

  let settingsScanController: AbortController | undefined;
  function cancelSettingsScan() {
    settingsScanController?.abort();
  }

  async function scanDuplicateSettingsSnapshots(threshold = 100) {
    if (managementBusy.value) throw new Error('已有备份任务正在执行');
    if (!Number.isFinite(threshold) || threshold < 1 || threshold > 100) throw new Error('相似度须为 1 到 100');
    settingsDuplicateScanning.value = true;
    settingsDuplicateScanCompleted.value = 0;
    settingsDuplicateScanTotal.value = 0;
    settingsDuplicateScanResult.value = null;
    settingsDeleteResult.value = null;
    const controller = new AbortController();
    settingsScanController = controller;
    let comparison: ReturnType<typeof createSettingsComparisonClient> | undefined;
    try {
      comparison = createSettingsComparisonClient(controller.signal);
      await refreshSettingsSnapshots();
      controller.signal.throwIfAborted();
      const snapshots = [...settingsSnapshots.value];
      settingsDuplicateScanTotal.value = snapshots.length;
      const rejected: SettingsDuplicateScanResult['rejected'] = [];
      for (const summary of snapshots) {
        try {
          controller.signal.throwIfAborted();
          const bytes = await loadNativeSettingsSnapshot(summary.name, controller.signal);
          await comparison.add(bytes, summary);
        } catch (caughtError) {
          controller.signal.throwIfAborted();
          if (caughtError instanceof Error && caughtError.name === 'SettingsComparisonWorkerError') throw caughtError;
          rejected.push({
            name: summary.name,
            reason: caughtError instanceof Error ? caughtError.message : '设置快照校验失败',
          });
        } finally {
          settingsDuplicateScanCompleted.value += 1;
        }
      }
      const result = {
        groups: await comparison.finish(threshold),
        threshold,
        rejected,
        scannedFiles: snapshots.length,
      };
      settingsDuplicateScanResult.value = result;
      return result;
    } finally {
      comparison?.dispose();
      settingsScanController = undefined;
      settingsDuplicateScanning.value = false;
    }
  }

  function resetSettingsDuplicates() {
    settingsDuplicateScanCompleted.value = 0;
    settingsDuplicateScanTotal.value = 0;
    settingsDuplicateScanResult.value = null;
    settingsDeleteResult.value = null;
  }

  async function deleteSettingsSnapshots(keepers: Record<string, string>) {
    if (managementBusy.value) throw new Error('已有备份任务正在执行');
    const scan = settingsDuplicateScanResult.value;
    if (!scan) throw new Error('请先扫描设置快照');
    const selections = selectSettingsCleanup(scan.groups, keepers);
    if (!selections.length) throw new Error('没有要删除的设置快照');
    settingsDeleting.value = true;
    const result: SettingsDeleteResult = { deleted: [], failed: [], reclaimedBytes: 0 };
    let cleanupToken = '';
    let comparison: ReturnType<typeof createSettingsComparisonClient> | undefined;
    try {
      comparison = createSettingsComparisonClient();
      const verifiedNames = new Set<string>();
      for (const selection of selections) {
        const { candidates } = selection;
        if (!candidates.length) continue;
        try {
          const keeper = settingsSnapshots.value.find(item => item.name === selection.keeper.summary.name);
          if (!keeper) throw new Error('预定保留的设置快照已经不存在，整组未删除');
          const keeperHash = await comparison.hash(await loadNativeSettingsSnapshot(keeper.name));
          if (keeperHash !== selection.keeper.contentHash) {
            throw new Error('预定保留的设置快照内容已经变化，整组未删除');
          }
          for (const candidate of candidates) {
            const current = settingsSnapshots.value.find(item => item.name === candidate.summary.name);
            if (!current) {
              result.failed.push({ name: candidate.summary.name, reason: '设置快照已经不存在' });
              continue;
            }
            const contentHash = await comparison.hash(await loadNativeSettingsSnapshot(current.name));
            if (contentHash !== candidate.contentHash) {
              result.failed.push({ name: current.name, reason: '设置快照内容在确认后发生变化' });
              continue;
            }
            verifiedNames.add(current.name);
          }
        } catch (caughtError) {
          const reason = caughtError instanceof Error ? caughtError.message : '无法复核保留快照';
          candidates.forEach(item => {
            verifiedNames.delete(item.summary.name);
            if (!result.failed.some(failed => failed.name === item.summary.name))
              result.failed.push({ name: item.summary.name, reason });
          });
        }
      }
      if (!verifiedNames.size) {
        settingsDeleteResult.value = result;
        return result;
      }
      const cleanup = await requestSettingsCleanupToken();
      cleanupToken = cleanup.token;
      const cleanupByName = new Map(cleanup.settingsBackups.map(item => [item.name, item]));
      const deletable = [...verifiedNames].flatMap(name => {
        const item = cleanupByName.get(name);
        if (!item) {
          result.failed.push({ name, reason: '酒馆清理报告中没有这份快照' });
          return [];
        }
        return [item];
      });
      if (deletable.length)
        await deleteSettingsSnapshotsByHashes(
          cleanupToken,
          deletable.map(item => item.hash),
        );
      const before = new Map(settingsSnapshots.value.map(item => [item.name, item]));
      await refreshSettingsSnapshots();
      const remaining = new Set(settingsSnapshots.value.map(item => item.name));
      deletable.forEach(item => {
        const summary = before.get(item.name);
        if (!summary) return;
        if (remaining.has(item.name)) result.failed.push({ name: item.name, reason: '酒馆未删除这份设置快照' });
        else {
          result.deleted.push(summary);
          result.reclaimedBytes += summary.size;
        }
      });
      settingsDeleteResult.value = result;
      return result;
    } finally {
      comparison?.dispose();
      if (cleanupToken) {
        try {
          await finalizeSettingsCleanupToken(cleanupToken);
        } catch {
          // The token is single-use and server-scoped. Deletion result remains authoritative.
        }
      }
      settingsDeleting.value = false;
    }
  }

  async function refresh() {
    loading.value = true;
    error.value = '';
    try {
      const [rawCharacters, summaries] = await Promise.all([refreshRecoveryCharacters(), listNativeChatBackups()]);
      characters.value = createRecoveryCharacters(rawCharacters);
      backups.value = summaries;
      status.value = 'ready';
    } catch (caughtError) {
      error.value = caughtError instanceof Error ? caughtError.message : '读取聊天备份失败';
      status.value =
        caughtError instanceof Error && caughtError.name === 'RecoveryApiUnavailableError' ? 'unsupported' : 'ready';
    } finally {
      loading.value = false;
    }
  }

  async function readBackup(summary: ChatBackupSummary) {
    reading.value = true;
    error.value = '';
    try {
      const blob = await downloadNativeChatBackup(summary);
      const parsed = parseChatBackupJsonl(await blob.text());
      activeBackup.value = {
        blob,
        messageCountMismatch: describeBackupMessageCountMismatch(summary.chatItems, parsed.messages.length),
        parsed,
        summary,
      };
      importResult.value = null;
      return activeBackup.value;
    } finally {
      reading.value = false;
    }
  }

  function releaseActiveBackup() {
    activeBackup.value = null;
    importResult.value = null;
  }

  function removeBackupSummary(fileName: string) {
    backups.value = backups.value.filter(backup => backup.fileName !== fileName);
    if (activeBackup.value?.summary.fileName === fileName) activeBackup.value = null;
  }

  async function deleteBackup(summary: ChatBackupSummary) {
    if (managementBusy.value) throw new Error('已有备份扫描或删除任务正在执行');
    const current = backups.value.find(backup => backup.fileName === summary.fileName);
    if (!current) throw new Error('这份备份已经不在当前书架中，请刷新后重试');
    deletingFileName.value = summary.fileName;
    try {
      await deleteNativeChatBackup(current);
      removeBackupSummary(current.fileName);
    } finally {
      deletingFileName.value = '';
    }
  }

  async function scanCleanup(maxChatItemsInput: number, groupId = '') {
    if (managementBusy.value) {
      throw new Error('已有备份清理任务正在执行');
    }
    const maxChatItems = assertCleanupThreshold(maxChatItemsInput);
    cleanupScanning.value = true;
    cleanupScanCompleted.value = 0;
    cleanupScanTotal.value = 0;
    cleanupScanResult.value = null;
    cleanupDeleteResult.value = null;
    try {
      await refresh();
      if (error.value) throw new Error(error.value);
      const scopedBackups = groupId ? (groups.value.find(group => group.id === groupId)?.backups ?? []) : backups.value;
      const coarseCandidates = scopedBackups.filter(summary => summary.chatItems <= maxChatItems);
      cleanupScanTotal.value = coarseCandidates.length;
      const result: CleanupScanResult = { candidates: [], groupId, maxChatItems, rejected: [] };
      for (const summary of coarseCandidates) {
        try {
          const blob = await downloadNativeChatBackup(summary);
          const parsed = parseChatBackupJsonl(await blob.text());
          const mismatch = describeBackupMessageCountMismatch(summary.chatItems, parsed.messages.length);
          if (mismatch) {
            result.rejected.push({ reason: mismatch, summary });
          } else if (isCleanupCandidate(summary, parsed.messages.length, maxChatItems)) {
            result.candidates.push({ actualChatItems: parsed.messages.length, summary });
          }
        } catch (caughtError) {
          result.rejected.push({
            reason: caughtError instanceof Error ? caughtError.message : '备份预检失败',
            summary,
          });
        } finally {
          cleanupScanCompleted.value += 1;
        }
      }
      cleanupScanResult.value = result;
      return result;
    } finally {
      cleanupScanning.value = false;
    }
  }

  async function deleteCleanupCandidates(fileNames: string[]) {
    if (managementBusy.value) throw new Error('已有备份扫描或删除任务正在执行');
    const scan = cleanupScanResult.value;
    if (!scan) throw new Error('请先扫描要快速清理的备份');
    const selected = new Set(fileNames);
    const candidates = scan.candidates.filter(candidate => selected.has(candidate.summary.fileName));
    if (!candidates.length) throw new Error('没有选择要删除的备份');
    cleanupDeleting.value = true;
    const result: CleanupDeleteResult = { deleted: [], failed: [] };
    try {
      for (const candidate of candidates) {
        try {
          const current = backups.value.find(backup => backup.fileName === candidate.summary.fileName);
          if (!current || current.chatItems !== candidate.actualChatItems) {
            throw new Error('备份列表已变化，未执行删除');
          }
          const latestBlob = await downloadNativeChatBackup(current);
          const latestParsed = parseChatBackupJsonl(await latestBlob.text());
          if (!isCleanupCandidate(current, latestParsed.messages.length, scan.maxChatItems)) {
            throw new Error('备份内容在确认后发生变化，未执行删除');
          }
          await deleteNativeChatBackup(current);
          result.deleted.push(current);
          removeBackupSummary(current.fileName);
        } catch (caughtError) {
          result.failed.push({
            reason: caughtError instanceof Error ? caughtError.message : '删除失败',
            summary: candidate.summary,
          });
        }
      }
      cleanupDeleteResult.value = result;
      await refresh();
      return result;
    } finally {
      cleanupDeleting.value = false;
    }
  }

  function resetCleanup() {
    cleanupScanCompleted.value = 0;
    cleanupScanTotal.value = 0;
    cleanupScanResult.value = null;
    cleanupDeleteResult.value = null;
  }

  async function hashBackupBlob(blob: Blob) {
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(digest))
      .map(item => item.toString(16).padStart(2, '0'))
      .join('');
  }

  async function fingerprintBackup(summary: ChatBackupSummary): Promise<DuplicateBackupFingerprint> {
    const blob = await downloadNativeChatBackup(summary);
    const raw = await blob.text();
    const parsed = parseChatBackupJsonl(raw);
    const mismatch = describeBackupMessageCountMismatch(summary.chatItems, parsed.messages.length);
    if (mismatch) throw new Error(mismatch);
    const lines = raw.split(/\r?\n/);
    while (lines.length && !lines.at(-1)?.trim()) lines.pop();
    const messageHashes = await Promise.all(lines.slice(1).map(hashText));
    return {
      actualChatItems: parsed.messages.length,
      byteLength: blob.size,
      contentHash: await hashBackupBlob(blob),
      headerHash: await hashText(lines[0] ?? ''),
      messageHashes,
      summary,
    };
  }

  function getScopedBackups(groupId: string) {
    return groupId ? (groups.value.find(group => group.id === groupId)?.backups ?? []) : backups.value;
  }

  function getDuplicateCandidates(scopedBackups: ChatBackupSummary[]) {
    const ownerGroups = new Map<string, ChatBackupSummary[]>();
    scopedBackups.forEach(summary => {
      if (!summary.ownerKey) return;
      const items = ownerGroups.get(summary.ownerKey) ?? [];
      items.push(summary);
      ownerGroups.set(summary.ownerKey, items);
    });
    return [...ownerGroups.values()].filter(items => items.length > 1).flat();
  }

  async function scanDuplicateBackups(groupId = '') {
    if (managementBusy.value) throw new Error('已有备份扫描或删除任务正在执行');
    duplicateScanning.value = true;
    duplicateScanCompleted.value = 0;
    duplicateScanTotal.value = 0;
    duplicateScanResult.value = null;
    duplicateDeleteResult.value = null;
    try {
      await refresh();
      if (error.value) throw new Error(error.value);
      const candidates = getDuplicateCandidates(getScopedBackups(groupId));
      duplicateScanTotal.value = candidates.length;
      const fingerprints: DuplicateBackupFingerprint[] = [];
      const rejected: DuplicateScanResult['rejected'] = [];
      let nextIndex = 0;
      const worker = async () => {
        while (nextIndex < candidates.length) {
          const index = nextIndex;
          nextIndex += 1;
          const summary = candidates[index];
          if (!summary) continue;
          try {
            fingerprints.push(await fingerprintBackup(summary));
          } catch (caughtError) {
            rejected.push({
              reason: caughtError instanceof Error ? caughtError.message : '重复备份预检失败',
              summary,
            });
          } finally {
            duplicateScanCompleted.value += 1;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, () => worker()));
      const groups = createDuplicateBackupGroups(fingerprints);
      const containedGroups = createContainedBackupGroups(fingerprints, groups);
      const result: DuplicateScanResult = {
        containedGroups,
        groups,
        groupId,
        rejected,
        scannedFiles: candidates.length,
        similarGroups: createSimilarBackupGroups(fingerprints, groups, containedGroups),
      };
      duplicateScanResult.value = result;
      return result;
    } finally {
      duplicateScanning.value = false;
    }
  }

  function findContainedCandidate(fileName: string) {
    for (const group of duplicateScanResult.value?.containedGroups ?? []) {
      const fingerprint = group.contained.find(item => item.summary.fileName === fileName);
      if (fingerprint) return { fingerprint, group };
    }
    return null;
  }

  async function deleteContainedBackups(fileNames: string[]) {
    if (managementBusy.value) throw new Error('已有备份扫描或删除任务正在执行');
    const scan = duplicateScanResult.value;
    if (!scan) throw new Error('请先扫描续长包含的备份');
    const selected = [...new Set(fileNames)].map(findContainedCandidate).filter(item => Boolean(item));
    if (!selected.length) throw new Error('没有选择要删除的较短备份');
    duplicateDeleting.value = true;
    const result: DuplicateDeleteResult = { deleted: [], failed: [], reclaimedBytes: 0 };
    try {
      for (const group of scan.containedGroups) {
        const candidates = selected.filter(item => item?.group.id === group.id);
        if (!candidates.length) continue;
        let keeper: DuplicateBackupFingerprint;
        try {
          const current = backups.value.find(item => item.fileName === group.keeper.summary.fileName);
          if (!current) throw new Error('预定保留的续长备份已经不存在，整组未删除');
          keeper = await fingerprintBackup(current);
        } catch (caughtError) {
          const reason = caughtError instanceof Error ? caughtError.message : '无法复核续长备份';
          candidates.forEach(item => {
            if (item) result.failed.push({ reason, summary: item.fingerprint.summary });
          });
          continue;
        }
        for (const item of candidates) {
          if (!item) continue;
          try {
            const current = backups.value.find(backup => backup.fileName === item.fingerprint.summary.fileName);
            if (!current) throw new Error('较短备份已经不存在，未执行删除');
            const latest = await fingerprintBackup(current);
            if (latest.summary.ownerKey !== keeper.summary.ownerKey || !isStrictMessagePrefix(latest, keeper)) {
              throw new Error('备份不再满足严格前缀包含关系，未执行删除');
            }
            await deleteNativeChatBackup(current);
            result.deleted.push(current);
            result.reclaimedBytes += latest.byteLength;
            removeBackupSummary(current.fileName);
          } catch (caughtError) {
            result.failed.push({
              reason: caughtError instanceof Error ? caughtError.message : '删除较短备份失败',
              summary: item.fingerprint.summary,
            });
          }
        }
      }
      duplicateDeleteResult.value = result;
      await refresh();
      return result;
    } finally {
      duplicateDeleting.value = false;
    }
  }

  function findSimilarCandidate(fileName: string) {
    for (const group of duplicateScanResult.value?.similarGroups ?? []) {
      const candidate = group.candidates.find(item => item.fingerprint.summary.fileName === fileName);
      if (candidate) return { candidate, group };
    }
    return null;
  }

  async function deleteSimilarBackups(fileNames: string[]) {
    if (managementBusy.value) throw new Error('已有备份扫描或删除任务正在执行');
    const scan = duplicateScanResult.value;
    if (!scan) throw new Error('请先扫描相似备份');
    const selected = [...new Set(fileNames)].map(findSimilarCandidate).filter(item => Boolean(item));
    if (!selected.length) throw new Error('没有选择要删除的相似备份');
    duplicateDeleting.value = true;
    const result: DuplicateDeleteResult = { deleted: [], failed: [], reclaimedBytes: 0 };
    try {
      for (const group of scan.similarGroups) {
        const candidates = selected.filter(item => item?.group.id === group.id);
        if (!candidates.length) continue;
        let keeper: DuplicateBackupFingerprint;
        try {
          const current = backups.value.find(item => item.fileName === group.keeper.summary.fileName);
          if (!current) throw new Error('预定保留的相似备份已经不存在，整组未删除');
          keeper = await fingerprintBackup(current);
        } catch (caughtError) {
          const reason = caughtError instanceof Error ? caughtError.message : '无法复核保留备份';
          candidates.forEach(item => {
            if (item) result.failed.push({ reason, summary: item.candidate.fingerprint.summary });
          });
          continue;
        }
        for (const item of candidates) {
          if (!item) continue;
          try {
            const current = backups.value.find(
              backup => backup.fileName === item.candidate.fingerprint.summary.fileName,
            );
            if (!current) throw new Error('相似备份已经不存在，未执行删除');
            const latest = await fingerprintBackup(current);
            if (getBackupMessageSimilarity(latest, keeper) < 0.9) {
              throw new Error('备份不再满足 90% 相似条件，未执行删除');
            }
            await deleteNativeChatBackup(current);
            result.deleted.push(current);
            result.reclaimedBytes += latest.byteLength;
            removeBackupSummary(current.fileName);
          } catch (caughtError) {
            result.failed.push({
              reason: caughtError instanceof Error ? caughtError.message : '删除相似备份失败',
              summary: item.candidate.fingerprint.summary,
            });
          }
        }
      }
      duplicateDeleteResult.value = result;
      await refresh();
      return result;
    } finally {
      duplicateDeleting.value = false;
    }
  }

  function findDuplicateCandidate(fileName: string) {
    for (const group of duplicateScanResult.value?.groups ?? []) {
      const fingerprint = group.duplicates.find(item => item.summary.fileName === fileName);
      if (fingerprint) return { fingerprint, group };
    }
    return null;
  }

  async function deleteDuplicateBackups(fileNames: string[]) {
    if (managementBusy.value) throw new Error('已有备份扫描或删除任务正在执行');
    const scan = duplicateScanResult.value;
    if (!scan) throw new Error('请先扫描完全相同的重复备份');
    const selected = [...new Set(fileNames)].map(findDuplicateCandidate).filter(item => Boolean(item));
    if (!selected.length) throw new Error('没有选择要删除的重复备份');
    duplicateDeleting.value = true;
    const result: DuplicateDeleteResult = { deleted: [], failed: [], reclaimedBytes: 0 };
    try {
      for (const group of scan.groups) {
        const groupCandidates = selected.filter(item => item?.group.id === group.id);
        if (!groupCandidates.length) continue;
        let currentKeeper: DuplicateBackupFingerprint;
        try {
          const keeperSummary = backups.value.find(item => item.fileName === group.keeper.summary.fileName);
          if (!keeperSummary) throw new Error('预定保留的备份已经不存在，整组未删除');
          currentKeeper = await fingerprintBackup(keeperSummary);
          if (
            currentKeeper.contentHash !== group.contentHash ||
            currentKeeper.byteLength !== group.byteLength ||
            currentKeeper.summary.ownerKey !== group.keeper.summary.ownerKey
          ) {
            throw new Error('预定保留的备份内容已经变化，整组未删除');
          }
        } catch (caughtError) {
          const reason = caughtError instanceof Error ? caughtError.message : '无法复核预定保留的备份';
          groupCandidates.forEach(item => {
            if (item) result.failed.push({ reason, summary: item.fingerprint.summary });
          });
          continue;
        }

        for (const item of groupCandidates) {
          if (!item) continue;
          try {
            const current = backups.value.find(backup => backup.fileName === item.fingerprint.summary.fileName);
            if (!current) throw new Error('重复备份已经不存在，未执行删除');
            const latest = await fingerprintBackup(current);
            if (
              latest.contentHash !== currentKeeper.contentHash ||
              latest.byteLength !== currentKeeper.byteLength ||
              latest.actualChatItems !== currentKeeper.actualChatItems ||
              latest.summary.ownerKey !== currentKeeper.summary.ownerKey
            ) {
              throw new Error('备份内容在确认后发生变化，未执行删除');
            }
            await deleteNativeChatBackup(current);
            result.deleted.push(current);
            result.reclaimedBytes += latest.byteLength;
            removeBackupSummary(current.fileName);
          } catch (caughtError) {
            result.failed.push({
              reason: caughtError instanceof Error ? caughtError.message : '删除重复备份失败',
              summary: item.fingerprint.summary,
            });
          }
        }
      }
      duplicateDeleteResult.value = result;
      await refresh();
      return result;
    } finally {
      duplicateDeleting.value = false;
    }
  }

  function resetDuplicates() {
    duplicateScanCompleted.value = 0;
    duplicateScanTotal.value = 0;
    duplicateScanResult.value = null;
    duplicateDeleteResult.value = null;
  }

  function resolveCurrentTarget(targetId: number) {
    const expected = characters.value.find(character => character.id === targetId);
    if (!expected) throw new Error('目标角色卡已经不存在，请返回书架刷新后重新选择');
    return expected;
  }

  async function importActiveBackup(targetId: number) {
    return runImportSingleFlight(async () => {
      const loaded = activeBackup.value;
      if (!loaded) throw new Error('尚未读取要导入的聊天备份');
      if (!loaded.parsed.messages.length) throw new Error('这份备份只有 metadata，没有可导入的聊天楼层');
      if (loaded.messageCountMismatch) throw new Error(loaded.messageCountMismatch);
      const previous = importedSources.get(loaded.summary.fileName);
      if (previous) return previous;
      importing.value = true;
      error.value = '';
      try {
        const rawCharacters = await refreshRecoveryCharacters();
        const currentCharacters = createRecoveryCharacters(rawCharacters);
        const expected = resolveCurrentTarget(targetId);
        const target = currentCharacters.find(
          character =>
            character.id === expected.id && character.avatar === expected.avatar && character.name === expected.name,
        );
        if (!target) throw new Error('目标角色卡在确认后发生变化，已停止导入');
        const fileName = await importNativeCharacterBackup(loaded.blob, loaded.summary, target);
        let verified = false;
        try {
          verified = await confirmCharacterChatVisible(target.id, fileName);
        } catch {
          // Native import already succeeded. Preserve that result so a verification outage cannot create a duplicate import.
        }
        const result = {
          fileName,
          target,
          verified,
        };
        importedSources.set(loaded.summary.fileName, result);
        importResult.value = result;
        await refresh();
        return result;
      } finally {
        importing.value = false;
      }
    });
  }

  function setVisualFixture(input: {
    backups: ChatBackupSummary[];
    characters: RecoveryCharacter[];
    cleanupResult?: CleanupDeleteResult | null;
    cleanupScan?: CleanupScanResult | null;
    duplicateResult?: DuplicateDeleteResult | null;
    duplicateScan?: DuplicateScanResult | null;
    loaded?: LoadedChatBackup | null;
    result?: RecoveryImportResult | null;
    settingsSnapshots?: SettingsSnapshotSummary[];
  }) {
    backups.value = input.backups;
    characters.value = input.characters;
    activeBackup.value = input.loaded ?? null;
    importResult.value = input.result ?? null;
    cleanupScanResult.value = input.cleanupScan ?? null;
    cleanupDeleteResult.value = input.cleanupResult ?? null;
    duplicateScanResult.value = input.duplicateScan ?? null;
    duplicateDeleteResult.value = input.duplicateResult ?? null;
    settingsSnapshots.value = input.settingsSnapshots ?? [];
    error.value = '';
    status.value = 'ready';
  }

  function invalidate() {
    if (loading.value || managementBusy.value) return;
    if (status.value === 'ready') status.value = 'idle';
  }

  return {
    activeBackup,
    backups,
    characters,
    cleanupDeleteResult,
    cleanupDeleting,
    cleanupScanning,
    cleanupScanCompleted,
    cleanupScanTotal,
    cleanupScanResult,
    deleteBackup,
    deleteCleanupCandidates,
    deleteContainedBackups,
    deleteDuplicateBackups,
    deleteSimilarBackups,
    deleteSettingsSnapshot,
    deleteSettingsSnapshots,
    deletingFileName,
    duplicateDeleteResult,
    duplicateDeleting,
    duplicateScanCompleted,
    duplicateScanning,
    duplicateScanResult,
    duplicateScanTotal,
    error,
    groups,
    importActiveBackup,
    importResult,
    importing,
    invalidate,
    loading,
    managementBusy,
    makeSettingsSnapshot,
    readBackup,
    reading,
    refresh,
    refreshSettingsSnapshots,
    releaseActiveBackup,
    resetCleanup,
    resetDuplicates,
    resetSettingsDuplicates,
    cancelSettingsScan,
    restoreSettingsSnapshot,
    scanCleanup,
    scanDuplicateBackups,
    scanDuplicateSettingsSnapshots,
    settingsDeleteResult,
    settingsDeleting,
    settingsDuplicateScanCompleted,
    settingsDuplicateScanning,
    settingsDuplicateScanResult,
    settingsDuplicateScanTotal,
    settingsError,
    settingsLoading,
    settingsMaking,
    settingsRestoring,
    settingsSnapshots,
    setVisualFixture,
    status,
  };
});
