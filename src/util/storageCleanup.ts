import { getRegisteredPhoneBackupDomains } from '@/core/appRegistry';
import {
  getCurrentChatScopeKey,
  getEffectiveScopeDataSync,
  listEnvelopeScopeKeys,
  migrateInlineChatScopesToFiles,
  readChatScopedEnvelope,
  reloadChatScopedDomains,
  writeChatScopedEnvelopeExternalized,
} from '@/store/chatScoped';
import { parseChatScopeKey } from '@/util/chatArchive';
import { flushAllChatScopeFileUploads, loadChatScopeFileCached } from '@/util/chatScopedFiles';
import {
  countNonActiveVersionsInScope,
  countReasoningInScope,
  keepOnlyActiveVersionsInScope,
  stripReasoningInScope,
} from '@/util/scopeStorageCodec';
import { klona } from 'klona';

export type StorageCleanupScopeMode = 'all' | 'current';

export interface StorageBreakdown {
  inlineScopeBytes: number;
  inlineScopeCount: number;
  scopeFileCount: number;
  scopeFilesBytes: number;
  settingsBytes: number;
}

export interface ChatStorageBreakdownItem {
  chatId: string;
  inlineScopeCount: number;
  isCurrent: boolean;
  ownerId: string;
  scopeFileCount: number;
  scopeKey: string;
  totalBytes: number;
}

export interface BulkCleanupScanResult {
  affectedScopes: number;
  bytes: number;
  count: number;
}

export function getRegisteredChatScopedFields(): string[] {
  return [
    ...new Set(
      getRegisteredPhoneBackupDomains()
        .filter(domain => domain.scope === 'chat' && typeof domain.field === 'string' && domain.field.length > 0)
        .map(domain => domain.field!),
    ),
  ];
}

function getContentChatScopedFields(): string[] {
  return [
    ...new Set(
      getRegisteredPhoneBackupDomains()
        .filter(
          domain =>
            domain.scope === 'chat' &&
            domain.category === 'content' &&
            typeof domain.field === 'string' &&
            domain.field.length > 0,
        )
        .map(domain => domain.field!),
    ),
  ];
}

export function getStorageBreakdown(currentScopeKey: string): StorageBreakdown {
  const domains = getRegisteredPhoneBackupDomains();
  let scopeFilesBytes = 0;
  let scopeFileCount = 0;
  let inlineScopeCount = 0;
  let inlineScopeBytes = 0;

  const settingsSnapshot: Record<string, unknown> = {};
  for (const domain of domains) {
    const exported = domain.exportData(currentScopeKey);
    settingsSnapshot[domain.key] = exported;
    if (domain.scope !== 'chat' || !domain.field) continue;
    const envelope = readChatScopedEnvelope(domain.field, currentScopeKey);
    for (const entry of Object.values(envelope.scopeFiles ?? {})) {
      scopeFileCount += 1;
      scopeFilesBytes += entry.bytes;
    }
    for (const inlineVal of Object.values(envelope.scopes)) {
      inlineScopeCount += 1;
      inlineScopeBytes += new TextEncoder().encode(JSON.stringify(inlineVal)).byteLength;
    }
  }

  const settingsBytes = new TextEncoder().encode(JSON.stringify(settingsSnapshot)).byteLength;
  return {
    inlineScopeBytes,
    inlineScopeCount,
    scopeFileCount,
    scopeFilesBytes,
    settingsBytes,
  };
}

