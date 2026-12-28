import type { PhoneReferenceTreeNode } from '@/core/appRegistry';
import type { GenerationReferenceItem } from '@/util/references';

export function collectReferenceLeaves(nodes: PhoneReferenceTreeNode[]): GenerationReferenceItem[] {
  const leaves: GenerationReferenceItem[] = [];
  for (const node of nodes) {
    if (node.kind === 'leaf') {
      leaves.push(node.item);
    } else {
      leaves.push(...collectReferenceLeaves(node.children));
    }
  }
  return leaves;
}

export function countReferenceLeaves(node: PhoneReferenceTreeNode): number {
  if (node.kind === 'leaf') return 1;
  return node.children.reduce((sum, child) => sum + countReferenceLeaves(child), 0);
}

export function referencePreviewSnippet(content: string): string {
  const normalized = content
    .replaceAll(/```[\s\S]*?```/gu, ' ')
    .replaceAll(/[#>*_`~[\]]+/gu, ' ')
    .replaceAll(/\s+/gu, ' ')
    .trim();
  if (!normalized) return '';
  return normalized.length > 72 ? `${normalized.slice(0, 72)}…` : normalized;
}

export function collectBranchIds(nodes: PhoneReferenceTreeNode[]): string[] {
  const ids: string[] = [];
  for (const node of nodes) {
    if (node.kind !== 'branch') continue;
    ids.push(node.id);
    ids.push(...collectBranchIds(node.children));
  }
  return ids;
}

export function formatSelectedReferenceTitle(
  item: Pick<GenerationReferenceItem, 'id' | 'sourcePath' | 'title'>,
): string {
  const rawTitle = item.title.trim();
  const isForumRef = item.id.startsWith('forum:') || item.sourcePath[0] === '论坛';
  if (!isForumRef) return rawTitle;

  const threadTitle = item.sourcePath[2]?.trim() || '';
  if (!threadTitle) return rawTitle;

  if (item.id.endsWith(':main') || rawTitle === '仅引用主题') {
    return `${threadTitle} · 仅主楼`;
  }
  if (item.id.endsWith(':full') || rawTitle.startsWith('引用主题和全部回复')) {
    const countMatch = rawTitle.match(/[（(](\d+)[）)]/u);
    return countMatch ? `${threadTitle} · 含 ${countMatch[1]} 回复` : `${threadTitle} · 含全部回复`;
  }
  if (!rawTitle) return threadTitle;
  if (rawTitle.includes(threadTitle)) return rawTitle;
  return `${threadTitle} · ${rawTitle}`;
}
