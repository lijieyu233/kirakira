const fs = require('fs');
const path = require('path');
const os = require('os');
const { randomUUID } = require('crypto');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');

const posix = path.posix;

const MAX_WALK_DEPTH = 32;
const MAX_WALK_ENTRIES = 5000;
const MAX_QUEUE_JOBS = 2000;
const MAX_SOURCES = 200;
const MAX_SEARCH_RESULTS = 200;
const SEARCH_TIMEOUT_MS = 15000;
const SEARCH_MAX_OUTPUT = 256 * 1024;
const REPORT_THROTTLE_MS = 120;

const DANGEROUS_REMOTE_ROOTS = new Set([
  '/', '/bin', '/boot', '/dev', '/etc', '/home', '/lib', '/lib64',
  '/proc', '/root', '/run', '/sbin', '/sys', '/usr', '/var',
]);

const q = value => "'" + String(value).replace(/'/g, "'\\''") + "'";

function createSftpExt({
  session,
  request,
  readDirectory,
  statMaybe,
  execOnce,
  local,
  jobs,
  reportJob,
  isDisposed,
  remotePath,
  localPath,
  nameOf,
  message,
  transferConcurrency = 2,
} = {}) {
  let concurrency = clampConcurrency(transferConcurrency);
  let runningCount = 0;

  function clampConcurrency(value) {
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n)) return 2;
    return Math.min(3, Math.max(1, n));
  }

  function setTransferConcurrency(value) {
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n) || n < 1 || n > 3) {
      throw Error('并发路数必须在 1~3 之间（推荐 2~3 路）');
    }
    concurrency = n;
    pump();
    return { concurrency };
  }

  function getTransferConcurrency() {
    return concurrency;
  }

  function jobView(job) {
    const { stream, cancelSource, retrying, ...view } = job;
    return view;
  }

  function assertSafeRemoteDelete(target) {
    const p = remotePath(target);
    if (DANGEROUS_REMOTE_ROOTS.has(p)) {
      throw Error(p === '/' ? '不能删除根目录' : '拒绝删除系统关键目录：' + p);
    }
    return p;
  }

  function assertSafeLocalDelete(target) {
    const p = localPath(target);
    const root = path.parse(p).root;
    if (p === root) throw Error('不能删除根目录');
    if (p === path.resolve(os.homedir())) throw Error('拒绝删除用户主目录');
    if (process.platform === 'win32') {
      const parentDir = path.dirname(p).toLowerCase();
      const base = path.basename(p).toLowerCase();
      if (parentDir === root.toLowerCase() && ['windows', 'program files', 'program files (x86)', 'users'].includes(base)) {
        throw Error('拒绝删除系统关键目录：' + p);
      }
    }
    return p;
  }

  function normalizeTargets(targets) {
    const list = Array.isArray(targets) ? targets : [targets];
    if (!list.length) throw Error('请指定要操作的路径');
    if (list.length > MAX_SOURCES) throw Error('单次最多操作 ' + MAX_SOURCES + ' 个目标');
    return list;
  }

  async function isTsdEncryptedLocal(filePath, size) {
    if (Number(size) < 11) return false;
    try {
      if (typeof local.head === 'function') {
        const buf = await local.head(filePath);
        return buf.subarray(0, 20).toString('latin1').startsWith('%TSD-Header');
      }
      if (typeof local.read === 'function' && Number(size) <= 1024 * 1024) {
        const buf = await local.read(filePath);
        return buf.subarray(0, 20).toString('latin1').startsWith('%TSD-Header');
      }
    } catch {
      return false;
    }
    return false;
  }

  async function walkLocalForUpload(srcDir, destDir, ctx) {
    if (ctx.depth > MAX_WALK_DEPTH) {
      throw Error('本地目录层级超过上限（' + MAX_WALK_DEPTH + ' 层）');
    }
    const listing = await local.list(srcDir);
    if (ctx.visitedDirs.has(listing.path)) return;
    ctx.visitedDirs.add(listing.path);
    ctx.dirPlans.push(destDir);
    for (const entry of listing.entries) {
      if (++ctx.visitedCount > MAX_WALK_ENTRIES) {
        throw Error('目录递归条目超过上限（' + MAX_WALK_ENTRIES + ' 项）');
      }
      if (entry.link) continue;
      const safeName = nameOf(entry.name);
      const childRemote = posix.join(destDir, safeName);
      if (entry.directory) {
        ctx.depth++;
        try {
          await walkLocalForUpload(entry.path, childRemote, ctx);
        } finally {
          ctx.depth--;
        }
      } else {
        if (await isTsdEncryptedLocal(entry.path, entry.size)) {
          ctx.filtered.push(entry.path);
          continue;
        }
        ctx.filePlans.push({ from: entry.path, to: childRemote, total: entry.size });
      }
    }
  }

  async function walkRemoteForDownload(s, srcDir, destDir, ctx) {
    if (ctx.depth > MAX_WALK_DEPTH) {
      throw Error('远程目录层级超过上限（' + MAX_WALK_DEPTH + ' 层）');
    }
    const canonical = await request(s, 'realpath', srcDir);
    if (ctx.visitedDirs.has(canonical)) return;
    ctx.visitedDirs.add(canonical);
    ctx.dirPlans.push(destDir);
    const entries = await readDirectory(s, srcDir);
    for (const entry of entries) {
      if (++ctx.visitedCount > MAX_WALK_ENTRIES) {
        throw Error('目录递归条目超过上限（' + MAX_WALK_ENTRIES + ' 项）');
      }
      if (entry.attrs.isSymbolicLink()) continue;
      const safeName = nameOf(entry.filename);
      const childRemote = posix.join(srcDir, safeName);
      const childLocal = path.join(destDir, safeName);
      if (entry.attrs.isDirectory()) {
        ctx.depth++;
        try {
          await walkRemoteForDownload(s, childRemote, childLocal, ctx);
        } finally {
          ctx.depth--;
        }
      } else {
        ctx.filePlans.push({ from: childRemote, to: childLocal, total: entry.attrs.size });
      }
    }
  }

  async function ensureRemoteDir(s, dir, createdCache) {
    const norm = remotePath(dir);
    if (norm === '/' || createdCache.has(norm)) return;
    const existing = await statMaybe(s, norm);
    if (existing) {
      if (!existing.directory) throw Error('目标路径已存在且不是目录：' + norm);
      createdCache.add(norm);
      return;
    }
    await ensureRemoteDir(s, posix.dirname(norm), createdCache);
    try {
      await request(s, 'mkdir', norm);
    } catch (error) {
      const again = await statMaybe(s, norm);
      if (!again || !again.directory) throw error;
    }
    createdCache.add(norm);
  }

  function parseConflictOptions(optionsOrOverwrite) {
    if (typeof optionsOrOverwrite === 'boolean') {
      return { conflictStrategy: optionsOrOverwrite ? 'overwrite' : 'prompt' };
    }
    if (typeof optionsOrOverwrite === 'string') {
      if (!['prompt', 'overwrite', 'skip'].includes(optionsOrOverwrite)) {
        throw Error('冲突策略无效，仅支持 prompt / overwrite / skip');
      }
      return { conflictStrategy: optionsOrOverwrite };
    }
    if (optionsOrOverwrite && typeof optionsOrOverwrite === 'object') {
      const raw = optionsOrOverwrite.conflictStrategy ?? (optionsOrOverwrite.overwrite ? 'overwrite' : 'prompt');
      if (!['prompt', 'overwrite', 'skip'].includes(raw)) {
        throw Error('冲突策略无效，仅支持 prompt / overwrite / skip');
      }
      return { conflictStrategy: raw };
    }
    return { conflictStrategy: 'prompt' };
  }

  async function enqueue(id, direction, sources, targetDirectory, optionsOrOverwrite = false) {
    const s = session(id);
    if (!['upload', 'download'].includes(direction) || !Array.isArray(sources) || !sources.length || sources.length > MAX_SOURCES) {
      throw Error('请选择1至' + MAX_SOURCES + '个文件或目录');
    }
    const { conflictStrategy } = parseConflictOptions(optionsOrOverwrite);
    const targetRoot = direction === 'upload' ? remotePath(targetDirectory) : localPath(targetDirectory);

    const ctx = {
      depth: 0,
      visitedCount: 0,
      visitedDirs: new Set(),
      dirPlans: [],
      filePlans: [],
      filtered: [],
    };

    for (const source of sources) {
      const from = direction === 'upload' ? localPath(source) : remotePath(source);
      const base = direction === 'upload' ? path.basename(from) : posix.basename(from);
      const to = direction === 'upload' ? posix.join(targetRoot, nameOf(base)) : path.join(targetRoot, nameOf(base));
      const meta = direction === 'upload' ? await local.stat(from) : await request(s, 'lstat', from);
      const isLink = !!(meta.link || meta.isSymbolicLink?.());
      if (isLink) throw Error('不跟随符号链接：' + from);
      const isDir = !!(meta.directory || meta.isDirectory?.());
      if (isDir) {
        if (direction === 'upload') await walkLocalForUpload(from, to, ctx);
        else await walkRemoteForDownload(s, from, to, ctx);
      } else {
        ctx.filePlans.push({ from, to, total: meta.size });
      }
    }

    for (const plan of ctx.filePlans) {
      const existing = direction === 'upload' ? await statMaybe(s, plan.to) : await local.statMaybe(plan.to);
      if (existing?.directory) throw Error('目标是目录：' + plan.to);
      if (existing?.link) throw Error('目标是符号链接：' + plan.to);
      plan.existing = existing;
    }

    const conflicts = ctx.filePlans.filter(p => p.existing).map(p => p.to);
    if (conflicts.length && conflictStrategy === 'prompt') {
      return { conflicts, skipped: [], filtered: ctx.filtered, directories: ctx.dirPlans, jobs: [] };
    }

    const skipped = conflictStrategy === 'skip' ? conflicts : [];
    const finalPlans = conflictStrategy === 'skip'
      ? ctx.filePlans.filter(p => !p.existing)
      : ctx.filePlans;

    if (jobs.size + finalPlans.length > MAX_QUEUE_JOBS) {
      throw Error('队列最多保留' + MAX_QUEUE_JOBS + '项，请清理已完成的传输');
    }

    if (ctx.dirPlans.length) {
      if (direction === 'upload') {
        const createdCache = new Set();
        for (const dir of ctx.dirPlans) await ensureRemoteDir(s, dir, createdCache);
      } else {
        for (const dir of ctx.dirPlans) await fs.promises.mkdir(dir, { recursive: true });
      }
    }

    const created = finalPlans.map(plan => {
      const job = {
        id: randomUUID(),
        sessionId: id,
        profileId: s.profile.id,
        direction,
        ...plan,
        bytes: 0,
        speed: 0,
        eta: null,
        state: 'queued',
        error: '',
        errorCode: '',
        createdAt: Date.now(),
        startedAt: null,
        finishedAt: null,
      };
      jobs.set(job.id, job);
      reportJob(job);
      return jobView(job);
    });

    pump();
    return { conflicts: [], skipped, filtered: ctx.filtered, directories: ctx.dirPlans, jobs: created };
  }

  function cancel(id) {
    const job = jobs.get(id);
    if (!job || !['queued', 'running'].includes(job.state)) return;
    if (job.committing) return { reason: '文件正在发布，请等待服务器确认结果' };
    job.state = 'cancelled';
    job.speed = 0;
    job.eta = null;
    job.errorCode = 'CANCELLED';
    job.finishedAt = Date.now();
    job.stream?.destroy(Error('传输已取消'));
    job.cancelSource?.();
    reportJob(job);
  }

  async function transfer(job) {
    const s = session(job.sessionId);
    const temporary = job.to + '.myide-' + job.id + '.part';
    const startedAt = Date.now();
    job.state = 'running';
    job.startedAt = startedAt;
    job.speed = 0;
    job.eta = null;
    reportJob(job);

    let source, sink, nodeRead;
    let head = Buffer.alloc(0);
    let verifiedHead = job.direction !== 'upload';
    let lastReport = 0;
    let lastSampleAt = startedAt;
    let lastSampleBytes = 0;
    let emaSpeed = 0;

    const updateSpeed = (now) => {
      const dt = (now - lastSampleAt) / 1000;
      if (dt >= 0.12) {
        const inst = (job.bytes - lastSampleBytes) / dt;
        emaSpeed = emaSpeed > 0 ? emaSpeed * 0.6 + inst * 0.4 : inst;
        lastSampleAt = now;
        lastSampleBytes = job.bytes;
      } else if (emaSpeed === 0 && now > startedAt) {
        emaSpeed = job.bytes / Math.max(0.05, (now - startedAt) / 1000);
      }
      job.speed = Math.max(0, Math.round(emaSpeed));
      const remaining = Math.max(0, (job.total || 0) - job.bytes);
      job.eta = job.speed > 0 ? Math.max(0, Math.ceil(remaining / job.speed)) : null;
    };

    try {
      source = job.direction === 'upload'
        ? (nodeRead = local.stream(job.from)).readable
        : s.sftp.createReadStream(job.from);
      sink = job.direction === 'upload'
        ? s.sftp.createWriteStream(temporary, { flags: 'wx', mode: 0o600 })
        : fs.createWriteStream(temporary, { flags: 'wx', mode: 0o600 });

      const meter = new Transform({
        transform(chunk, _encoding, callback) {
          if (job.state === 'cancelled') return callback(Object.assign(Error('传输已取消'), { code: 'CANCELLED' }));
          job.bytes += chunk.length;
          if (!verifiedHead) {
            head = Buffer.concat([head, chunk]);
            if (head.length < 20) return callback();
            verifiedHead = true;
            if (head.subarray(0, 20).toString().startsWith('%TSD-Header')) {
              return callback(Object.assign(Error('受信读取仍返回绿盾密文，请先解密，未覆盖远程文件'), { code: 'TSD_ENCRYPTED' }));
            }
            this.push(head);
            head = Buffer.alloc(0);
          } else {
            this.push(chunk);
          }
          const now = Date.now();
          if (now - lastReport >= REPORT_THROTTLE_MS) {
            lastReport = now;
            updateSpeed(now);
            reportJob(job);
          }
          callback();
        },
        flush(callback) {
          if (head.length) {
            if (head.toString().startsWith('%TSD-Header')) {
              return callback(Object.assign(Error('文件是绿盾密文，未上传'), { code: 'TSD_ENCRYPTED' }));
            }
            this.push(head);
          }
          callback();
        },
      });

      job.stream = meter;
      job.cancelSource = () => { source.destroy(); sink.destroy(); nodeRead?.cancel(); };
      await Promise.all([pipeline(source, meter, sink), ...(nodeRead ? [nodeRead.done] : [])]);

      if (job.state === 'cancelled') throw Object.assign(Error('传输已取消'), { code: 'CANCELLED' });
      if (job.bytes !== job.total) {
        throw Object.assign(Error('源文件大小在传输期间变化，未发布目标文件，请刷新后重试'), { code: 'SOURCE_CHANGED' });
      }
      const now = job.direction === 'upload' ? await statMaybe(s, job.to) : await local.statMaybe(job.to);
      if (!!now !== !!job.existing || (now && (now.size !== job.existing.size || now.mtime !== job.existing.mtime))) {
        throw Object.assign(Error('目标文件在传输期间变化，未覆盖，请刷新后重试'), { code: 'TARGET_CHANGED' });
      }
      if (job.direction === 'upload') {
        const written = await request(s, 'stat', temporary);
        if (written.size !== job.bytes) throw Object.assign(Error('上传字节数核验失败'), { code: 'VERIFY_FAILED' });
        if (job.state === 'cancelled') throw Object.assign(Error('传输已取消'), { code: 'CANCELLED' });
        job.committing = true;
        reportJob(job);
        if (job.existing) {
          try {
            await request(s, 'ext_openssh_rename', temporary, job.to);
          } catch (error) {
            throw Object.assign(Error('服务器不支持原子覆盖（posix-rename），已保留原文件：' + message(error)), { code: 'OVERWRITE_UNSUPPORTED' });
          }
        } else {
          await request(s, 'rename', temporary, job.to);
        }
      } else {
        if (job.state === 'cancelled') throw Object.assign(Error('传输已取消'), { code: 'CANCELLED' });
        job.committing = true;
        reportJob(job);
        if (job.existing) await fs.promises.rename(temporary, job.to);
        else {
          await fs.promises.link(temporary, job.to);
          await fs.promises.unlink(temporary);
        }
      }
      const totalSec = Math.max(0.001, (Date.now() - startedAt) / 1000);
      job.state = 'completed';
      job.total = job.bytes;
      job.speed = Math.round(job.bytes / totalSec);
      job.eta = 0;
      job.errorCode = '';
      job.finishedAt = Date.now();
    } catch (error) {
      nodeRead?.cancel();
      source?.destroy();
      sink?.destroy();
      if (job.state !== 'cancelled') {
        job.state = 'failed';
        job.error = message(error);
        job.errorCode = error?.code === 3 ? 'PERMISSION_DENIED' : String(error?.code || 'TRANSFER_FAILED');
        job.speed = 0;
        job.eta = null;
        job.finishedAt = Date.now();
      }
    } finally {
      try {
        if (job.direction === 'upload') await request(s, 'unlink', temporary);
        else await fs.promises.unlink(temporary);
      } catch {}
      delete job.stream;
      delete job.cancelSource;
      delete job.committing;
      reportJob(job);
    }
  }

  function pump() {
    if (isDisposed()) return;
    while (runningCount < concurrency) {
      const job = [...jobs.values()].find(j => j.state === 'queued');
      if (!job) break;
      job.state = 'running';
      runningCount++;
      Promise.resolve(transfer(job))
        .catch(error => {
          if (job.state !== 'cancelled') {
            job.state = 'failed';
            job.error = message(error);
            job.errorCode = String(error?.code || 'TRANSFER_FAILED');
            job.speed = 0;
            job.eta = null;
            job.finishedAt = Date.now();
            reportJob(job);
          }
        })
        .finally(() => {
          runningCount--;
          pump();
        });
    }
  }

  async function retry(id, sid) {
    const job = jobs.get(id);
    const s = session(sid);
    if (!job || job.stream || job.retrying || job.retried || !['failed', 'cancelled'].includes(job.state) || job.profileId !== s.profile.id) {
      throw Error('请等待清理完成，并选择原服务器连接后重试失败项');
    }
    job.retrying = true;
    try {
      const result = await enqueue(sid, job.direction, [job.from], job.direction === 'upload' ? posix.dirname(job.to) : path.dirname(job.to), !!job.existing);
      if (result.jobs.length) {
        job.retried = true;
        reportJob(job);
      }
      return result;
    } finally {
      delete job.retrying;
    }
  }

  function clearFinished() {
    for (const [id, job] of jobs) {
      if (!job.stream && !job.retrying && !['queued', 'running'].includes(job.state)) jobs.delete(id);
    }
    return [...jobs.values()].map(jobView);
  }

  // ── 递归删除统计（强确认前干跑统计）────────────────────────────────
  async function summarizeRemoteEntry(s, target, summary, ctx) {
    if (ctx.truncated) return;
    if (++ctx.visited > MAX_WALK_ENTRIES) { ctx.truncated = true; return; }
    const st = await request(s, 'lstat', target);
    if (st.isSymbolicLink?.()) {
      summary.links++;
      summary.totalItems++;
      return;
    }
    if (!st.isDirectory()) {
      summary.files++;
      summary.totalItems++;
      summary.bytes += Number(st.size) || 0;
      return;
    }
    summary.directories++;
    summary.totalItems++;
    if (ctx.depth >= MAX_WALK_DEPTH) { ctx.truncated = true; return; }
    const canonical = await request(s, 'realpath', target);
    if (ctx.visitedDirs.has(canonical)) return;
    ctx.visitedDirs.add(canonical);
    const entries = await readDirectory(s, target);
    ctx.depth++;
    try {
      for (const entry of entries) {
        if (ctx.truncated) break;
        await summarizeRemoteEntry(s, posix.join(target, entry.filename), summary, ctx);
      }
    } finally {
      ctx.depth--;
    }
  }

  async function removeSummary(id, targets) {
    const s = session(id);
    const list = normalizeTargets(targets).map(assertSafeRemoteDelete);
    const summary = { files: 0, directories: 0, links: 0, totalItems: 0, bytes: 0, truncated: false, targets: [] };
    const ctx = { depth: 0, visited: 0, visitedDirs: new Set(), truncated: false };
    for (const target of list) {
      const beforeItems = summary.totalItems;
      const st = await request(s, 'lstat', target);
      const isLink = !!st.isSymbolicLink?.();
      const isDir = !isLink && !!st.isDirectory();
      await summarizeRemoteEntry(s, target, summary, ctx);
      summary.targets.push({ path: target, name: posix.basename(target) || target, directory: isDir, link: isLink, items: summary.totalItems - beforeItems });
    }
    summary.truncated = ctx.truncated;
    return summary;
  }

  async function removeRemoteTarget(s, target, stats, visitedDirs, depth) {
    if (depth > MAX_WALK_DEPTH) throw Error('删除目录层级超过上限（' + MAX_WALK_DEPTH + ' 层）');
    const st = await request(s, 'lstat', target);
    if (st.isSymbolicLink?.()) {
      await request(s, 'unlink', target);
      stats.removedLinks++;
      return;
    }
    if (!st.isDirectory()) {
      await request(s, 'unlink', target);
      stats.removedFiles++;
      return;
    }
    const canonical = await request(s, 'realpath', target);
    if (visitedDirs.has(canonical)) return;
    visitedDirs.add(canonical);
    const entries = await readDirectory(s, target);
    for (const entry of entries) {
      await removeRemoteTarget(s, posix.join(target, entry.filename), stats, visitedDirs, depth + 1);
    }
    await request(s, 'rmdir', target);
    stats.removedDirs++;
  }

  async function removeRecursive(id, targets) {
    const s = session(id);
    const list = normalizeTargets(targets).map(assertSafeRemoteDelete);
    const stats = { removedFiles: 0, removedDirs: 0, removedLinks: 0 };
    const visitedDirs = new Set();
    for (const target of list) {
      await removeRemoteTarget(s, target, stats, visitedDirs, 0);
    }
    return stats;
  }

  async function summarizeLocalEntry(target, summary, ctx) {
    if (ctx.truncated) return;
    if (++ctx.visited > MAX_WALK_ENTRIES) { ctx.truncated = true; return; }
    const st = await fs.promises.lstat(target);
    if (st.isSymbolicLink()) {
      summary.links++;
      summary.totalItems++;
      return;
    }
    if (!st.isDirectory()) {
      summary.files++;
      summary.totalItems++;
      summary.bytes += Number(st.size) || 0;
      return;
    }
    summary.directories++;
    summary.totalItems++;
    if (ctx.depth >= MAX_WALK_DEPTH) { ctx.truncated = true; return; }
    const canonical = await fs.promises.realpath(target);
    if (ctx.visitedDirs.has(canonical)) return;
    ctx.visitedDirs.add(canonical);
    const entries = await fs.promises.readdir(target);
    ctx.depth++;
    try {
      for (const name of entries) {
        if (ctx.truncated) break;
        await summarizeLocalEntry(path.join(target, name), summary, ctx);
      }
    } finally {
      ctx.depth--;
    }
  }

  async function localRemoveSummary(targets) {
    const list = normalizeTargets(targets).map(assertSafeLocalDelete);
    const summary = { files: 0, directories: 0, links: 0, totalItems: 0, bytes: 0, truncated: false, targets: [] };
    const ctx = { depth: 0, visited: 0, visitedDirs: new Set(), truncated: false };
    for (const target of list) {
      const beforeItems = summary.totalItems;
      const st = await fs.promises.lstat(target);
      const isLink = st.isSymbolicLink();
      const isDir = !isLink && st.isDirectory();
      await summarizeLocalEntry(target, summary, ctx);
      summary.targets.push({ path: target, name: path.basename(target) || target, directory: isDir, link: isLink, items: summary.totalItems - beforeItems });
    }
    summary.truncated = ctx.truncated;
    return summary;
  }

  async function removeLocalTarget(target, stats, visitedDirs, depth) {
    if (depth > MAX_WALK_DEPTH) throw Error('删除目录层级超过上限（' + MAX_WALK_DEPTH + ' 层）');
    const st = await fs.promises.lstat(target);
    if (st.isSymbolicLink()) {
      await fs.promises.unlink(target);
      stats.removedLinks++;
      return;
    }
    if (!st.isDirectory()) {
      await fs.promises.unlink(target);
      stats.removedFiles++;
      return;
    }
    const canonical = await fs.promises.realpath(target);
    if (visitedDirs.has(canonical)) return;
    visitedDirs.add(canonical);
    const entries = await fs.promises.readdir(target);
    for (const name of entries) {
      await removeLocalTarget(path.join(target, name), stats, visitedDirs, depth + 1);
    }
    await fs.promises.rmdir(target);
    stats.removedDirs++;
  }

  async function localRemoveRecursive(targets) {
    const list = normalizeTargets(targets).map(assertSafeLocalDelete);
    const stats = { removedFiles: 0, removedDirs: 0, removedLinks: 0 };
    const visitedDirs = new Set();
    for (const target of list) {
      await removeLocalTarget(target, stats, visitedDirs, 0);
    }
    return stats;
  }

  // ── chmod 权限修改 ────────────────────────────────────────────────────
  async function chmod(id, target, mode) {
    const s = session(id);
    const remote = remotePath(target);
    if (remote === '/') throw Error('不能修改根目录权限');
    let modeInt;
    if (typeof mode === 'string') {
      const trimmed = mode.trim();
      if (!/^[0-7]{3,4}$/.test(trimmed)) {
        throw Object.assign(Error('权限格式无效，请使用 3~4 位八进制权限（如 644 或 0755）'), { code: 'INVALID_ARGS' });
      }
      modeInt = parseInt(trimmed, 8);
    } else if (typeof mode === 'number') {
      if (!Number.isInteger(mode) || mode < 0 || mode > 0o7777) {
        throw Object.assign(Error('权限数值无效，必须在 0000~07777 之间'), { code: 'INVALID_ARGS' });
      }
      modeInt = mode;
    } else {
      throw Object.assign(Error('权限格式无效'), { code: 'INVALID_ARGS' });
    }
    await request(s, 'chmod', remote, modeInt);
    let latestMode = modeInt;
    try {
      const st = await request(s, 'lstat', remote);
      if (Number.isFinite(st?.mode)) latestMode = st.mode;
    } catch {}
    return {
      path: remote,
      mode: latestMode,
      octal: (modeInt & 0o7777).toString(8).padStart(4, '0'),
    };
  }

  // ── 远程文件名 / 内容检索（白名单 + 严格单引号转义）──────────────────
  async function searchRemote(id, dir, opts = {}) {
    session(id);
    const targetDir = remotePath(dir || '/');
    const mode = opts?.mode == null || opts.mode === 'name'
      ? 'name'
      : opts.mode === 'content'
        ? 'content'
        : (() => { throw Object.assign(Error('搜索模式无效，仅支持 name 或 content'), { code: 'INVALID_ARGS' }); })();
    const query = String(opts?.query ?? '').trim();
    if (!query || /[\0\r\n]/.test(query) || query.length > 200) {
      throw Object.assign(Error('请输入有效的搜索关键词（不超过200字符且不含控制字符）'), { code: 'INVALID_ARGS' });
    }
    const limit = Math.min(MAX_SEARCH_RESULTS, Math.max(1, Math.floor(Number(opts?.limit) || MAX_SEARCH_RESULTS)));
    const maxDepth = Math.min(10, Math.max(1, Math.floor(Number(opts?.maxDepth) || 5)));
    const caseSensitive = !!opts?.caseSensitive;
    let filePattern = '';
    if (opts?.filePattern != null && String(opts.filePattern).trim() !== '') {
      const fp = String(opts.filePattern).trim();
      if (!/^[a-zA-Z0-9_.*?,-]{1,64}$/.test(fp)) {
        throw Object.assign(Error('文件名过滤格式无效'), { code: 'INVALID_ARGS' });
      }
      filePattern = fp;
    }

    let command;
    if (mode === 'name') {
      const pattern = /[*?]/.test(query) ? query : '*' + query + '*';
      const nameFlag = caseSensitive ? '-name' : '-iname';
      command = 'find ' + q(targetDir) + ' -maxdepth ' + maxDepth + ' ' + nameFlag + ' ' + q(pattern)
        + " -printf '%y\\t%s\\t%T@\\t%p\\n' 2>/dev/null | head -n " + limit;
    } else {
      const flags = '-rnIH' + (caseSensitive ? '' : 'i');
      const include = filePattern ? ' --include=' + q(filePattern) : '';
      command = 'grep ' + flags + ' --max-count=5 --exclude-dir=.git --exclude-dir=node_modules'
        + include + ' -e ' + q(query) + ' -- ' + q(targetDir) + ' 2>/dev/null | head -n ' + limit;
    }

    const res = await execOnce(id, command, { timeout: SEARCH_TIMEOUT_MS, maxOutput: SEARCH_MAX_OUTPUT });
    if (res.timedOut) throw Error('远程搜索超时（15 秒），请缩小搜索目录或关键词');

    const rawLines = String(res.stdout || '').split(/\r?\n/).filter(Boolean);
    const items = [];
    for (const line of rawLines) {
      if (items.length >= limit) break;
      if (mode === 'name') {
        const m = /^([fdlbcps])\t(\d+)\t([\d.]+)\t(\/.*)$/.exec(line);
        if (m) {
          const itemPath = m[4];
          if (itemPath === targetDir && targetDir !== '/') continue;
          items.push({
            path: itemPath,
            name: posix.basename(itemPath) || itemPath,
            directory: m[1] === 'd',
            link: m[1] === 'l',
            size: Number(m[2]) || 0,
            mtime: Math.floor(Number(m[3]) || 0),
          });
        } else if (line.startsWith('/')) {
          if (line === targetDir && targetDir !== '/') continue;
          items.push({
            path: line,
            name: posix.basename(line) || line,
            directory: false,
            link: false,
            size: 0,
            mtime: 0,
          });
        }
      } else {
        const m = /^(\/[^\0\r\n]*?):(\d+):(.*)$/.exec(line);
        if (m) {
          items.push({
            path: m[1],
            name: posix.basename(m[1]) || m[1],
            line: Number(m[2]),
            text: m[3].slice(0, 300),
            directory: false,
          });
        }
      }
    }

    return {
      mode,
      dir: targetDir,
      query,
      items,
      truncated: !!res.truncated || rawLines.length >= limit,
    };
  }

  return {
    jobView,
    enqueue,
    enqueueRecursive: enqueue,
    setTransferConcurrency,
    getTransferConcurrency,
    cancel,
    retry,
    clearFinished,
    pump,
    removeSummary,
    removeRecursive,
    localRemoveSummary,
    localRemoveRecursive,
    chmod,
    searchRemote,
  };
}

module.exports = { createSftpExt, DANGEROUS_REMOTE_ROOTS };