export function listChatStorageBreakdown(currentScopeKey: string): ChatStorageBreakdownItem[] {
  const fields = getContentChatScopedFields();
  const encoder = new TextEncoder();
  const byScope = new Map<
    string,
    {
      inlineScopeCount: number;
      scopeFileCount: number;
      totalBytes: number;
    }
  >();

  const ensureEntry = (scopeKey: string) => {
    let existing = byScope.get(scopeKey);
    if (!existing) {
      existing = { inlineScopeCount: 0, scopeFileCount: 0, totalBytes: 0 };
      byScope.set(scopeKey, existing);
    }
    return existing;
  };

  for (const field of fields) {
    const envelope = readChatScopedEnvelope(field, currentScopeKey);
    for (const [scopeKey, entry] of Object.entries(envelope.scopeFiles ?? {})) {
      const bucket = ensureEntry(scopeKey);
      bucket.scopeFileCount += 1;
      bucket.totalBytes += Math.max(0, Number(entry.bytes) || 0);
    }
    for (const [scopeKey, inlineVal] of Object.entries(envelope.scopes)) {
      const bucket = ensureEntry(scopeKey);
      bucket.inlineScopeCount += 1;
      bucket.totalBytes += encoder.encode(JSON.stringify(inlineVal)).byteLength;
    }
  }

  return [...byScope.entries()]
    .map(([scopeKey, stats]) => {
      const parsed = parseChatScopeKey(scopeKey);
      return {
        chatId: parsed.chatId,
        inlineScopeCount: stats.inlineScopeCount,
        isCurrent: scopeKey === currentScopeKey,
        ownerId: parsed.ownerId,
        scopeFileCount: stats.scopeFileCount,
        scopeKey,
        totalBytes: stats.totalBytes,
      };
    })
    .filter(item => item.totalBytes > 0)
    .sort((left, right) => right.totalBytes - left.totalBytes || left.scopeKey.localeCompare(right.scopeKey));
}

async function resolveScopeData(field: string, scopeKey: string, currentScopeKey: string): Promise<unknown | undefined> {
  const envelope = readChatScopedEnvelope(field, currentScopeKey);
  const syncData = getEffectiveScopeDataSync(field, envelope, scopeKey);
  if (typeof syncData !== 'undefined') return syncData;
  const fileEntry = envelope.scopeFiles?.[scopeKey];
  if (!fileEntry) return undefined;
  return loadChatScopeFileCached(field, scopeKey, fileEntry, currentScopeKey);
}

function targetScopeKeysForEnvelope(
  envelope: ReturnType<typeof readChatScopedEnvelope>,
  scopeMode: StorageCleanupScopeMode,
  currentScopeKey: string,
  targetScopeKeys?: readonly string[],
): string[] {
  const allKeys = listEnvelopeScopeKeys(envelope);
  if (targetScopeKeys) {
    const selected = new Set(targetScopeKeys);
    return allKeys.filter(key => selected.has(key));
  }
  if (scopeMode === 'all') return allKeys;
  return allKeys.filter(key => key === currentScopeKey);
}

export async function scanBulkReasoningCleanup(
  scopeMode: StorageCleanupScopeMode,
  targetScopeKeys?: readonly string[],
): Promise<BulkCleanupScanResult> {
  await flushAllChatScopeFileUploads();
  const currentScopeKey = getCurrentChatScopeKey();
  const fields = getContentChatScopedFields();
  let count = 0;
  let bytes = 0;
  const affectedScopes = new Set<string>();

  for (const field of fields) {
    const envelope = readChatScopedEnvelope(field, currentScopeKey);
    for (const scopeKey of targetScopeKeysForEnvelope(envelope, scopeMode, currentScopeKey, targetScopeKeys)) {
      const data = await resolveScopeData(field, scopeKey, currentScopeKey);
      if (typeof data === 'undefined') continue;
      const stats = countReasoningInScope(data);
      if (stats.count > 0) {
        count += stats.count;
        bytes += stats.bytes;
        affectedScopes.add(scopeKey);
      }
    }
  }

  return { affectedScopes: affectedScopes.size, bytes, count };
}

