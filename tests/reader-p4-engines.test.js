// tests/reader-p4-engines.test.js —— 阅读空间 V2 P4 核心底层引擎单元测试
// 覆盖：网页长文剪藏与去噪/代码块与表格转 Markdown/Frontmatter 与重名防覆盖/在线 PDF 判定/
// 阅读时长原子持久化与累加/跨天跨年 streak/180 天日历热力图分级/旧 localStorage 迁移导入
// 运行：node tests/reader-p4-engines.test.js
'use strict';

const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const webClipper = require('../src/main/reader/reader-web-clipper');
const readerStats = require('../src/main/reader/reader-stats');

const tempRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'myide-reader-p4-engines-')));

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
    // 一、网页长文剪藏 & 在线 PDF 入库引擎 (reader-web-clipper.js)
    // =========================================================================

    await test('剪藏提取：知乎专栏 HTML 正文提取、去噪与懒加载图片/相对链接绝对化', () => {
      const zhihuHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>深入理解 V8 垃圾回收机制 - 知乎</title>
  <meta property="og:site_name" content="知乎专栏">
  <style>.hidden-css { color: red; }</style>
  <script>
    const fake = "<p>脚本里的假段落不应出现</p>";
    if (a < b && c > d) console.log(fake);
  </script>
</head>
<body>
  <header class="TopstoryHeader"><nav><a href="/">首页</a><a href="/explore">发现</a></nav></header>
  <div class="ad-banner">限时推广广告文案</div>
  <main>
    <h1 class="Post-Title">深入理解 V8 垃圾回收机制</h1>
    <div class="AuthorInfo"><span class="AuthorInfo-name">林知行</span></div>
    <div class="Post-RichTextContainer">
      <div class="Post-RichText ztext">
        <h2>分代假说与新生代 Scavenge</h2>
        <p>V8 引擎将堆内存划分为<strong>新生代</strong>与<em>老生代</em>，配合 <code>Scavenge</code> 与增量标记降低停顿。</p>
        <blockquote><p>大多数对象都是朝生夕死的，这是分代回收高效的前提。</p></blockquote>
        <figure>
          <noscript><img src="https://pic1.zhimg.com/v2-fallback.png"></noscript>
          <img src="data:image/svg+xml;utf8,<svg/>" data-actualsrc="/assets/v8-heap.png" alt="V8 堆结构图">
          <figcaption>图 1：V8 新生代与老生代内存分区</figcaption>
        </figure>
        <p>更多细节可参考 <a href="/p/998877">后续调优实践</a>。</p>
        <div class="ContentItem-actions">赞同 1280 · 评论 95 · 分享</div>
      </div>
    </div>
    <div class="Comments-container"><p>网友评论：写得不错，已收藏！</p></div>
    <div class="Recommendations-Main"><a href="/p/111">推荐阅读文章 A</a></div>
  </main>
  <aside class="sidebar">侧边栏推荐模块</aside>
  <footer>知乎版权所有 © 2026</footer>
</body>
</html>`;

      const res = webClipper.extractArticleFromHtml(zhihuHtml, {
        url: 'https://zhuanlan.zhihu.com/p/123456',
      });

      assert.equal(res.title, '深入理解 V8 垃圾回收机制');
      assert.equal(res.author, '林知行');
      assert.equal(res.siteName, '知乎专栏');
      assert(res.wordCount > 30, '应统计有效字数');

      // 正文保留
      assert(res.markdown.includes('## 分代假说与新生代 Scavenge'));
      assert(res.markdown.includes('**新生代**'));
      assert(res.markdown.includes('*老生代*'));
      assert(res.markdown.includes('`Scavenge`'));
      assert(res.markdown.includes('> 大多数对象都是朝生夕死的'));
      assert(res.markdown.includes('![V8 堆结构图](https://zhuanlan.zhihu.com/assets/v8-heap.png)'));
      assert(res.markdown.includes('[后续调优实践](https://zhuanlan.zhihu.com/p/998877)'));

      // 噪声已彻底剔除
      assert(!res.markdown.includes('脚本里的假段落'));
      assert(!res.markdown.includes('hidden-css'));
      assert(!res.markdown.includes('限时推广广告文案'));
      assert(!res.markdown.includes('赞同 1280'));
      assert(!res.markdown.includes('网友评论'));
      assert(!res.markdown.includes('侧边栏推荐模块'));
      assert(!res.markdown.includes('知乎版权所有'));
    });

    await test('剪藏提取：技术文档含代码块语言、泛型尖括号、内嵌围栏、表格与嵌套列表', () => {
      const docHtml = `<!doctype html>
<html>
<head>
  <meta name="author" content="Kira Docs Team">
  <meta name="description" content="本地优先架构下的数据同步与冲突检测规范。">
</head>
<body>
  <nav class="navbar">文档导航 | API | 社区</nav>
  <article class="markdown-body">
    <h1>本地优先存储架构指南</h1>
    <p>本文总结常见持久化策略与性能对比。</p>
    <h2>1. 原子写入示例</h2>
    <pre><code class="language-ts"><span class="kw">export function</span> wrap&lt;T&gt;(value: T): { data: T } {
  <span class="cm">// 保留缩进与泛型尖括号</span>
  return { data: value };
}</code></pre>
    <h2>2. 内嵌三反引号示例</h2>
    <pre data-lang="markdown"><code>示例开始
\`\`\`js
console.log("nested");
\`\`\`
示例结束</code></pre>
    <h2>3. 策略对比表</h2>
    <table>
      <thead>
        <tr><th align="left">方案</th><th align="center">可靠性</th><th align="right">吞吐</th></tr>
      </thead>
      <tbody>
        <tr><td>直接覆盖 <code>writeFile</code></td><td>低 | 易半写</td><td>高</td></tr>
        <tr><td>临时文件 + <code>fsync</code> + 替换</td><td>高</td><td>中高</td></tr>
      </tbody>
    </table>
    <h2>4. 实施清单</h2>
    <ol>
      <li>先写临时文件并落盘</li>
      <li>校验版本指纹
        <ul>
          <li>比对 <code>mtime</code> 与 <code>sha256</code></li>
          <li>冲突时抛出 <code>VERSION_CONFLICT</code></li>
        </ul>
      </li>
    </ol>
    <div id="gitalk-container">评论区内容不应保留</div>
    <div style="display: none">隐藏彩蛋文本不应保留</div>
  </article>
</body>
</html>`;

      const res = webClipper.extractArticleFromHtml(docHtml, {
        url: 'https://docs.example.com/guide/storage.html',
      });

      assert.equal(res.title, '本地优先存储架构指南');
      assert.equal(res.author, 'Kira Docs Team');
      assert.equal(res.excerpt, '本地优先架构下的数据同步与冲突检测规范。');

      // 代码块语言与泛型实体还原
      assert(res.markdown.includes('```ts\nexport function wrap<T>(value: T): { data: T } {'));
      assert(res.markdown.includes('  // 保留缩进与泛型尖括号'));
      // 内嵌三反引号自动升阶为 4 反引号围栏
      assert(res.markdown.includes('````markdown\n示例开始\n```js\nconsole.log("nested");\n```\n示例结束\n````'));

      // 表格对齐与管道符转义
      assert(res.markdown.includes('| 方案 | 可靠性 | 吞吐 |'));
      assert(res.markdown.includes('| :--- | :---: | ---: |'));
      assert(res.markdown.includes('| 直接覆盖 `writeFile` | 低 \\| 易半写 | 高 |'));

      // 嵌套列表
      assert(res.markdown.includes('1. 先写临时文件并落盘'));
      assert(res.markdown.includes('2. 校验版本指纹'));
      assert(res.markdown.includes('  - 比对 `mtime` 与 `sha256`'));

      // 多余空行清洗（不应出现连续 3 个换行）
      assert(!/\n{3,}/.test(res.markdown), '不应包含 3 个及以上连续换行');
      assert(!res.markdown.includes('评论区内容'));
      assert(!res.markdown.includes('隐藏彩蛋文本'));
    });

    await test('剪藏提取：微信公众号文章与无语义标签页面文本密度启发式兜底', () => {
      const wechatHtml = `<html><body>
        <h1 id="activity-name">如何构建高可读性的技术写作体系</h1>
        <a id="js_name">工程效能笔记</a>
        <div id="js_content">
          <p>好的技术文章应当先给出结论，再用结构化案例展开。</p>
          <p><img data-src="https://mmbiz.qpic.cn/mmbiz_png/demo123/640" alt="写作结构图"></p>
        </div>
        <div class="qr_code_pc">扫码关注公众号</div>
      </body></html>`;

      const wx = webClipper.extractArticleFromHtml(wechatHtml, {
        url: 'https://mp.weixin.qq.com/s/abcdefg',
      });
      assert.equal(wx.title, '如何构建高可读性的技术写作体系');
      assert.equal(wx.author, '工程效能笔记');
      assert.equal(wx.siteName, '微信公众号');
      assert(wx.markdown.includes('![写作结构图](https://mmbiz.qpic.cn/mmbiz_png/demo123/640)'));
      assert(!wx.markdown.includes('扫码关注公众号'));

      // 无 article/main/已知 class 的普通 div 页面，测试文本密度启发式定位
      const heuristicHtml = `<html><head><title>无语义博客文章</title></head><body>
        <div class="menu-box">
          <a href="/a">分类一</a> <a href="/b">分类二</a> <a href="/c">分类三</a>
          <a href="/d">分类四</a> <a href="/e">分类五</a> <a href="/f">分类六</a>
        </div>
        <div class="custom-wrap-77">
          <p>第一段正文：在没有标准语义标签的古老个人博客里，正文通常藏在嵌套最深且标点符号密度最高的容器之中，这段话专门用来测试启发式打分。</p>
          <p>第二段正文：相比充满超链接的导航栏，真正的技术长文拥有更高的非链接文本占比、完整的中文句读以及清晰的分段节奏，因此应当稳稳胜出。</p>
        </div>
      </body></html>`;

      const heur = webClipper.extractArticleFromHtml(heuristicHtml, {
        url: 'https://legacy-blog.example.org/post/42',
      });
      assert.equal(heur.selectorMatched, 'heuristic:text-density');
      assert(heur.markdown.includes('第一段正文'));
      assert(heur.markdown.includes('第二段正文'));
      assert(!heur.markdown.includes('分类六'));
    });

    await test('Frontmatter 生成、Windows 安全文件名清洗、冲突自增与防路径穿越原子写入', async () => {
      const mdDoc = webClipper.buildClippedMarkdown({
        title: '深度拆解: "Electron" 多进程通信',
        url: 'https://example.com/posts/electron-ipc',
        author: 'Alice',
        siteName: '工程周刊',
        clippedAt: '2026-04-12T08:30:00.000Z',
        excerpt: '聚焦 IPC 性能瓶颈与安全边界。',
        markdown: '## 架构总览\n\n主进程与渲染进程通过结构化克隆通信。',
      });

      assert(mdDoc.startsWith('---\n'));
      assert(mdDoc.includes('title: "深度拆解: \\"Electron\\" 多进程通信"\n'));
      assert(mdDoc.includes('source: "https://example.com/posts/electron-ipc"\n'));
      assert(mdDoc.includes('author: "Alice"\n'));
      assert(mdDoc.includes('site: "工程周刊"\n'));
      assert(mdDoc.includes('clipped_at: "2026-04-12T08:30:00.000Z"\n'));
      assert(mdDoc.includes('tags: [web-clip]\n'));
      assert(mdDoc.includes('# 深度拆解: "Electron" 多进程通信\n\n## 架构总览'));

      // Windows 特殊字符、尾部点、保留设备名与冲突去重
      assert.equal(webClipper.sanitizeClipFileName('A:B/C\\D*E?F"G<H>I|J... '), 'A B C D E F G H I J.md');
      assert.equal(webClipper.sanitizeClipFileName('CON', '.md'), 'CON_clip.md');
      assert.equal(webClipper.sanitizeClipFileName('nul.pdf', '.pdf'), 'nul_clip.pdf');
      assert.equal(webClipper.sanitizeClipFileName('   ', '.md'), '未命名剪藏.md');
      assert.equal(
        webClipper.sanitizeClipFileName('Rust 异步运行时', '.md', ['rust 异步运行时.md', 'Rust 异步运行时-2.md']),
        'Rust 异步运行时-3.md'
      );

      // 原子入库与重名防覆盖
      const libraryRoot = path.join(tempRoot, 'clip-library');
      fs.mkdirSync(libraryRoot, { recursive: true });

      const first = await webClipper.saveClippedArticle({
        libraryRoot,
        title: 'AI Agent 架构笔记: 2026?',
        url: 'https://example.com/agent',
        author: 'Reed',
        html: '<article><p>第一版剪藏内容，记录核心架构与调度策略。</p></article>',
      });
      const second = await webClipper.saveClippedArticle({
        libraryRoot,
        title: 'AI Agent 架构笔记: 2026?',
        url: 'https://example.com/agent-v2',
        markdown: '第二版补充内容，验证重名自动递增绝不覆盖原文件。',
      });

      assert.equal(first.relPath, '网页剪藏/AI Agent 架构笔记 2026.md');
      assert.equal(second.relPath, '网页剪藏/AI Agent 架构笔记 2026-2.md');
      assert(fs.existsSync(first.filePath));
      assert(fs.existsSync(second.filePath));
      assert(first.wordCount >= 15);
      assert(fs.readFileSync(first.filePath, 'utf8').includes('第一版剪藏内容'));
      assert(fs.readFileSync(second.filePath, 'utf8').includes('第二版补充内容'));

      // 路径穿越严格拦截
      for (const badSubDir of ['../escape', '..\\escape', 'a/../../escape', path.join(tempRoot, 'abs'), 'clip\0evil']) {
        await assert.rejects(
          () => webClipper.saveClippedArticle({
            libraryRoot,
            subDir: badSubDir,
            title: '恶意路径测试',
            markdown: '不应落盘',
          }),
          /路径|非法|穿越|绝对/
        );
      }
    });

    await test('在线 PDF 检测：准确区分 .pdf URL、application/pdf、arXiv PDF 与普通网页', () => {
      const byExt = webClipper.detectClipTarget({
        url: 'https://example.org/papers/Attention_Is_All_You_Need.pdf?download=1#page=3',
      });
      assert.equal(byExt.kind, 'pdf');
      assert.equal(byExt.isPdf, true);
      assert.equal(byExt.suggestedExt, '.pdf');
      assert.equal(byExt.suggestedFileName, 'Attention_Is_All_You_Need.pdf');

      const byMime = webClipper.detectClipTarget({
        url: 'https://example.org/download?id=9981',
        contentType: 'application/pdf; charset=binary',
      });
      assert.equal(byMime.kind, 'pdf');
      assert.equal(byMime.reason, 'content-type');

      const byArxiv = webClipper.detectClipTarget({
        url: 'https://arxiv.org/pdf/2401.12345',
      });
      assert.equal(byArxiv.kind, 'pdf');
      assert.equal(byArxiv.suggestedExt, '.pdf');

      // .pdf URL 但响应头明确是 text/html 落地页 -> 判定为网页而非原始 PDF 流
      const htmlLanding = webClipper.detectClipTarget({
        url: 'https://example.org/view/manual.pdf',
        contentType: 'text/html; charset=utf-8',
      });
      assert.equal(htmlLanding.kind, 'article');
      assert.equal(htmlLanding.isArticle, true);

      const article = webClipper.detectClipTarget({
        url: 'https://zhuanlan.zhihu.com/p/666888',
        contentType: 'text/html; charset=utf-8',
      });
      assert.equal(article.kind, 'article');
      assert.equal(article.suggestedExt, '.md');

      const invalidProto = webClipper.detectClipTarget({ url: 'file:///C:/secret.pdf' });
      assert.equal(invalidProto.kind, 'unsupported');
      assert.equal(invalidProto.supported, false);
    });

    // =========================================================================
    // 二、阅读时长统计与日历热力图引擎 (reader-stats.js)
    // =========================================================================

    await test('阅读统计：atomicWrite 持久化、按日与按书增量累加及坏文件保护', async () => {
      const statsFile = path.join(tempRoot, 'stats', 'reading-stats.json');
      const store = readerStats.createStatsStore(statsFile);

      // 首次读取缺失文件应返回空结构且不创建文件
      const initial = await store.load();
      assert.equal(Object.keys(initial.data.daily).length, 0);
      assert.equal(fs.existsSync(statsFile), false);

      await store.recordReadingSession({
        bookId: 'book-csapp',
        bookTitle: '深入理解计算机系统',
        seconds: 900,
        pagesRead: 12,
        date: '2026-04-10',
      });
      await store.recordReadingSession({
        bookId: 'book-csapp',
        bookTitle: '深入理解计算机系统',
        seconds: 600,
        pagesRead: 8,
        date: '2026-04-10',
      });
      await store.recordReadingSession({
        bookId: 'book-ddia',
        bookTitle: '数据密集型应用系统设计',
        seconds: 1800,
        pagesRead: 15,
        date: '2026-04-10',
      });

      assert.equal(fs.existsSync(statsFile), true);
      const reloaded = await store.load();
      assert.equal(reloaded.data.daily['2026-04-10'].seconds, 3300);
      assert.equal(reloaded.data.daily['2026-04-10'].pagesRead, 35);
      assert.equal(reloaded.data.daily['2026-04-10'].sessions, 3);
      assert.equal(reloaded.data.books['book-csapp'].totalSeconds, 1500);
      assert.equal(reloaded.data.books['book-csapp'].totalPagesRead, 20);
      assert.equal(reloaded.data.books['book-ddia'].totalSeconds, 1800);

      // 损坏 JSON 文件应报错并保留原文件
      const brokenFile = path.join(tempRoot, 'stats', 'broken.json');
      fs.writeFileSync(brokenFile, '{bad-json', 'utf8');
      await assert.rejects(() => readerStats.loadStats(brokenFile), /无法解析/);
      assert.equal(fs.readFileSync(brokenFile, 'utf8'), '{bad-json');
    });

    await test('阅读统计：跨月跨年与闰日 Streak、今日/本周汇总与最常读书籍 Top 5', () => {
      let data = readerStats.createEmptyStats();

      // 构造跨年连续 4 天阅读：2025-12-30 ~ 2026-01-02（2026-01-02 为周五，本周周一为 2025-12-29）
      const sessions = [
        { bookId: 'b1', bookTitle: '三体', seconds: 3600, pagesRead: 40, date: '2025-12-30' },
        { bookId: 'b2', bookTitle: '编译原理', seconds: 2400, pagesRead: 18, date: '2025-12-31' },
        { bookId: 'b3', bookTitle: '设计模式', seconds: 1800, pagesRead: 15, date: '2026-01-01' },
        { bookId: 'b1', bookTitle: '三体', seconds: 1200, pagesRead: 14, date: '2026-01-02' },
        { bookId: 'b4', bookTitle: '算法导论', seconds: 1500, pagesRead: 10, date: '2026-01-02' },
        { bookId: 'b5', bookTitle: '代码大全', seconds: 900, pagesRead: 8, date: '2025-12-20' },
        { bookId: 'b6', bookTitle: '重构', seconds: 600, pagesRead: 5, date: '2025-12-21' },
      ];
      for (const s of sessions) {
        data = readerStats.recordReadingSession(data, s);
      }

      // 截至 2026-01-02（周五）
      const sumDay = readerStats.getSummaryStats(data, { now: '2026-01-02' });
      assert.equal(sumDay.todaySeconds, 2700);
      assert.equal(sumDay.todayMinutes, 45);
      assert.equal(sumDay.weekStartDate, '2025-12-29');
      assert.equal(sumDay.weekSeconds, 3600 + 2400 + 1800 + 1200 + 1500);
      assert.equal(sumDay.weekMinutes, 175);
      assert.equal(sumDay.streak, 4);
      assert.equal(sumDay.longestStreak, 4);
      assert.equal(sumDay.totalSeconds, 12000);
      assert.equal(sumDay.totalMinutes, 200);
      assert.equal(sumDay.totalHours, 3.33);
      assert.equal(sumDay.bookCount, 6);
      assert.equal(sumDay.topBooks.length, 5, '最常读书籍默认截断为 Top 5');
      assert.deepEqual(
        sumDay.topBooks.map((b) => b.bookId),
        ['b1', 'b2', 'b3', 'b4', 'b5']
      );
      assert.equal(sumDay.topBooks[0].totalSeconds, 4800);
      assert.equal(sumDay.topBooks[0].share, 0.4);

      // 次日（2026-01-03）尚未阅读时，应保留昨日构成的 4 天有效连续记录
      const graceDay = readerStats.getSummaryStats(data, { now: '2026-01-03' });
      assert.equal(graceDay.todayMinutes, 0);
      assert.equal(graceDay.streak, 4);

      // 再过一天（2026-01-04）断签后 streak 归 0，longestStreak 仍保留 4
      const brokenDay = readerStats.getSummaryStats(data, { now: '2026-01-04' });
      assert.equal(brokenDay.streak, 0);
      assert.equal(brokenDay.longestStreak, 4);

      // 闰年跨月验证：2024-02-28 -> 2024-02-29 -> 2024-03-01
      let leapData = readerStats.createEmptyStats();
      for (const d of ['2024-02-28', '2024-02-29', '2024-03-01']) {
        leapData = readerStats.recordReadingSession(leapData, { bookId: 'leap', seconds: 300, date: d });
      }
      assert.equal(readerStats.getSummaryStats(leapData, { now: '2024-03-01' }).streak, 3);
    });

    await test('阅读统计：180 天日历热力图连续日期与 0~4 强度分级精确边界', () => {
      let data = readerStats.createEmptyStats();
      const now = '2026-04-15';
      // 覆盖全部 0~4 分级边界
      const cases = [
        { date: '2026-04-10', seconds: 60, expectedLevel: 1 },   // 1 分钟 -> 1
        { date: '2026-04-11', seconds: 899, expectedLevel: 1 },  // 14.98 分钟 -> 1
        { date: '2026-04-12', seconds: 900, expectedLevel: 2 },  // 15 分钟 -> 2
        { date: '2026-04-13', seconds: 1799, expectedLevel: 2 }, // 29.98 分钟 -> 2
        { date: '2026-04-14', seconds: 1800, expectedLevel: 3 }, // 30 分钟 -> 3
        { date: '2026-04-09', seconds: 3599, expectedLevel: 3 }, // 59.98 分钟 -> 3
        { date: '2026-04-15', seconds: 3600, expectedLevel: 4 }, // 60 分钟 -> 4
      ];
      for (const c of cases) {
        data = readerStats.recordReadingSession(data, { bookId: 'heat-book', seconds: c.seconds, date: c.date });
      }

      const heatmap = readerStats.getHeatmapData(data, { days: 180, now });
      assert.equal(heatmap.length, 180);
      assert.equal(heatmap[0].date, readerStats.addDays(now, -179));
      assert.equal(heatmap[179].date, now);

      // 严格逐日连续检查
      for (let i = 1; i < heatmap.length; i++) {
        assert.equal(heatmap[i].date, readerStats.addDays(heatmap[i - 1].date, 1));
      }

      const byDate = new Map(heatmap.map((item) => [item.date, item]));
      assert.equal(byDate.get('2026-04-08').level, 0);
      assert.equal(byDate.get('2026-04-08').minutes, 0);
      for (const c of cases) {
        assert.equal(byDate.get(c.date).level, c.expectedLevel, `${c.date} (${c.seconds}s) 强度分级不符`);
      }
      assert.equal(byDate.get('2026-04-15').minutes, 60);
    });

    await test('阅读统计：从旧 localStorage 迁移导入历史单书秒数（幂等防翻倍 & 合并汇总）', async () => {
      const statsFile = path.join(tempRoot, 'stats', 'migrated-stats.json');
      const store = readerStats.createStatsStore(statsFile);

      // 先有一次新会话记录
      await store.recordReadingSession({
        bookId: 'book-old-1',
        bookTitle: '计算机程序的构造和解释',
        seconds: 600,
        pagesRead: 6,
        date: '2026-04-15',
      });

      // 首次迁移旧 localStorage（兼容数字值、对象值，自动跳过无效项）
      const legacyPayload = {
        'book-old-1': 3000,
        'book-old-2': { seconds: 5400, title: '深入浅出 Node.js' },
        'invalid-neg': -100,
        'invalid-zero': 0,
        'invalid-nan': 'not-a-number',
      };
      const firstImport = await store.importLegacyBookSeconds(legacyPayload);
      assert.equal(firstImport.importedBooks, 2);
      assert.equal(firstImport.addedSeconds, 8400);
      assert.equal(firstImport.skippedEntries, 3);

      // 重复导入同一快照：天然幂等，绝不重复累加
      const secondImport = await store.importLegacyBookSeconds(JSON.stringify(legacyPayload));
      assert.equal(secondImport.importedBooks, 0);
      assert.equal(secondImport.addedSeconds, 0);

      // 若备份里某书旧秒数更高，仅补齐正向差额
      const thirdImport = await store.importLegacyBookSeconds({ 'book-old-1': 3600 });
      assert.equal(thirdImport.importedBooks, 1);
      assert.equal(thirdImport.addedSeconds, 600);

      const summary = await store.getSummaryStats({ now: '2026-04-15' });
      // book-old-1: 600 (会话) + 3600 (旧迁移) = 4200；book-old-2: 5400 (旧迁移)；合计 9600s = 160m
      assert.equal(summary.totalSeconds, 9600);
      assert.equal(summary.totalMinutes, 160);
      assert.equal(summary.todaySeconds, 600, '旧迁移历史秒数不应污染今日统计或热力图');
      assert.equal(summary.topBooks[0].bookId, 'book-old-2');
      assert.equal(summary.topBooks[0].bookTitle, '深入浅出 Node.js');
      assert.equal(summary.topBooks[1].bookId, 'book-old-1');
      assert.equal(summary.topBooks[1].totalSeconds, 4200);

      // 单参数纯函数调用兼容测试
      const standalone = readerStats.importLegacyBookSeconds({ 'solo-book': 1200 });
      assert.equal(readerStats.getSummaryStats(standalone, { now: '2026-04-15' }).totalSeconds, 1200);
    });
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
