/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  collectReplayReferenceUsage,
  countNonActiveVersionsInScope,
  countReasoningInScope,
  decodeScopePayload,
  encodeScopePayload,
  hydrateItemTransferData,
  keepOnlyActiveVersionsInScope,
  slimItemTransferData,
  stripReasoningInScope,
} from '../../src/util/scopeStorageCodec.ts';
import { readFile } from 'node:fs/promises';

function sampleScope() {
  const sharedPrompt = '这是一段很长的共享类型提示词，用于验证相同提示词和追加要求只会进池保存一次。'.repeat(2);
  const sharedRequirement = '这是一段很长的共享追加要求，多个版本一模一样时只保留一份索引。'.repeat(2);
  const recV1 = {
    actionId: 'theater.generate',
    createdAt: '2026-12-18T00:00:00.000Z',
    id: 'gr-1',
    reasoning: '第一版的完整思维链，必须原样保留。',
    replay: {
      config: { typePrompt: sharedPrompt, userRequirement: sharedRequirement },
      connectionSelection: 'inherit',
      references: [
        {
          content: '这里原本抄录了几万字日记正文，编码后应该只留索引不存正文。'.repeat(10),
          id: 'diary:book1:entry1',
          sourcePath: ['日记', '主日记'],
          title: '日记一',
        },
      ],
      request: {
        outputFormat: '<theater><content>...</content></theater>',
        references: '这里原本是格式化后的大段引用正文'.repeat(10),
        typePrompt: sharedPrompt,
        userRequirement: sharedRequirement,
      },
      source: {
        chatIdAtGeneration: 'chat1',
        label: '最新楼层',
        messageIds: [10],
        mode: 'latest',
        ranges: [{ end: 10, start: 10 }],
        scopeId: 'char:a:chat:chat1',
        sortKey: 10,
      },
      tavernPresetName: '',
    },
  };
  const recV2 = {
    ...structuredClone(recV1),
    id: 'gr-2',
    reasoning: '第二版的完整思维链，也要原样保留。',
  };
  return {
    entries: [
      {
        activeVersionId: 'v2',
        content: '第二版正文内容，外层和 versions[1] 原本一模一样。',
        createdAt: '2026-12-18T00:00:00.000Z',
        favorite: false,
        generationRecord: structuredClone(recV2),
        id: 'e1',
        renderMode: 'markdown',
        title: '小剧场一',
        typeName: '测试',
        updatedAt: '2026-12-18T00:01:00.000Z',
        versions: [
          {
            content: '第一版正文内容',
            createdAt: '2026-12-18T00:00:00.000Z',
            generationRecord: recV1,
            id: 'v1',
            renderMode: 'markdown',
            title: '小剧场一',
          },
          {
            content: '第二版正文内容，外层和 versions[1] 原本一模一样。',
            createdAt: '2026-12-18T00:01:00.000Z',
            generationRecord: recV2,
            id: 'v2',
            renderMode: 'markdown',
            title: '小剧场一',
          },
        ],
      },
    ],
    failedDrafts: [],
  };
}

test('encodeScopePayload strips top-level mirrors, pools identical prompts, keeps reasoning, and decodes back cleanly', () => {
  const original = sampleScope();
  const encoded = encodeScopePayload(original);
  const rawEncoded = JSON.stringify(encoded);

  // 1. 顶层双份正文和 generationRecord 已剥离
  const encodedEntry = encoded.data.entries[0];
  assert.equal(encodedEntry.content, '');
  assert.equal(encodedEntry.generationRecord, undefined);
  assert.equal(encodedEntry.$mirrorActive, true);

  // 2. replay.references 正文已清为空字符串，只留索引；request.references 已移除
  const encodedV2 = encodedEntry.versions[1];
  assert.equal(encodedV2.generationRecord.replay.references[0].id, 'diary:book1:entry1');
  assert.equal(encodedV2.generationRecord.replay.references[0].content, '');
  assert.equal(encodedV2.generationRecord.replay.request.references, undefined);

  // 3. 两个版本一模一样的 typePrompt 和 userRequirement 只在 replayPool 存了一份
  const poolValues = Object.values(encoded.replayPool);
  assert.equal(
    poolValues.filter(v => v.startsWith('这是一段很长的共享类型提示词')).length,
    1,
  );
  assert.equal(
    poolValues.filter(v => v.startsWith('这是一段很长的共享追加要求')).length,
    1,
  );

  // 4. reasoning 完整保留
  assert.equal(encodedV2.generationRecord.reasoning, '第二版的完整思维链，也要原样保留。');

  // 5. 解码后完整恢复顶层正文、顶层 generationRecord、池化提示词与思维链
  const decoded = decodeScopePayload(JSON.parse(rawEncoded));
  const decodedEntry = decoded.entries[0];
  assert.equal(decodedEntry.$mirrorActive, undefined);
  assert.equal(decodedEntry.content, original.entries[0].content);
  assert.equal(decodedEntry.generationRecord.id, 'gr-2');
  assert.equal(decodedEntry.generationRecord.reasoning, original.entries[0].generationRecord.reasoning);
  assert.equal(
    decodedEntry.generationRecord.replay.request.typePrompt,
    original.entries[0].generationRecord.replay.request.typePrompt,
  );
  assert.equal(
    decodedEntry.versions[0].generationRecord.replay.request.userRequirement,
    original.entries[0].versions[0].generationRecord.replay.request.userRequirement,
  );
  // 解码兼容旧的未编码格式
  assert.deepEqual(decodeScopePayload(original), original);
});

