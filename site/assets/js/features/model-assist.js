/**
 * model-assist.js — 可选模型辅助（OpenAI 兼容 /chat/completions）
 *
 * 定位很窄：只在规则已经跑完之后，帮“待确认 / 暂未见”的条款找候选段落，
 * 或在规则一条都拆不出时提议候选条款。任何一步失败都抛错，由调用方回退规则结果。
 * 模型输出必须通过本地校验（原文逐字存在、段落索引有效、有字面重合）才被采纳，
 * 不做任何“自动判断已覆盖”的事。
 */

export const DEFAULT_ENDPOINT = 'https://api.openai.com/v1';

export function isModelConfigured(settings = {}) {
  return Boolean(
    String(settings.endpoint || '').trim() &&
    String(settings.model || '').trim() &&
    String(settings.apiKey || '').trim() &&
    settings.consent,
  );
}

function normalizeEndpoint(endpoint = '') {
  const value = String(endpoint || '').trim().replace(/\/+$/, '');
  if (!value) return '';
  if (/\/chat\/completions$/.test(value)) return value;
  return `${value}/chat/completions`;
}

const MAX_PROMPT_CHARS = 16000;

async function requestChat({ settings, system, user, timeoutMs = 30000 }) {
  if (!isModelConfigured(settings)) {
    throw new Error('还没有配置可用的模型接口。');
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const userContent = String(user).length > MAX_PROMPT_CHARS
    ? `${String(user).slice(0, MAX_PROMPT_CHARS)}\n…（内容过长，已截断）`
    : String(user);
  let response;
  let data;
  try {
    try {
      response = await fetch(normalizeEndpoint(settings.endpoint), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.apiKey}`,
        },
        body: JSON.stringify({
          model: settings.model,
          temperature: 0,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: userContent },
          ],
        }),
        signal: controller?.signal,
      });
    } catch (error) {
      throw new Error(error?.name === 'AbortError' ? '模型请求超时，已保留规则结果。' : '模型请求失败，已保留规则结果。');
    }
    if (!response.ok) {
      throw new Error(`模型接口返回 ${response.status}，已保留规则结果。`);
    }
    try {
      // 读取响应体也受同一个超时控制，避免接口一直不结束
      data = await response.json();
    } catch (error) {
      throw new Error(error?.name === 'AbortError'
        ? '模型请求超时，已保留规则结果。'
        : '模型返回的不是合法 JSON，已保留规则结果。');
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('模型没有返回内容，已保留规则结果。');
  }
  return content;
}

/** 从模型回复里提取第一个 JSON 数组 / 对象。 */
export function extractJson(content = '') {
  const text = String(content).replace(/```json|```/gi, '');
  const arrayStart = text.indexOf('[');
  const objectStart = text.indexOf('{');
  const starts = [arrayStart, objectStart].filter((index) => index !== -1);
  if (!starts.length) return null;
  const start = Math.min(...starts);
  const open = text[start];
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === open) depth += 1;
    else if (text[i] === close) {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function normalizeForCheck(text = '') {
  return String(text ?? '').toLowerCase().replace(/[\s\u3000，。；：？！、,.!?;:"'“”‘’（）()【】\[\]《》<>—\-…·|/\\]/g, '');
}

/** 要求的摘句必须在原文里逐字存在。 */
export function validateQuote(quote, requirementText) {
  const value = String(quote ?? '').trim();
  if (value.length < 4 || value.length > 200) return false;
  return String(requirementText ?? '').includes(value);
}

/**
 * 让模型为规则没把握的条款找候选段落。
 * @returns {Promise<Map<string,{paragraphIds:string[], reason:string}>>}
 */
export async function suggestParagraphs({ settings, clauses, paragraphs, requirementText }) {
  if (!clauses.length || !paragraphs.length) return new Map();
  const clauseList = clauses.slice(0, 30).map((clause, index) => ({
    index,
    title: clause.title,
    quote: String(clause.quote).slice(0, 120),
  }));
  // 控制提示词体积：太长时只带前 24 段，避免越过上限把输出格式说明截掉
  const paragraphList = paragraphs.slice(0, 24).map((paragraph, index) => ({
    index,
    text: paragraph.text.slice(0, 240),
  }));

  const content = await requestChat({
    settings,
    system: '你是一个保守的作业要求核对助手。只根据给定段落找候选对应关系，找不到就留空。只输出 JSON，不要解释。',
    user: `请为每个条款找出可能对应的段落编号。只输出 JSON 数组：[{"clauseIndex":0,"paragraphIndexes":[1,2],"reason":"不超过20字"}]。没有把握的条款不要输出。\n\n要求条款（JSON）：\n${JSON.stringify(clauseList, null, 1)}\n\n草稿段落（JSON）：\n${JSON.stringify(paragraphList, null, 1)}`,
  });

  const parsed = extractJson(content);
  if (!Array.isArray(parsed)) throw new Error('模型返回格式无法识别，已保留规则结果。');

  const output = new Map();
  for (const entry of parsed) {
    const clause = clauses[Number(entry?.clauseIndex)];
    if (!clause) continue;
    const indexes = Array.isArray(entry?.paragraphIndexes) ? entry.paragraphIndexes : [];
    const validIds = [];
    for (const rawIndex of indexes) {
      const index = Number(rawIndex);
      // 只接受提示词里实际带过去的段落，防止模型指向被截断的靠后段落或 1 起计数。
      if (!Number.isInteger(index) || index < 0 || index >= paragraphList.length) continue;
      const paragraph = paragraphs[index];
      if (!paragraph) continue;
      // 必须有字面重合，防止模型凭空指向无关段落
      const requirementPart = normalizeForCheck(clause.quote);
      const paragraphPart = normalizeForCheck(paragraph.text);
      let overlap = 0;
      for (let size = 4; size >= 2 && overlap === 0; size -= 1) {
        for (let start = 0; start + size <= requirementPart.length; start += 1) {
          if (paragraphPart.includes(requirementPart.slice(start, start + size))) {
            overlap = size;
            break;
          }
        }
      }
      if (overlap >= 2) validIds.push(paragraph.id);
    }
    if (validIds.length) {
      output.set(clause.id, {
        paragraphIds: [...new Set(validIds)],
        reason: String(entry?.reason || '模型建议的候选段落，请确认。').slice(0, 60),
      });
    }
  }
  return output;
}

/**
 * 规则一条条款都拆不出时，让模型提议候选条款（摘句必须逐字存在）。
 * @returns {Promise<Array<{title:string,quote:string,paragraphIds:string[]}>>}
 */
export async function suggestClauses({ settings, requirementText }) {
  const content = await requestChat({
    settings,
    system: '你是一个保守的作业要求拆解助手。只把原文里明确写出的要求拆成条款，不补充原文没有的内容。只输出 JSON。',
    user: `请把下面的作业要求拆成若干可核对的条款。只输出 JSON 数组：[{"title":"不超过12字的标题","quote":"原文中逐字出现的摘句"}]。摘句必须与原文完全一致。\n\n作业要求原文：\n${String(requirementText).slice(0, 6000)}`,
  });
  const parsed = extractJson(content);
  if (!Array.isArray(parsed)) throw new Error('模型返回格式无法识别，已保留规则结果。');
  const result = [];
  for (const entry of parsed) {
    const quote = String(entry?.quote ?? '').trim();
    const title = String(entry?.title ?? '').trim();
    if (!title || title.length > 30) continue;
    if (!validateQuote(quote, requirementText)) continue;
    if (result.some((item) => item.quote === quote)) continue;
    result.push({ title, quote });
    if (result.length >= 24) break;
  }
  return result;
}
