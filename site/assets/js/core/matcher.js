/**
 * matcher.js — 把条款与草稿段落对照（纯规则，无网络）
 *
 * 状态只有三种，措辞刻意保守：
 *   covered → 「可能已覆盖」
 *   pending → 「待确认」
 *   missing → 「暂未见对应段落」
 *
 * 宁可把不确定的判成 pending，也不把漏项判成 covered。
 */

import {
  countWordsApprox,
  matchableText,
  compactForMatch,
  normalizeHeadingName,
  stripMarkdownForCount,
  snippetAround,
} from './text.js';
import {
  getConcept,
  isSectionConcept,
  isSelfCheckConcept,
  hasUnfinishedMarker,
  extractFallbackTerms,
  CONJUNCTION_PATTERN,
  SECTION_NAMES,
} from '../data/lexicon.js';

export const STATUS_LABELS = {
  covered: '可能已覆盖',
  pending: '待确认',
  missing: '暂未见对应段落',
};

export const STATUS_DESCRIPTIONS = {
  covered: '在草稿里找到了对应的小节或内容，仍建议你最后扫一眼。',
  pending: '规则只能找到部分线索，或这条要求本身无法从正文判断，需要你核对。',
  missing: '草稿里暂时没有找到对应内容，可能是漏项，也可能换了说法。',
};

const CUE_RE = /(分析|说明|记录|讨论|计算|给出|列出|完成|写出|附上|标注|回答|复述|对比|解释|总结|建议|展示|提交)/;
// 词表没覆盖的排版细则：正文里永远无法证明，直接进“提交前自查”。
const FORMAT_HINT = /(双栏|单栏|栏宽|磅|毫米|厘米|cm|加粗|斜体|下划线|首行缩进|悬挂缩进|标题层级|页边距|装订线|奇数页|偶数页|分页|编号格式|脚注|尾注)/i;
// 限制类要求：只能说明草稿里没出现相关内容，不能替用户担保“没违反”。
const NEGATION_PATTERN = /(?:不得|不能|禁止|严禁|切勿|避免|不许|不可|不含|不包括|不计入|不包含|除外)/;
const HEADING_MAX = 28;
const GENERIC_TERMS = new Set([
  '要求', '内容', '格式', '提交', '包括', '包含', '需要', '必须', '完成', '进行',
  '以及', '相关', '说明', '分析', '讨论', '写作', '全文', '一份', '本次', '作业',
  '报告', '论文', '文档', '文件', '使用', '采用', '符合', '按照', '以上', '以下',
  '至少', '不少于', '评分', '标准', '整体', '正文', '结构', '小问', '问题',
]);

function isHeadingParagraph(paragraph) {
  if (!paragraph) return false;
  const text = paragraph.text.trim();
  // 表格行（| a | b |）是正文数据，不是小节标题
  if (text.includes('|')) return false;
  // 含“还没做 / 待补充”等未完成措辞的短行是正文，不是小节标题。
  if (hasUnfinishedMarker(text)) return false;
  if (paragraph.isHeading) return true;
  // “关键词：图书馆；数字资源”这类“标签 + 内容”行是正文，不是空小节标题
  const colon = text.search(/[：:]/);
  if (colon !== -1 && text.slice(colon + 1).trim().length >= 6) return false;
  return text.length <= HEADING_MAX && !/[。！？!?]/.test(text);
}

/** 标题下面是否有正文；下一段还是标题（或没有下一段）就算空小节。 */
function sectionHasContent(paragraphs, index) {
  const next = paragraphs[index + 1];
  if (!next) return false;
  if (isHeadingParagraph(next)) return false;
  return Boolean(next.text.trim());
}

/** 小节标题下面正文的总长度（到下一个标题为止）。 */
function sectionBodyLength(paragraphs, headingIndex) {
  let total = 0;
  for (let index = headingIndex + 1; index < paragraphs.length; index += 1) {
    if (isHeadingParagraph(paragraphs[index])) break;
    total += paragraphs[index].text.trim().length;
  }
  return total;
}

function unfinishedParagraphOf(paragraphs, index) {
  const paragraph = paragraphs[index];
  if (!paragraph) return null;
  if (hasUnfinishedMarker(paragraph.text)) return paragraph;
  if (isHeadingParagraph(paragraph)) {
    const next = paragraphs[index + 1];
    if (next && !isHeadingParagraph(next) && hasUnfinishedMarker(next.text)) return next;
  }
  return null;
}

function paragraphUnfinished(paragraphs, index) {
  return Boolean(unfinishedParagraphOf(paragraphs, index));
}

/**
 * 在段落里找变体。返回 -1 表示只有“压缩空白后”才找到（PDF/PPT 字间空格），
 * 此时偏移量不可用，摘句改用段首。拉丁词要求词边界，避免 Word 命中 words。
 */
function findVariantAt(paragraphText, variant, needleCache) {
  const needle = needleCache ?? matchableText(variant);
  if (!needle) return null;
  const haystack = matchableText(paragraphText);
  const latin = /^[a-z0-9.+-]+$/.test(needle) && /[a-z]/.test(needle);
  let at = haystack.indexOf(needle);
  while (at !== -1 && latin) {
    const before = at === 0 ? '' : haystack[at - 1];
    const after = haystack[at + needle.length] || '';
    if (!/[a-z]/.test(before) && !/[a-z]/.test(after)) break;
    at = haystack.indexOf(needle, at + 1);
  }
  if (at !== -1) return at;
  // 压缩空白后再找一次；拉丁词仍要边界，避免 PEST 命中 pesticide
  const compactHay = compactForMatch(paragraphText);
  const compactNeedle = compactForMatch(variant);
  let compactAt = compactHay.indexOf(compactNeedle);
  while (compactAt !== -1 && latin) {
    const before = compactAt === 0 ? '' : compactHay[compactAt - 1];
    const after = compactHay[compactAt + compactNeedle.length] || '';
    if (!/[a-z]/.test(before) && !/[a-z]/.test(after)) return -1;
    compactAt = compactHay.indexOf(compactNeedle, compactAt + 1);
  }
  return compactAt !== -1 ? -1 : null;
}

