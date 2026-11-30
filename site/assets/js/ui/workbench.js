/**
 * workbench.js — 工作台：双栏编辑 + 条款对照 + 逐条核对
 *
 * 交互原则：
 * - 输入文本时不重绘（避免丢焦点），只在点“开始对照”后重算；
 * - 状态变化会重绘，但文本仍来自 store，不会丢；
 * - 所有自动判断都写成“可能/暂未见/待确认”，并提供原文与段落定位。
 */

import { el, statusLabel } from './dom.js';
import { navigate } from './nav.js';
import { showToast } from './toast.js';
import { openDialog } from './dialog.js';
import {
  openManualClauseDialog,
  openParagraphPicker,
  openExplanationWhy,
  openModelDialog,
  openModelProposals,
} from './dialogs.js';
import { CASES } from '../data/cases.js';
import {
  getState,
  loadCase,
  runComparison,
  setText,
  clearText,
  setPaneMode,
  setActiveClause,
  setClauseStatus,
  setClauseNote,
  setReviewed,
  resetClauseToAuto,
  loadSettings,
  clearStoredData,
  applyModelSuggestions,
  hasUserAuthoredContent,
  consumePendingScroll,
  clearComparison,
} from '../state/store.js';
import { isModelConfigured, suggestParagraphs, suggestClauses } from '../features/model-assist.js';
import { readTextFile, ACCEPT_ATTR } from '../features/file-import.js';
import { describeConversion } from '../features/file-convert.js';
import {
  buildReportModel,
  reportToMarkdown,
  reportFileName,
  downloadText,
} from '../features/exporter.js';
import { summarize } from '../core/matcher.js';

/** 格式/提交这类无法从正文判断的条款单独成组，不混进内容判定。 */
function splitResults(results = []) {
  const main = [];
  const self = [];
  for (const result of results) (result.selfCheck ? self : main).push(result);
  return { main, self };
}

const KIND_LABELS = {
  structure: '结构',
  content: '内容',
  format: '格式',
  submission: '提交',
  question: '问题',
  meta: '指标',
};

const FILTERS = [
  { id: 'all', label: '全部条款', short: '全部' },
  { id: 'missing', label: '可能缺项', short: '缺项' },
  { id: 'pending', label: '待确认', short: '待确认' },
  { id: 'covered', label: '可能已覆盖', short: '已覆盖' },
];

let currentFilter = 'all';
let modelBusy = false;
let revealNextResults = false;
let selfCheckOpen = false;

function stateLabel(status) {
  return statusLabel(status);
}

function preferredScrollBehavior() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

/* ---------- 顶部：标题与工具栏 ---------- */

/** 覆盖已有文字前先确认，避免示例/文件把手上内容直接冲掉。 */
function confirmOverwrite({ title, message, confirmLabel, onConfirm }) {
  openDialog({
    title,
    body: el('div', { class: 'stack' }, el('p', { text: message })),
    actions: [
      { label: '取消', variant: 'quiet' },
      { label: confirmLabel, variant: 'primary', onClick: onConfirm },
    ],
  });
}

function loadSample(caseId, message) {
  const apply = () => {
    loadCase(caseId);
    showToast(message, 'success');
  };
  if (!hasUserAuthoredContent()) {
    apply();
    return;
  }
  confirmOverwrite({
    title: '载入示例会覆盖当前内容',
    message: '已有的要求和草稿会被示例替换（已核对的判断也会一起清掉）。需要保留的话请先导出报告。',
    confirmLabel: '覆盖并载入',
    onConfirm: apply,
  });
}

function caseSelect() {
  const select = el('select', { class: 'select select-small', 'aria-label': '载入内置案例' },
    el('option', { value: '', text: '载入示例…' }),
    CASES.map((item) => el('option', { value: item.id, text: item.name })),
  );
  select.addEventListener('change', () => {
    if (!select.value) return;
    const caseId = select.value;
    select.value = '';
    loadSample(caseId, '示例已填入，并完成了一次规则对照。');
  });
  return select;
}

function startButton() {
  return el('button', {
    type: 'button',
    class: 'btn btn-primary',
    text: '开始对照',
    on: { click: startComparison },
  });
}

function toolbar() {
  const state = getState();
  return el('div', { class: 'wb-toolbar' },
    el('div', { class: 'wb-toolbar-left' },
      caseSelect(),
      startButton(),
      el('button', {
        type: 'button',
        class: 'btn btn-quiet',
        text: '手动添加条款',
        on: { click: () => openManualClauseDialog() },
      }),
    ),
    el('div', { class: 'wb-toolbar-right' },
      el('span', { class: 'wb-save-hint', id: 'dirty-hint', hidden: !state.dirty },
        '已修改，重新对照后生效',
      ),
      el('span', { class: 'muted small', text: '自动保存' }),
    ),
  );
}

/* ---------- 统计条 ---------- */

function collectReportModel() {
  const state = getState();
  return buildReportModel({
    results: state.results,
    paragraphs: state.paragraphs,
    assignmentTitle: state.assignmentTitle,
    sourceLabel: state.caseId ? '内置虚构示例' : '本浏览器内对照',
    generatedAt: state.generatedAt ? new Date(state.generatedAt) : new Date(),
    modelAssisted: state.modelAssisted,
    modelNotice: state.modelNotice,
  });
}

