<template>
  <section class="pc-theater-app pc-app-fill">
    <TheaterCatalogPage
      v-if="route.page === 'root'"
      v-model:custom-type-name="customTypeName"
      v-model:custom-type-open="customTypeOpen"
      v-model:query="query"
      v-model:type-view="typeView"
      :entry-count="entries.length"
      :failed-drafts="failedDrafts"
      :get-failed-draft-context="failedDraftContextSummary"
      :get-failed-draft-title="() => '未解析小剧场'"
      :loading="theater.loading"
      :preview-draft="theaterPreviewDraft"
      :type-usage-counts="typeUsageCounts"
      :type-prompt-groups="theaterTypePromptGroups"
      :visible-type-prompts="visibleTypePrompts"
      @discard-preview="discardTheaterPreviewDraft"
      @open-custom-generate="openCustomGenerate"
      @open-failed-draft="openFailedDraft"
      @open-generate="openGenerate"
      @open-history="openHistory"
      @open-preview="openTheaterPreviewDraft"
      @random-type="openRandomVisibleType"
      @remove-failed-draft="removeFailedDraft"
    />

    <TheaterHistoryPage
      v-else-if="route.page === 'history'"
      v-model:filter-open="historyFilterOpen"
      v-model:query="query"
      v-model:sort-desc="sortDesc"
      :entries="filteredEntries"
      :filtered-history-type-tabs="filteredHistoryTypeTabs"
      :history-type-tabs="historyTypeTabs"
      :loading="theater.loading"
      :selected-type-keys="selectedHistoryTypeKeys"
      @clear-filters="clearHistoryTypeFilters"
      @invert-visible="invertVisibleHistoryTypeFilters"
      @open-entry="openEntry"
      @toggle-filter="toggleHistoryTypeFilter"
    />

    <TheaterEntryEditorPage
      v-else-if="route.page === 'editor'"
      v-model:content="draft.content"
      :title="editingEntry?.title"
      @cancel="phone.goBack()"
      @save="submitEntry"
    />

    <TheaterEntryDetailPage
      v-else-if="route.page === 'entry' && activeEntry"
      v-model:catalog-open="showCatalogModal"
      :catalog-items="entryCatalogItems"
      :entry="activeEntry"
      :next-entry-id="nextEntryId"
      :phone-open="isOpen"
      :previous-entry-id="previousEntryId"
      :theme="settings.theme"
      :viewed-entry="viewedEntry!"
      :viewed-version-id="viewedEntryVersionId"
      @bagu="openTheaterBaguScan"
      @bottom="scrollToBottom"
      @clear-version-reasonings="clearTheaterVersionReasonings(activeEntry.id, $event)"
      @delete-versions="removeTheaterVersions(activeEntry.id, $event)"
      @edit="openEditEntry(activeEntry.id, viewedEntryVersionId)"
      @favorite="theater.toggleFavorite(activeEntry.id, viewedEntryVersionId)"
      @filter-type="filterTheaterRecords"
      @navigate-blocked="handleFrameNavigateBlocked"
      @next="openEntry(nextEntryId, true)"
      @previous="openEntry(previousEntryId, true)"
      @remove="removeEntry(activeEntry.id)"
      @rewrite="openRewrite(activeEntry.id)"
      @select-catalog="selectCatalogEntry"
      @select-version="selectTheaterVersion"
      @split-version="splitCurrentTheaterVersion"
      @top="scrollToTop"
      @update:reasoning="updateViewedTheaterReasoning"
    />

    <BaguDetailPage
      v-else-if="route.page === 'bagu-scan' && activeEntry"
      :apply-handler="applyTheaterBaguContent"
      :content="viewedEntry!.content"
      :title="viewedEntry!.title"
    />

    <GenerationFormPage
      v-else-if="route.page === 'generate'"
      v-model:from-start-end="generationDraft.fromStartEnd"
      v-model:range-text="generationDraft.rangeText"
      v-model:recent-count="generationDraft.recentCount"
      v-model:references="selectedReferences"
      v-model:single-message-id="generationDraft.singleMessageId"
      v-model:source-mode="generationSourceMode"
      v-model:user-requirement="generationDraft.userRequirement"
      :capture="captureTheaterPrompt"
      :capture-reset-key="generationPromptPreview"
      :error="generationError"
      :generate-disabled="theaterGenerateDisabled"
      kicker="类型配置"
      :raw-output="generationRawOutput"
      :replay-source="rewriteGenerationReplay?.source ?? null"
      requirement-placeholder="例如：更强调舞台调度、停顿和角色对视。"
      :running="generationRunning"
      @cancel="phone.goBack()"
      @generate="runGeneration"
      @stop="stopGeneration"
    >
      <template #before-fields>
        <SearchableCombobox
          v-model="generationTypeChoice"
          :disabled="generationRunning"
          :empty-label="t`没有匹配类型`"
          :input-label="t`选择小剧场类型`"
          :options="theaterTypeComboboxOptions"
          :placeholder="t`选择或搜索小剧场类型`"
          :toggle-title="t`展开类型列表`"
        />

        <input
          v-if="showGenerationCustomTypeField"
          v-model="generationDraft.typeName"
          class="pc-field"
          type="text"
          :disabled="generationRunning"
          :placeholder="t`自定义类型名称`"
        />
        <TheaterTypeGroupField
          v-if="showGenerationCustomTypeField"
          v-model="generationDraft.typeGroupId"
          :disabled="generationRunning"
        />
        <TheaterTypeGroupField
          v-else-if="selectedGenerationTypePrompt"
          v-model="generationDraft.typeGroupId"
          :disabled="generationRunning"
        />
        <div class="pc-field-group pc-theater-type-prompt-field">
          <div class="pc-field-head">
            <span class="pc-field-label">{{ showGenerationCustomTypeField ? t`类型提示词` : t`本次类型提示词` }}</span>
            <button
              v-if="selectedGenerationTypePrompt"
              class="pc-soft-btn compact"
              type="button"
              :disabled="generationRunning || !generationTypePromptChanged"
              @click="saveExistingGenerationTypePrompt"
            >
              {{ t`保存到类型库` }}
            </button>
          </div>
          <textarea
            v-model="generationDraft.typePrompt"
            class="pc-area compact"
            :disabled="generationRunning"
            :placeholder="t`小剧场类型提示词`"
          ></textarea>
        </div>
        <div v-if="showGenerationCustomTypeField" class="pc-theater-type-library-option">
          <span>{{ t`保存到类型库` }}</span>
          <label class="pc-toggle" title="保存到类型库">
            <input v-model="saveCustomTypeToLibrary" type="checkbox" :disabled="generationRunning" />
            <span></span>
          </label>
        </div>
        <button class="pc-soft-btn" type="button" :disabled="generationRunning" @click="typeRegexOpen = true">
          <i class="fa-solid fa-code"></i>关联正则（{{ generationDraft.displayRuleIds.length }}）
        </button>
        <ContentRegexModal
          v-if="typeRegexOpen"
          v-model="generationDraft.displayRuleIds"
          title="类型关联正则"
          @close="typeRegexOpen = false"
        />
        <button class="pc-soft-btn" type="button" :disabled="generationRunning" @click="openMacroBuilder">
          <i class="fa-solid fa-wand-magic-sparkles"></i>
          <span>{{ t`宏生成器` }}</span>
        </button>
        <p v-if="legacyTypePromptNotice" class="pc-theater-type-notice">
          <i class="fa-solid fa-circle-info"></i>
          <span>{{ legacyTypePromptNotice }}</span>
        </p>
        <p v-if="generationTypeBlockingMessage" class="pc-theater-type-notice warning">
          <i class="fa-solid fa-triangle-exclamation"></i>
          <span>{{ generationTypeBlockingMessage }}</span>
        </p>
      </template>
    </GenerationFormPage>

    <GenerationPreviewPage
      v-else-if="route.page === 'preview' && generationState.preview"
      v-model:content="generationState.preview.content"
      v-model:raw="generationState.preview.raw"
      :reparse-handler="reparsePreviewRaw"
      :reasoning="generationState.preview.generationRecord?.reasoning || ''"
      :save-label="generationState.preview.mode === 'rewrite' ? '保存新版本' : '保存为条目'"
      :source-label="generationState.preview.source.label"
      :text-provider-summary="generationState.preview.typeName"
      :title="generationState.preview.title"
      :warnings="generationState.preview.warnings"
      @update:reasoning="updateGenerationRecordReasoning(generationState.preview, $event)"
      @back="returnToGenerate"
      @reparse="reparsePreviewRaw"
      @save="savePreview"
    >
      <template #content="{ displayContent }">
        <TheaterMixedContent
          :active="isOpen"
          :content="applyTypeRegex(displayContent, generationState.preview)"
          :theme="settings.theme"
          :title="generationState.preview.title"
          @navigate-blocked="handleFrameNavigateBlocked"
        />
      </template>
    </GenerationPreviewPage>

    <FailedDraftRepairPage
      v-else-if="route.page === 'failed-draft' && activeFailedDraft"
      v-model:raw-output="failedDraftRawOutput"
      :regenerate-handler="regenerateFailedDraft"
      :raw-output-semantics="activeFailedDraft.rawOutputSemantics"
      :reasoning="activeFailedDraft.generationRecord?.reasoning || ''"
      :source-label="activeFailedDraft.source.label"
      title="修复小剧场草稿"
      :warnings="activeFailedDraft.warnings"
      @delete="removeFailedDraft(activeFailedDraft.id)"
      @reparse="reparseFailedDraft"
      @update:reasoning="updateGenerationRecordReasoning(activeFailedDraft, $event)"
    />

    <section v-else class="pc-theater-page">
      <EmptyState :title="t`小剧场页面已刷新`" />
    </section>
  </section>
