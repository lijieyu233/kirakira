// tests/reader-companion.test.js —— 伴读目录绑定、安全防穿越、index.md 锚点追加、5000 笔记上限、MD/DOCX 防套娃自扫、AI 工具衔接
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { webcrypto } = require('crypto');
const { JSDOM } = require('jsdom');

const workspace = require('../src/main/reader/reader-workspace');
const notes = require('../src/main/reader/reader-notes');
const companion = require('../src/main/reader/reader-companion');
const toolRouter = require('../src/main/ai/ai-tool-router');
const workbenchTools = require('../renderer/ai-workbench-tools');

const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'myide-reader-companion-')));
let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log('PASS ' + name);
}

(async () => {
  try {
    const libRoot = path.join(temp, '书库');
    fs.mkdirSync(libRoot, { recursive: true });
    fs.writeFileSync(path.join(libRoot, '深入理解系统架构.md'), '# 第一章 引言\n\n架构设计正文。\n\n## 1.1 核心原则\n\n高内聚低耦合。\n');
    fs.writeFileSync(path.join(libRoot, '设计说明书.docx'), 'PK\x03\x04dummy-docx');
    fs.writeFileSync(path.join(libRoot, '随笔.txt'), '第一章 开始\n内容');

    // 1. 书架扫描支持 MD + DOCX
    let scanRes = await workspace.scan(libRoot, [], { includePdf: true, includeMd: true, includeDocx: true });
    await workspace.save(libRoot, scanRes.books, {}, scanRes.version);
    const mdBook = scanRes.books.find((b) => b.kind === 'markdown');
    const docxBook = scanRes.books.find((b) => b.kind === 'docx');
    const txtBook = scanRes.books.find((b) => b.kind === 'text');

    await test('书架扫描识别 MD 与 DOCX 并赋予正确 kind', async () => {
      assert(mdBook, '应扫描出 Markdown 书籍');
      assert(docxBook, '应扫描出 DOCX 书籍');
      assert(txtBook, '应扫描出 TXT 书籍');
      assert.equal(scanRes.books.length, 3);
    });

    // 2. 安全规整书名与 Windows 保留名防护
    await test('书名安全规整去除非法字符并避开 Windows 保留名', async () => {
      assert.equal(companion.sanitizeBookFolderName('深入理解：系统*架构?.md', 'id1'), '深入理解：系统 架构');
      assert.equal(companion.sanitizeBookFolderName('CON', 'id2'), 'CON_book');
      assert.equal(companion.sanitizeBookFolderName('   ...   ', 'abcdef123456'), 'book-abcdef12');
    });

    // 3. 自动创建默认伴读目录与 index.md（含 YAML Frontmatter，不覆盖已有内容）
    await test('默认伴读目录生成 <书库>/阅读笔记/<书名>/index.md 且不覆盖已有内容', async () => {
      const binding = await companion.getBinding(libRoot, mdBook.id);
      assert(binding.dir.startsWith(path.join(libRoot, '阅读笔记')));
      assert.equal(binding.isCustom, false);
      assert(fs.existsSync(binding.indexFile));
      const initial = fs.readFileSync(binding.indexFile, 'utf8');
      assert(initial.startsWith('---\n'), '含 YAML Frontmatter');
      assert(initial.includes('book_id:'), '含 book_id 字段');
      assert(initial.includes('source:'), '含原书路径');

      const customMarker = '\n用户手写笔记绝不可被覆盖\n';
      await companion.writeFile(libRoot, mdBook.id, 'index.md', initial + customMarker);
      await companion.getBinding(libRoot, mdBook.id, { ensure: true });
      const after = (await companion.readFile(libRoot, mdBook.id, 'index.md')).content;
      assert(after.includes('用户手写笔记绝不可被覆盖'));
    });

    // 4. appendExcerpt 写入带 kira-book:// 锚点的摘录
    await test('appendExcerpt 追加带 kira-book:// 回跳锚点且保留历史内容', async () => {
      const appRes = await companion.appendExcerpt(libRoot, mdBook.id, {
        quote: '高内聚低耦合是模块化设计的基础。',
        note: '架构评审重点关注边界清晰度。',
        chapterTitle: '1.1 核心原则',
        ch: 1,
        block: 3,
      });
      assert.equal(appRes.relPath, 'index.md');
      assert.equal(appRes.anchorUrl, `kira-book://${mdBook.id}?ch=1&block=3`);
      const content = (await companion.readFile(libRoot, mdBook.id, 'index.md')).content;
      assert(content.includes('> 高内聚低耦合是模块化设计的基础。'));
      assert(content.includes(`[定位原文 · 1.1 核心原则](kira-book://${mdBook.id}?ch=1&block=3)`));
      assert(content.includes('用户手写笔记绝不可被覆盖'));
    });

    // 5. 多文件 CRUD（.md / .drawio）+ index.md 置顶 + 禁止删除 index.md
    await test('伴读目录多文件 CRUD、drawio 模板生成、index.md 置顶与删除保护', async () => {
      const mdNew = await companion.createFile(libRoot, mdBook.id, '架构拆解', 'md');
      assert.equal(mdNew.relPath, '架构拆解.md');
      const drawNew = await companion.createFile(libRoot, mdBook.id, '模块关系', 'drawio');
      assert.equal(drawNew.relPath, '模块关系.drawio');
      assert(drawNew.content.includes('<mxfile') && drawNew.content.includes('<mxGraphModel'));

      await assert.rejects(() => companion.createFile(libRoot, mdBook.id, '架构拆解.md', 'md'), /已存在/);

      const listed = await companion.listFiles(libRoot, mdBook.id);
      assert.equal(listed.files[0].relPath, 'index.md', 'index.md 必须置顶');
      assert(listed.files.some((f) => f.relPath === '架构拆解.md'));
      assert(listed.files.some((f) => f.relPath === '模块关系.drawio'));

      await companion.writeFile(libRoot, mdBook.id, '架构拆解.md', '# 更新后的拆解\n内容');
      assert.match((await companion.readFile(libRoot, mdBook.id, '架构拆解.md')).content, /更新后的拆解/);

      await assert.rejects(() => companion.deleteFile(libRoot, mdBook.id, 'index.md'), /不可删除/);
      await companion.deleteFile(libRoot, mdBook.id, '架构拆解.md');
      const listedAfter = await companion.listFiles(libRoot, mdBook.id);
      assert(!listedAfter.files.some((f) => f.relPath === '架构拆解.md'));
    });

    // 6. 路径穿越与越界写入严格拦截
    await test('严格拦截路径穿越、绝对路径与非法扩展名', async () => {
      await assert.rejects(() => companion.readFile(libRoot, mdBook.id, '../outside.md'), /非法片段|越界/);
      await assert.rejects(() => companion.readFile(libRoot, mdBook.id, '..\\outside.md'), /非法片段|越界/);
      await assert.rejects(() => companion.writeFile(libRoot, mdBook.id, '../hack.md', 'x'), /非法片段|越界/);
      await assert.rejects(() => companion.writeFile(libRoot, mdBook.id, path.join(temp, 'abs.md'), 'x'), /相对路径/);
      await assert.rejects(() => companion.writeFile(libRoot, mdBook.id, 'bad.exe', 'x'), /仅允许写入/);
      await assert.rejects(() => companion.deleteFile(libRoot, mdBook.id, '../outside.md'), /非法片段|越界/);
      await assert.rejects(() => companion.getBinding(libRoot, '../escape'), /无效的书籍标识/);
    });

    // 7. 换绑自定义目录 & 修改默认伴读总根 + 排除自扫套娃
    await test('换绑自定义目录与书架扫描自动排除伴读目录（防自扫套娃）', async () => {
      const customInLib = path.join(libRoot, '我的外部笔记仓');
      const bound = await companion.setBinding(libRoot, docxBook.id, customInLib);
      assert.equal(bound.isCustom, true);
      assert.equal(path.resolve(bound.dir), path.resolve(customInLib));
      await companion.createFile(libRoot, docxBook.id, '术语速查.md', 'md', '# 术语\n不应扫进书架');

      // 再次全量开启 includeMd 扫描：既不扫入 <书库>/阅读笔记，也不扫入已绑定的 customInLib！
      const rescan = await workspace.scan(libRoot, [], { includePdf: true, includeMd: true, includeDocx: true });
      const paths = rescan.books.map((b) => b.relativePath);
      assert(!paths.some((p) => p.includes('阅读笔记')), '不应把默认伴读目录扫进书架');
      assert(!paths.some((p) => p.includes('我的外部笔记仓')), '不应把单书换绑伴读目录扫进书架');
      assert.equal(rescan.books.length, 3, '书架数量保持 3 本无套娃');

      // 切换默认伴读总根
      const customRoot = path.join(temp, 'ObsidianVault');
      const defRes = await companion.setDefaultRoot(libRoot, customRoot);
      assert.equal(path.resolve(defRes.effectiveDefaultRoot), path.resolve(customRoot));
      const txtBinding = await companion.getBinding(libRoot, txtBook.id);
      assert(path.resolve(txtBinding.dir).startsWith(path.resolve(customRoot)), '新书自动落到自定义伴读总根');
    });

    // 8. 笔记上限提升至 5000 条、单文件 32MB
    await test('每书笔记上限提升至 5000 条（超 200 条通过，5001 条拒绝）', async () => {
      assert.equal(notes.MAX_NOTES, 5000);
      assert.equal(notes.MAX_BYTES, 32 * 1024 * 1024);
      const makeNote = (i) => ({
        id: 'n-' + i,
        kind: 'note',
        title: '笔记 ' + i,
        body: '内容 ' + i,
        quote: '',
        source: { index: 0, version: 'v1', chapterTitle: '第一章', anchor: { block: 0, fraction: 0 } },
        created: i + 1,
        updated: i + 1,
      });
      const batch350 = Array.from({ length: 350 }, (_, i) => makeNote(i));
      const cur = await notes.read(libRoot, txtBook.id);
      const saved = await notes.save(libRoot, txtBook.id, batch350, cur.version);
      assert(saved.version);
      const readBack = await notes.read(libRoot, txtBook.id);
      assert.equal(readBack.notes.length, 350);

      const overLimit = Array.from({ length: 5001 }, (_, i) => makeNote(i));
      assert.throws(() => notes.validate(overLimit), /5000/);
    });

    // 9. 阅读域 AI 工具注册与 ReadingSpace 兼容衔接
    await test('阅读域 AI 伴读工具注册与 ReadingSpace 兼容执行', async () => {
      const readerKit = toolRouter.TOOLKIT_CATALOG.reader;
      assert(readerKit.readOnlyTools.includes('reader_companion_list'));
      assert(readerKit.readOnlyTools.includes('reader_companion_read'));
      assert(readerKit.tools.some((t) => t.function.name === 'reader_companion_write'));
      assert(workbenchTools.has('reader_companion_list'));
      assert(workbenchTools.has('reader_companion_read'));
      assert(workbenchTools.has('reader_companion_write'));

      const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://test.local', runScripts: 'outside-only' });
      const w = dom.window;
      let registered = null;
      let refreshedFile = null;
      w.AiWorkbench = {
        register(name, impl) { registered = { name, impl }; },
        observe(_mod, data) { return { ok: true, ...data }; },
        fail(code, msg) { throw Object.assign(Error(msg), { code }); },
        page: () => ({ id: 'reader' }),
      };
      w.Viewer = { activeTab: null };
      w.ReadingSpace = {
        isActive: () => true,
        activeTab: () => ({
          path: path.join(libRoot, '深入理解系统架构.md'),
          readerInfo: { title: '系统架构', chapters: [{ id: 0, title: '第一章 引言' }, { id: 1, title: '1.1 核心原则' }] },
        }),
        refreshCompanion: (f) => { refreshedFile = f; },
        showShelf() {},
      };
      w.Reader = {
        ensureWorkspace: async () => {},
        workbenchState: () => ({ page: 'reader' }),
        state: () => ({ kind: 'markdown', index: 0, total: 2, bookmarks: [] }),
        notesContext: () => ({ root: libRoot, book: mdBook.id, index: 0, chapterTitle: '第一章 引言' }),
        sync: async () => {},
      };
      w.myIDE = {
        reader: {
          companionListFiles: async (...args) => ({ ok: true, ...(await companion.listFiles(...args)) }),
          companionReadFile: async (...args) => ({ ok: true, ...(await companion.readFile(...args)) }),
          companionWriteFile: async (...args) => ({ ok: true, ...(await companion.writeFile(...args)) }),
          companionCreateFile: async (...args) => ({ ok: true, ...(await companion.createFile(...args)) }),
        },
      };
      w.eval(fs.readFileSync(path.join(__dirname, '../renderer/ai-workbench-reader.js'), 'utf8'));

      // 验证 reader_read(toc) 从 ReadingSpace 正常读取目录（修复 Viewer.activeTab 为空时的空目录 Bug）
      const tocRes = await registered.impl.operate({ name: 'reader_read', args: { query: 'toc' } });
      assert.equal(tocRes.chapters.length, 2);
      assert.equal(tocRes.chapters[1].title, '1.1 核心原则');

      // 验证 AI 通过 companion 工具创建、读写伴读文件并通知刷新
      const wRes = await registered.impl.operate({
        name: 'reader_companion_write',
        args: { path: 'ai-summary.md', content: '# AI 精讲\n重点结论', mode: 'create' },
      });
      assert.equal(wRes.ok, true);
      assert.equal(refreshedFile, 'ai-summary.md');

      const rRes = await registered.impl.operate({
        name: 'reader_companion_read',
        args: { path: 'ai-summary.md' },
      });
      assert(rRes.content.includes('重点结论'));

      const lRes = await companion.listFiles(libRoot, mdBook.id);
      assert(lRes.files.some((f) => f.relPath === 'ai-summary.md'));
      dom.window.close();
    });

    // 10. 多级子目录、稳定排序（绝不因 mtimeMs 跳动）、重命名与换绑迁移/恢复默认目录
    await test('多级子目录 CRUD、重命名、安全越界拦截与稳定排序（保存不跳动）', async () => {
      const f1 = await companion.createFolder(libRoot, mdBook.id, '02-专题拆解');
      assert.equal(f1.relPath, '02-专题拆解');
      const f2 = await companion.createFolder(libRoot, mdBook.id, '01-章节笔记');
      assert.equal(f2.relPath, '01-章节笔记');
      const nestedMd = await companion.createFile(libRoot, mdBook.id, '01-章节笔记/第1章.md', 'md', '# 第1章\n初始内容');
      assert.equal(nestedMd.relPath, '01-章节笔记/第1章.md');
      assert(nestedMd.version, '创建文件返回 version');

      await companion.createFile(libRoot, mdBook.id, 'beta.md', 'md', '# beta');
      await companion.createFile(libRoot, mdBook.id, 'alpha.md', 'md', '# alpha');

      const beforeWrite = await companion.listFiles(libRoot, mdBook.id);
      assert(Array.isArray(beforeWrite.tree), 'listFiles 应返回完整目录树 tree');
      assert.equal(beforeWrite.tree[0].relPath, 'index.md', 'tree 首项必须是 index.md');
      assert.equal(beforeWrite.tree[1].type, 'dir');
      assert.equal(beforeWrite.tree[1].name, '01-章节笔记', '文件夹排在文件前且按名称升序');
      assert.equal(beforeWrite.tree[2].name, '02-专题拆解');
      const rootOrderBefore = beforeWrite.tree.map((n) => `${n.type}:${n.name}`);

      // 修改靠后的 beta.md，断言文件树顺序 100% 稳定不因 mtimeMs 跳到前面
      await new Promise((r) => setTimeout(r, 25));
      const wr = await companion.writeFile(libRoot, mdBook.id, 'beta.md', '# beta updated');
      assert(wr.version, 'writeFile 应返回新 version');
      const afterWrite = await companion.listFiles(libRoot, mdBook.id);
      const rootOrderAfter = afterWrite.tree.map((n) => `${n.type}:${n.name}`);
      assert.deepEqual(rootOrderAfter, rootOrderBefore, '保存文件后目录树顺序必须完全稳定不跳动');

      // 重命名文件与文件夹 + 拦截 index.md 重命名与越界路径
      const renFile = await companion.renameEntry(libRoot, mdBook.id, '01-章节笔记/第1章.md', '01-章节笔记/第一章-精读.md');
      assert.equal(renFile.relPath, '01-章节笔记/第一章-精读.md');
      const renDir = await companion.renameEntry(libRoot, mdBook.id, '02-专题拆解', '02-架构专题');
      assert.equal(renDir.relPath, '02-架构专题');
      await assert.rejects(() => companion.renameEntry(libRoot, mdBook.id, 'index.md', 'other.md'), /不可重命名/);
      await assert.rejects(() => companion.renameEntry(libRoot, mdBook.id, '02-架构专题', '../escape'), /非法/);
      await assert.rejects(() => companion.createFolder(libRoot, mdBook.id, '../evil-dir'), /非法/);
      await assert.rejects(() => companion.renameEntry(libRoot, mdBook.id, '02-架构专题', '02-架构专题/sub'), /自身子目录/);

      await companion.deleteFolder(libRoot, mdBook.id, '02-架构专题');
      const afterDel = await companion.listFiles(libRoot, mdBook.id);
      assert(!afterDel.folders.some((d) => d.relPath === '02-架构专题'));
    });

    await test('换绑目录支持迁移旧笔记（不覆盖目标同名文件）及恢复默认目录', async () => {
      const idxBefore = (await companion.readFile(libRoot, mdBook.id, 'index.md')).content;
      await companion.writeFile(libRoot, mdBook.id, 'index.md', idxBefore + '\n迁移前手写标记-MIGRATE-OK\n');
      const migrateDst = path.join(temp, 'MigratedNotes');
      fs.mkdirSync(migrateDst, { recursive: true });
      fs.writeFileSync(path.join(migrateDst, 'alpha.md'), '目标目录已有同名文件不可覆盖');

      const bound = await companion.setBinding(libRoot, mdBook.id, migrateDst, { migrateExisting: true });
      assert.equal(bound.isCustom, true);
      assert(bound.migratedCount >= 2, '应迁移原伴读目录已有笔记');
      assert(bound.skippedCount >= 1, '目标已存在同名文件应跳过不覆盖');
      assert.equal(fs.readFileSync(path.join(migrateDst, 'alpha.md'), 'utf8'), '目标目录已有同名文件不可覆盖');
      assert(fs.existsSync(path.join(migrateDst, '01-章节笔记', '第一章-精读.md')), '子目录及嵌套文件也应完整迁移');
      assert(fs.readFileSync(path.join(migrateDst, 'index.md'), 'utf8').includes('迁移前手写标记-MIGRATE-OK'), '原 index.md 内容完整迁移');

      // 恢复默认目录
      const reset = await companion.setBinding(libRoot, mdBook.id, '');
      assert.equal(reset.isCustom, false, '传空串应恢复默认伴读目录');
    });

    console.log(`结果: ${passed} 通过, 0 失败`);
  } finally {
    assert.equal(path.dirname(temp), fs.realpathSync.native(os.tmpdir()));
    assert(path.basename(temp).startsWith('myide-reader-companion-'));
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
