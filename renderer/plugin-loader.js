// plugin-loader.js —— 渲染器插件机制
// 插件 API：api.registerRenderer(['.ext1', '.ext2'], ({path, name, ext, content}) => HTMLElement)
// 后注册的插件优先；内置渲染器最先注册。
window.MI = window.MI || {};

MI.renderers = []; // [{exts:Set, fn}]

MI.registerRenderer = function (exts, fn) {
  const set = new Set(exts.map((e) => String(e).toLowerCase().replace(/^\./, '')));
  MI.renderers.push({ exts: set, fn });
};

MI.renderFor = function (file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  for (let i = MI.renderers.length - 1; i >= 0; i--) {
    if (MI.renderers[i].exts.has(ext)) return MI.renderers[i].fn;
  }
  return null; // 无匹配 → 走默认文本编辑器
};

// ---------- marked 扩展：Obsidian 的 ==高亮== ----------
// 为什么必须扩展而不是事后正则：marked 的内联 tokenizer 顺序是「扩展 → 内置规则」，
// 扩展匹配不上时反引号代码段会整段被 codespan 吃掉，所以代码块里的 == 不会被误染
// （事后对 HTML 做正则会连 <code> 里的内容一起改，行级正则又会漏掉跨行/嵌套）。
// 不注册的后果：同一份文档在实时预览里是高亮、在预览里是裸 ==文本== ——
// 用户报的「实时预览和预览差别非常大」里就有这一条。
if (window.marked && typeof window.marked.use === 'function') {
  try {
    window.marked.use({
      extensions: [{
        name: 'mdHighlight',
        level: 'inline',
        start(src) { const i = src.indexOf('=='); return i < 0 ? undefined : i; },
        tokenizer(src) {
          const m = /^==(?=\S)([\s\S]*?\S)==/.exec(src);
          if (!m) return undefined;
          return { type: 'mdHighlight', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) };
        },
        renderer(token) { return '<mark>' + this.parser.parseInline(token.tokens) + '</mark>'; },
      }],
    });
  } catch (e) { MI.logErr('md.markedExt', e); }
}

