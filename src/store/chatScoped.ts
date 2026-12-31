import { parsePrettified } from '@/util/zod';
import { getOptionalGlobalFunction, getOptionalGlobalValue, onTavernEvent } from '@/util/runtime';
import {
  canUseChatScopedFileApi,
  deleteCachedChatScopeData,
  deleteChatScopeFile,
  flushAllChatScopeFileUploads,
  getCachedChatScopeData,
  getCanonicalChatScopeFilePath,
  getChatScopeWriteSeq,
  isChatScopedFileEntry,
  isScopeValueEffectivelyEmpty,
  loadChatScopeFileCached,
  loadChatScopeFileResolved,
  nextChatScopeWriteSeq,
  normalizeScopeFilePath,
  readChatScopeFileWithFallback,
  renameCachedChatScopeKeys,
  setCachedChatScopeData,
  trackPendingChatScopeUpload,
  updateCachedChatScopePath,
  uploadChatScopeFile,
  type ChatScopedFileEntry,
} from '@/util/chatScopedFiles';
import { decodeScopePayload, encodeScopePayload } from '@/util/scopeStorageCodec';
// eslint-disable-next-line import-x/no-nodejs-modules
import { saveSettingsDebounced } from '@sillytavern/script';
import { extension_settings } from '@sillytavern/scripts/extensions';
import type { ZodType } from 'zod';

export { renameCachedChatScopeKeys };
export type { ChatScopedFileEntry };

export interface ChatScopedEnvelope {
  __chatScoped: true;
  legacyScopeMigrations: Record<string, string>;
  scopeFiles?: Record<string, ChatScopedFileEntry>;
  scopes: Record<string, unknown>;
  storageVersion?: 2;
}

const liveScopedDomains = new Set<{
  field: string;
  flush: () => void;
  flushPending: () => void;
  reload: () => void;
}>();
const MAX_INLINE_FALLBACK_BYTES = 256 * 1024;
const HYDRATION_RETRY_DELAY_MS = 1200;
const reportedHydrationErrorKeys = new Set<string>();
const reportedCanonicalRecoveryKeys = new Set<string>();

// 任何一次作用域数据写入都会推进这个版本号，供「用过的作用域」等扫描结果做缓存失效。
let chatScopedRevision = 0;
export function getChatScopedRevision() {
  return chatScopedRevision;
}
export function bumpChatScopedRevision() {
  chatScopedRevision += 1;
  return chatScopedRevision;
}

export function flushChatScopedDomains() {
  liveScopedDomains.forEach(domain => domain.flush());
}
export function flushPendingChatScopedDomains() {
  liveScopedDomains.forEach(domain => domain.flushPending());
}
export function reloadChatScopedDomains() {
  // 即使当前尚未打开任何作用域 App（liveScopedDomains 为空），也必须推进版本号让档案缓存失效。
  bumpChatScopedRevision();
  liveScopedDomains.forEach(domain => domain.reload());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const WRITE_PROXY_RAW = Symbol('chatScopedWriteProxyRaw');
const ARRAY_MUTATOR_METHODS = new Set([
  'copyWithin',
  'fill',
  'pop',
  'push',
  'reverse',
  'shift',
  'sort',
  'splice',
  'unshift',
]);
const ARRAY_WRAP_RETURN_METHODS = new Set([
  'concat',
  'filter',
  'flat',
  'flatMap',
  'slice',
  'toReversed',
  'toSorted',
  'toSpliced',
]);
const ARRAY_CALLBACK_METHODS = new Set([
  'every',
  'filter',
  'find',
  'findLast',
  'flatMap',
  'forEach',
  'map',
  'reduce',
  'reduceRight',
  'some',
]);

function unwrapWriteProxy<T>(value: T): T {
  if (!value || typeof value !== 'object') return value;
  const record = value as Record<PropertyKey, unknown>;
  return (WRITE_PROXY_RAW in record ? record[WRITE_PROXY_RAW] : value) as T;
}

function isTrackableCollection(value: unknown): value is object {
  if (!value || typeof value !== 'object') return false;
  const raw = toRaw(value);
  if (!raw || typeof raw !== 'object') return false;
  if ((raw as Record<string, unknown>).__v_skip === true) return false;
  if (Array.isArray(raw)) return true;
  const proto = Object.getPrototypeOf(raw);
  return proto === Object.prototype || proto === null;
}

// 用按需 Proxy 拦截任意深度的写操作，彻底替代 watch(..., { deep: true }) 的全树递归遍历。
function createWriteTracker(onMutate: () => void) {
  const proxyCache = new WeakMap<object, object>();

  const wrap = <T>(target: T): T => {
    if (!target || typeof target !== 'object') return target;
    const underlying = unwrapWriteProxy(target) as unknown as object;
    if (!isTrackableCollection(underlying)) return target;
    const cached = proxyCache.get(underlying);
    if (cached) return cached as T;

    const raw = toRaw(underlying);
    const isArray = Array.isArray(raw);
    const proxy = new Proxy(underlying, {
      get(obj, prop) {
        if (prop === WRITE_PROXY_RAW) return obj;
        // Vue 内部响应式标志（如 __v_raw / __v_isReactive）必须原样透传，
        // 否则 toRaw(proxy) 会拿到二次包装后的 Proxy，导致 [...arr] 迭代依赖追踪失效。
        if (typeof prop === 'string' && prop.startsWith('__v_')) {
          return Reflect.get(obj, prop, obj);
        }
        const val = Reflect.get(obj, prop, obj);
        if (isArray && prop === Symbol.iterator && typeof val === 'function') {
          return () => {
            const iterator = (val as () => Iterator<unknown>).call(obj);
            return {
              [Symbol.iterator]() {
                return this;
              },
              next() {
                const step = iterator.next();
                return step.done ? step : { done: false, value: wrap(step.value) };
              },
            };
          };
        }
        if (isArray && typeof prop === 'string' && typeof val === 'function') {
          if (prop === 'values' || prop === 'entries') {
            return () => {
              const iterator = (val as () => Iterator<unknown>).call(obj);
              return {
                [Symbol.iterator]() {
                  return this;
                },
                next() {
                  const step = iterator.next();
                  if (step.done) return step;
                  if (prop === 'entries' && Array.isArray(step.value)) {
                    return { done: false, value: [step.value[0], wrap(step.value[1])] };
                  }
                  return { done: false, value: wrap(step.value) };
                },
              };
            };
          }
          if (ARRAY_MUTATOR_METHODS.has(prop)) {
            return (...args: unknown[]) => {
              const normalizedArgs =
                prop === 'push' || prop === 'unshift'
                  ? args.map(item => unwrapWriteProxy(item))
                  : prop === 'splice' && args.length > 2
                    ? [...args.slice(0, 2), ...args.slice(2).map(item => unwrapWriteProxy(item))]
                    : args;
              const result = (val as (...a: unknown[]) => unknown).apply(obj, normalizedArgs);
              onMutate();
              return wrap(result);
            };
          }
          if (ARRAY_WRAP_RETURN_METHODS.has(prop) || ARRAY_CALLBACK_METHODS.has(prop)) {
            return (...args: unknown[]) => {
              const callArgs = [...args];
              if (typeof callArgs[0] === 'function') {
                const fn = callArgs[0] as (...fnArgs: unknown[]) => unknown;
                callArgs[0] =
                  prop === 'reduce' || prop === 'reduceRight'
                    ? (acc: unknown, item: unknown, index: number, arr: unknown) => fn(acc, wrap(item), index, wrap(arr))
                    : (item: unknown, index: number, arr: unknown) => fn(wrap(item), index, wrap(arr));
              }
              const result = (val as (...a: unknown[]) => unknown).apply(obj, callArgs);
              return prop === 'map' || prop === 'flatMap' ? result : wrap(result);
            };
          }
        }
        return wrap(val);
      },
      set(obj, prop, value) {
        const previous = Reflect.get(obj, prop, obj);
        const unwrapped = unwrapWriteProxy(value);
        const updated = Reflect.set(obj, prop, unwrapped, obj);
        if (updated && !Object.is(previous, unwrapped)) {
          onMutate();
        }
        return updated;
      },
      deleteProperty(obj, prop) {
        const existed = Reflect.has(obj, prop);
        const deleted = Reflect.deleteProperty(obj, prop);
        if (deleted && existed) {
          onMutate();
        }
        return deleted;
      },
    });
    proxyCache.set(underlying, proxy);
    return proxy as T;
  };

  return {
    toPlainRoot(value: unknown) {
      return toRaw(unwrapWriteProxy(value));
    },
    unwrap: unwrapWriteProxy,
    wrap,
  };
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

// replay / generationReplay / cleanup / source 以及论坛单条回复叶子对象均按不可变替换方式维护，
// 标记 markRaw 可避免 Vue 与 writeTracker 为数千条历史版本回复和提示词快照建立海量响应式 Proxy。
export function markImmutableScopeSubtrees<T>(value: T): T {
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (let index = 0; index < node.length; index += 1) {
        visit(node[index]);
      }
      return;
    }
    if (!isRecord(node)) return;
    for (const key of Object.keys(node)) {
      const child = node[key];
      if ((key === 'replay' || key === 'generationReplay' || key === 'cleanup' || key === 'source') && isRecord(child)) {
        node[key] = markRaw(child);
        continue;
      }
      if (key === 'replies' && Array.isArray(child)) {
        for (let index = 0; index < child.length; index += 1) {
          const reply = child[index];
          if (isRecord(reply)) {
            if (isRecord(reply.source)) reply.source = markRaw(reply.source);
            child[index] = markRaw(reply);
          }
        }
        continue;
      }
      visit(child);
    }
  };
  visit(value);
  return value;
}

