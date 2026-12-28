<template>
  <section ref="pickerRoot" class="pc-reference-picker">
    <button
      class="pc-reference-toggle"
      type="button"
      :disabled="disabled"
      :aria-expanded="open"
      @click="openSheet()"
    >
      <span class="pc-reference-toggle-label">
        <i class="fa-solid fa-link"></i>
        <span>{{ toggleLabel || (insertMode ? t`插入引用内容` : t`引用内容`) }}</span>
      </span>
      <span class="pc-reference-toggle-meta">
        <template v-if="insertMode">{{ t`选择` }}</template>
        <template v-else-if="modelValue.length">{{ t`已选 ${modelValue.length} 项` }}</template>
        <template v-else>{{ t`未选` }}</template>
      </span>
      <i class="fa-solid fa-chevron-right pc-reference-toggle-chevron"></i>
    </button>

    <div v-if="!insertMode && modelValue.length" class="pc-reference-inline-selected">
      <div class="pc-reference-chip-list">
        <div
          v-for="item in modelValue"
          :key="item.id"
          class="pc-reference-chip"
          :class="{ active: inlineEditingId === item.id, unavailable: item.unavailable }"
        >
          <button
            class="pc-reference-chip-main"
            type="button"
            :disabled="disabled"
            :title="compactSelected ? formatSelectedReferenceTitle(item) : t`点击查看或修改本次引用正文`"
            @click="toggleInlineEdit(item.id)"
          >
            <i v-if="item.unavailable" class="fa-solid fa-triangle-exclamation"></i>
            <span class="pc-reference-chip-title">{{ formatSelectedReferenceTitle(item) }}</span>
            <small v-if="floorBadge(item)" class="pc-reference-chip-floor">{{ floorBadge(item) }}</small>
          </button>
          <button
            class="pc-reference-chip-remove"
            type="button"
            :disabled="disabled"
            :title="t`移除引用`"
            :aria-label="t`移除引用`"
            @click="removeItem(item.id)"
          >
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>
      </div>

      <div v-if="inlineEditingItem && !compactSelected" class="pc-reference-inline-editor">
        <div class="pc-reference-inline-editor-head">
          <div>
            <strong>{{ formatSelectedReferenceTitle(inlineEditingItem) }}</strong>
            <small>{{ inlineEditingItem.sourcePath.join(' / ') }}</small>
          </div>
          <button
            class="pc-reference-inline-close"
            type="button"
            @click="inlineEditingId = ''"
          >
            {{ t`收起` }}
          </button>
        </div>
        <textarea
          ref="inlineEditorEl"
          v-autogrow="{ minHeight: 72, maxHeight: 200 }"
          :value="inlineEditingItem.content"
          class="pc-reference-area"
          :disabled="disabled"
          :placeholder="t`本次引用文本`"
          @input="handleAreaInput(inlineEditingItem.id, $event)"
        ></textarea>
      </div>

      <slot name="actions"></slot>
    </div>

    <div v-else-if="insertMode" class="pc-reference-insert-slot">
      <slot name="actions"></slot>
    </div>

    <Teleport :to="teleportTarget || 'body'" :disabled="!teleportTarget">
      <div
        v-if="open"
        class="pc-modal-backdrop pc-reference-sheet-backdrop"
        role="presentation"
        @click.self="closeSheet"
      >
        <section
          ref="sheetDialog"
          class="pc-modal-dialog pc-reference-sheet"
          role="dialog"
          aria-modal="true"
          tabindex="-1"
          :aria-label="toggleLabel || (insertMode ? t`插入引用内容` : t`选择引用内容`)"
        >
          <header class="pc-reference-sheet-head">
            <div class="pc-reference-sheet-title-row">
              <strong>{{ toggleLabel || (insertMode ? t`插入引用内容` : t`选择引用内容`) }}</strong>
              <div class="pc-reference-sheet-head-actions">
                <button
                  class="pc-icon-btn"
                  type="button"
                  :title="t`刷新引用`"
                  :aria-label="t`刷新引用`"
                  @click="refreshReferences"
                >
                  <i class="fa-solid fa-rotate"></i>
                </button>
                <button
                  class="pc-icon-btn"
                  type="button"
                  :title="t`关闭`"
                  :aria-label="t`关闭`"
                  @click="closeSheet"
                >
                  <i class="fa-solid fa-xmark"></i>
                </button>
              </div>
            </div>

            <label v-if="activeTab !== SELECTED_TAB" class="pc-search-field">
              <i class="fa-solid fa-magnifying-glass"></i>
              <input v-model="query" type="search" :placeholder="t`搜索标题或正文关键词`" />
              <button
                v-if="query"
                class="pc-icon-btn"
                type="button"
                :title="t`清空搜索`"
                :aria-label="t`清空搜索`"
                @click="query = ''"
              >
                <i class="fa-solid fa-xmark"></i>
              </button>
            </label>

            <div class="pc-reference-tabs" role="tablist" :aria-label="t`引用分类`">
              <button
                type="button"
                role="tab"
                class="pc-reference-tab"
                :class="{ active: activeTab === ALL_TAB }"
                :aria-selected="activeTab === ALL_TAB"
                @click="activeTab = ALL_TAB"
              >
                <span>{{ t`全部` }}</span>
                <small>{{ totalVisibleCount }}</small>
              </button>
              <button
                v-for="root in rootTabs"
                :key="root.id"
                type="button"
                role="tab"
                class="pc-reference-tab"
                :class="{ active: activeTab === root.id }"
                :aria-selected="activeTab === root.id"
                @click="activeTab = root.id"
              >
                <span>{{ root.label }}</span>
                <small>{{ root.count }}</small>
              </button>
              <button
                v-if="!insertMode && modelValue.length"
                type="button"
                role="tab"
                class="pc-reference-tab selected-tab"
                :class="{ active: activeTab === SELECTED_TAB }"
                :aria-selected="activeTab === SELECTED_TAB"
                @click="activeTab = SELECTED_TAB"
              >
                <span>{{ t`已选` }}</span>
                <small>{{ modelValue.length }}</small>
              </button>
            </div>
          </header>

          <div ref="sheetBody" class="pc-reference-sheet-body">
            <div v-if="referenceCatalog.warnings.length" class="pc-reference-warning" role="status">
              <div>
                <strong>{{ t`部分引用来源不可用` }}</strong>
                <p v-for="warning in referenceCatalog.warnings" :key="warning">{{ warning }}</p>
              </div>
              <button
                class="pc-icon-btn"
                type="button"
                :title="t`刷新引用`"
                :aria-label="t`刷新引用`"
                @click="refreshReferences"
              >
                <i class="fa-solid fa-rotate"></i>
              </button>
            </div>

            <template v-if="activeTab === SELECTED_TAB && !insertMode">
              <div v-if="!modelValue.length" class="pc-reference-empty">
                {{ t`还没有选择任何引用` }}
              </div>
              <div v-else class="pc-reference-selected">
                <div class="pc-reference-head">
                  <strong>{{ t`已选 ${modelValue.length} 项` }}</strong>
                  <button
                    class="pc-reference-clear"
                    type="button"
                    :disabled="disabled"
                    @click="clearAllSelected"
                  >
                    {{ t`清空全部` }}
                  </button>
                </div>

                <div
                  class="pc-reference-selected-list"
                  :class="{
                    compact: compactSelected,
                    'drop-at-end': referenceDrag.isDragging && !referenceDrag.insertBeforeId,
                  }"
                >
                  <article
                    v-for="item in modelValue"
                    :key="item.id"
                    class="pc-reference-card"
                    :class="{
                      dragging: referenceDrag.isDragging && referenceDrag.itemId === item.id,
                      'drop-before': referenceDrag.isDragging && referenceDrag.insertBeforeId === item.id,
                    }"
                    :data-reference-id="item.id"
                  >
                    <div class="pc-reference-card-head">
                      <button
                        v-if="reorderable"
                        class="pc-reference-icon pc-reference-drag-handle"
                        type="button"
                        :disabled="disabled"
                        :title="t`拖拽排序`"
                        :aria-label="t`拖拽排序`"
                        @click.prevent
                        @pointerdown.stop="startReferenceDrag($event, item.id)"
                        @pointermove.stop="moveReferenceDrag"
                        @pointerup.stop="finishReferenceDrag"
                        @pointercancel.stop="cancelReferenceDrag"
                      >
                        <i class="fa-solid fa-grip-lines"></i>
                      </button>
                      <div>
                        <strong>{{ formatSelectedReferenceTitle(item) }}</strong>
                        <small>{{ item.sourcePath.join(' / ') }}</small>
                        <small v-if="item.unavailable" class="pc-reference-unavailable">
                          <i class="fa-solid fa-triangle-exclamation"></i>
                          {{ item.content.trim() ? t`原来源已删除，使用历史内容` : t`原来源已删除，本次生成不会包含此条` }}
                        </small>
                      </div>
                      <span
                        v-if="floorLabel && item.id === modelValue[modelValue.length - 1]?.id"
                        class="pc-reference-floor"
                        >{{ floorLabel }}</span
                      >
                      <button
                        v-if="!compactSelected"
                        class="pc-reference-icon"
                        type="button"
                        :disabled="disabled"
                        :title="sheetEditingId === item.id ? t`收起正文编辑` : t`编辑引用正文`"
                        :aria-label="sheetEditingId === item.id ? t`收起正文编辑` : t`编辑引用正文`"
                        @click="sheetEditingId = sheetEditingId === item.id ? '' : item.id"
                      >
                        <i :class="sheetEditingId === item.id ? 'fa-solid fa-chevron-up' : 'fa-solid fa-pen'"></i>
                      </button>
                      <button
                        class="pc-reference-icon"
                        type="button"
                        :disabled="disabled"
                        :title="t`移除引用`"
                        :aria-label="t`移除引用`"
                        @click="removeItem(item.id)"
                      >
                        <i class="fa-solid fa-xmark"></i>
                      </button>
                    </div>
                    <textarea
                      v-if="!compactSelected && sheetEditingId === item.id"
                      v-autogrow="{ minHeight: 72, maxHeight: 200 }"
                      :value="item.content"
                      class="pc-reference-area"
                      :disabled="disabled"
                      :placeholder="t`本次引用文本`"
                      @input="handleAreaInput(item.id, $event)"
                    ></textarea>
                  </article>
                </div>
              </div>
            </template>

            <template v-else>
              <div v-if="!visibleRootSections.length" class="pc-reference-empty">
                {{ query.trim() ? t`没有匹配的引用内容` : t`没有可引用的内容` }}
              </div>

              <div v-else class="pc-reference-sections">
                <section v-for="root in visibleRootSections" :key="root.id" class="pc-reference-section">
                  <div class="pc-reference-section-head">
                    <strong>{{ root.label }}</strong>
                    <small>{{ countReferenceLeaves(root) }}</small>
                    <button
                      v-if="!insertMode"
                      class="pc-reference-group-action"
                      type="button"
                      :disabled="disabled"
                      @click="toggleGroupSelection(root)"
                    >
                      {{ isGroupFullySelected(root) ? t`取消本类` : t`全选本类` }}
                    </button>
                  </div>
                  <div class="pc-reference-tree">
                    <template v-for="child in root.children" :key="child.id">
                      <ReferenceTreeNode
                        :disabled="disabled"
                        :insert-mode="insertMode"
                        :level="0"
                        :node="child"
                        :selected-ids="selectedIds"
                        @toggle-branch="toggleBranch"
                        @toggle-group="toggleGroupSelection"
                        @toggle-leaf="toggleLeaf"
                      />
                    </template>
                  </div>
                </section>
              </div>
            </template>
          </div>

          <footer class="pc-reference-sheet-footer">
            <button
              v-if="!insertMode"
              type="button"
              class="pc-reference-footer-summary"
              :class="{ active: activeTab === SELECTED_TAB }"
              :disabled="!modelValue.length && activeTab !== SELECTED_TAB"
              @click="activeTab = activeTab === SELECTED_TAB ? ALL_TAB : SELECTED_TAB"
            >
              <template v-if="activeTab === SELECTED_TAB">
                <i class="fa-solid fa-arrow-left"></i>
                <span>{{ t`继续选引用` }}</span>
              </template>
              <template v-else>
                <span>{{ modelValue.length ? t`查看已选 (${modelValue.length})` : t`未选择引用` }}</span>
              </template>
            </button>
            <span v-else class="pc-reference-footer-hint">{{ t`点击条目即可插入` }}</span>
            <button class="pc-primary-btn" type="button" @click="closeSheet">
              {{ insertMode ? t`关闭` : t`完成` }}
            </button>
          </footer>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import {
  collectBranchIds,
  collectReferenceLeaves,
  countReferenceLeaves,
  formatSelectedReferenceTitle,
  referencePreviewSnippet,
} from '@/components/referencePickerHelpers';
import { usePhoneModalLifecycle } from '@/composables/usePhoneModalLifecycle';
import {
  getRegisteredPhoneAppReferenceCatalog,
  getRegisteredPhoneBackupDomains,
  type PhoneReferenceTreeNode,
} from '@/core/appRegistry';
import { ensureChatDomainsLoadedForScope, getCurrentChatScopeKey } from '@/store/chatScoped';
import { usePhoneStore } from '@/store/phone';
import { syncTextareaAutoHeight, vAutogrow } from '@/util/autogrowTextarea';
import { referenceHasContent, type GenerationReferenceItem } from '@/util/references';
import { referenceText } from '@/util/referenceText';
import { defineComponent, h, type DefineComponent, type PropType } from 'vue';

