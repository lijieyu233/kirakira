// renderer/themes/fx-anime-bright.js —— 晴空柔光家族 L3 专属微特效（style-sora / style-y2k / style-washi）
// 通过 ThemeFX.register 挂载，仅在 L3 且非精简/关闭动效时运行；全部节点走 ctx 托管，切档即零残留。
// 设计约束：只用低频定时器（不常驻 rAF），overlay 恒 pointer-events:none，绝不遮挡正文与点击。
// 布局取向：装饰一律贴在「外壳边带」——顶栏/状态栏/侧栏左右留白/标签条，正文中心区域零落点。
(() => {
  if (typeof window === 'undefined' || !window.ThemeFX) return;

  const PRIMARY_BTN_SEL =
    '#ai-send, .tb-btn.primary, .m-ok, .empty-cta, .ig-btn.primary, .lp-foot-btn.primary';
  const SPACE_BTN_SEL = '.sb-space-btn, .space-pill';
  const TAB_SEL = '.tab, .bw-htab';
  const MAX_NODES = 14;

  function isMotionResizing() {
    return !!(document.body && document.body.classList.contains('motion-resizing'));
  }

  // L2 也挂载，但由 CSS 的 --anime-fx 控制观感；这里再兜一层：动效关闭时干脆不出节点
  function motionAllowed() {
    const body = document.body;
    if (!body) return false;
    if (body.classList.contains('motion-off') || body.classList.contains('motion-reduced')) return false;
    if (body.classList.contains('theme-switching')) return false;
    return true;
  }

  function safeClosest(target, selector) {
    if (!target || target.nodeType !== 1 || typeof target.closest !== 'function') return null;
    try {
      return target.closest(selector);
    } catch {
      return null;
    }
  }

  function viewport() {
    return {
      w: window.innerWidth || 1280,
      h: window.innerHeight || 720,
    };
  }

  function trimOverlay(overlay, maxCount) {
    if (!overlay) return;
    while (overlay.childElementCount > maxCount && overlay.firstElementChild) {
      overlay.firstElementChild.remove();
    }
  }

  function rectOf(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
    try {
      const r = el.getBoundingClientRect();
      return r && r.width > 0 && r.height > 0 ? r : null;
    } catch {
      return null;
    }
  }

  // 解析外壳边带：优先顶栏 / 底部状态栏 / 标签栏的真实矩形，用于放置装饰做「框内贴边」落点
  function shellBands() {
    const bands = [];
    for (const sel of ['#toolbar', '#tabbar', '#bw-htabs', '#statusbar']) {
      const rect = rectOf(document.querySelector(sel));
      if (rect) bands.push(rect);
    }
    return bands;
  }

  // 在边带内取一个落点：贴上下沿内侧，避免落到正文中心
  function bandPoint(bands, idx) {
    if (!bands.length) return null;
    const band = bands[idx % bands.length];
    const pad = 4;
    const inset = band.height > 14 ? 5 : 2;
    return {
      x: band.left + pad + Math.random() * Math.max(8, band.width - pad * 2),
      y: band.top + inset + Math.random() * Math.max(2, band.height - inset * 2),
    };
  }

  function spawnNode(overlay, ctx, className, x, y, size, life) {
    if (ctx.isDisposed() || !overlay.isConnected) return null;
    if (!motionAllowed()) return null;
    trimOverlay(overlay, MAX_NODES - 1);
    const el = document.createElement('span');
    el.className = className;
    const px = Math.round(size);
    el.style.width = `${px}px`;
    el.style.height = `${px}px`;
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
    overlay.appendChild(el);
    ctx.setTimeout(() => {
      if (el.isConnected) el.remove();
    }, life);
    return el;
  }

  function countRendered(overlay) {
    return overlay ? overlay.childElementCount : 0;
  }

  // ---------- 1. 晴空物语 (style-sora) L3：极轻量晴空光斑 / 星点微尘 ----------
  window.ThemeFX.register('style-sora', {
    mount(ctx) {
      const overlay = ctx.spawnOverlayContainer('sora');
      if (!overlay) return;

      // 低频微尘：4.4s 一颗，只落在外壳边带（大面积光斑会干扰阅读）
      let tick = 0;
      ctx.setInterval(() => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (!overlay.isConnected) return;
        // 上限更严：同屏最多 5 颗，保证「轻」不被感知成噪点
        if (countRendered(overlay) >= 5) return;
        tick += 1;
        const point = bandPoint(shellBands(), tick);
        if (!point) return;
        spawnNode(overlay, ctx, 'sora-fx-mote', point.x, point.y, 4 + Math.random() * 5, 4600);
      }, 4400);

      // 主按钮点击：一圈更明显的晴空光斑（仍是轻量单节点）
      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (!motionAllowed()) return;
        if (ctx.isInsideEditor(e.target)) return;
        const btn = safeClosest(e.target, PRIMARY_BTN_SEL);
        if (!btn || btn.disabled) return;
        const r = rectOf(btn);
        if (!r) return;
        spawnNode(overlay, ctx, 'sora-fx-mote', r.right - 6, r.top + r.height / 2, 12, 3800);
      });

      ctx.addCleanup(() => {
        if (overlay && overlay.isConnected) overlay.replaceChildren();
      });
    },
  });

  // ---------- 2. 千禧电子萌 (style-y2k) L3：窗口角像素星闪 + 偶发光泽轻扫 ----------
  window.ThemeFX.register('style-y2k', {
    mount(ctx) {
      const overlay = ctx.spawnOverlayContainer('y2k');
      if (!overlay) return;

      function spawnSparkle(x, y, size, life) {
        return spawnNode(overlay, ctx, 'y2k-fx-sparkle', x, y, size, life);
      }

      function spawnSheen(rect) {
        if (ctx.isDisposed() || !overlay.isConnected) return;
        if (!motionAllowed()) return;
        trimOverlay(overlay, MAX_NODES - 1);
        const sheen = document.createElement('span');
        sheen.className = 'y2k-fx-sheen';
        const width = Math.min(120, Math.max(48, rect.width * 0.62));
        sheen.style.width = `${Math.round(width)}px`;
        sheen.style.left = `${Math.round(rect.left + rect.width / 2 - width / 2)}px`;
        sheen.style.top = `${Math.round(rect.top + rect.height / 2 - 9)}px`;
        overlay.appendChild(sheen);
        ctx.setTimeout(() => {
          if (sheen.isConnected) sheen.remove();
        }, 620);
      }

      // 窗口四角偶发星闪：4.2s 一次，位置在边角留白处，绝不落到正文
      let cornerIdx = 0;
      ctx.setInterval(() => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (!overlay.isConnected) return;
        if (countRendered(overlay) >= 6) return;
        const { w } = viewport();
        const corner = cornerIdx % 4;
        cornerIdx += 1;
        const x = corner === 0 || corner === 2 ? 14 : w - 26;
        const y = corner < 2 ? 52 : 96;
        spawnSparkle(x, y, 6 + Math.random() * 4, 720);
      }, 4200);

      // 主按钮 / 底部空间胶囊点击：星闪 + 斜向光泽轻扫（千禧按键「咔嗒发光」的手感）
      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (!motionAllowed()) return;
        if (ctx.isInsideEditor(e.target)) return;
        const btn = safeClosest(e.target, PRIMARY_BTN_SEL);
        if (btn && !btn.disabled) {
          const r = rectOf(btn);
          if (r) {
            spawnSparkle(r.right - 5, r.top - 3, 10, 760);
            spawnSheen(r);
          }
          return;
        }
        const spaceBtn = safeClosest(e.target, SPACE_BTN_SEL);
        const tabBtn = safeClosest(e.target, TAB_SEL);
        const hit = rectOf(spaceBtn) || rectOf(tabBtn);
        if (!hit) return;
        spawnSparkle(hit.right - 6, hit.top + 2, 8, 720);
      });

      ctx.addCleanup(() => {
        if (overlay && overlay.isConnected) overlay.replaceChildren();
      });
    },
  });

  // ---------- 3. 和风纸墨 (style-washi) L3：极淡宣纸飘花 / 金箔微尘 ----------
  window.ThemeFX.register('style-washi', {
    mount(ctx) {
      const overlay = ctx.spawnOverlayContainer('washi');
      if (!overlay) return;

      function spawnSpeck(kind, x, y, life) {
        if (ctx.isDisposed() || !overlay.isConnected) return null;
        if (!motionAllowed()) return null;
        trimOverlay(overlay, MAX_NODES - 1);
        const el = document.createElement('span');
        el.className = kind === 'gold' ? 'washi-fx-gold' : 'washi-fx-petal';
        const scale = 0.8 + Math.random() * 0.7;
        el.style.left = `${Math.round(x)}px`;
        el.style.top = `${Math.round(y)}px`;
        el.style.transform = `scale(${scale.toFixed(2)})`;
        el.style.opacity = kind === 'gold' ? '0.45' : '0.36';
        overlay.appendChild(el);
        ctx.setTimeout(() => {
          if (el.isConnected) el.remove();
        }, life);
        return el;
      }

      // 飘花 / 金箔交替：3.8s 一次，只落在画布两侧留白，透明度极低
      let tick = 0;
      ctx.setInterval(() => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (!overlay.isConnected) return;
        if (countRendered(overlay) >= 7) return;
        const { w, h } = viewport();
        const band = tick % 2 === 0 ? 0.03 + Math.random() * 0.12 : 0.84 + Math.random() * 0.13;
        tick += 1;
        spawnSpeck(tick % 3 === 0 ? 'gold' : 'petal', w * band, h * (0.16 + Math.random() * 0.5), 6800);
      }, 3800);

      // 朱砂方印落印：在按钮右上方散一点金箔（呼应原稿的落印晕染）
      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (!motionAllowed()) return;
        if (ctx.isInsideEditor(e.target)) return;
        const btn = safeClosest(e.target, PRIMARY_BTN_SEL);
        if (!btn || btn.disabled) return;
        const r = rectOf(btn);
        if (!r) return;
        for (let i = 0; i < 3; i += 1) {
          const dx = r.left + r.width * (0.3 + Math.random() * 0.5);
          const dy = r.top - 4 - Math.random() * 8;
          spawnSpeck('gold', dx, dy, 5600);
        }
      });

      ctx.addCleanup(() => {
        if (overlay && overlay.isConnected) overlay.replaceChildren();
      });
    },
  });
})();
