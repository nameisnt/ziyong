<template>
  <section class="pc-diary-app pc-app-fill">
    <DiaryCatalogPage
      v-if="route.page === 'root'"
      :failed-drafts="failedDrafts"
      :get-failed-draft-context="failedDraftBookTitle"
      :loading="diary.loading"
      :preview-draft="diaryPreviewDraft"
      :shelf-books="shelfBooks"
      @create="openCreationMode"
      @discard-preview="discardDiaryPreviewDraft"
      @open-book="openBook"
      @open-failed-draft="openFailedDraft"
      @open-preview="openDiaryPreviewDraft"
      @remove-failed-draft="removeFailedDraft"
    />

    <DiaryBookPage
      v-else-if="route.page === 'book' && activeBook"
      v-model:query="query"
      :book="activeBook"
      :entries="filteredEntries"
      :failed-drafts="activeBookFailedDrafts"
      :get-failed-draft-context="failedDraftBookTitle"
      :sort-desc="sortDesc"
      @batch="openBatchGenerate(activeBook.id)"
      @generate="openGenerate(activeBook.id)"
      @open-entry="openEntry(activeBook.id, $event)"
      @open-failed-draft="openFailedDraft"
      @remove-book="removeBook(activeBook.id)"
      @remove-failed-draft="removeFailedDraft"
      @rename="openRenameBook(activeBook.id)"
      @toggle-sort="sortDesc = !sortDesc"
    />

    <DiaryBookEditorPage
      v-else-if="route.page === 'rename-book' && activeBook"
      v-model:title="bookTitle"
      :perspective-name="activeBook.perspective.name"
      @cancel="phone.goBack()"
      @save="submitRenameBook"
    />

    <DiaryEntryDetailPage
      v-else-if="route.page === 'entry' && activeBook && activeEntry"
      v-model:catalog-open="showCatalogModal"
      :catalog-items="entryCatalogItems"
      :entry="viewedEntry || activeEntry"
      :next-id="nextEntryId"
      :previous-id="previousEntryId"
      :versions="activeEntry.versions"
      :viewed-version-id="viewedEntryVersionId"
      @bagu="openDiaryBaguScan"
      @bottom="scrollToBottom"
      @clear-version-reasonings="clearDiaryVersionReasonings(activeBook.id, activeEntry.id, $event)"
      @delete="removeEntry(activeBook.id, activeEntry.id)"
      @delete-versions="removeDiaryVersions(activeBook.id, activeEntry.id, $event)"
      @edit="openEditEntry(activeBook.id, activeEntry.id)"
      @favorite="diary.toggleFavorite(activeBook.id, activeEntry.id, viewedEntryVersionId)"
      @next="openEntry(activeBook.id, nextEntryId, true)"
      @previous="openEntry(activeBook.id, previousEntryId, true)"
      @read-reaction="openReadReaction(activeBook.id, activeEntry.id)"
      @rewrite="openRewriteEntry"
      @select-catalog="selectCatalogEntry"
      @select-version="selectEntryVersion"
      @top="scrollToTop"
      @update:reasoning="updateGenerationRecordReasoning(activeEntry, $event)"
    />

    <DiaryBaguPage
      v-else-if="route.page === 'bagu-scan' && activeBook && activeEntry"
      :apply-handler="applyDiaryBaguContent"
      :entry="viewedEntry || activeEntry"
    />

    <DiaryEntryEditorPage
      v-else-if="route.page === 'editor'"
      v-model:book-title="draft.bookTitle"
      v-model:content="draft.content"
      v-model:directory-order="draft.directoryOrder"
      v-model:kind="draft.kind"
      v-model:occurred-at="draft.occurredAt"
      v-model:perspective-name="draft.perspectiveName"
      v-model:readers="draft.readers"
      v-model:title="draft.title"
      :editing-title="editingEntry?.title || ''"
      :show-book-fields="!activeBook"
      :show-order="Boolean(editingEntry)"
      @cancel="phone.goBack()"
      @save="submitEntry"
    />

    <ContentGenerateForm
      v-else-if="route.page === 'generate'"
      v-model:from-start-end="generationDraft.fromStartEnd"
      v-model:range-text="generationDraft.rangeText"
      v-model:recent-count="generationDraft.recentCount"
      v-model:references="selectedReferences"
      v-model:single-message-id="generationDraft.singleMessageId"
      v-model:source-mode="settings.generation.sourceMode"
      v-model:user-requirement="generationDraft.userRequirement"
      :capture="captureDiaryPrompt"
      :capture-reset-key="generationPromptPreview"
      :default-preset-selection="BUILTIN_DIARY_PRESET_SELECTION"
      :error="diaryGenerationError"
      :raw-output="diaryGenerationRawOutput"
      :replay-source="rewriteDiaryReplaySource"
      requirement-placeholder="例如：更克制、更私密一点，少写结论，多写当下情绪。"
      :running="diaryGenerationRunning"
      :title="isRewriteEntry ? '重新生成日记' : '生成一篇新的日记'"
      @cancel="phone.goBack()"
      @generate="runGeneration"
      @stop="stopGeneration"
    >
      <template v-if="!activeBook" #before-fields>
        <input
          v-model="generationDraft.perspectiveName"
          class="pc-field"
          type="text"
          :disabled="diaryGenerationRunning"
          placeholder="视角角色名"
        />
      </template>
    </ContentGenerateForm>

    <BatchGenerationPreviewPage
      v-else-if="route.page === 'batch-preview' && batchPreviewTask"
      :can-save="batchPreviewTask.status === 'completed'"
      :items="batchPreviewItems"
      kind="diary"
      :parse-handler="parseDiaryGeneratedResult"
      :save-handler="saveBatchPreview"
      @back="returnFromBatchPreview"
      @change="updateBatchPreview"
    />

    <DiaryBatchPage
      v-else-if="route.page === 'batch-generate'"
      v-model:book-title="batchDraft.bookTitle"
      v-model:connection-selection="batchDraft.connectionSelection"
      v-model:floor-mode="batchDraft.floorMode"
      v-model:floor-text="batchDraft.floorText"
      v-model:group-mode="batchDraft.groupMode"
      v-model:group-size="batchDraft.groupSize"
      v-model:include-ai="batchDraft.includeAi"
      v-model:include-user="batchDraft.includeUser"
      v-model:perspective-name="batchDraft.perspectiveName"
      v-model:references="selectedReferences"
      v-model:rpm-limit="batchDraft.rpmLimit"
      v-model:tavern-preset-name="batchDraft.tavernPresetName"
      v-model:user-requirement="batchDraft.userRequirement"
      :inputs-locked="batchInputsLocked"
      :show-book-fields="!activeBook"
      :state="batchState"
      @cancel="phone.goBack()"
      @generate="runBatchGeneration"
      @preview="openBatchProgressPreview"
      @reset="resetBatchProgress"
      @stop="stopBatchGeneration"
    />

    <ContentGenerateForm
      v-else-if="route.page === 'reaction-generate' && activeBook && activeEntry"
      v-model:from-start-end="reactionDraft.fromStartEnd"
      v-model:range-text="reactionDraft.rangeText"
      v-model:recent-count="reactionDraft.recentCount"
      v-model:references="selectedReferences"
      v-model:single-message-id="reactionDraft.singleMessageId"
      v-model:source-mode="settings.generation.sourceMode"
      v-model:user-requirement="reactionDraft.userRequirement"
      :capture="captureReactionPrompt"
      :capture-reset-key="reactionPromptPreview"
      :error="reactionGenerationError"
      :raw-output="reactionGenerationRawOutput"
      :replay-source="rewriteReactionReplaySource"
      requirement-placeholder="例如：更像读完以后压在心里的私密独白。"
      :running="reactionGenerationRunning"
      :title="isRewriteReaction ? '重写阅读反应' : '生成阅读反应'"
      @cancel="phone.goBack()"
      @generate="runReadReactionGeneration"
      @stop="stopGeneration"
    >
      <template #before-fields>
        <input
          v-model="reactionDraft.readerName"
          class="pc-field"
          type="text"
          :disabled="reactionGenerationRunning"
          placeholder="阅读者名字"
        />
        <div v-if="isRewriteReaction" class="pc-field-group">
          <label class="pc-field-label">
            {{ reactionDraft.sourceTitle ? `被阅读的日记正文（${reactionDraft.sourceTitle}）` : '被阅读的日记正文' }}
          </label>
          <textarea
            v-model="reactionDraft.sourceContent"
            class="pc-area"
            rows="4"
            :disabled="reactionGenerationRunning"
            placeholder="未找到原日记记录，可手动粘贴被阅读的日记正文"
          ></textarea>
        </div>
      </template>
    </ContentGenerateForm>

    <DiaryPreviewPage
      v-else-if="route.page === 'preview' && generationState.preview"
      v-model:content="generationState.preview.content"
      v-model:raw="generationState.preview.raw"
      :action="generationState.preview.action"
      :is-reaction="
        generationState.preview.action === 'read-reaction' || generationState.preview.rewriteKind === 'read-reaction'
      "
      :occurred-at="generationState.preview.occurredAt || ''"
      :perspective-name="generationState.preview.perspective.name"
      :reparse-handler="reparsePreviewRaw"
      :reasoning="generationState.preview.generationRecord?.reasoning || ''"
      :title="generationState.preview.title"
      :warnings="generationState.preview.warnings"
      @back="returnToGenerate"
      @reparse="reparsePreviewRaw"
      @update:reasoning="updateGenerationRecordReasoning(generationState.preview, $event)"
      @save="savePreview"
    />

    <FailedDraftPage
      v-else-if="route.page === 'failed-draft' && activeFailedDraft"
      v-model:raw-output="failedDraftRawOutput"
      :regenerate-handler="regenerateFailedDraft"
      :reasoning="activeFailedDraft.generationRecord?.reasoning || ''"
      :source-label="activeFailedDraft.source.label"
      title="修复日记草稿"
      @delete="removeFailedDraft(activeFailedDraft.id)"
      @reparse="reparseFailedDraft"
      @update:reasoning="updateGenerationRecordReasoning(activeFailedDraft, $event)"
    />
    <CreationModeModal
      :open="creationModeOpen"
      :options="diaryCreationOptions"
      subtitle="选择后才进入具体生成页面"
      title="添加日记"
      @close="creationModeOpen = false"
      @select="selectDiaryCreationMode"
    />
  </section>
