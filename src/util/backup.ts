import { getRegisteredPhoneBackupDomains, getRegisteredPhoneBackupRehydrateHandlers } from '@/core/appRegistry';
import { baguField } from '@/store/bagu';
import { promptField } from '@/store/prompts';
import { recoveryField } from '@/store/recovery';
import { readerSettingsField } from '@/store/reader';
import { usePluginPresetStore } from '@/store/pluginPresets';
import {
  flushPendingChatScopedDomains,
  getCurrentChatScopeKey,
  getEffectiveScopeDataSync,
  hydrateChatScopedEnvelopeForExport,
  readChatScopedEnvelope,
  type ChatScopedEnvelope,
  type ChatScopedFileEntry,
} from '@/store/chatScoped';
import { flushPendingSettingsPersists } from '@/util/debouncedPersist';
import {
  canUseChatScopedFileApi,
  deleteCachedChatScopeData,
  deleteChatScopeFile,
  flushAllChatScopeFileUploads,
  freezeChatScopeFileForSnapshot,
  isChatScopedFileEntry,
  isRepositoryBlobPath,
  isScopeValueEffectivelyEmpty,
  normalizeScopeFilePath,
  readChatScopeFileRawBytesWithFallback,
  setCachedChatScopeData,
  summarizeChatScopePayload,
  uploadChatScopeFile,
  uploadRawChatScopeFileBytes,
} from '@/util/chatScopedFiles';
import { createStreamingZipBuilder, isZipBlob, openLazyZipArchive, type LazyZipArchive } from '@/util/backupZip';
import { decodeScopePayload, encodeScopePayload } from '@/util/scopeStorageCodec';
import {
  getEmbeddedPluginPresets,
  isFullPhoneBackup,
  PhoneBackupFullDataSchema,
  PhoneBackupSchema,
  type PhoneBackup,
  type PluginPresetBackupBundle,
} from '@/type/backup';
import { parsePrettified } from '@/util/zod';
import { executeBackupImportTransaction } from '@/util/backupTransaction';
import { executeBackupResourceTransaction } from '@/util/backupResourceTransaction';
import {
  analyzeBackupDomainCoverage,
  assertFullBackupImportAllowed,
  selectCurrentChatBackupDomains,
  selectGeneratedContentDomains,
} from '@/util/backupPolicy';
import {
  ChatFloorBackupSchema,
  listChatFloorBackups,
  replaceChatFloorBackups,
  type ChatFloorBackup,
} from '@/util/chatFloorBackup';
import { getOptionalGlobalFunction } from '@/util/runtime';
// eslint-disable-next-line import-x/no-nodejs-modules
import { getRequestHeaders, saveSettingsDebounced } from '@sillytavern/script';
import { extension_settings } from '@sillytavern/scripts/extensions';
import { setting_field, Settings } from '@/type/settings';
import { preserveExternalProfileApiKeys } from '@/util/backupSecrets';
import { migrateHomeLayoutDockCapacity } from '@/core/appLayout';

export interface PhoneBackupScopeOption {
  collections: number;
  domainLabels: string[];
  items: number;
  label: string;
  scopeKey: string;
}

export interface PhoneBackupImportPlan {
  domainsToReplace: string[];
  missingDomainLabels: string[];
  target: 'full' | 'current-chat';
  unknownDomainKeys: string[];
}

export interface PhoneBackupTransferProgress {
  current: number;
  phase: 'export' | 'restore';
  total: number;
}

const backupZipArchives = new WeakMap<PhoneBackup, LazyZipArchive>();

function backupZipScopeSlug(field: string) {
  const stripped = field.replace(/^sillytavern_phone_/u, '');
  const slug = stripped.replace(/[^a-zA-Z0-9_-]+/gu, '-').replace(/^-+|-+$/gu, '').toLowerCase();
  return slug || 'scope';
}

function backupZipScopeHash(scopeKey: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < scopeKey.length; index += 1) {
    hash ^= scopeKey.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function yieldToBackupMainThread(): Promise<void> {
  return new Promise(resolve => {
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      window.setTimeout(resolve, 0);
      return;
    }
    setTimeout(resolve, 0);
  });
}

const backupDomainLabels: Record<string, string> = {
  'chat-insert': '插入工具',
  diaries: '日记',
  digests: '摘抄',
  'generation-aliases': '生成称呼替换',
  'generation-tasks': '生成任务',
  'entry-library': '条目库',
  extras: '番外',
  forum: '论坛',
  letters: '书信',
  media: '媒体生成',
  'mvu-modifier': 'MVU 收藏与记录',
  profiles: '资料表',
  'preview-drafts': '未保存预览',
  'preset-link': '预设绑定',
  'regex-display': '正则显示',
  'status-display': '状态栏方案',
  relationship: '关系网',
  relationships: '关系网',
  summaries: '总结',
  theater: '小剧场',
  theme: '主题',
  timekeeper: '时间确认',
  workbench: '工作台',
  'world-slots': '世界书槽位',
};

function timestampLabel(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  const hour = String(value.getHours()).padStart(2, '0');
  const minute = String(value.getMinutes()).padStart(2, '0');
  const second = String(value.getSeconds()).padStart(2, '0');
  return `${year}${month}${day}-${hour}${minute}${second}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isChatScopedEnvelope(value: unknown): value is {
  __chatScoped: true;
  legacyScopeMigrations?: Record<string, unknown>;
  scopes: Record<string, unknown>;
} {
  return isRecord(value) && value.__chatScoped === true && isRecord(value.scopes);
}

type ChatScopedBackupEnvelope = {
  __chatScoped: true;
  legacyScopeMigrations: Record<string, string>;
  scopeFiles?: Record<string, ChatScopedFileEntry>;
  scopes: Record<string, unknown>;
  storageVersion?: 2;
};

type StagedPhoneBackupDomainImport = {
  data: unknown;
  domain: ReturnType<typeof getRegisteredPhoneBackupDomains>[number];
};

type PreparedFullPhoneBackupImport = {
  chatFloorBackups: ChatFloorBackup[];
  data: z.infer<typeof PhoneBackupFullDataSchema>;
  embeddedPluginPresets: PluginPresetBackupBundle | null;
  homeIconAssets: Array<{ data: string; id: string; name: string }>;
  plan: PhoneBackupImportPlan;
  stagedDomains: StagedPhoneBackupDomainImport[];
  stagedSettings: Settings;
  worldbooks: PhoneBackupWorldbook[];
};

type PhoneBackupWorldbook = { entries: unknown[]; name: string };

function decodeHomeIconBackupData(value: string) {
  let binary = '';
  try {
    binary = atob(value);
  } catch {
    throw new Error('图标资源不是有效的 base64 数据');
  }
  if (!binary.length || binary.length > 5 * 1024 * 1024) throw new Error('图标资源为空或超过 5 MB');
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function uploadHomeIconBackupAsset(asset: { data: string; id: string; name: string }) {
  const extension = asset.name.split('.').pop()?.toLowerCase() || '';
  if (!['gif', 'jpeg', 'jpg', 'png', 'webp'].includes(extension)) throw new Error(`图标资源格式不支持：${asset.name}`);
  decodeHomeIconBackupData(asset.data);
  const fileName = `phone-icon-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
  const response = await fetch('/api/files/upload', {
    method: 'POST',
    headers: getRequestHeaders(),
    body: JSON.stringify({
      data: asset.data,
      name: fileName,
    }),
  });
  if (!response.ok) throw new Error(`图标资源上传失败：HTTP ${response.status}`);
  const result = await response.json();
  return String(result.path || `user/files/${fileName}`).replace(/^\/+/, '');
}

