// tests/reader-p3-formats.test.js —— KiraKira 阅读空间 V2 P3 格式与学术 PDF 底层增强引擎单元测试
// 覆盖：
// 1) PDF 单栏/通栏标题+双栏正文/中途通栏图表+双栏分段重排与防跨栏 + cropBoxes
// 2) Windows 原生 WinRT OCR（注入 runner、降级、错误输入 + 真机合成 PNG 实测）
// 3) MOBI / AZW3 二进制合成（PalmDB + MOBI + EXTH + PalmDOC LZ77）、CP1252、DRM 报错识别与损坏容错
// 4) EPUB 富内容 XSS 清洗与多标准脚注提取（epub:type / role / class / #fn & #note 锚点）
// 5) CBZ / CBR / RAR4 / RAR5 / 7z 魔数检测与本机工具探测/解压桥接
'use strict';

const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const pdfEnhance = require('../src/main/reader/reader-pdf-enhance');
const extraFormats = require('../src/main/reader/reader-extra-formats');

const tempDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'myide-reader-p3-fmt-')));
let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log('PASS ' + name);
}

/**
 * 构造符合 pdfjs-dist getTextContent().items 结构的测试项。
 */
function makePdfItem(str, x, y, width, height = 10) {
  return {
    str,
    dir: 'ltr',
    width,
    height,
    transform: [height, 0, 0, height, x, y],
    fontName: 'g_d0_f1',
    hasEOL: false,
  };
}

/**
 * 动态合成一份符合标准二进制格式的 PalmDB + MOBI6 + EXTH 电子书 Buffer。
 */