</template>

<script setup lang="ts">
import { contentCleanupForPreview } from '@/util/contentCleanup';
import BaguDetailPage from '@/components/BaguDetailPage.vue';
import EmptyState from '@/components/EmptyState.vue';
import FailedDraftRepairPage from '@/components/FailedDraftRepairPage.vue';
import GenerationFormPage from '@/components/GenerationFormPage.vue';
import GenerationPreviewPage from '@/components/GenerationPreviewPage.vue';
import SearchableCombobox from '@/components/SearchableCombobox.vue';
import TheaterTypeGroupField from '@/components/prompts/TheaterTypeGroupField.vue';
import ContentRegexModal from '@/components/ContentRegexModal.vue';
import { useRegexDisplayStore } from '@/apps/regex-display/store';
import { applyRegexDisplayRules, getRegexRulesByIds, contentRegexUsageKey } from '@/util/regexDisplay';
import TheaterCatalogPage from '@/apps/theater/TheaterCatalogPage.vue';
import TheaterEntryDetailPage from '@/apps/theater/TheaterEntryDetailPage.vue';
import TheaterEntryEditorPage from '@/apps/theater/TheaterEntryEditorPage.vue';
import TheaterHistoryPage from '@/apps/theater/TheaterHistoryPage.vue';
import TheaterMixedContent from '@/apps/theater/TheaterMixedContent.vue';
import { pickVisibleTheaterType } from '@/apps/theater/theaterTypeRandom';
import { useGenerationReplaySession } from '@/composables/useGenerationReplaySession';
import { useFailedDraftRegeneration } from '@/composables/useFailedDraftRegeneration';
import { runContentGenerationFlow } from '@/composables/runContentGenerationFlow';
import { runSingleGeneration } from '@/composables/runSingleGeneration';
import { useSingleGenerationTaskSession } from '@/composables/useSingleGenerationTaskSession';
import { getRegisteredPhoneGenerationAdapter } from '@/core/appRegistry';
import { buildGenerationPreview, captureGenerationPrompt } from '@/core/generationService';
import { buildTheaterGenerateConfig, buildTheaterVersionSplitPrompt } from './generation';
import { usePhoneStore } from '@/store/phone';
import { usePromptStore } from '@/store/prompts';
import { useSettingsStore } from '@/store/settings';
import { resolveTheaterTypeName, useTheaterStore } from '@/store/theater';
import type { FailedGenerationDraft, GenerationReplaySnapshot, HiddenGenerationRecord } from '@/type/generation';
import type { TheaterEntry, TheaterRenderMode } from '@/type/theater';
import { canOpenBaguScan } from '@/util/baguScanGate';
import { useDetailScroll } from '@/util/detailScroll';
import { parseTheaterXmlResult } from '@/util/generation';
import { resolveGenerationReplayReferences } from '@/util/generationReplay';
import { createHiddenGenerationRecord, resolveHiddenGenerationReplay } from '@/util/hiddenGenerationRecord';
import { formatGenerationReferences, type GenerationReferenceItem } from '@/util/references';
import { resolveContentVersion } from '@/util/contentVersions';
import { isContentVersionFavorited } from '@/util/contentVersionFavorites';
import { formatTheaterDisplayTitle } from '@/util/referenceTitleBadges';
import { deleteContentVersionWithConfirmation } from '@/util/deleteContentVersion';
import { appendReferenceDeletionWarning } from '@/util/referenceUsageCheck';
import { completePreviewSave } from '@/util/previewSave';
import { completeFailedDraftReparse, readFailedDraftTarget } from '@/util/failedDraftReparse';
import { usePreviewDraftPersistence } from '@/util/previewDrafts';
import { useInvalidRouteFallback } from '@/util/routeFallback';
import { updateGenerationRecordReasoning } from '@/util/generationReasoning';
import { storeToRefs } from 'pinia';
import { applyBaguWriteback } from '@/util/baguWriteback';

const phone = usePhoneStore();
const prompts = usePromptStore();
const settingsStore = useSettingsStore();
const theater = useTheaterStore();
const theaterGenerationAdapter = getRegisteredPhoneGenerationAdapter('theater', 'generate');
const CUSTOM_THEATER_TYPE_VALUE = '__custom_theater_type__';
const { currentRoute: route, isOpen } = storeToRefs(phone);
const { settings } = storeToRefs(settingsStore);
const generationSourceMode = computed({
  get: () => settings.value.generation.sourceMode,
  set: value => {
    settings.value.generation.sourceMode = value;
  },
});
const replaySession = useGenerationReplaySession({
  appId: 'theater',
  defaultPresetName: () => settings.value.generation.tavernPresetName,
  page: 'generate',
  sourceMode: generationSourceMode,
});
const { entries, failedDrafts } = storeToRefs(theater);
const { appPrompts, typePromptGroups, typePrompts } = storeToRefs(prompts);
const typeRegexOpen = ref(false);
const regexDisplay = useRegexDisplayStore();
function applyTypeRegex(content: string, preview: TheaterPreview) {
  return applyRegexDisplayRules(
    content,
    getRegexRulesByIds(
      regexDisplay.rules,
      preview.displayRuleIds ?? prompts.getTypePrompt(preview.typeId ?? '')?.displayRuleIds ?? [],
      'replace',
    ),
  ).content;
}

