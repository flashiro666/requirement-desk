import test from 'node:test';
import assert from 'node:assert/strict';

import { extractClauses, parseMetric, classifyKind } from '../site/assets/js/core/clause-extractor.js';
import { matchClauses } from '../site/assets/js/core/matcher.js';
import { splitParagraphs } from '../site/assets/js/core/text.js';
import { findConceptIds } from '../site/assets/js/data/lexicon.js';

function run(requirement, draft) {
  const extracted = extractClauses(requirement);
  const paragraphs = splitParagraphs(draft);
  const matched = matchClauses(extracted.clauses, paragraphs, { draftText: draft, requirementText: requirement });
  return { extracted, paragraphs, matched, results: matched.results };
}

test('页码、幻灯片标记、教务处抬头、权重行都当成噪声', () => {
  const requirement = [
    '— 1 —',
    '【第 2 张幻灯片】',
    'XX 大学教务处',
    '第 1 页 共 3 页',
    '报告须包含摘要和结论，字数不少于 800 字。',
    '分析深度 40%',
    '内容 40%，结构 30%，语言 20%，格式 10%。',
  ].join('\n');
  const { extracted } = run(requirement, '');
  for (const clause of extracted.clauses) {
    assert.doesNotMatch(clause.quote, /教务处|幻灯片|分析深度|内容 40%|第 1 页/);
  }
  assert.ok(extracted.clauses.some((item) => item.quote.includes('摘要和结论')));
});

test('PDF 断行：行尾“不少于”会接回下一行，偏移仍能切回原文', () => {
  const requirement = '正文字数不少于\n8000 字，参考文献不少于 15 篇。';
  const { extracted } = run(requirement, '');
  assert.equal(extracted.clauses.length, 2);
  const [word, ref] = extracted.clauses;
  assert.equal(word.metric.type, 'wordCount');
  assert.equal(word.metric.value, 8000);
  assert.equal(ref.metric.type, 'refCount');
  assert.equal(ref.metric.value, 15);
  for (const clause of extracted.clauses) {
    assert.equal(requirement.slice(clause.start, clause.end), clause.quote);
  }
});

test('“字数 2000 左右”按模糊口径，不按“不少于”判死', () => {
  const metric = parseMetric('字数2000左右');
  assert.equal(metric.op, 'approx');
  assert.equal(metric.value, 2000);
  const metric2 = parseMetric('正文约 1500 字');
  assert.equal(metric2.op, 'approx');
});

test('英文 rubric 的字数与文献数量也能解析', () => {
  const range = parseMetric('Length: 1500–2000 words');
  assert.equal(range.op, 'between');
  assert.equal(range.value, 1500);
  assert.equal(range.max, 2000);
  const refs = parseMetric('Must include at least 3 peer-reviewed sources');
  assert.equal(refs.type, 'refCount');
  assert.equal(refs.value, 3);
});

test('“摘要（200 字左右）”只统计摘要小节，不拿全文凑数', () => {
  const requirement = '摘要（200 字左右）';
  const abstract = '本文研究了社交媒体营销对大学生消费决策的影响。'.repeat(9);
  const draft = `摘要\n${abstract}\n\n关键词\n社交媒体；消费决策\n\n正文\n${'研究方法与数据分析。'.repeat(60)}`;
  const { results } = run(requirement, draft);
  const clause = results.find((item) => item.metric?.type === 'wordCount');
  assert.ok(clause);
  assert.match(clause.autoReason, /摘要/);
  assert.equal(clause.status, 'covered');
});

test('带编号的小节标题与条款同名时算对应（PPT 条目）', () => {
  const requirement = '市场规模分析';
  const draft = '一、市场规模分析\n2024 年销量达到 1286 万辆，同比增长 35%。';
  const { results } = run(requirement, draft);
  assert.equal(results[0].status, 'covered');
});

test('外文文献单独计数：只有中文条目时判不足', () => {
  const requirement = '其中外文文献不少于 3 篇';
  const draft = '参考文献\n\n张三. 市场营销研究[J]. 管理世界, 2020.\n李四. 消费者行为[M]. 北京: 高等教育出版社, 2019.\n王五. 社交媒体研究[J]. 新闻界, 2021.';
  const { results } = run(requirement, draft);
  assert.equal(results[0].autoDetail.foreign, true);
  assert.equal(results[0].status, 'missing');
  assert.match(results[0].autoReason, /英文文献/);
});

test('“不得…”类要求找不到对应表述时只给待确认', () => {
  const requirement = '不得使用 AI 直接生成全文。';
  const draft = '本文讨论了社区书店的经营问题。';
  const { results } = run(requirement, draft);
  assert.equal(results[0].status, 'pending');
  assert.match(results[0].autoReason, /限制类要求/);
});