// ---------- 脚注（Obsidian 的 [^1]） ----------
// 不做的话 marked 会把 `[^1]: 脚注内容` 当成**链接引用定义**（`[label]: url`）→ 正文里的
// `[^1]` 变成指向"脚注内容文字。"的怪链接、脚注正文整段从页面消失（实测）。
// 做法：**预扫描**（跳过代码围栏）把定义行收集起来并从源码里摘掉，再让 marked 正常解析；
// 行内 `[^1]` 用一个内联扩展渲染成上标。序号按定义出现顺序 —— 与 live 侧
// MI.footnoteNoIn 同一套规则（各写一套会出现 live [1] / 预览 [2]）。
// ⚠ 序号必须在 parse **之前**就算好：引用在正文、定义在文末时，marked 是先渲染引用
//   后渲染定义的（渲染期采集表还是空的，实测会退回显示标签文本）。
let mdFootnoteDefs = new Map();   // label -> { no, text }
function stripAndCollectFootnotes(src, locations = null) {
  const lines = String(src).split('\n');
  const out = [];
  const kept = [];
  const defs = new Map();
  let fence = null, no = 0;
  // ⚠ `\r?$`：文档多为 CRLF，按 `\n` 切分后行尾留着 `\r`，`(.*)$` 会把 `\r` 吃进脚注正文
  const defRe = /^ {0,3}\[\^([^\]]+)\]:[ \t]*(.*?)\r?$/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fm = /^\s*(```+|~~~+)/.exec(line);
    if (fm) {
      const mark = fm[1][0];
      if (!fence) fence = mark;
      else if (fence === mark) fence = null;
      out.push(line);
      kept.push(i);
      continue;
    }
    if (!fence) {
      const d = defRe.exec(line);
      if (d) {
        no++;
        // 续行（缩进 2 空格以上）也算定义内容
        let text = d[2];
        while (i + 1 < lines.length && /^[ \t]{2,}\S/.test(lines[i + 1])) { text += '\n' + lines[++i].trim(); }
        defs.set(d[1], { no, text: text.trim() });
        continue;   // 定义行从源码里摘掉
      }
    }
    out.push(line);
    kept.push(i);
  }
  mdFootnoteDefs = defs;
  if (locations) PreviewLocation.filterLines(locations, kept);
  return out.join('\n');
}
MI.footnoteCount = () => mdFootnoteDefs.size;
MI.resetFootnotes = () => { mdFootnoteDefs = new Map(); };
if (window.marked && typeof window.marked.use === 'function') {
  try {
    window.marked.use({
      extensions: [{
        name: 'mdFootnoteRef',
        level: 'inline',
        start(src) { const i = src.indexOf('[^'); return i < 0 ? undefined : i; },
        tokenizer(src) {
          const m = /^\[\^([^\]]+)\]/.exec(src);
          if (!m) return undefined;
          return { type: 'mdFootnoteRef', raw: m[0], label: m[1] };
        },
        renderer(token) {
          const def = mdFootnoteDefs.get(token.label);
          const no = def ? def.no : token.label;
          return '<sup class="md-fnref" id="fnref-' + escapeAttr(token.label) + '">[' + no + ']</sup>';
        },
      }],
    });
  } catch (e) { MI.logErr('md.markedExt', e); }
}
function escapeAttr(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
// 文末脚注区（parse 之后调用）
MI.renderFootnotes = function (container) {
  if (!container || !mdFootnoteDefs.size) return;
  const list = document.createElement('div');
  list.className = 'md-footnotes';
  [...mdFootnoteDefs.entries()].forEach(([label, def]) => {
    const row = document.createElement('div');
    row.className = 'md-footnote';
    row.id = 'fn-' + label;
    const no = document.createElement('span');
    no.className = 'md-footnote-no';
    no.textContent = '[' + def.no + ']';
    const body = document.createElement('span');
    body.className = 'md-footnote-body';
    // 脚注内容里允许行内 markdown
    try { body.innerHTML = window.marked.parseInline(def.text); } catch { body.textContent = def.text; }
    row.appendChild(no); row.appendChild(body);
    list.appendChild(row);
  });
  container.appendChild(list);
  mdFootnoteDefs = new Map();
};

// ---------- 使用日志（性能埋点 + 错误捕获，定位卡顿/卡死用）----------
MI.log = function (level, tag, msg) {
  try { if (window.myIDE && window.myIDE.log) window.myIDE.log.write(level, tag, msg); } catch {}
};
MI.logErr = function (tag, e) { MI.log('ERROR', tag, (e && e.stack) || String(e)); };
// 性能埋点：包装 fn（同步/异步皆可），耗时超过 threshold 才记录
MI.perf = function (tag, fn, threshold = 200) {
  const t0 = performance.now();
  const done = () => {
    const ms = performance.now() - t0;
    if (ms >= threshold) MI.log('PERF', tag, ms.toFixed(0) + 'ms');
    return ms;
  };
  let r;
  try { r = fn(); } catch (e) { done(); MI.logErr(tag, e); throw e; }
  if (r && typeof r.then === 'function') {
    return r.then((v) => { done(); return v; }, (e) => { done(); MI.logErr(tag, e); throw e; });
  }
  done();
  return r;
};
window.addEventListener('error', (e) => {
  MI.log('ERROR', 'renderer', (e.message || 'error') + ' @ ' + (e.filename || '') + ':' + (e.lineno || 0));
});
window.addEventListener('unhandledrejection', (e) => {
  MI.log('ERROR', 'renderer-promise', String((e.reason && e.reason.stack) || e.reason));
});

// ---------- 内置渲染器 ----------
// 页内锚点滚动（markdown 链接跳转用）
function scrollToAnchor(container, rawId) {
  if (!container || !rawId) return;
  const id = decodeURIComponent(rawId);
  const target = [...container.querySelectorAll('[id]')].find((el) => el.id === id);
  if (target) { try { target.scrollIntoView({ block: 'start' }); } catch {} }
}
// ---------- 缩放查看器（图片 / SVG 通用，零依赖）----------
// 实现要点：
//   ① 缩放用「显式像素宽高 + 滚动容器」，不用 transform —— 放大后可直接用滚动条 / 拖拽平移，
//      且容器高度真实反映缩放结果（transform 不改变布局尺寸，父容器高度会失效）。
//   ② 居中用「容器 flex + 子元素 margin:auto」而不用 justify-content:center ——
//      后者在内容溢出时会把左上角推到容器外、滚动条也够不着（经典坑）。
//   ③ 尺寸未知（图片未 load 完 / jsdom）时不写死像素，退回 CSS max-width:100%，
//      等 load 事件再 refresh 一次重新适应。
// 返回：{ scale, setScale, zoomBy, fit, reset, refresh, apply, destroy }
MI.createZoomer = function (opts) {
  const stage = opts.stage;
  let el = opts.el;
  const MIN = opts.min || 0.05;
  const MAX = opts.max || 16;
  const STEP = opts.step || 1.25;
  let scale = 1;
  let nat = { w: 0, h: 0 };
  let mode = opts.initial === 1 ? 'free' : 'fit'; // fit：跟随窗口自动重算；free：用户指定倍数

  const bar = opts.bar || null;
  const pct = document.createElement('span');
  pct.className = 'zoom-pct';

  function measure() {
    const tag = String(el.tagName || '').toLowerCase();
    let w = 0, h = 0;
    if (tag === 'svg') {
      try {
        const vb = el.viewBox && el.viewBox.baseVal;
        if (vb && vb.width && vb.height) { w = vb.width; h = vb.height; }
      } catch {}
    } else {
      w = el.naturalWidth || 0;
      h = el.naturalHeight || 0;
    }
    if (!w || !h) {
      const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      w = (r && r.width) || w;
      h = (r && r.height) || h;
    }
    nat = { w, h };
    return nat;
  }

  function stageSize() {
    const r = stage.getBoundingClientRect ? stage.getBoundingClientRect() : null;
    let w = stage.clientWidth || (r && r.width) || 0;
    let h = stage.clientHeight || (r && r.height) || 0;
    // 减去 padding：clientWidth 含内边距，不减的话「适应」出来的图会刚好溢出、平白多出滚动条
    try {
      const cs = window.getComputedStyle(stage);
      w -= (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      h -= (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    } catch {}
    if (opts.padX) w -= opts.padX;
    if (opts.padY) h -= opts.padY;
    return { w: Math.max(0, w), h: Math.max(0, h) };
  }

  // 适应窗口：位图默认不放大（避免糊）；矢量 SVG 可通过 maxFitScale 适度放大
  const MAX_FIT = opts.maxFitScale || 1;
  function fitScale() {
    measure();
    const s = stageSize();
    if (!s.w || !s.h || !nat.w || !nat.h) return 1;
    const slack = 4; // 缩放元素按 content-box 计宽（边框不计入），留几像素余量免得「刚好」时冒出滚动条
    return Math.min(MAX_FIT, (s.w - slack) / nat.w, (s.h - slack) / nat.h);
  }

  function apply() {
    if (!nat.w || !nat.h) { // 尺寸未知：交给 CSS
      el.style.maxWidth = '100%';
      el.style.maxHeight = '100%';
      return;
    }
    // content-box：width/height 就是图片内容尺寸（全局 * 是 border-box，会因 1px 边框挤压并轻微变形）
    el.style.boxSizing = 'content-box';
    el.style.width = Math.max(1, Math.round(nat.w * scale)) + 'px';
    el.style.height = Math.max(1, Math.round(nat.h * scale)) + 'px';
    el.style.maxWidth = 'none';
    el.style.maxHeight = 'none';
    pct.textContent = Math.round(scale * 100) + '%';
    try { opts.onViewChange?.(); } catch {}
  }

  // ev 给定时以光标为锚点：缩放前后光标下的那一点保持不动
  function setScale(next, ev) {
    const before = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    scale = Math.min(MAX, Math.max(MIN, next));
    mode = 'free';
    apply();
    if (ev && before && before.width && before.height) {
      const rx = (ev.clientX - before.left) / before.width;
      const ry = (ev.clientY - before.top) / before.height;
      const after = el.getBoundingClientRect();
      stage.scrollLeft += (after.left + rx * after.width) - ev.clientX;
      stage.scrollTop += (after.top + ry * after.height) - ev.clientY;
    }
    try { opts.onViewChange?.(); } catch {}
    return scale;
  }
  function zoomBy(k, ev) { return setScale(scale * k, ev); }
  function fit() { mode = 'fit'; scale = fitScale(); apply(); return scale; }
  function reset() { return setScale(1); }
  function refresh(reFit) {
    if (mode === 'fit' || reFit) return fit();
    measure();
    apply();
    return scale;
  }
  function resized() {
    if (mode === 'fit') { scale = fitScale(); apply(); }
    else { try { opts.onViewChange?.(); } catch {} }
  }

  function centerOnRatio(rx, ry) {
    if (!el.getBoundingClientRect || !stage.getBoundingClientRect) return;
    const er = el.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    if (!er.width || !er.height) return;
    const cx = (er.left - sr.left) + stage.scrollLeft + rx * er.width;
    const cy = (er.top - sr.top) + stage.scrollTop + ry * er.height;
    stage.scrollLeft = Math.max(0, cx - stage.clientWidth / 2);
    stage.scrollTop = Math.max(0, cy - stage.clientHeight / 2);
    try { opts.onViewChange?.(); } catch {}
  }

  function focusClientRect(rect, focusOpts = {}) {
    if (!rect || !el.getBoundingClientRect || !stage.getBoundingClientRect) return;
    const before = el.getBoundingClientRect();
    if (!before.width || !before.height) return;
    const pad = Number.isFinite(focusOpts.pad) ? focusOpts.pad : 68;
    const rightInset = Number.isFinite(focusOpts.rightInset) ? focusOpts.rightInset : 0;
    const maxS = Number.isFinite(focusOpts.maxScale) ? focusOpts.maxScale : 1.75;
    const minS = Number.isFinite(focusOpts.minScale) ? focusOpts.minScale : MIN;
    const rx = ((rect.left + rect.right) / 2 - before.left) / before.width;
    const ry = ((rect.top + rect.bottom) / 2 - before.top) / before.height;
    const availW = Math.max(120, stage.clientWidth - rightInset - pad * 2);
    const availH = Math.max(120, stage.clientHeight - pad * 2);
    let targetScale = scale;
    if (!(focusOpts.preserveZoomIfFits && rect.width <= availW && rect.height <= availH)) {
      const ratio = Math.min(availW / Math.max(1, rect.width), availH / Math.max(1, rect.height));
      targetScale = Math.min(maxS, Math.max(minS, scale * ratio));
    }
    if (Math.abs(targetScale - scale) > 0.01) {
      setScale(targetScale);
    }
    const after = el.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    const cx = (after.left - sr.left) + stage.scrollLeft + rx * after.width;
    const cy = (after.top - sr.top) + stage.scrollTop + ry * after.height;
    const nextLeft = Math.max(0, cx - (stage.clientWidth - rightInset) / 2);
    const nextTop = Math.max(0, cy - stage.clientHeight / 2);
    if (typeof stage.scrollTo === 'function' && !focusOpts.instant) {
      try { stage.scrollTo({ left: nextLeft, top: nextTop, behavior: 'smooth' }); }
      catch { stage.scrollLeft = nextLeft; stage.scrollTop = nextTop; }
    } else {
      stage.scrollLeft = nextLeft;
      stage.scrollTop = nextTop;
    }
    try { opts.onViewChange?.(); } catch {}
  }

  // ---------- 控制条：－ 100% ＋ | 适应 1:1 | 附加按钮 ----------
  if (bar) {
    const IC_MINUS = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9"/></svg>';
    const IC_PLUS = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>';
    const mkBtn = (label, title, fn, cls, html) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'zoom-btn' + (cls ? ' ' + cls : '');
      if (html) b.innerHTML = html;
      else b.textContent = label;
      b.title = title;
      b.addEventListener('mousedown', (e) => e.preventDefault()); // 不抢焦点（编辑器/快捷键）
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); fn(); });
      return b;
    };
    const mkSep = () => {
      const s = document.createElement('span');
      s.className = 'zoom-sep';
      s.setAttribute('aria-hidden', 'true');
      return s;
    };
    bar.appendChild(mkBtn('－', '缩小（Ctrl+滚轮向下 / -）', () => zoomBy(1 / STEP), '', IC_MINUS + '<span class="sr-only">－</span>'));
    pct.title = '当前缩放比例（点击恢复 100%）';
    pct.addEventListener('click', (e) => { e.stopPropagation(); reset(); });
    bar.appendChild(pct);
    bar.appendChild(mkBtn('＋', '放大（Ctrl+滚轮向上 / +）', () => zoomBy(STEP), '', IC_PLUS + '<span class="sr-only">＋</span>'));
    bar.appendChild(mkSep());
    bar.appendChild(mkBtn('适应', '适应窗口（0）', () => fit()));
    bar.appendChild(mkBtn('1:1', '原始像素 100%（1）', () => reset()));
    if ((opts.extra || []).length) bar.appendChild(mkSep());
    for (const [label, title, fn, html] of (opts.extra || [])) bar.appendChild(mkBtn(label, title, fn, 'zoom-extra', html));
  }

  // ---------- 滚轮：默认滚动（画布习惯），Ctrl/⌘ + 滚轮才缩放 ----------
  // 早期版本无修饰键也缩放，于是"滚轮被缩放抢走了，放大后没法上下滑动"。
  // 现在纯滚轮不拦截 —— 交给容器的原生滚动（放大后就是平移看图），只处理 Ctrl+滚轮：
  const onWheel = (e) => {
    if (!(e.ctrlKey || e.metaKey)) return; // 不 preventDefault：垂直/Shift 横滚都按原生行为走
    e.preventDefault(); // 挡掉 Chromium 自己的整页缩放
    zoomBy(e.deltaY < 0 ? STEP : 1 / STEP, e);
  };
  stage.addEventListener('wheel', onWheel, { passive: false });

  // ---------- 拖拽平移（左键：内容溢出才接管；中键：画布习惯，随时可拖） ----------
  let drag = null;
  let lastDragEndedAt = 0;
  const canPan = () => stage.scrollWidth > stage.clientWidth + 1 || stage.scrollHeight > stage.clientHeight + 1;
  const onDown = (e) => {
    const mid = e.button === 1;
    if (e.button !== 0 && !mid) return;
    if (!mid && !canPan()) return;
    drag = { x: e.clientX, y: e.clientY, sl: stage.scrollLeft, st: stage.scrollTop, moved: false };
    if (mid) stage.classList.add('panning');
    e.preventDefault(); // 阻止图片被当作拖拽源、阻止选中、阻止中键自动滚动
  };
  const onMove = (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 5) {
      drag.moved = true;
      stage.classList.add('panning');
    }
    if (drag.moved) {
      stage.scrollLeft = drag.sl - dx;
      stage.scrollTop = drag.st - dy;
    }
  };
  const onUp = () => {
    if (drag) {
      if (drag.moved) lastDragEndedAt = Date.now();
      drag = null;
      stage.classList.remove('panning');
    }
  };
  const onStageScroll = () => { try { opts.onViewChange?.(); } catch {} };
  stage.addEventListener('mousedown', onDown);
  stage.addEventListener('scroll', onStageScroll, { passive: true });
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);

  // ---------- 双击切换「适应 ↔ 100%」 ----------
  const onDblClick = (e) => {
    if (typeof opts.shouldDblClick === 'function' && !opts.shouldDblClick(e)) return;
    if (mode === 'fit') reset(); else fit();
  };
  if (opts.dblclick) el.addEventListener('dblclick', onDblClick);

  // ---------- 窗口尺寸变化：仅 fit 态自动重算 ----------
  let ro = null;
  if (typeof window.ResizeObserver === 'function') {
    ro = new window.ResizeObserver(resized);
    try { ro.observe(stage); } catch {}
  }

  // ---------- 快捷键（全屏浮层用；Esc 由调用方处理） ----------
  const onKey = (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return; // 组合键归应用快捷键（Ctrl+= 字号等）
    const t = String((e.target && e.target.tagName) || '').toLowerCase();
    if (t === 'input' || t === 'textarea') return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomBy(STEP); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomBy(1 / STEP); }
    else if (e.key === '0') { e.preventDefault(); fit(); }
    else if (e.key === '1') { e.preventDefault(); reset(); }
  };
  const keyTarget = opts.keys === true ? window : opts.keys || null;
  keyTarget?.addEventListener('keydown', onKey);

  function setElement(nextEl, reFit) {
    if (!nextEl || nextEl === el) return refresh(reFit);
    if (opts.dblclick) el.removeEventListener('dblclick', onDblClick);
    el = nextEl;
    if (opts.dblclick) el.addEventListener('dblclick', onDblClick);
    return refresh(reFit !== false);
  }

  function destroy() {
    stage.removeEventListener('wheel', onWheel);
    stage.removeEventListener('mousedown', onDown);
    stage.removeEventListener('scroll', onStageScroll);
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    if (opts.dblclick) el.removeEventListener('dblclick', onDblClick);
    keyTarget?.removeEventListener('keydown', onKey);
    if (ro) { try { ro.disconnect(); } catch {} }
  }

  measure();
  if (mode === 'fit') scale = fitScale();
  apply();

  return {
    get scale() { return scale; },
    setScale, zoomBy, fit, reset, refresh, setElement, apply, destroy,
    centerOnRatio, focusClientRect,
    wasDragged: () => (Date.now() - lastDragEndedAt) < 220,
  };
};

// ---------- 图片查看器（标签页内嵌）：缩放工具条 + 滚轮缩放 + 拖拽平移 ----------
MI.buildImageViewer = function (src, alt) {
  const root = document.createElement('div');
  root.className = 'img-view';
  const stage = document.createElement('div');
  stage.className = 'img-stage';
  const img = document.createElement('img');
  img.src = src;
  img.alt = alt || '图片预览';
  img.draggable = false;
  stage.appendChild(img);
  const bar = document.createElement('div');
  bar.className = 'zoom-bar img-bar';
  const canvas = document.createElement('div');
  canvas.className = 'img-canvas';
  canvas.appendChild(stage);
  canvas.appendChild(bar);
  root.appendChild(canvas);
  const z = MI.createZoomer({
    stage, el: img, bar, dblclick: true,
    extra: [['⛶ 全屏', '全屏查看（Esc 关闭）', () => MI.showImgLightbox(src, alt), '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:12px;height:12px"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg><span class="sr-only">⛶ </span>全屏']],
  });
  // 图片解码完成才有真实尺寸：重新量一次并按适应态收口
  img.addEventListener('load', () => z.refresh(true));
  root.__zoomer = z; // 供测试/调试直接驱动缩放
  return root;
};

// ---------- 图片全屏查看：Markdown / 图片查看器 / 图文画布共用 ----------
// 滚轮缩放、拖拽平移、双击切换、Esc / 点击空白关闭；同一时刻只有一个实例
let closeImgLightbox = null;
MI.showImgLightbox = function (src, alt, onClose) {
  closeImgLightbox?.();
  const origin = document.activeElement;
  const box = document.createElement('dialog');
  box.className = 'img-lightbox';
  box.setAttribute('aria-label', '图片预览');
  const stage = document.createElement('div');
  stage.className = 'img-stage img-lb-stage';
  const img = document.createElement('img');
  img.src = src;
  img.alt = alt || '';
  img.draggable = false;
  stage.appendChild(img);
  const bar = document.createElement('div');
  bar.className = 'zoom-bar img-bar img-lb-bar';
  box.appendChild(stage);
  box.appendChild(bar);
  document.body.appendChild(box);
  if (typeof box.showModal === 'function') box.showModal();
  else box.setAttribute('open', '');
  function close() {
    if (closeImgLightbox !== close) return;
    closeImgLightbox = null;
    z.destroy();
    box.remove();
    if (origin?.isConnected) origin.focus({ preventScroll: true });
    onClose?.();
  }
  const z = MI.createZoomer({
    stage, el: img, bar, initial: 'fit', keys: box, dblclick: true,
    extra: [['关闭', '关闭（Esc）', close, '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:12px;height:12px"><path d="M4 4l8 8M12 4l-8 8"/></svg>关闭']],
  });
  closeImgLightbox = close;
  img.addEventListener('load', () => z.refresh(true));
  // 点空白关闭（图本身是拖拽起点，不算空白）
  stage.addEventListener('click', (e) => { if (e.target === stage) close(); });
  box.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  box.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  bar.querySelector('button').focus({ preventScroll: true });
  return Object.assign(z, { close });
};

// ---------- Mermaid 主题调色板 & 宽图内联可读性工具（可独立单测） ----------
const MERMAID_THEME_VARS = [
  '--bg', '--bg-panel', '--bg-hover',
  '--text', '--text-bright', '--text-dim',
  '--border-mid', '--accent', '--green', '--yellow', '--red',
  '--ui-font-size',
];

function clampByte(n) {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function parseMmdColor(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const hexM = /^#([0-9a-fA-F]{3,8})$/.exec(s);
  if (hexM) {
    const h = hexM[1];
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return { r, g, b, a };
    }
    if (h.length === 6 || h.length === 8) {
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return { r, g, b, a };
    }
    return null;
  }
  const srgbM = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i.exec(s);
  if (srgbM) {
    let a = 1;
    if (srgbM[4] != null) a = srgbM[4].endsWith('%') ? parseFloat(srgbM[4]) / 100 : parseFloat(srgbM[4]);
    return {
      r: parseFloat(srgbM[1]) * 255,
      g: parseFloat(srgbM[2]) * 255,
      b: parseFloat(srgbM[3]) * 255,
      a: Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 1,
    };
  }
  const rgbM = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(s);
  if (rgbM) {
    let a = 1;
    if (rgbM[4] != null) a = rgbM[4].endsWith('%') ? parseFloat(rgbM[4]) / 100 : parseFloat(rgbM[4]);
    return {
      r: parseFloat(rgbM[1]),
      g: parseFloat(rgbM[2]),
      b: parseFloat(rgbM[3]),
      a: Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 1,
    };
  }
  return null;
}

function toHexMmd(c) {
  return '#' + [c.r, c.g, c.b].map((v) => clampByte(v).toString(16).padStart(2, '0')).join('');
}

function normalizeHexMmd(raw, fallbackHex, backdropHex) {
  const parsed = parseMmdColor(raw);
  if (!parsed) return fallbackHex;
  if (parsed.a >= 0.999 || !backdropHex) return toHexMmd(parsed);
  const bg = parseMmdColor(backdropHex) || { r: 33, g: 33, b: 33, a: 1 };
  const a = Math.max(0, Math.min(1, parsed.a));
  return toHexMmd({
    r: parsed.r * a + bg.r * (1 - a),
    g: parsed.g * a + bg.g * (1 - a),
    b: parsed.b * a + bg.b * (1 - a),
  });
}

function mixHexMmd(hexA, hexB, weightB) {
  const a = parseMmdColor(hexA) || { r: 0, g: 0, b: 0 };
  const b = parseMmdColor(hexB) || { r: 0, g: 0, b: 0 };
  const w = Math.max(0, Math.min(1, Number(weightB) || 0));
  return toHexMmd({
    r: a.r * (1 - w) + b.r * w,
    g: a.g * (1 - w) + b.g * w,
    b: a.b * (1 - w) + b.b * w,
  });
}

function relativeLuminanceMmd(hex) {
  const c = parseMmdColor(hex);
  if (!c) return 0;
  const lin = [c.r, c.g, c.b].map((v) => {
    const s = Math.max(0, Math.min(255, v)) / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatioMmd(hex1, hex2) {
  const l1 = relativeLuminanceMmd(hex1);
  const l2 = relativeLuminanceMmd(hex2);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function pickContrastPole(bgHex) {
  const lightPole = '#ffffff';
  const darkPole = '#0d1117';
  return contrastRatioMmd(lightPole, bgHex) >= contrastRatioMmd(darkPole, bgHex) ? lightPole : darkPole;
}

function ensureContrastMmd(fgHex, bgHex, minRatio = 4.5) {
  if (contrastRatioMmd(fgHex, bgHex) >= minRatio) return fgHex;
  const pole = pickContrastPole(bgHex);
  if (contrastRatioMmd(pole, bgHex) < minRatio) return pole;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (contrastRatioMmd(mixHexMmd(fgHex, pole, mid), bgHex) >= minRatio) hi = mid;
    else lo = mid;
  }
  return mixHexMmd(fgHex, pole, hi);
}

function ensureDualContrastMmd(fgHex, bg1Hex, bg2Hex, minRatio = 4.5) {
  const c1 = ensureContrastMmd(fgHex, bg1Hex, minRatio);
  if (!bg2Hex || contrastRatioMmd(c1, bg2Hex) >= minRatio) return c1;
  return ensureContrastMmd(c1, bg2Hex, minRatio);
}

function pickContrastingTextMmd(bgHex, lightCandidate, darkCandidate, minRatio = 5.5) {
  const cLight = contrastRatioMmd(lightCandidate, bgHex);
  const cDark = contrastRatioMmd(darkCandidate, bgHex);
  const best = cLight >= cDark ? lightCandidate : darkCandidate;
  return ensureContrastMmd(best, bgHex, minRatio);
}

function shiftHueMmd(hex, deg) {
  const c = parseMmdColor(hex);
  if (!c) return hex;
  const r = c.r / 255, g = c.g / 255, b = c.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  h = (h + deg + 360) % 360;
  if (s < 0.08) s = 0.45;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return toHexMmd({
    r: hue2rgb(h / 360 + 1 / 3) * 255,
    g: hue2rgb(h / 360) * 255,
    b: hue2rgb(h / 360 - 1 / 3) * 255,
  });
}

function buildMermaidThemeVars(tokens = {}, isLight) {
  const src = tokens || {};
  const pick = (camel, cssName) => {
    const v = src[camel] != null && src[camel] !== '' ? src[camel] : src[cssName];
    return v != null ? String(v).trim() : '';
  };

  const rawBg = pick('bg', '--bg');
  const parsedBg = parseMmdColor(rawBg);
  let lightMode;
  if (typeof isLight === 'boolean') lightMode = isLight;
  else if (typeof src.isLight === 'boolean') lightMode = src.isLight;
  else if (parsedBg) lightMode = relativeLuminanceMmd(toHexMmd(parsedBg)) > 0.42;
  else lightMode = false;

  const def = lightMode
    ? {
        bg: '#ffffff', bgPanel: '#f5f5f5', bgHover: '#ebebed',
        text: '#262626', textBright: '#111111', textDim: '#737373',
        borderMid: '#c4c4cc', accent: '#2563eb',
        green: '#16a34a', yellow: '#ca8a04', red: '#dc2626',
      }
    : {
        bg: '#1f2223', bgPanel: '#16191a', bgHover: '#24292b',
        text: '#d3d9d7', textBright: '#f1f4f2', textDim: '#9da8a7',
        borderMid: '#4c5457', accent: '#68bb78',
        green: '#83c78e', yellow: '#dbba73', red: '#e5898a',
      };

  const bg = normalizeHexMmd(rawBg, def.bg, def.bg);
  const rawBgPanel = pick('bgPanel', '--bg-panel');
  const rawBgHover = pick('bgHover', '--bg-hover');
  const rawText = pick('text', '--text');
  const rawTextBright = pick('textBright', '--text-bright');
  const rawTextDim = pick('textDim', '--text-dim');
  const rawBorderMid = pick('borderMid', '--border-mid');
  const rawAccent = pick('accent', '--accent');
  const rawGreen = pick('green', '--green');
  const rawYellow = pick('yellow', '--yellow');
  const rawRed = pick('red', '--red');

  const textFallback = rawBg && !rawText ? (lightMode ? '#1e2430' : '#dde4ed') : def.text;
  const text = normalizeHexMmd(rawText, textFallback, bg);
  const textBrightFallback = rawText
    ? mixHexMmd(text, lightMode ? '#0b0e14' : '#ffffff', 0.42)
    : def.textBright;
  const textBright = normalizeHexMmd(rawTextBright, textBrightFallback, bg);
  const textDimFallback = rawText
    ? mixHexMmd(text, bg, 0.34)
    : def.textDim;
  const textDim = normalizeHexMmd(rawTextDim, textDimFallback, bg);

  const bgPanelFallback = rawBg
    ? mixHexMmd(bg, '#000000', lightMode ? 0.045 : 0.18)
    : def.bgPanel;
  const bgPanel = normalizeHexMmd(rawBgPanel, bgPanelFallback, bg);

  const bgHoverFallback = rawBg
    ? mixHexMmd(bg, lightMode ? '#000000' : '#ffffff', lightMode ? 0.075 : 0.07)
    : def.bgHover;
  const bgHover = normalizeHexMmd(rawBgHover, bgHoverFallback, bg);

  const borderMidFallback = rawBg || rawText
    ? mixHexMmd(bg, text, 0.28)
    : def.borderMid;
  const borderMid = normalizeHexMmd(rawBorderMid, borderMidFallback, bg);

  const accent = normalizeHexMmd(rawAccent, def.accent, bg);
  const green = normalizeHexMmd(rawGreen, def.green, bg);
  const yellow = normalizeHexMmd(rawYellow, def.yellow, bg);
  const red = normalizeHexMmd(rawRed, def.red, bg);

  const rawFont = pick('uiFontSize', '--ui-font-size');
  const fontNum = parseFloat(rawFont);
  const uiFontPx = Number.isFinite(fontNum) && fontNum > 0 ? Math.max(11, Math.min(20, fontNum)) : 13;
  const fontSize = Math.round(Math.max(13, Math.min(18, uiFontPx + 1))) + 'px';
  const fontFamily = 'Segoe UI, Microsoft YaHei, system-ui, sans-serif';

  // 卡片实际底色与 styles.css `.mermaid-box` 一致（暗色 +4.8% text / 浅色 +3.5% text）
  const cardBg = mixHexMmd(bg, text, lightMode ? 0.035 : 0.048);

  const accentRgb = parseMmdColor(accent) || { r: 0, g: 0, b: 0 };
  const accentChroma = Math.max(accentRgb.r, accentRgb.g, accentRgb.b) - Math.min(accentRgb.r, accentRgb.g, accentRgb.b);
  const isNeutralAccent = accentChroma < 18;
  const accentLum = relativeLuminanceMmd(accent);

  let primaryColor;
  if (lightMode) {
    const lifted = mixHexMmd(bg, '#ffffff', 0.45);
    const tintW = isNeutralAccent ? 0 : (accentLum < 0.2 ? 0.055 : 0.085);
    primaryColor = tintW ? mixHexMmd(lifted, accent, tintW) : lifted;
  } else {
    const cardLum = relativeLuminanceMmd(cardBg);
    const baseNode = relativeLuminanceMmd(bgHover) > cardLum + 0.008
      ? bgHover
      : mixHexMmd(cardBg, textBright, 0.085);
    const tintW = isNeutralAccent ? 0 : (accentLum > 0.52 ? 0.08 : 0.14);
    primaryColor = tintW ? mixHexMmd(baseNode, accent, tintW) : baseNode;
    // 防止高亮度强调色把深色节点背景冲淡，导致文字对比度下降
    if (relativeLuminanceMmd(primaryColor) > 0.23) {
      primaryColor = mixHexMmd(baseNode, accent, 0.05);
    }
  }

  let clusterBkg;
  if (lightMode) {
    clusterBkg = mixHexMmd(bgPanel, bgHover, 0.55);
    if (Math.abs(relativeLuminanceMmd(clusterBkg) - relativeLuminanceMmd(cardBg)) < 0.025) {
      clusterBkg = mixHexMmd(clusterBkg, text, 0.055);
    }
  } else {
    clusterBkg = relativeLuminanceMmd(bgPanel) < relativeLuminanceMmd(bg) - 0.004
      ? mixHexMmd(bgPanel, bg, 0.30)
      : mixHexMmd(bg, '#000000', 0.22);
  }

  const edgeLabelBackground = mixHexMmd(cardBg, bgPanel, 0.45);
  const primaryTextColor = ensureDualContrastMmd(textBright, primaryColor, cardBg, 6.0);
  const textColor = ensureDualContrastMmd(textBright, cardBg, clusterBkg, 6.0);
  const titleColor = ensureDualContrastMmd(textBright, clusterBkg, cardBg, 5.8);

  const primaryBorderColor = ensureDualContrastMmd(mixHexMmd(borderMid, accent, 0.36), primaryColor, cardBg, 2.5);
  const clusterBorder = ensureDualContrastMmd(mixHexMmd(borderMid, textDim, 0.25), clusterBkg, cardBg, 1.9);
  const lineColor = ensureDualContrastMmd(mixHexMmd(text, accent, 0.15), cardBg, clusterBkg, 5.2);

  const secondaryColor = mixHexMmd(cardBg, green, lightMode ? 0.14 : 0.20);
  const secondaryBorderColor = ensureContrastMmd(mixHexMmd(borderMid, green, 0.45), secondaryColor, 2.4);
  const secondaryTextColor = ensureContrastMmd(textBright, secondaryColor, 5.5);

  const tertiaryColor = mixHexMmd(cardBg, bgHover, 0.50);
  const tertiaryBorderColor = clusterBorder;
  const tertiaryTextColor = ensureContrastMmd(textBright, tertiaryColor, 5.5);

  // 时序图
  const actorLineColor = ensureContrastMmd(mixHexMmd(borderMid, textDim, 0.35), cardBg, 2.3);
  const sequenceNumberColor = pickContrastingTextMmd(lineColor, textBright, bg, 5.5);
  const labelBoxBkgColor = mixHexMmd(clusterBkg, accent, lightMode ? 0.12 : 0.16);
  const labelTextColor = ensureContrastMmd(textBright, labelBoxBkgColor, 5.5);
  const loopTextColor = ensureContrastMmd(text, cardBg, 5.0);
  const activationBkgColor = mixHexMmd(cardBg, accent, lightMode ? 0.16 : 0.24);
  const activationBorderColor = ensureContrastMmd(mixHexMmd(accent, borderMid, 0.25), activationBkgColor, 2.4);
  const noteBkgColor = mixHexMmd(cardBg, yellow, lightMode ? 0.22 : 0.20);
  const noteBorderColor = ensureContrastMmd(mixHexMmd(yellow, borderMid, 0.30), noteBkgColor, 2.3);
  const noteTextColor = ensureContrastMmd(textBright, noteBkgColor, 5.8);
  const rectBkgColor = mixHexMmd(cardBg, accent, lightMode ? 0.08 : 0.10);

  // ER 图 & 类图 & 状态图
  let rowOdd = mixHexMmd(primaryColor, cardBg, 0.22);
  let rowEven = mixHexMmd(clusterBkg, primaryColor, 0.32);
  if (contrastRatioMmd(primaryTextColor, rowOdd) < 5.2) rowOdd = cardBg;
  if (contrastRatioMmd(primaryTextColor, rowEven) < 5.2) rowEven = clusterBkg;
  const edgeLabelTextColor = ensureContrastMmd(textBright, edgeLabelBackground, 5.5);
  const compositeTitleBackground = mixHexMmd(clusterBkg, primaryColor, 0.45);
  const altBackground = mixHexMmd(clusterBkg, cardBg, 0.50);
  const errorBkgColor = mixHexMmd(cardBg, red, lightMode ? 0.16 : 0.24);
  const errorTextColor = ensureContrastMmd(textBright, errorBkgColor, 5.5);

  // 甘特图
  const sectionBkgColor = mixHexMmd(cardBg, bgPanel, 0.50);
  const altSectionBkgColor = mixHexMmd(cardBg, bgHover, 0.45);
  const gridColor = ensureContrastMmd(mixHexMmd(borderMid, cardBg, 0.35), cardBg, 1.5);
  const taskBkgColor = mixHexMmd(cardBg, accent, lightMode ? 0.28 : 0.36);
  const taskBorderColor = ensureContrastMmd(accent, taskBkgColor, 2.0);
  const taskTextColor = ensureContrastMmd(textBright, taskBkgColor, 5.0);
  const taskTextDarkColor = ensureContrastMmd(textBright, sectionBkgColor, 5.0);
  const activeTaskBkgColor = mixHexMmd(cardBg, green, lightMode ? 0.28 : 0.36);
  const activeTaskBorderColor = ensureContrastMmd(green, activeTaskBkgColor, 2.0);
  const doneTaskBkgColor = mixHexMmd(cardBg, textDim, 0.24);
  const doneTaskBorderColor = borderMid;
  const critBkgColor = mixHexMmd(cardBg, red, lightMode ? 0.30 : 0.40);
  const critBorderColor = ensureContrastMmd(red, critBkgColor, 2.0);

  // 分类色板（Mindmap / Timeline / Pie / GitGraph）
  const paletteSeeds = [
    accent,
    green,
    yellow,
    shiftHueMmd(accent, 140),
    shiftHueMmd(accent, 210),
    red,
    shiftHueMmd(green, 65),
    shiftHueMmd(accent, -75),
    shiftHueMmd(yellow, 45),
    shiftHueMmd(accent, 95),
    shiftHueMmd(green, -60),
    shiftHueMmd(red, 45),
  ];
  const scaleVars = {};
  for (let i = 0; i < 8; i++) {
    const cFill = mixHexMmd(cardBg, paletteSeeds[i], lightMode ? 0.24 : 0.30);
    scaleVars['cScale' + i] = cFill;
    scaleVars['cScaleLabel' + i] = ensureContrastMmd(textBright, cFill, 5.5);
    const gFill = mixHexMmd(cardBg, paletteSeeds[i], lightMode ? 0.55 : 0.62);
    scaleVars['git' + i] = gFill;
    scaleVars['gitInv' + i] = pickContrastingTextMmd(gFill, '#ffffff', '#0d1117', 4.5);
    scaleVars['gitBranchLabel' + i] = textColor;
  }
  const pieVars = {};
  for (let i = 0; i < 12; i++) {
    pieVars['pie' + (i + 1)] = mixHexMmd(cardBg, paletteSeeds[i], lightMode ? 0.62 : 0.66);
  }

  return {
    darkMode: !lightMode,
    background: cardBg,
    fontFamily,
    fontSize,
    primaryColor,
    primaryTextColor,
    primaryBorderColor,
    secondaryColor,
    secondaryTextColor,
    secondaryBorderColor,
    tertiaryColor,
    tertiaryTextColor,
    tertiaryBorderColor,
    mainBkg: primaryColor,
    nodeBkg: primaryColor,
    nodeBorder: primaryBorderColor,
    nodeTextColor: primaryTextColor,
    lineColor,
    arrowheadColor: lineColor,
    defaultLinkColor: lineColor,
    textColor,
    titleColor,
    edgeLabelBackground,
    clusterBkg,
    clusterBorder,
    // 时序图
    actorBkg: primaryColor,
    actorBorder: primaryBorderColor,
    actorTextColor: primaryTextColor,
    actorLineColor,
    signalColor: lineColor,
    signalTextColor: textColor,
    sequenceNumberColor,
    labelBoxBkgColor,
    labelBoxBorderColor: clusterBorder,
    labelTextColor,
    loopTextColor,
    activationBkgColor,
    activationBorderColor,
    noteBkgColor,
    noteBorderColor,
    noteTextColor,
    rectBkgColor,
    // ER / 类 / 状态图
    rowOdd,
    rowEven,
    attributeBackgroundColorOdd: rowOdd,
    attributeBackgroundColorEven: rowEven,
    classText: primaryTextColor,
    relationColor: lineColor,
    relationLabelBackground: edgeLabelBackground,
    relationLabelColor: edgeLabelTextColor,
    stateBkg: primaryColor,
    stateLabelColor: primaryTextColor,
    transitionColor: lineColor,
    transitionLabelColor: edgeLabelTextColor,
    labelBackgroundColor: edgeLabelBackground,
    compositeBackground: clusterBkg,
    compositeTitleBackground,
    compositeBorder: clusterBorder,
    altBackground,
    errorBkgColor,
    errorTextColor,
    // 甘特图
    sectionBkgColor,
    altSectionBkgColor,
    sectionBkgColor2: altSectionBkgColor,
    gridColor,
    taskBkgColor,
    taskBorderColor,
    taskTextColor,
    taskTextDarkColor,
    taskTextLightColor: taskTextColor,
    taskTextOutsideColor: textColor,
    activeTaskBkgColor,
    activeTaskBorderColor,
    doneTaskBkgColor,
    doneTaskBorderColor,
    critBkgColor,
    critBorderColor,
    todayLineColor: red,
    // 饼图 & 象限图 & 分类色板
    pieTitleTextColor: textColor,
    pieSectionTextColor: textColor,
    pieLegendTextColor: textColor,
    pieStrokeColor: cardBg,
    pieOuterStrokeColor: clusterBorder,
    quadrant1Fill: primaryColor,
    quadrant2Fill: mixHexMmd(cardBg, accent, lightMode ? 0.14 : 0.18),
    quadrant3Fill: clusterBkg,
    quadrant4Fill: secondaryColor,
    quadrant1TextFill: primaryTextColor,
    quadrant2TextFill: textColor,
    quadrant3TextFill: titleColor,
    quadrant4TextFill: secondaryTextColor,
    quadrantTitleFill: textColor,
    quadrantXAxisTextFill: textColor,
    quadrantYAxisTextFill: textColor,
    quadrantInternalBorderStrokeFill: clusterBorder,
    quadrantExternalBorderStrokeFill: primaryBorderColor,
    tagLabelColor: primaryTextColor,
    tagLabelBackground: primaryColor,
    tagLabelBorder: primaryBorderColor,
    commitLabelColor: textColor,
    commitLabelBackground: edgeLabelBackground,
    ...pieVars,
    ...scaleVars,
  };
}

function readMermaidThemeTokens() {
  const out = {};
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return out;
  const rootEl = document.documentElement;
  const bodyEl = document.body;
  const rootCs = rootEl ? getComputedStyle(rootEl) : null;
  const bodyCs = bodyEl ? getComputedStyle(bodyEl) : null;

  let probe = null;
  const resolveExpr = (expr) => {
    if (!bodyEl && !rootEl) return '';
    try {
      if (!probe) {
        probe = document.createElement('span');
        probe.style.cssText = 'position:fixed;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;';
        (bodyEl || rootEl).appendChild(probe);
      }
      probe.style.color = '';
      probe.style.color = expr;
      return String(getComputedStyle(probe).color || '').trim();
    } catch {
      return '';
    }
  };

  try {
    const map = [
      ['bg', '--bg'], ['bgPanel', '--bg-panel'], ['bgHover', '--bg-hover'],
      ['text', '--text'], ['textBright', '--text-bright'], ['textDim', '--text-dim'],
      ['borderMid', '--border-mid'], ['accent', '--accent'],
      ['green', '--green'], ['yellow', '--yellow'], ['red', '--red'],
      ['uiFontSize', '--ui-font-size'],
    ];
    for (const [key, cssVar] of map) {
      const bv = bodyCs ? String(bodyCs.getPropertyValue(cssVar) || '').trim() : '';
      const rv = rootCs ? String(rootCs.getPropertyValue(cssVar) || '').trim() : '';
      let val = bv || rv;
      if (key !== 'uiFontSize' && val && /(?:var|color-mix)\s*\(/i.test(val)) {
        const resolved = resolveExpr(val);
        if (resolved) val = resolved;
      }
      out[key] = val;
    }
  } finally {
    if (probe) probe.remove();
  }
  return out;
}

function readMermaidThemeState() {
  const tokens = readMermaidThemeTokens();
  const hasThemeApi = typeof window !== 'undefined' && window.Theme;
  let isLight;
  if (hasThemeApi && typeof window.Theme.isLight === 'function') {
    isLight = !!window.Theme.isLight();
  } else if (typeof document !== 'undefined' && document.body && document.body.classList) {
    isLight = document.body.classList.contains('theme-light-family');
  } else if (tokens.bg && parseMmdColor(tokens.bg)) {
    isLight = relativeLuminanceMmd(toHexMmd(parseMmdColor(tokens.bg))) > 0.42;
  } else {
    isLight = false;
  }

  let themeId = '';
  if (hasThemeApi && typeof window.Theme.current === 'function') {
    themeId = String(window.Theme.current() || '');
  }
  const bodyThemeClasses = typeof document !== 'undefined' && document.body && document.body.className
    ? String(document.body.className)
        .split(/\s+/)
        .filter((c) => /^theme-/.test(c))
        .sort()
        .join(',')
    : '';
  const tokenSig = MERMAID_THEME_VARS.map((cssVar, idx) => {
    const keys = ['bg', 'bgPanel', 'bgHover', 'text', 'textBright', 'textDim', 'borderMid', 'accent', 'green', 'yellow', 'red', 'uiFontSize'];
    return tokens[keys[idx]] || '';
  }).join('|');

  const signature = [isLight ? 'light' : 'dark', themeId, bodyThemeClasses, tokenSig].join('::');
  return { isLight, themeId, tokens, signature };
}

function extractMermaidSvgSize(svg) {
  if (!svg) return { width: 0, height: 0 };
  let width = 0;
  let height = 0;
  try {
    const vb = svg.viewBox && svg.viewBox.baseVal;
    if (vb && Number.isFinite(vb.width) && vb.width > 0) {
      width = vb.width;
      height = Number.isFinite(vb.height) && vb.height > 0 ? vb.height : 0;
    }
  } catch {}
  if (width <= 0 && typeof svg.getAttribute === 'function') {
    const vbAttr = String(svg.getAttribute('viewBox') || '').trim();
    if (vbAttr) {
      const parts = vbAttr.split(/[\s,]+/).map(Number);
      if (parts.length === 4 && Number.isFinite(parts[2]) && parts[2] > 0) {
        width = parts[2];
        if (Number.isFinite(parts[3]) && parts[3] > 0) height = parts[3];
      }
    }
  }
  if (width <= 0) {
    const styleStr = (svg.style && svg.style.maxWidth) || (typeof svg.getAttribute === 'function' ? svg.getAttribute('style') : '') || '';
    const mwM = /(?:^|;|\s)max-width\s*:\s*([\d.]+)px/i.exec(String(styleStr)) || /^([\d.]+)px$/i.exec(String(styleStr).trim());
    if (mwM && Number(mwM[1]) > 0) width = Number(mwM[1]);
  }
  if (width <= 0 && typeof svg.getAttribute === 'function') {
    const wAttr = String(svg.getAttribute('width') || '').trim();
    if (/^[\d.]+(?:px)?$/i.test(wAttr)) width = parseFloat(wAttr);
  }
  if (width <= 0 && typeof svg.getBoundingClientRect === 'function') {
    const rect = svg.getBoundingClientRect();
    if (rect && rect.width > 0) {
      width = rect.width;
      if (rect.height > 0) height = rect.height;
    }
  }
  return { width: Number.isFinite(width) && width > 0 ? width : 0, height: Number.isFinite(height) && height > 0 ? height : 0 };
}

function measureMermaidBoxInnerWidth(container) {
  if (!container) return 0;
  let cw = Number(container.clientWidth) || 0;
  if (cw <= 0 && typeof container.getBoundingClientRect === 'function') {
    const r = container.getBoundingClientRect();
    if (r && r.width > 0) cw = r.width;
  }
  if (cw <= 0) return 0;
  if (typeof getComputedStyle === 'function') {
    try {
      const cs = getComputedStyle(container);
      const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      if (Number.isFinite(pad) && pad > 0 && cw > pad) cw -= pad;
    } catch {}
  }
  return Math.max(0, cw);
}

function evaluateMermaidWideScroll(naturalWidthOrOpts, containerWidthArg, optsArg) {
  let naturalWidth;
  let containerWidth;
  let opts;
  if (naturalWidthOrOpts && typeof naturalWidthOrOpts === 'object') {
    naturalWidth = Number(naturalWidthOrOpts.naturalWidth);
    containerWidth = Number(naturalWidthOrOpts.containerWidth);
    opts = naturalWidthOrOpts;
  } else {
    naturalWidth = Number(naturalWidthOrOpts);
    containerWidth = Number(containerWidthArg);
    opts = optsArg || {};
  }
  const minScale = Number.isFinite(opts.minScale) && opts.minScale > 0 ? opts.minScale : 0.68;
  const targetScale = Number.isFinite(opts.targetScale) && opts.targetScale > 0 ? opts.targetScale : 0.88;
  if (!Number.isFinite(naturalWidth) || naturalWidth <= 0 || !Number.isFinite(containerWidth) || containerWidth <= 0) {
    return {
      wide: false,
      scale: 1,
      naturalWidth: Number.isFinite(naturalWidth) && naturalWidth > 0 ? naturalWidth : 0,
      containerWidth: Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : 0,
      targetWidth: 0,
    };
  }
  const scale = containerWidth / naturalWidth;
  const wide = scale < minScale;
  const targetWidth = wide
    ? Math.min(Math.round(naturalWidth), Math.max(Math.ceil(containerWidth + 24), Math.round(naturalWidth * targetScale)))
    : 0;
  return { wide, scale, naturalWidth, containerWidth, targetWidth };
}

function applyMermaidWideScroll(container, svg, opts) {
  if (!container) return { wide: false, scale: 1, naturalWidth: 0, containerWidth: 0, targetWidth: 0 };
  const liveSvg = svg || [...container.children].find((n) => n.tagName && n.tagName.toLowerCase() === 'svg') || container.querySelector('svg');
  const natW = opts && Number.isFinite(opts.naturalWidth) ? opts.naturalWidth : extractMermaidSvgSize(liveSvg).width;
  const boxW = opts && Number.isFinite(opts.containerWidth) ? opts.containerWidth : measureMermaidBoxInnerWidth(container);
  const res = evaluateMermaidWideScroll(natW, boxW, opts);
  const prevWide = container.classList.contains('mmd-wide-scroll');
  const prevW = container.style.getPropertyValue('--mmd-wide-w');
  container.classList.toggle('mmd-wide-scroll', res.wide);
  let scrollHint = [...container.children].find((n) => n.classList && n.classList.contains('mmd-scroll-hint'));
  if (res.wide && res.targetWidth > 0) {
    const nextW = res.targetWidth + 'px';
    if (prevW !== nextW) container.style.setProperty('--mmd-wide-w', nextW);
    if (!scrollHint && typeof document !== 'undefined') {
      scrollHint = document.createElement('span');
      scrollHint.className = 'mmd-scroll-hint';
      scrollHint.setAttribute('aria-hidden', 'true');
      scrollHint.textContent = '↔ 宽图可横向滚动';
      container.appendChild(scrollHint);
    }
  } else {
    if (prevW) container.style.removeProperty('--mmd-wide-w');
    container.classList.remove('is-scrolled');
    if (scrollHint) scrollHint.remove();
  }
  const changed = prevWide !== res.wide || prevW !== container.style.getPropertyValue('--mmd-wide-w');
  if (changed && opts && typeof opts.onLayoutResize === 'function') {
    try { opts.onLayoutResize(res); } catch {}
  }
  return res;
}

MI.buildMermaidThemeVars = buildMermaidThemeVars;
MI.readMermaidThemeTokens = readMermaidThemeTokens;
MI.evaluateMermaidWideScroll = evaluateMermaidWideScroll;
MI.applyMermaidWideScroll = applyMermaidWideScroll;

// ---------- Mermaid 排列方式切换（纯预览重排，不修改原 Markdown 源码） ----------
// 支持：流程图（原样 / 紧凑竖排 / 直角竖排 / 多列 ELK / 横排 / 横排直角）及状态/类/ER图（原样 / 竖排 / 横排）。
// 预览、Live Preview、全屏查看器三处共用同一套预设、源码改写与 SVG 缓存；ELK 引擎按需懒加载。
MI.MermaidLayout = (() => {
  const FLOW_MODES = [
    { id: 'auto', short: '原样', title: '源码原样（保持原图方向与间距）', dir: null, init: null },
    { id: 'td-compact', short: '紧凑', title: '紧凑竖排（TD · 宽节点少折行 · 压缩高度）', dir: 'TD', init: { flowchart: { ranker: 'tight-tree', rankSpacing: 28, nodeSpacing: 24, wrappingWidth: 340, padding: 10, curve: 'basis' } } },
    { id: 'td-ortho', short: '直角', title: '直角竖排（TD · 正交折线 · 宽节点）', dir: 'TD', init: { flowchart: { ranker: 'network-simplex', rankSpacing: 34, nodeSpacing: 30, wrappingWidth: 340, padding: 10, curve: 'stepAfter' } } },
    { id: 'elk', short: '多列', title: '智能多列（ELK · 紧凑二维正交排布 · 一屏总览）', dir: 'TD', needsElk: true, init: { layout: 'elk', elk: { mergeEdges: false, nodePlacementStrategy: 'NETWORK_SIMPLEX' }, flowchart: { wrappingWidth: 420 } } },
    { id: 'lr', short: '横排', title: '横向展开（LR · 自左向右 · 宽屏视角）', dir: 'LR', init: { flowchart: { ranker: 'tight-tree', rankSpacing: 38, nodeSpacing: 24, wrappingWidth: 220, padding: 10, curve: 'basis' } } },
    { id: 'lr-ortho', short: '横直角', title: '横向直角（LR · 正交折线 · 宽屏视角）', dir: 'LR', init: { flowchart: { ranker: 'network-simplex', rankSpacing: 42, nodeSpacing: 26, wrappingWidth: 230, padding: 10, curve: 'stepAfter' } } },
  ];
  const DIR_MODES = [
    { id: 'auto', short: '原样', title: '源码原样（保持原图方向）', dir: null, init: null },
    { id: 'td', short: '竖排', title: '纵向展开（TD · 自上而下）', dir: 'TB', init: null },
    { id: 'lr', short: '横排', title: '横向展开（LR · 自左向右）', dir: 'LR', init: null },
  ];
  const prefMap = new Map();     // hash(code) -> modeId（同会话内记住每张图的选择）
  const svgCache = new Map();    // themeSig|mode|code -> svg string
  let lastTheme = null;
  let lastMermaid = null;
  let elkRegisteredFor = null;

  function hashCode(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36) + ':' + s.length;
  }

  // 提取去掉前置 frontmatter / 注释 / 空行后的首个有效声明行
  function inspectDiagram(code) {
    const raw = String(code || '').replace(/^\uFEFF/, '');
    let pos = 0;
    let frontmatterEnd = 0;
    const fm = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw);
    if (fm) { pos = fm[0].length; frontmatterEnd = fm[0].length; }
    const rest = raw.slice(pos);
    const lines = rest.split(/\r?\n/);
    let headerIdx = -1;
    let headerLine = '';
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (!t || t.startsWith('%%')) continue;
      headerIdx = i;
      headerLine = t;
      break;
    }
    if (headerIdx < 0) return { kind: 'other', frontmatterEnd };
    if (/^(?:flowchart|graph)(?:\s|$)/i.test(headerLine)) return { kind: 'flowchart', frontmatterEnd, headerIdx, lines };
    if (/^(?:stateDiagram(?:-v2)?|classDiagram(?:-v2)?|erDiagram)\b/i.test(headerLine)) return { kind: 'directional', frontmatterEnd, headerIdx, lines };
    return { kind: 'other', frontmatterEnd };
  }

  function modesFor(code) {
    const info = inspectDiagram(code);
    if (info.kind === 'flowchart') return FLOW_MODES;
    if (info.kind === 'directional') return DIR_MODES;
    return [];
  }

  function getMode(code) {
    const modes = modesFor(code);
    if (!modes.length) return 'auto';
    const saved = prefMap.get(hashCode(String(code || '').trim()));
    return modes.some((m) => m.id === saved) ? saved : 'auto';
  }

  function setMode(code, modeId) {
    const modes = modesFor(code);
    if (!modes.length) return 'auto';
    const valid = modes.some((m) => m.id === modeId) ? modeId : 'auto';
    prefMap.set(hashCode(String(code || '').trim()), valid);
    return valid;
  }

  function isHorizontal(code, modeId) {
    const m = modesFor(code).find((x) => x.id === modeId);
    return !!(m && m.dir === 'LR');
  }

  function rewrite(code, modeId) {
    const modes = modesFor(code);
    const mode = modes.find((m) => m.id === modeId);
    if (!mode || mode.id === 'auto') return String(code || '');
    const raw = String(code || '').replace(/^\uFEFF/, '');
    const info = inspectDiagram(raw);
    const prefix = raw.slice(0, info.frontmatterEnd);
    const lines = info.lines ? info.lines.slice() : raw.slice(info.frontmatterEnd).split(/\r?\n/);
    if (info.kind === 'flowchart') {
      if (mode.dir && info.headerIdx >= 0) {
        const line = lines[info.headerIdx];
        if (/^(\s*(?:flowchart|graph)\s+)(?:TB|TD|BT|RL|LR)\b/i.test(line)) {
          lines[info.headerIdx] = line.replace(/^(\s*(?:flowchart|graph)\s+)(?:TB|TD|BT|RL|LR)\b/i, '$1' + mode.dir);
        } else {
          lines[info.headerIdx] = line.replace(/^(\s*(?:flowchart|graph)\b)/i, '$1 ' + mode.dir);
        }
      }
      let body = lines.join('\n');
      if (mode.init && !/%%\{\s*init\s*:/i.test(body)) {
        body = '%%{init: ' + JSON.stringify(mode.init) + '}%%\n' + body;
      }
      return prefix + body;
    }
    if (info.kind === 'directional' && mode.dir && info.headerIdx >= 0) {
      let replaced = false;
      for (let i = info.headerIdx + 1; i < lines.length; i++) {
        if (/^\s*direction\s+(?:TB|TD|BT|RL|LR)\b/i.test(lines[i])) {
          lines[i] = lines[i].replace(/(direction\s+)(?:TB|TD|BT|RL|LR)\b/i, '$1' + mode.dir);
          replaced = true;
          break;
        }
      }
      if (!replaced) lines.splice(info.headerIdx + 1, 0, '  direction ' + mode.dir);
      return prefix + lines.join('\n');
    }
    return raw;
  }

  function currentTheme() {
    return readMermaidThemeState().signature;
  }

  function ensureTheme() {
    const state = readMermaidThemeState();
    if (!window.mermaid || !mermaid.initialize) return state.signature;
    if (lastTheme === state.signature && lastMermaid === window.mermaid) return state.signature;
    const themeVariables = buildMermaidThemeVars(state.tokens, state.isLight);
    try {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'loose',
        suppressErrorRendering: true,
        theme: 'base',
        themeVariables,
      });
    } catch {}
    lastTheme = state.signature;
    lastMermaid = window.mermaid;
    svgCache.clear();
    return state.signature;
  }

  function cacheKey(code, modeId) {
    return currentTheme() + '|' + (modeId || 'auto') + '|' + String(code || '');
  }

  function getCached(code, modeId) {
    if (lastTheme !== currentTheme() || lastMermaid !== window.mermaid) return null;
    return svgCache.has(cacheKey(code, modeId)) ? svgCache.get(cacheKey(code, modeId)) : null;
  }

  async function ensureElk() {
    if (!window.mermaid || typeof mermaid.registerLayoutLoaders !== 'function') return;
    if (elkRegisteredFor === window.mermaid) return;
    if (!window.mermaidLayoutElk && window.VendorLoader) {
      await VendorLoader.load('mermaidElk');
    }
    if (Array.isArray(window.mermaidLayoutElk)) {
      mermaid.registerLayoutLoaders(window.mermaidLayoutElk);
      elkRegisteredFor = window.mermaid;
    }
  }

  function cleanupMermaidTemp(id) {
    if (typeof document === 'undefined') return;
    const wrap = id ? document.getElementById('d' + id) : null;
    if (wrap && wrap.parentNode === document.body) wrap.remove();
    const el = id ? document.getElementById(id) : null;
    if (el && el.parentNode === document.body) el.remove();
    // 兜底清除任意直接挂在 body 下且含 Mermaid error 炸弹 SVG 的孤儿节点
    if (document.body) {
      for (const child of Array.from(document.body.children)) {
        if (child.tagName === 'DIV' && /^dmmd-/.test(child.id || '') && child.querySelector('svg[aria-roledescription="error"], .error-icon')) {
          child.remove();
        } else if (child.tagName && child.tagName.toLowerCase() === 'svg' && child.getAttribute('aria-roledescription') === 'error') {
          child.remove();
        }
      }
    }
  }

  async function render(code, modeId) {
    ensureMermaidThemeSync();
    if (window.VendorLoader) await VendorLoader.load('mermaid');
    if (!window.mermaid || !mermaid.render) throw new Error('mermaid 未加载');
    const mode = modeId || getMode(code);
    const modeObj = modesFor(code).find((m) => m.id === mode);
    if ((modeObj && modeObj.needsElk) || /\blayout\s*:\s*['"]?elk\b/i.test(String(code || ''))) {
      await ensureElk();
    }
    const theme = ensureTheme();
    const key = theme + '|' + mode + '|' + String(code || '');
    if (svgCache.has(key)) return svgCache.get(key);
    const prepared = rewrite(code, mode);
    const id = 'mmd-' + Math.random().toString(36).slice(2);
    let svg;
    try {
      ({ svg } = await mermaid.render(id, prepared));
    } finally {
      cleanupMermaidTemp(id);
    }
    if (svgCache.size > 120) svgCache.clear();
    svgCache.set(key, svg);
    return svg;
  }

  function clearCache() { svgCache.clear(); }

  return {
    modesFor,
    getMode,
    setMode,
    isHorizontal,
    rewrite,
    currentTheme,
    readThemeTokens: readMermaidThemeTokens,
    buildThemeVars: buildMermaidThemeVars,
    evaluateWideScroll: evaluateMermaidWideScroll,
    applyWideScroll: applyMermaidWideScroll,
    ensureTheme,
    getCached,
    render,
    clearCache,
  };
})();

let mermaidSyncInstalled = false;
let mermaidSyncedSignature = null;
let mermaidSyncQueued = false;
let mermaidRepaintGeneration = 0;
let mermaidRepaintRaf = 0;
let mermaidRepaintTimer = 0;
function scheduleMermaidThemeRepaint() {
  if (mermaidSyncQueued) return;
  if (typeof document === 'undefined' || !document.documentElement) return;
  // theme-switching 类移除也会触发 MutationObserver；同签名必须直接忽略，
  // 否则会递增 generation 把上一主题还在分帧的第二批队列无故取消。
  if (MI.MermaidLayout.currentTheme() === mermaidSyncedSignature) return;
  mermaidSyncQueued = true;
  const generation = ++mermaidRepaintGeneration;
  const run = () => {
    mermaidSyncQueued = false;
    mermaidRepaintRaf = 0;
    if (mermaidRepaintTimer) { clearTimeout(mermaidRepaintTimer); mermaidRepaintTimer = 0; }
    if (generation !== mermaidRepaintGeneration) return;
    if (typeof document === 'undefined' || !document.documentElement) return;
    const nextSig = MI.MermaidLayout.currentTheme();
    if (nextSig === mermaidSyncedSignature) return;
    mermaidSyncedSignature = nextSig;
    MI.MermaidLayout.clearCache();
    const targets = [];
    document.querySelectorAll('.md-view .mermaid-box[data-mermaid-source]').forEach((box) => {
      if (!box.closest?.('.hidden, [hidden]') && typeof box.__mmdRepaint === 'function') targets.push(box.__mmdRepaint);
    });
    document.querySelectorAll('.cm-md-mermaid-card').forEach((card) => {
      if (!card.closest?.('.hidden, [hidden]') && typeof card.__cmMmdRepaint === 'function') targets.push(card.__cmMmdRepaint);
    });
    if (!targets.length) return;
    if (targets.length <= 2) {
      targets.forEach((fn) => fn());
      return;
    }
    // 多图同帧上色会和首帧绘制抢预算：每帧最多重绘 2 张，先保证主题切换后首屏图立刻完成。
    let cursor = 0;
    const batch = () => {
      mermaidRepaintTimer = 0;
      if (generation !== mermaidRepaintGeneration) return;
      for (let i = 0; i < 2 && cursor < targets.length; i++) {
        try { targets[cursor++](); } catch {}
      }
      if (cursor >= targets.length) return;
      if (typeof requestAnimationFrame === 'function') mermaidRepaintRaf = requestAnimationFrame(() => { mermaidRepaintRaf = 0; mermaidRepaintTimer = setTimeout(batch, 0); });
      else mermaidRepaintTimer = setTimeout(batch, 0);
    };
    batch();
  };
  // rAF 让出当前任务，等首帧绘制完成后再 setTimeout(0) 合并派发；隐藏窗口 rAF 暂停时用 100ms 兜底避免永久卡住队列。
  if (typeof requestAnimationFrame === 'function') {
    mermaidRepaintRaf = requestAnimationFrame(() => {
      mermaidRepaintRaf = 0;
      if (mermaidRepaintTimer) { clearTimeout(mermaidRepaintTimer); mermaidRepaintTimer = 0; }
      mermaidRepaintTimer = setTimeout(run, 0);
    });
    if (!mermaidRepaintTimer) {
      mermaidRepaintTimer = setTimeout(() => {
        if (generation !== mermaidRepaintGeneration || !mermaidSyncQueued) return;
        try { if (mermaidRepaintRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(mermaidRepaintRaf); } catch {}
        mermaidRepaintRaf = 0;
        mermaidRepaintTimer = 0;
        run();
      }, 100);
    }
  } else {
    mermaidRepaintTimer = setTimeout(run, 0);
  }
}
function ensureMermaidThemeSync() {
  if (mermaidSyncInstalled || typeof window === 'undefined' || typeof document === 'undefined') return;
  mermaidSyncInstalled = true;
  mermaidSyncedSignature = MI.MermaidLayout.currentTheme();
  window.addEventListener('myide:theme-change', scheduleMermaidThemeRepaint);
  if (typeof MutationObserver === 'function') {
    const obs = new MutationObserver(scheduleMermaidThemeRepaint);
    try {
      if (document.body) obs.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
      if (document.documentElement) obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    } catch {}
  }
}

// ---------- SVG（mermaid 图）全屏查看 ----------
// md 预览 / Live Preview 两处的 mermaid 图共用：克隆 SVG 进浮层，可缩放、双击切换、Esc/点空白关闭；
// 传入 opts.code 时在底部悬浮条同步提供排列方式分段切换，重排后自动适应窗口并回同步卡片。
MI.showSvgFullscreen = function (svgEl, opts) {
  if (!svgEl) return null;
  const old = document.querySelector('.svg-fullscreen');
  if (old) old.remove();
  const box = document.createElement('div');
  box.className = 'svg-fullscreen';
  const stage = document.createElement('div');
  stage.className = 'img-stage svg-fs-stage';
  const card = document.createElement('div');
  card.className = 'svg-fs-card';
  const prepareSvg = (srcSvg) => {
    const s = srcSvg.cloneNode(true);
    // 清掉原图的尺寸约束（内联 max-width / width 属性），交给缩放器接管
    try {
      s.removeAttribute('width');
      s.removeAttribute('height');
      s.style.width = '';
      s.style.height = '';
      s.style.minWidth = '';
      s.style.minHeight = '';
      s.style.maxWidth = 'none';
      s.style.maxHeight = 'none';
    } catch {}
    return s;
  };
  let svg = prepareSvg(svgEl);
  card.appendChild(svg);
  stage.appendChild(card);
  const bar = document.createElement('div');
  bar.className = 'zoom-bar img-bar svg-fs-bar';
  box.appendChild(stage);
  box.appendChild(bar);
  document.body.appendChild(box);
  let ix = null;
  function close() {
    ix?.destroy?.();
    box.remove();
    window.removeEventListener('keydown', onKey);
    z.destroy();
  }
  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (ix && ix.hasSelection && ix.hasSelection()) {
        ix.clearSelection();
        return;
      }
      close();
    }
  }
  const z = MI.createZoomer({
    stage, el: svg, bar, initial: 'fit', keys: true, dblclick: true, maxFitScale: 1.5, padX: 60, padY: 52,
    onViewChange: () => ix?.onViewChange?.(),
    shouldDblClick: (e) => !(ix && ix.isInteractiveHit && ix.isInteractiveHit(e)),
    extra: [['关闭', '关闭（Esc）', () => close(), '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:12px;height:12px;vertical-align:-2px"><path d="M4 4l8 8M12 4l-8 8"/></svg>关闭']],
  });
  const code = opts && opts.code;
  const modes = code && MI.MermaidLayout ? MI.MermaidLayout.modesFor(code) : [];
  let curMode = (opts && opts.mode) || (code && MI.MermaidLayout ? MI.MermaidLayout.getMode(code) : 'auto');
  let savedFullMode = curMode;
  let modeSeq = 0;
  let syncModeBtns = () => {};
  const renderMermaidToSvg = async (targetCode, targetMode) => {
    if (!MI.MermaidLayout || typeof MI.MermaidLayout.render !== 'function') {
      throw new Error('当前环境不支持流程图重排');
    }
    const nextHtml = await MI.MermaidLayout.render(targetCode, targetMode);
    const tmp = document.createElement('div');
    tmp.innerHTML = nextHtml;
    const rawNext = tmp.querySelector('svg');
    if (!rawNext) throw new Error('未能生成有效的 SVG');
    const renderedCode = typeof MI.MermaidLayout.rewrite === 'function'
      ? MI.MermaidLayout.rewrite(targetCode, targetMode)
      : targetCode;
    return { svg: prepareSvg(rawNext), code: renderedCode, html: nextHtml, mode: targetMode };
  };
  ix = MI.MermaidInteractive?.attach?.({
    box, stage, card, bar, zoomer: z, svg, code,
    renderSubdiagram: (code && MI.MermaidLayout && typeof MI.MermaidLayout.render === 'function')
      ? (subCode) => renderMermaidToSvg(subCode, curMode)
      : undefined,
    onSubViewChange: (info) => {
      if (info && info.active) {
        if (!info.refresh) savedFullMode = curMode;
      } else {
        curMode = savedFullMode;
        syncModeBtns();
      }
    },
  }) || null;
  // 若该图支持排列切换，在「关闭」之前插入分段切换组（实时重排 + 自动 fit）
  if (modes.length) {
    const seps = bar.querySelectorAll('.zoom-sep');
    const sepBeforeClose = seps.length ? seps[seps.length - 1] : null;
    const seg = document.createElement('span');
    seg.className = 'zoom-seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', '排列方式');
    const btns = new Map();
    syncModeBtns = () => {
      btns.forEach((btn, id) => {
        const on = id === curMode;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', String(on));
      });
    };
    for (const m of modes) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'zoom-btn zoom-mode-btn';
      b.textContent = m.short;
      b.title = m.title;
      b.dataset.mmdMode = m.id;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (m.id === curMode) return;
        const mySeq = ++modeSeq;
        const inSub = Boolean(ix && ix.isSubView && ix.isSubView());
        if (inSub) {
          const subBaseCode = ix.getSubViewCode();
          if (!subBaseCode) return;
          curMode = m.id;
          syncModeBtns();
          try {
            const rendered = await renderMermaidToSvg(subBaseCode, m.id);
            if (mySeq !== modeSeq || !box.isConnected || !ix.isSubView()) return;
            card.innerHTML = '';
            card.appendChild(rendered.svg);
            svg = rendered.svg;
            z.setElement(rendered.svg, true);
            ix.updateSubSvg(rendered.svg, rendered.code);
          } catch {}
          return;
        }
        curMode = MI.MermaidLayout.setMode(code, m.id);
        savedFullMode = curMode;
        syncModeBtns();
        try {
          const rendered = await renderMermaidToSvg(code, curMode);
          if (mySeq !== modeSeq || !box.isConnected) return;
          card.innerHTML = '';
          card.appendChild(rendered.svg);
          svg = rendered.svg;
          z.setElement(rendered.svg, true);
          ix?.setSvg?.(rendered.svg, code);
          if (opts && typeof opts.onModeChange === 'function') opts.onModeChange(curMode, rendered.html);
        } catch {}
      });
      btns.set(m.id, b);
      seg.appendChild(b);
    }
    syncModeBtns();
    const extraSep = document.createElement('span');
    extraSep.className = 'zoom-sep';
    extraSep.setAttribute('aria-hidden', 'true');
    if (sepBeforeClose) {
      bar.insertBefore(extraSep, sepBeforeClose);
      bar.insertBefore(seg, sepBeforeClose);
    } else {
      bar.appendChild(extraSep);
      bar.appendChild(seg);
    }
  }
  stage.addEventListener('click', (e) => {
    if (z.wasDragged && z.wasDragged()) return;
    if (ix && ix.isSubView && ix.isSubView()) {
      if (e.target === stage || e.target === card) ix.clearHighlightOnly?.();
      return;
    }
    if (ix && ix.hasSelection && ix.hasSelection()) {
      if (e.target === stage || e.target === card) ix.clearSelection();
      return;
    }
    if (ix && ix.wasRecentlyCleared && ix.wasRecentlyCleared(450)) return;
    if (e.target === stage) close();
  });
  window.addEventListener('keydown', onKey);
  return z;
};

// ---------- Markdown 宽表布局助手（方案 B 破框全宽 + 智能列宽 + 全局一键模式 + 全屏浮层）----------
// Live Preview（md-editor.js）与预览模式（.md-view）共用同一套列宽分级、破框测量、全局模式与全屏视图。
const MD_TABLE_MODE_KEY = 'myide-md-table-mode';
MI.MD_TABLE_MODES = [
  { id: 'auto', label: '智能默认', short: '表格', desc: '宽表自动铺满编辑区，窄表贴合正文' },
  { id: 'fit', label: '全部一屏自适应', short: '一屏自适应', desc: '所有表格铺满且自动换行，一屏看完不横滚' },
  { id: 'wide', label: '全部全宽铺满', short: '全部全宽', desc: '所有表格统一铺满编辑区，超宽列内部横滚' },
  { id: 'prose', label: '全部贴合正文', short: '贴合正文', desc: '所有表格对齐正文阅读列宽居中' },
];
// 缓存表格模式，避免渲染每张表格都同步读一次 localStorage（渲染期热路径）
let cachedTableMode = null;
function readTableModeFromStorage() {
  try {
    const v = localStorage.getItem(MD_TABLE_MODE_KEY);
    if (v && MI.MD_TABLE_MODES.some((m) => m.id === v)) return v;
  } catch {}
  return 'auto';
}
MI.getTableMode = function () {
  if (cachedTableMode == null) cachedTableMode = readTableModeFromStorage();
  return cachedTableMode;
};
MI.applyPreviewTablesMode = function (mode) {
  const m = mode || MI.getTableMode();
  document.querySelectorAll('.md-view .md-table-box').forEach((box) => {
    const holder = box.querySelector('.md-table-wrap');
    const tbl = holder && holder.querySelector('table');
    if (!tbl) return;
    delete box.dataset.wideManual;
    const info = MI.classifyTableCols(tbl, m);
    box.classList.toggle('is-wide', !!info.isWide);
    const wideBtn = box.querySelector('.md-table-wide-btn');
    if (wideBtn) {
      wideBtn.hidden = !info.autoWide && !info.isWide && m === 'auto';
      wideBtn.classList.toggle('active', !!info.isWide);
      const sp = wideBtn.querySelector('span');
      if (sp) sp.textContent = info.isWide ? '全宽' : '切全宽';
    }
    const mdView = box.closest('.md-view');
    if (mdView) MI.syncTableBleed(mdView);
    requestAnimationFrame(() => MI.syncTableScrollFade(box, holder));
  });
};
MI.setTableMode = function (mode) {
  const next = MI.MD_TABLE_MODES.some((m) => m.id === mode) ? mode : 'auto';
  cachedTableMode = next;
  try { localStorage.setItem(MD_TABLE_MODE_KEY, next); } catch {}
  try { document.body.dataset.mdTableMode = next; } catch {}
  MI.applyPreviewTablesMode(next);
  try {
    window.dispatchEvent(new CustomEvent('myide-md-table-mode-change', { detail: { mode: next } }));
  } catch {}
  return next;
};
try { document.body.dataset.mdTableMode = MI.getTableMode(); } catch {}

const _tableBleedObserved = new WeakSet();
MI.syncTableBleed = function (scroller) {
  if (!scroller || !scroller.style) return 0;
  const apply = () => {
    if (!scroller.isConnected) return 0;
    let padL = 0, padR = 0;
    try {
      const cs = window.getComputedStyle(scroller);
      padL = parseFloat(cs.paddingLeft) || 0;
      padR = parseFloat(cs.paddingRight) || 0;
    } catch {}
    const bleed = Math.max(0, Math.floor(Math.min(padL, padR) - 20));
    scroller.style.setProperty('--md-table-bleed', bleed + 'px');
    return bleed;
  };
  const bleed = apply();
  if (window.ResizeObserver && !_tableBleedObserved.has(scroller)) {
    _tableBleedObserved.add(scroller);
    try { new ResizeObserver(apply).observe(scroller); } catch {}
  }
  return bleed;
};

MI.classifyTableCols = function (table, modeOverride) {
  const mode = modeOverride || MI.getTableMode();
  if (!table || !table.rows || !table.rows.length) return { cols: 0, estimatedWidth: 0, autoWide: false, isWide: false, mode, tiers: [] };
  const rows = [...table.rows];
  const cols = Math.max(0, ...rows.map((r) => r.cells.length));
  const tiers = [];
  let estimatedWidth = 24;
  for (let c = 0; c < cols; c++) {
    let maxLen = 0;
    for (const r of rows) {
      const cell = r.cells[c];
      if (!cell) continue;
      const len = String(cell.textContent || '').trim().length;
      if (len > maxLen) maxLen = len;
    }
    const tier = maxLen <= 14 ? 'md-col-s' : maxLen <= 90 ? 'md-col-m' : 'md-col-l';
    tiers.push(tier);
    estimatedWidth += tier === 'md-col-s' ? 96 : tier === 'md-col-m' ? 184 : 268;
  }
  const fitMode = mode === 'fit';
  const needScrollCols = !fitMode && (cols >= 4 || estimatedWidth > 680);
  const autoWide = cols >= 4 && estimatedWidth > 680;
  const isWide = mode === 'wide' || mode === 'fit' ? true : mode === 'prose' ? false : autoWide;
  table.classList.toggle('md-table-wide-cols', needScrollCols);
  table.classList.toggle('md-table-fit', fitMode);
  for (const r of rows) {
    for (let c = 0; c < r.cells.length; c++) {
      const cell = r.cells[c];
      cell.classList.remove('md-col-s', 'md-col-m', 'md-col-l');
      if (needScrollCols && tiers[c]) cell.classList.add(tiers[c]);
    }
  }
  return { cols, estimatedWidth, autoWide, isWide, mode, tiers };
};

MI.syncTableScrollFade = function (wrap, scroller) {
  if (!wrap || !scroller) return;
  const maxScroll = (scroller.scrollWidth || 0) - (scroller.clientWidth || 0);
  wrap.classList.toggle('can-scroll-r', maxScroll > 4 && scroller.scrollLeft < maxScroll - 2);
  wrap.classList.toggle('can-scroll-l', scroller.scrollLeft > 2);
};

MI.tableToTsv = function (table) {
  if (!table || !table.rows) return '';
  return [...table.rows].map((r) => [...r.cells].map((c) => String(c.textContent || '').replace(/\r?\n/g, ' ').trim()).join('\t')).join('\n');
};

MI.showTableFullscreen = function (tableEl, opts) {
  if (!tableEl) return null;
  const old = document.querySelector('.md-table-fullscreen');
  if (old) old.remove();
  const editable = !!(opts && opts.editable && typeof opts.getCellText === 'function' && typeof opts.onCellCommit === 'function');
  const box = document.createElement('div');
  box.className = 'md-table-fullscreen';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', '表格全屏视图');

  const card = document.createElement('div');
  card.className = 'md-table-fs-card';

  const head = document.createElement('div');
  head.className = 'md-table-fs-head';
  const rowCount = tableEl.rows ? tableEl.rows.length : 0;
  const colCount = tableEl.rows && tableEl.rows[0] ? tableEl.rows[0].cells.length : 0;
  const titleEl = document.createElement('strong');
  titleEl.textContent = (opts && opts.title) || '表格全屏视图';
  const metaEl = document.createElement('span');
  metaEl.className = 'md-table-fs-meta';
  metaEl.textContent = `${rowCount} 行 × ${colCount} 列` + (editable ? ' · 点击单元格可直接编辑 · Esc 关闭' : ' · Esc 关闭');

  const acts = document.createElement('div');
  acts.className = 'md-table-fs-acts';

  // 全屏默认一屏自适应（不把列挤出屏幕）；超多列时可一键切换「宽松横滚」
  const wrapToggleBtn = document.createElement('button');
  wrapToggleBtn.type = 'button';
  wrapToggleBtn.className = 'md-table-btn md-table-fs-wrap active';
  wrapToggleBtn.title = '切换「一屏自适应（自动换行）」与「宽松横滚（适合 10+ 列超宽表）」';
  wrapToggleBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h12M4.5 5.5L2 8l2.5 2.5M11.5 5.5L14 8l-2.5 2.5"/></svg><span>一屏自适应</span>';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'md-table-btn';
  copyBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5"/></svg><span>复制 TSV</span>';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'md-table-btn md-table-fs-close';
  closeBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg><span>关闭</span>';
  acts.append(wrapToggleBtn, copyBtn, closeBtn);
  head.append(titleEl, metaEl, acts);

  const body = document.createElement('div');
  body.className = 'md-table-fs-body';
  const holder = document.createElement('div');
  holder.className = 'md-table-fs-scroll';
  const clone = tableEl.cloneNode(true);
  clone.querySelectorAll('.cm-md-cell-active').forEach((el) => el.classList.remove('cm-md-cell-active'));
  clone.querySelectorAll('.cm-md-cell-editor').forEach((el) => {
    const td = el.closest('th,td');
    if (td && editable && opts.renderCell) {
      const r = Number(td.dataset.row), c = Number(td.dataset.col);
      td.replaceChildren(opts.renderCell(opts.getCellText(r, c)));
    }
  });
  // 默认按 fit 模式渲染，避免全屏反而因为 max-content 把列挤出视口
  MI.classifyTableCols(clone, 'fit');
  wrapToggleBtn.onclick = () => {
    const scrollWide = holder.classList.toggle('is-scroll-wide');
    MI.classifyTableCols(clone, scrollWide ? 'wide' : 'fit');
    wrapToggleBtn.classList.toggle('active', !scrollWide);
    const sp = wrapToggleBtn.querySelector('span');
    if (sp) sp.textContent = scrollWide ? '宽松横滚' : '一屏自适应';
  };
  holder.appendChild(clone);
  body.appendChild(holder);
  card.append(head, body);
  box.appendChild(card);
  document.body.appendChild(box);

  let activeEdit = null;
  const finishEdit = (commit = true) => {
    if (!activeEdit) return;
    const { cell, ta, row, col, orig } = activeEdit;
    activeEdit = null;
    const next = ta.value;
    cell.classList.remove('cm-md-cell-active');
    if (commit && next !== orig) {
      try { opts.onCellCommit(row, col, next); } catch {}
    }
    const finalText = commit ? next : orig;
    if (opts && typeof opts.renderCell === 'function') cell.replaceChildren(opts.renderCell(finalText));
    else cell.textContent = finalText;
  };

  clone.addEventListener('click', (e) => {
    if (e.target.closest('.md-table-fs-input')) return;
    const tlink = e.target.closest('.cm-md-tlink[data-href]');
    if (tlink) {
      const modOpen = !!(e.ctrlKey || e.metaKey);
      const plainClick = e.button === 0 && !e.altKey && !e.shiftKey;
      const openLink = (opts && typeof opts.onOpenLink === 'function') ? opts.onOpenLink : window.MdEditor?.__openLink;
      if (tlink.dataset.href && openLink && (modOpen || plainClick)) {
        e.preventDefault();
        e.stopPropagation();
        openLink(tlink.dataset.href);
        return;
      }
    }
    if (!editable) return;
    const cell = e.target.closest('th,td');
    if (!cell || cell.dataset.row == null || cell.dataset.col == null) return;
    finishEdit(true);
    const row = Number(cell.dataset.row), col = Number(cell.dataset.col);
    const orig = String(opts.getCellText(row, col) ?? '');
    const ta = document.createElement('textarea');
    ta.className = 'md-table-fs-input';
    ta.value = orig;
    ta.setAttribute('aria-label', `表格第${row + 1}行第${col + 1}列`);
    const autoSize = () => {
      ta.style.height = 'auto';
      ta.style.height = Math.max(44, ta.scrollHeight) + 'px';
    };
    ta.addEventListener('input', autoSize);
    ta.addEventListener('keydown', (ke) => {
      if (ke.key === 'Escape') { ke.preventDefault(); ke.stopPropagation(); finishEdit(false); }
      else if (ke.key === 'Enter' && (ke.ctrlKey || ke.metaKey)) { ke.preventDefault(); finishEdit(true); }
    });
    ta.addEventListener('blur', () => finishEdit(true));
    cell.classList.add('cm-md-cell-active');
    cell.replaceChildren(ta);
    activeEdit = { cell, ta, row, col, orig };
    autoSize();
    ta.focus();
  });

  copyBtn.onclick = async () => {
    finishEdit(true);
    const tsv = (opts && typeof opts.getTsv === 'function') ? opts.getTsv() : MI.tableToTsv(clone);
    let ok = false;
    try { await MI.copyText(tsv); ok = true; } catch {}
    const sp = copyBtn.querySelector('span');
    if (sp) sp.textContent = ok ? '已复制' : '失败';
    copyBtn.classList.toggle('is-ok', ok);
    setTimeout(() => {
      if (sp) sp.textContent = '复制 TSV';
      copyBtn.classList.remove('is-ok');
    }, 1200);
  };

  function close() {
    finishEdit(true);
    box.remove();
    window.removeEventListener('keydown', onKey, true);
  }
  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (activeEdit) { finishEdit(false); return; }
      close();
    }
  }
  closeBtn.onclick = close;
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  window.addEventListener('keydown', onKey, true);
  return { close, box, table: clone };
};

// 给承载 mermaid 图的容器挂「点击放大」+ 右上角操作组（md 预览 .mermaid-box / Live Preview .cm-md-mermaid-card）
// 方案 A：悬停右上角分段切换排列方式（仅对流程图/状态图/类图/ER图出现）+ 源码 + 全屏
MI.attachMermaidFullscreen = function (container, svg, opts) {
  if (!container || !svg) return;
  container.classList.add('has-fs-btn');
  container.title = '点击放大查看';
  // 重新挂载前先清掉旧浮层控件，防止切换排列重绘时叠出重复按钮
  [...container.children].forEach((n) => {
    if (n.classList && (n.classList.contains('mmd-actions') || n.classList.contains('mmd-zoom-hint') || n.classList.contains('mmd-scroll-hint'))) n.remove();
  });
  const code = opts && opts.code;
  const modes = code && MI.MermaidLayout ? MI.MermaidLayout.modesFor(code) : [];
  const curMode = (opts && opts.mode) || (code && MI.MermaidLayout ? MI.MermaidLayout.getMode(code) : 'auto');
  container.classList.toggle('mmd-layout-lr', !!(code && MI.MermaidLayout && MI.MermaidLayout.isHorizontal(code, curMode)));

  const syncWide = () => applyMermaidWideScroll(container, svg, opts && opts.onLayoutResize ? { onLayoutResize: opts.onLayoutResize } : undefined);
  syncWide();
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => { if (container.isConnected) syncWide(); });
  }
  if (container.__mmdWideRo) {
    try { container.__mmdWideRo.disconnect(); } catch {}
    container.__mmdWideRo = null;
  }
  if (typeof ResizeObserver === 'function') {
    try {
      const ro = new ResizeObserver(() => { if (container.isConnected) syncWide(); });
      ro.observe(container);
      container.__mmdWideRo = ro;
    } catch {}
  }
  if (!container.__mmdScrollBound) {
    container.__mmdScrollBound = true;
    container.addEventListener('scroll', () => {
      if (container.classList.contains('mmd-wide-scroll')) {
        container.classList.toggle('is-scrolled', container.scrollLeft > 12);
      }
    }, { passive: true });
  }

  const openFs = () => {
    const liveSvg = [...container.children].find((n) => n.tagName && n.tagName.toLowerCase() === 'svg') || svg;
    MI.showSvgFullscreen(liveSvg, code ? {
      code,
      mode: container.dataset.mmdMode || curMode,
      onModeChange: (nextMode, nextSvgHtml) => {
        if (opts && typeof opts.onApplySvg === 'function') opts.onApplySvg(nextMode, nextSvgHtml);
        else if (opts && typeof opts.onRenderMode === 'function') opts.onRenderMode(nextMode);
      },
    } : undefined);
  };
  container.dataset.mmdMode = curMode;
  container.__mmdOpenFs = openFs;

  const actions = document.createElement('div');
  actions.className = 'mmd-actions';
  if (modes.length && opts && typeof opts.onRenderMode === 'function') {
    const seg = document.createElement('div');
    seg.className = 'mmd-seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', '排列方式');
    for (const m of modes) {
      const mb = document.createElement('button');
      mb.type = 'button';
      mb.className = 'mmd-seg-btn' + (m.id === curMode ? ' active' : '');
      mb.textContent = m.short;
      mb.title = m.title;
      mb.dataset.mmdMode = m.id;
      mb.setAttribute('aria-pressed', String(m.id === curMode));
      mb.addEventListener('mousedown', (e) => e.preventDefault());
      mb.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (m.id === (container.dataset.mmdMode || curMode)) return;
        opts.onRenderMode(m.id);
      });
      seg.appendChild(mb);
    }
    actions.appendChild(seg);
  }
  if (opts && typeof opts.onEditSource === 'function') {
    const srcBtn = document.createElement('button');
    srcBtn.type = 'button';
    srcBtn.className = 'mmd-src-btn';
    srcBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3l-2 10"/></svg><span>源码</span>';
    srcBtn.setAttribute('aria-label', '编辑 Mermaid 源码');
    srcBtn.title = '切换到源码编辑';
    srcBtn.addEventListener('mousedown', (e) => e.preventDefault());
    srcBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      opts.onEditSource();
    });
    actions.appendChild(srcBtn);
  }
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mmd-fs-btn';
  b.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>';
  b.setAttribute('aria-label', '全屏查看此图');
  b.title = '全屏查看此图（Esc 关闭）';
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    container.__mmdOpenFs?.();
  });
  actions.appendChild(b);
  container.appendChild(actions);
  const hint = document.createElement('span');
  hint.className = 'mmd-zoom-hint';
  hint.setAttribute('aria-hidden', 'true');
  hint.textContent = '点击放大';
  container.appendChild(hint);
  if (!container.__mmdClickBound) {
    container.__mmdClickBound = true;
    let downPt = null;
    container.addEventListener('mousedown', (e) => {
      if (e.button !== 0) { downPt = null; return; }
      downPt = { x: e.clientX, y: e.clientY };
    });
    container.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('.mmd-actions')) return;
      if (downPt) {
        const moved = Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y);
        downPt = null;
        if (moved > 5) return;
      }
      // 仅按 container 自身可视区判断滚动条区域（e.offsetX/Y 是相对宽图 SVG 的坐标，滚动后会误超 clientWidth）
      const rect = typeof container.getBoundingClientRect === 'function' ? container.getBoundingClientRect() : null;
      if (rect && rect.width > 0 && container.clientWidth > 0 && (e.clientX - rect.left) > container.clientWidth) return;
      if (rect && rect.height > 0 && container.clientHeight > 0 && (e.clientY - rect.top) > container.clientHeight) return;
      // 仅当选区落在当前 Mermaid 卡片内部时才避让文字选择；文档其它段落残留选区不得阻断点击放大
      const sel = window.getSelection && window.getSelection();
      if (sel && sel.type === 'Range' && String(sel).trim()) {
        const inContainer = (sel.anchorNode && container.contains(sel.anchorNode))
          || (sel.focusNode && container.contains(sel.focusNode));
        if (inContainer) return;
      }
      e.preventDefault();
      e.stopPropagation();
      container.__mmdOpenFs?.();
    });
  }
};

// Markdown
MI.registerRenderer(['md', 'markdown'], ({ path, content }) => {
  const wrap = document.createElement('div');
  wrap.className = 'md-view';
  let html = '';
  const embeds = [];   // 嵌入笔记占位（parse 之后替换成内嵌卡片）
  let parsedLocation = null;
  // 以笔记所在目录为基准解析相对路径（与下面 img/a 的 resolveLocal 同一套规则；
  // 这里单独抽出来是因为嵌入块要在 resolveLocal 定义之前用到）
  const resolveRel = (rel) => {
    const parts = String(path || '').split(/[\\/]/);
    parts.pop();
    for (const seg of String(rel).split(/[\\/]/)) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    let p = parts.join(String(path || '').includes('\\') ? '\\' : '/');
    if (!/\.[A-Za-z0-9]{1,8}$/.test(p.split(/[\\/]/).pop() || '')) p += '.md';
    return p;
  };
  try {
    if (window.marked && window.marked.parse) {
      const locations = window.PreviewLocation?.start(content || '');
      let src = locations ? locations.text : content || '';
      // 脚注：先摘掉定义行（顺便跳过代码围栏）再交给 marked，避免它把 `[^1]:` 当链接引用定义
      src = stripAndCollectFootnotes(src, locations);
      const replaceSource = (pattern, replacement) => locations ? PreviewLocation.replace(locations, pattern, replacement) : src.replace(pattern, replacement);
      // 去掉内嵌的 <!DOCTYPE html> 等声明，避免在预览顶部显示成乱文本
      src = replaceSource(/<!DOCTYPE[^>]*>/gi, '');
      // Obsidian 风格 wiki 链接：[[笔记]] / [[笔记|别名]] / [[笔记#标题]] / ![[图片.png]] → 标准链接
      // ⚠ 显示文字与 live 侧必须一致：没写别名时只显示**笔记名**，`#标题` 不进 label
      //   （Obsidian 同款；早先直接把整串当 label，两种模式会显示得不一样）。
      // 嵌入笔记 ![[笔记]] / ![[笔记#标题]]（非图片）：先摘出来占位，parse 完再换成内嵌卡片
      // （直接转成 ![](笔记) 会变裂图 —— 实测，比不做还糟；文档 046 §2.4）。
      // ⚠ 行尾必须容忍 CRLF：文档常常是 CRLF 换行，多行模式下的 `$` 落在 `\r` 之前匹配不上
      //   → 整个嵌入占位替换会静默失效（实测：预览里一个嵌入卡片都没有）
      // ⚠ 占位符不能用 `\u0000`：`wrap.innerHTML = html` 时 HTML 解析器会把 NUL 直接丢掉，
      //   剩下 "EMBED0" 就再也匹配不上了（实测踩过）。用一个不可能出现在正文里的安全标记。
      src = replaceSource(/^[ \t]*!\[\[([^\]|#]+)(#[^\]|]*)?\]\][ \t]*\r?$/gm, (m, t, h) => {
        if (/\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(t.trim())) return m;
        const key = 'MYIDEEMBEDPLACEHOLDER' + embeds.length + 'X';
        embeds.push({ target: t.trim(), heading: (h || '').replace(/^#/, '') });
        return key;
      });
      src = replaceSource(/!\[\[([^\]|#]+)(#[^\]|]*)?(\|([^\]]*))?\]\]/g, (m, t, _h, _p, alias) =>
        `![${/^\d+(?:x\d+)?$/.test(alias||'')?t+'|'+alias:(alias || t).trim()}](${(t + (_h || '')).trim()})`);
      src = replaceSource(/\[\[([^\]|#]+)(#[^\]|]*)?(\|([^\]]*))?\]\]/g, (m, t, h, _p, alias, offset) => {
        const next = `[${(alias || t).trim()}](${(t + (h || '')).trim()})`;
        return locations ? PreviewLocation.wiki(locations, m, t, alias, offset, next) : next;
      });
      parsedLocation = locations ? PreviewLocation.parse(locations) : null;
      html = parsedLocation ? parsedLocation.html : window.marked.parse(src, { breaks: true, gfm: true });
    } else {
      html = '<pre>' + (content || '') + '</pre>';
    }
  } catch (e) {
    html = '<pre>渲染错误: ' + String(e) + '</pre>';
  }
  wrap.innerHTML = html;
  // 嵌入笔记：把占位文本换成内嵌卡片（异步读盘 + 用同一套 md 渲染器渲染，深度限 1 层）
  if (embeds.length) {
    const nodes = [];
    const walker = document.createTreeWalker(wrap, NodeFilter.SHOW_TEXT);
    let n;
    const PH = /MYIDEEMBEDPLACEHOLDER(\d+)X/;
    while ((n = walker.nextNode())) {
      if (n.nodeValue && PH.test(n.nodeValue)) nodes.push(n);
    }
    nodes.forEach((tn) => {
      const parts = String(tn.nodeValue).split(/(MYIDEEMBEDPLACEHOLDER\d+X)/);
      if (parts.length < 2) return;
      const frag = document.createDocumentFragment();
      parts.forEach((part) => {
        const em = /^MYIDEEMBEDPLACEHOLDER(\d+)X$/.exec(part);
        if (!em) { if (part) frag.appendChild(document.createTextNode(part)); return; }
        const info = embeds[+em[1]];
        const box = document.createElement('div');
        box.className = 'md-embed';
        box.textContent = '载入中…';
        frag.appendChild(box);
        (async () => {
          try {
            const p = resolveRel(info.target);
            const r = await window.myIDE.fs.readFile(p);
            if (!r || typeof r.content !== 'string') throw new Error('读不到 ' + p);
            let content = r.content;
            if (info.heading) content = (MI.sliceMdSection ? MI.sliceMdSection(content, info.heading) : content);
            const inner = MI.renderFor({ path: p, name: p.split(/[\\/]/).pop(), ext: 'md' })({ path: p, name: p.split(/[\\/]/).pop(), ext: 'md', content });
            inner.classList.add('md-embed-body');
            box.innerHTML = '';
            box.appendChild(inner);
          } catch (e) {
            box.className = 'md-embed md-embed-err';
            box.textContent = '嵌入失败：' + info.target + '（' + ((e && e.message) || e) + '）';
          }
        })();
      });
      if (tn.parentNode) tn.parentNode.replaceChild(frag, tn);
    });
  }
  // Callout（Obsidian 的 > [!note] 提示块）：marked 只会把 `> [!note]` 当普通引用，
  // 这里后处理成容器 + 图标标题行 —— 与 live 侧（md-editor.js 的 CALLOUT_TYPES/CALLOUT_CLS）
  // 共用同一张类型表（MI.calloutMeta）与同一套 .co-* 颜色 class（styles.css），两边不会各写一套。
  wrap.querySelectorAll('blockquote').forEach((bq) => {
    const first = bq.firstElementChild;
    if (!first) return;
    const m = /^\s*\[!([A-Za-z]+)\][-+]?[ \t]*([\s\S]*)$/.exec(first.textContent || '');
    if (!m) return;
    const meta = MI.calloutMeta && MI.calloutMeta(m[1]);
    if (!meta) return;
    const raw = String(m[2] || '');
    // ⚠ marked 配了 `breaks: true` → 引用块里换行被渲染成 **<br> 元素**，textContent 里
    // 根本没有 `\n`（实测：标题会把后面的正文整段吞掉）。所以标题/正文必须按**首个 <br>**
    // 切分，而且要用 **DOM 节点**搬运正文 —— 早先版本把正文 toString() 出来再 textContent
    // 塞回去，正文里的 **加粗**/`代码`/换行全被抹平（截图里 callout 两行正文挤成一行）。
    let titleText = raw;
    const bodyNodes = [];
    const brs = [...first.querySelectorAll('br')];
    if (brs.length) {
      const rg = document.createRange();
      rg.setStart(first, 0); rg.setEndBefore(brs[0]);
      titleText = rg.toString().replace(/^\s*\[![A-Za-z]+\][-+]?[ \t]*/, '');
      // 标题行之后的节点整段搬走（保留 <strong>/<code>/<br> 原样）
      const frag = document.createDocumentFragment();
      let n = brs[0].nextSibling;
      while (n) { const next = n.nextSibling; frag.appendChild(n); n = next; }
      brs[0].remove();
      if (frag.childNodes.length) bodyNodes.push(frag);
    } else {
      const nl = raw.indexOf('\n');
      if (nl >= 0) titleText = raw.slice(0, nl);
    }
    titleText = titleText.trim();
    const box = document.createElement('div');
    box.className = 'md-callout ' + meta.cls;
    const title = document.createElement('div');
    title.className = 'md-callout-title';
    const ic = document.createElement('span');
    ic.className = 'co-ic';
    ic.textContent = meta.icon;
    const tx = document.createElement('span');
    tx.textContent = titleText || meta.title;
    title.appendChild(ic); title.appendChild(tx);
    // 引用块的其余内容（除首段）搬进 callout，标题行放最前
    const restNodes = [...bq.children].filter((c) => c !== first);
    // 首段里标题之后的正文 → 单独一个 <p>（节点级搬运，行内格式与换行都保留）
    if (bodyNodes.length) {
      const body = document.createElement('p');
      bodyNodes.forEach((n) => body.appendChild(n));
      restNodes.unshift(body);
    }
    box.appendChild(title);
    restNodes.forEach((n) => box.appendChild(n));
    bq.replaceWith(box);
  });
  // 脚注区：定义行已被块级扩展吃掉（渲染为空），这里在文末汇总成 Obsidian 同款脚注列表
  if (MI.renderFootnotes) MI.renderFootnotes(wrap);
  // 表格包一层滚动容器 + 方案 B 自动破框全宽 + 全屏查看 + TSV 复制（与 Live Preview .cm-md-table 同源）
  wrap.querySelectorAll('table').forEach((tbl) => {
    if (tbl.parentElement && tbl.parentElement.classList.contains('md-table-wrap')) return;
    const box = document.createElement('div');
    box.className = 'md-table-box';
    const holder = document.createElement('div');
    holder.className = 'md-table-wrap';
    const fadeL = document.createElement('div');
    fadeL.className = 'md-table-fade-l';
    fadeL.setAttribute('aria-hidden', 'true');
    const fadeR = document.createElement('div');
    fadeR.className = 'md-table-fade-r';
    fadeR.setAttribute('aria-hidden', 'true');

    tbl.parentNode.insertBefore(box, tbl);
    holder.appendChild(tbl);
    box.append(fadeL, fadeR, holder);

    const mode = MI.getTableMode();
    const info = MI.classifyTableCols(tbl, mode);
    if (info.isWide) box.classList.add('is-wide');
    MI.syncTableBleed(wrap);

    const tools = document.createElement('div');
    tools.className = 'md-table-tools';
    const wideBtn = document.createElement('button');
    wideBtn.type = 'button';
    wideBtn.className = 'md-table-btn md-table-wide-btn' + (info.isWide ? ' active' : '');
    wideBtn.hidden = !info.autoWide && !info.isWide && mode === 'auto';
    wideBtn.title = '切换宽表全宽 / 正文居中';
    wideBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h12M4.5 5.5L2 8l2.5 2.5M11.5 5.5L14 8l-2.5 2.5"/></svg><span>' + (info.isWide ? '全宽' : '切全宽') + '</span>';
    wideBtn.onclick = (e) => {
      e.stopPropagation();
      const on = box.classList.toggle('is-wide');
      wideBtn.classList.toggle('active', on);
      const sp = wideBtn.querySelector('span');
      if (sp) sp.textContent = on ? '全宽' : '切全宽';
      requestAnimationFrame(() => MI.syncTableScrollFade(box, holder));
    };
    tools.appendChild(wideBtn);
    const fsBtn = document.createElement('button');
    fsBtn.type = 'button';
    fsBtn.className = 'md-table-btn md-table-fs-btn';
    fsBtn.title = '全屏查看表格';
    fsBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9 7M2.5 13.5L7 9"/></svg><span>全屏</span>';
    fsBtn.onclick = (e) => {
      e.stopPropagation();
      MI.showTableFullscreen(tbl);
    };
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'md-table-btn md-table-copy-btn';
    copyBtn.title = '复制整表（TSV，可直接粘进 Excel）';
    copyBtn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5"/></svg><span>复制</span>';
    copyBtn.onclick = async (e) => {
      e.stopPropagation();
      let ok = false;
      try { await MI.copyText(MI.tableToTsv(tbl)); ok = true; } catch {}
      const sp = copyBtn.querySelector('span');
      if (sp) sp.textContent = ok ? '已复制' : '失败';
      copyBtn.classList.toggle('is-ok', ok);
      setTimeout(() => { if (sp) sp.textContent = '复制'; copyBtn.classList.remove('is-ok'); }, 1200);
    };
    tools.append(fsBtn, copyBtn);
    box.appendChild(tools);

    const syncFade = () => MI.syncTableScrollFade(box, holder);
    holder.addEventListener('scroll', syncFade, { passive: true });
    if (window.ResizeObserver) {
      try { new ResizeObserver(syncFade).observe(holder); } catch {}
    }
    requestAnimationFrame(syncFade);
  });
  // 代码块语法高亮 + 复制/运行按钮（运行 = run:code IPC 写临时文件新开 cmd 执行）
  const RUNNABLE = ['js', 'javascript', 'node', 'py', 'python', 'bat', 'cmd', 'batch', 'powershell', 'ps1', 'pwsh', 'sh', 'bash'];
  wrap.querySelectorAll('pre code').forEach((el) => {
    if (/(?:^|\s)(?:language|lang)-mermaid(?:\s|$)/i.test(el.className)) return;
    if (window.hljs) {
      try { window.hljs.highlightElement(el); } catch {}
    } else if (window.VendorLoader?.load) {
      el.dataset.hljsPending = '1';
      window.VendorLoader.load('hljs').then(() => {
        if (el.isConnected && el.dataset.hljsPending === '1') {
          delete el.dataset.hljsPending;
          try { window.hljs.highlightElement(el); } catch {}
        }
      }).catch(() => { delete el.dataset.hljsPending; });
    }
    const lang = (el.className.match(/(?:language|lang)-([\w-]+)/) || [])[1] || '';
    const pre = el.parentElement;
    const card = document.createElement('div');
    card.className = 'md-code-block';
    const head = document.createElement('div');
    head.className = 'md-code-head';
    const langEl = document.createElement('span');
    langEl.className = 'md-code-lang';
    langEl.textContent = lang || 'text';
    const acts = document.createElement('span');
    acts.className = 'md-code-acts';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'code-copy';
    btn.textContent = '复制';
    btn.onclick = () => {
      MI.copyText(el.innerText);
      btn.textContent = '已复制';
      setTimeout(() => { btn.textContent = '复制'; }, 1200);
    };
    if (RUNNABLE.includes(lang.toLowerCase())) {
      const r = document.createElement('button');
      r.type = 'button';
      const runIcon = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:11px;height:11px;vertical-align:-1px;margin-right:3px"><path d="M5 3.5l7.5 4.5-7.5 4.5z"/></svg>运行';
      r.className = 'code-copy';
      r.innerHTML = runIcon;
      r.title = '在新 cmd 窗口中运行此代码块';
      r.onclick = async () => {
        r.textContent = '启动中…';
        try {
          const res = await window.myIDE.shell.runCode(el.innerText, lang);
          if (res && res.error) { r.textContent = '失败'; MI.toast('运行失败: ' + res.error, 'err'); }
          else r.textContent = '已运行';
        } catch (e) {
          r.textContent = '失败';
          MI.toast('运行失败: ' + e, 'err');
        }
        setTimeout(() => { r.innerHTML = runIcon; }, 1500);
      };
      acts.appendChild(r);
    }
    acts.appendChild(btn);
    head.appendChild(langEl);
    head.appendChild(acts);
    pre.parentNode.insertBefore(card, pre);
    card.appendChild(head);
    card.appendChild(pre);
  });
  // mermaid 图（```mermaid 围栏）：mermaid.render 转 SVG 替换代码块（支持方案 A 悬停/全屏排列切换）
  if (window.mermaid || window.VendorLoader) {
    const blocks = [...wrap.querySelectorAll('pre code.language-mermaid, pre code.lang-mermaid')];
    if (blocks.length) {
      ensureMermaidThemeSync();
      blocks.forEach((el) => {
        const code = el.textContent;
        const pre = el.parentElement;
        const div = document.createElement('div');
        div.className = 'mermaid-box';
        div.dataset.mermaidSource = code;
        pre.replaceWith(div);
        let renderSeq = 0;
        const mountSvg = (modeId, svgHtml) => {
          div.innerHTML = svgHtml;
          const svgNode = [...div.children].find((n) => n.tagName && n.tagName.toLowerCase() === 'svg') || div.querySelector('svg');
          MI.attachMermaidFullscreen(div, svgNode, {
            code,
            mode: modeId,
            onRenderMode: (nextMode) => paint(nextMode),
            onApplySvg: (nextMode, nextSvgHtml) => mountSvg(nextMode, nextSvgHtml),
          });
        };
        const paint = async (targetMode) => {
          const seq = ++renderSeq;
          const modeId = targetMode ? MI.MermaidLayout.setMode(code, targetMode) : MI.MermaidLayout.getMode(code);
          try {
            const svg = await MI.MermaidLayout.render(code, modeId);
            if (seq !== renderSeq || !div.isConnected) return;
            mountSvg(modeId, svg);
          } catch (e) {
            if (seq !== renderSeq) return;
            // 首次渲染失败：显示源码（可读可改），不吞错；切排列失败保留当前图
            if (targetMode) { MI.toast && MI.toast('切换排列失败: ' + String((e && e.message) || e), 'err'); return; }
            const pre2 = document.createElement('pre');
            pre2.className = 'mermaid-err';
            pre2.textContent = 'mermaid 渲染失败:\n' + code + '\n\n' + String((e && e.message) || e);
            div.replaceWith(pre2);
          }
        };
        div.__mmdRepaint = () => { if (div.isConnected) paint(); };
        paint();
      });
    }
  }
  // 图片相对路径 → 本地文件（以笔记所在目录为基准；交给浏览器规范化编码，避免双重编码）
  wrap.querySelectorAll('img').forEach((img) => {
    const src = (img.getAttribute('src') || '').trim();
    // 加载失败（路径错 / 网络图 404）：不显示裂图，改成虚线占位框 ——
    // 与 live 的 .cm-md-img-broken 同款（两种模式都得看得出"这里本来有张图"）
    img.addEventListener('error', () => {
      if (img.dataset.brokenHandled) return;
      img.dataset.brokenHandled = '1';
      const ph = document.createElement('span');
      ph.className = 'md-img-broken';
      ph.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="vertical-align:-2px;margin-right:4px"><rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.5" cy="6.5" r="1"/><path d="M2.5 11.5l3-3 2.5 2.5 2-2 3.5 2.5"/></svg>';
      ph.appendChild(document.createTextNode(img.getAttribute('alt') || src));
      img.replaceWith(ph);
    });
    if (!src || /^(https?:|data:|blob:|file:)/i.test(src) || src.startsWith('//')) return;
    const escUrl = u => u.replace(/#/g, '%23').replace(/\?/g, '%3F');
    if (/^[A-Za-z]:[\\/]/.test(src)) {
      img.src = 'file:///' + escUrl(src.replace(/\\/g, '/'));
      return;
    }
    if (/^\\\\/.test(src)) {
      img.src = 'file:' + escUrl(src.replace(/\\/g, '/'));
      return;
    }
    if (src.startsWith('/')) {
      img.src = 'file://' + escUrl(src);
      return;
    }
    const baseDir = String(path || '').split(/[\\/]/);
    baseDir.pop(); // 去掉文件名，保留所在目录
    for (const seg of src.split(/[\\/]/)) {
      if (!seg || seg === '.') continue;
      if (seg === '..') baseDir.pop();
      else baseDir.push(seg);
    }
    img.src = 'file:///' + escUrl(baseDir.join('/'));
  });
  // 空文字链接 [](url)：marked 会渲染成没有任何文字的 <a>（页面上那一截直接消失），
  // 而 live 侧显示 URL —— 统一成显示 URL（Obsidian 同款，标签为空时不丢信息）
  wrap.querySelectorAll('a').forEach((a) => {
    if (!a.textContent.trim()) a.textContent = a.getAttribute('href') || '';
  });
  // 图片点击 → 全屏查看（lightbox：滚轮缩放/拖动平移/Esc 关闭）
  wrap.querySelectorAll('img').forEach((img) => {
    window.MarkdownImages?.bind(img);
    img.title = '点击全屏查看';
    img.addEventListener('click', (e) => {
      e.preventDefault();
      MI.showImgLightbox(img.src, img.alt);
    });
  });
  // 链接跳转：外链 → 系统浏览器；相对路径 → 打开本地文件；#锚点 → 页内滚动
  const resolveLocal = (rel) => {
    const cleanRel = String(rel || '').trim();
    const base = String(path || '');
    const sep = base.includes('\\') ? '\\' : '/';
    if (/^file:\/\//i.test(cleanRel)) {
      try {
        const u = new URL(cleanRel);
        const p = decodeURIComponent(u.pathname).replace(/^\/(?=[A-Za-z]:\/)/, '');
        return sep === '\\' ? p.replace(/\//g, '\\') : p;
      } catch {}
    }
    if (/^[A-Za-z]:[\\/]/.test(cleanRel) || /^\\\\/.test(cleanRel) || /^\/(?!\/)/.test(cleanRel)) {
      return sep === '\\' ? cleanRel.replace(/\//g, '\\') : cleanRel.replace(/\\/g, '/');
    }
    const parts = base.split(/[\\/]/);
    parts.pop(); // 去掉文件名，保留所在目录
    for (const seg of cleanRel.split(/[\\/]/)) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    return parts.join(sep);
  };
  wrap.querySelectorAll('a').forEach((a) => {
    a.addEventListener('click', (e) => {
      const href = a.getAttribute('href') || '';
      if (!href) return;
      e.preventDefault();
      e.stopPropagation();
      if (/^(https?:|mailto:)/i.test(href)) {
        if (window.myIDE && window.myIDE.shell) window.myIDE.shell.openExternal(href);
        return;
      }
      const hashIdx = href.indexOf('#');
      const filePart = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
      const anchor = hashIdx >= 0 ? href.slice(hashIdx + 1) : '';
      if (!filePart) { scrollToAnchor(wrap, anchor); return; }
      let target = resolveLocal(filePart);
      // wiki 风格无扩展名 → 默认按 .md 打开（Obsidian 习惯）
      if (target && !/\.[A-Za-z0-9]{1,8}$/.test(target.split(/[\\/]/).pop() || target)) target += '.md';
      if (window.Viewer) Viewer.openFile(target);
      if (anchor) setTimeout(() => scrollToAnchor(document.querySelector('#viewer .md-view'), anchor), 300);
    });
  });
  if (parsedLocation) PreviewLocation.bind(wrap, parsedLocation);
  return wrap;
});

// HTML 独立源预览：srcdoc 会继承宿主 CSP，内联脚本与交互无法正常执行。
MI.registerRenderer(['html', 'htm'], ({ path, content,htmlDiskPreview }) => {
  const frame = document.createElement('iframe');
  frame.className = 'html-frame';frame.title='HTML 预览';
  frame.sandbox = 'allow-scripts allow-modals allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock';
  frame.allow = 'fullscreen';
  let disposed=false,lease=null;
  frame.previewDispose=()=>{disposed=true;if(lease)window.myIDE.htmlPreview.close(lease);};
  let src=String(content||'').replace(/^\uFEFF/,'').replace(/^\s*< ?!DOCTYPE/i,'<!DOCTYPE');
  // 放在末尾，保留 DOCTYPE 的首 token 位置和页面原有的相对资源基准。
  src+='<scr'+'ipt>document.addEventListener("keydown",function(e){parent.postMessage({__myideKey:1,key:e.key,code:e.code,repeat:e.repeat,isComposing:e.isComposing,ctrlKey:e.ctrlKey,shiftKey:e.shiftKey,altKey:e.altKey,metaKey:e.metaKey},"*");});<\/scr'+'ipt>';
  frame.previewReady=window.myIDE.htmlPreview.open({path,...(htmlDiskPreview?{disk:true}:{content:src}),root:window.App?.root||''}).then(result=>{
    if(!result?.ok)throw Error(result?.error||'HTML 预览加载失败');
    lease=result.id;
    if(disposed){window.myIDE.htmlPreview.close(lease);return;}
    frame.src=result.url;
  }).catch(error=>{if(!disposed){MI.toast(error.message,'err');const message=document.createElement('div');message.className='viewer-msg';message.textContent='预览未载入';frame.replaceWith(message);}return {ok:false,error:error.message};});
  return frame;
});

// JSON → 美化后的只读文本（可切源码编辑）
MI.registerRenderer(['json'], ({ content }) => {
  try { return JSON.stringify(JSON.parse(content), null, 2); } catch { return content; }
});

const REMOTE_MIME_MAP = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon',
  mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', m4v: 'video/mp4', mkv: 'video/x-matroska', mov: 'video/quicktime',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac',
};
function loadRemoteBlobUrl(path, buffer) {
  const ext = String(path || '').split('.').pop().toLowerCase();
  const mime = REMOTE_MIME_MAP[ext] || 'application/octet-stream';
  if (buffer) {
    return Promise.resolve(URL.createObjectURL(new Blob([buffer], { type: mime })));
  }
  return window.myIDE.fs.readBuffer(path).then(r => {
    if (r?.error) throw Error(r.error);
    if (r?.tooLarge) throw Error('文件过大（' + Math.round((r.size || 0) / 1048576) + ' MB），超出 50MB 预览上限');
    if (!r?.buffer) throw Error('无法读取远程媒体文件');
    return URL.createObjectURL(new Blob([r.buffer], { type: mime }));
  });
}

function toLocalFileUrl(p) {
  const raw = String(p || '');
  if (!raw) return '';
  if (/^file:\/\//i.test(raw)) return raw;
  const norm = raw.replace(/\\/g, '/');
  if (norm.startsWith('//')) {
    const parts = norm.slice(2).split('/').map((seg, i) => (i === 0 ? seg : encodeURIComponent(seg)));
    return 'file://' + parts.join('/');
  }
  const stripped = norm.replace(/^\/+/, '');
  const encoded = stripped.split('/').map((seg, i) => (i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg))).join('/');
  return 'file:///' + encoded;
}
MI.toLocalFileUrl = toLocalFileUrl;

// ---------- 媒体元数据信息栏（图片 / 视频 / 音频共用） ----------
const MEDIA_EXT_FORMAT = {
  png: 'PNG', jpg: 'JPEG', jpeg: 'JPEG', gif: 'GIF', webp: 'WebP', svg: 'SVG', bmp: 'BMP', ico: 'ICO',
  mp4: 'MP4', m4v: 'M4V', webm: 'WebM', ogv: 'OGV', mkv: 'MKV', mov: 'MOV',
  mp3: 'MP3', wav: 'WAV', ogg: 'OGG', flac: 'FLAC', m4a: 'M4A', aac: 'AAC',
};
function fmtBytes(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return '';
  if (v < 1024) return `${Math.round(v)} B`;
  const units = ['KB', 'MB', 'GB'];
  let x = v / 1024, i = 0;
  while (x >= 1024 && i < units.length - 1) { x /= 1024; i++; }
  return `${x.toFixed(1)} ${units[i]}`;
}
function fmtDuration(sec) {
  const v = Number(sec);
  if (!Number.isFinite(v) || v < 0) return '';
  const total = Math.round(v);
  const s = total % 60, m = Math.floor(total / 60) % 60, h = Math.floor(total / 3600);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`;
}
function fmtBitrate(kbps) {
  const v = Number(kbps);
  if (!Number.isFinite(v) || v <= 0) return '';
  return v >= 1000 ? `${(v / 1000).toFixed(1)} Mbps` : `${Math.round(v)} kbps`;
}
function fmtSampleRate(hz) {
  const v = Number(hz);
  if (!Number.isFinite(v) || v <= 0) return '';
  if (v >= 1000) {
    const k = v / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)} kHz`;
  }
  return `${Math.round(v)} Hz`;
}
function fmtChannels(ch) {
  const v = Number(ch);
  if (!Number.isFinite(v) || v <= 0) return '';
  if (v === 1) return '单声道';
  if (v === 2) return '立体声';
  return `${v} 声道`;
}
function fmtAspectRatio(w, h) {
  const a = Math.round(Number(w)), b = Math.round(Number(h));
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return '';
  const gcd = (x, y) => (y ? gcd(y, x % y) : x);
  const g = gcd(a, b);
  const nw = a / g, nh = b / g;
  return nw <= 32 && nh <= 32 ? `${nw}:${nh}` : `${(a / b).toFixed(2)}:1`;
}
function fmtDateTime(ms) {
  const v = Number(ms);
  if (!Number.isFinite(v) || v <= 0) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
const MEDIA_INSPECTOR_PIN_KEY = 'myide-media-inspector-pinned';
function isMediaInspectorPinned() {
  try {
    return window.localStorage.getItem(MEDIA_INSPECTOR_PIN_KEY) === '1';
  } catch {
    return false;
  }
}
function setMediaInspectorPinned(val) {
  try {
    if (val) window.localStorage.setItem(MEDIA_INSPECTOR_PIN_KEY, '1');
    else window.localStorage.removeItem(MEDIA_INSPECTOR_PIN_KEY);
  } catch {}
}

let closeActiveMediaPopover = null;

function createMediaMetaController(opts) {
  const { kind, path, dockHost, onLayoutChange } = opts || {};
  let mediaEl = null;
  let imgEl = null;
  let disposed = false;
  let popoverOpen = false;
  let popoverEl = null;
  let popoverAnchor = null;
  const listeners = new Set();
  let cleanupPopListeners = null;
  const copyTimers = new WeakMap();

  const ext = String(path || '').split(/[\\/]/).pop().split('.').pop().toLowerCase();
  const initialFormat = MEDIA_EXT_FORMAT[ext] || (ext ? ext.toUpperCase() : '');
  let info = { format: initialFormat };

  function makeIcon(inner) {
    const span = document.createElement('span');
    span.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
    return span.firstElementChild;
  }
  function makeInfoIcon() {
    return makeIcon('<circle cx="8" cy="8" r="6.2"/><path d="M8 7.2v4M8 4.8h.01"/>');
  }

  function getSummary() {
    const format = info.format || initialFormat || '';
    const w = Number(info.width) || 0, h = Number(info.height) || 0;
    let items;
    if (kind === 'video') {
      items = [
        w && h ? `${w}×${h}` : '',
        fmtDuration(info.durationSec),
        fmtBytes(info.size),
        Number(info.fps) > 0 ? `${info.fps} fps` : '',
        info.videoCodec || '',
      ];
    } else if (kind === 'audio') {
      items = [
        fmtDuration(info.durationSec),
        fmtSampleRate(info.sampleRate) || (Number(info.bitDepth) > 0 ? `${Number(info.bitDepth)}-bit` : '') || fmtBitrate(info.bitrateKbps),
        fmtBytes(info.size),
      ];
    } else {
      items = [
        w && h ? `${w}×${h}` : '',
        info.colorType || (Number(info.bitDepth) > 0 ? `${Number(info.bitDepth)}-bit` : ''),
        fmtBytes(info.size),
      ];
    }
    items = items.filter(Boolean).slice(0, 3);
    return { format, items };
  }

  function getSections() {
    const w = Number(info.width) || 0, h = Number(info.height) || 0;
    const sections = [];
    const push = (title, rows) => {
      const kept = rows.filter(([, v]) => v !== undefined && v !== null && String(v) !== '');
      if (kept.length) sections.push({ title, rows: kept });
    };
    push('基本信息', [
      ['格式', info.format || initialFormat || ''],
      ['文件大小', fmtBytes(info.size)],
      ['修改时间', fmtDateTime(info.mtimeMs)],
      ['创建时间', fmtDateTime(info.birthtimeMs)],
    ]);
    if (kind === 'video') {
      push('视频流', [
        ['分辨率', w && h ? `${w}×${h}` : ''],
        ['纵横比', fmtAspectRatio(w, h)],
        ['时长', fmtDuration(info.durationSec)],
        ['帧率', Number(info.fps) > 0 ? `${info.fps} fps` : ''],
        ['编码', info.videoCodec || ''],
        ['总码率', fmtBitrate(info.bitrateKbps)],
      ]);
    }
    const hasAudioFields = [info.audioCodec, info.sampleRate, info.channels, info.bitDepth]
      .some((v) => v !== undefined && v !== null && v !== '');
    if (kind === 'audio' || (kind === 'video' && hasAudioFields)) {
      push('音频流', [
        ['时长', kind === 'audio' ? fmtDuration(info.durationSec) : ''],
        ['编码', info.audioCodec || ''],
        ['采样率', fmtSampleRate(info.sampleRate)],
        ['声道', fmtChannels(info.channels)],
        ['位深', Number(info.bitDepth) > 0 ? `${Number(info.bitDepth)}-bit` : ''],
        ['码率', kind === 'audio' ? fmtBitrate(info.bitrateKbps) : ''],
      ]);
    }
    if (kind === 'image') {
      push('图像信息', [
        ['分辨率', w && h ? `${w}×${h}` : ''],
        ['纵横比', fmtAspectRatio(w, h)],
        ['位深', Number(info.bitDepth) > 0 ? `${Number(info.bitDepth)}-bit` : ''],
        ['色彩模式', info.colorType || ''],
      ]);
    }
    return sections;
  }

  function summaryText() {
    const fileName = String(path || '').split(/[\\/]/).pop() || '';
    const lines = [fileName];
    for (const sec of getSections()) {
      for (const [k, v] of sec.rows) lines.push(`${k}: ${v}`);
    }
    return lines.filter(Boolean).join('\n');
  }

  async function copySummaryText() {
    const text = summaryText();
    if (!text) return false;
    const attempts = [];
    if (typeof window.MI?.copyText === 'function') attempts.push(() => window.MI.copyText(text));
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) attempts.push(() => navigator.clipboard.writeText(text));
    if (window.myIDE?.clipboard?.writeText) attempts.push(() => window.myIDE.clipboard.writeText(text));
    for (const run of attempts) {
      try {
        const r = await run();
        if (r === false) continue;
        return true;
      } catch {}
    }
    return false;
  }

  function notify() {
    if (disposed) return;
    if (popoverEl) {
      renderInspectorInner(popoverEl, { mode: 'popover' });
      positionPopover();
    }
    if (dockHost) {
      const dock = dockHost.querySelector('.media-inspector-dock');
      if (dock) renderInspectorInner(dock, { mode: 'dock' });
    }
    for (const fn of listeners) {
      try { fn(); } catch {}
    }
  }

  function renderInspectorInner(container, { mode } = {}) {
    if (!container || disposed || typeof document === 'undefined') return;
    const prevTimer = copyTimers.get(container);
    if (prevTimer) clearTimeout(prevTimer);
    container.replaceChildren();
    const pinned = isMediaInspectorPinned();

    const head = document.createElement('div');
    head.className = 'media-insp-head';
    const title = document.createElement('div');
    title.className = 'media-insp-title';
    const titleText = document.createElement('span');
    titleText.textContent = '文件属性';
    title.append(titleText);
    const fmt = info.format || initialFormat;
    if (fmt) {
      const fmtBadge = document.createElement('span');
      fmtBadge.className = 'media-insp-fmt';
      fmtBadge.textContent = fmt;
      title.append(fmtBadge);
    }
    const headBtns = document.createElement('div');
    headBtns.className = 'media-insp-head-btns';
    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'media-insp-icon-btn' + (pinned ? ' pinned' : '');
    pinBtn.dataset.act = 'pin';
    pinBtn.title = pinned ? '取消固定' : '固定到右侧';
    pinBtn.setAttribute('aria-label', pinBtn.title);
    pinBtn.appendChild(makeIcon('<path d="M9.8 2.2l4 4-1.5.5-2.4 2.4.4 2.6-1.1 1.1-3-3-3.4 3.4-.5-.5L5.7 9.3l-3-3 1.1-1.1 2.6.4 2.4-2.4z"/>'));
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'media-insp-icon-btn';
    closeBtn.dataset.act = 'close';
    closeBtn.title = '关闭';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.appendChild(makeIcon('<path d="M4 4l8 8M12 4l-8 8"/>'));
    headBtns.append(pinBtn, closeBtn);
    head.append(title, headBtns);

    const body = document.createElement('div');
    body.className = 'media-insp-body';
    getSections().forEach((sec, i) => {
      if (i > 0) {
        const div = document.createElement('div');
        div.className = 'media-insp-div';
        body.appendChild(div);
      }
      const section = document.createElement('div');
      section.className = 'media-insp-section';
      const secTitle = document.createElement('div');
      secTitle.className = 'media-insp-sec-title';
      secTitle.textContent = sec.title;
      section.appendChild(secTitle);
      for (const [k, v] of sec.rows) {
        const row = document.createElement('div');
        row.className = 'media-insp-row';
        const key = document.createElement('span');
        key.className = 'media-insp-k';
        key.textContent = k;
        const val = document.createElement('span');
        val.className = 'media-insp-v';
        val.textContent = v;
        val.title = v;
        row.append(key, val);
        section.appendChild(row);
      }
      body.appendChild(section);
    });

    const foot = document.createElement('div');
    foot.className = 'media-insp-foot';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'media-insp-act';
    copyBtn.dataset.act = 'copy';
    copyBtn.textContent = '复制参数';
    copyBtn.addEventListener('click', async () => {
      const ok = await copySummaryText();
      if (disposed || typeof document === 'undefined') return;
      if (!ok) { MI.toast?.('复制失败', 'err'); return; }
      copyBtn.textContent = '已复制';
      copyBtn.classList.add('is-done');
      clearTimeout(copyTimers.get(container));
      copyTimers.set(container, setTimeout(() => {
        if (disposed) return;
        copyBtn.textContent = '复制参数';
        copyBtn.classList.remove('is-done');
      }, 1400));
    });
    foot.appendChild(copyBtn);
    const isRemote = String(path || '').startsWith('remote://');
    if (!isRemote && typeof window.myIDE?.shell?.showInFolder === 'function') {
      const revealBtn = document.createElement('button');
      revealBtn.type = 'button';
      revealBtn.className = 'media-insp-act';
      revealBtn.dataset.act = 'reveal';
      revealBtn.textContent = '定位文件';
      revealBtn.addEventListener('click', () => {
        try { window.myIDE.shell.showInFolder(path); } catch {}
      });
      foot.appendChild(revealBtn);
    }

    pinBtn.addEventListener('click', () => {
      if (disposed) return;
      const wasPinned = isMediaInspectorPinned();
      if (!wasPinned) {
        setMediaInspectorPinned(true);
        closePopover();
        syncDock();
      } else {
        setMediaInspectorPinned(false);
        syncDock();
        notify();
      }
    });
    closeBtn.addEventListener('click', () => {
      if (disposed) return;
      if (mode === 'dock') {
        setMediaInspectorPinned(false);
        syncDock();
        notify();
      } else {
        closePopover();
      }
    });

    container.append(head, body, foot);
  }

  function positionPopover() {
    if (!popoverEl || typeof window === 'undefined') return;
    const rect = popoverAnchor?.getBoundingClientRect?.() || { bottom: 8, right: (window.innerWidth || 1280) - 8 };
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const pw = popoverEl.offsetWidth || 300;
    const ph = popoverEl.offsetHeight || 320;
    let top = rect.bottom + 6;
    let right = Math.max(8, vw - rect.right);
    if (top + ph > vh - 8) top = rect.top - ph - 6;
    top = Math.max(8, Math.min(top, Math.max(8, vh - ph - 8)));
    right = Math.max(8, Math.min(right, Math.max(8, vw - pw - 8)));
    popoverEl.style.position = 'fixed';
    popoverEl.style.top = `${top}px`;
    popoverEl.style.right = `${right}px`;
  }

  function closePopover() {
    if (cleanupPopListeners) {
      try { cleanupPopListeners(); } catch {}
      cleanupPopListeners = null;
    }
    if (popoverEl) {
      try { popoverEl.remove(); } catch {}
      popoverEl = null;
    }
    popoverAnchor = null;
    if (closeActiveMediaPopover === closePopover) closeActiveMediaPopover = null;
    popoverOpen = false;
    notify();
  }

  function openPopover(anchorEl) {
    if (disposed || typeof document === 'undefined') return;
    closeActiveMediaPopover?.();
    if (popoverEl) {
      if (cleanupPopListeners) { try { cleanupPopListeners(); } catch {} cleanupPopListeners = null; }
      try { popoverEl.remove(); } catch {}
      popoverEl = null;
    }
    const pop = document.createElement('div');
    pop.className = 'media-inspector-popover';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '文件属性');
    popoverEl = pop;
    popoverAnchor = anchorEl;
    popoverOpen = true;
    document.body.appendChild(pop);
    const onDocClick = (e) => {
      if (!popoverEl) return;
      if (popoverEl.contains(e.target) || (anchorEl && anchorEl.contains(e.target))) return;
      closePopover();
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closePopover();
      }
    };
    document.addEventListener('click', onDocClick, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', positionPopover);
    cleanupPopListeners = () => {
      document.removeEventListener('click', onDocClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', positionPopover);
    };
    closeActiveMediaPopover = closePopover;
    notify();
    positionPopover();
  }

  function syncDock() {
    if (disposed || typeof document === 'undefined' || !dockHost) return;
    const pinned = isMediaInspectorPinned();
    let dock = dockHost.querySelector('.media-inspector-dock');
    let changed = false;
    if (pinned) {
      if (!dock) {
        dock = document.createElement('aside');
        dock.className = 'media-inspector-dock';
        dock.setAttribute('aria-label', '文件属性');
        dockHost.appendChild(dock);
        changed = true;
      } else if (dockHost.lastElementChild !== dock) {
        dockHost.appendChild(dock);
        changed = true;
      }
      renderInspectorInner(dock, { mode: 'dock' });
    } else if (dock) {
      dock.remove();
      changed = true;
    }
    if (changed) {
      requestAnimationFrame(() => {
        if (!disposed) onLayoutChange?.();
      });
    }
  }

  function onLoadedMetadata() {
    if (disposed || typeof document === 'undefined' || !mediaEl) return;
    const vw = Number(mediaEl.videoWidth) || 0;
    const vh = Number(mediaEl.videoHeight) || 0;
    const dur = Number(mediaEl.duration);
    const next = { ...info };
    if (vw > 0 && vh > 0 && !(Number(next.width) > 0 && Number(next.height) > 0)) {
      next.width = vw;
      next.height = vh;
    }
    if (Number.isFinite(dur) && dur > 0 && !(Number(next.durationSec) > 0)) {
      next.durationSec = dur;
    }
    if (kind === 'video' && Number(next.size) > 0 && !(Number(next.bitrateKbps) > 0) && Number(next.durationSec) > 0) {
      next.bitrateKbps = (Number(next.size) * 8) / Number(next.durationSec) / 1000;
    }
    info = next;
    notify();
  }

  function onImgLoad() {
    if (disposed || typeof document === 'undefined' || !imgEl) return;
    const nw = Number(imgEl.naturalWidth) || 0;
    const nh = Number(imgEl.naturalHeight) || 0;
    if (nw > 0 && nh > 0 && !(Number(info.width) > 0 && Number(info.height) > 0)) {
      info = { ...info, width: nw, height: nh };
    }
    notify();
  }

  function bindMedia(target) {
    const next = target || null;
    if (mediaEl === next) return;
    if (mediaEl) mediaEl.removeEventListener('loadedmetadata', onLoadedMetadata);
    mediaEl = next;
    if (mediaEl) {
      mediaEl.addEventListener('loadedmetadata', onLoadedMetadata);
      if (mediaEl.readyState >= 1) onLoadedMetadata();
    }
  }
  function bindImg(target) {
    const next = target || null;
    if (imgEl === next) return;
    if (imgEl) imgEl.removeEventListener('load', onImgLoad);
    imgEl = next;
    if (imgEl) {
      imgEl.addEventListener('load', onImgLoad);
      if (imgEl.complete && imgEl.naturalWidth > 0) onImgLoad();
    }
  }

  function createHeaderTrigger() {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'media-meta-trigger';
    el.setAttribute('aria-haspopup', 'dialog');
    el.setAttribute('aria-expanded', 'false');
    const fmtEl = document.createElement('span');
    fmtEl.className = 'media-meta-fmt';
    const icon = makeInfoIcon();
    el.append(fmtEl, icon);
    let lastSummaryKey = '';

    const update = () => {
      if (disposed || typeof document === 'undefined') return;
      const { format, items } = getSummary();
      const summaryKey = `${format || '未知'}|${items.join('|')}`;
      if (summaryKey !== lastSummaryKey) {
        lastSummaryKey = summaryKey;
        fmtEl.textContent = format || '未知';
        el.querySelectorAll('.media-meta-dot, .media-meta-item').forEach((n) => n.remove());
        for (const it of items) {
          const dot = document.createElement('span');
          dot.className = 'media-meta-dot';
          dot.setAttribute('aria-hidden', 'true');
          const item = document.createElement('span');
          item.className = 'media-meta-item';
          item.textContent = it;
          el.insertBefore(dot, icon);
          el.insertBefore(item, icon);
        }
      }
      const active = isMediaInspectorPinned() || popoverOpen;
      el.classList.toggle('open', active);
      el.setAttribute('aria-expanded', active ? 'true' : 'false');
    };

    const onClick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (disposed) return;
      if (isMediaInspectorPinned()) {
        setMediaInspectorPinned(false);
        closePopover();
        syncDock();
        notify();
      } else if (popoverOpen) {
        closePopover();
      } else {
        openPopover(el);
      }
    };
    el.addEventListener('click', onClick);
    listeners.add(update);
    update();

    const cleanup = () => {
      el.removeEventListener('click', onClick);
      listeners.delete(update);
      if (popoverOpen) closePopover();
    };
    return { el, cleanup };
  }

  function dispose() {
    disposed = true;
    closePopover();
    if (mediaEl) mediaEl.removeEventListener('loadedmetadata', onLoadedMetadata);
    if (imgEl) imgEl.removeEventListener('load', onImgLoad);
    mediaEl = null;
    imgEl = null;
    listeners.clear();
  }

  if (opts?.mediaEl) bindMedia(opts.mediaEl);
  if (opts?.imgEl) bindImg(opts.imgEl);

  // 只走 mediaMeta，绝不回退 fileSize：避免预览加载期间额外的 stat 干扰 TOCTOU 校验。
  const fsApi = window.myIDE?.fs;
  if (typeof fsApi?.mediaMeta === 'function') {
    Promise.resolve(fsApi.mediaMeta(path)).then((r) => {
      if (disposed || typeof document === 'undefined') return;
      if (!r || r.ok === false) return;
      const raw = r && typeof r === 'object' && r.ok === true && 'format' in r ? r : (r || {});
      const next = {};
      for (const k of ['format', 'size', 'mtimeMs', 'birthtimeMs', 'width', 'height', 'durationSec', 'fps', 'bitrateKbps', 'videoCodec', 'audioCodec', 'sampleRate', 'channels', 'bitDepth', 'colorType', 'remote']) {
        const v = raw[k];
        if (v !== undefined && v !== null && v !== '') next[k] = v;
      }
      const merged = { ...next, ...info };
      if (next.format) merged.format = next.format;
      info = merged;
      if (kind === 'video' && Number(info.size) > 0 && !(Number(info.bitrateKbps) > 0) && Number(info.durationSec) > 0) {
        info.bitrateKbps = (Number(info.size) * 8) / Number(info.durationSec) / 1000;
      }
      notify();
    }).catch(() => {});
  }

  const controller = {
    get disposed() { return disposed; },
    createHeaderTrigger,
    syncDock,
    bindMedia,
    bindImg,
    dispose,
  };
  syncDock();
  return controller;
}

// 图片（解码交给 Chromium，零依赖；支持本地 file:// 与远程 remote:// Blob URL；工具条缩放/适应/全屏见 MI.buildImageViewer）
MI.registerRenderer(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'], ({ path, buffer }) => {
  if (!String(path || '').startsWith('remote://')) {
    const viewerNode = MI.buildImageViewer(toLocalFileUrl(path), '图片预览');
    const img = viewerNode.querySelector('img');
    const meta = createMediaMetaController({
      kind: 'image',
      path,
      dockHost: viewerNode,
      onLayoutChange: () => { try { viewerNode.__zoomer?.refresh?.(true); } catch {} },
    });
    meta.bindImg(img);
    viewerNode.__mediaMeta = meta;
    viewerNode.previewDispose = () => {
      meta.dispose();
      try { viewerNode.__zoomer?.destroy?.(); } catch {}
    };
    return viewerNode;
  }
  const host = document.createElement('div');
  host.className = 'img-view';
  const msg = document.createElement('div');
  msg.className = 'office-status';
  msg.textContent = '正在加载远程图片…';
  host.appendChild(msg);
  let disposed = false;
  let blobUrl = null;
  let innerViewer = null;
  let meta = null;
  host.previewDispose = () => {
    disposed = true;
    meta?.dispose();
    try { innerViewer?.__zoomer?.destroy?.(); } catch {}
    if (blobUrl) { try { URL.revokeObjectURL(blobUrl); } catch {} blobUrl = null; }
  };
  host.previewReady = loadRemoteBlobUrl(path, buffer).then(url => {
    if (disposed) { try { URL.revokeObjectURL(url); } catch {} return { ok: false, error: '已取消' }; }
    blobUrl = url;
    innerViewer = MI.buildImageViewer(url, '图片预览');
    host.replaceChildren(...innerViewer.childNodes);
    host.__zoomer = innerViewer.__zoomer;
    requestAnimationFrame(() => { try { innerViewer.__zoomer?.refresh?.(true); } catch {} });
    const img = host.querySelector('img');
    meta = createMediaMetaController({
      kind: 'image',
      path,
      dockHost: host,
      onLayoutChange: () => { try { host.__zoomer?.refresh?.(true); } catch {} },
    });
    meta.bindImg(img);
    host.__mediaMeta = meta;
    window.Viewer?.refreshHeaderActions?.();
    return new Promise(resolve => {
      if (!img) return resolve({ ok: true });
      if (img.complete && img.naturalWidth > 0) return resolve({ ok: true });
      img.addEventListener('load', () => resolve({ ok: true }), { once: true });
      img.addEventListener('error', () => resolve({ ok: false, error: '图片解码失败' }), { once: true });
    });
  }).catch(err => {
    if (disposed) return { ok: false, error: err?.message || '已取消' };
    msg.className = 'office-status office-err';
    msg.textContent = '图片加载失败：' + (err?.message || err);
    return { ok: false, error: err?.message || String(err) };
  });
  return host;
});

// 视频（Chromium 解码，零依赖；支持本地与远程 remote://）
MI.registerRenderer(['mp4', 'webm', 'ogv', 'm4v', 'mkv', 'mov'], ({ path, buffer }) => {
  const wrap = document.createElement('div');
  wrap.className = 'media-view';
  const stage = document.createElement('div');
  stage.className = 'media-stage';
  const v = document.createElement('video');
  v.controls = true;
  v.preload = 'metadata';
  stage.appendChild(v);
  wrap.appendChild(stage);
  const meta = createMediaMetaController({ kind: 'video', path, dockHost: wrap });
  meta.bindMedia(v);
  wrap.__mediaMeta = meta;
  if (!String(path || '').startsWith('remote://')) {
    v.src = toLocalFileUrl(path);
    wrap.previewDispose = () => {
      meta.dispose();
      try {
        v.pause();
        if (v.hasAttribute('src') || v.src) {
          v.removeAttribute('src');
          v.load();
        }
      } catch {}
    };
    return wrap;
  }
  let disposed = false;
  let blobUrl = null;
  wrap.previewDispose = () => {
    disposed = true;
    meta.dispose();
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch {}
    if (blobUrl) { try { URL.revokeObjectURL(blobUrl); } catch {} blobUrl = null; }
  };
  wrap.previewReady = loadRemoteBlobUrl(path, buffer).then(url => {
    if (disposed) { try { URL.revokeObjectURL(url); } catch {} return { ok: false, error: '已取消' }; }
    blobUrl = url;
    v.src = url;
    return { ok: true };
  }).catch(err => {
    if (!disposed) { const d = document.createElement('div'); d.className = 'viewer-msg'; d.textContent = '视频加载失败：' + (err?.message || err); stage.appendChild(d); }
    return { ok: false, error: err?.message || String(err) };
  });
  return wrap;
});

// 音频（Chromium 解码，零依赖；支持本地与远程 remote://）
MI.registerRenderer(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'], ({ path, buffer }) => {
  const wrap = document.createElement('div');
  wrap.className = 'media-view audio';
  const stage = document.createElement('div');
  stage.className = 'media-stage';
  const a = document.createElement('audio');
  a.controls = true;
  a.preload = 'metadata';
  stage.appendChild(a);
  wrap.appendChild(stage);
  const meta = createMediaMetaController({ kind: 'audio', path, dockHost: wrap });
  meta.bindMedia(a);
  wrap.__mediaMeta = meta;
  if (!String(path || '').startsWith('remote://')) {
    a.src = toLocalFileUrl(path);
    wrap.previewDispose = () => {
      meta.dispose();
      try {
        a.pause();
        if (a.hasAttribute('src') || a.src) {
          a.removeAttribute('src');
          a.load();
        }
      } catch {}
    };
    return wrap;
  }
  let disposed = false;
  let blobUrl = null;
  wrap.previewDispose = () => {
    disposed = true;
    meta.dispose();
    try { a.pause(); a.removeAttribute('src'); a.load(); } catch {}
    if (blobUrl) { try { URL.revokeObjectURL(blobUrl); } catch {} blobUrl = null; }
  };
  wrap.previewReady = loadRemoteBlobUrl(path, buffer).then(url => {
    if (disposed) { try { URL.revokeObjectURL(url); } catch {} return { ok: false, error: '已取消' }; }
    blobUrl = url;
    a.src = url;
    return { ok: true };
  }).catch(err => {
    if (!disposed) { const d = document.createElement('div'); d.className = 'viewer-msg'; d.textContent = '音频加载失败：' + (err?.message || err); stage.appendChild(d); }
    return { ok: false, error: err?.message || String(err) };
  });
  return wrap;
});

// PDF（Chromium 内置查看器 + 书架页码记忆/书签/快速笔记联动）
function countPdfPagesFromBuffer(buffer) {
  if (!buffer) return null;
  try {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    let raw = '';
    const limit = Math.min(bytes.length, 8 * 1024 * 1024);
    for (let i = 0; i < limit; i += 32768) {
      raw += String.fromCharCode(...bytes.subarray(i, Math.min(limit, i + 32768)));
    }
    if (!raw.startsWith('%PDF-')) return null;
    const pageMatches = raw.match(/\/Type\s*\/Page(?![a-zA-Z0-9])/g);
    if (pageMatches && pageMatches.length > 0) return pageMatches.length;
    let maxCount = 0;
    for (const m of raw.matchAll(/\/Type\s*\/Pages\b[\s\S]{0,240}?\/Count\s+(\d+)/g)) {
      const n = parseInt(m[1], 10);
      if (n > maxCount) maxCount = n;
    }
    return maxCount > 0 ? maxCount : null;
  } catch {
    return null;
  }
}

MI.registerRenderer(['pdf'], ({ path, buffer }) => {
  if (window.PdfReader?.mount) {
    return window.PdfReader.mount({ path, buffer, quickPreview: !window.ReadingSpace?.isActive?.() });
  }
  const shell = document.createElement('div');
  shell.className = 'pdf-lazy-host';
  shell.style.cssText = 'display:flex;flex-direction:column;width:100%;height:100%;min-height:0;';
  shell.dataset.lazyPdfPath = path;
  if (!window.VendorLoader?.loadGroup) {
    shell.textContent = 'PDF 阅读器模块未加载';
    return shell;
  }
  let disposed = false;
  let mounted = null;
  shell.previewDispose = () => {
    disposed = true;
    const prev = mounted;
    mounted = null;
    if (prev) {
      try { prev.previewDispose?.(); } catch {}
    }
  };
  const load = () => {
    if (disposed) return;
    const status = document.createElement('div');
    status.className = 'office-status';
    status.textContent = '正在加载 PDF 阅读器…';
    shell.replaceChildren(status);
    window.VendorLoader.loadGroup('pdfReader').then(() => {
      if (disposed) return;
      if (!window.PdfReader?.mount) throw Error('PDF 阅读器初始化失败');
      const next = window.PdfReader.mount({ path, buffer, quickPreview: !window.ReadingSpace?.isActive?.() });
      if (disposed) {
        try { next?.previewDispose?.(); } catch {}
        return;
      }
      mounted = next;
      // Keep outer `shell` reference stable so offscreen staging (`candidate.preparedPreview`)
      // and the gap between `stage.remove()` and `viewer.appendChild()` never strand the mount.
      shell.replaceChildren(next);
    }).catch(error => {
      if (disposed) return;
      officeFail(status, error?.message || String(error), load);
    });
  };
  load();
  return shell;
});

// ---------- Office 预览（docx / xlsx / pptx，只读）----------
// 统一骨架：同步返回滚动容器（loading 态），内部异步 readBuffer → 前端库渲染；
// 失败 → 错误信息 + 重试（容器销毁时仍在跑的异步结果直接丢弃）
function officeShell(kind) {
  const wrap = document.createElement('div');
  wrap.className = 'office-view office-' + kind; // 顶层滚动容器：renderView 滚动恢复自动生效
  const status = document.createElement('div');
  status.className = 'office-status';
  status.textContent = '正在加载…';
  wrap.appendChild(status);
  return { wrap, status };
}
function officeFail(status, msg, retry) {
  status.className = 'office-status office-err';
  status.textContent = '';
  const p = document.createElement('div');
  p.textContent = '预览失败: ' + msg;
  const btn = document.createElement('button');
  btn.className = 'vt-btn office-retry';
  btn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.5L13 6"/><path d="M13 3v3h-3"/></svg>重试';
  btn.onclick = retry;
  status.append(p, btn);
}
async function officeLoad(path) {
  const r = await window.myIDE.fs.readBuffer(path);
  if (r && r.error) throw new Error(r.error);
  if (r && r.tooLarge) throw new Error('文件过大（' + Math.round(r.size / 1048576) + ' MB），超出 50MB 预览上限');
  if (!r || !r.buffer) throw new Error('无法读取文件内容');
  return r.buffer;
}

// Word（.docx）：docx-preview 渲染 + 缺失页边距/边框补齐 + 缩放/适应宽度/目录/纸张深色切换 + 图片灯箱
// useBase64URL：图片/字体走 data: URL（CSP 已放行），容器销毁时无 blob URL 泄漏
const DOCX_ZOOM_KEY = 'myide-docx-zoom';
const DOCX_THEME_KEY = 'myide-docx-theme';
const DOCX_MIN_ZOOM = 0.5;
const DOCX_MAX_ZOOM = 2.5;
const DOCX_ZOOM_STEP = 0.1;

function loadDocxZoomPref() {
  try {
    const raw = JSON.parse(localStorage.getItem(DOCX_ZOOM_KEY) || 'null');
    if (raw && raw.mode === 'fit') return { mode: 'fit', scale: 1 };
    if (raw && typeof raw.scale === 'number' && Number.isFinite(raw.scale)) {
      return { mode: 'manual', scale: Math.max(DOCX_MIN_ZOOM, Math.min(DOCX_MAX_ZOOM, raw.scale)) };
    }
  } catch {}
  return { mode: 'manual', scale: 1 };
}
function saveDocxZoomPref(pref) {
  try { localStorage.setItem(DOCX_ZOOM_KEY, JSON.stringify(pref)); } catch {}
}
function loadDocxThemePref() {
  try {
    const v = localStorage.getItem(DOCX_THEME_KEY);
    if (v === 'dark' || v === 'paper') return v;
  } catch {}
  return 'paper';
}
function saveDocxThemePref(theme) {
  try { localStorage.setItem(DOCX_THEME_KEY, theme); } catch {}
}
function parseRgbChannels(color) {
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(String(color || '').trim());
  if (!m) return null;
  const a = m[4] === undefined ? 1 : Number(m[4]);
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
}
function isLightNonWhiteBg(color) {
  const c = parseRgbChannels(color);
  if (!c || c.a < 0.05) return false;
  if (c.r >= 248 && c.g >= 248 && c.b >= 248) return false;
  return (c.r + c.g + c.b) / 3 >= 185;
}
function isDarkInkColor(color) {
  const c = parseRgbChannels(color);
  if (!c || c.a < 0.1) return false;
  const maxC = Math.max(c.r, c.g, c.b), minC = Math.min(c.r, c.g, c.b);
  // 仅标记接近纯黑/深灰的中性文字，保留蓝色/绿色/橙色等强调色
  return maxC <= 95 && (maxC - minC) <= 28;
}

function polishDocxDom(body, docName) {
  const sections = [...body.querySelectorAll('section.docx')];
  for (const sec of sections) {
    // 飞书/Pandoc 等导出的 .docx 常省略 <w:pgMar>，docx-preview 会渲染成 0px 内边距导致文字贴边；
    // 补齐标准 Word A4 页边距，使其与 Word/WPS 观感一致。
    const hasInlinePad = !!(sec.style.paddingTop || sec.style.paddingRight || sec.style.paddingBottom || sec.style.paddingLeft);
    if (!hasInlinePad) sec.classList.add('docx-default-margins');
    else {
      const cs = window.getComputedStyle ? getComputedStyle(sec) : null;
      if (cs && parseFloat(cs.paddingLeft) < 6 && parseFloat(cs.paddingRight) < 6) {
        sec.classList.add('docx-default-margins');
      }
    }
  }

  // 补齐省略 w:sz 导致丢失的提示框/表格边框，并给纯色块提示框补充舒适内边距
  for (const tbl of body.querySelectorAll('table')) {
    const rows = tbl.rows;
    if (!rows || !rows.length) continue;
    const csTbl = window.getComputedStyle ? getComputedStyle(tbl) : null;
    if (rows.length === 1 && rows[0].cells.length === 1) {
      const cell = rows[0].cells[0];
      const csCell = window.getComputedStyle ? getComputedStyle(cell) : null;
      const bg = cell.style.backgroundColor || csCell?.backgroundColor || '';
      if (isLightNonWhiteBg(bg)) {
        cell.setAttribute('data-docx-tinted', '1');
        const noBorder = !(parseFloat(csCell?.borderTopWidth) >= 0.5) && !(parseFloat(csTbl?.borderTopWidth) >= 0.5);
        if (noBorder) tbl.classList.add('docx-callout-box');
        const padLeft = parseFloat(cell.style.paddingLeft || csCell?.paddingLeft);
        const padTop = parseFloat(cell.style.paddingTop || csCell?.paddingTop);
        if (!(padLeft >= 10) || !(padTop >= 8)) cell.classList.add('docx-callout-pad');
      }
    } else {
      const firstCell = rows[0].cells[0];
      const csCell = firstCell && window.getComputedStyle ? getComputedStyle(firstCell) : null;
      const hasAnyBorder = (csTbl && parseFloat(csTbl.borderTopWidth) >= 0.5) || (csCell && parseFloat(csCell.borderTopWidth) >= 0.5);
      if (!hasAnyBorder) tbl.classList.add('docx-soft-table');
      for (const td of tbl.querySelectorAll('td, th')) {
        const bg = td.style.backgroundColor || (window.getComputedStyle ? getComputedStyle(td).backgroundColor : '');
        if (isLightNonWhiteBg(bg)) td.setAttribute('data-docx-tinted', '1');
      }
    }
  }

  // 排版呼吸感：对行高过紧（<1.38）的正文段落提供舒适行高，对深色模式下近黑文字打标以便反白适配
  for (const p of body.querySelectorAll('section.docx p')) {
    const text = (p.textContent || '').trim();
    if (text && window.getComputedStyle) {
      const cs = getComputedStyle(p);
      const fs = parseFloat(cs.fontSize) || 14;
      const lh = parseFloat(cs.lineHeight);
      if (Number.isFinite(lh) && lh / fs < 1.38 && fs <= 22) p.classList.add('docx-relax-lh');
      if (parseFloat(cs.marginBottom) < 2 && parseFloat(cs.marginTop) < 2) p.classList.add('docx-relax-gap');
    }
  }
  for (const el of body.querySelectorAll('section.docx [style*="color"]')) {
    if (isDarkInkColor(el.style.color)) el.setAttribute('data-docx-dark-ink', '1');
  }

  // 文档内嵌图片支持点击全屏灯箱缩放/拖拽查看
  const imgs = [...body.querySelectorAll('img')];
  for (const img of imgs) {
    img.classList.add('docx-img');
    img.title = img.title || '点击放大查看原图';
    img.tabIndex = 0;
    img.setAttribute('role', 'button');
    const openImg = (e) => {
      e.stopPropagation();
      const src = img.currentSrc || img.src;
      if (src && typeof MI.showImgLightbox === 'function') MI.showImgLightbox(src, img.alt || docName || '图片预览');
    };
    img.addEventListener('click', openImg);
    img.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openImg(e); }
    });
  }

  return { pageCount: Math.max(1, sections.length), imageCount: imgs.length };
}

function extractDocxHeadings(body) {
  const out = [];
  const seen = new Set();
  const nodes = body.querySelectorAll('section.docx h1, section.docx h2, section.docx h3, section.docx h4, section.docx p');
  for (const el of nodes) {
    if (el.closest('table, header, footer')) continue;
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 70) continue;
    const tag = el.tagName;
    const cls = String(el.className || '');
    let level = 0;
    if (/^H([1-4])$/.test(tag)) level = Number(tag[1]);
    else if (/(?:^|\s)docx[_-]?(?:heading|h)([1-4])\b/i.test(cls)) level = Number(RegExp.$1);
    else if (/(?:^|\s)docx_([1-4])\b/.test(cls)) level = Number(RegExp.$1);
    else {
      const firstSpan = el.querySelector('span');
      const cs = window.getComputedStyle ? getComputedStyle(firstSpan || el) : null;
      const fs = cs ? parseFloat(cs.fontSize) || 0 : 0;
      const fw = cs ? parseInt(cs.fontWeight, 10) || 400 : 400;
      if (fs >= 20) level = 1;
      else if (fs >= 16.5 && fw >= 600) level = 2;
      else if (fw >= 600 && /^(\d+(\.\d+)?[、.\s]|[一二三四五六七八九十]+[、.])/.test(text) && text.length <= 42) level = 2;
    }
    if (!level) continue;
    const key = level + ':' + text;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ el, text, level });
    if (out.length >= 80) break;
  }
  return out;
}

