<template>
  <section class="pc-forum-replies">
    <div class="pc-forum-replies-head">
      <div class="pc-forum-replies-title">
        <strong>{{ title }}</strong>
        <span>{{ `${visibleReplies.length}/${replies.length}` }}</span>
      </div>
      <div v-if="hasOriginalPosterReplies" class="pc-segment" aria-label="回复筛选">
        <button
          :class="['pc-segment-btn', 'compact', { active: filter === 'all' }]"
          type="button"
          @click="filter = 'all'"
        >
          全部
        </button>
        <button
          :class="['pc-segment-btn', 'compact', { active: filter === 'op' }]"
          type="button"
          @click="filter = 'op'"
        >
          只看楼主
        </button>
      </div>
    </div>

    <EmptyState v-if="!visibleReplies.length" compact :title="filter === 'op' ? '楼主还没有回复。' : emptyTitle" />
    <div v-else class="pc-forum-floor-list">
      <article
        v-for="reply in renderedReplies"
        :key="reply.id || reply.key || `${reply.floor}-${reply.author}`"
        class="pc-forum-floor"
      >
        <header class="pc-forum-floor-head">
          <div class="pc-forum-floor-author">
            <strong>{{ reply.author }}</strong>
            <CapsuleTag v-if="reply.isOriginalPoster" active compact :interactive="false" label="楼主" />
          </div>
          <span class="pc-forum-floor-number">{{ `#${reply.floor}` }}</span>
          <button
            v-if="editable && reply.id"
            class="pc-icon-btn"
            type="button"
            title="编辑回复"
            aria-label="编辑回复"
            @click="$emit('edit', reply)"
          >
            <i class="fa-solid fa-pen"></i>
          </button>
        </header>
        <div v-if="parentFloor(reply.parentReplyId)" class="pc-forum-reply-target">
          <i class="fa-solid fa-reply"></i>
          {{ `回复 #${parentFloor(reply.parentReplyId)}` }}
        </div>
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div :class="replyContentClass" v-html="formatReplyContent(reply)"></div>
      </article>
      <div v-if="hasMoreReplies" ref="loadMoreSentinelEl" class="pc-forum-load-more">
        <button class="pc-soft-btn compact" type="button" @click="loadMoreReplies">
          {{ `继续加载（剩余 ${remainingReplyCount} 楼）` }}
        </button>
        <button class="pc-soft-btn compact" type="button" @click="revealAll">展开全部</button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import CapsuleTag from '@/components/CapsuleTag.vue';
import EmptyState from '@/components/EmptyState.vue';
import { useRegexDisplayStore } from '@/apps/regex-display/store';
import { applyRegexDisplayRules, contentRegexUsageKey, getRegexRulesByIds } from '@/util/regexDisplay';
import { useSettingsStore } from '@/store/settings';
import { renderMarkdown } from '@/util/markdown';
import { formatReaderContent } from '@/util/readerContent';
import { storeToRefs } from 'pinia';

interface ForumReplyListItem {
  author: string;
  content: string;
  floor: number;
  id?: string;
  isOriginalPoster: boolean;
  key?: string;
  parentReplyId?: string;
}

const props = withDefaults(
  defineProps<{
    editable?: boolean;
    emptyTitle?: string;
    replies: ForumReplyListItem[];
    title?: string;
    regexIdentity?: string[];
  }>(),
  {
    editable: false,
    emptyTitle: '还没有回复。',
    title: '回复',
    regexIdentity: () => [],
  },
);

defineEmits<{
  edit: [reply: ForumReplyListItem];
}>();

const filter = ref<'all' | 'op'>('all');
const INITIAL_RENDER_COUNT = 40;
const RENDER_BATCH_SIZE = 40;
const renderedCount = ref(INITIAL_RENDER_COUNT);
const loadMoreSentinelEl = ref<HTMLElement | null>(null);
const regexDisplay = useRegexDisplayStore();
function replyUsageKey(id: string) {
  return contentRegexUsageKey('forum-reply', [...props.regexIdentity, id]);
}
const { settings } = storeToRefs(useSettingsStore());
const replyContentClass = computed(() => [
  'pc-forum-floor-content',
  'pc-rendered-markdown',
  {
    'is-indented': settings.value.reader.firstLineIndent,
    'is-blank-lines': settings.value.reader.blankLineBetweenLines,
  },
]);
const hasOriginalPosterReplies = computed(() => props.replies.some(reply => reply.isOriginalPoster));
const visibleReplies = computed(() =>
  filter.value === 'op' ? props.replies.filter(reply => reply.isOriginalPoster) : props.replies,
);
const renderedReplies = computed(() =>
  visibleReplies.value.length <= renderedCount.value
    ? visibleReplies.value
    : visibleReplies.value.slice(0, renderedCount.value),
);
const remainingReplyCount = computed(() => Math.max(0, visibleReplies.value.length - renderedReplies.value.length));
const hasMoreReplies = computed(() => remainingReplyCount.value > 0);
const floorById = computed(() => new Map(props.replies.flatMap(reply => (reply.id ? [[reply.id, reply.floor]] : []))));

