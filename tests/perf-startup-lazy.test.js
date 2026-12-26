'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const hasCachedDep = (pkg) =>
  Object.keys(require.cache).some((k) => k.replace(/\\/g, '/').includes(`/node_modules/${pkg}/`));

const G = require('../src/main/git/git-service');
const Remote = require('../src/main/remote/remote-service');
const TextFormat = require('../src/main/files/text-format');
const ReaderWorkspace = require('../src/main/reader/reader-workspace');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

(async () => {
  await test('冷加载四个核心模块时不急切加载重依赖', () => {
    for (const pkg of ['isomorphic-git', 'ssh2', 'iconv-lite', 'yauzl', '@xmldom/xmldom']) {
      assert.equal(hasCachedDep(pkg), false, `不应在启动加载阶段引入 ${pkg}`);
    }
  });

  await test('text-format.eolOf 零分配扫描覆盖全部换行边界', () => {
    assert.equal(TextFormat.eolOf(''), null);
    assert.equal(TextFormat.eolOf('abc'), null);
    assert.equal(TextFormat.eolOf('\n'), 'LF');
    assert.equal(TextFormat.eolOf('a\nb\n'), 'LF');
    assert.equal(TextFormat.eolOf('\r\n'), 'CRLF');
    assert.equal(TextFormat.eolOf('a\r\nb\r\n'), 'CRLF');
    assert.equal(TextFormat.eolOf('\r'), 'CR');
    assert.equal(TextFormat.eolOf('a\rb\r'), 'CR');
    assert.equal(TextFormat.eolOf('\r\r\n'), 'MIXED');
    assert.equal(TextFormat.eolOf('\n\r\n'), 'MIXED');
    assert.equal(TextFormat.eolOf('a\r\nb\r'), 'MIXED');
    assert.equal(TextFormat.eolOf('a\r\nb\nc'), 'MIXED');
    assert.equal(TextFormat.eolOf('a\nb\rc'), 'MIXED');
  });

  await test('text-format UTF-8 / GBK 编解码正常且 GBK 仅在需要时懒加载 iconv-lite', () => {
    const utf8 = TextFormat.decodeText(Buffer.from('你好\r\n世界\r\n', 'utf8'));
    assert.equal(utf8.encoding, 'utf8');
    assert.equal(utf8.textFormat.eol, 'CRLF');
    assert.equal(hasCachedDep('iconv-lite'), false, '纯 UTF-8 解码不应触发 iconv-lite 加载');

    const gbkBytes = Buffer.from([0xc4, 0xe3, 0xba, 0xc3, 0x0a]); // "你好\n" in GBK
    const gbk = TextFormat.decodeText(gbkBytes, 'gbk');
    assert.equal(gbk.content, '你好\n');
    assert.equal(gbk.textFormat.eol, 'LF');
    assert.equal(hasCachedDep('iconv-lite'), true, 'GBK 解码应按需加载 iconv-lite');
    assert.deepEqual(TextFormat.encodeText('你好\n', { encoding: 'gbk', bom: false }), gbkBytes);
  });

  await test('git-service.isRepo 与 remote-service.createService 基础路径可用且仍懒加载', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'myide-lazy-test-'));
    try {
      const repoInfo = await G.isRepo(tmp);
      assert.equal(repoInfo.yes, false);
      const svc = Remote.createService({
        file: path.join(tmp, 'remote.json'),
        crypto: { available: () => false, encrypt: (v) => v, decrypt: (v) => v },
        verifyHost: async () => false,
      });
      assert.equal(typeof svc.list, 'function');
      assert.equal(typeof ReaderWorkspace.scan, 'function');
      assert.equal(hasCachedDep('isomorphic-git'), false, 'isRepo 不应触发 isomorphic-git 加载');
      assert.equal(hasCachedDep('ssh2'), false, 'createService 不应触发 ssh2 加载');
      assert.equal(hasCachedDep('yauzl'), false, '加载 ReaderWorkspace 不应触发 yauzl 加载');
      assert.equal(hasCachedDep('@xmldom/xmldom'), false, '加载 ReaderWorkspace 不应触发 @xmldom/xmldom 加载');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  console.log(`perf-startup-lazy: ${passed} 通过 / 0 失败`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