/** “关键词：图书馆；数字资源”这类标题与正文写在同一行的写法。 */
function isInlineLabelSection(text, variant) {
  const value = String(text || '').replace(/^\**|\**$/g, '').trim();
  if (!value.startsWith(variant)) return false;
  const rest = value.slice(variant.length);
  return /^[：:]/.test(rest) && rest.slice(1).trim().length >= 4;
}

/** 在草稿段落里找某个概念的最佳证据。 */
function findConceptEvidence(paragraphs, conceptId) {
  const concept = getConcept(conceptId);
  if (!concept) return null;
  const variants = concept.variants;
  const needles = variants.map((variant) => ({ variant, needle: matchableText(variant) }));
  let best = null;

  for (let index = 0; index < paragraphs.length; index += 1) {
    const paragraph = paragraphs[index];
    if (!matchableText(paragraph.text).trim()) continue;

    let hitVariant = '';
    let at = null;
    for (const { variant, needle } of needles) {
      const found = findVariantAt(paragraph.text, variant, needle);
      if (found === null) continue;
      hitVariant = variant;
      at = found;
      break;
    }
    // 概念没有字面出现时，允许用正文写法（单位：mL、n = c × V）兜底
    let patternHit = null;
    if (concept.patterns?.length) {
      for (const pattern of concept.patterns) {
        const match = paragraph.text.match(pattern);
        if (match) {
          patternHit = { index: match.index, length: match[0].length };
          break;
        }
      }
    }
    if (at === null && !patternHit) continue;

    const heading = isHeadingParagraph(paragraph);
    const inlineHeading = Boolean(hitVariant) && !heading && isInlineLabelSection(paragraph.text, hitVariant);
    let score = 0;
    if (heading || inlineHeading) score += 4;
    if (at === 0) score += 1;
    if (paragraph.text.length >= 15) score += 1;
    if (CUE_RE.test(paragraph.text)) score += 1;
    // 只有正文里顺带一提、段落又不长时，明显更弱
    if (!heading && paragraph.text.length < 12) score -= 2;
    if (patternHit) score += 4;
    // 去编号后与概念名完全同名的标题，是最硬的证据
    if (heading && normalizeHeadingName(paragraph.text) === normalizeHeadingName(concept.label)) score += 2;

    if (!best || score > best.score) {
      const unfinishedParagraph = unfinishedParagraphOf(paragraphs, index);
      const anchor = patternHit ? patternHit.index : at;
      const anchorEnd = patternHit ? patternHit.index + patternHit.length : at + hitVariant.length;
      best = {
        paragraphId: paragraph.id,
        paragraphIndex: index,
        variant: hitVariant || concept.label,
        score,
        isHeading: heading || inlineHeading,
        emptySection: heading && !inlineHeading && !sectionHasContent(paragraphs, index),
        unfinished: Boolean(unfinishedParagraph),
        unfinishedSnippet: unfinishedParagraph ? unfinishedParagraph.text.replace(/\s+/g, ' ').slice(0, 34) : '',
        snippet: anchor >= 0 ? snippetAround(paragraph.text, anchor, anchorEnd) : paragraph.text.replace(/\s+/g, ' ').slice(0, 60),
      };
    }
  }
  return best;
}

/** 条款标题本身与草稿某个小节标题同名时，作为结构类证据。 */
function findTitleHeading(clause, paragraphs) {
  const names = new Set(
    [clause.title, clause.quote]
      .map((value) => normalizeHeadingName(String(value ?? '').slice(0, 18)))
      .filter((name) => name.length >= 2),
  );
  if (!names.size) return null;
  for (let index = 0; index < paragraphs.length; index += 1) {
    const paragraph = paragraphs[index];
    if (!isHeadingParagraph(paragraph)) continue;
    if (!names.has(normalizeHeadingName(paragraph.text))) continue;
    return {
      paragraphId: paragraph.id,
      paragraphIndex: index,
      variant: paragraph.text.trim(),
      score: 6,
      isHeading: true,
      emptySection: !sectionHasContent(paragraphs, index),
      unfinished: paragraphUnfinished(paragraphs, index),
      unfinishedSnippet: '',
      snippet: paragraph.text.trim().slice(0, 60),
    };
  }
  return null;
}

function conceptLabel(conceptId) {
  return getConcept(conceptId)?.label || conceptId;
}

function uniqueParagraphs(evidences) {
  return [...new Set(evidences.filter(Boolean).map((item) => item.paragraphId))];
}

function evidenceDetails(evidences) {
  const seen = new Set();
  const details = [];
  for (const evidence of evidences) {
    if (!evidence || seen.has(evidence.paragraphId)) continue;
    seen.add(evidence.paragraphId);
    details.push({
      paragraphId: evidence.paragraphId,
      snippet: evidence.snippet,
      matched: evidence.variant,
      isHeading: evidence.isHeading,
    });
  }
  return details;
}

