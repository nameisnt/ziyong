<template>
  <GenerationPreviewPage
    v-model:content="content"
    v-model:raw="raw"
    v-model:reasoning="reasoning"
    :reparse-handler="reparseHandler"
    :raw-output-semantics="rawOutputSemantics"
    :save-label="saveLabel"
    :source-label="sourceLabel"
    :text-provider-summary="perspectiveName"
    :title="displayTitle"
    :warnings="warnings"
    @back="$emit('back')"
    @reparse="$emit('reparse')"
    @save="$emit('save')"
  />
</template>

<script setup lang="ts">
import GenerationPreviewPage from '@/components/GenerationPreviewPage.vue';
import type { RawOutputSemantics } from '@/type/generation';

const props = defineProps<{
  action: 'generate' | 'read-reaction' | 'rewrite';
  isReaction?: boolean;
  occurredAt: string;
  perspectiveName: string;
  rawOutputSemantics?: RawOutputSemantics;
  reparseHandler: () => boolean | Promise<boolean>;
  title: string;
  warnings: string[];
}>();

defineEmits<{ back: []; reparse: []; save: [] }>();

const content = defineModel<string>('content', { required: true });
const raw = defineModel<string>('raw', { required: true });
const reasoning = defineModel<string>('reasoning', { default: '' });
const isReactionPreview = computed(() => props.action === 'read-reaction' || Boolean(props.isReaction));
const displayTitle = computed(() => (isReactionPreview.value ? `📖 ${props.title}` : props.title));
const saveLabel = computed(() => {
  if (props.action === 'read-reaction') return '保存阅读反应';
  return props.action === 'rewrite' ? '保存为新版本' : '保存日记';
});
const sourceLabel = computed(
  () => props.occurredAt || (isReactionPreview.value ? '阅读反应预览' : '日记预览'),
);
</script>
