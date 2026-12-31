const STORAGE_KEY = 'sillytavern_phone_reader_scroll_v1';
const MAX_ENTRIES = 80;
const MIN_REMEMBERED_SCROLL_TOP = 16;

let loaded = false;
let dirty = false;
let lifecycleListenersBound = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const scrollPositions = new Map<string, number>();

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  if (typeof sessionStorage === 'undefined') return;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'number' && item[1] > 0) {
        scrollPositions.set(item[0], Math.round(item[1]));
      }
    }
  } catch {
    // 隐私模式或受损的 sessionStorage 缓存跳过读取，仅使用当前会话内存记录。
  }
}

function syncToSessionStorage() {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  dirty = false;
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...scrollPositions.entries()]));
  } catch {
    // sessionStorage 不可用或配额不足时静默降级为纯内存记忆，不影响阅读。
  }
}

function ensureLifecycleFlushBound() {
  if (lifecycleListenersBound || typeof window === 'undefined') return;
  lifecycleListenersBound = true;
  window.addEventListener('pagehide', flushReaderScrollMemory);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushReaderScrollMemory();
    });
  }
}

export function flushReaderScrollMemory() {
  if (!dirty) return;
  syncToSessionStorage();
}

export function scheduleFlushReaderScrollMemory() {
  if (!dirty || flushTimer !== null) return;
  if (typeof setTimeout !== 'function') {
    flushReaderScrollMemory();
    return;
  }
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushReaderScrollMemory();
  }, 0);
}

export function buildReaderScrollKey(appId: string, identity: ReadonlyArray<string | number>): string {
  const cleanAppId = appId.trim();
  if (!cleanAppId || !identity.length) return '';
  const suffix = identity.map(part => String(part ?? '').trim()).filter(Boolean).join(':');
  return suffix ? `${cleanAppId}::${suffix}` : '';
}

export function getReaderScrollPosition(key: string): number {
  if (!key) return 0;
  ensureLoaded();
  return scrollPositions.get(key) ?? 0;
}

export function saveReaderScrollPosition(key: string, scrollTop: number, options?: { persist?: boolean }) {
  if (!key) return;
  ensureLoaded();
  ensureLifecycleFlushBound();
  const persist = options?.persist ?? true;
  const normalized = Math.round(Number.isFinite(scrollTop) ? scrollTop : 0);
  if (normalized <= MIN_REMEMBERED_SCROLL_TOP) {
    if (scrollPositions.delete(key)) {
      dirty = true;
      if (persist) syncToSessionStorage();
    } else if (persist && dirty) {
      syncToSessionStorage();
    }
    return;
  }
  const previous = scrollPositions.get(key);
  if (previous !== normalized) {
    scrollPositions.delete(key);
    scrollPositions.set(key, normalized);
    while (scrollPositions.size > MAX_ENTRIES) {
      const oldest = scrollPositions.keys().next().value;
      if (oldest === undefined) break;
      scrollPositions.delete(oldest);
    }
    dirty = true;
  }
  if (persist && dirty) {
    syncToSessionStorage();
  }
}

export function clearReaderScrollPosition(key: string) {
  if (!key) return;
  ensureLoaded();
  if (scrollPositions.delete(key)) {
    dirty = true;
    syncToSessionStorage();
  }
}
