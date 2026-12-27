/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadModule(relativePath) {
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

const { createForumAuthorPairResolver, formatXmlTagRepairWarnings, repairXmlTags } = await loadModule(
  '../../src/util/xmlTagRepair.ts',
);
const generationSource = await readFile(new URL('../../src/util/generation.ts', import.meta.url), 'utf8');
const outputParsingSource = await readFile(new URL('../../src/util/outputParsing.ts', import.meta.url), 'utf8');
const forumGenerationSource = await readFile(new URL('../../src/core/forumGeneration.ts', import.meta.url), 'utf8');
const forumPreviewSource = await readFile(
  new URL('../../src/apps/forum/useForumPreviewSession.ts', import.meta.url),
  'utf8',
);
const forumDraftRepairSource = await readFile(
  new URL('../../src/composables/useForumFailedDraftRepair.ts', import.meta.url),
  'utf8',
);

const FORUM_OPTIONS = {
  knownTags: ['result', 'board', 'title', 'author', 'op_author', 'is_op', 'replies', 'reply', 'content'],
  leafTags: ['board', 'title', 'author', 'op_author', 'is_op', 'content'],
};

test('repairs mismatched closing tag such as <op_author>...</author> and reverse <author>...</op_author>', () => {
  const input =
    '<result><board>八卦</board><title>求助</title><author>小明</author><content>主楼</content><replies><reply><op_author>小明</author><content>楼主补充</content></reply><reply><author>路人甲</op_author><content>吃瓜</content></reply></replies></result>';
  const { repaired, fixes } = repairXmlTags(input, FORUM_OPTIONS);

  assert.equal(
    repaired,
    '<result><board>八卦</board><title>求助</title><author>小明</author><content>主楼</content><replies><reply><op_author>小明</op_author><content>楼主补充</content></reply><reply><author>路人甲</author><content>吃瓜</content></reply></replies></result>',
  );
  assert.deepEqual(fixes, ['将 </author> 修正为 </op_author>', '将 </op_author> 修正为 </author>']);
  assert.deepEqual(formatXmlTagRepairWarnings(fixes), [
    '已自动修正 XML 标签：将 </author> 修正为 </op_author>；将 </op_author> 修正为 </author>',
  ]);
});

test('auto-closes forgotten leaf tags before sibling tags and forgotten container tags before ancestor closers', () => {
  const input =
    '<result><replies><reply><op_author>小明\n<content>忘记闭合楼主标签</content></reply><reply><author>乙</author><content>忘记闭合reply</content></replies></result>';
  const { repaired, fixes } = repairXmlTags(input, FORUM_OPTIONS);

  assert.equal(
    repaired,
    '<result><replies><reply><op_author>小明\n</op_author><content>忘记闭合楼主标签</content></reply><reply><author>乙</author><content>忘记闭合reply</content></reply></replies></result>',
  );
  assert.deepEqual(fixes, ['补全缺失的 </op_author>', '补全缺失的 </reply>']);
});

test('drops duplicate stray closing tag without prematurely closing the parent <reply>', () => {
  const input =
    '<result><replies><reply><op_author>小明</op_author></author><content>正文完好</content></reply></replies></result>';
  const { repaired, fixes } = repairXmlTags(input, FORUM_OPTIONS);

  assert.equal(
    repaired,
    '<result><replies><reply><op_author>小明</op_author><content>正文完好</content></reply></replies></result>',
  );
  assert.deepEqual(fixes, ['移除了多余的结束标签 </author>']);
});

test('escapes bare ampersands, stray less-than signs, and non-schema angle brackets inside leaf text', () => {
  const input = '<result><title>R&B &amp; 评分 < 5</title><content>她露出<微笑>的表情</content></result>';
  const { repaired, fixes } = repairXmlTags(input, {
    knownTags: ['result', 'title', 'content'],
    leafTags: ['title', 'content'],
  });

  assert.equal(
    repaired,
    '<result><title>R&amp;B &amp; 评分 &lt; 5</title><content>她露出&lt;微笑>的表情</content></result>',
  );
  assert.equal(fixes.length, 3);
});

test('preserves inner HTML markup inside preserved tags while still fixing outer mismatched tags', () => {
  const input = '<result><title>小剧场</name><content><div class="card"><b>加粗</b><br>换行</div></content></result>';
  const { repaired, fixes } = repairXmlTags(input, {
    knownTags: ['result', 'title', 'content'],
    leafTags: ['title', 'content'],
    preserveInnerMarkupTags: ['content'],
  });

  assert.equal(
    repaired,
    '<result><title>小剧场</title><content><div class="card"><b>加粗</b><br>换行</div></content></result>',
  );
  assert.deepEqual(fixes, ['将 </name> 修正为 </title>']);
});

test('formatXmlTagRepairWarnings deduplicates repeated fixes and caps long lists', () => {
  const warnings = formatXmlTagRepairWarnings([
    '将 </author> 修正为 </op_author>',
    '将 </author> 修正为 </op_author>',
    '将 </author> 修正为 </op_author>',
  ]);
  assert.deepEqual(warnings, ['已自动修正 XML 标签：将 </author> 修正为 </op_author>（×3）']);
});

test('resolves mismatched <op_author>/<author> pairs by comparing against the thread OP author name', () => {
  const resolver = createForumAuthorPairResolver('小明');
  const input =
    '<result><board>八卦</board><title>求助</title><author>小明</author><content>主楼</content><replies>' +
    '<reply><op_author>小明</author><content>楼主本尊漏写op结束标签</content></reply>' +
    '<reply><op_author>路人甲</author><content>非楼主误开了op_author</content></reply>' +
    '<reply><author>小明</op_author><content>楼主误开了author但闭合了op_author</content></reply>' +
    '<reply><author>路人乙</op_author><content>非楼主误闭合了op_author</content></reply>' +
    '</replies></result>';

  const { repaired, fixes } = repairXmlTags(input, {
    ...FORUM_OPTIONS,
    resolveMismatchedTagPair: resolver,
  });

  assert.equal(
    repaired,
    '<result><board>八卦</board><title>求助</title><author>小明</author><content>主楼</content><replies>' +
      '<reply><op_author>小明</op_author><content>楼主本尊漏写op结束标签</content></reply>' +
      '<reply><author>路人甲</author><content>非楼主误开了op_author</content></reply>' +
      '<reply><op_author>小明</op_author><content>楼主误开了author但闭合了op_author</content></reply>' +
      '<reply><author>路人乙</author><content>非楼主误闭合了op_author</content></reply>' +
      '</replies></result>',
  );
  assert.deepEqual(fixes, [
    '按楼主身份将 <op_author>…</author> 修正为 <op_author>…</op_author>',
    '按楼主身份将 <op_author>…</author> 修正为 <author>…</author>',
    '按楼主身份将 <author>…</op_author> 修正为 <op_author>…</op_author>',
    '按楼主身份将 <author>…</op_author> 修正为 <author>…</author>',
  ]);
});

test('generation.ts and outputParsing.ts run strict XML first and fall back to repairXmlTags on parsererror', () => {
  assert.match(generationSource, /import \{\s*createForumAuthorPairResolver,\s*formatXmlTagRepairWarnings,\s*repairXmlTags/u);
  assert.match(generationSource, /const strictDoc = parser\.parseFromString\(normalizeLooseXmlFlags\(raw\), 'application\/xml'\);/u);
  assert.match(generationSource, /const repairedResult = repairXmlTags\(normalized, repairOptions\);/u);
  assert.match(generationSource, /extractThreadOpAuthorFromBlock\(resultBlock\)/u);
  assert.match(forumGenerationSource, /parseForumRepliesXmlResult\(raw, \{ opAuthorName \}\)/u);
  assert.match(forumPreviewSource, /parseForumRepliesXmlResult\(rawOutput, \{ opAuthorName \}\)/u);
  assert.match(forumDraftRepairSource, /parseForumRepliesXmlResult\(rawOutput, \{ opAuthorName \}\)/u);
  assert.match(outputParsingSource, /import \{ formatXmlTagRepairWarnings, repairXmlTags \} from '@\/util\/xmlTagRepair';/u);
  assert.match(outputParsingSource, /const repairedResult = repairXmlTags\(rootBlock, collectDeclarativeXmlTagHints\(config\)\);/u);
});
