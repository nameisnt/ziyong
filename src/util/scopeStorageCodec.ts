export const SCOPE_STORAGE_FORMAT_VERSION = 2;

export interface EncodedScopePayload {
  data: unknown;
  formatVersion: typeof SCOPE_STORAGE_FORMAT_VERSION;
  replayPool: Record<string, string>;
}

interface PoolRefMarker {
  $poolRef: string;
}

const POOL_MIN_LENGTH = 32;
const REPLAY_DEDUP_CONFIG_KEYS = new Set([
  'boardTypePrompt',
  'extraPrompt',
  'formatPrompt',
  'prompt',
  'systemPrompt',
  'typePrompt',
  'userRequirement',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isPoolRef(value: unknown): value is PoolRefMarker {
  return isRecord(value) && typeof value.$poolRef === 'string' && Object.keys(value).length === 1;
}

function fastStringKey(text: string): string {
  // 双 32 位 FNV-1a 哈希 + 长度，兼顾浏览器/Node 同步零依赖与极低碰撞率。
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (code + i) & 0xffff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `p_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}_${text.length}`;
}

function internPoolString(text: string, pool: Record<string, string> | null): string | PoolRefMarker {
  if (!pool || text.length < POOL_MIN_LENGTH) return text;
  let key = fastStringKey(text);
  let suffix = 0;
  while (Object.hasOwn(pool, key) && pool[key] !== text) {
    suffix += 1;
    key = `${fastStringKey(text)}_${suffix}`;
  }
  pool[key] = text;
  return { $poolRef: key };
}

function expandCompactRanges(ranges: unknown): number[] | null {
  if (!Array.isArray(ranges) || !ranges.length) return null;
  const ids: number[] = [];
  for (let index = 0; index < ranges.length; index += 1) {
    const range = ranges[index];
    if (!isRecord(range)) return null;
    const start = range.start;
    const end = range.end;
    if (
      typeof start !== 'number' ||
      typeof end !== 'number' ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      end - start > 50_000
    ) {
      return null;
    }
    for (let floor = start; floor <= end; floor += 1) {
      ids.push(floor);
    }
  }
  return ids;
}

function sameMessageIdsAsRanges(ranges: unknown, messageIds: unknown): boolean {
  if (!Array.isArray(messageIds) || !messageIds.length) return false;
  const expanded = expandCompactRanges(ranges);
  if (!expanded || expanded.length !== messageIds.length) return false;
  for (let index = 0; index < expanded.length; index += 1) {
    if (expanded[index] !== messageIds[index]) return false;
  }
  return true;
}

function isSourceSelectionRecord(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    typeof value.mode === 'string' &&
    typeof value.scopeId === 'string' &&
    Array.isArray(value.ranges)
  );
}

function slimSourceSelection(source: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...source };
  if (Array.isArray(next.messageIds)) {
    if (next.messageIds.length === 0 || sameMessageIdsAsRanges(next.ranges, next.messageIds)) {
      delete next.messageIds;
    }
  }
  return next;
}

function slimReplyList(replies: unknown[]): unknown[] {
  return replies.map(reply => {
    if (!isRecord(reply) || !('source' in reply)) return reply;
    const { source: _unusedSource, ...rest } = reply;
    return rest;
  });
}

function slimReferenceEntry(entry: unknown): unknown {
  if (!isRecord(entry)) return entry;
  return {
    ...entry,
    content: '',
  };
}

function encodeReplayRequest(
  request: Record<string, unknown>,
  pool: Record<string, string> | null,
): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(request)) {
    if (key === 'references') {
      // 引用正文已改为索引，不再在 request 中重复抄录拼接后的完整引用正文。
      continue;
    }
    if (typeof value === 'string') {
      next[key] = internPoolString(value, pool);
      continue;
    }
    if (key === 'taskTemplateVariables' && isRecord(value)) {
      const vars: Record<string, unknown> = {};
      for (const [varKey, varVal] of Object.entries(value)) {
        vars[varKey] = typeof varVal === 'string' ? internPoolString(varVal, pool) : varVal;
      }
      next[key] = vars;
      continue;
    }
    next[key] = value;
  }
  return next;
}

