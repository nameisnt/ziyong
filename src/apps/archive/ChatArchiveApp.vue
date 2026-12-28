<template>
  <section class="pc-archive-app">
    <section v-if="route.page === 'root'" class="pc-archive-page">
      <div v-if="activeTab !== 'current'" class="pc-compact-toolbar pc-archive-search-row">
        <label class="pc-search-field">
          <i class="fa-solid fa-magnifying-glass"></i>
          <input v-model="ownerQuery" type="search" :placeholder="t`搜索角色卡`" />
        </label>
        <button
          class="pc-icon-btn"
          type="button"
          :aria-label="t`刷新`"
          :disabled="loadingCharacters"
          :title="t`刷新`"
          @click="loadCharacters(true)"
        >
          <i :class="['fa-solid fa-rotate-right', { spinning: loadingCharacters }]"></i>
        </button>
      </div>

      <div class="pc-segment pc-tab-row">
        <button
          :class="['pc-segment-btn', { active: activeTab === 'current' }]"
          type="button"
          @click="activeTab = 'current'"
        >
          {{ t`当前聊天` }}
        </button>
        <button :class="['pc-segment-btn', { active: activeTab === 'used' }]" type="button" @click="activeTab = 'used'">
          {{ t`已用过` }}
        </button>
        <button
          :class="['pc-segment-btn', { active: activeTab === 'unused' }]"
          type="button"
          @click="activeTab = 'unused'"
        >
          {{ t`未使用` }}
        </button>
      </div>

      <div v-if="error" class="pc-status-card danger">
        <strong>{{ t`读取失败` }}</strong>
        <p>{{ error }}</p>
      </div>
      <div v-if="floorBackupError" class="pc-status-card">
        <strong>{{ t`楼层备份暂不可用` }}</strong>
        <p>{{ floorBackupError }}</p>
      </div>

      <article
        v-if="activeTab === 'current' && currentChatRow && currentOwner"
        class="pc-page-section pc-current-chat-card"
      >
        <div class="pc-current-chat-heading">
          <span class="pc-owner-avatar">
            <img
              v-if="currentOwner.avatarUrl && !failedAvatars.has(currentOwner.key)"
              :src="currentOwner.avatarUrl"
              :alt="currentOwner.name"
              decoding="async"
              loading="lazy"
              @error="markAvatarFailed(currentOwner.key)"
            />
            <span v-else>{{ currentOwner.initial }}</span>
          </span>
          <span class="pc-owner-main">
            <strong>{{ currentOwner.name }}</strong>
            <small>{{ currentChatRow.title }}</small>
          </span>
          <div class="pc-archive-card-tools">
            <button
              class="pc-icon-btn"
              type="button"
              :disabled="loadingCharacters"
              :title="loadingCharacters ? t`刷新中…` : t`刷新角色`"
              :aria-label="loadingCharacters ? t`刷新中…` : t`刷新角色`"
              @click="loadCharacters(true)"
            >
              <i :class="['fa-solid fa-rotate-right', { spinning: loadingCharacters }]"></i>
            </button>
            <div class="pc-archive-more-wrap">
              <button
                class="pc-icon-btn"
                type="button"
                :title="t`更多备份操作`"
                :aria-label="t`更多备份操作`"
                :aria-expanded="openBackupMenu === 'current'"
                @click.stop="toggleBackupMenu('current')"
              >
                <i class="fa-solid fa-ellipsis"></i>
              </button>
              <div v-if="openBackupMenu === 'current'" class="pc-archive-more-menu" role="menu">
                <button
                  class="pc-archive-more-item"
                  type="button"
                  role="menuitem"
                  :disabled="!currentFloorBackup"
                  @click="runBackupMenuAction(exportCurrentFloorBackup)"
                >
                  <i class="fa-solid fa-file-export"></i>
                  <span>{{ t`导出备份` }}</span>
                </button>
                <button
                  class="pc-archive-more-item"
                  type="button"
                  role="menuitem"
                  @click="runBackupMenuAction(() => currentFloorBackupInputEl?.click())"
                >
                  <i class="fa-solid fa-file-import"></i>
                  <span>{{ t`导入备份` }}</span>
                </button>
                <button
                  class="pc-archive-more-item"
                  type="button"
                  role="menuitem"
                  :disabled="!currentFloorBackup || restoringFloorBackup"
                  @click="runBackupMenuAction(restoreCurrentFloorBackup)"
                >
                  <i class="fa-solid fa-clone"></i>
                  <span>{{ restoringFloorBackup ? t`插入中…` : t`插入空聊天` }}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
        <div :class="['pc-section-card pc-current-backup-status', { danger: currentBackupIsLonger }]">
          <strong>{{
            currentFloorBackup ? `已备份 ${currentFloorBackup.messageCount} 层` : t`尚无楼层备份`
          }}</strong>
          <p v-if="currentBackupIsLonger">
            {{ t`本地备份比当前聊天更长。保存时会再次要求确认，导出不会覆盖旧备份。` }}
          </p>
          <p v-else>
            {{
              currentFloorBackup
                ? `${formatBackupTime(currentFloorBackup.updatedAt)} · 仅保存酒馆原生聊天楼层，与插件创作备份分开`
                : t`可立即保存当前用户与 AI 原生聊天楼层（与插件创作备份分开保存）。`
            }}
          </p>
        </div>
        <div class="pc-archive-backup-actions">
          <button
            class="pc-primary-btn"
            type="button"
            :disabled="savingFloorBackup"
            @click="saveCurrentFloorBackupFromRoot"
          >
            {{ savingFloorBackup ? t`保存中…` : t`立即备份` }}
          </button>
          <button class="pc-soft-btn" type="button" :disabled="!currentFloorBackup" @click="openCurrentFloorBackup">
            {{ t`阅读备份` }}
          </button>
          <button
            class="pc-soft-btn"
            type="button"
            :disabled="renamingChat || !canRenameCurrentChat"
            @click="renameCurrentChat"
          >
            {{ t`聊天改名` }}
          </button>
          <button
            class="pc-soft-btn danger"
            type="button"
            :disabled="!currentChatRow.exists || deletionGenerationBusy"
            @click="requestChatDeletion([currentChatRow], currentOwner)"
          >
            <i class="fa-solid fa-trash"></i>删除聊天
          </button>
        </div>
        <input
          ref="currentFloorBackupInputEl"
          class="pc-hidden-input"
          type="file"
          accept="application/json,.json"
          @change="onCurrentFloorBackupSelected"
        />
      </article>

      <article
        v-if="activeTab === 'current' && currentChatRow && currentOwner"
        class="pc-page-section pc-current-chat-browser"
      >
        <div class="pc-compact-toolbar pc-directory-toolbar">
          <span class="pc-directory-count">
            {{ loadingCurrentChats ? t`读取聊天中…` : `${currentOwnerChatRows.length} 个聊天` }}
          </span>
          <button
            class="pc-icon-btn"
            type="button"
            :aria-label="t`随机查看聊天`"
            :disabled="!currentOwnerChatRows.length || loadingCurrentChats"
            :title="t`随机查看聊天`"
            @click="randomCurrentOwnerChat"
          >
            <i class="fa-solid fa-dice"></i>
          </button>
        </div>
        <ChatArchiveChatList
          :loading="loadingCurrentChats"
          :rows="currentOwnerChatRows"
          scrollable
          :empty-title="t`当前角色没有可阅读的聊天`"
          @select="openCurrentOwnerChat"
        />
      </article>

      <EmptyState
        v-if="activeTab === 'current' && !currentChatRow && !loadingCharacters"
        :title="t`酒馆当前没有打开角色聊天`"
      />

      <div
        v-if="activeTab !== 'current' && loadingCharacters && !visibleOwners.length"
        class="pc-directory-list pc-owner-list"
        aria-hidden="true"
      >
        <div v-for="index in 6" :key="index" class="pc-skeleton-row">
          <span class="pc-skeleton-block pc-skeleton-avatar"></span>
          <span class="pc-skeleton-lines">
            <span class="pc-skeleton-block pc-skeleton-line"></span>
            <span class="pc-skeleton-block pc-skeleton-line short"></span>
          </span>
        </div>
      </div>

      <EmptyState
        v-if="activeTab !== 'current' && !visibleOwners.length && !loadingCharacters"
        :title="activeTab === 'used' ? t`还没有用过手机创作的角色` : t`没有未使用角色`"
      />

      <div v-else-if="activeTab !== 'current'" class="pc-directory-list pc-owner-list">
        <button
          v-for="owner in renderedOwners"
          :key="owner.key"
          class="pc-list-row pc-owner-row"
          type="button"
          @click="openOwner(owner)"
        >
          <span class="pc-owner-avatar">
            <img
              v-if="owner.avatarUrl && !failedAvatars.has(owner.key)"
              :src="owner.avatarUrl"
              :alt="owner.name"
              decoding="async"
              loading="lazy"
              @error="markAvatarFailed(owner.key)"
            />
            <span v-else>{{ owner.initial }}</span>
          </span>
          <span class="pc-owner-main">
            <strong>{{ owner.name }}</strong>
            <small>{{ formatOwnerSummary(owner) }}</small>
          </span>
          <i class="fa-solid fa-chevron-right"></i>
        </button>
        <button v-if="hiddenOwnerCount" class="pc-soft-btn pc-load-more" type="button" @click="loadMoreOwners">
          {{ t`加载更多角色` }}（{{ hiddenOwnerCount }}）
        </button>
      </div>
    </section>

    <section v-else-if="route.page === 'chats' && activeOwner" class="pc-archive-page">
      <div class="pc-compact-toolbar pc-directory-toolbar pc-archive-toolbar">
        <span class="pc-directory-count">{{ chatRows.length }} {{ t`个聊天` }}</span>
        <ActionMenu icon-only label="管理聊天" icon="fa-solid fa-bars"
          ><button type="button" :disabled="!selectableChatIds.length" @click="chatSelection.start()">
            <i class="fa-solid fa-list-check"></i>批量删除
          </button></ActionMenu
        >
        <button
          class="pc-icon-btn"
          type="button"
          :aria-label="t`刷新聊天`"
          :disabled="loadingChats"
          :title="t`刷新聊天`"
          @click="loadChatsForActiveOwner(true)"
        >
          <i :class="['fa-solid fa-rotate-right', { spinning: loadingChats }]"></i>
        </button>
      </div>

      <BulkSelectionBar
        v-if="chatSelection.active.value"
        :all-selected="chatSelection.allSelected.value"
        :selected-count="chatSelection.selectedIds.value.length"
        :total-count="selectableChatIds.length"
        @cancel="chatSelection.cancel"
        @toggle-all="chatSelection.toggleAll"
        @remove="requestChatDeletion(chatRows.filter(chat => chatSelection.selectedIdSet.value.has(chat.key)))"
      />
      <ChatArchiveChatList
        :loading="loadingChats"
        :rows="chatRows"
        :selection="chatSelection.active.value"
        :selected-ids="chatSelection.selectedIds.value"
        :selectable-ids="selectableChatIds"
        @toggle="chatSelection.setSelected"
        @select="openChat"
      />
    </section>

    <section v-else-if="route.page === 'detail' && activeOwner && selectedChat" class="pc-archive-page">
      <p v-if="!selectedChat.exists">聊天已不存在，仅保留插件资料</p>
      <article class="pc-page-section pc-floor-backup-card">
        <div class="pc-domain-head">
          <div>
            <strong>{{ t`聊天楼层备份` }}</strong>
            <small>{{ floorBackupSummary }}</small>
          </div>
          <div class="pc-archive-card-tools">
            <div class="pc-archive-more-wrap">
              <button
                class="pc-icon-btn"
                type="button"
                :title="t`更多备份操作`"
                :aria-label="t`更多备份操作`"
                :aria-expanded="openBackupMenu === 'detail'"
                @click.stop="toggleBackupMenu('detail')"
              >
                <i class="fa-solid fa-ellipsis"></i>
              </button>
              <div v-if="openBackupMenu === 'detail'" class="pc-archive-more-menu" role="menu">
                <button
                  class="pc-archive-more-item"
                  type="button"
                  role="menuitem"
                  :disabled="!selectedFloorBackup"
                  @click="runBackupMenuAction(exportSelectedFloorBackup)"
                >
                  <i class="fa-solid fa-file-export"></i>
                  <span>{{ t`导出备份` }}</span>
                </button>
                <button
                  class="pc-archive-more-item"
                  type="button"
                  role="menuitem"
                  @click="runBackupMenuAction(() => floorBackupInputEl?.click())"
                >
                  <i class="fa-solid fa-file-import"></i>
                  <span>{{ t`导入备份` }}</span>
                </button>
                <button
                  class="pc-archive-more-item danger"
                  type="button"
                  role="menuitem"
                  :disabled="!selectedFloorBackup"
                  @click="runBackupMenuAction(deleteSelectedFloorBackup)"
                >
                  <i class="fa-solid fa-trash-can"></i>
                  <span>{{ t`删除备份` }}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
        <div class="pc-archive-backup-actions">
          <button
            class="pc-primary-btn"
            type="button"
            :disabled="!isSelectedCurrentChat || savingFloorBackup"
            @click="saveCurrentFloorBackup"
          >
            {{ savingFloorBackup ? t`保存中…` : t`立即备份` }}
          </button>
          <button class="pc-soft-btn" type="button" :disabled="!selectedFloorBackup" @click="openFloorBackup">
            {{ t`阅读备份` }}
          </button>
          <button class="pc-soft-btn" type="button" :disabled="!canRenameSelectedChat" @click="renameSelectedChat">
            {{ t`聊天改名` }}
          </button>
          <button
            class="pc-soft-btn danger"
            type="button"
            :disabled="!selectedChat.exists || (isSelectedCurrentChat && deletionGenerationBusy)"
            @click="requestChatDeletion([selectedChat])"
          >
            <i class="fa-solid fa-trash"></i>删除聊天
          </button>
        </div>
        <input
          ref="floorBackupInputEl"
          class="pc-hidden-input"
          type="file"
          accept="application/json,.json"
          @change="onFloorBackupSelected"
        />
      </article>

      <div v-if="!isSelectedCurrentChat" class="pc-page-section pc-readonly-card">
        <div class="pc-readonly-copy">
          <strong>{{ t`非当前聊天` }}</strong>
          <p>{{ t`可查看和管理此聊天的档案；生成和楼层恢复需先切换到该聊天。` }}</p>
        </div>
        <div class="pc-readonly-actions">
          <button
            v-if="canMigrateSelectedChat"
            class="pc-icon-btn"
            type="button"
            :aria-label="t`迁移到当前聊天`"
            :disabled="migratingChat"
            :title="t`迁移到当前聊天`"
            @click="migrateSelectedChatToCurrent"
          >
            <i :class="['fa-solid', migratingChat ? 'fa-spinner spinning' : 'fa-right-left']"></i>
          </button>
          <button
            class="pc-icon-btn"
            type="button"
            :aria-label="t`跳转酒馆聊天`"
            :disabled="!canJumpSelectedChat"
            :title="t`跳转酒馆聊天`"
            @click="jumpSelectedChatToTavern"
          >
            <i class="fa-solid fa-arrow-up-right-from-square"></i>
          </button>
        </div>
      </div>

      <EmptyState v-if="!selectedDomains.length" :title="t`这个聊天还没有手机内容`" />

      <article v-for="domain in selectedDomains" :key="domain.appId" class="pc-page-section pc-domain-card">
        <div class="pc-domain-head">
          <strong>{{ domain.label }}</strong>
          <span>{{ formatDomainCount(domain) }}</span>
        </div>
        <div class="pc-directory-list pc-domain-items">
          <div v-for="item in domain.entries.slice(0, 8)" :key="item.id" class="pc-list-row pc-domain-item">
            <strong>{{ item.title }}</strong>
            <small>{{ item.subtitle }}</small>
          </div>
          <EmptyState v-if="domain.entries.length > 8" compact :title="`还有 ${domain.entries.length - 8} 项未展开`" />
        </div>
      </article>
    </section>

    <ChatArchiveFloorBackupPage
      v-else-if="route.page === 'floor-backup' && openedFloorBackup"
      :backup="openedFloorBackup"
      :export-backup="exportSelectedFloorBackup"
      :format-backup-time="formatBackupTime"
      :is-current-chat="isSelectedCurrentChat"
      :restore-backup="restoreSelectedFloorBackup"
      :restoring="restoringFloorBackup"
    />
  </section>
  <ChatDeleteModal
    v-if="deleteRequest"
    :owner="deleteRequest.owner"
    :chats="deleteRequest.chats"
    @close="deleteRequest = null"
    @finished="afterChatDeletion"
  />
