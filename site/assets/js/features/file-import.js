/**
 * file-import.js — 文件导入的界面门面。
 *
 * 真正按格式解析在 file-convert.js；这里只负责：
 * - 给 <input> 用的 accept 列表；
 * - 选择文件后的中文错误；
 * - 把「读取中 / 提取页数」的进度回调转给界面。
 *
 * 所有解析都在当前浏览器完成，没有上传。
 */

import { convertFileToText, ACCEPT_ATTR, FORMAT_LABELS, isSupportedFileName, validateFile } from './file-convert.js';

export { ACCEPT_ATTR, FORMAT_LABELS, isSupportedFileName, validateFile };

/** 读取文件并转成纯文本，失败时抛出带中文说明的 Error。 */
export async function readTextFile(file, options = {}) {
  const check = validateFile(file);
  if (!check.ok) throw new Error(check.message);
  const result = await convertFileToText(file, options);
  return {
    name: result.name,
    text: result.text,
    size: file.size,
    kind: result.kind,
    warnings: result.warnings || [],
    meta: result.meta || {},
  };
}

export { MAX_FILE_BYTES } from './file-convert.js';
