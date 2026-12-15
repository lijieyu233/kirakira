// src/main/reader/reader-pdf-enhance.js
// KiraKira 阅读空间 V2 — PDF 精读底层增强引擎（零新增 npm 依赖，CommonJS，UTF-8 无 BOM）
// 1) detectColumnsAndSortItems: 双栏学术论文水平投影谷值检测、通栏识别与防跨栏阅读顺序重排
// 2) recognizeImageBase64 / listAvailableOcrLanguages: Windows 原生 WinRT 离线 OCR（带优雅降级与可注入 runner）
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const DEFAULT_FALLBACK_HINT =
  '本机 Windows 原生离线 OCR 当前不可用，建议直接将框选区域截图交给 AI 视觉模型进行识别。';

// ---------------------------------------------------------------------------
// 一、PDF 双栏论文阅读顺序重排与防跨栏算法
// ---------------------------------------------------------------------------

/**
 * 将 pdfjs-dist getTextContent().items 单项标准化为统一几何结构。
 * PDF 坐标系约定：原点在页面左下角，x 向右递增，y 向上递增。
 */
function normalizeTextItem(rawItem, originalIndex) {
  if (!rawItem || typeof rawItem !== 'object') return null;

  const str = typeof rawItem.str === 'string' ? rawItem.str : '';
  const tf = Array.isArray(rawItem.transform) && rawItem.transform.length >= 6
    ? rawItem.transform
    : null;

  const x = tf ? Number(tf[4]) : Number(rawItem.x);
  const y = tf ? Number(tf[5]) : Number(rawItem.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  let height = Number(rawItem.height);
  if (!Number.isFinite(height) || height <= 0) {
    if (tf) {
      const hFromD = Math.hypot(Number(tf[2]) || 0, Number(tf[3]) || 0);
      const hFromA = Math.hypot(Number(tf[0]) || 0, Number(tf[1]) || 0);
      height = hFromD > 0 ? hFromD : (hFromA > 0 ? hFromA : 10);
    } else {
      height = 10;
    }
  }

  let width = Number(rawItem.width);
  if (!Number.isFinite(width) || width < 0) {
    width = Math.max(0, str.length * height * 0.5);
  }
  if (width === 0 && str.trim().length > 0) {
    width = Math.max(1, str.length * height * 0.45);
  }

  return {
    raw: rawItem,
    str,
    trimmed: str.trim(),
    hasText: str.trim().length > 0,
    originalIndex,
    x,
    y,
    width,
    height,
    xEnd: x + width,
    xCenter: x + width / 2,
    yTop: y + height,
  };
}

/**
 * 计算数值数组的中位数，用于自适应行高容差（避免被超大标题或微小角标拉偏）。
 */
function computeMedian(values, fallback) {
  if (!values || values.length === 0) return fallback;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * 将文本项按 y 坐标聚成视觉行（y 从大到小即从上到下，行内 x 从小到大）。
 */
function groupIntoVisualLines(nodes, lineTol) {
  if (!nodes.length) return [];
  const sortedByY = nodes.slice().sort((a, b) => {
    if (Math.abs(b.y - a.y) > lineTol * 0.25) return b.y - a.y;
    if (a.x !== b.x) return a.x - b.x;
    return a.originalIndex - b.originalIndex;
  });

  const lines = [];
  for (const node of sortedByY) {
    let targetLine = null;
    // 只和最近几行比对（已按 y 降序排列）
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 4); i--) {
      const line = lines[i];
      const adaptiveTol = Math.max(lineTol, Math.min(line.avgHeight, node.height) * 0.55);
      if (Math.abs(node.y - line.y) <= adaptiveTol) {
        targetLine = line;
        break;
      }
    }
    if (!targetLine) {
      lines.push({
        y: node.y,
        minY: node.y,
        maxY: node.yTop,
        avgHeight: node.height,
        nodes: [node],
      });
    } else {
      const n = targetLine.nodes.length;
      targetLine.y = (targetLine.y * n + node.y) / (n + 1);
      targetLine.avgHeight = (targetLine.avgHeight * n + node.height) / (n + 1);
      if (node.y < targetLine.minY) targetLine.minY = node.y;
      if (node.yTop > targetLine.maxY) targetLine.maxY = node.yTop;
      targetLine.nodes.push(node);
    }
  }

  for (const line of lines) {
    line.nodes.sort((a, b) => (a.x !== b.x ? a.x - b.x : a.originalIndex - b.originalIndex));
    line.minX = line.nodes[0].x;
    line.maxX = Math.max(...line.nodes.map((n) => n.xEnd));
  }

  lines.sort((a, b) => b.y - a.y);
  return lines;
}

/**
 * 将视觉行内的词块按正常词间距合并为水平连通段（runs），
 * 用于区分「横穿页面中轴线的连续通栏文本（单栏正文/通栏标题/居中作者/页脚）」与「中间隔开大中缝的双栏行」。
 */
function mergeLineIntoHorizontalRuns(line, pageWidth) {
  const vis = line.nodes.filter((n) => n.hasText);
  if (!vis.length) return [];
  // 正常词间距上限：约 1.6 倍字高，且不超过页宽的 2.8%（双栏中缝通常 > 3%~6% 页宽）
  const maxWordGap = Math.max(line.avgHeight * 1.6, Math.min(18, pageWidth * 0.028));
  const runs = [];
  let cur = {
    minX: vis[0].x,
    maxX: vis[0].xEnd,
    nodes: [vis[0]],
  };
  for (let i = 1; i < vis.length; i++) {
    const n = vis[i];
    if (n.x - cur.maxX <= maxWordGap) {
      cur.maxX = Math.max(cur.maxX, n.xEnd);
      cur.nodes.push(n);
    } else {
      runs.push(cur);
      cur = { minX: n.x, maxX: n.xEnd, nodes: [n] };
    }
  }
  runs.push(cur);
  return runs;
}