</template>

<script setup lang="ts">
import EmptyState from '@/components/EmptyState.vue';
import ActionMenu from '@/components/ActionMenu.vue';
import BulkSelectionBar from '@/components/BulkSelectionBar.vue';
import ChatDeleteModal from './ChatDeleteModal.vue';
import { useBulkSelection } from '@/composables/useBulkSelection';
import { nativeChatIsGenerating } from './chatDeletion';
import { onTavernEvent } from '@/util/runtime';
import ChatArchiveChatList from '@/apps/archive/ChatArchiveChatList.vue';
import ChatArchiveFloorBackupPage from '@/apps/archive/ChatArchiveFloorBackupPage.vue';
import {
  useChatArchiveCatalogSession,
  type ArchiveOwner,
  type ArchiveChatRow,
} from '@/apps/archive/useChatArchiveCatalogSession';
import { areChatScopeKeysEquivalent } from '@/store/chatScoped';
import { useGenerationTaskStore } from '@/store/generationTasks';
import { usePhoneStore } from '@/store/phone';
import {
  getChatScopeMigrationSourceKeys,
  migratePhoneChatScopes,
  type TavernChatRenamedEvent,
} from '@/util/chatScopeRename';
import { createChatArchiveDomainReader, normalizeChatArchiveId } from '@/util/chatArchive';
import { jumpToTavernChat } from '@/util/tavernNavigation';
import {
  captureCurrentChatFloorBackup,
  deleteChatFloorBackup,
  downloadChatFloorBackup,
  getChatFloorBackup,
  getCurrentChatFloorMessageCount,
  rebindChatFloorBackupForImport,
  parseChatFloorBackupFile,
  restoreChatFloorBackupToCurrent,
  saveChatFloorBackup,
  type ChatFloorBackup,
} from '@/util/chatFloorBackup';
import { renameTavernCharacterChat } from '@/util/tavernChatRename';
import { onTavernChatRename } from '@/util/tavernChatRenameObserver';
import { reportFailure } from '@/util/feedback';
import { storeToRefs } from 'pinia';

