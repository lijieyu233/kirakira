const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { randomUUID } = require('crypto');
const { videoUrl, sign } = require('../browser/browser-subtitles');

const DEFAULT_MODEL = 'faster-whisper-base';
const DEFAULT_MAX_BYTES = 200 * 1024 * 1024; // 200MB 音视频大小护栏，防止主进程内存溢出
const REQUEST_TIMEOUT_MS = 15000;
const TRANSCRIBE_TIMEOUT_MS = 10 * 60 * 1000;

const MEDIA_MIME_MAP = {
  '.mp4': 'audio/mp4',
  '.m4a': 'audio/mp4',
  '.m4s': 'audio/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'audio/webm',
  '.avi': 'video/x-msvideo',
  '.flv': 'video/x-flv',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.wma': 'audio/x-ms-wma',
};

const fail = (code, message) => Object.assign(Error(message), { code });

function validateConfig(raw = {}) {
  const endpointRaw = String(raw?.endpoint || '').trim();
  if (!endpointRaw) {
    throw fail('ASR_NOT_CONFIGURED', '请先在「设置 → 语音转写」中配置接口地址');
  }
  let parsed;
  try {
    parsed = new URL(endpointRaw);
  } catch {
    throw fail('ASR_ENDPOINT_INVALID', '语音转写接口地址格式无效');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw fail('ASR_ENDPOINT_INVALID', '语音转写接口仅支持 http 或 https 协议');
  }
  const apiKey = String(raw?.apiKey || '').trim();
  const model = String(raw?.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const language = String(raw?.language || 'auto').trim() || 'auto';
  const vadFilter = raw?.vadFilter !== false;
  return {
    endpoint: parsed.href,
    origin: parsed.origin,
    apiKey,
    model,
    language,
    vadFilter,
  };
}

function normalizeSegments(data) {
  const rawList = Array.isArray(data?.segments) ? data.segments : [];
  const cues = [];
  for (const seg of rawList) {
    if (!seg || typeof seg !== 'object') continue;
    const text = String(seg.text ?? seg.content ?? '').trim();
    if (!text) continue;
    const fromRaw = Number(seg.start ?? seg.from);
    const toRaw = Number(seg.end ?? seg.to);
    const from = Number.isFinite(fromRaw) && fromRaw >= 0 ? Math.round(fromRaw * 100) / 100 : 0;
    const to = Number.isFinite(toRaw) && toRaw >= from ? Math.round(toRaw * 100) / 100 : Math.round((from + 2) * 100) / 100;
    cues.push({ from, to, text });
  }
  if (!cues.length && typeof data?.text === 'string' && data.text.trim()) {
    cues.push({ from: 0, to: 10, text: data.text.trim() });
  }
  if (!cues.length) {
    throw fail('ASR_EMPTY', '语音转写未返回有效字幕片段');
  }
  return cues;
}

function buildMultipartBody({ fields = {}, fileField = 'file', filename = 'audio.m4a', mimeType = 'application/octet-stream', buffer }) {
  const boundary = '----MyIdeAsrBoundary' + randomUUID().replace(/-/g, '');
  const parts = [];
  for (const [key, val] of Object.entries(fields)) {
    if (val === undefined || val === null || val === '') continue;
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${String(val)}\r\n`,
      'utf8'
    ));
  }
  const safeName = String(filename || 'audio.m4a').replace(/["\r\n]/g, '_');
  parts.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${safeName}"\r\nContent-Type: ${mimeType || 'application/octet-stream'}\r\n\r\n`,
    'utf8'
  ));
  parts.push(Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer));
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));
  return {
    boundary,
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(parts),
  };
}

function pickBestAudioTrack(dashAudio) {
  const list = Array.isArray(dashAudio) ? dashAudio.filter((a) => a && (a.baseUrl || a.base_url || (Array.isArray(a.backupUrl) && a.backupUrl[0]) || (Array.isArray(a.backup_url) && a.backup_url[0]))) : [];
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => (Number(a.bandwidth) || 0) - (Number(b.bandwidth) || 0));
  // 语音转写优先选择 >= 48kbps 的最低码率（如 B 站 64kbps 语音流），减小上传体积并加快云端识别
  const speechClear = sorted.filter((a) => (Number(a.bandwidth) || 0) >= 48000);
  const chosen = speechClear.length ? speechClear[0] : sorted[sorted.length - 1];
  const url = chosen.baseUrl || chosen.base_url || chosen.backupUrl?.[0] || chosen.backup_url?.[0] || '';
  return url ? { url, bandwidth: Number(chosen.bandwidth) || 0, mimeType: chosen.mimeType || chosen.mime_type || 'audio/mp4' } : null;
}

