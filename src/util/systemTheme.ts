import type { ThemeMode } from '@/type/settings';

export interface SystemColorSchemeQuery {
  matches: boolean;
  addEventListener?: (type: 'change', listener: (event: { matches: boolean }) => void) => void;
  removeEventListener?: (type: 'change', listener: (event: { matches: boolean }) => void) => void;
  addListener?: (listener: (event: { matches: boolean }) => void) => void;
  removeListener?: (listener: (event: { matches: boolean }) => void) => void;
}

export interface VisibilitySource {
  visibilityState?: string;
  addEventListener: (type: 'visibilitychange', listener: () => void) => void;
  removeEventListener: (type: 'visibilitychange', listener: () => void) => void;
}

export function getSystemColorSchemeQuery(
  matchMediaFn: ((query: string) => SystemColorSchemeQuery) | undefined =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? query => window.matchMedia(query)
      : undefined,
): SystemColorSchemeQuery | null {
  if (!matchMediaFn) return null;
  try {
    return matchMediaFn('(prefers-color-scheme: dark)');
  } catch {
    // 某些受限浏览器/测试环境不支持 prefers-color-scheme 查询，回退为未检测到系统信号。
    return null;
  }
}

export function detectSystemTheme(
  query: Pick<SystemColorSchemeQuery, 'matches'> | null = getSystemColorSchemeQuery(),
): ThemeMode | null {
  if (!query) return null;
  return query.matches ? 'dark' : 'light';
}

export function subscribeSystemTheme(
  onChange: (theme: ThemeMode) => void,
  options?: {
    query?: SystemColorSchemeQuery | null;
    visibilitySource?: VisibilitySource | null;
  },
): () => void {
  const query = options && 'query' in options ? options.query ?? null : getSystemColorSchemeQuery();
  if (!query) return () => {};

  let lastObserved: ThemeMode = query.matches ? 'dark' : 'light';
  const emitIfChanged = (next: ThemeMode) => {
    if (next === lastObserved) return;
    lastObserved = next;
    onChange(next);
  };

  const onMediaChange = (event: { matches: boolean }) => {
    emitIfChanged(event.matches ? 'dark' : 'light');
  };

  let removeMediaListener = () => {};
  if (typeof query.addEventListener === 'function') {
    query.addEventListener('change', onMediaChange);
    removeMediaListener = () => query.removeEventListener?.('change', onMediaChange);
  } else if (typeof query.addListener === 'function') {
    query.addListener(onMediaChange);
    removeMediaListener = () => query.removeListener?.(onMediaChange);
  }

  const visibilitySource =
    options && 'visibilitySource' in options
      ? options.visibilitySource ?? null
      : typeof document !== 'undefined'
        ? document
        : null;
  const onVisibilityChange = () => {
    if (visibilitySource?.visibilityState && visibilitySource.visibilityState !== 'visible') return;
    const detected = detectSystemTheme(query);
    if (detected) emitIfChanged(detected);
  };
  if (visibilitySource) {
    visibilitySource.addEventListener('visibilitychange', onVisibilityChange);
  }

  return () => {
    removeMediaListener();
    if (visibilitySource) {
      visibilitySource.removeEventListener('visibilitychange', onVisibilityChange);
    }
  };
}