const phone = usePhoneStore();
const generationTasks = useGenerationTaskStore();
const { currentRoute: route, currentTavernScopeKey } = storeToRefs(phone);
const {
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
  refreshActiveArchiveView,
  refreshSelectedChatRow,
  selectedChat,
  selectedDomains,
  visibleOwners,
} = useChatArchiveCatalogSession();
const nativeGenerationBusy = ref(false);
// 角色多时（作用域很多）一次性渲染会拖慢首屏，先渲染一页，按需追加。
const OWNER_PAGE_SIZE = 30;
const ownerRenderLimit = ref(OWNER_PAGE_SIZE);
const renderedOwners = computed(() => visibleOwners.value.slice(0, ownerRenderLimit.value));
const hiddenOwnerCount = computed(() => Math.max(0, visibleOwners.value.length - ownerRenderLimit.value));
watch([activeTab, ownerQuery], () => {
  ownerRenderLimit.value = OWNER_PAGE_SIZE;
});
function loadMoreOwners() {
  ownerRenderLimit.value += OWNER_PAGE_SIZE;
}
const renamingChat = ref(false);
const deletionGenerationBusy = computed(() => nativeGenerationBusy.value || generationTasks.runningTasks.length > 0);
const generationListeners = [
  onTavernEvent('GENERATION_STARTED', (_type?: unknown, _options?: unknown, dryRun?: unknown) => {
    if (dryRun) return;
    // 酒馆在 dryRun 组装提示词或被斜杠命令提前中止时也会触发 GENERATION_STARTED 且不会发结束事件，
    // 直接核对酒馆真实 isGenerating() 状态，避免把当前聊天的删除按钮误锁成灰色。
    void syncNativeGenerationBusy();
  }),
  onTavernEvent('GENERATION_ENDED', () => {
    void syncNativeGenerationBusy();
  }),
  onTavernEvent('GENERATION_STOPPED', () => {
    void syncNativeGenerationBusy();
  }),
  onTavernEvent('CHAT_CHANGED', () => {
    void syncNativeGenerationBusy();
  }),
];
function syncNativeGenerationBusy() {
  return nativeChatIsGenerating()
    .then(value => {
      nativeGenerationBusy.value = value;
    })
    .catch(() => {
      nativeGenerationBusy.value = false;
    });
}
onMounted(() => {
  void syncNativeGenerationBusy();
});
onActivated(() => {
  void syncNativeGenerationBusy();
  void refreshActiveArchiveView();
});
onBeforeUnmount(() => generationListeners.forEach(listener => listener.stop()));
const selectableChatIds = computed(() =>
  chatRows.value.filter(chat => chat.exists && !(chat.isCurrent && deletionGenerationBusy.value)).map(chat => chat.key),
);
const chatSelection = useBulkSelection(selectableChatIds);
const deleteRequest = shallowRef<{ owner: ArchiveOwner; chats: ArchiveChatRow[] } | null>(null);
watch(
  () => route.value.params?.ownerKey,
  () => chatSelection.cancel(),
);
function requestChatDeletion(chats: ArchiveChatRow[], owner: ArchiveOwner | null = activeOwner.value) {
  if (!owner || !chats.length) return;
  deleteRequest.value = {
    owner: { ...owner, aliases: new Set(owner.aliases) },
    chats: chats.map(chat => ({ ...chat })),
  };
}
async function afterChatDeletion() {
  chatSelection.cancel();
  await phone.syncCurrentTavernScope();
  await loadCharacters(true, { refreshTavernCharacters: false });
  if (currentOwner.value) await loadCurrentOwnerChats(true);
  await refreshSelectedChatRow();
  void syncNativeGenerationBusy();
  if (route.value.page === 'detail' && !selectedChat.value) {
    if (activeOwner.value) {
      phone.replacePage('chats', activeOwner.value.name, { ownerKey: activeOwner.value.key });
    } else {
      phone.replacePage('root', '聊天档案');
    }
  }
  if (route.value.appId !== 'archive') {
    deleteRequest.value = null;
  }
}
const migratingChat = ref(false);
const restoringFloorBackup = ref(false);
const savingFloorBackup = ref(false);
const openBackupMenu = ref<'current' | 'detail' | ''>('');