/**
 * 水平投影谷值检测：在页面中部搜索连续低密度中缝（gutter）。
 * 构建直方图前先按行过滤「连续横穿页面中轴线的通栏连通段」，避免标题/作者/摘要/页脚把真实中缝填平，
 * 同时天然保证单栏正文（绝大多数行连续横穿中轴）不会被误拆成双栏。
 */
function findHorizontalGutter(visibleNodes, pageWidth, medianHeight, options) {
  const numBins = Math.max(120, Math.min(480, Math.round(pageWidth / 2)));
  const binWidth = pageWidth / numBins;
  const profile = new Float64Array(numBins);

  const lineTol = Math.max(3, medianHeight * (options.lineMergeTolerance || 0.55));
  const visualLines = groupIntoVisualLines(visibleNodes, lineTol);
  const centerBandLeft = pageWidth * 0.47;
  const centerBandRight = pageWidth * 0.53;
  const maxSingleSpan = pageWidth * (options.spanRatioThreshold || 0.52);

  let bodySampleCount = 0;
  let spanningLineCount = 0;
  const columnCandidateNodes = [];

  for (const line of visualLines) {
    const runs = mergeLineIntoHorizontalRuns(line, pageWidth);
    const hasCenterCrossingRun = runs.some(
      (r) =>
        (r.maxX - r.minX >= maxSingleSpan) ||
        (r.minX < centerBandLeft && r.maxX > centerBandRight)
    );
    if (hasCenterCrossingRun) {
      spanningLineCount++;
      continue;
    }
    for (const r of runs) {
      for (const node of r.nodes) {
        columnCandidateNodes.push(node);
        const startBin = Math.max(0, Math.floor(node.x / binWidth));
        const endBin = Math.min(numBins - 1, Math.floor(node.xEnd / binWidth));
        if (endBin < startBin) continue;
        for (let b = startBin; b <= endBin; b++) {
          profile[b] += 1;
        }
        bodySampleCount++;
      }
    }
  }

  if (bodySampleCount < (options.minColumnItems || 4)) {
    return null;
  }

  const searchLeftBin = Math.floor(numBins * (options.gutterSearchMin || 0.34));
  const searchRightBin = Math.ceil(numBins * (options.gutterSearchMax || 0.66));

  let leftPeak = 0;
  for (let b = 0; b < searchLeftBin; b++) {
    if (profile[b] > leftPeak) leftPeak = profile[b];
  }
  let rightPeak = 0;
  for (let b = searchRightBin; b < numBins; b++) {
    if (profile[b] > rightPeak) rightPeak = profile[b];
  }

  const minSidePeak = Math.min(leftPeak, rightPeak);
  if (minSidePeak < 2) {
    return null;
  }

  // 谷值阈值：允许极少数噪点，但不超过较矮侧峰值的 15%
  const valleyThreshold = Math.max(0, Math.floor(minSidePeak * 0.15));
  const minGutterWidth = Math.max(6, pageWidth * (options.minGutterRatio || 0.012));

  const valleys = [];
  let inValley = false;
  let vStart = 0;
  let vSum = 0;

  for (let b = searchLeftBin; b <= searchRightBin; b++) {
    if (profile[b] <= valleyThreshold) {
      if (!inValley) {
        inValley = true;
        vStart = b;
        vSum = profile[b];
      } else {
        vSum += profile[b];
      }
    } else if (inValley) {
      valleys.push({ startBin: vStart, endBin: b - 1, sum: vSum });
      inValley = false;
    }
  }
  if (inValley) {
    valleys.push({ startBin: vStart, endBin: searchRightBin, sum: vSum });
  }

  if (!valleys.length) return null;

  let best = null;
  let bestScore = -Infinity;
  const pageCenter = pageWidth * 0.5;

  for (const v of valleys) {
    const leftX = v.startBin * binWidth;
    const rightX = (v.endBin + 1) * binWidth;
    const width = rightX - leftX;
    if (width < minGutterWidth) continue;

    const centerX = (leftX + rightX) / 2;
    const avgDensity = v.sum / (v.endBin - v.startBin + 1);
    const centerDistRatio = Math.abs(centerX - pageCenter) / pageWidth;
    // 越空、越宽、越接近页面中轴线得分越高
    const score = (width / pageWidth) * 10 - avgDensity * 2.5 - centerDistRatio * 4;
    if (score > bestScore) {
      bestScore = score;
      best = {
        left: leftX,
        right: rightX,
        width,
        splitX: centerX,
        avgDensity,
        columnCandidateNodes,
        spanningLineCount,
      };
    }
  }

  return best;
}

/**
 * 验证候选 gutter 是否确实构成双栏排版：
 * 核心判据是左右两侧均有独立正文行，且在垂直 y 轴上存在实质并排重叠。
 */
