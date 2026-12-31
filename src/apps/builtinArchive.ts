import type { PhoneArchiveDomain, PhoneArchiveProvider } from '@/core/appRegistry';
import { diaryField } from '@/store/diary';
import { extrasField } from '@/store/extras';
import { forumField } from '@/store/forum';
import { lettersField } from '@/store/letters';
import { summaryField } from '@/store/summary';
import { theaterField } from '@/store/theater';

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asRecordList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  const result: Record<string, unknown>[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const record = asRecord(value[index]);
    if (record) result.push(record);
  }
  return result;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNumber(value: unknown, fallback = 1): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function makeDomain(
  appId: string,
  label: string,
  collectionLabel: string,
  itemLabel: string,
  collections: number,
  entries: PhoneArchiveDomain['entries'],
): PhoneArchiveDomain {
  return { appId, collectionLabel, collections, entries, itemLabel, items: entries.length, label };
}

export function createSummaryArchiveProvider(): PhoneArchiveProvider {
  return {
    appId: 'summary',
    collectionLabel: '总结集',
    field: summaryField,
    itemLabel: '总结',
    label: '总结',
    collect(raw) {
      const books = asRecordList(asRecord(raw)?.books);
      const entries = books.flatMap(book => {
        const bookTitle = asString(book.title);
        return asRecordList(book.entries).map(entry => ({
          id: asString(entry.id),
          subtitle: `${bookTitle} · ${asString(entry.rangeLabel)}`,
          title: asString(entry.title),
        }));
      });
      return makeDomain('summary', '总结', '总结集', '总结', books.length, entries);
    },
  };
}

export function createDiaryArchiveProvider(): PhoneArchiveProvider {
  return {
    appId: 'diary',
    collectionLabel: '日记本',
    field: diaryField,
    itemLabel: '篇',
    label: '日记',
    collect(raw) {
      const books = asRecordList(asRecord(raw)?.books);
      const entries = books.flatMap(book => {
        const bookTitle = asString(book.title);
        return asRecordList(book.entries).map(entry => {
          const occurredAt = asString(entry.occurredAt);
          return {
            id: asString(entry.id),
            subtitle: `${bookTitle}${occurredAt ? ` · ${occurredAt}` : ''}`,
            title: asString(entry.title),
          };
        });
      });
      return makeDomain('diary', '日记', '日记本', '篇', books.length, entries);
    },
  };
}

export function createExtrasArchiveProvider(): PhoneArchiveProvider {
  return {
    appId: 'extras',
    collectionLabel: '书本',
    field: extrasField,
    itemLabel: '章/总结',
    label: '番外',
    collect(raw) {
      const books = asRecordList(asRecord(raw)?.books);
      const entries = books.flatMap(book => {
        const bookTitle = asString(book.title);
        return [
          ...asRecordList(book.chapters).map(chapter => ({
            id: asString(chapter.id),
            subtitle: bookTitle,
            title: `第 ${asNumber(chapter.chapterNumber, 1)} 章 · ${asString(chapter.title)}`,
          })),
          ...asRecordList(book.summaries).map(summary => ({
            id: asString(summary.id),
            subtitle: `${bookTitle} · ${Array.isArray(summary.coveredChapterIds) ? summary.coveredChapterIds.length : 0} 章`,
            title: '章节总结',
          })),
        ];
      });
      return makeDomain('extras', '番外', '书本', '章/总结', books.length, entries);
    },
  };
}

export function createForumArchiveProvider(): PhoneArchiveProvider {
  return {
    appId: 'forum',
    collectionLabel: '板块',
    field: forumField,
    itemLabel: '主题帖',
    label: '论坛',
    collect(raw) {
      const boards = asRecordList(asRecord(raw)?.boards);
      const entries = boards.flatMap(board => {
        const boardName = asString(board.name);
        return asRecordList(board.threads).map(thread => ({
          id: asString(thread.id),
          subtitle: `${boardName} · ${asString(thread.author)}`,
          title: asString(thread.title),
        }));
      });
      return makeDomain('forum', '论坛', '板块', '主题帖', boards.length, entries);
    },
  };
}

export function createTheaterArchiveProvider(): PhoneArchiveProvider {
  return {
    appId: 'theater',
    collectionLabel: '合集',
    field: theaterField,
    itemLabel: '篇',
    label: '小剧场',
    collect(raw) {
      const rawEntries = asRecordList(asRecord(raw)?.entries);
      const entries = rawEntries.map(entry => ({
        id: asString(entry.id),
        subtitle: asString(entry.typeName),
        title: asString(entry.title),
      }));
      return makeDomain('theater', '小剧场', '合集', '篇', rawEntries.length ? 1 : 0, entries);
    },
  };
}

export function createLettersArchiveProvider(): PhoneArchiveProvider {
  return {
    appId: 'letters',
    collectionLabel: '信箱',
    field: lettersField,
    itemLabel: '封',
    label: '书信',
    collect(raw) {
      const books = asRecordList(asRecord(raw)?.books);
      const entries = books.flatMap(book => {
        const bookTitle = asString(book.title);
        return asRecordList(book.entries).map(entry => {
          const senderName = asString(asRecord(entry.sender)?.name);
          const receiverName = asString(asRecord(entry.receiver)?.name);
          return {
            id: asString(entry.id),
            subtitle: `${bookTitle} · ${senderName} → ${receiverName}`,
            title: asString(entry.title),
          };
        });
      });
      return makeDomain('letters', '书信', '信箱', '封', books.length, entries);
    },
  };
}
