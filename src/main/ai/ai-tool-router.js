// ai-tool-router.js —— 分层工具注册、模式过滤（ask/plan/agent）与按需工具包/MCP 路由
// 将高频编码工具固定在核心层（16 个，Schema 精简省 Token），工作台重型领域工具按需激活，避免上下文膨胀

function fnTool(name, description, properties = {}, required = []) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: {
        type: 'object',
        properties,
        ...(required.length ? { required } : {}),
        additionalProperties: false,
      },
    },
  };
}

// ── 核心常驻工具（16 个） ───────────────────────────────────────────────
const CORE_TOOLS = Object.freeze([
  fnTool('read_file', '读取工作区内文本文件内容，可按起止行号切片读取。', {
    path: { type: 'string', description: '项目内相对路径' },
    start_line: { type: 'integer', minimum: 1, description: '起始行号（从 1 开始，可选）' },
    end_line: { type: 'integer', minimum: 1, description: '结束行号（含，可选）' },
  }, ['path']),

  fnTool('write_file', '创建或整文件覆写项目内文本文件（自动创建父目录）。', {
    path: { type: 'string', description: '项目内相对路径' },
    content: { type: 'string', description: '完整文件内容' },
  }, ['path', 'content']),

  fnTool('replace_edit', '精确替换文件局部文本；支持单次替换（old_text/new_text）或批量 edits。', {
    path: { type: 'string', description: '项目内相对路径' },
    old_text: { type: 'string', description: '待替换的原文片段（需精确匹配）' },
    new_text: { type: 'string', description: '替换后的新文本' },
    replace_all: { type: 'boolean', description: '是否替换全部匹配项，默认 false' },
    edits: {
      type: 'array',
      description: '批量替换列表，与单次 old_text/new_text 二选一',
      items: {
        type: 'object',
        properties: {
          old_text: { type: 'string' },
          new_text: { type: 'string' },
          replace_all: { type: 'boolean' },
        },
        required: ['old_text', 'new_text'],
        additionalProperties: false,
      },
    },
  }, ['path']),

  fnTool('glob_files', '按 glob 模式查找项目内匹配的文件路径。', {
    pattern: { type: 'string', description: 'glob 模式，如 src/**/*.js 或 *.{ts,tsx}' },
    path: { type: 'string', description: '限定检索子目录（可选，默认根目录）' },
    max_results: { type: 'integer', minimum: 1, maximum: 500, description: '最大返回文件数' },
  }, ['pattern']),

  fnTool('search_files', '在项目文本文件中搜索关键字或正则表达式，支持文件 glob 与上下文行。', {
    query: { type: 'string', description: '搜索关键字或正则表达式（单行）' },
    path: { type: 'string', description: '限定子目录（可选）' },
    regex: { type: 'boolean', description: '是否作为正则表达式匹配，默认 false' },
    case_sensitive: { type: 'boolean', description: '是否区分大小写，默认 false' },
    file_pattern: { type: 'string', description: '文件名或相对路径 glob 过滤，如 *.js、src/**/*.ts' },
    context_lines: { type: 'integer', minimum: 0, maximum: 5, description: '命中前后附带的上下文行数（0..5）' },
    max_results: { type: 'integer', minimum: 1, maximum: 200, description: '最大命中数' },
  }, ['query']),

  fnTool('list_files', '列出项目内目录树结构。', {
    path: { type: 'string', description: '目录相对路径，默认 .' },
    depth: { type: 'integer', minimum: 1, maximum: 6, description: '遍历深度，默认 1' },
  }),

  fnTool('read_image', '读取项目内本地图片并作为多模态图像提供给模型查看。', {
    path: { type: 'string', description: '图片相对路径（png/jpg/webp/gif 等）' },
  }, ['path']),

  fnTool('generate_image', '调用当前服务商的生图接口（如 WorkBuddy 网关 /v1/images/generations）生成图片并保存到项目目录。注意：真实消耗生图积分，仅在 agent 模式且用户要求生图时调用。', {
    prompt: { type: 'string', description: '英文或中文文生图提示词' },
    output_path: { type: 'string', description: '保存的项目内相对路径（可选，默认 generated-images/img-*.png）' },
    model: { type: 'string', description: '指定生图模型 ID（强烈建议留空由网关自动选择当前账号区默认模型；国内区通常为 hunyuan-image-alpha，国际区为 hy-image-3.5）' },
    size: { type: 'string', description: '图片尺寸，格式 宽x高，默认 1024x1024' },
    n: { type: 'integer', minimum: 1, maximum: 4, description: '生成张数，默认 1' },
  }, ['prompt']),

  fnTool('run_command', '在项目目录执行本地 Shell 命令；前台命令默认复用当前会话的持久化终端（保留 cd 与环境变量），支持超时与后台运行。', {
    command: { type: 'string', description: '要执行的命令' },
    cwd: { type: 'string', description: '相对工作目录（可选）' },
    timeout_ms: { type: 'integer', minimum: 1000, maximum: 600000, description: '超时毫秒数' },
    background: { type: 'boolean', description: '是否以后台任务启动并立即返回 job_id' },
    reset_shell: { type: 'boolean', description: '是否重置当前会话的持久化终端工作目录与环境变量' },
  }, ['command']),

  fnTool('read_command_output', '读取后台或长耗时命令任务的输出日志。', {
    job_id: { type: 'string', description: 'run_command 返回的后台任务 ID' },
    tail_lines: { type: 'integer', minimum: 1, maximum: 1000, description: '读取末尾行数' },
  }, ['job_id']),

  fnTool('stop_command', '终止正在运行的后台命令任务。', {
    job_id: { type: 'string', description: 'run_command 返回的后台任务 ID' },
  }, ['job_id']),

  fnTool('todo_write', '创建或更新当前会话的结构化任务清单与推进状态。', {
    goal: { type: 'string', description: '本次任务的总体目标（可选）' },
    items: {
      type: 'array',
      description: '完整任务项列表',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          status: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'blocked'] },
          detail: { type: 'string' },
        },
        required: ['title', 'status'],
        additionalProperties: false,
      },
    },
  }, ['items']),

  fnTool('ask_user', '向用户提出明确问题或多项选择并等待答复。', {
    question: { type: 'string', description: '要向用户确认的问题' },
    options: {
      type: 'array',
      description: '可选项列表（可选）',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          description: { type: 'string' },
        },
        required: ['label'],
        additionalProperties: false,
      },
    },
    allow_custom: { type: 'boolean', description: '是否允许用户输入自定义答复，默认 true' },
  }, ['question']),

  fnTool('web_search', '搜索公开网页信息并返回标题、链接与摘要。', {
    query: { type: 'string', description: '检索词' },
    max_results: { type: 'integer', minimum: 1, maximum: 20, description: '最大结果数' },
  }, ['query']),

  fnTool('web_fetch', '抓取指定 HTTP/HTTPS 网页并提取可读正文。', {
    url: { type: 'string', description: '完整 HTTP/HTTPS 网址' },
    max_chars: { type: 'integer', minimum: 500, maximum: 100000, description: '最大返回字符数' },
  }, ['url']),

  fnTool('spawn_subagent', '派发一个聚焦只读或专项子代理并行调研/拆解任务并返回精炼结论。', {
    role: { type: 'string', description: '子代理角色名称，如 代码调研员 / 测试分析员' },
    task: { type: 'string', description: '明确的任务目标与期望输出' },
    focus_paths: {
      type: 'array',
      description: '优先关注的项目相对路径列表（可选）',
      items: { type: 'string' },
    },
  }, ['role', 'task']),

  fnTool('activate_toolkit', '按需激活 KiraKira 扩展工作台工具包或 MCP 服务域（如 browser、git、database、ssh、launch、study、reader、editor、project、mcp:<server>）。', {
    domain: { type: 'string', description: '要激活的工具域名称' },
  }, ['domain']),
]);