test('reference usage scan, reasoning pruning, and keep-only-active-version work accurately', () => {
  const scope = sampleScope();

  // 引用扫描：同一条目的 v1 和 v2 两个独立 generationRecord 都引用了 diary:book1:entry1 -> 计 2 次（不重复计顶层镜像）
  const usage = collectReplayReferenceUsage(scope);
  assert.equal(usage.get('diary:book1:entry1'), 2);

  // 思维链统计与清理（不伤正文与回放）
  const rStats = countReasoningInScope(scope);
  assert.equal(rStats.count, 2);
  assert.ok(rStats.bytes > 0);
  const rRes = stripReasoningInScope(scope);
  assert.equal(rRes.removedCount, 2);
  assert.equal(countReasoningInScope(scope).count, 0);
  assert.equal(scope.entries[0].content, '第二版正文内容，外层和 versions[1] 原本一模一样。');
  assert.equal(scope.entries[0].versions[1].generationRecord.replay.references[0].id, 'diary:book1:entry1');

  // 仅保留当前版本统计与清理
  const vStats = countNonActiveVersionsInScope(scope);
  assert.equal(vStats.count, 1);
  const vRes = keepOnlyActiveVersionsInScope(scope);
  assert.equal(vRes.removedCount, 1);
  assert.equal(scope.entries[0].versions.length, 1);
  assert.equal(scope.entries[0].versions[0].id, 'v2');
});

test('slimItemTransferData strips mirrors, duplicate generationReplay, reply.source, expanded messageIds, and reference bodies while staying human-readable', () => {
  const messageIds = Array.from({ length: 120 }, (_, i) => i);
  const source = {
    chatIdAtGeneration: 'chat-1',
    label: '从 0 到 119 楼',
    messageIds,
    mode: 'fromStart',
    ranges: [{ end: 119, start: 0 }],
    scopeId: 'char:1:chat:chat-1',
    sortKey: 119,
  };
  const replay = {
    config: { typePrompt: '长提示词'.repeat(20) },
    connectionSelection: 'inherit',
    references: [{ content: '被引用整篇正文'.repeat(50), id: 'diary:b1:e1', sourcePath: ['日记'], title: '旧日记' }],
    request: {
      appPrompt: '论坛系统提示词'.repeat(20),
      outputFormat: '<forum/>',
      references: '拼接后的完整引用正文'.repeat(50),
    },
    source,
    tavernPresetName: '',
  };
  const rec = { actionId: 'generate-thread', createdAt: '2027-01-01T00:00:00.000Z', id: 'gr-forum-1', replay };
  const replies = Array.from({ length: 10 }, (_, idx) => ({
    author: `路人${idx + 1}`,
    content: `第 ${idx + 1} 楼回复`,
    createdAt: '2027-01-01T00:00:00.000Z',
    id: `r-${idx + 1}`,
    isOriginalPoster: idx === 0,
    source: structuredClone(source),
    updatedAt: '2027-01-01T00:00:00.000Z',
  }));
  const payload = {
    item: {
      activeVersionId: 'v1',
      author: '楼主',
      boardId: 'b1',
      content: '主楼正文内容',
      createdAt: '2027-01-01T00:00:00.000Z',
      favorite: false,
      generationRecord: structuredClone(rec),
      generationReplay: structuredClone(replay),
      id: 't1',
      replies: structuredClone(replies),
      title: '测试帖子',
      updatedAt: '2027-01-01T00:00:00.000Z',
      versions: [
        {
          author: '楼主',
          content: '主楼正文内容',
          createdAt: '2027-01-01T00:00:00.000Z',
          generationRecord: structuredClone(rec),
          generationReplay: structuredClone(replay),
          id: 'v1',
          origin: 'original',
          replies: structuredClone(replies),
          title: '测试帖子',
        },
      ],
    },
    parent: { id: 'b1', label: '灌水区' },
  };

  const slimmed = slimItemTransferData(payload);
  const json = JSON.stringify(slimmed);

  assert.doesNotMatch(json, /\$poolRef/u);
  assert.doesNotMatch(json, /"messageIds"/u);
  assert.doesNotMatch(json, /被引用整篇正文/u);
  assert.doesNotMatch(json, /拼接后的完整引用正文/u);
  assert.equal(slimmed.item.$mirrorActive, true);
  assert.equal(slimmed.item.content, '');
  assert.deepEqual(slimmed.item.replies, []);
  assert.equal(slimmed.item.generationRecord, undefined);
  assert.equal(slimmed.item.generationReplay, undefined);
  assert.equal(slimmed.item.versions[0].generationReplay, undefined);
  assert.equal(slimmed.item.versions[0].replies.every(r => !('source' in r)), true);
  assert.equal(slimmed.item.versions[0].generationRecord.replay.request.appPrompt, '论坛系统提示词'.repeat(20));

  const hydrated = hydrateItemTransferData(JSON.parse(json));
  assert.equal(hydrated.item.$mirrorActive, undefined);
  assert.equal(hydrated.item.content, '主楼正文内容');
  assert.equal(hydrated.item.replies.length, 10);
  assert.equal(hydrated.item.generationRecord.id, 'gr-forum-1');
  assert.deepEqual(hydrated.item.generationRecord.replay.source.messageIds, messageIds);
  assert.deepEqual(hydrated.item.versions[0].generationRecord.replay.source.messageIds, messageIds);

  // 旧版未瘦身导出对象原样兼容
  const legacyHydrated = hydrateItemTransferData(structuredClone(payload));
  assert.equal(legacyHydrated.item.content, '主楼正文内容');
  assert.deepEqual(legacyHydrated.item.generationRecord.replay.source.messageIds, messageIds);
});

