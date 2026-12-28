import type { PluginPresetRecord } from '@/apps/preset-manager/pluginPreset';
import { getRegisteredPhoneBackupDomains } from '@/core/appRegistry';
import { useGenerationTaskStore } from '@/store/generationTasks';
import { usePluginPresetStore } from '@/store/pluginPresets';
import { getEmbeddedPluginPresets, PhoneBackupSchema, type PhoneBackup } from '@/type/backup';
import { applyPhoneBackup, buildHydratedPhoneBackup, buildIndexedPhoneBackup } from '@/util/backup';
import { createStreamingZipBuilder, isZipBlob, openLazyZipArchive } from '@/util/backupZip';
import {
  canUseChatScopedFileApi,
  isChatScopedFileEntry,
  isRepositoryBlobPath,
  normalizeScopeFilePath,
  readChatScopeFileRawBytesWithFallback,
  uploadCompressedRepositoryBlob,
} from '@/util/chatScopedFiles';
import { cancelIdleTask, type IdleTaskHandle, scheduleIdleTask } from '@/util/idleTask';
import { onTavernEvent } from '@/util/runtime';
import { parsePrettified } from '@/util/zod';
// eslint-disable-next-line import-x/no-nodejs-modules
import { getRequestHeaders, saveSettingsDebounced } from '@sillytavern/script';
import { extension_settings } from '@sillytavern/scripts/extensions';

export const fileRepositoryField = 'sillytavern_phone_file_repository';

export interface FileRepositorySnapshot {
  blobPaths?: string[];
  checksum: string;
  coveredBytes?: number;
  createdAt: string;
  id: string;
  indexed?: boolean;
  path: string;
  protected: boolean;
  reason: string;
  size: number;
}

interface FileRepositorySettings {
  autoEnabled: boolean;
  manifestPath: string;
  retention: number;
  snapshots: FileRepositorySnapshot[];
  version: 1;
}

interface FileRepositorySnapshotPayload {
  backup: PhoneBackup;
  checksum: string;
  createdAt: string;
  pluginPresets: PluginPresetRecord[];
  reason: string;
  repositorySchemaVersion: 1;
}

const DEFAULT_MANIFEST_PATH = 'user/files/phone-file-repository-manifest.json';
const AUTO_INTERVAL_MS = 5 * 60 * 1000;
const AUTO_INITIAL_DELAY_MS = 60 * 1000;
const AUTO_RETRY_MS = 30 * 1000;
const AUTO_POST_GENERATION_COOLDOWN_MS = 90 * 1000;
const AUTO_FAILURE_BACKOFF_MS = [2 * 60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000, 30 * 60 * 1000];
const BASE64_YIELD_BYTES = 256 * 1024;
const BASE64_CHUNK_BYTES = 3 * 16384;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cloneJsonValue<T>(value: T): T {
  // 仓库索引和快照都是 JSON 数据。JSON 往返会安全地去掉 Vue/Pinia Proxy；
  // structuredClone 不能克隆响应式 Proxy，会直接抛出 DataCloneError。
  return JSON.parse(JSON.stringify(value)) as T;
}

function normalizePath(path: string) {
  return String(path || '').replace(/^\/+/, '');
}

function normalizeSnapshot(value: unknown): FileRepositorySnapshot | null {
  if (!isRecord(value)) return null;
  const id = String(value.id || '').trim();
  const path = normalizePath(String(value.path || ''));
  if (!id || !path) return null;
  const blobPaths = Array.isArray(value.blobPaths)
    ? [...new Set(value.blobPaths.map(item => normalizePath(String(item || ''))).filter(Boolean))]
    : undefined;
  const coveredBytes =
    typeof value.coveredBytes === 'number' && Number.isFinite(value.coveredBytes) && value.coveredBytes > 0
      ? Math.round(value.coveredBytes)
      : undefined;
  return {
    ...(blobPaths?.length ? { blobPaths } : {}),
    checksum: String(value.checksum || ''),
    ...(coveredBytes ? { coveredBytes } : {}),
    createdAt: String(value.createdAt || new Date(0).toISOString()),
    id,
    ...(value.indexed === true ? { indexed: true } : {}),
    path,
    protected: value.protected === true,
    reason: String(value.reason || '自动快照'),
    size: Math.max(0, Number(value.size) || 0),
  };
}

