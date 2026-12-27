(function (root) {
  'use strict';

  const COPY_FEEDBACK_MS = 1200;
  const LANG_CLASS_RE = /^(?:language|lang)-([a-z0-9_+#.-]+)$/i;

  function detectLang(codeEl) {
    if (!codeEl || !codeEl.classList) return 'text';
    for (const cls of codeEl.classList) {
      const m = LANG_CLASS_RE.exec(String(cls || ''));
      if (m && m[1]) return m[1].toLowerCase();
    }
    return 'text';
  }

  // 无 <code> 时操作栏会被塞进 <pre>，直接取 pre.textContent 会把「复制 / 插入到编辑器」按钮文字一起复制出去。
  function extractCodeText(pre, codeEl) {
    if (codeEl) return String(codeEl.textContent || '');
    if (!pre) return '';
    if (!pre.querySelector || !pre.querySelector('.ai-code-acts')) return String(pre.textContent || '');
    const clone = pre.cloneNode(true);
    clone.querySelectorAll('.ai-code-acts').forEach((node) => node.remove());
    return String(clone.textContent || '');
  }

  function makeActionButton(doc, label, title, action, onClick) {
    const bt = doc.createElement('button');
    bt.type = 'button';
    bt.className = 'ai-code-act';
    if (action) bt.dataset.action = action;
    bt.textContent = label;
    bt.title = title;
    bt.onclick = (e) => {
      e.stopPropagation();
      onClick(bt);
    };
    return bt;
  }

  function buildActionBar(doc, getText, opts) {
    const copyText = typeof opts.copyText === 'function' ? opts.copyText : null;
    const toast = typeof opts.toast === 'function' ? opts.toast : null;
    const insertIntoEditor = typeof opts.insertIntoEditor === 'function' ? opts.insertIntoEditor : null;
    const bar = doc.createElement('div');
    bar.className = 'ai-code-acts';

    let copyResetTimer = 0;
    bar.appendChild(makeActionButton(doc, '复制', '复制这段内容', 'copy', async (bt) => {
      if (!copyText) {
        if (toast) toast('复制失败', 'err');
        return;
      }
      try {
        const res = await copyText(getText());
        if (res === false) throw new Error('copy failed');
        if (copyResetTimer) clearTimeout(copyResetTimer);
        bt.textContent = '已复制';
        bt.classList.add('is-copied');
        copyResetTimer = setTimeout(() => {
          copyResetTimer = 0;
          bt.textContent = '复制';
          bt.classList.remove('is-copied');
        }, COPY_FEEDBACK_MS);
      } catch (_e) {
        if (toast) toast('复制失败', 'err');
      }
    }));

    if (insertIntoEditor) {
      bar.appendChild(makeActionButton(
        doc,
        '插入到编辑器',
        '插入到当前编辑器的光标处（有选区则替换选区）',
        'insert',
        async () => {
          try {
            await insertIntoEditor(getText());
          } catch (_e) {
            if (toast) toast('插入失败', 'err');
          }
        },
      ));
    }
    return bar;
  }

  function decorate(container, opts) {
    if (!container || !container.querySelectorAll) return;
    const options = opts || {};
    const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) return;
    const detectMermaid = typeof options.detectMermaid === 'function' ? options.detectMermaid : null;
    const mountMermaid = typeof options.mountMermaid === 'function' ? options.mountMermaid : null;

    const pres = [...container.querySelectorAll('pre')];
    for (const pre of pres) {
      if (pre.dataset.acts) continue;
      if (pre.closest?.('.ai-mermaid-box')) continue;
      if (pre.parentElement?.classList?.contains('ai-code-block')) continue;
      pre.dataset.acts = '1';

      const codeEl = pre.querySelector('code');
      const getText = () => extractCodeText(pre, codeEl);
      const bar = buildActionBar(doc, getText, options);

      const mmdCode = detectMermaid ? detectMermaid(pre) : null;
      if (mmdCode) {
        pre.appendChild(bar);
        if (mountMermaid) mountMermaid(pre, mmdCode, bar);
        continue;
      }

      if (!pre.parentNode) {
        pre.appendChild(bar);
        continue;
      }

      const wrap = doc.createElement('div');
      wrap.className = 'ai-code-block';

      const head = doc.createElement('div');
      head.className = 'ai-code-head';

      const lang = doc.createElement('span');
      lang.className = 'ai-code-lang';
      lang.textContent = detectLang(codeEl);

      head.append(lang, bar);
      pre.parentNode.insertBefore(wrap, pre);
      wrap.append(head, pre);
    }
  }

  const api = {
    decorate,
    detectLang,
    extractCodeText,
    COPY_FEEDBACK_MS,
  };

  if (root) root.AiCodeBlocks = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
