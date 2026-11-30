/**
 * lexicon.js — 领域词表（纯数据 + 纯函数）
 *
 * 设计原则：
 * 1. 变体按“越长越优先”匹配，避免「数据」抢在「数据记录」前面。
 * 2. structure 类概念默认要求草稿里有小节标题，正文提一句不算覆盖。
 * 3. format / submission 类概念无法从草稿正文证明，交给“提交前自查”，不装成已覆盖。
 * 4. 词表宁缺毋滥：误报“已覆盖”比漏报更伤用户。
 */

const concept = (id, label, variants, category, options = {}) => ({
  id,
  label,
  variants: [...new Set([label, ...variants])].sort((a, b) => b.length - a.length),
  category,
  ...options,
});

export const CONCEPTS = [
  // ── 结构类：应由小节标题承接 ──────────────────────────────
  concept('abstract', '摘要', ['内容提要', '中文摘要', 'Abstract'], 'structure', { section: true }),
  concept('keywords', '关键词', ['关键字', 'Keywords', 'Key words'], 'structure', { section: true }),
  concept('introduction', '引言', ['绪论', '前言', '导言', 'Introduction'], 'structure', { section: true }),
  concept('literature', '文献综述', ['文献回顾', '研究综述', '相关工作', '国内外研究现状', 'Literature review', 'Related work'], 'structure', { section: true }),
  concept('method', '研究设计', ['研究方法', '研究方案', '实验方法', '研究思路', 'Methods', 'Methodology'], 'structure', { section: true }),
  concept('results', '结果分析', ['研究结果', '结果与讨论', 'Results'], 'structure', { section: true }),
  concept('discussion', '讨论', ['讨论与分析', '分析与讨论', '结果讨论', 'Discussion'], 'structure', { section: true }),
  concept('conclusion', '结论', ['结论与建议', '研究结论', '小结', '总结', 'Conclusion'], 'content', { section: true }),
  concept('outlook', '展望', ['不足与展望', '研究展望', '后续研究', '进一步研究', '改进方向', '改进建议', 'Future work'], 'content', { section: true }),
  concept('references', '参考文献', ['引用文献', '文献列表', 'References', 'Bibliography'], 'structure', { section: true }),
  concept('appendix', '附录', ['附件', 'Appendix'], 'structure', { section: true }),
  concept('acknowledgement', '致谢', ['鸣谢', 'Acknowledgements', 'Acknowledgments'], 'structure', { section: true }),
  concept('toc', '目录', ['Table of contents'], 'structure', { section: true }),
  concept('cover', '封面', ['Title page'], 'structure', { section: true }),
  concept('groupRecord', '小组讨论记录', ['讨论记录', '小组记录', '小组讨论'], 'content', { section: true }),
  concept('dataSource', '数据来源说明', ['数据来源', '来源说明'], 'content', { section: true }),
  concept('aiNote', 'AI 使用说明', ['人工智能使用说明', 'AI使用声明', 'AI Use Statement', 'AI statement', 'AI declaration'], 'meta', { section: true }),

  // ── 内容类：可在正文中找到 ────────────────────────────────
  concept('purpose', '实验目的', ['实验目标', '目的'], 'content'),
  concept('principle', '实验原理', ['原理', '理论依据'], 'content'),
  concept('dataRecord', '数据记录', ['原始数据', '实验数据', '数据表', '记录表'], 'content'),
  concept('dataProcess', '数据处理', ['数据计算', '计算步骤', '处理与计算', '数据处理与计算'], 'content'),
  concept('errorAnalysis', '误差分析', ['误差来源', '不确定度分析', '误差讨论', '偏差分析', '误差'], 'content'),
  concept('chart', '图表', ['作图', '曲线图', '示意图'], 'content'),
  concept('formula', '公式', ['表达式', '推导'], 'content', {
    // 「n = c × V」这类等式也算给出公式，不要求字面出现“公式”二字
    patterns: [/[A-Za-zα-ωΑ-Ω]\s*[（(]?[^=＝]{0,10}[)）]?\s*[=＝][^=＝]/],
  }),
  concept('formulaSource', '公式来源', ['公式出处', '公式依据', '来源说明'], 'content'),
  concept('unit', '单位', ['计量单位'], 'content', {
    // 表格标题里的「（单位：mL）」是明确的单位标注
    patterns: [/单位\s*[：:]\s*\S{1,6}/, /[（(]\s*单位\s*[：:]/],
  }),
  concept('sigfig', '有效数字', ['有效位数'], 'content'),
  concept('caseQuote', '案例原句', ['原文原句', '案例原文', '引用案例原句', '标注原句'], 'content'),
  concept('innovation', '创新点', ['新意', '创新之处'], 'content'),
  concept('limitation', '研究局限', ['局限', '不足之处'], 'content'),
  concept('sample', '样本说明', ['抽样', '被试', '调查对象', '研究对象'], 'content'),
  concept('calculation', '计算步骤', ['求解', '证明过程', '计算过程'], 'content'),
  concept('safety', '安全注意事项', ['安全', '注意事项'], 'content'),
  concept('procedure', '实验步骤', ['操作步骤', '步骤'], 'content'),
  concept('reason', '理由说明', ['原因分析', '理由'], 'content'),
  concept('pest', 'PEST 分析', ['PEST 框架', 'PEST'], 'content'),
  concept('fiveForces', '波特五力', ['五力模型', '波特五力模型', '五种竞争力'], 'content'),
  concept('priority', '优先措施', ['优先措施', '改进措施'], 'content'),

  // ── 字数 / 文献数量等可核指标 ─────────────────────────────
  concept('wordCount', '字数', ['字数要求'], 'meta'),
  concept('refCount', '参考文献数量', ['文献数量', '篇参考文献'], 'meta'),

  // ── 格式类：草稿正文无法证明，提交前自查 ──────────────────
  concept('typography', '字体字号', ['字体', '字号', '小四', '四号', '五号', '宋体', '黑体', '楷体', '仿宋', 'Times New Roman'], 'format'),
  concept('lineSpacing', '行距', ['行距', '行高', '倍行距', '单倍行距'], 'format'),
  concept('layout', '排版', ['页边距', '边距', '页眉', '页脚', '页眉页码', '页脚页码', '页码格式', '段前', '段后', '对齐', '居中', 'A4', '双面', '单面', '装订'], 'format'),
  concept('citationFormat', '参考文献格式', ['GB/T 7714', '著录格式', '引用格式', '参考文献著录', 'APA', 'MLA', 'Chicago style', 'Harvard style'], 'format'),
  concept('citationMark', '引用标注', ['引用标记', '文中引用', '对应引用', '标注引用', '上标'], 'format'),
  concept('codeComment', '代码注释', ['注释说明', '注释'], 'format'),
  concept('pageCitation', '标注页码', ['注明页码', '标出页码', '出处页码'], 'content'),
  concept('fileName', '文件命名', ['文件名', '文件命名', '命名为', '命名格式', '学号_姓名', '源代码', '源码', '代码文件', 'file name', 'filename'], 'submission'),
  concept('fileFormat', '文件格式', ['PDF', 'Word', 'docx', 'pptx', '.pdf', '.docx', '.pptx', '提交格式', '压缩包', 'rar', 'zip'], 'submission'),
  concept('submissionTime', '提交时间', ['截止时间', '提交截止', '截止', '不接受补交', '逾期', '前提交', '之前提交', '点前', '前交', 'deadline', 'late submission', 'late submissions'], 'submission'),
  concept('submissionChannel', '提交方式', ['提交到', '提交至', '须提交', '需提交', '课程平台', '课程群', '学习通', '雨课堂', '超星', '邮箱', '上传', 'Canvas', 'Blackboard', 'Moodle', 'Turnitin'], 'submission'),
  concept('originality', '原创要求', ['独立完成', '不得抄袭', 'plagiarism'], 'meta'),

  // ── 其他常见作业要求 ──────────────────────────────────────
  concept('questionAnswer', '回答问题', ['必答', '作答'], 'content'),
  concept('markedQuote', '标注原句', ['标注案例', '引用原句'], 'content'),
];

export const CONCEPT_BY_ID = new Map(CONCEPTS.map((item) => [item.id, item]));

export const FORMAT_CATEGORIES = new Set(['format', 'submission']);

/** 已知小节名，用于草稿标题识别。 */
export const SECTION_NAMES = new Set([
  '摘要', '关键词', '引言', '绪论', '前言', '文献综述', '文献回顾',
  '正文', '论文正文', '本论', '主体',
  '研究设计', '研究方法', '研究方案', '结果', '结果分析', '结果与讨论',
  '讨论', '讨论与分析', '分析与讨论', '结论', '结论与建议', '结论与展望',
  '展望', '不足与展望', '参考文献', '附录', '致谢', '目录', '封面',
  '实验目的', '实验目的与原理', '实验原理', '数据记录', '数据处理',
  '数据处理与计算', '误差分析', '小组讨论记录', '数据来源说明', 'AI 使用说明',
  '主要经营问题', '产品结构调整', '优先措施',
  '研究背景', '课题背景', '课题背景及意义', '研究意义', '背景及意义',
  '需求分析', '总体设计', '详细设计', '测试与总结', '实验步骤',
  '数据分析', '模型建立', '模型求解', '结果检验', '问题分析', '方案设计',
  '设计报告', '演示视频', '源代码', '参考文献著录',
  'Abstract', 'Keywords', 'Introduction', 'Literature review', 'Methods',
  'Methodology', 'Results', 'Discussion', 'Conclusion', 'References',
  'Bibliography', 'Appendix', 'Acknowledgements', 'Table of contents', 'Future work',
]);

/** 未完成标记：命中后不得判“可能已覆盖”。口语里的“还没做/未写”也算。 */
export const UNFINISHED_PATTERN = /(暂未作答|未作答|待补充|待完成|待完善|待写|暂略|从略|略去|此处省略|未展开|尚未完成|尚未|还没|未做|没做|未写|没写|未整理|没整理|还需要|还要补|还要写|待整理|TODO|TBD)/i;

/** 组合词连接符，用于把「结论与展望」拆开核验。 */
export const CONJUNCTION_PATTERN = /(?:与|和|及|以及|、)/;

/** 要求文本里的列表标记。 */
export const LIST_MARKER_PATTERN = /^(?:[（(]?\d{1,2}[)）.、．]|[①-⑳]|[一二三四五六七八九十]+[、.．]|[-*•·])\s*/;

export const REQUIREMENT_CUES = [
  '要求', '需要', '需', '必须', '须', '应当', '应', '至少', '不少于', '不低于',
  '包括', '包含', '完成', '提交', '写', '说明', '分析', '讨论', '回答', '给出',
  '列出', '附上', '标注', '使用', '采用', '符合', '不得', '禁止', '务必',
];

const matchable = (text) => String(text ?? '').toLowerCase().replace(/\u3000/g, ' ');

/**
 * 匹配用压缩文本：全角转半角、小写、去掉所有空白与标点。
 * 只用于“是否包含”判断，偏移量不可回写原文。
 */
export function compactText(text = '') {
  return matchable(text)
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。；：？！、,.!?;:"'“”‘’（）()【】\[\]《》<>—\-…·|/\\_*#`~]/g, '');
}

/** 纯拉丁词需要边界，避免 Word 命中 words、PDF 命中 pdfx。 */
function isLatinNeedle(needle) {
  return /^[a-z0-9.+-]+$/.test(needle) && /[a-z]/.test(needle);
}

function indexOfTerm(haystack, needle, from = 0) {
  if (!needle) return -1;
  if (!isLatinNeedle(needle)) return haystack.indexOf(needle, from);
  let at = haystack.indexOf(needle, from);
  while (at !== -1) {
    const before = at === 0 ? '' : haystack[at - 1];
    const after = haystack[at + needle.length] || '';
    if (!/[a-z]/.test(before) && !/[a-z]/.test(after)) return at;
    at = haystack.indexOf(needle, at + 1);
  }
  return -1;
}

/**
 * 在文本里查找概念。
 * @returns {Array<{id:string, label:string, variant:string, index:number, category:string, section:boolean}>}
 */
export function findConcepts(text = '') {
  const haystack = compactText(text);
  if (!haystack.trim()) return [];
  const found = new Map();

  for (const item of CONCEPTS) {
    for (const variant of item.variants) {
      const needle = compactText(variant);
      if (!needle) continue;
      const hit = indexOfTerm(haystack, needle);
      if (hit === -1) continue;
      if (!found.has(item.id)) {
        found.set(item.id, {
          id: item.id,
          label: item.label,
          variant,
          index: hit,
          category: item.category,
          section: Boolean(item.section),
        });
      }
      break; // 同一概念只取最先命中的变体
    }
  }

  return [...found.values()].sort((a, b) => a.index - b.index);
}

/** 只取概念 id。 */
export function findConceptIds(text = '') {
  return findConcepts(text).map((item) => item.id);
}

export function getConcept(id) {
  return CONCEPT_BY_ID.get(id) || null;
}

/** 判断概念是否属于“必须在草稿里有标题”的结构类。 */
export function isSectionConcept(id) {
  return Boolean(CONCEPT_BY_ID.get(id)?.section);
}

/** 判断概念是否属于“草稿正文无法证明”的格式/提交类。 */
export function isSelfCheckConcept(id) {
  const item = CONCEPT_BY_ID.get(id);
  if (!item) return false;
  return FORMAT_CATEGORIES.has(item.category) || item.id === 'wordCount' || item.id === 'refCount' || item.id === 'originality';
}

/** 文本里是否出现未完成标记。 */
export function hasUnfinishedMarker(text = '') {
  return UNFINISHED_PATTERN.test(String(text ?? ''));
}

/** 去掉高频虚词后的关键词片段，用于无概念命中的兜底匹配。 */
const STOP_CHARS = new Set('的了和与及或在是有为对从把被将中上下一这那其之而且并等请要求需应必须可以进行通过以及以及每各本项条点'.split(''));

export function extractFallbackTerms(text = '') {
  const value = String(text ?? '')
    .replace(/[（(][^）)]*[）)]/g, ' ')
    .replace(/[，。；：？！、,.!?;:"'“”‘’《》<>【】\[\]]/g, ' ');
  const terms = new Set();
  for (const chunk of value.split(/\s+/)) {
    if (!chunk) continue;
    const cjk = chunk.match(/[\u4e00-\u9fff]{2,}/g) || [];
    for (const run of cjk) {
      for (let size = Math.min(4, run.length); size >= 2; size -= 1) {
        for (let start = 0; start + size <= run.length; start += 1) {
          const term = run.slice(start, start + size);
          if ([...term].every((ch) => STOP_CHARS.has(ch))) continue;
          terms.add(term);
        }
      }
    }
    const latin = chunk.match(/[A-Za-z][A-Za-z0-9.+-]{2,}/g) || [];
    for (const term of latin) terms.add(term.toLowerCase());
  }
  return [...terms];
}