const query = ref('');
const typeView = ref<'all' | 'recent'>('recent');
const sortDesc = computed({
  get: () => settings.value.directorySort.theaterDesc,
  set: value => {
    settings.value.directorySort.theaterDesc = value;
  },
});
const selectedHistoryTypeKeys = ref(new Set<string>());
const historyFilterOpen = ref(false);
const customTypeOpen = ref(false);
const customTypeName = ref('');
const draft = reactive({
  content: '',
  renderMode: 'markdown' as TheaterRenderMode,
  title: '',
  typeId: '',
  typeName: '',
});
const generationDraft = reactive({
  displayRuleIds: [] as string[],
  fromStartEnd: 20,
  rangeText: '',
  recentCount: 20,
  renderMode: 'markdown' as TheaterRenderMode,
  singleMessageId: 0,
  typeId: '',
  typeGroupId: '',
  typeName: '',
  typePrompt: '',
  userRequirement: '',
});

const generationState = reactive({
  preview: null as null | {
    content: string;
    draftId: null | string;
    raw: string;
    renderMode: TheaterRenderMode;
    source: {
      label: string;
    };
    title: string;
    mode: 'create' | 'rewrite';
    generationRecord?: HiddenGenerationRecord;
    replay?: GenerationReplaySnapshot;
    targetEntryId: string;
    targetVersionId: string;
    typeId?: string;
    displayRuleIds?: string[];
    typeName: string;
    warnings: string[];
  },
});
const generationSession = useSingleGenerationTaskSession({
  actionId: 'generate',
  appId: 'theater',
  sourcePage: 'generate',
  title: '生成小剧场 · 单次生成',
});
const { error: generationError, rawOutput: generationRawOutput, running: generationRunning } = generationSession;

type TheaterPreview = NonNullable<typeof generationState.preview>;

function normalizeTheaterPreview(preview: TheaterPreview, routeParams: Record<string, string>): TheaterPreview {
  if (preview.mode !== 'rewrite') return preview;
  return {
    ...preview,
    targetEntryId: preview.targetEntryId || routeParams.rewriteEntryId || '',
    targetVersionId: preview.targetVersionId || routeParams.versionId || '',
  };
}

const {
  beginPreviewDraft: beginTheaterPreviewDraft,
  clearPreviewDraft: clearTheaterPreviewDraft,
  discardPreviewDraft: discardTheaterPreviewDraft,
  draft: theaterPreviewDraft,
  openPreviewDraft: openTheaterPreviewDraft,
  persistPreviewDraft: persistTheaterPreviewDraft,
} = usePreviewDraftPersistence<TheaterPreview>({
  appId: 'theater',
  consumeFailedDraft: draftId => theater.deleteFailedDraft(draftId),
  getPreview: () => generationState.preview,
  getRouteParams: () => ({
    ...(typeof route.value.params?.typeId === 'string' ? { typeId: route.value.params.typeId } : {}),
    ...(typeof route.value.params?.rewriteEntryId === 'string'
      ? { rewriteEntryId: route.value.params.rewriteEntryId }
      : {}),
    ...(typeof route.value.params?.versionId === 'string' ? { versionId: route.value.params.versionId } : {}),
  }),
  normalizePreview: (preview, routeParams) => normalizeTheaterPreview(preview, routeParams),
  page: 'preview',
  route,
  setPreview: preview => {
    generationState.preview = preview;
  },
  title: '生成预览',
});

const failedDraftRawOutput = ref('');
const generationCustomTypeSelected = ref(false);
const saveCustomTypeToLibrary = ref(false);
const legacyTypePromptNotice = ref('');
const legacyTypeSelectionRequired = ref(false);
const selectedReferences = ref<GenerationReferenceItem[]>([]);
const entryContentEl = ref<HTMLElement | null>(null);
const { scrollToBottom, scrollToTop } = useDetailScroll(entryContentEl, '.pc-theater-detail-page .pc-detail-content');
const showCatalogModal = ref(false);

const theaterTypePrompts = computed(() => typePrompts.value.filter(item => item.domain === 'theater'));
const theaterTypePromptGroups = computed(() => typePromptGroups.value.filter(group => group.domain === 'theater'));
const activeEntry = computed(() => {
  const entryId = route.value.params?.entryId;
  return entryId ? theater.getEntry(entryId) : null;
});
const viewedEntryVersion = computed(() => {
  const entry = activeEntry.value;
  if (!entry) return null;
  return resolveContentVersion(entry.versions, entry.activeVersionId, route.value.params?.versionId);
});
const viewedEntryVersionId = computed(() => viewedEntryVersion.value?.id || activeEntry.value?.activeVersionId || '');
const viewedEntry = computed<TheaterEntry | null>(() => {
  const entry = activeEntry.value;
  const version = viewedEntryVersion.value;
  return entry && version
    ? {
        ...entry,
        content: version.content,
        favorite: isContentVersionFavorited(entry, version.id),
        generationRecord: version.generationRecord,
        generationReplay: version.generationReplay,
        renderMode: version.renderMode,
        title: version.title,
      }
    : entry;
});

function updateViewedTheaterReasoning(reasoning: string) {
  updateGenerationRecordReasoning(viewedEntryVersion.value || activeEntry.value, reasoning);
}
const rewriteTargetEntry = computed(() => {
  const entryId = route.value.params?.rewriteEntryId;
  return entryId ? theater.getEntry(entryId) : null;
});
const rewriteTargetVersion = computed(() => {
  const entry = rewriteTargetEntry.value;
  if (!entry) return null;
  return resolveContentVersion(entry.versions, entry.activeVersionId, route.value.params?.versionId);
});
const theaterGenerationMode = computed<'create' | 'rewrite'>(() => (rewriteTargetEntry.value ? 'rewrite' : 'create'));
const theaterGenerationAppPrompt = computed(() => appPrompts.value.theater);
const rewriteGenerationReplay = computed(() =>
  rewriteTargetEntry.value?.versions.length
    ? rewriteTargetVersion.value
      ? resolveHiddenGenerationReplay(rewriteTargetVersion.value)
      : undefined
    : rewriteTargetEntry.value
      ? resolveHiddenGenerationReplay(rewriteTargetEntry.value)
      : undefined,
);

function getActiveVersionCreatedAt(entry: TheaterEntry) {
  return resolveContentVersion(entry.versions, entry.activeVersionId)?.createdAt || entry.createdAt;
}

