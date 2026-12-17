// ai-compaction.js —— 上下文 Token 估算、历史工具配对清洗与 LLM 智能摘要压缩
// 防止长会话突破模型上下文窗口或因孤立 tool_call / tool_result 引发 OpenAI/Anthropic 400 错误

const { getModelContextWindow } = require('./ai-service');

const IMAGE_ESTIMATE_TOKENS = 1000;
const SUMMARY_HEADINGS = ['## 当前目标', '## 已修改/关键文件', '## 关键结论与约束', '## 待办与下一步'];

function estimateTextTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  let cjk = 0;
  let symbols = 0;
  let ascii = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (
      (code >= 0x3400 && code <= 0x9fff)
      || (code >= 0xf900 && code <= 0xfaff)
      || (code >= 0x3000 && code <= 0x303f)
      || (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk++;
    } else if (
      (code >= 0x30 && code <= 0x39)
      || (code >= 0x41 && code <= 0x5a)
      || (code >= 0x61 && code <= 0x7a)
      || code === 0x20
    ) {
      ascii++;
    } else {
      symbols++;
    }
  }
  // CJK 约 1.3 字/token（即 0.78 token/字）；英文单词约 4 字符/token；代码符号密度更高约 2.4 字符/token
  return Math.ceil(cjk * 0.78 + ascii / 3.8 + symbols / 2.4);
}

function estimateContentTokens(content) {
  if (content == null) return 0;
  if (typeof content === 'string') return estimateTextTokens(content);
  if (Array.isArray(content)) {
    let total = 0;
    for (const block of content) {
      if (block == null) continue;
      if (typeof block === 'string') {
        total += estimateTextTokens(block);
      } else if (typeof block === 'object') {
        if (block.type === 'image_url' || block.type === 'image') {
          total += IMAGE_ESTIMATE_TOKENS;
        } else if (block.type === 'text') {
          total += estimateTextTokens(block.text);
        } else if (block.type === 'thinking') {
          total += estimateTextTokens(block.thinking);
        } else {
          try { total += estimateTextTokens(JSON.stringify(block)); } catch {}
        }
      }
    }
    return total;
  }
  if (typeof content === 'object') {
    try { return estimateTextTokens(JSON.stringify(content)); } catch { return 0; }
  }
  return estimateTextTokens(String(content));
}

function estimateMessageTokens(msg) {
  if (!msg) return 0;
  if (typeof msg === 'string') return estimateTextTokens(msg);
  if (typeof msg !== 'object') return 0;
  let total = 4; // role + framing overhead
  total += estimateContentTokens(msg.content);
  if (msg.name) total += estimateTextTokens(msg.name);
  if (msg.reasoning) total += estimateTextTokens(msg.reasoning);
  if (Array.isArray(msg.reasoningBlocks)) {
    for (const rb of msg.reasoningBlocks) {
      if (rb && typeof rb === 'object' && rb.thinking) total += estimateTextTokens(rb.thinking);
    }
  }
  if (Array.isArray(msg.tool_calls) && msg.tool_calls.length) {
    try { total += estimateTextTokens(JSON.stringify(msg.tool_calls)); } catch {}
  }
  return total;
}

function estimateTokens(messages) {
  if (!messages) return 0;
  if (typeof messages === 'string') return estimateTextTokens(messages);
  if (!Array.isArray(messages)) return estimateMessageTokens(messages);
  let total = 0;
  for (const m of messages) total += estimateMessageTokens(m);
  return total;
}

function hasAssistantToolCalls(msg) {
  return Boolean(msg && msg.role === 'assistant' && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0);
}

function hasAnthropicToolUses(msg) {
  return Boolean(
    msg
    && msg.role === 'assistant'
    && Array.isArray(msg.content)
    && msg.content.some(b => b && b.type === 'tool_use' && b.id)
  );
}

function hasNonEmptyContent(content) {
  if (typeof content === 'string') return content.length > 0;
  if (Array.isArray(content)) return content.length > 0;
  return Boolean(content);
}

