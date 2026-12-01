import { CharacterRefSchema } from '@/type/diary';
import {
  GenerationRequestPartsSchema,
  SimpleXmlResultSchema,
  type GenerationAdapter,
  type SimpleXmlResult,
} from '@/type/generation';
import { captureContentCleanupSnapshot } from '@/util/contentCleanup';
import type { ContentCleanupSnapshot } from '@/type/contentVersion';
import type { LetterBook, LetterEntry, LetterFormat } from '@/type/letter';
import { LetterFormatSchema } from '@/type/letter';
import { parseSimpleXmlResult } from '@/util/generation';
import { parseConfiguredOutput } from '@/util/outputParsing';
import { parsePrettified } from '@/util/zod';

export const LetterGenerateConfigSchema = z.object({
  appPrompt: z.string(),
  bookId: z.string().default(''),
  bookTitle: z.string().default(''),
  format: LetterFormatSchema,
  formatPrompt: z.string().default(''),
  entryId: z.string().default(''),
  existingContent: z.string().default(''),
  mode: z.enum(['create', 'rewrite']).default('create'),
  outputFormat: z.string(),
  recentLettersContext: z.string().default(''),
  receiver: CharacterRefSchema,
  sender: CharacterRefSchema,
  userRequirement: z.string().default(''),
  versionId: z.string().default(''),
});
export type LetterGenerateConfig = z.infer<typeof LetterGenerateConfigSchema>;

function formatLabel(format: LetterFormat) {
  if (format === 'sms') return '短信';
  if (format === 'email') return '邮件';
  if (format === 'note') return '便签';
  return '正式信件';
}

function buildTaskInstruction(config: LetterGenerateConfig) {
  return `请由${config.sender.name}写给${config.receiver.name}，采用${formatLabel(config.format)}形式。`;
}

export function createLettersGenerationAdapter(lettersStore: {
  createEntry: (
    input: Pick<LetterEntry, 'title' | 'content' | 'format' | 'sender' | 'receiver'> & {
      bookId?: string;
      bookTitle?: string;
      generationRecord?: LetterEntry['generationRecord'];
      cleanup?: ContentCleanupSnapshot;
      generationReplay?: LetterEntry['generationReplay'];
    },
  ) => { book: LetterBook; entry: LetterEntry } | null;
  appendEntryVersion: (
    bookId: string,
    entryId: string,
    input: Pick<LetterEntry, 'title' | 'content' | 'format'> &
      Partial<Pick<LetterEntry, 'generationRecord' | 'generationReplay'>> & { cleanup?: ContentCleanupSnapshot },
  ) => { book: LetterBook; entry: LetterEntry; version: { id: string } } | null;
}) {
  return {
    actionId: 'generate',
    appId: 'letters',
    buildRequest(config) {
      return parsePrettified(GenerationRequestPartsSchema, {
        appPrompt: config.appPrompt,
        context: config.recentLettersContext,
        outputFormat: config.outputFormat,
        taskInstruction: buildTaskInstruction(config),
        taskTemplateVariables: {
          formatLabel: formatLabel(config.format),
          receiverName: config.receiver.name,
          senderName: config.sender.name,
        },
        userRequirement: config.userRequirement,
      });
    },
    configSchema: LetterGenerateConfigSchema,
    parse(raw) {
      return parseConfiguredOutput('letters.generate', raw, SimpleXmlResultSchema, () => parseSimpleXmlResult(raw));
    },
    async save(result, context) {
      if (context.config.mode === 'rewrite' && context.config.bookId && context.config.entryId) {
        const saved = lettersStore.appendEntryVersion(context.config.bookId, context.config.entryId, {
          content: result.content,
          cleanup: captureContentCleanupSnapshot(context.replay.tavernPresetName),
          format: context.config.format,
          generationRecord: context.generationRecord,
          title: result.title,
        });
        if (!saved) throw new Error('目标书信不存在，无法保存重写版本');
        return {
          book: saved.book,
          entityId: saved.entry.id,
          entry: saved.entry,
          versionId: saved.version.id,
        };
      }
      const saved = lettersStore.createEntry({
        bookId: context.config.bookId || undefined,
        bookTitle: context.config.bookTitle || undefined,
        content: result.content,
        cleanup: captureContentCleanupSnapshot(context.replay.tavernPresetName),
        format: context.config.format,
        generationRecord: context.generationRecord,
        receiver: context.config.receiver,
        sender: context.config.sender,
        title: result.title,
      });
      if (!saved) {
        throw new Error('目标书信分册不存在，无法保存生成结果');
      }
      return {
        book: saved.book,
        entityId: saved.entry.id,
        entry: saved.entry,
        versionId: undefined,
      };
    },
  } satisfies GenerationAdapter<
    LetterGenerateConfig,
    SimpleXmlResult,
    { book: LetterBook; entityId: string; entry: LetterEntry; versionId?: string }
  >;
}
