// src/main/reader/reader-extra-formats.js
// KiraKira 阅读空间 V2 — 扩展电子书/漫画格式解析模块（零新增 npm 依赖，CommonJS，UTF-8 无 BOM）
// 1) parseMobiBuffer: MOBI / AZW3 (PalmDB / PalmDOC LZ77 / HUFF/CDIC / EXTH) 基础解析与 DRM 友好提示
// 2) extractEpubFootnotes: EPUB 富内容安全清洗与多标准脚注提取映射（弹窗展示不跳页）
// 3) detectArchiveFormat / probeCbrExtractor / extractCbrArchive: CBZ/CBR 魔数识别与本机解压桥接
'use strict';

const fs = require('fs');
const path = require('path');
const { execFile, execFileSync } = require('child_process');

// ---------------------------------------------------------------------------
// 通用字符编码与 HTML 工具
// ---------------------------------------------------------------------------

// Windows-1252 (CP1252) 0x80..0x9F 扩展字符映射表
const CP1252_EXT = [
  0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
  0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008d, 0x017d, 0x008f,
  0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178,
];

function decodeCp1252(buf) {
  if (!buf || !buf.length) return '';
  let out = '';
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b >= 0x80 && b <= 0x9f) {
      out += String.fromCharCode(CP1252_EXT[b - 0x80]);
    } else {
      out += String.fromCharCode(b);
    }
  }
  return out;
}

function decodeTextByEncoding(buf, encodingCode) {
  if (!buf || !buf.length) return '';
  if (encodingCode === 1252) {
    return decodeCp1252(buf);
  }
  return buf.toString('utf8');
}

function decodeHtmlEntities(str) {
  if (typeof str !== 'string' || !str) return '';
  const named = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    mdash: '—',
    ndash: '–',
    hellip: '…',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    copy: '©',
  };
  return str.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch (_) {
          return full;
        }
      }
      return full;
    }
    return Object.prototype.hasOwnProperty.call(named, body) ? named[body] : full;
  });
}

