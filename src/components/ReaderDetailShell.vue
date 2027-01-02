<template>
  <div
    ref="shellEl"
    :class="['pc-reader-detail-shell', { 'footer-visible': effectiveFooterVisible }]"
    @pointercancel="resetReaderTap"
    @pointerdown="startReaderTap"
    @pointermove="trackReaderTap"
    @pointerup="finishReaderTap"
    @touchmove.passive="handleReaderTouchMove"
    @wheel.passive="hideFooter"
  >
    <div v-if="contextBarVisible" class="pc-reader-context-bar">
      <div class="pc-reader-context-meta">
        <span v-if="contextLabel">{{ contextLabel }}</span>
        <span v-if="versionCount > 0">{{ versionCount }} 个版本</span>
        <span v-if="updatedAt">更新于 {{ formatUpdatedAt(updatedAt) }}</span>
        <slot name="detail-context"></slot>
      </div>
      <div v-if="slots['version-navigation'] || showVersionManageButton" class="pc-reader-version-controls">
        <slot name="version-navigation"></slot>
        <button
          v-if="showVersionManageButton"
          class="pc-soft-btn compact pc-version-manage-trigger"
          type="button"
          :title="t`管理版本与思维链`"
          @click.stop="openVersionManager"
        >
          {{ t`管理` }}
        </button>
      </div>
    </div>

    <RegexErrorDisclosure :errors="displayErrors" />
    <article class="pc-detail-card pc-reader-detail-card">
      <slot name="kicker"></slot>
      <template v-if="customContent">
        <article class="pc-detail-content pc-reader-content pc-reader-custom-content">
          <ReasoningDisclosure
            :content="displayReasoning"
            :editable="reasoningEditable"
            @update:content="emit('update:reasoning', $event)"
          />
          <header class="pc-reader-document-head">
            <h1>{{ displayTitle }}</h1>
            <slot name="meta"></slot>
            <span v-if="sourceLabel" class="pc-reader-source-label">{{ sourceLabel }}</span>
          </header>
          <details v-if="resolvedReferences.length" class="pc-reader-references" @click.stop>
            <summary class="pc-reader-references-summary">
              <i class="fa-solid fa-link"></i>
              <span>{{ `引用了 ${resolvedReferences.length} 篇` }}</span>
              <i class="fa-solid fa-chevron-down pc-reader-references-caret"></i>
            </summary>
            <div class="pc-reader-references-list">
              <template v-for="item in resolvedReferences" :key="item.id">
                <button
                  v-if="item.navigable"
                  class="pc-reader-reference-item"
                  type="button"
                  @click.stop="openDetailReference(item)"
                >
                  <span class="pc-reader-reference-copy">
                    <strong>{{ item.title }}</strong>
                    <small v-if="item.sourceLabel">{{ item.sourceLabel }}</small>
                  </span>
                  <i class="fa-solid fa-arrow-up-right-from-square"></i>
                </button>
                <div v-else class="pc-reader-reference-item unavailable">
                  <span class="pc-reader-reference-copy">
                    <strong>{{ item.title }}</strong>
                    <small v-if="item.sourceLabel">{{ item.sourceLabel }}</small>
                  </span>
                  <span class="pc-reader-reference-status">{{ item.unavailable ? '已删除' : '不可跳转' }}</span>
                </div>
              </template>
            </div>
          </details>
          <slot name="before-content"></slot>
          <slot name="content" :display-content="displayContent"></slot>
          <slot name="after-content"></slot>
        </article>
      </template>
      <ReaderContent v-else :content="displayContent" :formatted="contentFormatted" :title="displayTitle">
        <template #before-header>
          <ReasoningDisclosure
            :content="displayReasoning"
            :editable="reasoningEditable"
            @update:content="emit('update:reasoning', $event)"
          />
        </template>
        <template #meta>
          <slot name="meta"></slot>
          <span v-if="sourceLabel" class="pc-reader-source-label">{{ sourceLabel }}</span>
        </template>
        <template #before>
          <details v-if="resolvedReferences.length" class="pc-reader-references" @click.stop>
            <summary class="pc-reader-references-summary">
              <i class="fa-solid fa-link"></i>
              <span>{{ `引用了 ${resolvedReferences.length} 篇` }}</span>
              <i class="fa-solid fa-chevron-down pc-reader-references-caret"></i>
            </summary>
            <div class="pc-reader-references-list">
              <template v-for="item in resolvedReferences" :key="item.id">
                <button
                  v-if="item.navigable"
                  class="pc-reader-reference-item"
                  type="button"
                  @click.stop="openDetailReference(item)"
                >
                  <span class="pc-reader-reference-copy">
                    <strong>{{ item.title }}</strong>
                    <small v-if="item.sourceLabel">{{ item.sourceLabel }}</small>
                  </span>
                  <i class="fa-solid fa-arrow-up-right-from-square"></i>
                </button>
                <div v-else class="pc-reader-reference-item unavailable">
                  <span class="pc-reader-reference-copy">
                    <strong>{{ item.title }}</strong>
                    <small v-if="item.sourceLabel">{{ item.sourceLabel }}</small>
                  </span>
                  <span class="pc-reader-reference-status">{{ item.unavailable ? '已删除' : '不可跳转' }}</span>
                </div>
              </template>
            </div>
          </details>
          <slot name="before-content"></slot>
        </template>
        <template #after>
          <slot name="after-content"></slot>
        </template>
      </ReaderContent>
    </article>

    <div class="pc-reader-footer-layer">
      <div v-if="effectiveFooterVisible" class="pc-reader-footer-popover" @click.stop>
        <DetailFooter
          :actions-class="actionsClass"
          :catalog-label="catalogLabel"
          :next-disabled="nextDisabled"
          :next-label="nextLabel"
          :previous-disabled="previousDisabled"
          :previous-label="previousLabel"
          @bottom="runFooterAction('bottom')"
          @catalog="runFooterAction('catalog')"
          @next="runFooterAction('next')"
          @previous="runFooterAction('previous')"
          @top="runFooterAction('top')"
        />
      </div>
    </div>

    <div
      v-if="toolVisible"
      ref="toolEl"
      :class="[
        'pc-reader-tool',
        {
          dragging: toolDrag.moved,
          snapping: toolSnapping,
          'is-edge-tucked': toolEdgeTucked && toolEdgeDockActive && !toolDrag.moved && !toolMenuOpen,
          'dock-left': toolDockSide === 'left',
          'dock-right': toolDockSide === 'right',
        },
      ]"
      :style="toolPositionStyle"
    >
      <button
        class="pc-icon-btn pc-reader-tool-trigger"
        type="button"
        aria-label="阅读工具"
        :aria-expanded="toolMenuOpen"
        title="阅读工具"
        @click.stop="toggleToolMenu"
        @pointercancel.stop="finishToolDrag"
        @pointerdown.stop="startToolDrag"
        @pointermove.stop="moveToolDrag"
        @pointerup.stop="finishToolDrag"
      >
        <i class="fa-solid fa-bars"></i>
      </button>
      <div
        v-if="toolMenuOpen"
        :class="['pc-reader-tool-menu', { 'open-left': toolOpenLeft, 'open-up': toolOpenUp }]"
        @click.stop
        @pointerdown.stop
      >
        <button v-if="baguEnabled" class="pc-soft-btn" type="button" @click="runToolAction('bagu')">
          <i class="fa-solid fa-filter-circle-xmark"></i><span>{{ baguLabel }}</span>
        </button>
        <button
          v-if="regexUsageKey"
          class="pc-soft-btn"
          type="button"
          @click="
            regexOpen = true;
            toolMenuOpen = false;
          "
        >
          <i class="fa-solid fa-code"></i><span>正则替换</span>
        </button>
        <button
          v-if="cleanupAvailable"
          :class="['pc-soft-btn', { active: cleanupEnabled }]"
          type="button"
          @click="toggleCleanup"
        >
          <i class="fa-solid fa-broom"></i><span>{{ cleanupEnabled ? '正文清理：开' : '正文清理：关' }}</span>
        </button>
        <button
          v-if="simplifyEnabled"
          class="pc-soft-btn"
          type="button"
          :disabled="simplifying"
          @click="toggleSimplified"
        >
          <i class="fa-solid fa-language"></i
          ><span>{{ simplifying ? '加载中' : simplified ? '显示原文' : '繁转简' }}</span>
        </button>
        <button
          v-if="favoriteEnabled"
          :class="['pc-soft-btn', { active: favoriteActive }]"
          type="button"
          @click="runToolAction('favorite')"
        >
          <i :class="favoriteIcon"></i><span>{{ favoriteActive ? favoriteActiveLabel : favoriteLabel }}</span>
        </button>
        <button
          v-if="branchEnabled"
          class="pc-soft-btn"
          type="button"
          :disabled="branchDisabled"
          @click="runToolAction('branch')"
        >
          <i class="fa-solid fa-code-branch"></i><span>{{ branchLabel }}</span>
        </button>
        <button
          v-if="editEnabled"
          class="pc-soft-btn"
          type="button"
          :disabled="editDisabled"
          @click="runToolAction('edit')"
        >
          <i class="fa-solid fa-pen"></i><span>{{ editLabel }}</span>
        </button>
        <ItemTransferExportButton
          v-if="itemTransferAvailable"
          :app-id="displayAppId"
          button-class="pc-soft-btn"
          :params="itemTransferParams"
        />
        <slot name="actions"></slot>
      </div>
    </div>

    <ContentRegexModal
      v-if="regexOpen && regexUsageKey"
      :usage-key="regexUsageKey"
      :inherited-ids="inheritedDisplayRuleIds"
      :content="content"
      @close="regexOpen = false"
    />
    <VersionManagerModal
      v-if="versionManagementEnabled"
      :open="versionManagerOpen"
      :versions="displayVersions"
      :viewed-version-id="effectiveViewedVersionId"
      :active-version-id="activeVersionId"
      :entity-label="versionEntityLabel"
      @close="versionManagerOpen = false"
      @select-version="emit('select-version', $event)"
      @delete-versions="emit('delete-versions', $event)"
      @clear-reasonings="emit('clear-version-reasonings', $event)"
    />
    <slot name="overlays"></slot>
  </div>
