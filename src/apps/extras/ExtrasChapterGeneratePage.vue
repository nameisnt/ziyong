<template>
  <section class="pc-extras-page">
    <div class="pc-page-section pc-extras-editor-section">
      <GenerationPanel
        class="pc-extras-generation-panel"
        :capture="capture"
        :capture-reset-key="captureResetKey"
        :error="generationState.error"
        :from-start-end="chapterDraft.fromStartEnd"
        :generate-disabled="Boolean(typeBlockingMessage)"
        :range-text="chapterDraft.rangeText"
        :raw-output="generationState.rawOutput"
        :recent-count="chapterDraft.recentCount"
        :references="references"
        :replay-source="replaySource"
        requirement-placeholder="例如：加强情绪推进，少写说明，多写现场。"
        :running="generationState.running"
        :single-message-id="chapterDraft.singleMessageId"
        :source-mode="sourceMode"
        :user-requirement="chapterDraft.userRequirement"
        @cancel="emit('cancel')"
        @generate="emit('generate')"
        @stop="emit('stop')"
        @update:from-start-end="chapterDraft.fromStartEnd = $event"
        @update:range-text="chapterDraft.rangeText = $event"
        @update:recent-count="chapterDraft.recentCount = $event"
        @update:references="references = $event"
        @update:single-message-id="chapterDraft.singleMessageId = $event"
        @update:source-mode="sourceMode = $event"
        @update:user-requirement="chapterDraft.userRequirement = $event"
      >
        <template #before-fields>
          <div class="pc-number-field">
            <label class="pc-field-label">
              {{ chapterDraft.mode === '重写当前章节' ? t`原生成方式` : t`生成方式` }}
            </label>
            <select
              v-model="chapterDraft.generationIntent"
              class="pc-select"
              :disabled="generationState.running"
              @change="emit('syncIntent')"
            >
              <option value="续写上一章">{{ t`续写上一章` }}</option>
              <option value="新开一本书">{{ t`新开一本书` }}</option>
            </select>
          </div>

          <section class="pc-type-prompt-card">
            <div class="pc-section-head">
              <strong>{{ t`番外类型` }}</strong>
            </div>
            <SearchableCombobox
              :disabled="generationState.running"
              :empty-label="t`没有匹配的类型`"
              :input-label="t`选择番外类型`"
              :model-value="selectedTypeValue"
              :options="typeOptions"
              :placeholder="t`选择番外类型`"
              :toggle-title="t`展开番外类型`"
              @update:model-value="emit('selectType', $event)"
            />
            <input
              v-if="showCustomTypeField"
              v-model="chapterDraft.typeName"
              :disabled="generationState.running"
              class="pc-field"
              type="text"
              :placeholder="t`自定义类型名称`"
            />
            <TheaterTypeGroupField
              v-if="showCustomTypeField || selectedTypeValue"
              v-model="chapterDraft.typeGroupId"
              :disabled="generationState.running"
              domain="extras"
              subject-label="番外类型"
            />
            <div class="pc-field-group">
              <div class="pc-field-head">
                <span class="pc-field-label">{{ showCustomTypeField ? t`类型提示词` : t`本次类型提示词` }}</span>
                <button
                  v-if="selectedTypeValue && !showCustomTypeField"
                  class="pc-soft-btn compact"
                  type="button"
                  :disabled="generationState.running || !typePromptChanged"
                  @click="emit('saveExistingType')"
                >
                  {{ t`保存到类型库` }}
                </button>
              </div>
              <textarea
                v-model="chapterDraft.typePrompt"
                v-autogrow
                class="pc-area compact"
                data-autogrow="true"
                :disabled="generationState.running"
                :placeholder="t`本次生成使用的番外类型提示词`"
                @input="syncTextareaAutoHeight($event.target as HTMLTextAreaElement)"
              ></textarea>
            </div>
            <div v-if="showCustomTypeField" class="pc-section-head">
              <span>{{ t`保存到类型库` }}</span>
              <label class="pc-toggle" title="保存到类型库">
                <input v-model="saveCustomTypeToLibrary" type="checkbox" :disabled="generationState.running" />
                <span></span>
              </label>
            </div>
            <p v-if="typeBlockingMessage" class="pc-help-text warning">{{ typeBlockingMessage }}</p>
          </section>

          <ExtrasSummaryOptions
            v-model:parse-summary="chapterDraft.parseSummary"
            v-model:remove-summary-block="chapterDraft.removeSummaryBlock"
            v-model:summary-format-hint="chapterDraft.summaryFormatHint"
            v-model:summary-rule-id="chapterDraft.summaryRuleId"
            :disabled="generationState.running"
            :summary-rule-options="summaryRuleOptions"
          />
        </template>
      </GenerationPanel>
    </div>
  </section>
</template>

<script setup lang="ts">
import ExtrasSummaryOptions from '@/components/ExtrasSummaryOptions.vue';
import GenerationPanel from '@/components/GenerationPanel.vue';
import SearchableCombobox from '@/components/SearchableCombobox.vue';
import TheaterTypeGroupField from '@/components/prompts/TheaterTypeGroupField.vue';
import type { ExtraChapterGenerationIntent, ExtraChapterGenerationMode } from '@/core/extrasGeneration';
import { syncTextareaAutoHeight, vAutogrow } from '@/util/autogrowTextarea';
import type { ReplayFloorSourceInput } from '@/util/generationReplay';
import type { SummaryGenerationSourceMode } from '@/util/generationSource';
import type { GenerationReferenceItem } from '@/util/references';
import type { CapturedTavernPromptPreview } from '@/util/runtime';

const chapterDraft = defineModel<{
  fromStartEnd: number;
  generationIntent: ExtraChapterGenerationIntent;
  mode: ExtraChapterGenerationMode;
  rangeText: string;
  recentCount: number;
  singleMessageId: number;
  typeGroupId: string;
  parseSummary: boolean;
  removeSummaryBlock: boolean;
  summaryFormatHint: string;
  summaryRuleId: string;
  typeId: string;
  typeName: string;
  typePrompt: string;
  userRequirement: string;
}>('chapterDraft', { required: true });
const saveCustomTypeToLibrary = defineModel<boolean>('saveCustomTypeToLibrary', { required: true });
const references = defineModel<GenerationReferenceItem[]>('references', { required: true });
const sourceMode = defineModel<SummaryGenerationSourceMode>('sourceMode', { required: true });

defineProps<{
  capture: () => Promise<CapturedTavernPromptPreview>;
  captureResetKey: unknown;
  generationState: { error: string; rawOutput: string; running: boolean };
  replaySource?: ReplayFloorSourceInput | null;
  selectedTypeValue: string;
  showCustomTypeField: boolean;
  summaryRuleOptions: Array<{ label: string; value: string }>;
  typeOptions: Array<{ label: string; value: string }>;
  typeBlockingMessage: string;
  typePromptChanged: boolean;
}>();

const emit = defineEmits<{
  cancel: [];
  generate: [];
  saveExistingType: [];
  selectType: [value: string];
  stop: [];
  syncIntent: [];
}>();
</script>
