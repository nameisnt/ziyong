<template>
  <Teleport v-if="open" to="#tavern-phone-root .pc-phone-shell">
    <div class="pc-modal-backdrop pc-version-manager-mask" @click.self="emit('close')">
      <section
        ref="dialogRef"
        class="pc-modal-dialog pc-version-manager-card"
        role="dialog"
        aria-modal="true"
        :aria-label="t`管理版本与思维链`"
        tabindex="-1"
      >
      <header class="pc-version-manager-head">
        <div class="pc-version-manager-title">
          <strong>{{ t`管理版本与思维链` }}</strong>
          <small>{{ t`共 ${versions.length} 版 · 勾选要清理的版本，不勾的会保留` }}</small>
        </div>
        <button
          class="pc-icon-btn"
          type="button"
          :title="t`关闭`"
          :aria-label="t`关闭`"
          @click="emit('close')"
        >
          <i class="fa-solid fa-xmark"></i>
        </button>
      </header>

      <div class="pc-version-manager-quick">
        <button
          v-if="versions.length > 1"
          class="pc-soft-btn compact"
          type="button"
          @click="confirmKeepOnlyViewed"
        >
          {{ t`仅保留当前版` }}
        </button>
        <button
          v-if="versions.length > 1"
          class="pc-soft-btn compact"
          type="button"
          @click="selectOtherThanViewed"
        >
          {{ t`选其余旧版` }}
        </button>
        <button
          v-if="reasoningVersionIds.length > 0"
          class="pc-soft-btn compact"
          type="button"
          @click="selectWithReasoning"
        >
          {{ t`选含思维链 (${reasoningVersionIds.length})` }}
        </button>
        <button
          v-if="selectedIds.size > 0"
          class="pc-soft-btn compact"
          type="button"
          @click="clearSelection"
        >
          {{ t`清空` }}
        </button>
      </div>

      <div class="pc-version-manager-list">
        <div
          v-for="(version, index) in versions"
          :key="version.id"
          :class="['pc-version-manager-row', { selected: selectedIds.has(version.id), current: version.id === viewedVersionId }]"
          @click="toggleSelect(version.id)"
        >
          <input
            class="pc-selection-checkbox"
            type="checkbox"
            :checked="selectedIds.has(version.id)"
            :aria-label="t`选择第 ${index + 1} 版`"
            @click.stop="toggleSelect(version.id)"
          />
          <div class="pc-version-manager-info">
            <div class="pc-version-manager-badges">
              <strong>{{ t`第 ${index + 1} 版` }}</strong>
              <span v-if="version.id === viewedVersionId" class="pc-version-badge current">{{ t`当前` }}</span>
              <span
                v-if="activeVersionId && version.id === activeVersionId && version.id !== viewedVersionId"
                class="pc-version-badge active"
              >
                {{ t`续写中` }}
              </span>
              <span v-if="version.favorite" class="pc-version-badge favorite">
                {{ t`已收藏` }}
              </span>
              <span v-if="reasoningBytes(version) > 0" class="pc-version-badge reasoning">
                {{ t`思维链 ${formatBytes(reasoningBytes(version))}` }}
              </span>
            </div>
            <p v-if="version.title?.trim()" class="pc-version-manager-name">{{ version.title.trim() }}</p>
            <p v-if="previewSnippet(version)" class="pc-version-manager-snippet">{{ previewSnippet(version) }}</p>
            <small v-if="version.createdAt" class="pc-version-manager-time">{{ formatTime(version.createdAt) }}</small>
          </div>
          <button
            v-if="version.id !== viewedVersionId"
            class="pc-soft-btn compact pc-version-view-btn"
            type="button"
            @click.stop="viewVersion(version.id)"
          >
            {{ t`查看` }}
          </button>
        </div>
      </div>

      <footer class="pc-version-manager-foot">
        <p v-if="allVersionsSelected && versions.length > 1" class="pc-version-manager-hint">
          {{ t`至少保留 1 个版本才能删除版本（仍可只清理所选思维链）` }}
        </p>
        <div class="pc-version-manager-actions">
          <button
            class="pc-soft-btn"
            type="button"
            :disabled="selectedReasoningIds.length === 0"
            @click="confirmClearReasonings"
          >
            {{ selectedReasoningIds.length ? t`删思维链 (${selectedReasoningIds.length})` : t`删思维链` }}
          </button>
          <button
            v-if="versions.length > 1"
            class="pc-soft-btn danger"
            type="button"
            :disabled="!canDeleteSelectedVersions"
            @click="confirmDeleteVersions"
          >
            {{ selectedIds.size ? t`删版本 (${selectedIds.size})` : t`删版本` }}
          </button>
        </div>
      </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { usePhoneModalLifecycle } from '@/composables/usePhoneModalLifecycle';
