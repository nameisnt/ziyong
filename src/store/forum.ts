import { useChatScopedDomain } from '@/store/chatScoped';
import { useRegexDisplayStore } from '@/apps/regex-display/store';
import { createFailedDraftCollection } from '@/store/failedDrafts';
import {
  type ForumBoard,
  type ForumReply,
  type ForumThread,
  type ForumThreadVersion,
  ForumScopeDataSchema,
} from '@/type/forum';
import { createContentVersion, resolveContentVersion } from '@/util/contentVersions';
import {
  isContentVersionFavorited,
  toggleContentVersionFavorite,
} from '@/util/contentVersionFavorites';
import {
  activateContentVersion,
  appendContentVersion,
  clearContentVersionReasonings,
  deleteContentVersion,
  deleteContentVersions,
  keepOnlyContentVersion,
  updateContentVersion,
} from '@/util/contentVersionStore';
import { validateInplace } from '@/util/zod';
import { captureContentCleanupSnapshot } from '@/util/contentCleanup';
import type { ContentCleanupSnapshot } from '@/type/contentVersion';

export const forumField = 'sillytavern_phone_forum';

export function resolveForumTypeName(
  board: { typeId?: string; typeName?: string; typePrompt?: string },
  resolvePromptName?: (typeId: string) => string | undefined,
) {
  const liveName = board.typeId ? resolvePromptName?.(board.typeId)?.trim() : '';
  if (liveName) return liveName;
  const savedName = board.typeName?.trim();
  if (savedName) return savedName;
  return board.typePrompt?.trim() ? '自定义' : '';
}

function nowIso() {
  return new Date().toISOString();
}

function createId(prefix: string) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeName(name: string) {
  return name.trim().toLowerCase();
}

type ForumBoardInput = Pick<ForumBoard, 'name'> & Partial<Pick<ForumBoard, 'typeId' | 'typeName' | 'typePrompt'>>;

