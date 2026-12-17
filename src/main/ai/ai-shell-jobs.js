'use strict';

// 安全 Shell 执行与后台作业管理器：
// 自动过滤敏感环境变量、采用有界环形输出缓冲、支持前台超时进程树清理与后台作业生命周期管理。
const { spawn } = require('child_process');
const { randomUUID } = require('crypto');

const SENSITIVE_ENV_RE = /(API_?KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE_?KEY|AUTH_?HEADER)/i;
const ESSENTIAL_ENV_KEYS = new Set([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'WINDIR',
  'COMSPEC',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'HOME',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'NODE_ENV',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'COLORTERM',
  'SHELL',
  'USER',
  'USERNAME',
  'LOGNAME',
  'OS',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
]);

function sanitizeEnv(env = process.env) {
  const source = env && typeof env === 'object' ? env : {};
  const result = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (ESSENTIAL_ENV_KEYS.has(upper)) {
      result[key] = value;
      continue;
    }
    if (SENSITIVE_ENV_RE.test(key)) continue;
    result[key] = value;
  }
  return result;
}

// 有界环形字节缓冲：仅保留最新 maxBytes 字节，防止长日志撑爆主进程内存。
class BoundedOutputBuffer {
  constructor(maxBytes = 65536) {
    this.maxBytes = Math.max(1024, Number(maxBytes) || 65536);
    this.chunks = [];
    this.size = 0;
    this.truncated = false;
  }

  append(chunk) {
    if (!chunk) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
    if (buf.length === 0) return;

    if (buf.length >= this.maxBytes) {
      this.chunks = [buf.subarray(buf.length - this.maxBytes)];
      this.size = this.maxBytes;
      this.truncated = true;
      return;
    }

    this.chunks.push(buf);
    this.size += buf.length;

    while (this.size > this.maxBytes && this.chunks.length > 0) {
      const overflow = this.size - this.maxBytes;
      const head = this.chunks[0];
      if (head.length <= overflow) {
        this.chunks.shift();
        this.size -= head.length;
      } else {
        this.chunks[0] = head.subarray(overflow);
        this.size -= overflow;
      }
      this.truncated = true;
    }
  }

  toString() {
    if (!this.chunks.length) return '';
    return Buffer.concat(this.chunks, this.size).toString('utf8');
  }
}

function sliceTailLines(text, tailLines) {
  if (!text) return '';
  const limit = Number(tailLines);
  if (!Number.isFinite(limit) || limit <= 0) return text;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.length <= limit) return text;
  return lines.slice(-limit).join('\n');
}

function killProcessTree(pid, child) {
  return new Promise((resolve) => {
    if (!pid) {
      try { if (child) child.kill(); } catch {}
      resolve();
      return;
    }

    if (process.platform === 'win32') {
      // Windows 下 shell: true 会产生 cmd.exe -> 子进程树，仅调用 child.kill() 容易留下孤儿子进程。
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      try {
        const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
        const fallbackTimer = setTimeout(() => {
          try { if (child) child.kill(); } catch {}
          done();
        }, 3000);
        if (typeof fallbackTimer.unref === 'function') fallbackTimer.unref();
        killer.once('error', () => {
          clearTimeout(fallbackTimer);
          try { if (child) child.kill(); } catch {}
          done();
        });
        killer.once('close', () => {
          clearTimeout(fallbackTimer);
          done();
        });
      } catch {
        try { if (child) child.kill(); } catch {}
        done();
      }
      return;
    }

    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try { process.kill(pid, 'SIGTERM'); } catch {}
    }
    try { if (child) child.kill('SIGTERM'); } catch {}
    const escalate = setTimeout(() => {
      try { process.kill(-pid, 'SIGKILL'); } catch {
        try { process.kill(pid, 'SIGKILL'); } catch {}
      }
      resolve();
    }, 800);
    if (typeof escalate.unref === 'function') escalate.unref();
    if (child) {
      child.once('close', () => {
        clearTimeout(escalate);
        resolve();
      });
    }
  });
}

