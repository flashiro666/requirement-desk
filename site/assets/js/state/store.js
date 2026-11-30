/**
 * store.js — 应用状态（本地优先）
 *
 * 所有作业文本只写入 localStorage，不上传、不请求网络。
 * 这里刻意不 import 任何网络模块，方便用测试证明“纯本地”。
 */

import { splitParagraphs, hashString } from '../core/text.js';
import { extractClauses } from '../core/clause-extractor.js';
import { matchClauses, summarize, reevaluateClause } from '../core/matcher.js';
import { getCase } from '../data/cases.js';
import { findConceptIds } from '../data/lexicon.js';

export const STORAGE_KEY = 'requirement-desk:state:v1';
export const SETTINGS_KEY = 'requirement-desk:settings:v1';

const listeners = new Set();
let saveTimer = null;

function initialState() {
  return {
    page: 'home',
    caseId: null,
    assignmentTitle: '',
    requirementText: '',
    draftText: '',
    extracted: null,
    paragraphs: [],
    results: [],
    stats: summarize([]),
    warnings: [],
    metrics: { wordCount: 0, refCount: 0 },
    generatedAt: null,
    confirmedAt: null,
    dirty: false,
    activeClauseId: null,
    modelAssisted: false,
    modelNotice: '',
    lastSource: '',
    pendingScroll: null,
    ui: {
      leftMode: 'edit',
      rightMode: 'edit',
      showAllHighlights: true,
    },
  };
}

let state = initialState();

export function getState() {
  return state;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  for (const listener of listeners) listener(state);
}

function safeStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** 只保存用户内容与“已确认的判断”，不保存设置里的 Key。 */
export function persistNow() {
  const storage = safeStorage();
  if (!storage) return;
  if (!state.requirementText && !state.draftText && !state.results.length) {
    // 清空后 pagehide 也可能触发这里，别把一条空记录又写回去。
    try {
      storage.removeItem(STORAGE_KEY);
    } catch {
      // 忽略
    }
    return;
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({
      version: 1,
      caseId: state.caseId,
      assignmentTitle: state.assignmentTitle,
      requirementText: state.requirementText,
      draftText: state.draftText,
      results: state.results,
      warnings: state.warnings,
      metrics: state.metrics,
      generatedAt: state.generatedAt,
      confirmedAt: state.confirmedAt,
      dirty: state.dirty,
      modelAssisted: state.modelAssisted,
      modelNotice: state.modelNotice,
      requirementHash: hashString(state.requirementText),
      draftHash: hashString(state.draftText),
    }));
  } catch {
    // 存储满了或隐私模式：页面仍可用，但要让用户知道这次没保存住
    try {
      window.dispatchEvent(new CustomEvent('requirement-desk:persist-error'));
    } catch {
      // 非浏览器环境（测试）忽略
    }
  }
}

export function schedulePersist(wait = 400) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persistNow();
  }, wait);
}

/** 启动时恢复上次内容。返回是否恢复成功。 */
export function restoreState() {
  const storage = safeStorage();
  if (!storage) return false;
  let raw;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return false;
  }
  if (!raw) return false;
  try {
    const saved = JSON.parse(raw);
    if (!saved || saved.version !== 1) return false;
    state = {
      ...initialState(),
      caseId: saved.caseId ?? null,
      assignmentTitle: saved.assignmentTitle ?? '',
      requirementText: saved.requirementText ?? '',
      draftText: saved.draftText ?? '',
      results: Array.isArray(saved.results) ? saved.results : [],
      warnings: Array.isArray(saved.warnings) ? saved.warnings : [],
      metrics: saved.metrics || { wordCount: 0, refCount: 0 },
      generatedAt: saved.generatedAt ?? null,
      confirmedAt: saved.confirmedAt ?? null,
      dirty: Boolean(saved.dirty),
      modelAssisted: Boolean(saved.modelAssisted),
      modelNotice: saved.modelNotice ?? '',
      lastSource: 'restored',
    };
    if (state.requirementText) {
      state.extracted = extractClauses(state.requirementText);
    }
    state.paragraphs = splitParagraphs(state.draftText);
    state.stats = summarize(state.results);
    return Boolean(state.requirementText || state.draftText);
  } catch {
    return false;
  }
}

export function hasRestorableContent() {
  return Boolean(state.requirementText.trim() || state.draftText.trim());
}

