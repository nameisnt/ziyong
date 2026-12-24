export interface DebouncedPersistController {
  schedule: () => void;
  flush: () => void;
  cancel: () => void;
  dispose: () => void;
}

const activeFlushes = new Set<() => void>();

export function createDebouncedPersist(fn: () => void, delayMs = 180): DebouncedPersistController {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending = false;

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (!pending) return;
    pending = false;
    fn();
  };

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    pending = false;
  };

  const schedule = () => {
    pending = true;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(flush, delayMs);
  };

  const dispose = () => {
    cancel();
    activeFlushes.delete(flush);
  };

  activeFlushes.add(flush);
  return { schedule, flush, cancel, dispose };
}

export function flushPendingSettingsPersists() {
  for (const flush of [...activeFlushes]) {
    flush();
  }
}
