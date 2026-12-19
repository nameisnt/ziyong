import { areChatScopeKeysEquivalent, getCurrentChatScopeKey, useChatScopedDomain } from '@/store/chatScoped';
import type { PhoneAppResetContext } from '@/core/appRegistry';
import { getOptionalGlobalFunction, onTavernEvent } from '@/util/runtime';
import { validateInplace } from '@/util/zod';

export const worldSlotsField = 'sillytavern_phone_world_slots';
export const WORLD_SLOTS_BOOK_NAME = '当前聊天';

export const WorldSlotPositionSchema = z.enum([
  'before_character_definition',
  'after_character_definition',
  'before_example_messages',
  'after_example_messages',
  'before_author_note',
  'after_author_note',
  'at_depth',
]);
export type WorldSlotPosition = z.infer<typeof WorldSlotPositionSchema>;
export const WorldSlotRoleSchema = z.enum(['system', 'user', 'assistant']);
export type WorldSlotRole = z.infer<typeof WorldSlotRoleSchema>;
export const WorldSlotLogicSchema = z.enum(['and_any', 'and_all', 'not_all', 'not_any']);
export type WorldSlotLogic = z.infer<typeof WorldSlotLogicSchema>;
export const WorldSlotStrategyTypeSchema = z.enum(['constant', 'selective']);
export type WorldSlotStrategyType = z.infer<typeof WorldSlotStrategyTypeSchema>;

const WorldSlotDataSchema = z.object({
  id: z.string(),
  title: z.string(),
  strategyType: WorldSlotStrategyTypeSchema,
  keys: z.array(z.string()).default([]),
  secondaryKeys: z.array(z.string()).default([]),
  selectiveLogic: WorldSlotLogicSchema.default('and_any'),
  content: z.string().default(''),
  enabled: z.boolean().default(true),
  position: WorldSlotPositionSchema.default('before_character_definition'),
  insertionOrder: z.number().int().default(100),
  depth: z.number().int().min(0).max(10000).default(4),
  role: WorldSlotRoleSchema.default('system'),
  probability: z.number().int().min(0).max(100).default(100),
  excludeRecursion: z.boolean().default(false),
  preventRecursion: z.boolean().default(false),
  sticky: z.number().int().min(1).max(10000).nullable().default(null),
  cooldown: z.number().int().min(1).max(10000).nullable().default(null),
  delay: z.number().int().min(1).max(10000).nullable().default(null),
  worldEntryId: z.number().int().nonnegative().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export const WorldSlotSchema = z.preprocess(value => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || 'strategyType' in value) return value;
  const raw = value as Record<string, unknown>;
  const keys = Array.isArray(raw.keys) ? raw.keys : [];
  return { ...raw, strategyType: keys.length ? 'selective' : 'constant' };
}, WorldSlotDataSchema);
export type WorldSlot = z.infer<typeof WorldSlotSchema>;

type WorldSlotEditableFields = Pick<
  WorldSlot,
  | 'content'
  | 'cooldown'
  | 'delay'
  | 'depth'
  | 'enabled'
  | 'excludeRecursion'
  | 'insertionOrder'
  | 'keys'
  | 'position'
  | 'preventRecursion'
  | 'probability'
  | 'role'
  | 'secondaryKeys'
  | 'selectiveLogic'
  | 'sticky'
  | 'strategyType'
  | 'title'
>;

export type WorldSlotCreateInput = Partial<WorldSlotEditableFields>;
export type WorldSlotUpdateInput = WorldSlotEditableFields;

export const WorldSlotsScopeDataSchema = z.object({
  slots: z.array(WorldSlotSchema).default([]),
});
export type WorldSlotsScopeData = z.infer<typeof WorldSlotsScopeDataSchema>;

export const worldSlotPositionOptions: Array<{ id: WorldSlotPosition; label: string }> = [
  { id: 'before_character_definition', label: '角色定义前' },
  { id: 'after_character_definition', label: '角色定义后' },
  { id: 'before_example_messages', label: '示例消息前' },
  { id: 'after_example_messages', label: '示例消息后' },
  { id: 'before_author_note', label: '作者注释前' },
  { id: 'after_author_note', label: '作者注释后' },
  { id: 'at_depth', label: '指定深度' },
];

export const worldSlotRoleOptions: Array<{ id: WorldSlotRole; label: string }> = [
  { id: 'system', label: '系统' },
  { id: 'user', label: '用户' },
  { id: 'assistant', label: '助手' },
];