function toggleBackupMenu(menu: 'current' | 'detail') {
  openBackupMenu.value = openBackupMenu.value === menu ? '' : menu;
}

function closeBackupMenu() {
  openBackupMenu.value = '';
}

function runBackupMenuAction(action: () => unknown) {
  closeBackupMenu();
  void action();
}

function handleArchiveOutsidePointerDown(event: PointerEvent) {
  if (!openBackupMenu.value) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('.pc-archive-more-wrap')) return;
  closeBackupMenu();
}

function handleArchiveMenuKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !openBackupMenu.value) return;
  event.preventDefault();
  closeBackupMenu();
}

function handleArchiveMenuPhoneBack(event: Event) {
  if (!openBackupMenu.value) return;
  event.preventDefault();
  closeBackupMenu();
}

onMounted(() => {
  window.addEventListener('pointerdown', handleArchiveOutsidePointerDown);
  window.addEventListener('keydown', handleArchiveMenuKeydown);
  window.addEventListener('phone-before-back', handleArchiveMenuPhoneBack);
});
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', handleArchiveOutsidePointerDown);
  window.removeEventListener('keydown', handleArchiveMenuKeydown);
  window.removeEventListener('phone-before-back', handleArchiveMenuPhoneBack);
});
watch([() => route.value.page, activeTab], closeBackupMenu);
const floorBackupInputEl = ref<HTMLInputElement | null>(null);
const currentFloorBackupInputEl = ref<HTMLInputElement | null>(null);
const currentFloorBackup = computed(() => currentChatRow.value?.floorBackup ?? null);
const currentBackupIsLonger = computed(() =>
  Boolean(currentFloorBackup.value && currentFloorBackup.value.messageCount > getCurrentChatFloorMessageCount()),
);
const selectedFloorBackup = computed(() => selectedChat.value?.floorBackup ?? null);
const stopNativeChatRename = onTavernChatRename(payload => refreshArchiveAfterNativeChatRename(payload));
onBeforeUnmount(() => stopNativeChatRename.stop());
const floorBackupSummary = computed(() => {
  const backup = selectedFloorBackup.value;
  if (!backup)
    return isSelectedCurrentChat.value ? '尚无备份，可立即保存当前楼层' : '尚无备份；需先在酒馆打开该聊天才能建立';
  return `${backup.messageCount} 层 · ${formatBackupTime(backup.updatedAt)}`;
});
const isSelectedCurrentChat = computed(() =>
  Boolean(selectedChat.value && areChatScopeKeysEquivalent(selectedChat.value.scopeKey, currentTavernScopeKey.value)),
);
const canJumpSelectedChat = computed(() =>
  Boolean(
    selectedChat.value?.key &&
    selectedChat.value.key !== '__no_chat__' &&
    activeOwner.value &&
    activeOwner.value.characterId !== null,
  ),
);
const canRenameSelectedChat = computed(() =>
  Boolean(
    selectedChat.value?.key &&
    selectedChat.value.key !== '__no_chat__' &&
    activeOwner.value?.kind === 'char' &&
    activeOwner.value.characterId !== null,
  ),
);
const canRenameCurrentChat = computed(() =>
  Boolean(
    currentChatRow.value?.exists &&
    currentOwner.value?.kind === 'char' &&
    currentOwner.value.characterId !== null,
  ),
);
const canMigrateSelectedChat = computed(() => {
  if (!selectedChat.value?.isUsed || selectedChat.value.isCurrent || !activeOwner.value) return false;
  const target = currentScope.value;
  if (target.kind !== activeOwner.value.kind) return false;
  return activeOwner.value.aliases.has(target.ownerId);
});