async function deleteImportedHomeIcon(path: string) {
  if (!path) return;
  const response = await fetch('/api/files/delete', {
    method: 'POST',
    headers: getRequestHeaders(),
    body: JSON.stringify({ path }),
  });
  if (!response.ok && response.status !== 404) throw new Error(`图标资源回滚删除失败：HTTP ${response.status}`);
}

type PreparedChatPhoneBackupImport = {
  plan: PhoneBackupImportPlan;
  stagedDomains: StagedPhoneBackupDomainImport[];
  sourceScopeKey: string;
  targetScopeKey: string;
};

function getBackupDomainData(backup: PhoneBackup, key: string) {
  return backup.data.domains[key];
}

function createEmptyEnvelope(): ChatScopedBackupEnvelope {
  return {
    __chatScoped: true,
    legacyScopeMigrations: {},
    scopes: {},
  };
}

function cloneChatScopedEnvelope(raw: unknown): ChatScopedBackupEnvelope {
  if (!isChatScopedEnvelope(raw)) return createEmptyEnvelope();
  const legacyScopeMigrations = isRecord(raw.legacyScopeMigrations)
    ? Object.fromEntries(
        Object.entries(raw.legacyScopeMigrations).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      )
    : {};
  const rawScopeFiles = isRecord((raw as Record<string, unknown>).scopeFiles)
    ? ((raw as Record<string, unknown>).scopeFiles as Record<string, ChatScopedFileEntry>)
    : undefined;
  const hasScopeFiles = Boolean(rawScopeFiles && Object.keys(rawScopeFiles).length);
  return {
    __chatScoped: true,
    legacyScopeMigrations,
    ...(hasScopeFiles ? { scopeFiles: klona(rawScopeFiles), storageVersion: 2 as const } : {}),
    scopes: klona(raw.scopes),
  };
}

interface ExternalizedStagedDomainsResult {
  domains: StagedPhoneBackupDomainImport[];
  supersededPaths: string[];
  uploadedPaths: string[];
  applyCache: () => void;
}

async function externalizeStagedChatDomains(
  stagedDomains: StagedPhoneBackupDomainImport[],
  options: {
    onProgress?: (progress: PhoneBackupTransferProgress) => void;
    onlyScopeKey?: string;
    zipArchive?: LazyZipArchive;
  } = {},
): Promise<ExternalizedStagedDomainsResult> {
  const uploadedPaths: string[] = [];
  const supersededPaths: string[] = [];
  const cacheUpdates: Array<() => void> = [];
  const canUpload = canUseChatScopedFileApi();
  const currentScopeKey = getCurrentChatScopeKey();
  const totalZipEntries = options.zipArchive
    ? stagedDomains.reduce((sum, entry) => {
        if (entry.domain.scope !== 'chat' || !entry.domain.field || !isChatScopedEnvelope(entry.data)) return sum;
        const rawFiles = isRecord((entry.data as Record<string, unknown>).scopeFiles)
          ? ((entry.data as Record<string, unknown>).scopeFiles as Record<string, unknown>)
          : {};
        if (options.onlyScopeKey) {
          return sum + (Object.prototype.hasOwnProperty.call(rawFiles, options.onlyScopeKey) ? 1 : 0);
        }
        return sum + Object.keys(rawFiles).length;
      }, 0)
    : 0;
  let processedZipEntries = 0;

  try {
    const nextDomains: StagedPhoneBackupDomainImport[] = [];
    for (const entry of stagedDomains) {
      const { data, domain } = entry;
      if (domain.scope !== 'chat' || !domain.field || !isChatScopedEnvelope(data)) {
        nextDomains.push(entry);
        continue;
      }

      const field = domain.field;
      const previous = readChatScopedEnvelope(field, currentScopeKey);
      const prevFiles = previous.scopeFiles ?? {};
      const existingPrevPaths = new Set(Object.values(prevFiles).map(item => normalizeScopeFilePath(item.path)));
      const nextScopeFiles: Record<string, ChatScopedFileEntry> = options.onlyScopeKey ? { ...prevFiles } : {};
      const nextInlineScopes: Record<string, unknown> = options.onlyScopeKey ? { ...previous.scopes } : {};
      const rawIncomingFiles = isRecord((data as Record<string, unknown>).scopeFiles)
        ? ((data as Record<string, unknown>).scopeFiles as Record<string, unknown>)
        : {};
      const incomingFileKeys = options.onlyScopeKey
        ? Object.prototype.hasOwnProperty.call(rawIncomingFiles, options.onlyScopeKey)
          ? [options.onlyScopeKey]
          : []
        : Object.keys(rawIncomingFiles);
      let adoptedIndexedFiles = false;
      for (const scopeKey of incomingFileKeys) {
        if (Object.prototype.hasOwnProperty.call(data.scopes, scopeKey)) continue;
        const entry = rawIncomingFiles[scopeKey];
        if (!isChatScopedFileEntry(entry)) continue;
        const normalizedPath = normalizeScopeFilePath(entry.path);
        if (options.zipArchive) {
          // 从 ZIP 压缩包按需单文件解压并逐个上传到独立文件，峰值内存仅占当前单文件大小。
          const rawBytes = await options.zipArchive.readEntryBytes(normalizedPath);
          const rawText = new TextDecoder('utf-8').decode(rawBytes).replace(/^\uFEFF/u, '');
          const parsedJson = JSON.parse(rawText) as unknown;
          const isEncodedV2 = isRecord(parsedJson) && parsedJson.formatVersion === 2 && isRecord(parsedJson.replayPool);
          if (canUpload) {
            const uploaded = isEncodedV2
              ? await uploadRawChatScopeFileBytes(field, scopeKey, rawBytes, {
                  collections: Number(entry.collections) || 0,
                  items: Number(entry.items) || 0,
                  updatedAt: String(entry.updatedAt || '') || undefined,
                })
              : await uploadChatScopeFile(field, scopeKey, decodeScopePayload(parsedJson));
            if (!existingPrevPaths.has(normalizeScopeFilePath(uploaded.path))) {
              uploadedPaths.push(uploaded.path);
            }
            const oldPath = prevFiles[scopeKey]?.path;
            if (oldPath && oldPath !== uploaded.path && !isRepositoryBlobPath(oldPath)) supersededPaths.push(oldPath);
            nextScopeFiles[scopeKey] = uploaded;
            delete nextInlineScopes[scopeKey];
            cacheUpdates.push(() => deleteCachedChatScopeData(field, scopeKey));
          } else {
            const decoded = decodeScopePayload(parsedJson);
            delete nextScopeFiles[scopeKey];
            nextInlineScopes[scopeKey] = decoded;
            cacheUpdates.push(() => setCachedChatScopeData(field, scopeKey, decoded, currentScopeKey));
          }
          processedZipEntries += 1;
          options.onProgress?.({ current: processedZipEntries, phase: 'restore', total: totalZipEntries });
          await yieldToBackupMainThread();
        } else {
          if (canUpload && isRepositoryBlobPath(normalizedPath) && normalizedPath.toLowerCase().endsWith('.zip')) {
            // 恢复压缩快照块时将其解压写回活跃固定文件 -v2.json，保持日常读写零解压开销且不改动原快照块。
            const { bytes } = await readChatScopeFileRawBytesWithFallback(field, scopeKey, normalizedPath);
            const uploaded = await uploadRawChatScopeFileBytes(field, scopeKey, bytes, {
              collections: Number(entry.collections) || 0,
              items: Number(entry.items) || 0,
              updatedAt: String(entry.updatedAt || '') || undefined,
            });
            if (!existingPrevPaths.has(normalizeScopeFilePath(uploaded.path))) {
              uploadedPaths.push(uploaded.path);
            }
            nextScopeFiles[scopeKey] = uploaded;
            delete nextInlineScopes[scopeKey];
            cacheUpdates.push(() => deleteCachedChatScopeData(field, scopeKey));
            adoptedIndexedFiles = true;
            await yieldToBackupMainThread();
            continue;
          }
          nextScopeFiles[scopeKey] = {
            bytes: entry.bytes,
            collections: Number(entry.collections) || 0,
            items: Number(entry.items) || 0,
            path: normalizedPath,
            updatedAt: String(entry.updatedAt || ''),
          };
          delete nextInlineScopes[scopeKey];
          cacheUpdates.push(() => deleteCachedChatScopeData(field, scopeKey));
          adoptedIndexedFiles = true;
        }
      }
      const keysToProcess = options.onlyScopeKey
        ? Object.prototype.hasOwnProperty.call(data.scopes, options.onlyScopeKey)
          ? [options.onlyScopeKey]
          : []
        : Object.keys(data.scopes);

      for (const scopeKey of keysToProcess) {
        const decoded = decodeScopePayload(data.scopes[scopeKey]);
        if (isScopeValueEffectivelyEmpty(decoded)) {
          const oldPath = prevFiles[scopeKey]?.path;
          if (oldPath && !isRepositoryBlobPath(oldPath)) supersededPaths.push(oldPath);
          delete nextScopeFiles[scopeKey];
          delete nextInlineScopes[scopeKey];
          cacheUpdates.push(() => deleteCachedChatScopeData(field, scopeKey));
          continue;
        }
        if (canUpload) {
          const uploaded = await uploadChatScopeFile(field, scopeKey, decoded);
          if (!existingPrevPaths.has(normalizeScopeFilePath(uploaded.path))) {
            uploadedPaths.push(uploaded.path);
          }
          const oldPath = prevFiles[scopeKey]?.path;
          if (oldPath && oldPath !== uploaded.path && !isRepositoryBlobPath(oldPath)) supersededPaths.push(oldPath);
          nextScopeFiles[scopeKey] = uploaded;
          delete nextInlineScopes[scopeKey];
          cacheUpdates.push(() => setCachedChatScopeData(field, scopeKey, decoded, currentScopeKey, uploaded.path));
        } else {
          delete nextScopeFiles[scopeKey];
          nextInlineScopes[scopeKey] = decoded;
          cacheUpdates.push(() => setCachedChatScopeData(field, scopeKey, decoded, currentScopeKey));
        }
      }

      if (!options.onlyScopeKey) {
        Object.entries(prevFiles).forEach(([scopeKey, fileEntry]) => {
          if (!Object.prototype.hasOwnProperty.call(nextScopeFiles, scopeKey)) {
            // 恢复索引式快照或清理内容时绝不能误删文件仓库快照所引用的不可变数据块。
            if (!adoptedIndexedFiles && !isRepositoryBlobPath(fileEntry.path)) {
              supersededPaths.push(fileEntry.path);
            }
            cacheUpdates.push(() => deleteCachedChatScopeData(field, scopeKey));
          }
        });
      }

      const hasFiles = Object.keys(nextScopeFiles).length > 0;
      const legacyScopeMigrations = isRecord(data.legacyScopeMigrations)
        ? Object.fromEntries(
            Object.entries(data.legacyScopeMigrations).filter(
              (item): item is [string, string] => typeof item[1] === 'string',
            ),
          )
        : {};
      const externalizedEnvelope: ChatScopedEnvelope = {
        __chatScoped: true,
        legacyScopeMigrations,
        ...(hasFiles ? { scopeFiles: nextScopeFiles, storageVersion: 2 as const } : {}),
        scopes: nextInlineScopes,
      };
      nextDomains.push({ data: externalizedEnvelope, domain });
    }

    return {
      applyCache: () => cacheUpdates.forEach(fn => fn()),
      domains: nextDomains,
      supersededPaths,
      uploadedPaths,
    };
  } catch (error) {
    await Promise.all(uploadedPaths.map(path => deleteChatScopeFile(path)));
    throw error;
  }
}