export const worldSlotLogicOptions: Array<{ id: WorldSlotLogic; label: string }> = [
  { id: 'and_any', label: '满足任一' },
  { id: 'and_all', label: '满足全部' },
  { id: 'not_all', label: '非全部满足' },
  { id: 'not_any', label: '全部不满足' },
];

type WorldBookEntry = Record<string, unknown> & {
  uid?: number;
  key?: string[];
  keysecondary?: string[];
  comment?: string;
  content?: string;
  disable?: boolean;
  extensions?: Record<string, unknown>;
  id?: number;
  sillytavernPhoneSlotId?: string;
};

export type WorldSlotsSyncStatus = 'error' | 'idle' | 'synced' | 'syncing';

export interface WorldSlotsSyncResult {
  bookName: string;
  created: number;
  foreignRemoved: number;
  imported: number;
  removed: number;
  skipped: boolean;
  total: number;
  updated: number;
}

function nowIso() {
  return new Date().toISOString();
}

function createId(prefix: string) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function cleanList(items: string[]) {
  return [...new Set(items.map(item => item.trim()).filter(Boolean))];
}

export function getWorldSlotPositionLabel(position: WorldSlotPosition) {
  return worldSlotPositionOptions.find(option => option.id === position)?.label || '角色定义前';
}

function getEntrySlotId(entry: WorldBookEntry) {
  if (typeof entry.sillytavernPhoneSlotId === 'string' && entry.sillytavernPhoneSlotId.trim()) {
    return entry.sillytavernPhoneSlotId.trim();
  }
  const extensionId = entry.extensions?.sillytavernPhoneSlotId;
  if (typeof extensionId === 'string' && extensionId.trim()) return extensionId.trim();
  // Legacy entries may identify their slot only through the visible name.
  const comment = typeof entry.comment === 'string' ? entry.comment : '';
  const match = comment.match(/\[sillytavern_phone_world_slot:([^\]]+)\]/);
  return match?.[1] || '';
}

const worldInfoPositionBySlot: Record<WorldSlotPosition, number> = {
  before_character_definition: 0,
  after_character_definition: 1,
  before_author_note: 2,
  after_author_note: 3,
  at_depth: 4,
  before_example_messages: 5,
  after_example_messages: 6,
};

const worldInfoRoleBySlot: Record<WorldSlotRole, number> = {
  system: 0,
  user: 1,
  assistant: 2,
};

const worldInfoLogicBySlot: Record<WorldSlotLogic, number> = {
  and_any: 0,
  not_all: 1,
  not_any: 2,
  and_all: 3,
};

function createWorldEntry(slot: WorldSlot, entryId: number): WorldBookEntry {
  const selective = slot.strategyType === 'selective';
  return {
    uid: entryId,
    key: slot.keys,
    keysecondary: slot.secondaryKeys,
    comment: slot.title,
    content: slot.content.trim(),
    constant: !selective,
    vectorized: false,
    selective,
    selectiveLogic: worldInfoLogicBySlot[slot.selectiveLogic],
    addMemo: true,
    order: slot.insertionOrder,
    position: worldInfoPositionBySlot[slot.position],
    disable: !slot.enabled,
    ignoreBudget: false,
    excludeRecursion: slot.excludeRecursion,
    preventRecursion: slot.preventRecursion,
    delayUntilRecursion: 0,
    displayIndex: entryId,
    probability: slot.probability,
    useProbability: true,
    depth: slot.depth,
    outletName: '',
    group: '',
    groupOverride: false,
    groupWeight: 100,
    scanDepth: null,
    caseSensitive: null,
    matchWholeWords: null,
    useGroupScoring: null,
    automationId: '',
    role: worldInfoRoleBySlot[slot.role],
    sticky: slot.sticky,
    cooldown: slot.cooldown,
    delay: slot.delay,
    triggers: [],
    sillytavernPhoneSlotId: slot.id,
  };
}

function nextEntryId(entries: Record<string, WorldBookEntry>) {
  const ids = Object.keys(entries)
    .map(key => Number(key))
    .filter(value => Number.isFinite(value) && value >= 0);
  return ids.length ? Math.max(...ids) + 1 : 0;
}

function readOptionalTiming(value: unknown): number | null {
  // 酒馆把「关闭」存成 0，而槽位字段只接受 1 以上或 null，否则校验失败会让整份作用域数据都写不进去。
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 1 ? Math.trunc(numeric) : null;
}

