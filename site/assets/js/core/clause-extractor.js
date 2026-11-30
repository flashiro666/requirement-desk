/**
 * clause-extractor.js — 把「作业要求 / 评分标准」拆成可核对的条款
 *
 * 纯规则、无网络。输出保持与原文的字符偏移，界面上可以精确高亮摘句。
 * 保守原则：拆不准就给 warnings + 手动添加；不凭空补条款。
 */

import { normalizeNewlines, splitLines, splitSentences, compactForMatch, normalizeHeadingName } from './text.js';
import {
  findConcepts,
  findConceptIds,
  getConcept,
  isSectionConcept,
  LIST_MARKER_PATTERN,
} from '../data/lexicon.js';

export const KIND_LABELS = {
  structure: '结构',
  content: '内容',
  format: '格式',
  submission: '提交',
  question: '问题',
  meta: '指标',
};

const GROUP_HEADER_PATTERNS = [
  /^【.{1,24}】$/,
  /^#{1,6}\s+\S.{0,24}$/,
  /^[一二三四五六七八九十]+[、.．]\s*[^。；，]{0,20}(要求|标准|说明|规范|须知|细则|评分)[：:]?$/,
  /^[（(][一二三四五六七八九十]+[）)]\s*.{0,18}(要求|标准|说明|规范|须知|评分)[：:]?$/,
  /^(?:内容|格式|提交|评分|写作|任务|作业|其他|附加|正文|整体).{0,6}(?:要求|标准|说明|规范|评分)[：:]?$/,
  /^(?:评分标准|评分细则|评分说明|作业要求|任务要求|提交要求|格式要求|写作要求)[：:]?$/,
  /^[一二三四五六七八九十]+[、.．]\s*(?:其他|其他要求|补充|补充要求|题目|任务|内容|正文)[：:]?$/,
];

// “三、格式与提交”是分组标签，“三、提交 PDF 格式文件”是要求本身：
// 只有整行都是分组名词、且没有指标和动作词时，才当分组标题。
const GENERIC_GROUP_NOUNS = new Set([
  '内容', '要求', '格式', '提交', '结构', '评分', '规范', '说明', '其他', '事项',
  '标准', '细则', '注意', '注意事项', '写作', '排版', '题目', '任务', '作业',
  '正文', '附加', '补充', '学术规范', '选题', '参考文献', '材料', '须知',
]);

// PPT / PDF 转出来的噪声行：页码、页眉页脚、表头、封面信息。这些不是条款。
const PAGE_NUMBER = /^(?:[-—–]?\s*\d{1,3}\s*[-—–]?|第\s*\d+\s*页(?:\s*[，,/]?\s*共\s*\d+\s*页)?|共\s*\d+\s*页\s*[，,/]?\s*第\s*\d+\s*页|\d{1,3}\s*\/\s*\d{1,3}|page\s*\d{1,3}(?:\s*of\s*\d{1,3})?)$/i;
const SLIDE_MARKER = /^(?:【)?\s*(?:第\s*\d+\s*张(?:\s*(?:幻灯片|PPT|ppt|课件))?|幻灯片\s*\d+|slide\s*\d+)\s*(?:】)?$/i;
const META_FIELD = /^(?:姓\s*名|学\s*号|班\s*级|专\s*业|院\s*系|学\s*院|指导教师|任课教师|授课教师|课程名称|课程编号|提交日期|日\s*期|成\s*绩)\s*[:：]/;
const ORG_LINE = /^[A-Za-z\u4e00-\u9fff]{2,20}(?:大学|学院|学校)(?:[\s·|｜]*[\u4e00-\u9fff]{2,14}){0,4}$/;
const REQUIREMENT_HINT = /(?:要求|提交|包括|包含|不少于|不超过|不得|至少|字数|评分|完成|撰写|写|格式|截止)/;
// 评分表里的权重行：「分析深度 40%」「格式 10 分」不是指令
const WEIGHT_ROW = /^[^\d]{2,20}\d{1,3}\s*(?:%|％|分)$/;
const WEIGHT_ROW_MULTI = /\d{1,3}\s*(?:%|％|分)[^。；;]{0,12}\d{1,3}\s*(?:%|％|分)/;
// 行尾悬空的引导语：PDF/PPT 断行后，数值或清单落在下一行
const DANGLING_CUE = /(?:不少于|不超过|不多于|至少|至多|最多|须有|需有|应有|包括|包含|依次为|分别为|如下|要求|标准|规范|[：:])$/;