import { usePhoneStore } from '@/store/phone';

export interface VersionManagerItem {
  content?: string;
  createdAt?: string;
  favorite?: boolean;
  generationRecord?: {
    reasoning?: string;
  };
  id: string;
  title?: string;
}

const props = withDefaults(
  defineProps<{
    activeVersionId?: string;
    entityLabel?: string;
    open: boolean;
    versions: VersionManagerItem[];
    viewedVersionId: string;
  }>(),
  {
    activeVersionId: '',
    entityLabel: '内容',
  },
);

const emit = defineEmits<{
  'clear-reasonings': [versionIds: string[]];
  close: [];
  'delete-versions': [versionIds: string[]];
  'select-version': [versionId: string];
}>();

const phone = usePhoneStore();
const dialogRef = ref<HTMLElement | null>(null);
const selectedIds = ref<Set<string>>(new Set());

usePhoneModalLifecycle({
  dialogRef,
  isOpen: () => props.open,
  onClose: () => emit('close'),
});

watch(
  () => props.open,
  isOpen => {
    if (isOpen) selectedIds.value = new Set();
  },
);

watch(
  () => props.versions.map(item => item.id).join(','),
  () => {
    const valid = new Set(props.versions.map(item => item.id));
    selectedIds.value = new Set([...selectedIds.value].filter(id => valid.has(id)));
  },
);

function reasoningText(version: VersionManagerItem) {
  return version.generationRecord?.reasoning?.trim() ?? '';
}

