import type { RelationshipCharacter, RelationshipLink } from './store';

interface PositionedNode {
  id: string;
  name: string;
  displayName: string;
  layer: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

const NODE_HEIGHT = 40;
const NODE_MIN_WIDTH = 82;
const NODE_MAX_WIDTH = 200;
const NODE_HORIZONTAL_PADDING = 28;
const ROW_GAP = 36;
const MIN_COLUMN_GAP = 92;
const LABEL_HEIGHT = 22;
const GRAPH_PADDING = 22;

function escapeXml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;');
}

function estimateTextWidth(text: string, fontSize: number): number {
  let units = 0;
  for (const char of text) {
    units += (char.codePointAt(0) ?? 0) <= 0xff ? 0.58 : 1.02;
  }
  return Math.ceil(units * fontSize);
}

function truncateText(text: string, maxWidth: number, fontSize: number): string {
  const clean = text.replace(/\s+/gu, ' ').trim();
  if (!clean) return '';
  if (estimateTextWidth(clean, fontSize) <= maxWidth) return clean;
  let result = '';
  for (const char of clean) {
    if (estimateTextWidth(`${result}${char}…`, fontSize) > maxWidth) break;
    result += char;
  }
  return `${result || clean.slice(0, 1)}…`;
}

function assignLayers(characters: RelationshipCharacter[], links: RelationshipLink[]): Map<string, number> {
  const idSet = new Set(characters.map(c => c.id));
  const outgoing = new Map<string, string[]>();
  const incomingCount = new Map<string, number>();
  const connected = new Set<string>();

  characters.forEach(c => {
    outgoing.set(c.id, []);
    incomingCount.set(c.id, 0);
  });

  links.forEach(link => {
    if (!idSet.has(link.fromId) || !idSet.has(link.toId) || link.fromId === link.toId) return;
    outgoing.get(link.fromId)!.push(link.toId);
    incomingCount.set(link.toId, (incomingCount.get(link.toId) ?? 0) + 1);
    connected.add(link.fromId);
    connected.add(link.toId);
  });

  const layers = new Map<string, number>();
  const visited = new Set<string>();
  const remainingIn = new Map(incomingCount);
  const queue: string[] = [];

  for (const c of characters) {
    if (connected.has(c.id) && (remainingIn.get(c.id) ?? 0) === 0) {
      queue.push(c.id);
      layers.set(c.id, 0);
    }
  }

  const processQueue = () => {
    while (queue.length) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);
      const currentLayer = layers.get(current) ?? 0;
      for (const next of outgoing.get(current) ?? []) {
        if (visited.has(next)) continue;
        layers.set(next, Math.max(layers.get(next) ?? 0, currentLayer + 1));
        const nextIn = (remainingIn.get(next) ?? 1) - 1;
        remainingIn.set(next, nextIn);
        if (nextIn <= 0) queue.push(next);
      }
    }
  };

  processQueue();

  // Break any remaining cycles deterministically by starting from the unvisited connected node with fewest incoming edges.
  while (visited.size < connected.size) {
    let pick: RelationshipCharacter | null = null;
    for (const c of characters) {
      if (!connected.has(c.id) || visited.has(c.id)) continue;
      if (!pick || (remainingIn.get(c.id) ?? 0) < (remainingIn.get(pick.id) ?? 0)) {
        pick = c;
      }
    }
    if (!pick) break;
    if (!layers.has(pick.id)) layers.set(pick.id, 0);
    queue.push(pick.id);
    processQueue();
  }

  // Place isolated characters cleanly in a compact left-to-right grid below/beside connected nodes.
  const isolated = characters.filter(c => !connected.has(c.id));
  const maxConnectedLayer = layers.size ? Math.max(...layers.values()) : -1;
  if (isolated.length) {
    if (connected.size === 0) {
      const columns = Math.min(3, isolated.length);
      isolated.forEach((c, index) => layers.set(c.id, index % columns));
    } else {
      isolated.forEach((c, index) => layers.set(c.id, Math.min(index, Math.max(0, maxConnectedLayer))));
    }
  }

  return layers;
}