function normalizeSettings(value: unknown): FileRepositorySettings {
  const raw = isRecord(value) ? value : {};
  return {
    autoEnabled: raw.autoEnabled !== false,
    manifestPath: normalizePath(String(raw.manifestPath || DEFAULT_MANIFEST_PATH)),
    retention: Math.min(50, Math.max(3, Math.round(Number(raw.retention) || 10))),
    snapshots: Array.isArray(raw.snapshots) ? raw.snapshots.map(normalizeSnapshot).filter(Boolean) : [],
    version: 1,
  } as FileRepositorySettings;
}

function yieldToMainThread(): Promise<void> {
  return new Promise(resolve => {
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      window.setTimeout(resolve, 0);
      return;
    }
    setTimeout(resolve, 0);
  });
}

async function bytesToBase64Async(bytes: Uint8Array) {
  const parts: string[] = [];
  let processedSinceYield = 0;
  for (let index = 0; index < bytes.length; index += BASE64_CHUNK_BYTES) {
    const slice = bytes.subarray(index, Math.min(index + BASE64_CHUNK_BYTES, bytes.length));
    let binary = '';
    for (let inner = 0; inner < slice.length; inner += 0x4000) {
      binary += String.fromCharCode(...slice.subarray(inner, Math.min(inner + 0x4000, slice.length)));
    }
    parts.push(btoa(binary));
    processedSinceYield += slice.length;
    if (processedSinceYield >= BASE64_YIELD_BYTES && index + BASE64_CHUNK_BYTES < bytes.length) {
      processedSinceYield = 0;
      await yieldToMainThread();
    }
  }
  return parts.join('');
}

async function uploadJson(name: string, value: unknown) {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  if (!serialized || !serialized.length) throw new Error('文件仓库写入内容为空，已中止上传');
  let bytes: Uint8Array | null = new TextEncoder().encode(serialized);
  const byteLength = bytes.byteLength;
  const encoded = await bytesToBase64Async(bytes);
  bytes = null;
  await yieldToMainThread();
  const response = await fetch('/api/files/upload', {
    method: 'POST',
    headers: getRequestHeaders(),
    body: `{"data":"${encoded}","name":${JSON.stringify(name)}}`,
  });
  if (!response.ok) throw new Error(`文件仓库写入失败：HTTP ${response.status}`);
  const result = await response.json();
  return { path: normalizePath(String(result.path || `user/files/${name}`)), size: byteLength };
}

async function uploadBinary(name: string, bytes: Uint8Array) {
  if (!bytes.byteLength) throw new Error('文件仓库写入内容为空，已中止上传');
  const byteLength = bytes.byteLength;
  const encoded = await bytesToBase64Async(bytes);
  await yieldToMainThread();
  const response = await fetch('/api/files/upload', {
    method: 'POST',
    headers: getRequestHeaders(),
    body: `{"data":"${encoded}","name":${JSON.stringify(name)}}`,
  });
  if (!response.ok) throw new Error(`文件仓库写入失败：HTTP ${response.status}`);
  const result = await response.json();
  return { path: normalizePath(String(result.path || `user/files/${name}`)), size: byteLength };
}

async function uploadSnapshotZip(name: string, payloadJson: string) {
  if (!payloadJson || !payloadJson.length) throw new Error('文件仓库写入内容为空，已中止上传');
  const builder = await createStreamingZipBuilder();
  await builder.addFile('snapshot.json', new TextEncoder().encode(payloadJson));
  const zipBlob = await builder.finish();
  const zipBytes = new Uint8Array(await zipBlob.arrayBuffer());
  return uploadBinary(name, zipBytes);
}

async function deleteFile(path: string) {
  if (!path) return;
  const response = await fetch('/api/files/delete', {
    method: 'POST',
    headers: getRequestHeaders(),
    body: JSON.stringify({ path: normalizePath(path) }),
  });
  if (!response.ok && response.status !== 404) throw new Error(`仓库文件删除失败：HTTP ${response.status}`);
}

