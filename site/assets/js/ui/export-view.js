/**
 * export-view.js — 对照清单预览页
 *
 * 清单直接展示当前规则判断（未核对的条目标注“未核对”），不要求先逐条勾选。
 * 打印走浏览器的 print.css，下载由 exporter 生成自包含文件。
 */

import { el, setHtml } from './dom.js';
import { navigate } from './nav.js';
import { showToast } from './toast.js';
import { getState } from '../state/store.js';
import {
  buildReportModel,
  reportToMarkdown,
  reportToStandaloneHtml,
  renderReportHtml,
  reportFileName,
  downloadText,
} from '../features/exporter.js';

function sourceLabel(state) {
  if (state.caseId) return '内置虚构示例';
  if (state.lastSource === 'file') return '本地文件（只在浏览器读取）';
  if (state.lastSource === 'restored') return '浏览器中恢复的内容';
  return '手动粘贴';
}

function buildModel() {
  const state = getState();
  return buildReportModel({
    results: state.results,
    paragraphs: state.paragraphs,
    assignmentTitle: state.assignmentTitle,
    sourceLabel: sourceLabel(state),
    generatedAt: state.generatedAt ? new Date(state.generatedAt) : new Date(),
    modelAssisted: state.modelAssisted,
    modelNotice: state.modelNotice,
  });
}

function emptyReport() {
  return el('div', { class: 'empty-state' },
    el('h3', { text: '还没有可看的清单' }),
    el('p', { text: '先放入要求和作业，点一次对照，缺什么会直接列出来。' }),
    el('div', { class: 'row' },
      el('button', {
        type: 'button',
        class: 'btn btn-primary',
        text: '回到对照台',
        on: { click: () => navigate('app') },
      }),
    ),
  );
}

function download(model, kind) {
  if (kind === 'md') {
    downloadText(reportFileName(model, 'md'), reportToMarkdown(model), 'text/markdown;charset=utf-8');
    showToast('清单已开始下载。', 'success');
    return;
  }
  downloadText(reportFileName(model, 'html'), reportToStandaloneHtml(model), 'text/html;charset=utf-8');
  showToast('HTML 清单已开始下载，可单独打开或打印。', 'success');
}

export function renderExportView(root) {
  root.replaceChildren();
  const state = getState();
  const model = buildModel();

  if (!model.total) {
    root.appendChild(el('div', { class: 'page export-page' },
      el('div', { class: 'export-head' },
        el('div', {},
          el('h1', { class: 'export-title', text: '对照清单' }),
          el('p', { class: 'export-sub', text: '缺什么、哪条需要确认，都在这一页。' }),
        ),
        el('div', { class: 'export-toolbar' },
          el('button', {
            type: 'button',
            class: 'btn btn-small',
            text: '← 返回对照台',
            on: { click: () => navigate('app') },
          }),
        ),
      ),
      emptyReport(),
    ));
    return;
  }

  const preview = el('div', { class: 'report-preview' });
  setHtml(preview, renderReportHtml(model));

  const toolbar = el('div', { class: 'export-toolbar' },
    el('button', {
      type: 'button',
      class: 'btn btn-small',
      text: '← 返回对照台',
      on: { click: () => navigate('app') },
    }),
    el('button', {
      type: 'button',
      class: 'btn btn-small',
      text: '打印 / 另存为 PDF',
      on: { click: () => window.print() },
    }),
    el('button', {
      type: 'button',
      class: 'btn btn-small',
      text: '下载 Markdown',
      on: { click: () => download(model, 'md') },
    }),
    el('button', {
      type: 'button',
      class: 'btn btn-small btn-primary',
      text: '下载 HTML',
      title: '自包含单文件，可离线打开或打印',
      on: { click: () => download(model, 'html') },
    }),
  );

  const page = el('div', { class: 'page export-page' },
    el('div', { class: 'export-head' },
      el('div', { class: 'export-head-main' },
        el('h1', { class: 'export-title', text: '对照清单' }),
      ),
      toolbar,
    ),
    el('div', { class: 'export-meta-line' },
      el('span', { text: `共 ${model.total} 条 · 你标记已核对 ${model.reviewedCount} 条` }),
      el('span', { class: 'text-danger', text: `可能缺项 ${model.stats.missing}` }),
      el('span', { class: 'text-warning', text: `待确认 ${model.stats.pending}` }),
      el('span', { class: 'text-success', text: `可能已覆盖 ${model.stats.covered}` }),
      el('span', { class: 'muted', text: `提交前自查 ${model.stats.selfCheck}` }),
    ),
    el('div', { class: 'report-preview-wrap' },
      preview,
    ),
  );
  root.appendChild(page);
}
