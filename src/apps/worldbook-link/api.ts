import { getOptionalGlobalFunction, getOptionalGlobalValue } from '@/util/runtime';

export type WorldbookCategoryId = 'global' | 'character' | 'additional' | 'chat' | 'other';

export interface CurrentWorldbookGroups {
  additional: string[];
  character: string[];
  chat: string[];
  global: string[];
  globalDisabled: string[];
  globalEnabled: string[];
  other: string[];
}

export interface WorldbookEntryDraft {
  content: string;
  name: string;
  order?: number;
  position?: WorldbookEntry['position']['type'];
}

interface RuntimeCharacter {
  avatar?: string;
  data?: {
    character_book?: { name?: string };
    extensions?: { world?: string };
    name?: string;
  };
  name?: string;
}

function requiredFunction<T extends (...args: never[]) => unknown>(name: string): T {
  const fn = getOptionalGlobalFunction<T>(name);
  if (!fn) throw new Error(`当前酒馆环境没有开放 ${name} 接口`);
  return fn;
}

function uniqueNames(names: Array<null | string | undefined>) {
  return [...new Set(names.map(name => name?.trim()).filter((name): name is string => Boolean(name)))];
}

function normalizedWorldbookName(name: string) {
  return name.trim().normalize('NFC');
}

function describeError(caughtError: unknown) {
  return caughtError instanceof Error ? caughtError.message : String(caughtError);
}

type RawWorldbookEntry = Record<string, unknown> & {
  comment?: unknown;
  content?: unknown;
  disable?: unknown;
  id?: unknown;
  uid?: unknown;
};

type RawWorldbook = Record<string, unknown> & {
  entries?: unknown;
};

