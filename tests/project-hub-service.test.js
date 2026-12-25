const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const hub = require('../src/main/launch/project-hub-service');
const hubOps = require('../src/main/launch/project-hub-ops');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ok ' + name);
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

(async () => {
  const tempRoot = makeTempDir('myide-project-hub-test-');
  const configDir = path.join(tempRoot, 'config');
  const wsRoot = path.join(tempRoot, 'workspace');
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(wsRoot, { recursive: true });

  hub.setConfigDir(configDir);

  try {
    await test('IPC ops 清单与服务导出函数完全一致', () => {
      assert(hubOps.length >= 8);
      for (const spec of hubOps) {
        assert.equal(typeof hub[spec.op], 'function', '缺少导出方法: ' + spec.op);
      }
      const preloadText = fs.readFileSync(path.resolve(__dirname, '../preload.js'), 'utf8');
      for (const spec of hubOps) {
        assert(preloadText.includes(`'project-hub:${spec.ch}'`), 'preload 缺少通道: project-hub:' + spec.ch);
      }
    });

    await test('冷启动 load() 缺少或损坏缓存时返回默认结构且不扫盘', () => {
      const missing = hub.load();
      assert.equal(missing.ok, true);
      assert.equal(missing.data.version, 1);
      assert.equal(missing.data.maxDepth, 3);
      assert.deepEqual(missing.data.projects, []);
      assert.deepEqual(missing.data.groups, []);
      assert(missing.data.excludeRules.includes('node_modules'));

      writeFile(hub.paths().hubFile, '{not valid json');
      const corrupt = hub.load();
      assert.equal(corrupt.ok, true);
      assert.deepEqual(corrupt.data.projects, []);
    });

    await test('save() 规范化 maxDepth/去重并原子落盘，随后 load() 直接读缓存', () => {
      const p1 = path.join(wsRoot, 'cached-proj');
      const saved = hub.save({
        scanRoots: [wsRoot, wsRoot],
        maxDepth: 99,
        projects: [
          { name: '缓存项目', path: p1, note: '手动备注', category: '后端', pinned: true, stacks: ['FastAPI', 'Python', 'Extra'] },
          { name: '重复项目', path: p1, note: '应被去重' },
        ],
        groups: [
          { id: 'grp-1', name: '全栈组', members: ['a', 'b', 'a'] },
          { id: 'grp-1', name: '重复组', members: ['c'] },
        ],
      });
      assert.equal(saved.ok, true);
      assert.equal(saved.data.maxDepth, 3);
      assert.equal(saved.data.scanRoots.length, 1);
      assert.equal(saved.data.projects.length, 1);
      assert.deepEqual(saved.data.projects[0].stacks, ['FastAPI', 'Python']);
      assert.equal(saved.data.groups.length, 1);
      assert.deepEqual(saved.data.groups[0].members, ['a', 'b']);

      // p1 并不在磁盘上，冷启动 load 依然直接读缓存
      const reloaded = hub.load();
      assert.equal(reloaded.data.projects.length, 1);
      assert.equal(reloaded.data.projects[0].note, '手动备注');
      assert.equal(reloaded.data.projects[0].pinned, true);
    });

    await test('scan() 遵守深度限制、跳过排除目录与符号链接、过滤一次性脚本、提取栈与 PM、保留用户元数据', async () => {
      hub.save({ scanRoots: [], maxDepth: 3, projects: [], groups: [] });
      const scanRoot = path.join(tempRoot, 'scan-root');
      fs.mkdirSync(scanRoot, { recursive: true });

      // depth 1: Vue + Vite + pnpm
      const webDir = path.join(scanRoot, 'web-app');
      writeFile(path.join(webDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0');
      writeFile(path.join(webDir, 'package.json'), JSON.stringify({
        name: 'web-app',
        description: '主前端控制台项目',
        dependencies: { vue: '^3.5.0', react: '^18.0.0' },
        devDependencies: { vite: '^5.0.0' },
        scripts: {
          dev: 'vite --port 5173',
          start: 'vite preview --port 4173',
          worker: 'node worker.js',
          'dev:build': 'vite build',
          'start-test': 'vitest',
          build: 'vite build',
          lint: 'eslint .',
          test: 'node --test',
          format: 'prettier --write .',
          check: 'npm run typecheck',
          typecheck: 'tsc --noEmit',
          sync: 'cap sync android',
          deploy: 'deploy.sh',
          clean: 'rimraf dist',
          shield: 'node decrypt.js',
          migrate: 'prisma migrate',
        },
      }));

      // depth 2: yarn React app with README fallback summary
      const yarnDir = path.join(scanRoot, 'team', 'yarn-ui');
      writeFile(path.join(yarnDir, 'yarn.lock'), '');
      writeFile(path.join(yarnDir, 'package.json'), JSON.stringify({
        name: 'yarn-ui',
        dependencies: { react: '^18.2.0' },
        scripts: {
          serve: 'next dev -p 3001',
        },
      }));
      writeFile(path.join(yarnDir, 'README.md'), [
        '# Yarn UI',
        '![badge](https://img.shields.io/badge/ok-green)',
        '<div align="center">logo</div>',
        '',
        '这是来自 README 的首段干净说明文本。',
      ].join('\n'));

      // depth 2: Python FastAPI
      const pyDir = path.join(scanRoot, 'team', 'api-svc');
      writeFile(path.join(pyDir, 'pyproject.toml'), '[project]\nname = "api"\ndependencies = ["fastapi", "uvicorn"]\n');
      writeFile(path.join(pyDir, 'app', 'main.py'), 'from fastapi import FastAPI\napp = FastAPI()\n');

      // depth 2: npm plain node
      const nodeDir = path.join(scanRoot, 'team', 'worker-svc');
      writeFile(path.join(nodeDir, 'package.json'), JSON.stringify({
        name: 'worker-svc',
        scripts: { watch: 'PORT=9001 node index.js' },
      }));

      // Excluded dirs & marker stop-recursion (.git inside a project must not be traversed)
      writeFile(path.join(webDir, '.git', 'sub-repo', 'package.json'), '{"name":"fake-git"}');
      writeFile(path.join(scanRoot, 'node_modules', 'fake-pkg', 'package.json'), '{"name":"fake"}');
      writeFile(path.join(scanRoot, 'target', 'rust-out', 'Cargo.toml'), '[package]\nname="x"');
      writeFile(path.join(scanRoot, '.venv', 'py-lib', 'pyproject.toml'), '[project]\nname="x"');
      writeFile(path.join(scanRoot, 'dist', 'bundle', 'package.json'), '{"name":"fake-dist"}');

      // Too deep for maxDepth=2 (root=0, d1=1, d2=2, d3=3)
      const deepDir = path.join(scanRoot, 'a', 'b', 'too-deep');
      writeFile(path.join(deepDir, 'Cargo.toml'), '[package]\nname = "deep"');

      // Symlink / Junction (should be skipped)
      const realExternal = path.join(tempRoot, 'outside-repo');
      writeFile(path.join(realExternal, 'go.mod'), 'module example.com/outside\n');
      const linkPath = path.join(scanRoot, 'linked-outside');
      let linkCreated = false;
      try {
        fs.symlinkSync(realExternal, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
        linkCreated = true;
      } catch {}

      // First scan with maxDepth=2
      const first = await hub.scan({ scanRoots: [scanRoot], maxDepth: 2 });
      assert.equal(first.ok, true);
      const foundPaths = first.data.projects.map(p => p.path);
      assert(foundPaths.includes(path.resolve(webDir)));
      assert(foundPaths.includes(path.resolve(yarnDir)));
      assert(foundPaths.includes(path.resolve(pyDir)));
      assert(foundPaths.includes(path.resolve(nodeDir)));
      assert(!foundPaths.some(p => p.includes('fake-pkg') || p.includes('fake-git') || p.includes('rust-out') || p.includes('py-lib') || p.includes('fake-dist')));
      assert(!foundPaths.includes(path.resolve(deepDir)), '超过 maxDepth=2 的目录不应被扫出');
      if (linkCreated) {
        assert(!foundPaths.includes(path.resolve(linkPath)), '符号链接/Junction 必须跳过');
      }
      assert.equal(first.addedIds.length, 4);

      const web = first.data.projects.find(p => p.path === path.resolve(webDir));
      assert.equal(web.isNew, true);
      assert.equal(web.stacks.length, 2);
      assert.deepEqual(web.stacks, ['Vue', 'React']); // max 2 primary stacks
      assert.equal(web.note, '主前端控制台项目');
      const webCmds = web.candidates.map(c => c.command);
      assert.deepEqual(webCmds, ['pnpm run dev', 'pnpm run start', 'pnpm run worker']);
      assert.equal(web.candidates[0].port, 5173);
      assert.equal(web.candidates[1].port, 4173);

      const yarn = first.data.projects.find(p => p.path === path.resolve(yarnDir));
      assert.equal(yarn.note, '这是来自 README 的首段干净说明文本。');
      assert.equal(yarn.candidates[0].command, 'yarn run serve');
      assert.equal(yarn.candidates[0].port, 3001);

      const py = first.data.projects.find(p => p.path === path.resolve(pyDir));
      assert.deepEqual(py.stacks, ['FastAPI', 'Python']);
      assert(py.candidates[0].command.includes('uvicorn app.main:app'));
      assert.equal(py.candidates[0].port, 8000);

      const node = first.data.projects.find(p => p.path === path.resolve(nodeDir));
      assert.equal(node.candidates[0].command, 'npm run watch');
      assert.equal(node.candidates[0].port, 9001);
      assert.deepEqual(node.stacks, ['Node.js']);

      // Preserve user edits across re-scan & clear isNew explicitly
      const editedProjects = first.data.projects.map(p => (
        p.path === path.resolve(webDir)
          ? { ...p, note: '用户自定义说明', category: '核心前端', pinned: true, isNew: false }
          : p
      ));
      hub.save({ ...first.data, projects: editedProjects });

      // Re-scan with maxDepth=3 picks up deepDir while preserving web edits
      const second = await hub.scan({ scanRoots: [scanRoot], maxDepth: 3 });
      assert.equal(second.ok, true);
      const webAfter = second.data.projects.find(p => p.path === path.resolve(webDir));
      assert.equal(webAfter.note, '用户自定义说明');
      assert.equal(webAfter.category, '核心前端');
      assert.equal(webAfter.pinned, true);
      assert.equal(webAfter.isNew, undefined);
      assert(second.data.projects.some(p => p.path === path.resolve(deepDir)));
      assert.equal(second.addedIds.length, 1);

      // Clean pinned preservation when scanRoots changes
      const emptyRoot = path.join(tempRoot, 'empty-root');
      fs.mkdirSync(emptyRoot, { recursive: true });
      const third = await hub.scan({ scanRoots: [emptyRoot], maxDepth: 1 });
      assert.equal(third.ok, true);
      assert.equal(third.data.projects.length, 1);
      assert.equal(third.data.projects[0].path, path.resolve(webDir));
    });

    await test('gitRefresh() 并发池严格 <= 4 并正确解析 branch/dirty/lastCommitAt', async () => {
      let activeDirs = 0;
      let maxActiveDirs = 0;
      const inFlightByDir = new Set();

      hub.setGitRunner(async (cwd, args) => {
        if (!inFlightByDir.has(cwd)) {
          inFlightByDir.add(cwd);
          activeDirs++;
          if (activeDirs > maxActiveDirs) maxActiveDirs = activeDirs;
        }
        await new Promise(r => setTimeout(r, 15));
        const res = (() => {
          if (cwd.endsWith('non-git')) return { ok: false, stdout: '', error: 'not a git repo' };
          if (args[0] === 'rev-parse') return { ok: true, stdout: 'dev\n', error: '' };
          if (args[0] === 'status') return { ok: true, stdout: ' M a.js\n?? b.js\n', error: '' };
          if (args[0] === 'log') return { ok: true, stdout: '1700000123\n', error: '' };
          return { ok: false, stdout: '', error: '' };
        })();
        // Wait briefly before releasing dir slot for reliable peak concurrency measure
        if (args[0] === 'log') {
          inFlightByDir.delete(cwd);
          activeDirs--;
        }
        return res;
      });

      const dirs = Array.from({ length: 10 }, (_, i) => path.join(tempRoot, i === 9 ? 'non-git' : `repo-${i}`));
      const refreshed = await hub.gitRefresh(dirs);
      assert.equal(refreshed.ok, true);
      assert(maxActiveDirs <= 4, `并发数应 <= 4，实际为 ${maxActiveDirs}`);
      assert(maxActiveDirs >= 2, '应真正并发执行');
      const r0 = refreshed.updates[dirs[0]];
      assert.equal(r0.branch, 'dev');
      assert.equal(r0.dirty, 2);
      assert.equal(r0.lastCommitAt, 1700000123000);
      const bad = refreshed.updates[dirs[9]];
      assert.deepEqual(bad, { branch: '', dirty: 0, lastCommitAt: 0 });
    });

    await test('ports() 准确区分 owned 与 external 并关联项目/条目', async () => {
      const projPath = path.join(tempRoot, 'svc-owned');
      hub.save({
        scanRoots: [],
        maxDepth: 3,
        projects: [{ id: 'p-owned', name: '自有服务', path: projPath }],
        groups: [],
      });

      hub.setLaunchService({
        loadConfig: () => ({
          entries: [
            { id: 'entry-owned', name: 'Owned API', cwd: projPath, port: 8080, openUrl: 'http://127.0.0.1:8080/docs' },
            { id: 'entry-ext', name: 'External UI', cwd: '', port: 3000, openUrl: 'http://127.0.0.1:3000' },
          ],
        }),
        statusOf: async () => ([
          { id: 'entry-owned', ownership: 'owned', processAlive: true, pid: 101 },
          { id: 'entry-ext', ownership: 'external', processAlive: true, pid: 202 },
        ]),
      });

      hub.setPortSnapshotProvider(async () => ([
        { pid: 4, processName: 'System', commandLine: '', creationTime: '2026-01-01T00:00:00Z', cwd: '', ports: [445] },
        { pid: 101, processName: 'python.exe', commandLine: `python ${projPath}\\main.py`, creationTime: '2026-12-25T01:00:00.000Z', cwd: '', ports: [8080] },
        { pid: 202, processName: 'node.exe', commandLine: 'node server.js', creationTime: '2026-12-25T02:00:00.000Z', cwd: '', ports: [3000] },
      ]));

      const res = await hub.ports();
      assert.equal(res.ok, true);
      assert.equal(res.ports.length, 2); // System PID 4 skipped

      const ext = res.ports[0];
      assert.equal(ext.port, 3000);
      assert.equal(ext.ownership, 'external');
      assert.equal(ext.entryId, 'entry-ext');
      assert.equal(ext.url, 'http://127.0.0.1:3000');

      const owned = res.ports[1];
      assert.equal(owned.port, 8080);
      assert.equal(owned.ownership, 'owned');
      assert.equal(owned.projectId, 'p-owned');
      assert.equal(owned.projectName, '自有服务');
      assert.equal(owned.url, 'http://127.0.0.1:8080/docs');
    });

    await test('killExternal() 严格执行参数校验与 pid+creationTime+port 三重核验', async () => {
      const killed = [];
      let liveSnapshot = [
        { pid: 555, processName: 'node.exe', commandLine: 'node app.js', creationTime: '2026-12-25T03:00:00.000Z', cwd: '', ports: [5173] },
      ];
      hub.setPortSnapshotProvider(async () => liveSnapshot);
      hub.setKillRunner(async (pid) => { killed.push(pid); return { ok: true }; });

      // 1. Invalid args
      const bad1 = await hub.killExternal({ pid: 0, creationTime: 'x', port: 5173 });
      assert.equal(bad1.ok, false);
      assert.equal(bad1.errorCode, 'INVALID_EXTERNAL_TARGET');
      const bad2 = await hub.killExternal({ pid: 555, creationTime: '', port: 5173 });
      assert.equal(bad2.ok, false);
      assert.equal(bad2.errorCode, 'INVALID_EXTERNAL_TARGET');
      const bad3 = await hub.killExternal({ pid: 555, creationTime: '2026-12-25T03:00:00.000Z', port: 70000 });
      assert.equal(bad3.ok, false);
      assert.equal(bad3.errorCode, 'INVALID_EXTERNAL_TARGET');
      assert.equal(killed.length, 0);

      // 2. Mismatched creationTime (PID reuse guard!)
      const misTime = await hub.killExternal({ pid: 555, creationTime: '2026-12-25T01:00:00.000Z', port: 5173 });
      assert.equal(misTime.ok, false);
      assert.equal(misTime.errorCode, 'EXTERNAL_PROCESS_MISMATCH');
      assert.equal(killed.length, 0);

      // 3. Mismatched port
      const misPort = await hub.killExternal({ pid: 555, creationTime: '2026-12-25T03:00:00.000Z', port: 8080 });
      assert.equal(misPort.ok, false);
      assert.equal(misPort.errorCode, 'EXTERNAL_PROCESS_MISMATCH');
      assert.equal(killed.length, 0);

      // 4. Missing PID
      liveSnapshot = [];
      const misPid = await hub.killExternal({ pid: 555, creationTime: '2026-12-25T03:00:00.000Z', port: 5173 });
      assert.equal(misPid.ok, false);
      assert.equal(misPid.errorCode, 'EXTERNAL_PROCESS_MISMATCH');
      assert.equal(killed.length, 0);

      // 5. Exact triple match executes kill
      liveSnapshot = [
        { pid: 555, processName: 'node.exe', commandLine: 'node app.js', creationTime: '2026-12-25T03:00:00.000Z', cwd: '', ports: [5173] },
      ];
      const okRes = await hub.killExternal({ pid: 555, creationTime: '2026-12-25T03:00:00.000Z', port: 5173 });
      assert.equal(okRes.ok, true);
      assert.deepEqual(killed, [555]);

      // 6. Kill failure surfaced
      hub.setKillRunner(async () => ({ ok: false, error: '拒绝访问' }));
      const failRes = await hub.killExternal({ pid: 555, creationTime: '2026-12-25T03:00:00.000Z', port: 5173 });
      assert.equal(failRes.ok, false);
      assert.equal(failRes.errorCode, 'KILL_FAILED');
      assert(failRes.error.includes('拒绝访问'));
    });

    await test('analyzeLaunch() 从 README/scripts/pyproject 提取命令、端口、openUrl 与来源', () => {
      const apiDir = path.join(tempRoot, 'analyze-api');
      writeFile(path.join(apiDir, 'README.md'), [
        '# Demo API',
        '```bash',
        '$ uvicorn app.main:app --reload --port 8123',
        '```',
      ].join('\n'));
      const apiRes = hub.analyzeLaunch(apiDir);
      assert.equal(apiRes.ok, true);
      assert.equal(apiRes.suggestion.command, 'uvicorn app.main:app --reload --port 8123');
      assert.equal(apiRes.suggestion.port, 8123);
      assert.equal(apiRes.suggestion.openUrl, 'http://127.0.0.1:8123/docs');
      assert.equal(apiRes.suggestion.source, 'README.md');

      const pyOnlyDir = path.join(tempRoot, 'analyze-py-only');
      writeFile(path.join(pyOnlyDir, 'pyproject.toml'), 'dependencies = ["fastapi", "uvicorn"]\n');
      writeFile(path.join(pyOnlyDir, 'app', 'main.py'), '');
      const pyRes = hub.analyzeLaunch(pyOnlyDir);
      assert.equal(pyRes.ok, true);
      assert(pyRes.suggestion.command.includes('uvicorn app.main:app'));
      assert.equal(pyRes.suggestion.port, 8000);
      assert.equal(pyRes.suggestion.openUrl, 'http://127.0.0.1:8000/docs');

      const scriptDir = path.join(tempRoot, 'analyze-script');
      writeFile(path.join(scriptDir, 'scripts', 'start-dev.sh'), '#!/bin/sh\npnpm dev --port 5180\n');
      const scriptRes = hub.analyzeLaunch(scriptDir);
      assert.equal(scriptRes.ok, true);
      assert.equal(scriptRes.suggestion.command, 'pnpm dev --port 5180');
      assert.equal(scriptRes.suggestion.port, 5180);
      assert.equal(scriptRes.suggestion.openUrl, 'http://127.0.0.1:5180');
      assert.equal(scriptRes.suggestion.source, 'scripts/start-dev.sh');

      const emptyDir = path.join(tempRoot, 'analyze-empty');
      fs.mkdirSync(emptyDir, { recursive: true });
      const emptyRes = hub.analyzeLaunch(emptyDir);
      assert.equal(emptyRes.ok, true);
      assert.equal(emptyRes.suggestion, null);

      const missingRes = hub.analyzeLaunch(path.join(tempRoot, 'does-not-exist'));
      assert.equal(missingRes.ok, false);
    });

    await test('ports() 过滤自身/父/系统关键进程且 killExternal() 硬拦截 SELF_OR_SYSTEM_PROCESS', async () => {
      const killed = [];
      hub.setKillRunner(async (pid) => { killed.push(pid); return { ok: true }; });
      hub.setPortSnapshotProvider(async () => [
        { pid: process.pid, processName: 'node.exe', commandLine: 'self', creationTime: '2026-12-25T01:00:00Z', ports: [19001] },
        { pid: process.ppid || 4, processName: 'cmd.exe', commandLine: 'parent', creationTime: '2026-12-25T01:00:00Z', ports: [19002] },
        { pid: 4, processName: 'System', commandLine: '', creationTime: '2026-12-25T01:00:00Z', ports: [445] },
        { pid: 888, processName: 'svchost.exe', commandLine: 'svchost -k netsvcs', creationTime: '2026-12-25T01:00:00Z', ports: [135] },
        { pid: 999, processName: 'node.exe', commandLine: 'vite', creationTime: '2026-12-25T01:00:00Z', ports: [5199] },
      ]);

      const listed = await hub.ports();
      assert.deepEqual(listed.ports.map((r) => r.pid), [999]);

      for (const badPid of [process.pid, process.ppid || 4, 4]) {
        const res = await hub.killExternal({ pid: badPid, creationTime: '2026-12-25T01:00:00Z', port: 19001 });
        assert.equal(res.ok, false);
        assert.equal(res.errorCode, 'SELF_OR_SYSTEM_PROCESS');
      }
      const sysRes = await hub.killExternal({ pid: 888, creationTime: '2026-12-25T01:00:00Z', port: 135 });
      assert.equal(sysRes.ok, false);
      assert.equal(sysRes.errorCode, 'SELF_OR_SYSTEM_PROCESS');
      assert.deepEqual(killed, []);
    });

    await test('save()/load() 保留 groups[].entryIds 并严格清洗 appearances（拦截非法/超长图片）', () => {
      const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const hugePng = 'data:image/png;base64,' + 'A'.repeat(180010);
      const saved = hub.save({
        version: 1,
        groups: [
          { id: 'grp-entry', name: '常用服务', members: ['proj-a'], entryIds: ['ent-1', 'ent-1', 'ent-2', ''] },
        ],
        appearances: {
          'ent-preset': { kind: 'preset', presetId: 'phone', color: 'cyan' },
          'ent-emoji': { kind: 'emoji', emoji: '🚀', color: 'orange' },
          'ent-img-ok': { kind: 'image', imageData: tinyPng, color: 'violet' },
          'ent-img-huge': { kind: 'image', imageData: hugePng, color: 'rose' },
          'ent-img-bad': { kind: 'image', imageData: 'javascript:alert(1)', color: 'rose' },
          'ent-empty': { kind: 'auto' },
        },
      });
      assert.equal(saved.ok, true);
      const loaded = hub.load().data;
      assert.deepEqual(loaded.groups[0].entryIds, ['ent-1', 'ent-2']);
      assert.deepEqual(loaded.appearances['ent-preset'], { kind: 'preset', presetId: 'phone', color: 'cyan' });
      assert.deepEqual(loaded.appearances['ent-emoji'], { kind: 'emoji', emoji: '🚀', color: 'orange' });
      assert.deepEqual(loaded.appearances['ent-img-ok'], { kind: 'image', imageData: tinyPng, color: 'violet' });
      assert.equal(loaded.appearances['ent-img-huge'], undefined);
      assert.equal(loaded.appearances['ent-img-bad'], undefined);
      assert.equal(loaded.appearances['ent-empty'], undefined);
    });

    await test('ports() 同端口多条目场景按 commandLine/cwd 精准归属，不错配给另一服务', async () => {
      const cfg = {
        entries: [
          { id: 'xiaozhi01', name: '小智副屏桥接', cwd: 'D:\\document\\code\\my_project\\iot\\xiaozhi-pc-bridge', port: 18765 },
          { id: 'osu-manager01', name: 'osu!Manager', cwd: 'D:\\document\\code\\my_project\\game\\osu\\osu-manager', port: 18765 },
        ],
      };
      hub.setLaunchService({
        loadConfig: () => cfg,
        statusOf: async () => ([
          { id: 'xiaozhi01', alive: true, by: 'port', ownership: 'external', processAlive: false, canStop: false },
          { id: 'osu-manager01', alive: true, by: 'port', ownership: 'external', processAlive: false, canStop: false },
        ]),
      });
      hub.setPortSnapshotProvider(async () => ([
        {
          pid: 20800,
          processName: 'python.exe',
          commandLine: 'python.exe -m bridge --config D:\\document\\code\\my_project\\iot\\xiaozhi-pc-bridge\\config.json',
          creationTime: '2026-12-25T17:22:27.5095230Z',
          cwd: '',
          ports: [18765],
        },
      ]));
      const res = await hub.ports();
      assert.equal(res.ports.length, 1);
      assert.equal(res.ports[0].entryId, 'xiaozhi01');
      assert.equal(res.ports[0].projectName, '小智副屏桥接');

      hub.setPortSnapshotProvider(async () => ([
        {
          pid: 30900,
          processName: 'python.exe',
          commandLine: 'python.exe -m backend.server --cwd D:\\document\\code\\my_project\\game\\osu\\osu-manager --port 18765',
          creationTime: '2026-12-25T18:00:00.0000000Z',
          cwd: 'D:\\document\\code\\my_project\\game\\osu\\osu-manager',
          ports: [18765],
        },
      ]));
      const res2 = await hub.ports();
      assert.equal(res2.ports.length, 1);
      assert.equal(res2.ports[0].entryId, 'osu-manager01');
      assert.equal(res2.ports[0].projectName, 'osu!Manager');
    });
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  console.log(`结果: ${passed} 通过, 0 失败`);
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
