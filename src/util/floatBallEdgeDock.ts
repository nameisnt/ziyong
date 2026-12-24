import type { FloatBallEdgeDockMode } from '@/type/settings';

export type FloatBallDockSide = 'left' | 'right';

export const FLOAT_BALL_MARGIN = 12;
export const FLOAT_BALL_EDGE_HIDE_DELAY_MS = 1500;
export const FLOAT_BALL_MOBILE_BREAKPOINT = 768;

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
