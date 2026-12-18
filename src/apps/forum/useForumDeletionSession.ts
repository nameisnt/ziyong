import { useForumStore } from '@/store/forum';
import type { ForumBoard, ForumThread } from '@/type/forum';
import { deleteContentVersionWithConfirmation } from '@/util/deleteContentVersion';
import { appendReferenceDeletionWarning } from '@/util/referenceUsageCheck';

export function useForumDeletionSession(options: {
  confirmDelete: (message: string, confirmLabel: string) => Promise<boolean>;
  getActiveBoard: () => ForumBoard | null;
  getActiveThread: () => ForumThread | null;
  getViewedVersionId: () => string;
  goHome: () => void;
  navigateToBoard: (board: ForumBoard) => void;
  navigateToThread: (title: string, params: { boardId: string; threadId: string; versionId: string }) => void;
  notifySuccess: (message: string) => void;
  selectNoticeOption?: (
    message: string,
    options: {
      actions: Array<{ id: string; label: string; role?: 'danger' | 'primary' | 'soft' }>;
      kind?: 'warning';
      title?: string;
    },
  ) => Promise<string | null>;
}) {
  const forum = useForumStore();

  function collectBoardReferenceIds(board: ForumBoard | null | undefined) {
    if (!board) return [];
    return board.threads.flatMap(thread => [
      `forum:${board.id}:thread:${thread.id}:main`,
      `forum:${board.id}:thread:${thread.id}:full`,
    ]);
  }

  async function removeForumVersion(versionId: string) {
    const board = options.getActiveBoard();
    const thread = options.getActiveThread();
    if (!board || !thread) return;
    await deleteContentVersionWithConfirmation({
      versions: thread.versions,
      versionId,
      confirmNotice: (message, settings) => options.confirmDelete(message, settings.confirmLabel),
      selectNoticeOption: options.selectNoticeOption,
      entityLabel: '主题',
      note: '该版本的主楼和回复会一起删除。',
      remove: () => forum.deleteThreadVersion(board.id, thread.id, versionId),
      keepOnly: () => forum.keepOnlyThreadVersion(board.id, thread.id, versionId),
      activate: previous => {
        forum.activateThreadVersion(board.id, thread.id, previous.id);
      },
      navigate: result => {
        options.navigateToThread(result.thread.title || result.activeVersion.title, {
          boardId: board.id,
          threadId: result.thread.id,
          versionId: result.thread.activeVersionId,
        });
      },
      successMessage: '已删除当前论坛主题版本',
      notifySuccess: options.notifySuccess,
    });
  }

  async function removeBoard(boardId: string) {
    const board = forum.getBoard(boardId);
    const shouldDelete = await options.confirmDelete(
      appendReferenceDeletionWarning(
        `要删除板块“${board?.name || '未命名板块'}”吗？里面的帖子和回复都会一起删除。`,
        collectBoardReferenceIds(board),
      ),
      '删除',
    );
    if (!shouldDelete) return;
    forum.deleteBoard(boardId);
    options.notifySuccess('已删除板块');
  }

  async function removeBoards(boardIds: string[]) {
    const selected = boardIds.map(boardId => forum.getBoard(boardId)).filter((board): board is ForumBoard => Boolean(board));
    if (!selected.length) return;
    const threadCount = selected.reduce((sum, board) => sum + board.threads.length, 0);
    const shouldDelete = await options.confirmDelete(
      appendReferenceDeletionWarning(
        `要删除所选 ${selected.length} 个板块及其中 ${threadCount} 个帖子吗？回复也会一起删除。`,
        selected.flatMap(board => collectBoardReferenceIds(board)),
      ),
      '删除所选',
    );
    if (!shouldDelete) return;
    selected.forEach(board => forum.deleteBoard(board.id));
    options.notifySuccess(`已删除 ${selected.length} 个板块`);
  }

  async function removeThread(boardId: string, threadId: string) {
    const thread = forum.getThread(boardId, threadId);
    if (thread && thread.versions.length > 1) {
      await removeForumVersion(options.getViewedVersionId());
      return;
    }
    const shouldDelete = await options.confirmDelete(
      appendReferenceDeletionWarning(
        `要删除帖子“${thread?.title || '未命名帖子'}”的最后一个版本吗？主楼、回复和帖子记录会一起移除。`,
        [`forum:${boardId}:thread:${threadId}:main`, `forum:${boardId}:thread:${threadId}:full`],
      ),
      '删除',
    );
    if (!shouldDelete) return;
    forum.deleteThread(boardId, threadId);
    const board = forum.getBoard(boardId);
    if (!board) {
      options.goHome();
      options.notifySuccess('已删帖');
      return;
    }
    options.navigateToBoard(board);
    options.notifySuccess('已删帖');
  }

  return { removeBoard, removeBoards, removeForumVersion, removeThread };
}
