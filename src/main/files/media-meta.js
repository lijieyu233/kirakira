'use strict';
// 媒体元信息探测（纯 Node，仅 fs/path）。按需读取文件头少量字节，不缓存句柄；任何解析异常静默降级。

const fs = require('fs');
const path = require('path');

const MP4_VIDEO_CODECS = {
  avc1: 'H.264', avc3: 'H.264',
  hvc1: 'H.265', hev1: 'H.265',
  av01: 'AV1',
  vp09: 'VP9',
  mp4v: 'MPEG-4',
};
const MP4_AUDIO_CODECS = {
  mp4a: 'AAC',
  Opus: 'Opus',
  fLaC: 'FLAC',
  'ac-3': 'AC-3', 'ec-3': 'AC-3',
  '.mp3': 'MP3', mp3: 'MP3',
  lpcm: 'PCM', sowt: 'PCM', twos: 'PCM',
};
const MP4_MAX_MOOV = 8 * 1024 * 1024;
const MP4_MAX_STEPS = 256;
const AAC_SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const AAC_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 8];
const AAC_GA_AOTS = new Set([1, 2, 3, 4, 6, 7, 17, 19, 20, 21, 22, 23]);

function parseAudioSpecificConfig(buf) {
  if (!buf || buf.length < 2) return {};
  let bitPos = 0;
  const totalBits = buf.length * 8;
  const readBits = (n) => {
    if (n <= 0 || bitPos + n > totalBits) return -1;
    let val = 0;
    for (let i = 0; i < n; i++) {
      const idx = bitPos + i;
      val = (val << 1) | ((buf[idx >> 3] >> (7 - (idx & 7))) & 1);
    }
    bitPos += n;
    return val >>> 0;
  };
  const readAot = () => {
    const a = readBits(5);
    if (a < 0) return -1;
    if (a !== 31) return a;
    const ext = readBits(6);
    return ext < 0 ? -1 : 32 + ext;
  };
  const readFreq = () => {
    const idx = readBits(4);
    if (idx < 0) return -1;
    if (idx === 15) return readBits(24);
    return AAC_SAMPLE_RATES[idx] || 0;
  };

  try {
    const aot = readAot();
    if (aot < 0) return {};
    let sampleRate = readFreq();
    if (sampleRate < 0) return {};
    const chanCfg = readBits(4);
    if (chanCfg < 0) return {};
    let channels = AAC_CHANNELS[chanCfg] || 0;

    if (aot === 5 || aot === 29) {
      const extSr = readFreq();
      if (extSr > 0) sampleRate = extSr;
      if (aot === 29 && channels === 1) channels = 2;
      const baseAot = readAot();
      if (baseAot === 22) {
        const extChanCfg = readBits(4);
        if (extChanCfg > 0 && AAC_CHANNELS[extChanCfg]) channels = AAC_CHANNELS[extChanCfg];
      }
    } else if (AAC_GA_AOTS.has(aot) && chanCfg > 0) {
      const frameLengthFlag = readBits(1);
      const dependsOnCoreCoder = readBits(1);
      if (frameLengthFlag >= 0 && dependsOnCoreCoder >= 0) {
        if (dependsOnCoreCoder === 1) {
          if (readBits(14) < 0) return { sampleRate, channels };
        }
        const extensionFlag = readBits(1);
        if (extensionFlag === 0 && totalBits - bitPos >= 16) {
          const syncExt = readBits(11);
          if (syncExt === 0x2b7) {
            const extAot = readBits(5);
            if (extAot === 5) {
              const sbrPresent = readBits(1);
              if (sbrPresent === 1) {
                const extSr = readFreq();
                if (extSr > 0) sampleRate = extSr;
                if (totalBits - bitPos >= 12) {
                  const psSync = readBits(11);
                  const psPresent = readBits(1);
                  if (psSync === 0x548 && psPresent === 1 && channels === 1) channels = 2;
                }
              }
            } else if (extAot === 22) {
              const sbrPresent = readBits(1);
              if (sbrPresent === 1) {
                const extSr = readFreq();
                if (extSr > 0) sampleRate = extSr;
              }
              const extChanCfg = readBits(4);
              if (extChanCfg > 0 && AAC_CHANNELS[extChanCfg]) channels = AAC_CHANNELS[extChanCfg];
            }
          }
        }
      }
    }

    const res = {};
    if (sampleRate > 0) res.sampleRate = sampleRate;
    if (channels > 0) res.channels = channels;
    return res;
  } catch {
    return {};
  }
}