function mountDocxToolbar(wrap, body, meta) {
  wrap.querySelector('.docx-toolbar')?.remove();
  const bar = document.createElement('div');
  bar.className = 'docx-toolbar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Word 文档查看控制');

  const headings = extractDocxHeadings(body);
  wrap._docxHeadings = headings.map((h, idx) => {
    h.el.classList.add('docx-heading-anchor');
    return { level: h.level, text: h.text, line: idx + 1, key: 'docx:' + idx + ':' + h.text, docxEl: h.el };
  });
  const metaParts = [meta.pageCount + ' 页'];
  if (meta.imageCount > 0) metaParts.push(meta.imageCount + ' 张图');

  bar.innerHTML =
    `<div class="docx-tb-left">` +
      `<span class="docx-page-meta">${metaParts.join(' · ')}</span>` +
    `</div>` +
    `<div class="docx-tb-right">` +
      `<div class="docx-zoom-group" role="group" aria-label="缩放控制">` +
        `<button type="button" class="docx-tb-icon docx-zoom-out" title="缩小 (Ctrl+- / Ctrl+滚轮)" aria-label="缩小"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9"/></svg></button>` +
        `<button type="button" class="docx-zoom-val" title="点击重置为 100%" aria-label="重置缩放">100%</button>` +
        `<button type="button" class="docx-tb-icon docx-zoom-in" title="放大 (Ctrl+= / Ctrl+滚轮)" aria-label="放大"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg></button>` +
      `</div>` +
      `<button type="button" class="docx-tb-btn docx-fit-btn" aria-pressed="false" title="自动缩放适应当前视口宽度">适应宽度</button>` +
      `<span class="docx-tb-sep" aria-hidden="true"></span>` +
      `<button type="button" class="docx-tb-btn docx-theme-btn" title="切换纸张 / 深色阅读底色"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M12.8 9.6A5.2 5.2 0 0 1 6.4 3.2a5.2 5.2 0 1 0 6.4 6.4z"/></svg><span class="docx-theme-label">纸张</span></button>` +
    `</div>`;

  wrap.insertBefore(bar, body);

  // 主题模式（纸张 / 深色护眼）
  let theme = loadDocxThemePref();
  const themeBtn = bar.querySelector('.docx-theme-btn');
  const themeLabel = bar.querySelector('.docx-theme-label');
  const applyTheme = (next, persist = false) => {
    theme = next === 'dark' ? 'dark' : 'paper';
    wrap.dataset.docxTheme = theme;
    themeBtn.classList.toggle('is-active', theme === 'dark');
    themeBtn.setAttribute('aria-pressed', String(theme === 'dark'));
    themeLabel.textContent = theme === 'dark' ? '深色' : '纸张';
    if (persist) saveDocxThemePref(theme);
  };
  applyTheme(theme, false);
  themeBtn.onclick = () => applyTheme(theme === 'dark' ? 'paper' : 'dark', true);

  // 缩放控制（原生布局 zoom：文字矢量锐利、滚轮/按钮/适应宽度无缝联动）
  const outBtn = bar.querySelector('.docx-zoom-out');
  const inBtn = bar.querySelector('.docx-zoom-in');
  const valBtn = bar.querySelector('.docx-zoom-val');
  const fitBtn = bar.querySelector('.docx-fit-btn');
  const firstSec = body.querySelector('section.docx');
  let naturalWidth = 794;
  if (firstSec) {
    const prevZoom = body.style.zoom;
    body.style.zoom = '1';
    const w = firstSec.offsetWidth || parseFloat(getComputedStyle(firstSec).width);
    body.style.zoom = prevZoom;
    if (w && w > 240) naturalWidth = w;
  }

  let zoomPref = loadDocxZoomPref();
  let curScale = zoomPref.scale || 1;
  const clampZoom = v => Math.round(Math.max(DOCX_MIN_ZOOM, Math.min(DOCX_MAX_ZOOM, v)) * 100) / 100;

  const computeFitScale = () => {
    const avail = (wrap.clientWidth || 900) - 64;
    if (!(avail > 200)) return 1;
    return clampZoom(Math.max(0.55, Math.min(1.8, avail / naturalWidth)));
  };

  const applyZoom = (nextScale, { mode = 'manual', persist = true } = {}) => {
    zoomPref = { mode, scale: mode === 'fit' ? computeFitScale() : clampZoom(nextScale) };
    curScale = zoomPref.scale;
    body.style.zoom = String(curScale);
    wrap.dataset.docxZoom = String(Math.round(curScale * 100));
    valBtn.textContent = Math.round(curScale * 100) + '%';
    outBtn.disabled = curScale <= DOCX_MIN_ZOOM + 0.001;
    inBtn.disabled = curScale >= DOCX_MAX_ZOOM - 0.001;
    fitBtn.classList.toggle('is-active', mode === 'fit');
    fitBtn.setAttribute('aria-pressed', String(mode === 'fit'));
    if (persist) saveDocxZoomPref(mode === 'fit' ? { mode: 'fit' } : { mode: 'manual', scale: curScale });
  };

  applyZoom(zoomPref.scale, { mode: zoomPref.mode, persist: false });
  outBtn.onclick = () => applyZoom(curScale - DOCX_ZOOM_STEP, { mode: 'manual' });
  inBtn.onclick = () => applyZoom(curScale + DOCX_ZOOM_STEP, { mode: 'manual' });
  valBtn.onclick = () => applyZoom(1, { mode: 'manual' });
  fitBtn.onclick = () => {
    if (zoomPref.mode === 'fit') applyZoom(1, { mode: 'manual' });
    else applyZoom(computeFitScale(), { mode: 'fit' });
  };

  // Ctrl + 滚轮平滑缩放（围绕鼠标位置锚定滚动偏移）
  const onWheel = (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const prev = curScale;
    const delta = e.deltaY < 0 ? DOCX_ZOOM_STEP : -DOCX_ZOOM_STEP;
    const rect = wrap.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const docX = (wrap.scrollLeft + px) / prev;
    const docY = (wrap.scrollTop + py) / prev;
    applyZoom(prev + delta, { mode: 'manual' });
    if (curScale !== prev) {
      wrap.scrollLeft = Math.max(0, docX * curScale - px);
      wrap.scrollTop = Math.max(0, docY * curScale - py);
    }
  };
  const onKeydown = (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.key === '=' || e.key === '+') { e.preventDefault(); e.stopPropagation(); applyZoom(curScale + DOCX_ZOOM_STEP, { mode: 'manual' }); }
    else if (e.key === '-') { e.preventDefault(); e.stopPropagation(); applyZoom(curScale - DOCX_ZOOM_STEP, { mode: 'manual' }); }
    else if (e.key === '0') { e.preventDefault(); e.stopPropagation(); applyZoom(1, { mode: 'manual' }); }
  };
  // 滚动时同步高亮左侧大纲当前所在章节
  let scrollRaf = 0;
  const onScroll = () => {
    if (scrollRaf || !wrap._docxHeadings?.length) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      if (!wrap.isConnected) return;
      const topEdge = wrap.getBoundingClientRect().top + 68;
      let activeLine = 1;
      for (const h of wrap._docxHeadings) {
        const r = h.docxEl?.getBoundingClientRect?.();
        if (r && r.top <= topEdge) activeLine = h.line;
        else if (r && r.top > topEdge) break;
      }
      window.Outline?.followCursor?.(activeLine);
    });
  };
  if (wrap._docxCleanup) wrap._docxCleanup();
  wrap.addEventListener('wheel', onWheel, { passive: false });
  wrap.addEventListener('keydown', onKeydown);
  wrap.addEventListener('scroll', onScroll, { passive: true });

  let ro = null;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(() => {
      if (!wrap.isConnected) { ro?.disconnect(); return; }
      if (zoomPref.mode === 'fit') applyZoom(computeFitScale(), { mode: 'fit', persist: false });
    });
    ro.observe(wrap);
  }

  wrap._docxCleanup = () => {
    if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
    wrap.removeEventListener('wheel', onWheel);
    wrap.removeEventListener('keydown', onKeydown);
    wrap.removeEventListener('scroll', onScroll);
    ro?.disconnect();
  };
}

