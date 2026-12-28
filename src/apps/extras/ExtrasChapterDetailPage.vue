<template>
  <section class="pc-extras-page pc-extras-detail-page">
    <ReaderDetailShell
      actions-class="six"
      :content="chapter.content"
      :context-label="`番外 · 第 ${chapter.chapterNumber} 章`"
      display-app-id="extras"
      :display-identity="[chapter.id, viewedVersionId]"
      :cleanup-snapshot="cleanupSnapshot"
      :display-versions="versions"
      :active-version-id="chapter.activeVersionId"
      :viewed-version-id="viewedVersionId"
      version-entity-label="章节"
      version-management-enabled
      :favorite-active="chapter.favorite"
      :next-disabled="!nextId"
      :previous-disabled="!previousId"
      :reasoning="viewedGenerationRecord?.reasoning"
      reasoning-editable
      :references="viewedReferences"
      :source-label="viewedGenerationRecord?.replay?.source.label || viewedGenerationRecord?.sourceLabel"
      :title="displayTitle"
      :updated-at="chapter.updatedAt"
      :version-count="versions.length"
      @bagu="emit('bagu')"
      @bottom="emit('bottom')"
      @catalog="emit('update:catalogOpen', true)"
      @clear-version-reasonings="emit('clear-version-reasonings', $event)"
      @delete-versions="emit('delete-versions', $event)"
      @edit="emit('edit')"
      @favorite="emit('favorite')"
      @next="emit('next')"
      @previous="emit('previous')"
      @select-version="emit('selectVersion', $event)"
      @top="emit('top')"
      @update:reasoning="emit('update:reasoning', $event)"
    >
      <template #version-navigation>
        <VersionNavigator
          :versions="versions"
          :viewed-version-id="viewedVersionId"
          @select="emit('selectVersion', $event)"
        />
      </template>

      <template #actions>
        <button class="pc-soft-btn" type="button" :title="t`续写`" @click="emit('continue')">
          <i class="fa-solid fa-wand-magic-sparkles"></i>
          <span>{{ t`续写` }}</span>
        </button>
        <button class="pc-soft-btn" type="button" :title="t`重写本章`" @click="emit('rewrite')">
          <i class="fa-solid fa-rotate"></i>
          <span>{{ t`重写` }}</span>
        </button>
        <button
          class="pc-soft-btn danger"
          type="button"
          :title="versions.length > 1 ? t`删除当前版本` : t`删除章节`"
          @click="emit('delete')"
        >
          <i class="fa-solid fa-trash"></i>
          <span>{{ t`删除` }}</span>
        </button>
      </template>

      <template #overlays>
        <CatalogModal
          :active-id="chapter.id"
          :items="catalogItems"
          :open="catalogOpen"
          @close="emit('update:catalogOpen', false)"
          @select="emit('selectCatalog', $event)"
        />
      </template>
    </ReaderDetailShell>
  </section>
</template>

<script setup lang="ts">
import CatalogModal from '@/components/CatalogModal.vue';
import type { CatalogModalItem } from '@/type/catalog';
import ReaderDetailShell from '@/components/ReaderDetailShell.vue';
import VersionNavigator from '@/components/VersionNavigator.vue';
import type { ExtraChapter, ExtraChapterVersion } from '@/type/extra';
import { formatExtraChapterDisplayTitle } from '@/util/referenceTitleBadges';

const props = defineProps<{
  catalogItems: CatalogModalItem[];
  catalogOpen: boolean;
  chapter: ExtraChapter;
  nextId: string;
  previousId: string;
  versions: ExtraChapterVersion[];
  viewedVersionId: string;
}>();

const viewedVersion = computed(() => props.versions.find(version => version.id === props.viewedVersionId) ?? props.versions.find(version => version.id === props.chapter.activeVersionId));
const cleanupSnapshot = computed(() => viewedVersion.value?.cleanup);

const viewedGenerationRecord = computed(
  () =>
    props.versions.find(version => version.id === props.viewedVersionId)?.generationRecord ||
    props.chapter.generationRecords.at(-1),
);
const viewedReferences = computed(() => {
  const replayRefs = viewedGenerationRecord.value?.replay?.references;
  if (replayRefs?.length) return replayRefs;
  return viewedGenerationRecord.value?.references;
});
const displayTitle = computed(() =>
  formatExtraChapterDisplayTitle(props.chapter, {
    generationRecord: viewedGenerationRecord.value,
    includeChapterPrefix: true,
    title: props.chapter.title,
  }),
);

const emit = defineEmits<{
  bagu: [];
  bottom: [];
  'clear-version-reasonings': [versionIds: string[]];
  continue: [];
  delete: [];
  'delete-versions': [versionIds: string[]];
  edit: [];
  favorite: [];
  next: [];
  previous: [];
  rewrite: [];
  selectVersion: [versionId: string];
  selectCatalog: [chapterId: string];
  top: [];
  'update:catalogOpen': [open: boolean];
  'update:reasoning': [reasoning: string];
}>();
</script>

<style scoped>
.pc-extras-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pc-extras-detail-page {
  height: 100%;
  min-height: 0;
  gap: 10px;
}
</style>