const ALL_TAB = '__all__';
const SELECTED_TAB = '__selected__';

function floorBadge(item: GenerationReferenceItem) {
  if (typeof item.floorEnd === 'number' && Number.isFinite(item.floorEnd)) return String(item.floorEnd);
  const label = item.timeLabel?.trim() ?? '';
  const match = label.match(/^第\s*(\d+(?:\s*[-–~]\s*\d+)?)\s*(?:章|楼)/u);
  return match?.[1]?.replace(/\s+/gu, '') ?? '';
}

type ReferenceTreeNodeProps = {
  disabled: boolean;
  insertMode: boolean;
  level: number;
  node: PhoneReferenceTreeNode;
  selectedIds: Set<string>;
};

const ReferenceTreeNode = defineComponent({
  props: {
    disabled: { default: false, type: Boolean },
    insertMode: { default: false, type: Boolean },
    level: { required: true, type: Number },
    node: { required: true, type: Object as PropType<PhoneReferenceTreeNode> },
    selectedIds: { required: true, type: Object as PropType<Set<string>> },
  },
  emits: ['toggle-branch', 'toggle-group', 'toggle-leaf'],
  setup(props, { emit }) {
    return () => {
      const paddingLeft = `${Math.min(props.level, 3) * 10 + 10}px`;
      const node = props.node;
      if (node.kind === 'leaf') {
        const selected = props.selectedIds.has(node.item.id);
        const snippet = referencePreviewSnippet(node.item.content);
        const mainContent = h('span', { class: 'pc-reference-node-main' }, [
          h('span', { class: 'pc-reference-node-title' }, node.item.title),
          snippet ? h('span', { class: 'pc-reference-node-preview' }, snippet) : null,
        ]);
        const trailingFloor = floorBadge(node.item)
          ? h('small', { class: 'pc-reference-node-floor' }, floorBadge(node.item))
          : null;

        if (props.insertMode) {
          return h(
            'button',
            {
              class: ['pc-reference-node', 'leaf', 'insert'],
              disabled: props.disabled,
              onClick: () => emit('toggle-leaf', node.item),
              style: { paddingLeft },
              type: 'button',
            },
            [h('i', { class: 'fa-solid fa-plus' }), mainContent, trailingFloor],
          );
        }
        return h(
          'label',
          {
            class: ['pc-reference-node', 'leaf', { selected }],
            style: { paddingLeft },
          },
          [
            h('input', {
              class: 'pc-reference-checkbox',
              checked: selected,
              disabled: props.disabled,
              onChange: () => emit('toggle-leaf', node.item),
              type: 'checkbox',
            }),
            mainContent,
            trailingFloor,
          ],
        );
      }

      const branchLeaves = collectReferenceLeaves(node.children);
      const branchAllSelected = branchLeaves.length > 0 && branchLeaves.every(item => props.selectedIds.has(item.id));

      return h('div', { class: 'pc-reference-branch' }, [
        h('div', { class: 'pc-reference-branch-row', style: { paddingLeft } }, [
          h(
            'button',
            {
              class: 'pc-reference-node branch',
              disabled: props.disabled,
              onClick: () => emit('toggle-branch', node.id),
              type: 'button',
            },
            [
              h('i', {
                class: expanded.value.has(node.id) ? 'fa-solid fa-chevron-down' : 'fa-solid fa-chevron-right',
              }),
              h('span', { class: 'pc-reference-node-title' }, node.label),
              h('small', countReferenceLeaves(node)),
            ],
          ),
          !props.insertMode && branchLeaves.length
            ? h(
                'button',
                {
                  class: 'pc-reference-group-action',
                  disabled: props.disabled,
                  onClick: () => emit('toggle-group', node),
                  type: 'button',
                },
                branchAllSelected ? '取消' : '全选',
              )
            : null,
        ]),
        expanded.value.has(node.id)
          ? node.children.map(child =>
              h(ReferenceTreeNode, {
                disabled: props.disabled,
                insertMode: props.insertMode,
                key: child.id,
                level: props.level + 1,
                node: child,
                selectedIds: props.selectedIds,
                onToggleBranch: (id: string) => emit('toggle-branch', id),
                onToggleGroup: (branch: PhoneReferenceTreeNode) => emit('toggle-group', branch),
                onToggleLeaf: (item: GenerationReferenceItem) => emit('toggle-leaf', item),
              }),
            )
          : null,
      ]);
    };
  },
}) as DefineComponent<ReferenceTreeNodeProps>;