/** 取某个小节标题下面的正文，用于“摘要 300 字左右”这类带作用域的字数要求。 */
function sectionTextFor(paragraphs, sectionIds) {
  const variants = new Set();
  for (const id of sectionIds) {
    const concept = getConcept(id);
    if (!concept || !concept.section) continue;
    [concept.label, ...concept.variants].forEach((value) => {
      const key = compactForMatch(value);
      if (key) variants.add(key);
    });
  }
  if (!variants.size) return null;
  for (let index = 0; index < paragraphs.length; index += 1) {
    const paragraph = paragraphs[index];
    if (!isHeadingParagraph(paragraph)) continue;
    const name = compactForMatch(paragraph.text);
    if (![...variants].some((key) => name.includes(key))) continue;
    const body = [];
    for (let next = index + 1; next < paragraphs.length; next += 1) {
      if (isHeadingParagraph(paragraphs[next])) break;
      body.push(paragraphs[next].text);
    }
    return { heading: paragraph.text.trim(), text: body.join('\n\n') };
  }
  return null;
}

/** 字数核对（支持“全文 / 某个小节”两种作用域）。 */
function evaluateWordCount(clause, draftText, extraFormat, paragraphs = []) {
  const metric = clause.metric;
  const sectionIds = clause.concepts.filter((id) => isSectionConcept(id));
  let scopeIds = [];
  if (sectionIds.length) {
    // 指标前面出现了小节名（“摘要（200 字左右）”）才算带作用域
    const at = clause.quote.indexOf(metric.raw);
    const headKey = compactForMatch(at === -1 ? '' : clause.quote.slice(0, at + metric.raw.length));
    scopeIds = sectionIds.filter((id) => {
      const concept = getConcept(id);
      if (!concept) return false;
      return [concept.label, ...concept.variants].some((label) => headKey.includes(compactForMatch(label)));
    });
  }
  const scoped = scopeIds.length ? sectionTextFor(paragraphs, scopeIds) : null;
  if (scopeIds.length && !scoped) {
    const names = scopeIds.map((id) => `「${conceptLabel(id)}」`).join('、');
    return {
      evidence: [],
      evidenceDetails: [],
      selfCheck: false,
      autoStatus: 'pending',
      autoReason: `这条字数要求限定在${names}里，但草稿里没找到对应小节标题，规则不能拿全文顶替，请确认。`,
      autoDetail: {
        wordCount: countWordsApprox(stripMarkdownForCount(draftText)),
        required: metric.value,
        op: metric.op,
        scope: `未找到${names}小节`,
      },
    };
  }
  const scopeLabel = scoped ? `「${scoped.heading.slice(0, 12)}」小节` : '';
  const sourceText = scoped ? scoped.text : draftText;
  const count = countWordsApprox(stripMarkdownForCount(sourceText));
  const base = {
    evidence: [],
    evidenceDetails: [],
    selfCheck: false,
    autoDetail: { wordCount: count, required: metric.value, op: metric.op, scope: scopeLabel || '全文' },
  };
  if (scoped && !scoped.text.trim()) {
    return {
      ...base,
      autoStatus: 'missing',
      autoReason: `草稿里${scopeLabel}还没有正文内容，无法核对字数。`,
    };
  }
  if (!sourceText.trim()) {
    return {
      ...base,
      autoStatus: 'missing',
      autoReason: '草稿还是空的，无法核对字数。',
      selfCheck: true,
    };
  }
  const where = scopeLabel ? `${scopeLabel}约 ${count} 字` : `草稿约 ${count} 字`;
  if (metric.op === 'approx') {
    const low = Math.round(metric.value * 0.85);
    const high = Math.round(metric.value * 1.15);
    if (count < low) {
      return {
        ...base,
        autoStatus: 'missing',
        autoReason: `${where}（按汉字 + 英文词粗略统计），要求约 ${metric.value} 字，可能偏少。`,
      };
    }
    if (count > high) {
      return {
        ...base,
        autoStatus: 'pending',
        autoReason: `${where}，按 ±15% 粗略口径可能超过“约 ${metric.value} 字”，请确认。`,
      };
    }
    return {
      ...base,
      autoStatus: 'covered',
      autoReason: `${where}，在“约 ${metric.value} 字”的粗略范围内（按汉字 + 英文词统计）。`,
    };
  }
  if (metric.op === 'lte' || metric.op === 'between') {
    const max = metric.max ?? metric.value;
    if (metric.op === 'between' && count < metric.value) {
      return {
        ...base,
        autoStatus: 'missing',
        autoReason: `${where}（按汉字 + 英文词粗略统计），要求不少于 ${metric.value} 字。`,
      };
    }
    if (count > max * 1.05) {
      return {
        ...base,
        autoStatus: 'pending',
        autoReason: `${where}，可能超过“不超过 ${max} 字”的要求，请确认。`,
      };
    }
    return {
      ...base,
      autoStatus: 'covered',
      autoReason: `${where}，在 ${metric.value}${metric.max ? `–${metric.max}` : ''} 字的要求范围内（粗略口径）。`,
    };
  }
  if (count < metric.value) {
    return {
      ...base,
      autoStatus: 'missing',
      autoReason: `${where}（按汉字 + 英文词粗略统计），要求不少于 ${metric.value} 字。`,
    };
  }
  return {
    ...base,
    autoStatus: 'covered',
    autoReason: `${where}，达到“不少于 ${metric.value} 字”的要求（粗略口径）。`,
    selfCheck: Boolean(extraFormat),
  };
}