async function openCurrentOwnerChat(chat: ArchiveChatRow) {
  const owner = currentOwner.value;
  if (!owner) return;
  await openChatForOwner(owner, chat);
}

async function randomCurrentOwnerChat() {
  const rows = currentOwnerChatRows.value;
  if (!rows.length) return;
  const index = Math.min(rows.length - 1, Math.floor(Math.random() * rows.length));
  const chat = rows[index];
  if (chat) await openCurrentOwnerChat(chat);
}

function formatBackupTime(value: string) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return '时间未知';
  return new Date(timestamp).toLocaleString('zh-CN', { hour12: false });
}

// 列表只拿索引；阅读/导出/插入时才按 key 取回楼层正文。
const openedFloorBackup = ref<ChatFloorBackup | null>(null);

async function loadFullFloorBackup(key: string) {
  const backup = await getChatFloorBackup(key);
  if (!backup) toastr.error('找不到这份楼层备份，可能已被删除');
  return backup;
}

async function openFloorBackup() {
  if (!selectedChat.value || !selectedFloorBackup.value) return;
  const backup = await loadFullFloorBackup(selectedFloorBackup.value.key);
  if (!backup) return;
  openedFloorBackup.value = backup;
  phone.pushPage('floor-backup', '阅读楼层备份', {
    chatKey: selectedChat.value.key,
    ownerKey: activeOwner.value?.key || '',
  });
}

async function exportSelectedFloorBackup() {
  const summary = selectedFloorBackup.value;
  if (!summary) return;
  const backup = await loadFullFloorBackup(summary.key);
  if (!backup) return;
  downloadChatFloorBackup(backup);
  toastr.success('已开始导出聊天楼层备份');
}

async function captureCurrentFloorBackupWithConfirmation() {
  let result = await captureCurrentChatFloorBackup();
  if (result.status === 'protected-smaller') {
    const confirmed = await phone.confirmNotice(
      `现有备份有 ${result.backup.messages.length} 层，当前聊天只有 ${result.currentMessageCount} 层。要确认用较短的当前聊天替换备份吗？`,
      { confirmLabel: '替换备份', kind: 'warning' },
    );
    if (!confirmed) return null;
    result = await captureCurrentChatFloorBackup({ force: true });
  }
  if (result.status === 'empty' || result.status === 'unavailable') {
    toastr.warning(result.status === 'empty' ? '当前聊天没有可备份的用户或 AI 楼层' : '当前聊天身份无法识别');
    return null;
  }
  return result;
}

async function saveCurrentFloorBackup() {
  if (!isSelectedCurrentChat.value || savingFloorBackup.value) return;
  savingFloorBackup.value = true;
  try {
    const result = await captureCurrentFloorBackupWithConfirmation();
    if (!result) return;
    await refreshSelectedChatRow();
    await loadCharacters(true, { refreshTavernCharacters: false });
    toastr.success(result.status === 'unchanged' ? '楼层备份已经是最新内容' : '已保存当前聊天楼层备份');
  } catch (caughtError) {
    reportFailure('保存聊天楼层备份', caughtError);
  } finally {
    savingFloorBackup.value = false;
  }
}

