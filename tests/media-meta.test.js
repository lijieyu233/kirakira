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

function makeEsdsBox(ascBytes, oti = 0x40) {
  const decSpec = Buffer.concat([Buffer.from([0x05, ascBytes.length]), ascBytes]);
  const decCfgBody = Buffer.alloc(13);
  decCfgBody[0] = oti;
  decCfgBody[1] = 0x15; // audio stream
  const decCfg = Buffer.concat([Buffer.from([0x04, decCfgBody.length + decSpec.length]), decCfgBody, decSpec]);
  const slCfg = Buffer.from([0x06, 0x01, 0x02]);
  const esBody = Buffer.concat([Buffer.from([0x00, 0x02, 0x00]), decCfg, slCfg]);
  const es = Buffer.concat([Buffer.from([0x03, esBody.length]), esBody]);
  return box('esds', Buffer.alloc(4), es);
}

function makeAudioMp4({ headerChannels = 2, headerSampleRate = 48000, version = 0, format = 'mp4a', childBoxes = [] } = {}) {
  const ftyp = box('ftyp', Buffer.from('isom', 'ascii'), Buffer.alloc(4), Buffer.from('isommp42', 'ascii'));
  const mdat = box('mdat', Buffer.alloc(256));
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(2000, 16);

  const aHdlr = Buffer.alloc(24);
  aHdlr.write('soun', 8, 4, 'ascii');
  const aMdhd = Buffer.alloc(24);
  aMdhd.writeUInt32BE(headerSampleRate, 12);
  aMdhd.writeUInt32BE(headerSampleRate * 2, 16);

  const headerLen = version === 2 ? 72 : version === 1 ? 52 : 36;
  const entryHead = Buffer.alloc(headerLen);
  entryHead.write(format, 4, 4, 'ascii');
  entryHead.writeUInt16BE(1, 14); // data_reference_index
  entryHead.writeUInt16BE(version, 16);
  entryHead.writeUInt16BE(headerChannels, 24);
  entryHead.writeUInt16BE(16, 26);
  entryHead.writeUInt32BE((headerSampleRate << 16) >>> 0, 32);

  const entry = Buffer.concat([entryHead, ...childBoxes]);
  entry.writeUInt32BE(entry.length, 0);

  const aStsdHead = Buffer.alloc(8);
  aStsdHead.writeUInt32BE(1, 4);
  const aTrak = box('trak', box('mdia', box('mdhd', aMdhd), box('hdlr', aHdlr), box('minf', box('stbl', box('stsd', aStsdHead, entry)))));
  return Buffer.concat([ftyp, mdat, box('moov', box('mvhd', mvhd), aTrak)]);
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

    await run('MP4 mp4a 头部默认 2ch 时以 esds/AudioSpecificConfig 实际声道为准', async () => {
      // 真实样本 ASC：AAC-LC 48kHz 单声道 + 0x2b7 extAot=5 sbrPresent=0
      const fMono = path.join(tmp, 'mono-placeholder.mp4');
      fs.writeFileSync(fMono, makeAudioMp4({
        headerChannels: 2,
        headerSampleRate: 48000,
        childBoxes: [makeEsdsBox(Buffer.from('118856e500', 'hex'))],
      }));
      const mMono = await probeMediaMeta(fMono);
      assert.equal(mMono.audioCodec, 'AAC');
      assert.equal(mMono.channels, 1);
      assert.equal(mMono.sampleRate, 48000);

      // 7.1 声道（chanCfg=7 -> 8 声道）
      // aot=2(00010) freqIdx=3(0011) chanCfg=7(0111) rest=0 -> 00010001 10111000 = 0x11 0xb8
      const f71 = path.join(tmp, 'surround71.mp4');
      fs.writeFileSync(f71, makeAudioMp4({
        headerChannels: 2,
        headerSampleRate: 48000,
        childBoxes: [makeEsdsBox(Buffer.from('11b8', 'hex'))],
      }));
      const m71 = await probeMediaMeta(f71);
      assert.equal(m71.channels, 8);
      assert.equal(m71.sampleRate, 48000);

      // HE-AACv2 显式 PS（aot=29, base freqIdx=6(24kHz), chanCfg=1, extFreqIdx=3(48kHz), baseAot=2）
      // 11101 0110 0001 0011 00010 00 -> 11101011 00001001 10001000 = eb 09 88
      const fHeV2 = path.join(tmp, 'he-aac-v2.mp4');
      fs.writeFileSync(fHeV2, makeAudioMp4({
        headerChannels: 1,
        headerSampleRate: 24000,
        childBoxes: [makeEsdsBox(Buffer.from('eb0988', 'hex'))],
      }));
      const mHeV2 = await probeMediaMeta(fHeV2);
      assert.equal(mHeV2.channels, 2);
      assert.equal(mHeV2.sampleRate, 48000);

      // 隐式 SBR+PS（aot=2, freqIdx=6(24kHz), chanCfg=1, GASpec=000, 0x2b7, extAot=5, sbr=1, extFreq=3(48kHz), 0x548, ps=1）
      // 00010 0110 0001 000 01010110111 00101 1 0011 10101001000 1 -> 48 bits
      // 00010011 00001000 01010110 11100101 10011101 01001000 10000000 = 13 08 56 e5 9d 48 80
      const fImpPs = path.join(tmp, 'implicit-ps.mp4');
      fs.writeFileSync(fImpPs, makeAudioMp4({
        headerChannels: 1,
        headerSampleRate: 24000,
        childBoxes: [makeEsdsBox(Buffer.from('130856e59d4880', 'hex'))],
      }));
      const mImpPs = await probeMediaMeta(fImpPs);
      assert.equal(mImpPs.channels, 2);
      assert.equal(mImpPs.sampleRate, 48000);
    });

    await run('QuickTime .mov mp4a v1 跳过 52 字节头并递归解析 wave 内嵌 esds', async () => {
      // aot=2(00010) freqIdx=4(0100 -> 44100Hz) chanCfg=1(0001) -> 00010010 00001000 = 12 08
      const f = path.join(tmp, 'qt-v1.mov');
      fs.writeFileSync(f, makeAudioMp4({
        version: 1,
        headerChannels: 2,
        headerSampleRate: 44100,
        childBoxes: [box('wave', makeEsdsBox(Buffer.from('1208', 'hex')))],
      }));
      const m = await probeMediaMeta(f);
      assert.equal(m.audioCodec, 'AAC');
      assert.equal(m.channels, 1);
      assert.equal(m.sampleRate, 44100);
    });

    await run('MP4 Opus 头部 2ch 时以 dOps OutputChannelCount 为准', async () => {
      const dOps = box('dOps', Buffer.from([0x00, 0x01, 0x01, 0x38, 0x00, 0x00, 0xbb, 0x80, 0x00, 0x00, 0x00]));
      const f = path.join(tmp, 'opus-mono.mp4');
      fs.writeFileSync(f, makeAudioMp4({
        format: 'Opus',
        headerChannels: 2,
        headerSampleRate: 44100,
        childBoxes: [dOps],
      }));
      const m = await probeMediaMeta(f);
      assert.equal(m.audioCodec, 'Opus');
      assert.equal(m.channels, 1);
      assert.equal(m.sampleRate, 48000);
    });

    console.log(`media-meta：${passed} 通过 / 0 失败`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
