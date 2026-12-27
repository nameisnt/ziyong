<template>
  <div v-show="visible" class="pc-float-ball-root">
    <button
      ref="buttonEl"
      type="button"
      :class="[
        'pc-float-ball',
        {
          'is-dragging': dragging,
          'is-snapping': snapping,
          'is-edge-tucked': edgeTucked && edgeDockActive && !dragging,
          'dock-left': dockSide === 'left',
          'dock-right': dockSide === 'right',
        },
      ]"
      :style="buttonStyle"
      :title="t`打开功能性阅读器`"
      :aria-label="t`打开功能性阅读器`"
      @click.stop.prevent="onClick"
      @pointerdown.stop="onPointerDown"
      @pointermove.stop="onPointerMove"
      @pointerup.stop="onPointerUp"
      @pointercancel.stop="onPointerCancel"
    >
      <i class="fa-solid fa-mobile-screen-button"></i>
    </button>
  </div>
</template>

<script setup lang="ts">
import { usePhoneStore } from '@/store/phone';
import { useSettingsStore } from '@/store/settings';
import {
  FLOAT_BALL_EDGE_HIDE_DELAY_MS,
  isMobileFloatBallViewport,
  resolveFloatBallPosition,
  shouldFloatBallEdgeDock,
  type FloatBallDockSide,
} from '@/util/floatBallEdgeDock';
import { storeToRefs } from 'pinia';

const buttonEl = ref<HTMLButtonElement | null>(null);
const settingsStore = useSettingsStore();
const phone = usePhoneStore();
const { settings } = storeToRefs(settingsStore);
const { isOpen } = storeToRefs(phone);

const x = ref(0);
const y = ref(0);
const dockSide = ref<FloatBallDockSide>('right');
const isMobileViewport = ref(isMobileFloatBallViewport());
const edgeTucked = ref(false);
const pointerId = ref<number | null>(null);
const startX = ref(0);
const startY = ref(0);
const originX = ref(0);
const originY = ref(0);
const dragging = ref(false);
const snapping = ref(false);
const suppressClickUntil = ref(0);
let edgeHideTimer: number | null = null;
let snapTimer: number | null = null;
let resizeFrame: number | null = null;

const visible = computed(() => settings.value.floatBallEnabled && !isOpen.value);
const edgeDockActive = computed(() =>
  shouldFloatBallEdgeDock(settings.value.floatBallEdgeDockMode, isMobileViewport.value),
);
const buttonStyle = computed(() => ({
  left: `${x.value}px`,
  top: `${y.value}px`,
  width: `${settings.value.floatBallSize}px`,
  height: `${settings.value.floatBallSize}px`,
  background: settings.value.floatBallColor,
}));

function clearEdgeHideTimer() {
  if (edgeHideTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(edgeHideTimer);
  }
  edgeHideTimer = null;
}

function scheduleEdgeTuck() {
  clearEdgeHideTimer();
  if (typeof window === 'undefined') return;
  if (!edgeDockActive.value || !visible.value || dragging.value) {
    edgeTucked.value = false;
    return;
  }
  edgeHideTimer = window.setTimeout(() => {
    edgeHideTimer = null;
    if (edgeDockActive.value && visible.value && !dragging.value && pointerId.value === null) {
      edgeTucked.value = true;
    }
  }, FLOAT_BALL_EDGE_HIDE_DELAY_MS);
}

function clampPosition(nextX: number, nextY: number, snapToEdge = false) {
  return resolveFloatBallPosition({
    x: nextX,
    y: nextY,
    size: settings.value.floatBallSize,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    edgeDockActive: edgeDockActive.value,
    snapToEdge,
  });
}

function getDefaultPosition() {
  const size = settings.value.floatBallSize;
  return clampPosition(window.innerWidth - size - 24, window.innerHeight - size - 110, edgeDockActive.value);
}

function syncPositionFromSettings() {
  if (typeof window === 'undefined') return;
  isMobileViewport.value = isMobileFloatBallViewport();
  const position =
    settings.value.floatBallX === null || settings.value.floatBallY === null
      ? getDefaultPosition()
      : clampPosition(settings.value.floatBallX, settings.value.floatBallY, edgeDockActive.value);
  x.value = position.x;
  y.value = position.y;
  dockSide.value = position.side;
  if (!edgeDockActive.value) {
    clearEdgeHideTimer();
    edgeTucked.value = false;
  } else if (!edgeTucked.value) {
    scheduleEdgeTuck();
  }
}

function persistPosition() {
  settingsStore.setFloatBallPosition(x.value, y.value);
}

function openFromBall() {
  clearEdgeHideTimer();
  edgeTucked.value = false;
  phone.openPhone();
}

function onPointerDown(event: PointerEvent) {
  clearEdgeHideTimer();
  edgeTucked.value = false;
  pointerId.value = event.pointerId;
  startX.value = event.clientX;
  startY.value = event.clientY;
  originX.value = x.value;
  originY.value = y.value;
  dragging.value = false;
  buttonEl.value?.setPointerCapture?.(event.pointerId);
}