function cubicPointAtMid(
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  p3x: number,
  p3y: number,
): { x: number; y: number } {
  return {
    x: 0.125 * p0x + 0.375 * p1x + 0.375 * p2x + 0.125 * p3x,
    y: 0.125 * p0y + 0.375 * p1y + 0.375 * p2y + 0.125 * p3y,
  };
}

export function renderRelationshipGraphSvg(
  characters: RelationshipCharacter[],
  links: RelationshipLink[],
  graphId = 'pc-rel',
): string {
  if (!characters.length) return '';

  const validIds = new Set(characters.map(c => c.id));
  const validLinks = links.filter(link => validIds.has(link.fromId) && validIds.has(link.toId));
  const layers = assignLayers(characters, validLinks);

  const layerBuckets = new Map<number, RelationshipCharacter[]>();
  for (const c of characters) {
    const layer = layers.get(c.id) ?? 0;
    const list = layerBuckets.get(layer) ?? [];
    list.push(c);
    layerBuckets.set(layer, list);
  }

  const sortedLayerKeys = [...layerBuckets.keys()].sort((a, b) => a - b);

  // One barycenter sweep to reduce crossings based on incoming neighbor order in earlier layers.
  const rowIndexById = new Map<string, number>();
  sortedLayerKeys.forEach(layer => {
    const list = layerBuckets.get(layer)!;
    if (layer > sortedLayerKeys[0]!) {
      list.sort((left, right) => {
        const avgOrder = (id: string) => {
          const parents = validLinks
            .filter(link => link.toId === id && rowIndexById.has(link.fromId))
            .map(link => rowIndexById.get(link.fromId)!);
          if (!parents.length) return Number.POSITIVE_INFINITY;
          return parents.reduce((sum, value) => sum + value, 0) / parents.length;
        };
        const diff = avgOrder(left.id) - avgOrder(right.id);
        return Number.isFinite(diff) && diff !== 0 ? diff : 0;
      });
    }
    list.forEach((item, index) => rowIndexById.set(item.id, index));
  });

  // Compute node widths and per-column widths.
  const nodeWidths = new Map<string, number>();
  const displayNames = new Map<string, string>();
  characters.forEach(c => {
    const displayName = truncateText(c.name, NODE_MAX_WIDTH - NODE_HORIZONTAL_PADDING, 13);
    displayNames.set(c.id, displayName);
    const width = Math.min(
      NODE_MAX_WIDTH,
      Math.max(NODE_MIN_WIDTH, estimateTextWidth(displayName, 13) + NODE_HORIZONTAL_PADDING),
    );
    nodeWidths.set(c.id, width);
  });

  const columnWidths = new Map<number, number>();
  sortedLayerKeys.forEach(layer => {
    const maxW = Math.max(...layerBuckets.get(layer)!.map(c => nodeWidths.get(c.id) ?? NODE_MIN_WIDTH));
    columnWidths.set(layer, maxW);
  });

  // Adapt horizontal gap after each column to fit edge labels comfortably.
  const columnGaps = new Map<number, number>();
  sortedLayerKeys.forEach((layer, idx) => {
    const nextLayer = sortedLayerKeys[idx + 1];
    if (nextLayer === undefined) return;
    let maxLabelW = 0;
    for (const link of validLinks) {
      const fromL = layers.get(link.fromId) ?? 0;
      const toL = layers.get(link.toId) ?? 0;
      if ((fromL === layer && toL === nextLayer) || (fromL === nextLayer && toL === layer)) {
        const text = truncateText(link.label, 140, 11.5);
        if (text) maxLabelW = Math.max(maxLabelW, estimateTextWidth(text, 11.5) + 18);
      }
    }
    columnGaps.set(layer, Math.max(MIN_COLUMN_GAP, maxLabelW + 38));
  });

  const columnX = new Map<number, number>();
  let cursorX = GRAPH_PADDING;
  sortedLayerKeys.forEach(layer => {
    columnX.set(layer, cursorX);
    cursorX += (columnWidths.get(layer) ?? NODE_MIN_WIDTH) + (columnGaps.get(layer) ?? 0);
  });

  const maxRows = Math.max(...sortedLayerKeys.map(layer => layerBuckets.get(layer)!.length));
  const contentHeight = maxRows * NODE_HEIGHT + Math.max(0, maxRows - 1) * ROW_GAP;

  const nodes = new Map<string, PositionedNode>();
  sortedLayerKeys.forEach(layer => {
    const list = layerBuckets.get(layer)!;
    const colHeight = list.length * NODE_HEIGHT + Math.max(0, list.length - 1) * ROW_GAP;
    const startY = GRAPH_PADDING + Math.round((contentHeight - colHeight) / 2);
    const colLeft = columnX.get(layer)!;
    const colWidth = columnWidths.get(layer)!;

    list.forEach((c, rowIndex) => {
      const width = nodeWidths.get(c.id)!;
      nodes.set(c.id, {
        id: c.id,
        name: c.name,
        displayName: displayNames.get(c.id)!,
        layer,
        x: Math.round(colLeft + (colWidth - width) / 2),
        y: Math.round(startY + rowIndex * (NODE_HEIGHT + ROW_GAP)),
        width,
        height: NODE_HEIGHT,
      });
    });
  });

  // Group edges sharing the same unordered endpoint pair so bidirectional/parallel links fan apart cleanly.
  const pairGroups = new Map<string, RelationshipLink[]>();
  validLinks.forEach(link => {
    const key = link.fromId <= link.toId ? `${link.fromId}::${link.toId}` : `${link.toId}::${link.fromId}`;
    const group = pairGroups.get(key) ?? [];
    group.push(link);
    pairGroups.set(key, group);
  });

  let minX = GRAPH_PADDING;
  let minY = GRAPH_PADDING;
  let maxX = GRAPH_PADDING;
  let maxY = GRAPH_PADDING;
  const includeBounds = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };

  nodes.forEach(node => {
    includeBounds(node.x, node.y);
    includeBounds(node.x + node.width, node.y + node.height);
  });

  const markerId = `${graphId}-arrow`;
  const edgePaths: string[] = [];
  const edgeLabels: string[] = [];

  pairGroups.forEach(group => {
    group.forEach((link, index) => {
      const from = nodes.get(link.fromId)!;
      const to = nodes.get(link.toId)!;
      const spreadIndex = index - (group.length - 1) / 2;
      const labelText = truncateText(link.label, 140, 11.5);
      const labelW = labelText ? Math.max(28, estimateTextWidth(labelText, 11.5) + 16) : 0;

      let pathD = '';
      let labelX = 0;
      let labelY = 0;

      if (from.id === to.id) {
        // Self-loop above the node
        const loopRise = 36 + index * 22;
        const sx = from.x + from.width * 0.35;
        const sy = from.y;
        const ex = from.x + from.width * 0.65;
        const ey = from.y;
        const c1x = sx - 24;
        const c1y = sy - loopRise;
        const c2x = ex + 24;
        const c2y = ey - loopRise;
        pathD = `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}`;
        const mid = cubicPointAtMid(sx, sy, c1x, c1y, c2x, c2y, ex, ey);
        labelX = mid.x;
        labelY = mid.y - 4;
        includeBounds(c1x, c1y);
        includeBounds(c2x, c2y);
      } else if (from.layer === to.layer) {
        // Vertical pair in the same column: arc to the right
        const sx = from.x + from.width;
        const sy = from.y + from.height / 2;
        const ex = to.x + to.width;
        const ey = to.y + to.height / 2;
        const bulge = 46 + Math.abs(spreadIndex) * 26 + (index % 2) * 14;
        const cx = Math.max(sx, ex) + bulge;
        pathD = `M ${sx} ${sy} C ${cx} ${sy}, ${cx} ${ey}, ${ex} ${ey}`;
        const mid = cubicPointAtMid(sx, sy, cx, sy, cx, ey, ex, ey);
        labelX = mid.x;
        labelY = mid.y;
        includeBounds(cx, sy);
        includeBounds(cx, ey);
      } else {
        const isForward = from.layer < to.layer;
        const sx = isForward ? from.x + from.width : from.x;
        const sy = from.y + from.height / 2 + spreadIndex * 8;
        const ex = isForward ? to.x : to.x + to.width;
        const ey = to.y + to.height / 2 + spreadIndex * 8;
        const dx = Math.abs(ex - sx);
        const spanLayers = Math.abs(to.layer - from.layer);
        // Curve gently if bidirectional/parallel or skipping over intermediate columns
        const skipCurve = spanLayers > 1 ? (isForward ? -28 * (spanLayers - 1) : 28 * (spanLayers - 1)) : 0;
        const fanCurve = spreadIndex * 34;
        const curveOffset = fanCurve + skipCurve;
        const handle = Math.max(36, dx * 0.44);
        const c1x = isForward ? sx + handle : sx - handle;
        const c1y = sy + curveOffset;
        const c2x = isForward ? ex - handle : ex + handle;
        const c2y = ey + curveOffset;
        pathD = `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${ex} ${ey}`;
        const mid = cubicPointAtMid(sx, sy, c1x, c1y, c2x, c2y, ex, ey);
        labelX = mid.x;
        labelY = mid.y;
        includeBounds(mid.x, mid.y);
        includeBounds(c1x, c1y);
        includeBounds(c2x, c2y);
      }

      edgePaths.push(
        `<path class="pc-rel-edge" d="${pathD}" fill="none" stroke="var(--pc-muted, #6b7280)" stroke-width="1.6" marker-end="url(#${markerId})" />`,
      );

      if (labelText) {
        const rx = Math.round(labelX - labelW / 2);
        const ry = Math.round(labelY - LABEL_HEIGHT / 2);
        includeBounds(rx, ry);
        includeBounds(rx + labelW, ry + LABEL_HEIGHT);
        edgeLabels.push(
          `<g class="pc-rel-edge-label"><title>${escapeXml(link.label)}</title><rect x="${rx}" y="${ry}" width="${labelW}" height="${LABEL_HEIGHT}" rx="9" fill="var(--pc-form-control-popup-bg, #ffffff)" stroke="var(--pc-border, rgba(128,128,128,0.28))" stroke-width="1" /><text x="${Math.round(labelX)}" y="${Math.round(labelY)}" text-anchor="middle" dominant-baseline="central" fill="var(--pc-text, #1c1c1e)" font-size="11.5">${escapeXml(labelText)}</text></g>`,
        );
      }
    });
  });

  const nodeMarkup: string[] = [];
  nodes.forEach(node => {
    const cx = Math.round(node.x + node.width / 2);
    const cy = Math.round(node.y + node.height / 2);
    nodeMarkup.push(
      `<g class="pc-rel-node" data-node-id="${escapeXml(node.id)}"><title>${escapeXml(node.name)}</title><rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="10" fill="var(--pc-form-control-bg, #ffffff)" stroke="var(--pc-theme-accent, #0a84ff)" stroke-width="1.6" /><text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" fill="var(--pc-text, #1c1c1e)" font-size="13" font-weight="600">${escapeXml(node.displayName)}</text></g>`,
    );
  });

  const vbX = Math.floor(minX - GRAPH_PADDING);
  const vbY = Math.floor(minY - GRAPH_PADDING);
  const vbW = Math.max(160, Math.ceil(maxX - minX + GRAPH_PADDING * 2));
  const vbH = Math.max(100, Math.ceil(maxY - minY + GRAPH_PADDING * 2));

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" class="pc-rel-svg" width="${vbW}" height="${vbH}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" role="img" aria-label="人物关系图">`,
    `<defs><marker id="${markerId}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.2 L 9.5 5 L 0 8.8 z" fill="var(--pc-muted, #6b7280)" /></marker></defs>`,
    `<g class="pc-rel-edges">${edgePaths.join('')}</g>`,
    `<g class="pc-rel-nodes">${nodeMarkup.join('')}</g>`,
    `<g class="pc-rel-labels">${edgeLabels.join('')}</g>`,
    '</svg>',
  ].join('');
}
