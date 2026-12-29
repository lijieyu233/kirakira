// tests/mermaid-interactive.test.js —— Mermaid 全屏动态交互模块单元测试与 jsdom 集成测试
// 运行：node tests/mermaid-interactive.test.js
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');

const ROOT = path.join(__dirname, '..');
let passed = 0;
let failed = 0;

function ok(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok', name);
  } catch (e) {
    failed++;
    console.log('  FAIL', name, '->', e && e.stack ? e.stack : e);
  }
}

function createDomEnv() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/',
    runScripts: 'dangerously',
  });
  const w = dom.window;
  w.ResizeObserver = class { observe() {} disconnect() {} };
  w.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  w.eval(fs.readFileSync(path.join(ROOT, 'renderer', 'plugin-loader.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(ROOT, 'renderer', 'mermaid-interactive.js'), 'utf8'));
  return dom;
}

const dom = createDomEnv();
const Ix = dom.window.MI.MermaidInteractive;
const MI = dom.window.MI;

console.log('[mermaid-interactive.test.js]');

ok('detectDiagramKind 准确识别 flowchart / state / class / er / sequence / other', () => {
  assert.equal(Ix.detectDiagramKind('flowchart LR\n  A --> B'), 'flowchart');
  assert.equal(Ix.detectDiagramKind('---\ntitle: demo\n---\n%%{init:{}}%%\ngraph TD\n  A-->B'), 'flowchart');
  assert.equal(Ix.detectDiagramKind('stateDiagram-v2\n  Idle --> Active'), 'state');
  assert.equal(Ix.detectDiagramKind('classDiagram\n  Animal <|-- Duck'), 'class');
  assert.equal(Ix.detectDiagramKind('erDiagram\n  USER ||--o{ ORDER : places'), 'er');
  assert.equal(Ix.detectDiagramKind('sequenceDiagram\n  Alice->>Bob: Hi'), 'sequence');
  assert.equal(Ix.detectDiagramKind('pie title 分布\n  "A": 50'), 'other');
});

ok('parseSubgraphMembership 支持嵌套子图、中文引号、带连接线声明', () => {
  const code = `
flowchart LR
  subgraph stage1["① 直接数据层"]
    face_landmark[FaceLandmark] --> head_pose["3D 头姿"]
    micro_expr["微表情"]
  end
  subgraph stage2["② 融合输出"]
    subgraph inner_box [内部子框]
      psych_signals["心理信号"]
    end
    final_res[视觉分析结果]
  end
  head_pose -->|姿态| psych_signals
  `;
  const res = Ix.parseSubgraphMembership(code);
  assert.equal(res.clusterLabels.get('stage1'), '① 直接数据层');
  assert.equal(res.clusterLabels.get('inner_box'), '内部子框');
  assert.equal(res.clusterParents.get('inner_box'), 'stage2');
  assert.ok(res.clusterToNodes.get('stage1').has('face_landmark'));
  assert.ok(res.clusterToNodes.get('stage1').has('head_pose'));
  assert.ok(res.clusterToNodes.get('stage1').has('micro_expr'));
  assert.ok(res.clusterToNodes.get('inner_box').has('psych_signals'));
  assert.ok(res.clusterToNodes.get('stage2').has('psych_signals'));
  assert.deepEqual([...res.nodeToClusters.get('psych_signals')], ['inner_box', 'stage2']);
});

ok('resolveEdgeEndpointsFromId 正确拆分含下划线/连字符的节点 ID 及 LS/LE class', () => {
  const known = new Set(['face_landmark', 'psych_signals', 'node-a', 'node_b_1']);
  assert.deepEqual(
    { ...Ix.resolveEdgeEndpointsFromId('L_face_landmark_psych_signals_0', known) },
    { from: 'face_landmark', to: 'psych_signals' }
  );
  assert.deepEqual(
    { ...Ix.resolveEdgeEndpointsFromId('L-node-a-node_b_1-3', known) },
    { from: 'node-a', to: 'node_b_1' }
  );
  assert.deepEqual(
    { ...Ix.resolveEdgeEndpointsFromId('edge_unknown', known, ['flowchart-link', 'LS-face_landmark', 'LE-node_b_1']) },
    { from: 'face_landmark', to: 'node_b_1' }
  );
});

ok('computeHighlightGraph 准确计算 direct / chain / upstream / downstream 与环路 both', () => {
  const nodes = new Map([
    ['A', { id: 'A', label: '输入A', clusters: ['g1'] }],
    ['B', { id: 'B', label: '处理B', clusters: ['g1'] }],
    ['C', { id: 'C', label: '汇总C', clusters: ['g2'] }],
    ['D', { id: 'D', label: '输出D', clusters: ['g2'] }],
    ['X', { id: 'X', label: '无关X', clusters: [] }],
  ]);
  const clusters = new Map([
    ['g1', { id: 'g1', label: '前端组', nodeIds: new Set(['A', 'B']) }],
    ['g2', { id: 'g2', label: '后端组', nodeIds: new Set(['C', 'D']) }],
  ]);
  const edges = [
    { id: 'e1', from: 'A', to: 'B', label: 'e1特征' },
    { id: 'e2', from: 'B', to: 'C', label: 'e2信号' },
    { id: 'e3', from: 'C', to: 'D', label: 'e3结果' },
    { id: 'e4', from: 'D', to: 'B', label: 'e4反馈' }, // 形成 B->C->D->B 环路
  ];
  const adjOut = new Map([['A', [edges[0]]], ['B', [edges[1]]], ['C', [edges[2]]], ['D', [edges[3]]], ['X', []]]);
  const adjIn = new Map([['A', []], ['B', [edges[0], edges[3]]], ['C', [edges[1]]], ['D', [edges[2]]], ['X', []]]);
  const graph = { nodes, clusters, edges, adjOut, adjIn };

  // 1) 直连模式选中 C：上游 B，下游 D
  const d = Ix.computeHighlightGraph(graph, { kind: 'node', id: 'C' }, 'direct');
  assert.ok(d.selectedNodes.has('C'));
  assert.ok(d.upstreamNodes.has('B') && !d.upstreamNodes.has('A'));
  assert.ok(d.downstreamNodes.has('D'));
  assert.equal(d.activeEdges.get('e2'), 'up');
  assert.equal(d.activeEdges.get('e3'), 'down');
  assert.equal(d.activeEdges.has('e1'), false);

  // 2) 全链路模式选中 C：A 为纯上游，B 和 D 既在环路上下游又在下游 -> both
  const ch = Ix.computeHighlightGraph(graph, { kind: 'node', id: 'C' }, 'chain');
  assert.ok(ch.upstreamNodes.has('A'));
  assert.ok(ch.bothNodes.has('B'));
  assert.ok(ch.bothNodes.has('D'));
  assert.equal(ch.activeEdges.get('e1'), 'up');
  assert.equal(ch.activeEdges.get('e2'), 'both');
  assert.equal(ch.activeEdges.get('e3'), 'both');
  assert.equal(ch.activeEdges.get('e4'), 'both');

  // 3) 仅上游选中 C：A、B、D（D 经 e4 反馈给 B）
  const upOnly = Ix.computeHighlightGraph(graph, { kind: 'node', id: 'C' }, 'upstream');
  assert.ok(upOnly.upstreamNodes.has('A'));
  assert.ok(upOnly.upstreamNodes.has('B'));
  assert.equal(upOnly.downstreamNodes.size, 0);

  // 4) 仅下游选中 C：D、B（无 A）
  const downOnly = Ix.computeHighlightGraph(graph, { kind: 'node', id: 'C' }, 'downstream');
  assert.ok(downOnly.downstreamNodes.has('D'));
  assert.ok(downOnly.downstreamNodes.has('B'));
  assert.ok(!downOnly.upstreamNodes.has('A') && !downOnly.downstreamNodes.has('A'));

  // 5) 选中分组 g1：组内 A、B 为 selected，e1 为 sel，e2 为 down，e4 为 up
  const clRes = Ix.computeHighlightGraph(graph, { kind: 'cluster', id: 'g1' }, 'direct');
  assert.ok(clRes.selectedNodes.has('A') && clRes.selectedNodes.has('B'));
  assert.equal(clRes.activeEdges.get('e1'), 'sel');
  assert.equal(clRes.activeEdges.get('e2'), 'down');
  assert.equal(clRes.activeEdges.get('e4'), 'up');
});

ok('jsdom 全屏交互挂载：点击节点高亮、极净隐藏、关系小卡跳转、分级 Esc 退出与布局切换保留选中', () => {
  const doc = dom.window.document;
  doc.body.innerHTML = '';
  const code = `flowchart LR
  subgraph g1["输入层"]
    A["解码帧"]
  end
  subgraph g2["聚合层"]
    B["特征提取"]
    C["最终结果"]
  end
  A -->|原始帧| B
  B -->|特征向量| C
  D["独立旁路"]`;

  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 600 300');
  svg.innerHTML = `
    <defs><marker id="mk-end"><path d="M0 0 L10 5 L0 10 z"/></marker></defs>
    <g class="clusters">
      <g class="cluster" id="g1"><rect x="10" y="10" width="160" height="120"/><g class="cluster-label"><text>输入层</text></g></g>
      <g class="cluster" id="g2"><rect x="200" y="10" width="320" height="120"/><g class="cluster-label"><text>聚合层</text></g></g>
    </g>
    <g class="edgePaths">
      <path id="L_A_B_0" class="flowchart-link" d="M 140 70 L 220 70" marker-end="url(#mk-end)"/>
      <path id="L_B_C_0" class="flowchart-link" d="M 330 70 L 410 70" marker-end="url(#mk-end)"/>
    </g>
    <g class="edgeLabels">
      <g class="edgeLabel"><g class="label" data-id="L_A_B_0"><text>原始帧</text></g></g>
      <g class="edgeLabel"><g class="label" data-id="L_B_C_0"><text>特征向量</text></g></g>
    </g>
    <g class="nodes">
      <g class="node" id="flowchart-A-0" data-id="A" transform="translate(80,70)"><rect x="-40" y="-20" width="80" height="40"/><text>解码帧</text></g>
      <g class="node" id="flowchart-B-1" data-id="B" transform="translate(270,70)"><rect x="-40" y="-20" width="80" height="40"/><text>特征提取</text></g>
      <g class="node" id="flowchart-C-2" data-id="C" transform="translate(460,70)"><rect x="-40" y="-20" width="80" height="40"/><text>最终结果</text></g>
      <g class="node" id="flowchart-D-3" data-id="D" transform="translate(100,220)"><rect x="-40" y="-20" width="80" height="40"/><text>独立旁路</text></g>
    </g>
  `;

  MI.showSvgFullscreen(svg, { code });
  const fsBox = doc.querySelector('.svg-fullscreen');
  assert.ok(fsBox, '全屏容器已挂载');
  const fsSvg = fsBox.querySelector('.svg-fs-card svg');
  assert.ok(fsSvg.classList.contains('mmd-ix-ready'), '交互类已启用');

  // 点击节点 B
  const nodeB = fsSvg.querySelector('[data-mmd-ix-id="B"]');
  nodeB.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));

  assert.ok(nodeB.classList.contains('mmd-ix-selected'), 'B 被选中');
  assert.ok(fsSvg.querySelector('[data-mmd-ix-id="A"]').classList.contains('mmd-ix-up'), 'A 高亮为上游');
  assert.ok(fsSvg.querySelector('[data-mmd-ix-id="C"]').classList.contains('mmd-ix-down'), 'C 高亮为下游');
  assert.ok(fsSvg.querySelector('[data-mmd-ix-id="D"]').classList.contains('mmd-ix-dim'), '无关节点 D 被压暗');
  assert.ok(fsSvg.querySelector('path[data-mmd-ix-id="L_A_B_0"]').classList.contains('mmd-ix-up'), '入边高亮为上游');
  assert.ok(fsSvg.querySelector('path[data-mmd-ix-id="L_B_C_0"]').classList.contains('mmd-ix-down'), '出边高亮为下游');

  const inspector = fsBox.querySelector('.mmd-inspector');
  assert.equal(inspector.hidden, false, '顶部单行浮条出现');
  assert.equal(inspector.querySelector('.mmd-ix-fulltext'), null, '已移除冗余完整文案框');
  assert.equal(inspector.querySelector('.mmd-ix-pop').hidden, true, '上下游下拉默认收起');

  // 点击展开上下游下拉并检查边标签
  inspector.querySelector('[data-ix-rel-toggle]').click();
  const pop = inspector.querySelector('.mmd-ix-pop');
  assert.equal(pop.hidden, false, '点击后展开上下游跳转下拉');
  assert.ok(pop.textContent.includes('原始帧'), '下拉显示上游边标签');
  assert.ok(pop.textContent.includes('特征向量'), '下拉显示下游边标签');

  // 切换极净隐藏无关项
  inspector.querySelector('[data-ix-isolate]').click();
  assert.ok(fsSvg.classList.contains('mmd-ix-isolate'), '极净隐藏态已开启');

  // 点击下拉中的上游节点 A 进行跳转选中，并自动收起下拉
  inspector.querySelector('[data-ix-jump-id="A"]').click();
  assert.ok(fsSvg.querySelector('[data-mmd-ix-id="A"]').classList.contains('mmd-ix-selected'), '点击下拉跳转到 A');
  assert.equal(inspector.querySelector('.mmd-ix-pop').hidden, true, '跳转后下拉自动收起');
  assert.ok(fsSvg.querySelector('[data-mmd-ix-id="B"]').classList.contains('mmd-ix-down'), 'B 变为 A 的下游');
  assert.ok(fsSvg.querySelector('[data-mmd-ix-id="C"]').classList.contains('mmd-ix-dim'), '直连模式下 2 跳 C 被压暗');

  // 切到全链路（快捷键 2）
  dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: '2', bubbles: true }));
  assert.ok(fsSvg.querySelector('[data-mmd-ix-id="C"]').classList.contains('mmd-ix-down'), '全链路下 2 跳 C 恢复下游高亮');

  // 第 1 次 Esc：清除选中但不关闭全屏
  dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.ok(doc.querySelector('.svg-fullscreen'), '第 1 次 Esc 保留全屏');
  assert.equal(inspector.hidden, true, '第 1 次 Esc 隐藏关系小卡');
  assert.ok(!fsSvg.classList.contains('mmd-ix-has-sel'), '选中高亮已清空');

  // 第 2 次 Esc：关闭全屏
  dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(doc.querySelector('.svg-fullscreen'), null, '第 2 次 Esc 关闭全屏');
});

