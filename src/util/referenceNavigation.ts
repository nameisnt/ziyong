import { formatSelectedReferenceTitle } from '@/components/referencePickerHelpers';
import { useDiaryStore } from '@/store/diary';
import { useExtrasStore } from '@/store/extras';
import { useForumStore } from '@/store/forum';
import { useLettersStore } from '@/store/letters';
import { usePhoneStore } from '@/store/phone';
import { useSummaryStore } from '@/store/summary';
import { useTheaterStore } from '@/store/theater';
import type { ForumReply } from '@/type/forum';
import type { GenerationReplaySnapshot } from '@/type/generation';
import { resolveSavedGenerationReferences } from '@/util/generationReplay';

export interface ReferenceRouteTarget {
  appId: 'diary' | 'extras' | 'forum' | 'letters' | 'summary' | 'theater';
  page: string;
  params: Record<string, string>;
}

export interface DetailReferenceDisplayItem {
  id: string;
  navigable: boolean;
  routeTarget: ReferenceRouteTarget | null;
  sourceLabel: string;
  title: string;
  unavailable: boolean;
}

export interface VersionCandidate {
  author?: string;
  content: string;
  id: string;
  replies?: ForumReply[];
  title: string;
}

export interface MatchedReferenceVersion {
  deletedOriginalVersion: boolean;
  totalVersions: number;
  versionId: string;
  versionIndex: number;
  versionTitle: string;
}

function normalizeMatchText(value: string): string {
  return String(value || '')
    .replace(/\r\n?/g, '\n')
    .trim();
}

function stripTitleDecorations(value: string): string {
  return String(value || '')
    .replace(/^(?:📖|📚|🎭|💬|\s)+/gu, '')
    .replace(/^第\s*\d+\s*章\s*/u, '')
    .trim();
}

function formatForumVersionMain(version: VersionCandidate): string {
  return normalizeMatchText(`帖子标题：${version.title}\n主楼作者：${version.author || ''}（楼主）\n\n${version.content}`);
}

function formatForumVersionFull(version: VersionCandidate): string {
  return normalizeMatchText(
    [
      `帖子标题：${version.title}`,
      `主楼作者：${version.author || ''}（楼主）`,
      version.content,
      ...(version.replies || []).flatMap((reply, index) => [
        `第 ${index + 1} 层 · ${reply.author}${reply.isOriginalPoster ? '（楼主）' : ''}`,
        reply.content,
      ]),
    ].join('\n\n'),
  );
}