</template>

<script setup lang="ts">
import DetailFooter from '@/components/DetailFooter.vue';
import ContentRegexModal from '@/components/ContentRegexModal.vue';
import RegexErrorDisclosure from '@/components/RegexErrorDisclosure.vue';
import ItemTransferExportButton from '@/components/ItemTransferExportButton.vue';
import ReaderContent from '@/components/ReaderContent.vue';
import ReasoningDisclosure from '@/components/ReasoningDisclosure.vue';
import VersionManagerModal, { type VersionManagerItem } from '@/components/VersionManagerModal.vue';
import { getRegisteredPhoneApp } from '@/core/appRegistry';
import { useRegexDisplayStore } from '@/apps/regex-display/store';
import type { ContentCleanupSnapshot } from '@/type/contentVersion';
import type { GenerationReplaySnapshot } from '@/type/generation';
import { usePhoneStore } from '@/store/phone';
import { useSettingsStore } from '@/store/settings';
import { loadChineseConverter } from '@/util/chineseConversion';
import { applyContentCleanup } from '@/util/contentCleanupApply';
import { openDetailReference, resolveDetailReferenceEntries } from '@/util/referenceNavigation';
import {
  FLOAT_BALL_EDGE_HIDE_DELAY_MS,
  clampReaderToolDragPosition,
  isMobileFloatBallViewport,
  resolveReaderToolPosition,
  shouldFloatBallEdgeDock,
  type FloatBallDockSide,
} from '@/util/floatBallEdgeDock';
import {
  buildReaderScrollKey,
  clearReaderScrollPosition,
  getReaderScrollPosition,
  saveReaderScrollPosition,
  scheduleFlushReaderScrollMemory,
} from '@/util/readerScrollMemory';
import { applyRegexDisplayRules, contentRegexUsageKey, getRegexRulesByIds } from '@/util/regexDisplay';