ok('样式表：全屏浮层与 Mermaid 悬浮控制条声明 -webkit-app-region: no-drag，避免被无边框标题栏拖拽区吞掉焦点', () => {
  const css = fs.readFileSync(path.join(ROOT, 'renderer', 'styles.css'), 'utf8');
  const hasNoDrag = (block) => /-webkit-app-region\s*:\s*no-drag\s*;/.test(block);
  const rules = [
    ['.md-table-fullscreen', /^\.md-table-fullscreen\s*\{([^}]*)\}/m],
    ['.img-lightbox, .svg-fullscreen', /^\.img-lightbox\s*,\s*\.svg-fullscreen\s*\{([^}]*)\}/m],
    ['.mmd-inspector', /^\.mmd-inspector\s*\{([^}]*)\}/m],
    ['.mmd-ix-bar', /^\.mmd-ix-bar\s*\{([^}]*)\}/m],
    ['.mmd-ix-mode-btn 组', /^\.mmd-ix-mode-btn[\s\S]*?\{([^}]*)\}/m],
  ];
  for (const [name, re] of rules) {
    const m = re.exec(css);
    assert.ok(m, `未找到 ${name} 规则块`);
    assert.ok(hasNoDrag(m[1]), `${name} 规则块缺少 -webkit-app-region: no-drag`);
  }
});

