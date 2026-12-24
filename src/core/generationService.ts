import { getCurrentChatScopeKey } from '@/store/chatScoped';
import { useGenerationAliasesStore } from '@/store/generationAliases';
import { useGenerationOverrideStore } from '@/store/generationOverrides';
import { usePhoneStore } from '@/store/phone';
import { usePromptStore } from '@/store/prompts';
import { usePluginPresetStore } from '@/store/pluginPresets';
import type { TextProviderSettings } from '@/type/settings';
import type {
  FailedGenerationDraft,
  GenerationAdapter,
  GenerationExecutionResult,
  GenerationReplaySnapshot,
  GenerationRequestParts,
} from '@/type/generation';
import { buildGenerationChatTail, buildGenerationUserInput, buildPhoneUserInput } from '@/util/generation';
import {
  applyGenerationAliases,
  replaceGenerationAliases,
  resolveGenerationIdentityAliases,
} from '@/util/generationAliases';
import { createHiddenGenerationRecord } from '@/util/hiddenGenerationRecord';
import { buildSourceSelection, type SummaryGenerationSourceMode } from '@/util/generationSource';
import {
  describeGenerationMvu,
  findGenerationMvuSnapshot,
  replaceGenerationMvuMacros,
  type GenerationMvuSnapshot,
  type MvuMessage,
} from '@/util/generationMvu';
import { withGenerationMvu } from '@/util/generationMvuRuntime';
import { ensureCurrentScopeRecovery } from '@/util/generationVisibility';
import { cleanGenerationOutput } from '@/util/generationOutputCleaning';
import { cleanSavedGenerationReasoning } from '@/util/generationReasoning';
import {
  PLUGIN_MACRO_PATTERN,
  replacePluginMacros,
  resolvePluginMacro,
  resolveGenerationRandomMacros,
} from '@/util/pluginMacros';
import { preparePluginPresetMacroConfig } from '@/util/pluginPresetMacros';
import { mergeGenerationReasoning, normalizeGenerationResponse, normalizeGenerationStreamDelta } from '@/util/generationResult';
import type { GenerationReferenceItem } from '@/util/references';
import {
  applyTextProviderSelection,
  resolveTextProviderSettings,
  type ResolvedTextProviderSettings,
} from '@/util/textProvider';
import {
  captureTavernPromptPreview,
  formatAsTavernRegexedStringSafe,
  generateSafe,
  generateRawSafe,
  getChatMessagesSafe,
  getGenerationIdFromEventArgs,
  getIframeEventName,
  getLoadedPresetNameSafe,
  getSelectedPresetNameSafe,
  getSelectedPresetPreviewSafe,
  getSillyTavernContext,
  onRuntimeEvent,
  registerGenerationAbortController,
  registerMacroLikeSafe,
  releaseGenerationAbortController,
} from '@/util/runtime';
import { parsePrettified } from '@/util/zod';
import { waitForGenerationRateLimit, waitForGenerationRetry } from '@/core/generationRateLimit';
import { runGenerationTaskWithRateLimitRetries } from '@/core/generationRetry';
import { useSettingsStore } from '@/store/settings';
import { buildPluginPresetOrderedPrompts, pluginPresetIdFromSelection } from '@/apps/preset-manager/pluginPreset';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export type GenerationLifecycle = {
  onFinish?: () => void;
  onRawOutput?: (rawOutput: string) => void;
  onSaved?: (result: unknown, saved: unknown) => void | Promise<void>;
  onStart?: (generationId: string) => void;
};

type GenerationSourceInput = {
  fromStartEnd?: number;
  mode: SummaryGenerationSourceMode;
  rangeText?: string;
  recentCount?: number;
  singleMessageId?: number;
};

type SharedGenerationExecutionOptions<TResult> = {
  appId: string;
  lifecycle?: GenerationLifecycle;
  rateLimitRpm?: number;
  shouldStream: boolean;
  task: (context: { abortSignal: AbortSignal; generationId: string }) => Promise<TResult>;
  textProvider: ResolvedTextProviderSettings;
};

