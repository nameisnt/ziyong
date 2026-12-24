<template>
  <div :class="['pc-mermaid-relationship', { 'is-empty': !characters.length }]">
    <EmptyState v-if="!characters.length" compact title="还没有人物" />
    <!-- Pure escaped SVG rendered locally without external dependencies. -->
    <!-- eslint-disable-next-line vue/no-v-html -->
    <div v-else class="pc-mermaid-canvas" v-html="svg"></div>
  </div>
</template>

<script setup lang="ts">
import EmptyState from '@/components/EmptyState.vue';
import { renderRelationshipGraphSvg } from './relationshipGraphSvg';
import type { RelationshipCharacter, RelationshipLink } from './store';

const props = defineProps<{
  characters: RelationshipCharacter[];
  links: RelationshipLink[];
}>();

const graphId = `pc_rel_${Math.random().toString(36).slice(2, 8)}`;
const svg = computed(() => renderRelationshipGraphSvg(props.characters, props.links, graphId));
</script>

<style scoped>
.pc-mermaid-relationship {
  overflow: auto;
  color: var(--pc-text);
}
.pc-mermaid-relationship:not(.is-empty) {
  min-height: 220px;
}
.pc-mermaid-relationship.is-empty {
  min-height: 0;
}
.pc-mermaid-canvas {
  display: flex;
  justify-content: center;
  min-width: max-content;
  padding: 6px 2px;
}
.pc-mermaid-canvas :deep(svg) {
  display: block;
  height: auto;
  max-width: none;
  font-family: inherit;
}
</style>
