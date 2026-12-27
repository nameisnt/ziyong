import {
  ContentXmlResultSchema,
  ForumXmlResultSchema,
  ForumRepliesXmlResultSchema,
  GenerationRequestPartsSchema,
  SimpleXmlResultSchema,
  type ContentXmlResult,
  type ForumRepliesXmlResult,
  type ForumXmlResult,
  type GenerationRequestParts,
  type SimpleXmlResult,
  type XmlParseResult,
} from '@/type/generation';
import { parseTaggedOutputCandidates } from '@/util/parseCandidates';
import {
  createForumAuthorPairResolver,
  formatXmlTagRepairWarnings,
  repairXmlTags,
  type XmlTagRepairOptions,
} from '@/util/xmlTagRepair';
import { parsePrettified } from '@/util/zod';

function normalizeSegment(value?: string) {
  const normalized = value?.trim();
  return normalized ? normalized : '';
}

function getTagCount(raw: string, tagName: string) {
  const matches = raw.match(new RegExp(`<${tagName}(\\s|>)`, 'g'));
  return matches?.length || 0;
}

function extractFirstResultBlock(raw: string) {
  const start = raw.indexOf('<result');
  if (start === -1) return null;
  const openEnd = raw.indexOf('>', start);
  if (openEnd === -1) return null;
  const close = raw.indexOf('</result>', openEnd + 1);
  if (close === -1) return null;
  return raw.slice(start, close + '</result>'.length);
}

// 旧提示词和模型常把布尔标记写成无值属性（<author is_op>），XML 解析器会整份判错。
// 这里只补齐无值的 is_op，不动其它属性，避免把正文里的普通文字改坏。
function normalizeLooseXmlFlags(raw: string) {
  return raw.replace(/<[^>]*>/gu, tag => tag.replace(/(\s)is_op(?=[\s/>])/gu, '$1is_op="true"'));
}

const SIMPLE_XML_REPAIR_OPTIONS: XmlTagRepairOptions = {
  knownTags: ['result', 'title', 'content'],
  leafTags: ['title', 'content'],
};
const THEATER_XML_REPAIR_OPTIONS: XmlTagRepairOptions = {
  knownTags: ['result', 'title', 'content'],
  leafTags: ['title', 'content'],
  preserveInnerMarkupTags: ['content'],
};
const CONTENT_XML_REPAIR_OPTIONS: XmlTagRepairOptions = {
  knownTags: ['result', 'content'],
  leafTags: ['content'],
};
const FORUM_XML_REPAIR_OPTIONS: XmlTagRepairOptions = {
  knownTags: ['result', 'board', 'title', 'author', 'op_author', 'is_op', 'replies', 'reply', 'content'],
  leafTags: ['board', 'title', 'author', 'op_author', 'is_op', 'content'],
};
const FORUM_REPLIES_XML_REPAIR_OPTIONS: XmlTagRepairOptions = {
  knownTags: ['result', 'replies', 'reply', 'author', 'op_author', 'is_op', 'content'],
  leafTags: ['author', 'op_author', 'is_op', 'content'],
};

function parseXmlDocument(raw: string, repairOptions?: XmlTagRepairOptions): { document: Document | null; warnings: string[] } {
  const parser = new DOMParser();
  const strictDoc = parser.parseFromString(normalizeLooseXmlFlags(raw), 'application/xml');
  if (!strictDoc.querySelector('parsererror')) {
    return { document: strictDoc, warnings: [] };
  }

  const normalized = normalizeLooseXmlFlags(raw);
  const repairedResult = repairXmlTags(normalized, repairOptions);
  if (repairedResult.repaired !== normalized) {
    const repairedDoc = parser.parseFromString(repairedResult.repaired, 'application/xml');
    if (!repairedDoc.querySelector('parsererror')) {
      return {
        document: repairedDoc,
        warnings: formatXmlTagRepairWarnings(repairedResult.fixes),
      };
    }
  }

  return { document: null, warnings: [] };
}

function getDirectChildText(parent: Element, tagName: string) {
  const child = Array.from(parent.children).find(item => item.tagName === tagName);
  return child?.textContent?.trim() || '';
}

function getDirectChildInnerXml(parent: Element, tagName: string) {
  const child = Array.from(parent.children).find(item => item.tagName === tagName);
  if (!child) return '';
  const serializer = new XMLSerializer();
  return Array.from(child.childNodes)
    .map(node => serializer.serializeToString(node))
    .join('')
    .trim();
}

function extractFirstTagInnerRaw(raw: string, tagName: string) {
  const match = raw.match(new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, 'i'));
  return match?.[1]?.trim() || '';
}