const props = withDefaults(
  defineProps<{
    compactSelected?: boolean;
    disabled?: boolean;
    excludedRootIds?: string[];
    floorLabel?: string;
    insertMode?: boolean;
    modelValue: GenerationReferenceItem[];
    preferredRootIds?: string[];
    reorderable?: boolean;
    toggleLabel?: string;
  }>(),
  {
    compactSelected: false,
    disabled: false,
    excludedRootIds: () => [],
    floorLabel: '',
    insertMode: false,
    preferredRootIds: () => [],
    reorderable: false,
    toggleLabel: '',
  },
);

const emit = defineEmits<{
  insert: [value: GenerationReferenceItem];
  'update:modelValue': [value: GenerationReferenceItem[]];
}>();

const open = ref(false);
const activeTab = ref(ALL_TAB);
const inlineEditingId = ref('');
const sheetEditingId = ref('');
const pickerRoot = ref<HTMLElement | null>(null);
const sheetDialog = ref<HTMLElement | null>(null);
const sheetBody = ref<HTMLElement | null>(null);
const inlineEditorEl = ref<HTMLTextAreaElement | null>(null);
const query = ref('');
const expanded = ref(new Set<string>());
const referenceDrag = reactive({
  insertBeforeId: '',
  isDragging: false,
  itemId: '',
  pointerId: -1,
  startY: 0,
});
const referenceRevision = ref(0);

