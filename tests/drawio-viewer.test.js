// tests/drawio-viewer.test.js —— draw.io 离线查看器增强功能单元测试
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const readRenderer = (file) => fs.readFileSync(path.join(__dirname, '../renderer', file), 'utf8');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS ${name}`);
}

// 1x1 透明蓝色像素 PNG base64
const SAMPLE_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function createDom() {
  const dom = new JSDOM('<!doctype html><html><body class="theme-dark"><div id="host"></div><div id="ctx-menu" class="hidden"></div></body></html>', {
    url: 'https://kirakira-drawio.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.MI = {
    toasts: [],
    copied: [],
    toast(msg, kind) { this.toasts.push({ msg, kind }); },
    copyText(t) { this.copied.push(t); },
  };
  w.App = {
    resetCtxMenu(extra = '') {
      const m = w.document.getElementById('ctx-menu');
      m.innerHTML = '';
      m.className = extra ? `${extra} hidden` : 'hidden';
    },
  };
  w.eval(readRenderer('drawio-editor.js'));
  return dom;
}

(async () => {
  await test('1. shape=image 安全白名单：还原 data:image/png;base64、支持 imageAspect=0 与下方标签，拦截 javascript:/http:/SVG script', async () => {
    const dom = createDom();
    const w = dom.window;
    const { DrawioEditor } = w;

    assert.equal(
      DrawioEditor.resolveSafeImageHref(`data:image/png,${SAMPLE_PNG_B64}`),
      `data:image/png;base64,${SAMPLE_PNG_B64}`,
      '自动还原 parseStyle 替换后的 ;base64, 数据 URI'
    );
    assert.equal(DrawioEditor.resolveSafeImageHref('javascript:alert(1)'), null, '严格拦截 javascript: 协议');
    assert.equal(DrawioEditor.resolveSafeImageHref('https://evil.example/a.png'), null, '严格拦截外链 URL');
    assert.equal(DrawioEditor.resolveSafeImageHref('data:text/html,<script>alert(1)</script>'), null, '拦截非图片 data URI');
    assert.equal(DrawioEditor.resolveSafeImageHref('data:image/svg+xml,<svg onload=alert(1)><script>1</script></svg>'), null, '拦截含脚本的 SVG data URI');

    const xml = `<mxfile host="MyIDE"><diagram id="img1" name="图片测试"><mxGraphModel><root>
      <mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="safeImg" value="服务架构图标" style="shape=image;verticalLabelPosition=bottom;verticalAlign=top;imageAspect=0;image=data:image/png;base64,${SAMPLE_PNG_B64};" vertex="1" parent="1">
        <mxGeometry x="60" y="40" width="80" height="80" as="geometry"/>
      </mxCell>
      <mxCell id="badImg" value="恶意图" style="shape=image;image=javascript:alert(1);" vertex="1" parent="1">
        <mxGeometry x="220" y="40" width="80" height="80" as="geometry"/>
      </mxCell>
    </root></mxGraphModel></diagram></mxfile>`;

    const parsed = await DrawioEditor.parseDocument(xml);
    assert.equal(parsed.ok, true);
    const rendered = DrawioEditor.renderSvg(parsed.pages[0], { isDark: true });

    const safeCell = rendered.svg.querySelector('[data-cell-id="safeImg"]');
    const imgEl = safeCell.querySelector('image');
    assert(imgEl, '合法 data:image/png 节点渲染出 <image>');
    assert.equal(imgEl.getAttribute('href'), `data:image/png;base64,${SAMPLE_PNG_B64}`);
    assert.equal(imgEl.getAttribute('preserveAspectRatio'), 'none', 'imageAspect=0 映射 preserveAspectRatio=none');

    const labelText = safeCell.querySelector('text');
    assert(labelText, '图片节点渲染文字标签');
    assert(Number(labelText.getAttribute('y')) > 120, 'verticalLabelPosition=bottom 将标签排在图片底部(y>120)而非盖在中心');

    const badCell = rendered.svg.querySelector('[data-cell-id="badImg"]');
    assert.equal(badCell.querySelector('image'), null, '非法 javascript: 图片地址被彻底拦截，不渲染 <image>');

    w.close();
  });

  await test('2. UML/ER/常用图形：partialRectangle 选择性边框、line 分隔线、callout、folder、cube、arcSize=50 胶囊圆角', async () => {
    const dom = createDom();
    const w = dom.window;
    const { DrawioEditor } = w;

    const xml = `<mxfile host="MyIDE"><diagram id="uml1" name="UML类图"><mxGraphModel><root>
      <mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="row1" value="+ id: UUID (PK)" style="shape=partialRectangle;top=0;left=0;right=0;bottom=1;strokeColor=#64748b;align=left;" vertex="1" parent="1">
        <mxGeometry x="40" y="40" width="200" height="28" as="geometry"/>
      </mxCell>
      <mxCell id="sep1" value="" style="line;strokeWidth=2;strokeColor=#94a3b8;" vertex="1" parent="1">
        <mxGeometry x="40" y="80" width="200" height="8" as="geometry"/>
      </mxCell>
      <mxCell id="call1" value="关键备注" style="shape=callout;fillColor=#fef3c7;strokeColor=#d97706;" vertex="1" parent="1">
        <mxGeometry x="280" y="40" width="140" height="76" as="geometry"/>
      </mxCell>
      <mxCell id="fold1" value="模块目录" style="shape=folder;fillColor=#dbeafe;strokeColor=#2563eb;" vertex="1" parent="1">
        <mxGeometry x="460" y="40" width="120" height="80" as="geometry"/>
      </mxCell>
      <mxCell id="cube1" value="容器节点" style="shape=cube;fillColor=#dcfce7;strokeColor=#16a34a;" vertex="1" parent="1">
        <mxGeometry x="620" y="40" width="120" height="80" as="geometry"/>
      </mxCell>
      <mxCell id="pill1" value="胶囊按钮" style="rounded=1;arcSize=50;fillColor=#ede9fe;strokeColor=#7c3aed;" vertex="1" parent="1">
        <mxGeometry x="40" y="130" width="140" height="40" as="geometry"/>
      </mxCell>
    </root></mxGraphModel></diagram></mxfile>`;

    const parsed = await DrawioEditor.parseDocument(xml);
    assert.equal(parsed.ok, true);
    const rendered = DrawioEditor.renderSvg(parsed.pages[0], { isDark: false });

    // partialRectangle: top=0;left=0;right=0;bottom=1 -> 仅绘制 1 条底边 <line>
    const rowCell = rendered.svg.querySelector('[data-cell-id="row1"]');
    const rowLines = rowCell.querySelectorAll('line');
    assert.equal(rowLines.length, 1, 'partialRectangle 按 top=0;left=0;right=0 仅画 1 条底边');
    assert.equal(Number(rowLines[0].getAttribute('y1')), 68);
    assert.equal(Number(rowLines[0].getAttribute('y2')), 68);

    // line 分隔线绘制单条 <line> 而不是 <rect>
    const sepCell = rendered.svg.querySelector('[data-cell-id="sep1"]');
    assert.equal(sepCell.querySelectorAll('line').length, 1, 'line 形状绘制单条 <line>');
    assert.equal(sepCell.querySelector('rect'), null, 'line 形状不再画成空心方框');

    // callout / folder / cube / 胶囊圆角
    assert(rendered.svg.querySelector('[data-cell-id="call1"] path'), 'callout 渲染气泡路径');
    assert(rendered.svg.querySelector('[data-cell-id="fold1"] path'), 'folder 渲染文件夹路径');
    assert.equal(rendered.svg.querySelectorAll('[data-cell-id="cube1"] polygon').length, 2, 'cube 渲染顶面与右侧面 2 个多边形');
    const pillRect = rendered.svg.querySelector('[data-cell-id="pill1"] rect');
    assert.equal(Number(pillRect.getAttribute('rx')), 20, 'arcSize=50 胶囊圆角 rx = min(w,h)*0.5 = 20');

    w.close();
  });

  await test('3. 独立 SVG 导出、节点搜索高亮居中、快捷键与右键复制节点文字', async () => {
    const dom = createDom();
    const w = dom.window;
    const { DrawioEditor } = w;

    const xml = `<mxfile host="MyIDE"><diagram id="d1" name="架构图"><mxGraphModel><root>
      <mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="a1" value="API 网关" style="rounded=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1">
        <mxGeometry x="60" y="60" width="140" height="50" as="geometry"/>
      </mxCell>
      <mxCell id="a2" value="认证网关" style="rounded=1;fillColor=#d5e8d4;strokeColor=#82b366;" vertex="1" parent="1">
        <mxGeometry x="320" y="60" width="140" height="50" as="geometry"/>
      </mxCell>
      <mxCell id="e1" value="鉴权转发" style="edgeStyle=orthogonalEdgeStyle;endArrow=classic;" edge="1" parent="1" source="a1" target="a2">
        <mxGeometry relative="1" as="geometry"/>
      </mxCell>
    </root></mxGraphModel></diagram></mxfile>`;

    const host = w.document.getElementById('host');
    const panel = DrawioEditor.mount(host, {
      getXml: () => xml,
      title: 'system-arch.drawio',
    });
    await panel.readyPromise;
    await tick(20);

    // 1) 独立 SVG 序列化包含 xmlns、viewBox 与背景底色
    const standalone = panel.buildStandaloneSvg();
    assert(standalone && standalone.svgText.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), '独立 SVG 带 XML 声明');
    assert(standalone.svgText.includes('xmlns="http://www.w3.org/2000/svg"'), '独立 SVG 包含完整 xmlns');
    assert(standalone.svgText.includes('viewBox="'), '独立 SVG 包含有效 viewBox');
    assert(standalone.svgText.includes('class="drawio-export-bg"'), '独立 SVG 包含当前主题背景底色 rect');

    // 2) Ctrl+F 打开节点搜索，输入「网关」匹配 2 项并切换当前高亮项
    const viewport = panel.querySelector('.drawio-viewport');
    panel.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
    const searchBar = panel.querySelector('.drawio-search-bar');
    assert.equal(searchBar.hidden, false, 'Ctrl+F 展开内联搜索条');

    const searchRes = panel.searchNodes('网关');
    assert.equal(searchRes.count, 2, '搜索「网关」命中 2 个节点');
    assert.equal(panel.querySelector('.drawio-search-count').textContent, '1/2', '计数显示 1/2');
    assert.equal(panel.querySelectorAll('.drawio-hit-ring').length, 2, '渲染 2 个高亮框');
    assert.equal(panel.querySelectorAll('.drawio-hit-ring.is-current').length, 1, '当前聚焦命中高亮 1 个');

    panel.stepSearch(1);
    assert.equal(panel.querySelector('.drawio-search-count').textContent, '2/2', '切换下一个命中计数为 2/2');

    // Esc 关闭搜索条并清除高亮
    panel.querySelector('.drawio-search-input').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(searchBar.hidden, true, 'Esc 关闭搜索条');
    assert.equal(panel.querySelectorAll('.drawio-hit-ring').length, 0, '关闭搜索条清除所有高亮框');

    // 3) 右键节点弹出菜单并复制节点文字
    const nodeEl = panel.querySelector('[data-cell-id="a1"]');
    nodeEl.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 90 }));
    const ctxMenu = w.document.getElementById('ctx-menu');
    assert.equal(ctxMenu.classList.contains('hidden'), false, '右键节点弹出上下文菜单');
    const copyTextItem = Array.from(ctxMenu.querySelectorAll('.ctx-item')).find((el) => el.textContent === '复制节点文字');
    assert(copyTextItem, '右键菜单包含「复制节点文字」');
    copyTextItem.click();
    assert.deepEqual(w.MI.copied, ['API 网关'], '成功复制节点纯文本');

    panel.previewDispose();
    w.close();
  });

  await test('4. 离线画布交互加固：防裁切容器 CSS、左键/中键拖拽平移、平滑滚轮缩放、单击选中 Ctrl+C 复制与双击聚焦/复位', async () => {
    const css = readRenderer('styles.css');
    assert(css.includes('.drawio-editor {') && css.includes('min-width: 0;') && css.includes('max-width: 100%;'), 'styles.css 为 drawio 容器设置 min-width: 0 防 flex 撑宽裁切');
    assert(css.includes('touch-action: none;'), 'styles.css 为 .drawio-viewport 设置 touch-action: none 避免手势被抢');

    const dom = createDom();
    const w = dom.window;
    const { DrawioEditor } = w;

    const xml = `<mxfile host="MyIDE"><diagram id="d2" name="交互测试"><mxGraphModel><root>
      <mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="n1" value="美学原理核心节点" style="rounded=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1">
        <mxGeometry x="80" y="60" width="220" height="60" as="geometry"/>
      </mxCell>
      <mxCell id="n2" value="第二讲节点" style="rounded=1;fillColor=#d5e8d4;strokeColor=#82b366;" vertex="1" parent="1">
        <mxGeometry x="600" y="60" width="220" height="60" as="geometry"/>
      </mxCell>
    </root></mxGraphModel></diagram></mxfile>`;

    const host = w.document.getElementById('host');
    const panel = DrawioEditor.mount(host, { getXml: () => xml, title: 'aesthetics.drawio' });
    await panel.readyPromise;
    await tick(20);

    const vp = panel.querySelector('.drawio-viewport');
    const stage = panel.querySelector('.drawio-stage');
    const beforeTx = stage.getAttribute('transform');

    // 1) 左键拖拽平移（位移超过 4px 阈值）
    vp.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 200, clientY: 200 }));
    w.dispatchEvent(new w.MouseEvent('mousemove', { bubbles: true, clientX: 310, clientY: 270 }));
    w.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true, clientX: 310, clientY: 270 }));
    const afterDrag = stage.getAttribute('transform');
    assert.notEqual(afterDrag, beforeTx, '左键拖拽平移真实更新 stage transform');

    // 2) 平滑滚轮放大
    const pctBefore = panel.querySelector('.drawio-zoom-pct').textContent;
    vp.dispatchEvent(new w.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120, clientX: 300, clientY: 220 }));
    const pctAfter = panel.querySelector('.drawio-zoom-pct').textContent;
    assert.notEqual(pctAfter, pctBefore, '滚轮向上滚动放大画布并更新缩放百分比');

    // 3) 单击节点选中 + Ctrl+C 复制节点文字
    const nodeEl = panel.querySelector('[data-cell-id="n1"]');
    nodeEl.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 90 }));
    w.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true, clientX: 150, clientY: 90 }));
    assert.equal(panel.querySelectorAll('.drawio-select-ring').length, 1, '单击节点渲染选中高亮环');
    panel.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true, cancelable: true }));
    assert.deepEqual(w.MI.copied, ['美学原理核心节点'], '选中节点后按 Ctrl+C 复制节点文字');

    // 4) 双击节点打开内联文字编辑器，右键「放大聚焦此节点」放大聚焦，双击空白处复位 fitToView
    nodeEl.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    const inlineTa = panel.querySelector('.drawio-inline-editor');
    assert(inlineTa, '双击节点弹出原位内联文字编辑器');
    inlineTa.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(panel.querySelector('.drawio-inline-editor'), null, 'Esc 取消关闭内联文字编辑器');

    const beforeFocus = stage.getAttribute('transform');
    nodeEl.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 150, clientY: 90 }));
    const focusItem = Array.from(w.document.getElementById('ctx-menu').querySelectorAll('.ctx-item')).find((el) => el.textContent === '放大聚焦此节点');
    assert(focusItem, '右键菜单包含「放大聚焦此节点」');
    focusItem.click();
    assert.notEqual(stage.getAttribute('transform'), beforeFocus, '右键「放大聚焦此节点」放大并居中聚焦');

    vp.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    assert.equal(stage.getAttribute('transform'), beforeTx, '双击空白处复位 fitToView');

    panel.previewDispose();
    w.close();
  });

  await test('5. 离线基础编辑闭环：拖拽移动（含泳道相对坐标）、8手柄调整大小、内联改文字（HTML转义与UserObject）、改样式、新增节点/连线、复制/删除与撤回重做', async () => {
    const dom = createDom();
    const w = dom.window;
    const { DrawioEditor } = w;

    const initialXml = `<mxfile host="MyIDE"><diagram id="edit1" name="编辑测试页"><mxGraphModel><root>
      <mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="lane1" value="泳道容器" style="swimlane;startSize=28;fillColor=#f1f5f9;strokeColor=#64748b;" vertex="1" parent="1">
        <mxGeometry x="100" y="40" width="320" height="220" as="geometry"/>
      </mxCell>
      <mxCell id="child1" value="泳道子节点" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;fontSize=12;" vertex="1" parent="lane1">
        <mxGeometry x="30" y="50" width="140" height="50" as="geometry"/>
      </mxCell>
      <UserObject label="用户对象节点" id="uo1" customAttr="keep-me">
        <mxCell style="rounded=1;html=1;fillColor=#d5e8d4;strokeColor=#82b366;fontSize=13;" vertex="1" parent="1">
          <mxGeometry x="480" y="90" width="160" height="60" as="geometry"/>
        </mxCell>
      </UserObject>
    </root></mxGraphModel></diagram></mxfile>`;

    const changeCalls = [];
    let latestXml = initialXml;
    const host = w.document.getElementById('host');
    const panel = DrawioEditor.mount(host, {
      getXml: () => latestXml,
      onChange: (nextXml, isSave) => {
        latestXml = nextXml;
        changeCalls.push({ xml: nextXml, isSave: !!isSave });
      },
      title: 'editable.drawio',
    });
    await panel.readyPromise;
    await tick(20);

    const vp = panel.querySelector('.drawio-viewport');
    const parseXmlDoc = (xmlStr) => new w.DOMParser().parseFromString(xmlStr, 'text/xml');
    const getGeo = (xmlStr, id) => {
      const doc = parseXmlDoc(xmlStr);
      const el = doc.querySelector(`mxCell[id="${id}"], UserObject[id="${id}"] > mxCell`);
      const geo = el?.querySelector('mxGeometry');
      return geo ? {
        x: Number(geo.getAttribute('x')),
        y: Number(geo.getAttribute('y')),
        w: Number(geo.getAttribute('width')),
        h: Number(geo.getAttribute('height')),
      } : null;
    };

    // 1) 拖拽移动泳道内子节点 child1：验证 XML 写入的是相对泳道的坐标，同时视口 transform 保持不变
    const txBeforeEdit = panel.querySelector('.drawio-stage').getAttribute('transform');
    const childEl = panel.querySelector('[data-cell-id="child1"]');
    assert(childEl, '找到泳道子节点 child1');
    childEl.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 200, clientY: 120 }));
    w.dispatchEvent(new w.MouseEvent('mousemove', { bubbles: true, clientX: 260, clientY: 150 }));
    w.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true, clientX: 260, clientY: 150 }));

    assert(changeCalls.length >= 1, '拖拽移动节点后触发 onChange');
    const geoMoved = getGeo(latestXml, 'child1');
    assert(geoMoved.x > 30 && geoMoved.y > 50, `泳道子节点相对坐标增大 (${geoMoved.x}, ${geoMoved.y})`);
    assert(geoMoved.x < 130, `写入相对父泳道坐标而非绝对坐标 (${geoMoved.x})`);
    assert.equal(panel.querySelector('.drawio-stage').getAttribute('transform'), txBeforeEdit, '编辑重绘后视口缩放平移零跳动');
    assert.equal(panel.querySelectorAll('.drawio-resize-handle').length, 8, '选中节点渲染 8 个 resize 手柄');
    assert.equal(panel.querySelector('.drawio-prop-bar').hidden, false, '选中节点后显示浮动快捷样式条');

    // 2) 拖拽右下角 resize 手柄调整宽高
    const wBeforeResize = geoMoved.w;
    const hBeforeResize = geoMoved.h;
    const seHandle = panel.querySelector('[data-resize-handle="se"]');
    assert(seHandle, '存在右下角 resize 手柄');
    seHandle.dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 300, clientY: 200 }));
    w.dispatchEvent(new w.MouseEvent('mousemove', { bubbles: true, clientX: 360, clientY: 240 }));
    w.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true, clientX: 360, clientY: 240 }));
    const geoResized = getGeo(latestXml, 'child1');
    assert(geoResized.w > wBeforeResize && geoResized.h > hBeforeResize, `resize 手柄更新节点宽高 (${geoResized.w}x${geoResized.h})`);

    // 3) 双击节点内联编辑多行文字（HTML 转义 + <br>）及 UserObject label 回写
    const childEl2 = panel.querySelector('[data-cell-id="child1"]');
    childEl2.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    const ta1 = panel.querySelector('.drawio-inline-editor');
    assert(ta1, '双击节点弹出内联编辑器');
    ta1.value = '美学基础\n第一讲 & <重点>';
    ta1.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    const docAfterLabel1 = parseXmlDoc(latestXml);
    const childVal = docAfterLabel1.querySelector('mxCell[id="child1"]').getAttribute('value');
    assert.equal(childVal, '美学基础<br>第一讲 &amp; &lt;重点&gt;', 'html=1 节点安全转义并用 <br> 保留多行换行');

    const uoEl = panel.querySelector('[data-cell-id="uo1"]');
    uoEl.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    const ta2 = panel.querySelector('.drawio-inline-editor');
    assert(ta2, '双击 UserObject 节点弹出内联编辑器');
    ta2.value = '已更新用户节点';
    ta2.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    const docAfterUo = parseXmlDoc(latestXml);
    const uoNode = docAfterUo.querySelector('UserObject[id="uo1"]');
    assert.equal(uoNode.getAttribute('label'), '已更新用户节点', 'UserObject 写回 label 属性');
    assert.equal(uoNode.getAttribute('customAttr'), 'keep-me', '完整保留 UserObject 自定义属性');

    // 4) 修改填充色、边框色、字号，验证增量 patch 不丢失原有 style
    panel.selectCell('child1', 'vertex');
    panel.patchSelectedStyle({ fillColor: '#ffe6cc', strokeColor: '#d79b00', fontSize: '16' });
    const childStyle = parseXmlDoc(latestXml).querySelector('mxCell[id="child1"]').getAttribute('style');
    assert(childStyle.includes('fillColor=#ffe6cc'), '更新 fillColor');
    assert(childStyle.includes('strokeColor=#d79b00'), '更新 strokeColor');
    assert(childStyle.includes('fontSize=16'), '更新 fontSize');
    assert(childStyle.includes('rounded=1') && childStyle.includes('whiteSpace=wrap'), '保留原有其他 style 键');

    // 5) 新增节点 + 连线模式添加连线
    const beforeVertexCount = panel.querySelectorAll('.drawio-vertex').length;
    panel.querySelector('.drawio-add-node-btn').click();
    const addedId = panel.getSelectedCellId();
    assert(addedId, '点击「+ 节点」创建并自动选中新节点');
    assert.equal(panel.querySelectorAll('.drawio-vertex').length, beforeVertexCount + 1, '画布节点数 +1');

    panel.querySelector('.drawio-connect-btn').click();
    assert.equal(panel.querySelector('.drawio-connect-banner').hidden, false, '进入连线模式显示提示横幅');
    panel.querySelector('[data-cell-id="child1"]').dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    panel.querySelector(`[data-cell-id="${addedId}"]`).dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    assert.equal(panel.querySelectorAll('.drawio-edge').length, 1, '连线模式成功添加 1 条连线');
    const createdEdgeId = panel.getSelectedCellId();
    assert(createdEdgeId, '新连线自动被选中');
    const edgeXml = parseXmlDoc(latestXml).querySelector(`mxCell[id="${createdEdgeId}"]`);
    assert.equal(edgeXml.getAttribute('source'), 'child1');
    assert.equal(edgeXml.getAttribute('target'), addedId);
    // Esc 退出连线模式
    panel.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(panel.querySelector('.drawio-connect-banner').hidden, true, 'Esc 退出连线模式');

    // 6) 复制节点 (Ctrl+D) 与删除节点 (Delete 级联清理悬空连线)
    panel.selectCell(addedId, 'vertex');
    const countBeforeDup = panel.querySelectorAll('.drawio-vertex').length;
    panel.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true, cancelable: true }));
    assert.equal(panel.querySelectorAll('.drawio-vertex').length, countBeforeDup + 1, 'Ctrl+D 成功复制节点');

    panel.selectCell(addedId, 'vertex');
    panel.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    assert.equal(panel.querySelector(`[data-cell-id="${addedId}"]`), null, 'Delete 删除选中节点');
    assert.equal(panel.querySelectorAll('.drawio-edge').length, 0, '删除节点同时清理指向它的悬空连线');

    // 7) Ctrl+Z 撤回 与 Ctrl+Y 重做
    panel.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
    await tick(30);
    assert(panel.querySelector(`[data-cell-id="${addedId}"]`), 'Ctrl+Z 撤回恢复被删节点');
    assert.equal(panel.querySelectorAll('.drawio-edge').length, 1, 'Ctrl+Z 撤回同时恢复连线');

    panel.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true, cancelable: true }));
    await tick(30);
    assert.equal(panel.querySelector(`[data-cell-id="${addedId}"]`), null, 'Ctrl+Y 重做再次删除节点');

    // 8) Ctrl+S 触发 save=true 保存回调
    const saveBefore = changeCalls.filter((c) => c.isSave).length;
    panel.dispatchEvent(new w.KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
    assert.equal(changeCalls.filter((c) => c.isSave).length, saveBefore + 1, 'Ctrl+S 触发 onChange(xml, true) 保存落盘');

    panel.previewDispose();
    w.close();
  });

  console.log(`\n全部通过 (${passed}/${passed})`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
