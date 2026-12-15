// tests/reader-p3-engines.test.js —— KiraKira 阅读空间 V2 P3 核心底层引擎单元测试
// 覆盖：间隔复习闪卡(SM-2/FSRS + 跨书今日待复习)、全书术语表(glossary.md 往返保真 + 中英文整词匹配)、Edge-TTS(SSML 转义 + 模拟 WS 流 + LRU 缓存 + 降级)
'use strict';

const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const flashcards = require('../src/main/reader/reader-flashcards');
const glossary = require('../src/main/reader/reader-glossary');
const edgeTts = require('../src/main/reader/reader-edge-tts');

const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'myide-reader-p3-')));
let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log('PASS ' + name);
}

/**
 * 构造符合微软 Edge-TTS 协议的二进制音频帧：2 字节大端头长 + UTF-8 头部 + 原始载荷。
 */
function buildMockBinaryFrame(headersText, payloadBuffer) {
  const headerBuf = Buffer.from(headersText, 'utf8');
  const lenBuf = Buffer.alloc(2);
  lenBuf.writeUInt16BE(headerBuf.length, 0);
  return Buffer.concat([lenBuf, headerBuf, payloadBuffer]);
}

function buildMockMetadataTextFrame(metadataList) {
  return (
    'X-RequestId:req-test\r\n' +
    'Content-Type:application/json; charset=utf-8\r\n' +
    'Path:audio.metadata\r\n\r\n' +
    JSON.stringify({ Metadata: metadataList })
  );
}

function buildMockTurnEndFrame() {
  return 'X-RequestId:req-test\r\nContent-Type:application/json; charset=utf-8\r\nPath:turn.end\r\n\r\n{}';
}

/**
 * 可编程 Mock WebSocket（兼容 EventTarget API，用于无外网精确测试 Edge-TTS 协议流、缓存与降级）。
 */
function createMockWebSocketClass(behaviorFn) {
  const stats = { connections: 0, urls: [], headersList: [], sentMessages: [] };

  class MockWebSocket extends EventTarget {
    constructor(url, options = {}) {
      super();
      this.url = url;
      this.options = options;
      this.readyState = 0; // CONNECTING
      this.binaryType = 'blob';
      this.sent = [];
      stats.connections++;
      stats.urls.push(url);
      stats.headersList.push(options.headers || {});
      queueMicrotask(() => {
        behaviorFn(this, stats);
      });
    }

    send(data) {
      this.sent.push(data);
      stats.sentMessages.push(data);
      if (typeof this._onClientSend === 'function') {
        this._onClientSend(data);
      }
    }

    close(code = 1000, reason = '') {
      if (this.readyState === 3) return;
      this.readyState = 3;
      const ev = new Event('close');
      ev.code = code;
      ev.reason = reason;
      this.dispatchEvent(ev);
    }

    emitOpen() {
      this.readyState = 1;
      this.dispatchEvent(new Event('open'));
    }

    emitMessage(data) {
      const ev = new Event('message');
      ev.data = data;
      this.dispatchEvent(ev);
    }

    emitError(message) {
      const ev = new Event('error');
      ev.message = message;
      this.dispatchEvent(ev);
    }
  }

  return { MockWebSocket, stats };
}

