const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert/strict');
const { probeMediaMeta } = require('../src/main/files/media-meta');

function box(type, ...parts) {
  const payload = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + payload.length, 0);
  head.write(type, 4, 4, 'ascii');
  return Buffer.concat([head, payload]);
}

function makePng(width, height, bitDepth, colorType) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(bitDepth, 8);
  ihdr.writeUInt8(colorType, 9);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(13, 0);
  return Buffer.concat([sig, len, Buffer.from('IHDR', 'ascii'), ihdr, Buffer.alloc(4)]);
}

function makeWav(sampleRate, channels, bitDepth, durationSec) {
  const byteRate = sampleRate * channels * (bitDepth / 8);
  const blockAlign = channels * (bitDepth / 8);
  const dataSize = Math.round(byteRate * durationSec);
  const fmt = Buffer.alloc(24);
  fmt.write('fmt ', 0, 4, 'ascii');
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8); // PCM
  fmt.writeUInt16LE(channels, 10);
  fmt.writeUInt32LE(sampleRate, 12);
  fmt.writeUInt32LE(byteRate, 16);
  fmt.writeUInt16LE(blockAlign, 20);
  fmt.writeUInt16LE(bitDepth, 22);
  const dataHead = Buffer.alloc(8);
  dataHead.write('data', 0, 4, 'ascii');
  dataHead.writeUInt32LE(dataSize, 4);
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 4, 'ascii');
  riff.writeUInt32LE(4 + fmt.length + dataHead.length + dataSize, 4);
  riff.write('WAVE', 8, 4, 'ascii');
  return Buffer.concat([riff, fmt, dataHead, Buffer.alloc(dataSize)]);
}

function makeFlac(sampleRate, channels, bitDepth, totalSamples) {
  const sig = Buffer.from('fLaC', 'ascii');
  const blockHead = Buffer.from([0x80, 0x00, 0x00, 0x22]); // last=1, type=0 (STREAMINFO), len=34
  const info = Buffer.alloc(34);
  // Bytes 10..17 hold: sampleRate(20b) | channels-1(3b) | bitDepth-1(5b) | totalSamples(36b)
  const hi = (BigInt(sampleRate) << 44n)
    | (BigInt(channels - 1) << 41n)
    | (BigInt(bitDepth - 1) << 36n)
    | BigInt(totalSamples);
  info.writeBigUInt64BE(hi, 10);
  return Buffer.concat([sig, blockHead, info]);
}

function makeMp4() {
  const ftyp = box('ftyp', Buffer.from('isom', 'ascii'), Buffer.alloc(4), Buffer.from('isommp42', 'ascii'));
  const mdat = box('mdat', Buffer.alloc(1024));

  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt8(0, 0); // v0
  mvhd.writeUInt32BE(1000, 12); // timescale
  mvhd.writeUInt32BE(2000, 16); // duration = 2s

  const vHdlr = Buffer.alloc(24);
  vHdlr.write('vide', 8, 4, 'ascii');
  const vTkhd = Buffer.alloc(84);
  vTkhd.writeUInt8(0, 0); // v0
  vTkhd.writeUInt32BE(1920 * 65536, 76);
  vTkhd.writeUInt32BE(1080 * 65536, 80);
  const vMdhd = Buffer.alloc(24);
  vMdhd.writeUInt8(0, 0);
  vMdhd.writeUInt32BE(30000, 12);
  vMdhd.writeUInt32BE(60000, 16);
  const avcEntry = Buffer.alloc(86);
  avcEntry.writeUInt32BE(86, 0);
  avcEntry.write('avc1', 4, 4, 'ascii');
  const vStsdHead = Buffer.alloc(8);
  vStsdHead.writeUInt32BE(1, 4);
  const vStts = Buffer.alloc(16);
  vStts.writeUInt32BE(1, 4);
  vStts.writeUInt32BE(60, 8);
  vStts.writeUInt32BE(1000, 12);
  const vTrak = box(
    'trak',
    box('tkhd', vTkhd),
    box('mdia', box('mdhd', vMdhd), box('hdlr', vHdlr), box('minf', box('stbl', box('stsd', vStsdHead, avcEntry), box('stts', vStts))))
  );

  const aHdlr = Buffer.alloc(24);
  aHdlr.write('soun', 8, 4, 'ascii');
  const aMdhd = Buffer.alloc(24);
  aMdhd.writeUInt8(0, 0);
  aMdhd.writeUInt32BE(48000, 12);
  aMdhd.writeUInt32BE(96000, 16);
  const mp4aEntry = Buffer.alloc(36);
  mp4aEntry.writeUInt32BE(36, 0);
  mp4aEntry.write('mp4a', 4, 4, 'ascii');
  mp4aEntry.writeUInt16BE(2, 24); // channels
  mp4aEntry.writeUInt16BE(16, 26); // sampleSize
  mp4aEntry.writeUInt32BE(48000 * 65536, 32); // sampleRate 16.16
  const aStsdHead = Buffer.alloc(8);
  aStsdHead.writeUInt32BE(1, 4);
  const aTrak = box(
    'trak',
    box('mdia', box('mdhd', aMdhd), box('hdlr', aHdlr), box('minf', box('stbl', box('stsd', aStsdHead, mp4aEntry))))
  );

  const moov = box('moov', box('mvhd', mvhd), vTrak, aTrak);
  return Buffer.concat([ftyp, mdat, moov]);
}