function validateDoubleColumnLayout(visibleNodes, gutter, pageWidth, medianHeight, options) {
  const lineTol = Math.max(3, medianHeight * 0.55);
  const tol = Math.max(2, gutter.width * 0.15);

  const leftNodes = [];
  const rightNodes = [];
  for (const n of visibleNodes) {
    if (n.xEnd <= gutter.right + tol && n.xCenter < gutter.splitX) {
      leftNodes.push(n);
    } else if (n.x >= gutter.left - tol && n.xCenter >= gutter.splitX) {
      rightNodes.push(n);
    }
  }

  const leftLines = groupIntoVisualLines(leftNodes, lineTol);
  const rightLines = groupIntoVisualLines(rightNodes, lineTol);

  const minLinesPerCol = options.minLinesPerColumn || 2;
  if (leftLines.length < minLinesPerCol || rightLines.length < minLinesPerCol) {
    return { isDouble: false, leftLines, rightLines };
  }

  // 计算左右两栏在 y 方向同高度并排行对数
  let pairedRows = 0;
  const usedRight = new Set();
  const rowOverlapTol = Math.max(medianHeight * 1.4, 12);
  for (const lLine of leftLines) {
    for (let j = 0; j < rightLines.length; j++) {
      if (usedRight.has(j)) continue;
      if (Math.abs(lLine.y - rightLines[j].y) <= rowOverlapTol) {
        pairedRows++;
        usedRight.add(j);
        break;
      }
    }
  }

  // 计算左右两栏整体 y 区间重叠比例
  const leftMinY = Math.min(...leftLines.map((l) => l.minY));
  const leftMaxY = Math.max(...leftLines.map((l) => l.maxY));
  const rightMinY = Math.min(...rightLines.map((l) => l.minY));
  const rightMaxY = Math.max(...rightLines.map((l) => l.maxY));

  const overlapY = Math.max(0, Math.min(leftMaxY, rightMaxY) - Math.max(leftMinY, rightMinY));
  const minSpanY = Math.max(1, Math.min(leftMaxY - leftMinY, rightMaxY - rightMinY));
  const overlapRatio = overlapY / minSpanY;

  // 检查左右栏宽度合理性，避免页边行号被误判为一栏
  const leftMaxW = Math.max(...leftLines.map((l) => l.maxX - l.minX));
  const rightMaxW = Math.max(...rightLines.map((l) => l.maxX - l.minX));
  const minColWidth = pageWidth * (options.minColumnWidthRatio || 0.12);

  const isDouble =
    pairedRows >= minLinesPerCol &&
    overlapRatio >= 0.25 &&
    leftMaxW >= minColWidth &&
    rightMaxW >= minColWidth;

  return {
    isDouble,
    leftLines,
    rightLines,
    doubleTopY: Math.max(leftMaxY, rightMaxY),
    doubleBottomY: Math.min(leftMinY, rightMinY),
    pairedRows,
    overlapRatio,
  };
}

/**
 * 按视觉行自上而下、行内自左向右排序（用于单栏或单栏带内部）。
 */
function sortNodesInReadingOrder(nodes, lineTol) {
  if (!nodes.length) return [];
  const lines = groupIntoVisualLines(nodes, lineTol);
  const out = [];
  for (const line of lines) {
    for (const n of line.nodes) out.push(n);
  }
  return out;
}

/**
 * 计算按正确阅读顺序拼接的纯文本，栏间空行、行间换行，便于预览或下游 AI 分析。
 */
function buildReadingOrderText(orderedItems) {
  if (!Array.isArray(orderedItems) || orderedItems.length === 0) return '';
  const chunks = [];
  let prev = null;
  let currentLine = '';

  for (const item of orderedItems) {
    const str = typeof item.str === 'string' ? item.str : '';
    if (!str) continue;
    const bbox = item.bbox || { x: 0, y: 0, width: 0, height: 10 };

    if (!prev) {
      currentLine = str;
    } else {
      const sameCol = item.column === prev.column;
      const lineTol = Math.max(3, Math.min(bbox.height || 10, prev.bbox.height || 10) * 0.6);
      const sameLine = sameCol && Math.abs(bbox.y - prev.bbox.y) <= lineTol && bbox.x >= prev.bbox.x - 2;

      if (!sameCol) {
        if (currentLine.trim()) chunks.push(currentLine.trim());
        chunks.push(''); // 栏/通栏切换空一行
        currentLine = str;
      } else if (!sameLine) {
        if (currentLine.trim()) chunks.push(currentLine.trim());
        currentLine = str;
      } else {
        const gap = bbox.x - (prev.bbox.x + prev.bbox.width);
        const needSpace =
          gap > Math.max(1.5, (bbox.height || 10) * 0.18) &&
          !/\s$/.test(currentLine) &&
          !/^\s/.test(str);
        currentLine += (needSpace ? ' ' : '') + str;
      }
    }
    prev = item;
  }

  if (currentLine.trim()) chunks.push(currentLine.trim());
  return chunks.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 计算前端双栏裁切阅读（Double-Column Crop Mode）的推荐视口裁剪区域。
 */
function computeDoubleColumnCropBoxes(layoutResult) {
  const pw = layoutResult.pageWidth || 612;
  const items = layoutResult.items || [];
  if (!items.length) {
    return [{ column: 0, x: 0, y: 0, width: pw, height: 0 }];
  }

  const computeBounds = (subset, colId, padX, padY) => {
    if (!subset.length) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const it of subset) {
      const b = it.bbox;
      if (b.x < minX) minX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.x + b.width > maxX) maxX = b.x + b.width;
      if (b.y + b.height > maxY) maxY = b.y + b.height;
    }
    const x = Math.max(0, minX - padX);
    const right = Math.min(pw, maxX + padX);
    const y = Math.max(0, minY - padY);
    const top = maxY + padY;
    return {
      column: colId,
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      width: Number(Math.max(0, right - x).toFixed(2)),
      height: Number(Math.max(0, top - y).toFixed(2)),
    };
  };

  if (layoutResult.layout !== 'double') {
    const box = computeBounds(items, 0, 10, 10);
    return box ? [box] : [];
  }

  const splitX = layoutResult.splitX;
  const leftItems = items.filter((it) => it.column === 1);
  const rightItems = items.filter((it) => it.column === 2);

  const boxes = [];
  const leftBox = computeBounds(leftItems, 1, 8, 10);
  if (leftBox) {
    // 防止左栏裁切框侵入右栏
    const maxRight = Math.min(pw, splitX);
    if (leftBox.x + leftBox.width > maxRight) {
      leftBox.width = Number(Math.max(0, maxRight - leftBox.x).toFixed(2));
    }
    boxes.push(leftBox);
  }
  const rightBox = computeBounds(rightItems, 2, 8, 10);
  if (rightBox) {
    if (rightBox.x < splitX) {
      const rightEdge = rightBox.x + rightBox.width;
      rightBox.x = Number(splitX.toFixed(2));
      rightBox.width = Number(Math.max(0, rightEdge - rightBox.x).toFixed(2));
    }
    boxes.push(rightBox);
  }
  return boxes;
}

