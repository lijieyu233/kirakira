// 轻量自然 AI 听书（Edge-TTS）服务模块：仅使用 Node 24 原生 WebSocket / crypto / fs，零新增 npm 依赖。
// 支持 SSML 安全转义、语速/音调调节、MP3 音频与句/词级时间边界提取、LRU 本地缓存及失败优雅降级。
'use strict';

const fs = require('fs');
const p = fs.promises;
const os = require('os');
const path = require('path');
const { createHash, randomUUID } = require('crypto');

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const EDGE_TTS_BASE_URL = 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1';
const CHROMIUM_FULL_VERSION = '130.0.2849.68';
const SEC_MS_GEC_VERSION = `1-${CHROMIUM_FULL_VERSION}`;
const DEFAULT_OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';
const DEFAULT_VOICE = 'zh-CN-XiaoxiaoNeural';
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_CACHE_BYTES = 50 * 1024 * 1024; // 50 MB
const DEFAULT_MAX_CACHE_ENTRIES = 200;
const MAX_TEXT_LENGTH = 8000;
const WIN_EPOCH_OFFSET_SEC = 11644473600; // 1601-01-01 到 1970-01-01 秒数差

const VOICES = Object.freeze([
  Object.freeze({ id: 'zh-CN-XiaoxiaoNeural', name: '晓晓（自然女声）', locale: 'zh-CN', gender: 'Female', style: '温暖自然，适合长文听书' }),
  Object.freeze({ id: 'zh-CN-YunxiNeural', name: '云希（沉稳男声）', locale: 'zh-CN', gender: 'Male', style: '清晰舒缓，适合小说与社科' }),
  Object.freeze({ id: 'zh-CN-XiaoyiNeural', name: '晓伊（亲切女声）', locale: 'zh-CN', gender: 'Female', style: '轻快活泼，适合随笔对话' }),
  Object.freeze({ id: 'zh-CN-YunjianNeural', name: '云健（叙事男声）', locale: 'zh-CN', gender: 'Male', style: '沉厚有力，适合历史传记' }),
  Object.freeze({ id: 'zh-CN-YunyangNeural', name: '云扬（播音男声）', locale: 'zh-CN', gender: 'Male', style: '专业端庄，适合技术与新闻' }),
  Object.freeze({ id: 'zh-TW-HsiaoChenNeural', name: '晓臻（台湾女声）', locale: 'zh-TW', gender: 'Female', style: '柔和清晰' }),
  Object.freeze({ id: 'zh-HK-HiuMaanNeural', name: '晓曼（粤语女声）', locale: 'zh-HK', gender: 'Female', style: '标准粤语' }),
  Object.freeze({ id: 'en-US-AriaNeural', name: 'Aria (US Female)', locale: 'en-US', gender: 'Female', style: 'Natural & expressive' }),
  Object.freeze({ id: 'en-US-GuyNeural', name: 'Guy (US Male)', locale: 'en-US', gender: 'Male', style: 'Warm narration' }),
  Object.freeze({ id: 'en-US-JennyNeural', name: 'Jenny (US Female)', locale: 'en-US', gender: 'Female', style: 'Friendly conversational' }),
  Object.freeze({ id: 'en-GB-SoniaNeural', name: 'Sonia (UK Female)', locale: 'en-GB', gender: 'Female', style: 'Clear British English' }),
]);

function makeTtsError(code, message, { fallbackRecommended = true, cause = null } = {}) {
  const err = new Error(message);
  err.code = code;
  err.fallbackRecommended = fallbackRecommended;
  if (cause) err.cause = cause;
  return err;
}

function listVoices(localePrefix = '') {
  const prefix = String(localePrefix || '').trim().toLowerCase();
  if (!prefix) return VOICES.slice();
  return VOICES.filter((v) => v.locale.toLowerCase().startsWith(prefix));
}

