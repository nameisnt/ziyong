<template>
  <BaguDetailPage
    :apply-handler="applyHandler"
    :content="entry.content"
    :meta="entry.occurredAt"
    :title="formatDiaryDisplayTitle(entry)"
  />
</template>

<script setup lang="ts">
import BaguDetailPage from '@/components/BaguDetailPage.vue';
import type { DiaryEntry } from '@/type/diary';
import type { BaguWritebackResult } from '@/util/bagu';
import { formatDiaryDisplayTitle } from '@/util/referenceTitleBadges';

defineProps<{
  applyHandler: (content: string) => BaguWritebackResult | Promise<BaguWritebackResult>;
  entry: DiaryEntry;
}>();
</script>
