// 网页长文剪藏 & 在线 PDF 入库引擎：零外部依赖（仅用 Node 内置模块与原子写工具），
// 实现容错 HTML5 解析、多站点正文提取与去噪、结构化 Markdown 转换、YAML Frontmatter 生成、
// 在线 PDF/网页分流判定、安全 Windows 文件名去重与防路径穿越原子入库。
'use strict';

const fs = require('fs');
const p = fs.promises;
const path = require('path');
const FileWrite = require('../files/file-write');

const DEFAULT_SUB_DIR = '网页剪藏';
const DEFAULT_FALLBACK_TITLE = '未命名剪藏';
const MAX_FILENAME_STEM = 100;
const MAX_HTML_BYTES = 20 * 1024 * 1024;
const MAX_DEDUPE_ATTEMPTS = 999;

// HTML5 空元素（无闭合标签）
const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

// 原始内容标签（内部不解析子标签）
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title']);

// 需要彻底剔除的噪声标签
const STRIP_TAGS = new Set([
  'script', 'style', 'noscript', 'template', 'iframe', 'svg', 'canvas',
  'nav', 'header', 'footer', 'aside', 'form', 'button', 'input', 'select',
  'textarea', 'dialog', 'menu', 'object', 'embed', 'audio', 'video',
]);

// 块级标签（用于自动闭合 <p> 与文本分段）
const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'dd', 'details', 'dialog',
  'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'li',
  'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul',
]);

const NOISE_ROLES = new Set([
  'navigation', 'banner', 'contentinfo', 'complementary', 'search', 'dialog', 'alertdialog',
]);

// 精确边界匹配的噪声 class/id 正则（避免误伤 article-content / main-body 等正文容器）
const NOISE_ATTR_RE = /(?:^|[\s_-])(?:ad|ads|adsense|advert|advertisement|advertorial|banner-ad|sponsor|sponsored|promo|promotion|google-ad|ad-container|ad-box|ad-wrapper|ad-slot|ad-banner|comment|comments|comment-list|comment-box|comments-container|comment-area|comment-section|disqus|gitalk|utterances|waline|valine|twikoo|reply-list|sidebar|side-bar|navbar|nav-bar|topbar|top-bar|breadcrumb|breadcrumbs|pagination|pager|share|share-bar|social-share|related-posts|related-articles|recommend|recommendations|copyright-bar|cookie-banner|modal|popup|toast|toolbar|login-wall|paywall-banner|cornerbuttons|contentitem-actions|post-sideactions|recommendations-main|reward|qr_code_pc|js_pc_qr_code|rich_media_tool|js_tags|bottom-bar|toc-sidebar)(?:$|[\s_-])/i;

// 已知正文容器特征（不会被噪声正则误杀，且在定位正文时高优先级命中）
const POSITIVE_CONTENT_RE = /(?:^|[\s_-])(?:article|article-content|article-body|article-viewer|post-content|post-richtext|post-richtextcontainer|richcontent-inner|rich_media_content|entry-content|markdown-body|vp-doc|theme-doc-markdown|doc-content|rst-content|prose|ztext|main-content|content-body|story-body)(?:$|[\s_-])/i;

// Windows 保留设备名（不区分大小写）
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

// 常见站点名称映射
const KNOWN_SITE_NAMES = Object.freeze({
  'zhuanlan.zhihu.com': '知乎专栏',
  'www.zhihu.com': '知乎',
  'zhihu.com': '知乎',
  'mp.weixin.qq.com': '微信公众号',
  'juejin.cn': '掘金',
  'github.com': 'GitHub',
  'segmentfault.com': 'SegmentFault',
  'www.cnblogs.com': '博客园',
  'blog.csdn.net': 'CSDN',
  'developer.mozilla.org': 'MDN Web Docs',
  'medium.com': 'Medium',
  'sspai.com': '少数派',
  'www.ruanyifeng.com': '阮一峰的网络日志',
});

const NAMED_ENTITIES = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  divide: '÷',
  laquo: '«',
  raquo: '»',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  middot: '·',
  bull: '•',
  rarr: '→',
  larr: '←',
  uarr: '↑',
  darr: '↓',
  le: '≤',
  ge: '≥',
  ne: '≠',
  plusmn: '±',
  deg: '°',
  sect: '§',
  para: '¶',
});

// =============================================================================
// 1. 轻量级容错 HTML5 解析器与 DOM 工具
// =============================================================================

function decodeHtmlEntities(input) {
  if (!input || typeof input !== 'string' || !input.includes('&')) return input || '';
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (full, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      if (Number.isInteger(code) && code >= 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return full;
        }
      }
      return full;
    }
    const named = NAMED_ENTITIES[body] || NAMED_ENTITIES[body.toLowerCase()];
    return named !== undefined ? named : full;
  });
}

function parseAttributes(attrText) {
  const attrs = Object.create(null);
  if (!attrText) return attrs;
  const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = re.exec(attrText)) !== null) {
    const name = match[1].toLowerCase();
    const rawVal = match[2] !== undefined
      ? match[2]
      : (match[3] !== undefined ? match[3] : (match[4] !== undefined ? match[4] : ''));
    attrs[name] = decodeHtmlEntities(rawVal);
  }
  return attrs;
}

function createNode(type, tag, attrs) {
  return {
    type,
    tag: tag || '',
    attrs: attrs || Object.create(null),
    children: [],
    parent: null,
    text: '',
  };
}

function appendChild(parent, child) {
  child.parent = parent;
  parent.children.push(child);
}

function shouldAutoClose(openTag, incomingTag) {
  if (openTag === 'p' && BLOCK_TAGS.has(incomingTag)) return true;
  if (openTag === 'li' && incomingTag === 'li') return true;
  if ((openTag === 'dt' || openTag === 'dd') && (incomingTag === 'dt' || incomingTag === 'dd')) return true;
  if ((openTag === 'td' || openTag === 'th') && (incomingTag === 'td' || incomingTag === 'th' || incomingTag === 'tr')) return true;
  if (openTag === 'tr' && (incomingTag === 'tr' || incomingTag === 'thead' || incomingTag === 'tbody' || incomingTag === 'tfoot')) return true;
  if ((openTag === 'thead' || openTag === 'tbody' || openTag === 'tfoot') &&
    (incomingTag === 'thead' || incomingTag === 'tbody' || incomingTag === 'tfoot')) return true;
  return false;
}