/** 参考文献数量：先找“参考文献”小节，再数条目。 */
function countReferences(paragraphs) {
  let headingIndex = -1;
  for (let index = 0; index < paragraphs.length; index += 1) {
    const text = paragraphs[index].text.trim();
    if (isHeadingParagraph(paragraphs[index]) && /^(参考文献|引用文献|references)/i.test(text)) {
      headingIndex = index;
      break;
    }
  }
  if (headingIndex === -1) {
    return { count: 0, foreignCount: 0, recentCount: 0, journalCount: 0, recentJournalCount: 0, found: false, headingId: null };
  }

  let count = 0;
  let foreignCount = 0;
  let recentCount = 0;
  let journalCount = 0;
  let recentJournalCount = 0;
  const recentFloor = new Date().getFullYear() - 5;
  // 参考文献条目本身也是“短行无句号”，不能拿 isHeadingParagraph 直接截断；
  // 只有真正的后续小节标题（附录 / 致谢 / …）才停止计数。
  const boundaryNames = new Set([...SECTION_NAMES].map((name) => compactForMatch(name)));
  for (let index = headingIndex + 1; index < paragraphs.length; index += 1) {
    const paragraph = paragraphs[index];
    if (isHeadingParagraph(paragraph) && boundaryNames.has(normalizeHeadingName(paragraph.text))) break;
    const lines = paragraph.text.split('\n').map((line) => line.trim()).filter(Boolean);
    for (const line of lines) {
      if (line.length < 6) continue;
      count += 1;
      const latinWords = line.match(/[A-Za-z]{2,}/g) || [];
      if (/^[A-Za-z]/.test(line) || latinWords.length >= 3) foreignCount += 1;
      const years = (line.match(/(?:19|20)\d{2}/g) || []).map(Number);
      const isRecent = years.length > 0 && Math.max(...years) >= recentFloor;
      if (isRecent) recentCount += 1;
      // [J] / 期刊 / 学报 这类标记才算期刊论文，专著、网页不算进去
      if (/\[J\]|期刊|学报|杂志|journal/i.test(line)) {
        journalCount += 1;
        if (isRecent) recentJournalCount += 1;
      }
    }
  }
  return { count, foreignCount, recentCount, journalCount, recentJournalCount, found: true, headingId: paragraphs[headingIndex].id };
}

function evaluateRefCount(clause, paragraphs, extraFormat) {
  const metric = clause.metric;
  const info = countReferences(paragraphs);
  // “其中外文文献不少于 3 篇”只对指标附近的措辞生效
  const at = clause.quote.indexOf(metric.raw);
  const around = clause.quote.slice(Math.max(0, at - 10), at + metric.raw.length);
  const foreign = /(?:外文|英文|外语|foreign)/.test(around);
  const journal = !foreign && /期刊|学报|核心期刊/.test(clause.title + clause.quote);
  const recent = !foreign && /近[一二三四五六七八九十两\d]+年/.test(clause.quote);
  const actual = foreign
    ? info.foreignCount
    : journal
      ? (recent ? info.recentJournalCount : info.journalCount)
      : (recent ? info.recentCount : info.count);
  const label = foreign ? '英文文献' : journal ? (recent ? '近五年期刊文献' : '期刊文献') : (recent ? '近五年文献' : '参考文献');
  const scopeText = recent ? '“参考文献”里' : '“参考文献”部分';
  const base = {
    evidence: info.headingId ? [info.headingId] : [],
    evidenceDetails: [],
    selfCheck: Boolean(extraFormat),
    autoDetail: {
      refCount: actual,
      totalCount: info.count,
      recentCount: info.recentCount,
      journalCount: info.journalCount,
      required: metric.value,
      found: info.found,
      foreign,
      recent,
      journal,
    },
  };
  if (!info.found) {
    return {
      ...base,
      autoStatus: 'missing',
      autoReason: `草稿里没有找到“参考文献”小节，要求${label}不少于 ${metric.value} 篇。`,
    };
  }
  if (actual < metric.value) {
    return {
      ...base,
      autoStatus: 'missing',
      autoReason: `${scopeText}有 ${actual} 条${label}（按参考文献条目统计），要求不少于 ${metric.value} 篇。`,
    };
  }
  return {
    ...base,
    autoStatus: extraFormat ? 'pending' : 'covered',
    autoReason: extraFormat
      ? `${scopeText}有 ${actual} 条${label}，数量看起来够了；但著录格式无法从正文判断，请自查。`
      : `${scopeText}有 ${actual} 条${label}，达到“不少于 ${metric.value} 篇”的要求。`,
  };
}

