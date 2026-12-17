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