export async function executeBulkReasoningCleanup(
  scopeMode: StorageCleanupScopeMode,
  targetScopeKeys?: readonly string[],
): Promise<{ freedBytes: number; removedCount: number }> {
  await flushAllChatScopeFileUploads();
  const currentScopeKey = getCurrentChatScopeKey();
  const fields = getContentChatScopedFields();
  let removedCount = 0;
  let freedBytes = 0;

  for (const field of fields) {
    const envelope = readChatScopedEnvelope(field, currentScopeKey);
    const updatedScopes: Record<string, unknown> = {};
    for (const scopeKey of targetScopeKeysForEnvelope(envelope, scopeMode, currentScopeKey, targetScopeKeys)) {
      const data = await resolveScopeData(field, scopeKey, currentScopeKey);
      if (typeof data === 'undefined') continue;
      const cloned = klona(data);
      const result = stripReasoningInScope(cloned);
      if (result.removedCount > 0) {
        updatedScopes[scopeKey] = cloned;
        removedCount += result.removedCount;
        freedBytes += result.freedBytes;
      }
    }
    if (Object.keys(updatedScopes).length) {
      await writeChatScopedEnvelopeExternalized(
        field,
        {
          __chatScoped: true,
          legacyScopeMigrations: envelope.legacyScopeMigrations,
          scopes: updatedScopes,
        },
        { preserveOtherScopeFiles: true },
      );
    }
  }

  if (removedCount > 0) {
    reloadChatScopedDomains();
  }
  return { freedBytes, removedCount };
}

export async function scanBulkOldVersionsCleanup(
  scopeMode: StorageCleanupScopeMode,
  targetScopeKeys?: readonly string[],
): Promise<BulkCleanupScanResult> {
  await flushAllChatScopeFileUploads();
  const currentScopeKey = getCurrentChatScopeKey();
  const fields = getContentChatScopedFields();
  let count = 0;
  let bytes = 0;
  const affectedScopes = new Set<string>();

  for (const field of fields) {
    const envelope = readChatScopedEnvelope(field, currentScopeKey);
    for (const scopeKey of targetScopeKeysForEnvelope(envelope, scopeMode, currentScopeKey, targetScopeKeys)) {
      const data = await resolveScopeData(field, scopeKey, currentScopeKey);
      if (typeof data === 'undefined') continue;
      const stats = countNonActiveVersionsInScope(data);
      if (stats.count > 0) {
        count += stats.count;
        bytes += stats.bytes;
        affectedScopes.add(scopeKey);
      }
    }
  }

  return { affectedScopes: affectedScopes.size, bytes, count };
}

export async function executeBulkOldVersionsCleanup(
  scopeMode: StorageCleanupScopeMode,
  targetScopeKeys?: readonly string[],
): Promise<{ freedBytes: number; removedVersions: number }> {
  await flushAllChatScopeFileUploads();
  const currentScopeKey = getCurrentChatScopeKey();
  const fields = getContentChatScopedFields();
  let removedVersions = 0;
  let freedBytes = 0;

  for (const field of fields) {
    const envelope = readChatScopedEnvelope(field, currentScopeKey);
    const updatedScopes: Record<string, unknown> = {};
    for (const scopeKey of targetScopeKeysForEnvelope(envelope, scopeMode, currentScopeKey, targetScopeKeys)) {
      const data = await resolveScopeData(field, scopeKey, currentScopeKey);
      if (typeof data === 'undefined') continue;
      const cloned = klona(data);
      const result = keepOnlyActiveVersionsInScope(cloned);
      if (result.removedCount > 0) {
        updatedScopes[scopeKey] = cloned;
        removedVersions += result.removedCount;
        freedBytes += result.freedBytes;
      }
    }
    if (Object.keys(updatedScopes).length) {
      await writeChatScopedEnvelopeExternalized(
        field,
        {
          __chatScoped: true,
          legacyScopeMigrations: envelope.legacyScopeMigrations,
          scopes: updatedScopes,
        },
        { preserveOtherScopeFiles: true },
      );
    }
  }

  if (removedVersions > 0) {
    reloadChatScopedDomains();
  }
  return { freedBytes, removedVersions };
}

export async function migrateAllLegacyInlineScopes() {
  const result = await migrateInlineChatScopesToFiles(getRegisteredChatScopedFields());
  if (result.migratedScopes > 0) {
    reloadChatScopedDomains();
  }
  return result;
}