function onPointerMove(event: PointerEvent) {
  if (pointerId.value !== event.pointerId) return;

  const deltaX = event.clientX - startX.value;
  const deltaY = event.clientY - startY.value;
  if (!dragging.value && Math.hypot(deltaX, deltaY) > 6) {
    dragging.value = true;
  }
  if (!dragging.value) return;

  const next = clampPosition(originX.value + deltaX, originY.value + deltaY, false);
  x.value = next.x;
  y.value = next.y;
  dockSide.value = next.side;
}

function clearSnapTimer() {
  if (snapTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(snapTimer);
  }
  snapTimer = null;
  snapping.value = false;
}

function triggerSnapTransition() {
  if (!edgeDockActive.value || typeof window === 'undefined') return;
  clearSnapTimer();
  snapping.value = true;
  snapTimer = window.setTimeout(() => {
    snapTimer = null;
    snapping.value = false;
  }, 240);
}

function onPointerUp(event: PointerEvent) {
  if (pointerId.value !== event.pointerId) return;
  buttonEl.value?.releasePointerCapture?.(event.pointerId);

  const wasDragging = dragging.value;
  if (wasDragging) {
    triggerSnapTransition();
    const snapped = clampPosition(x.value, y.value, edgeDockActive.value);
    x.value = snapped.x;
    y.value = snapped.y;
    dockSide.value = snapped.side;
    persistPosition();
    suppressClickUntil.value = Date.now() + 300;
  }

  pointerId.value = null;
  window.setTimeout(
    () => {
      dragging.value = false;
      scheduleEdgeTuck();
    },
    wasDragging ? 300 : 0,
  );
}

function onPointerCancel(event: PointerEvent) {
  if (pointerId.value !== event.pointerId) return;
  buttonEl.value?.releasePointerCapture?.(event.pointerId);
  pointerId.value = null;
  if (dragging.value && edgeDockActive.value) {
    triggerSnapTransition();
    const snapped = clampPosition(x.value, y.value, true);
    x.value = snapped.x;
    y.value = snapped.y;
    dockSide.value = snapped.side;
  }
  dragging.value = false;
  scheduleEdgeTuck();
}

function onClick(event: MouseEvent) {
  event.preventDefault();
  event.stopPropagation();
  if (Date.now() < suppressClickUntil.value || dragging.value) return;
  openFromBall();
}

watch(
  () => [
    settings.value.floatBallX,
    settings.value.floatBallY,
    settings.value.floatBallSize,
    settings.value.floatBallEdgeDockMode,
  ],
  () => syncPositionFromSettings(),
  { immediate: true },
);

watch(visible, nextVisible => {
  if (nextVisible) {
    edgeTucked.value = false;
    syncPositionFromSettings();
    scheduleEdgeTuck();
  } else {
    clearEdgeHideTimer();
    edgeTucked.value = false;
  }
});

function scheduleResizeSync() {
  if (typeof window === 'undefined') return;
  if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
  resizeFrame = window.requestAnimationFrame(() => {
    resizeFrame = null;
    syncPositionFromSettings();
  });
}

onBeforeUnmount(() => {
  clearEdgeHideTimer();
  clearSnapTimer();
  if (resizeFrame !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(resizeFrame);
    resizeFrame = null;
  }
});

useEventListener(window, 'resize', scheduleResizeSync, { passive: true });
useEventListener(window, 'orientationchange', scheduleResizeSync, { passive: true });
useEventListener(document, 'visibilitychange', () => {
  if (!document.hidden) syncPositionFromSettings();
});
</script>

<style scoped>
.pc-float-ball-root {
  position: fixed;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  z-index: 2147482000;
}

.pc-float-ball {
  position: absolute;
  display: inline-grid;
  place-items: center;
  border: 0;
  border-radius: 999px;
  color: #fff;
  box-shadow: 0 14px 30px rgba(0, 0, 0, 0.24);
  pointer-events: auto;
  touch-action: none;
  user-select: none;
  cursor: pointer;
  font-size: 18px;
  contain: layout style;
  will-change: transform, opacity;
  transition:
    transform 240ms ease,
    opacity 240ms ease;
}

.pc-float-ball.is-snapping {
  transition:
    left 220ms ease,
    transform 240ms ease,
    opacity 240ms ease;
}

.pc-float-ball.is-dragging {
  transition: none;
}

.pc-float-ball.is-edge-tucked {
  opacity: 0.62;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.16);
}

.pc-float-ball.is-edge-tucked.dock-right {
  transform: translateX(48%);
}

.pc-float-ball.is-edge-tucked.dock-left {
  transform: translateX(-48%);
}

.pc-float-ball:not(.is-edge-tucked):hover {
  transform: translateY(-1px);
  box-shadow: 0 18px 34px rgba(0, 0, 0, 0.28);
}

.pc-float-ball.is-edge-tucked:hover {
  opacity: 1;
  transform: translateX(0);
  box-shadow: 0 14px 30px rgba(0, 0, 0, 0.24);
}

.pc-float-ball:not(.is-edge-tucked):active {
  transform: scale(0.97);
}
</style>