function stageDomainImports(
  entries: Array<{ data: unknown; domain: StagedPhoneBackupDomainImport['domain'] }>,
  domainVersions: Record<string, number> = {},
): StagedPhoneBackupDomainImport[] {
  return entries.map(entry => {
    const sourceVersion = domainVersions[entry.domain.key] ?? 1;
    if (sourceVersion !== entry.domain.schemaVersion) {
      throw new Error(
        `备份域“${entry.domain.key}”版本 ${sourceVersion} 与当前版本 ${entry.domain.schemaVersion} 不一致`,
      );
    }
    const parsed = entry.domain.schema.safeParse(entry.data);
    if (!parsed.success) {
      throw new Error(`备份域“${entry.domain.key}”校验失败：${parsed.error.issues[0]?.message ?? '数据格式无效'}`);
    }
    return {
      data: klona(parsed.data),
      domain: entry.domain,
    };
  });
}

function getBackupDomainVersions() {
  return Object.fromEntries(getRegisteredPhoneBackupDomains().map(domain => [domain.key, domain.schemaVersion]));
}

function buildImportPlan(
  target: PhoneBackupImportPlan['target'],
  stagedDomains: StagedPhoneBackupDomainImport[],
  missingDomains: StagedPhoneBackupDomainImport['domain'][],
  unknownDomainKeys: string[],
): PhoneBackupImportPlan {
  return {
    domainsToReplace: stagedDomains.map(({ domain }) => backupDomainLabels[domain.key] ?? domain.key),
    missingDomainLabels: missingDomains.map(domain => backupDomainLabels[domain.key] ?? domain.key),
    target,
    unknownDomainKeys,
  };
}

function restoreExtensionSettings(snapshot: typeof extension_settings) {
  Object.keys(extension_settings).forEach(key => delete extension_settings[key]);
  Object.assign(extension_settings, snapshot);
}

async function commitBackupImport(commit: () => void, rehydrateHandlers: Array<() => void>) {
  const handlers = [...new Set(rehydrateHandlers)];
  await executeBackupImportTransaction({
    captureSnapshot: () => klona(extension_settings),
    commit,
    persist: () => saveSettingsDebounced(),
    rehydrate: () => handlers.forEach(handler => handler()),
    restoreSnapshot: restoreExtensionSettings,
  });
}

function getDomainRehydrateHandlers(stagedDomains: StagedPhoneBackupDomainImport[]) {
  return stagedDomains
    .map(({ domain }) => domain.rehydrateFromSettings)
    .filter((handler): handler is () => void => Boolean(handler));
}

