const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const dom = new JSDOM('<body><div id="host"></div></body>', {
  url: 'https://myide.test',
  runScripts: 'outside-only',
  pretendToBeVisual: true,
});
const w = dom.window;
for (const f of ['vendor/cm6-bundle.min.js', 'text-lines.js', 'md-editor.js']) {
  w.eval(fs.readFileSync(path.join(root, 'renderer', f), 'utf8'));
}

const host = w.document.getElementById('host');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok ' + name); };

function collectDecos(md, cursorPos = 0) {
  const ed = w.MdEditor.create({ parent: host, doc: md, live: true });
  try {
    const view = ed.view;
    if (cursorPos > 0) {
      view.dispatch({ selection: { anchor: cursorPos } });
    }
    const state = view.state;
    const doc = state.doc;
    const set = w.MdEditor.__buildDecorationsFull(state);
    const marks = [];
    const lines = [];
    set.between(0, doc.length, (from, to, deco) => {
      const spec = deco.spec || {};
      const cls = spec.class || (spec.attributes && spec.attributes.class) || '';
      if (!cls) return;
      if (spec.block) return;
      if (from === to) {
        lines.push({ from, line: doc.lineAt(from).number, text: doc.lineAt(from).text, cls });
      } else {
        marks.push({ from, to, text: doc.sliceString(from, to), cls });
      }
    });
    // 严格校验 mark 范围有效且不重叠、按起点升序
    let prevEnd = -1;
    for (const m of marks) {
      assert(m.from < m.to, `mark range invalid: ${m.from}-${m.to} (${m.cls})`);
      assert(m.from >= 0 && m.to <= doc.length, `mark out of bounds: ${m.from}-${m.to}`);
      assert(m.from >= prevEnd, `overlapping marks: prevEnd=${prevEnd}, cur=${m.from}-${m.to} (${m.cls})`);
      prevEnd = m.to;
    }
    return { doc, marks, lines, set };
  } finally {
    ed.destroy();
  }
}

const hasMark = (marks, cls, text) => marks.some((m) => m.cls === cls && (text === undefined || m.text === text));
const hasLine = (lines, cls, text) => lines.some((l) => l.cls.split(/\s+/).includes(cls) && (text === undefined || l.text === text));