/** 结构类：必须有对应小节标题；组合词拆开分别核验。 */
function evaluateStructure(clause, paragraphs) {
  const sectionConcepts = clause.concepts.filter((id) => isSectionConcept(id));

  if (!sectionConcepts.length) {
    const heading = findTitleHeading(clause, paragraphs);
    if (heading && !heading.emptySection && !heading.unfinished) {
      return {
        autoStatus: 'covered',
        autoReason: `草稿里有同名小节「${heading.variant}」，与这条要求对应。`,
        evidence: [heading.paragraphId],
        evidenceDetails: evidenceDetails([heading]),
        selfCheck: false,
      };
    }
    if (heading && heading.emptySection) {
      return {
        autoStatus: 'pending',
        autoReason: `草稿里有「${heading.variant}」小节标题，但下面还没有正文内容，先按待确认处理。`,
        evidence: [heading.paragraphId],
        evidenceDetails: evidenceDetails([heading]),
        selfCheck: false,
      };
    }
    return {
      autoStatus: 'pending',
      autoReason: '这条要求说的是整体结构，但规则没有识别出具体小节，需要你手动核对。',
      evidence: [],
      evidenceDetails: [],
      selfCheck: true,
    };
  }

  const titleHeading = sectionConcepts.length === 1 ? findTitleHeading(clause, paragraphs) : null;
  const checked = sectionConcepts.map((id) => ({ id, evidence: findConceptEvidence(paragraphs, id) || titleHeading }));
  const covered = checked.filter((item) => item.evidence && item.evidence.score >= 4 && !item.evidence.unfinished && !item.evidence.emptySection);
  const weak = checked.filter((item) => item.evidence && (item.evidence.score < 4 || item.evidence.unfinished || item.evidence.emptySection));
  const missing = checked.filter((item) => !item.evidence);
  const allEvidence = checked.map((item) => item.evidence);
  const labels = (items) => items.map((item) => `「${conceptLabel(item.id)}」`).join('、');
  const coveredLabels = covered.map((item) => `「${conceptLabel(item.id)}」`).join('、');
  // 多个概念只由同一个小节标题承接时，正文未必分别写到，不能直接判“可能已覆盖”。
  // 只对真正用“与/和/、”连接多个要求的条款生效，避免把一个概念的同义变体误当成两个要求。
  const sharedHeadingOnly =
    checked.length > 1 &&
    CONJUNCTION_PATTERN.test(clause.title + clause.quote) &&
    covered.length > 1 &&
    covered.length === checked.length &&
    !missing.length &&
    !weak.length &&
    new Set(covered.map((item) => item.evidence.paragraphId)).size < covered.length &&
    covered.every((item) => item.evidence.isHeading) &&
    Math.max(...covered.map((item) => sectionBodyLength(paragraphs, item.evidence.paragraphIndex))) < 40;

  if (!missing.length && !weak.length && !sharedHeadingOnly) {
    const headingIds = new Set(covered.map((item) => item.evidence.paragraphId));
    const sharedHeading = covered.length > 1 && headingIds.size < covered.length && covered.every((item) => item.evidence.isHeading);
    const reason = sharedHeading
      ? `草稿的「${covered[0].evidence.variant}」小节同时承接了${coveredLabels}的要求，小节里有正文，按可能已覆盖处理。`
      : `草稿中${coveredLabels}小节与这条要求对应。`;
    return {
      autoStatus: 'covered',
      autoReason: reason,
      evidence: uniqueParagraphs(allEvidence),
      evidenceDetails: evidenceDetails(allEvidence),
      selfCheck: false,
    };
  }

  if (sharedHeadingOnly) {
    return {
      autoStatus: 'pending',
      autoReason: `草稿只在同一个小节标题里同时出现了${coveredLabels}，正文是否分别写到，还需要你确认。`,
      evidence: uniqueParagraphs(covered.map((item) => item.evidence)),
      evidenceDetails: evidenceDetails(covered.map((item) => item.evidence)),
      selfCheck: false,
    };
  }

  if (covered.length) {
    return {
      autoStatus: 'pending',
      autoReason: `草稿有${coveredLabels}，但${labels([...weak, ...missing])}还找不到对应小节，请确认是否漏项。`,
      evidence: uniqueParagraphs(covered.map((item) => item.evidence)),
      evidenceDetails: evidenceDetails(covered.map((item) => item.evidence)),
      selfCheck: false,
    };
  }

  if (weak.length) {
    const unfinished = weak.find((item) => item.evidence?.unfinished);
    if (unfinished) {
      const marker = unfinished.evidence.unfinishedSnippet || unfinished.evidence.snippet;
      return {
        autoStatus: 'pending',
        autoReason: `草稿提到了${labels(weak)}，但对应段落写有「${marker.slice(0, 26)}」这类未完成标记，可能还没写完。`,
        evidence: uniqueParagraphs(weak.map((item) => item.evidence)),
        evidenceDetails: evidenceDetails(weak.map((item) => item.evidence)),
        selfCheck: false,
      };
    }
    const empty = weak.find((item) => item.evidence?.emptySection);
    if (empty) {
      return {
        autoStatus: 'pending',
        autoReason: `草稿里有${labels(weak)}小节标题，但下面还没有正文内容，先按待确认处理。`,
        evidence: uniqueParagraphs(weak.map((item) => item.evidence)),
        evidenceDetails: evidenceDetails(weak.map((item) => item.evidence)),
        selfCheck: false,
      };
    }
    return {
      autoStatus: 'pending',
      autoReason: `草稿正文提到了${labels(weak)}，但没找到对应的小节标题，可能只是顺带一提。`,
      evidence: uniqueParagraphs(weak.map((item) => item.evidence)),
      evidenceDetails: evidenceDetails(weak.map((item) => item.evidence)),
      selfCheck: false,
    };
  }

  return {
    autoStatus: 'missing',
    autoReason: `草稿中暂未见${labels(checked)}对应的小节标题或内容，可能漏了。`,
    evidence: [],
    evidenceDetails: [],
    selfCheck: false,
  };
}