const props = withDefaults(
  defineProps<{
    actionsClass?: string;
    baguEnabled?: boolean;
    baguLabel?: string;
    branchDisabled?: boolean;
    branchEnabled?: boolean;
    branchLabel?: string;
    catalogLabel?: string;
    cleanupSnapshot?: ContentCleanupSnapshot;
    content?: string;
    contentFormatted?: boolean;
    contextLabel?: string;
    customContent?: boolean;
    displayAppId?: string;
    displayIdentity?: (string | number)[];
    displayVersions?: ({ id: string; origin: string } & Partial<VersionManagerItem>)[];
    activeVersionId?: string;
    viewedVersionId?: string;
    versionEntityLabel?: string;
    versionManagementEnabled?: boolean;
    inheritedDisplayRuleIds?: string[];
    editDisabled?: boolean;
    editEnabled?: boolean;
    editLabel?: string;
    favoriteActive?: boolean;
    favoriteActiveLabel?: string;
    favoriteEnabled?: boolean;
    favoriteIcon?: string;
    favoriteLabel?: string;
    footerAlwaysVisible?: boolean;
    nextDisabled?: boolean;
    nextLabel?: string;
    previousDisabled?: boolean;
    previousLabel?: string;
    reasoning?: string;
    reasoningEditable?: boolean;
    references?: GenerationReplaySnapshot['references'];
    simplifyEnabled?: boolean;
    sourceLabel?: string;
    title: string;
    updatedAt?: string;
    versionCount?: number;
  }>(),
  {
    actionsClass: '',
    baguEnabled: true,
    baguLabel: '八股检测',
    branchDisabled: false,
    branchEnabled: false,
    branchLabel: '创建分支',
    catalogLabel: '目录',
    cleanupSnapshot: undefined,
    content: '',
    contentFormatted: false,
    contextLabel: '',
    customContent: false,
    displayAppId: '',
    displayIdentity: () => [],
    displayVersions: () => [],
    activeVersionId: '',
    viewedVersionId: '',
    versionEntityLabel: '内容',
    versionManagementEnabled: false,
    inheritedDisplayRuleIds: undefined,
    editDisabled: false,
    editEnabled: true,
    editLabel: '编辑',
    favoriteActive: false,
    favoriteActiveLabel: '取消收藏',
    favoriteEnabled: true,
    favoriteIcon: 'fa-solid fa-heart',
    favoriteLabel: '收藏',
    footerAlwaysVisible: false,
    nextDisabled: false,
    nextLabel: '下一章',
    previousDisabled: false,
    previousLabel: '上一章',
    reasoning: '',
    reasoningEditable: false,
    references: () => [],
    simplifyEnabled: true,
    sourceLabel: '',
    updatedAt: '',
    versionCount: 0,
  },
);

const emit = defineEmits<{
  (event: 'bagu'): void;
  (event: 'bottom'): void;
  (event: 'branch'): void;
  (event: 'catalog'): void;
  (event: 'clear-version-reasonings', versionIds: string[]): void;
  (event: 'delete-versions', versionIds: string[]): void;
  (event: 'edit'): void;
  (event: 'favorite'): void;
  (event: 'next'): void;
  (event: 'previous'): void;
  (event: 'select-version', versionId: string): void;
  (event: 'top'): void;
  (event: 'update:reasoning', value: string): void;
}>();

const regexDisplay = useRegexDisplayStore();
const phone = usePhoneStore();
const settingsStore = useSettingsStore();
const slots = useSlots();
const currentInstance = getCurrentInstance();
const resolvedReferences = computed(() => resolveDetailReferenceEntries(props.references));
const contextBarVisible = computed(() =>
  Boolean(
    props.contextLabel ||
    props.updatedAt ||
    props.versionCount > 0 ||
    slots['detail-context'] ||
    slots['version-navigation'],
  ),
);
const itemTransferParams = computed(() => phone.currentRoute.params || {});
const itemTransferAvailable = computed(() => {
  if (!props.displayAppId) return false;
  const provider = getRegisteredPhoneApp(props.displayAppId)?.itemTransferProvider;
  if (!provider) return false;
  try {
    return Boolean(provider.exportItem(itemTransferParams.value));
  } catch {
    // 提供方探测可转移物品失败时按「不可转移」处理，按钮保持禁用即可，不打断详情页。
    return false;
  }
});
const regexOpen = ref(false);
const versionManagerOpen = ref(false);
const effectiveViewedVersionId = computed(
  () => props.viewedVersionId || String(props.displayIdentity[1] ?? props.activeVersionId ?? ''),
);
const showVersionManageButton = computed(
  () => props.versionManagementEnabled && props.displayVersions.length > 1,
);

