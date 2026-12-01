import type { SummaryEntry } from '@/type/summary';
import { getSourceLastFloor } from '@/util/sourceFloor';
import {
  GenerationRequestPartsSchema,
  SimpleXmlResultSchema,
  type GenerationAdapter,
  type SimpleXmlResult,
} from '@/type/generation';
import { captureContentCleanupSnapshot } from '@/util/contentCleanup';
import type { ContentCleanupSnapshot } from '@/type/contentVersion';
import { parseSimpleXmlResult } from '@/util/generation';
import { parseConfiguredOutput } from '@/util/outputParsing';
import { parsePrettified } from '@/util/zod';

export const SummaryGenerateConfigSchema = z.object({
  appPrompt: z.string(),
  bookId: z.string(),
  entryId: z.string().default(''),
  versionId: z.string().default(''),
  outputFormat: z.string(),
  userRequirement: z.string().default(''),
});
export type SummaryGenerateConfig = z.infer<typeof SummaryGenerateConfigSchema>;

export function createSummaryGenerationAdapter(summaryStore: {
  appendEntryVersion: (
    bookId: string,
    entryId: string,
    input: Pick<SummaryEntry, 'title' | 'content'> & {
      generationRecord?: SummaryEntry['generationRecord'];
      cleanup?: ContentCleanupSnapshot;
      rangeLabel?: string;
    },
  ) => { entry: SummaryEntry } | null;
  createEntry: (
    bookId: string,
    input: Pick<SummaryEntry, 'title' | 'content' | 'rangeLabel'> & {
      directoryOrder?: number;
      generationRecord?: SummaryEntry['generationRecord'];
      cleanup?: ContentCleanupSnapshot;
      sourceFloorEnd?: number;
    },
  ) => SummaryEntry | null;
}) {
  return {
    actionId: 'generate',
    appId: 'summary',
    buildRequest(config) {
      return parsePrettified(GenerationRequestPartsSchema, {
        appPrompt: config.appPrompt,
        outputFormat: config.outputFormat,
        taskInstruction: '请根据本次选中的来源楼层和引用内容生成总结。',
        userRequirement: config.userRequirement,
      });
    },
    configSchema: SummaryGenerateConfigSchema,
    parse(raw) {
      return parseConfiguredOutput('summary.generate', raw, SimpleXmlResultSchema, () => parseSimpleXmlResult(raw));
    },
    async save(result, context) {
      const sourceFloorEnd = getSourceLastFloor(context.source);
      const entryId = context.config.entryId || '';
      if (entryId) {
        const appended = summaryStore.appendEntryVersion(context.config.bookId, entryId, {
          content: result.content,
          cleanup: captureContentCleanupSnapshot(context.replay.tavernPresetName),
          generationRecord: context.generationRecord,
          rangeLabel: context.source.label,
          title: result.title,
        });
        if (!appended) {
          throw new Error('目标总结条目已不存在，无法保存为新版本');
        }
        return {
          entityId: appended.entry.id,
          entry: appended.entry,
        };
      }
      const entry = summaryStore.createEntry(context.config.bookId, {
        content: result.content,
        cleanup: captureContentCleanupSnapshot(context.replay.tavernPresetName),
        rangeLabel: context.source.label,
        directoryOrder: sourceFloorEnd,
        generationRecord: context.generationRecord,
        sourceFloorEnd,
        title: result.title,
      });
      if (!entry) {
        throw new Error('目标总结集不存在，无法保存生成结果');
      }
      return {
        entityId: entry.id,
        entry,
      };
    },
  } satisfies GenerationAdapter<SummaryGenerateConfig, SimpleXmlResult, { entityId: string; entry: SummaryEntry }>;
}
