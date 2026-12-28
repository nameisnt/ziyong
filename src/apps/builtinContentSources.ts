import type { PhoneContentConversionSource } from '@/core/appRegistry';
import { useDiaryStore } from '@/store/diary';
import { resolveExtraTypeName, useExtrasStore } from '@/store/extras';
import { resolveForumTypeName, useForumStore } from '@/store/forum';
import { useLettersStore } from '@/store/letters';
import { defaultReaderBodyRule, normalizeArchivedMessage, useReaderStore } from '@/store/reader';
import { useRegexDisplayStore } from '@/apps/regex-display/store';
import { usePromptStore } from '@/store/prompts';
import { useSummaryStore } from '@/store/summary';
import { resolveTheaterTypeName, useTheaterStore } from '@/store/theater';
import { getRegexRulesByIds } from '@/util/regexDisplay';
import { transformReaderMessages } from '@/util/readerRegex';
import { getChatMessagesSafe } from '@/util/runtime';
import {
  formatDiaryDisplayTitle,
  formatExtraChapterDisplayTitle,
  formatForumDisplayTitle,
  formatTheaterDisplayTitle,
} from '@/util/referenceTitleBadges';

export async function createReaderContentSources(): Promise<PhoneContentConversionSource[]> {
  const reader = useReaderStore();
  const regexDisplay = useRegexDisplayStore();
  const usage = regexDisplay.getUsage('reader');
  const titleRule = getRegexRulesByIds(regexDisplay.rules, [usage.titleRuleId], 'extract')[0];
  const bodyRule = getRegexRulesByIds(regexDisplay.rules, [usage.contentRuleId], 'extract')[0];
  const sourceMessages = getChatMessagesSafe('0-{{lastMessageId}}', { hide_state: 'all' }).flatMap((item, index) => {
    const normalized = normalizeArchivedMessage(item, index, reader.settings);
    if (
      !normalized ||
      (!reader.settings.showUserMessages && normalized.isUser) ||
      (!normalized.isUser && !reader.settings.showHiddenAssistantMessages && normalized.isHidden)
    ) {
      return [];
    }
    return [normalized];
  });
  const transformed = await transformReaderMessages(
    sourceMessages.map(item => ({ messageIndex: item.messageIndex, rawText: item.rawText })),
    titleRule
      ? { find: titleRule.pattern, flags: titleRule.flags, replace: titleRule.replacement }
      : { find: '', flags: '', replace: '' },
    bodyRule ? { find: bodyRule.pattern, flags: bodyRule.flags, replace: bodyRule.replacement } : defaultReaderBodyRule,
  );
  return sourceMessages.map((message, index) => ({
    appId: 'reader',
    appName: '聊天书库',
    content: transformed[index]?.body || message.rawText,
    displayMode: 'markdown',
    entryId: message.id,
    sourceFloorEnd: message.sourceMessageId,
    sourceLabel: `第 ${message.sourceMessageId} 楼`,
    tags: [message.isUser ? '用户' : 'AI'],
    title: transformed[index]?.title || `第 ${message.sourceMessageId} 楼`,
  }));
}

export function createSummaryContentSources(): PhoneContentConversionSource[] {
  const summary = useSummaryStore();
  return summary.books.flatMap(book =>
    book.entries.map(entry => ({
      appId: 'summary',
      appName: '总结',
      content: entry.content,
      displayMode: 'markdown',
      entryId: entry.id,
      sourceFloorEnd: entry.sourceFloorEnd,
      sourceLabel: `${book.title} · ${entry.rangeLabel}`,
      tags: [],
      title: entry.title,
    })),
  );
}

export function createDiaryContentSources(): PhoneContentConversionSource[] {
  const diary = useDiaryStore();
  return diary.books.flatMap(book =>
    book.entries.map(entry => ({
      appId: 'diary',
      appName: '日记',
      content: entry.content,
      displayMode: 'markdown',
      entryId: entry.id,
      sourceFloorEnd: entry.sourceFloorEnd,
      sourceLabel: [book.title, entry.occurredAt].filter(Boolean).join(' · '),
      tags: [],
      title: formatDiaryDisplayTitle(entry),
    })),
  );
}

export function createExtrasContentSources(): PhoneContentConversionSource[] {
  const extras = useExtrasStore();
  const prompts = usePromptStore();
  return extras.books.flatMap(book => {
    const typeName = resolveExtraTypeName(book, id => {
      const prompt = prompts.getTypePrompt(id);
      return prompt?.domain === 'extras' ? prompt.name : undefined;
    });
    return book.chapters.map(chapter => ({
      appId: 'extras',
      appName: '番外',
      content: chapter.content,
      displayMode: 'markdown',
      entryId: chapter.id,
      sourceLabel: `${book.title} · 第 ${chapter.chapterNumber} 章`,
      tags: [typeName].filter(Boolean),
      title: formatExtraChapterDisplayTitle(chapter),
    }));
  });
}

export function createForumContentSources(): PhoneContentConversionSource[] {
  const forum = useForumStore();
  const prompts = usePromptStore();
  return forum.boards.flatMap(board => {
    const typeName = resolveForumTypeName(board, id => {
      const prompt = prompts.getTypePrompt(id);
      return prompt?.domain === 'forum-board' ? prompt.name : undefined;
    });
    return board.threads.map(thread => ({
      appId: 'forum',
      appName: '论坛',
      content: [
        `主楼 · ${thread.author}（楼主）`,
        thread.content,
        ...thread.replies.flatMap((reply, index) => [
          `回复 ${index + 1} · ${reply.author}${reply.isOriginalPoster ? '（楼主）' : ''}`,
          reply.content,
        ]),
      ].join('\n\n'),
      displayMode: 'markdown',
      entryId: thread.id,
      sourceLabel: board.name,
      tags: [typeName].filter(Boolean),
      title: formatForumDisplayTitle(thread),
    }));
  });
}

export function createTheaterContentSources(): PhoneContentConversionSource[] {
  const prompts = usePromptStore();
  const theater = useTheaterStore();
  return theater.entries.map(entry => {
    const typeName = resolveTheaterTypeName(entry, id => prompts.getTypePrompt(id)?.name);
    return {
      appId: 'theater',
      appName: '小剧场',
      content: entry.content,
      displayMode: 'markdown',
      entryId: entry.id,
      sourceLabel: typeName,
      tags: [typeName].filter(Boolean),
      title: formatTheaterDisplayTitle(entry),
    };
  });
}

export function createLettersContentSources(): PhoneContentConversionSource[] {
  const letters = useLettersStore();
  return letters.books.flatMap(book =>
    book.entries.map(entry => ({
      appId: 'letters',
      appName: '书信',
      content: entry.content,
      displayMode: 'markdown',
      entryId: entry.id,
      sourceLabel: `${book.title} · ${entry.sender.name} → ${entry.receiver.name}`,
      tags: [entry.sender.name, entry.receiver.name].filter(Boolean),
      title: entry.title,
    })),
  );
}
