<template>
  <div v-if="kind === 'plugin'" class="pc-preset-cleanup-binding">
    <header class="pc-preset-cleanup-head">
      <strong>
        正文清理
        <InfoHint text="用此预设生成的内容，保存时会按勾选的规则清理正文；阅读时按内容里保存的规则显示。" />
      </strong>
      <small>{{ draftReaderCleanupRuleIds.length ? `已选 ${draftReaderCleanupRuleIds.length} 条` : '未选择' }}</small>
    </header>
    <div v-if="readerCleanupRules.length" class="pc-preset-cleanup-list">
      <label v-for="rule in readerCleanupRules" :key="rule.id" class="pc-preset-cleanup-item">
        <input
          type="checkbox"
          :checked="draftReaderCleanupRuleIds.includes(rule.id ?? '')"
          @change="toggleCleanupRule(rule.id ?? '', ($event.target as HTMLInputElement).checked)"
        />
        <span>{{ rule.name || '未命名规则' }}</span>
      </label>
    </div>
    <p v-else class="pc-preset-cleanup-empty">正则显示里还没有可用的替换规则。</p>
    <div class="pc-form-actions pc-preset-cleanup-action">
      <button class="pc-primary-btn" type="button" @click="saveReaderProfile">保存正文清理</button>
    </div>
  </div>

  <details v-else class="pc-section-card pc-preset-owner">
    <summary class="pc-preset-owner-head">
      <div>
        <strong>
          阅读规则
          <InfoHint text="使用此预设阅读聊天时，标题提取、正文提取和正文清理会采用这里的设置。" />
        </strong>
      </div>
      <i class="fa-solid fa-chevron-right" aria-hidden="true"></i>
    </summary>

    <div class="pc-preset-owner-body">
      <div v-if="readerMigrationConflict" class="pc-preset-owner-conflict">
        <span>旧数据中有 {{ readerMigrationConflict.candidates.length }} 套不同阅读规则，请选择一套后保存。</span>
        <div>
          <button
            v-for="(candidate, index) in readerMigrationConflict.candidates"
            :key="`${candidate.readerTitleRuleId}-${candidate.readerContentRuleId}`"
            class="pc-soft-btn compact"
            type="button"
            @click="adoptReaderCandidate(candidate)"
          >
            候选 {{ index + 1 }} · {{ readerRuleName(candidate.readerTitleRuleId, '全局标题') }} /
            {{ readerRuleName(candidate.readerContentRuleId, '全局正文') }}
          </button>
        </div>
      </div>

      <div class="pc-preset-owner-rules">
        <label class="pc-field-group">
          <span class="pc-field-label">阅读标题规则</span>
          <SearchableCombobox
            v-model="draftReaderTitleRuleId"
            :options="readerTitleRuleOptions"
            placeholder="跟随全局阅读规则"
          />
        </label>
        <label class="pc-field-group">
          <span class="pc-field-label">阅读正文规则</span>
          <SearchableCombobox
            v-model="draftReaderContentRuleId"
            :options="readerContentRuleOptions"
            placeholder="跟随全局阅读规则"
          />
        </label>
      </div>

      <details class="pc-preset-cleanup" open>
        <summary>
          <span>正文清理</span>
          <small>{{
            draftReaderCleanupRuleIds.length ? `已选 ${draftReaderCleanupRuleIds.length} 条` : '未选择'
          }}</small>
        </summary>
        <div v-if="readerCleanupRules.length" class="pc-preset-cleanup-list">
          <label v-for="rule in readerCleanupRules" :key="rule.id" class="pc-preset-cleanup-item">
            <input
              type="checkbox"
              :checked="draftReaderCleanupRuleIds.includes(rule.id ?? '')"
              @change="toggleCleanupRule(rule.id ?? '', ($event.target as HTMLInputElement).checked)"
            />
            <span>{{ rule.name || '未命名规则' }}</span>
          </label>
        </div>
        <p v-else>正则显示里的替换规则会显示在这里。</p>
      </details>

      <div class="pc-form-actions pc-preset-owner-rule-action">
        <button class="pc-primary-btn" type="button" @click="saveReaderProfile">保存阅读规则</button>
      </div>
    </div>
  </details>
</template>

<script setup lang="ts">
import { defaultReaderBodyRegexDisplayRuleId, useRegexDisplayStore } from '@/apps/regex-display/store';
import { usePresetLinkStore, type PresetReaderProfile } from '@/apps/preset-link/store';
import InfoHint from '@/components/InfoHint.vue';
import SearchableCombobox from '@/components/SearchableCombobox.vue';
import { buildRegexRuleOptions, getRegexRulesByOperation } from '@/util/regexDisplay';
import { computed, ref, watch } from 'vue';