ok('jsdom 全屏交互：.mmd-inspector 拦截 mousedown 与 pointerdown 不冒泡到 .svg-fs-stage', () => {
  const doc = dom.window.document;
  doc.body.innerHTML = '';
  const code = `flowchart LR
  A["甲"] -->|边| B["乙"]`;
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 400 200');
  svg.innerHTML = `
    <g class="edgePaths"><path id="L_A_B_0" class="flowchart-link" d="M 120 100 L 240 100"/></g>
    <g class="edgeLabels"><g class="edgeLabel"><g class="label" data-id="L_A_B_0"><text>边</text></g></g></g>
    <g class="nodes">
      <g class="node" id="flowchart-A-0" data-id="A" transform="translate(80,100)"><rect x="-40" y="-20" width="80" height="40"/><text>甲</text></g>
      <g class="node" id="flowchart-B-1" data-id="B" transform="translate(280,100)"><rect x="-40" y="-20" width="80" height="40"/><text>乙</text></g>
    </g>
  `;
  MI.showSvgFullscreen(svg, { code });
  const fsBox = doc.querySelector('.svg-fullscreen');
  const stage = fsBox.querySelector('.svg-fs-stage');
  const fsSvg = fsBox.querySelector('.svg-fs-card svg');
  fsSvg.querySelector('[data-mmd-ix-id="A"]').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));

  const inspector = fsBox.querySelector('.mmd-inspector');
  assert.equal(inspector.hidden, false, '选中后悬浮条出现');
  let bubbled = 0;
  const onBubble = () => { bubbled++; };
  stage.addEventListener('mousedown', onBubble);
  stage.addEventListener('pointerdown', onBubble);
  inspector.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  inspector.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true, cancelable: true }));
  const clearBtn = inspector.querySelector('[data-ix-clear]');
  clearBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  clearBtn.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true, cancelable: true }));
  assert.equal(bubbled, 0, 'mousedown/pointerdown 不应冒泡到 .svg-fs-stage');

  // 收尾：第 1 次 Esc 清选中，第 2 次 Esc 关闭全屏
  dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(doc.querySelector('.svg-fullscreen'), null, '测试收尾已关闭全屏');
});