const CORE_TOOL_MAP = new Map(CORE_TOOLS.map(t => [t.function.name, t]));

const PLAN_SUBMIT_TOOL = fnTool('submit_plan', '在只读规划模式下提交结构化实施计划卡片，供用户审阅后一键批准并开始执行。', {
  title: { type: 'string', description: '简洁明确的计划标题' },
  summary: { type: 'string', description: '整体思路与影响范围说明' },
  steps: {
    type: 'array',
    description: '按执行顺序列出具体步骤',
    items: { type: 'string' },
  },
  files: {
    type: 'array',
    description: '预计涉及修改或新增的项目相对路径（可选）',
    items: { type: 'string' },
  },
  verification: { type: 'string', description: '完成后的验证方式与命令（可选）' },
}, ['title', 'summary', 'steps']);

const ASK_CORE_NAMES = new Set([
  'read_file', 'glob_files', 'search_files', 'list_files', 'read_image', 'web_search', 'web_fetch',
]);

const PLAN_EXTRA_CORE_NAMES = new Set([
  'todo_write', 'ask_user', 'spawn_subagent', 'activate_toolkit',
]);

// ── 按需扩展工作台工具包目录（9 大域） ──────────────────────────────────
const TOOLKIT_CATALOG = Object.freeze({
  browser: {
    domain: 'browser',
    label: '内置浏览器',
    description: '控制 KiraKira 内置浏览器：查看状态、导航网页、读取与结构化提取数据、抓包接口 JSON、检索/点击/填写/选择/悬停/按键、等待、标注截图与多标签管理。',
    readOnlyTools: ['browser_state', 'browser_read', 'browser_subtitles', 'browser_tabs', 'browser_find', 'browser_wait', 'browser_extract', 'browser_network', 'browser_console'],
    tools: [
      fnTool('browser_state', '读取内置浏览器当前活动标签的 URL、标题、加载状态与导航能力。', {
        wait_ms: { type: 'integer', minimum: 0, maximum: 2000 },
      }),
      fnTool('browser_open', '在内置浏览器打开指定 HTTP/HTTPS 网址。', {
        url: { type: 'string' },
      }, ['url']),
      fnTool('browser_read', '分页读取当前（或 tab_id 指定的已加载）网页可见正文与可操作元素，优先排列视口内元素，返回 snapshot 与 element ID。', {
        snapshot: { type: 'string' },
        cursor: { type: 'integer', minimum: 0 },
        tab_id: { type: 'string' },
      }),
      fnTool('browser_extract', '结构化提取当前（或 tab_id 指定）网页数据：markdown（主内容）、tables（二维表格）、links、images、viewport（仅当前屏幕）。', {
        mode: { type: 'string', enum: ['markdown', 'tables', 'links', 'images', 'viewport'] },
        main_only: { type: 'boolean' },
        tab_id: { type: 'string' },
        snapshot: { type: 'string' },
        cursor: { type: 'integer', minimum: 0 },
      }, ['mode']),
      fnTool('browser_find', '按关键词、控件角色或视口范围精准检索网页可操作元素（最多200个），返回可直接操作的 snapshot 与 element ID。', {
        query: { type: 'string' },
        role: { type: 'string', enum: ['button', 'link', 'tab', 'menuitem', 'option', 'combobox', 'switch', 'checkbox', 'radio', 'listbox', 'treeitem', 'slider', 'input', 'textarea', 'select'] },
        viewport_only: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      }),
      fnTool('browser_network', '读取网页 XHR/Fetch 接口请求列表（已脱敏），或传入 request_id 分页读取完整 JSON/文本响应体。', {
        request_id: { type: 'string' },
        url_contains: { type: 'string' },
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] },
        status_min: { type: 'integer', minimum: 100, maximum: 599 },
        status_max: { type: 'integer', minimum: 100, maximum: 599 },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        tab_id: { type: 'string' },
        snapshot: { type: 'string' },
        cursor: { type: 'integer', minimum: 0 },
      }),
      fnTool('browser_console', '读取网页最近的控制台日志与未捕获异常。', {
        level: { type: 'string', enum: ['all', 'log', 'info', 'warn', 'error'] },
        query: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        tab_id: { type: 'string' },
      }),
      fnTool('browser_subtitles', '提取当前或指定 B 站视频的字幕时间轴与正文。', {
        url: { type: 'string' },
        language: { type: 'string' },
        snapshot: { type: 'string' },
        cursor: { type: 'integer', minimum: 0 },
      }),
      fnTool('browser_click', '按 browser_read 或 browser_find 返回的 snapshot 与 element ID 点击元素。', {
        snapshot: { type: 'string' },
        element: { type: 'string' },
      }, ['snapshot', 'element']),
      fnTool('browser_fill', '向普通输入框、文本域或 contenteditable 富文本填写文本（不自动提交）。', {
        snapshot: { type: 'string' },
        element: { type: 'string' },
        text: { type: 'string' },
      }, ['snapshot', 'element', 'text']),
      fnTool('browser_select', '选择原生 select 下拉框选项（按 value 或可见 label）或 ARIA option/menuitem。', {
        snapshot: { type: 'string' },
        element: { type: 'string' },
        value: { type: 'string' },
        label: { type: 'string' },
      }, ['snapshot', 'element']),
      fnTool('browser_press', '发送白名单键盘按键（Enter/Escape/Tab/方向键等），可选先聚焦 snapshot+element。', {
        key: { type: 'string', enum: ['Enter', 'Escape', 'Tab', 'Backspace', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'] },
        snapshot: { type: 'string' },
        element: { type: 'string' },
      }, ['key']),
      fnTool('browser_hover', '悬停在指定 snapshot+element 上以触发悬浮菜单或二级导航。', {
        snapshot: { type: 'string' },
        element: { type: 'string' },
      }, ['snapshot', 'element']),
      fnTool('browser_wait', '等待页面出现指定文本、文本消失或加载/网络空闲，超时上限 10000ms。', {
        text: { type: 'string' },
        gone: { type: 'string' },
        idle: { type: 'boolean' },
        timeout_ms: { type: 'integer', minimum: 100, maximum: 10000 },
      }),
      fnTool('browser_scroll', '滚动当前网页视口，或传入 snapshot+element 滚动局部容器/滚入视口。', {
        direction: { type: 'string', enum: ['up', 'down', 'top', 'bottom', 'into_view'] },
        snapshot: { type: 'string' },
        element: { type: 'string' },
      }, ['direction']),
      fnTool('browser_capture', '截取当前网页视口或指定矩形区域，返回本机 PNG 路径与尺寸；annotate=true 可叠加 [e1][e2] 元素标注并返回坐标映射。', {
        x: { type: 'integer', minimum: 0 },
        y: { type: 'integer', minimum: 0 },
        width: { type: 'integer', minimum: 1, maximum: 16384 },
        height: { type: 'integer', minimum: 1, maximum: 16384 },
        annotate: { type: 'boolean' },
      }),
      fnTool('browser_tabs', '查看当前内置浏览器的标签页、最近关闭项与标签组。', {}),
    ],
  },

  git: {
    domain: 'git',
    label: 'Git 版本控制',
    description: '查询 Git 仓库状态、分支、日志、差异与冲突，执行暂存、提交、推拉与分支切换。',
    readOnlyTools: ['git_state'],
    tools: [
      fnTool('git_state', '读取当前仓库状态、分支、历史、差异或冲突（只读）。', {
        query: { type: 'string', enum: ['status', 'branches', 'log', 'diff', 'conflicts'] },
        path: { type: 'string' },
        ref: { type: 'string' },
        oid: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      }),
      fnTool('git_control', '对当前仓库执行暂存、取消暂存、提交、推拉、切分支或解冲突。', {
        operation: { type: 'string', enum: ['stage', 'unstage', 'commit', 'push', 'pull', 'branch_create', 'checkout', 'resolve', 'continue', 'abort'] },
        snapshot: { type: 'string' },
        files: { type: 'array', items: { type: 'string' } },
        message: { type: 'string' },
        ref: { type: 'string' },
        remote: { type: 'string' },
      }, ['operation', 'snapshot']),
    ],
  },

  database: {
    domain: 'database',
    label: '数据库工作台',
    description: '管理 SQLite/MySQL/PostgreSQL 数据库连接、查看表结构并执行受控 SQL 查询。',
    readOnlyTools: ['database_state'],
    tools: [
      fnTool('database_state', '读取脱敏数据库连接配置、状态、表与字段结构及查询任务。', {
        connection: { type: 'string' },
        table: { type: 'string' },
        job: { type: 'string' },
      }),
      fnTool('database_connect', '连接或断开指定已保存的数据库配置。', {
        operation: { type: 'string', enum: ['connect', 'disconnect'] },
        connection: { type: 'string' },
        snapshot: { type: 'string' },
      }, ['operation', 'connection', 'snapshot']),
      fnTool('database_query', '执行 SQL 查询（默认只读约束，写入需显式 write=true）。', {
        connection: { type: 'string' },
        sql: { type: 'string' },
        write: { type: 'boolean' },
        snapshot: { type: 'string' },
      }, ['connection', 'sql', 'snapshot']),
      fnTool('database_job', '分页读取 SQL 查询结果、取消或导出结果；调用前须通过 database_state 获取 snapshot。', {
        operation: { type: 'string', enum: ['read', 'cancel', 'export'] },
        job: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
        destination: { type: 'string' },
        snapshot: { type: 'string' },
      }, ['operation', 'job', 'snapshot']),
    ],
  },

  ssh: {
    domain: 'ssh',
    label: '远程服务器与 SSH',
    description: '查看已连接的 SSH 会话与终端、采集服务器运维概览、执行受控运维动作、执行远程单行命令以及 SFTP 文件传输。',
    readOnlyTools: ['ssh_sessions', 'ssh_terminal_read', 'remote_state', 'remote_overview', 'remote_op_read'],
    tools: [
      fnTool('ssh_sessions', '列出当前已连接的 SSH 会话与终端 ID。', {}),
      fnTool('ssh_terminal_open', '在指定 SSH 会话中打开新终端。', {
        session: { type: 'string' },
      }, ['session']),
      fnTool('ssh_terminal_read', '读取指定 SSH 终端输出。', {
        session: { type: 'string' },
        terminal: { type: 'string' },
        cursor: { type: 'integer', minimum: 0 },
        wait_ms: { type: 'integer', minimum: 0, maximum: 2000 },
      }, ['session', 'terminal']),
      fnTool('ssh_terminal_execute', '向指定 SSH 终端发送单行 Shell 命令。', {
        session: { type: 'string' },
        terminal: { type: 'string' },
        command: { type: 'string' },
      }, ['session', 'terminal', 'command']),
      fnTool('ssh_terminal_interrupt', '向指定 SSH 终端发送 Ctrl+C 中断前台命令。', {
        session: { type: 'string' },
        terminal: { type: 'string' },
      }, ['session', 'terminal']),
      fnTool('ssh_terminal_close', '关闭指定的 SSH 终端通道（保留 SSH 连接和其它终端）。', {
        session: { type: 'string' },
        terminal: { type: 'string' },
      }, ['session', 'terminal']),
      fnTool('remote_state', '读取远程服务器配置摘要、会话与目录列表（脱敏）。', {
        session: { type: 'string' },
        path: { type: 'string' },
        local: { type: 'boolean' },
      }),
      fnTool('remote_overview', '采集已连接远程服务器的系统概览（CPU/内存/Swap/磁盘/端口/服务/Docker/进程/GPU/定时任务），返回 remote 快照。', {
        session: { type: 'string' },
      }, ['session']),
      fnTool('remote_op_read', '在已连接远程服务器执行只读白名单运维查询（日志/状态/进程/磁盘/定时任务/GPU）。', {
        session: { type: 'string' },
        action: {
          type: 'string',
          enum: ['docker.logs', 'docker.inspect', 'docker.df', 'systemd.status', 'systemd.logs', 'systemd.isEnabled', 'systemd.timers', 'systemd.timerStatus', 'proc.list', 'proc.detail', 'disk.usage', 'disk.size', 'disk.bigFiles', 'disk.aptCache', 'disk.journalSize', 'sys.journal', 'sys.dmesg', 'cron.list', 'gpu.status'],
        },
        name: { type: 'string' },
        unit: { type: 'string' },
        pid: { type: 'string' },
        path: { type: 'string' },
        tail: { type: 'integer', minimum: 1, maximum: 2000 },
        priority: {
          type: 'string',
          enum: ['emerg', 'alert', 'crit', 'err', 'warning', 'notice', 'info', 'debug', '0', '1', '2', '3', '4', '5', '6', '7'],
        },
      }, ['session', 'action']),
      fnTool('remote_op', '在已连接远程服务器执行白名单运维写操作（容器/服务启停、结束进程、缓存与日志清理），调用前须先获取 remote 快照。', {
        session: { type: 'string' },
        action: {
          type: 'string',
          enum: ['docker.start', 'docker.stop', 'docker.restart', 'docker.pause', 'docker.unpause', 'docker.remove', 'docker.pruneImages', 'systemd.start', 'systemd.stop', 'systemd.restart', 'systemd.reload', 'proc.kill', 'disk.cleanApt', 'disk.vacuumJournal'],
        },
        name: { type: 'string' },
        unit: { type: 'string' },
        pid: { type: 'string' },
        size: { type: 'string' },
        snapshot: { type: 'string' },
      }, ['session', 'action', 'snapshot']),
      fnTool('remote_transfer', '在本地与远程服务器之间上传或下载指定文件。', {
        session: { type: 'string' },
        direction: { type: 'string', enum: ['upload', 'download'] },
        sources: { type: 'array', items: { type: 'string' } },
        destination: { type: 'string' },
        overwrite: { type: 'boolean' },
        snapshot: { type: 'string' },
      }, ['session', 'direction', 'sources', 'destination', 'snapshot']),
    ],
  },

  launch: {
    domain: 'launch',
    label: '服务进程管理',
    description: '查看服务进程列表、启停或重启已配置程序、读取日志与诊断就绪状态。',
    readOnlyTools: ['launch_list', 'launch_logs', 'launch_diagnose'],
    tools: [
      fnTool('launch_list', '列出服务进程面板中所有程序的 ID、配置与真实运行状态。', {}),
      fnTool('launch_start', '启动指定已配置程序。', {
        program: { type: 'string' },
      }, ['program']),
      fnTool('launch_stop', '停止指定已配置程序。', {
        program: { type: 'string' },
      }, ['program']),
      fnTool('launch_restart', '重启指定已配置程序。', {
        program: { type: 'string' },
      }, ['program']),
      fnTool('launch_logs', '读取指定程序本次运行的最近日志。', {
        program: { type: 'string' },
        lines: { type: 'integer', minimum: 1, maximum: 200 },
      }, ['program']),
      fnTool('launch_diagnose', '诊断指定程序的 PID 归属、端口与就绪状态。', {
        program: { type: 'string' },
      }, ['program']),
    ],
  },

  study: {
    domain: 'study',
    label: '学习工作台',
    description: '读取 B 站学习工作台视频状态与同步字幕切片、截取视频画面、跳转进度并联动笔记产物。',
    readOnlyTools: ['study_state', 'study_transcript'],
    tools: [
      fnTool('study_state', '读取学习工作台当前视频标题、播放秒数、总时长、当前字幕与笔记路径。', {}),
      fnTool('study_transcript', '按时间区间或关键词分页读取学习工作台同步字幕。', {
        from: { type: 'number', minimum: 0 },
        to: { type: 'number', minimum: 0 },
        query: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 120 },
      }),
      fnTool('study_capture_frame', '截取当前视频画面并保存到笔记同级 assets 目录。', {
        save: { type: 'boolean' },
      }),
      fnTool('study_seek', '将学习工作台视频跳转到指定秒数。', {
        seconds: { type: 'number', minimum: 0 },
        pause: { type: 'boolean' },
        snapshot: { type: 'string' },
      }, ['seconds', 'snapshot']),
      fnTool('study_open_artifact', '在编辑区打开或新建学习产物文件（notes.md / *.drawio / *.html）。', {
        path: { type: 'string' },
        snapshot: { type: 'string' },
      }, ['path', 'snapshot']),
    ],
  },

  reader: {
    domain: 'reader',
    label: '阅读器与书架',
    description: '查询本地小说与漫画书架、阅读章节正文与目录、跨章全书检索、管理摘录笔记、翻页控制与伴读目录文件读写。',
    readOnlyTools: ['reader_library', 'reader_state', 'reader_read', 'reader_search_book', 'reader_notes', 'reader_companion_list', 'reader_companion_read'],
    tools: [
      fnTool('reader_library', '分页查询书架、最近阅读记录与书籍标识。', {
        query: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      }),
      fnTool('reader_state', '读取当前书籍章节/页码、阅读偏好与书签。', {}),
      fnTool('reader_read', '分页读取当前书籍章节纯文本或目录。', {
        query: { type: 'string', enum: ['text', 'toc'] },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 12000 },
      }),
      fnTool('reader_search_book', '跨章节全文检索当前书籍，返回带章节标题、页码、上下文摘要与可点击回跳 kira-book:// 锚点的命中片段。', {
        query: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        chapterIndex: { type: 'integer', minimum: 0 },
        snippetChars: { type: 'integer', minimum: 40, maximum: 500 },
      }, ['query']),
      fnTool('reader_notes', '读取当前书籍的摘录、阅读笔记与章节总结。', {
        kind: { type: 'string', enum: ['all', 'excerpt', 'note', 'summary'] },
        query: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 10 },
      }),
      fnTool('reader_note_write', '保存或删除当前书籍的摘录、笔记或章节总结。', {
        operation: { type: 'string', enum: ['save', 'remove'] },
        note: { type: 'string' },
        kind: { type: 'string', enum: ['excerpt', 'note', 'summary'] },
        title: { type: 'string' },
        body: { type: 'string' },
        quote: { type: 'string' },
        snapshot: { type: 'string' },
      }, ['operation', 'snapshot']),
      fnTool('reader_control', '翻页、跳转章节或调整阅读器外观。', {
        operation: { type: 'string', enum: ['goto', 'next', 'previous', 'reload', 'preferences', 'bookmark_add', 'bookmark_remove'] },
        index: { type: 'integer', minimum: 0 },
        snapshot: { type: 'string' },
      }, ['operation', 'snapshot']),
      fnTool('reader_companion_list', '列出当前书籍伴读目录中的笔记与图表文件（如 index.md、*.md、*.drawio）。', {}),
      fnTool('reader_companion_read', '读取当前书籍伴读目录内指定相对路径文件的内容。', {
        path: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 24000 },
      }),
      fnTool('reader_companion_write', '在当前书籍伴读目录内创建、写入或追加 .md / .drawio 等伴读文件。', {
        path: { type: 'string' },
        content: { type: 'string' },
        mode: { type: 'string', enum: ['write', 'append', 'create'] },
        snapshot: { type: 'string' },
      }, ['path', 'content', 'snapshot']),
    ],
  },

  editor: {
    domain: 'editor',
    label: '编辑器与大纲',
    description: '读取编辑区标签与选区状态、控制分屏与保存、读写 Markdown/JSON 大纲与预览模式。',
    readOnlyTools: ['editor_state', 'outline_read', 'outline_section', 'markdown_state'],
    tools: [
      fnTool('editor_state', '读取编辑器标签、未保存缓冲区、选区与文档版本。', {
        tab: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 30000 },
      }),
      fnTool('editor_control', '激活/关闭标签、定位行列、保存、撤销重做或分屏。', {
        operation: { type: 'string', enum: ['activate', 'close', 'select', 'replace_selection', 'goto', 'save', 'save_all', 'undo', 'redo', 'split_horizontal', 'split_vertical', 'unsplit'] },
        tab: { type: 'string' },
        line: { type: 'integer', minimum: 1 },
        column: { type: 'integer', minimum: 1 },
        text: { type: 'string' },
        snapshot: { type: 'string' },
      }, ['operation', 'snapshot']),
      fnTool('outline_read', '读取当前 Markdown 或 JSON 文件的大纲结构与快照。', {}),
      fnTool('outline_section', '按 outline_read 快照读取指定章节正文。', {
        snapshot: { type: 'string' },
        heading: { type: 'string' },
      }, ['snapshot', 'heading']),
      fnTool('markdown_state', '读取当前 Markdown 预览模式与排版样式。', {}),
      fnTool('markdown_control', '切换 Markdown 视图模式、跳转章节或调整排版样式。', {
        operation: { type: 'string', enum: ['mode', 'refresh', 'heading', 'style', 'browser', 'external'] },
        mode: { type: 'string', enum: ['live', 'source', 'split', 'preview'] },
        heading: { type: 'string' },
        snapshot: { type: 'string' },
      }, ['operation', 'snapshot']),
    ],
  },

  project: {
    domain: 'project',
    label: '项目与工作台全局',
    description: '查看项目列表与文件树、在编辑区打开或定位文件、查询工作台界面状态与设置键。',
    readOnlyTools: ['project_list', 'project_tree', 'ui_state', 'workbench_state', 'settings_keys', 'settings_values'],
    tools: [
      fnTool('project_list', '列出已保存项目与当前活动项目。', {}),
      fnTool('project_tree', '列出当前项目指定目录的直接子项。', {
        path: { type: 'string' },
      }),
      fnTool('project_open_file', '在编辑区打开项目内指定文件。', {
        path: { type: 'string' },
      }, ['path']),
      fnTool('project_reveal', '在项目文件树中定位并选中指定文件或目录。', {
        path: { type: 'string' },
      }, ['path']),
      fnTool('ui_state', '读取当前页面、项目、标签、面板与弹窗的全局状态快照。', {}),
      fnTool('workbench_state', '读取指定工作台模块的实际状态与快照。', {
        module: { type: 'string', enum: ['ui', 'project', 'editor', 'markdown', 'translation', 'launch', 'remote', 'quick-launch', 'git', 'database', 'settings', 'ai', 'reader', 'study'] },
      }, ['module']),
      fnTool('settings_keys', '列出可查询/配置的设置键元数据。', {
        module: { type: 'string' },
      }),
      fnTool('settings_values', '按设置键读取配置值（敏感键只返回是否已配置）。', {
        keys: { type: 'array', items: { type: 'string' } },
      }, ['keys']),
    ],
  },
});