const teleportTarget = computed(() => {
  void open.value;
  if (typeof document === 'undefined') return null;
  return document.querySelector('#tavern-phone-root .pc-phone-shell') ? '#tavern-phone-root .pc-phone-shell' : null;
});

const selectedIds = computed(() => new Set(props.modelValue.map(item => item.id)));
const inlineEditingItem = computed(() => props.modelValue.find(item => item.id === inlineEditingId.value) ?? null);

const referenceCatalog = computed(() => {
  void referenceRevision.value;
  return getRegisteredPhoneAppReferenceCatalog();
});

function pruneReferenceTree(nodes: PhoneReferenceTreeNode[]): PhoneReferenceTreeNode[] {
  const pruned: PhoneReferenceTreeNode[] = [];
  for (const node of nodes) {
    if (node.kind === 'leaf') {
      if (referenceHasContent(node.item)) pruned.push(node);
      continue;
    }
    const children = pruneReferenceTree(node.children);
    if (children.length) pruned.push({ ...node, children });
  }
  return pruned;
}

const tree = computed(() => {
  const preferredOrder = new Map(props.preferredRootIds.map((id, index) => [id, index]));
  return pruneReferenceTree(referenceCatalog.value.nodes)
    .filter(item => !props.excludedRootIds.includes(item.id))
    .sort((left, right) => {
      const leftOrder = preferredOrder.get(left.id) ?? Number.MAX_SAFE_INTEGER;
      const rightOrder = preferredOrder.get(right.id) ?? Number.MAX_SAFE_INTEGER;
      return leftOrder - rightOrder;
    });
});

function filterNode(node: PhoneReferenceTreeNode, normalizedQuery: string): PhoneReferenceTreeNode | null {
  if (!normalizedQuery) return node;
  if (node.kind === 'leaf') {
    const haystack = [node.item.title, node.item.sourcePath.join(' '), node.item.content].join(' ').toLowerCase();
    return haystack.includes(normalizedQuery) ? node : null;
  }

  const children = node.children
    .map(child => filterNode(child, normalizedQuery))
    .filter((child): child is PhoneReferenceTreeNode => Boolean(child));
  if (children.length || node.label.toLowerCase().includes(normalizedQuery)) {
    return {
      ...node,
      children: children.length ? children : node.children,
    };
  }
  return null;
}

const filteredTree = computed(() => {
  const normalizedQuery = query.value.trim().toLowerCase();
  return tree.value
    .map(node => filterNode(node, normalizedQuery))
    .filter((node): node is PhoneReferenceTreeNode => Boolean(node));
});

const rootBranches = computed(() =>
  filteredTree.value.map(node =>
    node.kind === 'branch'
      ? node
      : ({
          children: [node],
          id: `root:${node.id}`,
          kind: 'branch',
          label: node.item.sourcePath[0] || node.item.title,
        } satisfies PhoneReferenceTreeNode),
  ),
);