/** 有用户自己写/导入的内容（不是原样未改的示例），覆盖前需要确认。 */
export function hasUserAuthoredContent() {
  if (!hasRestorableContent()) return false;
  if (!state.caseId) return true;
  const item = getCase(state.caseId);
  if (!item) return true;
  // 不能用 dirty：编辑后点「开始对照」会把 dirty 清掉，但仍不是示例原文。
  return state.requirementText !== normalizeLoadedText(item.requirement)
    || state.draftText !== normalizeLoadedText(item.draft);
}

export function setPage(page) {
  state.page = page;
  emit();
}

export function setAssignmentTitle(title) {
  state.assignmentTitle = String(title ?? '');
  schedulePersist();
}

/** 文本输入：不触发整体重绘，避免输入框失焦。 */
export function setText(which, value) {
  if (which === 'requirement') {
    state.requirementText = String(value ?? '');
  } else if (which === 'draft') {
    state.draftText = String(value ?? '');
  } else {
    return;
  }
  state.dirty = true;
  schedulePersist();
}

/** 清空某一栏。 */
export function clearText(which) {
  setText(which, '');
  state.caseId = null;
  clearComparison();
  emit();
}

/** 文本被整体替换（清空 / 读入文件）后，旧的对照结果不再可用。 */
export function clearComparison() {
  state.extracted = null;
  state.paragraphs = [];
  state.results = [];
  state.stats = summarize([]);
  state.warnings = [];
  state.metrics = { wordCount: 0, refCount: 0 };
  state.generatedAt = null;
  state.confirmedAt = null;
  state.activeClauseId = null;
  state.dirty = true;
  schedulePersist();
}

export function setPaneMode(side, mode) {
  state.ui[side === 'left' ? 'leftMode' : 'rightMode'] = mode;
  emit();
}

export function setActiveClause(clauseId) {
  state.activeClauseId = clauseId;
  emit();
}

export function setShowAllHighlights(value) {
  state.ui.showAllHighlights = Boolean(value);
  emit();
}

function normalizeLoadedText(value) {
  return String(value ?? '');
}

/** 载入案例并立即跑一遍规则对照。 */
export function loadCase(caseId) {
  const item = getCase(caseId);
  if (!item) return false;
  state.caseId = item.id;
  state.assignmentTitle = item.name;
  state.requirementText = normalizeLoadedText(item.requirement);
  state.draftText = normalizeLoadedText(item.draft);
  state.lastSource = 'case';
  state.dirty = false;
  state.pendingScroll = 'results';
  runComparison({ source: 'case' });
  return true;
}

/** 工作台渲染后取走一次性滚动意图。 */
export function consumePendingScroll() {
  const target = state.pendingScroll;
  state.pendingScroll = null;
  return target;
}

/** 用外部文本覆盖双栏（例如本地 .txt / .md）。 */
export function loadTexts({ requirementText, draftText, title = '', source = 'file' } = {}) {
  if (typeof requirementText === 'string') state.requirementText = requirementText;
  if (typeof draftText === 'string') state.draftText = draftText;
  if (title) state.assignmentTitle = title;
  state.caseId = null;
  state.lastSource = source;
  state.dirty = false;
  runComparison({ source });
}

/**
 * 执行规则对照。会重置“已核对”状态，因为条款可能已经变化。
 * @param {{source?: string, modelAssisted?: boolean, modelNotice?: string}} options
 */
export function runComparison(options = {}) {
  const requirementText = state.requirementText;
  const draftText = state.draftText;
  const extracted = extractClauses(requirementText);
  const paragraphs = splitParagraphs(draftText);
  const matched = matchClauses(extracted.clauses, paragraphs, { draftText, requirementText });

  state.extracted = extracted;
  state.paragraphs = paragraphs;
  state.results = matched.results;
  state.stats = matched.stats;
  state.warnings = [...extracted.warnings, ...matched.warnings];
  state.metrics = matched.metrics;
  state.generatedAt = new Date().toISOString();
  state.confirmedAt = null;
  state.dirty = false;
  state.activeClauseId = matched.results[0]?.id ?? null;
  state.modelAssisted = Boolean(options.modelAssisted);
  state.modelNotice = options.modelNotice ?? '';
  state.ui.leftMode = 'compare';
  state.ui.rightMode = 'compare';
  persistNow();
  emit();
  return matched;
}

function findResult(id) {
  return state.results.find((item) => item.id === id) || null;
}

function touchResult(result) {
  const wasReviewed = result.reviewed;
  result.reviewed = false;
  state.confirmedAt = null;
  state.stats = summarize(state.results);
  if (wasReviewed) notifyReviewReset();
  schedulePersist();
  emit();
}