const detailEntries = computed(() =>
  [...entries.value].sort((left, right) => {
    const compare = getActiveVersionCreatedAt(left).localeCompare(getActiveVersionCreatedAt(right));
    return (sortDesc.value ? -compare : compare) || left.id.localeCompare(right.id);
  }),
);
const activeEntryIndex = computed(() =>
  activeEntry.value ? detailEntries.value.findIndex(entry => entry.id === activeEntry.value?.id) : -1,
);
const previousEntryId = computed(() =>
  activeEntryIndex.value > 0 ? detailEntries.value[activeEntryIndex.value - 1]?.id || '' : '',
);
const nextEntryId = computed(() =>
  activeEntryIndex.value >= 0 ? detailEntries.value[activeEntryIndex.value + 1]?.id || '' : '',
);
const entryCatalogItems = computed(() =>
  detailEntries.value.map(entry => ({
    id: entry.id,
    title: formatTheaterDisplayTitle(entry),
    versionCount: Math.max(1, entry.versions.length),
  })),
);
const editingEntry = computed(() => (route.value.params?.entryId && activeEntry.value ? activeEntry.value : null));
const activeFailedDraft = computed(() => {
  const draftId = route.value.params?.draftId;
  return draftId ? theater.getFailedDraft(draftId) : null;
});
const formattedReferences = computed(() => formatGenerationReferences(selectedReferences.value));
const selectedGenerationTypePrompt = computed(() =>
  generationDraft.typeId ? prompts.getTypePrompt(generationDraft.typeId) : null,
);
const theaterTypeComboboxOptions = computed(() => [
  { label: '+ 自定义', value: CUSTOM_THEATER_TYPE_VALUE },
  ...theaterTypePrompts.value.map(typePrompt => ({
    group: theaterTypePromptGroups.value.find(group => group.id === typePrompt.groupId)?.name || '未分组',
    label: typePrompt.name,
    value: typePrompt.id,
  })),
]);
const typeUsageCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const entry of entries.value) {
    counts.set(entry.typeId || entry.typeName, (counts.get(entry.typeId || entry.typeName) || 0) + 1);
  }
  return counts;
});
function getEntryTypeName(entry: { typeId?: string; typeName?: string }) {
  return resolveTheaterTypeName(entry, id => prompts.getTypePrompt(id)?.name);
}

const historyTypeTabs = computed(() => {
  const groups = new Map<
    string,
    {
      count: number;
      key: string;
      label: string;
      latest: string;
    }
  >();
  for (const entry of entries.value) {
    const label = getEntryTypeName(entry);
    const key = label;
    const current = groups.get(key);
    if (current) {
      current.count += 1;
      if (entry.updatedAt > current.latest) current.latest = entry.updatedAt;
      continue;
    }
    groups.set(key, {
      count: 1,
      key,
      label,
      latest: entry.updatedAt,
    });
  }
  return [...groups.values()].sort(
    (left, right) =>
      right.count - left.count ||
      right.latest.localeCompare(left.latest) ||
      left.label.localeCompare(right.label, 'zh-CN'),
  );
});
const filteredHistoryTypeTabs = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  return historyTypeTabs.value
    .filter(tab => !keyword || tab.label.toLocaleLowerCase().includes(keyword))
    .sort((left, right) => {
      const selectedDifference =
        Number(selectedHistoryTypeKeys.value.has(right.key)) - Number(selectedHistoryTypeKeys.value.has(left.key));
      return selectedDifference || right.count - left.count || left.label.localeCompare(right.label, 'zh-CN');
    });
});
const generationTypeChoice = computed({
  get() {
    return generationCustomTypeSelected.value ? CUSTOM_THEATER_TYPE_VALUE : generationDraft.typeId;
  },
  set(value: string) {
    if (value === CUSTOM_THEATER_TYPE_VALUE) {
      startCustomGenerationType();
      return;
    }
    selectGenerationTypePrompt(value);
  },
});
const showGenerationCustomTypeField = computed(() => generationCustomTypeSelected.value);
const generationTypePromptChanged = computed(() => {
  const selected = selectedGenerationTypePrompt.value;
  return Boolean(
    selected &&
    (generationDraft.typePrompt.trim() !== selected.prompt.trim() ||
      generationDraft.typeGroupId !== (selected.groupId || '') ||
      JSON.stringify(generationDraft.displayRuleIds) !== JSON.stringify(selected.displayRuleIds ?? [])),
  );
});
const customTypeNameConflict = computed(() => {
  if (!generationCustomTypeSelected.value) return null;
  const normalizedName = generationDraft.typeName.trim().toLocaleLowerCase();
  if (!normalizedName) return null;
  return (
    theaterTypePrompts.value.find(
      item => item.id !== generationDraft.typeId && item.name.trim().toLocaleLowerCase() === normalizedName,
    ) ?? null
  );
});
const generationTypeBlockingMessage = computed(() => {
  if (legacyTypeSelectionRequired.value && !selectedGenerationTypePrompt.value && !generationDraft.typePrompt.trim()) {
    return '旧版本没有可用的类型提示词，请重新选择类型或填写本次类型提示词。';
  }
  if (generationCustomTypeSelected.value && saveCustomTypeToLibrary.value) {
    if (!generationDraft.typeName.trim()) return '填写类型名称后才能保存为新类型。';
    if (customTypeNameConflict.value)
      return `类型库中已有“${customTypeNameConflict.value.name}”，请直接选择它或更换名称。`;
  }
  return '';
});
const theaterGenerateDisabled = computed(() => Boolean(generationTypeBlockingMessage.value));
const filteredTypePrompts = computed(() => {
  const normalized = query.value.trim().toLowerCase();
  const source = normalized
    ? theaterTypePrompts.value.filter(prompt => {
        if (prompt.name.toLowerCase().includes(normalized)) return true;
        return entries.value.some(
          entry =>
            (entry.typeId === prompt.id || (!prompts.getTypePrompt(entry.typeId ?? '') && entry.typeName === prompt.name)) &&
            `${entry.title}\n${entry.content}`.toLowerCase().includes(normalized),
        );
      })
    : theaterTypePrompts.value;

  return [...source].sort((left, right) => {
    const leftCount = typeUsageCounts.value.get(left.id) || typeUsageCounts.value.get(left.name) || 0;
    const rightCount = typeUsageCounts.value.get(right.id) || typeUsageCounts.value.get(right.name) || 0;
    return rightCount - leftCount || left.name.localeCompare(right.name, 'zh-CN');
  });
});
const recentTypePrompts = computed(() => {
  const promptByKey = new Map<string, (typeof theaterTypePrompts.value)[number]>();
  theaterTypePrompts.value.forEach(prompt => {
    promptByKey.set(prompt.id, prompt);
    promptByKey.set(prompt.name, prompt);
  });
  const seen = new Set<string>();
  const recent = [...entries.value]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map(entry => promptByKey.get(entry.typeId ?? '') || promptByKey.get(entry.typeName))
    .filter((prompt): prompt is (typeof theaterTypePrompts.value)[number] => Boolean(prompt))
    .filter(prompt => {
      if (seen.has(prompt.id)) return false;
      seen.add(prompt.id);
      return true;
    })
    .slice(0, 20);
  return recent.length ? recent : filteredTypePrompts.value.slice(0, 20);
});
const visibleTypePrompts = computed(() => {
  if (query.value.trim() || typeView.value === 'all') return filteredTypePrompts.value;
  return recentTypePrompts.value;
});
const filteredEntries = computed(() => {
  const normalized = query.value.trim().toLowerCase();
  const activeTypeKeys = selectedHistoryTypeKeys.value;
  return detailEntries.value.filter(entry => {
    const typeKey = getEntryTypeName(entry);
    if (activeTypeKeys.size && !activeTypeKeys.has(typeKey)) return false;
    if (!normalized) return true;
    return entry.title.toLowerCase().includes(normalized) || typeKey.toLowerCase().includes(normalized);
  });
});
const generationPromptPreview = computed(() => {
  try {
    return buildGenerationPreview(
      theaterGenerationAdapter,
      {
        appPrompt: theaterGenerationAppPrompt.value,
        entryId: rewriteTargetEntry.value?.id || '',
        existingContent: '',
        mode: theaterGenerationMode.value,
        outputFormat: buildOutputFormat(),
        renderMode: 'markdown',
        typeId: generationDraft.typeId,
        typeName: generationDraft.typeName,
        typePrompt: generationDraft.typePrompt,
        userRequirement: generationDraft.userRequirement,
      },
      {
        generationDefaults: {
          resultMode: settings.value.generation.resultMode,
          stream: settings.value.generation.stream,
          tavernPresetName: settings.value.generation.tavernPresetName,
        },
        references: formattedReferences.value,
        source: {
          fromStartEnd: generationDraft.fromStartEnd,
          mode: settings.value.generation.sourceMode,
          rangeText: generationDraft.rangeText,
          recentCount: generationDraft.recentCount,
          singleMessageId: generationDraft.singleMessageId,
        },
        textProvider: settings.value.textProvider,
      },
    ).text;
  } catch (error) {
    return error instanceof Error ? error.message : '无法生成提示词预览';
  }
});

