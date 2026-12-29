'use strict';

const { EventEmitter } = require('events');
const { TextDecoder } = require('util');

const MiB = 1024 * 1024;
const DEFAULT_LIMITS = Object.freeze({
  maxInboundFrameBytes: 32 * MiB,
  maxOutboundFrameBytes: 8 * MiB,
  maxMessageBytes: 4 * MiB,
  maxNotificationBytes: 4 * MiB,
  maxHistoryBytes: 32 * MiB,
  maxImageBytes: 8 * MiB,
  maxQueuedWriteBytes: 16 * MiB,
  maxPendingRequests: 128,
  maxInboundRequests: 64,
  requestTimeoutMs: 45000,
  inboundRequestTimeoutMs: 120000,
});

const has = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = id => id === null || typeof id === 'string' || Number.isSafeInteger(id);
const historyMethod = method => ['session/load', 'session/list', 'session/resume'].includes(method);

function transportError(code, message, extra = {}) {
  return Object.assign(new Error(message), {
    code,
    writeState: 'not_written',
    submissionUnknown: false,
    rpcNotSent: true,
  }, extra);
}

function withWriteState(error, state, method) {
  const result = transportError(error.code || 'ACP_CLOSED', error.message, {
    writeState: state,
    rpcMethod: method,
    submissionUnknown: state !== 'not_written',
    rpcNotSent: state === 'not_written',
  });
  if (error.rpcResponseReceived) {
    result.rpcResponseReceived = true;
    result.submissionUnknown = false;
  }
  if (error.kind) result.kind = error.kind;
  return result;
}

function defaultClassifyRemoteError(error, method, label) {
  const authentication = error.code === -32000 && /^Authentication required(?:\b|$)/i.test(String(error.message || ''));
  return {
    code: authentication ? 'ACP_AUTH_REQUIRED' : error.code,
    message: authentication ? `${label} 需要登录` : `${label} 请求失败`,
    kind: authentication ? 'authenticationRequired' : 'remoteError',
    rpcMethod: method,
  };
}

function safeRemoteError(error, method, label, classifyRemoteError) {
  if (typeof classifyRemoteError === 'function') {
    try {
      const classified = classifyRemoteError(error, method, label);
      if (classified && typeof classified === 'object') {
        const code = classified.code ?? error.code;
        const message = typeof classified.message === 'string' && classified.message.trim()
          ? classified.message.trim().slice(0, 300)
          : `${label} 请求失败`;
        return transportError(code, message, {
          rpcMethod: method,
          rpcResponseReceived: true,
          kind: classified.kind || 'remoteError',
        });
      }
    } catch {}
  }
  const fallback = defaultClassifyRemoteError(error, method, label);
  return transportError(fallback.code, fallback.message, {
    rpcMethod: method,
    rpcResponseReceived: true,
    kind: fallback.kind,
  });
}