MI.registerRenderer(['docx'], ({ path, name, buffer }) => {
  const { wrap, status } = officeShell('docx');
  wrap.tabIndex = -1;
  wrap.dataset.docxPath = path || '';
  const run = async () => {
    await Promise.resolve();
    status.className = 'office-status';
    status.textContent = '正在解析文档…';
    try {
      const buf = buffer || await officeLoad(path);
      if (window.VendorLoader) await VendorLoader.load('docx');
      if (!window.docxPreview) throw new Error('docx 渲染库未加载');
      wrap._docxCleanup?.();
      wrap.querySelector('.docx-toolbar')?.remove();
      const stale = wrap.querySelector('.docx-body');
      if (stale) stale.remove(); // 重试时清掉旧内容
      const body = document.createElement('div');
      body.className = 'docx-body';
      wrap.appendChild(body);
      await MI.perf('office.docx ' + name, () => window.docxPreview.renderAsync(buf, body, null, {
        className: 'docx',
        inWrapper: true,
        breakPages: true,
        ignoreLastRenderedPageBreak: true,
        useBase64URL: true,
      }), 500);
      status.remove();
      const meta = polishDocxDom(body, name);
      mountDocxToolbar(wrap, body, meta);
      if (window.Outline?.refresh && window.Viewer?.activeTab?.path === path) {
        window.Outline.refresh(window.Viewer.activeTab);
      }
      return {ok:true};
    } catch (e) {
      MI.logErr('office.docx', e);
      if (status.isConnected) officeFail(status, String((e && e.message) || e), run);
      return {ok:false,error:String(e?.message||e)};
    }
  };
  wrap.previewReady=run();
  return wrap;
});