/** 只用于模式判断：去掉全部空白，容忍 PDF/PPT 抽出的字间空格。 */
function probeText(text = '') {
  return String(text).replace(/[\s\u3000]+/g, '');
}

function looksLikeTableHeader(probe = '') {
  if (probe.length > 30) return false;
  const hits = ['分值', '权重', '得分', '满分', '评分项', '评分依据', '考核点'].filter((word) => probe.includes(word));
  return hits.length >= 2 || /^(?:序号|项目|内容|要求)(?:分值|权重|得分|满分)/.test(probe);
}

const STRUCTURE_LIST_CUE = /(?:包含|包括|应有|需有|须有|至少包含|结构为|结构包括|依次为|分别为|要有)[：:\s]*/;
// 结构清单里“结果与讨论”是一个小节的完整名字，不能按“与/和”拆开
const STRUCTURE_ITEM_SPLIT = /[、，,／/]|以及/;
const SKIP_SENTENCE = /(?:缺少任一|影响评分|缺一不可|评分依据|评分时|总分\s*\d+\s*分)/;
const QUESTION_HINT = /(?:小问|简答|回答以下|回答下列|作答|第[一二三四五六七八九十\d]+问)/;
const GROUP_CLEAN = /^(?:[一二三四五六七八九十]+[、.．]|[（(][一二三四五六七八九十]+[）)]|#{1,6}\s*)/;

const WORD_MIN = /(?:不少于|不低于|至少|须有|需有|达到|超过|大于)\s*(\d{2,5})\s*(?:个?汉字|字)/;
const WORD_RANGE = /(\d{2,5})\s*[-–~至到]\s*(\d{2,5})\s*(?:个?汉字|字)/;
// “字数 20 分”是评分权重，不是 20 字；数字后跟 分/%/篇 时不按字数解析
const WORD_COUNT_NEAR = /字数[^\d]{0,8}(\d{2,5})(?!\s*(?:分|%|％|篇|个|人|次))\s*(?:个?汉字|字)?/;
const WORD_AFTER = /(\d{2,5})\s*字(?:以上|起|左右)/;
const WORD_MAX = /(?:不超过|不多于|最多|控制在)\s*(\d{2,5})\s*(?:个?汉字|字)/;
const WORD_APPROX_AFTER = /(\d{2,5})\s*(?:个?汉字|字)\s*(?:左右|上下)/;
const WORD_APPROX_NEAR = /字数[^\d]{0,6}(\d{2,5})\s*(?:左右|上下)/;
const WORD_APPROX_BEFORE = /约\s*(?:为)?\s*(\d{2,5})\s*(?:个?汉字|字)/;
const REF_MIN = /(?:不少于|至少|不低于|须有|需有)[^\d，。；]{0,6}(\d{1,2})\s*篇/;
const REF_AFTER = /(\d{1,2})\s*篇(?:以上|左右)/;
const REF_NEAR = /(?:参考文献|文献)[^\d]{0,10}(\d{1,2})\s*篇/;
const REF_BEFORE = /(\d{1,2})\s*篇[^\d，。；]{0,4}(?:参考文献|文献)/;
// 英文 rubric：1,500 words / 1500–2000 words / at least 3 sources
const EN_WORD_RANGE = /(\d[\d,]{0,6})\s*[-–—~]\s*(\d[\d,]{0,6})\s*words?/i;
const EN_WORD_MIN = /(?:at least|no less than|minimum(?:\s+of)?|at minimum)[^\d]{0,12}(\d[\d,]{0,6})\s*words?/i;
const EN_WORD_APPROX = /(?:word limit|length)[^\d]{0,12}(\d[\d,]{0,6})\s*words?/i;
const EN_WORD_AFTER = /(\d[\d,]{0,6})\s*words?\s*(?:or more|minimum|at least|max(?:imum)?)/i;
const EN_REF_MIN = /(?:at least|no less than|minimum(?:\s+of)?)[^\d]{0,12}(\d{1,2})\s+(?:[\w-]+\s+){0,3}(?:sources?|references?|citations?)/i;

const toNumber = (value = '') => Number(String(value).replace(/,/g, ''));

/** 解析「字数 / 参考文献数量」类硬指标。 */
export function parseMetric(text = '') {
  const value = String(text ?? '');
  const range = value.match(WORD_RANGE);
  if (range) {
    const min = Number(range[1]);
    const max = Number(range[2]);
    return {
      type: 'wordCount',
      op: 'between',
      value: Math.min(min, max),
      max: Math.max(min, max),
      raw: range[0],
    };
  }
  const enRange = value.match(EN_WORD_RANGE);
  if (enRange) {
    const min = toNumber(enRange[1]);
    const max = toNumber(enRange[2]);
    if (min && max && max > min) {
      return { type: 'wordCount', op: 'between', value: min, max, raw: enRange[0] };
    }
  }
  const max = value.match(WORD_MAX);
  if (max) {
    return { type: 'wordCount', op: 'lte', value: Number(max[1]), raw: max[0] };
  }
  // “2000 字左右 / 约 2000 字”是模糊口径，不能按“不少于”判死
  const approx = value.match(WORD_APPROX_AFTER) || value.match(WORD_APPROX_NEAR) || value.match(WORD_APPROX_BEFORE);
  if (approx) {
    return { type: 'wordCount', op: 'approx', value: Number(approx[1]), raw: approx[0] };
  }
  const min = value.match(WORD_MIN) || value.match(WORD_COUNT_NEAR) || value.match(WORD_AFTER);
  if (min) {
    return { type: 'wordCount', op: 'gte', value: Number(min[1]), raw: min[0] };
  }
  const enMin = value.match(EN_WORD_MIN) || value.match(EN_WORD_AFTER);
  if (enMin) {
    return { type: 'wordCount', op: 'gte', value: toNumber(enMin[1]), raw: enMin[0] };
  }
  const enApprox = value.match(EN_WORD_APPROX);
  if (enApprox) {
    return { type: 'wordCount', op: 'approx', value: toNumber(enApprox[1]), raw: enApprox[0] };
  }
  const ref = value.match(REF_MIN) || value.match(REF_AFTER) || value.match(REF_NEAR) || value.match(REF_BEFORE);
  if (ref) {
    return { type: 'refCount', op: 'gte', value: Number(ref[1]), raw: ref[0] };
  }
  const enRef = value.match(EN_REF_MIN);
  if (enRef) {
    return { type: 'refCount', op: 'gte', value: Number(enRef[1]), raw: enRef[0] };
  }
  return null;
}

/** 条款类型：格式/提交优先，其次结构，再指标、问题、内容。 */
export function classifyKind(text = '', concepts = [], metric = null) {
  const items = concepts.map((id) => getConcept(id)).filter(Boolean);
  if (items.some((item) => item.category === 'submission')) return 'submission';
  if (items.some((item) => item.category === 'format')) return 'format';
  // 只有整句就是在说某个小节（含“结论部分”“结果分析：”）才算结构类；
  // “讨论实验结果与理论值的偏差”这类动词句仍是内容要求。
  const stripped = String(text ?? '').replace(LIST_MARKER_PATTERN, '').trim();
  const colon = stripped.search(/[：:]/);
  const headKey = normalizeHeadingName(colon === -1 ? stripped : stripped.slice(0, colon));
  const sectionKey = headKey.replace(/(?:部分|小节|章节?)$/, '');
  const leadingSection = items.some(
    (item) => item.section && [item.label, ...(item.variants || [])].some((variant) => variant && compactForMatch(variant) === sectionKey),
  );
  if (leadingSection) return 'structure';
  if (metric) return 'meta';
  if (items.some((item) => item.id === 'originality')) return 'meta';
  if (QUESTION_HINT.test(text)) return 'question';
  return 'content';
}

/** 去掉列表编号，返回剩余文本与相对偏移。 */
function stripListMarker(text = '') {
  const match = String(text).match(LIST_MARKER_PATTERN);
  if (!match) return { text: String(text), offset: 0, marker: '' };
  return { text: text.slice(match[0].length), offset: match[0].length, marker: match[0].trim() };
}

/** 找出一行里内嵌的编号项：1）… 2）… 或 ①…②…；只在行首/标点后认。 */
function findInlineNumbered(text = '') {
  const value = String(text ?? '');
  const hits = [];
  const pattern = /(?:[（(]\d{1,2}[)）]|\d{1,2}[)）]|[①-⑳])/g;
  let match;
  while ((match = pattern.exec(value))) {
    const before = match.index === 0 ? '' : value[match.index - 1];
    if (match.index !== 0 && !/[；;。：:\s\n]/.test(before)) continue;
    hits.push({ index: match.index, marker: match[0], end: match.index + match[0].length });
  }
  return hits;
}