// 统一只读工具集合（可安全并发执行、且可用于 plan 模式）
const READ_ONLY_TOOL_NAMES = new Set([
  ...ASK_CORE_NAMES,
  'read_command_output',
  'activate_toolkit',
  'spawn_subagent',
  'submit_plan',
  // 兼容完整浏览器/项目/工作台只读工具名
  'browser_selection',
  'browser_frames',
  'browser_frame_read',
  'browser_dialogs',
  'browser_downloads',
  'ui_selection',
  'ui_dialogs',
  'translation_state',
  'quick_launch_state',
  'ai_session_state',
]);
for (const tk of Object.values(TOOLKIT_CATALOG)) {
  for (const name of (tk.readOnlyTools || [])) READ_ONLY_TOOL_NAMES.add(name);
}

// Plan 模式默认附带的轻量只读工作台状态工具
const PLAN_WORKBENCH_READ_TOOLS = [
  TOOLKIT_CATALOG.project.tools.find(t => t.function.name === 'ui_state'),
  TOOLKIT_CATALOG.project.tools.find(t => t.function.name === 'workbench_state'),
].filter(Boolean);

function sanitizeIdentifier(value) {
  return String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'server';
}

function normalizeMcpTool(tool, fallbackServerId) {
  if (!tool || typeof tool !== 'object') return null;
  if (tool.type === 'function' && tool.function?.name) {
    const rawName = String(tool.function.name);
    const name = rawName.startsWith('mcp__')
      ? rawName
      : 'mcp__' + sanitizeIdentifier(tool.serverId || fallbackServerId) + '__' + sanitizeIdentifier(rawName);
    return {
      type: 'function',
      function: {
        name,
        description: String(tool.function.description || ''),
        parameters: tool.function.parameters || { type: 'object', properties: {} },
      },
    };
  }
  const serverId = sanitizeIdentifier(tool.serverId || tool.server || fallbackServerId);
  const rawToolName = String(tool.originalName || tool.name || tool.toolName || '').trim();
  if (!rawToolName) return null;
  const fullName = rawToolName.startsWith('mcp__')
    ? rawToolName
    : 'mcp__' + serverId + '__' + rawToolName;
  return {
    type: 'function',
    function: {
      name: fullName,
      description: String(tool.description || ('MCP 工具 ' + serverId + '/' + rawToolName)),
      parameters: tool.inputSchema || tool.parameters || { type: 'object', properties: {} },
    },
  };
}