function parseScopeFilesRecord(raw: unknown): Record<string, ChatScopedFileEntry> {
  if (!isRecord(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, ChatScopedFileEntry] => isChatScopedFileEntry(entry[1])),
  );
}

export function readChatScopedEnvelope(field: string, currentScopeKey: string): ChatScopedEnvelope {
  const raw = _.get(extension_settings, field);

  if (isRecord(raw) && raw.__chatScoped === true && (isRecord(raw.scopes) || isRecord(raw.scopeFiles))) {
    const legacyScopeMigrations = isRecord(raw.legacyScopeMigrations)
      ? Object.fromEntries(
          Object.entries(raw.legacyScopeMigrations).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
          ),
        )
      : {};
    const scopeFiles = parseScopeFilesRecord(raw.scopeFiles);
    const hasScopeFiles = Object.keys(scopeFiles).length > 0;
    return {
      __chatScoped: true,
      legacyScopeMigrations,
      ...(hasScopeFiles ? { scopeFiles } : {}),
      scopes: isRecord(raw.scopes) ? { ...raw.scopes } : {},
      ...(raw.storageVersion === 2 || hasScopeFiles ? { storageVersion: 2 as const } : {}),
    };
  }

  if (typeof raw === 'undefined') {
    return {
      __chatScoped: true,
      legacyScopeMigrations: {},
      scopes: {},
    };
  }

  return {
    __chatScoped: true,
    legacyScopeMigrations: {},
    scopes: {
      [currentScopeKey]: raw,
    },
  };
}

export function listEnvelopeScopeKeys(envelope: ChatScopedEnvelope): string[] {
  const keys = new Set<string>(Object.keys(envelope.scopes));
  if (envelope.scopeFiles) {
    Object.keys(envelope.scopeFiles).forEach(key => keys.add(key));
  }
  return [...keys];
}

export function getEffectiveScopeDataSync(
  field: string,
  envelope: ChatScopedEnvelope,
  targetScopeKey: string,
): unknown | undefined {
  const fileEntry = envelope.scopeFiles?.[targetScopeKey];
  const cached = getCachedChatScopeData(field, targetScopeKey, fileEntry?.path);
  if (typeof cached !== 'undefined') return cached;
  const inlineRaw = envelope.scopes[targetScopeKey];
  if (typeof inlineRaw !== 'undefined') return decodeScopePayload(inlineRaw);
  return undefined;
}