function parentFloor(parentReplyId?: string) {
  return parentReplyId ? floorById.value.get(parentReplyId) : undefined;
}

function computeReplyContent(reply: ForumReplyListItem, hasReplaceRules: boolean) {
  const ids =
    hasReplaceRules && props.regexIdentity.length && reply.id
      ? (regexDisplay.settings.usages[replyUsageKey(reply.id)]?.displayRuleIds ?? [])
      : [];
  const rules = ids.length ? getRegexRulesByIds(regexDisplay.rules, ids, 'replace') : [];
  const content = rules.length ? applyRegexDisplayRules(reply.content, rules).content : reply.content;
  const formatted = formatReaderContent(content, settings.value.reader);
  return renderMarkdown(formatted, {
    splitLinesAsParagraphs: settings.value.reader.firstLineIndent,
  });
}

const formattedReplyContents = computed(() => {
  const map = new Map<ForumReplyListItem, string>();
  const hasReplaceRules =
    props.regexIdentity.length > 0 && regexDisplay.rules.some(rule => rule.operation === 'replace');
  for (const reply of renderedReplies.value) {
    map.set(reply, computeReplyContent(reply, hasReplaceRules));
  }
  return map;
});

function formatReplyContent(reply: ForumReplyListItem) {
  return formattedReplyContents.value.get(reply) ?? computeReplyContent(reply, props.regexIdentity.length > 0);
}

function loadMoreReplies() {
  renderedCount.value = Math.min(visibleReplies.value.length, renderedCount.value + RENDER_BATCH_SIZE);
}

function revealAll() {
  renderedCount.value = Math.max(INITIAL_RENDER_COUNT, visibleReplies.value.length);
}

let loadMoreObserver: IntersectionObserver | null = null;
function disconnectLoadMoreObserver() {
  loadMoreObserver?.disconnect();
  loadMoreObserver = null;
}

watch(
  [loadMoreSentinelEl, hasMoreReplies],
  ([sentinel, hasMore]) => {
    disconnectLoadMoreObserver();
    if (!sentinel || !hasMore || typeof IntersectionObserver !== 'function') return;
    loadMoreObserver = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) loadMoreReplies();
      },
      { rootMargin: '280px 0px' },
    );
    loadMoreObserver.observe(sentinel);
  },
  { flush: 'post' },
);

watch(
  () => props.regexIdentity.join('\0'),
  () => {
    renderedCount.value = INITIAL_RENDER_COUNT;
  },
);

watch(filter, () => {
  renderedCount.value = INITIAL_RENDER_COUNT;
});

onBeforeUnmount(() => {
  disconnectLoadMoreObserver();
});

watch(
  () => props.replies,
  replies => {
    if (filter.value === 'op' && !replies.some(reply => reply.isOriginalPoster)) filter.value = 'all';
  },
);

defineExpose({ loadMoreReplies, revealAll });
</script>

<style scoped>
.pc-forum-replies {
  display: flex;
  min-height: 0;
  flex-direction: column;
  margin-top: 18px;
}

.pc-forum-replies-head,
.pc-forum-replies-title,
.pc-forum-floor-head,
.pc-forum-floor-author {
  display: flex;
  align-items: center;
}

.pc-forum-replies-head,
.pc-forum-floor-head {
  justify-content: space-between;
}

.pc-forum-replies-head {
  gap: 8px;
  padding: 0 0 8px;
  border-bottom: 1px solid var(--pc-border);
}

.pc-forum-replies-title,
.pc-forum-floor-author {
  min-width: 0;
  gap: 7px;
}

.pc-forum-replies-title span,
.pc-forum-floor-number,
.pc-forum-reply-target {
  color: var(--pc-muted);
  font-size: 12px;
}

.pc-forum-floor-list {
  display: flex;
  min-height: 0;
  flex-direction: column;
}

.pc-forum-floor {
  padding: 12px 0 14px;
  border-bottom: 1px solid var(--pc-border);
  content-visibility: auto;
  contain-intrinsic-size: auto 108px;
}

.pc-forum-floor:last-child {
  border-bottom: 0;
}

.pc-forum-load-more {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  padding: 14px 0 6px;
}

.pc-forum-floor-head {
  gap: 10px;
}

.pc-forum-floor-author strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pc-forum-reply-target {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 8px 0 0;
}

.pc-forum-floor-content {
  margin: 8px 0 0;
  color: var(--pc-reader-text, var(--pc-text));
  font-size: var(--pc-reader-font-size);
  line-height: var(--pc-reader-line-height);
  overflow-wrap: anywhere;
}

.pc-forum-floor-content.is-indented :deep(p) {
  text-indent: 2em;
}

.pc-forum-floor-content.is-blank-lines :deep(p) {
  margin-top: 0;
  margin-bottom: 1em;
}

.pc-forum-floor-content.is-blank-lines :deep(> *:last-child) {
  margin-bottom: 0;
}
</style>