function countBackupScopeData(domainKey: string, raw: unknown) {
  if (!isRecord(raw)) {
    return { collections: 0, items: 0 };
  }

  if (domainKey === 'summaries') {
    const books = Array.isArray(raw.books) ? raw.books : [];
    return {
      collections: books.length,
      items: books.reduce((sum, book) => sum + (Array.isArray(book.entries) ? book.entries.length : 0), 0),
    };
  }

  if (domainKey === 'diaries' || domainKey === 'letters') {
    const books = Array.isArray(raw.books) ? raw.books : [];
    return {
      collections: books.length,
      items: books.reduce((sum, book) => sum + (Array.isArray(book.entries) ? book.entries.length : 0), 0),
    };
  }

  if (domainKey === 'extras') {
    const books = Array.isArray(raw.books) ? raw.books : [];
    return {
      collections: books.length,
      items: books.reduce(
        (sum, book) =>
          sum +
          (Array.isArray(book.chapters) ? book.chapters.length : 0) +
          (Array.isArray(book.summaries) ? book.summaries.length : 0),
        0,
      ),
    };
  }

  if (domainKey === 'forum') {
    const boards = Array.isArray(raw.boards) ? raw.boards.filter(isRecord) : [];
    return {
      collections: boards.length,
      items: boards.reduce((sum, board) => {
        const threads = Array.isArray(board.threads) ? board.threads.filter(isRecord) : [];
        return (
          sum +
          threads.reduce(
            (threadSum, thread) => threadSum + 1 + (Array.isArray(thread.replies) ? thread.replies.length : 0),
            0,
          )
        );
      }, 0),
    };
  }

  if (domainKey === 'theater') {
    const entries = Array.isArray(raw.entries) ? raw.entries : [];
    return {
      collections: entries.length ? 1 : 0,
      items: entries.length,
    };
  }

  if (domainKey === 'digests') {
    const entries = Array.isArray(raw.entries) ? raw.entries : [];
    return {
      collections: entries.length ? 1 : 0,
      items: entries.length,
    };
  }

  if (domainKey === 'media' || domainKey === 'profiles') {
    const entries = Array.isArray(raw.entries) ? raw.entries.filter(isRecord) : [];
    return {
      collections: new Set(entries.map(entry => (typeof entry.kind === 'string' ? entry.kind : ''))).size,
      items: entries.length,
    };
  }

  if (domainKey === 'relationship' || domainKey === 'relationships') {
    const characters = Array.isArray(raw.characters) ? raw.characters : [];
    const links = Array.isArray(raw.links) ? raw.links : [];
    return {
      collections: characters.length ? 1 : 0,
      items: links.length,
    };
  }

  if (domainKey === 'world-slots') {
    const slots = Array.isArray(raw.slots) ? raw.slots : [];
    return {
      collections: (typeof raw.bookName === 'string' && raw.bookName.trim()) || slots.length ? 1 : 0,
      items: slots.length,
    };
  }

  if (domainKey === 'timekeeper') {
    const people = Array.isArray(raw.people) ? raw.people : [];
    const hasTimeSettings = ['calendar', 'eraName', 'current', 'delta'].some(key => typeof raw[key] !== 'undefined');
    return {
      collections: people.length || hasTimeSettings ? 1 : 0,
      items: people.length || hasTimeSettings ? Math.max(people.length, 1) : 0,
    };
  }

  if (domainKey === 'generation-tasks') {
    const tasks = Array.isArray(raw.tasks) ? raw.tasks : [];
    return {
      collections: tasks.length ? 1 : 0,
      items: tasks.length,
    };
  }

  if (domainKey === 'preview-drafts') {
    const drafts = Array.isArray(raw.drafts) ? raw.drafts : [];
    return {
      collections: drafts.length ? 1 : 0,
      items: drafts.length,
    };
  }

  return { collections: 0, items: 0 };
}

function formatScopeLabel(scopeKey: string) {
  const marker = ':chat:';
  const index = scopeKey.lastIndexOf(marker);
  if (index < 0) return scopeKey;
  const owner = scopeKey.slice(0, index);
  const ownerName = owner.includes(':') ? owner.slice(owner.indexOf(':') + 1) : owner;
  const chatName = scopeKey.slice(index + marker.length);
  return `${ownerName || '未知角色'} / ${chatName === '__no_chat__' ? '未知聊天（旧数据）' : chatName || '未命名聊天'}`;
}

function sanitizeSettingsForJsonBackup(rawSettings: unknown) {
  const parsed = parsePrettified(Settings, klona(rawSettings ?? {}));
  parsed.layout = migrateHomeLayoutDockCapacity(parsed.layout);
  parsed.interfaceSize.dockColumns = Math.min(4, Math.max(3, parsed.interfaceSize.dockColumns));
  parsed.textProvider.externalProfiles.forEach(profile => {
    profile.apiKey = '';
  });
  parsed.customFont = {
    fonts: [],
    name: '',
    path: '',
    selectedFontId: '',
  };
  if (parsed.fontFamily.startsWith('TavernPhoneImportedFont')) {
    parsed.fontFamily = '';
  }
  (['light', 'dark'] as const).forEach(mode => {
    const profile = parsed.themeProfiles[mode];
    if (profile.fontFamily.startsWith('TavernPhoneImportedFont')) profile.fontFamily = '';
    if (profile.readerFontFamily.startsWith('TavernPhoneImportedFont')) profile.readerFontFamily = '';
  });
  return parsed;
}

export async function hydrateChatDomainsForBackupExport(
  targetScopeKeys?: readonly string[],
  options?: {
    onFileError?: (detail: { error: unknown; field: string; path: string; scopeKey: string }) => void;
    tolerateMissingFiles?: boolean;
  },
) {
  flushPendingChatScopedDomains();
  await flushAllChatScopeFileUploads();
  const registeredDomains = getRegisteredPhoneBackupDomains();
  const hydrated: Record<string, unknown> = {};
  for (const domain of registeredDomains) {
    if (domain.scope !== 'chat' || !domain.field) continue;
    hydrated[domain.key] = await hydrateChatScopedEnvelopeForExport(domain.field, targetScopeKeys, options);
  }
  return hydrated;
}

export function buildPhoneBackup(
  options: {
    chatFloorBackups?: ChatFloorBackup[];
    homeIconAssets?: Array<{ data: string; id: string; name: string }>;
    hydratedDomains?: Record<string, unknown>;
    pluginPresets?: PluginPresetBackupBundle;
    worldbooks?: PhoneBackupWorldbook[];
  } = {},
): PhoneBackup {
  flushPendingSettingsPersists();
  flushPendingChatScopedDomains();
  const scopeKey = getCurrentChatScopeKey();
  const registeredDomains = getRegisteredPhoneBackupDomains();
  const domains = Object.fromEntries(
    registeredDomains.map(domain => {
      if (options.hydratedDomains && Object.prototype.hasOwnProperty.call(options.hydratedDomains, domain.key)) {
        return [domain.key, options.hydratedDomains[domain.key]];
      }
      if (domain.scope === 'chat' && domain.field) {
        const envelope = readChatScopedEnvelope(domain.field, scopeKey);
        const scopes: Record<string, unknown> = {};
        Object.keys(envelope.scopes).forEach(key => {
          const val = getEffectiveScopeDataSync(domain.field!, envelope, key);
          if (typeof val !== 'undefined') scopes[key] = klona(val);
        });
        Object.keys(envelope.scopeFiles ?? {}).forEach(key => {
          const val = getEffectiveScopeDataSync(domain.field!, envelope, key);
          if (typeof val !== 'undefined') scopes[key] = klona(val);
        });
        return [
          domain.key,
          {
            __chatScoped: true,
            legacyScopeMigrations: { ...envelope.legacyScopeMigrations },
            scopes,
          },
        ];
      }
      return [domain.key, domain.exportData(scopeKey)];
    }),
  );
  const pluginPresets = options.pluginPresets
    ? klona(options.pluginPresets)
    : { appDefaults: {}, records: [] };

  return parsePrettified(PhoneBackupSchema, {
    backupKind: 'full',
    schemaVersion: 4,
    exportedAt: new Date().toISOString(),
    data: {
      settings: sanitizeSettingsForJsonBackup(_.get(extension_settings, setting_field, {})),
      prompts: _.get(extension_settings, promptField, {}),
      bagu: _.get(extension_settings, baguField, {}),
      reader: _.get(extension_settings, readerSettingsField, {}),
      recoveries: _.get(extension_settings, recoveryField, {}),
      domains,
      domainVersions: Object.fromEntries(registeredDomains.map(domain => [domain.key, domain.schemaVersion])),
      pluginPresets,
      homeIconAssets: options.homeIconAssets ?? [],
      chatFloorBackups: options.chatFloorBackups ?? [],
      worldbooks: options.worldbooks ?? [],
    },
  });
}

