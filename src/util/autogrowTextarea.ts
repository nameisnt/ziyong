import type { ObjectDirective } from 'vue';

export type AutogrowTextareaOptions = {
  maxHeight?: number;
  minHeight?: number;
};

const DEFAULT_MIN_HEIGHT = 68;
const DEFAULT_MAX_HEIGHT = 196;

export function syncTextareaAutoHeight(
  element: HTMLTextAreaElement | null | undefined,
  options: AutogrowTextareaOptions = {},
) {
  if (!element) return;
  const minHeight = options.minHeight ?? DEFAULT_MIN_HEIGHT;
  const maxHeight = options.maxHeight ?? DEFAULT_MAX_HEIGHT;
  element.style.height = 'auto';
  const measured = element.scrollHeight;
  if (!measured) {
    element.style.height = `${minHeight}px`;
    element.style.overflowY = 'hidden';
    return;
  }
  const nextHeight = Math.max(minHeight, Math.min(measured, maxHeight));
  element.style.height = `${nextHeight}px`;
  element.style.overflowY = measured > maxHeight ? 'auto' : 'hidden';
}

export const vAutogrow: ObjectDirective<HTMLTextAreaElement, AutogrowTextareaOptions | undefined> = {
  mounted(element, binding) {
    syncTextareaAutoHeight(element, binding.value);
  },
  updated(element, binding) {
    syncTextareaAutoHeight(element, binding.value);
  },
};