function captureTheaterPrompt() {
  return captureGenerationPrompt(
    theaterGenerationAdapter,
    buildTheaterGenerateConfig({
      appPrompt: theaterGenerationAppPrompt.value,
      entryId: rewriteTargetEntry.value?.id || '',
      mode: theaterGenerationMode.value,
      outputFormat: buildOutputFormat(),
      typeId: generationDraft.typeId,
      typeName: generationDraft.typeName,
      typePrompt: generationDraft.typePrompt,
      userRequirement: generationDraft.userRequirement,
    }),
    {
      generationDefaults: {
        resultMode: settings.value.generation.resultMode,
        stream: settings.value.generation.stream,
        tavernPresetName: settings.value.generation.tavernPresetName,
      },
      references: formattedReferences.value,
      source: {
        fromStartEnd: generationDraft.fromStartEnd,
        mode: settings.value.generation.sourceMode,
        rangeText: generationDraft.rangeText,
        recentCount: generationDraft.recentCount,
        singleMessageId: generationDraft.singleMessageId,
      },
      textProvider: settings.value.textProvider,
    },
  );
}
watch(
  () => route.value,
  (current, previous) => {
    if (current.appId !== 'theater') {
      replaySession.release();
      return;
    }
    if (current.page !== 'generate' && current.page !== 'preview') replaySession.release();
    if (current.page === 'editor') {
      draft.content = viewedEntry.value?.content || '';
      draft.renderMode = viewedEntry.value?.renderMode || 'markdown';
      draft.title = viewedEntry.value?.title || '';
      draft.typeId = activeEntry.value?.typeId || '';
      draft.typeName = activeEntry.value ? getEntryTypeName(activeEntry.value) : '';
    }

    if (current.page === 'generate' && previous?.page !== 'preview') {
      replaySession.release();
      const initialTypePrompt = prompts.getTypePrompt(current.params?.typeId || '');
      const customTypeName =
        typeof current.params?.customTypeName === 'string' ? current.params.customTypeName.trim() : '';
      selectedReferences.value = [];
      generationDraft.rangeText = '';
      generationDraft.renderMode = 'markdown';
      generationDraft.singleMessageId = 0;
      generationDraft.typeId = current.params?.typeId || '';
      generationDraft.typeGroupId = initialTypePrompt?.groupId || '';
      generationDraft.typeName = initialTypePrompt?.name || customTypeName;
      generationDraft.typePrompt = initialTypePrompt?.prompt || '';
      generationDraft.displayRuleIds = [...(initialTypePrompt?.displayRuleIds ?? [])];
      generationDraft.userRequirement = '';
      generationCustomTypeSelected.value = Boolean(customTypeName && !initialTypePrompt);
      saveCustomTypeToLibrary.value = generationCustomTypeSelected.value;
      legacyTypePromptNotice.value = '';
      legacyTypeSelectionRequired.value = false;
      generationState.preview = null;

      const replay = rewriteGenerationReplay.value;
      if (replay) {
        selectedReferences.value = resolveGenerationReplayReferences(replay);
        replaySession.applyReplay(replay, generationDraft);
        generationDraft.typeId =
          typeof replay.config.typeId === 'string' ? replay.config.typeId : generationDraft.typeId;
        generationDraft.typeName =
          typeof replay.config.typeName === 'string' ? replay.config.typeName : generationDraft.typeName;
        generationDraft.typePrompt =
          typeof replay.config.typePrompt === 'string' ? replay.config.typePrompt : generationDraft.typePrompt;
        generationDraft.typeGroupId = prompts.getTypePrompt(generationDraft.typeId)?.groupId || '';
        generationCustomTypeSelected.value = Boolean(
          !prompts.getTypePrompt(generationDraft.typeId) &&
          (generationDraft.typeId || generationDraft.typeName.trim() || generationDraft.typePrompt.trim()),
        );
      } else if (rewriteTargetEntry.value) {
        if (initialTypePrompt) {
          legacyTypePromptNotice.value = `旧版本没有生成回放，已加载当前类型库中的“${initialTypePrompt.name}”；不会写回旧版本。`;
        } else {
          generationDraft.typeId = '';
          generationDraft.typeName = rewriteTargetEntry.value.typeName || '';
          legacyTypeSelectionRequired.value = true;
          legacyTypePromptNotice.value = '旧版本没有生成回放，且原类型已不存在。';
        }
      }
    }

    if (current.page === 'failed-draft') {
      failedDraftRawOutput.value = activeFailedDraft.value?.rawOutput || '';
    }
  },
  { immediate: true, deep: true },
);

useInvalidRouteFallback({
  source: () => ({
    appId: route.value.appId,
    hasEntry: Boolean(activeEntry.value),
    hasFailedDraft: Boolean(activeFailedDraft.value),
    hasPreview: Boolean(generationState.preview),
    page: route.value.page,
  }),
  isInvalid: current =>
    current.appId === 'theater' &&
    ((current.page === 'preview' && !current.hasPreview) ||
      (['entry', 'bagu-scan'].includes(current.page) && !current.hasEntry) ||
      (current.page === 'failed-draft' && !current.hasFailedDraft)),
  fallback: () => {
    if (route.value.appId !== 'theater') return;
    phone.replacePage(entries.value.length ? 'history' : 'root', entries.value.length ? '小剧场记录' : '小剧场');
  },
});

function draftContextSummary(context: Record<string, unknown>) {
  return typeof context.typeName === 'string' && context.typeName.trim() ? context.typeName : '未分类小剧场';
}

function failedDraftContextSummary(draft: FailedGenerationDraft) {
  return draftContextSummary(draft.context);
}

function selectGenerationTypePrompt(promptId: string) {
  const prompt = prompts.getTypePrompt(promptId);
  generationCustomTypeSelected.value = false;
  saveCustomTypeToLibrary.value = false;
  legacyTypePromptNotice.value = '';
  legacyTypeSelectionRequired.value = false;
  generationDraft.typeId = promptId;
  if (prompt) {
    generationDraft.typeName = prompt.name;
    generationDraft.typePrompt = prompt.prompt;
    generationDraft.displayRuleIds = [...(prompt.displayRuleIds ?? [])];
    generationDraft.typeGroupId = prompt.groupId || '';
    generationDraft.renderMode = 'markdown';
  }
}

function startCustomGenerationType() {
  generationCustomTypeSelected.value = true;
  saveCustomTypeToLibrary.value = true;
  legacyTypePromptNotice.value = '';
  legacyTypeSelectionRequired.value = false;
  generationDraft.typeId = '';
  generationDraft.typeGroupId = '';
  generationDraft.typeName = '';
  generationDraft.typePrompt = '';
  generationDraft.displayRuleIds = [];
  generationDraft.renderMode = 'markdown';
}