</template>

<script setup lang="ts">
import { contentCleanupForPreview } from '@/util/contentCleanup';
import DiaryBookPage from '@/apps/diary/DiaryBookPage.vue';
import DiaryBookEditorPage from '@/apps/diary/DiaryBookEditorPage.vue';
import DiaryBaguPage from '@/apps/diary/DiaryBaguPage.vue';
import DiaryBatchPage from '@/apps/diary/DiaryBatchPage.vue';
import DiaryCatalogPage from '@/apps/diary/DiaryCatalogPage.vue';
import BatchGenerationPreviewPage from '@/components/BatchGenerationPreviewPage.vue';
import CreationModeModal, { type CreationModeOption } from '@/components/CreationModeModal.vue';
import FailedDraftPage from '@/components/FailedDraftPage.vue';
import DiaryEntryDetailPage from '@/apps/diary/DiaryEntryDetailPage.vue';
import DiaryEntryEditorPage from '@/apps/diary/DiaryEntryEditorPage.vue';
import ContentGenerateForm from '@/components/ContentGenerateForm.vue';
import DiaryPreviewPage from '@/apps/diary/DiaryPreviewPage.vue';
import { buildDiaryBatchJobs, selectDiaryBatchFloors } from '@/apps/diary/batch';
import { BUILTIN_DIARY_PRESET_SELECTION, resolveDiaryPresetSelection } from '@/apps/preset-manager/builtinDiaryPreset';
import { useCatalogDetailNavigation } from '@/composables/useCatalogDetailNavigation';
import { useDirectorySort } from '@/composables/useDirectorySort';
import { useFailedDraftRegeneration } from '@/composables/useFailedDraftRegeneration';
import { runContentGenerationFlow } from '@/composables/runContentGenerationFlow';
import { runSingleGeneration } from '@/composables/runSingleGeneration';
import { useSingleGenerationTaskSession } from '@/composables/useSingleGenerationTaskSession';
import { getRegisteredPhoneGenerationAdapter } from '@/core/appRegistry';
import { parseDiaryGeneratedResult } from '@/core/diaryGeneration';
import { buildGenerationPreview, captureGenerationPrompt, generateContent } from '@/core/generationService';
import {
  createManualBatchTask,
  getManualBatchPreviews,
  resumeGenerationTask,
  runManualBatchTask,
  saveManualBatchPreviews,
  updateManualBatchPreviews,
  type ManualBatchPreviewEdit,
  type ManualBatchTaskConfig,
} from '@/core/manualBatchRunner';
import { getCurrentChatScopeKey } from '@/store/chatScoped';
import { useDiaryStore } from '@/store/diary';
import { useGenerationAliasesStore } from '@/store/generationAliases';
import { formatDiaryDisplayTitle } from '@/util/referenceTitleBadges';
import { useGenerationTaskStore } from '@/store/generationTasks';
import { usePhoneStore } from '@/store/phone';
import { usePluginPresetStore } from '@/store/pluginPresets';
import { usePromptStore } from '@/store/prompts';
import { useSettingsStore } from '@/store/settings';
import { canOpenBaguScan } from '@/util/baguScanGate';
import { replaceGenerationAliases, resolveGenerationIdentityAliases } from '@/util/generationAliases';
import { formatGenerationReferences, type GenerationReferenceItem } from '@/util/references';
import { resolveGenerationReplayReferences, restoreGenerationReplayDraft } from '@/util/generationReplay';
import { completeFailedDraftReparse, readFailedDraftTarget } from '@/util/failedDraftReparse';
import { completePreviewSave } from '@/util/previewSave';
import { usePreviewDraftPersistence } from '@/util/previewDrafts';
import { useInvalidRouteFallback } from '@/util/routeFallback';
import { getChatMessagesSafe } from '@/util/runtime';
import { useDetailScroll } from '@/util/detailScroll';
import { getSourceLastFloor } from '@/util/sourceFloor';
import { updateGenerationRecordReasoning } from '@/util/generationReasoning';
import {
  applyTextProviderSelection,
  getCurrentTextProviderSelection,
  type TextProviderSelection,
} from '@/util/textProvider';
import type { FailedGenerationDraft, HiddenGenerationRecord } from '@/type/generation';
import type { GenerationTask } from '@/type/generationTask';
import type { CharacterRef, DiaryEntryVersion } from '@/type/diary';
import { resolveContentVersion } from '@/util/contentVersions';
import { isContentVersionFavorited } from '@/util/contentVersionFavorites';
import { deleteContentVersionWithConfirmation } from '@/util/deleteContentVersion';
import { appendReferenceDeletionWarning } from '@/util/referenceUsageCheck';
import { reportFailure } from '@/util/feedback';
import { storeToRefs } from 'pinia';
import { applyBaguWriteback } from '@/util/baguWriteback';

const diary = useDiaryStore();
const diaryGenerationAdapter = getRegisteredPhoneGenerationAdapter('diary', 'generate');
const diaryReadReactionAdapter = getRegisteredPhoneGenerationAdapter('diary', 'read-reaction');
const generationAliases = useGenerationAliasesStore();
const generationTasks = useGenerationTaskStore();
const phone = usePhoneStore();
const pluginPresets = usePluginPresetStore();
const creationModeOpen = ref(false);
const diaryCreationOptions: CreationModeOption[] = [
  { description: '生成一篇日记', icon: 'fa-solid fa-wand-magic-sparkles', id: 'single', label: '单篇生成' },
  { description: '按多个楼层范围依次生成', icon: 'fa-solid fa-layer-group', id: 'batch', label: '批量生成' },
];
const prompts = usePromptStore();
const settingsStore = useSettingsStore();
const { books, failedDrafts } = storeToRefs(diary);
const { currentRoute: route } = storeToRefs(phone);
const { specialPrompts } = storeToRefs(prompts);
const { settings } = storeToRefs(settingsStore);

const query = ref('');
const sortDesc = useDirectorySort('diaryDesc');
const bookTitle = ref('');
const entryContentEl = ref<HTMLElement | null>(null);
const { scrollToBottom, scrollToTop } = useDetailScroll(entryContentEl, '.pc-diary-detail-page .pc-detail-content');
const showCatalogModal = ref(false);
const draft = reactive({
  perspectiveName: '',
  bookTitle: '',
  title: '',
  occurredAt: '',
  kind: 'normal' as 'normal' | 'read-reaction',
  readers: '',
  content: '',
  directoryOrder: 0,
});
const generationDraft = reactive({
  bookTitle: '',
  fromStartEnd: 20,
  occurredAt: '',
  perspectiveName: '',
  rangeText: '',
  recentCount: 20,
  singleMessageId: 0,
  userRequirement: '',
});
const reactionDraft = reactive({
  fromStartEnd: 20,
  occurredAt: '',
  rangeText: '',
  recentCount: 20,
  readerName: '',
  singleMessageId: 0,
  sourceBookId: '',
  sourceContent: '',
  sourceEntryId: '',
  sourceTitle: '',
  userRequirement: '',
});
const generationState = reactive({
  preview: null as null | {
    action: 'generate' | 'read-reaction' | 'rewrite';
    bookId: string;
    bookTitle: string;
    content: string;
    draftId: string | null;
    generationRecord?: HiddenGenerationRecord;
    occurredAt: string;
    perspective: CharacterRef;
    raw: string;
    rewriteKind?: 'normal' | 'read-reaction';
    sourceBookId: string;
    sourceEntryId: string;
    sourceFloorEnd?: number;
    targetEntryId: string;
    targetVersionId: string;
    title: string;
    warnings: string[];
  },
});
const diaryGenerationSession = useSingleGenerationTaskSession({
  actionId: 'generate',
  appId: 'diary',
  sourcePage: 'generate',
  title: '生成日记 · 单次生成',
});
const reactionGenerationSession = useSingleGenerationTaskSession({
  actionId: 'read-reaction',
  appId: 'diary',
  sourcePage: 'reaction-generate',
  title: '生成阅读反应 · 单次生成',
});
const {
  error: diaryGenerationError,
  rawOutput: diaryGenerationRawOutput,
  running: diaryGenerationRunning,
} = diaryGenerationSession;
const {
  error: reactionGenerationError,
  rawOutput: reactionGenerationRawOutput,
  running: reactionGenerationRunning,
} = reactionGenerationSession;

type DiaryPreview = NonNullable<typeof generationState.preview>;