function parseMcpToolName(name) {
  const m = /^mcp__([^_](?:.*?[^_])?)__(.+)$/.exec(String(name || ''));
  if (!m) return null;
  return { serverId: m[1], toolName: m[2] };
}

function listToolkitDomains() {
  return Object.keys(TOOLKIT_CATALOG);
}

function getToolkit(domain) {
  const key = String(domain || '').trim().toLowerCase();
  return Object.hasOwn(TOOLKIT_CATALOG, key) ? TOOLKIT_CATALOG[key] : null;
}

function isReadOnlyTool(name) {
  return READ_ONLY_TOOL_NAMES.has(String(name || '').trim());
}

const TOOLKIT_DOMAINS = Object.freeze(
  Object.values(TOOLKIT_CATALOG).map(tk => Object.freeze({
    id: tk.domain,
    label: tk.label,
    description: tk.description,
    toolCount: Array.isArray(tk.tools) ? tk.tools.length : 0,
    readOnlyCount: Array.isArray(tk.readOnlyTools) ? tk.readOnlyTools.length : 0,
  }))
);

function normalizeToolkitPolicy(raw) {
  const out = {};
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const domain of Object.keys(TOOLKIT_CATALOG)) {
    const val = String(src[domain] || 'enabled').trim().toLowerCase();
    out[domain] = (val === 'disabled' || val === 'readonly') ? val : 'enabled';
  }
  return out;
}

