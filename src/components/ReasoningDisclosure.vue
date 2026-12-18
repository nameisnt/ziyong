<template>
  <details
    v-if="content.trim() || editing"
    ref="detailsRef"
    class="pc-reasoning-disclosure"
    @toggle="onToggle"
  >
    <summary :title="t`展开或折叠思维链`" @click="onSummaryClick">
      <span aria-hidden="true">◇ ◇ ◇ ◇ ◇ ◇</span>
      <span class="pc-reasoning-label">{{ t`思维链` }}</span>
      <button
        v-if="editable && !editing && content.trim()"
        class="pc-reasoning-quick-delete"
        type="button"
        :title="t`删除思维链`"
        :aria-label="t`删除思维链`"
        @click.stop.prevent="requestDelete"
      >
        <i class="fa-solid fa-trash-can"></i>
      </button>
    </summary>
    <div v-if="editable && (isOpen || editing)" class="pc-reasoning-actions">
      <template v-if="!editing">
        <button class="pc-soft-btn compact" type="button" @click="beginEdit">
          {{ t`编辑` }}
        </button>
        <button class="pc-soft-btn compact danger" type="button" @click="requestDelete">
          {{ t`删除思维链` }}
        </button>
      </template>
      <template v-else>
        <button class="pc-soft-btn compact" type="button" :disabled="!draft" @click="draft = ''">
          {{ t`清空` }}
        </button>
        <button class="pc-soft-btn compact" type="button" @click="cancelEdit">{{ t`取消` }}</button>
        <button class="pc-primary-btn compact" type="button" @click="applyEdit">{{ t`应用` }}</button>
      </template>
    </div>
    <textarea
      v-if="editing"
      ref="editorRef"
      v-model="draft"
      class="pc-area pc-area-multiline pc-reasoning-editor"
      :placeholder="t`可以修改或清空本次生成的思维链。`"
    ></textarea>
    <template v-else-if="isOpen">
      <!-- renderMarkdown 会转义原始 HTML/XML，只保留安全的基础 Markdown 显示。 -->
      <!-- eslint-disable-next-line vue/no-v-html -->
      <div class="pc-reasoning-body" v-html="renderedContent"></div>
    </template>
  </details>
</template>

<script setup lang="ts">
import { usePhoneStore } from '@/store/phone';
import { cleanSavedGenerationReasoning } from '@/util/generationReasoning';
import { renderMarkdown } from '@/util/markdown';

const props = withDefaults(
  defineProps<{
    content: string;
    editable?: boolean;
  }>(),
  { editable: false },
);

const emit = defineEmits<{
  'update:content': [value: string];
}>();

const detailsRef = ref<HTMLDetailsElement | null>(null);
const draft = ref(props.content);
const editing = ref(false);
const editorRef = ref<HTMLTextAreaElement | null>(null);
const isOpen = ref(false);

// 折叠态不解析也不挂载数千字思维链的 Markdown DOM，展开时按需渲染；
// 在 summary click 同步预测下一个 open 状态，既保留原生同步开合又先排队 Vue 渲染。
const renderedContent = computed(() => (isOpen.value && !editing.value ? renderMarkdown(props.content) : ''));

function onSummaryClick() {
  if (editing.value) return;
  isOpen.value = !detailsRef.value?.open;
}

function onToggle(event: Event) {
  const target = event.currentTarget as HTMLDetailsElement | null;
  if (!editing.value && target) {
    isOpen.value = target.open;
  }
}

watch(
  () => props.content,
  value => {
    if (!editing.value) draft.value = value;
  },
);

async function beginEdit() {
  isOpen.value = true;
  draft.value = props.content;
  editing.value = true;
  await nextTick();
  if (detailsRef.value) detailsRef.value.open = true;
  editorRef.value?.focus();
}

function cancelEdit() {
  draft.value = props.content;
  editing.value = false;
}

function applyEdit() {
  draft.value = cleanSavedGenerationReasoning(draft.value);
  emit('update:content', draft.value);
  editing.value = false;
}

async function requestDelete() {
  const confirmed = await usePhoneStore().confirmNotice('确定删除这条内容的思维链？正文与重新生成参数不会受影响。', {
    confirmLabel: '删除思维链',
    kind: 'warning',
    title: '删除思维链',
  });
  if (!confirmed) return;
  draft.value = '';
  editing.value = false;
  emit('update:content', '');
}
</script>

<style scoped>
.pc-reasoning-disclosure {
  margin: 0 0 16px;
  color: var(--pc-reader-text, var(--pc-text));
}

.pc-reasoning-disclosure > summary {
  display: flex;
  width: max-content;
  max-width: 100%;
  align-items: center;
  gap: 8px;
  padding: 3px 2px;
  color: color-mix(in srgb, var(--pc-reader-text, var(--pc-text)) 62%, transparent 38%);
  cursor: pointer;
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 1px;
  list-style: none;
  user-select: none;
}

.pc-reasoning-disclosure > summary::-webkit-details-marker {
  display: none;
}

.pc-reasoning-quick-delete {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-left: 2px;
  padding: 2px 5px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: color-mix(in srgb, var(--pc-reader-text, var(--pc-text)) 48%, transparent 52%);
  cursor: pointer;
  font-size: 12px;
  line-height: 1;
}

.pc-reasoning-quick-delete:hover,
.pc-reasoning-quick-delete:focus-visible {
  color: var(--pc-danger);
  background: color-mix(in srgb, var(--pc-danger) 12%, transparent);
}

.pc-reasoning-label {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.pc-reasoning-body {
  margin: 8px 0 20px;
  color: color-mix(in srgb, var(--pc-reader-text, var(--pc-text)) 84%, transparent 16%);
  font-size: 0.94em;
  line-height: 1.68;
  overflow-wrap: anywhere;
}

.pc-reasoning-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin: 6px 0 8px;
}

.pc-reasoning-editor {
  width: 100%;
  margin-bottom: 12px;
}

.pc-reasoning-body :deep(:first-child) {
  margin-top: 0;
}

.pc-reasoning-body :deep(:last-child) {
  margin-bottom: 0;
}

.pc-reasoning-body :deep(p) {
  margin: 0 0 0.85em;
}

.pc-reasoning-body :deep(pre) {
  max-width: 100%;
  overflow: auto;
  white-space: pre-wrap;
}
</style>
