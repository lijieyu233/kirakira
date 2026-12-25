window.DrawioEditor = (() => {
  const origin = 'https://embed.diagrams.net';
  const url = origin + '/?embed=1&proto=json&lang=zh&spin=1&lockdown=1&plugins=0' +
    '&suppressNewWindows=1&noExitBtn=1&saveAndExit=0&modified=unsavedChanges&keepmodified=1';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const MIN_ZOOM = 0.15;
  const MAX_ZOOM = 4;

  const NAMED_COLORS = {
    white: '#ffffff',
    black: '#000000',
    red: '#ef4444',
    green: '#22c55e',
    blue: '#3b82f6',
    yellow: '#eab308',
    orange: '#f97316',
    purple: '#a855f7',
    pink: '#ec4899',
    gray: '#6b7280',
    grey: '#6b7280',
    lightgray: '#d1d5db',
    lightgrey: '#d1d5db',
    darkgray: '#374151',
    darkgrey: '#374151',
    cyan: '#06b6d4',
    magenta: '#d946ef',
    navy: '#1e3a8a',
    teal: '#14b8a6',
    silver: '#cbd5e1',
    gold: '#f59e0b',
    transparent: 'none',
  };

  function isDiagram(xml) {
    if (typeof xml !== 'string' || !xml.trim()) return false;
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const root = doc.documentElement;
    if (!root || doc.doctype || doc.querySelector('parsererror')) return false;
    const childTag = { mxfile: 'diagram', mxGraphModel: 'root' }[root.tagName];
    return Array.from(root.children).some((child) => child.tagName === childTag);
  }

  function parseStyle(styleStr) {
    const map = new Map();
    const flags = new Set();
    if (!styleStr) return { map, flags };
    const normalized = String(styleStr).replace(/;base64,/g, ',');
    for (const rawPart of normalized.split(';')) {
      const part = rawPart.trim();
      if (!part) continue;
      const eq = part.indexOf('=');
      if (eq < 0) {
        flags.add(part);
      } else {
        const key = part.slice(0, eq).trim();
        const val = part.slice(eq + 1).trim();
        if (key) map.set(key, val);
      }
    }
    return { map, flags };
  }

  function normalizeColor(raw) {
    if (raw == null) return null;
    const str = String(raw).trim();
    if (!str || /^default$/i.test(str)) return null;
    if (/^(none|transparent)$/i.test(str)) return 'none';
    const lower = str.toLowerCase();
    if (NAMED_COLORS[lower]) return NAMED_COLORS[lower];
    if (/^#[0-9a-f]{3}$/i.test(str)) {
      return '#' + str.slice(1).split('').map((c) => c + c).join('').toLowerCase();
    }
    if (/^#[0-9a-f]{6}$/i.test(str)) return str.toLowerCase();
    if (/^#[0-9a-f]{8}$/i.test(str)) return str.slice(0, 7).toLowerCase();
    const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(str);
    if (rgb) {
      const toHex = (n) => Math.max(0, Math.min(255, Number(n) || 0)).toString(16).padStart(2, '0');
      return '#' + toHex(rgb[1]) + toHex(rgb[2]) + toHex(rgb[3]);
    }
    return null;
  }

  function colorLuminance(hex) {
    if (!hex || hex === 'none' || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }

  function decodeHtmlEntities(text) {
    return String(text || '')
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
        const cp = parseInt(hex, 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
      })
      .replace(/&#(\d+);/g, (_, dec) => {
        const cp = parseInt(dec, 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
      })
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&(apos|#39);/gi, "'")
      .replace(/&amp;/gi, '&');
  }

  function extractPlainLines(rawValue, isHtml) {
    if (rawValue == null) return [];
    let text = String(rawValue);
    if (!text) return [];
    if (isHtml || /<[a-z!/][^>]*>/i.test(text)) {
      text = text
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(?:div|p|li|tr|h[1-6]|blockquote)\s*>/gi, '\n')
        .replace(/<[^>]+>/g, '');
    }
    text = decodeHtmlEntities(text).replace(/\r\n?/g, '\n');
    const lines = text.split('\n').map((line) => line.replace(/\s+$/g, ''));
    while (lines.length && !lines[0].trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return lines;
  }

  function estimateCharWidth(ch, fontSize) {
    const code = ch.charCodeAt(0);
    if (code <= 0x007f) {
      if (ch === ' ') return fontSize * 0.32;
      if (/[ilI1.,;:'|!]/.test(ch)) return fontSize * 0.36;
      if (/[mwMW@]/.test(ch)) return fontSize * 0.82;
      return fontSize * 0.56;
    }
    return fontSize * 1.0;
  }

  function estimateTextWidth(text, fontSize) {
    let w = 0;
    for (const ch of String(text || '')) w += estimateCharWidth(ch, fontSize);
    return w;
  }

  function wrapLines(lines, maxWidth, fontSize) {
    if (!lines.length || !Number.isFinite(maxWidth) || maxWidth <= fontSize * 1.5) return lines;
    const out = [];
    for (const rawLine of lines) {
      if (!rawLine) {
        out.push('');
        continue;
      }
      if (estimateTextWidth(rawLine, fontSize) <= maxWidth) {
        out.push(rawLine);
        continue;
      }
      let cur = '';
      let curW = 0;
      const tokens = rawLine.match(/(\s+|[A-Za-z0-9_./:-]+|.)/g) || [rawLine];
      for (const token of tokens) {
        const tw = estimateTextWidth(token, fontSize);
        if (cur && curW + tw > maxWidth) {
          out.push(cur.trimEnd());
          cur = token.trimStart();
          curW = estimateTextWidth(cur, fontSize);
          if (curW > maxWidth) {
            let chunk = '';
            let chunkW = 0;
            for (const ch of cur) {
              const cw = estimateCharWidth(ch, fontSize);
              if (chunk && chunkW + cw > maxWidth) {
                out.push(chunk);
                chunk = ch;
                chunkW = cw;
              } else {
                chunk += ch;
                chunkW += cw;
              }
            }
            cur = chunk;
            curW = chunkW;
          }
        } else {
          cur += token;
          curW += tw;
        }
      }
      if (cur) out.push(cur.trimEnd());
    }
    return out;
  }

  async function inflateRawBytes(bytes) {
    const DS = typeof DecompressionStream === 'function'
      ? DecompressionStream
      : (typeof globalThis !== 'undefined' && typeof globalThis.DecompressionStream === 'function'
        ? globalThis.DecompressionStream
        : null);
    if (!DS) throw new Error('当前环境不支持 DecompressionStream');
    const ds = new DS('deflate-raw');
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();
    const writePromise = writer.write(bytes).then(() => writer.close());
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.byteLength;
        }
      }
      await writePromise;
    } finally {
      try { reader.releaseLock(); } catch {}
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  async function decodeCompressedDiagram(encoded) {
    const cleaned = String(encoded || '').replace(/\s+/g, '');
    if (!cleaned) throw new Error('页面内容为空');
    const bin = atob(cleaned);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const inflated = await inflateRawBytes(bytes);
    const text = new TextDecoder('utf-8').decode(inflated);
    let xmlText = text;
    try {
      xmlText = decodeURIComponent(text);
    } catch {
      xmlText = text;
    }
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    const root = doc.documentElement;
    if (!root || doc.doctype || doc.querySelector('parsererror')) {
      throw new Error('解压后的图表 XML 无法解析');
    }
    if (root.tagName === 'mxGraphModel') return root;
    const nested = root.querySelector('mxGraphModel');
    if (nested) return nested;
    throw new Error('压缩内容中缺少 mxGraphModel');
  }

  function resolveSafeImageHref(raw) {
    if (!raw) return null;
    let str = String(raw).trim();
    if (!str) return null;
    // 严格仅放行安全 data:image/* 内联图片白名单，拦截 javascript: / http: / file: / text/html 等协议
    const m = /^data:image\/(png|jpeg|jpg|gif|webp|bmp|svg\+xml)(;base64)?,([\s\S]+)$/i.exec(str);
    if (!m) return null;
    const mime = m[1].toLowerCase();
    const hasBase64 = !!m[2];
    const payload = m[3].trim();
    if (!payload) return null;
    if (mime === 'svg+xml') {
      const checkStr = hasBase64 ? (() => { try { return atob(payload); } catch { return ''; } })() : (() => { try { return decodeURIComponent(payload); } catch { return payload; } })();
      if (/<script\b|javascript\s*:|on[a-z]+\s*=/i.test(checkStr)) return null;
      if (hasBase64) return `data:image/svg+xml;base64,${payload}`;
      if (!/[<%]/.test(payload) && /^[A-Za-z0-9+/=]+$/.test(payload)) {
        return `data:image/svg+xml;base64,${payload}`;
      }
      return `data:image/svg+xml,${payload}`;
    }
    // parseStyle 为防止误拆分曾将 ";base64," 规范化为 ","，这里统一还原为标准 base64 data URI
    return `data:image/${mime};base64,${payload}`;
  }

  function resolveShapeType(style) {
    const rawShape = (style.map.get('shape') || '').toLowerCase();
    if (rawShape) {
      if (rawShape === 'image') return 'image';
      if (rawShape === 'line') return 'line';
      if (rawShape === 'partialrectangle') return 'partialRectangle';
      if (rawShape === 'callout') return 'callout';
      if (rawShape === 'folder') return 'folder';
      if (rawShape === 'cube') return 'cube';
      if (rawShape === 'cylinder' || rawShape === 'cylinder3' || rawShape === 'datastore') return 'cylinder';
      if (rawShape === 'note') return 'note';
      if (rawShape === 'hexagon') return 'hexagon';
      if (rawShape === 'parallelogram') return 'parallelogram';
      if (rawShape === 'triangle') return 'triangle';
      if (rawShape === 'cloud') return 'cloud';
      if (rawShape === 'rhombus') return 'rhombus';
      if (rawShape === 'ellipse' || rawShape === 'doubleellipse') return 'ellipse';
      if (rawShape === 'swimlane' || rawShape === 'table') return 'swimlane';
      if (rawShape === 'process') return 'process';
      if (rawShape === 'document') return 'document';
      if (rawShape === 'step') return 'step';
      if (rawShape === 'trapezoid') return 'trapezoid';
      if (rawShape === 'card') return 'card';
      if (rawShape === 'actor' || rawShape === 'umlactor') return 'actor';
      if (rawShape === 'mxgraph.flowchart.decision') return 'rhombus';
      if (rawShape === 'mxgraph.flowchart.database') return 'cylinder';
      if (rawShape === 'mxgraph.flowchart.document') return 'document';
      if (rawShape === 'mxgraph.flowchart.terminator') return 'stadium';
    }
    if (style.flags.has('image') || style.map.has('image')) return 'image';
    if (style.flags.has('line')) return 'line';
    if (style.flags.has('partialRectangle') || style.flags.has('partialrectangle')) return 'partialRectangle';
    if (style.flags.has('callout')) return 'callout';
    if (style.flags.has('folder')) return 'folder';
    if (style.flags.has('cube')) return 'cube';
    if (style.flags.has('swimlane')) return 'swimlane';
    if (style.flags.has('ellipse')) return 'ellipse';
    if (style.flags.has('rhombus')) return 'rhombus';
    if (style.flags.has('triangle')) return 'triangle';
    if (style.flags.has('hexagon')) return 'hexagon';
    if (style.flags.has('parallelogram')) return 'parallelogram';
    if (style.flags.has('cloud')) return 'cloud';
    if (style.flags.has('text')) return 'text';
    if (style.flags.has('group')) return 'group';
    return 'rectangle';
  }

  function numAttr(el, name, fallback = 0) {
    if (!el) return fallback;
    const raw = el.getAttribute(name);
    if (raw == null || raw === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? n : fallback;
  }

  function parseGeometry(geoEl) {
    if (!geoEl) {
      return {
        x: 0, y: 0, width: 0, height: 0, relative: false,
        sourcePoint: null, targetPoint: null, offset: null, points: [],
      };
    }
    let sourcePoint = null;
    let targetPoint = null;
    let offset = null;
    const points = [];
    for (const child of Array.from(geoEl.children)) {
      if (child.tagName === 'mxPoint') {
        const pt = { x: numAttr(child, 'x', 0), y: numAttr(child, 'y', 0) };
        const role = child.getAttribute('as');
        if (role === 'sourcePoint') sourcePoint = pt;
        else if (role === 'targetPoint') targetPoint = pt;
        else if (role === 'offset') offset = pt;
      } else if (child.tagName === 'Array' && child.getAttribute('as') === 'points') {
        for (const pEl of Array.from(child.children)) {
          if (pEl.tagName === 'mxPoint') {
            points.push({ x: numAttr(pEl, 'x', 0), y: numAttr(pEl, 'y', 0) });
          }
        }
      }
    }
    return {
      x: numAttr(geoEl, 'x', 0),
      y: numAttr(geoEl, 'y', 0),
      width: numAttr(geoEl, 'width', 0),
      height: numAttr(geoEl, 'height', 0),
      relative: geoEl.getAttribute('relative') === '1',
      sourcePoint,
      targetPoint,
      offset,
      points,
    };
  }

  function parseGraphModel(modelEl) {
    const rootEl = Array.from(modelEl.children).find((el) => el.tagName === 'root');
    if (!rootEl) {
      return { ok: false, error: '图表缺少 root 节点' };
    }

    const rawCells = [];
    const cellMap = new Map();
    let order = 0;

    for (const child of Array.from(rootEl.children)) {
      let cellEl = null;
      let wrapperEl = null;
      if (child.tagName === 'mxCell') {
        cellEl = child;
      } else if (child.tagName === 'object' || child.tagName === 'UserObject') {
        wrapperEl = child;
        cellEl = Array.from(child.children).find((el) => el.tagName === 'mxCell') || null;
      }
      if (!cellEl) continue;

      const id = (wrapperEl && wrapperEl.getAttribute('id')) || cellEl.getAttribute('id') || ('cell-' + order);
      const value = (wrapperEl && wrapperEl.hasAttribute('label'))
        ? (wrapperEl.getAttribute('label') || '')
        : (cellEl.getAttribute('value') || '');
      const styleStr = cellEl.getAttribute('style') || '';
      const style = parseStyle(styleStr);
      const geoEl = Array.from(cellEl.children).find((el) => el.tagName === 'mxGeometry') || null;
      const geo = parseGeometry(geoEl);
      const cell = {
        id,
        order: order++,
        value,
        parent: cellEl.getAttribute('parent') || '',
        source: cellEl.getAttribute('source') || '',
        target: cellEl.getAttribute('target') || '',
        isVertex: cellEl.getAttribute('vertex') === '1',
        isEdge: cellEl.getAttribute('edge') === '1',
        visible: cellEl.getAttribute('visible') !== '0',
        collapsed: cellEl.getAttribute('collapsed') === '1',
        styleStr,
        style,
        shape: resolveShapeType(style),
        geo,
      };
      rawCells.push(cell);
      cellMap.set(id, cell);
    }

    const isVisible = (cell) => {
      const seen = new Set();
      let cur = cell;
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        if (!cur.visible) return false;
        const p = cellMap.get(cur.parent);
        if (!p) break;
        if (p.collapsed) return false;
        cur = p;
      }
      return true;
    };

    const absCache = new Map();
    const getAbsOrigin = (id, visiting = new Set()) => {
      if (!id || id === '0' || id === '1') return { x: 0, y: 0 };
      if (absCache.has(id)) return absCache.get(id);
      if (visiting.has(id)) return { x: 0, y: 0 };
      const cell = cellMap.get(id);
      if (!cell || !cell.isVertex) return { x: 0, y: 0 };
      visiting.add(id);
      const parentOrigin = getAbsOrigin(cell.parent, visiting);
      let x = parentOrigin.x + cell.geo.x;
      let y = parentOrigin.y + cell.geo.y;
      if (cell.geo.relative) {
        const parentCell = cellMap.get(cell.parent);
        if (parentCell && parentCell.isVertex) {
          x = parentOrigin.x + cell.geo.x * parentCell.geo.width + (cell.geo.offset ? cell.geo.offset.x : 0);
          y = parentOrigin.y + cell.geo.y * parentCell.geo.height + (cell.geo.offset ? cell.geo.offset.y : 0);
        }
      }
      visiting.delete(id);
      const res = { x, y };
      absCache.set(id, res);
      return res;
    };

    const getDepth = (cell) => {
      let depth = 0;
      const seen = new Set();
      let cur = cell;
      while (cur && cur.parent && cur.parent !== '0' && cur.parent !== '1' && !seen.has(cur.id)) {
        seen.add(cur.id);
        const p = cellMap.get(cur.parent);
        if (!p) break;
        depth++;
        cur = p;
      }
      return depth;
    };

    const hasChildren = new Set();
    for (const c of rawCells) {
      if (c.parent && c.parent !== '0' && c.parent !== '1') hasChildren.add(c.parent);
    }

    const vertices = [];
    const vertexMap = new Map();
    const edges = [];
    const edgeLabelsByParent = new Map();

    for (const cell of rawCells) {
      if (cell.id === '0' || cell.id === '1') continue;
      if (!isVisible(cell)) continue;
      const parentCell = cellMap.get(cell.parent);
      if (parentCell && parentCell.isEdge) {
        if (!edgeLabelsByParent.has(parentCell.id)) edgeLabelsByParent.set(parentCell.id, []);
        edgeLabelsByParent.get(parentCell.id).push(cell);
        continue;
      }
      if (cell.isEdge) {
        const parentOrigin = getAbsOrigin(cell.parent);
        edges.push({
          ...cell,
          parentOrigin,
        });
        continue;
      }
      if (cell.isVertex) {
        const abs = getAbsOrigin(cell.id);
        const w = Math.max(0, cell.geo.width);
        const h = Math.max(0, cell.geo.height);
        const v = {
          ...cell,
          absX: abs.x,
          absY: abs.y,
          w,
          h,
          cx: abs.x + w / 2,
          cy: abs.y + h / 2,
          depth: getDepth(cell),
          isContainer: hasChildren.has(cell.id) || cell.shape === 'swimlane' || cell.shape === 'group',
        };
        vertices.push(v);
        vertexMap.set(v.id, v);
      }
    }

    // 容器在前、子节点在后，同层维持 XML 原顺序，避免泳道盖住子节点
    vertices.sort((a, b) => {
      if (a.depth !== b.depth) return a.depth - b.depth;
      if (a.isContainer !== b.isContainer) return a.isContainer ? -1 : 1;
      return a.order - b.order;
    });

    const background = normalizeColor(modelEl.getAttribute('background'));
    return {
      ok: true,
      background,
      vertices,
      vertexMap,
      edges,
      edgeLabelsByParent,
    };
  }

  async function parseDocument(xml) {
    if (typeof xml !== 'string' || !xml.trim()) {
      return { ok: false, empty: true, error: '当前图表文件为空。', pages: [] };
    }
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const root = doc.documentElement;
    if (!root || doc.doctype || doc.querySelector('parsererror')) {
      return { ok: false, empty: false, error: '无法解析 draw.io XML 格式。可切换到「查看源码」检查内容。', pages: [] };
    }

    const rawPages = [];
    if (root.tagName === 'mxGraphModel') {
      rawPages.push({ id: 'page-1', name: '第 1 页', modelEl: root, compressed: '' });
    } else if (root.tagName === 'mxfile') {
      const diagrams = Array.from(root.children).filter((el) => el.tagName === 'diagram');
      if (!diagrams.length) {
        return { ok: false, empty: true, error: '图表文件不包含任何页面（diagram）。', pages: [] };
      }
      diagrams.forEach((diag, index) => {
        const id = diag.getAttribute('id') || ('page-' + (index + 1));
        const name = diag.getAttribute('name') || ('第 ' + (index + 1) + ' 页');
        const directModel = Array.from(diag.children).find((el) => el.tagName === 'mxGraphModel') || null;
        rawPages.push({
          id,
          name,
          diagramEl: diag,
          modelEl: directModel,
          compressed: directModel ? '' : (diag.textContent || '').trim(),
        });
      });
    } else {
      return { ok: false, empty: false, error: '不支持的 XML 根节点（需要 mxfile 或 mxGraphModel）。', pages: [] };
    }

    const pages = [];
    for (const p of rawPages) {
      let modelEl = p.modelEl;
      if (!modelEl && p.compressed) {
        if (p.compressed.startsWith('<')) {
          const innerDoc = new DOMParser().parseFromString(p.compressed, 'application/xml');
          if (innerDoc.documentElement && !innerDoc.querySelector('parsererror')) {
            modelEl = innerDoc.documentElement.tagName === 'mxGraphModel'
              ? innerDoc.documentElement
              : innerDoc.documentElement.querySelector('mxGraphModel');
          }
        }
        if (!modelEl) {
          try {
            modelEl = await decodeCompressedDiagram(p.compressed);
          } catch (err) {
            pages.push({
              id: p.id,
              name: p.name,
              ok: false,
              error: err?.message || '压缩页面解码失败',
              vertices: [],
              vertexMap: new Map(),
              edges: [],
              edgeLabelsByParent: new Map(),
            });
            continue;
          }
        }
      }
      if (!modelEl) {
        pages.push({
          id: p.id,
          name: p.name,
          ok: false,
          error: '页面内容为空',
          vertices: [],
          vertexMap: new Map(),
          edges: [],
          edgeLabelsByParent: new Map(),
        });
        continue;
      }
      const parsed = parseGraphModel(modelEl);
      pages.push({
        id: p.id,
        name: p.name,
        diagramEl: p.diagramEl || null,
        modelEl,
        rootEl: Array.from(modelEl.children).find((el) => el.tagName === 'root') || null,
        fromCompressed: !!p.compressed,
        ...parsed,
      });
    }

    const hasAnyOk = pages.some((p) => p.ok);
    if (!hasAnyOk) {
      return {
        ok: false,
        empty: false,
        error: pages[0]?.error || '无法解析图表页面内容。',
        xmlDoc: doc,
        pages,
      };
    }
    return { ok: true, empty: false, xmlDoc: doc, pages };
  }

  // ---------- 无损 XML DOM 编辑引擎 ----------
  function ensureEditablePageModel(xmlDoc, page) {
    if (!xmlDoc || !page || !page.ok || !page.modelEl) return null;
    if (page.fromCompressed && page.diagramEl) {
      const imported = typeof xmlDoc.importNode === 'function'
        ? xmlDoc.importNode(page.modelEl, true)
        : page.modelEl.cloneNode(true);
      while (page.diagramEl.firstChild) page.diagramEl.removeChild(page.diagramEl.firstChild);
      page.diagramEl.appendChild(imported);
      page.modelEl = imported;
      page.rootEl = Array.from(imported.children).find((el) => el.tagName === 'root') || null;
      page.fromCompressed = false;
    }
    if (!page.rootEl && page.modelEl) {
      page.rootEl = Array.from(page.modelEl.children).find((el) => el.tagName === 'root') || null;
    }
    return page.rootEl;
  }

  function findCellDom(rootEl, cellId) {
    if (!rootEl || !cellId) return null;
    for (const child of Array.from(rootEl.children)) {
      if (child.tagName === 'mxCell' && child.getAttribute('id') === cellId) {
        return { containerEl: child, cellEl: child, wrapperEl: null };
      }
      if ((child.tagName === 'UserObject' || child.tagName === 'object') && child.getAttribute('id') === cellId) {
        const inner = Array.from(child.children).find((el) => el.tagName === 'mxCell') || null;
        if (inner) return { containerEl: child, cellEl: inner, wrapperEl: child };
      }
    }
    return null;
  }

  function escapeXmlHtmlText(plainText) {
    return String(plainText == null ? '' : plainText)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/\r\n?/g, '\n')
      .replace(/\n/g, '<br>');
  }

  function mergeStyleString(styleStr, patchMap) {
    const token = '__DIO_B64_TOKEN__';
    const raw = String(styleStr || '').replace(/;base64,/g, token);
    const entries = [];
    const keyIndex = new Map();
    for (const part of raw.split(';')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 0) {
        entries.push({ key: null, raw: trimmed });
      } else {
        const k = trimmed.slice(0, eq).trim();
        const v = trimmed.slice(eq + 1).trim();
        if (!k) continue;
        if (keyIndex.has(k)) {
          entries[keyIndex.get(k)] = { key: k, val: v };
        } else {
          keyIndex.set(k, entries.length);
          entries.push({ key: k, val: v });
        }
      }
    }
    for (const [k, v] of Object.entries(patchMap || {})) {
      if (v === null || v === undefined || v === '') {
        if (keyIndex.has(k)) {
          entries[keyIndex.get(k)] = null;
          keyIndex.delete(k);
        }
      } else if (keyIndex.has(k)) {
        entries[keyIndex.get(k)] = { key: k, val: String(v) };
      } else {
        keyIndex.set(k, entries.length);
        entries.push({ key: k, val: String(v) });
      }
    }
    const out = entries
      .filter(Boolean)
      .map((e) => (e.key == null ? e.raw : `${e.key}=${e.val}`))
      .join(';');
    const restored = out.replace(new RegExp(token, 'g'), ';base64,');
    return restored ? (restored.endsWith(';') ? restored : restored + ';') : '';
  }

  function generateUniqueCellId(rootEl, prefix = 'node') {
    const used = new Set();
    if (rootEl) {
      for (const child of Array.from(rootEl.children)) {
        const id = child.getAttribute('id');
        if (id) used.add(id);
      }
    }
    let idx = 1;
    while (used.has(`${prefix}-${idx}`)) idx++;
    return `${prefix}-${idx}`;
  }

  function serializeXmlDoc(xmlDoc) {
    if (!xmlDoc) return '';
    return typeof XMLSerializer === 'function'
      ? new XMLSerializer().serializeToString(xmlDoc)
      : (xmlDoc.documentElement?.outerHTML || '');
  }

  function patchCellGeometry(xmlDoc, page, cellId, { x, y, width, height } = {}) {
    const rootEl = ensureEditablePageModel(xmlDoc, page);
    const found = findCellDom(rootEl, cellId);
    if (!found) return false;
    const { cellEl } = found;
    let geoEl = Array.from(cellEl.children).find((el) => el.tagName === 'mxGeometry') || null;
    if (!geoEl) {
      geoEl = xmlDoc.createElement('mxGeometry');
      geoEl.setAttribute('as', 'geometry');
      cellEl.appendChild(geoEl);
    }
    const parentId = cellEl.getAttribute('parent') || '';
    const parentVertex = (parentId && parentId !== '0' && parentId !== '1') ? page.vertexMap?.get(parentId) : null;
    const parentX = parentVertex ? parentVertex.absX : 0;
    const parentY = parentVertex ? parentVertex.absY : 0;

    if (Number.isFinite(x)) {
      geoEl.setAttribute('x', String(Math.round((x - parentX) * 10) / 10));
    }
    if (Number.isFinite(y)) {
      geoEl.setAttribute('y', String(Math.round((y - parentY) * 10) / 10));
    }
    if (Number.isFinite(width)) {
      geoEl.setAttribute('width', String(Math.max(24, Math.round(width * 10) / 10)));
    }
    if (Number.isFinite(height)) {
      geoEl.setAttribute('height', String(Math.max(20, Math.round(height * 10) / 10)));
    }
    return true;
  }

  function patchCellLabel(xmlDoc, page, cellId, plainText) {
    const rootEl = ensureEditablePageModel(xmlDoc, page);
    const found = findCellDom(rootEl, cellId);
    if (!found) return false;
    const { cellEl, wrapperEl } = found;
    const style = parseStyle(cellEl.getAttribute('style') || '');
    const attrName = wrapperEl ? 'label' : 'value';
    const targetEl = wrapperEl || cellEl;
    const prevRaw = targetEl.getAttribute(attrName) || '';
    const useHtml = style.map.get('html') === '1' || /<[a-z!/][^>]*>/i.test(prevRaw);
    const nextVal = useHtml ? escapeXmlHtmlText(plainText) : String(plainText == null ? '' : plainText);
    targetEl.setAttribute(attrName, nextVal);
    return true;
  }

  function patchCellStyle(xmlDoc, page, cellId, patchMap) {
    const rootEl = ensureEditablePageModel(xmlDoc, page);
    const found = findCellDom(rootEl, cellId);
    if (!found) return false;
    const nextStyle = mergeStyleString(found.cellEl.getAttribute('style') || '', patchMap);
    found.cellEl.setAttribute('style', nextStyle);
    return true;
  }

  function addVertexCell(xmlDoc, page, { x = 120, y = 120, width = 160, height = 56, text = '新节点', kind = 'rect', style } = {}) {
    const rootEl = ensureEditablePageModel(xmlDoc, page);
    if (!rootEl) return null;
    const id = generateUniqueCellId(rootEl, 'node');
    const cellEl = xmlDoc.createElement('mxCell');
    cellEl.setAttribute('id', id);
    cellEl.setAttribute('value', escapeXmlHtmlText(text));
    const defaultStyle = kind === 'text'
      ? 'text;html=1;align=center;verticalAlign=middle;whiteSpace=wrap;rounded=0;fontSize=13;'
      : 'rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;fontColor=#1e293b;fontSize=13;';
    cellEl.setAttribute('style', style || defaultStyle);
    cellEl.setAttribute('vertex', '1');
    cellEl.setAttribute('parent', '1');
    const geoEl = xmlDoc.createElement('mxGeometry');
    geoEl.setAttribute('x', String(Math.round(x)));
    geoEl.setAttribute('y', String(Math.round(y)));
    geoEl.setAttribute('width', String(Math.max(24, Math.round(width))));
    geoEl.setAttribute('height', String(Math.max(20, Math.round(height))));
    geoEl.setAttribute('as', 'geometry');
    cellEl.appendChild(geoEl);
    rootEl.appendChild(cellEl);
    return id;
  }

  function addEdgeCell(xmlDoc, page, sourceId, targetId, { text = '' } = {}) {
    const rootEl = ensureEditablePageModel(xmlDoc, page);
    if (!rootEl || !sourceId || !targetId || sourceId === targetId) return null;
    const id = generateUniqueCellId(rootEl, 'edge');
    const cellEl = xmlDoc.createElement('mxCell');
    cellEl.setAttribute('id', id);
    cellEl.setAttribute('value', text ? escapeXmlHtmlText(text) : '');
    cellEl.setAttribute('style', 'edgeStyle=orthogonalEdgeStyle;rounded=1;orthogonalLoop=1;jettySize=auto;html=1;endArrow=classic;strokeWidth=1.6;');
    cellEl.setAttribute('edge', '1');
    cellEl.setAttribute('parent', '1');
    cellEl.setAttribute('source', sourceId);
    cellEl.setAttribute('target', targetId);
    const geoEl = xmlDoc.createElement('mxGeometry');
    geoEl.setAttribute('relative', '1');
    geoEl.setAttribute('as', 'geometry');
    cellEl.appendChild(geoEl);
    rootEl.appendChild(cellEl);
    return id;
  }

  function deleteCell(xmlDoc, page, cellId) {
    const rootEl = ensureEditablePageModel(xmlDoc, page);
    if (!rootEl || !cellId || cellId === '0' || cellId === '1') return false;
    const found = findCellDom(rootEl, cellId);
    if (!found) return false;

    // 收集待删除集合：目标自身 + 其后代子节点 + 直接指向已删除节点的悬空连线
    const toRemoveIds = new Set([cellId]);
    let grew = true;
    const allNodes = Array.from(rootEl.children).map((el) => {
      if (el.tagName === 'mxCell') return { containerEl: el, cellEl: el, id: el.getAttribute('id') || '' };
      if (el.tagName === 'UserObject' || el.tagName === 'object') {
        const inner = Array.from(el.children).find((c) => c.tagName === 'mxCell');
        if (inner) return { containerEl: el, cellEl: inner, id: el.getAttribute('id') || inner.getAttribute('id') || '' };
      }
      return null;
    }).filter(Boolean);

    while (grew) {
      grew = false;
      for (const item of allNodes) {
        if (!item.id || toRemoveIds.has(item.id)) continue;
        const p = item.cellEl.getAttribute('parent') || '';
        const src = item.cellEl.getAttribute('source') || '';
        const tgt = item.cellEl.getAttribute('target') || '';
        if (toRemoveIds.has(p) || (item.cellEl.getAttribute('edge') === '1' && (toRemoveIds.has(src) || toRemoveIds.has(tgt)))) {
          toRemoveIds.add(item.id);
          grew = true;
        }
      }
    }

    let removed = 0;
    for (const item of allNodes) {
      if (toRemoveIds.has(item.id)) {
        item.containerEl.remove();
        removed++;
      }
    }
    return removed > 0;
  }

  function duplicateCell(xmlDoc, page, cellId, offset = 24) {
    const rootEl = ensureEditablePageModel(xmlDoc, page);
    const found = findCellDom(rootEl, cellId);
    if (!found) return null;
    const cloneContainer = found.containerEl.cloneNode(true);
    const cloneCell = found.wrapperEl
      ? Array.from(cloneContainer.children).find((el) => el.tagName === 'mxCell')
      : cloneContainer;
    if (!cloneCell) return null;
    const newId = generateUniqueCellId(rootEl, cloneCell.getAttribute('edge') === '1' ? 'edge' : 'node');
    if (found.wrapperEl) cloneContainer.setAttribute('id', newId);
    else cloneCell.setAttribute('id', newId);

    const geoEl = Array.from(cloneCell.children).find((el) => el.tagName === 'mxGeometry');
    if (geoEl) {
      const gx = Number(geoEl.getAttribute('x'));
      const gy = Number(geoEl.getAttribute('y'));
      if (Number.isFinite(gx)) geoEl.setAttribute('x', String(Math.round((gx + offset) * 10) / 10));
      if (Number.isFinite(gy)) geoEl.setAttribute('y', String(Math.round((gy + offset) * 10) / 10));
    }
    if (found.containerEl.nextSibling) rootEl.insertBefore(cloneContainer, found.containerEl.nextSibling);
    else rootEl.appendChild(cloneContainer);
    return newId;
  }

  function reorderCell(xmlDoc, page, cellId, dir) {
    const rootEl = ensureEditablePageModel(xmlDoc, page);
    const found = findCellDom(rootEl, cellId);
    if (!found) return false;
    const parentId = found.cellEl.getAttribute('parent') || '1';
    const siblings = Array.from(rootEl.children).filter((el) => {
      const cell = el.tagName === 'mxCell' ? el : Array.from(el.children).find((c) => c.tagName === 'mxCell');
      if (!cell) return false;
      const cid = el.getAttribute('id') || cell.getAttribute('id');
      return cid !== '0' && cid !== '1' && (cell.getAttribute('parent') || '1') === parentId;
    });
    if (siblings.length <= 1) return false;
    if (dir === 'front') {
      const last = siblings[siblings.length - 1];
      if (last === found.containerEl) return false;
      if (last.nextSibling) rootEl.insertBefore(found.containerEl, last.nextSibling);
      else rootEl.appendChild(found.containerEl);
      return true;
    }
    if (dir === 'back') {
      const first = siblings[0];
      if (first === found.containerEl) return false;
      rootEl.insertBefore(found.containerEl, first);
      return true;
    }
    return false;
  }

  // ---------- 几何交点与路径计算 ----------
  function intersectBoundary(vertex, toward) {
    const cx = vertex.cx;
    const cy = vertex.cy;
    const hw = Math.max(1, vertex.w / 2);
    const hh = Math.max(1, vertex.h / 2);
    const dx = toward.x - cx;
    const dy = toward.y - cy;
    if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) {
      return { x: cx, y: cy };
    }
    let scale;
    if (vertex.shape === 'ellipse') {
      scale = 1 / Math.hypot(dx / hw, dy / hh);
    } else if (vertex.shape === 'rhombus') {
      scale = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
    } else {
      const sx = Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Infinity;
      const sy = Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Infinity;
      scale = Math.min(sx, sy);
    }
    return { x: cx + dx * scale, y: cy + dy * scale };
  }

  function anchorPointFromStyle(vertex, style, prefix) {
    const rx = style.map.get(prefix + 'X');
    const ry = style.map.get(prefix + 'Y');
    if (rx == null || ry == null) return null;
    const nx = Number(rx);
    const ny = Number(ry);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
    const dx = Number(style.map.get(prefix + 'Dx')) || 0;
    const dy = Number(style.map.get(prefix + 'Dy')) || 0;
    return {
      x: vertex.absX + Math.max(0, Math.min(1, nx)) * vertex.w + dx,
      y: vertex.absY + Math.max(0, Math.min(1, ny)) * vertex.h + dy,
    };
  }

  function computeEdgePoints(edge, vertexMap) {
    const src = edge.source ? vertexMap.get(edge.source) : null;
    const tgt = edge.target ? vertexMap.get(edge.target) : null;
    const ox = edge.parentOrigin?.x || 0;
    const oy = edge.parentOrigin?.y || 0;

    let waypoints = (edge.geo.points || []).map((pt) => ({ x: pt.x + ox, y: pt.y + oy }));
    const explicitExit = src ? anchorPointFromStyle(src, edge.style, 'exit') : null;
    const explicitEntry = tgt ? anchorPointFromStyle(tgt, edge.style, 'entry') : null;

    const rawStart = explicitExit
      || (src ? { x: src.cx, y: src.cy } : (edge.geo.sourcePoint ? { x: edge.geo.sourcePoint.x + ox, y: edge.geo.sourcePoint.y + oy } : null));
    const rawEnd = explicitEntry
      || (tgt ? { x: tgt.cx, y: tgt.cy } : (edge.geo.targetPoint ? { x: edge.geo.targetPoint.x + ox, y: edge.geo.targetPoint.y + oy } : null));

    if (!rawStart || !rawEnd) return [];

    const edgeStyle = (edge.style.map.get('edgeStyle') || '').toLowerCase();
    const isOrthogonal = edgeStyle.includes('orthogonal') || edgeStyle.includes('elbow');

    if (isOrthogonal && !waypoints.length && Math.abs(rawEnd.x - rawStart.x) > 8 && Math.abs(rawEnd.y - rawStart.y) > 8) {
      const dx = rawEnd.x - rawStart.x;
      const dy = rawEnd.y - rawStart.y;
      if (Math.abs(dy) >= Math.abs(dx)) {
        const midY = (rawStart.y + rawEnd.y) / 2;
        waypoints = [{ x: rawStart.x, y: midY }, { x: rawEnd.x, y: midY }];
      } else {
        const midX = (rawStart.x + rawEnd.x) / 2;
        waypoints = [{ x: midX, y: rawStart.y }, { x: midX, y: rawEnd.y }];
      }
    }

    const firstTarget = waypoints[0] || rawEnd;
    const lastSource = waypoints[waypoints.length - 1] || rawStart;

    const startPt = explicitExit || (src ? intersectBoundary(src, firstTarget) : rawStart);
    const endPt = explicitEntry || (tgt ? intersectBoundary(tgt, lastSource) : rawEnd);

    return [startPt, ...waypoints, endPt];
  }

  function buildPolylinePath(pts, { rounded = true, curved = false } = {}) {
    if (!pts || pts.length < 2) return '';
    if (pts.length === 2) {
      return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`;
    }
    if (curved) {
      let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
      for (let i = 1; i < pts.length - 1; i++) {
        const midX = (pts[i].x + pts[i + 1].x) / 2;
        const midY = (pts[i].y + pts[i + 1].y) / 2;
        d += ` Q ${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`;
      }
      const last = pts[pts.length - 1];
      d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
      return d;
    }
    if (!rounded) {
      return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    }
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const next = pts[i + 1];
      const v1x = curr.x - prev.x;
      const v1y = curr.y - prev.y;
      const v2x = next.x - curr.x;
      const v2y = next.y - curr.y;
      const len1 = Math.hypot(v1x, v1y);
      const len2 = Math.hypot(v2x, v2y);
      const r = Math.min(8, len1 * 0.4, len2 * 0.4);
      if (r < 1) {
        d += ` L ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
      } else {
        const p1x = curr.x - (v1x / len1) * r;
        const p1y = curr.y - (v1y / len1) * r;
        const p2x = curr.x + (v2x / len2) * r;
        const p2y = curr.y + (v2y / len2) * r;
        d += ` L ${p1x.toFixed(1)} ${p1y.toFixed(1)} Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)} ${p2x.toFixed(1)} ${p2y.toFixed(1)}`;
      }
    }
    const last = pts[pts.length - 1];
    d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
    return d;
  }

  function pointAlongPolyline(pts, ratio) {
    if (!pts || !pts.length) return { x: 0, y: 0, nx: 0, ny: -1 };
    if (pts.length === 1) return { x: pts[0].x, y: pts[0].y, nx: 0, ny: -1 };
    const segs = [];
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1].x - pts[i].x;
      const dy = pts[i + 1].y - pts[i].y;
      const len = Math.hypot(dx, dy);
      segs.push({ a: pts[i], b: pts[i + 1], dx, dy, len });
      total += len;
    }
    if (total < 1e-4) return { x: pts[0].x, y: pts[0].y, nx: 0, ny: -1 };
    const target = Math.max(0, Math.min(1, ratio)) * total;
    let acc = 0;
    for (const seg of segs) {
      if (acc + seg.len >= target || seg === segs[segs.length - 1]) {
        const local = seg.len > 1e-4 ? (target - acc) / seg.len : 0;
        const nx = seg.len > 1e-4 ? -seg.dy / seg.len : 0;
        const ny = seg.len > 1e-4 ? seg.dx / seg.len : -1;
        return {
          x: seg.a.x + seg.dx * local,
          y: seg.a.y + seg.dy * local,
          nx,
          ny,
        };
      }
      acc += seg.len;
    }
    return { x: pts[0].x, y: pts[0].y, nx: 0, ny: -1 };
  }

  // ---------- SVG 渲染引擎 ----------
  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v != null && v !== '') el.setAttribute(k, String(v));
    }
    return el;
  }

  function detectThemeDark() {
    if (typeof document === 'undefined' || !document.body) return true;
    return !document.body.classList.contains('theme-light-family');
  }

  function resolvePalette(isDark) {
    return isDark
      ? {
        nodeFill: '#2a2d34',
        swimlaneHead: '#323741',
        nodeStroke: '#6b7280',
        edgeStroke: '#94a3b8',
        text: '#e2e8f0',
        darkText: '#1e2430',
        lightText: '#f1f5f9',
        labelBg: 'rgba(30, 32, 38, 0.92)',
        labelBorder: 'rgba(148, 163, 184, 0.28)',
      }
      : {
        nodeFill: '#ffffff',
        swimlaneHead: '#eef2f6',
        nodeStroke: '#475569',
        edgeStroke: '#475569',
        text: '#1e293b',
        darkText: '#1e2430',
        lightText: '#f8fafc',
        labelBg: 'rgba(255, 255, 255, 0.94)',
        labelBorder: 'rgba(100, 116, 139, 0.25)',
      };
  }

  function pickTextColor(explicitFontColor, explicitFillColor, isDark, palette) {
    const fillLum = colorLuminance(explicitFillColor);
    if (explicitFontColor && explicitFontColor !== 'none') {
      // 暗色主题下无背景框却写死纯黑文字时自动适配可读亮色，避免融进暗底
      const fontLum = colorLuminance(explicitFontColor);
      if (isDark && (!explicitFillColor || explicitFillColor === 'none') && fontLum != null && fontLum < 0.18) {
        return palette.text;
      }
      return explicitFontColor;
    }
    if (fillLum != null) {
      return fillLum > 0.45 ? palette.darkText : palette.lightText;
    }
    return palette.text;
  }

  function createArrowMarker(defs, markerCache, type, color, isStart) {
    const normType = (type || 'classic').toLowerCase();
    if (normType === 'none') return '';
    const key = `${isStart ? 's' : 'e'}-${normType}-${color}`;
    if (markerCache.has(key)) return markerCache.get(key);

    const id = 'dio-mk-' + markerCache.size;
    markerCache.set(key, id);

    const marker = svgEl('marker', {
      id,
      viewBox: '0 0 12 12',
      refX: isStart ? '2' : '10',
      refY: '6',
      markerWidth: '9',
      markerHeight: '9',
      orient: 'auto',
      markerUnits: 'strokeWidth',
    });

    if (normType === 'open' || normType === 'async') {
      const pathD = isStart ? 'M 10 2 L 2 6 L 10 10' : 'M 2 2 L 10 6 L 2 10';
      marker.append(svgEl('path', {
        d: pathD,
        fill: 'none',
        stroke: color,
        'stroke-width': '1.6',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }));
    } else if (normType === 'diamond' || normType === 'diamondthin') {
      marker.append(svgEl('path', {
        d: 'M 1 6 L 6 2 L 11 6 L 6 10 Z',
        fill: color,
        stroke: color,
        'stroke-width': '1',
      }));
    } else if (normType === 'oval') {
      marker.append(svgEl('circle', {
        cx: '6',
        cy: '6',
        r: '3.2',
        fill: color,
      }));
    } else if (normType === 'block') {
      const pathD = isStart ? 'M 11 2 L 1 6 L 11 10 Z' : 'M 1 2 L 11 6 L 1 10 Z';
      marker.append(svgEl('path', { d: pathD, fill: color }));
    } else {
      // classic
      const pathD = isStart ? 'M 11 2 L 1 6 L 11 10 L 8.5 6 Z' : 'M 1 2 L 11 6 L 1 10 L 3.5 6 Z';
      marker.append(svgEl('path', { d: pathD, fill: color }));
    }

    defs.append(marker);
    return id;
  }

  function renderShapeElement(v, fill, stroke, strokeWidth, dashArray) {
    const { absX: x, absY: y, w, h, shape, style } = v;
    const baseAttrs = {
      fill,
      stroke,
      'stroke-width': stroke === 'none' ? 0 : strokeWidth,
      'stroke-dasharray': dashArray || undefined,
      'stroke-linejoin': 'round',
    };

    if (shape === 'ellipse') {
      return svgEl('ellipse', {
        ...baseAttrs,
        cx: x + w / 2,
        cy: y + h / 2,
        rx: Math.max(0.5, w / 2),
        ry: Math.max(0.5, h / 2),
      });
    }

    if (shape === 'rhombus') {
      const pts = `${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`;
      return svgEl('polygon', { ...baseAttrs, points: pts });
    }

    if (shape === 'hexagon') {
      const inset = Math.min(w * 0.22, 24);
      const pts = [
        `${x + inset},${y}`,
        `${x + w - inset},${y}`,
        `${x + w},${y + h / 2}`,
        `${x + w - inset},${y + h}`,
        `${x + inset},${y + h}`,
        `${x},${y + h / 2}`,
      ].join(' ');
      return svgEl('polygon', { ...baseAttrs, points: pts });
    }

    if (shape === 'parallelogram') {
      const skew = Math.min(w * 0.2, 22);
      const pts = `${x + skew},${y} ${x + w},${y} ${x + w - skew},${y + h} ${x},${y + h}`;
      return svgEl('polygon', { ...baseAttrs, points: pts });
    }

    if (shape === 'trapezoid') {
      const inset = Math.min(w * 0.18, 22);
      const pts = `${x + inset},${y} ${x + w - inset},${y} ${x + w},${y + h} ${x},${y + h}`;
      return svgEl('polygon', { ...baseAttrs, points: pts });
    }

    if (shape === 'step') {
      const notch = Math.min(w * 0.18, 20);
      const pts = `${x},${y} ${x + w - notch},${y} ${x + w},${y + h / 2} ${x + w - notch},${y + h} ${x},${y + h} ${x + notch},${y + h / 2}`;
      return svgEl('polygon', { ...baseAttrs, points: pts });
    }

    if (shape === 'triangle') {
      const dir = (style.map.get('direction') || 'east').toLowerCase();
      let pts;
      if (dir === 'north') pts = `${x + w / 2},${y} ${x + w},${y + h} ${x},${y + h}`;
      else if (dir === 'south') pts = `${x},${y} ${x + w},${y} ${x + w / 2},${y + h}`;
      else if (dir === 'west') pts = `${x + w},${y} ${x + w},${y + h} ${x},${y + h / 2}`;
      else pts = `${x},${y} ${x + w},${y + h / 2} ${x},${y + h}`;
      return svgEl('polygon', { ...baseAttrs, points: pts });
    }

    if (shape === 'cylinder') {
      const g = svgEl('g');
      const ry = Math.min(h * 0.16, 14);
      const bodyD = `M ${x} ${y + ry} L ${x} ${y + h - ry} A ${w / 2} ${ry} 0 0 0 ${x + w} ${y + h - ry} L ${x + w} ${y + ry} Z`;
      g.append(svgEl('path', { ...baseAttrs, d: bodyD }));
      g.append(svgEl('ellipse', {
        ...baseAttrs,
        cx: x + w / 2,
        cy: y + ry,
        rx: Math.max(0.5, w / 2),
        ry: Math.max(0.5, ry),
      }));
      return g;
    }

    if (shape === 'note') {
      const fold = Math.min(w * 0.22, h * 0.22, 18);
      const g = svgEl('g');
      const d = `M ${x} ${y} L ${x + w - fold} ${y} L ${x + w} ${y + fold} L ${x + w} ${y + h} L ${x} ${y + h} Z`;
      g.append(svgEl('path', { ...baseAttrs, d }));
      g.append(svgEl('path', {
        d: `M ${x + w - fold} ${y} L ${x + w - fold} ${y + fold} L ${x + w} ${y + fold}`,
        fill: 'none',
        stroke,
        'stroke-width': stroke === 'none' ? 0 : strokeWidth,
      }));
      return g;
    }

    if (shape === 'card') {
      const cut = Math.min(w * 0.18, h * 0.25, 16);
      const d = `M ${x + cut} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} L ${x} ${y + cut} Z`;
      return svgEl('path', { ...baseAttrs, d });
    }

    if (shape === 'document') {
      const wave = Math.min(h * 0.16, 14);
      const d = `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h - wave} ` +
        `Q ${x + w * 0.75} ${y + h - wave * 2.1} ${x + w * 0.5} ${y + h - wave} ` +
        `Q ${x + w * 0.25} ${y + h + wave * 0.2} ${x} ${y + h - wave * 0.8} Z`;
      return svgEl('path', { ...baseAttrs, d });
    }

    if (shape === 'cloud') {
      const d = [
        `M ${x + w * 0.25} ${y + h * 0.25}`,
        `C ${x + w * 0.05} ${y + h * 0.25} ${x} ${y + h * 0.5} ${x + w * 0.16} ${y + h * 0.55}`,
        `C ${x} ${y + h * 0.66} ${x + w * 0.18} ${y + h * 0.9} ${x + w * 0.31} ${y + h * 0.8}`,
        `C ${x + w * 0.4} ${y + h} ${x + w * 0.7} ${y + h} ${x + w * 0.8} ${y + h * 0.8}`,
        `C ${x + w} ${y + h * 0.8} ${x + w} ${y + h * 0.6} ${x + w * 0.875} ${y + h * 0.5}`,
        `C ${x + w} ${y + h * 0.3} ${x + w * 0.8} ${y + h * 0.1} ${x + w * 0.625} ${y + h * 0.2}`,
        `C ${x + w * 0.5} ${y + h * 0.05} ${x + w * 0.3} ${y + h * 0.05} ${x + w * 0.25} ${y + h * 0.25} Z`,
      ].join(' ');
      return svgEl('path', { ...baseAttrs, d });
    }

    if (shape === 'process') {
      const g = svgEl('g');
      const side = Math.min(w * 0.12, 14);
      g.append(svgEl('rect', { ...baseAttrs, x, y, width: w, height: h, rx: 3, ry: 3 }));
      if (stroke !== 'none') {
        g.append(svgEl('line', { x1: x + side, y1: y, x2: x + side, y2: y + h, stroke, 'stroke-width': strokeWidth }));
        g.append(svgEl('line', { x1: x + w - side, y1: y, x2: x + w - side, y2: y + h, stroke, 'stroke-width': strokeWidth }));
      }
      return g;
    }

    if (shape === 'stadium') {
      const r = Math.min(w / 2, h / 2);
      return svgEl('rect', { ...baseAttrs, x, y, width: w, height: h, rx: r, ry: r });
    }

    if (shape === 'line') {
      const dir = (style.map.get('direction') || '').toLowerCase();
      const vertical = dir === 'north' || dir === 'south' || (!dir && h > w * 2);
      const lineStroke = stroke === 'none' ? fill : stroke;
      if (vertical) {
        const mx = x + w / 2;
        return svgEl('line', {
          x1: mx, y1: y, x2: mx, y2: y + h,
          stroke: lineStroke,
          'stroke-width': Math.max(1, strokeWidth),
          'stroke-dasharray': dashArray || undefined,
          'stroke-linecap': 'round',
        });
      }
      const my = y + h / 2;
      return svgEl('line', {
        x1: x, y1: my, x2: x + w, y2: my,
        stroke: lineStroke,
        'stroke-width': Math.max(1, strokeWidth),
        'stroke-dasharray': dashArray || undefined,
        'stroke-linecap': 'round',
      });
    }

    if (shape === 'partialRectangle') {
      const g = svgEl('g');
      if (fill && fill !== 'none') {
        g.append(svgEl('rect', { x, y, width: w, height: h, fill, stroke: 'none' }));
      }
      if (stroke && stroke !== 'none') {
        const lineAttrs = {
          stroke,
          'stroke-width': strokeWidth,
          'stroke-dasharray': dashArray || undefined,
          'stroke-linecap': 'square',
        };
        if (style.map.get('top') !== '0') {
          g.append(svgEl('line', { ...lineAttrs, x1: x, y1: y, x2: x + w, y2: y }));
        }
        if (style.map.get('bottom') !== '0') {
          g.append(svgEl('line', { ...lineAttrs, x1: x, y1: y + h, x2: x + w, y2: y + h }));
        }
        if (style.map.get('left') !== '0') {
          g.append(svgEl('line', { ...lineAttrs, x1: x, y1: y, x2: x, y2: y + h }));
        }
        if (style.map.get('right') !== '0') {
          g.append(svgEl('line', { ...lineAttrs, x1: x + w, y1: y, x2: x + w, y2: y + h }));
        }
      }
      return g;
    }

    if (shape === 'callout') {
      const tailH = Math.min(h * 0.34, Number(style.map.get('size')) || 22);
      const bodyH = Math.max(12, h - tailH);
      const baseW = Math.min(w * 0.35, Number(style.map.get('base')) || 18);
      const posRatio = Math.max(0.12, Math.min(0.88, Number(style.map.get('position')) || 0.35));
      const tipRatio = Math.max(0.05, Math.min(0.95, Number(style.map.get('position2')) || posRatio));
      const b1 = Math.max(x + 4, Math.min(x + w - baseW - 4, x + w * posRatio - baseW / 2));
      const b2 = b1 + baseW;
      const tipX = x + w * tipRatio;
      const d = `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + bodyH} L ${b2} ${y + bodyH} L ${tipX} ${y + h} L ${b1} ${y + bodyH} L ${x} ${y + bodyH} Z`;
      return svgEl('path', { ...baseAttrs, d });
    }

    if (shape === 'folder') {
      const tabW = Math.min(w * 0.42, Number(style.map.get('tabWidth')) || Math.max(28, w * 0.34));
      const tabH = Math.min(h * 0.28, Number(style.map.get('tabHeight')) || 16);
      const d = `M ${x} ${y} L ${x + tabW} ${y} L ${x + tabW + Math.min(10, tabH * 0.6)} ${y + tabH} L ${x + w} ${y + tabH} L ${x + w} ${y + h} L ${x} ${y + h} Z`;
      return svgEl('path', { ...baseAttrs, d });
    }

    if (shape === 'cube') {
      const depth = Math.min(w * 0.25, h * 0.28, Number(style.map.get('size')) || 18);
      const g = svgEl('g');
      // 正面主体
      g.append(svgEl('rect', {
        ...baseAttrs,
        x,
        y: y + depth,
        width: Math.max(1, w - depth),
        height: Math.max(1, h - depth),
      }));
      // 顶面
      const topPts = `${x},${y + depth} ${x + depth},${y} ${x + w},${y} ${x + w - depth},${y + depth}`;
      g.append(svgEl('polygon', { ...baseAttrs, points: topPts, 'fill-opacity': '0.88' }));
      // 右侧面
      const rightPts = `${x + w - depth},${y + depth} ${x + w},${y} ${x + w},${y + h - depth} ${x + w - depth},${y + h}`;
      g.append(svgEl('polygon', { ...baseAttrs, points: rightPts, 'fill-opacity': '0.72' }));
      return g;
    }

    if (shape === 'actor') {
      const g = svgEl('g');
      const r = Math.min(w * 0.22, h * 0.16);
      const cx = x + w / 2;
      g.append(svgEl('circle', { ...baseAttrs, cx, cy: y + r + 2, r }));
      g.append(svgEl('path', {
        d: `M ${cx} ${y + r * 2 + 2} L ${cx} ${y + h * 0.65} M ${x + w * 0.15} ${y + h * 0.42} L ${x + w * 0.85} ${y + h * 0.42} M ${cx} ${y + h * 0.65} L ${x + w * 0.2} ${y + h - 2} M ${cx} ${y + h * 0.65} L ${x + w * 0.8} ${y + h - 2}`,
        fill: 'none',
        stroke: stroke === 'none' ? fill : stroke,
        'stroke-width': Math.max(1.4, strokeWidth),
        'stroke-linecap': 'round',
      }));
      return g;
    }

    // rectangle / swimlane / default（支持 rounded=1 与 arcSize=50 胶囊圆角）
    let rx = 0;
    const rawArc = style.map.get('arcSize');
    const arcSize = rawArc != null && rawArc !== '' ? Number(rawArc) : NaN;
    if (style.map.get('rounded') === '1' || (Number.isFinite(arcSize) && arcSize > 0)) {
      if (Number.isFinite(arcSize) && arcSize > 0) {
        rx = Math.min(w, h) * Math.min(0.5, arcSize / 100);
      } else {
        rx = Math.min(8, w * 0.2, h * 0.2);
      }
    }
    return svgEl('rect', { ...baseAttrs, x, y, width: w, height: h, rx, ry: rx });
  }

  function renderTextBlock(lines, box, opts) {
    if (!lines.length) return null;
    const { fontSize, fontColor, fontStyle, align, verticalAlign, wrap } = opts;
    const padX = Math.min(10, Math.max(4, box.w * 0.08));
    const padY = 4;
    const finalLines = wrap ? wrapLines(lines, Math.max(24, box.w - padX * 2), fontSize) : lines;
    const lineHeight = fontSize * 1.32;
    const totalH = finalLines.length * lineHeight;

    let anchor = 'middle';
    let tx = box.x + box.w / 2;
    if (align === 'left') {
      anchor = 'start';
      tx = box.x + padX;
    } else if (align === 'right') {
      anchor = 'end';
      tx = box.x + box.w - padX;
    }

    let startY;
    if (verticalAlign === 'top') {
      startY = box.y + padY + fontSize * 0.85;
    } else if (verticalAlign === 'bottom') {
      startY = box.y + box.h - padY - totalH + fontSize * 0.85;
    } else {
      startY = box.y + (box.h - totalH) / 2 + fontSize * 0.85;
    }

    const textEl = svgEl('text', {
      x: tx.toFixed(1),
      y: startY.toFixed(1),
      fill: fontColor,
      'font-size': fontSize,
      'font-family': '"Segoe UI", "Microsoft YaHei", system-ui, sans-serif',
      'text-anchor': anchor,
      'font-weight': (fontStyle & 1) ? '600' : '400',
      'font-style': (fontStyle & 2) ? 'italic' : 'normal',
      'text-decoration': (fontStyle & 4) ? 'underline' : undefined,
    });

    finalLines.forEach((line, idx) => {
      const tspan = svgEl('tspan', {
        x: tx.toFixed(1),
        dy: idx === 0 ? '0' : lineHeight.toFixed(1),
      });
      tspan.textContent = line || ' ';
      textEl.append(tspan);
    });
    return textEl;
  }

  function renderSvg(page, { isDark = detectThemeDark() } = {}) {
    const palette = resolvePalette(isDark);
    const svg = svgEl('svg', {
      class: 'drawio-svg',
      xmlns: SVG_NS,
    });
    const defs = svgEl('defs');
    const stage = svgEl('g', { class: 'drawio-stage' });
    const containerLayer = svgEl('g', { class: 'drawio-layer-containers' });
    const nodeLayer = svgEl('g', { class: 'drawio-layer-nodes' });
    const edgeLayer = svgEl('g', { class: 'drawio-layer-edges' });
    const labelLayer = svgEl('g', { class: 'drawio-layer-labels' });
    const highlightLayer = svgEl('g', { class: 'drawio-layer-highlights' });
    stage.append(containerLayer, nodeLayer, edgeLayer, labelLayer, highlightLayer);
    svg.append(defs, stage);

    const markerCache = new Map();
    const searchableItems = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    const expandBounds = (x1, y1, x2, y2) => {
      if (Number.isFinite(x1)) minX = Math.min(minX, x1);
      if (Number.isFinite(y1)) minY = Math.min(minY, y1);
      if (Number.isFinite(x2)) maxX = Math.max(maxX, x2);
      if (Number.isFinite(y2)) maxY = Math.max(maxY, y2);
    };

    // 1. 渲染顶点与容器（泳道 / 分组 / 节点）
    for (const v of page.vertices) {
      if (v.w <= 0 && v.h <= 0 && !v.value) continue;
      expandBounds(v.absX, v.absY, v.absX + v.w, v.absY + v.h);

      const g = svgEl('g', {
        class: 'drawio-cell drawio-vertex',
        'data-cell-id': v.id,
        'data-shape': v.shape,
      });
      const opacityRaw = v.style.map.get('opacity');
      if (opacityRaw != null && Number.isFinite(Number(opacityRaw))) {
        const op = Math.max(0, Math.min(1, Number(opacityRaw) / 100));
        if (op < 1) g.setAttribute('opacity', op.toFixed(2));
      }
      const rot = Number(v.style.map.get('rotation'));
      if (Number.isFinite(rot) && rot !== 0) {
        g.setAttribute('transform', `rotate(${rot} ${v.cx.toFixed(1)} ${v.cy.toFixed(1)})`);
      }

      const explicitFill = normalizeColor(v.style.map.get('fillColor'));
      const explicitStroke = normalizeColor(v.style.map.get('strokeColor'));
      const explicitFont = normalizeColor(v.style.map.get('fontColor'));
      const isTransparentDefault = v.shape === 'text' || v.shape === 'group' || v.shape === 'partialRectangle' || v.shape === 'image' || v.shape === 'line';
      const fill = explicitFill != null ? explicitFill : (isTransparentDefault ? 'none' : palette.nodeFill);
      const noStrokeByDefault = v.shape === 'text' || v.shape === 'group' || v.shape === 'image';
      const stroke = explicitStroke != null ? explicitStroke : (noStrokeByDefault ? 'none' : palette.nodeStroke);
      const strokeWidth = Math.max(0.5, Number(v.style.map.get('strokeWidth')) || 1.4);
      const isDashed = v.style.map.get('dashed') === '1' || v.style.flags.has('dashed');
      const dashArray = isDashed ? '6 4' : '';

      const fontSize = Math.max(9, Math.min(64, Number(v.style.map.get('fontSize')) || 12));
      const fontStyle = Number(v.style.map.get('fontStyle')) || (v.shape === 'swimlane' ? 1 : 0);
      const align = (v.style.map.get('align') || 'center').toLowerCase();
      const verticalAlign = (v.style.map.get('verticalAlign') || 'middle').toLowerCase();
      const verticalLabelPos = (v.style.map.get('verticalLabelPosition') || '').toLowerCase();
      const wrap = v.style.map.get('whiteSpace') === 'wrap';
      const vertexLines = extractPlainLines(v.value, v.style.map.get('html') === '1');
      if (vertexLines.length) {
        const plainText = vertexLines.join('\n').trim();
        if (plainText) {
          g.setAttribute('data-label-text', plainText);
          searchableItems.push({
            id: v.id,
            kind: 'vertex',
            text: plainText,
            lines: vertexLines,
            el: g,
            box: { x: v.absX, y: v.absY, w: Math.max(v.w, 24), h: Math.max(v.h, 20), cx: v.cx, cy: v.cy },
          });
        }
      }

      if (v.shape === 'swimlane') {
        const startSize = Math.max(20, Math.min(v.h, Number(v.style.map.get('startSize')) || 28));
        const bodyFill = explicitFill === 'none'
          ? 'none'
          : (explicitFill ? explicitFill : (isDark ? 'rgba(42, 45, 52, 0.35)' : 'rgba(248, 250, 252, 0.72)'));
        const headFill = explicitFill && explicitFill !== 'none' ? explicitFill : palette.swimlaneHead;
        const rx = v.style.map.get('rounded') === '1' ? 6 : 2;
        // 泳道主体外框
        g.append(svgEl('rect', {
          x: v.absX,
          y: v.absY,
          width: v.w,
          height: v.h,
          rx,
          ry: rx,
          fill: bodyFill,
          'fill-opacity': explicitFill && explicitFill !== 'none' ? '0.26' : undefined,
          stroke,
          'stroke-width': stroke === 'none' ? 0 : strokeWidth,
          'stroke-dasharray': dashArray || undefined,
        }));
        // 泳道顶部标题栏
        g.append(svgEl('rect', {
          x: v.absX,
          y: v.absY,
          width: v.w,
          height: startSize,
          rx,
          ry: rx,
          fill: headFill,
          stroke,
          'stroke-width': stroke === 'none' ? 0 : strokeWidth,
        }));
        if (stroke !== 'none') {
          g.append(svgEl('line', {
            x1: v.absX,
            y1: v.absY + startSize,
            x2: v.absX + v.w,
            y2: v.absY + startSize,
            stroke,
            'stroke-width': strokeWidth,
          }));
        }
        const fontColor = pickTextColor(explicitFont, headFill, isDark, palette);
        const textNode = renderTextBlock(vertexLines, { x: v.absX, y: v.absY, w: v.w, h: startSize }, {
          fontSize,
          fontColor,
          fontStyle,
          align,
          verticalAlign: 'middle',
          wrap,
        });
        if (textNode) g.append(textNode);
      } else if (v.shape === 'image') {
        if (v.w > 0 && v.h > 0 && !(fill === 'none' && stroke === 'none')) {
          g.append(svgEl('rect', {
            x: v.absX,
            y: v.absY,
            width: v.w,
            height: v.h,
            fill,
            stroke,
            'stroke-width': stroke === 'none' ? 0 : strokeWidth,
            'stroke-dasharray': dashArray || undefined,
          }));
        }
        const safeHref = resolveSafeImageHref(v.style.map.get('image'));
        if (safeHref && v.w > 0 && v.h > 0) {
          const preserveAspectRatio = v.style.map.get('imageAspect') === '0' ? 'none' : 'xMidYMid meet';
          g.append(svgEl('image', {
            href: safeHref,
            x: v.absX,
            y: v.absY,
            width: v.w,
            height: v.h,
            preserveAspectRatio,
          }));
        }
        if (vertexLines.length) {
          const estLineH = fontSize * 1.35;
          const labelH = Math.max(fontSize * 1.5, vertexLines.length * estLineH + 6);
          const maxLineW = vertexLines.reduce((m, s) => Math.max(m, estimateTextWidth(s, fontSize)), 0);
          const labelW = Math.max(v.w, Math.min(Math.max(v.w + 48, maxLineW + 16), 360));
          const labelX = v.absX + (v.w - labelW) / 2;
          let textBox;
          let textVAlign = verticalAlign;
          if (verticalLabelPos === 'bottom' || (!verticalLabelPos && verticalAlign === 'top')) {
            textBox = { x: labelX, y: v.absY + v.h + 4, w: labelW, h: labelH };
            textVAlign = 'top';
            expandBounds(textBox.x, textBox.y, textBox.x + textBox.w, textBox.y + textBox.h);
          } else if (verticalLabelPos === 'top') {
            textBox = { x: labelX, y: v.absY - labelH - 4, w: labelW, h: labelH };
            textVAlign = 'bottom';
            expandBounds(textBox.x, textBox.y, textBox.x + textBox.w, textBox.y + textBox.h);
          } else {
            textBox = { x: v.absX, y: v.absY, w: Math.max(v.w, 20), h: Math.max(v.h, fontSize * 1.4) };
          }
          const fontColor = pickTextColor(explicitFont, verticalLabelPos === 'bottom' || verticalLabelPos === 'top' ? null : (fill === 'none' ? null : fill), isDark, palette);
          const textNode = renderTextBlock(vertexLines, textBox, {
            fontSize,
            fontColor,
            fontStyle,
            align,
            verticalAlign: textVAlign,
            wrap,
          });
          if (textNode) g.append(textNode);
        }
      } else {
        if (v.w > 0 && v.h > 0 && !(fill === 'none' && stroke === 'none')) {
          g.append(renderShapeElement(v, fill, stroke, strokeWidth, dashArray));
        }
        if (vertexLines.length) {
          let textBox;
          let textVAlign = verticalAlign;
          if (verticalLabelPos === 'bottom') {
            const labelH = Math.max(fontSize * 1.5, vertexLines.length * fontSize * 1.35 + 6);
            textBox = { x: v.absX - 16, y: v.absY + v.h + 4, w: Math.max(v.w + 32, 60), h: labelH };
            textVAlign = 'top';
            expandBounds(textBox.x, textBox.y, textBox.x + textBox.w, textBox.y + textBox.h);
          } else if (verticalLabelPos === 'top') {
            const labelH = Math.max(fontSize * 1.5, vertexLines.length * fontSize * 1.35 + 6);
            textBox = { x: v.absX - 16, y: v.absY - labelH - 4, w: Math.max(v.w + 32, 60), h: labelH };
            textVAlign = 'bottom';
            expandBounds(textBox.x, textBox.y, textBox.x + textBox.w, textBox.y + textBox.h);
          } else if (v.shape === 'cylinder') {
            textBox = { x: v.absX, y: v.absY + Math.min(v.h * 0.2, 16), w: v.w, h: v.h - Math.min(v.h * 0.2, 16) };
          } else if (v.shape === 'callout') {
            const tailH = Math.min(v.h * 0.34, Number(v.style.map.get('size')) || 22);
            textBox = { x: v.absX, y: v.absY, w: v.w, h: Math.max(12, v.h - tailH) };
          } else if (v.shape === 'cube') {
            const depth = Math.min(v.w * 0.25, v.h * 0.28, Number(v.style.map.get('size')) || 18);
            textBox = { x: v.absX, y: v.absY + depth, w: Math.max(12, v.w - depth), h: Math.max(12, v.h - depth) };
          } else if (v.shape === 'folder') {
            const tabH = Math.min(v.h * 0.28, Number(v.style.map.get('tabHeight')) || 16);
            textBox = { x: v.absX, y: v.absY + tabH, w: v.w, h: Math.max(12, v.h - tabH) };
          } else {
            textBox = { x: v.absX, y: v.absY, w: Math.max(v.w, 20), h: Math.max(v.h, fontSize * 1.4) };
          }
          const fontColor = pickTextColor(explicitFont, verticalLabelPos === 'bottom' || verticalLabelPos === 'top' ? null : (fill === 'none' ? null : fill), isDark, palette);
          const textNode = renderTextBlock(vertexLines, textBox, {
            fontSize,
            fontColor,
            fontStyle,
            align,
            verticalAlign: textVAlign,
            wrap,
          });
          if (textNode) g.append(textNode);
        }
      }

      if (v.isContainer) containerLayer.append(g);
      else nodeLayer.append(g);
    }

    // 2. 渲染连线与边标签
    for (const edge of page.edges) {
      const pts = computeEdgePoints(edge, page.vertexMap);
      if (pts.length < 2) continue;
      for (const p of pts) expandBounds(p.x - 10, p.y - 10, p.x + 10, p.y + 10);

      let stroke = normalizeColor(edge.style.map.get('strokeColor')) || palette.edgeStroke;
      if (stroke === 'none') stroke = palette.edgeStroke;
      if (isDark) {
        const sLum = colorLuminance(stroke);
        if (sLum != null && sLum < 0.14) stroke = '#cbd5e1';
      }
      const strokeWidth = Math.max(0.8, Number(edge.style.map.get('strokeWidth')) || 1.5);
      const isDashed = edge.style.map.get('dashed') === '1' || edge.style.flags.has('dashed');
      const endArrow = edge.style.map.get('endArrow') ?? 'classic';
      const startArrow = edge.style.map.get('startArrow') ?? 'none';

      const endMarkerId = createArrowMarker(defs, markerCache, endArrow, stroke, false);
      const startMarkerId = createArrowMarker(defs, markerCache, startArrow, stroke, true);

      const d = buildPolylinePath(pts, {
        rounded: edge.style.map.get('rounded') !== '0',
        curved: edge.style.map.get('curved') === '1',
      });

      const edgeGroup = svgEl('g', {
        class: 'drawio-cell drawio-edge',
        'data-cell-id': edge.id,
        'data-edge-id': edge.id,
      });
      const opacityRaw = edge.style.map.get('opacity');
      if (opacityRaw != null && Number.isFinite(Number(opacityRaw))) {
        const op = Math.max(0, Math.min(1, Number(opacityRaw) / 100));
        if (op < 1) edgeGroup.setAttribute('opacity', op.toFixed(2));
      }

      // 透明宽命中路径，方便用户轻松单击选中细连线
      edgeGroup.append(svgEl('path', {
        class: 'drawio-edge-hit',
        d,
        fill: 'none',
        stroke: 'transparent',
        'stroke-width': '14',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }));
      edgeGroup.append(svgEl('path', {
        class: 'drawio-edge-line',
        d,
        fill: 'none',
        stroke,
        'stroke-width': strokeWidth,
        'stroke-dasharray': isDashed ? '6 4' : undefined,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'marker-end': endMarkerId ? `url(#${endMarkerId})` : undefined,
        'marker-start': startMarkerId ? `url(#${startMarkerId})` : undefined,
      }));
      edgeLayer.append(edgeGroup);

      // 收集边自身标签 + 子边标签 mxCell
      const labelEntries = [];
      const selfLines = extractPlainLines(edge.value, edge.style.map.get('html') === '1');
      if (selfLines.length) {
        labelEntries.push({
          lines: selfLines,
          relX: 0,
          relY: 0,
          offset: edge.geo.offset || { x: 0, y: 0 },
          style: edge.style,
        });
      }
      const childLabels = page.edgeLabelsByParent.get(edge.id) || [];
      for (const lbl of childLabels) {
        const lines = extractPlainLines(lbl.value, lbl.style.map.get('html') === '1');
        if (!lines.length) continue;
        labelEntries.push({
          lines,
          relX: Number.isFinite(lbl.geo.x) ? lbl.geo.x : 0,
          relY: Number.isFinite(lbl.geo.y) ? lbl.geo.y : 0,
          offset: lbl.geo.offset || { x: 0, y: 0 },
          style: lbl.style,
        });
      }

      for (const entry of labelEntries) {
        const t = Math.max(0.08, Math.min(0.92, (entry.relX + 1) / 2));
        const anchor = pointAlongPolyline(pts, t);
        const lx = anchor.x + anchor.nx * (entry.relY || 0) + (entry.offset?.x || 0);
        const ly = anchor.y + anchor.ny * (entry.relY || 0) + (entry.offset?.y || 0);
        const fontSize = Math.max(9, Math.min(28, Number(entry.style.map.get('fontSize')) || 11));
        const fontStyle = Number(entry.style.map.get('fontStyle')) || 0;
        const explicitBg = normalizeColor(entry.style.map.get('labelBackgroundColor')) || normalizeColor(entry.style.map.get('fillColor'));
        const bgFill = explicitBg && explicitBg !== 'none' ? explicitBg : palette.labelBg;
        const explicitFont = normalizeColor(entry.style.map.get('fontColor'));
        const fontColor = pickTextColor(explicitFont, explicitBg && explicitBg !== 'none' ? explicitBg : null, isDark, palette);

        const maxLineW = entry.lines.reduce((m, s) => Math.max(m, estimateTextWidth(s, fontSize)), 0);
        const lineH = fontSize * 1.3;
        const boxW = Math.max(20, maxLineW + 12);
        const boxH = entry.lines.length * lineH + 6;
        const bx = lx - boxW / 2;
        const by = ly - boxH / 2;
        expandBounds(bx, by, bx + boxW, by + boxH);

        const lg = svgEl('g', { class: 'drawio-edge-label', 'data-edge-id': edge.id });
        const edgePlainText = entry.lines.join('\n').trim();
        if (edgePlainText) {
          lg.setAttribute('data-label-text', edgePlainText);
          searchableItems.push({
            id: `${edge.id}:label:${searchableItems.length}`,
            kind: 'edge-label',
            text: edgePlainText,
            lines: entry.lines,
            el: lg,
            box: { x: bx, y: by, w: boxW, h: boxH, cx: bx + boxW / 2, cy: by + boxH / 2 },
          });
        }
        lg.append(svgEl('rect', {
          x: bx.toFixed(1),
          y: by.toFixed(1),
          width: boxW.toFixed(1),
          height: boxH.toFixed(1),
          rx: '4',
          ry: '4',
          fill: bgFill,
          stroke: palette.labelBorder,
          'stroke-width': '0.8',
        }));
        const textNode = renderTextBlock(entry.lines, { x: bx, y: by, w: boxW, h: boxH }, {
          fontSize,
          fontColor,
          fontStyle,
          align: 'center',
          verticalAlign: 'middle',
          wrap: false,
        });
        if (textNode) lg.append(textNode);
        labelLayer.append(lg);
      }
    }

    const hasBounds = Number.isFinite(minX) && Number.isFinite(minY) && Number.isFinite(maxX) && Number.isFinite(maxY);
    const bounds = hasBounds
      ? { minX, minY, maxX, maxY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) }
      : { minX: 0, minY: 0, maxX: 400, maxY: 240, width: 400, height: 240 };

    return {
      svg,
      stage,
      highlightLayer,
      searchableItems,
      bounds,
      hasContent: page.vertices.length > 0 || page.edges.length > 0,
      stats: { vertices: page.vertices.length, edges: page.edges.length },
    };
  }

  function resolveExportBackground(page, isDark, preferredBg) {
    if (page?.background && page.background !== 'none') return page.background;
    if (preferredBg && preferredBg !== 'none' && preferredBg !== 'transparent' && preferredBg !== 'rgba(0, 0, 0, 0)') {
      const norm = normalizeColor(preferredBg);
      if (norm && norm !== 'none') return norm;
    }
    return isDark ? '#181a20' : '#ffffff';
  }

  function buildStandaloneSvg(page, { isDark = detectThemeDark(), padding = 24, bgColor = '' } = {}) {
    const rendered = renderSvg(page, { isDark });
    const b = rendered.bounds;
    const vbX = b.minX - padding;
    const vbY = b.minY - padding;
    const vbW = Math.max(1, Math.ceil(b.width + padding * 2));
    const vbH = Math.max(1, Math.ceil(b.height + padding * 2));
    const finalBg = resolveExportBackground(page, isDark, bgColor);

    const svg = rendered.svg;
    svg.setAttribute('xmlns', SVG_NS);
    svg.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    svg.setAttribute('viewBox', `${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW} ${vbH}`);
    svg.setAttribute('width', String(vbW));
    svg.setAttribute('height', String(vbH));
    rendered.stage.removeAttribute('transform');

    const bgRect = svgEl('rect', {
      class: 'drawio-export-bg',
      x: vbX.toFixed(1),
      y: vbY.toFixed(1),
      width: String(vbW),
      height: String(vbH),
      fill: finalBg,
    });
    svg.insertBefore(bgRect, rendered.stage);

    const serialized = typeof XMLSerializer === 'function'
      ? new XMLSerializer().serializeToString(svg)
      : svg.outerHTML;
    const svgText = `<?xml version="1.0" encoding="UTF-8"?>\n${serialized}`;
    return { svgText, width: vbW, height: vbH, bgColor: finalBg };
  }

  function rasterizeSvgToPngBlob(svgText, width, height, { scale = 2 } = {}) {
    return new Promise((resolve, reject) => {
      const maxDim = 4096;
      const safeW = Math.max(1, Number(width) || 640);
      const safeH = Math.max(1, Number(height) || 400);
      const effScale = Math.min(scale, maxDim / Math.max(safeW, safeH, 1));
      const cw = Math.max(1, Math.round(safeW * effScale));
      const ch = Math.max(1, Math.round(safeH * effScale));
      const img = new Image();
      img.decoding = 'async';
      let blobUrl = '';
      const cleanup = () => {
        if (blobUrl) {
          try { URL.revokeObjectURL(blobUrl); } catch {}
          blobUrl = '';
        }
      };
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            cleanup();
            reject(new Error('无法创建画布上下文'));
            return;
          }
          ctx.scale(effScale, effScale);
          ctx.drawImage(img, 0, 0, safeW, safeH);
          canvas.toBlob((pngBlob) => {
            cleanup();
            if (!pngBlob) reject(new Error('PNG 编码失败'));
            else resolve(pngBlob);
          }, 'image/png');
        } catch (err) {
          cleanup();
          reject(err);
        }
      };
      img.onerror = () => {
        if (!blobUrl && typeof Blob === 'function' && typeof URL?.createObjectURL === 'function') {
          try {
            blobUrl = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' }));
            img.src = blobUrl;
            return;
          } catch {}
        }
        cleanup();
        reject(new Error('SVG 渲染为图片失败'));
      };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText);
    });
  }

  function sanitizeExportName(raw, fallback = 'diagram') {
    const clean = String(raw || '')
      .replace(/\.(drawio|dio|xml)$/i, '')
      .replace(/[\\/:*?"<>|]+/g, '-')
      .trim();
    return clean || fallback;
  }

  function triggerBlobDownload(blob, filename) {
    const urlObj = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = urlObj;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => {
      try { URL.revokeObjectURL(urlObj); } catch {}
    }, 1000);
  }

  function searchItems(items, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q || !Array.isArray(items)) return [];
    return items.filter((item) => String(item.text || '').toLowerCase().includes(q));
  }

  // ---------- 面板挂载（离线 SVG 查看器 + 按需在线编辑） ----------
  const ICON = {
    globe: '<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5a8.5 8.5 0 0 1 0 11M8 2.5a8.5 8.5 0 0 0 0 11"/>',
    retry: '<path d="M13 6a5 5 0 1 0 .1 4M13 2v4H9"/>',
    minus: '<path d="M3.5 8h9"/>',
    plus: '<path d="M8 3.5v9M3.5 8h9"/>',
    fit: '<path d="M2.5 6V3.5a1 1 0 0 1 1-1H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10"/>',
    back: '<path d="M10 3.5L5.5 8 10 12.5"/>',
    search: '<circle cx="7" cy="7" r="4.3"/><path d="M10.3 10.3l3.2 3.2"/>',
    copy: '<rect x="5.2" y="5.2" width="8.3" height="8.3" rx="1.4"/><path d="M10.8 5.2V3.8A1.3 1.3 0 0 0 9.5 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.7a1.3 1.3 0 0 0 1.3 1.3h1.4"/>',
    download: '<path d="M8 2.6v7.6M5.2 7.5L8 10.3l2.8-2.8M3 13h10"/>',
    up: '<path d="M4.5 9.8L8 6.2l3.5 3.6"/>',
    down: '<path d="M4.5 6.2L8 9.8l3.5-3.6"/>',
    close: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>',
    addNode: '<rect x="2.2" y="3.2" width="11.6" height="9.6" rx="2"/><path d="M8 5.6v4.8M5.6 8h4.8"/>',
    connect: '<circle cx="3.6" cy="12.2" r="1.6"/><circle cx="12.4" cy="3.8" r="1.6"/><path d="M4.9 10.9L11.1 5.1M8.2 4.6h3.2v3.2"/>',
    undo: '<path d="M5.4 4.2L2.4 7.2l3 3"/><path d="M2.8 7.2h6.8a3.8 3.8 0 0 1 0 7.6H7.5"/>',
    redo: '<path d="M10.6 4.2l3 3-3 3"/><path d="M13.2 7.2H6.4a3.8 3.8 0 0 0 0 7.6h2.1"/>',
    edit: '<path d="M11 2.8l2.2 2.2-6.8 6.8-2.6.4.4-2.6z"/><path d="M9.6 4.2l2.2 2.2"/>',
    trash: '<path d="M3.2 4.6h9.6M6 4.6V3.2h4v1.4M4.8 4.6l.6 8.4h5.2l.6-8.4"/>',
    front: '<rect x="5.5" y="2.5" width="8" height="8" rx="1.2"/><path d="M3.5 6.5H2.8a.8.8 0 0 0-.8.8v6a.8.8 0 0 0 .8.8h6a.8.8 0 0 0 .8-.8v-.8"/>',
  };

  const QUICK_SWATCHES = [
    { label: '蓝', fill: '#dae8fc', stroke: '#6c8ebf', font: '#1e293b' },
    { label: '绿', fill: '#d5e8d4', stroke: '#82b366', font: '#14532d' },
    { label: '黄', fill: '#fff2cc', stroke: '#d6b656', font: '#713f12' },
    { label: '紫', fill: '#e1d5e7', stroke: '#9673a6', font: '#3b0764' },
    { label: '红', fill: '#f8cecc', stroke: '#b85450', font: '#7f1d1d' },
    { label: '深灰', fill: '#1e293b', stroke: '#475569', font: '#ffffff' },
  ];

  function setBtnContent(btn, label, iconPath) {
    btn.innerHTML = iconPath
      ? `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${iconPath}</svg><span></span>`
      : '<span></span>';
    btn.lastChild.textContent = label;
  }

  function mount(parent, { getXml, title, onChange, onFocus, onDispose }) {
    const panel = document.createElement('div');
    panel.className = 'drawio-editor';

    // 离线查看器结构
    const offlineWrap = document.createElement('div');
    offlineWrap.className = 'drawio-offline';

    const toolbar = document.createElement('div');
    toolbar.className = 'drawio-toolbar';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'drawio-toolbar-left';
    const pagesBar = document.createElement('div');
    pagesBar.className = 'drawio-pages';
    pagesBar.setAttribute('role', 'tablist');
    pagesBar.hidden = true;
    const metaLabel = document.createElement('span');
    metaLabel.className = 'drawio-meta';
    leftGroup.append(pagesBar, metaLabel);

    const rightGroup = document.createElement('div');
    rightGroup.className = 'drawio-toolbar-right';

    const addNodeBtn = document.createElement('button');
    addNodeBtn.type = 'button';
    addNodeBtn.className = 'vt-btn drawio-add-node-btn';
    addNodeBtn.title = '新增矩形节点到当前视口中心';
    setBtnContent(addNodeBtn, '节点', ICON.addNode);

    const connectBtn = document.createElement('button');
    connectBtn.type = 'button';
    connectBtn.className = 'vt-btn drawio-connect-btn';
    connectBtn.title = '连线模式：依次点击源节点和目标节点创建箭头连线 (Esc 退出)';
    connectBtn.setAttribute('aria-pressed', 'false');
    setBtnContent(connectBtn, '连线', ICON.connect);

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'vt-btn drawio-icon-btn drawio-undo-btn';
    undoBtn.title = '撤回 (Ctrl+Z)';
    undoBtn.setAttribute('aria-label', '撤回');
    undoBtn.disabled = true;
    undoBtn.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.undo}</svg>`;

    const redoBtn = document.createElement('button');
    redoBtn.type = 'button';
    redoBtn.className = 'vt-btn drawio-icon-btn drawio-redo-btn';
    redoBtn.title = '重做 (Ctrl+Y / Ctrl+Shift+Z)';
    redoBtn.setAttribute('aria-label', '重做');
    redoBtn.disabled = true;
    redoBtn.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.redo}</svg>`;

    const sepEdit = document.createElement('span');
    sepEdit.className = 'drawio-tb-sep';
    sepEdit.setAttribute('aria-hidden', 'true');

    const searchToggleBtn = document.createElement('button');
    searchToggleBtn.type = 'button';
    searchToggleBtn.className = 'vt-btn drawio-icon-btn drawio-search-btn';
    searchToggleBtn.title = '搜索节点 (Ctrl+F)';
    searchToggleBtn.setAttribute('aria-label', '搜索节点');
    searchToggleBtn.setAttribute('aria-pressed', 'false');
    searchToggleBtn.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.search}</svg>`;

    const sep1 = document.createElement('span');
    sep1.className = 'drawio-tb-sep';
    sep1.setAttribute('aria-hidden', 'true');

    const zoomOutBtn = document.createElement('button');
    zoomOutBtn.type = 'button';
    zoomOutBtn.className = 'vt-btn drawio-icon-btn';
    zoomOutBtn.title = '缩小 (Ctrl+-)';
    zoomOutBtn.setAttribute('aria-label', '缩小');
    zoomOutBtn.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.minus}</svg>`;

    const zoomPctBtn = document.createElement('button');
    zoomPctBtn.type = 'button';
    zoomPctBtn.className = 'vt-btn drawio-zoom-pct';
    zoomPctBtn.title = '重置为 100%';
    zoomPctBtn.setAttribute('aria-label', '缩放比例');
    zoomPctBtn.textContent = '100%';

    const zoomInBtn = document.createElement('button');
    zoomInBtn.type = 'button';
    zoomInBtn.className = 'vt-btn drawio-icon-btn';
    zoomInBtn.title = '放大 (Ctrl+=)';
    zoomInBtn.setAttribute('aria-label', '放大');
    zoomInBtn.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.plus}</svg>`;

    const fitBtn = document.createElement('button');
    fitBtn.type = 'button';
    fitBtn.className = 'vt-btn drawio-icon-btn';
    fitBtn.title = '适应画面 (Ctrl+0，双击空白处也可复位)';
    fitBtn.setAttribute('aria-label', '适应画面');
    fitBtn.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.fit}</svg>`;

    const sep2 = document.createElement('span');
    sep2.className = 'drawio-tb-sep';
    sep2.setAttribute('aria-hidden', 'true');

    const copyImgBtn = document.createElement('button');
    copyImgBtn.type = 'button';
    copyImgBtn.className = 'vt-btn drawio-copy-img-btn';
    copyImgBtn.title = '复制 2x 高清图表图片到剪贴板';
    setBtnContent(copyImgBtn, '复制图片', ICON.copy);

    const exportPngBtn = document.createElement('button');
    exportPngBtn.type = 'button';
    exportPngBtn.className = 'vt-btn drawio-export-png-btn';
    exportPngBtn.title = '导出当前页为 2x 高清 PNG 图片';
    setBtnContent(exportPngBtn, 'PNG', ICON.download);

    const exportSvgBtn = document.createElement('button');
    exportSvgBtn.type = 'button';
    exportSvgBtn.className = 'vt-btn drawio-export-svg-btn';
    exportSvgBtn.title = '导出当前页为独立矢量 SVG 文件';
    setBtnContent(exportSvgBtn, 'SVG', ICON.download);

    const sep3 = document.createElement('span');
    sep3.className = 'drawio-tb-sep';
    sep3.setAttribute('aria-hidden', 'true');

    const onlineBtn = document.createElement('button');
    onlineBtn.type = 'button';
    onlineBtn.className = 'vt-btn drawio-open-online';
    onlineBtn.title = '切换到在线 draw.io 编辑器编辑';
    setBtnContent(onlineBtn, '打开在线 draw.io', ICON.globe);

    rightGroup.append(
      addNodeBtn, connectBtn, undoBtn, redoBtn, sepEdit,
      searchToggleBtn, sep1,
      zoomOutBtn, zoomPctBtn, zoomInBtn, fitBtn, sep2,
      copyImgBtn, exportPngBtn, exportSvgBtn, sep3,
      onlineBtn
    );
    toolbar.append(leftGroup, rightGroup);

    // 选中节点/连线时的紧凑浮动样式条（默认隐藏，不占常态空间）
    const propBar = document.createElement('div');
    propBar.className = 'drawio-prop-bar';
    propBar.hidden = true;
    propBar.setAttribute('role', 'toolbar');
    propBar.setAttribute('aria-label', '选中元素快捷样式');

    const swatchGroup = document.createElement('div');
    swatchGroup.className = 'drawio-prop-group drawio-prop-swatches';
    for (const sw of QUICK_SWATCHES) {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'drawio-swatch-dot';
      dot.title = `配色：${sw.label}`;
      dot.setAttribute('aria-label', `配色 ${sw.label}`);
      dot.style.background = sw.fill;
      dot.style.borderColor = sw.stroke;
      dot.dataset.fill = sw.fill;
      dot.dataset.stroke = sw.stroke;
      dot.dataset.font = sw.font;
      swatchGroup.append(dot);
    }

    const mkColorPicker = (propKey, labelText) => {
      const wrap = document.createElement('label');
      wrap.className = 'drawio-color-pick';
      wrap.title = labelText;
      const span = document.createElement('span');
      span.textContent = labelText;
      const inp = document.createElement('input');
      inp.type = 'color';
      inp.dataset.prop = propKey;
      inp.setAttribute('aria-label', labelText);
      wrap.append(span, inp);
      return { wrap, inp };
    };
    const fillPicker = mkColorPicker('fillColor', '填充');
    const strokePicker = mkColorPicker('strokeColor', '边框');
    const fontPicker = mkColorPicker('fontColor', '文字');

    const fontSizeGroup = document.createElement('div');
    fontSizeGroup.className = 'drawio-prop-group drawio-prop-fontsize';
    const fontDecBtn = document.createElement('button');
    fontDecBtn.type = 'button';
    fontDecBtn.className = 'vt-btn drawio-prop-mini';
    fontDecBtn.title = '减小字号';
    fontDecBtn.textContent = 'A-';
    const fontSizeLabel = document.createElement('span');
    fontSizeLabel.className = 'drawio-prop-fs-val';
    fontSizeLabel.textContent = '12';
    const fontIncBtn = document.createElement('button');
    fontIncBtn.type = 'button';
    fontIncBtn.className = 'vt-btn drawio-prop-mini';
    fontIncBtn.title = '增大字号';
    fontIncBtn.textContent = 'A+';
    fontSizeGroup.append(fontDecBtn, fontSizeLabel, fontIncBtn);

    const propActGroup = document.createElement('div');
    propActGroup.className = 'drawio-prop-group drawio-prop-acts';
    const propEditBtn = document.createElement('button');
    propEditBtn.type = 'button';
    propEditBtn.className = 'vt-btn drawio-icon-btn';
    propEditBtn.title = '编辑文字 (双击节点)';
    propEditBtn.setAttribute('aria-label', '编辑文字');
    propEditBtn.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.edit}</svg>`;
    const propDupBtn = document.createElement('button');
    propDupBtn.type = 'button';
    propDupBtn.className = 'vt-btn drawio-icon-btn';
    propDupBtn.title = '复制节点 (Ctrl+D)';
    propDupBtn.setAttribute('aria-label', '复制节点');
    propDupBtn.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.copy}</svg>`;
    const propFrontBtn = document.createElement('button');
    propFrontBtn.type = 'button';
    propFrontBtn.className = 'vt-btn drawio-icon-btn';
    propFrontBtn.title = '置于顶层';
    propFrontBtn.setAttribute('aria-label', '置于顶层');
    propFrontBtn.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.front}</svg>`;
    const propDelBtn = document.createElement('button');
    propDelBtn.type = 'button';
    propDelBtn.className = 'vt-btn drawio-icon-btn drawio-danger-btn';
    propDelBtn.title = '删除 (Delete)';
    propDelBtn.setAttribute('aria-label', '删除');
    propDelBtn.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.trash}</svg>`;
    propActGroup.append(propEditBtn, propDupBtn, propFrontBtn, propDelBtn);

    propBar.append(swatchGroup, fillPicker.wrap, strokePicker.wrap, fontPicker.wrap, fontSizeGroup, propActGroup);

    // 连线模式轻量提示胶囊（仅开启连线模式时显示）
    const connectBanner = document.createElement('div');
    connectBanner.className = 'drawio-connect-banner';
    connectBanner.hidden = true;
    connectBanner.textContent = '连线模式：点击源节点，再点击目标节点（Esc 退出）';

    // 内联浮动节点搜索条（默认隐藏）
    const searchBar = document.createElement('div');
    searchBar.className = 'drawio-search-bar';
    searchBar.hidden = true;
    searchBar.innerHTML = `<svg class="ic drawio-search-ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.search}</svg>`;
    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.className = 'drawio-search-input';
    searchInput.placeholder = '搜索节点或连线文字…';
    searchInput.setAttribute('aria-label', '搜索图表节点');
    searchInput.spellcheck = false;
    searchInput.autocomplete = 'off';
    const searchCountEl = document.createElement('span');
    searchCountEl.className = 'drawio-search-count';
    searchCountEl.textContent = '0/0';
    const searchPrevBtn = document.createElement('button');
    searchPrevBtn.type = 'button';
    searchPrevBtn.className = 'vt-btn drawio-icon-btn';
    searchPrevBtn.title = '上一个匹配 (Shift+Enter)';
    searchPrevBtn.setAttribute('aria-label', '上一个匹配');
    searchPrevBtn.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.up}</svg>`;
    const searchNextBtn = document.createElement('button');
    searchNextBtn.type = 'button';
    searchNextBtn.className = 'vt-btn drawio-icon-btn';
    searchNextBtn.title = '下一个匹配 (Enter)';
    searchNextBtn.setAttribute('aria-label', '下一个匹配');
    searchNextBtn.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.down}</svg>`;
    const searchCloseBtn = document.createElement('button');
    searchCloseBtn.type = 'button';
    searchCloseBtn.className = 'vt-btn drawio-icon-btn';
    searchCloseBtn.title = '关闭搜索 (Esc)';
    searchCloseBtn.setAttribute('aria-label', '关闭搜索');
    searchCloseBtn.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${ICON.close}</svg>`;
    searchBar.append(searchInput, searchCountEl, searchPrevBtn, searchNextBtn, searchCloseBtn);

    const viewport = document.createElement('div');
    viewport.className = 'drawio-viewport';
    viewport.tabIndex = 0;
    viewport.setAttribute('role', 'region');
    viewport.setAttribute('aria-label', 'draw.io 离线预览画布');

    offlineWrap.append(toolbar, propBar, connectBanner, searchBar, viewport);

    // 在线模式返回条（仅在用户主动打开在线 draw.io 时显示）
    const onlineBar = document.createElement('div');
    onlineBar.className = 'drawio-online-bar';
    onlineBar.hidden = true;
    const onlineBarTip = document.createElement('span');
    onlineBarTip.className = 'drawio-meta';
    onlineBarTip.textContent = '在线 draw.io 编辑模式（embed.diagrams.net）';
    const backOfflineBtn = document.createElement('button');
    backOfflineBtn.type = 'button';
    backOfflineBtn.className = 'vt-btn';
    setBtnContent(backOfflineBtn, '返回离线预览', ICON.back);
    onlineBar.append(onlineBarTip, backOfflineBtn);

    // 提示/错误/在线加载层（保留 .drawio-notice button 兼容既有测试与错误恢复）
    const notice = document.createElement('div');
    notice.className = 'viewer-msg drawio-notice';
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'vt-btn';
    setBtnContent(retry, '打开在线 draw.io', ICON.globe);
    notice.append(status, retry);
    notice.hidden = true;

    panel.append(offlineWrap, onlineBar, notice);
    parent.append(panel);

    let frame = null;
    let timer = null;
    let loadingPeer = null;
    let ready = false;
    let disposed = false;
    let onlineMode = false;

    let parsedDoc = null;
    let activePageIndex = 0;
    let currentRender = null;
    let scale = 1;
    let tx = 0;
    let ty = 0;
    let userTransformed = false;
    let dragState = null;
    let renderSeq = 0;
    let searchHits = [];
    let searchHitIdx = -1;
    let selectedItem = null;
    let selectedCellId = '';
    let selectedKind = ''; // 'vertex' | 'edge' | ''
    let connectMode = false;
    let connectSourceId = '';
    let spacePanning = false;
    let inlineEditorEl = null;
    let historyStack = [];
    let historyIdx = -1;
    const MAX_HISTORY = 50;
    let localCtxMenu = null;

    const send = (message) => frame?.contentWindow?.postMessage(JSON.stringify(message), origin);

    function currentActivePage() {
      if (!parsedDoc || !parsedDoc.ok) return null;
      return parsedDoc.pages[activePageIndex] || parsedDoc.pages[0] || null;
    }

    function updateHistoryButtons() {
      undoBtn.disabled = historyIdx <= 0;
      redoBtn.disabled = historyIdx < 0 || historyIdx >= historyStack.length - 1;
    }

    function resetHistory(xml) {
      historyStack = xml ? [xml] : [];
      historyIdx = historyStack.length ? 0 : -1;
      updateHistoryButtons();
    }

    function pushHistory(xml) {
      if (!xml) return;
      if (historyIdx >= 0 && historyStack[historyIdx] === xml) {
        updateHistoryButtons();
        return;
      }
      if (historyIdx < historyStack.length - 1) {
        historyStack = historyStack.slice(0, historyIdx + 1);
      }
      historyStack.push(xml);
      if (historyStack.length > MAX_HISTORY) {
        historyStack.shift();
      }
      historyIdx = historyStack.length - 1;
      updateHistoryButtons();
    }

    function getCurrentXml() {
      if (parsedDoc?.xmlDoc) return serializeXmlDoc(parsedDoc.xmlDoc);
      return String(getXml?.() || '');
    }

    function setConnectMode(enabled) {
      connectMode = !!enabled;
      connectSourceId = '';
      connectBtn.classList.toggle('active', connectMode);
      connectBtn.setAttribute('aria-pressed', String(connectMode));
      viewport.classList.toggle('is-connect-mode', connectMode);
      connectBanner.hidden = !connectMode;
      connectBanner.textContent = '连线模式：点击源节点，再点击目标节点（Esc 退出）';
      paintSelectionRing();
    }

    function closeInlineEditor({ commit = false } = {}) {
      const editor = inlineEditorEl;
      if (!editor) return;
      inlineEditorEl = null;
      const cellId = editor.dataset.cellId || '';
      const origText = editor.dataset.origText || '';
      const nextText = editor.value;
      editor.remove();
      if (commit && cellId && nextText !== origText) {
        commitEdit((xmlDoc, page) => patchCellLabel(xmlDoc, page, cellId, nextText), {
          selectId: cellId,
          selectKind: selectedKind || 'vertex',
        });
      }
    }

    function commitEdit(mutator, { selectId = undefined, selectKind = undefined, toastMsg = '' } = {}) {
      const page = currentActivePage();
      if (!parsedDoc?.xmlDoc || !page || !page.ok) return false;
      closeInlineEditor({ commit: false });
      const res = mutator(parsedDoc.xmlDoc, page);
      if (!res) return false;
      const nextXml = serializeXmlDoc(parsedDoc.xmlDoc);
      pushHistory(nextXml);

      // 仅原地重解析当前页，保持缩放平移视口零跳动
      const reparsed = parseGraphModel(page.modelEl);
      Object.assign(page, reparsed);
      const nextSelId = selectId !== undefined ? selectId : selectedCellId;
      const nextSelKind = selectKind !== undefined ? selectKind : selectedKind;
      renderActivePage({ preserveViewport: true, restoreSelectId: nextSelId, restoreSelectKind: nextSelKind });
      onChange?.(nextXml, false);
      if (toastMsg) window.MI?.toast?.(toastMsg, 'ok');
      return res;
    }

    async function applyHistoryXml(xml) {
      if (!xml) return false;
      closeInlineEditor({ commit: false });
      const prevPageIdx = activePageIndex;
      const result = await parseDocument(xml);
      if (disposed || !result.ok) return false;
      parsedDoc = result;
      activePageIndex = Math.min(prevPageIdx, Math.max(0, result.pages.length - 1));
      renderPageTabs();
      renderActivePage({ preserveViewport: true, restoreSelectId: selectedCellId, restoreSelectKind: selectedKind });
      updateHistoryButtons();
      onChange?.(xml, false);
      return true;
    }

    async function undo() {
      if (historyIdx <= 0) return false;
      historyIdx--;
      return applyHistoryXml(historyStack[historyIdx]);
    }

    async function redo() {
      if (historyIdx < 0 || historyIdx >= historyStack.length - 1) return false;
      historyIdx++;
      return applyHistoryXml(historyStack[historyIdx]);
    }

    function saveNow() {
      closeInlineEditor({ commit: true });
      const xml = getCurrentXml();
      if (!xml) return false;
      onChange?.(xml, true);
      window.MI?.toast?.('已保存图表', 'ok');
      return true;
    }

    function computeExportFilename(ext) {
      const page = currentActivePage();
      const base = sanitizeExportName(title || 'diagram', 'diagram');
      const suffix = parsedDoc?.pages?.length > 1 && page?.name
        ? '-' + sanitizeExportName(page.name, 'page')
        : '';
      return `${base}${suffix}.${ext}`;
    }

    function readViewportBg() {
      try {
        return typeof getComputedStyle === 'function' ? getComputedStyle(viewport).backgroundColor : '';
      } catch {
        return '';
      }
    }

    function buildCurrentStandaloneSvg() {
      const page = currentActivePage();
      if (!page || !page.ok || !currentRender?.hasContent) return null;
      return buildStandaloneSvg(page, { isDark: detectThemeDark(), bgColor: readViewportBg() });
    }

    async function copyDiagramPng() {
      const built = buildCurrentStandaloneSvg();
      if (!built) {
        window.MI?.toast?.('当前没有可复制的图表内容', 'err');
        return { ok: false };
      }
      try {
        const blob = await rasterizeSvgToPngBlob(built.svgText, built.width, built.height, { scale: 2 });
        if (typeof navigator !== 'undefined' && navigator.clipboard?.write && typeof ClipboardItem === 'function') {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          window.MI?.toast?.('已复制图表图片到剪贴板', 'ok');
          return { ok: true };
        }
        throw new Error('当前环境不支持剪贴板图片写入');
      } catch (err) {
        window.MI?.toast?.('复制图表图片失败：' + (err?.message || err), 'err');
        return { ok: false, error: err?.message || String(err) };
      }
    }

    async function exportDiagramPng() {
      const built = buildCurrentStandaloneSvg();
      if (!built) {
        window.MI?.toast?.('当前没有可导出的图表内容', 'err');
        return { ok: false };
      }
      try {
        const blob = await rasterizeSvgToPngBlob(built.svgText, built.width, built.height, { scale: 2 });
        const filename = computeExportFilename('png');
        triggerBlobDownload(blob, filename);
        window.MI?.toast?.(`已导出 ${filename}`, 'ok');
        return { ok: true, filename };
      } catch (err) {
        window.MI?.toast?.('导出 PNG 失败：' + (err?.message || err), 'err');
        return { ok: false, error: err?.message || String(err) };
      }
    }

    function exportDiagramSvg() {
      const built = buildCurrentStandaloneSvg();
      if (!built) {
        window.MI?.toast?.('当前没有可导出的图表内容', 'err');
        return { ok: false };
      }
      try {
        const blob = new Blob([built.svgText], { type: 'image/svg+xml;charset=utf-8' });
        const filename = computeExportFilename('svg');
        triggerBlobDownload(blob, filename);
        window.MI?.toast?.(`已导出 ${filename}`, 'ok');
        return { ok: true, filename, svgText: built.svgText };
      } catch (err) {
        window.MI?.toast?.('导出 SVG 失败：' + (err?.message || err), 'err');
        return { ok: false, error: err?.message || String(err) };
      }
    }

    function centerOnBox(box, { minScale = 0.85, desiredScale = null } = {}) {
      if (!box || !currentRender) return;
      const { w, h } = viewportSize();
      const targetScale = desiredScale != null ? desiredScale : Math.max(scale, minScale);
      scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, targetScale));
      tx = w / 2 - box.cx * scale;
      ty = h / 2 - box.cy * scale;
      userTransformed = true;
      applyTransform();
    }

    const escAttr = (val) => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(String(val))
      : String(val).replace(/["\\]/g, '\\$&'));

    function getCellInfoById(cellId, preferredKind = '') {
      const page = currentActivePage();
      if (!page || !cellId) return null;
      const safeId = escAttr(cellId);
      if (preferredKind !== 'edge') {
        const v = page.vertexMap?.get(cellId);
        if (v) {
          const lines = extractPlainLines(v.value, v.style.map.get('html') === '1');
          const el = currentRender?.svg?.querySelector?.(`.drawio-vertex[data-cell-id="${safeId}"]`) || null;
          return {
            id: v.id,
            kind: 'vertex',
            cell: v,
            text: lines.join('\n'),
            el,
            box: { x: v.absX, y: v.absY, w: Math.max(v.w, 24), h: Math.max(v.h, 20), cx: v.cx, cy: v.cy },
          };
        }
      }
      const edge = page.edges?.find((ed) => ed.id === cellId);
      if (edge) {
        const lines = extractPlainLines(edge.value, edge.style.map.get('html') === '1');
        const el = currentRender?.svg?.querySelector?.(`.drawio-edge[data-cell-id="${safeId}"]`) || null;
        const pts = computeEdgePoints(edge, page.vertexMap);
        const mid = pts.length >= 2 ? pointAlongPolyline(pts, 0.5) : { x: 200, y: 150 };
        return {
          id: edge.id,
          kind: 'edge',
          cell: edge,
          text: lines.join('\n'),
          el,
          box: { x: mid.x - 70, y: mid.y - 18, w: 140, h: 36, cx: mid.x, cy: mid.y },
        };
      }
      return null;
    }

    function findTargetCell(targetEl) {
      if (!targetEl || !currentRender) return null;
      const vEl = targetEl.closest?.('.drawio-vertex[data-cell-id]');
      if (vEl) {
        const info = getCellInfoById(vEl.getAttribute('data-cell-id'), 'vertex');
        if (info) return info;
      }
      const lblEl = targetEl.closest?.('.drawio-edge-label[data-edge-id]');
      if (lblEl) {
        const info = getCellInfoById(lblEl.getAttribute('data-edge-id'), 'edge');
        if (info) return info;
      }
      const eEl = targetEl.closest?.('.drawio-edge[data-cell-id]');
      if (eEl) {
        const info = getCellInfoById(eEl.getAttribute('data-cell-id'), 'edge');
        if (info) return info;
      }
      return null;
    }

    function findSearchableItemByEl(targetEl) {
      const cellInfo = findTargetCell(targetEl);
      if (cellInfo) return cellInfo;
      if (!targetEl || !currentRender?.searchableItems?.length) return null;
      const hitEl = targetEl.closest?.('[data-label-text]');
      if (!hitEl) return null;
      return currentRender.searchableItems.find((it) => it.el === hitEl) || null;
    }

    function focusNodeBox(item) {
      if (!item?.box || !currentRender) return;
      const { w, h } = viewportSize();
      const targetW = Math.max(item.box.w, 120);
      const targetH = Math.max(item.box.h, 60);
      const fitNode = Math.min((w * 0.68) / targetW, (h * 0.68) / targetH);
      const desired = Math.max(0.95, Math.min(1.8, fitNode));
      centerOnBox(item.box, { desiredScale: desired });
    }

    function syncPropBar() {
      const info = selectedCellId ? getCellInfoById(selectedCellId, selectedKind) : null;
      if (!info || onlineMode) {
        propBar.hidden = true;
        return;
      }
      propBar.hidden = false;
      const isVertex = info.kind === 'vertex';
      swatchGroup.hidden = !isVertex;
      fillPicker.wrap.hidden = !isVertex;
      fontPicker.wrap.hidden = !isVertex;
      fontSizeGroup.hidden = !isVertex;
      propDupBtn.hidden = !isVertex;
      propFrontBtn.hidden = !isVertex;

      const style = info.cell.style;
      const fillHex = normalizeColor(style.map.get('fillColor'));
      const strokeHex = normalizeColor(style.map.get('strokeColor'));
      const fontHex = normalizeColor(style.map.get('fontColor'));
      fillPicker.inp.value = (fillHex && fillHex.startsWith('#')) ? fillHex : (detectThemeDark() ? '#2a2d34' : '#ffffff');
      strokePicker.inp.value = (strokeHex && strokeHex.startsWith('#')) ? strokeHex : '#6b7280';
      fontPicker.inp.value = (fontHex && fontHex.startsWith('#')) ? fontHex : (detectThemeDark() ? '#e2e8f0' : '#1e293b');
      const fs = Math.max(9, Math.min(64, Number(style.map.get('fontSize')) || 12));
      fontSizeLabel.textContent = String(fs);
    }

    function paintSelectionRing(previewBox = null) {
      if (!currentRender?.highlightLayer) return;
      currentRender.highlightLayer.querySelectorAll('.drawio-select-ring, .drawio-resize-handle, .drawio-connect-ring').forEach((n) => n.remove());
      currentRender.svg?.querySelectorAll?.('.drawio-edge.is-selected').forEach((n) => n.classList.remove('is-selected'));

      if (connectMode && connectSourceId) {
        const srcInfo = getCellInfoById(connectSourceId, 'vertex');
        if (srcInfo?.box) {
          currentRender.highlightLayer.append(svgEl('rect', {
            class: 'drawio-connect-ring',
            x: (srcInfo.box.x - 5).toFixed(1),
            y: (srcInfo.box.y - 5).toFixed(1),
            width: (srcInfo.box.w + 10).toFixed(1),
            height: (srcInfo.box.h + 10).toFixed(1),
            rx: '7',
            ry: '7',
          }));
        }
      }

      if (!selectedCellId) return;
      const info = getCellInfoById(selectedCellId, selectedKind);
      if (!info) return;
      if (info.kind === 'edge') {
        info.el?.classList?.add('is-selected');
        return;
      }
      const box = previewBox || info.box;
      if (!box) return;
      const pad = 3;
      const rx = box.x - pad;
      const ry = box.y - pad;
      const rw = box.w + pad * 2;
      const rh = box.h + pad * 2;
      currentRender.highlightLayer.append(svgEl('rect', {
        class: 'drawio-select-ring',
        x: rx.toFixed(1),
        y: ry.toFixed(1),
        width: rw.toFixed(1),
        height: rh.toFixed(1),
        rx: '5',
        ry: '5',
      }));

      // 8 个角/边 Resize 手柄（屏幕恒定 ~8px 大小，缩放不失真）
      if (!connectMode) {
        const hs = Math.max(5.5, Math.min(20, 8.5 / Math.max(MIN_ZOOM, scale)));
        const half = hs / 2;
        const handles = [
          { dir: 'nw', x: rx, y: ry },
          { dir: 'n', x: rx + rw / 2, y: ry },
          { dir: 'ne', x: rx + rw, y: ry },
          { dir: 'e', x: rx + rw, y: ry + rh / 2 },
          { dir: 'se', x: rx + rw, y: ry + rh },
          { dir: 's', x: rx + rw / 2, y: ry + rh },
          { dir: 'sw', x: rx, y: ry + rh },
          { dir: 'w', x: rx, y: ry + rh / 2 },
        ];
        for (const h of handles) {
          currentRender.highlightLayer.append(svgEl('rect', {
            class: `drawio-resize-handle handle-${h.dir}`,
            'data-resize-handle': h.dir,
            'data-cell-id': info.id,
            x: (h.x - half).toFixed(1),
            y: (h.y - half).toFixed(1),
            width: hs.toFixed(1),
            height: hs.toFixed(1),
            rx: (hs * 0.22).toFixed(1),
            ry: (hs * 0.22).toFixed(1),
            'stroke-width': (1.4 / Math.max(MIN_ZOOM, scale)).toFixed(2),
          }));
        }
      }
    }

    function selectCell(cellId, kind = '') {
      const info = cellId ? getCellInfoById(cellId, kind) : null;
      selectedCellId = info ? info.id : '';
      selectedKind = info ? info.kind : '';
      selectedItem = info || null;
      paintSelectionRing();
      syncPropBar();
      return info;
    }

    function selectItem(item) {
      if (!item) return selectCell('', '');
      return selectCell(item.id, item.kind || '');
    }

    function openInlineEditor(cellId) {
      const info = getCellInfoById(cellId || selectedCellId, selectedKind);
      if (!info) return false;
      closeInlineEditor({ commit: true });
      selectCell(info.id, info.kind);

      const { w: vpW, h: vpH } = viewportSize();
      const box = info.box;
      const sx = box.x * scale + tx;
      const sy = box.y * scale + ty;
      const sw = Math.max(140, Math.min(vpW - 24, box.w * scale + 16));
      const sh = Math.max(40, Math.min(vpH - 24, Math.max(box.h * scale + 8, 44)));
      const left = Math.max(8, Math.min(vpW - sw - 8, sx - (sw - box.w * scale) / 2));
      const top = Math.max(8, Math.min(vpH - sh - 8, sy - (sh - box.h * scale) / 2));

      const ta = document.createElement('textarea');
      ta.className = 'drawio-inline-editor';
      ta.dataset.cellId = info.id;
      ta.dataset.origText = info.text || '';
      ta.value = info.text || '';
      ta.style.left = `${Math.round(left)}px`;
      ta.style.top = `${Math.round(top)}px`;
      ta.style.width = `${Math.round(sw)}px`;
      ta.style.height = `${Math.round(sh)}px`;
      ta.setAttribute('aria-label', '编辑节点文字');
      ta.addEventListener('pointerdown', (ev) => ev.stopPropagation());
      ta.addEventListener('mousedown', (ev) => ev.stopPropagation());
      ta.addEventListener('dblclick', (ev) => ev.stopPropagation());
      ta.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          closeInlineEditor({ commit: false });
          try { viewport.focus({ preventScroll: true }); } catch {}
        } else if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
          ev.preventDefault();
          ev.stopPropagation();
          closeInlineEditor({ commit: true });
          try { viewport.focus({ preventScroll: true }); } catch {}
        }
      });
      ta.addEventListener('blur', () => {
        if (inlineEditorEl === ta) closeInlineEditor({ commit: true });
      });
      inlineEditorEl = ta;
      viewport.appendChild(ta);
      ta.focus();
      ta.select();
      return true;
    }

    function addNewNodeAtCenter() {
      const page = currentActivePage();
      if (!page || !page.ok) return null;
      const { w, h } = viewportSize();
      const cx = (w / 2 - tx) / Math.max(MIN_ZOOM, scale);
      const cy = (h / 2 - ty) / Math.max(MIN_ZOOM, scale);
      const newW = 160;
      const newH = 56;
      let createdId = null;
      commitEdit((xmlDoc, curPage) => {
        createdId = addVertexCell(xmlDoc, curPage, {
          x: cx - newW / 2,
          y: cy - newH / 2,
          width: newW,
          height: newH,
          text: '新节点',
        });
        return !!createdId;
      }, { selectId: createdId, selectKind: 'vertex' });
      if (createdId) selectCell(createdId, 'vertex');
      return createdId;
    }

    function deleteSelectedCell() {
      if (!selectedCellId) return false;
      const targetId = selectedCellId;
      return !!commitEdit((xmlDoc, page) => deleteCell(xmlDoc, page, targetId), {
        selectId: '',
        selectKind: '',
      });
    }

    function duplicateSelectedCell() {
      if (!selectedCellId || selectedKind !== 'vertex') return null;
      let newId = null;
      const targetId = selectedCellId;
      commitEdit((xmlDoc, page) => {
        newId = duplicateCell(xmlDoc, page, targetId, 24);
        return !!newId;
      }, { selectId: newId, selectKind: 'vertex' });
      if (newId) selectCell(newId, 'vertex');
      return newId;
    }

    function patchSelectedStyle(patchMap) {
      if (!selectedCellId) return false;
      const targetId = selectedCellId;
      const targetKind = selectedKind;
      return !!commitEdit((xmlDoc, page) => patchCellStyle(xmlDoc, page, targetId, patchMap), {
        selectId: targetId,
        selectKind: targetKind,
      });
    }

    function nudgeSelected(dx, dy) {
      if (!selectedCellId || selectedKind !== 'vertex') return false;
      const info = getCellInfoById(selectedCellId, 'vertex');
      if (!info) return false;
      return !!commitEdit((xmlDoc, page) => patchCellGeometry(xmlDoc, page, info.id, {
        x: info.box.x + dx,
        y: info.box.y + dy,
      }), { selectId: info.id, selectKind: 'vertex' });
    }

    function paintSearchHighlights({ center = true } = {}) {
      if (!currentRender) return;
      if (currentRender.highlightLayer) {
        currentRender.highlightLayer.querySelectorAll('.drawio-hit-ring').forEach((n) => n.remove());
      }
      for (const item of currentRender.searchableItems || []) {
        item.el?.classList?.remove('drawio-hit', 'drawio-hit-current');
      }
      if (!searchHits.length) {
        searchCountEl.textContent = searchInput.value.trim() ? '0/0' : '';
        searchPrevBtn.disabled = true;
        searchNextBtn.disabled = true;
        return;
      }
      if (searchHitIdx < 0 || searchHitIdx >= searchHits.length) searchHitIdx = 0;
      searchCountEl.textContent = `${searchHitIdx + 1}/${searchHits.length}`;
      searchPrevBtn.disabled = false;
      searchNextBtn.disabled = false;

      searchHits.forEach((hit, idx) => {
        const isCur = idx === searchHitIdx;
        hit.el?.classList?.add('drawio-hit');
        if (isCur) hit.el?.classList?.add('drawio-hit-current');
        if (currentRender.highlightLayer && hit.box) {
          const pad = isCur ? 6 : 4;
          currentRender.highlightLayer.append(svgEl('rect', {
            class: isCur ? 'drawio-hit-ring is-current' : 'drawio-hit-ring',
            x: (hit.box.x - pad).toFixed(1),
            y: (hit.box.y - pad).toFixed(1),
            width: (hit.box.w + pad * 2).toFixed(1),
            height: (hit.box.h + pad * 2).toFixed(1),
            rx: '6',
            ry: '6',
          }));
        }
      });
      const currentHit = searchHits[searchHitIdx];
      if (center && currentHit?.box) centerOnBox(currentHit.box);
    }

    function runNodeSearch(query, { jumpToFirst = true, center = true } = {}) {
      if (typeof query === 'string' && searchInput.value !== query) searchInput.value = query;
      const q = searchInput.value;
      searchHits = currentRender ? searchItems(currentRender.searchableItems, q) : [];
      searchHitIdx = searchHits.length ? (jumpToFirst ? 0 : Math.min(Math.max(0, searchHitIdx), searchHits.length - 1)) : -1;
      paintSearchHighlights({ center });
      return { count: searchHits.length, index: searchHitIdx };
    }

    function stepSearch(delta) {
      if (!searchHits.length) return;
      searchHitIdx = (searchHitIdx + delta + searchHits.length) % searchHits.length;
      paintSearchHighlights();
    }

    function openSearchBar() {
      if (onlineMode) return;
      searchBar.hidden = false;
      searchToggleBtn.classList.add('active');
      searchToggleBtn.setAttribute('aria-pressed', 'true');
      searchInput.focus();
      searchInput.select();
      if (searchInput.value.trim()) runNodeSearch(searchInput.value, { jumpToFirst: true });
    }

    function closeSearchBar() {
      searchBar.hidden = true;
      searchToggleBtn.classList.remove('active');
      searchToggleBtn.setAttribute('aria-pressed', 'false');
      searchInput.value = '';
      searchHits = [];
      searchHitIdx = -1;
      paintSearchHighlights();
    }

    function closeContextMenu() {
      if (localCtxMenu) {
        localCtxMenu.remove();
        localCtxMenu = null;
      }
      const globalMenu = document.getElementById('ctx-menu');
      if (globalMenu && globalMenu.classList.contains('drawio-ctx-menu')) {
        globalMenu.classList.add('hidden');
      }
    }

    function openContextMenu(clientX, clientY, labelText, hitItem = null) {
      closeContextMenu();
      const globalMenu = document.getElementById('ctx-menu');
      let menu = globalMenu;
      if (menu) {
        if (window.App?.resetCtxMenu) window.App.resetCtxMenu('drawio-ctx-menu');
        else { menu.innerHTML = ''; menu.className = 'drawio-ctx-menu hidden'; }
      } else {
        menu = document.createElement('div');
        menu.className = 'diagram-context-menu drawio-ctx-menu hidden';
        document.body.appendChild(menu);
        localCtxMenu = menu;
      }

      const addItem = (label, fn) => {
        const item = document.createElement('div');
        item.className = 'ctx-item';
        item.textContent = label;
        item.onclick = () => {
          closeContextMenu();
          fn();
        };
        menu.appendChild(item);
      };
      const addSep = () => {
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        menu.appendChild(sep);
      };

      if (hitItem) {
        addItem('编辑文字 (双击)', () => openInlineEditor(hitItem.id));
        if (labelText) {
          addItem('复制节点文字', () => {
            if (window.MI?.copyText) {
              window.MI.copyText(labelText);
              window.MI?.toast?.('已复制节点文字', 'ok');
            } else if (navigator.clipboard?.writeText) {
              navigator.clipboard.writeText(labelText).then(() => window.MI?.toast?.('已复制节点文字', 'ok')).catch(() => {});
            }
          });
        }
        if (hitItem.kind === 'vertex') {
          addItem('复制节点 (Ctrl+D)', () => duplicateSelectedCell());
          addItem('置于顶层', () => commitEdit((d, p) => reorderCell(d, p, hitItem.id, 'front'), { selectId: hitItem.id, selectKind: 'vertex' }));
          addItem('置于底层', () => commitEdit((d, p) => reorderCell(d, p, hitItem.id, 'back'), { selectId: hitItem.id, selectKind: 'vertex' }));
          if (hitItem.box) {
            addItem('放大聚焦此节点', () => {
              selectCell(hitItem.id, hitItem.kind);
              focusNodeBox(hitItem);
            });
          }
        }
        addItem('删除 (Delete)', () => deleteSelectedCell());
        addSep();
      } else {
        addItem('在此新增节点', () => addNewNodeAtCenter());
        addSep();
      }
      addItem('复制整图 PNG', () => { void copyDiagramPng(); });
      addItem('导出 PNG 图片', () => { void exportDiagramPng(); });
      addItem('导出 SVG 矢量图', () => { exportDiagramSvg(); });
      addSep();
      addItem('搜索节点 (Ctrl+F)', () => openSearchBar());
      addItem('适应画面 (Ctrl+0)', () => fitToView());

      menu.style.visibility = 'hidden';
      menu.classList.remove('hidden');
      const mw = menu.offsetWidth || 180;
      const mh = menu.offsetHeight || 160;
      menu.style.left = Math.max(8, Math.min(clientX, window.innerWidth - mw - 8)) + 'px';
      menu.style.top = Math.max(8, Math.min(clientY, window.innerHeight - mh - 8)) + 'px';
      menu.style.visibility = '';
    }

    function applyTransform() {
      if (!currentRender?.stage) return;
      currentRender.stage.setAttribute(
        'transform',
        `translate(${tx.toFixed(1)}, ${ty.toFixed(1)}) scale(${scale.toFixed(4)})`
      );
      zoomPctBtn.textContent = `${Math.round(scale * 100)}%`;
      if (selectedCellId && selectedKind === 'vertex' && !dragState) {
        paintSelectionRing();
      }
    }

    function viewportSize() {
      const rect = viewport.getBoundingClientRect ? viewport.getBoundingClientRect() : null;
      const host = panel.parentElement;
      const hostRect = host?.getBoundingClientRect ? host.getBoundingClientRect() : null;
      const rawW = (rect && rect.width > 40) ? rect.width : (viewport.clientWidth > 40 ? viewport.clientWidth : 0);
      const rawH = (rect && rect.height > 40) ? rect.height : (viewport.clientHeight > 40 ? viewport.clientHeight : 0);
      const hostW = (hostRect && hostRect.width > 40) ? hostRect.width : 0;
      const w = rawW > 40 ? (hostW > 40 ? Math.min(rawW, hostW) : rawW) : 960;
      const h = rawH > 40 ? rawH : 560;
      return { w, h, valid: rawW > 40 && rawH > 40 };
    }

    function measureEffectiveBounds() {
      const base = currentRender?.bounds;
      if (!base) return null;
      let minX = base.minX;
      let minY = base.minY;
      let maxX = base.maxX;
      let maxY = base.maxY;
      try {
        // 真实浏览器中合并 SVG 实际绘制包围盒，防止超长文字或标签在边缘被裁切
        const stage = currentRender?.stage;
        if (stage && typeof stage.getBBox === 'function') {
          const bb = stage.getBBox();
          if (bb && Number.isFinite(bb.x) && Number.isFinite(bb.width) && bb.width > 0 && bb.height > 0) {
            minX = Math.min(minX, bb.x);
            minY = Math.min(minY, bb.y);
            maxX = Math.max(maxX, bb.x + bb.width);
            maxY = Math.max(maxY, bb.y + bb.height);
          }
        }
      } catch {}
      return {
        minX,
        minY,
        maxX,
        maxY,
        width: Math.max(1, maxX - minX),
        height: Math.max(1, maxY - minY),
      };
    }

    function fitToView() {
      if (!currentRender) return;
      const { w, h } = viewportSize();
      const pad = 32;
      const b = measureEffectiveBounds() || currentRender.bounds;
      const contentW = b.width + pad * 2;
      const contentH = b.height + pad * 2;
      const nextScale = Math.max(MIN_ZOOM, Math.min(1.5, Math.min(w / contentW, h / contentH) * 0.94));
      scale = nextScale;
      tx = (w - contentW * scale) / 2 - (b.minX - pad) * scale;
      ty = (h - contentH * scale) / 2 - (b.minY - pad) * scale;
      userTransformed = false;
      applyTransform();
    }

    function zoomAt(factor, clientX, clientY) {
      if (!currentRender) return;
      const nextScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, scale * factor));
      if (Math.abs(nextScale - scale) < 1e-4) return;
      const rect = viewport.getBoundingClientRect ? viewport.getBoundingClientRect() : { left: 0, top: 0, width: 960, height: 560 };
      const px = clientX != null ? clientX - rect.left : (rect.width || 960) / 2;
      const py = clientY != null ? clientY - rect.top : (rect.height || 560) / 2;
      const ratio = nextScale / scale;
      tx = px - (px - tx) * ratio;
      ty = py - (py - ty) * ratio;
      scale = nextScale;
      userTransformed = true;
      applyTransform();
    }

    function renderActivePage({ preserveViewport = false, restoreSelectId = '', restoreSelectKind = '' } = {}) {
      if (!parsedDoc || !parsedDoc.ok) return;
      const page = parsedDoc.pages[activePageIndex] || parsedDoc.pages[0];
      if (!page) return;
      closeInlineEditor({ commit: false });
      viewport.innerHTML = '';

      if (!page.ok) {
        currentRender = null;
        selectCell('', '');
        notice.hidden = false;
        status.textContent = page.error || '当前页面无法离线解析，可切换到「查看源码」或打开在线 draw.io。';
        setBtnContent(retry, '打开在线 draw.io', ICON.globe);
        retry.hidden = false;
        metaLabel.textContent = `${page.name} · 解析受限`;
        return;
      }

      const rendered = renderSvg(page, { isDark: detectThemeDark() });
      currentRender = rendered;

      if (!rendered.hasContent) {
        selectCell('', '');
        notice.hidden = false;
        status.textContent = '当前 draw.io 图表为空白，可点击上方「+ 节点」开始绘制或打开在线 draw.io。';
        setBtnContent(retry, '打开在线 draw.io', ICON.globe);
        retry.hidden = false;
        metaLabel.textContent = `${page.name} · 空图表`;
        return;
      }

      notice.hidden = true;
      viewport.append(rendered.svg);
      const countText = `${rendered.stats.vertices} 节点 · ${rendered.stats.edges} 连线`;
      metaLabel.textContent = parsedDoc.pages.length > 1 ? countText : `${page.name || title || '图表'} · ${countText}`;
      if (preserveViewport) {
        applyTransform();
      } else {
        fitToView();
      }
      if (restoreSelectId) {
        selectCell(restoreSelectId, restoreSelectKind);
      } else {
        selectCell('', '');
      }
      if (!searchBar.hidden && searchInput.value.trim()) {
        runNodeSearch(searchInput.value, { jumpToFirst: false, center: false });
      }
      if (!preserveViewport && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (!disposed && !onlineMode && !userTransformed && currentRender === rendered) fitToView();
        });
      }
    }

    function renderPageTabs() {
      pagesBar.innerHTML = '';
      if (!parsedDoc?.pages || parsedDoc.pages.length <= 1) {
        pagesBar.hidden = true;
        return;
      }
      pagesBar.hidden = false;
      parsedDoc.pages.forEach((p, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'drawio-page-tab' + (idx === activePageIndex ? ' active' : '');
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', idx === activePageIndex ? 'true' : 'false');
        btn.textContent = p.name;
        btn.onclick = () => {
          if (activePageIndex === idx) return;
          activePageIndex = idx;
          renderPageTabs();
          renderActivePage();
        };
        pagesBar.append(btn);
      });
    }

    async function loadOffline() {
      const seq = ++renderSeq;
      onlineMode = false;
      onlineBar.hidden = true;
      offlineWrap.hidden = false;
      const xml = String(getXml?.() || '');
      const result = await parseDocument(xml);
      if (disposed || seq !== renderSeq || onlineMode) return;
      parsedDoc = result;
      activePageIndex = 0;

      if (!result.ok) {
        currentRender = null;
        viewport.innerHTML = '';
        pagesBar.hidden = true;
        metaLabel.textContent = title || 'draw.io';
        notice.hidden = false;
        status.textContent = result.error || '此文件使用 draw.io 图表格式，可切换到「查看源码」或打开在线编辑器。';
        setBtnContent(retry, '打开在线 draw.io', ICON.globe);
        retry.hidden = false;
        return;
      }

      renderPageTabs();
      renderActivePage();
      resetHistory(xml);
    }

    // 交互绑定：工具栏基础编辑、浮动样式条、节点搜索、复制导出、右键菜单、快捷键与画布拖拽/编辑
    addNodeBtn.onclick = () => addNewNodeAtCenter();
    connectBtn.onclick = () => setConnectMode(!connectMode);
    undoBtn.onclick = () => { void undo(); };
    redoBtn.onclick = () => { void redo(); };

    swatchGroup.addEventListener('click', (e) => {
      const dot = e.target?.closest?.('.drawio-swatch-dot');
      if (!dot) return;
      patchSelectedStyle({
        fillColor: dot.dataset.fill,
        strokeColor: dot.dataset.stroke,
        fontColor: dot.dataset.font,
      });
    });
    fillPicker.inp.addEventListener('change', () => patchSelectedStyle({ fillColor: fillPicker.inp.value }));
    strokePicker.inp.addEventListener('change', () => patchSelectedStyle({ strokeColor: strokePicker.inp.value }));
    fontPicker.inp.addEventListener('change', () => patchSelectedStyle({ fontColor: fontPicker.inp.value }));
    const stepFontSize = (delta) => {
      const cur = Number(fontSizeLabel.textContent) || 12;
      const next = Math.max(9, Math.min(48, cur + delta));
      patchSelectedStyle({ fontSize: String(next) });
    };
    fontDecBtn.onclick = () => stepFontSize(-2);
    fontIncBtn.onclick = () => stepFontSize(2);
    propEditBtn.onclick = () => openInlineEditor(selectedCellId);
    propDupBtn.onclick = () => duplicateSelectedCell();
    propFrontBtn.onclick = () => {
      if (!selectedCellId || selectedKind !== 'vertex') return;
      commitEdit((d, p) => reorderCell(d, p, selectedCellId, 'front'), { selectId: selectedCellId, selectKind: 'vertex' });
    };
    propDelBtn.onclick = () => deleteSelectedCell();

    searchToggleBtn.onclick = () => {
      if (searchBar.hidden) openSearchBar();
      else closeSearchBar();
    };
    searchInput.addEventListener('input', (e) => {
      if (e.isComposing) return;
      runNodeSearch(searchInput.value, { jumpToFirst: true });
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        stepSearch(e.shiftKey ? -1 : 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSearchBar();
        viewport.focus({ preventScroll: true });
      }
    });
    searchPrevBtn.onclick = () => stepSearch(-1);
    searchNextBtn.onclick = () => stepSearch(1);
    searchCloseBtn.onclick = () => {
      closeSearchBar();
      viewport.focus({ preventScroll: true });
    };

    copyImgBtn.onclick = () => { void copyDiagramPng(); };
    exportPngBtn.onclick = () => { void exportDiagramPng(); };
    exportSvgBtn.onclick = () => { exportDiagramSvg(); };

    zoomOutBtn.onclick = () => zoomAt(1 / 1.2);
    zoomInBtn.onclick = () => zoomAt(1.2);
    zoomPctBtn.onclick = () => {
      if (!currentRender) return;
      const { w, h } = viewportSize();
      const b = currentRender.bounds;
      scale = 1;
      tx = (w - b.width) / 2 - b.minX;
      ty = (h - b.height) / 2 - b.minY;
      userTransformed = true;
      applyTransform();
    };
    fitBtn.onclick = () => fitToView();

    viewport.addEventListener('wheel', (e) => {
      if (!currentRender) return;
      e.preventDefault();
      e.stopPropagation();
      const modeMult = e.deltaMode === 1 ? 32 : (e.deltaMode === 2 ? 240 : 1);
      const dx = (Number(e.deltaX) || 0) * modeMult;
      const dy = (Number(e.deltaY) || 0) * modeMult;
      if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
        tx -= (dx || dy);
        userTransformed = true;
        applyTransform();
        return;
      }
      if (!dy) return;
      // 按幅度平滑指数缩放：普通滚轮一格约 1.2x，触摸板双指细腻跟手不抽风
      const clamped = Math.max(-240, Math.min(240, dy));
      const factor = Math.exp(-clamped * 0.0018);
      zoomAt(factor, e.clientX, e.clientY);
    }, { passive: false });

    const beginDrag = (e, pointerId = null) => {
      closeContextMenu();
      if (inlineEditorEl && e.target === inlineEditorEl) return;
      if ((e.button !== 0 && e.button !== 1) || !currentRender) return;
      closeInlineEditor({ commit: true });
      e.preventDefault(); // 阻断 Chromium 原生 SVG 拖拽/文字选区，防止吞掉后续 move/up
      onFocus?.();
      try { viewport.focus({ preventScroll: true }); } catch {}

      const handleEl = e.button === 0 ? e.target?.closest?.('[data-resize-handle]') : null;
      const hitCell = (e.button === 0 && !spacePanning && !handleEl) ? findTargetCell(e.target) : null;

      // 连线模式：左键点击顶点依次选定源节点与目标节点
      if (connectMode && e.button === 0 && !spacePanning) {
        if (hitCell && hitCell.kind === 'vertex') {
          if (!connectSourceId) {
            connectSourceId = hitCell.id;
            connectBanner.textContent = `已选起点「${(hitCell.text || hitCell.id).slice(0, 16)}」，请点击目标节点连线（Esc 取消）`;
            paintSelectionRing();
          } else if (connectSourceId === hitCell.id) {
            connectSourceId = '';
            connectBanner.textContent = '连线模式：点击源节点，再点击目标节点（Esc 退出）';
            paintSelectionRing();
          } else {
            const srcId = connectSourceId;
            const tgtId = hitCell.id;
            connectSourceId = '';
            let edgeId = null;
            commitEdit((xmlDoc, page) => {
              edgeId = addEdgeCell(xmlDoc, page, srcId, tgtId);
              return !!edgeId;
            }, { selectId: '', selectKind: '', toastMsg: '已添加连线' });
            if (edgeId) selectCell(edgeId, 'edge');
            connectBanner.textContent = '连线模式：可继续点击下一组节点，或按 Esc 退出';
          }
          return;
        }
      }

      if (handleEl) {
        const dir = handleEl.getAttribute('data-resize-handle') || 'se';
        const cid = handleEl.getAttribute('data-cell-id') || selectedCellId;
        const info = getCellInfoById(cid, 'vertex');
        if (info) {
          dragState = {
            mode: 'resize',
            dir,
            cellId: info.id,
            origBox: { ...info.box },
            previewBox: { ...info.box },
            pointerId,
            startX: e.clientX,
            startY: e.clientY,
            moved: false,
            target: e.target,
          };
          if (pointerId != null && typeof viewport.setPointerCapture === 'function') {
            try { viewport.setPointerCapture(pointerId); } catch {}
          }
          return;
        }
      }

      if (hitCell && hitCell.kind === 'vertex') {
        dragState = {
          mode: 'move-vertex',
          cellId: hitCell.id,
          cellEl: hitCell.el,
          origTransform: hitCell.el?.getAttribute('transform') || '',
          origBox: { ...hitCell.box },
          previewBox: { ...hitCell.box },
          pointerId,
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
          target: e.target,
        };
        if (pointerId != null && typeof viewport.setPointerCapture === 'function') {
          try { viewport.setPointerCapture(pointerId); } catch {}
        }
        return;
      }

      dragState = {
        mode: 'pan',
        hitEdgeId: hitCell?.kind === 'edge' ? hitCell.id : '',
        pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startTx: tx,
        startTy: ty,
        moved: false,
        target: e.target,
      };
      if (pointerId != null && typeof viewport.setPointerCapture === 'function') {
        try { viewport.setPointerCapture(pointerId); } catch {}
      }
      viewport.classList.add('dragging');
    };

    const moveDrag = (e) => {
      if (!dragState) return;
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      if (!dragState.moved && Math.hypot(dx, dy) > 3) {
        dragState.moved = true;
        if (dragState.mode === 'move-vertex' && selectedCellId !== dragState.cellId) {
          selectCell(dragState.cellId, 'vertex');
        }
      }
      if (!dragState.moved) return;

      if (dragState.mode === 'move-vertex') {
        const sdx = dx / Math.max(MIN_ZOOM, scale);
        const sdy = dy / Math.max(MIN_ZOOM, scale);
        const nx = dragState.origBox.x + sdx;
        const ny = dragState.origBox.y + sdy;
        dragState.previewBox = { ...dragState.origBox, x: nx, y: ny, cx: nx + dragState.origBox.w / 2, cy: ny + dragState.origBox.h / 2 };
        if (dragState.cellEl) {
          const baseTf = dragState.origTransform ? ` ${dragState.origTransform}` : '';
          dragState.cellEl.setAttribute('transform', `translate(${sdx.toFixed(1)}, ${sdy.toFixed(1)})${baseTf}`);
        }
        paintSelectionRing(dragState.previewBox);
        return;
      }

      if (dragState.mode === 'resize') {
        const sdx = dx / Math.max(MIN_ZOOM, scale);
        const sdy = dy / Math.max(MIN_ZOOM, scale);
        const ob = dragState.origBox;
        let nx = ob.x;
        let ny = ob.y;
        let nw = ob.w;
        let nh = ob.h;
        const dir = dragState.dir;
        if (dir.includes('e')) nw = Math.max(24, ob.w + sdx);
        if (dir.includes('s')) nh = Math.max(20, ob.h + sdy);
        if (dir.includes('w')) {
          const maxShift = ob.w - 24;
          const shift = Math.min(maxShift, sdx);
          nx = ob.x + shift;
          nw = ob.w - shift;
        }
        if (dir.includes('n')) {
          const maxShift = ob.h - 20;
          const shift = Math.min(maxShift, sdy);
          ny = ob.y + shift;
          nh = ob.h - shift;
        }
        dragState.previewBox = { x: nx, y: ny, w: nw, h: nh, cx: nx + nw / 2, cy: ny + nh / 2 };
        paintSelectionRing(dragState.previewBox);
        return;
      }

      tx = dragState.startTx + dx;
      ty = dragState.startTy + dy;
      userTransformed = true;
      applyTransform();
    };

    const endDrag = (e) => {
      if (!dragState) return;
      const finished = dragState;
      dragState = null;
      if (finished.pointerId != null && typeof viewport.releasePointerCapture === 'function') {
        try { viewport.releasePointerCapture(finished.pointerId); } catch {}
      }
      viewport.classList.remove('dragging');
      if (e && e.type === 'pointercancel') {
        if (finished.mode === 'move-vertex' && finished.cellEl) {
          if (finished.origTransform) finished.cellEl.setAttribute('transform', finished.origTransform);
          else finished.cellEl.removeAttribute('transform');
        }
        paintSelectionRing();
        return;
      }
      if (finished.mode === 'move-vertex') {
        if (finished.moved) {
          commitEdit((xmlDoc, page) => patchCellGeometry(xmlDoc, page, finished.cellId, {
            x: finished.previewBox.x,
            y: finished.previewBox.y,
          }), { selectId: finished.cellId, selectKind: 'vertex' });
        } else {
          selectCell(finished.cellId, 'vertex');
        }
        return;
      }
      if (finished.mode === 'resize') {
        if (finished.moved) {
          commitEdit((xmlDoc, page) => patchCellGeometry(xmlDoc, page, finished.cellId, {
            x: finished.previewBox.x,
            y: finished.previewBox.y,
            width: finished.previewBox.w,
            height: finished.previewBox.h,
          }), { selectId: finished.cellId, selectKind: 'vertex' });
        }
        return;
      }
      if (!finished.moved) {
        if (finished.hitEdgeId) selectCell(finished.hitEdgeId, 'edge');
        else selectCell('', '');
      }
    };

    if (typeof window !== 'undefined' && 'PointerEvent' in window) {
      viewport.addEventListener('pointerdown', (e) => beginDrag(e, e.pointerId));
      viewport.addEventListener('pointermove', (e) => {
        if (dragState && dragState.pointerId === e.pointerId) moveDrag(e);
      });
      viewport.addEventListener('pointerup', (e) => {
        if (dragState && dragState.pointerId === e.pointerId) endDrag(e);
      });
      viewport.addEventListener('pointercancel', (e) => {
        if (dragState && dragState.pointerId === e.pointerId) endDrag(e);
      });
    }
    // 兼容仅派发 MouseEvent 的测试/旧环境
    viewport.addEventListener('mousedown', (e) => {
      if (dragState) return;
      beginDrag(e, null);
    });

    viewport.addEventListener('contextmenu', (e) => {
      if (!currentRender || onlineMode) return;
      e.preventDefault();
      e.stopPropagation();
      onFocus?.();
      const hitItem = findTargetCell(e.target) || findSearchableItemByEl(e.target);
      const labelText = hitItem?.text || e.target?.closest?.('[data-label-text]')?.getAttribute('data-label-text') || '';
      if (hitItem) selectCell(hitItem.id, hitItem.kind);
      openContextMenu(e.clientX, e.clientY, labelText, hitItem);
    });

    panel.addEventListener('keydown', (e) => {
      if (onlineMode || e.isComposing) return;
      const activeTag = document.activeElement?.tagName;
      const inInput = document.activeElement === searchInput || document.activeElement === inlineEditorEl || activeTag === 'INPUT' || activeTag === 'TEXTAREA';
      const mod = e.ctrlKey || e.metaKey;
      const k = (e.key || '').toLowerCase();
      if (mod && !e.altKey && k === 'f') {
        e.preventDefault();
        e.stopPropagation();
        openSearchBar();
        return;
      }
      if (mod && !e.altKey && k === 's') {
        e.preventDefault();
        e.stopPropagation();
        saveNow();
        return;
      }
      if (inInput) return;

      if (e.code === 'Space' && !mod && !e.altKey) {
        if (!spacePanning) {
          spacePanning = true;
          viewport.classList.add('is-space-pan');
        }
        e.preventDefault();
        return;
      }
      if (mod && !e.altKey && k === 'z') {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) void redo();
        else void undo();
        return;
      }
      if (mod && !e.altKey && k === 'y') {
        e.preventDefault();
        e.stopPropagation();
        void redo();
        return;
      }
      if (mod && !e.altKey && k === 'd' && selectedCellId && selectedKind === 'vertex') {
        e.preventDefault();
        e.stopPropagation();
        duplicateSelectedCell();
        return;
      }
      if (mod && !e.altKey && k === 'c' && selectedItem?.text) {
        e.preventDefault();
        e.stopPropagation();
        if (window.MI?.copyText) {
          window.MI.copyText(selectedItem.text);
          window.MI?.toast?.('已复制节点文字', 'ok');
        } else if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(selectedItem.text).then(() => window.MI?.toast?.('已复制节点文字', 'ok')).catch(() => {});
        }
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !mod && !e.altKey && selectedCellId) {
        e.preventDefault();
        e.stopPropagation();
        deleteSelectedCell();
        return;
      }
      if (!mod && !e.altKey && selectedCellId && selectedKind === 'vertex' && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? 10 : 2;
        if (e.key === 'ArrowUp') nudgeSelected(0, -step);
        else if (e.key === 'ArrowDown') nudgeSelected(0, step);
        else if (e.key === 'ArrowLeft') nudgeSelected(-step, 0);
        else if (e.key === 'ArrowRight') nudgeSelected(step, 0);
        return;
      }
      if (mod && !e.altKey && (k === '=' || k === '+' || e.code === 'Equal' || e.code === 'NumpadAdd')) {
        e.preventDefault();
        e.stopPropagation();
        zoomAt(1.2);
      } else if (mod && !e.altKey && (k === '-' || k === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract')) {
        e.preventDefault();
        e.stopPropagation();
        zoomAt(1 / 1.2);
      } else if (mod && !e.altKey && (k === '0' || e.code === 'Digit0' || e.code === 'Numpad0')) {
        e.preventDefault();
        e.stopPropagation();
        fitToView();
      } else if (e.key === 'Escape') {
        if (connectMode) {
          e.preventDefault();
          e.stopPropagation();
          setConnectMode(false);
        } else if (inlineEditorEl) {
          e.preventDefault();
          e.stopPropagation();
          closeInlineEditor({ commit: false });
        } else if (!searchBar.hidden) {
          e.preventDefault();
          e.stopPropagation();
          closeSearchBar();
        } else if (selectedCellId) {
          e.preventDefault();
          e.stopPropagation();
          selectCell('', '');
        }
      }
    });

    const onWindowKeyUp = (e) => {
      if (e.code === 'Space' && spacePanning) {
        spacePanning = false;
        viewport.classList.remove('is-space-pan');
      }
    };

    const onWindowPointerDown = (e) => {
      if (localCtxMenu && !localCtxMenu.contains(e.target)) closeContextMenu();
    };

    const onWindowMouseMove = (e) => {
      if (dragState && dragState.pointerId == null) moveDrag(e);
    };
    const onWindowMouseUp = (e) => {
      if (dragState && dragState.pointerId == null) endDrag(e);
    };
    viewport.addEventListener('dblclick', (e) => {
      if (!currentRender) return;
      if (e.target === inlineEditorEl) return;
      const hitCell = findTargetCell(e.target);
      if (hitCell) {
        openInlineEditor(hitCell.id);
      } else {
        selectCell('', '');
        fitToView();
      }
    });

    // 在线 draw.io iframe 流程（保持与原实现 100% 一致）
    function resetFrame() {
      clearTimeout(timer);
      frame?.remove();
      frame = null;
      loadingPeer = null;
      ready = false;
    }
    function showError(message, canRetry) {
      resetFrame();
      notice.hidden = false;
      status.textContent = '图表未载入';
      retry.hidden = !canRetry;
      window.MI?.toast?.(message, 'err');
    }
    function waitForEditor() {
      clearTimeout(timer);
      timer = setTimeout(() => showError('draw.io 加载超时。请检查网络，也可切换到「查看源码」。', true), 20000);
    }
    function start() {
      resetFrame();
      const xml = String(getXml?.() || '');
      if (xml.trim() && !isDiagram(xml)) {
        showError('无法识别图表 XML。可切换到「查看源码」检查内容。', false);
        return;
      }
      onlineMode = true;
      offlineWrap.hidden = true;
      onlineBar.hidden = false;
      notice.hidden = false;
      status.textContent = '正在连接 draw.io…';
      setBtnContent(retry, '重试加载', ICON.retry);
      retry.hidden = true;
      frame = document.createElement('iframe');
      frame.title = 'draw.io 画布';
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-downloads');
      frame.referrerPolicy = 'no-referrer';
      frame.addEventListener('focus', () => onFocus?.());
      frame.src = url;
      panel.append(frame);
      waitForEditor();
    }
    function returnToOffline() {
      resetFrame();
      void loadOffline();
    }
    function receive(event) {
      if (!frame || !panel.isConnected || event.origin !== origin || event.source !== frame.contentWindow || typeof event.data !== 'string') return;
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message?.event === 'init') {
        if (loadingPeer === event.source) return;
        // 分屏移动视图容器会重建 iframe 的浏览上下文，重新载入标签里最新的 XML。
        loadingPeer = event.source;
        ready = false;
        waitForEditor();
        send({ action: 'load', xml: getXml(), title, autosave: 1 });
      } else if (message?.event === 'load' && loadingPeer === event.source) {
        if (message.error) {
          showError('draw.io 无法打开图表。可切换到「查看源码」检查内容。', true);
          return;
        }
        clearTimeout(timer);
        loadingPeer = null;
        ready = true;
        notice.hidden = true;
      } else if (ready && (message?.event === 'save' || message?.event === 'autosave')) {
        if (isDiagram(message.xml)) onChange?.(message.xml, message.event === 'save');
        else if (message.event === 'save') send({ action: 'status', message: '图表内容无效，原文件已保留', modified: true });
      }
    }

    // 跨域画布获得焦点时，鼠标事件不会冒泡到编辑组。
    function frameFocus() {
      if (frame && document.activeElement === frame) onFocus?.();
    }

    let resizeObserver = null;
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(() => {
        if (!disposed && !onlineMode && !userTransformed && currentRender) fitToView();
      });
      resizeObserver.observe(viewport);
    }

    let themeObserver = null;
    let themeUnsub = null;
    {
      let lastDark = detectThemeDark();
      const onThemeChange = () => {
        const nextDark = detectThemeDark();
        if (nextDark !== lastDark) {
          lastDark = nextDark;
          if (!disposed && !onlineMode && parsedDoc?.ok) {
            renderActivePage({
              preserveViewport: userTransformed,
              restoreSelectId: selectedCellId,
              restoreSelectKind: selectedKind,
            });
          }
        }
      };
      if (window.ThemeBus?.onThemeChange) {
        themeUnsub = window.ThemeBus.onThemeChange(onThemeChange);
      } else if (typeof MutationObserver === 'function' && document.body) {
        themeObserver = new MutationObserver(onThemeChange);
        themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      }
    }

    window.addEventListener('blur', frameFocus);
    window.addEventListener('message', receive);
    window.addEventListener('mousemove', onWindowMouseMove);
    window.addEventListener('mouseup', onWindowMouseUp);
    window.addEventListener('pointerdown', onWindowPointerDown);
    window.addEventListener('keyup', onWindowKeyUp);

    onlineBtn.onclick = start;
    retry.onclick = start;
    backOfflineBtn.onclick = returnToOffline;

    panel.previewDispose = () => {
      disposed = true;
      closeInlineEditor({ commit: false });
      closeContextMenu();
      resetFrame();
      resizeObserver?.disconnect();
      themeUnsub?.();
      themeObserver?.disconnect();
      window.removeEventListener('message', receive);
      window.removeEventListener('blur', frameFocus);
      window.removeEventListener('mousemove', onWindowMouseMove);
      window.removeEventListener('mouseup', onWindowMouseUp);
      window.removeEventListener('pointerdown', onWindowPointerDown);
      window.removeEventListener('keyup', onWindowKeyUp);
      onDispose?.();
    };
    panel.setSaveStatus = (message, modified) => {
      if (ready) send({ action: 'status', message, modified });
    };
    panel.fitToView = fitToView;
    panel.openSearch = openSearchBar;
    panel.closeSearch = closeSearchBar;
    panel.searchNodes = runNodeSearch;
    panel.stepSearch = stepSearch;
    panel.buildStandaloneSvg = buildCurrentStandaloneSvg;
    panel.copyPng = copyDiagramPng;
    panel.exportPng = exportDiagramPng;
    panel.exportSvg = exportDiagramSvg;
    panel.addNode = addNewNodeAtCenter;
    panel.setConnectMode = setConnectMode;
    panel.undo = undo;
    panel.redo = redo;
    panel.saveNow = saveNow;
    panel.getCurrentXml = getCurrentXml;
    panel.selectCell = selectCell;
    panel.getSelectedCellId = () => selectedCellId;
    panel.deleteSelected = deleteSelectedCell;
    panel.duplicateSelected = duplicateSelectedCell;
    panel.openInlineEditor = openInlineEditor;
    panel.patchSelectedStyle = patchSelectedStyle;
    panel.getHistoryInfo = () => ({ length: historyStack.length, index: historyIdx });
    panel.readyPromise = loadOffline();

    return panel;
  }

  return {
    mount,
    parseDocument,
    renderSvg,
    buildStandaloneSvg,
    resolveSafeImageHref,
    searchItems,
    patchCellGeometry,
    patchCellLabel,
    patchCellStyle,
    addVertexCell,
    addEdgeCell,
    deleteCell,
    duplicateCell,
    reorderCell,
    serializeXmlDoc,
    isDiagram,
  };
})();
window.DrawioEditor = DrawioEditor;