export async function buildHydratedPhoneBackup(options?: {
  onFileError?: (detail: { error: unknown; field: string; path: string; scopeKey: string }) => void;
  tolerateMissingFiles?: boolean;
}) {
  const hydratedDomains = await hydrateChatDomainsForBackupExport(undefined, options);
  return buildPhoneBackup({ hydratedDomains });
}

export interface IndexedPhoneBackupResult {
  backup: PhoneBackup;
  blobPaths: string[];
  coveredBytes: number;
  mutableRefMap: Record<string, string>;
}

/**
 * 面向文件仓库快照的轻量索引式增量备份：
 * - 旧随机后缀文件与已有仓库 blob 直接按路径引用（0 读取、0 解码、0 内存）；
 * - 仅对可变的 -v2.json 逐个按原始字节流冻结为去重不可变 blob；
 * 避免把几十至上百 MB 的全量聊天独立文件解包进移动端内存导致 OOM 闪退。
 */
export async function buildIndexedPhoneBackup(options?: {
  knownBlobPaths?: ReadonlySet<string>;
  onFileError?: (detail: { error: unknown; field: string; path: string; scopeKey: string }) => void;
  reusableMutableMap?: Readonly<Record<string, string>>;
  tolerateMissingFiles?: boolean;
}): Promise<IndexedPhoneBackupResult> {
  flushPendingSettingsPersists();
  flushPendingChatScopedDomains();
  await flushAllChatScopeFileUploads();

  const scopeKey = getCurrentChatScopeKey();
  const registeredDomains = getRegisteredPhoneBackupDomains();
  const indexedDomains: Record<string, unknown> = {};
  const blobPathSet = new Set<string>();
  const knownBlobs = new Set<string>(options?.knownBlobPaths ?? []);
  const mutableRefMap: Record<string, string> = {};
  let coveredBytes = 0;

  for (const domain of registeredDomains) {
    if (domain.scope !== 'chat' || !domain.field) continue;
    const field = domain.field;
    const envelope = readChatScopedEnvelope(field, scopeKey);
    const inlineScopes: Record<string, unknown> = {};
    for (const key of Object.keys(envelope.scopes)) {
      const val = getEffectiveScopeDataSync(field, envelope, key);
      if (typeof val !== 'undefined') inlineScopes[key] = klona(val);
    }

    const frozenScopeFiles: Record<string, ChatScopedFileEntry> = {};
    for (const [key, fileEntry] of Object.entries(envelope.scopeFiles ?? {})) {
      try {
        const frozen = await freezeChatScopeFileForSnapshot(field, key, fileEntry, {
          knownBlobPaths: knownBlobs,
          reusableMutableMap: options?.reusableMutableMap,
        });
        frozenScopeFiles[key] = frozen.entry;
        coveredBytes += frozen.entry.bytes;
        if (frozen.blobPath) {
          blobPathSet.add(frozen.blobPath);
          knownBlobs.add(frozen.blobPath);
          if (frozen.mutableCacheKey) mutableRefMap[frozen.mutableCacheKey] = frozen.blobPath;
        }
      } catch (error) {
        options?.onFileError?.({ error, field, path: fileEntry.path, scopeKey: key });
        if (!options?.tolerateMissingFiles) throw error;
        console.warn(`[tavern-phone] Skipped unreadable scope file during indexed snapshot (${field}/${key}):`, error);
      }
    }

    const hasFiles = Object.keys(frozenScopeFiles).length > 0;
    indexedDomains[domain.key] = {
      __chatScoped: true,
      legacyScopeMigrations: { ...envelope.legacyScopeMigrations },
      ...(hasFiles ? { scopeFiles: frozenScopeFiles, storageVersion: 2 as const } : {}),
      scopes: inlineScopes,
    } satisfies ChatScopedEnvelope;
  }

  const backup = buildPhoneBackup({ hydratedDomains: indexedDomains });
  return {
    backup,
    blobPaths: [...blobPathSet],
    coveredBytes,
    mutableRefMap,
  };
}

async function readAssociatedWorldbooks(backups: ChatFloorBackup[]) {
  if (!backups.length) return [];
  const getCharWorldbookNames = getOptionalGlobalFunction<
    (characterName: string) => { additional: string[]; primary: string | null }
  >('getCharWorldbookNames');
  const getChatWorldbookName = getOptionalGlobalFunction<(chatName: 'current') => string | null>(
    'getChatWorldbookName',
  );
  const names = new Set<string>();
  backups
    .filter(backup => backup.owner.kind === 'char')
    .forEach(backup => {
      try {
        const binding = getCharWorldbookNames?.(backup.owner.displayName);
        if (binding?.primary) names.add(binding.primary);
        binding?.additional.forEach(name => names.add(name));
      } catch {
        // Orphaned chat backups still belong in the export even when their character card is gone.
      }
    });
  const currentChatWorldbook = getChatWorldbookName?.('current');
  if (currentChatWorldbook) names.add(currentChatWorldbook);
  if (!names.size) return [];
  const getWorldbook = getOptionalGlobalFunction<(name: string) => Promise<unknown[]>>('getWorldbook');
  if (!getWorldbook) throw new Error('当前环境无法读取聊天关联的世界书');
  return Promise.all([...names].map(async name => ({ entries: await getWorldbook(name), name })));
}

