// settings.js —— 设置弹窗（方案 A：分组卡片 + 二级下钻 + 全局搜索 + 渐进披露）
const Settings = (() => {
  let listening = null;
  let keysFilter = '', markdownFilter = '';
  let activeBox = null;
  let renderEpoch = 0;
  let gitBackendReqSeq = 0;
  let lastStorageNotice = null;
  let savedFlashTimer = null;

  const icon = path => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="${path}"/></svg>`;
  const svgIcon = inner => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${inner}</svg>`;
  const inlineIcon = (path, size = 12) => `<svg class="ic" style="display:inline-block;width:${size}px;height:${size}px;vertical-align:-2px;margin-right:4px" viewBox="0 0 16 16" aria-hidden="true"><path d="${path}"/></svg>`;
  const CHEV_SVG = '<svg class="ic set-fold-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>';
  const CHEV_RIGHT_SVG = '<svg class="ic set-row-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5"/></svg>';
  const BACK_CHEV_SVG = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5L5.5 8 10 12.5"/></svg>';
  const SEARCH_SVG = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9M10.5 10.5L14 14"/></svg>';
  const CHECK_SVG = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.2 6.5 11.5 12.8 4.8"/></svg>';
  const EYE_SVG = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4-6.5-4-6.5-4z"/><circle cx="8" cy="8" r="1.8"/></svg>';
  const EYE_OFF_SVG = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2l12 12M6.5 4.2A6.9 6.9 0 0 1 8 4c4.1 0 6.5 4 6.5 4a11.7 11.7 0 0 1-2.1 2.5M9.5 11.8A6.9 6.9 0 0 1 8 12c-4.1 0-6.5-4-6.5-4a11.8 11.8 0 0 1 2.4-2.7"/></svg>';
  const DSH_ICON_SVG = svgIcon('<rect x="2.5" y="2.5" width="11" height="11" rx="2.2"/><path d="M5.5 8h5M8 5.5v5"/>');

  const CAT_NAMES = {
    keys: '快捷键', font: '外观', editor: '编辑器',
    ai: 'AI 助手', dsh: 'DSH 配置',
    git: 'Git', translate: '翻译', asr: '语音转写', storage: '本地设置',
  };

  const GLOBAL_SEARCH_INDEX = [
    { cat: 'keys', title: '快捷键', kw: 'shortcut key 键位 绑定 工作台 编辑器 浏览器 markdown git 学习' },
    { cat: 'font', title: '界面主题与风格浓度', kw: '外观 主题 深色 浅色 theme L1 L2 L3 赛博 晴空', target: 'theme' },
    { cat: 'font', title: '自定义配色与主题快照', kw: '颜色 强调色 配色 color custom', fold: 'set-custom-colors' },
    { cat: 'font', title: '界面字号 / 编辑与终端字号', kw: '字体 字号 缩放 font size', target: 'font' },
    { cat: 'font', title: '桌面玩宠形象与联动', kw: '玩宠 桌宠 pet 角色 gif', fold: 'set-pet-fold' },
    { cat: 'font', title: '窗口背景图与渐变', kw: '背景 壁纸 渐变 wallpaper bg', fold: 'set-bg-fold' },
    { cat: 'editor', title: '预览标签', kw: '编辑器 tab 预览 preview' },
    { cat: 'editor', title: 'Markdown 粘贴图片', kw: 'markdown 图片 paste cos 腾讯云 assets 目录' },
    { cat: 'ai', title: '执行引擎', kw: 'ai engine harness dsh codex antigravity trae traecli workbuddy codebuddy 普通助手 standard' },
    { cat: 'ai', sub: 'engines', title: '快捷栏与进程回收', kw: '快捷栏 顶栏 引擎 显示 空闲 超时 回收 内存 进程 cli idle timeout' },
    { cat: 'ai', sub: 'eng-standard', title: '普通助手（API）', kw: 'standard api base url key 模型 服务商 协议' },
    { cat: 'ai', sub: 'eng-dsh', title: 'DeepSeek Harness 配置', kw: 'dsh dsh-cli 启动器 dsh.cmd 路径' },
    { cat: 'ai', sub: 'eng-codex', title: 'Codex 配置', kw: 'codex codex-cli 桌面端 启动器 路径' },
    { cat: 'ai', sub: 'eng-antigravity', title: 'Antigravity 配置', kw: 'antigravity agy agy.exe mcp 只读项目树 代理 proxy 路径' },
    { cat: 'ai', sub: 'eng-trae', title: 'Trae CLI 配置', kw: 'trae traecli traex 代理 proxy 沙箱 终端登录 路径' },
    { cat: 'ai', sub: 'eng-workbuddy', title: 'WorkBuddy CLI 配置', kw: 'workbuddy codebuddy 站点环境 代理 proxy 终端登录 路径' },
    { cat: 'ai', title: '访问权限', kw: '权限 permission ask auto full 确认 自动 完全' },
    { cat: 'ai', title: '自动附带当前文件 / 附加项目规范', kw: '上下文 context rules 规范 规则' },
    { cat: 'ai', sub: 'toolkits', title: '扩展工具', kw: '工具 toolkit 浏览器 browser 数据库 database 远程 ssh 服务 进程 launch 学习 study 阅读器 reader 编辑器 大纲 editor mcp' },
    { cat: 'ai', sub: 'std-more', title: '更多能力（高级 / MCP / Skills / 记忆）', kw: 'mcp skills 记忆 memory 系统提示词 行内补全 轮次 上下文窗口' },
    { cat: 'dsh', dshSection: 'chat', title: 'DSH 对话与界面', kw: 'dsh 工作步骤 收起 链接 主题 外观 字号 语言 桌面操控' },
    { cat: 'dsh', dshSection: 'models', title: 'DSH 模型与搜索', kw: 'dsh 推理 模型 搜索 抓取 api key 凭据 pi-ai deepseek' },
    { cat: 'dsh', dshSection: 'tools', title: 'DSH 工具与权限', kw: 'dsh 权限 审批 sandbox powershell mcp 子智能体 系统提示词' },
    { cat: 'dsh', dshSection: 'plugins', title: 'DSH 插件与配置包', kw: 'dsh plugin bundle 插件 配置包' },
    { cat: 'dsh', dshSection: 'other', title: 'DSH 其他配置', kw: 'dsh 其他 高级 schema' },
    { cat: 'git', title: '提交作者（用户名与邮箱）', kw: 'git author user name email 仓库' },
    { cat: 'git', title: '原生 Git 后端', kw: 'git exe path 可执行文件 探测 merge rebase' },
    { cat: 'translate', title: '翻译服务', kw: 'translate api 翻译 语言 模型 base url' },
    { cat: 'asr', title: 'Whisper 语音转写', kw: 'whisper asr vad 语言 模型 endpoint 字幕 音频' },
    { cat: 'storage', title: '本地存储与磁盘镜像', kw: '本地设置 备份 恢复 导出 导入 镜像 storage mirror' },
  ];

  const AI_ENGINES = [
    { id: 'standard', name: '普通助手', badge: 'API', desc: '使用自定义服务商与 API Key 对话和补全' },
    { id: 'dsh', name: 'DeepSeek Harness', badge: '原生', desc: '连接本机 Harness，使用原生会话、工具与 MCP' },
    { id: 'dsh-cli', name: 'DeepSeek Harness（CLI）', badge: 'CLI', desc: '独立后台常驻 DSH CLI 运行任务，无需打开桌面程序' },
    { id: 'codex', name: 'Codex（原生连接）', badge: '桌面联动', desc: '使用本机 Codex 已有登录态，盾牌菜单控权限' },
    { id: 'codex-cli', name: 'Codex（CLI）', badge: 'CLI', desc: '独立后台常驻 Codex CLI 运行任务' },
    { id: 'antigravity', name: 'Antigravity（CLI）', badge: 'CLI', desc: '连接本机 Antigravity CLI，支持双向原生会话' },
    { id: 'antigravity-desktop', name: 'Antigravity（桌面端）', badge: '跟看', desc: '实时跟看本地桌面端会话记录与产物，无需配置启动器' },
    { id: 'trae-cli', name: 'Trae（CLI）', badge: 'CLI', desc: '连接本机 Trae CLI，支持双向原生会话' },
    { id: 'workbuddy-cli', name: 'WorkBuddy（CLI）', badge: 'CLI', desc: '连接本机 WorkBuddy Code CLI，支持双向原生会话' },
  ];

  function flashSaved(msg = '已保存') {
    const el = activeBox?.querySelector('#set-saved-dot');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(savedFlashTimer);
    savedFlashTimer = setTimeout(() => {
      if (el.isConnected) el.classList.remove('show');
    }, 1500);
  }

  function setBreadcrumb(parentName = '', subTitle = '', onBack = null) {
    const backBtn = activeBox?.querySelector('#set-crumb-back');
    const parentEl = activeBox?.querySelector('#set-crumb-parent');
    const slashEl = activeBox?.querySelector('#set-crumb-slash');
    const titleEl = activeBox?.querySelector('#set-title');
    if (!backBtn || !slashEl || !titleEl) return;
    if (parentName && subTitle) {
      if (parentEl) parentEl.textContent = parentName;
      backBtn.hidden = false;
      backBtn.onclick = onBack;
      slashEl.hidden = false;
      titleEl.textContent = subTitle;
    } else {
      backBtn.hidden = true;
      backBtn.onclick = null;
      slashEl.hidden = true;
    }
  }

  function cancelListening(box = activeBox) {
    if (!box) return;
    Shortcuts.cancelCapture(box); listening = null;
    if (box.isConnected && ['keys', 'markdown'].includes(box.dataset.category)) {
      box.querySelectorAll('.listening').forEach(button => { button.classList.remove('listening'); button.textContent = '点击改键'; });
    }
  }
  const isTopModal = box => !Array.isArray(window.Modal?.stack) || !Modal.stack.length || Modal.stack.at(-1) === box;
  const isCurrentEpoch = (box, epoch, cat) => (
    activeBox === box && box.isConnected && epoch === renderEpoch && (!cat || box.dataset.category === cat)
  );
  const keysCurrent = box => activeBox === box && box.isConnected && ['keys', 'markdown'].includes(box.dataset.category) && isTopModal(box);

  const FOCUSABLE_SEL = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
  function getFocusable(root) {
    return [...root.querySelectorAll(FOCUSABLE_SEL)].filter((el) => {
      if (el.hidden || el.closest('[hidden], .hidden')) return false;
      if (el.classList.contains('sr-only') || el.getAttribute('aria-hidden') === 'true') return false;
      if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) return false;
      let p = el.parentElement;
      while (p && p !== root) {
        if (p.tagName === 'DETAILS' && !p.open) {
          const directSummary = [...p.children].find(c => c.tagName === 'SUMMARY');
          if (!directSummary || (el !== directSummary && !directSummary.contains(el))) return false;
        }
        p = p.parentElement;
      }
      return true;
    });
  }

  function setHint(text = '') {
    const hint = activeBox?.querySelector('#set-hint');
    if (!hint) return;
    hint.textContent = text;
    hint.hidden = !text;
    if (text) hint.setAttribute('role', 'status');
    else hint.removeAttribute('role');
  }

  function keyStatus(text, error = false) {
    if (error) { MI.toast(text, 'err'); return; }
    setHint(text);
  }

  function confirmKeys(title, text) {
    const pending = Modal.confirm(title, text), panel = Modal.stack.at(-1);
    if (panel && panel !== activeBox) { panel.classList.add('set-key-confirm'); panel.querySelector('.m-cancel')?.focus(); }
    return pending;
  }

  function storageIsReadOnly() {
    const h = window.SettingsStore?.health;
    return !!(h && !h.writable);
  }
  function storageDotHtml() {
    return storageIsReadOnly()
      ? '<span class="set-dot err"></span><span>存储只读告警</span>'
      : '';
  }
  function syncSideStorageFoot() {
    const el = document.getElementById('set-side-storage');
    if (!el) return;
    const html = storageDotHtml();
    el.innerHTML = html;
    el.hidden = !html;
  }

  function open(initCat, initialFilter, onClose) {
    cancelListening();
    const prevOrigin = activeBox?.isConnected ? activeBox.modalOrigin : null;
    if (activeBox?.isConnected) {
      if (Array.isArray(window.Modal?.stack) && Modal.stack.at(-1) !== activeBox) { MI.toast('请先关闭上层弹窗', 'err'); return; }
      Modal.hide();
    }
    const originEl = (prevOrigin && prevOrigin.isConnected) ? prevOrigin : document.activeElement;
    const initNavOpts = (initialFilter && typeof initialFilter === 'object' && !Array.isArray(initialFilter)) ? initialFilter : null;
    if (initialFilter !== undefined && !initNavOpts) keysFilter = initialFilter;
    renderEpoch++;
    lastStorageNotice = null;
    const box = document.createElement('div');
    activeBox = box; box.dataset.category = 'keys';
    box.id = 'set-box';
    box.tabIndex = -1;
    box.innerHTML = `
      <div class="set-body">
        <nav class="set-side" aria-label="设置分类">
          <span id="set-heading" class="sr-only">设置</span>
          <div class="set-side-search" id="set-global-search-wrap">
            ${SEARCH_SVG}
            <input id="set-global-search" type="text" placeholder="搜索设置" aria-label="搜索设置" autocomplete="off" spellcheck="false">
            <kbd class="set-search-kbd" aria-hidden="true">/</kbd>
            <button type="button" class="set-search-clear" id="set-global-search-clear" aria-label="清空全局搜索" hidden>×</button>
          </div>
          <div class="set-side-list" id="set-side-list">
            <div class="set-side-nav" id="set-side-nav">
              <div class="set-side-label">偏好</div>
              <button type="button" class="set-cat active" data-cat="keys">${icon('M2 4h12v8H2zM4 6h.1M6.5 6h.1M9 6h.1M11.5 6h.1M4 8h.1M6.5 8h.1M9 8h.1M11.5 8h.1M5 10h6')} 快捷键</button>
              <button type="button" class="set-cat" data-cat="font">${icon('M2 3h8M6 3v10M3.5 13h5M10 7h4m-2-2v8')} 外观</button>
              <button type="button" class="set-cat" data-cat="editor">${icon('M11.2 2.6l2.2 2.2-7 7-2.6.4.4-2.6z')} 编辑器</button>
              <div class="set-side-label set-side-label-gap">AI</div>
              <button type="button" class="set-cat" data-cat="ai">${icon('M8 2l1.7 4.3L14 8l-4.3 1.7L8 14l-1.7-4.3L2 8l4.3-1.7z')} AI 助手</button>
              <button type="button" class="set-cat" data-cat="dsh">${DSH_ICON_SVG} DSH 配置</button>
              <div class="set-side-label set-side-label-gap">工具与系统</div>
              <button type="button" class="set-cat" data-cat="git">${icon('M5 4v8m6-8v3c0 2-6 1-6 3M5 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2m0 10a1 1 0 1 0 0 2 1 1 0 0 0 0-2m6-10a1 1 0 1 0 0 2 1 1 0 0 0 0-2')} Git</button>
              <button type="button" class="set-cat" data-cat="translate">${icon('M2 3h8M6 2v1M4 3c0 4 2 5 5 6M8 3c0 4-2 5-6 6m7 4 2.5-7L14 13m-4-2h3')} 翻译</button>
              <button type="button" class="set-cat" data-cat="asr">${icon('M8 2a2.5 2.5 0 0 1 2.5 2.5v3a2.5 2.5 0 0 1-5 0v-3A2.5 2.5 0 0 1 8 2zM4 7.5a4 4 0 0 0 8 0M8 11.5V14M5.5 14h5')} 语音转写</button>
              <button type="button" class="set-cat" data-cat="storage">${icon('M3 2h8l2 2v10H3zM5 2v4h5V2M5 14v-4h6v4')} 本地设置</button>
            </div>
            <div class="set-side-results" id="set-global-results" role="region" aria-label="设置搜索结果" hidden></div>
          </div>
          <div class="set-side-foot" id="set-side-storage"${storageIsReadOnly() ? '' : ' hidden'}>${storageDotHtml()}</div>
        </nav>
        <div class="set-main" id="set-main">
          <div class="set-page-head">
            <div class="set-page-head-copy" id="set-head-left">
              <button type="button" class="set-crumb-btn" id="set-crumb-back" hidden>${BACK_CHEV_SVG}<span id="set-crumb-parent"></span></button>
              <span class="set-crumb-slash" id="set-crumb-slash" aria-hidden="true" hidden>/</span>
              <h2 class="set-title" id="set-title">快捷键</h2>
              <p class="set-sub" id="set-sub" hidden></p>
            </div>
            <div class="set-page-head-ops" id="set-head-ops">
              <span class="set-saved-dot" id="set-saved-dot" role="status" aria-live="polite">已保存</span>
              <nav class="set-appearance-links" id="set-appearance-links" aria-label="外观页面分区" hidden>
                <button type="button" class="set-anchor-btn" data-target="theme">主题</button>
                <button type="button" class="set-anchor-btn" data-target="font">字号</button>
                <button type="button" class="set-anchor-btn" data-target="pet">玩宠</button>
                <button type="button" class="set-anchor-btn" data-target="background">背景</button>
              </nav>
              <button type="button" class="tb-btn set-ghost-btn" id="set-reset-all">恢复全部默认</button>
            </div>
            <button type="button" class="x set-close-btn" id="set-x" aria-label="关闭" title="关闭设置 (Esc)">${icon('M4 4l8 8M12 4l-8 8')}</button>
          </div>
          <div class="set-scroll" id="set-scroll">
            <div class="set-canvas" id="set-canvas">
              <div id="set-list"></div>
            </div>
          </div>
          <div class="set-hint" id="set-hint" hidden></div>
        </div>
      </div>`;
    Modal.show(box);
    if (!box.modalOrigin || !box.modalOrigin.isConnected || box.contains(box.modalOrigin)) {
      box.modalOrigin = originEl;
    }
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'set-heading');
    document.getElementById('set-x').onclick = () => { cancelListening(box); Modal.hide(); };
    document.getElementById('set-reset-all').onclick = async () => {
      cancelListening(box);
      if (!keysCurrent(box)) return;
      if (!await confirmKeys('恢复全部默认快捷键', '清除全部自定义键位并恢复应用默认键位？入口动作默认未绑定。')) return;
      if (!keysCurrent(box)) return;
      try { Shortcuts.resetAll(); renderList(); flashSaved('已恢复默认'); keyStatus('已恢复全部默认快捷键（本地设置）；磁盘镜像状态见「本地设置」。'); }
      catch (error) { keyStatus(error.message, true); }
    };

    const scrollToSettingsTarget = (el, host = box) => {
      if (!el) return;
      const scroll = (host || document).querySelector?.('#set-scroll') || document.getElementById('set-scroll');
      if (scroll && scroll.clientHeight > 0 && typeof el.getBoundingClientRect === 'function') {
        const targetRect = el.getBoundingClientRect();
        const scrollRect = scroll.getBoundingClientRect();
        const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 16;
        scroll.scrollTop = Math.max(0, Math.round(scroll.scrollTop + targetRect.top - scrollRect.top - margin));
        return;
      }
      el.scrollIntoView?.({ block: 'start' });
    };

    const switchCat = (cat, navOpts = null) => {
      cancelListening(box);
      renderEpoch++;
      box.dataset.category = cat.dataset.cat;
      $all('.set-cat').forEach((x) => { x.classList.remove('active'); x.removeAttribute('aria-current'); });
      cat.classList.add('active');
      cat.setAttribute('aria-current', 'page');
      box.querySelector('#set-appearance-links').hidden = cat.dataset.cat !== 'font';
      setBreadcrumb();
      setSub('');
      setHint('');
      const scroll = box.querySelector('#set-scroll');
      if (scroll) scroll.scrollTop = 0;
      if (cat.dataset.cat === 'keys') {
        if (navOpts?.keyFilter !== undefined) { keysFilter = navOpts.keyFilter; keysModule = 'all'; }
        renderKeys();
      } else if (cat.dataset.cat === 'markdown') {
        renderKeys();
      } else if (cat.dataset.cat === 'font') {
        renderAppearance();
        if (navOpts?.fold) {
          const foldEl = box.querySelector('#' + navOpts.fold);
          if (foldEl) { foldEl.open = true; scrollToSettingsTarget(foldEl, box); }
        } else if (navOpts?.target) {
          const heading = box.querySelector('#set-appearance-' + navOpts.target);
          scrollToSettingsTarget(heading, box);
        }
      } else if (cat.dataset.cat === 'editor') renderEditor();
      else if (cat.dataset.cat === 'git') void renderGit();
      else if (cat.dataset.cat === 'translate') renderTranslate();
      else if (cat.dataset.cat === 'asr') renderAsr();
      else if (cat.dataset.cat === 'ai') {
        const LEGACY_FOLD_TO_SUB = {
          'ai-cfg-dsh-wrap': 'eng-dsh',
          'ai-cfg-codex-wrap': 'eng-codex',
          'ai-cfg-antigravity-wrap': 'eng-antigravity',
          'ai-cfg-trae-wrap': 'eng-trae',
          'ai-cfg-workbuddy-wrap': 'eng-workbuddy',
        };
        const targetSub = navOpts?.sub || (navOpts?.fold && LEGACY_FOLD_TO_SUB[navOpts.fold]) || null;
        renderAi(targetSub);
        if (navOpts?.fold) {
          const foldEl = box.querySelector('#' + navOpts.fold);
          if (foldEl) { if ('open' in foldEl) foldEl.open = true; scrollToSettingsTarget(foldEl, box); }
        }
      }
      else if (cat.dataset.cat === 'dsh') renderDsh(navOpts?.dshSection || null);
      else if (cat.dataset.cat === 'storage') renderStorage();
    };
    box._switchCat = (catId, navOpts = null) => {
      const target = box.querySelector(`.set-cat[data-cat="${catId}"]`);
      if (target) switchCat(target, navOpts);
    };

    // 左侧全局实时搜索（支持 / 聚焦、Esc 清空，覆盖 9 类真实设置项与快捷键动作）
    const globalSearchWrap = box.querySelector('#set-global-search-wrap');
    const globalSearchInput = box.querySelector('#set-global-search');
    const globalSearchClear = box.querySelector('#set-global-search-clear');
    const sideNavEl = box.querySelector('#set-side-nav');
    const globalResultsEl = box.querySelector('#set-global-results');

    const renderGlobalSearch = () => {
      const raw = globalSearchInput?.value || '';
      const q = raw.trim().toLowerCase();
      globalSearchWrap?.classList.toggle('has-val', !!q);
      if (globalSearchClear) globalSearchClear.hidden = !raw;
      if (!q) {
        if (sideNavEl) sideNavEl.hidden = false;
        if (globalResultsEl) { globalResultsEl.hidden = true; globalResultsEl.innerHTML = ''; }
        return;
      }
      if (sideNavEl) sideNavEl.hidden = true;
      if (!globalResultsEl) return;
      globalResultsEl.hidden = false;
      const hits = GLOBAL_SEARCH_INDEX.filter((it) => {
        const hay = `${it.title} ${it.kw || ''} ${CAT_NAMES[it.cat] || ''}`.toLowerCase();
        return hay.includes(q);
      }).map((it) => ({ ...it, subLabel: CAT_NAMES[it.cat] || '' }));

      // 同步检索真实快捷键绑定，避免搜具体动作名时漏掉
      if (typeof Shortcuts?.bindings === 'function') {
        let added = 0;
        for (const b of Shortcuts.bindings()) {
          if (added >= 6) break;
          const hay = `${b.desc || ''} ${b.id || ''} ${b.category || ''} ${(b.combos || []).join(' ')}`.toLowerCase();
          if (hay.includes(q)) {
            hits.push({
              cat: 'keys',
              title: b.desc || b.id,
              subLabel: '快捷键 · ' + (b.category || '工作台'),
              keyFilter: b.desc || b.id,
            });
            added++;
          }
        }
      }

      if (!hits.length) {
        globalResultsEl.innerHTML = '<div class="set-search-empty">无匹配项</div>';
        return;
      }
      globalResultsEl.replaceChildren();
      for (const h of hits) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'set-search-hit';
        btn.dataset.jumpCat = h.cat;
        if (h.sub) btn.dataset.jumpSub = h.sub;
        btn.innerHTML = `<span class="set-search-hit-title">${esc(h.title)}</span><span class="set-search-hit-cat">${esc(h.subLabel)}</span>`;
        btn.onclick = () => {
          globalSearchInput.value = '';
          renderGlobalSearch();
          box._switchCat(h.cat, {
            sub: h.sub || null,
            dshSection: h.dshSection || null,
            fold: h.fold || null,
            target: h.target || null,
            keyFilter: h.keyFilter,
          });
        };
        globalResultsEl.appendChild(btn);
      }
    };

    globalSearchInput?.addEventListener('input', renderGlobalSearch);
    globalSearchInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && globalSearchInput.value) {
        e.preventDefault();
        e.stopPropagation();
        globalSearchInput.value = '';
        renderGlobalSearch();
      } else if (e.key === 'Enter') {
        const firstHit = globalResultsEl?.querySelector('.set-search-hit');
        if (firstHit) { e.preventDefault(); firstHit.click(); }
      }
    });
    if (globalSearchClear) {
      globalSearchClear.onclick = () => {
        globalSearchInput.value = '';
        renderGlobalSearch();
        globalSearchInput.focus({ preventScroll: true });
      };
    }

    const category = initCat === 'theme' ? 'font' : initCat;
    keysModule = 'all';
    const initialTab = category && box.querySelector('.set-cat[data-cat="' + category + '"]');
    if (initialTab) switchCat(initialTab, initNavOpts);
    else if (category === 'markdown') {
      const keysTab = box.querySelector('.set-cat[data-cat="keys"]');
      if (keysTab) switchCat(keysTab);
      box.dataset.category = 'markdown';
      renderKeys();
    }
    $all('.set-cat[data-cat]').forEach((cat) => { cat.onclick = () => switchCat(cat); });

    const onKey = (e) => {
      if (!box.isConnected || !isTopModal(box)) return;
      if (e.key === 'Tab') {
        const focusables = getFocusable(box);
        if (!focusables.length) {
          e.preventDefault();
          box.focus?.({ preventScroll: true });
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (!box.contains(active)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus({ preventScroll: true });
        } else if (e.shiftKey && (active === first || active === box)) {
          e.preventDefault();
          last.focus({ preventScroll: true });
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus({ preventScroll: true });
        }
        return;
      }
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !listening && !Shortcuts.isCapturing?.()) {
        const t = e.target;
        const inField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
        if (!inField && globalSearchInput && globalSearchInput.isConnected) {
          e.preventDefault();
          globalSearchInput.focus({ preventScroll: true });
          globalSearchInput.select?.();
          return;
        }
      }
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || (t.closest && t.closest('.set-main')))) return;
      e.preventDefault();
      const cats = $all('.set-cat[data-cat]');
      const cur = cats.findIndex((c) => c.classList.contains('active'));
      const next = e.key === 'ArrowDown' ? Math.min(cats.length - 1, cur + 1) : Math.max(0, cur - 1);
      if (next !== cur) {
        switchCat(cats[next]);
        if (t?.closest?.('.set-side')) cats[next].focus({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', onKey);
    const disposeActions = Shortcuts.onChanged(() => { if (keysCurrent(box)) renderList(); });
    let disposed = false;
    const clean = () => {
      if (disposed) return;
      disposed = true;
      renderEpoch++;
      clearTimeout(savedFlashTimer); savedFlashTimer = null;
      cancelListening(box);
      const doc = box.ownerDocument || (typeof document !== 'undefined' ? document : null);
      doc?.removeEventListener('keydown', onKey);
      disposeActions();
      mo.disconnect();
      if (activeBox === box) activeBox = null;
      const beforeFocus = doc?.activeElement || null;
      onClose?.();
      const afterFocus = doc?.activeElement || null;
      const customFocused = afterFocus && afterFocus !== beforeFocus && afterFocus !== doc?.body && afterFocus !== doc?.documentElement;
      const origin = box.modalOrigin;
      const modalObj = doc?.defaultView?.Modal;
      if (doc && doc.defaultView && !customFocused && origin && origin.isConnected && typeof origin.focus === 'function'
          && !origin.closest?.('.hidden,[hidden]')
          && !(origin.style && (origin.style.display === 'none' || origin.style.visibility === 'hidden'))) {
        const topModal = Array.isArray(modalObj?.stack) ? modalObj.stack.at(-1) : null;
        if (!topModal || topModal.contains(origin)) {
          try { origin.focus({ preventScroll: true }); } catch {}
        }
      }
    };
    // app.js 在 document capture 阶段拦截 Escape 并优先调用 top.onModalCancel；
    // 若全局搜索（或当前聚焦的页内搜索）非空，首次 Esc 先清空搜索并保留弹窗，再次 Esc 才关闭。
    box.onModalCancel = () => {
      if (globalSearchInput && globalSearchInput.value) {
        globalSearchInput.value = '';
        renderGlobalSearch();
        return;
      }
      const active = document.activeElement;
      if (active && active.id === 'set-keys-filter' && active.value) {
        active.value = '';
        if (box.dataset.category === 'markdown') markdownFilter = '';
        else keysFilter = '';
        const clr = document.getElementById('set-keys-clear');
        if (clr) clr.hidden = true;
        renderList();
        return;
      }
      if (active && active.id === 'dsh-search' && active.value) {
        const clr = document.getElementById('dsh-search-clear');
        if (clr) { clr.click(); return; }
      }
      cancelListening(box);
      Modal.hide();
    };
    box.onModalHide = clean;
    const mo = new MutationObserver(() => {
      if (!box.isConnected) clean();
      else if (!keysCurrent(box) && listening) cancelListening(box);
    });
    const host = box.parentNode || document.getElementById('modal-mask') || document.body;
    mo.observe(host, { childList: true });
    if (!initialTab) renderKeys();
    const activeCat = box.querySelector('.set-cat.active');
    activeCat?.setAttribute('aria-current', 'page');
    if (!box.contains(document.activeElement)) {
      (activeCat || box).focus?.({ preventScroll: true });
    }
    return box;
  }

  function editShortcut(id, invoker) {
    const binding = Shortcuts.bindings().find(binding => binding.id === id);
    if (!binding) return;
    const box = open('keys', binding.desc, () => { if (invoker?.isConnected) invoker.focus({ preventScroll: true }); });
    if (box && keysCurrent(box)) { startListen(id); box.querySelector('.set-combo')?.focus(); }
  }

  function $all(sel) { return [...document.querySelectorAll(sel)]; }
  const KEY_MODULE_ORDER = ['工作台', '工具窗口', '项目', '文件', '编辑器', 'Markdown', 'Git', '浏览器', '学习工作台', '桌面玩宠'];
  let keysModule = 'all';
  function clearKeysFilter() {
    document.getElementById('set-keys-toolbar')?.remove();
    document.getElementById('set-keys-filter-wrap')?.remove();
    document.getElementById('set-keys-filter')?.remove();
    document.getElementById('set-keys-modules')?.remove();
    document.getElementById('set-dsh-toolbar')?.remove();
    document.getElementById('dsh-search-wrap')?.remove();
  }
  function formatKeyParts(combo) {
    return String(combo || '').split('+').map(part => {
      const k = part.trim();
      const lower = k.toLowerCase();
      if (lower === 'ctrl') return 'Ctrl';
      if (lower === 'shift') return 'Shift';
      if (lower === 'alt') return 'Alt';
      if (lower === 'meta') return 'Meta';
      if (lower === 'escape') return 'Esc';
      if (lower === 'enter') return 'Enter';
      if (lower === 'tab') return 'Tab';
      if (lower === 'arrowup') return '↑';
      if (lower === 'arrowdown') return '↓';
      if (lower === 'arrowleft') return '←';
      if (lower === 'arrowright') return '→';
      return k.length === 1 ? k.toUpperCase() : k;
    }).filter(Boolean);
  }
  function setSub(text) {
    const el = document.getElementById('set-sub');
    if (!el) return;
    el.textContent = text || '';
    el.hidden = !text;
  }

  // 左文右控 Switch 行（卡片内标准一行）
  function switchRowHtml(id, checked, title, note, extraAttr = '') {
    return `<label class="set-item set-toggle set-switch-row" for="${id}">
      <span class="set-toggle-copy">
        <span class="set-toggle-title">${title}</span>
        ${note ? `<span class="set-toggle-note">${note}</span>` : ''}
      </span>
      <span class="set-sw">
        <input id="${id}" type="checkbox" ${checked ? 'checked' : ''} ${extraAttr}>
        <span class="set-sw-track" aria-hidden="true"></span>
      </span>
    </label>`;
  }

  // ---------- 快捷键视图（页头内联搜索 + 整行横向模块快筛条 + 按模块分组卡片） ----------
  function renderKeys() {
    document.getElementById('set-dsh-toolbar')?.remove();
    document.getElementById('dsh-search-wrap')?.remove();
    const markdown = activeBox?.dataset.category === 'markdown';
    setBreadcrumb();
    document.getElementById('set-title').textContent = markdown ? 'Markdown 快捷键' : '快捷键';
    setSub('');
    setHint('');
    const resetAllBtn = document.getElementById('set-reset-all');
    resetAllBtn.classList.toggle('hidden', markdown);
    const scroll = document.getElementById('set-scroll');
    const headOps = document.getElementById('set-head-ops');

    // 页内搜索框移入页头右侧（紧邻 #set-reset-all）
    if (!document.getElementById('set-keys-filter')) {
      const wrap = document.createElement('div');
      wrap.id = 'set-keys-filter-wrap';
      wrap.className = 'set-inline-search';
      wrap.innerHTML = SEARCH_SVG;
      const filter = document.createElement('input');
      filter.id = 'set-keys-filter';
      filter.type = 'text';
      filter.placeholder = '搜索动作或键位…';
      filter.setAttribute('aria-label', '搜索快捷键');
      filter.autocomplete = 'off';
      filter.spellcheck = false;
      filter.value = markdown ? markdownFilter : keysFilter;
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.id = 'set-keys-clear';
      clearBtn.className = 'set-keys-clear';
      clearBtn.setAttribute('aria-label', '清空搜索');
      clearBtn.textContent = '×';
      clearBtn.hidden = !filter.value;
      const syncClear = () => { clearBtn.hidden = !filter.value; };
      filter.addEventListener('input', () => {
        if (activeBox?.dataset.category === 'markdown') markdownFilter = filter.value;
        else keysFilter = filter.value;
        syncClear();
        renderList();
      });
      filter.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && filter.value) {
          e.preventDefault();
          e.stopPropagation();
          filter.value = '';
          if (activeBox?.dataset.category === 'markdown') markdownFilter = '';
          else keysFilter = '';
          syncClear();
          renderList();
        }
      });
      clearBtn.onclick = () => {
        filter.value = '';
        if (activeBox?.dataset.category === 'markdown') markdownFilter = '';
        else keysFilter = '';
        syncClear();
        renderList();
        filter.focus({ preventScroll: true });
      };
      wrap.append(filter, clearBtn);
      if (headOps && resetAllBtn && headOps.contains(resetAllBtn)) headOps.insertBefore(wrap, resetAllBtn);
      else if (headOps) headOps.appendChild(wrap);
    }

    // 整条 #set-keys-toolbar 100% 留给横向模块分类快筛条 #set-keys-modules
    if (markdown) {
      document.getElementById('set-keys-toolbar')?.remove();
    } else if (!document.getElementById('set-keys-toolbar')) {
      const toolbar = document.createElement('div');
      toolbar.id = 'set-keys-toolbar';
      toolbar.className = 'set-keys-toolbar set-sub-toolbar';
      const inner = document.createElement('div');
      inner.className = 'set-keys-toolbar-inner set-sub-toolbar-inner';
      toolbar.appendChild(inner);
      if (scroll?.parentElement) scroll.parentElement.insertBefore(toolbar, scroll);
    }

    const filterEl = document.getElementById('set-keys-filter');
    if (filterEl) filterEl.value = markdown ? markdownFilter : keysFilter;
    const clearEl = document.getElementById('set-keys-clear');
    if (clearEl && filterEl) clearEl.hidden = !filterEl.value;
    renderList();
  }

  // ---------- 编辑器视图 ----------
  function renderEditor() {
    clearKeysFilter();
    document.getElementById('set-title').textContent = '编辑器';
    setSub('');
    document.getElementById('set-reset-all').classList.add('hidden');
    setHint('');
    const list = document.getElementById('set-list');
    list.innerHTML = `<section class="set-group">
      <div class="set-group-head"><h3 class="set-group-title">标签页</h3></div>
      <div class="set-card">
        ${switchRowHtml('preview-tabs-setting', Viewer.previewEnabled(), '单击使用预览标签', '')}
      </div>
    </section>`;
    const input = list.querySelector('#preview-tabs-setting');
    input.onchange = () => { Viewer.setPreviewEnabled(input.checked); input.checked = Viewer.previewEnabled(); flashSaved(); };
    renderPasteImage(list);
  }

  function renderPasteImage(list) {
    const def = { secretId: '', secretKey: '', bucket: '', region: '', prefix: '', publicBase: '' };
    const current = window.MdPasteImage?.readSetting?.() || { mode: 'project', dir: '', cos: def };
    const cos = current.cos || def;
    const section = document.createElement('section');
    section.className = 'set-group';
    const MODES = [
      ['project', '项目 assets/'],
      ['assets', '笔记旁'],
      ['custom', '固定目录'],
      ['cos', '腾讯云 COS'],
    ];
    section.innerHTML = `
      <div class="set-group-head"><h3 class="set-group-title">Markdown 粘贴图片</h3></div>
      <div class="set-card">
        <div class="set-item">
          <div class="set-item-copy">
            <div class="set-toggle-title">图片保存位置</div>
            <div class="set-toggle-note" id="paste-img-hint"></div>
          </div>
          <div class="set-seg" role="radiogroup" aria-label="粘贴图片的保存位置">
            ${MODES.map(([v, label]) => `
              <label class="set-seg-opt ${current.mode === v ? 'active' : ''}">
                <input type="radio" name="paste-img-mode" value="${v}" ${current.mode === v ? 'checked' : ''}>
                <span>${label}</span>
              </label>`).join('')}
          </div>
        </div>
        <div class="set-card-pad set-subpanel" id="paste-img-dir-row">
          <div class="set-field">
            <label class="m-label" for="paste-img-dir">目标目录</label>
            <div class="set-input-row">
              <input id="paste-img-dir" class="m-input" type="text" placeholder="选择同步盘或固定图片目录…" value="${esc(current.dir || '')}">
              <button type="button" class="tb-btn" id="paste-img-dir-pick">选择目录…</button>
            </div>
          </div>
        </div>
        <div id="paste-img-cos" class="set-card-pad set-subpanel">
          <div class="set-grid-2">
            <div class="set-field"><label class="m-label" for="cos-secret-id">SecretId</label><input id="cos-secret-id" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.secretId || '')}" placeholder="AKID..."></div>
            <div class="set-field"><label class="m-label" for="cos-secret-key">SecretKey</label><input id="cos-secret-key" class="m-input" type="password" autocomplete="off" value="${esc(cos.secretKey || '')}" placeholder="仅存本机"></div>
            <div class="set-field"><label class="m-label" for="cos-bucket">Bucket</label><input id="cos-bucket" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.bucket || '')}" placeholder="my-bucket-1250000000"></div>
            <div class="set-field"><label class="m-label" for="cos-region">Region</label><input id="cos-region" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.region || '')}" placeholder="ap-guangzhou"></div>
            <div class="set-field"><label class="m-label" for="cos-prefix">对象前缀（可选）</label><input id="cos-prefix" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.prefix || '')}" placeholder="notes/images"></div>
            <div class="set-field"><label class="m-label" for="cos-public-base">自定义域名（可选）</label><input id="cos-public-base" class="m-input" type="text" autocomplete="off" spellcheck="false" value="${esc(cos.publicBase || '')}" placeholder="https://img.example.com"></div>
          </div>
          <div class="set-button-row"><button type="button" class="tb-btn" id="cos-test">测试上传</button><span class="set-note set-inline-status-msg" id="cos-test-result" role="status" style="margin:0"></span></div>
        </div>
      </div>`;
    list.appendChild(section);

    const dirInput = section.querySelector('#paste-img-dir');
    const dirRow = section.querySelector('#paste-img-dir-row');
    const cosBox = section.querySelector('#paste-img-cos');
    const hint = section.querySelector('#paste-img-hint');
    const cosFields = {
      secretId: section.querySelector('#cos-secret-id'),
      secretKey: section.querySelector('#cos-secret-key'),
      bucket: section.querySelector('#cos-bucket'),
      region: section.querySelector('#cos-region'),
      prefix: section.querySelector('#cos-prefix'),
      publicBase: section.querySelector('#cos-public-base'),
    };
    const modeOf = () => section.querySelector('input[name="paste-img-mode"]:checked')?.value || 'project';
    const cosValue = () => Object.fromEntries(Object.entries(cosFields).map(([k, el]) => [k, el.value.trim()]));

    const refreshHint = () => {
      const mode = modeOf();
      section.querySelectorAll('.set-seg-opt').forEach(opt => opt.classList.toggle('active', opt.querySelector('input').value === mode));
      dirRow.hidden = mode !== 'custom';
      cosBox.hidden = mode !== 'cos';
      const hintText = mode === 'custom' && dirInput.value ? dirInput.value : '';
      hint.textContent = hintText;
      hint.hidden = !hintText;
    };
    const persist = () => {
      window.MdPasteImage?.writeSetting?.({ mode: modeOf(), dir: dirInput.value.trim(), cos: cosValue() });
      refreshHint();
      flashSaved();
    };
    for (const radio of section.querySelectorAll('input[name="paste-img-mode"]')) radio.addEventListener('change', persist);
    dirInput.addEventListener('change', persist);
    for (const el of Object.values(cosFields)) el.addEventListener('change', persist);
    section.querySelector('#paste-img-dir-pick').onclick = async () => {
      try {
        const dir = await window.myIDE.fs.openFolder?.();
        if (!dir) return;
        dirInput.value = dir;
        persist();
      } catch (error) { MI.toast('选择目录失败：' + (error?.message || error), 'err'); }
    };
    const editorBox = activeBox;
    const editorEpoch = renderEpoch;
    section.querySelector('#cos-test').onclick = async (event) => {
      const btn = event.currentTarget;
      if (btn.disabled) return;
      const result = section.querySelector('#cos-test-result');
      const cfg = cosValue();
      btn.disabled = true;
      result.textContent = '正在测试…';
      result.classList.remove('is-ok', 'is-err');
      const probe = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      try {
        const r = await window.myIDE.cosUpload?.({ ...cfg, key: (cfg.prefix ? cfg.prefix.replace(/^\/+|\/+$/g, '') + '/' : '') + 'myide-test.png', body: probe, contentType: 'image/png' });
        if (!isCurrentEpoch(editorBox, editorEpoch, 'editor') || !result.isConnected) return;
        if (r?.ok) {
          result.textContent = '上传成功：' + r.url;
          result.classList.add('is-ok');
        } else {
          throw Error(r?.error || '未知错误');
        }
      } catch (error) {
        if (!isCurrentEpoch(editorBox, editorEpoch, 'editor') || !result.isConnected) return;
        result.textContent = '上传测试失败：' + (error?.message || error);
        result.classList.add('is-err');
      } finally {
        if (btn.isConnected) btn.disabled = false;
      }
    };
    refreshHint();
  }

  // ---------- 外观视图（迷你 IDE 主题预览卡 + 极简字号步进器） ----------
  function renderAppearance() {
    clearKeysFilter();
    document.getElementById('set-title').textContent = '外观';
    setSub('');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list');
    const theme = document.createElement('div');
    const options = document.createElement('div');
    list.replaceChildren(theme, options);
    renderTheme(theme);
    renderAppearanceOptions(options);
    document.getElementById('set-appearance-links').onclick = event => {
      const target = event.target.closest('button[data-target]')?.dataset.target;
      if (!target) return;
      const heading = list.querySelector('#set-appearance-' + target);
      if (!heading) return;
      if (target === 'background') {
        const fold = heading.closest('details');
        if (fold) fold.open = true;
      }
      const scroll = (activeBox || document).querySelector?.('#set-scroll') || document.getElementById('set-scroll');
      if (scroll && scroll.clientHeight > 0 && typeof heading.getBoundingClientRect === 'function') {
        const targetRect = heading.getBoundingClientRect();
        const scrollRect = scroll.getBoundingClientRect();
        const margin = parseFloat(getComputedStyle(heading).scrollMarginTop) || 16;
        scroll.scrollTop = Math.max(0, Math.round(scroll.scrollTop + targetRect.top - scrollRect.top - margin));
      } else {
        heading.scrollIntoView?.({ block: 'start' });
      }
      heading.focus({ preventScroll: true });
    };
  }

  function renderAppearanceOptions(list) {
    let size = 13;
    try { size = parseInt(localStorage.getItem('myide-editor-font') || '13', 10) || 13; } catch {}
    let uiSize = window.App?.getUiFont?.() || 13;
    try {
      if (!window.App?.getUiFont) {
        uiSize = parseInt(localStorage.getItem('myide-ui-font') || localStorage.getItem('myide-tool-font') || '13', 10) || 13;
      }
    } catch {}
    uiSize = Math.max(11, Math.min(18, uiSize));
    const bg = window.Bg ? Bg.get() : { path: '', opacity: 0.15 };
    const bgOp = Math.round(bg.opacity * 100);
    const GRAD_NAMES = { dusk: '暮色', ocean: '深海', forest: '墨绿', ember: '暖霞', galaxy: '星空', blossom: '粉黛' };
    const bgSummary = bg.path && bg.path.indexOf('grad:') !== 0
      ? bg.path.replace(/^.*[\\/]/, '')
      : (bg.path ? '渐变：' + (GRAD_NAMES[bg.path.slice(5)] || bg.path.slice(5)) : '未设置');
    list.innerHTML = `
      <div class="set-group">
        <div class="set-group-head"><h3 class="set-group-title">排版与字号</h3></div>
        <div class="set-card">
          <div class="set-item">
            <div class="set-item-copy">
              <div class="set-toggle-title" id="set-appearance-ui-font" tabindex="-1">界面字号</div>
            </div>
            <div class="set-item-ctrl">
              <input id="ui-font-size-range" class="sr-only" type="range" min="11" max="18" step="1" value="${uiSize}" tabindex="-1" aria-hidden="true">
              <div class="set-stepper" role="group" aria-label="界面字号">
                <button type="button" class="st-step" id="ui-font-dec" ${uiSize <= 11 ? 'disabled' : ''} aria-label="减小界面字号">${icon('M3.5 8h9')}</button>
                <button type="button" class="st-val" id="ui-font-reset" title="点击恢复默认 13px"><span id="ui-font-size-val">${uiSize}</span>px</button>
                <button type="button" class="st-step" id="ui-font-inc" ${uiSize >= 18 ? 'disabled' : ''} aria-label="增大界面字号">${icon('M8 3.5v9M3.5 8h9')}</button>
              </div>
            </div>
          </div>
          <div class="set-item">
            <div class="set-item-copy">
              <div class="set-toggle-title" id="set-appearance-font" tabindex="-1">编辑与终端字号</div>
            </div>
            <div class="set-item-ctrl">
              <input id="font-size-range" class="sr-only" type="range" min="10" max="20" step="1" value="${size}" tabindex="-1" aria-hidden="true">
              <div class="set-stepper" role="group" aria-label="编辑与终端字号">
                <button type="button" class="st-step" id="font-dec" ${size <= 10 ? 'disabled' : ''} aria-label="减小字号">${icon('M3.5 8h9')}</button>
                <button type="button" class="st-val" id="font-reset" title="点击恢复默认 13px"><span id="font-size-val">${size}</span>px</button>
                <button type="button" class="st-step" id="font-inc" ${size >= 20 ? 'disabled' : ''} aria-label="增大字号">${icon('M8 3.5v9M3.5 8h9')}</button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="set-group">
        <div class="set-group-head"><h3 class="set-group-title" id="set-appearance-pet" tabindex="-1">桌面玩宠</h3></div>
        <div class="set-card">
          ${switchRowHtml('pet-enable', !!(window.Pet && Pet.isOn()), '桌面玩宠', '')}
          <details class="set-fold" id="set-pet-fold">
            <summary id="set-pet-summary">${CHEV_SVG} 玩宠形象与联动设置 <span class="set-fold-meta" id="set-pet-fold-meta">星音 · 中 60px · 仅响应事件</span></summary>
            <div class="set-fold-body">
              <div class="pet-gallery" id="set-pet-gallery" role="group" aria-label="选择桌面玩宠角色包"></div>
              <div class="pet-states-strip" id="set-pet-states-strip">
                <div class="pet-states-head">
                  <span id="set-pet-states-title">当前角色状态预览（点击实时切换）</span>
                  <span class="set-fold-meta" id="set-pet-mood-tag">idle</span>
                </div>
                <div class="pet-states-grid" id="set-pet-states-grid"></div>
              </div>
              <div class="pet-set-rows">
                <div class="pet-set-row pet-set-row-size">
                  <div class="set-item-copy">
                    <div class="set-toggle-title">尺寸</div>
                  </div>
                  <div class="pet-size-controls">
                    <div class="set-seg" id="set-pet-size" role="radiogroup" aria-label="玩宠尺寸预设">
                      <button type="button" class="set-seg-opt" data-size="48"><span>小</span></button>
                      <button type="button" class="set-seg-opt" data-size="60"><span>中</span></button>
                      <button type="button" class="set-seg-opt" data-size="76"><span>大</span></button>
                      <button type="button" class="set-seg-opt" data-size="108"><span>超大</span></button>
                    </div>
                    <div class="pet-range-wrap">
                      <input type="range" id="set-pet-size-range" min="36" max="160" step="2" value="60" aria-label="桌面玩宠尺寸滑块">
                      <span class="pet-range-val" id="set-pet-size-val">60px</span>
                    </div>
                  </div>
                </div>
                <div class="pet-set-row">
                  <div class="set-item-copy">
                    <div class="set-toggle-title">透明度</div>
                  </div>
                  <div class="pet-range-wrap">
                    <input type="range" id="set-pet-opacity" min="40" max="100" step="5" value="100" aria-label="桌面玩宠透明度">
                    <span class="pet-range-val" id="set-pet-opacity-val">100%</span>
                  </div>
                </div>
                <div class="pet-set-row">
                  <div class="set-item-copy">
                    <div class="set-toggle-title">动效档位</div>
                  </div>
                  <div class="set-seg" id="set-pet-motion" role="radiogroup" aria-label="玩宠动效档位">
                    <button type="button" class="set-seg-opt" data-motion="off"><span>关闭动画</span></button>
                    <button type="button" class="set-seg-opt" data-motion="event"><span>仅响应事件</span></button>
                    <button type="button" class="set-seg-opt" data-motion="breathe"><span>常驻轻呼吸</span></button>
                  </div>
                </div>
              </div>
              <div class="pet-sub-toggles">
                <label class="pet-sub-chip" for="set-pet-link-ai">
                  <span>AI 状态与审批提醒</span>
                  <span class="set-sw"><input id="set-pet-link-ai" type="checkbox" checked><span class="set-sw-track" aria-hidden="true"></span></span>
                </label>
                <label class="pet-sub-chip" for="set-pet-link-err">
                  <span>报错委屈反馈</span>
                  <span class="set-sw"><input id="set-pet-link-err" type="checkbox" checked><span class="set-sw-track" aria-hidden="true"></span></span>
                </label>
                <label class="pet-sub-chip" for="set-pet-link-git">
                  <span>Git 提交庆祝</span>
                  <span class="set-sw"><input id="set-pet-link-git" type="checkbox" checked><span class="set-sw-track" aria-hidden="true"></span></span>
                </label>
                <label class="pet-sub-chip" for="set-pet-auto-sleep">
                  <span>空闲自动打盹</span>
                  <span class="set-sw"><input id="set-pet-auto-sleep" type="checkbox" checked><span class="set-sw-track" aria-hidden="true"></span></span>
                </label>
              </div>
              <details class="pet-pack-fold" id="set-pet-pack-fold">
                <summary id="set-pet-pack-summary">${CHEV_SVG} 自配多状态图片 / GIF 角色包 <span class="set-fold-meta" id="set-pet-pack-meta">未配置</span></summary>
                <div class="pet-pack-fold-body">
                  <div class="pet-pack-meta-row">
                    <label class="pet-pack-name-label" for="set-pet-pack-name">
                      <span>包名称</span>
                      <input type="text" class="pet-pack-name-input" id="set-pet-pack-name" value="自定义角色包" maxlength="24">
                    </label>
                    <label class="pet-pack-autobg-label" for="set-pet-pack-autobg">
                      <input type="checkbox" id="set-pet-pack-autobg" checked>
                      <span>静态图自动去纯白底（GIF 保留动画）</span>
                    </label>
                  </div>
                  <div class="pet-pack-batch-drop" id="set-pet-batch-drop">
                    <div class="pet-pack-batch-copy">
                      <div class="pet-pack-batch-title">一次拖入多张表情包 / GIF，按文件名自动归槽</div>
                      <div class="pet-pack-batch-sub">支持含 idle / happy / think / wait / err / sleep / blink 关键词，或拖进下方指定槽位</div>
                    </div>
                    <input type="file" id="set-pet-batch-input" accept="image/*,.svg,.webp,.gif" multiple hidden>
                    <button type="button" class="tb-btn" id="set-pet-batch-pick">批量选图…</button>
                  </div>
                  <div class="pet-slot-grid" id="set-pet-slot-grid"></div>
                  <div class="set-button-row">
                    <button type="button" class="tb-btn primary" id="set-pet-pack-apply" disabled>应用自定义包为当前玩宠</button>
                  </div>
                </div>
              </details>
              <div class="pet-custom-path" id="set-pet-custom-path" hidden></div>
              <div class="set-button-row">
                <button type="button" class="tb-btn primary" id="pet-pick-custom">导入待机主图 / GIF…</button>
                <button type="button" class="tb-btn" id="pet-clear-custom" disabled>清空自定义包</button>
                <span class="spacer"></span>
                <button type="button" class="tb-btn" id="pet-reset-pos">重置默认位置</button>
              </div>
            </div>
          </details>
        </div>
      </div>
      <div class="set-group">
        <div class="set-group-head"><h3 class="set-group-title">背景</h3></div>
        <div class="set-card">
          <details class="set-fold set-fold-first" id="set-bg-fold" ${bg.path ? 'open' : ''}>
            <summary id="set-appearance-background" tabindex="-1">${CHEV_SVG} 窗口背景图与渐变 <span class="set-fold-meta set-hint-path">${esc(bgSummary)}</span></summary>
            <div class="set-fold-body">
              <div class="set-button-row" style="margin-top:0">
                <button type="button" class="tb-btn primary" id="bg-pick">${icon('M2 3h12v10H2zM2 10l3-3 3 3 2-2 4 4M10 5h.1')} 选择图片…</button>
                <button type="button" class="tb-btn" id="bg-clear">清除</button>
                <span class="spacer"></span>
                <div class="bg-fit-opts">
                  <button type="button" class="bg-fit-opt ${bg.fit === 'cover' ? 'sel' : ''}" data-fit="cover" ${bg.path ? '' : 'disabled'} title="缩放至铺满窗口">铺满</button>
                  <button type="button" class="bg-fit-opt ${bg.fit === 'contain' ? 'sel' : ''}" data-fit="contain" ${bg.path ? '' : 'disabled'} title="完整显示图片">完整</button>
                  <button type="button" class="bg-fit-opt ${bg.fit === 'tile' ? 'sel' : ''}" data-fit="tile" ${bg.path ? '' : 'disabled'} title="按原图平铺">平铺</button>
                </div>
              </div>
              <div class="grad-opts">
                <button type="button" class="grad-opt ${bg.path === 'grad:dusk' ? 'sel' : ''}" data-grad="dusk">暮色</button>
                <button type="button" class="grad-opt ${bg.path === 'grad:ocean' ? 'sel' : ''}" data-grad="ocean">深海</button>
                <button type="button" class="grad-opt ${bg.path === 'grad:forest' ? 'sel' : ''}" data-grad="forest">墨绿</button>
                <button type="button" class="grad-opt ${bg.path === 'grad:ember' ? 'sel' : ''}" data-grad="ember">暖霞</button>
                <button type="button" class="grad-opt ${bg.path === 'grad:galaxy' ? 'sel' : ''}" data-grad="galaxy">星空</button>
                <button type="button" class="grad-opt ${bg.path === 'grad:blossom' ? 'sel' : ''}" data-grad="blossom">粉黛</button>
              </div>
              <div class="set-grid-2" style="margin-top:12px">
                <div class="set-field">
                  <label class="m-label" for="bg-op-range">透明度 <span class="set-mono-plain"><span id="bg-op-val">${bgOp}</span>%</span></label>
                  <input id="bg-op-range" type="range" min="5" max="50" step="1" value="${bgOp}" ${bg.path ? '' : 'disabled'}>
                </div>
                <div class="set-field">
                  <label class="m-label" for="bg-pos-sel">对齐位置</label>
                  <select id="bg-pos-sel" ${bg.path ? '' : 'disabled'}>
                    <option value="center" ${bg.pos === 'center' ? 'selected' : ''}>居中</option>
                    <option value="top" ${bg.pos === 'top' ? 'selected' : ''}>顶部居中</option>
                    <option value="bottom" ${bg.pos === 'bottom' ? 'selected' : ''}>底部居中</option>
                    <option value="left" ${bg.pos === 'left' ? 'selected' : ''}>左侧居中</option>
                    <option value="right" ${bg.pos === 'right' ? 'selected' : ''}>右侧居中</option>
                    <option value="top left" ${bg.pos === 'top left' ? 'selected' : ''}>左上</option>
                    <option value="top right" ${bg.pos === 'top right' ? 'selected' : ''}>右上</option>
                    <option value="bottom left" ${bg.pos === 'bottom left' ? 'selected' : ''}>左下</option>
                    <option value="bottom right" ${bg.pos === 'bottom right' ? 'selected' : ''}>右下</option>
                  </select>
                </div>
              </div>
            </div>
          </details>
        </div>
      </div>`;

    const uiRange = document.getElementById('ui-font-size-range');
    const uiDecBtn = document.getElementById('ui-font-dec');
    const uiIncBtn = document.getElementById('ui-font-inc');
    const uiValSpan = document.getElementById('ui-font-size-val');
    const applyUiFontSetting = (v) => {
      const clamped = Math.max(11, Math.min(18, parseInt(v, 10) || 13));
      uiSize = clamped;
      uiRange.value = clamped;
      uiValSpan.textContent = clamped;
      uiDecBtn.disabled = clamped <= 11;
      uiIncBtn.disabled = clamped >= 18;
      if (window.App?.setUiFont) window.App.setUiFont(clamped);
      flashSaved();
    };
    uiRange.addEventListener('input', () => applyUiFontSetting(uiRange.value));
    uiDecBtn.onclick = () => applyUiFontSetting(uiSize - 1);
    uiIncBtn.onclick = () => applyUiFontSetting(uiSize + 1);
    document.getElementById('ui-font-reset').onclick = () => applyUiFontSetting(13);

    const range = document.getElementById('font-size-range');
    const decBtn = document.getElementById('font-dec');
    const incBtn = document.getElementById('font-inc');
    const valSpan = document.getElementById('font-size-val');
    const applyFont = (v) => {
      const clamped = Math.max(10, Math.min(20, parseInt(v, 10) || 13));
      size = clamped;
      range.value = clamped;
      valSpan.textContent = clamped;
      decBtn.disabled = clamped <= 10;
      incBtn.disabled = clamped >= 20;
      if (window.Viewer) Viewer.applyFontSize(clamped);
      flashSaved();
    };
    range.addEventListener('input', () => applyFont(range.value));
    decBtn.onclick = () => applyFont(size - 1);
    incBtn.onclick = () => applyFont(size + 1);
    document.getElementById('font-reset').onclick = () => applyFont(13);

    const opRange = document.getElementById('bg-op-range');
    const refreshPath = () => {
      const cur = window.Bg ? Bg.get() : { path: '' };
      const hint = document.querySelector('.set-hint-path');
      if (hint) {
        if (!cur.path) hint.textContent = '未设置';
        else if (cur.path.indexOf('grad:') === 0) hint.textContent = '渐变：' + (GRAD_NAMES[cur.path.slice(5)] || cur.path.slice(5));
        else hint.textContent = cur.path.replace(/^.*[\\/]/, '');
      }
      opRange.disabled = !cur.path;
      const posSel = document.getElementById('bg-pos-sel');
      if (posSel) posSel.disabled = !cur.path;
      $all('.bg-fit-opt').forEach((b) => { b.disabled = !cur.path; });
    };
    document.getElementById('bg-pick').onclick = async () => {
      const p = await window.myIDE.fs.pickImage();
      if (p) { Bg.set(p); $all('.grad-opt').forEach((x) => x.classList.remove('sel')); refreshPath(); }
    };
    document.getElementById('bg-clear').onclick = () => {
      Bg.set(''); opRange.value = 15; document.getElementById('bg-op-val').textContent = 15;
      refreshPath(); $all('.grad-opt').forEach((x) => x.classList.remove('sel'));
    };
    $all('.grad-opt').forEach((b) => {
      b.onclick = () => { Bg.set('grad:' + b.dataset.grad); $all('.grad-opt').forEach((x) => x.classList.remove('sel')); b.classList.add('sel'); refreshPath(); };
    });
    opRange.addEventListener('input', () => {
      const v = parseInt(opRange.value, 10);
      document.getElementById('bg-op-val').textContent = v;
      if (window.Bg) Bg.setOpacity(v / 100);
    });
    $all('.bg-fit-opt').forEach((b) => {
      b.onclick = () => { if (b.disabled) return; Bg.setFit(b.dataset.fit); $all('.bg-fit-opt').forEach((x) => x.classList.remove('sel')); b.classList.add('sel'); };
    });
    const posSel = document.getElementById('bg-pos-sel');
    if (posSel) posSel.addEventListener('change', () => { if (!posSel.disabled) Bg.setPos(posSel.value); });
    bindPetAppearance(list);
  }

  function bindPetAppearance(container) {
    const petCb = document.getElementById('pet-enable');
    if (!window.Pet) return;
    const section = document.getElementById('set-appearance-pet');
    const gallery = document.getElementById('set-pet-gallery');
    const statesGrid = document.getElementById('set-pet-states-grid');
    const statesTitle = document.getElementById('set-pet-states-title');
    const moodTag = document.getElementById('set-pet-mood-tag');
    const summaryMeta = document.getElementById('set-pet-fold-meta');
    const sizeGroup = document.getElementById('set-pet-size');
    const sizeRange = document.getElementById('set-pet-size-range');
    const sizeVal = document.getElementById('set-pet-size-val');
    const motionGroup = document.getElementById('set-pet-motion');
    const opRange = document.getElementById('set-pet-opacity');
    const opVal = document.getElementById('set-pet-opacity-val');
    const linkAi = document.getElementById('set-pet-link-ai');
    const linkErr = document.getElementById('set-pet-link-err');
    const linkGit = document.getElementById('set-pet-link-git');
    const autoSleep = document.getElementById('set-pet-auto-sleep');
    const packMeta = document.getElementById('set-pet-pack-meta');
    const packNameInput = document.getElementById('set-pet-pack-name');
    const packAutoBg = document.getElementById('set-pet-pack-autobg');
    const batchDrop = document.getElementById('set-pet-batch-drop');
    const batchInput = document.getElementById('set-pet-batch-input');
    const batchPickBtn = document.getElementById('set-pet-batch-pick');
    const slotGrid = document.getElementById('set-pet-slot-grid');
    const packApplyBtn = document.getElementById('set-pet-pack-apply');
    const customPathEl = document.getElementById('set-pet-custom-path');
    const pickBtn = document.getElementById('pet-pick-custom');
    const clearBtn = document.getElementById('pet-clear-custom');
    const resetPosBtn = document.getElementById('pet-reset-pos');

    const sizeNames = { 48: '小 48px', 60: '中 60px', 76: '大 76px', 108: '超大 108px' };
    const motionNames = { off: '关闭动画', event: '仅响应事件', breathe: '常驻轻呼吸' };
    const moodLabels = { idle: '待机', happy: '开心', think: '思考', approval: '待审批', error: '报错', sleep: '打盹' };

    const renderGallery = (st) => {
      if (!gallery) return;
      gallery.replaceChildren();
      for (const r of Pet.ROLES || []) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pet-card' + (st.role === r.key ? ' sel' : '');
        btn.dataset.petRole = r.key;
        btn.setAttribute('aria-pressed', String(st.role === r.key));
        const thumb = document.createElement('div');
        thumb.className = 'pet-card-thumb';
        if (r.kind === 'pack') {
          const vis = Pet.resolveVisualForMood?.(r.key, 'idle');
          const img = document.createElement('img');
          img.alt = r.name;
          img.src = vis?.src || '';
          thumb.appendChild(img);
        } else {
          thumb.innerHTML = r.svg || '';
        }
        const nm = document.createElement('div');
        nm.className = 'pet-card-name';
        nm.textContent = r.name;
        const tag = document.createElement('div');
        tag.className = 'pet-card-tag';
        tag.textContent = r.tag;
        btn.append(thumb, nm, tag);
        btn.onclick = () => Pet.setPet(r.key);
        gallery.appendChild(btn);
      }

      const cp = st.customPack || {};
      if (cp.count > 0 || st.customImg) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pet-card' + (st.role === 'custom' ? ' sel' : '');
        btn.dataset.petRole = 'custom';
        btn.setAttribute('aria-pressed', String(st.role === 'custom'));
        const thumb = document.createElement('div');
        thumb.className = 'pet-card-thumb';
        const img = document.createElement('img');
        img.alt = cp.name || '自定义角色包';
        const vis = Pet.resolveVisualForMood?.('custom', 'idle');
        img.src = vis?.src || (Pet.toLocalImageSrc ? Pet.toLocalImageSrc(st.customImg) : st.customImg);
        thumb.appendChild(img);
        const nm = document.createElement('div');
        nm.className = 'pet-card-name';
        nm.textContent = cp.name || '自定义';
        const tag = document.createElement('div');
        tag.className = 'pet-card-tag';
        tag.textContent = `已配 ${cp.count || 1} 态`;
        btn.append(thumb, nm, tag);
        btn.onclick = () => Pet.setPet('custom');
        gallery.appendChild(btn);
      }
    };

    const renderStatesStrip = (st) => {
      if (!statesGrid) return;
      statesGrid.replaceChildren();
      if (statesTitle) statesTitle.textContent = `${st.roleName || '当前角色'} · 六态预览（点击实时切换）`;
      if (moodTag) moodTag.textContent = st.mood || 'idle';
      for (const m of Pet.PREVIEW_MOODS || ['idle', 'happy', 'think', 'approval', 'error', 'sleep']) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'pet-state-cell' + (st.mood === m ? ' active' : '');
        cell.dataset.moodPreview = m;
        const vis = Pet.resolveVisualForMood?.(st.role, m, false);
        if (vis?.type === 'svg') {
          const wrap = document.createElement('span');
          wrap.innerHTML = vis.svg;
          const svgEl = wrap.firstElementChild;
          if (svgEl) cell.appendChild(svgEl);
        } else if (vis?.src) {
          const img = document.createElement('img');
          img.alt = moodLabels[m] || m;
          img.src = vis.src;
          cell.appendChild(img);
        }
        const lbl = document.createElement('span');
        lbl.textContent = moodLabels[m] || m;
        cell.appendChild(lbl);
        cell.onclick = () => {
          Pet.setMood?.(m, {
            jump: m === 'happy',
            tone: m === 'approval' ? 'approval' : m === 'error' ? 'error' : 'normal',
          });
        };
        statesGrid.appendChild(cell);
      }
    };

    const renderSlotGrid = (st) => {
      if (!slotGrid) return;
      slotGrid.replaceChildren();
      const cp = st.customPack || { states: {} };
      const slots = cp.states || {};
      for (const def of Pet.SLOT_DEFS || []) {
        const rawSrc = slots[def.key] || '';
        const card = document.createElement('div');
        card.className = 'pet-slot-card' + (rawSrc ? ' filled' : '');
        card.dataset.slotKey = def.key;

        const preview = document.createElement('div');
        preview.className = 'pet-slot-preview';
        preview.title = '点击选择或拖入图片 / GIF';
        if (rawSrc) {
          const img = document.createElement('img');
          img.alt = def.label;
          img.src = Pet.toLocalImageSrc ? Pet.toLocalImageSrc(rawSrc) : rawSrc;
          preview.appendChild(img);
        } else {
          const empty = document.createElement('span');
          empty.className = 'pet-slot-empty';
          empty.textContent = '拖入图片 / GIF';
          preview.appendChild(empty);
        }

        const title = document.createElement('div');
        title.className = 'pet-slot-title';
        title.textContent = def.label;
        const desc = document.createElement('div');
        desc.className = 'pet-slot-desc';
        desc.textContent = def.desc;

        const actions = document.createElement('div');
        actions.className = 'pet-slot-actions';
        const pickSlotBtn = document.createElement('button');
        pickSlotBtn.type = 'button';
        pickSlotBtn.className = 'pet-slot-mini';
        pickSlotBtn.dataset.slotPick = def.key;
        pickSlotBtn.textContent = '选图';
        actions.appendChild(pickSlotBtn);

        if (rawSrc) {
          const clrSlotBtn = document.createElement('button');
          clrSlotBtn.type = 'button';
          clrSlotBtn.className = 'pet-slot-mini';
          clrSlotBtn.dataset.slotClear = def.key;
          clrSlotBtn.textContent = '清除';
          clrSlotBtn.onclick = (ev) => {
            ev.stopPropagation();
            Pet.clearCustomPackSlot?.(def.key);
          };
          actions.appendChild(clrSlotBtn);
        }

        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = 'image/*,.svg,.webp,.gif';
        fileInput.hidden = true;
        fileInput.onchange = (ev) => {
          const files = ev.target.files;
          if (files?.length) void Pet.importCustomFiles?.(files, { targetSlot: def.key, apply: false });
          fileInput.value = '';
        };

        const openSlotPicker = () => {
          if (window.myIDE?.fs?.pickImage) {
            void Pet.pickCustomImage?.(def.key, { apply: false });
          } else {
            fileInput.click();
          }
        };
        preview.onclick = openSlotPicker;
        pickSlotBtn.onclick = openSlotPicker;

        card.addEventListener('dragover', (ev) => { ev.preventDefault(); card.classList.add('dragover'); });
        card.addEventListener('dragleave', () => card.classList.remove('dragover'));
        card.addEventListener('drop', (ev) => {
          ev.preventDefault();
          card.classList.remove('dragover');
          const files = ev.dataTransfer?.files;
          if (files?.length) void Pet.importCustomFiles?.(files, { targetSlot: def.key, apply: false });
        });

        card.append(preview, title, desc, actions, fileInput);
        slotGrid.appendChild(card);
      }
    };

    const syncPetUi = () => {
      const st = Pet.getState ? Pet.getState() : {
        enabled: Pet.isOn(), role: 'kasumi', roleName: '星音', size: 60, opacity: 100, motion: 'event',
        linkAi: true, linkErr: true, linkGit: true, autoSleep: true, customImg: '',
        customPack: { name: '自定义角色包', autoRemoveBg: true, states: {}, count: 0 }, mood: 'idle',
      };
      const cp = st.customPack || { name: '自定义角色包', autoRemoveBg: true, states: {}, count: 0 };
      if (petCb) petCb.checked = !!st.enabled;
      if (summaryMeta) {
        const roleName = st.role === 'custom' ? (cp.name || '自定义') : (st.roleName || '星音');
        summaryMeta.textContent = `${roleName} · ${sizeNames[st.size] || st.size + 'px'} · ${motionNames[st.motion] || st.motion}`;
      }
      renderGallery(st);
      renderStatesStrip(st);
      renderSlotGrid(st);
      sizeGroup?.querySelectorAll('.set-seg-opt').forEach((b) => {
        const sel = Number(b.dataset.size) === st.size;
        b.classList.toggle('active', sel);
        b.setAttribute('aria-checked', String(sel));
      });
      if (sizeRange) sizeRange.value = String(st.size);
      if (sizeVal) sizeVal.textContent = st.size + 'px';
      motionGroup?.querySelectorAll('.set-seg-opt').forEach((b) => {
        const sel = b.dataset.motion === st.motion;
        b.classList.toggle('active', sel);
        b.setAttribute('aria-checked', String(sel));
      });
      if (opRange) opRange.value = String(st.opacity);
      if (opVal) opVal.textContent = st.opacity + '%';
      if (linkAi) linkAi.checked = !!st.linkAi;
      if (linkErr) linkErr.checked = !!st.linkErr;
      if (linkGit) linkGit.checked = !!st.linkGit;
      if (autoSleep) autoSleep.checked = !!st.autoSleep;

      const hasCustom = cp.count > 0 || !!st.customImg;
      if (packMeta) packMeta.textContent = hasCustom ? `${cp.name} · 已配 ${cp.count || 1} 态` : '未配置';
      if (packNameInput && document.activeElement !== packNameInput) packNameInput.value = cp.name || '自定义角色包';
      if (packAutoBg) packAutoBg.checked = cp.autoRemoveBg !== false;
      if (packApplyBtn) packApplyBtn.disabled = !hasCustom;
      if (clearBtn) clearBtn.disabled = !hasCustom;
      if (customPathEl) {
        const idlePath = cp.states?.idle || st.customImg || '';
        const isData = idlePath.startsWith('data:');
        customPathEl.hidden = !hasCustom;
        customPathEl.textContent = hasCustom
          ? (isData ? `当前自定义包「${cp.name}」已载入 ${cp.count} 个状态图` : '当前自定义待机图：' + idlePath)
          : '';
        customPathEl.title = isData ? '' : idlePath;
      }
    };

    if (petCb) petCb.addEventListener('change', () => { Pet.setPetOn(petCb.checked); });
    sizeGroup?.querySelectorAll('.set-seg-opt').forEach((b) => {
      b.onclick = () => Pet.updateSettings?.({ size: Number(b.dataset.size) });
    });
    if (sizeRange) {
      sizeRange.addEventListener('input', () => {
        const v = parseInt(sizeRange.value, 10) || 60;
        if (sizeVal) sizeVal.textContent = v + 'px';
        Pet.updateSettings?.({ size: v });
      });
    }
    motionGroup?.querySelectorAll('.set-seg-opt').forEach((b) => {
      b.onclick = () => Pet.updateSettings?.({ motion: b.dataset.motion });
    });
    if (opRange) {
      opRange.addEventListener('input', () => {
        const v = parseInt(opRange.value, 10) || 100;
        if (opVal) opVal.textContent = v + '%';
        Pet.updateSettings?.({ opacity: v });
      });
    }
    if (linkAi) linkAi.addEventListener('change', () => Pet.updateSettings?.({ linkAi: linkAi.checked }));
    if (linkErr) linkErr.addEventListener('change', () => Pet.updateSettings?.({ linkErr: linkErr.checked }));
    if (linkGit) linkGit.addEventListener('change', () => Pet.updateSettings?.({ linkGit: linkGit.checked }));
    if (autoSleep) autoSleep.addEventListener('change', () => Pet.updateSettings?.({ autoSleep: autoSleep.checked }));
    if (packNameInput) {
      packNameInput.addEventListener('change', () => Pet.setCustomPackMeta?.({ name: packNameInput.value }));
    }
    if (packAutoBg) {
      packAutoBg.addEventListener('change', () => Pet.setCustomPackMeta?.({ autoRemoveBg: packAutoBg.checked }));
    }
    if (batchDrop) {
      batchDrop.addEventListener('dragover', (ev) => { ev.preventDefault(); batchDrop.classList.add('dragover'); });
      batchDrop.addEventListener('dragleave', () => batchDrop.classList.remove('dragover'));
      batchDrop.addEventListener('drop', (ev) => {
        ev.preventDefault();
        batchDrop.classList.remove('dragover');
        if (ev.dataTransfer?.files?.length) void Pet.importCustomFiles?.(ev.dataTransfer.files, { apply: false });
      });
    }
    if (batchPickBtn && batchInput) {
      batchPickBtn.onclick = () => batchInput.click();
      batchInput.onchange = () => {
        if (batchInput.files?.length) void Pet.importCustomFiles?.(batchInput.files, { apply: false });
        batchInput.value = '';
      };
    }
    if (packApplyBtn) {
      packApplyBtn.onclick = () => {
        if (packNameInput) Pet.setCustomPackMeta?.({ name: packNameInput.value });
        Pet.setPet?.('custom');
      };
    }
    if (pickBtn) pickBtn.onclick = () => { void Pet.pickCustomImage?.('idle', { apply: true }); };
    if (clearBtn) clearBtn.onclick = () => { Pet.clearCustomPack?.(); };
    if (resetPosBtn) resetPosBtn.onclick = () => { Pet.resetPosition?.(); };

    syncPetUi();
    const anchor = section || container;
    let offPet = null;
    offPet = Pet.onStateChange?.(() => {
      if (!anchor || !anchor.isConnected) {
        offPet?.();
        return;
      }
      syncPetUi();
    });
  }

  function makeMiniIdePreview(choice) {
    const preview = document.createElement('div');
    preview.className = 'set-mini-ide';
    preview.dataset.themeBase = choice.base || choice.id;
    preview.setAttribute('aria-hidden', 'true');
    const c = choice.colors || {};
    for (const [prop, val] of [['--m-bg', c.bg], ['--m-side', c.bgPanel], ['--m-ac', c.accent], ['--m-dim', c.textDim]]) {
      if (typeof val === 'string' && /^#[0-9a-f]{3,8}$/i.test(val)) preview.style.setProperty(prop, val);
    }
    preview.innerHTML = '<div class="mini-top"><i></i><i></i><i></i></div>'
      + '<div class="mini-body"><div class="mini-side"><span class="on"></span><span></span><span></span></div>'
      + '<div class="mini-ed"><div class="mini-line ac"></div><div class="mini-line w7"></div><div class="mini-line w4"></div></div></div>';
    return preview;
  }

  function syncCustomColorInputs(list) {
    if (!list?.isConnected) return;
    const box = list.querySelector('#set-custom-colors');
    if (!box || !box.open) return;
    const custom = Theme.getCustom ? Theme.getCustom() : { accent: Theme.getAccent ? Theme.getAccent() : '' };
    const fields = Theme.getFields ? Theme.getFields() : { accent: { label: '强调色', group: '' } };
    const FALLBACKS = {
      accent: '#4f9cd6', green: '#6aab73', red: '#d16969',
      bg: '#1e1e1e', bgPanel: '#191919', bgHover: '#2a2a2a', bgSelected: '#2d4f6b', bgInput: '#232323', panelStrong: '#202020',
      text: '#b8b8b8', textBright: '#e4e4e4', textDim: '#808080', editorText: '#c8c8c8', codeText: '#e8c98a',
      border: '#101010', borderMid: '#3a3a3a', btnBorder: '#333333',
    };
    // body 才是主题变量真源（body.theme-* 与 inline 覆盖层都在这里）；单次快照避免逐项 getComputedStyle 强制样式重算。
    const bodyStyle = typeof getComputedStyle === 'function' ? getComputedStyle(document.body) : null;
    const currentColor = key => {
      const css = fields[key]?.css;
      const raw = css && bodyStyle ? String(bodyStyle.getPropertyValue(css) || '').trim() : '';
      if (raw && /^#[0-9a-f]{3,8}$/i.test(raw)) return raw;
      if (raw) {
        const rgb = raw.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
        const srgb = raw.match(/^color\(srgb\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)/);
        const channels = rgb ? rgb.slice(1, 4).map(Number) : srgb ? srgb.slice(1, 4).map(v => Number(v) * 255) : null;
        if (channels) return '#' + channels.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
      }
      return custom[key] || FALLBACKS[key] || '#888888';
    };
    box.querySelectorAll('.custom-theme-row').forEach((row) => {
      const input = row.querySelector('.ct-color');
      if (!input) return;
      const next = currentColor(row.dataset.field);
      if (input.value !== next) input.value = next;
    });
  }

  function syncThemeSelection(list, targetId) {
    if (!list?.isConnected) return;
    const cur = targetId || Theme.current();
    list.querySelectorAll('.theme-opt').forEach((btn) => {
      const id = btn.dataset.ut ? 'user:' + btn.dataset.ut : btn.dataset.th;
      const selected = id === cur;
      btn.classList.toggle('sel', selected);
      btn.setAttribute('aria-pressed', String(selected));
    });
    syncCustomColorInputs(list);
  }

  function renderTheme(list) {
    if (!list.isConnected) return;
    const colorsOpen = list.querySelector('#set-custom-colors')?.open;
    const custom = Theme.getCustom ? Theme.getCustom() : { accent: Theme.getAccent ? Theme.getAccent() : '' };
    const fields = Theme.getFields ? Theme.getFields() : { accent: { label: '强调色', group: '' } };
    const FALLBACKS = {
      accent: '#4f9cd6', green: '#6aab73', red: '#d16969',
      bg: '#1e1e1e', bgPanel: '#191919', bgHover: '#2a2a2a', bgSelected: '#2d4f6b', bgInput: '#232323', panelStrong: '#202020',
      text: '#b8b8b8', textBright: '#e4e4e4', textDim: '#808080', editorText: '#c8c8c8', codeText: '#e8c98a',
      border: '#101010', borderMid: '#3a3a3a', btnBorder: '#333333',
    };
    const currentColor = key => {
      if (!fields[key]?.css) return custom[key] || FALLBACKS[key] || '#888888';
      const probe = document.createElement('span'); probe.hidden = true;
      probe.style.color = `var(${fields[key].css})`; document.body.append(probe);
      const resolved = getComputedStyle(probe).color; probe.remove();
      const rgb = resolved.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
      const srgb = resolved.match(/^color\(srgb\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)/);
      const channels = rgb ? rgb.slice(1, 4).map(Number) : srgb ? srgb.slice(1, 4).map(v => Number(v) * 255) : null;
      if (!channels) return custom[key] || FALLBACKS[key] || '#888888';
      return '#' + channels.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
    };
    const groups = [];
    for (const k in fields) {
      const g = fields[k].group || '其他';
      if (!groups.some((x) => x.name === g)) groups.push({ name: g, keys: [] });
      groups.find((x) => x.name === g).keys.push(k);
    }
    const colorRows = groups.map((g) => `
      <div class="ct-group">
        <div class="ct-group-title">${g.name}</div>
        ${g.keys.map((k) => `
        <div class="custom-theme-row" data-field="${k}">
          <span class="custom-theme-label">${fields[k].label}</span>
          <span class="custom-theme-ctrl">
            <input class="ct-color" type="color" value="${currentColor(k)}" aria-label="调整${fields[k].label}" title="调整${fields[k].label}">
            <button type="button" class="tb-btn ct-reset" title="此项恢复主题默认" aria-label="恢复${fields[k].label}主题默认"><svg class="ic" style="width:12px;height:12px" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>
          </span>
        </div>`).join('')}
      </div>`).join('');
    const styleLevels = Array.isArray(Theme.STYLE_LEVELS) ? Theme.STYLE_LEVELS : [
      { id: 'l1', label: 'L1 轻壳', desc: '专注护眼' },
      { id: 'l2', label: 'L2 平衡', desc: '质感控件' },
      { id: 'l3', label: 'L3 沉浸', desc: '全幅氛围' },
    ];
    const curStyleLevel = typeof Theme.getStyleLevel === 'function' ? Theme.getStyleLevel() : 'l2';
    const curLevelMeta = styleLevels.find((lv) => lv.id === curStyleLevel) || styleLevels[1];
    list.innerHTML = `
      <div class="set-group">
        <div class="set-group-head">
          <h3 class="set-group-title" id="set-appearance-theme" tabindex="-1">界面主题</h3>
        </div>
        <div class="set-card set-style-level-card" id="set-style-level-group" style="margin-bottom:10px">
          <div class="set-item">
            <div class="set-item-copy">
              <div class="set-toggle-title">风格浓度</div>
              <div class="set-toggle-note" id="set-style-level-note">${esc(curLevelMeta.label)} · ${esc(curLevelMeta.desc)}</div>
            </div>
            <div class="set-item-ctrl">
              <div class="set-style-level-seg" role="radiogroup" aria-label="风格浓度">
                ${styleLevels.map((lv) => `
                  <button type="button" class="set-style-level-opt${lv.id === curStyleLevel ? ' active' : ''}" data-style-level="${lv.id}" role="radio" aria-checked="${lv.id === curStyleLevel ? 'true' : 'false'}" title="${esc(lv.label)}：${esc(lv.desc)}">${esc(lv.label)}</button>
                `).join('')}
              </div>
            </div>
          </div>
        </div>
        <div class="theme-options" role="group" aria-label="界面主题"></div>
        <div class="set-card" style="margin-top:10px">
          <details class="set-fold set-fold-first" id="set-custom-colors" ${colorsOpen ? 'open' : ''}>
            <summary>${CHEV_SVG} 自定义配色与主题快照</summary>
            <div class="set-fold-body">
              ${colorRows}
              <div class="set-button-row">
                <button type="button" class="tb-btn primary" id="ut-save">${icon('M3 2h8l2 2v10H3zM5 2v4h5V2M5 14v-4h6v4')} 保存为自定义主题</button>
                <button type="button" class="tb-btn" id="custom-theme-reset-all">全部恢复主题默认</button>
              </div>
            </div>
          </details>
        </div>
      </div>`;
    list.querySelectorAll('.set-style-level-opt[data-style-level]').forEach((btn) => {
      btn.onclick = () => {
        if (typeof Theme.setStyleLevel === 'function') Theme.setStyleLevel(btn.dataset.styleLevel);
        flashSaved();
      };
    });
    const grid = list.querySelector('.theme-options');
    const allChoices = Theme.choices();
    const byId = new Map(allChoices.map((c) => [c.id, c]));
    const appendCard = (choice) => {
      const card = document.createElement('div'); card.className = 'theme-card';
      const button = document.createElement('button');
      const selected = choice.id === Theme.current();
      button.type = 'button'; button.className = 'theme-opt';
      button.classList.toggle('sel', selected); button.classList.toggle('ut', !!choice.userId);
      if (choice.userId) button.dataset.ut = choice.userId; else button.dataset.th = choice.id;
      button.setAttribute('aria-pressed', String(selected)); button.title = choice.name;
      const foot = document.createElement('span'); foot.className = 'theme-opt-foot';
      const label = document.createElement('span'); label.className = 'theme-opt-name'; label.textContent = choice.name;
      const check = document.createElement('span'); check.className = 'theme-opt-check'; check.innerHTML = CHECK_SVG;
      foot.append(label, check);
      button.append(makeMiniIdePreview(choice), foot);
      card.appendChild(button);
      button.onclick = () => {
        if (choice.id === Theme.current()) return;
        const focus = document.activeElement === button;
        Theme.set(choice.id);
        syncThemeSelection(list, choice.id);
        flashSaved();
        if (focus) list.querySelector('.theme-opt.sel')?.focus({ preventScroll: true });
      };
      if (choice.userId) {
        const del = document.createElement('button');
        del.type = 'button'; del.className = 'ut-del';
        del.innerHTML = '<svg class="ic" style="width:11px;height:11px" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
        del.title = '删除主题'; del.setAttribute('aria-label', '删除主题「' + choice.name + '」');
        del.onclick = async () => {
          if (!await Modal.confirm('删除主题', '确定删除自定义主题「' + choice.name + '」吗？')) return;
          Theme.removeUserTheme(choice.userId);
          renderTheme(list);
        };
        card.appendChild(del);
      }
      grid.appendChild(card);
    };
    const themeGroups = Array.isArray(Theme.GROUPS) ? Theme.GROUPS : [{ id: 'builtin', label: '内置主题', ids: Theme.ORDER }];
    for (const grp of themeGroups) {
      const items = grp.ids.map((id) => byId.get(id)).filter(Boolean);
      if (!items.length) continue;
      const hd = document.createElement('div');
      hd.className = 'theme-group-hd';
      hd.textContent = grp.label;
      grid.appendChild(hd);
      items.forEach(appendCard);
    }
    const userChoices = allChoices.filter((c) => !!c.userId);
    if (userChoices.length) {
      const hd = document.createElement('div');
      hd.className = 'theme-group-hd';
      hd.textContent = '自定义主题';
      grid.appendChild(hd);
      userChoices.forEach(appendCard);
    }
    const saveBtn = list.querySelector('#ut-save');
    if (saveBtn) {
      saveBtn.onclick = async () => {
        const nm = await Modal.prompt('保存为自定义主题', '主题名称：', '我的主题');
        if (!nm || !nm.trim()) return;
        const id = Theme.addUserTheme(nm.trim());
        Theme.set('user:' + id);
        renderTheme(list);
      };
    }
    const colorsBox = list.querySelector('#set-custom-colors');
    if (colorsBox) colorsBox.addEventListener('toggle', () => syncCustomColorInputs(list));
    syncCustomColorInputs(list);
    list.querySelectorAll('.custom-theme-row').forEach((row) => {
      const key = row.dataset.field;
      const input = row.querySelector('.ct-color');
      const reset = row.querySelector('.ct-reset');
      input.addEventListener('input', () => Theme.pick(key, input.value));
      reset.onclick = () => { Theme.pick(key, ''); input.value = currentColor(key); };
    });
    const resetAll = list.querySelector('#custom-theme-reset-all');
    if (resetAll) {
      resetAll.onclick = () => {
        Theme.clearCustom();
        list.querySelectorAll('.custom-theme-row').forEach((row) => {
          row.querySelector('.ct-color').value = currentColor(row.dataset.field);
        });
      };
    }
  }

  // ---------- Git 视图 ----------
  const CAP_LABEL = {
    merge: 'Merge', rebase: 'Rebase', stash: 'Git Stash', hooks: 'Hooks',
    partialStaging: 'Hunk staging', credential: 'Credential Helper', worktree: 'Worktree',
  };
  function capChips(caps) {
    return Object.keys(CAP_LABEL).map((k) => '<span class="cap ' + (caps && caps[k] ? 'on' : 'off') + '">'
      + '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="' + (caps && caps[k] ? 'M3.2 8.2 6.5 11.5 12.8 4.8' : 'M4 4l8 8M12 4l-8 8') + '"/></svg>' + CAP_LABEL[k] + '</span>').join('');
  }
  function backendSectionHtml() {
    return `
      <div class="set-group">
        <div class="set-group-head">
          <h3 class="set-group-title">原生 Git 后端</h3>
          <button type="button" class="tb-btn set-ghost-btn set-btn-sm" id="git-exe-detect">重新检测</button>
        </div>
        <div class="set-card">
          <div class="set-card-pad">
            <div id="git-backend-status" class="git-native-status"><div class="set-inline-status"><span class="set-dot muted"></span><span class="dim">检测中…</span></div></div>
          </div>
          <details class="set-fold" id="git-exe-fold">
            <summary>${CHEV_SVG} 自定义可执行文件路径 <span class="set-fold-meta" id="git-exe-meta">留空使用 PATH</span></summary>
            <div class="set-fold-body">
              <div class="set-field" style="margin:0">
                <label class="m-label" for="git-exe">Git 可执行文件路径</label>
                <div class="git-native-row">
                  <input id="git-exe" type="text" placeholder="git 可执行文件路径（留空 = 用 PATH 里的 git）" spellcheck="false">
                  <button type="button" class="tb-btn" id="git-exe-test">测试路径</button>
                  <button type="button" class="tb-btn primary" id="git-exe-save">保存</button>
                </div>
                <div class="set-inline-status-msg" id="git-exe-save-status" role="status"></div>
              </div>
            </div>
          </details>
        </div>
      </div>`;
  }
  function paintBackend(info) {
    const box = document.getElementById('git-backend-status');
    if (!box || !info) return;
    const g = info.git || {}, caps = info.caps || {}, fb = info.fallback || {};
    const src = g.source === 'configured' ? '手动配置' : (g.source === 'PATH' ? 'PATH' : '自动探测');
    if (g.available) {
      box.innerHTML =
        '<div class="set-inline-status"><span class="set-dot"></span><b>Git ' + esc(g.version) + '</b><span class="dim">' + esc(g.exe) + '（' + src + (fb.name ? ' · 回退 ' + (fb.name === 'isomorphic-git' ? '内置兼容模式 (' + esc(fb.name) + (fb.version ? ' ' + esc(fb.version) : '') + ')' : esc(fb.name) + (fb.version ? ' ' + esc(fb.version) : '')) : '') + '）</span></div>' +
        '<div class="git-native-caps">' + capChips(caps) + '</div>';
    } else {
      box.innerHTML =
        '<div class="set-inline-status"><span class="set-dot err"></span><span class="warn">未检测到本机 Git' + (g.error ? '（' + esc(g.error) + '）' : '') + '</span></div>' +
        '<div class="git-native-line dim" style="margin-top:6px">基础 Git 可用（内置兼容模式' + (fb.version ? ' ' + esc(fb.version) : '') + '）；以下高级能力需本机 Git：</div>' +
        '<div class="git-native-caps">' + capChips(caps) + '</div>';
      const fold = document.getElementById('git-exe-fold');
      if (fold) fold.open = true;
    }
    const inp = document.getElementById('git-exe');
    if (inp) inp.value = g.source === 'configured' ? (g.exe || '') : '';
    const meta = document.getElementById('git-exe-meta');
    if (meta) meta.textContent = g.source === 'configured' ? '已自定义路径' : '当前使用 ' + src;
  }
  async function refreshBackend(force, ctx) {
    const hostBox = ctx?.box || activeBox;
    const epoch = ctx?.epoch ?? renderEpoch;
    const seq = ++gitBackendReqSeq;
    const box = document.getElementById('git-backend-status');
    const detectBtn = document.getElementById('git-exe-detect');
    if (detectBtn) detectBtn.disabled = true;
    if (box) box.innerHTML = '<div class="set-inline-status"><span class="set-dot warn"></span><span class="dim">检测中…</span></div>';
    let info = null;
    try {
      info = await window.myIDE.git.backendInfo(!!force);
      if (!isCurrentEpoch(hostBox, epoch, 'git') || seq !== gitBackendReqSeq) return null;
      paintBackend(info);
      return info;
    } catch (e) {
      if (!isCurrentEpoch(hostBox, epoch, 'git') || seq !== gitBackendReqSeq) return null;
      if (box) box.innerHTML = '<div class="set-inline-status"><span class="set-dot err"></span><span class="warn">探测失败：' + esc(String(e && e.message || e)) + '</span></div>';
      return null;
    } finally {
      if (detectBtn && detectBtn.isConnected && isCurrentEpoch(hostBox, epoch, 'git')) detectBtn.disabled = false;
    }
  }

  async function renderGit() {
    clearKeysFilter();
    const hostBox = activeBox;
    const epoch = renderEpoch;
    document.getElementById('set-title').textContent = 'Git';
    setSub('');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list');
    list.innerHTML = '<div class="set-group"><div class="set-card"><div class="set-card-pad"><div class="set-note" style="margin:0">正在读取仓库与 Git 环境…</div></div></div></div>';
    let cfg = null;
    let loadErr = null;
    try {
      cfg = await window.myIDE.git.getUserConfig(App.root);
    } catch (error) {
      loadErr = error;
    }
    if (!isCurrentEpoch(hostBox, epoch, 'git')) return;
    const setInlineMsg = (el, text, tone = '') => {
      if (!el) return;
      el.textContent = text || '';
      el.classList.remove('is-ok', 'is-err');
      if (tone) el.classList.add('is-' + tone);
    };
    const authorHtml = loadErr
      ? `<div class="set-group"><div class="set-card"><div class="set-card-pad">
          <div class="set-inline-status"><span class="set-dot err"></span><span class="warn">读取仓库配置失败：${esc(loadErr?.message || loadErr)}</span></div>
          <div class="set-button-row"><button type="button" class="tb-btn" id="git-retry">重试</button></div>
        </div></div></div>`
      : (cfg && cfg.isRepo ? `
      <div class="set-group">
        <div class="set-group-head">
          <h3 class="set-group-title">提交作者（当前仓库）</h3>
          <div class="set-item-ctrl">
            <span class="set-inline-status-msg" id="git-cfg-save-status" role="status"></span>
            <button type="button" class="tb-btn primary set-btn-sm" id="git-cfg-save">保存</button>
          </div>
        </div>
        <div class="set-card">
          <div class="set-card-pad">
            <div class="set-grid-2">
              <div class="set-field"><label class="m-label" for="git-cfg-name">用户名</label><input id="git-cfg-name" type="text" placeholder="如：zhangsan" value="${esc(cfg.name)}"></div>
              <div class="set-field"><label class="m-label" for="git-cfg-email">邮箱</label><input id="git-cfg-email" type="text" placeholder="如：zhangsan@example.com" value="${esc(cfg.email)}"></div>
            </div>
          </div>
        </div>
      </div>` : '<div class="set-group"><div class="set-card"><div class="set-card-pad"><div class="set-inline-status"><span class="set-dot warn"></span><span class="dim">当前项目不是 Git 仓库，仓库级作者信息暂不可用。</span></div></div></div></div>');
    list.innerHTML = authorHtml + backendSectionHtml();

    const retryBtn = document.getElementById('git-retry');
    if (retryBtn) retryBtn.onclick = () => {
      if (!isCurrentEpoch(hostBox, epoch, 'git')) return;
      renderEpoch++;
      void renderGit();
    };
    const saveBtn = document.getElementById('git-cfg-save');
    const saveMsg = document.getElementById('git-cfg-save-status');
    if (saveBtn) saveBtn.onclick = async () => {
      if (saveBtn.disabled) return;
      const name = document.getElementById('git-cfg-name').value.trim();
      const email = document.getElementById('git-cfg-email').value.trim();
      if (!name || !email) { setInlineMsg(saveMsg, '用户名和邮箱不能为空', 'err'); return; }
      saveBtn.disabled = true;
      setInlineMsg(saveMsg, '保存中…');
      try {
        const r = await window.myIDE.git.setUserConfig(App.root, { name, email });
        if (!isCurrentEpoch(hostBox, epoch, 'git')) return;
        if (r && r.ok) { setInlineMsg(saveMsg, '已保存', 'ok'); flashSaved(); }
        else setInlineMsg(saveMsg, '保存失败：' + (r?.error || '未知错误'), 'err');
      } catch (err) {
        if (!isCurrentEpoch(hostBox, epoch, 'git')) return;
        setInlineMsg(saveMsg, '保存失败：' + (err?.message || err), 'err');
      } finally {
        if (saveBtn.isConnected) saveBtn.disabled = false;
      }
    };
    const detectBtn = document.getElementById('git-exe-detect');
    const testBtn = document.getElementById('git-exe-test');
    const exeSaveBtn = document.getElementById('git-exe-save');
    const exeSaveMsg = document.getElementById('git-exe-save-status');
    if (detectBtn) detectBtn.onclick = async () => {
      if (detectBtn.disabled) return;
      detectBtn.disabled = true;
      try {
        const r = await window.myIDE.git.testGitExe('');
        if (!isCurrentEpoch(hostBox, epoch, 'git')) return;
        if (r && r.ok) await refreshBackend(true, { box: hostBox, epoch });
        else {
          const stBox = document.getElementById('git-backend-status');
          if (stBox) stBox.innerHTML = '<div class="set-inline-status"><span class="set-dot err"></span><span class="warn">未检测到可用的本机 Git（已检查 PATH 与常见安装位置）</span></div>';
        }
      } catch (err) {
        if (!isCurrentEpoch(hostBox, epoch, 'git')) return;
        MI.toast('探测失败：' + (err?.message || err), 'err');
      } finally {
        if (detectBtn.isConnected && isCurrentEpoch(hostBox, epoch, 'git')) detectBtn.disabled = false;
      }
    };
    if (testBtn) testBtn.onclick = async () => {
      if (testBtn.disabled) return;
      const cand = document.getElementById('git-exe').value.trim();
      const seq = ++gitBackendReqSeq;
      testBtn.disabled = true;
      setInlineMsg(exeSaveMsg, '');
      try {
        const r = await window.myIDE.git.testGitExe(cand);
        if (!isCurrentEpoch(hostBox, epoch, 'git') || seq !== gitBackendReqSeq) return;
        const stBox = document.getElementById('git-backend-status');
        if (r && r.ok) { if (stBox) stBox.innerHTML = '<div class="set-inline-status"><span class="set-dot"></span><b>' + inlineIcon('M3.2 8.2 6.5 11.5 12.8 4.8', 12) + '可用：Git ' + esc(r.version) + '</b> <span class="dim">' + esc(r.exe) + '</span></div>'; }
        else if (stBox) stBox.innerHTML = '<div class="set-inline-status"><span class="set-dot err"></span><span class="warn">' + inlineIcon('M4 4l8 8M12 4l-8 8', 12) + '不可用：' + esc((r && r.error) || '未知错误') + '</span></div>';
      } catch (err) {
        if (!isCurrentEpoch(hostBox, epoch, 'git') || seq !== gitBackendReqSeq) return;
        setInlineMsg(exeSaveMsg, '测试失败：' + (err?.message || err), 'err');
      } finally {
        if (testBtn.isConnected) testBtn.disabled = false;
      }
    };
    if (exeSaveBtn) exeSaveBtn.onclick = async () => {
      if (exeSaveBtn.disabled) return;
      const cand = document.getElementById('git-exe').value.trim();
      const seq = ++gitBackendReqSeq;
      exeSaveBtn.disabled = true;
      setInlineMsg(exeSaveMsg, '保存中…');
      try {
        const info = await window.myIDE.git.setGitExe(cand);
        if (!isCurrentEpoch(hostBox, epoch, 'git') || seq !== gitBackendReqSeq) return;
        paintBackend(info);
        if (info && info.git && info.git.available) { setInlineMsg(exeSaveMsg, '已保存', 'ok'); flashSaved(); }
        else setInlineMsg(exeSaveMsg, '已保存，但该路径不可用：' + ((info && info.git && info.git.error) || '未检测到有效 Git'), 'err');
      } catch (err) {
        if (!isCurrentEpoch(hostBox, epoch, 'git') || seq !== gitBackendReqSeq) return;
        setInlineMsg(exeSaveMsg, '保存失败：' + (err?.message || err), 'err');
      } finally {
        if (exeSaveBtn.isConnected) exeSaveBtn.disabled = false;
      }
    };
    await refreshBackend(false, { box: hostBox, epoch });
  }

  // ---------- 翻译视图 ----------
  function renderTranslate() {
    clearKeysFilter();
    const hostBox = activeBox;
    const epoch = renderEpoch;
    let testReqSeq = 0;
    document.getElementById('set-title').textContent = '翻译';
    setSub('');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list'), cfg = Translate.getConfig(), profiles = Translate.getProfiles(), presets = Translate.presets();
    let current = profiles.find(p => p.id === cfg.id) || profiles[0], target = cfg.target || '中文';
    if (!current) { current = { id: 'profile-' + Date.now(), name: '翻译服务', provider: 'custom', baseUrl: '', model: '', apiKey: '' }; profiles.push(current); }
    const providerOf = p => p.customProvider ? 'custom' : presets.find(x => x.id === p.provider && x.id !== 'custom')?.id || presets.find(x => x.baseUrl && x.baseUrl.replace(/\/+$/, '') === String(p.baseUrl || '').replace(/\/+$/, ''))?.id || 'custom';
    const option = (value, label) => '<option value="' + esc(value) + '">' + esc(label) + '</option>';
    const setTrResult = (text, tone = '') => {
      const el = document.getElementById('tr-cfg-result');
      if (!el) return;
      el.textContent = text;
      el.classList.remove('is-ok', 'is-err');
      if (tone) el.classList.add('is-' + tone);
    };
    function read() {
      for (const [key, id] of [['name', 'name'], ['baseUrl', 'url'], ['model', 'model'], ['apiKey', 'key']]) current[key] = document.getElementById('tr-cfg-' + id).value.trim();
      target = document.getElementById('tr-cfg-target').value.trim() || '中文';
      current.providerConfigs = { ...current.providerConfigs, [providerOf(current)]: { name: current.name, baseUrl: current.baseUrl, model: current.model, apiKey: current.apiKey } };
    }
    function persist() {
      try {
        Translate.saveProfiles(profiles, current.id, { target });
        setTrResult('已自动保存 · 当前使用：' + (current.name || current.model || '未命名服务'), 'ok');
        flashSaved();
        return true;
      } catch (error) {
        setTrResult('保存失败：' + error.message, 'err');
        return false;
      }
    }
    function paint() {
      list.innerHTML = `<div class="set-group">
        <div class="set-group-head">
          <h3 class="set-group-title">翻译服务</h3>
          <button type="button" class="tb-btn set-btn-sm" id="tr-cfg-test">${icon('M6 2.5v3M10 2.5v3M4 5.5h8v2a4 4 0 0 1-8 0zM8 11.5v2.5')} 测试当前配置</button>
        </div>
        <div class="set-card">
          <div class="set-card-pad">
            <div class="set-input-row" style="margin-bottom:14px">
              <select id="tr-cfg-profile" aria-label="已保存的配置">${profiles.map(p => option(p.id, p.name || '未命名服务')).join('')}</select>
              <button type="button" class="tb-btn" id="tr-cfg-add">${icon('M8 3.5v9M3.5 8h9')} 新增</button>
              <button type="button" class="tb-btn set-ghost-btn set-danger-btn" id="tr-cfg-remove" title="删除此配置" aria-label="删除此配置">${icon('M3 4.5h10M6 4.5V3h4v1.5M5 4.5l.6 8.5h4.8l.6-8.5')}</button>
            </div>
            <div class="set-grid-2" style="margin-bottom:12px">
              <div class="set-field"><label class="m-label" for="tr-cfg-name">配置名称</label><input id="tr-cfg-name" value="${esc(current.name || '')}" placeholder="例如：DeepSeek 日常翻译"></div>
              <div class="set-field"><label class="m-label" for="tr-cfg-preset">服务商预设</label><select id="tr-cfg-preset" aria-label="当前配置的服务商">${presets.map(p => option(p.id, p.name)).join('')}</select></div>
              <div class="set-field"><label class="m-label" for="tr-cfg-model">模型名称</label><input id="tr-cfg-model" list="tr-cfg-models" value="${esc(current.model || '')}" spellcheck="false"><datalist id="tr-cfg-models">${(presets.find(p => p.id === providerOf(current))?.models || []).map(m => option(m, m)).join('')}</datalist></div>
              <div class="set-field"><label class="m-label" for="tr-cfg-target">默认目标语言</label><input id="tr-cfg-target" list="tr-cfg-languages" value="${esc(target)}"><datalist id="tr-cfg-languages">${Translate.LANGUAGES.map(l => option(l, l)).join('')}</datalist></div>
            </div>
            <div class="set-field"><label class="m-label" for="tr-cfg-url">服务地址（Base URL）</label><input id="tr-cfg-url" value="${esc(current.baseUrl || '')}" spellcheck="false"></div>
            <div class="set-field">
              <label class="m-label" for="tr-cfg-key">API Key</label>
              <div class="set-input-row">
                <input id="tr-cfg-key" type="password" autocomplete="off" placeholder="本地服务可留空" value="${esc(current.apiKey || '')}" spellcheck="false">
                <button type="button" class="tb-btn set-ghost-btn ai-key-eye-btn" id="tr-cfg-key-toggle" aria-label="显示 API Key" aria-pressed="false" title="显示 / 隐藏 API Key">${EYE_SVG}</button>
              </div>
            </div>
            <div class="set-note set-inline-status-msg" id="tr-cfg-result" role="status"></div>
          </div>
        </div>
      </div>`;
      for (const id of ['name', 'url', 'key', 'model', 'target']) document.getElementById('tr-cfg-' + id).addEventListener('input', () => { read(); persist(); });
      const trKeyInput = document.getElementById('tr-cfg-key');
      const trKeyToggle = document.getElementById('tr-cfg-key-toggle');
      if (trKeyToggle && trKeyInput) {
        trKeyToggle.onclick = () => {
          const showing = trKeyInput.type === 'text';
          trKeyInput.type = showing ? 'password' : 'text';
          trKeyToggle.setAttribute('aria-pressed', String(!showing));
          trKeyToggle.setAttribute('aria-label', showing ? '显示 API Key' : '隐藏 API Key');
          trKeyToggle.innerHTML = showing ? EYE_SVG : EYE_OFF_SVG;
        };
      }
      document.getElementById('tr-cfg-profile').value = current.id;
      document.getElementById('tr-cfg-preset').value = providerOf(current);
      document.getElementById('tr-cfg-preset').onchange = e => {
        const selected = presets.find(p => p.id === e.target.value); if (!selected) return;
        read(); const old = presets.find(p => p.id === providerOf(current));
        const saved = Object.hasOwn(current.providerConfigs, selected.id) ? current.providerConfigs[selected.id] : null;
        if (saved) Object.assign(current, saved);
        else if (selected.id !== 'custom') {
          if (!current.name || current.name === '原有翻译服务' || current.name === '翻译服务' || current.name === old?.name) current.name = selected.name;
          Object.assign(current, { baseUrl: selected.baseUrl, model: selected.models[0] || '', apiKey: '' });
        }
        Object.assign(current, { provider: selected.id, customProvider: selected.id === 'custom' }); paint();
        persist();
      };
      document.getElementById('tr-cfg-profile').onchange = e => { read(); current = profiles.find(p => p.id === e.target.value); paint(); persist(); };
      document.getElementById('tr-cfg-add').onclick = () => { read(); const p = presets.find(p => p.id === document.getElementById('tr-cfg-preset').value) || { id: 'custom', name: '自定义', baseUrl: '', models: [] }; current = { id: 'profile-' + Date.now() + '-' + Math.random().toString(16).slice(2, 8), name: p.name, provider: p.id, baseUrl: p.baseUrl, model: p.models[0] || '', apiKey: '' }; profiles.push(current); paint(); persist(); };
      document.getElementById('tr-cfg-remove').onclick = async () => {
        read();
        const targetName = current.name || current.model || '未命名配置';
        const ok = window.Modal?.confirm
          ? await Modal.confirm('删除翻译配置', `删除翻译配置「${esc(targetName)}」后将无法恢复，确定继续？`)
          : window.confirm(`删除翻译配置「${targetName}」后将无法恢复，确定继续？`);
        if (!ok || !isCurrentEpoch(hostBox, epoch, 'translate')) return;
        profiles.splice(profiles.indexOf(current), 1);
        if (!profiles.length) profiles.push({ id: 'profile-' + Date.now(), name: '自定义翻译服务', provider: 'custom', baseUrl: '', model: '', apiKey: '' });
        current = profiles[0]; paint(); persist();
      };
      document.getElementById('tr-cfg-test').onclick = async () => {
        read(); if (!persist()) return; const { providerConfigs, ...testing } = current; const result = document.getElementById('tr-cfg-result'), button = document.getElementById('tr-cfg-test');
        if (button.disabled) return;
        if (!testing.baseUrl || !testing.model) { setTrResult('请先填写服务地址和模型名称', 'err'); return; }
        const seq = ++testReqSeq;
        button.disabled = true; setTrResult('正在测试当前配置…');
        let r; try { r = await window.myIDE.llm.chat(testing, [{ role: 'user', content: '回复"OK"两个字母即可' }]); } catch (error) { r = { error: error.message }; }
        if (!isCurrentEpoch(hostBox, epoch, 'translate') || seq !== testReqSeq || !result.isConnected) return;
        button.disabled = false;
        if (r && !r.error && r.text) setTrResult('连接成功：' + r.text.slice(0, 80), 'ok');
        else setTrResult('连接失败：' + (r?.error || '空响应'), 'err');
      };
    }
    paint();
  }

  // ---------- 语音转写 (ASR) 视图 ----------
  const ASR_STORAGE_KEY = 'myide-study-asr';
  function readAsrConfig() {
    const defaults = { endpoint: '', apiKey: '', model: 'faster-whisper-base', language: 'auto', vadFilter: true };
    try {
      const raw = localStorage.getItem(ASR_STORAGE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      return {
        endpoint: String(parsed?.endpoint || '').trim(),
        apiKey: String(parsed?.apiKey || '').trim(),
        model: String(parsed?.model || 'faster-whisper-base').trim() || 'faster-whisper-base',
        language: String(parsed?.language || 'auto').trim() || 'auto',
        vadFilter: parsed?.vadFilter !== false,
      };
    } catch {
      return defaults;
    }
  }
  function saveAsrConfig(cfg) {
    localStorage.setItem(ASR_STORAGE_KEY, JSON.stringify({
      endpoint: String(cfg?.endpoint || '').trim(),
      apiKey: String(cfg?.apiKey || '').trim(),
      model: String(cfg?.model || 'faster-whisper-base').trim() || 'faster-whisper-base',
      language: String(cfg?.language || 'auto').trim() || 'auto',
      vadFilter: cfg?.vadFilter !== false,
    }));
  }

  function renderAsr() {
    clearKeysFilter();
    const hostBox = activeBox;
    const epoch = renderEpoch;
    let testReqSeq = 0;
    document.getElementById('set-title').textContent = '语音转写';
    setSub('');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list');
    let cfg = readAsrConfig();

    const setAsrResult = (text, tone = '') => {
      const el = document.getElementById('asr-cfg-result');
      if (!el) return;
      el.textContent = text;
      el.classList.remove('is-ok', 'is-err');
      if (tone) el.classList.add('is-' + tone);
    };

    list.innerHTML = `<div class="set-group">
      <div class="set-group-head">
        <h3 class="set-group-title">OpenAI 兼容 Whisper 转写服务</h3>
        <button type="button" class="tb-btn set-btn-sm" id="asr-cfg-test">${icon('M6 2.5v3M10 2.5v3M4 5.5h8v2a4 4 0 0 1-8 0zM8 11.5v2.5')} 测试连接</button>
      </div>
      <div class="set-card">
        <div class="set-card-pad">
          <div class="set-field">
            <label class="m-label" for="asr-cfg-endpoint">接口地址（Endpoint）</label>
            <input id="asr-cfg-endpoint" value="${esc(cfg.endpoint)}" placeholder="http://134.175.67.86:8094/v1/audio/transcriptions" spellcheck="false">
          </div>
          <div class="set-field">
            <label class="m-label" for="asr-cfg-key">API Key（Bearer Token）</label>
            <div class="set-input-row">
              <input id="asr-cfg-key" type="password" autocomplete="off" placeholder="输入鉴权 Token（无鉴权可留空）" value="${esc(cfg.apiKey)}" spellcheck="false">
              <button type="button" class="tb-btn set-ghost-btn ai-key-eye-btn" id="asr-cfg-key-toggle" aria-label="显示 API Key" aria-pressed="false" title="显示 / 隐藏 API Key">${EYE_SVG}</button>
            </div>
          </div>
          <div class="set-grid-2" style="margin-bottom:12px">
            <div class="set-field">
              <label class="m-label" for="asr-cfg-model">模型名称</label>
              <input id="asr-cfg-model" list="asr-cfg-models" value="${esc(cfg.model)}" placeholder="faster-whisper-base" spellcheck="false">
              <datalist id="asr-cfg-models">
                <option value="faster-whisper-base"></option>
                <option value="faster-whisper-small"></option>
                <option value="faster-whisper-medium"></option>
                <option value="faster-whisper-large-v3"></option>
                <option value="whisper-1"></option>
              </datalist>
            </div>
            <div class="set-field">
              <label class="m-label" for="asr-cfg-lang">默认语言</label>
              <select id="asr-cfg-lang" aria-label="默认识别语言">
                <option value="auto">自动检测 (auto)</option>
                <option value="zh">中文 (zh)</option>
                <option value="en">英文 (en)</option>
                <option value="ja">日文 (ja)</option>
                <option value="ko">韩文 (ko)</option>
              </select>
            </div>
          </div>
          ${switchRowHtml('asr-cfg-vad', cfg.vadFilter, 'VAD 静音过滤', '')}
          <div class="set-note set-inline-status-msg" id="asr-cfg-result" role="status"></div>
        </div>
      </div>
    </div>`;

    const endpointEl = document.getElementById('asr-cfg-endpoint');
    const keyEl = document.getElementById('asr-cfg-key');
    const keyToggleEl = document.getElementById('asr-cfg-key-toggle');
    const modelEl = document.getElementById('asr-cfg-model');
    const langEl = document.getElementById('asr-cfg-lang');
    const vadEl = document.getElementById('asr-cfg-vad');
    const testBtn = document.getElementById('asr-cfg-test');

    if (langEl) {
      if (![...langEl.options].some((o) => o.value === cfg.language)) {
        const opt = document.createElement('option');
        opt.value = cfg.language;
        opt.textContent = cfg.language;
        langEl.appendChild(opt);
      }
      langEl.value = cfg.language;
    }

    const readAndSave = () => {
      cfg = {
        endpoint: endpointEl.value.trim(),
        apiKey: keyEl.value.trim(),
        model: modelEl.value.trim() || 'faster-whisper-base',
        language: langEl.value || 'auto',
        vadFilter: Boolean(vadEl.checked),
      };
      try {
        saveAsrConfig(cfg);
        setAsrResult(cfg.endpoint ? '已保存' : '请填写接口地址后使用语音转写', cfg.endpoint ? 'ok' : '');
        if (cfg.endpoint) flashSaved();
      } catch (err) {
        setAsrResult('保存失败：' + (err?.message || err), 'err');
      }
    };

    endpointEl.addEventListener('input', readAndSave);
    keyEl.addEventListener('input', readAndSave);
    modelEl.addEventListener('input', readAndSave);
    langEl.addEventListener('change', readAndSave);
    vadEl.addEventListener('change', readAndSave);

    if (keyToggleEl && keyEl) {
      keyToggleEl.onclick = () => {
        const showing = keyEl.type === 'text';
        keyEl.type = showing ? 'password' : 'text';
        keyToggleEl.setAttribute('aria-pressed', String(!showing));
        keyToggleEl.setAttribute('aria-label', showing ? '显示 API Key' : '隐藏 API Key');
        keyToggleEl.innerHTML = showing ? EYE_SVG : EYE_OFF_SVG;
      };
    }

    testBtn.onclick = async () => {
      readAndSave();
      if (!cfg.endpoint) {
        setAsrResult('请先填写接口地址', 'err');
        return;
      }
      if (!window.myIDE?.study?.transcribeTest) {
        setAsrResult('当前环境不支持语音转写连接测试', 'err');
        return;
      }
      const seq = ++testReqSeq;
      testBtn.disabled = true;
      setAsrResult('正在测试连接与鉴权…');
      let res;
      try {
        res = await window.myIDE.study.transcribeTest(cfg);
      } catch (err) {
        res = { ok: false, error: err?.message || '连接测试失败' };
      }
      if (!isCurrentEpoch(hostBox, epoch, 'asr') || seq !== testReqSeq) return;
      testBtn.disabled = false;
      if (res?.ok) setAsrResult(res.message || '连接成功', 'ok');
      else setAsrResult(res?.error || '连接失败', 'err');
    };
  }

  // ---------- AI 助手视图（Hero 主卡 + 胶囊直切 + 分组微面卡片） ----------
  // ---------- DSH 桌面端配置（schema 驱动，见 renderer/dsh-settings.js） ----------
  function renderDsh(initSection = null) {
    clearKeysFilter();
    const hostBox = activeBox;
    const epoch = renderEpoch;
    const alive = () => isCurrentEpoch(hostBox, epoch, 'dsh');
    if (!window.DshSettings) {
      document.getElementById('set-title').textContent = 'DSH 配置';
      document.getElementById('set-list').innerHTML = '<div class="dsh-empty">DSH 配置模块未加载</div>';
      return;
    }
    void window.DshSettings.render({
      box: hostBox,
      list: document.getElementById('set-list'),
      alive,
      section: initSection || undefined,
      setTitle: text => { const el = document.getElementById('set-title'); if (el) el.textContent = text; },
      setSub,
      setHint,
      flashSaved,
    });
  }

  function renderAi(initSub = null) {
    clearKeysFilter();
    const hostBox = activeBox;
    const epoch = renderEpoch;
    const aiAlive = () => isCurrentEpoch(hostBox, epoch, 'ai');
    let modelsReqSeq = 0, testReqSeq = 0, metaReqSeq = 0, agyReqSeq = 0, codexReqSeq = 0, dshReqSeq = 0;
    const probeState = { standard: null, dsh: null, 'dsh-cli': null, codex: null, 'codex-cli': null, antigravity: null, 'antigravity-desktop': null, 'trae-cli': null, 'workbuddy-cli': null };
    setBreadcrumb();
    document.getElementById('set-title').textContent = 'AI 助手';
    setSub('');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list');
    const cfg = window.AiPanel ? AiPanel.getConfig() : {};
    const provs = (window.AiPanel && AiPanel.PROVIDERS) || [];
    const curProv = (window.AiPanel && AiPanel.providerOf(cfg)) || provs[provs.length - 1];
    const normalizeModels = (list) => {
      if (typeof window.AiPanel?.normalizeModelList === 'function') {
        return window.AiPanel.normalizeModelList(list);
      }
      if (!Array.isArray(list)) return [];
      const out = [];
      const seen = new Set();
      for (const item of list) {
        const raw = typeof item === 'string' ? item : (item && (item.id || item.model || item.name));
        const id = String(raw || '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push(id);
        if (out.length >= 500) break;
      }
      return out;
    };
    const initModelVal = String(cfg.model || '').trim();
    const initEnabledModels = normalizeModels(cfg.enabledModels);
    let selectedModels = initEnabledModels.length
      ? (initModelVal && !initEnabledModels.includes(initModelVal) ? [initModelVal, ...initEnabledModels] : [...initEnabledModels])
      : normalizeModels([initModelVal, ...(curProv && curProv.id !== 'custom' ? (curProv.models || []) : [])]);
    const cloneMap = (obj) => {
      const out = {};
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        for (const [k, v] of Object.entries(obj)) {
          if (k && v && typeof v === 'object' && !Array.isArray(v)) out[k] = { ...v };
        }
      }
      return out;
    };
    let modelSettings = cloneMap(cfg.modelSettings);
    let modelCatalog = cloneMap(cfg.modelCatalog);
    if (initModelVal && cfg.reasoningEffort && !modelSettings[initModelVal]?.reasoningEffort) {
      modelSettings[initModelVal] = { ...(modelSettings[initModelVal] || {}), reasoningEffort: String(cfg.reasoningEffort).trim().toLowerCase() };
    }
    const initEngine = ['dsh', 'dsh-cli', 'codex', 'codex-cli', 'antigravity', 'antigravity-desktop', 'trae-cli', 'workbuddy-cli'].includes(cfg.engine) ? cfg.engine : 'standard';
    const initMeta = AI_ENGINES.find(e => e.id === initEngine) || AI_ENGINES[0];

    list.innerHTML = `
      <div class="set-compat-hidden" hidden aria-hidden="true">
        ${AI_ENGINES.map(e => `<button type="button" class="set-eng-pill${initEngine === e.id ? ' active' : ''}" data-eng="${e.id}" aria-pressed="${initEngine === e.id}">${esc(e.name)}</button>`).join('')}
      </div>

      <div class="set-ai-home" id="ai-home-view">
        <div class="set-group">
          <div class="set-group-head"><h3 class="set-group-title">当前使用</h3></div>
          <div class="set-card">
            <div class="set-item">
              <span class="set-toggle-title set-engine-label" id="ai-engine-label" title="${esc(initMeta.desc)}">执行引擎 <span class="set-dot muted" id="ai-engine-dot" aria-hidden="true"></span></span>
              <select id="ai-cfg-engine" class="set-select-compact" aria-label="执行引擎">
                ${AI_ENGINES.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}
              </select>
            </div>
            <button type="button" class="set-item set-row-link" id="ai-open-engines" data-open-sub="engines">
              <span class="set-toggle-title">快捷栏与进程回收</span>
              <span class="set-row-right"><span class="set-row-val set-tabular" id="ai-engines-count"></span>${CHEV_RIGHT_SVG}</span>
            </button>
          </div>
        </div>

        <div class="set-group" id="ai-cfg-assistants-group">
          <div class="set-group-head"><h3 class="set-group-title">各助手配置</h3></div>
          <div class="set-card">
            <button type="button" class="set-item set-row-link" id="ai-open-eng-standard" data-open-sub="eng-standard" data-eng-group="standard">
              <span class="set-eng-row-name"><span class="set-dot muted" data-eng-dot="standard" aria-hidden="true"></span><span>普通助手（API）</span><span class="set-eng-current-badge" hidden>当前</span></span>
              <span class="set-row-right"><span class="set-row-val" id="ai-summary-standard"></span>${CHEV_RIGHT_SVG}</span>
            </button>
            <button type="button" class="set-item set-row-link" id="ai-open-eng-dsh" data-open-sub="eng-dsh" data-eng-group="dsh">
              <span class="set-eng-row-name"><span class="set-dot muted" data-eng-dot="dsh" aria-hidden="true"></span><span>DeepSeek Harness</span><span class="set-eng-current-badge" hidden>当前</span></span>
              <span class="set-row-right"><span class="set-row-val" id="ai-summary-dsh"></span>${CHEV_RIGHT_SVG}</span>
            </button>
            <button type="button" class="set-item set-row-link" id="ai-open-eng-codex" data-open-sub="eng-codex" data-eng-group="codex">
              <span class="set-eng-row-name"><span class="set-dot muted" data-eng-dot="codex" aria-hidden="true"></span><span>Codex</span><span class="set-eng-current-badge" hidden>当前</span></span>
              <span class="set-row-right"><span class="set-row-val" id="ai-summary-codex"></span>${CHEV_RIGHT_SVG}</span>
            </button>
            <button type="button" class="set-item set-row-link" id="ai-open-eng-antigravity" data-open-sub="eng-antigravity" data-eng-group="antigravity">
              <span class="set-eng-row-name"><span class="set-dot muted" data-eng-dot="antigravity" aria-hidden="true"></span><span>Antigravity</span><span class="set-eng-current-badge" hidden>当前</span></span>
              <span class="set-row-right"><span class="set-row-val" id="ai-summary-antigravity"></span>${CHEV_RIGHT_SVG}</span>
            </button>
            <button type="button" class="set-item set-row-link" id="ai-open-eng-trae" data-open-sub="eng-trae" data-eng-group="trae-cli">
              <span class="set-eng-row-name"><span class="set-dot muted" data-eng-dot="trae-cli" aria-hidden="true"></span><span>Trae CLI</span><span class="set-eng-current-badge" hidden>当前</span></span>
              <span class="set-row-right"><span class="set-row-val" id="ai-summary-trae"></span>${CHEV_RIGHT_SVG}</span>
            </button>
            <button type="button" class="set-item set-row-link" id="ai-open-eng-workbuddy" data-open-sub="eng-workbuddy" data-eng-group="workbuddy-cli">
              <span class="set-eng-row-name"><span class="set-dot muted" data-eng-dot="workbuddy-cli" aria-hidden="true"></span><span>WorkBuddy CLI</span><span class="set-eng-current-badge" hidden>当前</span></span>
              <span class="set-row-right"><span class="set-row-val" id="ai-summary-workbuddy"></span>${CHEV_RIGHT_SVG}</span>
            </button>
          </div>
        </div>

        <div class="set-group" id="ai-cfg-general-group">
          <div class="set-group-head"><h3 class="set-group-title">常规</h3></div>
          <div class="set-card">
            <div class="set-item" id="ai-cfg-perms-wrap">
              <span class="set-toggle-title">访问权限</span>
              <div class="set-item-ctrl">
                <div class="set-seg set-perm-seg" id="ai-cfg-perm-seg" role="radiogroup" aria-label="访问权限">
                  <button type="button" class="set-seg-btn" data-perm-tier="ask" role="radio" aria-checked="false">确认</button>
                  <button type="button" class="set-seg-btn" data-perm-tier="auto" role="radio" aria-checked="false">自动</button>
                  <button type="button" class="set-seg-btn" data-perm-tier="full" role="radio" aria-checked="false">完全</button>
                </div>
                <select id="ai-cfg-perm-unified" class="sr-only" tabindex="-1" aria-hidden="true">
                  <option value="ask">确认</option>
                  <option value="auto">自动</option>
                  <option value="full">完全</option>
                  <option value="custom" hidden>自定义（保留当前）</option>
                </select>
              </div>
            </div>
            <div id="ai-cfg-context-wrap">
              ${switchRowHtml('ai-cfg-auto-context', cfg.autoIdeContext === true, '自动附带当前文件', '')}
              ${switchRowHtml('ai-cfg-inject-rules', cfg.injectMyideRules !== false, '附加项目规范', '')}
            </div>
            <button type="button" class="set-item set-row-link" id="ai-cfg-toolkits-wrap" data-open-sub="toolkits">
              <span class="set-toggle-title">扩展工具</span>
              <span class="set-row-right"><span class="set-row-val set-tabular" id="ai-toolkits-count"></span>${CHEV_RIGHT_SVG}</span>
            </button>
          </div>
        </div>
      </div>

      <div class="set-ai-subpage" data-subpage="engines" hidden>
        <div class="set-group">
          <div class="set-group-head">
            <h3 class="set-group-title">快捷栏显示</h3>
            <span class="set-group-note" id="ai-cfg-visible-meta"></span>
          </div>
          <div class="set-card">
            <div id="ai-cfg-visible-chips" class="set-eng-list" role="group" aria-label="顶部快捷栏显示的执行模式"></div>
          </div>
        </div>

        <div class="set-group">
          <div class="set-group-head"><h3 class="set-group-title">后台进程</h3></div>
          <div class="set-card">
            <div class="set-item">
              <label class="set-toggle-title" for="ai-cfg-cli-idle">空闲自动回收</label>
              <select id="ai-cfg-cli-idle" class="set-select-compact" aria-label="空闲自动回收">
                <option value="15"${Number(cfg.cliIdleMinutes ?? 30) === 15 ? ' selected' : ''}>15 分钟</option>
                <option value="30"${Number(cfg.cliIdleMinutes ?? 30) === 30 ? ' selected' : ''}>30 分钟</option>
                <option value="60"${Number(cfg.cliIdleMinutes ?? 30) === 60 ? ' selected' : ''}>60 分钟</option>
                <option value="120"${Number(cfg.cliIdleMinutes ?? 30) === 120 ? ' selected' : ''}>2 小时</option>
                <option value="0"${Number(cfg.cliIdleMinutes ?? 30) === 0 ? ' selected' : ''}>不自动回收</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      <div class="set-ai-subpage" data-subpage="eng-standard" hidden>
        <div class="set-group">
          <div class="set-group-head"><h3 class="set-group-title">接口与模型</h3></div>
          <div class="set-card">
            <div id="ai-cfg-standard-wrap" class="set-ai-std-block">
              <div class="set-card-pad set-ai-std-form">
                <div class="set-grid-2" style="margin-bottom:12px">
                  <div class="set-field">
                    <label class="m-label" for="ai-cfg-prov">服务商</label>
                    <select id="ai-cfg-prov">${provs.map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>').join('')}</select>
                  </div>
                  <div class="set-field">
                    <label class="m-label" for="ai-cfg-standard-protocol">接口协议</label>
                    <select id="ai-cfg-standard-protocol">
                      <option value="auto" ${(!cfg.protocol || cfg.protocol === 'auto') ? 'selected' : ''}>自动识别</option>
                      <option value="openai" ${cfg.protocol === 'openai' ? 'selected' : ''}>OpenAI 兼容</option>
                      <option value="anthropic" ${cfg.protocol === 'anthropic' ? 'selected' : ''}>Anthropic Messages</option>
                    </select>
                  </div>
                </div>
                <div class="set-field" style="margin-bottom:12px">
                  <label class="m-label" for="ai-cfg-url">服务地址（Base URL）</label>
                  <input id="ai-cfg-url" type="text" placeholder="例如 https://api.openai.com/v1 或 http://host/gateway" value="${esc(cfg.baseUrl || '')}" spellcheck="false">
                </div>
                <div class="set-field" style="margin-bottom:12px">
                  <label class="m-label" for="ai-cfg-key">API Key</label>
                  <div class="set-input-row">
                    <input id="ai-cfg-key" type="password" autocomplete="off" placeholder="sk-…（本地服务可留空）" value="${esc(cfg.apiKey || '')}" spellcheck="false">
                    <button type="button" class="tb-btn set-ghost-btn ai-key-eye-btn" id="ai-cfg-key-toggle" aria-label="显示 API Key" aria-pressed="false" title="显示 / 隐藏 API Key">${EYE_SVG}</button>
                  </div>
                </div>
                <div class="set-field">
                  <label class="m-label" for="ai-cfg-model">模型 <span class="set-field-hint" id="ai-cfg-model-meta"></span></label>
                  <div class="set-input-row">
                    <input id="ai-cfg-model" type="text" list="ai-model-list" placeholder="填完地址与 Key 后拉取或手动输入" value="${esc(cfg.model || '')}" spellcheck="false">
                    <button type="button" class="tb-btn" id="ai-cfg-fetch-models">拉取模型</button>
                    <button type="button" class="tb-btn" id="ai-cfg-test">测试连接</button>
                  </div>
                  <datalist id="ai-model-list"></datalist>
                  <div id="ai-cfg-selected-models" class="ai-selected-models hidden" role="region" aria-label="已选模型列表">
                    <div class="ai-selected-models-head">
                      <div class="ai-selected-models-head-left">
                        <span class="ai-selected-models-title">已选模型</span>
                        <span id="ai-cfg-selected-models-count" class="ai-selected-models-count"></span>
                      </div>
                      <div class="ai-selected-models-actions">
                        <button type="button" class="tb-btn set-ghost-btn set-btn-sm hidden" id="ai-cfg-model-add">+ 加入列表</button>
                        <button type="button" class="tb-btn set-ghost-btn set-btn-sm hidden" id="ai-cfg-model-picker-open">展开列表</button>
                        <button type="button" class="tb-btn set-ghost-btn set-btn-sm hidden" id="ai-cfg-model-clear">清空</button>
                      </div>
                    </div>
                    <div id="ai-cfg-selected-models-chips" class="ai-selected-model-chips"></div>
                  </div>
                  <div id="ai-cfg-model-params" class="ai-model-params hidden" role="region" aria-label="当前模型参数"></div>
                  <div id="ai-cfg-model-picker" class="ai-model-picker hidden" role="region" aria-label="可用模型列表">
                    <div class="ai-model-picker-head">
                      <input id="ai-cfg-model-filter" type="text" class="ai-model-picker-filter" placeholder="筛选模型名称…" spellcheck="false" autocomplete="off">
                      <span id="ai-cfg-model-picker-count" class="ai-model-picker-count"></span>
                      <button type="button" class="tb-btn set-ghost-btn set-btn-sm ai-model-picker-select-all" id="ai-cfg-model-select-all" aria-pressed="false">全选</button>
                      <button type="button" class="tb-btn set-ghost-btn set-btn-sm ai-model-picker-close" id="ai-cfg-model-picker-close" aria-label="收起模型列表">收起</button>
                    </div>
                    <div id="ai-cfg-model-picker-tip" class="ai-model-picker-tip hidden"></div>
                    <div id="ai-cfg-model-picker-list" class="ai-model-picker-list" role="listbox" aria-multiselectable="true" aria-label="模型选项"></div>
                  </div>
                </div>
                <div id="ai-cfg-conn-status" class="ai-std-conn-status hidden" role="status" aria-live="polite"></div>
              </div>
              <button type="button" class="set-item set-row-link" id="ai-open-std-more" data-open-sub="std-more">
                <span class="set-toggle-title">更多能力</span>
                <span class="set-row-right"><span class="set-row-val set-tabular" id="ai-std-more-val">${esc((Number(cfg.maxRounds) || 30) + ' 轮')}</span>${CHEV_RIGHT_SVG}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="set-ai-subpage" data-subpage="eng-dsh" hidden>
        <div class="set-group">
          <div class="set-group-head"><h3 class="set-group-title">连接与启动器</h3></div>
          <div class="set-card">
            <div class="set-card-pad" id="ai-cfg-dsh-wrap">
              <div class="set-inline-status" style="margin-bottom:10px">
                <span class="set-dot muted" id="ai-dsh-dot"></span>
                <span id="ai-dsh-status" role="status">未检查本机安装</span>
                <button type="button" id="ai-dsh-detect" class="tb-btn set-ghost-btn set-btn-sm" style="margin-left:auto">检查安装</button>
              </div>
              <div class="set-field" style="margin:0">
                <label class="m-label" for="ai-cfg-dsh">DSH 启动器（dsh.cmd）</label>
                <div class="set-input-row">
                  <input id="ai-cfg-dsh" type="text" value="${esc(cfg.dshPath || '')}" placeholder="DeepSeek Harness\\resources\\runtime\\cli\\bin\\dsh.cmd" spellcheck="false">
                  <button type="button" id="ai-dsh-pick" class="tb-btn">浏览…</button>
                </div>
              </div>
            </div>
            <button type="button" class="set-item set-row-link" id="ai-jump-dsh" data-jump-cat="dsh">
              <span class="set-toggle-title">DSH 详细配置</span>
              <span class="set-row-right">${CHEV_RIGHT_SVG}</span>
            </button>
          </div>
        </div>
      </div>

      <div class="set-ai-subpage" data-subpage="eng-codex" hidden>
        <div class="set-group">
          <div class="set-group-head"><h3 class="set-group-title">连接与启动器</h3></div>
          <div class="set-card">
            <div class="set-card-pad" id="ai-cfg-codex-wrap">
              <div class="set-inline-status" style="margin-bottom:10px">
                <span class="set-dot muted" id="ai-codex-dot"></span>
                <span id="ai-codex-status" role="status">使用本机 Codex 已有登录态</span>
                <button type="button" id="ai-codex-detect" class="tb-btn set-ghost-btn set-btn-sm" style="margin-left:auto">检查安装</button>
              </div>
              <div class="set-field">
                <label class="m-label" for="ai-cfg-codex">Codex CLI 启动器 <span class="set-field-hint">留空自动查找</span></label>
                <div class="set-input-row">
                  <input id="ai-cfg-codex" type="text" value="${esc(cfg.codexPath || '')}" placeholder="codex.cmd / codex.exe" spellcheck="false">
                  <button type="button" id="ai-codex-pick" class="tb-btn">浏览…</button>
                </div>
              </div>
              <div class="set-field" style="margin:0">
                <label class="m-label" for="ai-cfg-codex-desktop">Codex 桌面端路径（Windows）</label>
                <div class="set-input-row">
                  <input id="ai-cfg-codex-desktop" type="text" value="${esc(cfg.codexDesktopPath || '')}" placeholder="桌面应用的 .exe 绝对路径" spellcheck="false">
                  <button type="button" id="ai-codex-desktop-pick" class="tb-btn">浏览…</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="set-ai-subpage" data-subpage="eng-antigravity" hidden>
        <div class="set-group">
          <div class="set-group-head"><h3 class="set-group-title">连接与启动器</h3></div>
          <div class="set-card">
            <div class="set-card-pad" id="ai-cfg-antigravity-wrap">
              <div class="set-inline-status" style="margin-bottom:10px">
                <span class="set-dot muted" id="ai-antigravity-dot"></span>
                <span id="ai-antigravity-status" role="status">连接本机 Antigravity CLI</span>
                <div class="set-item-ctrl" style="margin-left:auto">
                  <button type="button" id="ai-antigravity-detect" class="tb-btn set-ghost-btn set-btn-sm">检查安装</button>
                  <button type="button" id="ai-antigravity-connect" class="tb-btn set-btn-sm">连接</button>
                  <button type="button" id="ai-antigravity-open-app" class="tb-btn set-btn-sm hidden">打开 Antigravity</button>
                </div>
              </div>
              <div class="set-field">
                <label class="m-label" for="ai-cfg-antigravity">Antigravity 启动器 <span class="set-field-hint">留空自动查找 agy.exe</span></label>
                <div class="set-input-row">
                  <input id="ai-cfg-antigravity" type="text" value="${esc(cfg.antigravityPath || '')}" placeholder="agy.exe 的绝对路径" spellcheck="false">
                  <button type="button" id="ai-antigravity-pick" class="tb-btn">浏览…</button>
                </div>
              </div>
              <div class="set-field" style="margin:0">
                <label class="m-label" for="ai-cfg-antigravity-proxy">代理地址 <span class="set-field-hint">留空跟随系统代理，仅作用于 CLI</span></label>
                <input id="ai-cfg-antigravity-proxy" type="text" value="${esc(cfg.antigravityProxy || '')}" placeholder="例如 http://127.0.0.1:10808" spellcheck="false">
              </div>
            </div>
            <div id="ai-cfg-antigravity-home-row">
              ${switchRowHtml('ai-cfg-antigravity-project-mcp', cfg.antigravityProjectMcpEnabled === true, '只读项目树（MCP）', '')}
            </div>
          </div>
        </div>
      </div>

      <div class="set-ai-subpage" data-subpage="eng-trae" hidden>
        <div class="set-group">
          <div class="set-group-head"><h3 class="set-group-title">连接与启动器</h3></div>
          <div class="set-card">
            <div class="set-card-pad" id="ai-cfg-trae-wrap">
              <div class="set-inline-status" style="margin-bottom:10px">
                <span class="set-dot muted" id="ai-trae-dot"></span>
                <span id="ai-trae-status" role="status">连接本机 Trae CLI</span>
                <div class="set-item-ctrl" style="margin-left:auto">
                  <button type="button" id="ai-trae-copy-install" class="tb-btn set-btn-sm hidden">复制安装命令</button>
                  <button type="button" id="ai-trae-login" class="tb-btn set-ghost-btn set-btn-sm">终端登录</button>
                  <button type="button" id="ai-trae-sandbox" class="tb-btn set-ghost-btn set-btn-sm">打开 CLI 终端</button>
                  <button type="button" id="ai-trae-detect" class="tb-btn set-ghost-btn set-btn-sm">检查安装</button>
                </div>
              </div>
              <div class="set-field">
                <label class="m-label" for="ai-cfg-trae">Trae CLI 启动器 <span class="set-field-hint">留空自动查找 traex.exe</span></label>
                <div class="set-input-row">
                  <input id="ai-cfg-trae" type="text" value="${esc(cfg.traePath || '')}" placeholder="traex.exe / traecli.cmd 绝对路径" spellcheck="false">
                  <button type="button" id="ai-trae-pick" class="tb-btn">浏览…</button>
                </div>
              </div>
              <div class="set-field" style="margin:0">
                <label class="m-label" for="ai-cfg-trae-proxy">代理地址 <span class="set-field-hint">留空跟随系统代理，仅作用于 CLI</span></label>
                <input id="ai-cfg-trae-proxy" type="text" value="${esc(cfg.traeProxy || '')}" placeholder="例如 http://127.0.0.1:10808" spellcheck="false">
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="set-ai-subpage" data-subpage="eng-workbuddy" hidden>
        <div class="set-group">
          <div class="set-group-head"><h3 class="set-group-title">连接与启动器</h3></div>
          <div class="set-card">
            <div class="set-card-pad" id="ai-cfg-workbuddy-wrap">
              <div class="set-inline-status" style="margin-bottom:10px">
                <span class="set-dot muted" id="ai-workbuddy-dot"></span>
                <span id="ai-workbuddy-status" role="status">连接本机 WorkBuddy Code CLI</span>
                <div class="set-item-ctrl" style="margin-left:auto">
                  <button type="button" id="ai-workbuddy-copy-install" class="tb-btn set-btn-sm hidden">复制安装命令</button>
                  <button type="button" id="ai-workbuddy-login" class="tb-btn set-ghost-btn set-btn-sm">终端登录</button>
                  <button type="button" id="ai-workbuddy-detect" class="tb-btn set-ghost-btn set-btn-sm">检查安装</button>
                </div>
              </div>
              <div class="set-field">
                <label class="m-label" for="ai-cfg-workbuddy">CodeBuddy 启动器 <span class="set-field-hint">留空自动查找 codebuddy.exe</span></label>
                <div class="set-input-row">
                  <input id="ai-cfg-workbuddy" type="text" value="${esc(cfg.workbuddyPath || '')}" placeholder="codebuddy.exe / codebuddy.cmd 绝对路径" spellcheck="false">
                  <button type="button" id="ai-workbuddy-pick" class="tb-btn">浏览…</button>
                </div>
              </div>
              <div class="set-field">
                <label class="m-label" for="ai-cfg-workbuddy-env">站点环境</label>
                <select id="ai-cfg-workbuddy-env">
                  <option value="">自动</option>
                  <option value="internal"${cfg.workbuddyEnv === 'internal' ? ' selected' : ''}>国内站</option>
                  <option value="external"${cfg.workbuddyEnv === 'external' ? ' selected' : ''}>国际站</option>
                  <option value="selfhosted"${cfg.workbuddyEnv === 'selfhosted' ? ' selected' : ''}>企业版</option>
                  <option value="iOA"${cfg.workbuddyEnv === 'iOA' ? ' selected' : ''}>iOA</option>
                </select>
              </div>
              <div class="set-field" style="margin:0">
                <label class="m-label" for="ai-cfg-workbuddy-proxy">代理地址 <span class="set-field-hint">留空跟随系统代理，仅作用于 CLI</span></label>
                <input id="ai-cfg-workbuddy-proxy" type="text" value="${esc(cfg.workbuddyProxy || '')}" placeholder="例如 http://127.0.0.1:10808" spellcheck="false">
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="set-ai-subpage" data-subpage="toolkits" hidden>
        <div class="set-group">
          <div class="set-group-head">
            <h3 class="set-group-title">按功能域管理</h3>
            <span class="set-group-note" id="ai-std-toolkits-meta"></span>
          </div>
          <div class="set-card">
            <div class="set-card-pad" id="ai-std-toolkits-list"></div>
          </div>
        </div>
      </div>

      <div class="set-ai-subpage" data-subpage="std-more" hidden>
        <div class="set-group">
          <div class="set-group-head"><h3 class="set-group-title">普通助手扩展能力</h3></div>
          <div class="set-card">
            <details class="set-fold set-fold-first" id="ai-cfg-adv" ${(cfg.systemPrompt || cfg.inlineComplete || cfg.customContextWindow) ? 'open' : ''}>
              <summary>${CHEV_SVG} 高级选项 <span class="set-fold-meta" id="ai-cfg-adv-meta">${esc((Number(cfg.maxRounds) || 30) + ' 轮' + (cfg.inlineComplete ? ' · 行内补全已开' : ''))}</span></summary>
              <div class="set-fold-body">
                <div class="set-grid-2" style="margin-bottom:12px">
                  <div class="set-field">
                    <label class="m-label" for="ai-cfg-standard-maxrounds">最大自主轮次 <span class="set-field-hint">5–100</span></label>
                    <input id="ai-cfg-standard-maxrounds" type="number" min="5" max="100" step="1" value="${esc(Number(cfg.maxRounds) || 30)}">
                  </div>
                  <div class="set-field">
                    <label class="m-label" for="ai-cfg-standard-ctxwindow">自定义上下文窗口 <span class="set-field-hint">留空自动检测</span></label>
                    <input id="ai-cfg-standard-ctxwindow" type="number" min="4096" step="1024" placeholder="例如 128000" value="${esc(cfg.customContextWindow || '')}">
                  </div>
                </div>
                <div class="set-field">
                  <label class="m-label" for="ai-cfg-sys">系统提示词（System Prompt）</label>
                  <textarea id="ai-cfg-sys" rows="3" placeholder="可选，补充编码偏好与输出规范…">${esc(cfg.systemPrompt || '')}</textarea>
                </div>
                <div class="set-fold-switch">
                  ${switchRowHtml('ai-cfg-inline', !!cfg.inlineComplete, '编辑器行内补全', '')}
                </div>
              </div>
            </details>
            <details class="set-fold" id="ai-std-mcp-fold">
              <summary>${CHEV_SVG} MCP 服务器 <span class="set-fold-meta" id="ai-std-mcp-meta"></span></summary>
              <div class="set-fold-body">
                <div id="ai-std-mcp-list"></div>
                <div class="ai-std-subform">
                  <div class="set-grid-2" style="margin-bottom:8px">
                    <div class="set-field" style="margin:0">
                      <label class="m-label" for="ai-std-mcp-name">名称</label>
                      <input id="ai-std-mcp-name" type="text" placeholder="例如 github 或 docs" spellcheck="false">
                    </div>
                    <div class="set-field" style="margin:0">
                      <label class="m-label" for="ai-std-mcp-transport">传输类型</label>
                      <select id="ai-std-mcp-transport">
                        <option value="stdio">stdio（本地命令）</option>
                        <option value="http">http（远程端点）</option>
                      </select>
                    </div>
                  </div>
                  <div id="ai-std-mcp-stdio-fields" class="set-grid-2" style="margin-bottom:8px">
                    <div class="set-field" style="margin:0">
                      <label class="m-label" for="ai-std-mcp-cmd">命令</label>
                      <input id="ai-std-mcp-cmd" type="text" placeholder="例如 npx 或 node" spellcheck="false">
                    </div>
                    <div class="set-field" style="margin:0">
                      <label class="m-label" for="ai-std-mcp-args">参数 <span class="set-field-hint">空格分隔</span></label>
                      <input id="ai-std-mcp-args" type="text" placeholder="-y @modelcontextprotocol/server-filesystem ." spellcheck="false">
                    </div>
                  </div>
                  <div id="ai-std-mcp-http-fields" class="set-field hidden" style="margin-bottom:8px">
                    <label class="m-label" for="ai-std-mcp-url">服务 URL</label>
                    <input id="ai-std-mcp-url" type="text" placeholder="http://127.0.0.1:8080/mcp" spellcheck="false">
                  </div>
                  <div class="set-button-row" style="margin-top:4px">
                    <button type="button" class="tb-btn primary set-btn-sm" id="ai-std-mcp-add">添加并保存</button>
                    <button type="button" class="tb-btn set-ghost-btn set-btn-sm" id="ai-std-mcp-refresh">刷新状态</button>
                  </div>
                </div>
              </div>
            </details>
            <details class="set-fold" id="ai-std-skills-fold">
              <summary>${CHEV_SVG} 项目 Skills 与规则 <span class="set-fold-meta" id="ai-std-skills-meta"></span></summary>
              <div class="set-fold-body">
                <div class="set-button-row" style="margin:0 0 8px;justify-content:flex-end">
                  <button type="button" class="tb-btn set-ghost-btn set-btn-sm" id="ai-std-skills-refresh" style="flex:none">刷新</button>
                </div>
                <div id="ai-std-skills-list"></div>
              </div>
            </details>
            <details class="set-fold" id="ai-std-memory-fold">
              <summary>${CHEV_SVG} 本地长期记忆 <span class="set-fold-meta" id="ai-std-memory-meta"></span></summary>
              <div class="set-fold-body">
                <div id="ai-std-memory-list"></div>
                <div class="ai-std-subform">
                  <div class="set-field" style="margin-bottom:8px">
                    <label class="m-label" for="ai-std-mem-title">记忆标题</label>
                    <input id="ai-std-mem-title" type="text" placeholder="例如：代码风格偏好 / 接口规范" spellcheck="false">
                  </div>
                  <div class="set-field" style="margin-bottom:8px">
                    <label class="m-label" for="ai-std-mem-content">记忆内容</label>
                    <textarea id="ai-std-mem-content" rows="2" placeholder="记录希望助手在本项目持续记住的事实或约定（请勿保存密钥）…"></textarea>
                  </div>
                  <div class="set-button-row" style="margin-top:4px">
                    <button type="button" class="tb-btn primary set-btn-sm" id="ai-std-mem-add">添加记忆</button>
                  </div>
                </div>
              </div>
            </details>
          </div>
        </div>
      </div>

      <div class="set-sticky-foot set-dirty-bar" id="ai-cfg-foot" hidden>
        <span id="ai-cfg-dirty" class="set-dirty-badge" hidden>有未保存更改</span>
        <span class="set-note set-inline-status-msg" id="ai-cfg-save-state" role="status"></span>
        <div class="set-dirty-actions">
          <button type="button" class="tb-btn set-ghost-btn" id="ai-cfg-discard">放弃更改</button>
          <button type="button" class="tb-btn primary" id="ai-cfg-save">保存更改</button>
        </div>
      </div>`;

    const provSel = document.getElementById('ai-cfg-prov');
    const engineSel = document.getElementById('ai-cfg-engine');
    const footEl = document.getElementById('ai-cfg-foot');
    const dirtyBadge = document.getElementById('ai-cfg-dirty');
    const saveStateEl = document.getElementById('ai-cfg-save-state');
    engineSel.value = initEngine;

    // 二级下钻子页切换（面包屑 ‹ AI 助手 / 子页名）
    const SUB_META = {
      engines: { title: '快捷栏与进程回收', parent: 'AI 助手', back: null },
      'eng-standard': { title: '普通助手（API）', parent: 'AI 助手', back: null },
      'eng-dsh': { title: 'DeepSeek Harness', parent: 'AI 助手', back: null },
      'eng-codex': { title: 'Codex', parent: 'AI 助手', back: null },
      'eng-antigravity': { title: 'Antigravity', parent: 'AI 助手', back: null },
      'eng-trae': { title: 'Trae CLI', parent: 'AI 助手', back: null },
      'eng-workbuddy': { title: 'WorkBuddy CLI', parent: 'AI 助手', back: null },
      toolkits: { title: '扩展工具', parent: 'AI 助手', back: null },
      'std-more': { title: '更多能力', parent: '普通助手（API）', back: 'eng-standard' },
    };
    let activeSub = null;
    const setSubPage = (sub) => {
      activeSub = sub && SUB_META[sub] ? sub : null;
      const home = list.querySelector('#ai-home-view');
      if (home) home.hidden = !!activeSub;
      list.querySelectorAll('.set-ai-subpage').forEach(el => {
        el.hidden = el.dataset.subpage !== activeSub;
      });
      if (activeSub) {
        const meta = SUB_META[activeSub];
        setBreadcrumb(meta.parent, meta.title, () => setSubPage(meta.back));
      } else {
        setBreadcrumb();
        const titleEl = document.getElementById('set-title');
        if (titleEl) titleEl.textContent = 'AI 助手';
      }
      const scroller = hostBox?.querySelector('#set-scroll');
      if (scroller) scroller.scrollTop = 0;
    };
    list.querySelectorAll('[data-open-sub]').forEach(btn => {
      btn.onclick = () => setSubPage(btn.dataset.openSub);
    });
    list.querySelector('#ai-jump-dsh')?.addEventListener('click', () => {
      hostBox?._switchCat?.('dsh');
    });

    // 即时生效微任务合并器：交互立即生效（<1ms），并允许同步测试批操作被 #ai-cfg-save 合并为单次写入
    let pendingInstantPatch = null;
    let instantScheduled = false;
    let instantSeq = 0;
    const cancelPendingInstant = () => {
      pendingInstantPatch = null;
      instantScheduled = false;
      instantSeq++;
    };
    const flushInstantSave = async () => {
      instantScheduled = false;
      const patch = pendingInstantPatch;
      pendingInstantPatch = null;
      if (!patch || !aiAlive() || !window.AiPanel?.setConfig) return;
      const seq = ++instantSeq;
      try {
        await AiPanel.setConfig(patch);
        if (!aiAlive() || seq !== instantSeq) return;
        Object.assign(cfg, patch);
        flashSaved('已保存');
      } catch (error) {
        if (aiAlive()) MI.toast(error?.message || 'AI配置未保存', 'err');
      }
    };
    const queueInstantSave = (patch) => {
      if (!patch || typeof patch !== 'object') return;
      pendingInstantPatch = { ...(pendingInstantPatch || {}), ...patch };
      if (!instantScheduled) {
        instantScheduled = true;
        queueMicrotask(() => { void flushInstantSave(); });
      }
    };

    const setDotTone = (el, tone = '') => {
      if (!el) return;
      el.classList.remove('muted', 'warn', 'err');
      if (tone) el.classList.add(tone);
    };
    const dotToneForEngine = (v) => {
      if (v === 'standard') {
        if (probeState.standard === 'ok') return '';
        if (probeState.standard === 'err') return 'err';
        const u = document.getElementById('ai-cfg-url')?.value.trim();
        const m = document.getElementById('ai-cfg-model')?.value.trim();
        return (u && m) ? '' : 'muted';
      }
      if (v === 'antigravity-desktop') return '';
      return probeState[v] === 'ok' ? '' : (probeState[v] === 'err' ? 'err' : 'muted');
    };
    const engineGroupOf = (eng) => {
      if (eng === 'dsh' || eng === 'dsh-cli') return 'dsh';
      if (eng === 'codex' || eng === 'codex-cli') return 'codex';
      if (eng === 'antigravity' || eng === 'antigravity-desktop') return 'antigravity';
      if (eng === 'trae-cli') return 'trae-cli';
      if (eng === 'workbuddy-cli') return 'workbuddy-cli';
      return 'standard';
    };
    const syncCurrentEngineBadges = () => {
      const curGroup = engineGroupOf(engineSel.value);
      list.querySelectorAll('[data-eng-group]').forEach(row => {
        const isCur = row.dataset.engGroup === curGroup;
        row.classList.toggle('is-current', isCur);
        const badge = row.querySelector('.set-eng-current-badge');
        if (badge) badge.hidden = !isCur;
      });
    };
    const syncEngineSummaries = () => {
      const envLabels = { internal: '国内站', external: '国际站', iOA: 'iOA', selfhosted: '企业版' };
      const setText = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
      const stdModel = document.getElementById('ai-cfg-model')?.value.trim() || cfg.model || '';
      setText('ai-summary-standard', stdModel || '未配置');
      const dshPathVal = document.getElementById('ai-cfg-dsh')?.value.trim() ?? (cfg.dshPath || '');
      setText('ai-summary-dsh', dshPathVal ? '已自定义' : '自动查找');
      const codexP = document.getElementById('ai-cfg-codex')?.value.trim() ?? (cfg.codexPath || '');
      const codexDp = document.getElementById('ai-cfg-codex-desktop')?.value.trim() ?? (cfg.codexDesktopPath || '');
      setText('ai-summary-codex', (codexP || codexDp) ? '已自定义' : '自动查找');
      const agyP = document.getElementById('ai-cfg-antigravity')?.value.trim() ?? (cfg.antigravityPath || '');
      const agyPx = document.getElementById('ai-cfg-antigravity-proxy')?.value.trim() ?? (cfg.antigravityProxy || '');
      setText('ai-summary-antigravity', agyPx || (agyP ? '已自定义' : '自动查找'));
      const traeP = document.getElementById('ai-cfg-trae')?.value.trim() ?? (cfg.traePath || '');
      const traePx = document.getElementById('ai-cfg-trae-proxy')?.value.trim() ?? (cfg.traeProxy || '');
      setText('ai-summary-trae', traePx || (traeP ? '已自定义' : '自动查找'));
      const wbEnv = document.getElementById('ai-cfg-workbuddy-env')?.value ?? (cfg.workbuddyEnv || '');
      const wbP = document.getElementById('ai-cfg-workbuddy')?.value.trim() ?? (cfg.workbuddyPath || '');
      const wbPx = document.getElementById('ai-cfg-workbuddy-proxy')?.value.trim() ?? (cfg.workbuddyProxy || '');
      setText('ai-summary-workbuddy', wbEnv ? (envLabels[wbEnv] || wbEnv) : (wbPx || (wbP ? '已自定义' : '自动查找')));
    };
    const syncHeroBadge = () => {
      const v = engineSel.value;
      const meta = AI_ENGINES.find(e => e.id === v) || AI_ENGINES[0];
      const dotTone = dotToneForEngine(v);
      const dotEl = document.getElementById('ai-engine-dot');
      setDotTone(dotEl, dotTone);
      const labelEl = document.getElementById('ai-engine-label');
      if (labelEl) {
        const statusHint = dotTone === '' ? '就绪' : (dotTone === 'err' ? '未就绪' : '未检测');
        labelEl.title = `${meta.name}（${statusHint}）· ${meta.desc}`;
      }
      list.querySelectorAll('[data-eng-dot]').forEach(el => {
        setDotTone(el, dotToneForEngine(el.dataset.engDot));
      });
      syncCurrentEngineBadges();
      syncEngineSummaries();
    };

    const TOOLKIT_META_FALLBACK = [
      { id: 'browser', label: '内置浏览器', desc: '网页读取、接口抓包、B 站字幕、截图与交互', toolCount: 17, readOnlyOnly: false },
      { id: 'database', label: '数据库工作台', desc: '连接管理、表结构、SQL 查询与导出', toolCount: 4, readOnlyOnly: false },
      { id: 'ssh', label: '远程服务器与 SSH', desc: '远程终端、系统概览、运维查询与文件传输', toolCount: 11, readOnlyOnly: false },
      { id: 'launch', label: '服务进程管理', desc: '已配置服务启停、日志与就绪诊断', toolCount: 6, readOnlyOnly: false },
      { id: 'study', label: '学习工作台', desc: '视频进度、同步字幕、截帧跳转与学习产物', toolCount: 5, readOnlyOnly: false },
      { id: 'reader', label: '阅读器与书架', desc: '书架书签、章节检索、摘录笔记与伴读目录', toolCount: 10, readOnlyOnly: false },
      { id: 'editor', label: '编辑器感知', desc: '当前标签、未保存内容与大纲章节', toolCount: 3, readOnlyOnly: true },
    ];
    const dynamicTkMeta = window.AiPanel?.getToolkitMeta?.() || [];
    const TOOLKIT_DOMAIN_ITEMS = TOOLKIT_META_FALLBACK.map(d => {
      const live = dynamicTkMeta.find(m => m && m.id === d.id);
      return {
        ...d,
        toolCount: Number.isInteger(live?.toolCount) ? live.toolCount : d.toolCount,
        readOnlyOnly: live?.readOnlyOnly === true || d.readOnlyOnly,
      };
    });
    let toolkitPolicy = (() => {
      const raw = cfg.toolkitPolicy && typeof cfg.toolkitPolicy === 'object' ? cfg.toolkitPolicy : {};
      const out = {};
      for (const d of TOOLKIT_DOMAIN_ITEMS) {
        const v = String(raw[d.id] || 'enabled').trim().toLowerCase();
        if (d.readOnlyOnly) {
          out[d.id] = v === 'disabled' ? 'disabled' : 'enabled';
        } else {
          out[d.id] = (v === 'disabled' || v === 'readonly') ? v : 'enabled';
        }
      }
      return out;
    })();

    const SETTINGS_PERM_PRESETS = {
      ask: { permWrite: 'confirm', permRun: 'confirm', codexPermission: 'read-only', antigravityPermission: 'ask', traePermission: 'ask', workbuddyPermission: 'ask' },
      auto: { permWrite: 'auto', permRun: 'auto', codexPermission: 'workspace-write', antigravityPermission: 'workspace-auto', traePermission: 'workspace-auto', workbuddyPermission: 'workspace-auto' },
      full: { permWrite: 'full', permRun: 'full', codexPermission: 'danger-full-access', antigravityPermission: 'full-access', traePermission: 'full-access', workbuddyPermission: 'full-access' },
    };
    const permTierForEngine = (eng) => {
      if (eng === 'codex' || eng === 'codex-cli') {
        if (cfg.codexPermission === 'danger-full-access') return 'full';
        if (cfg.codexPermission === 'workspace-write') return 'auto';
        return 'ask';
      }
      if (eng === 'antigravity') {
        if (cfg.antigravityPermission === 'full-access') return 'full';
        if (cfg.antigravityPermission === 'workspace-auto') return 'auto';
        return 'ask';
      }
      if (eng === 'trae-cli' || eng === 'workbuddy-cli') {
        const key = eng === 'trae-cli' ? 'traePermission' : 'workbuddyPermission';
        if (cfg[key] === 'full-access') return 'full';
        if (cfg[key] === 'workspace-auto') return 'auto';
        return 'ask';
      }
      const pw = cfg.permWrite || 'confirm';
      const pr = cfg.permRun || 'confirm';
      if (pw === 'full' && pr === 'full') return 'full';
      if (pw === 'auto' && pr === 'auto') return 'auto';
      if ((pw === 'confirm' || pw === 'ask') && (pr === 'confirm' || pr === 'ask')) return 'ask';
      return 'custom';
    };
    const permUnifiedSel = document.getElementById('ai-cfg-perm-unified');
    const permSegEl = document.getElementById('ai-cfg-perm-seg');
    let permBaselineTier = permTierForEngine(initEngine);
    const syncPermSegButtons = (tier) => {
      permSegEl?.querySelectorAll('[data-perm-tier]').forEach(btn => {
        const active = btn.dataset.permTier === tier;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-checked', String(active));
      });
    };
    const syncPermDropdownForEngine = (eng, resetIfUnedited = true) => {
      if (!permUnifiedSel) return;
      const tier = permTierForEngine(eng);
      const customOpt = permUnifiedSel.querySelector('option[value="custom"]');
      if (customOpt) customOpt.hidden = tier !== 'custom';
      if (resetIfUnedited) {
        permUnifiedSel.value = tier;
        permBaselineTier = tier;
      }
      syncPermSegButtons(permUnifiedSel.value);
    };
    syncPermDropdownForEngine(initEngine, true);
    permSegEl?.querySelectorAll('[data-perm-tier]').forEach(btn => {
      btn.onclick = () => {
        const tier = btn.dataset.permTier;
        if (!Object.hasOwn(SETTINGS_PERM_PRESETS, tier)) return;
        if (permUnifiedSel) permUnifiedSel.value = tier;
        syncPermSegButtons(tier);
        if (tier !== permBaselineTier) {
          permBaselineTier = tier;
          queueInstantSave(SETTINGS_PERM_PRESETS[tier]);
        }
      };
    });
    permUnifiedSel?.addEventListener('change', () => {
      const tier = permUnifiedSel.value;
      syncPermSegButtons(tier);
      if (tier !== permBaselineTier && Object.hasOwn(SETTINGS_PERM_PRESETS, tier)) {
        permBaselineTier = tier;
        queueInstantSave(SETTINGS_PERM_PRESETS[tier]);
      }
    });

    // 即时生效开关（自动附带文件 / 附加项目规范 / 只读项目树 / 行内补全）
    const bindInstantSwitch = (id, cfgKey) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('change', () => {
        queueInstantSave({ [cfgKey]: el.checked });
      });
    };
    bindInstantSwitch('ai-cfg-auto-context', 'autoIdeContext');
    bindInstantSwitch('ai-cfg-inject-rules', 'injectMyideRules');
    bindInstantSwitch('ai-cfg-antigravity-project-mcp', 'antigravityProjectMcpEnabled');
    bindInstantSwitch('ai-cfg-inline', 'inlineComplete');

    // 底部脏状态条仅追踪文本/模型/路径类未保存改动（空闲态彻底隐藏）
    const captureTextState = () => ({
      antigravityPath: document.getElementById('ai-cfg-antigravity')?.value.trim() || '',
      antigravityProxy: document.getElementById('ai-cfg-antigravity-proxy')?.value.trim() || '',
      traePath: document.getElementById('ai-cfg-trae')?.value.trim() || '',
      traeProxy: document.getElementById('ai-cfg-trae-proxy')?.value.trim() || '',
      workbuddyPath: document.getElementById('ai-cfg-workbuddy')?.value.trim() || '',
      workbuddyProxy: document.getElementById('ai-cfg-workbuddy-proxy')?.value.trim() || '',
      workbuddyEnv: document.getElementById('ai-cfg-workbuddy-env')?.value || '',
      dshPath: document.getElementById('ai-cfg-dsh')?.value.trim() || '',
      codexPath: document.getElementById('ai-cfg-codex')?.value.trim() || '',
      codexDesktopPath: document.getElementById('ai-cfg-codex-desktop')?.value.trim() || '',
      provider: provSel?.value || '',
      protocol: document.getElementById('ai-cfg-standard-protocol')?.value || 'auto',
      baseUrl: document.getElementById('ai-cfg-url')?.value.trim() || '',
      apiKey: document.getElementById('ai-cfg-key')?.value.trim() || '',
      model: document.getElementById('ai-cfg-model')?.value.trim() || '',
      selectedModels: [...selectedModels],
      modelSettings: cloneMap(modelSettings),
      maxRounds: document.getElementById('ai-cfg-standard-maxrounds')?.value || '',
      customContextWindow: document.getElementById('ai-cfg-standard-ctxwindow')?.value || '',
      systemPrompt: document.getElementById('ai-cfg-sys')?.value || '',
    });
    const readAiFormSnapshot = () => JSON.stringify(captureTextState());
    let savedSnapshot = null;
    let savedTextState = null;
    const syncDirty = () => {
      if (savedSnapshot === null || !dirtyBadge) return;
      const dirty = readAiFormSnapshot() !== savedSnapshot;
      dirtyBadge.hidden = !dirty;
      if (dirty && saveStateEl && saveStateEl.textContent) {
        saveStateEl.textContent = '';
        saveStateEl.classList.remove('is-ok', 'is-err');
      }
      if (footEl) {
        const hasStatus = !!(saveStateEl && saveStateEl.textContent.trim());
        footEl.hidden = !dirty && !hasStatus;
      }
      const moreVal = document.getElementById('ai-std-more-val');
      if (moreVal) {
        const r = Number(document.getElementById('ai-cfg-standard-maxrounds')?.value) || 30;
        moreVal.textContent = `${r} 轮`;
      }
    };

    const syncEngine = (shouldInstantSave = false) => {
      const v = engineSel.value;
      list.querySelectorAll('.set-eng-pill').forEach(btn => {
        const on = btn.dataset.eng === v;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', String(on));
      });
      syncPermDropdownForEngine(v, permUnifiedSel?.value === permBaselineTier);
      syncHeroBadge();
      if (shouldInstantSave) queueInstantSave({ engine: v });
      syncDirty();
    };
    engineSel.onchange = () => syncEngine(true);
    list.querySelectorAll('.set-eng-pill').forEach(btn => {
      btn.onclick = () => {
        if (engineSel.value === btn.dataset.eng) return;
        engineSel.value = btn.dataset.eng;
        engineSel.dispatchEvent(new Event('change'));
      };
    });

    const renderVisibleConfig = () => {
      const chipsEl = document.getElementById('ai-cfg-visible-chips');
      const metaEl = document.getElementById('ai-cfg-visible-meta');
      const countEl = document.getElementById('ai-engines-count');
      if (!chipsEl) return;
      const visibleIds = window.AiPanel?.getVisibleEngines?.() || AI_ENGINES.map(e => e.id);
      const modeText = visibleIds.length <= 1 ? '精简单项' : (visibleIds.length <= 3 ? '快捷分段切换' : '下拉列表');
      if (metaEl) metaEl.textContent = `已显示 ${visibleIds.length}/${AI_ENGINES.length} · ${modeText}`;
      if (countEl) countEl.textContent = `${visibleIds.length}/${AI_ENGINES.length}`;
      chipsEl.innerHTML = AI_ENGINES.map(e => {
        const on = visibleIds.includes(e.id);
        const locked = on && visibleIds.length <= 1;
        const tone = dotToneForEngine(e.id);
        const probeLabel = e.id === 'standard' ? '测试' : (e.id === 'antigravity' ? '连接' : (e.id === 'antigravity-desktop' ? '' : '检查'));
        return `<div class="set-item set-eng-row" data-eng-row="${e.id}">
          <span class="set-eng-row-name" title="${esc(e.desc)}"><span class="set-dot${tone ? ' ' + tone : ''}" data-eng-dot="${e.id}" aria-hidden="true"></span><span>${esc(e.name)}</span></span>
          <div class="set-item-ctrl">
            ${probeLabel ? `<button type="button" class="tb-btn set-ghost-btn set-btn-sm" data-eng-probe="${e.id}">${probeLabel}</button>` : ''}
            <button type="button" class="set-eng-vis-chip set-sw-btn${on ? ' is-on' : ''}${locked ? ' is-locked' : ''}" role="checkbox" aria-checked="${on}" ${locked ? 'aria-disabled="true"' : ''} data-vis-eng="${e.id}" aria-label="快捷栏显示 ${esc(e.name)}" title="${locked ? '至少保留 1 个执行模式' : '在顶栏快捷切换器中显示或隐藏'}"></button>
          </div>
        </div>`;
      }).join('');
      chipsEl.querySelectorAll('.set-eng-vis-chip').forEach(btn => {
        btn.onclick = () => {
          const id = btn.dataset.visEng;
          const curVis = window.AiPanel?.getVisibleEngines?.() || AI_ENGINES.map(e => e.id);
          let next;
          if (curVis.includes(id)) {
            if (curVis.length <= 1) return;
            next = curVis.filter(x => x !== id);
          } else {
            next = [...curVis, id];
          }
          window.AiPanel?.setVisibleEngines?.(next, { switchIfHidden: false });
          renderVisibleConfig();
          flashSaved('已保存');
        };
      });
      chipsEl.querySelectorAll('[data-eng-probe]').forEach(btn => {
        btn.onclick = () => {
          const id = btn.dataset.engProbe;
          if (id === 'dsh' || id === 'dsh-cli') {
            setSubPage('eng-dsh');
            void checkDsh(id);
          } else if (id === 'codex' || id === 'codex-cli') {
            setSubPage('eng-codex');
            void checkCodex();
          } else if (id === 'antigravity') {
            setSubPage('eng-antigravity');
            void checkAntigravity(true);
          } else if (id === 'trae-cli') {
            setSubPage('eng-trae');
            document.getElementById('ai-trae-detect')?.click();
          } else if (id === 'workbuddy-cli') {
            setSubPage('eng-workbuddy');
            document.getElementById('ai-workbuddy-detect')?.click();
          } else if (id === 'standard') {
            setSubPage('eng-standard');
            document.getElementById('ai-cfg-test')?.click();
          }
        };
      });
    };
    renderVisibleConfig();
    syncEngine(false);

    const antigravityConfig = () => ({ ...AiPanel.getConfig(), engine: 'antigravity', antigravityProjectMcpEnabled: document.getElementById('ai-cfg-antigravity-project-mcp').checked, antigravityPath: document.getElementById('ai-cfg-antigravity').value.trim(), antigravityProxy: document.getElementById('ai-cfg-antigravity-proxy').value.trim() });
    document.getElementById('ai-antigravity-pick').onclick = async () => {
      const file = await window.myIDE.fs.pickFile('选择 Antigravity 启动器', [{ name: 'Antigravity 启动器', extensions: ['exe'] }]);
      if (!aiAlive()) return;
      if (file) { document.getElementById('ai-cfg-antigravity').value = file; syncDirty(); }
    };
    let antigravityConnectedKey = null;
    const checkAntigravity = async (connect = false) => {
      const status = document.getElementById('ai-antigravity-status');
      const dot = document.getElementById('ai-antigravity-dot');
      const button = document.getElementById(connect ? 'ai-antigravity-connect' : 'ai-antigravity-detect');
      if (button.disabled) return;
      const seq = ++agyReqSeq;
      button.disabled = true;
      setDotTone(dot, 'warn');
      status.textContent = connect ? '正在连接 Antigravity…' : '正在检查 Antigravity…';
      try {
        const config = antigravityConfig();
        const key = JSON.stringify([config.antigravityPath, config.antigravityProxy, App.root]);
        const target = { engine: 'antigravity', rootId: App.root || '', page: App.getPageContext?.(), ...(connect && antigravityConnectedKey === key ? { reconnect: true } : {}) };
        const result = await (connect ? window.myIDE.ai.antigravityConnect(config, target) : window.myIDE.ai.antigravityStatus(config));
        if (!aiAlive() || seq !== agyReqSeq) return;
        if (!connect) document.getElementById('ai-antigravity-open-app').classList.toggle('hidden', result?.desktopAvailable !== true);
        status.textContent = result?.ok ? [connect ? 'Antigravity 已连接' : '已找到 Antigravity', result.version, result.permission?.label, result.sandbox?.label, result.executionAllowed === false ? '当前页面只读' : ''].filter(Boolean).join(' · ') : result?.error || 'Antigravity 未就绪';
        probeState.antigravity = result?.ok ? 'ok' : 'err';
        setDotTone(dot, result?.ok ? '' : 'err');
        syncHeroBadge();
        if (result?.ok && connect) { antigravityConnectedKey = key; document.getElementById('ai-antigravity-connect').textContent = '重新连接'; }
      } catch (error) {
        if (!aiAlive() || seq !== agyReqSeq) return;
        status.textContent = error.message;
        probeState.antigravity = 'err';
        setDotTone(dot, 'err');
        syncHeroBadge();
      } finally {
        if (button.isConnected) button.disabled = false;
      }
    };
    document.getElementById('ai-antigravity-open-app').onclick = async () => {
      try { const result = await window.myIDE.ai.antigravityOpenApp(); if (!result?.ok) throw Error(result?.error || '无法打开 Antigravity'); }
      catch (error) { MI.toast(error.message, 'err'); }
    };
    document.getElementById('ai-antigravity-detect').onclick = () => checkAntigravity();
    document.getElementById('ai-antigravity-connect').onclick = () => checkAntigravity(true);
    const bindAcpEngineCard = (engineId, prefix, { envId = '', sandboxBtnId = '' } = {}) => {
      const pathEl = document.getElementById('ai-cfg-' + prefix);
      const proxyEl = document.getElementById('ai-cfg-' + prefix + '-proxy');
      const envEl = envId ? document.getElementById(envId) : null;
      const dot = document.getElementById('ai-' + prefix + '-dot');
      const statusEl = document.getElementById('ai-' + prefix + '-status');
      const copyBtn = document.getElementById('ai-' + prefix + '-copy-install');
      const loginBtn = document.getElementById('ai-' + prefix + '-login');
      const sandboxBtn = sandboxBtnId ? document.getElementById(sandboxBtnId) : null;
      const detectBtn = document.getElementById('ai-' + prefix + '-detect');
      const pickBtn = document.getElementById('ai-' + prefix + '-pick');
      const foldMeta = document.getElementById('ai-' + prefix + '-fold-meta');
      const updateMeta = () => {
        const envLabels = { internal: '国内站', external: '国际站', iOA: 'iOA', selfhosted: '企业版' };
        const ev = envEl?.value || '';
        const pv = proxyEl?.value.trim() || '';
        const fp = pathEl?.value.trim() || '';
        if (foldMeta) foldMeta.textContent = ev ? (envLabels[ev] || ev) : (pv || (fp ? '已自定义' : '自动查找'));
        syncEngineSummaries();
      };
      pathEl?.addEventListener('input', () => { updateMeta(); syncDirty(); });
      proxyEl?.addEventListener('input', () => { updateMeta(); syncDirty(); });
      envEl?.addEventListener('change', () => { updateMeta(); syncDirty(); });
      pickBtn?.addEventListener('click', async () => {
        const file = await window.myIDE.fs.pickFile('选择 CLI 启动器', [{ name: '可执行文件', extensions: ['exe', 'cmd', 'ps1'] }]);
        if (!aiAlive()) return;
        if (file && pathEl) { pathEl.value = file; updateMeta(); syncDirty(); }
      });
      const currentCfg = () => ({
        ...AiPanel.getConfig(),
        engine: engineId,
        ...(engineId === 'trae-cli'
          ? { traePath: pathEl?.value.trim() || '', traeProxy: proxyEl?.value.trim() || '' }
          : { workbuddyPath: pathEl?.value.trim() || '', workbuddyProxy: proxyEl?.value.trim() || '', workbuddyEnv: envEl?.value || '' }),
      });
      let lastInstallCmd = '';
      const syncActionButtons = (state) => {
        const notInstalled = state === 'not_installed';
        copyBtn?.classList.toggle('hidden', !notInstalled);
        loginBtn?.classList.toggle('hidden', notInstalled);
        sandboxBtn?.classList.toggle('hidden', notInstalled);
        loginBtn?.classList.toggle('set-ghost-btn', state !== 'auth_required');
        sandboxBtn?.classList.toggle('set-ghost-btn', state !== 'sandbox_setup_required');
      };
      const liveSt = window.AiPanel?.getAcpState?.(engineId);
      if (liveSt && ['auth_required', 'sandbox_setup_required', 'not_installed', 'unsupported_version'].includes(liveSt.state)) {
        syncActionButtons(liveSt.state);
        setDotTone(dot, liveSt.state === 'auth_required' || liveSt.state === 'sandbox_setup_required' ? 'warn' : 'err');
        if (statusEl) {
          statusEl.textContent = liveSt.error || (
            liveSt.state === 'sandbox_setup_required' ? '需初始化本地沙箱，请点击「初始化沙箱」并在终端按回车'
              : liveSt.state === 'auth_required' ? '未登录，请点击「终端登录」完成授权'
                : '未就绪'
          );
        }
        if (liveSt.state === 'not_installed') {
          void window.myIDE?.ai?.acp?.account?.(engineId).then(acc => {
            if (aiAlive() && acc?.installCommand) lastInstallCmd = acc.installCommand;
          }).catch(() => {});
        }
      }
      const launchTerminalAction = async (btn, action, okMsg) => {
        if (!btn || btn.disabled) return;
        btn.disabled = true;
        try {
          const res = await window.myIDE?.ai?.acp?.terminalAction?.(engineId, action, currentCfg());
          if (!res?.ok) MI.toast(res?.error || '无法打开终端', 'err');
          else MI.toast(okMsg, 'ok');
        } catch (err) {
          MI.toast(err?.message || '无法打开终端', 'err');
        } finally {
          if (btn.isConnected) btn.disabled = false;
        }
      };
      copyBtn?.addEventListener('click', async () => {
        if (!lastInstallCmd) return;
        try {
          await navigator.clipboard.writeText(lastInstallCmd);
          const orig = copyBtn.textContent;
          copyBtn.textContent = '已复制';
          setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = orig; }, 1600);
        } catch {}
      });
      loginBtn?.addEventListener('click', () => {
        void launchTerminalAction(loginBtn, 'login', '已打开终端，完成登录后回到 AI 面板重连');
      });
      sandboxBtn?.addEventListener('click', () => {
        void launchTerminalAction(sandboxBtn, 'sandbox-setup', '已打开 Trae CLI 终端');
      });
      detectBtn?.addEventListener('click', async () => {
        if (detectBtn.disabled || !window.myIDE?.ai?.acp?.status) return;
        detectBtn.disabled = true;
        setDotTone(dot, 'warn');
        if (statusEl) statusEl.textContent = '正在检查本机安装…';
        try {
          const res = await window.myIDE.ai.acp.status(engineId, currentCfg());
          if (!aiAlive()) return;
          lastInstallCmd = res?.installCommand || '';
          syncActionButtons(res?.ok ? 'ready' : res?.state);
          if (res?.ok) {
            setDotTone(dot, 'ok');
            if (statusEl) statusEl.textContent = res.version ? ('已就绪 · v' + res.version) : '已就绪';
            probeState[engineId] = 'ok';
          } else {
            setDotTone(dot, res?.state === 'auth_required' || res?.state === 'sandbox_setup_required' ? 'warn' : 'err');
            if (statusEl) statusEl.textContent = res?.error || '未就绪';
            probeState[engineId] = 'err';
          }
          syncHeroBadge();
        } catch (err) {
          if (!aiAlive()) return;
          setDotTone(dot, 'err');
          if (statusEl) statusEl.textContent = err?.message || '检查失败';
          probeState[engineId] = 'err';
          syncHeroBadge();
        } finally {
          detectBtn.disabled = false;
        }
      });
      return updateMeta;
    };
    const updateTraeMeta = bindAcpEngineCard('trae-cli', 'trae', { sandboxBtnId: 'ai-trae-sandbox' });
    const updateWorkbuddyMeta = bindAcpEngineCard('workbuddy-cli', 'workbuddy', { envId: 'ai-cfg-workbuddy-env' });
    const cliIdleSel = document.getElementById('ai-cfg-cli-idle');
    if (cliIdleSel) {
      cliIdleSel.addEventListener('change', async () => {
        const minutes = Number(cliIdleSel.value);
        cfg.cliIdleMinutes = minutes;
        await AiPanel.setConfig({ cliIdleMinutes: minutes });
        if (aiAlive()) flashSaved();
      });
    }
    document.getElementById('ai-codex-pick').onclick = async () => {
      const file = await window.myIDE.fs.pickFile('选择 Codex 启动器', [{ name: 'Codex 启动器', extensions: ['cmd', 'exe', 'ps1'] }]);
      if (!aiAlive()) return;
      if (file) { document.getElementById('ai-cfg-codex').value = file; syncDirty(); }
    };
    document.getElementById('ai-codex-desktop-pick').onclick = async () => {
      const file = await window.myIDE.fs.pickFile('选择 Codex 桌面端', [{ name: '应用程序', extensions: ['exe'] }]);
      if (!aiAlive()) return;
      if (file) { document.getElementById('ai-cfg-codex-desktop').value = file; syncDirty(); }
    };
    const checkCodex = async () => {
      const status = document.getElementById('ai-codex-status');
      const dot = document.getElementById('ai-codex-dot');
      const button = document.getElementById('ai-codex-detect');
      if (button.disabled) return;
      const seq = ++codexReqSeq;
      button.disabled = true;
      setDotTone(dot, 'warn');
      status.textContent = '正在检查本机 Codex…';
      try {
        const launcher = document.getElementById('ai-cfg-codex').value.trim();
        const [result, cliResult] = await Promise.all([
          window.myIDE.ai.codexStatus(launcher, 'codex'),
          window.myIDE.ai.codexStatus(launcher, 'codex-cli').catch(() => null),
        ]);
        if (!aiAlive() || seq !== codexReqSeq) return;
        status.textContent = result.ok ? '已找到本机 Codex' + (result.version ? '：' + result.version : '') : result.error || '未找到可用的 Codex';
        probeState.codex = result.ok ? 'ok' : 'err';
        probeState['codex-cli'] = cliResult ? (cliResult.ok ? 'ok' : 'err') : (result.ok ? 'ok' : 'err');
        setDotTone(dot, result.ok ? '' : 'err');
        syncHeroBadge();
      } catch (error) {
        if (!aiAlive() || seq !== codexReqSeq) return;
        status.textContent = error.message;
        probeState.codex = 'err';
        probeState['codex-cli'] = 'err';
        setDotTone(dot, 'err');
        syncHeroBadge();
      } finally {
        if (button.isConnected) button.disabled = false;
      }
    };
    document.getElementById('ai-codex-detect').onclick = checkCodex;
    document.getElementById('ai-dsh-pick').onclick = async () => {
      const file = await window.myIDE.fs.pickFile('选择 DSH 启动器', [{ name: 'DSH 启动器', extensions: ['cmd', 'ps1'] }]);
      if (!aiAlive()) return;
      if (file) { document.getElementById('ai-cfg-dsh').value = file; syncDirty(); }
    };
    const checkDsh = async (explicitEngine = '') => {
      const status = document.getElementById('ai-dsh-status');
      const dot = document.getElementById('ai-dsh-dot');
      const button = document.getElementById('ai-dsh-detect');
      if (button.disabled) return;
      const seq = ++dshReqSeq;
      const targetEngine = explicitEngine || (engineSel.value === 'dsh-cli' ? 'dsh-cli' : 'dsh');
      button.disabled = true;
      setDotTone(dot, 'warn');
      status.textContent = '正在检查…';
      try {
        const result = await window.myIDE.ai.dshStatus(document.getElementById('ai-cfg-dsh').value.trim(), targetEngine);
        if (!aiAlive() || seq !== dshReqSeq) return;
        status.textContent = result.ok ? ('已找到本机 ' + (targetEngine === 'dsh-cli' ? 'DSH CLI' : 'DSH') + (result.source === 'npm' ? '（npm）' : '')) : (result.error || '未找到可用的 DSH');
        probeState.dsh = result.ok ? 'ok' : 'err';
        probeState['dsh-cli'] = result.ok ? 'ok' : 'err';
        setDotTone(dot, result.ok ? '' : 'err');
        syncHeroBadge();
      } catch (error) {
        if (!aiAlive() || seq !== dshReqSeq) return;
        status.textContent = error.message;
        probeState.dsh = 'err';
        probeState['dsh-cli'] = 'err';
        setDotTone(dot, 'err');
        syncHeroBadge();
      } finally {
        if (button.isConnected) button.disabled = false;
      }
    };
    document.getElementById('ai-dsh-detect').onclick = () => checkDsh();

    const urlInput = document.getElementById('ai-cfg-url');
    const keyInput = document.getElementById('ai-cfg-key');
    const keyToggleBtn = document.getElementById('ai-cfg-key-toggle');
    const modelInput = document.getElementById('ai-cfg-model');
    const protocolSel = document.getElementById('ai-cfg-standard-protocol');
    const maxRoundsInput = document.getElementById('ai-cfg-standard-maxrounds');
    const ctxWindowInput = document.getElementById('ai-cfg-standard-ctxwindow');
    const modelMetaEl = document.getElementById('ai-cfg-model-meta');
    const connStatusEl = document.getElementById('ai-cfg-conn-status');
    const dl = document.getElementById('ai-model-list');
    const selectedBoxEl = document.getElementById('ai-cfg-selected-models');
    const selectedCountEl = document.getElementById('ai-cfg-selected-models-count');
    const selectedChipsEl = document.getElementById('ai-cfg-selected-models-chips');
    const modelAddBtn = document.getElementById('ai-cfg-model-add');
    const pickerOpenBtn = document.getElementById('ai-cfg-model-picker-open');
    const modelClearBtn = document.getElementById('ai-cfg-model-clear');
    const pickerEl = document.getElementById('ai-cfg-model-picker');
    const pickerFilterEl = document.getElementById('ai-cfg-model-filter');
    const pickerCountEl = document.getElementById('ai-cfg-model-picker-count');
    const pickerSelectAllBtn = document.getElementById('ai-cfg-model-select-all');
    const pickerTipEl = document.getElementById('ai-cfg-model-picker-tip');
    const pickerListEl = document.getElementById('ai-cfg-model-picker-list');
    const pickerCloseBtn = document.getElementById('ai-cfg-model-picker-close');

    const normalizeUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
    const presetProvs = provs.filter(x => x && x.id !== 'custom');
    const findPresetByUrl = (u) => {
      const n = normalizeUrl(u);
      return n ? presetProvs.find(x => x.baseUrl && normalizeUrl(x.baseUrl) === n) || null : null;
    };
    const isPresetBaseUrl = (u) => Boolean(findPresetByUrl(u));
    const isPresetModelOf = (m, prov) => {
      const val = String(m || '').trim();
      return Boolean(val && prov && prov.id !== 'custom' && Array.isArray(prov.models) && prov.models.includes(val));
    };
    const isAnyPresetModel = (m) => {
      const val = String(m || '').trim();
      return Boolean(val && presetProvs.some(x => Array.isArray(x.models) && x.models.includes(val)));
    };

    const setConnStatus = (text, tone = '') => {
      if (!connStatusEl) return;
      connStatusEl.classList.remove('hidden', 'is-ok', 'is-err', 'is-busy');
      if (!text) {
        connStatusEl.textContent = '';
        connStatusEl.classList.add('hidden');
        return;
      }
      if (tone) connStatusEl.classList.add('is-' + tone);
      const dotClass = tone === 'err' ? 'set-dot err' : (tone === 'busy' ? 'set-dot warn' : 'set-dot');
      connStatusEl.innerHTML = `<span class="${dotClass}" aria-hidden="true"></span><span class="ai-std-conn-text">${esc(text)}</span>`;
    };

    if (keyToggleBtn && keyInput) {
      keyToggleBtn.onclick = () => {
        const showing = keyInput.type === 'text';
        keyInput.type = showing ? 'password' : 'text';
        keyToggleBtn.setAttribute('aria-pressed', String(!showing));
        keyToggleBtn.setAttribute('aria-label', showing ? '显示 API Key' : '隐藏 API Key');
        keyToggleBtn.innerHTML = showing ? EYE_SVG : EYE_OFF_SVG;
      };
    }

    const stdApi = window.myIDE?.ai?.standard;
    const fmtWinK = (n) => {
      const v = Number(n);
      if (!Number.isFinite(v) || v <= 0) return '';
      if (v >= 1000000) {
        const m = v / 1000000;
        return (Number.isInteger(m) ? String(m) : m.toFixed(1).replace(/\.0$/, '')) + 'M';
      }
      return v >= 1000 ? Math.round(v / 1000) + 'K' : String(v);
    };
    const EFFORT_LABELS = { '': '默认', off: '关', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' };
    const DEFAULT_EFFORT_CHOICES = ['', 'off', 'low', 'medium', 'high', 'max'];
    const DEFAULT_CTX_CHOICES = [64000, 128000, 200000, 300000, 600000, 1000000];
    const modelParamsEl = document.getElementById('ai-cfg-model-params');
    let fetchedModels = Object.keys(modelCatalog).map(id => ({ id, ...modelCatalog[id] }));

    const getCatalogEntry = (id) => {
      const m = String(id || '').trim();
      if (!m) return null;
      return fetchedModels.find(x => x.id === m) || modelCatalog[m] || null;
    };
    const getModelSetting = (id) => {
      const m = String(id || '').trim();
      return (m && modelSettings[m]) || {};
    };
    const patchModelSetting = (id, patch) => {
      const m = String(id || '').trim();
      if (!m) return;
      const next = { ...(modelSettings[m] || {}), ...patch };
      if (!next.reasoningEffort) delete next.reasoningEffort;
      if (!next.contextWindow || !(Number(next.contextWindow) >= 4096)) delete next.contextWindow;
      else next.contextWindow = Math.floor(Number(next.contextWindow));
      if (Object.keys(next).length) modelSettings[m] = next;
      else delete modelSettings[m];
    };
    const getEffortChoicesFor = (id) => {
      const cat = getCatalogEntry(id);
      if (cat && Array.isArray(cat.supportedEfforts) && cat.supportedEfforts.length) {
        const list = [''];
        if (cat.canDisableThinking !== false) list.push('off');
        for (const e of cat.supportedEfforts) if (!list.includes(e)) list.push(e);
        return list;
      }
      return DEFAULT_EFFORT_CHOICES;
    };
    const getContextChoicesFor = (id) => {
      const cat = getCatalogEntry(id);
      if (cat && Array.isArray(cat.contextLengths) && cat.contextLengths.length) return cat.contextLengths;
      return DEFAULT_CTX_CHOICES;
    };

    const renderModelParams = () => {
      if (!modelParamsEl) return;
      const curModel = modelInput.value.trim();
      if (!curModel) {
        modelParamsEl.classList.add('hidden');
        modelParamsEl.innerHTML = '';
        return;
      }
      modelParamsEl.classList.remove('hidden');
      const cat = getCatalogEntry(curModel);
      const st = getModelSetting(curModel);
      const curEff = st.reasoningEffort || '';
      const curWin = Number(st.contextWindow || 0) || 0;
      const efforts = getEffortChoicesFor(curModel);
      const ctxList = getContextChoicesFor(curModel);
      const gwHints = [];
      if (cat?.effectiveDisableThinking) gwHints.push('网关默认 关');
      else if (cat?.effectiveEffort) gwHints.push('网关默认 ' + cat.effectiveEffort);
      if (cat?.effectiveContextLength) gwHints.push('窗口 ' + fmtWinK(cat.effectiveContextLength));
      const effPills = efforts.map(v => {
        const active = curEff === v;
        return `<button type="button" class="ai-mp-pill${active ? ' active' : ''}" data-mp-effort="${esc(v)}" aria-pressed="${active}">${esc(EFFORT_LABELS[v] || v)}</button>`;
      }).join('');
      const ctxPills = [
        `<button type="button" class="ai-mp-pill${!curWin ? ' active' : ''}" data-mp-ctx="0" aria-pressed="${!curWin}">自动</button>`,
        ...ctxList.map(n => {
          const active = curWin === n;
          return `<button type="button" class="ai-mp-pill${active ? ' active' : ''}" data-mp-ctx="${n}" aria-pressed="${active}">${esc(fmtWinK(n))}</button>`;
        }),
      ].join('');
      modelParamsEl.innerHTML =
        `<div class="ai-mp-head">` +
          `<span class="ai-mp-title">当前模型参数</span>` +
          `<span class="ai-mp-model">${esc(curModel)}</span>` +
          (gwHints.length ? `<span class="ai-mp-hint">${esc(gwHints.join(' · '))}</span>` : '') +
        `</div>` +
        `<div class="ai-mp-row"><span class="ai-mp-label">思考强度</span><div class="ai-mp-pills" role="group" aria-label="思考强度">${effPills}</div></div>` +
        `<div class="ai-mp-row"><span class="ai-mp-label">上下文长度</span><div class="ai-mp-pills" role="group" aria-label="上下文长度">${ctxPills}</div></div>`;
    };

    modelParamsEl?.addEventListener('click', (e) => {
      const btn = e.target.closest?.('button.ai-mp-pill');
      if (!btn) return;
      const curModel = modelInput.value.trim();
      if (!curModel) return;
      if (btn.hasAttribute('data-mp-effort')) {
        patchModelSetting(curModel, { reasoningEffort: btn.dataset.mpEffort || '' });
      } else if (btn.hasAttribute('data-mp-ctx')) {
        const v = Number(btn.dataset.mpCtx || 0);
        patchModelSetting(curModel, { contextWindow: v >= 4096 ? v : 0 });
      }
      renderModelParams();
      if (fetchedModels.length && pickerEl && !pickerEl.classList.contains('hidden')) {
        renderModelPicker(fetchedModels, { open: true });
      }
      syncDirty();
      void refreshModelMetaHint();
    });

    const syncDatalist = () => {
      if (!dl) return;
      const prov = provs.find(x => x.id === provSel?.value) || curProv;
      const source = fetchedModels.length
        ? [...fetchedModels.map(m => m.id), ...selectedModels]
        : [...selectedModels, ...((prov && prov.id !== 'custom' && Array.isArray(prov.models)) ? prov.models : [])];
      dl.innerHTML = normalizeModels(source).map(id => '<option value="' + esc(id) + '">').join('');
    };

    const renderSelectedModels = () => {
      if (!selectedBoxEl || !selectedChipsEl) return;
      const curModel = modelInput.value.trim();
      const canAddTyped = Boolean(curModel && !selectedModels.includes(curModel));
      const canOpenPicker = Boolean(fetchedModels.length > 0 && pickerEl?.classList.contains('hidden'));
      const hasSelected = selectedModels.length > 0;
      selectedBoxEl.classList.toggle('hidden', !hasSelected && !canAddTyped && !canOpenPicker);
      if (selectedCountEl) selectedCountEl.textContent = `已选 ${selectedModels.length} 个`;
      if (modelAddBtn) modelAddBtn.classList.toggle('hidden', !canAddTyped);
      if (pickerOpenBtn) pickerOpenBtn.classList.toggle('hidden', !canOpenPicker);
      if (modelClearBtn) modelClearBtn.classList.toggle('hidden', !hasSelected);
      selectedChipsEl.classList.toggle('hidden', !hasSelected);
      if (!hasSelected) {
        selectedChipsEl.innerHTML = '';
        return;
      }
      const prevScroll = selectedChipsEl.scrollTop;
      selectedChipsEl.innerHTML = selectedModels.map(m => {
        const isDef = m === curModel;
        return `<div class="ai-selected-model-chip${isDef ? ' is-default' : ''}" data-chip-model="${esc(m)}">` +
          `<button type="button" class="ai-selected-model-chip-main" data-chip-action="default" title="${isDef ? '当前默认模型：' + esc(m) : '点击设为默认模型：' + esc(m)}">` +
            `${isDef ? '<span class="ai-selected-model-chip-dot" aria-hidden="true"></span>' : ''}` +
            `<span class="ai-selected-model-chip-name">${esc(m)}</span>` +
            `${isDef ? '<span class="ai-selected-model-chip-tag">默认</span>' : ''}` +
          `</button>` +
          `<button type="button" class="ai-selected-model-chip-rm" data-chip-action="remove" aria-label="移除模型 ${esc(m)}" title="从已选列表移除">×</button>` +
        `</div>`;
      }).join('');
      selectedChipsEl.scrollTop = prevScroll;
    };

    const hideModelPicker = () => {
      if (pickerEl) pickerEl.classList.add('hidden');
      renderSelectedModels();
    };

    const getFilteredModels = () => {
      const query = (pickerFilterEl?.value || '').trim().toLowerCase();
      return query
        ? fetchedModels.filter(m => m.id.toLowerCase().includes(query) || (m.label && m.label.toLowerCase().includes(query)))
        : fetchedModels;
    };

    const renderModelPicker = (models, { open = true, tip = '' } = {}) => {
      if (!pickerEl || !pickerListEl) return;
      fetchedModels = Array.isArray(models) ? models : [];
      if (!fetchedModels.length) {
        pickerListEl.innerHTML = '';
        hideModelPicker();
        return;
      }
      const query = (pickerFilterEl?.value || '').trim().toLowerCase();
      const filtered = getFilteredModels();
      const selectedSet = new Set(selectedModels);
      const selectedInFetched = fetchedModels.filter(m => selectedSet.has(m.id)).length;
      if (pickerCountEl) {
        pickerCountEl.textContent = query
          ? `匹配 ${filtered.length} · 已选 ${selectedInFetched}/${fetchedModels.length}`
          : `已选 ${selectedInFetched}/${fetchedModels.length}`;
      }
      const allFilteredSelected = filtered.length > 0 && filtered.every(m => selectedSet.has(m.id));
      if (pickerSelectAllBtn) {
        pickerSelectAllBtn.disabled = filtered.length === 0;
        pickerSelectAllBtn.textContent = query
          ? (allFilteredSelected ? '取消当前' : '全选当前')
          : (allFilteredSelected ? '取消全选' : '全选');
        pickerSelectAllBtn.setAttribute('aria-pressed', String(allFilteredSelected));
      }
      const curModel = modelInput.value.trim();
      const autoTip = tip || (!selectedModels.length
        ? '勾选下方模型加入对话切换列表，或点击「全选」批量启用'
        : (curModel && !fetchedModels.some(m => m.id === curModel) && isAnyPresetModel(curModel)
          ? '当前默认模型不在网关返回列表中，勾选下方模型或设为默认替换'
          : ''));
      if (pickerTipEl) {
        pickerTipEl.textContent = autoTip;
        pickerTipEl.classList.toggle('hidden', !autoTip);
      }
      const prevScroll = pickerListEl.scrollTop;
      if (!filtered.length) {
        pickerListEl.innerHTML = '<div class="ai-model-picker-empty">没有匹配的模型，可清空筛选词或直接手动输入</div>';
      } else {
        const highlightFirst = !curModel && !selectedModels.length;
        pickerListEl.innerHTML = filtered.map((m, idx) => {
          const checked = selectedSet.has(m.id);
          const isDefault = m.id === curModel;
          const suggested = !checked && !isDefault && highlightFirst && idx === 0;
          const metaParts = [];
          if (isDefault) {
            metaParts.push('<span class="ai-model-picker-badge is-default">默认</span>');
          } else if (checked) {
            metaParts.push(`<button type="button" class="ai-model-picker-default-btn" data-picker-action="set-default" data-model-id="${esc(m.id)}" title="设为当前默认模型">设为默认</button>`);
          }
          const st = getModelSetting(m.id);
          const effWin = Number(st.contextWindow || 0) || m.contextWindow;
          const effEffort = st.reasoningEffort || (m.effectiveDisableThinking ? 'off' : (m.effectiveEffort || ''));
          if (effWin) metaParts.push(`<span class="ai-model-picker-badge">${esc(fmtWinK(effWin))}</span>`);
          if (effEffort) metaParts.push(`<span class="ai-model-picker-badge is-reason">${esc(EFFORT_LABELS[effEffort] || effEffort)}</span>`);
          else if (m.supportsReasoning) metaParts.push('<span class="ai-model-picker-badge is-reason">推理</span>');
          return `<div class="ai-model-picker-item${checked ? ' is-selected' : ''}${isDefault ? ' is-active is-default' : ''}${suggested ? ' is-suggested' : ''}" role="option" tabindex="0" aria-selected="${checked}" data-model-id="${esc(m.id)}">` +
            `<span class="ai-model-picker-chk" aria-hidden="true">${checked ? CHECK_SVG : ''}</span>` +
            `<span class="ai-model-picker-id" title="${esc(m.id)}">${esc(m.id)}</span>` +
            `<span class="ai-model-picker-meta">${metaParts.join('')}</span>` +
          `</div>`;
        }).join('');
      }
      pickerListEl.scrollTop = prevScroll;
      if (open) pickerEl.classList.remove('hidden');
      renderSelectedModels();
    };

    const syncModelSelectionUI = ({ refreshMeta = true } = {}) => {
      syncDatalist();
      if (fetchedModels.length && pickerEl && !pickerEl.classList.contains('hidden')) {
        renderModelPicker(fetchedModels, { open: true });
      } else {
        renderSelectedModels();
      }
      renderModelParams();
      syncDirty();
      syncHeroBadge();
      if (refreshMeta) void refreshModelMetaHint();
    };

    const setDefaultModel = (id) => {
      const target = String(id || '').trim();
      if (!target) return;
      if (!selectedModels.includes(target)) selectedModels = normalizeModels([...selectedModels, target]);
      if (modelInput.value.trim() !== target) probeState.standard = null;
      modelInput.value = target;
      syncModelSelectionUI();
    };

    const removeSelectedModel = (id) => {
      const target = String(id || '').trim();
      if (!target) return;
      selectedModels = selectedModels.filter(m => m !== target);
      if (modelInput.value.trim() === target) {
        modelInput.value = selectedModels[0] || '';
        probeState.standard = null;
      }
      syncModelSelectionUI();
    };

    const toggleModelSelection = (id) => {
      const target = String(id || '').trim();
      if (!target) return;
      if (selectedModels.includes(target)) {
        selectedModels = selectedModels.filter(m => m !== target);
        if (modelInput.value.trim() === target) {
          modelInput.value = selectedModels[0] || '';
          probeState.standard = null;
        }
      } else {
        selectedModels = normalizeModels([...selectedModels, target]);
        const curModel = modelInput.value.trim();
        const stalePreset = Boolean(curModel && fetchedModels.length && !fetchedModels.some(m => m.id === curModel) && isAnyPresetModel(curModel));
        if (!curModel || stalePreset) {
          modelInput.value = target;
          probeState.standard = null;
        }
      }
      syncModelSelectionUI();
    };

    const addTypedModel = () => {
      const typed = modelInput.value.trim();
      if (!typed) return;
      if (!selectedModels.includes(typed)) {
        selectedModels = normalizeModels([...selectedModels, typed]);
      }
      syncModelSelectionUI();
    };

    selectedChipsEl?.addEventListener('click', (e) => {
      const btn = e.target.closest?.('[data-chip-action]');
      const chip = btn?.closest?.('[data-chip-model]');
      const id = chip?.dataset.chipModel || '';
      if (!id) return;
      if (btn.dataset.chipAction === 'remove') removeSelectedModel(id);
      else setDefaultModel(id);
    });
    modelAddBtn?.addEventListener('click', addTypedModel);
    pickerOpenBtn?.addEventListener('click', () => {
      if (fetchedModels.length) renderModelPicker(fetchedModels, { open: true });
    });
    modelClearBtn?.addEventListener('click', () => {
      if (!selectedModels.length && !modelInput.value.trim()) return;
      selectedModels = [];
      modelInput.value = '';
      probeState.standard = null;
      syncModelSelectionUI();
    });
    modelInput?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const typed = modelInput.value.trim();
      if (!typed) return;
      e.preventDefault();
      addTypedModel();
    });

    pickerListEl?.addEventListener('click', (e) => {
      const defBtn = e.target.closest?.('[data-picker-action="set-default"]');
      if (defBtn) {
        e.stopPropagation();
        setDefaultModel(defBtn.dataset.modelId || '');
        return;
      }
      const item = e.target.closest?.('.ai-model-picker-item');
      const id = item?.dataset.modelId || '';
      if (!id) return;
      toggleModelSelection(id);
    });
    pickerListEl?.addEventListener('keydown', (e) => {
      if (e.target.closest?.('[data-picker-action="set-default"]')) return;
      const item = e.target.closest?.('.ai-model-picker-item');
      if (!item) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const id = item.dataset.modelId || '';
        if (!id) return;
        toggleModelSelection(id);
        const refocus = [...pickerListEl.querySelectorAll('.ai-model-picker-item')].find(el => el.dataset.modelId === id);
        refocus?.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = [...pickerListEl.querySelectorAll('.ai-model-picker-item')];
        if (!items.length) return;
        e.preventDefault();
        const idx = items.indexOf(item);
        const next = items[(idx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
        next?.focus();
        next?.scrollIntoView?.({ block: 'nearest' });
      }
    });
    pickerSelectAllBtn?.addEventListener('click', () => {
      const filtered = getFilteredModels();
      if (!filtered.length) return;
      const selectedSet = new Set(selectedModels);
      const allFilteredSelected = filtered.every(m => selectedSet.has(m.id));
      if (allFilteredSelected) {
        const removeSet = new Set(filtered.map(m => m.id));
        selectedModels = selectedModels.filter(m => !removeSet.has(m));
        const curModel = modelInput.value.trim();
        if (curModel && removeSet.has(curModel) && !selectedModels.includes(curModel)) {
          modelInput.value = selectedModels[0] || '';
          probeState.standard = null;
        }
      } else {
        selectedModels = normalizeModels([...selectedModels, ...filtered.map(m => m.id)]);
        const curModel = modelInput.value.trim();
        const stalePreset = Boolean(curModel && fetchedModels.length && !fetchedModels.some(m => m.id === curModel) && isAnyPresetModel(curModel));
        if (!curModel || stalePreset) {
          modelInput.value = selectedModels[0] || filtered[0]?.id || '';
          probeState.standard = null;
        }
      }
      syncModelSelectionUI();
    });

    pickerFilterEl?.addEventListener('input', () => renderModelPicker(fetchedModels, { open: true }));
    pickerCloseBtn?.addEventListener('click', hideModelPicker);

    const refreshModelMetaHint = async () => {
      if (!modelMetaEl || typeof stdApi?.modelMeta !== 'function') return;
      const m = modelInput.value.trim();
      if (!m) { modelMetaEl.textContent = ''; return; }
      const seq = ++metaReqSeq;
      const snapModel = m;
      const snapUrl = urlInput.value.trim();
      const snapProto = protocolSel?.value || 'auto';
      try {
        const st = getModelSetting(snapModel);
        const cat = getCatalogEntry(snapModel);
        const customWin = Number(st.contextWindow || 0) || Number(ctxWindowInput?.value || '') || Number(cat?.contextWindow || 0) || undefined;
        const meta = await stdApi.modelMeta({
          model: snapModel,
          protocol: snapProto,
          baseUrl: snapUrl,
          customContextWindow: customWin,
          modelSettings,
          modelCatalog,
        }, customWin);
        if (!aiAlive() || seq !== metaReqSeq || !modelMetaEl.isConnected || !meta?.ok) return;
        if (modelInput.value.trim() !== snapModel || urlInput.value.trim() !== snapUrl || (protocolSel?.value || 'auto') !== snapProto) return;
        const parts = [];
        if (meta.contextWindow) parts.push('窗口 ' + fmtWinK(meta.contextWindow));
        if (st.reasoningEffort) parts.push('思考 ' + (EFFORT_LABELS[st.reasoningEffort] || st.reasoningEffort));
        else if (meta.supportsReasoning) parts.push('支持推理');
        if (meta.protocol) parts.push(meta.protocol === 'anthropic' ? 'Anthropic' : 'OpenAI');
        modelMetaEl.textContent = parts.join(' · ');
      } catch {}
    };

    let lastProv = curProv || provs.find(x => x.id === 'custom') || null;
    const syncProvFromUrl = () => {
      const raw = normalizeUrl(urlInput.value);
      if (!raw) return;
      const matched = findPresetByUrl(raw);
      if (matched) {
        if (provSel.value !== matched.id) {
          provSel.value = matched.id;
          lastProv = matched;
        }
      } else if (provSel.value !== 'custom' && provs.some(x => x.id === 'custom')) {
        provSel.value = 'custom';
        lastProv = provs.find(x => x.id === 'custom') || null;
      }
    };

    const fillProv = (p, keepModel, prevProv = null) => {
      if (!p) return;
      if (p.id === 'custom') {
        if (!keepModel) {
          const prevWasPresetUrl = isPresetBaseUrl(urlInput.value);
          const curModelVal = modelInput.value.trim();
          const prevWasPresetModel = isPresetModelOf(curModelVal, prevProv) || (prevWasPresetUrl && isAnyPresetModel(curModelVal));
          const allSelectedWerePreset = selectedModels.length > 0
            && selectedModels.every(m => isPresetModelOf(m, prevProv) || (prevWasPresetUrl && isAnyPresetModel(m)));
          if (prevWasPresetUrl) urlInput.value = '';
          if (prevWasPresetModel) modelInput.value = '';
          if (allSelectedWerePreset || (prevWasPresetUrl && !curModelVal)) selectedModels = [];
          fetchedModels = [];
          syncDatalist();
          hideModelPicker();
          setConnStatus('');
          if (modelMetaEl) modelMetaEl.textContent = '';
          urlInput.focus();
        } else {
          syncDatalist();
          renderSelectedModels();
        }
        lastProv = p;
        return;
      }
      if (!keepModel || !urlInput.value) urlInput.value = p.baseUrl || '';
      if (!keepModel && protocolSel) protocolSel.value = p.protocol || 'auto';
      if (!keepModel) {
        selectedModels = normalizeModels(p.models || []);
        modelInput.value = (p.models && p.models[0]) || '';
        fetchedModels = [];
        syncDatalist();
        hideModelPicker();
        setConnStatus('');
      } else {
        syncDatalist();
        renderSelectedModels();
      }
      lastProv = p;
    };
    provSel.value = curProv ? curProv.id : 'custom';
    fillProv(curProv, true, null);
    renderModelParams();
    savedTextState = captureTextState();
    savedSnapshot = JSON.stringify(savedTextState);
    syncHeroBadge();
    syncDirty();
    if (initSub) setSubPage(initSub);
    const onAiFieldChange = (e) => {
      if (!aiAlive()) {
        list.removeEventListener('input', onAiFieldChange);
        list.removeEventListener('change', onAiFieldChange);
        return;
      }
      const t = e.target;
      if (!t || t.id === 'ai-cfg-model-filter' || t.closest?.('.ai-std-subform')) return;
      if (t === urlInput || t === keyInput || t === modelInput || t === protocolSel || t === provSel) {
        probeState.standard = null;
      }
      if (t === modelInput) {
        if (fetchedModels.length && pickerEl && !pickerEl.classList.contains('hidden')) {
          renderModelPicker(fetchedModels, { open: true });
        } else {
          renderSelectedModels();
        }
        renderModelParams();
      }
      syncHeroBadge();
      syncDirty();
    };
    list.addEventListener('input', onAiFieldChange);
    list.addEventListener('change', onAiFieldChange);
    provSel.onchange = () => {
      const prev = lastProv;
      const p = provs.find((x) => x.id === provSel.value);
      if (p) fillProv(p, false, prev);
      probeState.standard = null;
      syncHeroBadge();
      syncDirty();
      void refreshModelMetaHint();
    };
    urlInput.addEventListener('input', syncProvFromUrl);
    urlInput.addEventListener('change', () => { syncProvFromUrl(); void refreshModelMetaHint(); });

    modelInput.addEventListener('change', () => { void refreshModelMetaHint(); });
    protocolSel?.addEventListener('change', () => { void refreshModelMetaHint(); });
    ctxWindowInput?.addEventListener('change', () => { void refreshModelMetaHint(); });
    void refreshModelMetaHint();

    const readStandardDraft = () => ({
      baseUrl: urlInput.value.trim(),
      apiKey: keyInput.value.trim(),
      protocol: protocolSel?.value || 'auto',
      model: modelInput.value.trim(),
    });
    const isSameStandardDraft = (draft, includeModel = false) => (
      normalizeUrl(urlInput.value) === normalizeUrl(draft.baseUrl)
      && keyInput.value.trim() === draft.apiKey
      && (protocolSel?.value || 'auto') === draft.protocol
      && (!includeModel || modelInput.value.trim() === draft.model)
    );

    const applyResolvedBaseUrl = (resolvedBaseUrl, rawInputBase, actionSuffix = '') => {
      const nextBase = normalizeUrl(resolvedBaseUrl);
      const curBase = normalizeUrl(rawInputBase);
      if (!nextBase || nextBase === curBase) return '';
      urlInput.value = nextBase;
      syncProvFromUrl();
      syncDirty();
      const addedV1 = nextBase === curBase + '/v1';
      return addedV1
        ? `已自动补全网关路径 /v1 ${actionSuffix ? '并' + actionSuffix : ''}`.trim()
        : `已自动规范化网关地址${actionSuffix ? '并' + actionSuffix : ''}`;
    };

    const applyFetchedModels = (res, rawInputBase, { fromTest = false } = {}) => {
      const rawList = Array.isArray(res?.models) ? res.models : [];
      const normalized = rawList.map(item => {
        if (typeof item === 'string') return { id: item, label: item };
        const id = String(item?.id || item?.model || item?.name || '').trim();
        const entry = {
          id,
          label: String(item?.label || item?.display_name || item?.name || id).trim(),
          contextWindow: item?.contextWindow,
          supportsReasoning: Boolean(item?.supportsReasoning),
        };
        if (Array.isArray(item?.contextLengths) && item.contextLengths.length) entry.contextLengths = item.contextLengths;
        if (Array.isArray(item?.supportedEfforts) && item.supportedEfforts.length) entry.supportedEfforts = item.supportedEfforts;
        if (item?.canDisableThinking) entry.canDisableThinking = true;
        if (item?.defaultEffort) entry.defaultEffort = item.defaultEffort;
        if (item?.effectiveEffort) entry.effectiveEffort = item.effectiveEffort;
        if (item?.effectiveDisableThinking) entry.effectiveDisableThinking = true;
        if (item?.effectiveContextLength) entry.effectiveContextLength = item.effectiveContextLength;
        return entry;
      }).filter(item => item.id);
      fetchedModels = normalized;
      const nextCatalog = {};
      for (const m of normalized) {
        const { id, ...meta } = m;
        nextCatalog[id] = meta;
      }
      if (normalized.length) modelCatalog = nextCatalog;
      syncDatalist();
      if (pickerFilterEl) pickerFilterEl.value = '';
      renderModelPicker(normalized, { open: normalized.length > 0 });
      renderModelParams();
      const actionMsg = normalized.length
        ? `拉取到 ${normalized.length} 个模型`
        : '连通网关（未返回模型列表，请手动填写模型名称）';
      const resolvedNotice = applyResolvedBaseUrl(res?.resolvedBaseUrl, rawInputBase, actionMsg);
      probeState.standard = 'ok';
      syncHeroBadge();
      if (resolvedNotice) {
        setConnStatus(resolvedNotice, 'ok');
      } else if (fromTest) {
        const msg = normalized.length
          ? `网关连接成功，已拉取 ${normalized.length} 个模型，勾选下方模型即可加入对话切换列表（支持全选）`
          : '网关连接成功，但未返回模型列表，请手动输入模型名称';
        setConnStatus(msg, 'ok');
      } else {
        setConnStatus(normalized.length ? `已拉取 ${normalized.length} 个模型，勾选下方模型即可加入对话切换列表（支持全选）` : '网关已连通，但未返回模型列表，请手动输入模型名称', 'ok');
      }
      if (modelMetaEl && !modelInput.value.trim()) {
        modelMetaEl.textContent = normalized.length ? `已拉取 ${normalized.length} 个模型` : '';
      }
      void refreshModelMetaHint();
      return normalized;
    };

    const fetchModelsBtn = document.getElementById('ai-cfg-fetch-models');
    if (fetchModelsBtn) fetchModelsBtn.onclick = async () => {
      if (fetchModelsBtn.disabled) return;
      if (typeof stdApi?.models !== 'function') {
        const msg = '当前环境暂不支持拉取模型列表';
        setConnStatus(msg, 'err');
        MI.toast(msg, 'err');
        return;
      }
      const draft = readStandardDraft();
      if (!draft.baseUrl) {
        const msg = '请先填写服务地址（Base URL）';
        setConnStatus(msg, 'err');
        urlInput.focus();
        return;
      }
      const seq = ++modelsReqSeq;
      fetchModelsBtn.disabled = true;
      fetchModelsBtn.textContent = '拉取中…';
      setConnStatus('正在拉取模型列表…', 'busy');
      try {
        const res = await stdApi.models(draft);
        if (!aiAlive() || seq !== modelsReqSeq || !isSameStandardDraft(draft, false)) return;
        if (!res?.ok) throw Error(res?.error || '拉取模型失败');
        applyFetchedModels(res, draft.baseUrl, { fromTest: false });
      } catch (err) {
        if (!aiAlive() || seq !== modelsReqSeq || !isSameStandardDraft(draft, false)) return;
        const msg = '拉取模型失败：' + (err?.message || err);
        probeState.standard = 'err';
        syncHeroBadge();
        setConnStatus(msg, 'err');
      } finally {
        if (fetchModelsBtn.isConnected) { fetchModelsBtn.disabled = false; fetchModelsBtn.textContent = '拉取模型'; }
      }
    };

    // ---------- 普通助手扩展能力：MCP / Skills 与规则 / 本地长期记忆 ----------
    const mcpTransportSel = document.getElementById('ai-std-mcp-transport');
    const syncMcpForm = () => {
      const isHttp = mcpTransportSel?.value === 'http';
      document.getElementById('ai-std-mcp-stdio-fields')?.classList.toggle('hidden', isHttp);
      document.getElementById('ai-std-mcp-http-fields')?.classList.toggle('hidden', !isHttp);
    };
    mcpTransportSel?.addEventListener('change', syncMcpForm);
    syncMcpForm();

    const MCP_SOURCE_LABELS = {
      antigravity: '同步 · Antigravity',
      claude: '同步 · Claude',
      codex: '同步 · Codex',
      project: '项目 .mcp.json',
      'project-mcp': '项目 .mcp.json',
      cursor: '同步 · Cursor',
    };
    const isExternalMcp = (item) => {
      if (!item) return false;
      if (item.readonly === true) return true;
      const src = String(item.source || '').trim().toLowerCase();
      return !!src && !['local', 'kirakira', 'user', 'myide'].includes(src);
    };
    const mcpSourceLabel = (item) => {
      const src = String(item?.source || '').trim().toLowerCase();
      if (!src || ['local', 'kirakira', 'user', 'myide'].includes(src)) return item?.readonly ? '同步 · 外部' : '';
      return MCP_SOURCE_LABELS[src] || ('同步 · ' + String(item.source));
    };

    const renderMcpList = async () => {
      const box = document.getElementById('ai-std-mcp-list');
      const meta = document.getElementById('ai-std-mcp-meta');
      if (!box) return;
      if (!stdApi?.mcp?.status) {
        box.innerHTML = '<div class="set-note" style="margin:0 0 8px">当前环境暂未启用 MCP 管理通道。</div>';
        return;
      }
      if (!box.children.length) box.innerHTML = '<div class="set-note" style="margin:0 0 8px">加载中…</div>';
      try {
        const root = (window.App && App.root) || '';
        const [stRes, cfgRes] = await Promise.all([stdApi.mcp.status(root), stdApi.mcp.getConfig(root)]);
        if (!aiAlive() || !box.isConnected) return;
        const servers = Array.isArray(stRes?.servers) ? stRes.servers : [];
        const configured = Array.isArray(cfgRes?.config?.servers) ? cfgRes.config.servers : [];
        const disabledExternalIds = Array.isArray(cfgRes?.config?.disabledExternalIds) ? cfgRes.config.disabledExternalIds : [];
        const connectedCount = servers.filter(s => s.status === 'connected').length;
        const syncedCount = servers.filter(s => isExternalMcp(s)).length;
        if (meta) {
          if (!servers.length) meta.textContent = '未配置';
          else meta.textContent = syncedCount
            ? `${connectedCount}/${servers.length} 已连接 · ${syncedCount} 项同步`
            : `${connectedCount}/${servers.length} 已连接`;
        }
        if (!servers.length) {
          box.innerHTML = '<div class="set-note" style="margin:0 0 8px">尚未配置或同步到 MCP 服务器。</div>';
          return;
        }
        box.innerHTML = servers.map(s => {
          const online = s.status === 'connected';
          const cfgItem = configured.find(x => x.id === s.id);
          const external = isExternalMcp(s) || isExternalMcp(cfgItem);
          const enabled = external ? (s.enabled !== false && !disabledExternalIds.includes(s.id)) : (s.enabled !== false);
          const badge = esc((s.transport || cfgItem?.transport || 'stdio').toUpperCase());
          const srcLabel = mcpSourceLabel(s) || mcpSourceLabel(cfgItem);
          const srcTag = srcLabel ? `<span class="ai-std-ext-tag is-sync" title="${esc(s.sourcePath || cfgItem?.sourcePath || srcLabel)}">${esc(srcLabel)}</span>` : '';
          const transportType = s.transport || cfgItem?.transport || 'stdio';
          const endpoint = transportType === 'http'
            ? (s.url || cfgItem?.url || '')
            : [s.command || cfgItem?.command, ...((s.args || cfgItem?.args) || [])].filter(Boolean).join(' ');
          const statusPrefix = !enabled ? '已停用' : (online ? '已连接' : '未连接');
          const subDetail = !enabled
            ? (endpoint || '已停用，不会自动连接')
            : (online
              ? `${s.toolsCount || 0} 个可用工具`
              : ((s.error || s.lastError) ? String(s.error || s.lastError).slice(0, 60) : (endpoint || '等待连接')));
          const opsHtml = external
            ? (enabled
              ? `<button type="button" class="tb-btn set-btn-sm" data-mcp-op="${online ? 'disconnect' : 'connect'}">${online ? '断开' : '连接'}</button>
                 <button type="button" class="tb-btn set-ghost-btn set-btn-sm" data-mcp-op="disable-external">停用</button>`
              : `<button type="button" class="tb-btn set-btn-sm" data-mcp-op="enable-external">启用</button>`)
            : `<button type="button" class="tb-btn set-btn-sm" data-mcp-op="${online ? 'disconnect' : 'connect'}">${online ? '断开' : '连接'}</button>
               <button type="button" class="tb-btn set-ghost-btn set-danger-btn set-btn-sm" data-mcp-op="delete">删除</button>`;
          return `<div class="ai-std-ext-row${enabled ? '' : ' is-disabled'}" data-mcp-id="${esc(s.id)}" data-mcp-name="${esc(s.name || s.id)}" data-mcp-external="${external ? '1' : '0'}">
            <span class="set-dot${online && enabled ? '' : ' muted'}" aria-hidden="true"></span>
            <div class="ai-std-ext-copy">
              <div class="ai-std-ext-title">${esc(s.name || s.id)} <span class="ai-std-ext-tag">${badge}</span>${srcTag}</div>
              <div class="ai-std-ext-sub">${statusPrefix} · ${esc(subDetail)}</div>
            </div>
            <div class="ai-std-ext-ops">${opsHtml}</div>
          </div>`;
        }).join('');
        box.querySelectorAll('[data-mcp-op]').forEach(btn => {
          btn.onclick = async () => {
            const row = btn.closest('[data-mcp-id]');
            const id = row?.dataset.mcpId;
            const srvName = row?.dataset.mcpName || id;
            const op = btn.dataset.mcpOp;
            if (!id) return;
            if (op === 'delete' && window.Modal?.confirm) {
              const ok = await Modal.confirm('删除 MCP 服务器', `删除本地 MCP 服务器「${esc(srvName)}」后将断开连接并移除其配置，确定继续？`);
              if (!ok || !aiAlive()) return;
            }
            btn.disabled = true;
            const root = (window.App && App.root) || '';
            try {
              if (op === 'connect') {
                const r = await stdApi.mcp.connect(id, root);
                if (r?.ok === false) MI.toast('连接 MCP 失败：' + (r.error || '未知错误'), 'err');
              } else if (op === 'disconnect') {
                await stdApi.mcp.disconnect(id);
              } else if (op === 'disable-external') {
                if (typeof stdApi.mcp.toggleExternal === 'function') {
                  const r = await stdApi.mcp.toggleExternal(id, false, root);
                  if (r?.ok === false) MI.toast('停用外部 MCP 失败：' + (r.error || '未知错误'), 'err');
                } else {
                  await stdApi.mcp.disconnect(id).catch(() => {});
                  const localServers = configured.filter(x => !isExternalMcp(x));
                  const nextDisabled = [...new Set([...disabledExternalIds, id])];
                  const r = await stdApi.mcp.saveConfig({ servers: localServers, disabledExternalIds: nextDisabled }, root);
                  if (r?.ok === false) MI.toast('停用外部 MCP 失败：' + (r.error || '未知错误'), 'err');
                }
              } else if (op === 'enable-external') {
                if (typeof stdApi.mcp.toggleExternal === 'function') {
                  const r = await stdApi.mcp.toggleExternal(id, true, root);
                  if (r?.ok === false) MI.toast('启用外部 MCP 失败：' + (r.error || '未知错误'), 'err');
                } else {
                  const localServers = configured.filter(x => !isExternalMcp(x));
                  const nextDisabled = disabledExternalIds.filter(x => x !== id);
                  const r = await stdApi.mcp.saveConfig({ servers: localServers, disabledExternalIds: nextDisabled }, root);
                  if (r?.ok === false) MI.toast('启用外部 MCP 失败：' + (r.error || '未知错误'), 'err');
                }
              } else if (op === 'delete') {
                await stdApi.mcp.disconnect(id).catch(() => {});
                const nextServers = configured.filter(x => !isExternalMcp(x) && x.id !== id);
                const payload = disabledExternalIds.length
                  ? { servers: nextServers, disabledExternalIds }
                  : { servers: nextServers };
                const r = await stdApi.mcp.saveConfig(payload, root);
                if (r?.ok === false) MI.toast('删除 MCP 失败：' + (r.error || '未知错误'), 'err');
              }
              if (aiAlive()) await renderMcpList();
            } catch (err) {
              MI.toast('MCP 操作失败：' + (err?.message || err), 'err');
            } finally {
              if (btn.isConnected) btn.disabled = false;
            }
          };
        });
      } catch (err) {
        if (aiAlive() && box.isConnected) box.innerHTML = '<div class="set-note" style="margin:0 0 8px">读取 MCP 状态失败：' + esc(err?.message || err) + '</div>';
      }
    };
    document.getElementById('ai-std-mcp-refresh')?.addEventListener('click', () => { void renderMcpList(); });
    document.getElementById('ai-std-mcp-add')?.addEventListener('click', async (event) => {
      if (!stdApi?.mcp?.saveConfig) { MI.toast('当前环境暂不支持 MCP 管理', 'err'); return; }
      const btn = event.currentTarget;
      const nameVal = document.getElementById('ai-std-mcp-name').value.trim();
      const transport = mcpTransportSel?.value || 'stdio';
      const cmdVal = document.getElementById('ai-std-mcp-cmd').value.trim();
      const argsRaw = document.getElementById('ai-std-mcp-args').value.trim();
      const urlVal = document.getElementById('ai-std-mcp-url').value.trim();
      if (!nameVal) { MI.toast('请填写 MCP 服务器名称', 'err'); return; }
      if (transport === 'stdio' && !cmdVal) { MI.toast('请填写启动命令', 'err'); return; }
      if (transport === 'http' && !urlVal) { MI.toast('请填写服务 URL', 'err'); return; }
      const slug = nameVal.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || ('mcp-' + Date.now().toString(36));
      const newSrv = transport === 'http'
        ? { id: slug, name: nameVal, transport: 'http', url: urlVal, enabled: true }
        : { id: slug, name: nameVal, transport: 'stdio', command: cmdVal, args: argsRaw ? argsRaw.split(/\s+/).filter(Boolean) : [], enabled: true };
      btn.disabled = true;
      try {
        const root = (window.App && App.root) || '';
        const cur = await stdApi.mcp.getConfig(root);
        const curDisabled = Array.isArray(cur?.config?.disabledExternalIds) ? cur.config.disabledExternalIds : [];
        const existing = Array.isArray(cur?.config?.servers) ? cur.config.servers.filter(s => !isExternalMcp(s) && s.id !== slug) : [];
        const payload = curDisabled.length
          ? { servers: [...existing, newSrv], disabledExternalIds: curDisabled }
          : { servers: [...existing, newSrv] };
        const saved = await stdApi.mcp.saveConfig(payload, root);
        if (saved?.ok === false) throw Error(saved.error || '保存 MCP 配置失败');
        document.getElementById('ai-std-mcp-name').value = '';
        document.getElementById('ai-std-mcp-cmd').value = '';
        document.getElementById('ai-std-mcp-args').value = '';
        document.getElementById('ai-std-mcp-url').value = '';
        await renderMcpList();
      } catch (err) {
        MI.toast('添加 MCP 失败：' + (err?.message || err), 'err');
      } finally {
        if (btn.isConnected) btn.disabled = false;
      }
    });

    const SKILL_SOURCE_LABELS = {
      antigravity: 'Antigravity',
      'antigravity-builtin': 'Antigravity',
      agents: 'Agents',
      claude: 'Claude',
      codex: 'Codex',
      'project-agents': '项目 · Agents',
      'project-claude': '项目 · Claude',
      'project-gemini': '项目 · Gemini',
      project: '项目',
      global: '全局',
      myide: '全局',
      kirakira: '全局',
    };
    const skillSourceInfo = (item) => {
      const raw = String(item?.source || '').trim().toLowerCase();
      if (raw) {
        const synced = !['project', 'global', 'local', 'myide', 'kirakira'].includes(raw);
        return { label: SKILL_SOURCE_LABELS[raw] || String(item.source), synced };
      }
      return { label: item?.scope === 'project' ? '项目' : '全局', synced: false };
    };
    const renderSkillsList = async () => {
      const box = document.getElementById('ai-std-skills-list');
      const meta = document.getElementById('ai-std-skills-meta');
      if (!box) return;
      if (!stdApi?.skills?.list) {
        box.innerHTML = '<div class="set-note" style="margin:0">当前环境暂未启用 Skills 扫描。</div>';
        return;
      }
      if (!box.children.length) box.innerHTML = '<div class="set-note" style="margin:0">加载中…</div>';
      try {
        const root = (window.App && App.root) || '';
        const res = await stdApi.skills.list(root);
        if (!aiAlive() || !box.isConnected) return;
        const skills = Array.isArray(res?.skills) ? res.skills : [];
        const ruleSources = Array.isArray(res?.rules?.sources) ? res.rules.sources : [];
        if (meta) meta.textContent = `${skills.length} 个 Skill · ${ruleSources.length} 条规则`;
        let out = '';
        if (ruleSources.length) {
          out += '<div class="ai-std-ext-sec">已命中的项目与全局规则</div>';
          out += ruleSources.map(src => {
            const label = typeof src === 'string' ? src : (src.relPath || src.path || String(src));
            const hasMeta = typeof src === 'object' && src && (src.source || src.scope);
            const info = hasMeta ? skillSourceInfo(src) : null;
            const tagHtml = info ? ` <span class="ai-std-ext-tag${info.synced ? ' is-sync' : ''}">${esc(info.label)}</span>` : '';
            return `<div class="ai-std-ext-row"><span class="set-dot" aria-hidden="true"></span><div class="ai-std-ext-copy"><div class="ai-std-ext-title">${esc(label)}${tagHtml}</div></div></div>`;
          }).join('');
        }
        out += '<div class="ai-std-ext-sec">已发现的 Skills</div>';
        if (!skills.length) {
          out += '<div class="set-note" style="margin:4px 0 0">未在项目或本机同步目录发现 SKILL.md 文件。</div>';
        } else {
          out += skills.map(s => {
            const info = skillSourceInfo(s);
            return `<div class="ai-std-ext-row" data-skill-name="${esc(s.name)}" data-skill-source="${esc(s.source || s.scope || '')}">
            <div class="ai-std-ext-copy">
              <div class="ai-std-ext-title">${esc(s.name)} <span class="ai-std-ext-tag${info.synced ? ' is-sync' : ''}">${esc(info.label)}</span></div>
              <div class="ai-std-ext-sub" title="${esc(s.path || '')}">${esc(s.description || s.path || '无描述')}</div>
            </div>
          </div>`;
          }).join('');
        }
        box.innerHTML = out;
      } catch (err) {
        if (aiAlive() && box.isConnected) box.innerHTML = '<div class="set-note" style="margin:0">扫描 Skills 失败：' + esc(err?.message || err) + '</div>';
      }
    };
    document.getElementById('ai-std-skills-refresh')?.addEventListener('click', () => { void renderSkillsList(); });

    const renderMemoryList = async () => {
      const box = document.getElementById('ai-std-memory-list');
      const meta = document.getElementById('ai-std-memory-meta');
      if (!box) return;
      const root = (window.App && App.root) || '';
      if (!stdApi?.memory?.list) {
        box.innerHTML = '<div class="set-note" style="margin:0 0 8px">当前环境暂未启用本地长期记忆。</div>';
        return;
      }
      if (!root) {
        if (meta) meta.textContent = '未打开项目';
        box.innerHTML = '<div class="set-note" style="margin:0 0 8px">请先打开一个项目工作区以查看或保存项目记忆。</div>';
        return;
      }
      if (!box.children.length) box.innerHTML = '<div class="set-note" style="margin:0 0 8px">加载中…</div>';
      try {
        const res = await stdApi.memory.list(root);
        if (!aiAlive() || !box.isConnected) return;
        const items = Array.isArray(res?.items) ? res.items : [];
        if (meta) meta.textContent = items.length ? `${items.length} 条记忆` : '暂无记忆';
        if (!items.length) {
          box.innerHTML = '<div class="set-note" style="margin:0 0 8px">当前项目暂无本地长期记忆。</div>';
          return;
        }
        box.innerHTML = items.map(it => `<div class="ai-std-ext-row" data-mem-id="${esc(it.id)}" data-mem-title="${esc(it.title || '未命名记忆')}">
          <div class="ai-std-ext-copy">
            <div class="ai-std-ext-title">${esc(it.title || '未命名记忆')}</div>
            <div class="ai-std-ext-sub">${esc(it.content || '')}</div>
          </div>
          <div class="ai-std-ext-ops">
            <button type="button" class="tb-btn set-ghost-btn set-danger-btn set-btn-sm" data-mem-del="1">删除</button>
          </div>
        </div>`).join('');
        box.querySelectorAll('[data-mem-del]').forEach(btn => {
          btn.onclick = async () => {
            const row = btn.closest('[data-mem-id]');
            const id = row?.dataset.memId;
            const memTitle = row?.dataset.memTitle || '该条记忆';
            if (!id) return;
            if (window.Modal?.confirm) {
              const ok = await Modal.confirm('删除长期记忆', `删除项目记忆「${esc(memTitle)}」后将无法恢复，确定继续？`);
              if (!ok || !aiAlive()) return;
            }
            btn.disabled = true;
            try {
              const r = await stdApi.memory.remove(root, id);
              if (r?.ok === false) MI.toast('删除记忆失败：' + (r.error || '未知错误'), 'err');
              if (aiAlive()) await renderMemoryList();
            } catch (err) {
              MI.toast('删除记忆失败：' + (err?.message || err), 'err');
            } finally {
              if (btn.isConnected) btn.disabled = false;
            }
          };
        });
      } catch (err) {
        if (aiAlive() && box.isConnected) box.innerHTML = '<div class="set-note" style="margin:0 0 8px">读取项目记忆失败：' + esc(err?.message || err) + '</div>';
      }
    };
    document.getElementById('ai-std-mem-add')?.addEventListener('click', async (event) => {
      const root = (window.App && App.root) || '';
      if (!stdApi?.memory?.add) { MI.toast('当前环境暂不支持本地长期记忆', 'err'); return; }
      if (!root) { MI.toast('请先打开项目工作区', 'err'); return; }
      const titleEl = document.getElementById('ai-std-mem-title');
      const contentEl = document.getElementById('ai-std-mem-content');
      const title = titleEl.value.trim();
      const content = contentEl.value.trim();
      if (!title && !content) { MI.toast('请填写记忆标题或内容', 'err'); return; }
      const btn = event.currentTarget;
      btn.disabled = true;
      try {
        const res = await stdApi.memory.add(root, { title, content });
        if (res?.ok === false) throw Error(res.error || '保存记忆失败');
        titleEl.value = '';
        contentEl.value = '';
        await renderMemoryList();
      } catch (err) {
        MI.toast('添加记忆失败：' + (err?.message || err), 'err');
      } finally {
        if (btn.isConnected) btn.disabled = false;
      }
    });
    const renderToolkitsList = () => {
      const box = document.getElementById('ai-std-toolkits-list');
      const meta = document.getElementById('ai-std-toolkits-meta');
      const countEl = document.getElementById('ai-toolkits-count');
      if (!box) return;
      const fullCnt = TOOLKIT_DOMAIN_ITEMS.filter(d => !d.readOnlyOnly && toolkitPolicy[d.id] === 'enabled').length;
      const roCnt = TOOLKIT_DOMAIN_ITEMS.filter(d => (d.readOnlyOnly && toolkitPolicy[d.id] !== 'disabled') || (!d.readOnlyOnly && toolkitPolicy[d.id] === 'readonly')).length;
      const activeCnt = fullCnt + roCnt;
      if (meta) {
        meta.textContent = `${fullCnt} 全开 · ${roCnt} 只读 · ${TOOLKIT_DOMAIN_ITEMS.length - activeCnt} 禁用`;
      }
      if (countEl) {
        countEl.textContent = `${activeCnt}/${TOOLKIT_DOMAIN_ITEMS.length}`;
      }
      box.innerHTML = TOOLKIT_DOMAIN_ITEMS.map(d => {
        const rawVal = toolkitPolicy[d.id] || 'enabled';
        const curVal = d.readOnlyOnly ? (rawVal === 'disabled' ? 'disabled' : 'enabled') : rawVal;
        const badgeText = d.readOnlyOnly ? `${d.toolCount} 项 · 只读` : `${d.toolCount} 项`;
        const segBtns = d.readOnlyOnly
          ? `<button type="button" data-tk-val="enabled" class="${curVal === 'enabled' ? 'is-active' : ''}">启用</button>
            <button type="button" data-tk-val="disabled" class="${curVal === 'disabled' ? 'is-active' : ''}">关闭</button>`
          : `<button type="button" data-tk-val="enabled" class="${curVal === 'enabled' ? 'is-active' : ''}">启用</button>
            <button type="button" data-tk-val="readonly" class="${curVal === 'readonly' ? 'is-active' : ''}">仅只读</button>
            <button type="button" data-tk-val="disabled" class="${curVal === 'disabled' ? 'is-active' : ''}">关闭</button>`;
        return `<div class="ai-std-ext-row${curVal === 'disabled' ? ' is-disabled' : ''}" data-tk-domain="${esc(d.id)}">
          <div class="ai-std-ext-copy">
            <div class="ai-std-ext-title">${esc(d.label)} <span class="ai-std-ext-tag">${esc(badgeText)}</span></div>
            <div class="ai-std-ext-sub">${esc(d.desc)}</div>
          </div>
          <div class="ai-tk-seg${d.readOnlyOnly ? ' is-binary' : ''}" role="group" aria-label="${esc(d.label)}权限">
            ${segBtns}
          </div>
        </div>`;
      }).join('');
      box.querySelectorAll('[data-tk-val]').forEach(btn => {
        btn.onclick = () => {
          const dom = btn.closest('[data-tk-domain]')?.dataset.tkDomain;
          const metaItem = TOOLKIT_DOMAIN_ITEMS.find(item => item.id === dom);
          const rawVal = btn.dataset.tkVal;
          if (!dom || !metaItem || !['enabled', 'readonly', 'disabled'].includes(rawVal)) return;
          const val = metaItem.readOnlyOnly ? (rawVal === 'disabled' ? 'disabled' : 'enabled') : rawVal;
          toolkitPolicy = { ...toolkitPolicy, [dom]: val };
          renderToolkitsList();
          queueInstantSave({ toolkitPolicy: { ...toolkitPolicy } });
        };
      });
    };
    renderToolkitsList();
    void renderMcpList();
    void renderSkillsList();
    void renderMemoryList();

    document.getElementById('ai-cfg-discard')?.addEventListener('click', () => {
      if (!savedTextState) return;
      document.getElementById('ai-cfg-antigravity').value = savedTextState.antigravityPath;
      document.getElementById('ai-cfg-antigravity-proxy').value = savedTextState.antigravityProxy;
      const traePathEl = document.getElementById('ai-cfg-trae'); if (traePathEl) traePathEl.value = savedTextState.traePath;
      const traeProxyEl = document.getElementById('ai-cfg-trae-proxy'); if (traeProxyEl) traeProxyEl.value = savedTextState.traeProxy;
      const wbPathEl = document.getElementById('ai-cfg-workbuddy'); if (wbPathEl) wbPathEl.value = savedTextState.workbuddyPath;
      const wbProxyEl = document.getElementById('ai-cfg-workbuddy-proxy'); if (wbProxyEl) wbProxyEl.value = savedTextState.workbuddyProxy;
      const wbEnvEl = document.getElementById('ai-cfg-workbuddy-env'); if (wbEnvEl) wbEnvEl.value = savedTextState.workbuddyEnv;
      updateTraeMeta();
      updateWorkbuddyMeta();
      document.getElementById('ai-cfg-dsh').value = savedTextState.dshPath;
      document.getElementById('ai-cfg-codex').value = savedTextState.codexPath;
      document.getElementById('ai-cfg-codex-desktop').value = savedTextState.codexDesktopPath;
      if (provSel) provSel.value = savedTextState.provider;
      if (protocolSel) protocolSel.value = savedTextState.protocol;
      urlInput.value = savedTextState.baseUrl;
      keyInput.value = savedTextState.apiKey;
      modelInput.value = savedTextState.model;
      selectedModels = [...savedTextState.selectedModels];
      modelSettings = cloneMap(savedTextState.modelSettings);
      if (maxRoundsInput) maxRoundsInput.value = savedTextState.maxRounds;
      if (ctxWindowInput) ctxWindowInput.value = savedTextState.customContextWindow;
      const sysEl = document.getElementById('ai-cfg-sys');
      if (sysEl) sysEl.value = savedTextState.systemPrompt;
      if (saveStateEl) { saveStateEl.textContent = ''; saveStateEl.classList.remove('is-ok', 'is-err'); }
      syncDatalist();
      renderSelectedModels();
      renderModelParams();
      syncHeroBadge();
      syncDirty();
    });

    document.getElementById('ai-cfg-save').onclick = async (event) => {
      const button = event.currentTarget; if (button.disabled) return; button.disabled = true;
      cancelPendingInstant();
      const saveState = document.getElementById('ai-cfg-save-state');
      try {
        const adjustNotes = [];
        const rawRoundsStr = (maxRoundsInput?.value || '').trim();
        const rawRounds = parseInt(rawRoundsStr || '30', 10);
        const maxRounds = Number.isFinite(rawRounds) ? Math.max(5, Math.min(100, rawRounds)) : 30;
        if (rawRoundsStr && (!Number.isFinite(rawRounds) || rawRounds !== maxRounds)) {
          if (maxRoundsInput) maxRoundsInput.value = String(maxRounds);
          adjustNotes.push(`最大自主轮次已调整为 ${maxRounds}（范围 5–100）`);
        }
        const rawWinStr = (ctxWindowInput?.value || '').trim();
        const rawWin = parseInt(rawWinStr, 10);
        const customContextWindow = Number.isFinite(rawWin) && rawWin >= 4096 ? rawWin : '';
        if (rawWinStr && !customContextWindow) {
          if (ctxWindowInput) ctxWindowInput.value = '';
          adjustNotes.push('自定义上下文窗口需 ≥ 4096，已恢复自动检测');
        }
        const permTier = permUnifiedSel?.value || 'ask';
        const permChanged = permTier !== permBaselineTier && Object.hasOwn(SETTINGS_PERM_PRESETS, permTier);
        const permPatch = permChanged ? SETTINGS_PERM_PRESETS[permTier] : {};
        const typedModel = modelInput.value.trim();
        const finalModels = normalizeModels(selectedModels);
        if (typedModel && !finalModels.includes(typedModel)) finalModels.push(typedModel);
        const finalDefaultModel = typedModel || finalModels[0] || '';
        const defaultEffort = modelSettings[finalDefaultModel]?.reasoningEffort || '';
        const traeProxyVal = document.getElementById('ai-cfg-trae-proxy')?.value.trim() || '';
        const wbProxyVal = document.getElementById('ai-cfg-workbuddy-proxy')?.value.trim() || '';
        const proxyRe = /^(?:(https?|socks5h?):\/\/)?([a-z0-9.-]+|\[[0-9a-f:.]+\]):(\d{1,5})$/i;
        for (const [label, pv] of [['Trae CLI', traeProxyVal], ['WorkBuddy CLI', wbProxyVal]]) {
          if (!pv) continue;
          const m = proxyRe.exec(pv);
          const port = m ? Number(m[3]) : NaN;
          if (!m || !Number.isInteger(port) || port < 1 || port > 65535) {
            throw new Error(`${label} 代理地址格式无效，例如 http://127.0.0.1:10808`);
          }
        }
        const payload = {
          engine: engineSel.value,
          antigravityPath: document.getElementById('ai-cfg-antigravity').value.trim(),
          antigravityProxy: document.getElementById('ai-cfg-antigravity-proxy').value.trim(),
          antigravityProjectMcpEnabled: document.getElementById('ai-cfg-antigravity-project-mcp').checked,
          traePath: document.getElementById('ai-cfg-trae')?.value.trim() || '',
          traeProxy: traeProxyVal,
          workbuddyPath: document.getElementById('ai-cfg-workbuddy')?.value.trim() || '',
          workbuddyProxy: wbProxyVal,
          workbuddyEnv: document.getElementById('ai-cfg-workbuddy-env')?.value || '',
          cliIdleMinutes: cliIdleSel ? Number(cliIdleSel.value) : (cfg.cliIdleMinutes ?? 30),
          dshPath: document.getElementById('ai-cfg-dsh').value.trim(),
          codexPath: document.getElementById('ai-cfg-codex').value.trim(),
          codexDesktopPath: document.getElementById('ai-cfg-codex-desktop').value.trim(),
          provider: provSel.value,
          protocol: protocolSel?.value || 'auto',
          baseUrl: urlInput.value.trim(),
          apiKey: document.getElementById('ai-cfg-key').value.trim(),
          model: finalDefaultModel,
          enabledModels: finalModels,
          modelSettings: cloneMap(modelSettings),
          modelCatalog: cloneMap(modelCatalog),
          toolkitPolicy: { ...toolkitPolicy },
          reasoningEffort: defaultEffort,
          maxRounds,
          customContextWindow,
          systemPrompt: document.getElementById('ai-cfg-sys').value,
          inlineComplete: document.getElementById('ai-cfg-inline').checked,
          autoIdeContext: document.getElementById('ai-cfg-auto-context').checked,
          injectMyideRules: document.getElementById('ai-cfg-inject-rules').checked,
          ...permPatch,
        };
        await AiPanel.setConfig(payload);
        if (!aiAlive()) return;
        Object.assign(cfg, payload);
        if (permChanged) permBaselineTier = permTier;
        modelInput.value = finalDefaultModel;
        selectedModels = [...finalModels];
        syncDatalist();
        if (fetchedModels.length && pickerEl && !pickerEl.classList.contains('hidden')) {
          renderModelPicker(fetchedModels, { open: true });
        } else {
          renderSelectedModels();
        }
        savedTextState = captureTextState();
        savedSnapshot = JSON.stringify(savedTextState);
        const advMeta = document.getElementById('ai-cfg-adv-meta');
        if (advMeta) advMeta.textContent = `${maxRounds} 轮${payload.inlineComplete ? ' · 行内补全已开' : ''}`;
        syncHeroBadge();
        if (saveState) {
          if (adjustNotes.length) {
            saveState.textContent = `已保存（${adjustNotes.join('；')}）`;
            saveState.classList.remove('is-err');
            saveState.classList.add('is-ok');
          } else {
            saveState.textContent = '';
            saveState.classList.remove('is-err', 'is-ok');
          }
        }
        syncDirty();
        flashSaved('已保存');
        void refreshModelMetaHint();
      } catch (error) {
        if (saveState && saveState.isConnected) {
          saveState.textContent = error.message || 'AI 配置未保存';
          saveState.classList.remove('is-ok');
          saveState.classList.add('is-err');
        }
        if (footEl) footEl.hidden = false;
        MI.toast(error.message || 'AI配置未保存', 'err');
      } finally { if (button.isConnected) button.disabled = false; }
    };

    document.getElementById('ai-cfg-test').onclick = async (event) => {
      const testBtn = event?.currentTarget || document.getElementById('ai-cfg-test');
      const draft = readStandardDraft();
      if (!draft.baseUrl) {
        const msg = '请先填写服务地址（Base URL）';
        setConnStatus(msg, 'err');
        urlInput.focus();
        return;
      }
      if (testBtn?.disabled) return;
      const seq = ++testReqSeq;
      if (testBtn) { testBtn.disabled = true; testBtn.textContent = '测试中…'; }
      setConnStatus(draft.model ? '正在测试网关与模型连通性…' : '未填写模型，正在校验网关与 Key 连通性…', 'busy');
      try {
        if (!draft.model) {
          if (typeof stdApi?.models !== 'function') throw Error('请先填写模型名称');
          const res = await stdApi.models(draft);
          if (!aiAlive() || seq !== testReqSeq || !isSameStandardDraft(draft, true)) return;
          if (!res?.ok) throw Error(res?.error || '网关连接失败');
          applyFetchedModels(res, draft.baseUrl, { fromTest: true });
          return;
        }
        const r = typeof stdApi?.test === 'function'
          ? await stdApi.test(draft)
          : await window.myIDE?.ai?.chat?.(draft, [{ role: 'user', content: '回复"OK"两个字母即可' }]);
        if (!aiAlive() || seq !== testReqSeq || !isSameStandardDraft(draft, true)) return;
        if (r && r.ok) {
          const resolvedNotice = applyResolvedBaseUrl(r.resolvedBaseUrl, draft.baseUrl, '完成连接测试');
          const protoLabel = r.protocol === 'anthropic' ? 'Anthropic' : 'OpenAI';
          const preview = String(r.text || r.content || '').trim().slice(0, 40);
          const msg = resolvedNotice || ('连接成功（' + protoLabel + '）' + (preview ? '：' + preview : ''));
          probeState.standard = 'ok';
          syncHeroBadge();
          setConnStatus(msg, 'ok');
        } else {
          const msg = '连接失败：' + ((r && r.error) || '未知错误');
          probeState.standard = 'err';
          syncHeroBadge();
          setConnStatus(msg, 'err');
        }
      } catch (err) {
        if (!aiAlive() || seq !== testReqSeq || !isSameStandardDraft(draft, true)) return;
        const msg = '连接失败：' + (err?.message || err);
        probeState.standard = 'err';
        syncHeroBadge();
        setConnStatus(msg, 'err');
      } finally {
        if (testBtn?.isConnected) {
          testBtn.disabled = false;
          testBtn.textContent = '测试连接';
        }
      }
    };
  }

  // ---------- 快捷键列表（按模块分组卡片 + 顶部模块快筛） ----------
  function orderedKeyModules(bindings) {
    const present = new Set(bindings.map((b) => b.category || '工作台'));
    const out = KEY_MODULE_ORDER.filter((name) => present.has(name));
    for (const name of present) if (!out.includes(name)) out.push(name);
    return out;
  }
  function syncKeysModulesOverflow(bar) {
    if (!bar) return;
    const moreRight = bar.scrollWidth > bar.clientWidth + 2 && (bar.scrollLeft + bar.clientWidth) < (bar.scrollWidth - 2);
    bar.dataset.overflowRight = String(moreRight);
  }
  function renderKeysModulesBar(allBindings) {
    const list = document.getElementById('set-list');
    if (!list) return;
    const markdown = activeBox?.dataset.category === 'markdown';
    let bar = document.getElementById('set-keys-modules');
    if (markdown) { bar?.remove(); return; }
    const modules = orderedKeyModules(allBindings);
    if (keysModule !== 'all' && !modules.includes(keysModule)) keysModule = 'all';

    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'set-keys-modules';
      bar.className = 'set-keys-modules set-mod-tabs';
      bar.setAttribute('role', 'tablist');
      bar.setAttribute('aria-label', '快捷键模块筛选');
      bar.addEventListener('wheel', (e) => {
        if (bar.scrollWidth <= bar.clientWidth) return;
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          bar.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      }, { passive: false });
      bar.addEventListener('scroll', () => syncKeysModulesOverflow(bar), { passive: true });
      const inner = document.querySelector('#set-keys-toolbar .set-keys-toolbar-inner');
      const toolbar = document.getElementById('set-keys-toolbar');
      if (inner) inner.appendChild(bar);
      else if (toolbar) toolbar.appendChild(bar);
      else list.parentElement.insertBefore(bar, list);
    }

    bar.replaceChildren();
    let activeBtn = null;
    const entries = [['all', '全部'], ...modules.map((m) => [m, m])];
    for (const [id, label] of entries) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isActive = keysModule === id;
      btn.className = 'set-keys-mod-btn set-mod-tab' + (isActive ? ' active' : '');
      btn.dataset.keyModule = id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(isActive));
      btn.textContent = label;
      btn.onclick = () => {
        if (keysModule === id) return;
        keysModule = id;
        const scroll = document.getElementById('set-scroll');
        if (scroll) scroll.scrollTop = 0;
        renderList();
      };
      if (isActive) activeBtn = btn;
      bar.appendChild(btn);
    }
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }
    syncKeysModulesOverflow(bar);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => syncKeysModulesOverflow(bar));
  }
  function renderList() {
    const list = document.getElementById('set-list');
    if (!list) return;
    list.innerHTML = '';
    const markdown = activeBox?.dataset.category === 'markdown';
    const q = (markdown ? markdownFilter : keysFilter).trim().toLowerCase();
    const allBindings = Shortcuts.bindings();
    renderKeysModulesBar(allBindings);

    const grouped = new Map();
    for (const b of allBindings) {
      const mod = b.category || '工作台';
      if (markdown && mod !== 'Markdown') continue;
      if (!markdown && keysModule !== 'all' && mod !== keysModule) continue;
      if (q && !(b.desc + ' ' + b.id + ' ' + mod + ' ' + b.combos.join(' ')).toLowerCase().includes(q)) continue;
      if (!grouped.has(mod)) grouped.set(mod, []);
      grouped.get(mod).push(b);
    }
    const mods = orderedKeyModules(allBindings).filter((m) => grouped.has(m));
    for (const mod of grouped.keys()) if (!mods.includes(mod)) mods.push(mod);

    if (!mods.length) {
      list.innerHTML = '<div class="set-empty"><strong>没有匹配的快捷键</strong><span>试试动作名称，或缩短搜索词。</span></div>';
      return;
    }

    const showGroupHeaders = !markdown && (keysModule === 'all' || mods.length > 1);
    for (const mod of mods) {
      const items = grouped.get(mod);
      const card = document.createElement('div');
      card.className = 'set-card set-keys-card';
      for (const b of items) {
        const row = document.createElement('div');
        row.className = 'set-row';
        row.dataset.keyAction = b.id;
        const info = document.createElement('div');
        info.className = 'set-info';
        const warn = b.combos.length !== b.effectiveCombos.length ? '配置的键位未全部生效，请重新设置' : '';
        info.innerHTML = `<div class="set-name">${esc(b.desc)}</div>${warn ? `<div class="set-desc">${esc(warn)}</div>` : ''}`;
        const comboBtn = document.createElement('button');
        comboBtn.type = 'button';
        comboBtn.className = 'set-combo' + (listening === b.id ? ' listening' : '');
        comboBtn.setAttribute('aria-label', `修改「${b.desc}」的快捷键，当前${b.effectiveCombos.join(' 或 ') || '未绑定'}`);
        if (listening === b.id) comboBtn.textContent = '按下新组合键…';
        else if (!b.effectiveCombos.length) { comboBtn.textContent = '未绑定'; comboBtn.classList.add('unbound'); }
        else b.effectiveCombos.forEach((combo, idx) => {
          if (idx > 0) {
            const sep = document.createElement('span');
            sep.className = 'set-key-sep';
            sep.setAttribute('aria-hidden', 'true');
            sep.textContent = '/';
            comboBtn.append(sep);
          }
          const option = document.createElement('span');
          option.className = 'set-key-option';
          for (const part of formatKeyParts(combo)) {
            const kbd = document.createElement('kbd');
            kbd.className = 'set-kbd';
            kbd.textContent = part;
            option.append(kbd);
          }
          comboBtn.append(option);
        });
        comboBtn.onclick = () => startListen(b.id, comboBtn);
        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'set-reset' + (b.custom ? '' : ' hidden');
        resetBtn.textContent = '恢复默认';
        resetBtn.onclick = () => changeKeys(b.id, Shortcuts.defaultsFor(b.id), () => Shortcuts.reset(b.id));
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'set-reset';
        clearBtn.textContent = '取消绑定';
        clearBtn.disabled = !b.combos.length;
        clearBtn.onclick = () => changeKeys(b.id, [], () => Shortcuts.setBinding(b.id, null));
        const actions = document.createElement('div'); actions.className = 'set-actions';
        actions.append(resetBtn, clearBtn);
        row.append(info, actions, comboBtn);
        card.appendChild(row);
      }
      if (showGroupHeaders) {
        const sec = document.createElement('section');
        sec.className = 'set-group set-keys-group';
        sec.dataset.keyGroup = mod;
        sec.innerHTML = `<div class="set-group-head"><h3 class="set-group-title">${esc(mod)}</h3><span class="set-keys-count">${items.length}</span></div>`;
        sec.appendChild(card);
        list.appendChild(sec);
      } else {
        list.appendChild(card);
      }
    }
  }

  // ---------- 本地设置视图 ----------
  function renderStorage() {
    clearKeysFilter();
    const hostBox = activeBox;
    const epoch = renderEpoch;
    const storageAlive = () => isCurrentEpoch(hostBox, epoch, 'storage');
    document.getElementById('set-title').textContent = '本地设置';
    setSub('');
    setHint('');
    document.getElementById('set-reset-all').classList.add('hidden');
    const list = document.getElementById('set-list');
    const S = window.SettingsStore;
    if (!S) {
      list.innerHTML = '<div class="set-group"><div class="set-card"><div class="set-card-pad"><div class="set-inline-status"><span class="set-dot err"></span><span class="warn">本地容错模块未就绪</span></div></div></div></div>';
      return;
    }
    const snap = S.snapshot();
    const n = Object.keys(snap).length;
    const heal = S.healResult || {};
    const h = S.health;

    const healText = heal.reason === 'restored'
      ? `本次启动从镜像恢复了 ${heal.healed} 项`
      : heal.reason === 'intact' ? `镜像完整（${heal.total || 0} 项）`
        : heal.reason === 'no-mirror' ? '尚未生成镜像'
          : esc(heal.reason || '未知');

    let statusTitle = '检测中…', statusDot = 'warn', statusExtra = '';
    if (h) {
      if (h.writable) {
        statusDot = '';
        statusTitle = `本地存储可写 · ${healText}`;
      } else {
        statusDot = 'err';
        statusTitle = `本地存储不可写：${esc(h.error || '目录不可写')}`;
        statusExtra = `<div class="set-note" style="margin-top:4px">${h.mirrorOk === true
          ? '兜底镜像目录可写。请用「立刻写入镜像」确认保存成功，或先导出设置。'
          : '兜底镜像也不可写；改动可能在重启后丢失，请立即导出设置。'}</div>`;
      }
    }

    list.innerHTML = `
      <div class="set-group">
        <div class="set-card">
          <div class="set-item">
            <div class="set-item-copy">
              <div class="set-toggle-title set-inline-status"><span class="set-dot ${statusDot}"></span><span>${statusTitle}</span></div>
              <div class="set-toggle-note">${h && h.userData ? esc(h.userData) : ''}${h && h.mirror ? ' · 镜像：' + esc(h.mirror) : ''}</div>
              ${statusExtra}
            </div>
            <span class="set-mono-plain">共 ${n} 项</span>
          </div>
          <div class="set-item">
            <div class="set-item-copy">
              <div class="set-toggle-title">导出与导入</div>
            </div>
            <div class="set-item-ctrl">
              <button type="button" class="tb-btn primary" id="st-export">${icon('M8 10V2m-3 3 3-3 3 3M3 9v5h10V9')} 导出设置…</button>
              <button type="button" class="tb-btn" id="st-import">${icon('M8 2v8m-3-3 3 3 3-3M3 10v4h10v-4')} 导入设置…</button>
            </div>
          </div>
          <div class="set-item">
            <div class="set-item-copy">
              <div class="set-toggle-title">磁盘镜像</div>
            </div>
            <div class="set-item-ctrl">
              <button type="button" class="tb-btn" id="st-mirror-now">${icon('M3 2h8l2 2v10H3zM5 2v4h5V2M5 14v-4h6v4')} 立刻写入镜像</button>
              <button type="button" class="tb-btn" id="st-heal">${icon('M3 6a5 5 0 1 1 0 5M3 2v4h4')} 从镜像恢复</button>
            </div>
          </div>
          <div class="set-card-pad" id="st-action-status" hidden></div>
        </div>
      </div>`;

    syncSideStorageFoot();

    const statusBox = document.getElementById('st-action-status');
    const paintStorageNotice = (notice) => {
      lastStorageNotice = notice || null;
      if (!statusBox) return;
      if (!notice || !notice.text) {
        statusBox.hidden = true;
        statusBox.innerHTML = '';
        return;
      }
      const cls = notice.tone === 'err' ? 'is-err' : (notice.tone === 'ok' ? 'is-ok' : '');
      statusBox.hidden = false;
      statusBox.innerHTML = `<div class="set-button-row" style="margin:0;align-items:center"><span class="set-inline-status-msg ${cls}" role="status">${esc(notice.text)}</span>${notice.showReload ? '<button type="button" class="tb-btn primary set-btn-sm" id="st-reload-now">立即刷新界面</button>' : ''}</div>`;
      const reloadBtn = statusBox.querySelector('#st-reload-now');
      if (reloadBtn) reloadBtn.onclick = () => { location.reload(); };
    };
    if (lastStorageNotice) paintStorageNotice(lastStorageNotice);

    const exp = document.getElementById('st-export');
    if (exp) exp.onclick = async () => {
      if (exp.disabled) return;
      exp.disabled = true;
      try {
        let json, payload;
        try { payload = S.exportPayload(); json = JSON.stringify(payload, null, 2); }
        catch (error) { paintStorageNotice({ tone: 'err', text: '导出失败：' + error.message }); return; }
        const name = 'myide-settings-' + new Date().toISOString().slice(0, 10) + '.json';
        const p = await window.myIDE.fs.pickSave('导出设置', name, [{ name: 'JSON', extensions: ['json'] }]);
        if (!storageAlive() || !p) return;
        const target = await window.myIDE.fs.fileVersion(p);
        if (!storageAlive()) return;
        if (!target || !target.version) { paintStorageNotice({ tone: 'err', text: '导出失败：无法读取目标版本' }); return; }
        if (!target.absent && !await Modal.confirm('覆盖导出目标', '所选文件已经存在，确定用本次设置导出替换吗？')) return;
        if (!storageAlive()) return;
        const r = await window.myIDE.fs.writeFile(p, json, 'utf8', { expectedVersion: target.version });
        if (!storageAlive()) return;
        if (!r || !r.ok) paintStorageNotice({ tone: 'err', text: '导出失败：' + (r?.error || '') });
        else paintStorageNotice({ tone: 'ok', text: '已导出设置到 ' + p.replace(/^.*[\\/]/, '') });
      } catch (error) {
        if (storageAlive()) paintStorageNotice({ tone: 'err', text: '导出失败：' + (error?.message || error) });
      } finally {
        if (exp.isConnected) exp.disabled = false;
      }
    };
    const imp = document.getElementById('st-import');
    if (imp) imp.onclick = async () => {
      if (imp.disabled) return;
      imp.disabled = true;
      try {
        const p = await window.myIDE.fs.pickFile('导入设置', [{ name: 'JSON', extensions: ['json'] }]);
        if (!storageAlive() || !p) return;
        const r = await window.myIDE.fs.readFile(p);
        if (!storageAlive()) return;
        if (!r || r.content == null) { paintStorageNotice({ tone: 'err', text: '读取文件失败' }); return; }
        let obj = null;
        try { obj = JSON.parse(r.content); } catch { paintStorageNotice({ tone: 'err', text: '不是合法的 JSON 文件' }); return; }
        const cnt = S.applyImport(obj);
        if (!cnt) { paintStorageNotice({ tone: 'err', text: '文件里没有可导入的设置项' }); return; }
        await S.flushMirror();
        if (!storageAlive()) return;
        lastStorageNotice = { tone: 'ok', text: `已导入 ${cnt} 项设置并写入镜像，刷新界面后生效。`, showReload: true };
        renderStorage();
      } catch (error) {
        if (storageAlive()) paintStorageNotice({ tone: 'err', text: '导入失败：' + (error?.message || error) });
      } finally {
        if (imp.isConnected) imp.disabled = false;
      }
    };
    const mnow = document.getElementById('st-mirror-now');
    if (mnow) mnow.onclick = async () => {
      if (mnow.disabled) return;
      mnow.disabled = true;
      try {
        const r = await S.flushMirror();
        if (!storageAlive()) return;
        if (r && r.ok) {
          const now = new Date();
          const ts = [now.getHours(), now.getMinutes(), now.getSeconds()].map(v => String(v).padStart(2, '0')).join(':');
          lastStorageNotice = { tone: 'ok', text: `已于 ${ts} 同步到本地镜像` };
          renderStorage();
        } else {
          paintStorageNotice({ tone: 'err', text: '镜像写入失败：' + ((r && r.error) || '未知原因') });
        }
      } catch (error) {
        if (storageAlive()) paintStorageNotice({ tone: 'err', text: '镜像写入失败：' + (error?.message || error) });
      } finally {
        if (mnow.isConnected) mnow.disabled = false;
      }
    };
    const healBtn = document.getElementById('st-heal');
    if (healBtn) healBtn.onclick = () => {
      if (healBtn.disabled) return;
      healBtn.disabled = true;
      try {
        const r = S.healFromMirror();
        if (r && r.healed) {
          lastStorageNotice = { tone: 'ok', text: `已从镜像恢复 ${r.healed} 项设置，刷新界面后生效。`, showReload: true };
          renderStorage();
        } else if (r && r.reason === 'no-mirror') {
          paintStorageNotice({ tone: 'err', text: '还没有镜像可恢复' });
        } else {
          paintStorageNotice({ tone: 'ok', text: '所有本地设置已是最新，无需恢复' });
        }
      } catch (error) {
        paintStorageNotice({ tone: 'err', text: '恢复失败：' + (error?.message || error) });
      } finally {
        if (healBtn.isConnected) healBtn.disabled = false;
      }
    };
  }

  async function changeKeys(id, combos, apply) {
    const box = activeBox; cancelListening(box);
    if (!keysCurrent(box)) return;
    const before = JSON.stringify(Shortcuts.bindings()), conflicts = Shortcuts.bindingConflicts(id, combos);
    if (conflicts.length && !await confirmKeys('替换冲突快捷键', esc(combos.join(' / ')) + ' 当前由「' + conflicts.map(c => esc(c.desc + (c.scope ? '（' + c.scope + '）' : ''))).join('」、「') + '」使用。确认后只移除这些动作的冲突键，保留其余键；取消则不改键位。')) { if (keysCurrent(box)) renderList(); return; }
    if (!keysCurrent(box)) return;
    if (before !== JSON.stringify(Shortcuts.bindings())) { renderList(); keyStatus('动作或键位已改变，请重新选择后确认。', true); return; }
    try { apply(); renderList(); flashSaved(); keyStatus('已保存有效键位到本地设置；磁盘镜像状态见「本地设置」。'); }
    catch (error) { renderList(); keyStatus(error.message, true); }
  }

  function startListen(id) {
    const box = activeBox; cancelListening(box);
    if (!keysCurrent(box)) return;
    listening = id;
    renderList();
    const label = Shortcuts.bindings().find(b => b.id === id)?.desc;
    keyStatus('正在修改「' + label + '」：按下新组合键，Esc 或取消结束。');
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'tb-btn';
    cancel.textContent = '取消';
    cancel.onclick = () => { cancelListening(box); renderList(); setHint(''); };
    box.querySelector('#set-hint').append(cancel);
    Shortcuts.captureNext((combo) => {
      listening = null;
      if (!keysCurrent(box)) return;
      if (!combo) { renderList(); setHint(''); return; }
      changeKeys(id, [combo], () => Shortcuts.setBinding(id, combo));
    }, { owner: box, valid: () => keysCurrent(box) });
  }

  function esc(s) {
    const d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }

  window.addEventListener('myide:theme-change', () => {
    const list = document.getElementById('set-list');
    if (list && list.querySelector('.theme-options')) syncThemeSelection(list);
  });

  return { open, editShortcut };
})();
window.Settings = Settings;