// Excel（.xlsx）：SheetJS 解析 → sheet 标签条切换 + 只读表格
MI.registerRenderer(['xlsx'], ({ path, name, buffer }) => {
  const { wrap, status } = officeShell('xlsx');
  const run = async () => {
    await Promise.resolve();
    status.className = 'office-status';
    status.textContent = '正在解析表格…（大文件可能需要数秒）';
    try {
      const buf = buffer || await officeLoad(path);
      if (window.VendorLoader) await VendorLoader.load('xlsx');
      if (!window.XLSX) throw new Error('xlsx 渲染库未加载');
      const book = await MI.perf('office.xlsx.parse ' + name,
        () => window.XLSX.read(buf, { type: 'array' }), 500);
      wrap.querySelectorAll('.sheet-tabs, .sheet-pane').forEach((el) => el.remove());
      if (!book.SheetNames || !book.SheetNames.length) throw new Error('工作簿中没有工作表');
      const tabs = document.createElement('div');
      tabs.className = 'sheet-tabs';
      const pane = document.createElement('div');
      pane.className = 'sheet-pane';
      const show = (i) => {
        [...tabs.children].forEach((b, j) => b.classList.toggle('active', i === j));
        // sheet_to_html 返回完整 HTML 文档串，截取 <table> 片段注入
        const html = String(window.XLSX.utils.sheet_to_html(book.Sheets[book.SheetNames[i]]) || '');
        const s = html.indexOf('<table'), e = html.lastIndexOf('</table>');
        pane.innerHTML = s >= 0 && e > s ? html.slice(s, e + 8) : '';
        const tb = pane.querySelector('table');
        if (tb) tb.className = 'sheet-table';
      };
      book.SheetNames.forEach((n, i) => {
        const b = document.createElement('button');
        b.className = 'sheet-tab';
        b.textContent = n;
        b.title = n;
        b.onclick = () => show(i);
        tabs.appendChild(b);
      });
      wrap.append(tabs, pane);
      show(0);
      status.remove();
      return {ok:true};
    } catch (e) {
      MI.logErr('office.xlsx', e);
      if (status.isConnected) officeFail(status, String((e && e.message) || e), run);
      return {ok:false,error:String(e?.message||e)};
    }
  };
  wrap.previewReady=run();
  return wrap;
});

