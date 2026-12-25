// theme-bus.js —— 共享主题与字体变量观察总线（合并重复 MutationObserver，支持 rAF 批处理与切换期降噪）
(() => {
  const themeListeners = new Set();
  const fontListeners = new Set();

  let observer = null;
  let rootObserved = false;
  let bodyObserved = false;
  let waitingDomReady = false;
  let lastThemeSig = '';
  let lastFontSig = '';
  let pendingTheme = false;
  let pendingFont = false;
  let scheduled = false;
  let rafId = 0;
  let timerId = 0;

  function isSwitching() {
    try {
      return !!document.documentElement?.classList?.contains('theme-switching');
    } catch {
      return false;
    }
  }

  function readThemeClasses(el) {
    if (!el?.classList) return '';
    const out = [];
    for (const c of el.classList) {
      if (c === 'theme-switching') continue;
      if (c.startsWith('theme-') || c.startsWith('style-') || c === 'has-visual-style') {
        out.push(c);
      }
    }
    out.sort();
    return out.join(' ');
  }

  function readThemeSig() {
    try {
      const body = document.body;
      const root = document.documentElement;
      const bodyClasses = readThemeClasses(body);
      const styleLevel = body?.dataset?.styleLevel || '';
      const bodyStyle = body?.style?.cssText || '';
      const rootClasses = readThemeClasses(root);
      return `${bodyClasses}|${styleLevel}|${bodyStyle}|${rootClasses}`;
    } catch {
      return '';
    }
  }

  function readFontSig() {
    try {
      const style = document.documentElement?.style;
      if (!style) return '';
      const vars = [];
      for (let i = 0; i < style.length; i++) {
        const prop = style[i];
        if (/(?:font|zoom|scale|text-size)/i.test(prop)) {
          vars.push(prop + ':' + (style.getPropertyValue(prop) || '').trim());
        }
      }
      vars.sort();
      return vars.join(';');
    } catch {
      return '';
    }
  }

  function clearScheduled() {
    if (rafId && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(rafId); } catch {}
    }
    if (timerId) {
      try { clearTimeout(timerId); } catch {}
    }
    rafId = 0;
    timerId = 0;
    scheduled = false;
  }

  function flush() {
    clearScheduled();
    const doTheme = pendingTheme;
    const doFont = pendingFont;
    pendingTheme = false;
    pendingFont = false;

    if (doTheme && themeListeners.size > 0) {
      const snapshot = [...themeListeners];
      for (const cb of snapshot) {
        if (!themeListeners.has(cb)) continue;
        try { cb(); } catch {}
      }
    }

    if (doFont && fontListeners.size > 0) {
      const snapshot = [...fontListeners];
      for (const cb of snapshot) {
        if (!fontListeners.has(cb)) continue;
        try { cb(); } catch {}
      }
    }
  }

  function scheduleFlush() {
    if (scheduled) return;
    if (!pendingTheme && !pendingFont) return;
    scheduled = true;
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        flush();
      });
    } else {
      timerId = setTimeout(() => {
        timerId = 0;
        flush();
      }, 0);
    }
  }

  function handleMutations() {
    if (isSwitching()) return;
    const nextThemeSig = readThemeSig();
    if (nextThemeSig !== lastThemeSig) {
      lastThemeSig = nextThemeSig;
      if (themeListeners.size > 0) pendingTheme = true;
    }
    const nextFontSig = readFontSig();
    if (nextFontSig !== lastFontSig) {
      lastFontSig = nextFontSig;
      if (fontListeners.size > 0) pendingFont = true;
    }
    if (pendingTheme || pendingFont) scheduleFlush();
  }

  function onDomReady() {
    waitingDomReady = false;
    if (themeListeners.size === 0 && fontListeners.size === 0) return;
    attach();
  }

  function detachObserver() {
    if (observer) {
      try { observer.disconnect(); } catch {}
      observer = null;
    }
    rootObserved = false;
    bodyObserved = false;
    if (waitingDomReady && typeof document !== 'undefined' && document.removeEventListener) {
      try { document.removeEventListener('DOMContentLoaded', onDomReady); } catch {}
      waitingDomReady = false;
    }
  }

  function attach() {
    if (typeof MutationObserver !== 'function' || typeof document === 'undefined') return;
    if (!observer) {
      observer = new MutationObserver(handleMutations);
      lastThemeSig = readThemeSig();
      lastFontSig = readFontSig();
    }
    const root = document.documentElement;
    const body = document.body;
    if (root && !rootObserved) {
      try {
        observer.observe(root, { attributes: true, attributeFilter: ['class', 'style'] });
        rootObserved = true;
      } catch {}
    }
    if (body && !bodyObserved) {
      try {
        observer.observe(body, { attributes: true, attributeFilter: ['class', 'style', 'data-style-level'] });
        bodyObserved = true;
        lastThemeSig = readThemeSig();
      } catch {}
    }
    if (!body && !waitingDomReady && document.addEventListener) {
      waitingDomReady = true;
      document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
    }
  }

  function onThemeChange(cb) {
    if (typeof cb !== 'function') return () => {};
    attach();
    themeListeners.add(cb);
    return () => {
      themeListeners.delete(cb);
      if (themeListeners.size === 0 && fontListeners.size === 0) {
        clearScheduled();
        pendingTheme = false;
        pendingFont = false;
        detachObserver();
      }
    };
  }

  function onFontChange(cb) {
    if (typeof cb !== 'function') return () => {};
    attach();
    fontListeners.add(cb);
    return () => {
      fontListeners.delete(cb);
      if (themeListeners.size === 0 && fontListeners.size === 0) {
        clearScheduled();
        pendingTheme = false;
        pendingFont = false;
        detachObserver();
      }
    };
  }

  function notifyTheme() {
    lastThemeSig = readThemeSig();
    if (themeListeners.size === 0) return;
    pendingTheme = true;
    scheduleFlush();
  }

  function notifyFont() {
    lastFontSig = readFontSig();
    if (fontListeners.size === 0) return;
    pendingFont = true;
    scheduleFlush();
  }

  function dispose() {
    clearScheduled();
    pendingTheme = false;
    pendingFont = false;
    themeListeners.clear();
    fontListeners.clear();
    detachObserver();
    lastThemeSig = '';
    lastFontSig = '';
  }

  window.ThemeBus = {
    onThemeChange,
    onFontChange,
    notifyTheme,
    notifyFont,
    dispose,
  };
})();
