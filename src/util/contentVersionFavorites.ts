import type { ContentVersionBase } from '@/type/contentVersion';
import { resolveContentVersion } from '@/util/contentVersions';

export interface FavoriteVersionHolder<TVersion extends ContentVersionBase> {
  activeVersionId: string;
  favorite: boolean;
  versions: TVersion[];
}

export interface FavoritedContentVersion<TVersion extends ContentVersionBase> {
  totalVersions: number;
  version: TVersion | null;
  versionId: string;
  versionIndex: number;
}

function hasExplicitVersionFavorites<TVersion extends ContentVersionBase>(versions: readonly TVersion[]): boolean {
  return versions.some(version => typeof version.favorite === 'boolean');
}

/**
 * 把旧数据里只记在条目上的 favorite=true 落到当时的当前版本上，
 * 避免切换当前版本、追加新版本或删版本时丢失原本收藏的那一版。
 */
export function materializeContentVersionFavorites<TVersion extends ContentVersionBase>(
  holder: { activeVersionId: string; favorite?: boolean; versions: TVersion[] },
): void {
  if (!holder.versions.length) return;
  if (hasExplicitVersionFavorites(holder.versions)) return;
  if (!holder.favorite) return;
  const active = resolveContentVersion(holder.versions, holder.activeVersionId);
  for (const version of holder.versions) {
    version.favorite = version.id === active?.id;
  }
}

export function isContentVersionFavorited<TVersion extends ContentVersionBase>(
  holder: FavoriteVersionHolder<TVersion>,
  versionId = '',
): boolean {
  if (!holder.versions.length) return Boolean(holder.favorite);
  const target = resolveContentVersion(holder.versions, holder.activeVersionId, versionId);
  if (!target) return Boolean(holder.favorite);
  if (!hasExplicitVersionFavorites(holder.versions)) {
    if (!holder.favorite) return false;
    const active = resolveContentVersion(holder.versions, holder.activeVersionId);
    return Boolean(active && target.id === active.id);
  }
  return Boolean(target.favorite);
}

export function toggleContentVersionFavorite<TVersion extends ContentVersionBase>(
  holder: FavoriteVersionHolder<TVersion>,
  versionId = '',
  timestamp = new Date().toISOString(),
): boolean {
  if (!holder.versions.length) {
    holder.favorite = !holder.favorite;
    return holder.favorite;
  }
  materializeContentVersionFavorites(holder);
  const target = resolveContentVersion(holder.versions, holder.activeVersionId, versionId);
  if (!target) {
    holder.favorite = !holder.favorite;
    return holder.favorite;
  }
  const next = !target.favorite;
  target.favorite = next;
  if (next) {
    target.favoritedAt = timestamp;
  } else {
    delete target.favoritedAt;
  }
  const active = resolveContentVersion(holder.versions, holder.activeVersionId);
  holder.favorite = Boolean(active?.favorite);
  return next;
}

export function getFavoritedContentVersions<TVersion extends ContentVersionBase>(
  holder: FavoriteVersionHolder<TVersion>,
): FavoritedContentVersion<TVersion>[] {
  const totalVersions = holder.versions.length;
  if (!totalVersions) {
    return holder.favorite
      ? [{ totalVersions: 1, version: null, versionId: '', versionIndex: 1 }]
      : [];
  }
  if (!hasExplicitVersionFavorites(holder.versions)) {
    if (!holder.favorite) return [];
    const active = resolveContentVersion(holder.versions, holder.activeVersionId);
    if (!active) return [];
    const index = holder.versions.findIndex(version => version.id === active.id);
    return [
      {
        totalVersions,
        version: active,
        versionId: active.id,
        versionIndex: index >= 0 ? index + 1 : 1,
      },
    ];
  }
  const result: FavoritedContentVersion<TVersion>[] = [];
  holder.versions.forEach((version, index) => {
    if (!version.favorite) return;
    result.push({
      totalVersions,
      version,
      versionId: version.id,
      versionIndex: index + 1,
    });
  });
  return result;
}

export function hasContentVersion<TVersion extends ContentVersionBase>(
  holder: { versions: TVersion[] } | null | undefined,
  versionId = '',
): boolean {
  if (!holder) return false;
  if (!versionId || !holder.versions.length) return true;
  return holder.versions.some(version => version.id === versionId);
}

export function formatFavoriteVersionLabel(versionIndex: number, totalVersions: number): string {
  return totalVersions > 1 ? `版本 ${versionIndex}/${totalVersions}` : '';
}

export function resolveFavoriteVersionUpdatedAt<TVersion extends ContentVersionBase>(
  holder: { activeVersionId: string; updatedAt: string },
  version: TVersion | null,
): string {
  if (!version) return holder.updatedAt;
  if (version.favoritedAt) return version.favoritedAt;
  if (version.id !== holder.activeVersionId && version.createdAt) return version.createdAt;
  return holder.updatedAt;
}
