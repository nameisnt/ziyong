import { formatSelectedReferenceTitle } from '@/components/referencePickerHelpers';
import { usePhoneStore } from '@/store/phone';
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

export function resolveDetailReferenceEntries(
  references: GenerationReplaySnapshot['references'] | undefined,
): DetailReferenceDisplayItem[] {
  if (!references?.length) return [];
  const resolved = resolveSavedGenerationReferences(references);
  return resolved.map(item => {
    const routeTarget = parseReferenceRouteTarget(item.id);
    const unavailable = Boolean(item.unavailable);
    const sourceSegments =
      item.id.startsWith('forum:') && item.sourcePath.length >= 3
        ? item.sourcePath.slice(0, 2)
        : item.sourcePath;
    return {
      id: item.id,
      navigable: Boolean(routeTarget) && !unavailable,
      routeTarget,
      sourceLabel: sourceSegments.filter(Boolean).join(' / '),
      title: formatSelectedReferenceTitle(item) || item.title || item.id,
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