const rootTabs = computed(() =>
  rootBranches.value.map(root => ({
    count: countReferenceLeaves(root),
    id: root.id,
    label: root.label,
  })),
);

const totalVisibleCount = computed(() => rootTabs.value.reduce((sum, item) => sum + item.count, 0));

const visibleRootSections = computed(() => {
  if (activeTab.value === ALL_TAB || activeTab.value === SELECTED_TAB) return rootBranches.value;
  return rootBranches.value.filter(root => root.id === activeTab.value);
});

function openSheet(initialTab?: string) {
  if (props.disabled) return;
  refreshReferences();
  activeTab.value = initialTab || ALL_TAB;
  sheetEditingId.value = '';
  open.value = true;
  if (!expanded.value.size) {
    const subBranchIds = rootBranches.value.flatMap(root =>
      root.children.filter(child => child.kind === 'branch').map(child => child.id),
    );
    expanded.value = new Set(subBranchIds);
  }
}

function closeSheet() {
  open.value = false;
  sheetEditingId.value = '';
  query.value = '';
}

usePhoneModalLifecycle({
  dialogRef: sheetDialog,
  isOpen: () => open.value,
  onClose: closeSheet,
});

function toggleInlineEdit(itemId: string) {
  if (props.compactSelected) {
    openSheet(SELECTED_TAB);
    return;
  }
  inlineEditingId.value = inlineEditingId.value === itemId ? '' : itemId;
}

const phone = usePhoneStore();

function reconcileUnavailableSelections() {
  if (props.insertMode || !props.modelValue.some(item => item.unavailable)) return;
  const availableById = new Map<string, GenerationReferenceItem>();
  collectReferenceLeaves(referenceCatalog.value.nodes).forEach(item => {
    availableById.set(item.id, item);
  });
  let changed = false;
  const next = props.modelValue.map(item => {
    if (!item.unavailable) return item;
    const live = availableById.get(item.id);
    if (!live) return item;
    changed = true;
    return {
      ...live,
      sourcePath: [...live.sourcePath],
      unavailable: false,
    };
  });
  if (changed) emit('update:modelValue', next);
}

async function hydrateReferenceDomains() {
  const fields = getRegisteredPhoneBackupDomains()
    .filter(domain => domain.scope === 'chat' && domain.field)
    .map(domain => domain.field!);
  if (!fields.length) return;
  const targetScope = phone.viewingScopeKey || getCurrentChatScopeKey();
  const loadedAny = await ensureChatDomainsLoadedForScope(fields, targetScope);
  if (!loadedAny) return;
  referenceRevision.value += 1;
  reconcileUnavailableSelections();
  if (open.value && !expanded.value.size) {
    const subBranchIds = rootBranches.value.flatMap(root =>
      root.children.filter(child => child.kind === 'branch').map(child => child.id),
    );
    expanded.value = new Set(subBranchIds);
  }
}

function refreshReferences() {
  referenceRevision.value += 1;
  void hydrateReferenceDomains();
}

onMounted(() => {
  if (props.modelValue.some(item => item.unavailable)) {
    void hydrateReferenceDomains();
  }
});

watch(inlineEditingItem, async item => {
  if (!item) return;
  await nextTick();
  syncTextareaAutoHeight(inlineEditorEl.value, { minHeight: 72, maxHeight: 200 });
});

watch(
  () => props.modelValue,
  nextItems => {
    const validIds = new Set(nextItems.map(item => item.id));
    if (inlineEditingId.value && !validIds.has(inlineEditingId.value)) inlineEditingId.value = '';
    if (sheetEditingId.value && !validIds.has(sheetEditingId.value)) sheetEditingId.value = '';
    if (!nextItems.length && activeTab.value === SELECTED_TAB) activeTab.value = ALL_TAB;
  },
);

watch(rootTabs, tabs => {
  if (activeTab.value === ALL_TAB || activeTab.value === SELECTED_TAB) return;
  if (!tabs.some(tab => tab.id === activeTab.value)) activeTab.value = ALL_TAB;
});

watch(query, value => {
  if (!value.trim()) return;
  expanded.value = new Set(collectBranchIds(filteredTree.value));
});

function toggleBranch(id: string) {
  const next = new Set(expanded.value);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  expanded.value = next;
}

function isGroupFullySelected(node: PhoneReferenceTreeNode) {
  const leaves = collectReferenceLeaves(node.kind === 'branch' ? node.children : [node]);
  return leaves.length > 0 && leaves.every(item => selectedIds.value.has(item.id));
}

function toggleGroupSelection(node: PhoneReferenceTreeNode) {
  if (props.disabled || props.insertMode) return;
  const leaves = collectReferenceLeaves(node.kind === 'branch' ? node.children : [node]);
  if (!leaves.length) return;
  const leafIdSet = new Set(leaves.map(item => item.id));
  if (leaves.every(item => selectedIds.value.has(item.id))) {
    emit(
      'update:modelValue',
      props.modelValue.filter(item => !leafIdSet.has(item.id)),
    );
    return;
  }
  const existing = new Set(props.modelValue.map(item => item.id));
  const additions: GenerationReferenceItem[] = [];
  for (const leaf of leaves) {
    if (existing.has(leaf.id)) continue;
    const content = referenceText(leaf.content);
    if (!content || !referenceHasContent(leaf)) continue;
    additions.push({ ...leaf, content });
  }
  if (additions.length) emit('update:modelValue', [...props.modelValue, ...additions]);
}