const {
  beginPreviewDraft: beginDiaryPreviewDraft,
  clearPreviewDraft: clearDiaryPreviewDraft,
  discardPreviewDraft: discardDiaryPreviewDraft,
  draft: diaryPreviewDraft,
  openPreviewDraft: openDiaryPreviewDraft,
  persistPreviewDraft: persistDiaryPreviewDraft,
} = usePreviewDraftPersistence<DiaryPreview>({
  appId: 'diary',
  consumeFailedDraft: draftId => diary.deleteFailedDraft(draftId),
  getPreview: () => generationState.preview,
  getRouteParams: (): Record<string, string> => {
    const preview = generationState.preview;
    if (preview?.action === 'read-reaction' && preview.sourceBookId && preview.sourceEntryId) {
      return { bookId: preview.sourceBookId, entryId: preview.sourceEntryId };
    }
    if (preview?.action === 'rewrite') {
      return {
        ...(preview.bookId ? { bookId: preview.bookId } : {}),
        ...(preview.targetEntryId ? { entryId: preview.targetEntryId } : {}),
        ...(preview.rewriteKind === 'read-reaction' ? { mode: 'rewrite' } : {}),
        ...(preview.targetVersionId ? { versionId: preview.targetVersionId } : {}),
      };
    }
    const bookId = preview?.bookId || route.value.params?.bookId || '';
    return bookId ? { bookId } : {};
  },
  normalizePreview: (preview, routeParams) => normalizeDiaryPreview(preview, routeParams),
  page: 'preview',
  route,
  setPreview: preview => {
    generationState.preview = preview
      ? {
          ...preview,
          bookTitle: resolveDiaryIdentityName(preview.bookTitle),
          perspective: resolveDiaryPerspective(preview.perspective),
        }
      : null;
  },
  title: () =>
    generationState.preview?.action === 'read-reaction' || generationState.preview?.rewriteKind === 'read-reaction'
      ? '阅读反应预览'
      : '日记预览',
});

const batchDraft = reactive({
  bookTitle: '',
  connectionSelection: 'tavern' as TextProviderSelection,
  floorMode: 'custom' as 'all' | 'custom',
  floorText: '',
  groupMode: false,
  groupSize: 5,
  includeAi: true,
  includeUser: true,
  perspectiveName: '',
  rpmLimit: 10,
  tavernPresetName: BUILTIN_DIARY_PRESET_SELECTION,
  userRequirement: '',
});
const batchFormError = ref('');
const failedDraftRawOutput = ref('');
const selectedReferences = ref<GenerationReferenceItem[]>([]);

const activeBook = computed(() => {
  const bookId = route.value.params?.bookId;
  return bookId ? diary.getBook(bookId) : null;
});

const activeBookFailedDrafts = computed(() => {
  const bookId = activeBook.value?.id;
  return bookId ? failedDrafts.value.filter(draft => draft.context.bookId === bookId) : [];
});

const activeEntry = computed(() => {
  const bookId = route.value.params?.bookId;
  const entryId = route.value.params?.entryId;
  return bookId && entryId ? diary.getEntry(bookId, entryId) : null;
});

const editingEntry = computed(() => (route.value.params?.entryId && activeEntry.value ? activeEntry.value : null));
const viewedEntryVersion = computed<DiaryEntryVersion | null>(() => {
  const entry = activeEntry.value;
  return entry ? resolveContentVersion(entry.versions, entry.activeVersionId, route.value.params?.versionId) : null;
});
const viewedEntryVersionId = computed(
  () => viewedEntryVersion.value?.id || activeEntry.value?.activeVersionId || '',
);
const viewedEntry = computed(() => {
  const entry = activeEntry.value;
  const version = viewedEntryVersion.value;
  return entry && version
    ? {
        ...entry,
        content: version.content,
        favorite: isContentVersionFavorited(entry, version.id),
        generationRecord: version.generationRecord ?? entry.generationRecord,
        title: version.title,
      }
    : entry;
});
const isRewriteEntry = computed(
  () => route.value.page === 'generate' && Boolean(route.value.params?.bookId && route.value.params?.entryId),
);
const isRewriteReaction = computed(
  () =>
    route.value.page === 'reaction-generate' &&
    route.value.params?.mode === 'rewrite' &&
    Boolean(route.value.params?.bookId && route.value.params?.entryId),
);
const rewriteDiaryReplaySource = computed(() => {
  if (!isRewriteEntry.value) return null;
  const bookId = route.value.params?.bookId || '';
  const entryId = route.value.params?.entryId || '';
  const entry = bookId && entryId ? diary.getEntry(bookId, entryId) : null;
  if (!entry) return null;
  const version = resolveContentVersion(entry.versions, entry.activeVersionId, route.value.params?.versionId);
  return (version?.generationRecord ?? entry.generationRecord)?.replay?.source ?? null;
});
const rewriteReactionReplaySource = computed(() => {
  if (!isRewriteReaction.value) return null;
  const bookId = route.value.params?.bookId || '';
  const entryId = route.value.params?.entryId || '';
  const entry = bookId && entryId ? diary.getEntry(bookId, entryId) : null;
  if (!entry) return null;
  const version = resolveContentVersion(entry.versions, entry.activeVersionId, route.value.params?.versionId);
  return (version?.generationRecord ?? entry.generationRecord)?.replay?.source ?? null;
});
const activeFailedDraft = computed(() => {
  const draftId = route.value.params?.draftId;
  return draftId ? diary.getFailedDraft(draftId) : null;
});

function resolveDiaryIdentityName(name: string) {
  const aliases = resolveGenerationIdentityAliases(generationAliases);
  return (replaceGenerationAliases(name, aliases) || name).trim();
}

function resolveDiaryPerspective(perspective: CharacterRef): CharacterRef {
  return { ...perspective, name: resolveDiaryIdentityName(perspective.name) };
}