/** 主操作：直接下载当前判断，不要求先逐条勾选。 */
function downloadChecklist() {
  const state = getState();
  if (!state.results.length) {
    showToast('还没有对照结果。先点「开始对照」。', 'warning');
    return;
  }
  if (state.dirty) {
    showToast('文字在上次对照后改过，先点「开始对照」重新判断，再下载清单。', 'warning', 5000);
    return;
  }
  const model = collectReportModel();
  downloadText(reportFileName(model, 'md'), reportToMarkdown(model), 'text/markdown;charset=utf-8');
  showToast('缺项清单已开始下载；未核对的条目会标注「未核对」。', 'success', 4200);
}

function statsBar() {
  const state = getState();
  const { main: mainResults, self: selfResults } = splitResults(state.results);
  const mainStats = summarize(mainResults);
  const hasResults = state.results.length > 0;
  const items = [
    ['内容条款', mainStats.total, 'is-total'],
    ['可能缺项', mainStats.missing, 'is-missing'],
    ['待确认', mainStats.pending, 'is-pending'],
    ['可能已覆盖', mainStats.covered, 'is-covered'],
  ];
  return el('div', { class: `wb-stats ${hasResults ? 'has-results' : ''}` },
    items.map(([label, value, tone]) => el('div', { class: `wb-stat ${tone}` },
      el('span', { class: 'wb-stat-value', text: String(value) }),
      el('span', { class: 'wb-stat-label', text: label }),
    )),
    state.metrics?.wordCount
      ? el('div', { class: 'wb-stat is-spacer' },
        el('span', { class: 'muted small', text: `草稿约 ${state.metrics.wordCount} 字 · 参考文献约 ${state.metrics.refCount} 条${selfResults.length ? ` · 另有 ${selfResults.length} 条提交前自查` : ''}` }),
      )
      : null,
    hasResults
      ? el('button', {
        type: 'button',
        class: 'btn btn-small wb-stat-cta btn-primary',
        on: { click: downloadChecklist },
      },
      el('span', { class: 'cta-long', text: '下载缺项清单' }),
      el('span', { class: 'cta-short', text: '下载' }))
      : el('span', { class: 'muted small', style: { marginLeft: 'auto' }, text: '对照后下载清单' }),
  );
}

/* ---------- 结论 ---------- */

/** 页面上最该先看到的答案：到底缺什么。 */
function verdictBlock() {
  const state = getState();
  if (!state.results.length) return null;
  const { main, self } = splitResults(state.results);
  const stats = summarize(main);
  const missing = main.filter((result) => result.status === 'missing');
  const pending = main.filter((result) => result.status === 'pending');
  const caveats = main.filter((result) => result.status === 'covered' && result.caveat);

  let title = '要求都找到了对应内容';
  if (missing.length) title = `可能漏了 ${missing.length} 条`;
  else if (pending.length) title = `有 ${pending.length} 条需要你确认`;
  const listed = missing.length ? missing : pending;
  const detail = listed.map((result) => result.title).join('、');

  const notes = [];
  if (caveats.length) {
    notes.push(`${caveats.length} 条基本覆盖但缺细节：${caveats.map((result) => `${result.title}（${result.caveat}）`).join('、')}`);
  }
  if (missing.length && stats.pending) notes.push(`另有 ${stats.pending} 条待确认`);
  if (self.length) notes.push(`${self.length} 条提交前自查`);

  return el('div', { class: `verdict ${missing.length ? 'has-missing' : 'is-clear'}` },
    el('div', { class: 'verdict-main' },
      el('h2', { class: 'verdict-title', text: title }),
      detail ? el('p', { class: 'verdict-detail', text: detail }) : null,
      notes.map((text) => el('p', { class: 'verdict-note', text })),
    ),
    el('div', { class: 'verdict-actions' },
      el('button', {
        type: 'button',
        class: 'btn btn-primary',
        on: { click: downloadChecklist },
      }, '下载缺项清单'),
      missing.length
        ? el('button', {
          type: 'button',
          class: 'btn btn-quiet',
          on: {
            click: () => {
              currentFilter = 'missing';
              rerender();
              document.querySelector('.results-panel')?.scrollIntoView({ block: 'start' });
            },
          },
        }, '只看缺项')
        : null,
      el('button', {
        type: 'button',
        class: 'btn btn-link btn-small',
        on: { click: () => navigate('export') },
      }, '预览清单'),
    ),
  );
}

/* ---------- 双栏 ---------- */

function paneTabs(side, activeMode) {
  const options = side === 'left'
    ? [['edit', '编辑要求'], ['compare', '查看原文']]
    : [['edit', '编辑草稿'], ['compare', '查看段落']];
  return el('div', { class: 'pane-tabs', role: 'tablist' },
    options.map(([mode, label]) => el('button', {
      type: 'button',
      class: `pane-tab ${activeMode === mode ? 'is-active' : ''}`,
      role: 'tab',
      'aria-selected': String(activeMode === mode),
      text: label,
      on: { click: () => setPaneMode(side, mode) },
    })),
  );
}