function directHttpRequest(urlStr, { method = 'GET', headers = {}, body = null, signal, onUploadProgress, onWaiting } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || fail('ABORTED', '请求已取消'));
      return;
    }
    const parsed = new URL(urlStr);
    const mod = parsed.protocol === 'https:' ? https : http;
    const reqHeaders = { ...headers };
    const bodyBuf = body ? (Buffer.isBuffer(body) ? body : Buffer.from(body)) : null;
    if (bodyBuf && !reqHeaders['Content-Length'] && !reqHeaders['content-length']) {
      reqHeaders['Content-Length'] = String(bodyBuf.length);
    }

    let settled = false;
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    };

    const req = mod.request(parsed, { method, headers: reqHeaders }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', finishErr);
      res.on('end', () => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        const rawText = Buffer.concat(chunks).toString('utf8');
        const status = res.statusCode || 0;
        resolve({
          ok: status >= 200 && status < 300,
          status,
          text: async () => rawText,
          json: async () => JSON.parse(rawText),
        });
      });
    });

    const onAbort = () => {
      const reason = signal?.reason || fail('ABORTED', '请求已取消');
      req.destroy(reason);
      finishErr(reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    req.on('error', finishErr);

    if (!bodyBuf || !bodyBuf.length) {
      req.end(() => { try { onWaiting?.(); } catch {} });
      return;
    }

    const CHUNK_SIZE = 256 * 1024;
    let offset = 0;
    const writeNext = () => {
      if (settled || signal?.aborted) return;
      while (offset < bodyBuf.length) {
        const end = Math.min(offset + CHUNK_SIZE, bodyBuf.length);
        const canContinue = req.write(bodyBuf.subarray(offset, end));
        offset = end;
        try { onUploadProgress?.(offset, bodyBuf.length); } catch {}
        if (!canContinue && offset < bodyBuf.length) {
          req.once('drain', writeNext);
          return;
        }
      }
      req.end(() => { try { onWaiting?.(); } catch {} });
    };
    writeNext();
  });
}