function parseHtmlToTree(html) {
  const src = String(html || '');
  const root = createNode('root', '#root');
  const stack = [root];
  const len = src.length;
  let pos = 0;

  while (pos < len) {
    const lt = src.indexOf('<', pos);
    if (lt === -1) {
      if (pos < len) {
        const textNode = createNode('text', '#text');
        textNode.text = decodeHtmlEntities(src.slice(pos));
        appendChild(stack[stack.length - 1], textNode);
      }
      break;
    }

    if (lt > pos) {
      const textNode = createNode('text', '#text');
      textNode.text = decodeHtmlEntities(src.slice(pos, lt));
      appendChild(stack[stack.length - 1], textNode);
    }

    // HTML 注释 <!-- ... -->
    if (src.startsWith('<!--', lt)) {
      const endComment = src.indexOf('-->', lt + 4);
      pos = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (src.startsWith('<![CDATA[', lt)) {
      const endCdata = src.indexOf(']]>', lt + 9);
      const raw = endCdata === -1 ? src.slice(lt + 9) : src.slice(lt + 9, endCdata);
      const textNode = createNode('text', '#text');
      textNode.text = raw;
      appendChild(stack[stack.length - 1], textNode);
      pos = endCdata === -1 ? len : endCdata + 3;
      continue;
    }

    // DOCTYPE / XML 声明 <!...> 或 <?...>
    if (src[lt + 1] === '!' || src[lt + 1] === '?') {
      const endDecl = src.indexOf('>', lt + 2);
      pos = endDecl === -1 ? len : endDecl + 1;
      continue;
    }

    // 闭合标签 </tag>
    if (src[lt + 1] === '/') {
      const endClose = src.indexOf('>', lt + 2);
      if (endClose === -1) break;
      const closeTag = src.slice(lt + 2, endClose).trim().toLowerCase().split(/\s+/)[0];
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closeTag) {
          stack.length = i;
          break;
        }
      }
      pos = endClose + 1;
      continue;
    }

    // 普通起始标签 <tag ...>
    const tagNameMatch = /^<([a-zA-Z][a-zA-Z0-9:-]*)/.exec(src.slice(lt, lt + 64));
    if (!tagNameMatch) {
      // 裸 '<' 字符作为普通文本保留
      const textNode = createNode('text', '#text');
      textNode.text = '<';
      appendChild(stack[stack.length - 1], textNode);
      pos = lt + 1;
      continue;
    }

    const tagName = tagNameMatch[1].toLowerCase();
    let cursor = lt + 1 + tagNameMatch[1].length;
    let quote = '';
    while (cursor < len) {
      const ch = src[cursor];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      cursor++;
    }
    if (cursor >= len) break;

    let rawAttrs = src.slice(lt + 1 + tagNameMatch[1].length, cursor);
    const selfClosing = /\/\s*$/.test(rawAttrs);
    if (selfClosing) {
      rawAttrs = rawAttrs.replace(/\/\s*$/, '');
    }

    while (stack.length > 1 && shouldAutoClose(stack[stack.length - 1].tag, tagName)) {
      stack.pop();
    }

    const el = createNode('element', tagName, parseAttributes(rawAttrs));
    appendChild(stack[stack.length - 1], el);
    pos = cursor + 1;

    // 原始内容标签：扫描直至对应闭合标签
    if (!selfClosing && RAW_TEXT_TAGS.has(tagName)) {
      const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
      const rest = src.slice(pos);
      const closeMatch = closeRe.exec(rest);
      const inner = closeMatch ? rest.slice(0, closeMatch.index) : rest;
      if (inner) {
        const textNode = createNode('text', '#text');
        textNode.text = tagName === 'title' || tagName === 'textarea' ? decodeHtmlEntities(inner) : inner;
        appendChild(el, textNode);
      }
      pos = closeMatch ? pos + closeMatch.index + closeMatch[0].length : len;
      continue;
    }

    if (!selfClosing && !VOID_TAGS.has(tagName)) {
      stack.push(el);
    }
  }

  return root;
}

function walkElements(node, visitor) {
  if (!node || !Array.isArray(node.children)) return;
  for (const child of node.children) {
    if (child.type !== 'element') continue;
    const ret = visitor(child);
    if (ret === false) continue;
    walkElements(child, visitor);
  }
}

function findFirstElement(root, predicate) {
  let found = null;
  function dfs(node) {
    if (found || !node || !Array.isArray(node.children)) return;
    for (const child of node.children) {
      if (child.type !== 'element') continue;
      if (predicate(child)) {
        found = child;
        return;
      }
      dfs(child);
      if (found) return;
    }
  }
  dfs(root);
  return found;
}

function findAllElements(root, predicate) {
  const results = [];
  walkElements(root, (el) => {
    if (predicate(el)) results.push(el);
  });
  return results;
}

function getClassList(el) {
  const cls = el && el.attrs && el.attrs.class ? String(el.attrs.class) : '';
  if (!cls.trim()) return [];
  return cls.trim().split(/\s+/);
}

function hasClass(el, className) {
  const target = className.toLowerCase();
  return getClassList(el).some((c) => c.toLowerCase() === target);
}

function getTextContent(node, { preserveWhitespace = false } = {}) {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  let buf = '';
  for (const child of node.children || []) {
    if (child.type === 'text') {
      buf += child.text || '';
    } else if (child.type === 'element') {
      if (child.tag === 'br') {
        buf += '\n';
      } else {
        buf += getTextContent(child, { preserveWhitespace });
      }
    }
  }
  return preserveWhitespace ? buf : buf.replace(/\s+/g, ' ').trim();
}

function normalizeUrlSafe(rawUrl, baseUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^(?:javascript|vbscript|mailto|tel):/i.test(trimmed)) return '';
  if (trimmed.startsWith('#')) return '';
  if (trimmed.startsWith('data:')) return trimmed;
  try {
    if (baseUrl) {
      return new URL(trimmed, baseUrl).href;
    }
    return new URL(trimmed).href;
  } catch {
    return trimmed;
  }
}

// =============================================================================
// 2. 元数据提取、噪声剔除与正文主容器定位
// =============================================================================

function getMetaContent(root, keys) {
  const metas = findAllElements(root, (el) => el.tag === 'meta');
  for (const key of keys) {
    const lower = key.toLowerCase();
    for (const meta of metas) {
      const prop = (meta.attrs.property || '').toLowerCase();
      const name = (meta.attrs.name || '').toLowerCase();
      const itemProp = (meta.attrs.itemprop || '').toLowerCase();
      if ((prop === lower || name === lower || itemProp === lower) && meta.attrs.content) {
        const val = meta.attrs.content.trim();
        if (val) return val;
      }
    }
  }
  return '';
}