function importButton(side, label = '打开文件') {
  return el('button', {
    type: 'button',
    class: 'btn btn-tiny',
    text: label,
    title: '支持 DOCX / PDF / PPTX / XLSX / TXT / MD / CSV / HTML',
    on: {
      click: () => {
        const input = el('input', { type: 'file', accept: ACCEPT_ATTR, hidden: true });
        document.body.appendChild(input);
        input.addEventListener('cancel', () => input.remove());
        input.addEventListener('change', async () => {
          const file = input.files?.[0];
          if (!file) {
            input.remove();
            return;
          }
          try {
            showToast(`正在读取「${file.name}」…`, 'info', 2200);
            let lastPageShown = 0;
            const result = await readTextFile(file, {
              onProgress: (progress) => {
                if (progress?.phase === 'pdf' && progress.current - lastPageShown >= 10) {
                  lastPageShown = progress.current;
                  showToast(progress.message, 'info', 1600);
                }
              },
            });
            const which = side === 'left' ? 'requirement' : 'draft';
            const apply = () => {
              setText(which, result.text);
              // 旧条款偏移/段落索引已不适用于新文本，清掉旧判断，等用户重新开始对照。
              clearComparison();
              setPaneMode(side, 'edit');
              const summary = describeConversion(result);
              showToast(`已读入「${result.name}」：${summary}。点「开始对照」继续。`, 'success', 4200);
              if (result.warnings?.length) {
                showToast(result.warnings.join(' '), 'warning', 5200);
              }
            };
            const state = getState();
            const current = side === 'left' ? state.requirementText : state.draftText;
            if (current.trim()) {
              confirmOverwrite({
                title: '替换这一栏的现有文字',
                message: `「${file.name}」的内容会替换${side === 'left' ? '「作业要求」' : '「我的草稿」'}里的现有文字（已核对的判断会一起清掉，需要保留请先导出报告）。`,
                confirmLabel: '覆盖并读入',
                onConfirm: apply,
              });
            } else {
              apply();
            }
          } catch (error) {
            showToast(error.message || '读取失败，请换一个文件，或直接粘贴文字。', 'warning', 5200);
          } finally {
            input.remove();
          }
        });
        input.click();
      },
    },
  });
}

function clearPaneButton(side) {
  const label = side === 'left' ? '清空要求' : '清空草稿';
  return el('button', {
    type: 'button',
    class: 'btn btn-tiny btn-quiet',
    text: label,
    on: {
      click: () => {
        const confirm = el('div', { class: 'stack' },
          el('p', { text: `确定清空${side === 'left' ? '「作业要求」' : '「我的草稿」'}里的内容吗？只影响当前浏览器里的内容。` }),
        );
        openDialog({
          title: label,
          body: confirm,
          actions: [
            { label: '取消', variant: 'quiet' },
            {
              label: '确认清空',
              variant: 'danger',
              onClick: () => {
                clearText(side === 'left' ? 'requirement' : 'draft');
                showToast('已清空。', 'success');
              },
            },
          ],
        });
      },
    },
  });
}

function paneHead(side, title, hint, activeMode) {
  return el('div', { class: 'pane-head' },
    el('div', { class: 'pane-head-main' },
      el('h2', { class: 'pane-title', text: title }),
      el('span', { class: 'pane-hint', text: hint }),
    ),
    el('div', { class: 'pane-tools' },
      paneTabs(side, activeMode),
      importButton(side),
      clearPaneButton(side),
    ),
  );
}

function requirementDoc() {
  const state = getState();
  const text = state.requirementText;
  const doc = el('div', { class: 'pane-doc doc-text', id: 'requirement-doc' });
  const clauses = (state.extracted?.clauses || [])
    .filter((clause) => clause.start >= 0 && clause.end <= text.length && clause.end > clause.start)
    .sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const clause of clauses) {
    if (clause.start < cursor) continue;
    if (clause.start > cursor) doc.appendChild(document.createTextNode(text.slice(cursor, clause.start)));
    const active = clause.id === state.activeClauseId;
    doc.appendChild(el('span', {
      class: `clause-mark ${active ? 'is-active' : ''}`,
      dataset: { clauseId: clause.id },
      title: clause.title,
      text: text.slice(clause.start, clause.end),
    }));
    cursor = clause.end;
  }
  if (cursor < text.length) doc.appendChild(document.createTextNode(text.slice(cursor)));
  if (!clauses.length) {
    doc.appendChild(document.createTextNode(text || '还没有要求原文。'));
  }
  doc.addEventListener('click', (event) => {
    const mark = event.target.closest('[data-clause-id]');
    if (mark) {
      setActiveClause(mark.dataset.clauseId);
      requestAnimationFrame(() => {
        const card = document.querySelector(`[data-result-id="${mark.dataset.clauseId}"]`);
        card?.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'center' });
      });
    }
  });
  return doc;
}

function activeResult() {
  const state = getState();
  return state.results.find((result) => result.id === state.activeClauseId) || null;
}