function numberOr(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function nullablePositiveNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function stringList(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map(item => String(item ?? '').trim()).filter(Boolean);
}

function rawEntryUid(entry: RawWorldbookEntry, fallbackKey: string) {
  const candidates = [entry.uid, entry.id, fallbackKey];
  for (const candidate of candidates) {
    const uid = Number(candidate);
    if (Number.isFinite(uid)) return uid;
  }
  return null;
}

function rawEntryPosition(value: unknown): WorldbookEntry['position']['type'] {
  if (typeof value === 'string') {
    const validPositions: WorldbookEntry['position']['type'][] = [
      'before_character_definition',
      'after_character_definition',
      'before_example_messages',
      'after_example_messages',
      'before_author_note',
      'after_author_note',
      'at_depth',
      'outlet',
    ];
    if (validPositions.includes(value as WorldbookEntry['position']['type'])) {
      return value as WorldbookEntry['position']['type'];
    }
  }
  return (
    (
      {
        0: 'before_character_definition',
        1: 'after_character_definition',
        2: 'before_author_note',
        3: 'after_author_note',
        4: 'at_depth',
        5: 'before_example_messages',
        6: 'after_example_messages',
      } as const
    )[numberOr(value, 0)] || 'before_character_definition'
  );
}

function rawEntryRole(value: unknown): WorldbookEntry['position']['role'] {
  if (value === 'user' || value === 'assistant' || value === 'system') return value;
  return ({ 0: 'system', 1: 'user', 2: 'assistant' } as const)[numberOr(value, 0)] || 'system';
}

function rawEntryLogic(value: unknown): WorldbookEntry['strategy']['keys_secondary']['logic'] {
  if (value === 'and_any' || value === 'and_all' || value === 'not_all' || value === 'not_any') return value;
  return ({ 0: 'and_any', 1: 'not_all', 2: 'not_any', 3: 'and_all' } as const)[numberOr(value, 0)] || 'and_any';
}

function rawEntryStrategy(entry: RawWorldbookEntry): WorldbookEntry['strategy']['type'] {
  if (entry.constant === true) return 'constant';
  if (entry.vectorized === true) return 'vectorized';
  return 'selective';
}

function rawEntryEnabled(entry: RawWorldbookEntry) {
  if (typeof entry.disable === 'boolean') return !entry.disable;
  if (typeof entry.enabled === 'boolean') return entry.enabled;
  return true;
}

function convertRawWorldbookEntries(book: unknown, bookName: string): WorldbookEntry[] {
  if (!book || typeof book !== 'object') {
    throw new Error(`酒馆原始接口没有返回世界书“${bookName}”`);
  }
  const rawEntries = (book as RawWorldbook).entries;
  if (!rawEntries || typeof rawEntries !== 'object') {
    throw new Error(`世界书“${bookName}”的原始 entries 字段格式无效`);
  }
  const pairs = Array.isArray(rawEntries)
    ? rawEntries.map((entry, index) => [String(index), entry] as const)
    : Object.entries(rawEntries);

  const entries = pairs.flatMap(([key, rawEntry]): WorldbookEntry[] => {
    if (!rawEntry || typeof rawEntry !== 'object') return [];
    const entry = rawEntry as RawWorldbookEntry;
    const uid = rawEntryUid(entry, key);
    if (uid === null) return [];
    const primaryKeys = stringList(entry.key);
    const secondaryKeys = stringList(entry.keysecondary);
    const scanDepth = numberOr(entry.scanDepth, 0);
    return [
      {
        uid,
        name: String(entry.comment ?? entry.name ?? ''),
        enabled: rawEntryEnabled(entry),
        strategy: {
          type: rawEntryStrategy(entry),
          keys: primaryKeys,
          keys_secondary: {
            logic: rawEntryLogic(entry.selectiveLogic),
            keys: secondaryKeys,
          },
          scan_depth: scanDepth > 0 ? scanDepth : 'same_as_global',
        },
        position: {
          type: rawEntryPosition(entry.position),
          role: rawEntryRole(entry.role),
          depth: numberOr(entry.depth, 4),
          order: numberOr(entry.order, 100),
        },
        content: String(entry.content ?? ''),
        probability: numberOr(entry.probability, 100),
        recursion: {
          prevent_incoming: entry.excludeRecursion === true,
          prevent_outgoing: entry.preventRecursion === true,
          delay_until: nullablePositiveNumber(entry.delayUntilRecursion),
        },
        effect: {
          sticky: nullablePositiveNumber(entry.sticky),
          cooldown: nullablePositiveNumber(entry.cooldown),
          delay: nullablePositiveNumber(entry.delay),
        },
        extra: { rawWorldbookEntry: entry },
      } satisfies WorldbookEntry,
    ];
  });

  return entries.sort((left, right) => left.position.order - right.position.order || left.uid - right.uid);
}

async function loadRawWorldbook(bookName: string) {
  const loadWorldInfo = getOptionalGlobalFunction<(name: string) => Promise<unknown>>('loadWorldInfo');
  if (!loadWorldInfo) throw new Error('当前酒馆环境没有开放 loadWorldInfo 接口');
  const book = await loadWorldInfo(bookName);
  return { book, entries: convertRawWorldbookEntries(book, bookName) };
}

function normalizeWorldbookEntries(value: unknown, bookName: string): WorldbookEntry[] {
  if (!Array.isArray(value)) {
    throw new Error(`世界书“${bookName}”返回的条目列表格式无效`);
  }

  return value.map((rawEntry, index) => {
    if (!rawEntry || typeof rawEntry !== 'object') {
      throw new Error(`世界书“${bookName}”的第 ${index + 1} 个条目格式无效`);
    }
    const entry = rawEntry as WorldbookEntry;
    const uid = Number(entry.uid);
    if (!Number.isFinite(uid)) {
      throw new Error(`世界书“${bookName}”的第 ${index + 1} 个条目缺少有效 uid`);
    }
    return {
      ...entry,
      content: String(entry.content ?? ''),
      name: String(entry.name ?? ''),
      uid,
    };
  });
}

function normalizeCharacterId(value: null | string | undefined) {
  return String(value || '')
    .replace(/^.*[\\/]/, '')
    .toLocaleLowerCase();
}

function getRuntimeCharacters() {
  const characters = getOptionalGlobalValue<unknown>('characters');
  return Array.isArray(characters) ? (characters as RuntimeCharacter[]) : [];
}

function getEmbeddedWorldbookName(character: RuntimeCharacter) {
  const explicitName = character.data?.character_book?.name?.trim();
  if (explicitName) return explicitName;
  const characterName = character.name?.trim() || character.data?.name?.trim();
  return character.data?.character_book && characterName ? `${characterName}'s Lorebook` : null;
}

function getCharacterWorldbookGroups(
  allWorldbookNames: string[],
  currentPrimary: string | null,
  getCharNames: (characterName: string) => CharWorldbooks,
) {
  const available = new Set(allWorldbookNames);
  const getCharacterNames = getOptionalGlobalFunction<() => string[]>('getCharacterNames');
  const getCurrentId = getOptionalGlobalFunction<() => string | null>('getCurrentCharacterId');
  const getCurrentName = getOptionalGlobalFunction<() => string | null>('getCurrentCharacterName');
  const currentId = normalizeCharacterId(getCurrentId?.());
  const currentName = getCurrentName?.()?.trim() || '';
  const currentNames = uniqueNames([currentPrimary]);
  const otherNames: string[] = [];

  const runtimeCharacters = getRuntimeCharacters();
  for (const character of runtimeCharacters) {
    const characterId = normalizeCharacterId(character.avatar);
    const characterName = character.name?.trim() || character.data?.name?.trim() || '';
    const isCurrent = currentId ? characterId === currentId : Boolean(currentName && characterName === currentName);
    const primary = character.data?.extensions?.world?.trim();
    const embedded = getEmbeddedWorldbookName(character);
    const target = isCurrent ? currentNames : otherNames;
    if (primary && available.has(primary)) target.push(primary);
    if (embedded && available.has(embedded)) target.push(embedded);
  }

  // Public APIs are the stable source for primary bindings. Runtime character data
  // supplements embedded character books and disambiguates duplicate display names.
  const characterNames = uniqueNames(getCharacterNames?.() ?? []);
  for (const characterName of characterNames) {
    if (currentName && characterName === currentName) continue;
    try {
      const primary = getCharNames(characterName).primary;
      if (primary && available.has(primary)) otherNames.push(primary);
    } catch {
      // A single unreadable character should not hide the remaining results.
    }
  }

  const current = uniqueNames(currentNames);
  const currentSet = new Set(current);
  return {
    current,
    other: uniqueNames(otherNames).filter(name => !currentSet.has(name)),
  };
}

export function getCurrentWorldbookGroups(): CurrentWorldbookGroups {
  const getAllNames = requiredFunction<() => string[]>('getWorldbookNames');
  const getGlobalNames = requiredFunction<() => string[]>('getGlobalWorldbookNames');
  const getCharNames = requiredFunction<(characterName: string) => CharWorldbooks>('getCharWorldbookNames');
  const getChatName = requiredFunction<(chatName: 'current') => string | null>('getChatWorldbookName');
  const character = getCharNames('current');
  const allWorldbookNames = uniqueNames(getAllNames());
  const characterGroups = getCharacterWorldbookGroups(allWorldbookNames, character.primary, getCharNames);
  const additional = uniqueNames(character.additional);
  const chat = uniqueNames([getChatName('current')]);
  const other = characterGroups.other;
  const excluded = new Set([...characterGroups.current, ...other, ...additional, ...chat]);
  const globalEnabledSet = new Set(uniqueNames(getGlobalNames()));
  const global = allWorldbookNames.filter(name => !excluded.has(name));
  const globalEnabled = global.filter(name => globalEnabledSet.has(name));
  const globalDisabled = global.filter(name => !globalEnabledSet.has(name));
  return {
    additional,
    character: characterGroups.current,
    chat,
    global: [...globalEnabled, ...globalDisabled],
    globalDisabled,
    globalEnabled,
    other,
  };
}

export function getAllWorldbookNames() {
  const getNames = getOptionalGlobalFunction<() => string[]>('getWorldbookNames');
  return uniqueNames(getNames?.() ?? []).sort((left, right) => left.localeCompare(right, 'zh-CN', { numeric: true }));
}

export async function renameWorldbookSafely(oldName: string, newName: string) {
  const source = normalizedWorldbookName(oldName);
  const target = normalizedWorldbookName(newName);
  if (!source || !target) throw new Error('世界书名称不能为空');
  if (source === target) return;
  const names = getAllWorldbookNames();
  if (!names.includes(source)) throw new Error(`世界书“${source}”已不存在`);
  if (names.includes(target)) throw new Error(`已经存在名为“${target}”的世界书`);
  const renameWorldbook =
    getOptionalGlobalFunction<(oldName: string, newName: string) => unknown>('renameWorldbook') ??
    getOptionalGlobalFunction<(oldName: string, newName: string) => unknown>('renameWorldInfo');
  if (!renameWorldbook) {
    throw new Error('当前酒馆没有开放能同时迁移绑定引用的世界书改名接口；为避免断开角色或聊天绑定，本次未修改');
  }
  await renameWorldbook(source, target);
  await getOptionalGlobalFunction<() => Promise<void>>('updateWorldInfoList')?.();
  const after = getAllWorldbookNames();
  if (!after.includes(target) || after.includes(source)) {
    throw new Error('酒馆未能确认世界书改名结果，请刷新后检查');
  }
}

function createWorldbookEntryPayload(entry: WorldbookEntryDraft, index: number) {
  return {
    content: entry.content,
    enabled: true,
    name: entry.name,
    position: {
      depth: 4,
      order: entry.order ?? 100 + index,
      role: 'system' as const,
      type: entry.position ?? ('after_character_definition' as const),
    },
    probability: 100,
    strategy: {
      keys: [],
      keys_secondary: { keys: [], logic: 'and_any' as const },
      scan_depth: 'same_as_global' as const,
      type: 'constant' as const,
    },
  };
}

function comparableWorldbookEntry(entry: WorldbookEntry) {
  return {
    content: entry.content,
    effect: entry.effect,
    enabled: entry.enabled,
    name: entry.name,
    position: entry.position,
    probability: entry.probability,
    recursion: entry.recursion,
    strategy: entry.strategy,
    uid: entry.uid,
  };
}

function worldbookEntriesEqual(left: WorldbookEntry[], right: WorldbookEntry[]) {
  return JSON.stringify(left.map(comparableWorldbookEntry)) === JSON.stringify(right.map(comparableWorldbookEntry));
}

function entryMatchesDraft(entry: WorldbookEntry, draft: WorldbookEntryDraft, index: number) {
  return (
    entry.content === draft.content &&
    entry.name === draft.name &&
    entry.position.order === (draft.order ?? 100 + index) &&
    entry.position.type === (draft.position ?? 'after_character_definition')
  );
}

function entryMatchesPatch(entry: WorldbookEntry, patch: WorldbookEntryEditorPatch) {
  return (
    entry.content === patch.content &&
    entry.name === patch.name &&
    entry.position.type === patch.position.type &&
    entry.position.role === patch.position.role &&
    entry.position.depth === patch.position.depth &&
    entry.position.order === patch.position.order &&
    entry.strategy.type === patch.strategy.type &&
    entry.strategy.scan_depth === patch.strategy.scan_depth &&
    JSON.stringify(entry.strategy.keys) === JSON.stringify(patch.strategy.keys) &&
    entry.strategy.keys_secondary.logic === patch.strategy.keys_secondary.logic &&
    JSON.stringify(entry.strategy.keys_secondary.keys) === JSON.stringify(patch.strategy.keys_secondary.keys)
  );
}

function worldbookWriteUncertain(action: string, error: unknown) {
  return new Error(`${action}的实际结果无法确认，已停止再次写入：${describeError(error)}`);
}

async function verifyRawWorldbookAfterFailure(bookName: string, action: string, writeError: unknown) {
  try {
    return (await loadRawWorldbook(bookName)).entries;
  } catch (verificationError) {
    throw new Error(
      `${action}失败后无法核验实际结果，已停止再次写入：${describeError(writeError)}；核验失败：${describeError(verificationError)}`,
    );
  }
}

async function appendWorldbookEntriesRaw(bookName: string, entries: WorldbookEntryDraft[]) {
  const loadWorldInfo = getOptionalGlobalFunction<(name: string) => Promise<unknown>>('loadWorldInfo');
  const saveWorldInfo =
    getOptionalGlobalFunction<(name: string, data: unknown, immediately?: boolean) => Promise<void>>('saveWorldInfo');
  if (!loadWorldInfo || !saveWorldInfo) throw new Error('当前酒馆环境没有开放世界书条目写入接口');

  const loaded = await loadWorldInfo(bookName);
  const book = loaded && typeof loaded === 'object' ? (loaded as RawWorldbook) : ({} as RawWorldbook);
  const currentEntries = book.entries;
  const existingPairs = Array.isArray(currentEntries)
    ? currentEntries.map((entry, index) => [String(index), entry] as const)
    : currentEntries && typeof currentEntries === 'object'
      ? Object.entries(currentEntries)
      : [];
  let nextUid =
    existingPairs.reduce((highest, [key, entry]) => {
      if (!entry || typeof entry !== 'object') return highest;
      return Math.max(highest, rawEntryUid(entry as RawWorldbookEntry, key) ?? -1);
    }, -1) + 1;

  const additions = entries.map((entry, index) => {
    const uid = nextUid++;
    return {
      comment: entry.name,
      constant: true,
      content: entry.content,
      depth: 4,
      disable: false,
      key: [],
      keysecondary: [],
      order: entry.order ?? 100 + index,
      position: rawPositionValue(entry.position ?? 'after_character_definition'),
      probability: 100,
      role: 0,
      selective: false,
      uid,
      useProbability: true,
      vectorized: false,
    } satisfies RawWorldbookEntry;
  });

  if (Array.isArray(currentEntries)) {
    currentEntries.push(...additions);
  } else {
    const target = currentEntries && typeof currentEntries === 'object' ? currentEntries : {};
    additions.forEach(entry => {
      (target as Record<string, unknown>)[String(entry.uid)] = entry;
    });
    book.entries = target;
  }
  await saveWorldInfo(bookName, book, true);
  await getOptionalGlobalFunction<() => Promise<void>>('updateWorldInfoList')?.();
  getOptionalGlobalFunction<(file: string, loadIfNotSelected?: boolean) => void>('reloadWorldInfoEditor')?.(
    bookName,
    false,
  );
}

export async function appendWorldbookEntries(bookName: string, drafts: WorldbookEntryDraft[]) {
  const normalizedName = bookName.trim();
  const entries = drafts.filter(entry => entry.content.trim()).map(entry => ({ ...entry, name: entry.name.trim() }));
  if (!normalizedName) throw new Error('请先选择要写入的世界书');
  if (!entries.length) throw new Error('没有可以写入世界书的内容');

  const exists = getAllWorldbookNames().some(
    name => normalizedWorldbookName(name) === normalizedWorldbookName(normalizedName),
  );
  if (!exists) {
    const createWorldbook =
      getOptionalGlobalFunction<(name: string, entries?: unknown[]) => Promise<boolean>>('createWorldbook');
    const createOrReplaceWorldbook =
      getOptionalGlobalFunction<(name: string, entries?: unknown[]) => Promise<boolean>>('createOrReplaceWorldbook');
    if (createWorldbook) await createWorldbook(normalizedName, []);
    else if (createOrReplaceWorldbook) await createOrReplaceWorldbook(normalizedName, []);
    else throw new Error('当前酒馆环境没有开放创建世界书接口');
  }

  const createEntries =
    getOptionalGlobalFunction<
      (name: string, entries: unknown[], options?: { render?: 'debounced' | 'immediate' }) => Promise<unknown>
    >('createWorldbookEntries');
  if (createEntries) {
    let before: WorldbookEntry[];
    try {
      before = (await loadRawWorldbook(normalizedName)).entries;
    } catch {
      await appendWorldbookEntriesRaw(normalizedName, entries);
      return entries.length;
    }
    try {
      await createEntries(normalizedName, entries.map(createWorldbookEntryPayload), { render: 'immediate' });
      return entries.length;
    } catch (error) {
      const after = await verifyRawWorldbookAfterFailure(normalizedName, '新增世界书条目', error);
      const beforeUids = new Set(before.map(entry => entry.uid));
      const additions = after.filter(entry => !beforeUids.has(entry.uid));
      const remaining = [...additions];
      const committed = entries.every((entry, index) => {
        const matchIndex = remaining.findIndex(candidate => entryMatchesDraft(candidate, entry, index));
        if (matchIndex < 0) return false;
        remaining.splice(matchIndex, 1);
        return true;
      });
      if (committed && !remaining.length) return entries.length;
      if (!worldbookEntriesEqual(before, after)) throw worldbookWriteUncertain('新增世界书条目', error);
    }
  }
  await appendWorldbookEntriesRaw(normalizedName, entries);
  return entries.length;
}

export async function getWorldbookEntries(bookName: string) {
  const getWorldbook = getOptionalGlobalFunction<(worldbookName: string) => Promise<WorldbookEntry[]>>('getWorldbook');
  let firstError: unknown = new Error('当前酒馆环境没有开放 getWorldbook 接口');
  let rawReadError: unknown = null;
  try {
    if (getWorldbook) return normalizeWorldbookEntries(await getWorldbook(bookName), bookName);
  } catch (error) {
    firstError = error;
  }

  try {
    return (await loadRawWorldbook(bookName)).entries;
  } catch (error) {
    rawReadError = error;
    // Try a canonically equivalent name next. Some imported books preserve a
    // different Unicode normalization form than the name shown by the picker.
  }

  const getWorldbookNames = getOptionalGlobalFunction<() => string[]>('getWorldbookNames');
  const normalizedTarget = normalizedWorldbookName(bookName);
  let matches: string[] = [];
  try {
    matches = uniqueNames(getWorldbookNames?.() ?? []).filter(
      candidate => normalizedWorldbookName(candidate) === normalizedTarget,
    );
  } catch {
    // Keep the original read error when the name-list fallback is also unavailable.
  }
  const fallbackName = matches.length === 1 && matches[0] !== bookName ? matches[0] : '';
  if (!fallbackName) {
    const rawDetail = rawReadError ? `；原始读取失败：${describeError(rawReadError)}` : '';
    throw new Error(`无法读取世界书“${bookName}”：${describeError(firstError)}${rawDetail}`);
  }

  if (getWorldbook) {
    try {
      return normalizeWorldbookEntries(await getWorldbook(fallbackName), fallbackName);
    } catch {
      // The helper conversion can fail on legacy entries with missing arrays.
    }
  }
  try {
    return (await loadRawWorldbook(fallbackName)).entries;
  } catch (fallbackError) {
    throw new Error(`无法读取世界书“${bookName}”（已尝试匹配“${fallbackName}”）：${describeError(fallbackError)}`);
  }
}

export async function setGlobalWorldbookEnabled(bookName: string, enabled: boolean) {
  const getGlobalNames = requiredFunction<() => string[]>('getGlobalWorldbookNames');
  const rebindGlobal = requiredFunction<(worldbookNames: string[]) => Promise<void>>('rebindGlobalWorldbooks');
  const nextNames = new Set(uniqueNames(getGlobalNames()));
  if (enabled) nextNames.add(bookName);
  else nextNames.delete(bookName);
  await rebindGlobal([...nextNames]);
  return [...nextNames];
}

export async function setWorldbookEntryStates(bookName: string, states: Map<number, boolean>, disableUnknown: boolean) {
  const updateWorldbook =
    getOptionalGlobalFunction<
      (
        worldbookName: string,
        updater: (entries: WorldbookEntry[]) => WorldbookEntry[],
        options?: { render?: 'debounced' | 'immediate' },
      ) => Promise<WorldbookEntry[]>
    >('updateWorldbookWith');
  let changed = 0;
  if (updateWorldbook) {
    const before = (await loadRawWorldbook(bookName)).entries;
    try {
      const entries = await updateWorldbook(
        bookName,
        currentEntries =>
          currentEntries.map(entry => {
            const target = states.has(entry.uid) ? states.get(entry.uid) : disableUnknown ? false : entry.enabled;
            if (target === undefined || target === entry.enabled) return entry;
            changed += 1;
            return { ...entry, enabled: target };
          }),
        { render: 'immediate' },
      );
      return { changed, entries };
    } catch (error) {
      changed = 0;
      const after = await verifyRawWorldbookAfterFailure(bookName, '更新世界书条目状态', error);
      const sameEntrySet =
        before.length === after.length && before.every(entry => after.some(candidate => candidate.uid === entry.uid));
      const committed =
        sameEntrySet &&
        [...states].every(([uid, enabled]) => after.find(entry => entry.uid === uid)?.enabled === enabled) &&
        (!disableUnknown || after.every(entry => states.has(entry.uid) || !entry.enabled));
      if (committed) {
        changed = before.filter(
          entry => after.find(candidate => candidate.uid === entry.uid)?.enabled !== entry.enabled,
        ).length;
        return { changed, entries: after };
      }
      if (!worldbookEntriesEqual(before, after)) throw worldbookWriteUncertain('更新世界书条目状态', error);
    }
  }

  const saveWorldInfo =
    getOptionalGlobalFunction<(name: string, data: unknown, immediately?: boolean) => Promise<void>>('saveWorldInfo');
  if (!saveWorldInfo) throw new Error('当前酒馆环境没有开放 saveWorldInfo 接口');
  const { book, entries } = await loadRawWorldbook(bookName);
  const rawEntries = (book as RawWorldbook).entries;
  const pairs = Array.isArray(rawEntries)
    ? rawEntries.map((entry, index) => [String(index), entry] as const)
    : Object.entries(rawEntries as object);
  pairs.forEach(([key, value]) => {
    if (!value || typeof value !== 'object') return;
    const entry = value as RawWorldbookEntry;
    const uid = rawEntryUid(entry, key);
    if (uid === null) return;
    const currentEnabled = rawEntryEnabled(entry);
    const target = states.has(uid) ? states.get(uid) : disableUnknown ? false : currentEnabled;
    if (target === undefined || target === currentEnabled) return;
    entry.disable = !target;
    if (typeof entry.enabled === 'boolean') entry.enabled = target;
    changed += 1;
  });
  await saveWorldInfo(bookName, book, true);
  await getOptionalGlobalFunction<() => Promise<void>>('updateWorldInfoList')?.();
  getOptionalGlobalFunction<(file: string, loadIfNotSelected?: boolean) => void>('reloadWorldInfoEditor')?.(
    bookName,
    false,
  );
  const enabledByUid = new Map(
    pairs.flatMap(([key, value]) => {
      if (!value || typeof value !== 'object') return [];
      const entry = value as RawWorldbookEntry;
      const uid = rawEntryUid(entry, key);
      return uid === null ? [] : ([[uid, rawEntryEnabled(entry)]] as const);
    }),
  );
  return {
    changed,
    entries: entries.map(entry => ({ ...entry, enabled: enabledByUid.get(entry.uid) ?? entry.enabled })),
  };
}

export function setWorldbookEntryEnabled(bookName: string, uid: number, enabled: boolean) {
  return setWorldbookEntryStates(bookName, new Map([[uid, enabled]]), false);
}

export type WorldbookEntryEditorPatch = Pick<WorldbookEntry, 'content' | 'name' | 'position' | 'strategy'>;

function rawPositionValue(type: WorldbookEntry['position']['type']) {
  return (
    {
      after_author_note: 3,
      after_character_definition: 1,
      after_example_messages: 6,
      at_depth: 4,
      before_author_note: 2,
      before_character_definition: 0,
      before_example_messages: 5,
      outlet: 7,
    } as const
  )[type];
}

function rawRoleValue(role: WorldbookEntry['position']['role']) {
  return ({ assistant: 2, system: 0, user: 1 } as const)[role];
}

function rawLogicValue(logic: WorldbookEntry['strategy']['keys_secondary']['logic']) {
  return ({ and_all: 3, and_any: 0, not_all: 1, not_any: 2 } as const)[logic];
}

function applyRawEntryPatch(target: RawWorldbookEntry, patch: WorldbookEntryEditorPatch) {
  target.comment = patch.name;
  if ('name' in target) target.name = patch.name;
  target.content = patch.content;
  target.position = rawPositionValue(patch.position.type);
  target.role = rawRoleValue(patch.position.role);
  target.depth = patch.position.depth;
  target.order = patch.position.order;
  target.constant = patch.strategy.type === 'constant';
  target.selective = patch.strategy.type === 'selective';
  target.vectorized = patch.strategy.type === 'vectorized';
  target.key = [...patch.strategy.keys];
  target.keysecondary = [...patch.strategy.keys_secondary.keys];
  target.selectiveLogic = rawLogicValue(patch.strategy.keys_secondary.logic);
  target.scanDepth = patch.strategy.scan_depth === 'same_as_global' ? 0 : patch.strategy.scan_depth;
}

async function duplicateWorldbookEntryRaw(bookName: string, uid: number, patch: WorldbookEntryEditorPatch) {
  const saveWorldInfo =
    getOptionalGlobalFunction<(name: string, data: unknown, immediately?: boolean) => Promise<void>>('saveWorldInfo');
  if (!saveWorldInfo) throw new Error('当前酒馆环境没有开放世界书条目写入接口');
  const { book } = await loadRawWorldbook(bookName);
  const rawEntries = (book as RawWorldbook).entries;
  const pairs = Array.isArray(rawEntries)
    ? rawEntries.map((entry, index) => [String(index), entry] as const)
    : Object.entries(rawEntries as object);
  const sourcePair = pairs.find(([key, value]) => {
    if (!value || typeof value !== 'object') return false;
    return rawEntryUid(value as RawWorldbookEntry, key) === uid;
  });
  if (!sourcePair) throw new Error(`世界书条目 #${uid} 已不存在`);

  const nextUid =
    pairs.reduce((highest, [key, value]) => {
      if (!value || typeof value !== 'object') return highest;
      return Math.max(highest, rawEntryUid(value as RawWorldbookEntry, key) ?? -1);
    }, -1) + 1;
  const copy = structuredClone(sourcePair[1] as RawWorldbookEntry);
  copy.uid = nextUid;
  if ('id' in copy) copy.id = nextUid;
  // 复制条目必须剥离世界书槽位归属标记，否则同步《当前聊天》时会按重复槽位误删副本。
  delete copy.sillytavernPhoneSlotId;
  if (copy.extensions && typeof copy.extensions === 'object' && !Array.isArray(copy.extensions)) {
    delete (copy.extensions as Record<string, unknown>).sillytavernPhoneSlotId;
  }
  applyRawEntryPatch(copy, patch);

  if (Array.isArray(rawEntries)) rawEntries.push(copy);
  else (rawEntries as Record<string, unknown>)[String(nextUid)] = copy;
  await saveWorldInfo(bookName, book, true);
  await getOptionalGlobalFunction<() => Promise<void>>('updateWorldInfoList')?.();
  getOptionalGlobalFunction<(file: string, loadIfNotSelected?: boolean) => void>('reloadWorldInfoEditor')?.(
    bookName,
    false,
  );
  return getWorldbookEntries(bookName);
}

export async function duplicateWorldbookEntry(bookName: string, uid: number, patch: WorldbookEntryEditorPatch) {
  const entries = (await loadRawWorldbook(bookName)).entries;
  const source = entries.find(entry => entry.uid === uid);
  if (!source) throw new Error(`世界书条目 #${uid} 已不存在`);
  const createEntries =
    getOptionalGlobalFunction<
      (name: string, entries: unknown[], options?: { render?: 'debounced' | 'immediate' }) => Promise<unknown>
    >('createWorldbookEntries');
  if (createEntries) {
    try {
      const { extra: _extra, uid: _uid, ...copy } = source;
      await createEntries(bookName, [{ ...copy, ...patch, position: { ...patch.position } }], { render: 'immediate' });
      return getWorldbookEntries(bookName);
    } catch (error) {
      const after = await verifyRawWorldbookAfterFailure(bookName, '复制世界书条目', error);
      const beforeUids = new Set(entries.map(entry => entry.uid));
      const additions = after.filter(entry => !beforeUids.has(entry.uid));
      if (additions.length === 1 && entryMatchesPatch(additions[0], patch)) return after;
      if (!worldbookEntriesEqual(entries, after)) throw worldbookWriteUncertain('复制世界书条目', error);
    }
  }
  return duplicateWorldbookEntryRaw(bookName, uid, patch);
}

async function updateWorldbookEntryRaw(bookName: string, uid: number, patch: WorldbookEntryEditorPatch) {
  const saveWorldInfo =
    getOptionalGlobalFunction<(name: string, data: unknown, immediately?: boolean) => Promise<void>>('saveWorldInfo');
  if (!saveWorldInfo) throw new Error('当前酒馆环境没有开放世界书条目写入接口');
  const { book } = await loadRawWorldbook(bookName);
  const rawEntries = (book as RawWorldbook).entries;
  const pairs = Array.isArray(rawEntries)
    ? rawEntries.map((entry, index) => [String(index), entry] as const)
    : Object.entries(rawEntries as object);
  const targetPair = pairs.find(([key, value]) => {
    if (!value || typeof value !== 'object') return false;
    return rawEntryUid(value as RawWorldbookEntry, key) === uid;
  });
  if (!targetPair) throw new Error(`世界书条目 #${uid} 已不存在`);
  const target = targetPair[1] as RawWorldbookEntry;
  applyRawEntryPatch(target, patch);
  await saveWorldInfo(bookName, book, true);
  await getOptionalGlobalFunction<() => Promise<void>>('updateWorldInfoList')?.();
  getOptionalGlobalFunction<(file: string, loadIfNotSelected?: boolean) => void>('reloadWorldInfoEditor')?.(
    bookName,
    false,
  );
  return getWorldbookEntries(bookName);
}

export async function updateWorldbookEntry(bookName: string, uid: number, patch: WorldbookEntryEditorPatch) {
  const updateWorldbook =
    getOptionalGlobalFunction<
      (
        worldbookName: string,
        updater: (entries: WorldbookEntry[]) => WorldbookEntry[],
        options?: { render?: 'debounced' | 'immediate' },
      ) => Promise<WorldbookEntry[]>
    >('updateWorldbookWith');
  if (updateWorldbook) {
    const before = (await loadRawWorldbook(bookName)).entries;
    if (!before.some(entry => entry.uid === uid)) throw new Error(`世界书条目 #${uid} 已不存在`);
    try {
      let found = false;
      const entries = await updateWorldbook(
        bookName,
        currentEntries =>
          currentEntries.map(entry => {
            if (entry.uid !== uid) return entry;
            found = true;
            return {
              ...entry,
              content: patch.content,
              name: patch.name,
              position: { ...patch.position },
              strategy: {
                ...patch.strategy,
                keys: [...patch.strategy.keys],
                keys_secondary: {
                  ...patch.strategy.keys_secondary,
                  keys: [...patch.strategy.keys_secondary.keys],
                },
              },
            };
          }),
        { render: 'immediate' },
      );
      if (!found) throw new Error(`世界书条目 #${uid} 已不存在`);
      return entries;
    } catch (error) {
      if (error instanceof Error && error.message.includes('已不存在')) throw error;
      const after = await verifyRawWorldbookAfterFailure(bookName, '更新世界书条目', error);
      const target = after.find(entry => entry.uid === uid);
      if (target && entryMatchesPatch(target, patch)) return after;
      if (!worldbookEntriesEqual(before, after)) throw worldbookWriteUncertain('更新世界书条目', error);
    }
  }
  return updateWorldbookEntryRaw(bookName, uid, patch);
}

export async function deleteWorldbookEntry(bookName: string, uid: number) {
  return deleteWorldbookEntries(bookName, [uid]);
}

export async function deleteWorldbookEntries(bookName: string, uids: number[]) {
  const selected = new Set(uids);
  if (!selected.size) throw new Error('请选择要删除的世界书条目');
  const assertPresent = (entries: WorldbookEntry[]) => {
    if (uids.some(uid => !entries.some(entry => entry.uid === uid))) {
      throw new Error('部分世界书条目已不存在，请刷新后重试');
    }
  };
  const updateWorldbook =
    getOptionalGlobalFunction<
      (
        worldbookName: string,
        updater: (entries: WorldbookEntry[]) => WorldbookEntry[],
        options?: { render?: 'debounced' | 'immediate' },
      ) => Promise<WorldbookEntry[]>
    >('updateWorldbookWith');
  if (updateWorldbook) {
    const before = (await loadRawWorldbook(bookName)).entries;
    assertPresent(before);
    try {
      const entries = await updateWorldbook(
        bookName,
        currentEntries => {
          assertPresent(currentEntries);
          return currentEntries.filter(entry => !selected.has(entry.uid));
        },
        { render: 'immediate' },
      );
      return entries;
    } catch (error) {
      if (error instanceof Error && error.message.includes('已不存在')) throw error;
      const after = await verifyRawWorldbookAfterFailure(bookName, '删除世界书条目', error);
      if (!after.some(entry => selected.has(entry.uid))) return after;
      if (!worldbookEntriesEqual(before, after)) throw worldbookWriteUncertain('删除世界书条目', error);
    }
  }

  const saveWorldInfo =
    getOptionalGlobalFunction<(name: string, data: unknown, immediately?: boolean) => Promise<void>>('saveWorldInfo');
  if (!saveWorldInfo) throw new Error('当前酒馆环境没有开放世界书条目删除接口');
  const { book, entries } = await loadRawWorldbook(bookName);
  assertPresent(entries);
  const rawEntries = (book as RawWorldbook).entries;
  if (Array.isArray(rawEntries)) {
    for (let index = rawEntries.length - 1; index >= 0; index -= 1) {
      const value = rawEntries[index];
      const uid = value && typeof value === 'object' ? rawEntryUid(value as RawWorldbookEntry, String(index)) : null;
      if (uid !== null && selected.has(uid)) {
        rawEntries.splice(index, 1);
      }
    }
  } else if (rawEntries && typeof rawEntries === 'object') {
    for (const [key, value] of Object.entries(rawEntries)) {
      const uid = value && typeof value === 'object' ? rawEntryUid(value as RawWorldbookEntry, key) : null;
      if (uid !== null && selected.has(uid)) {
        delete (rawEntries as Record<string, unknown>)[key];
      }
    }
  }
  await saveWorldInfo(bookName, book, true);
  await getOptionalGlobalFunction<() => Promise<void>>('updateWorldInfoList')?.();
  getOptionalGlobalFunction<(file: string, loadIfNotSelected?: boolean) => void>('reloadWorldInfoEditor')?.(
    bookName,
    false,
  );
  return getWorldbookEntries(bookName);
}