ok('jsdom 全屏交互：清选中后快速再次点击 stage 不误退全屏，Escape 仍立即关闭', () => {
  const doc = dom.window.document;
  doc.body.innerHTML = '';
  const code = `flowchart LR
  A["甲"] -->|边| B["乙"]`;
  const makeSvg = () => {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 400 200');
    svg.innerHTML = `
      <g class="edgePaths"><path id="L_A_B_0" class="flowchart-link" d="M 120 100 L 240 100"/></g>
      <g class="edgeLabels"><g class="edgeLabel"><g class="label" data-id="L_A_B_0"><text>边</text></g></g></g>
      <g class="nodes">
        <g class="node" id="flowchart-A-0" data-id="A" transform="translate(80,100)"><rect x="-40" y="-20" width="80" height="40"/><text>甲</text></g>
        <g class="node" id="flowchart-B-1" data-id="B" transform="translate(280,100)"><rect x="-40" y="-20" width="80" height="40"/><text>乙</text></g>
      </g>
    `;
    return svg;
  };

  // 场景一：选中节点后连续两次快速点击 stage 空白
  MI.showSvgFullscreen(makeSvg(), { code });
  const fsBox = doc.querySelector('.svg-fullscreen');
  const stage = fsBox.querySelector('.svg-fs-stage');
  const fsSvg = fsBox.querySelector('.svg-fs-card svg');
  fsSvg.querySelector('[data-mmd-ix-id="A"]').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const inspector = fsBox.querySelector('.mmd-inspector');
  assert.equal(inspector.hidden, false, '选中后悬浮条出现');

  stage.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.ok(!fsSvg.classList.contains('mmd-ix-has-sel'), '第 1 下清除了选中');
  assert.equal(inspector.hidden, true, '第 1 下隐藏顶栏');
  assert.ok(doc.querySelector('.svg-fullscreen'), '第 1 下保留全屏');

  stage.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.ok(doc.querySelector('.svg-fullscreen'), '快速连点第 2 下不误退全屏');

  dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(doc.querySelector('.svg-fullscreen'), null, 'Escape 立即关闭全屏');

  // 场景二：点击顶栏清除选中按钮 × 后立即点击 stage 空白
  MI.showSvgFullscreen(makeSvg(), { code });
  const fsBox2 = doc.querySelector('.svg-fullscreen');
  const stage2 = fsBox2.querySelector('.svg-fs-stage');
  const fsSvg2 = fsBox2.querySelector('.svg-fs-card svg');
  fsSvg2.querySelector('[data-mmd-ix-id="A"]').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const inspector2 = fsBox2.querySelector('.mmd-inspector');
  inspector2.querySelector('[data-ix-clear]').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.ok(!fsSvg2.classList.contains('mmd-ix-has-sel'), '顶栏 × 清除了选中');
  stage2.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.ok(doc.querySelector('.svg-fullscreen'), '顶栏 × 后立即点击 stage 不误退全屏');

  dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(doc.querySelector('.svg-fullscreen'), null, '收尾 Escape 立即关闭全屏');
});