function draftParagraphs() {
  const state = getState();
  const active = activeResult();
  const evidence = new Set(active?.evidence || []);
  const manual = new Set(active?.manualParagraphIds || []);
  const model = new Set(active?.modelParagraphIds || []);
  const list = el('div', { class: 'pane-doc doc-text paragraph-doc', id: 'draft-paragraphs' });
  if (!state.paragraphs.length) {
    list.appendChild(el('p', { class: 'muted', text: '还没有草稿段落。切到「编辑草稿」粘贴内容。' }));
    return list;
  }
  for (const paragraph of state.paragraphs) {
    const classes = ['paragraph'];
    if (paragraph.isHeading) classes.push('is-heading');
    if (evidence.has(paragraph.id)) classes.push('is-evidence');
    if (manual.has(paragraph.id)) classes.push('is-manual');
    if (model.has(paragraph.id)) classes.push('is-model-suggestion');
    if (active && active.evidence?.[0] === paragraph.id) classes.push('is-active-evidence');
    list.appendChild(el('p', {
      class: classes.join(' '),
      dataset: { paraId: paragraph.id },
      'data-para-index': String(paragraph.index),
    },
      el('span', { class: 'para-gutter', text: `¶${paragraph.index + 1}` }),
      el('span', { class: 'para-text', text: paragraph.text }),
    ));
  }
  return list;
}

function paneTextarea({ id, side, value, placeholder, hint }) {
  const textarea = el('textarea', {
    class: 'pane-textarea',
    id,
    placeholder,
    spellcheck: 'false',
    value,
  });
  const counter = el('span', { class: 'muted small', text: `${value.length} 字符` });
  textarea.addEventListener('input', () => {
    setText(side === 'left' ? 'requirement' : 'draft', textarea.value);
    counter.textContent = `${textarea.value.length} 字符`;
    const dirtyHint = document.getElementById('dirty-hint');
    if (dirtyHint) dirtyHint.hidden = false;
  });
  return el('div', { class: 'pane-edit' },
    textarea,
    el('div', { class: 'pane-foot' },
      el('span', { class: 'muted small', text: hint }),
      counter,
    ),
  );
}

function pane(side) {
  const state = getState();
  const isLeft = side === 'left';
  const mode = isLeft ? state.ui.leftMode : state.ui.rightMode;
  const hasText = isLeft ? Boolean(state.requirementText.trim()) : Boolean(state.draftText.trim());

  let body;
  if (mode === 'compare' && (isLeft ? state.extracted : state.paragraphs.length)) {
    body = isLeft ? requirementDoc() : draftParagraphs();
  } else {
    body = isLeft
      ? paneTextarea({
        id: 'requirement-input',
        side,
        value: state.requirementText,
        placeholder: '粘贴任务通知或评分标准。也可以直接打开本地文件。',
        hint: '本地处理 · 未上传',
      })
      : paneTextarea({
        id: 'draft-input',
        side,
        value: state.draftText,
        placeholder: '粘贴你的草稿。没写完也可以。',
        hint: '本地处理 · 未上传',
      });
  }

  return el('section', { class: `pane pane-${side}` },
    paneHead(
      side,
      isLeft ? '作业要求 / 评分标准' : '我的草稿',
      isLeft ? (hasText ? '每一句要求都可以成为一条可核对条款' : '先放要求，再开始对照') : (hasText ? '对照时按段落定位' : '粘贴草稿，或载入示例'),
      mode,
    ),
    el('div', { class: 'pane-body' }, body),
  );
}

/* ---------- 结果区 ---------- */

function filterChips() {
  const state = getState();
  const { main } = splitResults(state.results);
  const count = (id) => {
    if (id === 'all') return main.length;
    return main.filter((result) => result.status === id).length;
  };
  return el('div', { class: 'filter-chips', role: 'group', 'aria-label': '筛选条款' },
    FILTERS.map((filter) => el('button', {
      type: 'button',
      class: `chip ${currentFilter === filter.id ? 'is-active' : ''}`,
      'aria-pressed': String(currentFilter === filter.id),
      dataset: { filter: filter.id },
      on: {
        click: () => {
          currentFilter = filter.id;
          rerender();
        },
      },
    },
    el('span', { class: 'chip-full', text: `${filter.label} ` }),
    el('span', { class: 'chip-short', text: `${filter.short} ` }),
    el('span', { class: 'chip-count', text: String(count(filter.id)) }))),
  );
}

function warningsBlock() {
  const state = getState();
  if (!state.warnings.length) return null;
  return el('div', { class: 'stack-sm warnings' },
    state.warnings.map((warning) => el('div', { class: 'alert alert-warning', dataset: { warning: warning.code } },
      el('div', { class: 'alert-body' },
        el('strong', { class: 'alert-title', text: warning.title }),
        el('span', { text: `${warning.reason} ${warning.fix || ''}` }),
        warning.code === 'no-clause' || warning.code === 'too-short'
          ? el('button', {
            type: 'button',
            class: 'btn btn-tiny',
            style: { marginLeft: '8px' },
            text: '手动添加条款',
            on: { click: () => openManualClauseDialog() },
          })
          : null,
      ),
    )),
  );
}