function openEditEntry(entryId: string, versionId?: string) {
  phone.pushPage('editor', '编辑小剧场', { entryId, ...(versionId ? { versionId } : {}) });
}

async function splitCurrentTheaterVersion() {
  const entry = activeEntry.value;
  const versionId = viewedEntryVersionId.value;
  if (!entry) return;
  const prompt = buildTheaterVersionSplitPrompt(entry.versions, versionId);
  if (!prompt) return;
  const confirmed = await phone.confirmNotice(prompt.message, {
    confirmLabel: prompt.confirmLabel,
    kind: prompt.kind,
  });
  if (!confirmed) return;
  const result = theater.splitEntryVersion(entry.id, versionId);
  if (!result) {
    toastr.warning('当前版本无法拆分');
    return;
  }
  toastr.success('已拆分为独立小剧场');
  phone.replacePage('entry', result.splitEntry.title, { entryId: result.splitEntry.id, versionId });
}

function openEntry(entryId: string, replaceCurrent = false) {
  if (!entryId) return;
  const entry = theater.getEntry(entryId);
  if (!entry) return;
  if (replaceCurrent) phone.replacePage('entry', entry.title, { entryId });
  else phone.pushPage('entry', entry.title, { entryId });
  void nextTick(() => scrollToTop('auto'));
}

function openTheaterBaguScan() {
  if (!activeEntry.value || !viewedEntry.value) return;
  if (!canOpenBaguScan(viewedEntry.value.content)) return;
  phone.pushPage('bagu-scan', '八股检测', {
    entryId: activeEntry.value.id,
    ...(viewedEntryVersionId.value ? { versionId: viewedEntryVersionId.value } : {}),
  });
}

function selectCatalogEntry(entryId: string) {
  showCatalogModal.value = false;
  openEntry(entryId, true);
}

function openGenerate(typeId?: string, entryId?: string) {
  const params: Record<string, string> = {};
  if (typeId) params.typeId = typeId;
  if (entryId) params.entryId = entryId;
  phone.pushPage('generate', '小剧场配置', Object.keys(params).length ? params : undefined);
}

function openRandomVisibleType() {
  const typePrompt = pickVisibleTheaterType(visibleTypePrompts.value);
  if (!typePrompt) return;
  openGenerate(typePrompt.id);
}

function openRewrite(entryId: string) {
  const entry = theater.getEntry(entryId);
  if (!entry) return;
  phone.pushPage('generate', '重新生成小剧场', {
    rewriteEntryId: entryId,
    typeId: entry.typeId || '',
    ...(viewedEntryVersionId.value ? { versionId: viewedEntryVersionId.value } : {}),
  });
}

function selectTheaterVersion(versionId: string) {
  if (!activeEntry.value) return;
  const entry = theater.activateEntryVersion(activeEntry.value.id, versionId);
  if (!entry) return;
  phone.replacePage('entry', entry.title, { entryId: entry.id, versionId });
}

function removeTheaterVersions(entryId: string, versionIds: string[]) {
  const result = theater.deleteEntryVersions(entryId, versionIds);
  if (!result) {
    toastr.warning('至少需要保留 1 个版本');
    return;
  }
  const survivingViewed = result.entry.versions.some(version => version.id === viewedEntryVersionId.value)
    ? viewedEntryVersionId.value
    : result.activeVersion.id;
  phone.replacePage('entry', result.entry.title, {
    entryId: result.entry.id,
    versionId: survivingViewed,
  });
  toastr.success(`已删除 ${result.removedCount} 个小剧场版本`);
}

function clearTheaterVersionReasonings(entryId: string, versionIds: string[]) {
  const result = theater.clearEntryVersionReasonings(entryId, versionIds);
  if (result.removedCount > 0) toastr.success(`已清理 ${result.removedCount} 个版本的思维链`);
}

async function removeTheaterVersion(versionId: string) {
  const entry = activeEntry.value;
  if (!entry) return;
  await deleteContentVersionWithConfirmation({
    versions: entry.versions,
    versionId,
    confirmNotice: phone.confirmNotice,
    selectNoticeOption: phone.selectNoticeOption,
    entityLabel: '小剧场',
    note: '只会删除这个版本。',
    remove: () => theater.deleteEntryVersion(entry.id, versionId),
    keepOnly: () => theater.keepOnlyEntryVersion(entry.id, versionId),
    activate: previous => {
      theater.activateEntryVersion(entry.id, previous.id);
    },
    navigate: result => {
      phone.replacePage('entry', result.entry.title, {
        entryId: result.entry.id,
        versionId: result.entry.activeVersionId,
      });
    },
    successMessage: '已删除当前小剧场版本',
    notifySuccess: message => toastr.success(message),
  });
}

function openCustomGenerate() {
  const name = customTypeName.value.trim();
  if (!name) return;
  customTypeOpen.value = false;
  customTypeName.value = '';
  phone.pushPage('generate', '小剧场配置', { customTypeName: name });
}

function openHistory() {
  phone.pushPage('history', '小剧场记录');
}

function filterTheaterRecords(label: string) {
  const normalized = label.trim();
  if (!normalized) return;
  const matchedTab = historyTypeTabs.value.find(tab => tab.label === normalized);
  selectedHistoryTypeKeys.value = new Set(matchedTab ? [matchedTab.key] : []);
  if (route.value.page === 'history') return;
  phone.pushPage('history', '小剧场记录');
}

function clearHistoryTypeFilters() {
  selectedHistoryTypeKeys.value = new Set();
}

function invertVisibleHistoryTypeFilters() {
  const next = new Set(selectedHistoryTypeKeys.value);
  filteredHistoryTypeTabs.value.forEach(tab => {
    if (next.has(tab.key)) next.delete(tab.key);
    else next.add(tab.key);
  });
  selectedHistoryTypeKeys.value = next;
}

function toggleHistoryTypeFilter(key: string) {
  const next = new Set(selectedHistoryTypeKeys.value);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  selectedHistoryTypeKeys.value = next;
}

function openFailedDraft(draftId: string) {
  const failedDraft = theater.getFailedDraft(draftId);
  if (!failedDraft) return;
  phone.pushPage('failed-draft', '解析失败草稿', { draftId });
}

function submitEntry() {
  const input = {
    content: draft.content,
    renderMode: 'markdown' as const,
    title: draft.title,
    typeId: draft.typeId,
    typeName: draft.typeName,
  };

  if (editingEntry.value && route.value.params?.entryId) {
    const versionId = route.value.params?.versionId;
    const entry = versionId
      ? theater.updateEntryVersion(route.value.params.entryId, versionId, {
          content: input.content,
          renderMode: input.renderMode,
          title: input.title,
        })
      : theater.updateEntry(route.value.params.entryId, input);
    if (!entry) return;
    if (versionId) {
      theater.updateEntryMetadata(entry.id, {
        typeId: input.typeId,
        typeName: input.typeName,
      });
    }
    phone.replacePage('entry', versionId ? draft.title : entry.title, {
      entryId: entry.id,
      ...(versionId ? { versionId } : {}),
    });
    return;
  }

  const entry = theater.createEntry(input);
  phone.replacePage('entry', entry.title, { entryId: entry.id });
}

