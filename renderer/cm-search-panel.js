// cm-search-panel.js —— CodeMirror 6 现代悬浮中文查找与替换面板
// 依赖 renderer/vendor/cm6-bundle.min.js（全局 CM6）
// 由 md-editor.js 与 code-editor.js 共享挂载：
//   - 右上角悬浮卡片（.cm-search-card），自适应深色/浅色皮肤 CSS 变量与 --ui-font-size
//   - 可折叠「查找 / 替换」双模式（Ctrl+F 紧凑查找 / Ctrl+H 展开替换并聚焦替换框 / 只读自动隐藏替换）
//   - 实时匹配计数（当前第 X / 共 Y 条，上限 1000+）、零结果柔和红字提示、正则语法错误提示
//   - 全中文胶囊开关（Aa / \b / .*）与完整跳转/全选/单替/全替交互
window.CmSearchPanel = (() => {
  const CM = window.CM6;
  if (!CM) return null;
  const { State, View, Search } = CM;
  const { EditorView, keymap } = View;
  const { Prec } = State;

  const MAX_MATCHES = 1000;
  const REGEX_FLAGS_BASE = 'gm' + (/x/.unicode == null ? '' : 'u');
  const panelsByView = new WeakMap();
  const pendingOpen = new WeakMap();

  function isReadOnly(state) {
    return !!(state.readOnly || !state.facet(EditorView.editable));
  }

  function getSingleLineSelection(state) {
    const sel = state.selection.main;
    if (!sel || sel.empty || sel.to - sel.from > 200) return '';
    const text = state.doc.sliceString(sel.from, sel.to);
    if (!text || /[\r\n]/.test(text)) return '';
    return text;
  }

  function getRegexError(query) {
    if (!query || !query.regexp || !query.search) return '';
    try {
      new RegExp(query.search, REGEX_FLAGS_BASE + (query.caseSensitive ? '' : 'i'));
      return '';
    } catch (err) {
      return err && err.message ? String(err.message) : '无效的正则表达式';
    }
  }

  function computeMatchStatus(state, query) {
    if (!query || !query.search) {
      return {
        empty: true,
        valid: false,
        regexError: '',
        total: 0,
        capped: false,
        current: 0,
        currentCapped: false,
      };
    }
    if (!query.valid) {
      return {
        empty: false,
        valid: false,
        regexError: getRegexError(query) || '无效的正则表达式',
        total: 0,
        capped: false,
        current: 0,
        currentCapped: false,
      };
    }

    const sel = state.selection.main;
    let total = 0;
    let capped = false;
    let exactCurrent = 0;
    let insideCurrent = 0;
    const cursor = query.getCursor(state);
    while (!cursor.next().done) {
      const m = cursor.value;
      total++;
      if (total > MAX_MATCHES) {
        capped = true;
        total = MAX_MATCHES;
        break;
      }
      if (!exactCurrent && m.from === sel.from && m.to === sel.to) {
        exactCurrent = total;
      } else if (!insideCurrent && sel.empty && m.from < m.to && sel.from > m.from && sel.to < m.to) {
        insideCurrent = total;
      }
    }

    const current = exactCurrent || insideCurrent;
    let currentCapped = false;
    if (capped && !current) {
      const winStart = state.doc.lineAt(Math.max(0, sel.from - 512)).from;
      const winEnd = state.doc.lineAt(Math.min(state.doc.length, sel.to + 512)).to;
      const localCursor = query.getCursor(state, winStart, winEnd);
      while (!localCursor.next().done) {
        const m = localCursor.value;
        if (
          (m.from === sel.from && m.to === sel.to) ||
          (sel.empty && m.from < m.to && sel.from > m.from && sel.to < m.to)
        ) {
          currentCapped = true;
          break;
        }
      }
    }

    return {
      empty: false,
      valid: true,
      regexError: '',
      total,
      capped,
      current,
      currentCapped,
    };
  }

  function countAllMatches(state, query, limit = 1e6) {
    if (!query || !query.valid) return 0;
    let count = 0;
    const cursor = query.getCursor(state);
    while (!cursor.next().done) {
      count++;
      if (count >= limit) break;
    }
    return count;
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [key, val] of Object.entries(attrs)) {
        if (val == null || val === false) continue;
        if (key === 'className') node.className = val;
        else if (key === 'textContent') node.textContent = val;
        else if (key === 'hidden') node.hidden = !!val;
        else if (key === 'disabled') node.disabled = !!val;
        else node.setAttribute(key, val === true ? '' : String(val));
      }
    }
    if (children) {
      for (const child of children) {
        if (child != null) node.append(child);
      }
    }
    return node;
  }

  function createSearchPanel(view) {
    let lastQuery = Search.getSearchQuery(view.state);
    const pending = pendingOpen.get(view);
    let replaceOpen = !!(pending && pending.showReplace && !isReadOnly(view.state));
    let feedbackTimer = null;
    let suppressFeedbackClear = false;

    const toggleBtn = el('button', {
      type: 'button',
      className: 'cm-search-toggle',
      title: replaceOpen ? '收起替换' : '展开替换',
      'aria-label': replaceOpen ? '收起替换' : '展开替换',
      'aria-expanded': String(replaceOpen),
      textContent: replaceOpen ? '▾' : '▸',
    });

    const searchInput = el('input', {
      type: 'text',
      className: 'cm-textfield cm-search-input',
      name: 'search',
      'main-field': 'true',
      placeholder: '查找…',
      'aria-label': '查找',
      spellcheck: 'false',
      autocomplete: 'off',
    });
    searchInput.value = lastQuery.search || '';

    const clearBtn = el('button', {
      type: 'button',
      className: 'cm-search-clear',
      title: '清空',
      'aria-label': '清空',
      textContent: '×',
      hidden: !searchInput.value,
    });

    const searchWrap = el('div', { className: 'cm-search-input-wrap' }, [searchInput, clearBtn]);

    const countEl = el('span', {
      className: 'cm-search-count',
      role: 'status',
      'aria-live': 'polite',
    });

    const caseBtn = el('button', {
      type: 'button',
      className: 'cm-search-opt',
      'data-opt': 'case',
      'aria-pressed': String(!!lastQuery.caseSensitive),
      title: '区分大小写',
      'aria-label': '区分大小写',
      textContent: 'Aa',
    });
    const wordBtn = el('button', {
      type: 'button',
      className: 'cm-search-opt',
      'data-opt': 'word',
      'aria-pressed': String(!!lastQuery.wholeWord),
      title: '全字匹配',
      'aria-label': '全字匹配',
      textContent: '\\b',
    });
    const reBtn = el('button', {
      type: 'button',
      className: 'cm-search-opt',
      'data-opt': 'regexp',
      'aria-pressed': String(!!lastQuery.regexp),
      title: '正则表达式',
      'aria-label': '正则表达式',
      textContent: '.*',
    });
    const optsGroup = el('div', { className: 'cm-search-opts', role: 'group', 'aria-label': '查找选项' }, [
      caseBtn,
      wordBtn,
      reBtn,
    ]);

    const prevBtn = el('button', {
      type: 'button',
      className: 'cm-search-btn',
      'data-act': 'prev',
      name: 'prev',
      title: '上一个 (Shift+Enter)',
      'aria-label': '上一个',
      textContent: '↑',
    });
    const nextBtn = el('button', {
      type: 'button',
      className: 'cm-search-btn',
      'data-act': 'next',
      name: 'next',
      title: '下一个 (Enter)',
      'aria-label': '下一个',
      textContent: '↓',
    });
    const selectAllBtn = el('button', {
      type: 'button',
      className: 'cm-search-btn cm-search-action-text',
      'data-act': 'select',
      name: 'select',
      title: '选中全部匹配 (Alt+Enter)',
      'aria-label': '选中全部匹配',
      textContent: '全选',
    });
    const closeBtn = el('button', {
      type: 'button',
      className: 'cm-search-btn cm-search-close',
      'data-act': 'close',
      name: 'close',
      title: '关闭 (Esc)',
      'aria-label': '关闭',
      textContent: '×',
    });
    const findActions = el('div', { className: 'cm-search-actions' }, [
      prevBtn,
      nextBtn,
      selectAllBtn,
      closeBtn,
    ]);

    const findRow = el('div', { className: 'cm-search-row cm-search-find-row' }, [
      toggleBtn,
      searchWrap,
      countEl,
      optsGroup,
      findActions,
    ]);

    const spacer = el('span', { className: 'cm-search-spacer', 'aria-hidden': 'true' });
    const replaceInput = el('input', {
      type: 'text',
      className: 'cm-textfield cm-search-replace-input',
      name: 'replace',
      placeholder: '替换为…',
      'aria-label': '替换为',
      spellcheck: 'false',
      autocomplete: 'off',
    });
    replaceInput.value = lastQuery.replace || '';
    const replaceWrap = el('div', { className: 'cm-search-input-wrap cm-search-replace-wrap' }, [replaceInput]);

    const replaceOneBtn = el('button', {
      type: 'button',
      className: 'cm-search-btn cm-search-action-text',
      'data-act': 'replace',
      name: 'replace',
      title: '替换当前 (Enter)',
      'aria-label': '替换当前',
      textContent: '替换',
    });
    const replaceAllBtn = el('button', {
      type: 'button',
      className: 'cm-search-btn cm-search-action-text',
      'data-act': 'replaceAll',
      name: 'replaceAll',
      title: '全部替换 (Ctrl+Alt+Enter)',
      'aria-label': '全部替换',
      textContent: '全部替换',
    });
    const replaceActions = el('div', { className: 'cm-search-actions cm-search-replace-actions' }, [
      replaceOneBtn,
      replaceAllBtn,
    ]);

    const replaceRow = el('div', { className: 'cm-search-row cm-search-replace-row', hidden: !replaceOpen }, [
      spacer,
      replaceWrap,
      replaceActions,
    ]);

    const feedbackEl = el('div', {
      className: 'cm-search-feedback',
      role: 'status',
      'aria-live': 'polite',
      hidden: true,
    });

    const dom = el('div', {
      className: 'cm-search cm-search-card',
      role: 'region',
      'aria-label': '查找和替换',
    }, [findRow, replaceRow, feedbackEl]);

    let stateOpts = {
      caseSensitive: !!lastQuery.caseSensitive,
      wholeWord: !!lastQuery.wholeWord,
      regexp: !!lastQuery.regexp,
    };
    let latestStatus = computeMatchStatus(view.state, lastQuery);

    function setFeedback(text) {
      if (feedbackTimer) {
        clearTimeout(feedbackTimer);
        feedbackTimer = null;
      }
      const msg = text ? String(text) : '';
      feedbackEl.textContent = msg;
      feedbackEl.hidden = !msg;
      if (msg) {
        feedbackTimer = setTimeout(() => {
          feedbackTimer = null;
          feedbackEl.textContent = '';
          feedbackEl.hidden = true;
        }, 4000);
      }
    }

    function syncReadOnly() {
      const ro = isReadOnly(view.state);
      toggleBtn.hidden = ro;
      spacer.hidden = ro;
      if (ro) {
        replaceOpen = false;
        replaceRow.hidden = true;
        toggleBtn.setAttribute('aria-expanded', 'false');
        toggleBtn.textContent = '▸';
        toggleBtn.title = '展开替换';
        toggleBtn.setAttribute('aria-label', '展开替换');
      } else {
        replaceRow.hidden = !replaceOpen;
      }
      replaceOneBtn.disabled = ro || !latestStatus.valid || latestStatus.total === 0;
      replaceAllBtn.disabled = ro || !latestStatus.valid || latestStatus.total === 0;
    }

    function setReplaceOpen(next) {
      const ro = isReadOnly(view.state);
      replaceOpen = !!(next && !ro);
      toggleBtn.setAttribute('aria-expanded', String(replaceOpen));
      toggleBtn.textContent = replaceOpen ? '▾' : '▸';
      const label = replaceOpen ? '收起替换' : '展开替换';
      toggleBtn.title = label;
      toggleBtn.setAttribute('aria-label', label);
      replaceRow.hidden = !replaceOpen;
      syncReadOnly();
    }

    function syncInputsFromQuery(query) {
      if (searchInput.value !== query.search) searchInput.value = query.search || '';
      if (replaceInput.value !== query.replace) replaceInput.value = query.replace || '';
      clearBtn.hidden = !searchInput.value;
      stateOpts = {
        caseSensitive: !!query.caseSensitive,
        wholeWord: !!query.wholeWord,
        regexp: !!query.regexp,
      };
      caseBtn.setAttribute('aria-pressed', String(stateOpts.caseSensitive));
      wordBtn.setAttribute('aria-pressed', String(stateOpts.wholeWord));
      reBtn.setAttribute('aria-pressed', String(stateOpts.regexp));
    }

    function updateCounts(state, query) {
      latestStatus = computeMatchStatus(state, query);
      clearBtn.hidden = !searchInput.value;
      searchWrap.classList.toggle('is-error', !latestStatus.empty && !latestStatus.valid);
      searchWrap.classList.toggle('is-empty', !latestStatus.empty && latestStatus.valid && latestStatus.total === 0);
      countEl.classList.toggle('is-error', !latestStatus.empty && !latestStatus.valid);
      countEl.classList.toggle('is-empty', !latestStatus.empty && latestStatus.valid && latestStatus.total === 0);

      if (latestStatus.empty) {
        countEl.textContent = '';
        countEl.removeAttribute('title');
        countEl.removeAttribute('data-total');
        countEl.removeAttribute('data-current');
      } else if (!latestStatus.valid) {
        countEl.textContent = '正则错误';
        countEl.title = latestStatus.regexError || '无效的正则表达式';
        countEl.dataset.total = '0';
        countEl.dataset.current = '0';
      } else if (latestStatus.total === 0) {
        countEl.textContent = '无结果';
        countEl.title = '未找到匹配内容';
        countEl.dataset.total = '0';
        countEl.dataset.current = '0';
      } else {
        const totalLabel = latestStatus.capped ? MAX_MATCHES + '+' : String(latestStatus.total);
        if (latestStatus.currentCapped) {
          countEl.textContent = `第 ${MAX_MATCHES}+ / ${totalLabel} 条`;
          countEl.title = `当前在 ${MAX_MATCHES}+ 处之后，共 ${totalLabel} 条匹配`;
          countEl.dataset.current = MAX_MATCHES + '+';
        } else if (latestStatus.current > 0) {
          countEl.textContent = `第 ${latestStatus.current} / ${totalLabel} 条`;
          countEl.title = `当前第 ${latestStatus.current} 条，共 ${totalLabel} 条匹配`;
          countEl.dataset.current = String(latestStatus.current);
        } else {
          countEl.textContent = `共 ${totalLabel} 条`;
          countEl.title = `共 ${totalLabel} 条匹配，按 Enter 跳转到匹配项`;
          countEl.dataset.current = '0';
        }
        countEl.dataset.total = totalLabel;
      }

      const noMatch = !latestStatus.valid || latestStatus.total === 0;
      prevBtn.disabled = noMatch;
      nextBtn.disabled = noMatch;
      selectAllBtn.disabled = noMatch;
      const ro = isReadOnly(state);
      replaceOneBtn.disabled = ro || noMatch;
      replaceAllBtn.disabled = ro || noMatch;
    }

    function buildQuery() {
      return new Search.SearchQuery({
        search: searchInput.value,
        replace: replaceInput.value,
        caseSensitive: stateOpts.caseSensitive,
        wholeWord: stateOpts.wholeWord,
        regexp: stateOpts.regexp,
      });
    }

    function commit() {
      clearBtn.hidden = !searchInput.value;
      const next = buildQuery();
      const cur = Search.getSearchQuery(view.state);
      if (!next.eq(cur)) {
        view.dispatch({ effects: Search.setSearchQuery.of(next) });
      }
    }

    function runNav(dir) {
      setFeedback('');
      const q = Search.getSearchQuery(view.state);
      if (!q.valid) return false;
      return dir < 0 ? Search.findPrevious(view) : Search.findNext(view);
    }

    function doSelectAll() {
      setFeedback('');
      const q = Search.getSearchQuery(view.state);
      if (!q.valid) return false;
      const ok = Search.selectMatches(view);
      if (!ok && latestStatus.total >= MAX_MATCHES) {
        setFeedback('匹配超过 1000 处，未全部多选');
      }
      return ok;
    }

    function doReplaceOne() {
      if (isReadOnly(view.state)) return false;
      setFeedback('');
      const q = Search.getSearchQuery(view.state);
      if (!q.valid) return false;
      return Search.replaceNext(view);
    }

    function doReplaceAll() {
      if (isReadOnly(view.state)) return false;
      const q = Search.getSearchQuery(view.state);
      if (!q.valid) return false;
      const prevState = view.state;
      const count = countAllMatches(prevState, q);
      if (!count) return false;
      suppressFeedbackClear = true;
      let ok = false;
      try {
        ok = Search.replaceAll(view);
      } finally {
        suppressFeedbackClear = false;
      }
      if (ok && view.state !== prevState) {
        setFeedback(`已替换 ${count} 处`);
      }
      return ok;
    }

    // 输入与开关事件
    // 输入法组合态的拼音中间值不提交查询，避免逐键全文扫描并闪出「无结果」红字；上屏时再提交。
    let composing = false;
    const onInput = (e) => {
      if (composing || (e && e.isComposing)) return;
      setFeedback('');
      commit();
    };
    const onCompositionStart = () => { composing = true; };
    const onCompositionEnd = () => { composing = false; onInput(); };
    const onKeyup = (e) => {
      if (composing || e.isComposing || e.keyCode === 229) return;
      commit();
    };
    for (const input of [searchInput, replaceInput]) {
      input.addEventListener('input', onInput);
      input.addEventListener('change', commit);
      input.addEventListener('keyup', onKeyup);
      input.addEventListener('compositionstart', onCompositionStart);
      input.addEventListener('compositionend', onCompositionEnd);
    }

    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      setFeedback('');
      commit();
      searchInput.focus();
    });

    toggleBtn.addEventListener('click', () => {
      setReplaceOpen(!replaceOpen);
      if (replaceOpen) {
        replaceInput.focus();
        replaceInput.select();
      } else {
        searchInput.focus();
      }
    });

    caseBtn.addEventListener('click', () => {
      stateOpts.caseSensitive = !stateOpts.caseSensitive;
      caseBtn.setAttribute('aria-pressed', String(stateOpts.caseSensitive));
      setFeedback('');
      commit();
    });
    wordBtn.addEventListener('click', () => {
      stateOpts.wholeWord = !stateOpts.wholeWord;
      wordBtn.setAttribute('aria-pressed', String(stateOpts.wholeWord));
      setFeedback('');
      commit();
    });
    reBtn.addEventListener('click', () => {
      stateOpts.regexp = !stateOpts.regexp;
      reBtn.setAttribute('aria-pressed', String(stateOpts.regexp));
      setFeedback('');
      commit();
    });

    prevBtn.addEventListener('click', () => { commit(); runNav(-1); });
    nextBtn.addEventListener('click', () => { commit(); runNav(1); });
    selectAllBtn.addEventListener('click', () => { commit(); doSelectAll(); });
    closeBtn.addEventListener('click', () => { close(view); });
    replaceOneBtn.addEventListener('click', () => { commit(); doReplaceOne(); });
    replaceAllBtn.addEventListener('click', () => { commit(); doReplaceAll(); });

    dom.addEventListener('keydown', (e) => {
      if (composing || e.isComposing || e.keyCode === 229) return;
      const mod = e.ctrlKey || e.metaKey;
      const isEnter = e.key === 'Enter' || e.keyCode === 13;
      const lowerKey = (e.key || '').toLowerCase();

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) close(view);
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && lowerKey === 'f') {
        e.preventDefault();
        e.stopPropagation();
        open(view, false);
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && lowerKey === 'h') {
        e.preventDefault();
        e.stopPropagation();
        open(view, true);
        return;
      }
      if ((e.key === 'F3' && !mod && !e.altKey) || (mod && !e.altKey && lowerKey === 'g')) {
        e.preventDefault();
        e.stopPropagation();
        commit();
        runNav(e.shiftKey ? -1 : 1);
        return;
      }
      if (isEnter && mod && e.altKey && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        commit();
        doReplaceAll();
        return;
      }
      if (isEnter && e.altKey && !mod && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        commit();
        doSelectAll();
        return;
      }
      if (isEnter && !mod && !e.altKey) {
        if (e.target === searchInput) {
          e.preventDefault();
          e.stopPropagation();
          commit();
          runNav(e.shiftKey ? -1 : 1);
          return;
        }
        if (e.target === replaceInput && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          commit();
          doReplaceOne();
        }
      }
    });

    const ctrl = {
      dom,
      top: true,
      pos: 80,
      setReplaceOpen,
      syncReadOnly,
      isReplaceOpen: () => replaceOpen && !isReadOnly(view.state),
      focus(preferReplace = false) {
        const target = preferReplace && !isReadOnly(view.state) && !replaceRow.hidden ? replaceInput : searchInput;
        target.focus();
        target.select();
      },
      mount() {
        syncReadOnly();
        updateCounts(view.state, Search.getSearchQuery(view.state));
        ctrl.focus(replaceOpen);
      },
      update(update) {
        const nextQuery = Search.getSearchQuery(update.state);
        const queryChanged = !nextQuery.eq(lastQuery);
        const roChanged =
          update.state.readOnly !== update.startState.readOnly ||
          update.state.facet(EditorView.editable) !== update.startState.facet(EditorView.editable);

        if (queryChanged) {
          lastQuery = nextQuery;
          syncInputsFromQuery(nextQuery);
        }
        if (roChanged) syncReadOnly();
        if (!suppressFeedbackClear && (queryChanged || update.docChanged)) {
          setFeedback('');
        }
        if (queryChanged || update.docChanged || update.selectionSet || roChanged) {
          updateCounts(update.state, nextQuery);
        }
      },
      destroy() {
        if (feedbackTimer) {
          clearTimeout(feedbackTimer);
          feedbackTimer = null;
        }
        if (panelsByView.get(view) === ctrl) panelsByView.delete(view);
      },
    };

    panelsByView.set(view, ctrl);
    syncReadOnly();
    updateCounts(view.state, lastQuery);
    return ctrl;
  }

  function open(view, showReplace) {
    if (!view || !view.state) return false;
    const ro = isReadOnly(view.state);
    const wantReplace = typeof showReplace === 'boolean' ? (showReplace && !ro) : null;
    const prevQuery = Search.getSearchQuery(view.state);
    const selText = getSingleLineSelection(view.state);
    const targetQuery = new Search.SearchQuery({
      search: selText || prevQuery.search,
      replace: prevQuery.replace,
      caseSensitive: prevQuery.caseSensitive,
      wholeWord: prevQuery.wholeWord,
      regexp: prevQuery.regexp,
    });

    if (wantReplace !== null) pendingOpen.set(view, { showReplace: wantReplace });
    try {
      Search.openSearchPanel(view);
    } finally {
      pendingOpen.delete(view);
    }

    const curQuery = Search.getSearchQuery(view.state);
    if (!curQuery.eq(targetQuery)) {
      view.dispatch({ effects: Search.setSearchQuery.of(targetQuery) });
    }

    const ctrl = panelsByView.get(view);
    if (ctrl) {
      if (wantReplace !== null) ctrl.setReplaceOpen(wantReplace);
      else ctrl.syncReadOnly();
      ctrl.focus(wantReplace === true);
    }
    return true;
  }

  function close(view) {
    if (!view || !view.state) return false;
    const ok = Search.closeSearchPanel(view);
    if (view.dom && view.dom.isConnected && !view.hasFocus) {
      try { view.focus(); } catch {}
    }
    return ok;
  }

  function theme() {
    return Prec.high(EditorView.theme({
      '&.cm-editor .cm-panels': {
        backgroundColor: 'transparent',
        border: 'none',
        color: 'var(--text, #d4d4d4)',
      },
      '&.cm-editor .cm-panels.cm-panels-top': {
        position: 'absolute',
        top: '8px',
        right: '16px',
        left: '28px',
        zIndex: '300',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        backgroundColor: 'transparent',
        borderBottom: 'none',
        pointerEvents: 'none',
      },
      '&.cm-editor .cm-panel.cm-search.cm-search-card': {
        pointerEvents: 'auto',
        position: 'relative',
        width: 'min(516px, 100%)',
        maxWidth: '100%',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        padding: '6px 8px',
        borderRadius: '10px',
        backgroundColor: 'color-mix(in srgb, var(--bg-panel, #171717) 96%, transparent)',
        backdropFilter: 'blur(10px)',
        border: '1px solid var(--border-mid, #3a3a3a)',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.22), 0 1px 3px rgba(0, 0, 0, 0.12)',
        color: 'var(--text, #d4d4d4)',
        fontFamily: '"Segoe UI", "Microsoft YaHei", system-ui, sans-serif',
        fontSize: 'clamp(11.5px, calc(var(--ui-font-size, 13px) * 0.92), 14px)',
        lineHeight: '1.3',
      },
      '&.cm-editor .cm-panel.cm-search.cm-search-card input, &.cm-editor .cm-panel.cm-search.cm-search-card button, &.cm-editor .cm-panel.cm-search.cm-search-card label': {
        margin: '0',
      },
      '&.cm-editor .cm-panel.cm-search.cm-search-card [name=close]': {
        position: 'static',
        top: 'auto',
        right: 'auto',
        margin: '0',
      },
      '.cm-search-row': {
        display: 'flex',
        alignItems: 'center',
        gap: '4px',
        flexWrap: 'wrap',
        minWidth: '0',
      },
      '.cm-search-row[hidden], .cm-search-toggle[hidden], .cm-search-spacer[hidden], .cm-search-clear[hidden], .cm-search-feedback[hidden]': {
        display: 'none',
      },
      '.cm-search-toggle, .cm-search-spacer': {
        flex: 'none',
        width: '22px',
        height: '26px',
      },
      '.cm-search-toggle': {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0',
        border: '1px solid transparent',
        borderRadius: '5px',
        backgroundColor: 'transparent',
        color: 'var(--text-dim, #8b8b8b)',
        font: 'inherit',
        fontSize: '12px',
        lineHeight: '1',
        cursor: 'pointer',
        transition: 'background-color .12s ease, color .12s ease',
      },
      '.cm-search-toggle:hover': {
        backgroundColor: 'var(--bg-hover, rgba(127, 127, 127, 0.14))',
        color: 'var(--text-bright, var(--text, #e4e4e4))',
      },
      '.cm-search-input-wrap': {
        flex: '1 1 124px',
        minWidth: '96px',
        height: '28px',
        display: 'flex',
        alignItems: 'center',
        gap: '2px',
        padding: '0 4px 0 8px',
        backgroundColor: 'var(--bg-input, #232323)',
        border: '1px solid var(--border-mid, #3a3a3a)',
        borderRadius: '6px',
        boxSizing: 'border-box',
        transition: 'border-color .14s ease, box-shadow .14s ease',
      },
      '.cm-search-input-wrap:focus-within': {
        borderColor: 'var(--accent, #4f9cd6)',
        boxShadow: '0 0 0 2px color-mix(in srgb, var(--accent, #4f9cd6) 18%, transparent)',
      },
      '.cm-search-input-wrap.is-empty, .cm-search-input-wrap.is-error': {
        borderColor: 'color-mix(in srgb, var(--red, #d16969) 76%, var(--border-mid, #3a3a3a))',
      },
      '.cm-search-input-wrap.is-empty:focus-within, .cm-search-input-wrap.is-error:focus-within': {
        borderColor: 'var(--red, #d16969)',
        boxShadow: '0 0 0 2px color-mix(in srgb, var(--red, #d16969) 20%, transparent)',
      },
      '.cm-search-input-wrap input.cm-textfield': {
        flex: '1 1 auto',
        minWidth: '0',
        width: '100%',
        height: '100%',
        border: 'none',
        outline: 'none',
        backgroundColor: 'transparent',
        color: 'var(--text-bright, var(--text, #e4e4e4))',
        font: 'inherit',
        fontSize: '1em',
        padding: '0',
      },
      '.cm-search-input-wrap input.cm-textfield::placeholder': {
        color: 'var(--text-dim, #8b8b8b)',
        opacity: '0.82',
      },
      '.cm-search-clear': {
        flex: 'none',
        width: '18px',
        height: '18px',
        padding: '0',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: 'none',
        borderRadius: '4px',
        backgroundColor: 'transparent',
        color: 'var(--text-dim, #8b8b8b)',
        font: 'inherit',
        fontSize: '13px',
        lineHeight: '1',
        cursor: 'pointer',
      },
      '.cm-search-clear:hover': {
        backgroundColor: 'var(--bg-hover, rgba(127, 127, 127, 0.16))',
        color: 'var(--text-bright, var(--text, #e4e4e4))',
      },
      '.cm-search-count': {
        flex: 'none',
        fontSize: '0.88em',
        fontVariantNumeric: 'tabular-nums',
        color: 'var(--text-dim, #8b8b8b)',
        padding: '0 3px',
        whiteSpace: 'nowrap',
        userSelect: 'none',
      },
      '.cm-search-count:empty': {
        display: 'none',
      },
      '.cm-search-count.is-empty, .cm-search-count.is-error': {
        color: 'var(--red, #d16969)',
        fontWeight: '500',
      },
      '.cm-search-opts': {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '2px',
        padding: '2px',
        borderRadius: '7px',
        backgroundColor: 'color-mix(in srgb, var(--text, #888) 7%, transparent)',
        border: '1px solid color-mix(in srgb, var(--border-mid, #3a3a3a) 72%, transparent)',
        flex: 'none',
      },
      '.cm-search-opt': {
        minWidth: '23px',
        height: '22px',
        padding: '0 5px',
        border: '1px solid transparent',
        borderRadius: '5px',
        backgroundColor: 'transparent',
        color: 'var(--text-dim, #8b8b8b)',
        fontFamily: 'var(--font-mono, Consolas, monospace)',
        fontSize: '0.86em',
        fontWeight: '600',
        lineHeight: '1',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        transition: 'background-color .12s ease, color .12s ease, border-color .12s ease',
      },
      '.cm-search-opt:hover': {
        color: 'var(--text-bright, var(--text, #e4e4e4))',
        backgroundColor: 'var(--bg-hover, rgba(127, 127, 127, 0.14))',
      },
      '.cm-search-opt[aria-pressed="true"]': {
        backgroundColor: 'color-mix(in srgb, var(--accent, #4f9cd6) 18%, var(--bg-panel, #171717))',
        color: 'var(--accent, #4f9cd6)',
        borderColor: 'color-mix(in srgb, var(--accent, #4f9cd6) 45%, transparent)',
      },
      '.cm-search-actions': {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '3px',
        flex: 'none',
      },
      '.cm-search-btn': {
        minWidth: '26px',
        height: '26px',
        padding: '0 6px',
        border: '1px solid var(--btn-border, var(--border-mid, #3a3a3a))',
        borderRadius: '6px',
        backgroundColor: 'var(--btn-bg, var(--bg-input, #232323))',
        color: 'var(--text, #d4d4d4)',
        font: 'inherit',
        fontSize: '0.9em',
        lineHeight: '1',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        transition: 'background-color .12s ease, border-color .12s ease, color .12s ease',
      },
      '.cm-search-btn.cm-search-action-text': {
        padding: '0 8px',
        fontSize: '0.88em',
      },
      '.cm-search-btn:hover:not(:disabled)': {
        backgroundColor: 'var(--btn-hover, var(--bg-hover, rgba(127, 127, 127, 0.16)))',
        color: 'var(--text-bright, var(--text, #e4e4e4))',
        borderColor: 'var(--border-mid, #4a4a4a)',
      },
      '.cm-search-btn:disabled': {
        opacity: '0.42',
        cursor: 'default',
      },
      '.cm-search-btn.cm-search-close': {
        minWidth: '24px',
        width: '24px',
        padding: '0',
        borderColor: 'transparent',
        backgroundColor: 'transparent',
        color: 'var(--text-dim, #8b8b8b)',
        fontSize: '15px',
      },
      '.cm-search-btn.cm-search-close:hover': {
        backgroundColor: 'var(--bg-hover, rgba(127, 127, 127, 0.16))',
        color: 'var(--text-bright, var(--text, #e4e4e4))',
        borderColor: 'transparent',
      },
      '.cm-search-feedback': {
        paddingLeft: '26px',
        fontSize: '0.86em',
        color: 'var(--green, var(--accent, #6aab73))',
        lineHeight: '1.3',
      },
      '&.cm-editor .cm-line .cm-searchMatch': {
        position: 'relative',
        backgroundColor: 'transparent',
        borderRadius: '3px',
      },
      '&.cm-editor .cm-line .cm-searchMatch::before': {
        content: '""',
        position: 'absolute',
        inset: '-1px 0',
        zIndex: '-1',
        borderRadius: '3px',
        backgroundColor: 'color-mix(in srgb, var(--accent, #4f9cd6) 18%, transparent)',
        boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--accent, #4f9cd6) 34%, transparent)',
        pointerEvents: 'none',
      },
      '&.cm-editor .cm-line .cm-searchMatch-selected': {
        position: 'relative',
        backgroundColor: 'transparent',
      },
      '&.cm-editor .cm-line .cm-searchMatch-selected::before': {
        content: '""',
        position: 'absolute',
        inset: '-1px 0',
        zIndex: '-1',
        borderRadius: '3px',
        backgroundColor: 'color-mix(in srgb, var(--accent, #4f9cd6) 24%, var(--bg, transparent))',
        boxShadow: 'inset 0 0 0 1.5px var(--accent, #4f9cd6), 0 0 0 1px color-mix(in srgb, var(--accent, #4f9cd6) 28%, transparent)',
        pointerEvents: 'none',
      },
    }));
  }

  function searchKeymap() {
    return Prec.high(keymap.of([
      { key: 'Mod-f', scope: 'editor search-panel', preventDefault: true, run: (view) => open(view, false) },
      { key: 'Mod-h', scope: 'editor search-panel', preventDefault: true, run: (view) => open(view, true) },
    ]));
  }

  function extension() {
    return [
      State.EditorState.allowMultipleSelections.of(true),
      Search.search({ top: true, createPanel: createSearchPanel }),
      theme(),
      searchKeymap(),
    ];
  }

  return {
    extension,
    open,
    close,
    theme,
    keymap: searchKeymap,
    __computeMatchStatus: computeMatchStatus,
    __MAX_MATCHES: MAX_MATCHES,
  };
})();