function buildSyntheticMobiBuffer({
  pdbName = 'KiraKira_Fallback',
  fullName = 'MOBI Full Title',
  updatedTitle = '深入理解学术阅读器',
  authors = ['张三', 'Ada Lovelace'],
  publisher = 'KiraKira Press',
  language = 'zh-CN',
  coverOffset = 0,
  encoding = 65001, // 65001=UTF-8, 1252=CP1252
  compression = 2,  // 1=None, 2=PalmDOC LZ77
  encryptionType = 0,
  htmlText = '',
  chunkSize = 4096,
  extraDataFlags = 0,
  appendTrailingOverlap = false,
} = {}) {
  const encodeStr = (s) => {
    if (encoding === 1252) {
      // 简单单字节编码，测试中显式传 Buffer 或纯 ASCII/映射字符
      return Buffer.from(s, 'latin1');
    }
    return Buffer.from(s, 'utf8');
  };

  const fullTextBuf = Buffer.isBuffer(htmlText) ? htmlText : encodeStr(htmlText);

  // 1. 切分正文块并按 compression 压缩
  const textRecords = [];
  for (let off = 0; off < fullTextBuf.length; off += chunkSize) {
    const slice = fullTextBuf.subarray(off, Math.min(fullTextBuf.length, off + chunkSize));
    let recBuf = compression === 2 ? extraFormats.compressPalmDoc(slice) : Buffer.from(slice);
    if (appendTrailingOverlap && (extraDataFlags & 1)) {
      // 模拟 bit 0 的 2 字节多字节重叠尾部（最后一个字节低 2 位 = 1 => 剥离 1+1=2 字节）
      recBuf = Buffer.concat([recBuf, Buffer.from([0xaa, 0x01])]);
    }
    textRecords.push(recBuf);
  }
  if (textRecords.length === 0) {
    textRecords.push(Buffer.from(' '));
  }

  // 2. 构造 EXTH 区块
  const exthItems = [];
  const pushExthText = (type, str) => {
    if (!str) return;
    const data = encodeStr(str);
    const b = Buffer.alloc(8 + data.length);
    b.writeUInt32BE(type, 0);
    b.writeUInt32BE(8 + data.length, 4);
    data.copy(b, 8);
    exthItems.push(b);
  };
  const pushExthUInt32 = (type, val) => {
    const b = Buffer.alloc(12);
    b.writeUInt32BE(type, 0);
    b.writeUInt32BE(12, 4);
    b.writeUInt32BE(val >>> 0, 8);
    exthItems.push(b);
  };

  for (const a of authors) pushExthText(100, a);
  pushExthText(101, publisher);
  pushExthText(503, updatedTitle);
  pushExthText(524, language);
  if (coverOffset != null) pushExthUInt32(201, coverOffset);

  const exthBody = Buffer.concat(exthItems);
  const exthTotalLen = 12 + exthBody.length;
  const exthPad = (4 - (exthTotalLen % 4)) % 4;
  const exthBuf = Buffer.alloc(exthTotalLen + exthPad);
  exthBuf.write('EXTH', 0, 'ascii');
  exthBuf.writeUInt32BE(exthTotalLen + exthPad, 4);
  exthBuf.writeUInt32BE(exthItems.length, 8);
  exthBody.copy(exthBuf, 12);

  // 3. 构造 Record 0（16B PalmDOC + 232B MOBI Header + EXTH + FullName）
  const mobiHeaderLen = 232;
  const fullNameBuf = encodeStr(fullName);
  const fullNameOffset = 16 + mobiHeaderLen + exthBuf.length;
  const rec0 = Buffer.alloc(fullNameOffset + fullNameBuf.length + 2);

  // PalmDOC Header
  rec0.writeUInt16BE(compression, 0);
  rec0.writeUInt32BE(fullTextBuf.length, 4);
  rec0.writeUInt16BE(textRecords.length, 8);
  rec0.writeUInt16BE(chunkSize, 10);
  rec0.writeUInt16BE(encryptionType, 12);

  // MOBI Header
  rec0.write('MOBI', 16, 'ascii');
  rec0.writeUInt32BE(mobiHeaderLen, 20);
  rec0.writeUInt32BE(2, 24); // Mobipocket Book
  rec0.writeUInt32BE(encoding, 28);
  rec0.writeUInt32BE(6, 36); // MOBI version 6
  rec0.writeUInt32BE(fullNameOffset, 84);
  rec0.writeUInt32BE(fullNameBuf.length, 88);
  const firstImageIndex = 1 + textRecords.length;
  rec0.writeUInt32BE(firstImageIndex, 108);
  rec0.writeUInt32BE(0x40, 128); // EXTH present flag
  rec0.writeUInt16BE(extraDataFlags, 242);

  exthBuf.copy(rec0, 16 + mobiHeaderLen);
  fullNameBuf.copy(rec0, fullNameOffset);

  // 附带一条伪封面图片记录（PNG 魔数），便于验证 coverRecordIndex 命中
  const fakeCoverRecord = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const allRecords = [rec0, ...textRecords, fakeCoverRecord];

  // 4. 拼装 PDB Header (78B) + Record Info List (8B * N) + 2B gap + Records
  const headerSize = 78 + allRecords.length * 8 + 2;
  const pdbHeader = Buffer.alloc(headerSize);
  Buffer.from(pdbName, 'utf8').copy(pdbHeader, 0, 0, 31);
  pdbHeader.write('BOOK', 60, 'ascii');
  pdbHeader.write('MOBI', 64, 'ascii');
  pdbHeader.writeUInt16BE(allRecords.length, 76);

  let curOffset = headerSize;
  for (let i = 0; i < allRecords.length; i++) {
    pdbHeader.writeUInt32BE(curOffset, 78 + i * 8);
    curOffset += allRecords[i].length;
  }

  return Buffer.concat([pdbHeader, ...allRecords]);
}