test('中文数字编号的独立要求不会被当分组标题整条丢掉', () => {
  const requirement = '二、字数不少于 3000 字\n三、提交 PDF 格式文件';
  const { extracted, results } = run(requirement, '研究内容。'.repeat(700));
  assert.deepEqual(extracted.groups, []);
  const word = extracted.clauses.find((item) => item.metric?.type === 'wordCount');
  assert.ok(word, '字数条款不应被丢掉');
  assert.equal(word.metric.value, 3000);
  assert.ok(results.some((item) => item.kind === 'submission'));
});

test('“包括/如下”后的编号列表不会被断行合并吞进上一条', () => {
  const requirement = '需要提交的材料包括\n1. 论文正文\n2. 查重报告';
  const { extracted } = run(requirement, '');
  assert.equal(extracted.clauses.length, 2);
  assert.ok(!extracted.clauses.some((item) => item.quote.includes('包括\n1.')));
  for (const clause of extracted.clauses) {
    assert.equal(requirement.slice(clause.start, clause.end), clause.quote);
  }
});

test('“不含参考文献”是字数口径，不拆成独立条款', () => {
  const requirement = '字数不少于 3000 字，不含参考文献。';
  const { extracted, results } = run(requirement, '研究内容。'.repeat(900));
  assert.equal(extracted.clauses.length, 1);
  assert.ok(!extracted.clauses.some((item) => item.quote.startsWith('不含')));
  assert.equal(results[0].metric.type, 'wordCount');
  assert.equal(results[0].status, 'covered');
});

test('限定了小节但草稿没有该小节时，字数不拿全文顶替', () => {
  const requirement = '结论部分不少于 500 字。';
  const draft = '本文先是介绍背景，再说明方法。'.repeat(60);
  const { results } = run(requirement, draft);
  assert.equal(results[0].status, 'pending');
  assert.match(results[0].autoReason, /没找到对应小节|不能拿全文顶替/);
});

test('“讨论/总结 + 宾语”是内容要求，不按小节标题判 missing', () => {
  const text = '讨论实验结果与理论值的偏差';
  const kind = classifyKind(text, findConceptIds(text), null);
  assert.equal(kind, 'content');
  const { results } = run(text, '实验测得产率为 78%，理论计算值为 85%，偏差主要来自读数误差。');
  assert.ok(!/对应小节|小节标题/.test(results[0].autoReason), '不应再按缺少小节标题来判');
});

test('“字数 20 分”是评分权重，不解析成字数指标', () => {
  assert.equal(parseMetric('字数 20 分'), null);
  const { extracted } = run('字数 20 分，格式 10 分。', '');
  assert.equal(extracted.clauses.length, 0);
});

test('只有同名标题、没有正文时，兜底最多待确认', () => {
  const requirement = '市场规模分析';
  const draft = '市场规模分析（数据来源：国家统计局，2024 年）';
  const { results } = run(requirement, draft);
  assert.equal(results[0].status, 'pending');
});

test('无空行的参考文献条目逐条计数，不会归零', () => {
  const requirement = '参考文献不少于 5 篇';
  const draft = [
    '参考文献',
    '张三. 研究一[J]. 管理世界, 2020.',
    '李四. 研究二[M]. 北京: 高等教育出版社, 2019.',
    '王五. 研究三[J]. 新闻界, 2021.',
    '赵六. 研究四[D]. 清华大学, 2018.',
    '钱七. 研究五[J]. 经济研究, 2022.',
    '孙八. 研究六[J]. 社会学研究, 2023.',
  ].join('\n');
  const { results } = run(requirement, draft);
  assert.equal(results[0].autoDetail.refCount, 6);
  assert.equal(results[0].status, 'covered');
});

test('PEST 不会命中 pesticide 的词内片段', () => {
  const requirement = 'PEST 分析';
  const draft = 'pesticide 残留检测\n\n检测结果见附录。';
  const { results } = run(requirement, draft);
  assert.notEqual(results[0].status, 'covered');
});

test('评分权重片段被丢弃，但同一行的字数指标保留', () => {
  const requirement = '内容 40%，结构 30%，字数 2000 左右。';
  const { extracted } = run(requirement, '研究内容。'.repeat(500));
  assert.equal(extracted.clauses.length, 1);
  assert.equal(extracted.clauses[0].metric.op, 'approx');
  assert.equal(extracted.clauses[0].metric.value, 2000);
  assert.ok(!extracted.clauses.some((item) => item.quote.includes('40%')));
});