function applyTheaterBaguContent(content: string) {
  const entry = activeEntry.value;
  const viewed = viewedEntry.value;
  if (!entry || !viewed) return false;
  const versionId = route.value.params?.versionId;
  return applyBaguWriteback({
    content,
    flush: () => theater.flushCurrentScope(),
    versionId,
    update: next => {
      const input = {
        content: next,
        renderMode: viewed.renderMode,
        title: viewed.title,
        typeId: entry.typeId,
        typeName: entry.typeName,
      };
      return versionId
        ? theater.updateEntryVersion(entry.id, versionId, input)
        : theater.updateEntry(entry.id, input);
    },
  });
}

function buildOutputFormat() {
  return prompts.resolveOutputFormat('theater.generate');
}

function returnToGenerate() {
  if (generationState.preview?.draftId) {
    phone.replacePage('failed-draft', '解析失败草稿', { draftId: generationState.preview.draftId });
    return;
  }
  const preview = generationState.preview;
  const targetEntryId = preview?.targetEntryId || route.value.params?.rewriteEntryId || '';
  const targetVersionId = preview?.targetVersionId || route.value.params?.versionId || '';
  if (preview?.mode === 'rewrite' && !targetEntryId) {
    toastr.warning('找不到要重写的小剧场，无法保留重写状态');
    return;
  }
  phone.replacePage('generate', preview?.mode === 'rewrite' ? '重新生成小剧场' : '小剧场配置', {
    ...(preview?.typeId ? { typeId: preview.typeId } : {}),
    ...(targetEntryId ? { rewriteEntryId: targetEntryId } : {}),
    ...(targetVersionId ? { versionId: targetVersionId } : {}),
  });
}

function saveExistingGenerationTypePrompt() {
  const selected = selectedGenerationTypePrompt.value;
  if (!selected || !generationTypePromptChanged.value) return;
  const updated = prompts.updateTypePrompt(selected.id, {
    domain: 'theater',
    groupId: generationDraft.typeGroupId,
    name: selected.name,
    prompt: generationDraft.typePrompt,
    displayRuleIds: [...generationDraft.displayRuleIds],
  });
  if (!updated) {
    toastr.warning('类型提示词已不存在，无法保存到类型库');
    return;
  }
  generationDraft.typePrompt = updated.prompt;
  toastr.success(`已更新类型库中的“${updated.name}”`);
}

function openMacroBuilder() {
  phone.pushRoute('macro-builder', 'root', '宏生成器');
}

function saveCustomGenerationTypePrompt() {
  if (!generationCustomTypeSelected.value || !saveCustomTypeToLibrary.value) return true;
  if (generationTypeBlockingMessage.value) {
    toastr.warning(generationTypeBlockingMessage.value);
    return false;
  }
  const created = prompts.createTypePrompt({
    domain: 'theater',
    groupId: generationDraft.typeGroupId,
    name: generationDraft.typeName,
    prompt: generationDraft.typePrompt,
    displayRuleIds: [...generationDraft.displayRuleIds],
    renderMode: 'markdown',
  });
  generationDraft.typeId = created.id;
  generationDraft.typeName = created.name;
  generationDraft.typePrompt = created.prompt;
  generationCustomTypeSelected.value = false;
  saveCustomTypeToLibrary.value = false;
  legacyTypeSelectionRequired.value = false;
  toastr.success(`已将“${created.name}”保存为新类型`);
  return true;
}

async function runGeneration() {
  if (theaterGenerateDisabled.value) {
    toastr.warning(generationTypeBlockingMessage.value);
    return;
  }
  if (!saveCustomGenerationTypePrompt()) return;
  await runContentGenerationFlow({
    appId: 'theater',
    captureTarget: () => {
      beginTheaterPreviewDraft();
      generationState.preview = null;
      return {
        entryId: rewriteTargetEntry.value?.id || '',
        mode: theaterGenerationMode.value,
        versionId: rewriteTargetVersion.value?.id || '',
      };
    },
    run: target =>
      runSingleGeneration({
        adapter: theaterGenerationAdapter,
        createFailedDraft: input => theater.createFailedDraft(input),
        createOverrides: {
          sourceParams: target.entryId ? { entryId: target.entryId } : {},
          title: target.mode === 'rewrite' ? '重新生成小剧场' : '生成小剧场 · 单次生成',
        },
        failureLabel: '建立小剧场生成任务',
        payload: () =>
          buildTheaterGenerateConfig({
            appPrompt: theaterGenerationAppPrompt.value,
            entryId: target.entryId,
            mode: target.mode,
            outputFormat: buildOutputFormat(),
            typeId: generationDraft.typeId,
            typeName: generationDraft.typeName,
            typePrompt: generationDraft.typePrompt,
            userRequirement: generationDraft.userRequirement,
            versionId: target.versionId,
          }),
        session: generationSession,
        settings: {
          generationDefaults: {
            resultMode: settings.value.generation.resultMode,
            stream: settings.value.generation.stream,
            tavernPresetName: settings.value.generation.tavernPresetName,
          },
          referenceItems: selectedReferences.value,
          references: formattedReferences.value,
          source: {
            fromStartEnd: generationDraft.fromStartEnd,
            mode: settings.value.generation.sourceMode,
            rangeText: generationDraft.rangeText,
            recentCount: generationDraft.recentCount,
            singleMessageId: generationDraft.singleMessageId,
          },
          textProvider: settings.value.textProvider,
        },
      }),
    session: generationSession,
    setRawOutput: rawOutput => {
      failedDraftRawOutput.value = rawOutput;
    },
    onSaved: ({ result, target, task }) => {
      generationSession.complete(task.id, {
        currentLabel: `已保存小剧场：${result.data.title}`,
        resultPage: 'entry',
        resultParams: {
          entryId: result.saved.entry.id,
          ...(result.saved.versionId ? { versionId: result.saved.versionId } : {}),
        },
        resultState: 'saved',
        resultTitle: result.data.title,
      });
      toastr.success(target.mode === 'rewrite' ? '已保存并切换到小剧场新版本' : '已生成并保存小剧场');
      void phone.presentGeneratedPage('theater', 'entry', result.data.title, {
        entryId: result.saved.entry.id,
        ...(result.saved.versionId ? { versionId: result.saved.versionId } : {}),
      });
    },
    planPreview: ({ result, target }) => ({
      completeLabel: '小剧场已生成，等待确认',
      preview: {
        content: result.data.content,
        displayRuleIds: [...generationDraft.displayRuleIds],
        draftId: null,
        generationRecord: result.generationRecord,
        mode: target.mode,
        raw: result.rawOutput,
        renderMode: 'markdown' as const,
        source: {
          label: result.source.label,
        },
        targetEntryId: target.entryId,
        targetVersionId: target.versionId,
        title: result.data.title,
        typeId: generationDraft.typeId || undefined,
        typeName: generationDraft.typeName.trim() || '未分类小剧场',
        warnings: result.warnings,
      },
      resultTitle: '生成预览',
    }),
    applyPreview: preview => {
      generationState.preview = preview;
    },
    persistDraft: () => persistTheaterPreviewDraft(),
    present: { page: 'preview', title: '生成预览' },
  });
}
function savePreview() {
  const preview = generationState.preview;
  if (!preview) return;

  if (preview.mode === 'rewrite' && !preview.targetEntryId) {
    toastr.warning('找不到要重写的小剧场，无法保存为新版本');
    return;
  }

  const saved =
    preview.mode === 'rewrite' && preview.targetEntryId
      ? theater.appendEntryVersion(preview.targetEntryId, {
          content: preview.content,
          cleanup: contentCleanupForPreview(preview),
          generationRecord:
            preview.generationRecord ||
            (preview.replay ? createHiddenGenerationRecord('generate', preview.replay) : undefined),
          renderMode: 'markdown',
          title: preview.title,
        })
      : theater.createEntry({
          content: preview.content,
          cleanup: contentCleanupForPreview(preview),
          generationRecord:
            preview.generationRecord ||
            (preview.replay ? createHiddenGenerationRecord('generate', preview.replay) : undefined),
          renderMode: 'markdown',
          title: preview.title,
          typeId: preview.typeId,
          typeName: preview.typeName,
        });
  if (!saved) {
    toastr.warning('目标小剧场不存在，无法保存重写版本');
    return;
  }
  const entry = 'entry' in saved ? saved.entry : saved;
  const versionId = 'version' in saved ? saved.version.id : '';
  if (
    preview.displayRuleIds !== undefined &&
    JSON.stringify(preview.displayRuleIds) !==
      JSON.stringify(prompts.getTypePrompt(entry.typeId ?? '')?.displayRuleIds ?? [])
  ) {
    regexDisplay.getUsage(contentRegexUsageKey('theater', [entry.id, versionId])).displayRuleIds = [
      ...preview.displayRuleIds,
    ];
  }
  completePreviewSave({
    clearDraft: clearTheaterPreviewDraft,
    closePreview: () => {
      generationState.preview = null;
    },
    deleteFailedDraft: theater.deleteFailedDraft,
    draftId: preview.draftId,
    navigate: () => {
      phone.replacePage('entry', versionId ? preview.title : entry.title, {
        entryId: entry.id,
        ...(versionId ? { versionId } : {}),
      });
    },
    notify: message => toastr.success(message),
    successMessage: preview.mode === 'rewrite' ? '已保存并切换到小剧场新版本' : '已保存小剧场',
  });
}

