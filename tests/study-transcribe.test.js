const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  createService,
  validateConfig,
  normalizeSegments,
  buildMultipartBody,
  pickBestAudioTrack,
} = require('../src/main/study/study-transcribe');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  PASS', name);
}

(async () => {
  await test('validateConfig 校验配置与默认值', async () => {
    assert.throws(() => validateConfig({}), /请先在/);
    assert.throws(() => validateConfig({ endpoint: 'ftp://example.com/asr' }), /http 或 https/);
    assert.throws(() => validateConfig({ endpoint: 'not-a-url' }), /格式无效/);

    const cfg = validateConfig({
      endpoint: 'http://134.175.67.86:8094/v1/audio/transcriptions',
      apiKey: '  secret-token  ',
    });
    assert.equal(cfg.endpoint, 'http://134.175.67.86:8094/v1/audio/transcriptions');
    assert.equal(cfg.origin, 'http://134.175.67.86:8094');
    assert.equal(cfg.apiKey, 'secret-token');
    assert.equal(cfg.model, 'faster-whisper-base');
    assert.equal(cfg.language, 'auto');
    assert.equal(cfg.vadFilter, true);
  });

  await test('pickBestAudioTrack 选择合理低码率清晰音频流', async () => {
    assert.equal(pickBestAudioTrack([]), null);
    const track = pickBestAudioTrack([
      { bandwidth: 32000, baseUrl: 'https://cdn.example/32k.m4s' },
      { bandwidth: 64000, baseUrl: 'https://cdn.example/64k.m4s' },
      { bandwidth: 128000, baseUrl: 'https://cdn.example/128k.m4s' },
      { bandwidth: 320000, baseUrl: 'https://cdn.example/320k.m4s' },
    ]);
    assert.equal(track.url, 'https://cdn.example/64k.m4s');
    assert.equal(track.bandwidth, 64000);

    const fallback = pickBestAudioTrack([
      { bandwidth: 256000, backupUrl: ['https://cdn.example/256k.m4s'] },
      { bandwidth: 320000, baseUrl: 'https://cdn.example/320k.m4s' },
    ]);
    assert.equal(fallback.url, 'https://cdn.example/256k.m4s');
  });

  await test('normalizeSegments 归一化片段并处理兜底与空结果', async () => {
    const cues = normalizeSegments({
      segments: [
        { start: 1.234, end: 3.456, text: '  你好世界  ' },
        { start: 4, end: 5, text: '   ' },
        { start: 6.5, end: 8.1, text: '第二句' },
      ],
    });
    assert.deepEqual(cues, [
      { from: 1.23, to: 3.46, text: '你好世界' },
      { from: 6.5, to: 8.1, text: '第二句' },
    ]);

    const fallback = normalizeSegments({ text: '整段文本兜底' });
    assert.deepEqual(fallback, [{ from: 0, to: 10, text: '整段文本兜底' }]);

    assert.throws(() => normalizeSegments({ segments: [{ start: 0, end: 1, text: '' }] }), /未返回有效字幕片段/);
  });

  await test('buildMultipartBody 正确组装表单与音频字节', async () => {
    const { contentType, body } = buildMultipartBody({
      fields: { model: 'faster-whisper-base', response_format: 'verbose_json', vad_filter: 'true' },
      filename: 'test.m4a',
      mimeType: 'audio/mp4',
      buffer: Buffer.from('FAKE_AUDIO_DATA'),
    });
    assert.match(contentType, /^multipart\/form-data; boundary=----MyIdeAsrBoundary/);
    const str = body.toString('utf8');
    assert.match(str, /name="model"\r\n\r\nfaster-whisper-base/);
    assert.match(str, /name="response_format"\r\n\r\nverbose_json/);
    assert.match(str, /name="file"; filename="test\.m4a"/);
    assert.match(str, /FAKE_AUDIO_DATA/);
  });

  await test('testConnection 覆盖成功、401 鉴权失败与 404 错误分支', async () => {
    const svcOk = createService({
      netFetch: async (url, init) => {
        if (url.endsWith('/health')) {
          return { ok: true, status: 200, json: async () => ({ status: 'ok' }) };
        }
        assert.equal(init.headers.Authorization, 'Bearer good-key');
        return { ok: false, status: 422 };
      },
    });
    const okRes = await svcOk.testConnection({ endpoint: 'http://127.0.0.1:8094/v1/audio/transcriptions', apiKey: 'good-key' });
    assert.equal(okRes.ok, true);

    const svc401 = createService({
      netFetch: async (url) => {
        if (url.endsWith('/health')) return { ok: true, status: 200, json: async () => ({ status: 'ok' }) };
        return { ok: false, status: 401 };
      },
    });
    const authFail = await svc401.testConnection({ endpoint: 'http://127.0.0.1:8094/v1/audio/transcriptions', apiKey: 'bad-key' });
    assert.equal(authFail.ok, false);
    assert.equal(authFail.errorCode, 'ASR_AUTH_FAILED');

    const svc404 = createService({
      netFetch: async () => ({ ok: false, status: 404 }),
    });
    const notFound = await svc404.testConnection({ endpoint: 'http://127.0.0.1:8094/wrong/path' });
    assert.equal(notFound.ok, false);
    assert.equal(notFound.errorCode, 'ASR_NOT_FOUND');
  });

  await test('B 站音频流拉取 + Whisper 转写完整流程与进度推送', async () => {
    let postedHeaders = null;
    let postedBody = null;
    const svc = createService({
      now: () => 1700000000000,
      netFetch: async (url, init) => {
        postedHeaders = init.headers;
        postedBody = init.body;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            language: 'zh',
            text: '欢迎来到课程 第一节注意力机制',
            segments: [
              { start: 0.5, end: 3.2, text: '欢迎来到课程' },
              { start: 3.5, end: 7.8, text: '第一节注意力机制' },
            ],
          }),
        };
      },
    });

    const imgKey = 'a'.repeat(32);
    const subKey = 'b'.repeat(32);
    const fakeWc = {
      isDestroyed: () => false,
      getURL: () => 'https://www.bilibili.com/video/BV1xx411c7mD/?p=1',
      getUserAgent: () => 'Mozilla/5.0 Test',
      session: {
        fetch: async (url) => {
          if (url.includes('/x/web-interface/view')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                code: 0,
                data: { bvid: 'BV1xx411c7mD', title: '测试视频', pages: [{ page: 1, cid: 12345, part: 'P1', duration: 120 }] },
              }),
            };
          }
          if (url.includes('/x/web-interface/nav')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                code: 0,
                data: { wbi_img: { img_url: `https://i0.hdslb.com/bfs/wbi/${imgKey}.png`, sub_url: `https://i0.hdslb.com/bfs/wbi/${subKey}.png` } },
              }),
            };
          }
          if (url.includes('/x/player/wbi/playurl')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                code: 0,
                data: {
                  dash: {
                    audio: [{ bandwidth: 128000, baseUrl: 'https://upos-sz-mirror.bilivideo.com/audio.m4s', mimeType: 'audio/mp4' }],
                  },
                },
              }),
            };
          }
          if (url.includes('audio.m4s')) {
            return {
              ok: true,
              status: 200,
              headers: { get: () => '12' },
              arrayBuffer: async () => Buffer.from('BILI_M4S_BIN'),
            };
          }
          throw Error('Unexpected URL: ' + url);
        },
      },
    };

    const stages = [];
    const res = await svc.transcribe({
      mode: 'bilibili',
      url: 'https://www.bilibili.com/video/BV1xx411c7mD/?p=1',
      config: {
        endpoint: 'http://134.175.67.86:8094/v1/audio/transcriptions',
        apiKey: 'tk-123',
        model: 'faster-whisper-base',
        language: 'zh',
        vadFilter: true,
      },
      wc: fakeWc,
      onProgress: (p) => stages.push(p.stage),
    });

    assert.equal(res.ok, true);
    assert.equal(res.video.title, '测试视频');
    assert.deepEqual(res.cues, [
      { from: 0.5, to: 3.2, text: '欢迎来到课程' },
      { from: 3.5, to: 7.8, text: '第一节注意力机制' },
    ]);
    assert.equal(postedHeaders.Authorization, 'Bearer tk-123');
    assert.match(postedBody.toString('utf8'), /BILI_M4S_BIN/);
    assert.match(postedBody.toString('utf8'), /name="language"\r\n\r\nzh/);
    assert.ok(stages.includes('fetching_audio'));
    assert.ok(stages.includes('transcribing'));
    assert.ok(stages.includes('done'));
  });

  await test('本地音视频文件转写、格式校验与大小护栏', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-asr-'));
    const goodFile = path.join(tmpDir, 'demo.mp4');
    const badFile = path.join(tmpDir, 'demo.txt');
    fs.writeFileSync(goodFile, Buffer.from('LOCAL_MP4_BYTES'));
    fs.writeFileSync(badFile, 'text');

    try {
      const svc = createService({
        maxBytes: 1024,
        netFetch: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ segments: [{ start: 0, end: 2.5, text: '本地视频字幕' }] }),
        }),
      });

      const okRes = await svc.transcribe({
        mode: 'local',
        filePath: goodFile,
        config: { endpoint: 'http://127.0.0.1:8094/v1/audio/transcriptions' },
      });
      assert.equal(okRes.ok, true);
      assert.deepEqual(okRes.cues, [{ from: 0, to: 2.5, text: '本地视频字幕' }]);

      const badFmt = await svc.transcribe({
        mode: 'local',
        filePath: badFile,
        config: { endpoint: 'http://127.0.0.1:8094/v1/audio/transcriptions' },
      });
      assert.equal(badFmt.ok, false);
      assert.equal(badFmt.errorCode, 'ASR_FORMAT_UNSUPPORTED');

      const hugeFile = path.join(tmpDir, 'huge.mp4');
      fs.writeFileSync(hugeFile, Buffer.alloc(2048));
      const tooBig = await svc.transcribe({
        mode: 'local',
        filePath: hugeFile,
        config: { endpoint: 'http://127.0.0.1:8094/v1/audio/transcriptions' },
      });
      assert.equal(tooBig.ok, false);
      assert.equal(tooBig.errorCode, 'ASR_MEDIA_TOO_LARGE');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('cancel(taskId) 可中止进行中的转写任务', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-asr-cancel-'));
    const file = path.join(tmpDir, 'audio.wav');
    fs.writeFileSync(file, Buffer.from('WAV_BYTES'));
    try {
      const svc = createService({
        netFetch: (_url, init) => new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(init.signal.reason || Error('aborted')), { once: true });
        }),
      });
      const promise = svc.transcribe({
        mode: 'local',
        filePath: file,
        taskId: 'task-cancel-1',
        config: { endpoint: 'http://127.0.0.1:8094/v1/audio/transcriptions' },
      });
      await new Promise((r) => setTimeout(r, 20));
      const cancelRes = svc.cancel('task-cancel-1');
      assert.equal(cancelRes.ok, true);
      const res = await promise;
      assert.equal(res.ok, false);
      assert.equal(res.cancelled, true);
      assert.equal(res.errorCode, 'TRANSCRIBE_CANCELLED');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('默认直连通道 (directHttpRequest) 分块上传并推送上传与转写进度', async () => {
    const http = require('http');
    const server = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
        return;
      }
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const buf = Buffer.concat(chunks);
        assert.ok(buf.length > 512 * 1024);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          language: 'zh',
          segments: [{ start: 0, end: 1.5, text: '直连上传测试成功' }],
        }));
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-asr-direct-'));
    const file = path.join(tmpDir, 'big.wav');
    fs.writeFileSync(file, Buffer.alloc(700 * 1024, 65));
    try {
      const svc = createService();
      const events = [];
      const res = await svc.transcribe({
        mode: 'local',
        filePath: file,
        config: { endpoint: `http://127.0.0.1:${port}/v1/audio/transcriptions` },
        onProgress: (p) => events.push(p),
      });
      assert.equal(res.ok, true);
      assert.deepEqual(res.cues, [{ from: 0, to: 1.5, text: '直连上传测试成功' }]);
      assert.ok(events.some((e) => e.stage === 'transcribing' && e.progress >= 60 && e.progress <= 78));
      assert.ok(events.some((e) => e.stage === 'transcribing' && e.progress === 80));
      assert.ok(events.some((e) => e.stage === 'done' && e.progress === 100));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      await new Promise((resolve) => server.close(resolve));
    }
  });

  console.log(`\n全部 ${passed} 组 study-transcribe 单元测试通过`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
