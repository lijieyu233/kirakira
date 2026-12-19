// renderer/themes/fx-anime-bright.js —— 晴空柔光家族 L3 专属微特效（style-sora / style-y2k / style-washi）
// 通过 ThemeFX.register 挂载，仅在 L3 且非精简/关闭动效时运行；全部节点走 ctx 托管，切档即零残留。
// 设计约束：只用低频定时器（不常驻 rAF），overlay 恒 pointer-events:none，绝不遮挡正文与点击。
(() => {
  if (typeof window === 'undefined' || !window.ThemeFX) return;

  const PRIMARY_BTN_SEL =
    '#ai-send, .tb-btn.primary, .m-ok, .empty-cta, .ig-btn.primary, .lp-foot-btn.primary';
  const MAX_NODES = 16;

  function isMotionResizing() {
    return !!(document.body && document.body.classList.contains('motion-resizing'));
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

  // ---------- 1. 晴空物语 (style-sora) L3：极轻量晴空光斑 / 星点微尘 ----------
  window.ThemeFX.register('style-sora', {
    mount(ctx) {
      const overlay = ctx.spawnOverlayContainer('sora');
      if (!overlay) return;

      function spawnMote(x, y, size, life) {
        if (ctx.isDisposed() || !overlay.isConnected) return;
        trimOverlay(overlay, MAX_NODES - 1);
        const mote = document.createElement('span');
        mote.className = 'sora-fx-mote';
        const px = Math.round(size);
        mote.style.width = `${px}px`;
        mote.style.height = `${px}px`;
        mote.style.left = `${Math.round(x)}px`;
        mote.style.top = `${Math.round(y)}px`;
        overlay.appendChild(mote);
        ctx.setTimeout(() => {
          if (mote.isConnected) mote.remove();
        }, life);
      }

      // 低频微尘：4.8s 一颗，宁少勿多（大面积光斑会干扰阅读）
      ctx.setInterval(() => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (!overlay.isConnected) return;
        const { w, h } = viewport();
        const x = w * 0.12 + Math.random() * w * 0.76;
        const y = h * 0.18 + Math.random() * h * 0.56;
        spawnMote(x, y, 5 + Math.random() * 7, 5400);
      }, 4800);

      // 主按钮点击：一圈更明显的晴空光斑（仍是轻量单节点）
      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (ctx.isInsideEditor(e.target)) return;
        const btn = safeClosest(e.target, PRIMARY_BTN_SEL);
        if (!btn || btn.disabled) return;
        const r = rectOf(btn);
        if (!r) return;
        spawnMote(r.right - 6, r.top + r.height / 2, 13, 4000);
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
        if (ctx.isDisposed() || !overlay.isConnected) return;
        trimOverlay(overlay, MAX_NODES - 2);
        const star = document.createElement('span');
        star.className = 'y2k-fx-sparkle';
        const px = Math.round(size);
        star.style.width = `${px}px`;
        star.style.height = `${px}px`;
        star.style.left = `${Math.round(x)}px`;
        star.style.top = `${Math.round(y)}px`;
        overlay.appendChild(star);
        ctx.setTimeout(() => {
          if (star.isConnected) star.remove();
        }, life);
      }

      function spawnSheen(rect) {
        if (ctx.isDisposed() || !overlay.isConnected) return;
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
        const { w } = viewport();
        const corner = cornerIdx % 4;
        cornerIdx += 1;
        const x = corner === 0 || corner === 2 ? 14 : w - 26;
        const y = corner < 2 ? 52 : 96;
        spawnSparkle(x, y, 7 + Math.random() * 4, 760);
      }, 4200);

      // 主按钮点击：星闪 + 斜向光泽轻扫
      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (ctx.isInsideEditor(e.target)) return;
        const btn = safeClosest(e.target, PRIMARY_BTN_SEL);
        if (!btn || btn.disabled) return;
        const r = rectOf(btn);
        if (!r) return;
        spawnSparkle(r.right - 5, r.top - 3, 10, 760);
        spawnSheen(r);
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
        if (ctx.isDisposed() || !overlay.isConnected) return;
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
      }

      // 飘花 / 金箔交替：3.6s 一次，只落在画布两侧留白，透明度极低
      let tick = 0;
      ctx.setInterval(() => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (!overlay.isConnected) return;
        const { w, h } = viewport();
        const band = tick % 2 === 0 ? 0.06 + Math.random() * 0.14 : 0.8 + Math.random() * 0.14;
        tick += 1;
        spawnSpeck(tick % 3 === 0 ? 'gold' : 'petal', w * band, h * (0.16 + Math.random() * 0.5), 6800);
      }, 3600);

      // 朱砂方印落印：在按钮右上方散一点金箔（呼应原稿的落印晕染）
      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || isMotionResizing()) return;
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
