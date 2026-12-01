import { getActivePinia, storeToRefs } from 'pinia';
import { usePresetLinkStore } from '@/apps/preset-link/store';
import { useRegexDisplayStore } from '@/apps/regex-display/store';
import { useSettingsStore } from '@/store/settings';
import type { ContentCleanupSnapshot } from '@/type/contentVersion';
import { getRegexRulesByIds } from '@/util/regexDisplay';

/**
 * 生成结果保存时固化当时生效的预设所绑定的「正文清理」规则。
 * 优先使用调用方传入的预设（生成记录 replay 里的 preset），
 * 其次使用生成页当前选择，最后回落到当前聊天的预设绑定。
 * 不读阅读 App 的全局清理设置。
 */
export function captureContentCleanupSnapshot(presetName = ''): ContentCleanupSnapshot | undefined {
  // 单元测试与后台脚本没有 Pinia，此时不固化快照（老内容本来也不套规则）。
  if (!getActivePinia()) return undefined;
  const presetLink = usePresetLinkStore();
  const { settings } = storeToRefs(useSettingsStore());
  const selectedPreset = presetName.trim() || settings.value.generation.tavernPresetName.trim();
  const presetKey = selectedPreset || presetLink.getBinding()?.presetName?.trim();
  if (!presetKey) return undefined;
  const ruleIds = presetLink.getReaderProfile(presetKey)?.readerCleanupRuleIds ?? [];
  if (!ruleIds.length) return undefined;
  const rules = getRegexRulesByIds(useRegexDisplayStore().rules, ruleIds, 'replace');
  if (!rules.length) return undefined;
  return {
    enabled: true,
    rules: rules.map(rule => ({
      find: rule.pattern,
      flags: rule.flags,
      renderMode: rule.renderMode,
      replace: rule.replacement,
    })),
  };
}

type CleanupReplayCarrier = {
  generationRecord?: { replay?: { tavernPresetName?: string } } | null;
  replay?: { tavernPresetName?: string } | null;
};

/** 预览保存时按这次生成实际使用的预设固化清理规则。 */
export function contentCleanupForPreview(preview: CleanupReplayCarrier | null | undefined): ContentCleanupSnapshot | undefined {
  const presetName = preview?.generationRecord?.replay?.tavernPresetName || preview?.replay?.tavernPresetName || '';
  return captureContentCleanupSnapshot(presetName);
}