/** 内容类：正文里有实质对应就算可能覆盖；只有一句提及算待确认。 */
function evaluateContent(clause, paragraphs) {
  const concepts = clause.concepts.filter((id) => getConcept(id) && !isSelfCheckConcept(id));
  const checked = concepts.map((id) => ({ id, evidence: findConceptEvidence(paragraphs, id) }));
  const matched = checked.filter((item) => item.evidence);
  const allEvidence = matched.map((item) => item.evidence);
  const composite = checked.length > 1 && CONJUNCTION_PATTERN.test(clause.title + clause.quote);

  if (!matched.length) return null; // 交给兜底关键词

  const strong = matched.filter((item) => item.evidence.score >= 4 && !item.evidence.unfinished && !item.evidence.emptySection);
  const weak = matched.filter((item) => item.evidence.score < 4 || item.evidence.unfinished || item.evidence.emptySection);

  if (composite) {
    const labels = (items) => items.map((item) => `「${conceptLabel(item.id)}」`).join('、');
    const sharedHeadingOnly =
      strong.length === checked.length &&
      strong.length > 1 &&
      new Set(strong.map((item) => item.evidence.paragraphId)).size < strong.length &&
      strong.every((item) => item.evidence.isHeading) &&
      Math.max(...strong.map((item) => sectionBodyLength(paragraphs, item.evidence.paragraphIndex))) < 40;
    if (strong.length === checked.length && !sharedHeadingOnly) {
      return {
        autoStatus: 'covered',
        autoReason: `草稿中${labels(checked)}对应的内容都找到了。`,
        evidence: uniqueParagraphs(allEvidence),
        evidenceDetails: evidenceDetails(allEvidence),
        selfCheck: false,
      };
    }
    if (sharedHeadingOnly) {
      return {
        autoStatus: 'pending',
        autoReason: `草稿只在同一个小节标题里同时出现了${labels(strong)}，正文是否分别写到，还需要你确认。`,
        evidence: uniqueParagraphs(strong.map((item) => item.evidence)),
        evidenceDetails: evidenceDetails(strong.map((item) => item.evidence)),
        selfCheck: false,
      };
    }
    const strongIds = new Set(strong.map((item) => item.id));
    const absent = checked.filter((item) => !strongIds.has(item.id));
    if (strong.length) {
      // 主体内容已经找到，只差其中一个分项：判“可能已覆盖”，但把缺的那一项单独提示出来，
      // 不能因为一个限定词没写就把整条打成“待确认”，也不能假装全都写了。
      return {
        autoStatus: 'covered',
        autoReason: `草稿有${labels(strong)}相关内容；${labels(absent)}还没有找到明确对应，提交前请确认。`,
        caveat: `未见${labels(absent)}`,
        evidence: uniqueParagraphs(strong.map((item) => item.evidence)),
        evidenceDetails: evidenceDetails(strong.map((item) => item.evidence)),
        selfCheck: false,
      };
    }
    return {
      autoStatus: 'pending',
      autoReason: `草稿只顺带提到${labels(matched)}，没有看到分别写到的内容，需要你核对。`,
      evidence: uniqueParagraphs(allEvidence),
      evidenceDetails: evidenceDetails(allEvidence),
      selfCheck: false,
    };
  }

  const best = strong[0] || weak[0];
  if (weak.some((item) => item.evidence.unfinished)) {
    return {
      autoStatus: 'pending',
      autoReason: `草稿提到了「${conceptLabel(weak[0].id)}」，但对应段落含「暂略 / 待补充」这类未完成标记，可能还没写完。`,
      evidence: uniqueParagraphs(allEvidence),
      evidenceDetails: evidenceDetails(allEvidence),
      selfCheck: false,
    };
  }
  if (weak.some((item) => item.evidence.emptySection)) {
    return {
      autoStatus: 'pending',
      autoReason: `草稿里有「${conceptLabel(weak[0].id)}」小节标题，但下面还没有正文内容，先按待确认处理。`,
      evidence: uniqueParagraphs(allEvidence),
      evidenceDetails: evidenceDetails(allEvidence),
      selfCheck: false,
    };
  }
  if (strong.length) {
    return {
      autoStatus: 'covered',
      autoReason: `草稿里找到了「${best.evidence.variant}」相关段落，可能覆盖了这条要求。`,
      evidence: uniqueParagraphs([best.evidence]),
      evidenceDetails: evidenceDetails([best.evidence]),
      selfCheck: false,
    };
  }
  return {
    autoStatus: 'pending',
    autoReason: `草稿只顺带提到「${best.evidence.variant}」，没有看到足够具体的对应内容，需要你核对。`,
    evidence: uniqueParagraphs(allEvidence),
    evidenceDetails: evidenceDetails(allEvidence),
    selfCheck: false,
  };
}

/** 必答小问：找到题号再判断是否作答。 */
function evaluateQuestion(clause, paragraphs) {
  const text = clause.quote;
  const looksLikeQuestion = /[？?]|小问|第[一二三四五六七八九十\d]+问|回答|作答|请.{0,8}(?:说明|分析|给出|列出|简述|回答|比较)/.test(text);
  if (!looksLikeQuestion) return null;
  const questionNumber = text.match(/第([一二三四五六七八九十\d]+)问/);
  const tokens = [];
  if (questionNumber) {
    tokens.push(`第${questionNumber[1]}问`, `（${questionNumber[1]}）`, `(${questionNumber[1]})`, `${questionNumber[1]}、`, `${questionNumber[1]}.`);
  }
  const listNumber = text.match(/^[（(]?(\d{1,2})[)）.、]/) || String(clause.marker || '').match(/[（(]?(\d{1,2})[)）.、]?/);
  if (listNumber) {
    tokens.push(`第${listNumber[1]}问`, `（${listNumber[1]}）`, `(${listNumber[1]})`, `${listNumber[1]}、`, `${listNumber[1]}.`);
  }
  if (!tokens.length) return null;

  for (let index = 0; index < paragraphs.length; index += 1) {
    const paragraph = paragraphs[index];
    const haystack = matchableText(paragraph.text);
    if (!tokens.some((token) => haystack.includes(matchableText(token)))) continue;
    if (hasUnfinishedMarker(paragraph.text)) {
      return {
        autoStatus: 'missing',
        autoReason: `草稿里对应题号的段落写有「${paragraph.text.replace(/\s+/g, ' ').slice(0, 30)}」，看起来尚未作答。`,
        evidence: [paragraph.id],
        evidenceDetails: [{ paragraphId: paragraph.id, snippet: paragraph.text.slice(0, 60), matched: tokens[0], isHeading: false }],
        selfCheck: false,
      };
    }
    return {
      autoStatus: 'pending',
      autoReason: `草稿里找到了「${tokens[0]}」相关段落，但规则无法判断是否答完整，请核对。`,
      evidence: [paragraph.id],
      evidenceDetails: [{ paragraphId: paragraph.id, snippet: paragraph.text.slice(0, 60), matched: tokens[0], isHeading: false }],
      selfCheck: false,
    };
  }

  return {
    autoStatus: 'missing',
    autoReason: `草稿里暂未见「${tokens[0]}」的作答。`,
    evidence: [],
    evidenceDetails: [],
    selfCheck: false,
  };
}