async function readJson(path: string) {
  const response = await fetch(`/${normalizePath(path)}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`仓库文件读取失败：HTTP ${response.status}`);
  const text = await response.text();
  if (!text.trim()) throw new Error('仓库文件为空（0 字节），可能在上次写入中断时受损');
  return JSON.parse(text) as unknown;
}

async function readSnapshotEnvelope(path: string) {
  const response = await fetch(`/${normalizePath(path)}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`仓库文件读取失败：HTTP ${response.status}`);
  const blob = await response.blob();
  if (!blob.size) throw new Error('仓库文件为空（0 字节），可能在上次写入中断时受损');
  if (await isZipBlob(blob)) {
    const archive = await openLazyZipArchive(blob);
    if (archive.has('snapshot.json')) return archive.readEntryJson('snapshot.json');
    if (archive.has('manifest.json')) return archive.readEntryJson('manifest.json');
    throw new Error('快照压缩包缺少 snapshot.json');
  }
  const text = (await blob.text()).replace(/^\uFEFF/u, '');
  if (!text.trim()) throw new Error('仓库文件为空（0 字节），可能在上次写入中断时受损');
  return JSON.parse(text) as unknown;
}

function slugFromField(field: string) {
  const stripped = field.replace(/^sillytavern_phone_/u, '');
  const slug = stripped.replace(/[^a-zA-Z0-9_-]+/gu, '-').replace(/^-+|-+$/gu, '').toLowerCase();
  return slug || 'scope';
}

