// mermaid-interactive.js —— Mermaid 全屏查看器动态交互探索模块
// 能力：节点/分组/连线点击高亮（1 跳直连 / 全链路 / 仅上游 / 仅下游）、边标签联动、
//       极净隐藏无关项、右上角关系小卡（上下游跳转）、聚焦居中、右下角缩略图小地图。
// 支持 flowchart / graph（含 ELK）、stateDiagram、classDiagram、erDiagram、sequenceDiagram。
function initMermaidInteractive() {
  const MI = (window.MI = window.MI || {});
  const MINIMAP_COLLAPSED_KEY = 'myide-mmd-minimap-collapsed';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const MODE_OPTIONS = [
    { id: 'direct', label: '直连', title: '直连上下游（1 跳，快捷键 1）' },
    { id: 'chain', label: '全链路', title: '递归整条上下游链路（快捷键 2）' },
    { id: 'upstream', label: '上游', title: '仅追溯上游输入来源（快捷键 3）' },
    { id: 'downstream', label: '下游', title: '仅追踪下游输出去向（快捷键 4）' },
  ];

  // ---------- 1. 纯逻辑解析与图拓扑计算（同时供单测直接验证） ----------

  function stripFrontmatterAndComments(code) {
    let raw = String(code || '').replace(/^\uFEFF/, '');
    const fm = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw);
    if (fm) raw = raw.slice(fm[0].length);
    raw = raw.replace(/%%\{[\s\S]*?\}%%/g, '');
    return raw
      .split(/\r?\n/)
      .map((line) => line.replace(/%%.*$/, ''))
      .join('\n');
  }

  function detectDiagramKind(code, svg) {
    const cleaned = stripFrontmatterAndComments(code);
    const lines = cleaned.split(/\r?\n/);
    for (const rawLine of lines) {
      const t = rawLine.trim();
      if (!t) continue;
      if (/^(?:flowchart|graph)(?:\s|$)/i.test(t)) return 'flowchart';
      if (/^stateDiagram(?:-v2)?\b/i.test(t)) return 'state';
      if (/^classDiagram(?:-v2)?\b/i.test(t)) return 'class';
      if (/^erDiagram\b/i.test(t)) return 'er';
      if (/^sequenceDiagram\b/i.test(t)) return 'sequence';
      break;
    }
    if (svg && typeof svg.querySelector === 'function') {
      if (svg.querySelector('.actor, line.actor-line, .messageLine0, .messageLine1')) return 'sequence';
      if (svg.querySelector('.statediagram-state, .statediagram-cluster')) return 'state';
      if (svg.querySelector('.er.entityBox, g[id^="entity-"], path.er.relationshipLine')) return 'er';
      if (svg.querySelector('.classGroup, g[id^="classId-"], path.relation')) return 'class';
      if (svg.querySelector('g.node, g.edgePaths, path.flowchart-link')) return 'flowchart';
    }
    return 'other';
  }

  function parseSubgraphHeader(rest) {
    const s = String(rest || '').trim();
    if (!s) return null;
    // subgraph "标题" 或 subgraph '标题'
    const qOnly = /^(?:"([^"]+)"|'([^']+)')$/.exec(s);
    if (qOnly) {
      const label = (qOnly[1] ?? qOnly[2] ?? '').trim();
      return { id: label, label };
    }
    // subgraph id["label"] / id['label'] / id[label] / id("label") / id(label) / id
    const m = /^([^\s\["'({]+)\s*(?:\[(?:"([^"]*)"|'([^']*)'|([^\]]*))\]|\((?:"([^"]*)"|'([^']*)'|([^)]*))\))?$/.exec(s);
    if (m) {
      const id = m[1].trim();
      const label = (m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? m[7] ?? id).trim() || id;
      return { id, label };
    }
    return { id: s, label: s };
  }

  function extractNodeIdsFromFlowLine(line) {
    const out = [];
    // 按连线运算符、带内联文本的连线与 & 并联拆分段落，避免把边标签文本误识别成节点 ID
    const cleaned = String(line || '')
      .replace(/-->\|[^|]*\|/g, ' |SEP| ')
      .replace(/===>\|[^|]*\|/g, ' |SEP| ')
      .replace(/-\.->\|[^|]*\|/g, ' |SEP| ')
      .replace(/---\|[^|]*\|/g, ' |SEP| ')
      .replace(/--+\s+(?:"[^"]*"|'[^']*'|[^-\n]+?)\s+--+[>ox]?/g, ' |SEP| ')
      .replace(/==+\s+(?:"[^"]*"|'[^']*'|[^=\n]+?)\s+==+[>ox]?/g, ' |SEP| ')
      .replace(/-\.[^-\n]*?\.->/g, ' |SEP| ')
      .replace(/<[-.=]+>|[-.]+-+[>ox]|==+[>ox]|~~~+|---+|===/g, ' |SEP| ')
      .replace(/\|SEP\|/g, '\n');
    const parts = cleaned.split(/[\n&;]/);
    for (const part of parts) {
      const t = part.trim();
      if (!t) continue;
      // 跳过纯引号字符串或注释残片
      if (/^["']/.test(t)) continue;
      const m = /^([A-Za-z0-9_.\-:]+)(?:\s*(?:\[\[|\[\(|\(\[|\(\(|\{\{|\[\[|\[|\(|\{|\>|\@\{|:::|$))/.exec(t);
      if (m && m[1]) {
        const id = m[1].replace(/:::.+$/, '').trim();
        if (id && !/^(?:subgraph|end|direction|style|classDef|linkStyle|click|class)$/i.test(id)) {
          out.push(id);
        }
      }
    }
    return out;
  }

  function parseSubgraphMembership(code) {
    const clusterToNodes = new Map();
    const nodeToClusters = new Map();
    const clusterLabels = new Map();
    const clusterParents = new Map();
    const cleaned = stripFrontmatterAndComments(code);
    const lines = cleaned.split(/\r?\n/);
    const stack = [];
    for (const rawLine of lines) {
      const t = rawLine.trim();
      if (!t) continue;
      const subM = /^subgraph\s+(.+)$/i.exec(t);
      if (subM) {
        const parsed = parseSubgraphHeader(subM[1]);
        if (parsed) {
          const parent = stack.length ? stack[stack.length - 1].id : null;
          if (!clusterToNodes.has(parsed.id)) clusterToNodes.set(parsed.id, new Set());
          clusterLabels.set(parsed.id, parsed.label);
          if (parent && parent !== parsed.id) clusterParents.set(parsed.id, parent);
          stack.push(parsed);
        }
        continue;
      }
      if (/^end$/i.test(t)) {
        if (stack.length) stack.pop();
        continue;
      }
      if (!stack.length) continue;
      if (/^(?:direction|style|classDef|linkStyle|click|class|flowchart|graph)\b/i.test(t)) continue;
      const ids = extractNodeIdsFromFlowLine(t);
      for (const nid of ids) {
        // 从最内层到最外层记录归属
        for (let i = stack.length - 1; i >= 0; i--) {
          const cid = stack[i].id;
          clusterToNodes.get(cid).add(nid);
          if (!nodeToClusters.has(nid)) nodeToClusters.set(nid, []);
          const arr = nodeToClusters.get(nid);
          if (!arr.includes(cid)) arr.push(cid);
        }
      }
    }
    return { clusterToNodes, nodeToClusters, clusterLabels, clusterParents };
  }

  function resolveEdgeEndpointsFromId(rawId, knownIds, classList, svgId) {
    const hasKnown = (id) => (knownIds && typeof knownIds.has === 'function' ? knownIds.has(id) : Boolean(knownIds && knownIds[id]));
    const trimSvg = (val) => {
      let s = String(val || '').trim();
      if (svgId && s.startsWith(svgId + '-')) s = s.slice(svgId.length + 1);
      else s = s.replace(/^(?:mmd|reader-mmd)-[a-z0-9]+-/i, '');
      return s;
    };
    // 1. 优先从 Mermaid class 中的 LS-<from> / LE-<to> 读取
    if (classList && typeof classList[Symbol.iterator] === 'function') {
      let ls = '';
      let le = '';
      for (const cls of classList) {
        if (cls.startsWith('LS-')) ls = trimSvg(cls.slice(3));
        else if (cls.startsWith('LE-')) le = trimSvg(cls.slice(3));
      }
      if (ls && le && hasKnown(ls) && hasKnown(le)) {
        return { from: ls, to: le };
      }
    }
    const s = trimSvg(rawId);
    if (!s) return null;
    // 2. 解析 L_<from>_<to>_<idx> / L-<from>-<to>-<idx> / id_<from>_<to>_<idx>
    const candidates = [];
    const strippedPrefix = s.replace(/^(?:L[_-]|id[_-]|edge[_-])/, '');
    candidates.push(strippedPrefix.replace(/[_-]\d+$/, ''));
    if (strippedPrefix !== candidates[0]) candidates.push(strippedPrefix);

    for (const body of candidates) {
      if (!body) continue;
      for (let i = 1; i < body.length - 1; i++) {
        const ch = body[i];
        if (ch !== '_' && ch !== '-') continue;
        const u = body.slice(0, i);
        const v = body.slice(i + 1);
        if (hasKnown(u) && hasKnown(v)) {
          return { from: u, to: v };
        }
      }
    }
    return null;
  }

  function computeHighlightGraph(graph, selection, mode = 'direct') {
    const empty = {
      hasSelection: false,
      selection: null,
      mode,
      selectedNodes: new Set(),
      upstreamNodes: new Set(),
      downstreamNodes: new Set(),
      bothNodes: new Set(),
      activeEdges: new Map(),
      activeClusters: new Set(),
      incomingList: [],
      outgoingList: [],
      clusterMembers: [],
    };
    if (!graph || !selection || !selection.id) return empty;

    const nodes = graph.nodes || new Map();
    const clusters = graph.clusters || new Map();
    const edges = graph.edges || [];
    const adjOut = graph.adjOut || new Map();
    const adjIn = graph.adjIn || new Map();

    const selectedNodes = new Set();
    const upstreamNodes = new Set();
    const downstreamNodes = new Set();
    const bothNodes = new Set();
    const activeEdges = new Map();
    const activeClusters = new Set();

    if (selection.kind === 'edge') {
      const edge = edges.find((e) => e.id === selection.id);
      if (!edge) return empty;
      activeEdges.set(edge.id, 'sel');
      if (edge.bidirectional) {
        if (edge.from && nodes.has(edge.from)) bothNodes.add(edge.from);
        if (edge.to && nodes.has(edge.to)) bothNodes.add(edge.to);
      } else {
        if (edge.from && nodes.has(edge.from)) upstreamNodes.add(edge.from);
        if (edge.to && nodes.has(edge.to)) downstreamNodes.add(edge.to);
      }
      return {
        hasSelection: true,
        selection,
        mode,
        selectedNodes,
        upstreamNodes,
        downstreamNodes,
        bothNodes,
        activeEdges,
        activeClusters,
        incomingList: edge.from && nodes.has(edge.from)
          ? [{ nodeId: edge.from, label: nodes.get(edge.from).label, edgeId: edge.id, edgeLabel: edge.label }]
          : [],
        outgoingList: edge.to && nodes.has(edge.to)
          ? [{ nodeId: edge.to, label: nodes.get(edge.to).label, edgeId: edge.id, edgeLabel: edge.label }]
          : [],
        clusterMembers: [],
        selectedEdge: edge,
      };
    }

    let seedNodes = new Set();
    let clusterMembers = [];
    if (selection.kind === 'cluster') {
      const cl = clusters.get(selection.id);
      if (!cl) return empty;
      activeClusters.add(cl.id);
      seedNodes = new Set([...cl.nodeIds].filter((nid) => nodes.has(nid)));
      clusterMembers = [...seedNodes].map((nid) => ({ nodeId: nid, label: nodes.get(nid)?.label || nid }));
    } else {
      if (!nodes.has(selection.id)) return empty;
      seedNodes.add(selection.id);
    }
    for (const nid of seedNodes) selectedNodes.add(nid);

    const maxDepth = mode === 'direct' ? 1 : Infinity;
    const expand = (direction) => {
      const reachedNodes = new Set();
      const reachedEdges = new Set();
      const visited = new Set(seedNodes);
      const queue = [...seedNodes].map((id) => ({ id, depth: 0 }));
      let head = 0;
      while (head < queue.length) {
        const cur = queue[head++];
        if (cur.depth >= maxDepth) continue;
        const primary = (direction === 'in' ? adjIn.get(cur.id) : adjOut.get(cur.id)) || [];
        // 双向边在两个方向均可传导
        const opposite = (direction === 'in' ? adjOut.get(cur.id) : adjIn.get(cur.id)) || [];
        const candidates = [...primary];
        for (const oe of opposite) {
          if (oe.bidirectional) candidates.push(oe);
        }
        for (const e of candidates) {
          const other = e.from === cur.id ? e.to : e.from;
          if (!other) continue;
          // 分组选中时，组内节点之间的内部边标为内部关联，不跨越深度限制往外无限绕
          reachedEdges.add(e.id);
          if (!seedNodes.has(other)) reachedNodes.add(other);
          if (!visited.has(other)) {
            visited.add(other);
            queue.push({ id: other, depth: cur.depth + 1 });
          }
        }
      }
      return { reachedNodes, reachedEdges };
    };

    const up = mode === 'downstream' ? { reachedNodes: new Set(), reachedEdges: new Set() } : expand('in');
    const down = mode === 'upstream' ? { reachedNodes: new Set(), reachedEdges: new Set() } : expand('out');

    // 分组选中：即使单向模式下，组内已有连线也应保持高亮
    if (selection.kind === 'cluster') {
      for (const e of edges) {
        if (seedNodes.has(e.from) && seedNodes.has(e.to)) {
          activeEdges.set(e.id, 'sel');
        }
      }
    }

    const allReached = new Set([...up.reachedNodes, ...down.reachedNodes]);
    for (const nid of allReached) {
      if (seedNodes.has(nid)) continue;
      const inUp = up.reachedNodes.has(nid);
      const inDown = down.reachedNodes.has(nid);
      if (inUp && inDown) bothNodes.add(nid);
      else if (inUp) upstreamNodes.add(nid);
      else downstreamNodes.add(nid);
    }

    const allEdges = new Set([...up.reachedEdges, ...down.reachedEdges]);
    for (const eid of allEdges) {
      if (activeEdges.get(eid) === 'sel') continue;
      const inUp = up.reachedEdges.has(eid);
      const inDown = down.reachedEdges.has(eid);
      if (inUp && inDown) activeEdges.set(eid, 'both');
      else if (inUp) activeEdges.set(eid, 'up');
      else activeEdges.set(eid, 'down');
    }

    // 关系小卡：列出直接上游输入与直接下游输出（去重并保留连线标注）
    const incomingList = [];
    const outgoingList = [];
    const inSeen = new Set();
    const outSeen = new Set();
    for (const nid of seedNodes) {
      for (const e of adjIn.get(nid) || []) {
        if (selection.kind === 'cluster' && seedNodes.has(e.from)) continue;
        const k = `${e.from}::${e.id}`;
        if (inSeen.has(k)) continue;
        inSeen.add(k);
        incomingList.push({
          nodeId: e.from,
          label: nodes.get(e.from)?.label || e.from,
          edgeId: e.id,
          edgeLabel: e.label || '',
        });
      }
      for (const e of adjOut.get(nid) || []) {
        if (selection.kind === 'cluster' && seedNodes.has(e.to)) continue;
        const k = `${e.to}::${e.id}`;
        if (outSeen.has(k)) continue;
        outSeen.add(k);
        outgoingList.push({
          nodeId: e.to,
          label: nodes.get(e.to)?.label || e.to,
          edgeId: e.id,
          edgeLabel: e.label || '',
        });
      }
    }

    return {
      hasSelection: true,
      selection,
      mode,
      selectedNodes,
      upstreamNodes,
      downstreamNodes,
      bothNodes,
      activeEdges,
      activeClusters,
      incomingList,
      outgoingList,
      clusterMembers,
    };
  }

  // ---------- 2. SVG 几何与 DOM 提取辅助 ----------

  function cleanText(raw) {
    return String(raw || '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(' · ')
      .trim();
  }

  function parseTransformTranslation(el, stopAt) {
    let tx = 0;
    let ty = 0;
    let cur = el;
    while (cur && cur !== stopAt && cur.nodeType === 1) {
      const tr = cur.getAttribute && cur.getAttribute('transform');
      if (tr) {
        const tm = /translate\(\s*([+-]?\d*\.?\d+(?:e[+-]?\d+)?)\s*(?:[,\s]\s*([+-]?\d*\.?\d+(?:e[+-]?\d+)?))?\s*\)/i.exec(tr);
        if (tm) {
          tx += parseFloat(tm[1]) || 0;
          ty += parseFloat(tm[2] || '0') || 0;
        }
      }
      cur = cur.parentNode;
    }
    return { tx, ty };
  }

  function safeSvgBBox(el, svg) {
    if (!el) return { x: 0, y: 0, width: 0, height: 0, cx: 0, cy: 0 };
    let b = null;
    try {
      if (typeof el.getBBox === 'function') b = el.getBBox();
    } catch {}
    if (!b || (!b.width && !b.height && !b.x && !b.y)) {
      const rect = el.tagName?.toLowerCase() === 'rect' ? el : el.querySelector?.('rect');
      if (rect) {
        const x = parseFloat(rect.getAttribute('x')) || 0;
        const y = parseFloat(rect.getAttribute('y')) || 0;
        const width = parseFloat(rect.getAttribute('width')) || 0;
        const height = parseFloat(rect.getAttribute('height')) || 0;
        b = { x, y, width, height };
      } else {
        b = { x: 0, y: 0, width: 0, height: 0 };
      }
    }
    // 使用 CTM 将局部 bbox 映射到 SVG 根坐标系；若环境无 CTM（如 jsdom）则退回逐级解析 translate
    let x = b.x;
    let y = b.y;
    let width = b.width;
    let height = b.height;
    let mapped = false;
    try {
      if (typeof el.getCTM === 'function' && typeof svg?.getCTM === 'function') {
        const elCtm = el.getCTM();
        const rootCtm = svg.getCTM();
        if (elCtm && rootCtm) {
          const m = rootCtm.inverse().multiply(elCtm);
          const p1x = m.a * b.x + m.c * b.y + m.e;
          const p1y = m.b * b.x + m.d * b.y + m.f;
          const p2x = m.a * (b.x + b.width) + m.c * (b.y + b.height) + m.e;
          const p2y = m.b * (b.x + b.width) + m.d * (b.y + b.height) + m.f;
          x = Math.min(p1x, p2x);
          y = Math.min(p1y, p2y);
          width = Math.abs(p2x - p1x);
          height = Math.abs(p2y - p1y);
          mapped = true;
        }
      }
    } catch {}
    if (!mapped) {
      const { tx, ty } = parseTransformTranslation(el, svg);
      x += tx;
      y += ty;
    }
    return { x, y, width, height, cx: x + width / 2, cy: y + height / 2 };
  }

  function pointToSvgCoords(pt, el, svg) {
    try {
      if (typeof el.getCTM === 'function' && typeof svg?.getCTM === 'function') {
        const elCtm = el.getCTM();
        const rootCtm = svg.getCTM();
        if (elCtm && rootCtm) {
          const m = rootCtm.inverse().multiply(elCtm);
          return {
            x: m.a * pt.x + m.c * pt.y + m.e,
            y: m.b * pt.x + m.d * pt.y + m.f,
          };
        }
      }
    } catch {}
    const { tx, ty } = parseTransformTranslation(el, svg);
    return { x: pt.x + tx, y: pt.y + ty };
  }

  function getPathEndpointsInSvg(pathEl, svg) {
    let pStart = null;
    let pMid = null;
    let pEnd = null;
    try {
      if (typeof pathEl.getTotalLength === 'function' && typeof pathEl.getPointAtLength === 'function') {
        const len = pathEl.getTotalLength();
        if (Number.isFinite(len) && len >= 0) {
          pStart = pointToSvgCoords(pathEl.getPointAtLength(0), pathEl, svg);
          pMid = pointToSvgCoords(pathEl.getPointAtLength(len / 2), pathEl, svg);
          pEnd = pointToSvgCoords(pathEl.getPointAtLength(len), pathEl, svg);
        }
      }
    } catch {}
    if (!pStart || !pEnd) {
      const d = pathEl.getAttribute('d') || '';
      const nums = d.match(/[+-]?\d*\.?\d+(?:e[+-]?\d+)?/gi);
      if (nums && nums.length >= 4) {
        const x1 = parseFloat(nums[0]);
        const y1 = parseFloat(nums[1]);
        const x2 = parseFloat(nums[nums.length - 2]);
        const y2 = parseFloat(nums[nums.length - 1]);
        pStart = pointToSvgCoords({ x: x1, y: y1 }, pathEl, svg);
        pEnd = pointToSvgCoords({ x: x2, y: y2 }, pathEl, svg);
        pMid = { x: (pStart.x + pEnd.x) / 2, y: (pStart.y + pEnd.y) / 2 };
      } else if (pathEl.tagName?.toLowerCase() === 'line') {
        pStart = pointToSvgCoords({ x: parseFloat(pathEl.getAttribute('x1')) || 0, y: parseFloat(pathEl.getAttribute('y1')) || 0 }, pathEl, svg);
        pEnd = pointToSvgCoords({ x: parseFloat(pathEl.getAttribute('x2')) || 0, y: parseFloat(pathEl.getAttribute('y2')) || 0 }, pathEl, svg);
        pMid = { x: (pStart.x + pEnd.x) / 2, y: (pStart.y + pEnd.y) / 2 };
      }
    }
    return { pStart, pMid, pEnd };
  }

  function distToBBox(pt, box) {
    if (!pt || !box) return Infinity;
    const dx = pt.x < box.x ? box.x - pt.x : pt.x > box.x + box.width ? pt.x - (box.x + box.width) : 0;
    const dy = pt.y < box.y ? box.y - pt.y : pt.y > box.y + box.height ? pt.y - (box.y + box.height) : 0;
    return Math.hypot(dx, dy);
  }

  function stripMermaidNodeId(rawId, svgId) {
    let s = String(rawId || '').trim();
    if (!s) return '';
    if (svgId && s.startsWith(svgId + '-')) s = s.slice(svgId.length + 1);
    else s = s.replace(/^(?:mmd|reader-mmd)-[a-z0-9]+-/i, '');
    s = s.replace(/^(?:flowchart|state|classId|entity)-/, '');
    s = s.replace(/-\d+$/, '');
    return s;
  }

  function stripMermaidClusterId(rawId, svgId) {
    let s = String(rawId || '').trim();
    if (!s) return '';
    if (svgId && s.startsWith(svgId + '-')) s = s.slice(svgId.length + 1);
    else s = s.replace(/^(?:mmd|reader-mmd)-[a-z0-9]+-/i, '');
    s = s.replace(/^(?:cluster|statediagram-cluster)-/, '');
    return s;
  }

  function ensureMarkersInSvg(svg, palette) {
    if (!svg || typeof svg.querySelector !== 'function') return;
    let defs = svg.querySelector('defs');
    if (!defs) {
      defs = document.createElementNS(SVG_NS, 'defs');
      svg.insertBefore(defs, svg.firstChild);
    }
    const pCol = palette || {};
    const cUp = pCol.up || 'var(--mmd-ix-up, #38bdf8)';
    const cDown = pCol.down || 'var(--mmd-ix-down, #34d399)';
    const cBoth = pCol.both || 'var(--mmd-ix-both, #fbbf24)';
    const cSel = pCol.sel || 'var(--mmd-ix-sel, #818cf8)';
    const specs = [
      { id: 'mmd-ix-mk-up-end', color: cUp, start: false },
      { id: 'mmd-ix-mk-up-start', color: cUp, start: true },
      { id: 'mmd-ix-mk-down-end', color: cDown, start: false },
      { id: 'mmd-ix-mk-down-start', color: cDown, start: true },
      { id: 'mmd-ix-mk-both-end', color: cBoth, start: false },
      { id: 'mmd-ix-mk-both-start', color: cBoth, start: true },
      { id: 'mmd-ix-mk-sel-end', color: cSel, start: false },
      { id: 'mmd-ix-mk-sel-start', color: cSel, start: true },
    ];
    for (const sp of specs) {
      if (defs.querySelector('#' + sp.id)) continue;
      const mk = document.createElementNS(SVG_NS, 'marker');
      mk.setAttribute('id', sp.id);
      mk.setAttribute('viewBox', '0 0 10 10');
      mk.setAttribute('refX', sp.start ? '2' : '8');
      mk.setAttribute('refY', '5');
      mk.setAttribute('markerWidth', '7');
      mk.setAttribute('markerHeight', '7');
      mk.setAttribute('orient', 'auto');
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', sp.start ? 'M 10 1 L 1 5 L 10 9 z' : 'M 0 1 L 9 5 L 0 9 z');
      p.style.fill = sp.color;
      mk.appendChild(p);
      defs.appendChild(mk);
    }
  }

  function extractSequenceGraph(svg, palette) {
    const nodes = new Map();
    const clusters = new Map();
    const edges = [];
    const adjOut = new Map();
    const adjIn = new Map();

    // 1. 收集参与者（顶/底框、人形 actor-man、database/entity/queue 等容器、文字与垂直生命线）
    const rawActors = [...svg.querySelectorAll(
      'g[data-et="participant"], g.actor-man, g.actor.actor-top, g.actor.actor-bottom, rect.actor'
    )];
    const actorGroups = new Map(); // key -> { id, label, els: [], bbox, xCenters: [], lineX: null }
    const seenWraps = [];
    const isCovered = (el) => seenWraps.some((w) => w === el || w.contains(el));

    for (const cand of rawActors) {
      if (isCovered(cand)) continue;
      let wrapEl = cand;
      const tag = cand.tagName?.toLowerCase();
      const parentG = cand.parentElement;
      if (tag === 'rect') {
        if (parentG && parentG.tagName?.toLowerCase() === 'g') {
          const rects = [...parentG.querySelectorAll('rect.actor')];
          const names = new Set(rects.map((r) => r.getAttribute('name') || '').filter(Boolean));
          if (rects.length === 1 || names.size <= 1) wrapEl = parentG;
        }
      } else if (tag === 'g' && !cand.hasAttribute('data-et') && !cand.classList.contains('actor-man')) {
        // database 等底图标：外层 <g> 同时包着图形子 <g class="actor actor-bottom"> 与同级 <text class="actor">
        if (
          !cand.querySelector('text') &&
          parentG &&
          parentG.tagName?.toLowerCase() === 'g' &&
          parentG.querySelector('text.actor, text') &&
          parentG.querySelectorAll('g.actor.actor-top, g.actor.actor-bottom').length === 1
        ) {
          wrapEl = parentG;
        }
      }
      if (isCovered(wrapEl)) continue;
      seenWraps.push(wrapEl);

      const shapeEl = wrapEl.querySelector?.('rect.actor, circle') || cand;
      const box = safeSvgBBox(wrapEl, svg);
      const shapeBox = shapeEl !== wrapEl ? safeSvgBBox(shapeEl, svg) : box;
      const xCenter = shapeBox.width ? shapeBox.cx : box.cx;

      const name =
        wrapEl.getAttribute('data-id') ||
        wrapEl.getAttribute('name') ||
        cand.getAttribute('data-id') ||
        cand.getAttribute('name') ||
        wrapEl.querySelector?.('[data-id]')?.getAttribute('data-id') ||
        wrapEl.querySelector?.('[name]')?.getAttribute('name') ||
        '';
      const textEl = wrapEl.querySelector?.('text.actor, text') || parentG?.querySelector?.('text.actor');
      const label = cleanText(textEl?.textContent) || name;
      let key = name;
      if (!key) {
        // 底部 database/control/entity/queue 等可能缺失 data-id/name，按同 x 坐标或同标签归并到顶部参与者
        let matchedKey = null;
        let bestDist = 28;
        for (const [gid, g] of actorGroups) {
          if (label && g.label === label) {
            const avgX = g.xCenters.reduce((a, b) => a + b, 0) / Math.max(1, g.xCenters.length);
            const d = Number.isFinite(xCenter) ? Math.abs(avgX - xCenter) : 0;
            if (d < bestDist || !Number.isFinite(xCenter)) {
              bestDist = d;
              matchedKey = gid;
            }
          }
        }
        if (!matchedKey && Number.isFinite(xCenter)) {
          for (const [gid, g] of actorGroups) {
            const avgX = g.xCenters.reduce((a, b) => a + b, 0) / Math.max(1, g.xCenters.length);
            const d = Math.abs(avgX - xCenter);
            if (d < bestDist) {
              bestDist = d;
              matchedKey = gid;
            }
          }
        }
        key = matchedKey || label || `actor_${actorGroups.size}`;
      }
      if (!actorGroups.has(key)) {
        actorGroups.set(key, { id: key, label: label || key, els: [], bbox: box, xCenters: [], lineX: null });
      }
      const entry = actorGroups.get(key);
      entry.els.push(wrapEl);
      if (textEl && !wrapEl.contains(textEl) && !entry.els.includes(textEl)) entry.els.push(textEl);
      if (Number.isFinite(xCenter)) entry.xCenters.push(xCenter);
      if (box.width && (!entry.bbox.width || box.y < entry.bbox.y)) entry.bbox = box;
    }

    // 关联垂直生命线，并用生命线精确 x1 校准参与者横坐标
    for (const line of svg.querySelectorAll('line.actor-line')) {
      const name = line.getAttribute('data-id') || line.getAttribute('name') || '';
      const x1Attr = parseFloat(line.getAttribute('x1'));
      const lx = Number.isFinite(x1Attr) ? x1Attr : safeSvgBBox(line, svg).cx;
      let target = name && actorGroups.get(name);
      if (!target) {
        let bestDist = 28;
        for (const g of actorGroups.values()) {
          const avgX = g.xCenters.reduce((a, b) => a + b, 0) / Math.max(1, g.xCenters.length);
          const d = Math.abs(avgX - lx);
          if (d < bestDist) { bestDist = d; target = g; }
        }
      }
      if (target) {
        target.els.push(line);
        if (Number.isFinite(x1Attr)) target.lineX = x1Attr;
      }
    }

    for (const [id, info] of actorGroups) {
      const avgX = Number.isFinite(info.lineX)
        ? info.lineX
        : info.xCenters.reduce((a, b) => a + b, 0) / Math.max(1, info.xCenters.length);
      nodes.set(id, {
        id,
        label: info.label,
        el: info.els[0],
        extraEls: info.els,
        bbox: { ...info.bbox, cx: avgX },
        clusters: [],
        isActor: true,
      });
      for (const el of info.els) {
        el.dataset.mmdIxKind = 'node';
        el.dataset.mmdIxId = id;
      }
      adjOut.set(id, []);
      adjIn.set(id, []);
    }

    const matchActorByX = (x) => {
      let bestId = null;
      let bestDist = Infinity;
      for (const [id, n] of nodes) {
        const d = Math.abs(n.bbox.cx - x);
        if (d < bestDist) { bestDist = d; bestId = id; }
      }
      return bestDist <= 90 ? bestId : null;
    };

    // 2. 收集消息线及对应的 text.messageText
    const msgLines = [...svg.querySelectorAll('line.messageLine0, line.messageLine1, path.messageLine0, path.messageLine1')];
    const msgTexts = [...svg.querySelectorAll('text.messageText')].map((el) => ({
      el,
      bbox: safeSvgBBox(el, svg),
      text: cleanText(el.textContent),
      used: false,
    }));

    msgLines.forEach((lineEl, idx) => {
      const { pStart, pMid, pEnd } = getPathEndpointsInSvg(lineEl, svg);
      if (!pStart || !pEnd) return;
      const from = matchActorByX(pStart.x);
      const to = matchActorByX(pEnd.x);
      if (!from || !to) return;

      // 配对最近的 messageText
      let labelEl = null;
      let label = '';
      if (pMid) {
        let bestTxt = null;
        let bestD = 90;
        for (const mt of msgTexts) {
          if (mt.used) continue;
          const d = Math.hypot(mt.bbox.cx - pMid.x, mt.bbox.cy - pMid.y);
          if (d < bestD) { bestD = d; bestTxt = mt; }
        }
        if (bestTxt) {
          bestTxt.used = true;
          labelEl = bestTxt.el;
          label = bestTxt.text;
        }
      }

      const eid = `seq_msg_${idx}`;
      const edge = {
        id: eid,
        from,
        to,
        label,
        bidirectional: false,
        el: lineEl,
        labelEl,
        bbox: pMid ? { x: pMid.x - 10, y: pMid.y - 10, width: 20, height: 20, cx: pMid.x, cy: pMid.y } : safeSvgBBox(lineEl, svg),
      };
      lineEl.dataset.mmdIxKind = 'edge';
      lineEl.dataset.mmdIxId = eid;
      if (labelEl) {
        labelEl.dataset.mmdIxKind = 'edge';
        labelEl.dataset.mmdIxId = eid;
      }
      edges.push(edge);
      adjOut.get(from)?.push(edge);
      adjIn.get(to)?.push(edge);
    });

    ensureMarkersInSvg(svg, palette);
    return {
      interactive: nodes.size > 0,
      kind: 'sequence',
      nodes,
      clusters,
      edges,
      adjOut,
      adjIn,
    };
  }

  function extractGraphFromSvg(svg, code, palette) {
    const kind = detectDiagramKind(code, svg);
    if (!svg || kind === 'other') {
      return { interactive: false, kind, nodes: new Map(), clusters: new Map(), edges: [], adjOut: new Map(), adjIn: new Map() };
    }
    if (kind === 'sequence') return extractSequenceGraph(svg, palette);

    const nodes = new Map();
    const clusters = new Map();
    const edges = [];
    const adjOut = new Map();
    const adjIn = new Map();

    const svgId = svg.getAttribute('id') || '';

    // 1. 解析源码中的 subgraph 归属
    const parsedSub = parseSubgraphMembership(code);

    // 2. 收集 SVG 节点
    const rawNodeEls = [...svg.querySelectorAll('g.node, g.statediagram-state, g[id^="entity-"]')].filter((el) => {
      // 跳过嵌套在其他已匹配节点内部的子 <g>
      const p = el.parentElement?.closest?.('g.node, g.statediagram-state, g[id^="entity-"]');
      return !p;
    });

    rawNodeEls.forEach((el, idx) => {
      const dataId = el.getAttribute('data-id');
      const domId = el.getAttribute('id') || '';
      let id = (dataId && dataId.trim()) || stripMermaidNodeId(domId, svgId) || `node_${idx}`;
      if (nodes.has(id)) {
        // 如果存在同名碰撞，优先保留 domId 区分
        const alt = stripMermaidNodeId(domId, svgId);
        id = alt && !nodes.has(alt) ? alt : `${id}__${idx}`;
      }
      const label = cleanText(el.textContent) || id;
      const bbox = safeSvgBBox(el, svg);
      const clList = parsedSub.nodeToClusters.get(id) ? [...parsedSub.nodeToClusters.get(id)] : [];
      el.dataset.mmdIxKind = 'node';
      el.dataset.mmdIxId = id;
      nodes.set(id, { id, label, el, bbox, clusters: clList });
      adjOut.set(id, []);
      adjIn.set(id, []);
    });

    // 3. 收集 SVG 分组框（clusters）
    const rawClusterEls = [...svg.querySelectorAll('g.cluster, g.statediagram-cluster')];
    rawClusterEls.forEach((el, idx) => {
      const domId = el.getAttribute('id') || '';
      const dataId = el.getAttribute('data-id') || '';
      const labelEl = el.querySelector('.cluster-label, g.label');
      const domLabel = cleanText(labelEl?.textContent);
      let id = (dataId && dataId.trim()) || stripMermaidClusterId(domId, svgId) || domLabel || `cluster_${idx}`;
      if (clusters.has(id)) id = `${id}__${idx}`;
      const label = parsedSub.clusterLabels.get(id) || domLabel || id;
      const bbox = safeSvgBBox(el, svg);
      const nodeIds = new Set();
      // 先取源码映射，再用 SVG 几何包含补充
      const fromCode = parsedSub.clusterToNodes.get(id);
      if (fromCode) {
        for (const nid of fromCode) {
          if (nodes.has(nid)) nodeIds.add(nid);
        }
      }
      el.dataset.mmdIxKind = 'cluster';
      el.dataset.mmdIxId = id;
      clusters.set(id, {
        id,
        label,
        el,
        bbox,
        nodeIds,
        parentId: parsedSub.clusterParents.get(id) || null,
        area: Math.max(1, bbox.width * bbox.height),
      });
    });

    // 几何包含兜底：对于源码未匹配到分组的节点，按中心点落入面积最小的最内层 cluster 归属
    if (clusters.size > 0) {
      const sortedClusters = [...clusters.values()].sort((a, b) => a.area - b.area);
      for (const node of nodes.values()) {
        for (const cl of sortedClusters) {
          const b = cl.bbox;
          if (b.width > 0 && b.height > 0
            && node.bbox.cx >= b.x && node.bbox.cx <= b.x + b.width
            && node.bbox.cy >= b.y && node.bbox.cy <= b.y + b.height) {
            cl.nodeIds.add(node.id);
            if (!node.clusters.includes(cl.id)) node.clusters.push(cl.id);
          }
        }
      }
    }

    // 所有已知实体 ID（节点 + 分组，便于解析连接到 subgraph 的连线）
    const knownEntityIds = new Set([...nodes.keys(), ...clusters.keys()]);

    // 4. 收集边标签（.edgeLabel / .er.relationshipLabel）
    const labelEntries = [];
    const rawLabelEls = [...svg.querySelectorAll('g.edgeLabel, text.er.relationshipLabel, g.edgeLabels > g')];
    const seenLabelEls = new Set();
    for (const el of rawLabelEls) {
      if (seenLabelEls.has(el)) continue;
      // 跳过空占位 edgeLabel
      const txt = cleanText(el.textContent);
      const innerDataId = el.getAttribute('data-id') || el.querySelector?.('[data-id]')?.getAttribute('data-id') || '';
      seenLabelEls.add(el);
      labelEntries.push({
        el,
        text: txt,
        dataId: innerDataId.trim(),
        bbox: safeSvgBBox(el, svg),
        used: false,
      });
    }

    // 5. 收集连线路径
    const rawEdgePaths = [
      ...svg.querySelectorAll('g.edgePaths > path, g.edgePath > path, path.flowchart-link, path.transition, path.relation, path.er.relationshipLine'),
    ];
    const seenPath = new Set();
    const edgePaths = [];
    for (const p of rawEdgePaths) {
      if (seenPath.has(p)) continue;
      seenPath.add(p);
      edgePaths.push(p);
    }

    const matchEntityByPoint = (pt) => {
      if (!pt) return null;
      let bestNode = null;
      let bestNodeDist = Infinity;
      for (const n of nodes.values()) {
        const d = distToBBox(pt, n.bbox);
        if (d < bestNodeDist) {
          bestNodeDist = d;
          bestNode = n.id;
        }
      }
      if (bestNodeDist <= 38) return bestNode;
      // 再尝试匹配 cluster 边框
      let bestCl = null;
      let bestClDist = Infinity;
      for (const cl of clusters.values()) {
        const d = distToBBox(pt, cl.bbox);
        if (d < bestClDist) {
          bestClDist = d;
          bestCl = cl.id;
        }
      }
      if (bestClDist <= 28) return bestCl;
      return bestNodeDist <= 80 ? bestNode : null;
    };

    const resolveClusterRepNode = (entityId, preferTarget, pt) => {
      if (nodes.has(entityId)) return entityId;
      const cl = clusters.get(entityId);
      if (!cl || !cl.nodeIds.size) return entityId;
      // 如果端点实际连到某个组内的最近节点，尽量精确映射到节点；否则返回虚拟/代表节点
      let best = null;
      let bestD = Infinity;
      for (const nid of cl.nodeIds) {
        const n = nodes.get(nid);
        if (!n) continue;
        const d = pt ? distToBBox(pt, n.bbox) : 0;
        if (d < bestD) { bestD = d; best = nid; }
      }
      return best || [...cl.nodeIds][0];
    };

    edgePaths.forEach((pathEl, idx) => {
      const rawId = pathEl.getAttribute('data-id') || pathEl.getAttribute('id') || '';
      const { pStart, pMid, pEnd } = getPathEndpointsInSvg(pathEl, svg);
      let endpoints = resolveEdgeEndpointsFromId(rawId, knownEntityIds, pathEl.classList, svgId);
      if (!endpoints) {
        const f = matchEntityByPoint(pStart);
        const t = matchEntityByPoint(pEnd);
        if (f && t) endpoints = { from: f, to: t };
      }
      if (!endpoints) return;

      const from = resolveClusterRepNode(endpoints.from, false, pStart);
      const to = resolveClusterRepNode(endpoints.to, true, pEnd);
      if (!from || !to) return;

      const ms = pathEl.getAttribute('marker-start') || '';
      const me = pathEl.getAttribute('marker-end') || '';
      const bidirectional = Boolean(ms && ms !== 'none' && me && me !== 'none');

      // 关联边标签：1) data-id 精确匹配 2) 同索引对齐（仅数量一致时） 3) 路径中点几何最近邻
      let matchedLabel = null;
      if (rawId) {
        matchedLabel = labelEntries.find((le) => !le.used && le.dataId && (le.dataId === rawId || le.dataId === rawId.replace(/^L[_-]/, '')));
      }
      if (!matchedLabel && labelEntries.length === edgePaths.length && labelEntries[idx] && !labelEntries[idx].used) {
        matchedLabel = labelEntries[idx];
      }
      if (!matchedLabel && pMid) {
        let bestDist = 72;
        for (const le of labelEntries) {
          if (le.used || !le.text) continue;
          const d = distToBBox(pMid, le.bbox);
          if (d < bestDist) { bestDist = d; matchedLabel = le; }
        }
      }
      if (matchedLabel) matchedLabel.used = true;

      const eid = rawId || `edge_${idx}`;
      const edge = {
        id: eid,
        from,
        to,
        label: matchedLabel ? matchedLabel.text : '',
        bidirectional,
        el: pathEl,
        labelEl: matchedLabel ? matchedLabel.el : null,
        hasMarkerStart: Boolean(ms && ms !== 'none'),
        hasMarkerEnd: Boolean(me && me !== 'none'),
        bbox: pMid ? { x: pMid.x - 10, y: pMid.y - 10, width: 20, height: 20, cx: pMid.x, cy: pMid.y } : safeSvgBBox(pathEl, svg),
      };
      pathEl.dataset.mmdIxKind = 'edge';
      pathEl.dataset.mmdIxId = eid;
      if (matchedLabel && matchedLabel.el && matchedLabel.text) {
        matchedLabel.el.dataset.mmdIxKind = 'edge';
        matchedLabel.el.dataset.mmdIxId = eid;
      }
      edges.push(edge);
      if (adjOut.has(from)) adjOut.get(from).push(edge);
      if (adjIn.has(to)) adjIn.get(to).push(edge);
    });

    ensureMarkersInSvg(svg, palette);
    return {
      interactive: nodes.size > 0,
      kind,
      nodes,
      clusters,
      edges,
      adjOut,
      adjIn,
    };
  }

  // ---------- 3. 高亮应用与还原 ----------

  const ROLE_CLASSES = ['mmd-ix-selected', 'mmd-ix-up', 'mmd-ix-down', 'mmd-ix-both', 'mmd-ix-dim'];

  function clearMarkerOverride(pathEl) {
    if (!pathEl) return;
    if (pathEl.dataset.mmdOrigMe !== undefined) {
      if (pathEl.dataset.mmdOrigMe) pathEl.setAttribute('marker-end', pathEl.dataset.mmdOrigMe);
      else pathEl.removeAttribute('marker-end');
      delete pathEl.dataset.mmdOrigMe;
    }
    if (pathEl.dataset.mmdOrigMs !== undefined) {
      if (pathEl.dataset.mmdOrigMs) pathEl.setAttribute('marker-start', pathEl.dataset.mmdOrigMs);
      else pathEl.removeAttribute('marker-start');
      delete pathEl.dataset.mmdOrigMs;
    }
  }

  function applyMarkerOverride(pathEl, role) {
    if (!pathEl) return;
    const tag = role === 'up' ? 'up' : role === 'down' ? 'down' : role === 'both' ? 'both' : 'sel';
    const me = pathEl.getAttribute('marker-end');
    const ms = pathEl.getAttribute('marker-start');
    if (me && me !== 'none') {
      if (pathEl.dataset.mmdOrigMe === undefined) pathEl.dataset.mmdOrigMe = me;
      pathEl.setAttribute('marker-end', `url(#mmd-ix-mk-${tag}-end)`);
    }
    if (ms && ms !== 'none') {
      if (pathEl.dataset.mmdOrigMs === undefined) pathEl.dataset.mmdOrigMs = ms;
      pathEl.setAttribute('marker-start', `url(#mmd-ix-mk-${tag}-start)`);
    }
  }

  function applySvgHighlight(svg, graph, result, isolate) {
    if (!svg || !graph) return;
    svg.classList.toggle('mmd-ix-has-sel', Boolean(result && result.hasSelection));
    svg.classList.toggle('mmd-ix-isolate', Boolean(result && result.hasSelection && isolate));

    const resetList = (el) => {
      if (!el || !el.classList) return;
      el.classList.remove(...ROLE_CLASSES, 'mmd-ix-flow');
    };

    for (const node of graph.nodes.values()) {
      const targets = node.extraEls && node.extraEls.length ? node.extraEls : [node.el];
      for (const el of targets) resetList(el);
      if (!result || !result.hasSelection) continue;
      let cls = 'mmd-ix-dim';
      if (result.selectedNodes.has(node.id)) cls = 'mmd-ix-selected';
      else if (result.bothNodes.has(node.id)) cls = 'mmd-ix-both';
      else if (result.upstreamNodes.has(node.id)) cls = 'mmd-ix-up';
      else if (result.downstreamNodes.has(node.id)) cls = 'mmd-ix-down';
      for (const el of targets) el?.classList?.add(cls);
    }

    for (const cl of graph.clusters.values()) {
      resetList(cl.el);
      if (!result || !result.hasSelection) continue;
      if (result.activeClusters.has(cl.id)) {
        cl.el?.classList?.add('mmd-ix-selected');
      } else {
        // 如果组内有活跃节点，组框保持正常可见不压暗；全组均无关时轻微压暗
        const hasAnyActive = [...cl.nodeIds].some((nid) =>
          result.selectedNodes.has(nid) || result.bothNodes.has(nid) || result.upstreamNodes.has(nid) || result.downstreamNodes.has(nid));
        if (!hasAnyActive) cl.el?.classList?.add('mmd-ix-dim');
      }
    }

    for (const edge of graph.edges) {
      resetList(edge.el);
      resetList(edge.labelEl);
      clearMarkerOverride(edge.el);
      if (!result || !result.hasSelection) continue;
      const role = result.activeEdges.get(edge.id);
      if (role) {
        const cls = role === 'up' ? 'mmd-ix-up' : role === 'down' ? 'mmd-ix-down' : role === 'both' ? 'mmd-ix-both' : 'mmd-ix-selected';
        edge.el?.classList?.add(cls, 'mmd-ix-flow');
        edge.labelEl?.classList?.add(cls);
        applyMarkerOverride(edge.el, role);
      } else {
        edge.el?.classList?.add('mmd-ix-dim');
        edge.labelEl?.classList?.add('mmd-ix-dim');
      }
    }

    // 把图里未配对到边的残留边标签也一并压暗，避免图面残留孤立小字
    if (result && result.hasSelection) {
      for (const le of svg.querySelectorAll('g.edgeLabel, text.er.relationshipLabel, text.messageText')) {
        if (!le.dataset.mmdIxId) {
          le.classList.add('mmd-ix-dim');
        }
      }
    } else {
      for (const le of svg.querySelectorAll('g.edgeLabel.mmd-ix-dim, text.er.relationshipLabel.mmd-ix-dim, text.messageText.mmd-ix-dim')) {
        le.classList.remove('mmd-ix-dim');
      }
    }
  }

  // ---------- 4. 控制器：事件、关系小卡与缩略图小地图 ----------

  function attach({ box, stage, card, bar, zoomer, svg, code, palette }) {
    if (!box || !stage || !svg) return null;

    let curSvg = svg;
    let curCode = code || '';
    const curPalette = palette || null;
    let graph = extractGraphFromSvg(curSvg, curCode, curPalette);
    let selection = null; // { kind: 'node'|'cluster'|'edge', id: string }
    let mode = 'direct';
    let isolate = false;
    let relOpen = false;
    let hoverTarget = null;
    let lastResult = null;
    let minimapCollapsed = false;
    let lastClearAt = 0;
    try {
      minimapCollapsed = localStorage.getItem(MINIMAP_COLLAPSED_KEY) === '1';
    } catch {}

    // 关系小卡（右上角，渐进披露：仅选中后出现）
    const inspector = document.createElement('aside');
    inspector.className = 'mmd-inspector';
    inspector.setAttribute('aria-label', '节点关系检查器');
    inspector.hidden = true;
    const stopEvt = (e) => e.stopPropagation();
    inspector.addEventListener('click', stopEvt);
    inspector.addEventListener('dblclick', stopEvt);
    inspector.addEventListener('mousedown', stopEvt);
    inspector.addEventListener('pointerdown', stopEvt);
    inspector.addEventListener('wheel', stopEvt, { passive: true });
    box.appendChild(inspector);

    // 缩略图小地图（右下角，图溢屏时自动出现）
    const minimapWrap = document.createElement('div');
    minimapWrap.className = 'mmd-minimap-wrap';
    minimapWrap.hidden = true;
    minimapWrap.addEventListener('click', stopEvt);
    minimapWrap.addEventListener('dblclick', stopEvt);
    minimapWrap.addEventListener('mousedown', stopEvt);
    minimapWrap.addEventListener('pointerdown', stopEvt);

    const minimapCard = document.createElement('div');
    minimapCard.className = 'mmd-minimap';
    const mmHead = document.createElement('div');
    mmHead.className = 'mmd-mm-head';
    const mmTitle = document.createElement('span');
    mmTitle.className = 'mmd-mm-title';
    mmTitle.textContent = '小地图';
    const mmHideBtn = document.createElement('button');
    mmHideBtn.type = 'button';
    mmHideBtn.className = 'mmd-mm-btn';
    mmHideBtn.title = '收起小地图（M）';
    mmHideBtn.setAttribute('aria-label', '收起小地图');
    mmHideBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10l4-4 4 4"/></svg>';

    const mmCanvas = document.createElement('div');
    mmCanvas.className = 'mmd-mm-canvas';
    const mmSvg = document.createElementNS(SVG_NS, 'svg');
    mmSvg.setAttribute('class', 'mmd-mm-svg');
    mmSvg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    const mmVp = document.createElement('div');
    mmVp.className = 'mmd-mm-vp';
    mmCanvas.append(mmSvg, mmVp);

    mmHead.append(mmTitle, mmHideBtn);
    minimapCard.append(mmHead, mmCanvas);

    const mmRestoreBtn = document.createElement('button');
    mmRestoreBtn.type = 'button';
    mmRestoreBtn.className = 'mmd-minimap-restore';
    mmRestoreBtn.title = '展开小地图（M）';
    mmRestoreBtn.setAttribute('aria-label', '展开小地图');
    mmRestoreBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.2" y="3" width="11.6" height="10" rx="1.6"/><rect x="8" y="7" width="4.4" height="4" rx=".8" class="fill"/></svg><span>小地图</span>';

    minimapWrap.append(minimapCard, mmRestoreBtn);
    box.appendChild(minimapWrap);

    let mmBounds = { x: 0, y: 0, width: 100, height: 100 };
    const mmNodeShapes = new Map();
    const mmEdgeShapes = new Map();

    const syncMinimapCollapseUi = () => {
      minimapCard.hidden = minimapCollapsed;
      mmRestoreBtn.hidden = !minimapCollapsed;
    };
    syncMinimapCollapseUi();

    const setMinimapCollapsed = (next) => {
      minimapCollapsed = Boolean(next);
      try { localStorage.setItem(MINIMAP_COLLAPSED_KEY, minimapCollapsed ? '1' : '0'); } catch {}
      syncMinimapCollapseUi();
      if (!minimapCollapsed) updateMinimapViewport();
    };
    mmHideBtn.addEventListener('click', () => setMinimapCollapsed(true));
    mmRestoreBtn.addEventListener('click', () => setMinimapCollapsed(false));

    function rebuildMinimapContent() {
      mmSvg.innerHTML = '';
      mmNodeShapes.clear();
      mmEdgeShapes.clear();
      let vb = null;
      const rawVb = curSvg.getAttribute('viewBox');
      if (rawVb) {
        const parts = rawVb.trim().split(/[\s,]+/).map(Number);
        if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
          vb = { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
        }
      }
      if (!vb) {
        const b = safeSvgBBox(curSvg, curSvg);
        if (b.width > 0 && b.height > 0) vb = b;
      }
      if (!vb) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const n of graph.nodes.values()) {
          minX = Math.min(minX, n.bbox.x);
          minY = Math.min(minY, n.bbox.y);
          maxX = Math.max(maxX, n.bbox.x + n.bbox.width);
          maxY = Math.max(maxY, n.bbox.y + n.bbox.height);
        }
        vb = Number.isFinite(minX)
          ? { x: minX - 16, y: minY - 16, width: Math.max(40, maxX - minX + 32), height: Math.max(40, maxY - minY + 32) }
          : { x: 0, y: 0, width: 200, height: 120 };
      }
      mmBounds = vb;
      mmSvg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.width} ${vb.height}`);

      // 画分组轮廓
      for (const cl of graph.clusters.values()) {
        if (!cl.bbox.width || !cl.bbox.height) continue;
        const r = document.createElementNS(SVG_NS, 'rect');
        r.setAttribute('x', String(cl.bbox.x));
        r.setAttribute('y', String(cl.bbox.y));
        r.setAttribute('width', String(cl.bbox.width));
        r.setAttribute('height', String(cl.bbox.height));
        r.setAttribute('rx', '6');
        r.setAttribute('class', 'mmd-mm-cluster');
        mmSvg.appendChild(r);
      }
      // 画连线骨架
      for (const e of graph.edges) {
        const fn = graph.nodes.get(e.from);
        const tn = graph.nodes.get(e.to);
        if (!fn || !tn) continue;
        const ln = document.createElementNS(SVG_NS, 'line');
        ln.setAttribute('x1', String(fn.bbox.cx));
        ln.setAttribute('y1', String(fn.bbox.cy));
        ln.setAttribute('x2', String(tn.bbox.cx));
        ln.setAttribute('y2', String(tn.bbox.cy));
        ln.setAttribute('class', 'mmd-mm-edge');
        mmSvg.appendChild(ln);
        mmEdgeShapes.set(e.id, ln);
      }
      // 画节点色块
      for (const n of graph.nodes.values()) {
        const r = document.createElementNS(SVG_NS, 'rect');
        const w = Math.max(12, n.bbox.width || 28);
        const h = Math.max(8, n.bbox.height || 16);
        const x = n.bbox.width ? n.bbox.x : n.bbox.cx - w / 2;
        const y = n.bbox.height ? n.bbox.y : n.bbox.cy - h / 2;
        r.setAttribute('x', String(x));
        r.setAttribute('y', String(y));
        r.setAttribute('width', String(w));
        r.setAttribute('height', String(h));
        r.setAttribute('rx', '3');
        r.setAttribute('class', 'mmd-mm-node');
        mmSvg.appendChild(r);
        mmNodeShapes.set(n.id, r);
      }
      syncMinimapHighlight(lastResult);
    }

    function syncMinimapHighlight(result) {
      for (const [id, r] of mmNodeShapes) {
        r.classList.remove('is-sel', 'is-up', 'is-down', 'is-both', 'is-dim');
        if (!result || !result.hasSelection) continue;
        if (result.selectedNodes.has(id)) r.classList.add('is-sel');
        else if (result.bothNodes.has(id)) r.classList.add('is-both');
        else if (result.upstreamNodes.has(id)) r.classList.add('is-up');
        else if (result.downstreamNodes.has(id)) r.classList.add('is-down');
        else r.classList.add('is-dim');
      }
      for (const [eid, ln] of mmEdgeShapes) {
        ln.classList.remove('is-sel', 'is-up', 'is-down', 'is-both', 'is-dim');
        if (!result || !result.hasSelection) continue;
        const role = result.activeEdges.get(eid);
        if (role === 'up') ln.classList.add('is-up');
        else if (role === 'down') ln.classList.add('is-down');
        else if (role === 'both') ln.classList.add('is-both');
        else if (role === 'sel') ln.classList.add('is-sel');
        else ln.classList.add('is-dim');
      }
    }

    function updateMinimapViewport() {
      const svgRect = curSvg.getBoundingClientRect ? curSvg.getBoundingClientRect() : null;
      const stageRect = stage.getBoundingClientRect ? stage.getBoundingClientRect() : null;
      const scrollOverflow = stage.scrollWidth > stage.clientWidth + 24 || stage.scrollHeight > stage.clientHeight + 24;
      const transformOverflow = Boolean(svgRect && stageRect && svgRect.width > 0 && svgRect.height > 0 && (
        svgRect.width > stageRect.width + 24
        || svgRect.height > stageRect.height + 24
        || svgRect.left < stageRect.left - 12
        || svgRect.right > stageRect.right + 12
        || svgRect.top < stageRect.top - 12
        || svgRect.bottom > stageRect.bottom + 12
      ));
      const overflow = scrollOverflow || transformOverflow;
      minimapWrap.hidden = !overflow;
      if (!overflow || minimapCollapsed) return;
      if (!svgRect || !stageRect || !svgRect.width || !svgRect.height) return;
      const x0 = Math.max(0, Math.min(1, (stageRect.left - svgRect.left) / svgRect.width));
      const y0 = Math.max(0, Math.min(1, (stageRect.top - svgRect.top) / svgRect.height));
      const x1 = Math.max(x0, Math.min(1, (stageRect.right - svgRect.left) / svgRect.width));
      const y1 = Math.max(y0, Math.min(1, (stageRect.bottom - svgRect.top) / svgRect.height));
      mmVp.style.left = (x0 * 100).toFixed(2) + '%';
      mmVp.style.top = (y0 * 100).toFixed(2) + '%';
      mmVp.style.width = Math.max(6, (x1 - x0) * 100).toFixed(2) + '%';
      mmVp.style.height = Math.max(6, (y1 - y0) * 100).toFixed(2) + '%';
    }

    // 小地图点击 / 拖拽快速跳转视口
    let mmDragging = false;
    const panByMinimapEvent = (e) => {
      const r = mmCanvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const rx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      const ry = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      if (zoomer && typeof zoomer.centerOnRatio === 'function') {
        zoomer.centerOnRatio(rx, ry);
      }
    };
    mmCanvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      mmDragging = true;
      panByMinimapEvent(e);
    });
    const onMmMove = (e) => { if (mmDragging) panByMinimapEvent(e); };
    const onMmUp = () => { mmDragging = false; };
    window.addEventListener('mousemove', onMmMove);
    window.addEventListener('mouseup', onMmUp);

    // 聚焦到指定元素集合（或当前全部高亮区域）
    function focusTargets(targetEls) {
      const els = (targetEls && targetEls.length ? targetEls : null);
      if (!els || !zoomer || typeof zoomer.focusClientRect !== 'function') return;
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (const el of els) {
        if (!el || typeof el.getBoundingClientRect !== 'function') continue;
        const r = el.getBoundingClientRect();
        if (!r.width && !r.height) continue;
        left = Math.min(left, r.left);
        top = Math.min(top, r.top);
        right = Math.max(right, r.right);
        bottom = Math.max(bottom, r.bottom);
      }
      if (!Number.isFinite(left)) return;
      zoomer.focusClientRect(
        { left, top, right, bottom, width: right - left, height: bottom - top },
        { pad: 68, maxScale: 1.75, rightInset: 0 }
      );
    }

    function focusSelection() {
      if (!lastResult || !lastResult.hasSelection) return;
      const els = [];
      for (const nid of [...lastResult.selectedNodes, ...lastResult.upstreamNodes, ...lastResult.downstreamNodes, ...lastResult.bothNodes]) {
        const n = graph.nodes.get(nid);
        if (n?.el) els.push(n.el);
      }
      for (const cid of lastResult.activeClusters) {
        const cl = graph.clusters.get(cid);
        if (cl?.el) els.push(cl.el);
      }
      if (!els.length && lastResult.selectedEdge?.el) els.push(lastResult.selectedEdge.el);
      focusTargets(els);
    }

    function panToNode(nodeId) {
      const n = graph.nodes.get(nodeId);
      if (!n || !n.el) return;
      const r = n.el.getBoundingClientRect ? n.el.getBoundingClientRect() : null;
      if (!r || (!r.width && !r.height)) return;
      if (zoomer && typeof zoomer.focusClientRect === 'function') {
        zoomer.focusClientRect(r, { pad: 96, maxScale: Math.max(zoomer.scale || 1, 1.05), minScale: zoomer.scale || 1, rightInset: 0, preserveZoomIfFits: true });
      }
    }

    function renderInspector() {
      if (!lastResult || !lastResult.hasSelection || !selection) {
        relOpen = false;
        inspector.hidden = true;
        inspector.innerHTML = '';
        return;
      }
      inspector.hidden = false;
      const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

      const modeSegHtml = selection.kind === 'edge'
        ? ''
        : `<div class="mmd-ix-seg" role="group" aria-label="高亮范围">${MODE_OPTIONS.map((m) =>
            `<button type="button" class="mmd-ix-mode-btn${m.id === mode ? ' active' : ''}" data-ix-mode="${m.id}" title="${esc(m.title)}" aria-pressed="${m.id === mode}">${esc(m.label)}</button>`
          ).join('')}</div><span class="mmd-ix-sep" aria-hidden="true"></span>`;

      const inCount = lastResult.incomingList.length;
      const outCount = lastResult.outgoingList.length;
      const memCount = lastResult.clusterMembers.length;
      const totalRel = inCount + outCount + (selection.kind === 'cluster' ? memCount : 0);

      let relBadgeHtml = '';
      if (selection.kind === 'edge') {
        relBadgeHtml = '<span class="mmd-ix-cnt">两端</span>';
      } else if (selection.kind === 'cluster') {
        relBadgeHtml = `<span class="mmd-ix-cnt is-sel">组${memCount}</span><span class="mmd-ix-cnt is-up">↑${inCount}</span><span class="mmd-ix-cnt is-down">↓${outCount}</span>`;
      } else {
        relBadgeHtml = `<span class="mmd-ix-cnt is-up">↑${inCount}</span><span class="mmd-ix-cnt is-down">↓${outCount}</span>`;
      }

      const renderJumpSection = (heading, items, badgeCls) => {
        if (!items || !items.length) return '';
        const rows = items.map((it) => {
          const edgeTag = it.edgeLabel ? `<span class="mmd-ix-edge-tag" title="${esc(it.edgeLabel)}">${esc(it.edgeLabel)}</span>` : '';
          return `<button type="button" class="mmd-ix-jump ${badgeCls}" data-ix-jump-kind="node" data-ix-jump-id="${esc(it.nodeId)}" title="点击选中并居中跳转到：${esc(it.label)}"><span class="mmd-ix-jump-dot"></span><span class="mmd-ix-jump-name">${esc(it.label)}</span>${edgeTag}</button>`;
        }).join('');
        return `<div class="mmd-ix-sec"><div class="mmd-ix-sec-head">${esc(heading)} <span>${items.length}</span></div><div class="mmd-ix-list">${rows}</div></div>`;
      };

      const popContent = relOpen
        ? [
            selection.kind === 'cluster' ? renderJumpSection('组内节点', lastResult.clusterMembers, 'is-sel') : '',
            renderJumpSection(selection.kind === 'edge' ? '起点来源' : '上游输入', lastResult.incomingList, 'is-up'),
            renderJumpSection(selection.kind === 'edge' ? '终点去向' : '下游输出', lastResult.outgoingList, 'is-down'),
          ].filter(Boolean).join('') || '<div class="mmd-ix-empty">无关联节点</div>'
        : '';

      inspector.innerHTML = `
        <div class="mmd-ix-bar" role="toolbar" aria-label="高亮控制">
          ${modeSegHtml}
          <button type="button" class="mmd-ix-op-btn${isolate ? ' active' : ''}" data-ix-isolate aria-pressed="${isolate}" title="隐藏所有无关节点和连线（快捷键 I）">隐藏无关</button>
          <button type="button" class="mmd-ix-op-btn" data-ix-focus title="缩放居中到高亮区域（快捷键 F）">聚焦</button>
          <span class="mmd-ix-sep" aria-hidden="true"></span>
          <button type="button" class="mmd-ix-rel-btn${relOpen ? ' active' : ''}" data-ix-rel-toggle aria-expanded="${relOpen}"${totalRel === 0 ? ' disabled' : ''} title="展开或收起上下游跳转列表">
            ${relBadgeHtml}
            <svg class="ic mmd-ix-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="${relOpen ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4'}"/></svg>
          </button>
          <button type="button" class="mmd-ix-icon-btn" data-ix-clear title="取消高亮（Esc）" aria-label="取消高亮">
            <svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>
          </button>
        </div>
        <div class="mmd-ix-pop"${relOpen ? '' : ' hidden'}>
          ${popContent}
        </div>
      `;

      inspector.querySelectorAll('[data-ix-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          mode = btn.dataset.ixMode || 'direct';
          recomputeAndPaint();
        });
      });
      inspector.querySelector('[data-ix-isolate]')?.addEventListener('click', () => {
        isolate = !isolate;
        recomputeAndPaint();
      });
      inspector.querySelector('[data-ix-focus]')?.addEventListener('click', () => focusSelection());
      inspector.querySelector('[data-ix-rel-toggle]')?.addEventListener('click', () => {
        relOpen = !relOpen;
        renderInspector();
      });
      inspector.querySelector('[data-ix-clear]')?.addEventListener('click', () => clearSelection());
      inspector.querySelectorAll('[data-ix-jump-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.ixJumpKind || 'node';
          const id = btn.dataset.ixJumpId;
          if (!id) return;
          setSelection({ kind: k, id });
          if (k === 'node') panToNode(id);
          else focusSelection();
        });
      });
    }

    function recomputeAndPaint() {
      lastResult = computeHighlightGraph(graph, selection, mode);
      applySvgHighlight(curSvg, graph, lastResult, isolate);
      syncMinimapHighlight(lastResult);
      renderInspector();
    }

    function clearHover() {
      if (!hoverTarget) return;
      for (const el of curSvg.querySelectorAll('.mmd-ix-hover')) el.classList.remove('mmd-ix-hover');
      hoverTarget = null;
    }

    function setSelection(nextSel) {
      relOpen = false;
      selection = nextSel;
      recomputeAndPaint();
    }

    function clearSelection() {
      if (!selection) return false;
      relOpen = false;
      selection = null;
      recomputeAndPaint();
      lastClearAt = Date.now();
      return true;
    }

    function hitTargetFromEvent(e) {
      const target = e.target;
      if (!target || !curSvg.contains(target)) return null;
      const marked = target.closest ? target.closest('[data-mmd-ix-id]') : null;
      if (!marked || !curSvg.contains(marked)) return null;
      return {
        kind: marked.dataset.mmdIxKind,
        id: marked.dataset.mmdIxId,
        el: marked,
      };
    }

    function onSvgMouseOver(e) {
      if (!graph.interactive) return;
      const hit = hitTargetFromEvent(e);
      const nextKey = hit ? `${hit.kind}:${hit.id}` : null;
      if (nextKey === hoverTarget) return;
      clearHover();
      if (!hit) return;
      hoverTarget = nextKey;
      if (hit.kind === 'node') {
        const n = graph.nodes.get(hit.id);
        const els = n?.extraEls?.length ? n.extraEls : [n?.el];
        els.forEach((el) => el?.classList?.add('mmd-ix-hover'));
      } else if (hit.kind === 'cluster') {
        graph.clusters.get(hit.id)?.el?.classList?.add('mmd-ix-hover');
      } else if (hit.kind === 'edge') {
        const edge = graph.edges.find((x) => x.id === hit.id);
        edge?.el?.classList?.add('mmd-ix-hover');
        edge?.labelEl?.classList?.add('mmd-ix-hover');
      }
    }

    function onSvgMouseLeave() {
      clearHover();
    }

    function onSvgClick(e) {
      if (!graph.interactive) return;
      if (zoomer && typeof zoomer.wasDragged === 'function' && zoomer.wasDragged()) return;
      const hit = hitTargetFromEvent(e);
      if (hit) {
        e.preventDefault();
        e.stopPropagation();
        if (selection && selection.kind === hit.kind && selection.id === hit.id) {
          clearSelection();
        } else {
          setSelection({ kind: hit.kind, id: hit.id });
        }
        return;
      }
      // 点图内空白：有选中时先取消选中并阻止关全屏；无选中时不拦，交由外部处理
      if (selection) {
        e.preventDefault();
        e.stopPropagation();
        clearSelection();
      }
    }

    function onSvgDblClick(e) {
      if (!graph.interactive) return;
      const hit = hitTargetFromEvent(e);
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      setSelection({ kind: hit.kind, id: hit.id });
      focusSelection();
    }

    function onKeyDown(e) {
      if (!box.isConnected) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const tag = String((e.target && e.target.tagName) || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return;
      if (e.key === 'm' || e.key === 'M') {
        if (!minimapWrap.hidden) {
          e.preventDefault();
          setMinimapCollapsed(!minimapCollapsed);
        }
        return;
      }
      if (!selection) return;
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        focusSelection();
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        isolate = !isolate;
        recomputeAndPaint();
      } else if (selection.kind !== 'edge' && ['1', '2', '3', '4'].includes(e.key)) {
        // 有选中时 1..4 优先切换高亮模式（注意阻止 zoomer 自己的 '1' 1:1 抢键）
        const map = { '1': 'direct', '2': 'chain', '3': 'upstream', '4': 'downstream' };
        e.preventDefault();
        e.stopPropagation();
        mode = map[e.key];
        recomputeAndPaint();
      }
    }

    function bindSvg(targetSvg) {
      curSvg = targetSvg;
      curSvg.classList.toggle('mmd-ix-ready', graph.interactive);
      curSvg.addEventListener('mouseover', onSvgMouseOver);
      curSvg.addEventListener('mouseleave', onSvgMouseLeave);
      curSvg.addEventListener('click', onSvgClick);
      curSvg.addEventListener('dblclick', onSvgDblClick);
    }

    function unbindSvg(targetSvg) {
      if (!targetSvg) return;
      targetSvg.classList.remove('mmd-ix-ready', 'mmd-ix-has-sel', 'mmd-ix-isolate');
      targetSvg.removeEventListener('mouseover', onSvgMouseOver);
      targetSvg.removeEventListener('mouseleave', onSvgMouseLeave);
      targetSvg.removeEventListener('click', onSvgClick);
      targetSvg.removeEventListener('dblclick', onSvgDblClick);
    }

    const onBoxMouseDown = (e) => {
      if (relOpen && !inspector.contains(e.target)) {
        relOpen = false;
        renderInspector();
      }
    };
    box.addEventListener('mousedown', onBoxMouseDown);

    bindSvg(curSvg);
    rebuildMinimapContent();
    updateMinimapViewport();
    // 捕获阶段先拦截有选中态时的 1..4 / F / I / M 快捷键
    window.addEventListener('keydown', onKeyDown, true);

    function setSvg(nextSvg, nextCode) {
      const prevSel = selection ? { ...selection } : null;
      clearHover();
      unbindSvg(curSvg);
      if (typeof nextCode === 'string') curCode = nextCode;
      graph = extractGraphFromSvg(nextSvg, curCode, curPalette);
      bindSvg(nextSvg);
      // 尽量保持之前的选中节点/分组（布局重排后 ID 通常保持一致）
      if (prevSel && graph.interactive) {
        const exists = (prevSel.kind === 'node' && graph.nodes.has(prevSel.id))
          || (prevSel.kind === 'cluster' && graph.clusters.has(prevSel.id))
          || (prevSel.kind === 'edge' && graph.edges.some((e) => e.id === prevSel.id));
        selection = exists ? prevSel : null;
      } else {
        selection = null;
      }
      rebuildMinimapContent();
      recomputeAndPaint();
      requestAnimationFrame(updateMinimapViewport);
    }

    function destroy() {
      clearHover();
      unbindSvg(curSvg);
      box.removeEventListener('mousedown', onBoxMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('mousemove', onMmMove);
      window.removeEventListener('mouseup', onMmUp);
      inspector.remove();
      minimapWrap.remove();
    }

    return {
      get graph() { return graph; },
      hasSelection: () => Boolean(selection),
      wasRecentlyCleared: (ms = 450) => lastClearAt > 0 && (Date.now() - lastClearAt) < ms,
      getSelection: () => (selection ? { ...selection } : null),
      setSelection,
      clearSelection,
      setMode: (nextMode) => {
        if (MODE_OPTIONS.some((m) => m.id === nextMode)) {
          mode = nextMode;
          recomputeAndPaint();
        }
      },
      setIsolate: (next) => {
        isolate = Boolean(next);
        recomputeAndPaint();
      },
      focusSelection,
      setSvg,
      onViewChange: () => updateMinimapViewport(),
      isInteractiveHit: (e) => Boolean(graph.interactive && hitTargetFromEvent(e)),
      destroy,
    };
  }

  MI.MermaidInteractive = {
    MODE_OPTIONS,
    detectDiagramKind,
    parseSubgraphMembership,
    resolveEdgeEndpointsFromId,
    computeHighlightGraph,
    extractGraphFromSvg,
    attach,
    __initFn: initMermaidInteractive,
  };
}
initMermaidInteractive();
