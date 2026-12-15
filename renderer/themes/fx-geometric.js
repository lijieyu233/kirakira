// renderer/themes/fx-geometric.js —— 几何结构家族 L3 专属物理微特效（style-construct / style-pixel）
// 仅在 style-level-l3 且非精简/关闭动效时由 ThemeFX 挂载运行，切档/切主题自动零残留清理。
(() => {
  if (typeof window === 'undefined' || !window.ThemeFX) return;

  const PRIMARY_BTN_SELECTOR = '.tb-btn.primary, .m-ok, #ai-send, .empty-cta, .ig-btn.primary';
  const ANCHOR_WRAP_SELECTOR = '.ai-input-box, #ai-input-box, .tree-search-wrap, .set-search-wrap';

  function isResizing() {
    return !!(typeof document !== 'undefined' && document.body && document.body.classList.contains('motion-resizing'));
  }

  function createClassTracker(ctx) {
    const active = new Map(); // el -> Set<className>
    function trigger(el, className, durationMs) {
      if (!el || el.nodeType !== 1 || ctx.isDisposed()) return;
      el.classList.remove(className);
      // 触发一次轻量重排以便连续点击可重播关键帧
      void el.offsetWidth;
      el.classList.add(className);
      let set = active.get(el);
      if (!set) {
        set = new Set();
        active.set(el, set);
      }
      set.add(className);
      ctx.setTimeout(() => {
        el.classList.remove(className);
        const cur = active.get(el);
        if (cur) {
          cur.delete(className);
          if (!cur.size) active.delete(el);
        }
      }, durationMs);
    }
    ctx.addCleanup(() => {
      for (const [el, classes] of active.entries()) {
        for (const cls of classes) {
          try { el.classList.remove(cls); } catch {}
        }
      }
      active.clear();
    });
    return { trigger };
  }

  function observeToasts(ctx, onToast) {
    if (typeof MutationObserver !== 'function' || typeof document === 'undefined') return;
    const wrap = document.getElementById('toast-wrap');
    if (!wrap) return;
    const obs = new MutationObserver((records) => {
      if (ctx.isDisposed() || isResizing()) return;
      for (const rec of records) {
        for (const node of rec.addedNodes) {
          if (node && node.nodeType === 1 && node.classList.contains('toast')) {
            onToast(node);
          }
        }
      }
    });
    obs.observe(wrap, { childList: true });
    ctx.addCleanup(() => {
      try { obs.disconnect(); } catch {}
    });
  }

  // ---------- 1. 构成主义 (style-construct) L3：工业印章落印 + 0px 硬影压实脉冲 + 左锚条聚焦闪标 ----------
  window.ThemeFX.register('style-construct', {
    mount(ctx) {
      const overlay = ctx.spawnOverlayContainer('construct');
      const tracker = createClassTracker(ctx);
      let pulseCount = 0;

      function spawnHardPulse(btn) {
        if (!overlay || ctx.isDisposed() || pulseCount >= 8) return;
        const rect = typeof btn.getBoundingClientRect === 'function' ? btn.getBoundingClientRect() : null;
        if (!rect || (!rect.width && !rect.height)) return;
        const pulse = document.createElement('div');
        pulse.className = 'fx-construct-pulse';
        pulse.style.left = Math.round(rect.left) + 'px';
        pulse.style.top = Math.round(rect.top) + 'px';
        pulse.style.width = Math.round(rect.width) + 'px';
        pulse.style.height = Math.round(rect.height) + 'px';
        overlay.appendChild(pulse);
        pulseCount++;
        ctx.setTimeout(() => {
          pulseCount = Math.max(0, pulseCount - 1);
          try { pulse.remove(); } catch {}
        }, 220);
      }

      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || isResizing()) return;
        const target = e.target;
        if (!target || target.nodeType !== 1 || ctx.isInsideEditor(target)) return;
        const btn = typeof target.closest === 'function' ? target.closest(PRIMARY_BTN_SELECTOR) : null;
        if (!btn || btn.disabled || ctx.isInsideEditor(btn)) return;
        tracker.trigger(btn, 'fx-construct-stamp', 200);
        spawnHardPulse(btn);
      });

      // 左锚条聚焦闪标（仅针对非编辑器的输入外壳容器）
      ctx.on(document, 'focusin', (e) => {
        if (ctx.isDisposed() || isResizing()) return;
        const target = e.target;
        if (!target || target.nodeType !== 1) return;
        if (typeof target.closest === 'function' && target.closest('.cm-editor, .cm-content, .cm-scroller, #viewer .md-view')) return;
        const wrap = typeof target.closest === 'function' ? target.closest(ANCHOR_WRAP_SELECTOR) : null;
        if (!wrap || ctx.isInsideEditor(wrap)) return;
        tracker.trigger(wrap, 'fx-construct-anchor-flash', 210);
      });

      // 成功 Toast 工业落印
      observeToasts(ctx, (toast) => {
        if (toast.classList.contains('ok')) {
          tracker.trigger(toast, 'fx-construct-toast-stamp', 240);
        }
      });
    },
  });

  // ---------- 2. 复古像素 (style-pixel) L3：像素微粒/金币跳动 + 硬件按压离散闪光 ----------
  window.ThemeFX.register('style-pixel', {
    mount(ctx) {
      const overlay = ctx.spawnOverlayContainer('pixel');
      const tracker = createClassTracker(ctx);
      let sparkCount = 0;
      let burstSeed = 0;

      const SPARK_VECTORS = [
        { dx: -14, dy: -22, coin: false, color: 'var(--accent)' },
        { dx: 14, dy: -20, coin: true, color: 'var(--yellow, #ffcc33)' },
        { dx: -6, dy: -28, coin: false, color: 'var(--style-btn-hi, var(--on-accent))' },
        { dx: 8, dy: -16, coin: false, color: 'var(--accent)' },
      ];

      function spawnPixelBurst(x, y) {
        if (!overlay || ctx.isDisposed() || sparkCount >= 24) return;
        burstSeed = (burstSeed + 1) % 3;
        const jitterX = (burstSeed - 1) * 2; // 严格 2px 整数网格偏移
        const baseX = Math.round(x / 2) * 2;
        const baseY = Math.round(y / 2) * 2;

        for (let i = 0; i < SPARK_VECTORS.length; i++) {
          const spec = SPARK_VECTORS[i];
          const el = document.createElement('div');
          el.className = 'fx-pixel-spark' + (spec.coin ? ' is-coin' : '');
          el.style.left = (baseX - 2) + 'px';
          el.style.top = (baseY - 2) + 'px';
          el.style.background = spec.color;
          el.style.setProperty('--px-dx', (spec.dx + jitterX) + 'px');
          el.style.setProperty('--px-dy', spec.dy + 'px');
          overlay.appendChild(el);
          sparkCount++;
          ctx.setTimeout(() => {
            sparkCount = Math.max(0, sparkCount - 1);
            try { el.remove(); } catch {}
          }, 430);
        }
      }

      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || isResizing()) return;
        const target = e.target;
        if (!target || target.nodeType !== 1 || ctx.isInsideEditor(target)) return;
        const btn = typeof target.closest === 'function' ? target.closest(PRIMARY_BTN_SELECTOR) : null;
        if (!btn || btn.disabled || ctx.isInsideEditor(btn)) return;
        tracker.trigger(btn, 'fx-pixel-press', 160);

        let x = typeof e.clientX === 'number' ? e.clientX : 0;
        let y = typeof e.clientY === 'number' ? e.clientY : 0;
        if (!x && !y && typeof btn.getBoundingClientRect === 'function') {
          const rect = btn.getBoundingClientRect();
          x = rect.left + rect.width / 2;
          y = rect.top + rect.height / 2;
        }
        if (x || y) spawnPixelBurst(x, y);
      });

      // 状态 Toast 分格离散闪光
      observeToasts(ctx, (toast) => {
        tracker.trigger(toast, 'fx-pixel-toast-flash', 360);
      });
    },
  });
})();
