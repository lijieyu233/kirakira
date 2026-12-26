const path = require('node:path');
const { createMediaReader, isMediaItem, mediaLabel } = require('./codex-media');
const { readAsyncQuestion, readAsyncAnswers } = require('./codex-questions');

const nativeId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const myideInputId = /^myide-input-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const inputId = value => typeof value === 'string' && myideInputId.test(value) ? value : undefined;
const accountThreads = {
  currentAccountOnly: true,
  useStateDbOnly: true,
  sourceKinds: ['cli', 'vscode', 'appServer'],
  sortKey: 'updated_at',
};
const maxThreadPages = 10;
const maxHistoryPages = 6;
const maxMessages = 120;
const maxHistoryChars = 600000;
const maxToolOutputChars = 4000;
const maxToolItems = 32;
const sensitiveKeyRe = /^(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|token|password|secret|authorization)$/i;

function sanitizeForLog(value, depth = 0) {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value;
  if (depth >= 4) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 50).map(item => sanitizeForLog(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 50)) {
      out[k] = sensitiveKeyRe.test(k) ? '[redacted]' : sanitizeForLog(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

function safeSerialize(value) {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  try { return JSON.stringify(sanitizeForLog(value)) || ''; }
  catch { return String(value); }
}

function joinTextParts(value) {
  if (typeof value === 'string') return value.trim();
  if (!Array.isArray(value)) return '';
  return value.filter(part => typeof part === 'string' && part.trim()).map(part => part.trim()).join('\n\n');
}

function extractUsage(thread) {
  const raw = thread?.tokenUsage ?? thread?.usage;
  if (!raw || typeof raw !== 'object') return undefined;
  const last = raw.last || raw.lastTokenUsage;
  const total = raw.total || raw.totalTokenUsage;
  const rawUsed = last?.totalTokens ?? last?.inputTokens ?? total?.totalTokens ?? total?.inputTokens ?? raw.used;
  const rawSize = raw.modelContextWindow ?? raw.size ?? raw.contextWindow;
  const used = rawUsed === null || rawUsed === undefined || rawUsed === '' ? NaN : Number(rawUsed);
  const size = rawSize === null || rawSize === undefined || rawSize === '' ? NaN : Number(rawSize);
  if (Number.isFinite(used) && used >= 0 && Number.isFinite(size) && size > 0) {
    return { sessionUpdate: 'usage_update', used, size };
  }
  return undefined;
}

function clipText(value, max = maxToolOutputChars) {
  return typeof value === 'string' && max > 0 ? value.slice(0, max) : '';
}

function normalizeStatus(item, defaultStatus = 'failed') {
  if (item?.status === 'inProgress') return 'in_progress';
  if (item?.status === 'completed') return 'completed';
  if (item?.status === 'failed') return 'failed';
  return defaultStatus;
}

function isProjectThread(thread) {
  return typeof thread?.id === 'string' && nativeId.test(thread.id) &&
    typeof thread.cwd === 'string' && path.isAbsolute(thread.cwd) &&
    !thread.ephemeral && !thread.parentThreadId;
}

function threadSummary(thread) {
  const name = typeof thread.name === 'string' ? thread.name.trim() : '';
  let title = name || (typeof thread.preview === 'string' ? thread.preview : '');
  if (!name && title.startsWith('# Files mentioned by the user:') && title.includes('## My request:')) {
    title = title.slice(title.indexOf('## My request:') + '## My request:'.length).trim() || thread.cwd;
  }
  return {
    threadId: thread.id,
    projectId: typeof thread.projectId === 'string' ? thread.projectId : null,
    rootDir: path.normalize(thread.cwd),
    title: title?.replace(/\s+/g, ' ').trim().slice(0, 120) || '未命名会话',
    ts: (thread.recencyAt ?? thread.updatedAt ?? thread.createdAt ?? 0) * 1000,
  };
}

async function pages(request, method, params, limit, cap, onPage) {
  const cursors = new Set();
  let cursor;
  for (let page = 0; page < cap; page++) {
    const result = await request(method, { ...params, limit, ...(cursor ? { cursor } : {}) });
    if (!Array.isArray(result?.data)) throw Error('Codex 返回的会话分页格式不兼容');
    if (await onPage(result.data) === false) return;
    cursor = result.nextCursor;
    if (!cursor) return;
    if (typeof cursor !== 'string' || cursors.has(cursor)) throw Error('Codex 会话分页游标无效');
    cursors.add(cursor);
  }
}

const provisionalProjectKey = 'myide.provisional-project';

async function listProjects(request) {
  const projects = new Map();
  try {
    await pages(request, 'project/list', { sortKey: 'position' }, 100, maxThreadPages, data => {
      for (const project of data) {
        if (typeof project?.id !== 'string' || !project.id || typeof project.name !== 'string' || projects.has(project.id)) continue;
        const roots = (Array.isArray(project.roots) ? project.roots : [])
          .map(root => root?.path).filter(root => typeof root === 'string' && path.isAbsolute(root))
          .map(root => path.normalize(root));
        projects.set(project.id, { id: project.id, title: project.name, roots,
          ...(project.metadata?.[provisionalProjectKey] === '1' ? { provisional: true } : {}) });
      }
    });
  } catch (error) {
    // Older app-servers can still show recent threads without a project registry.
    if (error.code !== -32601) throw error;
  }
  return [...projects.values()];
}

async function listProjectThreads(request, archived = false) {
  const threads = new Map();
  await pages(request, 'thread/list', { ...accountThreads, archived }, 100, maxThreadPages, data => {
    for (const thread of data) {
      if (isProjectThread(thread) && !threads.has(thread.id)) {
        threads.set(thread.id, { ...threadSummary(thread), archived, rolloutPath: thread.path,
          historyMode: thread.historyMode, updatedAt: thread.updatedAt, running: !archived && thread.status?.type === 'active' });
      }
    }
  });
  return [...threads.values()];
}

async function findProjectThread(request, threadId, archived = false) {
  if (typeof threadId !== 'string' || !nativeId.test(threadId)) throw Error('Codex 会话身份无效');
  const listed = await request('thread/list', { ...accountThreads, includedThreadIds: [threadId], limit: 1, archived });
  return listed?.data?.find(thread => thread.id === threadId && isProjectThread(thread));
}

async function readProjectThread(request, threadId, archived = false) {
  if (!await findProjectThread(request, threadId, archived)) {
    throw Error('当前 Codex 账号的目录中找不到此会话');
  }
  const { thread } = await request('thread/read', { threadId, includeTurns: false });
  if (!isProjectThread(thread) || thread.id !== threadId) throw Error('Codex 会话身份不匹配');
  return thread;
}

function assertIdle(thread, latestTurn) {
  if (thread.status?.type === 'active' || latestTurn?.status === 'inProgress') {
    throw Object.assign(Error('此 Codex 会话仍在运行，请等当前轮次结束'), { kind: 'threadBusy' });
  }
}

async function readLatestTurn(request, thread) {
  if (thread.historyMode === 'paginated') {
    const result = await request('thread/turns/list', { threadId: thread.id, limit: 1, sortDirection: 'desc', itemsView: 'notLoaded' });
    if (!Array.isArray(result?.data)) throw Error('无法核对 Codex 会话的最新轮次');
    return { thread, turn: result.data[0] };
  } else {
    const result = await request('thread/read', { threadId: thread.id, includeTurns: true });
    if (result.thread?.id !== thread.id || !Array.isArray(result.thread.turns)) throw Error('无法核对 Codex 会话的最新轮次');
    return { thread: result.thread, turn: result.thread.turns.at(-1) };
  }
}

async function assertThreadIdle(request, thread) {
  assertIdle(thread);
  const latest = await readLatestTurn(request, thread);
  assertIdle(latest.thread, latest.turn);
}

function activityTitle(summary) {
  const text = Array.isArray(summary) ? summary.findLast(part => typeof part === 'string' && part.trim()) : summary;
  if (typeof text !== 'string') return '';
  const line = text.trim().split(/\r?\n/, 1)[0];
  return (line.match(/^\s*\*\*(.+?)\*\*/)?.[1] || line.replace(/^(?:#+|[-*])\s+/, '')).trim().slice(0, 120);
}

async function readMessages(request, thread, redact) {
  let chars = 0, commands = 0, fileChanges = 0, otherTools = 0, titles = 0, deferredReads = 0, activity = '', activityId = '', latestTurn, inLatestTurn = true, runningCommand = false;
  let usage = extractUsage(thread);
  const messages = [], readMedia = createMediaReader();
  const asyncQuestions = [], answered = new Map();
  let latestQuestionId;
  const append = async (item, turnId) => {
    if (!item) return true;
    latestTurn ??= turnId;
    const latest = inLatestTurn && turnId === latestTurn;
    if (latest && item.type === 'userMessage') inLatestTurn = false;
    if (latest && item.type === 'commandExecution' && item.status === 'inProgress') runningCommand = true;
    if (item.type === 'reasoning') {
      if (titles >= 32) return true;
      const summaryText = redact(joinTextParts(item.summary));
      const contentText = redact(joinTextParts(item.content));
      const label = redact(activityTitle(item.summary)) || redact(activityTitle(contentText));
      const id = typeof item.id === 'string' ? item.id.slice(0, 200) : '';
      const full = contentText.length >= summaryText.length ? contentText : summaryText;
      if ((!label && !full) || !id) return true;
      const displayLabel = label || full.slice(0, 120);
      if (latest && !activityId) { activity = displayLabel; activityId = id; }
      const budget = Math.min(maxToolOutputChars, Math.max(0, maxHistoryChars - chars));
      const detail = full.length > displayLabel.length && budget > 0 ? clipText(full, budget) : '';
      messages.push({ role: 'assistant', content: '', _codexActivity: { id, label: displayLabel, turnId, ...(detail ? { text: detail } : {}) } });
      chars += detail.length;
      titles++;
      return messages.length < maxMessages && chars < maxHistoryChars;
    }
    const imgs = await readMedia(item);
    if (imgs.length && item.type !== 'userMessage') {
      const _codexMedia = mediaLabel(item, imgs.length);
      messages.push({ role: 'assistant', content: '', _imgs: imgs, _codexMedia, _codexMediaId: item.id });
      return messages.length < maxMessages;
    }
    if (item?.type === 'commandExecution' && typeof item.id === 'string' && typeof item.command === 'string') {
      if (commands >= maxToolItems) return true;
      const command = redact(item.command).slice(0, 1600);
      const status = normalizeStatus(item);
      const outputBudget = Math.min(maxToolOutputChars, Math.max(0, maxHistoryChars - chars));
      const output = typeof item.aggregatedOutput === 'string' && item.aggregatedOutput && outputBudget > 0
        ? clipText(redact(item.aggregatedOutput), outputBudget) : '';
      messages.push({ role: 'assistant', content: '', _codexCommand: JSON.stringify([item.id, status, command]),
        _dshTimeline: [{ kind: 'tool', call: { id: item.id, name: 'commandExecution', args: { command } }, status, ...(output ? { output } : {}), turnId }] });
      chars += output.length;
      commands++;
      return messages.length < maxMessages && chars < maxHistoryChars;
    }
    if (item?.type === 'fileChange' && typeof item.id === 'string' && item.id) {
      if (fileChanges >= maxToolItems) return true;
      const rawChanges = Array.isArray(item.changes) ? item.changes : [];
      const files = rawChanges.slice(0, 50)
        .map(change => typeof change?.path === 'string' ? redact(change.path).slice(0, 500) : '')
        .filter(Boolean);
      const diffText = rawChanges.slice(0, 50)
        .map(change => {
          const filePath = typeof change?.path === 'string' ? redact(change.path).slice(0, 500) : '';
          const kind = typeof change?.kind === 'string' ? change.kind
            : typeof change?.kind?.type === 'string' ? change.kind.type : '';
          const diff = typeof change?.diff === 'string' ? change.diff : '';
          if (!filePath && !diff) return '';
          const header = [kind, filePath].filter(Boolean).join(' ');
          return header && diff ? `${header}\n${diff}` : (diff || header);
        })
        .filter(Boolean)
        .join('\n\n');
      const outputBudget = Math.min(maxToolOutputChars, Math.max(0, maxHistoryChars - chars));
      const output = diffText && outputBudget > 0 ? clipText(redact(diffText), outputBudget) : '';
      const status = normalizeStatus(item);
      messages.push({ role: 'assistant', content: '',
        _dshTimeline: [{ kind: 'tool', call: { id: item.id, name: 'fileChange', args: { files } }, status, ...(output ? { output } : {}), turnId }] });
      chars += output.length;
      fileChanges++;
      return messages.length < maxMessages && chars < maxHistoryChars;
    }
    if ((item?.type === 'mcpToolCall' || item?.type === 'webSearch' || item?.type === 'dynamicToolCall') && typeof item.id === 'string' && item.id) {
      if (otherTools >= maxToolItems) return true;
      let name, args = {}, rawOutput = '', status;
      if (item.type === 'mcpToolCall') {
        name = redact(item.server && item.tool ? `${item.server}:${item.tool}` : (item.tool || 'mcpToolCall')).slice(0, 120);
        if (item.arguments != null) args = { summary: clipText(redact(safeSerialize(item.arguments)), 1600) };
        rawOutput = item.error != null ? item.error : item.result;
        status = normalizeStatus(item, item.error != null ? 'failed' : 'completed');
      } else if (item.type === 'webSearch') {
        name = 'webSearch';
        const query = typeof item.query === 'string' ? item.query : typeof item.action?.query === 'string' ? item.action.query : '';
        if (query) args.query = redact(query).slice(0, 1000);
        if (typeof item.action?.url === 'string' && item.action.url) args.url = redact(item.action.url).slice(0, 500);
        rawOutput = item.results ?? item.output ?? (Array.isArray(item.action?.queries) ? item.action.queries.join('\n') : '');
        status = normalizeStatus(item, 'completed');
      } else {
        name = typeof item.tool === 'string' && item.tool ? redact(item.tool).slice(0, 120) : 'dynamicToolCall';
        if (item.arguments != null) args = { summary: clipText(redact(safeSerialize(item.arguments)), 1600) };
        rawOutput = Array.isArray(item.contentItems)
          ? item.contentItems.map(entry => typeof entry?.text === 'string' ? entry.text : safeSerialize(entry)).filter(Boolean).join('\n')
          : (item.error ?? item.result ?? item.output ?? '');
        status = normalizeStatus(item, item.success === false ? 'failed' : 'completed');
      }
      const outputBudget = Math.min(maxToolOutputChars, Math.max(0, maxHistoryChars - chars));
      const serialized = rawOutput != null && rawOutput !== '' ? safeSerialize(rawOutput) : '';
      const output = serialized && outputBudget > 0 ? clipText(redact(serialized), outputBudget) : '';
      messages.push({ role: 'assistant', content: '',
        _dshTimeline: [{ kind: 'tool', call: { id: item.id, name, args }, status, ...(output ? { output } : {}), turnId }] });
      chars += output.length;
      otherTools++;
      return messages.length < maxMessages && chars < maxHistoryChars;
    }
    const role = item?.type === 'userMessage' ? 'user' : item?.type === 'agentMessage' ? 'assistant' : '';
    if (!role) return true;
    const original = role === 'assistant' ? item.text :
      (item.content || []).filter(block => block.type === 'text').map(block => block.text).join('\n');
    const question = readAsyncQuestion(item);
    if (latest && !messages.length) latestQuestionId = question?.id;
    const received = role === 'user' && readAsyncAnswers(original);
    for (const { id, index } of received || []) {
      if (!answered.has(id)) answered.set(id, new Set());
      answered.get(id).add(String(index));
    }
    if (question && turnId === latestTurn && !question.questions.every(field => answered.get(question.id)?.has(field.id))) {
      asyncQuestions.push(question);
    }
    const text = received ? received.map(value => value.answer).join('\n') : original;
    if (typeof text !== 'string' || !text.trim() && !imgs.length) return true;
    const content = text.slice(0, Math.min(120000, maxHistoryChars - chars));
    const submissionId = role === 'user' ? inputId(item.clientId) : undefined;
    messages.push({ role, content, ...(question ? { _codexQuestionId: question.id } : {}), ...(imgs.length ? { _imgs: imgs } : {}),
      ...(submissionId ? { _codexInputId: submissionId } : {}) });
    chars += content.length;
    return messages.length < maxMessages && chars < maxHistoryChars;
  };
  if (thread.historyMode === 'paginated') {
    await pages(request, 'thread/items/list', { threadId: thread.id, sortDirection: 'desc' }, 60, maxHistoryPages,
      async data => {
        for (const entry of data) {
          let item = entry.item;
          if (entry.outputDeferred && isMediaItem(item) && deferredReads++ < 6) {
            try {
              const result = await request('thread/items/read', { threadId: thread.id, turnId: entry.turnId, itemIds: [item.id] });
              item = result.data.find(value => value.item?.id === item.id)?.item || item;
            } catch {}
          }
          if (!await append(item, entry.turnId)) return false;
        }
      });
  } else {
    const result = await request('thread/read', { threadId: thread.id, includeTurns: true });
    if (result.thread?.id !== thread.id || !Array.isArray(result.thread.turns)) throw Error('Codex 会话历史格式不兼容');
    if (!usage) usage = extractUsage(result.thread);
    turns: for (const turn of result.thread.turns.toReversed()) {
      for (const item of (turn.items || []).toReversed()) {
        if (!await append(item, turn.id)) break turns;
      }
    }
  }
  return { messages: messages.reverse(), asyncQuestions, latestQuestionId,
    activity: activity || (runningCommand ? '正在执行命令' : ''), activityId, ...(usage ? { usage } : {}) };
}

module.exports = { provisionalProjectKey, isProjectThread, listProjects, listProjectThreads, findProjectThread, readProjectThread, threadSummary, readMessages, activityTitle, readLatestTurn, assertThreadIdle, assertIdle, inputId };
