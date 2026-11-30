import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ACCEPT_ATTR,
  FORMAT_LABELS,
  convertFileToText,
  decodeBytes,
  describeConversion,
  detectByBytes,
  extractDocxXmlText,
  extractPptxSlideText,
  fileExt,
  isSupportedFileName,
  validateFile,
} from '../site/assets/js/features/file-convert.js';

test('fileExt 取小写扩展名', () => {
  assert.equal(fileExt('作业.DOCX'), 'docx');
  assert.equal(fileExt('a.b.PDF'), 'pdf');
  assert.equal(fileExt('没有扩展名'), '');
});

test('支持的格式与拒绝的旧格式', () => {
  for (const name of ['a.docx', 'b.pdf', 'c.pptx', 'd.xlsx', 'e.txt', 'f.md', 'g.csv', 'h.html']) {
    assert.equal(isSupportedFileName(name), true, name);
  }
  assert.equal(isSupportedFileName('a.doc'), false);
  assert.equal(isSupportedFileName('a.zip'), false);
  assert.match(validateFile({ name: 'a.doc', size: 10 }).message, /另存为/);
  assert.match(validateFile({ name: 'a.zip', size: 10 }).message, /暂不支持/);
  assert.match(validateFile({ name: 'a.pdf', size: 26 * 1024 * 1024 }).message, /25 MB/);
  assert.equal(validateFile({ name: 'a.pdf', size: 100 }).ok, true);
});

test('accept 列表包含常见作业格式', () => {
  for (const ext of ['docx', 'pdf', 'pptx', 'xlsx', 'txt', 'md', 'csv', 'html']) {
    assert.ok(ACCEPT_ATTR.includes(`.${ext}`), ext);
  }
});

test('detectByBytes 按魔数判断', () => {
  assert.equal(detectByBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])), 'pdf');
  assert.equal(detectByBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04])), 'zip');
  assert.equal(detectByBytes(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])), 'ole');
  assert.equal(detectByBytes(new Uint8Array([1, 2, 3, 4])), '');
});

test('decodeBytes 优先 UTF-8，失败时回退 GB18030', () => {
  const utf8 = new TextEncoder().encode('实验报告');
  assert.equal(decodeBytes(utf8), '实验报告');
  // GB18030 的「中文」：D6 D0 CE C4
  assert.equal(decodeBytes(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4])), '中文');
});

test('DOCX XML 抽取段落、制表符、换行，跳过删除修订和域代码', () => {
  const xml = `
    <w:document><w:body>
      <w:p><w:r><w:t>一、实验目的</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>说明原理</w:t></w:r></w:p>
      <w:p><w:r><w:t>解释</w:t></w:r><w:r><w:delText>删掉的旧内容</w:delText></w:r><w:r><w:t>保留</w:t></w:r></w:p>
      <w:p><w:r><w:t>a &amp; b &lt; c</w:t></w:r></w:p>
    </w:body></w:document>`;
  const text = extractDocxXmlText(xml);
  assert.match(text, /实验目的/);
  assert.match(text, /说明原理/);
  assert.equal(text.includes('删掉的旧内容'), false, 'delText 应被跳过');
  assert.match(text, /a & b < c/);
  assert.equal(text.includes('<w:'), false);
});

test('PPTX 单页抽取段落与换行', () => {
  const xml = `
    <p:sld><p:cSld><p:spTree><p:sp><p:txBody>
      <a:p><a:r><a:t>要点一</a:t></a:r></a:p>
      <a:p><a:r><a:t>要点二</a:t></a:r><a:br/><a:r><a:t>换行后</a:t></a:r></a:p>
    </p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
  const text = extractPptxSlideText(xml);
  assert.match(text, /要点一/);
  assert.match(text, /要点二/);
  assert.match(text, /换行后/);
});

test('纯文本文件转换保留段落并去掉 BOM', async () => {
  const file = new File(['\uFEFF第一段\r\n\r\n第二段\r\n'], '草稿.txt', { type: 'text/plain' });
  const result = await convertFileToText(file);
  assert.equal(result.kind, 'txt');
  assert.equal(result.text, '第一段\n\n第二段');
  assert.match(describeConversion(result), /纯文本/);
});

test('旧版 .doc 在转换入口给出明确改法', async () => {
  const file = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])], '旧作业.doc');
  await assert.rejects(() => convertFileToText(file), /另存为/);
});

test('扩展名与内容不符时拒绝（把 PDF 改成 docx）', async () => {
  const file = new File([new TextEncoder().encode('%PDF-1.7')], '假的.docx');
  await assert.rejects(() => convertFileToText(file), /没有识别出|不是有效|扩展名/);
});

test('FORMAT_LABELS 覆盖界面会用到的格式', () => {
  for (const kind of ['docx', 'pdf', 'pptx', 'xlsx', 'txt', 'md', 'csv', 'html']) {
    assert.ok(FORMAT_LABELS[kind], kind);
  }
});