function reasoningBytes(version: VersionManagerItem) {
  const text = reasoningText(version);
  return text ? new TextEncoder().encode(text).byteLength : 0;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function previewSnippet(version: VersionManagerItem) {
  const plain = (version.content ?? '').replace(/\s+/gu, ' ').trim();
  if (!plain) return '';
  return plain.length > 52 ? `${plain.slice(0, 52)}…` : plain;
}

function formatTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const reasoningVersionIds = computed(() =>
  props.versions.filter(version => reasoningText(version).length > 0).map(version => version.id),
);

const selectedReasoningIds = computed(() =>
  props.versions
    .filter(version => selectedIds.value.has(version.id) && reasoningText(version).length > 0)
    .map(version => version.id),
);

const allVersionsSelected = computed(
  () => props.versions.length > 0 && selectedIds.value.size >= props.versions.length,
);

const canDeleteSelectedVersions = computed(
  () => props.versions.length > 1 && selectedIds.value.size > 0 && selectedIds.value.size < props.versions.length,
);

function toggleSelect(versionId: string) {
  const next = new Set(selectedIds.value);
  if (next.has(versionId)) next.delete(versionId);
  else next.add(versionId);
  selectedIds.value = next;
}

function selectOtherThanViewed() {
  selectedIds.value = new Set(
    props.versions.filter(version => version.id !== props.viewedVersionId).map(version => version.id),
  );
}

function selectWithReasoning() {
  selectedIds.value = new Set(reasoningVersionIds.value);
}

function clearSelection() {
  selectedIds.value = new Set();
}

function viewVersion(versionId: string) {
  emit('select-version', versionId);
  emit('close');
}

async function confirmClearReasonings() {
  const targets = selectedReasoningIds.value;
  if (!targets.length) return;
  const totalBytes = props.versions
    .filter(version => targets.includes(version.id))
    .reduce((sum, version) => sum + reasoningBytes(version), 0);
  const confirmed = await phone.confirmNotice(
    `将删除所选 ${targets.length} 个版本的思维链（约 ${formatBytes(totalBytes)}），正文与版本本身都会保留。`,
    { confirmLabel: '删除思维链', kind: 'warning', title: '清理思维链' },
  );
  if (!confirmed) return;
  emit('clear-reasonings', targets);
  selectedIds.value = new Set();
}

async function confirmKeepOnlyViewed() {
  if (props.versions.length <= 1) return;
  const targets = props.versions.filter(version => version.id !== props.viewedVersionId).map(version => version.id);
  if (!targets.length || targets.length >= props.versions.length) return;
  const confirmed = await phone.confirmNotice(
    `将只保留当前查看的这一版${props.entityLabel}，删除其余 ${targets.length} 个历史版本（不影响其他条目）。`,
    { confirmLabel: '仅保留当前版', kind: 'warning', title: `管理${props.entityLabel}版本` },
  );
  if (!confirmed) return;
  emit('delete-versions', targets);
  selectedIds.value = new Set();
  emit('close');
}

async function confirmDeleteVersions() {
  if (!canDeleteSelectedVersions.value) return;
  const targets = props.versions.filter(version => selectedIds.value.has(version.id)).map(version => version.id);
  const keepCount = props.versions.length - targets.length;
  const confirmed = await phone.confirmNotice(
    `将删除所选 ${targets.length} 个${props.entityLabel}版本，保留其余 ${keepCount} 个版本。`,
    { confirmLabel: '删除所选版本', kind: 'warning', title: '管理版本' },
  );
  if (!confirmed) return;
  emit('delete-versions', targets);
  selectedIds.value = new Set();
  if (keepCount <= 1 && reasoningVersionIds.value.length === 0) {
    emit('close');
  }
}
</script>

<style scoped>
.pc-version-manager-card {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
  gap: 10px;
  width: min(100%, 420px);
  max-height: min(86%, 620px);
  min-height: 0;
  overflow: hidden;
  border-radius: var(--pc-card-radius);
  padding: 14px;
}

.pc-version-manager-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.pc-version-manager-title {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.pc-version-manager-title small {
  color: var(--pc-muted);
  font-size: 12px;
}

.pc-version-manager-quick {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pc-version-manager-list {
  display: grid;
  gap: 8px;
  align-content: start;
  overflow-y: auto;
  min-height: 0;
  padding-right: 2px;
}

.pc-version-manager-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: start;
  gap: 10px;
  padding: 10px;
  border: 1px solid var(--pc-border);
  border-radius: 12px;
  background: var(--pc-surface-strong);
  cursor: pointer;
}

.pc-version-manager-row.selected {
  border-color: var(--pc-theme-accent);
  background: color-mix(in srgb, var(--pc-theme-accent) 9%, var(--pc-surface-strong) 91%);
}

.pc-version-manager-info {
  display: grid;
  gap: 3px;
  min-width: 0;
}

.pc-version-manager-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.pc-version-badge {
  border-radius: 999px;
  padding: 1px 7px;
  font-size: 11px;
  font-weight: 700;
  background: color-mix(in srgb, var(--pc-form-control-text) 10%, transparent);
}

.pc-version-badge.current {
  background: color-mix(in srgb, var(--pc-theme-accent) 18%, transparent);
  color: var(--pc-theme-accent);
}

.pc-version-badge.favorite {
  background: color-mix(in srgb, #f59e0b 18%, transparent);
  color: #b45309;
}

.pc-version-badge.reasoning {
  background: color-mix(in srgb, #d97706 16%, transparent);
  color: #b45309;
}

.pc-version-manager-name {
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pc-version-manager-snippet {
  margin: 0;
  color: var(--pc-muted);
  font-size: 12px;
  line-height: 1.4;
  word-break: break-word;
}

.pc-version-manager-time {
  color: var(--pc-muted);
  font-size: 11px;
}

.pc-version-manager-foot {
  display: grid;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--pc-border);
}

.pc-version-manager-hint {
  margin: 0;
  color: var(--pc-danger);
  font-size: 12px;
}

.pc-version-manager-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
</style>
