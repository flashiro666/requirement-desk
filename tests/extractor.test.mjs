import test from 'node:test';
import assert from 'node:assert/strict';

import { extractClauses, parseMetric, classifyKind } from '../site/assets/js/core/clause-extractor.js';
import { CASES } from '../site/assets/js/data/cases.js';

const lab = CASES.find((item) => item.id === 'lab-report');
const paper = CASES.find((item) => item.id === 'course-paper');
const homework = CASES.find((item) => item.id === 'homework');

test('空要求给出原因和改法，不是空白报错', () => {
  const result = extractClauses('   ');
  assert.equal(result.clauses.length, 0);
  assert.equal(result.warnings[0].code, 'empty-requirement');
  assert.ok(result.warnings[0].reason.length > 4);
  assert.ok(result.warnings[0].fix.length > 4);
});

test('太短的要求提示改法', () => {
  const result = extractClauses('随便写点');
  assert.equal(result.warnings[0].code, 'too-short');
});

test('实验报告要求能拆出内容/格式/提交三组', () => {
  const result = extractClauses(lab.requirement);
  assert.deepEqual(result.groups, ['内容要求', '格式要求', '提交要求']);
  assert.ok(result.clauses.length >= 9);
  assert.ok(result.clauses.some((item) => item.title === '误差分析'));
  assert.ok(result.clauses.some((item) => item.title === '结论与展望'));
  const word = result.clauses.find((item) => item.metric?.type === 'wordCount');
  assert.equal(word.metric.value, 1200);
  assert.equal(word.metric.op, 'gte');
});

test('条款偏移能在原文里切回摘句', () => {
  const result = extractClauses(lab.requirement);
  for (const clause of result.clauses) {
    assert.equal(lab.requirement.slice(clause.start, clause.end), clause.quote);
  }
});

test('课程论文的结构清单拆成独立条款', () => {
  const result = extractClauses(paper.requirement);
  const structureTitles = result.clauses.filter((item) => item.kind === 'structure').map((item) => item.title);
  for (const expected of ['摘要', '关键词', '引言', '文献综述', '研究设计', '结论', '参考文献']) {
    assert.ok(structureTitles.includes(expected), `缺少结构条款：${expected}`);
  }
  const refCount = result.clauses.find((item) => item.metric?.type === 'refCount');
  assert.equal(refCount.metric.value, 8);
  const word = result.clauses.find((item) => item.metric?.type === 'wordCount');
  assert.equal(word.metric.value, 3000);
  assert.equal(word.metric.max, 5000);
});

test('作业通知保留小问题号，跳过“回答以下三个小问”引导语', () => {
  const result = extractClauses(homework.requirement);
  const questions = result.clauses.filter((item) => item.marker);
  assert.ok(questions.length >= 3);
  const third = questions.find((item) => item.marker === '3.');
  assert.ok(third);
  assert.ok(third.quote.includes('优先措施'));
  assert.ok(!result.clauses.some((item) => item.title.includes('回答以下')));
});

test('文档标题不当作条款', () => {
  const result = extractClauses(lab.requirement);
  assert.ok(!result.clauses.some((item) => item.title.includes('实验报告要求')));
});

test('parseMetric 解析常见字数写法', () => {
  assert.equal(parseMetric('字数不少于 1200 字').value, 1200);
  assert.equal(parseMetric('字数 3000–5000 字').max, 5000);
  assert.equal(parseMetric('不超过 800 字').op, 'lte');
  assert.equal(parseMetric('至少 8 篇参考文献').type, 'refCount');
});

test('classifyKind 区分格式、提交与指标', () => {
  assert.equal(classifyKind('文件命名为 学号_姓名.pdf', ['fileName'], null), 'submission');
  assert.equal(classifyKind('用宋体小四排版', ['typography'], null), 'format');
  assert.equal(classifyKind('字数不少于 1200 字', ['wordCount'], { type: 'wordCount' }), 'meta');
});

test('同一行里的两个完整要求会拆成两条', () => {
  const result = extractClauses('1. 字数不少于 600 字。第1问：请用 PEST 分析社区书店的外部环境。');
  assert.ok(result.clauses.length >= 2, `实际只拆出 ${result.clauses.length} 条`);
  assert.ok(result.clauses.some((item) => item.metric?.type === 'wordCount'));
  assert.ok(result.clauses.some((item) => item.title.includes('PEST') || item.quote.includes('PEST')));
});

test('“必答小问：”引导语不会变成条款', () => {
  const result = extractClauses('必答小问：\n1. 请说明社区书店的主要经营问题。');
  assert.ok(!result.clauses.some((item) => item.title.includes('必答小问')));
  assert.ok(result.clauses.some((item) => item.quote.includes('经营问题')));
});
