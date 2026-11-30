/**
 * text.js — 纯文本工具（无 DOM、无网络）
 *
 * 约定：所有“可匹配文本”变换保持字符长度一一对应，
 * 这样在原文上算出的偏移量可以安全用于高亮切片。
 */

import { SECTION_NAMES, compactText } from '../data/lexicon.js';

const CJK_CHAR = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const CJK_GLOBAL = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;

/** 统一换行，不改变其它字符。 */
export function normalizeNewlines(text = '') {
  return String(text ?? '').replace(/\r\n?/g, '\n');
}

/** 常见全角标点 → 半角映射（全部 1:1，保证偏移量不变）。 */
const PUNCTUATION_MAP = new Map([
  ['。', '.'],
  ['，', ','],
  ['、', ','],
  ['；', ';'],
  ['：', ':'],
  ['？', '?'],
  ['！', '!'],
  ['（', '('],
  ['）', ')'],
  ['【', '['],
  ['】', ']'],
  ['《', '<'],
  ['》', '>'],
  ['“', '"'],
  ['”', '"'],
  ['‘', "'"],
  ['’', "'"],
  ['—', '-'],
  ['–', '-'],
  ['…', '.'],
  ['·', '.'],
]);

/** 全角 ASCII / 常见全角标点转半角（1:1 字符映射，长度不变）。 */
export function toHalfWidth(text = '') {
  const source = String(text ?? '');
  let out = '';
  for (const ch of source) {
    const code = ch.codePointAt(0);
    if (code === 0x3000) {
      out += ' ';
    } else if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCodePoint(code - 0xfee0);
    } else if (PUNCTUATION_MAP.has(ch)) {
      out += PUNCTUATION_MAP.get(ch);
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * 匹配用归一化：全角转半角 + 小写 + 压缩空白。
 * 注意：会改变长度，只用于“是否包含”判断，不用于偏移。
 */
export function normalizeForMatch(text = '') {
  return toHalfWidth(text)
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。；：？！、,.!?;:"'“”‘’（）()【】\[\]《》<>—\-…·|/\\]/g, '');
}

/** 保留长度、只做大小写/全角映射的文本，用于在原文上定位。 */
export function matchableText(text = '') {
  return toHalfWidth(text)
    .toLowerCase()
    .replace(/\u3000/g, ' ');
}

/** 去空格/标点的压缩文本：容忍 PDF 抽取时插入的字间空格。不可用于偏移。 */
export function compactForMatch(text = '') {
  return compactText(text);
}

/** 去掉列表编号与“第X章”，用于比较小节名。 */
export function stripHeadingNumbering(text = '') {
  return String(text ?? '')
    .trim()
    .replace(/^#{1,6}\s*/, '')
    .replace(/^[（(]?[一二三四五六七八九十百\d]{1,3}[）)、.．]\s*/, '')
    .replace(/^第[一二三四五六七八九十百\d]+[章节部分讲]\s*/, '')
    .replace(/[：:]\s*$/, '')
    .trim();
}

/** 小节名归一化：去编号、去空格标点，用于“草稿里是否有同名小节”。 */
export function normalizeHeadingName(text = '') {
  return compactForMatch(stripHeadingNumbering(text));
}

/** 统计汉字数量。 */
export function countCjk(text = '') {
  const matches = String(text ?? '').match(CJK_GLOBAL);
  return matches ? matches.length : 0;
}

/** 粗略字数：汉字数 + 英文单词数。用于“字数不少于 N”的近似核对。 */
export function countWordsApprox(text = '') {
  const source = String(text ?? '');
  const cjk = countCjk(source);
  const latinWords = source.match(/[A-Za-z][A-Za-z0-9'-]*/g) || [];
  const numbers = source.match(/\d+(?:\.\d+)?/g) || [];
  return cjk + latinWords.length + numbers.length;
}

/** HTML 转义，所有用户文本进入模板前必须经过这里。 */
export function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 把文本切成带偏移的行。start/end 指向去掉首尾空白后的内容。 */
export function splitLines(text = '') {
  const source = normalizeNewlines(text);
  const lines = [];
  let lineStart = 0;

  for (let i = 0; i <= source.length; i += 1) {
    if (i === source.length || source[i] === '\n') {
      const raw = source.slice(lineStart, i);
      const leading = raw.match(/^[\t \u3000]*/)?.[0].length ?? 0;
      const trailing = raw.match(/[\t \u3000]*$/)?.[0].length ?? 0;
      const content = raw.slice(leading, raw.length - trailing);
      lines.push({
        index: lines.length,
        lineNumber: lines.length + 1,
        raw,
        text: content,
        start: lineStart + leading,
        end: lineStart + leading + content.length,
      });
      lineStart = i + 1;
    }
  }

  // 去掉末尾换行产生的空行索引（保留空行本身语义）
  if (lines.length > 1 && lines[lines.length - 1].raw === '' && source.endsWith('\n')) {
    lines.pop();
  }
  return lines;
}

const NUMBERING_HEADING = /^(?:第[一二三四五六七八九十百\d]+[章节部分讲]|[一二三四五六七八九十]+[、.．]|[（(][一二三四五六七八九十]+[）)]|\d{1,2}[、.．](?!\d))/;
const MD_HEADING = /^\s{0,3}#{1,6}\s+/;
// 小节名必须“整名匹配”，不能因为句子里含“误差分析”四个字就当成标题。
// 名单来自 lexicon.SECTION_NAMES，保证要求侧和草稿侧用的是同一份词表。
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SECTION_NAME_PATTERN = [...SECTION_NAMES]
  .sort((a, b) => b.length - a.length)
  .map((name) => escapeRegExp(name).replace(/\s+/g, '\\s*'))
  .join('|');
const SECTION_NAME_ONLY = new RegExp(`^(?:${SECTION_NAME_PATTERN})(?:与(?:${SECTION_NAME_PATTERN}))?$`, 'i');

/** 判断一行是否像标题（不依赖上下文）。 */
export function looksLikeHeadingLine(text = '') {
  const value = String(text ?? '').trim();
  if (!value) return false;
  if (MD_HEADING.test(value)) return true;
  if (/[。！？!?；;，,、]$/.test(value)) return false;
  if (value.length <= 24 && /[:：]$/.test(value) && value.length <= 14) return true;
  if (value.length <= 32 && NUMBERING_HEADING.test(value)) return true;
  const bare = value
    .replace(/^[（(]?[一二三四五六七八九十\d]+[）)、.．]\s*/, '')
    .replace(/^第[一二三四五六七八九十百\d]+[章节部分讲]\s*/, '')
    .trim();
  if (value.length <= 14 && SECTION_NAME_ONLY.test(bare)) return true;
  return false;
}

const SENTENCE_END = /[。！？!?；;]/;

/** 按句末标点切句，保留偏移。用于长段落分块。 */
export function splitSentences(text = '') {
  const source = String(text ?? '');
  const result = [];
  let start = 0;
  for (let i = 0; i < source.length; i += 1) {
    if (!SENTENCE_END.test(source[i])) continue;
    // 把连续的句末标点并入同一句（如“！？”）
    let end = i + 1;
    while (end < source.length && SENTENCE_END.test(source[end])) end += 1;
    const piece = source.slice(start, end);
    if (piece.trim()) {
      const leading = piece.match(/^\s*/)?.[0].length ?? 0;
      result.push({ text: piece.trim(), start: start + leading, end });
    }
    start = end;
    i = end - 1;
  }
  if (start < source.length && source.slice(start).trim()) {
    const piece = source.slice(start);
    const leading = piece.match(/^\s*/)?.[0].length ?? 0;
    result.push({ text: piece.trim(), start: start + leading, end: source.length });
  }
  return result;
}

/** 把超长块按句切成约 target 字的小段。 */
function splitLongBlock(text, start, end, target = 180) {
  const sentences = splitSentences(text);
  if (sentences.length <= 1) return [{ text, start, end }];
  const chunks = [];
  let buffer = [];
  let bufferStart = start;
  let bufferEnd = start;
  let length = 0;

  const flush = () => {
    if (!buffer.length) return;
    chunks.push({ text: buffer.join(''), start: bufferStart, end: bufferEnd });
    buffer = [];
    length = 0;
  };

  for (const sentence of sentences) {
    if (buffer.length && length >= target) flush();
    if (!buffer.length) {
      bufferStart = start + sentence.start;
    }
    buffer.push(sentence.text);
    length += sentence.text.length;
    bufferEnd = start + sentence.end;
  }
  flush();
  return chunks;
}

/**
 * 把草稿切成段落块。
 * - 文本里存在空行：按空行分块；标题行、列表行单独成段；超长块按句切分。
 * - 没有空行：每个非空行视为一段，避免整篇变成一大块。
 */
export function splitParagraphs(text = '') {
  const source = normalizeNewlines(text);
  const lines = splitLines(source);
  const hasBlankLine = /\n[ \t\u3000]*\n/.test(source);
  const paragraphs = [];
  let block = null;

  const pushBlock = () => {
    if (!block) return;
    const rawText = source.slice(block.start, block.end);
    if (rawText.trim()) {
      const chunks = rawText.length > 320 && !block.isHeading
        ? splitLongBlock(rawText, block.start, block.end)
        : [{ text: rawText, start: block.start, end: block.end }];
      for (const chunk of chunks) {
        if (chunk.text.trim()) {
          paragraphs.push({
            index: paragraphs.length,
            id: `p_${paragraphs.length + 1}`,
            text: chunk.text.trim(),
            start: chunk.start,
            end: chunk.end,
            isHeading: block.isHeading && chunks.length === 1,
          });
        }
      }
    }
    block = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.text) {
      pushBlock();
      continue;
    }

    const previousBlank = i === 0 || !lines[i - 1].text;
    const nextBlank = i === lines.length - 1 || !lines[i + 1].text;
    const isHeading = !hasBlankLine
      ? looksLikeHeadingLine(line.text) || (line.text.length <= 18 && !SENTENCE_END.test(line.text))
      : looksLikeHeadingLine(line.text) && (previousBlank || nextBlank || line.text.length <= 18);

    if (isHeading) {
      pushBlock();
      block = {
        start: line.start,
        end: line.end,
        isHeading: true,
      };
      pushBlock();
      continue;
    }

    const isListLine = /^(?:[-*•·]\s+|\d{1,2}[.、)）]\s*|[（(]\d{1,2}[)）]\s*)/.test(line.text);
    if (isListLine) {
      pushBlock();
      block = { start: line.start, end: line.end, isHeading: false };
      pushBlock();
      continue;
    }

    if (!hasBlankLine) {
      pushBlock();
      block = { start: line.start, end: line.end, isHeading: false };
      pushBlock();
      continue;
    }

    if (!block) {
      block = { start: line.start, end: line.end, isHeading: false };
    } else {
      block.end = line.end;
    }
  }
  pushBlock();

  return paragraphs;
}

/** 取命中位置附近的摘句。 */
export function snippetAround(text = '', start = 0, end = 0, radius = 24) {
  const source = String(text ?? '');
  const from = Math.max(0, start - radius);
  const to = Math.min(source.length, end + radius);
  const prefix = from > 0 ? '…' : '';
  const suffix = to < source.length ? '…' : '';
  return `${prefix}${source.slice(from, to).replace(/\s+/g, ' ').trim()}${suffix}`;
}

/** 简单稳定哈希，用于判断内容是否变化。 */
export function hashString(text = '') {
  let hash = 5381;
  const source = String(text ?? '');
  for (let i = 0; i < source.length; i += 1) {
    hash = ((hash << 5) + hash + source.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

/** 中文日期时间（本地时区）。 */
export function formatDateTime(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}`;
}

/** 文件名友好的时间戳。 */
export function fileTimestamp(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  const pad = (n) => String(n).padStart(2, '0');
  return `${value.getFullYear()}${pad(value.getMonth() + 1)}${pad(value.getDate())}-${pad(value.getHours())}${pad(value.getMinutes())}`;
}

export function debounce(fn, wait = 300) {
  let timer = null;
  const debounced = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, wait);
  };
  debounced.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  debounced.flush = (...args) => {
    debounced.cancel();
    fn(...args);
  };
  return debounced;
}

/** 去除 Markdown 语法后再粗略统计，避免 #、|、** 干扰字数。 */
export function stripMarkdownForCount(text = '') {
  return normalizeNewlines(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, ' ') // 表格分隔行
    .replace(/[|*_`~]/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
}

export function isCjkChar(ch = '') {
  return CJK_CHAR.test(ch);
}