// PowerPoint（.pptx）：pptx-preview 渲染（幻灯片纵向排列）
// 宽度按容器自适应初始化一次；窗口后续缩放靠横向滚动兜底
MI.registerRenderer(['pptx'], ({ path, name, buffer }) => {
  const { wrap, status } = officeShell('pptx');
  const run = async () => {
    await Promise.resolve();
    status.className = 'office-status';
    status.textContent = '正在解析幻灯片…（大文件可能需要数秒）';
    try {
      const buf = buffer || await officeLoad(path);
      if (window.VendorLoader) await VendorLoader.load('pptx');
      if (!window.pptxPreview) throw new Error('pptx 渲染库未加载');
      const stale = wrap.querySelector('.pptx-body');
      if (stale) stale.remove();
      const body = document.createElement('div');
      body.className = 'pptx-body';
      wrap.appendChild(body);
      // 异步 IPC 往返后节点已插入 DOM，clientWidth 可靠
      const w = Math.max(Math.min((wrap.clientWidth || 960) - 48, 1280) || 960, 320);
      await MI.perf('office.pptx ' + name, async () => {
        const previewer = window.pptxPreview.init(body, { width: w, height: Math.round(w * 9 / 16) });
        await previewer.preview(buf);
      }, 500);
      status.remove();
      return {ok:true};
    } catch (e) {
      MI.logErr('office.pptx', e);
      if (status.isConnected) officeFail(status, String((e && e.message) || e), run);
      return {ok:false,error:String(e?.message||e)};
    }
  };
  wrap.previewReady=run();
  return wrap;
});