/** 兜底：按标题/摘句里的关键词找可能相关段落；最多给待确认。 */
function evaluateFallback(clause, paragraphs) {
  // 「正文中用 [1] 标注」这类要求：正文里出现编号引用就算对上，编号与条目是否一致留给用户核对
  if (/\[1\]|\[n\]|上标|编号标注|注明出处|标注出处/.test(clause.quote) && !/页码/.test(clause.quote)) {
    const requiresMarker = /\[1\]|\[n\]|上标|编号标注/.test(clause.quote);
    const refIndex = paragraphs.findIndex((paragraph) => isHeadingParagraph(paragraph) && /^(参考文献|引用文献|references)/i.test(paragraph.text.trim()));
    for (let index = 0; index < paragraphs.length; index += 1) {
      if (refIndex !== -1 && index >= refIndex) break;
      const paragraph = paragraphs[index];
      const marker = paragraph.text.match(/\[\d{1,3}\]/);
      if (!marker) continue;
      return {
        autoStatus: requiresMarker ? 'covered' : 'pending',
        autoReason: requiresMarker
          ? `正文里出现了 ${marker[0]} 这类编号引用，可能是按文献序号标注的；编号与文末条目是否一一对应，请再核对。`
          : `正文里已经有 ${marker[0]} 这类编号引用，出处看起来是注明的；是否每处引用都标全，请再核对。`,
        evidence: [paragraph.id],
        evidenceDetails: [{
          paragraphId: paragraph.id,
          snippet: snippetAround(paragraph.text, marker.index, marker.index + marker[0].length),
          matched: marker[0],
          isHeading: false,
        }],
        selfCheck: false,
      };
    }
  }

  // PPT 常把要求写成短条目，条目名与条款标题相同：小节存在且有内容就算对应上
  const titleKey = normalizeHeadingName(String(clause.title ?? '').slice(0, 20));
  if (titleKey.length >= 4) {
    for (let index = 0; index < paragraphs.length; index += 1) {
      const paragraph = paragraphs[index];
      if (!isHeadingParagraph(paragraph) || hasUnfinishedMarker(paragraph.text)) continue;
      const headingKey = normalizeHeadingName(paragraph.text);
      if (!headingKey.startsWith(titleKey)) continue;
      const hasOwnBody = headingKey.length >= titleKey.length + 8;
      const hasBody = sectionHasContent(paragraphs, index);
      if (!hasOwnBody && !hasBody) continue;
      if (hasOwnBody && !hasBody) {
        return {
          autoStatus: 'pending',
          autoReason: `草稿里有与「${clause.title}」同名的条目，但下面还没有正文内容，先按待确认处理。`,
          evidence: [paragraph.id],
          evidenceDetails: [{
            paragraphId: paragraph.id,
            snippet: paragraph.text.replace(/\s+/g, ' ').slice(0, 60),
            matched: clause.title,
            isHeading: true,
          }],
          selfCheck: false,
        };
      }
      return {
        autoStatus: 'covered',
        autoReason: `草稿里有与「${clause.title}」对应的小节，且下面有正文内容。`,
        evidence: [paragraph.id],
        evidenceDetails: [{
          paragraphId: paragraph.id,
          snippet: paragraph.text.replace(/\s+/g, ' ').slice(0, 60),
          matched: clause.title,
          isHeading: true,
        }],
        selfCheck: false,
      };
    }
  }

  const terms = extractFallbackTerms(`${clause.title} ${clause.quote}`)
    .filter((term) => term.length >= 2 && !GENERIC_TERMS.has(term))
    .sort((a, b) => b.length - a.length)
    .slice(0, 24);
  if (!terms.length) {
    return {
      autoStatus: 'missing',
      autoReason: '规则没能从这条要求里提取出可搜索的关键词，建议手动判断。',
      evidence: [],
      evidenceDetails: [],
      selfCheck: true,
    };
  }

  let best = null;
  for (const paragraph of paragraphs) {
    const haystack = matchableText(paragraph.text);
    const hits = terms.filter((term) => haystack.includes(matchableText(term)));
    const distinct = [...new Set(hits)];
    const longHit = distinct.some((term) => term.length >= 4);
    if (!distinct.length) continue;
    const score = distinct.length + (longHit ? 1 : 0) + (isHeadingParagraph(paragraph) ? 0.5 : 0);
    if (!best || score > best.score) {
      best = { paragraph, terms: distinct, score };
    }
  }

  if (best && (best.terms.length >= 2 || best.terms.some((term) => term.length >= 4))) {
    const hasUnfinished = hasUnfinishedMarker(best.paragraph.text);
    return {
      autoStatus: 'pending',
      autoReason: hasUnfinished
        ? `按关键词「${best.terms.slice(0, 3).join('、')}」找到了可能相关的段落，但段内写有未完成标记。`
        : `按关键词「${best.terms.slice(0, 3).join('、')}」找到了可能相关的段落，但规则无法确认是否完整回应，请核对。`,
      evidence: [best.paragraph.id],
      evidenceDetails: [{ paragraphId: best.paragraph.id, snippet: best.paragraph.text.slice(0, 60), matched: best.terms[0], isHeading: isHeadingParagraph(best.paragraph) }],
      selfCheck: false,
    };
  }

  return {
    autoStatus: 'missing',
    autoReason: `按关键词「${terms.slice(0, 3).join('、')}」浏览草稿，暂未见明显对应的段落。`,
    evidence: [],
    evidenceDetails: [],
    selfCheck: false,
  };
}

