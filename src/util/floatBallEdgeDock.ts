import type { FloatBallEdgeDockMode } from '@/type/settings';

export type FloatBallDockSide = 'left' | 'right';

export const FLOAT_BALL_MARGIN = 12;
export const FLOAT_BALL_EDGE_HIDE_DELAY_MS = 1500;
export const FLOAT_BALL_MOBILE_BREAKPOINT = 768;
export const READER_TOOL_MARGIN = 6;
export const READER_TOOL_DEFAULT_Y_RATIO = 0.62;

function clampRatio(value: number) {
  return Math.min(1, Math.max(0, value));
}

export function isMobileFloatBallViewport(options?: {
  innerWidth?: number;
  matchMediaFn?: (query: string) => { matches: boolean };
}): boolean {
  const width =
    options && typeof options.innerWidth === 'number'
      ? options.innerWidth
      : typeof window !== 'undefined'
        ? window.innerWidth
        : 1024;
  if (width <= FLOAT_BALL_MOBILE_BREAKPOINT) return true;
  const matchMediaFn =
    options?.matchMediaFn ??
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? (query: string) => window.matchMedia(query)
      : undefined);
  if (!matchMediaFn) return false;
  try {
    return Boolean(matchMediaFn('(pointer: coarse)').matches);
  } catch {
    // 某些受限浏览器/测试环境不支持 pointer 媒体查询，回退为仅按视口宽度判断。
    return false;
  }
}

export function shouldFloatBallEdgeDock(mode: FloatBallEdgeDockMode, isMobile: boolean): boolean {
  if (mode === 'always') return true;
  if (mode === 'off') return false;
  return isMobile;
}

export function resolveFloatBallDockSide(x: number, size: number, viewportWidth: number): FloatBallDockSide {
  const centerX = x + size / 2;
  return centerX < viewportWidth / 2 ? 'left' : 'right';
}

export function resolveFloatBallPosition(options: {
  x: number;
  y: number;
  size: number;
  viewportWidth: number;
  viewportHeight: number;
  edgeDockActive: boolean;
  snapToEdge: boolean;
}): { x: number; y: number; side: FloatBallDockSide } {
  const { x, y, size, viewportWidth, viewportHeight, edgeDockActive, snapToEdge } = options;
  const clampedY = Math.min(Math.max(FLOAT_BALL_MARGIN, y), Math.max(FLOAT_BALL_MARGIN, viewportHeight - size - FLOAT_BALL_MARGIN));
  const side = resolveFloatBallDockSide(x, size, viewportWidth);

  if (edgeDockActive) {
    const maxEdgeX = Math.max(0, viewportWidth - size);
    const clampedX = snapToEdge ? (side === 'left' ? 0 : maxEdgeX) : Math.min(Math.max(0, x), maxEdgeX);
    return { x: clampedX, y: clampedY, side };
  }

  const clampedX = Math.min(
    Math.max(FLOAT_BALL_MARGIN, x),
    Math.max(FLOAT_BALL_MARGIN, viewportWidth - size - FLOAT_BALL_MARGIN),
  );
  return { x: clampedX, y: clampedY, side };
}

export function resolveReaderToolPosition(options: {
  containerWidth: number;
  containerHeight: number;
  toolWidth: number;
  toolHeight: number;
  side: FloatBallDockSide;
  xRatio: number | null;
  yRatio: number | null;
  edgeDockActive: boolean;
}): { x: number; y: number; side: FloatBallDockSide } | null {
  const { containerWidth, containerHeight, toolWidth, toolHeight, side, xRatio, yRatio, edgeDockActive } = options;
  if (containerWidth <= 0 || containerHeight <= 0) return null;

  const minY = READER_TOOL_MARGIN;
  const maxY = Math.max(minY, containerHeight - toolHeight - READER_TOOL_MARGIN);
  const effectiveYRatio = clampRatio(yRatio ?? READER_TOOL_DEFAULT_Y_RATIO);
  const y = Math.round(minY + (maxY - minY) * effectiveYRatio);

  if (edgeDockActive) {
    const maxEdgeX = Math.max(0, containerWidth - toolWidth);
    const x = side === 'left' ? 0 : maxEdgeX;
    return { x, y, side };
  }

  const minX = READER_TOOL_MARGIN;
  const maxX = Math.max(minX, containerWidth - toolWidth - READER_TOOL_MARGIN);
  const x =
    xRatio === null
      ? side === 'left'
        ? minX
        : maxX
      : Math.round(minX + (maxX - minX) * clampRatio(xRatio));
  const resolvedSide = resolveFloatBallDockSide(x, toolWidth, containerWidth);
  return { x, y, side: resolvedSide };
}

export function clampReaderToolDragPosition(options: {
  x: number;
  y: number;
  containerWidth: number;
  containerHeight: number;
  toolWidth: number;
  toolHeight: number;
  edgeDockActive: boolean;
  snapToEdge: boolean;
}): { x: number; y: number; side: FloatBallDockSide; xRatio: number; yRatio: number } | null {
  const { x, y, containerWidth, containerHeight, toolWidth, toolHeight, edgeDockActive, snapToEdge } = options;
  if (containerWidth <= 0 || containerHeight <= 0) return null;

  const minY = READER_TOOL_MARGIN;
  const maxY = Math.max(minY, containerHeight - toolHeight - READER_TOOL_MARGIN);
  const clampedY = Math.min(Math.max(minY, Math.round(y)), maxY);
  const yRatio = maxY > minY ? clampRatio((clampedY - minY) / (maxY - minY)) : READER_TOOL_DEFAULT_Y_RATIO;

  const side = resolveFloatBallDockSide(x, toolWidth, containerWidth);
  const minFreeX = READER_TOOL_MARGIN;
  const maxFreeX = Math.max(minFreeX, containerWidth - toolWidth - READER_TOOL_MARGIN);

  if (edgeDockActive) {
    const maxEdgeX = Math.max(0, containerWidth - toolWidth);
    const clampedX = snapToEdge ? (side === 'left' ? 0 : maxEdgeX) : Math.min(Math.max(0, Math.round(x)), maxEdgeX);
    const xRatio = side === 'left' ? 0 : 1;
    return { x: clampedX, y: clampedY, side, xRatio, yRatio };
  }

  const clampedX = Math.min(Math.max(minFreeX, Math.round(x)), maxFreeX);
  const xRatio = maxFreeX > minFreeX ? clampRatio((clampedX - minFreeX) / (maxFreeX - minFreeX)) : side === 'left' ? 0 : 1;
  return { x: clampedX, y: clampedY, side, xRatio, yRatio };
}
