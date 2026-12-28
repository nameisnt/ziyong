import type { DiaryEntry } from '@/type/diary';
import type { ExtraChapter, ExtraChapterGenerationRecord } from '@/type/extra';
import type { ForumThread } from '@/type/forum';
import type { GenerationReplaySnapshot, HiddenGenerationRecord } from '@/type/generation';
import type { TheaterEntry } from '@/type/theater';
import { resolveContentVersion } from '@/util/contentVersions';

export type CrossReferenceOwnerApp = 'diary' | 'forum' | 'extras' | 'theater';
export type CrossReferenceSourceApp = 'extras' | 'theater' | 'forum';

export const CROSS_REFERENCE_BADGES: Record<CrossReferenceSourceApp, string> = {
  extras: '📚',
  theater: '🎭',
  forum: '💬',
};

const ALLOWED_CROSS_SOURCES: Record<CrossReferenceOwnerApp, readonly CrossReferenceSourceApp[]> = {
  diary: ['extras', 'theater', 'forum'],
  forum: ['extras', 'theater'],
  extras: ['theater', 'forum'],
  theater: ['extras', 'forum'],
};

type ReferenceLike = {
  id?: string;
  sourcePath?: string[];
};

type RecordWithReferences = {
  references?: ReferenceLike[];
  replay?: {
    references?: ReferenceLike[];
  };
};

function detectReferenceSourceApp(ref: ReferenceLike): CrossReferenceSourceApp | null {
  const id = String(ref.id || '');
  const root = String(ref.sourcePath?.[0] || '');
  if (id.startsWith('extras:') || root === '番外') return 'extras';
  if (id.startsWith('theater:') || root === '小剧场') return 'theater';
  if (id.startsWith('forum:') || root === '论坛') return 'forum';
  return null;
}

function collectReferences(
  record?: RecordWithReferences | null,
  replay?: { references?: ReferenceLike[] } | null,
): ReferenceLike[] {
  const result: ReferenceLike[] = [];
  if (Array.isArray(record?.replay?.references)) result.push(...record.replay.references);
  if (Array.isArray(record?.references)) result.push(...record.references);
  if (Array.isArray(replay?.references)) result.push(...replay.references);
  return result;
}

export function getCrossReferencePrefix(
  ownerApp: CrossReferenceOwnerApp,
  references: readonly ReferenceLike[],
  leadingSymbol = '',
): string {
  const allowed = ALLOWED_CROSS_SOURCES[ownerApp];
  const matched = new Set<CrossReferenceSourceApp>();
  for (const ref of references) {
    const sourceApp = detectReferenceSourceApp(ref);
    if (sourceApp && allowed.includes(sourceApp)) {
      matched.add(sourceApp);
    }
  }
  const symbols = [
    ...(leadingSymbol ? [leadingSymbol] : []),
    ...allowed.filter(app => matched.has(app)).map(app => CROSS_REFERENCE_BADGES[app]),
  ];
  return symbols.join('');
}

export function applyTitlePrefix(title: string, prefix: string): string {
  if (!prefix) return title;
  const trimmed = title.trimStart();
  if (trimmed.startsWith(`${prefix} `) || trimmed.startsWith(prefix)) return title;
  return `${prefix} ${title}`;
}

export function formatDiaryDisplayTitle(
  entry: Pick<DiaryEntry, 'activeVersionId' | 'generationRecord' | 'kind' | 'title' | 'versions'>,
  options?: { generationRecord?: HiddenGenerationRecord; title?: string },
): string {
  const activeVersion = resolveContentVersion(entry.versions, entry.activeVersionId);
  const record = options?.generationRecord ?? activeVersion?.generationRecord ?? entry.generationRecord;
  const leading = entry.kind === 'read-reaction' ? '📖' : '';
  const prefix = getCrossReferencePrefix('diary', collectReferences(record), leading);
  return applyTitlePrefix(options?.title ?? entry.title, prefix);
}

export function formatForumDisplayTitle(
  thread: Pick<ForumThread, 'activeVersionId' | 'generationRecord' | 'generationReplay' | 'title' | 'versions'>,
  options?: {
    generationRecord?: HiddenGenerationRecord;
    generationReplay?: GenerationReplaySnapshot;
    title?: string;
  },
): string {
  const activeVersion = resolveContentVersion(thread.versions, thread.activeVersionId);
  const record = options?.generationRecord ?? activeVersion?.generationRecord ?? thread.generationRecord;
  const replay = options?.generationReplay ?? activeVersion?.generationReplay ?? thread.generationReplay;
  const prefix = getCrossReferencePrefix('forum', collectReferences(record, replay));
  return applyTitlePrefix(options?.title ?? thread.title, prefix);
}

export function formatExtraChapterDisplayTitle(
  chapter: Pick<ExtraChapter, 'activeVersionId' | 'chapterNumber' | 'generationRecords' | 'title' | 'versions'>,
  options?: {
    generationRecord?: ExtraChapterGenerationRecord;
    includeChapterPrefix?: boolean;
    title?: string;
  },
): string {
  const activeVersion = resolveContentVersion(chapter.versions, chapter.activeVersionId);
  const fallbackRecord = chapter.generationRecords[chapter.generationRecords.length - 1];
  const record = options?.generationRecord ?? activeVersion?.generationRecord ?? fallbackRecord;
  const prefix = getCrossReferencePrefix('extras', collectReferences(record));
  const rawTitle = options?.title ?? chapter.title;
  const baseTitle = options?.includeChapterPrefix ? `第 ${chapter.chapterNumber} 章 · ${rawTitle}` : rawTitle;
  return applyTitlePrefix(baseTitle, prefix);
}

export function formatTheaterDisplayTitle(
  entry: Pick<TheaterEntry, 'activeVersionId' | 'generationRecord' | 'generationReplay' | 'title' | 'versions'>,
  options?: {
    generationRecord?: HiddenGenerationRecord;
    generationReplay?: GenerationReplaySnapshot;
    title?: string;
  },
): string {
  const activeVersion = resolveContentVersion(entry.versions, entry.activeVersionId);
  const record = options?.generationRecord ?? activeVersion?.generationRecord ?? entry.generationRecord;
  const replay = options?.generationReplay ?? activeVersion?.generationReplay ?? entry.generationReplay;
  const prefix = getCrossReferencePrefix('theater', collectReferences(record, replay));
  return applyTitlePrefix(options?.title ?? entry.title, prefix);
}
