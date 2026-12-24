<template>
  <div class="pc-generation-panel">
    <slot name="before-fields"></slot>

    <slot name="before-requirement" :disabled="controlsDisabled"></slot>

    <slot v-if="showRequirementField" name="requirement" :disabled="controlsDisabled">
      <div class="pc-number-field pc-requirement-field">
        <div class="pc-field-head">
          <label class="pc-field-label">{{ requirementLabel }}</label>
          <button
            class="pc-icon-btn"
            type="button"
            :disabled="controlsDisabled || !quickPhraseGroups.length"
            :title="quickPhraseGroups.length ? t`添加快速短语` : t`还没有快速短语`"
            :aria-label="quickPhraseGroups.length ? t`添加快速短语` : t`还没有快速短语`"
            @click="toggleQuickPhrasePanel"
          >
            <i class="fa-solid fa-plus"></i>
          </button>
        </div>
        <div v-if="quickPhraseOpen" class="pc-quick-phrase-panel">
          <article v-for="group in quickPhraseGroups" :key="group.id" class="pc-quick-phrase-group">
            <button
              class="pc-quick-phrase-group-toggle"
              type="button"
              :aria-expanded="openQuickPhraseGroupId === group.id"
              @click="toggleQuickPhraseGroup(group.id)"
            >
              <strong>{{ group.name }}</strong>
              <i
                :class="openQuickPhraseGroupId === group.id ? 'fa-solid fa-chevron-up' : 'fa-solid fa-chevron-down'"
              ></i>
            </button>
            <div v-if="openQuickPhraseGroupId === group.id" class="pc-quick-phrase-list">
              <button
                v-for="phrase in group.phrases"
                :key="phrase.id"
                class="pc-soft-btn compact pc-quick-phrase-chip"
                type="button"
                :aria-label="phrase.text"
                :title="phrase.text"
                @click="appendQuickPhrase(phrase.text)"
              >
                {{ quickPhraseLabel(phrase.text) }}
              </button>
            </div>
          </article>
        </div>
        <textarea
          ref="requirementEl"
          :value="userRequirement"
          class="pc-area pc-area-multiline"
          data-autogrow="true"
          :disabled="controlsDisabled"
          :placeholder="requirementPlaceholder"
          @input="handleRequirementInput"
        ></textarea>
      </div>
    </slot>

    <details class="pc-generation-advanced">
      <summary>
        <div class="pc-generation-advanced-head">
          <span class="pc-generation-advanced-title">
            <i class="fa-solid fa-sliders"></i>
            {{ t`生成设置` }}
          </span>
          <i class="fa-solid fa-chevron-down pc-generation-advanced-chevron"></i>
        </div>
        <small class="pc-generation-advanced-summary">{{ advancedSummary }}</small>
      </summary>
      <div class="pc-generation-advanced-body">
        <GenerationProviderFields
          compact
          :connection-selection="generationOverride.connectionSelection"
          :disabled="controlsDisabled"
          :show-preset-selector="showPresetSelector"
          :tavern-preset-name="generationOverride.tavernPresetName"
          @update:connection-selection="setConnectionSelection"
          @update:tavern-preset-name="setTavernPresetName"
        />

        <div class="pc-generation-aliases">
          <div class="pc-field-head">
            <span class="pc-field-label">
              {{ t`当前聊天称呼` }}
              <InfoHint :text="t`保存于当前聊天，并供这个聊天下的生成 App 共用；不会修改聊天原文或引用内容。`" />
            </span>
            <button
              class="pc-icon-btn"
              type="button"
              :disabled="controlsDisabled"
              :title="t`互换角色与用户称呼`"
              :aria-label="t`互换角色与用户称呼`"
              @click="swapGenerationAliases"
            >
              <i class="fa-solid fa-right-left"></i>
            </button>
          </div>
          <div class="pc-generation-alias-grid">
            <label class="pc-field-group">
              <span class="pc-field-label"><code v-text="'{{char}}'"></code> {{ t`替换` }}</span>
              <input
                v-model="charReplacement"
                class="pc-field"
                type="text"
                autocomplete="off"
                :disabled="controlsDisabled"
                :placeholder="t`角色称呼`"
              />
            </label>
            <label class="pc-field-group">
              <span class="pc-field-label"><code v-text="'{{user}}'"></code> {{ t`替换` }}</span>
              <input
                v-model="userReplacement"
                class="pc-field"
                type="text"
                autocomplete="off"
                :disabled="controlsDisabled"
                :placeholder="t`用户称呼`"
              />
            </label>
          </div>
        </div>

        <GenerationSourceFields
          :disabled="controlsDisabled"
          :from-start-end="settings.generation.fromStartEnd"
          :mode="sourceMode"
          :range-text="rangeText"
          :recent-count="recentCount"
          :single-message-id="singleMessageId"
          @update:from-start-end="updateFromStartEnd"
          @update:mode="emit('update:sourceMode', $event)"
          @update:range-text="emit('update:rangeText', $event)"
          @update:recent-count="emit('update:recentCount', $event)"
          @update:single-message-id="emit('update:singleMessageId', $event)"
        />

        <slot name="after-references" :disabled="controlsDisabled"></slot>

        <TavernPromptCapture v-if="showPromptCapture && capture" :capture="capture" :reset-key="captureResetKey" />
      </div>
    </details>

    <div v-if="pinnedFloorHint" class="pc-replay-floor-bar">
      <span class="pc-replay-floor-copy">
        <template v-if="isLockedToOriginalFloors">
          {{ t`已锁回原稿楼层：${pinnedFloorHint.pinnedRangeText} 楼` }}
        </template>
        <template v-else-if="currentDynamicRangeText && currentDynamicRangeText !== pinnedFloorHint.pinnedRangeText">
          {{
            t`原稿楼层：${pinnedFloorHint.pinnedRangeText} 楼（当前${pinnedFloorHint.originalModeLabel}为 ${currentDynamicRangeText} 楼）`
          }}
        </template>
        <template v-else>
          {{ t`原稿楼层：${pinnedFloorHint.pinnedRangeText} 楼` }}
        </template>
      </span>
      <button
        class="pc-soft-btn compact pc-replay-floor-btn"
        type="button"
        :disabled="controlsDisabled"
        @click="toggleReplayOriginalFloors"
      >
        {{
          isLockedToOriginalFloors
            ? t`改用当前${pinnedFloorHint.originalModeLabel}`
            : t`锁回原楼层 ${pinnedFloorHint.pinnedRangeText}`
        }}
      </button>
    </div>

    <ReferencePicker
      :model-value="references"
      :disabled="controlsDisabled"
      :floor-label="referenceFloorLabel"
      @update:model-value="emit('update:references', $event)"
    />

    <slot name="after-requirement"></slot>

    <div v-if="error" class="pc-status-card danger">
      <strong>{{ errorTitle }}</strong>
      <p>{{ error }}</p>
    </div>

    <div v-if="generationBlocked" class="pc-status-card warning">
      <strong>{{ t`历史聊天只读` }}</strong>
      <p>{{ t`当前查看的不是酒馆当前聊天，已禁用 AI 生成。` }}</p>
    </div>

    <slot name="actions">
      <div class="pc-form-actions pc-generation-actions">
        <button class="pc-soft-btn" type="button" :disabled="running" @click="emit('cancel')">{{ cancelLabel }}</button>
        <button v-if="running" class="pc-soft-btn danger" type="button" @click="emit('stop')">{{ stopLabel }}</button>
        <button
          class="pc-primary-btn"
          type="button"
          :disabled="controlsDisabled || generateDisabled"
          @click="emit('generate')"
        >
          <i :class="generateIcon"></i>
          <span>{{ running ? runningLabel : generateLabel }}</span>
        </button>
      </div>
    </slot>

    <div v-if="running || rawOutput" class="pc-raw-output">
      <div class="pc-raw-head">
        <strong>{{ running ? liveOutputLabel : rawOutputLabel }}</strong>
      </div>
      <textarea :value="rawOutput" class="pc-area pc-raw-area" readonly></textarea>
    </div>
  </div>