function getToolsForSession({ mode = 'agent', activeToolkits = [], mcpTools = [], toolkitPolicy = null } = {}) {
  const normalizedMode = String(mode || 'agent').trim().toLowerCase();
  const policy = normalizeToolkitPolicy(toolkitPolicy);
  const active = new Set(
    (Array.isArray(activeToolkits) ? activeToolkits : [...(activeToolkits || [])])
      .map(d => String(d || '').trim().toLowerCase())
      .filter(Boolean)
  );

  const out = [];
  const seen = new Set();
  const push = tool => {
    const name = tool?.function?.name;
    if (!name || seen.has(name)) return;
    seen.add(name);
    out.push(tool);
  };

  if (normalizedMode === 'ask') {
    for (const tool of CORE_TOOLS) {
      if (ASK_CORE_NAMES.has(tool.function.name)) push(tool);
    }
    return out;
  }

  if (normalizedMode === 'plan') {
    for (const tool of CORE_TOOLS) {
      if (ASK_CORE_NAMES.has(tool.function.name) || PLAN_EXTRA_CORE_NAMES.has(tool.function.name)) {
        push(tool);
      }
    }
    push(PLAN_SUBMIT_TOOL);
    if (policy.project !== 'disabled') {
      for (const tool of PLAN_WORKBENCH_READ_TOOLS) push(tool);
    }
    for (const domain of active) {
      if (policy[domain] === 'disabled') continue;
      const tk = getToolkit(domain);
      if (!tk) continue;
      const ro = new Set(tk.readOnlyTools || []);
      for (const tool of tk.tools) {
        if (ro.has(tool.function.name)) push(tool);
      }
    }
    return out;
  }

  // agent 模式：全部核心工具 + 已激活 toolkit（受 domain 策略约束） + 已连接 MCP 工具
  for (const tool of CORE_TOOLS) push(tool);

  for (const domain of active) {
    const domPolicy = policy[domain] || 'enabled';
    if (domPolicy === 'disabled') continue;
    const tk = getToolkit(domain);
    if (!tk) continue;
    if (domPolicy === 'readonly') {
      const ro = new Set(tk.readOnlyTools || []);
      for (const tool of tk.tools) {
        if (ro.has(tool.function.name)) push(tool);
      }
    } else {
      for (const tool of tk.tools) push(tool);
    }
  }

  // 若传入 mcpTools 数组，挂载所有已连接 MCP 工具；也支持按 mcp:<serverId> 过滤或动态注入
  if (Array.isArray(mcpTools) && mcpTools.length) {
    const activatedMcpServers = new Set(
      [...active].filter(d => d.startsWith('mcp:')).map(d => d.slice(4).trim()).filter(Boolean)
    );
    for (const raw of mcpTools) {
      if (!raw) continue;
      // 若工具显式标记 lazy: true，则仅在对应 mcp:<serverId> 激活时挂载；默认已连接 MCP 直接挂载
      if (raw.lazy === true) {
        const sid = String(raw.serverId || raw.server || '').trim().toLowerCase();
        if (!activatedMcpServers.has(sid) && !active.has('mcp')) continue;
      }
      const normalized = normalizeMcpTool(raw);
      if (normalized) push(normalized);
    }
  }

  return out;
}