/**
 * 核心导出：检测 PDF 页面单栏/双栏布局并按防跨栏阅读顺序重排 textItems。
 *
 * @param {Array<object>} textItems pdfjs-dist getTextContent().items 数组
 * @param {number} [pageWidth] 页面宽度（未传则按 items 最大右边界估算）
 * @param {object} [options] 可选调优参数
 * @returns {object} 包含 layout、columnCount、splitX、gutter、items（每项含 column=0|1|2）、cropBoxes、orderedText
 */
function detectColumnsAndSortItems(textItems, pageWidth, options = {}) {
  const rawList = Array.isArray(textItems) ? textItems : [];
  const normalized = [];
  for (let i = 0; i < rawList.length; i++) {
    const n = normalizeTextItem(rawList[i], i);
    if (n && (options.preserveEmpty || n.str.length > 0)) {
      normalized.push(n);
    }
  }

  const maxXFromItems = normalized.length
    ? Math.max(...normalized.map((n) => n.xEnd))
    : 0;
  const resolvedPageWidth =
    Number.isFinite(Number(pageWidth)) && Number(pageWidth) > 0
      ? Number(pageWidth)
      : Math.max(100, maxXFromItems + 20);

  if (normalized.length === 0) {
    return {
      layout: 'single',
      columnCount: 1,
      pageWidth: resolvedPageWidth,
      splitX: null,
      gutter: null,
      columns: {
        full: { count: 0 },
        left: { count: 0 },
        right: { count: 0 },
      },
      items: [],
      cropBoxes: [],
      orderedText: '',
    };
  }

  const visibleNodes = normalized.filter((n) => n.hasText);
  const medianHeight = computeMedian(
    visibleNodes.map((n) => n.height),
    10
  );
  const lineTol = Math.max(3, medianHeight * (options.lineMergeTolerance || 0.55));

  // 1. 尝试寻找水平投影谷值并验证是否为双栏
  const gutter = findHorizontalGutter(visibleNodes, resolvedPageWidth, medianHeight, options);
  const validation = gutter
    ? validateDoubleColumnLayout(
        gutter.columnCandidateNodes || visibleNodes,
        gutter,
        resolvedPageWidth,
        medianHeight,
        options
      )
    : { isDouble: false };

  // 2. 单栏路径：全部 column = 0，自上而下、自左向右重排
  if (!gutter || !validation.isDouble) {
    const orderedNodes = sortNodesInReadingOrder(normalized, lineTol);
    const outItems = orderedNodes.map((n, sortedIndex) => ({
      ...n.raw,
      str: n.str,
      column: 0,
      originalIndex: n.originalIndex,
      sortedIndex,
      bbox: {
        x: Number(n.x.toFixed(2)),
        y: Number(n.y.toFixed(2)),
        width: Number(n.width.toFixed(2)),
        height: Number(n.height.toFixed(2)),
      },
    }));

    const result = {
      layout: 'single',
      columnCount: 1,
      pageWidth: resolvedPageWidth,
      splitX: null,
      gutter: null,
      columns: {
        full: { count: outItems.length },
        left: { count: 0 },
        right: { count: 0 },
      },
      items: outItems,
      cropBoxes: [],
      orderedText: buildReadingOrderText(outItems),
    };
    result.cropBoxes = computeDoubleColumnCropBoxes(result);
    return result;
  }

  // 3. 双栏路径：识别通栏（column=0）、左栏（column=1）、右栏（column=2）
  const splitX = gutter.splitX;
  const crossTol = Math.max(2, gutter.width * 0.15);
  const allVisualLines = groupIntoVisualLines(normalized, lineTol);

  // 先识别所有视觉行属于通栏行还是双栏行
  const taggedBands = [];
  for (const line of allVisualLines) {
    const visInLine = line.nodes.filter((n) => n.hasText);
    if (!visInLine.length) continue;

    // 判据 A：行内任意单个词块自身横跨中缝
    const hasCrossingItem = visInLine.some(
      (n) => n.x < gutter.left - crossTol && n.xEnd > gutter.right + crossTol
    );

    // 判据 B：整行文本连续跨越中缝（相邻词块之间无明显中缝级间隙）
    let spansContinuouslyAcrossSplit = false;
    if (!hasCrossingItem && line.minX < splitX && line.maxX > splitX) {
      let maxGapAcrossSplit = 0;
      for (let i = 0; i < visInLine.length - 1; i++) {
        const cur = visInLine[i];
        const next = visInLine[i + 1];
        if (cur.xEnd <= gutter.right + crossTol && next.x >= gutter.left - crossTol) {
          maxGapAcrossSplit = Math.max(maxGapAcrossSplit, next.x - cur.xEnd);
        }
      }
      // 如果跨过 splitX 的词块间隙远小于中缝宽度（正常单词空格级别），说明这是一行连续的通栏文字（如拆分渲染的居中标题/通栏摘要）
      const continuousGapLimit = Math.max(gutter.width * 0.72, line.avgHeight * 1.1);
      if (maxGapAcrossSplit < continuousGapLimit) {
        spansContinuouslyAcrossSplit = true;
      }
    }

    // 判据 C：位于整个双栏正文最顶行上方或最底行下方的居中短块（如居中短标题 / 页码）
    const isAboveDoubleBody = line.y > validation.doubleTopY + lineTol * 0.5;
    const isBelowDoubleBody = line.maxY < validation.doubleBottomY - lineTol * 0.5;
    const lineCenterX = (line.minX + line.maxX) / 2;
    const isCenteredShortLine =
      (isAboveDoubleBody || isBelowDoubleBody) &&
      Math.abs(lineCenterX - resolvedPageWidth * 0.5) <= resolvedPageWidth * 0.14;

    if (hasCrossingItem || spansContinuouslyAcrossSplit || isCenteredShortLine) {
      taggedBands.push({
        type: 'full',
        y: line.y,
        nodes: line.nodes.map((n) => ({ node: n, column: 0 })),
      });
    } else {
      const colNodes = line.nodes.map((n) => {
        const col = n.xCenter <= splitX ? 1 : 2;
        return { node: n, column: col };
      });
      taggedBands.push({
        type: 'columns',
        y: line.y,
        nodes: colNodes,
      });
    }
  }

  // 4. 分段（Band Segmentation）合并并重排：
  // 连续的 full 行构成通栏带；连续的 columns 行构成双栏带（区块内严格先左栏自上而下，再右栏自上而下）
  const orderedWithCol = [];
  let pendingColEntries = [];

  const flushPendingColumns = () => {
    if (!pendingColEntries.length) return;
    const leftNodes = pendingColEntries.filter((e) => e.column === 1).map((e) => e.node);
    const rightNodes = pendingColEntries.filter((e) => e.column === 2).map((e) => e.node);

    for (const n of sortNodesInReadingOrder(leftNodes, lineTol)) {
      orderedWithCol.push({ node: n, column: 1 });
    }
    for (const n of sortNodesInReadingOrder(rightNodes, lineTol)) {
      orderedWithCol.push({ node: n, column: 2 });
    }
    pendingColEntries = [];
  };

  for (const band of taggedBands) {
    if (band.type === 'full') {
      flushPendingColumns();
      for (const entry of band.nodes) {
        orderedWithCol.push(entry);
      }
    } else {
      for (const entry of band.nodes) {
        pendingColEntries.push(entry);
      }
    }
  }
  flushPendingColumns();

  let fullCount = 0;
  let leftCount = 0;
  let rightCount = 0;

  const outItems = orderedWithCol.map(({ node, column }, sortedIndex) => {
    if (column === 0) fullCount++;
    else if (column === 1) leftCount++;
    else rightCount++;

    return {
      ...node.raw,
      str: node.str,
      column,
      originalIndex: node.originalIndex,
      sortedIndex,
      bbox: {
        x: Number(node.x.toFixed(2)),
        y: Number(node.y.toFixed(2)),
        width: Number(node.width.toFixed(2)),
        height: Number(node.height.toFixed(2)),
      },
    };
  });

  const result = {
    layout: 'double',
    columnCount: 2,
    pageWidth: resolvedPageWidth,
    splitX: Number(splitX.toFixed(2)),
    gutter: {
      left: Number(gutter.left.toFixed(2)),
      right: Number(gutter.right.toFixed(2)),
      width: Number(gutter.width.toFixed(2)),
    },
    columns: {
      full: { count: fullCount },
      left: { count: leftCount },
      right: { count: rightCount },
    },
    items: outItems,
    cropBoxes: [],
    orderedText: buildReadingOrderText(outItems),
  };

  result.cropBoxes = computeDoubleColumnCropBoxes(result);
  return result;
}