export async function ensureChatScopeLoaded(field: string, targetScopeKey: string): Promise<unknown | undefined> {
  const envelope = readChatScopedEnvelope(field, targetScopeKey);
  const existing = getEffectiveScopeDataSync(field, envelope, targetScopeKey);
  if (typeof existing !== 'undefined') return existing;

  const directFile = envelope.scopeFiles?.[targetScopeKey];
  if (directFile) {
    const decoded = await loadChatScopeFileCached(field, targetScopeKey, directFile, targetScopeKey);
    bumpChatScopedRevision();
    return decoded;
  }

  const compatibilityKeys = getCurrentScopeCompatibilityKeys(
    targetScopeKey,
    listEnvelopeScopeKeys(envelope),
    envelope.legacyScopeMigrations,
  );
  for (const compatibilityKey of compatibilityKeys) {
    const compatInline = envelope.scopes[compatibilityKey];
    if (typeof compatInline !== 'undefined') return decodeScopePayload(compatInline);
    const compatFile = envelope.scopeFiles?.[compatibilityKey];
    if (compatFile) {
      const decoded = await loadChatScopeFileCached(field, compatibilityKey, compatFile, targetScopeKey);
      bumpChatScopedRevision();
      return decoded;
    }
  }
  return undefined;
}

export async function ensureChatDomainsLoadedForScope(fields: readonly string[], targetScopeKey: string) {
  let loadedAny = false;
  await Promise.all(
    fields.map(async field => {
      const envelope = readChatScopedEnvelope(field, targetScopeKey);
      if (typeof getEffectiveScopeDataSync(field, envelope, targetScopeKey) !== 'undefined') return;
      const loaded = await ensureChatScopeLoaded(field, targetScopeKey);
      if (typeof loaded !== 'undefined') loadedAny = true;
    }),
  );
  if (loadedAny) {
    reloadChatScopedDomains();
  }
  return loadedAny;
}

export async function hydrateChatScopedEnvelopeForExport(
  field: string,
  targetScopeKeys?: readonly string[],
  options?: {
    onFileError?: (detail: { error: unknown; field: string; path: string; scopeKey: string }) => void;
    tolerateMissingFiles?: boolean;
  },
): Promise<ChatScopedEnvelope> {
  flushPendingChatScopedDomains();
  await flushAllChatScopeFileUploads();
  const currentScopeKey = getCurrentChatScopeKey();
  const envelope = readChatScopedEnvelope(field, currentScopeKey);
  const keys = targetScopeKeys ? [...new Set(targetScopeKeys)] : listEnvelopeScopeKeys(envelope);
  const scopes: Record<string, unknown> = {};

  for (const key of keys) {
    const syncData = getEffectiveScopeDataSync(field, envelope, key);
    if (typeof syncData !== 'undefined') {
      scopes[key] = klona(syncData);
      await yieldToMainThread();
      continue;
    }
    const fileEntry = envelope.scopeFiles?.[key];
    if (fileEntry) {
      try {
        if (key === currentScopeKey) {
          const resolved = await loadChatScopeFileResolved(field, key, fileEntry, currentScopeKey);
          scopes[key] = klona(resolved.data);
        } else {
          // 历史聊天导出时不写入 scopeCache、也不重复 klona，降低大快照的峰值内存。
          const resolved = await readChatScopeFileWithFallback(field, key, fileEntry.path);
          scopes[key] = resolved.data;
        }
      } catch (error) {
        options?.onFileError?.({ error, field, path: fileEntry.path, scopeKey: key });
        if (!options?.tolerateMissingFiles) throw error;
        console.warn(`[tavern-phone] Skipped unreadable scope file during export (${field}/${key}):`, error);
      }
      await yieldToMainThread();
    }
  }

  return {
    __chatScoped: true,
    legacyScopeMigrations: { ...envelope.legacyScopeMigrations },
    scopes,
  };
}

export async function writeChatScopedEnvelopeExternalized(
  field: string,
  nextEnvelope: ChatScopedEnvelope,
  options: { preserveOtherScopeFiles?: boolean } = {},
) {
  const currentScopeKey = getCurrentChatScopeKey();
  const previousEnvelope = readChatScopedEnvelope(field, currentScopeKey);
  const prevFiles = previousEnvelope.scopeFiles ?? {};
  const nextScopeFiles: Record<string, ChatScopedFileEntry> = options.preserveOtherScopeFiles ? { ...prevFiles } : {};
  const remainingInlineScopes: Record<string, unknown> = options.preserveOtherScopeFiles
    ? { ...previousEnvelope.scopes }
    : {};
  const supersededPaths: string[] = [];
  let externalized = 0;
  let inlineFallback = 0;

  const canUpload = canUseChatScopedFileApi();
  for (const [key, rawValue] of Object.entries(nextEnvelope.scopes)) {
    const decoded = decodeScopePayload(rawValue);
    const seq = nextChatScopeWriteSeq(field, key);
    if (isScopeValueEffectivelyEmpty(decoded)) {
      const oldPath = prevFiles[key]?.path;
      if (oldPath) supersededPaths.push(oldPath);
      delete nextScopeFiles[key];
      delete remainingInlineScopes[key];
      deleteCachedChatScopeData(field, key);
      continue;
    }
    if (canUpload) {
      try {
        const uploaded = await uploadChatScopeFile(field, key, decoded, {
          isStale: () => seq !== getChatScopeWriteSeq(field, key),
        });
        if (seq !== getChatScopeWriteSeq(field, key)) {
          if (normalizeScopeFilePath(uploaded.path) !== getCanonicalChatScopeFilePath(field, key)) {
            void deleteChatScopeFile(uploaded.path);
          }
          continue;
        }
        const oldPath = prevFiles[key]?.path;
        if (oldPath && oldPath !== uploaded.path) supersededPaths.push(oldPath);
        nextScopeFiles[key] = uploaded;
        delete remainingInlineScopes[key];
        setCachedChatScopeData(field, key, decoded, currentScopeKey, uploaded.path);
        externalized += 1;
        continue;
      } catch (error) {
        // 文件上传失败时回退到内联存储，保证聊天数据不丢失。
        console.warn(`[tavern-phone] Externalized write failed for ${field}/${key}, falling back inline:`, error);
      }
    }
    delete nextScopeFiles[key];
    remainingInlineScopes[key] = encodeScopePayload(decoded);
    setCachedChatScopeData(field, key, decoded, currentScopeKey);
    inlineFallback += 1;
  }

  if (!options.preserveOtherScopeFiles) {
    Object.entries(prevFiles).forEach(([key, entry]) => {
      if (!Object.prototype.hasOwnProperty.call(nextScopeFiles, key)) {
        supersededPaths.push(entry.path);
        deleteCachedChatScopeData(field, key);
      }
    });
  }

  const hasScopeFiles = Object.keys(nextScopeFiles).length > 0;
  const committed: ChatScopedEnvelope = {
    __chatScoped: true,
    legacyScopeMigrations: { ...nextEnvelope.legacyScopeMigrations },
    ...(hasScopeFiles ? { scopeFiles: nextScopeFiles, storageVersion: 2 as const } : {}),
    scopes: remainingInlineScopes,
  };
  _.set(extension_settings, field, committed);
  bumpChatScopedRevision();
  void saveSettingsDebounced();

  await Promise.all(supersededPaths.map(path => deleteChatScopeFile(path)));
  return {
    deletedFiles: supersededPaths.length,
    externalized,
    inlineFallback,
  };
}