function openVersionManager() {
  toolMenuOpen.value = false;
  versionManagerOpen.value = true;
}
const regexUsageKey = computed(() => contentRegexUsageKey(props.displayAppId, props.displayIdentity));
watch(
  () => [props.displayAppId, props.displayIdentity[0], props.displayVersions] as const,
  ([appId, entryId, versions]) => {
    if (entryId !== undefined) regexDisplay.migrateOriginalUsage(appId, entryId, versions);
  },
  { immediate: true },
);
watch(regexUsageKey, () => {
  regexOpen.value = false;
});
const displayRules = computed(() =>
  getRegexRulesByIds(
    regexDisplay.rules,
    regexDisplay.settings.usages[regexUsageKey.value]?.displayRuleIds ?? props.inheritedDisplayRuleIds ?? [],
    'replace',
  ),
);
const cleanupAvailable = computed(() => Boolean(props.cleanupSnapshot?.rules.length));
const cleanupEnabled = computed(
  () => regexDisplay.settings.usages[regexUsageKey.value]?.cleanupEnabled ?? true,
);
const cleanupResult = computed(() => applyContentCleanup(props.content, props.cleanupSnapshot, cleanupEnabled.value));
function toggleCleanup() {
  regexDisplay.setCleanupEnabled(regexUsageKey.value, !cleanupEnabled.value);
}
const simplified = ref(false);
const simplifying = ref(false);
const simplifyText = shallowRef<(text: string) => string>(text => text);
const displayResult = computed(() => applyRegexDisplayRules(cleanupResult.value.content, displayRules.value));
const displayErrors = computed(() => {
  const ids = regexDisplay.settings.usages[regexUsageKey.value]?.displayRuleIds ?? props.inheritedDisplayRuleIds ?? [];
  const missing = ids.filter(id => !regexDisplay.rules.some(rule => rule.id === id));
  return [...cleanupResult.value.errors, ...displayResult.value.errors, ...missing.map(id => `关联正则已不存在：${id}`)];
});
const displayContent = computed(() => {
  const content = displayResult.value.content;
  return simplified.value ? simplifyText.value(content) : content;
});
const displayReasoning = computed(() => (simplified.value ? simplifyText.value(props.reasoning) : props.reasoning));
const displayTitle = computed(() => (simplified.value ? simplifyText.value(props.title) : props.title));

const scrollMemoryKey = computed(() => buildReaderScrollKey(props.displayAppId, props.displayIdentity));
let activeScrollEl: HTMLElement | null = null;
let scrollSaveTimer: number | null = null;

function flushCurrentScrollPosition() {
  if (scrollSaveTimer !== null) {
    window.clearTimeout(scrollSaveTimer);
    scrollSaveTimer = null;
  }
  if (activeScrollEl && scrollMemoryKey.value) {
    saveReaderScrollPosition(scrollMemoryKey.value, activeScrollEl.scrollTop, { persist: false });
  }
  scheduleFlushReaderScrollMemory();
}

function handleReaderScroll() {
  if (scrollSaveTimer !== null) return;
  scrollSaveTimer = window.setTimeout(() => {
    scrollSaveTimer = null;
    const key = scrollMemoryKey.value;
    const scroller = activeScrollEl;
    if (!key || !scroller) return;
    // 滚动期间只更新内存 Map，避免在阅读滑动时触发同步 sessionStorage 写盘导致卡顿。
    saveReaderScrollPosition(key, scroller.scrollTop, { persist: false });
  }, 350);
}

function bindReaderScroller() {
  const nextScroller = shellEl.value?.querySelector<HTMLElement>('.pc-reader-content') ?? null;
  if (nextScroller === activeScrollEl) return;
  if (activeScrollEl) {
    activeScrollEl.removeEventListener('scroll', handleReaderScroll);
  }
  activeScrollEl = nextScroller;
  if (activeScrollEl) {
    activeScrollEl.addEventListener('scroll', handleReaderScroll, { passive: true });
  }
}

async function restoreOrResetReaderScroll() {
  await nextTick();
  bindReaderScroller();
  const scroller = activeScrollEl;
  if (!scroller) return;
  const saved = getReaderScrollPosition(scrollMemoryKey.value);
  scroller.scrollTop = saved > 0 ? saved : 0;
}

watch(
  [scrollMemoryKey, () => props.content, () => props.title],
  () => void restoreOrResetReaderScroll(),
);

const footerVisible = ref(false);
const effectiveFooterVisible = computed(() => props.footerAlwaysVisible || footerVisible.value);
const toolVisible = computed(
  () =>
    props.baguEnabled ||
    props.favoriteEnabled ||
    props.branchEnabled ||
    props.editEnabled ||
    props.simplifyEnabled ||
    Boolean(regexUsageKey.value) ||
    itemTransferAvailable.value ||
    Boolean(slots.actions),
);
const toolMenuOpen = ref(false);
const shellEl = ref<HTMLElement | null>(null);
const toolEl = ref<HTMLElement | null>(null);
const toolPosition = reactive({ x: -1, y: -1 });
const toolPositioned = ref(false);
const toolSnapping = ref(false);
const toolDockSide = ref<FloatBallDockSide>(settingsStore.settings.readerToolSide);
const toolIsMobileViewport = ref(isMobileFloatBallViewport());
const toolEdgeTucked = ref(false);
const toolDrag = reactive({ moved: false, offsetX: 0, offsetY: 0, pointerId: -1, startX: 0, startY: 0 });
let suppressToolClick = false;
let toolEdgeHideTimer: number | null = null;
let toolSnapTimer: number | null = null;
let toolResizeFrame: number | null = null;
let lastToolShellWidth = 0;
let lastToolShellHeight = 0;
const toolEdgeDockActive = computed(() =>
  shouldFloatBallEdgeDock(settingsStore.settings.floatBallEdgeDockMode, toolIsMobileViewport.value),
);
const toolPositionStyle = computed(() => ({
  left: `${Math.max(0, toolPosition.x)}px`,
  top: `${Math.max(0, toolPosition.y)}px`,
  visibility: toolPositioned.value ? ('visible' as const) : ('hidden' as const),
}));
const toolOpenLeft = computed(() => {
  if (toolEdgeDockActive.value) return toolDockSide.value === 'right';
  const shellWidth = toolEl.value?.parentElement?.clientWidth ?? 0;
  return shellWidth > 0 && toolPosition.x > shellWidth / 2;
});
const toolOpenUp = computed(() => {
  const shellHeight = toolEl.value?.parentElement?.clientHeight ?? 0;
  return shellHeight > 0 && toolPosition.y > shellHeight / 2;
});

