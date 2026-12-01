import {
  GenerationRequestPartsSchema,
  SimpleXmlResultSchema,
  type GenerationAdapter,
  type SimpleXmlResult,
} from '@/type/generation';
import { captureContentCleanupSnapshot } from '@/util/contentCleanup';
import type { ContentCleanupSnapshot } from '@/type/contentVersion';
import type { TheaterEntry } from '@/type/theater';
import { parseTheaterXmlResult } from '@/util/generation';
import { parseConfiguredOutput } from '@/util/outputParsing';
import { parsePrettified } from '@/util/zod';

export const TheaterGenerateConfigSchema = z.object({
  appPrompt: z.string(),
  entryId: z.string().default(''),
  existingContent: z.string().default(''),
  mode: z.enum(['create', 'rewrite']).default('create'),
  outputFormat: z.string(),
  renderMode: z.enum(['markdown', 'frontend']).default('markdown'),
  typeId: z.string().default(''),
  typeName: z.string().default(''),
  typePrompt: z.string().default(''),
  userRequirement: z.string().default(''),
  versionId: z.string().default(''),
});
export type TheaterGenerateConfig = z.infer<typeof TheaterGenerateConfigSchema>;

export function createTheaterGenerationAdapter(theaterStore: {
  createEntry: (
    input: Pick<TheaterEntry, 'title' | 'content' | 'renderMode' | 'typeName'> &
      Partial<Pick<TheaterEntry, 'generationRecord' | 'generationReplay' | 'typeId'>> & { cleanup?: ContentCleanupSnapshot },
  ) => TheaterEntry;
  appendEntryVersion: (
    entryId: string,
    input: Pick<TheaterEntry, 'title' | 'content' | 'renderMode'> &
      Partial<Pick<TheaterEntry, 'generationRecord' | 'generationReplay'>> & { cleanup?: ContentCleanupSnapshot },
  ) => { entry: TheaterEntry; version: { id: string } } | null;
}) {
  return {
    actionId: 'generate',
    appId: 'theater',
    buildRequest(config) {
      const typeName = config.typeName.trim();
      const typeInstruction = typeName ? `本次小剧场类型为“${typeName}”。` : '';
      return parsePrettified(GenerationRequestPartsSchema, {
        appPrompt: config.appPrompt,
        context: '',
        outputFormat: config.outputFormat,
        taskInstruction: typeInstruction,
        taskTemplateVariables: {
          typeInstruction,
          typeName,
        },
        typePrompt: config.typePrompt.trim(),
        userRequirement: config.userRequirement,
      });
    },
    configSchema: TheaterGenerateConfigSchema,
    parse(raw) {
      return parseConfiguredOutput('theater.generate', raw, SimpleXmlResultSchema, () =>
        parseTheaterXmlResult(raw, { preserveContentMarkup: true }),
      );
    },
    async save(result, context) {
      if (context.config.mode === 'rewrite' && context.config.entryId) {
        const saved = theaterStore.appendEntryVersion(context.config.entryId, {
          content: result.content,
          cleanup: captureContentCleanupSnapshot(context.replay.tavernPresetName),
          generationRecord: context.generationRecord,
          renderMode: 'markdown',
          title: result.title,
        });
        if (!saved) throw new Error('目标小剧场不存在，无法保存重写版本');
        return {
          entityId: saved.entry.id,
          entry: saved.entry,
          versionId: saved.version.id,
        };
      }
      const entry = theaterStore.createEntry({
        content: result.content,
        cleanup: captureContentCleanupSnapshot(context.replay.tavernPresetName),
        generationRecord: context.generationRecord,
        renderMode: 'markdown',
        title: result.title,
        typeId: context.config.typeId,
        typeName: context.config.typeName,
      });
      return {
        entityId: entry.id,
        entry,
        versionId: undefined,
      };
    },
  } satisfies GenerationAdapter<
    TheaterGenerateConfig,
    SimpleXmlResult,
    { entityId: string; entry: TheaterEntry; versionId?: string }
  >;
}
