// Office 与流程图库合计约 6MB；空白启动页无需解析这些库，首次预览时再加载。
window.VendorLoader = (() => {
  const sources = {
    mermaid: ['vendor/mermaid.min.js', 'mermaid'],
    mermaidElk: ['vendor/mermaid-layout-elk.min.js', 'mermaidLayoutElk'],
    docx: ['vendor/docx-preview.min.js', 'docxPreview'],
    xlsx: ['vendor/xlsx.min.js', 'XLSX'],
    pptx: ['vendor/pptx-preview.min.js', 'pptxPreview'],
    pdfjs: ['vendor/pdf.min.js', 'pdfjsLib'],
    hljs: ['vendor/highlight.min.js', 'hljs'],
  };
  const groups = {
    drawio: {
      css: [],
      js: [
        'drawio-canvas-document.js',
        'drawio-canvas-menu.js',
        'drawio-color-picker.js',
        'drawio-canvas-assets.js',
        'drawio-canvas.js',
        'drawio-editor.js',
      ],
    },
    pdfReader: {
      css: ['pdf-reader.css'],
      cssBefore: { 'pdf-reader.css': 'reader-plus.css' },
      js: ['pdf-reader.js'],
    },
    xterm: {
      css: ['../node_modules/@xterm/xterm/css/xterm.css'],
      js: [
        '../node_modules/@xterm/xterm/lib/xterm.js',
        '../node_modules/@xterm/addon-fit/lib/addon-fit.js',
      ],
    },
  };
  const pending = new Map();
  const pendingCss = new Map();
  const loadedCss = new Set();
  const pendingScripts = new Map();
  const loadedScripts = new Set();
  const pendingGroups = new Map();

  function matchesAssetUrl(attr, prop, target) {
    if (!attr) return false;
    if (attr === target || prop === target) return true;
    try {
      return new URL(target, document.baseURI).href === prop;
    } catch {
      return false;
    }
  }

  function loadCss(href, options) {
    if (typeof href !== 'string' || !href) return Promise.reject(Error('无效样式路径：' + href));
    if (loadedCss.has(href)) return Promise.resolve(href);
    const existing = [...document.querySelectorAll('link[rel="stylesheet"]')].find(el =>
      matchesAssetUrl(el.getAttribute('href'), el.href, href));
    if (existing && !pendingCss.has(href)) {
      loadedCss.add(href);
      return Promise.resolve(href);
    }
    if (pendingCss.has(href)) return pendingCss.get(href);
    const promise = new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      const finish = error => {
        clearTimeout(timer);
        link.onload = link.onerror = null;
        if (error) {
          link.remove();
          pendingCss.delete(href);
          reject(error);
        } else {
          link.dataset.vendorLoaded = '1';
          loadedCss.add(href);
          pendingCss.delete(href);
          resolve(href);
        }
      };
      const timer = setTimeout(() => finish(Error('样式加载超时：' + href)), 30000);
      link.onload = () => finish(null);
      link.onerror = () => finish(Error('样式加载失败：' + href));
      const beforeHref = options && typeof options.before === 'string' ? options.before : '';
      const anchor = beforeHref
        ? [...document.querySelectorAll('link[rel="stylesheet"]')].find(el =>
            matchesAssetUrl(el.getAttribute('href'), el.href, beforeHref))
        : null;
      if (anchor && anchor.parentNode === document.head) {
        document.head.insertBefore(link, anchor);
      } else {
        document.head.appendChild(link);
      }
    });
    pendingCss.set(href, promise);
    return promise;
  }

  function loadScript(src) {
    if (typeof src !== 'string' || !src) return Promise.reject(Error('无效脚本路径：' + src));
    if (loadedScripts.has(src)) return Promise.resolve(src);
    const existing = [...document.querySelectorAll('script[src]')].find(el =>
      matchesAssetUrl(el.getAttribute('src'), el.src, src));
    if (existing && (existing.dataset.vendorLoaded === '1' || !pendingScripts.has(src))) {
      loadedScripts.add(src);
      return Promise.resolve(src);
    }
    if (pendingScripts.has(src)) return pendingScripts.get(src);
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = false;
      const finish = error => {
        clearTimeout(timer);
        script.onload = script.onerror = null;
        if (error) {
          script.remove();
          pendingScripts.delete(src);
          reject(error);
        } else {
          script.dataset.vendorLoaded = '1';
          loadedScripts.add(src);
          pendingScripts.delete(src);
          resolve(src);
        }
      };
      const timer = setTimeout(() => finish(Error('脚本加载超时：' + src)), 30000);
      script.onload = () => finish(null);
      script.onerror = () => finish(Error('脚本加载失败：' + src));
      document.head.appendChild(script);
    });
    pendingScripts.set(src, promise);
    return promise;
  }

  function loadGroup(name) {
    if (!Object.hasOwn(groups, name)) return Promise.reject(Error('未知资源组：' + name));
    if (pendingGroups.has(name)) return pendingGroups.get(name);
    const group = groups[name];
    const cssBefore = group.cssBefore || {};
    const cssTask = Promise.all((group.css || []).map(href => loadCss(href, cssBefore[href] ? { before: cssBefore[href] } : undefined)));
    let jsTask = Promise.resolve();
    for (const src of (group.js || [])) {
      jsTask = jsTask.then(() => loadScript(src));
    }
    const promise = Promise.all([cssTask, jsTask]).then(() => name, error => {
      pendingGroups.delete(name);
      throw error;
    });
    pendingGroups.set(name, promise);
    return promise;
  }

  function prefetchIdle(names) {
    const list = (Array.isArray(names) ? names : [names]).filter(name => Object.hasOwn(groups, name));
    if (!list.length) return;
    const run = () => {
      for (const name of list) {
        try {
          Promise.resolve(loadGroup(name)).catch(() => {});
        } catch {}
      }
    };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 2500 });
    } else {
      setTimeout(run, 1500);
    }
  }

  function load(name) {
    if (!Object.hasOwn(sources, name)) return Promise.reject(Error('未知预览库：' + name));
    const source = sources[name];
    if (window[source[1]]) return Promise.resolve(window[source[1]]);
    if (pending.has(name)) return pending.get(name);
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement('script'); script.src = source[0];
      const finish = error => {
        clearTimeout(timer); script.onload = script.onerror = null;
        if (error) { script.remove(); pending.delete(name); reject(error); }
        else resolve(window[source[1]]);
      };
      const timer = setTimeout(() => finish(Error('预览库加载超时：' + name)), 30000);
      script.onload = () => finish(window[source[1]] ? null : Error('预览库初始化失败：' + name));
      script.onerror = () => finish(Error('预览库加载失败：' + name));
      document.head.appendChild(script);
    });
    pending.set(name, promise); return promise;
  }
  return { load, loadCss, loadScript, loadGroup, prefetchIdle };
})();