function hashScopeKey(scopeKey: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < scopeKey.length; index += 1) {
    hash ^= scopeKey.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

async function checksumText(value: string) {
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function snapshotId() {
  return `snapshot_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizePayload(value: unknown): FileRepositorySnapshotPayload {
  if (!isRecord(value) || value.repositorySchemaVersion !== 1) throw new Error('不是受支持的插件文件仓库快照');
  const backup = parsePrettified(PhoneBackupSchema, value.backup);
  const embeddedPluginPresets = getEmbeddedPluginPresets(backup);
  if (
    embeddedPluginPresets &&
    (embeddedPluginPresets.records.length || Object.keys(embeddedPluginPresets.appDefaults).length)
  ) {
    throw new Error('文件仓库快照不能嵌套手工完整备份 v2，请使用设置中的“完整恢复”');
  }
  const pluginPresets = Array.isArray(value.pluginPresets)
    ? value.pluginPresets.filter(isRecord).map(record => cloneJsonValue(record) as unknown as PluginPresetRecord)
    : [];
  return {
    backup,
    checksum: String(value.checksum || ''),
    createdAt: String(value.createdAt || backup.exportedAt),
    pluginPresets,
    reason: String(value.reason || '导入快照'),
    repositorySchemaVersion: 1,
  };
}

export const useFileRepositoryStore = defineStore('fileRepository', () => {
  const generationTasks = useGenerationTaskStore();
  const settings = ref(normalizeSettings(_.get(extension_settings, fileRepositoryField, {})));
  const busy = ref(false);
  const initialized = ref(false);
  const lastError = ref('');
  let intervalId: ReturnType<typeof window.setInterval> | null = null;
  let initialTimer: ReturnType<typeof window.setTimeout> | null = null;
  let idleHandle: IdleTaskHandle | null = null;
  let nativeGenerationBusy = false;
  let lastGenerationEndedAt = 0;
  let consecutiveAutoFailures = 0;
  let generationEventStops: Array<{ stop: () => void }> = [];
  let stopTaskRunningWatch: (() => void) | null = null;
  let lastSnapshotReferences: Map<string, unknown> | null = null;
  let reusableMutableMap: Record<string, string> = {};

  async function syncNativeGenerationBusy() {
    try {
      const path = '/script.js';
      const native = (await import(/* @vite-ignore */ path)) as { isGenerating?: () => boolean };
      nativeGenerationBusy = Boolean(native.isGenerating?.());
    } catch {
      nativeGenerationBusy = false;
    }
    return nativeGenerationBusy;
  }

  const snapshots = computed(() =>
    [...settings.value.snapshots].sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
  );

  function captureTrackedDataReferences() {
    return new Map(
      Object.entries(extension_settings).filter(
        ([key]) => key.startsWith('sillytavern_phone') && key !== fileRepositoryField,
      ),
    );
  }

  function trackedDataChanged() {
    if (!lastSnapshotReferences) return true;
    const current = captureTrackedDataReferences();
    if (current.size !== lastSnapshotReferences.size) return true;
    return [...current].some(([key, value]) => !Object.is(lastSnapshotReferences?.get(key), value));
  }

  function generationIsActive() {
    if (nativeGenerationBusy) void syncNativeGenerationBusy();
    return nativeGenerationBusy || generationTasks.hasRunningTasks;
  }

  function persistIndex() {
    _.set(extension_settings, fileRepositoryField, cloneJsonValue(settings.value));
    void saveSettingsDebounced();
  }

  async function saveManifest() {
    const manifest = {
      autoEnabled: settings.value.autoEnabled,
      retention: settings.value.retention,
      snapshots: settings.value.snapshots,
      updatedAt: new Date().toISOString(),
      version: 1,
    };
    const uploaded = await uploadJson('phone-file-repository-manifest.json', manifest);
    settings.value.manifestPath = uploaded.path;
    persistIndex();
  }

  async function initialize(force = false) {
    if (initialized.value && !force) return;
    initialized.value = true;
    if (settings.value.snapshots.length && !force) return;
    try {
      const raw = await readJson(settings.value.manifestPath || DEFAULT_MANIFEST_PATH);
      const manifest = normalizeSettings(raw);
      settings.value = {
        ...settings.value,
        ...manifest,
        manifestPath: settings.value.manifestPath || DEFAULT_MANIFEST_PATH,
      };
      persistIndex();
    } catch (error) {
      // First use and a missing manifest are both normal; the first snapshot creates it.
      if (force) {
        lastError.value = error instanceof Error ? error.message : String(error);
        throw error;
      }
    }
  }

  function collectAllKnownBlobPaths() {
    const known = new Set<string>();
    for (const snapshot of settings.value.snapshots) {
      snapshot.blobPaths?.forEach(blob => known.add(normalizeScopeFilePath(blob)));
    }
    return known;
  }

  function collectLiveReferencedBlobPaths() {
    const live = collectAllKnownBlobPaths();
    for (const [key, value] of Object.entries(extension_settings)) {
      if (!key.startsWith('sillytavern_phone') || !isRecord(value) || !isRecord(value.scopeFiles)) continue;
      for (const entry of Object.values(value.scopeFiles)) {
        if (!isRecord(entry) || typeof entry.path !== 'string') continue;
        const normalized = normalizeScopeFilePath(entry.path);
        if (isRepositoryBlobPath(normalized)) live.add(normalized);
      }
    }
    return live;
  }

  async function cleanupUnreferencedBlobs(candidateBlobs: readonly string[]) {
    if (!candidateBlobs.length) return;
    const referenced = collectLiveReferencedBlobPaths();
    const orphans = [...new Set(candidateBlobs.map(normalizeScopeFilePath))].filter(
      blob => isRepositoryBlobPath(blob) && !referenced.has(blob),
    );
    if (!orphans.length) return;
    await Promise.allSettled(orphans.map(blob => deleteFile(blob)));
  }

  async function pruneSnapshots() {
    const unprotected = [...settings.value.snapshots]
      .filter(snapshot => !snapshot.protected)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    const removable = unprotected.slice(settings.value.retention);
    if (!removable.length) return;
    const ids = new Set(removable.map(snapshot => snapshot.id));
    const candidateBlobs = removable.flatMap(snapshot => snapshot.blobPaths ?? []);
    settings.value.snapshots = settings.value.snapshots.filter(snapshot => !ids.has(snapshot.id));
    await saveManifest();
    await Promise.allSettled(removable.map(snapshot => deleteFile(snapshot.path)));
    await cleanupUnreferencedBlobs(candidateBlobs);
  }

  async function createSnapshot(reason = '手动快照', force = true) {
    if (busy.value) return null;
    busy.value = true;
    lastError.value = '';
    try {
      await initialize();
      const snapshotReferences = captureTrackedDataReferences();
      const presetStore = usePluginPresetStore();
      const skippedFiles: string[] = [];
      const knownBlobPaths = collectAllKnownBlobPaths();
      let blobPaths: string[] = [];
      let coveredBytes = 0;
      let indexed = false;
      let dataJson: string | null = null;
      let pluginPresetsJson: string | null = null;
      let backupMeta: { backupKind: PhoneBackup['backupKind']; exportedAt: string; schemaVersion: PhoneBackup['schemaVersion'] };
      {
        // 支持独立文件 API 时优先走轻量索引式增量快照（零全量解包、避免大库手机 OOM 闪退）。
        let backup: PhoneBackup;
        if (canUseChatScopedFileApi()) {
          const indexedResult = await buildIndexedPhoneBackup({
            knownBlobPaths,
            reusableMutableMap,
            tolerateMissingFiles: true,
            onFileError: detail => {
              skippedFiles.push(detail.path);
            },
          });
          backup = indexedResult.backup;
          blobPaths = indexedResult.blobPaths;
          coveredBytes = indexedResult.coveredBytes;
          indexed = true;
          reusableMutableMap = { ...reusableMutableMap, ...indexedResult.mutableRefMap };
        } else {
          const hydratedBackup = await buildHydratedPhoneBackup({
            tolerateMissingFiles: true,
            onFileError: detail => {
              skippedFiles.push(detail.path);
            },
          });
          backup = hydratedBackup;
        }
        const pluginPresets = await presetStore.exportBackupRecords();
        await yieldToMainThread();
        dataJson = JSON.stringify(backup.data);
        backupMeta = {
          backupKind: backup.backupKind,
          exportedAt: backup.exportedAt,
          schemaVersion: backup.schemaVersion,
        };
        pluginPresetsJson = JSON.stringify(pluginPresets);
      }
      await yieldToMainThread();
      const checksum = await checksumText(`{"data":${dataJson},"pluginPresets":${pluginPresetsJson}}`);
      const latest = snapshots.value[0];
      if (!force && latest?.checksum === checksum) {
        lastSnapshotReferences = snapshotReferences;
        consecutiveAutoFailures = 0;
        return latest;
      }

      await yieldToMainThread();
      const id = snapshotId();
      const createdAt = new Date().toISOString();
      const backupShellJson = `{"backupKind":${JSON.stringify(backupMeta.backupKind)},"data":${dataJson},"exportedAt":${JSON.stringify(backupMeta.exportedAt)},"schemaVersion":${JSON.stringify(backupMeta.schemaVersion)}}`;
      dataJson = null;
      let payloadJson: string | null = `{"backup":${backupShellJson},"checksum":${JSON.stringify(checksum)},"createdAt":${JSON.stringify(createdAt)},"pluginPresets":${pluginPresetsJson},"reason":${JSON.stringify(reason)},"repositorySchemaVersion":1}`;
      pluginPresetsJson = null;
      await yieldToMainThread();
      const uploaded = indexed
        ? await uploadSnapshotZip(`phone-repository-${id}.zip`, payloadJson)
        : await uploadJson(`phone-repository-${id}.json`, payloadJson);
      payloadJson = null;
      const snapshot: FileRepositorySnapshot = {
        ...(blobPaths.length ? { blobPaths } : {}),
        checksum,
        ...(coveredBytes > 0 ? { coveredBytes } : {}),
        createdAt,
        id,
        ...(indexed ? { indexed: true } : {}),
        path: uploaded.path,
        protected: false,
        reason,
        size: uploaded.size,
      };
      settings.value.snapshots.push(snapshot);
      await saveManifest();
      await pruneSnapshots();
      lastSnapshotReferences = snapshotReferences;
      consecutiveAutoFailures = 0;
      if (skippedFiles.length) {
        lastError.value = `${force ? '手动' : '自动'}快照已跳过 ${skippedFiles.length} 个缺失的旧独立文件（例如 ${skippedFiles[0]}），其余数据已正常备份`;
      }
      return snapshot;
    } catch (error) {
      lastError.value = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      busy.value = false;
    }
  }

  async function readSnapshot(id: string) {
    const snapshot = settings.value.snapshots.find(item => item.id === id);
    if (!snapshot) throw new Error('快照记录已经不存在');
    return normalizePayload(await readSnapshotEnvelope(snapshot.path));
  }

  async function restoreSnapshot(id: string) {
    if (busy.value) return;
    busy.value = true;
    lastError.value = '';
    const presets = usePluginPresetStore();
    try {
      const previousPresets = await presets.exportBackupRecords();
      const payload = await readSnapshot(id);
      await presets.replaceRecords(payload.pluginPresets);
      try {
        await applyPhoneBackup(payload.backup);
      } catch (error) {
        await presets.replaceRecords(previousPresets);
        throw error;
      }
    } catch (error) {
      lastError.value = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      busy.value = false;
    }
  }

  async function removeSnapshot(id: string) {
    const snapshot = settings.value.snapshots.find(item => item.id === id);
    if (!snapshot) return;
    if (snapshot.protected) throw new Error('受保护快照不能删除，请先取消保护');
    settings.value.snapshots = settings.value.snapshots.filter(item => item.id !== id);
    await saveManifest();
    await deleteFile(snapshot.path);
    await cleanupUnreferencedBlobs(snapshot.blobPaths ?? []);
  }

  async function setProtected(id: string, value: boolean) {
    const snapshot = settings.value.snapshots.find(item => item.id === id);
    if (!snapshot) return;
    snapshot.protected = value;
    await saveManifest();
  }

  async function setAutoEnabled(value: boolean) {
    settings.value.autoEnabled = value;
    await saveManifest();
  }

  async function setRetention(value: number) {
    settings.value.retention = Math.min(50, Math.max(3, Math.round(value || 10)));
    await saveManifest();
    await pruneSnapshots();
  }

  async function exportSnapshot(id: string) {
    const payload = await readSnapshot(id);
    const domainFieldMap = new Map(
      getRegisteredPhoneBackupDomains()
        .filter(domain => domain.scope === 'chat' && Boolean(domain.field))
        .map(domain => [domain.key, domain.field!]),
    );
    const exportPayload = cloneJsonValue(payload);
    const domains = isRecord(exportPayload.backup.data.domains) ? exportPayload.backup.data.domains : {};
    const hasIndexedScopeFiles = Object.values(domains).some(
      domainVal => isRecord(domainVal) && isRecord(domainVal.scopeFiles) && Object.keys(domainVal.scopeFiles).length > 0,
    );
    const stamp = payload.createdAt.replace(/[:.]/gu, '-');

    let blob: Blob;
    let downloadName: string;
    if (hasIndexedScopeFiles) {
      const builder = await createStreamingZipBuilder();
      const encoder = new TextEncoder();
      for (const [domainKey, domainVal] of Object.entries(domains)) {
        if (!isRecord(domainVal) || !isRecord(domainVal.scopeFiles)) continue;
        const field = domainFieldMap.get(domainKey) || `sillytavern_phone_${domainKey}`;
        const slug = slugFromField(field);
        const entries = Object.entries(domainVal.scopeFiles);
        for (let index = 0; index < entries.length; index += 1) {
          const [scopeKey, fileEntry] = entries[index]!;
          if (!isChatScopedFileEntry(fileEntry)) continue;
          const archivePath = `scopes/${slug}/${String(index + 1).padStart(3, '0')}-${hashScopeKey(scopeKey)}.json`;
          try {
            const { bytes } = await readChatScopeFileRawBytesWithFallback(field, scopeKey, fileEntry.path);
            await builder.addFile(archivePath, bytes);
            domainVal.scopeFiles[scopeKey] = {
              ...fileEntry,
              bytes: bytes.byteLength,
              path: archivePath,
            };
          } catch (error) {
            console.warn(`[tavern-phone] Skipped missing file during snapshot ZIP export (${fileEntry.path}):`, error);
            delete domainVal.scopeFiles[scopeKey];
          }
          await yieldToMainThread();
        }
      }
      await builder.addFile('snapshot.json', encoder.encode(JSON.stringify(exportPayload)));
      blob = await builder.finish();
      downloadName = `phone-repository-${stamp}.zip`;
    } else {
      blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      downloadName = `phone-repository-${stamp}.json`;
    }

    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = downloadName;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function importSnapshot(file: File) {
    if (busy.value) throw new Error('文件仓库正在忙，请稍后再试');
    busy.value = true;
    lastError.value = '';
    try {
      let payload: FileRepositorySnapshotPayload;
      const importedBlobs = new Set<string>();
      let coveredBytes = 0;
      let indexed = false;

      if (await isZipBlob(file)) {
        const archive = await openLazyZipArchive(file);
        if (archive.has('snapshot.json')) {
          payload = normalizePayload(await archive.readEntryJson('snapshot.json'));
        } else if (archive.has('manifest.json')) {
          const rawBackup = parsePrettified(PhoneBackupSchema, await archive.readEntryJson('manifest.json'));
          if (rawBackup.backupKind !== 'full') {
            throw new Error('只支持将完整备份压缩包导入为文件仓库快照');
          }
          const embeddedPresets = getEmbeddedPluginPresets(rawBackup);
          const pluginPresets = embeddedPresets?.records ?? [];
          const strippedBackup = cloneJsonValue(rawBackup);
          strippedBackup.data.pluginPresets = { appDefaults: {}, records: [] };
          payload = normalizePayload({
            backup: strippedBackup,
            checksum: '',
            createdAt: strippedBackup.exportedAt,
            pluginPresets,
            reason: '导入快照',
            repositorySchemaVersion: 1,
          });
        } else {
          throw new Error('压缩包内缺少 snapshot.json 或 manifest.json');
        }

        const domainFieldMap = new Map(
          getRegisteredPhoneBackupDomains()
            .filter(domain => domain.scope === 'chat' && Boolean(domain.field))
            .map(domain => [domain.key, domain.field!]),
        );
        const knownBlobs = collectAllKnownBlobPaths();
        const domains = isRecord(payload.backup.data.domains) ? payload.backup.data.domains : {};
        for (const [domainKey, domainVal] of Object.entries(domains)) {
          if (!isRecord(domainVal) || !isRecord(domainVal.scopeFiles)) continue;
          const field = domainFieldMap.get(domainKey) || `sillytavern_phone_${domainKey}`;
          for (const [scopeKey, fileEntry] of Object.entries(domainVal.scopeFiles)) {
            if (!isChatScopedFileEntry(fileEntry)) continue;
            if (archive.has(fileEntry.path)) {
              const rawBytes = await archive.readEntryBytes(fileEntry.path);
              const { blobPath } = await uploadCompressedRepositoryBlob(field, scopeKey, rawBytes, knownBlobs);
              domainVal.scopeFiles[scopeKey] = {
                ...fileEntry,
                bytes: rawBytes.byteLength,
                path: blobPath,
              };
              knownBlobs.add(blobPath);
              importedBlobs.add(blobPath);
              coveredBytes += rawBytes.byteLength;
              indexed = true;
              await yieldToMainThread();
            } else {
              coveredBytes += fileEntry.bytes;
              if (isRepositoryBlobPath(fileEntry.path)) importedBlobs.add(normalizeScopeFilePath(fileEntry.path));
              indexed = true;
            }
          }
        }
      } else {
        payload = normalizePayload(JSON.parse((await file.text()).replace(/^\uFEFF/u, '')));
      }

      const checksum =
        payload.checksum ||
        (await checksumText(JSON.stringify({ data: payload.backup.data, pluginPresets: payload.pluginPresets })));
      const id = snapshotId();
      const serialized = JSON.stringify({ ...payload, checksum });
      const uploaded = indexed
        ? await uploadSnapshotZip(`phone-repository-${id}.zip`, serialized)
        : await uploadJson(`phone-repository-${id}.json`, serialized);
      const snapshot: FileRepositorySnapshot = {
        ...(importedBlobs.size ? { blobPaths: [...importedBlobs] } : {}),
        checksum,
        ...(coveredBytes > 0 ? { coveredBytes } : {}),
        createdAt: payload.createdAt,
        id,
        ...(indexed ? { indexed: true } : {}),
        path: uploaded.path,
        protected: true,
        reason: '导入快照',
        size: uploaded.size,
      };
      settings.value.snapshots.push(snapshot);
      await saveManifest();
      return snapshot;
    } catch (error) {
      lastError.value = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      busy.value = false;
    }
  }

  function startAutoSnapshots() {
    if (intervalId !== null) return;
    void initialize();
    void syncNativeGenerationBusy();

    generationEventStops = [
      onTavernEvent('GENERATION_STARTED', (_type?: unknown, _options?: unknown, dryRun?: unknown) => {
        if (dryRun) return;
        void syncNativeGenerationBusy();
      }),
      onTavernEvent('GENERATION_ENDED', () => {
        lastGenerationEndedAt = Date.now();
        void syncNativeGenerationBusy();
      }),
      onTavernEvent('GENERATION_STOPPED', () => {
        lastGenerationEndedAt = Date.now();
        void syncNativeGenerationBusy();
      }),
      onTavernEvent('CHAT_CHANGED', () => {
        void syncNativeGenerationBusy();
      }),
    ];
    stopTaskRunningWatch = watch(
      () => generationTasks.hasRunningTasks,
      (running, wasRunning) => {
        if (wasRunning && !running) lastGenerationEndedAt = Date.now();
      },
    );

    const scheduleRetry = (delayMs = AUTO_RETRY_MS) => {
      if (initialTimer !== null) return;
      initialTimer = window.setTimeout(() => {
        initialTimer = null;
        scheduleSnapshot();
      }, delayMs);
    };

    const scheduleSnapshot = () => {
      if (!settings.value.autoEnabled || document.visibilityState === 'hidden' || idleHandle !== null) return;
      if (generationIsActive()) {
        lastGenerationEndedAt = Date.now();
        scheduleRetry(AUTO_POST_GENERATION_COOLDOWN_MS);
        return;
      }
      const remainingCooldown = AUTO_POST_GENERATION_COOLDOWN_MS - (Date.now() - lastGenerationEndedAt);
      if (lastGenerationEndedAt > 0 && remainingCooldown > 0) {
        scheduleRetry(remainingCooldown);
        return;
      }
      if (!trackedDataChanged()) return;
      idleHandle = scheduleIdleTask(() => {
        idleHandle = null;
        if (generationIsActive()) {
          lastGenerationEndedAt = Date.now();
          scheduleRetry(AUTO_POST_GENERATION_COOLDOWN_MS);
          return;
        }
        if (!trackedDataChanged()) return;
        void createSnapshot('自动快照', false)
          .then(snapshot => {
            if (!snapshot) scheduleRetry();
            else consecutiveAutoFailures = 0;
          })
          .catch(() => {
            const delay =
              AUTO_FAILURE_BACKOFF_MS[Math.min(consecutiveAutoFailures, AUTO_FAILURE_BACKOFF_MS.length - 1)] ??
              AUTO_FAILURE_BACKOFF_MS[AUTO_FAILURE_BACKOFF_MS.length - 1]!;
            consecutiveAutoFailures += 1;
            scheduleRetry(delay);
          });
      }, 10000);
    };

    initialTimer = window.setTimeout(() => {
      initialTimer = null;
      scheduleSnapshot();
    }, AUTO_INITIAL_DELAY_MS);
    intervalId = window.setInterval(scheduleSnapshot, AUTO_INTERVAL_MS);
  }

  function stopAutoSnapshots() {
    if (initialTimer !== null) window.clearTimeout(initialTimer);
    if (intervalId !== null) window.clearInterval(intervalId);
    cancelIdleTask(idleHandle);
    initialTimer = null;
    intervalId = null;
    idleHandle = null;
    nativeGenerationBusy = false;
    generationEventStops.forEach(stop => stop.stop());
    generationEventStops = [];
    stopTaskRunningWatch?.();
    stopTaskRunningWatch = null;
  }

  return {
    busy,
    createSnapshot,
    exportSnapshot,
    importSnapshot,
    initialize,
    lastError,
    readSnapshot,
    removeSnapshot,
    restoreSnapshot,
    setAutoEnabled,
    setProtected,
    setRetention,
    settings,
    snapshots,
    startAutoSnapshots,
    stopAutoSnapshots,
  };
});