function encodeReplayConfig(
  config: Record<string, unknown>,
  pool: Record<string, string> | null,
): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (key === 'references' && Array.isArray(value)) {
      next[key] = value.map(slimReferenceEntry);
      continue;
    }
    if (REPLAY_DEDUP_CONFIG_KEYS.has(key) && typeof value === 'string') {
      next[key] = internPoolString(value, pool);
      continue;
    }
    next[key] = value;
  }
  return next;
}

function encodeReplayObject(
  replay: Record<string, unknown>,
  pool: Record<string, string> | null,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...replay };
  if (Array.isArray(replay.references)) {
    next.references = replay.references.map(slimReferenceEntry);
  }
  if (isRecord(replay.request)) {
    next.request = encodeReplayRequest(replay.request, pool);
  }
  if (isRecord(replay.config)) {
    next.config = encodeReplayConfig(replay.config, pool);
  }
  if (isSourceSelectionRecord(replay.source)) {
    next.source = slimSourceSelection(replay.source);
  }
  return next;
}

function encodeGenerationRecord(
  record: Record<string, unknown>,
  pool: Record<string, string> | null,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...record };
  if (Array.isArray(record.references)) {
    next.references = record.references.map(slimReferenceEntry);
  }
  if (
    Array.isArray(record.sourceMessageIds) &&
    isRecord(record.replay) &&
    isRecord(record.replay.source) &&
    (record.sourceMessageIds.length === 0 ||
      sameJson(record.sourceMessageIds, record.replay.source.messageIds) ||
      sameMessageIdsAsRanges(record.replay.source.ranges, record.sourceMessageIds))
  ) {
    delete next.sourceMessageIds;
  }
  if (isRecord(record.replay)) {
    next.replay = encodeReplayObject(record.replay, pool);
  }
  for (const key of ['typePrompt', 'userRequirement'] as const) {
    if (typeof record[key] === 'string') {
      next[key] = internPoolString(record[key], pool);
    }
  }
  // reasoning 原样保留，不做截断或删除。
  return next;
}

function findActiveVersion(item: Record<string, unknown>): Record<string, unknown> | null {
  if (!Array.isArray(item.versions) || !item.versions.length) return null;
  const activeId = typeof item.activeVersionId === 'string' ? item.activeVersionId : '';
  const matched = item.versions.find(v => isRecord(v) && v.id === activeId);
  const candidate = matched ?? item.versions[item.versions.length - 1];
  return isRecord(candidate) ? candidate : null;
}

function sameJson(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!sameJson(left[index], right[index])) return false;
    }
    return true;
  }
  if (Array.isArray(right)) return false;
  const leftObj = left as Record<string, unknown>;
  const rightObj = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftObj);
  const rightKeys = Object.keys(rightObj);
  let leftDefined = 0;
  for (let index = 0; index < leftKeys.length; index += 1) {
    const key = leftKeys[index]!;
    const leftVal = leftObj[key];
    if (typeof leftVal === 'undefined') continue;
    leftDefined += 1;
    if (!sameJson(leftVal, rightObj[key])) return false;
  }
  let rightDefined = 0;
  for (let index = 0; index < rightKeys.length; index += 1) {
    if (typeof rightObj[rightKeys[index]!] !== 'undefined') rightDefined += 1;
  }
  return leftDefined === rightDefined;
}