</template>

<script setup lang="ts">
import GenerationSourceFields from '@/components/GenerationSourceFields.vue';
import InfoHint from '@/components/InfoHint.vue';
import ReferencePicker from '@/components/ReferencePicker.vue';
import GenerationProviderFields from '@/components/GenerationProviderFields.vue';
import TavernPromptCapture from '@/components/TavernPromptCapture.vue';
import { useGenerationAliasesStore } from '@/store/generationAliases';
import { useGenerationOverrideStore } from '@/store/generationOverrides';
import { usePhoneStore } from '@/store/phone';
import { usePluginPresetStore } from '@/store/pluginPresets';
import { usePromptStore } from '@/store/prompts';
import { useSettingsStore } from '@/store/settings';
import type { SummaryGenerationSourceMode } from '@/util/generationSource';
import { buildReferenceFloorLabel } from '@/util/generationSource';
import { syncTextareaAutoHeight } from '@/util/autogrowTextarea';
import {
  resolveDynamicFloorRangeText,
  resolveReplayPinnedFloorHint,
  type ReplayFloorSourceInput,
} from '@/util/generationReplay';
import type { GenerationReferenceItem } from '@/util/references';
import type { CapturedTavernPromptPreview } from '@/util/runtime';
import { getChatMessagesSafe, getLastMessageIdSafe, onTavernEvent } from '@/util/runtime';
import {
  formatTextProviderSelection,
  getCurrentTextProviderSelection,
  type TextProviderSelection,
} from '@/util/textProvider';
import { storeToRefs } from 'pinia';
import { pluginPresetIdFromSelection } from '@/apps/preset-manager/pluginPreset';