async function saveCurrentFloorBackupFromRoot() {
  if (!currentChatRow.value || savingFloorBackup.value) return;
  savingFloorBackup.value = true;
  try {
    const result = await captureCurrentFloorBackupWithConfirmation();
    if (!result) return;
    await loadCharacters(true, { refreshTavernCharacters: false });
    if (currentOwner.value) await loadCurrentOwnerChats(true);
    toastr.success(result.status === 'unchanged' ? '楼层备份已经是最新内容' : '已保存当前聊天楼层备份');
  } catch (caughtError) {
    reportFailure('保存聊天楼层备份', caughtError);
  } finally {
    savingFloorBackup.value = false;
  }
}

async function openCurrentChatDetail() {
  const owner = currentOwner.value;
  const chatId = currentChatRow.value?.key;
  if (!owner || !chatId) return false;
  selectedChat.value = null;
  selectedDomains.value = [];
  chatRows.value = [];
  phone.pushPage('chats', owner.name, { ownerKey: owner.key });
  await nextTick();
  await loadChatsForActiveOwner(true);
  const row = chatRows.value.find(chat => chat.key === chatId || chat.isCurrent);
  if (!row) {
    toastr.error('无法在角色聊天列表中定位当前聊天');
    return false;
  }
  await openChat(row);
  return true;
}

async function openCurrentFloorBackup() {
  if (!currentFloorBackup.value || !(await openCurrentChatDetail())) return;
  openFloorBackup();
}

async function exportCurrentFloorBackup() {
  const summary = currentFloorBackup.value;
  if (!summary) return;
  const backup = await loadFullFloorBackup(summary.key);
  if (!backup) return;
  downloadChatFloorBackup(backup);
  toastr.success('已开始导出聊天楼层备份，未覆盖现有备份');
}

async function importFloorBackupFor(file: File, owner: ArchiveOwner, chat: ArchiveChatRow) {
  const backup = rebindChatFloorBackupForImport(await parseChatFloorBackupFile(file), {
    aliases: owner.aliases,
    avatar: owner.avatar,
    ownerId: owner.ownerId,
    name: owner.name,
    chatId: chat.key,
    chatTitle: chat.title,
    kind: owner.kind,
  });
  const existing = chat.floorBackup;
  if (
    existing &&
    !(await phone.confirmNotice(
      `当前已有 ${existing.messageCount} 层的备份。要用导入文件中的 ${backup.messages.length} 层替换吗？`,
      { confirmLabel: '导入并替换', kind: 'warning' },
    ))
  ) {
    return false;
  }
  await saveChatFloorBackup(backup);
  return true;
}

async function onFloorBackupSelected(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const owner = activeOwner.value;
  const chat = selectedChat.value;
  if (!file || !owner || !chat) return;
  try {
    if (!(await importFloorBackupFor(file, owner, chat))) return;
    await refreshSelectedChatRow();
    await loadCharacters(true, { refreshTavernCharacters: false });
    toastr.success('已导入到本地备份库，尚未写入聊天');
  } catch (caughtError) {
    reportFailure('导入聊天楼层备份', caughtError);
  }
}

async function onCurrentFloorBackupSelected(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const owner = currentOwner.value;
  const chat = currentChatRow.value;
  if (!file || !owner || !chat) return;
  try {
    if (!(await importFloorBackupFor(file, owner, chat))) return;
    await loadCharacters(true, { refreshTavernCharacters: false });
    if (currentOwner.value) await loadCurrentOwnerChats(true);
    toastr.success('已导入到当前聊天的本地备份位置，尚未写入真实楼层');
  } catch (caughtError) {
    reportFailure('导入聊天楼层备份', caughtError);
  }
}

async function restoreSelectedFloorBackup() {
  const summary = selectedFloorBackup.value;
  if (!summary || restoringFloorBackup.value) return;
  if (!isSelectedCurrentChat.value) {
    toastr.error('酒馆当前打开的不是这份档案对应的聊天，不能插入');
    return;
  }
  const backup = await loadFullFloorBackup(summary.key);
  if (backup) await restoreFloorBackup(backup);
}

async function restoreCurrentFloorBackup() {
  const summary = currentFloorBackup.value;
  if (!summary || restoringFloorBackup.value) return;
  const backup = await loadFullFloorBackup(summary.key);
  if (backup) await restoreFloorBackup(backup);
}

async function restoreFloorBackup(backup: ChatFloorBackup) {
  if (generationTasks.hasRunningTasks) {
    toastr.warning('请先暂停正在运行的生成任务，再插入聊天楼层');
    return;
  }
  await phone.syncCurrentTavernScope(true);
  const confirmed = await phone.confirmNotice(
    `确认把备份中的 ${backup.messages.length} 个用户/AI 楼层插入当前空聊天吗？程序会再次检查聊天确实为空。`,
    { confirmLabel: '插入空聊天', kind: 'warning' },
  );
  if (!confirmed) return;

  restoringFloorBackup.value = true;
  try {
    await restoreChatFloorBackupToCurrent(backup);
    await phone.syncCurrentTavernScope(true);
    toastr.success(`已插入 ${backup.messages.length} 个聊天楼层`);
  } catch (caughtError) {
    reportFailure('插入聊天楼层', caughtError);
  } finally {
    restoringFloorBackup.value = false;
  }
}

async function deleteSelectedFloorBackup() {
  const backup = selectedFloorBackup.value;
  if (!backup) return;
  const confirmed = await phone.confirmNotice(
    `删除“${backup.chat.title || backup.chat.id}”的本地楼层备份？这不会删除酒馆聊天，但删除后只能重新导入或重新备份。`,
    { confirmLabel: '删除备份', kind: 'warning' },
  );
  if (!confirmed) return;
  try {
    await deleteChatFloorBackup(backup.key);
    await refreshSelectedChatRow();
    await loadCharacters(true, { refreshTavernCharacters: false });
    if (route.value.page === 'detail' && !selectedChat.value) {
      if (activeOwner.value) {
        phone.replacePage('chats', activeOwner.value.name, { ownerKey: activeOwner.value.key });
      } else {
        phone.replacePage('root', '聊天档案');
      }
    }
    toastr.success('已删除本地楼层备份');
  } catch (caughtError) {
    reportFailure('删除本地楼层备份', caughtError);
  }
}