const readerTap = {
  pointerId: -1,
  startX: 0,
  startY: 0,
  startedAt: 0,
  moved: false,
  selectionActive: false,
};

const interactiveTargetSelector = [
  'a',
  'button',
  'input',
  'textarea',
  'select',
  'label',
  'summary',
  'audio',
  'video',
  'iframe',
  '[contenteditable="true"]',
  '[role="button"]',
].join(',');

function hasTextSelection() {
  const selection = window.getSelection();
  if (!selection?.toString().trim()) return false;
  const shell = shellEl.value;
  if (!shell) return true;
  const anchor = selection.anchorNode;
  const focus = selection.focusNode;
  return Boolean((anchor && shell.contains(anchor)) || (focus && shell.contains(focus)));
}

function resetReaderTap() {
  readerTap.pointerId = -1;
  readerTap.moved = false;
  readerTap.selectionActive = false;
}

function startReaderTap(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return;
  const target = event.target;
  if (target instanceof Element && target.closest(interactiveTargetSelector)) return;

  readerTap.pointerId = event.pointerId;
  readerTap.startX = event.clientX;
  readerTap.startY = event.clientY;
  readerTap.startedAt = performance.now();
  readerTap.moved = false;
  readerTap.selectionActive = hasTextSelection();
}

function trackReaderTap(event: PointerEvent) {
  if (event.pointerId !== readerTap.pointerId || readerTap.moved) return;
  if (Math.hypot(event.clientX - readerTap.startX, event.clientY - readerTap.startY) > 10) {
    readerTap.moved = true;
    hideFooter();
  }
}

function handleReaderTouchMove() {
  // 轻点屏幕时的微小抖动（未超出点击位移容差）不提前隐藏底栏；真正拖动时立即隐藏。
  if (readerTap.pointerId !== -1 && !readerTap.moved) return;
  hideFooter();
}

function finishReaderTap(event: PointerEvent) {
  if (event.pointerId !== readerTap.pointerId) return;

  const shell = event.currentTarget as HTMLElement;
  const rect = shell.getBoundingClientRect();
  const elapsed = performance.now() - readerTap.startedAt;
  const viewportHeight = window.innerHeight || rect.bottom;
  const visibleTop = Math.max(rect.top, 0);
  const visibleBottom = Math.min(rect.bottom, viewportHeight);
  const visibleHeight = visibleBottom - visibleTop;
  const relativeY = visibleHeight > 0 ? (event.clientY - visibleTop) / visibleHeight : -1;
  const shouldToggle =
    !readerTap.moved &&
    !readerTap.selectionActive &&
    !hasTextSelection() &&
    elapsed <= 500 &&
    relativeY >= 0.2 &&
    relativeY <= 0.8;

  resetReaderTap();
  if (shouldToggle && !props.footerAlwaysVisible) footerVisible.value = !footerVisible.value;
}

function hideFooter() {
  if (props.footerAlwaysVisible) return;
  footerVisible.value = false;
}

function toggleFooter() {
  if (props.footerAlwaysVisible) return;
  footerVisible.value = !footerVisible.value;
}

function runFooterAction(event: 'bottom' | 'catalog' | 'next' | 'previous' | 'top') {
  switch (event) {
    case 'bottom':
      emit('bottom');
      if (!currentInstance?.vnode.props?.onBottom) {
        void scrollContentToBottom();
      }
      break;
    case 'catalog':
      // 打开目录只弹窗，不改变阅读位置；选中条目后正文变化会由 content watch 归零。
      emit('catalog');
      break;
    case 'next':
      flushCurrentScrollPosition();
      emit('next');
      break;
    case 'previous':
      flushCurrentScrollPosition();
      emit('previous');
      break;
    case 'top':
      clearReaderScrollPosition(scrollMemoryKey.value);
      emit('top');
      void scrollContentToTop();
      break;
  }
}

async function scrollContentToTop() {
  await nextTick();
  const scroller = shellEl.value?.querySelector<HTMLElement>('.pc-reader-content');
  if (scroller) scroller.scrollTop = 0;
}

async function scrollContentToBottom() {
  await nextTick();
  const scroller = shellEl.value?.querySelector<HTMLElement>('.pc-reader-content');
  scroller?.scrollTo({ behavior: 'smooth', top: scroller.scrollHeight });
}

function clearToolEdgeHideTimer() {
  if (toolEdgeHideTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(toolEdgeHideTimer);
  }
  toolEdgeHideTimer = null;
}

function clearToolSnapTimer() {
  if (toolSnapTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(toolSnapTimer);
  }
  toolSnapTimer = null;
  toolSnapping.value = false;
}

function scheduleToolEdgeTuck() {
  clearToolEdgeHideTimer();
  if (typeof window === 'undefined') return;
  if (!toolEdgeDockActive.value || !toolVisible.value || toolDrag.moved || toolMenuOpen.value) {
    toolEdgeTucked.value = false;
    return;
  }
  toolEdgeHideTimer = window.setTimeout(() => {
    toolEdgeHideTimer = null;
    if (
      toolEdgeDockActive.value &&
      toolVisible.value &&
      !toolDrag.moved &&
      !toolMenuOpen.value &&
      toolDrag.pointerId === -1
    ) {
      toolEdgeTucked.value = true;
    }
  }, FLOAT_BALL_EDGE_HIDE_DELAY_MS);
}