// 历史完整性清洗：剔除孤立 tool_result，并移除缺少对应 tool_result 的 assistant tool_calls
function sanitizeHistory(messages) {
  if (!Array.isArray(messages)) return [];
  const list = messages.filter(m => m && typeof m === 'object');
  const out = [];

  for (let i = 0; i < list.length; i++) {
    const msg = list[i];
    const role = String(msg.role || '').toLowerCase();

    // 孤立的 role:'tool'（未紧跟带匹配 tool_calls 的 assistant）直接丢弃
    if (role === 'tool') continue;

    // 处理 OpenAI 风格的 assistant(tool_calls) + 紧随其后的 tool 结果组
    if (hasAssistantToolCalls(msg)) {
      const callIds = new Set(msg.tool_calls.map(tc => String(tc?.id || '')).filter(Boolean));
      const matchedTools = [];
      const seenResultIds = new Set();

      let j = i + 1;
      while (j < list.length && String(list[j].role || '').toLowerCase() === 'tool') {
        const tm = list[j];
        const tid = String(tm.tool_call_id || tm.tool_use_id || '');
        if (tid && callIds.has(tid) && !seenResultIds.has(tid)) {
          seenResultIds.add(tid);
          matchedTools.push({ ...tm });
        }
        j++;
      }

      const validCalls = msg.tool_calls.filter(tc => tc && tc.id && seenResultIds.has(String(tc.id)));
      const cloned = { ...msg };
      if (validCalls.length) {
        cloned.tool_calls = validCalls.map(tc => ({ ...tc }));
        out.push(cloned);
        for (const tm of matchedTools) out.push(tm);
      } else {
        delete cloned.tool_calls;
        if (hasNonEmptyContent(cloned.content) || cloned.reasoning || (Array.isArray(cloned.reasoningBlocks) && cloned.reasoningBlocks.length)) {
          out.push(cloned);
        }
      }
      i = j - 1;
      continue;
    }

    // 处理 Anthropic block 风格的 assistant(tool_use) + user(tool_result) 组
    if (hasAnthropicToolUses(msg)) {
      const useIds = new Set(msg.content.filter(b => b && b.type === 'tool_use' && b.id).map(b => String(b.id)));
      const next = list[i + 1];
      const nextIsUserArray = next && String(next.role || '').toLowerCase() === 'user' && Array.isArray(next.content);
      const answeredIds = new Set();

      if (nextIsUserArray) {
        for (const b of next.content) {
          if (b && b.type === 'tool_result' && b.tool_use_id && useIds.has(String(b.tool_use_id))) {
            answeredIds.add(String(b.tool_use_id));
          }
        }
      }

      const cleanedBlocks = msg.content.filter(b => !b || b.type !== 'tool_use' || answeredIds.has(String(b.id || '')));
      if (cleanedBlocks.length) out.push({ ...msg, content: cleanedBlocks });

      if (nextIsUserArray) {
        const seenRes = new Set();
        const cleanedNext = next.content.filter(b => {
          if (!b || b.type !== 'tool_result') return true;
          const id = String(b.tool_use_id || '');
          if (!answeredIds.has(id) || seenRes.has(id)) return false;
          seenRes.add(id);
          return true;
        });
        if (cleanedNext.length) out.push({ ...next, content: cleanedNext });
        i += 1;
      }
      continue;
    }

    // 普通 user 消息中若混有孤立的 Anthropic tool_result 块，一并清理
    if (role === 'user' && Array.isArray(msg.content) && msg.content.some(b => b && b.type === 'tool_result')) {
      const cleaned = msg.content.filter(b => !b || b.type !== 'tool_result');
      if (cleaned.length) out.push({ ...msg, content: cleaned });
      continue;
    }

    out.push({ ...msg });
  }

  return out;
}

function shouldCompact({ messages, model, customWindow, threshold = 0.78, lastPromptTokens = 0 } = {}) {
  const windowTokens = getModelContextWindow(model, customWindow);
  const estimatedTokens = estimateTokens(messages);
  const realPrompt = Number.isFinite(Number(lastPromptTokens)) && Number(lastPromptTokens) > 0
    ? Math.floor(Number(lastPromptTokens))
    : 0;
  const usedTokens = Math.max(realPrompt, estimatedTokens);
  const safeThreshold = Number.isFinite(threshold) && threshold > 0 && threshold < 1 ? threshold : 0.78;
  const ratio = windowTokens > 0 ? Number((usedTokens / windowTokens).toFixed(4)) : 0;
  return {
    needed: ratio >= safeThreshold,
    usedTokens,
    estimatedTokens,
    windowTokens,
    ratio,
  };
}