const props = withDefaults(
  defineProps<{
    cancelLabel?: string;
    capture?: () => Promise<CapturedTavernPromptPreview>;
    captureResetKey?: unknown;
    defaultPresetSelection?: string;
    error?: string;
    errorTitle?: string;
    fromStartEnd: number;
    generateIcon?: string;
    generateDisabled?: boolean;
    generateLabel?: string;
    liveOutputLabel?: string;
    rangeText: string;
    rawOutput?: string;
    rawOutputLabel?: string;
    recentCount: number;
    references: GenerationReferenceItem[];
    replaySource?: ReplayFloorSourceInput | null;
    requirementLabel?: string;
    requirementPlaceholder?: string;
    running: boolean;
    runningLabel?: string;
    showPresetSelector?: boolean;
    showPromptCapture?: boolean;
    showRequirementField?: boolean;
    singleMessageId: number;
    sourceMode: SummaryGenerationSourceMode;
    stopLabel?: string;
    userRequirement: string;
  }>(),
  {
    cancelLabel: '取消',
    capture: undefined,
    captureResetKey: undefined,
    defaultPresetSelection: '',
    error: '',
    errorTitle: '生成失败',
    generateIcon: 'fa-solid fa-sparkles',
    generateDisabled: false,
    generateLabel: '开始生成',
    liveOutputLabel: '实时输出',
    rawOutput: '',
    rawOutputLabel: '原始输出',
    replaySource: null,
    requirementLabel: '追加要求',
    requirementPlaceholder: '例如：重点概括角色关系变化，并保留后续悬念。',
    runningLabel: '生成中',
    showPresetSelector: true,
    showPromptCapture: true,
    showRequirementField: true,
    stopLabel: '停止',
  },
);