function splitInlineNumbered(text = '') {
  const hits = findInlineNumbered(text);
  if (hits.length < 2) return null;
  const segments = [];
  for (let i = 0; i < hits.length; i += 1) {
    const from = hits[i].end;
    const to = i + 1 < hits.length ? hits[i + 1].index : text.length;
    const raw = text.slice(from, to);
    const leading = raw.match(/^[\s：:]*/)?.[0].length ?? 0;
    const content = raw.slice(leading).replace(/[；;。\s]+$/, '');
    if (!content) continue;
    segments.push({
      text: content,
      start: from + leading,
      end: from + leading + content.length,
      marker: hits[i].marker,
    });
  }
  return segments.length >= 2 ? segments : null;
}

/** 只是“请回答以下问题”这类引导语，具体小问会各自成条。 */
function isInstructionPreamble(text = '') {
  const value = String(text).trim();
  if (value.length <= 20 && /(?:必答小问|小问|问题|作答|任务)[：:]$/.test(value)) return true;
  return (
    value.length < 90 &&
    /^(?:阅读|请|根据|结合|按照|参考|认真).{0,40}(?:回答|完成|分析|作答).{0,30}(?:以下|下列|下面|如下)/.test(value) &&
    /[：:]$/.test(value)
  );
}

/** 文档标题行：只用于说明“这是什么”，不是可核对的条款。 */
function isDocumentTitle(text = '', seenContent = false) {
  if (seenContent) return false;
  const value = String(text).trim();
  if (!value || value.length > 40) return false;
  if (/[。！？!?]$/.test(value)) return false;
  if (/[：:]$/.test(value)) return false;
  if (LIST_MARKER_PATTERN.test(value)) return false;
  return /[·《》]/.test(value) || /(?:通知|要求|任务书|说明|须知|评分标准|规范|指南|模板)$/.test(value)
    || /(?:评分标准|评分表|评分细则|rubric)/i.test(value)
    || (!/[。！？!?；;]$/.test(value) && /\b(?:assignment|rubric|guidelines?|instructions?|requirements?|course\s+handout)\b/i.test(value));
}

