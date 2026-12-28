<template>
  <GenerationFormPage
    v-model:from-start-end="draft.fromStartEnd"
    v-model:range-text="draft.rangeText"
    v-model:recent-count="draft.recentCount"
    v-model:references="references"
    v-model:single-message-id="draft.singleMessageId"
    v-model:source-mode="sourceMode"
    v-model:user-requirement="draft.userRequirement"
    :capture="capture"
    :capture-reset-key="captureResetKey"
    :error="generationState.error"
    kicker="AI 续回"
    :raw-output="generationState.rawOutput"
    requirement-placeholder="例如：让不同楼层意见更分裂。"
    :running="generationState.running"
    title="生成新的回复"
    @cancel="emit('cancel')"
    @generate="emit('generate')"
    @stop="emit('stop')"
  >
    <template v-if="hasOriginalThreadReferences" #before-fields>
      <section class="pc-page-section pc-forum-origin-refs">
        <div class="pc-forum-origin-refs-head">
          <label class="pc-forum-origin-refs-toggle">
            <input v-model="includeOriginReferences" type="checkbox" :disabled="generationState.running" />
            <strong>附带开帖原引用（放在主楼前）</strong>
          </label>
          <button
            v-if="originReferences.length < originalThreadReferenceCount || !includeOriginReferences"
            class="pc-soft-btn compact"
            type="button"
            :disabled="generationState.running"
            @click="emit('restore-origin-references')"
          >
            恢复原引用
          </button>
        </div>
        <p class="pc-forum-origin-refs-hint">
          当前帖子版本原本的引用会自动放在主楼与已有回复前面；下方「引用内容」里新增的引用会放在已有回复后面，方便按时间线续回。
        </p>
        <div v-if="includeOriginReferences && originReferences.length" class="pc-forum-origin-chip-list">
          <div v-for="item in originReferences" :key="item.id" class="pc-forum-origin-chip">
            <span class="pc-forum-origin-chip-title" :title="formatSelectedReferenceTitle(item)">
              {{ formatSelectedReferenceTitle(item) }}
            </span>
            <button
              class="pc-forum-origin-chip-remove"
              type="button"
              :disabled="generationState.running"
              title="本次不带此原引用"
              aria-label="本次不带此原引用"
              @click="removeOriginReference(item.id)"
            >
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
        </div>
      </section>
    </template>
  </GenerationFormPage>
</template>

<script setup lang="ts">
import GenerationFormPage from '@/components/GenerationFormPage.vue';
import { formatSelectedReferenceTitle } from '@/components/referencePickerHelpers';
import type { SummaryGenerationSourceMode } from '@/util/generationSource';
import type { GenerationReferenceItem } from '@/util/references';
import type { CapturedTavernPromptPreview } from '@/util/runtime';

const draft = defineModel<{
  fromStartEnd: number;
  rangeText: string;
  recentCount: number;
  singleMessageId: number;
  userRequirement: string;
}>('draft', { required: true });
const includeOriginReferences = defineModel<boolean>('includeOriginReferences', { required: true });
const originReferences = defineModel<GenerationReferenceItem[]>('originReferences', { required: true });
const references = defineModel<GenerationReferenceItem[]>('references', { required: true });
const sourceMode = defineModel<SummaryGenerationSourceMode>('sourceMode', { required: true });

defineProps<{
  capture: () => Promise<CapturedTavernPromptPreview>;
  captureResetKey: unknown;
  generationState: { error: string; rawOutput: string; running: boolean };
  hasOriginalThreadReferences: boolean;
  originalThreadReferenceCount: number;
}>();

const emit = defineEmits<{
  cancel: [];
  generate: [];
  'restore-origin-references': [];
  stop: [];
}>();

function removeOriginReference(id: string) {
  originReferences.value = originReferences.value.filter(item => item.id !== id);
  if (!originReferences.value.length) includeOriginReferences.value = false;
}
</script>

<style scoped>
.pc-forum-origin-refs {
  display: grid;
  gap: 8px;
}

.pc-forum-origin-refs-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pc-forum-origin-refs-toggle {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}

.pc-forum-origin-refs-toggle strong {
  font-size: 13px;
}

.pc-forum-origin-refs-hint {
  margin: 0;
  color: var(--pc-muted);
  font-size: 12px;
  line-height: 1.45;
}

.pc-forum-origin-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pc-forum-origin-chip {
  display: inline-flex;
  max-width: 100%;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border: 1px solid var(--pc-border);
  border-radius: 999px;
  background: var(--pc-surface-strong);
  font-size: 12px;
}

.pc-forum-origin-chip-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pc-forum-origin-chip-remove {
  display: inline-grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--pc-muted);
  cursor: pointer;
}

.pc-forum-origin-chip-remove:hover:not(:disabled) {
  background: color-mix(in srgb, var(--pc-text) 10%, transparent);
  color: var(--pc-text);
}
</style>