function resolveVoice(voiceId) {
  const clean = String(voiceId || '').trim();
  if (!clean) return DEFAULT_VOICE;
  // 校验标准微软语音名格式，拒绝 XML/SSML 属性注入字符
  if (!/^[a-zA-Z]{2,3}-[a-zA-Z0-9-]{2,20}-[a-zA-Z0-9]+Neural$/.test(clean)) {
    throw makeTtsError('TTS_INVALID_INPUT', '无效的语音人声标识：' + clean, { fallbackRecommended: false });
  }
  return clean;
}

function extractLocaleFromVoice(voiceId) {
  const m = /^([a-zA-Z]{2,3}-[a-zA-Z]{2,4})-/.exec(voiceId);
  return m ? m[1] : 'zh-CN';
}

/**
 * SSML 安全转义：清除 XML 1.0 非法控制字符并转义全部 5 个 XML 实体，彻底阻断标签注入。
 */
function escapeSsmlText(text) {
  return String(text == null ? '' : text)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatRate(rate = 1.0) {
  if (typeof rate === 'string') {
    const clean = rate.trim();
    if (/^[+-]\d{1,3}%$/.test(clean)) {
      const pct = Math.max(-75, Math.min(200, Number(clean.slice(0, -1))));
      return `${pct >= 0 ? '+' : ''}${pct}%`;
    }
    const num = Number(clean);
    if (Number.isFinite(num)) rate = num;
    else return '+0%';
  }
  const n = Number(rate);
  if (!Number.isFinite(n) || n <= 0) return '+0%';
  const clamped = Math.max(0.25, Math.min(3.0, n));
  const pct = Math.round((clamped - 1) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

function formatPitch(pitch = 0) {
  if (typeof pitch === 'string') {
    const clean = pitch.trim();
    if (/^[+-]\d{1,3}Hz$/i.test(clean)) {
      const hz = Math.max(-50, Math.min(50, Number(clean.slice(0, -2))));
      return `${hz >= 0 ? '+' : ''}${hz}Hz`;
    }
    if (/^[+-]\d{1,3}%$/.test(clean)) {
      const pct = Math.max(-50, Math.min(50, Number(clean.slice(0, -1))));
      return `${pct >= 0 ? '+' : ''}${pct}%`;
    }
    const num = Number(clean);
    if (Number.isFinite(num)) pitch = num;
    else return '+0Hz';
  }
  const hz = Math.max(-50, Math.min(50, Math.round(Number(pitch) || 0)));
  return `${hz >= 0 ? '+' : ''}${hz}Hz`;
}

function formatVolume(volume = 0) {
  if (typeof volume === 'string') {
    const clean = volume.trim();
    if (/^[+-]\d{1,3}%$/.test(clean)) {
      const pct = Math.max(-80, Math.min(100, Number(clean.slice(0, -1))));
      return `${pct >= 0 ? '+' : ''}${pct}%`;
    }
    const num = Number(clean);
    if (Number.isFinite(num)) volume = num;
    else return '+0%';
  }
  const pct = Math.max(-80, Math.min(100, Math.round(Number(volume) || 0)));
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

function buildSsml({ text, voice = DEFAULT_VOICE, rate = 1.0, pitch = 0, volume = 0 }) {
  const safeVoice = resolveVoice(voice);
  const locale = extractLocaleFromVoice(safeVoice);
  const safeRate = formatRate(rate);
  const safePitch = formatPitch(pitch);
  const safeVolume = formatVolume(volume);
  const safeText = escapeSsmlText(text);
  return (
    `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${locale}'>` +
    `<voice name='${safeVoice}'>` +
    `<prosody pitch='${safePitch}' rate='${safeRate}' volume='${safeVolume}'>${safeText}</prosody>` +
    `</voice></speak>`
  );
}

/**
 * 生成微软 Edge-TTS 要求的 5 分钟滚动窗口 Sec-MS-GEC 令牌（Windows FileTime 100ns ticks + SHA-256）。
 */
function generateSecMsGec(nowMs = Date.now()) {
  const sec = Math.floor(Number(nowMs) / 1000) + WIN_EPOCH_OFFSET_SEC;
  const alignedSec = sec - (sec % 300);
  const ticks = BigInt(alignedSec) * 10000000n;
  return createHash('sha256')
    .update(`${ticks.toString()}${TRUSTED_CLIENT_TOKEN}`, 'ascii')
    .digest('hex')
    .toUpperCase();
}

function buildEdgeTtsUrl(connectionId, nowMs = Date.now()) {
  const secMsGec = generateSecMsGec(nowMs);
  const params = new URLSearchParams({
    TrustedClientToken: TRUSTED_CLIENT_TOKEN,
    ConnectionId: connectionId,
    'Sec-MS-GEC': secMsGec,
    'Sec-MS-GEC-Version': SEC_MS_GEC_VERSION,
  });
  return `${EDGE_TTS_BASE_URL}?${params.toString()}`;
}

function buildSpeechConfigMessage(outputFormat = DEFAULT_OUTPUT_FORMAT, timestamp = new Date().toUTCString()) {
  const payload = JSON.stringify({
    context: {
      synthesis: {
        audio: {
          metadataoptions: {
            sentenceBoundaryEnabled: 'true',
            wordBoundaryEnabled: 'true',
          },
          outputFormat,
        },
      },
    },
  });
  return (
    `X-Timestamp:${timestamp}\r\n` +
    `Content-Type:application/json; charset=utf-8\r\n` +
    `Path:speech.config\r\n\r\n` +
    payload
  );
}

function buildSsmlMessage(requestId, ssml, timestamp = new Date().toUTCString()) {
  return (
    `X-RequestId:${requestId}\r\n` +
    `Content-Type:application/ssml+xml\r\n` +
    `X-Timestamp:${timestamp}\r\n` +
    `Path:ssml\r\n\r\n` +
    ssml
  );
}

function parseHeadersBlock(headerText) {
  const headers = {};
  for (const line of String(headerText || '').split('\r\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    headers[key] = val;
  }
  return headers;
}

function ticksToMs(ticks) {
  const n = Number(ticks);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round((n / 10000) * 100) / 100;
}

/**
 * 解析 Edge-TTS 服务端下发的文本帧（`audio.metadata` / `turn.end` / `turn.start`）。
 */
function parseTextMessage(rawText) {
  const str = String(rawText || '');
  const sep = str.indexOf('\r\n\r\n');
  const headerBlock = sep === -1 ? str : str.slice(0, sep);
  const body = sep === -1 ? '' : str.slice(sep + 4);
  const headers = parseHeadersBlock(headerBlock);
  const msgPath = (headers.path || '').toLowerCase();

  if (msgPath === 'turn.end') {
    return { kind: 'turn.end', headers, boundaries: [] };
  }

  if (msgPath === 'audio.metadata') {
    const boundaries = [];
    try {
      const parsed = JSON.parse(body);
      const list = Array.isArray(parsed?.Metadata) ? parsed.Metadata : [];
      for (const item of list) {
        const typeRaw = String(item?.Type || '');
        if (typeRaw !== 'WordBoundary' && typeRaw !== 'SentenceBoundary') continue;
        const data = item.Data || {};
        const textVal = typeof data.text === 'object' && data.text !== null
          ? String(data.text.Text ?? '')
          : String(data.Text ?? data.text ?? '');
        boundaries.push({
          type: typeRaw === 'SentenceBoundary' ? 'sentence' : 'word',
          offsetMs: ticksToMs(data.Offset),
          durationMs: ticksToMs(data.Duration),
          text: textVal,
        });
      }
    } catch {
      // 单条 metadata 解析异常不阻断音频主干
    }
    return { kind: 'audio.metadata', headers, boundaries };
  }

  return { kind: msgPath || 'unknown', headers, boundaries: [] };
}

/**
 * 解析 Edge-TTS 服务端下发的二进制帧：2 字节大端头长 + UTF-8 头部 + 原始 MP3 字节块。
 */
function parseBinaryMessage(data) {
  const buf = Buffer.isBuffer(data)
    ? data
    : (data instanceof ArrayBuffer
      ? Buffer.from(data)
      : (ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null));
  if (!buf || buf.length < 2) return null;
  const headerLen = buf.readUInt16BE(0);
  if (2 + headerLen > buf.length) return null;
  const headerText = buf.subarray(2, 2 + headerLen).toString('utf8');
  const headers = parseHeadersBlock(headerText);
  if ((headers.path || '').toLowerCase() !== 'audio') return null;
  const audioChunk = buf.subarray(2 + headerLen);
  if (audioChunk.length === 0) return null;
  return { headers, audioChunk: Buffer.from(audioChunk) };
}

function computeCacheKey({ voice, rate, pitch, volume, outputFormat, text }) {
  const normalized = JSON.stringify([
    resolveVoice(voice),
    formatRate(rate),
    formatPitch(pitch),
    formatVolume(volume),
    String(outputFormat || DEFAULT_OUTPUT_FORMAT),
    String(text || ''),
  ]);
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function defaultCacheDir() {
  return path.join(os.tmpdir(), 'kirakira-edge-tts-cache');
}

async function readCacheEntry(cacheDir, key) {
  const audioPath = path.join(cacheDir, `${key}.mp3`);
  const metaPath = path.join(cacheDir, `${key}.meta.json`);
  try {
    const [audioBuffer, metaRaw] = await Promise.all([
      p.readFile(audioPath),
      p.readFile(metaPath, 'utf8'),
    ]);
    const meta = JSON.parse(metaRaw);
    if (!audioBuffer.length || !meta || !Array.isArray(meta.boundaries)) return null;
    // LRU 访问时间刷新（更新 meta 文件的 mtime 与内存时间戳）
    const now = new Date();
    await Promise.all([
      p.utimes(audioPath, now, now).catch(() => {}),
      p.utimes(metaPath, now, now).catch(() => {}),
    ]);
    return {
      audioBuffer,
      audioPath,
      boundaries: meta.boundaries,
      voice: meta.voice,
      rate: meta.rate,
      pitch: meta.pitch,
      volume: meta.volume,
      outputFormat: meta.outputFormat || DEFAULT_OUTPUT_FORMAT,
      mimeType: 'audio/mpeg',
      cacheKey: key,
      fromCache: true,
    };
  } catch {
    return null;
  }
}

async function pruneCacheLru(cacheDir, { maxCacheBytes, maxCacheEntries }) {
  let entries;
  try {
    entries = await p.readdir(cacheDir, { withFileTypes: true });
  } catch {
    return { removed: 0, totalBytes: 0, count: 0 };
  }
  const items = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.mp3')) continue;
    const key = entry.name.slice(0, -4);
    const audioPath = path.join(cacheDir, entry.name);
    const metaPath = path.join(cacheDir, `${key}.meta.json`);
    try {
      const ast = await p.stat(audioPath);
      let mtimeMs = ast.mtimeMs;
      let totalSize = ast.size;
      try {
        const mst = await p.stat(metaPath);
        mtimeMs = Math.max(mtimeMs, mst.mtimeMs);
        totalSize += mst.size;
      } catch {}
      items.push({ key, audioPath, metaPath, mtimeMs, size: totalSize });
    } catch {}
  }

  // 最久未访问优先淘汰
  items.sort((a, b) => a.mtimeMs - b.mtimeMs);
  let totalBytes = items.reduce((sum, it) => sum + it.size, 0);
  let count = items.length;
  let removed = 0;

  for (const item of items) {
    if (count <= maxCacheEntries && totalBytes <= maxCacheBytes) break;
    await Promise.all([
      p.unlink(item.audioPath).catch(() => {}),
      p.unlink(item.metaPath).catch(() => {}),
    ]);
    totalBytes -= item.size;
    count--;
    removed++;
  }
  return { removed, totalBytes, count };
}

async function writeCacheEntry(cacheDir, key, data, limits) {
  await p.mkdir(cacheDir, { recursive: true });
  const audioPath = path.join(cacheDir, `${key}.mp3`);
  const metaPath = path.join(cacheDir, `${key}.meta.json`);
  const tmpAudio = path.join(cacheDir, `.tmp-${randomUUID()}.mp3`);
  const tmpMeta = path.join(cacheDir, `.tmp-${randomUUID()}.meta.json`);
  const metaJson = JSON.stringify({
    key,
    voice: data.voice,
    rate: data.rate,
    pitch: data.pitch,
    volume: data.volume,
    outputFormat: data.outputFormat,
    audioBytes: data.audioBuffer.length,
    boundaries: data.boundaries,
    createdAt: Date.now(),
  });
  try {
    await p.writeFile(tmpAudio, data.audioBuffer);
    await p.writeFile(tmpMeta, metaJson, 'utf8');
    await p.rename(tmpAudio, audioPath);
    await p.rename(tmpMeta, metaPath);
  } catch (err) {
    await Promise.all([
      p.unlink(tmpAudio).catch(() => {}),
      p.unlink(tmpMeta).catch(() => {}),
    ]);
    throw err;
  }
  await pruneCacheLru(cacheDir, limits);
  return audioPath;
}

async function normalizeWsMessageData(raw) {
  if (typeof raw === 'string') return { isText: true, data: raw };
  if (Buffer.isBuffer(raw) || raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
    return { isText: false, data: raw };
  }
  if (raw && typeof raw.arrayBuffer === 'function') {
    return { isText: false, data: await raw.arrayBuffer() };
  }
  return { isText: true, data: String(raw || '') };
}

function createEdgeTtsService(config = {}) {
  const cacheDir = config.cacheDir ? path.resolve(config.cacheDir) : defaultCacheDir();
  const maxCacheBytes = Number.isFinite(config.maxCacheBytes) && config.maxCacheBytes > 0
    ? config.maxCacheBytes
    : DEFAULT_MAX_CACHE_BYTES;
  const maxCacheEntries = Number.isSafeInteger(config.maxCacheEntries) && config.maxCacheEntries > 0
    ? config.maxCacheEntries
    : DEFAULT_MAX_CACHE_ENTRIES;
  const defaultTimeoutMs = Number.isFinite(config.timeoutMs) && config.timeoutMs > 0
    ? config.timeoutMs
    : DEFAULT_TIMEOUT_MS;
  const defaultWsImpl = config.WebSocketImpl || null;

  async function synthesize(options = {}) {
    const rawText = typeof options === 'string' ? options : options.text;
    const text = String(rawText == null ? '' : rawText).trim();
    if (!text) {
      throw makeTtsError('TTS_INVALID_INPUT', '朗读文本不能为空', { fallbackRecommended: false });
    }
    if (text.length > MAX_TEXT_LENGTH) {
      throw makeTtsError('TTS_INVALID_INPUT', `单次合成文本不能超过 ${MAX_TEXT_LENGTH} 字符`, { fallbackRecommended: false });
    }

    const voice = resolveVoice(options.voice || DEFAULT_VOICE);
    const rate = formatRate(options.rate ?? 1.0);
    const pitch = formatPitch(options.pitch ?? 0);
    const volume = formatVolume(options.volume ?? 0);
    const outputFormat = String(options.outputFormat || DEFAULT_OUTPUT_FORMAT);
    const useCache = options.useCache !== false;
    const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : defaultTimeoutMs;
    const signal = options.signal || null;
    const WsCtor = options.WebSocketImpl || defaultWsImpl || globalThis.WebSocket;

    if (signal?.aborted) {
      throw makeTtsError('TTS_ABORTED', '听书合成已取消', { fallbackRecommended: false });
    }

    const cacheKey = computeCacheKey({ voice, rate, pitch, volume, outputFormat, text });
    if (useCache) {
      const cached = await readCacheEntry(cacheDir, cacheKey);
      if (cached) return cached;
    }

    if (typeof WsCtor !== 'function') {
      throw makeTtsError('TTS_UNAVAILABLE', '当前运行环境不支持原生 WebSocket，请回退系统朗读', { fallbackRecommended: true });
    }

    const connectionId = randomUUID().replace(/-/g, '');
    const requestId = randomUUID().replace(/-/g, '');
    const url = buildEdgeTtsUrl(connectionId);
    const ssml = buildSsml({ text, voice, rate, pitch, volume });
    const headers = {
      Pragma: 'no-cache',
      'Cache-Control': 'no-cache',
      Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
      'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_FULL_VERSION} Safari/537.36 Edg/${CHROMIUM_FULL_VERSION}`,
    };

    const result = await new Promise((resolve, reject) => {
      let ws;
      let settled = false;
      let completedByTurnEnd = false;
      const audioChunks = [];
      const boundaries = [];
      let pendingQueue = Promise.resolve();

      const cleanup = () => {
        clearTimeout(timer);
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
        if (ws) {
          try {
            if (ws.readyState === 0 || ws.readyState === 1) ws.close();
          } catch {}
        }
      };

      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const finish = () => {
        if (settled) return;
        settled = true;
        cleanup();
        const audioBuffer = Buffer.concat(audioChunks);
        if (audioBuffer.length === 0) {
          reject(makeTtsError('TTS_EMPTY_AUDIO', 'Edge-TTS 未返回有效音频数据，已建议回退系统朗读'));
          return;
        }
        boundaries.sort((a, b) => a.offsetMs - b.offsetMs);
        resolve({ audioBuffer, boundaries });
      };

      const onAbort = () => fail(makeTtsError('TTS_ABORTED', '听书合成已取消', { fallbackRecommended: false }));
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      const timer = setTimeout(() => {
        fail(makeTtsError('TTS_TIMEOUT', `Edge-TTS 合成超时（${timeoutMs}ms），已建议回退系统朗读`));
      }, timeoutMs);

      try {
        ws = new WsCtor(url, { headers });
        if ('binaryType' in ws) ws.binaryType = 'arraybuffer';
      } catch (err) {
        fail(makeTtsError('TTS_NETWORK_ERROR', 'Edge-TTS 连接创建失败：' + String(err?.message || err), { cause: err }));
        return;
      }

      const handleOpen = () => {
        if (settled) return;
        try {
          const ts = new Date().toUTCString();
          ws.send(buildSpeechConfigMessage(outputFormat, ts));
          ws.send(buildSsmlMessage(requestId, ssml, ts));
        } catch (err) {
          fail(makeTtsError('TTS_PROTOCOL_ERROR', 'Edge-TTS 发送合成指令失败：' + String(err?.message || err), { cause: err }));
        }
      };

      const handleMessage = (event) => {
        if (settled) return;
        const payload = event && Object.prototype.hasOwnProperty.call(event, 'data') ? event.data : event;
        // 串行排空异步 Blob 解码，保证音频块与 turn.end 严格按到达顺序处理
        pendingQueue = pendingQueue.then(async () => {
          if (settled) return;
          const normalized = await normalizeWsMessageData(payload);
          if (normalized.isText) {
            const parsed = parseTextMessage(normalized.data);
            if (parsed.kind === 'audio.metadata' && parsed.boundaries.length > 0) {
              boundaries.push(...parsed.boundaries);
            } else if (parsed.kind === 'turn.end') {
              completedByTurnEnd = true;
              finish();
            }
          } else {
            const bin = parseBinaryMessage(normalized.data);
            if (bin && bin.audioChunk.length > 0) {
              audioChunks.push(bin.audioChunk);
            }
          }
        }).catch((err) => {
          fail(makeTtsError('TTS_PROTOCOL_ERROR', 'Edge-TTS 音频帧解析失败：' + String(err?.message || err), { cause: err }));
        });
      };

      const handleError = (event) => {
        const detail = event?.message || event?.error?.message || '网络连接异常';
        fail(makeTtsError('TTS_NETWORK_ERROR', 'Edge-TTS 连接失败：' + detail, { cause: event?.error || event }));
      };

      const handleClose = (event) => {
        pendingQueue.then(() => {
          if (settled) return;
          if (completedByTurnEnd) {
            finish();
            return;
          }
          const code = event?.code;
          const reason = event?.reason ? `（${event.reason}）` : '';
          fail(makeTtsError('TTS_NETWORK_ERROR', `Edge-TTS 连接提前断开（code=${code ?? 'unknown'}）${reason}，已建议回退系统朗读`));
        });
      };

      if (typeof ws.addEventListener === 'function') {
        ws.addEventListener('open', handleOpen);
        ws.addEventListener('message', handleMessage);
        ws.addEventListener('error', handleError);
        ws.addEventListener('close', handleClose);
      } else if (typeof ws.on === 'function') {
        ws.on('open', handleOpen);
        ws.on('message', handleMessage);
        ws.on('error', handleError);
        ws.on('close', handleClose);
      } else {
        ws.onopen = handleOpen;
        ws.onmessage = handleMessage;
        ws.onerror = handleError;
        ws.onclose = handleClose;
      }
    });

    let audioPath = null;
    if (useCache) {
      try {
        audioPath = await writeCacheEntry(cacheDir, cacheKey, {
          audioBuffer: result.audioBuffer,
          boundaries: result.boundaries,
          voice,
          rate,
          pitch,
          volume,
          outputFormat,
        }, { maxCacheBytes, maxCacheEntries });
      } catch {
        // 缓存写入失败不影响本次播放返回
      }
    }

    return {
      audioBuffer: result.audioBuffer,
      audioPath,
      boundaries: result.boundaries,
      voice,
      rate,
      pitch,
      volume,
      outputFormat,
      mimeType: 'audio/mpeg',
      cacheKey,
      fromCache: false,
    };
  }

  async function synthesizeSafe(options = {}) {
    try {
      const data = await synthesize(options);
      return { ok: true, ...data };
    } catch (err) {
      return {
        ok: false,
        code: err?.code || 'TTS_UNKNOWN_ERROR',
        error: String(err?.message || err),
        fallbackRecommended: err?.fallbackRecommended !== false,
      };
    }
  }

  async function getCacheStats() {
    let entries = [];
    try {
      entries = await p.readdir(cacheDir, { withFileTypes: true });
    } catch {
      return { cacheDir, count: 0, totalBytes: 0, maxCacheBytes, maxCacheEntries };
    }
    let count = 0;
    let totalBytes = 0;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      try {
        const st = await p.stat(path.join(cacheDir, entry.name));
        totalBytes += st.size;
        if (entry.name.endsWith('.mp3')) count++;
      } catch {}
    }
    return { cacheDir, count, totalBytes, maxCacheBytes, maxCacheEntries };
  }

  async function clearCache() {
    let entries = [];
    try {
      entries = await p.readdir(cacheDir, { withFileTypes: true });
    } catch {
      return { cleared: 0 };
    }
    let cleared = 0;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (entry.name.endsWith('.mp3') || entry.name.endsWith('.meta.json')) {
        await p.unlink(path.join(cacheDir, entry.name)).catch(() => {});
        if (entry.name.endsWith('.mp3')) cleared++;
      }
    }
    return { cleared };
  }

  return {
    cacheDir,
    synthesize,
    synthesizeSafe,
    getCacheStats,
    clearCache,
    listVoices,
    resolveVoice,
  };
}

const defaultService = createEdgeTtsService();

module.exports = {
  TRUSTED_CLIENT_TOKEN,
  EDGE_TTS_BASE_URL,
  DEFAULT_OUTPUT_FORMAT,
  DEFAULT_VOICE,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_CACHE_BYTES,
  DEFAULT_MAX_CACHE_ENTRIES,
  MAX_TEXT_LENGTH,
  VOICES,
  listVoices,
  resolveVoice,
  escapeSsmlText,
  formatRate,
  formatPitch,
  formatVolume,
  buildSsml,
  generateSecMsGec,
  buildEdgeTtsUrl,
  buildSpeechConfigMessage,
  buildSsmlMessage,
  parseTextMessage,
  parseBinaryMessage,
  computeCacheKey,
  createEdgeTtsService,
  synthesize: defaultService.synthesize,
  synthesizeSafe: defaultService.synthesizeSafe,
  getCacheStats: defaultService.getCacheStats,
  clearCache: defaultService.clearCache,
};
