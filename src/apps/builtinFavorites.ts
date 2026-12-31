import type { PhoneFavoriteItem } from '@/core/appRegistry';
import { useDiaryStore } from '@/store/diary';
import { resolveExtraTypeName, useExtrasStore } from '@/store/extras';
import { useForumStore } from '@/store/forum';
import { useLettersStore } from '@/store/letters';
import { usePhoneStore } from '@/store/phone';
import { areChatScopeKeysEquivalent } from '@/store/chatScoped';
import { parseChatScopeKey } from '@/util/chatArchive';
import {
  formatFavoriteVersionLabel,
  getFavoritedContentVersions,
  hasContentVersion,
  isContentVersionFavorited,
  resolveFavoriteVersionUpdatedAt,
} from '@/util/contentVersionFavorites';
import { usePromptStore } from '@/store/prompts';
import { useReaderStore } from '@/store/reader';
import { useSummaryStore } from '@/store/summary';
import { resolveTheaterTypeName, useTheaterStore } from '@/store/theater';
import {
  formatDiaryDisplayTitle,
  formatExtraChapterDisplayTitle,
  formatForumDisplayTitle,
  formatTheaterDisplayTitle,
} from '@/util/referenceTitleBadges';

function compactPreview(content: string) {
  return content.replace(/\s+/g, ' ').trim().slice(0, 96);
}

function joinSubtitleParts(parts: Array<string | undefined>) {
  return parts.map(part => part?.trim() || '').filter(Boolean).join(' · ');
}

export function createSummaryFavoriteItems(): PhoneFavoriteItem[] {
  const phone = usePhoneStore();
  const summary = useSummaryStore();
  const items: PhoneFavoriteItem[] = [];

  summary.books.forEach(book => {
    book.entries.forEach(entry => {
      getFavoritedContentVersions(entry).forEach(({ totalVersions, version, versionId, versionIndex }) => {
        const title = version?.title || entry.title;
        items.push({
          key: versionId ? `summary:${book.id}:${entry.id}:${versionId}` : `summary:${book.id}:${entry.id}`,
          appId: 'summary',
          bookId: book.id,
          entryId: entry.id,
          title,
          preview: compactPreview(version?.content ?? entry.content),
          bookTitle: book.title,
          subtitle: joinSubtitleParts([entry.rangeLabel, formatFavoriteVersionLabel(versionIndex, totalVersions)]),
          updatedAt: resolveFavoriteVersionUpdatedAt(entry, version),
          exists: () => hasContentVersion(summary.getEntry(book.id, entry.id), versionId),
          open: () =>
            phone.pushRoute(
              'summary',
              'entry',
              title,
              { bookId: book.id, entryId: entry.id, ...(versionId ? { versionId } : {}) },
              'favorites',
            ),
          removeFavorite: () => {
            const current = summary.getEntry(book.id, entry.id);
            if (current && isContentVersionFavorited(current, versionId)) {
              summary.toggleFavorite(book.id, entry.id, versionId);
            }
          },
        });
      });
    });
  });

  return items;
}

export function createDiaryFavoriteItems(): PhoneFavoriteItem[] {
  const diary = useDiaryStore();
  const phone = usePhoneStore();
  const items: PhoneFavoriteItem[] = [];

  diary.books.forEach(book => {
    book.entries.forEach(entry => {
      const readerNames = entry.readers?.map(reader => reader.name).join('、');
      getFavoritedContentVersions(entry).forEach(({ totalVersions, version, versionId, versionIndex }) => {
        const rawTitle = version?.title || entry.title;
        items.push({
          key: versionId ? `diary:${book.id}:${entry.id}:${versionId}` : `diary:${book.id}:${entry.id}`,
          appId: 'diary',
          bookId: book.id,
          entryId: entry.id,
          title: formatDiaryDisplayTitle(
            entry,
            version ? { generationRecord: version.generationRecord, title: version.title } : undefined,
          ),
          preview: compactPreview(version?.content ?? entry.content),
          bookTitle: book.title,
          subtitle: joinSubtitleParts([
            readerNames || entry.perspective.name,
            formatFavoriteVersionLabel(versionIndex, totalVersions),
          ]),
          updatedAt: resolveFavoriteVersionUpdatedAt(entry, version),
          exists: () => hasContentVersion(diary.getEntry(book.id, entry.id), versionId),
          open: () =>
            phone.pushRoute(
              'diary',
              'entry',
              rawTitle,
              { bookId: book.id, entryId: entry.id, ...(versionId ? { versionId } : {}) },
              'favorites',
            ),
          removeFavorite: () => {
            const current = diary.getEntry(book.id, entry.id);
            if (current && isContentVersionFavorited(current, versionId)) {
              diary.toggleFavorite(book.id, entry.id, versionId);
            }
          },
        });
      });
    });
  });

  return items;
}

