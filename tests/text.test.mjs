import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeNewlines,
  toHalfWidth,
  splitLines,
  splitSentences,
  splitParagraphs,
  countWordsApprox,
  escapeHtml,
  looksLikeHeadingLine,
  stripMarkdownForCount,
} from '../site/assets/js/core/text.js';

test('normalizeNewlines 统一 CRLF', () => {
  assert.equal(normalizeNewlines('a\r\nb\rc'), 'a\nb\nc');
});

test('toHalfWidth 处理全角字母和标点', () => {
  assert.equal(toHalfWidth('ＡＢＣ１２３，。'), 'ABC123,.');
});

test('splitLines 保留准确偏移', () => {
  const text = '  第一行  \n第二行';
  const lines = splitLines(text);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, '第一行');
  assert.equal(text.slice(lines[0].start, lines[0].end), '第一行');
  assert.equal(text.slice(lines[1].start, lines[1].end), '第二行');
});

test('splitSentences 的偏移能切回原句', () => {
  const text = '第一句。第二句！第三句';
  const sentences = splitSentences(text);
  assert.equal(sentences.length, 3);
  for (const sentence of sentences) {
    assert.equal(text.slice(sentence.start, sentence.end), sentence.text);
  }
});

test('splitParagraphs 识别标题与列表行', () => {
  const draft = `摘要\n本文做了很多事情。\n\n（1）PEST 分析\n政策上……\n\n参考文献\n[1] 某文献。`;
  const paragraphs = splitParagraphs(draft);
  assert.ok(paragraphs.length >= 5);
  assert.equal(paragraphs[0].text, '摘要');
  assert.ok(paragraphs.some((item) => item.text.startsWith('（1）PEST 分析')));
  assert.ok(paragraphs.every((item) => item.id.startsWith('p_')));
});

test('splitParagraphs 没有空行时按行切分', () => {
  const paragraphs = splitParagraphs('第一行\n第二行\n第三行');
  assert.equal(paragraphs.length, 3);
});

test('countWordsApprox 统计汉字和英文词', () => {
  assert.equal(countWordsApprox('你好 world 2026'), 2 + 1 + 1);
});

test('escapeHtml 转义用户输入', () => {
  assert.equal(escapeHtml('<script>"x"</script>'), '&lt;script&gt;&quot;x&quot;&lt;/script&gt;');
});

test('looksLikeHeadingLine 不把长句当标题', () => {
  assert.equal(looksLikeHeadingLine('一、误差分析'), true);
  assert.equal(looksLikeHeadingLine('这是一句包含结论这个词的普通正文，而且它很长，不应该被当成标题。'), false);
});

test('stripMarkdownForCount 去掉标记但保留文字', () => {
  const value = stripMarkdownForCount('# 标题\n\n**加粗**和[链接](https://example.com)');
  assert.ok(value.includes('标题'));
  assert.ok(value.includes('加粗'));
  assert.ok(value.includes('链接'));
  assert.ok(!value.includes('https://'));
});
