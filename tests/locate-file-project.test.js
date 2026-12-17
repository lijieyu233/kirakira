const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert/strict');
const { locateFileProject } = require('../src/main/files/locate-file-project');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('ok ' + name);
}

(async () => {
  const rawBase = fs.mkdtempSync(path.join(os.tmpdir(), 'kirakira-locate-'));
  const base = fs.realpathSync.native(rawBase);
  try {
    const upper = path.join(base, '知识库');
    const sub = path.join(upper, '个人学习');
    const other = path.join(base, '其他项目');
    const orphan = path.join(base, '孤立目录');
    const subDir = path.join(sub, '章节一');
    const fileInSub = path.join(sub, '心理引擎详解.md');
    const fileInOrphan = path.join(orphan, '笔记.md');

    fs.mkdirSync(subDir, { recursive: true });
    fs.mkdirSync(other, { recursive: true });
    fs.mkdirSync(orphan, { recursive: true });
    fs.writeFileSync(fileInSub, '# 测试\n', 'utf8');
    fs.writeFileSync(fileInOrphan, '# 孤立\n', 'utf8');

    const findGitRoot = async dir => {
      const resolved = path.resolve(dir);
      if (resolved === sub || resolved.startsWith(sub + path.sep)) return sub;
      return null;
    };

    await test('Tier 1：当前激活上层目录时，即使子目录在历史/AI工作区且带 Git 也不切走', async () => {
      const res = await locateFileProject(fileInSub, [upper, sub, other], {
        activeRoot: upper,
        openedRoots: [upper],
      }, { findGitRoot });
      assert.equal(res.ok, true);
      assert.equal(res.directory, false);
      assert.equal(res.root, upper);
      assert.equal(res.path, fileInSub);
    });

    await test('Tier 1：顶栏同时打开上层与子目录且上层激活时，仍留在上层激活目录', async () => {
      const res = await locateFileProject(fileInSub, [upper, sub], {
        activeRoot: upper,
        openedRoots: [upper, sub],
      }, { findGitRoot });
      assert.equal(res.ok, true);
      assert.equal(res.root, upper);
    });

    await test('Tier 1：当前激活上层目录点击子目录链接时也留在上层激活目录', async () => {
      const res = await locateFileProject(subDir, [upper, sub], {
        activeRoot: upper,
        openedRoots: [upper],
      }, { findGitRoot });
      assert.equal(res.ok, true);
      assert.equal(res.directory, true);
      assert.equal(res.root, upper);
      assert.equal(res.path, subDir);
    });

    await test('Tier 2：当前激活目录无关，顶栏已打开上层目录而子目录仅在历史时，切到已打开的上层目录', async () => {
      const res = await locateFileProject(fileInSub, [other, upper, sub], {
        activeRoot: other,
        openedRoots: [other, upper],
      }, { findGitRoot });
      assert.equal(res.ok, true);
      assert.equal(res.root, upper);
    });

    await test('Tier 2：顶栏同时打开多个匹配项目且当前激活均不命中时，在已打开项目间按最深匹配', async () => {
      const res = await locateFileProject(fileInSub, [other, upper, sub], {
        activeRoot: other,
        openedRoots: [other, upper, sub],
      }, { findGitRoot });
      assert.equal(res.ok, true);
      assert.equal(res.root, sub);
    });

    await test('Tier 3：当前与已打开均不含目标时，回退到历史/AI工作区/Git最深匹配', async () => {
      const res = await locateFileProject(fileInSub, [other, upper, sub], {
        activeRoot: other,
        openedRoots: [other],
      }, { findGitRoot });
      assert.equal(res.ok, true);
      assert.equal(res.root, sub);
    });

    await test('Tier 4：无任何候选命中且无Git根时，兜底返回文件直接父目录', async () => {
      const res = await locateFileProject(fileInOrphan, [other, upper], {
        activeRoot: other,
        openedRoots: [other],
      }, { findGitRoot });
      assert.equal(res.ok, true);
      assert.equal(res.directory, false);
      assert.equal(res.root, orphan);
      assert.equal(res.path, fileInOrphan);
    });

    await test('兼容旧 2 参调用：省略 options 时目录留 roots[0]、文件按最深匹配', async () => {
      const dirRes = await locateFileProject(subDir, [upper, sub], undefined, { findGitRoot });
      assert.equal(dirRes.ok, true);
      assert.equal(dirRes.root, upper);

      const fileRes = await locateFileProject(fileInSub, [upper, sub], undefined, { findGitRoot });
      assert.equal(fileRes.ok, true);
      assert.equal(fileRes.root, sub);
    });

    console.log('locateFileProject 分层定位：' + passed + ' 通过 / 0 失败');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
