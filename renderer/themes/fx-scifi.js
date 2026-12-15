// renderer/themes/fx-scifi.js —— 科幻未来家族 L3 专属微特效（style-atom / style-cyber）
// 通过 ThemeFX.register(...) 注册，仅在 L3 且非精简/关闭/系统减弱动效下激活，切档/切主题零残留清理。
(() => {
  if (typeof window === 'undefined' || !window.ThemeFX) return;

  const PRIMARY_BTN_SELECTOR = '.tb-btn.primary, .ig-btn.primary, .m-ok, .lp-foot-btn.primary, #ai-send, .empty-cta';
  const ATOM_PANEL_SWITCH_SELECTOR = [
    '#tool-strip .tool-btn',
    '#tool-strip-right .tool-btn',
    '#tool-strip-bottom .tool-btn',
    '.proj-btn',
    '.sb-space-btn',
    '.set-cat',
    '.set-seg-opt',
    '.set-style-level-opt',
    '.mi-motion-opt',
    '.theme-level-btn',
    '.vt-btn[data-tree-view]',
  ].join(', ');
  const CYBER_TITLE_SELECTOR = '.empty-title, .modal-panel h3, .set-page-head h2';
  const CYBER_GLYPHS = '0123456789ABCDEF/<>[]#_=-+*';

  function getMotionScale() {
    if (typeof document === 'undefined' || !document.body) return 0;
    const body = document.body;
    if (
      body.classList.contains('motion-off') ||
      body.classList.contains('motion-reduced') ||
      body.classList.contains('motion-resizing')
    ) {
      return 0;
    }
    try {
      const raw = window.getComputedStyle(body).getPropertyValue('--motion-scale');
      const val = parseFloat(raw);
      if (Number.isFinite(val)) return Math.max(0.05, Math.min(3, val));
    } catch {}
    return 1;
  }

  function isElementVisible(el) {
    if (!el || el.nodeType !== 1 || !el.isConnected) return false;
    try {
      if (el.closest('.hidden, [hidden]')) return false;
    } catch {
      return false;
    }
    return true;
  }

  // =========================================================================
  // 1. 原子朋克 (style-atom) L3 专属彩蛋：阻尼过冲回摆 + 真空管微闪 (320ms 自动清理)
  // =========================================================================
  window.ThemeFX.register('style-atom', {
    mount(ctx) {
      const activeTimers = new Map(); // `${className}` -> Map<Element, timerId>

      function pulseClass(el, className, baseMs = 320) {
        if (ctx.isDisposed() || !el || el.nodeType !== 1 || !el.isConnected) return;
        if (ctx.isInsideEditor(el)) return;
        const scale = getMotionScale();
        if (scale <= 0) return;

        let map = activeTimers.get(className);
        if (!map) {
          map = new Map();
          activeTimers.set(className, map);
        }
        const prev = map.get(el);
        if (prev) {
          try { clearTimeout(prev); } catch {}
          map.delete(el);
        }

        el.classList.remove(className);
        ctx.raf(() => {
          if (ctx.isDisposed() || !el.isConnected) return;
          el.classList.add(className);
          const dur = Math.max(120, Math.round(baseMs * scale));
          const tid = ctx.setTimeout(() => {
            try { el.classList.remove(className); } catch {}
            map.delete(el);
          }, dur);
          map.set(el, tid);
        });
      }

      // 切入 L3 瞬间触发一次轻柔真空管灯丝预热微闪
      const sb = document.getElementById('statusbar');
      if (sb && isElementVisible(sb)) pulseClass(sb, 'atom-fx-warmup', 320);
      const emptyCard = document.querySelector('#empty-state .empty-card');
      if (emptyCard && isElementVisible(emptyCard)) pulseClass(emptyCard, 'atom-fx-warmup', 320);

      // 点击主电木胶囊按钮或切换状态面板时，触发阻尼过冲回摆与真空管微闪
      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || !e || !e.target || e.target.nodeType !== 1) return;
        if (ctx.isInsideEditor(e.target)) return;
        if (getMotionScale() <= 0) return;

        const primaryBtn = e.target.closest(PRIMARY_BTN_SELECTOR);
        if (primaryBtn && !primaryBtn.disabled && !ctx.isInsideEditor(primaryBtn)) {
          pulseClass(primaryBtn, 'atom-fx-overshoot', 320);
          pulseClass(primaryBtn, 'atom-fx-warmup', 320);
          return;
        }

        const switcher = e.target.closest(ATOM_PANEL_SWITCH_SELECTOR);
        if (switcher && !switcher.disabled && !ctx.isInsideEditor(switcher)) {
          pulseClass(switcher, 'atom-fx-overshoot', 320);
          // 联动状态面板头或状态栏做一次克制的真空管预热闪动
          let panelTarget = null;
          if (switcher.closest('#set-box')) {
            panelTarget = document.querySelector('#set-box .set-page-head');
          } else {
            panelTarget =
              document.querySelector('#sidebar > [id^="panel-"]:not(.hidden) .panel-title') ||
              document.getElementById('statusbar');
          }
          if (panelTarget && isElementVisible(panelTarget)) {
            pulseClass(panelTarget, 'atom-fx-warmup', 320);
          }
        }
      });

      ctx.addCleanup(() => {
        for (const [className, map] of activeTimers.entries()) {
          for (const [el, tid] of map.entries()) {
            try { clearTimeout(tid); } catch {}
            try { el.classList.remove(className); } catch {}
          }
          map.clear();
        }
        activeTimers.clear();
      });
    },
  });

  // =========================================================================
  // 2. 赛博朋克 (style-cyber) L3 专属彩蛋：
  //    ① 克制瞬间故障解码 (240ms，纯静态标题节点，结束立即精确还原原文)
  //    ② 切角光晕冲压脉冲 (260ms，点击主切角按钮在边缘触发线框扩散收缩)
  // =========================================================================
  window.ThemeFX.register('style-cyber', {
    mount(ctx) {
      const activeScrambles = new Map(); // Element -> { original, timerId }
      const lastScrambleAt = new WeakMap(); // Element -> timestamp (防抖)
      const overlay = ctx.spawnOverlayContainer('cyber-stamp');
      let modalObserver = null;

      function isSafeStaticTitle(el) {
        if (!el || el.nodeType !== 1 || !el.isConnected) return false;
        if (ctx.isInsideEditor(el)) return false;
        if (el.isContentEditable) return false;
        // 严禁触碰含子元素的节点，防止破坏图标/徽章等 DOM 结构
        if (el.childElementCount > 0) return false;
        if (!isElementVisible(el)) return false;
        const text = el.textContent;
        if (!text || !text.trim()) return false;
        return true;
      }

      function restoreScramble(el) {
        const state = activeScrambles.get(el);
        if (!state) return;
        activeScrambles.delete(el);
        if (state.timerId) {
          try { clearTimeout(state.timerId); } catch {}
        }
        try {
          if (el && el.isConnected) {
            el.textContent = state.original;
            el.classList.remove('cyber-fx-scramble');
          }
        } catch {}
      }

      function scrambleTitle(el) {
        if (ctx.isDisposed() || !isSafeStaticTitle(el)) return;
        const scale = getMotionScale();
        if (scale <= 0) return;

        // 若已在解码中，先还原精确原文再评估
        if (activeScrambles.has(el)) restoreScramble(el);

        const now = Date.now();
        const prevAt = lastScrambleAt.get(el) || 0;
        if (now - prevAt < 400) return;
        lastScrambleAt.set(el, now);

        const original = el.textContent;
        const chars = [...original];
        if (!chars.length) return;

        const totalMs = Math.max(120, Math.round(240 * scale));
        const stepMs = Math.max(24, Math.round(30 * scale));
        const startAt = Date.now();
        const state = { original, timerId: 0 };
        activeScrambles.set(el, state);
        el.classList.add('cyber-fx-scramble');

        function tickFrame() {
          if (ctx.isDisposed() || !el.isConnected || activeScrambles.get(el) !== state) {
            restoreScramble(el);
            return;
          }
          // 若解码途中节点被注入了子元素或变为不可编辑外异常态，立刻停止并还原
          if (el.childElementCount > 0) {
            activeScrambles.delete(el);
            try { el.classList.remove('cyber-fx-scramble'); } catch {}
            return;
          }
          const elapsed = Date.now() - startAt;
          const progress = Math.min(1, elapsed / totalMs);
          if (progress >= 1) {
            restoreScramble(el);
            return;
          }
          const lockedCount = Math.floor(progress * chars.length);
          let out = '';
          for (let i = 0; i < chars.length; i++) {
            const ch = chars[i];
            if (i < lockedCount || /\s/.test(ch)) {
              out += ch;
            } else {
              // 仅在待收敛前缘 3 个字符内产生克制解码闪烁，其余保留原字避免晃眼
              if (i < lockedCount + 3) {
                const idx = (i * 7 + Math.floor(elapsed / stepMs) * 5) % CYBER_GLYPHS.length;
                out += CYBER_GLYPHS[idx];
              } else {
                out += ch;
              }
            }
          }
          el.textContent = out;
          state.timerId = ctx.setTimeout(tickFrame, stepMs);
        }

        tickFrame();
      }

      function scanTitles(root) {
        if (ctx.isDisposed() || !root || typeof root.querySelectorAll !== 'function') return;
        const nodes = root.querySelectorAll(CYBER_TITLE_SELECTOR);
        for (const node of nodes) {
          scrambleTitle(node);
        }
      }

      // ① 切入赛博主题 / L3 瞬间，对当前可见的静态标题执行一次 240ms 解码
      scanTitles(document);

      // ② 监听弹窗栈 #modal-mask 变化（打开弹窗 / 切换设置分类标题时触发一次 240ms 解码）
      const modalMask = document.getElementById('modal-mask');
      if (modalMask && typeof MutationObserver === 'function') {
        modalObserver = new MutationObserver((mutations) => {
          if (ctx.isDisposed() || getMotionScale() <= 0) return;
          if (modalMask.classList.contains('hidden')) return;
          const candidates = new Set();
          for (const m of mutations) {
            if (m.type === 'childList') {
              for (const n of m.addedNodes) {
                if (!n || n.nodeType !== 1) continue;
                if (typeof n.matches === 'function' && n.matches(CYBER_TITLE_SELECTOR)) {
                  candidates.add(n);
                }
                if (typeof n.querySelectorAll === 'function') {
                  for (const hit of n.querySelectorAll(CYBER_TITLE_SELECTOR)) {
                    candidates.add(hit);
                  }
                }
              }
            } else if (m.type === 'attributes' && m.target === modalMask) {
              for (const hit of modalMask.querySelectorAll(CYBER_TITLE_SELECTOR)) {
                candidates.add(hit);
              }
            }
          }
          for (const el of candidates) scrambleTitle(el);
        });
        modalObserver.observe(modalMask, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'hidden'],
        });
      }

      // ③ 点击主切角按钮触发 260ms 霓虹线框冲压脉冲
      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || !overlay || !overlay.isConnected) return;
        if (!e || !e.target || e.target.nodeType !== 1) return;
        if (ctx.isInsideEditor(e.target)) return;
        const scale = getMotionScale();
        if (scale <= 0) return;

        const btn = e.target.closest(PRIMARY_BTN_SELECTOR);
        if (!btn || btn.disabled || ctx.isInsideEditor(btn)) return;

        let rect;
        try {
          rect = btn.getBoundingClientRect();
        } catch {
          return;
        }
        if (!rect || rect.width <= 0 || rect.height <= 0) return;

        // 限制同屏瞬态冲压环数量，防止高频连点堆积
        while (overlay.children.length >= 4) {
          overlay.firstElementChild?.remove();
        }

        const ring = document.createElement('div');
        ring.className = 'cyber-fx-stamp-ring';
        ring.setAttribute('aria-hidden', 'true');
        ring.style.left = Math.round(rect.left) + 'px';
        ring.style.top = Math.round(rect.top) + 'px';
        ring.style.width = Math.round(rect.width) + 'px';
        ring.style.height = Math.round(rect.height) + 'px';
        overlay.appendChild(ring);

        const cleanupMs = Math.max(120, Math.round(280 * scale));
        ctx.setTimeout(() => {
          try { ring.remove(); } catch {}
        }, cleanupMs);
      });

      ctx.addCleanup(() => {
        if (modalObserver) {
          try { modalObserver.disconnect(); } catch {}
          modalObserver = null;
        }
        for (const el of [...activeScrambles.keys()]) {
          restoreScramble(el);
        }
        activeScrambles.clear();
      });
    },
  });
})();
