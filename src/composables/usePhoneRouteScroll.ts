import type { PhoneRoute } from '@/store/phone';
import type { Ref } from 'vue';

type RouteScrollSnapshot = {
  regions: number[];
  screenTop: number;
};

export function usePhoneRouteScroll(options: {
  currentRoute: Ref<PhoneRoute>;
  mountedAppId: Ref<string>;
  screenEl: Ref<HTMLElement | null>;
}) {
  const { currentRoute, mountedAppId, screenEl } = options;
  const routeScrollSnapshots = new WeakMap<PhoneRoute, RouteScrollSnapshot>();
  let routeScrollRestoreSequence = 0;
  const nonScrollableTags = new Set([
    'A',
    'B',
    'BLOCKQUOTE',
    'BR',
    'BUTTON',
    'CODE',
    'DD',
    'DT',
    'EM',
    'FIGCAPTION',
    'FIGURE',
    'H1',
    'H2',
    'H3',
    'H4',
    'HEADER',
    'HR',
    'I',
    'IMG',
    'INPUT',
    'LABEL',
    'LEGEND',
    'LI',
    'OPTION',
    'P',
    'PATH',
    'SMALL',
    'SPAN',
    'STRONG',
    'SUMMARY',
    'SVG',
    'TD',
    'TH',
    'TR',
  ]);

  function getRouteScrollRegions(screen: HTMLElement) {
    const regions: HTMLElement[] = [];
    const elements = screen.querySelectorAll<HTMLElement>('*');
    for (let index = 0; index < elements.length; index += 1) {
      const element = elements[index]!;
      if (element === screen || nonScrollableTags.has(element.tagName)) continue;
      if (element.clientHeight <= 0 || element.scrollHeight <= element.clientHeight + 1) continue;
      const overflowY = getComputedStyle(element).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') regions.push(element);
    }
    return regions;
  }

  function hasScrolledChildRegion(screen: HTMLElement) {
    const elements = screen.querySelectorAll<HTMLElement>('*');
    for (let index = 0; index < elements.length; index += 1) {
      const element = elements[index]!;
      if (element === screen || nonScrollableTags.has(element.tagName)) continue;
      if (element.scrollTop > 0) return true;
    }
    return false;
  }

  function captureRouteScroll(screen: HTMLElement): RouteScrollSnapshot {
    return {
      regions: hasScrolledChildRegion(screen) ? getRouteScrollRegions(screen).map(element => element.scrollTop) : [],
      screenTop: screen.scrollTop,
    };
  }

  function restoreRouteScroll(screen: HTMLElement, snapshot?: RouteScrollSnapshot) {
    screen.scrollTop = snapshot?.screenTop ?? 0;
    if (!snapshot || !snapshot.regions.some(top => top > 0)) return;
    getRouteScrollRegions(screen).forEach((element, index) => {
      element.scrollTop = snapshot.regions[index] ?? 0;
    });
  }

  watch([currentRoute, mountedAppId], async ([nextRoute, readyAppId], [previousRoute]) => {
    const sequence = ++routeScrollRestoreSequence;
    const screen = screenEl.value;
    if (screen && previousRoute && previousRoute !== nextRoute) {
      routeScrollSnapshots.set(previousRoute, captureRouteScroll(screen));
    }
    if (nextRoute.appId !== 'home' && readyAppId !== nextRoute.appId) return;
    await nextTick();
    if (sequence !== routeScrollRestoreSequence || !screenEl.value) return;
    const snapshot = routeScrollSnapshots.get(nextRoute);
    restoreRouteScroll(screenEl.value, snapshot);
    if (!snapshot || (!snapshot.screenTop && !snapshot.regions.some(top => top > 0))) return;
    window.setTimeout(() => {
      if (sequence !== routeScrollRestoreSequence || !screenEl.value) return;
      restoreRouteScroll(screenEl.value, snapshot);
    }, 80);
    window.setTimeout(() => {
      if (sequence !== routeScrollRestoreSequence || !screenEl.value) return;
      restoreRouteScroll(screenEl.value, snapshot);
    }, 240);
  });
}
