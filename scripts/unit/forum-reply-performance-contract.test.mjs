/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { decodeScopePayload, encodeScopePayload } from '../../src/util/scopeStorageCodec.ts';

const readSource = relativePath => readFile(new URL(`../../${relativePath}`, import.meta.url), 'utf8');

const [
  forumStore,
  forumGeneration,
  forumPreviewSession,
  forumApp,
  forumDetailPage,
  forumReplyList,
  forumPreviewPage,
  previewPanel,
  previewDrafts,
  routeScroll,
  phoneStore,
  scopeCodec,
  fileRepository,
] = await Promise.all([
  readSource('src/store/forum.ts'),
  readSource('src/core/forumGeneration.ts'),
  readSource('src/apps/forum/useForumPreviewSession.ts'),
  readSource('src/apps/forum/ForumApp.vue'),
  readSource('src/apps/forum/ForumThreadDetailPage.vue'),
  readSource('src/apps/forum/ForumReplyList.vue'),
  readSource('src/apps/forum/ForumPreviewPage.vue'),
  readSource('src/components/GenerationPreviewPanel.vue'),
  readSource('src/util/previewDrafts.ts'),
  readSource('src/composables/usePhoneRouteScroll.ts'),
  readSource('src/store/phone.ts'),
  readSource('src/util/scopeStorageCodec.ts'),
  readSource('src/store/fileRepository.ts'),
]);

test('forum reply persistence batches appended replies in one mutation instead of looping createReply', () => {
  assert.match(forumStore, /function appendReplies\([\s\S]*?const createdReplies: ForumReply\[\] = replies\.map\(/u);
  assert.match(forumStore, /const nextReplies = \[\.\.\.version\.replies, \.\.\.createdReplies\];/u);
  assert.doesNotMatch(forumStore, /function appendReplies\([\s\S]*?replies\.forEach\(reply => \{\s*const created = createReply/u);
  assert.match(forumGeneration, /forumStore\.appendReplies\s*\?/u);
  assert.match(forumPreviewSession, /options\.store\.appendReplies\(/u);
});

test('forum generation pages use lightweight capture reset key instead of running buildGenerationPreview reactively', () => {
  assert.match(forumApp, /const forumCaptureResetKey = computed\(/u);
  assert.match(forumApp, /:capture-reset-key="forumCaptureResetKey"/u);
  assert.doesNotMatch(forumApp, /buildGenerationPreview\(/u);
  assert.match(forumApp, /const viewedRepliesSource = computed\(/u);
});

test('forum detail and reply list stabilize identity props, memoize formatted floors, and isolate offscreen floors', () => {
  assert.match(forumDetailPage, /const displayIdentity = computed\(\(\) => \[props\.thread\.id, props\.viewedVersionId\]\);/u);
  assert.match(forumDetailPage, /:display-identity="displayIdentity"/u);
  assert.match(forumDetailPage, /:regex-identity="displayIdentity"/u);
  assert.doesNotMatch(forumDetailPage, /:display-identity="\[thread\.id, viewedVersionId\]"/u);
  assert.doesNotMatch(forumDetailPage, /:regex-identity="\[thread\.id, viewedVersionId\]"/u);
  assert.match(forumReplyList, /const formattedReplyContents = computed\(/u);
  assert.match(forumReplyList, /content-visibility:\s*auto;/u);
});

test('forum replies preview skips unused markdown rendering and avoids redundant preview draft reload loops', () => {
  assert.match(previewPanel, /renderMarkdownEnabled\?: boolean;/u);
  assert.match(forumPreviewPage, /:render-markdown-enabled="action === 'thread'"/u);
  assert.match(previewDrafts, /let suppressNextDraftPersist = false;/u);
  assert.match(previewDrafts, /if \(options\.getPreview\(\) && activeDraftId\.value && previewDrafts\.getPreviewDraftById\(activeDraftId\.value\)\)/u);
});

test('route scroll skips non-container leaf tags and skips retries when there is no snapshot to restore', () => {
  assert.match(routeScroll, /nonScrollableTags\.has\(element\.tagName\)/u);
  assert.match(routeScroll, /if \(!snapshot \|\| \(!snapshot\.screenTop && !snapshot\.regions\.some\(top => top > 0\)\)\) return;/u);
  assert.match(phoneStore, /if \(stillGenerating\) \{\s*replacePage\(page, title, params\);/u);
});

test('scopeStorageCodec compares mirrored forum reply arrays structurally without stringify and round-trips 100 replies', () => {
  assert.doesNotMatch(scopeCodec, /JSON\.stringify\(left\) === JSON\.stringify\(right\)/u);

  const replies = Array.from({ length: 100 }, (_, index) => ({
    author: index % 7 === 0 ? '楼主' : `路人${index + 1}`,
    content: `第 ${index + 1} 楼的论坛讨论正文，用于验证大帖子的结构比较与镜像去重。`,
    createdAt: '2026-12-28T01:00:00.000Z',
    id: `forum_reply_${index}`,
    isOriginalPoster: index % 7 === 0,
    updatedAt: '2026-12-28T01:00:00.000Z',
  }));
  const scope = {
    boards: [
      {
        createdAt: '2026-12-28T01:00:00.000Z',
        id: 'board_1',
        name: '灌水区',
        threads: [
          {
            activeVersionId: 'ver_1',
            author: '楼主',
            boardId: 'board_1',
            content: '主楼正文',
            createdAt: '2026-12-28T01:00:00.000Z',
            favorite: false,
            id: 'thread_1',
            replies: replies.map(item => ({ ...item })),
            title: '长贴性能测试',
            updatedAt: '2026-12-28T01:00:00.000Z',
            versions: [
              {
                author: '楼主',
                content: '主楼正文',
                createdAt: '2026-12-28T01:00:00.000Z',
                id: 'ver_1',
                origin: 'original',
                replies: replies.map(item => ({ ...item })),
                title: '长贴性能测试',
                updatedAt: '2026-12-28T01:00:00.000Z',
              },
            ],
          },
        ],
        typeId: '',
        typeName: '',
        typePrompt: '',
        updatedAt: '2026-12-28T01:00:00.000Z',
      },
    ],
    failedDrafts: [],
  };

  const encoded = encodeScopePayload(scope);
  const encodedThread = encoded.data.boards[0].threads[0];
  assert.equal(encodedThread.$mirrorActive, true);
  assert.deepEqual(encodedThread.replies, []);

  const decoded = decodeScopePayload(encoded);
  assert.equal(decoded.boards[0].threads[0].replies.length, 100);
  assert.equal(decoded.boards[0].threads[0].replies[99].content, replies[99].content);
});

test('file repository yields during large snapshot encoding and waits out post-generation cooldown', () => {
  assert.match(fileRepository, /AUTO_POST_GENERATION_COOLDOWN_MS/u);
  assert.match(fileRepository, /async function bytesToBase64Async\(/u);
  assert.match(fileRepository, /generationTasks\.hasRunningTasks/u);
});
