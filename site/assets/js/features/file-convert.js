/**
 * file-convert.js — 在浏览器里把不同格式的作业文件转成纯文本。
 *
 * 设计原则：
 * 1. 只在当前浏览器里读，不上传、不请求外部服务；
 * 2. 首屏不加载任何转换库，用户选文件后才按格式懒加载；
 * 3. 只提取文字，保留段落/标题/表格行，方便后续规则对照；
 * 4. 解析失败、扫描件、旧格式都给中文原因和改法，不返回空白。
 *
 * 开源库（均自托管在 site/assets/vendor/，许可证随目录保留）：
 * - fflate 0.8.2（MIT）：解压 docx/pptx/xlsx 的 ZIP 容器；
 * - pdfjs-dist 6.5.438 legacy（Apache-2.0）：提取 PDF 文字层；
 * - SheetJS CE 0.20.3 mini（Apache-2.0）：读取 xlsx 表格。
 */

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_TEXT_CHARS = 2 * 1000 * 1000;

export const FORMAT_LABELS = {
  txt: '纯文本',
  md: 'Markdown',
  markdown: 'Markdown',
  csv: 'CSV 表格',
  html: '网页',
  htm: '网页',
  docx: 'Word 文档',
  pptx: 'PowerPoint 幻灯片',
  xlsx: 'Excel 表格',
  pdf: 'PDF 文档',
};

const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'csv', 'html', 'htm']);
const OOXML_EXTENSIONS = new Set(['docx', 'pptx', 'xlsx']);
const LEGACY_EXTENSIONS = new Set(['doc', 'ppt', 'xls', 'wps', 'et', 'dps']);

export const ACCEPT_ATTR = [
  '.txt', '.md', '.markdown', '.csv', '.html', '.htm',
  '.docx', '.pptx', '.xlsx', '.pdf',
].join(',');

function fileExt(name = '') {
  const match = String(name).toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}

export function isSupportedFileName(name = '') {
  const ext = fileExt(name);
  return TEXT_EXTENSIONS.has(ext) || OOXML_EXTENSIONS.has(ext) || ext === 'pdf';
}

export function validateFile(file) {
  if (!file) return { ok: false, message: '没有选择文件。' };
  const ext = fileExt(file.name);
  if (LEGACY_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      message: `暂不支持旧版 Office 格式「.${ext}」。请在原软件里另存为 .docx / .pptx / .xlsx，或直接把文字粘贴进来。`,
    };
  }
  if (!isSupportedFileName(file.name)) {
    return {
      ok: false,
      message: `暂不支持「${file.name || '这个文件'}」。可以换成 .docx / .pdf / .pptx / .xlsx / .txt / .md / .csv / .html，或直接粘贴文字。`,
    };
  }
  if (file.size > MAX_FILE_BYTES) {
    return { ok: false, message: `文件超过 25 MB。建议只截取作业要求或草稿的相关部分，或先压缩文件。` };
  }
  return { ok: true, message: '' };
}

function decodeBytes(bytes) {
  // Windows 记事本默认「Unicode」是带 BOM 的 UTF-16，直接按 UTF-8 读会全是乱码
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  const start = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const body = start ? bytes.subarray(start) : bytes;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(body);
    } catch {
      return new TextDecoder('utf-8').decode(body);
    }
  }
}