export async function migrateInlineChatScopesToFiles(fields: readonly string[]) {
  if (!canUseChatScopedFileApi()) {
    return { failedScopes: 0, freedBytes: 0, migratedScopes: 0 };
  }
  const currentScopeKey = getCurrentChatScopeKey();
  let migratedScopes = 0;
  let failedScopes = 0;
  let freedBytes = 0;

  for (const field of fields) {
    const envelope = readChatScopedEnvelope(field, currentScopeKey);
    const inlineEntries = Object.entries(envelope.scopes);
    if (!inlineEntries.length) continue;

    let changed = false;
    const nextScopeFiles: Record<string, ChatScopedFileEntry> = { ...(envelope.scopeFiles ?? {}) };
    const nextScopes: Record<string, unknown> = { ...envelope.scopes };

    for (const [key, rawValue] of inlineEntries) {
      const decoded = decodeScopePayload(rawValue);
      const inlineBytes = new TextEncoder().encode(JSON.stringify(rawValue)).byteLength;
      if (isScopeValueEffectivelyEmpty(decoded)) {
        delete nextScopes[key];
        changed = true;
        freedBytes += inlineBytes;
        continue;
      }
      const seq = nextChatScopeWriteSeq(field, key);
      try {
        const uploaded = await uploadChatScopeFile(field, key, decoded, {
          isStale: () => seq !== getChatScopeWriteSeq(field, key),
        });
        if (seq !== getChatScopeWriteSeq(field, key)) {
          if (normalizeScopeFilePath(uploaded.path) !== getCanonicalChatScopeFilePath(field, key)) {
            void deleteChatScopeFile(uploaded.path);
          }
          continue;
        }
        nextScopeFiles[key] = uploaded;
        delete nextScopes[key];
        setCachedChatScopeData(field, key, decoded, currentScopeKey, uploaded.path);
        changed = true;
        migratedScopes += 1;
        freedBytes += inlineBytes;
      } catch (error) {
        failedScopes += 1;
        console.warn(`[tavern-phone] Inline migration failed for ${field}/${key}:`, error);
      }
    }

    if (changed) {
      const hasScopeFiles = Object.keys(nextScopeFiles).length > 0;
      _.set(extension_settings, field, {
        __chatScoped: true,
        legacyScopeMigrations: envelope.legacyScopeMigrations,
        ...(hasScopeFiles ? { scopeFiles: nextScopeFiles, storageVersion: 2 as const } : {}),
        scopes: nextScopes,
      } satisfies ChatScopedEnvelope);
      bumpChatScopedRevision();
      void saveSettingsDebounced();
    }
  }

  return { failedScopes, freedBytes, migratedScopes };
}

export function getCurrentChatScopeKey() {
  const getCurrentChatId = getOptionalGlobalFunction<() => number | string | null | undefined>('getCurrentChatId');
  const chatId = normalizeChatScopeId(
    normalizeScopePart(
      getCurrentChatId?.() ??
        getOptionalGlobalValue('chatId') ??
        getOptionalGlobalValue('currentChatId') ??
        SillyTavern.getCurrentChatId?.() ??
        SillyTavern.chatId,
      '__no_chat__',
    ),
  );

  const groupId = normalizeScopePart(getOptionalGlobalValue('groupId') ?? SillyTavern.groupId, '');
  if (groupId) {
    return `group:${groupId}:chat:${chatId}`;
  }

  const getCurrentCharacterId =
    getOptionalGlobalFunction<() => number | string | null | undefined>('getCurrentCharacterId');
  const getCurrentCharacterName = getOptionalGlobalFunction<() => string | null | undefined>('getCurrentCharacterName');
  const characterId = normalizeScopePart(
    getCurrentCharacterId?.() ??
      getOptionalGlobalValue('this_chid') ??
      getOptionalGlobalValue('characterId') ??
      getCurrentCharacterName?.(),
    '__no_character__',
  );
  return `char:${characterId}:chat:${chatId}`;
}

export function normalizeChatScopeId(value: string) {
  return value.trim().replace(/\.jsonl$/i, '');
}

function normalizeScopePart(value: unknown, fallback: string) {
  if (value === null || typeof value === 'undefined') return fallback;
  const normalized = String(value).trim();
  if (!normalized || normalized === '-1' || normalized === 'undefined' || normalized === 'null') return fallback;
  return normalized;
}

export function isPlaceholderChatScopeKey(scopeKey: string) {
  return scopeKey.includes('__no_chat__') || scopeKey.includes('__no_character__');
}

export interface ParsedChatScopeKey {
  chatId: string;
  kind: 'char' | 'group' | 'unknown';
  ownerId: string;
}

export function parseChatScopeKey(scopeKey: string): ParsedChatScopeKey {
  const marker = ':chat:';
  const index = scopeKey.lastIndexOf(marker);
  if (index < 0) return { chatId: '', kind: 'unknown', ownerId: scopeKey };
  const owner = scopeKey.slice(0, index);
  const separator = owner.indexOf(':');
  const kind = owner.slice(0, separator);
  return {
    chatId: normalizeChatScopeId(scopeKey.slice(index + marker.length)),
    kind: kind === 'char' || kind === 'group' ? kind : 'unknown',
    ownerId: separator >= 0 ? owner.slice(separator + 1) : owner,
  };
}