ok('attachMermaidFullscreen：外部选区与宽图偏移不阻断点击放大，滚动条与图内选区正常避让', () => {
  const doc = dom.window.document;
  doc.body.innerHTML = '';
  const code = 'flowchart LR\n  A[甲] --> B[乙]';
  const makeCard = () => {
    const outerText = doc.createElement('p');
    outerText.textContent = '正文被选中';
    doc.body.appendChild(outerText);
    const card = doc.createElement('div');
    card.className = 'cm-md-mermaid-card';
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 1200 300');
    const txt = doc.createElementNS('http://www.w3.org/2000/svg', 'text');
    txt.textContent = '节点文字';
    svg.appendChild(txt);
    card.appendChild(svg);
    doc.body.appendChild(card);
    Object.defineProperty(card, 'clientWidth', { value: 600, configurable: true });
    Object.defineProperty(card, 'clientHeight', { value: 300, configurable: true });
    card.getBoundingClientRect = () => ({ left: 100, top: 100, right: 712, bottom: 412, width: 612, height: 312 });
    MI.attachMermaidFullscreen(card, svg, { code });
    return { outerText, card, svg, txt };
  };
  const closeFs = () => {
    const fs = doc.querySelector('.svg-fullscreen');
    if (fs) dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  };
  const origGetSel = dom.window.getSelection;
  try {
    // 1. 文档外部正文存在残留选区 → 点击卡片仍正常打开全屏
    const s1 = makeCard();
    dom.window.getSelection = () => ({
      type: 'Range',
      anchorNode: s1.outerText.firstChild,
      focusNode: s1.outerText.firstChild,
      toString: () => '正文被选中',
    });
    s1.svg.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300, clientY: 200 }));
    s1.svg.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: 300, clientY: 200 }));
    assert.ok(doc.querySelector('.svg-fullscreen'), '外部正文残留选区时点击 Mermaid 应正常打开全屏');
    closeFs();

    // 2. 宽图场景：视口内点击但 SVG offsetX > container.clientWidth → 正常打开全屏
    dom.window.getSelection = () => ({ type: 'None', toString: () => '' });
    const s2 = makeCard();
    const wideEv = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: 450, clientY: 200 });
    Object.defineProperty(wideEv, 'offsetX', { value: 950 });
    Object.defineProperty(wideEv, 'offsetY', { value: 100 });
    s2.svg.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 450, clientY: 200 }));
    s2.svg.dispatchEvent(wideEv);
    assert.ok(doc.querySelector('.svg-fullscreen'), '宽图向右滚动导致 offsetX 超 clientWidth 时应正常打开全屏');
    closeFs();

    // 3. 点击容器底部横向滚动条轨道（clientY - rect.top = 306 > clientHeight = 300）→ 忽略
    const s3 = makeCard();
    s3.card.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300, clientY: 406 }));
    s3.card.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: 300, clientY: 406 }));
    assert.equal(doc.querySelector('.svg-fullscreen'), null, '点击横向滚动条轨道不应误打开全屏');

    // 4. 选区位于当前 Mermaid 卡片内部 → 避让文字选择，不误打开全屏
    const s4 = makeCard();
    dom.window.getSelection = () => ({
      type: 'Range',
      anchorNode: s4.txt.firstChild,
      focusNode: s4.txt.firstChild,
      toString: () => '节点文字',
    });
    s4.svg.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300, clientY: 200 }));
    s4.svg.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: 300, clientY: 200 }));
    assert.equal(doc.querySelector('.svg-fullscreen'), null, '卡片内部存在文字选区时不应误打开全屏');
  } finally {
    dom.window.getSelection = origGetSel;
    closeFs();
  }
});