function parseEsds(buf) {
  const out = {};
  if (!buf || buf.length < 6) return out;
  let objectTypeIndication = 0;

  const parseDescriptors = (start, end, depth) => {
    if (depth > 8) return;
    let p = start;
    while (p + 2 <= end) {
      const tag = buf[p++];
      let len = 0;
      let bytes = 0;
      let b = 0;
      do {
        if (p >= end || bytes >= 4) return;
        b = buf[p++];
        len = (len << 7) | (b & 0x7f);
        bytes++;
      } while (b & 0x80);
      const bodyEnd = Math.min(end, p + len);
      if (tag === 0x03 && bodyEnd - p >= 3) {
        let q = p + 2; // ES_ID
        const flags = buf[q++];
        if (flags & 0x80) q += 2; // streamDependenceFlag
        if (flags & 0x40) {       // URL_Flag
          if (q >= bodyEnd) break;
          q += 1 + buf[q];
        }
        if (flags & 0x20) q += 2; // OCRstreamFlag
        if (q < bodyEnd) parseDescriptors(q, bodyEnd, depth + 1);
      } else if (tag === 0x04 && bodyEnd - p >= 13) {
        objectTypeIndication = buf[p];
        if (objectTypeIndication === 0x69 || objectTypeIndication === 0x6b) {
          out.codec = 'MP3';
        }
        if (p + 13 < bodyEnd) parseDescriptors(p + 13, bodyEnd, depth + 1);
      } else if (tag === 0x05) {
        const canParseAsc = objectTypeIndication === 0
          || objectTypeIndication === 0x40
          || objectTypeIndication === 0x66
          || objectTypeIndication === 0x67
          || objectTypeIndication === 0x68;
        if (canParseAsc) {
          const asc = parseAudioSpecificConfig(buf.subarray(p, bodyEnd));
          if (asc.sampleRate > 0) out.sampleRate = asc.sampleRate;
          if (asc.channels > 0) out.channels = asc.channels;
        }
      }
      p = bodyEnd;
    }
  };

  try {
    parseDescriptors(4, buf.length, 0);
  } catch {
    return out;
  }
  return out;
}

function parseMp4AudioEntry(entryBuf, format, track) {
  if (!entryBuf || entryBuf.length < 36) return;
  const version = entryBuf.readUInt16BE(16);
  let channels = entryBuf.readUInt16BE(24);
  let sampleRate = entryBuf.readUInt32BE(32) >>> 16;
  if (version === 2 && entryBuf.length >= 52) {
    const v2Rate = Math.round(entryBuf.readDoubleBE(40));
    const v2Ch = entryBuf.readUInt32BE(48);
    if (Number.isFinite(v2Rate) && v2Rate > 0 && v2Rate <= 768000) sampleRate = v2Rate;
    if (v2Ch > 0 && v2Ch <= 64) channels = v2Ch;
  }
  if (channels) track.channels = channels;
  if (sampleRate) track.sampleRate = sampleRate;

  const headerLen = version === 2 ? 72 : version === 1 ? 52 : 36;
  if (headerLen >= entryBuf.length) return;

  const scanChildBoxes = (buf, start, end, depth) => {
    if (depth > 2) return;
    readBoxes(buf, start, end, (childType, childBody, childEnd) => {
      const child = buf.subarray(childBody, childEnd);
      if (childType === 'wave') {
        scanChildBoxes(child, 0, child.length, depth + 1);
      } else if (childType === 'esds') {
        const esds = parseEsds(child);
        if (esds.codec) track.codec = esds.codec;
        if (esds.channels > 0) track.channels = esds.channels;
        if (esds.sampleRate > 0) track.sampleRate = esds.sampleRate;
      } else if (childType === 'dOps' && child.length >= 2 && child[1] > 0) {
        track.channels = child[1];
        track.sampleRate = 48000;
      } else if (childType === 'dfLa' && child.length >= 26 && (child[4] & 0x7f) === 0) {
        const b = child.subarray(8, 26);
        const sr = (b[10] << 12) | (b[11] << 4) | (b[12] >> 4);
        const ch = ((b[12] >> 1) & 0x07) + 1;
        const bd = (((b[12] & 0x01) << 4) | (b[13] >> 4)) + 1;
        if (sr > 0) track.sampleRate = sr;
        if (ch > 0) track.channels = ch;
        if (bd > 0) track.bitDepth = bd;
      }
    }, depth);
  };
  scanChildBoxes(entryBuf, headerLen, entryBuf.length, 0);
}

