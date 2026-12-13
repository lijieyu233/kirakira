// tests/study-drawio-fix.test.js —— 学习时间戳单击跳播 + 离线 draw.io SVG 查看器单元测试
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { JSDOM } = require('jsdom');

const readRenderer = (file) => fs.readFileSync(path.join(__dirname, '../renderer', file), 'utf8');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS ${name}`);
}

function createBaseDom() {
  const dom = new JSDOM('<!doctype html><html><body class="theme-dark"><div id="host"></div></body></html>', {
    url: 'https://kirakira.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  // 将 Node 内置 Web Streams / DecompressionStream / TextDecoder 透传给 jsdom
  for (const key of ['DecompressionStream', 'CompressionStream', 'ReadableStream', 'WritableStream', 'TransformStream', 'TextDecoder', 'TextEncoder']) {
    if (typeof w[key] === 'undefined' && typeof globalThis[key] !== 'undefined') {
      w[key] = globalThis[key];
    }
  }
  w.MI = { toastCalls: [], toast(msg, kind) { this.toastCalls.push({ msg, kind }); } };
  if (w.Range && !w.Range.prototype.getClientRects) {
    w.Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} });
  }
  if (w.Range && !w.Range.prototype.getBoundingClientRect) {
    w.Range.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
  }
  return dom;
}

(async () => {
  await test('1. md-editor.js 链接点击判定：学习时间戳左键单击直跳、Alt/Shift 放行、普通外链仍需 Ctrl/Cmd', async () => {
    const dom = createBaseDom();
    const w = dom.window;
    w.eval(readRenderer('vendor/cm6-bundle.min.js'));
    w.eval(readRenderer('text-lines.js'));
    w.eval(readRenderer('md-editor.js'));

    assert.equal(w.MdEditor.isStudySeekHref('#study-seek=v3@815'), true);
    assert.equal(w.MdEditor.isStudySeekHref('study://seek/v1@42'), true);
    assert.equal(w.MdEditor.isStudySeekHref('#study-seek=125.5'), true);
    assert.equal(w.MdEditor.isStudySeekHref('https://example.com'), false);

    // 规则函数断言
    assert.equal(w.MdEditor.shouldOpenLinkOnClick({
      href: '#study-seek=v3@815',
      event: { button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false },
    }), true, '学习时间戳链接普通左键单击直接跳播');
    assert.equal(w.MdEditor.shouldOpenLinkOnClick({
      href: 'study://seek/v2@60',
      event: { button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false },
    }), true, 'study://seek/ 协议普通左键单击直接跳播');
    assert.equal(w.MdEditor.shouldOpenLinkOnClick({
      href: '#study-seek=v3@815',
      event: { button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: true },
    }), false, 'Alt+点击放行进入源码编辑');
    assert.equal(w.MdEditor.shouldOpenLinkOnClick({
      href: '#study-seek=v3@815',
      event: { button: 0, ctrlKey: false, metaKey: false, shiftKey: true, altKey: false },
    }), false, 'Shift+点击不干扰选区');
    assert.equal(w.MdEditor.shouldOpenLinkOnClick({
      href: '#study-seek=v3@815',
      event: { button: 2, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false },
    }), false, '右键不触发跳播');
    assert.equal(w.MdEditor.shouldOpenLinkOnClick({
      href: 'https://example.com',
      event: { button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false },
    }), false, '普通外链单击不打开');
    assert.equal(w.MdEditor.shouldOpenLinkOnClick({
      href: 'https://example.com',
      event: { button: 0, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
    }), true, '普通外链 Ctrl+点击正常打开');

    // 真实 CM6 实时预览装饰与 mousedown 事件测试
    const opened = [];
    const docText = '# 课程笔记\n\n重点回看：[V3 13:35](#study-seek=v3@815) 与 [参考文档](https://example.com)\n';
    const host = w.document.getElementById('host');
    w.MdEditor.__openLink = (href) => opened.push(href);
    const editor = w.MdEditor.create({
      parent: host,
      doc: docText,
      live: true,
    });
    // 将光标置于第 1 行，使第 3 行处于渲染态
    editor.setCursor(0);
    await tick(20);

    const seekEl = host.querySelector('.cm-md-link-seek');
    assert(seekEl, '实时预览为学习时间戳链接渲染 .cm-md-link-seek');
    assert.equal(seekEl.getAttribute('title'), '点击跳播到对应视频位置（Alt+点击编辑）');
    const normalLinks = Array.from(host.querySelectorAll('.cm-md-link')).filter((el) => !el.classList.contains('cm-md-link-seek'));
    assert(normalLinks.length >= 1, '普通外链保持 .cm-md-link 且不含 .cm-md-link-seek');

    // 模拟 posAtCoords 精准落到链接内部，验证 mousedown 处理行为
    const seekOffset = docText.indexOf('V3 13:35') + 2;
    const extOffset = docText.indexOf('参考文档') + 1;
    editor.view.posAtCoords = ({ x }) => (x < 200 ? seekOffset : extOffset);

    // 普通左键单击时间戳链接 -> 直接触发 openLink
    seekEl.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 80, clientY: 20 }));
    assert.deepEqual(opened, ['#study-seek=v3@815'], '普通单击时间戳链接触发跳播');

    // Alt+点击时间戳链接 -> 放行编辑，不触发 openLink
    seekEl.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, altKey: true, clientX: 80, clientY: 20 }));
    assert.equal(opened.length, 1, 'Alt+点击时间戳链接放行编辑');

    // 点击普通外链：无 Ctrl 不打开，带 Ctrl 打开
    normalLinks[0].dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 280, clientY: 20 }));
    assert.equal(opened.length, 1, '普通外链单击不打开');
    normalLinks[0].dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ctrlKey: true, clientX: 280, clientY: 20 }));
    assert.deepEqual(opened, ['#study-seek=v3@815', 'https://example.com'], '普通外链 Ctrl+点击打开');

    editor.destroy();
    w.close();
  });

  await test('2. study.js seekFromLink：缺失视频源与空学习台弹出 toast 反馈，活动笔记可按需补载绑定元数据', async () => {
    const dom = new JSDOM(readRenderer('index.html'), {
      url: 'https://study-seek.test/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const w = dom.window;
    const toasts = [];
    const notePath = 'D:\\courses\\note.md';
    const noteWithBinding = [
      '---',
      'study:',
      '  active: v1',
      '  videos:',
      '    - { id: v1, mode: local, title: 第一讲, path: D:\\courses\\v1.mp4, time: 0 }',
      '    - { id: v2, mode: local, title: 第二讲, path: D:\\courses\\v2.mp4, time: 0 }',
      '---',
      '',
      '[V2 01:30](#study-seek=v2@90)',
    ].join('\n');

    w.MI = { toast: (msg, kind) => toasts.push({ msg, kind }) };
    w.App = { root: 'D:\\courses', showTool() {}, getTool: () => 'study', getWorkbenchLayout: () => 'study' };
    w.Viewer = { activeTab: null };
    w.myIDE = {
      fs: {
        readFile: async () => ({ error: 'ENOENT' }),
        writeFile: async () => ({ ok: true }),
        exists: async () => false,
        mkdir: async () => ({ ok: true }),
        onChanged: () => () => {},
      },
      study: {
        getCacheDir: async () => 'C:\\temp\\study-cache',
        readCache: async () => ({ ok: false }),
        writeCache: async () => ({ ok: true }),
        onFsChanged: () => () => {},
      },
      shell: { openExternal: () => {} },
    };
    w.eval(readRenderer('study.js'));
    w.StudyPanel.init();
    await tick(20);

    // 情况 A：未加载任何视频且无 videoId -> 提示当前学习台尚未加载视频
    const rEmpty = await w.StudyPanel.seekFromLink('#study-seek=65');
    assert.equal(rEmpty.ok, false);
    assert(toasts.some((t) => t.kind === 'err' && t.msg.includes('当前学习台尚未加载视频')), '无视频时弹出明确 toast');

    // 情况 B：未找到对应视频源 V9 -> 弹出带 V9 编号的错误 toast
    const rMissing = await w.StudyPanel.seekFromLink('#study-seek=v9@120');
    assert.equal(rMissing.ok, false);
    assert(toasts.some((t) => t.kind === 'err' && t.msg.includes('未找到对应视频源 V9')), '缺失视频源时弹出 toast');

    // 情况 C：当前活动笔记带有 study frontmatter 但尚未触发 onActiveFileChange -> seekFromLink 主动加载后成功切播 V2
    w.Viewer.activeTab = { path: notePath, content: noteWithBinding, mode: 'live' };
    const rAutoBind = await w.StudyPanel.seekFromLink('#study-seek=v2@90');
    assert.equal(rAutoBind.ok, true, '自动补载当前笔记绑定视频后跳播成功');
    const st = w.StudyPanel.getState();
    assert.equal(st.boundActiveVideoId, 'v2', '已切换到笔记绑定的 V2');
    assert.equal(st.title, '第二讲', '已加载 V2 对应课程标题');
    assert.equal(Math.round(st.currentTime), 90, '已精准跳播至 90 秒');
    w.close();
  });

  await test('3. drawio-editor.js 离线解析与渲染：明文 mxfile（泳道/嵌套坐标/菱形/折线/边标签/UserObject/HTML 安全清洗）', async () => {
    const dom = createBaseDom();
    const w = dom.window;
    w.eval(readRenderer('drawio-editor.js'));

    const richXml = `<mxfile host="MyIDE">
      <diagram id="p1" name="系统流程">
        <mxGraphModel dx="1000" dy="620">
          <root>
            <mxCell id="0"/>
            <mxCell id="1" parent="0"/>
            <mxCell id="lane1" value="后端服务泳道" style="swimlane;startSize=30;rounded=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1">
              <mxGeometry x="100" y="50" width="420" height="240" as="geometry"/>
            </mxCell>
            <mxCell id="n1" value="接收请求&lt;br&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;b&gt;校验&lt;/b&gt;" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#fff2cc;strokeColor=#d6b656;" vertex="1" parent="lane1">
              <mxGeometry x="40" y="60" width="140" height="60" as="geometry"/>
            </mxCell>
            <UserObject id="n2" label="是否命中缓存？">
              <mxCell style="rhombus;whiteSpace=wrap;html=1;fillColor=#d5e8d4;strokeColor=#82b366;" vertex="1" parent="lane1">
                <mxGeometry x="240" y="50" width="120" height="80" as="geometry"/>
              </mxCell>
            </UserObject>
            <mxCell id="db1" value="Redis" style="shape=cylinder3;whiteSpace=wrap;html=1;fillColor=#f8cecc;strokeColor=#b85450;" vertex="1" parent="1">
              <mxGeometry x="580" y="100" width="90" height="80" as="geometry"/>
            </mxCell>
            <mxCell id="e1" value="同步" style="edgeStyle=orthogonalEdgeStyle;rounded=1;endArrow=classic;strokeColor=#3b82f6;" edge="1" parent="1" source="n1" target="n2">
              <mxGeometry relative="1" as="geometry"/>
            </mxCell>
            <mxCell id="e2" style="rounded=1;dashed=1;endArrow=block;strokeColor=#10b981;" edge="1" parent="lane1" source="n2" target="db1">
              <mxGeometry relative="1" as="geometry">
                <Array as="points">
                  <mxPoint x="400" y="190"/>
                </Array>
              </mxGeometry>
            </mxCell>
            <mxCell id="e2lbl" value="是 / 读缓存" style="edgeLabel;html=1;" vertex="1" connectable="0" parent="e2">
              <mxGeometry x="0.2" relative="1" as="geometry"/>
            </mxCell>
          </root>
        </mxGraphModel>
      </diagram>
    </mxfile>`;

    const parsed = await w.DrawioEditor.parseDocument(richXml);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.pages.length, 1);
    const page = parsed.pages[0];
    // 校验父容器坐标递归累加：lane1(100, 50) + n1(40, 60) => (140, 110)
    const n1 = page.vertexMap.get('n1');
    const n2 = page.vertexMap.get('n2');
    assert.equal(n1.absX, 140, '嵌套节点 X 坐标正确累加父泳道坐标');
    assert.equal(n1.absY, 110, '嵌套节点 Y 坐标正确累加父泳道坐标');
    assert.equal(n2.absX, 340, 'UserObject 节点 X 坐标正确累加父泳道坐标');
    assert.equal(n2.absY, 100, 'UserObject 节点 Y 坐标正确累加父泳道坐标');
    assert.equal(n2.value, '是否命中缓存？', 'UserObject label 正确提取');
    assert.equal(n2.shape, 'rhombus', '识别菱形形状');
    assert.equal(page.vertexMap.get('db1').shape, 'cylinder', '识别 cylinder3 圆柱体');

    const host = w.document.getElementById('host');
    const panel = w.DrawioEditor.mount(host, {
      getXml: () => richXml,
      title: 'arch.drawio',
      onChange: () => {},
      onFocus: () => {},
      onDispose: () => {},
    });
    await panel.readyPromise;

    assert(!panel.querySelector('iframe'), '初始离线打开不创建外部 iframe');
    const svg = panel.querySelector('.drawio-svg');
    assert(svg, '成功渲染离线 SVG 画布');
    assert.equal(svg.querySelectorAll('.drawio-vertex').length, 4, '渲染 4 个可见顶点/容器');
    assert.equal(svg.querySelectorAll('.drawio-edge').length, 2, '渲染 2 条连线');
    assert.equal(svg.querySelectorAll('.drawio-edge-label').length, 2, '渲染边自带标签与独立子标签');
    assert(svg.querySelector('polygon'), '渲染菱形多边形');
    assert(svg.querySelector('defs marker'), '生成箭头 marker 定义');
    // XSS 清洗：无 <script> 标签且文本安全展示
    assert(!svg.querySelector('script'), '绝不注入 script 元素');
    const n1Text = svg.querySelector('[data-cell-id="n1"] text').textContent;
    assert(n1Text.includes('接收请求') && n1Text.includes('校验') && !n1Text.includes('alert(1)'), '安全清洗 HTML 文本');
    // 暗色主题下浅色填充框自动选用深色文字保持高对比度
    const n1FillColor = svg.querySelector('[data-cell-id="n1"] text').getAttribute('fill');
    assert.equal(n1FillColor, '#1e2430', '浅底框自动匹配高对比度深色字');

    panel.previewDispose();
    w.close();
  });

  await test('4. drawio-editor.js 压缩格式 <diagram> 解压渲染与多页切换 + 在线模式往返切换', async () => {
    const dom = createBaseDom();
    const w = dom.window;
    w.eval(readRenderer('drawio-editor.js'));

    const page1Model = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="c1" value="压缩节点 A" style="rounded=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1"><mxGeometry x="60" y="60" width="140" height="50" as="geometry"/></mxCell><mxCell id="c2" value="压缩节点 B" style="ellipse;fillColor=#d5e8d4;strokeColor=#82b366;" vertex="1" parent="1"><mxGeometry x="280" y="60" width="120" height="60" as="geometry"/></mxCell><mxCell id="ce1" value="流向" style="endArrow=classic;" edge="1" parent="1" source="c1" target="c2"><mxGeometry relative="1" as="geometry"/></mxCell></root></mxGraphModel>`;
    const compressedPage1 = zlib.deflateRawSync(Buffer.from(encodeURIComponent(page1Model), 'utf8')).toString('base64');

    const page2Model = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="p2n1" value="第二页节点" style="hexagon;fillColor=#e1d5e7;strokeColor=#9673a6;" vertex="1" parent="1"><mxGeometry x="80" y="80" width="150" height="60" as="geometry"/></mxCell></root></mxGraphModel>`;
    const multiPageXml = `<mxfile host="app.diagrams.net"><diagram id="d1" name="压缩概览">${compressedPage1}</diagram><diagram id="d2" name="架构详情">${page2Model}</diagram></mxfile>`;

    const host = w.document.getElementById('host');
    const panel = w.DrawioEditor.mount(host, {
      getXml: () => multiPageXml,
      title: 'multi.drawio',
      onChange: () => {},
      onFocus: () => {},
      onDispose: () => {},
    });
    await panel.readyPromise;

    assert(!panel.querySelector('iframe'), '多页压缩图初始打开无外网 iframe');
    const pageTabs = panel.querySelectorAll('.drawio-page-tab');
    assert.equal(pageTabs.length, 2, '多页图表展示 2 个页面切换标签');
    assert.equal(pageTabs[0].textContent, '压缩概览');
    assert.equal(pageTabs[1].textContent, '架构详情');
    assert(panel.querySelector('[data-cell-id="c1"]'), '压缩的第 1 页解压并渲染成功');
    assert(panel.querySelector('[data-cell-id="c2"] ellipse'), '压缩第 1 页椭圆节点渲染成功');

    // 切换到第 2 页
    pageTabs[1].click();
    assert(panel.querySelector('[data-cell-id="p2n1"]'), '切换到第 2 页后渲染第 2 页节点');
    assert(!panel.querySelector('[data-cell-id="c1"]'), '第 1 页节点已替换');

    // 点击「打开在线 draw.io」切换在线编辑器
    const onlineBtn = panel.querySelector('.drawio-open-online');
    assert(onlineBtn, '工具栏存在「打开在线 draw.io」按钮');
    onlineBtn.click();
    const frame = panel.querySelector('iframe');
    assert(frame, '点击打开在线 draw.io 后创建 iframe');
    assert.equal(new URL(frame.src).origin, 'https://embed.diagrams.net');
    assert(!frame.getAttribute('sandbox').includes('allow-top-navigation'));

    // 点「返回离线预览」恢复离线 SVG 查看器
    const backBtn = panel.querySelector('.drawio-online-bar button');
    assert(backBtn && backBtn.textContent.includes('返回离线预览'));
    backBtn.click();
    await tick(20);
    assert(!panel.querySelector('iframe'), '返回离线预览后销毁 iframe');
    assert(panel.querySelector('.drawio-svg'), '返回离线预览后恢复 SVG 画布');

    panel.previewDispose();
    w.close();
  });

  console.log(`\n全部通过 (${passed}/${passed})`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