function syncToolPositionFromSettings(options?: {
  containerWidth?: number;
  containerHeight?: number;
  force?: boolean;
  refreshViewport?: boolean;
}) {
  const shell = shellEl.value;
  if (!shell || shell.clientWidth <= 0 || shell.clientHeight <= 0) return;
  const containerWidth = Math.round(options?.containerWidth ?? shell.clientWidth);
  const containerHeight = Math.round(options?.containerHeight ?? shell.clientHeight);
  if (containerWidth <= 0 || containerHeight <= 0) return;
  if (
    !options?.force &&
    toolPositioned.value &&
    containerWidth === lastToolShellWidth &&
    containerHeight === lastToolShellHeight
  ) {
    return;
  }
  const widthChanged = containerWidth !== lastToolShellWidth;
  lastToolShellWidth = containerWidth;
  lastToolShellHeight = containerHeight;
  if (options?.refreshViewport || widthChanged || !toolPositioned.value) {
    toolIsMobileViewport.value = isMobileFloatBallViewport();
  }
  const resolved = resolveReaderToolPosition({
    containerWidth,
    containerHeight,
    toolWidth: 36,
    toolHeight: 36,
    side: settingsStore.settings.readerToolSide,
    xRatio: settingsStore.settings.readerToolXRatio,
    yRatio: settingsStore.settings.readerToolYRatio,
    edgeDockActive: toolEdgeDockActive.value,
  });
  if (!resolved) return;
  if (toolPosition.x !== resolved.x) toolPosition.x = resolved.x;
  if (toolPosition.y !== resolved.y) toolPosition.y = resolved.y;
  if (toolDockSide.value !== resolved.side) toolDockSide.value = resolved.side;
  toolPositioned.value = true;
  if (!toolEdgeDockActive.value || toolMenuOpen.value) {
    clearToolEdgeHideTimer();
    toolEdgeTucked.value = false;
  } else if (!toolEdgeTucked.value && toolEdgeHideTimer === null) {
    scheduleToolEdgeTuck();
  }
}

function applyToolDragPosition(nextX: number, nextY: number, snapToEdge = false) {
  const shell = shellEl.value;
  if (!shell || shell.clientWidth <= 0 || shell.clientHeight <= 0) return null;
  const tool = toolEl.value;
  const toolWidth = tool?.offsetWidth || 36;
  const toolHeight = tool?.offsetHeight || 36;
  const clamped = clampReaderToolDragPosition({
    x: nextX,
    y: nextY,
    containerWidth: shell.clientWidth,
    containerHeight: shell.clientHeight,
    toolWidth,
    toolHeight,
    edgeDockActive: toolEdgeDockActive.value,
    snapToEdge,
  });
  if (!clamped) return null;
  toolPosition.x = clamped.x;
  toolPosition.y = clamped.y;
  toolDockSide.value = clamped.side;
  toolPositioned.value = true;
  return clamped;
}

function startToolDrag(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return;
  const shell = shellEl.value;
  if (!shell || shell.clientWidth <= 0 || shell.clientHeight <= 0) return;
  clearToolEdgeHideTimer();
  toolEdgeTucked.value = false;
  const rect = shell.getBoundingClientRect();
  toolDrag.pointerId = event.pointerId;
  toolDrag.startX = event.clientX;
  toolDrag.startY = event.clientY;
  toolDrag.offsetX = event.clientX - rect.left - toolPosition.x;
  toolDrag.offsetY = event.clientY - rect.top - toolPosition.y;
  toolDrag.moved = false;
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
}

function moveToolDrag(event: PointerEvent) {
  if (event.pointerId !== toolDrag.pointerId) return;
  if (!toolDrag.moved && Math.hypot(event.clientX - toolDrag.startX, event.clientY - toolDrag.startY) > 6) {
    toolDrag.moved = true;
    toolMenuOpen.value = false;
    clearToolEdgeHideTimer();
    toolEdgeTucked.value = false;
  }
  if (!toolDrag.moved) return;
  const rect = shellEl.value?.getBoundingClientRect();
  if (!rect) return;
  applyToolDragPosition(event.clientX - rect.left - toolDrag.offsetX, event.clientY - rect.top - toolDrag.offsetY, false);
}

