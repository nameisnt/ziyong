<template>
  <div class="pc-settings-panel-stack pc-data-management-page">
    <section class="pc-page-section">
      <div class="pc-row pc-row-top">
        <div>
          <strong>备份与恢复</strong>
          <span class="pc-context-meta">{{ currentChatLabel }}</span>
          <span class="pc-context-meta">
            换设备或存电脑用这里：导出多文件 ZIP 压缩包。平时防丢与自动快照请用「插件文件仓库」。
          </span>
        </div>
        <span class="pc-tag">{{ formatSize(storageBreakdown.settingsBytes + storageBreakdown.scopeFilesBytes) }}</span>
      </div>
      <div class="pc-data-table" role="table" aria-label="App 内容统计">
        <div class="pc-data-table-row head" role="row">
          <span role="columnheader">App</span>
          <span role="columnheader">当前</span>
          <span role="columnheader">全部</span>
        </div>
        <div v-for="domain in contentRows" :key="domain.id" class="pc-data-table-row" role="row">
          <strong role="cell">{{ domain.label }}</strong>
          <span role="cell">{{ domain.current.items }}</span>
          <span role="cell">{{ domain.overview.items }}</span>
        </div>
        <div v-if="!contentRows.length" class="pc-data-table-empty">暂无已保存内容</div>
      </div>
      <div class="pc-data-action-grid">
        <button
          class="pc-soft-btn"
          type="button"
          :disabled="backupBusy"
          title="导出手机配置、全部聊天文件与插件预设（多文件 ZIP 压缩包）"
          @click="downloadBackup"
        >
          导出全部
        </button>
        <button
          class="pc-soft-btn"
          type="button"
          :disabled="backupBusy"
          title="导出当前聊天创作内容"
          @click="downloadCurrentBackup"
        >
          导出当前
        </button>
        <button
          class="pc-soft-btn"
          type="button"
          :disabled="backupBusy"
          title="支持直接导入 .zip 压缩包或旧版 .json 到当前聊天"
          @click="openBackupImport('scope')"
        >
          导入当前
        </button>
        <button
          class="pc-soft-btn"
          type="button"
          :disabled="backupBusy"
          title="支持直接导入 .zip 压缩包或旧版 .json 完整恢复"
          @click="openBackupImport('full')"
        >
          完整恢复
        </button>
      </div>
      <span v-if="backupProgressText" class="pc-context-meta">{{ backupProgressText }}</span>
      <input
        ref="backupInputEl"
        class="pc-hidden-input"
        type="file"
        accept="application/zip,.zip,application/json,.json"
        @change="onBackupSelected"
      />
    </section>

    <section class="pc-page-section">
      <div class="pc-row pc-row-top">
        <div>
          <strong>空间瘦身与清理</strong>
          <span class="pc-context-meta">
            独立文件 {{ storageBreakdown.scopeFileCount }} 个（{{ formatSize(storageBreakdown.scopeFilesBytes) }}） ·
            设置索引 {{ formatSize(storageBreakdown.settingsBytes) }}
          </span>
        </div>
      </div>

      <button
        v-if="storageBreakdown.inlineScopeCount > 0"
        class="pc-soft-btn"
        type="button"
        :disabled="cleanupBusy"
        @click="runLegacyInlineMigration"
      >
        将旧版内联数据迁移到独立文件（{{ storageBreakdown.inlineScopeCount }} 份 ·
        {{ formatSize(storageBreakdown.inlineScopeBytes) }}）
      </button>

      <div class="pc-cleanup-group">
        <div class="pc-cleanup-head">
          <strong>清理思维链</strong>
          <span class="pc-context-meta">仅删除 AI 思考过程，不影响已生成的正文</span>
        </div>
        <div class="pc-data-action-grid">
          <button
            class="pc-soft-btn"
            type="button"
            :disabled="cleanupBusy"
            @click="runBulkReasoningCleanup('current')"
          >
            清理当前聊天
          </button>
          <button
            class="pc-soft-btn"
            type="button"
            :disabled="cleanupBusy"
            @click="runBulkReasoningCleanup('all')"
          >
            清理全部聊天
          </button>
        </div>
      </div>

      <div class="pc-cleanup-group">
        <div class="pc-cleanup-head">
          <strong>清理历史版本（仅保留当前版本）</strong>
          <span class="pc-context-meta">保留每条内容当前正在使用的版本，删除其余旧版本</span>
        </div>
        <div class="pc-data-action-grid">
          <button
            class="pc-soft-btn"
            type="button"
            :disabled="cleanupBusy"
            @click="runBulkVersionsCleanup('current')"
          >
            清理当前聊天
          </button>
          <button
            class="pc-soft-btn"
            type="button"
            :disabled="cleanupBusy"
            @click="runBulkVersionsCleanup('all')"
          >
            清理全部聊天
          </button>
        </div>
      </div>

      <details v-if="chatStorageBreakdown.length" class="pc-cleanup-group pc-chat-slim-details">
        <summary class="pc-chat-slim-summary">
          <strong>按聊天定向瘦身</strong>
          <span class="pc-context-meta">{{ `共 ${chatStorageBreakdown.length} 个聊天 · 按体积从大到小排序` }}</span>
        </summary>
        <div class="pc-chat-slim-toolbar">
          <span class="pc-context-meta">已选 {{ selectedCleanupScopeKeys.length }} 个聊天</span>
          <div class="pc-chat-slim-select-actions">
            <button
              class="pc-soft-btn compact"
              type="button"
              :disabled="cleanupBusy"
              @click="selectAllCleanupScopes"
            >
              全选
            </button>
            <button
              class="pc-soft-btn compact"
              type="button"
              :disabled="cleanupBusy || !selectedCleanupScopeKeys.length"
              @click="clearCleanupScopeSelection"
            >
              清空
            </button>
          </div>
        </div>
        <div class="pc-chat-slim-list">
          <label v-for="item in chatStorageBreakdown" :key="item.scopeKey" class="pc-chat-slim-row">
            <input
              type="checkbox"
              :checked="selectedCleanupScopeSet.has(item.scopeKey)"
              :disabled="cleanupBusy"
              @change="toggleCleanupScope(item.scopeKey)"
            />
            <span class="pc-chat-slim-copy">
              <strong>
                <span>{{ formatChatBreakdownLabel(item) }}</span>
                <span v-if="item.isCurrent" class="pc-chat-slim-current">当前</span>
              </strong>
              <small>{{
                `${item.scopeFileCount} 个独立文件${item.inlineScopeCount ? ` · ${item.inlineScopeCount} 份旧内联` : ''}`
              }}</small>
            </span>
            <span class="pc-tag">{{ formatSize(item.totalBytes) }}</span>
          </label>
        </div>
        <div class="pc-data-action-grid">
          <button
            class="pc-soft-btn"
            type="button"
            :disabled="cleanupBusy || !selectedCleanupScopeKeys.length"
            @click="runSelectedReasoningCleanup"
          >
            清理已选思维链
          </button>
          <button
            class="pc-soft-btn"
            type="button"
            :disabled="cleanupBusy || !selectedCleanupScopeKeys.length"
            @click="runSelectedVersionsCleanup"
          >
            已选仅保留当前版本
          </button>
        </div>
      </details>
    </section>

    <Teleport v-if="scopePickerOpen" to="#tavern-phone-root .pc-phone-shell">
      <div class="pc-modal-backdrop" role="presentation" @click.self="resolveScopePicker(null)">
        <section
          ref="scopePickerDialogRef"
          class="pc-modal-dialog pc-scope-picker-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="选择要导入的聊天来源"
          tabindex="-1"
        >
          <header class="pc-scope-picker-head">
            <div>
              <strong>选择要导入的聊天</strong>
              <span class="pc-context-meta">点击要导入到当前聊天的备份来源</span>
            </div>
            <button
              class="pc-icon-btn"
              type="button"
              title="关闭"
              aria-label="关闭"
              @click="resolveScopePicker(null)"
            >
              <i class="fa-solid fa-xmark"></i>
            </button>
          </header>

          <label v-if="scopePickerOptions.length > 3" class="pc-search-field">
            <i class="fa-solid fa-magnifying-glass"></i>
            <input v-model="scopePickerQuery" type="search" placeholder="搜索角色或聊天名" />
            <button
              v-if="scopePickerQuery"
              class="pc-icon-btn"
              type="button"
              title="清空搜索"
              aria-label="清空搜索"
              @click="scopePickerQuery = ''"
            >
              <i class="fa-solid fa-xmark"></i>
            </button>
          </label>

          <div class="pc-scope-picker-list">
            <button
              v-for="option in filteredScopePickerOptions"
              :key="option.scopeKey"
              class="pc-list-row pc-scope-picker-row"
              type="button"
              @click="resolveScopePicker(option)"
            >
              <span class="pc-scope-picker-copy">
                <strong>{{ option.label }}</strong>
                <small>{{ option.domainLabels.join('、') || '创作内容' }} · {{ option.items }} 项</small>
              </span>
              <i class="fa-solid fa-chevron-right"></i>
            </button>
            <div v-if="!filteredScopePickerOptions.length" class="pc-data-table-empty">没有匹配的聊天来源</div>
          </div>
        </section>
      </div>
    </Teleport>

  </div>