async function renameChat(owner: ArchiveOwner, chat: ArchiveChatRow) {
  if (owner.kind !== 'char' || owner.characterId === null) {
    toastr.error('群聊聊天暂不支持改名');
    return null;
  }
  const currentName = normalizeChatArchiveId(chat.title);
  const requested = await phone.promptNotice('输入新的酒馆聊天名。改名成功后，手机内容与本地楼层备份会一起迁移。', {
    confirmLabel: '改名',
    initialValue: currentName,
    placeholder: '聊天名',
    title: '聊天改名',
  });
  const newName = requested?.trim();
  if (!newName || normalizeChatArchiveId(newName) === currentName) return null;
  const confirmed = await phone.confirmNotice(`确认把“${currentName}”改名为“${newName}”吗？`, {
    confirmLabel: '确认改名',
    kind: 'warning',
  });
  if (!confirmed) return null;

  try {
    const renamedName = await renameTavernCharacterChat({
      avatar: owner.avatar,
      characterId: owner.characterId,
      isCurrent: chat.isCurrent,
      newName,
      oldName: chat.key,
    });
    if (chat.isCurrent) await phone.syncCurrentTavernScope(true);
    await loadFloorBackupsSafe(true).then(backups => (floorBackups.value = backups));
    owner.usedChatIds.delete(normalizeChatArchiveId(chat.key));
    owner.usedChatIds.add(normalizeChatArchiveId(renamedName));
    await loadChatsForActiveOwner(true);
    toastr.success(`聊天已改名为“${renamedName}”`);
    return renamedName;
  } catch (caughtError) {
    reportFailure('聊天改名', caughtError);
    return null;
  }
}

async function renameSelectedChat() {
  const owner = activeOwner.value;
  const chat = selectedChat.value;
  if (!owner || !chat || !canRenameSelectedChat.value || renamingChat.value) return;
  renamingChat.value = true;
  try {
    const renamedName = await renameChat(owner, chat);
    if (!renamedName) return;
    const renamedChat = chatRows.value.find(item => item.key === normalizeChatArchiveId(renamedName)) ?? null;
    selectedChat.value = renamedChat;
    selectedDomains.value = renamedChat?.domains ?? [];
    if (renamedChat) {
      await phone.setViewingScope(renamedChat.scopeKey, { chatTitle: renamedChat.title, ownerName: owner.name }, true);
      phone.replacePage('detail', renamedChat.title, { chatKey: renamedChat.key, ownerKey: owner.key });
    }
  } finally {
    renamingChat.value = false;
  }
}

async function renameCurrentChat() {
  const owner = currentOwner.value;
  const chat = currentChatRow.value;
  if (!owner || !chat || !canRenameCurrentChat.value || renamingChat.value) return;
  renamingChat.value = true;
  try {
    if (!(await renameChat(owner, chat))) return;
    await Promise.all([loadCharacters(true), loadCurrentOwnerChats(true)]);
  } finally {
    renamingChat.value = false;
  }
}

function isRenameForOwner(owner: ArchiveOwner, payload: TavernChatRenamedEvent) {
  if (owner.kind !== 'char' || !payload.avatarId) return false;
  const avatar = payload.avatarId.trim().toLowerCase();
  const avatarWithoutExtension = avatar.replace(/\.[^/.]+$/, '');
  return [...owner.aliases, owner.avatar].some(alias => {
    const normalized = alias.trim().toLowerCase();
    return normalized === avatar || normalized.replace(/\.[^/.]+$/, '') === avatarWithoutExtension;
  });
}

async function refreshArchiveAfterNativeChatRename(payload: TavernChatRenamedEvent) {
  const owner = activeOwner.value;
  const oldChatId = normalizeChatArchiveId(payload.oldFileName ?? '');
  const newChatId = normalizeChatArchiveId(payload.newFileName ?? '');
  if (!owner || !oldChatId || !newChatId || !isRenameForOwner(owner, payload)) return;

  const ownerKey = owner.key;
  const selectedPage = route.value.page;
  const selectedChatId = normalizeChatArchiveId(route.value.params?.chatKey ?? selectedChat.value?.key ?? '');
  const shouldFollowRename =
    (selectedPage === 'detail' || selectedPage === 'floor-backup') && selectedChatId === oldChatId;
  await loadCharacters(true);
  if (activeOwner.value?.key !== ownerKey) return;
  await loadChatsForActiveOwner(true);
  if (!shouldFollowRename) return;

  const renamedChat = chatRows.value.find(item => item.key === newChatId) ?? null;
  selectedChat.value = renamedChat;
  selectedDomains.value = renamedChat?.domains ?? [];
  if (!renamedChat) return;
  await phone.setViewingScope(renamedChat.scopeKey, { chatTitle: renamedChat.title, ownerName: owner.name }, true);
  phone.replacePage(selectedPage, renamedChat.title, { chatKey: renamedChat.key, ownerKey });
}

async function jumpSelectedChatToTavern() {
  const owner = activeOwner.value;
  const chat = selectedChat.value;
  if (!owner || !chat) return;

  try {
    await jumpToTavernChat({
      avatar: owner.avatar,
      chatFile: chat.key,
      characterId: owner.characterId,
      ownerName: owner.name,
    });
    phone.closePhone();
    window.setTimeout(() => void phone.syncCurrentTavernScope(true), 2400);
    toastr.success('正在跳转到酒馆聊天');
  } catch (caughtError) {
    const message = caughtError instanceof Error ? caughtError.message : '跳转酒馆聊天失败';
    toastr.error(message);
  }
}