function createService({ netFetch, fsPromises = fs.promises, maxBytes = DEFAULT_MAX_BYTES, now = Date.now } = {}) {
  const tasks = new Map();

  const requestFn = (url, init) => {
    if (typeof netFetch === 'function') return netFetch(url, init);
    return directHttpRequest(url, init);
  };

  async function testConnection(rawConfig) {
    let cfg;
    try {
      cfg = validateConfig(rawConfig);
    } catch (err) {
      return { ok: false, errorCode: err.code || 'ASR_CONFIG_INVALID', error: err.message };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(fail('ASR_TIMEOUT', '连接测试超时')), 10000);
    try {
      const healthUrl = new URL('/health', cfg.origin).href;
      let healthData = null;
      try {
        const hRes = await requestFn(healthUrl, {
          method: 'GET',
          headers: cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {},
          signal: controller.signal,
        });
        if (hRes.status === 401 || hRes.status === 403) {
          return { ok: false, errorCode: 'ASR_AUTH_FAILED', error: `鉴权失败（HTTP ${hRes.status}），请检查 API Key` };
        }
        if (hRes.ok) {
          try { healthData = await hRes.json(); } catch {}
        }
      } catch (err) {
        if (controller.signal.aborted) throw err;
        // 若 /health 不可达，继续探测主转写端点以给出更准确诊断
      }

      // 向转写端点发送空表单探测鉴权与路由是否有效（鉴权失败返回 401/403，缺少 file 返回 400/422 即证明鉴权与路由正常）
      const probe = buildMultipartBody({ fields: { model: cfg.model }, buffer: Buffer.alloc(0), filename: '' });
      // 构造不带 file 的轻量探测体
      const boundary = '----MyIdeProbe' + randomUUID().replace(/-/g, '');
      const probeBody = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n${cfg.model}\r\n--${boundary}--\r\n`, 'utf8');
      void probe;
      const eRes = await requestFn(cfg.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
        },
        body: probeBody,
        signal: controller.signal,
      });

      if (eRes.status === 401 || eRes.status === 403) {
        return { ok: false, errorCode: 'ASR_AUTH_FAILED', error: `Bearer Token 鉴权失败（HTTP ${eRes.status}）` };
      }
      if (eRes.status === 404) {
        return { ok: false, errorCode: 'ASR_NOT_FOUND', error: '转写接口路径不存在（HTTP 404），请检查接口地址' };
      }
      if (eRes.status >= 500) {
        return { ok: false, errorCode: 'ASR_SERVER_ERROR', error: `转写服务异常（HTTP ${eRes.status}）` };
      }

      return {
        ok: true,
        health: healthData,
        status: eRes.status,
        message: healthData ? '连接成功：服务健康且鉴权通过' : '连接成功：接口可达且鉴权通过',
      };
    } catch (err) {
      const msg = controller.signal.aborted ? '连接测试超时，请检查服务地址与网络' : (err?.message || '连接转写服务失败');
      return { ok: false, errorCode: err?.code || 'ASR_NETWORK_ERROR', error: msg };
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchBiliAudio(wc, targetUrl, { signal, onProgress } = {}) {
    if (!wc || wc.isDestroyed?.()) {
      throw fail('BROWSER_NOT_OPEN', '请先打开 B 站视频并登录 B 站');
    }
    const target = videoUrl(targetUrl || wc.getURL());
    const emit = (p) => { try { onProgress?.(p); } catch {} };

    async function fetchJson(url) {
      let reqTimer;
      const reqCtrl = new AbortController();
      const onAbort = () => reqCtrl.abort(signal.reason);
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        reqTimer = setTimeout(() => reqCtrl.abort(fail('ASR_BILI_TIMEOUT', 'B 站接口响应超时')), REQUEST_TIMEOUT_MS);
        const res = await wc.session.fetch(url, {
          method: 'GET',
          credentials: 'include',
          redirect: 'error',
          cache: 'no-store',
          signal: reqCtrl.signal,
          referrer: target.url,
          headers: { 'User-Agent': wc.getUserAgent(), 'Cache-Control': 'no-cache' },
        });
        if (!res.ok) throw fail('ASR_BILI_HTTP', `B 站接口返回 HTTP ${res.status}`);
        return await res.json();
      } finally {
        clearTimeout(reqTimer);
        signal?.removeEventListener('abort', onAbort);
      }
    }

    emit({ stage: 'fetching_audio', progress: 8, message: '正在获取 B 站视频信息…' });
    const info = await fetchJson('https://api.bilibili.com/x/web-interface/view?bvid=' + target.bvid);
    if (info?.code !== 0) throw fail('ASR_BILI_UNAVAILABLE', `B 站视频信息不可用（code ${info?.code}）`);
    const part = info.data?.pages?.find((item) => item.page === target.part);
    if (!part?.cid) throw fail('ASR_BILI_PART_INVALID', '目标分 P 不存在');

    const video = {
      bvid: target.bvid,
      cid: part.cid,
      part: target.part,
      title: String(info.data?.title || '').slice(0, 300),
      partTitle: String(part.part || '').slice(0, 300),
      duration: Number(part.duration) || 0,
      url: target.url,
    };

    emit({ stage: 'fetching_audio', progress: 15, message: '正在解析 B 站音频流地址…' });
    const nav = await fetchJson('https://api.bilibili.com/x/web-interface/nav');
    const query = sign({ bvid: video.bvid, cid: video.cid, qn: 64, fnval: 16, fnver: 0, fourk: 1 }, nav?.data?.wbi_img, now());
    const play = await fetchJson('https://api.bilibili.com/x/player/wbi/playurl?' + query);
    if (play?.code !== 0) throw fail('ASR_BILI_PLAYURL', `获取 B 站播放流失败（code ${play?.code}）`);

    const track = pickBestAudioTrack(play?.data?.dash?.audio);
    if (!track) throw fail('ASR_BILI_NO_AUDIO', '未获取到 B 站 DASH 音频流（可能需要先在内置浏览器登录）');

    emit({ stage: 'fetching_audio', progress: 22, message: '正在拉取 B 站音频流…' });
    const audioRes = await wc.session.fetch(track.url, {
      method: 'GET',
      credentials: 'include',
      referrer: target.url,
      signal,
      headers: {
        'User-Agent': wc.getUserAgent(),
        Referer: 'https://www.bilibili.com/',
      },
    });
    if (!audioRes.ok) throw fail('ASR_BILI_AUDIO_HTTP', `拉取 B 站音频流失败（HTTP ${audioRes.status}）`);

    const totalLen = Number(audioRes.headers?.get?.('content-length') || 0);
    if (totalLen > maxBytes) {
      throw fail('ASR_MEDIA_TOO_LARGE', `音频流体积过大（超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限）`);
    }

    const parts = [];
    let received = 0;
    if (audioRes.body && typeof audioRes.body.getReader === 'function') {
      const reader = audioRes.body.getReader();
      while (true) {
        if (signal?.aborted) {
          try { await reader.cancel(); } catch {}
          throw signal.reason || fail('TRANSCRIBE_CANCELLED', '已取消语音转写');
        }
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.from(value);
        received += buf.length;
        if (received > maxBytes) {
          try { await reader.cancel(); } catch {}
          throw fail('ASR_MEDIA_TOO_LARGE', `音频流体积超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`);
        }
        parts.push(buf);
        if (totalLen > 0) {
          const pct = Math.min(52, 22 + Math.round((received / totalLen) * 30));
          emit({ stage: 'fetching_audio', progress: pct, message: `正在拉取 B 站音频流（${Math.round(received / 1024 / 1024 * 10) / 10}MB）…` });
        }
      }
    } else {
      const arrBuf = await audioRes.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      if (buf.length > maxBytes) throw fail('ASR_MEDIA_TOO_LARGE', `音频流体积超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`);
      parts.push(buf);
    }

    const buffer = Buffer.concat(parts);
    if (!buffer.length) throw fail('ASR_AUDIO_EMPTY', '拉取到的 B 站音频流为空');
    return {
      buffer,
      filename: `${video.bvid}_p${video.part}.m4a`,
      mimeType: track.mimeType || 'audio/mp4',
      video,
    };
  }

  async function readLocalMedia(filePath, { signal, onProgress } = {}) {
    const cleanPath = String(filePath || '').trim();
    if (!cleanPath) throw fail('ASR_FILE_REQUIRED', '请先打开或选择本地音视频文件');
    const ext = path.extname(cleanPath).toLowerCase();
    if (!MEDIA_MIME_MAP[ext]) {
      throw fail('ASR_FORMAT_UNSUPPORTED', `不支持的音视频格式：${ext || '未知'}`);
    }
    let stat;
    try {
      stat = await fsPromises.stat(cleanPath);
    } catch {
      throw fail('ASR_FILE_NOT_FOUND', '找不到指定的本地音视频文件');
    }
    if (!stat.isFile()) throw fail('ASR_FILE_INVALID', '目标路径不是有效文件');
    if (stat.size <= 0) throw fail('ASR_AUDIO_EMPTY', '本地音视频文件为空');
    if (stat.size > maxBytes) {
      throw fail('ASR_MEDIA_TOO_LARGE', `本地文件过大（${Math.round(stat.size / 1024 / 1024)}MB），请控制在 ${Math.round(maxBytes / 1024 / 1024)}MB 以内`);
    }
    onProgress?.({ stage: 'fetching_audio', progress: 35, message: '正在读取本地音视频文件…' });
    const buffer = await fsPromises.readFile(cleanPath, { signal });
    return {
      buffer,
      filename: path.basename(cleanPath),
      mimeType: MEDIA_MIME_MAP[ext],
    };
  }

  async function transcribeAudio({ buffer, filename, mimeType, config, signal, onProgress }) {
    const cfg = validateConfig(config);
    const emit = (p) => { try { onProgress?.(p); } catch {} };
    const audioMb = Math.max(0.1, Math.round((buffer.length / 1024 / 1024) * 10) / 10);
    emit({ stage: 'transcribing', progress: 60, message: `正在上传音频（${audioMb} MB）…` });

    const { contentType, body } = buildMultipartBody({
      fields: {
        model: cfg.model,
        response_format: 'verbose_json',
        vad_filter: cfg.vadFilter ? 'true' : 'false',
        ...(cfg.language && cfg.language !== 'auto' ? { language: cfg.language } : {}),
      },
      fileField: 'file',
      filename,
      mimeType,
      buffer,
    });

    const timeoutCtrl = new AbortController();
    const onParentAbort = () => timeoutCtrl.abort(signal.reason);
    signal?.addEventListener('abort', onParentAbort, { once: true });
    const timer = setTimeout(() => timeoutCtrl.abort(fail('ASR_TIMEOUT', '语音转写请求超时')), TRANSCRIBE_TIMEOUT_MS);

    let lastUploadEmitAt = 0;
    let lastUploadPct = 60;
    let waitTimer = null;

    try {
      const res = await requestFn(cfg.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
          ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
        },
        body,
        signal: timeoutCtrl.signal,
        onUploadProgress: (sent, total) => {
          const tNow = Date.now();
          const ratio = total > 0 ? Math.min(1, sent / total) : 0;
          const pct = 60 + Math.round(ratio * 18);
          if (pct > lastUploadPct && (tNow - lastUploadEmitAt >= 200 || sent >= total)) {
            lastUploadPct = pct;
            lastUploadEmitAt = tNow;
            const sentMb = Math.round((sent / 1024 / 1024) * 10) / 10;
            const totalMb = Math.max(0.1, Math.round((total / 1024 / 1024) * 10) / 10);
            emit({
              stage: 'transcribing',
              progress: pct,
              message: `正在上传音频（${sentMb} / ${totalMb} MB，${Math.round(ratio * 100)}%）…`,
            });
          }
        },
        onWaiting: () => {
          const waitStart = Date.now();
          emit({ stage: 'transcribing', progress: 80, message: `音频已上传（${audioMb} MB），云端正在语音转写中…` });
          if (!waitTimer) {
            waitTimer = setInterval(() => {
              const sec = Math.max(1, Math.round((Date.now() - waitStart) / 1000));
              const pct = Math.min(96, 80 + Math.floor(sec / 8));
              emit({ stage: 'transcribing', progress: pct, message: `云端正在语音转写中（已耗时 ${sec}s）…` });
            }, 3000);
          }
        },
      });

      if (res.status === 401 || res.status === 403) {
        throw fail('ASR_AUTH_FAILED', `语音转写鉴权失败（HTTP ${res.status}），请检查 API Key`);
      }
      if (!res.ok) {
        let detail = '';
        try { detail = (await res.text()).slice(0, 200); } catch {}
        throw fail('ASR_HTTP_ERROR', `语音转写失败（HTTP ${res.status}）${detail ? '：' + detail : ''}`);
      }

      let data;
      try {
        data = await res.json();
      } catch {
        throw fail('ASR_RESPONSE_INVALID', '语音转写接口返回的不是有效 JSON');
      }

      const cues = normalizeSegments(data);
      emit({ stage: 'done', progress: 100, message: `转写完成（${cues.length} 段）` });
      return {
        cues,
        language: data?.language || cfg.language,
        text: data?.text || cues.map((c) => c.text).join('\n'),
      };
    } finally {
      if (waitTimer) clearInterval(waitTimer);
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

  async function transcribe({ mode, url, filePath, config, wc, taskId = randomUUID(), onProgress } = {}) {
    const controller = new AbortController();
    tasks.set(taskId, controller);
    try {
      validateConfig(config);
      let media;
      let video = null;
      if (mode === 'bilibili' || (!filePath && url)) {
        const res = await fetchBiliAudio(wc, url, { signal: controller.signal, onProgress });
        media = res;
        video = res.video;
      } else {
        media = await readLocalMedia(filePath, { signal: controller.signal, onProgress });
      }
      const result = await transcribeAudio({
        buffer: media.buffer,
        filename: media.filename,
        mimeType: media.mimeType,
        config,
        signal: controller.signal,
        onProgress,
      });
      return { ok: true, taskId, video, ...result };
    } catch (err) {
      const cancelled = controller.signal.aborted && (err?.code === 'TRANSCRIBE_CANCELLED' || controller.signal.reason?.code === 'TRANSCRIBE_CANCELLED');
      return {
        ok: false,
        taskId,
        cancelled: !!cancelled,
        errorCode: cancelled ? 'TRANSCRIBE_CANCELLED' : (err?.code || 'ASR_ERROR'),
        error: cancelled ? '已取消语音转写' : (err?.message || '语音转写失败'),
      };
    } finally {
      tasks.delete(taskId);
    }
  }

  function cancel(taskId) {
    if (taskId) {
      const ctrl = tasks.get(taskId);
      if (!ctrl) return { ok: false, error: '没有进行中的转写任务' };
      ctrl.abort(fail('TRANSCRIBE_CANCELLED', '已取消语音转写'));
      tasks.delete(taskId);
      return { ok: true, taskId };
    }
    let count = 0;
    for (const [id, ctrl] of tasks.entries()) {
      ctrl.abort(fail('TRANSCRIBE_CANCELLED', '已取消语音转写'));
      tasks.delete(id);
      count++;
    }
    return { ok: count > 0, cancelled: count };
  }

  return {
    validateConfig,
    normalizeSegments,
    buildMultipartBody,
    pickBestAudioTrack,
    testConnection,
    fetchBiliAudio,
    readLocalMedia,
    transcribeAudio,
    transcribe,
    cancel,
  };
}

module.exports = {
  DEFAULT_MODEL,
  DEFAULT_MAX_BYTES,
  MEDIA_MIME_MAP,
  validateConfig,
  normalizeSegments,
  buildMultipartBody,
  pickBestAudioTrack,
  createService,
};
