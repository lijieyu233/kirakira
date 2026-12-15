// tests/reader-p2-engines.test.js —— 阅读空间 V2 P2 三大底层引擎单元测试
// 覆盖：全书 BM25 跨章检索与锚点/缓存复用、伴读提示词模板 CRUD/排序/重置、双语翻译缓存/并发限流/跳过/取消
// 运行：node tests/reader-p2-engines.test.js
'use strict';

const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const searchIndex = require('../src/main/reader/reader-search-index');
const readerPrompts = require('../src/main/reader/reader-prompts');
const translateCache = require('../src/main/reader/reader-translate-cache');

const tempRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'myide-reader-p2-engines-')));

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('PASS ' + name);
  } catch (err) {
    failed++;
    console.error('FAIL ' + name, '->', err && err.stack ? err.stack : err);
  }
}

(async () => {
  try {
    // =========================================================================
    // 一、全书全文/章节检索索引引擎 (reader-search-index.js)
    // =========================================================================
    const sampleBookId = 'book-arch-001';
    const sampleChapters = [
      {
        index: 0,
        title: '第一章 分布式系统基础',
        pageStart: 1,
        pageEnd: 4,
        text: [
          '分布式系统由多台通过网络通信的节点协同工作构成，核心挑战是部分故障与网络分区。',
          '在工程实践中，我们需要区分强一致性与最终一致性，并根据业务容忍度权衡 CAP 定理。',
          '分布式一致性协议如 Raft 和 Paxos 通过日志复制保证多副本状态机达成共识。',
          '高可用架构还需要考虑超时控制、重试退避以及熔断降级机制。',
        ].join('\n\n'),
      },
      {
        index: 1,
        title: '第二章 检索算法与 BM25 相关性评分',
        pageStart: 5,
        pageEnd: 8,
        text: [
          'Inverted index allows millisecond full-text lookup across thousands of paragraphs in local ebooks.',
          'BM25 ranking balances term frequency saturation with document length normalization (k1=1.5, b=0.75).',
          '对于中文检索，如果某段落零散提及「分布式」部署与「一次性」校验、以及「式一」样式配置，虽含多个 2-gram 碎片但并非完整术语。',
          '长段落摘录测试：' + '背景说明文字。'.repeat(28) + '核心关键词「倒排索引压缩编码」出现在段落后半段，应当被精准截取到摘要窗口中央位置。' + '尾部补充内容。'.repeat(20),
        ].join('\n\n'),
      },
      {
        index: 2,
        title: '第三章 数据结构与红黑树',
        // 故意不传 pageStart/pageEnd，验证默认页码兜底与锚点格式严格合规
        text: '红黑树是一种自平衡二叉查找树，通过颜色约束维持近似平衡。\n\nB+ 树在数据库磁盘索引中更加常见。',
      },
    ];

    await test('检索索引：中英文混合分词、BM25 跨章排序与精准子串加权', () => {
      const idx = searchIndex.buildBookIndex({
        bookId: sampleBookId,
        chapters: sampleChapters,
        fileMtime: 1700000000000,
        fileSize: 40960,
      });
      assert.equal(idx.docCount, 10);

      // 1. 中文精准短语应高于零散 2-gram 重叠
      const zhHits = searchIndex.searchBook(idx, '分布式一致性');
      assert(zhHits.length >= 2, '应跨章命中多条结果');
      assert.equal(zhHits[0].chapterIndex, 0);
      assert.equal(zhHits[0].blockIndex, 2);
      assert(zhHits[0].score > zhHits[1].score, '精准短语段落得分应高于仅含片段的段落');

      // 2. 英文词条 + 数字混合检索
      const enHits = searchIndex.searchBook(idx, 'BM25 ranking normalization');
      assert(enHits.length >= 1);
      assert.equal(enHits[0].chapterIndex, 1);
      assert.equal(enHits[0].blockIndex, 1);
      assert.equal(enHits[0].chapterTitle, '第二章 检索算法与 BM25 相关性评分');

      // 3. 中英混合查询
      const mixHits = searchIndex.searchBook(idx, 'Raft 日志复制');
      assert(mixHits.length >= 1);
      assert.equal(mixHits[0].chapterIndex, 0);
      assert.equal(mixHits[0].blockIndex, 2);

      // 4. 单字中文查询兜底召回
      const singleCharHits = searchIndex.searchBook(idx, '树');
      assert(singleCharHits.length >= 2);
      assert(singleCharHits.every((h) => h.chapterIndex === 2));
    });

    await test('检索索引：锚点 URI 严格格式、页码推算、章节过滤与摘要截断', () => {
      const idx = searchIndex.buildBookIndex(sampleBookId, sampleChapters, { fileMtime: 100, fileSize: 200 });

      // 验证 anchorUri 严格匹配 kira-book://<bookId>?ch=<idx>&block=<bIdx>&page=<pNum>
      const allHits = searchIndex.searchBook(idx, '索引', { limit: 10 });
      assert(allHits.length >= 1);
      for (const hit of allHits) {
        assert.match(hit.anchorUri, /^kira-book:\/\/book-arch-001\?ch=\d+&block=\d+&page=\d+$/);
        assert.equal(
          hit.anchorUri,
          `kira-book://${sampleBookId}?ch=${hit.chapterIndex}&block=${hit.blockIndex}&page=${hit.page}`
        );
        assert(Number.isSafeInteger(hit.page) && hit.page >= 1);
      }

      // pageStart/pageEnd 区间推算
      const ch0First = searchIndex.searchBook(idx, '网络分区', { chapterIndex: 0 });
      assert.equal(ch0First.length, 1);
      assert.equal(ch0First[0].page, 1);
      const ch0Last = searchIndex.searchBook(idx, '熔断降级', { chapterIndex: 0 });
      assert.equal(ch0Last.length, 1);
      assert.equal(ch0Last[0].page, 4);

      // 无 pageStart 时按 chapterIndex + 1 兜底，锚点依然带有效 page
      const ch2Hit = searchIndex.searchBook(idx, '红黑树');
      assert.equal(ch2Hit[0].chapterIndex, 2);
      assert.equal(ch2Hit[0].page, 3);
      assert.equal(ch2Hit[0].anchorUri, `kira-book://${sampleBookId}?ch=2&block=0&page=3`);

      // chapterIndex 限定章节 + limit 限制 + snippetChars 围绕关键词截断
      const filtered = searchIndex.searchBook(idx, '倒排索引压缩编码', { chapterIndex: 1, limit: 3, snippetChars: 60 });
      assert.equal(filtered.length, 1);
      assert.equal(filtered[0].chapterIndex, 1);
      assert(filtered[0].snippet.length <= 60, `摘要长度 ${filtered[0].snippet.length} 不应超过 60`);
      assert(filtered[0].snippet.includes('倒排索引压缩编码'), '摘要应围绕命中词居中截取');
      assert(filtered[0].snippet.startsWith('…') && filtered[0].snippet.endsWith('…'));

      // 空查询返回空数组
      assert.deepEqual(searchIndex.searchBook(idx, '   '), []);
    });

    await test('检索索引：磁盘缓存持久化、内存/磁盘毫秒级复用与 mtime/size 变更失效', () => {
      const idxCacheDir = path.join(tempRoot, 'idx-cache');
      searchIndex.clearMemoryCache();

      let buildCalls = 0;
      const chaptersFactory = () => {
        buildCalls++;
        return sampleChapters;
      };

      // 首次构建并落盘 <cacheDir>/<bookId>.idx.json
      const r1 = searchIndex.getOrBuildIndex({
        bookId: sampleBookId,
        chapters: chaptersFactory,
        cacheDir: idxCacheDir,
        fileMtime: 1711111111000,
        fileSize: 8888,
      });
      assert.equal(r1.fromCache, false);
      assert.equal(r1.cacheSource, 'build');
      assert.equal(buildCalls, 1);
      const expectedFile = path.join(idxCacheDir, `${sampleBookId}.idx.json`);
      assert(fs.existsSync(expectedFile), '索引缓存文件应按 <bookId>.idx.json 落盘');

      // 同进程复用内存缓存（不调用 chaptersFactory）
      const r2 = searchIndex.getOrBuildIndex({
        bookId: sampleBookId,
        chapters: chaptersFactory,
        cacheDir: idxCacheDir,
        fileMtime: 1711111111000,
        fileSize: 8888,
      });
      assert.equal(r2.fromCache, true);
      assert.equal(r2.cacheSource, 'memory');
      assert.equal(buildCalls, 1);

      // 清空内存缓存后，从磁盘反序列化复用且毫秒级完成
      searchIndex.clearMemoryCache();
      const t0 = Date.now();
      const r3 = searchIndex.getOrBuildIndex({
        bookId: sampleBookId,
        chapters: chaptersFactory,
        cacheDir: idxCacheDir,
        fileMtime: 1711111111000,
        fileSize: 8888,
      });
      const elapsedMs = Date.now() - t0;
      assert.equal(r3.fromCache, true);
      assert.equal(r3.cacheSource, 'disk');
      assert.equal(buildCalls, 1);
      assert(elapsedMs < 200, `磁盘缓存复用应毫秒级完成，实测 ${elapsedMs}ms`);
      assert.equal(searchIndex.searchBook(r3.index, 'Raft')[0].chapterIndex, 0);

      // fileMtime 或 fileSize 变化时触发重建
      const r4 = searchIndex.getOrBuildIndex({
        bookId: sampleBookId,
        chapters: chaptersFactory,
        cacheDir: idxCacheDir,
        fileMtime: 1711111119999,
        fileSize: 8888,
      });
      assert.equal(r4.fromCache, false);
      assert.equal(buildCalls, 2);

      // 缓存损坏时自动兜底重建不崩溃
      searchIndex.clearMemoryCache();
      fs.writeFileSync(expectedFile, '{corrupt json', 'utf8');
      const r5 = searchIndex.getOrBuildIndex({
        bookId: sampleBookId,
        chapters: chaptersFactory,
        cacheDir: idxCacheDir,
        fileMtime: 1711111119999,
        fileSize: 8888,
      });
      assert.equal(r5.fromCache, false);
      assert.equal(buildCalls, 3);

      // 非法 bookId 路径穿越拦截
      assert.throws(() => searchIndex.getCacheFilePath(idxCacheDir, '../escape'), /无效/);
    });

    // =========================================================================
    // 二、可自定义 AI 伴读提示词模板服务 (reader-prompts.js)
    // =========================================================================
    await test('伴读提示词：内置 6 套默认模板完整、字段规范且深拷贝隔离', () => {
      const defaults = readerPrompts.getBuiltinDefaults();
      assert.equal(defaults.length, 6);
      assert.deepEqual(
        defaults.map((t) => t.name),
        [
          '精讲拆解',
          '章节核心总结',
          '概念关系图（直出 .drawio 到伴读目录）',
          '专题笔记沉淀（直出 .md 到伴读目录）',
          '双语精译与长难句解析',
          '费曼自测出题',
        ]
      );
      assert.deepEqual(
        defaults.map((t) => t.outputTarget),
        ['chat', 'append_index', 'new_drawio', 'new_md', 'chat', 'chat']
      );
      for (const tpl of defaults) {
        assert.equal(tpl.builtin, true);
        assert.equal(tpl.enabled, true);
        assert(typeof tpl.id === 'string' && tpl.id.length > 0);
        assert(typeof tpl.icon === 'string' && tpl.icon.length > 0);
        assert(typeof tpl.prompt === 'string' && tpl.prompt.trim().length > 10);
      }

      // 深拷贝隔离：修改副本不影响内置模板
      defaults[0].name = '被篡改';
      assert.equal(readerPrompts.getBuiltinDefaults()[0].name, '精讲拆解');
    });

    await test('伴读提示词：CRUD / 排序 / 禁用筛选 / 重置 / 原子持久化与损坏保护', () => {
      const promptFile = path.join(tempRoot, 'config', 'reader-prompts.json');

      // 初始未落盘时 list 返回 6 套默认模板
      const initial = readerPrompts.list(promptFile);
      assert.equal(initial.length, 6);
      assert.equal(fs.existsSync(promptFile), false);

      // add 新增自定义模板并原子落盘
      const added = readerPrompts.add(promptFile, {
        id: 'critic_review',
        name: '批判性追问',
        icon: 'flame',
        prompt: '请针对《{{book_title}}》{{chapter_title}}提出 3 个反方质疑，并附 {{anchor_uri}}。',
        outputTarget: 'new_md',
      });
      assert.equal(added.template.id, 'critic_review');
      assert.equal(added.template.builtin, false);
      assert.equal(added.template.enabled, true);
      assert.equal(added.templates.length, 7);
      assert(fs.existsSync(promptFile), 'add 后应原子写入 JSON 文件');

      // 确认无残留 .tmp 文件
      const cfgFiles = fs.readdirSync(path.dirname(promptFile));
      assert(!cfgFiles.some((f) => f.endsWith('.tmp')), '原子写入后不应残留临时文件');

      // update 修改自定义模板与内置模板（不可伪造 builtin 标志）
      const updCustom = readerPrompts.update(promptFile, 'critic_review', {
        name: '批判性追问 V2',
        outputTarget: 'append_index',
        builtin: true,
      });
      assert.equal(updCustom.template.name, '批判性追问 V2');
      assert.equal(updCustom.template.outputTarget, 'append_index');
      assert.equal(updCustom.template.builtin, false);

      const updBuiltin = readerPrompts.update(promptFile, 'feynman_quiz', {
        enabled: false,
        prompt: '自定义费曼出题模板：{{chapter_title}}',
      });
      assert.equal(updBuiltin.template.enabled, false);
      assert.equal(updBuiltin.template.builtin, true);

      // includeDisabled: false 仅返回启用项
      const enabledOnly = readerPrompts.list(promptFile, { includeDisabled: false });
      assert.equal(enabledOnly.length, 6);
      assert(!enabledOnly.some((t) => t.id === 'feynman_quiz'));

      // reorder 重排顺序（仅传部分 ID 时其余项按原序保底在末尾）
      const reordered = readerPrompts.reorder(promptFile, ['critic_review', 'concept_diagram', 'deep_explain']);
      assert.deepEqual(
        reordered.slice(0, 3).map((t) => t.id),
        ['critic_review', 'concept_diagram', 'deep_explain']
      );
      assert.equal(reordered.length, 7);
      // 重新从磁盘 list 确认持久化生效
      assert.equal(readerPrompts.list(promptFile)[0].id, 'critic_review');

      // delete 保护内置模板、允许删除自定义模板
      assert.throws(() => readerPrompts.delete(promptFile, 'deep_explain'), /不可删除/);
      const delRes = readerPrompts.delete(promptFile, 'critic_review');
      assert.equal(delRes.deletedId, 'critic_review');
      assert.equal(delRes.templates.length, 6);

      // 添加一个自定义模板后测试 resetDefaults({ keepCustom: true }) 与全量 resetDefaults()
      readerPrompts.add(promptFile, {
        id: 'keep_me',
        name: '保留我',
        prompt: '测试 {{book_title}}',
        outputTarget: 'chat',
      });
      const resetKeep = readerPrompts.resetDefaults(promptFile, { keepCustom: true });
      assert.equal(resetKeep.length, 7);
      assert.equal(resetKeep[0].id, 'deep_explain');
      assert.equal(resetKeep.find((t) => t.id === 'feynman_quiz').enabled, true);
      assert.equal(resetKeep[6].id, 'keep_me');

      const resetFull = readerPrompts.resetDefaults(promptFile);
      assert.equal(resetFull.length, 6);
      assert.deepEqual(
        resetFull.map((t) => t.id),
        readerPrompts.getBuiltinDefaults().map((t) => t.id)
      );

      // save 整表保存 + 非法 outputTarget 校验
      assert.throws(
        () => readerPrompts.save(promptFile, [{ ...resetFull[0], outputTarget: 'invalid_target' }]),
        /无效的输出目标/
      );
      const store = readerPrompts.createPromptStore(promptFile);
      assert.equal(store.list().length, 6);

      // 变量渲染（防止变量值中的 {{...}} 被二次替换）
      const rendered = readerPrompts.renderPrompt(resetFull[0], {
        book_title: '设计数据密集型应用',
        chapter_title: '第 5 章 复制',
        selection: '字面量 {{anchor_uri}} 不应被二次替换',
        anchor_uri: 'kira-book://ddia?ch=4&block=2&page=150',
      });
      assert(rendered.includes('《设计数据密集型应用》'));
      assert(rendered.includes('字面量 {{anchor_uri}} 不应被二次替换'));
      assert(rendered.includes('kira-book://ddia?ch=4&block=2&page=150'));

      // 损坏 JSON 文件不静默覆盖
      const backup = fs.readFileSync(promptFile, 'utf8');
      fs.writeFileSync(promptFile, '{broken-json', 'utf8');
      assert.throws(() => readerPrompts.list(promptFile), /无法解析/);
      assert.equal(fs.readFileSync(promptFile, 'utf8'), '{broken-json');
      fs.writeFileSync(promptFile, backup, 'utf8');
    });

    // =========================================================================
    // 三、沉浸式双语对照翻译服务引擎 (reader-translate-cache.js)
    // =========================================================================
    await test('双语翻译：内容哈希隔离、空行/纯数字/代码块跳过与正常英文不误杀', () => {
      const h1 = translateCache.computeParagraphHash('Hello world\r\n');
      const h2 = translateCache.computeParagraphHash('  Hello world  ');
      assert.equal(h1.length, 16);
      assert.match(h1, /^[0-9a-f]{16}$/);
      assert.equal(h1, h2, 'CRLF 与首尾空白归一化后哈希应一致');

      assert.notEqual(
        translateCache.buildCacheKey('Hello world', 'zh-CN'),
        translateCache.buildCacheKey('Hello world', 'ja-JP'),
        '不同目标语言缓存键应隔离'
      );

      // 应自动跳过
      assert.deepEqual(translateCache.shouldSkipTranslation('   \n\t  '), { skip: true, reason: 'empty' });
      assert.deepEqual(translateCache.shouldSkipTranslation('2026-12-15 3.14159 (100%)'), { skip: true, reason: 'numeric' });
      assert.deepEqual(translateCache.shouldSkipTranslation('```js\nconst a = 1;\n```'), { skip: true, reason: 'code' });
      assert.deepEqual(translateCache.shouldSkipTranslation('    const sum = (a, b) => a + b;\n    return sum(1, 2);'), { skip: true, reason: 'code' });
      assert.deepEqual(translateCache.shouldSkipTranslation('https://example.com/docs/api'), { skip: true, reason: 'code' });
      assert.deepEqual(translateCache.shouldSkipTranslation('{"alpha": 1, "beta": [2, 3]}'), { skip: true, reason: 'code' });
      assert.deepEqual(translateCache.shouldSkipTranslation('plain text', { isCode: true }), { skip: true, reason: 'code' });

      // 正常英文散文（即使含 function/class/return 等词）绝不误判为代码
      assert.deepEqual(
        translateCache.shouldSkipTranslation('In this function of society, the class structure eventually returns to equilibrium.'),
        { skip: false, reason: null }
      );
      assert.deepEqual(
        translateCache.shouldSkipTranslation('Distributed consensus protocols guarantee safety even under asynchronous networks.'),
        { skip: false, reason: null }
      );
    });

    await test('双语翻译：并发限流、缓存 0 开销命中、onProgress 实时进度与兜底接口支持', async () => {
      const trCacheDir = path.join(tempRoot, 'tr-cache');
      const bookId = 'book-en-001';
      translateCache.clearMemoryCache();

      const paragraphs = [
        '',
        '12345',
        '```python\ndef fib(n):\n    return n\n```',
        'First paragraph about distributed systems.',
        'Second paragraph about consensus algorithms.',
        'Third paragraph about storage engines.',
        'Fourth paragraph about query optimization.',
        'Fifth paragraph about replication logs.',
        'First paragraph about distributed systems.', // 同批次重复段落去重
      ];

      let active = 0;
      let maxActive = 0;
      let callCount = 0;
      const progressEvents = [];

      const res1 = await translateCache.translateParagraphs(paragraphs, {
        bookId,
        targetLang: 'zh-CN',
        cacheDir: trCacheDir,
        concurrency: 2,
        onProgress: (evt) => progressEvents.push(evt),
        translatorFn: async (text) => {
          callCount++;
          active++;
          if (active > maxActive) maxActive = active;
          await new Promise((r) => setTimeout(r, 15));
          active--;
          return { text: `[译] ${text}` }; // 验证兼容 { text } 对象返回
        },
      });

      assert.equal(res1.aborted, false);
      assert.equal(maxActive, 2, `并发上限设为 2 时峰值并发应为 2，实测 ${maxActive}`);
      assert.equal(callCount, 5, '3 条跳过 + 1 条同批重复，应仅触发 5 次翻译调用');
      assert.equal(res1.stats.skipped, 3);
      assert.equal(res1.stats.translated, 5);
      assert.equal(res1.stats.cached, 1);
      assert.equal(res1.stats.completed, paragraphs.length);
      assert.equal(progressEvents.length, paragraphs.length);
      assert.equal(res1.results[3].translated, '[译] First paragraph about distributed systems.');
      assert.equal(res1.results[8].translated, '[译] First paragraph about distributed systems.');

      // 清空内存缓存，重新从磁盘缓存读取：应 0 网络调用毫秒级直返
      translateCache.clearMemoryCache();
      let secondCallCount = 0;
      const t0 = Date.now();
      const res2 = await translateCache.translateParagraphs(paragraphs, {
        bookId,
        targetLang: 'zh-CN',
        cacheDir: trCacheDir,
        concurrency: 3,
        translatorFn: async () => {
          secondCallCount++;
          return 'SHOULD_NOT_BE_CALLED';
        },
      });
      const elapsed = Date.now() - t0;
      assert.equal(secondCallCount, 0, '磁盘缓存命中后应 0 次调用 translatorFn');
      assert.equal(res2.stats.cached, 6);
      assert.equal(res2.stats.skipped, 3);
      assert.equal(res2.stats.translated, 0);
      assert(elapsed < 100, `缓存命中应毫秒级返回，实测 ${elapsed}ms`);

      // 验证主接口失败时自动回落 fallbackTranslatorFn（如 AI 对话兜底）
      const llmFallback = translateCache.createLlmTranslator(async (_cfg, messages) => ({
        text: '[AI兜底] ' + messages[1].content,
      }));
      const res3 = await translateCache.translateParagraphs(['Fallback test sentence.'], {
        bookId,
        targetLang: 'zh-CN',
        cacheDir: trCacheDir,
        translatorFn: async () => {
          throw new Error('上游翻译服务超时');
        },
        fallbackTranslatorFn: llmFallback,
      });
      assert.equal(res3.stats.translated, 1);
      assert.equal(res3.results[0].translated, '[AI兜底] Fallback test sentence.');
    });

    await test('双语翻译：AbortSignal 中途取消停止调度并保留已完成段落缓存', async () => {
      const trCacheDir = path.join(tempRoot, 'tr-abort-cache');
      const bookId = 'book-abort-001';
      translateCache.clearMemoryCache();

      const ac = new AbortController();
      const paragraphs = [
        'Paragraph one should finish before abort.',
        'Paragraph two triggers cancellation.',
        'Paragraph three must not start.',
        'Paragraph four must not start.',
      ];

      const startedIndices = [];
      const resAbort = await translateCache.translateParagraphs(paragraphs, {
        bookId,
        targetLang: 'zh-CN',
        cacheDir: trCacheDir,
        concurrency: 1,
        signal: ac.signal,
        translatorFn: async (text, ctx) => {
          startedIndices.push(ctx.index);
          if (ctx.index === 0) {
            await new Promise((r) => setTimeout(r, 10));
            return '[已完成1] ' + text;
          }
          // 第 2 段执行期间发出取消信号
          ac.abort();
          await new Promise((r) => setTimeout(r, 50));
          return '[不应写入] ' + text;
        },
      });

      assert.equal(resAbort.aborted, true);
      assert.deepEqual(startedIndices, [0, 1], '取消后不应调度后续第 3、4 段');
      assert.equal(resAbort.results[0].status, 'translated');
      assert.equal(resAbort.results[1].status, 'aborted');
      assert.equal(resAbort.results[2].status, 'aborted');
      assert.equal(resAbort.results[3].status, 'aborted');

      // 再次从磁盘冷启动：第 1 段已完成并落盘，应直接命中缓存不重译
      translateCache.clearMemoryCache();
      let retryCalls = 0;
      const resRetry = await translateCache.translateParagraphs(paragraphs, {
        bookId,
        targetLang: 'zh-CN',
        cacheDir: trCacheDir,
        concurrency: 2,
        translatorFn: async (text) => {
          retryCalls++;
          return '[补译] ' + text;
        },
      });
      assert.equal(resRetry.aborted, false);
      assert.equal(retryCalls, 3, '首段已落盘复用，仅需补译剩余 3 段');
      assert.equal(resRetry.results[0].fromCache, true);
      assert.equal(resRetry.results[0].translated, '[已完成1] Paragraph one should finish before abort.');
    });

    await test('双语翻译：磁盘缓存容量上限 LRU 淘汰防膨胀', async () => {
      const trCacheDir = path.join(tempRoot, 'tr-lru-cache');
      const bookId = 'book-lru-001';
      translateCache.clearMemoryCache();

      const items = Array.from({ length: 8 }, (_, i) => `Unique English sentence number ${i + 1} for LRU test.`);
      await translateCache.translateParagraphs(items, {
        bookId,
        targetLang: 'zh-CN',
        cacheDir: trCacheDir,
        concurrency: 1,
        maxEntries: 5,
        translatorFn: async (text) => '[译] ' + text,
      });

      translateCache.clearMemoryCache();
      const stats = translateCache.getCacheStats(trCacheDir, bookId);
      assert.equal(stats.entryCount, 5, '超出 maxEntries 上限时应按 LRU 淘汰最旧条目');
      // 最早的 3 条被淘汰，最新的 5 条保留
      assert.equal(translateCache.getCachedTranslation(trCacheDir, bookId, items[0], 'zh-CN'), null);
      assert.equal(translateCache.getCachedTranslation(trCacheDir, bookId, items[7], 'zh-CN'), '[译] ' + items[7]);
    });

    console.log(`\nreader-p2-engines: ${passed} 通过 / ${failed} 失败`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    assert.equal(path.dirname(tempRoot), fs.realpathSync.native(os.tmpdir()));
    assert(path.basename(tempRoot).startsWith('myide-reader-p2-engines-'));
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