export function matchReferencedVersion(
  versions: readonly VersionCandidate[],
  activeVersionId: string,
  savedRef: {
    content: string;
    id: string;
    sourcePath?: string[];
    title: string;
    versionId?: string;
  },
  options?: { isForum?: boolean },
): MatchedReferenceVersion | null {
  if (!versions.length) return null;
  const totalVersions = versions.length;
  const toResult = (index: number, deletedOriginalVersion = false): MatchedReferenceVersion => ({
    deletedOriginalVersion,
    totalVersions,
    versionId: versions[index]!.id,
    versionIndex: index + 1,
    versionTitle: versions[index]!.title,
  });

  if (savedRef.versionId) {
    const exactIdIndex = versions.findIndex(version => version.id === savedRef.versionId);
    if (exactIdIndex >= 0) return toResult(exactIdIndex);
  }

  const savedContent = normalizeMatchText(savedRef.content);
  const isForum = Boolean(options?.isForum || savedRef.id.startsWith('forum:'));

  if (savedContent) {
    if (isForum) {
      const exactForumIndex = versions.findIndex(
        version =>
          formatForumVersionMain(version) === savedContent || formatForumVersionFull(version) === savedContent,
      );
      if (exactForumIndex >= 0) return toResult(exactForumIndex);

      const prefixForumIndex = versions.findIndex(version => {
        const full = formatForumVersionFull(version);
        const main = formatForumVersionMain(version);
        return (
          full.startsWith(savedContent) ||
          savedContent.startsWith(main) ||
          (normalizeMatchText(version.content).length > 0 && savedContent.includes(normalizeMatchText(version.content)))
        );
      });
      if (prefixForumIndex >= 0) return toResult(prefixForumIndex);
    } else {
      const exactContentIndex = versions.findIndex(version => normalizeMatchText(version.content) === savedContent);
      if (exactContentIndex >= 0) return toResult(exactContentIndex);

      const snippet = savedContent.slice(0, 120);
      if (snippet.length >= 24) {
        const prefixMatches = versions
          .map((version, index) => ({ index, text: normalizeMatchText(version.content) }))
          .filter(item => item.text.startsWith(snippet) || savedContent.startsWith(item.text.slice(0, 120)));
        if (prefixMatches.length === 1) return toResult(prefixMatches[0]!.index);
      }
    }
  }

  const savedTitle = isForum
    ? stripTitleDecorations(savedRef.sourcePath?.[2] || savedRef.title)
    : stripTitleDecorations(savedRef.title);
  if (savedTitle) {
    const titleMatches = versions
      .map((version, index) => ({ index, title: stripTitleDecorations(version.title) }))
      .filter(item => item.title && item.title === savedTitle);
    if (titleMatches.length === 1) return toResult(titleMatches[0]!.index);
  }

  const activeIndex = versions.findIndex(version => version.id === activeVersionId);
  return toResult(activeIndex >= 0 ? activeIndex : 0, Boolean(savedRef.versionId));
}

export function parseReferenceRouteTarget(referenceId: string): ReferenceRouteTarget | null {
  const id = referenceId.trim();
  if (!id) return null;

  const diaryMatch = id.match(/^diary:([^:]+):entry:([^:]+)$/u);
  if (diaryMatch) {
    return {
      appId: 'diary',
      page: 'entry',
      params: { bookId: diaryMatch[1]!, entryId: diaryMatch[2]! },
    };
  }

  const forumMatch = id.match(/^forum:([^:]+):thread:([^:]+)(?::(?:main|full))?$/u);
  if (forumMatch) {
    return {
      appId: 'forum',
      page: 'thread',
      params: { boardId: forumMatch[1]!, threadId: forumMatch[2]! },
    };
  }

  const extrasChapterMatch = id.match(/^extras:([^:]+):chapter:([^:]+)$/u);
  if (extrasChapterMatch) {
    return {
      appId: 'extras',
      page: 'chapter',
      params: { bookId: extrasChapterMatch[1]!, chapterId: extrasChapterMatch[2]! },
    };
  }

  const extrasSummaryMatch = id.match(/^extras:([^:]+):summary:([^:]+)$/u);
  if (extrasSummaryMatch) {
    return {
      appId: 'extras',
      page: 'book',
      params: { bookId: extrasSummaryMatch[1]! },
    };
  }

  const theaterMatch = id.match(/^theater:entry:([^:]+)$/u);
  if (theaterMatch) {
    return {
      appId: 'theater',
      page: 'entry',
      params: { entryId: theaterMatch[1]! },
    };
  }

  const lettersMatch = id.match(/^letters:([^:]+):entry:([^:]+)$/u);
  if (lettersMatch) {
    return {
      appId: 'letters',
      page: 'entry',
      params: { bookId: lettersMatch[1]!, entryId: lettersMatch[2]! },
    };
  }

  const summaryMatch = id.match(/^summary:([^:]+):entry:([^:]+)$/u);
  if (summaryMatch) {
    return {
      appId: 'summary',
      page: 'entry',
      params: { bookId: summaryMatch[1]!, entryId: summaryMatch[2]! },
    };
  }

  return null;
}