function decodeXmlEntities(text) {
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => safeCodePoint(parseInt(num, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function safeCodePoint(code) {
  try {
    return Number.isFinite(code) ? String.fromCodePoint(code) : '';
  } catch {
    return '';
  }
}

function tidyText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** DOCX 的 word/document.xml → 纯文本。单独导出，方便单测。 */
export function extractDocxXmlText(xml) {
  let text = String(xml || '')
    .replace(/<w:delText[\s\S]*?<\/w:delText>/gi, '')
    .replace(/<w:instrText[\s\S]*?<\/w:instrText>/gi, '')
    .replace(/<w:tab\b[^>]*\/?>/gi, '\t')
    .replace(/<w:br\b[^>]*\/?>/gi, '\n')
    .replace(/<w:cr\b[^>]*\/?>/gi, '\n')
    .replace(/<\/w:tc>/gi, '\t')
    .replace(/<\/w:p>/gi, '\n')
    .replace(/<\/w:tr>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  text = decodeXmlEntities(text);
  return tidyText(text.replace(/\t+\n/g, '\n').replace(/\t{2,}/g, '\t'));
}

/** PPTX 单页 slideN.xml → 纯文本。单独导出，方便单测。 */
export function extractPptxSlideText(xml) {
  let text = String(xml || '')
    .replace(/<a:br\b[^>]*\/?>/gi, '\n')
    .replace(/<a:tab\b[^>]*\/?>/gi, '\t')
    .replace(/<\/a:p>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  text = decodeXmlEntities(text);
  return tidyText(text);
}

/** HTML → 纯文本（浏览器里运行；去掉脚本、样式，保留段落与列表）。 */
export function htmlToText(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  doc.querySelectorAll('script, style, noscript, template, svg').forEach((node) => node.remove());
  const blocks = new Set([
    'p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'table', 'tr', 'ul', 'ol', 'li',
  ]);
  const parts = [];
  const walk = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.nodeValue || '');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.tagName.toLowerCase();
    if (tag === 'br') {
      parts.push('\n');
      return;
    }
    if (tag === 'li') parts.push('\n- ');
    if (tag === 'td' || tag === 'th') parts.push('\t');
    for (const child of node.childNodes) walk(child);
    if (blocks.has(tag)) parts.push('\n');
  };
  if (doc.body) walk(doc.body);
  return tidyText(parts.join(''));
}

function loadScriptOnce(url, globalName) {
  if (globalThis[globalName]) return Promise.resolve(globalThis[globalName]);
  if (!loadScriptOnce.cache) loadScriptOnce.cache = new Map();
  if (loadScriptOnce.cache.has(url)) return loadScriptOnce.cache.get(url);
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.onload = () => {
      if (globalThis[globalName]) resolve(globalThis[globalName]);
      else reject(new Error(`转换库加载后没有找到 ${globalName}。`));
    };
    script.onerror = () => reject(new Error('转换库加载失败，请刷新页面后重试，或直接粘贴文字。'));
    document.head.appendChild(script);
  });
  loadScriptOnce.cache.set(url, promise);
  return promise;
}

async function importVendor(relativePath) {
  const url = new URL(relativePath, import.meta.url).href;
  return import(/* @vite-ignore */ url);
}

const MAX_PART_BYTES = 8 * 1024 * 1024;

async function unzip(buffer) {
  const { unzipSync } = await importVendor('../../vendor/fflate/fflate.js');
  const bytes = new Uint8Array(buffer);
  let files;
  const skipped = [];
  try {
    // 只解压 XML 正文：图片/嵌入对象不参与提取，避免大文件把内存撑爆
    files = unzipSync(bytes, {
      filter: (entry) => {
        if (!/\.(?:xml|rels)$/i.test(entry.name)) return false;
        if (entry.originalSize > MAX_PART_BYTES) {
          skipped.push(entry.name);
          return false;
        }
        return true;
      },
    });
  } catch {
    throw new Error('这个文件不是有效的 Office 文档（解压失败）。请确认文件没有损坏，或另存为 .docx / .pptx / .xlsx。');
  }
  const keys = Object.keys(files);
  if (!keys.length && !skipped.length) throw new Error('Office 文档里没有可读取的内容。');
  if (keys.length > 3000) throw new Error('这个文档包含的文件项过多，暂不处理。建议只截取需要的部分。');
  return { files, keys, skipped };
}

async function extractDocx(buffer, archive) {
  const { files, skipped = [] } = archive || await unzip(buffer);
  if (!files['word/document.xml']) {
    if (skipped.includes('word/document.xml')) {
      throw new Error('这个 Word 的正文超过 8MB，暂不处理。建议把文档拆小，或直接粘贴需要的文字。');
    }
    throw new Error('这个 .docx 里没有找到正文（word/document.xml）。可能文件已损坏或不是真正的 Word 文档。');
  }
  const xml = new TextDecoder('utf-8').decode(files['word/document.xml']);
  const text = extractDocxXmlText(xml);
  return {
    text,
    warnings: ['只提取 Word 正文文字；页眉页脚、批注、自动编号不会包含在内。'],
  };
}

function resolvePptxSlides(files, keys) {
  const slideKeys = keys
    .filter((key) => /^ppt\/slides\/slide\d+\.xml$/.test(key))
    .sort((a, b) => Number(a.match(/slide(\d+)\.xml/)[1]) - Number(b.match(/slide(\d+)\.xml/)[1]));

  // 优先按 presentation.xml 的放映顺序，而不是文件名顺序。
  const presentation = files['ppt/presentation.xml'];
  const rels = files['ppt/_rels/presentation.xml.rels'];
  if (!presentation || !rels) return slideKeys;
  const presXml = new TextDecoder('utf-8').decode(presentation);
  const relsXml = new TextDecoder('utf-8').decode(rels);
  const relMap = new Map();
  for (const match of relsXml.matchAll(/<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"/g)) {
    relMap.set(match[1], match[2]);
  }
  const ordered = [];
  for (const match of presXml.matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g)) {
    const target = relMap.get(match[1]);
    if (!target) continue;
    const normalized = `ppt/${target.replace(/^\.?\//, '')}`.replace(/ppt\/\.\.\//, '');
    if (files[normalized]) ordered.push(normalized);
  }
  const seen = new Set(ordered);
  for (const key of slideKeys) if (!seen.has(key)) ordered.push(key);
  return ordered;
}

async function extractPptx(buffer, archive) {
  const { files, keys, skipped = [] } = archive || await unzip(buffer);
  if (!keys.some((key) => /^ppt\/slides\/slide\d+\.xml$/.test(key))) {
    if (skipped.some((key) => /^ppt\/slides\/slide\d+\.xml$/.test(key))) {
      throw new Error('这份幻灯片的正文超过 8MB，暂不处理。建议拆分成几个文件，或直接粘贴需要的文字。');
    }
    throw new Error('这个 .pptx 里没有找到幻灯片正文。可能文件已损坏或不是真正的 PowerPoint 文档。');
  }
  const slides = resolvePptxSlides(files, keys);
  const parts = [];
  slides.forEach((key) => {
    const xml = new TextDecoder('utf-8').decode(files[key]);
    const text = extractPptxSlideText(xml);
    const pageNo = Number(key.match(/slide(\d+)\.xml/)[1]);
    if (text) parts.push(`【第 ${pageNo} 张幻灯片】\n${text}`);
  });
  const warnings = ['只提取幻灯片正文；图表、SmartArt、备注和页眉页脚不会包含在内。'];
  const skippedSlides = skipped
    .filter((key) => /^ppt\/slides\/slide\d+\.xml$/.test(key))
    .map((key) => Number(key.match(/slide(\d+)\.xml/)[1]));
  if (skippedSlides.length) {
    warnings.push(`第 ${skippedSlides.join('、')} 页幻灯片的正文超过 8MB，已跳过，对照时请自己确认。`);
  }
  if (keys.some((key) => key.startsWith('ppt/notesSlides/'))) {
    warnings.push('这份幻灯片带有演讲者备注，备注内容不会进入对照。');
  }
  return { text: tidyText(parts.join('\n\n')), warnings };
}

async function extractXlsx(buffer) {
  const global = await loadScriptOnce(new URL('../../vendor/sheetjs/xlsx.mini.min.js', import.meta.url).href, 'XLSX');
  let workbook;
  try {
    workbook = global.read(new Uint8Array(buffer), { type: 'array' });
  } catch {
    throw new Error('这个 .xlsx 读取失败。可能文件已损坏，或使用了暂不支持的表格格式。');
  }
  const parts = [];
  for (const name of workbook.SheetNames || []) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;
    try {
      const csv = global.utils.sheet_to_csv(sheet, { blankrows: false });
      if (csv.trim()) parts.push(`【工作表：${name}】\n${csv.trim()}`);
    } catch {
      // 单个工作表失败不阻断其他工作表。
    }
  }
  if (!parts.length) throw new Error('这个表格里没有可读取的文字。');
  return {
    text: tidyText(parts.join('\n\n')),
    warnings: ['表格按行提取，公式显示计算结果，不保留合并单元格的版式。'],
  };
}

async function extractPdf(buffer, onProgress) {
  let pdfjs;
  try {
    pdfjs = await importVendor('../../vendor/pdfjs/pdf.min.js');
  } catch {
    throw new Error('PDF 读取组件加载失败，请刷新页面后重试，或把 PDF 里的文字复制粘贴进来。');
  }
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdfjs/pdf.worker.min.js', import.meta.url).href;
  let document;
  try {
    document = await pdfjs.getDocument({
      data: new Uint8Array(buffer),
      cMapUrl: new URL('../../vendor/pdfjs/cmaps/', import.meta.url).href,
      cMapPacked: true,
      isEvalSupported: false,
    }).promise;
  } catch (error) {
    if (error?.name === 'PasswordException') {
      throw new Error('这个 PDF 有密码保护。请先解除密码，或把文字复制粘贴进来。');
    }
    throw new Error('这个 PDF 读取失败。可能文件已损坏，或不是有效的 PDF。');
  }
  const pages = [];
  const total = Math.min(document.numPages, 200);
  for (let number = 1; number <= total; number += 1) {
    onProgress?.({ phase: 'pdf', current: number, total, message: `正在提取第 ${number}/${total} 页` });
    const page = await document.getPage(number);
    const content = await page.getTextContent();
    let text = '';
    let previous = '';
    for (const item of content.items || []) {
      if (typeof item.str !== 'string') continue;
      if (text && /\S$/.test(previous) && /^[A-Za-z0-9]/.test(item.str)) text += ' ';
      text += item.str;
      if (item.hasEOL) text += '\n';
      previous = item.str;
    }
    if (text.trim()) pages.push(text.trim());
    page.cleanup?.();
  }
  const text = tidyText(pages.join('\n\n'));
  if (text.replace(/\s+/g, '').length < 20) {
    throw new Error('这个 PDF 没有可提取的文字（可能是扫描件或图片）。请换成带文字层的 PDF，或把文字复制粘贴进来。');
  }
  const warnings = ['按页提取 PDF 的文字层；扫描件、图片和手写内容无法识别。'];
  if (document.numPages > total) warnings.push(`PDF 共 ${document.numPages} 页，只处理了前 ${total} 页。`);
  return { text, warnings, meta: { pages: document.numPages } };
}

function detectByBytes(bytes) {
  if (!bytes || bytes.length < 4) return '';
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf';
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return 'zip';
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return 'ole';
  return '';
}

async function detectOfficeKind(buffer, archive) {
  const { keys, skipped = [] } = archive || await unzip(buffer);
  if (keys.includes('word/document.xml') || skipped.includes('word/document.xml')) return 'docx';
  if (keys.some((key) => /^ppt\/slides\/slide\d+\.xml$/.test(key))
    || skipped.some((key) => /^ppt\/slides\/slide\d+\.xml$/.test(key))) return 'pptx';
  if (keys.some((key) => /^xl\/worksheets\/sheet\d+\.xml$/.test(key))) return 'xlsx';
  return 'zip-unknown';
}

/**
 * 把文件转成纯文本。失败时抛出带中文说明的 Error。
 * 返回 { name, text, kind, warnings, meta }。
 */
async function convertCore(file, { onProgress } = {}) {
  const check = validateFile(file);
  if (!check.ok) throw new Error(check.message);
  const ext = fileExt(file.name);
  onProgress?.({ phase: 'reading', message: '正在读取文件…' });
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const magic = detectByBytes(bytes);

  if (magic === 'ole' || LEGACY_EXTENSIONS.has(ext)) {
    throw new Error(`暂不支持旧版 Office 格式「.${ext || 'doc'}」。请另存为 .docx / .pptx / .xlsx，或直接粘贴文字。`);
  }

  let kind = ext;
  if (TEXT_EXTENSIONS.has(ext)) {
    const decoded = decodeBytes(bytes);
    const isHtml = ext === 'html' || ext === 'htm';
    const text = tidyText(isHtml ? htmlToText(decoded) : decoded);
    if (!text) throw new Error('这个文件里没有文字。');
    const warnings = isHtml
      ? ['只提取网页正文文字；脚本、样式和图片不会包含在内。']
      : [];
    return { name: file.name, text, kind: ext === 'markdown' ? 'md' : ext, warnings, meta: {} };
  }

  if (magic === 'pdf' || ext === 'pdf') {
    if (magic !== 'pdf') throw new Error('这个文件不是有效的 PDF（文件头不对）。请确认文件没有损坏。');
    const result = await extractPdf(buffer, onProgress);
    return { name: file.name, kind: 'pdf', ...result };
  }

  if (magic === 'zip') {
    const archive = await unzip(buffer);
    if (!OOXML_EXTENSIONS.has(ext)) {
      const detected = await detectOfficeKind(buffer, archive);
      if (!OOXML_EXTENSIONS.has(detected)) {
        throw new Error('这个压缩包里没有识别到 Word / PowerPoint / Excel 正文。请解压后选择具体文档，或直接粘贴文字。');
      }
      kind = detected;
    } else {
      const detected = await detectOfficeKind(buffer, archive);
      if (detected !== ext) {
        const label = FORMAT_LABELS[detected] || '其他 Office 文档';
        throw new Error(`文件扩展名是 .${ext}，但内容看起来是${label}。请确认文件是否改名或损坏。`);
      }
    }
    onProgress?.({ phase: 'parsing', message: `正在提取${FORMAT_LABELS[kind] || '文档'}文字…` });
    if (kind === 'docx') return { name: file.name, kind, ...(await extractDocx(buffer, archive)) };
    if (kind === 'pptx') return { name: file.name, kind, ...(await extractPptx(buffer, archive)) };
    if (kind === 'xlsx') return { name: file.name, kind, ...(await extractXlsx(buffer)) };
  }

  throw new Error('没有识别出文件格式。请换成 .docx / .pdf / .pptx / .xlsx / .txt / .md / .csv / .html，或直接粘贴文字。');
}

/** 对外入口：转换后统一做长度保护。 */
export async function convertFileToText(file, options = {}) {
  const result = await convertCore(file, options);
  if (result.text.length > MAX_TEXT_CHARS) {
    result.text = result.text.slice(0, MAX_TEXT_CHARS);
    result.warnings = [
      ...(result.warnings || []),
      `提取文字超过 ${MAX_TEXT_CHARS} 字，只保留前面部分。建议只放作业要求或草稿的相关章节。`,
    ];
  }
  return result;
}

/** 给界面用的一句话摘要。 */
export function describeConversion(result) {
  const label = FORMAT_LABELS[result.kind] || '文件';
  const chars = result.text.replace(/\s+/g, '').length;
  const pages = result.meta?.pages ? ` · ${result.meta.pages} 页` : '';
  return `${label}${pages} · 提取约 ${chars} 字`;
}

export { MAX_FILE_BYTES, MAX_TEXT_CHARS, fileExt, decodeBytes, detectByBytes };
