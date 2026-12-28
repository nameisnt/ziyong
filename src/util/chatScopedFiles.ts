import { createStreamingZipBuilder, openLazyZipArchive } from '@/util/backupZip';
import { decodeScopePayload, encodeScopePayload } from '@/util/scopeStorageCodec';
// eslint-disable-next-line import-x/no-nodejs-modules
import { getRequestHeaders } from '@sillytavern/script';
import { klona } from 'klona';

export interface ChatScopedFileEntry {
  bytes: number;
  collections: number;
  items: number;
  path: string;
  updatedAt: string;
}

interface CachedScopeRecord {
  data: unknown;
  field: string;
  lastUsedAt: number;
  scopeKey: string;
  sourcePath?: string;
}

const MAX_CACHED_SCOPES = 32;
const scopeCache = new Map<string, CachedScopeRecord>();
const inFlightLoads = new Map<string, Promise<ResolvedChatScopeFile>>();
const writeSeqMap = new Map<string, number>();
const pendingUploads = new Map<string, Promise<void>>();
const scopeUploadChains = new Map<string, Promise<unknown>>();
let cacheClock = 0;

export interface ResolvedChatScopeFile {
  data: unknown;
  recoveredFromCanonical: boolean;
  resolvedPath: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cacheId(field: string, scopeKey: string) {
  return `${field}\0${scopeKey}`;
}

export function normalizeScopeFilePath(path: string) {
  return String(path || '').replace(/^\/+/, '');
}

function fnv1aHex(input: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function domainSlugFromField(field: string) {
  const stripped = field.replace(/^sillytavern_phone_/u, '');
  const slug = stripped.replace(/[^a-zA-Z0-9_-]+/gu, '-').replace(/^-+|-+$/gu, '').toLowerCase();
  return slug || 'scope';
}

export function buildChatScopeFileName(field: string, scopeKey: string) {
  const slug = domainSlugFromField(field);
  const hash = fnv1aHex(scopeKey);
  // 使用按「数据域 + 聊天哈希」固定的文件名并依赖酒馆 /api/files/upload 的原子写盘覆盖，
  // 避免每次保存换随机后缀再删旧文件，在卡死/强退且 settings.json 尚未落盘时造成 404 断链。
  return `phone-scope-${slug}-${hash}-v2.json`;
}

export function getCanonicalChatScopeFilePath(field: string, scopeKey: string) {
  return normalizeScopeFilePath(`user/files/${buildChatScopeFileName(field, scopeKey)}`);
}

export function isMutableCanonicalScopeFilePath(path: string) {
  const normalized = normalizeScopeFilePath(path);
  return /(?:^|\/)phone-scope-.+-[0-9a-f]{8}-v2\.json$/iu.test(normalized);
}

export function isRepositoryBlobPath(path: string) {
  const normalized = normalizeScopeFilePath(path);
  return /(?:^|\/)phone-repo-blob-.+\.(?:json|zip)$/iu.test(normalized);
}

function isZipMagic(bytes: Uint8Array) {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

async function extractScopeBytesIfZip(bytes: Uint8Array): Promise<Uint8Array> {
  if (!isZipMagic(bytes)) return bytes;
  const archive = await openLazyZipArchive(new Blob([bytes.slice()]));
  const target = archive.has('scope.json') ? 'scope.json' : archive.listNames()[0];
  if (!target) throw new Error('快照压缩数据块为空');
  return archive.readEntryBytes(target);
}

async function digestBytesHex(bytes: Uint8Array): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const copy = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? (bytes.buffer as ArrayBuffer)
      : bytes.slice().buffer;
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', copy);
    return [...new Uint8Array(hashBuffer)]
      .slice(0, 8)
      .map(byte => byte.toString(16).padStart(2, '0'))
      .join('');
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let index = 0; index < bytes.length; index += 1) {
    h1 ^= bytes[index]!;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[index]! ^ (index & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export interface FrozenScopeFileResult {
  blobPath?: string;
  entry: ChatScopedFileEntry;
  mutableCacheKey?: string;
  uploaded: boolean;
}

export async function uploadCompressedRepositoryBlob(
  field: string,
  scopeKey: string,
  rawBytes: Uint8Array,
  knownBlobPaths?: ReadonlySet<string>,
): Promise<{ blobPath: string; compressedBytes: number; uploaded: boolean }> {
  if (!canUseChatScopedFileApi()) {
    throw new Error('当前环境不支持聊天作用域文件上传');
  }
  if (!rawBytes.byteLength) {
    throw new Error(`快照数据块内容为空（${field}），已中止上传`);
  }
  const digest = await digestBytesHex(rawBytes);
  const slug = domainSlugFromField(field);
  const scopeHash = fnv1aHex(scopeKey);
  const blobName = `phone-repo-blob-${slug}-${scopeHash}-${digest}.zip`;
  const expectedBlobPath = normalizeScopeFilePath(`user/files/${blobName}`);

  if (knownBlobPaths?.has(expectedBlobPath)) {
    return { blobPath: expectedBlobPath, compressedBytes: 0, uploaded: false };
  }

  const builder = await createStreamingZipBuilder();
  await builder.addFile('scope.json', rawBytes);
  const zipBlob = await builder.finish();
  let zipBytes: Uint8Array | null = new Uint8Array(await zipBlob.arrayBuffer());
  const compressedBytes = zipBytes.byteLength;
  const encodedBase64 = await bytesToBase64Async(zipBytes);
  zipBytes = null;
  await yieldToMainThread();
  const uploadResponse = await fetch('/api/files/upload', {
    method: 'POST',
    headers: getRequestHeaders(),
    body: `{"name":${JSON.stringify(blobName)},"data":"${encodedBase64}"}`,
  });
  if (!uploadResponse.ok) {
    throw new Error(`快照数据块写入失败（${field}）：HTTP ${uploadResponse.status}`);
  }
  const result = (await uploadResponse.json().catch(() => ({}))) as { path?: string };
  return {
    blobPath: normalizeScopeFilePath(result.path || expectedBlobPath),
    compressedBytes,
    uploaded: true,
  };
}

export async function freezeChatScopeFileForSnapshot(
  field: string,
  scopeKey: string,
  entry: ChatScopedFileEntry,
  options?: {
    knownBlobPaths?: ReadonlySet<string>;
    reusableMutableMap?: Readonly<Record<string, string>>;
  },
): Promise<FrozenScopeFileResult> {
  const normalizedPath = normalizeScopeFilePath(entry.path);
  if (!normalizedPath) throw new Error('聊天数据文件路径为空');

  // 旧版随机后缀文件与已冻结的仓库 blob 本身就是不可变文件，直接索引引用即可，零读取、零拷贝、零内存。
  if (!isMutableCanonicalScopeFilePath(normalizedPath)) {
    return {
      blobPath: isRepositoryBlobPath(normalizedPath) ? normalizedPath : undefined,
      entry: { ...entry, path: normalizedPath },
      uploaded: false,
    };
  }

  const mutableCacheKey = `${normalizedPath}\0${entry.bytes}\0${entry.updatedAt}`;
  const cachedBlob = options?.reusableMutableMap?.[mutableCacheKey];
  if (cachedBlob && options?.knownBlobPaths?.has(cachedBlob)) {
    return {
      blobPath: cachedBlob,
      entry: { ...entry, path: cachedBlob },
      mutableCacheKey,
      uploaded: false,
    };
  }

  // 可变 -v2.json 文件按原始压缩字节流逐个打包为去重 .zip 块，不做 JSON.parse / decode / stringify，省 70%+ 空间。
  const response = await fetch(`/${normalizedPath}`, { cache: 'no-store' });
  if (!response.ok) {
    throw new ScopeFileHttpError(`聊天数据文件读取失败（${normalizedPath}）：HTTP ${response.status}`, response.status);
  }
  let rawBytes: Uint8Array | null = new Uint8Array(await response.arrayBuffer());
  const byteLength = rawBytes.byteLength;
  if (!byteLength) {
    throw new Error(`聊天数据文件为空（${normalizedPath}，0 字节）`);
  }
  const { blobPath, uploaded } = await uploadCompressedRepositoryBlob(field, scopeKey, rawBytes, options?.knownBlobPaths);
  rawBytes = null;
  return {
    blobPath,
    entry: { ...entry, bytes: byteLength, path: blobPath },
    mutableCacheKey,
    uploaded,
  };
}

const BASE64_YIELD_BYTES = 256 * 1024;
const BASE64_CHUNK_BYTES = 3 * 16384;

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

export function isChatScopedFileEntry(value: unknown): value is ChatScopedFileEntry {
  return (
    isRecord(value) &&
    typeof value.path === 'string' &&
    value.path.trim().length > 0 &&
    typeof value.bytes === 'number' &&
    Number.isFinite(value.bytes)
  );
}

export function summarizeChatScopePayload(raw: unknown): { collections: number; items: number } {
  if (!isRecord(raw)) return { collections: 0, items: 0 };

  if (Array.isArray(raw.books)) {
    const items = raw.books.reduce((sum, book) => {
      if (!isRecord(book)) return sum;
      if (Array.isArray(book.chapters)) {
        return sum + book.chapters.length + (Array.isArray(book.summaries) ? book.summaries.length : 0);
      }
      if (Array.isArray(book.entries)) return sum + book.entries.length;
      return sum;
    }, 0);
    return { collections: raw.books.length, items };
  }

  if (Array.isArray(raw.boards)) {
    const items = raw.boards.reduce(
      (sum, board) => sum + (isRecord(board) && Array.isArray(board.threads) ? board.threads.length : 0),
      0,
    );
    return { collections: raw.boards.length, items };
  }

  if (Array.isArray(raw.entries)) {
    return { collections: 0, items: raw.entries.length };
  }

  if (Array.isArray(raw.drafts)) {
    return { collections: 0, items: raw.drafts.length };
  }

  if (Array.isArray(raw.tasks)) {
    return { collections: 0, items: raw.tasks.length };
  }

  if (Array.isArray(raw.nodes) || Array.isArray(raw.edges)) {
    const nodes = Array.isArray(raw.nodes) ? raw.nodes.length : 0;
    const edges = Array.isArray(raw.edges) ? raw.edges.length : 0;
    return { collections: nodes || edges ? 1 : 0, items: nodes + edges };
  }

  if (Array.isArray(raw.workflows)) {
    return { collections: raw.workflows.length, items: raw.workflows.length };
  }

  if (isRecord(raw.apps)) {
    let collections = 0;
    let items = 0;
    Object.values(raw.apps).forEach(appScope => {
      if (!isRecord(appScope)) return;
      const appEntries = Array.isArray(appScope.entries) ? appScope.entries.length : 0;
      const appDrafts = Array.isArray(appScope.failedDrafts) ? appScope.failedDrafts.length : 0;
      if (appEntries || appDrafts) {
        collections += 1;
        items += appEntries + appDrafts;
      }
    });
    return { collections, items };
  }

  const keys = Object.keys(raw).filter(key => key !== 'failedDrafts');
  const failedDrafts = Array.isArray(raw.failedDrafts) ? raw.failedDrafts.length : 0;
  if (failedDrafts) return { collections: 0, items: failedDrafts };
  let totalItems = 0;
  keys.forEach(key => {
    const val = raw[key];
    if (Array.isArray(val)) totalItems += val.length;
    else if (isRecord(val) && Object.keys(val).length > 0) totalItems += 1;
  });
  return { collections: 0, items: totalItems };
}

export function canUseChatScopedFileApi() {
  return typeof fetch === 'function' && typeof getRequestHeaders === 'function';
}

function evictLruIfNeeded(pinnedScopeKey?: string) {
  if (scopeCache.size <= MAX_CACHED_SCOPES) return;
  const candidates = [...scopeCache.entries()]
    .filter(([, record]) => !pinnedScopeKey || record.scopeKey !== pinnedScopeKey)
    .sort((left, right) => left[1].lastUsedAt - right[1].lastUsedAt);
  while (scopeCache.size > MAX_CACHED_SCOPES && candidates.length) {
    const oldest = candidates.shift();
    if (oldest) scopeCache.delete(oldest[0]);
  }
}

export function hasCachedChatScopeData(field: string, scopeKey: string) {
  return scopeCache.has(cacheId(field, scopeKey));
}

export function getCachedChatScopeData(field: string, scopeKey: string, expectedPath?: string) {
  const record = scopeCache.get(cacheId(field, scopeKey));
  if (!record) return undefined;
  if (expectedPath && record.sourcePath && normalizeScopeFilePath(record.sourcePath) !== normalizeScopeFilePath(expectedPath)) {
    return undefined;
  }
  cacheClock += 1;
  record.lastUsedAt = cacheClock;
  return record.data;
}

export function setCachedChatScopeData(
  field: string,
  scopeKey: string,
  data: unknown,
  pinnedScopeKey?: string,
  sourcePath?: string,
  options?: { clone?: boolean },
) {
  cacheClock += 1;
  scopeCache.set(cacheId(field, scopeKey), {
    data: options?.clone === false ? data : klona(data),
    field,
    lastUsedAt: cacheClock,
    scopeKey,
    sourcePath: sourcePath ? normalizeScopeFilePath(sourcePath) : undefined,
  });
  evictLruIfNeeded(pinnedScopeKey);
}

export function updateCachedChatScopePath(field: string, scopeKey: string, sourcePath: string) {
  const record = scopeCache.get(cacheId(field, scopeKey));
  if (record) record.sourcePath = normalizeScopeFilePath(sourcePath);
}

export function isScopeValueEffectivelyEmpty(raw: unknown): boolean {
  if (raw === null || typeof raw === 'undefined') return true;
  if (typeof raw === 'string') return raw.length === 0;
  if (typeof raw === 'number') return raw === 0;
  if (typeof raw === 'boolean') return raw === false;
  if (Array.isArray(raw)) return raw.length === 0;
  if (!isRecord(raw)) return false;
  return Object.values(raw).every(value => isScopeValueEffectivelyEmpty(value));
}

export function deleteCachedChatScopeData(field: string, scopeKey: string) {
  scopeCache.delete(cacheId(field, scopeKey));
}

export function deleteCachedChatScopeField(field: string) {
  for (const [key, record] of scopeCache.entries()) {
    if (record.field === field) scopeCache.delete(key);
  }
}

export function deleteCachedChatScopeKeys(scopeKeys: Iterable<string>) {
  const targetSet = new Set(scopeKeys);
  if (!targetSet.size) return;
  for (const [key, record] of scopeCache.entries()) {
    if (targetSet.has(record.scopeKey)) scopeCache.delete(key);
  }
}

export function renameCachedChatScopeKeys(sourceScopeKeys: readonly string[], targetScopeKey: string) {
  const sourceSet = new Set(sourceScopeKeys.filter(key => key !== targetScopeKey));
  if (!sourceSet.size) return;
  const entries = [...scopeCache.entries()];
  for (const [key, record] of entries) {
    if (!sourceSet.has(record.scopeKey)) continue;
    scopeCache.delete(key);
    setCachedChatScopeData(record.field, targetScopeKey, record.data, targetScopeKey);
  }
}

export function clearAllCachedChatScopeData() {
  scopeCache.clear();
  inFlightLoads.clear();
}

export function nextChatScopeWriteSeq(field: string, scopeKey: string) {
  const id = cacheId(field, scopeKey);
  const next = (writeSeqMap.get(id) ?? 0) + 1;
  writeSeqMap.set(id, next);
  return next;
}

export function getChatScopeWriteSeq(field: string, scopeKey: string) {
  return writeSeqMap.get(cacheId(field, scopeKey)) ?? 0;
}

export function trackPendingChatScopeUpload(field: string, scopeKey: string, task: Promise<void>) {
  const id = cacheId(field, scopeKey);
  const wrapped = task.finally(() => {
    if (pendingUploads.get(id) === wrapped) {
      pendingUploads.delete(id);
    }
  });
  pendingUploads.set(id, wrapped);
  return wrapped;
}

export async function flushAllChatScopeFileUploads() {
  const tasks = [...pendingUploads.values()];
  if (!tasks.length) return;
  await Promise.allSettled(tasks);
}

export async function uploadChatScopeFile(
  field: string,
  scopeKey: string,
  scopeData: unknown,
  options?: { isStale?: () => boolean },
): Promise<ChatScopedFileEntry> {
  if (!canUseChatScopedFileApi()) {
    throw new Error('当前环境不支持聊天作用域文件上传');
  }
  const id = cacheId(field, scopeKey);
  const previous = scopeUploadChains.get(id) ?? Promise.resolve();
  const run = async (): Promise<ChatScopedFileEntry> => {
    if (options?.isStale?.()) {
      const summary = summarizeChatScopePayload(scopeData);
      return {
        bytes: 0,
        collections: summary.collections,
        items: summary.items,
        path: getCanonicalChatScopeFilePath(field, scopeKey),
        updatedAt: new Date().toISOString(),
      };
    }
    const encoded = encodeScopePayload(scopeData);
    const serialized = JSON.stringify(encoded);
    if (!serialized || !serialized.length) {
      throw new Error(`聊天数据文件写入内容为空（${field}），已中止上传`);
    }
    const bytes = new TextEncoder().encode(serialized);
    const byteLength = bytes.byteLength;
    const fileName = buildChatScopeFileName(field, scopeKey);
    const encodedBase64 = await bytesToBase64Async(bytes);
    if (options?.isStale?.()) {
      const summary = summarizeChatScopePayload(scopeData);
      return {
        bytes: byteLength,
        collections: summary.collections,
        items: summary.items,
        path: getCanonicalChatScopeFilePath(field, scopeKey),
        updatedAt: new Date().toISOString(),
      };
    }
    const response = await fetch('/api/files/upload', {
      method: 'POST',
      headers: getRequestHeaders(),
      body: `{"name":${JSON.stringify(fileName)},"data":"${encodedBase64}"}`,
    });
    if (!response.ok) {
      throw new Error(`聊天数据文件写入失败（${field}）：HTTP ${response.status}`);
    }
    const result = (await response.json().catch(() => ({}))) as { path?: string };
    const summary = summarizeChatScopePayload(scopeData);
    return {
      bytes: byteLength,
      collections: summary.collections,
      items: summary.items,
      path: normalizeScopeFilePath(result.path || `user/files/${fileName}`),
      updatedAt: new Date().toISOString(),
    };
  };
  const next = previous.catch(() => undefined).then(run);
  const tracked = next.finally(() => {
    if (scopeUploadChains.get(id) === tracked) {
      scopeUploadChains.delete(id);
    }
  });
  scopeUploadChains.set(id, tracked);
  return next;
}

export async function uploadRawChatScopeFileBytes(
  field: string,
  scopeKey: string,
  rawBytes: Uint8Array,
  meta: { collections: number; items: number; updatedAt?: string },
): Promise<ChatScopedFileEntry> {
  if (!canUseChatScopedFileApi()) {
    throw new Error('当前环境不支持聊天作用域文件上传');
  }
  if (!rawBytes.byteLength) {
    throw new Error(`聊天数据文件写入内容为空（${field}），已中止上传`);
  }
  const id = cacheId(field, scopeKey);
  const previous = scopeUploadChains.get(id) ?? Promise.resolve();
  const run = async (): Promise<ChatScopedFileEntry> => {
    const fileName = buildChatScopeFileName(field, scopeKey);
    const encodedBase64 = await bytesToBase64Async(rawBytes);
    const response = await fetch('/api/files/upload', {
      method: 'POST',
      headers: getRequestHeaders(),
      body: `{"name":${JSON.stringify(fileName)},"data":"${encodedBase64}"}`,
    });
    if (!response.ok) {
      throw new Error(`聊天数据文件写入失败（${field}）：HTTP ${response.status}`);
    }
    const result = (await response.json().catch(() => ({}))) as { path?: string };
    return {
      bytes: rawBytes.byteLength,
      collections: meta.collections,
      items: meta.items,
      path: normalizeScopeFilePath(result.path || `user/files/${fileName}`),
      updatedAt: meta.updatedAt || new Date().toISOString(),
    };
  };
  const next = previous.catch(() => undefined).then(run);
  const tracked = next.finally(() => {
    if (scopeUploadChains.get(id) === tracked) {
      scopeUploadChains.delete(id);
    }
  });
  scopeUploadChains.set(id, tracked);
  return next;
}

class ScopeFileHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function readChatScopeFile(path: string): Promise<unknown> {
  const normalized = normalizeScopeFilePath(path);
  if (!normalized) throw new Error('聊天数据文件路径为空');
  const response = await fetch(`/${normalized}`, { cache: 'no-store' });
  if (!response.ok) {
    throw new ScopeFileHttpError(`聊天数据文件读取失败（${normalized}）：HTTP ${response.status}`, response.status);
  }
  const rawBytes = new Uint8Array(await response.arrayBuffer());
  if (!rawBytes.byteLength) {
    throw new Error(`聊天数据文件为空（${normalized}，0 字节）`);
  }
  const unpackedBytes = await extractScopeBytesIfZip(rawBytes);
  const text = new TextDecoder('utf-8').decode(unpackedBytes).replace(/^\uFEFF/u, '');
  if (!text.trim()) {
    throw new Error(`聊天数据文件为空（${normalized}，0 字节）`);
  }
  const raw = JSON.parse(text) as unknown;
  return decodeScopePayload(raw);
}

export async function readChatScopeFileWithFallback(
  field: string,
  scopeKey: string,
  path: string,
): Promise<ResolvedChatScopeFile> {
  const normalized = normalizeScopeFilePath(path);
  try {
    const data = await readChatScopeFile(normalized);
    return { data, recoveredFromCanonical: false, resolvedPath: normalized };
  } catch (error) {
    const canonicalPath = getCanonicalChatScopeFilePath(field, scopeKey);
    const is404 = error instanceof ScopeFileHttpError && error.status === 404;
    if (is404 && canonicalPath && canonicalPath !== normalized) {
      try {
        const recovered = await readChatScopeFile(canonicalPath);
        return { data: recovered, recoveredFromCanonical: true, resolvedPath: canonicalPath };
      } catch {
        // 固定文件名也不存在时，保留最初指向路径的 404 报错便于排查。
      }
    }
    throw error;
  }
}

async function fetchRawScopeBytes(path: string): Promise<Uint8Array> {
  const normalized = normalizeScopeFilePath(path);
  if (!normalized) throw new Error('聊天数据文件路径为空');
  const response = await fetch(`/${normalized}`, { cache: 'no-store' });
  if (!response.ok) {
    throw new ScopeFileHttpError(`聊天数据文件读取失败（${normalized}）：HTTP ${response.status}`, response.status);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength) {
    throw new Error(`聊天数据文件为空（${normalized}，0 字节）`);
  }
  return extractScopeBytesIfZip(bytes);
}

export async function readChatScopeFileRawBytesWithFallback(
  field: string,
  scopeKey: string,
  path: string,
): Promise<{ bytes: Uint8Array; resolvedPath: string }> {
  const normalized = normalizeScopeFilePath(path);
  try {
    return { bytes: await fetchRawScopeBytes(normalized), resolvedPath: normalized };
  } catch (error) {
    const canonicalPath = getCanonicalChatScopeFilePath(field, scopeKey);
    const is404 = error instanceof ScopeFileHttpError && error.status === 404;
    if (is404 && canonicalPath && canonicalPath !== normalized) {
      try {
        return { bytes: await fetchRawScopeBytes(canonicalPath), resolvedPath: canonicalPath };
      } catch {
        // 固定文件名也不存在时，保留最初指向路径的 404 报错便于排查。
      }
    }
    throw error;
  }
}

export async function deleteChatScopeFile(path: string): Promise<void> {
  const normalized = normalizeScopeFilePath(path);
  if (!normalized || !canUseChatScopedFileApi()) return;
  try {
    const response = await fetch('/api/files/delete', {
      method: 'POST',
      headers: getRequestHeaders(),
      body: JSON.stringify({ path: normalized }),
    });
    if (!response.ok && response.status !== 404) {
      console.warn(`[tavern-phone] Failed to delete stale scope file ${normalized}: HTTP ${response.status}`);
    }
  } catch (error) {
    // 清理旧版本文件属于尽力而为的垃圾回收，不影响已提交的新版本数据。
    console.warn(`[tavern-phone] Failed to delete stale scope file ${normalized}:`, error);
  }
}

export async function loadChatScopeFileResolved(
  field: string,
  scopeKey: string,
  entry: ChatScopedFileEntry,
  pinnedScopeKey?: string,
): Promise<ResolvedChatScopeFile> {
  const normalizedPath = normalizeScopeFilePath(entry.path);
  const cached = getCachedChatScopeData(field, scopeKey, entry.path);
  if (typeof cached !== 'undefined') {
    return { data: cached, recoveredFromCanonical: false, resolvedPath: normalizedPath };
  }
  const key = `${field}\0${scopeKey}\0${normalizedPath}`;
  const existing = inFlightLoads.get(key);
  if (existing) return existing;
  const loader = readChatScopeFileWithFallback(field, scopeKey, entry.path)
    .then(result => {
      setCachedChatScopeData(field, scopeKey, result.data, pinnedScopeKey, result.resolvedPath, { clone: false });
      return result;
    })
    .finally(() => {
      if (inFlightLoads.get(key) === loader) inFlightLoads.delete(key);
    });
  inFlightLoads.set(key, loader);
  return loader;
}

export async function loadChatScopeFileCached(
  field: string,
  scopeKey: string,
  entry: ChatScopedFileEntry,
  pinnedScopeKey?: string,
): Promise<unknown> {
  const result = await loadChatScopeFileResolved(field, scopeKey, entry, pinnedScopeKey);
  return result.data;
}
