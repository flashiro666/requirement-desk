import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isModelConfigured,
  extractJson,
  validateQuote,
  suggestParagraphs,
  suggestClauses,
} from '../site/assets/js/features/model-assist.js';

const configured = {
  endpoint: 'https://example.com/v1',
  model: 'demo-model',
  apiKey: 'sk-test',
  consent: true,
};

test('未配置、缺 Key 或未同意“内容会离开浏览器”时不可用', () => {
  assert.equal(isModelConfigured({}), false);
  assert.equal(isModelConfigured({ ...configured, apiKey: '' }), false);
  assert.equal(isModelConfigured({ ...configured, consent: false }), false);
  assert.equal(isModelConfigured(configured), true);
});

test('extractJson 能处理代码块包裹的数组', () => {
  const value = extractJson('说明文字\n```json\n[{"a":1}]\n```');
  assert.deepEqual(value, [{ a: 1 }]);
  assert.equal(extractJson('没有 JSON'), null);
});

test('validateQuote 要求摘句在原文逐字存在', () => {
  const requirement = '要求包含摘要、关键词，字数不少于 1200 字。';
  assert.equal(validateQuote('字数不少于 1200 字', requirement), true);
  assert.equal(validateQuote('字数不少于1200字', requirement), false);
  assert.equal(validateQuote('原文没有这句话', requirement), false);
});

test('未配置模型时给出中文错误，调用方可回退规则', async () => {
  await assert.rejects(
    () => suggestParagraphs({
      settings: {},
      clauses: [{ id: 'c_1', title: '摘要', quote: '包含摘要。' }],
      paragraphs: [{ id: 'p_1', text: '摘要。' }],
      requirementText: '包含摘要。',
    }),
    /还没有配置可用的模型接口/,
  );
  await assert.rejects(
    () => suggestClauses({ settings: {}, requirementText: '包含摘要。' }),
    /还没有配置可用的模型接口/,
  );
});

test('没有条款或段落时不去请求模型', async () => {
  const map = await suggestParagraphs({
    settings: configured,
    clauses: [],
    paragraphs: [{ id: 'p_1', text: '摘要。' }],
    requirementText: '包含摘要。',
  });
  assert.equal(map.size, 0);
});

test('只接受提示词里实际发送过的段落编号', async () => {
  const paragraphs = Array.from({ length: 25 }, (_, index) => ({
    id: `p_${index}`,
    text: index === 0 ? '误差分析要写清楚。' : `第 ${index} 段。`,
  }));
  paragraphs[24].text = '误差分析（这一段没有被发给模型）。';
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      choices: [{ message: { content: '[{"clauseIndex":0,"paragraphIndexes":[0,24]}]' } }],
    }),
  });
  try {
    const map = await suggestParagraphs({
      settings: configured,
      clauses: [{ id: 'c_1', title: '误差分析', quote: '误差分析' }],
      paragraphs,
      requirementText: '误差分析。',
    });
    const suggestion = map.get('c_1');
    assert.ok(suggestion);
    assert.deepEqual(suggestion.paragraphIds, ['p_0'], '第 25 段不在提示词里，不能采纳');
  } finally {
    globalThis.fetch = previousFetch;
  }
});