function evidenceBlock(result) {
  const state = getState();
  const details = result.evidenceDetails || [];
  const paragraphIndex = (paragraphId) => {
    const paragraph = state.paragraphs.find((item) => item.id === paragraphId);
    return paragraph ? paragraph.index + 1 : '?';
  };
  const blocks = [];
  if (details.length) {
    blocks.push(el('ul', { class: 'evidence-list' },
      details.map((detail) => el('li', { class: `evidence-item ${result.manualParagraphIds?.includes(detail.paragraphId) ? 'is-manual' : ''}` },
        el('button', {
          type: 'button',
          class: 'btn btn-link evidence-locate',
          dataset: { action: 'locate-paragraph', para: detail.paragraphId },
          text: `¶${paragraphIndex(detail.paragraphId)} 定位段落`,
        }),
        el('span', { class: 'evidence-snippet', text: detail.snippet || '' }),
        result.manualParagraphIds?.includes(detail.paragraphId)
          ? el('span', { class: 'badge-soft', text: '手动指定' })
          : null,
      )),
    ));
  } else {
    blocks.push(el('p', { class: 'muted small', text: '暂未找到对应段落；如果草稿换了说法，可以手动指定。' }));
  }
  if (result.modelParagraphIds?.length) {
    blocks.push(el('div', { class: 'model-suggestion' },
      el('span', { class: 'badge-soft badge-auto', text: '模型候选（未确认）' }),
      el('span', { class: 'small', text: result.modelReason || '模型建议的候选段落，请自行判断。' }),
      el('div', { class: 'row' },
        result.modelParagraphIds.map((paragraphId) => {
          const paragraph = getState().paragraphs.find((item) => item.id === paragraphId);
          return el('button', {
            type: 'button',
            class: 'btn btn-tiny',
            dataset: { action: 'locate-paragraph', para: paragraphId },
            text: `¶${paragraph ? paragraph.index + 1 : '?'} 查看`,
          });
        }),
      ),
    ));
  }
  return el('div', { class: 'result-evidence' },
    el('h4', { class: 'result-subhead', text: '草稿里的对应段落' }),
    ...blocks,
  );
}

function statusButtons(result) {
  const labels = { covered: '可能已覆盖', pending: '待确认', missing: '暂未见' };
  return el('div', { class: 'status-switch', role: 'group', 'aria-label': '修改这条的状态' },
    ['covered', 'pending', 'missing'].map((status) => el('button', {
      type: 'button',
      class: `btn btn-small status-btn is-${status} ${result.status === status ? 'is-active' : ''}`,
      'aria-pressed': String(result.status === status),
      dataset: { action: 'status', status },
      text: labels[status],
    })),
  );
}

function resultCard(result, index) {
  const state = getState();
  const active = state.activeClauseId === result.id;
  const classes = ['result-card', `is-${result.status}`];
  if (active) classes.push('is-active');
  if (!result.reviewed) classes.push('unreviewed');

  return el('article', {
    class: classes.join(' '),
    dataset: { resultId: result.id },
    'aria-label': `条款 ${index + 1}：${result.title}`,
  },
    el('div', { class: 'result-head' },
      el('span', { class: 'result-index', text: `#${String(index + 1).padStart(2, '0')}` }),
      result.kind ? el('span', { class: 'kind-badge', text: KIND_LABELS[result.kind] || result.kind }) : null,
      el('span', { class: `status-pill is-${result.status}`, text: stateLabel(result.status) }),
      result.caveat && result.status === 'covered'
        ? el('span', { class: 'badge-soft badge-caveat', text: result.caveat })
        : null,
      result.statusSource === 'manual' ? el('span', { class: 'badge-soft', text: '手动修改' }) : null,
      result.isManualClause ? el('span', { class: 'badge-soft', text: '手动添加' }) : null,
      result.modelParagraphIds?.length ? el('span', { class: 'badge-soft', text: '有模型候选' }) : null,
      el('span', { class: 'result-head-spacer' }),
      el('button', {
        type: 'button',
        class: 'btn btn-link btn-tiny',
        dataset: { action: 'why' },
        text: '为什么这样判断',
      }),
    ),
    el('h3', { class: 'result-title', text: result.title }),
    el('div', { class: 'result-quote' },
      el('span', { class: 'quote-label', text: '要求原文' }),
      el('span', { class: 'result-quote-text', text: `“${result.quote}”` }),
      el('button', {
        type: 'button',
        class: 'btn btn-link btn-tiny',
        dataset: { action: 'locate-clause' },
        text: '定位原文',
      }),
    ),
    el('p', { class: 'result-reason', text: result.reason || result.autoReason || '' }),
    result.selfCheck
      ? el('p', { class: 'pane-help', text: '无法从正文判断，提交前请自行检查。' })
      : null,
    evidenceBlock(result),
    el('div', { class: 'result-controls' },
      statusButtons(result),
      el('label', { class: 'review-toggle' },
        el('input', {
          type: 'checkbox',
          checked: Boolean(result.reviewed),
          dataset: { action: 'review' },
        }),
        el('span', { text: '这条我确认过' }),
      ),
      el('button', {
        type: 'button',
        class: 'btn btn-small btn-quiet',
        dataset: { action: 'pick-paragraph' },
        text: '选择对应段落',
      }),
      el('button', {
        type: 'button',
        class: 'btn btn-small btn-quiet',
        dataset: { action: 'reset-auto' },
        text: '恢复规则判断',
      }),
    ),
    el('details', { class: 'note-fold', open: Boolean(result.note) },
      el('summary', { class: 'note-summary', text: result.note ? '备注（会写进报告）' : '添加备注' }),
      el('label', { class: 'note-editor-label' },
        el('span', { class: 'small muted', text: '只存在本地，会写进报告。' }),
        el('textarea', {
          class: 'note-editor',
          rows: 3,
          maxlength: 500,
          placeholder: '例如：误差分析放在数据处理小节里了，待补公式。',
          dataset: { action: 'note' },
          value: result.note || '',
        }),
      ),
    ),
    );
}

function visibleResults() {
  const state = getState();
  if (currentFilter === 'all') return state.results;
  return state.results.filter((result) => result.status === currentFilter);
}

