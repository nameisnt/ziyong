<template>
  <div class="pc-theater-mixed-content">
    <template v-for="(segment, index) in renderedSegments" :key="`${segment.kind}:${index}`">
      <FrontendFrame
        v-if="segment.kind === 'html'"
        document-flow
        embedded
        flush-content
        transparent-background
        :active="active"
        :content="segment.content"
        :theme="theme"
        :title="title"
        @navigate-blocked="$emit('navigate-blocked')"
        @reader-tap="$emit('reader-tap')"
      />
      <!-- Markdown renderer sanitizes output before it reaches this component. -->
      <!-- eslint-disable vue/no-v-html -->
      <article
        v-else
        class="pc-detail-content pc-rendered-markdown pc-theater-text-segment"
        v-html="segment.html"
      ></article>
      <!-- eslint-enable vue/no-v-html -->
    </template>
  </div>
</template>

<script setup lang="ts">
import FrontendFrame from '@/components/FrontendFrame.vue';
import { useSettingsStore } from '@/store/settings';
import { formatReaderContent } from '@/util/readerContent';
import { renderMarkdown } from '@/util/markdown';
import { parseTheaterContentSegments } from '@/util/theaterMixedContent';
import { storeToRefs } from 'pinia';

const props = withDefaults(
  defineProps<{ active?: boolean; content: string; theme?: 'dark' | 'light'; title?: string }>(),
  { active: true, theme: 'light', title: '' },
);
defineEmits<{ 'navigate-blocked': []; 'reader-tap': [] }>();
const { settings } = storeToRefs(useSettingsStore());
const segments = computed(() => parseTheaterContentSegments(props.content));
const renderedSegments = computed(() =>
  segments.value.map(segment =>
    segment.kind === 'html'
      ? { ...segment, html: '' }
      : { ...segment, html: renderMarkdown(formatReaderContent(segment.content, settings.value.reader)) },
  ),
);
</script>

<style scoped>
.pc-theater-mixed-content {
  display: grid;
  gap: 14px;
}

/* Mixed text sits in ReaderDetailShell/preview's outer scroller; it is not a standalone reader body. */
:global(.pc-phone-root .pc-detail-content.pc-rendered-markdown.pc-theater-text-segment) {
  height: auto;
  min-height: 0;
  overflow: visible;
  padding: 0;
}
</style>