// ---------------------------------------------------------------------------
// 二、Windows 原生离线 OCR（Windows.Media.Ocr.OcrEngine）
// ---------------------------------------------------------------------------

/**
 * 清理 WinRT OCR 在中文/日文字符之间插入的多余单空格（如 "阅 读 空 间" -> "阅读空间"），
 * 同时保留英文单词间的正常空格。
 */
function normalizeOcrLineText(text) {
  if (typeof text !== 'string') return '';
  // CJK 统一表意文字、全角标点与假名之间若仅隔空白则移除空格
  return text
    .replace(/([\u3000-\u303F\u3040-\u30FF\u3400-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF])\s+(?=[\u3000-\u303F\u3040-\u30FF\u3400-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * 解析 dataUrl / 纯 base64 / Buffer / Uint8Array 为原始图像 Buffer 及文件扩展名。
 */
function decodeImageInput(dataUrlOrBuffer) {
  let buf = null;
  let declaredMime = '';

  if (Buffer.isBuffer(dataUrlOrBuffer)) {
    buf = dataUrlOrBuffer;
  } else if (dataUrlOrBuffer instanceof Uint8Array) {
    buf = Buffer.from(dataUrlOrBuffer.buffer, dataUrlOrBuffer.byteOffset, dataUrlOrBuffer.byteLength);
  } else if (typeof dataUrlOrBuffer === 'string') {
    const trimmed = dataUrlOrBuffer.trim();
    if (!trimmed) {
      return { ok: false, errorCode: 'EMPTY_IMAGE', error: '图像输入为空' };
    }
    const dataUrlMatch = /^data:([^;,]+)?;base64,([\s\S]+)$/i.exec(trimmed);
    let b64 = trimmed;
    if (dataUrlMatch) {
      declaredMime = (dataUrlMatch[1] || '').toLowerCase();
      b64 = dataUrlMatch[2];
    }
    const cleanB64 = b64.replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleanB64) || cleanB64.length < 8) {
      return { ok: false, errorCode: 'INVALID_BASE64', error: '无效的 Base64 图像数据' };
    }
    buf = Buffer.from(cleanB64, 'base64');
  } else {
    return { ok: false, errorCode: 'INVALID_INPUT', error: '仅支持 Buffer、Uint8Array 或 Base64/DataURL 字符串' };
  }

  if (!buf || buf.length < 8) {
    return { ok: false, errorCode: 'EMPTY_IMAGE', error: '解码后的图像字节过短' };
  }

  // 通过文件魔数确定扩展名
  let ext = '.png';
  let mime = declaredMime || 'image/png';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    ext = '.png';
    mime = 'image/png';
  } else if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    ext = '.jpg';
    mime = 'image/jpeg';
  } else if (buf[0] === 0x42 && buf[1] === 0x4d) {
    ext = '.bmp';
    mime = 'image/bmp';
  } else if (buf.slice(0, 4).toString('ascii') === 'GIF8') {
    ext = '.gif';
    mime = 'image/gif';
  } else if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') {
    ext = '.webp';
    mime = 'image/webp';
  } else if (declaredMime === 'image/jpeg') {
    ext = '.jpg';
  } else if (declaredMime === 'image/bmp') {
    ext = '.bmp';
  } else if (declaredMime === 'image/png') {
    ext = '.png';
  } else {
    return { ok: false, errorCode: 'UNSUPPORTED_IMAGE_FORMAT', error: '无法识别的图像文件头（仅支持 PNG/JPEG/BMP/GIF/WebP）' };
  }

  return { ok: true, buffer: buf, ext, mime };
}