function resultsEmpty() {
  const state = getState();
  const hasRequirement = Boolean(state.requirementText.trim());
  const hasDraft = Boolean(state.draftText.trim());
  if (!hasRequirement && !hasDraft) {
    return el('div', { class: 'empty-state' },
      el('h3', { text: '还没有可对照的内容' }),
      el('p', { text: '加载示例，或粘贴要求和草稿。' }),
      el('div', { class: 'row' },
        el('button', {
          type: 'button',
          class: 'btn btn-primary',
          text: '加载示例',
          on: {
            click: () => loadSample('lab-report', '示例已填入，点「开始对照」即可。'),
          },
        }),
        el('button', {
          type: 'button',
          class: 'btn',
          text: '粘贴我的要求',
          on: {
            click: () => {
              setPaneMode('left', 'edit');
              document.getElementById('requirement-input')?.focus();
            },
          },
        }),
      ),
    );
  }
  if (hasRequirement && !hasDraft) {
    return el('div', { class: 'empty-state' },
      el('h3', { text: '作业草稿还没放进来' }),
      el('p', { text: '把作业粘贴到「我的草稿」，或用示例体验。' }),
      el('div', { class: 'row' },
        startButton(),
        el('button', {
          type: 'button',
          class: 'btn',
          text: '加载示例草稿',
          on: { click: () => loadSample('lab-report', '示例已载入，点「开始对照」即可。') },
        }),
      ),
    );
  }
  return el('div', { class: 'empty-state' },
    el('h3', { text: '还没有对照结果' }),
    el('p', { text: '要求和作业放好后，点一次「开始对照」，缺什么会直接列出来。' }),
    el('div', { class: 'row' }, startButton()),
  );
}

function resultsPanel() {
  const state = getState();
  const visible = visibleResults();
  const { main, self } = splitResults(visible);
  const reveal = revealNextResults;
  revealNextResults = false;

  const selfBlock = self.length
    ? el('details', {
      class: 'selfcheck-group',
      open: selfCheckOpen || self.some((result) => result.reviewed),
      on: {
        toggle: (event) => {
          selfCheckOpen = event.currentTarget.open;
        },
      },
    },
      el('summary', { class: 'selfcheck-summary' },
        el('span', { class: 'selfcheck-title', text: `提交前自查 · ${self.length} 条` }),
        el('span', { class: 'selfcheck-hint', text: '字体、命名、截止时间这类要求无法从正文判断，提交前自己核对' }),
      ),
      el('div', { class: 'result-list' },
        self.map((result) => resultCard(result, state.results.indexOf(result)))),
    )
    : null;

  let listContent;
  if (!state.results.length) {
    listContent = resultsEmpty();
  } else if (visible.length) {
    listContent = el('div', {},
      main.length
        ? el('div', { class: 'result-list', id: 'result-list' },
          main.map((result) => resultCard(result, state.results.indexOf(result))))
        : null,
      selfBlock,
    );
  } else {
    listContent = el('div', { class: 'empty-state empty-state-small' },
      el('p', { text: '这个筛选下没有条款。' }),
      el('button', {
        type: 'button',
        class: 'btn btn-small',
        text: '看全部条款',
        on: {
          click: () => {
            currentFilter = 'all';
            rerender();
          },
        },
      }));
  }

  return el('section', { class: `results-panel ${reveal ? 'is-fresh' : ''}`, id: 'results-panel' },
    el('div', { class: 'results-head' },
      el('h2', { class: 'results-title', text: '对照结果' }),
    ),
    state.modelNotice ? el('div', { class: 'alert alert-info' },
      el('div', { class: 'alert-body' },
        el('strong', { class: 'alert-title', text: '模型辅助说明' }),
        el('span', { text: state.modelNotice }),
      ),
    ) : null,
    warningsBlock(),
    verdictBlock(),
    state.results.length ? filterChips() : null,
    listContent,
  );
}

/* ---------- 侧栏 ---------- */

function sideStats() {
  const state = getState();
  const { main, self } = splitResults(state.results);
  const stats = summarize(main);
  return el('div', { class: 'side-card' },
    el('h3', { class: 'side-title', text: '统计' }),
    state.results.length
      ? el('ul', { class: 'stat-list' },
        el('li', {}, el('span', { text: '内容条款' }), el('strong', { text: String(stats.total) })),
        el('li', {}, el('span', { text: '可能缺项' }), el('strong', { class: 'text-danger', text: String(stats.missing) })),
        el('li', {}, el('span', { text: '待确认' }), el('strong', { text: String(stats.pending) })),
        el('li', {}, el('span', { text: '可能已覆盖' }), el('strong', { text: String(stats.covered) })),
        el('li', {}, el('span', { text: '尚未核对' }), el('strong', { text: String(stats.unreviewed) })),
        self.length
          ? el('li', {}, el('span', { text: '提交前自查' }), el('strong', { text: String(self.length) }))
          : null,
      )
      : el('p', { class: 'muted small', text: '对照后显示条款统计。' }),
  );
}