</template>

<script setup lang="ts">
import { usePhoneModalLifecycle } from '@/composables/usePhoneModalLifecycle';
import {
  getRegisteredPhoneContentStats,
  type PhoneContentStatsContribution,
} from '@/core/appRegistry';
import { useBaguStore } from '@/store/bagu';
import { getCurrentChatScopeKey } from '@/store/chatScoped';
import { useFavoritesStore } from '@/store/favorites';
import { useGenerationTaskStore } from '@/store/generationTasks';
import { usePhoneStore } from '@/store/phone';
import { usePromptStore } from '@/store/prompts';
import { useReaderStore } from '@/store/reader';
import { useRecoveryStore } from '@/store/recovery';
import { useSettingsStore } from '@/store/settings';
import {
  applyPhoneBackup,
  downloadCurrentChatPhoneBackup,
  downloadPhoneBackup,
  importPhoneBackupScopeToCurrentChat,
  listPhoneBackupScopeOptions,
  parsePhoneBackupFile,
  planPhoneBackupScopeImport,
  planPhoneFullBackupImport,
  type PhoneBackupImportPlan,
  type PhoneBackupScopeOption,
} from '@/util/backup';
import { parseChatScopeKey } from '@/util/chatArchive';
import { getOptionalGlobalValue } from '@/util/runtime';
import { reportFailure } from '@/util/feedback';
import {
  executeBulkOldVersionsCleanup,
  executeBulkReasoningCleanup,
  getStorageBreakdown,
  listChatStorageBreakdown,
  migrateAllLegacyInlineScopes,
  scanBulkOldVersionsCleanup,
  scanBulkReasoningCleanup,
  type ChatStorageBreakdownItem,
  type StorageCleanupScopeMode,
} from '@/util/storageCleanup';

