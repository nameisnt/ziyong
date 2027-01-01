import type { TextProviderSelection } from '@/util/textProvider';

const TextProviderSelectionSchema = z
  .string()
  .refine(value => value === 'inherit' || value === 'tavern' || value.startsWith('external:'))
  .transform(value => value as TextProviderSelection);

export const GenerationRangeSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
});
export type GenerationRange = z.infer<typeof GenerationRangeSchema>;

export function expandGenerationRanges(ranges: readonly GenerationRange[]): number[] {
  const ids: number[] = [];
  for (const range of ranges) {
    if (
      !Number.isInteger(range.start) ||
      !Number.isInteger(range.end) ||
      range.start < 0 ||
      range.end < range.start ||
      range.end - range.start > 50_000
    ) {
      continue;
    }
    for (let id = range.start; id <= range.end; id += 1) {
      ids.push(id);
    }
  }
  return ids;
}

/** Records whether a persisted raw output is known to be the complete model response. */
export const RawOutputSemanticsSchema = z.enum(['legacy-unknown', 'original-v1']);
export type RawOutputSemantics = z.infer<typeof RawOutputSemanticsSchema>;

export const SourceSelectionSchema = z
  .object({
    scopeId: z.string(),
    chatIdAtGeneration: z.string(),
    mode: z.enum(['none', 'latest', 'fromStart', 'all', 'single', 'recent', 'range']),
    ranges: z.array(GenerationRangeSchema).default([]),
    messageIds: z.array(z.number().int().nonnegative()).default([]),
    label: z.string(),
    sortKey: z.number().int().nonnegative(),
  })
  .transform(source => ({
    ...source,
    messageIds: source.messageIds.length ? source.messageIds : expandGenerationRanges(source.ranges),
  }));
export type SourceSelection = z.infer<typeof SourceSelectionSchema>;

export const GenerationRequestPartsSchema = z.object({
  context: z.string().optional(),
  references: z.string().optional(),
  taskInstruction: z.string().optional(),
  taskTemplateVariables: z.record(z.string(), z.string()).optional(),
  appPrompt: z.string().optional(),
  typePrompt: z.string().optional(),
  userRequirement: z.string().optional(),
  outputFormat: z.string(),
});
export type GenerationRequestParts = z.infer<typeof GenerationRequestPartsSchema>;

export const GenerationReplayReferenceSchema = z.object({
  content: z.string(),
  id: z.string(),
  sourcePath: z.array(z.string()).default([]),
  timeLabel: z.string().optional(),
  title: z.string(),
  updatedAt: z.string().optional(),
  versionId: z.string().optional(),
});

export const GenerationReplaySnapshotSchema = z.object({
  config: z.record(z.string(), z.unknown()).default({}),
  connectionSelection: TextProviderSelectionSchema.default('inherit'),
  references: z.array(GenerationReplayReferenceSchema).default([]),
  request: GenerationRequestPartsSchema,
  source: SourceSelectionSchema,
  sourceInput: z
    .object({
      fromStartEnd: z.number().int().nonnegative().optional(),
      rangeText: z.string().optional(),
      recentCount: z.number().int().positive().optional(),
      singleMessageId: z.number().int().nonnegative().optional(),
    })
    .optional(),
  tavernPresetName: z.string().default(''),
});
export type GenerationReplaySnapshot = z.infer<typeof GenerationReplaySnapshotSchema>;

export const HiddenGenerationRecordSchema = z.object({
  id: z.string(),
  actionId: z.string(),
  createdAt: z.string(),
  reasoning: z.string().optional(),
  replay: GenerationReplaySnapshotSchema,
});
export type HiddenGenerationRecord = z.infer<typeof HiddenGenerationRecordSchema>;

export type GenerationAdapter<TConfig, TResult, TSaveResult = { entityId: string }> = {
  actionId: string;
  appId: string;
  buildRequest: (config: TConfig) => GenerationRequestParts;
  configSchema: z.ZodType<TConfig>;
  parse: (raw: string, config: TConfig) => XmlParseResult<TResult>;
  preserveSaveFailure?: boolean;
  save: (result: TResult, context: GenerationSaveContext<TConfig>) => Promise<TSaveResult> | TSaveResult;
};