try {
  test('diff / patch：区分 meta / hunk / add / del（含 +++ / --- 与光标在块内场景）', () => {
    for (const lang of ['diff', 'patch', 'DIFF']) {
      const md = [
        'intro',
        '',
        '```' + lang,
        'diff --git a/foo.js b/foo.js',
        '--- a/foo.js',
        '+++ b/foo.js',
        '@@ -1,2 +1,2 @@ function demo()',
        '-const oldVal = 1;',
        '+const newVal = 2;',
        '```',
      ].join('\n');
      for (const cursor of [0, md.indexOf('+const')]) {
        const { marks, lines } = collectDecos(md, cursor);
        assert(hasLine(lines, 'cm-md-diff-meta', 'diff --git a/foo.js b/foo.js'), lang + ' diff --git meta');
        assert(hasLine(lines, 'cm-md-diff-meta', '--- a/foo.js'), lang + ' --- meta');
        assert(hasLine(lines, 'cm-md-diff-meta', '+++ b/foo.js'), lang + ' +++ meta');
        assert(!hasLine(lines, 'cm-md-diff-del', '--- a/foo.js'), lang + ' --- must not be del');
        assert(!hasLine(lines, 'cm-md-diff-add', '+++ b/foo.js'), lang + ' +++ must not be add');
        assert(hasLine(lines, 'cm-md-diff-hunk', '@@ -1,2 +1,2 @@ function demo()'), lang + ' hunk');
        assert(hasLine(lines, 'cm-md-diff-del', '-const oldVal = 1;'), lang + ' del');
        assert(hasLine(lines, 'cm-md-diff-add', '+const newVal = 2;'), lang + ' add');
        assert.equal(marks.filter((m) => m.cls.startsWith('cm-md-tok-')).length, 0);
        // 围栏本身不着色
        assert(!hasLine(lines, 'cm-md-diff-add', '```' + lang));
        assert(!hasLine(lines, 'cm-md-diff-del', '```'));
      }
    }
  });

  test('bash / sh / shell / zsh：高亮关键字、字符串、注释、变量、标志与数字', () => {
    for (const lang of ['bash', 'sh', 'shell', 'zsh']) {
      const md = [
        'intro',
        '',
        '```' + lang,
        '# deploy script',
        'export COUNT=42',
        'echo "hi $USER" ${HOME:-/tmp} --dry-run -v',
        'if test 1 -eq 1; then exit 0; fi',
        '```',
      ].join('\n');
      const { marks } = collectDecos(md, 0);
      assert(hasMark(marks, 'cm-md-tok-com', '# deploy script'), lang + ' comment');
      assert(hasMark(marks, 'cm-md-tok-kw', 'export'), lang + ' kw export');
      assert(hasMark(marks, 'cm-md-tok-num', '42'), lang + ' num 42');
      assert(hasMark(marks, 'cm-md-tok-kw', 'echo'), lang + ' kw echo');
      assert(hasMark(marks, 'cm-md-tok-str', '"hi $USER"'), lang + ' str');
      assert(hasMark(marks, 'cm-md-tok-var', '${HOME:-/tmp}'), lang + ' var');
      assert(hasMark(marks, 'cm-md-tok-flag', '--dry-run'), lang + ' long flag');
      assert(hasMark(marks, 'cm-md-tok-flag', '-v'), lang + ' short flag');
      assert(hasMark(marks, 'cm-md-tok-kw', 'if'), lang + ' kw if');
      assert(hasMark(marks, 'cm-md-tok-kw', 'then'), lang + ' kw then');
      assert(hasMark(marks, 'cm-md-tok-kw', 'fi'), lang + ' kw fi');
      // 围栏内光标编辑态也应高亮内容但不高亮围栏行
      const inside = collectDecos(md, md.indexOf('export'));
      assert(hasMark(inside.marks, 'cm-md-tok-kw', 'export'), lang + ' cursorIn kw');
      assert(!inside.marks.some((m) => m.text === lang && m.cls.startsWith('cm-md-tok-')));
    }
  });

  test('powershell / ps1 / pwsh：高亮 cmdlet/关键字、变量、参数、字符串（含反引号转义）、注释', () => {
    for (const lang of ['powershell', 'ps1', 'pwsh', 'PowerShell']) {
      const md = [
        'intro',
        '',
        '```' + lang,
        '# win check',
        '$p = "C:\\temp\\"',
        'Write-Host $env:PATH -ForegroundColor Green',
        'if ($LASTEXITCODE -ne 0) { exit 1 }',
        '```',
      ].join('\n');
      const { marks } = collectDecos(md, 0);
      assert(hasMark(marks, 'cm-md-tok-com', '# win check'), lang + ' comment');
      assert(hasMark(marks, 'cm-md-tok-var', '$p'), lang + ' var $p');
      assert(hasMark(marks, 'cm-md-tok-str', '"C:\\temp\\"'), lang + ' windows path str');
      assert(hasMark(marks, 'cm-md-tok-kw', 'Write-Host'), lang + ' cmdlet');
      assert(hasMark(marks, 'cm-md-tok-var', '$env:PATH'), lang + ' env var');
      assert(hasMark(marks, 'cm-md-tok-flag', '-ForegroundColor'), lang + ' flag');
      assert(hasMark(marks, 'cm-md-tok-kw', 'if'), lang + ' kw if');
      assert(hasMark(marks, 'cm-md-tok-var', '$LASTEXITCODE'), lang + ' var $LASTEXITCODE');
      assert(hasMark(marks, 'cm-md-tok-flag', '-ne'), lang + ' flag -ne');
      assert(hasMark(marks, 'cm-md-tok-num', '0'), lang + ' num 0');
    }
  });

  test('sql：高亮大小写关键字、单双引号字符串、反引号标识符、注释与数字', () => {
    for (const lang of ['sql', 'SQL']) {
      const md = [
        'intro',
        '',
        '```' + lang,
        '-- query users',
        '/* block note */ SELECT `id`, name FROM users WHERE age >= 18 AND status = \'it\'\'s ok\' LIMIT 10;',
        '```',
      ].join('\n');
      const { marks } = collectDecos(md, 0);
      assert(hasMark(marks, 'cm-md-tok-com', '-- query users'), lang + ' line comment');
      assert(hasMark(marks, 'cm-md-tok-com', '/* block note */'), lang + ' block comment');
      assert(hasMark(marks, 'cm-md-tok-kw', 'SELECT'), lang + ' SELECT');
      assert(hasMark(marks, 'cm-md-tok-prop', '`id`'), lang + ' backtick prop');
      assert(hasMark(marks, 'cm-md-tok-kw', 'FROM'), lang + ' FROM');
      assert(hasMark(marks, 'cm-md-tok-kw', 'WHERE'), lang + ' WHERE');
      assert(hasMark(marks, 'cm-md-tok-num', '18'), lang + ' num 18');
      assert(hasMark(marks, 'cm-md-tok-kw', 'AND'), lang + ' AND');
      assert(hasMark(marks, 'cm-md-tok-str', "'it''s ok'"), lang + ' doubled quote str');
      assert(hasMark(marks, 'cm-md-tok-kw', 'LIMIT'), lang + ' LIMIT');
      assert(hasMark(marks, 'cm-md-tok-num', '10'), lang + ' num 10');
    }
  });

  test('yaml / yml / toml / ini：高亮 section、key、值字符串、数字、布尔与注释', () => {
    const yamlMd = [
      'intro',
      '',
      '```yaml',
      '# app config',
      'enabled: true',
      'port: 8080',
      'name: "KiraKira" # title',
      'url: https://example.com#frag',
      '- item: false',
      '```',
    ].join('\n');
    for (const lang of ['yaml', 'yml', 'YAML']) {
      const md = yamlMd.replace('```yaml', '```' + lang);
      const { marks } = collectDecos(md, 0);
      assert(hasMark(marks, 'cm-md-tok-com', '# app config'), lang + ' comment');
      assert(hasMark(marks, 'cm-md-tok-prop', 'enabled'), lang + ' key enabled');
      assert(hasMark(marks, 'cm-md-tok-kw', 'true'), lang + ' bool true');
      assert(hasMark(marks, 'cm-md-tok-prop', 'port'), lang + ' key port');
      assert(hasMark(marks, 'cm-md-tok-num', '8080'), lang + ' num 8080');
      assert(hasMark(marks, 'cm-md-tok-str', '"KiraKira"'), lang + ' str');
      assert(hasMark(marks, 'cm-md-tok-com', '# title'), lang + ' inline comment');
      assert(!marks.some((m) => m.cls === 'cm-md-tok-com' && m.text.includes('#frag')), lang + ' url #frag not comment');
      assert(hasMark(marks, 'cm-md-tok-prop', 'item'), lang + ' list item key');
      assert(hasMark(marks, 'cm-md-tok-kw', 'false'), lang + ' list item bool');
    }

    const tomlMd = [
      'intro',
      '',
      '```toml',
      '[server]',
      'host = "127.0.0.1" # local',
      'retries = -3',
      'tls = true',
      '```',
    ].join('\n');
    const tomlRes = collectDecos(tomlMd, 0);
    assert(hasMark(tomlRes.marks, 'cm-md-tok-kw', '[server]'), 'toml section');
    assert(hasMark(tomlRes.marks, 'cm-md-tok-prop', 'host'), 'toml key');
    assert(hasMark(tomlRes.marks, 'cm-md-tok-str', '"127.0.0.1"'), 'toml str');
    assert(hasMark(tomlRes.marks, 'cm-md-tok-com', '# local'), 'toml inline com');
    assert(hasMark(tomlRes.marks, 'cm-md-tok-num', '-3'), 'toml neg num');
    assert(hasMark(tomlRes.marks, 'cm-md-tok-kw', 'true'), 'toml bool');

    const iniMd = [
      'intro',
      '',
      '```ini',
      '; ini comment',
      '[database]',
      'pool_size = 16 ; max',
      'readonly = off',
      '```',
    ].join('\n');
    const iniRes = collectDecos(iniMd, 0);
    assert(hasMark(iniRes.marks, 'cm-md-tok-com', '; ini comment'), 'ini semicolon comment');
    assert(hasMark(iniRes.marks, 'cm-md-tok-kw', '[database]'), 'ini section');
    assert(hasMark(iniRes.marks, 'cm-md-tok-prop', 'pool_size'), 'ini key');
    assert(hasMark(iniRes.marks, 'cm-md-tok-num', '16'), 'ini num');
    assert(hasMark(iniRes.marks, 'cm-md-tok-com', '; max'), 'ini inline semicolon comment');
    assert(hasMark(iniRes.marks, 'cm-md-tok-kw', 'off'), 'ini bool off');
  });

  test('现有 javascript 围栏不触发额外 token/diff 装饰，保留围栏结构', () => {
    const md = ['intro', '', '```javascript', 'const a = 1;', 'return a + 2;', '```'].join('\n');
    const { marks, lines } = collectDecos(md, 0);
    assert(!marks.some((m) => m.cls.startsWith('cm-md-tok-')), 'js must not emit extra tok marks');
    assert(!lines.some((l) => l.cls.includes('cm-md-diff-')), 'js must not emit diff line classes');
    assert(hasLine(lines, 'cm-md-fence-line', 'const a = 1;'));
    assert(hasLine(lines, 'cm-md-fence-first', 'const a = 1;'));
    assert(hasLine(lines, 'cm-md-fence-last', 'return a + 2;'));
  });

  test('超长行（>2000 字符）跳过高亮，不抛错且耗时极低', () => {
    const huge = 'SELECT ' + 'x'.repeat(2100) + ' FROM t;';
    const md = ['intro', '', '```sql', huge, 'SELECT 1;', '```'].join('\n');
    const t0 = Date.now();
    const { marks } = collectDecos(md, 0);
    const dt = Date.now() - t0;
    assert(dt < 1000, 'huge line took too long: ' + dt + 'ms');
    assert(!marks.some((m) => m.cls.startsWith('cm-md-tok-') && m.from < md.indexOf('SELECT 1;')));
    assert(hasMark(marks, 'cm-md-tok-kw', 'SELECT'));
    assert(hasMark(marks, 'cm-md-tok-num', '1'));
  });

  test('新增 liveTheme 规则零硬编码色号且引用变量均存在于 styles.css', () => {
    const mdSrc = fs.readFileSync(path.join(root, 'renderer', 'md-editor.js'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(root, 'renderer', 'styles.css'), 'utf8');
    const start = mdSrc.indexOf("'.cm-line.cm-md-fence-line.cm-md-diff-add::before'");
    const end = mdSrc.indexOf("'.cm-md-tok-flag, .cm-md-tok-flag span'");
    assert(start >= 0 && end > start, 'liveTheme extra highlight rules missing');
    const block = mdSrc.slice(start, end + 80);
    assert(block.includes('.cm-line.cm-md-diff-add span'), 'diff line must override nested CM6 monospace span');
    assert(block.includes('.cm-md-tok-kw span'), 'token class must override nested CM6 monospace span');
    assert(!/#[0-9a-fA-F]{3,8}\b/.test(block), 'hardcoded hex found in new liveTheme block:\n' + block);
    const vars = [...new Set([...block.matchAll(/var\((--[a-zA-Z0-9-]+)\)/g)].map((m) => m[1]))];
    assert(vars.length >= 10, 'expected CSS vars in new rules');
    for (const v of vars) {
      assert(new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:').test(cssSrc), 'missing CSS var in styles.css: ' + v);
    }
  });

  console.log('md-live-highlight: ' + passed + ' passed / 0 failed');
} finally {
  w.close();
}