function reparsePreviewRaw() {
  const preview = generationState.preview;
  if (!preview) return false;
  const rawOutput = preview.raw;
  if (!rawOutput.trim()) {
    toastr.warning('先补一点可解析的 XML 内容');
    return false;
  }

  const parsed = parseTheaterXmlResult(rawOutput, { preserveContentMarkup: true });
  if (!parsed.ok) {
    preview.raw = rawOutput;
    preview.warnings = parsed.warnings;
    toastr.warning(parsed.warnings.join('；') || '还是没能解析成功');
    return false;
  }

  preview.content = parsed.data.content;
  preview.raw = rawOutput;
  preview.renderMode = 'markdown';
  preview.title = parsed.data.title;
  preview.warnings = parsed.warnings;
  persistTheaterPreviewDraft();
  toastr.success('已按原始输出重新解析');
  return true;
}

function stopGeneration() {
  generationSession.stop();
}

async function removeEntry(entryId: string) {
  const entry = theater.getEntry(entryId);
  if (entry && entry.versions.length > 1) {
    await removeTheaterVersion(viewedEntryVersionId.value);
    return;
  }
  const shouldDelete = await phone.confirmNotice(
    appendReferenceDeletionWarning(
      `要删除小剧场“${entry?.title || '未命名条目'}”的最后一个版本吗？删除后这条记录也会移除。`,
      [`theater:entry:${entryId}`],
    ),
    {
      confirmLabel: '删除',
      kind: 'warning',
    },
  );
  if (!shouldDelete) return;
  theater.deleteEntry(entryId);
  if (route.value.page === 'entry' || route.value.page === 'editor') {
    phone.replacePage(entries.value.length ? 'history' : 'root', entries.value.length ? '小剧场记录' : '小剧场');
  }
  toastr.success('已删除小剧场');
}

async function removeFailedDraft(draftId: string) {
  const shouldDelete = await phone.confirmNotice('要删除这条解析失败草稿吗？原始输出也会一并移除。', {
    confirmLabel: '删除',
    kind: 'warning',
  });
  if (!shouldDelete) return;
  theater.deleteFailedDraft(draftId);
  failedDraftRawOutput.value = '';
  if (route.value.page === 'failed-draft') {
    phone.replacePage(entries.value.length ? 'history' : 'root', entries.value.length ? '小剧场记录' : '小剧场');
  }
  toastr.success('已删除失败草稿');
}

function reparseFailedDraft() {
  const failedDraft = activeFailedDraft.value;
  if (!failedDraft) return;

  const rawOutput = failedDraftRawOutput.value;
  if (!rawOutput.trim()) {
    toastr.warning('先补一点可解析的 XML 内容');
    return;
  }

  const parsed = parseTheaterXmlResult(rawOutput, { preserveContentMarkup: true });
  if (!parsed.ok) {
    theater.updateFailedDraft(failedDraft.id, {
      rawOutput,
      warnings: parsed.warnings,
    });
    failedDraftRawOutput.value = rawOutput;
    toastr.warning(parsed.warnings.join('；') || '还是没能解析成功');
    return;
  }

  const target = readFailedDraftTarget(failedDraft.context);
  const mode = failedDraft.context.mode === 'rewrite' && target.entryId ? 'rewrite' : 'create';
  const preview: TheaterPreview = {
    content: parsed.data.content,
    draftId: null,
    raw: rawOutput,
    renderMode: 'markdown',
    mode,
    source: {
      label: failedDraft.source.label,
    },
    title: parsed.data.title,
    generationRecord: failedDraft.generationRecord,
    targetEntryId: mode === 'rewrite' ? target.entryId : '',
    targetVersionId: mode === 'rewrite' ? target.versionId : '',
    typeId: typeof failedDraft.context.typeId === 'string' ? failedDraft.context.typeId : undefined,
    typeName:
      typeof failedDraft.context.typeName === 'string' && failedDraft.context.typeName.trim()
        ? failedDraft.context.typeName
        : '未分类小剧场',
    warnings: parsed.warnings,
  };
  completeFailedDraftReparse({
    deleteDraft: draftId => theater.deleteFailedDraft(draftId),
    draft: failedDraft,
    navigate: () => {
      failedDraftRawOutput.value = '';
      phone.replacePage('preview', '生成预览');
    },
    persistDraft: () => persistTheaterPreviewDraft(),
    preview,
    rawOutput,
    setPreview: preview => {
      generationState.preview = preview;
    },
    updateDraft: (draftId, patch) => theater.updateFailedDraft(draftId, patch),
    warnings: parsed.warnings,
  });
}

function handleFrameNavigateBlocked() {
  toastr.warning('检测到 Frontend 视图尝试重新加载，已按安全策略卸载 iframe');
}
const regenerateFailedDraft = useFailedDraftRegeneration({
  draft: () => activeFailedDraft.value,
  rawOutput: failedDraftRawOutput,
  reparse: reparseFailedDraft,
});
</script>

<style scoped>
.pc-theater-app,
.pc-theater-page {
  min-height: 100%;
}

.pc-theater-page {
  display: grid;
  align-content: start;
  gap: 14px;
}

.pc-detail-content {
  margin: 0;
  overflow: auto;
  color: var(--pc-text);
  font-family: var(--pc-reader-font-family);
  font-size: var(--pc-reader-font-size);
  line-height: var(--pc-reader-line-height);
  white-space: pre-wrap;
}

.pc-detail-content :deep(*) {
  font-family: inherit;
}

.pc-theater-type-library-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: var(--pc-text);
  font-size: 13px;
  font-weight: 650;
}

.pc-theater-type-notice {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 0;
  color: var(--pc-muted);
  font-size: 12px;
  line-height: 1.45;
}

.pc-theater-type-notice.warning {
  color: var(--pc-danger);
}
</style>