/** 清理分组标题。 */
function cleanGroupName(text = '') {
  return String(text)
    .replace(/^【|】$/g, '')
    .replace(GROUP_CLEAN, '')
    .replace(/[：:]\s*$/, '')
    .trim();
}

// 中文数字编号的“短行”既可能是分组标题，也可能是独立要求：
// 「二、字数不少于 3000 字」「三、提交 PDF 格式文件」不能被当分组整条丢掉。
const HEADER_CONTENT_CUE = /(?:不少于|不超过|不得|至少|撰写|分析|讨论|回答|字数|\d)/;

function isGenericGroupLabel(value) {
  const match = value.match(/^[一二三四五六七八九十]+[、.．]\s*([^。；，：:]{2,12})$/);
  if (!match) return false;
  if (HEADER_CONTENT_CUE.test(value)) return false;
  const parts = match[1].split(/[与和及、/]/).map((part) => part.trim()).filter(Boolean);
  return parts.length > 0 && parts.length <= 3 && parts.every((part) => GENERIC_GROUP_NOUNS.has(part));
}

function isGroupHeader(text = '') {
  const value = String(text).trim();
  if (!value) return false;
  if (GROUP_HEADER_PATTERNS.some((pattern) => pattern.test(value))) return true;
  return isGenericGroupLabel(value);
}

