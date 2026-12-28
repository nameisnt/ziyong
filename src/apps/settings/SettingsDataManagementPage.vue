<template>
  <div class="pc-settings-panel-stack pc-data-management-page">
    <section class="pc-page-section">
      <div class="pc-row pc-row-top">
        <div>
          <strong>备份与恢复</strong>
          <span class="pc-context-meta">{{ currentChatLabel }}</span>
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
    </section>

  </div>
</template>

<script setup lang="ts">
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
  migrateAllLegacyInlineScopes,
  scanBulkOldVersionsCleanup,
  scanBulkReasoningCleanup,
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
async function runBulkReasoningCleanup(mode: StorageCleanupScopeMode) {
  if (cleanupBusy.value) return;
  if (generationTasks.hasRunningTasks) return void toastr.warning('请先暂停正在运行的生成任务，再清理数据');
  cleanupBusy.value = true;
  try {
    const scan = await scanBulkReasoningCleanup(mode);
    if (!scan.count) {
      toastr.info(mode === 'current' ? '当前聊天没有可清理的思维链' : '全部聊天中没有可清理的思维链');
      return;
    }
    const scopeLabel = mode === 'current' ? '当前聊天' : `全部 ${scan.affectedScopes} 个聊天`;
    const confirmed = await phone.confirmNotice(
      `将删除${scopeLabel}里的 ${scan.count} 条思维链，预计可释放约 ${formatSize(scan.bytes)}。不会影响已生成的正文内容。`,
      { confirmLabel: '确认清理', kind: 'warning', title: '清理思维链' },
    );
    if (!confirmed) return;
    const result = await executeBulkReasoningCleanup(mode);
    statsRefreshTick.value += 1;
    toastr.success(`已清理 ${result.removedCount} 条思维链，释放约 ${formatSize(result.freedBytes)}`);
  } catch (error) {
    reportFailure('清理思维链', error);
  } finally {
    cleanupBusy.value = false;
  }
}
async function runBulkVersionsCleanup(mode: StorageCleanupScopeMode) {
  if (cleanupBusy.value) return;
  if (generationTasks.hasRunningTasks) return void toastr.warning('请先暂停正在运行的生成任务，再清理数据');
  cleanupBusy.value = true;
  try {
    const scan = await scanBulkOldVersionsCleanup(mode);
    if (!scan.count) {
      toastr.info(mode === 'current' ? '当前聊天没有多余的历史版本' : '全部聊天中没有多余的历史版本');
      return;
    }
    const scopeLabel = mode === 'current' ? '当前聊天' : `全部 ${scan.affectedScopes} 个聊天`;
    const confirmed = await phone.confirmNotice(
      `将删除${scopeLabel}里 ${scan.count} 个非当前历史版本，预计可释放约 ${formatSize(scan.bytes)}。每条内容当前正在查看/使用的版本都会保留。`,
      { confirmLabel: '确认清理', kind: 'warning', title: '仅保留当前版本' },
    );
    if (!confirmed) return;
    const result = await executeBulkOldVersionsCleanup(mode);
    statsRefreshTick.value += 1;
    toastr.success(`已清理 ${result.removedVersions} 个旧版本，释放约 ${formatSize(result.freedBytes)}`);
  } catch (error) {
    reportFailure('清理历史版本', error);
  } finally {
    cleanupBusy.value = false;
  }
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
function formatBackupScopeOption(option: PhoneBackupScopeOption, index: number) {
  return `${index + 1}. ${option.label}｜${option.domainLabels.join('、') || '创作内容'}｜${option.items} 项`;
}
function formatBackupImportPlan(plan: PhoneBackupImportPlan) {
  const lines = [`将覆盖：${plan.domainsToReplace.join('、') || '手机基础设置'}`];
  if (plan.missingDomainLabels.length) lines.push(`备份缺少、将保留当前数据：${plan.missingDomainLabels.join('、')}`);
  if (plan.unknownDomainKeys.length) lines.push(`未识别、将跳过：${plan.unknownDomainKeys.join('、')}`);
  return lines.join('\n');
}
async function selectBackupScopeOption(options: PhoneBackupScopeOption[]) {
  const selected = await phone.promptNotice(
    ['选择要导入到当前聊天的备份来源，输入序号：', '', ...options.map(formatBackupScopeOption)].join('\n'),
    {
      confirmLabel: '选择',
      initialValue: options.length === 1 ? '1' : '',
      placeholder: '输入序号',
      title: '选择备份来源',
    },
  );
  if (selected === null) return null;
  return options[Number(selected.trim()) - 1] ?? null;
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
</style>
