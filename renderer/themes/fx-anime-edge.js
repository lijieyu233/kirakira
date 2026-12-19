// renderer/themes/fx-anime-edge.js —— 锐利质感家族 L3 专属微特效（style-tactical / style-arcana / style-phantom）
// 通过 ThemeFX.register 挂载，仅在 L3 且非精简/关闭动效时运行；节点与定时器全部由 ctx 托管，切档零残留。
// 约束：不常驻 rAF（幻影的切线反馈是纯 DOM 过渡，一次性 timeout 回收），overlay 恒 pointer-events:none。
(() => {
  if (typeof window === 'undefined' || !window.ThemeFX) return;

  const PRIMARY_BTN_SEL =
    '#ai-send, .tb-btn.primary, .m-ok, .empty-cta, .ig-btn.primary, .lp-foot-btn.primary, .sb-space-btn.active, .space-pill.active';
  const TAB_SEL =
    '.tab, .proj-btn, #tool-strip .tool-btn, #tool-strip-bottom .tool-btn, .bw-htab, .set-cat, .sb-space-btn';
  const MAX_NODES = 14;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // 正文字面量：外部 click 命中的若是编辑器/Markdown/AI 正文，一律不挂特效，
  // 即便这些区域里恰好嵌了主按钮或标签（如工具栏在正文上方的粘贴控件）。
  const TEXT_SURFACE_SEL = '.cm-editor, #viewer, #ai-msgs, textarea, input, select, [contenteditable="true"]';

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

  function rectOf(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
    try {
      const r = el.getBoundingClientRect();
      return r && r.width > 0 && r.height > 0 ? r : null;
    } catch {
      return null;
    }
  }

  function trimOverlay(overlay, maxCount) {
    if (!overlay) return;
    while (overlay.childElementCount > maxCount && overlay.firstElementChild) {
      overlay.firstElementChild.remove();
    }
  }

  // ---------- 1. 战术机能 (style-tactical) L3：低频 HUD 雷达细线 + 主按钮微光扫过 ----------
  window.ThemeFX.register('style-tactical', {
    mount(ctx) {
      const overlay = ctx.spawnOverlayContainer('tactical');
      if (!overlay) return;

      function spawnRing(x, y, size, life) {
        if (ctx.isDisposed() || !overlay.isConnected) return;
        trimOverlay(overlay, MAX_NODES - 1);
        const ring = document.createElement('span');
        ring.className = 'tac-fx-hud';
        const px = Math.round(size);
        ring.style.width = `${px}px`;
        ring.style.height = `${px}px`;
        ring.style.left = `${Math.round(x - px / 2)}px`;
        ring.style.top = `${Math.round(y - px / 2)}px`;
        overlay.appendChild(ring);
        ctx.setTimeout(() => {
          if (ring.isConnected) ring.remove();
        }, life);
      }

      function spawnSweep(rect) {
        if (ctx.isDisposed() || !overlay.isConnected) return;
        trimOverlay(overlay, MAX_NODES - 1);
        const line = document.createElement('span');
        line.className = 'tac-fx-sweep';
        line.style.width = `${Math.round(rect.width)}px`;
        line.style.left = `${Math.round(rect.left)}px`;
        line.style.top = `${Math.round(rect.top + rect.height / 2)}px`;
        overlay.appendChild(line);
        ctx.setTimeout(() => {
          if (line.isConnected) line.remove();
        }, 660);
      }

      // 低频雷达细线：5.2s 一次，只出现在右下遥测角
      ctx.setInterval(() => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (!overlay.isConnected) return;
        const w = window.innerWidth || 1280;
        const h = window.innerHeight || 720;
        spawnRing(w - 62, h - 96, 54, 3600);
      }, 5200);

      // 主按钮点击：一道机能蓝微光扫过（切角按钮的机械反馈）
      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (ctx.isInsideEditor(e.target)) return;
        if (safeClosest(e.target, TEXT_SURFACE_SEL)) return;
        const btn = safeClosest(e.target, PRIMARY_BTN_SEL);
        if (!btn || btn.disabled) return;
        const r = rectOf(btn);
        if (!r) return;
        spawnSweep(r);
      });

      ctx.addCleanup(() => {
        if (overlay && overlay.isConnected) overlay.replaceChildren();
      });
    },
  });

  // ---------- 2. 星穹魔导 (style-arcana) L3：角落极淡双环星轨反向匀速旋转 ----------
  window.ThemeFX.register('style-arcana', {
    mount(ctx) {
      const overlay = ctx.spawnOverlayContainer('arcana');
      if (!overlay) return;

      // 纯 SVG 双环：外环顺转、内环逆转，两条环各自独立匀速（CSS 动画，静止态即静态双环）
      function buildOrbit(size, className) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('class', `arc-fx-orbit ${className}`);
        svg.setAttribute('viewBox', '0 0 100 100');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        svg.style.width = `${size}px`;
        svg.style.height = `${size}px`;
        svg.style.position = 'absolute';
        svg.style.pointerEvents = 'none';

        const outer = document.createElementNS(SVG_NS, 'circle');
        outer.setAttribute('cx', '50');
        outer.setAttribute('cy', '50');
        outer.setAttribute('r', '46');
        outer.setAttribute('fill', 'none');
        outer.setAttribute('stroke', 'currentColor');
        outer.setAttribute('stroke-width', '0.9');
        outer.setAttribute('stroke-dasharray', '3 7');
        outer.setAttribute('opacity', '0.5');

        const inner = document.createElementNS(SVG_NS, 'circle');
        inner.setAttribute('cx', '50');
        inner.setAttribute('cy', '50');
        inner.setAttribute('r', '36');
        inner.setAttribute('fill', 'none');
        inner.setAttribute('stroke', 'currentColor');
        inner.setAttribute('stroke-width', '0.7');
        inner.setAttribute('stroke-dasharray', '1 11');
        inner.setAttribute('opacity', '0.38');

        // 一颗钉在环上的星芒，让旋转可被感知（纯线条，不发光不遮挡）
        const star = document.createElementNS(SVG_NS, 'path');
        star.setAttribute('d', 'M50 1.5 L51.6 8.4 L58.5 10 L51.6 11.6 L50 18.5 L48.4 11.6 L41.5 10 L48.4 8.4 Z');
        star.setAttribute('fill', 'currentColor');
        star.setAttribute('opacity', '0.62');

        svg.appendChild(outer);
        svg.appendChild(inner);
        svg.appendChild(star);
        return svg;
      }

      const orbitOuter = buildOrbit(230, 'arc-fx-orbit-a');
      const orbitInner = buildOrbit(158, 'arc-fx-orbit-b');
      orbitOuter.style.right = '-72px';
      orbitOuter.style.bottom = '-84px';
      orbitInner.style.right = '-36px';
      orbitInner.style.bottom = '-48px';
      orbitOuter.style.color = 'var(--arc-gold, #dfbe78)';
      orbitInner.style.color = 'var(--arc-gold, #dfbe78)';
      orbitOuter.style.opacity = '0.16';
      orbitInner.style.opacity = '0.2';
      overlay.appendChild(orbitOuter);
      overlay.appendChild(orbitInner);

      // 窗口尺寸变化时环的百分比定位基于 fixed overlay，无需重算；仅在失联时补挂
      ctx.on(window, 'blur', () => {
        if (ctx.isDisposed()) return;
        orbitOuter.style.opacity = '0.1';
        orbitInner.style.opacity = '0.14';
        ctx.setTimeout(() => {
          if (ctx.isDisposed()) return;
          orbitOuter.style.opacity = '0.16';
          orbitInner.style.opacity = '0.2';
        }, 900);
      });

      ctx.addCleanup(() => {
        if (overlay && overlay.isConnected) overlay.replaceChildren();
      });
    },
  });

  // ---------- 3. 魅影剧场 (style-phantom) L3：主操作/切标签的锐利红黑切线微闪 ----------
  window.ThemeFX.register('style-phantom', {
    mount(ctx) {
      const overlay = ctx.spawnOverlayContainer('phantom');
      if (!overlay) return;

      function spawnSlash(x, y, width) {
        if (ctx.isDisposed() || !overlay.isConnected) return;
        trimOverlay(overlay, MAX_NODES - 1);
        const slash = document.createElement('span');
        slash.className = 'phantom-fx-slash';
        slash.style.width = `${Math.round(width)}px`;
        slash.style.left = `${Math.round(x)}px`;
        slash.style.top = `${Math.round(y)}px`;
        overlay.appendChild(slash);
        ctx.setTimeout(() => {
          if (slash.isConnected) slash.remove();
        }, 380);
      }

      function spawnShards(rect) {
        if (ctx.isDisposed() || !overlay.isConnected) return;
        // 3 枚碎片足够表达锐利感；更多就成视觉噪音了
        for (let i = 0; i < 3; i += 1) {
          trimOverlay(overlay, MAX_NODES - 1);
          const shard = document.createElement('span');
          shard.className = 'phantom-fx-shard';
          shard.style.left = `${Math.round(rect.left + rect.width * (0.24 + i * 0.26))}px`;
          shard.style.top = `${Math.round(rect.top + 2)}px`;
          shard.style.animationDelay = `${i * 26}ms`;
          overlay.appendChild(shard);
          ctx.setTimeout(() => {
            if (shard.isConnected) shard.remove();
          }, 360 + i * 26);
        }
      }

      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (ctx.isInsideEditor(e.target)) return;
        if (safeClosest(e.target, TEXT_SURFACE_SEL)) return;

        // 主操作按钮：一道横贯按钮的红黑切线 + 上沿碎片
        const btn = safeClosest(e.target, PRIMARY_BTN_SEL);
        if (btn && !btn.disabled) {
          const r = rectOf(btn);
          if (r) {
            spawnSlash(r.left - 6, r.top + r.height / 2, r.width + 12);
            spawnShards(r);
          }
          return;
        }

        // 切换标签/侧栏项：仅一道短切线（更克制）
        if (safeClosest(e.target, TAB_SEL)) {
          const y = e.clientY || 0;
          spawnSlash((e.clientX || 0) - 22, y, 44);
        }
      });

      ctx.addCleanup(() => {
        if (overlay && overlay.isConnected) overlay.replaceChildren();
      });
    },
  });
})();