function encodeNode(value: unknown, pool: Record<string, string> | null): unknown {
  if (Array.isArray(value)) return value.map(item => encodeNode(item, pool));
  if (!isRecord(value)) return value;

  const isVersionedItem = Array.isArray(value.versions) && value.versions.length > 0;
  const activeVersion = isVersionedItem ? findActiveVersion(value) : null;
  const versionRecordIds = new Set<string>();
  if (isVersionedItem) {
    for (const ver of value.versions as unknown[]) {
      if (isRecord(ver) && isRecord(ver.generationRecord) && typeof ver.generationRecord.id === 'string') {
        versionRecordIds.add(ver.generationRecord.id);
      }
    }
  }

  const next: Record<string, unknown> = {};
  let mirroredAny = false;

  for (const [key, child] of Object.entries(value)) {
    if (key === '$mirrorActive') continue;

    if (activeVersion) {
      if (key === 'content' && typeof child === 'string' && child === activeVersion.content) {
        next.content = '';
        mirroredAny = true;
        continue;
      }
      if (
        key === 'replies' &&
        Array.isArray(child) &&
        Array.isArray(activeVersion.replies) &&
        sameJson(slimReplyList(child), slimReplyList(activeVersion.replies))
      ) {
        next.replies = [];
        mirroredAny = true;
        continue;
      }
      if (
        key === 'generationRecord' &&
        isRecord(child) &&
        isRecord(activeVersion.generationRecord) &&
        child.id === activeVersion.generationRecord.id &&
        sameJson(child, activeVersion.generationRecord)
      ) {
        mirroredAny = true;
        continue;
      }
      if (
        key === 'generationReplay' &&
        isRecord(child) &&
        ((isRecord(activeVersion.generationReplay) && sameJson(child, activeVersion.generationReplay)) ||
          (isRecord(activeVersion.generationRecord) &&
            isRecord(activeVersion.generationRecord.replay) &&
            sameJson(child, activeVersion.generationRecord.replay)))
      ) {
        mirroredAny = true;
        continue;
      }
      if (key === 'generationRecords' && Array.isArray(child) && versionRecordIds.size > 0) {
        const allCoveredByVersions =
          child.length > 0 &&
          child.every(entry => isRecord(entry) && typeof entry.id === 'string' && versionRecordIds.has(entry.id));
        if (allCoveredByVersions) {
          next.generationRecords = [];
          mirroredAny = true;
          continue;
        }
        next.generationRecords = child.map(entry => {
          if (isRecord(entry) && typeof entry.id === 'string' && versionRecordIds.has(entry.id)) {
            mirroredAny = true;
            return { $versionRecordRef: entry.id };
          }
          return isRecord(entry) ? encodeGenerationRecord(entry, pool) : entry;
        });
        continue;
      }
    }

    if (
      key === 'generationReplay' &&
      isRecord(child) &&
      isRecord(value.generationRecord) &&
      isRecord(value.generationRecord.replay) &&
      sameJson(child, value.generationRecord.replay)
    ) {
      continue;
    }
    if (key === 'replies' && Array.isArray(child)) {
      next[key] = slimReplyList(child);
      continue;
    }
    if (key === 'source' && isSourceSelectionRecord(child)) {
      next[key] = slimSourceSelection(child);
      continue;
    }
    if (key === 'generationRecord' && isRecord(child)) {
      next[key] = encodeGenerationRecord(child, pool);
      continue;
    }
    if (key === 'generationReplay' && isRecord(child)) {
      next[key] = encodeReplayObject(child, pool);
      continue;
    }
    if (key === 'generationRecords' && Array.isArray(child)) {
      next[key] = child.map(entry => (isRecord(entry) ? encodeGenerationRecord(entry, pool) : entry));
      continue;
    }

    next[key] = encodeNode(child, pool);
  }

  if (mirroredAny) {
    next.$mirrorActive = true;
  }
  return next;
}

function decodePoolRefs(value: unknown, pool: Record<string, string>): unknown {
  if (isPoolRef(value)) {
    return Object.hasOwn(pool, value.$poolRef) ? pool[value.$poolRef] : '';
  }
  if (Array.isArray(value)) return value.map(item => decodePoolRefs(item, pool));
  if (!isRecord(value)) return value;

  const next: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    next[key] = decodePoolRefs(child, pool);
  }
  return next;
}