/**
 * 构造调用 Windows WinRT OcrEngine 的纯 ASCII PowerShell 脚本。
 * 通过环境变量传参、stdin 传入脚本（无命令行长度限制），并用 UTF-8 Base64 回传 JSON，
 * 彻底规避 Windows PowerShell 5.1 的命令行长度上限与控制台代码页乱码。
 */
function buildWinRtOcrPowerShellScript() {
  return [
    "$ErrorActionPreference = 'Stop'",
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "function Emit-JsonB64($obj) {",
    "  $json = $obj | ConvertTo-Json -Depth 6 -Compress",
    "  $b64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($json))",
    "  Write-Output ('KIRAKIRA_OCR_B64:' + $b64)",
    "}",
    "try {",
    "  Add-Type -AssemblyName System.Runtime.WindowsRuntime",
    "  $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]",
    "  $null = [Windows.Storage.FileAccessMode, Windows.Storage, ContentType = WindowsRuntime]",
    "  $null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]",
    "  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]",
    "  $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]",
    "  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]",
    "  $null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]",
    "  $null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]",
    "  $avail = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { @{ tag = $_.LanguageTag; name = $_.DisplayName } })",
    "  if ($env:KIRAKIRA_OCR_MODE -eq 'list') { Emit-JsonB64 @{ ok = $true; languages = $avail }; exit 0 }",
    "  $imgPath = $env:KIRAKIRA_OCR_IMAGE",
    "  $reqLang = $env:KIRAKIRA_OCR_LANG",
    "  if (-not $imgPath -or -not (Test-Path -LiteralPath $imgPath)) { Emit-JsonB64 @{ ok = $false; errorCode = 'FILE_NOT_FOUND'; error = 'Image file not found'; availableLanguages = $avail }; exit 0 }",
    "  if ($avail.Count -eq 0) { Emit-JsonB64 @{ ok = $false; errorCode = 'NO_OCR_LANGUAGE'; error = 'No Windows OCR language installed'; availableLanguages = @() }; exit 0 }",
    "  $engine = $null; $usedLang = $null",
    "  if ($reqLang) {",
    "    try {",
    "      $langObj = New-Object Windows.Globalization.Language($reqLang)",
    "      if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($langObj)) {",
    "        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langObj)",
    "        $usedLang = $langObj.LanguageTag",
    "      }",
    "    } catch {}",
    "    if (-not $engine) {",
    "      $prefix = ($reqLang -split '-')[0].ToLowerInvariant()",
    "      foreach ($item in $avail) {",
    "        if ($item.tag.ToLowerInvariant().StartsWith($prefix)) {",
    "          $l2 = New-Object Windows.Globalization.Language($item.tag)",
    "          $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l2)",
    "          if ($engine) { $usedLang = $item.tag; break }",
    "        }",
    "      }",
    "    }",
    "  }",
    "  if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages(); if ($engine) { $usedLang = $engine.RecognizerLanguage.LanguageTag } }",
    "  if (-not $engine) { $l0 = New-Object Windows.Globalization.Language($avail[0].tag); $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l0); if ($engine) { $usedLang = $avail[0].tag } }",
    "  if (-not $engine) { Emit-JsonB64 @{ ok = $false; errorCode = 'ENGINE_INIT_FAILED'; error = 'Failed to initialize WinRT OcrEngine'; availableLanguages = $avail }; exit 0 }",
    "  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]",
    "  function Await-WinRtTask($task, $resultType) {",
    "    $netTask = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($task))",
    "    $netTask.Wait(-1) | Out-Null",
    "    return $netTask.Result",
    "  }",
    "  $file = Await-WinRtTask ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])",
    "  $stream = Await-WinRtTask ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])",
    "  try {",
    "    $decoder = Await-WinRtTask ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])",
    "    $softBmp = Await-WinRtTask ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])",
    "    try {",
    "      $ocrRes = Await-WinRtTask ($engine.RecognizeAsync($softBmp)) ([Windows.Media.Ocr.OcrResult])",
    "      $lines = @()",
    "      foreach ($line in $ocrRes.Lines) {",
    "        $words = @()",
    "        foreach ($w in $line.Words) {",
    "          $r = $w.BoundingRect",
    "          $words += @{ text = $w.Text; bbox = @{ x = [Math]::Round($r.X, 2); y = [Math]::Round($r.Y, 2); width = [Math]::Round($r.Width, 2); height = [Math]::Round($r.Height, 2) } }",
    "        }",
    "        $lines += @{ text = $line.Text; words = $words }",
    "      }",
    "      Emit-JsonB64 @{ ok = $true; rawText = $ocrRes.Text; angle = $ocrRes.TextAngle; detectedLang = $usedLang; availableLanguages = $avail; lines = $lines }",
    "    } finally { if ($softBmp) { $softBmp.Dispose() } }",
    "  } finally { if ($stream) { $stream.Dispose() } }",
    "} catch {",
    "  Emit-JsonB64 @{ ok = $false; errorCode = 'WINRT_OCR_ERROR'; error = $_.Exception.Message }",
    "}",
  ].join('\r\n');
}

