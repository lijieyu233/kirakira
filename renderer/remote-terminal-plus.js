// remote-terminal-plus.js —— 远程终端三期效率模块（独立模块化，供 remote-panel.js 与单元测试共用）
// 能力：
//   1. 原生终端文本检索（基于 term.buffer.active，零新增 npm 依赖，支持大小写/正则/正反向跳转/宽字符列映射）
//   2. 可点击链接识别（基于 term.registerLinkProvider，识别 http(s)://，悬停提示 + openExternal 安全打开）
//   3. 断线自动重连状态机与控制条（指数退避、立即重连/取消、非记住凭据/指纹变化安全阻断）
//   4. 快捷命令片段抽屉逻辑（两级归属、搜索过滤、安全默认仅填入不自动回车 vs autoRun）
//   5. 双分屏（左右/上下/一键单屏）与安全广播输入状态机（默认关闭、醒目警示横幅、仅发活跃已纳入终端）
(function (root) {
  'use strict';

  const DEFAULT_RECONNECT_DELAYS = [2000, 4000, 8000, 16000];
  const SAFE_URL_RE = /https?:\/\/[^\s<>"'`\x00-\x1f\x7f\u3000-\u303f\uff00-\uffef\u4e00-\u9fff]+/gi;
  const TRAILING_PUNCT_RE = /[.,;:!?'"，。；：！？、】【》」』）】]+$/;

  const escHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));

  // ── 1. 终端缓冲读取与宽字符列映射 ─────────────────────────────────────────
  function readPhysicalLine(buffer, rowIndex, reusableCell) {
    const line = buffer?.getLine?.(rowIndex);
    if (!line) return { row: rowIndex, text: '', charToCol: [0], isWrapped: false };
    const text = typeof line.translateToString === 'function' ? line.translateToString(true) : String(line.text ?? '');
    const isWrapped = !!line.isWrapped;
    if (!text) return { row: rowIndex, text: '', charToCol: [0], isWrapped };
    if (typeof line.getCell !== 'function') {
      const map = new Array(text.length + 1);
      for (let i = 0; i <= text.length; i++) map[i] = i;
      return { row: rowIndex, text, charToCol: map, isWrapped };
    }
    const cell = reusableCell || buffer.getNullCell?.();
    const map = [];
    let col = 0;
    const maxCols = Number.isInteger(line.length) ? line.length : text.length * 2;
    while (col < maxCols && map.length < text.length) {
      const c = line.getCell(col, cell);
      if (!c) { col++; continue; }
      const width = typeof c.getWidth === 'function' ? c.getWidth() : 1;
      if (width === 0) { col++; continue; }
      const ch = typeof c.getChars === 'function' ? c.getChars() : '';
      const unitCount = ch ? ch.length : 1;
      for (let k = 0; k < unitCount; k++) map.push(col);
      col += width;
    }
    while (map.length < text.length) map.push(col);
    map.push(col);
    return { row: rowIndex, text, charToCol: map, isWrapped };
  }

  function readLogicalLines(buffer, cols = 80) {
    if (!buffer || !Number.isInteger(buffer.length) || buffer.length <= 0) return [];
    const reusableCell = typeof buffer.getNullCell === 'function' ? buffer.getNullCell() : undefined;
    const logical = [];
    let current = null;
    for (let row = 0; row < buffer.length; row++) {
      const seg = readPhysicalLine(buffer, row, reusableCell);
      if (seg.isWrapped && current) {
        const strStart = current.text.length;
        current.text += seg.text;
        current.segments.push({
          row: seg.row,
          strStart,
          strEnd: current.text.length,
          charToCol: seg.charToCol,
        });
      } else {
        current = {
          startRow: seg.row,
          cols: cols || 80,
          text: seg.text,
          segments: [{
            row: seg.row,
            strStart: 0,
            strEnd: seg.text.length,
            charToCol: seg.charToCol,
          }],
        };
        logical.push(current);
      }
    }
    return logical;
  }

  function mapCharIndexToBufferPos(logicalLine, charIndex, isEnd = false) {
    const segs = logicalLine.segments;
    if (!segs.length) return { row: logicalLine.startRow, col: 0 };
    if (isEnd) {
      for (let i = segs.length - 1; i >= 0; i--) {
        const s = segs[i];
        if (charIndex > s.strStart && charIndex <= s.strEnd) {
          const localIdx = charIndex - s.strStart;
          return { row: s.row, col: s.charToCol[localIdx] ?? (s.charToCol[s.charToCol.length - 1] || 0) };
        }
      }
      const first = segs[0];
      return { row: first.row, col: first.charToCol[0] || 0 };
    }
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (charIndex >= s.strStart && charIndex < s.strEnd) {
        const localIdx = charIndex - s.strStart;
        return { row: s.row, col: s.charToCol[localIdx] ?? 0 };
      }
    }
    const last = segs[segs.length - 1];
    return { row: last.row, col: last.charToCol[last.charToCol.length - 1] ?? 0 };
  }

  // ── 2. 终端文本检索（Ctrl+F，纯缓冲解析 + scrollToLine + select） ─────────
  function escapeRegexLiteral(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function buildSearchMatcher(query, options = {}) {
    const raw = String(query ?? '');
    if (!raw) return { regex: null, error: '' };
    const flags = options.caseSensitive ? 'g' : 'gi';
    try {
      const source = options.regex ? raw : escapeRegexLiteral(raw);
      return { regex: new RegExp(source, flags), error: '' };
    } catch {
      return { regex: null, error: '正则表达式无效' };
    }
  }

  function findBufferMatches(buffer, query, options = {}, cols = 80) {
    const { regex, error } = buildSearchMatcher(query, options);
    if (error) return { matches: [], error };
    if (!regex || !buffer) return { matches: [], error: '' };
    const logicalLines = readLogicalLines(buffer, cols);
    const matches = [];
    for (const line of logicalLines) {
      if (!line.text) continue;
      regex.lastIndex = 0;
      let m;
      while ((m = regex.exec(line.text)) !== null) {
        const text = m[0];
        if (!text.length) {
          regex.lastIndex = m.index + 1;
          if (regex.lastIndex > line.text.length) break;
          continue;
        }
        const start = mapCharIndexToBufferPos(line, m.index, false);
        const end = mapCharIndexToBufferPos(line, m.index + text.length, true);
        const spanCols = (end.row - start.row) * (line.cols || cols || 80) - start.col + end.col;
        matches.push({
          row: start.row,
          col: start.col,
          len: Math.max(1, spanCols),
          endRow: end.row,
          endCol: end.col,
          text,
          logicalRow: line.startRow,
        });
      }
    }
    return { matches, error: '' };
  }

  function jumpToBufferMatch(term, match) {
    if (!term || !match) return false;
    const rows = Number.isInteger(term.rows) && term.rows > 0 ? term.rows : 24;
    const active = term.buffer?.active;
    const maxBase = active && Number.isInteger(active.length) ? Math.max(0, active.length - rows) : match.row;
    const targetLine = Math.max(0, Math.min(maxBase, match.row - Math.floor(rows / 3)));
    if (typeof term.scrollToLine === 'function') term.scrollToLine(targetLine);
    if (typeof term.select === 'function') term.select(match.col, match.row, match.len);
    return true;
  }

  // ── 3. 可点击链接识别（registerLinkProvider） ────────────────────────────
  function trimBalancedUrl(raw) {
    let url = String(raw || '').replace(TRAILING_PUNCT_RE, '');
    // 平衡括号：像 Wikipedia 的 https://en.wikipedia.org/wiki/Foo_(bar) 保留末尾右括号；
    // 而外围包裹的 (https://example.com) 去掉末尾多余右括号。
    while (url.endsWith(')') || url.endsWith(']') || url.endsWith('}')) {
      const close = url.slice(-1);
      const open = close === ')' ? '(' : close === ']' ? '[' : '{';
      let opens = 0;
      let closes = 0;
      for (const ch of url) {
        if (ch === open) opens++;
        else if (ch === close) closes++;
      }
      if (closes > opens) url = url.slice(0, -1).replace(TRAILING_PUNCT_RE, '');
      else break;
    }
    return url;
  }

  function isSafeHttpUrl(uri) {
    if (typeof uri !== 'string' || !/^https?:\/\//i.test(uri)) return false;
    try {
      const parsed = new URL(uri);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function extractUrlsFromText(text) {
    const out = [];
    const str = String(text || '');
    SAFE_URL_RE.lastIndex = 0;
    let m;
    while ((m = SAFE_URL_RE.exec(str)) !== null) {
      const clean = trimBalancedUrl(m[0]);
      if (clean && isSafeHttpUrl(clean)) {
        out.push({ url: clean, startIndex: m.index, endIndex: m.index + clean.length });
      }
    }
    return out;
  }

  function buildLineLinks(buffer, lineNumber1Based, cols = 80, handlers = {}) {
    if (!buffer || !Number.isInteger(lineNumber1Based) || lineNumber1Based < 1) return [];
    const targetRow = lineNumber1Based - 1;
    if (targetRow >= buffer.length) return [];

    // 回溯当前逻辑行首与行尾，支持自动换行后的超长 URL 整段识别
    const reusableCell = typeof buffer.getNullCell === 'function' ? buffer.getNullCell() : undefined;
    let firstRow = targetRow;
    while (firstRow > 0) {
      const line = buffer.getLine(firstRow);
      if (!line || !line.isWrapped) break;
      firstRow--;
    }
    let lastRow = targetRow;
    while (lastRow + 1 < buffer.length) {
      const next = buffer.getLine(lastRow + 1);
      if (!next || !next.isWrapped) break;
      lastRow++;
    }

    const logical = { startRow: firstRow, cols: cols || 80, text: '', segments: [] };
    for (let r = firstRow; r <= lastRow; r++) {
      const seg = readPhysicalLine(buffer, r, reusableCell);
      const strStart = logical.text.length;
      logical.text += seg.text;
      logical.segments.push({ row: r, strStart, strEnd: logical.text.length, charToCol: seg.charToCol });
    }

    const hits = extractUrlsFromText(logical.text);
    const links = [];
    for (const hit of hits) {
      const startPos = mapCharIndexToBufferPos(logical, hit.startIndex, false);
      const endExclusive = mapCharIndexToBufferPos(logical, hit.endIndex, true);
      if (endExclusive.row < targetRow || startPos.row > targetRow) continue;
      // endExclusive.col 为 0-based 开区间列；ILink.range 为 1-based 闭区间
      let endRow = endExclusive.row;
      let endCol1Based = endExclusive.col;
      if (endCol1Based <= 0 && endRow > startPos.row) {
        endRow--;
        endCol1Based = cols || 80;
      }
      links.push({
        text: hit.url,
        range: {
          start: { x: startPos.col + 1, y: startPos.row + 1 },
          end: { x: Math.max(startPos.col + 1, endCol1Based), y: endRow + 1 },
        },
        decorations: { pointerCursor: true, underline: true },
        activate: (event, text) => handlers.activate?.(event, text || hit.url),
        hover: (event, text) => handlers.hover?.(event, text || hit.url),
        leave: (event, text) => handlers.leave?.(event, text || hit.url),
      });
    }
    return links;
  }

  function attachTerminalLinks(term, { openExternal } = {}) {
    if (!term || typeof term.registerLinkProvider !== 'function') return { dispose() {} };
    let tipEl = null;
    const hideTip = () => {
      if (tipEl) { tipEl.remove(); tipEl = null; }
    };
    const showTip = (event, uri) => {
      hideTip();
      const host = term.element;
      const doc = host?.ownerDocument || (typeof document !== 'undefined' ? document : null);
      if (!host || !event || !doc) return;
      const tip = doc.createElement('div');
      tip.className = 'xterm-hover remote-link-tip';
      tip.textContent = uri + ' · 点击打开';
      const rect = host.getBoundingClientRect();
      const left = Math.max(6, Math.min((event.clientX || 0) - rect.left + 8, Math.max(6, rect.width - 260)));
      const top = Math.max(6, (event.clientY || 0) - rect.top - 28);
      tip.style.left = Math.round(left) + 'px';
      tip.style.top = Math.round(top) + 'px';
      host.appendChild(tip);
      tipEl = tip;
    };
    const open = (event, uri) => {
      if (!isSafeHttpUrl(uri)) return;
      const fn = openExternal || (u => window.myIDE?.shell?.openExternal?.(u));
      void Promise.resolve(fn(uri)).catch(() => {});
    };
    const disposable = term.registerLinkProvider({
      provideLinks(bufferLineNumber, callback) {
        const buffer = term.buffer?.active;
        const links = buildLineLinks(buffer, bufferLineNumber, term.cols || 80, {
          activate: open,
          hover: showTip,
          leave: hideTip,
        });
        callback(links.length ? links : undefined);
      },
    });
    return {
      dispose() {
        hideTip();
        disposable?.dispose?.();
      },
    };
  }

  // ── 4. 快捷命令片段辅助与过滤 ─────────────────────────────────────────────
  function buildSnippetInputPayload(snippet) {
    const raw = String(snippet?.command ?? '');
    if (snippet?.autoRun === true) {
      return raw.replace(/\r?\n/g, '\r').replace(/\r+$/g, '') + '\r';
    }
    return raw.replace(/[\r\n]+$/g, '').replace(/[\r\n]+/g, ' ');
  }

  function filterSnippets(snippets, { scopeFilter = 'all', profileId = '', query = '' } = {}) {
    const list = Array.isArray(snippets) ? snippets : [];
    const pid = String(profileId || '').trim();
    const terms = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    return list.filter(item => {
      if (!item) return false;
      if (scopeFilter === 'global') {
        if (item.scope !== 'global') return false;
      } else if (scopeFilter === 'profile') {
        if (!pid || item.scope !== 'profile' || item.profileId !== pid) return false;
      } else {
        if (item.scope === 'profile' && (!pid || item.profileId !== pid)) return false;
      }
      if (!terms.length) return true;
      const hay = (item.title + ' ' + item.command + ' ' + (item.category || '')).toLowerCase();
      return terms.every(t => hay.includes(t));
    });
  }

  // ── 5. 分屏与安全广播状态机 ──────────────────────────────────────────────
  function createWorkspaceState() {
    let splitMode = 'single'; // 'single' | 'horizontal' | 'vertical'
    let primaryTermId = null;
    let secondaryTermId = null;
    let focusedPane = 0; // 0 | 1
    let broadcastEnabled = false;
    const broadcastIds = new Set();

    const activeTerminalList = terminals => {
      if (terminals instanceof Map) return [...terminals.values()];
      return Array.isArray(terminals) ? terminals : [];
    };

    const isOpen = t => !!t && !t.closed;

    function syncBroadcast(terminals) {
      const list = activeTerminalList(terminals);
      const liveIds = new Set(list.filter(isOpen).map(t => t.id));
      for (const id of [...broadcastIds]) {
        if (!liveIds.has(id)) broadcastIds.delete(id);
      }
      if (broadcastEnabled && broadcastIds.size === 0) broadcastEnabled = false;
      return getState();
    }

    function ensureSplitIntegrity(terminals, activeTermId) {
      const list = activeTerminalList(terminals);
      const byId = new Map(list.map(t => [t.id, t]));
      if (primaryTermId && !byId.has(primaryTermId)) primaryTermId = null;
      if (secondaryTermId && !byId.has(secondaryTermId)) secondaryTermId = null;

      if (splitMode === 'single') {
        primaryTermId = activeTermId && byId.has(activeTermId) ? activeTermId : (list[0]?.id || null);
        if (secondaryTermId === primaryTermId) secondaryTermId = null;
        focusedPane = 0;
        return;
      }

      if (!primaryTermId) primaryTermId = activeTermId && byId.has(activeTermId) ? activeTermId : (list[0]?.id || null);
      if (secondaryTermId && secondaryTermId === primaryTermId) secondaryTermId = null;
      if (!secondaryTermId) {
        const candidate = list.find(t => t.id !== primaryTermId && isOpen(t)) || list.find(t => t.id !== primaryTermId);
        secondaryTermId = candidate?.id || null;
      }
      if (!primaryTermId || !secondaryTermId || list.length < 2) {
        splitMode = 'single';
        primaryTermId = activeTermId && byId.has(activeTermId) ? activeTermId : (primaryTermId || list[0]?.id || null);
        secondaryTermId = null;
        focusedPane = 0;
      }
    }

    function setSplitMode(mode, terminals, activeTermId, preferredSecondaryId = null) {
      const next = ['single', 'horizontal', 'vertical'].includes(mode) ? mode : 'single';
      const list = activeTerminalList(terminals);
      if (next === 'single') {
        splitMode = 'single';
        primaryTermId = activeTermId || primaryTermId || list[0]?.id || null;
        secondaryTermId = null;
        focusedPane = 0;
        return getState();
      }
      splitMode = next;
      primaryTermId = activeTermId || primaryTermId || list[0]?.id || null;
      if (preferredSecondaryId && preferredSecondaryId !== primaryTermId && list.some(t => t.id === preferredSecondaryId)) {
        secondaryTermId = preferredSecondaryId;
      } else if (!secondaryTermId || secondaryTermId === primaryTermId || !list.some(t => t.id === secondaryTermId)) {
        const cand = list.find(t => t.id !== primaryTermId && isOpen(t)) || list.find(t => t.id !== primaryTermId);
        secondaryTermId = cand?.id || null;
      }
      ensureSplitIntegrity(list, activeTermId);
      return getState();
    }

    function focusPane(paneIndex, terminals) {
      if (splitMode === 'single') {
        focusedPane = 0;
        return primaryTermId;
      }
      focusedPane = paneIndex === 1 && secondaryTermId ? 1 : 0;
      ensureSplitIntegrity(terminals, focusedPane === 1 ? secondaryTermId : primaryTermId);
      return focusedPane === 1 ? secondaryTermId : primaryTermId;
    }

    function selectTab(termId, terminals) {
      const list = activeTerminalList(terminals);
      if (splitMode === 'single') {
        primaryTermId = termId;
        focusedPane = 0;
        return termId;
      }
      if (termId === primaryTermId) {
        focusedPane = 0;
        return termId;
      }
      if (termId === secondaryTermId) {
        focusedPane = 1;
        return termId;
      }
      if (focusedPane === 1) secondaryTermId = termId;
      else primaryTermId = termId;
      ensureSplitIntegrity(list, termId);
      return termId;
    }

    function migrateTerminalId(oldId, newId) {
      if (!oldId || !newId || oldId === newId) return;
      if (primaryTermId === oldId) primaryTermId = newId;
      if (secondaryTermId === oldId) secondaryTermId = newId;
      if (broadcastIds.has(oldId)) {
        broadcastIds.delete(oldId);
        broadcastIds.add(newId);
      }
    }

    function onTerminalClosed(termId, terminals, activeTermId) {
      broadcastIds.delete(termId);
      const list = activeTerminalList(terminals);
      if (splitMode !== 'single') {
        if (secondaryTermId === termId) secondaryTermId = null;
        if (primaryTermId === termId) {
          primaryTermId = secondaryTermId;
          secondaryTermId = null;
        }
        ensureSplitIntegrity(list, activeTermId);
      } else if (primaryTermId === termId) {
        primaryTermId = activeTermId;
      }
      syncBroadcast(list);
      return getState();
    }

    function getVisibleTerminalIds(activeTermId, terminals) {
      if (terminals) ensureSplitIntegrity(terminals, activeTermId);
      if (splitMode === 'single') return activeTermId ? [activeTermId] : [];
      const out = [];
      if (primaryTermId) out.push(primaryTermId);
      if (secondaryTermId && secondaryTermId !== primaryTermId) out.push(secondaryTermId);
      return out;
    }

    function toggleBroadcast(terminals, forceEnable) {
      const list = activeTerminalList(terminals).filter(isOpen);
      const targetOn = typeof forceEnable === 'boolean' ? forceEnable : !broadcastEnabled;
      if (!targetOn) {
        broadcastEnabled = false;
        return getState();
      }
      if (!list.length) {
        broadcastEnabled = false;
        broadcastIds.clear();
        return getState();
      }
      broadcastEnabled = true;
      if (broadcastIds.size === 0) {
        for (const t of list) broadcastIds.add(t.id);
      } else {
        syncBroadcast(list);
        if (broadcastIds.size === 0) {
          for (const t of list) broadcastIds.add(t.id);
        }
      }
      return getState();
    }

    function setBroadcastMember(termId, included, terminals) {
      const list = activeTerminalList(terminals);
      const t = list.find(item => item.id === termId);
      if (included && isOpen(t)) broadcastIds.add(termId);
      else broadcastIds.delete(termId);
      syncBroadcast(list);
      return getState();
    }

    function getBroadcastTargets(sourceTermId, terminals) {
      const list = activeTerminalList(terminals);
      syncBroadcast(list);
      const source = list.find(t => t.id === sourceTermId);
      if (!isOpen(source)) return [];
      if (!broadcastEnabled || !broadcastIds.has(sourceTermId)) return [source];
      const targets = list.filter(t => isOpen(t) && broadcastIds.has(t.id));
      return targets.length ? targets : [source];
    }

    function getState() {
      return {
        splitMode,
        primaryTermId,
        secondaryTermId,
        focusedPane,
        broadcastEnabled,
        broadcastIds: [...broadcastIds],
      };
    }

    return {
      syncBroadcast,
      ensureSplitIntegrity,
      setSplitMode,
      focusPane,
      selectTab,
      migrateTerminalId,
      onTerminalClosed,
      getVisibleTerminalIds,
      toggleBroadcast,
      setBroadcastMember,
      getBroadcastTargets,
      getState,
    };
  }

  // ── 6. 断线自动重连状态机（指数退避 + 立即重连/取消 + 指纹变更阻断） ─────
  function createReconnectController({
    delays = DEFAULT_RECONNECT_DELAYS,
    tickMs = 250,
    onReconnect,
    onManualConnect,
    onStateChange = () => {},
  } = {}) {
    const backoff = Array.isArray(delays) && delays.length ? delays : DEFAULT_RECONNECT_DELAYS;
    let timer = null;
    let countdownTimer = null;
    let runToken = 0;
    let state = {
      status: 'idle', // 'idle' | 'waiting' | 'reconnecting' | 'blocked' | 'manual' | 'exhausted'
      profileId: null,
      oldSessionId: null,
      name: '',
      reason: '',
      hasSecret: false,
      attempt: 0,
      maxAttempts: backoff.length,
      nextRetryAt: 0,
      remainingMs: 0,
    };

    const emit = () => onStateChange({ ...state });

    function clearTimers() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
    }

    function reset(notify = true) {
      runToken++;
      clearTimers();
      state = {
        status: 'idle',
        profileId: null,
        oldSessionId: null,
        name: '',
        reason: '',
        hasSecret: false,
        attempt: 0,
        maxAttempts: backoff.length,
        nextRetryAt: 0,
        remainingMs: 0,
      };
      if (notify) emit();
    }

    function scheduleNextAttempt(token) {
      clearTimers();
      if (token !== runToken) return;
      if (state.attempt >= state.maxAttempts) {
        state = { ...state, status: 'exhausted', remainingMs: 0, nextRetryAt: 0 };
        emit();
        return;
      }
      const delay = backoff[Math.min(state.attempt, backoff.length - 1)];
      state = {
        ...state,
        status: 'waiting',
        attempt: state.attempt + 1,
        nextRetryAt: Date.now() + delay,
        remainingMs: delay,
      };
      emit();

      if (tickMs > 0) {
        countdownTimer = setInterval(() => {
          if (token !== runToken || state.status !== 'waiting') {
            clearInterval(countdownTimer);
            countdownTimer = null;
            return;
          }
          const left = Math.max(0, state.nextRetryAt - Date.now());
          if (left !== state.remainingMs) {
            state = { ...state, remainingMs: left };
            emit();
          }
        }, Math.min(tickMs, Math.max(10, delay)));
        countdownTimer.unref?.();
      }

      timer = setTimeout(() => {
        clearTimers();
        if (token !== runToken) return;
        void runAttempt(token);
      }, delay);
      timer.unref?.();
    }

    async function runAttempt(token) {
      if (token !== runToken || !state.profileId) return;
      state = { ...state, status: 'reconnecting', remainingMs: 0, nextRetryAt: 0 };
      emit();
      try {
        const result = await onReconnect(state.profileId, {
          oldSessionId: state.oldSessionId,
          attempt: state.attempt,
          isCancelled: () => token !== runToken,
        });
        if (token !== runToken || result?.cancelled) return;
        reset(true);
      } catch (error) {
        if (token !== runToken) return;
        const msg = String(error?.message || error || '重连失败');
        if (error?.hostChanged || error?.code === 'HOST_KEY_CHANGED' || /指纹/.test(msg)) {
          clearTimers();
          state = {
            ...state,
            status: 'blocked',
            reason: '主机指纹已变化，已停止自动重连',
            remainingMs: 0,
            nextRetryAt: 0,
          };
          emit();
          return;
        }
        state = { ...state, reason: msg };
        scheduleNextAttempt(token);
      }
    }

    function handleUnexpectedDisconnect(info) {
      if (!info || !info.unexpected || !info.profileId) return getState();
      clearTimers();
      const token = ++runToken;
      state = {
        status: 'idle',
        profileId: info.profileId,
        oldSessionId: info.sessionId || null,
        name: info.name || '远程服务器',
        reason: info.reason || '连接已断开',
        hasSecret: !!info.hasSecret,
        attempt: 0,
        maxAttempts: backoff.length,
        nextRetryAt: 0,
        remainingMs: 0,
      };
      if (info.hostChanged) {
        state = { ...state, status: 'blocked', reason: '主机指纹已变化，已停止自动重连' };
        emit();
        return getState();
      }
      if (!info.hasSecret) {
        state = { ...state, status: 'manual', reason: '连接已断开（未记住凭据，需手动输入后重连）' };
        emit();
        return getState();
      }
      scheduleNextAttempt(token);
      return getState();
    }

    async function reconnectNow() {
      if (!state.profileId || state.status === 'blocked' || state.status === 'reconnecting') return;
      if (!state.hasSecret) {
        const pid = state.profileId;
        const oldSid = state.oldSessionId;
        reset(true);
        if (typeof onManualConnect === 'function') await onManualConnect(pid, { oldSessionId: oldSid });
        return;
      }
      clearTimers();
      const token = ++runToken;
      if (state.status === 'exhausted') state = { ...state, attempt: 1 };
      else if (state.attempt === 0) state = { ...state, attempt: 1 };
      await runAttempt(token);
    }

    function cancel() {
      if (state.status === 'idle') return;
      reset(true);
    }

    function clearForProfile(profileId) {
      if (state.profileId && state.profileId === profileId) reset(true);
    }

    function clearForSession(sessionId) {
      if (state.oldSessionId && state.oldSessionId === sessionId) reset(true);
    }

    function getState() {
      return { ...state };
    }

    return {
      handleUnexpectedDisconnect,
      reconnectNow,
      cancel,
      clearForProfile,
      clearForSession,
      reset,
      getState,
    };
  }

  // ── 7. 渲染层界面绑定（由 remote-panel.js 在 init() 中挂载） ──────────────
  function mount(host) {
    const q = id => document.getElementById(id);
    const workspace = createWorkspaceState();

    // 查找状态
    const searchState = {
      open: false,
      query: '',
      caseSensitive: false,
      regex: false,
      matches: [],
      index: -1,
      error: '',
    };

    // 片段状态
    const snippetState = {
      open: false,
      loaded: false,
      loading: false,
      snippets: [],
      version: '',
      scopeFilter: 'all',
      query: '',
      editingId: null, // null = 列表模式; '' = 新建; '<id>' = 编辑
    };

    // 自动重连控制器
    const reconnect = createReconnectController({
      onReconnect: async (profileId, meta) => {
        const result = await host.call('connect', profileId, {});
        if (meta.isCancelled()) {
          void host.call('disconnect', result.id).catch(() => {});
          return { cancelled: true };
        }
        await host.onReconnected(result, meta.oldSessionId);
        return { ok: true };
      },
      onManualConnect: async (profileId, meta) => {
        await host.onManualReconnect(profileId, meta.oldSessionId);
      },
      onStateChange: renderReconnectBar,
    });

    function getActiveTerm() {
      const id = host.getActiveTermId();
      return id ? host.getTerminals().get(id) : null;
    }

    // ── 查找栏 ──
    function renderFindBar() {
      const bar = q('remote-terminal-find');
      if (!bar) return;
      bar.hidden = !searchState.open;
      bar.classList.toggle('hidden', !searchState.open);
      const countEl = q('remote-find-count');
      const inputEl = q('remote-find-input');
      const caseBtn = q('remote-find-case');
      const regexBtn = q('remote-find-regex');
      if (caseBtn) caseBtn.setAttribute('aria-pressed', String(searchState.caseSensitive));
      if (regexBtn) regexBtn.setAttribute('aria-pressed', String(searchState.regex));
      if (inputEl) inputEl.classList.toggle('is-invalid', !!searchState.error);
      if (countEl) {
        if (searchState.error) {
          countEl.textContent = searchState.error;
          countEl.classList.add('is-error');
        } else {
          countEl.classList.remove('is-error');
          if (!searchState.query) countEl.textContent = '';
          else if (!searchState.matches.length) countEl.textContent = '0 / 0';
          else countEl.textContent = `第 ${searchState.index + 1} / ${searchState.matches.length} 个`;
        }
      }
      const hasMatches = searchState.matches.length > 0;
      const prevBtn = q('remote-find-prev');
      const nextBtn = q('remote-find-next');
      if (prevBtn) prevBtn.disabled = !hasMatches;
      if (nextBtn) nextBtn.disabled = !hasMatches;
    }

    function runSearch({ jump = true, preserveIndex = false } = {}) {
      const t = getActiveTerm();
      const inputEl = q('remote-find-input');
      if (inputEl) searchState.query = inputEl.value;
      if (!t || !t.term || !searchState.query) {
        searchState.matches = [];
        searchState.index = -1;
        searchState.error = '';
        if (!searchState.query) t?.term?.clearSelection?.();
        renderFindBar();
        return;
      }
      const { matches, error } = findBufferMatches(
        t.term.buffer?.active,
        searchState.query,
        { caseSensitive: searchState.caseSensitive, regex: searchState.regex },
        t.term.cols || 80
      );
      searchState.matches = matches;
      searchState.error = error;
      if (!matches.length) {
        searchState.index = -1;
        t.term.clearSelection?.();
      } else {
        if (preserveIndex && searchState.index >= 0 && searchState.index < matches.length) {
          // 保持当前位置
        } else {
          searchState.index = 0;
        }
        if (jump) jumpToBufferMatch(t.term, matches[searchState.index]);
      }
      renderFindBar();
    }

    function stepSearch(delta) {
      const t = getActiveTerm();
      if (!t || !t.term) return;
      if (!searchState.matches.length && searchState.query) runSearch({ jump: false });
      if (!searchState.matches.length) { renderFindBar(); return; }
      const n = searchState.matches.length;
      searchState.index = ((searchState.index < 0 ? 0 : searchState.index) + delta % n + n) % n;
      jumpToBufferMatch(t.term, searchState.matches[searchState.index]);
      renderFindBar();
    }

    function openFind() {
      const t = getActiveTerm();
      if (!t) {
        host.notify('请先连接并打开终端后再查找', true);
        return;
      }
      searchState.open = true;
      const inputEl = q('remote-find-input');
      const sel = t.term?.getSelection?.();
      if (inputEl && sel && !sel.includes('\n') && sel.length <= 120) {
        inputEl.value = sel;
        searchState.query = sel;
      }
      renderFindBar();
      host.requestFit();
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
      }
      if (searchState.query) runSearch({ jump: true });
    }

    function closeFind({ focusTerm = true } = {}) {
      if (!searchState.open) return;
      searchState.open = false;
      renderFindBar();
      host.requestFit();
      if (focusTerm) getActiveTerm()?.term?.focus?.();
    }

    // ── 重连状态条 ──
    function renderReconnectBar(st = reconnect.getState()) {
      const bar = q('remote-reconnect-bar');
      if (!bar) return;
      if (!st || st.status === 'idle') {
        bar.hidden = true;
        bar.classList.add('hidden');
        bar.innerHTML = '';
        host.requestFit();
        return;
      }
      bar.hidden = false;
      bar.classList.remove('hidden');
      bar.dataset.status = st.status;
      const sec = Math.max(1, Math.ceil((st.remainingMs || 0) / 1000));
      let text = '';
      if (st.status === 'waiting') {
        text = `${st.name} 连接已断开（${st.reason}）· ${sec}s 后自动重连（第 ${st.attempt}/${st.maxAttempts} 次）`;
      } else if (st.status === 'reconnecting') {
        text = `正在重连 ${st.name}（第 ${st.attempt}/${st.maxAttempts} 次）…`;
      } else if (st.status === 'blocked') {
        text = `${st.name}：${st.reason}`;
      } else if (st.status === 'manual') {
        text = `${st.name}：${st.reason}`;
      } else if (st.status === 'exhausted') {
        text = `${st.name} 自动重连失败（已尝试 ${st.maxAttempts} 次）：${st.reason}`;
      }
      const canNow = st.status !== 'blocked' && st.status !== 'reconnecting';
      const cancelLabel = st.status === 'blocked' ? '关闭' : '取消';
      bar.innerHTML =
        `<span class="remote-reconnect-ic" aria-hidden="true"><svg class="ic" viewBox="0 0 16 16"><path d="M13 7a5 5 0 1 0-1 4M13 3v4H9"/></svg></span>`
        + `<span class="remote-reconnect-msg" title="${escHtml(text)}">${escHtml(text)}</span>`
        + `<span class="remote-reconnect-actions">`
        + (canNow ? `<button type="button" class="vt-btn remote-reconnect-now" data-reconnect-act="now">立即重连</button>` : '')
        + `<button type="button" class="vt-btn" data-reconnect-act="cancel">${cancelLabel}</button>`
        + `</span>`;
      host.requestFit();
    }

    // ── 广播警示横幅 + 工具栏同步 ──
    function renderBroadcastBanner() {
      const banner = q('remote-broadcast-banner');
      const ws = workspace.syncBroadcast(host.getTerminals());
      const btn = q('remote-term-broadcast');
      const liveTerms = [...host.getTerminals().values()].filter(t => !t.closed);
      if (btn) {
        btn.disabled = !liveTerms.length;
        btn.setAttribute('aria-pressed', String(ws.broadcastEnabled));
        btn.classList.toggle('is-active', ws.broadcastEnabled);
        btn.classList.toggle('is-warning', ws.broadcastEnabled);
      }
      if (!banner) return;
      if (!ws.broadcastEnabled) {
        banner.hidden = true;
        banner.classList.add('hidden');
        banner.innerHTML = '';
        host.requestFit();
        return;
      }
      banner.hidden = false;
      banner.classList.remove('hidden');
      const count = ws.broadcastIds.length;
      const pills = liveTerms.map((t, i) => {
        const included = ws.broadcastIds.includes(t.id);
        return `<button type="button" class="remote-bc-pill${included ? ' is-in' : ''}" data-bc-term="${escHtml(t.id)}" aria-pressed="${included}" title="${included ? '点击移出广播组' : '点击纳入广播组'}">${escHtml(t.name)} · ${i + 1}</button>`;
      }).join('');
      banner.innerHTML =
        `<span class="remote-bc-msg"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2 1.8 13.4h12.4z"/><path d="M8 6.4v3.4"/><circle class="fill" cx="8" cy="11.6" r=".7"/></svg>`
        + `<span>⚠ 广播模式开启中：输入将同时发送到 <strong>${count}</strong> 个激活终端</span></span>`
        + (pills ? `<span class="remote-bc-pills">${pills}</span>` : '')
        + `<button type="button" class="vt-btn remote-bc-stop" data-bc-act="off">关闭广播</button>`;
      host.requestFit();
    }

    function syncTerminalTools() {
      const ws = workspace.getState();
      const hasAny = host.getTerminals().size > 0;
      const activeTerm = getActiveTerm();
      const splitH = q('remote-term-split-h');
      const splitV = q('remote-term-split-v');
      const splitSingle = q('remote-term-split-single');
      const findBtn = q('remote-term-find-btn');
      const snipBtn = q('remote-term-snippets-btn');
      if (splitH) {
        splitH.disabled = !hasAny;
        splitH.setAttribute('aria-pressed', String(ws.splitMode === 'horizontal'));
        splitH.classList.toggle('is-active', ws.splitMode === 'horizontal');
      }
      if (splitV) {
        splitV.disabled = !hasAny;
        splitV.setAttribute('aria-pressed', String(ws.splitMode === 'vertical'));
        splitV.classList.toggle('is-active', ws.splitMode === 'vertical');
      }
      if (splitSingle) {
        splitSingle.hidden = ws.splitMode === 'single';
        splitSingle.classList.toggle('hidden', ws.splitMode === 'single');
      }
      if (findBtn) {
        findBtn.disabled = !activeTerm;
        findBtn.setAttribute('aria-pressed', String(searchState.open));
        findBtn.classList.toggle('is-active', searchState.open);
      }
      if (snipBtn) {
        snipBtn.setAttribute('aria-pressed', String(snippetState.open));
        snipBtn.classList.toggle('is-active', snippetState.open);
      }
      const panesEl = q('remote-terminal-panes');
      if (panesEl) {
        panesEl.dataset.split = ws.splitMode;
      }
      renderBroadcastBanner();
    }

    // ── 快捷命令片段抽屉 ──
    async function loadSnippets(force = false) {
      if (snippetState.loading) return;
      if (snippetState.loaded && !force) return;
      snippetState.loading = true;
      renderSnippetsDrawer();
      try {
        const res = await host.call('snippetsLoad');
        snippetState.snippets = Array.isArray(res?.snippets) ? res.snippets : [];
        snippetState.version = res?.version || '';
        snippetState.loaded = true;
      } catch (error) {
        host.notify('读取命令片段失败：' + (error?.message || error), true);
      } finally {
        snippetState.loading = false;
        renderSnippetsDrawer();
      }
    }

    function renderSnippetsDrawer() {
      const drawer = q('remote-snippets-drawer');
      if (!drawer) return;
      drawer.hidden = !snippetState.open;
      drawer.classList.toggle('hidden', !snippetState.open);
      if (!snippetState.open) return;

      const selectedProfile = host.getSelectedProfile();
      const pid = selectedProfile?.id || '';
      const scopeTabs = [
        ['all', '全部'],
        ['global', '全局'],
        ['profile', '当前服务器'],
      ];

      if (snippetState.editingId !== null) {
        const editing = snippetState.editingId
          ? snippetState.snippets.find(s => s.id === snippetState.editingId)
          : null;
        const formScope = editing?.scope || (snippetState.scopeFilter === 'profile' && pid ? 'profile' : 'global');
        const formPid = editing?.profileId || pid;
        drawer.innerHTML =
          `<div class="remote-snip-head">`
          + `<strong>${editing ? '编辑命令片段' : '新建命令片段'}</strong>`
          + `<button type="button" class="x" data-snip-act="cancel-form" aria-label="返回列表"><svg class="ic" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>`
          + `</div>`
          + `<form class="remote-snip-form" id="remote-snip-form">`
          + `<label>名称<input name="title" required maxlength="120" autocomplete="off" placeholder="例如：查看 Nginx 错误日志" value="${escHtml(editing?.title || '')}"></label>`
          + `<label>命令<textarea name="command" rows="4" required spellcheck="false" placeholder="例如：tail -n 100 /var/log/nginx/error.log">${escHtml(editing?.command || '')}</textarea></label>`
          + `<div class="remote-snip-form-row">`
          + `<label>分类<input name="category" list="remote-snip-cats" maxlength="40" autocomplete="off" value="${escHtml(editing?.category || '常用')}"><datalist id="remote-snip-cats"><option value="常用"><option value="日志"><option value="Docker"><option value="系统"><option value="网络"></datalist></label>`
          + `<label>归属范围<select name="scope"><option value="global"${formScope === 'global' ? ' selected' : ''}>全局</option><option value="profile"${formScope === 'profile' ? ' selected' : ''}${!formPid ? ' disabled' : ''}>当前服务器${selectedProfile ? '（' + escHtml(selectedProfile.name) + '）' : ''}</option></select></label>`
          + `</div>`
          + `<label class="remote-snip-check"><input type="checkbox" name="autoRun"${editing?.autoRun === true ? ' checked' : ''}><span>点击后直接回车执行</span><small>默认关闭：仅填入终端命令行等待手动回车确认</small></label>`
          + `<div class="remote-snip-form-foot"><button type="button" class="tb-btn" data-snip-act="cancel-form">取消</button><button type="submit" class="tb-btn remote-primary">保存</button></div>`
          + `</form>`;
        const form = q('remote-snip-form');
        if (form) {
          form.onsubmit = async ev => {
            ev.preventDefault();
            const fd = new FormData(form);
            const scope = String(fd.get('scope') || 'global');
            const payload = {
              id: editing?.id || undefined,
              title: String(fd.get('title') || ''),
              command: String(fd.get('command') || ''),
              category: String(fd.get('category') || '常用'),
              scope,
              profileId: scope === 'profile' ? (editing?.profileId || pid) : '',
              autoRun: form.elements.autoRun.checked,
            };
            try {
              const saved = await host.call('snippetsSave', payload, snippetState.version);
              snippetState.snippets = saved.snippets;
              snippetState.version = saved.version;
              snippetState.editingId = null;
              renderSnippetsDrawer();
            } catch (error) {
              if (/已变化/.test(error?.message || '')) await loadSnippets(true);
              host.notify(error?.message || '保存失败', true);
            }
          };
          form.elements.title?.focus();
        }
        return;
      }

      const items = filterSnippets(snippetState.snippets, {
        scopeFilter: snippetState.scopeFilter,
        profileId: pid,
        query: snippetState.query,
      });

      const listHtml = snippetState.loading
        ? '<div class="remote-empty">正在加载命令片段…</div>'
        : items.length
          ? items.map(s => {
            const isAuto = s.autoRun === true;
            const runIcon = isAuto
              ? '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M9 2L4.5 9H8l-1 5L11.5 7H8z"/></svg>'
              : '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4l4 4-4 4M8.5 12H13"/></svg>';
            const modeTitle = isAuto ? '点击立即回车执行' : '点击仅填入命令行（不自动执行）';
            const modeText = isAuto ? '自动执行' : '仅填入';
            return `<div class="remote-snip-item" data-snip-id="${escHtml(s.id)}">`
              + `<button type="button" class="remote-snip-run" data-snip-run="${escHtml(s.id)}" title="${modeTitle}">`
              + `<span class="remote-snip-row-top">`
              + `<strong class="remote-snip-title">${escHtml(s.title)}</strong>`
              + `<span class="remote-snip-mode${isAuto ? ' is-auto' : ''}" title="${modeTitle}">${runIcon}<em>${modeText}</em></span>`
              + `</span>`
              + `<code class="remote-snip-cmd">${escHtml(s.command)}</code>`
              + `<span class="remote-snip-meta"><span>${escHtml(s.category || '常用')}</span><span>${s.scope === 'profile' ? '当前服务器' : '全局'}</span></span>`
              + `</button>`
              + `<span class="remote-snip-ops">`
              + `<button type="button" class="vt-btn" data-snip-edit="${escHtml(s.id)}" title="编辑" aria-label="编辑片段"><svg class="ic" viewBox="0 0 16 16"><path d="M11.2 2.6l2.2 2.2-7.6 7.6-2.9.7.7-2.9z"/></svg></button>`
              + `<button type="button" class="vt-btn danger" data-snip-del="${escHtml(s.id)}" title="删除" aria-label="删除片段"><svg class="ic" viewBox="0 0 16 16"><path d="M3.4 4.4h9.2M6.2 4.4V2.8h3.6v1.6M4.6 4.4l.6 8.8h5.6l.6-8.8"/></svg></button>`
              + `</span>`
              + `</div>`;
          }).join('')
          : `<div class="remote-empty">${snippetState.scopeFilter === 'profile' && !pid ? '请先在左侧选择一台服务器。' : '暂无匹配的命令片段，点击右上角「新建」添加。'}</div>`;

      drawer.innerHTML =
        `<div class="remote-snip-head">`
        + `<strong>命令片段</strong>`
        + `<button type="button" class="tb-btn remote-primary" data-snip-act="new">新建</button>`
        + `<button type="button" class="x" data-snip-act="close" aria-label="关闭片段面板"><svg class="ic" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>`
        + `</div>`
        + `<div class="remote-snip-scopes" role="tablist">${scopeTabs.map(([k, label]) =>
          `<button type="button" class="remote-snip-scope${snippetState.scopeFilter === k ? ' active' : ''}" data-snip-scope="${k}" role="tab" aria-selected="${snippetState.scopeFilter === k}"${k === 'profile' && !pid ? ' disabled title="请先选择服务器"' : ''}>${label}</button>`
        ).join('')}</div>`
        + `<div class="remote-snip-search-wrap"><input id="remote-snip-search" type="search" placeholder="按标题、命令或分类过滤…" value="${escHtml(snippetState.query)}" aria-label="过滤命令片段"></div>`
        + `<div class="remote-snip-list">${listHtml}</div>`;

      const searchEl = q('remote-snip-search');
      if (searchEl) {
        searchEl.oninput = () => {
          snippetState.query = searchEl.value;
          const pos = searchEl.selectionStart;
          renderSnippetsDrawer();
          const next = q('remote-snip-search');
          if (next) {
            next.focus();
            try { next.setSelectionRange(pos, pos); } catch {}
          }
        };
      }
    }

    async function runSnippetById(id) {
      const s = snippetState.snippets.find(item => item.id === id);
      if (!s) return;
      const active = getActiveTerm();
      if (!active || active.closed || !active.opened || !host.isSessionConnected(active.sid)) {
        host.notify('请先连接服务器并打开终端后再使用命令片段', true);
        return;
      }
      const payload = buildSnippetInputPayload(s);
      const targets = workspace.getBroadcastTargets(active.id, host.getTerminals());
      await Promise.all(targets.map(t => host.sendToTerminal(t, payload)));
      active.term?.focus?.();
    }

    function openSnippets(forceState) {
      const next = typeof forceState === 'boolean' ? forceState : !snippetState.open;
      snippetState.open = next;
      if (!next) snippetState.editingId = null;
      renderSnippetsDrawer();
      syncTerminalTools();
      if (next) void loadSnippets();
    }

    // ── DOM 事件绑定 ──
    function bindDom() {
      q('remote-term-find-btn')?.addEventListener('click', () => {
        if (searchState.open) closeFind();
        else openFind();
      });
      q('remote-term-snippets-btn')?.addEventListener('click', () => openSnippets());
      q('remote-term-split-h')?.addEventListener('click', async () => {
        await host.toggleSplit('horizontal');
      });
      q('remote-term-split-v')?.addEventListener('click', async () => {
        await host.toggleSplit('vertical');
      });
      q('remote-term-split-single')?.addEventListener('click', async () => {
        await host.toggleSplit('single');
      });
      q('remote-term-broadcast')?.addEventListener('click', () => {
        workspace.toggleBroadcast(host.getTerminals());
        renderBroadcastBanner();
        host.renderTerminalsOnly();
      });

      const findInput = q('remote-find-input');
      if (findInput) {
        findInput.addEventListener('input', () => runSearch({ jump: true }));
        findInput.addEventListener('keydown', event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            stepSearch(event.shiftKey ? -1 : 1);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closeFind();
          }
        });
      }
      q('remote-find-prev')?.addEventListener('click', () => stepSearch(-1));
      q('remote-find-next')?.addEventListener('click', () => stepSearch(1));
      q('remote-find-case')?.addEventListener('click', () => {
        searchState.caseSensitive = !searchState.caseSensitive;
        runSearch({ jump: true });
      });
      q('remote-find-regex')?.addEventListener('click', () => {
        searchState.regex = !searchState.regex;
        runSearch({ jump: true });
      });
      q('remote-find-close')?.addEventListener('click', () => closeFind());

      q('remote-reconnect-bar')?.addEventListener('click', event => {
        const act = event.target.closest('[data-reconnect-act]')?.dataset.reconnectAct;
        if (act === 'now') void reconnect.reconnectNow();
        else if (act === 'cancel') reconnect.cancel();
      });

      q('remote-broadcast-banner')?.addEventListener('click', event => {
        if (event.target.closest('[data-bc-act="off"]')) {
          workspace.toggleBroadcast(host.getTerminals(), false);
          renderBroadcastBanner();
          host.renderTerminalsOnly();
          return;
        }
        const termId = event.target.closest('[data-bc-term]')?.dataset.bcTerm;
        if (termId) {
          const st = workspace.getState();
          workspace.setBroadcastMember(termId, !st.broadcastIds.includes(termId), host.getTerminals());
          renderBroadcastBanner();
          host.renderTerminalsOnly();
        }
      });

      q('remote-snippets-drawer')?.addEventListener('click', async event => {
        const act = event.target.closest('[data-snip-act]')?.dataset.snipAct;
        if (act === 'close') { openSnippets(false); return; }
        if (act === 'new') { snippetState.editingId = ''; renderSnippetsDrawer(); return; }
        if (act === 'cancel-form') { snippetState.editingId = null; renderSnippetsDrawer(); return; }

        const scope = event.target.closest('[data-snip-scope]')?.dataset.snipScope;
        if (scope) { snippetState.scopeFilter = scope; renderSnippetsDrawer(); return; }

        const runId = event.target.closest('[data-snip-run]')?.dataset.snipRun;
        if (runId) { await runSnippetById(runId); return; }

        const editId = event.target.closest('[data-snip-edit]')?.dataset.snipEdit;
        if (editId) { snippetState.editingId = editId; renderSnippetsDrawer(); return; }

        const delId = event.target.closest('[data-snip-del]')?.dataset.snipDel;
        if (delId) {
          const target = snippetState.snippets.find(s => s.id === delId);
          if (!target) return;
          const ok = await host.confirm('删除命令片段', '确定删除片段「' + escHtml(target.title) + '」？删除后不可恢复。');
          if (!ok) return;
          try {
            const res = await host.call('snippetsRemove', delId, snippetState.version);
            snippetState.snippets = res.snippets;
            snippetState.version = res.version;
            renderSnippetsDrawer();
          } catch (error) {
            if (/已变化/.test(error?.message || '')) await loadSnippets(true);
            host.notify(error?.message || '删除片段失败', true);
          }
        }
      });

      q('remote-snippets-drawer')?.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (snippetState.editingId !== null) {
            snippetState.editingId = null;
            renderSnippetsDrawer();
          } else {
            openSnippets(false);
          }
        }
      });

      // 工作区内拦截 Ctrl+F（避免落到全局 Viewer.openFind）
      q('remote-main')?.addEventListener('keydown', event => {
        if (!host.isTerminalModeVisible() || host.hasModalOpen()) return;
        if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
          event.preventDefault();
          event.stopPropagation();
          openFind();
        }
      });

      syncTerminalTools();
    }

    return {
      workspace,
      reconnect,
      bindDom,
      openFind,
      closeFind,
      runSearch,
      stepSearch,
      openSnippets,
      loadSnippets,
      renderSnippetsDrawer,
      renderBroadcastBanner,
      renderReconnectBar,
      syncTerminalTools,
      onActiveTerminalChanged() {
        if (searchState.open) runSearch({ jump: false });
        syncTerminalTools();
      },
      onProfileChanged() {
        if (snippetState.open) renderSnippetsDrawer();
      },
      getSearchState: () => ({ ...searchState, matchesCount: searchState.matches.length }),
      getSnippetState: () => ({ ...snippetState, snippets: snippetState.snippets.slice() }),
    };
  }

  const api = {
    DEFAULT_RECONNECT_DELAYS,
    readPhysicalLine,
    readLogicalLines,
    buildSearchMatcher,
    findBufferMatches,
    jumpToBufferMatch,
    extractUrlsFromText,
    buildLineLinks,
    attachTerminalLinks,
    buildSnippetInputPayload,
    filterSnippets,
    createWorkspaceState,
    createReconnectController,
    mount,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.RemoteTerminalPlus = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
