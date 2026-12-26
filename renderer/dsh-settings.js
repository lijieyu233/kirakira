// renderer/dsh-settings.js —— 「DSH 配置」设置页
//
// 为什么单独一页、且完全由 schema 驱动：
//   DSH 桌面端的偏好是宿主自己的 settings 文档（value / base / user / revision），不同版本会增减字段；
//   在 MyIDE 里硬编码一张表单迟早与宿主脱节。这里只维护「分组 + 中文标签」的展示目录，字段、可选值、
//   范围、默认值全部实时来自 settings/describe；未登记的命名空间与字段自动落到「其他 / 高级」，
//   所以宿主升级后新配置仍然可改。写入走 settings/mutate 并带 expectedRevision，冲突时刷新基线、
//   保留草稿让用户核对，绝不静默覆盖 DSH 原生窗口里的修改。凭据只写不回读，独立走 credentials。
window.DshSettings = (() => {
  const UNSET = Symbol('unset');
  const SECTIONS = [
    { id: 'chat', name: '对话与界面' },
    { id: 'models', name: '模型与搜索' },
    { id: 'tools', name: '工具与权限' },
    { id: 'plugins', name: '插件与配置包' },
    { id: 'other', name: '其他配置' },
  ];
  const ENUM_LABELS = {
    light: '浅色', dark: '深色', system: '跟随系统',
    compact: '简洁', standard: '标准', detailed: '详细', verbose: '完全展开', normal: '标准', expanded: '展开',
    completion: '回答结束后', 'next-input': '下次有新消息时',
    all: '全部回复', final: '仅最终回答',
    sidebar: '应用内侧边栏', 'new-tab': '默认浏览器',
    queue: '排队', steer: '插入',
    enabled: '开启', disabled: '关闭', off: '关闭', low: '低', high: '高', max: '最高', xhigh: '超高',
    auto: '自动', account: '账号', 'api-key': 'API Key',
    office: '办公', development: '开发', both: '两者', null: '跟随默认',
    welcome: '欢迎', credit: '额度', purpose: '用途', process: '过程', done: '完成',
    completed: '已完成', skipped: '已跳过',
  };
  const PERM_LABELS = { 'read-only': '只读', 'workspace-write': '工作区内修改', 'danger-full-access': '完全访问', auto: '自动审批' };
  const KEY_LABELS = {
    baseURL: '接口地址', apiKeyEnv: 'API Key 引用', maxTokens: '最大输出 Token',
    defaultContextWindow: '默认上下文窗口', streamIdleTimeoutMs: '流空闲超时（毫秒）',
    maxRequestFilesBytes: '单次请求附件上限（字节）', maxInlineRequestImageBytes: '单张内联图片上限（字节）',
    maxImagesPerRequest: '单次请求最大图片数', fileUploadConcurrency: '文件上传并发数',
    fileUploadMaxRetries: '文件上传重试次数', fileUploadRetryDelayMs: '文件上传重试间隔（毫秒）',
    filesApiTimeoutMs: '文件 API 超时（毫秒）', fileExpiresAfterSeconds: '文件过期时间（秒）',
    fileRefreshMarginSeconds: '文件刷新余量（秒）', fileQuotaCleanupBatch: '配额清理批大小',
    modelsTimeoutMs: '模型目录请求超时（毫秒）', modelsMaxAgeMs: '模型目录缓存时长（毫秒）',
    timeoutMs: '超时（毫秒）', maxTimeoutMs: '最大超时（毫秒）', maxOutputBytes: '最大输出（字节）',
    maxSpillBytes: '溢出文件上限（字节）', graceMs: '终止宽限（毫秒）', cwd: '工作目录', pwshPath: 'PowerShell 路径',
    maxDepth: '最大嵌套深度', maxActiveSubagents: '最大并发子智能体', maxParallelToolCalls: '最大并行工具调用数',
    searchProvider: '搜索服务商', fetchProvider: '网页抓取服务商', count: '单次结果数量',
    searchRequestsPerSecond: '搜索请求速率（次/秒）', sendOriginalQuestion: '发送原始问题',
    searchBilling: '搜索计费方式', fetchBilling: '抓取计费方式', searchBaseURL: '搜索接口地址',
    fetchBaseURL: '抓取接口地址', searchApiKeyEnv: '搜索 API Key 引用', fetchApiKeyEnv: '抓取 API Key 引用',
    maxUses: '最大使用次数', apiVersion: 'API 版本', model: '模型',
    backoffBaseMs: '重连退避基数（毫秒）', backoffFactor: '退避倍数', backoffMaxMs: '最大退避（毫秒）',
    generationReadyWarnMs: '就绪警告阈值（毫秒）', generationReadyTimeoutMs: '就绪超时（毫秒）',
    followBrowserNetwork: '跟随浏览器网络状态',
    maxCachedEntries: '缓存条目上限', maxCachedBytes: '缓存字节上限', maxPending: '并发预览上限',
    maxReaders: '读取器上限', maxBytes: '最大字节数', maxCells: '最大单元格数',
    reconnectDelayMs: '重连间隔（毫秒）', notificationPollIntervalMs: '通知轮询间隔（毫秒）',
    recentViewLimit: '最近工作区显示数量', stopSequenceMs: '停止序列间隔（毫秒）', resolutionTimeoutMs: '右键菜单解析超时（毫秒）',
  };

  // 展示目录：仅分组与中文文案；字段集合仍以宿主返回的 schema 为准。
  const CATALOG = {
    'ui-theme': { section: 'chat', label: '外观', desc: 'DSH 界面主题、字号与字体', order: 10, fields: {
      preference: { label: '主题', choices: { light: '浅色', dark: '深色', system: '跟随系统' }, order: 1 },
      fontSize: { label: '正文字号（px）', desc: '仅影响会话内容的字号', order: 2 },
      codeFontSize: { label: '代码字号（px）', desc: '代码块、行内代码与工具输出', order: 3 },
      terminalFontSize: { label: '终端字号（px）', desc: '侧栏终端', order: 4 },
      textFontFamily: { label: '正文字体', desc: '多个字体用逗号分隔，留空使用默认字体', order: 5 },
      codeFontFamily: { label: '代码字体', desc: '多个字体用逗号分隔，留空使用默认字体', order: 6 },
      terminalFontFamily: { label: '终端字体', desc: '多个字体用逗号分隔，留空使用默认字体', order: 7 },
    } },
    'ui-chat': { section: 'chat', label: '工作步骤与用量', desc: '对话中工具调用细节的展示方式', order: 20, fields: {
      transcriptView: { label: '工作步骤展示', desc: '选择希望看到多少工具调用细节', order: 1,
        choices: { compact: '简洁', standard: '标准', detailed: '详细', verbose: '完全展开' } },
      collapseTiming: { label: '工作步骤收起时机', desc: '选择何时自动收起工作步骤', order: 2,
        choices: { completion: '回答结束后', 'next-input': '下次有新消息时' } },
      foldedReplies: { label: '收起后显示的回复', desc: '工作步骤收起后，保留哪些助手回复', order: 3,
        choices: { all: '全部回复', final: '仅最终回答' } },
      performanceUsage: { label: '性能与用量', desc: '选择性能与用量信息展示的详细程度', order: 4,
        choices: { compact: '简洁', detailed: '详细' } },
      linkOpening: { label: '网页链接默认打开方式', desc: '对话中网页链接的打开位置', order: 5,
        choices: { sidebar: '应用内侧边栏', 'new-tab': '默认浏览器' } },
    } },
    'ui-conversation': { section: 'chat', label: '输入与上传', desc: '助手运行中发送消息与附件上传', order: 30, fields: {
      busyEnter: { label: '忙碌时发送方式', desc: '助手运行中按下 Enter 时的行为', order: 1, choices: { queue: '排队', steer: '插入' } },
      maxConcurrentFileUploads: { label: '同时上传文件数', order: 2 },
    } },
    'ui-workspace': { section: 'chat', label: '工作区', desc: '最近打开的工作区列表', order: 40, fields: {
      recentViewLimit: { label: '最近工作区显示数量', order: 1 },
    } },
    locale: { section: 'chat', label: '语言', desc: 'DSH 界面语言', order: 50, fields: {
      preference: { label: '界面语言', desc: '如 zh-CN、en；留空跟随系统', order: 1 },
    } },
    'ui-settings': { section: 'chat', label: '代码工作视图', desc: 'DSH 通用设置中的编码工具开关', order: 60, fields: {
      enabled: { label: '编码工作视图（Coding Tools）', desc: '显示编码工具并允许 HTML 预览；关闭后 DSH 以纯对话模式呈现', order: 1 },
    } },
    'ui-settings-account': { section: 'chat', label: '引导与工作过程', desc: '首次使用引导进度与工作过程展示（由 DSH 维护）', order: 70, fields: {
      usage: { label: '工作过程详情', order: 1, choices: { compact: '简洁', detailed: '详细' } },
      developerTools: { label: '代码工作视图（旧开关）', desc: '与「代码工作视图」同源的开发者工具开关', order: 2 },
      process: { label: '工作过程展示', advanced: true, choices: { compact: '简洁', standard: '标准', detailed: '详细', null: '跟随默认' } },
      purpose: { label: '使用目的', advanced: true, choices: { office: '办公', development: '开发', both: '两者', null: '未选择' } },
      step: { label: '引导步骤', advanced: true, choices: { welcome: '欢迎', credit: '额度', purpose: '用途', process: '过程', done: '完成' } },
      completion: { label: '凭据引导结果', advanced: true, choices: { completed: '已完成', skipped: '已跳过', 'api-key': 'API Key', null: '未选择' } },
    } },
    'ui-settings-models': { section: 'chat', label: '模型凭据引导', desc: '首次使用时显示配置 API Key 的引导', order: 80, fields: {
      credentialOnboarding: { label: '模型凭据引导', order: 1 },
    } },
    'action-cards': { section: 'chat', label: '操作卡片', desc: 'DSH 对话中的操作卡片', order: 90, fields: {
      enabled: { label: '启用操作卡片', order: 1 },
    } },
    'ui-cua': { section: 'chat', label: '桌面操控', desc: 'DSH 的桌面控制能力', order: 100, fields: {
      enabled: { label: '启用桌面操控', order: 1 },
      blockSystemInput: { label: '阻止系统输入', order: 2 },
      blockPreview: { label: '阻止预览', order: 3 },
      blockAnimations: { label: '阻止动画', order: 4 },
    } },
    'product-analytics': { section: 'chat', label: '产品分析', desc: '发送匿名使用统计', order: 110, fields: {
      enabled: { label: '启用产品分析', order: 1 },
    } },
    'session-log-deepseek': { section: 'chat', label: '会话日志上传', desc: '是否随 DeepSeek 官方模型 API 请求上传会话日志', order: 120, fields: {
      enabled: { label: '上传会话日志', order: 1 },
    } },
    'ui-sidebar-documentpreview': { section: 'chat', label: '文档预览', desc: '侧栏 Office / Excel 预览与新建文件预览', order: 130,
      expand: { office: ['maxCachedEntries', 'maxCachedBytes', 'maxPending', 'maxReaders'], excel: ['maxBytes', 'maxCells', 'timeoutMs'] },
      fields: {
        newFilePreview: { label: '新建文件预览', order: 1 },
        'office.maxCachedEntries': { label: 'Office 缓存条目上限', advanced: true },
        'office.maxCachedBytes': { label: 'Office 缓存字节上限', advanced: true },
        'office.maxPending': { label: 'Office 并发预览上限', advanced: true },
        'office.maxReaders': { label: 'Office 读取器上限', advanced: true },
        'excel.maxBytes': { label: 'Excel 最大字节数', advanced: true },
        'excel.maxCells': { label: 'Excel 最大单元格数', advanced: true },
        'excel.timeoutMs': { label: 'Excel 解析超时（毫秒）', advanced: true },
      } },
    shortcuts: { section: 'chat', label: '快捷键', desc: 'DSH 快捷键行为', order: 140, fields: {
      stopSequenceMs: { label: '停止序列间隔（毫秒）', advanced: true },
    } },
    'ui-context-menu': { section: 'chat', label: '右键菜单', desc: 'DSH 右键菜单解析', order: 150, fields: {
      resolutionTimeoutMs: { label: '右键菜单解析超时（毫秒）', advanced: true },
    } },
    'ui-settings-general': { section: 'other', label: '通用设置（引导记录）', desc: '欢迎提示版本，由 DSH 引导流程写入', order: 10, fields: {
      welcomeNoticeVersion: { label: '欢迎提示版本', advanced: true },
    } },

    'agent-default-model': { section: 'models', label: '默认模型', desc: '新建会话默认使用的服务商、模型与推理强度', order: 10, fields: {
      provider: { label: '服务商', order: 1 }, model: { label: '模型', order: 2 }, reasoningEffort: { label: '推理强度', order: 3 },
    } },
    'llm-deepseek': { section: 'models', label: 'DeepSeek API', desc: 'DeepSeek 官方 API 服务商', order: 20, fields: {
      baseURL: { label: '接口地址', desc: '留空使用官方默认地址', order: 1 },
      apiKeyEnv: { label: 'API Key 引用', desc: '凭据引用名；在下方「API Key 与凭据」中设置密钥', order: 2 },
      thinking: { label: '思考模式', choices: { enabled: '开启', disabled: '关闭' }, order: 3 },
      reasoningEffort: { label: '推理强度', choices: { off: '关闭', low: '低', high: '高', max: '最高' }, order: 4 },
      maxTokens: { label: '最大输出 Token', order: 5 },
      defaultContextWindow: { label: '默认上下文窗口', order: 6 },
      streamIdleTimeoutMs: { label: '流空闲超时（毫秒）', order: 7 },
      models: { label: '模型目录', desc: 'DeepSeek 官方模型列表（JSON）', advanced: true },
      retryPolicy: { label: '重试策略', advanced: true },
      maxRequestFilesBytes: { label: '单次请求附件上限（字节）', advanced: true },
      maxInlineRequestImageBytes: { label: '单张内联图片上限（字节）', advanced: true },
      maxImagesPerRequest: { label: '单次请求最大图片数', advanced: true },
      imageOffloadByteQuantum: { label: '图片卸载字节档位', advanced: true },
      inlineImageOffloadByteQuantum: { label: '内联图片卸载字节档位', advanced: true },
      imageOffloadCountQuantum: { label: '图片卸载数量档位', advanced: true },
      fileUploadConcurrency: { label: '文件上传并发数', advanced: true },
      fileUploadMaxRetries: { label: '文件上传重试次数', advanced: true },
      fileUploadRetryDelayMs: { label: '文件上传重试间隔（毫秒）', advanced: true },
      filesApiTimeoutMs: { label: '文件 API 超时（毫秒）', advanced: true },
      fileExpiresAfterSeconds: { label: '文件过期时间（秒）', advanced: true },
      fileRefreshMarginSeconds: { label: '文件刷新余量（秒）', advanced: true },
      fileQuotaCleanupBatch: { label: '配额清理批大小', advanced: true },
      modelsTimeoutMs: { label: '模型目录请求超时（毫秒）', advanced: true },
      modelsMaxAgeMs: { label: '模型目录缓存时长（毫秒）', advanced: true },
    } },
    'llm-deepseek-account': { section: 'models', label: 'DeepSeek 账号', desc: 'DeepSeek 账号模型服务商', order: 30, fields: {
      baseURL: { label: '接口地址', desc: '留空使用官方默认地址', order: 1 },
      thinking: { label: '思考模式', choices: { enabled: '开启', disabled: '关闭' }, order: 2 },
      reasoningEffort: { label: '推理强度', choices: { off: '关闭', low: '低', high: '高', max: '最高' }, order: 3 },
      maxTokens: { label: '最大输出 Token', order: 4 },
      defaultContextWindow: { label: '默认上下文窗口', order: 5 },
      streamIdleTimeoutMs: { label: '流空闲超时（毫秒）', order: 6 },
      modelOverrides: { label: '模型覆盖项', advanced: true },
      retryPolicy: { label: '重试策略', advanced: true },
      maxRequestFilesBytes: { label: '单次请求附件上限（字节）', advanced: true },
      maxInlineRequestImageBytes: { label: '单张内联图片上限（字节）', advanced: true },
      maxImagesPerRequest: { label: '单次请求最大图片数', advanced: true },
      imageOffloadByteQuantum: { label: '图片卸载字节档位', advanced: true },
      inlineImageOffloadByteQuantum: { label: '内联图片卸载字节档位', advanced: true },
      imageOffloadCountQuantum: { label: '图片卸载数量档位', advanced: true },
      fileUploadConcurrency: { label: '文件上传并发数', advanced: true },
      fileUploadMaxRetries: { label: '文件上传重试次数', advanced: true },
      fileUploadRetryDelayMs: { label: '文件上传重试间隔（毫秒）', advanced: true },
      filesApiTimeoutMs: { label: '文件 API 超时（毫秒）', advanced: true },
      fileExpiresAfterSeconds: { label: '文件过期时间（秒）', advanced: true },
      fileRefreshMarginSeconds: { label: '文件刷新余量（秒）', advanced: true },
      fileQuotaCleanupBatch: { label: '配额清理批大小', advanced: true },
      modelsTimeoutMs: { label: '模型目录请求超时（毫秒）', advanced: true },
      modelsMaxAgeMs: { label: '模型目录缓存时长（毫秒）', advanced: true },
    } },
    'llm-pi-ai': { section: 'models', label: '自定义模型服务商（pi-ai）', desc: 'pi-ai 适配器的服务商列表（如 Magpie 本地网关），按 JSON 编辑', order: 40, fields: {
      providers: { label: '服务商配置', desc: '包含各服务商的 api、baseURL、apiKeyEnv 与模型目录；保存后即时生效', order: 1 },
    } },
    'web-search-deepseek': { section: 'models', label: 'DeepSeek 网页搜索', desc: '网页搜索工具使用的 DeepSeek 接口', order: 50, fields: {
      apiKeyEnv: { label: 'API Key 引用', desc: '凭据引用名；在「API Key 与凭据」中设置密钥', order: 1 },
      apiKey: { label: '内联 API Key', desc: '直接写入配置的密钥（不推荐）；已设置时留空保持不变', order: 2 },
      baseURL: { label: '接口地址', order: 3 },
      model: { label: '搜索模型', order: 4 },
      maxUses: { label: '单轮最大使用次数', order: 5 },
      maxTokens: { label: '最大输出 Token', order: 6 },
      apiVersion: { label: 'API 版本', order: 7 },
    } },
    'web-deepseek-api': { section: 'models', label: 'DeepSeek 搜索与抓取 API', desc: '搜索与网页抓取的计费方式、限速与接口', order: 60, fields: {
      count: { label: '单次结果数量', order: 1 },
      searchRequestsPerSecond: { label: '搜索请求速率（次/秒）', order: 2 },
      sendOriginalQuestion: { label: '发送原始问题', order: 3 },
      searchBilling: { label: '搜索计费方式', choices: { auto: '自动', account: '账号', 'api-key': 'API Key' }, order: 4 },
      fetchBilling: { label: '抓取计费方式', choices: { auto: '自动', account: '账号', 'api-key': 'API Key' }, order: 5 },
      searchBaseURL: { label: '搜索接口地址', order: 6 },
      searchApiKeyEnv: { label: '搜索 API Key 引用', order: 7 },
      fetchBaseURL: { label: '抓取接口地址', order: 8 },
      fetchApiKeyEnv: { label: '抓取 API Key 引用', order: 9 },
    } },
    web: { section: 'models', label: '网页工具', desc: 'DSH 网页搜索与抓取使用的服务商', order: 70, fields: {
      searchProvider: { label: '搜索服务商', order: 1 }, fetchProvider: { label: '网页抓取服务商', order: 2 },
    } },
    'subagent-model-selection-settings': { section: 'models', label: '子智能体模型选择', desc: '限制子智能体可使用的模型', order: 80, fields: {
      enabled: { label: '启用模型限制', order: 1 },
      allowedModels: { label: '允许的模型', desc: 'JSON 数组，每项 { provider, model }', advanced: true },
      defaultModel: { label: '默认模型', desc: 'JSON 对象 { provider, model }', advanced: true },
    } },
    'agent-preset-registry': { section: 'models', label: '智能体预设', desc: '默认使用的 Agent 预设', order: 90, fields: {
      selectedDefault: { label: '默认智能体预设', order: 1 },
    } },

    permission: { section: 'tools', label: '默认权限档位', desc: '新会话的 DSH 原生权限预设', order: 10, fields: {
      defaultPreset: { label: '默认权限档位', order: 1 },
    } },
    'pwsh-sandbox': { section: 'tools', label: 'PowerShell 沙箱', desc: 'DSH PowerShell 工具的超时与输出限制', order: 20, fields: {
      timeoutMs: { label: '默认超时（毫秒）', order: 1 }, maxTimeoutMs: { label: '最大超时（毫秒）', order: 2 },
      maxOutputBytes: { label: '最大输出（字节）', order: 3 }, maxSpillBytes: { label: '溢出文件上限（字节）', order: 4 },
      graceMs: { label: '终止宽限（毫秒）', order: 5 },
      cwd: { label: '工作目录', desc: '留空跟随会话工作目录', advanced: true },
      pwshPath: { label: 'PowerShell 路径', advanced: true },
    } },
    subagent: { section: 'tools', label: '子智能体', desc: '子智能体嵌套与并发上限', order: 30, fields: {
      maxDepth: { label: '最大嵌套深度', order: 1 }, maxActiveSubagents: { label: '最大并发子智能体', order: 2 },
    } },
    'agent-loop': { section: 'tools', label: 'Agent 循环', desc: '工具调用并行度', order: 40, fields: {
      maxParallelToolCalls: { label: '最大并行工具调用数', order: 1 },
    } },
    'system-prompt': { section: 'tools', label: '系统提示词', desc: 'DSH 系统提示词的角色前缀与后缀', order: 50, fields: {
      personaPrefix: { label: '角色前缀', textarea: true, order: 1 },
      personaSuffix: { label: '角色后缀', textarea: true, order: 2 },
    } },
    'mcp-manager': { section: 'tools', label: 'MCP 服务器', desc: 'DSH 宿主的 MCP 服务器列表（按 JSON 编辑）', order: 60, fields: {
      servers: { label: 'MCP 服务器', desc: 'JSON 对象，键为服务器名；支持 stdio 与 streamable-http 两种 transport', order: 1 },
    } },
    connection: { section: 'tools', label: '连接恢复', desc: 'DSH 与宿主连接断开后的重连策略', order: 70,
      expand: { recovery: ['backoffBaseMs', 'backoffFactor', 'backoffMaxMs', 'generationReadyWarnMs', 'generationReadyTimeoutMs', 'followBrowserNetwork'] },
      fields: {
        'recovery.backoffBaseMs': { label: '重连退避基数（毫秒）', order: 1 },
        'recovery.backoffFactor': { label: '退避倍数', order: 2 },
        'recovery.backoffMaxMs': { label: '最大退避（毫秒）', order: 3 },
        'recovery.generationReadyWarnMs': { label: '就绪警告阈值（毫秒）', order: 4 },
        'recovery.generationReadyTimeoutMs': { label: '就绪超时（毫秒）', order: 5 },
        'recovery.followBrowserNetwork': { label: '跟随浏览器网络状态', order: 6 },
      } },
    'app-cast': { section: 'tools', label: '投屏', desc: '投屏重连间隔', order: 80, fields: {
      reconnectDelayMs: { label: '重连间隔（毫秒）', order: 1 },
    } },
    'ui-account-notifications': { section: 'tools', label: '账号通知', desc: '账号通知轮询间隔', order: 90, fields: {
      notificationPollIntervalMs: { label: '通知轮询间隔（毫秒）', order: 1 },
    } },
  };

  let hooks = null, lastBox = null;
  const state = {
    section: 'chat', query: '', data: null, loading: false, error: '',
    drafts: new Map(), texts: new Map(), invalid: new Set(),
    busy: false, status: { text: '', tone: '' }, pluginQuery: '', pluginFilter: 'all',
    pluginBusy: new Set(), pluginMsg: { text: '', tone: '' }, credMsg: {}, credBusy: new Set(),
    fieldIndex: new Map(),
  };
  let statusTimer = null;

  const api = () => window.myIDE?.ai;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 字段键会写进 data-* 属性：HTML 解析会把 NUL 等控制字符替换掉，所以统一用 encodeURIComponent
  // 生成纯 ASCII 安全键（namespace + '/' + 编码后的路径段），splitKey 可无损还原。
  const KEY_SEP = '/';
  const keyOf = (ns, path) => ns + KEY_SEP + path.map(encodeURIComponent).join('/');
  const splitKey = key => { const i = key.indexOf(KEY_SEP); return [key.slice(0, i), key.slice(i + 1).split('/').map(decodeURIComponent)]; };
  const domId = (ns, key) => 'dsh-f-' + (ns + '-' + key).replace(/[^A-Za-z0-9_-]/g, '-');
  // 字段键里含不可见分隔符（\u0000 / \u001f），不能直接拼进 CSS 属性选择器；
  // 统一按 dataset 实际值遍历匹配，避免依赖 CSS.escape，也避免选择器语法错误。
  const byData = (root, attr, value) => [...(root?.querySelectorAll('[' + attr + ']') || [])].find(el => el.getAttribute(attr) === value) || null;

  function deepGet(obj, path) {
    let cur = obj;
    for (const seg of path) { if (cur == null || typeof cur !== 'object') return undefined; cur = cur[seg]; }
    return cur;
  }
  function deepHas(obj, path) {
    if (!obj || typeof obj !== 'object' || !path.length) return false;
    let cur = obj;
    for (let i = 0; i < path.length - 1; i++) { cur = cur?.[path[i]]; if (cur == null || typeof cur !== 'object') return false; }
    return Object.prototype.hasOwnProperty.call(cur, path[path.length - 1]);
  }
  function nsView(ns) { return state.data?.settings?.namespaces?.find(view => view.ns === ns) || null; }
  function sectionOf(ns) { return CATALOG[ns]?.section || 'other'; }

  function resetState() {
    state.section = 'chat'; state.query = ''; state.data = null; state.error = '';
    state.drafts.clear(); state.texts.clear(); state.invalid.clear();
    state.busy = false; state.status = { text: '', tone: '' };
    state.pluginQuery = ''; state.pluginFilter = 'all'; state.pluginBusy.clear(); state.pluginMsg = { text: '', tone: '' };
    state.credMsg = {}; state.credBusy.clear();
    clearTimeout(statusTimer); statusTimer = null;
  }

  function buildFields(view, meta) {
    const refs = view?.schema?.refs || {};
    const root = refs[view?.schema?.uid];
    if (!root?.dict) return [];
    const out = [];
    const push = (key, node, path, fm) => {
      if (!node || node.type === 'const') return;
      let kind = 'json', choices = null;
      if (node.type === 'boolean') kind = 'bool';
      else if (node.type === 'number') kind = 'number';
      else if (node.type === 'string') kind = node.meta?.role === 'secret' ? 'secret' : node.meta?.role === 'credential-ref' ? 'credref' : 'string';
      else if (node.type === 'union') {
        const members = (node.list || []).map(id => refs[id]).filter(Boolean);
        if (members.length && members.every(m => m.type === 'const')) { kind = 'enum'; choices = members.map(m => m.value); }
      }
      const known = !!fm;
      const fieldMeta = fm || {};
      const advanced = fieldMeta.advanced ?? (meta?.fields ? !known : false);
      out.push({
        ns: view.ns, key, path, node, kind, choices, meta: fieldMeta, advanced,
        label: fieldMeta.label || KEY_LABELS[key] || key,
        desc: fieldMeta.desc || '',
        order: fieldMeta.order ?? 500 + out.length,
        hasMeta: known,
      });
    };
    for (const [key, id] of Object.entries(root.dict)) {
      const node = refs[id];
      const expand = meta?.expand?.[key];
      if (expand && node?.dict) {
        for (const sub of expand) push(key + '.' + sub, refs[node.dict[sub]], [key, sub], meta.fields?.[key + '.' + sub]);
        continue;
      }
      push(key, node, [key], meta.fields?.[key]);
    }
    out.sort((a, b) => (Number(a.advanced) - Number(b.advanced)) || (a.order - b.order));
    return out;
  }

  function inheritedValue(f, view) {
    const base = deepGet(view?.base, f.path);
    if (base !== undefined) return base;
    return f.node?.meta?.default;
  }
  function displayValue(f, view) {
    const k = keyOf(f.ns, f.path);
    if (state.drafts.has(k)) { const d = state.drafts.get(k); return d === UNSET ? inheritedValue(f, view) : d; }
    return deepGet(view.value, f.path);
  }
  function isOverridden(f, view) { return deepHas(view.user, f.path); }
  function isChanged(f) { return state.drafts.has(keyOf(f.ns, f.path)); }

  function setDraft(f, view, next) {
    const k = keyOf(f.ns, f.path);
    const original = deepGet(view.value, f.path);
    if (next === UNSET) {
      if (isOverridden(f, view)) state.drafts.set(k, UNSET); else state.drafts.delete(k);
    } else if (JSON.stringify(next) === JSON.stringify(original)) state.drafts.delete(k);
    else state.drafts.set(k, next);
    state.status = { text: '', tone: '' };
    clearTimeout(statusTimer); statusTimer = null;
  }

  function countDirty() { return state.drafts.size; }
  function syncFooter() {
    const root = hooks?.list; if (!root) return;
    const n = countDirty();
    const foot = root.querySelector('#dsh-foot');
    const badge = root.querySelector('#dsh-dirty');
    if (badge) { badge.hidden = n === 0; badge.textContent = n ? `有 ${n} 项未保存更改` : ''; }
    const save = root.querySelector('#dsh-save');
    if (save) { save.disabled = state.busy || n === 0; save.textContent = state.busy ? '保存中…' : '保存更改'; }
    const discard = root.querySelector('#dsh-discard');
    if (discard) discard.hidden = n === 0 || state.busy;
    const st = root.querySelector('#dsh-save-state');
    if (st) {
      st.textContent = state.status.text || '';
      st.className = 'set-note set-inline-status-msg' + (state.status.tone === 'ok' ? ' is-ok' : state.status.tone === 'err' ? ' is-err' : '');
    }
    if (foot) {
      foot.hidden = n === 0 && !state.busy && !(state.status.text && state.status.text.trim());
    }
    root.querySelectorAll('[data-dsh-reset]').forEach(btn => {
      const f = state.fieldIndex.get(btn.dataset.dshReset);
      if (!f) return;
      const view = nsView(f.ns); if (!view) return;
      btn.hidden = !(isChanged(f) ? state.drafts.get(keyOf(f.ns, f.path)) !== UNSET : isOverridden(f, view));
    });
  }
  function setStatus(text, tone = '') {
    state.status = { text, tone };
    syncFooter();
    clearTimeout(statusTimer);
    if (tone === 'ok') statusTimer = setTimeout(() => { if (state.status.text === text) { state.status = { text: '', tone: '' }; syncFooter(); } }, 2600);
  }

  function footerHtml() {
    return `<div class="set-sticky-foot set-dirty-bar" id="dsh-foot" hidden>
      <span id="dsh-dirty" class="set-dirty-badge" hidden></span>
      <span class="set-note set-inline-status-msg" id="dsh-save-state" role="status"></span>
      <div class="set-dirty-actions">
        <button type="button" class="tb-btn set-ghost-btn" id="dsh-discard" hidden>放弃更改</button>
        <button type="button" class="tb-btn primary" id="dsh-save">保存更改</button>
      </div>
    </div>`;
  }

  function refreshResetVisibility(f, view) {
    const root = hooks?.list; if (!root) return;
    const btn = byData(root, 'data-dsh-reset', keyOf(f.ns, f.path));
    if (!btn) return;
    btn.hidden = !(isChanged(f) ? state.drafts.get(keyOf(f.ns, f.path)) !== UNSET : isOverridden(f, view));
  }

  function resetBtnHtml(f, view) {
    const k = keyOf(f.ns, f.path);
    const overridden = isOverridden(f, view);
    const pendingReset = state.drafts.get(k) === UNSET;
    if (pendingReset) return `<span class="dsh-badge" title="保存后恢复继承值">将恢复默认</span>`;
    if (!overridden && !isChanged(f)) return '';
    return `<button type="button" class="tb-btn set-ghost-btn set-btn-sm" data-dsh-reset="${esc(k)}" title="移除本机覆盖值，恢复继承默认">恢复默认</button>`;
  }

  function fieldCopy(f, view, extraBadge = '') {
    const changed = isChanged(f);
    const badge = changed ? `<span class="dsh-badge on">已修改</span>` : '';
    return `<span class="set-toggle-copy"><span class="set-toggle-title">${esc(f.label)}${badge}${extraBadge}</span>${f.desc ? `<span class="set-toggle-note">${esc(f.desc)}</span>` : ''}</span>`;
  }

  function enumChoices(f, view) {
    if (f.ns === 'agent-default-model' && state.data?.models) {
      const groups = state.data.models.groups || [];
      if (f.key === 'provider') return groups.map(g => ({ value: g.id, label: g.name || g.id }));
      const providerField = buildFields(view, CATALOG[f.ns]).find(x => x.key === 'provider');
      const provider = providerField ? displayValue(providerField, view) : view.value?.provider;
      const group = groups.find(g => g.id === provider) || groups[0];
      if (f.key === 'model') return (group?.models || []).map(m => ({ value: m.id, label: m.name || m.id }));
      if (f.key === 'reasoningEffort') {
        const modelField = buildFields(view, CATALOG[f.ns]).find(x => x.key === 'model');
        const modelId = modelField ? displayValue(modelField, view) : view.value?.model;
        const model = (group?.models || []).find(m => m.id === modelId);
        return (model?.reasoning?.efforts || []).map(e => ({ value: e.id, label: e.name || e.id }));
      }
    }
    if (f.ns === 'permission' && f.key === 'defaultPreset' && state.data?.permissions) {
      return state.data.permissions.options.map(o => ({ value: o.value, label: PERM_LABELS[o.value] || o.name || o.value }));
    }
    return (f.choices || []).map(v => ({ value: v, label: f.meta?.choices?.[v] ?? ENUM_LABELS[v] ?? String(v) }));
  }

  function controlHtml(f, view) {
    const k = keyOf(f.ns, f.path), id = domId(f.ns, f.key), kAttr = `data-ns="${esc(f.ns)}" data-key="${esc(f.key)}"`;
    const value = displayValue(f, view);
    if (f.kind === 'bool') {
      return `<label class="set-item set-toggle set-switch-row" for="${id}">
        ${fieldCopy(f, view)}
        <span class="set-sw"><input id="${id}" type="checkbox" ${kAttr} data-dsh-bool ${value === true ? 'checked' : ''}><span class="set-sw-track" aria-hidden="true"></span></span>
      </label>`;
    }
    if (f.kind === 'enum') {
      const options = enumChoices(f, view);
      const current = value === undefined || value === null ? '' : String(value);
      const hasEmpty = value === undefined || value === null;
      const list = (hasEmpty ? `<option value="">跟随默认${state.data?.permissions?.defaultPreset && f.ns === 'permission' ? '（' + esc(PERM_LABELS[state.data.permissions.defaultPreset] || state.data.permissions.defaultPreset) + '）' : ''}</option>` : '')
        + options.map(o => `<option value="${esc(o.value)}" ${String(o.value) === current ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
      const dynamic = f.ns === 'agent-default-model' ? ' data-dsh-dynamic="1"' : '';
      return `<div class="set-item">${fieldCopy(f, view)}
        <div class="set-item-ctrl">${resetBtnHtml(f, view)}
          <select id="${id}" class="set-select-compact" ${kAttr} data-dsh-enum${dynamic} aria-label="${esc(f.label)}">${list}</select>
        </div></div>`;
    }
    if (f.kind === 'number') {
      const m = f.node?.meta || {};
      const step = m.step !== undefined ? m.step : (m.min !== undefined && m.min >= 0 && Number.isInteger(m.max) ? 1 : 'any');
      return `<div class="set-item">${fieldCopy(f, view)}
        <div class="set-item-ctrl">${resetBtnHtml(f, view)}
          <input id="${id}" type="number" class="dsh-num" ${kAttr} data-dsh-num value="${esc(value === undefined || value === null ? '' : value)}" ${m.min !== undefined ? `min="${m.min}"` : ''} ${m.max !== undefined ? `max="${m.max}"` : ''} step="${step}" aria-label="${esc(f.label)}">
        </div></div><div class="dsh-field-err" data-dsh-err="${esc(k)}" role="alert" hidden></div>`;
    }
    if (f.kind === 'secret') {
      const isSet = (view.secrets || []).some(s => s.path.join('.') === f.key && s.set);
      const placeholder = isSet ? '已设置（留空保持不变）' : '未设置，输入后保存';
      return `<div class="set-item">${fieldCopy(f, view, isSet ? `<span class="dsh-badge on">已设置</span>` : `<span class="dsh-badge">未设置</span>`)}
        <div class="set-item-ctrl">${resetBtnHtml(f, view)}
          <input id="${id}" type="password" class="dsh-text" ${kAttr} data-dsh-secret value="" placeholder="${esc(placeholder)}" autocomplete="new-password" spellcheck="false" aria-label="${esc(f.label)}">
        </div></div>`;
    }
    if (f.kind === 'string' || f.kind === 'credref') {
      if (f.meta.textarea) {
        return `<div class="set-card-pad dsh-field-block"><div class="set-field">
          <label class="m-label" for="${id}">${esc(f.label)}${resetBtnHtml(f, view)}</label>
          <textarea id="${id}" class="dsh-textarea" ${kAttr} data-dsh-text spellcheck="false" aria-label="${esc(f.label)}">${esc(value === undefined || value === null ? '' : value)}</textarea>
          ${f.desc ? `<div class="set-note" style="margin-top:0">${esc(f.desc)}</div>` : ''}
        </div></div>`;
      }
      return `<div class="set-item">${fieldCopy(f, view)}
        <div class="set-item-ctrl">${resetBtnHtml(f, view)}
          <input id="${id}" type="text" class="dsh-text" ${kAttr} data-dsh-text value="${esc(value === undefined || value === null ? '' : value)}" spellcheck="false" aria-label="${esc(f.label)}">
        </div></div>`;
    }
    // json：复杂对象/数组/联合类型
    const text = state.texts.has(k) ? state.texts.get(k) : (value === undefined ? '' : JSON.stringify(value, null, 2));
    const bad = state.invalid.has(k);
    return `<div class="set-card-pad dsh-field-block"><div class="set-field">
      <label class="m-label" for="${id}"><span>${esc(f.label)}${isChanged(f) ? '<span class="dsh-badge on">已修改</span>' : ''}</span>${resetBtnHtml(f, view)}</label>
      <textarea id="${id}" class="dsh-textarea dsh-json${bad ? ' dsh-json-bad' : ''}" ${kAttr} data-dsh-json spellcheck="false" rows="7" aria-label="${esc(f.label)}">${esc(text)}</textarea>
      ${f.desc ? `<div class="set-note" style="margin-top:0">${esc(f.desc)}</div>` : ''}
      <div class="dsh-field-err" data-dsh-err="${esc(k)}" role="alert" ${bad ? '' : 'hidden'}>${bad ? 'JSON 格式不正确，请修正后再保存' : ''}</div>
    </div></div>`;
  }

  function fieldHtml(f, view) {
    state.fieldIndex.set(keyOf(f.ns, f.path), f);
    return controlHtml(f, view);
  }

  function namespaceCardHtml(view) {
    const meta = CATALOG[view.ns] || { section: 'other', label: view.ns, desc: '' };
    const fields = buildFields(view, meta);
    if (!fields.length) return '';
    const primary = fields.filter(f => !f.advanced);
    const advanced = fields.filter(f => f.advanced);
    let html = `<div class="set-group" data-dsh-ns="${esc(view.ns)}">
      <div class="set-group-head"><h3 class="set-group-title">${esc(meta.label)}</h3></div>
      <div class="set-card">`;
    if (primary.length) html += primary.map(f => fieldHtml(f, view)).join('');
    else if (!advanced.length) html += '';
    if (advanced.length) {
      const open = state.data?.__openAdvanced?.has(view.ns) ? ' open' : '';
      html += `<details class="set-fold${primary.length ? '' : ' set-fold-first'}" data-dsh-adv="${esc(view.ns)}"${open}><summary>${CHEV()}<span>高级设置</span><span class="set-fold-meta">${advanced.length} 项</span></summary><div class="set-fold-body">${advanced.map(f => fieldHtml(f, view)).join('')}</div></details>`;
    }
    html += `</div></div>`;
    return html;
  }

  function CHEV() {
    return '<svg class="ic set-fold-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>';
  }

  function sectionViews(sectionId) {
    const namespaces = state.data?.settings?.namespaces || [];
    return namespaces
      .filter(view => sectionOf(view.ns) === sectionId)
      .sort((a, b) => (CATALOG[a.ns]?.order ?? 900) - (CATALOG[b.ns]?.order ?? 900) || a.ns.localeCompare(b.ns));
  }

  function credentialsCardHtml() {
    const refs = state.data?.credentialRefs || [];
    if (!refs.length) return '';
    const rows = refs.map(ref => {
      const info = state.data.credentials?.[ref] || {};
      const configured = info.configured === true;
      const source = info.source === 'env' ? '环境变量' : info.source === 'file' ? 'DSH 凭据库' : info.source ? String(info.source) : '';
      const msg = state.credMsg[ref];
      const busy = state.credBusy.has(ref);
      const id = 'dsh-cred-' + ref.replace(/[^A-Za-z0-9_]/g, '_');
      return `<div class="set-card-pad dsh-cred-row" data-dsh-cred="${esc(ref)}">
        <div class="set-inline-status"><span class="set-dot ${configured ? '' : 'muted'}"></span><b>${esc(ref)}</b><span class="dim">${configured ? '已配置' + (source ? ' · ' + source : '') + (info.masked ? ' · ' + esc(info.masked) : '') : '未配置'}</span></div>
        <div class="set-input-row" style="margin-top:8px">
          <input id="${id}" type="password" data-dsh-cred-input="${esc(ref)}" placeholder="${configured ? '输入新密钥以替换（只写不回读）' : '粘贴 API Key'}" autocomplete="new-password" spellcheck="false" aria-label="${esc(ref)} 的 API Key">
          <button type="button" class="tb-btn set-btn-sm" data-dsh-cred-save="${esc(ref)}" ${busy ? 'disabled' : ''}>保存密钥</button>
          <button type="button" class="tb-btn set-btn-sm set-danger-btn" data-dsh-cred-clear="${esc(ref)}" ${busy || !configured ? 'disabled' : ''}>清除</button>
        </div>
        ${msg?.text ? `<div class="set-note ${msg.tone === 'err' ? 'dsh-err' : msg.tone === 'ok' ? 'dsh-ok' : ''}" role="status">${esc(msg.text)}</div>` : ''}
      </div>`;
    }).join('');
    return `<div class="set-group" data-dsh-cred-card>
      <div class="set-group-head"><h3 class="set-group-title">API Key 与凭据</h3><span class="set-group-note">只写不回读</span></div>
      <div class="set-card">${rows}</div>
    </div>`;
  }

  function statusCardHtml() {
    const d = state.data; if (!d) return '';
    const writable = d.settings?.writable === true;
    const nsCount = d.settings?.namespaces?.length || 0;
    const fieldCount = (d.settings?.namespaces || []).reduce((sum, view) => sum + buildFields(view, CATALOG[view.ns] || {}).length, 0);
    return `<div class="set-group"><div class="set-card"><div class="set-item dsh-status-row">
      <div class="set-item-copy">
        <div class="set-inline-status"><span class="set-dot ${writable ? '' : 'warn'}"></span><span><b>DeepSeek Harness${d.version ? ' ' + esc(d.version) : ''}</b><span class="dim"> · ${esc(d.profile || 'desktop')} · ${nsCount} 组 / ${fieldCount} 项</span></span></div>
        ${writable ? '' : '<div class="set-toggle-note">当前宿主配置为只读，无法保存</div>'}
      </div>
      <div class="set-item-ctrl">
        <button type="button" class="tb-btn set-ghost-btn set-btn-sm" data-dsh-refresh>刷新</button>
        ${d.settings?.hasDocument ? '<button type="button" class="tb-btn set-ghost-btn set-btn-sm" data-dsh-open-doc>打开配置文件</button>' : ''}
      </div>
    </div></div></div>`;
  }

  function searchFieldsHtml(q) {
    const needle = q.trim().toLowerCase();
    const namespaces = state.data?.settings?.namespaces || [];
    const groups = [];
    for (const view of namespaces) {
      const meta = CATALOG[view.ns] || { label: view.ns, desc: '' };
      const matched = buildFields(view, meta).filter(f =>
        f.label.toLowerCase().includes(needle) || f.key.toLowerCase().includes(needle)
        || view.ns.toLowerCase().includes(needle) || f.desc.toLowerCase().includes(needle) || meta.label.toLowerCase().includes(needle));
      if (matched.length) groups.push({ view, meta, fields: matched });
    }
    if (!groups.length) return `<div class="set-empty dsh-empty"><strong>没有匹配的配置项</strong><span>试试字段名、分组名或英文键名。</span></div>`;
    return groups.map(({ view, meta, fields }) => `<div class="set-group" data-dsh-ns="${esc(view.ns)}">
      <div class="dsh-group-head"><h3 class="set-group-title">${esc(meta.label)} <span class="dsh-src">${esc(view.ns)}</span></h3></div>
      <div class="set-card">${fields.map(f => fieldHtml(f, view)).join('')}</div>
    </div>`).join('');
  }

  function pluginRowHtml(row, kind) {
    const id = kind === 'bundle' ? row.name : row.id;
    const protectedBundle = kind === 'bundle' && ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-desktop-host'].includes(id);
    const protectedModule = kind === 'plugin' && ['@deepseek-ai/dsh-settings', '@deepseek-ai/dsh-api-settings-controller', '@deepseek-ai/dsh-config-editor', '@deepseek-ai/dsh-plugin-manager'].includes(row.moduleName);
    const unavailable = !!row.readOnlyReason || protectedBundle || protectedModule;
    const busy = state.pluginBusy.has(kind + ':' + id);
    const reason = protectedBundle ? 'DSH 运行必需' : protectedModule ? 'DSH 配置服务必需' : row.readOnlyReason === 'unaddressable' ? '由 DSH 管理' : row.readOnlyReason === 'management-required' ? '由 DSH 管理' : '';
    const installed = kind === 'bundle' ? row.installed !== false : true;
    const toggle = !installed ? '<span class="dsh-badge">未安装</span>' : `<label class="set-sw" title="${esc(reason || (row.enabled ? '点击停用' : '点击启用'))}">
        <input type="checkbox" data-dsh-plugin-toggle="${esc(kind)}" data-id="${esc(id)}" ${row.enabled ? 'checked' : ''} ${unavailable || busy ? 'disabled' : ''} aria-label="${esc(row.enabled ? '停用 ' : '启用 ') + esc(row.title || id)}">
        <span class="set-sw-track" aria-hidden="true"></span></label>`;
    const sub = kind === 'bundle' ? `${row.name}${row.version ? ' · ' + row.version : ''}` : (row.moduleName || '');
    const phase = kind === 'plugin' && row.enabled && row.phase && row.phase !== 'active' ? ` · ${row.phase}` : '';
    return `<div class="set-item dsh-plugin-row" data-dsh-plugin-row="${esc(kind + ':' + id)}">
      <span class="set-toggle-copy">
        <span class="set-toggle-title">${esc(row.title || id)}${busy ? '<span class="dsh-badge">处理中…</span>' : ''}${unavailable && reason ? `<span class="dsh-badge" title="${esc(reason)}">${esc(reason)}</span>` : ''}</span>
        <span class="set-toggle-note">${esc(sub)}${esc(phase)}${row.description ? ' · ' + esc(row.description.slice(0, 140)) : ''}</span>
      </span>
      ${toggle}
    </div>`;
  }

  function pluginsBodyHtml() {
    const d = state.data; if (!d) return '';
    const q = state.pluginQuery.trim().toLowerCase();
    const match = (row) => !q || [row.title, row.name, row.id, row.moduleName, row.description].some(v => String(v || '').toLowerCase().includes(q));
    const bundles = (d.bundles || []).filter(match);
    const plugins = (d.plugins || []).filter(row => state.pluginFilter === 'all' || (state.pluginFilter === 'on' ? row.enabled : !row.enabled)).filter(match);
    const msg = state.pluginMsg?.text ? `<div class="set-note ${state.pluginMsg.tone === 'err' ? 'dsh-err' : state.pluginMsg.tone === 'ok' ? 'dsh-ok' : ''}" role="status">${esc(state.pluginMsg.text)}</div>` : '';
    const total = (d.plugins || []).length, onCount = (d.plugins || []).filter(row => row.enabled).length;
    return `${msg}
      <div class="set-group">
        <div class="set-group-head"><h3 class="set-group-title">配置包</h3><span class="set-group-note">${bundles.length}</span></div>
        <div class="set-card">${bundles.length ? bundles.map(row => pluginRowHtml(row, 'bundle')).join('') : '<div class="dsh-empty">没有匹配的配置包</div>'}</div>
      </div>
      <div class="set-group">
        <div class="set-group-head"><h3 class="set-group-title">插件</h3><span class="set-group-note">已启用 ${onCount}/${total}</span></div>
        <div class="set-card">${plugins.length ? plugins.map(row => pluginRowHtml(row, 'plugin')).join('') : '<div class="dsh-empty">没有匹配的插件</div>'}</div>
      </div>`;
  }

  function tabsHtml() {
    const counts = {};
    for (const view of state.data?.settings?.namespaces || []) { const s = sectionOf(view.ns); counts[s] = (counts[s] || 0) + 1; }
    return SECTIONS.map(s => {
      const active = !state.query && state.section === s.id;
      const count = s.id === 'plugins' ? (state.data?.plugins?.length || 0) : (counts[s.id] || 0);
      return `<button type="button" role="tab" class="dsh-tab set-mod-tab${active ? ' active' : ''}" data-dsh-tab="${s.id}" aria-selected="${active}">${esc(s.name)}${count ? `<span class="dsh-tab-count">${count}</span>` : ''}</button>`;
    }).join('');
  }

  function syncTabsOverflow(el) {
    if (!el) return;
    const moreRight = el.scrollWidth > el.clientWidth + 2 && (el.scrollLeft + el.clientWidth) < (el.scrollWidth - 2);
    el.dataset.overflowRight = String(moreRight);
  }

  function paintBody(keepScroll = true) {
    if (!hooks) return;
    const list = hooks.list; if (!list) return;
    const body = list.querySelector('#dsh-body'); if (!body) return;
    const scroller = hooks.box?.querySelector('#set-scroll');
    const top = scroller?.scrollTop || 0;
    state.fieldIndex = new Map();
    let html = '';
    if (!api()?.dshSettingsDescribe) html = '<div class="dsh-empty">当前版本不支持 DSH 配置</div>';
    else if (!state.data) {
      html = state.loading ? '<div class="dsh-empty">正在读取 DSH 配置…</div>'
        : state.error ? `<div class="set-group"><div class="set-card"><div class="set-card-pad"><div class="set-inline-status"><span class="set-dot err"></span><span class="warn">${esc(state.error)}</span></div><div class="dsh-tools-row"><button type="button" class="tb-btn set-btn-sm" data-dsh-refresh>重试</button></div></div></div></div>`
          : '';
    } else if (state.query.trim()) {
      html = searchFieldsHtml(state.query);
    } else if (state.section === 'plugins') {
      html = `<div class="set-card" style="margin-bottom:12px"><div class="set-card-pad">
          <div class="set-input-row"><div class="set-search-wrap" style="flex:1;margin-bottom:0"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9M10.5 10.5L14 14"/></svg><input id="dsh-plugin-search" type="text" placeholder="搜索插件名称、模块或说明…" value="${esc(state.pluginQuery)}" aria-label="搜索 DSH 插件"></div>
          <div class="dsh-filter" role="group" aria-label="按启用状态筛选">
            ${[['all', '全部'], ['on', '已启用'], ['off', '已停用']].map(([v, label]) => `<button type="button" class="dsh-filter-btn${state.pluginFilter === v ? ' active' : ''}" data-dsh-filter="${v}" aria-pressed="${state.pluginFilter === v}">${label}</button>`).join('')}
          </div></div>
        </div></div>
        <div id="dsh-plugins-body">${pluginsBodyHtml()}</div>`;
    } else {
      html = statusCardHtml();
      if (state.section === 'models') html += credentialsCardHtml();
      html += sectionViews(state.section).map(view => namespaceCardHtml(view)).join('') || '<div class="dsh-empty">此分组暂无配置项</div>';
    }
    body.innerHTML = html + footerHtml();
    syncFooter();
    if (scroller && keepScroll) scroller.scrollTop = top;
  }

  function buildShell() {
    const list = hooks.list;
    const box = hooks.box;
    const scroll = box?.querySelector('#set-scroll');
    const headOps = box?.querySelector('#set-head-ops');
    const resetAllBtn = box?.querySelector('#set-reset-all');

    // 清理旧的固定工具条与搜索框
    box?.querySelector('#set-dsh-toolbar')?.remove();
    box?.querySelector('#dsh-search-wrap')?.remove();

    // 1) 页内搜索框：优先放入页头右侧 #set-head-ops，退回工具栏
    const searchWrap = document.createElement('div');
    searchWrap.id = 'dsh-search-wrap';
    searchWrap.className = 'set-inline-search dsh-search-wrap';
    searchWrap.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9M10.5 10.5L14 14"/></svg>
      <input id="dsh-search" type="text" placeholder="搜索 DSH 配置…" value="${esc(state.query)}" aria-label="搜索 DSH 配置项" autocomplete="off" spellcheck="false">
      <button type="button" id="dsh-search-clear" class="set-keys-clear" aria-label="清空搜索" ${state.query ? '' : 'hidden'}>×</button>`;
    const searchInput = searchWrap.querySelector('#dsh-search');
    const searchClear = searchWrap.querySelector('#dsh-search-clear');
    const syncSearchClear = () => { if (searchClear) searchClear.hidden = !searchInput.value; };
    searchInput.addEventListener('input', () => {
      state.query = searchInput.value;
      syncSearchClear();
      updateTabs();
      paintBody();
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && searchInput.value) {
        e.preventDefault();
        e.stopPropagation();
        searchInput.value = '';
        state.query = '';
        syncSearchClear();
        updateTabs();
        paintBody();
      }
    });
    searchClear.onclick = () => {
      searchInput.value = '';
      state.query = '';
      syncSearchClear();
      updateTabs();
      paintBody();
      searchInput.focus({ preventScroll: true });
    };

    // 2) 顶部 5 分区标签条：固定于 #set-scroll 外部（.set-sub-toolbar），支持滚轮横滑
    const toolbar = document.createElement('div');
    toolbar.id = 'set-dsh-toolbar';
    toolbar.className = 'set-sub-toolbar dsh-toolbar';
    const inner = document.createElement('div');
    inner.className = 'set-sub-toolbar-inner';
    const tabsEl = document.createElement('div');
    tabsEl.className = 'dsh-tabs set-mod-tabs';
    tabsEl.setAttribute('role', 'tablist');
    tabsEl.setAttribute('aria-label', 'DSH 配置分组');
    tabsEl.innerHTML = tabsHtml();
    tabsEl.addEventListener('wheel', (e) => {
      if (tabsEl.scrollWidth <= tabsEl.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        tabsEl.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    }, { passive: false });
    tabsEl.addEventListener('scroll', () => syncTabsOverflow(tabsEl), { passive: true });
    tabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest?.('button[data-dsh-tab]');
      if (!btn) return;
      state.section = btn.dataset.dshTab;
      state.query = '';
      searchInput.value = '';
      syncSearchClear();
      updateTabs();
      paintBody(false);
      if (scroll) scroll.scrollTop = 0;
    });
    inner.appendChild(tabsEl);

    if (headOps) {
      if (resetAllBtn && headOps.contains(resetAllBtn)) headOps.insertBefore(searchWrap, resetAllBtn);
      else headOps.appendChild(searchWrap);
    } else {
      inner.appendChild(searchWrap);
    }
    toolbar.appendChild(inner);
    if (scroll?.parentElement) scroll.parentElement.insertBefore(toolbar, scroll);
    else list.parentElement?.insertBefore(toolbar, list);

    list.innerHTML = '<div id="dsh-body"></div>';
    syncTabsOverflow(tabsEl);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => syncTabsOverflow(tabsEl));
    bindEvents();
  }

  function findField(el) {
    const ns = el.dataset.ns, key = el.dataset.key;
    if (!ns || !key) return null;
    const view = nsView(ns); if (!view) return null;
    const meta = CATALOG[ns] || {};
    const f = buildFields(view, meta).find(x => x.key === key);
    if (f) state.fieldIndex.set(keyOf(f.ns, f.path), f);
    return f || null;
  }

  function setFieldError(k, message) {
    const el = byData(hooks?.list, 'data-dsh-err', k);
    if (el) { el.hidden = !message; el.textContent = message || ''; }
  }
  function markInvalid(k, input, bad) {
    if (bad) state.invalid.add(k); else state.invalid.delete(k);
    input?.classList?.toggle('dsh-json-bad', !!bad);
  }

  async function onFieldInput(el) {
    const f = findField(el); if (!f) return;
    const view = nsView(f.ns); if (!view) return;
    const k = keyOf(f.ns, f.path);
    if (el.dataset.dshNum !== undefined) {
      const raw = el.value.trim();
      const m = f.node?.meta || {};
      let message = '';
      if (raw === '' || !Number.isFinite(Number(raw))) message = '请输入数字';
      else if (m.min !== undefined && Number(raw) < m.min) message = `不能小于 ${m.min}`;
      else if (m.max !== undefined && Number(raw) > m.max) message = `不能大于 ${m.max}`;
      if (message) { markInvalid(k, el, true); setFieldError(k, message); el.setAttribute('aria-invalid', 'true'); }
      else { markInvalid(k, el, false); setFieldError(k, ''); el.removeAttribute('aria-invalid'); setDraft(f, view, Number(raw)); }
    } else if (el.dataset.dshJson !== undefined) {
      const text = el.value;
      state.texts.set(k, text);
      let next;
      if (text.trim() === '') { next = undefined; }
      else {
        try { next = JSON.parse(text); } catch { markInvalid(k, el, true); setFieldError(k, 'JSON 格式不正确，请修正后再保存'); el.setAttribute('aria-invalid', 'true'); syncFooter(); return; }
      }
      markInvalid(k, el, false); setFieldError(k, ''); el.removeAttribute('aria-invalid');
      const original = deepGet(view.value, f.path);
      if (next === undefined && original === undefined) state.drafts.delete(k); else setDraft(f, view, next === undefined ? null : next);
    } else if (el.dataset.dshSecret !== undefined) {
      if (el.value === '') state.drafts.delete(k); else setDraft(f, view, el.value);
    } else {
      setDraft(f, view, el.value);
    }
    refreshResetVisibility(f, view);
    syncFooter();
  }

  async function onFieldChange(el) {
    const f = findField(el); if (!f) return;
    const view = nsView(f.ns); if (!view) return;
    if (el.dataset.dshBool !== undefined) { setDraft(f, view, el.checked); refreshResetVisibility(f, view); syncFooter(); return; }
    if (el.dataset.dshEnum !== undefined) {
      const raw = el.value;
      if (raw === '') setDraft(f, view, UNSET); else setDraft(f, view, raw);
      if (el.dataset.dshDynamic) paintBody();
      else { refreshResetVisibility(f, view); syncFooter(); }
    }
  }

  async function save() {
    if (state.busy) return;
    const d = state.data; if (!d) return;
    if (d.settings?.writable !== true) { setStatus('当前 DSH 宿主配置为只读，无法保存', 'err'); return; }
    if (state.invalid.size) {
      setStatus('有配置项格式不正确，请先修正标红的字段', 'err');
      hooks.list.querySelector('.dsh-json-bad')?.focus?.();
      return;
    }
    const byNs = new Map();
    for (const [k, value] of state.drafts) {
      const [ns, path] = splitKey(k);
      const view = nsView(ns); if (!view) continue;
      if (!byNs.has(ns)) byNs.set(ns, []);
      byNs.get(ns).push(value === UNSET ? { op: 'unset', path } : { op: 'set', path, value });
    }
    if (!byNs.size) return;
    state.busy = true; state.status = { text: '正在保存…', tone: '' }; syncFooter();
    let saved = 0, failure = '';
    try {
      for (const [ns, ops] of byNs) {
        const view = nsView(ns);
        const res = await api().dshSettingsMutate(ns, ops, view.revision);
        if (!res?.ok) {
          if (res?.errorCode === 'settings/conflict') {
            failure = 'DSH 中该配置刚被修改：已刷新为最新值，你的草稿仍保留，请核对后重试';
            await load(true);
          } else failure = '保存失败：' + (res?.error || '未知错误');
          break;
        }
        applyView(res.view);
        for (const k of [...state.drafts.keys()]) if (k.startsWith(ns + KEY_SEP)) state.drafts.delete(k);
        for (const k of [...state.texts.keys()]) if (k.startsWith(ns + KEY_SEP)) state.texts.delete(k);
        for (const k of [...state.invalid]) if (k.startsWith(ns + KEY_SEP)) state.invalid.delete(k);
        saved++;
      }
    } catch (error) { failure = '保存失败：' + (error?.message || error); }
    state.busy = false;
    if (failure) { state.status = { text: failure, tone: 'err' }; paintBody(); }
    else { state.status = { text: `已保存 ${saved} 个配置分组`, tone: 'ok' }; hooks?.flashSaved?.('已保存'); paintBody(); scheduleStatusClear(state.status.text); }
  }

  function scheduleStatusClear(text) {
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { if (state.status.text === text) { state.status = { text: '', tone: '' }; syncFooter(); } }, 2800);
  }

  function applyView(view) {
    if (!view || typeof view.ns !== 'string') return;
    const list = state.data?.settings?.namespaces;
    if (!Array.isArray(list)) return;
    const index = list.findIndex(item => item.ns === view.ns);
    if (index >= 0) list[index] = view; else list.push(view);
  }

  async function load(keepDrafts = false) {
    if (state.loading) return;
    state.loading = true;
    if (!state.data) paintBody();
    try {
      const res = await api().dshSettingsDescribe();
      if (!res?.ok) throw Error(res?.error || '读取 DSH 配置失败');
      state.data = res; state.error = '';
      if (!keepDrafts) { state.drafts.clear(); state.texts.clear(); state.invalid.clear(); }
    } catch (error) {
      state.error = error?.message || String(error);
    } finally { state.loading = false; }
    if (hooks?.alive()) {
      if (hooks.list.querySelector('#dsh-body')) { updateTabs(); paintBody(); } else { buildShell(); paintBody(); }
    }
  }

  function updateTabs() {
    const el = (hooks?.box || hooks?.list)?.querySelector('.dsh-tabs');
    if (el) {
      el.innerHTML = tabsHtml();
      syncTabsOverflow(el);
    }
  }

  async function togglePlugin(el) {
    const kind = el.dataset.dshPluginToggle, id = el.dataset.id, want = el.checked;
    if (!kind || !id || state.pluginBusy.has(kind + ':' + id)) return;
    const bk = kind + ':' + id;
    state.pluginBusy.add(bk); state.pluginMsg = { text: '', tone: '' }; repaintPlugins();
    try {
      const res = await api().dshSettingsPlugin(kind, id, want);
      if (!res?.ok) throw Error(res?.error || '操作失败');
      state.pluginMsg = { text: `${want ? '已启用' : '已停用'}：${id}`, tone: 'ok' };
      await refreshData();
    } catch (error) {
      state.pluginMsg = { text: '操作失败：' + (error?.message || error), tone: 'err' };
    } finally {
      state.pluginBusy.delete(bk);
      if (hooks?.alive()) repaintPlugins();
    }
  }

  async function refreshData() {
    const res = await api().dshSettingsDescribe();
    if (res?.ok) state.data = res;
    return res;
  }

  function repaintPlugins() {
    if (!hooks) return;
    const el = hooks.list.querySelector('#dsh-plugins-body');
    if (el) { state.fieldIndex = new Map(); el.innerHTML = pluginsBodyHtml(); return; }
    paintBody();
  }

  async function credentialAction(ref, value) {
    if (state.credBusy.has(ref)) return;
    state.credBusy.add(ref); state.credMsg[ref] = { text: value === '' ? '正在清除…' : '正在保存密钥…', tone: '' };
    repaintCredentials();
    try {
      const res = await api().dshSettingsCredential(ref, value);
      if (!res?.ok) throw Error(res?.error || '操作失败');
      const after = await api().dshSettingsCredentials([ref]);
      if (after?.ok && after.credentials) {
        state.data.credentials = { ...(state.data.credentials || {}), ...after.credentials };
        if (state.data.credentials[ref]?.configured === true) {
          const cur = state.data.settings?.namespaces?.find(v => v.ns === 'web-search-deepseek');
          if (cur) { /* 密钥是否已设置以 credentials 为准，不依赖 settings 文档 */ }
        }
      }
      state.credMsg[ref] = { text: value === '' ? '已清除该凭据' : '密钥已保存', tone: 'ok' };
    } catch (error) {
      state.credMsg[ref] = { text: '失败：' + (error?.message || error), tone: 'err' };
    } finally {
      state.credBusy.delete(ref);
      if (hooks?.alive()) repaintCredentials();
    }
  }

  function repaintCredentials() {
    if (!hooks) return;
    const body = hooks.list.querySelector('#dsh-body'); if (!body) return;
    const scroller = hooks.box?.querySelector('#set-scroll'); const top = scroller?.scrollTop || 0;
    const old = body.querySelector('[data-dsh-cred-card]');
    if (old) {
      const wrap = document.createElement('div');
      wrap.innerHTML = credentialsCardHtml();
      const fresh = wrap.firstElementChild;
      if (fresh) { old.replaceWith(fresh); if (scroller) scroller.scrollTop = top; return; }
    }
    paintBody();
  }

  async function handleClick(event) {
    const t = event.target.closest?.('button'); if (!t || !hooks?.list?.contains(t)) return;
    if (t.dataset.dshTab) {
      state.section = t.dataset.dshTab; state.query = '';
      const search = hooks.list.querySelector('#dsh-search'); if (search) search.value = '';
      updateTabs(); paintBody(); return;
    }
    if (t.hasAttribute('data-dsh-refresh')) {
      if (state.loading) return;
      state.status = { text: '正在刷新…', tone: '' }; syncFooter();
      await load(true);
      if (hooks?.alive()) setStatus('已刷新 DSH 配置', 'ok');
      return;
    }
    if (t.hasAttribute('data-dsh-open-doc')) {
      try {
        const res = await api().dshSettingsOpenDocument();
        if (!res?.ok || !res.opened) throw Error(res?.error || '无法打开配置文件');
        MI.toast?.('已用系统文本编辑器打开 DSH 配置文件');
      } catch (error) { MI.toast?.(error?.message || String(error), 'err'); }
      return;
    }
    if (t.id === 'dsh-save') { await save(); return; }
    if (t.id === 'dsh-discard') {
      state.drafts.clear(); state.texts.clear(); state.invalid.clear();
      state.status = { text: '', tone: '' };
      paintBody();
      return;
    }
    if (t.dataset.dshReset) {
      const f = state.fieldIndex.get(t.dataset.dshReset); if (!f) return;
      const view = nsView(f.ns); if (!view) return;
      setDraft(f, view, UNSET);
      paintBody();
      return;
    }
    if (t.dataset.dshFilter) { state.pluginFilter = t.dataset.dshFilter; repaintPlugins(); syncPluginFilterButtons(); return; }
    if (t.dataset.dshCredSave) {
      const ref = t.dataset.dshCredSave;
      const input = byData(hooks.list, 'data-dsh-cred-input', ref);
      const value = input?.value.trim() || '';
      if (!value) { state.credMsg[ref] = { text: '请输入要保存的 API Key', tone: 'err' }; repaintCredentials(); return; }
      await credentialAction(ref, value);
      return;
    }
    if (t.dataset.dshCredClear) { await credentialAction(t.dataset.dshCredClear, ''); return; }
  }

  function syncPluginFilterButtons() {
    hooks?.list?.querySelectorAll('[data-dsh-filter]').forEach(b => {
      const on = b.dataset.dshFilter === state.pluginFilter;
      b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on));
    });
  }

  function bindEvents() {
    const list = hooks.list;
    // 设置页每次切分类都会重新调用 render，但列表容器是复用的：只绑定一次，避免监听器叠加。
    if (list.dataset.dshBound === '1') return;
    list.dataset.dshBound = '1';
    const onChange = event => {
      const el = event.target;
      if (el.matches?.('input[data-dsh-plugin-toggle]')) { void togglePlugin(el); return; }
      if (el.matches?.('input[data-dsh-bool], select[data-dsh-enum]')) void onFieldChange(el);
    };
    const onInput = event => {
      const el = event.target;
      if (el.id === 'dsh-search') { state.query = el.value; paintBody(); return; }
      if (el.id === 'dsh-plugin-search') { state.pluginQuery = el.value; repaintPlugins(); return; }
      if (el.matches?.('input[data-dsh-num], input[data-dsh-text], input[data-dsh-secret], textarea[data-dsh-json], textarea[data-dsh-text]')) void onFieldInput(el);
    };
    const onClick = event => { void handleClick(event); };
    const onToggle = event => {
      const d = event.target;
      if (d.matches?.('details[data-dsh-adv]')) {
        if (!state.data.__openAdvanced) state.data.__openAdvanced = new Set();
        if (d.open) state.data.__openAdvanced.add(d.dataset.dshAdv); else state.data.__openAdvanced.delete(d.dataset.dshAdv);
      }
    };
    list.addEventListener('change', onChange);
    list.addEventListener('input', onInput);
    list.addEventListener('click', onClick);
    list.addEventListener('toggle', onToggle, true);
  }

  async function render(h) {
    hooks = h;
    if (lastBox !== h.box) { lastBox = h.box; resetState(); }
    if (h.section && SECTIONS.some(s => s.id === h.section)) {
      state.section = h.section;
      state.query = '';
    }
    h.setTitle('DSH 配置');
    h.setSub('');
    h.setHint('');
    document.getElementById('set-reset-all')?.classList.add('hidden');
    if (!api()?.dshSettingsDescribe) {
      h.box?.querySelector('#set-dsh-toolbar')?.remove();
      h.box?.querySelector('#dsh-search-wrap')?.remove();
      h.list.innerHTML = '<div class="dsh-empty">当前 MyIDE 版本不支持 DSH 配置，请更新后重试。</div>';
      return;
    }
    buildShell();
    paintBody();
    if (!state.data && !state.loading) await load(false);
  }

  return { render, _reset: resetState, _state: state };
})();