test('extras generationRecords and sourceMessageIds are slimmed and restored, while range-less messageIds are preserved', () => {
  const ids = [10, 11, 12, 20, 21];
  const rec = {
    chapterMode: '续写上一章',
    createdAt: '2027-01-01T00:00:00.000Z',
    id: 'extra-rec-1',
    references: [],
    replay: {
      config: {},
      connectionSelection: 'inherit',
      references: [],
      request: { outputFormat: '<chapter/>' },
      source: {
        chatIdAtGeneration: 'c1',
        label: '范围',
        messageIds: ids,
        mode: 'range',
        ranges: [
          { end: 12, start: 10 },
          { end: 21, start: 20 },
        ],
        scopeId: 'char:1:chat:c1',
        sortKey: 21,
      },
      tavernPresetName: '',
    },
    sourceMessageIds: ids,
  };
  const chapter = {
    activeVersionId: 'ev1',
    chapterNumber: 1,
    content: '番外正文',
    createdAt: '2027-01-01T00:00:00.000Z',
    favorite: false,
    generationRecords: [structuredClone(rec)],
    id: 'ch1',
    title: '第一章',
    updatedAt: '2027-01-01T00:00:00.000Z',
    versions: [{ content: '番外正文', createdAt: '2027-01-01T00:00:00.000Z', generationRecord: structuredClone(rec), id: 'ev1', title: '第一章' }],
  };

  const slimmed = slimItemTransferData({ item: chapter });
  assert.deepEqual(slimmed.item.generationRecords, []);
  assert.equal(slimmed.item.versions[0].generationRecord.sourceMessageIds, undefined);
  assert.equal(slimmed.item.versions[0].generationRecord.replay.source.messageIds, undefined);

  const hydrated = hydrateItemTransferData(structuredClone(slimmed));
  assert.equal(hydrated.item.generationRecords.length, 1);
  assert.deepEqual(hydrated.item.generationRecords[0].sourceMessageIds, ids);
  assert.deepEqual(hydrated.item.versions[0].generationRecord.sourceMessageIds, ids);
  assert.deepEqual(hydrated.item.versions[0].generationRecord.replay.source.messageIds, ids);

  // 若历史数据的 ranges 为空而 messageIds 有值，不能误删 messageIds
  const legacyRangeLess = slimItemTransferData({
    source: {
      chatIdAtGeneration: 'c1',
      label: '旧记录',
      messageIds: [3, 9],
      mode: 'range',
      ranges: [],
      scopeId: 'char:1:chat:c1',
      sortKey: 9,
    },
  });
  assert.deepEqual(legacyRangeLess.source.messageIds, [3, 9]);
});

test('itemTransfer and forumGeneration wire slimming and drop zombie reply.source', async () => {
  const [transferSource, forumGenSource, generationTypeSource, extraTypeSource] = await Promise.all([
    readFile(new URL('../../src/util/itemTransfer.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/core/forumGeneration.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/type/generation.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../src/type/extra.ts', import.meta.url), 'utf8'),
  ]);
  assert.match(transferSource, /slimItemTransferData\(/u);
  assert.match(transferSource, /hydrateItemTransferData\(/u);
  assert.doesNotMatch(forumGenSource, /isOriginalPoster: reply\.isOriginalPoster,\s+source,/u);
  assert.match(generationTypeSource, /expandGenerationRanges\(source\.ranges\)/u);
  assert.match(extraTypeSource, /record\.replay\?\.source\.messageIds/u);
});