function sideLocal() {
  return el('div', { class: 'side-card' },
    el('h3', { class: 'side-title', text: '本地保存' }),
    el('p', { class: 'small muted', text: '只存在这个浏览器。' }),
    el('button', {
      type: 'button',
      class: 'btn btn-small btn-quiet',
      text: '清除本地数据',
      on: {
        click: () => {
          openDialog({
            title: '清除本地数据',
            body: el('p', { text: '会删除当前浏览器里保存的要求、草稿、对照结果和模型设置。此操作不可撤销。' }),
            actions: [
              { label: '取消', variant: 'quiet' },
              {
                label: '确认清除',
                variant: 'danger',
                onClick: () => {
                  clearStoredData();
                  showToast('本地数据已清除。', 'success');
                  navigate('home');
                },
              },
            ],
          });
        },
      },
    }),
  );
}

function sideModel() {
  const settings = loadSettings();
  const configured = isModelConfigured(settings);
  const state = getState();
  return el('div', { class: 'side-card' },
    el('h3', { class: 'side-title', text: '模型辅助' }),
    el('div', { class: `model-status ${configured ? 'is-on' : ''}` },
      el('span', { class: 'dot' }),
      el('span', { text: configured ? `已配置：${settings.model}` : '未配置' }),
    ),
    configured
      ? el('p', { class: 'small muted', text: '只给候选，需你确认。' })
      : null,
    el('div', { class: 'side-actions' },
      configured
        ? el('button', {
          type: 'button',
          class: 'btn btn-small',
          text: '找候选段落',
          disabled: modelBusy || !state.results.length || !state.paragraphs.length,
          on: { click: (event) => modelParagraphs(event.currentTarget) },
        })
        : el('button', {
          type: 'button',
          class: 'btn btn-small',
          text: '配置模型',
          on: { click: () => openModelDialog() },
        }),
      configured
        ? el('button', {
          type: 'button',
          class: 'btn btn-small btn-quiet',
          text: '提议条款',
          disabled: modelBusy || !state.requirementText.trim(),
          on: { click: (event) => modelClauses(event.currentTarget) },
        })
        : null,
      configured
        ? el('button', {
          type: 'button',
          class: 'btn btn-small btn-quiet',
          text: '模型设置',
          on: { click: () => openModelDialog() },
        })
        : null,
    ),
  );
}

function sidePanel() {
  return el('aside', { class: 'side-panel' },
    sideStats(),
    sideModel(),
    sideLocal(),
  );
}

/* ---------- 模型动作 ---------- */

async function modelParagraphs(button) {
  const settings = loadSettings();
  if (!isModelConfigured(settings)) {
    openModelDialog();
    return;
  }
  const state = getState();
  if (!state.results.length) {
    showToast('先做一次规则对照，再让模型找候选段落。', 'warning');
    return;
  }
  const targets = state.results.filter((result) => result.status !== 'covered').slice(0, 30);
  if (!targets.length) {
    showToast('当前条款都已“可能覆盖”，没有需要模型找的项。', 'info');
    return;
  }
  modelBusy = true;
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = '查询中…';
  const pendingCount = state.results.filter((result) => result.status !== 'covered').length;
  const limited = state.paragraphs.length > 24 || pendingCount > 30;
  try {
    const suggestions = await suggestParagraphs({
      settings,
      clauses: targets,
      paragraphs: state.paragraphs,
      requirementText: state.requirementText,
    });
    const count = applyModelSuggestions(
      suggestions,
      '模型只提供了候选段落；状态仍按规则结果显示，请你逐条确认。',
    );
    showToast(count
      ? `模型为 ${count} 条找到了候选段落，已标为“模型候选”，请自行判断。${limited ? '草稿或条款较长，只发送了前面一部分。' : ''}`
      : '模型没有给出可采信的候选段落，已保留规则结果。',
    count ? 'success' : 'info');
  } catch (error) {
    showToast(error?.message || '模型调用失败，已保留规则结果。', 'warning');
  } finally {
    modelBusy = false;
    if (button.isConnected) {
      button.disabled = false;
      button.textContent = originalText;
    }
    rerender();
  }
}

async function modelClauses(button) {
  const settings = loadSettings();
  if (!isModelConfigured(settings)) {
    openModelDialog();
    return;
  }
  const state = getState();
  if (!state.requirementText.trim()) {
    showToast('「作业要求」里还没有原文。', 'warning');
    return;
  }
  if (state.results.length) {
    showToast('规则已经拆出了条款；模型提议会追加在现有结果后面，仍需逐条核对。', 'info');
  }
  modelBusy = true;
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = '查询中…';
  try {
    const proposals = await suggestClauses({ settings, requirementText: state.requirementText });
    if (state.requirementText.length > 6000) {
      showToast('要求较长，模型只看到前 6000 字。', 'info', 5000);
    }
    openModelProposals(proposals);
  } catch (error) {
    showToast(error?.message || '模型调用失败，已保留规则结果。', 'warning');
  } finally {
    modelBusy = false;
    if (button.isConnected) {
      button.disabled = false;
      button.textContent = originalText;
    }
  }
}

/* ---------- 交互 ---------- */