async function readHomeIconBackupAssets(settings: Settings) {
  return Promise.all(
    settings.homeIconAssets.map(async asset => {
      const response = await fetch(`/${asset.path.replace(/^\/+/, '')}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`图标资源读取失败：${asset.name}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new Error(`图标资源为空或超过 5 MB：${asset.name}`);
      let binary = '';
      bytes.forEach(byte => { binary += String.fromCharCode(byte); });
      return { data: btoa(binary), id: asset.id, name: asset.name };
    }),
  );
}

export async function buildCompletePhoneBackup() {
  const presetStore = usePluginPresetStore();
  const settings = sanitizeSettingsForJsonBackup(_.get(extension_settings, setting_field, {}));
  const [chatFloorBackups, hydratedDomains] = await Promise.all([
    listChatFloorBackups(),
    hydrateChatDomainsForBackupExport(),
  ]);
  return buildPhoneBackup({
    chatFloorBackups,
    homeIconAssets: await readHomeIconBackupAssets(settings),
    hydratedDomains,
    pluginPresets: await presetStore.exportBackupBundle(),
    worldbooks: await readAssociatedWorldbooks(chatFloorBackups),
  });
}

export interface CompletePhoneBackupZipResult {
  blob: Blob;
  fileCount: number;
  filename: string;
  skippedFiles: string[];
}

/**
 * 多文件流式 ZIP 完整备份：
 * - manifest.json 保存全局设置、预设、世界书、楼层备份与各聊天域文件清单；
 * - scopes/<domain>/<index>-<hash>.json 逐个按原始压缩 JSON 字节流写入 ZIP，
 *   避免在手机端把上百 MB 聊天内容一次性解码并拼接成巨型单 JSON 导致闪退。
 */
export async function buildCompletePhoneBackupZip(
  onProgress?: (progress: PhoneBackupTransferProgress) => void,
): Promise<CompletePhoneBackupZipResult> {
  flushPendingSettingsPersists();
  flushPendingChatScopedDomains();
  await flushAllChatScopeFileUploads();

  const presetStore = usePluginPresetStore();
  const scopeKey = getCurrentChatScopeKey();
  const settings = sanitizeSettingsForJsonBackup(_.get(extension_settings, setting_field, {}));
  const registeredDomains = getRegisteredPhoneBackupDomains();
  const chatDomains = registeredDomains.filter(domain => domain.scope === 'chat' && Boolean(domain.field));

  let totalScopes = 0;
  for (const domain of chatDomains) {
    const envelope = readChatScopedEnvelope(domain.field!, scopeKey);
    const keys = new Set([...Object.keys(envelope.scopes), ...Object.keys(envelope.scopeFiles ?? {})]);
    totalScopes += keys.size;
  }

  const zipBuilder = await createStreamingZipBuilder();
  const encoder = new TextEncoder();
  const manifestDomains: Record<string, unknown> = {};
  const skippedFiles: string[] = [];
  let fileCount = 0;
  let processedScopes = 0;

  for (const domain of chatDomains) {
    const field = domain.field!;
    const slug = backupZipScopeSlug(field);
    const envelope = readChatScopedEnvelope(field, scopeKey);
    const archiveScopeFiles: Record<string, ChatScopedFileEntry> = {};
    const scopeKeys = [...new Set([...Object.keys(envelope.scopeFiles ?? {}), ...Object.keys(envelope.scopes)])];

    for (let index = 0; index < scopeKeys.length; index += 1) {
      const key = scopeKeys[index]!;
      const archivePath = `scopes/${slug}/${String(index + 1).padStart(3, '0')}-${backupZipScopeHash(key)}.json`;
      const fileEntry = envelope.scopeFiles?.[key];
      try {
        if (fileEntry) {
          const { bytes } = await readChatScopeFileRawBytesWithFallback(field, key, fileEntry.path);
          await zipBuilder.addFile(archivePath, bytes);
          archiveScopeFiles[key] = {
            bytes: bytes.byteLength,
            collections: Number(fileEntry.collections) || 0,
            items: Number(fileEntry.items) || 0,
            path: archivePath,
            updatedAt: String(fileEntry.updatedAt || ''),
          };
          fileCount += 1;
        } else {
          const syncData = getEffectiveScopeDataSync(field, envelope, key);
          if (typeof syncData !== 'undefined' && !isScopeValueEffectivelyEmpty(syncData)) {
            const encoded = encodeScopePayload(syncData);
            const bytes = encoder.encode(JSON.stringify(encoded));
            await zipBuilder.addFile(archivePath, bytes);
            const summary = summarizeChatScopePayload(syncData);
            archiveScopeFiles[key] = {
              bytes: bytes.byteLength,
              collections: summary.collections,
              items: summary.items,
              path: archivePath,
              updatedAt: new Date().toISOString(),
            };
            fileCount += 1;
          }
        }
      } catch (error) {
        skippedFiles.push(fileEntry?.path || `${field}/${key}`);
        console.warn(`[tavern-phone] Skipped unreadable scope file during ZIP export (${field}/${key}):`, error);
      }
      processedScopes += 1;
      onProgress?.({ current: processedScopes, phase: 'export', total: totalScopes });
      await yieldToBackupMainThread();
    }

    const hasFiles = Object.keys(archiveScopeFiles).length > 0;
    manifestDomains[domain.key] = {
      __chatScoped: true,
      legacyScopeMigrations: { ...envelope.legacyScopeMigrations },
      ...(hasFiles ? { scopeFiles: archiveScopeFiles, storageVersion: 2 as const } : {}),
      scopes: {},
    } satisfies ChatScopedEnvelope;
  }

  const [chatFloorBackups, homeIconAssets, pluginPresets] = await Promise.all([
    listChatFloorBackups(),
    readHomeIconBackupAssets(settings),
    presetStore.exportBackupBundle(),
  ]);
  const worldbooks = await readAssociatedWorldbooks(chatFloorBackups);
  const manifest = buildPhoneBackup({
    chatFloorBackups,
    homeIconAssets,
    hydratedDomains: manifestDomains,
    pluginPresets,
    worldbooks,
  });

  const manifestBytes = encoder.encode(JSON.stringify(manifest));
  await zipBuilder.addFile('manifest.json', manifestBytes);
  const blob = await zipBuilder.finish();
  return {
    blob,
    fileCount,
    filename: `sillytavern-phone-backup-${timestampLabel(new Date())}.zip`,
    skippedFiles,
  };
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function downloadPhoneBackup(onProgress?: (progress: PhoneBackupTransferProgress) => void) {
  const result = await buildCompletePhoneBackupZip(onProgress);
  triggerBlobDownload(result.blob, result.filename);
  return {
    fileCount: result.fileCount,
    skippedFiles: result.skippedFiles,
    size: result.blob.size,
  };
}

export function buildCurrentChatPhoneBackup(hydratedDomains?: Record<string, unknown>): PhoneBackup {
  flushPendingSettingsPersists();
  flushPendingChatScopedDomains();
  const scopeKey = getCurrentChatScopeKey();
  const registeredDomains = getRegisteredPhoneBackupDomains();
  const chatDomains = selectCurrentChatBackupDomains(registeredDomains);
  const domains = Object.fromEntries(
    chatDomains.map(domain => {
      const sourceRaw =
        hydratedDomains && Object.prototype.hasOwnProperty.call(hydratedDomains, domain.key)
          ? hydratedDomains[domain.key]
          : domain.exportData(scopeKey);
      const envelope = cloneChatScopedEnvelope(sourceRaw);
      let currentScopeData = envelope.scopes[scopeKey];
      if (typeof currentScopeData === 'undefined' && domain.field) {
        currentScopeData = getEffectiveScopeDataSync(
          domain.field,
          readChatScopedEnvelope(domain.field, scopeKey),
          scopeKey,
        );
      }
      return [
        domain.key,
        {
          __chatScoped: true,
          legacyScopeMigrations: {},
          scopes: typeof currentScopeData === 'undefined' ? {} : { [scopeKey]: klona(currentScopeData) },
        },
      ];
    }),
  );

  return parsePrettified(PhoneBackupSchema, {
    backupKind: 'current-chat',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    data: {
      domains,
      domainVersions: Object.fromEntries(chatDomains.map(domain => [domain.key, domain.schemaVersion])),
    },
  });
}

export async function buildCurrentChatPhoneBackupAsync(): Promise<PhoneBackup> {
  const scopeKey = getCurrentChatScopeKey();
  const hydratedDomains = await hydrateChatDomainsForBackupExport([scopeKey]);
  return buildCurrentChatPhoneBackup(hydratedDomains);
}

export async function downloadCurrentChatPhoneBackup() {
  const backup = await buildCurrentChatPhoneBackupAsync();
  downloadBackupObject(backup, `sillytavern-phone-current-chat-${timestampLabel(new Date())}.json`);
}

function downloadBackupObject(backup: PhoneBackup, filename: string) {
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  triggerBlobDownload(blob, filename);
}

export async function parsePhoneBackupFile(file: File) {
  if (await isZipBlob(file)) {
    const archive = await openLazyZipArchive(file);
    let manifestRaw: unknown;
    if (archive.has('manifest.json')) {
      manifestRaw = await archive.readEntryJson('manifest.json');
    } else if (archive.has('snapshot.json')) {
      const snapshotRaw = await archive.readEntryJson<Record<string, unknown>>('snapshot.json');
      if (!isRecord(snapshotRaw) || !isRecord(snapshotRaw.backup)) {
        throw new Error('这不是有效的插件快照压缩包（snapshot.json 缺少 backup 字段）');
      }
      manifestRaw = snapshotRaw.backup;
    } else {
      throw new Error('这不是有效的插件备份压缩包（缺少 manifest.json 或 snapshot.json）');
    }
    const backup = parsePrettified(PhoneBackupSchema, manifestRaw);
    backupZipArchives.set(backup, archive);
    return backup;
  }
  const text = await file.text();
  return parsePrettified(PhoneBackupSchema, JSON.parse(text));
}

export function listPhoneBackupScopeOptions(backup: PhoneBackup): PhoneBackupScopeOption[] {
  const scopes = new Map<string, PhoneBackupScopeOption>();

  getRegisteredPhoneBackupDomains()
    .filter(domain => domain.scope === 'chat')
    .forEach(domain => {
      const envelope = cloneChatScopedEnvelope(getBackupDomainData(backup, domain.key));
      const seenInDomain = new Set<string>();
      Object.entries(envelope.scopes).forEach(([scopeKey, rawScopeData]) => {
        const count = countBackupScopeData(domain.key, rawScopeData);
        if (!count.collections && !count.items) return;
        seenInDomain.add(scopeKey);

        const previous = scopes.get(scopeKey) ?? {
          collections: 0,
          domainLabels: [],
          items: 0,
          label: formatScopeLabel(scopeKey),
          scopeKey,
        };
        previous.collections += count.collections;
        previous.items += count.items;
        previous.domainLabels = [...new Set([...previous.domainLabels, backupDomainLabels[domain.key] ?? domain.key])];
        scopes.set(scopeKey, previous);
      });
      Object.entries(envelope.scopeFiles ?? {}).forEach(([scopeKey, fileEntry]) => {
        if (seenInDomain.has(scopeKey)) return;
        const collections = Number(fileEntry.collections) || 0;
        const items = Number(fileEntry.items) || 0;
        if (!collections && !items && !(Number(fileEntry.bytes) > 0)) return;

        const previous = scopes.get(scopeKey) ?? {
          collections: 0,
          domainLabels: [],
          items: 0,
          label: formatScopeLabel(scopeKey),
          scopeKey,
        };
        previous.collections += collections;
        previous.items += items;
        previous.domainLabels = [...new Set([...previous.domainLabels, backupDomainLabels[domain.key] ?? domain.key])];
        scopes.set(scopeKey, previous);
      });
    });

  return [...scopes.values()].sort(
    (left, right) => right.items - left.items || left.label.localeCompare(right.label, 'zh-CN'),
  );
}

function preparePhoneBackupScopeImport(backup: PhoneBackup, sourceScopeKey: string): PreparedChatPhoneBackupImport {
  const targetScopeKey = getCurrentChatScopeKey();
  const registeredDomains = getRegisteredPhoneBackupDomains().filter(domain => domain.scope === 'chat');
  const entries = registeredDomains.flatMap(domain => {
    const sourceEnvelope = cloneChatScopedEnvelope(getBackupDomainData(backup, domain.key));
    const sourceScopeData = sourceEnvelope.scopes[sourceScopeKey];
    const sourceScopeFile = sourceEnvelope.scopeFiles?.[sourceScopeKey];
    if (typeof sourceScopeData === 'undefined' && !sourceScopeFile) return [];

    const currentEnvelope = cloneChatScopedEnvelope(domain.exportData(targetScopeKey));
    if (typeof sourceScopeData !== 'undefined') {
      currentEnvelope.scopes = {
        ...currentEnvelope.scopes,
        [targetScopeKey]: klona(sourceScopeData),
      };
    } else if (sourceScopeFile) {
      const nextScopes = { ...currentEnvelope.scopes };
      delete nextScopes[targetScopeKey];
      currentEnvelope.scopes = nextScopes;
      currentEnvelope.scopeFiles = {
        ...(currentEnvelope.scopeFiles ?? {}),
        [targetScopeKey]: klona(sourceScopeFile),
      };
      currentEnvelope.storageVersion = 2;
    }
    return [{ data: currentEnvelope, domain }];
  });
  const stagedDomains = stageDomainImports(entries, backup.data.domainVersions);
  if (!stagedDomains.length) {
    throw new Error('这份备份里没有可导入到当前聊天的创作内容');
  }
  const coverage = analyzeBackupDomainCoverage(
    registeredDomains,
    stagedDomains.map(({ domain }) => domain.key),
    Object.keys(backup.data.domains),
  );
  return {
    plan: buildImportPlan('current-chat', stagedDomains, coverage.missingDomains, coverage.unknownDomainKeys),
    stagedDomains,
    sourceScopeKey,
    targetScopeKey,
  };
}

export function planPhoneBackupScopeImport(backup: PhoneBackup, sourceScopeKey: string): PhoneBackupImportPlan {
  return preparePhoneBackupScopeImport(backup, sourceScopeKey).plan;
}

export async function importPhoneBackupScopeToCurrentChat(
  backup: PhoneBackup,
  sourceScopeKey: string,
  onProgress?: (progress: PhoneBackupTransferProgress) => void,
) {
  const { stagedDomains, targetScopeKey } = preparePhoneBackupScopeImport(backup, sourceScopeKey);
  const externalized = await externalizeStagedChatDomains(stagedDomains, {
    onProgress,
    onlyScopeKey: targetScopeKey,
    zipArchive: backupZipArchives.get(backup),
  });

  try {
    await commitBackupImport(() => {
      externalized.domains.forEach(({ data, domain }) => domain.importData(data));
      externalized.applyCache();
    }, getDomainRehydrateHandlers(externalized.domains));
  } catch (error) {
    await Promise.all(externalized.uploadedPaths.map(path => deleteChatScopeFile(path)));
    throw error;
  }
  await Promise.all(externalized.supersededPaths.map(path => deleteChatScopeFile(path)));
  return {
    importedDomains: externalized.domains.length,
    sourceScopeKey,
    targetScopeKey,
  };
}

export async function clearAllPhoneGeneratedContent() {
  const stagedDomains = stageDomainImports(
    selectGeneratedContentDomains(getRegisteredPhoneBackupDomains()).map(domain => ({
      data: createEmptyEnvelope(),
      domain,
    })),
    getBackupDomainVersions(),
  );
  const externalized = await externalizeStagedChatDomains(stagedDomains);
  await commitBackupImport(() => {
    externalized.domains.forEach(({ data, domain }) => {
      domain.importData(data);
    });
    externalized.applyCache();
  }, getDomainRehydrateHandlers(externalized.domains));
  await Promise.all(externalized.supersededPaths.map(path => deleteChatScopeFile(path)));
}

function prepareFullPhoneBackupImport(backup: PhoneBackup): PreparedFullPhoneBackupImport {
  assertFullBackupImportAllowed(backup.backupKind);
  if (!isFullPhoneBackup(backup)) throw new Error('当前聊天备份不能执行完整恢复，请使用“导入到当前聊天”');

  const data = backup.data;
  const registeredDomains = getRegisteredPhoneBackupDomains();
  const entries = registeredDomains.flatMap(domain => {
    const domainData = getBackupDomainData(backup, domain.key);
    return typeof domainData === 'undefined' ? [] : [{ data: domainData, domain }];
  });
  const stagedDomains = stageDomainImports(entries, data.domainVersions);
  const stagedSettings = sanitizeSettingsForJsonBackup(data.settings);
  const localSettings = parsePrettified(Settings, klona(_.get(extension_settings, setting_field, {})));
  preserveExternalProfileApiKeys(
    stagedSettings.textProvider.externalProfiles,
    localSettings.textProvider.externalProfiles,
  );
  const homeIconAssets = backup.data.homeIconAssets;
  const chatFloorBackups = z.array(ChatFloorBackupSchema).parse(backup.data.chatFloorBackups);
  const worldbooks = backup.data.worldbooks.map(worldbook => ({ entries: worldbook.entries, name: worldbook.name }));
  const settingsIds = [...new Set(stagedSettings.homeIconAssets.map(asset => asset.id))].sort();
  const backupIds = [...new Set(homeIconAssets.map(asset => asset.id))].sort();
  if (
    settingsIds.length !== stagedSettings.homeIconAssets.length ||
    backupIds.length !== homeIconAssets.length ||
    settingsIds.join('\n') !== backupIds.join('\n')
  ) throw new Error('图标资源清单与设置引用不一致');
  const knownAssetIds = new Set(settingsIds);
  const referencedAssetIds = [
    ...Object.values(stagedSettings.visualTheme.appIconAssetIds),
    ...Object.values(stagedSettings.themeProfiles.light.visualTheme.appIconAssetIds),
    ...Object.values(stagedSettings.themeProfiles.dark.visualTheme.appIconAssetIds),
    ...stagedSettings.layout.folders.map(folder => folder.iconAssetId),
  ].filter(Boolean);
  if (referencedAssetIds.some(assetId => !knownAssetIds.has(assetId))) throw new Error('图标资源引用指向不存在的资源');
  homeIconAssets.forEach(asset => decodeHomeIconBackupData(asset.data));
  const coverage = analyzeBackupDomainCoverage(
    registeredDomains,
    stagedDomains.map(({ domain }) => domain.key),
    Object.keys(backup.data.domains),
  );
  const embeddedPluginPresets = getEmbeddedPluginPresets(backup);
  const plan = buildImportPlan('full', stagedDomains, coverage.missingDomains, coverage.unknownDomainKeys);
  if (embeddedPluginPresets) plan.domainsToReplace.unshift('插件预设');
  if (homeIconAssets.length) plan.domainsToReplace.unshift('首页图标资源');
  if (chatFloorBackups.length) plan.domainsToReplace.unshift('聊天楼层备份');
  if (worldbooks.length) plan.domainsToReplace.unshift('关联世界书');
  return {
    chatFloorBackups,
    data,
    embeddedPluginPresets,
    homeIconAssets,
    plan,
    stagedDomains,
    stagedSettings,
    worldbooks,
  };
}

export function planPhoneFullBackupImport(backup: PhoneBackup): PhoneBackupImportPlan {
  return prepareFullPhoneBackupImport(backup).plan;
}

async function captureWorldbookSnapshot(worldbooks: PhoneBackupWorldbook[]) {
  if (!worldbooks.length) return { existing: [] as PhoneBackupWorldbook[], missingNames: [] as string[] };
  const getWorldbookNames = getOptionalGlobalFunction<() => string[]>('getWorldbookNames');
  const getWorldbook = getOptionalGlobalFunction<(name: string) => Promise<unknown[]>>('getWorldbook');
  if (!getWorldbookNames || !getWorldbook) throw new Error('当前环境无法恢复备份中的关联世界书');
  const existingNames = new Set(getWorldbookNames());
  const existing = await Promise.all(
    worldbooks
      .filter(worldbook => existingNames.has(worldbook.name))
      .map(async worldbook => ({ entries: await getWorldbook(worldbook.name), name: worldbook.name })),
  );
  return {
    existing,
    missingNames: worldbooks.filter(worldbook => !existingNames.has(worldbook.name)).map(worldbook => worldbook.name),
  };
}

async function replaceWorldbooks(worldbooks: PhoneBackupWorldbook[]) {
  if (!worldbooks.length) return;
  const replaceWorldbook = getOptionalGlobalFunction<
    (name: string, entries: unknown[], options?: { render?: 'none' }) => Promise<boolean>
  >('createOrReplaceWorldbook');
  if (!replaceWorldbook) throw new Error('当前环境无法写入备份中的关联世界书');
  for (const worldbook of worldbooks) await replaceWorldbook(worldbook.name, worldbook.entries, { render: 'none' });
}

async function restoreWorldbookSnapshot(snapshot: Awaited<ReturnType<typeof captureWorldbookSnapshot>>) {
  await replaceWorldbooks(snapshot.existing);
  if (!snapshot.missingNames.length) return;
  const deleteWorldbook = getOptionalGlobalFunction<(name: string) => Promise<boolean>>('deleteWorldbook');
  if (!deleteWorldbook) throw new Error('当前环境无法回滚新增的关联世界书');
  for (const name of snapshot.missingNames) await deleteWorldbook(name);
}

export async function applyPhoneBackup(
  backup: PhoneBackup,
  onProgress?: (progress: PhoneBackupTransferProgress) => void,
) {
  const prepared = prepareFullPhoneBackupImport(backup);
  const { chatFloorBackups, data, embeddedPluginPresets, homeIconAssets, stagedDomains, stagedSettings, worldbooks } =
    prepared;
  const externalized = await externalizeStagedChatDomains(stagedDomains, {
    onProgress,
    zipArchive: backupZipArchives.get(backup),
  });

  const commitSettings = () =>
    commitBackupImport(() => {
      _.set(extension_settings, setting_field, stagedSettings);
      _.set(extension_settings, promptField, klona(data.prompts));
      _.set(extension_settings, baguField, klona(data.bagu));
      _.set(extension_settings, readerSettingsField, klona(data.reader));
      _.set(extension_settings, recoveryField, klona(data.recoveries));
      externalized.domains.forEach(({ data: domainData, domain }) => {
        domain.importData(domainData);
      });
      externalized.applyCache();
    }, getRegisteredPhoneBackupRehydrateHandlers());

  try {
    if (!embeddedPluginPresets && !homeIconAssets.length && !chatFloorBackups.length && !worldbooks.length) {
      await commitSettings();
      await Promise.all(externalized.supersededPaths.map(path => deleteChatScopeFile(path)));
      return;
    }

    const presetStore = usePluginPresetStore();
    const currentPluginPresets = embeddedPluginPresets ? await presetStore.exportBackupBundle() : null;
    const currentChatFloorBackups = chatFloorBackups.length ? await listChatFloorBackups() : [];
    const currentWorldbooks = await captureWorldbookSnapshot(worldbooks);
    const uploadedPaths: string[] = [];
    const restoreResources = async () => {
      await Promise.all(uploadedPaths.map(deleteImportedHomeIcon));
      if (embeddedPluginPresets && currentPluginPresets) await presetStore.replaceBackupBundle(currentPluginPresets);
      if (chatFloorBackups.length) await replaceChatFloorBackups(currentChatFloorBackups);
      await restoreWorldbookSnapshot(currentWorldbooks);
    };
    await executeBackupResourceTransaction({
      captureSnapshot: () => true,
      commitSettings,
      replaceResource: async () => {
        try {
          for (const asset of homeIconAssets) {
            const path = await uploadHomeIconBackupAsset(asset);
            uploadedPaths.push(path);
            const stagedAsset = stagedSettings.homeIconAssets.find(item => item.id === asset.id);
            if (stagedAsset) stagedAsset.path = path;
          }
          if (embeddedPluginPresets) await presetStore.replaceBackupBundle(embeddedPluginPresets);
          if (chatFloorBackups.length) await replaceChatFloorBackups(chatFloorBackups);
          await replaceWorldbooks(worldbooks);
        } catch (error) {
          await restoreResources();
          throw error;
        }
      },
      restoreResource: restoreResources,
    });
    await Promise.all(externalized.supersededPaths.map(path => deleteChatScopeFile(path)));
  } catch (error) {
    await Promise.all(externalized.uploadedPaths.map(path => deleteChatScopeFile(path)));
    throw error;
  }
}