/** 一条要求里列出「摘要、关键词、……」，拆成多个结构条款。 */
function splitStructureList(text = '', start = 0) {
  const cue = text.match(STRUCTURE_LIST_CUE);
  if (!cue) return null;
  const rawList = text.slice(cue.index + cue[0].length).replace(/[。；;]+$/, '');
  if (!rawList) return null;

  const rawItems = rawList.split(STRUCTURE_ITEM_SPLIT).map((item) => item.trim()).filter(Boolean);
  const items = [];
  for (const raw of rawItems) {
    const item = raw.replace(/^等$|等$/, '').replace(/[。；;]+$/, '').trim();
    if (!item || item.length > 12) continue;
    if (/^[等和与及、]+$/.test(item)) continue;
    const localIndex = text.indexOf(item, cue.index + cue[0].length);
    if (localIndex === -1) continue;
    items.push({
      text: item,
      start: start + localIndex,
      end: start + localIndex + item.length,
    });
  }
  if (items.length < 3) return null;

  const covers = new Set(items.map((item) => item.text));
  // 列表里没提到的尾巴（如“等”）说明不完整，交回人工核对更稳
  const trailing = rawList.replace(/[。；;]+$/, '').split(STRUCTURE_ITEM_SPLIT).map((s) => s.trim()).filter(Boolean);
  const leftover = trailing.filter((part) => !covers.has(part.replace(/等$/, '').trim()));
  return { items, leftover, cue: cue[0] };
}

function clipPart(text, from, to, start) {
  const raw = text.slice(from, to);
  const leading = raw.length - raw.trimStart().length;
  const value = raw.trim();
  if (value.length < 3) return null;
  const begin = start + from + leading;
  return { text: value, start: begin, end: begin + value.length };
}

/**
 * 一句话里同时有普通要求和字数/文献指标时拆开，
 * 避免“报告要有摘要和参考文献，字数 2000 左右”被指标整条吃掉。
 */
function splitMetricPart(text = '', start = 0) {
  const metric = parseMetric(text);
  if (!metric) return null;
  const at = text.indexOf(metric.raw);
  if (at < 0) return null;

  const before = text.slice(0, at);
  const sep = at > 0
    ? Math.max(before.lastIndexOf('，'), before.lastIndexOf(','), before.lastIndexOf('；'), before.lastIndexOf(';'))
    : -1;
  // “字数不少于 3000 字，不含参考文献”：后半句是字数的统计口径，不是独立要求
  const NEGATED_SCOPE = /^(?:不含|不包括|不计入|不包含|不算|除外|另计|除.{0,10}外)/;
  if (sep >= 2) {
    const left = clipPart(text, 0, sep, start);
    const right = clipPart(text, sep + 1, text.length, start);
    if (left && right && left.text.length >= 4 && right.text.length >= 4
      && !NEGATED_SCOPE.test(left.text) && !NEGATED_SCOPE.test(right.text)) return [left, right];
  }

  // 指标后面还跟着另一条要求：“正文不少于 8000 字，参考文献不少于 15 篇”
  const tailFrom = at + metric.raw.length;
  const tailRel = text.slice(tailFrom).search(/[，,；;]/);
  if (tailRel === -1) return null;
  const cut = tailFrom + tailRel;
  const head = clipPart(text, 0, cut, start);
  const tailRaw = text.slice(cut + 1);
  const tailText = tailRaw.trim();
  if (!head || tailText.length < 4) return null;
  if (NEGATED_SCOPE.test(tailText)) return null;
  if (!(parseMetric(tailText) || findConceptIds(tailText).length || /(?:要求|提交|格式|结构|包括|须|应|要)/.test(tailText))) return null;
  const tail = clipPart(text, cut + 1, text.length, start);
  return tail ? [head, tail] : null;
}