function buildToolkitSummaryPrompt(mcpServers = [], toolkitPolicy = null) {
  const policy = normalizeToolkitPolicy(toolkitPolicy);
  const lines = [
    '可用扩展工具包（需要时调用 `activate_toolkit({ domain })` 按需激活）：',
  ];
  for (const tk of Object.values(TOOLKIT_CATALOG)) {
    const domPolicy = policy[tk.domain] || 'enabled';
    if (domPolicy === 'disabled') continue;
    const ro = new Set(tk.readOnlyTools || []);
    const names = (domPolicy === 'readonly'
      ? tk.tools.filter(t => ro.has(t.function.name))
      : tk.tools
    ).map(t => t.function.name).join(', ');
    const tag = domPolicy === 'readonly' ? '（仅只读）' : '';
    lines.push(`- ${tk.domain}（${tk.label}${tag}）：${tk.description}［工具：${names}］`);
  }
  if (Array.isArray(mcpServers) && mcpServers.length) {
    lines.push('已配置的 MCP 扩展服务：');
    for (const srv of mcpServers) {
      if (!srv) continue;
      const id = String(srv.id || srv.name || '').trim();
      if (!id) continue;
      const count = Number.isInteger(srv.toolCount) ? `，${srv.toolCount} 个工具`
        : Array.isArray(srv.tools) ? `，${srv.tools.length} 个工具` : '';
      const status = srv.connected === false ? '未连接' : '已连接';
      const desc = srv.description ? ` — ${srv.description}` : '';
      lines.push(`- mcp:${id}（${status}${count}）${desc}`);
    }
  }
  return lines.join('\n');
}

module.exports = {
  CORE_TOOLS,
  CORE_TOOL_MAP,
  PLAN_SUBMIT_TOOL,
  TOOLKIT_CATALOG,
  TOOLKIT_DOMAINS,
  normalizeToolkitPolicy,
  getToolsForSession,
  isReadOnlyTool,
  buildToolkitSummaryPrompt,
  normalizeMcpTool,
  parseMcpToolName,
  listToolkitDomains,
  getToolkit,
};
