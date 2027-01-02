function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInline(value: string) {
  const codeTokens: string[] = [];
  const escaped = escapeHtml(value).replace(/`([^`]+)`/g, (_match, code: string) => {
    const token = `@@PCCODE${codeTokens.length}@@`;
    codeTokens.push(`<code>${code}</code>`);
    return token;
  });

  const formatted = escaped
    .replace(/\*\*\*((?:(?!\*\*\*).)+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*((?:(?!\*\*).)+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^A-Za-z0-9_])__((?:(?!__).)+?)__(?![A-Za-z0-9_])/g, '$1<strong>$2</strong>')
    .replace(/~~((?:(?!~~).)+?)~~/g, '<del>$1</del>')
    .replace(/\*([^*\s](?:[^*]*[^*\s])?)\*/g, '<em>$1</em>');

  return formatted.replace(/@@PCCODE(\d+)@@/g, (_match, index: string) => codeTokens[Number(index)] ?? '');
}

function flushParagraph(lines: string[], output: string[], splitLinesAsParagraphs: boolean) {
  if (!lines.length) return;
  if (splitLinesAsParagraphs) {
    for (const line of lines) {
      output.push(`<p>${renderInline(line)}</p>`);
    }
  } else {
    const content = lines.map(renderInline).join('<br>');
    output.push(`<p>${content}</p>`);
  }
  lines.length = 0;
}

const MAX_HTML_OL_START = 2_147_483_647;

function flushList(lines: string[], output: string[], tag: 'ol' | 'ul', start?: number) {
  if (!lines.length) return;
  const openTag =
    tag === 'ol' &&
    typeof start === 'number' &&
    Number.isInteger(start) &&
    start >= 0 &&
    start <= MAX_HTML_OL_START &&
    start !== 1
      ? `<ol start="${start}">`
      : `<${tag}>`;
  output.push(`${openTag}${lines.map(line => `<li>${renderInline(line)}</li>`).join('')}</${tag}>`);
  lines.length = 0;
}

export interface RenderMarkdownOptions {
  splitLinesAsParagraphs?: boolean;
}

export function renderMarkdown(value: string, options?: RenderMarkdownOptions) {
  const splitLinesAsParagraphs = Boolean(options?.splitLinesAsParagraphs);
  const source = String(value || '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!source) return '';

  const output: string[] = [];
  const paragraphLines: string[] = [];
  const listLines: string[] = [];
  const lines = source.split('\n');
  let codeLines: string[] | null = null;
  let listTag: 'ol' | 'ul' | null = null;
  let listStart: number | undefined;

  const flushActiveList = () => {
    if (!listTag) return;
    flushList(listLines, output, listTag, listStart);
    listTag = null;
    listStart = undefined;
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();

    if (line.trim().startsWith('```')) {
      if (codeLines) {
        output.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        codeLines = null;
      } else {
        flushParagraph(paragraphLines, output, splitLinesAsParagraphs);
        flushActiveList();
        codeLines = [];
      }
      continue;
    }

    if (codeLines) {
      codeLines.push(rawLine);
      continue;
    }

    if (!line.trim()) {
      flushParagraph(paragraphLines, output, splitLinesAsParagraphs);
      flushActiveList();
      continue;
    }

    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) {
      flushParagraph(paragraphLines, output, splitLinesAsParagraphs);
      flushActiveList();
      const level = Math.min(heading[1].length + 2, 6);
      output.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      continue;
    }

    const quote = /^>\s?(.+)$/.exec(line);
    if (quote) {
      flushParagraph(paragraphLines, output, splitLinesAsParagraphs);
      flushActiveList();
      output.push(`<blockquote>${renderInline(quote[1])}</blockquote>`);
      continue;
    }

    const list = /^[-*]\s+(.+)$/.exec(line);
    if (list) {
      flushParagraph(paragraphLines, output, splitLinesAsParagraphs);
      if (listTag && listTag !== 'ul') flushActiveList();
      listTag = 'ul';
      listLines.push(list[1]);
      continue;
    }

    const ordered = /^(\d+)[.)]\s+(.+)$/.exec(line);
    if (ordered) {
      flushParagraph(paragraphLines, output, splitLinesAsParagraphs);
      if (listTag && listTag !== 'ol') flushActiveList();
      if (!listTag) {
        listTag = 'ol';
        listStart = Number(ordered[1]);
      }
      listLines.push(ordered[2]);
      continue;
    }

    flushActiveList();
    paragraphLines.push(line);
  }

  if (codeLines) output.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  flushParagraph(paragraphLines, output, splitLinesAsParagraphs);
  flushActiveList();

  return output.join('');
}
