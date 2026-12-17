const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');

function loadMdEditor() {
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', {
    url: 'https://myide.test',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.localStorage.setItem('myide-md-mode', 'live');
  w.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  w.cancelAnimationFrame = (id) => clearTimeout(id);
  w.ResizeObserver = class { observe() {} disconnect() {} };
  for (const f of ['vendor/cm6-bundle.min.js', 'text-lines.js', 'document-paths.js', 'markdown-images.js', 'md-editor.js']) {
    w.eval(fs.readFileSync(path.join(root, 'renderer', f), 'utf8'));
  }
  return { w, doc: w.document, close: () => w.close() };
}

function renderHtml(w, doc, md) {
  const host = doc.createElement('div');
  host.appendChild(w.MdEditor.renderTableCellInline(md));
  return host.innerHTML;
}

const { w, doc, close } = loadMdEditor();
let passed = 0;

function check(name, fn) {
  fn();
  passed++;
  console.log('  ok ' + name);
}

try {
  check('粗体包裹行内代码 **`【大模型】`** 与外层带空格写法正常递归渲染', () => {
    assert.equal(renderHtml(w, doc, '**`【大模型】`**'), '<strong><code>【大模型】</code></strong>');
    assert.equal(renderHtml(w, doc, '**` 【大模型】 `**'), '<strong><code>【大模型】</code></strong>');
  });

  check('行内代码中的星号与双星号不打断外层粗斜体', () => {
    assert.equal(
      renderHtml(w, doc, '**`a*b` 与 `c**d`**'),
      '<strong><code>a*b</code> 与 <code>c**d</code></strong>',
    );
    assert.equal(renderHtml(w, doc, '`a**b**c`'), '<code>a**b**c</code>');
    assert.equal(renderHtml(w, doc, '``a`b``'), '<code>a`b</code>');
  });

  check('链接与粗斜体/删除线/高亮互相嵌套均正确渲染', () => {
    assert.equal(
      renderHtml(w, doc, '**[文档](https://example.com)**'),
      '<strong><span class="cm-md-tlink">文档</span></strong>',
    );
    assert.equal(
      renderHtml(w, doc, '[**粗链接**](https://example.com)'),
      '<span class="cm-md-tlink"><strong>粗链接</strong></span>',
    );
    assert.equal(renderHtml(w, doc, '***粗斜***'), '<strong><em>粗斜</em></strong>');
    assert.equal(renderHtml(w, doc, '**~~粗删~~**'), '<strong><del>粗删</del></strong>');
    assert.equal(
      renderHtml(w, doc, '==**高亮粗**=='),
      '<mark class="cm-md-highlight"><strong>高亮粗</strong></mark>',
    );
  });

  check('表格换行 <br> 与代码跨度内字面 <br> 区分准确', () => {
    assert.equal(
      renderHtml(w, doc, '第一行<br>**`第二行`**'),
      '第一行<br><strong><code>第二行</code></strong>',
    );
    assert.equal(renderHtml(w, doc, '`<br>` 与 2 * 3 * 4'), '<code>&lt;br&gt;</code> 与 2 * 3 * 4');
  });

  check('未闭合标记降级为纯文本不抛异常', () => {
    assert.equal(renderHtml(w, doc, '**未闭合 `代码'), '**未闭合 `代码');
    assert.equal(renderHtml(w, doc, '*未闭合 [链接](abc'), '*未闭合 [链接](abc');
  });

  check('Live Preview 实际表格节点失焦渲染 **`【大模型】`** 与 `【大模型】`', () => {
    const editorHost = doc.getElementById('host');
    const md = '| 能力 | 说明 |\n| --- | --- |\n| **`【大模型】`** | `【大模型】` |\n\n正文行';
    const ed = w.MdEditor.create({ parent: editorHost, doc: md, live: true });
    ed.setCursor(md.length);
    const cells = [...editorHost.querySelectorAll('.cm-md-table tbody td')];
    assert.equal(cells.length, 2);
    assert.equal(cells[0].innerHTML, '<strong><code>【大模型】</code></strong>');
    assert.equal(cells[1].innerHTML, '<code>【大模型】</code>');
    ed.destroy();
  });

  console.log(`\n[md-table-inline.test] passed=${passed}, failed=0`);
} finally {
  close();
}