const WAV_FORMATS = { 1: 'PCM', 3: 'IEEE Float' };
const PNG_COLOR_TYPES = { 0: '灰度', 2: 'RGB', 3: '索引色', 4: '灰度+Alpha', 6: 'RGBA' };

const MPEG1_L3_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_L3_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const MPEG1_RATES = [44100, 48000, 32000];
const MPEG2_RATES = [22050, 24000, 16000];
const MPEG25_RATES = [11025, 12000, 8000];

async function readAt(fh, pos, len) {
  const buf = Buffer.alloc(len);
  const { bytesRead } = await fh.read(buf, 0, len, pos);
  return buf.subarray(0, bytesRead);
}

function readBoxes(buf, start, end, visit, depth) {
  let off = start;
  let guard = 0;
  while (off + 8 <= end && guard++ < 4096) {
    let size = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    let header = 8;
    if (size === 1) {
      if (off + 16 > end) break;
      size = Number(buf.readBigUInt64BE(off + 8));
      header = 16;
    } else if (size === 0) {
      size = end - off;
    }
    if (size < header) break;
    const boxEnd = Math.min(end, off + size);
    visit(type, off + header, boxEnd, depth);
    if (size === 0) break;
    off += size;
  }
}

async function probeMp4(fh, size, out) {
  let pos = 0;
  let moov = null;
  for (let step = 0; step < MP4_MAX_STEPS && pos + 8 <= size; step++) {
    const head = await readAt(fh, pos, 16);
    if (head.length < 8) break;
    let boxSize = head.readUInt32BE(0);
    const type = head.toString('latin1', 4, 8);
    let header = 8;
    if (boxSize === 1) {
      if (head.length < 16) break;
      boxSize = Number(head.readBigUInt64BE(8));
      header = 16;
    } else if (boxSize === 0) {
      boxSize = size - pos;
    }
    if (boxSize < header) break;
    if (type === 'moov') {
      if (boxSize > MP4_MAX_MOOV) return;
      moov = await readAt(fh, pos + header, Math.min(boxSize - header, size - pos - header));
      break;
    }
    if (boxSize === 0) break;
    pos += boxSize;
  }
  if (!moov) return;

  const tracks = [];
  let mvhdDurationSec = 0;

  const parseTrak = (tbuf) => {
    const track = { handler: '', timescale: 0, duration: 0, width: 0, height: 0, codec: '', channels: 0, sampleRate: 0, bitDepth: 0, stts: null };
    readBoxes(tbuf, 0, tbuf.length, (type, body, end) => {
      const b = tbuf.subarray(body, end);
      if (type === 'tkhd' && b.length >= 84) {
        const version = b[0];
        if (version === 1) {
          if (b.length >= 96) {
            track.width = Math.round(b.readUInt32BE(88) / 65536);
            track.height = Math.round(b.readUInt32BE(92) / 65536);
          }
        } else {
          track.width = Math.round(b.readUInt32BE(76) / 65536);
          track.height = Math.round(b.readUInt32BE(80) / 65536);
        }
      } else if (type === 'mdia') {
        readBoxes(b, 0, b.length, (t2, body2, end2) => {
          const b2 = b.subarray(body2, end2);
          if (t2 === 'mdhd' && b2.length >= 20) {
            const version = b2[0];
            if (version === 1 && b2.length >= 32) {
              track.timescale = b2.readUInt32BE(20);
              track.duration = Number(b2.readBigUInt64BE(24));
            } else {
              track.timescale = b2.readUInt32BE(12);
              track.duration = b2.readUInt32BE(16);
            }
          } else if (t2 === 'hdlr' && b2.length >= 12) {
            track.handler = b2.toString('latin1', 8, 12);
          } else if (t2 === 'minf') {
            readBoxes(b2, 0, b2.length, (t3, body3, end3) => {
              const b3 = b2.subarray(body3, end3);
              if (t3 !== 'stbl') return;
              readBoxes(b3, 0, b3.length, (t4, body4, end4) => {
                const b4 = b3.subarray(body4, end4);
                if (t4 === 'stsd' && b4.length >= 16) {
                  const entryCount = b4.readUInt32BE(4);
                  let off = 8;
                  for (let i = 0; i < entryCount && off + 8 <= b4.length; i++) {
                    const entrySize = b4.readUInt32BE(off);
                    const format = b4.toString('latin1', off + 4, off + 8);
                    if (MP4_VIDEO_CODECS[format]) {
                      track.codec = track.codec || MP4_VIDEO_CODECS[format];
                      if (b4.length >= off + 36) {
                        const w = b4.readUInt16BE(off + 32);
                        const h = b4.readUInt16BE(off + 34);
                        if (w && h) { track.width = w; track.height = h; }
                      }
                    } else if (MP4_AUDIO_CODECS[format]) {
                      track.codec = track.codec || MP4_AUDIO_CODECS[format];
                      if (entrySize >= 8) {
                        parseMp4AudioEntry(b4.subarray(off, Math.min(b4.length, off + entrySize)), format, track);
                      }
                    }
                    if (entrySize < 8) break;
                    off += entrySize;
                  }
                } else if (t4 === 'stts' && b4.length >= 8) {
                  const n = b4.readUInt32BE(4);
                  const stts = [];
                  let p = 8;
                  for (let i = 0; i < n && p + 8 <= b4.length; i++, p += 8) {
                    stts.push([b4.readUInt32BE(p), b4.readUInt32BE(p + 4)]);
                  }
                  track.stts = stts;
                }
              });
            });
          }
        });
      }
    });
    tracks.push(track);
  };

  readBoxes(moov, 0, moov.length, (type, body, end) => {
    const b = moov.subarray(body, end);
    if (type === 'mvhd' && b.length >= 20) {
      const version = b[0];
      let timescale = 0, duration = 0;
      if (version === 1 && b.length >= 32) {
        timescale = b.readUInt32BE(20);
        duration = Number(b.readBigUInt64BE(24));
      } else {
        timescale = b.readUInt32BE(12);
        duration = b.readUInt32BE(16);
      }
      if (timescale > 0) mvhdDurationSec = duration / timescale;
    } else if (type === 'trak') {
      parseTrak(b);
    }
  });

  if (mvhdDurationSec > 0) out.durationSec = mvhdDurationSec;

  let videoTrack = null;
  let audioTrack = null;
  for (const t of tracks) {
    if (t.handler === 'vide' && !videoTrack) videoTrack = t;
    if (t.handler === 'soun' && !audioTrack) audioTrack = t;
  }
  if (videoTrack) {
    if (videoTrack.width > 0 && videoTrack.height > 0) {
      out.width = videoTrack.width;
      out.height = videoTrack.height;
    }
    if (videoTrack.codec) out.videoCodec = videoTrack.codec;
    if (videoTrack.stts && videoTrack.timescale > 0) {
      let samples = 0, ticks = 0;
      for (const [count, delta] of videoTrack.stts) { samples += count; ticks += count * delta; }
      if (ticks > 0) {
        const fps = samples * videoTrack.timescale / ticks;
        if (fps >= 1 && fps <= 240) out.fps = Math.round(fps * 100) / 100;
      }
    }
    if (!out.durationSec && videoTrack.timescale > 0 && videoTrack.duration > 0) {
      out.durationSec = videoTrack.duration / videoTrack.timescale;
    }
  }
  if (audioTrack) {
    if (audioTrack.codec) out.audioCodec = audioTrack.codec;
    if (audioTrack.channels > 0) out.channels = audioTrack.channels;
    if (audioTrack.sampleRate > 0) out.sampleRate = audioTrack.sampleRate;
    if (audioTrack.bitDepth > 0) out.bitDepth = audioTrack.bitDepth;
    if (!out.durationSec && audioTrack.timescale > 0 && audioTrack.duration > 0) {
      out.durationSec = audioTrack.duration / audioTrack.timescale;
    }
  }
}