const bagu = useBaguStore();
const favorites = useFavoritesStore();
const generationTasks = useGenerationTaskStore();
const phone = usePhoneStore();
const prompts = usePromptStore();
const reader = useReaderStore();
const recovery = useRecoveryStore();
const settingsStore = useSettingsStore();
const backupInputEl = ref<HTMLInputElement | null>(null);
const backupImportMode = ref<'full' | 'scope'>('scope');
const backupBusy = ref(false);
const backupProgressText = ref('');
const cleanupBusy = ref(false);
const statsRefreshTick = ref(0);
const currentScopeKey = computed(() => getCurrentChatScopeKey());
const selectedCleanupScopeKeys = ref<string[]>([]);
const scopePickerDialogRef = ref<HTMLElement | null>(null);
const scopePickerOpen = ref(false);
const scopePickerOptions = ref<PhoneBackupScopeOption[]>([]);
const scopePickerQuery = ref('');
let scopePickerResolver: ((option: PhoneBackupScopeOption | null) => void) | null = null;

usePhoneModalLifecycle({
  dialogRef: scopePickerDialogRef,
  isOpen: () => scopePickerOpen.value,
  onClose: () => resolveScopePicker(null),
});

onBeforeUnmount(() => {
  if (scopePickerResolver) resolveScopePicker(null);
});