function startComparison() {
  const state = getState();
  if (!state.requirementText.trim()) {
    showToast('「作业要求」还是空的。先粘贴要求，或点「加载示例」。', 'warning');
    setPaneMode('left', 'edit');
    setTimeout(() => document.getElementById('requirement-input')?.focus(), 0);
    return;
  }
  if (!state.draftText.trim()) {
    showToast('「我的草稿」还是空的。规则需要草稿才能对照段落。', 'warning');
    setPaneMode('right', 'edit');
    setTimeout(() => document.getElementById('draft-input')?.focus(), 0);
    return;
  }
  revealNextResults = true;
  const matched = runComparison();
  if (matched.stats.total) {
    showToast(`对照完成：内容条款 ${matched.stats.total} 条，可能缺项 ${matched.stats.missing} 条、待确认 ${matched.stats.pending} 条。缺什么见下方结论。`, 'success');
  } else {
    showToast('没能从要求里拆出条款。可以手动添加条款，或把要求写得更具体后重试。', 'warning');
  }
  requestAnimationFrame(() => document.querySelector('.results-panel')?.scrollIntoView({ block: 'start' }));
}

function bindResultList(list) {
  list.addEventListener('click', (event) => {
    const actionEl = event.target.closest('[data-action]');
    const card = event.target.closest('[data-result-id]');
    const id = card?.dataset.resultId;
    if (!card || !id) return;
    const action = actionEl?.dataset.action;

    if (!action) {
      setActiveClause(id);
      return;
    }
    if (action === 'status') {
      const result = getState().results.find((item) => item.id === id);
      setClauseStatus(id, actionEl.dataset.status);
      if (actionEl.dataset.status === 'covered' && result && !result.evidence.length && !result.manualParagraphIds.length) {
        showToast('已改为“可能已覆盖”。建议同时点「选择对应段落」，让报告能指到你写的位置。', 'info');
      }
      return;
    }
    if (action === 'pick-paragraph') {
      openParagraphPicker(id);
      return;
    }
    if (action === 'locate-paragraph') {
      locateParagraph(actionEl.dataset.para);
      return;
    }
    if (action === 'locate-clause') {
      setActiveClause(id);
      setPaneMode('left', 'compare');
      requestAnimationFrame(() => {
        document.querySelector('.clause-mark.is-active')?.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'center' });
      });
      return;
    }
    if (action === 'why') {
      const result = getState().results.find((item) => item.id === id);
      if (result) openExplanationWhy(result);
      return;
    }
    if (action === 'reset-auto') {
      resetClauseToAuto(id);
      showToast('已恢复为规则自动判断，仍需重新核对。', 'success');
    }
  });

  list.addEventListener('change', (event) => {
    const checkbox = event.target.closest('input[data-action="review"]');
    if (!checkbox) return;
    const id = checkbox.closest('[data-result-id]')?.dataset.resultId;
    if (!id) return;
    setReviewed(id, checkbox.checked);
    showToast(checkbox.checked ? '已标记为已核对：清单里会注明你确认过这条。' : '已取消标记。', 'success');
  });

  list.addEventListener('input', (event) => {
    const textarea = event.target.closest('textarea[data-action="note"]');
    if (!textarea) return;
    const id = textarea.closest('[data-result-id]')?.dataset.resultId;
    if (id) setClauseNote(id, textarea.value);
  });
}

function locateParagraph(paragraphId) {
  if (!paragraphId) return;
  const state = getState();
  if (state.ui.rightMode !== 'compare') {
    setPaneMode('right', 'compare');
    setTimeout(() => locateParagraph(paragraphId), 30);
    return;
  }
  const node = document.querySelector(`[data-para-id="${paragraphId}"]`);
  if (!node) {
    showToast('在当前的草稿段落里没有找到这一段，可能草稿已经改过。重新对照后再试。', 'warning');
    return;
  }
  node.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'center' });
  node.classList.add('is-target');
  setTimeout(() => node.classList.remove('is-target'), 2200);
}

/* ---------- 渲染 ---------- */

let previousScroll = 0;

function rerender() {
  const view = document.getElementById('view');
  if (!view) return;
  renderWorkbench(view);
}

export function renderWorkbench(root) {
  previousScroll = window.scrollY;

  const state = getState();
  const page = el('div', { class: `page workbench ${state.results.length ? 'has-results' : ''}`.trim() },
    el('div', { class: 'wb-head' },
      el('div', { class: 'wb-head-main' },
        el('h1', { class: 'wb-title', text: '要求对照台' }),
        state.assignmentTitle
          ? el('div', { class: 'wb-meta' },
            el('span', { class: 'wb-meta-label', text: '当前作业' }),
            el('span', { class: 'wb-meta-name', text: state.assignmentTitle }),
            state.caseId ? el('span', { class: 'badge-soft', text: '虚构示例' }) : null,
          )
          : null,
      ),
      toolbar(),
    ),
    statsBar(),
    el('div', { class: 'workspace' },
      pane('left'),
      pane('right'),
    ),
    el('div', { class: 'wb-body' },
      resultsPanel(),
      sidePanel(),
    ),
    el('p', { class: 'page-footnote muted small', text: '对照提示，不是评分，也不代写。' }),
  );

  root.replaceChildren(page);
  // 事件委托挂在结果面板上：内容条款和「提交前自查」分组里的卡片都要能操作
  const panelNode = document.getElementById('results-panel');
  if (panelNode) bindResultList(panelNode);
  const pending = consumePendingScroll();
  if (pending === 'results') {
    // 首屏渲染完成后再滚动，等布局稳定，避免落在半路。
    requestAnimationFrame(() => {
      document.getElementById('results-panel')?.scrollIntoView({ behavior: 'auto', block: 'start' });
    });
  } else {
    window.scrollTo(0, previousScroll);
  }
}