// ---------- 加载用户插件（支持热重载去重）----------
let builtinCount = 0; // 内置渲染器数量（用户插件重载时截断用）
MI.loadPlugins = async function () {
  try {
    if (!builtinCount) builtinCount = MI.renderers.length; // 首次记录内置数量
    else MI.renderers.length = builtinCount; // 重载：丢弃旧的用户插件注册
    const list = await window.myIDE.plugins.loadAll();
    for (const p of list) {
      try {
        new Function('api', '"use strict";\n' + p.code)(MI);
        console.log('[plugin] loaded:', p.name);
      } catch (e) {
        console.error('[plugin] failed:', p.name, e);
        MI.toast('插件加载失败: ' + p.name + ' — ' + String(e.message || e), 'err');
      }
    }
  } catch (e) {
    console.error('[plugin] loadAll failed:', e);
  }
};

// ---------- 工具 ----------
MI.toast = function (msg, type, opts) {
  const wrap = document.getElementById('toast-wrap');
  const text = String(msg ?? '').trim();
  if (!wrap || !text) return;
  const isError = type === 'err';
  const hasAction = !!(opts && opts.actionLabel && typeof opts.onAction === 'function');
  if (isError && !hasAction && Array.from(wrap.children).some(item => item.classList.contains('err') && item.textContent === text)) return;
  const t = document.createElement('div');
  t.className = 'toast' + (type ? ' ' + type : '') + (hasAction ? ' has-action' : '');
  t.setAttribute('role', isError ? 'alert' : 'status');
  if (hasAction) {
    const body = document.createElement('span');
    body.className = 'toast-msg';
    body.textContent = text;
    const act = document.createElement('button');
    act.type = 'button';
    act.className = 'toast-action';
    act.textContent = opts.actionLabel;
    act.onclick = (e) => {
      e.stopPropagation();
      t.remove();
      opts.onAction();
    };
    t.append(body, act);
  } else {
    t.textContent = text;
  }
  // 原生对话框位于顶层，浮层通知也要进顶层才能保持同一位置。
  if (wrap.showPopover && document.querySelector('dialog[open]') && !wrap.matches(':popover-open')) {
    wrap.setAttribute('popover', 'manual');
    try { wrap.showPopover(); } catch { wrap.removeAttribute('popover'); }
  }
  wrap.appendChild(t);
  while (wrap.childElementCount > 5) wrap.firstChild.remove();
  const duration = hasAction ? 7200 : (isError ? 4800 : 2200);
  const exitDelay = document.body?.classList?.contains('motion-off') ? 20 : 260;
  setTimeout(() => { t.classList.add('toast-out'); }, duration);
  setTimeout(() => {
    t.remove();
    if (!wrap.childElementCount && wrap.hasAttribute('popover')) {
      try { wrap.hidePopover(); } catch {}
      wrap.removeAttribute('popover');
    }
  }, duration + exitDelay);
  return t;
};

MI.copyText = function (text) {
  return window.myIDE.clip.copy(text);
};

MI.activeRoot = null; // 当前项目根目录（app.js 维护）
