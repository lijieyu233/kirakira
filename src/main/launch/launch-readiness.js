// 就绪只观察一次运行：命令回显、旧输出和stdout/stderr之间的拼接都不能成为证据。
function parseHttpUrl(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 1024 || /[\r\n]/.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? trimmed : '';
  } catch {
    return '';
  }
}
function normalizeRule(entry) {
  const raw = entry.readiness;
  if (raw == null) return { mode: 'none' };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !['none', 'port', 'output', 'http'].includes(raw.mode)) throw Error('就绪规则无效');
  if (raw.mode === 'none') return { mode: 'none' };
  const timeoutSeconds = raw.timeoutSeconds == null ? 30 : raw.timeoutSeconds;
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 3600) throw Error('就绪等待时间须为1至3600秒的整数');
  if (entry.kind === 'usb-tunnel') throw Error('USB daemon身份尚未核验，暂不支持就绪验证');
  if (raw.mode === 'port') {
    const port = Number(entry.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('端口就绪需要1至65535的终端端口');
    return { mode: 'port', port, timeoutSeconds };
  }
  if (raw.mode === 'http') {
    const url = parseHttpUrl(raw.url);
    if (!url) throw Error('HTTP就绪地址须为有效的http/https链接');
    const rule = { mode: 'http', url, timeoutSeconds };
    if (raw.expectJsonOk === true) rule.expectJsonOk = true;
    if (raw.expectReadyState === true) rule.expectReadyState = true;
    return rule;
  }
  if (typeof raw.text !== 'string' || !raw.text.trim() || raw.text.length > 256 || /[\r\n]/.test(raw.text)) throw Error('就绪输出须为非空单行文本，最多256字符');
  return { mode: 'output', text: raw.text, timeoutSeconds };
}
// HTTP 探针默认要求 200；配置 expectReadyState 或 JSON 含 ok/state 字段时额外核验 ok===true && state==='ready'，
// 这样像 Ditto 预热期间返回 state="starting" 时精准显示「等待就绪」，模型加载完毕才转「已就绪」。
function evaluateHttpResponse(rule, response) {
  if (!response || !response.ok || response.status !== 200) return false;
  const body = typeof response.body === 'string' ? response.body.trim() : '';
  const parseJson = () => {
    if (!body || (body[0] !== '{' && body[0] !== '[')) return null;
    try {
      const parsed = JSON.parse(body);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };
  if (rule && rule.expectReadyState === true) {
    const json = parseJson();
    return !!(json && json.ok === true && json.state === 'ready');
  }
  if (rule && rule.expectJsonOk === true) {
    const json = parseJson();
    return !!(json && json.ok === true);
  }
  const json = parseJson();
  if (json && Object.prototype.hasOwnProperty.call(json, 'ok') && Object.prototype.hasOwnProperty.call(json, 'state')) {
    return json.ok === true && json.state === 'ready';
  }
  return true;
}
function createObservation(rule, runId, now = Date.now) {
  rule = Object.freeze({ ...rule });
  const startedAt = now(); let clock = startedAt, readyAt = null, state = rule.mode === 'none' ? 'none' : 'waiting';
  const tails = { stdout: '', stderr: '' };
  const time = () => (clock = Math.max(clock, now()));
  const expire = () => { if (state === 'waiting' && time() - startedAt >= rule.timeoutSeconds * 1000) state = 'timed-out'; };
  const observe = (stream, text) => {
    if (rule.mode !== 'output' || !(stream in tails)) return;
    expire(); if (state !== 'waiting') return;
    for (const piece of text.split(/([\r\n])/)) {
      if (/^[\r\n]$/.test(piece)) { tails[stream] = ''; continue; }
      const joined = tails[stream] + piece;
      if (joined.includes(rule.text)) { state = 'ready'; readyAt = time(); tails.stdout = tails.stderr = ''; return; }
      tails[stream] = rule.text.length > 1 ? joined.slice(-(rule.text.length - 1)) : '';
    }
  };
  const snapshot = probeReady => {
    expire();
    const activeProbe = rule.mode === 'port' || rule.mode === 'http';
    if (state === 'waiting' && activeProbe && probeReady === true) { state = 'ready'; readyAt = time(); }
    // 端口与HTTP健康探针持续要求当前响应；输出就绪则保留本次运行曾观察到的证据。
    const current = state === 'ready' && activeProbe && probeReady !== true ? 'unavailable' : state;
    return { state: current, mode: rule.mode, runId, startedAt, readyAt, timeoutSeconds: rule.timeoutSeconds || null };
  };
  return { rule: Object.freeze({ ...rule }), runId, observe, snapshot };
}
module.exports = { normalizeRule, evaluateHttpResponse, createObservation };
