'use strict';

const fs = require('fs');
const path = require('path');

// electron-builder 26.15.3 在 win32 下调用 wineVm.exec(..., { env: { __COMPAT_LAYER: 'RunAsInvoker' } })，
// builder-util 的 getProcessEnv 会直接返回该对象而不合并 process.env（丢失 TEMP/TMP/USERPROFILE）。
// 同时为构建期 NSIS 卸载器自提取提供独立的项目内临时目录，避免受系统 %TEMP% 状态干扰。
if (process.platform === 'win32') {
  const { WineVmManager } = require('app-builder-lib/out/vm/WineVm');
  const origExecWine = WineVmManager.prototype.execWine;
  WineVmManager.prototype.execWine = async function patchedExecWine(params) {
    if (params && params.options && params.options.env) {
      const tmpDir = path.join(__dirname, '..', 'dist', '.nsis-temp');
      fs.mkdirSync(tmpDir, { recursive: true });
      const mergedParams = {
        ...params,
        options: {
          ...params.options,
          env: {
            ...process.env,
            ...params.options.env,
            TEMP: tmpDir,
            TMP: tmpDir,
          },
        },
      };
      try {
        return await origExecWine.call(this, mergedParams);
      } finally {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
      }
    }
    return origExecWine.call(this, params);
  };
}

require('electron-builder/cli');
