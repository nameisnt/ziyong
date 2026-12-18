import { getRegisteredPhoneBackupDomains } from '@/core/appRegistry';
import { getCurrentChatScopeKey, getEffectiveScopeDataSync, readChatScopedEnvelope } from '@/store/chatScoped';
import { collectReplayReferenceUsage } from '@/util/scopeStorageCodec';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 统计当前聊天中所有生成记录引用了目标 ID（或任一前缀）的次数。
 */
export function countCurrentChatReplayReferences(targetIds: string | string[]): number {
  const ids = (Array.isArray(targetIds) ? targetIds : [targetIds]).filter(Boolean);
  if (!ids.length) return 0;
  const idSet = new Set(ids);
  const scopeKey = getCurrentChatScopeKey();
  let total = 0;

  for (const domain of getRegisteredPhoneBackupDomains()) {
    if (domain.scope !== 'chat') continue;
    try {
      let scopeData: unknown;
      if (domain.field) {
        const envelope = readChatScopedEnvelope(domain.field, scopeKey);
        scopeData = getEffectiveScopeDataSync(domain.field, envelope, scopeKey);
      } else {
        const envelope = domain.exportData(scopeKey);
        scopeData =
          isRecord(envelope) && envelope.__chatScoped === true && isRecord(envelope.scopes)
            ? envelope.scopes[scopeKey]
            : undefined;
      }
      if (typeof scopeData === 'undefined') continue;
      const usage = collectReplayReferenceUsage(scopeData);
      for (const id of idSet) {
        total += usage.get(id) ?? 0;
      }
    } catch {
      // 忽略尚未初始化或损坏的域，不阻断正常删除。
    }
  }
  return total;
}

export function appendReferenceDeletionWarning(baseMessage: string, targetIds: string | string[]): string {
  const count = countCurrentChatReplayReferences(targetIds);
  if (!count) return baseMessage;
  return `${baseMessage}\n\n注意：当前聊天中有 ${count} 条生成记录曾引用过此内容；删除后重新生成这些条目时将无法自动带入这段引用。`;
}