async function runAll() {
  // =========================================================================
  // 1. PDF 单栏/双栏布局检测与防跨栏重排
  // =========================================================================

  await test('PDF 单栏正文不误判为双栏（含右对齐页码与缩进）', () => {
    const pageWidth = 612;
    const items = [
      makePdfItem('Chapter 1: Foundations of Single-Column Layout', 72, 740, 360, 16),
      makePdfItem('This paragraph spans across the full page width naturally without any column split.', 72, 700, 460, 11),
      makePdfItem('Second line of the same single-column paragraph continues smoothly across center.', 72, 682, 455, 11),
      makePdfItem('    indented_code_block();', 100, 650, 170, 10),
      makePdfItem('Third line verifies right-aligned page number does not cause false split.', 72, 620, 440, 11),
      makePdfItem('12', 520, 40, 16, 9),
    ];

    // 故意打乱输入顺序，验证仍能按正确视觉阅读顺序重排
    const shuffled = [items[5], items[2], items[0], items[4], items[1], items[3]];
    const res = pdfEnhance.detectColumnsAndSortItems(shuffled, pageWidth);

    assert.equal(res.layout, 'single');
    assert.equal(res.columnCount, 1);
    assert.equal(res.splitX, null);
    assert.ok(res.items.every((it) => it.column === 0));
    assert.equal(res.items[0].str, items[0].str);
    assert.equal(res.items[res.items.length - 1].str, '12');
    assert.equal(res.cropBoxes.length, 1);
  });

  await test('PDF 学术论文：通栏标题+通栏摘要+双栏正文+通栏页脚防跨栏重排', () => {
    const pageWidth = 600;
    // 刻意按“逐行交错（先左栏再右栏）”的原始 pdf.js 顺序喂入，模拟最典型的跨栏串行故障源
    const items = [
      // 通栏标题（拆成多个紧邻词块，检验跨中缝连续行识别）
      makePdfItem('Attention Is All', 160, 760, 145, 18),
      makePdfItem('You Need (Extended)', 310, 760, 170, 18),
      // 通栏作者行（位于双栏正文上方居中）
      makePdfItem('A. Researcher, B. Scientist', 225, 732, 150, 11),
      // 通栏摘要
      makePdfItem('Abstract: This paper introduces a layout-aware reading engine spanning both columns cleanly.', 60, 700, 480, 10),

      // 双栏正文（左栏 x=55..275，中缝 275..325，右栏 x=325..545），逐行交错排列！
      makePdfItem('L1: Introduction begins in left column.', 55, 650, 215, 10),
      makePdfItem('R1: Experiments start in right column.', 325, 650, 215, 10),

      makePdfItem('L2: Left column second line follows L1.', 55, 632, 215, 10),
      makePdfItem('R2: Right column second line follows R1.', 325, 632, 215, 10),

      makePdfItem('L3: Left column third line continues.', 55, 614, 215, 10),
      makePdfItem('R3: Right column third line continues.', 325, 614, 215, 10),

      makePdfItem('L4: Left column finishes the section.', 55, 596, 215, 10),
      makePdfItem('R4: Right column concludes the page.', 325, 596, 215, 10),

      // 通栏页脚（底部居中）
      makePdfItem('Proceedings of KiraKira Conf 2026 - Page 1', 180, 45, 240, 9),
    ];

    const res = pdfEnhance.detectColumnsAndSortItems(items, pageWidth);
    assert.equal(res.layout, 'double');
    assert.equal(res.columnCount, 2);
    assert.ok(res.splitX > 275 && res.splitX < 325, `期望 splitX 位于中缝 (275,325)，实得 ${res.splitX}`);

    const texts = res.items.map((it) => it.str);
    const cols = res.items.map((it) => it.column);

    // 验证顺序：通栏标题(2项) + 作者 + 摘要 -> 左栏 L1..L4 -> 右栏 R1..R4 -> 页脚
    assert.deepEqual(texts, [
      'Attention Is All',
      'You Need (Extended)',
      'A. Researcher, B. Scientist',
      'Abstract: This paper introduces a layout-aware reading engine spanning both columns cleanly.',
      'L1: Introduction begins in left column.',
      'L2: Left column second line follows L1.',
      'L3: Left column third line continues.',
      'L4: Left column finishes the section.',
      'R1: Experiments start in right column.',
      'R2: Right column second line follows R1.',
      'R3: Right column third line continues.',
      'R4: Right column concludes the page.',
      'Proceedings of KiraKira Conf 2026 - Page 1',
    ]);
    assert.deepEqual(cols, [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 0]);

    // 验证双栏裁切框不重叠交叉
    assert.equal(res.cropBoxes.length, 2);
    assert.equal(res.cropBoxes[0].column, 1);
    assert.equal(res.cropBoxes[1].column, 2);
    assert.ok(res.cropBoxes[0].x + res.cropBoxes[0].width <= res.cropBoxes[1].x + 0.01);

    // 验证纯文本预览顺序不跨栏串行
    assert.ok(res.orderedText.indexOf('L4:') < res.orderedText.indexOf('R1:'));
  });

  await test('PDF 复杂分段：上半双栏 + 中间通栏图表标题 + 下半双栏顺序保真', () => {
    const pageWidth = 600;
    const items = [
      // 上半双栏
      makePdfItem('UL1 upper left line 1', 50, 720, 210, 10),
      makePdfItem('UR1 upper right line 1', 340, 720, 210, 10),
      makePdfItem('UL2 upper left line 2', 50, 702, 210, 10),
      makePdfItem('UR2 upper right line 2', 340, 702, 210, 10),
      // 中间通栏图注
      makePdfItem('Figure 1: Full-width architecture diagram caption spanning across both columns.', 60, 620, 480, 10),
      // 下半双栏
      makePdfItem('DL1 lower left line 1', 50, 560, 210, 10),
      makePdfItem('DR1 lower right line 1', 340, 560, 210, 10),
      makePdfItem('DL2 lower left line 2', 50, 542, 210, 10),
      makePdfItem('DR2 lower right line 2', 340, 542, 210, 10),
    ];

    const res = pdfEnhance.detectColumnsAndSortItems(items, pageWidth);
    assert.equal(res.layout, 'double');
    assert.deepEqual(
      res.items.map((i) => i.str.slice(0, 3)),
      ['UL1', 'UL2', 'UR1', 'UR2', 'Fig', 'DL1', 'DL2', 'DR1', 'DR2']
    );
    assert.deepEqual(
      res.items.map((i) => i.column),
      [1, 1, 2, 2, 0, 1, 1, 2, 2]
    );
  });

  await test('PDF 空数组与畸形项容错不崩溃', () => {
    const emptyRes = pdfEnhance.detectColumnsAndSortItems([], 612);
    assert.equal(emptyRes.layout, 'single');
    assert.deepEqual(emptyRes.items, []);

    const messyRes = pdfEnhance.detectColumnsAndSortItems([null, {}, { str: 'ok', x: 10, y: 20, width: 20 }], 0);
    assert.equal(messyRes.items.length, 1);
    assert.equal(messyRes.items[0].str, 'ok');
  });

  // =========================================================================
  // 2. MOBI / AZW3 解析器（PalmDOC LZ77、EXTH、CP1252、DRM 识别）
  // =========================================================================

  await test('PalmDOC LZ77 压缩与解压往返无损（含中文 UTF-8、回溯与空格合并字节）', () => {
    const sample =
      'Hello World! Hello World! Hello World! The quick brown fox jumps over the lazy dog. ' +
      '重复中文段落测试：KiraKira 阅读空间 V2 支持零依赖解析 MOBI 与 AZW3。重复中文段落测试！';
    const raw = Buffer.from(sample, 'utf8');
    const compressed = extraFormats.compressPalmDoc(raw);
    assert.ok(compressed.length < raw.length, 'LZ77 应产生正向压缩收益');
    const restored = extraFormats.decompressPalmDoc(compressed);
    assert.equal(restored.toString('utf8'), sample);
  });

  await test('合成标准 MOBI6 + EXTH + PalmDOC LZ77 + 多章节分页解析', () => {
    const html = [
      '<html><body>',
      '<h1>第一章 引言</h1><p>这是第一章正文内容，包含重复词组：阅读空间、阅读空间、阅读空间。</p>',
      '<mbp:pagebreak/>',
      '<h2>第二章 核心算法</h2><p>PalmDOC LZ77 解压与 extraDataFlags 尾部剥离均正常工作。</p>',
      '</body></html>',
    ].join('');

    const mobiBuf = buildSyntheticMobiBuffer({
      pdbName: 'Fallback_Book',
      fullName: 'Original Full Name',
      updatedTitle: 'KiraKira 电子书解析指南',
      authors: ['林浅', 'Kira Team'],
      publisher: 'KiraKira Publishing',
      coverOffset: 0,
      encoding: 65001,
      compression: 2,
      htmlText: html,
      chunkSize: 120, // 强制拆分成多条 PalmDOC 记录
      extraDataFlags: 1,
      appendTrailingOverlap: true,
    });

    const parsed = extraFormats.parseMobiBuffer(mobiBuf, { fileName: 'sample.mobi' });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.drmProtected, false);
    assert.equal(parsed.format, 'mobi');
    assert.equal(parsed.title, 'KiraKira 电子书解析指南');
    assert.equal(parsed.author, '林浅 / Kira Team');
    assert.equal(parsed.encoding, 'utf-8');
    assert.equal(parsed.coverOffset, 0);
    assert.ok(parsed.coverRecordIndex >= 2);
    assert.equal(parsed.chapters.length, 2);
    assert.equal(parsed.chapters[0].title, '第一章 引言');
    assert.ok(parsed.chapters[0].text.includes('阅读空间、阅读空间、阅读空间'));
    assert.equal(parsed.chapters[1].title, '第二章 核心算法');
    assert.ok(parsed.chapters[1].text.includes('extraDataFlags'));
  });

  await test('MOBI CP1252 编码正确解码智能引号与破折号', () => {
    // CP1252: 0x93=“ 0x94=” 0x97=—
    const cp1252Html = Buffer.concat([
      Buffer.from('<p>Quote: ', 'ascii'),
      Buffer.from([0x93]),
      Buffer.from('Hello', 'ascii'),
      Buffer.from([0x94, 0x20, 0x97, 0x20]),
      Buffer.from('World</p>', 'ascii'),
    ]);
    const mobiBuf = buildSyntheticMobiBuffer({
      updatedTitle: 'CP1252 Book',
      authors: ['Author A'],
      encoding: 1252,
      compression: 2,
      htmlText: cp1252Html,
    });

    const parsed = extraFormats.parseMobiBuffer(mobiBuf, { fileName: 'cp1252.mobi' });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.encoding, 'cp1252');
    assert.equal(parsed.chapters.length, 1);
    assert.ok(parsed.chapters[0].text.includes('“Hello” — World'), `实际解码为: ${parsed.chapters[0].text}`);
  });

  await test('DRM 加密 MOBI 不崩溃且给出清晰中文提示并保留元数据', () => {
    const drmBuf = buildSyntheticMobiBuffer({
      updatedTitle: '受版权保护的畅销书',
      authors: ['畅销书作者'],
      encryptionType: 2,
      htmlText: '<p>encrypted bytes</p>',
    });

    const parsed = extraFormats.parseMobiBuffer(drmBuf, { fileName: 'locked.azw3' });
    assert.equal(parsed.ok, false);
    assert.equal(parsed.drmProtected, true);
    assert.equal(parsed.title, '受版权保护的畅销书');
    assert.equal(parsed.author, '畅销书作者');
    assert.deepEqual(parsed.chapters, []);
    assert.match(parsed.error, /DRM|加密/);
    assert.ok(parsed.warnings.length >= 1);
  });

  await test('损坏或截断的 MOBI Buffer 优雅返回错误不抛异常', () => {
    const r1 = extraFormats.parseMobiBuffer(Buffer.from('too short'));
    assert.equal(r1.ok, false);
    assert.match(r1.error, /78/);

    const r2 = extraFormats.parseMobiBuffer(null);
    assert.equal(r2.ok, false);
  });

  // =========================================================================
  // 3. EPUB 富内容安全清洗与多标准脚注提取
  // =========================================================================

  await test('EPUB 脚注提取：覆盖 epub:type、role、class 与 #fn/#note 锚点并清洗 XSS/回链', () => {
    const epubHtml = `
      <div class="chapter">
        <script>alert('xss')</script>
        <p onclick="evil()">
          正文第一句引用 EPUB3 脚注<a id="ref1" epub:type="noteref" href="#fn-epub3">1</a>，
          第二句引用 ARIA 角色脚注<a role="doc-noteref" href="#fn-role">[2]</a>，
          第三句引用 class 脚注<a class="fnref" href="#fn-class">3</a>，
          第四句引用传统锚点脚注<a href="#note-legacy">*</a>，
          以及安全链接过滤<a href="javascript:alert(1)">bad</a>。
        </p>

        <aside id="fn-epub3" epub:type="footnote">
          <p>这是 <em>EPUB 3</em> 标准脚注内容。<a href="#ref1" class="backref">↩</a></p>
        </aside>

        <div id="fn-role" role="doc-footnote">
          这是 ARIA doc-footnote 脚注内容。<a href="#ref2">↑</a>
        </div>

        <p id="fn-class" class="footnote">
          这是经典 class="footnote" 脚注内容。<a href="#ref3">[返回]</a>
        </p>

        <div class="endnotes">
          <p id="note-legacy">这是仅通过 #note 锚点关联的旧版 EPUB2 脚注。</p>
        </div>
      </div>
    `;

    const res = extraFormats.extractEpubFootnotes(epubHtml);

    // XSS 清洗断言
    assert.ok(!res.html.includes('<script>'));
    assert.ok(!res.html.includes('onclick='));
    assert.ok(!res.html.includes('javascript:alert'));

    // 4 种来源全部提取命中
    assert.equal(res.stats.totalDefinitions, 4);
    assert.equal(res.stats.matchedReferences, 4);

    assert.equal(res.footnotes['fn-epub3'].source, 'epub-type');
    assert.equal(res.footnotes['fn-epub3'].label, '1');
    assert.equal(res.footnotes['fn-epub3'].text, '这是 EPUB 3 标准脚注内容。');
    assert.deepEqual(res.footnotes['fn-epub3'].backRefIds, ['ref1']);

    assert.equal(res.footnotes['fn-role'].source, 'role');
    assert.equal(res.footnotes['fn-role'].label, '[2]');
    assert.equal(res.footnotes['fn-role'].text, '这是 ARIA doc-footnote 脚注内容。');

    assert.equal(res.footnotes['fn-class'].source, 'class');
    assert.equal(res.footnotes['fn-class'].text, '这是经典 class="footnote" 脚注内容。');

    assert.equal(res.footnotes['note-legacy'].source, 'anchor');
    assert.equal(res.footnotes['note-legacy'].label, '*');
    assert.equal(res.footnotes['note-legacy'].text, '这是仅通过 #note 锚点关联的旧版 EPUB2 脚注。');

    // 正文引用链接已注入前端弹窗 data 属性
    assert.ok(res.html.includes('data-reader-footnote-id="fn-epub3"'));
    assert.ok(res.html.includes('data-reader-footnote-id="note-legacy"'));

    // 测试 removeDefinitions: true 模式可把底部脚注块从正文 HTML 移除，但保留引用端弹窗标记
    const stripped = extraFormats.extractEpubFootnotes(epubHtml, { removeDefinitions: true });
    assert.ok(!stripped.html.includes('<aside id="fn-epub3"'));
    assert.ok(!stripped.html.includes('<div id="fn-role"'));
    assert.ok(stripped.html.includes('data-reader-footnote-id="fn-epub3"'));
    assert.equal(Object.keys(stripped.footnotes).length, 4);
  });

  // =========================================================================
  // 4. CBR / CBZ 归档魔数检测与本机解压桥接
  // =========================================================================

  await test('归档格式魔数精准识别：ZIP/CBZ、RAR4/CBR、RAR5/CBR、7z/CB7、PDF、未知', () => {
    const zipRes = extraFormats.detectArchiveFormat(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]));
    assert.equal(zipRes.format, 'zip');
    assert.equal(zipRes.comicType, 'cbz');
    assert.equal(zipRes.supportedNatively, true);

    const emptyZipRes = extraFormats.detectArchiveFormat(Buffer.from([0x50, 0x4b, 0x05, 0x06, 0x00, 0x00]));
    assert.equal(emptyZipRes.format, 'zip');

    const rar4Res = extraFormats.detectArchiveFormat(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0xcf]));
    assert.equal(rar4Res.format, 'rar4');
    assert.equal(rar4Res.comicType, 'cbr');
    assert.equal(rar4Res.supportedNatively, false);

    const rar5Res = extraFormats.detectArchiveFormat(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]));
    assert.equal(rar5Res.format, 'rar5');
    assert.equal(rar5Res.comicType, 'cbr');
    assert.equal(rar5Res.supportedNatively, false);

    const sevenZRes = extraFormats.detectArchiveFormat(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00]));
    assert.equal(sevenZRes.format, '7z');
    assert.equal(sevenZRes.comicType, 'cb7');

    const pdfRes = extraFormats.detectArchiveFormat(Buffer.from('%PDF-1.7\n'));
    assert.equal(pdfRes.format, 'pdf');

    const unkRes = extraFormats.detectArchiveFormat(Buffer.from([0x01, 0x02, 0x03, 0x04]));
    assert.equal(unkRes.format, 'unknown');

    const emptyRes = extraFormats.detectArchiveFormat(Buffer.alloc(0));
    assert.equal(emptyRes.format, 'unknown');
  });

  await test('CBR 工具探测与解压桥接：命中 7z、缺失工具引导、伪装 ZIP 识别零崩溃', async () => {
    // 1) 模拟本机缺失 7z/unrar
    const missing = extraFormats.probeCbrExtractor({
      platform: 'win32',
      whichFn: () => null,
      existsSync: () => false,
    });
    assert.equal(missing.available, false);
    assert.equal(missing.tool, null);
    assert.match(missing.guide, /7-Zip|cbz/i);

    // 2) 模拟 Windows 默认安装路径命中 7-Zip
    const hit7z = extraFormats.probeCbrExtractor({
      platform: 'win32',
      whichFn: () => null,
      existsSync: (p) => p === 'C:\\Program Files\\7-Zip\\7z.exe',
    });
    assert.equal(hit7z.available, true);
    assert.equal(hit7z.tool, '7z');

    // 3) 伪装成 .cbr 的 ZIP 文件被准确拦截并提示走原生 CBZ
    const fakeCbrZip = path.join(tempDir, 'misnamed.cbr');
    fs.writeFileSync(fakeCbrZip, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]));
    const zipBridge = await extraFormats.extractCbrArchive(fakeCbrZip, path.join(tempDir, 'out-zip'));
    assert.equal(zipBridge.ok, false);
    assert.equal(zipBridge.misnamedAsZip, true);
    assert.equal(zipBridge.detectedFormat, 'zip');

    // 4) 真 RAR5 魔数文件在工具缺失时零崩溃返回中文引导
    const fakeRar5 = path.join(tempDir, 'comic.cbr');
    fs.writeFileSync(fakeRar5, Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00, 0x00]));
    const noToolRes = await extraFormats.extractCbrArchive(fakeRar5, path.join(tempDir, 'out-no-tool'), {
      probeOptions: { platform: 'win32', whichFn: () => null, existsSync: () => false },
    });
    assert.equal(noToolRes.ok, false);
    assert.equal(noToolRes.errorCode, 'EXTRACTOR_NOT_FOUND');
    assert.match(noToolRes.guide, /7-Zip/);

    // 5) 模拟 7z 成功解压输出页面图片并按自然数字排序
    const outOkDir = path.join(tempDir, 'out-ok');
    const mockExtract = await extraFormats.extractCbrArchive(fakeRar5, outOkDir, {
      probeOptions: { platform: 'win32', whichFn: (cmd) => (cmd === '7z.exe' ? 'C:\\tools\\7z.exe' : null) },
      execFileFn: async (exe, args) => {
        assert.equal(exe, 'C:\\tools\\7z.exe');
        assert.equal(args[0], 'x');
        fs.writeFileSync(path.join(outOkDir, 'page10.jpg'), 'img10');
        fs.writeFileSync(path.join(outOkDir, 'page2.jpg'), 'img2');
        return { stdout: 'Everything is Ok', stderr: '' };
      },
    });
    assert.equal(mockExtract.ok, true);
    assert.equal(mockExtract.tool, '7z');
    assert.deepEqual(
      mockExtract.files.map((f) => path.basename(f)),
      ['page2.jpg', 'page10.jpg']
    );
  });

  // =========================================================================
  // 5. Windows 原生离线 OCR（注入 runner、优雅降级 + 真机实测）
  // =========================================================================

  await test('OCR 入口注入 runner：支持 DataURL/Buffer、中文空格规整与结构化输出', async () => {
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const dataUrl = `data:image/png;base64,${fakePng.toString('base64')}`;

    const res = await pdfEnhance.recognizeImageBase64(dataUrl, {
      lang: 'zh-Hans-CN',
      runner: async ({ imageBuffer, imageExt, lang }) => {
        assert.equal(imageExt, '.png');
        assert.equal(lang, 'zh-Hans-CN');
        assert.equal(imageBuffer.length, fakePng.length);
        return {
          ok: true,
          rawText: 'KiraKira 阅 读 空 间 2026',
          detectedLang: 'zh-Hans-CN',
          lines: [
            { text: 'KiraKira 阅 读 空 间 2026', words: [] },
            { text: '双 栏 论 文 精 读 引 擎', words: [] },
          ],
        };
      },
    });

    assert.equal(res.ok, true);
    assert.equal(res.detectedLang, 'zh-Hans-CN');
    assert.equal(res.lines[0].text, 'KiraKira 阅读空间 2026');
    assert.equal(res.lines[1].text, '双栏论文精读引擎');
    assert.equal(res.text, 'KiraKira 阅读空间 2026\n双栏论文精读引擎');
  });

  await test('OCR 优雅降级：非 Windows、无语言包、超时异常与无效图像输入均不崩溃', async () => {
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

    const nonWin = await pdfEnhance.recognizeImageBase64(fakePng, { platform: 'linux' });
    assert.equal(nonWin.ok, false);
    assert.equal(nonWin.errorCode, 'UNSUPPORTED_PLATFORM');
    assert.match(nonWin.fallbackHint, /AI 视觉模型/);

    const noLang = await pdfEnhance.recognizeImageBase64(fakePng, {
      runner: async () => ({ ok: false, errorCode: 'NO_OCR_LANGUAGE', error: 'no lang' }),
    });
    assert.equal(noLang.ok, false);
    assert.equal(noLang.errorCode, 'NO_OCR_LANGUAGE');
    assert.match(noLang.fallbackHint, /AI 视觉模型/);

    const crashed = await pdfEnhance.recognizeImageBase64(fakePng, {
      runner: async () => {
        const e = new Error('timeout');
        e.code = 'OCR_TIMEOUT';
        throw e;
      },
    });
    assert.equal(crashed.ok, false);
    assert.equal(crashed.errorCode, 'OCR_TIMEOUT');
    assert.match(crashed.fallbackHint, /AI 视觉模型/);

    const badInput = await pdfEnhance.recognizeImageBase64('not-a-valid-image!!!');
    assert.equal(badInput.ok, false);
    assert.equal(badInput.errorCode, 'INVALID_BASE64');
  });

  await test('Windows 真机 WinRT OCR 实测（若本机已安装语言包则合成 PNG 文字图现场识别）', async () => {
    if (process.platform !== 'win32') {
      console.log('SKIP 非 Windows 平台，跳过真机 WinRT OCR 实测');
      return;
    }

    const langs = await pdfEnhance.listAvailableOcrLanguages({ timeoutMs: 10000 });
    if (!langs.ok || !langs.languages.length) {
      console.log('SKIP 本机未安装 Windows OCR 语言包，跳过真机识别');
      return;
    }

    // 使用 Windows 自带 System.Drawing 动态绘制一张清晰白底黑字 PNG 测试图
    const testPngPath = path.join(tempDir, 'winrt-ocr-live.png');
    const drawPs1Path = path.join(tempDir, 'draw-ocr-fixture.ps1');
    const hasZh = langs.languages.some((l) => /^zh/i.test(l.tag));
    const drawText = hasZh ? 'KiraKira 阅读空间 2026' : 'KiraKira Reader 2026';
    const targetLang = hasZh ? 'zh-Hans-CN' : langs.languages[0].tag;

    const psDraw = [
      'Add-Type -AssemblyName System.Drawing',
      '$text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:KIRAKIRA_TEST_TEXT_B64))',
      '$outPath = $env:KIRAKIRA_TEST_PNG',
      '$bmp = New-Object System.Drawing.Bitmap(640, 140)',
      '$g = [System.Drawing.Graphics]::FromImage($bmp)',
      '$g.Clear([System.Drawing.Color]::White)',
      '$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAlias',
      '$font = New-Object System.Drawing.Font("Microsoft YaHei", 28, [System.Drawing.FontStyle]::Regular)',
      '$g.DrawString($text, $font, [System.Drawing.Brushes]::Black, 20, 40)',
      '$bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)',
      '$g.Dispose(); $bmp.Dispose(); $font.Dispose()',
    ].join('\r\n');
    fs.writeFileSync(drawPs1Path, psDraw, 'ascii');
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', drawPs1Path],
      {
        timeout: 10000,
        windowsHide: true,
        env: {
          ...process.env,
          KIRAKIRA_TEST_PNG: testPngPath,
          KIRAKIRA_TEST_TEXT_B64: Buffer.from(drawText, 'utf8').toString('base64'),
        },
      }
    );

    const pngBuf = fs.readFileSync(testPngPath);
    const ocrRes = await pdfEnhance.recognizeImageBase64(pngBuf, {
      lang: targetLang,
      timeoutMs: 15000,
    });

    assert.equal(ocrRes.ok, true, `真机 WinRT OCR 失败: ${ocrRes.error}`);
    assert.ok(ocrRes.text.includes('KiraKira') && ocrRes.text.includes('2026'), `实测 OCR 文本未命中英文/数字: "${ocrRes.text}"`);
    if (hasZh) {
      const zhHits = ['阅', '读', '空', '间'].filter((ch) => ocrRes.text.includes(ch)).length;
      assert.ok(zhHits >= 3, `中文真机 OCR 命中率过低 (${zhHits}/4)，实得: "${ocrRes.text}"`);
    }
    console.log(`  [WinRT OCR 真机实测] lang=${ocrRes.detectedLang} text="${ocrRes.text}"`);
  });

  console.log(`\nALL PASSED (${passed} tests)`);
}

runAll()
  .catch((err) => {
    console.error('\nTEST FAILED:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_) {}
  });