/** 告知界面：刚才的修改让「我已核对」失效了，需要重新确认。 */
function notifyReviewReset() {
  try {
    window.dispatchEvent(new CustomEvent('requirement-desk:review-reset'));
  } catch {
    // 非浏览器环境（测试）忽略
  }
}

/** 用户修改条款状态。 */
export function setClauseStatus(id, status) {
  const result = findResult(id);
  if (!result || !['covered', 'pending', 'missing'].includes(status)) return;
  result.status = status;
  result.statusSource = 'manual';
  if (status === 'covered' && !result.evidence.length && result.manualParagraphIds.length) {
    result.evidence = [...result.manualParagraphIds];
  }
  result.reason = '状态由你手动修改，请确认是否符合草稿实际情况。';
  touchResult(result);
}

/** 用户手动指定对应段落。 */
export function setManualParagraphs(id, paragraphIds = []) {
  const result = findResult(id);
  if (!result) return;
  const valid = new Set(state.paragraphs.map((paragraph) => paragraph.id));
  const ids = [...new Set(paragraphIds.filter((paragraphId) => valid.has(paragraphId)))];
  result.manualParagraphIds = ids;
  result.evidence = ids;
  result.evidenceDetails = ids.map((paragraphId) => {
    const paragraph = state.paragraphs.find((item) => item.id === paragraphId);
    return {
      paragraphId,
      snippet: paragraph ? paragraph.text.slice(0, 60) : '',
      matched: '手动指定',
      isHeading: Boolean(paragraph?.isHeading),
    };
  });
  result.statusSource = 'manual';
  result.reason = ids.length
    ? '对应段落由你手动指定，请确认状态是否准确。'
    : '已清除手动指定的段落。';
  touchResult(result);
}

/** 补充备注。刻意不重绘，避免输入时丢焦点。 */
export function setClauseNote(id, note) {
  const result = findResult(id);
  if (!result) return;
  const wasReviewed = result.reviewed;
  result.note = String(note ?? '').slice(0, 500);
  result.reviewed = false;
  state.confirmedAt = null;
  state.stats = summarize(state.results);
  if (wasReviewed) notifyReviewReset();
  schedulePersist();
}

/** 恢复某条为规则自动判断。 */
export function resetClauseToAuto(id) {
  const result = findResult(id);
  if (!result) return;
  const wasReviewed = result.reviewed;
  const fresh = reevaluateClause(result, state.paragraphs, {
    draftText: state.draftText,
    requirementText: state.requirementText,
  });
  Object.assign(result, {
    status: fresh.autoStatus,
    statusSource: 'auto',
    autoStatus: fresh.autoStatus,
    autoReason: fresh.autoReason,
    reason: '',
    evidence: fresh.evidence,
    evidenceDetails: fresh.evidenceDetails,
    selfCheck: fresh.selfCheck,
    manualParagraphIds: [],
    reviewed: false,
  });
  state.confirmedAt = null;
  state.stats = summarize(state.results);
  if (wasReviewed) notifyReviewReset();
  schedulePersist();
  emit();
}

/** 逐条确认 / 取消确认。 */
export function setReviewed(id, reviewed = true) {
  const result = findResult(id);
  if (!result) return;
  result.reviewed = Boolean(reviewed);
  result.reviewedAt = reviewed ? new Date().toISOString() : null;
  state.stats = summarize(state.results);
  schedulePersist();
  emit();
}

/** 仅供测试与内部使用：页面没有“一键确认全部”入口，导出只认用户逐条勾选的“我已核对”。 */
export function confirmAll() {
  const now = new Date().toISOString();
  for (const result of state.results) {
    result.reviewed = true;
    result.reviewedAt = now;
  }
  state.confirmedAt = now;
  state.stats = summarize(state.results);
  persistNow();
  emit();
}

export function allReviewed() {
  return state.results.length > 0 && state.results.every((result) => result.reviewed);
}

/** 导出时只取已确认的判断。 */
export function getReviewedResults() {
  return state.results.filter((result) => result.reviewed);
}

export function setModelNotice(notice, assisted = state.modelAssisted) {
  state.modelNotice = String(notice ?? '');
  state.modelAssisted = Boolean(assisted);
  schedulePersist();
}