ok('时序图支持人形 actor / participant / database 全类型提取与点击高亮', () => {
  const doc = dom.window.document;
  doc.body.innerHTML = '';
  const code = `sequenceDiagram
  actor U as 家长/学生
  participant App as mh_mobile_app
  database DB as 数据库
  U->>App: 扫描二维码
  App->>DB: 保存设备`;

  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 600 400');
  svg.innerHTML = `
    <g>
      <line class="actor-line" name="U" data-id="U" x1="75" y1="65" x2="75" y2="320"/>
      <g class="actor-man actor-top" name="U" data-et="participant" data-type="actor" data-id="U">
        <circle cx="75" cy="15" r="15"/>
        <line x1="75" y1="30" x2="75" y2="50"/>
        <text class="actor actor-man" x="75" y="60">家长/学生</text>
      </g>
      <g class="actor-man actor-bottom" name="U">
        <circle cx="75" cy="340" r="15"/>
        <text class="actor actor-man" x="75" y="375">家长/学生</text>
      </g>
    </g>
    <g>
      <line class="actor-line" name="App" data-id="App" x1="275" y1="65" x2="275" y2="320"/>
      <g data-et="participant" data-type="participant" data-id="App">
        <rect class="actor actor-top" name="App" x="200" y="0" width="150" height="65"/>
        <text class="actor actor-box" x="275" y="35">mh_mobile_app</text>
      </g>
      <g>
        <rect class="actor actor-bottom" name="App" x="200" y="320" width="150" height="65"/>
        <text class="actor actor-box" x="275" y="355">mh_mobile_app</text>
      </g>
    </g>
    <g>
      <line class="actor-line" name="DB" data-id="DB" x1="475" y1="65" x2="475" y2="320"/>
      <g data-et="participant" data-type="database" data-id="DB">
        <g class="actor actor-top"><path d="M 450 10 L 500 10 L 500 50 L 450 50 Z"/></g>
        <text class="actor actor-box" x="475" y="60">数据库</text>
      </g>
      <g>
        <g class="actor actor-bottom"><path d="M 450 330 L 500 330 L 500 370 L 450 370 Z"/></g>
        <text class="actor actor-box" x="475" y="380">数据库</text>
      </g>
    </g>
    <text class="messageText" x="175" y="130">扫描二维码</text>
    <line class="messageLine0" x1="75" y1="140" x2="275" y2="140"/>
    <text class="messageText" x="375" y="210">保存设备</text>
    <line class="messageLine0" x1="275" y1="220" x2="475" y2="220"/>
  `;
  const box = doc.createElement('div');
  const stage = doc.createElement('div');
  const card = doc.createElement('div');
  card.appendChild(svg);
  stage.appendChild(card);
  box.appendChild(stage);
  doc.body.appendChild(box);

  // 为 jsdom 提供简易 getBBox
  const origGetBBox = dom.window.SVGElement.prototype.getBBox;
  dom.window.SVGElement.prototype.getBBox = function () {
    const tag = this.tagName?.toLowerCase();
    if (tag === 'line') {
      const x1 = parseFloat(this.getAttribute('x1')) || 0;
      const y1 = parseFloat(this.getAttribute('y1')) || 0;
      const x2 = parseFloat(this.getAttribute('x2')) || x1;
      const y2 = parseFloat(this.getAttribute('y2')) || y1;
      return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
    }
    if (tag === 'text') {
      const x = parseFloat(this.getAttribute('x')) || 0;
      const y = parseFloat(this.getAttribute('y')) || 0;
      return { x: x - 30, y: y - 10, width: 60, height: 16 };
    }
    if (tag === 'rect') {
      return {
        x: parseFloat(this.getAttribute('x')) || 0,
        y: parseFloat(this.getAttribute('y')) || 0,
        width: parseFloat(this.getAttribute('width')) || 100,
        height: parseFloat(this.getAttribute('height')) || 40,
      };
    }
    if (tag === 'circle') {
      const cx = parseFloat(this.getAttribute('cx')) || 0;
      const cy = parseFloat(this.getAttribute('cy')) || 0;
      const r = parseFloat(this.getAttribute('r')) || 15;
      return { x: cx - r, y: cy - r, width: r * 2, height: r * 2 };
    }
    return { x: 450, y: 10, width: 50, height: 40 };
  };

  try {
    const extracted = Ix.extractGraphFromSvg(svg, code, null);
    assert.equal(extracted.nodes.size, 3, '应提取全部 3 个参与者（actor / participant / database）');
    assert.ok(extracted.nodes.has('U') && extracted.nodes.has('App') && extracted.nodes.has('DB'));
    assert.equal(extracted.edges.length, 2, '应提取全部 2 条消息（含左侧 actor->participant）');
    const actorManTop = svg.querySelector('g.actor-man.actor-top');
    assert.equal(actorManTop.dataset.mmdIxKind, 'node');
    assert.equal(actorManTop.dataset.mmdIxId, 'U');
    const leftTxt = svg.querySelectorAll('text.messageText')[0];
    const rightTxt = svg.querySelectorAll('text.messageText')[1];
    assert.equal(leftTxt.dataset.mmdIxKind, 'edge');
    assert.equal(rightTxt.dataset.mmdIxKind, 'edge');

    const ctrl = Ix.attach({ box, stage, card, bar: doc.createElement('div'), zoomer: null, svg, code, palette: null });
    assert.ok(ctrl);
    // 点击人形 actor 顶部圆圈 → 选中 U
    actorManTop.querySelector('circle').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    assert.ok(actorManTop.classList.contains('mmd-ix-selected'), '点击人形 actor 应高亮选中');
    assert.ok(leftTxt.classList.contains('mmd-ix-down'), '关联的左侧消息文字应高亮为下游');

    // 点击左侧消息文字 → 选中该消息
    leftTxt.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    assert.ok(leftTxt.classList.contains('mmd-ix-selected'), '点击左侧消息文字应高亮选中');
    // 悬停右侧消息文字 → 挂 .mmd-ix-hover
    rightTxt.dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true }));
    assert.ok(rightTxt.classList.contains('mmd-ix-hover'), '悬停右侧消息文字应挂 .mmd-ix-hover');
    ctrl.destroy?.();
  } finally {
    if (origGetBBox) dom.window.SVGElement.prototype.getBBox = origGetBBox;
    else delete dom.window.SVGElement.prototype.getBBox;
  }
});

ok('CSS 回归：边 hover 选择器限定 path/line，messageText 悬停与选中显式 stroke: none !important', () => {
  for (const rel of ['renderer/styles.css', 'renderer/md-export.js']) {
    const css = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(
      /svg\.mmd-ix-ready\s+\[data-mmd-ix-kind="edge"\]\.mmd-ix-hover\b/.test(css),
      false,
      `${rel} 不应再出现未限定标签的 [data-mmd-ix-kind="edge"].mmd-ix-hover`
    );
    assert.match(
      css,
      /path\[data-mmd-ix-kind="edge"\]\.mmd-ix-hover,\s*[\r\n\s\S]{0,120}line\[data-mmd-ix-kind="edge"\]\.mmd-ix-hover/,
      `${rel} 应限定 hover 描边仅作用于 path/line`
    );
    assert.match(
      css,
      /text\.messageText\.mmd-ix-hover[\s\S]{0,220}stroke:\s*none\s*!important/,
      `${rel} 应显式设置 text.messageText.mmd-ix-hover stroke: none !important`
    );
    assert.match(
      css,
      /text\.messageText\.mmd-ix-selected[\s\S]{0,220}stroke:\s*none\s*!important/,
      `${rel} 应显式设置 text.messageText.mmd-ix-selected stroke: none !important`
    );
    assert.match(
      css,
      /text\.messageText\.mmd-ix-both[\s\S]{0,220}stroke:\s*none\s*!important/,
      `${rel} 应补齐 text.messageText.mmd-ix-both stroke: none !important`
    );
  }
});