function makeMp3() {
  const id3 = Buffer.alloc(10);
  id3.write('ID3', 0, 3, 'ascii');
  id3.writeUInt8(3, 3);
  id3.writeUInt8(16, 9); // syncsafe size = 16
  const tagBody = Buffer.alloc(16);
  // MPEG1 Layer III, 128kbps (0x9), 44100Hz (0x0), stereo (0x0)
  const frame = Buffer.from([0xFF, 0xFB, 0x90, 0x00, 0x00, 0x00]);
  return Buffer.concat([id3, tagBody, frame]);
}

function makeWebm() {
  return Buffer.concat([
    Buffer.from([0x1A, 0x45, 0xDF, 0xA3]),
    Buffer.from('webm', 'ascii'),
    Buffer.from([0x86]),
    Buffer.from('V_VP9', 'ascii'),
    Buffer.from([0x86]),
    Buffer.from('A_OPUS', 'ascii'),
  ]);
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-media-meta-'));
  let passed = 0;
  async function run(name, fn) {
    await fn();
    passed++;
    console.log('ok ' + name);
  }
  try {
    await run('PNG 1920x1080 8-bit RGBA', async () => {
      const f = path.join(tmp, 'pic.png');
      fs.writeFileSync(f, makePng(1920, 1080, 8, 6));
      const m = await probeMediaMeta(f);
      assert.equal(m.ok, true);
      assert.equal(m.format, 'PNG');
      assert.equal(m.width, 1920);
      assert.equal(m.height, 1080);
      assert.equal(m.bitDepth, 8);
      assert.equal(m.colorType, 'RGBA');
      assert(m.size > 0 && m.mtimeMs > 0);
    });

    await run('WAV PCM 48kHz 2ch 16-bit 0.2s', async () => {
      const f = path.join(tmp, 'tone.wav');
      fs.writeFileSync(f, makeWav(48000, 2, 16, 0.2));
      const m = await probeMediaMeta(f);
      assert.equal(m.ok, true);
      assert.equal(m.format, 'WAV');
      assert.equal(m.audioCodec, 'PCM');
      assert.equal(m.sampleRate, 48000);
      assert.equal(m.channels, 2);
      assert.equal(m.bitDepth, 16);
      assert(Math.abs(m.durationSec - 0.2) < 0.02);
      assert.equal(m.bitrateKbps, 1536);
    });

    await run('FLAC 44.1kHz 2ch 24-bit 10s', async () => {
      const f = path.join(tmp, 'lossless.flac');
      fs.writeFileSync(f, makeFlac(44100, 2, 24, 441000));
      const m = await probeMediaMeta(f);
      assert.equal(m.ok, true);
      assert.equal(m.format, 'FLAC');
      assert.equal(m.audioCodec, 'FLAC');
      assert.equal(m.sampleRate, 44100);
      assert.equal(m.channels, 2);
      assert.equal(m.bitDepth, 24);
      assert(Math.abs(m.durationSec - 10) < 0.05);
    });

    await run('MP4 跳过 mdat 并解析 moov/mvhd/tkhd/stsd/stts', async () => {
      const f = path.join(tmp, 'clip.mp4');
      fs.writeFileSync(f, makeMp4());
      const m = await probeMediaMeta(f);
      assert.equal(m.ok, true);
      assert.equal(m.format, 'MP4');
      assert.equal(m.width, 1920);
      assert.equal(m.height, 1080);
      assert.equal(m.fps, 30);
      assert.equal(m.durationSec, 2);
      assert.equal(m.videoCodec, 'H.264');
      assert.equal(m.audioCodec, 'AAC');
      assert.equal(m.sampleRate, 48000);
      assert.equal(m.channels, 2);
      assert(m.bitrateKbps > 0);
    });

    await run('MP3 (ID3v2) 与 WebM (VP9/Opus)', async () => {
      const mp3 = path.join(tmp, 'song.mp3');
      fs.writeFileSync(mp3, makeMp3());
      const mm = await probeMediaMeta(mp3);
      assert.equal(mm.ok, true);
      assert.equal(mm.audioCodec, 'MP3');
      assert.equal(mm.bitrateKbps, 128);
      assert.equal(mm.sampleRate, 44100);
      assert.equal(mm.channels, 2);

      const webm = path.join(tmp, 'vid.webm');
      fs.writeFileSync(webm, makeWebm());
      const wm = await probeMediaMeta(webm);
      assert.equal(wm.ok, true);
      assert.equal(wm.videoCodec, 'VP9');
      assert.equal(wm.audioCodec, 'Opus');
    });

    await run('损坏/空文件静默降级返回基础信息', async () => {
      const broken = path.join(tmp, 'broken.mp4');
      fs.writeFileSync(broken, Buffer.alloc(0));
      const bm = await probeMediaMeta(broken);
      assert.equal(bm.ok, true);
      assert.equal(bm.size, 0);
      assert(bm.mtimeMs > 0);

      const badPng = path.join(tmp, 'bad.png');
      fs.writeFileSync(badPng, Buffer.from('not-a-png'));
      const pm = await probeMediaMeta(badPng);
      assert.equal(pm.ok, true);
      assert.equal(pm.size, 9);
      assert(pm.mtimeMs > 0);
    });

    await run('探测完成后句柄立即释放（可立刻 unlinkSync）', async () => {
      const f = path.join(tmp, 'delete-me.mp4');
      fs.writeFileSync(f, makeMp4());
      const m = await probeMediaMeta(f);
      assert.equal(m.ok, true);
      fs.unlinkSync(f);
      assert.equal(fs.existsSync(f), false);
    });

    console.log(`media-meta：${passed} 通过 / 0 失败`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
