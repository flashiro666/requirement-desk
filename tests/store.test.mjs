import test from 'node:test';
import assert from 'node:assert/strict';

import {
  __resetForTest,
  loadCase,
  getState,
  runComparison,
  setClauseStatus,
  setManualParagraphs,
  setClauseNote,
  resetClauseToAuto,
  setReviewed,
  confirmAll,
  allReviewed,
  getReviewedResults,
  clearAll,
  setText,
  hasUserAuthoredContent,
  consumePendingScroll,
  clearComparison,
} from '../site/assets/js/state/store.js';
import { buildReportModel } from '../site/assets/js/features/exporter.js';

test.beforeEach(() => {
  __resetForTest();
});

test('loadCase 立即跑完规则对照并选中第一条', () => {
  assert.equal(loadCase('lab-report'), true);
  const state = getState();
  assert.equal(state.caseId, 'lab-report');
  assert.ok(state.results.length >= 9);
  assert.ok(state.paragraphs.length > 0);
  assert.equal(state.ui.leftMode, 'compare');
  assert.equal(state.activeClauseId, state.results[0].id);
  assert.equal(consumePendingScroll(), 'results', '加载案例后应提示界面滚到结果区');
  assert.equal(consumePendingScroll(), null, '滚动意图只消费一次');
});

test('修改已核对条款会发出重新确认提示', () => {
  loadCase('homework');
  const target = getState().results.find((item) => item.title.includes('PEST'));
  assert.ok(target);
  setReviewed(target.id, true);

  const events = [];
  const previousWindow = globalThis.window;
  globalThis.window = { dispatchEvent: (event) => events.push(event.type) };
  try {
    setClauseStatus(target.id, 'pending');
  } finally {
    globalThis.window = previousWindow;
  }
  assert.deepEqual(events, ['requirement-desk:review-reset']);
  assert.equal(target.reviewed, false);
});

test('未知案例不改变状态', () => {
  assert.equal(loadCase('nope'), false);
  assert.equal(getState().results.length, 0);
});

test('示例原样加载不算用户内容，编辑后才需要覆盖确认', () => {
  assert.equal(hasUserAuthoredContent(), false);
  loadCase('lab-report');
  assert.equal(hasUserAuthoredContent(), false, '未编辑的示例可以被另一个示例替换');
  setText('draft', `${getState().draftText}\n补一句。`);
  assert.equal(hasUserAuthoredContent(), true, '编辑过的示例不能再被静默覆盖');
  loadCase('homework');
  assert.equal(hasUserAuthoredContent(), false, '换示例后应回到演示状态');
  setText('requirement', '自己粘贴的要求');
  assert.equal(hasUserAuthoredContent(), true);
  clearAll();
  assert.equal(hasUserAuthoredContent(), false);
});

test('修改状态、手选段落、确认后导出结果与界面一致', () => {
  loadCase('homework');
  const missing = getState().results.find((item) => item.title.includes('优先措施'));
  assert.equal(missing.status, 'missing');
  const paragraph = getState().paragraphs.find((item) => item.text.includes('本题暂未作答'));
  assert.ok(paragraph, '草稿里应有可手选的段落（第 3 问）');

  setClauseStatus(missing.id, 'covered');
  setManualParagraphs(missing.id, [paragraph.id]);
  assert.equal(missing.status, 'covered');
  assert.equal(missing.reviewed, false, '改动后必须重新确认');

  setClauseNote(missing.id, '老师课上说这题要单独成段');
  setReviewed(missing.id, true);
  assert.equal(missing.note, '老师课上说这题要单独成段');
  assert.equal(missing.reviewed, true);

  const reviewed = getReviewedResults();
  assert.ok(reviewed.some((item) => item.id === missing.id));

  const model = buildReportModel({
    results: getState().results,
    paragraphs: getState().paragraphs,
    assignmentTitle: getState().assignmentTitle,
  });
  const exported = model.groups.flatMap((group) => group.items).find((item) => item.id === missing.id);
  assert.ok(exported, '确认后的条款应出现在导出模型里');
  assert.equal(exported.status, 'covered');
  assert.equal(exported.note, '老师课上说这题要单独成段');
});

test('全部确认后 allReviewed 为真；重新对照会清空确认', () => {
  loadCase('course-paper');
  confirmAll();
  assert.equal(allReviewed(), true);
  runComparison({ source: 'rerun' });
  assert.equal(allReviewed(), false);
  assert.equal(getState().results.every((item) => !item.reviewed), true);
});

test('resetClauseToAuto 恢复规则判断', () => {
  loadCase('lab-report');
  const clause = getState().results.find((item) => item.title.includes('误差分析'));
  setClauseStatus(clause.id, 'pending');
  resetClauseToAuto(clause.id);
  assert.equal(clause.status, 'missing');
  assert.equal(clause.statusSource, 'auto');
  assert.equal(clause.reviewed, false);
});

test('编辑文本只标 dirty，不立即重算', () => {
  loadCase('lab-report');
  const before = getState().results.length;
  setText('draft', `${getState().draftText}\n\n补充一段。`);
  assert.equal(getState().dirty, true);
  assert.equal(getState().results.length, before);

  const target = getState().results[0];
  setClauseStatus(target.id, 'pending');
  assert.equal(getState().dirty, true, '改状态不能清掉“文本已改”的提醒');
});

test('整体替换文本后旧对照结果被清空', () => {
  loadCase('lab-report');
  assert.ok(getState().results.length > 0);
  setText('draft', '全新的草稿。');
  clearComparison();
  assert.equal(getState().results.length, 0);
  assert.equal(getState().stats.total, 0);
  assert.equal(getState().dirty, true);
});

test('clearAll 清空内容与判断', () => {
  loadCase('lab-report');
  clearAll();
  assert.equal(getState().results.length, 0);
  assert.equal(getState().requirementText, '');
  assert.equal(getState().draftText, '');
});