export type GenerationSaveContext<TConfig = unknown> = {
  config: TConfig;
  generationRecord: HiddenGenerationRecord;
  rawOutput: string;
  rawOutputSemantics: RawOutputSemantics;
  replay: GenerationReplaySnapshot;
  scopeId: string;
  source: SourceSelection;
  warnings: string[];
};

export const FailedGenerationDraftSchema = z.object({
  id: z.string(),
  appId: z.string(),
  actionId: z.string(),
  context: z.record(z.string(), z.unknown()).default({}),
  generationRecord: HiddenGenerationRecordSchema.optional(),
  rawOutput: z.string(),
  rawOutputSemantics: RawOutputSemanticsSchema.default('legacy-unknown'),
  warnings: z.array(z.string()).default([]),
  createdAt: z.string(),
  source: SourceSelectionSchema,
});
export type FailedGenerationDraft = z.infer<typeof FailedGenerationDraftSchema>;

export const ContentXmlResultSchema = z.object({
  content: z.string(),
});
export type ContentXmlResult = z.infer<typeof ContentXmlResultSchema>;

export const SimpleXmlResultSchema = z.object({
  title: z.string(),
  content: z.string(),
});
export type SimpleXmlResult = z.infer<typeof SimpleXmlResultSchema>;

const FORUM_OP_FALSE_TOKENS = ['false', 'no', '不是', '否', '0', '０', 'off'];
const FORUM_OP_TRUE_TOKENS = ['true', 'yes', '是', '楼主', '1', '１', 'on'];

/**
 * 模型偶尔把 <is_op> 写成「是（楼主）」「TRUE」「1.0」这类带修饰的文本。
 * 统一去掉首尾引号、括号和标点后再判断；实在认不出来就按「不是楼主」处理，
 * 不因为一个展示标记让整次生成被判失败。
 */
const ForumOriginalPosterFlagSchema = z.preprocess(value => {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return value;
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/[^\p{L}\p{N}]+$/u, '');
  if (!normalized) return value;
  if (FORUM_OP_FALSE_TOKENS.some(token => normalized.startsWith(token))) return false;
  if (FORUM_OP_TRUE_TOKENS.some(token => normalized.startsWith(token))) return true;
  return false;
}, z.boolean());

export const ForumXmlReplySchema = z.object({
  author: z.string(),
  content: z.string(),
  isOriginalPoster: ForumOriginalPosterFlagSchema,
});
export type ForumXmlReply = z.infer<typeof ForumXmlReplySchema>;

export const ForumXmlResultSchema = z.object({
  board: z.string().min(1),
  title: z.string(),
  author: z.string(),
  content: z.string(),
  replies: z.array(ForumXmlReplySchema).default([]),
});
export type ForumXmlResult = z.infer<typeof ForumXmlResultSchema>;

export const ForumRepliesXmlResultSchema = z.object({
  replies: z.array(ForumXmlReplySchema).default([]),
});
export type ForumRepliesXmlResult = z.infer<typeof ForumRepliesXmlResultSchema>;

export type XmlParseSuccess<T> = {
  data: T;
  ok: true;
  raw: string;
  warnings: string[];
};

export type XmlParseFailure = {
  ok: false;
  raw: string;
  warnings: string[];
};

export type XmlParseResult<T> = XmlParseSuccess<T> | XmlParseFailure;

export type GenerationExecutionFailure = {
  draft: FailedGenerationDraft;
  rawOutput: string;
  rawOutputSemantics: RawOutputSemantics;
  source: SourceSelection;
  status: 'failed';
  warnings: string[];
};

export type GenerationExecutionPreview<TResult> = {
  data: TResult;
  generationRecord: HiddenGenerationRecord;
  rawOutput: string;
  rawOutputSemantics: RawOutputSemantics;
  replay: GenerationReplaySnapshot;
  source: SourceSelection;
  status: 'preview';
  warnings: string[];
};

export type GenerationExecutionSaved<TResult, TSaveResult> = {
  data: TResult;
  generationRecord: HiddenGenerationRecord;
  rawOutput: string;
  rawOutputSemantics: RawOutputSemantics;
  replay: GenerationReplaySnapshot;
  saved: TSaveResult;
  source: SourceSelection;
  status: 'saved';
  warnings: string[];
};

export type GenerationExecutionResult<TResult, TSaveResult = { entityId: string }> =
  GenerationExecutionFailure | GenerationExecutionPreview<TResult> | GenerationExecutionSaved<TResult, TSaveResult>;