function lookupVersionHost(target: ReferenceRouteTarget): {
  activeVersionId: string;
  isForum?: boolean;
  versions: VersionCandidate[];
} | null {
  if (target.appId === 'diary' && target.page === 'entry') {
    const entry = useDiaryStore().getEntry(target.params.bookId || '', target.params.entryId || '');
    return entry ? { activeVersionId: entry.activeVersionId, versions: entry.versions } : null;
  }
  if (target.appId === 'forum' && target.page === 'thread') {
    const thread = useForumStore().getThread(target.params.boardId || '', target.params.threadId || '');
    return thread ? { activeVersionId: thread.activeVersionId, isForum: true, versions: thread.versions } : null;
  }
  if (target.appId === 'extras' && target.page === 'chapter') {
    const chapter = useExtrasStore().getChapter(target.params.bookId || '', target.params.chapterId || '');
    return chapter ? { activeVersionId: chapter.activeVersionId, versions: chapter.versions } : null;
  }
  if (target.appId === 'theater' && target.page === 'entry') {
    const entry = useTheaterStore().getEntry(target.params.entryId || '');
    return entry ? { activeVersionId: entry.activeVersionId, versions: entry.versions } : null;
  }
  if (target.appId === 'letters' && target.page === 'entry') {
    const entry = useLettersStore().getEntry(target.params.bookId || '', target.params.entryId || '');
    return entry ? { activeVersionId: entry.activeVersionId, versions: entry.versions } : null;
  }
  if (target.appId === 'summary' && target.page === 'entry') {
    const entry = useSummaryStore().getEntry(target.params.bookId || '', target.params.entryId || '');
    return entry ? { activeVersionId: entry.activeVersionId, versions: entry.versions } : null;
  }
  return null;
}

export function resolveDetailReferenceEntries(
  references: GenerationReplaySnapshot['references'] | undefined,
): DetailReferenceDisplayItem[] {
  if (!references?.length) return [];
  const resolved = resolveSavedGenerationReferences(references);
  return resolved.map((item, index) => {
    const savedRef = references[index] || item;
    const baseTarget = parseReferenceRouteTarget(item.id);
    const unavailable = Boolean(item.unavailable);
    let routeTarget = baseTarget;
    let versionSuffix = '';
    let displayItem = item;

    if (baseTarget && !unavailable) {
      const host = lookupVersionHost(baseTarget);
      if (host && host.versions.length) {
        const matched = matchReferencedVersion(host.versions, host.activeVersionId, savedRef, {
          isForum: host.isForum,
        });
        if (matched) {
          routeTarget = {
            ...baseTarget,
            params: {
              ...baseTarget.params,
              versionId: matched.versionId,
            },
          };
          if (matched.deletedOriginalVersion) {
            versionSuffix = '原版本已删 · 打开当前版';
          } else if (matched.totalVersions > 1) {
            versionSuffix = `版本 ${matched.versionIndex}/${matched.totalVersions}`;
            if (matched.versionId !== host.activeVersionId && matched.versionTitle) {
              displayItem = host.isForum
                ? {
                    ...item,
                    sourcePath: [
                      item.sourcePath[0] || '论坛',
                      item.sourcePath[1] || '',
                      matched.versionTitle,
                    ],
                  }
                : {
                    ...item,
                    title: matched.versionTitle,
                  };
            }
          }
        }
      }
    }

    const sourceSegments =
      item.id.startsWith('forum:') && item.sourcePath.length >= 3
        ? item.sourcePath.slice(0, 2)
        : item.sourcePath;
    const baseSource = sourceSegments.filter(Boolean).join(' / ');
    return {
      id: item.id,
      navigable: Boolean(routeTarget) && !unavailable,
      routeTarget,
      sourceLabel: [baseSource, versionSuffix].filter(Boolean).join(' · '),
      title: formatSelectedReferenceTitle(displayItem) || displayItem.title || item.id,
      unavailable,
    };
  });
}

export function openDetailReference(item: DetailReferenceDisplayItem): boolean {
  if (!item.navigable || !item.routeTarget) return false;
  const phone = usePhoneStore();
  const { appId, page, params } = item.routeTarget;
  phone.pushRoute(appId, page, item.title, params);
  return true;
}