// ACP v1 is newline-delimited UTF-8 JSON-RPC, never Content-Length framing.
class AcpTransport extends EventEmitter {
  constructor({
    child,
    generation = 1,
    label = 'ACP CLI',
    limits = {},
    onRequest,
    onDiagnostic,
    classifyRemoteError,
  } = {}) {
    super();
    if (!child?.stdin || !child?.stdout) throw new TypeError('ACP child must have piped stdin/stdout');
    this.child = child;
    this.generation = generation;
    this.label = String(label || 'ACP CLI');
    this.classifyRemoteError = typeof classifyRemoteError === 'function' ? classifyRemoteError : null;
    this.limits = { ...DEFAULT_LIMITS, ...limits };
    for (const [key, value] of Object.entries(this.limits)) {
      if (typeof value === 'number' && (!Number.isFinite(value) || value < 0)) {
        throw new TypeError('Invalid ACP limit: ' + key);
      }
    }
    this.onRequest = onRequest;
    this.onDiagnostic = onDiagnostic;
    this.sequence = 0;
    this.pending = new Map();
    this.inbound = new Map();
    this.writeQueue = [];
    this.activeWrite = null;
    this.queuedWriteBytes = 0;
    this.fragments = [];
    this.frameBytes = 0;
    this.decoder = new TextDecoder('utf-8', { fatal: true });
    this.closed = false;
    this.stats = { inboundFrames: 0, outboundFrames: 0, unknownResponses: 0, stderrBytes: 0 };

    child.stdout.on('data', chunk => this._read(chunk));
    child.stdout.on('end', () => this.close(transportError(
      this.frameBytes ? 'ACP_TRUNCATED_FRAME' : 'ACP_STDOUT_CLOSED',
      this.frameBytes ? `${this.label} 协议消息未完整接收` : `${this.label} 通信已关闭`
    )));
    child.stdout.on('error', () => this.close(transportError('ACP_READ_FAILED', `${this.label} 标准输出读取失败`)));
    child.stdin.on('error', () => this.close(transportError('ACP_WRITE_FAILED', `${this.label} 标准输入写入失败`)));
    child.on('error', () => this.close(transportError('ACP_PROCESS_ERROR', `${this.label} 进程启动或通信失败`)));
    child.on('exit', () => this.close(transportError('ACP_PROCESS_EXIT', `${this.label} 进程已退出`)));
    child.stderr?.on('error', () => {});
    child.stderr?.on('data', chunk => {
      this.stats.stderrBytes = Math.min(
        Number.MAX_SAFE_INTEGER,
        this.stats.stderrBytes + (Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk)))
      );
    });
  }

  setRequestHandler(handler) {
    this.onRequest = handler;
  }

  _diagnostic(kind, extra = {}) {
    const record = { kind, generation: this.generation, ...extra };
    try { this.onDiagnostic?.(record); } catch {}
    this.emit('diagnostic', record);
  }

  _read(chunk) {
    if (this.closed) return;
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    let offset = 0;
    while (offset < buffer.length && !this.closed) {
      const newline = buffer.indexOf(10, offset);
      const end = newline < 0 ? buffer.length : newline;
      const fragment = buffer.subarray(offset, end);
      this.frameBytes += fragment.length;
      if (this.frameBytes > this.limits.maxInboundFrameBytes) {
        this.close(transportError('ACP_INBOUND_LIMIT', `${this.label} 协议消息超出接收限制`));
        return;
      }
      try {
        const decoded = this.decoder.decode(fragment, { stream: true });
        if (decoded) this.fragments.push(decoded);
        if (newline < 0) {
          if (this.fragments.length > 65536) this.fragments = [this.fragments.join('')];
          return;
        }
        const tail = this.decoder.decode();
        if (tail) this.fragments.push(tail);
      } catch {
        this.close(transportError('ACP_INVALID_UTF8', `${this.label} 返回了无效 UTF-8 协议数据`));
        return;
      }
      const line = this.fragments.join('');
      const bytes = this.frameBytes;
      this.fragments = [];
      this.frameBytes = 0;
      offset = newline + 1;
      if (!line.trim()) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        this.close(transportError('ACP_INVALID_JSON', `${this.label} 返回了无效 JSON 协议数据`));
        return;
      }
      this._message(message, bytes);
    }
  }

  _message(message, bytes) {
    if (!object(message) || message.jsonrpc !== '2.0') return this._invalid();
    const isCall = has(message, 'method');
    if (isCall) {
      if (typeof message.method !== 'string' || !message.method
          || (has(message, 'params') && message.params !== null && !object(message.params) && !Array.isArray(message.params))
          || has(message, 'result') || has(message, 'error')
          || (has(message, 'id') && !validId(message.id))) {
        return this._invalid();
      }
      const maximum = has(message, 'id') ? this.limits.maxMessageBytes : this.limits.maxNotificationBytes;
      if (bytes > maximum || !this._imagesWithinBudget(message)) return this._limit();
      this.stats.inboundFrames++;
      if (has(message, 'id')) this._incomingRequest(message);
      else this.emit('notification', { method: message.method, params: message.params, generation: this.generation });
      return;
    }
    if (!has(message, 'id') || !validId(message.id) || has(message, 'result') === has(message, 'error')
        || (has(message, 'error') && (!object(message.error) || !Number.isInteger(message.error.code) || typeof message.error.message !== 'string'))) {
      return this._invalid();
    }
    const pending = this.pending.get(message.id);
    if (!pending) {
      this.stats.unknownResponses++;
      this._diagnostic('unknown_response');
      return;
    }
    if (pending.writeState === 'not_written') return this._invalid();
    if (bytes > this._methodLimit(pending.method, 'inbound') || !this._imagesWithinBudget(message)) return this._limit();
    this.stats.inboundFrames++;
    this._removePending(pending);
    if (has(message, 'error')) {
      pending.reject(withWriteState(
        safeRemoteError(message.error, pending.method, this.label, this.classifyRemoteError),
        pending.writeState,
        pending.method
      ));
    } else {
      pending.resolve(message.result);
    }
  }

  _invalid() {
    this.close(transportError('ACP_INVALID_MESSAGE', `${this.label} 返回了无效 JSON-RPC 消息`));
  }

  _limit() {
    this.close(transportError('ACP_MESSAGE_LIMIT', `${this.label} 消息超出内容限制`));
  }

  _methodLimit(method, direction) {
    const configured = this.limits[direction + 'MethodBytes']?.[method];
    return configured ?? (historyMethod(method) ? this.limits.maxHistoryBytes : this.limits.maxMessageBytes);
  }

  _imagesWithinBudget(value) {
    let imageBytes = 0;
    const stack = [value];
    while (stack.length) {
      const item = stack.pop();
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'image' && typeof item.data === 'string') {
        imageBytes += Buffer.byteLength(item.data);
        if (imageBytes > this.limits.maxImageBytes) return false;
      }
      for (const nested of Object.values(item)) {
        if (nested && typeof nested === 'object') stack.push(nested);
      }
    }
    return true;
  }

  _incomingRequest(message) {
    if (this.inbound.has(message.id)) return this._invalid();
    if (this.inbound.size >= this.limits.maxInboundRequests) {
      this._sendError(message.id, -32001, 'Client request limit exceeded');
      return;
    }
    if (typeof this.onRequest !== 'function') {
      this._diagnostic('unsupported_request');
      this._sendError(message.id, -32601, 'Method not found');
      return;
    }
    const controller = new AbortController();
    const entry = { controller, timer: null };
    this.inbound.set(message.id, entry);
    const finish = (result, error) => {
      if (this.closed || this.inbound.get(message.id) !== entry) return;
      this.inbound.delete(message.id);
      clearTimeout(entry.timer);
      if (error) {
        const code = [-32601, -32602, -32800].includes(error.code) ? error.code : -32603;
        const label = code === -32601 ? 'Method not found' : code === -32602 ? 'Invalid params' : code === -32800 ? 'Request cancelled' : 'Internal error';
        this._sendError(message.id, code, label);
      } else {
        this._send({ jsonrpc: '2.0', id: message.id, result: result === undefined ? null : result }).promise.catch(err => this.close(err));
      }
    };
    if (this.limits.inboundRequestTimeoutMs > 0) {
      entry.timer = setTimeout(() => {
        controller.abort();
        finish(undefined, { code: -32800 });
      }, this.limits.inboundRequestTimeoutMs);
    }
    Promise.resolve().then(() => {
      if (this.closed || controller.signal.aborted || this.inbound.get(message.id) !== entry) return;
      return this.onRequest({
        id: message.id,
        method: message.method,
        params: message.params,
        generation: this.generation,
        signal: controller.signal,
      });
    }).then(result => finish(result), error => finish(undefined, error || {}));
  }

  _sendError(id, code, message) {
    this._send({ jsonrpc: '2.0', id, error: { code, message } }).promise.catch(err => this.close(err));
  }

  _send(message, hooks = {}) {
    let buffer;
    try {
      buffer = Buffer.from(JSON.stringify(message) + '\n', 'utf8');
      const methodMaximum = has(message, 'method') ? this._methodLimit(message.method, 'outbound') : this.limits.maxMessageBytes;
      if (buffer.length > this.limits.maxOutboundFrameBytes || buffer.length > methodMaximum || !this._imagesWithinBudget(message)) {
        throw transportError('ACP_OUTBOUND_LIMIT', `${this.label} 请求超出发送限制`);
      }
      if (this.closed || this.child.stdin.destroyed || this.child.stdin.writableEnded) {
        throw transportError('ACP_CLOSED', `${this.label} 通信已关闭`);
      }
      if (this.queuedWriteBytes + buffer.length > this.limits.maxQueuedWriteBytes) {
        throw transportError('ACP_WRITE_QUEUE_LIMIT', `${this.label} 待发送数据超出限制`);
      }
    } catch (error) {
      return {
        task: null,
        promise: Promise.reject(typeof error.code === 'string' ? error : transportError('ACP_SERIALIZE_FAILED', `${this.label} 请求无法编码`)),
      };
    }
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    const task = { buffer, resolve, reject, hooks, state: 'not_written', settled: false, cleanup: null };
    this.queuedWriteBytes += buffer.length;
    this.writeQueue.push(task);
    this._pump();
    return { task, promise };
  }

  _writeState(task, state) {
    task.state = state;
    try { task.hooks.onWriteState?.(state); } catch {
      this._diagnostic('write_state_observer_failed');
    }
  }

  _finishWrite(task, error) {
    if (task.settled) return;
    task.settled = true;
    task.cleanup?.();
    this.queuedWriteBytes -= task.buffer.length;
    task.buffer = null;
    if (this.activeWrite === task) this.activeWrite = null;
    if (error) task.reject(withWriteState(error, task.state));
    else {
      this.stats.outboundFrames++;
      task.resolve({ writeState: task.state });
    }
  }

  _pump() {
    if (this.closed || this.activeWrite || !this.writeQueue.length) return;
    const task = this.writeQueue.shift();
    this.activeWrite = task;
    if (this.child.stdin.destroyed || this.child.stdin.writableEnded) {
      this.close(transportError('ACP_CLOSED', `${this.label} 通信已关闭`));
      return;
    }
    let returned = false, callbackDone = false, needsDrain = false, seenDrain = false;
    const finish = () => {
      if (!returned || !callbackDone || (needsDrain && !seenDrain) || task.settled || this.closed) return;
      this._finishWrite(task);
      queueMicrotask(() => this._pump());
    };
    const drain = () => { seenDrain = true; finish(); };
    task.cleanup = () => this.child.stdin.removeListener('drain', drain);
    this.child.stdin.once('drain', drain);
    this._writeState(task, 'possibly_written');
    try {
      const ok = this.child.stdin.write(task.buffer, error => {
        callbackDone = true;
        if (error) this.close(transportError('ACP_WRITE_FAILED', `${this.label} 标准输入写入失败`));
        else {
          if (task.state === 'possibly_written') this._writeState(task, 'written');
          finish();
        }
      });
      returned = true;
      if (ok === false) needsDrain = true;
      else task.cleanup();
      finish();
    } catch {
      this.close(transportError('ACP_WRITE_FAILED', `${this.label} 标准输入写入失败`));
    }
  }

  _removePending(pending) {
    if (pending.timer) clearTimeout(pending.timer);
    if (pending.signal && pending.onAbort) pending.signal.removeListener('abort', pending.onAbort);
    this.pending.delete(pending.id);
  }

  request(method, params, options = {}) {
    if (this.closed) return Promise.reject(transportError('ACP_CLOSED', `${this.label} 通信已关闭`, { rpcMethod: method }));
    if (typeof method !== 'string' || !method) return Promise.reject(transportError('ACP_INVALID_METHOD', `${this.label} 方法名无效`));
    if (params !== undefined && !object(params) && !Array.isArray(params)) {
      return Promise.reject(transportError('ACP_INVALID_PARAMS', `${this.label} 请求参数无效`));
    }
    if (options.signal?.aborted) {
      return Promise.reject(transportError('ACP_CANCELLED', `${this.label} 请求已取消`, { rpcMethod: method }));
    }
    if (this.pending.size >= this.limits.maxPendingRequests) {
      return Promise.reject(transportError('ACP_PENDING_LIMIT', `${this.label} 并发请求过多`, { rpcMethod: method }));
    }
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const pending = { id, method, resolve, reject, writeState: 'not_written', timer: null, signal: options.signal, onAbort: null, task: null };
      const timeoutMs = options.timeoutMs ?? this.limits.requestTimeoutMs;
      if (timeoutMs > 0) {
        pending.timer = setTimeout(() => {
          this._removePending(pending);
          reject(withWriteState(transportError('ACP_TIMEOUT', `${this.label} 请求超时`), pending.writeState, method));
        }, timeoutMs);
      }
      if (options.signal) {
        pending.onAbort = () => {
          if (pending.writeState === 'not_written' && pending.task) {
            const idx = this.writeQueue.indexOf(pending.task);
            if (idx >= 0) {
              this.writeQueue.splice(idx, 1);
              this._finishWrite(pending.task, transportError('ACP_CANCELLED', `${this.label} 请求已取消`));
            }
          }
          this._removePending(pending);
          reject(withWriteState(transportError('ACP_CANCELLED', `${this.label} 请求已取消`), pending.writeState, method));
        };
        options.signal.addEventListener('abort', pending.onAbort, { once: true });
      }
      this.pending.set(id, pending);
      const message = { jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) };
      const sent = this._send(message, {
        onWriteState: state => {
          pending.writeState = state;
          options.onWriteState?.(state);
        },
      });
      pending.task = sent.task;
      sent.promise.catch(error => {
        if (this.pending.get(id) !== pending) return;
        this._removePending(pending);
        reject(withWriteState(error, pending.writeState, method));
      });
    });
  }

  notify(method, params, options = {}) {
    if (this.closed) return Promise.reject(transportError('ACP_CLOSED', `${this.label} 通信已关闭`, { rpcMethod: method }));
    if (typeof method !== 'string' || !method) return Promise.reject(transportError('ACP_INVALID_METHOD', `${this.label} 方法名无效`));
    if (params !== undefined && !object(params) && !Array.isArray(params)) {
      return Promise.reject(transportError('ACP_INVALID_PARAMS', `${this.label} 通知参数无效`));
    }
    const message = { jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) };
    return this._send(message, { onWriteState: options.onWriteState }).promise;
  }

  close(error) {
    if (this.closed) return;
    this.closed = true;
    const reason = error || transportError('ACP_CLOSED', `${this.label} 通信已关闭`);
    const active = this.activeWrite;
    const queued = this.writeQueue.splice(0);
    if (active) this._finishWrite(active, reason);
    for (const task of queued) this._finishWrite(task, reason);
    for (const pending of [...this.pending.values()]) {
      this._removePending(pending);
      pending.reject(withWriteState(reason, pending.writeState, pending.method));
    }
    for (const entry of this.inbound.values()) {
      clearTimeout(entry.timer);
      entry.controller.abort();
    }
    this.inbound.clear();
    this.fragments = [];
    this.frameBytes = 0;
    this.emit('close', { reason, generation: this.generation });
  }
}

module.exports = { AcpTransport, DEFAULT_LIMITS };