export function createExtrasFavoriteItems(): PhoneFavoriteItem[] {
  const extras = useExtrasStore();
  const phone = usePhoneStore();
  const prompts = usePromptStore();
  const items: PhoneFavoriteItem[] = [];

  extras.books.forEach(book => {
    const typeName = resolveExtraTypeName(book, id => {
      const prompt = prompts.getTypePrompt(id);
      return prompt?.domain === 'extras' ? prompt.name : undefined;
    });
    book.chapters.forEach(chapter => {
      getFavoritedContentVersions(chapter).forEach(({ totalVersions, version, versionId, versionIndex }) => {
        const rawTitle = version?.title || chapter.title;
        items.push({
          key: versionId ? `extras:${book.id}:${chapter.id}:${versionId}` : `extras:${book.id}:${chapter.id}`,
          appId: 'extras',
          bookId: book.id,
          entryId: chapter.id,
          title: formatExtraChapterDisplayTitle(
            chapter,
            version ? { generationRecord: version.generationRecord, title: version.title } : undefined,
          ),
          preview: compactPreview(version?.content ?? chapter.content),
          bookTitle: book.title,
          subtitle: joinSubtitleParts([
            `${typeName} · 第 ${chapter.chapterNumber} 章`,
            formatFavoriteVersionLabel(versionIndex, totalVersions),
          ]),
          updatedAt: resolveFavoriteVersionUpdatedAt(chapter, version),
          exists: () => hasContentVersion(extras.getChapter(book.id, chapter.id), versionId),
          open: () =>
            phone.pushRoute(
              'extras',
              'chapter',
              rawTitle,
              { bookId: book.id, chapterId: chapter.id, ...(versionId ? { versionId } : {}) },
              'favorites',
            ),
          removeFavorite: () => {
            const current = extras.getChapter(book.id, chapter.id);
            if (current && isContentVersionFavorited(current, versionId)) {
              extras.toggleFavorite(book.id, chapter.id, versionId);
            }
          },
        });
      });
    });
  });

  return items;
}

export function createForumFavoriteItems(): PhoneFavoriteItem[] {
  const forum = useForumStore();
  const phone = usePhoneStore();
  const items: PhoneFavoriteItem[] = [];

  forum.boards.forEach(board => {
    board.threads.forEach(thread => {
      getFavoritedContentVersions(thread).forEach(({ totalVersions, version, versionId, versionIndex }) => {
        const rawTitle = version?.title || thread.title;
        const author = version?.author || thread.author;
        const replyCount = (version?.replies ?? thread.replies).length;
        items.push({
          key: versionId ? `forum:${board.id}:${thread.id}:${versionId}` : `forum:${board.id}:${thread.id}`,
          appId: 'forum',
          bookId: board.id,
          entryId: thread.id,
          title: formatForumDisplayTitle(
            thread,
            version
              ? {
                  generationRecord: version.generationRecord,
                  generationReplay: version.generationReplay,
                  title: version.title,
                }
              : undefined,
          ),
          preview: compactPreview(version?.content ?? thread.content),
          bookTitle: board.name,
          subtitle: joinSubtitleParts([
            `${author} · ${replyCount} 条回复`,
            formatFavoriteVersionLabel(versionIndex, totalVersions),
          ]),
          updatedAt: resolveFavoriteVersionUpdatedAt(thread, version),
          exists: () => hasContentVersion(forum.getThread(board.id, thread.id), versionId),
          open: () =>
            phone.pushRoute(
              'forum',
              'thread',
              rawTitle,
              { boardId: board.id, threadId: thread.id, ...(versionId ? { versionId } : {}) },
              'favorites',
            ),
          removeFavorite: () => {
            const current = forum.getThread(board.id, thread.id);
            if (current && isContentVersionFavorited(current, versionId)) {
              forum.toggleFavorite(board.id, thread.id, versionId);
            }
          },
        });
      });
    });
  });

  return items;
}