const props = withDefaults(
  defineProps<{
    kind?: 'tavern' | 'plugin';
    presetLabel?: string;
    presetName: string;
  }>(),
  { kind: 'tavern', presetLabel: '' },
);
const presetLinks = usePresetLinkStore();
const regexDisplay = useRegexDisplayStore();
const draftReaderCleanupRuleIds = ref<string[]>([]);
const draftReaderContentRuleId = ref('');
const draftReaderTitleRuleId = ref('');
const readerMigrationConflict = computed(() => presetLinks.getReaderMigrationConflict(props.presetName));
const extractionRules = computed(() => getRegexRulesByOperation(regexDisplay.rules, 'extract'));
const readerCleanupRules = computed(() => getRegexRulesByOperation(regexDisplay.rules, 'replace'));
const readerTitleRuleOptions = computed(() => [
  { label: '跟随全局阅读规则', value: '' },
  { label: '无正则', value: '__default_title__' },
  ...buildRegexRuleOptions(extractionRules.value),
]);
const readerContentRuleOptions = computed(() => {
  const options = buildRegexRuleOptions(extractionRules.value);
  return [
    { label: '跟随全局阅读规则', value: '' },
    ...(options.some(option => option.value === defaultReaderBodyRegexDisplayRuleId)
      ? []
      : [{ label: '默认楼层正文提取', value: defaultReaderBodyRegexDisplayRuleId }]),
    ...options,
  ];
});

function refresh() {
  const profile = presetLinks.getReaderProfile(props.presetName);
  draftReaderCleanupRuleIds.value = [...(profile?.readerCleanupRuleIds ?? [])];
  draftReaderContentRuleId.value = profile?.readerContentRuleId || '';
  draftReaderTitleRuleId.value = profile?.readerTitleRuleId || '';
}

function readerRuleName(ruleId: string, fallback: string) {
  if (!ruleId) return fallback;
  if (ruleId === '__default_title__') return '无标题正则';
  return extractionRules.value.find(rule => rule.id === ruleId)?.name || ruleId;
}

function adoptReaderCandidate(candidate: PresetReaderProfile) {
  draftReaderCleanupRuleIds.value = [...candidate.readerCleanupRuleIds];
  draftReaderContentRuleId.value = candidate.readerContentRuleId;
  draftReaderTitleRuleId.value = candidate.readerTitleRuleId;
}

function toggleCleanupRule(ruleId: string, enabled: boolean) {
  draftReaderCleanupRuleIds.value = enabled
    ? [...new Set([...draftReaderCleanupRuleIds.value, ruleId])]
    : draftReaderCleanupRuleIds.value.filter(id => id !== ruleId);
}

function saveReaderProfile() {
  presetLinks.saveReaderProfile(props.presetName, {
    readerCleanupRuleIds: draftReaderCleanupRuleIds.value,
    readerContentRuleId: draftReaderContentRuleId.value,
    readerTitleRuleId: draftReaderTitleRuleId.value,
  });
  toastr.success(
    props.kind === 'plugin'
      ? `已保存预设“${props.presetLabel || props.presetName}”的正文清理规则`
      : `已保存预设“${props.presetName}”的阅读规则`,
  );
}

watch([() => props.presetName, () => presetLinks.revision], refresh, { immediate: true });
</script>

<style scoped>
.pc-preset-owner {
  padding: 12px;
}
.pc-preset-owner > summary {
  list-style: none;
}
.pc-preset-owner > summary::-webkit-details-marker {
  display: none;
}
.pc-preset-owner-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  cursor: pointer;
}
.pc-preset-owner-head > div {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.pc-preset-cleanup small,
.pc-preset-cleanup p {
  color: var(--pc-muted);
  font-size: 12px;
}
.pc-preset-owner-head > i {
  color: var(--pc-muted);
  font-size: 12px;
  transition: transform 0.16s ease;
}
.pc-preset-owner[open] > .pc-preset-owner-head > i {
  transform: rotate(90deg);
}
.pc-preset-owner-body {
  display: grid;
  gap: 10px;
  padding-top: 10px;
}
.pc-preset-owner-rules {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.pc-preset-cleanup {
  border-top: 1px solid var(--pc-border);
  padding-top: 10px;
}
.pc-preset-cleanup summary,
.pc-preset-cleanup-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.pc-preset-cleanup-binding {
  display: grid;
  gap: 8px;
  margin-top: 12px;
  border-top: 1px solid var(--pc-border);
  padding-top: 12px;
}
.pc-preset-cleanup-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.pc-preset-cleanup-head small,
.pc-preset-cleanup-empty {
  color: var(--pc-muted);
  font-size: 12px;
}
.pc-preset-cleanup-list {
  display: grid;
  gap: 6px;
}
.pc-preset-cleanup-item {
  justify-content: flex-start;
}
.pc-preset-cleanup-action {
  margin: 0;
}
</style>