async function probeWav(fh, size, out) {
  const buf = await readAt(fh, 0, Math.min(size, 64 * 1024));
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') return;
  let byteRate = 0;
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('latin1', off, off + 4);
    const chunkSize = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ' && body + 16 <= buf.length) {
      const audioFormat = buf.readUInt16LE(body);
      out.audioCodec = WAV_FORMATS[audioFormat] || 'Unknown';
      out.channels = buf.readUInt16LE(body + 2);
      out.sampleRate = buf.readUInt32LE(body + 4);
      byteRate = buf.readUInt32LE(body + 8);
      out.bitDepth = buf.readUInt16LE(body + 14);
    } else if (id === 'data') {
      const dataSize = Math.min(chunkSize, Math.max(0, size - body));
      if (byteRate > 0 && dataSize > 0) {
        out.durationSec = dataSize / byteRate;
        out.bitrateKbps = Math.round(byteRate * 8 / 1000);
      }
    }
    off = body + chunkSize + (chunkSize & 1);
    if (chunkSize === 0 && id !== 'data') break;
  }
}

async function probeFlac(fh, size, out) {
  const buf = await readAt(fh, 0, 64);
  if (buf.length < 42 || buf.toString('latin1', 0, 4) !== 'fLaC') return;
  const type = buf[4] & 0x7f;
  if (type !== 0) return;
  const b = buf.subarray(8, 26);
  if (b.length < 18) return;
  const sampleRate = (b[10] << 12) | (b[11] << 4) | (b[12] >> 4);
  const channels = ((b[12] >> 1) & 0x07) + 1;
  const bitDepth = (((b[12] & 0x01) << 4) | (b[13] >> 4)) + 1;
  const totalSamples = (b[13] & 0x0f) * 4294967296 + b.readUInt32BE(14);
  if (sampleRate > 0) out.sampleRate = sampleRate;
  out.channels = channels;
  out.bitDepth = bitDepth;
  out.audioCodec = 'FLAC';
  if (sampleRate > 0 && totalSamples > 0) {
    out.durationSec = totalSamples / sampleRate;
    out.bitrateKbps = Math.round(size * 8 / out.durationSec / 1000);
  }
}

