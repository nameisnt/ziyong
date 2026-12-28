<template>
  <section class="pc-forum-thread-detail-page pc-app-fill">
    <ReaderDetailShell
      :content="displayedContent"
      :context-label="boardName"
      display-app-id="forum"
      :display-identity="displayIdentity"
      :cleanup-snapshot="cleanupSnapshot"
      :display-versions="versions"
      :active-version-id="thread.activeVersionId"
      :viewed-version-id="viewedVersionId"
      version-entity-label="主题"
      version-management-enabled
      :favorite-active="favorite"
      next-disabled
      previous-disabled
      :reasoning="viewedGenerationRecord?.reasoning"
      reasoning-editable
      :references="viewedReferences"
      :source-label="viewedGenerationRecord?.replay.source.label"
      :title="displayTitle"
      :updated-at="thread.updatedAt"
      :version-count="versions.length"
      @bagu="$emit('bagu')"
      @bottom="handleScrollBottom"
      @catalog="$emit('catalog')"
      @clear-version-reasonings="$emit('clear-version-reasonings', $event)"
      @delete-versions="$emit('delete-versions', $event)"
      @edit="$emit('edit')"
      @favorite="$emit('favorite')"
      @select-version="$emit('select-version', $event)"
      @top="$emit('top')"
      @update:reasoning="$emit('update:reasoning', $event)"
    >
      <template #kicker
        ><span class="pc-kicker">{{ boardName }}</span></template
      >
      <template #meta>
        <span class="pc-forum-author">
          <span>{{ thread.author }}</span>
          <CapsuleTag active compact :interactive="false" :label="t`楼主`" />
        </span>
      </template>
      <template #version-navigation>
        <VersionNavigator
          :versions="versions"
          :viewed-version-id="viewedVersionId"
          @select="$emit('select-version', $event)"
        />
      </template>
      <template #after-content>
        <ForumReplyList
          ref="replyListRef"
          editable
          :replies="replies"
          :regex-identity="displayIdentity"
          @edit="editingReply = $event"
        />
      </template>
      <template #actions>
        <button class="pc-soft-btn" type="button" @click="$emit('generate-replies')">
          <i class="fa-solid fa-comments"></i><span>{{ t`生成回复` }}</span>
        </button>
        <button class="pc-soft-btn" type="button" @click="$emit('rewrite')">
          <i class="fa-solid fa-rotate"></i><span>{{ t`重写` }}</span>
        </button>
        <button class="pc-soft-btn danger" type="button" @click="$emit('remove')">
          <i class="fa-solid fa-trash"></i><span>{{ t`删除` }}</span>
        </button>
      </template>
    </ReaderDetailShell>
    <ForumReplyEditDialog
      v-if="editingReply"
      :reply="editingReply"
      @close="editingReply = null"
      @save="saveReply"
    />
  </section>
</template>

<script setup lang="ts">
import CapsuleTag from '@/components/CapsuleTag.vue';
import ReaderDetailShell from '@/components/ReaderDetailShell.vue';
import VersionNavigator from '@/components/VersionNavigator.vue';
import ForumReplyList from '@/apps/forum/ForumReplyList.vue';
import ForumReplyEditDialog from '@/apps/forum/ForumReplyEditDialog.vue';
import type { ForumReply, ForumThread, ForumThreadVersion } from '@/type/forum';
import { formatForumDisplayTitle } from '@/util/referenceTitleBadges';

const props = defineProps<{
  boardName: string;
  displayedContent: string;
  favorite: boolean;
  replies: Array<ForumReply & { floor: number }>;
  thread: ForumThread;
  versions: ForumThreadVersion[];
  viewedVersionId: string;
}>();

const editingReply = ref<{
  id?: string;
  author: string;
  content: string;
  isOriginalPoster: boolean;
} | null>(null);

const emit = defineEmits<{
  bagu: [];
  bottom: [];
  catalog: [];
  'clear-version-reasonings': [versionIds: string[]];
  'delete-versions': [versionIds: string[]];
  edit: [];
  favorite: [];
  'generate-replies': [];
  remove: [];
  rewrite: [];
  'save-reply': [replyId: string, input: Pick<ForumReply, 'author' | 'content' | 'isOriginalPoster'>];
  'select-version': [versionId: string];
  top: [];
  'update:reasoning': [reasoning: string];
}>();

function saveReply(input: Pick<ForumReply, 'author' | 'content' | 'isOriginalPoster'>) {
  const reply = editingReply.value;
  if (!reply?.id) return;
  emit('save-reply', reply.id, input);
  editingReply.value = null;
}

const viewedVersion = computed(() => props.versions.find(version => version.id === props.viewedVersionId) ?? props.versions.find(version => version.id === props.thread.activeVersionId));
const cleanupSnapshot = computed(() => viewedVersion.value?.cleanup);
const displayIdentity = computed(() => [props.thread.id, props.viewedVersionId]);
const replyListRef = ref<{ revealAll: () => void } | null>(null);

async function handleScrollBottom() {
  replyListRef.value?.revealAll();
  await nextTick();
  emit('bottom');
}

const viewedGenerationRecord = computed(
  () =>
    props.versions.find(version => version.id === props.viewedVersionId)?.generationRecord ||
    props.thread.generationRecord,
);
const viewedReferences = computed(
  () =>
    viewedGenerationRecord.value?.replay?.references ??
    viewedVersion.value?.generationReplay?.references ??
    props.thread.generationReplay?.references,
);
const displayTitle = computed(() =>
  formatForumDisplayTitle(props.thread, {
    generationRecord: viewedGenerationRecord.value,
    generationReplay: viewedVersion.value?.generationReplay ?? props.thread.generationReplay,
    title: props.thread.title,
  }),
);
</script>

<style scoped>
.pc-forum-author {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