const phone = usePhoneStore();
const prompts = usePromptStore();
const settingsStore = useSettingsStore();
const generationAliases = useGenerationAliasesStore();
const pluginPresets = usePluginPresetStore();
const generationOverrides = useGenerationOverrideStore();
const { quickPhraseGroups } = storeToRefs(prompts);
const { settings } = storeToRefs(settingsStore);
const { charReplacement, userReplacement } = storeToRefs(generationAliases);
const quickPhraseOpen = ref(false);
const openQuickPhraseGroupId = ref('');
const overrideRoute = computed(() => ({ appId: phone.currentRoute.appId, page: phone.currentRoute.page }));
const generationOverride = computed(() =>
  generationOverrides.ensureOverride(
    overrideRoute.value.appId,
    overrideRoute.value.page,
    pluginPresets.getDefaultSelectionForApp(overrideRoute.value.appId) ||
      props.defaultPresetSelection ||
      settings.value.generation.tavernPresetName,
    getCurrentTextProviderSelection(settings.value.textProvider),
  ),
);
const generationBlocked = computed(() => !phone.isViewingCurrentChat);
const controlsDisabled = computed(() => props.running || generationBlocked.value);
const sourceModeLabel = computed(() => {
  if (props.sourceMode === 'none') return '不使用聊天楼层';
  if (props.sourceMode === 'recent') return `最近 ${props.recentCount} 楼`;
  if (props.sourceMode === 'fromStart') return `0-${settings.value.generation.fromStartEnd} 楼`;
  if (props.sourceMode === 'single') return `第 ${props.singleMessageId} 楼`;
  if (props.sourceMode === 'range') return props.rangeText.trim() || '自定义范围';
  if (props.sourceMode === 'all') return '全部楼层';
  return '最新楼层';
});
const lastMessageId = ref(getLastMessageIdSafe());
const pinnedFloorHint = computed(() => resolveReplayPinnedFloorHint(props.replaySource));
const isLockedToOriginalFloors = computed(() =>
  Boolean(
    pinnedFloorHint.value &&
      props.sourceMode === 'range' &&
      props.rangeText.trim() === pinnedFloorHint.value.pinnedRangeText,
  ),
);
const currentDynamicRangeText = computed(() => {
  void lastMessageId.value;
  const hint = pinnedFloorHint.value;
  if (!hint) return '';
  try {
    const visibleMessageIds = getChatMessagesSafe('0-{{lastMessageId}}')
      .filter(message => !message.is_hidden)
      .map(message => message.message_id);
    return resolveDynamicFloorRangeText(hint.originalMode, visibleMessageIds, props.recentCount);
  } catch {
    // 宿主聊天上下文尚未就绪或无楼层时跳过当前楼层预览，保留原稿楼层提示与一键锁回按钮。
    return '';
  }
});

function toggleReplayOriginalFloors() {
  const hint = pinnedFloorHint.value;
  if (!hint) return;
  if (isLockedToOriginalFloors.value) {
    emit('update:sourceMode', hint.originalMode);
    return;
  }
  emit('update:rangeText', hint.pinnedRangeText);
  emit('update:sourceMode', 'range');
}
const requirementEl = ref<HTMLTextAreaElement | null>(null);
function refreshLastMessageId() {
  lastMessageId.value = getLastMessageIdSafe();
}
function syncRequirementHeight() {
  syncTextareaAutoHeight(requirementEl.value);
}
function handleRequirementInput(event: Event) {
  const target = event.target as HTMLTextAreaElement;
  emit('update:userRequirement', target.value);
  syncTextareaAutoHeight(target);
}
onMounted(() => {
  refreshLastMessageId();
  syncRequirementHeight();
});
watch(
  () => props.userRequirement,
  async () => {
    await nextTick();
    syncRequirementHeight();
  },
);
const stopMessageEvents = [
  onTavernEvent('CHAT_CHANGED', refreshLastMessageId),
  onTavernEvent('MESSAGE_SENT', refreshLastMessageId),
  onTavernEvent('MESSAGE_EDITED', refreshLastMessageId),
];
onScopeDispose(() => {
  stopMessageEvents.forEach(stop => stop.stop());
});
const referenceFloorLabel = computed(() =>
  buildReferenceFloorLabel({
    mode: props.sourceMode,
    fromStartEnd: settings.value.generation.fromStartEnd,
    lastMessageId: lastMessageId.value,
    rangeText: props.rangeText,
    singleMessageId: props.singleMessageId,
  }),
);
const advancedSummary = computed(() => {
  const connection = formatTextProviderSelection(
    settings.value.textProvider,
    generationOverride.value.connectionSelection,
  );
  const presetSelection = generationOverride.value.tavernPresetName.trim();
  const pluginPresetId = pluginPresetIdFromSelection(presetSelection);
  const presetName = pluginPresetId
    ? `插件：${pluginPresets.getById(pluginPresetId)?.name || '已失效'}`
    : presetSelection || '当前预设';
  const charName = charReplacement.value.trim();
  const userName = userReplacement.value.trim();
  const aliasSummary = charName || userName ? `称呼：${charName || '默认'} / ${userName || '默认'}` : '';
  return [
    connection,
    ...(props.showPresetSelector ? [presetName] : []),
    sourceModeLabel.value,
    ...(aliasSummary ? [aliasSummary] : []),
  ].join(' · ');
});