/** 把手动添加的条款插进结果；不 emit，供单个/批量调用。 */
function insertClauseRecord({ title, quote, kind = 'content', source = 'manual' }) {
  const requirementText = state.requirementText;
  const value = String(quote ?? '').trim();
  const name = String(title ?? '').trim();
  if (!value || !name) return null;
  const start = requirementText.indexOf(value);
  const clause = {
    id: `manual_${state.results.length + 1}_${hashString(`${name}|${value}`)}`,
    title: name.slice(0, 40),
    quote: value,
    group: source === 'model' ? '模型提议' : '手动添加',
    kind,
    metric: null,
    concepts: findConceptIds(value),
    start: start >= 0 ? start : 0,
    end: start >= 0 ? start + value.length : 0,
    lineNumber: 0,
    marker: '',
    isStructureItem: false,
    isManualClause: true,
  };
  const matched = matchClauses([clause], state.paragraphs, {
    draftText: state.draftText,
    requirementText,
  });
  const result = matched.results[0];
  if (!result) return null;
  result.isManualClause = true;
  result.source = source;
  state.results.push(result);
  state.stats = summarize(state.results);
  state.activeClauseId = result.id;
  return result;
}

/** 无条款或漏拆时，用户手动补一条。 */
export function addManualClause({ title, quote, kind = 'content' } = {}) {
  const result = insertClauseRecord({ title, quote, kind, source: 'manual' });
  if (!result) return null;
  persistNow();
  emit();
  return result;
}

/**
 * 模型提议的条款：仍要用户逐条核对；摘句必须已由 model-assist 校验过逐字存在。
 */
export function addModelClauses(proposals = []) {
  let added = 0;
  for (const proposal of proposals) {
    if (insertClauseRecord({ title: proposal.title, quote: proposal.quote, source: 'model' })) added += 1;
  }
  if (added) {
    state.modelAssisted = true;
    persistNow();
    emit();
  }
  return added;
}

/**
 * 采纳模型给出的候选段落：只作为“候选”标出，不改变规则状态，也不算已覆盖。
 * @param {Map<string,{paragraphIds:string[], reason:string}>} suggestions
 */
export function applyModelSuggestions(suggestions, notice = '') {
  if (!(suggestions instanceof Map)) return 0;
  const validIds = new Set(state.paragraphs.map((paragraph) => paragraph.id));
  let count = 0;
  let resetReview = false;
  for (const result of state.results) {
    const suggestion = suggestions.get(result.id);
    if (!suggestion) continue;
    const ids = [...new Set((suggestion.paragraphIds || []).filter((id) => validIds.has(id)))];
    if (!ids.length) continue;
    result.modelParagraphIds = ids;
    result.modelReason = String(suggestion.reason || '').slice(0, 120);
    if (result.reviewed) resetReview = true;
    result.reviewed = false;
    count += 1;
  }
  if (count) {
    state.modelAssisted = true;
    state.modelNotice = String(notice || '模型只提供了候选段落，状态仍按规则结果显示，请你逐条确认。');
    state.confirmedAt = null;
    state.stats = summarize(state.results);
    if (resetReview) notifyReviewReset();
    schedulePersist();
    emit();
  }
  return count;
}

/** 清除当前全部内容与本地保存。 */
export function clearAll() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  state = initialState();
  const storage = safeStorage();
  try {
    storage?.removeItem(STORAGE_KEY);
  } catch {
    // 忽略
  }
  emit();
}

/** 设置（模型配置）单独保存，Key 只进 sessionStorage。 */
export function loadSettings() {
  const storage = safeStorage();
  let saved = {};
  if (storage) {
    try {
      saved = JSON.parse(storage.getItem(SETTINGS_KEY) || '{}');
    } catch {
      saved = {};
    }
  }
  let apiKey = '';
  try {
    apiKey = typeof sessionStorage !== 'undefined'
      ? sessionStorage.getItem('requirement-desk:key') || ''
      : '';
  } catch {
    apiKey = '';
  }
  return {
    endpoint: saved.endpoint || '',
    model: saved.model || '',
    apiKey,
    consent: Boolean(saved.consent),
  };
}

export function saveSettings({ endpoint = '', model = '', apiKey = '', consent = false } = {}) {
  const storage = safeStorage();
  try {
    storage?.setItem(SETTINGS_KEY, JSON.stringify({ endpoint, model, consent }));
  } catch {
    // 忽略
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (apiKey) sessionStorage.setItem('requirement-desk:key', apiKey);
      else sessionStorage.removeItem('requirement-desk:key');
    }
  } catch {
    // 忽略
  }
}

export function clearStoredData() {
  clearAll();
  const storage = safeStorage();
  try {
    storage?.removeItem(SETTINGS_KEY);
  } catch {
    // 忽略
  }
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem('requirement-desk:key');
  } catch {
    // 忽略
  }
}

/** 供测试重置。 */
export function __resetForTest() {
  state = initialState();
  listeners.clear();
}