(async () => {
  try {
    // =========================================================================
    // 一、闪卡与费曼抽查引擎（reader-flashcards.js）
    // =========================================================================
    await test('闪卡 SM-2/FSRS 四档评分递推、上下限钳位与四档预览', async () => {
      const t0 = Date.UTC(2026, 4, 1, 8, 0, 0);
      const base = {
        easeFactor: 2.5,
        intervalDays: 0,
        reps: 0,
        lapses: 0,
        state: 'new',
      };

      // Good (3) 连续三轮：1天 -> 6天 -> 15天
      const g1 = flashcards.scheduleCard(base, 3, t0);
      assert.equal(g1.reps, 1);
      assert.equal(g1.intervalDays, 1);
      assert.equal(g1.easeFactor, 2.5);
      assert.equal(g1.state, 'review');
      assert.equal(g1.dueAt, t0 + 1 * flashcards.DAY_MS);

      const g2 = flashcards.scheduleCard(g1, 'good', g1.dueAt);
      assert.equal(g2.reps, 2);
      assert.equal(g2.intervalDays, 6);
      assert.equal(g2.dueAt, g1.dueAt + 6 * flashcards.DAY_MS);

      const g3 = flashcards.scheduleCard(g2, '良好', g2.dueAt);
      assert.equal(g3.reps, 3);
      assert.equal(g3.intervalDays, 15);

      // Easy (4)：首轮 4 天，easeFactor +0.15；后续加速拉长且上限 4.0
      const e1 = flashcards.scheduleCard(base, 4, t0);
      assert.equal(e1.intervalDays, 4);
      assert.equal(e1.easeFactor, 2.65);
      let easyCursor = e1;
      for (let i = 0; i < 20; i++) {
        easyCursor = flashcards.scheduleCard(easyCursor, 'easy', easyCursor.dueAt);
      }
      assert.equal(easyCursor.easeFactor, flashcards.MAX_EASE_FACTOR);

      // Hard (2)：easeFactor -0.15，连续 Hard 间隔温和递增不原地停滞
      const h1 = flashcards.scheduleCard(base, 2, t0);
      assert.equal(h1.intervalDays, 1);
      assert.equal(h1.easeFactor, 2.35);
      const h2 = flashcards.scheduleCard(h1, 'hard', h1.dueAt);
      assert(h2.intervalDays >= 2, '连续 Hard 间隔应递增');
      assert.equal(h2.easeFactor, 2.2);

      // Again (1)：重置 reps=0、lapses+1、intervalDays=0、10 分钟后重现、easeFactor 下限 1.3
      const a1 = flashcards.scheduleCard(g3, 1, g3.dueAt);
      assert.equal(a1.reps, 0);
      assert.equal(a1.lapses, 1);
      assert.equal(a1.intervalDays, 0);
      assert.equal(a1.state, 'relearning');
      assert.equal(a1.easeFactor, 2.3);
      assert.equal(a1.dueAt, g3.dueAt + flashcards.AGAIN_DELAY_MS);

      let lowEase = a1;
      for (let i = 0; i < 15; i++) {
        lowEase = flashcards.scheduleCard(lowEase, 'again', lowEase.dueAt);
      }
      assert.equal(lowEase.easeFactor, flashcards.MIN_EASE_FACTOR);
      assert.equal(lowEase.lapses, 16);

      // 预览四档与非法评分拦截
      const preview = flashcards.previewIntervals(g1, g1.dueAt);
      assert.equal(preview[1].intervalDays, 0);
      assert(preview[2].intervalDays < preview[3].intervalDays);
      assert(preview[3].intervalDays < preview[4].intervalDays);
      assert.throws(() => flashcards.scheduleCard(base, 5, t0), /无效的复习评分/);
      assert.throws(() => flashcards.scheduleCard(base, 0, t0), /无效的复习评分/);
    });

    await test('伴读目录 flashcards.json 原子读写 CRUD、复习落盘与坏文件保护', async () => {
      const bookDir = path.join(temp, 'book-arch');
      const t0 = new Date(2026, 4, 10, 9, 0, 0).getTime();

      // 空目录读取返回空牌组且不报错
      const empty = await flashcards.loadDeck(bookDir);
      assert.deepEqual(empty.cards, []);

      // 新增闪卡（含费曼抽查字段、原文引用、回跳锚点与标签去重）
      const added1 = await flashcards.addCard(bookDir, {
        front: '用自己的话解释什么是 CAP 定理中的分区容错性？',
        back: '当网络发生分区导致节点间消息丢失或延迟时，系统仍需对外继续运行；此时只能在一致性与可用性间权衡。',
        sourceQuote: '在分布式系统中，网络分区是不可避免的客观现实。',
        anchorUri: 'kira-book://book-arch?ch=2&block=14',
        tags: ['分布式', '架构', '分布式'],
        cardType: 'feynman',
        now: t0,
      }, { bookId: 'book-arch', bookTitle: '数据密集型应用系统设计' });

      assert.equal(added1.card.cardType, 'feynman');
      assert.deepEqual(added1.card.tags, ['分布式', '架构']);
      assert.equal(added1.card.anchorUri, 'kira-book://book-arch?ch=2&block=14');

      const added2 = await flashcards.addCard(bookDir, {
        front: '什么是 LSM-Tree 的核心写放大权衡？',
        back: '顺序追加写换取高写入吞吐，代价是后台 Compaction 带来的写放大与读放大。',
        tags: ['存储'],
        now: t0 + 1000,
      });

      // 确认无残留临时文件
      const files = fs.readdirSync(bookDir);
      assert(files.includes(flashcards.FLASHCARDS_FILENAME));
      assert(!files.some((f) => f.includes('.tmp')));

      // 更新内容不破坏复习进度
      const rev = await flashcards.reviewCard(bookDir, added1.card.id, 3, t0 + 5000);
      assert.equal(rev.card.reps, 1);
      assert.equal(rev.card.intervalDays, 1);
      assert.equal(rev.card.history.length, 1);

      const upd = await flashcards.updateCard(bookDir, added1.card.id, {
        back: '更新后的费曼解释：分区必然发生，需在 C 与 A 间取舍。',
        tags: ['分布式', '费曼'],
      }, { now: t0 + 6000 });
      assert.equal(upd.card.reps, 1, '常规文本编辑不得清空已有记忆进度');
      assert.equal(upd.card.intervalDays, 1);
      assert.deepEqual(upd.card.tags, ['分布式', '费曼']);

      // 到期队列与统计
      const dueNow = await flashcards.getDueCards(bookDir, t0 + 10000);
      assert.equal(dueNow.length, 1, '已复习 card1 次日到期，当前仅 card2 待复习');
      assert.equal(dueNow[0].id, added2.card.id);

      const stats = await flashcards.getDeckStats(bookDir, t0 + 10000);
      assert.equal(stats.total, 2);
      assert.equal(stats.dueCount, 1);
      assert.equal(stats.newCount, 1);
      assert.equal(stats.reviewCount, 1);
      assert.equal(stats.reviewedTodayCount, 1);
      assert.equal(stats.nextDueAt, rev.card.dueAt);

      // 删除卡片
      await flashcards.deleteCard(bookDir, added2.card.id);
      const afterDel = await flashcards.loadDeck(bookDir);
      assert.equal(afterDel.cards.length, 1);

      // 损坏 JSON 文件时报错但不覆盖原文件
      const filePath = path.join(bookDir, flashcards.FLASHCARDS_FILENAME);
      const backup = fs.readFileSync(filePath, 'utf8');
      fs.writeFileSync(filePath, '{损坏的JSON', 'utf8');
      await assert.rejects(() => flashcards.loadDeck(bookDir), /无法解析/);
      assert.equal(fs.readFileSync(filePath, 'utf8'), '{损坏的JSON');
      fs.writeFileSync(filePath, backup, 'utf8');
    });

    await test('跨书汇总「今日待复习」队列：多书聚合、优先级排序与坏目录容错', async () => {
      const now = new Date(2026, 4, 15, 10, 0, 0).getTime();
      const dirA = path.join(temp, 'cross-book-a');
      const dirB = path.join(temp, 'cross-book-b');
      const dirC = path.join(temp, 'cross-book-empty');
      const dirBroken = path.join(temp, 'cross-book-broken');
      fs.mkdirSync(dirBroken, { recursive: true });
      fs.writeFileSync(path.join(dirBroken, flashcards.FLASHCARDS_FILENAME), 'NOT_JSON', 'utf8');

      // A 书：1 张重学中(30分钟后今日到期)、1 张新卡、1 张 3 天后才到期
      const a1 = await flashcards.addCard(dirA, {
        front: 'A1 重学卡',
        back: '答案 A1',
        tags: ['核心'],
        now: now - 3 * flashcards.DAY_MS,
      }, { bookId: 'book-a', bookTitle: '三体' });
      await flashcards.reviewCard(dirA, a1.card.id, 3, now - 2 * flashcards.DAY_MS);
      await flashcards.reviewCard(dirA, a1.card.id, 1, now); // 10分钟后到期，属「今日待复习」

      await flashcards.addCard(dirA, {
        front: 'A2 新卡',
        back: '答案 A2',
        tags: ['核心'],
        now: now - 1000,
      });

      const a3 = await flashcards.addCard(dirA, {
        front: 'A3 未来卡',
        back: '答案 A3',
        now: now - 5000,
      });
      await flashcards.reviewCard(dirA, a3.card.id, 4, now); // Easy -> 4天后

      // B 书：1 张已超期旧复习卡
      const b1 = await flashcards.addCard(dirB, {
        front: 'B1 超期卡',
        back: '答案 B1',
        tags: ['历史'],
        now: now - 5 * flashcards.DAY_MS,
      }, { bookId: 'book-b', bookTitle: '万历十五年' });
      await flashcards.reviewCard(dirB, b1.card.id, 3, now - 3 * flashcards.DAY_MS); // 2天前就到期

      const summary = await flashcards.getCrossBookDueQueue([
        { companionDir: dirA, bookId: 'book-a', bookTitle: '三体' },
        { companionDir: dirB, bookId: 'book-b', bookTitle: '万历十五年' },
        { companionDir: dirC, bookId: 'book-c', bookTitle: '尚未建卡的书' },
        { companionDir: dirBroken, bookId: 'book-bad', bookTitle: '损坏的书' },
      ], now, { untilEndOfDay: true });

      assert.equal(summary.totalDue, 3, '今日待复习共 3 张（A1 重学 + B1 超期 + A2 新卡）');
      assert.equal(summary.warnings.length, 1, '损坏文件应记录到 warnings 而非中断全局队列');
      assert.equal(summary.warnings[0].bookId, 'book-bad');
      assert.equal(summary.byBook.length, 3);

      // 优先级：重学(relearning) > 超期复习(review) > 新卡(new)
      assert.equal(summary.queue[0].front, 'A1 重学卡');
      assert.equal(summary.queue[0].bookTitle, '三体');
      assert.equal(summary.queue[1].front, 'B1 超期卡');
      assert.equal(summary.queue[1].bookTitle, '万历十五年');
      assert.equal(summary.queue[2].front, 'A2 新卡');

      // 按 tag 与 limit 过滤
      const coreOnly = await flashcards.getCrossBookDueQueue([dirA, dirB], now, { tag: '核心', limit: 1 });
      assert.equal(coreOnly.totalDue, 2);
      assert.equal(coreOnly.queue.length, 1);
      assert.equal(coreOnly.queue[0].front, 'A1 重学卡');
    });

    // =========================================================================
    // 二、全书术语表 / 人物速查引擎（reader-glossary.js）
    // =========================================================================
    await test('glossary.md 双向解析与序列化保真（保留表格外自定义注释与转义字符）', async () => {
      const sampleMd = [
        '---',
        'book_id: "three-body"',
        '---',
        '',
        '# 《三体》术语与人物档案',
        '',
        '> 手写引言：本段自定义说明必须原封不动保留！',
        '',
        '| 术语 | 别名 | 释义 | 分类 | 来源锚点 |',
        '| --- | --- | --- | --- | --- |',
        '| 黑暗森林 | Dark Forest、黑森法则 | 宇宙文明间存在猜疑链 \\| 技术爆炸两大公理<br>暴露坐标即招致打击 | 概念 | [第12章](kira-book://three-body?ch=11&block=4) |',
        '| 罗辑 | 面壁者罗辑 | 提出宇宙社会学并建立威慑体系的社会学家 | 人物 | kira-book://three-body?ch=2&block=8 |',
        '',
        '## 手写人物关系草图（表后自定义段落）',
        '',
        '- 罗辑 -> 执剑人 -> 威慑三体世界',
        '- 史强 -> 保护罗辑',
        '',
      ].join('\n');

      const parsed = glossary.parseGlossaryMarkdown(sampleMd);
      assert.equal(parsed.hasTable, true);
      assert.equal(parsed.terms.length, 2);
      assert.equal(parsed.terms[0].term, '黑暗森林');
      assert.deepEqual(parsed.terms[0].aliases, ['Dark Forest', '黑森法则']);
      assert.equal(parsed.terms[0].definition, '宇宙文明间存在猜疑链 | 技术爆炸两大公理\n暴露坐标即招致打击');
      assert.equal(parsed.terms[0].category, '概念');
      assert.equal(parsed.terms[0].anchorUri, 'kira-book://three-body?ch=11&block=4');
      assert.equal(parsed.terms[0].anchorLabel, '第12章');
      assert.equal(parsed.terms[1].anchorUri, 'kira-book://three-body?ch=2&block=8');

      const roundTripped = glossary.serializeGlossaryMarkdown(parsed.terms, parsed);
      assert(roundTripped.includes('book_id: "three-body"'), '保留 Frontmatter');
      assert(roundTripped.includes('> 手写引言：本段自定义说明必须原封不动保留！'), '保留表前注释');
      assert(roundTripped.includes('## 手写人物关系草图（表后自定义段落）'), '保留表后注释标题');
      assert(roundTripped.includes('- 史强 -> 保护罗辑'), '保留表后注释正文');

      const reparsed = glossary.parseGlossaryMarkdown(roundTripped);
      assert.deepEqual(reparsed.terms, parsed.terms, '二次解析后术语数据完全一致');

      // 磁盘 CRUD：upsertTerm 新增 / 更新 + deleteTerm，全程不丢表外注释
      const dir = path.join(temp, 'glossary-book');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, glossary.GLOSSARY_FILENAME), sampleMd, 'utf8');

      const ins = await glossary.upsertTerm(dir, {
        term: '智子',
        aliases: ['Sophon'],
        definition: '将质子二维展开后蚀刻电路形成的微观超级计算机',
        category: '科技',
        anchorUri: 'kira-book://three-body?ch=20&block=1',
      });
      assert.equal(ins.action, 'created');
      assert.equal(ins.terms.length, 3);

      const upd = await glossary.upsertTerm(dir, {
        term: '罗辑',
        aliases: ['面壁者罗辑', '执剑人'],
        definition: '第一任执剑人，宇宙社会学创立者',
        category: '人物',
        anchorUri: 'kira-book://three-body?ch=2&block=8',
      });
      assert.equal(upd.action, 'updated');
      assert.equal(upd.terms.length, 3);

      const del = await glossary.deleteTerm(dir, '智子');
      assert.equal(del.deleted.term, '智子');
      assert.equal(del.terms.length, 2);

      const finalDisk = fs.readFileSync(path.join(dir, glossary.GLOSSARY_FILENAME), 'utf8');
      assert(finalDisk.includes('> 手写引言：本段自定义说明必须原封不动保留！'));
      assert(finalDisk.includes('- 史强 -> 保护罗辑'));
      assert(finalDisk.includes('第一任执剑人'));

      // 纯注释无表格文件首次追加表格不丢原注释
      const noteOnlyDir = path.join(temp, 'glossary-note-only');
      fs.mkdirSync(noteOnlyDir, { recursive: true });
      fs.writeFileSync(path.join(noteOnlyDir, glossary.GLOSSARY_FILENAME), '# 阅读备注\n\n尚未整理表格。\n', 'utf8');
      await glossary.upsertTerm(noteOnlyDir, { term: '猜疑链', definition: '文明间无法判断对方善意与否', category: '概念' });
      const merged = fs.readFileSync(path.join(noteOnlyDir, glossary.GLOSSARY_FILENAME), 'utf8');
      assert(merged.includes('# 阅读备注\n\n尚未整理表格。'));
      assert(merged.includes('| 猜疑链 |'));
    });

    await test('正文术语匹配：最长优先、主词+别名、英文大小写不敏感整词边界、中文精准不重叠', async () => {
      const terms = [
        { term: '神经网络', aliases: ['NN'], definition: '基础神经网络', category: '概念', anchorUri: 'kira-book://b?ch=1' },
        { term: '深度神经网络', aliases: ['DNN'], definition: '多层深度网络', category: '概念', anchorUri: 'kira-book://b?ch=2' },
        { term: 'AI', aliases: ['Artificial Intelligence'], definition: '人工智能', category: '术语', anchorUri: 'kira-book://b?ch=3' },
        { term: 'React', aliases: [], definition: '前端视图库', category: '框架', anchorUri: '' },
        { term: 'React Native', aliases: ['RN'], definition: '跨端移动框架', category: '框架', anchorUri: '' },
        { term: 'C++', aliases: [], definition: '系统编程语言', category: '语言', anchorUri: '' },
        { term: 'Node.js', aliases: [], definition: 'JS 运行时', category: '运行时', anchorUri: '' },
        { term: '三体', aliases: [], definition: '三体文明', category: '势力', anchorUri: '' },
        { term: '三体世界', aliases: ['Trisolaris'], definition: '三体行星系统', category: '地点', anchorUri: '' },
        { term: 'GPT模型', aliases: [], definition: '生成式预训练模型', category: '模型', anchorUri: '' },
      ];

      // 1. 最长优先 + 别名 + 中文精准匹配
      const text1 = '在三体世界中，三体舰队利用深度神经网络和神经网络，通过dnn加速推理。';
      const m1 = glossary.findTermsInText(text1, terms);
      assert.deepEqual(
        m1.map((x) => [x.matchedText, x.term, x.matchedAlias]),
        [
          ['三体世界', '三体世界', null],
          ['三体', '三体', null],
          ['深度神经网络', '深度神经网络', null],
          ['神经网络', '神经网络', null],
          ['dnn', '深度神经网络', 'DNN'],
        ]
      );
      for (let i = 0; i < m1.length; i++) {
        assert.equal(text1.slice(m1[i].start, m1[i].end), m1[i].matchedText);
        if (i > 0) assert(m1[i].start >= m1[i - 1].end, '匹配区间严格不重叠');
      }

      // 2. 英文大小写不敏感 + 严格整词边界（不误匹配 email / main / OpenAI / AIX / C++20 / myNode.js / myGPT模型）
      const text2 = 'Send email via main OpenAI AIX, then run ai and AI with React Native, React, C++, C++20, node.js, myNode.js, 使用GPT模型与myGPT模型。';
      const m2 = glossary.findTermsInText(text2, terms);
      assert.deepEqual(
        m2.map((x) => [x.matchedText, x.term]),
        [
          ['ai', 'AI'],
          ['AI', 'AI'],
          ['React Native', 'React Native'],
          ['React', 'React'],
          ['C++', 'C++'],
          ['node.js', 'Node.js'],
          ['GPT模型', 'GPT模型'],
        ]
      );

      // 3. 跨起点重叠时全局最长优先（`甲乙`[0..2] vs `乙丙丁`[1..4] -> 必须选中更长的 `乙丙丁`）
      const overlapMatches = glossary.findTermsInText('甲乙丙丁', [
        { term: '甲乙', aliases: [], definition: '短词' },
        { term: '乙丙丁', aliases: [], definition: '长词' },
      ]);
      assert.equal(overlapMatches.length, 1);
      assert.equal(overlapMatches[0].term, '乙丙丁');

      // 4. firstOccurrenceOnly 去重模式
      const onceMatches = glossary.findTermsInText('AI 与 ai 以及 Artificial Intelligence', terms, { firstOccurrenceOnly: true });
      assert.equal(onceMatches.length, 1);
      assert.equal(onceMatches[0].matchedText, 'AI');
    });

    // =========================================================================
    // 三、轻量自然 AI 听书引擎（reader-edge-tts.js）
    // =========================================================================
    await test('Edge-TTS 内置人声、SSML 安全转义防注入、参数格式化与 Sec-MS-GEC 令牌', async () => {
      const allVoices = edgeTts.listVoices();
      assert(allVoices.some((v) => v.id === 'zh-CN-XiaoxiaoNeural'));
      assert(allVoices.some((v) => v.id === 'zh-CN-YunxiNeural'));
      assert(allVoices.some((v) => v.id === 'en-US-AriaNeural'));
      assert(edgeTts.listVoices('zh').every((v) => v.locale.startsWith('zh')));
      assert(edgeTts.listVoices('en').every((v) => v.locale.startsWith('en')));

      // 拒绝非法语音名注入
      assert.throws(() => edgeTts.resolveVoice("zh-CN-XiaoxiaoNeural'><script>"), /无效的语音人声/);

      // SSML 安全转义 + 控制字符剥离
      const malicious = "你好 <break time='9s'/> & \"世界\" \x00\x07 </voice><script>alert(1)</script>";
      const ssml = edgeTts.buildSsml({
        text: malicious,
        voice: 'zh-CN-YunxiNeural',
        rate: 1.25,
        pitch: -5,
      });
      assert(ssml.includes("xml:lang='zh-CN'"));
      assert(ssml.includes("name='zh-CN-YunxiNeural'"));
      assert(ssml.includes("rate='+25%'"));
      assert(ssml.includes("pitch='-5Hz'"));
      assert(!ssml.includes('<script>'), '脚本标签必须被转义');
      assert(!ssml.includes('<break'), 'SSML 注入标签必须被转义');
      assert(!/[\x00-\x08]/.test(ssml), '非法 XML 控制字符必须被剥离');
      assert(ssml.includes('&lt;break time=&apos;9s&apos;/&gt; &amp; &quot;世界&quot;'));

      // 语速/音调上下限钳位
      assert.equal(edgeTts.formatRate(0.1), '-75%');
      assert.equal(edgeTts.formatRate(5.0), '+200%');
      assert.equal(edgeTts.formatRate('-20%'), '-20%');
      assert.equal(edgeTts.formatPitch(120), '+50Hz');
      assert.equal(edgeTts.formatPitch('-80Hz'), '-50Hz');

      // Sec-MS-GEC 在同一 5 分钟窗口内确定性一致且为 64 位大写 hex
      const tBase = Date.UTC(2026, 4, 15, 12, 1, 10);
      const gec1 = edgeTts.generateSecMsGec(tBase);
      const gec2 = edgeTts.generateSecMsGec(tBase + 90 * 1000);
      const gecNextWindow = edgeTts.generateSecMsGec(tBase + 6 * 60 * 1000);
      assert.match(gec1, /^[0-9A-F]{64}$/);
      assert.equal(gec1, gec2);
      assert.notEqual(gec1, gecNextWindow);
    });

    await test('Edge-TTS 模拟 WebSocket 协议流解析音频 Buffer、句/词级时间边界与本地 LRU 缓存', async () => {
      const cacheDir = path.join(temp, 'tts-cache');
      const chunk1 = Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x01]);
      const chunk2 = Buffer.from([0xff, 0xfb, 0x90, 0x64, 0xaa, 0xbb, 0xcc, 0xdd]);

      const { MockWebSocket, stats } = createMockWebSocketClass((ws) => {
        ws._onClientSend = (msg) => {
          if (!String(msg).includes('Path:ssml')) return;
          // 依次推送 metadata、两段音频帧（混入一段非音频二进制帧验证过滤）、turn.end
          ws.emitMessage(buildMockMetadataTextFrame([
            {
              Type: 'SentenceBoundary',
              Data: { Offset: 500000, Duration: 12000000, text: { Text: '第一句测试。' } },
            },
            {
              Type: 'WordBoundary',
              Data: { Offset: 500000, Duration: 4000000, text: { Text: '第一句' } },
            },
          ]));
          ws.emitMessage(buildMockBinaryFrame('X-RequestId:r1\r\nContent-Type:audio/mpeg\r\nPath:audio', chunk1));
          ws.emitMessage(buildMockBinaryFrame('X-RequestId:r1\r\nPath:other', Buffer.from([0x01, 0x02])));
          ws.emitMessage(buildMockBinaryFrame('X-RequestId:r1\r\nContent-Type:audio/mpeg\r\nPath:audio', chunk2));
          ws.emitMessage(buildMockMetadataTextFrame([
            {
              Type: 'SentenceBoundary',
              Data: { Offset: 13000000, Duration: 9500000, text: { Text: '第二句朗读。' } },
            },
          ]));
          ws.emitMessage(buildMockTurnEndFrame());
        };
        ws.emitOpen();
      });

      const tts = edgeTts.createEdgeTtsService({
        cacheDir,
        maxCacheEntries: 2,
        maxCacheBytes: 1024 * 1024,
        WebSocketImpl: MockWebSocket,
      });

      // 首次合成走 WebSocket
      const res1 = await tts.synthesize({
        text: '第一句测试。第二句朗读。',
        voice: 'zh-CN-XiaoxiaoNeural',
        rate: 1.1,
      });

      assert.equal(res1.fromCache, false);
      assert.equal(stats.connections, 1);
      assert.equal(res1.mimeType, 'audio/mpeg');
      assert.deepEqual(res1.audioBuffer, Buffer.concat([chunk1, chunk2]));
      assert.equal(res1.boundaries.length, 3);
      assert.deepEqual(res1.boundaries[0], { type: 'sentence', offsetMs: 50, durationMs: 1200, text: '第一句测试。' });
      assert.deepEqual(res1.boundaries[1], { type: 'word', offsetMs: 50, durationMs: 400, text: '第一句' });
      assert.deepEqual(res1.boundaries[2], { type: 'sentence', offsetMs: 1300, durationMs: 950, text: '第二句朗读。' });
      assert(stats.sentMessages.some((m) => m.includes('Path:speech.config') && m.includes('sentenceBoundaryEnabled')));
      assert(stats.sentMessages.some((m) => m.includes('Path:ssml') && m.includes("rate='+10%'")));

      // 相同参数第二次调用命中本地缓存（连接数不增加）
      const res1Cached = await tts.synthesize({
        text: '第一句测试。第二句朗读。',
        voice: 'zh-CN-XiaoxiaoNeural',
        rate: 1.1,
      });
      assert.equal(res1Cached.fromCache, true);
      assert.equal(stats.connections, 1);
      assert.equal(res1Cached.cacheKey, res1.cacheKey);
      assert.deepEqual(res1Cached.audioBuffer, res1.audioBuffer);
      assert.deepEqual(res1Cached.boundaries, res1.boundaries);

      // 不同语速走新缓存键；测试 maxCacheEntries=2 的 LRU 淘汰（刷新 res1，再写第 2、第 3 条）
      await new Promise((r) => setTimeout(r, 25));
      const res2 = await tts.synthesize({ text: '第二段缓存内容', voice: 'zh-CN-XiaoxiaoNeural', rate: 1.0 });
      assert.equal(stats.connections, 2);

      // 再次访问 res1 刷新其 LRU 时间戳，使 res2 成为最久未访问
      await new Promise((r) => setTimeout(r, 25));
      const res1Touch = await tts.synthesize({ text: '第一句测试。第二句朗读。', voice: 'zh-CN-XiaoxiaoNeural', rate: 1.1 });
      assert.equal(res1Touch.fromCache, true);

      await new Promise((r) => setTimeout(r, 25));
      const res3 = await tts.synthesize({ text: '第三段触发淘汰', voice: 'en-US-AriaNeural', rate: 1.0 });
      assert.equal(stats.connections, 3);

      const cacheStats = await tts.getCacheStats();
      assert.equal(cacheStats.count, 2, 'LRU 容量上限为 2，最久未访问的条目应被淘汰');
      assert(fs.existsSync(path.join(cacheDir, `${res1.cacheKey}.mp3`)), '近期访问的 res1 应保留');
      assert(fs.existsSync(path.join(cacheDir, `${res3.cacheKey}.mp3`)), '新写入的 res3 应保留');
      assert(!fs.existsSync(path.join(cacheDir, `${res2.cacheKey}.mp3`)), '最久未访问的 res2 应被淘汰');

      const cleared = await tts.clearCache();
      assert.equal(cleared.cleared, 2);
      assert.equal((await tts.getCacheStats()).count, 0);
    });

    await test('Edge-TTS 超时、网络异常、空音频与取消时优雅降级报错（推荐回退 speechSynthesis）', async () => {
      // 1. 网络错误
      const { MockWebSocket: FailWs } = createMockWebSocketClass((ws) => {
        ws.emitError('ECONNRESET');
      });
      const failSvc = edgeTts.createEdgeTtsService({ cacheDir: path.join(temp, 'tts-fail'), WebSocketImpl: FailWs });
      await assert.rejects(
        () => failSvc.synthesize({ text: '网络失败测试', useCache: false }),
        (err) => err.code === 'TTS_NETWORK_ERROR' && err.fallbackRecommended === true
      );
      const safeNet = await failSvc.synthesizeSafe({ text: '网络失败安全包装', useCache: false });
      assert.equal(safeNet.ok, false);
      assert.equal(safeNet.code, 'TTS_NETWORK_ERROR');
      assert.equal(safeNet.fallbackRecommended, true);

      // 2. 超时降级
      const { MockWebSocket: HangWs } = createMockWebSocketClass((ws) => {
        ws.emitOpen(); // 打开后永不回包
      });
      const timeoutSvc = edgeTts.createEdgeTtsService({
        cacheDir: path.join(temp, 'tts-timeout'),
        timeoutMs: 60,
        WebSocketImpl: HangWs,
      });
      const safeTimeout = await timeoutSvc.synthesizeSafe({ text: '超时测试', useCache: false });
      assert.equal(safeTimeout.ok, false);
      assert.equal(safeTimeout.code, 'TTS_TIMEOUT');
      assert.equal(safeTimeout.fallbackRecommended, true);

      // 3. 空音频响应
      const { MockWebSocket: EmptyAudioWs } = createMockWebSocketClass((ws) => {
        ws._onClientSend = (msg) => {
          if (String(msg).includes('Path:ssml')) ws.emitMessage(buildMockTurnEndFrame());
        };
        ws.emitOpen();
      });
      const emptySvc = edgeTts.createEdgeTtsService({ cacheDir: path.join(temp, 'tts-empty'), WebSocketImpl: EmptyAudioWs });
      const safeEmpty = await emptySvc.synthesizeSafe({ text: '空音频测试', useCache: false });
      assert.equal(safeEmpty.ok, false);
      assert.equal(safeEmpty.code, 'TTS_EMPTY_AUDIO');
      assert.equal(safeEmpty.fallbackRecommended, true);

      // 4. 空输入与 AbortSignal
      const safeInvalid = await emptySvc.synthesizeSafe({ text: '   ' });
      assert.equal(safeInvalid.ok, false);
      assert.equal(safeInvalid.code, 'TTS_INVALID_INPUT');

      const ac = new AbortController();
      ac.abort();
      const safeAbort = await emptySvc.synthesizeSafe({ text: '已取消', signal: ac.signal, useCache: false });
      assert.equal(safeAbort.ok, false);
      assert.equal(safeAbort.code, 'TTS_ABORTED');
    });

    console.log(`\nALL ${passed} P3 ENGINE TESTS PASSED`);
  } finally {
    assert.equal(path.dirname(temp), fs.realpathSync.native(os.tmpdir()));
    assert(path.basename(temp).startsWith('myide-reader-p3-'));
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
