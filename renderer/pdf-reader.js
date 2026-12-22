// pdf-reader.js —— 自研 PDF.js 四层书籍/论文阅读器
// 架构：虚拟滚动 HiDPI Canvas + 透明对齐 TextLayer + 百分比坐标高亮/框选层 + 原生目录 & AI 伴读桥
window.PdfReader = (() => {
  const PREFS_KEY = 'myide-pdf-prefs:v1';
  const HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink'];
  const DEFAULT_PREFS = {
    fitMode: 'width', // 'width' | 'page' | 'custom'
    scale: 1.2,
    spread: false,
    paginated: false,
    autoCrop: false,
    focusMode: false,
    pinBar: false,
    theme: 'auto', // 'auto' | 'paper' | 'dark' | 'light' | 'green' | 'eink'
  };

  function loadPrefs() {
    try {
      const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
      if (raw && typeof raw === 'object') return { ...DEFAULT_PREFS, ...raw };
    } catch {}
    return { ...DEFAULT_PREFS };
  }

  function savePrefs(p) {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch {}
  }

  function resolveTheme(prefTheme) {
    if (['paper', 'dark', 'light', 'green', 'eink'].includes(prefTheme)) return prefTheme;
    const isLight = !!(window.Theme?.isLight?.() || document.body?.classList?.contains('theme-light-family'));
    return isLight ? 'light' : 'dark';
  }

  /**
   * 扫描页面画布的有效墨迹外接框，用于「自动裁白边」。
   * 返回归一化四边裁切比例 { left, top, right, bottom }（均在 0..0.32 之间，保留呼吸留白）。
   */
  function detectInkCrop(canvas) {
    try {
      const sw = Math.min(200, canvas.width);
      const sh = Math.max(1, Math.round((canvas.height / Math.max(1, canvas.width)) * sw));
      const tmp = document.createElement('canvas');
      tmp.width = sw;
      tmp.height = sh;
      const ctx = tmp.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, sw, sh);
      ctx.drawImage(canvas, 0, 0, sw, sh);
      const data = ctx.getImageData(0, 0, sw, sh).data;
      let minX = sw, minY = sh, maxX = -1, maxY = -1;
      for (let y = 0; y < sh; y++) {
        const row = y * sw * 4;
        for (let x = 0; x < sw; x++) {
          const i = row + x * 4;
          const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (lum < 244) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX <= minX || maxY <= minY) return { left: 0, top: 0, right: 0, bottom: 0 };
      const padX = Math.max(3, Math.round(sw * 0.025));
      const padY = Math.max(3, Math.round(sh * 0.02));
      const left = Math.max(0, Math.min(0.28, (minX - padX) / sw));
      const right = Math.max(0, Math.min(0.28, (sw - 1 - maxX - padX) / sw));
      const top = Math.max(0, Math.min(0.28, (minY - padY) / sh));
      const bottom = Math.max(0, Math.min(0.28, (sh - 1 - maxY - padY) / sh));
      if (left + right < 0.04 && top + bottom < 0.04) return { left: 0, top: 0, right: 0, bottom: 0 };
      return { left, top, right, bottom };
    } catch {
      return { left: 0, top: 0, right: 0, bottom: 0 };
    }
  }

  /** 将 PDF.js 原生目录树解析为 { title, pageIndex, items[] } */
  async function resolvePdfOutline(pdfDoc, rawItems, depth = 0) {
    if (!Array.isArray(rawItems) || !rawItems.length || depth > 6) return [];
    const out = [];
    for (const item of rawItems) {
      const title = String(item?.title || '').replace(/\s+/g, ' ').trim();
      if (!title) continue;
      let pageIndex = null;
      try {
        let dest = item.dest;
        if (typeof dest === 'string') dest = await pdfDoc.getDestination(dest);
        if (Array.isArray(dest) && dest[0]) {
          if (typeof dest[0] === 'number') pageIndex = dest[0];
          else pageIndex = await pdfDoc.getPageIndex(dest[0]);
        }
      } catch {}
      const children = item.items?.length ? await resolvePdfOutline(pdfDoc, item.items, depth + 1) : [];
      out.push({ title, pageIndex: Number.isSafeInteger(pageIndex) && pageIndex >= 0 ? pageIndex : null, items: children });
    }
    return out;
  }

  /** 把选中 Range 在页面内的所有 ClientRects 归一化为 0..1 百分比坐标 */
  function normalizeSelectionRects(range, containerEl) {
    const base = containerEl.getBoundingClientRect();
    if (!base.width || !base.height) return [];
    const out = [];
    for (const r of range.getClientRects()) {
      if (r.width < 2 || r.height < 2) continue;
      const x = Math.max(0, Math.min(1, (r.left - base.left) / base.width));
      const y = Math.max(0, Math.min(1, (r.top - base.top) / base.height));
      const w = Math.max(0.002, Math.min(1 - x, r.width / base.width));
      const h = Math.max(0.002, Math.min(1 - y, r.height / base.height));
      out.push({
        x: Math.round(x * 10000) / 10000,
        y: Math.round(y * 10000) / 10000,
        w: Math.round(w * 10000) / 10000,
        h: Math.round(h * 10000) / 10000,
      });
      if (out.length >= 48) break;
    }
    return out;
  }

  /**
   * 轻量双栏几何重排（与 src/main/reader/reader-pdf-enhance.js 同源算法）：
   * 水平投影中缝检测 + 通栏标题/摘要/页脚保护 + 左栏→右栏防跨栏重排。
   */
  function detectColumnsAndSortItems(textItems, pageWidth) {
    const rawList = Array.isArray(textItems) ? textItems : [];
    const nodes = [];
    for (let i = 0; i < rawList.length; i++) {
      const it = rawList[i];
      if (!it || typeof it !== 'object') continue;
      const str = typeof it.str === 'string' ? it.str : '';
      if (!str) continue;
      const tf = Array.isArray(it.transform) && it.transform.length >= 6 ? it.transform : null;
      const x = tf ? Number(tf[4]) : Number(it.x);
      const y = tf ? Number(tf[5]) : Number(it.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      let h = Number(it.height);
      if (!Number.isFinite(h) || h <= 0) {
        h = tf ? (Math.hypot(Number(tf[2]) || 0, Number(tf[3]) || 0) || Math.hypot(Number(tf[0]) || 0, Number(tf[1]) || 0) || 10) : 10;
      }
      let w = Number(it.width);
      if (!Number.isFinite(w) || w <= 0) w = Math.max(1, str.length * h * 0.45);
      nodes.push({ raw: it, str, hasText: str.trim().length > 0, idx: i, x, y, w, h, xEnd: x + w, xMid: x + w / 2, yTop: y + h });
    }
    const maxX = nodes.length ? Math.max(...nodes.map((n) => n.xEnd)) : 0;
    const pw = Number.isFinite(Number(pageWidth)) && Number(pageWidth) > 0 ? Number(pageWidth) : Math.max(100, maxX + 20);
    if (!nodes.length) return { layout: 'single', columnCount: 1, splitX: null, items: [], orderedText: '' };

    const vis = nodes.filter((n) => n.hasText);
    const hs = vis.map((n) => n.h).sort((a, b) => a - b);
    const medH = hs.length ? hs[Math.floor(hs.length / 2)] : 10;
    const lineTol = Math.max(3, medH * 0.55);

    const groupLines = (list) => {
      if (!list.length) return [];
      const arr = list.slice().sort((a, b) => (Math.abs(b.y - a.y) > lineTol * 0.25 ? b.y - a.y : (a.x !== b.x ? a.x - b.x : a.idx - b.idx)));
      const lines = [];
      for (const n of arr) {
        let hit = null;
        for (let i = lines.length - 1; i >= Math.max(0, lines.length - 4); i--) {
          const tol = Math.max(lineTol, Math.min(lines[i].avgH, n.h) * 0.55);
          if (Math.abs(n.y - lines[i].y) <= tol) { hit = lines[i]; break; }
        }
        if (!hit) lines.push({ y: n.y, minY: n.y, maxY: n.yTop, avgH: n.h, nodes: [n] });
        else {
          const cnt = hit.nodes.length;
          hit.y = (hit.y * cnt + n.y) / (cnt + 1);
          hit.avgH = (hit.avgH * cnt + n.h) / (cnt + 1);
          if (n.y < hit.minY) hit.minY = n.y;
          if (n.yTop > hit.maxY) hit.maxY = n.yTop;
          hit.nodes.push(n);
        }
      }
      for (const l of lines) {
        l.nodes.sort((a, b) => (a.x !== b.x ? a.x - b.x : a.idx - b.idx));
        l.minX = l.nodes[0].x;
        l.maxX = Math.max(...l.nodes.map((n) => n.xEnd));
      }
      lines.sort((a, b) => b.y - a.y);
      return lines;
    };

    const mergeRuns = (line) => {
      const vn = line.nodes.filter((n) => n.hasText);
      if (!vn.length) return [];
      const maxGap = Math.max(line.avgH * 1.6, Math.min(18, pw * 0.028));
      const runs = [];
      let cur = { minX: vn[0].x, maxX: vn[0].xEnd, nodes: [vn[0]] };
      for (let i = 1; i < vn.length; i++) {
        if (vn[i].x - cur.maxX <= maxGap) {
          cur.maxX = Math.max(cur.maxX, vn[i].xEnd);
          cur.nodes.push(vn[i]);
        } else {
          runs.push(cur);
          cur = { minX: vn[i].x, maxX: vn[i].xEnd, nodes: [vn[i]] };
        }
      }
      runs.push(cur);
      return runs;
    };

    const numBins = Math.max(120, Math.min(480, Math.round(pw / 2)));
    const binW = pw / numBins;
    const profile = new Float64Array(numBins);
    const allVisLines = groupLines(vis);
    const cLeft = pw * 0.47, cRight = pw * 0.53, maxSingleSpan = pw * 0.52;
    let bodySamples = 0;
    const colCandidates = [];
    for (const line of allVisLines) {
      const runs = mergeRuns(line);
      if (runs.some((r) => (r.maxX - r.minX >= maxSingleSpan) || (r.minX < cLeft && r.maxX > cRight))) continue;
      for (const r of runs) {
        for (const n of r.nodes) {
          colCandidates.push(n);
          const sB = Math.max(0, Math.floor(n.x / binW));
          const eB = Math.min(numBins - 1, Math.floor(n.xEnd / binW));
          for (let b = sB; b <= eB; b++) profile[b] += 1;
          bodySamples++;
        }
      }
    }

    let bestGutter = null;
    if (bodySamples >= 4) {
      const sL = Math.floor(numBins * 0.34), sR = Math.ceil(numBins * 0.66);
      let lPeak = 0, rPeak = 0;
      for (let b = 0; b < sL; b++) if (profile[b] > lPeak) lPeak = profile[b];
      for (let b = sR; b < numBins; b++) if (profile[b] > rPeak) rPeak = profile[b];
      const minPeak = Math.min(lPeak, rPeak);
      if (minPeak >= 2) {
        const vThresh = Math.max(0, Math.floor(minPeak * 0.15));
        const minGutterW = Math.max(6, pw * 0.012);
        const valleys = [];
        let inV = false, vS = 0, vSum = 0;
        for (let b = sL; b <= sR; b++) {
          if (profile[b] <= vThresh) {
            if (!inV) { inV = true; vS = b; vSum = profile[b]; } else vSum += profile[b];
          } else if (inV) { valleys.push({ s: vS, e: b - 1, sum: vSum }); inV = false; }
        }
        if (inV) valleys.push({ s: vS, e: sR, sum: vSum });
        let bestScore = -Infinity;
        for (const v of valleys) {
          const lx = v.s * binW, rx = (v.e + 1) * binW, gw = rx - lx;
          if (gw < minGutterW) continue;
          const cx = (lx + rx) / 2;
          const score = (gw / pw) * 10 - (v.sum / (v.e - v.s + 1)) * 2.5 - (Math.abs(cx - pw * 0.5) / pw) * 4;
          if (score > bestScore) { bestScore = score; bestGutter = { left: lx, right: rx, width: gw, splitX: cx }; }
        }
      }
    }

    let isDouble = false;
    let doubleTopY = -Infinity, doubleBottomY = Infinity;
    if (bestGutter) {
      const tol = Math.max(2, bestGutter.width * 0.15);
      const lNodes = [], rNodes = [];
      for (const n of colCandidates) {
        if (n.xEnd <= bestGutter.right + tol && n.xMid < bestGutter.splitX) lNodes.push(n);
        else if (n.x >= bestGutter.left - tol && n.xMid >= bestGutter.splitX) rNodes.push(n);
      }
      const lLines = groupLines(lNodes), rLines = groupLines(rNodes);
      if (lLines.length >= 2 && rLines.length >= 2) {
        let paired = 0;
        const usedR = new Set();
        const rowTol = Math.max(medH * 1.4, 12);
        for (const ll of lLines) {
          for (let j = 0; j < rLines.length; j++) {
            if (!usedR.has(j) && Math.abs(ll.y - rLines[j].y) <= rowTol) { paired++; usedR.add(j); break; }
          }
        }
        const lMinY = Math.min(...lLines.map((l) => l.minY)), lMaxY = Math.max(...lLines.map((l) => l.maxY));
        const rMinY = Math.min(...rLines.map((l) => l.minY)), rMaxY = Math.max(...rLines.map((l) => l.maxY));
        const ovY = Math.max(0, Math.min(lMaxY, rMaxY) - Math.max(lMinY, rMinY));
        const minSpan = Math.max(1, Math.min(lMaxY - lMinY, rMaxY - rMinY));
        const lMaxW = Math.max(...lLines.map((l) => l.maxX - l.minX));
        const rMaxW = Math.max(...rLines.map((l) => l.maxX - l.minX));
        if (paired >= 2 && (ovY / minSpan) >= 0.25 && lMaxW >= pw * 0.12 && rMaxW >= pw * 0.12) {
          isDouble = true;
          doubleTopY = Math.max(lMaxY, rMaxY);
          doubleBottomY = Math.min(lMinY, rMinY);
        }
      }
    }

    const toText = (ordered) => {
      const chunks = [];
      let prev = null, cur = '';
      for (const it of ordered) {
        if (!it.str) continue;
        if (!prev) cur = it.str;
        else {
          const sameCol = it.column === prev.column;
          const sameLine = sameCol && Math.abs(it._y - prev._y) <= Math.max(3, Math.min(it._h, prev._h) * 0.6) && it._x >= prev._x - 2;
          if (!sameCol) { if (cur.trim()) chunks.push(cur.trim()); chunks.push(''); cur = it.str; }
          else if (!sameLine) { if (cur.trim()) chunks.push(cur.trim()); cur = it.str; }
          else {
            const gap = it._x - (prev._x + prev._w);
            const sp = gap > Math.max(1.5, it._h * 0.18) && !/\s$/.test(cur) && !/^\s/.test(it.str);
            cur += (sp ? ' ' : '') + it.str;
          }
        }
        prev = it;
      }
      if (cur.trim()) chunks.push(cur.trim());
      return chunks.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    };

    if (!isDouble) {
      const sorted = [];
      for (const l of groupLines(nodes)) for (const n of l.nodes) sorted.push({ ...n.raw, column: 0, _x: n.x, _y: n.y, _w: n.w, _h: n.h });
      return { layout: 'single', columnCount: 1, splitX: null, items: sorted, orderedText: toText(sorted) };
    }

    const splitX = bestGutter.splitX;
    const crossTol = Math.max(2, bestGutter.width * 0.15);
    const fullTop = [], leftNodes = [], rightNodes = [], fullBottom = [];
    for (const line of groupLines(nodes)) {
      const vLine = line.nodes.filter((n) => n.hasText);
      const hasCrossing = vLine.some((n) => n.x < bestGutter.left - crossTol && n.xEnd > bestGutter.right + crossTol);
      let contAcross = false;
      if (!hasCrossing && line.minX < splitX && line.maxX > splitX) {
        let maxGap = 0;
        for (let i = 0; i < vLine.length - 1; i++) {
          if (vLine[i].xEnd <= bestGutter.right + crossTol && vLine[i + 1].x >= bestGutter.left - crossTol) {
            maxGap = Math.max(maxGap, vLine[i + 1].x - vLine[i].xEnd);
          }
        }
        if (maxGap < Math.max(bestGutter.width * 0.72, line.avgH * 1.1)) contAcross = true;
      }
      const isOuterFull = line.y > doubleTopY + lineTol || line.y < doubleBottomY - lineTol;
      if (hasCrossing || contAcross || isOuterFull) {
        const dest = line.y >= doubleBottomY ? fullTop : fullBottom;
        for (const n of line.nodes) dest.push(n);
      } else {
        for (const n of line.nodes) {
          if (n.xMid < splitX) leftNodes.push(n);
          else rightNodes.push(n);
        }
      }
    }

    const emit = (list, col) => {
      const out = [];
      for (const l of groupLines(list)) for (const n of l.nodes) out.push({ ...n.raw, column: col, _x: n.x, _y: n.y, _w: n.w, _h: n.h });
      return out;
    };
    const ordered = [...emit(fullTop, 0), ...emit(leftNodes, 1), ...emit(rightNodes, 2), ...emit(fullBottom, 0)];
    return { layout: 'double', columnCount: 2, splitX, items: ordered, orderedText: toText(ordered) };
  }

  /** 将 PDF.js TextContent 精准贴合渲染到透明 TextLayer（自动执行双栏防跨栏重排） */
  function paintTextLayer(pdfjsLib, textContent, viewport, layerEl, searchQuery = '') {
    layerEl.replaceChildren();
    const q = String(searchQuery || '').trim().toLowerCase();
    const frag = document.createDocumentFragment();
    const utilTransform = pdfjsLib?.Util?.transform;
    const baseWidth = viewport?.scale ? (viewport.width / viewport.scale) : (viewport?.width || 612);
    const layoutRes = detectColumnsAndSortItems(textContent?.items || [], baseWidth);
    layerEl.dataset.columnLayout = layoutRes.layout;
    if (layoutRes.splitX != null) layerEl.dataset.columnSplitX = String(Math.round(layoutRes.splitX));
    else delete layerEl.dataset.columnSplitX;

    for (const item of layoutRes.items) {
      const str = item?.str;
      if (!str) continue;
      const span = document.createElement('span');
      span.textContent = str;
      span.dataset.column = String(item.column ?? 0);
      const tx = utilTransform
        ? utilTransform(viewport.transform, item.transform)
        : [item.transform[0] * viewport.scale, 0, 0, -item.transform[3] * viewport.scale, item.transform[4] * viewport.scale, viewport.height - item.transform[5] * viewport.scale];
      const fontHeight = Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || 12;
      const angle = Math.atan2(tx[1], tx[0]);
      const left = tx[4];
      const top = tx[5] - fontHeight * 0.88;
      span.style.left = left.toFixed(2) + 'px';
      span.style.top = top.toFixed(2) + 'px';
      span.style.fontSize = fontHeight.toFixed(2) + 'px';
      span.style.fontFamily = 'sans-serif';
      const targetWidth = (item.width || 0) * viewport.scale;
      if (targetWidth > 0 && str.length > 0) {
        span.dataset.targetWidth = String(targetWidth);
      }
      if (Math.abs(angle) > 0.01) {
        span.style.transform = `rotate(${angle.toFixed(4)}rad)`;
      }
      if (q && str.toLowerCase().includes(q)) {
        span.classList.add('pdf-search-hit');
      }
      frag.appendChild(span);
    }
    layerEl.appendChild(frag);

    // 水平比例微调：让透明选区宽度与真实 PDF 排版宽度对齐
    for (const span of layerEl.children) {
      const tw = parseFloat(span.dataset.targetWidth || '0');
      if (!tw) continue;
      const actual = span.getBoundingClientRect().width;
      if (actual > 1) {
        const sx = tw / actual;
        if (Number.isFinite(sx) && sx > 0.35 && sx < 3.2) {
          const prev = span.style.transform ? span.style.transform + ' ' : '';
          span.style.transform = prev + `scaleX(${sx.toFixed(3)})`;
        }
      }
      delete span.dataset.targetWidth;
    }
    return layoutRes;
  }

  function mount({ path, buffer, embedded = false, quickPreview: quickPreviewOpt = false }) {
    const prefs = loadPrefs();
    const quickPreview = !embedded && !!quickPreviewOpt;
    const shell = document.createElement('div');
    shell.className = 'pdf-reader-shell' + (embedded ? ' is-embedded' : '');
    shell.classList.toggle('is-quick-preview', quickPreview);
    shell.dataset.pdfPath = path;
    shell.dataset.pdfTheme = resolveTheme(prefs.theme);

    const saved = embedded ? { index: 0, total: null, bookmarks: [] } : (window.Reader?.getPdfState?.(path) || { index: 0, total: null, bookmarks: [] });
    const pendingIdx = embedded ? null : window.Reader?.consumePendingPdfPage?.(path);
    let currentIndex = pendingIdx != null ? pendingIdx : (saved.index || 0);
    let totalPages = saved.total || 0;
    let pdfDoc = null;
    let pdfjsLib = null;
    let disposed = false;
    let outlineTree = [];
    let boxMode = false;
    const PDF_MARK_PREF_KEY = 'myide-reader-mark-pref:v1';
    const loadPdfMarkPref = () => {
      try {
        const raw = JSON.parse(localStorage.getItem(PDF_MARK_PREF_KEY) || '{}');
        return {
          style: ['highlight', 'underline', 'squiggly'].includes(raw.style) ? raw.style : 'highlight',
          color: HIGHLIGHT_COLORS.includes(raw.color) ? raw.color : 'yellow',
        };
      } catch {
        return { style: 'highlight', color: 'yellow' };
      }
    };
    const savePdfMarkPref = (style, color) => {
      try { localStorage.setItem(PDF_MARK_PREF_KEY, JSON.stringify({ style, color })); } catch {}
    };
    const initMarkPref = loadPdfMarkPref();
    let activeMarkStyle = initMarkPref.style;
    let activeMarkColor = initMarkPref.color;
    let noteFilter = 'all';
    let bookNotes = [];
    let notesVersion = null;
    let searchQuery = '';
    let searchMatches = []; // [{ pageIndex }]
    let searchCursor = -1;
    let currentScale = prefs.scale || 1.2;
    let basePageSize = { width: 612, height: 792 };
    let pdfTts = { active: false, paused: false, segments: [], segIdx: 0, pageIdx: 0, seq: 0, audio: null, audioUrl: null, fallbackUsed: false };

    const renderedPages = new Map(); // pageIndex -> { task, canvas, scale, crop }
    const pageTextCache = new Map(); // pageIndex -> string
    const pageLayoutCache = new Map(); // pageIndex -> { layout, columnCount, splitX }
    const pageMeta = new Map(); // pageIndex -> { width, height, crop }
    const slotEls = [];
    let observer = null;
    let scrollSyncTimer = null;
    let relayoutTimer = null;
    let barHideTimer = null;
    let bottomHideTimer = null;
    let lastScrollTop = 0;
    let barHovered = false;
    let scrubberHovered = false;
    let scrubberDragging = false;
    let programmaticScrollUntil = 0;
    let pendingSelection = null; // { pageIndex, text, rects, areaImage }

    // ---------- 1. 顶部工具栏 ----------
    const bar = document.createElement('div');
    bar.className = 'pdf-reader-bar';

    const mkBtn = (label, title, cls = 'pdf-btn') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = label;
      if (title) b.title = title;
      return b;
    };

    const navGroup = document.createElement('div');
    navGroup.className = 'pdf-bar-group';
    if (!embedded && window.ReadingSpace?.isActive?.() && !document.getElementById('rs-tabbar-prefix')) {
      const backShelfBtn = mkBtn('← 书架', '返回书架');
      backShelfBtn.onclick = () => window.ReadingSpace.showShelf();
      navGroup.append(backShelfBtn);
    }
    const prevBtn = mkBtn('‹', '上一页 (← / PageUp)');
    prevBtn.setAttribute('aria-label', '上一页');
    const pageInput = document.createElement('input');
    pageInput.type = 'number';
    pageInput.min = '1';
    pageInput.className = 'pdf-page-input';
    pageInput.setAttribute('aria-label', 'PDF 当前页码');
    const totalSpan = document.createElement('span');
    totalSpan.className = 'pdf-page-total';
    const nextBtn = mkBtn('›', '下一页 (→ / PageDown)');
    nextBtn.setAttribute('aria-label', '下一页');
    navGroup.append(prevBtn, pageInput, totalSpan, nextBtn);

    const sep1 = document.createElement('span'); sep1.className = 'pdf-bar-sep';

    const zoomGroup = document.createElement('div');
    zoomGroup.className = 'pdf-bar-group';
    const zoomOutBtn = mkBtn('−', '缩小 (Ctrl+滚轮)');
    const zoomVal = document.createElement('span');
    zoomVal.className = 'pdf-zoom-val';
    const zoomInBtn = mkBtn('+', '放大 (Ctrl+滚轮)');
    const fitWidthBtn = mkBtn('适宽', '适合容器宽度');
    const fitPageBtn = mkBtn('整页', '适合整页高度');
    zoomGroup.append(zoomOutBtn, zoomVal, zoomInBtn, fitWidthBtn);
    const sep2 = document.createElement('span'); sep2.className = 'pdf-bar-sep';

    const viewGroup = document.createElement('div');
    viewGroup.className = 'pdf-bar-group';
    const spreadBtn = mkBtn('双页', '切换单页 / 双页对照');
    const paginatedBtn = mkBtn('分页', '切换连续滚动 / 分页翻页模式');
    const cropBtn = mkBtn('裁白边', '自动检测并裁去页边留白');
    const themeBtn = mkBtn('护眼', '切换跟随 / 纸感 / 深色 / 原白 / 护眼绿 / 墨水屏');

    const spacer = document.createElement('span');
    spacer.className = 'pdf-bar-spacer';

    const toolGroup = document.createElement('div');
    toolGroup.className = 'pdf-bar-group';
    const boxBtn = mkBtn('框选', '框选页面中的公式、图表或表格（也可按住 Alt 拖拽）');
    const ocrPageBtn = mkBtn('OCR 本页', '对当前 PDF 页面执行本机 WinRT 离线 OCR 识别文字');
    ocrPageBtn.dataset.pdfOcrPage = '1';
    const searchBtn = mkBtn('搜索', '全文搜索 (Ctrl+F)');
    const ttsBtn = mkBtn('听书', '朗读当前 PDF 页并自动翻页');
    const parallelBtn = mkBtn('平行', '双书平行对照阅读（可并排 PDF 或 EPUB/TXT 并联动翻页）');
    const focusBtn = mkBtn('专注', '沉浸专注模式（Alt+F，自动隐藏顶栏与底栏，悬停边缘呼出）');
    const markBtn = mkBtn('书签', '为当前页添加书签');
    const noteBtn = mkBtn('批注', '打开高亮与图文笔记抽屉');
    const pinBarBtn = mkBtn('', '固定顶部工具栏', 'pdf-btn pdf-pin-btn');
    pinBarBtn.dataset.pdfPinBar = '1';
    pinBarBtn.setAttribute('aria-label', '固定工具栏');
    pinBarBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 1.5l5 5-1.6 1.1-2.2-.4-2.7 2.7.4 2.2L7.3 13.7 5 11.4 2 14.4l-.4-.4 3-3-2.3-2.3 1.6-1.1 2.2.4 2.7-2.7-.4-2.2z"/></svg>';

    const viewDetails = document.createElement('details');
    viewDetails.className = 'pdf-view-menu';
    const viewSummary = document.createElement('summary');
    viewSummary.className = 'pdf-btn';
    viewSummary.textContent = '视图 ▾';
    viewSummary.title = '排版、主题、框选、OCR、听书、平行对照与专注模式';
    const viewPop = document.createElement('div');
    viewPop.className = 'pdf-view-pop';
    viewPop.append(fitPageBtn, spreadBtn, paginatedBtn, cropBtn, themeBtn, boxBtn, ocrPageBtn, ttsBtn, parallelBtn, focusBtn, markBtn);
    viewDetails.append(viewSummary, viewPop);

    const bilingualBtn = mkBtn('双语', '开启当前页双语对照侧栏（支持缓存复用与一键存入伴读）');
    bilingualBtn.dataset.pdfBilingual = '1';
    bilingualBtn.setAttribute('aria-pressed', 'false');

    const aiDetails = document.createElement('details');
    aiDetails.className = 'pdf-ai-menu';
    const aiSummary = document.createElement('summary');
    aiSummary.className = 'pdf-btn';
    aiSummary.textContent = '✦ AI 伴读 ▾';
    aiSummary.title = 'AI 伴读模板：自定义精讲 / 总结 / 概念图 / 翻译 / 自测';
    const aiPop = document.createElement('div');
    aiPop.className = 'pdf-ai-pop';
    let promptUnsub = null;
    const refreshPdfAiPop = () => {
      if (window.ReaderPromptsUI?.populateAiPopover) {
        void window.ReaderPromptsUI.populateAiPopover(aiPop, {
          onRunTemplate: async (tpl) => {
            const text = await getPageText(currentIndex);
            const bookTitle = path.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
            const chapterTitle = `第 ${currentIndex + 1} / ${totalPages || '?'} 页`;
            void window.ReaderPromptsUI.runPromptTemplateOnCurrentBook(tpl, {
              override: {
                bookTitle,
                bookPath: path,
                chapterTitle,
                pageLabel: totalPages ? `P.${currentIndex + 1}/${totalPages}` : `P.${currentIndex + 1}`,
                pageIndex: currentIndex,
                page: currentIndex + 1,
                excerpt: text.slice(0, 6000),
              },
              excerpt: text.slice(0, 6000),
            });
          },
        });
      } else {
        aiPop.replaceChildren();
        for (const [mode, lbl] of [
          ['explain', '精讲当前页核心内容'],
          ['summary', '总结当前页要点'],
          ['diagram', '提取概念关系图 (.drawio)'],
          ['translate', '翻译当前页正文'],
          ['feynman', '出 3 道费曼自测题'],
        ]) {
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent = lbl;
          b.onclick = () => {
            aiDetails.open = false;
            void askAiOnCurrentPage(mode);
          };
          aiPop.append(b);
        }
      }
    };
    refreshPdfAiPop();
    if (window.ReaderPromptsUI?.subscribe) promptUnsub = window.ReaderPromptsUI.subscribe(() => refreshPdfAiPop());
    aiDetails.addEventListener('toggle', () => { if (aiDetails.open) refreshPdfAiPop(); });
    aiDetails.append(aiSummary, aiPop);
    if (quickPreview) {
      // 快览态把低频入口收进「视图」弹层，保留所有原有事件引用，避免顶栏在窄栏里折行占阅读空间
      const viewSep = document.createElement('div');
      viewSep.className = 'pdf-view-sep';
      viewPop.append(viewSep, noteBtn, bilingualBtn, aiDetails);
    }
    if (embedded) {
      boxBtn.hidden = true;
      ttsBtn.hidden = true;
      parallelBtn.hidden = true;
      focusBtn.hidden = true;
      markBtn.hidden = true;
      noteBtn.hidden = true;
      bilingualBtn.hidden = true;
      aiDetails.hidden = true;
      spreadBtn.hidden = true;
      fitPageBtn.hidden = true;
    }
    if (quickPreview) {
      toolGroup.append(searchBtn, viewDetails, pinBarBtn);
    } else {
      toolGroup.append(searchBtn, noteBtn, bilingualBtn, viewDetails, aiDetails, pinBarBtn);
    }

    bar.append(navGroup, sep1, zoomGroup, sep2, spacer, toolGroup);

    // ---------- 2. 悬浮全文搜索栏 ----------
    const searchBar = document.createElement('div');
    searchBar.className = 'pdf-search-bar';
    searchBar.hidden = true;
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'pdf-search-input';
    searchInput.placeholder = '全文搜索 PDF…';
    searchInput.setAttribute('aria-label', '全文搜索 PDF');
    const searchCount = document.createElement('span');
    searchCount.className = 'pdf-search-count';
    searchCount.textContent = '0/0';
    const searchPrev = mkBtn('↑', '上一处');
    const searchNext = mkBtn('↓', '下一处');
    const searchClose = mkBtn('×', '关闭搜索 (Esc)');
    searchBar.append(searchInput, searchCount, searchPrev, searchNext, searchClose);

    // ---------- 3. 主体（滚动页区 + 笔记抽屉 + 浮动划词条） ----------
    const body = document.createElement('div');
    body.className = 'pdf-body';
    const scrollEl = document.createElement('div');
    scrollEl.className = 'pdf-scroll';
    scrollEl.tabIndex = 0;
    const pagesEl = document.createElement('div');
    pagesEl.className = 'pdf-pages';
    pagesEl.innerHTML = '<div class="pdf-loading">正在加载 PDF 文档…</div>';
    scrollEl.append(pagesEl);

    const selPop = document.createElement('div');
    selPop.className = 'pdf-sel-pop';
    selPop.hidden = true;

    const noteDrawer = document.createElement('aside');
    noteDrawer.className = 'pdf-note-drawer';
    noteDrawer.hidden = true;
    noteDrawer.innerHTML =
      '<div class="pdf-note-head"><strong>PDF 高亮与笔记</strong><div style="display:flex;gap:4px"><button type="button" class="pdf-btn" data-pdf-note-export title="导出整书笔记为 Obsidian Markdown">导出 MD</button><button type="button" class="pdf-btn" data-pdf-note-close>关闭</button></div></div>' +
      '<div class="pdf-note-filters">' +
        '<button type="button" class="pdf-btn active" data-note-filter="all">全部</button>' +
        '<button type="button" class="pdf-btn" data-note-filter="highlight">高亮</button>' +
        '<button type="button" class="pdf-btn" data-note-filter="area">图摘</button>' +
        '<button type="button" class="pdf-btn" data-note-filter="note">笔记</button>' +
      '</div>' +
      '<div class="pdf-note-list"></div>' +
      '<div class="pdf-note-compose">' +
        '<textarea rows="3" placeholder="记录当前页的想法…"></textarea>' +
        '<button type="button" class="pdf-btn active pdf-note-save">保存到当前页</button>' +
      '</div>';

    // 底部阅读进度滑块 + 导航历史 + 听书（小幻阅读风格）
    const scrubberBar = document.createElement('div');
    scrubberBar.className = 'pdf-scrubber-bar';
    const footPrevBtn = mkBtn('‹', '上一页', 'reader-foot-icon');
    const histBackBtn = mkBtn('↩', '返回上一浏览位置', 'reader-foot-icon');
    histBackBtn.disabled = true;
    const histFwdBtn = mkBtn('↪', '前进到下一浏览位置', 'reader-foot-icon');
    histFwdBtn.disabled = true;
    const scrubberLabel = document.createElement('span');
    scrubberLabel.className = 'rp-scrubber-meta';
    const scrubberRange = document.createElement('input');
    scrubberRange.type = 'range';
    scrubberRange.min = '0';
    scrubberRange.max = '0';
    scrubberRange.value = '0';
    scrubberRange.className = 'rp-scrubber-range';
    scrubberRange.setAttribute('aria-label', 'PDF 阅读进度滑块');
    const scrubberEta = document.createElement('span');
    scrubberEta.className = 'rp-scrubber-meta rp-scrubber-eta';
    const footTtsBtn = embedded ? null : mkBtn('', '听书朗读当前 PDF', 'reader-foot-icon');
    if (footTtsBtn) {
      footTtsBtn.classList.add('pdf-foot-tts');
      footTtsBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 9v3a1.5 1.5 0 0 0 1.5 1.5h.5V8.5H4.5A1.5 1.5 0 0 0 3 9zm10 0v3a1.5 1.5 0 0 1-1.5 1.5H11V8.5h.5A1.5 1.5 0 0 1 13 9zM3 9V8a5 5 0 0 1 10 0v1"/></svg>';
      footTtsBtn.onclick = () => void togglePdfTts();
    }
    const footNextBtn = mkBtn('›', '下一页', 'reader-foot-icon');
    const scrubberTip = document.createElement('div');
    scrubberTip.className = 'rp-scrubber-tip';
    scrubberTip.hidden = true;
    scrubberBar.append(footPrevBtn, histBackBtn, histFwdBtn, scrubberLabel, scrubberRange, scrubberEta, ...(footTtsBtn ? [footTtsBtn] : []), footNextBtn);
    const pageHistory = [];
    let pageHistoryPos = -1;
    const syncHistoryBtns = () => {
      histBackBtn.disabled = pageHistoryPos <= 0;
      histFwdBtn.disabled = pageHistoryPos < 0 || pageHistoryPos >= pageHistory.length - 1;
    };
    const pushPageHistory = (idx) => {
      if (!Number.isSafeInteger(idx)) return;
      if (pageHistory[pageHistoryPos] === idx) { syncHistoryBtns(); return; }
      pageHistory.splice(pageHistoryPos + 1);
      pageHistory.push(idx);
      if (pageHistory.length > 50) pageHistory.shift();
      pageHistoryPos = pageHistory.length - 1;
      syncHistoryBtns();
    };
    footPrevBtn.onclick = () => gotoPage(currentIndex - (prefs.spread ? 2 : 1));
    footNextBtn.onclick = () => gotoPage(currentIndex + (prefs.spread ? 2 : 1));
    histBackBtn.onclick = () => {
      if (pageHistoryPos <= 0) return;
      pageHistoryPos--;
      syncHistoryBtns();
      gotoPage(pageHistory[pageHistoryPos], { fromHistory: true });
    };
    histFwdBtn.onclick = () => {
      if (pageHistoryPos < 0 || pageHistoryPos >= pageHistory.length - 1) return;
      pageHistoryPos++;
      syncHistoryBtns();
      gotoPage(pageHistory[pageHistoryPos], { fromHistory: true });
    };

    const hotTop = document.createElement('div');
    hotTop.className = 'rp-focus-hotspot-top';
    const hotBottom = document.createElement('div');
    hotBottom.className = 'rp-focus-hotspot-bottom';
    const isBarInputFocused = () => {
      const ae = document.activeElement;
      if (!ae || !bar.contains(ae)) return false;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return true;
      try { return ae.matches(':focus-visible'); } catch { return false; }
    };
    const canAutoHideBar = () => !prefs.pinBar && !barHovered && !viewDetails.open && !aiDetails.open && searchBar.hidden && !isBarInputFocused();
    const showFloatingBar = (autoHideMs = 1500) => {
      clearTimeout(barHideTimer);
      shell.classList.add('is-bar-visible');
      if (autoHideMs > 0) {
        barHideTimer = setTimeout(() => {
          if (canAutoHideBar()) {
            shell.classList.remove('is-bar-visible');
            shell.classList.remove('is-chrome-peek');
          }
        }, autoHideMs);
        barHideTimer?.unref?.();
      }
    };
    const hideFloatingBarNow = ({ forceBlur = false } = {}) => {
      clearTimeout(barHideTimer);
      barHideTimer = null;
      if (forceBlur) {
        const ae = document.activeElement;
        if (ae && bar.contains(ae) && !(ae === searchInput && !searchBar.hidden)) {
          try { ae.blur?.(); } catch {}
        }
      }
      if (canAutoHideBar()) {
        shell.classList.remove('is-bar-visible');
        shell.classList.remove('is-chrome-peek');
      }
    };
    bar.addEventListener('click', (e) => {
      if (e.detail > 0) {
        const btn = e.target?.closest?.('button');
        if (btn) btn.blur();
      }
    });
    scrubberBar.addEventListener('click', (e) => {
      if (e.detail > 0) {
        const btn = e.target?.closest?.('button');
        if (btn) btn.blur();
      }
    });
    hotTop.addEventListener('pointerenter', () => { shell.classList.add('is-chrome-peek'); showFloatingBar(0); });
    hotTop.addEventListener('pointerleave', () => { if (!barHovered) showFloatingBar(550); });
    bar.addEventListener('pointerenter', () => { barHovered = true; showFloatingBar(0); });
    bar.addEventListener('pointerleave', () => { barHovered = false; shell.classList.remove('is-chrome-peek'); showFloatingBar(500); });
    hotBottom.addEventListener('pointerenter', () => { clearTimeout(bottomHideTimer); shell.classList.add('is-chrome-peek-bottom'); });
    hotBottom.addEventListener('pointerleave', () => {
      clearTimeout(bottomHideTimer);
      bottomHideTimer = setTimeout(() => {
        if (!scrubberHovered && !scrubberDragging) shell.classList.remove('is-chrome-peek-bottom');
      }, 500);
      bottomHideTimer?.unref?.();
    });
    scrubberBar.addEventListener('pointerenter', () => { scrubberHovered = true; clearTimeout(bottomHideTimer); });
    scrubberBar.addEventListener('pointerleave', () => {
      scrubberHovered = false;
      clearTimeout(bottomHideTimer);
      if (!scrubberDragging) shell.classList.remove('is-chrome-peek-bottom');
    });
    viewDetails.addEventListener('toggle', () => {
      if (viewDetails.open) showFloatingBar(0);
      else {
        if (!barHovered) shell.classList.remove('is-chrome-peek');
        showFloatingBar(600);
      }
    });
    aiDetails.addEventListener('toggle', () => {
      if (aiDetails.open) showFloatingBar(0);
      else {
        if (!barHovered) shell.classList.remove('is-chrome-peek');
        showFloatingBar(600);
      }
    });
    shell.addEventListener('pointerleave', () => {
      barHovered = false;
      scrubberHovered = false;
      clearTimeout(bottomHideTimer);
      if (!scrubberDragging) shell.classList.remove('is-chrome-peek-bottom');
      if (canAutoHideBar()) {
        shell.classList.remove('is-chrome-peek');
        showFloatingBar(450);
      }
    });

    const bilingualDrawer = document.createElement('aside');
    bilingualDrawer.className = 'pdf-bilingual-drawer';
    bilingualDrawer.hidden = true;
    bilingualDrawer.innerHTML = `
      <div class="pdf-note-head">
        <strong>双语对照</strong>
        <div style="display:flex;gap:4px;align-items:center">
          <select class="pdf-bi-lang" data-pdf-bi-lang aria-label="目标语言">
            <option value="zh-CN">中</option>
            <option value="en-US">英</option>
            <option value="ja-JP">日</option>
          </select>
          <button type="button" class="pdf-btn" data-pdf-bi-save disabled title="将本页译文存入伴读 index.md">存入伴读</button>
          <button type="button" class="pdf-btn" data-pdf-bi-close>关闭</button>
        </div>
      </div>
      <div class="pdf-bi-status" data-pdf-bi-status>开启后自动翻译当前页</div>
      <div class="pdf-bi-list" data-pdf-bi-list></div>
    `;
    let pdfBiSeq = 0;
    let pdfBiReqId = '';
    let pdfBiLang = 'zh-CN';
    let pdfBiLastText = '';
    const pdfBiLangSel = bilingualDrawer.querySelector('[data-pdf-bi-lang]');
    const pdfBiStatus = bilingualDrawer.querySelector('[data-pdf-bi-status]');
    const pdfBiList = bilingualDrawer.querySelector('[data-pdf-bi-list]');
    const pdfBiSaveBtn = bilingualDrawer.querySelector('[data-pdf-bi-save]');
    const cancelPdfBilingual = () => {
      pdfBiSeq++;
      if (pdfBiReqId && window.myIDE?.reader?.translateCancel) {
        window.myIDE.reader.translateCancel(pdfBiReqId).catch(() => {});
        pdfBiReqId = '';
      }
    };
    const renderPdfBilingualPage = async () => {
      if (disposed || bilingualDrawer.hidden) return;
      cancelPdfBilingual();
      const seq = pdfBiSeq;
      pdfBiLastText = '';
      pdfBiSaveBtn.disabled = true;
      pdfBiList.replaceChildren();
      pdfBiStatus.textContent = `正在提取第 ${currentIndex + 1} 页正文…`;
      const pageText = String(await getPageText(currentIndex) || '').trim();
      if (disposed || seq !== pdfBiSeq || bilingualDrawer.hidden) return;
      if (!pageText) {
        pdfBiStatus.textContent = `第 ${currentIndex + 1} 页未检测到可翻译文本（可能为扫描图页）`;
        return;
      }
      const paras = pageText.split(/\n{2,}/).map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s.length >= 2).slice(0, 40);
      if (!paras.length) {
        pdfBiStatus.textContent = '本页无可翻译段落';
        return;
      }
      if (!window.myIDE?.reader?.translateParagraphs) {
        pdfBiStatus.textContent = '双语翻译接口不可用';
        return;
      }
      pdfBiStatus.textContent = `正在翻译第 ${currentIndex + 1} 页（${paras.length} 段）…`;
      const reqId = `pdf-bi-${Date.now()}-${seq}`;
      pdfBiReqId = reqId;
      const rCtx = window.Reader?.notesContext?.({ path });
      const trCfg = window.Translate?.getConfig?.() || null;
      let aiCfg = null;
      try {
        const rawAi = window.AiPanel?.getConfig?.();
        if (rawAi && (rawAi.baseUrl || rawAi.apiUrl) && rawAi.model) aiCfg = { ...rawAi, baseUrl: rawAi.baseUrl || rawAi.apiUrl };
      } catch {}
      try {
        const res = await window.myIDE.reader.translateParagraphs({
          bookId: rCtx?.book || '',
          filePath: path,
          workspaceRoot: rCtx?.root || '',
          targetLang: pdfBiLang,
          paragraphs: paras,
          requestId: reqId,
          config: trCfg && trCfg.baseUrl && trCfg.model ? trCfg : null,
          fallbackConfig: aiCfg,
          concurrency: 3,
        });
        if (disposed || seq !== pdfBiSeq || bilingualDrawer.hidden) return;
        if (!res?.ok) {
          pdfBiStatus.textContent = res?.error || '翻译失败';
          return;
        }
        const translatedLines = [];
        for (const item of (res.results || [])) {
          if (!item || item.skipped) continue;
          const card = document.createElement('div');
          card.className = 'pdf-bi-card';
          const srcEl = document.createElement('div');
          srcEl.className = 'pdf-bi-src';
          srcEl.textContent = item.source || '';
          const dstEl = document.createElement('div');
          dstEl.className = 'pdf-bi-dst';
          dstEl.textContent = item.translated || item.error || '';
          card.append(srcEl, dstEl);
          pdfBiList.append(card);
          if (item.translated) translatedLines.push(item.translated);
        }
        pdfBiLastText = translatedLines.join('\n\n');
        pdfBiSaveBtn.disabled = !pdfBiLastText;
        const cachedOnly = res.stats?.cached > 0 && !res.stats?.translated;
        pdfBiStatus.textContent = `第 ${currentIndex + 1} 页 · 共 ${translatedLines.length} 段${cachedOnly ? '（缓存命中）' : ''}`;
      } catch (err) {
        if (seq === pdfBiSeq) pdfBiStatus.textContent = '翻译失败：' + (err?.message || err);
      } finally {
        if (pdfBiReqId === reqId) pdfBiReqId = '';
      }
    };
    bilingualBtn.onclick = () => {
      bilingualDrawer.hidden = !bilingualDrawer.hidden;
      bilingualBtn.classList.toggle('active', !bilingualDrawer.hidden);
      bilingualBtn.setAttribute('aria-pressed', String(!bilingualDrawer.hidden));
      if (!bilingualDrawer.hidden) {
        noteDrawer.hidden = true;
        noteBtn.classList.remove('active');
        void renderPdfBilingualPage();
      } else {
        cancelPdfBilingual();
      }
    };
    bilingualDrawer.querySelector('[data-pdf-bi-close]').onclick = () => {
      bilingualDrawer.hidden = true;
      bilingualBtn.classList.remove('active');
      bilingualBtn.setAttribute('aria-pressed', 'false');
      cancelPdfBilingual();
    };
    pdfBiLangSel.onchange = () => {
      pdfBiLang = pdfBiLangSel.value;
      void renderPdfBilingualPage();
    };
    pdfBiSaveBtn.onclick = async () => {
      if (!pdfBiLastText) return;
      const ctx = window.Reader?.notesContext?.({ path });
      if (!ctx || !window.myIDE?.reader?.companionAppendExcerpt) {
        window.MI?.toast?.('请先将 PDF 放入书库工作区后再存入伴读笔记', 'err');
        return;
      }
      await window.ReadingSpace?.flushCompanionSave?.();
      const r = await window.myIDE.reader.companionAppendExcerpt(ctx.root, ctx.book, {
        note: `【第 ${currentIndex + 1} 页译文】\n\n` + pdfBiLastText,
        chapterTitle: `第 ${currentIndex + 1} 页`,
        page: currentIndex + 1,
      });
      if (r?.ok) {
        window.ReadingSpace?.notifyCompanionUpdated?.('index.md');
        window.MI?.toast?.('已将本页译文存入伴读 index.md');
      } else {
        window.MI?.toast?.(r?.error || '写入伴读失败', 'err');
      }
    };

    body.append(scrollEl, noteDrawer, bilingualDrawer, selPop);
    shell.append(hotTop, bar, searchBar, body, scrubberTip, scrubberBar, hotBottom);

    const parallel = (!embedded && window.ReaderPlus?.createParallelController) ? window.ReaderPlus.createParallelController({
      hostEl: shell,
      primaryBodyEl: body,
      getPrimaryProgress: () => ({ index: currentIndex, total: totalPages }),
      syncPrimary: ({ ratio }) => {
        if (totalPages > 1 && Number.isFinite(ratio)) gotoPage(Math.round(ratio * (totalPages - 1)));
      },
      onToggle: (opened) => {
        parallelBtn.setAttribute('aria-pressed', String(opened));
        setTimeout(() => relayoutAll(true), 80);
      },
    }) : null;

    const readingTimer = embedded ? null : setInterval(() => {
      if (!disposed && document.visibilityState !== 'hidden' && shell.isConnected) {
        window.ReaderPlus?.recordReadingTick?.(path, 15);
      }
    }, 15000);

    function syncPaginatedSlots() {
      const isPag = !!prefs.paginated;
      pagesEl.classList.toggle('is-paginated', isPag);
      if (!isPag) return;
      const showSet = new Set([currentIndex]);
      if (prefs.spread && currentIndex + 1 < totalPages) showSet.add(currentIndex + 1);
      for (let i = 0; i < slotEls.length; i++) {
        slotEls[i]?.classList.toggle('is-page-current', showSet.has(i));
      }
    }

    // ---------- 状态与布局同步 ----------
    function syncToolbar() {
      if (totalPages > 0 && currentIndex >= totalPages) currentIndex = totalPages - 1;
      if (currentIndex < 0) currentIndex = 0;
      pageInput.value = String(currentIndex + 1);
      if (totalPages > 0) pageInput.max = String(totalPages);
      totalSpan.textContent = totalPages ? '/ ' + totalPages : '';
      prevBtn.disabled = currentIndex <= 0;
      nextBtn.disabled = !totalPages || currentIndex >= totalPages - 1;
      zoomVal.textContent = Math.round(currentScale * 100) + '%';
      fitWidthBtn.setAttribute('aria-pressed', String(prefs.fitMode === 'width'));
      fitPageBtn.setAttribute('aria-pressed', String(prefs.fitMode === 'page'));
      spreadBtn.setAttribute('aria-pressed', String(!!prefs.spread));
      paginatedBtn.setAttribute('aria-pressed', String(!!prefs.paginated));
      cropBtn.setAttribute('aria-pressed', String(!!prefs.autoCrop));
      focusBtn.setAttribute('aria-pressed', String(!!prefs.focusMode));
      boxBtn.setAttribute('aria-pressed', String(boxMode));
      ttsBtn.setAttribute('aria-pressed', String(pdfTts.active));
      ttsBtn.textContent = pdfTts.active ? (pdfTts.paused ? '继续听' : '暂停听') : '听书';
      shell.classList.toggle('is-box-mode', boxMode);
      shell.classList.toggle('is-focus', !!prefs.focusMode);
      shell.classList.toggle('is-bar-pinned', !!prefs.pinBar && !prefs.focusMode);
      pinBarBtn.setAttribute('aria-pressed', String(!!prefs.pinBar));
      pinBarBtn.title = prefs.pinBar ? '取消固定顶部工具栏' : '固定顶部工具栏';
      const themeNames = { auto: '跟随', paper: '纸感', dark: '深色', light: '原白', green: '护眼绿', eink: '墨水屏' };
      themeBtn.textContent = '主题:' + (themeNames[prefs.theme] || '跟随');
      shell.dataset.pdfTheme = resolveTheme(prefs.theme);
      pagesEl.classList.toggle('is-spread', !!prefs.spread);
      syncPaginatedSlots();
      const maxIdx = Math.max(0, (totalPages || 1) - 1);
      scrubberRange.max = String(maxIdx);
      scrubberRange.value = String(Math.max(0, Math.min(maxIdx, currentIndex)));
      const pct = totalPages ? Math.round(((currentIndex + 1) / totalPages) * 100) : 0;
      scrubberLabel.textContent = totalPages ? `${currentIndex + 1} / ${totalPages} · ${pct}%` : '加载中…';
      scrubberEta.textContent = totalPages ? (window.ReaderPlus?.estimateRemainingText?.(currentIndex, totalPages, 'pdf', path) || '') : '';
    }

    function computeTargetScale() {
      const availW = Math.max(320, (scrollEl.clientWidth || 760) - 48);
      const availH = Math.max(320, (scrollEl.clientHeight || 640) - 40);
      if (prefs.fitMode === 'width') {
        const colW = prefs.spread ? Math.max(240, (availW - 16) / 2) : Math.min(availW, 1080);
        return Math.max(0.5, Math.min(2.6, colW / Math.max(100, basePageSize.width)));
      }
      if (prefs.fitMode === 'page') {
        return Math.max(0.4, Math.min(2.6, availH / Math.max(100, basePageSize.height)));
      }
      return Math.max(0.5, Math.min(3.0, prefs.scale || 1.2));
    }

    function applySlotGeometry(slot, pageIdx) {
      const meta = pageMeta.get(pageIdx) || basePageSize;
      const fullW = Math.round(meta.width * currentScale);
      const fullH = Math.round(meta.height * currentScale);
      const crop = prefs.autoCrop && meta.crop ? meta.crop : { left: 0, top: 0, right: 0, bottom: 0 };
      const visW = Math.max(80, Math.round(fullW * (1 - crop.left - crop.right)));
      const visH = Math.max(80, Math.round(fullH * (1 - crop.top - crop.bottom)));
      slot.style.width = visW + 'px';
      slot.style.height = visH + 'px';
      const inner = slot.querySelector('.pdf-page-inner');
      if (inner) {
        inner.style.width = fullW + 'px';
        inner.style.height = fullH + 'px';
        inner.style.transform = `translate(${-Math.round(fullW * crop.left)}px, ${-Math.round(fullH * crop.top)}px)`;
      }
    }

    function hideSelPop() {
      selPop.hidden = true;
      pendingSelection = null;
    }

    function showSelPopAt(clientX, clientY, mode) {
      selPop.replaceChildren();
      if (mode === 'text') {
        const latestPref = loadPdfMarkPref();
        activeMarkStyle = latestPref.style;
        activeMarkColor = latestPref.color;
        const styleGroup = document.createElement('span');
        styleGroup.className = 'rp-style-group';
        for (const [st, lbl] of [['highlight', '高亮'], ['underline', '下划'], ['squiggly', '波浪']]) {
          const sb = document.createElement('button');
          sb.type = 'button';
          sb.className = 'rp-style-btn' + (st === activeMarkStyle ? ' active' : '');
          sb.textContent = lbl;
          sb.dataset.markStyle = st;
          sb.setAttribute('aria-pressed', String(st === activeMarkStyle));
          sb.onclick = () => {
            activeMarkStyle = st;
            savePdfMarkPref(activeMarkStyle, activeMarkColor);
            styleGroup.querySelectorAll('.rp-style-btn').forEach((x) => {
              const on = x.dataset.markStyle === st;
              x.classList.toggle('active', on);
              x.setAttribute('aria-pressed', String(on));
            });
            void saveHighlightNote({ color: activeMarkColor, style: st, openDrawer: false });
          };
          styleGroup.append(sb);
        }
        selPop.append(styleGroup);
        for (const col of HIGHLIGHT_COLORS) {
          const dot = document.createElement('button');
          dot.type = 'button';
          const isCur = col === activeMarkColor;
          dot.className = 'pdf-color-dot' + (isCur ? ' active' : '');
          dot.dataset.color = col;
          dot.setAttribute('aria-pressed', String(isCur));
          dot.title = '标记（' + ({ yellow: '黄', green: '绿', blue: '蓝', pink: '粉' }[col]) + '）';
          dot.onclick = () => {
            activeMarkColor = col;
            savePdfMarkPref(activeMarkStyle, activeMarkColor);
            selPop.querySelectorAll('.pdf-color-dot').forEach((d) => {
              const on = d.dataset.color === col;
              d.classList.toggle('active', on);
              d.setAttribute('aria-pressed', String(on));
            });
            void saveHighlightNote({ color: col, style: activeMarkStyle, openDrawer: false });
          };
          selPop.append(dot);
        }
        const sep = document.createElement('span'); sep.className = 'pdf-bar-sep';
        const trAction = mkBtn('即译', '原地弹出即译与词典释义浮窗');
        trAction.onclick = () => {
          const sel = pendingSelection;
          const bRect = selPop.getBoundingClientRect();
          hideSelPop();
          if (sel?.text && window.ReaderPlus?.showInlineTranslate) {
            const rCtx = window.Reader?.notesContext?.({ path });
            window.ReaderPlus.showInlineTranslate({
              anchorEl: body,
              clientX: bRect.left + bRect.width / 2,
              clientY: bRect.bottom,
              text: sel.text,
              bookTitle: path.split(/[\\/]/).pop().replace(/\.pdf$/i, ''),
              chapterTitle: `第 ${sel.pageIndex + 1} 页`,
              bookId: rCtx?.book || '',
              filePath: path,
              workspaceRoot: rCtx?.root || '',
              onSaveNote: async (translated) => {
                pendingSelection = sel;
                await saveHighlightNote({ color: 'blue', style: 'underline', body: '【译文】\n' + translated, openDrawer: false });
                window.MI?.toast?.('已将译文存入本书笔记');
              },
              onSaveCompanion: rCtx && window.myIDE?.reader?.companionAppendExcerpt ? async (translated) => {
                await window.ReadingSpace?.flushCompanionSave?.();
                const res = await window.myIDE.reader.companionAppendExcerpt(rCtx.root, rCtx.book, {
                  quote: sel.text.slice(0, 2000),
                  note: '【译文】\n' + translated,
                  chapterTitle: `第 ${sel.pageIndex + 1} 页`,
                  page: sel.pageIndex + 1,
                });
                if (!res?.ok) throw Error(res?.error || '写入伴读笔记失败');
                window.ReadingSpace?.notifyCompanionUpdated?.('index.md');
                window.MI?.toast?.('已将译文带页码锚点存入伴读 index.md');
              } : null,
              onAskAi: () => { void askAiWithSelection(sel); },
            });
          }
        };
        const noteAction = mkBtn('记笔记', '高亮并打开笔记编辑');
        noteAction.onclick = () => { void saveHighlightNote({ color: 'yellow', style: activeMarkStyle, openDrawer: true }); };
        const compAction = mkBtn('记入伴读', '带页码回跳锚点追加到本书伴读 index.md');
        compAction.onclick = async () => {
          const sel = pendingSelection;
          hideSelPop();
          window.getSelection()?.removeAllRanges?.();
          if (!sel?.text) return;
          const ctx = window.Reader?.notesContext?.({ path });
          if (!ctx || !window.myIDE?.reader?.companionAppendExcerpt) {
            window.MI?.toast?.('请将 PDF 放入书库工作区后再写入伴读笔记', 'err');
            return;
          }
          await window.ReadingSpace?.flushCompanionSave?.();
          const res = await window.myIDE.reader.companionAppendExcerpt(ctx.root, ctx.book, {
            quote: sel.text.slice(0, 4000),
            chapterTitle: `第 ${sel.pageIndex + 1} 页`,
            page: sel.pageIndex + 1,
          });
          if (res?.ok) {
            window.ReadingSpace?.notifyCompanionUpdated?.('index.md');
            window.MI?.toast?.('已带页码锚点记入 index.md');
          } else {
            window.MI?.toast?.(res?.error || '写入伴读笔记失败', 'err');
          }
        };
        const fcAction = mkBtn('制卡', '将选中文本生成间隔复习闪卡（带页码锚点）');
        fcAction.onclick = () => {
          const sel = pendingSelection;
          hideSelPop();
          window.getSelection()?.removeAllRanges?.();
          if (!sel?.text) return;
          const ctx = window.Reader?.notesContext?.({ path });
          const uri = ctx?.book ? `kira-book://${encodeURIComponent(ctx.book)}?ch=${sel.pageIndex}&block=0&page=${sel.pageIndex + 1}` : '';
          window.ReadingSpace?.openFlashcardCreator?.({
            front: `关于「${sel.text.slice(0, 48)}${sel.text.length > 48 ? '…' : ''}」的核心要点是什么？`,
            back: sel.text,
            sourceQuote: sel.text,
            anchorUri: uri,
          });
        };
        const aiAction = mkBtn('✦ 问 AI', '携带选中文字问右侧 AI');
        aiAction.onclick = () => {
          const sel = pendingSelection;
          hideSelPop();
          if (sel) void askAiWithSelection(sel);
        };
        const copyAction = mkBtn('复制', '复制选中文字');
        copyAction.onclick = () => {
          const txt = pendingSelection?.text || '';
          hideSelPop();
          if (txt) {
            if (window.myIDE?.clip?.copy) window.myIDE.clip.copy(txt);
            else navigator.clipboard?.writeText?.(txt).catch(() => {});
          }
        };
        selPop.append(sep, trAction, noteAction, compAction, fcAction, aiAction, copyAction);
      } else if (mode === 'area') {
        const ocrAction = mkBtn('OCR 识别文字', '使用本机 WinRT 离线 OCR 提取框选区域中的文字', 'pdf-btn active');
        ocrAction.dataset.pdfAreaOcr = '1';
        ocrAction.onclick = () => {
          const sel = pendingSelection;
          hideSelPop();
          if (sel?.areaImage) void runOcrOnRegion(sel.pageIndex, sel.areaImage);
        };
        const aiAction = mkBtn('✦ 截给 AI 讲解', '把框选的公式/图表高清截图发给右侧 AI');
        aiAction.onclick = () => {
          const sel = pendingSelection;
          hideSelPop();
          if (sel) void askAiWithAreaSnip(sel);
        };
        const saveAction = mkBtn('存入图文笔记', '将框选区域保存为本书图文笔记');
        saveAction.onclick = () => { void saveAreaSnipNote(); };
        const cancelAction = mkBtn('取消', '取消框选');
        cancelAction.onclick = () => hideSelPop();
        selPop.append(ocrAction, aiAction, saveAction, cancelAction);
      }

      selPop.hidden = false;
      const bodyRect = body.getBoundingClientRect();
      const pw = selPop.offsetWidth || 260;
      const ph = selPop.offsetHeight || 34;
      const left = Math.max(8, Math.min(bodyRect.width - pw - 8, clientX - bodyRect.left - pw / 2));
      const top = Math.max(8, Math.min(bodyRect.height - ph - 8, clientY - bodyRect.top - ph - 10));
      selPop.style.left = left + 'px';
      selPop.style.top = top + 'px';
    }

    // ---------- Layer 3: 高亮与框选层渲染 ----------
    function renderPageHighlights(pageIdx) {
      const slot = slotEls[pageIdx];
      const layer = slot?.querySelector('.pdf-hl-layer');
      if (!layer) return;
      layer.replaceChildren();
      for (const n of bookNotes) {
        if (n.source?.index !== pageIdx || !Array.isArray(n.source?.rects) || !n.source.rects.length) continue;
        const isArea = !!n.source.areaImage;
        const col = HIGHLIGHT_COLORS.includes(n.color) ? n.color : 'yellow';
        const stCls = !isArea && ['highlight', 'underline', 'squiggly'].includes(n.style) ? ' hl-style-' + n.style : '';
        for (const r of n.source.rects) {
          const box = document.createElement('div');
          box.className = 'pdf-hl-rect ' + (isArea ? 'is-area' : 'hl-' + col + stCls);
          box.dataset.noteId = n.id;
          box.style.left = (r.x * 100) + '%';
          box.style.top = (r.y * 100) + '%';
          box.style.width = (r.w * 100) + '%';
          box.style.height = (r.h * 100) + '%';
          box.title = (n.body || n.quote || n.title || '查看笔记').slice(0, 120);
          box.onclick = (e) => {
            e.stopPropagation();
            noteDrawer.hidden = false;
            renderNotesDrawer(n.id);
          };
          layer.appendChild(box);
        }
      }
    }

    function renderAllHighlights() {
      for (let i = 0; i < slotEls.length; i++) renderPageHighlights(i);
    }

    // ---------- Layer 1 + 2: 虚拟滚动单页渲染 ----------
    function trimDistantPages(centerIdx) {
      if (renderedPages.size <= 14) return;
      for (const [idx, entry] of renderedPages) {
        if (Math.abs(idx - centerIdx) <= 7) continue;
        try { entry.task?.cancel?.(); } catch {}
        const slot = slotEls[idx];
        if (slot) {
          const inner = slot.querySelector('.pdf-page-inner');
          const c = inner?.querySelector('canvas');
          if (c) { c.width = 0; c.height = 0; c.remove(); }
          inner?.querySelector('.pdf-text-layer')?.replaceChildren();
          const ph = slot.querySelector('.pdf-page-placeholder');
          if (ph) ph.hidden = false;
        }
        renderedPages.delete(idx);
        if (observer && slot) observer.observe(slot);
      }
    }

    async function renderPage(pageIdx, force = false) {
      if (disposed || !pdfDoc || pageIdx < 0 || pageIdx >= totalPages) return;
      const existing = renderedPages.get(pageIdx);
      if (!force && existing && existing.scale === currentScale && existing.cropOn === !!prefs.autoCrop) return;
      if (existing?.task) {
        try { existing.task.cancel(); } catch {}
      }

      const slot = slotEls[pageIdx];
      if (!slot) return;
      const inner = slot.querySelector('.pdf-page-inner');
      const textLayer = inner.querySelector('.pdf-text-layer');
      const ph = slot.querySelector('.pdf-page-placeholder');

      const record = { task: null, scale: currentScale, cropOn: !!prefs.autoCrop };
      renderedPages.set(pageIdx, record);

      try {
        const page = await pdfDoc.getPage(pageIdx + 1);
        if (disposed || renderedPages.get(pageIdx) !== record) return;
        const baseVp = page.getViewport({ scale: 1 });
        const meta = pageMeta.get(pageIdx) || { width: baseVp.width, height: baseVp.height, crop: null };
        meta.width = baseVp.width;
        meta.height = baseVp.height;
        pageMeta.set(pageIdx, meta);

        const viewport = page.getViewport({ scale: currentScale });
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        let canvas = inner.querySelector('.pdf-page-canvas');
        if (!canvas) {
          canvas = document.createElement('canvas');
          canvas.className = 'pdf-page-canvas';
          inner.prepend(canvas);
        }
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = Math.round(viewport.width) + 'px';
        canvas.style.height = Math.round(viewport.height) + 'px';

        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const task = page.render({ canvasContext: ctx, viewport });
        record.task = task;
        await task.promise;
        if (disposed || renderedPages.get(pageIdx) !== record) return;

        if (prefs.autoCrop && !meta.crop) {
          meta.crop = detectInkCrop(canvas);
        }
        applySlotGeometry(slot, pageIdx);
        if (ph) ph.hidden = true;

        // Layer 2: 透明对齐文字层（双栏自动防跨栏重排）
        const textContent = await page.getTextContent();
        if (disposed || renderedPages.get(pageIdx) !== record) return;
        const layoutRes = paintTextLayer(pdfjsLib, textContent, viewport, textLayer, searchQuery);
        pageLayoutCache.set(pageIdx, { layout: layoutRes.layout, columnCount: layoutRes.columnCount, splitX: layoutRes.splitX });
        const fallbackPlain = (textContent.items || []).map((it) => it.str + (it.hasEOL ? '\n' : '')).join('');
        pageTextCache.set(pageIdx, layoutRes.orderedText || fallbackPlain);
        const badgeEl = slot.querySelector('.pdf-page-badge');
        if (badgeEl) {
          badgeEl.textContent = layoutRes.layout === 'double'
            ? `${pageIdx + 1} / ${totalPages} · 双栏防跨栏`
            : `${pageIdx + 1} / ${totalPages}`;
          badgeEl.classList.toggle('is-double-col', layoutRes.layout === 'double');
        }
        renderPageHighlights(pageIdx);
        trimDistantPages(currentIndex);
      } catch (err) {
        if (err?.name !== 'RenderingCancelledException' && !disposed) {
          if (ph) { ph.hidden = false; ph.textContent = `第 ${pageIdx + 1} 页渲染失败`; }
        }
      }
    }

    function bindBoxSelection(slot, pageIdx) {
      const boxLayer = slot.querySelector('.pdf-box-layer');
      const inner = slot.querySelector('.pdf-page-inner');
      let start = null;
      let marquee = null;

      const onDown = (e) => {
        if (e.button !== 0) return;
        if (!boxMode && !e.altKey) return;
        e.preventDefault();
        e.stopPropagation();
        hideSelPop();
        const rect = inner.getBoundingClientRect();
        start = {
          x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
          y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
          rect,
        };
        marquee = document.createElement('div');
        marquee.className = 'pdf-box-marquee';
        boxLayer.appendChild(marquee);
        boxLayer.style.display = 'block';
        try { boxLayer.setPointerCapture?.(e.pointerId); } catch {}
      };

      const onMove = (e) => {
        if (!start || !marquee) return;
        const cx = Math.max(0, Math.min(start.rect.width, e.clientX - start.rect.left));
        const cy = Math.max(0, Math.min(start.rect.height, e.clientY - start.rect.top));
        const left = Math.min(start.x, cx);
        const top = Math.min(start.y, cy);
        const w = Math.abs(cx - start.x);
        const h = Math.abs(cy - start.y);
        marquee.style.left = left + 'px';
        marquee.style.top = top + 'px';
        marquee.style.width = w + 'px';
        marquee.style.height = h + 'px';
      };

      const onUp = (e) => {
        if (!start) return;
        const s = start;
        start = null;
        if (marquee) { marquee.remove(); marquee = null; }
        if (!boxMode) boxLayer.style.display = '';
        const cx = Math.max(0, Math.min(s.rect.width, e.clientX - s.rect.left));
        const cy = Math.max(0, Math.min(s.rect.height, e.clientY - s.rect.top));
        const left = Math.min(s.x, cx);
        const top = Math.min(s.y, cy);
        const w = Math.abs(cx - s.x);
        const h = Math.abs(cy - s.y);
        if (w < 16 || h < 16 || !s.rect.width || !s.rect.height) return;

        const normRect = {
          x: Math.round((left / s.rect.width) * 10000) / 10000,
          y: Math.round((top / s.rect.height) * 10000) / 10000,
          w: Math.round((w / s.rect.width) * 10000) / 10000,
          h: Math.round((h / s.rect.height) * 10000) / 10000,
        };
        const canvas = inner.querySelector('.pdf-page-canvas');
        const areaImage = cropCanvasRegion(canvas, normRect);
        if (!areaImage) {
          window.MI?.toast?.('请等待当前页渲染完成后再框选', 'err');
          return;
        }
        pendingSelection = { pageIndex: pageIdx, text: '', rects: [normRect], areaImage };
        showSelPopAt(e.clientX, e.clientY, 'area');
      };

      slot.addEventListener('pointerdown', (e) => {
        if (e.altKey && !boxMode && e.button === 0) onDown(e);
      });
      boxLayer.addEventListener('pointerdown', onDown);
      boxLayer.addEventListener('pointermove', onMove);
      boxLayer.addEventListener('pointerup', onUp);
      boxLayer.addEventListener('pointercancel', onUp);
    }

    function cropCanvasRegion(canvas, normRect) {
      if (!canvas || !canvas.width || !canvas.height) return '';
      const sx = Math.max(0, Math.floor(normRect.x * canvas.width));
      const sy = Math.max(0, Math.floor(normRect.y * canvas.height));
      const sw = Math.max(1, Math.min(canvas.width - sx, Math.ceil(normRect.w * canvas.width)));
      const sh = Math.max(1, Math.min(canvas.height - sy, Math.ceil(normRect.h * canvas.height)));
      const maxDim = 960;
      const ratio = Math.min(1, maxDim / Math.max(sw, sh));
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(sw * ratio));
      out.height = Math.max(1, Math.round(sh * ratio));
      const ctx = out.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
      let url = out.toDataURL('image/png');
      if (url.length > 420000) url = out.toDataURL('image/jpeg', 0.86);
      return url;
    }

    function buildPageSlots() {
      pagesEl.replaceChildren();
      slotEls.length = 0;
      renderedPages.clear();
      observer?.disconnect();

      observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = Number(entry.target.dataset.page);
            void renderPage(idx);
          }
        }
      }, { root: scrollEl, rootMargin: '700px 0px' });

      const frag = document.createDocumentFragment();
      for (let i = 0; i < totalPages; i++) {
        const slot = document.createElement('div');
        slot.className = 'pdf-page-slot';
        slot.dataset.page = String(i);
        slot.innerHTML =
          '<div class="pdf-page-inner">' +
            '<div class="pdf-text-layer"></div>' +
            '<div class="pdf-hl-layer"></div>' +
            '<div class="pdf-box-layer"></div>' +
          '</div>' +
          `<div class="pdf-page-placeholder">第 ${i + 1} 页</div>` +
          `<div class="pdf-page-badge">${i + 1} / ${totalPages}</div>`;
        applySlotGeometry(slot, i);
        bindBoxSelection(slot, i);
        slotEls.push(slot);
        frag.appendChild(slot);
        observer.observe(slot);
      }
      pagesEl.appendChild(frag);
    }

    function relayoutAll(preservePage = true) {
      if (!totalPages) return;
      const keepIdx = currentIndex;
      currentScale = computeTargetScale();
      syncToolbar();
      renderedPages.forEach((entry) => { try { entry.task?.cancel?.(); } catch {} });
      renderedPages.clear();
      for (let i = 0; i < slotEls.length; i++) {
        applySlotGeometry(slotEls[i], i);
        observer?.observe(slotEls[i]);
      }
      if (preservePage && slotEls[keepIdx]) {
        slotEls[keepIdx].scrollIntoView?.({ block: 'start' });
      }
      for (let d = -1; d <= 2; d++) void renderPage(keepIdx + d, true);
    }

    function detectVisiblePage() {
      if (!slotEls.length) return currentIndex;
      const vpTop = scrollEl.getBoundingClientRect().top + 56;
      let best = currentIndex;
      for (let i = 0; i < slotEls.length; i++) {
        const r = slotEls[i].getBoundingClientRect();
        if (r.bottom > vpTop) { best = i; break; }
        best = i;
      }
      return best;
    }

    function gotoPage(nextIdx, { flashNoteId = '', fromHistory = false } = {}) {
      const target = Math.max(0, Math.min(Math.max(0, totalPages - 1), Number.isSafeInteger(nextIdx) ? nextIdx : (parseInt(nextIdx, 10) || 0)));
      currentIndex = target;
      if (!fromHistory) pushPageHistory(target);
      syncToolbar();
      const slot = slotEls[target];
      if (slot) {
        programmaticScrollUntil = Date.now() + 250;
        if (!prefs.paginated) slot.scrollIntoView?.({ block: 'start' });
        else scrollEl.scrollTop = 0;
        void renderPage(target);
        if (target + 1 < totalPages) void renderPage(target + 1);
      }
      if (!embedded) {
        window.Reader?.syncPdfProgress?.(path, currentIndex, totalPages || null);
        window.Outline?.followPdfPage?.(path, currentIndex, totalPages || 0);
        window.ReadingSpace?.notifyLocationChanged?.({
          bookPath: path,
          bookTitle: path.split(/[\\/]/).pop().replace(/\.pdf$/i, ''),
          chapterTitle: `第 ${currentIndex + 1} 页`,
          pageLabel: totalPages ? `P.${currentIndex + 1}/${totalPages}` : `P.${currentIndex + 1}`,
          pageIndex: currentIndex,
          page: currentIndex + 1,
        });
      }
      if (!bilingualDrawer.hidden) void renderPdfBilingualPage();
      parallel?.notifyPrimaryProgress?.({ index: currentIndex, total: totalPages });
      if (flashNoteId && slot) {
        setTimeout(() => {
          const hit = slot.querySelector(`.pdf-hl-rect[data-note-id="${flashNoteId}"]`);
          if (hit) {
            hit.classList.add('flash');
            hit.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
            setTimeout(() => hit.classList.remove('flash'), 1600);
          }
        }, 120);
      }
    }

    // ---------- 批注与笔记持久化（接通现有 ReaderNotes 书库存储） ----------
    async function loadPdfNotes() {
      const ctx = window.Reader?.notesContext?.({ path });
      if (!ctx || !window.myIDE?.reader?.notesRead) {
        bookNotes = [];
        notesVersion = null;
        return;
      }
      const res = await window.myIDE.reader.notesRead(ctx.root, ctx.book);
      if (res?.ok) {
        bookNotes = Array.isArray(res.notes) ? res.notes : [];
        notesVersion = res.version;
        renderAllHighlights();
        if (!noteDrawer.hidden) renderNotesDrawer();
      }
    }

    async function persistPdfNotes(nextNotes) {
      const ctx = window.Reader?.notesContext?.({ path });
      if (!ctx || !window.myIDE?.reader?.notesRead || !window.myIDE?.reader?.notesSave) {
        window.MI?.toast?.('请将 PDF 放入书库工作区后再保存高亮和笔记', 'err');
        return false;
      }
      const latest = await window.myIDE.reader.notesRead(ctx.root, ctx.book);
      if (!latest?.ok) {
        window.MI?.toast?.(latest?.error || '读取笔记失败', 'err');
        return false;
      }
      const saveRes = await window.myIDE.reader.notesSave(ctx.root, ctx.book, nextNotes, latest.version);
      if (!saveRes?.ok) {
        window.MI?.toast?.(saveRes?.error || '保存笔记失败', 'err');
        return false;
      }
      bookNotes = nextNotes;
      notesVersion = saveRes.version;
      window.Reader?.invalidateAllNotesCache?.();
      renderAllHighlights();
      renderNotesDrawer();
      window.ReadingSpace?.refreshOutline?.();
      return true;
    }

    async function saveHighlightNote({ color = 'yellow', style = 'highlight', body = '', openDrawer = false } = {}) {
      const sel = pendingSelection;
      hideSelPop();
      window.getSelection()?.removeAllRanges?.();
      if (!sel || !sel.text) return;
      const ctx = window.Reader?.notesContext?.({ path });
      if (!ctx) {
        window.MI?.toast?.('请将 PDF 放入书库工作区后再保存高亮', 'err');
        return;
      }
      const note = {
        id: window.crypto?.randomUUID ? window.crypto.randomUUID() : 'hl-' + Date.now(),
        kind: 'excerpt',
        color,
        style,
        title: `第 ${sel.pageIndex + 1} 页摘录`,
        body: String(body || '').slice(0, 10000),
        quote: sel.text.slice(0, 4000),
        source: {
          index: sel.pageIndex,
          version: ctx.version || 'pdf-v1',
          chapterTitle: `第 ${sel.pageIndex + 1} 页`,
          anchor: { block: 0, fraction: sel.rects?.[0]?.y || 0 },
          rects: sel.rects || [],
        },
        created: Date.now(),
        updated: Date.now(),
      };
      const ok = await persistPdfNotes([note, ...bookNotes]);
      if (ok && window.Reader?.getAutoSyncCompanion?.() && window.myIDE?.reader?.companionAppendExcerpt) {
        Promise.resolve(window.ReadingSpace?.flushCompanionSave?.()).then(() =>
          window.myIDE.reader.companionAppendExcerpt(ctx.root, ctx.book, {
            quote: sel.text.slice(0, 4000),
            note: String(body || '').trim(),
            chapterTitle: `第 ${sel.pageIndex + 1} 页`,
            page: sel.pageIndex + 1,
          })
        ).then((r) => { if (r?.ok) window.ReadingSpace?.refreshCompanion?.('index.md'); }).catch(() => {});
      }
      if (ok && openDrawer) {
        noteDrawer.hidden = false;
        renderNotesDrawer(note.id);
        noteDrawer.querySelector('textarea')?.focus();
      }
    }

    async function saveAreaSnipNote() {
      const sel = pendingSelection;
      hideSelPop();
      if (!sel || !sel.areaImage) return;
      const ctx = window.Reader?.notesContext?.({ path });
      if (!ctx) {
        window.MI?.toast?.('请将 PDF 放入书库工作区后再保存图文笔记', 'err');
        return;
      }
      const note = {
        id: window.crypto?.randomUUID ? window.crypto.randomUUID() : 'area-' + Date.now(),
        kind: 'note',
        color: 'blue',
        title: `第 ${sel.pageIndex + 1} 页图摘`,
        body: '区域图摘（点击可回跳原页位置）',
        quote: '',
        source: {
          index: sel.pageIndex,
          version: ctx.version || 'pdf-v1',
          chapterTitle: `第 ${sel.pageIndex + 1} 页`,
          anchor: { block: 0, fraction: sel.rects?.[0]?.y || 0 },
          rects: sel.rects || [],
          areaImage: sel.areaImage,
        },
        created: Date.now(),
        updated: Date.now(),
      };
      const ok = await persistPdfNotes([note, ...bookNotes]);
      if (ok) {
        noteDrawer.hidden = false;
        renderNotesDrawer(note.id);
      }
    }

    function renderNotesDrawer(focusId = '') {
      const listEl = noteDrawer.querySelector('.pdf-note-list');
      listEl.replaceChildren();
      const ctx = window.Reader?.notesContext?.({ path });
      if (!ctx) {
        listEl.innerHTML = '<div class="pdf-note-empty">请将 PDF 放入书库工作区，即可保存多色高亮、图摘与页内笔记。</div>';
        return;
      }
      const filtered = bookNotes.filter((n) => {
        if (noteFilter === 'highlight') return n.kind === 'excerpt' && !n.source?.areaImage;
        if (noteFilter === 'area') return !!n.source?.areaImage;
        if (noteFilter === 'note') return n.kind !== 'excerpt' && !n.source?.areaImage;
        return true;
      });
      if (!filtered.length) {
        listEl.innerHTML = '<div class="pdf-note-empty">暂无记录。<br>划选正文可多色高亮，点击顶部「框选」或按住 Alt 拖选公式/图表可存图摘。</div>';
        return;
      }
      for (const n of filtered) {
        const card = document.createElement('div');
        const col = HIGHLIGHT_COLORS.includes(n.color) ? n.color : 'blue';
        card.className = 'pdf-note-item hl-' + col;
        if (n.id === focusId) card.style.outline = '1.5px solid var(--accent)';

        const meta = document.createElement('div');
        meta.className = 'pdf-note-meta';
        meta.innerHTML = `<span>${n.source?.chapterTitle || ('第 ' + ((n.source?.index || 0) + 1) + ' 页')}</span><span>${n.source?.areaImage ? '图摘' : n.kind === 'excerpt' ? '高亮' : '笔记'}</span>`;
        card.append(meta);

        if (n.source?.areaImage) {
          const img = document.createElement('img');
          img.className = 'pdf-note-thumb';
          img.src = n.source.areaImage;
          img.alt = n.title || '图摘';
          card.append(img);
        }
        if (n.quote) {
          const q = document.createElement('blockquote');
          q.className = 'pdf-note-quote';
          q.textContent = n.quote;
          card.append(q);
        }
        if (n.body) {
          const p = document.createElement('p');
          p.className = 'pdf-note-body';
          p.textContent = n.body;
          card.append(p);
        }

        const acts = document.createElement('div');
        acts.className = 'pdf-note-acts';
        const jumpBtn = mkBtn('回到原文', '跳至该页并闪烁定位');
        jumpBtn.onclick = () => gotoPage(n.source?.index || 0, { flashNoteId: n.id });
        const askBtn = mkBtn('问 AI', '发给右侧 AI 解析');
        askBtn.onclick = () => {
          if (n.source?.areaImage) {
            void askAiWithAreaSnip({ pageIndex: n.source.index || 0, areaImage: n.source.areaImage });
          } else {
            void askAiWithSelection({ pageIndex: n.source?.index || 0, text: n.quote || n.body || '' });
          }
        };
        const cardBtn = mkBtn('制卡', '将此条批注转为间隔复习闪卡');
        cardBtn.onclick = () => {
          const ctxNow = window.Reader?.notesContext?.({ path });
          const pgIdx = n.source?.index || 0;
          const uri = ctxNow?.book ? `kira-book://${encodeURIComponent(ctxNow.book)}?ch=${pgIdx}&block=0&page=${pgIdx + 1}` : '';
          window.ReadingSpace?.openFlashcardCreator?.({
            front: n.title || ((n.quote || n.body || '').slice(0, 60) + ' 的核心含义是什么？'),
            back: n.body || n.quote || '',
            sourceQuote: n.quote || '',
            anchorUri: uri,
          });
        };
        const delBtn = mkBtn('删除', '删除此条记录');
        delBtn.onclick = async () => {
          const next = bookNotes.filter((item) => item.id !== n.id);
          await persistPdfNotes(next);
        };
        acts.append(jumpBtn, askBtn, cardBtn, delBtn);
        card.append(acts);
        listEl.append(card);
      }
    }

    // ---------- 文本提取与 AI 伴读联动（DSH / Antigravity CLI / Codex 共用） ----------
    async function getPageText(pageIdx = currentIndex) {
      if (pageTextCache.has(pageIdx)) return pageTextCache.get(pageIdx);
      if (!pdfDoc || pageIdx < 0 || pageIdx >= totalPages) return '';
      try {
        const page = await pdfDoc.getPage(pageIdx + 1);
        const tc = await page.getTextContent();
        const text = (tc.items || []).map((it) => it.str + (it.hasEOL ? '\n' : '')).join('');
        pageTextCache.set(pageIdx, text);
        return text;
      } catch {
        return '';
      }
    }

    async function askAiOnCurrentPage(mode = 'explain') {
      const text = await getPageText(currentIndex);
      const bookTitle = path.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
      const chapterTitle = `第 ${currentIndex + 1} / ${totalPages || '?'} 页`;
      const prompts = {
        explain: `请结合《${bookTitle}》${chapterTitle} 的原文内容，用通俗易懂的方式精讲核心观点与关键推导。`,
        summary: `请为《${bookTitle}》${chapterTitle} 做结构化要点总结（核心结论、关键术语、可复用知识）。`,
        diagram: `请基于《${bookTitle}》${chapterTitle} 的结构或流程，生成一份可直接导入编辑的 \`.drawio\` XML 概念关系图。`,
        translate: `请将《${bookTitle}》${chapterTitle} 的核心段落精准翻译为流畅自然的简体中文，并解释关键术语。`,
        feynman: `请围绕《${bookTitle}》${chapterTitle} 设计 3 道由浅入深的费曼自测题（先出题并附参考要点）。`,
      };
      return window.AiPanel?.askWithReaderContext?.({
        prompt: prompts[mode] || prompts.explain,
        bookTitle,
        chapterTitle,
        excerpt: text.slice(0, 6000),
        bookPath: path,
        autoSend: true,
      }) || false;
    }

    async function askAiWithSelection({ pageIndex, text }) {
      const bookTitle = path.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
      const chapterTitle = `第 ${pageIndex + 1} 页`;
      return window.AiPanel?.askWithReaderContext?.({
        prompt: `请结合上下文深入解析《${bookTitle}》${chapterTitle} 中我选中的这段内容：\n\n「${String(text || '').slice(0, 1200)}」`,
        bookTitle,
        chapterTitle,
        excerpt: text,
        bookPath: path,
        autoSend: true,
      }) || false;
    }

    async function askAiWithAreaSnip({ pageIndex, areaImage }) {
      const bookTitle = path.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
      const chapterTitle = `第 ${pageIndex + 1} 页（区域框选）`;
      const surrounding = await getPageText(pageIndex);
      return window.AiPanel?.askWithReaderContext?.({
        prompt: `我框选了《${bookTitle}》第 ${pageIndex + 1} 页中的一处公式/图表区域（见附图），请结合本页文字帮我详细讲解它的含义与原理。`,
        bookTitle,
        chapterTitle,
        excerpt: surrounding.slice(0, 3000),
        imageDataUrl: areaImage,
        bookPath: path,
        autoSend: true,
      }) || false;
    }

    // ---------- 全文搜索（Ctrl+F） ----------
    async function runSearch(query) {
      searchQuery = String(query || '').trim();
      searchMatches = [];
      searchCursor = -1;
      if (!searchQuery || !pdfDoc) {
        searchCount.textContent = '0/0';
        for (const [idx] of renderedPages) void renderPage(idx, true);
        return;
      }
      const lower = searchQuery.toLowerCase();
      for (let i = 0; i < totalPages; i++) {
        if (disposed) return;
        const txt = await getPageText(i);
        if (txt.toLowerCase().includes(lower)) searchMatches.push({ pageIndex: i });
      }
      if (!searchMatches.length) {
        searchCount.textContent = '0/0';
        return;
      }
      jumpSearchMatch(0);
    }

    function jumpSearchMatch(nextPos) {
      if (!searchMatches.length) return;
      searchCursor = (nextPos + searchMatches.length) % searchMatches.length;
      searchCount.textContent = `${searchCursor + 1}/${searchMatches.length}`;
      const targetPage = searchMatches[searchCursor].pageIndex;
      gotoPage(targetPage);
      void renderPage(targetPage, true).then(() => {
        const hit = slotEls[targetPage]?.querySelector('.pdf-search-hit');
        if (hit) {
          shell.querySelectorAll('.pdf-search-hit.current').forEach((n) => n.classList.remove('current'));
          hit.classList.add('current');
          hit.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        }
      });
    }

    // ---------- 离线 WinRT OCR 轻弹窗 ----------
    let ocrModalEl = null;
    function closeOcrModal() {
      if (ocrModalEl) { ocrModalEl.remove(); ocrModalEl = null; }
    }

    async function runOcrOnRegion(pageIdx, areaImage) {
      closeOcrModal();
      const modal = document.createElement('div');
      modal.className = 'pdf-ocr-modal';
      modal.dataset.pdfOcrModal = '1';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-label', '离线 OCR 识别结果');
      modal.innerHTML =
        `<div class="pdf-ocr-head">` +
          `<strong>离线 OCR 识别 · 第 ${pageIdx + 1} 页</strong>` +
          `<span class="pdf-ocr-badge" data-ocr-badge>正在识别…</span>` +
          `<button type="button" class="pdf-btn" data-ocr-close aria-label="关闭">×</button>` +
        `</div>` +
        `<div class="pdf-ocr-body">` +
          `<div class="pdf-ocr-loading" data-ocr-loading>正在调用本机 Windows 离线 OCR 引擎识别文字…</div>` +
          `<textarea class="pdf-ocr-text" data-ocr-text rows="6" hidden></textarea>` +
          `<div class="pdf-ocr-fallback" data-ocr-fallback hidden></div>` +
        `</div>` +
        `<div class="pdf-ocr-foot" data-ocr-foot hidden></div>`;
      modal.querySelector('[data-ocr-close]').onclick = closeOcrModal;
      shell.append(modal);
      ocrModalEl = modal;

      if (!window.myIDE?.reader?.pdfOcr) {
        modal.querySelector('[data-ocr-loading]').hidden = true;
        modal.querySelector('[data-ocr-badge]').textContent = '不可用';
        const fb = modal.querySelector('[data-ocr-fallback]');
        fb.hidden = false;
        fb.textContent = '当前环境未挂载离线 OCR 接口，建议直接将框选截图发送给 AI 视觉识别。';
        const foot = modal.querySelector('[data-ocr-foot]');
        foot.hidden = false;
        const aiBtn = mkBtn('✦ 改用 AI 视觉识别', '将截图发给 AI 解析', 'pdf-btn active');
        aiBtn.onclick = () => { closeOcrModal(); void askAiWithAreaSnip({ pageIndex: pageIdx, areaImage }); };
        foot.append(aiBtn);
        return { ok: false, error: 'OCR IPC 不可用' };
      }

      const res = await window.myIDE.reader.pdfOcr({ imageDataUrl: areaImage, lang: 'zh-Hans-CN' });
      if (disposed || ocrModalEl !== modal) return res;
      modal.querySelector('[data-ocr-loading]').hidden = true;
      const badge = modal.querySelector('[data-ocr-badge]');
      const ta = modal.querySelector('[data-ocr-text]');
      const fb = modal.querySelector('[data-ocr-fallback]');
      const foot = modal.querySelector('[data-ocr-foot]');
      foot.hidden = false;

      if (res?.ok) {
        badge.textContent = res.detectedLang ? `WinRT · ${res.detectedLang}` : 'WinRT 离线完成';
        badge.classList.add('is-ok');
        ta.hidden = false;
        ta.value = res.text || '';
        const copyBtn = mkBtn('复制文字', '复制识别结果到剪贴板', 'pdf-btn');
        copyBtn.dataset.ocrCopy = '1';
        copyBtn.onclick = () => {
          const val = ta.value.trim();
          if (!val) return;
          if (window.myIDE?.clip?.copy) window.myIDE.clip.copy(val);
          else navigator.clipboard?.writeText?.(val).catch(() => {});
          window.MI?.toast?.('已复制 OCR 识别文字');
        };
        const compBtn = mkBtn('记入伴读 index.md', '带页码锚点追加到伴读主笔记', 'pdf-btn active');
        compBtn.dataset.ocrCompanion = '1';
        compBtn.onclick = async () => {
          const val = ta.value.trim();
          if (!val) return;
          const ctx = window.Reader?.notesContext?.({ path });
          if (!ctx || !window.myIDE?.reader?.companionAppendExcerpt) {
            window.MI?.toast?.('请将 PDF 放入书库工作区后再写入伴读笔记', 'err');
            return;
          }
          await window.ReadingSpace?.flushCompanionSave?.();
          const r = await window.myIDE.reader.companionAppendExcerpt(ctx.root, ctx.book, {
            quote: val.slice(0, 4000),
            note: '【离线 OCR 摘录】',
            chapterTitle: `第 ${pageIdx + 1} 页`,
            page: pageIdx + 1,
          });
          if (r?.ok) {
            closeOcrModal();
            window.ReadingSpace?.notifyCompanionUpdated?.('index.md');
            window.MI?.toast?.('已将 OCR 摘录记入伴读 index.md');
          } else {
            window.MI?.toast?.(r?.error || '写入伴读失败', 'err');
          }
        };
        const cardBtn = mkBtn('制卡', '用识别文字一键生成闪卡', 'pdf-btn');
        cardBtn.onclick = () => {
          const val = ta.value.trim();
          if (!val) return;
          const ctx = window.Reader?.notesContext?.({ path });
          const uri = ctx?.book ? `kira-book://${encodeURIComponent(ctx.book)}?ch=${pageIdx}&block=0&page=${pageIdx + 1}` : '';
          closeOcrModal();
          window.ReadingSpace?.openFlashcardCreator?.({
            front: `关于第 ${pageIdx + 1} 页 OCR 片段的核心要点是什么？`,
            back: val,
            sourceQuote: val,
            anchorUri: uri,
          });
        };
        const aiBtn = mkBtn('✦ 问 AI 解析', '把识别文字发给右侧 AI 精讲', 'pdf-btn');
        aiBtn.dataset.ocrAskAi = '1';
        aiBtn.onclick = () => {
          const val = ta.value.trim();
          closeOcrModal();
          if (val) void askAiWithSelection({ pageIndex: pageIdx, text: val });
          else void askAiWithAreaSnip({ pageIndex: pageIdx, areaImage });
        };
        foot.append(copyBtn, compBtn, cardBtn, aiBtn);
      } else {
        badge.textContent = '需回退 AI';
        badge.classList.add('is-warn');
        fb.hidden = false;
        fb.textContent = `${res?.error || '离线 OCR 识别失败'}。${res?.fallbackHint || '建议直接截给 AI 视觉识别。'}`;
        const aiBtn = mkBtn('✦ 改用 AI 视觉识别', '将框选截图发给 AI 解析', 'pdf-btn active');
        aiBtn.onclick = () => { closeOcrModal(); void askAiWithAreaSnip({ pageIndex: pageIdx, areaImage }); };
        foot.append(aiBtn);
      }
      return res;
    }

    async function renderPageThumbnail(pageIdx, canvasEl, targetWidth = 112) {
      if (disposed || !pdfDoc || !canvasEl || pageIdx < 0 || pageIdx >= totalPages) return false;
      try {
        const page = await pdfDoc.getPage(pageIdx + 1);
        if (disposed || !canvasEl.isConnected) return false;
        const vp1 = page.getViewport({ scale: 1 });
        const scale = Math.max(0.12, Math.min(0.6, targetWidth / Math.max(1, vp1.width)));
        const vp = page.getViewport({ scale });
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvasEl.width = Math.max(1, Math.floor(vp.width * dpr));
        canvasEl.height = Math.max(1, Math.floor(vp.height * dpr));
        canvasEl.style.width = Math.round(vp.width) + 'px';
        canvasEl.style.height = Math.round(vp.height) + 'px';
        const ctx = canvasEl.getContext('2d', { alpha: false });
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        return true;
      } catch {
        return false;
      }
    }

    // ---------- PDF TTS 朗读听书（Edge-TTS 自然语音优先 + 系统语音兜底 + 当前句高亮跟随） ----------
    function clearPdfTtsHighlight() {
      shell.querySelectorAll('.pdf-tts-active').forEach((el) => el.classList.remove('pdf-tts-active'));
    }
    function highlightPdfTtsSegment(pageIdx, segText) {
      clearPdfTtsHighlight();
      const slot = slotEls[pageIdx];
      const layer = slot?.querySelector('.pdf-text-layer');
      if (!layer || !segText) return;
      const needle = segText.replace(/\s+/g, '').slice(0, 18).toLowerCase();
      if (!needle) return;
      const spans = [...layer.children];
      let firstHit = null;
      for (const sp of spans) {
        const st = (sp.textContent || '').replace(/\s+/g, '').toLowerCase();
        if (st && (needle.includes(st) || st.includes(needle.slice(0, Math.min(8, needle.length))))) {
          sp.classList.add('pdf-tts-active');
          if (!firstHit) firstHit = sp;
        }
      }
      if (firstHit) firstHit.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    }
    function disposePdfTtsAudio() {
      if (pdfTts.audio) {
        try { pdfTts.audio.pause(); pdfTts.audio.onended = null; pdfTts.audio.onerror = null; pdfTts.audio.src = ''; } catch {}
        pdfTts.audio = null;
      }
      if (pdfTts.audioUrl) { try { URL.revokeObjectURL(pdfTts.audioUrl); } catch {} pdfTts.audioUrl = null; }
    }
    function syncPdfTtsStatusBar() {
      const barEl = document.getElementById('sb-tts');
      if (!barEl) return;
      barEl.hidden = !pdfTts.active;
      if (!pdfTts.active) return;
      const titleEl = document.getElementById('sb-tts-title');
      const bookTitle = path.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
      if (titleEl) titleEl.textContent = (pdfTts.paused ? '已暂停：' : '正在朗读：') + `《${bookTitle}》 · P${pdfTts.pageIdx + 1}/${totalPages || '?'}`;
      const toggleBtn = document.getElementById('sb-tts-toggle');
      if (toggleBtn) toggleBtn.onclick = () => void togglePdfTts();
      const stopBtn = document.getElementById('sb-tts-stop');
      if (stopBtn) stopBtn.onclick = () => stopPdfTts();
    }

    function stopPdfTts() {
      pdfTts.seq++;
      pdfTts.active = false;
      pdfTts.paused = false;
      pdfTts.segments = [];
      disposePdfTtsAudio();
      clearPdfTtsHighlight();
      try { window.speechSynthesis?.cancel?.(); } catch {}
      syncPdfTtsStatusBar();
      syncToolbar();
    }

    async function speakPdfPage(pageIdx, seq) {
      if (disposed || !pdfTts.active || pdfTts.seq !== seq) return;
      if (pageIdx >= totalPages) { stopPdfTts(); return; }
      pdfTts.pageIdx = pageIdx;
      if (pageIdx !== currentIndex) gotoPage(pageIdx);
      const raw = (await getPageText(pageIdx)).replace(/\s+/g, ' ').trim();
      if (disposed || !pdfTts.active || pdfTts.seq !== seq) return;
      const segs = raw ? raw.split(/(?<=[。！？.!?;；])\s*/).map((s) => s.trim()).filter(Boolean) : [];
      if (!segs.length) {
        if (pageIdx + 1 < totalPages) void speakPdfPage(pageIdx + 1, seq);
        else { window.MI?.toast?.('当前页无可朗读文字（可能为纯扫描图，可点击「OCR 本页」）', 'err'); stopPdfTts(); }
        return;
      }
      pdfTts.segments = segs;
      pdfTts.segIdx = 0;
      syncPdfTtsStatusBar();
      const playSystem = (text) => {
        if (typeof window.speechSynthesis === 'undefined' || typeof window.SpeechSynthesisUtterance !== 'function') {
          stopPdfTts();
          return;
        }
        const utter = new window.SpeechSynthesisUtterance(text);
        utter.rate = window.Reader?.getTtsRate?.() || 1;
        utter.onend = () => {
          if (disposed || !pdfTts.active || pdfTts.paused || pdfTts.seq !== seq) return;
          pdfTts.segIdx++;
          void playNext();
        };
        utter.onerror = () => { if (pdfTts.seq === seq) stopPdfTts(); };
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utter);
      };
      const playNext = async () => {
        if (disposed || !pdfTts.active || pdfTts.paused || pdfTts.seq !== seq) return;
        if (pdfTts.segIdx >= pdfTts.segments.length) {
          void speakPdfPage(pageIdx + 1, seq);
          return;
        }
        const segText = pdfTts.segments[pdfTts.segIdx];
        highlightPdfTtsSegment(pageIdx, segText);
        disposePdfTtsAudio();
        const useEdge = (window.Reader?.getTtsEngine?.() !== 'system') && !pdfTts.fallbackUsed && typeof window.myIDE?.reader?.edgeTtsSynthesize === 'function';
        if (useEdge) {
          try {
            const res = await window.myIDE.reader.edgeTtsSynthesize({
              text: segText,
              voice: window.Reader?.getTtsVoice?.() || 'zh-CN-XiaoxiaoNeural',
              rate: window.Reader?.getTtsRate?.() || 1,
            });
            if (disposed || !pdfTts.active || pdfTts.paused || pdfTts.seq !== seq) return;
            if (res?.ok && res.audioBase64) {
              const bin = atob(res.audioBase64);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              const url = URL.createObjectURL(new Blob([bytes], { type: res.mimeType || 'audio/mpeg' }));
              pdfTts.audioUrl = url;
              const audio = new Audio(url);
              pdfTts.audio = audio;
              audio.onended = () => {
                if (disposed || !pdfTts.active || pdfTts.paused || pdfTts.seq !== seq) return;
                disposePdfTtsAudio();
                pdfTts.segIdx++;
                void playNext();
              };
              audio.onerror = () => {
                if (pdfTts.seq !== seq) return;
                disposePdfTtsAudio();
                pdfTts.fallbackUsed = true;
                playSystem(segText);
              };
              await audio.play();
              return;
            }
            pdfTts.fallbackUsed = true;
          } catch {
            pdfTts.fallbackUsed = true;
          }
        }
        playSystem(segText);
      };
      void playNext();
    }

    async function togglePdfTts() {
      const hasAnyTts = typeof window.myIDE?.reader?.edgeTtsSynthesize === 'function'
        || (typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance === 'function');
      if (!hasAnyTts) {
        window.MI?.toast?.('当前环境不支持语音朗读', 'err');
        return;
      }
      if (pdfTts.active) {
        if (pdfTts.paused) {
          pdfTts.paused = false;
          if (pdfTts.audio) { try { await pdfTts.audio.play(); } catch {} }
          else { try { window.speechSynthesis.resume(); } catch {} }
        } else {
          pdfTts.paused = true;
          if (pdfTts.audio) { try { pdfTts.audio.pause(); } catch {} }
          else { try { window.speechSynthesis.pause(); } catch {} }
        }
        syncPdfTtsStatusBar();
        syncToolbar();
        return;
      }
      try { window.Reader?.stopTts?.(); } catch {}
      pdfTts.active = true;
      pdfTts.paused = false;
      pdfTts.fallbackUsed = false;
      const seq = ++pdfTts.seq;
      syncToolbar();
      await speakPdfPage(currentIndex, seq);
    }

    // ---------- 事件绑定 ----------
    prevBtn.onclick = () => gotoPage(currentIndex - (prefs.spread ? 2 : 1));
    nextBtn.onclick = () => gotoPage(currentIndex + (prefs.spread ? 2 : 1));
    pageInput.onchange = () => { gotoPage((parseInt(pageInput.value, 10) || 1) - 1); pageInput.blur(); };
    pageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { gotoPage((parseInt(pageInput.value, 10) || 1) - 1); pageInput.blur(); }
    });

    scrubberRange.addEventListener('input', () => {
      if (!totalPages) return;
      const idx = Math.max(0, Math.min(totalPages - 1, Number(scrubberRange.value) || 0));
      const pct = Math.round(((idx + 1) / totalPages) * 100);
      scrubberTip.textContent = `第 ${idx + 1} / ${totalPages} 页 (${pct}%)`;
      scrubberTip.hidden = false;
    });
    scrubberRange.addEventListener('change', () => {
      scrubberTip.hidden = true;
      scrubberDragging = false;
      shell.classList.remove('is-scrubber-dragging');
      gotoPage(Number(scrubberRange.value) || 0);
    });
    scrubberRange.addEventListener('pointerdown', () => {
      scrubberDragging = true;
      shell.classList.add('is-scrubber-dragging');
    });
    const endScrubberDrag = () => {
      scrubberDragging = false;
      shell.classList.remove('is-scrubber-dragging');
    };
    scrubberRange.addEventListener('pointerup', endScrubberDrag);
    scrubberRange.addEventListener('blur', endScrubberDrag);

    zoomOutBtn.onclick = () => {
      prefs.fitMode = 'custom';
      prefs.scale = Math.max(0.5, Number((currentScale - 0.15).toFixed(2)));
      savePrefs(prefs);
      relayoutAll();
    };
    zoomInBtn.onclick = () => {
      prefs.fitMode = 'custom';
      prefs.scale = Math.min(3.0, Number((currentScale + 0.15).toFixed(2)));
      savePrefs(prefs);
      relayoutAll();
    };
    fitWidthBtn.onclick = () => {
      prefs.fitMode = 'width';
      savePrefs(prefs);
      relayoutAll();
    };
    fitPageBtn.onclick = () => {
      prefs.fitMode = 'page';
      savePrefs(prefs);
      relayoutAll();
    };
    spreadBtn.onclick = () => {
      prefs.spread = !prefs.spread;
      savePrefs(prefs);
      relayoutAll();
    };
    paginatedBtn.onclick = () => {
      prefs.paginated = !prefs.paginated;
      savePrefs(prefs);
      syncToolbar();
      if (prefs.paginated) {
        void renderPage(currentIndex);
        if (prefs.spread && currentIndex + 1 < totalPages) void renderPage(currentIndex + 1);
      }
    };
    cropBtn.onclick = () => {
      prefs.autoCrop = !prefs.autoCrop;
      savePrefs(prefs);
      relayoutAll();
    };
    themeBtn.onclick = () => {
      const order = ['auto', 'paper', 'dark', 'light', 'green', 'eink'];
      prefs.theme = order[(order.indexOf(prefs.theme) + 1) % order.length];
      savePrefs(prefs);
      syncToolbar();
    };
    ttsBtn.onclick = () => { void togglePdfTts(); };
    parallelBtn.onclick = () => { parallel?.toggle(); };
    focusBtn.onclick = () => {
      prefs.focusMode = !prefs.focusMode;
      savePrefs(prefs);
      syncToolbar();
    };
    pinBarBtn.onclick = () => {
      prefs.pinBar = !prefs.pinBar;
      savePrefs(prefs);
      syncToolbar();
    };
    boxBtn.onclick = () => {
      boxMode = !boxMode;
      hideSelPop();
      syncToolbar();
    };
    ocrPageBtn.onclick = async () => {
      viewDetails.open = false;
      await renderPage(currentIndex);
      const canvas = slotEls[currentIndex]?.querySelector('.pdf-page-canvas');
      const img = cropCanvasRegion(canvas, { x: 0, y: 0, w: 1, h: 1 });
      if (!img) { window.MI?.toast?.('请等待当前页渲染完成后再执行 OCR', 'err'); return; }
      void runOcrOnRegion(currentIndex, img);
    };
    searchBtn.onclick = () => {
      searchBar.hidden = !searchBar.hidden;
      if (!searchBar.hidden) { showFloatingBar(0); searchInput.focus(); searchInput.select(); }
    };
    searchClose.onclick = () => {
      searchBar.hidden = true;
      searchInput.value = '';
      void runSearch('');
      showFloatingBar(1200);
    };
    let searchDebounce = null;
    searchInput.addEventListener('input', () => {
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => { void runSearch(searchInput.value); }, 180);
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); jumpSearchMatch(searchCursor + (e.shiftKey ? -1 : 1)); }
      else if (e.key === 'Escape') { e.preventDefault(); searchClose.click(); }
    });
    searchPrev.onclick = () => jumpSearchMatch(searchCursor - 1);
    searchNext.onclick = () => jumpSearchMatch(searchCursor + 1);

    markBtn.onclick = () => {
      try { window.Reader?.addPdfBookmark?.(path, currentIndex); }
      catch (err) { window.MI?.toast?.(err.message, 'err'); }
    };
    noteBtn.onclick = () => {
      noteDrawer.hidden = !noteDrawer.hidden;
      if (!noteDrawer.hidden) void loadPdfNotes();
    };
    noteDrawer.querySelector('[data-pdf-note-close]').onclick = () => { noteDrawer.hidden = true; };
    noteDrawer.querySelector('[data-pdf-note-export]').onclick = () => {
      const bookTitle = path.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
      void window.ReaderPlus?.exportNotesMarkdown?.({ title: bookTitle, format: 'PDF' }, bookNotes);
    };
    noteDrawer.querySelectorAll('[data-note-filter]').forEach((b) => {
      b.onclick = () => {
        noteFilter = b.dataset.noteFilter;
        noteDrawer.querySelectorAll('[data-note-filter]').forEach((x) => x.classList.toggle('active', x === b));
        renderNotesDrawer();
      };
    });
    noteDrawer.querySelector('.pdf-note-save').onclick = async () => {
      const ta = noteDrawer.querySelector('textarea');
      const text = ta.value.trim();
      if (!text) return;
      const ctx = window.Reader?.notesContext?.({ path });
      if (!ctx) { window.MI?.toast?.('请将 PDF 放入书库工作区后再保存笔记', 'err'); return; }
      const note = {
        id: window.crypto?.randomUUID ? window.crypto.randomUUID() : 'n-' + Date.now(),
        kind: 'note',
        title: `第 ${currentIndex + 1} 页笔记`,
        body: text.slice(0, 10000),
        quote: '',
        source: { index: currentIndex, version: ctx.version || 'pdf-v1', chapterTitle: `第 ${currentIndex + 1} 页`, anchor: { block: 0, fraction: 0 } },
        created: Date.now(),
        updated: Date.now(),
      };
      if (await persistPdfNotes([note, ...bookNotes])) ta.value = '';
    };

    // 点击正文立即收起浮栏与未钉住的底边进度条
    scrollEl.addEventListener('pointerdown', () => {
      barHovered = false;
      hideFloatingBarNow({ forceBlur: true });
      if (!scrubberDragging) shell.classList.remove('is-chrome-peek-bottom');
    });

    // 真实滚动监听：自动更新当前页码与阅读进度
    scrollEl.addEventListener('scroll', () => {
      hideSelPop();
      if (prefs.paginated) return;
      const st = scrollEl.scrollTop;
      const delta = st - lastScrollTop;
      lastScrollTop = st;
      if (delta > 12 && st > 24) hideFloatingBarNow({ forceBlur: true });
      else if (Date.now() >= programmaticScrollUntil && (delta < -36 || (st <= 4 && delta < 0))) showFloatingBar(1400);
      clearTimeout(scrollSyncTimer);
      scrollSyncTimer = setTimeout(() => {
        const vis = detectVisiblePage();
        if (vis !== currentIndex) {
          currentIndex = vis;
          syncToolbar();
          if (!embedded) {
            window.Reader?.syncPdfProgress?.(path, currentIndex, totalPages || null);
            window.Outline?.followPdfPage?.(path, currentIndex, totalPages || 0);
            window.ReadingSpace?.notifyLocationChanged?.({
              bookPath: path,
              bookTitle: path.split(/[\\/]/).pop().replace(/\.pdf$/i, ''),
              chapterTitle: `第 ${currentIndex + 1} 页`,
              pageLabel: totalPages ? `P.${currentIndex + 1}/${totalPages}` : `P.${currentIndex + 1}`,
              pageIndex: currentIndex,
              page: currentIndex + 1,
            });
          }
          if (!bilingualDrawer.hidden) void renderPdfBilingualPage();
          parallel?.notifyPrimaryProgress?.({ index: currentIndex, total: totalPages });
        }
      }, 120);
    }, { passive: true });

    // Ctrl + 滚轮缩放；分页模式下滚轮触底/触顶顺滑翻页
    let pagWheelTs = 0;
    scrollEl.addEventListener('wheel', (e) => {
      if (e.ctrlKey) {
        e.preventDefault();
        prefs.fitMode = 'custom';
        prefs.scale = Math.max(0.5, Math.min(3.0, Number((currentScale + (e.deltaY < 0 ? 0.12 : -0.12)).toFixed(2))));
        savePrefs(prefs);
        relayoutAll();
        return;
      }
      if (prefs.paginated && Math.abs(e.deltaY) >= 16) {
        const atTop = scrollEl.scrollTop <= 2;
        const atBot = scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 2;
        if ((e.deltaY > 0 && atBot) || (e.deltaY < 0 && atTop)) {
          e.preventDefault();
          const now = Date.now();
          if (now - pagWheelTs > 180) {
            pagWheelTs = now;
            gotoPage(currentIndex + (e.deltaY > 0 ? (prefs.spread ? 2 : 1) : -(prefs.spread ? 2 : 1)));
          }
        }
      }
    }, { passive: false });

    // 划词弹出高亮/笔记/AI 浮条
    scrollEl.addEventListener('mouseup', (e) => {
      if (boxMode || e.altKey) return;
      setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) { hideSelPop(); return; }
        const text = sel.toString().replace(/\s+/g, ' ').trim();
        if (!text) { hideSelPop(); return; }
        const range = sel.getRangeAt(0);
        const anchorNode = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
        const slot = anchorNode?.closest?.('.pdf-page-slot');
        if (!slot || !shell.contains(slot)) { hideSelPop(); return; }
        const inner = slot.querySelector('.pdf-page-inner');
        const pageIndex = Number(slot.dataset.page);
        const rects = normalizeSelectionRects(range, inner);
        const r = range.getBoundingClientRect();
        pendingSelection = { pageIndex, text, rects, areaImage: '' };
        showSelPopAt(r.left + r.width / 2, r.top, 'text');
      }, 10);
    });

    shell.addEventListener('pointerdown', (e) => {
      if (!selPop.hidden && !selPop.contains(e.target)) hideSelPop();
      if (aiDetails.open && !aiDetails.contains(e.target)) aiDetails.open = false;
      if (viewDetails.open && !viewDetails.contains(e.target)) viewDetails.open = false;
    });

    shell.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        e.stopPropagation();
        searchBar.hidden = false;
        showFloatingBar(0);
        searchInput.focus();
        searchInput.select();
      } else if (e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        prefs.focusMode = !prefs.focusMode;
        savePrefs(prefs);
        syncToolbar();
      } else if ((e.key === 'ArrowRight' || e.key === 'PageDown') && !e.target.closest('input,textarea,select')) {
        if (prefs.paginated) { e.preventDefault(); gotoPage(currentIndex + (prefs.spread ? 2 : 1)); }
      } else if ((e.key === 'ArrowLeft' || e.key === 'PageUp') && !e.target.closest('input,textarea,select')) {
        if (prefs.paginated) { e.preventDefault(); gotoPage(currentIndex - (prefs.spread ? 2 : 1)); }
      } else if (e.key === 'Escape') {
        if (!selPop.hidden) hideSelPop();
        else if (boxMode) { boxMode = false; syncToolbar(); }
        else if (!searchBar.hidden) searchClose.click();
      }
    });

    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      if (disposed || prefs.fitMode === 'custom' || !totalPages) return;
      clearTimeout(relayoutTimer);
      relayoutTimer = setTimeout(() => relayoutAll(true), 160);
    }) : null;
    ro?.observe(scrollEl);

    // 公开句柄（供 Reader / Outline / AiWorkbench 调用）
    shell.__pdfGoto = (idx) => gotoPage(idx);
    shell.__pdfApi = {
      gotoPage,
      getCurrentPage: () => currentIndex,
      getTotalPages: () => totalPages,
      getOutline: () => outlineTree,
      getPageText,
      search: runSearch,
      setSpread: (v) => { prefs.spread = !!v; savePrefs(prefs); relayoutAll(); },
      setPaginated: (v) => { prefs.paginated = !!v; savePrefs(prefs); syncToolbar(); },
      setFocusMode: (v) => { prefs.focusMode = !!v; savePrefs(prefs); syncToolbar(); },
      setAutoCrop: (v) => { prefs.autoCrop = !!v; savePrefs(prefs); relayoutAll(); },
      setTheme: (th) => { prefs.theme = th; savePrefs(prefs); syncToolbar(); },
      setPinBar: (v) => { prefs.pinBar = !!v; savePrefs(prefs); syncToolbar(); },
      isQuickPreview: () => quickPreview,
      toggleParallel: (p) => parallel?.toggle(p),
      toggleTts: () => togglePdfTts(),
      renderPageThumbnail,
      runOcrOnRegion,
      getPageLayout: (idx = currentIndex) => pageLayoutCache.get(idx) || null,
    };

    let loadingTask = null;
    let rangeTransport = null;

    shell.previewDispose = () => {
      disposed = true;
      closeOcrModal();
      cancelPdfBilingual();
      promptUnsub?.();
      stopPdfTts();
      clearInterval(readingTimer);
      parallel?.dispose?.();
      clearTimeout(scrollSyncTimer);
      clearTimeout(relayoutTimer);
      clearTimeout(searchDebounce);
      clearTimeout(barHideTimer);
      clearTimeout(bottomHideTimer);
      observer?.disconnect();
      ro?.disconnect();
      renderedPages.forEach((entry) => { try { entry.task?.cancel?.(); } catch {} });
      renderedPages.clear();
      try { rangeTransport?.abort?.(); } catch {}
      rangeTransport = null;
      try { loadingTask?.destroy?.(); } catch {}
      loadingTask = null;
      try { pdfDoc?.destroy?.(); } catch {}
      pdfDoc = null;
    };

    const showLoadError = (msg) => {
      if (disposed) return;
      const errDiv = document.createElement('div');
      errDiv.className = 'pdf-loading';
      errDiv.textContent = `PDF 加载失败：${String(msg || '未知错误')}`;
      pagesEl.replaceChildren(errDiv);
    };

    // ---------- 异步初始化 PDF.js ----------
    syncToolbar();
    showFloatingBar(1600);
    (async () => {
      try {
        pdfjsLib = window.pdfjsLib || await window.VendorLoader.load('pdfjs');
        if (disposed) return;
        if (pdfjsLib.GlobalWorkerOptions) {
          pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.mjs';
        }
        const cMapOpts = {
          cMapUrl: 'vendor/pdfjs/cmaps/',
          cMapPacked: true,
        };
        let docParams = null;

        if (buffer) {
          docParams = { data: new Uint8Array(buffer), ...cMapOpts };
        } else if (!String(path || '').startsWith('remote://') && window.myIDE?.fs?.readRange && window.myIDE?.fs?.fileSize && pdfjsLib.PDFDataRangeTransport) {
          const stat = await window.myIDE.fs.fileSize(path);
          if (disposed) return;
          if (!stat?.ok) throw Error(stat?.error || '无法读取 PDF 文件信息');
          if (!stat.size || stat.size <= 0) throw Error('PDF 文件为空');

          if (stat.size <= 16 * 1024 * 1024 && window.myIDE?.fs?.readBuffer) {
            const r = await window.myIDE.fs.readBuffer(path);
            if (disposed) return;
            if (r?.error) throw Error(r.error);
            if (r?.buffer) docParams = { data: new Uint8Array(r.buffer), ...cMapOpts };
          }
          if (!docParams) {
            const mb = (stat.size / 1048576).toFixed(1);
            const loadingHint = pagesEl.querySelector('.pdf-loading');
            if (loadingHint) loadingHint.textContent = `正在按需加载大体积 PDF（${mb} MB）…`;

            class LocalRangeTransport extends pdfjsLib.PDFDataRangeTransport {
              constructor(totalLength) {
                super(totalLength, null);
                this._aborted = false;
              }
              requestDataRange(begin, end) {
                if (this._aborted || disposed) return;
                const len = Math.max(0, end - begin);
                Promise.resolve().then(() => window.myIDE.fs.readRange(path, begin, len)).then((res) => {
                  if (this._aborted || disposed) return;
                  if (res && res.buffer) {
                    this.onDataRange(begin, new Uint8Array(res.buffer));
                  } else {
                    this._aborted = true;
                    try { loadingTask?.destroy?.(); } catch {}
                    showLoadError(res?.error || '读取 PDF 分片失败');
                  }
                }).catch((e) => {
                  if (this._aborted || disposed) return;
                  this._aborted = true;
                  try { loadingTask?.destroy?.(); } catch {}
                  showLoadError(e?.message || e);
                });
              }
              abort() {
                this._aborted = true;
              }
            }
            rangeTransport = new LocalRangeTransport(stat.size);
            docParams = {
              range: rangeTransport,
              length: stat.size,
              rangeChunkSize: 256 * 1024,
              disableAutoFetch: true,
              disableStream: true,
              disableRange: false,
              ...cMapOpts,
            };
          }
        } else if (window.myIDE?.fs?.readBuffer) {
          const r = await window.myIDE.fs.readBuffer(path);
          if (disposed) return;
          if (r?.error) throw Error(r.error);
          if (r?.tooLarge) throw Error(`文件过大（${Math.round((r.size || 0) / 1048576)} MB），请重启应用以启用大文件分片读取`);
          if (!r?.buffer) throw Error('无法读取 PDF 文件内容');
          docParams = { data: new Uint8Array(r.buffer), ...cMapOpts };
        } else {
          throw Error('无法读取 PDF 文件内容');
        }

        loadingTask = pdfjsLib.getDocument(docParams);
        pdfDoc = await loadingTask.promise;
        if (disposed) { try { pdfDoc.destroy(); } catch {} return; }

        totalPages = pdfDoc.numPages || 0;
        if (totalPages > 0) {
          const firstPage = await pdfDoc.getPage(1);
          const vp1 = firstPage.getViewport({ scale: 1 });
          basePageSize = { width: vp1.width || 612, height: vp1.height || 792 };
        }
        currentScale = computeTargetScale();
        syncToolbar();
        buildPageSlots();
        await loadPdfNotes();

        // 提取原生 PDF 目录树并同步到左侧大纲栏（嵌入式对照窗格不覆盖主书大纲）
        if (!embedded) {
          try {
            const rawOutline = await pdfDoc.getOutline();
            if (!disposed && rawOutline?.length) {
              outlineTree = await resolvePdfOutline(pdfDoc, rawOutline);
              window.Reader?.setPdfOutline?.(path, outlineTree);
            }
          } catch {}
          window.Reader?.syncPdfProgress?.(path, currentIndex, totalPages);
          window.Outline?.refreshPdf?.(path);
        }
        if (currentIndex > 0 && slotEls[currentIndex]) {
          slotEls[currentIndex].scrollIntoView?.({ block: 'start' });
        }
        void renderPage(currentIndex);
        if (currentIndex + 1 < totalPages) void renderPage(currentIndex + 1);
      } catch (err) {
        showLoadError(err?.message || err);
      }
    })();

    return shell;
  }

  return {
    mount,
    detectInkCrop,
    detectColumnsAndSortItems,
    resolvePdfOutline,
    normalizeSelectionRects,
    HIGHLIGHT_COLORS,
  };
})();
