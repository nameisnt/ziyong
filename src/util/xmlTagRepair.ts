export interface XmlTagRepairOptions {
  knownTags?: Iterable<string>;
  leafTags?: Iterable<string>;
  preserveInnerMarkupTags?: Iterable<string>;
  resolveMismatchedTagPair?: (context: {
    openTag: string;
    closeTag: string;
    innerText: string;
  }) => string | null;
}

export interface XmlTagRepairResult {
  fixes: string[];
  repaired: string;
}

interface OpenTagFrame {
  attrs: string;
  name: string;
  outputIndex: number;
}

type XmlToken =
  | { kind: 'passthrough'; raw: string }
  | { kind: 'text'; raw: string }
  | { kind: 'open'; raw: string; name: string; attrs: string; selfClosing: boolean }
  | { kind: 'close'; raw: string; name: string };

const XML_ENTITY_PATTERN = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/gu;
const TOKEN_PATTERN =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/([A-Za-z_\u4e00-\u9fff][\w:.\-\u4e00-\u9fff]*)\s*>|<([A-Za-z_\u4e00-\u9fff][\w:.\-\u4e00-\u9fff]*)(\s[^<>]*?)?(\/?)>/gu;

function toLowerSet(values?: Iterable<string>): Set<string> {
  const result = new Set<string>();
  if (!values) return result;
  for (const value of values) {
    const normalized = value.trim().toLowerCase();
    if (normalized) result.add(normalized);
  }
  return result;
}

function tokenizeXml(raw: string): XmlToken[] {
  const tokens: XmlToken[] = [];
  let lastIndex = 0;
  TOKEN_PATTERN.lastIndex = 0;

  for (let match = TOKEN_PATTERN.exec(raw); match; match = TOKEN_PATTERN.exec(raw)) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'text', raw: raw.slice(lastIndex, match.index) });
    }
    const matched = match[0];
    if (match[1]) {
      tokens.push({ kind: 'close', raw: matched, name: match[1] });
    } else if (match[2]) {
      tokens.push({
        kind: 'open',
        raw: matched,
        name: match[2],
        attrs: match[3] || '',
        selfClosing: match[4] === '/',
      });
    } else {
      tokens.push({ kind: 'passthrough', raw: matched });
    }
    lastIndex = match.index + matched.length;
  }

  if (lastIndex < raw.length) {
    tokens.push({ kind: 'text', raw: raw.slice(lastIndex) });
  }
  return tokens;
}

function escapeTextSegment(text: string, fixes: string[], flags: { amp: boolean; lt: boolean }) {
  let result = text;
  if (XML_ENTITY_PATTERN.test(result)) {
    XML_ENTITY_PATTERN.lastIndex = 0;
    result = result.replace(XML_ENTITY_PATTERN, '&amp;');
    if (!flags.amp) {
      flags.amp = true;
      fixes.push('转义了正文中未转义的 & 符号');
    }
  }
  if (result.includes('<')) {
    result = result.replace(/</gu, '&lt;');
    if (!flags.lt) {
      flags.lt = true;
      fixes.push('转义了正文中的孤立 < 符号');
    }
  }
  return result;
}

function hasUnmatchedCloserAhead(
  tokens: XmlToken[],
  startIndex: number,
  targetTag: string,
  ancestorStack: OpenTagFrame[],
) {
  const targetLower = targetTag.toLowerCase();
  const ancestorLowers = new Set(ancestorStack.map(frame => frame.name.toLowerCase()));
  let nestedDepth = 0;

  for (let index = startIndex; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token.kind === 'open' && !token.selfClosing && token.name.toLowerCase() === targetLower) {
      nestedDepth += 1;
      continue;
    }
    if (token.kind === 'close') {
      const closeLower = token.name.toLowerCase();
      if (closeLower === targetLower) {
        if (nestedDepth === 0) return true;
        nestedDepth -= 1;
        continue;
      }
      if (nestedDepth === 0 && ancestorLowers.has(closeLower)) {
        return false;
      }
    }
  }
  return false;
}

function normalizeComparableAuthorName(value: string) {
  return value.trim().replace(/\s+/gu, ' ').toLowerCase();
}

export function createForumAuthorPairResolver(opAuthorName?: string) {
  const normalizedOp = normalizeComparableAuthorName(opAuthorName || '');
  if (!normalizedOp) return undefined;
  return ({ openTag, closeTag, innerText }: { openTag: string; closeTag: string; innerText: string }) => {
    const openLower = openTag.toLowerCase();
    const closeLower = closeTag.toLowerCase();
    const isAuthorOpMismatch =
      (openLower === 'op_author' && closeLower === 'author') ||
      (openLower === 'author' && closeLower === 'op_author');
    if (!isAuthorOpMismatch) return null;
    const normalizedInner = normalizeComparableAuthorName(innerText);
    if (!normalizedInner) return null;
    return normalizedInner === normalizedOp ? 'op_author' : 'author';
  };
}