function toggleLeaf(item: GenerationReferenceItem) {
  if (props.disabled) return;
  if (!selectedIds.value.has(item.id) || props.insertMode) {
    const content = referenceText(item.content);
    if (!content || !referenceHasContent(item)) {
      toastr.warning('没有可引用的正文');
      return;
    }
    item = { ...item, content };
  }
  if (props.insertMode) {
    emit('insert', item);
    return;
  }
  const exists = selectedIds.value.has(item.id);
  const next = exists ? props.modelValue.filter(current => current.id !== item.id) : [...props.modelValue, item];
  emit('update:modelValue', next);
}

function clearAllSelected() {
  if (props.disabled) return;
  emit('update:modelValue', []);
  activeTab.value = ALL_TAB;
}

function removeItem(itemId: string) {
  emit(
    'update:modelValue',
    props.modelValue.filter(item => item.id !== itemId),
  );
}

function updateItemContent(itemId: string, content: string) {
  emit(
    'update:modelValue',
    props.modelValue.map(item => (item.id === itemId ? { ...item, content } : item)),
  );
}

function handleAreaInput(itemId: string, event: Event) {
  const target = event.target as HTMLTextAreaElement;
  updateItemContent(itemId, target.value);
  syncTextareaAutoHeight(target, { minHeight: 72, maxHeight: 200 });
}

function resetReferenceDrag() {
  referenceDrag.insertBeforeId = '';
  referenceDrag.isDragging = false;
  referenceDrag.itemId = '';
  referenceDrag.pointerId = -1;
  referenceDrag.startY = 0;
}

function startReferenceDrag(event: PointerEvent, itemId: string) {
  if (props.disabled || !props.reorderable || event.button !== 0) return;
  resetReferenceDrag();
  referenceDrag.itemId = itemId;
  referenceDrag.pointerId = event.pointerId;
  referenceDrag.startY = event.clientY;
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
}

function updateReferenceDragInsertion(clientY: number) {
  const rows = [...(sheetBody.value?.querySelectorAll<HTMLElement>('.pc-reference-card') ?? [])].filter(
    row => row.dataset.referenceId !== referenceDrag.itemId,
  );
  const beforeRow = rows.find(row => {
    const rect = row.getBoundingClientRect();
    return clientY < rect.top + rect.height / 2;
  });
  referenceDrag.insertBeforeId = beforeRow?.dataset.referenceId || '';
}

function autoScrollReferenceList(clientY: number) {
  const scrollTarget = sheetBody.value;
  if (!scrollTarget) return;
  const rect = scrollTarget.getBoundingClientRect();
  const edge = 44;
  if (clientY < rect.top + edge) scrollTarget.scrollTop -= 12;
  else if (clientY > rect.bottom - edge) scrollTarget.scrollTop += 12;
}

function moveReferenceDrag(event: PointerEvent) {
  if (event.pointerId !== referenceDrag.pointerId || !referenceDrag.itemId) return;
  if (!referenceDrag.isDragging && Math.abs(event.clientY - referenceDrag.startY) > 4) {
    referenceDrag.isDragging = true;
  }
  if (!referenceDrag.isDragging) return;
  event.preventDefault();
  autoScrollReferenceList(event.clientY);
  updateReferenceDragInsertion(event.clientY);
}

function commitReferenceDrag() {
  if (!referenceDrag.isDragging || !referenceDrag.itemId) return;
  const draggedItem = props.modelValue.find(item => item.id === referenceDrag.itemId);
  if (!draggedItem) return;
  const next = props.modelValue.filter(item => item.id !== referenceDrag.itemId);
  const beforeIndex = referenceDrag.insertBeforeId
    ? next.findIndex(item => item.id === referenceDrag.insertBeforeId)
    : next.length;
  next.splice(beforeIndex < 0 ? next.length : beforeIndex, 0, draggedItem);
  emit('update:modelValue', next);
}