function stringifyMessageContent(content, maxLen = 1800) {
  let raw = '';
  if (typeof content === 'string') {
    raw = content;
  } else if (Array.isArray(content)) {
    raw = content.map(b => {
      if (!b) return '';
      if (typeof b === 'string') return b;
      if (b.type === 'text') return b.text || '';
      if (b.type === 'image_url' || b.type === 'image') return '[图片]';
      if (b.type === 'thinking') return '[思考] ' + String(b.thinking || '').slice(0, 300);
      try { return JSON.stringify(b); } catch { return ''; }
    }).filter(Boolean).join('\n');
  } else if (content != null) {
    try { raw = JSON.stringify(content); } catch { raw = String(content); }
  }
  if (raw.length <= maxLen) return raw;
  const head = raw.slice(0, Math.floor(maxLen * 0.65));
  const tail = raw.slice(-Math.floor(maxLen * 0.25));
  return `${head}\n...（已省略 ${raw.length - head.length - tail.length} 字符）...\n${tail}`;
}

function serializeHistoryForSummary(earlyMsgs, maxTotalChars = 36000) {
  const lines = [];
  let chars = 0;
  for (const m of earlyMsgs) {
    const role = String(m.role || 'user').toUpperCase();
    let entry = '';
    if (m.role === 'tool') {
      const name = m.name || m.tool_call_id || 'tool';
      entry = `[TOOL:${name}] ${stringifyMessageContent(m.content, 1000)}`;
    } else if (hasAssistantToolCalls(m)) {
      const calls = m.tool_calls.map(tc => {
        const fn = tc.function?.name || tc.name || '';
        const args = String(tc.function?.arguments || '').slice(0, 300);
        return `${fn}(${args})`;
      }).join('; ');
      const text = stringifyMessageContent(m.content, 800);
      entry = `[ASSISTANT] ${text ? text + '\n' : ''}调用工具: ${calls}`;
    } else {
      entry = `[${role}] ${stringifyMessageContent(m.content, 1600)}`;
    }
    if (chars + entry.length > maxTotalChars) {
      lines.push('...（更早部分已按预算截断）...');
      break;
    }
    lines.push(entry);
    chars += entry.length;
  }
  return lines.join('\n\n');
}