export function createTheaterFavoriteItems(): PhoneFavoriteItem[] {
  const phone = usePhoneStore();
  const prompts = usePromptStore();
  const theater = useTheaterStore();
  const items: PhoneFavoriteItem[] = [];

  theater.entries.forEach(entry => {
    const typeName = resolveTheaterTypeName(entry, id => prompts.getTypePrompt(id)?.name);
    getFavoritedContentVersions(entry).forEach(({ totalVersions, version, versionId, versionIndex }) => {
      const rawTitle = version?.title || entry.title;
      items.push({
        key: versionId ? `theater:${entry.id}:${versionId}` : `theater:${entry.id}`,
        appId: 'theater',
        entryId: entry.id,
        title: formatTheaterDisplayTitle(
          entry,
          version
            ? {
                generationRecord: version.generationRecord,
                generationReplay: version.generationReplay,
                title: version.title,
              }
            : undefined,
        ),
        preview: compactPreview(version?.content ?? entry.content),
        bookTitle: '小剧场',
        subtitle: joinSubtitleParts([typeName, formatFavoriteVersionLabel(versionIndex, totalVersions)]),
        updatedAt: resolveFavoriteVersionUpdatedAt(entry, version),
        exists: () => hasContentVersion(theater.getEntry(entry.id), versionId),
        open: () =>
          phone.pushRoute(
            'theater',
            'entry',
            rawTitle,
            { entryId: entry.id, ...(versionId ? { versionId } : {}) },
            'favorites',
          ),
        removeFavorite: () => {
          const current = theater.getEntry(entry.id);
          if (current && isContentVersionFavorited(current, versionId)) {
            theater.toggleFavorite(entry.id, versionId);
          }
        },
      });
    });
  });

  return items;
}

export function createLettersFavoriteItems(): PhoneFavoriteItem[] {
  const letters = useLettersStore();
  const phone = usePhoneStore();
  const items: PhoneFavoriteItem[] = [];

  letters.books.forEach(book => {
    book.entries.forEach(entry => {
      getFavoritedContentVersions(entry).forEach(({ totalVersions, version, versionId, versionIndex }) => {
        const title = version?.title || entry.title;
        items.push({
          key: versionId ? `letters:${book.id}:${entry.id}:${versionId}` : `letters:${book.id}:${entry.id}`,
          appId: 'letters',
          bookId: book.id,
          entryId: entry.id,
          title,
          preview: compactPreview(version?.content ?? entry.content),
          bookTitle: book.title,
          subtitle: joinSubtitleParts([
            `${entry.sender.name} -> ${entry.receiver.name}`,
            formatFavoriteVersionLabel(versionIndex, totalVersions),
          ]),
          updatedAt: resolveFavoriteVersionUpdatedAt(entry, version),
          exists: () => hasContentVersion(letters.getEntry(book.id, entry.id), versionId),
          open: () =>
            phone.pushRoute(
              'letters',
              'entry',
              title,
              { bookId: book.id, entryId: entry.id, ...(versionId ? { versionId } : {}) },
              'favorites',
            ),
          removeFavorite: () => {
            const current = letters.getEntry(book.id, entry.id);
            if (current && isContentVersionFavorited(current, versionId)) {
              letters.toggleFavorite(book.id, entry.id, versionId);
            }
          },
        });
      });
    });
  });

  return items;
}

export function createReaderFavoriteItems(): PhoneFavoriteItem[] {
  const phone = usePhoneStore();
  const reader = useReaderStore();

  return reader.settings.favorites.map(favorite => ({
    key: `reader:${favorite.id}`,
    appId: 'reader',
    entryId: favorite.messageId,
    title: favorite.title,
    preview: compactPreview(favorite.content),
    bookTitle: favorite.scopeTitle || '聊天书库',
    subtitle: favorite.sourceLabel,
    updatedAt: favorite.updatedAt || favorite.createdAt,
    exists: () => Boolean(reader.settings.favorites.find(item => item.id === favorite.id)),
    open: () => {
      const scope = parseChatScopeKey(favorite.scopeKey);
      const isCurrent = areChatScopeKeysEquivalent(favorite.scopeKey, phone.currentTavernScopeKey);
      const characterId = Number(scope.ownerId);
      const params: Record<string, string> = { messageId: favorite.messageId, readerTarget: 'current' };
      if (!isCurrent && scope.kind === 'char' && Number.isInteger(characterId)) {
        Object.assign(params, {
          characterId: String(characterId),
          chatId: scope.chatId,
          chatTitle: favorite.scopeTitle,
          ownerName: '历史角色',
          readerTarget: 'history',
        });
      }
      phone.pushRoute('reader', 'detail', favorite.title, params, 'favorites');
    },
    removeFavorite: () => reader.removeFavorite(favorite.id),
  }));
}