function readSlotFields(entry: WorldBookEntry): WorldSlotEditableFields {
  return {
    title: String(entry.comment ?? ''),
    content: String(entry.content ?? ''),
    enabled: !entry.disable,
    strategyType: entry.constant ? 'constant' : 'selective',
    keys: entry.key ?? [],
    secondaryKeys: entry.keysecondary ?? [],
    selectiveLogic: worldSlotLogicOptions[Number(entry.selectiveLogic ?? 0)]?.id ?? 'and_any',
    position: (Object.entries(worldInfoPositionBySlot).find(([, value]) => value === entry.position)?.[0] ??
      'before_character_definition') as WorldSlotPosition,
    role: worldSlotRoleOptions[Number(entry.role ?? 0)]?.id ?? 'system',
    insertionOrder: Number(entry.order ?? 100),
    depth: Number(entry.depth ?? 4),
    probability: Number(entry.probability ?? 100),
    excludeRecursion: Boolean(entry.excludeRecursion),
    preventRecursion: Boolean(entry.preventRecursion),
    sticky: readOptionalTiming(entry.sticky),
    cooldown: readOptionalTiming(entry.cooldown),
    delay: readOptionalTiming(entry.delay),
  };
}

export const useWorldSlotsStore = defineStore('world-slots', () => {
  const {
    data,
    inheritScope: inheritScopedData,
    loading,
    rehydrateFromSettings: rehydrateScopedData,
    resetCurrentScope: resetScopedData,
    scopeKey,
    switchScope: switchScopedData,
  } = useChatScopedDomain({
    field: worldSlotsField,
    schema: WorldSlotsScopeDataSchema,
    createDefault: () => validateInplace(WorldSlotsScopeDataSchema, {}),
  });
  const syncError = ref('');
  const syncStatus = ref<WorldSlotsSyncStatus>('idle');
  const lastSyncedAt = ref('');
  let autoSyncStarted = false;
  let autoSyncTimer: ReturnType<typeof window.setTimeout> | null = null;
  let syncRequestId = 0;
  let scopeSyncSequence = 0;
  let syncTail: Promise<void> = Promise.resolve();
  let writtenScope = '';
  let writingBook: unknown = null;
  const pendingFields = new Map<string, WorldSlotEditableFields>();
  // 用户主动删除的槽位：这些条目属于本次操作，和「其它聊天留下的条目」不同，必须一起删掉。
  const removedSlotIds = new Set<string>();
  const conflicts = ref<string[]>([]);
  let worldbookSubscription: ReturnType<typeof onTavernEvent> | null = null;
  onScopeDispose(() => worldbookSubscription?.stop());
  const pendingKey = (id: string) => `${scopeKey.value}\n${id}`;

  function markPending(slot: WorldSlot) {
    if (!pendingFields.has(pendingKey(slot.id))) {
      pendingFields.set(pendingKey(slot.id), readSlotFields(createWorldEntry(slot, slot.worldEntryId ?? 0)));
    }
  }

  async function readWorldbookChanges(targetScope = scopeKey.value) {
    const load =
      getOptionalGlobalFunction<(name: string) => Promise<{ entries?: Record<string, WorldBookEntry> }>>(
        'loadWorldInfo',
      );
    if (!load || !isCurrentChatScope.value) return;
    const book = await load(WORLD_SLOTS_BOOK_NAME);
    if (scopeKey.value !== targetScope || !isCurrentChatScope.value) return;
    const entries = book?.entries ?? {};
    // 共享世界里可能残留其它聊天的条目：按标记逐个跳过，不能因此放弃整本书的更新。
    for (const slot of data.value.slots) {
      if (slot.worldEntryId == null) continue;
      const entry = entries[String(slot.worldEntryId)];
      if (!entry || (getEntrySlotId(entry) && getEntrySlotId(entry) !== slot.id)) continue;
      if (writtenScope !== targetScope && getEntrySlotId(entry) !== slot.id) continue;
      const incoming = readSlotFields(entry);
      const local = readSlotFields(createWorldEntry(slot, slot.worldEntryId));
      const base = pendingFields.get(pendingKey(slot.id));
      if (_.isEqual(local, incoming)) {
        pendingFields.delete(pendingKey(slot.id));
        conflicts.value = conflicts.value.filter(id => id !== slot.id);
        continue;
      }
      if (base) {
        if (!_.isEqual(base, incoming) && !conflicts.value.includes(slot.id)) {
          conflicts.value.push(slot.id);
          toastr.warning(`槽位“${slot.title}”与世界书均有修改，请在世界书槽位中选择保留内容。`);
        }
        continue;
      }
      Object.assign(slot, klona(incoming), { updatedAt: nowIso() });
    }
  }

  function waitForScopeLoaded(targetScopeKey: string) {
    if (!loading.value || scopeKey.value !== targetScopeKey) return Promise.resolve();
    return new Promise<void>(resolve => {
      let settled = false;
      let timer: ReturnType<typeof window.setTimeout> | null = null;
      let stopWatch: (() => void) | null = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (timer !== null) window.clearTimeout(timer);
        stopWatch?.();
        resolve();
      };
      stopWatch = watch(
        () => [loading.value, scopeKey.value] as const,
        ([isLoading, currentKey]) => {
          if (!isLoading || currentKey !== targetScopeKey) finish();
        },
      );
      timer = window.setTimeout(finish, 5000);
      if (!loading.value || scopeKey.value !== targetScopeKey) finish();
    });
  }

  function hasUnadoptedWorldbookEntry(book: unknown) {
    if (!book || typeof book !== 'object') return false;
    const entries = (book as { entries?: Record<string, WorldBookEntry> }).entries;
    if (!entries || typeof entries !== 'object') return false;
    const boundEntryIds = new Set(
      data.value.slots.map(slot => slot.worldEntryId).filter((id): id is number => id != null),
    );
    return Object.entries(entries).some(([key, entry]) => {
      if (!entry || typeof entry !== 'object') return false;
      const entryId = Number(key);
      if (!Number.isFinite(entryId) || boundEntryIds.has(entryId) || getEntrySlotId(entry)) return false;
      const fields = readSlotFields(entry);
      return !data.value.slots.some(slot => _.isEqual(readSlotFields(createWorldEntry(slot, 0)), fields));
    });
  }

  function refreshFromWorldbook() {
    const targetScope = scopeKey.value;
    const task = syncTail.then(async () => {
      await waitForScopeLoaded(targetScope);
      await readWorldbookChanges(targetScope);
    });
    syncTail = task.catch(() => {});
    return task;
  }

  async function resolveConflict(slotId: string, source: 'slot' | 'worldbook') {
    if (!conflicts.value.includes(slotId) || !isCurrentChatScope.value) return;
    const targetScope = scopeKey.value;
    const task = syncTail.then(async () => {
      const load =
        getOptionalGlobalFunction<(name: string) => Promise<{ entries: Record<string, WorldBookEntry> }>>(
          'loadWorldInfo',
        );
      const slot = getSlot(slotId);
      if (!load || !slot || slot.worldEntryId == null) return;
      const book = await load(WORLD_SLOTS_BOOK_NAME);
      if (scopeKey.value !== targetScope || !isCurrentChatScope.value) return;
      const entry = book?.entries?.[String(slot.worldEntryId)];
      if (!entry || (getEntrySlotId(entry) && getEntrySlotId(entry) !== slotId)) {
        throw new Error('绑定条目已不存在或归属已改变，请重新检查世界书');
      }
      if (source === 'slot') pendingFields.set(pendingKey(slotId), readSlotFields(entry));
      else {
        Object.assign(slot, klona(readSlotFields(entry)), { updatedAt: nowIso() });
        pendingFields.delete(pendingKey(slotId));
      }
      conflicts.value = conflicts.value.filter(id => id !== slotId);
      if (!conflicts.value.length) {
        syncError.value = '';
        syncStatus.value = 'idle';
      }
    });
    syncTail = task.catch(() => {});
    await task;
    if (scopeKey.value === targetScope && source === 'slot') await syncToWorldBook();
  }

  const slots = computed(() =>
    [...data.value.slots].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
  );
  const isCurrentChatScope = computed(() => areChatScopeKeysEquivalent(scopeKey.value, getCurrentChatScopeKey()));

  function getSlot(slotId: string) {
    return data.value.slots.find(slot => slot.id === slotId) ?? null;
  }

  function buildSlot(input: WorldSlotCreateInput, timestamp: string): WorldSlot {
    return {
      id: createId('world_slot'),
      title: input.title?.trim() || '未命名槽位',
      strategyType: input.strategyType ?? 'constant',
      keys: cleanList(input.keys ?? []),
      secondaryKeys: cleanList(input.secondaryKeys ?? []),
      selectiveLogic: input.selectiveLogic ?? 'and_any',
      content: input.content?.trim() || '',
      enabled: input.enabled ?? true,
      position: input.position ?? 'before_character_definition',
      insertionOrder: input.insertionOrder ?? 100,
      depth: input.depth ?? 4,
      role: input.role ?? 'system',
      probability: input.probability ?? 100,
      excludeRecursion: input.excludeRecursion ?? false,
      preventRecursion: input.preventRecursion ?? false,
      sticky: input.sticky ?? null,
      cooldown: input.cooldown ?? null,
      delay: input.delay ?? null,
      worldEntryId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  }

  function createSlots(inputs: WorldSlotCreateInput[]) {
    if (!inputs.length) return [];
    const timestamp = nowIso();
    const createdSlots = inputs.map(input => buildSlot(input, timestamp));
    data.value.slots = [...createdSlots, ...data.value.slots];
    queueAutoSync();
    return createdSlots;
  }

  function createSlot(input: WorldSlotCreateInput) {
    return createSlots([input])[0]!;
  }

  function updateSlot(slotId: string, input: WorldSlotUpdateInput) {
    const slot = getSlot(slotId);
    if (!slot) return null;
    markPending(slot);
    slot.title = input.title.trim() || slot.title;
    slot.strategyType = input.strategyType;
    slot.keys = cleanList(input.keys);
    slot.secondaryKeys = cleanList(input.secondaryKeys);
    slot.selectiveLogic = input.selectiveLogic;
    slot.content = input.content.trim();
    slot.enabled = input.enabled;
    slot.position = input.position;
    slot.insertionOrder = input.insertionOrder;
    slot.depth = input.depth;
    slot.role = input.role;
    slot.probability = input.probability;
    slot.excludeRecursion = input.excludeRecursion;
    slot.preventRecursion = input.preventRecursion;
    slot.sticky = input.sticky;
    slot.cooldown = input.cooldown;
    slot.delay = input.delay;
    slot.updatedAt = nowIso();
    queueAutoSync();
    return slot;
  }

  function setSlotEnabled(slotId: string, enabled: boolean) {
    const slot = getSlot(slotId);
    if (!slot || slot.enabled === enabled) return slot;
    markPending(slot);
    slot.enabled = enabled;
    slot.updatedAt = nowIso();
    queueAutoSync();
    return slot;
  }

  function deleteSlot(slotId: string) {
    removedSlotIds.add(slotId);
    data.value.slots = data.value.slots.filter(slot => slot.id !== slotId);
    queueAutoSync();
  }

  function isRequestCurrent(requestId: number, targetScopeKey: string) {
    return (
      requestId === syncRequestId &&
      areChatScopeKeysEquivalent(scopeKey.value, targetScopeKey) &&
      areChatScopeKeysEquivalent(targetScopeKey, getCurrentChatScopeKey())
    );
  }

  function skippedResult(): WorldSlotsSyncResult {
    return {
      bookName: WORLD_SLOTS_BOOK_NAME,
      created: 0,
      foreignRemoved: 0,
      imported: 0,
      removed: 0,
      skipped: true,
      total: data.value.slots.length,
      updated: 0,
    };
  }

  async function performSync(requestId: number, targetScopeKey: string): Promise<WorldSlotsSyncResult> {
    if (!isRequestCurrent(requestId, targetScopeKey)) return skippedResult();

    const bookName = WORLD_SLOTS_BOOK_NAME;
    const loadWorldInfo = getOptionalGlobalFunction<(name: string) => Promise<unknown | null>>('loadWorldInfo');
    const saveWorldInfo =
      getOptionalGlobalFunction<(name: string, data: unknown, immediately?: boolean) => Promise<void>>('saveWorldInfo');
    const getGlobalWorldbookNames = getOptionalGlobalFunction<() => string[]>('getGlobalWorldbookNames');
    const rebindGlobalWorldbooks =
      getOptionalGlobalFunction<(worldbookNames: string[]) => Promise<void>>('rebindGlobalWorldbooks');
    const updateWorldInfoList = getOptionalGlobalFunction<() => Promise<void>>('updateWorldInfoList');
    const reloadWorldInfoEditor =
      getOptionalGlobalFunction<(file: string, loadIfNotSelected?: boolean) => void>('reloadWorldInfoEditor');
    if (!loadWorldInfo || !saveWorldInfo || !getGlobalWorldbookNames || !rebindGlobalWorldbooks) {
      throw new Error('当前酒馆环境没有开放完整的世界书读写 API');
    }

    const slotSnapshot = klona(data.value.slots);

    const loaded = await loadWorldInfo(bookName);
    if (!isRequestCurrent(requestId, targetScopeKey)) return skippedResult();
    const book =
      loaded && typeof loaded === 'object'
        ? (klona(loaded) as { entries?: Record<string, WorldBookEntry>; name?: string })
        : { entries: {}, name: bookName };
    const entries = book.entries && typeof book.entries === 'object' ? book.entries : {};
    const originalEntries = klona(entries);
    const originalName = book.name;
    const entryIdBySlot = new Map<string, number>();
    const currentSlotIds = new Set(slotSnapshot.map(slot => slot.id));
    const retainedSlotIds = new Set<string>();
    let removed = 0;
    let foreignRemoved = 0;

    Object.entries(entries).forEach(([key, entry]) => {
      if (!entry || typeof entry !== 'object') return;
      const slotId = getEntrySlotId(entry);
      if (!slotId) return;
      if (!currentSlotIds.has(slotId)) {
        if (removedSlotIds.has(slotId)) {
          delete entries[key];
          removed += 1;
          return;
        }
        // 《当前聊天》只镜像当前聊天的槽位：其它聊天的槽位数据存在各自的作用域设置里，
        // 这里删掉它们的条目，切回那个聊天时会自动重新写入，避免条目越积越多、互相干扰。
        delete entries[key];
        foreignRemoved += 1;
        return;
      }
      if (retainedSlotIds.has(slotId)) {
        delete entries[key];
        removed += 1;
        return;
      }
      const numericId = Number(key);
      if (Number.isFinite(numericId)) {
        entryIdBySlot.set(slotId, numericId);
        retainedSlotIds.add(slotId);
      }
    });

    const claimedEntryIds = new Set(entryIdBySlot.values());
    slotSnapshot.forEach(slot => {
      if (entryIdBySlot.has(slot.id) || slot.worldEntryId == null) return;
      const entry = entries[String(slot.worldEntryId)];
      // Editors may strip the custom marker while retaining the bound entry ID.
      if (!entry || getEntrySlotId(entry) || claimedEntryIds.has(slot.worldEntryId)) return;
      entryIdBySlot.set(slot.id, slot.worldEntryId);
      claimedEntryIds.add(slot.worldEntryId);
    });

    const importTimestamp = nowIso();
    const importedSlotIds = new Set<string>();
    Object.entries(entries).forEach(([key, entry]) => {
      if (!entry || typeof entry !== 'object') return;
      const entryId = Number(key);
      if (!Number.isFinite(entryId) || claimedEntryIds.has(entryId) || getEntrySlotId(entry)) return;
      const fields = readSlotFields(entry);
      // 编辑器里新建的条目没有插件标记，同步时收进槽位；内容完全相同的副本视为重复条目略过。
      const duplicate = data.value.slots.some(slot =>
        _.isEqual(readSlotFields(createWorldEntry(slot, 0)), fields),
      );
      if (duplicate) return;
      const slot = buildSlot(fields, importTimestamp);
      slotSnapshot.push(slot);
      data.value.slots.push(slot);
      // 原地接管这条世界书条目，避免再写出一份重复内容。
      entryIdBySlot.set(slot.id, entryId);
      claimedEntryIds.add(entryId);
      importedSlotIds.add(slot.id);
    });

    let created = 0;
    let updated = 0;
    slotSnapshot.forEach(slot => {
      const existingId = entryIdBySlot.get(slot.id);
      // Do not reuse an ID removed from the previous chat in this synchronization.
      const entryId = typeof existingId === 'number' ? existingId : nextEntryId({ ...originalEntries, ...entries });
      const nextEntry = createWorldEntry(slot, entryId);
      if (typeof existingId === 'number') {
        if (importedSlotIds.has(slot.id)) created += 1;
        else if (!_.isEqual(entries[String(entryId)], nextEntry)) updated += 1;
      } else {
        created += 1;
      }
      entries[String(entryId)] = nextEntry;
    });

    if (!isRequestCurrent(requestId, targetScopeKey)) return skippedResult();
    book.name = book.name || bookName;
    book.entries = entries;
    const bookChanged = !loaded || originalName !== book.name || !_.isEqual(originalEntries, entries);
    if (bookChanged) {
      writingBook = book;
      try {
        await saveWorldInfo(bookName, book, true);
      } finally {
        writingBook = null;
      }
      await updateWorldInfoList?.();
    }
    if (!isRequestCurrent(requestId, targetScopeKey)) return skippedResult();

    const globalNames = cleanList(getGlobalWorldbookNames());
    const bindingChanged = !globalNames.includes(bookName);
    if (bindingChanged) {
      await rebindGlobalWorldbooks([...globalNames, bookName]);
    }
    if (bookChanged || bindingChanged) reloadWorldInfoEditor?.(bookName, false);

    if (isRequestCurrent(requestId, targetScopeKey)) {
      const syncedEntryIds = new Map<string, number>();
      Object.entries(entries).forEach(([key, entry]) => {
        if (!entry || typeof entry !== 'object') return;
        const slotId = getEntrySlotId(entry);
        const entryId = Number(key);
        if (slotId && Number.isFinite(entryId)) syncedEntryIds.set(slotId, entryId);
      });
      data.value.slots.forEach(slot => {
        slot.worldEntryId = syncedEntryIds.get(slot.id) ?? null;
        const sent = slotSnapshot.find(item => item.id === slot.id);
        if (sent && _.isEqual(readSlotFields(createWorldEntry(slot, 0)), readSlotFields(createWorldEntry(sent, 0)))) {
          pendingFields.delete(pendingKey(slot.id));
        } else if (sent) {
          pendingFields.set(pendingKey(slot.id), readSlotFields(createWorldEntry(sent, 0)));
        }
      });
      writtenScope = targetScopeKey;
      removedSlotIds.clear();
    }

    return {
      bookName,
      created,
      foreignRemoved,
      imported: importedSlotIds.size,
      removed,
      skipped: !isRequestCurrent(requestId, targetScopeKey),
      total: slotSnapshot.length,
      updated,
    };
  }

  function syncToWorldBook(): Promise<WorldSlotsSyncResult> {
    if (!isCurrentChatScope.value) return Promise.resolve(skippedResult());

    const requestId = ++syncRequestId;
    const targetScopeKey = scopeKey.value;
    syncError.value = '';
    syncStatus.value = 'syncing';

    const task = syncTail.then(async () => {
      await waitForScopeLoaded(targetScopeKey);
      if (!isRequestCurrent(requestId, targetScopeKey)) return skippedResult();
      await readWorldbookChanges(targetScopeKey);
      if (conflicts.value.length) throw new Error('槽位与世界书内容冲突，请先选择保留内容');
      return performSync(requestId, targetScopeKey);
    });
    syncTail = task.then(
      () => undefined,
      () => undefined,
    );
    return task.then(
      result => {
        if (requestId === syncRequestId) {
          syncStatus.value = result.skipped ? 'idle' : 'synced';
          if (!result.skipped) lastSyncedAt.value = nowIso();
        }
        return result;
      },
      error => {
        if (requestId === syncRequestId) {
          syncError.value = error instanceof Error ? error.message : '同步失败';
          syncStatus.value = 'error';
        }
        throw error;
      },
    );
  }

  async function autoSyncToWorldBook() {
    try {
      return await syncToWorldBook();
    } catch (error) {
      // 自动同步是后台动作，失败只记录日志并让槽位继续用本地数据，不打断用户操作。
      console.error('[功能性阅读器] 世界书槽位自动同步失败', error);
      return null;
    }
  }

  function queueAutoSync() {
    if (!autoSyncStarted || !isCurrentChatScope.value) return;
    if (autoSyncTimer !== null) window.clearTimeout(autoSyncTimer);
    autoSyncTimer = window.setTimeout(() => {
      autoSyncTimer = null;
      void autoSyncToWorldBook();
    }, 250);
  }

  function startAutoSync() {
    if (autoSyncStarted) return;
    autoSyncStarted = true;
    worldbookSubscription = onTavernEvent('WORLDINFO_UPDATED', (name, book) => {
      if (name !== WORLD_SLOTS_BOOK_NAME || book === writingBook) return;
      void refreshFromWorldbook()
        .then(() => {
          if (hasUnadoptedWorldbookEntry(book)) queueAutoSync();
        })
        .catch(error => {
          syncError.value = error instanceof Error ? error.message : String(error);
          syncStatus.value = 'error';
        });
    });
    void syncScopeWithRetry(scopeKey.value);
  }

  function waitForWorldbookRuntime(delayMs: number) {
    return new Promise<void>(resolve => window.setTimeout(resolve, delayMs));
  }

  async function syncScopeWithRetry(targetScopeKey: string) {
    if (!autoSyncStarted || !areChatScopeKeysEquivalent(targetScopeKey, getCurrentChatScopeKey())) return;
    const sequence = ++scopeSyncSequence;
    syncRequestId += 1;
    if (autoSyncTimer !== null) {
      window.clearTimeout(autoSyncTimer);
      autoSyncTimer = null;
    }
    syncStatus.value = 'idle';
    syncError.value = '';

    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await waitForWorldbookRuntime(attempt === 0 ? 900 : 700);
      if (
        sequence !== scopeSyncSequence ||
        !areChatScopeKeysEquivalent(scopeKey.value, targetScopeKey) ||
        !areChatScopeKeysEquivalent(targetScopeKey, getCurrentChatScopeKey())
      ) {
        return;
      }
      try {
        const result = await syncToWorldBook();
        if (!result.skipped) return;
      } catch (error) {
        lastError = error;
      }
    }

    if (sequence !== scopeSyncSequence || !lastError) return;
    const message = lastError instanceof Error ? lastError.message : '世界书运行时尚未就绪';
    console.error('[功能性阅读器] 当前聊天的世界书槽位未自动同步', lastError);
    toastr.warning(`当前聊天的世界书槽位未自动同步：${message}`);
  }

  function rehydrateFromSettings() {
    rehydrateScopedData();
    queueAutoSync();
  }

  async function captureExternalResetSnapshot() {
    const loadWorldInfo = getOptionalGlobalFunction<(name: string) => Promise<unknown | null>>('loadWorldInfo');
    const getGlobalWorldbookNames = getOptionalGlobalFunction<() => string[]>('getGlobalWorldbookNames');
    if (!loadWorldInfo || !getGlobalWorldbookNames) {
      throw new Error('当前酒馆环境没有开放世界书重置快照 API');
    }
    const book = await loadWorldInfo(WORLD_SLOTS_BOOK_NAME);
    if (!book || typeof book !== 'object') return null;
    return {
      book: klona(book),
      globalNames: cleanList(getGlobalWorldbookNames()),
    };
  }

  async function restoreExternalResetSnapshot(snapshot: { book: unknown; globalNames: string[] }) {
    const saveWorldInfo =
      getOptionalGlobalFunction<(name: string, data: unknown, immediately?: boolean) => Promise<void>>('saveWorldInfo');
    const rebindGlobalWorldbooks =
      getOptionalGlobalFunction<(worldbookNames: string[]) => Promise<void>>('rebindGlobalWorldbooks');
    const updateWorldInfoList = getOptionalGlobalFunction<() => Promise<void>>('updateWorldInfoList');
    const reloadWorldInfoEditor =
      getOptionalGlobalFunction<(file: string, loadIfNotSelected?: boolean) => void>('reloadWorldInfoEditor');
    if (!saveWorldInfo || !rebindGlobalWorldbooks) {
      throw new Error('当前酒馆环境没有开放世界书重置恢复 API');
    }
    await saveWorldInfo(WORLD_SLOTS_BOOK_NAME, klona(snapshot.book), true);
    await rebindGlobalWorldbooks(snapshot.globalNames);
    await updateWorldInfoList?.();
    reloadWorldInfoEditor?.(WORLD_SLOTS_BOOK_NAME, false);
  }

  async function resetCurrentScope(transaction?: PhoneAppResetContext) {
    if (!transaction) {
      resetScopedData();
      queueAutoSync();
      return;
    }

    const shouldSyncExternal = autoSyncStarted && isCurrentChatScope.value;
    const externalSnapshot = shouldSyncExternal ? await captureExternalResetSnapshot() : null;
    if (externalSnapshot) {
      transaction.addRollback(() => restoreExternalResetSnapshot(externalSnapshot));
    }
    resetScopedData();
    if (externalSnapshot) await syncToWorldBook();
  }

  async function switchScope(nextScopeKey: string) {
    if (scopeKey.value !== nextScopeKey) conflicts.value = [];
    switchScopedData(nextScopeKey);
    await syncScopeWithRetry(scopeKey.value);
  }

  function inheritScope(source: string, target: string) {
    return inheritScopedData(source, target, scope => ({
      slots: scope.slots.map(slot => ({
        ...slot,
        id: createId('world_slot'),
        worldEntryId: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })),
    }));
  }

  return {
    inheritScope,
    conflicts,
    refreshFromWorldbook,
    resolveConflict,
    autoSyncToWorldBook,
    createSlot,
    createSlots,
    data,
    deleteSlot,
    getSlot,
    isCurrentChatScope,
    lastSyncedAt,
    rehydrateFromSettings,
    resetCurrentScope,
    scopeKey,
    setSlotEnabled,
    slots,
    startAutoSync,
    switchScope,
    syncError,
    syncStatus,
    syncToWorldBook,
    updateSlot,
  };
});
