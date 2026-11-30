/**
 * exporter.js — 清单模型与 Markdown / HTML 生成（纯函数）
 *
 * 默认导出全部对照结果：规则判断本身就是要看的答案，不要求用户先逐条勾选。
 * 用户勾过的条款会标注“已核对”，提交前自查类单独成组。
 * 报告页首页尾都写明：这是对照提示，不是评分，也不是代写。
 */

import { escapeHtml, formatDateTime, fileTimestamp } from '../core/text.js';
import { STATUS_LABELS } from '../core/matcher.js';

export const DISCLAIMER = '这是对照提示，不是评分，也不是代写。请以老师的要求和自己的判断为准。';
export const DATA_NOTE = '本报告在你的浏览器里生成，作业内容没有上传到任何服务器。';

const GROUP_DEFS = [
  { key: 'missing', title: '可能缺项', hint: '草稿里暂未找到对应内容，建议优先补上或确认是否换了说法。' },
  { key: 'pending', title: '待确认的项', hint: '规则只找到部分线索，或对应段落可能还没写完。' },
  { key: 'covered', title: '可能已覆盖', hint: '草稿里找到了对应内容；这是“可能”，仍建议你最后扫一眼。' },
  { key: 'selfcheck', title: '提交前自查', hint: '命名、格式、截止时间这类要求从正文判断不了，提交前自己核对。' },
];

const KIND_LABELS = {
  structure: '结构',
  content: '内容',
  format: '格式',
  submission: '提交',
  question: '问题',
  meta: '指标',
};

function safeText(value = '') {
  return String(value ?? '').replace(/\s+\n/g, '\n').trim();
}

/** 段落查找：优先手动指定，其次规则命中的 id。 */
function evidenceFor(result, paragraphs = []) {
  const byId = new Map(paragraphs.map((paragraph) => [paragraph.id, paragraph]));
  const ids = result.manualParagraphIds?.length ? result.manualParagraphIds : result.evidence || [];
  return ids.map((id) => {
    const paragraph = byId.get(id);
    const detail = result.evidenceDetails?.find((item) => item.paragraphId === id);
    return {
      paragraphId: id,
      text: safeText(paragraph?.text ?? detail?.snippet ?? ''),
      isHeading: Boolean(paragraph?.isHeading),
    };
  }).filter((item) => item.text);
}

/**
 * 生成导出模型。
 * @param {object} options
 * @param {Array} options.results store 里的结果
 * @param {Array} options.paragraphs 草稿段落，用于取对应段落原文
 */
export function buildReportModel({
  results = [],
  paragraphs = [],
  assignmentTitle = '',
  sourceLabel = '',
  generatedAt = new Date(),
  modelAssisted = false,
  modelNotice = '',
  includeUnreviewed = true,
} = {}) {
  const included = includeUnreviewed ? results : results.filter((result) => result.reviewed);
  const content = included.filter((result) => !result.selfCheck);
  const groups = GROUP_DEFS.map((def) => ({
    ...def,
    items: included
      .filter((result) => (def.key === 'selfcheck' ? result.selfCheck : !result.selfCheck && result.status === def.key))
      .map((result) => ({
        id: result.id,
        title: safeText(result.title),
        status: result.status,
        statusLabel: STATUS_LABELS[result.status] || result.status,
        kindLabel: KIND_LABELS[result.kind] || '',
        quote: safeText(result.quote),
        reason: safeText(result.reason || result.autoReason || ''),
        note: safeText(result.note || ''),
        manual: result.statusSource === 'manual',
        reviewed: Boolean(result.reviewed),
        selfCheck: Boolean(result.selfCheck),
        caveat: safeText(result.caveat || ''),
        evidence: evidenceFor(result, paragraphs),
      })),
  }));

  const total = included.length;
  const reviewedCount = included.filter((result) => result.reviewed).length;
  return {
    title: '作业要求对照清单',
    assignmentTitle: safeText(assignmentTitle) || '（未命名作业）',
    sourceLabel: safeText(sourceLabel),
    generatedAt: generatedAt instanceof Date ? generatedAt : new Date(generatedAt),
    generatedAtText: formatDateTime(generatedAt),
    disclaimer: DISCLAIMER,
    dataNote: DATA_NOTE,
    modelAssisted: Boolean(modelAssisted),
    modelNotice: safeText(modelNotice),
    total,
    reviewedCount,
    unreviewedCount: total - reviewedCount,
    groups,
    stats: {
      missing: content.filter((result) => result.status === 'missing').length,
      pending: content.filter((result) => result.status === 'pending').length,
      covered: content.filter((result) => result.status === 'covered').length,
      selfCheck: included.filter((result) => result.selfCheck).length,
    },
  };
}