/**
 * 解析 PowerShell 输出中的 KIRAKIRA_OCR_B64 载荷。
 */
function parsePowerShellOcrOutput(stdout) {
  const marker = 'KIRAKIRA_OCR_B64:';
  const lines = String(stdout || '').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const idx = lines[i].indexOf(marker);
    if (idx !== -1) {
      const b64 = lines[i].slice(idx + marker.length).trim();
      const jsonStr = Buffer.from(b64, 'base64').toString('utf8');
      return JSON.parse(jsonStr);
    }
  }
  throw new Error('WinRT OCR 未返回有效 JSON 载荷');
}

/**
 * 默认的 Windows PowerShell WinRT 执行器：
 * 写入纯 ASCII 临时 .ps1 并以 `-File` 执行（完成后立即清理），
 * 彻底避免 `-EncodedCommand` 的命令行长度上限与 `-Command -` 的交互块解析坑。
 */
async function runWinRtPowerShell({ mode = 'ocr', imagePath = '', lang = 'zh-Hans-CN', timeoutMs = 15000 }) {
  const uid = crypto.randomBytes(8).toString('hex');
  const tmpPs1 = path.join(os.tmpdir(), `kirakira-ocr-script-${Date.now()}-${uid}.ps1`);
  const script = buildWinRtOcrPowerShellScript();
  const env = {
    ...process.env,
    KIRAKIRA_OCR_MODE: mode,
    KIRAKIRA_OCR_IMAGE: imagePath,
    KIRAKIRA_OCR_LANG: lang || 'zh-Hans-CN',
  };
  const ms = Math.max(1000, Number(timeoutMs) || 15000);

  await fs.promises.writeFile(tmpPs1, script, 'ascii');
  try {
    return await new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmpPs1],
        {
          env,
          timeout: ms,
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true,
        },
        (err, stdout, stderr) => {
          try {
            const parsed = parsePowerShellOcrOutput(stdout);
            return resolve(parsed);
          } catch (parseErr) {
            if (err) {
              if (err.killed || err.signal === 'SIGTERM' || /timed? ?out/i.test(String(err.message))) {
                const timeoutErr = new Error(`离线 OCR 执行超时（>${ms}ms）`);
                timeoutErr.code = 'OCR_TIMEOUT';
                return reject(timeoutErr);
              }
              const runErr = new Error((stderr || err.message || 'PowerShell 执行失败').trim());
              runErr.code = 'POWERSHELL_FAILED';
              return reject(runErr);
            }
            return reject(parseErr);
          }
        }
      );
    });
  } finally {
    try {
      await fs.promises.unlink(tmpPs1);
    } catch (_) {
      // 忽略清理异常
    }
  }
}

/**
 * 将 WinRT / 自定义 runner 的原始识别结果统一为标准返回格式。
 */
function formatOcrSuccess(payload, requestedLang) {
  const rawLines = Array.isArray(payload.lines) ? payload.lines : [];
  const normalizedLines = rawLines.map((ln) => {
    const rawLineText = typeof ln === 'string' ? ln : String(ln.text || '');
    return {
      text: normalizeOcrLineText(rawLineText),
      rawText: rawLineText,
      words: Array.isArray(ln && ln.words) ? ln.words : [],
    };
  });

  const rawText = typeof payload.rawText === 'string'
    ? payload.rawText
    : (typeof payload.text === 'string'
      ? payload.text
      : normalizedLines.map((l) => l.rawText).join('\n'));

  const text = normalizedLines.length > 0
    ? normalizedLines.map((l) => l.text).filter(Boolean).join('\n')
    : normalizeOcrLineText(rawText);

  return {
    ok: true,
    engine: payload.engine || 'winrt-ocr',
    text,
    rawText,
    lines: normalizedLines,
    lang: requestedLang,
    detectedLang: payload.detectedLang || requestedLang,
    angle: payload.angle != null ? payload.angle : null,
    availableLanguages: Array.isArray(payload.availableLanguages) ? payload.availableLanguages : [],
    fallbackHint: null,
  };
}

/**
 * 构造统一的结构化降级结果，不向调用方抛未捕获异常。
 */
function buildOcrFailure({ lang, errorCode, error, availableLanguages = [], fallbackHint = DEFAULT_FALLBACK_HINT }) {
  return {
    ok: false,
    engine: 'winrt-ocr',
    text: '',
    rawText: '',
    lines: [],
    lang,
    detectedLang: null,
    availableLanguages,
    errorCode: errorCode || 'OCR_UNAVAILABLE',
    error: error || '离线 OCR 识别失败',
    fallbackHint,
  };
}