function finishReferenceDrag(event: PointerEvent) {
  if (event.pointerId !== referenceDrag.pointerId) return;
  (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
  commitReferenceDrag();
  resetReferenceDrag();
}

function cancelReferenceDrag(event: PointerEvent) {
  if (event.pointerId !== referenceDrag.pointerId) return;
  (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
  resetReferenceDrag();
}
</script>

<style scoped>
.pc-reference-picker {
  display: flex;
  flex-direction: column;
  width: 100%;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
  margin-top: 2px;
}

.pc-reference-toggle,
.pc-reference-chip-main,
.pc-reference-chip-remove,
.pc-reference-inline-close,
.pc-reference-tab,
.pc-reference-group-action,
.pc-reference-footer-summary,
.pc-reference-node,
.pc-reference-clear,
.pc-reference-icon {
  /* ui-reuse-allow: reference picker controls reset native button appearance before custom sheet/list layout. */
  appearance: none;
  border: 0;
  cursor: pointer;
  font: inherit;
  color: var(--pc-text);
}

.pc-reference-toggle {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 8px;
  min-height: 42px;
  width: 100%;
  min-width: 0;
  padding: 6px 2px;
  border-bottom: 1px solid var(--pc-border);
  border-radius: 0;
  background: transparent;
  text-align: left;
}

.pc-reference-toggle:disabled {
  cursor: default;
  opacity: 0.55;
}

.pc-reference-toggle-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-weight: 800;
}

.pc-reference-toggle-label > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pc-reference-toggle-meta {
  color: var(--pc-muted);
  font-size: 12px;
  white-space: nowrap;
}

.pc-reference-toggle-chevron {
  color: var(--pc-muted);
  font-size: 12px;
}

.pc-reference-inline-selected,
.pc-reference-insert-slot {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
}

.pc-reference-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.pc-reference-chip {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  min-width: 0;
  border: 1px solid color-mix(in srgb, var(--pc-border) 82%, transparent 18%);
  border-radius: 999px;
  background: color-mix(in srgb, var(--pc-surface-strong) 84%, transparent 16%);
  overflow: hidden;
}

.pc-reference-chip.active {
  border-color: color-mix(in srgb, var(--pc-theme-accent) 55%, var(--pc-border) 45%);
  background: color-mix(in srgb, var(--pc-theme-accent) 12%, var(--pc-surface-strong) 88%);
}

.pc-reference-chip.unavailable {
  border-color: color-mix(in srgb, var(--pc-danger) 42%, var(--pc-border) 58%);
}

.pc-reference-chip-main {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  min-height: 28px;
  padding: 0 6px 0 10px;
  background: transparent;
  font-size: 12px;
  text-align: left;
}

.pc-reference-chip-main > i {
  flex: 0 0 auto;
  color: var(--pc-danger);
  font-size: 11px;
}

.pc-reference-chip-title {
  min-width: 0;
  max-width: 168px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pc-reference-chip-floor {
  flex: 0 0 auto;
  color: var(--pc-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.pc-reference-chip-remove {
  position: relative;
  display: inline-grid;
  place-items: center;
  flex: 0 0 auto;
  width: 26px;
  height: 28px;
  padding: 0;
  background: transparent;
  color: var(--pc-muted);
  font-size: 11px;
}

.pc-reference-chip-remove::after {
  position: absolute;
  inset: -6px;
  content: '';
}

.pc-reference-chip-remove:hover {
  color: var(--pc-danger);
}

.pc-reference-inline-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--pc-theme-accent) 34%, var(--pc-border) 66%);
  border-radius: min(var(--pc-control-radius), 10px);
  background: color-mix(in srgb, var(--pc-surface-strong) 82%, transparent 18%);
}

.pc-reference-inline-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.pc-reference-inline-editor-head > div {
  min-width: 0;
  flex: 1 1 auto;
}

.pc-reference-inline-editor-head strong,
.pc-reference-inline-editor-head small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pc-reference-inline-editor-head strong {
  font-size: 13px;
}

.pc-reference-inline-editor-head small {
  color: var(--pc-muted);
  font-size: 11px;
}

.pc-reference-inline-close {
  flex: 0 0 auto;
  min-height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  background: var(--pc-surface);
  color: var(--pc-muted);
  font-size: 12px;
}

.pc-reference-sheet-backdrop {
  --pc-modal-z: 68;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  padding: 18px 0 0;
}

.pc-reference-sheet {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  max-height: 100%;
  min-height: 0;
  border-width: 1px 0 0;
  border-radius: 16px 16px 0 0;
  overflow: hidden;
}

.pc-reference-sheet-head {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px 10px;
  border-bottom: 1px solid var(--pc-border);
  background: var(--pc-bg);
}

.pc-reference-sheet-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}

.pc-reference-sheet-title-row > strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
}

.pc-reference-sheet-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.pc-reference-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  padding-bottom: 2px;
}

.pc-reference-tabs::-webkit-scrollbar {
  display: none;
}

.pc-reference-tab {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--pc-surface-strong) 78%, transparent 22%);
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}

.pc-reference-tab small {
  color: var(--pc-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.pc-reference-tab.active {
  background: var(--pc-theme-accent);
  color: var(--pc-primary-text);
}

.pc-reference-tab.active small {
  color: color-mix(in srgb, var(--pc-primary-text) 82%, transparent 18%);
}

.pc-reference-tab.selected-tab:not(.active) {
  background: color-mix(in srgb, var(--pc-theme-accent) 14%, var(--pc-surface) 86%);
  color: var(--pc-theme-accent);
}

.pc-reference-sheet-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  padding: 12px 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pc-reference-sections {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pc-reference-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.pc-reference-section-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 2px;
  min-width: 0;
}

.pc-reference-section-head > strong {
  font-size: 12px;
  color: var(--pc-muted);
  font-weight: 800;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pc-reference-section-head > small {
  color: var(--pc-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.pc-reference-group-action,
:deep(.pc-reference-group-action) {
  /* ui-reuse-allow: inline group select-all button inside recursive tree resets native button chrome. */
  appearance: none;
  position: relative;
  margin-left: auto;
  flex: 0 0 auto;
  min-height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--pc-control-radius);
  background: transparent;
  color: var(--pc-theme-accent);
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}

.pc-reference-group-action::after,
:deep(.pc-reference-group-action::after) {
  position: absolute;
  inset: -6px -4px;
  content: '';
}

.pc-reference-group-action:hover:not(:disabled),
:deep(.pc-reference-group-action:hover:not(:disabled)) {
  background: color-mix(in srgb, var(--pc-theme-accent) 12%, transparent 88%);
}

.pc-reference-group-action:disabled,
:deep(.pc-reference-group-action:disabled) {
  cursor: default;
  opacity: 0.45;
}

.pc-reference-area {
  display: block;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  min-height: 72px;
  max-height: 200px;
  border: 1px solid var(--pc-border);
  border-radius: var(--pc-control-radius);
  background: var(--pc-surface-strong);
  color: var(--pc-text);
  padding: 8px 10px;
  font-size: 13px;
  line-height: 1.5;
  resize: vertical;
}

.pc-reference-tree {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pc-reference-warning {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--pc-danger) 34%, var(--pc-border) 66%);
  border-radius: var(--pc-control-radius);
  background: color-mix(in srgb, var(--pc-danger) 8%, var(--pc-surface-strong) 92%);
  color: var(--pc-text);
}

.pc-reference-warning > div {
  min-width: 0;
}

.pc-reference-warning p {
  margin: 3px 0 0;
  color: var(--pc-danger);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.pc-reference-node {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 42px;
  padding-block: 8px;
  padding-right: 10px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--pc-surface-strong) 62%, transparent 38%);
  text-align: left;
}

.pc-reference-node.leaf {
  grid-template-columns: auto minmax(0, 1fr) auto;
  cursor: pointer;
}

.pc-reference-node-floor {
  color: var(--pc-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.pc-reference-node-title {
  min-width: 0;
  font-size: 13px;
  line-height: 1.38;
}

.pc-reference-node small,
.pc-reference-empty,
.pc-reference-card small {
  color: var(--pc-muted);
}

.pc-reference-card .pc-reference-unavailable {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--pc-danger);
}

.pc-reference-selected {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  width: 100%;
  max-width: 100%;
}

.pc-reference-selected-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  width: 100%;
  max-width: 100%;
}

.pc-reference-head,
.pc-reference-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}

.pc-reference-clear {
  flex: 0 0 auto;
  min-height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  background: var(--pc-surface-strong);
  font-size: 12px;
  color: var(--pc-danger);
  white-space: nowrap;
}

.pc-reference-floor {
  flex: 0 0 auto;
  margin: 0;
  color: var(--pc-muted);
  font-size: 11px;
  white-space: nowrap;
}

.pc-reference-icon {
  position: relative;
  display: inline-grid;
  place-items: center;
  flex: 0 0 auto;
  width: 30px;
  height: 30px;
  min-height: 30px;
  border-radius: 999px;
  background: var(--pc-surface-strong);
  font-size: 12px;
}

.pc-reference-icon::after {
  position: absolute;
  inset: -5px;
  content: '';
}

.pc-reference-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  width: 100%;
  max-width: 100%;
  overflow: hidden;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--pc-border) 72%, transparent 28%);
  border-radius: min(var(--pc-control-radius), 10px);
  background: color-mix(in srgb, var(--pc-surface-strong) 76%, transparent 24%);
}

