import { areChatScopeKeysEquivalent, getChatScopedRevision } from '@/store/chatScoped';
import { usePhoneStore } from '@/store/phone';
import { normalizeBrief, type ChatHistoryBriefItem } from '@/store/reader';
import {
  buildChatScopeKey,
  createChatArchiveDomainReader,
  getUsedChatArchiveScopes,
  normalizeChatArchiveId,
  parseChatScopeKey as parseArchiveScopeKey,
  type ChatArchiveDomain,
  type ChatScopeRef,
} from '@/util/chatArchive';
import {
  getChatFloorBackupRevision,
  listChatFloorBackupIndexes,
  type ChatFloorBackupSummary,
} from '@/util/chatFloorBackup';
import { getOptionalGlobalFunction } from '@/util/runtime';
import { nativeGroups } from './chatDeletion';
// eslint-disable-next-line import-x/no-nodejs-modules
import { characters, getCharacters, getPastCharacterChats } from '@sillytavern/script';
import { storeToRefs } from 'pinia';

export interface ArchiveOwner {
  aliases: Set<string>;
  avatar: string;
  avatarUrl: string;
  backupChatIds: Set<string>;
  characterId: number | null;
  initial: string;
  key: string;
  kind: 'char' | 'group';
  name: string;
  ownerId: string;
  usedChatIds: Set<string>;
}

export interface ArchiveChatRow {
  exists: boolean;
  contentCount: number;
  domains: ChatArchiveDomain[];
  floorBackup: ChatFloorBackupSummary | null;
  isCurrent: boolean;
  isUsed: boolean;
  key: string;
  scopeKey: string;
  title: string;
}

