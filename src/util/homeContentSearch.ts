import { useDiaryStore } from '@/store/diary';
import { resolveExtraTypeName, useExtrasStore } from '@/store/extras';
import { useForumStore } from '@/store/forum';
import { useLettersStore } from '@/store/letters';
import { usePromptStore } from '@/store/prompts';
import { useSummaryStore } from '@/store/summary';
import { resolveTheaterTypeName, useTheaterStore } from '@/store/theater';
import {
  formatDiaryDisplayTitle,
  formatExtraChapterDisplayTitle,
  formatForumDisplayTitle,
  formatTheaterDisplayTitle,
} from '@/util/referenceTitleBadges';

export interface HomeContentSearchRecord {
  appId: 'diary' | 'extras' | 'forum' | 'letters' | 'summary' | 'theater';
  appLabel: string;
  content: string;
  key: string;
  page: string;
  params: Record<string, string>;
  routeTitle: string;
  subtitle: string;
  title: string;
  updatedAt: string;
}

export interface HomeContentSearchResult extends HomeContentSearchRecord {
  snippet: string;
}

export interface HomeContentSearchResponse {
  items: HomeContentSearchResult[];
  total: number;
}

function normalizeSearchBody(content: string): string {
  return content
    .replaceAll(/```[\s\S]*?```/gu, ' ')
    .replaceAll(/[#>*_`~[\]]+/gu, ' ')
    .replaceAll(/\s+/gu, ' ')
    .trim();
}

function extractMatchSnippet(content: string, normalizedQuery: string): string {
  const clean = normalizeSearchBody(content);
  if (!clean) return '';
  const lower = clean.toLocaleLowerCase();
  const hitIndex = lower.indexOf(normalizedQuery);
  if (hitIndex < 0) {
    return clean.length > 56 ? `${clean.slice(0, 56)}…` : clean;
  }
  const start = Math.max(0, hitIndex - 16);
  const end = Math.min(clean.length, hitIndex + normalizedQuery.length + 34);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}

export function searchHomeContentRecords(
  records: readonly HomeContentSearchRecord[],
  query: string,
  limit = 20,
): HomeContentSearchResponse {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return { items: [], total: 0 };

  const scored: Array<{ record: HomeContentSearchRecord; score: number }> = [];
  for (const record of records) {
    const titleLower = record.title.toLocaleLowerCase();
    const subtitleLower = `${record.appLabel} ${record.subtitle}`.toLocaleLowerCase();
    const contentLower = record.content.toLocaleLowerCase();

    let score = 0;
    if (titleLower.includes(normalizedQuery)) {
      score = titleLower.startsWith(normalizedQuery) ? 3 : 2;
    } else if (subtitleLower.includes(normalizedQuery)) {
      score = 1.5;
    } else if (contentLower.includes(normalizedQuery)) {
      score = 1;
    }

    if (score > 0) {
      scored.push({ record, score });
    }
  }

  scored.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score;
    return (right.record.updatedAt || '').localeCompare(left.record.updatedAt || '');
  });

  const maxCount = Math.max(1, limit);
  const items: HomeContentSearchResult[] = scored.slice(0, maxCount).map(({ record }) => ({
    ...record,
    snippet: extractMatchSnippet(record.content, normalizedQuery),
  }));

  return {
    items,
    total: scored.length,
  };
}

export function collectCurrentChatHomeContentRecords(): HomeContentSearchRecord[] {
  const diary = useDiaryStore();
  const forum = useForumStore();
  const extras = useExtrasStore();
  const theater = useTheaterStore();
  const letters = useLettersStore();
  const summary = useSummaryStore();
  const prompts = usePromptStore();

  const records: HomeContentSearchRecord[] = [];

  for (const book of diary.books) {
    for (const entry of book.entries) {
      records.push({
        appId: 'diary',
        appLabel: '日记',
        content: entry.content,
        key: `diary:${book.id}:${entry.id}`,
        page: 'entry',
        params: { bookId: book.id, entryId: entry.id },
        routeTitle: entry.title,
        subtitle: book.title,
        title: formatDiaryDisplayTitle(entry),
        updatedAt: entry.updatedAt,
      });
    }
  }

  for (const board of forum.boards) {
    for (const thread of board.threads) {
      records.push({
        appId: 'forum',
        appLabel: '论坛',
        content: thread.content,
        key: `forum:${board.id}:${thread.id}`,
        page: 'thread',
        params: { boardId: board.id, threadId: thread.id },
        routeTitle: thread.title,
        subtitle: `${board.name} · ${thread.replies.length} 回复`,
        title: formatForumDisplayTitle(thread),
        updatedAt: thread.updatedAt,
      });
    }
  }

  for (const book of extras.books) {
    const typeName = resolveExtraTypeName(book, id => {
      const prompt = prompts.getTypePrompt(id);
      return prompt?.domain === 'extras' ? prompt.name : undefined;
    });
    for (const chapter of book.chapters) {
      records.push({
        appId: 'extras',
        appLabel: '番外',
        content: chapter.content,
        key: `extras:${book.id}:${chapter.id}`,
        page: 'chapter',
        params: { bookId: book.id, chapterId: chapter.id },
        routeTitle: chapter.title,
        subtitle: `${book.title} · ${typeName}`,
        title: formatExtraChapterDisplayTitle(chapter, { includeChapterPrefix: true }),
        updatedAt: chapter.updatedAt,
      });
    }
  }

  for (const entry of theater.entries) {
    const typeName = resolveTheaterTypeName(entry, id => prompts.getTypePrompt(id)?.name);
    records.push({
      appId: 'theater',
      appLabel: '小剧场',
      content: entry.content,
      key: `theater:${entry.id}`,
      page: 'entry',
      params: { entryId: entry.id },
      routeTitle: entry.title,
      subtitle: typeName,
      title: formatTheaterDisplayTitle(entry),
      updatedAt: entry.updatedAt,
    });
  }

  for (const book of letters.books) {
    for (const entry of book.entries) {
      records.push({
        appId: 'letters',
        appLabel: '书信',
        content: entry.content,
        key: `letters:${book.id}:${entry.id}`,
        page: 'entry',
        params: { bookId: book.id, entryId: entry.id },
        routeTitle: entry.title,
        subtitle: `${book.title} · ${entry.sender.name} → ${entry.receiver.name}`,
        title: entry.title,
        updatedAt: entry.updatedAt,
      });
    }
  }

  for (const book of summary.books) {
    for (const entry of book.entries) {
      records.push({
        appId: 'summary',
        appLabel: '总结',
        content: entry.content,
        key: `summary:${book.id}:${entry.id}`,
        page: 'entry',
        params: { bookId: book.id, entryId: entry.id },
        routeTitle: entry.title,
        subtitle: `${book.title}${entry.rangeLabel ? ` · ${entry.rangeLabel}` : ''}`,
        title: entry.title,
        updatedAt: entry.updatedAt,
      });
    }
  }

  return records;
}

export function searchCurrentChatHomeContent(query: string, limit = 20): HomeContentSearchResponse {
  if (!query.trim()) return { items: [], total: 0 };
  return searchHomeContentRecords(collectCurrentChatHomeContentRecords(), query, limit);
}