function extractPathsFromText(text, set) {
  const s = String(text || '');
  const re = /(?:^|[\s"'`(])([a-zA-Z0-9_./\\-]+\.(?:js|cjs|mjs|ts|tsx|jsx|json|md|css|html|py|go|rs|java|sql|yml|yaml|toml|sh|bat|ps1|txt))\b/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const p = m[1].replace(/\\/g, '/').replace(/^\.\//, '');
    if (p.length <= 160) set.add(p);
    if (set.size >= 30) break;
  }
}

function buildFallbackSummary(earlyMsgs) {
  const userGoals = [];
  const files = new Set();
  const keyFindings = [];
  const errors = [];

  for (const m of earlyMsgs) {
    const text = stringifyMessageContent(m.content, 500);
    extractPathsFromText(text, files);
    if (m.role === 'user' && text.trim()) {
      userGoals.push(text.replace(/\s+/g, ' ').trim().slice(0, 180));
    } else if (m.role === 'assistant') {
      if (Array.isArray(m.tool_calls)) {
        for (const tc of m.tool_calls) {
          const rawArgs = tc.function?.arguments || '';
          extractPathsFromText(rawArgs, files);
          try {
            const parsed = typeof rawArgs === 'string' ? JSON.parse(rawArgs) : rawArgs;
            if (parsed?.path) files.add(String(parsed.path));
          } catch {}
        }
      }
      if (text.trim()) {
        keyFindings.push(text.replace(/\s+/g, ' ').trim().slice(0, 200));
      }
    } else if (m.role === 'tool') {
      if (/(error|fail|exception|失败|错误|errno|ENOENT|SyntaxError|AssertionError)/i.test(text)) {
        const name = m.name || 'tool';
        errors.push(`${name}: ${text.replace(/\s+/g, ' ').trim().slice(0, 180)}`);
      }
    }
  }

  const goalsSection = userGoals.length
    ? userGoals.slice(0, 3).map(g => `- ${g}`).join('\n')
    : '- 继续推进当前会话既定任务';
  const filesSection = files.size
    ? [...files].slice(0, 20).map(f => `- \`${f}\``).join('\n')
    : '- 暂无明确文件记录';
  const findingsList = [
    ...keyFindings.slice(-3).map(f => `- ${f}`),
    ...errors.slice(-3).map(e => `- [关键报错] ${e}`),
  ];
  const findingsSection = findingsList.length ? findingsList.join('\n') : '- 早期对话与大块工具输出已自动折叠裁剪';
  const nextSection = userGoals.length > 1
    ? `- 结合最近上下文继续处理：${userGoals[userGoals.length - 1]}`
    : '- 结合最近保留的对话轮次继续推进当前步骤';

  return [
    '## 当前目标',
    goalsSection,
    '',
    '## 已修改/关键文件',
    filesSection,
    '',
    '## 关键结论与约束',
    findingsSection,
    '',
    '## 待办与下一步',
    nextSection,
  ].join('\n');
}

function alignSplitIndex(convoMsgs, keepRecent) {
  const safeKeep = Number.isInteger(keepRecent) && keepRecent >= 1 ? keepRecent : 6;
  if (convoMsgs.length <= safeKeep) return 0;
  let splitIdx = convoMsgs.length - safeKeep;
  // 向前回退，绝不拆散 assistant(tool_calls) 与紧随其后的 tool 结果组
  while (splitIdx > 0 && String(convoMsgs[splitIdx]?.role || '').toLowerCase() === 'tool') {
    splitIdx--;
  }
  // 若 splitIdx 落在 Anthropic user(tool_result) 上，同样回退到对应的 assistant(tool_use)
  if (
    splitIdx > 0
    && String(convoMsgs[splitIdx]?.role || '').toLowerCase() === 'user'
    && Array.isArray(convoMsgs[splitIdx].content)
    && convoMsgs[splitIdx].content.some(b => b && b.type === 'tool_result')
  ) {
    splitIdx--;
  }
  return splitIdx;
}

function truncateToolText(text, maxChars) {
  const raw = String(text ?? '');
  if (raw.length <= maxChars || maxChars < 200) return raw;
  const headLen = Math.floor(maxChars * 0.6);
  const tailLen = Math.floor(maxChars * 0.3);
  const omitted = raw.length - headLen - tailLen;
  return `${raw.slice(0, headLen)}\n...（已裁剪早期工具输出，共省略 ${omitted} 字符）...\n${raw.slice(-tailLen)}`;
}

// 对较早的超大 tool / Anthropic tool_result 输出做首尾保留截断，保留最近 keepTailTools 条完整
function pruneOversizedToolResults(messages, { maxToolChars = 6000, keepTailTools = 4 } = {}) {
  if (!Array.isArray(messages) || !messages.length) return [];
  const safeLimit = Math.max(400, Number(maxToolChars) || 6000);
  const safeKeep = Math.max(0, Number(keepTailTools) || 4);

  const toolPositions = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m || typeof m !== 'object') continue;
    const role = String(m.role || '').toLowerCase();
    if (role === 'tool') {
      toolPositions.push({ msgIdx: i, blockIdx: -1 });
    } else if (role === 'user' && Array.isArray(m.content)) {
      for (let j = 0; j < m.content.length; j++) {
        if (m.content[j] && m.content[j].type === 'tool_result') {
          toolPositions.push({ msgIdx: i, blockIdx: j });
        }
      }
    }
  }

  const protectedCut = Math.max(0, toolPositions.length - safeKeep);
  const pruneSet = new Set(
    toolPositions.slice(0, protectedCut).map(p => `${p.msgIdx}:${p.blockIdx}`)
  );
  if (!pruneSet.size) return messages;

  let changed = false;
  const next = messages.map((m, i) => {
    if (!m || typeof m !== 'object') return m;
    const role = String(m.role || '').toLowerCase();
    if (role === 'tool' && pruneSet.has(`${i}:-1`)) {
      if (typeof m.content === 'string' && m.content.length > safeLimit) {
        changed = true;
        return { ...m, content: truncateToolText(m.content, safeLimit), _pruned: true };
      }
    } else if (role === 'user' && Array.isArray(m.content)) {
      let blockChanged = false;
      const newBlocks = m.content.map((b, j) => {
        if (!b || b.type !== 'tool_result' || !pruneSet.has(`${i}:${j}`)) return b;
        if (typeof b.content === 'string' && b.content.length > safeLimit) {
          blockChanged = true;
          return { ...b, content: truncateToolText(b.content, safeLimit) };
        }
        return b;
      });
      if (blockChanged) {
        changed = true;
        return { ...m, content: newBlocks };
      }
    }
    return m;
  });

  return changed ? next : messages;
}