export function useChatArchiveCatalogSession() {
  const phone = usePhoneStore();
  const { currentRoute: route, currentTavernScopeKey, dataRefreshVersion } = storeToRefs(phone);
  const activeTab = ref<'current' | 'used' | 'unused'>('current');
  const owners = ref<ArchiveOwner[]>([]);
  const chatRows = ref<ArchiveChatRow[]>([]);
  const currentOwnerChatRows = ref<ArchiveChatRow[]>([]);
  const selectedChat = ref<ArchiveChatRow | null>(null);
  const selectedDomains = ref<ChatArchiveDomain[]>([]);
  const floorBackups = ref<ChatFloorBackupSummary[]>([]);
  const ownerQuery = ref('');
  const loadingCharacters = ref(false);
  const loadingChats = ref(false);
  const loadingCurrentChats = ref(false);
  const error = ref('');
  const floorBackupError = ref('');
  const failedAvatars = reactive(new Set<string>());
  let characterLoadSequence = 0;
  let chatLoadSequence = 0;
  let currentChatLoadSequence = 0;
  let loadedChatsOwnerKey = '';
  let loadedOwnersRefreshVersion = -1;
  let loadedOwnersScopedRevision = -1;
  let loadedOwnersBackupRevision = -1;

  const activeOwner = computed(() => owners.value.find(owner => owner.key === route.value.params?.ownerKey) ?? null);
  const currentScope = computed(() => parseArchiveScopeKey(currentTavernScopeKey.value));
  const currentOwner = computed(() => {
    const scope = currentScope.value;
    if (scope.kind !== 'char' && scope.kind !== 'group') return null;
    return (
      owners.value.find(owner => owner.kind === scope.kind && owner.aliases.has(scope.ownerId)) ??
      owners.value.find(
        owner => owner.kind === scope.kind && [...owner.aliases].some(alias => alias === scope.ownerId),
      ) ??
      null
    );
  });
  const currentChatRow = computed(() => {
    const owner = currentOwner.value;
    const scope = currentScope.value;
    if (!owner || !scope.chatId || scope.chatId === '__no_chat__') return null;
    return {
      ...createChatRow(owner, scope.chatId, scope.chatId, createChatArchiveDomainReader()),
      exists: currentOwnerChatRows.value.some(row => row.key === scope.chatId && row.exists),
    };
  });
  const visibleOwners = computed(() => {
    const keyword = ownerQuery.value.trim().toLowerCase();
    return owners.value.filter(owner => {
      const matchedTab = activeTab.value === 'used' ? owner.usedChatIds.size > 0 : owner.usedChatIds.size === 0;
      if (!matchedTab) return false;
      if (!keyword) return true;
      const haystacks = [owner.name, owner.ownerId, owner.avatar, ...owner.aliases].map(item => item.toLowerCase());
      return haystacks.some(item => item.includes(keyword));
    });
  });

  // 声明必须早于下面的 immediate watch：打开档案时它会立刻触发，晚声明会踩 TDZ。
  let floorBackupsInFlight: Promise<ChatFloorBackupSummary[]> | null = null;
  let floorBackupsInFlightRevision = -1;
  let floorBackupsLoadedRevision = -1;

  watch(
    () => route.value,
    async current => {
      if (current.appId !== 'archive') return;
      if (current.page === 'root') {
        await loadCharacters();
        return;
      }
      if (current.page === 'chats') {
        await loadChatsForActiveOwner(true);
        return;
      }
      if (current.page === 'detail' || current.page === 'floor-backup') {
        await loadChatsForActiveOwner();
        const chat = chatRows.value.find(item => item.key === current.params?.chatKey) ?? null;
        selectedChat.value = chat;
        selectedDomains.value = chat?.domains ?? [];
      }
    },
    { deep: true, immediate: true },
  );

  watch(
    [activeTab, currentOwner, () => currentScope.value.chatId],
    ([tab, owner]) => {
      if (tab === 'current' && owner) void loadCurrentOwnerChats(true);
      else if (!owner) currentOwnerChatRows.value = [];
    },
    { immediate: true },
  );

  watch(dataRefreshVersion, () => {
    loadedChatsOwnerKey = '';
    floorBackupsLoadedRevision = -1;
    if (route.value.appId !== 'archive') return;
    void refreshActiveArchiveView(true);
  });

  async function loadCharacters(force = false, options?: { refreshTavernCharacters?: boolean }) {
    const stale =
      loadedOwnersRefreshVersion !== dataRefreshVersion.value ||
      loadedOwnersScopedRevision !== getChatScopedRevision() ||
      loadedOwnersBackupRevision !== getChatFloorBackupRevision();
    if (owners.value.length && !force && !stale) return;
    const requestSequence = ++characterLoadSequence;
    loadingCharacters.value = true;
    error.value = '';
    try {
      const charactersEmpty = !Array.isArray(characters) || characters.length === 0;
      const shouldRefreshTavernCharacters =
        options?.refreshTavernCharacters === false ? charactersEmpty : force || charactersEmpty;
      // 角色列表在酒馆启动时已经加载过：只在用户主动刷新或列表为空时才重新拉取，
      // 否则每次进入档案都会重新下载整份角色卡（本机实测 9 MB 级别），且删聊天后拉取可能把刚建的新聊天名覆盖回旧值。
      const characterRefresh = shouldRefreshTavernCharacters ? getCharacters() : Promise.resolve();
      const [, loadedBackups] = await Promise.all([characterRefresh, loadFloorBackupsSafe(force || stale)]);
      if (requestSequence !== characterLoadSequence) return;
      floorBackups.value = loadedBackups;
      const usedScopes = getUsedChatArchiveScopes();
      const usedByOwner = groupUsedScopesByOwner(usedScopes);
      const characterOwners = (Array.isArray(characters) ? characters : []).map((character, index) =>
        createCharacterOwner(character, index, usedByOwner),
      );
      const groupModule = await nativeGroups();
      groupModule.groups.forEach(group => {
        const id = String(group.id);
        characterOwners.push({
          aliases: new Set([id]),
          avatar: '',
          avatarUrl: '',
          characterId: null,
          backupChatIds: new Set(),
          initial: firstDisplayCharacter(group.name, '群'),
          key: `group:${id}`,
          kind: 'group',
          name: group.name,
          ownerId: id,
          usedChatIds: new Set(
            usedScopes.filter(scope => scope.kind === 'group' && scope.ownerId === id).map(scope => scope.chatId),
          ),
        });
      });
      characterOwners.forEach(owner => {
        floorBackups.value
          .filter(backup => isBackupOwnedBy(backup, owner))
          .forEach(backup => owner.backupChatIds.add(normalizeChatArchiveId(backup.chat.id)));
      });
      const matched = new Set(characterOwners.flatMap(owner => [...owner.aliases]));
      const orphanOwners = [...usedByOwner.entries()]
        .filter(([ownerId]) => !matched.has(ownerId))
        .map(([ownerId, scopes]) => createOrphanOwner(ownerId, scopes));
      const backupOrphans = new Map<string, ChatFloorBackupSummary[]>();
      loadedBackups
        .filter(backup => !characterOwners.some(owner => isBackupOwnedBy(backup, owner)))
        .forEach(backup => {
          const key = `${backup.owner.kind}:${normalizeOwnerAlias(backup.owner.stableId)}`;
          const list = backupOrphans.get(key) ?? [];
          list.push(backup);
          backupOrphans.set(key, list);
        });
      const backupOnlyOwners = [...backupOrphans.entries()].flatMap(([key, backups]) => {
        const first = backups[0];
        if (!first || orphanOwners.some(owner => isBackupOwnedBy(first, owner))) return [];
        return [createBackupOrphanOwner(key, backups)];
      });
      if (requestSequence === characterLoadSequence) {
        owners.value = [...characterOwners, ...orphanOwners, ...backupOnlyOwners];
        loadedOwnersRefreshVersion = dataRefreshVersion.value;
        loadedOwnersScopedRevision = getChatScopedRevision();
        loadedOwnersBackupRevision = getChatFloorBackupRevision();
      }
    } catch (caughtError) {
      if (requestSequence === characterLoadSequence) {
        error.value = caughtError instanceof Error ? caughtError.message : '读取角色卡失败';
      }
    } finally {
      if (requestSequence === characterLoadSequence) loadingCharacters.value = false;
    }
  }

  async function loadFloorBackupsSafe(force = false) {
    const currentRevision = getChatFloorBackupRevision();
    if (!force && floorBackupsLoadedRevision === currentRevision) return floorBackups.value;
    if (!force && floorBackupsInFlight && floorBackupsInFlightRevision === currentRevision) {
      return floorBackupsInFlight;
    }
    const requestedRevision = currentRevision;
    const promise = listChatFloorBackupIndexes()
      .then(backups => {
        floorBackupError.value = '';
        floorBackups.value = backups;
        if (getChatFloorBackupRevision() === requestedRevision) {
          floorBackupsLoadedRevision = requestedRevision;
        }
        return backups;
      })
      .catch(caughtError => {
        floorBackupError.value = caughtError instanceof Error ? caughtError.message : '无法读取浏览器本地备份库';
        return [];
      })
      .finally(() => {
        if (floorBackupsInFlight === promise) {
          floorBackupsInFlight = null;
        }
      });
    floorBackupsInFlight = promise;
    floorBackupsInFlightRevision = requestedRevision;
    return promise;
  }

  function groupUsedScopesByOwner(scopes: ChatScopeRef[]) {
    const result = new Map<string, ChatScopeRef[]>();
    scopes.forEach(scope => {
      const list = result.get(scope.ownerId) ?? [];
      list.push(scope);
      result.set(scope.ownerId, list);
    });
    return result;
  }

  function firstDisplayCharacter(value: string, fallback: string) {
    const normalized = value.trim();
    if (!normalized) return fallback;
    if (typeof Intl.Segmenter === 'function') {
      const first = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })
        .segment(normalized)
        [Symbol.iterator]()
        .next();
      if (!first.done) return first.value.segment;
    }
    return Array.from(normalized)[0] || fallback;
  }

  function resolveCharacterAvatarUrl(avatar: string) {
    const normalized = avatar.trim();
    const fileName = normalized.split(/[\\/]/).pop()?.toLowerCase() ?? '';
    if (!normalized || ['none', 'default', 'default.png', 'default_avatar.png', 'ai4.png'].includes(fileName))
      return '';
    const getThumbnailUrl = getOptionalGlobalFunction<(type: string, file: string) => string>('getThumbnailUrl');
    if (getThumbnailUrl) {
      try {
        const thumbnail = getThumbnailUrl('avatar', normalized);
        if (thumbnail) return thumbnail;
      } catch {
        // Fall through to SillyTavern's character image route.
      }
    }
    return `/characters/${normalized.split('/').map(encodeURIComponent).join('/')}`;
  }

  function markAvatarFailed(ownerKey: string) {
    failedAvatars.add(ownerKey);
  }

  function formatOwnerSummary(owner: ArchiveOwner) {
    const phoneChats = owner.usedChatIds.size;
    const backupChats = owner.backupChatIds.size;
    if (!phoneChats && !backupChats) return '暂无手机内容或楼层备份';
    const parts = [];
    if (phoneChats) parts.push(`${phoneChats} 个聊天有手机内容`);
    if (backupChats) parts.push(`${backupChats} 个聊天有楼层备份`);
    return parts.join(' · ');
  }

  function normalizeOwnerAlias(value: string) {
    return value
      .trim()
      .toLowerCase()
      .replace(/\.[^/.]+$/, '');
  }

  function isBackupOwnedBy(backup: ChatFloorBackupSummary, owner: ArchiveOwner) {
    if (backup.owner.kind !== owner.kind) return false;
    const candidates = new Set(
      [...owner.aliases, owner.avatar]
        .filter(Boolean)
        .flatMap(alias => [alias.trim().toLowerCase(), normalizeOwnerAlias(alias)]),
    );
    const stableId = backup.owner.stableId.trim().toLowerCase();
    return candidates.has(stableId) || candidates.has(normalizeOwnerAlias(stableId));
  }

  function findFloorBackup(owner: ArchiveOwner, chatId: string) {
    const normalizedChatId = normalizeChatArchiveId(chatId).toLowerCase();
    return (
      floorBackups.value.find(
        backup =>
          isBackupOwnedBy(backup, owner) && normalizeChatArchiveId(backup.chat.id).toLowerCase() === normalizedChatId,
      ) ?? null
    );
  }

  function createCharacterOwner(
    character: unknown,
    index: number,
    usedByOwner: Map<string, ChatScopeRef[]>,
  ): ArchiveOwner {
    const record = character && typeof character === 'object' ? (character as Record<string, unknown>) : {};
    const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : `角色 ${index + 1}`;
    const avatar = typeof record.avatar === 'string' ? record.avatar : '';
    const aliases = new Set([String(index), name, avatar, avatar.replace(/\.[^/.]+$/, '')].filter(Boolean));
    const usedChatIds = new Set<string>();
    aliases.forEach(alias => usedByOwner.get(alias)?.forEach(scope => usedChatIds.add(scope.chatId)));
    return {
      aliases,
      avatar,
      avatarUrl: resolveCharacterAvatarUrl(avatar),
      backupChatIds: new Set(),
      characterId: index,
      initial: firstDisplayCharacter(name, '角'),
      key: `char:${index}`,
      kind: 'char',
      name,
      ownerId: String(index),
      usedChatIds,
    };
  }

  function createOrphanOwner(ownerId: string, scopes: ChatScopeRef[]): ArchiveOwner {
    const name = formatArchiveOwnerName(ownerId);
    return {
      aliases: new Set([ownerId]),
      avatar: '',
      avatarUrl: '',
      backupChatIds: new Set(),
      characterId: null,
      initial: firstDisplayCharacter(name, '档'),
      key: `char:${ownerId}`,
      kind: 'char',
      name,
      ownerId,
      usedChatIds: new Set(scopes.map(scope => scope.chatId)),
    };
  }

  function createBackupOrphanOwner(key: string, backups: ChatFloorBackupSummary[]): ArchiveOwner {
    const first = backups[0];
    const stableId = first?.owner.stableId || key;
    const name = first?.owner.displayName || formatArchiveOwnerName(stableId);
    const avatar = first?.owner.avatar || '';
    return {
      aliases: new Set([stableId, avatar, avatar.replace(/\.[^/.]+$/, '')].filter(Boolean)),
      avatar,
      avatarUrl: resolveCharacterAvatarUrl(avatar),
      backupChatIds: new Set(backups.map(backup => normalizeChatArchiveId(backup.chat.id))),
      characterId: null,
      initial: firstDisplayCharacter(name, '档'),
      key: `backup:${key}`,
      kind: first?.owner.kind ?? 'char',
      name: `${name}（孤立备份）`,
      ownerId: stableId,
      usedChatIds: new Set(),
    };
  }

  function formatArchiveOwnerName(ownerId: string) {
    if (ownerId === '__no_character__') return '未知角色';
    return ownerId || '未知角色';
  }

  function formatArchiveChatTitle(chatId: string) {
    if (chatId === '__no_chat__') return '未知聊天（旧数据）';
    return chatId || '未命名聊天';
  }

  function openOwner(owner: ArchiveOwner) {
    selectedChat.value = null;
    selectedDomains.value = [];
    chatRows.value = [];
    loadedChatsOwnerKey = '';
    phone.pushPage('chats', owner.name, { ownerKey: owner.key });
  }

  async function loadChatsForActiveOwner(force = false) {
    const owner = activeOwner.value;
    if (!owner) return;
    const backupStale = floorBackupsLoadedRevision !== getChatFloorBackupRevision();
    if (chatRows.value.length && !force && !backupStale && loadedChatsOwnerKey === owner.key) return;
    const requestSequence = ++chatLoadSequence;
    loadingChats.value = true;
    error.value = '';
    try {
      const rows = await buildChatRowsForOwner(owner, force || backupStale);
      if (
        requestSequence !== chatLoadSequence ||
        route.value.appId !== 'archive' ||
        route.value.params?.ownerKey !== owner.key
      )
        return;
      chatRows.value = rows;
      loadedChatsOwnerKey = owner.key;
    } catch (caughtError) {
      if (requestSequence === chatLoadSequence) {
        error.value = caughtError instanceof Error ? caughtError.message : '读取聊天列表失败';
      }
    } finally {
      if (requestSequence === chatLoadSequence) loadingChats.value = false;
    }
  }

  async function loadCurrentOwnerChats(force = false) {
    const owner = currentOwner.value;
    if (!owner) {
      currentOwnerChatRows.value = [];
      return;
    }
    const backupStale = floorBackupsLoadedRevision !== getChatFloorBackupRevision();
    if (currentOwnerChatRows.value.length && !force && !backupStale) return;
    const requestSequence = ++currentChatLoadSequence;
    const ownerKey = owner.key;
    loadingCurrentChats.value = true;
    error.value = '';
    try {
      const rows = await buildChatRowsForOwner(owner, force || backupStale);
      if (requestSequence !== currentChatLoadSequence || currentOwner.value?.key !== ownerKey) return;
      currentOwnerChatRows.value = rows;
    } catch (caughtError) {
      if (requestSequence === currentChatLoadSequence) {
        error.value = caughtError instanceof Error ? caughtError.message : '读取当前角色聊天列表失败';
        currentOwnerChatRows.value = [];
      }
    } finally {
      if (requestSequence === currentChatLoadSequence) loadingCurrentChats.value = false;
    }
  }

  async function buildChatRowsForOwner(owner: ArchiveOwner, forceFloorBackups = false) {
    const [briefs, loadedBackups] = await Promise.all([
      owner.kind === 'group'
        ? nativeGroups().then(module =>
            (module.groups.find(group => String(group.id) === owner.ownerId)?.chats ?? []).map(name => ({
              file_name: `${name}.jsonl`,
            })),
          )
        : owner.characterId === null
          ? Promise.resolve([])
          : getPastCharacterChats(owner.characterId),
      loadFloorBackupsSafe(forceFloorBackups),
    ]);
    floorBackups.value = loadedBackups;
    owner.backupChatIds = new Set(
      loadedBackups
        .filter(backup => isBackupOwnedBy(backup, owner))
        .map(backup => normalizeChatArchiveId(backup.chat.id)),
    );
    const normalizedBriefs = (briefs || [])
      .map(normalizeBrief)
      .filter((item): item is ChatHistoryBriefItem => Boolean(item));
    const rows = new Map<string, ArchiveChatRow>();
    const domainReader = createChatArchiveDomainReader();
    normalizedBriefs.forEach(brief => {
      const chatId = normalizeChatArchiveId(brief.fileName);
      rows.set(chatId, { ...createChatRow(owner, chatId, brief.title, domainReader), exists: true });
    });
    owner.usedChatIds.forEach(chatId => {
      if (!rows.has(chatId))
        rows.set(chatId, createChatRow(owner, chatId, formatArchiveChatTitle(chatId), domainReader));
    });
    owner.backupChatIds.forEach(chatId => {
      if (!rows.has(chatId)) {
        const backup = findFloorBackup(owner, chatId);
        rows.set(
          chatId,
          createChatRow(owner, chatId, backup?.chat.title || formatArchiveChatTitle(chatId), domainReader),
        );
      }
    });
    return [...rows.values()].sort(
      (left, right) => Number(right.isUsed) - Number(left.isUsed) || left.title.localeCompare(right.title, 'zh-CN'),
    );
  }

  function createChatRow(
    owner: ArchiveOwner,
    chatId: string,
    title: string,
    domainReader: ReturnType<typeof createChatArchiveDomainReader>,
  ): ArchiveChatRow {
    const { domains, scopeKey } = findChatScope(owner, chatId, domainReader);
    return {
      exists: false,
      contentCount: domains.reduce((sum, domain) => sum + domain.items, 0),
      domains,
      floorBackup: findFloorBackup(owner, chatId),
      isCurrent: areChatScopeKeysEquivalent(scopeKey, currentTavernScopeKey.value),
      isUsed: domains.length > 0,
      key: chatId,
      scopeKey,
      title: formatArchiveChatTitle(title),
    };
  }

  function findChatScope(
    owner: ArchiveOwner,
    chatId: string,
    domainReader: ReturnType<typeof createChatArchiveDomainReader>,
  ) {
    for (const alias of owner.aliases) {
      const scopeKey = buildChatScopeKey(owner.kind, alias, chatId);
      const domains = domainReader.getDomains(scopeKey);
      if (domains.length) return { domains, scopeKey };
    }
    const scopeKey = buildChatScopeKey(owner.kind, owner.ownerId, chatId);
    return { domains: domainReader.getDomains(scopeKey), scopeKey };
  }

  function formatDomainCount(domain: ChatArchiveDomain) {
    if (domain.appId === 'extras') return `${domain.collections}本`;
    if (domain.appId === 'forum') return `${domain.items}主题帖`;
    const labels: Record<string, string> = {
      diary: '篇',
      letters: '封',
      media: '个',
      profiles: '资料',
      relationship: '关系',
      summary: '篇',
      theater: '篇',
      'world-slots': '槽位',
    };
    return `${domain.items}${labels[domain.appId] || domain.itemLabel}`;
  }

  async function openChat(chat: ArchiveChatRow) {
    const owner = activeOwner.value;
    if (!owner) return;
    await openChatForOwner(owner, chat);
  }

  async function openChatForOwner(owner: ArchiveOwner, chat: ArchiveChatRow) {
    await phone.syncCurrentTavernScope();
    selectedChat.value = chat;
    selectedDomains.value = chat.domains;
    await phone.setViewingScope(chat.scopeKey, {
      chatTitle: chat.title,
      ownerName: owner.name,
    });
    phone.pushPage('detail', chat.title, {
      chatKey: chat.key,
      ownerKey: owner.key,
    });
  }

  async function refreshSelectedChatRow() {
    const chatKey = selectedChat.value?.key ?? route.value.params?.chatKey;
    await loadChatsForActiveOwner(true);
    if (activeOwner.value && currentOwner.value && activeOwner.value.key === currentOwner.value.key) {
      currentOwnerChatRows.value = chatRows.value;
    }
    const next = chatRows.value.find(chat => chat.key === chatKey) ?? null;
    selectedChat.value = next;
    selectedDomains.value = next?.domains ?? [];
  }

  async function refreshActiveArchiveView(force = false) {
    const needsRefresh =
      force ||
      loadedOwnersRefreshVersion !== dataRefreshVersion.value ||
      loadedOwnersScopedRevision !== getChatScopedRevision() ||
      loadedOwnersBackupRevision !== getChatFloorBackupRevision();
    if (!needsRefresh) return;
    await loadCharacters(true, { refreshTavernCharacters: false });
    if (activeTab.value === 'current' && currentOwner.value) {
      await loadCurrentOwnerChats(true);
    }
    if (route.value.page === 'chats' && activeOwner.value) {
      await loadChatsForActiveOwner(true);
    } else if ((route.value.page === 'detail' || route.value.page === 'floor-backup') && activeOwner.value) {
      await refreshSelectedChatRow();
    }
  }

  return {
    activeOwner,
    activeTab,
    chatRows,
    currentOwnerChatRows,
    currentChatRow,
    currentOwner,
    currentScope,
    error,
    failedAvatars,
    floorBackupError,
    floorBackups,
    formatDomainCount,
    formatOwnerSummary,
    loadCharacters,
    loadChatsForActiveOwner,
    loadCurrentOwnerChats,
    loadFloorBackupsSafe,
    loadingCharacters,
    loadingChats,
    loadingCurrentChats,
    markAvatarFailed,
    openChat,
    openChatForOwner,
    openOwner,
    ownerQuery,
    owners,
    refreshActiveArchiveView,
    refreshSelectedChatRow,
    selectedChat,
    selectedDomains,
    visibleOwners,
  };
}