.pc-reference-card.dragging {
  border-color: color-mix(in srgb, var(--pc-theme-accent) 52%, var(--pc-border) 48%);
  opacity: 0.68;
  transform: scale(0.985);
}

.pc-reference-card.drop-before::before,
.pc-reference-selected-list.drop-at-end::after {
  position: absolute;
  right: 8px;
  left: 8px;
  z-index: 2;
  height: 3px;
  border-radius: 999px;
  background: var(--pc-theme-accent);
  content: '';
}

.pc-reference-card.drop-before::before {
  top: -6px;
}

.pc-reference-selected-list.drop-at-end {
  position: relative;
}

.pc-reference-selected-list.drop-at-end::after {
  bottom: 0;
}

.pc-reference-card-head > div {
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}

.pc-reference-drag-handle {
  color: var(--pc-muted);
  cursor: grab;
  touch-action: none;
}

.pc-reference-drag-handle:active {
  cursor: grabbing;
}

.pc-reference-card strong,
.pc-reference-card small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pc-reference-empty {
  padding: 28px 8px;
  text-align: center;
  font-size: 13px;
}

.pc-reference-sheet-footer {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px calc(10px + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--pc-border);
  background: var(--pc-bg);
}

.pc-reference-footer-summary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--pc-surface-strong) 82%, transparent 18%);
  font-size: 13px;
  font-weight: 700;
}

.pc-reference-footer-summary.active {
  background: color-mix(in srgb, var(--pc-theme-accent) 16%, var(--pc-surface) 84%);
  color: var(--pc-theme-accent);
}

.pc-reference-footer-summary:disabled {
  cursor: default;
  opacity: 0.55;
}

.pc-reference-footer-hint {
  color: var(--pc-muted);
  font-size: 12px;
}

:deep(.pc-reference-branch) {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

:deep(.pc-reference-branch-row) {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-right: 4px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--pc-surface-strong) 44%, transparent 56%);
}

:deep(.pc-reference-node) {
  /* ui-reuse-allow: nested tree node is rendered by recursion and needs a local reset. */
  appearance: none;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 42px;
  padding-block: 8px;
  padding-right: 10px;
  border: 0;
  border-radius: 10px;
  background: color-mix(in srgb, var(--pc-surface-strong) 62%, transparent 38%);
  color: var(--pc-text);
  cursor: pointer;
  font: inherit;
  text-align: left;
}

:deep(.pc-reference-node.branch) {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 36px;
  padding-block: 6px;
  padding-left: 0;
  padding-right: 6px;
  background: transparent;
  font-size: 13px;
  font-weight: 700;
}

:deep(.pc-reference-node.leaf) {
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: flex-start;
}

:deep(.pc-reference-node.leaf.selected) {
  background: color-mix(in srgb, var(--pc-theme-accent) 14%, var(--pc-surface-strong) 86%);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--pc-theme-accent) 34%, transparent 66%);
}

:deep(.pc-reference-node.leaf.insert i) {
  color: var(--pc-theme-accent);
  margin-top: 3px;
}

:deep(.pc-reference-node-main) {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

:deep(.pc-reference-node-title) {
  min-width: 0;
  font-size: 13px;
  line-height: 1.38;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

:deep(.pc-reference-node.branch .pc-reference-node-title) {
  -webkit-line-clamp: 1;
}

:deep(.pc-reference-node-preview) {
  min-width: 0;
  color: var(--pc-muted);
  font-size: 11px;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:deep(.pc-reference-node-floor) {
  color: var(--pc-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  padding-top: 2px;
}

:deep(.pc-reference-checkbox) {
  appearance: auto;
  width: 18px;
  height: 18px;
  margin: 2px 0 0;
  accent-color: var(--pc-theme-accent);
  flex: none;
}

:deep(.pc-reference-node small) {
  color: var(--pc-muted);
}
</style>
