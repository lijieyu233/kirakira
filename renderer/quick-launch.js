const QuickLaunch = (() => {
  const api = () => window.myIDE?.quickLaunch;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const q = id => document.getElementById(id);
  const copy = value => JSON.parse(JSON.stringify(value));
  const uid = () => 'q' + crypto.randomUUID().replace(/-/g, '');
  const typeNames = { app: '应用 / 快捷方式', file: '文件', folder: '文件夹', web: '网页' };
  const supportsOptions = (type, target) => type === 'app' && /\.(exe|com)$/i.test(target);
  const describe = e => e.target + (e.args?.length ? '\n参数：' + e.args.map(arg => JSON.stringify(arg)).join(' · ') : '') + (e.cwd ? '\n工作目录：' + e.cwd : '');
  const paths = { app: '<rect x="2" y="2" width="12" height="12" rx="2"/><path d="M2 6h12M6 6v8"/>',
    file: '<path d="M4 2h5l3 3v9H4zM9 2v3h3M6 8h4M6 11h4"/>',
    folder: '<path d="M2 4h4l2 2h6v7H2z"/>', web: '<circle cx="8" cy="8" r="6"/><ellipse cx="8" cy="8" rx="2.5" ry="6"/><path d="M2 8h12"/>' };
  const svg = type => '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">' + paths[type] + '</svg>';
  const BADGE_TONES = [
    { id: 'cyan', label: '青蓝' }, { id: 'amber', label: '琥珀' }, { id: 'orange', label: '暖橙' },
    { id: 'violet', label: '鸢尾紫' }, { id: 'rose', label: '玫红' }, { id: 'coral', label: '珊瑚' },
    { id: 'indigo', label: '靛蓝' }, { id: 'emerald', label: '翠绿' }, { id: 'sky', label: '天蓝' },
    { id: 'slate', label: '岩灰' },
  ];
  const BADGE_TONE_IDS = new Set(BADGE_TONES.map(t => t.id));
  const PRESET_ARTWORKS = [
    { id: 'compass', label: '导航门户', tone: 'cyan', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.2" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.65"/><path d="M15.4 8.6l-2 5.2-5.2 2 2-5.2z" fill="currentColor" fill-opacity="0.32" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>' },
    { id: 'bridge', label: '网关桥接', tone: 'indigo', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4.8" width="13" height="9.5" rx="2" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.6"/><rect x="12.5" y="10.2" width="8.5" height="9" rx="1.8" fill="currentColor" fill-opacity="0.34" stroke="currentColor" stroke-width="1.6"/><path d="M7.5 17.8h3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' },
    { id: 'avatar-ai', label: 'AI 数字人', tone: 'violet', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.8" r="3.8" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.65"/><path d="M5.2 19.2c.6-3.4 3.4-5.4 6.8-5.4s6.2 2 6.8 5.4" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/><path d="M18.2 4.2l.6 1.7 1.7.6-1.7.6-.6 1.7-.6-1.7-1.7-.6 1.7-.6z" fill="currentColor"/></svg>' },
    { id: 'terminal', label: '脚本终端', tone: 'amber', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.8" width="17" height="14.4" rx="2.5" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.65"/><path d="M7.6 9.4l3.2 2.8-3.2 2.8M12.6 15h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>' },
    { id: 'bolt', label: '跑批自动化', tone: 'indigo', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M13.2 2.8L5.4 13.2h5.9l-.9 8 8.2-10.6h-6z" fill="currentColor" fill-opacity="0.28" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/></svg>' },
    { id: 'rhythm', label: '音游节拍', tone: 'rose', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.2" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="4.8" stroke="currentColor" stroke-width="1.5" stroke-opacity="0.65"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/></svg>' },
    { id: 'video', label: '视频直播', tone: 'rose', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.2" y="5.5" width="17.6" height="13" rx="2.6" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.65"/><path d="M10.2 9.4l5.2 2.6-5.2 2.6z" fill="currentColor"/></svg>' },
    { id: 'git', label: '代码仓库', tone: 'sky', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="7" cy="6.5" r="2.4" fill="currentColor" fill-opacity="0.3" stroke="currentColor" stroke-width="1.6"/><circle cx="17" cy="9" r="2.4" fill="currentColor" fill-opacity="0.3" stroke="currentColor" stroke-width="1.6"/><circle cx="7" cy="17.5" r="2.4" fill="currentColor" fill-opacity="0.3" stroke="currentColor" stroke-width="1.6"/><path d="M7 8.9v6.2M17 11.4c0 3.2-3 3.6-7.6 5.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>' },
    { id: 'doc', label: '文档笔记', tone: 'emerald', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.5h8.2L18 7.3V19a1.8 1.8 0 0 1-1.8 1.8H6A1.8 1.8 0 0 1 4.2 19V5.3A1.8 1.8 0 0 1 6 3.5z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.65"/><path d="M8.2 11.5h7.6M8.2 15.2h5.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' },
    { id: 'chip', label: '硬件参数', tone: 'amber', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2.2" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.7"/><rect x="9.5" y="9.5" width="5" height="5" rx="1" fill="currentColor"/><path d="M9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' },
    { id: 'phone', label: '手机工具', tone: 'cyan', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="2.8" width="11" height="18.4" rx="2.6" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.7"/><rect x="8.8" y="6.2" width="6.4" height="9.2" rx="1" fill="currentColor" fill-opacity="0.28"/><circle cx="12" cy="18.1" r="1" fill="currentColor"/></svg>' },
    { id: 'voice', label: '语音音频', tone: 'emerald', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="9" width="2.6" height="6" rx="1.3" fill="currentColor" fill-opacity="0.6"/><rect x="8.2" y="5.5" width="2.6" height="13" rx="1.3" fill="currentColor"/><rect x="12.4" y="7.5" width="2.6" height="9" rx="1.3" fill="currentColor" fill-opacity="0.8"/><rect x="16.6" y="4.5" width="2.6" height="15" rx="1.3" fill="currentColor"/></svg>' },
    { id: 'canvas', label: '画板角色', tone: 'coral', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.6" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.6"/><path d="M7.5 14.5c2-2.6 3.8-4.5 5.2-2.8s2.4 1.6 3.8-1.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/><circle cx="8.5" cy="9" r="1.4" fill="currentColor"/></svg>' },
    { id: 'folder', label: '项目目录', tone: 'sky', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.2 6.8A2 2 0 0 1 5.2 4.8h4.2l1.8 2h7.6a2 2 0 0 1 2 2v8.4a2 2 0 0 1-2 2H5.2a2 2 0 0 1-2-2z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.65"/><path d="M3.2 9.8h17.6" stroke="currentColor" stroke-width="1.4" stroke-opacity="0.55"/></svg>' },
    { id: 'globe', label: '网页服务', tone: 'sky', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.2" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.65"/><ellipse cx="12" cy="12" rx="3.8" ry="8.2" stroke="currentColor" stroke-width="1.45" fill="none"/><path d="M4.2 12h15.6M5.8 8h12.4M5.8 16h12.4" stroke="currentColor" stroke-width="1.3" stroke-opacity="0.8"/></svg>' },
    { id: 'cube', label: '通用工具', tone: 'slate', svg: '<svg class="ql-badge-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2l7.6 4.4v8.8L12 20.8l-7.6-4.4V7.6z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/><path d="M12 12l7.6-4.4M12 12L4.4 7.6M12 12v8.8" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" fill="none"/></svg>' },
  ];
  const PRESET_BY_ID = new Map(PRESET_ARTWORKS.map(p => [p.id, p]));
  const QUICK_EMOJIS = ['🚀', '⚡', '🤖', '🎮', '🎵', '📱', '🖥️', '🧠', '🔧', '🎨', '🌐', '📁'];
  const SAFE_IMG_DATA_RE = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
  const MAX_IMG_DATA_LEN = 96000;
  const isGenericScript = e => e?.type === 'app' && /\.(bat|cmd|vbs|ps1)$/i.test(String(e.target || ''));
  const hashStr = str => { let h = 0; for (const ch of String(str || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
  function inferDefaultBadge(e) {
    const name = String(e?.name || '').toLowerCase();
    const target = String(e?.target || '').toLowerCase();
    const match = (re) => re.test(name) || re.test(target);
    if (match(/scrcpy|手机|投屏|adb/)) return { kind: 'preset', presetId: 'phone', color: 'cyan' };
    if (match(/ditto/)) {
      if (match(/管理|admin/)) return { kind: 'preset', presetId: 'compass', color: 'cyan' };
      if (match(/控制|console/)) return { kind: 'preset', presetId: 'terminal', color: 'indigo' };
      return { kind: 'preset', presetId: 'avatar-ai', color: 'violet' };
    }
    if (match(/workbuddy|反代|网关/)) return { kind: 'preset', presetId: 'bridge', color: /线上/.test(name) ? 'violet' : 'indigo' };
    if (match(/抖音|直播|表情|douyin/)) return { kind: 'preset', presetId: 'video', color: /表情/.test(name) ? 'coral' : 'rose' };
    if (match(/osu/)) return { kind: 'preset', presetId: 'rhythm', color: 'rose' };
    if (match(/agy|跑批/)) return { kind: 'preset', presetId: 'bolt', color: 'indigo' };
    if (match(/live2d|studio|画板/)) return { kind: 'preset', presetId: 'canvas', color: 'coral' };
    if (match(/kirahud|语音|伴侣|hud/)) return { kind: 'preset', presetId: 'voice', color: 'emerald' };
    if (match(/文件与笔记|file-notes|notes/)) return { kind: 'preset', presetId: 'doc', color: 'emerald' };
    if (match(/硬件|hwdata|参数库/)) return { kind: 'preset', presetId: 'chip', color: 'amber' };
    if (match(/导航|navi/)) return { kind: 'preset', presetId: 'compass', color: 'cyan' };
    if (/gitea|代码看板/.test(name) || (e?.type === 'web' && /gitea|github/.test(target))) return { kind: 'preset', presetId: 'git', color: 'sky' };
    if (e?.type === 'folder') return { kind: 'preset', presetId: 'folder', color: 'sky' };
    if (e?.type === 'file') return { kind: 'preset', presetId: 'doc', color: 'emerald' };
    if (e?.type === 'web') {
      const tone = BADGE_TONES[hashStr(e.target || e.name) % BADGE_TONES.length].id;
      return { kind: 'preset', presetId: 'globe', color: tone };
    }
    if (isGenericScript(e)) return { kind: 'preset', presetId: 'terminal', color: 'amber' };
    return { kind: 'preset', presetId: 'cube', color: BADGE_TONES[hashStr(e?.name || e?.target) % BADGE_TONES.length].id };
  }
  function resolveBadge(e) {
    const fallback = inferDefaultBadge(e);
    const ap = e?.appearance;
    if (!ap || typeof ap !== 'object') return fallback;
    const color = BADGE_TONE_IDS.has(ap.color) ? ap.color : fallback.color;
    if (ap.kind === 'image' && typeof ap.imageData === 'string' && ap.imageData.length <= MAX_IMG_DATA_LEN && SAFE_IMG_DATA_RE.test(ap.imageData)) {
      return { kind: 'image', imageData: ap.imageData, color };
    }
    if (ap.kind === 'emoji' && typeof ap.emoji === 'string' && ap.emoji.trim()) {
      return { kind: 'emoji', emoji: ap.emoji.trim().slice(0, 12), color };
    }
    if (ap.kind === 'preset' && PRESET_BY_ID.has(ap.presetId)) {
      return { kind: 'preset', presetId: ap.presetId, color };
    }
    return { ...fallback, color };
  }
  function renderBadgeInner(ap) {
    if (ap.kind === 'image' && ap.imageData) return '<img class="ql-custom-img" src="' + esc(ap.imageData) + '" alt="" draggable="false">';
    if (ap.kind === 'emoji' && ap.emoji) return '<span class="ql-badge-emoji" aria-hidden="true">' + esc(ap.emoji) + '</span>';
    return (PRESET_BY_ID.get(ap.presetId) || PRESET_BY_ID.get('cube')).svg;
  }
  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.readAsDataURL(file);
    });
  }
  async function resizeImageFileToDataUrl(file, maxDim = 128) {
    if (!file) throw new Error('未选择图片');
    if (file.size > 5 * 1024 * 1024) throw new Error('图片体积不能超过 5 MB');
    const rawUrl = await readFileAsDataUrl(file);
    if (/^data:image\/svg\+xml;base64,/i.test(rawUrl)) {
      if (rawUrl.length > MAX_IMG_DATA_LEN) throw new Error('SVG 图片体积过大，请换更小的文件');
      return rawUrl;
    }
    if (typeof Image === 'undefined' || typeof document === 'undefined') {
      if (SAFE_IMG_DATA_RE.test(rawUrl) && rawUrl.length <= MAX_IMG_DATA_LEN) return rawUrl;
      throw new Error('不支持的图片格式或体积过大');
    }
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('无法解析该图片'));
        el.src = rawUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = maxDim; canvas.height = maxDim;
      const ctx = canvas.getContext && canvas.getContext('2d');
      if (!ctx || !img.naturalWidth || !img.naturalHeight) {
        if (SAFE_IMG_DATA_RE.test(rawUrl) && rawUrl.length <= MAX_IMG_DATA_LEN) return rawUrl;
        throw new Error('当前环境不支持缩放该图片');
      }
      const iw = img.naturalWidth, ih = img.naturalHeight, side = Math.min(iw, ih);
      ctx.drawImage(img, (iw - side) / 2, (ih - side) / 2, side, side, 0, 0, maxDim, maxDim);
      let out = canvas.toDataURL('image/webp', 0.86);
      if (!/^data:image\/webp;base64,/.test(out) || out.length > MAX_IMG_DATA_LEN) out = canvas.toDataURL('image/png');
      if (!SAFE_IMG_DATA_RE.test(out) || out.length > MAX_IMG_DATA_LEN) out = canvas.toDataURL('image/jpeg', 0.82);
      if (!SAFE_IMG_DATA_RE.test(out) || out.length > MAX_IMG_DATA_LEN) throw new Error('压缩后图片仍过大，请换一张');
      return out;
    } catch (err) {
      if (SAFE_IMG_DATA_RE.test(rawUrl) && rawUrl.length <= MAX_IMG_DATA_LEN) return rawUrl;
      throw err;
    }
  }
  function shortSubtitle(e) {
    if (e.type === 'web') {
      try {
        const u = new URL(e.target);
        const p = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');
        return u.host.replace(/^www\./, '') + p;
      } catch { return e.target; }
    }
    const clean = String(e.target || '').replace(/[\\/]+$/, '');
    const parts = clean.split(/[\\/]/).filter(Boolean);
    if (e.type === 'folder') return parts.slice(-2).join('\\') || clean;
    const base = parts.at(-1) || clean;
    if (e.type === 'app' && /\.lnk$/i.test(base)) {
      const stem = base.replace(/\.lnk$/i, '');
      return stem.toLowerCase() === String(e.name || '').trim().toLowerCase() ? '桌面应用' : stem;
    }
    if (isGenericScript(e)) return '脚本 · ' + base;
    return e.args?.length ? base + ' ' + e.args.join(' ') : base;
  }
  let config = null, version = null, configFile = '', moreOpen = false, loading = false, saving = false, generation = 0;
  let loadError = '', query = '', activeGroup = '', composing = false, dragId = null, inited = false, dialog = null, confirming = false;
  let kbIdx = -1, iconLoading = false, iconRefresh = false;
  const opening = new Set(), iconCache = new Map();
  const actionPrefix = 'quick-launch-entry-';
  const bindingGuard = combo => /^(ctrl|alt)\+/.test(combo) || /^f([1-9]|1[0-2])$/.test(combo);
  const blockedByModal = ctx => {
    const stack = window.Modal?.stack || [];
    return document.querySelector('dialog[open]') || stack.length && !(ctx?.source === 'palette' && !ctx.modalDepth && stack.length === 1 && stack[0].id === 'command-box');
  };
  function canLaunch(id, ctx) {
    if (dialog || blockedByModal(ctx)) return '请先关闭弹窗';
    if (loading || saving || confirming) return '快速启动正在读取或保存';
    if (loadError || !config) return '请先打开快速启动并重新加载配置';
    return !opening.has(id) || '入口正在打开';
  }
  function syncActions() {
    window.Shortcuts?.syncActions(actionPrefix, (config?.entries || []).map(e => ({
      id: actionPrefix + e.id, desc: '快速启动：' + e.name, category: '快速启动', keys: [], palette: true,
      scope: (config.groups.find(g => g.id === e.groupId)?.name || '') + ' · ' + typeNames[e.type] + ' · ' + describe(e).replace(/\n/g, ' · '),
      aliases: [e.target, ...(e.args || []), e.cwd || '', config.groups.find(g => g.id === e.groupId)?.name || ''],
      bindingGuard, isEnabled: ctx => canLaunch(e.id, ctx), run: ctx => open(e.id, ctx),
    })));
  }
  function message(text, error = false) {
    const state = q('ql-status');
    state.textContent = error ? '' : text;
    if (error) MI.toast(text, 'err');
  }
  function focus(key) {
    const target = [...q('quick-launch-main').querySelectorAll('[data-focus]')].find(el => el.dataset.focus === key);
    // 删除搜索结果后，原来的相邻入口可能被过滤；给键盘一个仍可到达的落点。
    (target || (q('ql-add').disabled ? q('ql-reload') : q('ql-add')))?.focus();
  }
  function filtered() {
    const needle = query.toLocaleLowerCase();
    return (config?.entries || []).filter(e => {
      if (!needle && activeGroup && e.groupId !== activeGroup) return false;
      return !needle || (e.name + '\n' + describe(e)).toLocaleLowerCase().includes(needle);
    });
  }
  function orderedVisible() {
    const list = filtered();
    if (!config) return list;
    const out = [];
    for (const g of config.groups) {
      if (!query && activeGroup && g.id !== activeGroup) continue;
      for (const e of list) if (e.groupId === g.id) out.push(e);
    }
    return out;
  }
  function syncKbHighlight(scrollIntoView = false) {
    const cards = [...(q('ql-groups')?.querySelectorAll('.ql-card') || [])];
    cards.forEach((c, idx) => c.classList.toggle('ql-kb-sel', idx === kbIdx));
    if (scrollIntoView && kbIdx >= 0 && cards[kbIdx]) cards[kbIdx].scrollIntoView?.({ block: 'nearest' });
  }
  function openInInternalBrowser(entry) {
    if (!entry || entry.type !== 'web') return;
    window.App?.showTool?.('browser');
    window.BrowserPanel?.newTab?.(entry.target, entry.name);
  }
  const MENU_ICONS = {
    open: '<path d="M5 3.4l7.6 4.6L5 12.6z"/>',
    browser: '<circle cx="8" cy="8" r="5.5"/><path d="M2.6 8h10.8M8 2.5c1.7 1.8 1.7 9.2 0 11M8 2.5c-1.7 1.8-1.7 9.2 0 11"/>',
    external: '<path d="M6.8 3.6H4.2a1.2 1.2 0 0 0-1.2 1.2v7a1.2 1.2 0 0 0 1.2 1.2h7a1.2 1.2 0 0 0 1.2-1.2V9.2M9.6 3h3.4v3.4M12.8 3.2L7.4 8.6"/>',
    folder: '<path d="M2.2 4.2h4l1.2 1.6h6.4v6a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1z"/>',
    copy: '<rect x="5.4" y="5.4" width="8" height="8" rx="1"/><path d="M10.6 5.4V3.4a1 1 0 0 0-1-1H3.4a1 1 0 0 0-1 1v6.2a1 1 0 0 0 1 1h2"/>',
    key: '<rect x="1.8" y="4" width="12.4" height="8" rx="1.4"/><path d="M4.2 6.8h1M7 6.8h1M9.8 6.8h2M4.5 9.4h7"/>',
    up: '<path d="M9.8 3.8L5.6 8l4.2 4.2"/>',
    down: '<path d="M6.2 3.8L10.4 8l-4.2 4.2"/>',
    edit: '<path d="M11.2 2.8l2 2L5.5 12.5H3.5v-2z"/>',
    del: '<path d="M3.2 4.5h9.6M6 4.5V3.2h4v1.3M4.8 4.5l.6 8.3h5.2l.6-8.3"/>',
    groupAdd: '<path d="M2.2 4.2h4l1.2 1.6h6.4v6a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1z"/><path d="M8 7.5v3.4M6.3 9.2h3.4"/>',
    import: '<path d="M8 2.4v7.4M5.4 7.2L8 9.8l2.6-2.6M2.8 11.2v1.6a1 1 0 0 0 1 1h8.4a1 1 0 0 0 1-1v-1.6"/>',
    export: '<path d="M8 9.8V2.4M5.4 5L8 2.4 10.6 5M2.8 11.2v1.6a1 1 0 0 0 1 1h8.4a1 1 0 0 0 1-1v-1.6"/>',
    reload: '<path d="M12.6 8a4.6 4.6 0 1 1-1.2-3.1M12.6 2.8v2.6H10"/>',
  };
  const menuIconSvg = name => '<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (MENU_ICONS[name] || '') + '</svg>';
  function openEntryMenu(id, x, y) {
    const e = config?.entries.find(item => item.id === id);
    const menu = document.getElementById('ctx-menu');
    if (!e || !menu) return;
    if (window.App?.resetCtxMenu) window.App.resetCtxMenu();
    else {
      const prevCleanup = menu.__ctxCleanup;
      if (typeof prevCleanup === 'function') { menu.__ctxCleanup = null; try { prevCleanup(); } catch {} }
      menu.className = 'hidden';
      menu.replaceChildren();
    }
    menu.classList.add('ql-ctx-menu');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '入口操作菜单');
    let menuClosed = false;
    const closeMenu = () => {
      menuClosed = true;
      menu.classList.add('hidden');
      menu.classList.remove('ql-ctx-menu');
      if (menu.__ctxCleanup === cleanupOwner) menu.__ctxCleanup = null;
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onEsc, true);
    };
    const cleanupOwner = () => {
      menuClosed = true;
      menu.classList.remove('ql-ctx-menu');
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onEsc, true);
    };
    menu.__ctxCleanup = cleanupOwner;
    const onOutside = ev => { if (!menu.contains(ev.target)) closeMenu(); };
    const onEsc = ev => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeMenu(); }
    };
    const addItem = (label, fn, opts = {}) => {
      const btn = document.createElement('div');
      btn.className = 'ctx-item with-icon' + (opts.danger ? ' danger' : '');
      btn.setAttribute('role', 'menuitem');
      btn.innerHTML = '<span class="ctx-item-ic">' + menuIconSvg(opts.icon) + '</span><span class="ctx-label"></span>';
      btn.querySelector('.ctx-label').textContent = label;
      btn.onclick = () => { closeMenu(); fn(); };
      menu.appendChild(btn);
    };
    const addSep = () => {
      const sep = document.createElement('div');
      sep.className = 'ctx-sep';
      menu.appendChild(sep);
    };
    if (e.type === 'web' && e.openInInternalBrowser === true && window.BrowserPanel?.newTab) {
      addItem('在内置浏览器中打开', () => openInInternalBrowser(e), { icon: 'browser' });
      addItem('在系统浏览器中打开', () => open(e.id, null, { external: true }), { icon: 'external' });
    } else {
      addItem(e.type === 'web' ? '在系统浏览器中打开' : '打开 / 启动', () => open(e.id, null, { external: true }), { icon: e.type === 'web' ? 'external' : 'open' });
      if (e.type === 'web' && window.BrowserPanel?.newTab) {
        addItem('在内置浏览器中打开', () => openInInternalBrowser(e), { icon: 'browser' });
      }
    }
    if (e.type !== 'web' && api()?.reveal) {
      addItem('打开所在文件夹', async () => {
        try {
          const r = await api().reveal(e.target);
          if (!r?.ok) message(r?.error || '无法打开所在目录', true);
        } catch (err) {
          message(err?.message || '无法打开所在目录', true);
        }
      }, { icon: 'folder' });
    }
    addItem(e.type === 'web' ? '复制网址' : '复制目标路径', async () => {
      try {
        if (!window.MI?.copyText) throw Error('剪贴板不可用');
        if (await window.MI.copyText(e.target) !== true) throw Error('剪贴板未确认成功');
        message('已复制：' + e.target);
      } catch { message('复制失败', true); }
    }, { icon: 'copy' });
    addItem('设置快捷键', () => {
      if (!dialog && !saving && !confirming) window.Settings?.open('keys', e.name);
    }, { icon: 'key' });
    if (!query && config) {
      const peers = config.entries.filter(x => x.groupId === e.groupId), index = peers.findIndex(x => x.id === e.id);
      if (index > 0 || index < peers.length - 1) {
        addSep();
        if (index > 0) addItem('前移', () => action('up', e.id), { icon: 'up' });
        if (index < peers.length - 1) addItem('后移', () => action('down', e.id), { icon: 'down' });
      }
    }
    addSep();
    addItem('编辑入口', () => edit(e.id), { icon: 'edit' });
    addItem('删除入口', () => remove(e.id), { icon: 'del', danger: true });
    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 184, mh = menu.offsetHeight || 220;
    menu.style.left = Math.max(6, Math.min(x, window.innerWidth - mw - 8)) + 'px';
    menu.style.top = Math.max(6, Math.min(y, window.innerHeight - mh - 8)) + 'px';
    setTimeout(() => {
      if (!menuClosed && menu.__ctxCleanup === cleanupOwner && !menu.classList.contains('hidden')) {
        document.addEventListener('pointerdown', onOutside, true);
        document.addEventListener('keydown', onEsc, true);
      }
    }, 0);
  }
  function renderFilterBar() {
    const bar = q('ql-filter-bar');
    const sep = q('ql-topbar-sep');
    if (!bar) return;
    if (!config || config.groups.length <= 1 || query) {
      bar.hidden = true;
      if (sep) sep.hidden = true;
      bar.replaceChildren();
      return;
    }
    if (activeGroup && !config.groups.some(g => g.id === activeGroup)) activeGroup = '';
    bar.hidden = false;
    if (sep) sep.hidden = false;
    const total = config.entries.length;
    bar.innerHTML = '<button type="button" class="ql-filter-pill' + (!activeGroup ? ' active' : '') + '" data-group-filter=""><span>全部</span><span class="ql-filter-n">' + total + '</span></button>'
      + config.groups.map(g => {
        const count = config.entries.filter(e => e.groupId === g.id).length;
        return '<button type="button" class="ql-filter-pill' + (activeGroup === g.id ? ' active' : '') + '" data-group-filter="' + esc(g.id) + '"><span>' + esc(g.name) + '</span><span class="ql-filter-n">' + count + '</span></button>';
      }).join('');
  }
  function render() {
    const root = q('quick-launch-main');
    if (!root) return;
    const focused = root.contains(document.activeElement) ? document.activeElement.dataset.focus : '';
    q('ql-add').disabled = loading || saving || confirming || !config || !!loadError;
    q('ql-group-add').disabled = q('ql-add').disabled;
    q('ql-import').disabled = q('ql-add').disabled;
    q('ql-export').disabled = q('ql-add').disabled;
    q('ql-keys').disabled = saving || confirming;
    q('ql-reload').disabled = loading || saving || confirming;
    q('ql-more-btn').disabled = saving || confirming;
    q('ql-search').disabled = loading || !config;
    if (q('ql-search-clear')) q('ql-search-clear').hidden = !query;
    if (q('ql-search-kbd')) q('ql-search-kbd').hidden = !!query;
    if (q('ql-config-path')) {
      const btn = q('ql-config-path');
      const tx = btn.querySelector('.ql-menu-tx');
      if (tx) tx.textContent = configFile ? '复制配置路径' : '';
      else btn.textContent = configFile ? '复制配置路径' : '';
      btn.hidden = !configFile;
      btn.title = configFile ? '点击复制：' + configFile : '';
      btn.dataset.path = configFile || '';
    }
    const visible = orderedVisible();
    if (kbIdx >= visible.length) kbIdx = visible.length - 1;
    const keys = new Map((window.Shortcuts?.bindings() || []).map(b => [b.id, b.effectiveCombos]));
    const panelKeys = keys.get('tool-quick-launch') || [];
    if (q('tool-quick-launch')) q('tool-quick-launch').title = '快速启动：应用、文件夹与网页' + (panelKeys.length ? '（' + panelKeys.join(' / ') + '）' : '（未设置快捷键）');
    q('ql-results').textContent = query ? visible.length + ' 个匹配' : '';
    renderFilterBar();
    const disabled = loading || saving || confirming || !!loadError;
    q('ql-groups').setAttribute('aria-busy', String(loading || saving));
    const actIcons = {
      up: '<path d="M9.8 3.8L5.6 8l4.2 4.2"/>',
      down: '<path d="M6.2 3.8L10.4 8l-4.2 4.2"/>',
      edit: '<path d="M11.2 2.8l2 2L5.5 12.5H3.5v-2z"/>',
      del: '<path d="M3.2 4.5h9.6M6 4.5V3.2h4v1.3M4.8 4.5l.6 8.3h5.2l.6-8.3"/>',
      grip: '<circle class="fill" cx="6" cy="4.2" r="1"/><circle class="fill" cx="10" cy="4.2" r="1"/><circle class="fill" cx="6" cy="8" r="1"/><circle class="fill" cx="10" cy="8" r="1"/><circle class="fill" cx="6" cy="11.8" r="1"/><circle class="fill" cx="10" cy="11.8" r="1"/>',
    };
    const actSvg = name => '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">' + actIcons[name] + '</svg>';
    const iconBtn = (action, id, label, iconKey, isDisabled, extraCls = '', title = '') => {
      const item = (action.startsWith('group-') ? config.groups : config.entries).find(x => x.id === id);
      const tip = title || label;
      return '<button type="button" class="ql-act-icon' + (extraCls ? ' ' + extraCls : '') + '" data-action="' + action + '" data-id="' + esc(id) + '" data-focus="' + action + ':' + esc(id) + '" aria-label="' + esc(label + (item ? '：' + item.name : '')) + '" title="' + esc(tip) + '"' + (isDisabled ? ' disabled' : '') + '>' + actSvg(iconKey) + '</button>';
    };
    q('ql-groups').innerHTML = config ? config.groups.map((g, gi) => {
      if (!query && activeGroup && g.id !== activeGroup) return '';
      const items = visible.filter(e => e.groupId === g.id);
      if (query && !items.length) return '';
      return '<section class="ql-group' + (items.length ? '' : ' is-empty') + '" data-group="' + esc(g.id) + '"><div class="ql-group-head"><h2>' + esc(g.name) + '</h2><span>' + items.length + '</span>'
        + '<div class="ql-group-actions">'
        + iconBtn('group-rename', g.id, '改名', 'edit', disabled)
        + iconBtn('group-up', g.id, '前移', 'up', disabled || !!query || gi === 0)
        + iconBtn('group-down', g.id, '后移', 'down', disabled || !!query || gi === config.groups.length - 1)
        + iconBtn('group-delete', g.id, '删除分组', 'del', disabled, 'ql-act-danger', '删除空分组（至少保留一个分组）')
        + '<span class="ql-group-act-sep" aria-hidden="true"></span>'
        + '<button type="button" class="ql-group-add" data-action="add" data-id="' + esc(g.id) + '" aria-label="' + esc('添加入口到分组：' + g.name) + '"' + (disabled ? ' disabled' : '') + '><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg><span>添加入口</span></button>'
        + '</div>'
        + '</div><div class="ql-cards">' + items.map(e => {
          const peers = config.entries.filter(x => x.groupId === e.groupId), index = peers.findIndex(x => x.id === e.id);
          const keyText = (keys.get(actionPrefix + e.id) || []).join(' / ');
          const badge = resolveBadge(e);
          const isImg = badge.kind === 'image' && !!badge.imageData;
          const iconHtml = renderBadgeInner(badge);
          const kindHint = e.type === 'web'
            ? '<span class="ql-kind-hint" aria-hidden="true" title="' + (e.openInInternalBrowser ? '内置浏览器打开' : '外部浏览器打开') + '">'
              + (e.openInInternalBrowser
                ? '<svg class="ic" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5"/><path d="M2.6 8h10.8M8 2.5c1.7 1.8 1.7 9.2 0 11M8 2.5c-1.7 1.8-1.7 9.2 0 11"/></svg>'
                : '<svg class="ic" viewBox="0 0 16 16"><path d="M6.8 3.6H4.2a1.2 1.2 0 0 0-1.2 1.2v7a1.2 1.2 0 0 0 1.2 1.2h7a1.2 1.2 0 0 0 1.2-1.2V9.2M9.6 3h3.4v3.4M12.8 3.2L7.4 8.6"/></svg>')
              + '</span>'
            : '';
          return '<article class="ql-card" data-entry="' + esc(e.id) + '" draggable="' + (!query && !disabled) + '">'
            + kindHint
            + '<div class="ql-card-tools">'
            + iconBtn('up', e.id, '前移', 'up', disabled || !!query || index === 0)
            + iconBtn('down', e.id, '后移', 'down', disabled || !!query || index === peers.length - 1)
            + iconBtn('edit', e.id, '编辑', 'edit', disabled)
            + iconBtn('delete', e.id, '删除', 'del', disabled, 'ql-act-danger')
            + '<button type="button" class="ql-act-icon ql-card-menu-btn" data-action="menu" data-id="' + esc(e.id) + '" tabindex="-1" title="更多操作（右键卡片同样可用）" aria-label="' + esc('更多操作：' + e.name) + '"' + (disabled ? ' disabled' : '') + '><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle class="fill" cx="3.5" cy="8" r="1.1"/><circle class="fill" cx="8" cy="8" r="1.1"/><circle class="fill" cx="12.5" cy="8" r="1.1"/></svg></button>'
            + '</div>'
            + '<button class="ql-open" data-action="open" data-id="' + esc(e.id) + '" data-focus="open:' + esc(e.id) + '" aria-label="' + esc('打开：' + e.name + ' · ' + typeNames[e.type]) + '" aria-disabled="' + String(opening.has(e.id) || disabled) + '" title="' + esc(e.name + '\n' + describe(e) + '\n快捷键：' + (keyText || '未绑定')) + '"' + (disabled ? ' disabled' : '') + '>'
            + '<span class="ql-icon' + (isImg ? ' is-img' : '') + '" data-icon="' + esc(e.id) + '" data-ql-tone="' + esc(badge.color) + '">' + iconHtml + '</span><span class="ql-name">' + esc(e.name) + '</span><span class="ql-type">' + esc(opening.has(e.id) ? '正在打开…' : shortSubtitle(e)) + '</span>' + (keyText ? '<span class="ql-key">' + esc(keyText) + '</span>' : '') + '</button></article>';
        }).join('') + (items.length ? '' : '<div class="ql-empty">' + svg('folder') + '<strong>还没有入口</strong><span>把常用应用、文件夹或网页放在这里，也可直接拖入文件</span></div>') + '</div></section>';
    }).join('') : '<p class="ql-empty">' + (loading ? '正在加载快速启动…' : '配置不可用，请重新加载。') + '</p>';
    if (config && query && !visible.length) q('ql-groups').innerHTML = '<div class="ql-empty"><p>没有匹配入口</p><button data-action="clear">清空搜索</button></div>';
    syncKbHighlight(false);
    if (focused) focus(focused);
    loadIcons();
  }
  async function loadIcons() {
    if (!api()?.icon || !config) return;
    if (iconLoading) { iconRefresh = true; return; }
    iconLoading = true; iconRefresh = false;
    const epoch = generation;
    const entries = filtered().filter(e => e.type !== 'web' && e.type !== 'folder' && !isGenericScript(e) && !e.appearance);
    // 系统图标采集有成本；限制四个在途请求，缓存最多128项，跳过模糊的脚本默认图标与用户自定义外观。
    let cursor = 0;
    const worker = async () => {
      while (cursor < entries.length && epoch === generation) {
        const e = entries[cursor++], key = e.type + ':' + e.target;
        if (!iconCache.has(key)) {
          if (iconCache.size >= 128) iconCache.delete(iconCache.keys().next().value);
          iconCache.set(key, Promise.resolve(api().icon(e.id, e.target)).catch(() => ({ data: '' })));
        }
        const r = await iconCache.get(key);
        if (epoch !== generation || !r?.data?.startsWith('data:image/png;base64,')) continue;
        const slot = [...q('ql-groups').querySelectorAll('[data-icon]')].find(el => el.dataset.icon === e.id);
        if (slot && config.entries.some(x => x.id === e.id && x.target === e.target && !x.appearance)) {
          const img = document.createElement('img'); img.src = r.data; img.alt = '';
          slot.classList.add('is-native-img');
          slot.replaceChildren(img);
        }
      }
    };
    try { await Promise.all(Array.from({ length: 4 }, worker)); }
    finally { iconLoading = false; if (iconRefresh) { iconRefresh = false; loadIcons(); } }
  }
  async function load() {
    if (saving || confirming || dialog) return;
    const epoch = ++generation;
    loading = true; render();
    try {
      const r = await api().load();
      if (epoch !== generation) return;
      if (!r?.ok) throw Error((r?.error || '读取失败') + (r?.file ? '\n配置位置：' + r.file : ''));
      config = r.config; version = r.version; configFile = r.file || ''; loadError = ''; iconCache.clear();
      syncActions();
      message('');
    } catch (err) {
      if (epoch !== generation) return;
      loadError = err.message; message('加载失败：' + loadError + '\n已保留原配置，请修复后重新加载。', true);
      syncActions();
    } finally {
      if (epoch === generation) { loading = false; render(); }
    }
  }
  async function commit(request, focusKey = '') {
    if (loading || saving || loadError || !config) return false;
    saving = true; render();
    try {
      const r = await request();
      if (!r?.ok) {
        if (r?.errorCode === 'VERSION_CONFLICT') loadError = r.error;
        const err = Error(r?.error || '服务未确认保存成功'); err.existingId = r?.existingId; throw err;
      }
      config = r.config; version = r.version; generation++; iconCache.clear();
      syncActions();
      message(r.imported !== undefined ? '已导入 ' + r.imported + ' 个入口，新增 ' + r.addedGroups + ' 个分组' : '已保存'); return true;
    } catch (err) {
      message('保存失败：' + err.message + (loadError ? '；取消编辑并重新加载后再修改。' : '；原配置与草稿已保留。'), true);
      if (dialog) {
        const locate = dialog.querySelector('[data-locate]');
        if (locate) { locate.hidden = !err.existingId; locate.dataset.locate = err.existingId || ''; }
      }
      return false;
    } finally { saving = false; render(); if (focusKey) focus(focusKey); }
  }
  const save = (next, focusKey = '') => commit(() => api().save(next, version), focusKey);
  async function open(id, ctx, opts = {}) {
    if (opening.has(id)) return { ok: false, cancelled: true };
    const allowed = canLaunch(id, ctx);
    if (allowed !== true) return { ok: false, disabled: true, error: allowed };
    const entry = config?.entries.find(e => e.id === id);
    if (!opts.external && entry?.type === 'web' && entry.openInInternalBrowser === true && window.BrowserPanel?.newTab) {
      openInInternalBrowser(entry);
      message('已在内置浏览器中打开：' + entry.name);
      return { ok: true };
    }
    // 原生disabled会把异步打开中的焦点退到body；保留可读卡片，用aria-disabled及同一打开闸防重复激活。
    opening.add(id); render();
    try {
      const r = await api().open(id, version);
      if (r?.errorCode === 'VERSION_CONFLICT') { loadError = r.error; syncActions(); }
      if (!r?.ok) throw Error(r?.error || '系统未确认打开请求');
      message('已交给系统打开：' + (config?.entries.find(e => e.id === id)?.name || '入口'));
      return r;
    } catch (err) {
      const error = err.message + '；可重试或右键编辑目标。';
      if (ctx) message('');
      else message('打开失败：' + error, true);
      return { ok: false, error };
    }
    finally { opening.delete(id); render(); }
  }
  function closeDialog() {
    if (!dialog || saving) return;
    const restore = dialog.__restore;
    dialog.__cleanup?.();
    dialog.close?.(); dialog.remove(); dialog = null;
    if (restore?.isConnected && restore.matches('button,input,select,textarea,[tabindex]')) restore.focus();
    else if (restore?.dataset.focus) focus(restore.dataset.focus);
    else q('ql-add').focus();
  }
  function makeDialog(title, content, submit) {
    if (dialog || loading || saving || confirming || loadError) return;
    const restore = document.activeElement;
    dialog = document.createElement('dialog'); dialog.className = 'ql-dialog';
    dialog.setAttribute('aria-label', title);
    dialog.__restore = restore;
    dialog.innerHTML = '<form><div class="ql-dialog-head"><h2>' + title + '</h2><button type="button" class="x" data-close aria-label="关闭"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div><fieldset>' + content + '</fieldset><div class="ql-dialog-foot"><button type="button" data-locate hidden>定位已有入口</button><button type="button" data-cancel>取消</button><button type="submit" class="ql-primary">保存</button></div></form>';
    document.body.append(dialog);
    dialog.querySelector('[data-cancel]').onclick = closeDialog;
    dialog.querySelector('[data-close]').onclick = closeDialog;
    dialog.addEventListener('cancel', ev => { ev.preventDefault(); closeDialog(); });
    // 原生dialog自管提交/取消，不能让工作台的全局按键同时消费Enter/Escape。
    dialog.addEventListener('keydown', ev => { ev.stopPropagation(); });
    dialog.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); if (saving || loadError) return;
      const current = dialog, data = Object.fromEntries(new FormData(current.querySelector('form')));
      current.querySelector('fieldset').disabled = true;
      current.querySelector('[type="submit"]').disabled = true;
      current.querySelector('[data-cancel]').disabled = true;
      current.querySelector('[data-close]').disabled = true;
      try { if (await submit(data)) closeDialog(); }
      finally { if (current.isConnected) { current.querySelector('fieldset').disabled = false; current.querySelector('[type="submit"]').disabled = !!loadError || !!current.__submitDisabled?.(); current.querySelector('[data-cancel]').disabled = false; current.querySelector('[data-close]').disabled = false; } }
    };
    if (dialog.showModal) dialog.showModal(); else dialog.setAttribute('open', '');
    dialog.querySelector('input, select')?.focus();
  }
  function importEntries() {
    let plan = null;
    const initial = '<label>导入来源<select name="kind"><option value="config">快速启动配置文件</option><option value="apps">多个应用 / 快捷方式</option></select></label>'
      + '<label data-import-group hidden>添加到分组<select name="groupId">' + config.groups.map(g => '<option value="' + esc(g.id) + '">' + esc(g.name) + '</option>').join('') + '</select></label>'
      + '<p class="ql-dialog-hint">主动选择文件；不会扫描桌面或开始菜单。配置按分组名称合并，重复目标跳过，原入口与顺序保留。</p>';
    makeDialog('导入入口', initial, async data => {
      if (plan) {
        const selected = [...dialog.querySelectorAll('[data-import-entry]:checked')].map(el => el.value);
        return commit(() => api().applyImport(plan.token, selected));
      }
      const current = dialog;
      saving = true; render();
      try {
        const r = await api().previewImport(data.kind, data.groupId);
        if (!r?.ok) throw Error(r?.error || '未能读取导入文件');
        if (r.canceled) return false;
        plan = r; current.classList.add('ql-import-dialog');
        const ready = r.entries.filter(e => e.status === 'ready').length;
        current.querySelector('fieldset').innerHTML = '<p class="ql-dialog-hint">' + ready + ' 个可导入，' + r.entries.filter(e => e.status === 'duplicate').length + ' 个重复，' + r.entries.filter(e => e.status === 'error').length + ' 个不可用；还可添加 ' + r.availableSlots + ' 个入口。</p>'
          + '<p class="ql-dialog-hint">同名分组沿用已有分组。新分组按所选入口创建，源配置中的新空分组也会保留。</p>'
          + (r.emptyGroups.length ? '<p class="ql-dialog-hint">新增空分组：' + r.emptyGroups.map(g => esc(g.name)).join('、') + '</p>' : '')
          + '<div class="ql-import-list">' + r.entries.map(e => '<label class="ql-import-row"><input type="checkbox" data-import-entry value="' + esc(e.id) + '"' + (e.status === 'ready' ? ' checked' : ' disabled') + '><span><strong>' + esc(e.name) + '</strong><span>' + esc(typeNames[e.type] + ' · ' + e.groupName) + '</span><span class="ql-import-target">' + esc(describe(e)) + '</span><span>' + esc(e.error || '可导入') + '</span></span></label>').join('') + '</div>'
          + '<p data-import-summary class="ql-dialog-hint"></p><button type="button" data-import-reset>重新选择</button>';
        current.querySelector('[type="submit"]').textContent = '确认导入';
        const summary = () => {
          const count = current.querySelectorAll('[data-import-entry]:checked').length;
          current.querySelector('[data-import-summary]').textContent = '将添加 ' + count + ' 个入口；未勾选、重复和不可用的入口不会导入。';
          current.querySelector('[type="submit"]').disabled = count > r.availableSlots || !count && !r.emptyGroups.length;
        };
        current.__submitDisabled = () => {
          const count = current.querySelectorAll('[data-import-entry]:checked').length;
          return count > r.availableSlots || !count && !r.emptyGroups.length;
        };
        current.querySelector('.ql-import-list').onchange = summary; summary();
        current.querySelector('[data-import-reset]').onclick = () => {
          api().cancelImport(plan.token).catch(() => {}); plan = null;
          current.__submitDisabled = null; current.classList.remove('ql-import-dialog');
          current.querySelector('fieldset').innerHTML = initial; prepare();
          current.querySelector('[type="submit"]').textContent = '选择并预览'; current.querySelector('[type="submit"]').disabled = !!loadError;
          current.querySelector('select').focus();
        };
      } catch (err) { if (dialog === current) message(err.message, true); }
      finally { saving = false; render(); }
      return false;
    });
    if (!dialog) return;
    const current = dialog;
    const prepare = () => { current.querySelector('[name="kind"]').onchange = ev => { current.querySelector('[data-import-group]').hidden = ev.target.value !== 'apps'; }; };
    prepare(); current.querySelector('[type="submit"]').textContent = '选择并预览';
    current.__cleanup = () => { if (plan) api().cancelImport(plan.token).catch(() => {}); };
  }
  async function exportEntries() {
    if (loading || saving || confirming || dialog || loadError || !config) return;
    saving = true; render();
    try {
      const r = await api().export();
      if (!r?.ok) throw Error(r?.error || '未确认导出成功');
      if (!r.canceled) message('已导出 ' + r.exported + ' 个入口：' + r.file);
    } catch (err) { message('导出失败：' + err.message + '；当前配置未改变。', true); }
    finally { saving = false; render(); q('ql-export').focus(); }
  }
  function buildAppearancePickerHtml(draft) {
    const mode = draft.kind === 'image' ? 'image' : (draft.kind === 'emoji' ? 'emoji' : 'preset');
    const previewApp = { kind: mode, presetId: draft.presetId || 'cube', color: draft.color || 'sky', emoji: draft.emoji || '', imageData: draft.imageData || '' };
    return '<div class="ql-ap-box">'
      + '<div class="ql-ap-head">'
      + '<div class="ql-ap-preview-wrap"><span id="ql-ap-preview" class="ql-icon ql-icon-lg' + (previewApp.kind === 'image' && previewApp.imageData ? ' is-img' : '') + '" data-ql-tone="' + esc(previewApp.color) + '">' + renderBadgeInner(previewApp) + '</span>'
      + '<div><div class="ql-ap-title">图标与外观</div><div class="ql-ap-sub">预设图案、本地图片或 Emoji（默认自动匹配）</div></div></div>'
      + '<button type="button" id="ql-ap-reset" class="ql-ap-reset">恢复默认</button></div>'
      + '<div class="ql-ap-tabs" role="tablist">'
      + '<button type="button" class="ql-ap-tab' + (mode === 'preset' ? ' active' : '') + '" data-ql-ap-tab="preset">预设图标</button>'
      + '<button type="button" class="ql-ap-tab' + (mode === 'image' ? ' active' : '') + '" data-ql-ap-tab="image">上传图片</button>'
      + '<button type="button" class="ql-ap-tab' + (mode === 'emoji' ? ' active' : '') + '" data-ql-ap-tab="emoji">Emoji</button></div>'
      + '<div class="ql-ap-panel" data-ql-ap-panel="preset"' + (mode !== 'preset' ? ' hidden' : '') + '><div class="ql-preset-grid">'
      + PRESET_ARTWORKS.map(a => '<button type="button" class="ql-preset-cell' + (mode === 'preset' && draft.presetId === a.id ? ' active' : '') + '" data-ql-preset="' + esc(a.id) + '" data-ql-tone="' + esc(draft.color || a.tone) + '" title="' + esc(a.label) + '" aria-label="' + esc(a.label) + '">' + a.svg + '</button>').join('')
      + '</div></div>'
      + '<div class="ql-ap-panel" data-ql-ap-panel="image"' + (mode !== 'image' ? ' hidden' : '') + '><div id="ql-ap-drop" class="ql-upload-zone">'
      + '<input id="ql-ap-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" hidden>'
      + '<span class="ql-upload-text">点击选择或拖入图片（自动居中裁切压缩为方图）</span>'
      + '<div class="ql-upload-acts"><button type="button" id="ql-ap-choose">选择图片…</button>' + (draft.imageData ? '<button type="button" id="ql-ap-clear-img">清除图片</button>' : '') + '</div>'
      + '<span id="ql-ap-msg" class="ql-upload-msg"></span></div></div>'
      + '<div class="ql-ap-panel" data-ql-ap-panel="emoji"' + (mode !== 'emoji' ? ' hidden' : '') + '><div class="ql-emoji-row">'
      + '<input id="ql-ap-emoji" class="ql-emoji-input" value="' + esc(draft.emoji || '') + '" placeholder="输入 Emoji" maxlength="12">'
      + '<div class="ql-emoji-quick">' + QUICK_EMOJIS.map(em => '<button type="button" class="ql-emoji-btn" data-ql-emoji="' + esc(em) + '">' + esc(em) + '</button>').join('') + '</div></div></div>'
      + '<div class="ql-tone-row"' + (mode === 'image' ? ' hidden' : '') + '><span class="ql-tone-label">识别色</span><div class="ql-tone-swatches">'
      + BADGE_TONES.map(t => '<button type="button" class="ql-tone-swatch' + (draft.color === t.id ? ' active' : '') + '" data-ql-tone-pick="' + esc(t.id) + '" data-ql-tone="' + esc(t.id) + '" title="' + esc(t.label) + '" aria-label="' + esc(t.label) + '"></button>').join('')
      + '</div></div></div>';
  }
  function wireAppearancePicker(current, draft, fallback) {
    const sync = () => {
      const pv = current.querySelector('#ql-ap-preview');
      if (pv) {
        const eff = { kind: draft.kind, presetId: draft.presetId || fallback.presetId, color: draft.color || fallback.color, emoji: draft.emoji || '', imageData: draft.imageData || '' };
        pv.dataset.qlTone = eff.color;
        pv.classList.toggle('is-img', eff.kind === 'image' && !!eff.imageData);
        pv.innerHTML = renderBadgeInner(eff);
      }
      current.querySelectorAll('[data-ql-ap-tab]').forEach(b => b.classList.toggle('active', b.dataset.qlApTab === draft.kind));
      current.querySelectorAll('[data-ql-ap-panel]').forEach(p => { p.hidden = p.dataset.qlApPanel !== draft.kind; });
      const tr = current.querySelector('.ql-tone-row'); if (tr) tr.hidden = draft.kind === 'image';
      current.querySelectorAll('[data-ql-preset]').forEach(b => { b.classList.toggle('active', draft.kind === 'preset' && b.dataset.qlPreset === draft.presetId); b.dataset.qlTone = draft.color || fallback.color; });
      current.querySelectorAll('[data-ql-tone-pick]').forEach(b => b.classList.toggle('active', b.dataset.qlTonePick === draft.color));
    };
    current.querySelectorAll('[data-ql-ap-tab]').forEach(b => b.onclick = () => { draft.kind = b.dataset.qlApTab; if (draft.kind === 'preset' && !draft.presetId) draft.presetId = fallback.presetId; sync(); });
    current.querySelectorAll('[data-ql-preset]').forEach(b => b.onclick = () => { draft.kind = 'preset'; draft.presetId = b.dataset.qlPreset; draft.reset = false; draft.dirty = true; sync(); });
    current.querySelectorAll('[data-ql-tone-pick]').forEach(b => b.onclick = () => { draft.color = b.dataset.qlTonePick; draft.reset = false; draft.dirty = true; sync(); });
    current.querySelectorAll('[data-ql-emoji]').forEach(b => b.onclick = () => { draft.kind = 'emoji'; draft.emoji = b.dataset.qlEmoji; draft.reset = false; draft.dirty = true; const inp = current.querySelector('#ql-ap-emoji'); if (inp) inp.value = draft.emoji; sync(); });
    const emInp = current.querySelector('#ql-ap-emoji');
    if (emInp) emInp.oninput = () => { draft.kind = 'emoji'; draft.emoji = emInp.value.trim().slice(0, 12); draft.reset = false; draft.dirty = true; sync(); };
    const resetBtn = current.querySelector('#ql-ap-reset');
    if (resetBtn) resetBtn.onclick = () => { draft.kind = fallback.kind; draft.presetId = fallback.presetId; draft.color = fallback.color; draft.emoji = ''; draft.imageData = ''; draft.reset = true; draft.dirty = true; const m = current.querySelector('#ql-ap-msg'); if (m) m.textContent = '已恢复自动匹配'; sync(); };
    const handleFile = async file => {
      const m = current.querySelector('#ql-ap-msg');
      if (m) m.textContent = '正在处理图片…';
      try {
        draft.imageData = await resizeImageFileToDataUrl(file, 128);
        draft.kind = 'image'; draft.reset = false; draft.dirty = true;
        if (m) m.textContent = '已加载：' + (file.name || '自定义图片');
        sync();
      } catch (err) { if (m) m.textContent = '加载失败：' + (err.message || err); }
    };
    const chooseBtn = current.querySelector('#ql-ap-choose');
    const fileInp = current.querySelector('#ql-ap-file');
    if (chooseBtn && fileInp) {
      chooseBtn.onclick = () => fileInp.click();
      fileInp.onchange = () => { if (fileInp.files?.[0]) handleFile(fileInp.files[0]); };
    }
    const clrBtn = current.querySelector('#ql-ap-clear-img');
    if (clrBtn) clrBtn.onclick = () => { draft.imageData = ''; draft.kind = 'preset'; draft.presetId = draft.presetId || fallback.presetId; draft.dirty = true; sync(); };
    const dz = current.querySelector('#ql-ap-drop');
    if (dz) {
      dz.addEventListener('dragover', ev => { ev.preventDefault(); dz.classList.add('dragover'); });
      dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
      dz.addEventListener('drop', ev => { ev.preventDefault(); dz.classList.remove('dragover'); if (ev.dataTransfer?.files?.[0]) handleFile(ev.dataTransfer.files[0]); });
    }
  }
  function edit(id, groupId, prefill = null) {
    if (!config) return;
    const e = config.entries.find(x => x.id === id);
    const seed = e || prefill || {};
    const fallbackBadge = inferDefaultBadge(seed);
    const resolved = resolveBadge(seed);
    const apDraft = { kind: resolved.kind || 'preset', presetId: resolved.presetId || fallbackBadge.presetId, color: resolved.color || fallbackBadge.color, emoji: resolved.emoji || '', imageData: resolved.imageData || '', dirty: false, reset: false };
    makeDialog(e ? '编辑入口' : '添加入口',
      buildAppearancePickerHtml(apDraft)
      + '<label>名称<input name="name" required maxlength="100" value="' + esc(seed.name || '') + '"></label>'
      + '<label>类型<select name="type">' + Object.entries(typeNames).map(([type, name]) => '<option value="' + type + '"' + (type === seed.type ? ' selected' : '') + '>' + name + '</option>').join('') + '</select></label>'
      + '<label>目标<div class="ql-input-row"><input name="target" required value="' + esc(seed.target || '') + '" placeholder="绝对路径或完整 HTTP(S) 地址"><button type="button" data-pick>选择目标</button></div></label>'
      + '<div data-app-options hidden><p>应用参数</p><div data-args></div><button type="button" data-arg-add>添加参数</button><p class="ql-dialog-hint">每行是一个参数；空格和引号原样传入，留空表示空参数。最多256项、合计8192字符。</p><label>工作目录（可选）<div class="ql-input-row"><input name="cwd" value="' + esc(seed.cwd || '') + '" placeholder="带参数时默认应用所在文件夹"><button type="button" data-cwd-pick>选择工作目录</button></div></label></div>'
      + '<div data-web-options hidden><label class="ql-check"><input type="checkbox" name="openInInternalBrowser"' + (seed.openInInternalBrowser === true ? ' checked' : '') + '><span>默认在内置浏览器中打开</span></label></div>'
      + '<p class="ql-dialog-hint">参数与工作目录支持 exe/com。快捷方式请在自身属性中设置；网页默认走系统浏览器（可勾选内置浏览器，或中键/右键切换）。</p><p class="ql-dialog-hint" data-summary></p>'
      + '<label>分组<select name="groupId">' + config.groups.map(g => '<option value="' + esc(g.id) + '"' + (g.id === (e?.groupId || groupId || activeGroup) ? ' selected' : '') + '>' + esc(g.name) + '</option>').join('') + '</select></label>',
      async data => {
        const next = copy(config), item = { id: e?.id || uid(), ...data, name: data.name.trim() };
        delete item.cwd;
        delete item.openInInternalBrowser;
        delete item.appearance;
        if (apDraft.dirty) {
          if (!apDraft.reset) {
            if (apDraft.kind === 'image' && apDraft.imageData) item.appearance = { kind: 'image', imageData: apDraft.imageData, color: apDraft.color };
            else if (apDraft.kind === 'emoji' && apDraft.emoji) item.appearance = { kind: 'emoji', emoji: apDraft.emoji, color: apDraft.color };
            else item.appearance = { kind: 'preset', presetId: apDraft.presetId || fallbackBadge.presetId, color: apDraft.color || fallbackBadge.color };
          }
        } else if (e?.appearance) {
          item.appearance = copy(e.appearance);
        }
        if (supportsOptions(data.type, data.target)) {
          const args = [...dialog.querySelectorAll('[data-app-arg]')].map(input => input.value);
          if (args.length) item.args = args;
          if (data.cwd) item.cwd = data.cwd;
        }
        if (data.type === 'web' && dialog.querySelector('[name="openInInternalBrowser"]')?.checked) {
          item.openInInternalBrowser = true;
        }
        if (e) next.entries[next.entries.findIndex(x => x.id === id)] = item; else next.entries.push(item);
        return save(next, 'open:' + item.id);
      });
    if (!dialog) return;
    const current = dialog, form = current.querySelector('form'), pick = current.querySelector('[data-pick]');
    current.classList.add('ql-entry-dialog');
    wireAppearancePicker(current, apDraft, fallbackBadge);
    const argsRoot = current.querySelector('[data-args]'), addArg = current.querySelector('[data-arg-add]');
    const appendArg = value => {
      const row = document.createElement('div'); row.className = 'ql-arg-row';
      row.innerHTML = '<input data-app-arg aria-label="应用参数" value="' + esc(value) + '"><button type="button" aria-label="删除此参数">删除</button>';
      row.querySelector('button').onclick = () => { row.remove(); addArg.disabled = false; syncType(); addArg.focus(); };
      row.querySelector('input').oninput = () => syncType();
      argsRoot.append(row); addArg.disabled = argsRoot.children.length >= 256;
      return row.querySelector('input');
    };
    for (const arg of e?.args || []) appendArg(arg);
    addArg.onclick = () => { if (argsRoot.children.length < 256) { appendArg('').focus(); syncType(); } };
    const syncType = () => {
      pick.hidden = form.elements.type.value === 'web';
      const enabled = supportsOptions(form.elements.type.value, form.elements.target.value);
      current.querySelector('[data-app-options]').hidden = !enabled;
      const webOpts = current.querySelector('[data-web-options]');
      if (webOpts) webOpts.hidden = form.elements.type.value !== 'web';
      form.elements.cwd.disabled = !enabled;
      current.querySelector('[data-summary]').textContent = '将打开：' + typeNames[form.elements.type.value] + ' · ' + describe({ target: form.elements.target.value || '尚未选择目标', args: enabled ? [...argsRoot.querySelectorAll('input')].map(input => input.value) : [], cwd: enabled ? form.elements.cwd.value : '' });
    };
    form.elements.cwd.oninput = syncType;
    form.elements.type.onchange = syncType; form.elements.target.oninput = syncType; syncType();
    pick.onclick = async () => {
      if (saving) return;
      pick.disabled = true;
      try {
        const kind = form.elements.type.value, r = await api().pick(kind);
        if (dialog !== current || kind !== form.elements.type.value) return;
        if (r?.error) message(r.error, true);
        if (r?.target) {
          form.elements.target.value = r.target;
          if (!form.elements.name.value.trim()) form.elements.name.value = [...r.name].slice(0, 100).join('');
          syncType();
        }
      } catch (err) { if (dialog === current) message(err.message, true); }
      finally { if (dialog === current) pick.disabled = false; }
    };
    current.querySelector('[data-cwd-pick]').onclick = async ev => {
      const button = ev.currentTarget; button.disabled = true;
      try {
        const r = await api().pick('folder');
        if (dialog !== current || !supportsOptions(form.elements.type.value, form.elements.target.value)) return;
        if (r?.error) message(r.error, true);
        if (r?.target) { form.elements.cwd.value = r.target; syncType(); }
      } catch (err) { if (dialog === current) message(err.message, true); }
      finally { if (dialog === current) button.disabled = false; }
    };
    current.querySelector('[data-locate]').onclick = () => {
      const existing = current.querySelector('[data-locate]').dataset.locate;
      closeDialog(); query = ''; activeGroup = ''; q('ql-search').value = ''; render(); focus('open:' + existing);
    };
  }
  function editGroup(id) {
    const group = config?.groups.find(g => g.id === id);
    makeDialog(group ? '分组改名' : '添加分组', '<label>分组名称<input name="name" required maxlength="60" value="' + esc(group?.name || '') + '"></label>', async data => {
      const next = copy(config);
      if (group) next.groups.find(g => g.id === id).name = data.name.trim();
      else next.groups.push({ id: uid(), name: data.name.trim() });
      return save(next);
    });
  }
  async function remove(id, group = false) {
    if (loading || saving || confirming || dialog || loadError) return;
    const item = group ? config.groups.find(g => g.id === id) : config.entries.find(e => e.id === id);
    if (!item) return;
    if (group && (config.groups.length === 1 || config.entries.some(e => e.groupId === id))) {
      message('删除分组前请迁移或删除其中入口，并至少保留一个分组。', true); return;
    }
    const revision = version;
    confirming = true; render();
    let accepted;
    try { accepted = await window.Modal.confirm(group ? '删除分组' : '删除入口', '删除「' + esc(item.name) + '」？只删除入口配置，不删除目标文件或卸载应用。'); }
    finally { confirming = false; render(); }
    if (!accepted || saving || loadError || version !== revision) return;
    const next = copy(config), index = next.entries.findIndex(e => e.id === id);
    if (group) {
      next.groups = next.groups.filter(g => g.id !== id);
      if (activeGroup === id) activeGroup = '';
    } else next.entries = next.entries.filter(e => e.id !== id);
    await save(next, next.entries[Math.min(index, next.entries.length - 1)] ? 'open:' + next.entries[Math.min(index, next.entries.length - 1)].id : 'add');
  }
  async function move(id, groupId, beforeId) {
    if (query || loading || saving || confirming || loadError) return;
    const next = copy(config), e = next.entries.find(x => x.id === id);
    if (!e || !next.groups.some(g => g.id === groupId) || id === beforeId) return;
    if (beforeId && !next.entries.some(x => x.id === beforeId && x.groupId === groupId)) return;
    next.entries = next.entries.filter(x => x.id !== id); e.groupId = groupId;
    let index = beforeId ? next.entries.findIndex(x => x.id === beforeId) : -1;
    if (index < 0) index = next.entries.length;
    next.entries.splice(index, 0, e); await save(next, 'open:' + id);
  }
  async function action(action, id) {
    if (action === 'open') return open(id);
    if (action === 'clear') { query = ''; kbIdx = -1; q('ql-search').value = ''; render(); q('ql-search').focus(); return; }
    if (loading || saving || confirming || loadError || !config) return;
    if (action === 'add') return edit(null, id);
    if (action === 'edit') return edit(id);
    if (action === 'delete') return remove(id);
    if (action === 'group-rename') return editGroup(id);
    if (action === 'group-delete') return remove(id, true);
    if (query) { message('请清空搜索后调整顺序。'); return; }
    if (action === 'up' || action === 'down') {
      const e = config.entries.find(x => x.id === id), peers = config.entries.filter(x => x.groupId === e.groupId), i = peers.findIndex(x => x.id === id);
      if (action === 'up' && i > 0) return move(id, e.groupId, peers[i - 1].id);
      if (action === 'down' && i < peers.length - 1) {
        const next = copy(config), a = next.entries.findIndex(x => x.id === id), b = next.entries.findIndex(x => x.id === peers[i + 1].id);
        [next.entries[a], next.entries[b]] = [next.entries[b], next.entries[a]]; return save(next, 'open:' + id);
      }
    }
    if (action === 'group-up' || action === 'group-down') {
      const next = copy(config), i = next.groups.findIndex(g => g.id === id), j = i + (action === 'group-up' ? -1 : 1);
      if (j >= 0 && j < next.groups.length) { [next.groups[i], next.groups[j]] = [next.groups[j], next.groups[i]]; await save(next, action + ':' + id); }
    }
  }
  function inferDropPrefill(file) {
    const target = window.myIDE?.fs?.pathOfDroppedFile?.(file) || file?.path || '';
    if (!target) return null;
    const isApp = /\.(exe|com|lnk|bat|cmd|vbs)$/i.test(target);
    const hasExt = /\.[a-z0-9]{1,8}$/i.test(target);
    const type = isApp ? 'app' : (hasExt ? 'file' : 'folder');
    const clean = target.replace(/[\\/]+$/, '');
    const base = clean.split(/[\\/]/).pop() || clean;
    const name = type === 'folder' ? base : base.replace(/\.[^.]+$/, '');
    return { name: [...name].slice(0, 100).join(''), type, target };
  }
  function init() {
    if (inited) return;
    inited = true;
    const root = document.createElement('section'); root.id = 'quick-launch-main'; root.className = 'hidden'; root.setAttribute('aria-label', '快速启动');
    root.innerHTML = '<header class="ql-topbar">'
      + '<div class="ql-topbar-left">'
      + '<button type="button" id="ql-back" title="返回编辑器" aria-label="返回编辑器"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8H3m4-4L3 8l4 4"/></svg></button>'
      + '<div class="ql-search-wrap"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5l3 3"/></svg><input id="ql-search" type="search" placeholder="搜索入口…" aria-label="搜索快速启动入口"><span id="ql-search-kbd" class="ql-kbd-hint" aria-hidden="true">/</span><button type="button" id="ql-search-clear" class="ql-search-clear" tabindex="-1" aria-label="清空搜索" hidden><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg></button></div>'
      + '<span id="ql-topbar-sep" class="ql-topbar-sep" aria-hidden="true" hidden></span>'
      + '<div id="ql-filter-bar" class="ql-filter-bar" hidden></div>'
      + '</div>'
      + '<div class="ql-topbar-right">'
      + '<button id="ql-add" data-focus="add" class="ql-primary" title="添加入口" aria-label="添加入口"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg><span>添加入口</span></button>'
      + '<div id="ql-more-wrap" class="ql-more-wrap"><button type="button" id="ql-more-btn" title="更多操作" aria-label="更多操作" aria-haspopup="menu" aria-expanded="false" aria-controls="ql-more-menu"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle class="fill" cx="3.5" cy="8" r="1.2"/><circle class="fill" cx="8" cy="8" r="1.2"/><circle class="fill" cx="12.5" cy="8" r="1.2"/></svg></button>'
      + '<div id="ql-more-menu" class="ql-more-menu" role="menu" aria-label="快速启动管理菜单">'
      + '<button type="button" id="ql-group-add" role="menuitem"><span class="ql-menu-ic">' + menuIconSvg('groupAdd') + '</span><span class="ql-menu-tx">添加分组</span></button>'
      + '<span class="ql-menu-sep" aria-hidden="true"></span>'
      + '<button type="button" id="ql-import" role="menuitem"><span class="ql-menu-ic">' + menuIconSvg('import') + '</span><span class="ql-menu-tx">导入</span></button>'
      + '<button type="button" id="ql-export" role="menuitem"><span class="ql-menu-ic">' + menuIconSvg('export') + '</span><span class="ql-menu-tx">导出</span></button>'
      + '<button type="button" id="ql-keys" role="menuitem"><span class="ql-menu-ic">' + menuIconSvg('key') + '</span><span class="ql-menu-tx">快捷键</span></button>'
      + '<button type="button" id="ql-reload" role="menuitem"><span class="ql-menu-ic">' + menuIconSvg('reload') + '</span><span class="ql-menu-tx">重新加载</span></button>'
      + '<span class="ql-menu-sep" aria-hidden="true"></span>'
      + '<button type="button" id="ql-config-path" class="ql-config-path" role="menuitem" title="点击复制配置文件路径"><span class="ql-menu-ic">' + menuIconSvg('copy') + '</span><span class="ql-menu-tx"></span></button>'
      + '</div></div>'
      + '</div>'
      + '</header>'
      + '<p id="ql-results" class="ql-results"></p><div id="ql-groups"></div><p id="ql-status" role="status" aria-live="polite"></p>';
    q('content').append(root);
    const setMoreOpen = next => {
      moreOpen = !!next;
      q('ql-more-wrap')?.classList.toggle('is-open', moreOpen);
      q('ql-more-btn')?.setAttribute('aria-expanded', String(moreOpen));
    };
    q('ql-more-btn').onclick = ev => { ev.stopPropagation(); setMoreOpen(!moreOpen); };
    q('ql-config-path').onclick = async () => {
      setMoreOpen(false);
      if (!configFile) return;
      try {
        if (window.MI?.copyText && await window.MI.copyText(configFile) === true) message('已复制配置路径');
      } catch {}
    };
    document.addEventListener('pointerdown', ev => { if (moreOpen && !q('ql-more-wrap')?.contains(ev.target)) setMoreOpen(false); }, true);
    q('ql-back').onclick = () => { setMoreOpen(false); window.App.backToEditor(); q('tool-quick-launch')?.focus(); };
    q('ql-add').onclick = () => { setMoreOpen(false); edit(); };
    q('ql-group-add').onclick = () => { setMoreOpen(false); editGroup(); };
    q('ql-reload').onclick = () => { setMoreOpen(false); load(); };
    q('ql-import').onclick = () => { setMoreOpen(false); importEntries(); };
    q('ql-export').onclick = () => { setMoreOpen(false); exportEntries(); };
    q('ql-keys').onclick = () => { setMoreOpen(false); if (!dialog && !saving && !confirming) window.Settings?.open('keys', '快速启动'); };
    q('ql-search-clear').onclick = () => action('clear');
    q('ql-filter-bar').onclick = ev => {
      const btn = ev.target.closest('[data-group-filter]');
      if (!btn) return;
      const g = btn.dataset.groupFilter;
      activeGroup = activeGroup === g ? '' : g;
      kbIdx = -1; render();
    };
    q('ql-search').oninput = ev => { query = ev.target.value; kbIdx = -1; render(); };
    q('ql-search').addEventListener('compositionstart', () => { composing = true; });
    q('ql-search').addEventListener('compositionend', () => { composing = false; });
    q('ql-search').onkeydown = ev => {
      if (composing || ev.isComposing || ev.keyCode === 229) return;
      const list = orderedVisible();
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        if (!list.length) return;
        ev.preventDefault();
        kbIdx = ev.key === 'ArrowDown' ? (kbIdx + 1) % list.length : (kbIdx <= 0 ? list.length - 1 : kbIdx - 1);
        syncKbHighlight(true);
        return;
      }
      if (ev.key === 'Enter') { ev.preventDefault(); const e = (kbIdx >= 0 && list[kbIdx]) || list[0]; if (e) open(e.id); }
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        if (moreOpen) { setMoreOpen(false); return; }
        action('clear');
      }
    };
    root.addEventListener('keydown', ev => {
      if (composing || ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Escape' && moreOpen) { ev.preventDefault(); ev.stopPropagation(); setMoreOpen(false); q('ql-more-btn')?.focus(); return; }
      if (ev.key === '/' && !dialog && !blockedByModal() && !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.target.matches('input,textarea,select')) {
        ev.preventDefault();
        q('ql-search').focus();
      }
    });
    q('ql-groups').onclick = ev => {
      const b = ev.target.closest('[data-action]');
      if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return;
      if (b.dataset.action === 'menu') {
        ev.stopPropagation();
        const r = b.getBoundingClientRect();
        openEntryMenu(b.dataset.id, r.right, r.bottom + 4);
        return;
      }
      action(b.dataset.action, b.dataset.id);
    };
    q('ql-groups').addEventListener('contextmenu', ev => {
      const card = ev.target.closest('.ql-card[data-entry]');
      if (!card || loading || saving || confirming || loadError) return;
      ev.preventDefault(); ev.stopPropagation();
      openEntryMenu(card.dataset.entry, ev.clientX, ev.clientY);
    });
    q('ql-groups').addEventListener('auxclick', ev => {
      if (ev.button !== 1) return;
      const openBtn = ev.target.closest('.ql-open[data-id]');
      if (!openBtn || openBtn.disabled || openBtn.getAttribute('aria-disabled') === 'true') return;
      const e = config?.entries.find(item => item.id === openBtn.dataset.id);
      if (e?.type === 'web') { ev.preventDefault(); openInInternalBrowser(e); }
    });
    q('ql-groups').addEventListener('dragstart', ev => {
      const card = ev.target.closest('[data-entry]');
      if (!card || ev.target.closest('.ql-card-tools') || query || loading || saving || confirming || loadError) { ev.preventDefault(); return; }
      dragId = card.dataset.entry; card.classList.add('is-dragging'); ev.dataTransfer.setData('text/plain', dragId); ev.dataTransfer.effectAllowed = 'move';
    });
    const clearDrop = () => q('ql-groups').querySelectorAll('.ql-drop').forEach(el => el.classList.remove('ql-drop'));
    const clearDragging = () => q('ql-groups').querySelectorAll('.ql-card.is-dragging').forEach(el => el.classList.remove('is-dragging'));
    q('ql-groups').addEventListener('dragover', ev => {
      if (dragId) {
        const target = ev.target.closest('[data-entry], [data-group]');
        if (target && !query && !loading && !saving && !confirming && !loadError) { ev.preventDefault(); clearDrop(); target.classList.add('ql-drop'); ev.dataTransfer.dropEffect = 'move'; }
        return;
      }
      if (ev.dataTransfer?.types && [...ev.dataTransfer.types].includes('Files') && !loading && !saving && !confirming && !loadError && !dialog) {
        const group = ev.target.closest('[data-group]');
        if (group) { ev.preventDefault(); clearDrop(); group.classList.add('ql-drop'); ev.dataTransfer.dropEffect = 'copy'; }
      }
    });
    q('ql-groups').addEventListener('drop', ev => {
      clearDrop();
      if (dragId) {
        ev.preventDefault();
        const group = ev.target.closest('[data-group]'), card = ev.target.closest('[data-entry]'), id = dragId;
        dragId = null; if (id && group && !query && !saving) move(id, group.dataset.group, card?.dataset.entry);
        return;
      }
      const files = ev.dataTransfer?.files;
      if (files?.length && !loading && !saving && !confirming && !loadError && !dialog) {
        const group = ev.target.closest('[data-group]');
        const prefill = inferDropPrefill(files[0]);
        if (prefill) { ev.preventDefault(); edit(null, group?.dataset.group || config?.groups[0]?.id, prefill); }
      }
    });
    q('ql-groups').addEventListener('dragend', () => { dragId = null; clearDrop(); clearDragging(); });
    window.Shortcuts?.onChanged(render);
    // 只读加载使已保存入口的应用内键位在重启后直接可用，不自动打开任何入口。
    if (api()) load();
  }
  function show() { init(); q('quick-launch-main').classList.remove('hidden'); if (!config && !loading) load(); q('ql-search').focus(); }
  function hide() { q('quick-launch-main')?.classList.add('hidden'); }
  return { init, show, hide, reload: load, canShow: ctx => !blockedByModal(ctx) || '请先关闭弹窗' };
})();
window.QuickLaunch = QuickLaunch;
window.Shortcuts?.register('tool-quick-launch', { desc: '打开快速启动', keys: [], palette: true, category: '快速启动',
  aliases: ['quick launch', '应用', '常用入口'], bindingGuard: combo => /^(ctrl|alt)\+/.test(combo) || /^f([1-9]|1[0-2])$/.test(combo),
  isEnabled: ctx => QuickLaunch.canShow(ctx),
  run: () => window.App.showTool('quick-launch') });