type CurrentContentCard = PhoneContentStatsContribution & {
  current: PhoneContentStatsContribution['current'];
  id: string;
  itemLabel: string;
  label: string;
};

const currentChatLabel = computed(() => {
  const scope = parseChatScopeKey(currentScopeKey.value);
  const owner =
    phone.viewingScopeKey === currentScopeKey.value
      ? phone.viewingScopeMeta.ownerName
      : formatScopeOwner(scope.ownerId);
  const chat = scope.chatId && scope.chatId !== '__no_chat__' ? scope.chatId : '未识别到聊天文件';
  return `酒馆当前：${owner} / ${chat}`;
});
const contentRows = computed<CurrentContentCard[]>(() => {
  void statsRefreshTick.value;
  return getRegisteredPhoneContentStats(currentScopeKey.value)
    .map(contribution => ({
      ...contribution,
      current: contribution.current,
      id: contribution.domain.id,
      itemLabel: contribution.domain.itemLabel,
      label: contribution.domain.label,
    }))
    .filter(item => item.current.items || item.overview.items);
});
const storageBreakdown = computed(() => {
  void statsRefreshTick.value;
  return getStorageBreakdown(currentScopeKey.value);
});
const chatStorageBreakdown = computed(() => {
  void statsRefreshTick.value;
  return listChatStorageBreakdown(currentScopeKey.value);
});
const selectedCleanupScopeSet = computed(() => new Set(selectedCleanupScopeKeys.value));
const filteredScopePickerOptions = computed(() => {
  const query = scopePickerQuery.value.trim().toLocaleLowerCase();
  if (!query) return scopePickerOptions.value;
  return scopePickerOptions.value.filter(option =>
    `${option.label} ${option.domainLabels.join(' ')}`.toLocaleLowerCase().includes(query),
  );
});

watch(chatStorageBreakdown, items => {
  const valid = new Set(items.map(item => item.scopeKey));
  selectedCleanupScopeKeys.value = selectedCleanupScopeKeys.value.filter(key => valid.has(key));
});

function formatChatBreakdownLabel(item: ChatStorageBreakdownItem) {
  const owner =
    item.scopeKey === phone.viewingScopeKey
      ? phone.viewingScopeMeta.ownerName
      : formatScopeOwner(item.ownerId);
  const chat = item.chatId && item.chatId !== '__no_chat__' ? item.chatId : '未命名聊天';
  return `${owner} / ${chat}`;
}

function toggleCleanupScope(scopeKey: string) {
  if (selectedCleanupScopeSet.value.has(scopeKey)) {
    selectedCleanupScopeKeys.value = selectedCleanupScopeKeys.value.filter(key => key !== scopeKey);
    return;
  }
  selectedCleanupScopeKeys.value = [...selectedCleanupScopeKeys.value, scopeKey];
}

function selectAllCleanupScopes() {
  selectedCleanupScopeKeys.value = chatStorageBreakdown.value.map(item => item.scopeKey);
}