function sanitizeRichHtml(html) {
  if (typeof html !== 'string' || !html) return '';
  let out = html;
  // 移除危险标签及内容
  out = out.replace(/<\s*(script|style|iframe|object|embed|form)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  out = out.replace(/<\s*(script|iframe|object|embed|meta|base|link)\b[^>]*\/?>/gi, '');
  // 移除内联事件处理器（onclick / onerror 等）
  out = out.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // 阻断 javascript: / vbscript: 伪协议链接
  out = out.replace(/(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript):[^"']*\2/gi, '$1=$2#$2');
  return out;
}

function htmlToPlainText(html) {
  if (typeof html !== 'string' || !html) return '';
  const withBreaks = html
    .replace(/<\s*(?:script|style)[^>]*>[\s\S]*?<\s*\/\s*(?:script|style)\s*>/gi, '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/\s*(?:p|div|h[1-6]|li|blockquote|section|article|tr|aside)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeHtmlEntities(withBreaks)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------------------------------------------------------------------------
// 一、MOBI / AZW3 (PalmDB / PalmDOC / HUFF/CDIC) 基础解析器
// ---------------------------------------------------------------------------

/**
 * 标准 PalmDOC LZ77 解压算法。
 */
function decompressPalmDoc(inputBuf) {
  const buf = Buffer.isBuffer(inputBuf) ? inputBuf : Buffer.from(inputBuf || []);
  const out = [];
  let i = 0;
  const len = buf.length;

  while (i < len) {
    const b = buf[i++];
    if (b === 0x00) {
      out.push(0x00);
    } else if (b >= 0x01 && b <= 0x08) {
      // 紧随其后的 b 个字节按字面量拷贝
      const count = Math.min(b, len - i);
      for (let k = 0; k < count; k++) {
        out.push(buf[i++]);
      }
    } else if (b <= 0x7f) {
      out.push(b);
    } else if (b >= 0x80 && b <= 0xbf) {
      // 2 字节长度-距离对（LZ77 回溯）
      if (i >= len) break;
      const next = buf[i++];
      const pair = ((b << 8) | next) & 0x3fff;
      const distance = pair >> 3;
      const copyLen = (pair & 0x07) + 3;
      if (distance === 0 || distance > out.length) {
        // 防御损坏字节流导致的越界
        continue;
      }
      for (let k = 0; k < copyLen; k++) {
        out.push(out[out.length - distance]);
      }
    } else {
      // 0xC0..0xFF: 空格 + (b ^ 0x80)
      out.push(0x20);
      out.push(b ^ 0x80);
    }
  }
  return Buffer.from(out);
}

/**
 * 标准 PalmDOC LZ77 压缩算法（用于工具链与高保真单元测试合成）。
 */
function compressPalmDoc(inputBuf) {
  const buf = Buffer.isBuffer(inputBuf) ? inputBuf : Buffer.from(String(inputBuf || ''), 'utf8');
  const out = [];
  let i = 0;
  const len = buf.length;

  while (i < len) {
    // 1. 尝试在最近 2047 字节窗口内查找 3..10 字节的最长匹配
    let bestDist = 0;
    let bestLen = 0;
    const maxWindow = Math.min(i, 2047);
    const maxMatch = Math.min(10, len - i);
    if (maxMatch >= 3 && maxWindow > 0) {
      for (let dist = 1; dist <= maxWindow; dist++) {
        let matchLen = 0;
        while (matchLen < maxMatch && buf[i - dist + matchLen] === buf[i + matchLen]) {
          matchLen++;
        }
        if (matchLen >= 3 && matchLen > bestLen) {
          bestLen = matchLen;
          bestDist = dist;
          if (bestLen === 10) break;
        }
      }
    }

    if (bestLen >= 3) {
      const pair = 0x8000 | ((bestDist << 3) & 0x3ff8) | ((bestLen - 3) & 0x07);
      out.push((pair >> 8) & 0xff, pair & 0xff);
      i += bestLen;
      continue;
    }

    // 2. 尝试 0xC0..0xFF 空格 + 可打印 ASCII (0x40..0x7F) 合并压缩
    if (buf[i] === 0x20 && i + 1 < len && buf[i + 1] >= 0x40 && buf[i + 1] <= 0x7f) {
      out.push(buf[i + 1] ^ 0x80);
      i += 2;
      continue;
    }

    // 3. 普通单字节 (0x09..0x7F 或 0x00)
    if (buf[i] === 0x00 || (buf[i] >= 0x09 && buf[i] <= 0x7f)) {
      out.push(buf[i]);
      i++;
      continue;
    }

    // 4. 高位/特殊控制字节（如 UTF-8 多字节序列）使用 0x01..0x08 字面量块打包
    const chunkStart = i;
    while (
      i < len &&
      i - chunkStart < 8 &&
      (buf[i] >= 0x80 || (buf[i] >= 0x01 && buf[i] <= 0x08))
    ) {
      i++;
    }
    const count = i - chunkStart;
    out.push(count);
    for (let k = 0; k < count; k++) {
      out.push(buf[chunkStart + k]);
    }
  }

  return Buffer.from(out);
}

/**
 * 读取 MOBI 正文记录尾部的反向变长整数（trailing entry size）。
 */
function readBackwardVarint(buf, endExclusive) {
  let val = 0;
  let shift = 0;
  let pos = endExclusive;
  while (pos > 0 && shift < 28) {
    pos--;
    const b = buf[pos];
    val |= (b & 0x7f) << shift;
    shift += 7;
    if ((b & 0x80) !== 0) break;
  }
  return val;
}

/**
 * 依据 MOBI header 的 extraDataFlags 剥离正文记录尾部的附加元数据/多字节重叠尾巴。
 */
function stripTrailingData(recordBuf, extraDataFlags) {
  if (!extraDataFlags || !recordBuf || recordBuf.length === 0) return recordBuf;
  let end = recordBuf.length;

  // bit 1..15 对应多组反向变长尾部条目
  let flags = extraDataFlags >> 1;
  while (flags > 0 && end > 0) {
    if (flags & 1) {
      const size = readBackwardVarint(recordBuf, end);
      if (size > 0 && size <= end) {
        end -= size;
      }
    }
    flags >>= 1;
  }

  // bit 0 表示多字节字符重叠尾部：最后一字节低 2 位 + 1 为需要剥离的字节数
  if ((extraDataFlags & 1) !== 0 && end > 0) {
    const overlap = (recordBuf[end - 1] & 0x03) + 1;
    if (overlap <= end) {
      end -= overlap;
    }
  }

  return recordBuf.subarray(0, Math.max(0, end));
}

/**
 * HUFF/CDIC 基础解码器：解析 MOBI 的 HUFF 表与 CDIC 字典记录。
 */
function createHuffCdicDecoder(records, huffOffset, huffCount) {
  if (!huffCount || huffOffset <= 0 || huffOffset >= records.length) {
    return null;
  }
  const huffRec = records[huffOffset];
  if (!huffRec || huffRec.length < 24 || huffRec.subarray(0, 4).toString('ascii') !== 'HUFF') {
    return null;
  }

  const off1 = huffRec.readUInt32BE(16);
  const off2 = huffRec.readUInt32BE(20);
  if (off1 + 256 * 4 > huffRec.length || off2 + 64 * 4 > huffRec.length) {
    return null;
  }

  const dict1 = new Array(256);
  for (let i = 0; i < 256; i++) {
    const v = huffRec.readUInt32BE(off1 + i * 4);
    dict1[i] = { codelen: v & 0x1f, term: (v & 0x80) !== 0, maxcode: v >>> 8 };
  }

  const mincode = new Array(33).fill(0n);
  const maxcode = new Array(33).fill(0n);
  for (let i = 1; i <= 32; i++) {
    const idx = (i - 1) * 2;
    const minv = BigInt(huffRec.readUInt32BE(off2 + idx * 4));
    const maxv = BigInt(huffRec.readUInt32BE(off2 + (idx + 1) * 4));
    mincode[i] = minv << BigInt(32 - i);
    maxcode[i] = ((maxv + 1n) << BigInt(32 - i)) - 1n;
  }

  const dictionary = [];
  for (let c = 1; c < huffCount; c++) {
    const rec = records[huffOffset + c];
    if (!rec || rec.length < 16 || rec.subarray(0, 4).toString('ascii') !== 'CDIC') continue;
    const phrases = rec.readUInt32BE(8);
    const bits = rec.readUInt32BE(12);
    const n = Math.min(1 << bits, phrases - dictionary.length);
    for (let j = 0; j < n; j++) {
      const ptrPos = 16 + j * 2;
      if (ptrPos + 2 > rec.length) break;
      const off = rec.readUInt16BE(ptrPos);
      const entryPos = 16 + off;
      if (entryPos + 2 > rec.length) break;
      const blen = rec.readUInt16BE(entryPos);
      const sliceLen = blen & 0x7fff;
      const flag = (blen & 0x8000) !== 0;
      const slice = rec.subarray(entryPos + 2, Math.min(rec.length, entryPos + 2 + sliceLen));
      dictionary.push({ slice, flag });
    }
  }

  function unpack(dataBuf, depth = 0) {
    if (depth > 32) {
      throw new Error('HUFF/CDIC 递归层级超出上限');
    }
    const chunks = [];
    let bitsLeft = dataBuf.length * 8;
    const padded = Buffer.concat([dataBuf, Buffer.alloc(8)]);
    let pos = 0;
    let x = padded.readBigUInt64BE(0);
    let n = 32;

    while (true) {
      if (n <= 0) {
        pos += 4;
        if (pos + 8 <= padded.length) {
          x = padded.readBigUInt64BE(pos);
        }
        n += 32;
      }
      const code = (x >> BigInt(n)) & 0xffffffffn;
      const topByte = Number(code >> 24n);
      let { codelen, term, maxcode: r } = dict1[topByte];
      let codeVal = BigInt(r);

      if (!term) {
        while (codelen < 32 && code < mincode[codelen]) {
          codelen++;
        }
        codeVal = maxcode[codelen];
      }
      if (codelen === 0) break;

      n -= codelen;
      bitsLeft -= codelen;
      if (bitsLeft < 0) break;

      const idx = Number((codeVal - code) >> BigInt(32 - codelen));
      const entry = dictionary[idx];
      if (!entry) break;
      if (entry.flag) {
        chunks.push(entry.slice);
      } else {
        chunks.push(unpack(entry.slice, depth + 1));
      }
    }
    return Buffer.concat(chunks);
  }

  return { unpack };
}

/**
 * 解析 Record 0 中的 EXTH 元数据区块。
 */
function parseExthHeader(rec0, offset, encodingCode) {
  const result = {
    authors: [],
    updatedTitle: '',
    publisher: '',
    description: '',
    isbn: '',
    subject: '',
    publishDate: '',
    language: '',
    coverOffset: null,
    thumbnailOffset: null,
    rawRecords: [],
  };

  if (offset + 12 > rec0.length) return result;
  if (rec0.subarray(offset, offset + 4).toString('ascii') !== 'EXTH') return result;

  const exthLen = rec0.readUInt32BE(offset + 4);
  const recordCount = rec0.readUInt32BE(offset + 8);
  const limit = Math.min(rec0.length, offset + exthLen);

  let cursor = offset + 12;
  for (let i = 0; i < recordCount && cursor + 8 <= limit; i++) {
    const type = rec0.readUInt32BE(cursor);
    const len = rec0.readUInt32BE(cursor + 4);
    if (len < 8 || cursor + len > limit) break;
    const data = rec0.subarray(cursor + 8, cursor + len);
    cursor += len;

    if (type === 201 && data.length >= 4) {
      result.coverOffset = data.readUInt32BE(0);
    } else if (type === 202 && data.length >= 4) {
      result.thumbnailOffset = data.readUInt32BE(0);
    } else {
      const textVal = decodeTextByEncoding(data, encodingCode).replace(/\0+$/g, '').trim();
      if (type === 100 && textVal) result.authors.push(textVal);
      else if (type === 101 && textVal) result.publisher = textVal;
      else if (type === 103 && textVal) result.description = textVal;
      else if (type === 104 && textVal) result.isbn = textVal;
      else if (type === 105 && textVal) result.subject = textVal;
      else if (type === 106 && textVal) result.publishDate = textVal;
      else if (type === 503 && textVal) result.updatedTitle = textVal;
      else if (type === 524 && textVal) result.language = textVal;
    }
    result.rawRecords.push({ type, byteLength: data.length });
  }

  return result;
}

/**
 * 将解压后的 MOBI HTML 正文切分为标准化章节数组。
 */
function splitMobiHtmlToChapters(rawHtml, fallbackTitle) {
  const cleanedFull = sanitizeRichHtml(rawHtml || '');
  const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(cleanedFull);
  const bodyHtml = bodyMatch ? bodyMatch[1] : cleanedFull;

  // 优先按 <mbp:pagebreak/> 或显式分页样式切分
  const pageBreakRegex = /<mbp:pagebreak\b[^>]*\/?>|<div[^>]*style=["'][^"']*page-break-(?:before|after)\s*:\s*always[^"']*["'][^>]*>\s*<\/div>/gi;
  let segments = bodyHtml
    .split(pageBreakRegex)
    .map((s) => s.trim())
    .filter((s) => htmlToPlainText(s).length > 0);

  // 若无显式分页标记且存在多个 <h1>/<h2> 标题，按标题切分章节
  if (segments.length <= 1) {
    const headingParts = bodyHtml
      .split(/(?=<h[12]\b[^>]*>)/i)
      .map((s) => s.trim())
      .filter((s) => htmlToPlainText(s).length > 0);
    if (headingParts.length > 1) {
      segments = headingParts;
    }
  }

  if (segments.length === 0) {
    const text = htmlToPlainText(bodyHtml);
    if (!text) return [];
    segments = [bodyHtml];
  }

  return segments.map((segHtml, idx) => {
    const headingMatch = /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(segHtml);
    let chTitle = headingMatch ? htmlToPlainText(headingMatch[1]).trim() : '';
    const text = htmlToPlainText(segHtml);
    if (!chTitle) {
      const firstLine = (text.split('\n').find((l) => l.trim().length > 0) || '').trim();
      chTitle = firstLine && firstLine.length <= 60
        ? firstLine
        : (segments.length === 1 && fallbackTitle ? fallbackTitle : `第 ${idx + 1} 章`);
    }
    return {
      index: idx,
      title: chTitle,
      html: segHtml,
      text,
    };
  });
}

/**
 * 核心导出：解析 MOBI / AZW3 (PalmDB / PalmDOC / HUFF/CDIC) Buffer。
 *
 * @param {Buffer|Uint8Array} inputBuf MOBI/AZW3 原始二进制数据
 * @param {object} [options]
 * @param {string} [options.fileName=''] 原始文件名（用于兜底书名）
 * @returns {object} { ok, format, drmProtected, title, author, encoding, coverOffset, coverRecordIndex, metadata, chapters, warnings, error }
 */
function parseMobiBuffer(inputBuf, { fileName = '', maxRecords = 20000 } = {}) {
  const warnings = [];
  const baseName = fileName ? path.basename(fileName, path.extname(fileName)) : '';

  const fail = (error, extra = {}) => ({
    ok: false,
    format: extra.format || 'mobi',
    drmProtected: Boolean(extra.drmProtected),
    title: extra.title || baseName || '未命名电子书',
    author: extra.author || '',
    encoding: extra.encoding || 'utf-8',
    coverOffset: extra.coverOffset != null ? extra.coverOffset : null,
    coverRecordIndex: extra.coverRecordIndex != null ? extra.coverRecordIndex : null,
    metadata: extra.metadata || {},
    chapters: [],
    warnings,
    error,
  });

  if (!inputBuf || !(Buffer.isBuffer(inputBuf) || inputBuf instanceof Uint8Array)) {
    return fail('输入数据不是有效的二进制 Buffer');
  }
  const buf = Buffer.isBuffer(inputBuf) ? inputBuf : Buffer.from(inputBuf);
  if (buf.length < 78) {
    return fail('文件长度不足 78 字节，不是有效的 PalmDB / MOBI 文件');
  }

  // 1. 解析 PalmDB (PDB) Header
  const pdbNameRaw = buf.subarray(0, 32);
  const zeroIdx = pdbNameRaw.indexOf(0);
  const pdbName = pdbNameRaw
    .subarray(0, zeroIdx === -1 ? 32 : zeroIdx)
    .toString('utf8')
    .replace(/_/g, ' ')
    .trim();

  const pdbType = buf.subarray(60, 64).toString('ascii');
  const pdbCreator = buf.subarray(64, 68).toString('ascii');
  const numRecords = buf.readUInt16BE(76);

  if (numRecords === 0 || numRecords > maxRecords) {
    return fail(`PDB 记录数异常（${numRecords}），文件可能已损坏`);
  }
  if (78 + numRecords * 8 > buf.length) {
    return fail('PDB 记录索引表被截断，文件不完整');
  }

  const isKnownPdbBook =
    (pdbType === 'BOOK' && pdbCreator === 'MOBI') ||
    (pdbType === 'TEXt' && pdbCreator === 'REAd');
  if (!isKnownPdbBook) {
    warnings.push(`非标准 MOBI/PalmDOC PDB 标识（Type=${pdbType}, Creator=${pdbCreator}），已尝试兼容解析`);
  }

  // 读取所有 Record 偏移并切片
  const offsets = [];
  for (let i = 0; i < numRecords; i++) {
    offsets.push(buf.readUInt32BE(78 + i * 8));
  }
  const records = [];
  for (let i = 0; i < numRecords; i++) {
    const start = offsets[i];
    const end = i + 1 < numRecords ? offsets[i + 1] : buf.length;
    if (start > buf.length || end < start || end > buf.length) {
      warnings.push(`Record ${i} 偏移越界，已安全跳过`);
      records.push(Buffer.alloc(0));
    } else {
      records.push(buf.subarray(start, end));
    }
  }

  // 2. 解析 Record 0: PalmDOC Header (16 bytes)
  const rec0 = records[0];
  if (!rec0 || rec0.length < 16) {
    return fail('Record 0 缺失或长度不足 16 字节，无法读取 PalmDOC 头部');
  }

  const compression = rec0.readUInt16BE(0);
  const textLength = rec0.readUInt32BE(4);
  const textRecordCount = rec0.readUInt16BE(8);
  const recordSize = rec0.readUInt16BE(10);
  const encryptionType = rec0.readUInt16BE(12);

  // 3. 解析 MOBI Header（若存在）
  let hasMobiHeader = false;
  let mobiHeaderLen = 0;
  let mobiVersion = 0;
  let textEncodingCode = 65001;
  let fullName = '';
  let firstImageIndex = null;
  let huffOffset = 0;
  let huffCount = 0;
  let exthFlags = 0;
  let extraDataFlags = 0;
  let exth = null;

  if (rec0.length >= 24 && rec0.subarray(16, 20).toString('ascii') === 'MOBI') {
    hasMobiHeader = true;
    mobiHeaderLen = rec0.readUInt32BE(20);
    if (rec0.length >= 32) textEncodingCode = rec0.readUInt32BE(28);
    if (rec0.length >= 40) mobiVersion = rec0.readUInt32BE(36);

    if (rec0.length >= 92) {
      const fnOff = rec0.readUInt32BE(84);
      const fnLen = rec0.readUInt32BE(88);
      if (fnLen > 0 && fnOff + fnLen <= rec0.length) {
        fullName = decodeTextByEncoding(rec0.subarray(fnOff, fnOff + fnLen), textEncodingCode).trim();
      }
    }
    if (rec0.length >= 112) {
      const imgIdx = rec0.readUInt32BE(108);
      if (imgIdx !== 0xffffffff && imgIdx < numRecords) {
        firstImageIndex = imgIdx;
      }
    }
    if (rec0.length >= 120) {
      huffOffset = rec0.readUInt32BE(112);
      huffCount = rec0.readUInt32BE(116);
    }
    if (rec0.length >= 132) {
      exthFlags = rec0.readUInt32BE(128);
    }
    if (mobiHeaderLen >= 228 && rec0.length >= 244) {
      extraDataFlags = rec0.readUInt16BE(242);
    }
    if ((exthFlags & 0x40) !== 0 && mobiHeaderLen > 0) {
      exth = parseExthHeader(rec0, 16 + mobiHeaderLen, textEncodingCode);
    }
  }

  const format = mobiVersion >= 8 ? 'azw3' : (hasMobiHeader ? 'mobi' : 'palmdoc');
  const encodingName = textEncodingCode === 1252 ? 'cp1252' : 'utf-8';
  const title = (exth && exth.updatedTitle) || fullName || pdbName || baseName || '未命名电子书';
  const author = exth && exth.authors.length ? exth.authors.join(' / ') : '';
  const coverOffset = exth && exth.coverOffset != null ? exth.coverOffset : null;
  const coverRecordIndex =
    firstImageIndex != null && coverOffset != null && firstImageIndex + coverOffset < numRecords
      ? firstImageIndex + coverOffset
      : null;

  const metadata = {
    pdbType,
    pdbCreator,
    mobiVersion,
    compression,
    encryptionType,
    textLength,
    recordCount: textRecordCount,
    recordSize,
    encodingCode: textEncodingCode,
    encoding: encodingName,
    firstImageIndex,
    coverOffset,
    coverRecordIndex,
    publisher: (exth && exth.publisher) || '',
    description: (exth && exth.description) || '',
    isbn: (exth && exth.isbn) || '',
    language: (exth && exth.language) || '',
    publishDate: (exth && exth.publishDate) || '',
  };

  // 4. DRM 加密拦截：保留已读出的元数据，返回清晰的中文提示，绝不崩溃
  if (encryptionType !== 0) {
    const drmTypeLabel = encryptionType === 1 ? '旧式 Mobipocket 加密' : 'Amazon / Mobipocket DRM 加密';
    const msg = `该电子书受 ${drmTypeLabel}（encryptionType=${encryptionType}）保护，无法直接解析正文。请改用合法授权的无 DRM 版本或转换为未加密 EPUB/MOBI 后再打开。`;
    warnings.push(msg);
    return fail(msg, {
      format,
      drmProtected: true,
      title,
      author,
      encoding: encodingName,
      coverOffset,
      coverRecordIndex,
      metadata,
    });
  }

  // 5. 解压正文记录（Record 1 .. Record textRecordCount）
  const actualCount = Math.min(textRecordCount, records.length - 1);
  if (actualCount <= 0) {
    return fail('未找到可读取的正文记录', {
      format,
      title,
      author,
      encoding: encodingName,
      coverOffset,
      coverRecordIndex,
      metadata,
    });
  }

  let huffDecoder = null;
  if (compression === 17480) {
    huffDecoder = createHuffCdicDecoder(records, huffOffset, huffCount);
    if (!huffDecoder) {
      warnings.push('检测到 HUFF/CDIC 压缩但 HUFF/CDIC 字典记录不完整，无法完整解压正文。');
      return fail('该文件使用了 HUFF/CDIC 压缩，但字典记录不完整或不受支持，建议转换为 EPUB 后阅读。', {
        format,
        title,
        author,
        encoding: encodingName,
        coverOffset,
        coverRecordIndex,
        metadata,
      });
    }
  } else if (compression !== 1 && compression !== 2) {
    return fail(`不支持的 PalmDOC 压缩类型（compression=${compression}）`, {
      format,
      title,
      author,
      encoding: encodingName,
      coverOffset,
      coverRecordIndex,
      metadata,
    });
  }

  const decompressedParts = [];
  for (let i = 1; i <= actualCount; i++) {
    const rawRec = stripTrailingData(records[i], extraDataFlags);
    if (!rawRec || rawRec.length === 0) continue;
    try {
      if (compression === 1) {
        decompressedParts.push(rawRec);
      } else if (compression === 2) {
        decompressedParts.push(decompressPalmDoc(rawRec));
      } else if (compression === 17480) {
        decompressedParts.push(huffDecoder.unpack(rawRec));
      }
    } catch (err) {
      warnings.push(`解压第 ${i} 条正文记录时出错：${err.message}`);
    }
  }

  let fullBytes = Buffer.concat(decompressedParts);
  if (textLength > 0 && fullBytes.length > textLength) {
    fullBytes = fullBytes.subarray(0, textLength);
  }

  const rawHtml = decodeTextByEncoding(fullBytes, textEncodingCode);
  const chapters = splitMobiHtmlToChapters(rawHtml, title);
  if (chapters.length === 0) {
    warnings.push('正文解压完成，但未检测到可见文本内容');
  }

  return {
    ok: true,
    format,
    drmProtected: false,
    title,
    author,
    encoding: encodingName,
    coverOffset,
    coverRecordIndex,
    metadata,
    chapters,
    warnings,
    error: null,
  };
}

// ---------------------------------------------------------------------------
// 二、EPUB 富内容清洗与脚注提取辅助
// ---------------------------------------------------------------------------

const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

/**
 * 解析 HTML 开始标签中的属性键值对（支持双引号、单引号与无引号值，支持命名空间属性如 epub:type）。
 */
function parseHtmlAttributes(attrText) {
  const attrs = {};
  if (!attrText) return attrs;
  const re = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(attrText)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
    attrs[key] = decodeHtmlEntities(val);
  }
  return attrs;
}

/**
 * 在 HTML 字符串中从某开始标签结尾位置查找与其同名标签严格平衡的闭合标签范围。
 */
function findBalancedElementEnd(html, tagName, openTagEndIndex) {
  const lowerTag = tagName.toLowerCase();
  if (VOID_HTML_TAGS.has(lowerTag)) {
    return { innerEnd: openTagEndIndex, outerEnd: openTagEndIndex };
  }
  const tagRe = new RegExp(`<\\s*(\\/?)\\s*${lowerTag}\\b([^>]*)>`, 'gi');
  tagRe.lastIndex = openTagEndIndex;
  let depth = 1;
  let m;
  while ((m = tagRe.exec(html)) !== null) {
    const isClosing = m[1] === '/';
    const selfClosing = /\/\s*$/.test(m[2]);
    if (isClosing) {
      depth--;
      if (depth === 0) {
        return { innerEnd: m.index, outerEnd: tagRe.lastIndex };
      }
    } else if (!selfClosing) {
      depth++;
    }
  }
  // 未找到闭合标签时退回到字符串末尾，保证不崩溃
  return { innerEnd: html.length, outerEnd: html.length };
}

/**
 * 扫描 HTML 中所有元素节点（仅记录起止区间、标签名与属性），用于精确按属性或 id 抽取脚注定义。
 */
function scanHtmlElements(html) {
  const elements = [];
  const openTagRe = /<\s*([a-zA-Z][\w:-]*)\b([^>]*)>/g;
  let m;
  while ((m = openTagRe.exec(html)) !== null) {
    const tagName = m[1].toLowerCase();
    const attrStr = m[2] || '';
    const selfClosing = /\/\s*$/.test(attrStr) || VOID_HTML_TAGS.has(tagName);
    const attrs = parseHtmlAttributes(attrStr);
    const start = m.index;
    const innerStart = openTagRe.lastIndex;
    const { innerEnd, outerEnd } = selfClosing
      ? { innerEnd: innerStart, outerEnd: innerStart }
      : findBalancedElementEnd(html, tagName, innerStart);
    elements.push({
      tagName,
      attrs,
      start,
      innerStart,
      innerEnd,
      outerEnd,
      innerHtml: html.slice(innerStart, innerEnd),
      outerHtml: html.slice(start, outerEnd),
    });
  }
  return elements;
}

/**
 * 清理脚注正文内的回跳箭头/返回锚点（例如 <a href="#fnref1">↩</a> / ↑ / [返回]），并提取回链 ID。
 */
function stripFootnoteBackLinks(innerHtml) {
  const backRefIds = [];
  const cleaned = innerHtml.replace(
    /<a\b([^>]*)>([\s\S]*?)<\/a>/gi,
    (full, attrStr, labelHtml) => {
      const attrs = parseHtmlAttributes(attrStr);
      const href = (attrs.href || '').trim();
      const labelText = htmlToPlainText(labelHtml).trim();
      const isBackRef =
        /backref|fn-?back|reversefootnote/i.test(attrs.class || '') ||
        /doc-backlink/i.test(attrs.role || '') ||
        /^[↩↵↑⬆▲←«\s[\]()]+$/.test(labelText) ||
        /^\[?(?:返回|back|return)\]?$/i.test(labelText);

      if (isBackRef) {
        const hashIdx = href.indexOf('#');
        if (hashIdx !== -1) {
          const id = href.slice(hashIdx + 1).trim();
          if (id) backRefIds.push(id);
        }
        return '';
      }
      return full;
    }
  );
  return {
    html: cleaned.trim(),
    text: htmlToPlainText(cleaned),
    backRefIds,
  };
}

/**
 * 判定元素是否为显式脚注定义，返回命中的标准来源类型。
 */
function detectFootnoteDefinitionSource(el) {
  const epubType = (el.attrs['epub:type'] || '').toLowerCase();
  if (/\b(?:footnote|rearnote|endnote|note)\b/.test(epubType)) {
    return 'epub-type';
  }
  const role = (el.attrs.role || '').toLowerCase();
  if (/\b(?:doc-footnote|doc-endnote|doc-rearnote)\b/.test(role)) {
    return 'role';
  }
  const cls = (el.attrs.class || '').toLowerCase();
  if (/\b(?:footnote|endnote|rearnote|note-item|ftn|fn-item)\b/.test(cls) && !/\b(?:footnote-ref|fnref|noteref)\b/.test(cls)) {
    return 'class';
  }
  return null;
}

/**
 * 判断 <a> 标签是否为脚注引用锚点。
 */
function isFootnoteAnchorRef(attrs, knownFootnoteIds) {
  const href = (attrs.href || '').trim();
  const hashIdx = href.indexOf('#');
  if (hashIdx === -1) return null;
  const targetId = href.slice(hashIdx + 1).trim();
  if (!targetId) return null;

  const epubType = (attrs['epub:type'] || '').toLowerCase();
  const role = (attrs.role || '').toLowerCase();
  const cls = (attrs.class || '').toLowerCase();

  const isExplicitRef =
    /\bnoteref\b/.test(epubType) ||
    /\bdoc-noteref\b/.test(role) ||
    /\b(?:noteref|footnote-ref|fnref|fn-ref|footnoteref)\b/.test(cls);

  const isNamedFootnoteAnchor = /^(?:fn|note|ftn|endnote|footnote|rearnote)[-_:\d\w]*$/i.test(targetId) &&
    !/^(?:fnref|noteref)/i.test(targetId);

  if (isExplicitRef || knownFootnoteIds.has(targetId) || isNamedFootnoteAnchor) {
    return targetId;
  }
  return null;
}

/**
 * 核心导出：EPUB 富内容安全清洗与脚注提取辅助。
 * 识别 epub:type="footnote"、role="doc-footnote"、class="footnote" 及 #fn/#note 锚点，
 * 生成脚注映射供前端点击弹窗展示，并向正文引用注入 data-reader-footnote-id。
 *
 * @param {string} html EPUB 章节 HTML
 * @param {object} [options]
 * @param {boolean} [options.removeDefinitions=false] 是否直接从正文 HTML 中剔除已提取的脚注定义块
 */
function extractEpubFootnotes(html, { removeDefinitions = false } = {}) {
  const sanitized = sanitizeRichHtml(typeof html === 'string' ? html : '');
  if (!sanitized) {
    return {
      html: '',
      footnotes: {},
      footnoteList: [],
      references: [],
      stats: { totalDefinitions: 0, totalReferences: 0, matchedReferences: 0 },
    };
  }

  const elements = scanHtmlElements(sanitized);
  const byId = new Map();
  for (const el of elements) {
    if (el.attrs.id && !byId.has(el.attrs.id)) {
      byId.set(el.attrs.id, el);
    }
  }

  const footnotes = {};
  const footnoteOrder = [];
  const defRangesToRemove = [];

  const registerFootnote = (id, el, source) => {
    if (!id || footnotes[id]) return;
    // 跳过 <a> 本身（例如引用端误带 id 的情况），只提取内容容器
    if (el.tagName === 'a' && !el.innerHtml.trim()) return;
    const stripped = stripFootnoteBackLinks(el.innerHtml);
    if (!stripped.text) return;
    footnotes[id] = {
      id,
      label: '',
      html: stripped.html,
      text: stripped.text,
      source,
      backRefIds: stripped.backRefIds,
    };
    footnoteOrder.push(id);
    defRangesToRemove.push({ start: el.start, end: el.outerEnd, id });
  };

  // 第 1 步：收集带有显式语义标注（epub:type / role / class）的脚注元素
  for (const el of elements) {
    if (el.tagName === 'a') continue;
    const source = detectFootnoteDefinitionSource(el);
    if (!source) continue;
    if (el.attrs.id) {
      registerFootnote(el.attrs.id, el, source);
    } else {
      // 某些 EPUB 用 <section epub:type="footnotes"> 或 <div class="footnote"> 包裹多条带 id 的 <p>/<li>
      const innerIdRe = /<\s*(?:p|li|div|aside)\b([^>]*)>/gi;
      let innerMatch;
      while ((innerMatch = innerIdRe.exec(el.innerHtml)) !== null) {
        const innerAttrs = parseHtmlAttributes(innerMatch[1]);
        if (innerAttrs.id && byId.has(innerAttrs.id)) {
          registerFootnote(innerAttrs.id, byId.get(innerAttrs.id), source);
        }
      }
    }
  }

  // 第 2 步：扫描正文中的 <a href="#..."> 锚点引用，反查尚未标记的 #fn/#note 目标定义
  const knownIds = new Set(Object.keys(footnotes));
  const references = [];
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let am;
  while ((am = anchorRe.exec(sanitized)) !== null) {
    const attrs = parseHtmlAttributes(am[1]);
    const targetId = isFootnoteAnchorRef(attrs, knownIds);
    if (!targetId) continue;

    // 排除位于脚注定义内部指向正文的回链
    const insideDef = defRangesToRemove.some((r) => am.index >= r.start && am.index < r.end);
    if (insideDef) continue;

    if (!footnotes[targetId] && byId.has(targetId)) {
      const targetEl = byId.get(targetId);
      // 如果目标是空的 <a id="fn1"></a> 定位桩，则取其包裹的父块元素（如 <p>/<li/div>）
      if (targetEl.tagName === 'a' && !htmlToPlainText(targetEl.innerHtml)) {
        const parentBlock = elements.find(
          (cand) =>
            cand !== targetEl &&
            /^(?:p|li|div|aside|dd|section)$/.test(cand.tagName) &&
            cand.start < targetEl.start &&
            cand.outerEnd >= targetEl.outerEnd
        );
        if (parentBlock) {
          registerFootnote(targetId, parentBlock, 'anchor');
        }
      } else {
        registerFootnote(targetId, targetEl, 'anchor');
      }
      knownIds.add(targetId);
    }

    const label = htmlToPlainText(am[2]).trim();
    const matched = Boolean(footnotes[targetId]);
    if (matched && !footnotes[targetId].label && label) {
      footnotes[targetId].label = label;
    }

    references.push({
      id: attrs.id || null,
      targetId,
      label,
      matched,
      start: am.index,
      end: anchorRe.lastIndex,
    });
  }

  // 第 3 步：为正文中的脚注引用 <a> 注入 data-reader-footnote-id 属性（并可选移除已提取脚注定义块）
  let outputHtml = sanitized;
  if (removeDefinitions && defRangesToRemove.length > 0) {
    // 合并重叠区间后从后向前剔除，保持索引稳定
    const sortedRanges = defRangesToRemove
      .slice()
      .sort((a, b) => a.start - b.start);
    const merged = [];
    for (const r of sortedRanges) {
      if (!merged.length || r.start > merged[merged.length - 1].end) {
        merged.push({ start: r.start, end: r.end });
      } else if (r.end > merged[merged.length - 1].end) {
        merged[merged.length - 1].end = r.end;
      }
    }
    for (let i = merged.length - 1; i >= 0; i--) {
      outputHtml = outputHtml.slice(0, merged[i].start) + outputHtml.slice(merged[i].end);
    }
  }

  const matchedIds = new Set(Object.keys(footnotes));
  outputHtml = outputHtml.replace(/<a\b([^>]*)>/gi, (full, attrStr) => {
    const attrs = parseHtmlAttributes(attrStr);
    const href = (attrs.href || '').trim();
    const hashIdx = href.indexOf('#');
    if (hashIdx === -1) return full;
    const targetId = href.slice(hashIdx + 1).trim();
    if (!matchedIds.has(targetId)) return full;
    if (/data-reader-footnote-id\s*=/i.test(attrStr)) return full;
    const safeId = targetId.replace(/"/g, '&quot;');
    return `<a${attrStr} data-reader-footnote-id="${safeId}">`;
  });

  const footnoteList = footnoteOrder.map((id) => footnotes[id]);
  const matchedReferences = references.filter((r) => r.matched).length;

  return {
    html: outputHtml,
    footnotes,
    footnoteList,
    references: references.map(({ id, targetId, label, matched }) => ({
      id,
      targetId,
      label,
      matched,
    })),
    stats: {
      totalDefinitions: footnoteList.length,
      totalReferences: references.length,
      matchedReferences,
    },
  };
}

// ---------------------------------------------------------------------------
// 三、CBR / CBZ 漫画归档格式检测与解压桥接
// ---------------------------------------------------------------------------

/**
 * 核心导出：通过文件魔数区分 ZIP/CBZ、RAR4/RAR5/CBR、7z/CB7 等归档格式。
 *
 * @param {Buffer|Uint8Array} buf 文件头部字节（建议至少前 16 字节）
 */
function detectArchiveFormat(buf) {
  if (!buf || !(Buffer.isBuffer(buf) || buf instanceof Uint8Array) || buf.length < 2) {
    return {
      format: 'unknown',
      comicType: null,
      mimeType: 'application/octet-stream',
      supportedNatively: false,
      magicHex: '',
      description: '空数据或文件长度不足',
    };
  }

  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const head = b.subarray(0, Math.min(16, b.length));
  const magicHex = head.subarray(0, Math.min(8, head.length)).toString('hex').toUpperCase();

  // ZIP / CBZ: PK\x03\x04 (local file), PK\x05\x06 (empty), PK\x07\x08 (spanned)
  if (
    b.length >= 4 &&
    b[0] === 0x50 &&
    b[1] === 0x4b &&
    ((b[2] === 0x03 && b[3] === 0x04) ||
      (b[2] === 0x05 && b[3] === 0x06) ||
      (b[2] === 0x07 && b[3] === 0x08))
  ) {
    return {
      format: 'zip',
      comicType: 'cbz',
      mimeType: 'application/zip',
      supportedNatively: true,
      magicHex,
      description: 'ZIP / CBZ 归档格式（内置原生支持）',
    };
  }

  // RAR5 / CBR: 52 61 72 21 1A 07 01 00
  if (
    b.length >= 8 &&
    b[0] === 0x52 &&
    b[1] === 0x61 &&
    b[2] === 0x72 &&
    b[3] === 0x21 &&
    b[4] === 0x1a &&
    b[5] === 0x07 &&
    b[6] === 0x01 &&
    b[7] === 0x00
  ) {
    return {
      format: 'rar5',
      comicType: 'cbr',
      mimeType: 'application/vnd.rar',
      supportedNatively: false,
      magicHex,
      description: 'RAR5 / CBR 归档格式（需调用本机 7z / unrar 解压）',
    };
  }

  // RAR4 / CBR: 52 61 72 21 1A 07 00
  if (
    b.length >= 7 &&
    b[0] === 0x52 &&
    b[1] === 0x61 &&
    b[2] === 0x72 &&
    b[3] === 0x21 &&
    b[4] === 0x1a &&
    b[5] === 0x07 &&
    b[6] === 0x00
  ) {
    return {
      format: 'rar4',
      comicType: 'cbr',
      mimeType: 'application/vnd.rar',
      supportedNatively: false,
      magicHex,
      description: 'RAR4 / CBR 归档格式（需调用本机 7z / unrar 解压）',
    };
  }

  // 7z / CB7: 37 7A BC AF 27 1C
  if (
    b.length >= 6 &&
    b[0] === 0x37 &&
    b[1] === 0x7a &&
    b[2] === 0xbc &&
    b[3] === 0xaf &&
    b[4] === 0x27 &&
    b[5] === 0x1c
  ) {
    return {
      format: '7z',
      comicType: 'cb7',
      mimeType: 'application/x-7z-compressed',
      supportedNatively: false,
      magicHex,
      description: '7-Zip / CB7 归档格式（需调用本机 7z 解压）',
    };
  }

  // PDF: %PDF-
  if (b.length >= 5 && b.subarray(0, 5).toString('ascii') === '%PDF-') {
    return {
      format: 'pdf',
      comicType: null,
      mimeType: 'application/pdf',
      supportedNatively: true,
      magicHex,
      description: 'PDF 文档格式',
    };
  }

  // GZIP: 1F 8B
  if (b[0] === 0x1f && b[1] === 0x8b) {
    return {
      format: 'gzip',
      comicType: null,
      mimeType: 'application/gzip',
      supportedNatively: true,
      magicHex,
      description: 'GZIP 压缩流',
    };
  }

  return {
    format: 'unknown',
    comicType: null,
    mimeType: 'application/octet-stream',
    supportedNatively: false,
    magicHex,
    description: '未识别的归档或二进制格式',
  };
}

const DEFAULT_CBR_GUIDE =
  '当前环境未检测到 7z 或 unrar 解压工具，无法直接展开 CBR（RAR）漫画包。建议：① 安装开源免费的 7-Zip（https://www.7-zip.org/）或 WinRAR 后重试；② 或在本地将 .cbr 重打包为 .cbz（ZIP 格式）即可原生秒开。';

/**
 * 探测本机可用的 CBR/RAR 解压命令行工具（支持 7z / 7za / unrar / rar）。
 * 支持注入 existsSync / whichFn / platform 便于单元测试。
 */
let _cbrProbeCache = null;
let _cbrProbeCacheAt = 0;
const CBR_PROBE_MISS_TTL_MS = 60_000;

function probeCbrExtractor({
  platform = process.platform,
  existsSync = fs.existsSync,
  whichFn = null,
} = {}) {
  const canCache = !whichFn && existsSync === fs.existsSync && platform === process.platform;
  if (canCache && _cbrProbeCache) {
    if (_cbrProbeCache.available) {
      try { if (fs.existsSync(_cbrProbeCache.executablePath)) return _cbrProbeCache; } catch {}
      _cbrProbeCache = null;
    } else if (Date.now() - _cbrProbeCacheAt < CBR_PROBE_MISS_TTL_MS) {
      return _cbrProbeCache;
    }
  }

  const cacheAndReturn = (res) => {
    if (canCache) { _cbrProbeCache = res; _cbrProbeCacheAt = Date.now(); }
    return res;
  };

  // Windows 无注入场景下直接扫常见安装目录 + PATH，避免同步起多次 where.exe 阻塞主进程事件循环
  const winFastPathDirs = (platform === 'win32' && !whichFn)
    ? String(process.env.PATH || '').split(path.delimiter).map((s) => s.trim()).filter(Boolean)
    : null;

  const defaultWhich = (cmd) => {
    if (winFastPathDirs) {
      for (const dir of winFastPathDirs) {
        const candidate = path.join(dir, cmd);
        try { if (existsSync(candidate)) return candidate; } catch {}
      }
      return null;
    }
    try {
      const locator = platform === 'win32' ? 'where.exe' : 'which';
      const out = execFileSync(locator, [cmd], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 3000,
        windowsHide: true,
      });
      const firstLine = String(out || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      return firstLine || null;
    } catch (_) {
      return null;
    }
  };

  const resolveCmd = whichFn || defaultWhich;

  // Windows 常见默认安装路径优先检测（7-Zip / WinRAR 未加入 PATH 时也零子进程秒命中）
  if (platform === 'win32' && !whichFn) {
    const winPaths = [
      { tool: '7z', path: 'C:\\Program Files\\7-Zip\\7z.exe' },
      { tool: '7z', path: 'C:\\Program Files (x86)\\7-Zip\\7z.exe' },
      { tool: 'unrar', path: 'C:\\Program Files\\WinRAR\\UnRAR.exe' },
      { tool: 'unrar', path: 'C:\\Program Files (x86)\\WinRAR\\UnRAR.exe' },
      { tool: 'rar', path: 'C:\\Program Files\\WinRAR\\Rar.exe' },
      { tool: 'rar', path: 'C:\\Program Files (x86)\\WinRAR\\Rar.exe' },
    ];
    for (const entry of winPaths) {
      try {
        if (existsSync(entry.path)) {
          return cacheAndReturn({ available: true, tool: entry.tool, executablePath: entry.path, guide: null });
        }
      } catch (_) {}
    }
  }

  const candidates = [
    { tool: '7z', cmds: platform === 'win32' ? ['7z.exe', '7z', '7za.exe'] : ['7z', '7za', '7zz'] },
    { tool: 'unrar', cmds: platform === 'win32' ? ['UnRAR.exe', 'unrar.exe', 'unrar'] : ['unrar'] },
    { tool: 'rar', cmds: platform === 'win32' ? ['Rar.exe', 'rar.exe', 'rar'] : ['rar'] },
  ];

  for (const cand of candidates) {
    for (const cmd of cand.cmds) {
      const found = resolveCmd(cmd);
      if (found) {
        return cacheAndReturn({
          available: true,
          tool: cand.tool,
          executablePath: found,
          guide: null,
        });
      }
    }
  }

  // Windows 下额外检查常见默认安装路径（保留注入场景下原顺序）
  if (platform === 'win32' && whichFn) {
    const winPaths = [
      { tool: '7z', path: 'C:\\Program Files\\7-Zip\\7z.exe' },
      { tool: '7z', path: 'C:\\Program Files (x86)\\7-Zip\\7z.exe' },
      { tool: 'unrar', path: 'C:\\Program Files\\WinRAR\\UnRAR.exe' },
      { tool: 'unrar', path: 'C:\\Program Files (x86)\\WinRAR\\UnRAR.exe' },
      { tool: 'rar', path: 'C:\\Program Files\\WinRAR\\Rar.exe' },
      { tool: 'rar', path: 'C:\\Program Files (x86)\\WinRAR\\Rar.exe' },
    ];
    for (const entry of winPaths) {
      try {
        if (existsSync(entry.path)) {
          return {
            available: true,
            tool: entry.tool,
            executablePath: entry.path,
            guide: null,
          };
        }
      } catch (_) {
        // 忽略权限异常
      }
    }
  }

  return cacheAndReturn({
    available: false,
    tool: null,
    executablePath: null,
    guide: DEFAULT_CBR_GUIDE,
  });
}

/**
 * 递归枚举解压目录内合法且未越界的图片/文件路径。
 */
function listExtractedFilesSafely(rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const results = [];
  const walk = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const ent of entries) {
      const full = path.resolve(dir, ent.name);
      if (!full.startsWith(resolvedRoot + path.sep) && full !== resolvedRoot) continue;
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        results.push(full);
      }
    }
  };
  walk(resolvedRoot);
  results.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  return results;
}

/**
 * CBR 解压桥接：
 * 1) 魔数预检（自动识别“伪装为 .cbr 的 ZIP/CBZ 文件”，提示上层直接走原生 ZIP）；
 * 2) 探测本机 7z/unrar 工具，使用安全参数数组（无 shell 注入）执行解压；
 * 3) 工具缺失时返回清晰中文引导，保证零崩溃。
 */
async function extractCbrArchive(filePath, outDir, options = {}) {
  const {
    timeoutMs = 30000,
    probeOptions = {},
    execFileFn = null,
  } = options;

  if (!filePath || !fs.existsSync(filePath)) {
    return {
      ok: false,
      errorCode: 'FILE_NOT_FOUND',
      error: '指定的漫画归档文件不存在',
      files: [],
      guide: null,
    };
  }

  // 读取前 16 字节做魔数预检
  let headBuf;
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      headBuf = Buffer.alloc(16);
      const bytesRead = fs.readSync(fd, headBuf, 0, 16, 0);
      headBuf = headBuf.subarray(0, bytesRead);
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    return {
      ok: false,
      errorCode: 'READ_ERROR',
      error: `读取文件头失败：${err.message}`,
      files: [],
      guide: null,
    };
  }

  const detected = detectArchiveFormat(headBuf);
  if (detected.format === 'zip') {
    return {
      ok: false,
      misnamedAsZip: true,
      detectedFormat: 'zip',
      errorCode: 'IS_ZIP_ARCHIVE',
      error: '该文件魔数为 ZIP（CBZ）格式，可直接通过内置 CBZ/ZIP 解压管线读取，无需外部 RAR 工具。',
      files: [],
      guide: '可直接交由内置 CBZ 解析器打开。',
    };
  }

  if (detected.format !== 'rar4' && detected.format !== 'rar5' && detected.format !== '7z') {
    return {
      ok: false,
      detectedFormat: detected.format,
      errorCode: 'UNSUPPORTED_ARCHIVE',
      error: `不支持的压缩归档类型（${detected.format}，魔数 ${detected.magicHex || '无'}）`,
      files: [],
      guide: DEFAULT_CBR_GUIDE,
    };
  }

  const probe = probeCbrExtractor(probeOptions);
  if (!probe.available) {
    return {
      ok: false,
      detectedFormat: detected.format,
      errorCode: 'EXTRACTOR_NOT_FOUND',
      error: '本机未找到 7z / unrar 解压工具',
      files: [],
      guide: probe.guide,
    };
  }

  if (!outDir) {
    return {
      ok: false,
      detectedFormat: detected.format,
      errorCode: 'INVALID_OUTDIR',
      error: '必须提供解压输出目录 outDir',
      files: [],
      guide: null,
    };
  }

  fs.mkdirSync(outDir, { recursive: true });

  const resolvedOut = path.resolve(outDir);
  let args;
  if (probe.tool === '7z') {
    args = ['x', '-y', `-o${resolvedOut}`, filePath];
  } else {
    // unrar / rar 要求目标目录以路径分隔符结尾
    const targetDir = resolvedOut.endsWith(path.sep) ? resolvedOut : resolvedOut + path.sep;
    args = ['x', '-o+', '-y', filePath, targetDir];
  }

  const runner =
    execFileFn ||
    ((exe, argv, opts) =>
      new Promise((resolve, reject) => {
        execFile(exe, argv, opts, (err, stdout, stderr) => {
          if (err) {
            err.stdout = stdout;
            err.stderr = stderr;
            return reject(err);
          }
          resolve({ stdout, stderr });
        });
      }));

  try {
    await runner(probe.executablePath, args, {
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });
    const files = listExtractedFilesSafely(resolvedOut);
    return {
      ok: true,
      detectedFormat: detected.format,
      tool: probe.tool,
      executablePath: probe.executablePath,
      files,
      guide: null,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      detectedFormat: detected.format,
      tool: probe.tool,
      errorCode: 'EXTRACT_FAILED',
      error: `调用 ${probe.tool} 解压失败：${(err.stderr || err.message || '').trim()}`,
      files: [],
      guide: DEFAULT_CBR_GUIDE,
    };
  }
}

module.exports = {
  // MOBI / AZW3
  parseMobiBuffer,
  decompressPalmDoc,
  compressPalmDoc,
  decodeCp1252,
  stripTrailingData,
  // EPUB 富内容清洗与脚注
  extractEpubFootnotes,
  sanitizeRichHtml,
  htmlToPlainText,
  // CBR / CBZ 检测与解压桥接
  detectArchiveFormat,
  probeCbrExtractor,
  extractCbrArchive,
  DEFAULT_CBR_GUIDE,
};
