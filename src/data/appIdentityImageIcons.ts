import type { AppSvgPaper } from './appIdentitySvgIcons';
import bundleInk from '@/assets/resource-bundle-icons/ink.webp';
import bundleCrayon from '@/assets/resource-bundle-icons/crayon.webp';
import bundleParchment from '@/assets/resource-bundle-icons/parchment.webp';
import bundleModern from '@/assets/resource-bundle-icons/modern.webp';
import bundleModernDark from '@/assets/resource-bundle-icons/modern-dark.webp';

export type AppImagePaper = AppSvgPaper;

const imageModules = import.meta.glob('../assets/app-icons/**/*.webp', {
  eager: true,
  import: 'default',
  query: '?url',
}) as Record<string, string>;

const appIdentityImageIcons: Record<string, Partial<Record<AppImagePaper, string>>> = {};

for (const [path, url] of Object.entries(imageModules)) {
  const match = path.match(
    /\/app-icons\/(a4|graphite|parchment|velvet|xuan|cypress|sky|ocean|cardstock)\/([^/]+)\.webp$/u,
  );
  if (!match) continue;
  const [, paper, appId] = match as [string, AppImagePaper, string];
  (appIdentityImageIcons[appId] ??= {})[paper] = url;
}

// Modern paper uses the existing line-art style; illustrated papers share their matching artwork.
appIdentityImageIcons['resource-bundle'] = {
  a4: bundleModern,
  graphite: bundleModernDark,
  parchment: bundleParchment,
  velvet: bundleParchment,
  xuan: bundleInk,
  cypress: bundleInk,
  sky: bundleCrayon,
  ocean: bundleCrayon,
  cardstock: bundleCrayon,
};

export function getAppIdentityImageIcon(appId: string) {
  return appIdentityImageIcons[appId] ?? null;
}