function createShellJobManager({ maxCompletedJobs = 50 } = {}) {
  const jobs = new Map();
  const persistentSessions = new Map();

  function pruneOldCompletedJobs() {
    const completed = Array.from(jobs.values())
      .filter((j) => j.status !== 'running')
      .sort((a, b) => (a.finishedAt || 0) - (b.finishedAt || 0));
    while (completed.length > maxCompletedJobs) {
      const oldest = completed.shift();
      jobs.delete(oldest.jobId);
    }
  }

  function createPersistentShell(sessionId, { cwd, env, maxOutputBytes = 65536 } = {}) {
    const isWin = process.platform === 'win32';
    const workdir = cwd || process.cwd();
    const cleanEnv = sanitizeEnv(env || process.env);
    const shellBin = isWin ? (cleanEnv.COMSPEC || 'cmd.exe') : (cleanEnv.SHELL || '/bin/sh');
    const shellArgs = isWin ? ['/Q', '/D', '/K', '@echo off & chcp 65001 >nul 2>nul'] : [];
    const child = spawn(shellBin, shellArgs, {
      cwd: workdir,
      env: cleanEnv,
      windowsHide: true,
      detached: !isWin,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const sess = {
      sessionId,
      child,
      pid: child.pid || null,
      cwd: workdir,
      closed: false,
      queue: Promise.resolve(),
      activeTask: null,
      maxOutputBytes: Math.max(4096, Number(maxOutputBytes) || 65536),
    };

    const failActive = (reason, status = 'error') => {
      sess.closed = true;
      if (persistentSessions.get(sessionId) === sess) {
        persistentSessions.delete(sessionId);
      }
      const task = sess.activeTask;
      if (!task || task.settled) return;
      task.settled = true;
      if (task.timer) {
        clearTimeout(task.timer);
        task.timer = null;
      }
      if (task.signal && task.onAbort) {
        try { task.signal.removeEventListener('abort', task.onAbort); } catch {}
      }
      const errOut = task.stderrBuf.toString();
      task.resolve({
        ok: false,
        jobId: task.jobId,
        status,
        exitCode: null,
        timedOut: status === 'timeout',
        stdout: task.stdoutBuf.toString(),
        stderr: errOut ? `${errOut}\n${reason}` : reason,
        truncated: task.stdoutBuf.truncated || task.stderrBuf.truncated,
        cwd: sess.cwd,
        persistent: true,
        durationMs: Date.now() - task.startedAt,
      });
      sess.activeTask = null;
    };

    const onStdout = (chunk) => {
      const task = sess.activeTask;
      if (!task || task.settled) return;
      task.rawTail += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      const idx = task.rawTail.search(task.markerRe);
      if (idx >= 0) {
        const match = task.markerRe.exec(task.rawTail);
        const before = task.rawTail.slice(0, idx).replace(/(?:\r?\n)$/, '');
        if (before) task.stdoutBuf.append(before);
        const exitCode = Number.parseInt(match[1], 10);
        const nextCwd = String(match[2] || '').trim();
        if (nextCwd) sess.cwd = nextCwd;
        task.rawTail = '';
        task.settled = true;
        if (task.timer) {
          clearTimeout(task.timer);
          task.timer = null;
        }
        if (task.signal && task.onAbort) {
          try { task.signal.removeEventListener('abort', task.onAbort); } catch {}
        }
        const safeCode = Number.isFinite(exitCode) ? exitCode : 0;
        task.resolve({
          ok: safeCode === 0,
          jobId: task.jobId,
          status: safeCode === 0 ? 'completed' : 'failed',
          exitCode: safeCode,
          timedOut: false,
          stdout: task.stdoutBuf.toString(),
          stderr: task.stderrBuf.toString(),
          truncated: task.stdoutBuf.truncated || task.stderrBuf.truncated,
          cwd: sess.cwd,
          persistent: true,
          durationMs: Date.now() - task.startedAt,
        });
        sess.activeTask = null;
        return;
      }
      // 保留末尾一小段以免哨兵跨 chunk 被截断
      const hold = 160;
      if (task.rawTail.length > hold) {
        const safe = task.rawTail.slice(0, task.rawTail.length - hold);
        task.rawTail = task.rawTail.slice(task.rawTail.length - hold);
        task.stdoutBuf.append(safe);
      }
    };

    const onStderr = (chunk) => {
      const task = sess.activeTask;
      if (!task || task.settled) return;
      task.stderrBuf.append(chunk);
    };

    if (child.stdout) child.stdout.on('data', onStdout);
    if (child.stderr) child.stderr.on('data', onStderr);
    child.once('error', (err) => failActive(`[shell error] ${err.message}`, 'error'));
    child.once('close', () => {
      if (sess.activeTask && !sess.activeTask.settled) {
        failActive('持久化终端进程已退出', 'stopped');
      } else {
        sess.closed = true;
        if (persistentSessions.get(sessionId) === sess) {
          persistentSessions.delete(sessionId);
        }
      }
    });

    sess.run = ({ command, cwd: nextCwd, forceCwd = false, timeoutMs = 30000, maxTimeoutMs = 120000, maxOutputBytes: limitBytes, signal }) => {
      const taskPromise = sess.queue.then(() => new Promise((resolve) => {
        if (sess.closed || child.killed || !child.stdin || child.stdin.destroyed) {
          resolve(null);
          return;
        }
        const effectiveTimeout = Math.min(
          Math.max(50, Number(timeoutMs) || 30000),
          Math.max(50, Number(maxTimeoutMs) || 120000)
        );
        const token = randomUUID().replace(/-/g, '').slice(0, 12);
        const markerPrefix = `__MYIDE_SH_END_${token}__`;
        const markerRe = new RegExp(`${markerPrefix}::(-?\\d+)::([^\\r\\n]*)`);
        const jobId = 'sh_' + token.slice(0, 10);
        const outLimit = Math.max(1024, Number(limitBytes) || sess.maxOutputBytes);
        const task = {
          jobId,
          startedAt: Date.now(),
          markerRe,
          rawTail: '',
          stdoutBuf: new BoundedOutputBuffer(outLimit),
          stderrBuf: new BoundedOutputBuffer(outLimit),
          settled: false,
          timer: null,
          signal,
          onAbort: null,
          resolve,
        };
        sess.activeTask = task;

        const destroyFor = (reason, status) => {
          void killProcessTree(sess.pid, child);
          failActive(reason, status);
        };

        task.timer = setTimeout(() => {
          if (!task.settled) destroyFor(`命令执行超时（${effectiveTimeout}ms）`, 'timeout');
        }, effectiveTimeout);
        if (typeof task.timer.unref === 'function') task.timer.unref();

        if (signal) {
          task.onAbort = () => {
            if (!task.settled) destroyFor('命令已中止', 'stopped');
          };
          if (signal.aborted) {
            task.onAbort();
            return;
          }
          signal.addEventListener('abort', task.onAbort, { once: true });
        }

        const cdPrefix = forceCwd && nextCwd
          ? (isWin ? `cd /d "${String(nextCwd).replace(/"/g, '""')}"\r\n` : `cd "${String(nextCwd).replace(/"/g, '\\"')}"\n`)
          : '';
        const sentinelLine = isWin
          ? `\r\necho ${markerPrefix}::%ERRORLEVEL%::%CD%\r\n`
          : `\nprintf '\\n${markerPrefix}::%s::%s\\n' "$?" "$PWD"\n`;
        const lineEnd = isWin ? '\r\n' : '\n';
        const cleanCmd = String(command || '').replace(/\r?\n/g, lineEnd);
        try {
          child.stdin.write(cdPrefix + cleanCmd + sentinelLine, 'utf8');
        } catch (writeErr) {
          destroyFor(`写入持久化终端失败: ${writeErr.message}`, 'error');
        }
      }));
      sess.queue = taskPromise.catch(() => {});
      return taskPromise;
    };

    return sess;
  }

  async function runPersistentCommand({
    sessionId,
    command,
    cwd,
    forceCwd = false,
    resetShell = false,
    timeoutMs = 30000,
    maxTimeoutMs = 120000,
    maxOutputBytes = 65536,
    env,
    signal,
  }) {
    const sid = String(sessionId || '').trim();
    if (!sid) return null;
    if (resetShell) {
      await disposeSession(sid);
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      let sess = persistentSessions.get(sid);
      if (!sess || sess.closed) {
        sess = createPersistentShell(sid, { cwd: cwd || process.cwd(), env, maxOutputBytes });
        persistentSessions.set(sid, sess);
      }
      const res = await sess.run({ command, cwd, forceCwd, timeoutMs, maxTimeoutMs, maxOutputBytes, signal });
      if (res) return res;
      // 若刚好遇到旧壳进程已退出，清理后自动重建重试一次
      if (persistentSessions.get(sid) === sess) persistentSessions.delete(sid);
    }
    return {
      ok: false,
      jobId: null,
      status: 'error',
      exitCode: null,
      timedOut: false,
      stdout: '',
      stderr: '无法启动持久化终端会话',
      durationMs: 0,
    };
  }

  async function resetSessionShell(sessionId) {
    return disposeSession(sessionId);
  }

  async function disposeSession(sessionId) {
    const sid = String(sessionId || '').trim();
    const sess = persistentSessions.get(sid);
    if (!sess) return { ok: true, disposed: false };
    persistentSessions.delete(sid);
    sess.closed = true;
    try { sess.child.stdin?.end(); } catch {}
    await killProcessTree(sess.pid, sess.child);
    return { ok: true, disposed: true };
  }

  function getSessionCwd(sessionId) {
    const sess = persistentSessions.get(String(sessionId || '').trim());
    return sess && !sess.closed ? sess.cwd : null;
  }

  function runCommand({
    command,
    cwd,
    sessionId,
    persistent = false,
    resetShell = false,
    forceCwd = false,
    timeoutMs = 30000,
    maxTimeoutMs = 120000,
    background = false,
    maxOutputBytes = 65536,
    env,
    signal,
  } = {}) {
    const cmdText = String(command || '').trim();
    if (!cmdText) {
      const emptyErr = {
        ok: false,
        jobId: null,
        status: 'error',
        exitCode: null,
        timedOut: false,
        stdout: '',
        stderr: '命令不能为空',
        durationMs: 0,
      };
      return background ? emptyErr : Promise.resolve(emptyErr);
    }

    if (!background && persistent && sessionId) {
      return runPersistentCommand({
        sessionId,
        command: cmdText,
        cwd,
        forceCwd,
        resetShell,
        timeoutMs,
        maxTimeoutMs,
        maxOutputBytes,
        env,
        signal,
      });
    }

    const jobId = 'job_' + randomUUID().replace(/-/g, '').slice(0, 10);
    const persistedCwd = (!forceCwd && sessionId) ? getSessionCwd(sessionId) : null;
    const workdir = persistedCwd || cwd || process.cwd();
    const cleanEnv = sanitizeEnv(env || process.env);
    const effectiveTimeout = Math.min(
      Math.max(50, Number(timeoutMs) || 30000),
      Math.max(50, Number(maxTimeoutMs) || 120000)
    );
    const startedAt = Date.now();
    const stdoutBuf = new BoundedOutputBuffer(maxOutputBytes);
    const stderrBuf = new BoundedOutputBuffer(maxOutputBytes);

    const child = spawn(cmdText, {
      cwd: workdir,
      env: cleanEnv,
      shell: true,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const job = {
      jobId,
      command: cmdText,
      cwd: workdir,
      pid: child.pid || null,
      status: 'running',
      background: Boolean(background),
      startedAt,
      finishedAt: null,
      exitCode: null,
      exitSignal: null,
      timedOut: false,
      stdoutBuf,
      stderrBuf,
      child,
      timer: null,
      donePromise: null,
    };
    jobs.set(jobId, job);

    if (child.stdout) {
      child.stdout.on('data', (chunk) => stdoutBuf.append(chunk));
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => stderrBuf.append(chunk));
    }

    let onAbort = null;
    const cleanupHooks = () => {
      if (job.timer) {
        clearTimeout(job.timer);
        job.timer = null;
      }
      if (signal && onAbort) {
        try { signal.removeEventListener('abort', onAbort); } catch {}
        onAbort = null;
      }
    };

    const donePromise = new Promise((resolve) => {
      let settled = false;
      const finish = (statusOverride, exitCode, exitSignal, errMsg) => {
        if (settled) return;
        settled = true;
        cleanupHooks();
        if (errMsg) stderrBuf.append(errMsg);
        job.finishedAt = Date.now();
        job.exitCode = exitCode !== undefined ? exitCode : job.exitCode;
        job.exitSignal = exitSignal || job.exitSignal;
        if (statusOverride) {
          job.status = statusOverride;
        } else if (job.status === 'running') {
          job.status = job.timedOut
            ? 'timeout'
            : (job.exitCode === 0 ? 'completed' : 'failed');
        }
        pruneOldCompletedJobs();
        resolve({
          ok: !job.timedOut && job.status === 'completed' && job.exitCode === 0,
          jobId: job.jobId,
          status: job.status,
          exitCode: job.exitCode,
          timedOut: job.timedOut,
          stdout: job.stdoutBuf.toString(),
          stderr: job.stderrBuf.toString(),
          truncated: job.stdoutBuf.truncated || job.stderrBuf.truncated,
          durationMs: job.finishedAt - job.startedAt,
        });
      };

      child.once('error', (err) => {
        finish('error', null, null, `\n[spawn error] ${err.message}`);
      });

      child.once('close', (code, sig) => {
        finish(null, code, sig, null);
      });
    });

    job.donePromise = donePromise;

    if (signal) {
      onAbort = () => {
        if (job.status === 'running') {
          job.status = 'stopped';
          killProcessTree(job.pid, child);
        }
      };
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    if (background) {
      return {
        ok: true,
        jobId: job.jobId,
        status: job.status,
        pid: job.pid,
      };
    }

    job.timer = setTimeout(() => {
      if (job.status !== 'running') return;
      job.timedOut = true;
      job.status = 'timeout';
      killProcessTree(job.pid, child);
    }, effectiveTimeout);
    if (typeof job.timer.unref === 'function') job.timer.unref();

    return donePromise;
  }

  function readOutput(jobId, { tailLines = 120 } = {}) {
    const job = jobs.get(jobId);
    if (!job) {
      return { ok: false, jobId, error: `未找到作业: ${jobId}` };
    }
    const endTs = job.finishedAt || Date.now();
    return {
      ok: true,
      jobId: job.jobId,
      status: job.status,
      pid: job.pid,
      exitCode: job.exitCode,
      timedOut: job.timedOut,
      stdout: sliceTailLines(job.stdoutBuf.toString(), tailLines),
      stderr: sliceTailLines(job.stderrBuf.toString(), tailLines),
      truncated: job.stdoutBuf.truncated || job.stderrBuf.truncated,
      durationMs: endTs - job.startedAt,
    };
  }

  async function stopJob(jobId) {
    const job = jobs.get(jobId);
    if (!job) {
      return { ok: false, jobId, error: `未找到作业: ${jobId}` };
    }
    if (job.status !== 'running') {
      return { ok: true, jobId: job.jobId, status: job.status, alreadyStopped: true };
    }
    job.status = 'stopped';
    await killProcessTree(job.pid, job.child);
    if (job.donePromise) {
      await Promise.race([
        job.donePromise,
        new Promise((r) => {
          const t = setTimeout(r, 2000);
          if (typeof t.unref === 'function') t.unref();
        }),
      ]);
    }
    return { ok: true, jobId: job.jobId, status: job.status, pid: job.pid };
  }

  function listJobs() {
    return Array.from(jobs.values())
      .sort((a, b) => b.startedAt - a.startedAt)
      .map((j) => ({
        jobId: j.jobId,
        command: j.command,
        cwd: j.cwd,
        pid: j.pid,
        status: j.status,
        background: j.background,
        exitCode: j.exitCode,
        timedOut: j.timedOut,
        startedAt: j.startedAt,
        finishedAt: j.finishedAt,
        durationMs: (j.finishedAt || Date.now()) - j.startedAt,
      }));
  }

  async function disposeAll() {
    const runningIds = Array.from(jobs.values())
      .filter((j) => j.status === 'running')
      .map((j) => j.jobId);
    const shellIds = Array.from(persistentSessions.keys());
    await Promise.all([
      ...runningIds.map((id) => stopJob(id)),
      ...shellIds.map((sid) => disposeSession(sid)),
    ]);
  }

  return {
    runCommand,
    readOutput,
    stopJob,
    listJobs,
    resetShell: resetSessionShell,
    disposeSession,
    getSessionCwd,
    disposeAll,
  };
}

module.exports = {
  sanitizeEnv,
  createShellJobManager,
  BoundedOutputBuffer,
  killProcessTree,
};
