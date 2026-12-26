// renderer/themes/theme-fx.js —— L3 沉浸态专属微特效注册引擎（零泄漏、不干扰正文输入）
const ThemeFX = (() => {
  const registry = new Map(); // styleClass -> { mount, unmount }
  const mounted = new Map();  // styleClass -> { ctx, teardown }

  function prefersReducedMotion() {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch {
      return false;
    }
  }

  function isActive(styleClass) {
    if (!styleClass || typeof styleClass !== 'string') return false;
    if (typeof document === 'undefined' || !document || !document.body) return false;
    const body = document.body;
    if (!body.classList.contains(styleClass)) return false;
    if (!body.classList.contains('style-level-l3')) return false;
    if (body.classList.contains('motion-reduced') || body.classList.contains('motion-off')) return false;
    if (prefersReducedMotion()) return false;
    return true;
  }

  function isInsideEditor(el) {
    if (!el || el.nodeType !== 1) return false;
    try {
      if (el.isContentEditable) return true;
      return !!el.closest('.cm-editor, .cm-content, .cm-scroller, #viewer .md-view, textarea, input[type="text"], input[type="search"], input[type="password"], input[type="number"], [contenteditable="true"]');
    } catch {
      return false;
    }
  }

  function createContext(styleClass) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const listeners = [];
    const timeouts = new Set();
    const intervals = new Set();
    const rafs = new Set();
    const containers = new Set();
    const cleanups = [];
    let disposed = false;

    const ctx = {
      styleClass,
      signal: controller ? controller.signal : undefined,
      isDisposed: () => disposed,
      isInsideEditor,
      on(target, type, fn, options) {
        if (disposed || !target || typeof target.addEventListener !== 'function') return () => {};
        target.addEventListener(type, fn, options);
        const entry = { target, type, fn, options };
        listeners.push(entry);
        return () => {
          try { target.removeEventListener(type, fn, options); } catch {}
        };
      },
      setTimeout(fn, ms) {
        if (disposed) return 0;
        const id = window.setTimeout(() => {
          timeouts.delete(id);
          if (!disposed) fn();
        }, ms);
        timeouts.add(id);
        return id;
      },
      setInterval(fn, ms) {
        if (disposed) return 0;
        const id = window.setInterval(() => {
          if (!disposed && !document.hidden) fn();
        }, ms);
        intervals.add(id);
        return id;
      },
      raf(fn) {
        if (disposed || typeof requestAnimationFrame !== 'function') return 0;
        const id = requestAnimationFrame((ts) => {
          rafs.delete(id);
          if (!disposed && !document.hidden) fn(ts);
        });
        rafs.add(id);
        return id;
      },
      spawnOverlayContainer(idSuffix = '') {
        if (disposed || !document.body) return null;
        const el = document.createElement('div');
        el.className = 'theme-fx-overlay' + (idSuffix ? ' theme-fx-' + idSuffix : '');
        el.dataset.themeFxOverlay = styleClass;
        el.setAttribute('aria-hidden', 'true');
        el.style.pointerEvents = 'none';
        el.style.position = 'fixed';
        el.style.inset = '0';
        el.style.zIndex = '9999';
        el.style.overflow = 'hidden';
        document.body.appendChild(el);
        containers.add(el);
        return el;
      },
      addCleanup(fn) {
        if (typeof fn === 'function') cleanups.push(fn);
      },
    };

    function teardown() {
      if (disposed) return;
      disposed = true;
      if (controller) {
        try { controller.abort(); } catch {}
      }
      for (const { target, type, fn, options } of listeners.splice(0)) {
        try { target.removeEventListener(type, fn, options); } catch {}
      }
      for (const id of timeouts) {
        try { clearTimeout(id); } catch {}
      }
      timeouts.clear();
      for (const id of intervals) {
        try { clearInterval(id); } catch {}
      }
      intervals.clear();
      for (const id of rafs) {
        try { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id); } catch {}
      }
      rafs.clear();
      for (const fn of cleanups.splice(0)) {
        try { fn(); } catch {}
      }
      for (const el of containers) {
        try { el.remove(); } catch {}
      }
      containers.clear();
    }

    return { ctx, teardown };
  }

  function unmountOne(styleClass) {
    const state = mounted.get(styleClass);
    if (!state) return;
    mounted.delete(styleClass);
    const handler = registry.get(styleClass);
    if (handler && typeof handler.unmount === 'function') {
      try { handler.unmount(state.ctx); } catch {}
    }
    state.teardown();
  }

  function mountOne(styleClass) {
    if (mounted.has(styleClass)) return;
    const handler = registry.get(styleClass);
    if (!handler || typeof handler.mount !== 'function') return;
    const state = createContext(styleClass);
    mounted.set(styleClass, state);
    try {
      handler.mount(state.ctx);
    } catch (err) {
      unmountOne(styleClass);
      throw err;
    }
  }

  let lastSyncKey = '';
  function computeSyncKey() {
    if (typeof document === 'undefined' || !document || !document.body) return '';
    return `${document.body.className}|${prefersReducedMotion() ? 1 : 0}|${registry.size}`;
  }

  function sync(force = false) {
    if (typeof document === 'undefined' || !document || !document.body) return;
    const key = computeSyncKey();
    if (!force && key === lastSyncKey) return;
    lastSyncKey = key;
    for (const styleClass of [...mounted.keys()]) {
      if (!isActive(styleClass)) unmountOne(styleClass);
    }
    for (const styleClass of registry.keys()) {
      if (isActive(styleClass) && !mounted.has(styleClass)) {
        try { mountOne(styleClass); } catch {}
      }
    }
  }

  function register(styleClass, handler) {
    if (!styleClass || !handler || typeof handler.mount !== 'function') return () => {};
    if (mounted.has(styleClass)) unmountOne(styleClass);
    registry.set(styleClass, {
      mount: handler.mount,
      unmount: typeof handler.unmount === 'function' ? handler.unmount : null,
    });
    sync(true);
    return () => unregister(styleClass);
  }

  function unregister(styleClass) {
    unmountOne(styleClass);
    registry.delete(styleClass);
  }

  function mountedStyles() {
    return [...mounted.keys()];
  }

  function bindEvents() {
    const onStateEvent = () => sync(false);
    window.addEventListener('myide:theme-change', onStateEvent);
    window.addEventListener('myide:style-level-change', onStateEvent);
    window.addEventListener('myide:motion-change', onStateEvent);
    try {
      window.Theme?.onChange?.(onStateEvent);
    } catch {}
    try {
      const mq = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
      if (mq && typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', onStateEvent);
      }
    } catch {}
    if (typeof MutationObserver === 'function' && document.body) {
      const obs = new MutationObserver(() => {
        if (typeof document === 'undefined' || !document || !document.body) return;
        sync(false);
      });
      obs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
  }

  bindEvents();

  return {
    isActive,
    isInsideEditor,
    register,
    unregister,
    sync: () => sync(true),
    mountedStyles,
  };
})();

window.ThemeFX = ThemeFX;
