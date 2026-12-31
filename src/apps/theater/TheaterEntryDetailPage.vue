<template>
  <section class="pc-theater-detail-page">
    <ReaderDetailShell
      ref="readerShell"
      actions-class="six"
      :content="viewedEntry.content"
      :context-label="resolvedTypeName"
      custom-content
      display-app-id="theater"
      :display-identity="[entry.id, viewedVersionId]"
      :cleanup-snapshot="cleanupSnapshot"
      :display-versions="entry.versions"
      :active-version-id="entry.activeVersionId"
      :viewed-version-id="viewedVersionId"
      version-entity-label="小剧场"
      version-management-enabled
      :inherited-display-rule-ids="prompts.getTypePrompt(entry.typeId ?? '')?.displayRuleIds ?? []"
      :favorite-active="viewedEntry.favorite"
      :next-disabled="!nextEntryId"
      :previous-disabled="!previousEntryId"
      :reasoning="viewedEntry.generationRecord?.reasoning"
      reasoning-editable
      :references="viewedReferences"
      :source-label="viewedEntry.generationRecord?.replay.source.label"
      :title="displayTitle"
      :updated-at="entry.updatedAt"
      :version-count="entry.versions.length"
      @bagu="$emit('bagu')"
      @bottom="$emit('bottom')"
      @catalog="catalogOpen = true"
      @clear-version-reasonings="$emit('clear-version-reasonings', $event)"
      @delete-versions="$emit('delete-versions', $event)"
      @edit="$emit('edit')"
      @favorite="$emit('favorite')"
      @next="$emit('next')"
      @previous="$emit('previous')"
      @select-version="$emit('select-version', $event)"
      @top="$emit('top')"
      @update:reasoning="$emit('update:reasoning', $event)"
    >
      <template #version-navigation>
        <VersionNavigator
          :versions="entry.versions"
          :viewed-version-id="viewedVersionId"
          @select="$emit('select-version', $event)"
        />
      </template>
      <template #before-content>
        <div class="pc-entry-tags">
          <CapsuleTag
            compact
            active
            icon="fa-solid fa-masks-theater"
            :label="resolvedTypeName"
            @click="$emit('filter-type', resolvedTypeName)"
          />
        </div>
      </template>
      <template #content="{ displayContent }">
        <TheaterMixedContent
          :active="phoneOpen"
          :content="displayContent"
          :theme="theme"
          :title="viewedEntry.title"
          @navigate-blocked="$emit('navigate-blocked')"
          @reader-tap="readerShell?.toggleFooter()"
        />
      </template>
      <template #actions>
        <button
          class="pc-soft-btn"
          type="button"
          :disabled="entry.versions.length <= 1"
          :title="entry.versions.length > 1 ? t`拆分为独立小剧场` : t`只有一个版本，无需拆分`"
          @click="$emit('split-version')"
        >
          <i class="fa-solid fa-code-branch"></i>
          <span>{{ t`拆分版本` }}</span>
        </button>
        <button class="pc-soft-btn" type="button" :title="t`重新生成`" @click="$emit('rewrite')">
          <i class="fa-solid fa-rotate"></i>
          <span>{{ t`重新生成` }}</span>
        </button>
        <button
          class="pc-soft-btn danger"
          type="button"
          :title="entry.versions.length > 1 ? t`删除当前版本` : t`删除小剧场`"
          @click="$emit('remove')"
        >
          <i class="fa-solid fa-trash"></i>
          <span>{{ t`删除` }}</span>
        </button>
      </template>
      <template #overlays>
        <CatalogModal
          :active-id="entry.id"
          :items="catalogItems"
          :open="catalogOpen"
          @close="catalogOpen = false"
          @select="$emit('select-catalog', $event)"
        />
      </template>
    </ReaderDetailShell>
  </section>
</template>

<script setup lang="ts">
import { usePromptStore } from '@/store/prompts';
import { resolveTheaterTypeName } from '@/store/theater';
const prompts = usePromptStore();
import CapsuleTag from '@/components/CapsuleTag.vue';
import CatalogModal from '@/components/CatalogModal.vue';
import TheaterMixedContent from '@/apps/theater/TheaterMixedContent.vue';
import ReaderDetailShell from '@/components/ReaderDetailShell.vue';
import VersionNavigator from '@/components/VersionNavigator.vue';
import type { CatalogModalItem } from '@/type/catalog';
import type { TheaterEntry } from '@/type/theater';
import { formatTheaterDisplayTitle } from '@/util/referenceTitleBadges';

const readerShell = ref<InstanceType<typeof ReaderDetailShell> | null>(null);

const props = defineProps<{
  catalogItems: CatalogModalItem[];
  entry: TheaterEntry;
  nextEntryId: string;
  phoneOpen: boolean;
  previousEntryId: string;
  theme: 'dark' | 'light';
  viewedEntry: TheaterEntry;
  viewedVersionId: string;
}>();

const viewedVersion = computed(() => props.entry.versions.find(version => version.id === props.viewedVersionId) ?? props.entry.versions.find(version => version.id === props.entry.activeVersionId));
const cleanupSnapshot = computed(() => viewedVersion.value?.cleanup);
const resolvedTypeName = computed(() => resolveTheaterTypeName(props.entry, id => prompts.getTypePrompt(id)?.name));
const viewedReferences = computed(
  () =>
    props.viewedEntry.generationRecord?.replay?.references ??
    viewedVersion.value?.generationReplay?.references ??
    props.viewedEntry.generationReplay?.references,
);
const displayTitle = computed(() =>
  formatTheaterDisplayTitle(props.entry, {
    generationRecord: props.viewedEntry.generationRecord,
    generationReplay: viewedVersion.value?.generationReplay ?? props.viewedEntry.generationReplay,
    title: props.viewedEntry.title,
  }),
);

const catalogOpen = defineModel<boolean>('catalogOpen', { required: true });

defineEmits<{
  bagu: [];
  bottom: [];
  'clear-version-reasonings': [versionIds: string[]];
  'delete-versions': [versionIds: string[]];
  edit: [];
  favorite: [];
  'filter-type': [label: string];
  'navigate-blocked': [];
  next: [];
  previous: [];
  remove: [];
  rewrite: [];
  'select-catalog': [entryId: string];
  'select-version': [versionId: string];
  'split-version': [];
  top: [];
  'update:reasoning': [reasoning: string];
}>();
</script>

<style scoped>
.pc-theater-detail-page {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
}

.pc-entry-tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