function clearCleanupScopeSelection() {
  selectedCleanupScopeKeys.value = [];
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
function formatScopeOwner(ownerId: string) {
  if (!ownerId || ownerId === '__no_character__') return '未识别到角色卡';
  const index = Number(ownerId);
  const characters = getOptionalGlobalValue<unknown[]>('characters');
  const character = Number.isInteger(index) && Array.isArray(characters) ? characters[index] : null;
  const name = character && typeof character === 'object' ? (character as Record<string, unknown>).name : null;
  return typeof name === 'string' && name.trim() ? name.trim() : ownerId;
}
async function downloadBackup() {
  if (backupBusy.value) return;
  backupBusy.value = true;
  backupProgressText.value = '正在准备多文件 ZIP 备份…';
  try {
    const result = await downloadPhoneBackup(progress => {
      backupProgressText.value = `正在打包聊天数据文件（${progress.current}/${progress.total}）…`;
    });
    const skippedNote = result.skippedFiles.length ? `，跳过 ${result.skippedFiles.length} 个缺失旧文件` : '';
    toastr.success(`已导出完整备份 ZIP（${result.fileCount} 个文件，${formatSize(result.size)}${skippedNote}）`);
  } catch (error) {
    reportFailure('导出完整备份', error);
  } finally {
    backupBusy.value = false;
    backupProgressText.value = '';
  }
}
async function downloadCurrentBackup() {
  if (backupBusy.value) return;
  backupBusy.value = true;
  try {
    await downloadCurrentChatPhoneBackup();
    toastr.success('已开始导出当前聊天备份');
  } catch (error) {
    reportFailure('导出当前聊天备份', error);
  } finally {
    backupBusy.value = false;
  }
}
async function runLegacyInlineMigration() {
  if (cleanupBusy.value) return;
  cleanupBusy.value = true;
  try {
    const result = await migrateAllLegacyInlineScopes();
    statsRefreshTick.value += 1;
    if (!result.migratedScopes) {
      toastr.info('没有需要迁移的旧版内联数据');
      return;
    }
    toastr.success(
      `已迁移 ${result.migratedScopes} 份数据到独立文件，为 settings.json 释放约 ${formatSize(result.freedBytes)}`,
    );
  } catch (error) {
    reportFailure('迁移数据到独立文件', error);
  } finally {
    cleanupBusy.value = false;
  }
}
async function runBulkReasoningCleanup(mode: StorageCleanupScopeMode, targetScopeKeys?: readonly string[]) {
  if (cleanupBusy.value) return;
  if (generationTasks.hasRunningTasks) return void toastr.warning('请先暂停正在运行的生成任务，再清理数据');
  cleanupBusy.value = true;
  try {
    const scan = await scanBulkReasoningCleanup(mode, targetScopeKeys);
    if (!scan.count) {
      toastr.info(
        targetScopeKeys
          ? '已选聊天中没有可清理的思维链'
          : mode === 'current'
            ? '当前聊天没有可清理的思维链'
            : '全部聊天中没有可清理的思维链',
      );
      return;
    }
    const scopeLabel = targetScopeKeys
      ? `已选的 ${scan.affectedScopes} 个聊天`
      : mode === 'current'
        ? '当前聊天'
        : `全部 ${scan.affectedScopes} 个聊天`;
    const confirmed = await phone.confirmNotice(
      `将删除${scopeLabel}里的 ${scan.count} 条思维链，预计可释放约 ${formatSize(scan.bytes)}。不会影响已生成的正文内容。`,
      { confirmLabel: '确认清理', kind: 'warning', title: '清理思维链' },
    );
    if (!confirmed) return;
    const result = await executeBulkReasoningCleanup(mode, targetScopeKeys);
    statsRefreshTick.value += 1;
    toastr.success(`已清理 ${result.removedCount} 条思维链，释放约 ${formatSize(result.freedBytes)}`);
  } catch (error) {
    reportFailure('清理思维链', error);
  } finally {
    cleanupBusy.value = false;
  }
}
async function runBulkVersionsCleanup(mode: StorageCleanupScopeMode, targetScopeKeys?: readonly string[]) {
  if (cleanupBusy.value) return;
  if (generationTasks.hasRunningTasks) return void toastr.warning('请先暂停正在运行的生成任务，再清理数据');
  cleanupBusy.value = true;
  try {
    const scan = await scanBulkOldVersionsCleanup(mode, targetScopeKeys);
    if (!scan.count) {
      toastr.info(
        targetScopeKeys
          ? '已选聊天中没有多余的历史版本'
          : mode === 'current'
            ? '当前聊天没有多余的历史版本'
            : '全部聊天中没有多余的历史版本',
      );
      return;
    }
    const scopeLabel = targetScopeKeys
      ? `已选的 ${scan.affectedScopes} 个聊天`
      : mode === 'current'
        ? '当前聊天'
        : `全部 ${scan.affectedScopes} 个聊天`;
    const confirmed = await phone.confirmNotice(
      `将删除${scopeLabel}里 ${scan.count} 个非当前历史版本，预计可释放约 ${formatSize(scan.bytes)}。每条内容当前正在查看/使用的版本都会保留。`,
      { confirmLabel: '确认清理', kind: 'warning', title: '仅保留当前版本' },
    );
    if (!confirmed) return;
    const result = await executeBulkOldVersionsCleanup(mode, targetScopeKeys);
    statsRefreshTick.value += 1;
    toastr.success(`已清理 ${result.removedVersions} 个旧版本，释放约 ${formatSize(result.freedBytes)}`);
  } catch (error) {
    reportFailure('清理历史版本', error);
  } finally {
    cleanupBusy.value = false;
  }
}
function runSelectedReasoningCleanup() {
  if (!selectedCleanupScopeKeys.value.length) return;
  void runBulkReasoningCleanup('all', [...selectedCleanupScopeKeys.value]);
}
function runSelectedVersionsCleanup() {
  if (!selectedCleanupScopeKeys.value.length) return;
  void runBulkVersionsCleanup('all', [...selectedCleanupScopeKeys.value]);
}
function openBackupImport(mode: 'full' | 'scope') {
  backupImportMode.value = mode;
  backupInputEl.value?.click();
}
function rehydrateImportedData() {
  settingsStore.rehydrateFromSettings();
  prompts.rehydrateFromSettings();
  bagu.rehydrateFromSettings();
  recovery.rehydrateFromSettings();
  reader.rehydrateFromSettings();
  favorites.clearSelection();
  statsRefreshTick.value += 1;
}
function formatBackupImportPlan(plan: PhoneBackupImportPlan) {
  const lines = [`将覆盖：${plan.domainsToReplace.join('、') || '手机基础设置'}`];
  if (plan.missingDomainLabels.length) lines.push(`备份缺少、将保留当前数据：${plan.missingDomainLabels.join('、')}`);
  if (plan.unknownDomainKeys.length) lines.push(`未识别、将跳过：${plan.unknownDomainKeys.join('、')}`);
  return lines.join('\n');
}
function resolveScopePicker(option: PhoneBackupScopeOption | null) {
  const resolver = scopePickerResolver;
  scopePickerResolver = null;
  scopePickerOpen.value = false;
  scopePickerOptions.value = [];
  scopePickerQuery.value = '';
  resolver?.(option);
}
async function selectBackupScopeOption(options: PhoneBackupScopeOption[]) {
  scopePickerOptions.value = options;
  scopePickerQuery.value = '';
  scopePickerOpen.value = true;
  return new Promise<PhoneBackupScopeOption | null>(resolve => {
    scopePickerResolver = resolve;
  });
}
async function onBackupSelected(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || backupBusy.value) return;
  backupBusy.value = true;
  backupProgressText.value = '正在读取备份清单…';
  try {
    const backup = await parsePhoneBackupFile(file);
    if (generationTasks.hasRunningTasks) return void toastr.warning('请先暂停正在运行的生成任务，再恢复备份');
    if (backupImportMode.value === 'full') {
      if (backup.backupKind === 'current-chat') throw new Error('这是一份当前聊天备份，只能使用“导入到当前聊天”');
      backupProgressText.value = '';
      if (
        !(await phone.confirmNotice(
          `要完整恢复这份手机备份吗？\n${formatBackupImportPlan(planPhoneFullBackupImport(backup))}`,
          { confirmLabel: '恢复', kind: 'warning' },
        ))
      )
        return;
      backupProgressText.value = '正在写入备份数据…';
      await applyPhoneBackup(backup, progress => {
        backupProgressText.value = `正在恢复聊天数据文件（${progress.current}/${progress.total}）…`;
      });
      rehydrateImportedData();
      toastr.success('已完整恢复手机备份');
      return;
    }
    const options = listPhoneBackupScopeOptions(backup);
    if (!options.length) return void toastr.warning('这份备份里没有可导入的聊天创作内容');
    backupProgressText.value = '';
    const option = await selectBackupScopeOption(options);
    if (!option) return void toastr.warning('没有选择有效的备份来源');
    const plan = planPhoneBackupScopeImport(backup, option.scopeKey);
    if (
      !(await phone.confirmNotice(
        `要把“${option.label}”导入到当前聊天吗？这只会覆盖当前聊天中对应 App 的内容，不会影响其他聊天。\n${formatBackupImportPlan(plan)}`,
        { confirmLabel: '导入', kind: 'warning' },
      ))
    )
      return;
    backupProgressText.value = '正在导入聊天数据…';
    await importPhoneBackupScopeToCurrentChat(backup, option.scopeKey, progress => {
      backupProgressText.value = `正在导入聊天数据文件（${progress.current}/${progress.total}）…`;
    });
    rehydrateImportedData();
    toastr.success('已导入到当前聊天');
  } catch (error) {
    reportFailure('导入备份', error);
  } finally {
    backupBusy.value = false;
    backupProgressText.value = '';
  }
}
</script>

