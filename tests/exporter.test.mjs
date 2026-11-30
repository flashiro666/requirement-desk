import test from 'node:test';
import assert from 'node:assert/strict';

import { buildReportModel, reportToMarkdown, reportToStandaloneHtml, reportFileName } from '../site/assets/js/features/exporter.js';

const paragraphs = [
  { id: 'p_1', text: '摘要\n本文研究了一个问题。', isHeading: true },
  { id: 'p_2', text: '结论\n得到初步结论。', isHeading: true },
];

function makeResults() {
  return [
    {
      id: 'c_1', title: '误差分析', kind: 'content', status: 'missing', statusLabel: '',
      quote: '误差分析：分析误差来源。', autoReason: '草稿中暂未见误差分析。', reason: '',
      note: '老师课上强调过', evidence: [], evidenceDetails: [], manualParagraphIds: [], reviewed: true, statusSource: 'auto',
    },
    {
      id: 'c_2', title: '结论', kind: 'structure', status: 'covered',
      quote: '结论：总结研究结论。', autoReason: '草稿中有结论小节。', reason: '',
      note: '', evidence: ['p_2'], evidenceDetails: [], manualParagraphIds: [], reviewed: true, statusSource: 'auto',
    },
    {
      id: 'c_3', title: '未核对条款', kind: 'content', status: 'pending',
      quote: '某条要求。', autoReason: '', reason: '', note: '',
      evidence: [], evidenceDetails: [], manualParagraphIds: [], reviewed: false, statusSource: 'auto',
    },
  ];
}

test('导出模型默认包含全部判断，未核对的条目标注出来', () => {
  const model = buildReportModel({
    results: makeResults(),
    paragraphs,
    assignmentTitle: '实验报告',
    generatedAt: new Date('2026-11-26T10:00:00'),
  });
  assert.equal(model.total, 3);
  assert.equal(model.reviewedCount, 2);
  assert.equal(model.unreviewedCount, 1);
  assert.equal(model.groups.find((group) => group.key === 'missing').items.length, 1);
  assert.equal(model.groups.find((group) => group.key === 'covered').items.length, 1);
  const unmarked = model.groups.find((group) => group.key === 'pending').items[0];
  assert.equal(unmarked.title, '未核对条款');
  assert.equal(unmarked.reviewed, false);
});

test('提交前自查单独成组，不混入内容统计', () => {
  const results = makeResults();
  results.push({
    id: 'c_4', title: '文件命名', kind: 'submission', status: 'pending',
    quote: '文件命名为「学号_姓名.pdf」。', autoReason: '命名无法从正文判断。', reason: '', note: '',
    evidence: [], evidenceDetails: [], manualParagraphIds: [], reviewed: false, statusSource: 'auto', selfCheck: true,
  });
  const model = buildReportModel({ results, paragraphs, assignmentTitle: '实验报告' });
  const selfcheck = model.groups.find((group) => group.key === 'selfcheck');
  assert.equal(selfcheck.items.length, 1);
  assert.equal(model.stats.selfCheck, 1);
  assert.equal(model.stats.pending, 1, '自查项不应计入内容条款的待确认');
});

test('Markdown 含免责声明、状态与缺项', () => {
  const model = buildReportModel({ results: makeResults(), paragraphs, assignmentTitle: '实验报告' });
  const markdown = reportToMarkdown(model);
  assert.match(markdown, /不是评分，也不是代写/);
  assert.match(markdown, /可能缺项/);
  assert.match(markdown, /误差分析/);
  assert.match(markdown, /共 3 条，其中 2 条你标记为已核对/);
  assert.match(markdown, /未核对/);
  assert.doesNotMatch(markdown, /未纳入/);
});

test('单文件 HTML 转义用户内容并自带免责声明', () => {
  const results = makeResults();
  results[0].title = '<script>alert(1)</script>';
  const model = buildReportModel({ results, paragraphs, assignmentTitle: '实验报告' });
  const html = reportToStandaloneHtml(model);
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.match(html, /不是评分，也不是代写/);
});

test('下载文件名安全且带时间戳', () => {
  const model = buildReportModel({
    results: makeResults(),
    paragraphs,
    assignmentTitle: '实验/报告 <草稿>',
    generatedAt: new Date('2026-11-26T10:05:00'),
  });
  const name = reportFileName(model, 'md');
  assert.match(name, /^实验-报告-草稿-要求对照-\d{8}-\d{4}\.md$/);
});

test('文件名去掉间隔号与多余空白', () => {
  const model = buildReportModel({
    results: makeResults(),
    paragraphs,
    assignmentTitle: '实验报告 · EDTA 滴定法',
    generatedAt: new Date('2026-11-26T10:05:00'),
  });
  const name = reportFileName(model, 'md');
  assert.ok(!name.includes('·'), `文件名仍含间隔号：${name}`);
  assert.ok(!/\s/.test(name), `文件名仍含空白：${name}`);
});

test('Markdown 中的备注不会破坏报告结构', () => {
  const results = makeResults();
  results[0].note = '第一行\n## 伪标题 | 表格';
  const model = buildReportModel({ results, paragraphs, assignmentTitle: '实验报告' });
  const markdown = reportToMarkdown(model);
  assert.ok(!markdown.includes('\n## 伪标题'), '备注不应制造新标题');
  assert.match(markdown, /备注：第一行 ## 伪标题 \\\| 表格/);
});