const emit = defineEmits<{
  cancel: [];
  generate: [];
  stop: [];
  'update:fromStartEnd': [value: number];
  'update:rangeText': [value: string];
  'update:recentCount': [value: number];
  'update:references': [value: GenerationReferenceItem[]];
  'update:singleMessageId': [value: number];
  'update:sourceMode': [value: SummaryGenerationSourceMode];
  'update:userRequirement': [value: string];
}>();

function updateFromStartEnd(value: number) {
  const normalized = Math.max(0, Math.round(value || 0));
  settings.value.generation.fromStartEnd = normalized;
  emit('update:fromStartEnd', normalized);
}

watch(
  [() => props.fromStartEnd, () => settings.value.generation.fromStartEnd],
  ([draftValue, defaultValue]) => {
    if (draftValue !== defaultValue) emit('update:fromStartEnd', defaultValue);
  },
  { immediate: true },
);

watch(controlsDisabled, disabled => {
  if (disabled) quickPhraseOpen.value = false;
});

watch(quickPhraseGroups, groups => {
  if (!groups.length) {
    openQuickPhraseGroupId.value = '';
    return;
  }
  if (!groups.some(group => group.id === openQuickPhraseGroupId.value)) {
    openQuickPhraseGroupId.value = groups[0].id;
  }
});

function setConnectionSelection(selection: string) {
  generationOverrides.setConnectionSelection(
    overrideRoute.value.appId,
    overrideRoute.value.page,
    selection as TextProviderSelection,
  );
}

function setTavernPresetName(tavernPresetName: string) {
  generationOverrides.setTavernPresetName(overrideRoute.value.appId, overrideRoute.value.page, tavernPresetName);
}

function swapGenerationAliases() {
  const value = charReplacement.value;
  charReplacement.value = userReplacement.value;
  userReplacement.value = value;
}

function toggleQuickPhrasePanel() {
  quickPhraseOpen.value = !quickPhraseOpen.value;
  if (!quickPhraseOpen.value) return;
  if (!quickPhraseGroups.value.some(group => group.id === openQuickPhraseGroupId.value)) {
    openQuickPhraseGroupId.value = quickPhraseGroups.value[0]?.id || '';
  }
}

function toggleQuickPhraseGroup(groupId: string) {
  openQuickPhraseGroupId.value = openQuickPhraseGroupId.value === groupId ? '' : groupId;
}

function appendQuickPhrase(text: string) {
  const phrase = text.trim();
  if (!phrase) return;
  const current = props.userRequirement.trimEnd();
  const separator = current ? '\n' : '';
  emit('update:userRequirement', `${current}${separator}${phrase}`);
}

function quickPhraseLabel(text: string) {
  const characters = Array.from(text.trim());
  return characters.slice(0, 10).join('');
}
</script>

<style scoped>
.pc-generation-panel,
.pc-raw-output {
  min-width: 0;
  max-width: 100%;
  overflow-x: clip;
}

.pc-raw-output {
  margin-top: 14px;
}

.pc-status-card {
  border: 1px solid var(--pc-border);
  border-radius: min(var(--pc-control-radius), 8px);
  background: var(--pc-surface-strong);
  padding: 14px;
}