async function executeGenerationLifecycle<TResult>(
  options: SharedGenerationExecutionOptions<TResult>,
): Promise<TResult> {
  const generationId = createGenerationId(options.appId);
  const abortController = registerGenerationAbortController(generationId);
  const streamListener =
    options.textProvider.mode === 'tavern'
      ? bindStreamOutput(options.shouldStream, generationId, options.lifecycle?.onRawOutput)
      : null;
  const releasePhoneGeneration = registerPhoneGeneration(generationId);
  const rpmLimit = options.rateLimitRpm ?? useSettingsStore().settings.generation.rpmLimit;

  try {
    options.lifecycle?.onStart?.(generationId);
    abortController.signal.throwIfAborted();
    return await runGenerationTaskWithRateLimitRetries({
      task: () => options.task({ abortSignal: abortController.signal, generationId }),
      waitForRateLimit: () => waitForGenerationRateLimit(rpmLimit, abortController.signal),
      waitForRetry: delayMs => waitForGenerationRetry(delayMs, abortController.signal),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('生成已停止');
    }
    throw error;
  } finally {
    streamListener?.stop();
    releasePhoneGeneration();
    releaseGenerationAbortController(generationId, abortController);
    options.lifecycle?.onFinish?.();
  }
}

export type GenerateContentOptions = {
  createFailedDraft: (input: Omit<FailedGenerationDraft, 'createdAt' | 'id'>) => FailedGenerationDraft;
  generationDefaults: {
    resultMode: 'preview' | 'save';
    stream: boolean;
    tavernPresetName?: string;
  };
  lifecycle?: GenerationLifecycle;
  rateLimitRpm?: number;
  referenceItems?: GenerationReferenceItem[];
  references?: string;
  replay?: GenerationReplaySnapshot;
  source: GenerationSourceInput;
  textProvider: TextProviderSettings;
};

function createGenerationReplaySnapshot(
  config: unknown,
  request: GenerationRequestParts,
  source: GenerationReplaySnapshot['source'],
  options: Pick<GenerateContentOptions, 'generationDefaults' | 'referenceItems' | 'source'>,
  textProvider: ResolvedTextProviderSettings,
): GenerationReplaySnapshot {
  const normalizedConfig = isRecord(config) ? { ...config } : {};
  delete normalizedConfig.replayRequest;
  return {
    config: normalizedConfig,
    connectionSelection:
      textProvider.mode === 'external' && textProvider.profileId
        ? `external:${textProvider.profileId}`
        : ('tavern' as const),
    references: (options.referenceItems || []).map(reference => ({
      ...reference,
      sourcePath: [...reference.sourcePath],
    })),
    request: { ...request },
    source: {
      ...source,
      messageIds: [...source.messageIds],
      ranges: source.ranges.map(range => ({ ...range })),
    },
    sourceInput: {
      fromStartEnd: options.source.fromStartEnd,
      rangeText: options.source.rangeText,
      recentCount: options.source.recentCount,
      singleMessageId: options.source.singleMessageId,
    },
    tavernPresetName: resolveGenerationPresetName(options) || '',
  };
}

function applyInteractiveGenerationOverride<
  TOptions extends Pick<GenerateContentOptions, 'generationDefaults' | 'textProvider'>,
>(adapterAppId: string, options: TOptions): TOptions {
  const phone = usePhoneStore();
  const route = phone.currentRoute;
  if (route.appId !== adapterAppId) return options;
  const override = useGenerationOverrideStore().getOverride(route.appId, route.page);
  if (!override) return options;
  return {
    ...options,
    generationDefaults: {
      ...options.generationDefaults,
      tavernPresetName: override.tavernPresetName,
    },
    textProvider: applyTextProviderSelection(options.textProvider, override.connectionSelection),
  };
}

function buildCustomApiConfig(textProvider: ResolvedTextProviderSettings) {
  if (textProvider.mode !== 'external') return undefined;

  const apiUrl = textProvider.apiUrl.trim();
  const model = textProvider.model.trim();
  if (!apiUrl || !model) {
    throw new Error('外部兼容 API 模式下需要先在设置里填写接口地址和模型名');
  }

  return {
    apiurl: apiUrl,
    key: textProvider.apiKey.trim() || undefined,
    max_tokens: textProvider.maxOutputTokens ?? undefined,
    model,
    source: 'openai',
  };
}

function buildSelectedChatHistoryPrompts(
  selection: {
    messageIds: number[];
  },
  visibleMessages: ChatMessage[],
  chatTail: string,
  mvuSnapshot: GenerationMvuSnapshot | null,
) {
  const selectedMessages = selection.messageIds
    .map(messageId => visibleMessages.find(message => message.message_id === messageId))
    .filter((message): message is ChatMessage => Boolean(message));

  const prompts: RawOrderedPrompt[] = selectedMessages
    .map((message, index) => ({
      content: formatAsTavernRegexedStringSafe(
        mvuSnapshot ? replaceGenerationMvuMacros(message.message, mvuSnapshot) : message.message,
        message.role === 'user' ? 'user_input' : 'ai_output',
        'prompt',
        { depth: selectedMessages.length - index - 1 },
      ).trim(),
      role: normalizeRawPromptRole(message.role),
    }))
    .filter(message => Boolean(message.content));
  const normalizedChatTail = chatTail.trim();
  if (normalizedChatTail) {
    prompts.push({
      content: normalizedChatTail,
      role: 'user',
    });
  }
  return prompts;
}

function buildSelectedSourcePreview(
  selection: {
    label: string;
    messageIds: number[];
  },
  visibleMessages: ChatMessage[],
) {
  const selectedMessages = selection.messageIds
    .map(messageId => visibleMessages.find(message => message.message_id === messageId))
    .filter((message): message is ChatMessage => Boolean(message));

  if (!selectedMessages.length) return selection.label;

  return [
    selection.label,
    ...selectedMessages.map(message => {
      const speaker =
        message.name?.trim() || (message.role === 'user' ? '用户' : message.role === 'assistant' ? 'AI' : '系统');
      return `第 ${message.message_id} 楼 · ${speaker}\n${message.message.trim()}`;
    }),
  ].join('\n\n');
}

function appendPreviewSection(lines: string[], title: string, content?: string) {
  const normalized = content?.trim();
  if (!normalized) return;
  lines.push(`[${title}]`);
  lines.push(normalized);
}

function bindStreamOutput(enabled: boolean, generationId: string, onRawOutput?: (rawOutput: string) => void) {
  if (!enabled || !onRawOutput) return null;
  const eventName = getIframeEventName('STREAM_TOKEN_RECEIVED_FULLY');
  if (!eventName) return null;

  return onRuntimeEvent(eventName, (...eventArgs: unknown[]) => {
    const eventGenerationId = getGenerationIdFromEventArgs(...eventArgs);
    if (eventGenerationId && eventGenerationId !== generationId) return;
    const payload = eventArgs[0];
    onRawOutput(normalizeGenerationResponse(payload).content);
  });
}

let phoneMacroUsageTail = Promise.resolve();
const PHONE_USER_INPUT_MACRO_PATTERN = /\{\{\s*phoneUserInput\s*\}\}/gi;

function waitForCaptureTurn(previousCapture: Promise<void>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!signal) return previousCapture;
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason instanceof Error ? signal.reason : new DOMException('生成已停止', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    previousCapture.then(
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
      error => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

async function runWithPhoneUserInputMacro<TResult>(
  phoneUserInput: string,
  variables: Record<string, string>,
  task: () => Promise<TResult>,
  signal?: AbortSignal,
): Promise<TResult> {
  let releaseQueue = () => {};
  const previousUsage = phoneMacroUsageTail;
  phoneMacroUsageTail = new Promise<void>(resolve => {
    releaseQueue = resolve;
  });
  try {
    await waitForCaptureTurn(previousUsage, signal);
  } catch (error) {
    void previousUsage.then(releaseQueue, releaseQueue);
    throw error;
  }
  const macroRegistrations: Array<{ stop: () => void }> = [];
  try {
    signal?.throwIfAborted();
    const aliases = resolveGenerationIdentityAliases(useGenerationAliasesStore());
    macroRegistrations.push(registerMacroLikeSafe(PHONE_USER_INPUT_MACRO_PATTERN, () => phoneUserInput));
    macroRegistrations.push(
      registerMacroLikeSafe(
        PLUGIN_MACRO_PATTERN,
        (_context, _substring, kind, query) =>
          replaceGenerationAliases(resolvePluginMacro(String(kind), String(query)), aliases) || '',
      ),
    );
    for (const [name, value] of Object.entries(variables)) {
      if (!/^[\w.-]+$/u.test(name) || name.toLocaleLowerCase() === 'phoneuserinput') continue;
      const escapedName = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      macroRegistrations.push(
        registerMacroLikeSafe(new RegExp(`\\{\\{\\s*${escapedName}\\s*\\}\\}`, 'giu'), () => value),
      );
    }
    return await task();
  } finally {
    macroRegistrations.reverse().forEach(registration => registration.stop());
    releaseQueue();
  }
}

function captureWithPhoneUserInput(
  generateConfig: Record<string, unknown>,
  phoneUserInput: string,
  variables: Record<string, string> = {},
  signal?: AbortSignal,
  mvuSnapshot: GenerationMvuSnapshot | null = null,
) {
  const macroContext = {
    aliases: resolveGenerationIdentityAliases(useGenerationAliasesStore()),
    phoneUserInput,
    variables,
    mvuSnapshot,
  };
  const replaceRegisteredMacros = (content: string) => {
    const aliases = resolveGenerationIdentityAliases(useGenerationAliasesStore());
    let result =
      replaceGenerationAliases(
        replacePluginMacros(content.replace(PHONE_USER_INPUT_MACRO_PATTERN, () => phoneUserInput)),
        aliases,
      ) || '';
    for (const [name, value] of Object.entries(variables)) {
      if (!/^[\w.-]+$/u.test(name)) continue;
      const escapedName = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      result = result.replace(new RegExp(`\\{\\{\\s*${escapedName}\\s*\\}\\}`, 'giu'), () => value);
    }
    return result;
  };
  return runWithPhoneUserInputMacro(
    phoneUserInput,
    variables,
    () =>
      withGenerationMvu(generateConfig, mvuSnapshot, config =>
        captureTavernPromptPreview(
          preparePluginPresetMacroConfig(config, macroContext),
          15000,
          signal,
          replaceRegisteredMacros,
        ),
      ),
    signal,
  );
}

function generateWithPhoneUserInput(
  generateConfig: Record<string, unknown>,
  phoneUserInput: string,
  variables: Record<string, string> = {},
  signal?: AbortSignal,
  mvuSnapshot: GenerationMvuSnapshot | null = null,
) {
  return runWithPhoneUserInputMacro(
    phoneUserInput,
    variables,
    () => withGenerationMvu(generateConfig, mvuSnapshot, generateSafe),
    signal,
  );
}

function generateWithPluginPreset(
  generateConfig: Record<string, unknown>,
  phoneUserInput: string,
  variables: Record<string, string>,
  signal?: AbortSignal,
  mvuSnapshot: GenerationMvuSnapshot | null = null,
) {
  return runWithPhoneUserInputMacro(
    phoneUserInput,
    variables,
    () =>
      withGenerationMvu(generateConfig, mvuSnapshot, config =>
        generateRawSafe(
          preparePluginPresetMacroConfig(config, {
            aliases: resolveGenerationIdentityAliases(useGenerationAliasesStore()),
            phoneUserInput,
            variables,
            mvuSnapshot,
          }),
        ),
      ),
    signal,
  );
}

function createGenerationId(appId: string) {
  return `phone_${appId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

const activePhoneGenerationIds = new Set<string>();
const recentPhoneGenerationIds = new Map<string, number>();
const PHONE_GENERATION_EVENT_TTL_MS = 10_000;

function pruneRecentPhoneGenerationIds() {
  const now = Date.now();
  recentPhoneGenerationIds.forEach((expiresAt, generationId) => {
    if (expiresAt <= now) recentPhoneGenerationIds.delete(generationId);
  });
}

function registerPhoneGeneration(generationId: string) {
  activePhoneGenerationIds.add(generationId);
  recentPhoneGenerationIds.delete(generationId);
  return () => {
    activePhoneGenerationIds.delete(generationId);
    recentPhoneGenerationIds.set(generationId, Date.now() + PHONE_GENERATION_EVENT_TTL_MS);
  };
}

export function hasActivePhoneGeneration() {
  return activePhoneGenerationIds.size > 0;
}

export function isPhoneGenerationEvent(...eventArgs: unknown[]) {
  pruneRecentPhoneGenerationIds();
  const generationId = getGenerationIdFromEventArgs(...eventArgs);
  return Boolean(
    generationId &&
    (generationId.startsWith('phone_') ||
      activePhoneGenerationIds.has(generationId) ||
      recentPhoneGenerationIds.has(generationId)),
  );
}

function cleanGenerateConfig(config: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(config).filter(([, value]) => value !== undefined));
}

function resolveGenerationPresetName(options: Pick<GenerateContentOptions, 'generationDefaults'>) {
  const configuredPresetName = options.generationDefaults.tavernPresetName?.trim();
  if (configuredPresetName) return configuredPresetName;

  const loadedPresetName = getLoadedPresetNameSafe().trim();
  if (loadedPresetName && loadedPresetName !== 'in_use') return loadedPresetName;

  const selectedPresetName = getSelectedPresetNameSafe().trim();
  return selectedPresetName && selectedPresetName !== 'in_use' ? selectedPresetName : undefined;
}

function assertViewingCurrentChatForGeneration() {
  const phone = usePhoneStore();
  if (!phone.isViewingCurrentChat) {
    throw new Error('当前查看的是历史聊天，只能浏览已保存内容，不能发起 AI 生成');
  }
}

function prepareGenerationRequest<TConfig, TResult, TSaveResult = { entityId: string }>(
  adapter: GenerationAdapter<TConfig, TResult, TSaveResult>,
  config: TConfig,
  options: Pick<GenerateContentOptions, 'generationDefaults' | 'referenceItems' | 'references' | 'replay' | 'source' | 'textProvider'>,
  generationId: string,
  textProvider = resolveTextProviderSettings(options.textProvider),
) {
  const parsedConfig = parsePrettified(adapter.configSchema, config);
  const scopeId = getCurrentChatScopeKey();
  const visibleMessages = getChatMessagesSafe('0-{{lastMessageId}}').filter(message => !message.is_hidden);
  if (!visibleMessages.length && options.source.mode !== 'none') {
    throw new Error('当前聊天里没有可见楼层，暂时不能生成内容');
  }

  const source = options.replay
    ? {
        maxChatHistory: options.replay.source.mode === 'none' ? 0 : ('all' as const),
        requiresVisibilityTransaction: false,
        selection: { ...options.replay.source },
      }
    : buildSourceSelection({
        chatIdAtGeneration: String(SillyTavern.getCurrentChatId?.() || SillyTavern.chatId || ''),
        fromStartEnd: options.source.fromStartEnd,
        mode: options.source.mode,
        rangeText: options.source.rangeText,
        recentCount: options.source.recentCount,
        singleMessageId: options.source.singleMessageId,
        scopeId,
        visibleMessages,
      });

  const chat = getSillyTavernContext()?.chat;
  const selectedMvu = findGenerationMvuSnapshot(
    Array.isArray(chat) ? (chat as MvuMessage[]) : [],
    source.selection.messageIds,
  );
  const mvuSnapshot = selectedMvu ? structuredClone(selectedMvu) : null;
  const baseRequest = options.replay ? { ...options.replay.request } : adapter.buildRequest(parsedConfig);
  const prompts = usePromptStore();
  const taskInstruction = options.replay
    ? baseRequest.taskInstruction
    : prompts.resolveTaskTemplate(
        `${adapter.appId}.${adapter.actionId}`,
        baseRequest.taskTemplateVariables,
        baseRequest.taskInstruction,
      );
  const explicitReferences = options.references?.trim() || '';
  const generationAliases = resolveGenerationIdentityAliases(useGenerationAliasesStore());
  const request = resolveGenerationRandomMacros(
    options.replay
      ? ({ ...baseRequest } satisfies GenerationRequestParts)
      : applyGenerationAliases(
          {
            ...baseRequest,
            taskInstruction,
            references: [baseRequest.references?.trim() || '', explicitReferences].filter(Boolean).join('\n\n'),
          } satisfies GenerationRequestParts,
          generationAliases,
        ),
  );
  const phoneUserInput = buildPhoneUserInput(request, request.userRequirement || '');
  const userInput = buildGenerationUserInput(request);
  const chatTail = buildGenerationChatTail(request);
  const chatHistoryPrompts = buildSelectedChatHistoryPrompts(source.selection, visibleMessages, chatTail, mvuSnapshot);
  const customApi = buildCustomApiConfig(textProvider);
  const presetSelection = options.replay?.tavernPresetName || resolveGenerationPresetName(options);
  const pluginPresetId = pluginPresetIdFromSelection(presetSelection || '');
  const pluginPresetRecord = pluginPresetId ? usePluginPresetStore().getById(pluginPresetId) : null;
  if (pluginPresetId && !pluginPresetRecord) throw new Error('本次选择的插件预设已经不存在，请重新选择');
  const generationMacroVariables = {
    ...(baseRequest.taskTemplateVariables || {}),
    taskInstruction: request.taskInstruction || '',
  };
  const generateConfig = cleanGenerateConfig({
    custom_api: customApi,
    generation_id: generationId,
    max_chat_history: 'all',
    overrides: {
      chat_history: {
        prompts: chatHistoryPrompts,
        with_depth_entries: true,
      },
    },
    ordered_prompts: pluginPresetRecord
      ? buildPluginPresetOrderedPrompts(pluginPresetRecord, generationMacroVariables).map(prompt =>
          typeof prompt === 'string'
            ? prompt
            : { ...prompt, content: replaceGenerationAliases(prompt.content, generationAliases) || '' },
        )
      : undefined,
    preset_name: pluginPresetRecord ? undefined : presetSelection,
    should_silence: true,
    should_stream: options.generationDefaults.stream,
    user_input: userInput,
  });

  return {
    chatTail,
    generateConfig,
    mvuSnapshot,
    parsedConfig,
    phoneUserInput,
    generationMacroVariables,
    pluginPresetRecord,
    request,
    scopeId,
    source,
    userInput,
    visibleMessages,
  };
}

function normalizeAndCleanGenerationResult(rawResult: unknown) {
  const generation = useSettingsStore().settings.generation;
  const normalized = normalizeGenerationResponse(rawResult);
  const cleanedOutput = cleanGenerationOutput(normalized.content, {
    enabled: generation.outputCleaningEnabled,
    endTags: generation.outputCleaningEndTags,
  });
  return {
    ...cleanedOutput,
    originalOutput: normalized.content,
    reasoning: mergeGenerationReasoning(normalized.reasoning, cleanedOutput.removedContent),
  };
}

export type RawOrderedPrompt = {
  content: string;
  role: 'assistant' | 'system' | 'user';
};

function normalizeRawPromptRole(role: string): 'assistant' | 'system' | 'user' {
  return role === 'system' || role === 'assistant' || role === 'user' ? role : 'user';
}

function pushRolePrompt(prompts: RawOrderedPrompt[], role: string, content: string) {
  const normalized = content.trim();
  if (!normalized) return;
  prompts.push({
    content: normalized,
    role: normalizeRawPromptRole(role),
  });
}

function buildOrderedPromptsFromCapturedMessages(
  messages: Array<{
    content: string;
    role: string;
  }>,
) {
  const prompts: RawOrderedPrompt[] = [];
  for (const message of messages) {
    pushRolePrompt(prompts, message.role, message.content);
  }

  return prompts;
}

async function generateFromExternalCompatibleApi(
  textProvider: ResolvedTextProviderSettings,
  messages: RawOrderedPrompt[],
  shouldStream: boolean,
  signal: AbortSignal,
  onRawOutput?: (rawOutput: string) => void,
) {
  const apiUrl = textProvider.apiUrl.trim();
  const model = textProvider.model.trim();
  if (!apiUrl || !model) {
    throw new Error('外部兼容 API 模式下需要先在设置里填写接口地址并选择模型');
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const apiKey = textProvider.apiKey.trim();
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const response = await fetch(`${apiUrl.replace(/\/+$/, '')}/chat/completions`, {
    body: JSON.stringify({
      ...(textProvider.maxOutputTokens ? { max_tokens: textProvider.maxOutputTokens } : {}),
      messages,
      model,
      stream: shouldStream,
    }),
    headers,
    method: 'POST',
    signal,
  });
  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`外部 API 请求失败：HTTP ${response.status}${errorText ? ` ${errorText.slice(0, 180)}` : ''}`);
  }

  if (shouldStream && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let output = '';
    let reasoning = '';

    const consumeLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line || line.startsWith(':')) return;
      const payload = line.startsWith('data:') ? line.slice(5).trim() : line;
      if (!payload || payload === '[DONE]') return;

      let data: Record<string, any>;
      try {
        data = JSON.parse(payload) as Record<string, any>;
      } catch {
        // 流式响应里可能混有心跳或半截被截断的行，跳过这一行继续读后续数据。
        return;
      }
      if (data.error) {
        const message = typeof data.error === 'string' ? data.error : data.error.message;
        throw new Error(String(message || '外部 API 流式生成失败'));
      }

      const delta = normalizeGenerationStreamDelta(data);
      if (delta.reasoning) reasoning += delta.reasoning;
      if (!delta.content) return;
      output += delta.content;
      onRawOutput?.(output);
    };

    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) consumeLine(line);
      if (done) break;
    }
    if (buffer.trim()) consumeLine(buffer);
    return { content: output.trim(), reasoning: reasoning.trim() };
  }

  const data = await response.json();
  const normalized = normalizeGenerationResponse(data);
  return {
    content: normalized.content.trim() || JSON.stringify(data),
    reasoning: normalized.reasoning,
  };
}

async function generateFromCapturedOrderedPrompts(
  generateConfig: Record<string, unknown>,
  textProvider: ResolvedTextProviderSettings,
  phoneUserInput: string,
  variables: Record<string, string>,
  abortSignal: AbortSignal,
  onRawOutput?: (rawOutput: string) => void,
  mvuSnapshot: GenerationMvuSnapshot | null = null,
) {
  abortSignal.throwIfAborted();
  const captured = await captureWithPhoneUserInput(
    {
      ...generateConfig,
      generation_id: `${String(generateConfig.generation_id || 'phone_generation')}_capture`,
      should_stream: false,
    },
    phoneUserInput,
    variables,
    abortSignal,
    mvuSnapshot,
  );
  abortSignal.throwIfAborted();
  const orderedPrompts = buildOrderedPromptsFromCapturedMessages(captured.messages);

  if (!orderedPrompts.length) {
    throw new Error('捕获到的酒馆最终提示词为空，无法生成');
  }

  if (textProvider.mode === 'external') {
    return generateFromExternalCompatibleApi(
      textProvider,
      orderedPrompts,
      generateConfig.should_stream === true,
      abortSignal,
      onRawOutput,
    );
  }

  abortSignal.throwIfAborted();
  return generateRawSafe(
    cleanGenerateConfig({
      generation_id: generateConfig.generation_id,
      ordered_prompts: orderedPrompts,
      preset_name: generateConfig.preset_name,
      should_silence: true,
      should_stream: generateConfig.should_stream === true,
    }),
  );
}

export async function generateOrderedPromptContent(options: {
  appId: string;
  lifecycle?: GenerationLifecycle;
  messages: RawOrderedPrompt[];
  rateLimitRpm?: number;
  shouldStream?: boolean;
  textProvider: TextProviderSettings;
  userInput: string;
}) {
  assertViewingCurrentChatForGeneration();
  const scopeId = getCurrentChatScopeKey();
  const recoveryResult = await ensureCurrentScopeRecovery(scopeId);
  if (recoveryResult.status !== 'none' && recoveryResult.status !== 'restored') {
    throw new Error(recoveryResult.message);
  }

  const phone = usePhoneStore();
  const route = phone.currentRoute;
  const pageOverride =
    route.appId === options.appId ? useGenerationOverrideStore().getOverride(route.appId, route.page) : null;
  const selectedProvider = pageOverride
    ? applyTextProviderSelection(options.textProvider, pageOverride.connectionSelection)
    : options.textProvider;
  const textProvider = resolveTextProviderSettings(selectedProvider);
  const shouldStream = options.shouldStream ?? false;
  return executeGenerationLifecycle({
    appId: options.appId,
    lifecycle: options.lifecycle,
    rateLimitRpm: options.rateLimitRpm,
    shouldStream,
    task: async ({ abortSignal, generationId }) => {
      const userInput = options.userInput.trim();
      if (!userInput) throw new Error('写卡任务为空，无法生成');
      const taskPromptIndex = options.messages.reduce(
        (foundIndex, message, index) =>
          message.role === 'user' && message.content.trim() === userInput ? index : foundIndex,
        -1,
      );
      if (taskPromptIndex < 0) throw new Error('写卡任务没有插入提示词，无法生成');
      const result =
        textProvider.mode === 'external'
          ? await generateFromExternalCompatibleApi(
              textProvider,
              options.messages,
              shouldStream,
              abortSignal,
              options.lifecycle?.onRawOutput,
            )
          : await generateRawSafe({
              generation_id: generationId,
              ordered_prompts: options.messages.map((message, index) =>
                index === taskPromptIndex ? 'user_input' : message,
              ),
              should_silence: true,
              should_stream: shouldStream,
              user_input: userInput,
            });

      abortSignal.throwIfAborted();
      const cleanedOutput = normalizeAndCleanGenerationResult(result);
      const rawOutput = cleanedOutput.originalOutput;
      options.lifecycle?.onRawOutput?.(rawOutput);
      return {
        generationId,
        rawOutput,
        rawOutputSemantics: 'original-v1' as const,
        reasoning: cleanedOutput.reasoning,
        textProvider,
      };
    },
    textProvider,
  });
}

export async function generateContent<TConfig, TResult, TSaveResult = { entityId: string }>(
  adapter: GenerationAdapter<TConfig, TResult, TSaveResult>,
  config: TConfig,
  requestedOptions: GenerateContentOptions,
): Promise<GenerationExecutionResult<TResult, TSaveResult>> {
  const options = requestedOptions.replay
    ? requestedOptions
    : applyInteractiveGenerationOverride(adapter.appId, requestedOptions);
  assertViewingCurrentChatForGeneration();
  const scopeId = getCurrentChatScopeKey();
  const recoveryResult = await ensureCurrentScopeRecovery(scopeId);
  if (recoveryResult.status !== 'none' && recoveryResult.status !== 'restored') {
    throw new Error(recoveryResult.message);
  }

  const textProvider = resolveTextProviderSettings(options.textProvider);
  let lastStreamedRaw = '';
  const captureRawOutput = (chunk: string) => {
    if (chunk.trim()) lastStreamedRaw = chunk;
    options.lifecycle?.onRawOutput?.(chunk);
  };
  const trackedLifecycle: GenerationLifecycle = {
    ...options.lifecycle,
    onRawOutput: captureRawOutput,
  };
  return executeGenerationLifecycle({
    appId: adapter.appId,
    lifecycle: trackedLifecycle,
    rateLimitRpm: options.rateLimitRpm,
    shouldStream: options.generationDefaults.stream,
    task: async ({ abortSignal, generationId }) => {
      lastStreamedRaw = '';
      const prepared = prepareGenerationRequest(adapter, config, options, generationId, textProvider);
      const replay = markRaw(
        createGenerationReplaySnapshot(
          prepared.parsedConfig,
          prepared.request,
          prepared.source.selection,
          options,
          textProvider,
        ),
      );
      const generationRecord = createHiddenGenerationRecord(adapter.actionId, replay);
      let result: unknown;
      try {
        result = prepared.pluginPresetRecord
          ? textProvider.mode === 'external'
            ? await generateFromCapturedOrderedPrompts(
                prepared.generateConfig,
                textProvider,
                prepared.phoneUserInput,
                prepared.generationMacroVariables,
                abortSignal,
                captureRawOutput,
                prepared.mvuSnapshot,
              )
            : await generateWithPluginPreset(
                prepared.generateConfig,
                prepared.phoneUserInput,
                prepared.generationMacroVariables,
                abortSignal,
                prepared.mvuSnapshot,
              )
          : textProvider.mode === 'tavern'
            ? await generateWithPhoneUserInput(
                prepared.generateConfig,
                prepared.phoneUserInput,
                prepared.generationMacroVariables,
                abortSignal,
                prepared.mvuSnapshot,
              )
            : await generateFromCapturedOrderedPrompts(
                prepared.generateConfig,
                textProvider,
                prepared.phoneUserInput,
                prepared.generationMacroVariables,
                abortSignal,
                captureRawOutput,
                prepared.mvuSnapshot,
              );
      } catch (error) {
        const wasManuallyStopped =
          abortSignal.aborted || (error instanceof DOMException && error.name === 'AbortError');
        const partialRaw = lastStreamedRaw.trim() ? lastStreamedRaw : '';
        if (wasManuallyStopped || !partialRaw) throw error;
        // 移动端切后台或网络波动导致流式输出中途断开时，将已吐出的半截正文自动保留到失败草稿，避免白等一场。
        const reason = error instanceof Error ? error.message : String(error);
        const warnings = [`生成中途中断（已保留已输出的半截内容，可在草稿中编辑、重新解析或重试）：${reason}`];
        const draft = options.createFailedDraft({
          actionId: adapter.actionId,
          appId: adapter.appId,
          context: isRecord(prepared.parsedConfig) ? { ...prepared.parsedConfig } : {},
          generationRecord,
          rawOutput: partialRaw,
          rawOutputSemantics: 'original-v1',
          source: prepared.source.selection,
          warnings,
        });
        return {
          draft,
          rawOutput: partialRaw,
          rawOutputSemantics: 'original-v1',
          source: prepared.source.selection,
          status: 'failed',
          warnings,
        };
      }

      abortSignal.throwIfAborted();
      const cleanedOutput = normalizeAndCleanGenerationResult(result);
      const rawOutput = cleanedOutput.originalOutput;
      const parseInput = cleanedOutput.content;
      if (cleanedOutput.reasoning && useSettingsStore().settings.generation.saveReasoning) {
        generationRecord.reasoning = cleanSavedGenerationReasoning(cleanedOutput.reasoning);
      }
      options.lifecycle?.onRawOutput?.(rawOutput);

      let parsed: ReturnType<typeof adapter.parse>;
      try {
        parsed = adapter.parse(parseInput, prepared.parsedConfig);
      } catch (error) {
        // 解析器抛出（旧格式、未知标记等）时不能当生成失败：保留原文并落到失败草稿，
        // 让用户能在草稿页用「重新解析」修，而不是只看到一条报错。
        parsed = {
          ok: false,
          raw: rawOutput,
          warnings: [`解析失败：${error instanceof Error ? error.message : String(error)}`],
        };
      }
      abortSignal.throwIfAborted();
      if (!parsed.ok) {
        const draft = options.createFailedDraft({
          actionId: adapter.actionId,
          appId: adapter.appId,
          context: isRecord(prepared.parsedConfig) ? { ...prepared.parsedConfig } : {},
          generationRecord,
          rawOutput,
          rawOutputSemantics: 'original-v1',
          source: prepared.source.selection,
          warnings: parsed.warnings,
        });

        return {
          draft,
          rawOutput,
          rawOutputSemantics: 'original-v1',
          source: prepared.source.selection,
          status: 'failed',
          warnings: parsed.warnings,
        };
      }

      if (options.generationDefaults.resultMode === 'save') {
        abortSignal.throwIfAborted();
        let saved: TSaveResult;
        try {
          saved = await adapter.save(parsed.data, {
            config: prepared.parsedConfig,
            generationRecord,
            rawOutput,
            rawOutputSemantics: 'original-v1',
            replay,
            scopeId: prepared.scopeId,
            source: prepared.source.selection,
            warnings: parsed.warnings,
          });
        } catch (error) {
          if (!adapter.preserveSaveFailure) throw error;
          const warnings = [...parsed.warnings, `保存失败：${error instanceof Error ? error.message : String(error)}`];
          const draft = options.createFailedDraft({
            actionId: adapter.actionId,
            appId: adapter.appId,
            context: isRecord(prepared.parsedConfig) ? { ...prepared.parsedConfig } : {},
            generationRecord,
            rawOutput,
            rawOutputSemantics: 'original-v1',
            source: prepared.source.selection,
            warnings,
          });
          return {
            draft,
            rawOutput,
            rawOutputSemantics: 'original-v1',
            source: prepared.source.selection,
            status: 'failed',
            warnings,
          };
        }
        await options.lifecycle?.onSaved?.(parsed.data, saved);

        return {
          data: parsed.data,
          generationRecord,
          rawOutput,
          rawOutputSemantics: 'original-v1',
          replay,
          saved,
          source: prepared.source.selection,
          status: 'saved',
          warnings: parsed.warnings,
        };
      }

      return {
        data: parsed.data,
        generationRecord,
        rawOutput,
        rawOutputSemantics: 'original-v1',
        replay,
        source: prepared.source.selection,
        status: 'preview',
        warnings: parsed.warnings,
      };
    },
    textProvider,
  });
}

export async function regenerateFailedGenerationDraft<TConfig, TResult, TSaveResult = { entityId: string }>(
  adapter: GenerationAdapter<TConfig, TResult, TSaveResult>,
  draft: FailedGenerationDraft,
  options: {
    lifecycle?: GenerationLifecycle;
    rateLimitRpm?: number;
    stream?: boolean;
  } = {},
) {
  const replay = draft.generationRecord?.replay;
  if (!replay) throw new Error('这条旧草稿没有生成快照，无法重新调用模型');
  const settings = useSettingsStore().settings;
  const result = await generateContent(adapter, replay.config as TConfig, {
    createFailedDraft(input) {
      Object.assign(draft, input);
      return draft;
    },
    generationDefaults: {
      resultMode: 'preview',
      stream: options.stream ?? settings.generation.stream,
      tavernPresetName: replay.tavernPresetName,
    },
    lifecycle: options.lifecycle,
    rateLimitRpm: options.rateLimitRpm,
    referenceItems: replay.references,
    references: replay.request.references,
    replay,
    source: {
      ...replay.sourceInput,
      mode: replay.source.mode,
    },
    textProvider: applyTextProviderSelection(settings.textProvider, replay.connectionSelection),
  });

  if (result.status !== 'failed') {
    Object.assign(draft, {
      actionId: adapter.actionId,
      appId: adapter.appId,
      context: { ...replay.config },
      generationRecord: result.generationRecord,
      rawOutput: result.rawOutput,
      rawOutputSemantics: result.rawOutputSemantics,
      source: result.source,
      warnings: result.warnings,
    });
  }
  return result;
}

export function buildGenerationPreview<TConfig, TResult, TSaveResult = { entityId: string }>(
  adapter: GenerationAdapter<TConfig, TResult, TSaveResult>,
  config: TConfig,
  requestedOptions: Pick<GenerateContentOptions, 'generationDefaults' | 'referenceItems' | 'references' | 'source' | 'textProvider'>,
) {
  const options = applyInteractiveGenerationOverride(adapter.appId, requestedOptions);
  assertViewingCurrentChatForGeneration();
  const textProvider = resolveTextProviderSettings(options.textProvider);
  const prepared = prepareGenerationRequest(adapter, config, options, createGenerationId(adapter.appId), textProvider);
  const previewLines: string[] = [];
  const generationPresetName =
    typeof prepared.generateConfig.preset_name === 'string' ? prepared.generateConfig.preset_name : '';
  const selectedPresetPreview = generationPresetName
    ? getSelectedPresetPreviewSafe(undefined, generationPresetName)
    : '';

  appendPreviewSection(
    previewLines,
    '文本通道',
    textProvider.mode === 'external'
      ? [
          `模式：${textProvider.profileName || '外部兼容 API'}`,
          `接口：${textProvider.apiUrl || '未填写'}`,
          `模型：${textProvider.model || '未填写'}`,
        ].join('\n')
      : '模式：跟随酒馆当前 API / 模型',
  );
  if (generationPresetName) {
    appendPreviewSection(
      previewLines,
      '酒馆预设',
      [
        `本次预设：${generationPresetName}`,
        selectedPresetPreview
          ? `可读取预设配置：\n${selectedPresetPreview}`
          : '预设内容：生成会按本次预设名组装酒馆提示词；当前酒馆接口只返回名称或标识，未暴露可展开的完整预设内容。',
      ].join('\n\n'),
    );
  }
  if (prepared.pluginPresetRecord) {
    const orderedPrompts = buildPluginPresetOrderedPrompts(prepared.pluginPresetRecord);
    appendPreviewSection(
      previewLines,
      '插件预设',
      [
        `本次预设：${prepared.pluginPresetRecord.name}`,
        `格式：${prepared.pluginPresetRecord.sourceFormat === 'legacy' ? 'identifier + prompt_order' : '现代 prompts'}`,
        `实际启用：${orderedPrompts.length} 个条目或酒馆占位符`,
        '作用域：仅本次插件生成，不会切换酒馆预设菜单。',
      ].join('\n'),
    );
  }
  appendPreviewSection(
    previewLines,
    '来源楼层',
    buildSelectedSourcePreview(prepared.source.selection, prepared.visibleMessages),
  );
  appendPreviewSection(previewLines, '引用内容', options.references);
  appendPreviewSection(previewLines, 'MVU 来源', describeGenerationMvu(prepared.mvuSnapshot));
  appendPreviewSection(previewLines, 'App 上下文', prepared.request.context);
  appendPreviewSection(previewLines, '聊天记录结尾内容', prepared.chatTail);
  appendPreviewSection(previewLines, 'App 预设', prepared.request.appPrompt);
  appendPreviewSection(previewLines, '本次任务', prepared.request.taskInstruction);
  appendPreviewSection(previewLines, '类型预设', prepared.request.typePrompt);
  appendPreviewSection(previewLines, '追加要求', prepared.request.userRequirement);
  appendPreviewSection(previewLines, '输出格式', prepared.request.outputFormat);
  appendPreviewSection(previewLines, '{{phoneUserInput}} 宏内容', prepared.phoneUserInput);
  appendPreviewSection(previewLines, '最终发出内容', prepared.userInput);

  return {
    source: prepared.source.selection,
    text: previewLines.join('\n\n'),
  };
}

export async function captureGenerationPrompt<TConfig, TResult, TSaveResult = { entityId: string }>(
  adapter: GenerationAdapter<TConfig, TResult, TSaveResult>,
  config: TConfig,
  requestedOptions: Pick<GenerateContentOptions, 'generationDefaults' | 'referenceItems' | 'references' | 'source' | 'textProvider'>,
) {
  const options = applyInteractiveGenerationOverride(adapter.appId, requestedOptions);
  assertViewingCurrentChatForGeneration();
  const scopeId = getCurrentChatScopeKey();
  const recoveryResult = await ensureCurrentScopeRecovery(scopeId);
  if (recoveryResult.status !== 'none' && recoveryResult.status !== 'restored') {
    throw new Error(recoveryResult.message);
  }

  const generationId = createGenerationId(adapter.appId);
  const textProvider = resolveTextProviderSettings(options.textProvider);
  const prepared = prepareGenerationRequest(adapter, config, options, generationId, textProvider);
  const releasePhoneGeneration = registerPhoneGeneration(generationId);
  const captureTask = () =>
    captureWithPhoneUserInput(
      {
        ...prepared.generateConfig,
        should_stream: false,
      },
      prepared.phoneUserInput,
      prepared.generationMacroVariables,
      undefined,
      prepared.mvuSnapshot,
    );

  try {
    const captured = await captureTask();
    return prepared.pluginPresetRecord ? { ...captured, preset: prepared.pluginPresetRecord.name } : captured;
  } finally {
    releasePhoneGeneration();
  }
}