function normalizeMarkupText(raw: string) {
  const parser = new DOMParser();
  const document = parser.parseFromString(raw, 'text/html');
  return document.body.textContent?.trim() || '';
}

function createWarnings(raw: string) {
  const warnings: string[] = [];
  const resultCount = getTagCount(raw, 'result');
  if (resultCount > 1) {
    warnings.push(`检测到 ${resultCount} 个 <result>，已只取第一个完整结果`);
  }
  return warnings;
}

function parseResultCandidates<T>(raw: string, parse: (candidateRaw: string) => XmlParseResult<T>): XmlParseResult<T> {
  return parseTaggedOutputCandidates(raw, 'result', parse);
}

export function buildGenerationUserInput(parts: GenerationRequestParts) {
  const parsed = parsePrettified(GenerationRequestPartsSchema, parts);
  return [
    normalizeSegment(parsed.appPrompt),
    normalizeSegment(parsed.taskInstruction),
    normalizeSegment(parsed.typePrompt),
    normalizeSegment(parsed.userRequirement),
    normalizeSegment(parsed.outputFormat),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function buildGenerationChatTail(parts: GenerationRequestParts) {
  const parsed = parsePrettified(GenerationRequestPartsSchema, parts);
  return [normalizeSegment(parsed.context), normalizeSegment(parsed.references)].filter(Boolean).join('\n\n');
}

export function buildPhoneUserInput(parts: GenerationRequestParts, formUserInput: string) {
  const parsed = parsePrettified(GenerationRequestPartsSchema, parts);
  return [
    normalizeSegment(parsed.appPrompt),
    normalizeSegment(parsed.taskInstruction),
    normalizeSegment(parsed.typePrompt),
    normalizeSegment(formUserInput),
    normalizeSegment(parsed.outputFormat),
  ]
    .filter(Boolean)
    .join('\n\n');
}

function parseSimpleXmlCandidate(
  raw: string,
  options?: { preserveContentMarkup?: boolean },
): XmlParseResult<SimpleXmlResult> {
  const resultBlock = extractFirstResultBlock(raw);
  if (!resultBlock) {
    return {
      ok: false,
      raw,
      warnings: ['没有找到完整的 <result> 输出'],
    };
  }

  const { document, warnings: repairWarnings } = parseXmlDocument(
    resultBlock,
    options?.preserveContentMarkup ? THEATER_XML_REPAIR_OPTIONS : SIMPLE_XML_REPAIR_OPTIONS,
  );
  if (!document) {
    return {
      ok: false,
      raw,
      warnings: ['XML 标签未正确闭合或嵌套，无法解析'],
    };
  }

  const root = document.documentElement;
  const title = getDirectChildText(root, 'title');
  const content = options?.preserveContentMarkup
    ? getDirectChildInnerXml(root, 'content')
    : getDirectChildText(root, 'content');

  if (!title || !content) {
    const warnings = [
      !title ? '缺少必填字段「标题」(<title>)' : '',
      !content ? '缺少必填字段「正文」(<content>)' : '',
    ].filter(Boolean);
    return {
      ok: false,
      raw,
      warnings,
    };
  }

  return {
    ok: true,
    raw,
    warnings: [...createWarnings(raw), ...repairWarnings],
    data: parsePrettified(SimpleXmlResultSchema, {
      title,
      content,
    }),
  };
}

export function parseSimpleXmlResult(
  raw: string,
  options?: { preserveContentMarkup?: boolean },
): XmlParseResult<SimpleXmlResult> {
  return parseResultCandidates(raw, candidate => parseSimpleXmlCandidate(candidate, options));
}

export function parseTheaterXmlResult(
  raw: string,
  options?: { preserveContentMarkup?: boolean },
): XmlParseResult<SimpleXmlResult> {
  if (!options?.preserveContentMarkup) {
    return parseSimpleXmlResult(raw);
  }

  return parseResultCandidates(raw, candidate => parseTheaterXmlCandidate(candidate));
}

function parseTheaterXmlCandidate(raw: string): XmlParseResult<SimpleXmlResult> {
  const resultBlock = extractFirstResultBlock(raw);
  if (!resultBlock) {
    return {
      ok: false,
      raw,
      warnings: ['没有找到完整的 <result> 输出'],
    };
  }

  const { document, warnings: repairWarnings } = parseXmlDocument(resultBlock, THEATER_XML_REPAIR_OPTIONS);
  if (document) {
    const root = document.documentElement;
    const title = getDirectChildText(root, 'title');
    const content = getDirectChildInnerXml(root, 'content');

    if (!title || !content) {
      const warnings = [
        !title ? '缺少必填字段「标题」(<title>)' : '',
        !content ? '缺少必填字段「正文」(<content>)' : '',
      ].filter(Boolean);
      return {
        ok: false,
        raw,
        warnings,
      };
    }

    return {
      ok: true,
      raw,
      warnings: [...createWarnings(raw), ...repairWarnings],
      data: parsePrettified(SimpleXmlResultSchema, {
        title,
        content,
      }),
    };
  }

  const title = normalizeMarkupText(extractFirstTagInnerRaw(resultBlock, 'title'));
  const content = extractFirstTagInnerRaw(resultBlock, 'content');
  if (!title || !content) {
    const warnings = [
      !title ? '缺少必填字段「标题」(<title>)' : '',
      !content ? '缺少必填字段「正文」(<content>)' : '',
    ].filter(Boolean);
    return {
      ok: false,
      raw,
      warnings,
    };
  }

  return {
    ok: true,
    raw,
    warnings: [...createWarnings(raw), '已按 <content> 标签边界提取 Frontend 原始 HTML'],
    data: parsePrettified(SimpleXmlResultSchema, {
      title,
      content,
    }),
  };
}

function parseContentXmlCandidate(
  raw: string,
  options?: { preserveContentMarkup?: boolean },
): XmlParseResult<ContentXmlResult> {
  const resultBlock = extractFirstResultBlock(raw);
  if (!resultBlock) {
    return {
      ok: false,
      raw,
      warnings: ['没有找到完整的 <result> 输出'],
    };
  }

  const { document, warnings: repairWarnings } = parseXmlDocument(
    resultBlock,
    options?.preserveContentMarkup ? { ...CONTENT_XML_REPAIR_OPTIONS, preserveInnerMarkupTags: ['content'] } : CONTENT_XML_REPAIR_OPTIONS,
  );
  if (!document) {
    return {
      ok: false,
      raw,
      warnings: ['XML 标签未正确闭合或嵌套，无法解析'],
    };
  }

  const root = document.documentElement;
  const content = options?.preserveContentMarkup
    ? getDirectChildInnerXml(root, 'content')
    : getDirectChildText(root, 'content');

  if (!content) {
    return {
      ok: false,
      raw,
      warnings: ['缺少必填字段「正文」(<content>)'],
    };
  }

  return {
    ok: true,
    raw,
    warnings: [...createWarnings(raw), ...repairWarnings],
    data: parsePrettified(ContentXmlResultSchema, {
      content,
    }),
  };
}

export function parseContentXmlResult(
  raw: string,
  options?: { preserveContentMarkup?: boolean },
): XmlParseResult<ContentXmlResult> {
  return parseResultCandidates(raw, candidate => parseContentXmlCandidate(candidate, options));
}

// 楼主的回复有两种写法：新格式用 <op_author> 顶替 <author>，旧格式给 <author> 加 is_op 或单独给 <is_op>。
// 主楼与追评都走这里，避免两边解析规则不一致导致「楼主回复被当成缺 author」。
function readForumReplyElement(reply: Element) {
  const authorElement = Array.from(reply.children).find(item => item.tagName === 'author');
  const opAuthorElement = Array.from(reply.children).find(item => item.tagName === 'op_author');
  const legacyFlag = getDirectChildText(reply, 'is_op');
  return {
    author: opAuthorElement?.textContent?.trim() || authorElement?.textContent?.trim() || '',
    content: getDirectChildText(reply, 'content'),
    isOriginalPoster:
      opAuthorElement || authorElement?.hasAttribute('is_op') || reply.hasAttribute('is_op')
        ? 'true'
        : legacyFlag || 'false',
  };
}

function extractThreadOpAuthorFromBlock(resultBlock: string) {
  const beforeReplies = resultBlock.split(/<(?:replies|reply)(?:\s|>)/iu)[0] || resultBlock;
  const strictMatch = beforeReplies.match(/<(?:author|op_author)(?:\s[^>]*)?>([\s\S]*?)<\/(?:author|op_author)\s*>/iu);
  if (strictMatch?.[1]?.trim()) return strictMatch[1].trim();
  const looseMatch = beforeReplies.match(/<(?:author|op_author)(?:\s[^>]*)?>([^<]+)<\//iu);
  return looseMatch?.[1]?.trim() || '';
}

function parseForumXmlCandidate(raw: string): XmlParseResult<ForumXmlResult> {
  const resultBlock = extractFirstResultBlock(raw);
  if (!resultBlock) {
    return {
      ok: false,
      raw,
      warnings: ['没有找到完整的 <result> 输出'],
    };
  }

  const opAuthorName = extractThreadOpAuthorFromBlock(resultBlock);
  const { document, warnings: repairWarnings } = parseXmlDocument(resultBlock, {
    ...FORUM_XML_REPAIR_OPTIONS,
    resolveMismatchedTagPair: createForumAuthorPairResolver(opAuthorName),
  });
  if (!document) {
    return {
      ok: false,
      raw,
      warnings: ['XML 标签未正确闭合或嵌套，无法解析'],
    };
  }

  const root = document.documentElement;
  const board = getDirectChildText(root, 'board');
  const title = getDirectChildText(root, 'title');
  const author = getDirectChildText(root, 'author');
  const content = getDirectChildText(root, 'content');
  const repliesParent = Array.from(root.children).find(item => item.tagName === 'replies');
  const replyElements = repliesParent
    ? Array.from(repliesParent.children).filter(item => item.tagName === 'reply')
    : Array.from(root.children).filter(item => item.tagName === 'reply');
  const replies = replyElements.map(readForumReplyElement);

  const incompleteReplyIndex = replies.findIndex(reply => !reply.author || !reply.content);
  if (!board || !title || !author || !content || incompleteReplyIndex >= 0) {
    const warnings = [
      !board ? '缺少必填字段「板块名称」(<board>)' : '',
      !title ? '缺少必填字段「帖子标题」(<title>)' : '',
      !author ? '缺少必填字段「主楼作者」(<author>)' : '',
      !content ? '缺少必填字段「主楼正文」(<content>)' : '',
      incompleteReplyIndex >= 0 && !replies[incompleteReplyIndex]!.author
        ? `第 ${incompleteReplyIndex + 1} 条回复缺少作者（<author> 或 <op_author>）`
        : '',
      incompleteReplyIndex >= 0 && !replies[incompleteReplyIndex]!.content
        ? `第 ${incompleteReplyIndex + 1} 条回复缺少 <content>`
        : '',

    ].filter(Boolean);
    return {
      ok: false,
      raw,
      warnings,
    };
  }

  return {
    ok: true,
    raw,
    warnings: [...createWarnings(raw), ...repairWarnings],
    data: parsePrettified(ForumXmlResultSchema, {
      board,
      title,
      author,
      content,
      replies,
    }),
  };
}

export function parseForumXmlResult(raw: string): XmlParseResult<ForumXmlResult> {
  return parseResultCandidates(raw, parseForumXmlCandidate);
}

function parseForumRepliesXmlCandidate(
  raw: string,
  options?: { opAuthorName?: string },
): XmlParseResult<ForumRepliesXmlResult> {
  const resultBlock = extractFirstResultBlock(raw);
  if (!resultBlock) {
    return {
      ok: false,
      raw,
      warnings: ['没有找到完整的 <result> 输出'],
    };
  }

  const { document, warnings: repairWarnings } = parseXmlDocument(resultBlock, {
    ...FORUM_REPLIES_XML_REPAIR_OPTIONS,
    resolveMismatchedTagPair: createForumAuthorPairResolver(options?.opAuthorName),
  });
  if (!document) {
    return {
      ok: false,
      raw,
      warnings: ['XML 标签未正确闭合或嵌套，无法解析'],
    };
  }

  const root = document.documentElement;
  const repliesParent = Array.from(root.children).find(item => item.tagName === 'replies');
  const replyElements = repliesParent
    ? Array.from(repliesParent.children).filter(item => item.tagName === 'reply')
    : Array.from(root.children).filter(item => item.tagName === 'reply');
  const replies = replyElements.map(readForumReplyElement);

  if (!replies.length || replies.some(reply => !reply.author || !reply.content)) {
    const incompleteIndex = replies.findIndex(reply => !reply.author || !reply.content);
    const warnings = !replies.length
      ? ['缺少必填字段「回复列表」(<reply>)']
      : [
          !replies[incompleteIndex]!.author ? `第 ${incompleteIndex + 1} 条回复缺少作者（<author> 或 <op_author>）` : '',
          !replies[incompleteIndex]!.content ? `第 ${incompleteIndex + 1} 条回复缺少 <content>` : '',
        ].filter(Boolean);
    return {
      ok: false,
      raw,
      warnings,
    };
  }

  return {
    ok: true,
    raw,
    warnings: [...createWarnings(raw), ...repairWarnings],
    data: parsePrettified(ForumRepliesXmlResultSchema, {
      replies,
    }),
  };
}

export function parseForumRepliesXmlResult(
  raw: string,
  options?: { opAuthorName?: string },
): XmlParseResult<ForumRepliesXmlResult> {
  return parseResultCandidates(raw, candidate => parseForumRepliesXmlCandidate(candidate, options));
}