ok('extractSubdiagramCode：嵌套子图/中文标签/链式边/& 并联/classDef 过滤/丢弃空子图与 linkStyle', () => {
  const code = `flowchart LR
  classDef used fill:#123,stroke:#456
  classDef unused fill:#999,stroke:#000
  subgraph g_in["一、采集（输入 -> 流）"]
    A["音频输入"]:::used --> X["无关采集"]
    B["视频输入"]
  end
  subgraph g_empty["二、无关空组"]
    Z1["无关1"] --> Z2["无关2"]
  end
  subgraph g_mid["三、融合引擎"]
    subgraph g_inner["子层"]
      C["核心仲裁"] --> D["输出报告"] --> E["存档"]
    end
  end
  A & B -. 特征送入 .-> C
  X -- 噪音 --> Z1
  class C,Z1 used
  style C stroke-width:2px
  style Z1 fill:#000
  linkStyle 0 stroke:#f00
  `;
  const keep = new Set(['A', 'B', 'C', 'D']);
  const activeEdgeKeys = new Set(['A\0C', 'B\0C', 'C\0D']);
  const sub = Ix.extractSubdiagramCode(code, keep, { activeEdgeKeys });
  assert.ok(sub.startsWith('flowchart LR'), '应保留原图头部声明');
  assert.ok(sub.includes('classDef used '), '应保留被引用 classDef');
  assert.equal(sub.includes('classDef unused'), false, '应丢弃未引用 classDef');
  assert.equal(sub.includes('linkStyle'), false, '应丢弃 linkStyle 避免索引错位');
  assert.equal(sub.includes('g_empty'), false, '应裁剪空子图');
  assert.equal(sub.includes('无关采集'), false, '应剔除无关节点 X');
  assert.equal(sub.includes('Z1'), false, '应剔除无关节点 Z1');
  assert.equal(sub.includes('存档'), false, '应剔除无关节点 E');
  assert.ok(sub.includes('A["音频输入"]:::used'), 'A 从被丢弃边拆出后仍应保留完整形状标签与内联 class');
  assert.ok(sub.includes('B["视频输入"]'), 'B 应保留完整形状标签');
  assert.ok(sub.includes('C["核心仲裁"] --> D["输出报告"]'), '链式边应仅保留活跃段 C --> D');
  assert.ok(sub.includes('A -. 特征送入 .-> C'), '虚线内联文本边应保留');
  assert.ok(sub.includes('B -. 特征送入 .-> C'), '& 并联边应拆解保留 B -> C');
  assert.ok(sub.includes('class C used'), 'class 列表应过滤掉无关节点 Z1');
  assert.ok(sub.includes('style C stroke-width:2px'), '应保留选中节点 style');
  assert.equal(sub.includes('style Z1'), false, '应剔除无关节点 style');
  // 校验非流程图返回空串
  assert.equal(Ix.extractSubdiagramCode('sequenceDiagram\n  A->>B: hi', new Set(['A', 'B'])), '');
});