function inferSiteNameFromUrl(rawUrl) {
  if (!rawUrl) return '';
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (KNOWN_SITE_NAMES[host]) return KNOWN_SITE_NAMES[host];
    return host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function extractMetadata(root, opts = {}) {
  const explicitTitle = typeof opts.title === 'string' ? opts.title.trim() : '';
  const ogTitle = getMetaContent(root, ['og:title', 'twitter:title']);

  // 站点专用标题选择器优先于通用 <title>（避免携带 " - 知乎" 等站点后缀）
  const siteHeading = findFirstElement(root, (el) => {
    const id = (el.attrs.id || '').toLowerCase();
    if (id === 'activity-name') return true; // 微信公众号
    if (hasClass(el, 'Post-Title') || hasClass(el, 'QuestionHeader-title')) return true; // 知乎
    if (hasClass(el, 'article-title') || hasClass(el, 'post-title') || hasClass(el, 'entry-title')) return true;
    return false;
  });

  const articleH1 = findFirstElement(root, (el) => {
    if (el.tag !== 'h1') return false;
    let cur = el.parent;
    while (cur) {
      if (cur.tag === 'article' || cur.tag === 'main') return true;
      cur = cur.parent;
    }
    return false;
  });
  const anyH1 = findFirstElement(root, (el) => el.tag === 'h1');
  const titleEl = findFirstElement(root, (el) => el.tag === 'title');

  const rawTitle = explicitTitle
    || (siteHeading && getTextContent(siteHeading))
    || ogTitle
    || (articleH1 && getTextContent(articleH1))
    || (anyH1 && getTextContent(anyH1))
    || (titleEl && getTextContent(titleEl))
    || DEFAULT_FALLBACK_TITLE;

  const title = rawTitle.replace(/\s+/g, ' ').trim() || DEFAULT_FALLBACK_TITLE;

  const authorEl = findFirstElement(root, (el) => {
    const id = (el.attrs.id || '').toLowerCase();
    if (id === 'js_name' || id === 'js_author_name') return true; // 微信公众号
    if (hasClass(el, 'AuthorInfo-name') || hasClass(el, 'author-name') || hasClass(el, 'byline')) return true;
    if ((el.attrs.rel || '').toLowerCase() === 'author') return true;
    return false;
  });
  const author = getMetaContent(root, ['author', 'article:author', 'og:article:author'])
    || (authorEl && getTextContent(authorEl))
    || '';

  const siteName = getMetaContent(root, ['og:site_name', 'application-name'])
    || inferSiteNameFromUrl(opts.url);

  const excerpt = getMetaContent(root, ['description', 'og:description', 'twitter:description']);

  return { title, author: author.trim(), siteName: siteName.trim(), excerpt: excerpt.trim() };
}

function isProtectedMainElement(el) {
  if (!el || el.type !== 'element') return false;
  if (el.tag === 'body' || el.tag === 'html' || el.tag === 'article' || el.tag === 'main') return true;
  const id = (el.attrs.id || '').toLowerCase();
  if (id === 'js_content' || id === 'article_content' || id === 'content_views') return true;
  const marker = `${el.attrs.id || ''} ${el.attrs.class || ''}`;
  return POSITIVE_CONTENT_RE.test(marker);
}

function isNoiseElement(el) {
  if (!el || el.type !== 'element') return false;
  if (STRIP_TAGS.has(el.tag)) return true;

  // 显式隐藏元素
  if (Object.prototype.hasOwnProperty.call(el.attrs, 'hidden')) return true;
  if ((el.attrs['aria-hidden'] || '').toLowerCase() === 'true') return true;
  const style = (el.attrs.style || '').toLowerCase();
  if (style && /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/.test(style)) {
    return true;
  }

  // 保护正文容器不被噪声正则误删
  if (isProtectedMainElement(el)) return false;

  const role = (el.attrs.role || '').toLowerCase();
  if (NOISE_ROLES.has(role)) return true;

  const marker = `${el.attrs.id || ''} ${el.attrs.class || ''}`.trim();
  if (marker && NOISE_ATTR_RE.test(marker)) return true;

  return false;
}

function pruneNoise(node) {
  if (!node || !Array.isArray(node.children)) return;
  const kept = [];
  for (const child of node.children) {
    if (child.type === 'element') {
      if (isNoiseElement(child)) continue;
      pruneNoise(child);
    }
    kept.push(child);
  }
  node.children = kept;
}

function computeLinkDensity(el) {
  const totalLen = getTextContent(el).length;
  if (totalLen === 0) return 1;
  let linkLen = 0;
  walkElements(el, (child) => {
    if (child.tag === 'a') {
      linkLen += getTextContent(child).length;
      return false;
    }
    return true;
  });
  return linkLen / totalLen;
}

function scoreCandidateContainer(el, { minTextLen = 40 } = {}) {
  const text = getTextContent(el);
  const textLen = text.length;
  if (textLen < minTextLen) return -Infinity;

  const linkDensity = computeLinkDensity(el);
  let pCount = 0;
  let headingCount = 0;
  let codeTableCount = 0;
  let listCount = 0;

  walkElements(el, (child) => {
    if (child.tag === 'p' && getTextContent(child).length >= 15) pCount++;
    else if (/^h[1-6]$/.test(child.tag)) headingCount++;
    else if (child.tag === 'pre' || child.tag === 'table' || child.tag === 'blockquote') codeTableCount++;
    else if (child.tag === 'li') listCount++;
  });

  const punctMatches = text.match(/[，。！？；,.!?]/g);
  const punctCount = punctMatches ? punctMatches.length : 0;

  let score = Math.min(textLen, 12000) * 0.15
    + pCount * 35
    + headingCount * 20
    + codeTableCount * 45
    + Math.min(listCount, 30) * 6
    + punctCount * 3;

  const marker = `${el.attrs.id || ''} ${el.attrs.class || ''}`;
  if (POSITIVE_CONTENT_RE.test(marker)) score += 260;
  if (el.tag === 'article') score += 220;
  else if (el.tag === 'main') score += 180;

  // 高链接密度大概率是导航菜单或推荐列表，重罚
  if (linkDensity > 0.55) {
    score *= 0.15;
  } else if (linkDensity > 0.35) {
    score *= 0.55;
  }

  return score;
}

const KNOWN_CONTENT_MATCHERS = [
  { name: '#js_content', test: (el) => (el.attrs.id || '').toLowerCase() === 'js_content' },
  { name: '.rich_media_content', test: (el) => hasClass(el, 'rich_media_content') },
  { name: '.Post-RichTextContainer', test: (el) => hasClass(el, 'Post-RichTextContainer') },
  { name: '.Post-RichText', test: (el) => hasClass(el, 'Post-RichText') },
  { name: '.RichContent-inner', test: (el) => hasClass(el, 'RichContent-inner') },
  { name: '.RichText.ztext', test: (el) => hasClass(el, 'RichText') && hasClass(el, 'ztext') },
  { name: '.markdown-body', test: (el) => hasClass(el, 'markdown-body') },
  { name: '.vp-doc', test: (el) => hasClass(el, 'vp-doc') },
  { name: '.theme-doc-markdown', test: (el) => hasClass(el, 'theme-doc-markdown') },
  { name: '.article-content', test: (el) => hasClass(el, 'article-content') || hasClass(el, 'article__content') },
  { name: '.post-content', test: (el) => hasClass(el, 'post-content') || hasClass(el, 'entry-content') },
  { name: '#article_content', test: (el) => (el.attrs.id || '').toLowerCase() === 'article_content' || (el.attrs.id || '').toLowerCase() === 'content_views' },
  { name: '[itemprop="articleBody"]', test: (el) => (el.attrs.itemprop || '').toLowerCase() === 'articlebody' },
  { name: '.doc-content', test: (el) => hasClass(el, 'doc-content') || hasClass(el, 'rst-content') || hasClass(el, 'prose') },
  { name: 'article', test: (el) => el.tag === 'article' },
  { name: 'main', test: (el) => el.tag === 'main' || (el.attrs.role || '').toLowerCase() === 'main' },
];

function locateMainContainer(root) {
  const body = findFirstElement(root, (el) => el.tag === 'body') || root;

  // 第一阶段：按站点特征与语义容器精确匹配（同选择器多个候选时取文本密度最优者）
  for (const matcher of KNOWN_CONTENT_MATCHERS) {
    const matches = findAllElements(body, matcher.test);
    if (!matches.length) continue;
    let best = null;
    let bestScore = -Infinity;
    for (const candidate of matches) {
      const len = getTextContent(candidate).length;
      if (len < 1) continue;
      const sc = scoreCandidateContainer(candidate, { minTextLen: 1 });
      if (sc > bestScore) {
        bestScore = sc;
        best = candidate;
      }
    }
    if (best) {
      return { node: best, selectorMatched: matcher.name };
    }
  }

  // 第二阶段：基于文本密度与段落分布的启发式兜底
  const candidates = findAllElements(body, (el) =>
    el.tag === 'div' || el.tag === 'section' || el.tag === 'td'
  );
  let best = null;
  let bestScore = -Infinity;
  for (const candidate of candidates) {
    const sc = scoreCandidateContainer(candidate);
    if (sc > bestScore) {
      bestScore = sc;
      best = candidate;
    }
  }

  if (best && bestScore > 0) {
    return { node: best, selectorMatched: 'heuristic:text-density' };
  }
  return { node: body, selectorMatched: 'fallback:body' };
}

// =============================================================================
// 3. 结构化 HTML -> Markdown 转换器
// =============================================================================

function detectCodeLanguage(preEl, codeEl) {
  const sources = [];
  for (const el of [codeEl, preEl]) {
    if (!el || !el.attrs) continue;
    if (el.attrs['data-lang']) sources.push(`language-${el.attrs['data-lang']}`);
    if (el.attrs['data-language']) sources.push(`language-${el.attrs['data-language']}`);
    if (el.attrs.lang) sources.push(`language-${el.attrs.lang}`);
    if (el.attrs.class) sources.push(el.attrs.class);
  }
  const combined = sources.join(' ');
  const direct = combined.match(/(?:language-|lang-|highlight-source-|brush:\s*)([a-zA-Z0-9_+#.-]+)/i);
  if (direct) return direct[1].toLowerCase().replace(/^js$/, 'javascript').replace(/^py$/, 'python');

  const hljsTokens = combined.split(/\s+/).filter(Boolean);
  const ignored = new Set([
    'hljs', 'code', 'code-block', 'prettyprint', 'linenums', 'notranslate',
    'prism', 'shiki', 'highlight', 'sourcecode', 'vp-code',
  ]);
  if (hljsTokens.some((t) => t.toLowerCase() === 'hljs')) {
    for (const token of hljsTokens) {
      const low = token.toLowerCase();
      if (!ignored.has(low) && /^[a-z][a-z0-9_+#.-]{0,24}$/.test(low)) {
        return low;
      }
    }
  }
  return '';
}

function extractPreText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  if (node.type !== 'element') return '';
  if (node.tag === 'br') return '\n';

  let out = '';
  for (const child of node.children) {
    out += extractPreText(child);
  }
  // 某些站点（如微信/部分高亮库）用 <div class="line"> 或 <p> 分行包裹代码
  if ((node.tag === 'div' || node.tag === 'p') && out && !out.endsWith('\n')) {
    out += '\n';
  }
  return out;
}

function formatCodeFence(codeText, lang) {
  const normalized = String(codeText || '')
    .replace(/\r\n|\r/g, '\n')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '');
  const backtickRuns = normalized.match(/`+/g) || [];
  const maxRun = backtickRuns.reduce((m, s) => Math.max(m, s.length), 0);
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  return `\n\n${fence}${lang || ''}\n${normalized}\n${fence}\n\n`;
}

function formatInlineCode(text) {
  const clean = String(text || '').replace(/\r\n|\r|\n/g, ' ');
  if (!clean) return '';
  const runs = clean.match(/`+/g) || [];
  const maxRun = runs.reduce((m, s) => Math.max(m, s.length), 0);
  const ticks = '`'.repeat(maxRun + 1);
  const pad = clean.startsWith('`') || clean.endsWith('`') ? ' ' : '';
  return `${ticks}${pad}${clean}${pad}${ticks}`;
}

function wrapInlineMarker(content, marker) {
  const str = String(content || '');
  if (!str.trim()) return '';
  const lead = str.match(/^\s*/)[0];
  const trail = str.match(/\s*$/)[0];
  const core = str.trim();
  return `${lead}${marker}${core}${marker}${trail}`;
}

function resolveImageSrc(el, baseUrl) {
  const attrs = el.attrs || {};
  const rawSrc = (attrs.src || '').trim();
  const lazySrc = (
    attrs['data-actualsrc']
    || attrs['data-original']
    || attrs['data-src']
    || attrs['data-lazy-src']
    || attrs['data-url']
    || ''
  ).trim();

  const isPlaceholder = !rawSrc
    || /^data:image\/(?:svg\+xml|gif);/i.test(rawSrc)
    || /placeholder|blank\.(?:gif|png)/i.test(rawSrc);

  const chosen = (isPlaceholder && lazySrc) ? lazySrc : (rawSrc || lazySrc);
  return normalizeUrlSafe(chosen, baseUrl);
}

function escapeTableCell(text) {
  return String(text || '')
    .replace(/\r\n|\r/g, '\n')
    .trim()
    .replace(/\n+/g, '<br>')
    .replace(/\|/g, '\\|');
}

function convertTableToMarkdown(tableEl, ctx) {
  const rows = [];
  let hasExplicitHeader = false;

  function collectRows(container, inThead) {
    for (const child of container.children || []) {
      if (child.type !== 'element') continue;
      if (child.tag === 'thead') {
        hasExplicitHeader = true;
        collectRows(child, true);
      } else if (child.tag === 'tbody' || child.tag === 'tfoot') {
        collectRows(child, false);
      } else if (child.tag === 'tr') {
        const cells = [];
        const aligns = [];
        let isThRow = true;
        for (const cell of child.children || []) {
          if (cell.type !== 'element' || (cell.tag !== 'th' && cell.tag !== 'td')) continue;
          if (cell.tag !== 'th') isThRow = false;
          const inner = renderChildren(cell, { ...ctx, inTableCell: true });
          cells.push(escapeTableCell(inner));
          aligns.push((cell.attrs.align || '').toLowerCase());
        }
        if (cells.length > 0) {
          if (inThead || (rows.length === 0 && isThRow)) hasExplicitHeader = true;
          rows.push({ cells, aligns });
        }
      }
    }
  }

  collectRows(tableEl, false);
  if (rows.length === 0) return '';

  const colCount = rows.reduce((max, r) => Math.max(max, r.cells.length), 0);
  if (colCount === 0) return '';

  const padRow = (cells) => {
    const out = cells.slice(0, colCount);
    while (out.length < colCount) out.push('');
    return out;
  };

  const headerRow = hasExplicitHeader ? padRow(rows[0].cells) : padRow(rows[0].cells);
  const alignRow = rows[0].aligns;
  const divider = Array.from({ length: colCount }, (_, i) => {
    const align = alignRow[i] || '';
    if (align === 'center') return ':---:';
    if (align === 'right') return '---:';
    if (align === 'left') return ':---';
    return '---';
  });

  const bodyRows = rows.slice(1).map((r) => padRow(r.cells));
  const lines = [
    `| ${headerRow.join(' | ')} |`,
    `| ${divider.join(' | ')} |`,
    ...bodyRows.map((cells) => `| ${cells.join(' | ')} |`),
  ];
  return `\n\n${lines.join('\n')}\n\n`;
}

function convertListToMarkdown(listEl, ctx) {
  const ordered = listEl.tag === 'ol';
  const startRaw = parseInt(listEl.attrs.start, 10);
  let index = Number.isInteger(startRaw) && startRaw > 0 ? startRaw : 1;
  const depth = ctx.listDepth || 0;
  const indent = '  '.repeat(depth);
  const items = [];

  for (const child of listEl.children || []) {
    if (child.type !== 'element' || child.tag !== 'li') continue;
    const prefix = ordered ? `${index++}. ` : '- ';
    const content = renderChildren(child, { ...ctx, listDepth: depth + 1 })
      .replace(/^\n+|\n+$/g, '');
    if (!content) continue;
    const lines = content.split('\n');
    const first = `${indent}${prefix}${lines[0]}`;
    const rest = lines.slice(1).map((line) => (line.trim() ? `${indent}  ${line}` : '')).join('\n');
    items.push(rest ? `${first}\n${rest}` : first);
  }

  if (!items.length) return '';
  return depth === 0 ? `\n\n${items.join('\n')}\n\n` : `\n${items.join('\n')}`;
}

function renderNode(node, ctx) {
  if (!node) return '';
  if (node.type === 'root') {
    return renderChildren(node, ctx);
  }
  if (node.type === 'text') {
    const raw = node.text || '';
    if (!raw) return '';
    return raw.replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ');
  }
  if (node.type !== 'element') return '';

  const tag = node.tag;

  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag[1]);
    const text = renderChildren(node, ctx)
      .replace(/\s+/g, ' ')
      .replace(/^[#¶§]+\s*|\s*[#¶§]+$/g, '')
      .trim();
    if (!text) return '';
    return `\n\n${'#'.repeat(level)} ${text}\n\n`;
  }

  if (tag === 'p') {
    const text = renderChildren(node, ctx).trim();
    if (!text) return '';
    return ctx.inTableCell ? `${text}\n` : `\n\n${text}\n\n`;
  }

  if (tag === 'br') {
    return ctx.inTableCell ? '\n' : '  \n';
  }

  if (tag === 'hr') {
    return '\n\n---\n\n';
  }

  if (tag === 'strong' || tag === 'b') {
    return wrapInlineMarker(renderChildren(node, ctx), '**');
  }

  if (tag === 'em' || tag === 'i') {
    return wrapInlineMarker(renderChildren(node, ctx), '*');
  }

  if (tag === 'del' || tag === 's' || tag === 'strike') {
    return wrapInlineMarker(renderChildren(node, ctx), '~~');
  }

  if (tag === 'code' || tag === 'kbd' || tag === 'samp') {
    return formatInlineCode(getTextContent(node, { preserveWhitespace: true }));
  }

  if (tag === 'pre') {
    const codeEl = findFirstElement(node, (el) => el.tag === 'code');
    const lang = detectCodeLanguage(node, codeEl);
    const codeText = extractPreText(codeEl || node);
    return formatCodeFence(codeText, lang);
  }

  if (tag === 'blockquote') {
    const inner = renderChildren(node, ctx).trim();
    if (!inner) return '';
    const quoted = inner
      .split('\n')
      .map((line) => (line.trim() ? `> ${line}` : '>'))
      .join('\n');
    return `\n\n${quoted}\n\n`;
  }

  if (tag === 'ul' || tag === 'ol') {
    return convertListToMarkdown(node, ctx);
  }

  if (tag === 'table') {
    return convertTableToMarkdown(node, ctx);
  }

  if (tag === 'img') {
    const src = resolveImageSrc(node, ctx.baseUrl);
    if (!src) return '';
    const alt = String(node.attrs.alt || node.attrs.title || '')
      .replace(/[\r\n]+/g, ' ')
      .replace(/\]/g, '\\]')
      .trim();
    return `![${alt}](${src})`;
  }

  if (tag === 'a') {
    const inner = renderChildren(node, ctx).trim();
    const href = normalizeUrlSafe(node.attrs.href, ctx.baseUrl);
    if (!inner) return '';
    // 标题内的锚点符号链接 (# / ¶) 直接忽略
    if (/^[#¶§]$/.test(inner)) return '';
    if (!href) return inner;
    // 如果链接内本身就是图片，避免套出冗余空文本
    if (/^!\[.*\]\(.*\)$/.test(inner)) {
      return `[${inner}](${href})`;
    }
    return `[${inner}](${href})`;
  }

  if (tag === 'figure') {
    const parts = [];
    const imgEl = findFirstElement(node, (el) => el.tag === 'img');
    const capEl = findFirstElement(node, (el) => el.tag === 'figcaption');
    if (imgEl) {
      const renderedImg = renderNode(imgEl, ctx);
      if (renderedImg) parts.push(renderedImg);
    } else {
      const fallback = renderChildren(node, ctx).trim();
      if (fallback) parts.push(fallback);
    }
    if (capEl) {
      const cap = renderChildren(capEl, ctx).replace(/\s+/g, ' ').trim();
      if (cap) parts.push(`*${cap}*`);
    }
    return parts.length ? `\n\n${parts.join('\n\n')}\n\n` : '';
  }

  if (tag === 'figcaption') {
    const cap = renderChildren(node, ctx).replace(/\s+/g, ' ').trim();
    return cap ? `\n\n*${cap}*\n\n` : '';
  }

  if (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'main') {
    const inner = renderChildren(node, ctx);
    if (!inner.trim()) return '';
    return `\n\n${inner.trim()}\n\n`;
  }

  return renderChildren(node, ctx);
}

function renderChildren(node, ctx) {
  let out = '';
  for (const child of node.children || []) {
    out += renderNode(child, ctx);
  }
  return out;
}

function cleanMarkdown(rawMarkdown) {
  const lines = String(rawMarkdown || '').replace(/\r\n|\r/g, '\n').split('\n');
  const out = [];
  let inFence = false;
  let fenceMarker = '';
  let blankRun = 0;

  for (const line of lines) {
    const trimmedStart = line.trimStart();
    if (!inFence && /^(`{3,}|~{3,})/.test(trimmedStart)) {
      inFence = true;
      fenceMarker = trimmedStart.match(/^(`{3,}|~{3,})/)[1][0];
      blankRun = 0;
      out.push(line.replace(/[ \t]+$/, ''));
      continue;
    }
    if (inFence) {
      out.push(line);
      if (trimmedStart.startsWith(fenceMarker.repeat(3)) && /^[`~\s]+$/.test(trimmedStart)) {
        inFence = false;
        fenceMarker = '';
      }
      continue;
    }

    // 保留硬换行尾部的两空格，否则清洗行尾空白
    const cleaned = / {2}$/.test(line) ? line : line.replace(/[ \t]+$/, '');
    if (!cleaned.trim()) {
      blankRun++;
      if (blankRun <= 1 && out.length > 0) {
        out.push('');
      }
      continue;
    }
    blankRun = 0;
    out.push(cleaned);
  }

  while (out.length > 0 && !out[out.length - 1].trim()) out.pop();
  return out.join('\n');
}

function countWords(markdown) {
  const text = String(markdown || '')
    .replace(/^---[\s\S]*?---\n?/, '')
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[^\n]*\n?|\n?```/g, ' '))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*`~|_[\]()-]/g, ' ');

  const cjk = text.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g);
  const latin = text.replace(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g, ' ')
    .match(/[a-zA-Z0-9]+(?:['’-][a-zA-Z0-9]+)*/g);
  return (cjk ? cjk.length : 0) + (latin ? latin.length : 0);
}

function buildExcerptFromMarkdown(markdown, maxLen = 160) {
  const plain = String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return '';
  return plain.length > maxLen ? `${plain.slice(0, maxLen).trim()}…` : plain;
}

/**
 * 从网页 HTML 智能提取正文并转换为干净结构化 Markdown。
 */
function extractArticleFromHtml(html, options = {}) {
  if (typeof html !== 'string') {
    throw Error('网页 HTML 内容必须是字符串');
  }
  if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) {
    throw Error('网页 HTML 体积超过 20MB 处理上限');
  }

  const opts = options && typeof options === 'object' ? options : {};
  const url = typeof opts.url === 'string' ? opts.url.trim() : '';

  const tree = parseHtmlToTree(html);
  const meta = extractMetadata(tree, { url, title: opts.title });

  pruneNoise(tree);
  const { node: mainNode, selectorMatched } = locateMainContainer(tree);
  const rawMarkdown = renderNode(mainNode, { baseUrl: url, listDepth: 0, inTableCell: false });
  const markdown = cleanMarkdown(rawMarkdown);
  const excerpt = meta.excerpt || buildExcerptFromMarkdown(markdown);
  const wordCount = countWords(markdown);

  return {
    title: meta.title,
    url,
    author: meta.author,
    siteName: meta.siteName,
    excerpt,
    markdown,
    wordCount,
    selectorMatched,
  };
}

// =============================================================================
// 4. YAML Frontmatter 构建、文件名安全清洗与在线 PDF 检测
// =============================================================================

function formatYamlScalar(value) {
  const str = String(value == null ? '' : value)
    .replace(/\r\n|\r|\n/g, ' ')
    .trim();
  const escaped = str
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
  return `"${escaped}"`;
}

function normalizeClipTags(tags) {
  const base = ['web-clip'];
  if (!tags) return base;
  const arr = Array.isArray(tags) ? tags : String(tags).split(/[,，、;；]/);
  const seen = new Set(['web-clip']);
  for (const item of arr) {
    const clean = String(item || '').trim().replace(/[\r\n\[\],]/g, '').slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    base.push(clean);
  }
  return base;
}

function normalizeClippedAt(clippedAt) {
  if (clippedAt instanceof Date && !Number.isNaN(clippedAt.getTime())) {
    return clippedAt.toISOString();
  }
  if (typeof clippedAt === 'number' && Number.isFinite(clippedAt)) {
    return new Date(clippedAt).toISOString();
  }
  if (typeof clippedAt === 'string' && clippedAt.trim()) {
    return clippedAt.trim();
  }
  return new Date().toISOString();
}

/**
 * 生成带标准 YAML Frontmatter（title, source, author, site, clipped_at, tags: [web-clip]）的完整 Markdown 文本。
 */
function buildClippedMarkdown({
  title,
  url = '',
  author = '',
  siteName = '',
  clippedAt,
  markdown = '',
  excerpt = '',
  tags,
} = {}) {
  const cleanTitle = String(title || '').replace(/\s+/g, ' ').trim() || DEFAULT_FALLBACK_TITLE;
  const cleanUrl = String(url || '').trim();
  const cleanAuthor = String(author || '').replace(/\s+/g, ' ').trim();
  const cleanSite = String(siteName || '').replace(/\s+/g, ' ').trim() || inferSiteNameFromUrl(cleanUrl);
  const cleanClippedAt = normalizeClippedAt(clippedAt);
  const cleanExcerpt = String(excerpt || '').replace(/\s+/g, ' ').trim();
  const tagList = normalizeClipTags(tags);
  const body = cleanMarkdown(markdown);

  const fmLines = [
    '---',
    `title: ${formatYamlScalar(cleanTitle)}`,
    `source: ${formatYamlScalar(cleanUrl)}`,
    `author: ${formatYamlScalar(cleanAuthor)}`,
    `site: ${formatYamlScalar(cleanSite)}`,
    `clipped_at: ${formatYamlScalar(cleanClippedAt)}`,
  ];
  if (cleanExcerpt) {
    fmLines.push(`excerpt: ${formatYamlScalar(cleanExcerpt)}`);
  }
  fmLines.push(`tags: [${tagList.join(', ')}]`);
  fmLines.push('---');

  const bodyLines = [];
  const startsWithH1 = /^#\s+/.test(body);
  if (!startsWithH1) {
    bodyLines.push(`# ${cleanTitle}`);
  }
  if (body) {
    bodyLines.push(body);
  }

  return `${fmLines.join('\n')}\n\n${bodyLines.join('\n\n')}\n`;
}

function normalizeExtension(fallbackExt) {
  if (fallbackExt === '') return '';
  const raw = String(fallbackExt == null ? '.md' : fallbackExt).trim();
  if (!raw) return '';
  const cleaned = raw.replace(/[^a-zA-Z0-9.]/g, '');
  if (!cleaned || cleaned === '.') return '';
  return cleaned.startsWith('.') ? cleaned.toLowerCase() : `.${cleaned.toLowerCase()}`;
}

function collectExistingLowerSet(conflictContext) {
  const set = new Set();
  if (!conflictContext) return set;

  let dir = '';
  let existingNames = null;

  if (typeof conflictContext === 'string') {
    dir = conflictContext;
  } else if (conflictContext instanceof Set || Array.isArray(conflictContext)) {
    existingNames = conflictContext;
  } else if (typeof conflictContext === 'object') {
    if (typeof conflictContext.dir === 'string') dir = conflictContext.dir;
    if (conflictContext.existingNames) existingNames = conflictContext.existingNames;
  }

  if (existingNames) {
    for (const item of existingNames) {
      if (typeof item === 'string' && item.trim()) {
        set.add(path.basename(item.trim()).toLowerCase());
      }
    }
  }

  if (dir && fs.existsSync(dir)) {
    try {
      const entries = fs.readdirSync(dir);
      for (const name of entries) {
        set.add(name.toLowerCase());
      }
    } catch {
      // 目录不可读时降级依赖后续原子写入校验
    }
  }

  return set;
}

/**
 * 安全 Windows 文件名生成与冲突自增去重。
 * 第 3 参数可选：支持传入目录路径字符串、已有文件名集合(Set/Array)或 { dir, existingNames }。
 */
function sanitizeClipFileName(title, fallbackExt = '.md', conflictContext = null) {
  const ext = normalizeExtension(fallbackExt);
  let stem = String(title == null ? '' : title)
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // 如果标题已自带相同扩展名，先剥离避免生成 .md.md
  if (ext && stem.toLowerCase().endsWith(ext)) {
    stem = stem.slice(0, -ext.length).trim();
  }

  // Windows 禁止文件名以点或空格开头/结尾
  stem = stem.replace(/^[.\s]+|[.\s]+$/g, '');

  if (!stem) {
    stem = DEFAULT_FALLBACK_TITLE;
  }

  if (WINDOWS_RESERVED_RE.test(stem)) {
    stem = `${stem}_clip`;
  }

  if (stem.length > MAX_FILENAME_STEM) {
    stem = stem.slice(0, MAX_FILENAME_STEM).replace(/[.\s]+$/g, '') || DEFAULT_FALLBACK_TITLE;
  }

  const existingLower = collectExistingLowerSet(conflictContext);
  const baseName = `${stem}${ext}`;
  if (!existingLower.has(baseName.toLowerCase())) {
    return baseName;
  }

  for (let i = 2; i <= MAX_DEDUPE_ATTEMPTS; i++) {
    const suffix = `-${i}`;
    const trimmedStem = stem.length + suffix.length > MAX_FILENAME_STEM
      ? stem.slice(0, MAX_FILENAME_STEM - suffix.length).replace(/[.\s]+$/g, '')
      : stem;
    const candidate = `${trimmedStem || DEFAULT_FALLBACK_TITLE}${suffix}${ext}`;
    if (!existingLower.has(candidate.toLowerCase())) {
      return candidate;
    }
  }

  return `${stem}-${Date.now()}${ext}`;
}

/**
 * 准确区分在线 PDF（.pdf URL 或 application/pdf）与普通网页长文。
 */
function detectClipTarget(input = {}) {
  const params = typeof input === 'string' ? { url: input } : (input && typeof input === 'object' ? input : {});
  const rawUrl = typeof params.url === 'string' ? params.url.trim() : '';
  const rawContentType = typeof params.contentType === 'string' ? params.contentType.trim() : '';
  const mime = rawContentType.split(';')[0].trim().toLowerCase();

  let parsed = null;
  let protocolValid = false;
  if (rawUrl) {
    try {
      parsed = new URL(rawUrl);
      protocolValid = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      parsed = null;
    }
  }

  const normalizedUrl = parsed ? parsed.href : rawUrl;
  let pathname = '';
  if (parsed) {
    try {
      pathname = decodeURIComponent(parsed.pathname || '');
    } catch {
      pathname = parsed.pathname || '';
    }
  }

  const rawBaseName = pathname ? path.posix.basename(pathname) : '';
  const isPdfMime = mime === 'application/pdf' || mime === 'application/x-pdf';
  const isExplicitHtmlMime = mime === 'text/html' || mime === 'application/xhtml+xml';
  const isPdfUrlExt = /\.pdf$/i.test(pathname);
  const isArxivPdfPath = parsed
    && parsed.hostname.toLowerCase() === 'arxiv.org'
    && /^\/pdf\/[^/]+$/i.test(pathname)
    && !/\.(?:html?|txt)$/i.test(pathname);

  if (rawUrl && !protocolValid) {
    return {
      kind: 'unsupported',
      isPdf: false,
      isArticle: false,
      supported: false,
      url: normalizedUrl,
      contentType: mime,
      suggestedExt: '',
      suggestedFileName: '',
      reason: 'unsupported-protocol',
    };
  }

  if (isPdfMime) {
    return {
      kind: 'pdf',
      isPdf: true,
      isArticle: false,
      supported: true,
      url: normalizedUrl,
      contentType: mime,
      suggestedExt: '.pdf',
      suggestedFileName: sanitizeClipFileName(rawBaseName || 'document', '.pdf'),
      reason: 'content-type',
    };
  }

  if (!isExplicitHtmlMime && (isPdfUrlExt || isArxivPdfPath)) {
    return {
      kind: 'pdf',
      isPdf: true,
      isArticle: false,
      supported: true,
      url: normalizedUrl,
      contentType: mime,
      suggestedExt: '.pdf',
      suggestedFileName: sanitizeClipFileName(rawBaseName || 'document', '.pdf'),
      reason: isPdfUrlExt ? 'url-extension' : 'url-pattern',
    };
  }

  if (!rawUrl && !mime) {
    return {
      kind: 'unsupported',
      isPdf: false,
      isArticle: false,
      supported: false,
      url: '',
      contentType: '',
      suggestedExt: '',
      suggestedFileName: '',
      reason: 'empty-input',
    };
  }

  return {
    kind: 'article',
    isPdf: false,
    isArticle: true,
    supported: true,
    url: normalizedUrl,
    contentType: mime,
    suggestedExt: '.md',
    suggestedFileName: sanitizeClipFileName(
      rawBaseName.replace(/\.(?:html?|php|asp|aspx|jsp)$/i, '') || DEFAULT_FALLBACK_TITLE,
      '.md'
    ),
    reason: isExplicitHtmlMime ? 'content-type' : 'default-article',
  };
}

// =============================================================================
// 5. 防路径穿越原子入库
// =============================================================================

function validateSubDirSegments(subDir) {
  if (subDir == null) return [DEFAULT_SUB_DIR];
  if (typeof subDir !== 'string') throw Error('剪藏子目录必须是字符串');
  const trimmed = subDir.trim();
  if (!trimmed) return [];
  if (trimmed.includes('\0') || trimmed.includes(':') || path.isAbsolute(trimmed) || /^[\\/]/.test(trimmed)) {
    throw Error('剪藏子目录路径不安全，禁止绝对路径或路径穿越');
  }
  const segments = trimmed.split(/[\\/]+/);
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || /[<>:"|?*\x00-\x1f]/.test(seg) || WINDOWS_RESERVED_RE.test(seg)) {
      throw Error('剪藏子目录包含非法目录段，禁止路径穿越');
    }
  }
  return segments;
}

function isPathInsideRoot(rootPath, candidatePath) {
  const rel = path.relative(rootPath, candidatePath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

async function resolveSafeTargetDir(libraryRoot, subDir) {
  if (typeof libraryRoot !== 'string' || !libraryRoot.trim() || !path.isAbsolute(libraryRoot)) {
    throw Error('书库根目录必须是有效的绝对路径');
  }
  const realRoot = await p.realpath(libraryRoot);
  const rootStat = await p.stat(realRoot);
  if (!rootStat.isDirectory()) {
    throw Error('书库根目录不存在或不是文件夹');
  }

  const segments = validateSubDirSegments(subDir);
  let current = realRoot;
  for (const seg of segments) {
    current = path.join(current, seg);
    if (!isPathInsideRoot(realRoot, current)) {
      throw Error('剪藏目标目录越界，禁止路径穿越');
    }
    try {
      const lst = await p.lstat(current);
      if (lst.isSymbolicLink() || !lst.isDirectory()) {
        throw Error('剪藏子目录不能是符号链接或普通文件');
      }
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      await p.mkdir(current);
    }
  }

  const realTargetDir = await p.realpath(current);
  if (!isPathInsideRoot(realRoot, realTargetDir)) {
    throw Error('剪藏目标目录解析后越界，已中止写入');
  }

  return { realRoot, targetDir: realTargetDir };
}

/**
 * 防路径穿越原子写入剪藏文章至 <libraryRoot>/<subDir>/<safeName>.md。
 */
async function saveClippedArticle({
  libraryRoot,
  subDir = DEFAULT_SUB_DIR,
  title,
  url = '',
  author = '',
  siteName = '',
  html = '',
  markdown = '',
  excerpt = '',
  clippedAt,
  tags,
} = {}) {
  const extracted = (typeof html === 'string' && html.trim())
    ? extractArticleFromHtml(html, { url, title })
    : null;

  const finalTitle = String(title || (extracted && extracted.title) || '').trim() || DEFAULT_FALLBACK_TITLE;
  const finalAuthor = String(author || (extracted && extracted.author) || '').trim();
  const finalSiteName = String(siteName || (extracted && extracted.siteName) || '').trim()
    || inferSiteNameFromUrl(url);
  const finalMarkdown = (typeof markdown === 'string' && markdown.trim())
    ? cleanMarkdown(markdown)
    : (extracted ? extracted.markdown : '');
  const finalExcerpt = String(excerpt || (extracted && extracted.excerpt) || '').trim();

  if (!finalMarkdown) {
    throw Error('剪藏正文内容不能为空');
  }

  const finalClippedAt = normalizeClippedAt(clippedAt);
  const documentText = buildClippedMarkdown({
    title: finalTitle,
    url,
    author: finalAuthor,
    siteName: finalSiteName,
    clippedAt: finalClippedAt,
    markdown: finalMarkdown,
    excerpt: finalExcerpt,
    tags,
  });
  const bytes = Buffer.from(documentText, 'utf8');

  const { realRoot, targetDir } = await resolveSafeTargetDir(libraryRoot, subDir);

  let lastConflictError = null;
  for (let attempt = 0; attempt < 20; attempt++) {
    const fileName = sanitizeClipFileName(finalTitle, '.md', { dir: targetDir });
    const filePath = path.join(targetDir, fileName);
    if (!isPathInsideRoot(targetDir, filePath) || !isPathInsideRoot(realRoot, filePath)) {
      throw Error('剪藏目标文件路径越界，已中止写入');
    }

    try {
      FileWrite.atomicWrite(filePath, bytes, { expectedAbsent: true });
      const relPath = path.relative(realRoot, filePath).split(path.sep).join('/');
      return {
        filePath,
        relPath,
        fileName,
        title: finalTitle,
        wordCount: countWords(finalMarkdown),
        url: String(url || '').trim(),
        author: finalAuthor,
        siteName: finalSiteName,
        clippedAt: finalClippedAt,
      };
    } catch (err) {
      if (err && err.code === 'VERSION_CONFLICT') {
        lastConflictError = err;
        continue;
      }
      throw err;
    }
  }

  throw lastConflictError || Error('剪藏写入重名冲突重试次数已耗尽');
}

/**
 * 防路径穿越原子写入剪藏二进制文件（如在线 PDF）至 <libraryRoot>/<subDir>/<safeName><ext>。
 */
async function saveClippedBinary({
  libraryRoot,
  subDir = DEFAULT_SUB_DIR,
  title,
  url = '',
  ext = '.pdf',
  bytes,
} = {}) {
  const buf = Buffer.isBuffer(bytes) ? bytes : (bytes instanceof Uint8Array ? Buffer.from(bytes) : null);
  if (!buf || buf.length === 0) {
    throw Error('剪藏文件内容不能为空');
  }
  const normalizedExt = normalizeExtension(ext || '.pdf');
  const finalTitle = String(title || '').trim() || DEFAULT_FALLBACK_TITLE;
  const { realRoot, targetDir } = await resolveSafeTargetDir(libraryRoot, subDir);

  let lastConflictError = null;
  for (let attempt = 0; attempt < 20; attempt++) {
    const fileName = sanitizeClipFileName(finalTitle, normalizedExt, { dir: targetDir });
    const filePath = path.join(targetDir, fileName);
    if (!isPathInsideRoot(targetDir, filePath) || !isPathInsideRoot(realRoot, filePath)) {
      throw Error('剪藏目标文件路径越界，已中止写入');
    }

    try {
      FileWrite.atomicWrite(filePath, buf, { expectedAbsent: true });
      const relPath = path.relative(realRoot, filePath).split(path.sep).join('/');
      return {
        filePath,
        relPath,
        fileName,
        title: finalTitle,
        bytes: buf.length,
        url: String(url || '').trim(),
      };
    } catch (err) {
      if (err && err.code === 'VERSION_CONFLICT') {
        lastConflictError = err;
        continue;
      }
      throw err;
    }
  }

  throw lastConflictError || Error('剪藏写入重名冲突重试次数已耗尽');
}

module.exports = {
  DEFAULT_SUB_DIR,
  DEFAULT_FALLBACK_TITLE,
  extractArticleFromHtml,
  buildClippedMarkdown,
  sanitizeClipFileName,
  detectClipTarget,
  saveClippedArticle,
  saveClippedBinary,
  countWords,
};
