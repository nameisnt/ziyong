/* eslint-disable import-x/no-nodejs-modules */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  collectReplayReferenceUsage,
  countNonActiveVersionsInScope,
  countReasoningInScope,
  decodeScopePayload,
  encodeScopePayload,
  keepOnlyActiveVersionsInScope,
  stripReasoningInScope,
} from '../../src/util/scopeStorageCodec.ts';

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