/**
 * 查询当前 Windows 环境已安装的 WinRT 离线 OCR 语言包。
 */
async function listAvailableOcrLanguages({ timeoutMs = 10000, runner = null, platform = process.platform } = {}) {
  if (platform !== 'win32' && !runner) {
    return {
      ok: false,
      languages: [],
      errorCode: 'UNSUPPORTED_PLATFORM',
      error: `当前平台 (${platform}) 不支持 Windows 原生 WinRT OCR`,
      fallbackHint: DEFAULT_FALLBACK_HINT,
    };
  }

  try {
    const raw = runner
      ? await runner({ mode: 'list', timeoutMs })
      : await runWinRtPowerShell({ mode: 'list', timeoutMs });

    if (raw && raw.ok) {
      return {
        ok: true,
        languages: Array.isArray(raw.languages) ? raw.languages : [],
      };
    }
    return {
      ok: false,
      languages: [],
      errorCode: (raw && raw.errorCode) || 'LIST_FAILED',
      error: (raw && raw.error) || '查询本机 OCR 语言包失败',
      fallbackHint: DEFAULT_FALLBACK_HINT,
    };
  } catch (err) {
    return {
      ok: false,
      languages: [],
      errorCode: err.code || 'LIST_ERROR',
      error: err.message || String(err),
      fallbackHint: DEFAULT_FALLBACK_HINT,
    };
  }
}

/**
 * 核心导出：对 Base64 / DataURL / Buffer 图像执行 Windows 原生离线 OCR。
 * 支持通过 `runner` 注入自定义执行器以方便无环境依赖的单元测试。
 *
 * @param {string|Buffer|Uint8Array} dataUrlOrBuffer 图像数据
 * @param {object} [options]
 * @param {string} [options.lang='zh-Hans-CN'] 首选识别语言标签（如 zh-Hans-CN / en-US / ja-JP）
 * @param {number} [options.timeoutMs=15000] 超时时间（毫秒）
 * @param {Function} [options.runner] 可选自定义执行器，接收 { mode, imageBuffer, imageExt, imagePath, lang, timeoutMs }
 * @param {string} [options.platform=process.platform] 平台标识（单测可覆写）
 */
async function recognizeImageBase64(
  dataUrlOrBuffer,
  { lang = 'zh-Hans-CN', timeoutMs = 15000, runner = null, platform = process.platform } = {}
) {
  const decoded = decodeImageInput(dataUrlOrBuffer);
  if (!decoded.ok) {
    return buildOcrFailure({
      lang,
      errorCode: decoded.errorCode,
      error: decoded.error,
    });
  }

  if (platform !== 'win32' && !runner) {
    return buildOcrFailure({
      lang,
      errorCode: 'UNSUPPORTED_PLATFORM',
      error: `当前平台 (${platform}) 不支持 Windows 原生离线 OCR`,
      fallbackHint: DEFAULT_FALLBACK_HINT,
    });
  }

  // 若用户注入自定义 runner 且无须落盘（或仍传递临时路径以贴近真机行为）
  let tmpFilePath = '';
  try {
    if (!runner) {
      const uid = crypto.randomBytes(8).toString('hex');
      tmpFilePath = path.join(os.tmpdir(), `kirakira-ocr-${Date.now()}-${uid}${decoded.ext}`);
      await fs.promises.writeFile(tmpFilePath, decoded.buffer);
    }

    const rawResult = runner
      ? await runner({
          mode: 'ocr',
          imageBuffer: decoded.buffer,
          imageExt: decoded.ext,
          imageMime: decoded.mime,
          imagePath: tmpFilePath,
          lang,
          timeoutMs,
        })
      : await runWinRtPowerShell({
          mode: 'ocr',
          imagePath: tmpFilePath,
          lang,
          timeoutMs,
        });

    if (!rawResult || typeof rawResult !== 'object') {
      return buildOcrFailure({
        lang,
        errorCode: 'EMPTY_OCR_RESULT',
        error: 'OCR 引擎返回了空结果',
      });
    }

    if (!rawResult.ok) {
      const hint =
        rawResult.errorCode === 'NO_OCR_LANGUAGE'
          ? '本机尚未安装 Windows OCR 语言包（可在“设置 → 时间和语言 → 语言”中添加语言），也可直接将框选图发送给 AI 视觉模型识别。'
          : DEFAULT_FALLBACK_HINT;
      return buildOcrFailure({
        lang,
        errorCode: rawResult.errorCode || 'WINRT_OCR_ERROR',
        error: rawResult.error || '离线 OCR 识别失败',
        availableLanguages: Array.isArray(rawResult.availableLanguages) ? rawResult.availableLanguages : [],
        fallbackHint: rawResult.fallbackHint || hint,
      });
    }

    return formatOcrSuccess(rawResult, lang);
  } catch (err) {
    return buildOcrFailure({
      lang,
      errorCode: err.code || 'OCR_EXECUTION_ERROR',
      error: err.message || String(err),
    });
  } finally {
    if (tmpFilePath) {
      try {
        await fs.promises.unlink(tmpFilePath);
      } catch (_) {
        // 清理失败忽略，不影响返回
      }
    }
  }
}

module.exports = {
  detectColumnsAndSortItems,
  buildReadingOrderText,
  computeDoubleColumnCropBoxes,
  recognizeImageBase64,
  listAvailableOcrLanguages,
  normalizeOcrLineText,
  decodeImageInput,
  DEFAULT_FALLBACK_HINT,
};