export function buildChatScopeKey(kind: 'char' | 'group', ownerId: string, chatId: string) {
  return `${kind}:${ownerId}:chat:${normalizeChatScopeId(chatId)}`;
}

export function getCurrentOwnerAliases(scope: ParsedChatScopeKey) {
  const aliases = new Set([scope.ownerId].filter(Boolean));
  if (scope.kind === 'group') {
    const groupId = getOptionalGlobalValue('groupId');
    if (typeof groupId !== 'undefined' && groupId !== null) aliases.add(String(groupId));
    return aliases;
  }
  if (scope.kind !== 'char') return aliases;

  const getCurrentCharacterId =
    getOptionalGlobalFunction<() => number | string | null | undefined>('getCurrentCharacterId');
  const getCurrentCharacterName = getOptionalGlobalFunction<() => string | null | undefined>('getCurrentCharacterName');
  [
    getCurrentCharacterId?.(),
    getOptionalGlobalValue('this_chid'),
    getOptionalGlobalValue('characterId'),
    getCurrentCharacterName?.(),
  ].forEach(alias => {
    const normalized = typeof alias === 'undefined' || alias === null ? '' : String(alias).trim();
    if (normalized && normalized !== '-1') aliases.add(normalized);
  });

  const characterIndex = Number(getOptionalGlobalValue('this_chid') ?? getCurrentCharacterId?.());
  const characters = getOptionalGlobalValue<unknown[]>('characters');
  const currentCharacter =
    Number.isInteger(characterIndex) && characterIndex >= 0 && Array.isArray(characters)
      ? characters[characterIndex]
      : null;
  if (currentCharacter && typeof currentCharacter === 'object') {
    const record = currentCharacter as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    const avatar = typeof record.avatar === 'string' ? record.avatar.trim() : '';
    [name, avatar, avatar.replace(/\.[^/.]+$/, '')].filter(Boolean).forEach(alias => aliases.add(alias));
  }
  return aliases;
}

export function areChatScopeKeysEquivalent(leftScopeKey: string, rightScopeKey: string) {
  if (leftScopeKey === rightScopeKey) return true;
  const left = parseChatScopeKey(leftScopeKey);
  const right = parseChatScopeKey(rightScopeKey);
  if (!left.chatId || left.kind === 'unknown') return false;
  if (left.kind !== right.kind || left.chatId !== right.chatId) return false;
  if (left.ownerId === right.ownerId) return true;

  const current = parseChatScopeKey(getCurrentChatScopeKey());
  if (current.kind !== left.kind || current.chatId !== left.chatId) return false;
  const aliases = getCurrentOwnerAliases(current);
  return aliases.has(left.ownerId) && aliases.has(right.ownerId);
}

export function getLegacyNoChatScopeKeys(scopeKey: string) {
  const scope = parseChatScopeKey(scopeKey);
  if ((scope.kind !== 'char' && scope.kind !== 'group') || isPlaceholderChatScopeKey(scopeKey)) return [];
  return [...getCurrentOwnerAliases(scope)]
    .map(alias => buildChatScopeKey(scope.kind as 'char' | 'group', alias, '__no_chat__'))
    .filter(legacyScopeKey => legacyScopeKey !== scopeKey);
}

function getCurrentScopeCompatibilityKeys(
  scopeKey: string,
  storedScopeKeys: string[],
  legacyScopeMigrations: Record<string, string>,
) {
  if (scopeKey !== getCurrentChatScopeKey() || isPlaceholderChatScopeKey(scopeKey)) return [];
  const scope = parseChatScopeKey(scopeKey);
  if (scope.kind !== 'char' && scope.kind !== 'group') return [];

  const candidates = new Set<string>();
  const ownerAliases = getCurrentOwnerAliases(scope);
  ownerAliases.forEach(alias => {
    candidates.add(buildChatScopeKey(scope.kind as 'char' | 'group', alias, scope.chatId));
  });
  getLegacyNoChatScopeKeys(scopeKey)
    .filter(candidate => !legacyScopeMigrations[candidate])
    .forEach(candidate => candidates.add(candidate));

  storedScopeKeys.forEach(candidate => {
    const parsed = parseChatScopeKey(candidate);
    if (parsed.kind !== scope.kind || parsed.chatId !== scope.chatId || !ownerAliases.has(parsed.ownerId)) return;
    candidates.add(candidate);
  });
  candidates.delete(scopeKey);
  return [...candidates];
}