/** 把用户文本安全地放进 Markdown 单行里，避免备注/标题破坏报告结构。 */
function mdInline(value = '') {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/^([#>*+-])/, '\\$1');
}

function itemToMarkdown(item, index) {
  const lines = [];
  const marks = [item.statusLabel];
  if (item.caveat) marks.push(item.caveat);
  if (!item.reviewed) marks.push('未核对');
  lines.push(`### ${index + 1}. ${mdInline(item.title)}（${marks.join(' · ')}）`);
  lines.push('');
  lines.push(`- 要求原文：“${mdInline(item.quote)}”`);
  if (item.evidence.length) {
    const snippets = item.evidence.map((evidence) => `“${mdInline(evidence.text)}”`).join('；');
    lines.push(`- 草稿对应段落：${snippets}`);
  } else {
    lines.push('- 草稿对应段落：暂未找到（或尚未指定）');
  }
  if (item.reason) lines.push(`- 判断依据：${mdInline(item.reason)}`);
  if (item.note) lines.push(`- 备注：${mdInline(item.note)}`);
  lines.push('');
  return lines.join('\n');
}

/** Markdown 报告。 */
export function reportToMarkdown(model) {
  const lines = [];
  lines.push(`# ${model.title}`);
  lines.push('');
  lines.push(`- 作业：${mdInline(model.assignmentTitle)}`);
  lines.push(`- 生成时间：${model.generatedAtText}`);
  lines.push(`- 共 ${model.total} 条，其中 ${model.reviewedCount} 条你标记为已核对；未标记的条目标注“未核对”。`);
  if (model.sourceLabel) lines.push(`- 来源：${model.sourceLabel}`);
  if (model.modelAssisted) lines.push('- 模型辅助：本次对照使用了可选模型辅助，结果仍由你逐条确认。');
  lines.push('');
  lines.push(`> ${model.disclaimer}`);
  lines.push('');
  lines.push('## 概览');
  lines.push('');
  lines.push(`- 可能缺项：${model.stats.missing} 条`);
  lines.push(`- 待确认：${model.stats.pending} 条`);
  lines.push(`- 可能已覆盖：${model.stats.covered} 条`);
  lines.push(`- 提交前自查：${model.stats.selfCheck} 条`);
  lines.push('');

  for (const group of model.groups) {
    lines.push(`## ${group.title}（${group.items.length} 条）`);
    lines.push('');
    lines.push(`> ${group.hint}`);
    lines.push('');
    if (!group.items.length) {
      lines.push('暂无。');
      lines.push('');
      continue;
    }
    group.items.forEach((item, index) => {
      lines.push(itemToMarkdown(item, index));
    });
  }

  lines.push('---');
  lines.push('');
  lines.push(`> ${model.disclaimer}`);
  lines.push('');
  lines.push(`> ${model.dataNote}`);
  if (model.modelAssisted && model.modelNotice) {
    lines.push('');
    lines.push(`> 模型说明：${model.modelNotice}`);
  }
  lines.push('');
  return lines.join('\n');
}

const REPORT_FONT_UI = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
const REPORT_FONT_DOC = '"Songti SC", "STSong", "SimSun", Georgia, serif';

const REPORT_CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; padding: 32px 20px 56px; background: #f6f9fc; color: #0a2540; font: 15px/1.75 ${REPORT_FONT_UI}; }
.report { max-width: 820px; margin: 0 auto; background: #fff; border: 1px solid #e3e8ee; border-radius: 10px; padding: 36px 40px 44px; box-shadow: 0 1px 2px rgba(10, 37, 64, 0.04); font-family: ${REPORT_FONT_DOC}; }
h1 { font-size: 26px; margin: 0 0 6px; letter-spacing: 0.01em; }
h2 { font-size: 18px; margin: 30px 0 8px; padding-left: 10px; border-left: 3px solid #cfd7e0; }
section.missing h2 { border-left-color: #b42318; }
section.pending h2 { border-left-color: #9a6700; }
section.covered h2 { border-left-color: #0b7a54; }
section.selfcheck h2 { border-left-color: #697386; }
h3 { font-size: 15px; margin: 19px 0 6px; }
.meta { color: #697386; font-size: 13px; margin: 0 0 18px; font-family: ${REPORT_FONT_UI}; }
.disclaimer { background: #f7f9fc; border: 1px solid #e3e8ee; border-left: 3px solid #635bff; color: #425466; border-radius: 4px; padding: 10px 14px; font-size: 13.5px; margin: 14px 0 20px; font-family: ${REPORT_FONT_UI}; }
.overview { display: flex; gap: 8px; flex-wrap: wrap; margin: 16px 0 8px; }
.chip { border: 0; border-radius: 4px; padding: 3px 9px; font-size: 12px; background: #eef2f6; color: #425466; font-family: ${REPORT_FONT_UI}; }
.chip.missing { background: #fdf1f0; color: #b42318; }
.chip.pending { background: #fff7e6; color: #9a6700; }
.chip.covered { background: #e9f7f1; color: #0b7a54; }
.group-hint { color: #697386; font-size: 13px; margin: 0 0 10px; font-family: ${REPORT_FONT_UI}; }
.item { border: 1px solid #e3e8ee; border-radius: 8px; padding: 14px 16px; margin: 0 0 12px; background: #f7f9fc; }
.item h3 { margin: 0 0 8px; display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.badge { font-size: 11px; border-radius: 4px; padding: 1px 7px; font-weight: 500; background: #eef2f6; color: #425466; font-family: ${REPORT_FONT_UI}; }
.badge.missing { background: #fdf1f0; color: #b42318; }
.badge.pending { background: #fff7e6; color: #9a6700; }
.badge.covered { background: #e9f7f1; color: #0b7a54; }
.kind { color: #697386; font-size: 11.5px; font-family: ${REPORT_FONT_UI}; }
dl { margin: 0; display: grid; grid-template-columns: 92px 1fr; gap: 4px 10px; font-size: 14px; }
dt { color: #697386; }
dd { margin: 0; }
blockquote { margin: 4px 0; padding: 6px 12px; background: #fff; border-left: 3px solid #cfd7e0; color: #425466; border-radius: 0 4px 4px 0; }
.empty { color: #697386; font-style: italic; }
footer { margin-top: 34px; padding-top: 14px; border-top: 1px dashed #e3e8ee; color: #697386; font-size: 12.5px; font-family: ${REPORT_FONT_UI}; }
@media print {
  body { background: #fff; padding: 0; }
  .report { box-shadow: none; border: none; border-radius: 0; padding: 0; max-width: none; }
  .item { break-inside: avoid; }
  h2 { break-after: avoid; }
}
`;

/** 报告正文片段（导出页和下载 HTML 共用）。 */
export function renderReportHtml(model) {
  const groupHtml = model.groups.map((group) => {
    const items = group.items.length
      ? group.items.map((item) => {
        const evidence = item.evidence.length
          ? item.evidence.map((entry) => `<blockquote>${escapeHtml(entry.text).replace(/\n/g, '<br>')}</blockquote>`).join('')
          : '<span class="empty">暂未找到对应段落（或尚未指定）</span>';
        const note = item.note ? `<dt>备注</dt><dd>${escapeHtml(item.note)}</dd>` : '';
        const manual = item.manual ? '<span class="kind">（状态由你手动修改）</span>' : '';
        const caveat = item.caveat ? `<span class="kind">（${escapeHtml(item.caveat)}）</span>` : '';
        const reviewed = item.reviewed ? '' : '<span class="kind">（未核对）</span>';
        return `<article class="item">
  <h3>${escapeHtml(item.title)}<span class="badge ${item.status}">${escapeHtml(item.statusLabel)}</span>${caveat}${item.kindLabel ? `<span class="kind">${escapeHtml(item.kindLabel)}</span>` : ''}${manual}${reviewed}</h3>
  <dl>
    <dt>要求原文</dt><dd>${escapeHtml(item.quote)}</dd>
    <dt>草稿段落</dt><dd>${evidence}</dd>
    <dt>判断依据</dt><dd>${escapeHtml(item.reason || '—')}</dd>
    ${note}
  </dl>
</article>`;
      }).join('\n')
      : '<p class="empty">暂无。</p>';
    return `<section class="${group.key}">
  <h2>${escapeHtml(group.title)}（${group.items.length} 条）</h2>
  <p class="group-hint">${escapeHtml(group.hint)}</p>
  ${items}
</section>`;
  }).join('\n');

  const modelLine = model.modelAssisted
    ? `<p class="meta">模型辅助：${escapeHtml(model.modelNotice || '本次使用了可选模型辅助，结果仍由你逐条确认。')}</p>`
    : '';

  return `<div class="report">
  <h1>${escapeHtml(model.title)}</h1>
  <p class="meta">${escapeHtml(model.assignmentTitle)} · 生成于 ${escapeHtml(model.generatedAtText)} · 共 ${model.total} 条，已核对 ${model.reviewedCount} 条${model.sourceLabel ? ` · 来源：${escapeHtml(model.sourceLabel)}` : ''}</p>
  <p class="disclaimer">${escapeHtml(model.disclaimer)}</p>
  <div class="overview">
    <span class="chip missing">可能缺项 ${model.stats.missing}</span>
    <span class="chip pending">待确认 ${model.stats.pending}</span>
    <span class="chip covered">可能已覆盖 ${model.stats.covered}</span>
    <span class="chip">提交前自查 ${model.stats.selfCheck}</span>
  </div>
  ${modelLine}
  ${groupHtml}
  <footer>
    <p>${escapeHtml(model.disclaimer)}</p>
    <p>${escapeHtml(model.dataNote)}</p>
    ${model.modelAssisted && model.modelNotice ? `<p>模型说明：${escapeHtml(model.modelNotice)}</p>` : ''}
  </footer>
</div>`;
}

/** 可下载的单文件 HTML。 */
export function reportToStandaloneHtml(model) {
  const body = renderReportHtml(model);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="要求对照台（本地生成）">
<title>${escapeHtml(model.title)} · ${escapeHtml(model.assignmentTitle)}</title>
<style>${REPORT_CSS}</style>
</head>
<body>
${body}
</body>
</html>
`;
}

export function reportFileName(model, extension = 'md') {
  const base = String(model.assignmentTitle || '作业')
    .replace(/[\\/:*?"<>|\s·]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || '作业';
  return `${base}-要求对照-${fileTimestamp(model.generatedAt)}.${extension}`;
}

/** 浏览器下载；在 Node 测试里不会调用。 */
export function downloadText(filename, text, mime = 'text/plain;charset=utf-8') {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return false;
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
