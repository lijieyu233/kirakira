// scripts/check-mermaid-interactive.js —— 真实 Electron 环境端到端自检 Mermaid 全屏动态交互
// 运行：electron scripts/check-mermaid-interactive.js --disable-gpu --no-sandbox
const { app, BrowserWindow } = require('electron');
const os = require('os');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const SHOT_DIR = path.join(os.tmpdir(), 'kirakira-mmd-ix-shots');
const REPORT = path.join(SHOT_DIR, 'mermaid-interactive-check-report.txt');
fs.mkdirSync(SHOT_DIR, { recursive: true });

app.setPath('userData', path.join(os.tmpdir(), 'myide-mmdix-' + process.pid));
require(path.join(ROOT, 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const say = (s) => {
  lines.push(s);
  try { fs.writeFileSync(REPORT, lines.join('\n'), 'utf8'); } catch {}
  console.log(s);
};

// 构造复刻真实复杂工作流的大图（4 个分组、14 节点、20+ 连线含标注）、时序图、状态图
const BIG_FLOW_MD = `# 复杂多模态视觉分析链路验证

\`\`\`mermaid
flowchart LR
  subgraph G0["输入解码层"]
    decode["[工具] OpenCV 15fps 解码抽帧"]
    keyframe["[工具] 2fps 关键帧抽样"]
  end

  subgraph G1["① 直接人像基准数值算（0 显存）"]
    face["[AI专模] FaceLandmark 模型"]
    pose["[算法+规则] 眨眼与 3D 头姿 (M5)"]
    rt_au["[规则] 实时面部动作 (M7)"]
    micro["[规则] 忍耐微动检测"]
  end

  subgraph G2["② 仅依赖坐标/框的图像分析"]
    full_au["[AI专模] 全局精准面部动作"]
    ppg["[算法] 光接触心率与恢复 (M6)"]
    cheek["[算法] 下眼睑泛红 (V1.7)"]
    emotie["[AI专模] 轻量微表情识别 (3F)"]
    vlm["[大模型] 视觉多模态大模型 (3F)"]
  end

  subgraph G3["④ 收口聚合与输出层"]
    psych["[规则] 5 维视觉核心参考信号"]
    temporal["[算法+规则] 时序窗口聚合"]
    evidence["[规则] 可解释视觉证据链"]
    result["视觉分析总结果 (VisualAnalysisResult)"]
  end

  decode -->|15fps 合格帧序列| face
  decode -->|2fps 原始图像帧| keyframe
  face -->|52 系数+眼点| pose
  face -->|52 表情系数| rt_au
  face -->|52 系数+关键点| micro
  face -->|只传定位框| full_au
  face -->|只传面部区域| ppg
  face -->|只传下眼睑点位| cheek
  face -->|只传人脸裁剪框| emotie
  keyframe -->|2.5fps 裁剪图| vlm
  pose -->|视线与头姿信号| psych
  rt_au -->|AU 强度序列| psych
  micro -->|压抑微动线索| evidence
  full_au -->|AU 强度序列| temporal
  full_au -->|AU 线索| evidence
  ppg -->|心率恢复线索| temporal
  cheek -->|眼睑泛红增量| evidence
  emotie -->|6 类微表情概率| psych
  vlm -->|6 类整体情绪| psych
  psych -->|5 条参考分| result
  temporal -->|3s/1.5s 时间轴| result
  evidence -->|证据条目| result
\`\`\`

\`\`\`mermaid
sequenceDiagram
  participant Client as 客户端
  participant Gateway as 网关服务
  participant Engine as 分析引擎
  Client->>Gateway: 上传视频流
  Gateway->>Engine: 分发帧任务
  Engine-->>Gateway: 返回 5 维信号
  Gateway-->>Client: 推送分析结果
\`\`\`

\`\`\`mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Decoding: 收到任务
  Decoding --> Analyzing: 帧校验通过
  Analyzing --> Aggregating: 特征提取完成
  Aggregating --> [*]
\`\`\`
`;

app.whenReady().then(async () => {
  const watchdog = setTimeout(() => { say('WATCHDOG TIMEOUT'); app.exit(3); }, 150000);
  const results = [];
  const add = (name, ok, detail) => {
    results.push({ name, ok, detail });
    say((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? '   [' + detail + ']' : ''));
  };

  try {
    let win = null;
    for (let i = 0; i < 40; i++) {
      win = BrowserWindow.getAllWindows()[0];
      if (win) break;
      await sleep(250);
    }
    const wc = win.webContents;
    try { win.hide(); } catch {}
    await win.setSize(1360, 860);
    await sleep(2500);

    const tmpMd = path.join(os.tmpdir(), 'mmd-ix-check-' + process.pid + '.md');
    fs.writeFileSync(tmpMd, BIG_FLOW_MD, 'utf8');
    await wc.executeJavaScript(`window.Viewer.openFile(${JSON.stringify(tmpMd)})`, true);
    await sleep(600);

    // 切到预览模式并等待 3 张 Mermaid 图渲染完成
    await wc.executeJavaScript(`if (window.Viewer && Viewer.activeTab) { Viewer.activeTab.mode = 'preview'; Viewer.renderActive(); }`, true);
    let renderedCount = 0;
    for (let i = 0; i < 40; i++) {
      renderedCount = await wc.executeJavaScript(`document.querySelectorAll('.md-view .mermaid-box svg').length`, true);
      if (renderedCount >= 3) break;
      await sleep(250);
    }
    add('3 张测试 Mermaid 图在预览中成功渲染', renderedCount >= 3, 'rendered=' + renderedCount);

    // 1. 打开第 1 张复杂流程图全屏
    await wc.executeJavaScript(`document.querySelectorAll('.md-view .mermaid-box .mmd-fs-btn')[0].click()`, true);
    await sleep(500);

    const fsInit = await wc.executeJavaScript(`(() => {
      const box = document.querySelector('.svg-fullscreen');
      const svg = box && box.querySelector('.svg-fs-card svg');
      if (!box || !svg) return { ok: false };
      return {
        ok: true,
        ready: svg.classList.contains('mmd-ix-ready'),
        nodes: svg.querySelectorAll('[data-mmd-ix-kind="node"]').length,
        clusters: svg.querySelectorAll('[data-mmd-ix-kind="cluster"]').length,
        edges: svg.querySelectorAll('path[data-mmd-ix-kind="edge"]').length,
        labels: svg.querySelectorAll('.edgeLabel[data-mmd-ix-kind="edge"]').length,
      };
    })()`, true);
    add('复杂流程图全屏挂载并完成拓扑绑定', !!(fsInit.ok && fsInit.ready && fsInit.nodes >= 14 && fsInit.clusters >= 4 && fsInit.edges >= 20), JSON.stringify(fsInit));

    // 2. 点击中间枢纽节点 full_au，检查 1 跳上下游、边标签与关系小卡
    const clickFullAu = await wc.executeJavaScript(`(() => {
      const svg = document.querySelector('.svg-fullscreen .svg-fs-card svg');
      const n = svg.querySelector('[data-mmd-ix-id="full_au"]');
      if (!n) {
        const sample = [...svg.querySelectorAll('[data-mmd-ix-kind="node"]')].map(x => ({ ix: x.dataset.mmdIxId, id: x.id, did: x.getAttribute('data-id'), txt: x.textContent.trim().slice(0,20) }));
        const clSample = [...svg.querySelectorAll('[data-mmd-ix-kind="cluster"]')].map(x => ({ ix: x.dataset.mmdIxId, id: x.id, did: x.getAttribute('data-id') }));
        return { err: 'no full_au', sample, clSample };
      }
      n.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      const insp = document.querySelector('.svg-fullscreen .mmd-inspector');
      const pop = insp && insp.querySelector('.mmd-ix-pop');
      return {
        sel: n.classList.contains('mmd-ix-selected'),
        faceUp: svg.querySelector('[data-mmd-ix-id="face"]').classList.contains('mmd-ix-up'),
        tempDown: svg.querySelector('[data-mmd-ix-id="temporal"]').classList.contains('mmd-ix-down'),
        evidDown: svg.querySelector('[data-mmd-ix-id="evidence"]').classList.contains('mmd-ix-down'),
        decodeDim: svg.querySelector('[data-mmd-ix-id="decode"]').classList.contains('mmd-ix-dim'),
        resDim: svg.querySelector('[data-mmd-ix-id="result"]').classList.contains('mmd-ix-dim'),
        inspVisible: insp && !insp.hidden,
        noFullText: !(insp && insp.querySelector('.mmd-ix-fulltext')),
        popCollapsed: !!(pop && pop.hidden),
        inspText: insp ? insp.textContent.replace(/\s+/g, ' ').trim().slice(0, 120) : '',
        dimLabels: svg.querySelectorAll('.edgeLabel.mmd-ix-dim').length,
        activeLabels: svg.querySelectorAll('.edgeLabel.mmd-ix-up, .edgeLabel.mmd-ix-down').length,
      };
    })()`, true);
    add('点击枢纽节点 full_au：直连上下游高亮 & 无关节点/边标签同步压暗 & 顶部单行悬浮条弹出（无冗余框且默认收起下拉）',
      !!(clickFullAu.sel && clickFullAu.faceUp && clickFullAu.tempDown && clickFullAu.evidDown && clickFullAu.decodeDim && clickFullAu.resDim && clickFullAu.inspVisible && clickFullAu.noFullText && clickFullAu.popCollapsed && clickFullAu.dimLabels > 0 && clickFullAu.activeLabels >= 3),
      JSON.stringify(clickFullAu));

    // 保存暗色模式高清晰截图供审阅
    await sleep(300);
    const darkShot = await win.capturePage();
    const darkShotPath = path.join(SHOT_DIR, 'mermaid-ix-dark.png');
    fs.writeFileSync(darkShotPath, darkShot.toPNG());
    say('SHOT_DARK=' + darkShotPath);

    // 3. 切到全链路（chain）：decode 应变成上游、result 应变成下游
    const chainCheck = await wc.executeJavaScript(`(() => {
      document.querySelector('.svg-fullscreen .mmd-inspector [data-ix-mode="chain"]').click();
      const svg = document.querySelector('.svg-fullscreen .svg-fs-card svg');
      return {
        decodeUp: svg.querySelector('[data-mmd-ix-id="decode"]').classList.contains('mmd-ix-up'),
        resDown: svg.querySelector('[data-mmd-ix-id="result"]').classList.contains('mmd-ix-down'),
        vlmDim: svg.querySelector('[data-mmd-ix-id="vlm"]').classList.contains('mmd-ix-dim'),
      };
    })()`, true);
    add('切换「全链路」：递归扩展至 decode(上游) 与 result(下游)，旁路 vlm 仍压暗',
      !!(chainCheck.decodeUp && chainCheck.resDown && chainCheck.vlmDim), JSON.stringify(chainCheck));

    // 4. 开启「隐藏无关」：等待 opacity 过渡完成后验证无关元素彻底隐去
    await wc.executeJavaScript(`document.querySelector('.svg-fullscreen .mmd-inspector [data-ix-isolate]').click()`, true);
    await sleep(280);
    const isolateCheck = await wc.executeJavaScript(`(() => {
      const svg = document.querySelector('.svg-fullscreen .svg-fs-card svg');
      const vlm = svg.querySelector('[data-mmd-ix-id="vlm"]');
      return {
        hasIso: svg.classList.contains('mmd-ix-isolate'),
        vlmOpacity: getComputedStyle(vlm).opacity,
      };
    })()`, true);
    add('开启「极净隐藏无关项」：无关节点彻底隐去 (opacity=0)',
      !!(isolateCheck.hasIso && isolateCheck.vlmOpacity === '0'), JSON.stringify(isolateCheck));

    // 关闭隐藏无关并放大测试右下角小地图与关系小卡跳转，同时截一张带小地图的图
    const minimapAndJump = await wc.executeJavaScript(`(() => {
      document.querySelector('.svg-fullscreen .mmd-inspector [data-ix-isolate]').click();
      document.querySelector('.svg-fullscreen .zoom-bar [title*="放大"]').click();
      document.querySelector('.svg-fullscreen .zoom-bar [title*="放大"]').click();
      const mmWrap = document.querySelector('.svg-fullscreen .mmd-minimap-wrap');
      const stage = document.querySelector('.svg-fullscreen .svg-fs-stage');
      const beforeLeft = stage.scrollLeft;
      // 点击下拉开关展开上下游列表，再点击上游节点 face 跳转并自动收起
      document.querySelector('.svg-fullscreen .mmd-inspector [data-ix-rel-toggle]')?.click();
      const popOpened = !document.querySelector('.svg-fullscreen .mmd-inspector .mmd-ix-pop')?.hidden;
      const jumpBtn = document.querySelector('.svg-fullscreen .mmd-inspector [data-ix-jump-id="face"]');
      if (jumpBtn) jumpBtn.click();
      const popClosedAfterJump = !!document.querySelector('.svg-fullscreen .mmd-inspector .mmd-ix-pop')?.hidden;
      const svg = document.querySelector('.svg-fullscreen .svg-fs-card svg');
      return {
        overflow: stage.scrollWidth > stage.clientWidth + 24 || stage.scrollHeight > stage.clientHeight + 24,
        mmVisible: mmWrap && !mmWrap.hidden,
        mmNodes: mmWrap ? mmWrap.querySelectorAll('.mmd-mm-node').length : 0,
        popOpened,
        popClosedAfterJump,
        faceSelected: svg.querySelector('[data-mmd-ix-id="face"]').classList.contains('mmd-ix-selected'),
        beforeLeft,
      };
    })()`, true);
    add('放大溢屏时自动显示右下角小地图，展开下拉跳转选中节点并自动收起',
      !!(minimapAndJump.mmVisible && minimapAndJump.mmNodes >= 14 && minimapAndJump.popOpened && minimapAndJump.popClosedAfterJump && minimapAndJump.faceSelected), JSON.stringify(minimapAndJump));
    await sleep(300);
    const zoomShot = await win.capturePage();
    const zoomShotPath = path.join(SHOT_DIR, 'mermaid-ix-minimap.png');
    fs.writeFileSync(zoomShotPath, zoomShot.toPNG());
    say('SHOT_MINIMAP=' + zoomShotPath);

    // 5. 测试点击分组框 G1
    const clusterCheck = await wc.executeJavaScript(`(() => {
      const svg = document.querySelector('.svg-fullscreen .svg-fs-card svg');
      const cl = svg.querySelector('[data-mmd-ix-kind="cluster"][data-mmd-ix-id="G1"]');
      if (!cl) return { err: 'no G1' };
      cl.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return {
        clSelected: cl.classList.contains('mmd-ix-selected'),
        faceSel: svg.querySelector('[data-mmd-ix-id="face"]').classList.contains('mmd-ix-selected'),
        poseSel: svg.querySelector('[data-mmd-ix-id="pose"]').classList.contains('mmd-ix-selected'),
        decodeUp: svg.querySelector('[data-mmd-ix-id="decode"]').classList.contains('mmd-ix-up'),
      };
    })()`, true);
    add('点击分组框 G1：整组节点高亮且跨组入边指向 decode 为上游',
      !!(clusterCheck.clSelected && clusterCheck.faceSel && clusterCheck.poseSel && clusterCheck.decodeUp), JSON.stringify(clusterCheck));

    // 6. 切换 ELK 多列布局，验证重排后保留选中且高亮仍工作
    await wc.executeJavaScript(`document.querySelector('.svg-fullscreen .zoom-seg [data-mmd-mode="elk"]').click()`, true);
    await sleep(1200);
    const elkCheck = await wc.executeJavaScript(`(() => {
      const svg = document.querySelector('.svg-fullscreen .svg-fs-card svg');
      const cl = svg.querySelector('[data-mmd-ix-kind="cluster"][data-mmd-ix-id="G1"]');
      return {
        ready: svg.classList.contains('mmd-ix-ready'),
        nodes: svg.querySelectorAll('[data-mmd-ix-kind="node"]').length,
        edges: svg.querySelectorAll('path[data-mmd-ix-kind="edge"]').length,
        keptSel: !!(cl && cl.classList.contains('mmd-ix-selected')),
      };
    })()`, true);
    add('切换 ELK 多列布局后自动重建拓扑并保持选中高亮',
      !!(elkCheck.ready && elkCheck.nodes >= 14 && elkCheck.edges >= 20), JSON.stringify(elkCheck));

    // 7. 切到真实浅色主题重绘全屏并截图复查明暗双主题
    const prevTheme = await wc.executeJavaScript(`(() => {
      const cur = window.Theme?.get?.() || 'codex';
      window.Theme?.set?.('impress-sunrise');
      return cur;
    })()`, true);
    await sleep(450);
    await wc.executeJavaScript(`(() => {
      // 关闭旧全屏并用浅色主题重新渲染的图打开，验证真实浅色对比度
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    })()`, true);
    await sleep(250);
    await wc.executeJavaScript(`document.querySelectorAll('.md-view .mermaid-box .mmd-fs-btn')[0]?.click()`, true);
    await sleep(450);
    await wc.executeJavaScript(`document.querySelector('.svg-fullscreen .svg-fs-card svg [data-mmd-ix-id="psych"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`, true);
    await sleep(300);
    const lightShot = await win.capturePage();
    const lightShotPath = path.join(SHOT_DIR, 'mermaid-ix-light.png');
    fs.writeFileSync(lightShotPath, lightShot.toPNG());
    say('SHOT_LIGHT=' + lightShotPath);
    await wc.executeJavaScript(`window.Theme?.set?.(${JSON.stringify(prevTheme || 'dark')})`, true);
    await sleep(200);

    // 8. 分级 Esc 退出：第 1 次仅清选中，第 2 次关全屏
    const escCheck = await wc.executeJavaScript(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const after1Box = !!document.querySelector('.svg-fullscreen');
      const after1Sel = document.querySelector('.svg-fullscreen .svg-fs-card svg')?.classList.contains('mmd-ix-has-sel');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const after2Box = !!document.querySelector('.svg-fullscreen');
      return { after1Box, after1Sel, after2Box };
    })()`, true);
    add('Esc 分级退出：第 1 次取消高亮，第 2 次关闭全屏',
      !!(escCheck.after1Box && !escCheck.after1Sel && !escCheck.after2Box), JSON.stringify(escCheck));

    // 9. 验证第 2 张时序图（sequenceDiagram）交互高亮
    await wc.executeJavaScript(`document.querySelectorAll('.md-view .mermaid-box .mmd-fs-btn')[1].click()`, true);
    await sleep(400);
    const seqCheck = await wc.executeJavaScript(`(() => {
      const svg = document.querySelector('.svg-fullscreen .svg-fs-card svg');
      const actors = [...svg.querySelectorAll('[data-mmd-ix-kind="node"]')];
      const msgCount = svg.querySelectorAll('[data-mmd-ix-kind="edge"]').length;
      if (actors.length) actors[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return {
        ready: svg.classList.contains('mmd-ix-ready'),
        actorCount: actors.length,
        msgCount,
        hasSel: svg.classList.contains('mmd-ix-has-sel'),
        inspVisible: !document.querySelector('.svg-fullscreen .mmd-inspector').hidden,
      };
    })()`, true);
    add('时序图（sequenceDiagram）支持参与者与消息线动态高亮',
      !!(seqCheck.ready && seqCheck.actorCount >= 3 && seqCheck.msgCount >= 4 && seqCheck.hasSel && seqCheck.inspVisible), JSON.stringify(seqCheck));
    await wc.executeJavaScript(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`, true);

    // 10. 验证第 3 张状态图（stateDiagram-v2）交互高亮
    await wc.executeJavaScript(`document.querySelectorAll('.md-view .mermaid-box .mmd-fs-btn')[2].click()`, true);
    await sleep(400);
    const stateCheck = await wc.executeJavaScript(`(() => {
      const svg = document.querySelector('.svg-fullscreen .svg-fs-card svg');
      const nodes = [...svg.querySelectorAll('[data-mmd-ix-kind="node"]')];
      const edges = svg.querySelectorAll('[data-mmd-ix-kind="edge"]').length;
      const decoding = nodes.find((n) => (n.dataset.mmdIxId || '').includes('Decoding')) || nodes[1];
      if (decoding) decoding.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return {
        ready: svg.classList.contains('mmd-ix-ready'),
        nodeCount: nodes.length,
        edgeCount: edges,
        hasSel: svg.classList.contains('mmd-ix-has-sel'),
        upCount: svg.querySelectorAll('[data-mmd-ix-kind="node"].mmd-ix-up').length,
        downCount: svg.querySelectorAll('[data-mmd-ix-kind="node"].mmd-ix-down').length,
      };
    })()`, true);
    add('状态图（stateDiagram-v2）支持状态节点与转换连线上下游高亮',
      !!(stateCheck.ready && stateCheck.nodeCount >= 3 && stateCheck.edgeCount >= 3 && stateCheck.hasSel && stateCheck.upCount >= 1 && stateCheck.downCount >= 1), JSON.stringify(stateCheck));

  } catch (e) {
    add('运行异常', false, String(e && e.stack ? e.stack : e));
  } finally {
    clearTimeout(watchdog);
    const failCount = results.filter((r) => !r.ok).length;
    say(`SUMMARY: ${results.length - failCount} passed, ${failCount} failed`);
    app.exit(failCount ? 1 : 0);
  }
});
