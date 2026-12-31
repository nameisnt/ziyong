import type { Ref } from 'vue';

export function useDeferredAppMount(isOpen: Ref<boolean>, appId: Ref<string>, maxCachedApps = 3) {
  const mountedAppId = ref('');
  const cachedAppIds: string[] = [];
  let scheduleSequence = 0;
  let pendingFrame = 0;

  function recordCachedApp(nextAppId: string) {
    if (!nextAppId || nextAppId === 'home') return;
    const existingIndex = cachedAppIds.indexOf(nextAppId);
    if (existingIndex >= 0) cachedAppIds.splice(existingIndex, 1);
    cachedAppIds.push(nextAppId);
    if (cachedAppIds.length > maxCachedApps) cachedAppIds.shift();
  }

  function cancelPendingFrame() {
    if (!pendingFrame) return;
    window.cancelAnimationFrame(pendingFrame);
    pendingFrame = 0;
  }

  function scheduleMount(open: boolean, nextAppId: string) {
    const sequence = ++scheduleSequence;
    cancelPendingFrame();

    if (!open || nextAppId === 'home') {
      mountedAppId.value = '';
      return;
    }

    if (mountedAppId.value === nextAppId) {
      recordCachedApp(nextAppId);
      return;
    }
    if (cachedAppIds.includes(nextAppId)) {
      recordCachedApp(nextAppId);
      mountedAppId.value = nextAppId;
      return;
    }
    mountedAppId.value = '';
    void nextTick(() => {
      pendingFrame = window.requestAnimationFrame(() => {
        pendingFrame = 0;
        if (sequence !== scheduleSequence || !isOpen.value || appId.value !== nextAppId) return;
        recordCachedApp(nextAppId);
        mountedAppId.value = nextAppId;
      });
    });
  }

  watch([isOpen, appId], ([open, nextAppId]) => scheduleMount(open, nextAppId), {
    immediate: true,
    flush: 'pre',
  });

  onScopeDispose(() => {
    scheduleSequence += 1;
    cancelPendingFrame();
  });

  return {
    mountedAppId,
  };
}