const generationPerspective = computed(() => {
  const fromBook = activeBook.value?.perspective;
  if (fromBook?.name) return resolveDiaryPerspective(fromBook);
  const name = generationDraft.perspectiveName.trim();
  return name ? { name: resolveDiaryIdentityName(name) } : null;
});
const generationTargetBookTitle = computed(() =>
  resolveDiaryIdentityName(activeBook.value?.title || generationDraft.bookTitle.trim()),
);
const batchPerspective = computed(() => {
  const fromBook = activeBook.value?.perspective;
  if (fromBook?.name) return resolveDiaryPerspective(fromBook);
  const name = batchDraft.perspectiveName.trim();
  return name ? { name: resolveDiaryIdentityName(name) } : null;
});
const batchTargetBookTitle = computed(() =>
  resolveDiaryIdentityName(activeBook.value?.title || batchDraft.bookTitle.trim()),
);
const reactionPerspective = computed(() => {
  const name = reactionDraft.readerName.trim();
  return name ? ({ name: resolveDiaryIdentityName(name) } satisfies CharacterRef) : null;
});
const batchTask = computed(
  () =>
    generationTasks.tasks.find(
      task =>
        task.kind === 'diary-batch' &&
        task.scopeKey === getCurrentChatScopeKey() &&
        (!route.value.params?.bookId || task.routeParams.bookId === route.value.params.bookId),
    ) ?? null,
);
const batchState = computed(() => {
  const task = batchTask.value;
  const running = task?.status === 'running' || task?.status === 'pause-requested';
  const resumeAvailable = Boolean(task && ['paused', 'interrupted'].includes(task.status));
  return {
    currentLabel: task?.currentLabel || '',
    done: (task?.savedCount || 0) + (task?.previewCount || 0),
    error: task?.error || batchFormError.value,
    failed: task?.draftCount || 0,
    previewCount: task?.previewCount || 0,
    generationId: task?.activeGenerationId || '',
    nextJobIndex: task?.currentJobIndex || 0,
    rawOutput: task?.rawOutput || '',
    resumeAvailable,
    running,
    stopRequested: task?.status === 'paused',
    total: task?.total || 0,
  };
});
const batchPreviewTask = computed(() => {
  const taskId = route.value.params?.taskId;
  return taskId ? generationTasks.getTask(taskId) : batchTask.value;
});
const batchPreviewItems = computed(() =>
  batchPreviewTask.value ? getManualBatchPreviews(batchPreviewTask.value.id) : [],
);
const batchInputsLocked = computed(() => batchState.value.running || batchState.value.resumeAvailable);
const formattedReferences = computed(() => formatGenerationReferences(selectedReferences.value));
const generationPromptPreview = computed(() => {
  if (!generationPerspective.value) return '请先填写视角角色名';
  try {
    return buildGenerationPreview(
      diaryGenerationAdapter,
      {
        appPrompt: prompts.appPrompts.diary,
        bookId: activeBook.value?.id || '',
        bookTitle: generationTargetBookTitle.value,
        occurredAt: '',
        outputFormat: buildDiaryOutputFormat(),
        perspective: generationPerspective.value,
        userRequirement: generationDraft.userRequirement,
      },
      {
        generationDefaults: {
          resultMode: settings.value.generation.resultMode,
          stream: settings.value.generation.stream,
          tavernPresetName: resolveDiaryPresetSelection(settings.value.generation.tavernPresetName),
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
function buildReactionRequestConfig(readerName: string) {
  const isRewrite = isRewriteReaction.value;
  const targetPerspective: CharacterRef = { name: readerName };
  const targetBook = isRewrite ? activeBook.value : diary.findBookByPerspective(targetPerspective);
  return {
    appPrompt: prompts.appPrompts.diary,
    bookId: isRewrite ? activeBook.value?.id || '' : targetBook?.id || '',
    bookTitle: targetBook?.title || `${readerName}的日记`,
    entryId: isRewrite ? activeEntry.value?.id || '' : '',
    occurredAt: reactionDraft.occurredAt,
    outputFormat: buildDiaryOutputFormat('diary.reaction'),
    perspective: targetPerspective,
    sourceBookId: isRewrite ? reactionDraft.sourceBookId : activeBook.value?.id || '',
    sourceContent: isRewrite
      ? reactionDraft.sourceContent
      : reactionDraft.sourceContent || viewedEntry.value?.content || activeEntry.value?.content || '',
    sourceEntryId: isRewrite ? reactionDraft.sourceEntryId : activeEntry.value?.id || '',
    sourceTitle: isRewrite ? reactionDraft.sourceTitle : activeEntry.value?.title || '',
    specialPrompt: specialPrompts.value.diaryReaction,
    userRequirement: reactionDraft.userRequirement,
    versionId: isRewrite ? route.value.params?.versionId || '' : '',
  };
}
const reactionPromptPreview = computed(() => {
  if (!activeEntry.value) return '未选择日记';
  const readerName = reactionPerspective.value?.name || '阅读者';
  try {
    return buildGenerationPreview(diaryReadReactionAdapter, buildReactionRequestConfig(readerName), {
      generationDefaults: {
        resultMode: settings.value.generation.resultMode,
        stream: settings.value.generation.stream,
        tavernPresetName: settings.value.generation.tavernPresetName,
      },
      references: formattedReferences.value,
      source: {
        fromStartEnd: reactionDraft.fromStartEnd,
        mode: settings.value.generation.sourceMode,
        rangeText: reactionDraft.rangeText,
        recentCount: reactionDraft.recentCount,
        singleMessageId: reactionDraft.singleMessageId,
      },
      textProvider: settings.value.textProvider,
    }).text;
  } catch (error) {
    return error instanceof Error ? error.message : '无法生成提示词预览';
  }
});

function captureDiaryPrompt() {
  if (!generationPerspective.value) return Promise.reject(new Error('请先填写视角角色名'));
  return captureGenerationPrompt(
    diaryGenerationAdapter,
    {
      appPrompt: prompts.appPrompts.diary,
      bookId: activeBook.value?.id || '',
      bookTitle: generationTargetBookTitle.value,
      occurredAt: '',
      outputFormat: buildDiaryOutputFormat(),
      perspective: generationPerspective.value,
      userRequirement: generationDraft.userRequirement,
    },
    {
      generationDefaults: {
        resultMode: settings.value.generation.resultMode,
        stream: settings.value.generation.stream,
        tavernPresetName: resolveDiaryPresetSelection(settings.value.generation.tavernPresetName),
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

function captureReactionPrompt() {
  if (!activeEntry.value) return Promise.reject(new Error('未选择日记'));
  const readerName = reactionPerspective.value?.name || '阅读者';
  return captureGenerationPrompt(diaryReadReactionAdapter, buildReactionRequestConfig(readerName), {
    generationDefaults: {
      resultMode: settings.value.generation.resultMode,
      stream: settings.value.generation.stream,
      tavernPresetName: settings.value.generation.tavernPresetName,
    },
    references: formattedReferences.value,
    source: {
      fromStartEnd: reactionDraft.fromStartEnd,
      mode: settings.value.generation.sourceMode,
      rangeText: reactionDraft.rangeText,
      recentCount: reactionDraft.recentCount,
      singleMessageId: reactionDraft.singleMessageId,
    },
    textProvider: settings.value.textProvider,
  });
}
const filteredEntries = computed(() => {
  const entries = [...(activeBook.value?.entries || [])];
  const normalized = query.value.trim().toLowerCase();
  const result = normalized ? entries.filter(entry => entry.title.toLowerCase().includes(normalized)) : entries;
  result.sort((left, right) => {
    const compare =
      (left.directoryOrder ?? 0) - (right.directoryOrder ?? 0) || left.createdAt.localeCompare(right.createdAt);
    return sortDesc.value ? -compare : compare;
  });
  return result;
});
const {
  catalogItems: entryCatalogItems,
  nextId: nextEntryId,
  previousId: previousEntryId,
} = useCatalogDetailNavigation(filteredEntries, activeEntry, entry =>
  formatDiaryDisplayTitle(entry),
);
const shelfBooks = computed(() =>
  books.value.map(book => ({
    count: book.entries.length,
    icon: 'fa-solid fa-book-open',
    id: book.id,
    subtitle: `${book.entries.length} 篇`,
    title: book.title,
  })),
);

watch(
  () => [route.value.appId, diary.scopeKey, generationAliases.charReplacement, generationAliases.userReplacement],
  ([appId]) => {
    if (appId === 'diary') diary.resolvePerspectiveAliases(resolveDiaryIdentityName);
  },
  { immediate: true },
);

watch(
  () => route.value,
  (current, previous) => {
    if (current.appId !== 'diary') return;
    if (current.page === 'rename-book') {
      bookTitle.value = activeBook.value?.title || '';
    }

    if (current.page === 'editor') {
      draft.perspectiveName = activeBook.value?.perspective.name || editingEntry.value?.perspective.name || '';
      draft.bookTitle = activeBook.value?.title || '';
      draft.title = editingEntry.value?.title || '';
      draft.occurredAt = editingEntry.value?.occurredAt || '';
      draft.kind = editingEntry.value?.kind || 'normal';
      draft.readers = editingEntry.value?.readers?.map(reader => reader.name).join(', ') || '';
      draft.content = editingEntry.value?.content || '';
      draft.directoryOrder = editingEntry.value?.directoryOrder ?? 0;
    }

    if (current.page === 'generate' && previous?.page !== 'preview') {
      const rewriteEntry = current.params?.entryId ? activeEntry.value : null;
      const rewriteVersion = rewriteEntry
        ? resolveContentVersion(
            rewriteEntry.versions,
            rewriteEntry.activeVersionId,
            current.params?.versionId,
          )
        : null;
      const rewriteRecord = rewriteVersion?.generationRecord ?? rewriteEntry?.generationRecord;
      selectedReferences.value = [];
      generationDraft.bookTitle = activeBook.value?.title || '';
      generationDraft.occurredAt = '';
      generationDraft.perspectiveName = activeBook.value?.perspective.name || '';
      generationDraft.rangeText = '';
      generationDraft.singleMessageId = 0;
      generationDraft.userRequirement = '';
      generationState.preview = null;
      if (rewriteEntry && rewriteRecord?.replay) {
        // 重写时要沿用上次生成的条件：追加要求、楼层范围、引用，和番外/小剧场保持一致。
        const replay = rewriteRecord.replay;
        settings.value.generation.sourceMode = restoreGenerationReplayDraft(replay, generationDraft);
        selectedReferences.value = resolveGenerationReplayReferences(replay);
        generationDraft.occurredAt = rewriteEntry.occurredAt || '';
        generationDraft.perspectiveName = activeBook.value?.perspective.name || rewriteEntry.perspective.name;
      }
    }

    if (current.page === 'batch-generate') {
      const existingTask = batchTask.value;
      if (existingTask && !['completed', 'cancelled'].includes(existingTask.status)) {
        hydrateBatchDraft(existingTask.config as ManualBatchTaskConfig);
        return;
      }
      selectedReferences.value = [];
      batchDraft.bookTitle = activeBook.value?.title || '';
      batchDraft.connectionSelection = getCurrentTextProviderSelection(settings.value.textProvider);
      batchDraft.floorMode = 'custom';
      batchDraft.floorText = '';
      batchDraft.groupMode = false;
      batchDraft.groupSize = 5;
      batchDraft.includeAi = true;
      batchDraft.includeUser = true;
      batchDraft.perspectiveName = activeBook.value?.perspective.name || '';
      batchDraft.rpmLimit = settings.value.generation.rpmLimit;
      batchDraft.tavernPresetName =
        pluginPresets.getDefaultSelectionForApp('diary') ||
        resolveDiaryPresetSelection(settings.value.generation.tavernPresetName);
      batchDraft.userRequirement = '';
      batchFormError.value = '';
    }

    if (current.page === 'reaction-generate' && previous?.page !== 'preview') {
      const isRewrite = current.params?.mode === 'rewrite';
      const entry = activeEntry.value;
      selectedReferences.value = [];
      reactionDraft.occurredAt = entry?.occurredAt || '';
      reactionDraft.rangeText = '';
      reactionDraft.readerName = '';
      reactionDraft.singleMessageId = 0;
      reactionDraft.sourceBookId = '';
      reactionDraft.sourceContent = '';
      reactionDraft.sourceEntryId = '';
      reactionDraft.sourceTitle = '';
      reactionDraft.userRequirement = '';
      generationState.preview = null;

      if (isRewrite && entry) {
        const rewriteVersion = resolveContentVersion(entry.versions, entry.activeVersionId, current.params?.versionId);
        const rewriteRecord = rewriteVersion?.generationRecord ?? entry.generationRecord;
        reactionDraft.readerName =
          entry.readers?.[0]?.name || activeBook.value?.perspective.name || entry.perspective.name || '';
        if (rewriteRecord?.replay) {
          const replay = rewriteRecord.replay;
          settings.value.generation.sourceMode = restoreGenerationReplayDraft(replay, reactionDraft);
          selectedReferences.value = resolveGenerationReplayReferences(replay);
          const replayConfig = replay.config;
          const savedSourceBookId = typeof replayConfig.sourceBookId === 'string' ? replayConfig.sourceBookId : '';
          const savedSourceEntryId = typeof replayConfig.sourceEntryId === 'string' ? replayConfig.sourceEntryId : '';
          const linkedSourceEntry =
            savedSourceBookId && savedSourceEntryId ? diary.getEntry(savedSourceBookId, savedSourceEntryId) : null;
          const savedSourceContent = typeof replayConfig.sourceContent === 'string' ? replayConfig.sourceContent : '';
          const savedSourceTitle = typeof replayConfig.sourceTitle === 'string' ? replayConfig.sourceTitle : '';
          reactionDraft.sourceBookId = savedSourceBookId;
          reactionDraft.sourceEntryId = savedSourceEntryId;
          reactionDraft.sourceContent = savedSourceContent || linkedSourceEntry?.content || '';
          reactionDraft.sourceTitle = savedSourceTitle || linkedSourceEntry?.title || '';
          if (
            !reactionDraft.readerName &&
            replayConfig.perspective &&
            typeof replayConfig.perspective === 'object' &&
            typeof (replayConfig.perspective as CharacterRef).name === 'string'
          ) {
            reactionDraft.readerName = resolveDiaryIdentityName((replayConfig.perspective as CharacterRef).name);
          }
        }
      } else if (entry) {
        reactionDraft.sourceBookId = activeBook.value?.id || '';
        reactionDraft.sourceEntryId = entry.id;
        reactionDraft.sourceTitle = entry.title;
        reactionDraft.sourceContent = viewedEntry.value?.content || entry.content;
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
    entryId: route.value.params?.entryId,
    hasBook: Boolean(activeBook.value),
    hasEntry: Boolean(activeEntry.value),
    hasFailedDraft: Boolean(activeFailedDraft.value),
    hasPreview: Boolean(generationState.preview),
    page: route.value.page,
  }),
  isInvalid: current =>
    current.appId === 'diary' &&
    ((['book', 'rename-book'].includes(current.page) && !current.hasBook) ||
      (['entry', 'bagu-scan', 'reaction-generate'].includes(current.page) && (!current.hasBook || !current.hasEntry)) ||
      (current.page === 'editor' && Boolean(current.entryId) && !current.hasEntry) ||
      (current.page === 'preview' && !current.hasPreview) ||
      (current.page === 'failed-draft' && !current.hasFailedDraft)),
  fallback: () => {
    if (route.value.appId !== 'diary') return;
    if (activeBook.value) {
      phone.replacePage('book', activeBook.value.title, { bookId: activeBook.value.id });
      return;
    }
    phone.replacePage('root', '角色书架');
  },
});

function openGenerate(bookId?: string) {
  phone.pushPage('generate', '生成日记', bookId ? { bookId } : undefined);
}

function openCreationMode() {
  creationModeOpen.value = true;
}

function selectDiaryCreationMode(mode: string) {
  if (mode === 'batch') openBatchGenerate();
  else openGenerate();
}

function openBatchGenerate(bookId?: string) {
  phone.pushPage('batch-generate', '批量生成日记', bookId ? { bookId } : undefined);
}

function openBook(bookId: string) {
  const book = diary.getBook(bookId);
  if (!book) return;
  query.value = '';
  phone.pushPage('book', book.title, { bookId });
}

function openRenameBook(bookId: string) {
  const book = diary.getBook(bookId);
  if (!book) return;
  phone.pushPage('rename-book', '重命名书架', { bookId });
}

function submitRenameBook() {
  const bookId = route.value.params?.bookId;
  if (!bookId) return;
  const book = diary.renameBook(bookId, bookTitle.value);
  if (!book) return;
  phone.replacePage('book', book.title, { bookId: book.id });
}

function openEntry(bookId: string, entryId: string, replaceCurrent = false) {
  const entry = diary.getEntry(bookId, entryId);
  if (!entry) return;
  if (replaceCurrent) phone.replacePage('entry', entry.title, { bookId, entryId });
  else phone.pushPage('entry', entry.title, { bookId, entryId });
  void nextTick(() => scrollToTop('auto'));
}

function openDiaryBaguScan() {
  if (!activeBook.value || !activeEntry.value) return;
  if (!canOpenBaguScan(activeEntry.value.content)) return;
  phone.pushPage('bagu-scan', '八股检测', {
    bookId: activeBook.value.id,
    entryId: activeEntry.value.id,
  });
}

function selectCatalogEntry(entryId: string) {
  if (!activeBook.value) return;
  showCatalogModal.value = false;
  openEntry(activeBook.value.id, entryId, true);
}

function failedDraftBookTitle(draft: FailedGenerationDraft) {
  const bookId = typeof draft.context.bookId === 'string' ? draft.context.bookId : '';
  return diary.getBook(bookId)?.title || '未知书架';
}

function openEditEntry(bookId: string, entryId: string) {
  phone.pushPage('editor', '编辑日记', { bookId, entryId });
}

function openReadReaction(bookId: string, entryId: string) {
  phone.pushPage('reaction-generate', '生成阅读反应', { bookId, entryId });
}

function openFailedDraft(draftId: string) {
  const draft = diary.getFailedDraft(draftId);
  if (!draft) return;
  phone.pushPage('failed-draft', '解析失败草稿', { draftId });
}

async function removeBook(bookId: string) {
  const book = diary.getBook(bookId);
  const shouldDelete = await phone.confirmNotice(
    appendReferenceDeletionWarning(
      `要删除日记书架“${book?.title || '未命名书架'}”吗？里面的日记也会一起删除。`,
      (book?.entries ?? []).map(item => `diary:${bookId}:entry:${item.id}`),
    ),
    {
      confirmLabel: '删除',
      kind: 'warning',
    },
  );
  if (!shouldDelete) return;
  diary.deleteBook(bookId);
  phone.replacePage('root', '角色书架');
  toastr.success('已删除日记书架');
}

function parseReaders(raw: string): CharacterRef[] | undefined {
  const items = raw
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
    .map(name => ({ name: resolveDiaryIdentityName(name) }));
  return items.length ? items : undefined;
}

function buildDiaryOutputFormat(outputId = 'diary.generate') {
  return prompts.resolveOutputFormat(outputId);
}

function getBatchVisibleFloors() {
  return selectDiaryBatchFloors(getChatMessagesSafe('0-{{lastMessageId}}', { hide_state: 'unhidden' }), batchDraft);
}

function buildBatchJobs() {
  return buildDiaryBatchJobs(getBatchVisibleFloors(), batchDraft.groupMode, batchDraft.groupSize);
}

function normalizeDiaryPreview(preview: DiaryPreview, routeParams: Record<string, string>): DiaryPreview {
  if (preview.action === 'read-reaction') return preview;
  const targetEntryId = preview.targetEntryId || routeParams.entryId || '';
  return {
    ...preview,
    action: targetEntryId ? 'rewrite' : 'generate',
    bookId: preview.bookId || routeParams.bookId || '',
    targetEntryId,
    targetVersionId: preview.targetVersionId || routeParams.versionId || '',
  };
}

function openRewriteEntry() {
  if (!activeBook.value || !activeEntry.value) return;
  const book = activeBook.value;
  const entry = activeEntry.value;
  const version = viewedEntryVersion.value;
  if (entry.kind === 'read-reaction') {
    phone.pushPage('reaction-generate', '重写阅读反应', {
      bookId: book.id,
      entryId: entry.id,
      mode: 'rewrite',
      ...(version ? { versionId: version.id } : {}),
    });
    return;
  }
  // 生成页的空白重置在路由 watch 里；这里只负责带上目标，重写条件由 watch 从上次生成记录回填。
  phone.pushPage('generate', '重新生成日记', {
    bookId: book.id,
    entryId: entry.id,
    ...(version ? { versionId: version.id } : {}),
  });
}

function selectEntryVersion(versionId: string) {
  if (!activeBook.value || !activeEntry.value) return;
  const entry = diary.activateEntryVersion(activeBook.value.id, activeEntry.value.id, versionId);
  if (!entry) return;
  phone.replacePage('entry', entry.title, {
    bookId: activeBook.value.id,
    entryId: entry.id,
    versionId: entry.activeVersionId,
  });
}

function returnToGenerate() {
  if (generationState.preview?.draftId) {
    phone.replacePage('failed-draft', '解析失败草稿', { draftId: generationState.preview.draftId });
    return;
  }
  const preview = generationState.preview;
  if (preview?.action === 'read-reaction') {
    phone.replacePage('reaction-generate', '生成阅读反应', {
      bookId: preview.sourceBookId,
      entryId: preview.sourceEntryId,
    });
    return;
  }
  if (preview?.action === 'rewrite' && preview.targetEntryId) {
    if (preview.rewriteKind === 'read-reaction') {
      phone.replacePage('reaction-generate', '重写阅读反应', {
        bookId: preview.bookId,
        entryId: preview.targetEntryId,
        mode: 'rewrite',
        ...(preview.targetVersionId ? { versionId: preview.targetVersionId } : {}),
      });
      return;
    }
    phone.replacePage('generate', '重新生成日记', {
      bookId: preview.bookId,
      entryId: preview.targetEntryId,
      ...(preview.targetVersionId ? { versionId: preview.targetVersionId } : {}),
    });
    return;
  }
  const bookId = preview?.bookId || route.value.params?.bookId;
  phone.replacePage('generate', '生成日记', bookId ? { bookId } : undefined);
}

async function runGeneration() {
  await runContentGenerationFlow({
    appId: 'diary',
    captureTarget: () => {
      // 生成可能持续很久；开始后用户可能后退或回主页，route 参数会被清空。
      // 重写目标必须在等待前固定下来，否则保存时会退化成新建条目。
      beginDiaryPreviewDraft();
      generationState.preview = null;
      return {
        bookId: activeBook.value?.id || '',
        bookTitle: generationTargetBookTitle.value,
        entryId: route.value.params?.entryId || '',
        occurredAt: generationDraft.occurredAt,
        perspective: generationPerspective.value,
        userRequirement: generationDraft.userRequirement,
        versionId: route.value.params?.versionId || '',
      };
    },
    run: target =>
      runSingleGeneration({
        adapter: diaryGenerationAdapter,
        createFailedDraft: input => diary.createFailedDraft(input),
        createOverrides: {
          sourceParams: target.bookId ? { bookId: target.bookId } : {},
          title: '生成日记 · 单次生成',
        },
        failureLabel: '建立日记生成任务',
        payload: () => ({
          appPrompt: prompts.appPrompts.diary,
          bookId: target.bookId,
          bookTitle: target.bookTitle,
          entryId: target.entryId,
          occurredAt: target.occurredAt,
          outputFormat: buildDiaryOutputFormat(),
          perspective: target.perspective!,
          userRequirement: target.userRequirement,
          versionId: target.versionId,
        }),
        session: diaryGenerationSession,
        settings: {
          generationDefaults: {
            resultMode: settings.value.generation.resultMode,
            stream: settings.value.generation.stream,
            tavernPresetName: resolveDiaryPresetSelection(settings.value.generation.tavernPresetName),
          },
          references: formattedReferences.value,
          referenceItems: selectedReferences.value.map(reference => ({
            ...reference,
            sourcePath: [...reference.sourcePath],
          })),
          source: {
            fromStartEnd: generationDraft.fromStartEnd,
            mode: settings.value.generation.sourceMode,
            rangeText: generationDraft.rangeText,
            recentCount: generationDraft.recentCount,
            singleMessageId: generationDraft.singleMessageId,
          },
          textProvider: settings.value.textProvider,
        },
        validate: () => (target.perspective ? null : '请先填写视角角色名'),
      }),
    session: diaryGenerationSession,
    setRawOutput: rawOutput => {
      failedDraftRawOutput.value = rawOutput;
    },
    onSaved: ({ result, task }) => {
      const entryParams = {
        bookId: result.saved.bookId,
        entryId: result.saved.entry.id,
        ...(result.saved.versionId ? { versionId: result.saved.versionId } : {}),
      };
      diaryGenerationSession.complete(task.id, {
        currentLabel: `已保存日记：${result.saved.entry.title}`,
        resultPage: 'entry',
        resultParams: entryParams,
        resultState: 'saved',
        resultTitle: result.saved.entry.title,
      });
      toastr.success(result.saved.versionId ? '已重写并保存日记' : '已生成并保存日记');
      void phone.presentGeneratedPage('diary', 'entry', result.saved.entry.title, entryParams);
    },
    planPreview: ({ result, target }) => {
      const previewParams: Record<string, string> = target.bookId ? { bookId: target.bookId } : {};
      if (target.entryId) {
        previewParams.entryId = target.entryId;
        if (target.versionId) previewParams.versionId = target.versionId;
      }
      return {
        completeLabel: target.entryId ? '日记已重写，等待确认' : '日记已生成，等待确认',
        params: previewParams,
        presentParams: target.bookId ? { bookId: target.bookId } : undefined,
        preview: {
          action: target.entryId ? ('rewrite' as const) : ('generate' as const),
          bookId: target.bookId,
          bookTitle: target.bookTitle || `${target.perspective!.name}的日记`,
          content: result.data.content,
          draftId: null,
          generationRecord: result.generationRecord,
          occurredAt: result.data.occurredAt || target.occurredAt,
          perspective: target.perspective!,
          raw: result.rawOutput,
          sourceBookId: target.bookId,
          sourceEntryId: '',
          sourceFloorEnd: getSourceLastFloor(result.source),
          targetEntryId: target.entryId,
          targetVersionId: target.versionId,
          title: result.data.title,
          warnings: result.warnings,
        },
        resultTitle: '日记预览',
      };
    },
    applyPreview: preview => {
      generationState.preview = preview;
    },
    persistDraft: params => persistDiaryPreviewDraft(params),
    present: { page: 'preview', title: '日记预览' },
  });
}
async function runBatchGeneration() {
  const existingTask = batchTask.value;
  if (existingTask) resolveBatchTaskIdentity(existingTask);
  if (existingTask && ['paused', 'interrupted'].includes(existingTask.status)) {
    await resumeGenerationTask(existingTask.id);
    return;
  }
  if (existingTask && ['running', 'pause-requested'].includes(existingTask.status)) return;

  const perspective = batchPerspective.value;
  if (!perspective) {
    batchFormError.value = '请先填写视角角色名';
    return;
  }

  let jobs: ReturnType<typeof buildBatchJobs>;
  try {
    jobs = buildBatchJobs();
  } catch (error) {
    batchFormError.value = error instanceof Error ? error.message : '无法解析批量楼层';
    return;
  }

  batchFormError.value = '';
  const task = createManualBatchTask({
    config: {
      appPrompt: prompts.appPrompts.diary,
      bookId: activeBook.value?.id || '',
      bookTitle: batchTargetBookTitle.value,
      floorMode: batchDraft.floorMode,
      floorText: batchDraft.floorText,
      groupMode: batchDraft.groupMode,
      groupSize: batchDraft.groupSize,
      includeAi: batchDraft.includeAi,
      includeUser: batchDraft.includeUser,
      outputFormat: buildDiaryOutputFormat(),
      perspective,
      references: formattedReferences.value,
      rpmLimit: batchDraft.rpmLimit,
      stream: settings.value.generation.stream,
      tavernPresetName: resolveDiaryPresetSelection(batchDraft.tavernPresetName),
      textProvider: applyTextProviderSelection(klona(settings.value.textProvider), batchDraft.connectionSelection),
      userRequirement: batchDraft.userRequirement,
    },
    jobs,
    kind: 'diary-batch',
    routeParams: activeBook.value?.id ? { bookId: activeBook.value.id } : {},
    title: `批量日记 · ${batchTargetBookTitle.value || perspective.name}`,
  });
  await runManualBatchTask(task.id);
}

function resolveBatchTaskIdentity(task: GenerationTask) {
  const config = task.config as ManualBatchTaskConfig;
  if (!config.perspective?.name) return;
  const perspective = resolveDiaryPerspective(config.perspective);
  const bookTitle = resolveDiaryIdentityName(config.bookTitle || '');
  if (perspective.name === config.perspective.name && bookTitle === (config.bookTitle || '')) return;
  generationTasks.patchTask(task.id, {
    config: { ...config, bookTitle, perspective },
    title: resolveDiaryIdentityName(task.title),
  });
}

function resetBatchProgress() {
  if (batchTask.value) generationTasks.removeTask(batchTask.value.id);
  batchFormError.value = '';
}

function hydrateBatchDraft(config: ManualBatchTaskConfig) {
  batchDraft.bookTitle = resolveDiaryIdentityName(config.bookTitle || '');
  batchDraft.connectionSelection = getCurrentTextProviderSelection(config.textProvider);
  batchDraft.floorMode = config.floorMode || 'custom';
  batchDraft.floorText = config.floorText || '';
  batchDraft.groupMode = config.groupMode ?? false;
  batchDraft.groupSize = config.groupSize ?? 5;
  batchDraft.includeAi = config.includeAi ?? true;
  batchDraft.includeUser = config.includeUser ?? true;
  batchDraft.perspectiveName = config.perspective ? resolveDiaryPerspective(config.perspective).name : '';
  batchDraft.rpmLimit = config.rpmLimit;
  batchDraft.tavernPresetName = config.tavernPresetName;
  batchDraft.userRequirement = config.userRequirement;
}

async function runReadReactionGeneration() {
  const currentBook = activeBook.value;
  const currentEntry = activeEntry.value;
  if (!currentBook || !currentEntry) return;
  const isRewrite = isRewriteReaction.value;
  const targetVersionId = isRewrite ? route.value.params?.versionId || '' : '';
  let task: GenerationTask | null = null;
  try {
    task = reactionGenerationSession.create({
      sourceParams: {
        bookId: currentBook.id,
        entryId: currentEntry.id,
        ...(isRewrite ? { mode: 'rewrite' } : {}),
        ...(targetVersionId ? { versionId: targetVersionId } : {}),
      },
      title: isRewrite ? '重写阅读反应 · 单次生成' : '生成阅读反应 · 单次生成',
    });
  } catch (error) {
    reportFailure('建立阅读反应任务', error);
    return;
  }
  const targetPerspective = reactionPerspective.value;
  if (!targetPerspective) {
    reactionGenerationSession.fail(task.id, new Error('请先填写阅读者名字'));
    return;
  }

  const readerName = targetPerspective.name;
  const targetBook = isRewrite ? currentBook : diary.findBookByPerspective(targetPerspective);
  const targetBookId = isRewrite ? currentBook.id : targetBook?.id || '';
  const targetBookTitle = targetBook?.title || `${readerName}的日记`;
  const targetEntryId = isRewrite ? currentEntry.id : '';
  const sourceBookId = isRewrite ? reactionDraft.sourceBookId : currentBook.id;
  const sourceEntryId = isRewrite ? reactionDraft.sourceEntryId : currentEntry.id;
  const sourceTitle = isRewrite ? reactionDraft.sourceTitle : currentEntry.title;
  const sourceContent = isRewrite
    ? reactionDraft.sourceContent
    : reactionDraft.sourceContent || viewedEntry.value?.content || currentEntry.content;
  const occurredAt = reactionDraft.occurredAt;
  const userRequirement = reactionDraft.userRequirement;

  beginDiaryPreviewDraft();
  generationState.preview = null;

  try {
    const result = await generateContent(
      diaryReadReactionAdapter,
      {
        appPrompt: prompts.appPrompts.diary,
        bookId: targetBookId,
        bookTitle: targetBookTitle,
        entryId: targetEntryId,
        occurredAt,
        outputFormat: buildDiaryOutputFormat('diary.reaction'),
        perspective: targetPerspective,
        sourceBookId,
        sourceContent,
        sourceEntryId,
        sourceTitle,
        specialPrompt: specialPrompts.value.diaryReaction,
        userRequirement,
        versionId: targetVersionId,
      },
      {
        createFailedDraft: input => diary.createFailedDraft(input),
        generationDefaults: {
          resultMode: settings.value.generation.resultMode,
          stream: settings.value.generation.stream,
          tavernPresetName: settings.value.generation.tavernPresetName,
        },
        references: formattedReferences.value,
        referenceItems: selectedReferences.value.map(reference => ({
          ...reference,
          sourcePath: [...reference.sourcePath],
        })),
        lifecycle: reactionGenerationSession.lifecycle(task.id),
        source: {
          fromStartEnd: reactionDraft.fromStartEnd,
          mode: settings.value.generation.sourceMode,
          rangeText: reactionDraft.rangeText,
          recentCount: reactionDraft.recentCount,
          singleMessageId: reactionDraft.singleMessageId,
        },
        textProvider: settings.value.textProvider,
      },
    );

    if (result.status === 'failed') {
      failedDraftRawOutput.value = result.rawOutput;
      reactionGenerationSession.complete(task.id, {
        currentLabel: '解析失败草稿已保留',
        resultPage: 'failed-draft',
        resultParams: { draftId: result.draft.id },
        resultState: 'failed-draft',
        resultTitle: '解析失败草稿',
      });
      toastr.warning('XML 解析失败，已保存到失败草稿');
      void phone.presentGeneratedPage('diary', 'failed-draft', '解析失败草稿', { draftId: result.draft.id });
      return;
    }

    if (result.status === 'saved') {
      const entryParams = {
        bookId: result.saved.bookId,
        entryId: result.saved.entry.id,
        ...(result.saved.versionId ? { versionId: result.saved.versionId } : {}),
      };
      reactionGenerationSession.complete(task.id, {
        currentLabel: `已保存阅读反应：${result.saved.entry.title}`,
        resultPage: 'entry',
        resultParams: entryParams,
        resultState: 'saved',
        resultTitle: result.saved.entry.title,
      });
      toastr.success(isRewrite ? '已重写并保存阅读反应' : '已生成并保存阅读反应');
      void phone.presentGeneratedPage('diary', 'entry', result.saved.entry.title, entryParams);
      return;
    }

    const previewRouteParams: Record<string, string> = isRewrite
      ? {
          bookId: targetBookId,
          entryId: targetEntryId,
          mode: 'rewrite',
          ...(targetVersionId ? { versionId: targetVersionId } : {}),
        }
      : { bookId: currentBook.id, entryId: currentEntry.id };
    generationState.preview = {
      action: isRewrite ? 'rewrite' : 'read-reaction',
      bookId: targetBookId,
      bookTitle: targetBookTitle,
      content: result.data.content,
      draftId: null,
      generationRecord: result.generationRecord,
      occurredAt: result.data.occurredAt || occurredAt,
      perspective: targetPerspective,
      raw: result.rawOutput,
      ...(isRewrite ? { rewriteKind: 'read-reaction' as const } : {}),
      sourceBookId,
      sourceEntryId,
      sourceFloorEnd: getSourceLastFloor(result.source),
      targetEntryId,
      targetVersionId,
      title: result.data.title,
      warnings: result.warnings,
    };
    persistDiaryPreviewDraft(previewRouteParams);
    reactionGenerationSession.complete(task.id, {
      currentLabel: isRewrite ? '阅读反应已重写，等待确认' : '阅读反应已生成，等待确认',
      resultPage: 'preview',
      resultParams: previewRouteParams,
      resultState: 'preview',
      resultTitle: '阅读反应预览',
    });
    void phone.presentGeneratedPage('diary', 'preview', '阅读反应预览', previewRouteParams);
  } catch (error) {
    reactionGenerationSession.fail(task.id, error);
  }
}

function savePreview() {
  const preview = generationState.preview;
  if (!preview) return;

  let bookId = preview.bookId;
  let entryId = '';
  let entryTitle = preview.title;
  let versionId = '';

  if (preview.action === 'rewrite' && preview.targetEntryId) {
    const rewritten = diary.appendEntryVersion(preview.bookId, preview.targetEntryId, {
      content: preview.content,
      cleanup: contentCleanupForPreview(preview),
      generationRecord: preview.generationRecord,
      title: preview.title,
    });
    if (!rewritten) {
      toastr.warning('目标日记已不存在，无法保存为新版本');
      return;
    }
    bookId = preview.bookId;
    entryId = rewritten.entry.id;
    entryTitle = rewritten.entry.title;
    versionId = rewritten.version.id;
  } else {
    const created = diary.createEntry({
      bookId: preview.bookId || undefined,
      bookTitle: preview.bookTitle || undefined,
      content: preview.content,
      cleanup: contentCleanupForPreview(preview),
      kind: preview.action === 'read-reaction' ? 'read-reaction' : 'normal',
      occurredAt: preview.occurredAt,
      perspective: preview.perspective,
      readers: preview.action === 'read-reaction' ? [preview.perspective] : undefined,
      title: preview.title,
      directoryOrder: preview.sourceFloorEnd,
      generationRecord: preview.generationRecord,
      sourceFloorEnd: preview.sourceFloorEnd,
    });
    if (!created) {
      toastr.warning('目标日记书架不存在，无法保存生成结果');
      return;
    }
    bookId = created.book.id;
    entryId = created.entry.id;
    entryTitle = created.entry.title;
  }
  completePreviewSave({
    clearDraft: clearDiaryPreviewDraft,
    closePreview: () => {
      generationState.preview = null;
    },
    deleteFailedDraft: diary.deleteFailedDraft,
    draftId: preview.draftId,
    navigate: () => {
      phone.replacePage('entry', entryTitle, {
        bookId,
        entryId,
        ...(versionId ? { versionId } : {}),
      });
    },
    notify: message => toastr.success(message),
    successMessage: preview.action === 'rewrite' ? '已保存为新版本' : '已保存生成结果',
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

  const parsed = parseDiaryGeneratedResult(rawOutput);
  if (!parsed.ok) {
    preview.raw = rawOutput;
    preview.warnings = parsed.warnings;
    toastr.warning(parsed.warnings.join('；') || '还是没能解析成功');
    return false;
  }

  preview.content = parsed.data.content;
  preview.occurredAt = parsed.data.occurredAt;
  preview.raw = rawOutput;
  preview.title = parsed.data.title;
  preview.warnings = parsed.warnings;
  toastr.success('已按原始输出重新解析');
  return true;
}

function stopGeneration() {
  if (route.value.page === 'reaction-generate') reactionGenerationSession.stop();
  else diaryGenerationSession.stop();
}

function stopBatchGeneration() {
  if (batchTask.value) generationTasks.stopNow(batchTask.value.id);
}

function openBatchProgressPreview() {
  const task = batchTask.value;
  if (!task?.previewCount) return;
  phone.pushPage('batch-preview', '批量生成预览', {
    ...task.routeParams,
    batchOrigin: 'generate',
    taskId: task.id,
  });
}

function returnFromBatchPreview() {
  if (route.value.params?.batchOrigin === 'generate') {
    void phone.goBack();
    return;
  }
  const bookId = batchPreviewTask.value?.routeParams.bookId || '';
  const book = bookId ? diary.getBook(bookId) : null;
  phone.replacePage(book ? 'book' : 'root', book?.title || '角色书架', book ? { bookId } : undefined);
}

function updateBatchPreview(edits: ManualBatchPreviewEdit[]) {
  const task = batchPreviewTask.value;
  if (task) updateManualBatchPreviews(task.id, edits);
}

async function saveBatchPreview(edits: ManualBatchPreviewEdit[]) {
  const task = batchPreviewTask.value;
  if (!task) return;
  updateManualBatchPreviews(task.id, edits);
  try {
    const result = await saveManualBatchPreviews(task.id);
    if (!result) return;
    const book = result.bookId ? diary.getBook(result.bookId) : null;
    toastr.success(`已保存 ${result.savedCount} 篇日记`);
    phone.replacePage(book ? 'book' : 'root', book?.title || '角色书架', book ? { bookId: book.id } : undefined);
  } catch (error) {
    reportFailure('批量保存', error);
  }
}

async function removeFailedDraft(draftId: string) {
  const shouldDelete = await phone.confirmNotice('要删除这条解析失败草稿吗？原始输出也会一并移除。', {
    confirmLabel: '删除',
    kind: 'warning',
  });
  if (!shouldDelete) return;
  diary.deleteFailedDraft(draftId);
  failedDraftRawOutput.value = '';
  if (route.value.page === 'failed-draft') {
    phone.replacePage('root', '角色书架');
  }
  toastr.success('已删除失败草稿');
}

function reparseFailedDraft() {
  const draft = activeFailedDraft.value;
  if (!draft) return;

  const rawOutput = failedDraftRawOutput.value;
  if (!rawOutput.trim()) {
    toastr.warning('先补一点可解析的 XML 内容');
    return;
  }

  const parsed = parseDiaryGeneratedResult(rawOutput);
  if (!parsed.ok) {
    diary.updateFailedDraft(draft.id, {
      rawOutput,
      warnings: parsed.warnings,
    });
    failedDraftRawOutput.value = rawOutput;
    toastr.warning(parsed.warnings.join('；') || '还是没能解析成功');
    return;
  }

  const bookId = typeof draft.context.bookId === 'string' ? draft.context.bookId : '';
  const bookTitle =
    typeof draft.context.bookTitle === 'string' ? resolveDiaryIdentityName(draft.context.bookTitle) : '';
  const occurredAt = typeof draft.context.occurredAt === 'string' ? draft.context.occurredAt : '';
  const perspective =
    typeof draft.context.perspective === 'object' &&
    draft.context.perspective &&
    typeof (draft.context.perspective as CharacterRef).name === 'string'
      ? resolveDiaryPerspective(draft.context.perspective as CharacterRef)
      : null;
  const isReaction = draft.actionId === 'read-reaction';
  if (!isReaction && bookId && !diary.getBook(bookId)) {
    toastr.warning('原日记书架已经不存在，暂时不能恢复这条日记');
    return;
  }
  if (!isReaction && !bookId && !perspective) {
    toastr.warning('这条日记草稿缺少目标视角信息，暂时不能恢复');
    return;
  }
  if (isReaction && !perspective) {
    toastr.warning('这条阅读反应草稿缺少目标视角信息，暂时不能恢复');
    return;
  }

  const storedPerspective = diary.getBook(bookId)?.perspective;
  const target = readFailedDraftTarget(draft.context);
  const rewriteEntry = target.entryId && bookId ? diary.getEntry(bookId, target.entryId) : null;
  const isRewrite = Boolean(rewriteEntry);
  const sourceBookId = typeof draft.context.sourceBookId === 'string' ? draft.context.sourceBookId : bookId;
  const sourceEntryId = typeof draft.context.sourceEntryId === 'string' ? draft.context.sourceEntryId : '';
  const previewRouteParams: Record<string, string> = isRewrite && rewriteEntry
    ? {
        bookId,
        entryId: rewriteEntry.id,
        ...(isReaction ? { mode: 'rewrite' } : {}),
        ...(target.versionId ? { versionId: target.versionId } : {}),
      }
    : {
        bookId: sourceBookId,
        ...(sourceEntryId ? { entryId: sourceEntryId } : {}),
      };
  const navigateParams: Record<string, string> = { ...previewRouteParams };
  const preview: DiaryPreview = {
    action: isRewrite ? 'rewrite' : isReaction ? 'read-reaction' : 'generate',
    bookId,
    bookTitle,
    content: parsed.data.content,
    draftId: null,
    generationRecord: draft.generationRecord,
    occurredAt: parsed.data.occurredAt || occurredAt,
    perspective: perspective ||
      (storedPerspective ? resolveDiaryPerspective(storedPerspective) : null) || { name: '当前视角' },
    raw: rawOutput,
    ...(isReaction && isRewrite ? { rewriteKind: 'read-reaction' as const } : {}),
    sourceBookId,
    sourceEntryId,
    sourceFloorEnd: getSourceLastFloor(draft.source),
    targetEntryId: isRewrite && rewriteEntry ? rewriteEntry.id : '',
    targetVersionId: isRewrite ? target.versionId : '',
    title: parsed.data.title,
    warnings: parsed.warnings,
  };
  completeFailedDraftReparse({
    deleteDraft: draftId => diary.deleteFailedDraft(draftId),
    draft,
    navigate: () => {
      failedDraftRawOutput.value = '';
      phone.replacePage('preview', isReaction ? '阅读反应预览' : isRewrite ? '重新生成日记' : '日记预览', navigateParams);
    },
    persistDraft: () => persistDiaryPreviewDraft(previewRouteParams),
    preview,
    rawOutput,
    setPreview: preview => {
      generationState.preview = preview;
    },
    updateDraft: (draftId, patch) => diary.updateFailedDraft(draftId, patch),
    warnings: parsed.warnings,
  });
}

function submitEntry() {
  const readers = draft.kind === 'read-reaction' ? parseReaders(draft.readers) : undefined;

  if (editingEntry.value && route.value.params?.bookId && route.value.params?.entryId) {
    const entry = diary.updateEntry(route.value.params.bookId, route.value.params.entryId, {
      title: draft.title,
      content: draft.content,
      occurredAt: draft.occurredAt,
      kind: draft.kind,
      readers,
      directoryOrder: draft.directoryOrder,
    });
    if (!entry) return;
    phone.replacePage('entry', entry.title, { bookId: route.value.params.bookId, entryId: entry.id });
    return;
  }

  if (!draft.perspectiveName.trim() && !activeBook.value) return;
  const result = diary.createEntry({
    bookId: route.value.params?.bookId,
    bookTitle: resolveDiaryIdentityName(draft.bookTitle),
    perspective: activeBook.value
      ? resolveDiaryPerspective(activeBook.value.perspective)
      : { name: resolveDiaryIdentityName(draft.perspectiveName) },
    title: draft.title,
    content: draft.content,
    occurredAt: draft.occurredAt,
    kind: draft.kind,
    readers,
  });
  if (!result) return;
  phone.replacePage('entry', result.entry.title, { bookId: result.book.id, entryId: result.entry.id });
}

function applyDiaryBaguContent(content: string) {
  const book = activeBook.value;
  const entry = activeEntry.value;
  if (!book || !entry) return false;
  const versionId = viewedEntryVersionId.value;
  return applyBaguWriteback({
    content,
    flush: () => diary.flushCurrentScope(),
    versionId,
    update: next =>
      versionId
        ? diary.updateEntryVersion(book.id, entry.id, versionId, {
            content: next,
            title: viewedEntryVersion.value?.title || entry.title,
          })
        : diary.updateEntry(book.id, entry.id, {
            content: next,
            kind: entry.kind,
            occurredAt: entry.occurredAt || '',
            readers: entry.readers,
            title: entry.title,
          }),
  });
}

function removeDiaryVersions(bookId: string, entryId: string, versionIds: string[]) {
  const result = diary.deleteEntryVersions(bookId, entryId, versionIds);
  if (!result) {
    toastr.warning('至少需要保留 1 个版本');
    return;
  }
  const survivingViewed = result.entry.versions.some(version => version.id === viewedEntryVersionId.value)
    ? viewedEntryVersionId.value
    : result.activeVersion.id;
  phone.replacePage('entry', result.entry.title, {
    bookId,
    entryId,
    versionId: survivingViewed,
  });
  toastr.success(`已删除 ${result.removedCount} 个日记版本`);
}

function clearDiaryVersionReasonings(bookId: string, entryId: string, versionIds: string[]) {
  const result = diary.clearEntryVersionReasonings(bookId, entryId, versionIds);
  if (result.removedCount > 0) toastr.success(`已清理 ${result.removedCount} 个版本的思维链`);
}

async function removeEntry(bookId: string, entryId: string) {
  const entry = diary.getEntry(bookId, entryId);
  const versionId = route.value.params?.versionId || entry?.activeVersionId || '';
  if (entry && entry.versions.length > 1 && versionId) {
    const outcome = await deleteContentVersionWithConfirmation({
      versions: entry.versions,
      versionId,
      confirmNotice: phone.confirmNotice,
      selectNoticeOption: phone.selectNoticeOption,
      entityLabel: '日记',
      confirmLabel: '删除版本',
      confirmMessage: ({ index, total }) => `当前查看这篇日记的版本 ${index}/${total}，请选择要执行的操作：`,
      remove: () => diary.deleteEntryVersion(bookId, entryId, versionId),
      keepOnly: () => diary.keepOnlyEntryVersion(bookId, entryId, versionId),
      activate: previous => {
        diary.activateEntryVersion(bookId, entryId, previous.id);
      },
      navigate: result => {
        phone.replacePage('entry', result.entry.title, {
          bookId,
          entryId,
          versionId: result.entry.activeVersionId,
        });
      },
      successMessage: '已删除该版本',
      notifySuccess: message => toastr.success(message),
    });
    if (outcome.status === 'deleted' || outcome.status === 'kept-only') return;
    if (outcome.status === 'rejected') toastr.warning('这是最后一个版本，请直接删除整篇日记');
    return;
  }
  const shouldDelete = await phone.confirmNotice(
    appendReferenceDeletionWarning(`要删除日记“${entry?.title || '未命名日记'}”吗？`, [
      `diary:${bookId}:entry:${entryId}`,
    ]),
    {
      confirmLabel: '删除',
      kind: 'warning',
    },
  );
  if (!shouldDelete) return;
  diary.deleteEntry(bookId, entryId);
  const book = diary.getBook(bookId);
  if (!book) {
    phone.goHome();
    toastr.success('已删除日记');
    return;
  }
  phone.replacePage('book', book.title, { bookId });
  toastr.success('已删除日记');
}
const regenerateFailedDraftBase = useFailedDraftRegeneration({
  draft: () => activeFailedDraft.value,
  rawOutput: failedDraftRawOutput,
  reparse: reparseFailedDraft,
});

async function regenerateFailedDraft() {
  const draft = activeFailedDraft.value;
  if (draft) {
    const contextPerspective = draft.context.perspective;
    if (
      contextPerspective &&
      typeof contextPerspective === 'object' &&
      typeof (contextPerspective as CharacterRef).name === 'string'
    ) {
      draft.context.perspective = resolveDiaryPerspective(contextPerspective as CharacterRef);
    }
    if (typeof draft.context.bookTitle === 'string') {
      draft.context.bookTitle = resolveDiaryIdentityName(draft.context.bookTitle);
    }

    const replayConfig = draft.generationRecord?.replay.config;
    const replayPerspective = replayConfig?.perspective;
    if (
      replayConfig &&
      replayPerspective &&
      typeof replayPerspective === 'object' &&
      typeof (replayPerspective as CharacterRef).name === 'string'
    ) {
      replayConfig.perspective = resolveDiaryPerspective(replayPerspective as CharacterRef);
      if (typeof replayConfig.bookTitle === 'string') {
        replayConfig.bookTitle = resolveDiaryIdentityName(replayConfig.bookTitle);
      }
    }
  }
  await regenerateFailedDraftBase();
}
</script>
