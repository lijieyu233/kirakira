// renderer/themes/fx-artistic.js —— 艺术表现家族 L3 专属微特效（style-jelly / style-impress / style-pop）
// 通过 ThemeFX.register 挂载，仅在 L3 且非精简/关闭动效时运行；严格跳过编辑器正文，切档/切主题零残留清理。
(() => {
  if (typeof window === 'undefined' || !window.ThemeFX) return;

  const PRIMARY_BTN_SEL = '#ai-send, .tb-btn.primary, .m-ok, .empty-cta, .ig-btn.primary, .lp-foot-btn.primary';
  const IMPRESS_BTN_SEL = `${PRIMARY_BTN_SEL}, #toolbar .tb-btn, #toolbar .proj-btn`;
  const MAX_PARTICLES = 18;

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

  function getClickCoords(e, fallbackEl) {
    if (e && (e.clientX || e.clientY)) {
      return { x: e.clientX, y: e.clientY };
    }
    if (fallbackEl && typeof fallbackEl.getBoundingClientRect === 'function') {
      const r = fallbackEl.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    return { x: 0, y: 0 };
  }

  function trimOverlay(overlay, maxCount) {
    if (!overlay) return;
    while (overlay.childElementCount > maxCount && overlay.firstElementChild) {
      overlay.firstElementChild.remove();
    }
  }

  // ---------- 1. 软弹果冻 (style-jelly) L3：糖果星粒微爆 + 按钮 Q 弹挤压回弹 ----------
  window.ThemeFX.register('style-jelly', {
    mount(ctx) {
      const overlay = ctx.spawnOverlayContainer('jelly');
      const boingEls = new Set();

      const lightPalette = ['#ff5c93', '#0ea5e9', '#fbbf24'];
      const darkPalette = ['#ff7aa8', '#5eead4', '#fde047'];

      function triggerBoing(btn) {
        btn.classList.remove('jelly-fx-boing');
        boingEls.add(btn);
        ctx.raf(() => {
          if (ctx.isDisposed() || !btn.isConnected) return;
          btn.classList.add('jelly-fx-boing');
          ctx.setTimeout(() => {
            btn.classList.remove('jelly-fx-boing');
            boingEls.delete(btn);
          }, 440);
        });
      }

      function spawnCandyStars(x, y) {
        if (!overlay || !overlay.isConnected) return;
        const isDark = !!(document.body && document.body.classList.contains('theme-jelly-dark'));
        const colors = isDark ? darkPalette : lightPalette;
        const count = 6;
        trimOverlay(overlay, MAX_PARTICLES - count);

        for (let i = 0; i < count; i++) {
          const star = document.createElement('span');
          star.className = 'jelly-fx-star';
          const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.42;
          const dist = 18 + Math.random() * 16;
          const dx = Math.cos(angle) * dist;
          const dy = Math.sin(angle) * dist - 4;
          const rot = Math.round((Math.random() > 0.5 ? 1 : -1) * (55 + Math.random() * 75));
          const color = colors[i % colors.length];

          star.style.left = `${Math.round(x)}px`;
          star.style.top = `${Math.round(y)}px`;
          star.style.background = color;
          star.style.color = color;
          star.style.setProperty('--jx', `${dx.toFixed(1)}px`);
          star.style.setProperty('--jy', `${dy.toFixed(1)}px`);
          star.style.setProperty('--jr', `${rot}deg`);
          overlay.appendChild(star);

          ctx.setTimeout(() => {
            if (star.isConnected) star.remove();
          }, 510);
        }
      }

      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (ctx.isInsideEditor(e.target)) return;
        const btn = safeClosest(e.target, PRIMARY_BTN_SEL);
        if (!btn || btn.disabled) return;
        const { x, y } = getClickCoords(e, btn);
        spawnCandyStars(x, y);
        triggerBoing(btn);
      });

      ctx.addCleanup(() => {
        for (const btn of boingEls) {
          try { btn.classList.remove('jelly-fx-boing'); } catch {}
        }
        boingEls.clear();
      });
    },
  });

  // ---------- 2. 印象派 (style-impress) L3：油彩微光点击晕染 + 欢迎空态/弹窗补色柔影微偏 ----------
  window.ThemeFX.register('style-impress', {
    mount(ctx) {
      const overlay = ctx.spawnOverlayContainer('impress');
      const shiftedCards = new Set();
      let pendingCard = null;
      let pendingX = 0;
      let pendingY = 0;
      let rafScheduled = false;

      function resetCard(card) {
        if (!card) return;
        try {
          card.style.removeProperty('--impress-sx');
          card.style.removeProperty('--impress-sy');
        } catch {}
        shiftedCards.delete(card);
      }

      function resetAllCards() {
        for (const card of [...shiftedCards]) resetCard(card);
      }

      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (ctx.isInsideEditor(e.target)) return;
        const btn = safeClosest(e.target, IMPRESS_BTN_SEL);
        if (!btn || btn.disabled || !overlay || !overlay.isConnected) return;

        trimOverlay(overlay, 10);
        const { x, y } = getClickCoords(e, btn);
        const bloom = document.createElement('span');
        bloom.className = 'impress-fx-bloom';
        bloom.style.left = `${Math.round(x)}px`;
        bloom.style.top = `${Math.round(y)}px`;
        overlay.appendChild(bloom);

        ctx.setTimeout(() => {
          if (bloom.isConnected) bloom.remove();
        }, 540);
      });

      ctx.on(document, 'pointermove', (e) => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (ctx.isInsideEditor(e.target)) {
          if (shiftedCards.size) resetAllCards();
          return;
        }
        const card = safeClosest(e.target, '.empty-card, .modal-panel');
        if (!card) {
          if (shiftedCards.size) resetAllCards();
          return;
        }
        pendingCard = card;
        pendingX = e.clientX;
        pendingY = e.clientY;
        if (rafScheduled) return;
        rafScheduled = true;
        ctx.raf(() => {
          rafScheduled = false;
          if (ctx.isDisposed() || !pendingCard || !pendingCard.isConnected) return;
          const r = pendingCard.getBoundingClientRect();
          if (!r.width || !r.height) return;
          const nx = Math.max(-1, Math.min(1, ((pendingX - r.left) / r.width) * 2 - 1));
          const ny = Math.max(-1, Math.min(1, ((pendingY - r.top) / r.height) * 2 - 1));
          const sx = (-nx * 6).toFixed(1);
          const sy = (10 - ny * 4).toFixed(1);
          pendingCard.style.setProperty('--impress-sx', `${sx}px`);
          pendingCard.style.setProperty('--impress-sy', `${sy}px`);
          shiftedCards.add(pendingCard);
        });
      }, { passive: true });

      ctx.on(window, 'blur', resetAllCards);

      ctx.addCleanup(() => {
        pendingCard = null;
        rafScheduled = false;
        resetAllCards();
      });
    },
  });

  // ---------- 3. 波普艺术 (style-pop) L3：漫画轻拟声微气泡（OK! / POW! / ZAP!） ----------
  window.ThemeFX.register('style-pop', {
    mount(ctx) {
      const overlay = ctx.spawnOverlayContainer('pop');
      const words = ['OK!', 'POW!', 'ZAP!'];
      let wordIdx = 0;

      ctx.on(document, 'click', (e) => {
        if (ctx.isDisposed() || isMotionResizing()) return;
        if (ctx.isInsideEditor(e.target)) return;
        const btn = safeClosest(e.target, PRIMARY_BTN_SEL);
        if (!btn || btn.disabled || !overlay || !overlay.isConnected) return;

        trimOverlay(overlay, 8);
        const r = typeof btn.getBoundingClientRect === 'function' ? btn.getBoundingClientRect() : null;
        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 720;
        const rawX = r && r.width ? r.right - 6 : (e.clientX || 0);
        const rawY = r && r.height ? r.top - 10 : (e.clientY || 0) - 10;
        const x = Math.max(8, Math.min(vw - 48, Math.round(rawX)));
        const y = Math.max(8, Math.min(vh - 24, Math.round(rawY)));

        const badge = document.createElement('span');
        badge.className = 'pop-fx-badge';
        badge.textContent = words[wordIdx % words.length];
        wordIdx += 1;
        badge.style.left = `${x}px`;
        badge.style.top = `${y}px`;
        overlay.appendChild(badge);

        ctx.setTimeout(() => {
          if (badge.isConnected) badge.remove();
        }, 500);
      });
    },
  });
})();