export function useChatScopedDomain<T>(options: { field: string; schema: ZodType<T>; createDefault: () => T }) {
  const scopeKey = ref(getCurrentChatScopeKey());
  const envelope = ref<ChatScopedEnvelope>(readChatScopedEnvelope(options.field, scopeKey.value));
  const hydrating = ref(false);
  const loading = ref(false);
  const configError = ref('');
  const rawConfig = shallowRef<unknown>(undefined);
  const defaultTemplate = options.createDefault();
  const defaultEmptyArrayKeys = isRecord(defaultTemplate)
    ? Object.entries(defaultTemplate)
        .filter(([, value]) => Array.isArray(value) && value.length === 0)
        .map(([key]) => key)
    : [];
  let persistTimer: ReturnType<typeof window.setTimeout> | null = null;
  let dirty = false;
  let loadToken = 0;

  function isSameAsDefaultScope(value: unknown, defaultData?: T): boolean {
    if (isRecord(value) && defaultEmptyArrayKeys.length > 0) {
      for (const key of defaultEmptyArrayKeys) {
        const candidate = value[key];
        if (Array.isArray(candidate) && candidate.length > 0) return false;
      }
    }
    return _.isEqual(value, defaultData ?? options.createDefault());
  }

  function parseScopeData(raw: unknown, targetScopeKey: string, defaultData: T, alreadyFresh = false) {
    try {
      const decoded = decodeScopePayload(raw);
      const isEncodedFresh =
        alreadyFresh || (isRecord(raw) && raw.formatVersion === 2 && isRecord(raw.replayPool));
      const input = isEncodedFresh ? decoded : klona(decoded);
      return markImmutableScopeSubtrees(parsePrettified(options.schema, input));
    } catch (error) {
      configError.value = `聊天数据“${targetScopeKey}”校验失败：${error instanceof Error ? error.message : '数据格式无效'}`;
      rawConfig.value = klona(raw);
      return defaultData;
    }
  }

  function markLegacyScopesMigrated(targetScopeKey: string) {
    getLegacyNoChatScopeKeys(targetScopeKey).forEach(legacyScopeKey => {
      const hasInline = typeof envelope.value.scopes[legacyScopeKey] !== 'undefined';
      const hasFile = Boolean(envelope.value.scopeFiles?.[legacyScopeKey]);
      if (!hasInline && !hasFile) return;
      envelope.value.legacyScopeMigrations[legacyScopeKey] = targetScopeKey;
    });
  }

  function startAsyncFileHydration(
    targetScopeKey: string,
    fileScopeKey: string,
    entry: ChatScopedFileEntry,
    adoptCanonicalKey: boolean,
    retryCount = 0,
  ) {
    loadToken += 1;
    const token = loadToken;
    loading.value = true;
    void loadChatScopeFileResolved(options.field, fileScopeKey, entry, targetScopeKey)
      .then(resolved => {
        if (token !== loadToken || scopeKey.value !== targetScopeKey) return;
        const defaultData = options.createDefault();
        hydrating.value = true;
        configError.value = '';
        const parsed = parseScopeData(resolved.data, fileScopeKey, defaultData, true);
        if (!configError.value) {
          data.value = parsed;
          dirty = false;
          reportedHydrationErrorKeys.delete(`${options.field}\0${targetScopeKey}\0${entry.path}`);
          if (!isSameAsDefaultScope(parsed, defaultData)) {
            markLegacyScopesMigrated(targetScopeKey);
          }
          setCachedChatScopeData(options.field, targetScopeKey, parsed, targetScopeKey, resolved.resolvedPath, {
            clone: false,
          });
          if (resolved.recoveredFromCanonical && envelope.value.scopeFiles?.[fileScopeKey]) {
            envelope.value.scopeFiles = {
              ...envelope.value.scopeFiles,
              [fileScopeKey]: {
                ...envelope.value.scopeFiles[fileScopeKey],
                path: resolved.resolvedPath,
                updatedAt: new Date().toISOString(),
              },
            };
            persistEnvelope();
            const recoveryKey = `${options.field}\0${fileScopeKey}\0${resolved.resolvedPath}`;
            if (!reportedCanonicalRecoveryKeys.has(recoveryKey)) {
              reportedCanonicalRecoveryKeys.add(recoveryKey);
              const notifyInfo = getOptionalGlobalValue<{ info?: (message: string) => void }>('toastr')?.info;
              notifyInfo?.(`检测到旧数据索引失效，已自动从固定文件恢复并修复索引（${resolved.resolvedPath}）`);
            }
          }
        }
        hydrating.value = false;
        loading.value = false;
        bumpChatScopedRevision();
        if (adoptCanonicalKey && !configError.value) {
          persistCurrentScope();
        }
      })
      .catch(error => {
        if (token !== loadToken || scopeKey.value !== targetScopeKey) return;
        if (retryCount < 1 && typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
          window.setTimeout(() => {
            if (token !== loadToken || scopeKey.value !== targetScopeKey) return;
            startAsyncFileHydration(targetScopeKey, fileScopeKey, entry, adoptCanonicalKey, retryCount + 1);
          }, HYDRATION_RETRY_DELAY_MS);
          return;
        }
        const detail = error instanceof Error ? error.message : '文件无法读取';
        configError.value = `聊天数据文件读取失败（${targetScopeKey}）：${detail}`;
        loading.value = false;
        console.error(`[tavern-phone] Failed to hydrate scope file ${options.field}/${fileScopeKey} (${entry.path}):`, error);
        const noticeKey = `${options.field}\0${targetScopeKey}\0${entry.path}`;
        if (!reportedHydrationErrorKeys.has(noticeKey)) {
          reportedHydrationErrorKeys.add(noticeKey);
          const notifyError = getOptionalGlobalValue<{ error?: (message: string) => void }>('toastr')?.error;
          notifyError?.(`${detail}；数据索引未丢失，请勿清空或覆盖，可切换聊天重试或检查 user/files`);
        }
      });
  }

  function loadScopeData(targetScopeKey: string) {
    loadToken += 1;
    loading.value = false;
    dirty = false;
    const defaultData = options.createDefault();

    const directFile = envelope.value.scopeFiles?.[targetScopeKey];
    const cached = getCachedChatScopeData(options.field, targetScopeKey, directFile?.path);
    if (typeof cached !== 'undefined') {
      const parsed = parseScopeData(cached, targetScopeKey, defaultData);
      if (configError.value) return defaultData;
      if (!isSameAsDefaultScope(parsed, defaultData)) {
        markLegacyScopesMigrated(targetScopeKey);
        return parsed;
      }
    }

    const raw = envelope.value.scopes[targetScopeKey];
    if (typeof raw !== 'undefined') {
      const parsed = parseScopeData(raw, targetScopeKey, defaultData);
      if (configError.value) return defaultData;
      if (!isSameAsDefaultScope(parsed, defaultData)) {
        markLegacyScopesMigrated(targetScopeKey);
        setCachedChatScopeData(options.field, targetScopeKey, parsed, targetScopeKey, undefined, { clone: false });
        return parsed;
      }
    }

    if (directFile) {
      startAsyncFileHydration(targetScopeKey, targetScopeKey, directFile, false);
      return defaultData;
    }

    const compatibilityKeys = getCurrentScopeCompatibilityKeys(
      targetScopeKey,
      listEnvelopeScopeKeys(envelope.value),
      envelope.value.legacyScopeMigrations,
    );
    for (const compatibilityKey of compatibilityKeys) {
      const compatFile = envelope.value.scopeFiles?.[compatibilityKey];
      const compatCached = getCachedChatScopeData(options.field, compatibilityKey, compatFile?.path);
      if (typeof compatCached !== 'undefined') {
        const compatibilityData = parseScopeData(compatCached, compatibilityKey, defaultData);
        if (configError.value) return defaultData;
        if (!isSameAsDefaultScope(compatibilityData, defaultData)) {
          markLegacyScopesMigrated(targetScopeKey);
          return compatibilityData;
        }
      }
      const compatibilityRaw = envelope.value.scopes[compatibilityKey];
      if (typeof compatibilityRaw !== 'undefined') {
        const compatibilityData = parseScopeData(compatibilityRaw, compatibilityKey, defaultData);
        if (configError.value) return defaultData;
        if (!isSameAsDefaultScope(compatibilityData, defaultData)) {
          markLegacyScopesMigrated(targetScopeKey);
          return compatibilityData;
        }
      }
      if (compatFile) {
        startAsyncFileHydration(targetScopeKey, compatibilityKey, compatFile, true);
        return defaultData;
      }
    }

    return typeof raw === 'undefined' ? defaultData : parseScopeData(raw, targetScopeKey, defaultData);
  }

  const writeTracker = createWriteTracker(() => {
    if (hydrating.value) return;
    schedulePersistCurrentScope();
  });

  const rawData = ref<T>(loadScopeData(scopeKey.value));
  const data = customRef<T>((track, trigger) => ({
    get() {
      track();
      return writeTracker.wrap(rawData.value as T);
    },
    set(nextValue) {
      rawData.value = writeTracker.unwrap(nextValue) as typeof rawData.value;
      trigger();
      if (!hydrating.value) schedulePersistCurrentScope();
    },
  }));
  const scopeKeys = computed(() => listEnvelopeScopeKeys(envelope.value));

  function getScopeData(targetScopeKey: string) {
    const fileEntry = envelope.value.scopeFiles?.[targetScopeKey];
    const cached = getCachedChatScopeData(options.field, targetScopeKey, fileEntry?.path);
    const raw = typeof cached !== 'undefined' ? cached : envelope.value.scopes[targetScopeKey];
    if (typeof raw === 'undefined') return null;
    try {
      return parsePrettified(options.schema, klona(decodeScopePayload(raw)));
    } catch {
      // 存档里的 scope 可能来自旧版本或被手工改坏，解析失败按「没有数据」处理。
      return null;
    }
  }

  function persistEnvelope() {
    chatScopedRevision += 1;
    const scopeFiles = envelope.value.scopeFiles;
    const hasScopeFiles = Boolean(scopeFiles && Object.keys(scopeFiles).length > 0);
    _.set(extension_settings, options.field, {
      __chatScoped: true,
      legacyScopeMigrations: envelope.value.legacyScopeMigrations,
      ...(hasScopeFiles ? { scopeFiles, storageVersion: 2 as const } : {}),
      scopes: envelope.value.scopes,
    } satisfies ChatScopedEnvelope);
    void saveSettingsDebounced();
  }

  function uploadScopePayloadAsync(targetScopeKey: string, snapshot: T, seq: number, immediate = false) {
    const task = (async () => {
      try {
        if (!immediate) {
          // 让浏览器先完成当前点击/切换版本的绘制帧，再执行大对象编码与上传。
          await yieldToMainThread();
          if (seq !== getChatScopeWriteSeq(options.field, targetScopeKey)) return;
        }
        const uploaded = await uploadChatScopeFile(options.field, targetScopeKey, snapshot, {
          isStale: () => seq !== getChatScopeWriteSeq(options.field, targetScopeKey),
        });
        if (seq !== getChatScopeWriteSeq(options.field, targetScopeKey)) {
          // 固定文件名 -v2.json 由多次写入共用，绝不能因为被新写入取代就删掉它。
          if (normalizeScopeFilePath(uploaded.path) !== getCanonicalChatScopeFilePath(options.field, targetScopeKey)) {
            void deleteChatScopeFile(uploaded.path);
          }
          return;
        }
        envelope.value.scopeFiles = {
          ...(envelope.value.scopeFiles ?? {}),
          [targetScopeKey]: uploaded,
        };
        envelope.value.storageVersion = 2;
        if (Object.prototype.hasOwnProperty.call(envelope.value.scopes, targetScopeKey)) {
          const nextScopes = { ...envelope.value.scopes };
          delete nextScopes[targetScopeKey];
          envelope.value.scopes = nextScopes;
        }
        updateCachedChatScopePath(options.field, targetScopeKey, uploaded.path);
        persistEnvelope();
      } catch (error) {
        if (seq !== getChatScopeWriteSeq(options.field, targetScopeKey)) return;
        const hasExistingFile = Boolean(envelope.value.scopeFiles?.[targetScopeKey]);
        if (!hasExistingFile) {
          const encoded = encodeScopePayload(snapshot);
          const approxBytes = new TextEncoder().encode(JSON.stringify(encoded)).byteLength;
          if (approxBytes <= MAX_INLINE_FALLBACK_BYTES) {
            console.warn(
              `[tavern-phone] Scope file upload failed for ${options.field}/${targetScopeKey}, keeping small payload inline:`,
              error,
            );
            envelope.value.scopes = {
              ...envelope.value.scopes,
              [targetScopeKey]: encoded,
            };
            persistEnvelope();
            return;
          }
        }
        // 大体积或已独立落盘的数据上传失败时绝不回灌进 settings.json，避免把 settings.json 重新撑爆。
        if (scopeKey.value === targetScopeKey) dirty = true;
        console.error(`[tavern-phone] Scope file upload failed for ${options.field}/${targetScopeKey}:`, error);
        const notifyError = getOptionalGlobalValue<{ error?: (message: string) => void }>('toastr')?.error;
        const detail = error instanceof Error ? error.message : '独立文件写入失败';
        notifyError?.(`${detail}；未回写到 settings.json 以防膨胀，当前修改暂留内存，请稍后重试`);
      }
    })();
    trackPendingChatScopeUpload(options.field, targetScopeKey, task);
  }

  function commitCurrentScope(immediate: boolean) {
    if (persistTimer !== null) window.clearTimeout(persistTimer);
    persistTimer = null;
    dirty = false;
    if (configError.value) return;
    if (loading.value) return;
    const currentKey = scopeKey.value;

    if (canUseChatScopedFileApi()) {
      const rawCurrent = writeTracker.toPlainRoot(rawData.value) as T;
      if (isSameAsDefaultScope(rawCurrent)) {
        const hadInline = Object.prototype.hasOwnProperty.call(envelope.value.scopes, currentKey);
        const oldFile = envelope.value.scopeFiles?.[currentKey];
        deleteCachedChatScopeData(options.field, currentKey);
        nextChatScopeWriteSeq(options.field, currentKey);
        if (!hadInline && !oldFile) return;
        if (hadInline) {
          const nextScopes = { ...envelope.value.scopes };
          delete nextScopes[currentKey];
          envelope.value.scopes = nextScopes;
        }
        if (oldFile) {
          const nextFiles = { ...(envelope.value.scopeFiles ?? {}) };
          delete nextFiles[currentKey];
          envelope.value.scopeFiles = Object.keys(nextFiles).length ? nextFiles : undefined;
          void deleteChatScopeFile(oldFile.path);
        }
        persistEnvelope();
        return;
      }

      setCachedChatScopeData(options.field, currentKey, rawCurrent, currentKey, envelope.value.scopeFiles?.[currentKey]?.path, {
        clone: false,
      });
      const seq = nextChatScopeWriteSeq(options.field, currentKey);
      chatScopedRevision += 1;
      uploadScopePayloadAsync(currentKey, rawCurrent, seq, immediate);
      return;
    }

    const parsed = parsePrettified(options.schema, klona(writeTracker.toPlainRoot(rawData.value)));
    setCachedChatScopeData(options.field, currentKey, parsed, currentKey, envelope.value.scopeFiles?.[currentKey]?.path, {
      clone: false,
    });
    nextChatScopeWriteSeq(options.field, currentKey);
    envelope.value.scopes = {
      ...envelope.value.scopes,
      [currentKey]: parsed,
    };
    persistEnvelope();
  }

  function persistCurrentScope() {
    commitCurrentScope(true);
  }

  function schedulePersistCurrentScope() {
    dirty = true;
    chatScopedRevision += 1;
    if (persistTimer !== null) window.clearTimeout(persistTimer);
    persistTimer = window.setTimeout(() => commitCurrentScope(false), 900);
  }

  function needsInitialOrSwitchPersist(targetKey: string) {
    if (loading.value || configError.value) return false;
    if (Object.prototype.hasOwnProperty.call(envelope.value.scopes, targetKey)) return true;
    if (!envelope.value.scopeFiles?.[targetKey] && !isSameAsDefaultScope(writeTracker.toPlainRoot(rawData.value))) {
      return true;
    }
    return false;
  }

  function switchScope(nextScopeKey: string) {
    if (nextScopeKey === scopeKey.value) {
      if (loading.value) return;
      if (!configError.value && !isSameAsDefaultScope(writeTracker.toPlainRoot(rawData.value))) {
        return;
      }
      const latestEnvelope = readChatScopedEnvelope(options.field, nextScopeKey);
      const latestFile = latestEnvelope.scopeFiles?.[nextScopeKey];
      const shouldRetryCurrent =
        Boolean(configError.value) ||
        (Boolean(latestFile) && isSameAsDefaultScope(writeTracker.toPlainRoot(rawData.value)));
      if (!shouldRetryCurrent) return;
      envelope.value = latestEnvelope;
      hydrating.value = true;
      configError.value = '';
      rawConfig.value = undefined;
      data.value = loadScopeData(nextScopeKey);
      hydrating.value = false;
      return;
    }

    if (dirty || persistTimer !== null) {
      persistCurrentScope();
    }

    envelope.value = readChatScopedEnvelope(options.field, nextScopeKey);
    hydrating.value = true;
    configError.value = '';
    rawConfig.value = undefined;
    scopeKey.value = nextScopeKey;
    data.value = loadScopeData(nextScopeKey);
    hydrating.value = false;
    if (needsInitialOrSwitchPersist(nextScopeKey)) {
      persistCurrentScope();
    }
  }

  function resetCurrentScope() {
    loadToken += 1;
    loading.value = false;
    hydrating.value = true;
    configError.value = '';
    rawConfig.value = undefined;
    data.value = options.createDefault();
    hydrating.value = false;
    persistCurrentScope();
  }

  function inheritScope(source: string, target: string, transform: (data: T) => T = value => value) {
    if (source === target) return false;
    if (dirty || persistTimer !== null) {
      persistCurrentScope();
    }
    if (Object.hasOwn(envelope.value.scopes, target) || Object.hasOwn(envelope.value.scopeFiles ?? {}, target)) {
      return false;
    }
    const sourceData = getScopeData(source);
    if (!sourceData) return false;
    const transformed = markImmutableScopeSubtrees(parsePrettified(options.schema, transform(klona(sourceData))));
    setCachedChatScopeData(options.field, target, transformed, scopeKey.value, undefined, { clone: false });
    const seq = nextChatScopeWriteSeq(options.field, target);
    if (canUseChatScopedFileApi()) {
      uploadScopePayloadAsync(target, transformed, seq, true);
      return true;
    }
    envelope.value.scopes[target] = transformed;
    persistEnvelope();
    return true;
  }

  function rehydrateFromSettings() {
    if (persistTimer !== null) window.clearTimeout(persistTimer);
    persistTimer = null;
    dirty = false;
    hydrating.value = true;
    chatScopedRevision += 1;
    configError.value = '';
    rawConfig.value = undefined;
    envelope.value = readChatScopedEnvelope(options.field, scopeKey.value);
    data.value = loadScopeData(scopeKey.value);
    hydrating.value = false;
    if (needsInitialOrSwitchPersist(scopeKey.value)) {
      persistCurrentScope();
    }
  }

  const stopChatChanged = onTavernEvent('CHAT_CHANGED', () => {
    switchScope(getCurrentChatScopeKey());
  });
  const liveDomain = {
    field: options.field,
    flush: persistCurrentScope,
    flushPending: () => {
      if (dirty || persistTimer !== null) persistCurrentScope();
    },
    reload: rehydrateFromSettings,
  };
  liveScopedDomains.add(liveDomain);
  onScopeDispose(() => {
    liveScopedDomains.delete(liveDomain);
    if (persistTimer !== null) persistCurrentScope();
    stopChatChanged.stop();
  });

  if (needsInitialOrSwitchPersist(scopeKey.value)) {
    persistCurrentScope();
  }

  return {
    configError,
    data,
    flushCurrentScope: persistCurrentScope,
    getScopeData,
    inheritScope,
    loading,
    rawConfig,
    rehydrateFromSettings,
    resetCurrentScope,
    scopeKey,
    scopeKeys,
    switchScope,
  };
}