/** 找“标题分隔冒号”，跳过时间里的 23:59。 */
function findTitleColon(value = '') {
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] !== '：' && value[i] !== ':') continue;
    const before = value[i - 1] || '';
    const after = value[i + 1] || '';
    if (/\d/.test(before) && /\d/.test(after)) continue;
    return i;
  }
  return -1;
}

/** 生成简短标题：优先用概念名，其次冒号前的短语，最后截取开头。 */
export function makeTitle(text = '', concepts = [], metric = null, isStructureItem = false) {
  if (metric?.type === 'wordCount') return '字数要求';
  if (metric?.type === 'refCount') {
    // “其中至少 3 篇为近五年中文期刊论文”是附在文献数量上的子条件，不该再出现一条同名条款
    return /近[一二三四五六七八九十两\d]+年/.test(String(text)) ? '近五年文献数量' : '参考文献数量';
  }

  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  const colon = findTitleColon(value);

  if (isStructureItem) {
    const label = concepts.map((id) => getConcept(id)?.label).filter(Boolean).join('、');
    if (label) return label;
  }
  if (colon >= 2 && colon <= 20) {
    const prefix = value.slice(0, colon).replace(/^[（(]?\d{1,2}[)）.、]?\s*/, '').trim();
    if (prefix.length >= 2 && prefix.length <= 20) return prefix;
  }
  if (concepts.length) {
    const allLabels = [...new Set(concepts.map((id) => getConcept(id)?.label).filter(Boolean))];
    // 「小组讨论记录、讨论」这类包含关系只留更具体的那个
    const labels = allLabels.filter((label) => !allLabels.some((other) => other !== label && other.includes(label)));
    const joined = labels.join('、');
    if (joined && joined.length <= 16) return joined;
  }
  const firstSentence = value.split(/[。；;]/)[0];
  if (firstSentence.length <= 18) return firstSentence;
  const comma = firstSentence.search(/[，,、]/);
  if (comma >= 3 && comma <= 18) return firstSentence.slice(0, comma);
  return `${firstSentence.slice(0, 17)}…`;
}

function buildWarnings(requirementText, clauses) {
  const warnings = [];
  const text = normalizeNewlines(requirementText).trim();
  if (!text) {
    warnings.push({
      code: 'empty-requirement',
      title: '还没有要求内容',
      reason: '还没有粘贴「作业要求 / 评分标准」，所以无法拆出条款。',
      fix: '把老师发的作业通知、评分标准粘贴到「作业要求」，或点「加载示例」先走一遍完整流程。',
    });
    return warnings;
  }
  if (text.length < 40) {
    warnings.push({
      code: 'too-short',
      title: '要求文本太短',
      reason: `目前只有 ${text.length} 个字符，规则很难据此拆出可靠条款。`,
      fix: '把完整的作业通知或评分标准粘贴进来；如果确实只有一句话，可以用「手动添加条款」补充。',
    });
  }
  if (!clauses.length) {
    warnings.push({
      code: 'no-clause',
      title: '没有拆出可核对的条款',
      reason: '这段文字里没有找到编号、列表或“必须 / 要求 / 包括”等可操作的要求句。',
      fix: '换成带编号或分行的作业通知再试；也可以点「手动添加条款」自己写一条。',
    });
  }
  return warnings;
}

/**
 * 主入口。
 * @param {string} requirementText 左侧原文
 * @returns {{clauses: Array, groups: string[], warnings: Array, stats: object}}
 */