.pc-status-card.danger {
  border-color: color-mix(in srgb, var(--pc-danger) 42%, var(--pc-border) 58%);
}

.pc-status-card.warning {
  border-color: color-mix(in srgb, #f5a623 42%, var(--pc-border) 58%);
}

.pc-status-card p {
  color: var(--pc-muted);
}

.pc-generation-aliases {
  display: grid;
  gap: 8px;
  min-width: 0;
}

.pc-generation-alias-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  min-width: 0;
}

.pc-generation-alias-grid .pc-field-group,
.pc-generation-alias-grid .pc-field {
  min-width: 0;
}

@media (max-width: 360px) {
  .pc-generation-alias-grid {
    grid-template-columns: 1fr;
  }
}

.pc-quick-phrase-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 10px;
  padding: 8px 0;
  border-top: 1px solid var(--pc-border);
  border-bottom: 1px solid var(--pc-border);
}

.pc-quick-phrase-group + .pc-quick-phrase-group {
  padding-top: 8px;
  border-top: 1px solid color-mix(in srgb, var(--pc-border) 64%, transparent);
}

.pc-quick-phrase-group-toggle {
  /* ui-reuse-allow: collapsible group heading uses a full-width hierarchy control. */
  appearance: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-height: 36px;
  border: 0;
  background: transparent;
  color: var(--pc-text);
  cursor: pointer;
  padding: 0;
  text-align: left;
}

.pc-quick-phrase-group-toggle strong {
  font-size: 13px;
}

.pc-quick-phrase-group-toggle i {
  flex: 0 0 auto;
  color: var(--pc-muted);
  font-size: 12px;
}

.pc-quick-phrase-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  min-width: 0;
  max-width: 100%;
  overflow-x: hidden;
  padding-top: 8px;
}

.pc-quick-phrase-chip {
  width: 100%;
  max-width: 100%;
  background: color-mix(in srgb, var(--pc-theme-accent) 12%, var(--pc-surface) 88%);
  justify-content: flex-start;
  min-inline-size: 0;
  padding: 7px 8px;
  font-size: 12px;
  line-height: 1.4;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pc-generation-advanced {
  margin-top: 12px;
  border-top: 1px solid var(--pc-border);
  border-bottom: 1px solid var(--pc-border);
}

.pc-generation-advanced summary {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-height: 44px;
  padding: 9px 2px;
  color: var(--pc-text);
  cursor: pointer;
  list-style: none;
}

.pc-generation-advanced summary::-webkit-details-marker {
  display: none;
}

.pc-generation-advanced-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.pc-generation-advanced-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-weight: 800;
  white-space: nowrap;
}

.pc-generation-advanced-summary {
  min-width: 0;
  color: var(--pc-muted);
  font-size: 12px;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.pc-generation-advanced-chevron {
  color: var(--pc-muted);
  font-size: 12px;
  transition: transform 0.18s ease;
}

.pc-generation-advanced[open] .pc-generation-advanced-chevron {
  transform: rotate(180deg);
}

.pc-generation-advanced-body {
  display: grid;
  gap: 14px;
  min-width: 0;
  padding: 4px 0 14px;
}

.pc-replay-floor-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px 0;
  border-bottom: 1px solid var(--pc-border);
}

.pc-replay-floor-copy {
  min-width: 0;
  flex: 1 1 180px;
  color: var(--pc-muted);
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.pc-replay-floor-btn {
  flex: 0 0 auto;
  white-space: nowrap;
}

.pc-number-field + .pc-number-field {
  margin-top: 14px;
}

.pc-generation-panel > .pc-area {
  margin-top: 14px;
}

.pc-raw-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.pc-generation-actions {
  display: flex;
  flex-wrap: nowrap;
  margin-top: 16px;
  background: transparent;
  justify-content: flex-end;
}

.pc-generation-actions > button {
  flex: 1 1 0;
  min-width: 0;
  white-space: nowrap;
}

.pc-raw-head {
  align-items: baseline;
}

.pc-raw-area {
  min-height: 180px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}
</style>
