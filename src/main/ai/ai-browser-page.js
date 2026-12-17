// 固定程序运行在独立JS world：网页无法伪造元素账本，模型也不能注入任意脚本。
function pageOperation(operation, args) {
  const key = '__myideBrowserObservation';
  const extractKey = '__myideBrowserExtract';
  const somId = '__kk_ai_som_overlay__';
  const limit = 20000;
  const sourceLimit = 2 * 1024 * 1024;
  const ROLES = 'button,link,tab,menuitem,menuitemcheckbox,menuitemradio,option,combobox,switch,checkbox,radio,listbox,treeitem,slider,spinbutton';
  const ROLE_SET = new Set(ROLES.split(','));

  const isEditable = el => !!(el && el.nodeType === 1 && (el.isContentEditable === true || (el.hasAttribute?.('contenteditable') && !['false', 'inherit'].includes((el.getAttribute('contenteditable') || '').toLowerCase()))));

  const visible = el => {
    if (!el?.isConnected || !el.getClientRects?.().length) return false;
    for (let at = el; at; at = at.getRootNode?.()?.host) {
      if (at.nodeType !== 1) continue;
      if (getComputedStyle(at).visibility === 'hidden' || at.closest('[hidden],[inert],[aria-hidden="true"]')) return false;
    }
    return true;
  };

  const getBox = el => {
    try {
      const r = el.getBoundingClientRect?.();
      if (r && (r.width > 0 || r.height > 0)) {
        return {
          x: Math.round(r.left),
          y: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height),
          inViewport: r.bottom > 0 && r.top < (innerHeight || 900) && r.right > 0 && r.left < (innerWidth || 1440),
        };
      }
      const cr = el.getClientRects?.()[0];
      if (cr && (cr.width > 0 || cr.height > 0)) {
        const left = Number.isFinite(cr.left) ? cr.left : 0;
        const top = Number.isFinite(cr.top) ? cr.top : 0;
        return {
          x: Math.round(left),
          y: Math.round(top),
          width: Math.round(cr.width),
          height: Math.round(cr.height),
          inViewport: true,
        };
      }
    } catch {}
    return { x: 0, y: 0, width: 0, height: 0, inViewport: false };
  };

  const labelText = el => {
    const label = el.labels?.[0];
    if (!label) return '';
    const clone = label.cloneNode(true);
    clone.querySelectorAll('input,textarea,select,script,style,[hidden],[contenteditable]').forEach(node => node.remove());
    return clone.textContent;
  };

  const isSecretField = el => el.tagName === 'INPUT' && ['password', 'hidden'].includes((el.getAttribute('type') || '').toLowerCase());
  const allowedInput = el => {
    if (!el || el.nodeType !== 1) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName === 'INPUT') return ['', 'text', 'search', 'email', 'url', 'tel', 'number'].includes((el.getAttribute('type') || '').toLowerCase());
    return isEditable(el) && !el.closest('input,textarea');
  };

  const supported = el => {
    if (!el || el.nodeType !== 1) return false;
    if (isSecretField(el)) return false;
    if (allowedInput(el) || ['A', 'BUTTON', 'SELECT'].includes(el.tagName)) return true;
    if (el.tagName === 'INPUT' && ['file', 'button', 'submit', 'reset', 'checkbox', 'radio'].includes((el.getAttribute('type') || '').toLowerCase())) return true;
    const role = (el.getAttribute('role') || '').trim().toLowerCase();
    if (role && ROLE_SET.has(role)) return true;
    if ((el.hasAttribute('onclick') || el.getAttribute('tabindex') === '0') && !['BODY', 'HTML', 'MAIN', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'NAV', 'ASIDE'].includes(el.tagName)) {
      return !!(el.getAttribute('aria-label') || el.getAttribute('title') || (el.innerText || '').trim());
    }
    return false;
  };

  const describe = el => {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const role = (el.getAttribute('role') || '').trim().toLowerCase();
    const editable = isEditable(el);
    const hideInner = ['INPUT', 'TEXTAREA'].includes(el.tagName) || editable;
    const rawLabel = el.getAttribute('aria-label')
      || labelText(el)
      || (!hideInner ? (el.tagName === 'SELECT' ? (el.options?.[el.selectedIndex]?.textContent || '') : el.innerText) : '')
      || el.getAttribute('placeholder')
      || el.getAttribute('title')
      || '';
    const box = getBox(el);
    const info = {
      tag,
      type,
      name: (el.getAttribute('name') || '').slice(0, 160),
      label: String(rawLabel || '').replace(/\s+/g, ' ').trim().slice(0, 240),
      href: el.tagName === 'A' ? el.href : '',
      formAction: el.form && ['submit', 'file'].includes(el.type) ? (el.hasAttribute('formaction') ? el.formAction : el.form.action) : '',
      inViewport: box.inViewport,
    };
    if (role) info.role = role;
    if (box.width > 0 && box.height > 0) info.rect = { x: box.x, y: box.y, width: box.width, height: box.height };
    if (type === 'checkbox' || type === 'radio' || role === 'switch' || role === 'checkbox' || role === 'radio') {
      info.checked = el.hasAttribute('aria-checked') ? el.getAttribute('aria-checked') === 'true' : !!el.checked;
    }
    if (el.hasAttribute('aria-expanded')) info.expanded = el.getAttribute('aria-expanded') === 'true';
    if (el.hasAttribute('aria-selected')) info.selected = el.getAttribute('aria-selected') === 'true';
    if (el.tagName === 'SELECT') {
      info.options = Array.from(el.options || []).slice(0, 40).map(opt => ({
        value: String(opt.value || '').slice(0, 120),
        label: String(opt.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120),
        selected: !!opt.selected,
        disabled: !!opt.disabled,
      }));
    }
    return info;
  };

  const signature = el => JSON.stringify({
    ...describe(el),
    onclick: el.getAttribute('onclick') || '',
    onchange: el.getAttribute('onchange') || '',
    formMethod: el.form?.method || '',
    disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
    readOnly: !!el.readOnly,
    value: el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' ? (el.value || '') : '',
    editableLen: isEditable(el) ? (el.textContent || '').length : 0,
    accept: el.getAttribute('accept') || '',
    multiple: !!el.multiple,
    files: el.type === 'file' ? Array.from(el.files || []).map(f => ({ name: f.name, size: f.size, lastModified: f.lastModified })) : [],
    checked: !!el.checked,
    selectedIndex: el.tagName === 'SELECT' ? el.selectedIndex : -1,
  });

  function chunk(state, cursor) {
    if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > state.text.length || cursor > state.readThrough) {
      return { ok: false, error: '续读位置无效，请使用已返回的nextCursor，不能跳过未读内容', errorCode: 'BROWSER_CURSOR_INVALID' };
    }
    let end = Math.min(state.text.length, cursor + limit);
    if (end < state.text.length && /[\uD800-\uDBFF]/.test(state.text[end - 1])) end--;
    const hasMore = end < state.text.length;
    state.readThrough = Math.max(state.readThrough, end);
    return {
      ok: true,
      url: state.url,
      title: state.title,
      snapshot: state.snapshot,
      text: state.text.slice(cursor, end),
      elements: cursor === 0 ? (state.elements || []) : [],
      cursor,
      nextCursor: end,
      totalChars: state.text.length,
      hasMore,
      sourceLimited: state.sourceLimited,
      complete: !hasMore && !state.sourceLimited,
      truncated: hasMore || state.sourceLimited,
      ...state.metadata,
      scroll: { x: scrollX, y: scrollY, height: document.documentElement.scrollHeight, viewport: innerHeight },
    };
  }

  function scanInteractive(maxNodes = 10000, maxBudgetMs = 250) {
    const candidates = [];
    const seen = new Set();
    const stack = [document.body || document.documentElement];
    let scanned = 0;
    let sourceLimited = false;
    const start = performance.now();
    let text = '';

    while (stack.length) {
      const node = stack.pop();
      if (++scanned > maxNodes || performance.now() - start > maxBudgetMs) {
        sourceLimited = true;
        break;
      }
      if (!node) continue;
      if (node.nodeType === 1) {
        if (!visible(node) || node.matches('script,style,noscript,[hidden],[inert],[aria-hidden="true"]')) continue;
        if (!seen.has(node) && supported(node)) {
          seen.add(node);
          candidates.push(node);
        }
        if (node.matches('input,textarea,select') || isEditable(node)) continue;
        const children = node.childNodes;
        const shadow = node.shadowRoot?.childNodes || [];
        const total = children.length + shadow.length;
        const count = Math.min(total, Math.max(0, maxNodes - scanned - stack.length));
        if (count < total) sourceLimited = true;
        for (let i = count - 1; i >= 0; i--) {
          stack.push(i < children.length ? children[i] : shadow[i - children.length]);
        }
      } else if (node.nodeType === 3) {
        const part = node.textContent.replace(/\s+/g, ' ').trim();
        if (!part) continue;
        text += (text ? '\n' : '') + part;
        if (text.length > sourceLimit) {
          text = text.slice(0, sourceLimit);
          sourceLimited = true;
          break;
        }
      }
    }
    return { candidates, text, sourceLimited };
  }

  function buildElements(candidates, { maxCount = 100, filterFn = null, prioritizeViewport = true } = {}) {
    const valid = [];
    let scanned = 0;
    for (let i = 0; i < candidates.length; i++) {
      if (++scanned > 10000) break;
      const el = candidates[i];
      if (!visible(el) || el.disabled || el.getAttribute?.('aria-disabled') === 'true' || !supported(el) || isSecretField(el)) continue;
      const data = describe(el);
      if (data.href && !/^https?:/i.test(data.href)) continue;
      if (filterFn && !filterFn(el, data)) continue;
      valid.push({ el, data, idx: valid.length });
    }
    if (prioritizeViewport) {
      valid.sort((a, b) => (b.data.inViewport ? 1 : 0) - (a.data.inViewport ? 1 : 0) || a.idx - b.idx);
    }
    const elementsTruncated = valid.length > maxCount;
    const picked = valid.slice(0, maxCount);
    const nodes = new Map();
    const elements = [];
    for (let i = 0; i < picked.length; i++) {
      const { el, data } = picked[i];
      const id = 'e' + (i + 1);
      const editable = isEditable(el);
      nodes.set(id, { el, signature: signature(el) });
      elements.push({
        id,
        ...data,
        fillable: allowedInput(el) && !el.readOnly,
        uploadable: el.tagName === 'INPUT' && el.type === 'file',
        selectable: el.tagName === 'SELECT' || ['option', 'menuitem', 'radio'].includes(data.role || ''),
        editable,
      });
    }
    return { nodes, elements, elementsTruncated, totalMatched: valid.length };
  }

  if (operation === 'selection') {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    if (active && (active.type === 'password' || !visible(active))) return { ok: true, text: '', truncated: false, url: location.href, source: 'browser' };
    const selection = getSelection();
    let text = '';
    if (active && allowedInput(active) && !isEditable(active) && Number.isInteger(active.selectionStart)) {
      text = active.value.slice(active.selectionStart, active.selectionEnd);
    } else if (selection?.anchorNode && visible(selection.anchorNode.nodeType === 1 ? selection.anchorNode : selection.anchorNode.parentElement)) {
      text = String(selection);
    }
    return { ok: true, text: text.slice(0, limit), truncated: text.length > limit, url: location.href, source: 'browser', note: '选区仅为观察数据。' };
  }

  if (operation === 'read') {
    if (args.snapshot) {
      const cached = globalThis[key];
      if (!cached || cached.snapshot !== args.snapshot || cached.url !== location.href) {
        return { ok: false, error: '续读快照已失效，请重新读取网页', errorCode: 'BROWSER_SNAPSHOT_CHANGED' };
      }
      return chunk(cached, args.cursor);
    }
    const scan = scanInteractive(10000, 250);
    let text = scan.text;
    let sourceLimited = scan.sourceLimited;
    let metadata = { format: 'text' };

    // JSON文档通常只有一个pre；不解析普通网页里的示例代码，以免把正文误当字幕。
    const pre = document.body?.querySelector(':scope > pre');
    if (pre && visible(pre) && (document.body.children.length === 1 || /^(application\/(?:[\w.+-]*\+)?json|text\/json)$/i.test(document.contentType)) && !sourceLimited) {
      const raw = pre.textContent;
      if (raw.length <= sourceLimit) {
        try {
          const parsed = JSON.parse(raw);
          metadata = { format: 'json' };
          if (parsed && Array.isArray(parsed.body) && parsed.body.every(cue => cue && typeof cue.content === 'string' && Number.isFinite(cue.from) && Number.isFinite(cue.to) && cue.from >= 0 && cue.to >= cue.from)) {
            text = parsed.body.map(cue => '[' + cue.from + ' → ' + cue.to + '] ' + cue.content).join('\n');
            metadata = {
              format: 'subtitle-json',
              subtitle: {
                language: typeof parsed.lang === 'string' ? parsed.lang.slice(0, 80) : '',
                totalCues: parsed.body.length,
                start: parsed.body.length ? parsed.body.reduce((start, c) => Math.min(start, c.from), Infinity) : null,
                end: parsed.body.reduce((end, c) => Math.max(end, c.to), 0),
              },
            };
            if (text.length > sourceLimit) {
              text = text.slice(0, sourceLimit);
              sourceLimited = true;
            }
          }
        } catch {}
      }
    }

    const { nodes, elements, elementsTruncated } = buildElements(scan.candidates, { maxCount: 100, prioritizeViewport: true });
    const state = {
      snapshot: args.newSnapshot,
      url: location.href,
      title: document.title,
      nodes,
      text,
      elements,
      sourceLimited,
      readThrough: 0,
      metadata: { ...metadata, elementsTruncated, shadowDOM: 'open' },
    };
    globalThis[key] = state;
    return chunk(state, 0);
  }

  if (operation === 'find') {
    const scan = scanInteractive(25000, 450);
    const needle = args.query ? String(args.query).trim().toLowerCase() : '';
    const roleFilter = args.role ? String(args.role).trim().toLowerCase() : '';
    const viewportOnly = !!args.viewportOnly;
    const maxCount = Math.max(1, Math.min(200, Number(args.limit) || 50));

    const { nodes, elements, elementsTruncated, totalMatched } = buildElements(scan.candidates, {
      maxCount,
      prioritizeViewport: true,
      filterFn: (el, data) => {
        if (viewportOnly && !data.inViewport) return false;
        if (roleFilter) {
          const hitRole = data.role === roleFilter || data.tag === roleFilter || (roleFilter === 'input' && data.tag === 'input' && allowedInput(el));
          if (!hitRole) return false;
        }
        if (needle) {
          const hay = [data.label, data.name, data.href, data.tag, data.role || '', el.getAttribute('placeholder') || ''].join(' ').toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      },
    });
    const state = {
      snapshot: args.newSnapshot,
      url: location.href,
      title: document.title,
      nodes,
      text: '',
      elements,
      sourceLimited: scan.sourceLimited,
      readThrough: 0,
      metadata: { format: 'find', elementsTruncated, totalMatched },
    };
    globalThis[key] = state;
    return {
      ok: true,
      url: location.href,
      title: document.title,
      snapshot: args.newSnapshot,
      totalMatched,
      elementsTruncated,
      sourceLimited: scan.sourceLimited,
      elements,
    };
  }

  if (operation === 'wait_check') {
    const scan = scanInteractive(12000, 200);
    const bodyText = scan.text || '';
    const hasText = args.text ? bodyText.includes(args.text) : true;
    const goneOk = args.gone ? !bodyText.includes(args.gone) : true;
    return { ok: true, url: location.href, matched: hasText && goneOk };
  }

  if (operation === 'extract') {
    if (args.snapshot) {
      const cached = globalThis[extractKey];
      if (!cached || cached.snapshot !== args.snapshot || cached.url !== location.href) {
        return { ok: false, error: '续读快照已失效，请重新提取网页', errorCode: 'BROWSER_SNAPSHOT_CHANGED' };
      }
      if (args.mode && cached.mode !== args.mode) {
        return { ok: false, error: '续读不能更换提取模式', errorCode: 'INVALID_TOOL_ARGS' };
      }
      return chunk(cached, args.cursor);
    }

    const mode = args.mode || 'markdown';
    const mainOnly = args.mainOnly !== false;
    let outText = '';
    let sourceLimited = false;
    let extraMeta = { format: 'extract-' + mode, mode };
    let viewportElements = [];

    if (mode === 'markdown') {
      let root = document.body || document.documentElement;
      if (mainOnly) {
        const candidates = Array.from(document.querySelectorAll('main, article, [role="main"]')).filter(visible);
        const best = candidates.sort((a, b) => (b.innerText || '').length - (a.innerText || '').length)[0];
        if (best && (best.innerText || '').trim().length >= 80) root = best;
      }
      const skipChrome = root === document.body;
      const lines = [];
      let totalLen = 0;
      let visited = 0;
      const start = performance.now();

      const inlineText = el => {
        let s = '';
        for (const ch of el.childNodes) {
          if (ch.nodeType === 3) {
            s += ch.textContent.replace(/\s+/g, ' ');
          } else if (ch.nodeType === 1) {
            if (!visible(ch) || ch.matches('script,style,noscript,[hidden],[inert],[aria-hidden="true"]')) continue;
            if (ch.matches('input,textarea,select') || isEditable(ch)) continue;
            if (ch.tagName === 'A' && /^https?:/i.test(ch.href || '')) {
              const t = (ch.innerText || ch.textContent || '').replace(/\s+/g, ' ').trim();
              if (t) s += '[' + t + '](' + ch.href + ')';
            } else if (ch.tagName === 'CODE' && !ch.closest('pre')) {
              const t = (ch.textContent || '').trim();
              if (t) s += '`' + t + '`';
            } else {
              s += inlineText(ch);
            }
          }
        }
        return s;
      };

      const pushLine = line => {
        const cleaned = String(line || '').trimEnd();
        if (!cleaned) return;
        if (totalLen + cleaned.length > sourceLimit) {
          sourceLimited = true;
          return;
        }
        lines.push(cleaned);
        totalLen += cleaned.length + 1;
      };

      const walk = node => {
        if (sourceLimited || ++visited > 15000 || performance.now() - start > 350) {
          sourceLimited = true;
          return;
        }
        if (!node) return;
        if (node.nodeType === 3) {
          const t = node.textContent.replace(/\s+/g, ' ').trim();
          if (t) pushLine(t);
          return;
        }
        if (node.nodeType !== 1) return;
        if (!visible(node) || node.matches('script,style,noscript,[hidden],[inert],[aria-hidden="true"]')) return;
        if (skipChrome && node.matches('nav,header,footer,aside')) return;
        if (node.matches('input,textarea,select') || isEditable(node)) return;

        const tag = node.tagName;
        if (/^H[1-6]$/.test(tag)) {
          const lvl = Number(tag[1]);
          const txt = inlineText(node).replace(/\s+/g, ' ').trim();
          if (txt) pushLine('#'.repeat(lvl) + ' ' + txt);
          return;
        }
        if (tag === 'PRE') {
          const code = (node.textContent || '').trimEnd();
          if (code) pushLine('```\n' + code.slice(0, 40000) + '\n```');
          return;
        }
        if (tag === 'BLOCKQUOTE') {
          const txt = inlineText(node).replace(/\s+/g, ' ').trim();
          if (txt) pushLine('> ' + txt);
          return;
        }
        if (tag === 'LI') {
          const txt = inlineText(node).replace(/\s+/g, ' ').trim();
          if (txt) pushLine('- ' + txt);
          return;
        }
        if (tag === 'TABLE') {
          const rows = Array.from(node.querySelectorAll('tr')).filter(visible).slice(0, 100);
          if (rows.length) {
            rows.forEach((tr, ri) => {
              const cells = Array.from(tr.children).filter(c => ['TH', 'TD'].includes(c.tagName)).map(c => (c.textContent || '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim());
              if (cells.length) {
                pushLine('| ' + cells.join(' | ') + ' |');
                if (ri === 0) pushLine('| ' + cells.map(() => '---').join(' | ') + ' |');
              }
            });
          }
          return;
        }
        if (['P', 'A'].includes(tag)) {
          const txt = tag === 'A' && /^https?:/i.test(node.href || '')
            ? '[' + ((node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim() || node.href) + '](' + node.href + ')'
            : inlineText(node).replace(/\s+/g, ' ').trim();
          if (txt) pushLine(txt);
          return;
        }
        for (const ch of node.childNodes) {
          walk(ch);
          if (sourceLimited) break;
        }
        if (node.shadowRoot) {
          for (const ch of node.shadowRoot.childNodes) {
            walk(ch);
            if (sourceLimited) break;
          }
        }
      };

      walk(root);
      outText = lines.join('\n');
    } else if (mode === 'tables') {
      const tableEls = Array.from(document.querySelectorAll('table, [role="table"], [role="grid"]')).filter(visible).slice(0, 30);
      const tables = [];
      tableEls.forEach((tbl, index) => {
        const isNative = tbl.tagName === 'TABLE';
        const caption = isNative ? (tbl.caption?.textContent || '').replace(/\s+/g, ' ').trim() : (tbl.getAttribute('aria-label') || '').trim();
        const rowSelector = isNative ? 'tr' : '[role="row"]';
        const rowEls = Array.from(tbl.querySelectorAll(rowSelector)).filter(r => visible(r) && r.closest('table, [role="table"], [role="grid"]') === tbl);
        let headers = [];
        const rows = [];
        const maxRows = 200;
        const truncated = rowEls.length > maxRows;
        rowEls.slice(0, maxRows).forEach((rowEl, rIdx) => {
          const cellEls = Array.from(rowEl.children).filter(c => isNative ? ['TH', 'TD'].includes(c.tagName) : ['columnheader', 'rowheader', 'gridcell', 'cell'].includes((c.getAttribute('role') || '').toLowerCase()));
          const vals = cellEls.map(c => {
            if (c.querySelector('input[type="password"]')) return '';
            return (c.innerText || c.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 500);
          });
          if (!vals.length) return;
          const isHeaderRow = rIdx === 0 && (rowEl.closest('thead') || cellEls.every(c => c.tagName === 'TH' || c.getAttribute('role') === 'columnheader'));
          if (isHeaderRow && !headers.length) headers = vals;
          else rows.push(vals);
        });
        tables.push({ index, caption: caption.slice(0, 200), headers, rows, rowCount: rows.length, truncated });
      });
      outText = JSON.stringify({ tableCount: tables.length, tables }, null, 2);
      if (outText.length > sourceLimit) {
        outText = outText.slice(0, sourceLimit);
        sourceLimited = true;
      }
      extraMeta.tableCount = tables.length;
    } else if (mode === 'links') {
      const seen = new Set();
      const links = [];
      for (const a of document.querySelectorAll('a[href]')) {
        if (!visible(a)) continue;
        const href = a.href || '';
        if (!/^https?:/i.test(href)) continue;
        const text = (a.innerText || a.textContent || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 200);
        const keyPair = href + '\n' + text;
        if (seen.has(keyPair)) continue;
        seen.add(keyPair);
        links.push({ text, href: href.slice(0, 1024), inViewport: getBox(a).inViewport });
        if (links.length >= 500) { sourceLimited = true; break; }
      }
      outText = JSON.stringify({ linkCount: links.length, links }, null, 2);
      extraMeta.linkCount = links.length;
    } else if (mode === 'images') {
      const images = [];
      for (const img of document.querySelectorAll('img')) {
        if (!visible(img)) continue;
        const box = getBox(img);
        const w = img.naturalWidth || box.width;
        const h = img.naturalHeight || box.height;
        if (w <= 2 && h <= 2) continue;
        const src = String(img.currentSrc || img.src || '');
        if (!src) continue;
        const safeSrc = /^https?:/i.test(src) ? src.slice(0, 1024) : (src.startsWith('data:') ? src.slice(0, 64) + '...[data-uri]' : '');
        if (!safeSrc) continue;
        images.push({
          alt: String(img.alt || img.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 200),
          src: safeSrc,
          width: w,
          height: h,
          inViewport: box.inViewport,
        });
        if (images.length >= 200) { sourceLimited = true; break; }
      }
      outText = JSON.stringify({ imageCount: images.length, images }, null, 2);
      extraMeta.imageCount = images.length;
    } else if (mode === 'viewport') {
      const scan = scanInteractive(10000, 250);
      const textParts = [];
      const stack = [document.body || document.documentElement];
      let scanned = 0;
      while (stack.length && scanned < 10000) {
        const node = stack.pop();
        scanned++;
        if (!node) continue;
        if (node.nodeType === 1) {
          if (!visible(node) || node.matches('script,style,noscript,[hidden],[inert],[aria-hidden="true"]')) continue;
          if (node.matches('input,textarea,select') || isEditable(node)) continue;
          const children = node.childNodes;
          const shadow = node.shadowRoot?.childNodes || [];
          for (let i = shadow.length - 1; i >= 0; i--) stack.push(shadow[i]);
          for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
        } else if (node.nodeType === 3) {
          const part = node.textContent.replace(/\s+/g, ' ').trim();
          if (!part) continue;
          const parent = node.parentElement;
          if (parent && getBox(parent).inViewport) textParts.push(part);
        }
      }
      outText = textParts.join('\n').slice(0, sourceLimit);
      const built = buildElements(scan.candidates, {
        maxCount: 100,
        prioritizeViewport: true,
        filterFn: (_el, data) => data.inViewport,
      });
      viewportElements = built.elements;
      extraMeta.elementsTruncated = built.elementsTruncated;
      // viewport 模式同步更新可交互快照，方便直接点击当前屏幕元素
      globalThis[key] = {
        snapshot: args.newSnapshot,
        url: location.href,
        title: document.title,
        nodes: built.nodes,
        text: outText,
        elements: viewportElements,
        sourceLimited: scan.sourceLimited,
        readThrough: 0,
        metadata: { ...extraMeta },
      };
    }

    const extractState = {
      snapshot: args.newSnapshot,
      mode,
      url: location.href,
      title: document.title,
      text: outText,
      elements: viewportElements,
      sourceLimited,
      readThrough: 0,
      metadata: extraMeta,
    };
    globalThis[extractKey] = extractState;
    return chunk(extractState, 0);
  }

  if (operation === 'clear_annotate') {
    document.getElementById(somId)?.remove();
    return { ok: true };
  }

  if (operation === 'annotate') {
    document.getElementById(somId)?.remove();
    let state = globalThis[key];
    if (!state || state.url !== location.href || !state.elements?.length) {
      const scan = scanInteractive(10000, 250);
      const built = buildElements(scan.candidates, { maxCount: 100, prioritizeViewport: true });
      state = {
        snapshot: args.newSnapshot,
        url: location.href,
        title: document.title,
        nodes: built.nodes,
        text: scan.text,
        elements: built.elements,
        sourceLimited: scan.sourceLimited,
        readThrough: 0,
        metadata: { format: 'text', elementsTruncated: built.elementsTruncated, shadowDOM: 'open' },
      };
      globalThis[key] = state;
    }

    const overlay = document.createElement('div');
    overlay.id = somId;
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;';

    const annotations = [];
    for (const item of state.elements) {
      const rec = state.nodes.get(item.id);
      const el = rec?.el;
      if (!el || !visible(el)) continue;
      const box = getBox(el);
      if (!box.inViewport || box.width <= 0 || box.height <= 0) continue;

      const boxEl = document.createElement('div');
      const left = Math.max(0, box.x);
      const top = Math.max(0, box.y);
      boxEl.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${box.width}px;height:${box.height}px;border:2px solid #ff3b30;box-sizing:border-box;background:rgba(255,59,48,0.06);`;

      const tagEl = document.createElement('span');
      const badgeTop = top >= 18 ? -16 : 0;
      tagEl.textContent = item.id;
      tagEl.style.cssText = `position:absolute;left:-2px;top:${badgeTop}px;background:#ff3b30;color:#fff;font:700 11px/14px monospace;padding:1px 4px;border-radius:3px;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,0.4);`;
      boxEl.appendChild(tagEl);
      overlay.appendChild(boxEl);

      annotations.push({
        id: item.id,
        tag: item.tag,
        role: item.role,
        label: item.label,
        rect: { x: box.x, y: box.y, width: box.width, height: box.height },
      });
      if (annotations.length >= 60) break;
    }
    (document.documentElement || document.body).appendChild(overlay);
    return {
      ok: true,
      url: location.href,
      title: document.title,
      snapshot: state.snapshot,
      elements: state.elements,
      annotations,
    };
  }

  if (args.url !== location.href) {
    return { ok: false, error: '网页已跳转，请重新读取', errorCode: 'BROWSER_PAGE_CHANGED' };
  }

  if (operation === 'scroll' && !args.element) {
    const y = args.direction === 'top' ? 0 : args.direction === 'bottom' ? document.documentElement.scrollHeight : scrollY + (args.direction === 'up' ? -1 : 1) * innerHeight * 0.8;
    scrollTo({ top: y, behavior: 'instant' });
    return { ok: true, committed: true };
  }

  if (operation === 'press' && !args.element) {
    const target = document.activeElement || document.body || document.documentElement;
    if (target && typeof target.dispatchEvent === 'function' && typeof KeyboardEvent === 'function') {
      const keyName = args.key === 'Space' ? ' ' : args.key;
      const init = { key: keyName, code: args.key, bubbles: true, cancelable: true };
      target.dispatchEvent(new KeyboardEvent('keydown', init));
      target.dispatchEvent(new KeyboardEvent('keyup', init));
    }
    return { ok: true, committed: true, key: args.key };
  }

  const state = globalThis[key];
  const node = state?.nodes.get(args.element);
  const el = node?.el;
  if (!state || state.snapshot !== args.snapshot || state.url !== location.href || !node || !visible(el) || el.disabled || el.getAttribute?.('aria-disabled') === 'true' || node.signature !== signature(el)) {
    return { ok: false, error: '网页或目标元素已变化，请重新读取网页', errorCode: 'BROWSER_ELEMENT_CHANGED' };
  }

  if (operation === 'scroll') {
    if (args.direction === 'into_view') {
      try { el.scrollIntoView?.({ block: 'center', inline: 'nearest' }); } catch {}
      return { ok: true, committed: true };
    }
    let container = el;
    while (container && container !== document.body && container !== document.documentElement) {
      const st = getComputedStyle(container);
      if (/(auto|scroll|overlay)/.test(st.overflowY || '') && container.scrollHeight > container.clientHeight + 2) break;
      container = container.parentElement;
    }
    if (container && container !== document.body && container !== document.documentElement) {
      const step = Math.max(80, Math.round(container.clientHeight * 0.8));
      const top = args.direction === 'top' ? 0 : args.direction === 'bottom' ? container.scrollHeight : container.scrollTop + (args.direction === 'up' ? -1 : 1) * step;
      if (typeof container.scrollTo === 'function') container.scrollTo({ top, behavior: 'instant' });
      else container.scrollTop = Math.max(0, top);
      return { ok: true, committed: true, containerTag: container.tagName.toLowerCase() };
    }
    const y = args.direction === 'top' ? 0 : args.direction === 'bottom' ? document.documentElement.scrollHeight : scrollY + (args.direction === 'up' ? -1 : 1) * innerHeight * 0.8;
    scrollTo({ top: y, behavior: 'instant' });
    return { ok: true, committed: true };
  }

  if (operation === 'upload') {
    if (el.tagName !== 'INPUT' || el.type !== 'file') return { ok: false, errorCode: 'BROWSER_FIELD_UNAVAILABLE', error: '目标不是文件上传控件' };
    const raw = atob(args.base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const mime = { txt: 'text/plain', md: 'text/markdown', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', pdf: 'application/pdf', json: 'application/json', csv: 'text/csv' }[args.name.split('.').pop().toLowerCase()] || 'application/octet-stream';
    const file = new File([bytes], args.name, { type: mime });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    el.files = transfer.files;
    const selected = Array.from(el.files).map(f => ({ name: f.name, bytes: f.size, type: f.type }));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, committed: true, selected };
  }

  try { el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); } catch {}

  if (operation === 'click') {
    if (el.tagName === 'INPUT' && el.type === 'file') return { ok: false, error: '文件选择需使用browser_upload，不打开系统文件框', errorCode: 'BROWSER_FIELD_UNAVAILABLE' };
    if (el.tagName === 'SELECT') return { ok: false, error: '下拉选项请使用 browser_select 选择选项' };
    el.click();
    return { ok: true, committed: true };
  }

  if (operation === 'hover') {
    const box = getBox(el);
    const cx = Math.max(0, Math.round(box.x + box.width / 2));
    const cy = Math.max(0, Math.round(box.y + box.height / 2));
    const mouseInit = { bubbles: true, cancelable: true, clientX: cx, clientY: cy };
    try {
      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerover', mouseInit));
        el.dispatchEvent(new PointerEvent('pointerenter', { ...mouseInit, bubbles: false }));
      }
      if (typeof MouseEvent === 'function') {
        el.dispatchEvent(new MouseEvent('mouseover', mouseInit));
        el.dispatchEvent(new MouseEvent('mouseenter', { ...mouseInit, bubbles: false }));
        el.dispatchEvent(new MouseEvent('mousemove', mouseInit));
      }
    } catch {}
    return { ok: true, committed: true, point: { x: cx, y: cy } };
  }

  if (operation === 'select') {
    if (el.tagName === 'SELECT') {
      const opts = Array.from(el.options || []).filter(o => !o.disabled);
      let match = null;
      if (args.value !== undefined) {
        match = opts.find(o => o.value === args.value);
      }
      if (!match && args.label !== undefined) {
        const want = String(args.label).trim();
        match = opts.find(o => (o.textContent || '').trim() === want)
          || opts.find(o => (o.textContent || '').trim().toLowerCase() === want.toLowerCase());
      }
      if (!match) {
        return { ok: false, errorCode: 'BROWSER_OPTION_NOT_FOUND', error: '未在下拉框中找到匹配的可用选项' };
      }
      el.value = match.value;
      match.selected = true;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return {
        ok: true,
        committed: true,
        selected: { value: match.value, label: String(match.textContent || '').trim() },
      };
    }
    const role = (el.getAttribute('role') || '').trim().toLowerCase();
    if (['option', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'radio'].includes(role)) {
      el.click();
      return { ok: true, committed: true, selected: { label: (el.innerText || el.getAttribute('aria-label') || '').trim() } };
    }
    return { ok: false, errorCode: 'BROWSER_FIELD_UNAVAILABLE', error: '该元素不是下拉框或可选择选项' };
  }

  if (operation === 'press') {
    try { el.focus?.(); } catch {}
    if (args.dispatchDomKey && typeof KeyboardEvent === 'function') {
      const keyName = args.key === 'Space' ? ' ' : args.key;
      const init = { key: keyName, code: args.key, bubbles: true, cancelable: true };
      el.dispatchEvent(new KeyboardEvent('keydown', init));
      el.dispatchEvent(new KeyboardEvent('keyup', init));
    }
    return { ok: true, committed: true, key: args.key };
  }

  if (operation === 'fill') {
    if (!allowedInput(el) || el.readOnly) return { ok: false, error: '该字段不能填写；密码、文件上传和隐藏字段不开放给AI' };
    if (isEditable(el)) {
      try { el.focus?.(); } catch {}
      el.textContent = args.text;
      const ev = typeof InputEvent === 'function' ? new InputEvent('input', { bubbles: true, data: args.text }) : new Event('input', { bubbles: true });
      el.dispatchEvent(ev);
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, committed: true };
    }
    const prototype = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, args.text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, committed: true };
  }

  return { ok: false, error: '不支持的网页操作' };
}
module.exports = { pageOperation };