function hydrateMirroredNodes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hydrateMirroredNodes);
  if (!isRecord(value)) return value;

  const next: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === '$mirrorActive') continue;
    next[key] = hydrateMirroredNodes(child);
  }

  if (isSourceSelectionRecord(next)) {
    if (!Array.isArray(next.messageIds) || next.messageIds.length === 0) {
      const expanded = expandCompactRanges(next.ranges);
      next.messageIds = expanded ?? [];
    }
  }

  if (
    typeof next.chapterMode === 'string' &&
    (!Array.isArray(next.sourceMessageIds) || next.sourceMessageIds.length === 0) &&
    isRecord(next.replay) &&
    isRecord(next.replay.source) &&
    Array.isArray(next.replay.source.messageIds) &&
    next.replay.source.messageIds.length > 0
  ) {
    next.sourceMessageIds = [...next.replay.source.messageIds];
  }

  if (value.$mirrorActive === true && Array.isArray(next.versions) && next.versions.length > 0) {
    const active = findActiveVersion(next);
    if (active) {
      if ((!next.content || next.content === '') && typeof active.content === 'string') {
        next.content = active.content;
      }
      if (Array.isArray(next.replies) && next.replies.length === 0 && Array.isArray(active.replies)) {
        next.replies = structuredClone(active.replies);
      }
      if (typeof next.generationRecord === 'undefined' && isRecord(active.generationRecord)) {
        next.generationRecord = structuredClone(active.generationRecord);
      }
      if (typeof next.generationReplay === 'undefined' && isRecord(active.generationReplay)) {
        next.generationReplay = structuredClone(active.generationReplay);
      }
    }
    if (Array.isArray(next.generationRecords)) {
      const byId = new Map<string, Record<string, unknown>>();
      for (const ver of next.versions as unknown[]) {
        if (isRecord(ver) && isRecord(ver.generationRecord) && typeof ver.generationRecord.id === 'string') {
          byId.set(ver.generationRecord.id, ver.generationRecord);
        }
      }
      if (next.generationRecords.length === 0 && byId.size > 0) {
        next.generationRecords = [...byId.values()].map(record => structuredClone(record));
      } else {
        next.generationRecords = next.generationRecords
          .map(entry => {
            if (isRecord(entry) && typeof entry.$versionRecordRef === 'string') {
              const target = byId.get(entry.$versionRecordRef);
              return target ? structuredClone(target) : null;
            }
            return entry;
          })
          .filter(Boolean);
      }
    }
  }
  return next;
}

export function isEncodedScopePayload(value: unknown): value is EncodedScopePayload {
  return (
    isRecord(value) &&
    value.formatVersion === SCOPE_STORAGE_FORMAT_VERSION &&
    'data' in value &&
    isRecord(value.replayPool)
  );
}

export function encodeScopePayload(scopeData: unknown): EncodedScopePayload {
  const replayPool: Record<string, string> = {};
  const data = encodeNode(scopeData, replayPool);
  return {
    data,
    formatVersion: SCOPE_STORAGE_FORMAT_VERSION,
    replayPool,
  };
}

export function decodeScopePayload(raw: unknown): unknown {
  if (!isEncodedScopePayload(raw)) return raw;
  const resolved = decodePoolRefs(raw.data, raw.replayPool);
  return hydrateMirroredNodes(resolved);
}

/** 单条导出专用轻量瘦身：去掉顶层镜像、同版重复 replay、冗余 messageIds 与僵尸 reply.source，保留肉眼可读结构（不走字符串池）。 */
export function slimItemTransferData<T>(data: T): T {
  return encodeNode(data, null) as T;
}

/** 单条导入专用还原：与 slimItemTransferData 配对，同时原样兼容旧版未瘦身文件。 */
export function hydrateItemTransferData<T>(data: T): T {
  return hydrateMirroredNodes(data) as T;
}
export function collectReplayReferenceUsage(scopeData: unknown): Map<string, number> {
  const counts = new Map<string, number>();
  const seenRecords = new Set<string>();

  const scanRefs = (refs: unknown, recordId?: string) => {
    if (!Array.isArray(refs)) return;
    if (recordId) {
      if (seenRecords.has(recordId)) return;
      seenRecords.add(recordId);
    }
    const localSeen = new Set<string>();
    for (const ref of refs) {
      if (!isRecord(ref) || typeof ref.id !== 'string' || !ref.id || localSeen.has(ref.id)) continue;
      localSeen.add(ref.id);
      counts.set(ref.id, (counts.get(ref.id) ?? 0) + 1);
    }
  };

  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!isRecord(node)) return;
    if (isRecord(node.generationRecord)) {
      const rec = node.generationRecord;
      const recId = typeof rec.id === 'string' ? rec.id : undefined;
      if (isRecord(rec.replay)) scanRefs(rec.replay.references, recId);
      if (Array.isArray(rec.references)) scanRefs(rec.references, recId ? `${recId}:extra` : undefined);
    }
    if (isRecord(node.generationReplay)) {
      scanRefs(node.generationReplay.references);
    }
    if (Array.isArray(node.generationRecords)) {
      for (const rec of node.generationRecords) {
        if (!isRecord(rec)) continue;
        const recId = typeof rec.id === 'string' ? rec.id : undefined;
        if (isRecord(rec.replay)) scanRefs(rec.replay.references, recId);
        if (Array.isArray(rec.references)) scanRefs(rec.references, recId ? `${recId}:extra` : undefined);
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'generationRecord' || key === 'generationReplay' || key === 'generationRecords') continue;
      walk(child);
    }
  };

  walk(scopeData);
  return counts;
}

