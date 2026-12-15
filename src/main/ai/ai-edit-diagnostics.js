'use strict';

// 编辑后轻量静态语法诊断：
// 写入或替换 .json / .js / .cjs / .mjs / .py 后快速检查语法错误，异步有界超时，不阻断主流程。
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');

function runSyntaxSubprocess(cmd, args, source, timeoutMs = 2000) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (res) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    let child;
    try {
      child = spawn(cmd, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      });
    } catch {
      done({ ok: true, diagnostics: [] });
      return;
    }

    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      done({ ok: true, diagnostics: [] });
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 4096) stderr += String(chunk);
      });
    }
    child.once('error', () => {
      clearTimeout(timer);
      done({ ok: true, diagnostics: [] });
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        done({ ok: true, diagnostics: [] });
        return;
      }
      const lineMatch = /:(\d+)(?::\d+)?\b/.exec(stderr) || /\bline\s+(\d+)\b/i.exec(stderr);
      const line = lineMatch ? Number(lineMatch[1]) : 1;
      const msgLines = stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const summary = msgLines.slice(-2).join(' | ').slice(0, 320) || '语法检查未通过';
      done({
        ok: false,
        diagnostics: [{ line, message: summary, source }],
      });
    });
  });
}

function checkJson(content) {
  try {
    JSON.parse(content);
    return { ok: true, diagnostics: [] };
  } catch (err) {
    const msg = String(err?.message || err);
    const posMatch = /position\s+(\d+)/i.exec(msg);
    let line = 1;
    if (posMatch) {
      const pos = Math.min(content.length, Math.max(0, Number(posMatch[1])));
      line = content.slice(0, pos).split('\n').length;
    }
    return {
      ok: false,
      diagnostics: [{ line, message: msg.slice(0, 320), source: 'json' }],
    };
  }
}

function checkScriptWithVm(absPath, content) {
  try {
    // 使用 vm.Script 验证语法而不执行代码
    new vm.Script(content, { filename: absPath });
    return { ok: true, diagnostics: [] };
  } catch (err) {
    const msg = String(err?.message || err);
    if (/Cannot use import statement outside a module|Unexpected token 'export'/i.test(msg)) {
      return { esmFallback: true };
    }
    let line = 1;
    const stackLines = String(err?.stack || '').split(/\r?\n/);
    for (const sl of stackLines) {
      const m = /:(\d+)(?::\d+)?\s*$/.exec(sl);
      if (m) {
        line = Number(m[1]);
        break;
      }
    }
    return {
      ok: false,
      diagnostics: [{ line, message: msg.slice(0, 320), source: 'js' }],
    };
  }
}

async function checkEditedFile(absPath, content) {
  if (!absPath || typeof content !== 'string') return { ok: true, diagnostics: [] };
  const ext = path.extname(absPath).toLowerCase();

  if (ext === '.json') {
    return checkJson(content);
  }

  if (ext === '.js' || ext === '.cjs') {
    const vmRes = checkScriptWithVm(absPath, content);
    if (!vmRes.esmFallback) return vmRes;
    if (fs.existsSync(absPath)) {
      return runSyntaxSubprocess(process.execPath, ['--check', absPath], 'js');
    }
    return { ok: true, diagnostics: [] };
  }

  if (ext === '.mjs') {
    if (fs.existsSync(absPath)) {
      return runSyntaxSubprocess(process.execPath, ['--check', absPath], 'js');
    }
    return { ok: true, diagnostics: [] };
  }

  if (ext === '.py') {
    if (fs.existsSync(absPath)) {
      return runSyntaxSubprocess('python', ['-m', 'py_compile', absPath], 'python');
    }
    return { ok: true, diagnostics: [] };
  }

  return { ok: true, diagnostics: [] };
}

function formatDiagnosticsNote(diagResult) {
  if (!diagResult || diagResult.ok !== false || !Array.isArray(diagResult.diagnostics) || !diagResult.diagnostics.length) {
    return '';
  }
  const lines = diagResult.diagnostics.map((d) => `- L${d.line || 1} [${d.source || 'syntax'}]: ${d.message}`);
  return `\n[自动语法诊断警告]\n${lines.join('\n')}`;
}

module.exports = {
  checkEditedFile,
  formatDiagnosticsNote,
};