<style scoped>
.pc-data-management-page {
  display: grid;
  flex: 1 1 auto;
  min-height: 0;
  align-content: start;
  gap: 0;
  overflow-x: hidden;
  overflow-y: auto;
  padding-bottom: 8px;
  overscroll-behavior: contain;
  touch-action: pan-y;
  -webkit-overflow-scrolling: touch;
}
.pc-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.pc-row-top {
  align-items: flex-start;
}
.pc-row > div {
  min-width: 0;
}
.pc-context-meta {
  display: block;
  margin-top: 4px;
  color: var(--pc-muted);
  font-size: 12px;
  line-height: 1.45;
}
.pc-data-table {
  overflow: hidden;
  border: 1px solid var(--pc-border);
  border-radius: var(--pc-control-radius);
  background: var(--pc-surface-strong);
}
.pc-data-table-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 64px 64px;
  align-items: center;
  min-height: var(--pc-control-height);
  padding: 0 12px;
}
.pc-data-table-row + .pc-data-table-row {
  border-top: 1px solid var(--pc-border);
}
.pc-data-table-row > :not(:first-child) {
  text-align: center;
}
.pc-data-table-row.head {
  color: var(--pc-muted);
  font-size: 12px;
}
.pc-data-table-empty {
  padding: 14px 12px;
  color: var(--pc-muted);
  text-align: center;
}
.pc-data-action-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.pc-cleanup-group {
  display: grid;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--pc-border);
}
.pc-cleanup-head {
  min-width: 0;
}
.pc-tag {
  flex: 0 0 auto;
  border-radius: 999px;
  padding: 4px 8px;
  background: color-mix(in srgb, var(--pc-theme-accent) 18%, var(--pc-surface-strong) 82%);
  font-size: 11px;
}
.pc-chat-slim-summary {
  display: grid;
  gap: 2px;
  cursor: pointer;
}
.pc-chat-slim-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.pc-chat-slim-toolbar > .pc-context-meta {
  margin-top: 0;
}
.pc-chat-slim-select-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.pc-chat-slim-list {
  display: grid;
  max-height: 240px;
  overflow-y: auto;
  border: 1px solid var(--pc-border);
  border-radius: var(--pc-control-radius);
  background: var(--pc-surface-strong);
}
.pc-chat-slim-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  cursor: pointer;
}
.pc-chat-slim-row + .pc-chat-slim-row {
  border-top: 1px solid var(--pc-border);
}
.pc-chat-slim-copy {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.pc-chat-slim-copy strong {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.pc-chat-slim-copy strong > span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pc-chat-slim-copy small {
  color: var(--pc-muted);
  font-size: 11px;
}
.pc-chat-slim-current {
  flex: 0 0 auto;
  border-radius: 999px;
  padding: 1px 6px;
  background: color-mix(in srgb, var(--pc-theme-accent) 22%, transparent 78%);
  color: var(--pc-theme-accent);
  font-size: 10px;
  font-weight: 700;
}
.pc-scope-picker-dialog {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
  gap: 10px;
  width: min(100%, 380px);
  max-height: min(82%, 520px);
  padding: 14px;
}
.pc-scope-picker-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.pc-scope-picker-head > div {
  min-width: 0;
}
.pc-scope-picker-list {
  display: grid;
  min-height: 0;
  align-content: start;
  gap: 6px;
  overflow-y: auto;
}
.pc-scope-picker-row {
  display: flex;
  width: 100%;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  text-align: left;
}
.pc-scope-picker-copy {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.pc-scope-picker-copy strong,
.pc-scope-picker-copy small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pc-scope-picker-copy small {
  color: var(--pc-muted);
  font-size: 11px;
}
.pc-scope-picker-row > i {
  flex: 0 0 auto;
  color: var(--pc-muted);
  font-size: 12px;
}
</style>