export const useForumStore = defineStore('forum', () => {
  const { data, flushCurrentScope, loading, rehydrateFromSettings, resetCurrentScope, scopeKey, switchScope } =
    useChatScopedDomain({
    field: forumField,
    schema: ForumScopeDataSchema,
    createDefault: () => validateInplace(ForumScopeDataSchema, {}),
  });

  const boards = computed(() => data.value.boards);
  const { createFailedDraft, deleteFailedDraft, failedDrafts, getFailedDraft, updateFailedDraft } =
    createFailedDraftCollection(data, 'forum_failed');

  function getBoard(boardId: string) {
    return boards.value.find(board => board.id === boardId) ?? null;
  }

  function getThread(boardId: string, threadId: string) {
    return getBoard(boardId)?.threads.find(thread => thread.id === threadId) ?? null;
  }

  function getReply(boardId: string, threadId: string, replyId: string, versionId = '') {
    const thread = getThread(boardId, threadId);
    const version = versionId ? thread?.versions.find(item => item.id === versionId) : null;
    return (version?.replies || thread?.replies || []).find(reply => reply.id === replyId) ?? null;
  }

  function findBoardByName(name: string) {
    const normalized = normalizeName(name);
    return boards.value.find(board => normalizeName(board.name) === normalized) ?? null;
  }

  function createBoard(input: ForumBoardInput) {
    const timestamp = nowIso();
    const typePrompt = input.typePrompt?.trim() || '';
    const board: ForumBoard = {
      id: createId('forum_board'),
      name: input.name.trim() || '未命名板块',
      typeId: input.typeId?.trim() || '',
      typeName: input.typeName?.trim() || (typePrompt ? '自定义' : ''),
      typePrompt,
      threads: [],
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    data.value.boards = [board, ...data.value.boards];
    return board;
  }

  function ensureBoard(name: string, typePrompt?: string, type?: Partial<Pick<ForumBoard, 'typeId' | 'typeName'>>) {
    const existing = findBoardByName(name);
    if (existing) return existing;
    return createBoard({ name, typeId: type?.typeId, typeName: type?.typeName, typePrompt });
  }

  function updateBoard(boardId: string, input: ForumBoardInput) {
    const board = getBoard(boardId);
    if (!board) return null;
    board.name = input.name.trim() || board.name;
    board.typeId = input.typeId?.trim() || '';
    board.typePrompt = input.typePrompt?.trim() || '';
    board.typeName = input.typeName?.trim() || (board.typePrompt ? '自定义' : '');
    board.updatedAt = nowIso();
    return board;
  }

  function deleteBoard(boardId: string) {
    getBoard(boardId)?.threads.forEach(thread => useRegexDisplayStore().deleteContentUsages('forum', [thread.id]));
    data.value.boards = data.value.boards.filter(board => board.id !== boardId);
  }

  function createThread(
    boardId: string,
    input: Pick<ForumThread, 'title' | 'author' | 'content'> &
      Partial<Pick<ForumThread, 'favorite' | 'generationRecord' | 'generationReplay' | 'replies'>> & { cleanup?: ContentCleanupSnapshot },
  ) {
    const board = getBoard(boardId);
    if (!board) return null;
    const timestamp = nowIso();
    const thread: ForumThread = {
      id: createId('forum_thread'),
      boardId,
      title: input.title.trim() || '未命名帖子',
      author: input.author.trim() || '匿名',
      content: input.content.trim(),
      favorite: Boolean(input.favorite),
      replies: (input.replies || []).map(reply => markRaw({ ...reply })),
      generationRecord: input.generationRecord,
      generationReplay: input.generationReplay,
      activeVersionId: '',
      versions: [],
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const version = createContentVersion<ForumThreadVersion>('forum_thread_version', {
      author: thread.author,
      cleanup: input.cleanup ?? captureContentCleanupSnapshot(),
      content: thread.content,
      favorite: thread.favorite,
      generationRecord: thread.generationRecord,
      generationReplay: thread.generationReplay,
      origin: 'original',
      replies: thread.replies.map(reply => ({ ...reply })),
      title: thread.title,
    });
    thread.versions = [version];
    thread.activeVersionId = version.id;
    board.threads = [thread, ...board.threads];
    board.updatedAt = timestamp;
    return { board, thread };
  }

  function updateThread(boardId: string, threadId: string, input: Pick<ForumThread, 'title' | 'author' | 'content'>) {
    const board = getBoard(boardId);
    const thread = getThread(boardId, threadId);
    if (!board || !thread) return null;
    const timestamp = nowIso();
    thread.title = input.title.trim() || thread.title;
    thread.author = input.author.trim() || thread.author;
    thread.content = input.content.trim();
    const activeVersion = resolveContentVersion(thread.versions, thread.activeVersionId);
    if (activeVersion) {
      activeVersion.author = thread.author;
      activeVersion.title = thread.title;
      activeVersion.content = thread.content;
    }
    thread.updatedAt = timestamp;
    board.updatedAt = timestamp;
    return thread;
  }

  function applyThreadVersion(thread: ForumThread, board: ForumBoard) {
    const version = resolveContentVersion(thread.versions, thread.activeVersionId);
    if (version) {
      thread.author = version.author;
      thread.title = version.title;
      thread.content = version.content;
      thread.favorite = isContentVersionFavorited(thread, version.id);
      thread.generationRecord = version.generationRecord;
      thread.generationReplay = version.generationReplay;
      thread.replies = (version.replies || thread.replies).map(reply => ({ ...reply }));
    }
    thread.updatedAt = nowIso();
    board.updatedAt = thread.updatedAt;
  }

  function appendThreadVersion(
    boardId: string,
    threadId: string,
    input: Pick<ForumThreadVersion, 'title' | 'author' | 'content' | 'cleanup'> &
      Partial<Pick<ForumThreadVersion, 'generationRecord' | 'generationReplay' | 'replies'>>,
  ) {
    const board = getBoard(boardId);
    const thread = getThread(boardId, threadId);
    if (!board || !thread) return null;
    const version = appendContentVersion<ForumThreadVersion>(thread, 'forum_thread_version', {
      createOriginal: () => ({
        author: thread.author,
        content: thread.content,
        createdAt: thread.createdAt,
        generationRecord: thread.generationRecord,
        generationReplay: thread.generationReplay,
        replies: thread.replies.map(reply => ({ ...reply })),
        title: thread.title,
      }),
      buildVersion: () => ({
        author: input.author.trim() || thread.author,
        cleanup: input.cleanup ?? captureContentCleanupSnapshot(),
        content: input.content.trim(),
        generationRecord: input.generationRecord,
        generationReplay: input.generationReplay,
        replies: (input.replies || thread.replies).map(reply => ({ ...reply })),
        title: input.title.trim() || thread.title,
      }),
      onVersionsChanged: versions => useRegexDisplayStore().migrateOriginalUsage('forum', thread.id, versions),
      syncFromVersion: () => applyThreadVersion(thread, board),
    });
    return { board, thread, version };
  }

  function activateThreadVersion(boardId: string, threadId: string, versionId: string) {
    const board = getBoard(boardId);
    const thread = getThread(boardId, threadId);
    if (!board || !thread) return null;
    const version = activateContentVersion(thread, versionId, () => applyThreadVersion(thread, board));
    return version ? thread : null;
  }

  function updateThreadVersion(
    boardId: string,
    threadId: string,
    versionId: string,
    input: Pick<ForumThreadVersion, 'title' | 'author' | 'content'>,
  ) {
    const board = getBoard(boardId);
    const thread = getThread(boardId, threadId);
    const current = thread?.versions.find(item => item.id === versionId);
    if (!board || !thread || !current) return null;
    const version = updateContentVersion(
      thread,
      versionId,
      {
        author: input.author.trim() || current.author,
        content: input.content.trim(),
        title: input.title.trim() || current.title,
      },
      () => applyThreadVersion(thread, board),
    );
    return version ? thread : null;
  }

  function deleteThreadVersion(boardId: string, threadId: string, versionId: string) {
    const board = getBoard(boardId);
    const thread = getThread(boardId, threadId);
    if (!board || !thread) return null;
    const activeVersion = deleteContentVersion(thread, versionId, () => applyThreadVersion(thread, board), {
      onVersionRemoved: removedId => useRegexDisplayStore().deleteContentUsages('forum', [threadId, removedId]),
    });
    return activeVersion ? { activeVersion, thread } : null;
  }

  function keepOnlyThreadVersion(boardId: string, threadId: string, versionId: string) {
    const board = getBoard(boardId);
    const thread = getThread(boardId, threadId);
    if (!board || !thread) return null;
    const kept = keepOnlyContentVersion(thread, versionId, () => applyThreadVersion(thread, board), {
      onVersionRemoved: removedId => useRegexDisplayStore().deleteContentUsages('forum', [threadId, removedId]),
    });
    return kept ? { activeVersion: kept.keptVersion, thread } : null;
  }

  function deleteThreadVersions(boardId: string, threadId: string, versionIds: readonly string[]) {
    const board = getBoard(boardId);
    const thread = getThread(boardId, threadId);
    if (!board || !thread) return null;
    const result = deleteContentVersions(thread, versionIds, () => applyThreadVersion(thread, board), {
      onVersionRemoved: removedId => useRegexDisplayStore().deleteContentUsages('forum', [threadId, removedId]),
    });
    return result ? { activeVersion: result.activeVersion, removedCount: result.removedCount, thread } : null;
  }

  function clearThreadVersionReasonings(boardId: string, threadId: string, versionIds: readonly string[]) {
    const board = getBoard(boardId);
    const thread = getThread(boardId, threadId);
    if (!board || !thread) return { removedCount: 0 };
    return clearContentVersionReasonings(thread, versionIds, () => applyThreadVersion(thread, board));
  }

  function deleteThread(boardId: string, threadId: string) {
    const board = getBoard(boardId);
    if (!board) return;
    useRegexDisplayStore().deleteContentUsages('forum', [threadId]);
    board.threads = board.threads.filter(thread => thread.id !== threadId);
    board.updatedAt = nowIso();
  }

  function toggleFavorite(boardId: string, threadId: string, versionId = '') {
    const board = getBoard(boardId);
    const thread = getThread(boardId, threadId);
    if (!board || !thread) return;
    const timestamp = nowIso();
    toggleContentVersionFavorite(thread, versionId, timestamp);
    board.updatedAt = timestamp;
  }

  function createReply(
    boardId: string,
    threadId: string,
    input: Pick<ForumReply, 'author' | 'content' | 'isOriginalPoster'> &
      Partial<Pick<ForumReply, 'parentReplyId' | 'source'>>,
    versionId = '',
  ) {
    return appendReplies(boardId, threadId, [input], versionId)[0] ?? null;
  }

  function appendReplies(
    boardId: string,
    threadId: string,
    replies: Array<
      Pick<ForumReply, 'author' | 'content' | 'isOriginalPoster'> &
        Partial<Pick<ForumReply, 'parentReplyId' | 'source'>>
    >,
    versionId = '',
  ) {
    if (!replies.length) return [];
    const board = getBoard(boardId);
    const thread = getThread(boardId, threadId);
    if (!board || !thread) return [];
    const timestamp = nowIso();
    const createdReplies: ForumReply[] = replies.map((input, index) =>
      markRaw({
        id: `${createId('forum_reply')}_${index}`,
        author: input.author.trim() || '匿名',
        content: input.content.trim(),
        isOriginalPoster: input.isOriginalPoster,
        parentReplyId: input.parentReplyId?.trim() || undefined,
        source: input.source ? markRaw(input.source) : undefined,
        createdAt: timestamp,
        updatedAt: timestamp,
      }),
    );
    const version = versionId ? thread.versions.find(item => item.id === versionId) : null;
    if (version) {
      const nextReplies = [...version.replies, ...createdReplies];
      version.replies = nextReplies;
      if (version.id === thread.activeVersionId) {
        thread.replies = nextReplies.map(item => markRaw({ ...item }));
      }
    } else {
      const nextReplies = [...thread.replies, ...createdReplies];
      thread.replies = nextReplies;
      const activeVersion = thread.versions.find(item => item.id === thread.activeVersionId);
      if (activeVersion) {
        activeVersion.replies = nextReplies.map(item => markRaw({ ...item }));
      }
    }
    if (!version || version.id === thread.activeVersionId) {
      thread.updatedAt = timestamp;
      board.updatedAt = timestamp;
    }
    return createdReplies;
  }

  function updateReply(
    boardId: string,
    threadId: string,
    replyId: string,
    input: Pick<ForumReply, 'author' | 'content' | 'isOriginalPoster'> & Partial<Pick<ForumReply, 'parentReplyId'>>,
    versionId = '',
  ) {
    const board = getBoard(boardId);
    const thread = getThread(boardId, threadId);
    const reply = getReply(boardId, threadId, replyId, versionId);
    if (!board || !thread || !reply) return null;
    const timestamp = nowIso();
    const updatedReply: ForumReply = markRaw({
      ...reply,
      author: input.author.trim() || reply.author,
      content: input.content.trim(),
      isOriginalPoster: input.isOriginalPoster,
      parentReplyId: input.parentReplyId?.trim() || undefined,
      updatedAt: timestamp,
    });
    const version = versionId ? thread.versions.find(item => item.id === versionId) : null;
    if (version) {
      const nextReplies = version.replies.map(item => (item.id === replyId ? updatedReply : item));
      version.replies = nextReplies;
      if (version.id === thread.activeVersionId) {
        thread.replies = nextReplies.map(item => markRaw({ ...item }));
      }
    } else {
      const nextReplies = thread.replies.map(item => (item.id === replyId ? updatedReply : item));
      thread.replies = nextReplies;
      const activeVersion = thread.versions.find(item => item.id === thread.activeVersionId);
      if (activeVersion) activeVersion.replies = nextReplies.map(item => markRaw({ ...item }));
    }
    if (!version || version.id === thread.activeVersionId) {
      thread.updatedAt = timestamp;
      board.updatedAt = timestamp;
    }
    return updatedReply;
  }

  function deleteReply(boardId: string, threadId: string, replyId: string, versionId = '') {
    const board = getBoard(boardId);
    const thread = getThread(boardId, threadId);
    if (!board || !thread) return;
    const version = versionId ? thread.versions.find(item => item.id === versionId) : null;
    const replies = version?.replies || thread.replies;
    useRegexDisplayStore().deleteContentUsages('forum-reply', [
      threadId,
      version?.id || thread.activeVersionId,
      replyId,
    ]);
    const nextReplies = replies
      .filter(reply => reply.id !== replyId)
      .map(reply => (reply.parentReplyId === replyId ? markRaw({ ...reply, parentReplyId: undefined }) : reply));
    if (version) {
      version.replies = nextReplies;
      if (version.id === thread.activeVersionId) thread.replies = nextReplies.map(reply => markRaw({ ...reply }));
    } else {
      thread.replies = nextReplies;
      const activeVersion = thread.versions.find(item => item.id === thread.activeVersionId);
      if (activeVersion) activeVersion.replies = nextReplies.map(reply => markRaw({ ...reply }));
    }
    if (!version || version.id === thread.activeVersionId) {
      thread.updatedAt = nowIso();
      board.updatedAt = thread.updatedAt;
    }
  }

  return {
    activateThreadVersion,
    appendThreadVersion,
    appendReplies,
    boards,
    createBoard,
    createFailedDraft,
    createReply,
    createThread,
    data,
    deleteBoard,
    deleteFailedDraft,
    deleteReply,
    deleteThread,
    clearThreadVersionReasonings,
    deleteThreadVersion,
    deleteThreadVersions,
    keepOnlyThreadVersion,
    ensureBoard,
    failedDrafts,
    findBoardByName,
    flushCurrentScope,
    getBoard,
    getFailedDraft,
    getReply,
    getThread,
    loading,
    rehydrateFromSettings,
    resetCurrentScope,
    scopeKey,
    switchScope,
    toggleFavorite,
    updateBoard,
    updateFailedDraft,
    updateReply,
    updateThread,
    updateThreadVersion,
  };
});
