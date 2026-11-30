import test from 'node:test';
import assert from 'node:assert/strict';

import { extractClauses } from '../site/assets/js/core/clause-extractor.js';
import { matchClauses, summarize } from '../site/assets/js/core/matcher.js';
import { splitParagraphs } from '../site/assets/js/core/text.js';
import { CASES } from '../site/assets/js/data/cases.js';

function run(testCase) {
  const extracted = extractClauses(testCase.requirement);
  const paragraphs = splitParagraphs(testCase.draft);
  const matched = matchClauses(extracted.clauses, paragraphs, {
    draftText: testCase.draft,
    requirementText: testCase.requirement,
  });
  return { extracted, paragraphs, matched };
}

for (const testCase of CASES) {
  test(`案例「${testCase.shortName}」：预期漏项不会被写成已覆盖`, () => {
    const { extracted, matched } = run(testCase);
    assert.equal(extracted.warnings.length, 0, '内置案例不应出现解析警告');
    for (const expected of testCase.expected) {
      const hit = matched.results.find((item) => item.title.includes(expected.titleIncludes));
      assert.ok(hit, `没有找到条款：${expected.titleIncludes}`);
      assert.equal(
        hit.status,
        expected.status,
        `「${expected.titleIncludes}」期望 ${expected.status}，实际 ${hit.status}（${hit.autoReason}）`,
      );
    }
  });

  test(`案例「${testCase.shortName}」：状态与统计自洽`, () => {
    const { matched } = run(testCase);
    const stats = summarize(matched.results);
    assert.equal(stats.total, matched.results.length);
    assert.equal(stats.covered + stats.pending + stats.missing, stats.total);
    assert.equal(stats.total, matched.stats.total);
    for (const result of matched.results) {
      if (result.status === 'covered') {
        assert.ok(result.evidence.length > 0, `已覆盖条款必须有对应段落：${result.title}`);
      }
    }
  });

  test(`案例「${testCase.shortName}」：证据段落 id 都真实存在`, () => {
    const { paragraphs, matched } = run(testCase);
    const ids = new Set(paragraphs.map((paragraph) => paragraph.id));
    for (const result of matched.results) {
      for (const id of result.evidence) {
        assert.ok(ids.has(id), `证据段落不存在：${id}`);
      }
    }
  });
}

test('未完成标记会阻止“结论”被评为已覆盖', () => {
  const clause = {
    id: 'c_1',
    title: '结论',
    quote: '结论：总结研究结论。',
    kind: 'structure',
    concepts: ['conclusion'],
    metric: null,
    marker: '',
  };
  const paragraphs = splitParagraphs('结论\n（暂略，待补充。）');
  const matched = matchClauses([clause], paragraphs, { draftText: '结论\n（暂略，待补充。）' });
  assert.notEqual(matched.results[0].status, 'covered');
});

test('口语化未完成短句不会被判成已覆盖', () => {
  const requirement = '1. 实验目的与原理：复述实验目的。\n2. 误差分析：分析主要误差来源，说明对结果的影响。';
  const draft = '实验目的与原理\n本实验复述了实验目的。\n\n误差分析还没做';
  const extracted = extractClauses(requirement);
  const matched = matchClauses(extracted.clauses, splitParagraphs(draft), { draftText: draft, requirementText: requirement });
  const target = matched.results.find((item) => item.title.includes('误差分析'));
  assert.ok(target, '应拆出误差分析条款');
  assert.equal(target.status, 'pending', `应判待确认，实际 ${target.status}（${target.autoReason}）`);
  assert.match(target.autoReason, /未完成|还没/);
});

test('只有空小节标题时降级为待确认', () => {
  const clause = {
    id: 'c_1',
    title: '误差分析',
    quote: '误差分析：分析主要误差来源。',
    kind: 'content',
    concepts: ['errorAnalysis'],
    metric: null,
    marker: '',
  };
  const draft = '误差分析\n\n结论\n写了一点结论。';
  const matched = matchClauses([clause], splitParagraphs(draft), { draftText: draft });
  assert.equal(matched.results[0].status, 'pending');
  assert.match(matched.results[0].autoReason, /标题|正文/);
});

test('组合要求「结论与展望」只命中一半时是待确认', () => {
  const clause = {
    id: 'c_1',
    title: '结论与展望',
    quote: '结论与展望：总结结论，并提出改进方向。',
    kind: 'structure',
    concepts: ['conclusion', 'outlook'],
    metric: null,
    marker: '',
  };
  const draft = '结论\n本研究得到了一个初步结论。';
  const matched = matchClauses([clause], splitParagraphs(draft), { draftText: draft });
  assert.equal(matched.results[0].status, 'pending');
  assert.match(matched.results[0].autoReason, /展望/);
});

test('组合要求只由同一个标题承接时降级为待确认', () => {
  const clause = {
    id: 'c_1',
    title: '结论与展望',
    quote: '结论与展望：总结结论，并提出改进方向。',
    kind: 'structure',
    concepts: ['conclusion', 'outlook'],
    metric: null,
    marker: '',
  };
  const draft = '五、结论与展望\n\n本研究得到了一个初步结论。';
  const matched = matchClauses([clause], splitParagraphs(draft), { draftText: draft });
  assert.equal(matched.results[0].status, 'pending');
  assert.match(matched.results[0].autoReason, /同一个|分别|正文/);
});

test('字数不足判为暂未见，且说明统计口径', () => {
  const clause = {
    id: 'c_1',
    title: '字数要求',
    quote: '字数不少于 1200 字。',
    kind: 'meta',
    concepts: ['wordCount'],
    metric: { type: 'wordCount', op: 'gte', value: 1200, raw: '不少于 1200 字' },
    marker: '1.',
  };
  const draft = '只有一句话的草稿。';
  const matched = matchClauses([clause], splitParagraphs(draft), { draftText: draft });
  assert.equal(matched.results[0].status, 'missing');
  assert.match(matched.results[0].autoReason, /粗略/);
});

test('格式类要求只给待确认，不假装能从正文判断', () => {
  const clause = {
    id: 'c_1',
    title: '文件命名',
    quote: '文件命名为「学号_姓名.pdf」。',
    kind: 'submission',
    concepts: ['fileName'],
    metric: null,
    marker: '1.',
  };
  const matched = matchClauses([clause], splitParagraphs('任意草稿内容，长度足够。'), { draftText: '任意草稿内容，长度足够。' });
  assert.equal(matched.results[0].status, 'pending');
  assert.equal(matched.results[0].selfCheck, true);
});

test('草稿为空时给出明确警告', () => {
  const clause = { id: 'c_1', title: '摘要', quote: '包含摘要。', kind: 'structure', concepts: ['abstract'], metric: null, marker: '' };
  const matched = matchClauses([clause], [], { draftText: '' });
  assert.equal(matched.warnings[0].code, 'empty-draft');
  assert.equal(matched.results[0].status, 'missing');
});