async function probeMp3(fh, size, out) {
  let buf = await readAt(fh, 0, Math.min(size, 16 * 1024));
  let base = 0;
  if (buf.length >= 10 && buf.toString('latin1', 0, 3) === 'ID3') {
    const tagSize = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    base = 10 + tagSize;
    buf = await readAt(fh, base, Math.min(Math.max(0, size - base), 16 * 1024));
  }
  for (let i = 0; i + 4 <= buf.length; i++) {
    if (buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) continue;
    const versionBits = (buf[i + 1] >> 3) & 0x03;
    const layerBits = (buf[i + 1] >> 1) & 0x03;
    if (versionBits === 1 || layerBits !== 1) continue;
    const bitrateIndex = (buf[i + 2] >> 4) & 0x0f;
    const rateIndex = (buf[i + 2] >> 2) & 0x03;
    if (bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) continue;
    const isMpeg1 = versionBits === 3;
    const bitrateKbps = (isMpeg1 ? MPEG1_L3_BITRATES : MPEG2_L3_BITRATES)[bitrateIndex];
    const rates = versionBits === 3 ? MPEG1_RATES : versionBits === 2 ? MPEG2_RATES : MPEG25_RATES;
    const sampleRate = rates[rateIndex];
    if (!bitrateKbps || !sampleRate) continue;
    const channelMode = (buf[i + 3] >> 6) & 0x03;
    out.audioCodec = 'MP3';
    out.bitrateKbps = bitrateKbps;
    out.sampleRate = sampleRate;
    out.channels = channelMode === 3 ? 1 : 2;
    return;
  }
}

async function probeOgg(fh, size, out) {
  const buf = await readAt(fh, 0, Math.min(size, 8 * 1024));
  let idx = buf.indexOf('OpusHead');
  if (idx >= 0 && idx + 16 <= buf.length) {
    out.audioCodec = 'Opus';
    out.channels = buf[idx + 9];
    out.sampleRate = 48000;
    return;
  }
  idx = buf.indexOf(Buffer.from([0x01, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]));
  if (idx >= 0 && idx + 16 <= buf.length) {
    out.audioCodec = 'Vorbis';
    out.channels = buf[idx + 11];
    out.sampleRate = buf.readUInt32LE(idx + 12);
  }
}

async function probeMatroska(fh, size, out) {
  const buf = await readAt(fh, 0, Math.min(size, 128 * 1024));
  const s = buf.toString('latin1');
  const videoMap = [
    ['V_VP9', 'VP9'], ['V_VP8', 'VP8'], ['V_AV1', 'AV1'],
    ['V_MPEG4/ISO/AVC', 'H.264'], ['V_MPEGH/ISO/HEVC', 'H.265'],
  ];
  for (const [token, codec] of videoMap) {
    if (s.includes(token)) { out.videoCodec = codec; break; }
  }
  const audioMap = [
    ['A_OPUS', 'Opus'], ['A_VORBIS', 'Vorbis'], ['A_AAC', 'AAC'],
    ['A_FLAC', 'FLAC'], ['A_MPEG/L3', 'MP3'],
  ];
  for (const [token, codec] of audioMap) {
    if (s.includes(token)) { out.audioCodec = codec; break; }
  }
}