function evaluateSelfCheck(clause) {
  const labels = clause.concepts
    .map((id) => getConcept(id)?.label)
    .filter(Boolean);
  const subject = labels.length ? `「${[...new Set(labels)].join('、')}」` : '格式与提交';
  return {
    autoStatus: 'pending',
    autoReason: `${subject}这类要求无法从草稿正文判断，请在提交前对照检查。`,
    evidence: [],
    evidenceDetails: [],
    selfCheck: true,
  };
}

/**
 * 对照入口。
 * @param {Array} clauses extractClauses().clauses
 * @param {Array} paragraphs splitParagraphs(draft)
 * @param {{draftText?: string, requirementText?: string}} options
 */
export function matchClauses(clauses = [], paragraphs = [], options = {}) {
  const draftText = options.draftText ?? '';
  const warnings = [];
  if (!draftText.trim()) {
    warnings.push({
      code: 'empty-draft',
      title: '草稿为空',
      reason: '没有草稿就无法对照段落。',
      fix: '把作业草稿粘贴到「我的草稿」，或点「加载示例」。',
    });
  } else if (paragraphs.length > 0 && draftText.trim().length < 30) {
    warnings.push({
      code: 'short-draft',
      title: '草稿很短',
      reason: `草稿只有 ${draftText.trim().length} 个字符，对照结果可能大多是“暂未见”。`,
      fix: '确认「我的草稿」里是完整草稿，而不是标题或提纲。',
    });
  }

  const results = clauses.map((clause) => {
    const formatConcepts = clause.concepts.filter((id) => isSelfCheckConcept(id) && id !== 'wordCount' && id !== 'refCount');
    const extraFormat = formatConcepts.length > 0;
    const contentConcepts = clause.concepts.filter((id) => !isSelfCheckConcept(id));
    let outcome = null;

    if (clause.metric?.type === 'wordCount') {
      outcome = evaluateWordCount(clause, draftText, extraFormat, paragraphs);
    } else if (clause.metric?.type === 'refCount') {
      outcome = evaluateRefCount(clause, paragraphs, extraFormat);
    } else if (clause.kind === 'format' || clause.kind === 'submission' || clause.concepts.some((id) => isSelfCheckConcept(id))) {
      outcome = evaluateSelfCheck(clause);
    } else if (FORMAT_HINT.test(clause.quote) && !contentConcepts.length) {
      outcome = evaluateSelfCheck(clause);
    } else if (clause.kind === 'structure') {
      outcome = evaluateStructure(clause, paragraphs);
    } else if (clause.kind === 'question') {
      outcome = evaluateQuestion(clause, paragraphs) || evaluateContent(clause, paragraphs) || evaluateFallback(clause, paragraphs);
    } else {
      outcome = evaluateContent(clause, paragraphs) || evaluateQuestion(clause, paragraphs) || evaluateFallback(clause, paragraphs);
    }

    // “不得/禁止…”类要求，规则最多只能说明草稿里没出现相关表述，不能替用户担保
    if (outcome.autoStatus === 'missing' && !clause.metric && NEGATION_PATTERN.test(clause.quote)) {
      const word = clause.quote.match(NEGATION_PATTERN)[0];
      outcome = {
        ...outcome,
        autoStatus: 'pending',
        autoReason: `这是限制类要求（“${word}…”），草稿里暂时没找到相关表述，是否违反需要你自己判断。`,
        selfCheck: true,
      };
    }

    // 过短又不带要求动词的行，多半是 PPT 小节名/占位语，不该判成“暂未见”
    if (
      outcome.autoStatus === 'missing' &&
      !clause.concepts.length &&
      !clause.metric &&
      clause.quote.replace(/\s/g, '').length <= 8 &&
      !/(?:提交|包括|包含|至少|不得|需要|要求|说明|使用|完成|给出|写)/.test(clause.quote)
    ) {
      outcome = {
        ...outcome,
        autoStatus: 'pending',
        autoReason: '这一行更像小节标题或占位语，不确定是否要单独核对，请确认。',
        selfCheck: true,
      };
    }

    const status = outcome.autoStatus;
    return {
      ...clause,
      autoStatus: status,
      autoReason: outcome.autoReason,
      autoDetail: outcome.autoDetail || null,
      caveat: outcome.caveat || '',
      evidence: outcome.evidence || [],
      evidenceDetails: outcome.evidenceDetails || [],
      selfCheck: Boolean(outcome.selfCheck) || Boolean(extraFormat && status !== 'missing'),
      status,
      statusSource: 'auto',
      reviewed: false,
      note: '',
      manualParagraphIds: [],
    };
  });

  const stats = summarize(results);
  return {
    results,
    stats,
    warnings,
    metrics: {
      wordCount: countWordsApprox(stripMarkdownForCount(draftText)),
      refCount: countReferences(paragraphs).count,
    },
  };
}

/** 结果统计。 */
export function summarize(results = []) {
  const total = results.length;
  const count = (status) => results.filter((item) => item.status === status).length;
  const reviewed = results.filter((item) => item.reviewed).length;
  const covered = count('covered');
  const pending = count('pending');
  const missing = count('missing');
  const needsAttention = results.filter((item) => item.status !== 'covered').length;
  return {
    total,
    covered,
    pending,
    missing,
    reviewed,
    unreviewed: total - reviewed,
    needsAttention,
    coverageRate: total ? Math.round((covered / total) * 100) : 0,
  };
}

/** 单条条款重新判断（用户清空手选段落、恢复自动判断时用）。 */
export function reevaluateClause(clause, paragraphs, options = {}) {
  const single = matchClauses([clause], paragraphs, options).results[0];
  return single;
}