(async () => {
  const doc = dom.window.document;
  doc.body.innerHTML = '';
  const code = `flowchart LR
  subgraph g1["输入层"]
    A["节点A"] --> B["节点B"]
  end
  subgraph g2["处理层"]
    B --> C["节点C"]
    C --> D["节点D"]
  end`;
  const buildSvg = (ids, tag) => {
    const el = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    el.setAttribute('data-tag', tag);
    el.setAttribute('viewBox', '0 0 600 200');
    const gN = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
    gN.setAttribute('class', 'nodes');
    ids.forEach((id, idx) => {
      const g = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', 'node');
      g.setAttribute('id', `flowchart-${id}-${idx}`);
      g.setAttribute('transform', `translate(${80 + idx * 140}, 80)`);
      const r = doc.createElementNS('http://www.w3.org/2000/svg', 'rect');
      r.setAttribute('x', '-40'); r.setAttribute('y', '-20'); r.setAttribute('width', '80'); r.setAttribute('height', '40');
      const t = doc.createElementNS('http://www.w3.org/2000/svg', 'text');
      t.textContent = `节点${id}`;
      g.append(r, t);
      gN.appendChild(g);
    });
    const gE = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
    gE.setAttribute('class', 'edgePaths');
    for (let i = 0; i < ids.length - 1; i++) {
      const p = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('class', `flowchart-link LS-${ids[i]} LE-${ids[i + 1]}`);
      p.setAttribute('id', `L_${ids[i]}_${ids[i + 1]}_${i}`);
      p.setAttribute('d', 'M 0 0 L 100 0');
      gE.appendChild(p);
    }
    el.append(gN, gE);
    return el;
  };
  const box = doc.createElement('div');
  const stage = doc.createElement('div');
  const card = doc.createElement('div');
  const bar = doc.createElement('div');
  const fullSvg = buildSvg(['A', 'B', 'C', 'D'], 'full');
  card.appendChild(fullSvg);
  stage.appendChild(card);
  box.append(stage, bar);
  doc.body.appendChild(box);

  let copied = '';
  const origCopy = MI.copyText;
  MI.copyText = async (txt) => { copied = txt; };
  const renderedCalls = [];
  const subChanges = [];
  const ctrl = Ix.attach({
    box, stage, card, bar,
    zoomer: { scale: 1, wasDragged: () => false, setElement() {}, focusClientRect() {} },
    svg: fullSvg,
    code,
    renderSubdiagram: async (subCode) => {
      renderedCalls.push(subCode);
      const keep = ['A', 'B', 'C', 'D'].filter((id) => subCode.includes(`节点${id}`));
      return { svg: buildSvg(keep, 'sub-' + renderedCalls.length), code: '%%rewritten%%\n' + subCode };
    },
    onSubViewChange: (info) => subChanges.push(info),
  });

  try {
    // 选中 B：直连应含 A, B, C（不含 D）
    ctrl.setSelection({ kind: 'node', id: 'B' });
    const relBtn = box.querySelector('[data-ix-sub-relayout]');
    assert.ok(relBtn, '流程图选中节点后应显示「精简重排」按钮');
    assert.equal(relBtn.textContent, '精简重排');

    relBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(ctrl.isSubView(), true);
    assert.equal(renderedCalls.length, 1);
    assert.ok(renderedCalls[0].includes('节点A') && renderedCalls[0].includes('节点B') && renderedCalls[0].includes('节点C'));
    assert.equal(renderedCalls[0].includes('节点D'), false, '直连模式下不应包含 D');
    assert.equal(card.querySelector('svg').getAttribute('data-tag'), 'sub-1');
    const isoInSub = box.querySelector('[data-ix-isolate]');
    const relInSub = box.querySelector('[data-ix-sub-relayout]');
    assert.ok(isoInSub && isoInSub.getAttribute('aria-pressed') === 'false', '固定槽位：隐藏无关保留且与精简重排互斥');
    assert.ok(relInSub && relInSub.classList.contains('active') && relInSub.getAttribute('aria-pressed') === 'true', '精简重排保持原槽位高亮');
    assert.equal(relInSub.textContent, '精简重排', '不改名不瞬移');
    const copyBtn = box.querySelector('[data-ix-copy-sub]');
    assert.ok(copyBtn, '重排态应在其右侧显示「复制代码」');

    // 复制代码
    copyBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(copied.startsWith('%%rewritten%%\nflowchart LR'), '应复制重排后的代码');
    assert.equal(box.querySelector('[data-ix-copy-sub]').textContent, '已复制');

    // 精简重排态下点空白处仅取消高亮，留在子图不踢回全图
    card.querySelector('svg').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    assert.equal(ctrl.isSubView(), true, '点子图空白不应踢回全图');
    assert.equal(ctrl.getSelection(), null, '点子图空白应取消高亮看纯净成品图');
    // 再次选中 B 并再点同一节点也只取消高亮
    ctrl.setSelection({ kind: 'node', id: 'B' });
    card.querySelector('#flowchart-B-1').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    assert.equal(ctrl.isSubView(), true, '再次点击已选节点不应踢回全图');
    assert.equal(ctrl.getSelection(), null);

    // 精简重排态下切「全链路」仍基于原锚点自动重新提取包含 D
    box.querySelector('[data-ix-mode="chain"]').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(renderedCalls.length, 2);
    assert.ok(renderedCalls[1].includes('节点D'), '全链路模式下应重新提取包含 D');
    assert.equal(card.querySelector('svg').getAttribute('data-tag'), 'sub-2');

    // 再点同一位置的「精简重排」按钮直接还原完整图（且未误开隐藏无关）
    box.querySelector('[data-ix-sub-relayout]').click();
    assert.equal(ctrl.isSubView(), false);
    assert.equal(card.querySelector('svg').getAttribute('data-tag'), 'full');
    assert.equal(box.querySelector('[data-ix-isolate]').getAttribute('aria-pressed'), 'false');

    // 精简重排态下直接点「隐藏无关」，一步退出重排并开启原位隐藏
    box.querySelector('[data-ix-sub-relayout]').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(ctrl.isSubView(), true);
    box.querySelector('[data-ix-isolate]').click();
    assert.equal(ctrl.isSubView(), false);
    assert.equal(box.querySelector('[data-ix-isolate]').getAttribute('aria-pressed'), 'true');

    // 再次进入精简重排，Esc 调用 clearSelection 先退出精简重排回到原图，再按一次才清选中
    box.querySelector('[data-ix-sub-relayout]').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(ctrl.isSubView(), true);
    assert.equal(ctrl.clearSelection(), true);
    assert.equal(ctrl.isSubView(), false);
    assert.equal(card.querySelector('svg').getAttribute('data-tag'), 'full');
    assert.equal(ctrl.hasSelection(), true, '首次还原全图应保留原选中态');
    assert.equal(ctrl.clearSelection(), true);
    assert.equal(ctrl.hasSelection(), false);

    // 未传 renderSubdiagram 时不应显示「精简重排」
    ctrl.destroy();
    const ctrlNoRender = Ix.attach({ box, stage, card, bar, zoomer: null, svg: fullSvg, code });
    ctrlNoRender.setSelection({ kind: 'node', id: 'B' });
    assert.equal(box.querySelector('[data-ix-sub-relayout]'), null, '无渲染器时不应显示「精简重排」');
    ctrlNoRender.destroy();

    passed++;
    console.log('  ok jsdom 精简重排集成：提取/重排/复制反馈/切模式重算/还原全图/无渲染器降级');
  } catch (e) {
    failed++;
    console.log('  FAIL jsdom 精简重排集成 ->', e && e.stack ? e.stack : e);
  } finally {
    MI.copyText = origCopy;
  }

  console.log(`结果：${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