async function migrateSelectedChatToCurrent() {
  const sourceChat = selectedChat.value;
  const owner = activeOwner.value;
  if (!sourceChat || !owner || migratingChat.value) return;

  await phone.syncCurrentTavernScope();
  const targetScopeKey = currentTavernScopeKey.value;
  const targetDomains = createChatArchiveDomainReader().getDomains(targetScopeKey);
  if (targetDomains.length) {
    toastr.error('当前聊天已经有手机内容。为避免覆盖，请先整理或备份当前聊天后再迁移。');
    return;
  }

  const sourceScopeKeys = getChatScopeMigrationSourceKeys(sourceChat.scopeKey, targetScopeKey);
  if (!sourceScopeKeys.length) {
    toastr.error('旧档案与当前聊天不属于同一角色卡，无法迁移。');
    return;
  }
  const confirmed = await phone.confirmNotice(
    `把“${sourceChat.title}”的手机内容迁移到当前聊天吗？迁移后旧档案将不再保留。`,
    {
      confirmLabel: '迁移',
      kind: 'warning',
      title: '迁移手机内容？',
    },
  );
  if (!confirmed) return;

  migratingChat.value = true;
  try {
    const result = migratePhoneChatScopes(sourceScopeKeys, targetScopeKey);
    if (!result.migrated) {
      toastr.warning('没有找到可迁移的旧档案数据。');
      return;
    }

    await phone.setViewingScope(targetScopeKey, { chatTitle: '当前聊天', ownerName: owner.name }, true);
    await loadChatsForActiveOwner(true);
    const currentChat = chatRows.value.find(chat => chat.isCurrent);
    if (currentChat) {
      selectedChat.value = currentChat;
      selectedDomains.value = currentChat.domains;
      phone.replacePage('detail', currentChat.title, {
        chatKey: currentChat.key,
        ownerKey: owner.key,
      });
    }
    toastr.success('旧档案已迁移到当前聊天。');
  } finally {
    migratingChat.value = false;
  }
}
</script>

<style scoped>
.pc-archive-app,
.pc-archive-page {
  min-height: 100%;
}

.pc-archive-page,
.pc-domain-items {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pc-status-card {
  border: 1px solid var(--pc-border);
  border-radius: var(--pc-card-radius);
  background: var(--pc-surface);
}

.pc-archive-search-row,
.pc-archive-toolbar {
  min-width: 0;
}

.pc-archive-search-row,
.pc-domain-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.pc-archive-search-row .pc-search-field {
  min-width: 0;
  flex: 1 1 auto;
}

.pc-status-card p,
.pc-owner-main small,
.pc-readonly-card p,
.pc-domain-head span,
.pc-domain-item small {
  color: var(--pc-muted);
}

.pc-tab-row {
  width: 100%;
}

.pc-icon-btn .spinning {
  animation: pc-archive-spin 0.9s linear infinite;
}

@keyframes pc-archive-spin {
  to {
    transform: rotate(360deg);
  }
}

.pc-current-chat-card {
  display: grid;
  gap: 12px;
}

.pc-current-chat-heading {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.pc-current-chat-heading > .pc-owner-main {
  flex: 1 1 auto;
  min-width: 0;
}

.pc-archive-card-tools {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  margin-left: auto;
}

.pc-archive-more-wrap {
  position: relative;
}

.pc-archive-more-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 24;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 148px;
  padding: 5px;
  border: 1px solid var(--pc-border);
  border-radius: min(var(--pc-control-radius), 10px);
  background: var(--pc-bg);
  box-shadow: 0 10px 26px color-mix(in srgb, var(--pc-text) 16%, transparent 84%);
}

.pc-archive-more-item {
  /* ui-reuse-allow: overflow menu item resets native button chrome inside floating menu. */
  appearance: none;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 34px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--pc-text);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  text-align: left;
  white-space: nowrap;
}

.pc-archive-more-item:hover:not(:disabled) {
  background: color-mix(in srgb, var(--pc-surface-strong) 84%, transparent 16%);
}

.pc-archive-more-item.danger {
  color: var(--pc-danger);
}

.pc-archive-more-item:disabled {
  cursor: default;
  opacity: 0.45;
}

.pc-owner-row {
  grid-template-columns: 40px minmax(0, 1fr) 18px;
  min-height: 56px;
  gap: 10px;
  padding: 8px 0;
}

.pc-owner-avatar {
  width: 40px;
  height: 40px;
  border-radius: min(var(--pc-control-radius), 8px);
  display: grid;
  place-items: center;
  background: color-mix(in srgb, #2d9cdb 16%, var(--pc-surface) 84%);
  color: #2d9cdb;
  font-weight: 700;
  overflow: hidden;
}

.pc-owner-avatar img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}

.pc-owner-main {
  min-width: 0;
  flex: 1 1 auto;
  display: grid;
  gap: 2px;
}

.pc-owner-main strong {
  font-size: 15px;
  line-height: 1.35;
}

.pc-owner-main small {
  font-size: 12px;
  line-height: 1.3;
}

.pc-owner-row > i {
  justify-self: end;
  color: var(--pc-muted);
  font-size: 13px;
}

.pc-owner-main strong,
.pc-owner-main small,
.pc-domain-item strong,
.pc-domain-item small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pc-current-backup-status {
  min-width: 0;
}

.pc-current-backup-status.danger {
  border-color: color-mix(in srgb, var(--pc-danger) 48%, var(--pc-border) 52%);
}

.pc-current-backup-status p {
  margin: 4px 0 0;
  overflow-wrap: anywhere;
}

.pc-current-chat-browser {
  min-height: 0;
}

.pc-readonly-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom-color: color-mix(in srgb, #f5a623 55%, var(--pc-border) 45%);
}

.pc-readonly-copy {
  min-width: 0;
}

.pc-readonly-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 8px;
}

.pc-domain-head {
  align-items: baseline;
}

.pc-domain-head > div {
  min-width: 0;
  display: grid;
  gap: 3px;
}

.pc-domain-head small {
  color: var(--pc-muted);
}

.pc-floor-backup-card .pc-domain-head {
  align-items: center;
}

.pc-archive-backup-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.pc-archive-backup-actions > button {
  min-width: 0;
}

.pc-domain-item {
  display: block;
}

.pc-load-more {
  justify-self: center;
  margin: 10px 0 4px;
}
</style>