export function repairXmlTags(raw: string, options?: XmlTagRepairOptions): XmlTagRepairResult {
  const knownTags = toLowerSet(options?.knownTags);
  const leafTags = toLowerSet(options?.leafTags);
  const preserveInnerMarkupTags = toLowerSet(options?.preserveInnerMarkupTags);
  const tokens = tokenizeXml(raw);

  const output: string[] = [];
  const stack: OpenTagFrame[] = [];
  const fixes: string[] = [];
  const textEscapeFlags = { amp: false, lt: false };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    const currentTop = stack.at(-1);
    const currentTopName = currentTop?.name || '';
    const currentTopLower = currentTopName.toLowerCase();
    const inPreservedMarkup = Boolean(currentTop && preserveInnerMarkupTags.has(currentTopLower));

    if (token.kind === 'passthrough') {
      output.push(token.raw);
      continue;
    }

    if (token.kind === 'text') {
      output.push(inPreservedMarkup ? token.raw : escapeTextSegment(token.raw, fixes, textEscapeFlags));
      continue;
    }

    if (token.kind === 'open') {
      const openLower = token.name.toLowerCase();

      if (inPreservedMarkup) {
        output.push(token.raw);
        continue;
      }

      if (currentTop && leafTags.has(currentTopLower)) {
        if (knownTags.size > 0 && !knownTags.has(openLower)) {
          output.push(token.raw.replace(/</gu, '&lt;').replace(XML_ENTITY_PATTERN, '&amp;'));
          fixes.push(`转义了 <${currentTopName}> 内非结构标签 <${token.name}>`);
          continue;
        }
        if (knownTags.has(openLower)) {
          const closed = stack.pop()!;
          output.push(`</${closed.name}>`);
          fixes.push(`补全缺失的 </${closed.name}>`);
        }
      }

      const outputIndex = output.length;
      output.push(token.raw);
      if (!token.selfClosing) {
        stack.push({ attrs: token.attrs, name: token.name, outputIndex });
      }
      continue;
    }

    // Closing tag
    const closeLower = token.name.toLowerCase();
    if (inPreservedMarkup) {
      if (closeLower === currentTopLower) {
        const popped = stack.pop()!;
        if (popped.name !== token.name) {
          fixes.push(`将 </${token.name}> 修正为 </${popped.name}>`);
        }
        output.push(`</${popped.name}>`);
        continue;
      }
      let ancestorInPreserved = -1;
      for (let i = stack.length - 2; i >= 0; i -= 1) {
        if (stack[i]!.name.toLowerCase() === closeLower) {
          ancestorInPreserved = i;
          break;
        }
      }
      if (ancestorInPreserved >= 0) {
        while (stack.length - 1 > ancestorInPreserved) {
          const unclosed = stack.pop()!;
          output.push(`</${unclosed.name}>`);
          fixes.push(`补全缺失的 </${unclosed.name}>`);
        }
        const ancestor = stack.pop()!;
        output.push(`</${ancestor.name}>`);
        continue;
      }
      output.push(token.raw);
      continue;
    }

    if (!stack.length) {
      fixes.push(`移除了多余的结束标签 </${token.name}>`);
      continue;
    }

    const top = stack.at(-1)!;
    if (top.name.toLowerCase() === closeLower) {
      stack.pop();
      if (top.name !== token.name) {
        fixes.push(`将 </${token.name}> 修正为 </${top.name}>`);
      }
      output.push(`</${top.name}>`);
      continue;
    }

    let ancestorIndex = -1;
    for (let i = stack.length - 2; i >= 0; i -= 1) {
      if (stack[i]!.name.toLowerCase() === closeLower) {
        ancestorIndex = i;
        break;
      }
    }

    if (ancestorIndex >= 0) {
      while (stack.length - 1 > ancestorIndex) {
        const unclosed = stack.pop()!;
        output.push(`</${unclosed.name}>`);
        fixes.push(`补全缺失的 </${unclosed.name}>`);
      }
      const ancestor = stack.pop()!;
      if (ancestor.name !== token.name) {
        fixes.push(`将 </${token.name}> 修正为 </${ancestor.name}>`);
      }
      output.push(`</${ancestor.name}>`);
      continue;
    }

    // Closing tag does not match anything on the open stack.
    // Check whether the current open top tag already has its own closing tag later.
    if (hasUnmatchedCloserAhead(tokens, index + 1, top.name, stack.slice(0, -1))) {
      fixes.push(`移除了多余的结束标签 </${token.name}>`);
      continue;
    }

    // Otherwise, this closing tag is a mismatched closing tag for the currently open top tag (e.g. <op_author>...</author>).
    const popped = stack.pop()!;
    const innerText = output.slice(popped.outputIndex + 1).join('').trim();
    const preferredTag = options?.resolveMismatchedTagPair?.({
      openTag: popped.name,
      closeTag: token.name,
      innerText,
    });
    if (preferredTag) {
      if (preferredTag.toLowerCase() !== popped.name.toLowerCase()) {
        output[popped.outputIndex] = `<${preferredTag}${popped.attrs}>`;
      }
      output.push(`</${preferredTag}>`);
      fixes.push(`按楼主身份将 <${popped.name}>…</${token.name}> 修正为 <${preferredTag}>…</${preferredTag}>`);
      continue;
    }
    output.push(`</${popped.name}>`);
    fixes.push(`将 </${token.name}> 修正为 </${popped.name}>`);
  }

  while (stack.length > 0) {
    const unclosed = stack.pop()!;
    output.push(`</${unclosed.name}>`);
    fixes.push(`补全缺失的 </${unclosed.name}>`);
  }

  return {
    fixes,
    repaired: output.join(''),
  };
}

export function formatXmlTagRepairWarnings(fixes: string[]): string[] {
  if (!fixes.length) return [];
  const counts = new Map<string, number>();
  fixes.forEach(fix => {
    counts.set(fix, (counts.get(fix) || 0) + 1);
  });
  const uniqueItems = Array.from(counts.entries()).map(([label, count]) =>
    count > 1 ? `${label}（×${count}）` : label,
  );
  const shown = uniqueItems.slice(0, 4);
  const summary =
    uniqueItems.length > 4
      ? `${shown.join('；')} 等共 ${fixes.length} 处`
      : shown.join('；');
  return [`已自动修正 XML 标签：${summary}`];
}