async function probePng(fh, size, out) {
  const buf = await readAt(fh, 0, 32);
  if (buf.length < 26 || buf.toString('latin1', 12, 16) !== 'IHDR') return;
  out.width = buf.readUInt32BE(16);
  out.height = buf.readUInt32BE(20);
  out.bitDepth = buf[24];
  const colorLabel = PNG_COLOR_TYPES[buf[25]];
  if (colorLabel) out.colorType = colorLabel;
}

async function probeJpeg(fh, size, out) {
  const buf = await readAt(fh, 0, Math.min(size, 64 * 1024));
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return;
  let off = 2;
  while (off + 4 <= buf.length) {
    if (buf[off] !== 0xff) { off++; continue; }
    const marker = buf[off + 1];
    if (marker === 0xff) { off++; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
    const segLen = buf.readUInt16BE(off + 2);
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (off + 9 > buf.length) return;
      out.bitDepth = buf[off + 4];
      out.height = buf.readUInt16BE(off + 5);
      out.width = buf.readUInt16BE(off + 7);
      return;
    }
    if (segLen < 2) return;
    off += 2 + segLen;
  }
}

async function probeGif(fh, size, out) {
  const buf = await readAt(fh, 0, 10);
  if (buf.length < 10) return;
  out.width = buf.readUInt16LE(6);
  out.height = buf.readUInt16LE(8);
}

async function probeWebp(fh, size, out) {
  const buf = await readAt(fh, 0, 32);
  if (buf.length < 16 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return;
  const fourcc = buf.toString('latin1', 12, 16);
  if (fourcc === 'VP8X' && buf.length >= 30) {
    out.width = 1 + buf.readUIntLE(24, 3);
    out.height = 1 + buf.readUIntLE(27, 3);
  } else if (fourcc === 'VP8L' && buf.length >= 25) {
    const bits = buf.readUInt32LE(21);
    out.width = (bits & 0x3fff) + 1;
    out.height = ((bits >> 14) & 0x3fff) + 1;
  } else if (fourcc === 'VP8 ' && buf.length >= 30) {
    out.width = buf.readUInt16LE(26) & 0x3fff;
    out.height = buf.readUInt16LE(28) & 0x3fff;
  }
}

async function probeBmp(fh, size, out) {
  const buf = await readAt(fh, 0, 30);
  if (buf.length < 30 || buf[0] !== 0x42 || buf[1] !== 0x4d) return;
  out.width = buf.readInt32LE(18);
  out.height = Math.abs(buf.readInt32LE(22));
  out.bitDepth = buf.readUInt16LE(28);
}

const MP4_EXTS = new Set(['mp4', 'm4v', 'mov', 'm4a']);
const MKV_EXTS = new Set(['webm', 'mkv']);

async function probeMediaMeta(filePath) {
  let st;
  try {
    st = await fs.promises.stat(filePath);
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error), errorCode: (error && error.code) || 'STAT_FAILED' };
  }
  const ext = path.extname(filePath).toLowerCase().slice(1);
  const format = ext.toUpperCase();
  const result = {
    ok: true,
    format,
    size: st.size,
    mtimeMs: st.mtimeMs,
    birthtimeMs: st.birthtimeMs,
  };
  let fh = null;
  try {
    fh = await fs.promises.open(filePath, 'r');
    if (MP4_EXTS.has(ext)) await probeMp4(fh, st.size, result);
    else if (ext === 'wav') await probeWav(fh, st.size, result);
    else if (ext === 'flac') await probeFlac(fh, st.size, result);
    else if (ext === 'mp3') await probeMp3(fh, st.size, result);
    else if (ext === 'ogg' || ext === 'ogv') await probeOgg(fh, st.size, result);
    else if (MKV_EXTS.has(ext)) await probeMatroska(fh, st.size, result);
    else if (ext === 'png') await probePng(fh, st.size, result);
    else if (ext === 'jpg' || ext === 'jpeg') await probeJpeg(fh, st.size, result);
    else if (ext === 'gif') await probeGif(fh, st.size, result);
    else if (ext === 'webp') await probeWebp(fh, st.size, result);
    else if (ext === 'bmp') await probeBmp(fh, st.size, result);
  } catch {
    // 解析异常静默降级，仍返回基础信息
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
  if (!result.bitrateKbps && result.durationSec > 0 && st.size > 0) {
    result.bitrateKbps = Math.round(st.size * 8 / result.durationSec / 1000);
  }
  return result;
}

module.exports = { probeMediaMeta };