async function compactMessages({ cfg, messages, aiService, keepRecent = 6, signal } = {}) {
  const cleaned = pruneOversizedToolResults(sanitizeHistory(messages), { maxToolChars: 8000, keepTailTools: Math.max(2, keepRecent) });
  const beforeTokens = estimateTokens(cleaned);

  const systemMsgs = [];
  const convoMsgs = [];
  for (const m of cleaned) {
    if (String(m.role || '').toLowerCase() === 'system') systemMsgs.push(m);
    else convoMsgs.push(m);
  }

  const splitIdx = alignSplitIndex(convoMsgs, keepRecent);
  if (splitIdx <= 0) {
    return {
      messages: cleaned,
      compacted: false,
      method: 'noop',
      summary: '',
      beforeTokens,
      afterTokens: beforeTokens,
    };
  }

  const earlyMsgs = convoMsgs.slice(0, splitIdx);
  const recentMsgs = convoMsgs.slice(splitIdx);

  let summary = '';
  let method = 'fallback';

  const canCallLlm = Boolean(
    aiService
    && typeof aiService.chatStream === 'function'
    && cfg
    && (cfg.baseUrl || cfg.apiUrl)
    && cfg.model
    && !signal?.aborted
  );

  if (canCallLlm) {
    try {
      const transcript = serializeHistoryForSummary(earlyMsgs);
      const summaryMessages = [
        {
          role: 'system',
          content: [
            '你是代码助手的上下文压缩器。请将早期对话历史提炼为精炼、准确、可直接续跑工作的中文摘要。',
            '必须严格包含以下 4 个二级标题（不要增删标题，不要编造未出现的路径或结果）：',
            SUMMARY_HEADINGS.join('\n'),
          ].join('\n'),
        },
        {
          role: 'user',
          content: '请压缩以下早期对话记录：\n\n' + transcript,
        },
      ];
      const res = await aiService.chatStream(
        cfg,
        summaryMessages,
        null,
        [],
        { requestId: 'compact-' + Date.now() },
        { timeoutMs: 30000, maxRetries: 1, signal }
      );
      const text = String((res && (res.content ?? res.text)) || '').trim();
      if (res && (res.ok || res.complete) && text) {
        summary = text;
        method = 'llm';
      }
    } catch {
      // LLM 异常/超时/离线时优雅降级，绝不中断主流程
    }
  }

  if (!summary) {
    summary = buildFallbackSummary(earlyMsgs);
    method = 'fallback';
  }

  const summaryMessage = {
    role: 'user',
    content: '[上下文摘要 — 早期对话已压缩]\n\n' + summary,
  };

  // 若最近保留消息以 user 开头，中间插入一条简短 assistant 过渡消息，避免严格交替网关因连续两个 user 报错
  const needBridge = String(recentMsgs[0]?.role || '').toLowerCase() === 'user';
  const bridgeMsgs = needBridge
    ? [{ role: 'assistant', content: '已收到早期对话摘要，我将基于上述上下文继续协助处理。' }]
    : [];

  const nextMessages = sanitizeHistory([...systemMsgs, summaryMessage, ...bridgeMsgs, ...recentMsgs]);
  const afterTokens = estimateTokens(nextMessages);

  return {
    messages: nextMessages,
    compacted: true,
    method,
    summary,
    beforeTokens,
    afterTokens,
  };
}

module.exports = {
  estimateTokens,
  sanitizeHistory,
  pruneOversizedToolResults,
  shouldCompact,
  compactMessages,
  IMAGE_ESTIMATE_TOKENS,
  SUMMARY_HEADINGS,
};