export function extractClauses(requirementText = '') {
  const source = normalizeNewlines(requirementText);
  const lines = splitLines(source);
  const clauses = [];
  const groups = [];
  let currentGroup = '';

  const pushClause = (segment, options = {}) => {
    const text = segment.text.trim();
    if (!text) return;
    const concepts = options.concepts ? [...new Set(options.concepts)] : findConceptIds(text);
    // 结构小节的标题本身可能只有两个字（引言、致谢），不能按正文长度门槛丢掉
    const minLength = options.isStructureItem || concepts.some((id) => isSectionConcept(id)) ? 2 : 3;
    if (text.length < minLength) return;
    const metric = options.metric || parseMetric(text);
    const kind = options.kind || classifyKind(text, concepts, metric);
    const id = `c_${clauses.length + 1}`;
    clauses.push({
      id,
      title: options.title || makeTitle(text, concepts, metric, options.isStructureItem),
      quote: text,
      group: currentGroup,
      kind,
      metric,
      concepts,
      start: segment.start,
      end: segment.end,
      lineNumber: options.lineNumber ?? 0,
      marker: options.marker || '',
      isStructureItem: Boolean(options.isStructureItem),
    });
  };

  let seenAnyLine = false;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const rawText = line.text;
    if (!rawText) continue;
    const probe = probeText(rawText);
    if (!probe) continue;

    // 页码、幻灯片标记、封面字段、表格表头、权重行、机构抬头：都不是可核对的条款
    if (PAGE_NUMBER.test(probe) || SLIDE_MARKER.test(probe)) continue;
    if (META_FIELD.test(rawText)) continue;
    if (looksLikeTableHeader(probe)) continue;
    if (WEIGHT_ROW.test(probe)) continue;
    // 一行里连续多个权重（内容 40%，结构 30%…）只是评分构成，不是可核对的指令
    if (WEIGHT_ROW_MULTI.test(probe) && !parseMetric(probe) && !/(?:不少于|不超过|不得|至少|提交|包括|包含)/.test(probe)) continue;
    if (ORG_LINE.test(probe) && !REQUIREMENT_HINT.test(probe) && !/[。；;]$/.test(rawText)) continue;

    // 第一行如果是文档标题（如“XX 课程论文要求”），跳过，不当作条款
    if (!seenAnyLine && isDocumentTitle(probe, false)) {
      seenAnyLine = true;
      continue;
    }
    seenAnyLine = true;

    // 分组标题：只记录分组，不当作条款（优先用去空白的版本，PPT 常把“基 本 要 求”拆开）
    const groupCandidate = isGroupHeader(probe) ? probe : (isGroupHeader(rawText) ? rawText : '');
    if (groupCandidate) {
      const group = cleanGroupName(groupCandidate);
      if (group) {
        if (!groups.includes(group)) groups.push(group);
        currentGroup = group;
      }
      continue;
    }

    // 引导语（“必答小问：”）不接下一行，否则会连成假条款
    if (isInstructionPreamble(rawText)) continue;

    // PDF/PPT 断行：行尾是“不少于 / 包括 / ：”，把下一行接回来；偏移仍指向原文
    let workText = rawText;
    let workStart = line.start;
    if (DANGLING_CUE.test(probe) && lineIndex + 1 < lines.length) {
      const next = lines[lineIndex + 1];
      const nextProbe = probeText(next.text);
      // “需要提交的材料包括”后面直接跟编号列表：引导语本身不单独成条
      if (nextProbe && LIST_MARKER_PATTERN.test(nextProbe) && /(?:包括|包含|如下|以下|[:：])$/.test(probe)) continue;
      if (
        next.text &&
        nextProbe &&
        !isGroupHeader(nextProbe) &&
        !LIST_MARKER_PATTERN.test(nextProbe) &&
        !PAGE_NUMBER.test(nextProbe) &&
        !SLIDE_MARKER.test(nextProbe) &&
        !META_FIELD.test(next.text)
      ) {
        workText = source.slice(line.start, next.end);
        lineIndex += 1;
      }
    }

    const { text: withoutMarker, offset: markerOffset, marker } = stripListMarker(workText);
    if (!withoutMarker.trim()) continue;
    if (isInstructionPreamble(withoutMarker)) continue;
    if (SKIP_SENTENCE.test(withoutMarker) && !parseMetric(withoutMarker)) continue;

    const baseStart = workStart + markerOffset;

    // 行首已有编号：先看行内是否还有 1）2）3） 这种并列小项
    const inline = findInlineNumbered(withoutMarker);
    if (inline.length >= 2) {
      const segments = splitInlineNumbered(withoutMarker);
      for (const segment of segments || []) {
        pushClause(
          { text: segment.text, start: baseStart + segment.start, end: baseStart + segment.end },
          { lineNumber: line.lineNumber, marker: segment.marker },
        );
      }
      continue;
    }

    // 结构清单：正文结构完整：摘要、关键词、……
    const structureList = splitStructureList(withoutMarker, baseStart);
    if (structureList) {
      for (const item of structureList.items) {
        const concepts = findConceptIds(item.text);
        pushClause(item, {
          concepts,
          kind: 'structure',
          isStructureItem: true,
          title: makeTitle(item.text, concepts, null, true),
          lineNumber: line.lineNumber,
          marker,
        });
      }
      if (structureList.leftover.length) {
        // 列表有没被拆干净的尾巴，给一条“待确认”的补充条款，避免悄悄丢掉要求
        const leftoverText = structureList.leftover.join('、');
        const at = withoutMarker.indexOf(leftoverText);
        if (at !== -1) {
          pushClause(
            {
              text: `结构还提到：${leftoverText}`,
              start: baseStart + at,
              end: baseStart + at + leftoverText.length,
            },
            { kind: 'structure', lineNumber: line.lineNumber },
          );
        }
      }
      continue;
    }

    // 普通行：先按句切开，再看每句里是否混着字数/文献指标
    const pushWithMetrics = (text, start, end) => {
      const parts = splitMetricPart(text, start);
      if (parts) {
        for (const part of parts) {
          // 拆出来的评分权重片段（内容 40%，结构 30%）不是可核对的条款
          const partProbe = probeText(part.text);
          if (!parseMetric(part.text) && (WEIGHT_ROW.test(partProbe) || WEIGHT_ROW_MULTI.test(partProbe))) continue;
          pushClause(part, { lineNumber: line.lineNumber, marker });
        }
        return;
      }
      pushClause({ text, start, end }, { lineNumber: line.lineNumber, marker });
    };

    const sentences = splitSentences(withoutMarker);
    const meaningful = sentences.filter((sentence) => sentence.text.trim().length >= 6);
    if (meaningful.length >= 2) {
      for (const sentence of meaningful) {
        pushWithMetrics(sentence.text, baseStart + sentence.start, baseStart + sentence.end);
      }
    } else {
      pushWithMetrics(withoutMarker, baseStart, baseStart + withoutMarker.length);
    }
  }

  // 去重：同一条要求偶尔在通知里出现两次
  const seen = new Set();
  const unique = [];
  for (const clause of clauses) {
    const key = clause.title + '|' + clause.quote.slice(0, 40);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(clause);
  }
  unique.forEach((clause, index) => {
    clause.id = `c_${index + 1}`;
    clause.index = index;
  });

  return {
    clauses: unique,
    groups,
    warnings: buildWarnings(source, unique),
    stats: {
      clauseCount: unique.length,
      structureCount: unique.filter((item) => item.kind === 'structure').length,
      metricCount: unique.filter((item) => item.metric).length,
      characterCount: source.trim().length,
    },
  };
}

/** 从任意外部文本（例如模型返回）按行拆出候选条款，供模型路径复用。 */
export function extractClausesFromLines(lines = []) {
  const result = [];
  for (const line of lines) {
    const text = String(line ?? '').trim();
    if (!text || text.length < 4) continue;
    const concepts = findConceptIds(text);
    const metric = parseMetric(text);
    result.push({
      title: makeTitle(text, concepts, metric),
      quote: text,
      concepts,
      kind: classifyKind(text, concepts, metric),
      metric,
    });
  }
  return result;
}
