// 与主进程同源；模型只能选择具体操作，不能传入脚本或任意选择器。
(function (host, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else host.AiBrowserTools = api;
})(typeof window === 'object' ? window : globalThis, () => {
  const target = { snapshot: ['selector', true], element: ['selector', true] };
  const schemas = {
    browser_state: { wait_ms: ['wait', false] },
    browser_open: { url: ['web_url', true] },
    browser_read: { snapshot: ['selector', false], cursor: ['cursor', false], tab_id: ['browser_id', false] },
    browser_extract: { mode: ['extract_mode', true], main_only: ['boolean', false], tab_id: ['browser_id', false], snapshot: ['selector', false], cursor: ['cursor', false] },
    browser_find: { query: ['label', false], role: ['browser_role', false], viewport_only: ['boolean', false], limit: ['browser_limit', false] },
    browser_network: { request_id: ['browser_id', false], url_contains: ['label', false], method: ['http_method', false], status_min: ['http_status', false], status_max: ['http_status', false], limit: ['browser_limit', false], tab_id: ['browser_id', false], snapshot: ['selector', false], cursor: ['cursor', false] },
    browser_console: { level: ['console_level', false], query: ['label', false], limit: ['browser_limit', false], tab_id: ['browser_id', false] },
    browser_subtitles: { url: ['web_url', false], language: ['label', false], snapshot: ['selector', false], cursor: ['cursor', false] },
    browser_click: target,
    browser_fill: { ...target, text: ['browser_text', true] },
    browser_select: { ...target, value: ['browser_text', false], label: ['label', false] },
    browser_press: { key: ['browser_key', true], snapshot: ['selector', false], element: ['selector', false] },
    browser_hover: target,
    browser_wait: { text: ['label', false], gone: ['label', false], idle: ['boolean', false], timeout_ms: ['wait_long', false] },
    browser_scroll: { direction: ['scroll_direction', true], snapshot: ['selector', false], element: ['selector', false] },
    browser_capture: { x: ['pixel', false], y: ['pixel', false], width: ['extent', false], height: ['extent', false], annotate: ['boolean', false] },
    browser_tabs: {},
  };

  const labels = {
    browser_state: '查看浏览器状态',
    browser_open: '打开网页',
    browser_read: '读取当前网页',
    browser_extract: '提取网页数据',
    browser_find: '检索网页元素',
    browser_network: '读取网页接口',
    browser_console: '读取控制台日志',
    browser_subtitles: '提取视频字幕',
    browser_click: '点击网页元素',
    browser_fill: '填写网页字段',
    browser_select: '选择下拉选项',
    browser_press: '发送键盘按键',
    browser_hover: '悬停网页元素',
    browser_wait: '等待网页状态',
    browser_scroll: '滚动网页',
    browser_capture: '截取网页',
    browser_tabs: '查看网页标签',
  };

  const descriptions = {
    browser_state: '查看KiraKira内置浏览器的真实地址、标题、加载状态、导航能力和收藏。wait_ms最多2000毫秒，等待当前加载结束后再返回。',
    browser_open: '在KiraKira内置浏览器打开完整HTTP/HTTPS地址，并显示浏览器页面。仅报告导航已发起；随后查看状态与读取网页核对。',
    browser_read: '按需读取当前（或 tab_id 指定的已加载）网页的可见正文和可操作元素，返回snapshot及element ID（优先排列视口内元素）。每次最多20000字符、100个元素；hasMore=true时传同一snapshot和nextCursor续读。',
    browser_extract: '结构化提取当前（或 tab_id 指定的已加载）网页数据，支持 markdown、tables、links、images 与 viewport。支持 snapshot+cursor 分页续读。',
    browser_find: '按关键词、控件角色或是否仅当前视口，在当前网页精准检索可操作元素（最多200个），返回 snapshot 与 element ID。只读。',
    browser_network: '只读查看网页通过 XHR/Fetch 捕获的后台接口列表（自动脱敏），或传入 request_id 分页读取完整 JSON/文本响应体。支持 tab_id。',
    browser_console: '只读查看网页最近的 console 输出与未捕获异常，可按级别与关键词过滤。支持 tab_id。',
    browser_subtitles: '自动提取当前或 url 指定的 B 站 BV 视频字幕，复用内置浏览器登录态。首读省略 snapshot/cursor；hasMore=true 时传 snapshot 与 nextCursor 续读。',
    browser_click: '点击browser_read或browser_find返回的element ID，同时传入该次snapshot。只操作可见可用元素；完成后重新读取核对。',
    browser_fill: '填写普通输入框、文本域或contenteditable富文本；同时传入snapshot和element ID。不自动按回车或提交；禁止密码与隐藏字段。',
    browser_select: '选择原生 <select> 下拉框选项（按 value 或可见 label）或点击 ARIA option/menuitem/radio 选项；需传入最新 snapshot 与 element ID。',
    browser_press: '向当前网页或指定的 snapshot+element 发送白名单按键（Enter、Escape、Tab、方向键等）。',
    browser_hover: '将鼠标悬停到指定 snapshot+element 上，触发悬浮菜单、tooltip 或二级导航展开。',
    browser_wait: '只读等待当前网页出现指定文本(text)、指定文本消失(gone)或加载/网络空闲(idle=true)，超时上限 10000ms。',
    browser_scroll: '滚动当前网页视口（up/down/top/bottom），或传入 snapshot+element 滚动局部容器 / 将元素滚入视口中央（direction=into_view）。',
    browser_capture: '截取当前网页视口或指定矩形区域，返回本机PNG路径与尺寸；可设 annotate=true 叠加 [e1][e2] 交互元素标注并返回坐标映射。',
    browser_tabs: '只读查看当前项目内置浏览器的标签列表、活动标签与最近关闭项。',
  };

  const fields = {
    url: '完整HTTP/HTTPS地址，不含账号密码',
    snapshot: '最新snapshot，不能猜测',
    element: '最新browser_read或browser_find返回的元素ID',
    text: '普通文本（填写文本或等待出现的页面文本）',
    direction: 'up、down、top、bottom 或 into_view',
    wait_ms: '等待网页加载结束的毫秒数，整数0..2000，默认0',
    language: '字幕语言ID，如 ai-zh；省略优先中文字幕',
    cursor: '上次读取返回的nextCursor；必须与该次snapshot一起提供',
    x: '视口左边起点CSS像素',
    y: '视口顶部起点CSS像素',
    width: '截图宽度CSS像素',
    height: '截图高度CSS像素',
    annotate: '是否在截图中叠加 [e1][e2] 交互元素标注并返回坐标映射',
    tab_id: 'browser_tabs返回的标签ID（支持跨标签只读读取）',
    mode: '提取模式：markdown、tables、links、images、viewport',
    query: '按文本或关键词过滤（不区分大小写）',
    role: '按控件角色过滤，如 button、tab、combobox、input、select 等',
    viewport_only: '是否只返回当前屏幕视口内可见的元素',
    limit: '最多返回条数，整数 1..200',
    value: '原生 select 选项的 value 值',
    label: '选项的可见显示文本',
    key: '白名单按键：Enter、Escape、Tab、Backspace、Space、ArrowUp/Down/Left/Right、PageUp/Down、Home、End',
    gone: '等待该文本从页面中消失',
    idle: '等待页面加载完成且近期网络请求空闲',
    timeout_ms: '最长等待毫秒数，整数 100..10000，默认 3000',
    main_only: 'markdown 模式下是否优先提取主内容区（默认 true）',
    request_id: 'browser_network 列表返回的请求ID，用于读取响应体',
    url_contains: '按请求 URL 包含的关键词过滤',
    method: '按 HTTP 请求方法过滤',
    status_min: '最小 HTTP 状态码 (100..599)',
    status_max: '最大 HTTP 状态码 (100..599)',
    level: '控制台日志级别：all、log、info、warn、error',
  };

  const INT_FIELDS = new Set(['cursor', 'wait_ms', 'x', 'y', 'width', 'height', 'limit', 'timeout_ms', 'status_min', 'status_max']);
  const BOOL_FIELDS = new Set(['viewport_only', 'idle', 'main_only', 'annotate']);

  const enumMap = (_toolName, k) => {
    if (k === 'direction') return ['up', 'down', 'top', 'bottom', 'into_view'];
    if (k === 'mode') return ['markdown', 'tables', 'links', 'images', 'viewport'];
    if (k === 'role') return ['button', 'link', 'tab', 'menuitem', 'option', 'combobox', 'switch', 'checkbox', 'radio', 'listbox', 'treeitem', 'slider', 'input', 'textarea', 'select'];
    if (k === 'key') return ['Enter', 'Escape', 'Tab', 'Backspace', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'];
    if (k === 'method') return ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
    if (k === 'level') return ['all', 'log', 'info', 'warn', 'error'];
    return null;
  };

  const intRange = k => {
    if (k === 'cursor') return { minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
    if (k === 'wait_ms') return { minimum: 0, maximum: 2000 };
    if (k === 'timeout_ms') return { minimum: 100, maximum: 10000 };
    if (k === 'limit') return { minimum: 1, maximum: 200 };
    if (k === 'status_min' || k === 'status_max') return { minimum: 100, maximum: 599 };
    return {};
  };

  const tools = Object.entries(schemas).map(([name, schema]) => ({
    type: 'function',
    function: {
      name,
      description: descriptions[name],
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: Object.fromEntries(Object.keys(schema).map(k => {
          const e = enumMap(name, k);
          return [k, {
            type: BOOL_FIELDS.has(k) ? 'boolean' : INT_FIELDS.has(k) ? 'integer' : 'string',
            description: fields[k],
            ...(INT_FIELDS.has(k) ? intRange(k) : {}),
            ...(e ? { enum: e } : {}),
          }];
        })),
        required: Object.entries(schema).filter(([, v]) => v[1]).map(([k]) => k),
      },
    },
  }));

  const READ_ONLY = new Set([
    'browser_state', 'browser_read', 'browser_extract', 'browser_find',
    'browser_network', 'browser_console', 'browser_subtitles', 'browser_wait', 'browser_tabs',
  ]);

  return {
    schemas,
    tools,
    labels,
    mutations: Object.keys(schemas).filter(n => !READ_ONLY.has(n)),
    has: name => Object.hasOwn(schemas, name),
  };
});