export function stripReasoningInScope(scopeData: unknown): { changed: boolean; removedCount: number; freedBytes: number } {
  let removedCount = 0;
  let freedBytes = 0;
  const countedRecordIds = new Set<string>();

  const stripRecord = (rec: Record<string, unknown>) => {
    if (typeof rec.reasoning !== 'string' || !rec.reasoning) return;
    const recId = typeof rec.id === 'string' ? rec.id : '';
    if (!recId || !countedRecordIds.has(recId)) {
      if (recId) countedRecordIds.add(recId);
      removedCount += 1;
      freedBytes += new TextEncoder().encode(rec.reasoning).byteLength;
    }
    delete rec.reasoning;
  };

  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!isRecord(node)) return;
    if (isRecord(node.generationRecord)) stripRecord(node.generationRecord);
    if (Array.isArray(node.generationRecords)) {
      node.generationRecords.forEach(item => {
        if (isRecord(item)) stripRecord(item);
      });
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'generationRecord' || key === 'generationRecords') continue;
      walk(child);
    }
  };

  walk(scopeData);
  return { changed: removedCount > 0, freedBytes, removedCount };
}

export function countReasoningInScope(scopeData: unknown): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  const seenRecordIds = new Set<string>();
  const encoder = new TextEncoder();

  const inspectRecord = (rec: Record<string, unknown>) => {
    if (typeof rec.reasoning !== 'string' || !rec.reasoning) return;
    const recId = typeof rec.id === 'string' ? rec.id : '';
    if (recId && seenRecordIds.has(recId)) return;
    if (recId) seenRecordIds.add(recId);
    count += 1;
    bytes += encoder.encode(rec.reasoning).byteLength;
  };

  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!isRecord(node)) return;
    if (isRecord(node.generationRecord)) inspectRecord(node.generationRecord);
    if (Array.isArray(node.generationRecords)) {
      node.generationRecords.forEach(item => {
        if (isRecord(item)) inspectRecord(item);
      });
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'generationRecord' || key === 'generationRecords') continue;
      walk(child);
    }
  };

  walk(scopeData);
  return { bytes, count };
}

export function countNonActiveVersionsInScope(scopeData: unknown): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  const encoder = new TextEncoder();

  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!isRecord(node)) return;
    if (Array.isArray(node.versions) && node.versions.length > 1) {
      const active = findActiveVersion(node);
      for (const ver of node.versions) {
        if (ver === active) continue;
        count += 1;
        bytes += encoder.encode(JSON.stringify(ver)).byteLength;
      }
      return;
    }
    for (const child of Object.values(node)) walk(child);
  };

  walk(scopeData);
  return { bytes, count };
}

export function keepOnlyActiveVersionsInScope(scopeData: unknown): {
  changed: boolean;
  freedBytes: number;
  removedCount: number;
} {
  let removedCount = 0;
  let freedBytes = 0;
  const encoder = new TextEncoder();

  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!isRecord(node)) return;
    if (Array.isArray(node.versions) && node.versions.length > 1) {
      const active = findActiveVersion(node);
      if (active) {
        const hasExplicitFavorite = node.versions.some(ver => isRecord(ver) && typeof ver.favorite === 'boolean');
        for (const ver of node.versions) {
          if (ver === active) continue;
          removedCount += 1;
          freedBytes += encoder.encode(JSON.stringify(ver)).byteLength;
        }
        if (!hasExplicitFavorite && node.favorite === true) {
          active.favorite = true;
        }
        node.versions = [active];
        if (typeof active.id === 'string') node.activeVersionId = active.id;
        if (typeof active.content === 'string') node.content = active.content;
        if (typeof node.favorite === 'boolean') node.favorite = Boolean(active.favorite);
        if (Array.isArray(active.replies)) node.replies = structuredClone(active.replies);
        if (isRecord(active.generationRecord)) {
          node.generationRecord = structuredClone(active.generationRecord);
          if (Array.isArray(node.generationRecords)) {
            node.generationRecords = [structuredClone(active.generationRecord)];
          }
        }
      }
      return;
    }
    for (const child of Object.values(node)) walk(child);
  };

  walk(scopeData);
  return { changed: removedCount > 0, freedBytes, removedCount };
}
