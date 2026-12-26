// theme.js —— 主题切换（内置 + 用户自定义主题增删）+ UI 动态调色 + 背景图，最先加载避免闪烁
const Theme = (() => {
  const KEY = 'myide-theme';
  const A_KEY = 'myide-accent';        // 旧版单独强调色键（首次加载迁移后删除）
  const C_KEY = 'myide-custom-theme';  // 当前覆盖层颜色 JSON（用户主题激活时含其配色）
  const UT_KEY = 'myide-user-themes';  // 用户自定义主题列表 [{id, name, base, colors}]
  const STYLE_LEVEL_KEY = 'myide-style-level';
  const STYLE_LEVELS = [
    { id: 'l1', label: 'L1 轻壳', desc: '专注护眼' },
    { id: 'l2', label: 'L2 平衡', desc: '质感控件' },
    { id: 'l3', label: 'L3 沉浸', desc: '全幅氛围' },
  ];
  const STYLE_LEVEL_IDS = STYLE_LEVELS.map((item) => item.id);
  const DEFAULT_STYLE_LEVEL = 'l2';
  // 内置 3 套经典工作台主题 + 11 大视觉风格共 27 套子主题（合计 30 套）；未知主题回退 Codex
  const DEFAULT = 'codex';
  const ORDER = [
    'codex', 'antigravity', 'daylight',
    'construct-red', 'construct-bauhaus', 'construct-iron',
    'impress-sunrise',
    'pixel-parchment', 'pixel-arcade',
    'pop-lichtenstein', 'pop-warhol', 'pop-noir',
    'atom-phosphor',
    'cyber-nightcity', 'cyber-ghost', 'cyber-2049',
    'tactical-light', 'tactical-dark', 'tactical-arctic',
    'arcana-dark', 'arcana-light',
    'sora-day', 'sora-dusk', 'sora-night',
    'phantom-dark', 'phantom-light',
    'y2k-miku', 'y2k-sakura',
    'washi-light', 'washi-dark',
  ];
  const NAMES = {
    codex: 'Codex',
    antigravity: '反重力深色',
    daylight: '日间浅色',
    'construct-red': '构成 · 先锋红黑',
    'construct-bauhaus': '构成 · 包豪斯原色',
    'construct-iron': '构成 · 工业铁黑',
    'impress-sunrise': '印象 · 日出印象',
    'pixel-parchment': '像素 · RPG暖羊皮',
    'pixel-arcade': '像素 · 街机霓虹夜',
    'pop-lichtenstein': '波普 · 利希滕斯坦',
    'pop-warhol': '波普 · 沃霍尔丝网',
    'pop-noir': '波普 · 暗夜霓虹',
    'atom-phosphor': '原子 · 阴极荧光',
    'cyber-nightcity': '赛博 · 夜之城电光黄',
    'cyber-ghost': '赛博 · 攻壳光学青',
    'cyber-2049': '赛博 · 2049全息橘',
    'tactical-light': '战术 · 冷白机能',
    'tactical-dark': '战术 · 暗影终端',
    'tactical-arctic': '战术 · 极地蓝灰',
    'arcana-dark': '星穹 · 星海深靛',
    'arcana-light': '星穹 · 象牙星图',
    'sora-day': '晴空 · 晴空水蓝',
    'sora-dusk': '晴空 · 暮色樱粉',
    'sora-night': '晴空 · 星夜物语',
    'phantom-dark': '魅影 · 魅影红黑',
    'phantom-light': '魅影 · 涂鸦潮白',
    'y2k-miku': '千禧 · 初音葱绿',
    'y2k-sakura': '千禧 · 樱粉甜心',
    'washi-light': '和风 · 宣纸朱砂',
    'washi-dark': '和风 · 绀青墨夜',
  };
  const CLS = Object.fromEntries(ORDER.map((id) => [id, 'theme-' + id]));
  const STYLE_CLS = {
    'construct-red': 'style-construct', 'construct-bauhaus': 'style-construct', 'construct-iron': 'style-construct',
    'impress-sunrise': 'style-impress',
    'pixel-parchment': 'style-pixel', 'pixel-arcade': 'style-pixel',
    'pop-lichtenstein': 'style-pop', 'pop-warhol': 'style-pop', 'pop-noir': 'style-pop',
    'atom-phosphor': 'style-atom',
    'cyber-nightcity': 'style-cyber', 'cyber-ghost': 'style-cyber', 'cyber-2049': 'style-cyber',
    'tactical-light': 'style-tactical', 'tactical-dark': 'style-tactical', 'tactical-arctic': 'style-tactical',
    'arcana-dark': 'style-arcana', 'arcana-light': 'style-arcana',
    'sora-day': 'style-sora', 'sora-dusk': 'style-sora', 'sora-night': 'style-sora',
    'phantom-dark': 'style-phantom', 'phantom-light': 'style-phantom',
    'y2k-miku': 'style-y2k', 'y2k-sakura': 'style-y2k',
    'washi-light': 'style-washi', 'washi-dark': 'style-washi',
  };
  const GROUPS = [
    { id: 'builtin', label: '默认内置', ids: ['codex', 'antigravity', 'daylight'] },
    { id: 'construct', label: '构成主义', ids: ['construct-red', 'construct-bauhaus', 'construct-iron'] },
    { id: 'impress', label: '印象派', ids: ['impress-sunrise'] },
    { id: 'pixel', label: '复古像素', ids: ['pixel-parchment', 'pixel-arcade'] },
    { id: 'pop', label: '波普艺术', ids: ['pop-lichtenstein', 'pop-warhol', 'pop-noir'] },
    { id: 'atom', label: '原子朋克', ids: ['atom-phosphor'] },
    { id: 'cyber', label: '赛博朋克', ids: ['cyber-nightcity', 'cyber-ghost', 'cyber-2049'] },
    { id: 'tactical', label: '战术机能', ids: ['tactical-light', 'tactical-dark', 'tactical-arctic'] },
    { id: 'arcana', label: '星穹魔导', ids: ['arcana-dark', 'arcana-light'] },
    { id: 'sora', label: '晴空物语', ids: ['sora-day', 'sora-dusk', 'sora-night'] },
    { id: 'phantom', label: '魅影剧场', ids: ['phantom-dark', 'phantom-light'] },
    { id: 'y2k', label: '千禧电子萌', ids: ['y2k-miku', 'y2k-sakura'] },
    { id: 'washi', label: '和风纸墨', ids: ['washi-light', 'washi-dark'] },
  ];
  const LIGHT = [
    'daylight',
    'construct-red', 'construct-bauhaus',
    'impress-sunrise',
    'pixel-parchment',
    'pop-lichtenstein', 'pop-warhol',
    'tactical-light', 'tactical-arctic',
    'arcana-light',
    'sora-day', 'sora-dusk',
    'phantom-light',
    'y2k-miku', 'y2k-sakura',
    'washi-light',
  ];
  const isLightBase = (b) => LIGHT.includes(b);

  // UI 可动态调整的变量（字段名 → CSS 变量 + 分组）
  // 注意：主题变量定义在 body.theme-* 选择器上，覆盖层必须写 body inline style 才能赢过它
  const FIELDS = {
    accent:     { css: '--accent',      label: '强调色（按钮/链接/光标）', group: '基础配色' },
    // 铺满强调色的控件上的字色。深色主题的强调色是亮的，必须配深字；
    // 不给这一项的话，用户把强调色调亮后按钮上的白字就糊了（只能改代码）。
    onAccent:   { css: '--on-accent',   label: '强调色上的文字',           group: '基础配色' },
    green:      { css: '--green',       label: '成功 / 新增',              group: '基础配色' },
    red:        { css: '--red',         label: '危险 / 删除',              group: '基础配色' },
    bg:         { css: '--bg',          label: '编辑区背景',               group: '背景' },
    bgPanel:    { css: '--bg-panel',    label: '侧边栏背景',               group: '背景' },
    bgHover:    { css: '--bg-hover',    label: '悬停背景',                 group: '背景' },
    bgSelected: { css: '--bg-selected', label: '选中背景',                 group: '背景' },
    bgInput:    { css: '--bg-input',    label: '输入框背景',               group: '背景' },
    panelStrong:{ css: '--panel-strong',label: '弹窗背景',                 group: '背景' },
    text:       { css: '--text',        label: '正文文字',                 group: '文字' },
    textBright: { css: '--text-bright', label: '标题亮文字',               group: '文字' },
    textDim:    { css: '--text-dim',    label: '弱化文字（状态栏/提示）',  group: '文字' },
    editorText: { css: '--editor-text', label: '编辑器正文',               group: '文字' },
    codeText:   { css: '--code-text',   label: '行内代码文字',             group: '文字' },
    mdHeading:  { css: '--md-heading',  label: 'Markdown 标题',             group: '文字' },
    border:     { css: '--border',      label: '边框线',                   group: '边框 / 控件' },
    borderMid:  { css: '--border-mid',  label: '中边框（滚动条/分隔线）',  group: '边框 / 控件' },
    btnBorder:  { css: '--btn-border',  label: '按钮边框',                 group: '边框 / 控件' },
  };

  let activeId = DEFAULT; // 'codex' | 'antigravity' | 'user:<id>'
  let styleLevel = DEFAULT_STYLE_LEVEL;
  const changeListeners = new Set();
  const isUserId = (t) => typeof t === 'string' && t.indexOf('user:') === 0;
  const normalizeStyleLevel = (lv) => (STYLE_LEVEL_IDS.includes(lv) ? lv : DEFAULT_STYLE_LEVEL);

  function readStoredStyleLevel() {
    try {
      return normalizeStyleLevel(localStorage.getItem(STYLE_LEVEL_KEY));
    } catch {
      return DEFAULT_STYLE_LEVEL;
    }
  }

  function currentStyleClass(id = activeId) {
    return STYLE_CLS[baseOf(id)] || '';
  }

  let freezeToken = 0, freezeRaf1 = 0, freezeRaf2 = 0, freezeTimer = 0;
  function freezeTransitionsDuring(fn) {
    const token = ++freezeToken;
    const clearTimers = () => {
      try { if (freezeRaf1 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(freezeRaf1); } catch {}
      try { if (freezeRaf2 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(freezeRaf2); } catch {}
      try { if (freezeTimer) clearTimeout(freezeTimer); } catch {}
      freezeRaf1 = freezeRaf2 = freezeTimer = 0;
    };
    clearTimers();
    const root = document.documentElement;
    root?.classList?.add('theme-switching');
    const release = () => {
      clearTimers();
      if (token === freezeToken) root?.classList?.remove('theme-switching');
    };
    try {
      return fn();
    } finally {
      if (typeof requestAnimationFrame === 'function') {
        // 两帧后再解除冻结：等 body class / inline 变量一起生效并完成首次样式计算，避免过渡从旧色开始补间。
        freezeRaf1 = requestAnimationFrame(() => {
          freezeRaf1 = 0;
          freezeRaf2 = requestAnimationFrame(() => { freezeRaf2 = 0; release(); });
        });
        // 隐藏窗口会暂停 rAF，若没有兜底定时器会让 html.theme-switching 永久残留。
        freezeTimer = setTimeout(() => { freezeTimer = 0; release(); }, 120);
      } else {
        freezeTimer = setTimeout(() => { freezeTimer = 0; release(); }, 0);
      }
    }
  }

  function syncStyleLevelBody() {
    const body = document.body;
    if (!body) return;
    body.classList.remove('style-level-l1', 'style-level-l2', 'style-level-l3');
    body.classList.add('style-level-' + styleLevel);
    body.dataset.styleLevel = styleLevel;
  }

  function syncStyleLevelControls() {
    const meta = STYLE_LEVELS.find((item) => item.id === styleLevel) || STYLE_LEVELS[1];
    document.querySelectorAll('#theme-menu .theme-level-btn[data-style-level]').forEach((btn) => {
      const active = btn.dataset.styleLevel === styleLevel;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const setGroup = document.getElementById('set-style-level-group');
    if (setGroup) {
      const note = setGroup.querySelector('#set-style-level-note');
      if (note) note.textContent = `${meta.label} · ${meta.desc}`;
      setGroup.querySelectorAll('.set-style-level-opt[data-style-level]').forEach((btn) => {
        const active = btn.dataset.styleLevel === styleLevel;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-checked', active ? 'true' : 'false');
      });
    }
  }

  function notifyChange(type) {
    const base = baseOf(activeId);
    const styleClass = STYLE_CLS[base] || '';
    const detail = { type, level: styleLevel, theme: activeId, base, styleClass };
    for (const fn of [...changeListeners]) {
      try { fn(detail); } catch {}
    }
    try {
      if (type === 'style-level') {
        window.dispatchEvent(new CustomEvent('myide:style-level-change', { detail }));
      } else {
        window.dispatchEvent(new CustomEvent('myide:theme-change', { detail }));
      }
    } catch {}
    try { window.ThemeBus?.notifyTheme?.(); } catch {}
  }

  function onChange(fn) {
    if (typeof fn !== 'function') return () => {};
    changeListeners.add(fn);
    return () => changeListeners.delete(fn);
  }

  function getStyleLevel() {
    return styleLevel;
  }

  function setStyleLevel(level) {
    const next = normalizeStyleLevel(level);
    styleLevel = next;
    try { localStorage.setItem(STYLE_LEVEL_KEY, next); } catch {}
    freezeTransitionsDuring(() => {
      syncStyleLevelBody();
      syncStyleLevelControls();
    });
    notifyChange('style-level');
    return styleLevel;
  }

  // ---------- 用户自定义主题存储 ----------
  function userThemes() {
    try { return JSON.parse(localStorage.getItem(UT_KEY) || '[]') || []; } catch { return []; }
  }
  function saveUserThemes(list) {
    try { localStorage.setItem(UT_KEY, JSON.stringify(list)); } catch {}
  }
  function findUser(id) {
    return userThemes().find((t) => t && t.id === id) || null;
  }
  function baseOf(t) {
    if (!isUserId(t)) return ORDER.includes(t) ? t : DEFAULT;
    const ut = findUser(t.slice(5));
    return ut && ORDER.includes(ut.base) ? ut.base : DEFAULT;
  }
  const FAMILY_CSS = {
    'style-construct': 'themes/family-geometric.css',
    'style-pixel': 'themes/family-geometric.css',
    'style-pop': 'themes/family-geometric.css',
    'style-impress': 'themes/family-artistic.css',
    'style-washi': 'themes/family-artistic.css',
    'style-atom': 'themes/family-scifi.css',
    'style-cyber': 'themes/family-scifi.css',
    'style-tactical': 'themes/family-scifi.css',
    'style-sora': 'themes/family-anime-bright.css',
    'style-y2k': 'themes/family-anime-bright.css',
    'style-arcana': 'themes/family-anime-edge.css',
    'style-phantom': 'themes/family-anime-edge.css',
  };
  function syncFamilyStylesheet(styleClass) {
    if (typeof document === 'undefined' || !document.head) return;
    const targetHref = (styleClass && FAMILY_CSS[styleClass]) || null;
    const links = document.head.querySelectorAll('link[data-theme-family], link[rel="stylesheet"][href^="themes/family-"]');
    let found = false;
    for (const link of links) {
      const href = link.dataset.themeFamily || link.getAttribute('href') || '';
      const active = !!targetHref && href === targetHref;
      if (link.disabled === active) link.disabled = !active;
      if (active) found = true;
    }
    if (!targetHref || found) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = targetHref;
    link.disabled = false;
    link.dataset.themeFamily = targetHref;
    const baseAnchor = document.head.querySelector('link[rel="stylesheet"][href="themes/base-controls.css"]');
    const petAnchor = document.head.querySelector('link[rel="stylesheet"][href="pet.css"]');
    if (baseAnchor && baseAnchor.parentNode === document.head) {
      document.head.insertBefore(link, baseAnchor.nextSibling);
    } else if (petAnchor && petAnchor.parentNode === document.head) {
      document.head.insertBefore(link, petAnchor);
    } else {
      document.head.appendChild(link);
    }
  }
  function applyBase(b) {
    const resolved = ORDER.includes(b) ? b : DEFAULT;
    const kept = [...document.body.classList].filter(
      (c) => !c.startsWith('theme-') && !c.startsWith('style-') && c !== 'has-visual-style'
    );
    if (CLS[resolved]) kept.push(CLS[resolved]);
    const styleCls = STYLE_CLS[resolved] || null;
    syncFamilyStylesheet(styleCls);
    if (styleCls) {
      kept.push(styleCls);
      kept.push('has-visual-style');
    }
    if (isLightBase(resolved)) kept.push('theme-light-family');
    kept.push('style-level-' + styleLevel);
    const nextClass = kept.join(' ');
    if (document.body.className !== nextClass) document.body.className = nextClass;
    document.body.dataset.styleLevel = styleLevel;
  }

  // ---------- 覆盖层（当前生效的自定义颜色） ----------
  function loadCustom() {
    let c = {};
    try { c = JSON.parse(localStorage.getItem(C_KEY) || '{}') || {}; } catch {}
    // 旧版 myide-accent 一次性迁移（迁移后删旧键，避免清空覆盖层时旧值复活）
    try {
      const old = localStorage.getItem(A_KEY);
      if (old) { if (!c.accent) c.accent = old; localStorage.removeItem(A_KEY); }
    } catch {}
    return c;
  }
  function saveCustom(c) {
    try {
      const next = JSON.stringify(c || {});
      const prev = localStorage.getItem(C_KEY);
      // 内置主题互切每次都写相同 '{}' 也会触发 storage 事件与重读，先比较避免无效写入。
      if (next === prev || (next === '{}' && (prev == null || prev === '{}'))) return;
      localStorage.setItem(C_KEY, next);
    } catch {}
  }
  // 应用：有值写变量，无值移除（恢复当前预设主题默认）
  // 必须写 body inline style：主题变量定义在 body.theme-* 选择器上，
  // 写 documentElement 会被 body 自身定义覆盖（light/pink/crimson 下调色无效的根因）
  function applyCustom() {
    const c = loadCustom();
    const host = document.body;
    let changed = false;
    for (const k in FIELDS) {
      const v = c[k];
      const css = FIELDS[k].css;
      const valid = typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v);
      const target = valid ? v : '';
      // 先读现有 inline 值再写：内置主题互切时自定义覆盖层通常为空，逐项 removeProperty 也是无谓的样式失效。
      const current = host.style.getPropertyValue(css).trim();
      if (valid) {
        if (current !== target) {
          host.style.setProperty(css, target);
          changed = true;
        }
      } else if (current !== '') {
        host.style.removeProperty(css);
        changed = true;
      }
    }
    if (changed) {
      try { window.ThemeBus?.notifyTheme?.(); } catch {}
    }
  }
  // 设置单项（color 为空 = 该项恢复预设）
  function pick(field, color) {
    if (!FIELDS[field]) return;
    const c = loadCustom();
    if (color) c[field] = color;
    else delete c[field];
    saveCustom(c);
    applyCustom();
  }
  // 清空全部自定义，恢复预设主题
  function clearCustom() {
    try { localStorage.removeItem(C_KEY); localStorage.removeItem(A_KEY); } catch {}
    applyCustom();
  }
  function getCustom() {
    const c = loadCustom();
    const out = {};
    for (const k in FIELDS) out[k] = typeof c[k] === 'string' ? c[k] : '';
    return out;
  }
  function getFields() { return FIELDS; }

  // ---------- 主题切换 ----------
  // set：内置主题 → 恢复其默认配色（清空覆盖层）；用户主题 → 载入其配色快照
  function set(t) {
    return freezeTransitionsDuring(() => {
      const prevLight = isLight();
      let nextId;
      if (isUserId(t)) {
        const ut = findUser(t.slice(5));
        if (ut) {
          activeId = 'user:' + ut.id;
          applyBase(ut && ORDER.includes(ut.base) ? ut.base : DEFAULT);
          saveCustom(ut.colors || {});
          try { localStorage.setItem(KEY, activeId); } catch {}
          applyCustom();
          nextId = activeId;
        } else {
          t = DEFAULT; // 主题已被删除 → 回退默认主题
        }
      }
      if (!nextId) {
        const b = ORDER.includes(t) ? t : DEFAULT;
        activeId = b;
        applyBase(b);
        saveCustom({});
        try { localStorage.setItem(KEY, b); } catch {}
        applyCustom();
        nextId = b;
      }
      const nextLight = isLight();
      if (prevLight !== nextLight) {
        try { window.BrowserPanel?.syncThemeColorScheme?.({ prevLight, nextLight }); } catch {}
      }
      notifyChange('theme');
      return nextId;
    });
  }
  function current() { return activeId; }
  // 当前主题是否为浅色族。mermaid 图主题、原生控件配色都按这个分支走 ——
  // 不要再各自写 classList.contains('theme-light')，那样新加的浅色主题会被当成深色。
  function isLight() { return document.body.classList.contains('theme-light-family'); }
  function name(t) {
    if (isUserId(t)) { const ut = findUser(t.slice(5)); return ut ? ut.name : '自定义'; }
    return NAMES[t] || t;
  }
  function toggle() {
    return set(ORDER[(ORDER.indexOf(baseOf(activeId)) + 1) % ORDER.length]);
  }

  // ---------- 用户主题增删 ----------
  // 保存当前配色为新主题：快照 base + 覆盖层颜色
  function addUserTheme(themeName) {
    const list = userThemes();
    const id = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const cur = getCustom();
    const colors = {};
    for (const k in FIELDS) if (cur[k]) colors[k] = cur[k];
    list.push({ id, name: String(themeName || '自定义主题').slice(0, 30), base: baseOf(activeId), colors });
    saveUserThemes(list);
    return id;
  }
  function removeUserTheme(id) {
    const ut = findUser(id);
    saveUserThemes(userThemes().filter((t) => t && t.id !== id));
    // 删的是当前主题 → 回退到它的 base
    if (activeId === 'user:' + id) set(ut && ORDER.includes(ut.base) ? ut.base : DEFAULT);
  }
  function getUserThemes() { return userThemes().filter((t) => t && t.id); }

  function choices() {
    return [
      ...ORDER.map(id => ({ id, name: name(id), base: id })),
      ...getUserThemes().map(theme => ({
        id: 'user:' + theme.id, name: theme.name || '自定义主题',
        base: ORDER.includes(theme.base) ? theme.base : DEFAULT,
        userId: theme.id, colors: theme.colors,
      })),
    ];
  }
  function makeSwatch(choice) {
    const swatch = document.createElement('span');
    swatch.className = 'set-theme-swatch';
    swatch.dataset.themeBase = choice.base;
    swatch.setAttribute('aria-hidden','true');
    for (const [property, color] of [['--swatch-bg', choice.colors?.bgPanel || choice.colors?.bg], ['--swatch-accent', choice.colors?.accent]]) {
      if (typeof color === 'string' && /^#[0-9a-f]{3,8}$/i.test(color)) swatch.style.setProperty(property, color);
    }
    return swatch;
  }
  function initPicker(trigger) {
    const menu = document.createElement('div');
    menu.id = 'theme-menu';
    menu.hidden = true;
    menu.setAttribute('role','menu');
    menu.setAttribute('aria-label','选择主题');
    document.body.appendChild(menu);
    const close = (restoreFocus = false) => {
      if (menu.hidden) return;
      menu.hidden = true;
      trigger.setAttribute('aria-expanded','false');
      if (restoreFocus) trigger.focus({preventScroll:true});
    };
    const open = () => {
      const all = choices();
      const byId = new Map(all.map(c => [c.id, c]));
      const nodes = [];
      const buttons = [];
      // 顶部紧凑风格浓度三段切控（L1 轻壳 | L2 平衡 | L3 沉浸），点击实时预览不关菜单
      const levelWrap = document.createElement('div');
      levelWrap.className = 'theme-level-bar';
      levelWrap.setAttribute('role', 'group');
      levelWrap.setAttribute('aria-label', '风格浓度');
      for (const lv of STYLE_LEVELS) {
        const lbtn = document.createElement('button');
        const active = lv.id === styleLevel;
        lbtn.type = 'button';
        lbtn.className = 'theme-level-btn' + (active ? ' active' : '');
        lbtn.dataset.styleLevel = lv.id;
        lbtn.setAttribute('aria-pressed', active ? 'true' : 'false');
        lbtn.title = `${lv.label}：${lv.desc}`;
        lbtn.textContent = lv.label;
        lbtn.onclick = (ev) => {
          ev.stopPropagation();
          setStyleLevel(lv.id);
        };
        levelWrap.appendChild(lbtn);
      }
      nodes.push(levelWrap);
      const makeBtn = choice => {
        const item = document.createElement('button');
        item.type = 'button'; item.dataset.theme = choice.id; item.tabIndex = -1;
        item.setAttribute('role','menuitemradio');
        item.setAttribute('aria-checked',String(choice.id === current()));
        const label = document.createElement('span');
        label.className = 'theme-menu-name'; label.textContent = choice.name; item.title = choice.name;
        item.append(makeSwatch(choice), label);
        item.onclick = () => {
          const changed = choice.id !== current();
          const applyChoice = () => {
            close(false);
            if (changed) set(choice.id);
            if (trigger.isConnected) trigger.focus({ preventScroll: true });
          };
          if (typeof window.BrowserPanel?.batchUiUpdate === 'function') {
            window.BrowserPanel.batchUiUpdate(applyChoice);
          } else {
            applyChoice();
          }
        };
        buttons.push(item);
        return item;
      };
      const addGroup = (labelText, items) => {
        if (!items.length) return;
        const hd = document.createElement('div');
        hd.className = 'theme-menu-group';
        hd.setAttribute('role', 'presentation');
        hd.textContent = labelText;
        nodes.push(hd, ...items.map(makeBtn));
      };
      for (const grp of GROUPS) {
        addGroup(grp.label, grp.ids.map(id => byId.get(id)).filter(Boolean));
      }
      addGroup('自定义主题', all.filter(c => !!c.userId));
      // 先完成内容与几何定位，再一次性解除 hidden 显示，避免菜单先在旧位置闪现再跳位
      menu.hidden = true;
      menu.replaceChildren(...nodes);
      const bounds = trigger.getBoundingClientRect();
      const menuW = Math.min(238, Math.max(160, window.innerWidth - 16));
      const maxH = Math.min(480, Math.max(180, window.innerHeight - 54));
      menu.style.top = Math.max(8, Math.min(bounds.bottom + 6, Math.max(8, window.innerHeight - maxH - 8))) + 'px';
      const defaultRight = Math.max(8, window.innerWidth - bounds.right);
      const defaultLeft = window.innerWidth - defaultRight - menuW;
      const bv = document.getElementById('browser-view');
      const bp = document.getElementById('browser-panel');
      const vr = (bv && bp && !bp.classList.contains('hidden') && !bv.classList.contains('hidden'))
        ? bv.getBoundingClientRect()
        : null;
      const overlapsDefault = !!(vr && vr.width > 0 && vr.height > 0 && defaultLeft < vr.right && (window.innerWidth - defaultRight) > vr.left);
      if (overlapsDefault && (window.innerWidth - vr.right - 8 >= menuW)) {
        // 右侧面板空间足够时向右展开避开内置浏览器视口，打开主题菜单与切换主题均不摘除 WebContentsView
        const left = Math.min(window.innerWidth - menuW - 8, Math.max(bounds.left, vr.right + 4));
        menu.style.left = left + 'px';
        menu.style.right = 'auto';
      } else {
        menu.style.left = '';
        menu.style.right = defaultRight + 'px';
      }
      menu.hidden = false;
      trigger.setAttribute('aria-expanded','true');
      (buttons.find(item => item.dataset.theme === current()) || buttons[0])?.focus({ preventScroll: true });
    };
    trigger.onclick = () => { if (menu.hidden) open(); else close(true); };
    trigger.addEventListener('keydown', event => {
      if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation(); open();
    });
    menu.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
      if (event.key === 'Tab') { close(true); return; }
      if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const items = [...menu.querySelectorAll('button[role="menuitemradio"]')], index = items.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    });
    const dismissOutside = event => {
      if (!trigger.contains(event.target) && !menu.contains(event.target)) close();
    };
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    window.addEventListener('resize', () => close());
    window.addEventListener('blur', () => close());
  }
  // ---------- 兼容旧接口（强调色） ----------
  function setAccent(color) { pick('accent', color); }
  function getAccent() { return getCustom().accent; }

  function init() {
    styleLevel = readStoredStyleLevel();
    let t = null;
    try { t = localStorage.getItem(KEY); } catch {}
    if (isUserId(t) && findUser(t.slice(5))) {
      // 用户主题：恢复其 base；颜色保持 C_KEY 现值（可能含选中后的微调）
      activeId = t;
      applyBase(baseOf(t));
    } else {
      activeId = ORDER.includes(t) ? t : DEFAULT;
      applyBase(activeId);
    }
    syncStyleLevelBody();
    applyCustom();
    Bg.init();
  }
  return {
    toggle, set, current, name, init, isLight,
    setAccent, getAccent, pick, clearCustom, getCustom, getFields,
    addUserTheme, removeUserTheme, getUserThemes, choices, makeSwatch, initPicker,
    STYLE_LEVELS, getStyleLevel, setStyleLevel, onChange,
    // 供设置页 / 自检脚本枚举主题（别在别处再抄一份主题名，抄了就会漂）
    ORDER, NAMES, GROUPS, isLightBase,
  };
})();

// ---------- 背景图（外观设置：本地图片 + 透明度 + 显示方式/位置） ----------
const Bg = (() => {
  const P_KEY = 'myide-bg';        // 图片路径
  const O_KEY = 'myide-bg-opacity'; // 0.05 - 0.5
  const F_KEY = 'myide-bg-fit';    // cover 铺满 / contain 完整显示 / tile 平铺
  const POS_KEY = 'myide-bg-pos';  // 显示位置（center/top/bottom/left/right/九宫格）
  const FITS = ['cover', 'contain', 'tile'];
  const POS_LIST = ['center', 'top', 'bottom', 'left', 'right', 'top left', 'top right', 'bottom left', 'bottom right'];
  // 内置渐变背景（外观设置 → 默认背景；path 存 'grad:<key>'）
  const GRADIENTS = {
    dusk:    { name: '暮色', css: 'linear-gradient(135deg, #2b1e3f 0%, #1e2430 50%, #16324a 100%)' },
    ocean:   { name: '深海', css: 'linear-gradient(160deg, #0f2027 0%, #203a43 50%, #2c5364 100%)' },
    forest:  { name: '墨绿', css: 'linear-gradient(135deg, #10241c 0%, #1a3229 50%, #0e2a1f 100%)' },
    ember:   { name: '暖霞', css: 'linear-gradient(135deg, #3a2a24 0%, #2c2320 50%, #44322a 100%)' },
    galaxy:  { name: '星空', css: 'radial-gradient(ellipse at top, #1b2735 0%, #090a0f 100%)' },
    blossom: { name: '粉黛', css: 'linear-gradient(135deg, #3d2b35 0%, #2a2330 50%, #35263a 100%)' },
  };

  function apply() {
    let p = '';
    let op = 0.10; // 默认更淡：底图是氛围，不该和正文抢信息
    let fit = 'cover';
    let pos = 'center';
    try {
      p = localStorage.getItem(P_KEY) || '';
      op = parseFloat(localStorage.getItem(O_KEY) || '0.10') || 0.10;
      fit = localStorage.getItem(F_KEY) || 'cover';
      pos = localStorage.getItem(POS_KEY) || 'center';
    } catch {}
    if (!FITS.includes(fit)) fit = 'cover';
    if (!POS_LIST.includes(pos)) pos = 'center';
    const layer = document.getElementById('bg-layer');
    if (!layer) return;
    if (p) {
      if (p.startsWith('grad:')) {
        // 内置渐变：CSS 渐变直出，无显示方式/位置概念
        const g = GRADIENTS[p.slice(5)];
        layer.style.backgroundImage = g ? g.css : '';
        layer.style.backgroundSize = 'cover';
        layer.style.backgroundRepeat = 'no-repeat';
        layer.style.backgroundPosition = 'center';
      } else {
        layer.style.backgroundImage = 'url("file:///' + p.split('\\').join('/') + '")';
        // 显示方式：铺满 cover / 完整 contain / 平铺 repeat（原图大小）
        layer.style.backgroundSize = fit === 'tile' ? 'auto' : fit;
        layer.style.backgroundRepeat = fit === 'tile' ? 'repeat' : 'no-repeat';
        // 显示位置：九宫格（平铺模式下无意义，仅 cover 裁切时可见差异）
        layer.style.backgroundPosition = pos;
      }
      layer.style.opacity = String(Math.min(0.5, Math.max(0.05, op)));
      layer.style.display = 'block';
      document.body.classList.add('has-bg');
      // 同步透明度控件：状态栏右下角滑条 + 设置页滑条
      const op100 = Math.round(Math.min(0.5, Math.max(0.05, op)) * 100);
      const sb = document.getElementById('sb-bgop-range');
      if (sb) sb.value = String(op100);
      const sv = document.getElementById('bg-op-val');
      if (sv) sv.textContent = String(op100);
      const sr = document.getElementById('bg-op-range');
      if (sr) sr.value = String(op100);
    } else {
      layer.style.display = 'none';
      layer.style.backgroundImage = '';
      document.body.classList.remove('has-bg');
    }
  }
  function set(path) {
    try { path ? localStorage.setItem(P_KEY, path) : localStorage.removeItem(P_KEY); } catch {}
    apply();
  }
  function setOpacity(op) {
    try { localStorage.setItem(O_KEY, String(op)); } catch {}
    apply();
  }
  function setFit(fit) {
    if (!FITS.includes(fit)) return;
    try { localStorage.setItem(F_KEY, fit); } catch {}
    apply();
  }
  function setPos(pos) {
    if (!POS_LIST.includes(pos)) return;
    try { localStorage.setItem(POS_KEY, pos); } catch {}
    apply();
  }
  function get() {
    let p = '', op = 0.10, fit = 'cover', pos = 'center';
    try {
      p = localStorage.getItem(P_KEY) || '';
      op = parseFloat(localStorage.getItem(O_KEY) || '0.10') || 0.10;
      fit = localStorage.getItem(F_KEY) || 'cover';
      pos = localStorage.getItem(POS_KEY) || 'center';
    } catch {}
    if (!FITS.includes(fit)) fit = 'cover';
    if (!POS_LIST.includes(pos)) pos = 'center';
    return { path: p, opacity: op, fit, pos };
  }
  function init() {
    apply();
    // 状态栏右下角透明度滑条（设背景图后显示，随 has-bg 切换可见性）
    const sb = document.getElementById('sb-bgop-range');
    if (sb) sb.addEventListener('input', () => { setOpacity(parseInt(sb.value, 10) / 100); });
  }
  return { set, setOpacity, setFit, setPos, get, init };
})();
window.Theme = Theme;
window.Bg = Bg;
Theme.init(); // 立即应用，避免主题/背景闪烁