function finishToolDrag(event?: PointerEvent) {
  if (event && event.pointerId !== toolDrag.pointerId) return;
  const moved = toolDrag.moved;
  if (event) (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
  toolDrag.pointerId = -1;
  toolDrag.moved = false;
  if (moved) {
    if (toolEdgeDockActive.value) {
      clearToolSnapTimer();
      toolSnapping.value = true;
      toolSnapTimer = window.setTimeout(() => {
        toolSnapTimer = null;
        toolSnapping.value = false;
      }, 260);
    }
    const snapped = applyToolDragPosition(toolPosition.x, toolPosition.y, toolEdgeDockActive.value);
    if (snapped) {
      settingsStore.setReaderToolPosition(snapped.side, snapped.xRatio, snapped.yRatio);
    }
    suppressToolClick = true;
    window.setTimeout(() => {
      suppressToolClick = false;
    });
  }
  scheduleToolEdgeTuck();
}

function toggleToolMenu() {
  if (suppressToolClick) {
    suppressToolClick = false;
    return;
  }
  toolMenuOpen.value = !toolMenuOpen.value;
}

watch(toolMenuOpen, open => {
  if (open) {
    clearToolEdgeHideTimer();
    toolEdgeTucked.value = false;
  } else {
    scheduleToolEdgeTuck();
  }
});

watch(
  () => [
    settingsStore.settings.floatBallEdgeDockMode,
    settingsStore.settings.readerToolSide,
    settingsStore.settings.readerToolXRatio,
    settingsStore.settings.readerToolYRatio,
  ],
  () => {
    if (!toolDrag.moved) syncToolPositionFromSettings({ force: true, refreshViewport: true });
  },
);

function runToolAction(event: 'bagu' | 'branch' | 'edit' | 'favorite') {
  switch (event) {
    case 'bagu':
      emit('bagu');
      break;
    case 'branch':
      emit('branch');
      break;
    case 'edit':
      emit('edit');
      break;
    case 'favorite':
      emit('favorite');
      break;
  }
}

function formatUpdatedAt(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return '今天';
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

async function toggleSimplified() {
  if (simplified.value) {
    simplified.value = false;
    return;
  }
  simplifying.value = true;
  try {
    simplifyText.value = (await loadChineseConverter()).toSimplified;
    simplified.value = true;
  } catch (error) {
    toastr.error(`繁简转换加载失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    simplifying.value = false;
  }
}

let toolResizeObserver: ResizeObserver | null = null;
function scheduleToolResizeSync(width?: number, height?: number, refreshViewport = false) {
  if (toolDrag.moved || typeof window === 'undefined') return;
  if (toolResizeFrame !== null) window.cancelAnimationFrame(toolResizeFrame);
  toolResizeFrame = window.requestAnimationFrame(() => {
    toolResizeFrame = null;
    if (!toolDrag.moved) {
      syncToolPositionFromSettings({
        containerWidth: width,
        containerHeight: height,
        refreshViewport,
      });
    }
  });
}
function handleViewportResize() {
  scheduleToolResizeSync(undefined, undefined, true);
}
onMounted(() => {
  nextTick(() => {
    syncToolPositionFromSettings({ force: true, refreshViewport: true });
    void restoreOrResetReaderScroll();
  });
  if (typeof ResizeObserver === 'function' && shellEl.value) {
    toolResizeObserver = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      scheduleToolResizeSync(rect.width, rect.height, false);
    });
    toolResizeObserver.observe(shellEl.value);
  }
  window.addEventListener('resize', handleViewportResize, { passive: true });
  window.addEventListener('orientationchange', handleViewportResize, { passive: true });
});

onBeforeUnmount(() => {
  clearToolEdgeHideTimer();
  clearToolSnapTimer();
  if (toolResizeFrame !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(toolResizeFrame);
    toolResizeFrame = null;
  }
  flushCurrentScrollPosition();
  if (activeScrollEl) {
    activeScrollEl.removeEventListener('scroll', handleReaderScroll);
    activeScrollEl = null;
  }
  toolResizeObserver?.disconnect();
  window.removeEventListener('resize', handleViewportResize);
  window.removeEventListener('orientationchange', handleViewportResize);
});

defineExpose({ hideFooter, toggleFooter });
</script>

<style scoped>
.pc-reader-detail-shell {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.pc-reader-context-bar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  padding: 4px 6px;
  border-bottom: 1px solid var(--pc-border);
  background: color-mix(in srgb, var(--pc-surface) 62%, transparent 38%);
}

.pc-reader-context-meta {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 0;
  overflow: hidden;
  color: var(--pc-muted);
  font-size: 12px;
  white-space: nowrap;
}

.pc-reader-context-meta > * {
  overflow: hidden;
  text-overflow: ellipsis;
}

.pc-reader-context-meta > * + *::before {
  margin: 0 6px;
  content: '\00b7';
}

.pc-reader-context-bar :deep(.pc-version-navigator) {
  flex: 0 0 auto;
}

.pc-reader-version-controls {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
}

.pc-reader-detail-card {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

.pc-reader-custom-content {
  flex: 1 1 auto;
  margin: 8px 0 0;
  min-height: 0;
  padding: 10px 0 64px;
  border-radius: 0;
  background: transparent;
  color: var(--pc-reader-text, var(--pc-text));
  font-family: var(--pc-reader-font-family);
  overflow: auto;
}

.pc-reader-custom-content > .pc-reader-document-head {
  margin: 0 0 18px;
}

.pc-reader-custom-content > .pc-reader-document-head h1 {
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--pc-reader-text, var(--pc-text));
  font-family: inherit;
  font-size: 24px;
  line-height: 1.3;
}

.pc-reader-source-label {
  display: block;
  margin-top: 8px;
  color: var(--pc-muted);
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.pc-reader-footer-layer {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 4;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.pc-reader-footer-popover {
  pointer-events: auto;
  width: 100%;
}

.pc-reader-footer-popover :deep(.pc-detail-footer) {
  border-radius: min(var(--pc-card-radius), 8px) min(var(--pc-card-radius), 8px) 0 0;
}

.pc-reader-detail-shell :deep(.pc-reader-content) {
  padding-inline: var(--pc-reader-side-padding, 0px);
  padding-bottom: 64px;
}

.pc-reader-tool {
  position: absolute;
  z-index: 7;
  width: 36px;
  height: 36px;
  contain: layout style;
}

.pc-reader-tool.snapping {
  transition:
    left 0.24s cubic-bezier(0.22, 1, 0.36, 1),
    top 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}

.pc-reader-tool.dragging {
  transition: none;
}

.pc-reader-tool-trigger {
  width: 32px;
  height: 32px;
  margin: 2px;
  border: 1px solid var(--pc-theme-accent);
  background: var(--pc-form-control-popup-bg);
  color: var(--pc-form-control-text);
  box-shadow:
    0 0 0 2px var(--pc-form-control-popup-bg),
    0 7px 20px color-mix(in srgb, var(--pc-text) 26%, transparent 74%);
  touch-action: none;
  font-size: 13px;
  transform: translate3d(0, 0, 0);
  will-change: transform, opacity;
  transition:
    transform 0.24s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.24s ease;
}

.pc-reader-tool.is-edge-tucked.dock-right .pc-reader-tool-trigger {
  transform: translate3d(46%, 0, 0);
  opacity: 0.62;
}

.pc-reader-tool.is-edge-tucked.dock-left .pc-reader-tool-trigger {
  transform: translate3d(-46%, 0, 0);
  opacity: 0.62;
}

.pc-reader-tool.is-edge-tucked.dock-right .pc-reader-tool-trigger:hover,
.pc-reader-tool.is-edge-tucked.dock-right .pc-reader-tool-trigger:focus-visible {
  transform: translate3d(12%, 0, 0);
  opacity: 0.92;
}

.pc-reader-tool.is-edge-tucked.dock-left .pc-reader-tool-trigger:hover,
.pc-reader-tool.is-edge-tucked.dock-left .pc-reader-tool-trigger:focus-visible {
  transform: translate3d(-12%, 0, 0);
  opacity: 0.92;
}

.pc-reader-tool.dragging .pc-reader-tool-trigger {
  cursor: grabbing;
  opacity: 0.82;
  transition: none;
}

.pc-reader-tool-menu {
  position: absolute;
  top: calc(100% + 7px);
  left: 6px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
  width: 230px;
  max-height: 420px;
  padding: 6px;
  overflow: auto;
  border: 1px solid color-mix(in srgb, var(--pc-form-control-text) 20%, var(--pc-form-control-popup-bg) 80%);
  border-radius: var(--pc-control-radius);
  background: var(--pc-form-control-popup-bg);
  color: var(--pc-form-control-text);
  box-shadow: 0 10px 28px color-mix(in srgb, var(--pc-text) 28%, transparent 72%);
}

.pc-reader-tool-menu.open-left {
  right: 6px;
  left: auto;
}

.pc-reader-tool-menu.open-up {
  top: auto;
  bottom: calc(100% + 7px);
}

/* ui-reuse-allow: UI-READER-TOOLS-001 popup commands use compact full-width menu rows. */
.pc-reader-tool-menu > .pc-soft-btn,
.pc-reader-tool-menu :deep(.pc-soft-btn),
.pc-reader-tool-menu :deep(.pc-primary-btn) {
  justify-content: center;
  width: 100%;
  min-width: 0;
  min-height: 28px;
  padding-inline: 6px;
  border: 1px solid color-mix(in srgb, var(--pc-form-control-text) 14%, var(--pc-form-control-popup-bg) 86%);
  background: color-mix(in srgb, var(--pc-form-control-text) 10%, var(--pc-form-control-popup-bg) 90%);
  color: var(--pc-form-control-text);
  font-size: 12px;
  white-space: nowrap;
}

.pc-reader-tool-menu :deep(.pc-primary-btn) {
  border-color: var(--pc-theme-accent);
  background: var(--pc-theme-accent);
  color: var(--pc-primary-text);
}

.pc-reader-tool-menu :deep(.pc-soft-btn.active) {
  border-color: color-mix(in srgb, var(--pc-theme-accent) 52%, var(--pc-form-control-popup-bg) 48%);
  background: color-mix(in srgb, var(--pc-theme-accent) 22%, var(--pc-form-control-popup-bg) 78%);
  color: var(--pc-theme-accent);
}

.pc-reader-tool-menu :deep(.pc-soft-btn.danger) {
  color: var(--pc-danger);
}

.pc-reader-tool-menu :deep(.pc-soft-btn i),
.pc-reader-tool-menu :deep(.pc-primary-btn i) {
  flex: 0 0 16px;
  width: 16px;
  text-align: center;
}

.pc-reader-references {
  margin: 0 0 12px;
  border: 1px solid var(--pc-border);
  border-radius: var(--pc-control-radius);
  background: color-mix(in srgb, var(--pc-surface-strong) 78%, transparent 22%);
}

.pc-reader-references-summary {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  color: var(--pc-muted);
  cursor: pointer;
  font-size: 12px;
  list-style: none;
  user-select: none;
}

.pc-reader-references-summary::-webkit-details-marker {
  display: none;
}

.pc-reader-references-caret {
  margin-left: auto;
  font-size: 11px;
  transition: transform 0.16s ease;
}

.pc-reader-references[open] .pc-reader-references-caret {
  transform: rotate(180deg);
}

.pc-reader-references-list {
  display: grid;
  gap: 4px;
  padding: 0 8px 8px;
  border-top: 1px solid var(--pc-border);
  padding-top: 6px;
}

.pc-reader-reference-item {
  display: flex;
  width: 100%;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: calc(var(--pc-control-radius) - 2px);
  background: transparent;
  color: var(--pc-text);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.pc-reader-reference-item:hover:not(.unavailable) {
  border-color: var(--pc-border);
  background: var(--pc-surface-strong);
}

.pc-reader-reference-item.unavailable {
  cursor: default;
  opacity: 0.68;
}

.pc-reader-reference-copy {
  display: grid;
  min-width: 0;
  gap: 2px;
}

.pc-reader-reference-copy strong {
  overflow: hidden;
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pc-reader-reference-copy small {
  overflow: hidden;
  color: var(--pc-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pc-reader-reference-item > i {
  flex: 0 0 auto;
  color: var(--pc-muted);
  font-size: 11px;
}

.pc-reader-reference-status {
  flex: 0 0 auto;
  color: var(--pc-muted);
  font-size: 11px;
}
</style>
