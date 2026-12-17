# KiraKira AI 智能体内部架构图解

> 基于 `tools/my_ide` 当前源码整理，聚焦内置智能体（`engine = 'standard'`）的内部状态机、工具路由、上下文治理、安全闭环与持久化机制。

---

## 一、全景架构与模块地图

```mermaid
flowchart TD
    UI["渲染层: ai-panel.js / settings.js"] -->|"IPC (preload.js)"| Main["主进程入口: main.js"]
    Main -->|"内置引擎"| Std["状态机与调度: standard-agent-runtime.js"]
    Main -->|"外部宿主"| Native["原生桥接: DSH / DSH CLI / Codex / Antigravity"]

    Std -->|"工具目录与门禁"| Router["分层工具路由: ai-tool-router.js"]
    Std -->|"流式对话与生图"| Svc["双协议传输层: ai-service.js"]
    Std -->|"65% 裁剪 + 78% 压缩"| Compact["上下文治理: ai-compaction.js"]
    Std -->|"快照与 JSONL 事件流"| Store["磁盘会话库: ai-standard-session-store.js"]

    Router -->|"17 核心工具"| Exec["本地执行池: executeToolBatch"]
    Router -->|"9 域 52 工具"| WB["工作台回传: dispatchStandardRendererTool"]
    Router -->|"MCP 工具"| MCP["MCP 客户端: ai-mcp-client.js"]

    Exec --> Ckpt["快照回滚: ai-checkpoint.js"]
    Exec --> Diag["语法诊断: ai-edit-diagnostics.js"]
    Exec --> Shell["持久化终端: ai-shell-jobs.js"]
    Exec --> Web["防 SSRF 检索: ai-web-tools.js"]
    Std --> Eco["Skills 与长期记忆: ai-skills-memory.js"]

    WB --> Auth["统一权限底座: ai-tool-authority.js"]
    Native --> Auth
```

| 层级 | 核心文件 | 关键职责 |
| --- | --- | --- |
| **核心运行时** | [standard-agent-runtime.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/standard-agent-runtime.js) | `runLoop` 7 步循环、并发读/串行写、`steer`/`queue`、`spawn_subagent`、事件发射 |
| **分层路由** | [ai-tool-router.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/ai-tool-router.js) | `CORE_TOOLS`（17）、`TOOLKIT_CATALOG`（9 域 52 工具）、`ask`/`plan`/`agent` 过滤 |
| **双协议传输** | [ai-service.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/ai-service.js) | OpenAI / Anthropic 转换、SSE 容错、400 参数降级、`429`/`503` 退避、`generateImage` |
| **上下文治理** | [ai-compaction.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/ai-compaction.js) | Token 估算、`sanitizeHistory`、65% 裁剪 `pruneOversizedToolResults`、78% 摘要压缩 |
| **快照与会话** | [ai-checkpoint.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/ai-checkpoint.js) / [ai-standard-session-store.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/ai-standard-session-store.js) | 首改原子字节快照 + SHA-256 校验回滚；按项目分片 `index.json` + `<id>.events.jsonl` |
| **执行与诊断** | [ai-shell-jobs.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/ai-shell-jobs.js) / [ai-edit-diagnostics.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/ai-edit-diagnostics.js) / [ai-web-tools.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/ai-web-tools.js) | 每会话持久化终端 + 脱敏 + 64KB 缓冲 + 进程树查杀；改后语法检查；SSRF 拦截 |
| **生态扩展** | [ai-mcp-client.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/ai-mcp-client.js) / [ai-skills-memory.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/ai-skills-memory.js) | Stdio JSON-RPC 2.0 / Streamable HTTP MCP 客户端；多源 `SKILL.md` 与记忆防泄漏 |
| **统一权限** | [ai-tool-authority.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/ai-tool-authority.js) / [ai-permission-store.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/ai-permission-store.js) / [ai-permission-bridge.js](file:///d:/document/code/my_project/tools/my_ide/src/main/ai/ai-permission-bridge.js) | `stableEffect` 副作用绑定、工作区权限策略、高危命令拦截、会话内跨轮记忆授权 |

---

## 二、状态机与 `runLoop` 主循环

### 1. 运行态生命周期

```mermaid
flowchart LR
    Start(["startRun 启动"]) --> Run["running (运行中)"]

    subgraph Active["活跃挂起 / 续跑态（任意状态均可 abortRun）"]
        direction TB
        Run <-->|"审批 / resolveApproval"| WaitApr["waiting_approval"]
        Run <-->|"提问 / answerQuestion"| WaitQ["waiting_question"]
        Run <-->|"达 maxRounds / continueRun"| MaxR["max_rounds (默认 30, 上限 500)"]
    end

    subgraph Terminal["终态"]
        direction TB
        Done["done (完成)"]
        Aborted["aborted (已中止)"]
        Err["error (异常)"]
    end

    Run -->|"无工具且队列空"| Done
    Run -->|"abortRun / AbortSignal"| Aborted
    Run -->|"运行时或上游异常"| Err
```

### 2. `runLoop` 7 步管线

```mermaid
flowchart TD
    S0["轮次起点: 检查 AbortSignal"] --> S1{"1. round >= maxRounds?"}
    S1 -->|"是"| Max["emit max_rounds_reached 并暂停"]
    S1 -->|"否"| S2["2. 排空 steers -> 注入 user 消息并 emit steer_applied + queue_update"]
    S2 --> S3["3. sanitizeHistory -> 65% 工具输出裁剪 -> 78% 自动摘要压缩"]
    S3 --> S4["4. round++ -> getToolsForSession 组装可用工具"]
    S4 --> S5["5. aiService.chatStream 流式吐出思考/正文/用量"]
    S5 --> S6{"6. toolCalls.length === 0?"}
    S6 -->|"steers 非空"| S0
    S6 -->|"queue 非空"| Next["startQueuedTurn 弹出队首开启新 turnId"] --> S0
    S6 -->|"皆空"| End["emit turn_complete -> finalizeRun(done)"]
    S6 -->|"有工具调用"| S7["7. executeToolBatch 并发读/串行写 -> 回写 tool 与 roundMedia"] --> S0
```

### 3. `run` 核心状态字段

| 字段 | 类型 | 职责 |
| --- | --- | --- |
| `sessionId` / `runId` / `turnId` | `string` | 会话键、单次运行键、轮次键（排队触发下一轮时重新生成 `turnId`） |
| `mode` | `'ask' \| 'plan' \| 'agent'` | 控制工具注入范围与写/命令门禁 |
| `messages` | `Array<object>` | 完整对话消息栈，`[0]` 固定为最新系统提示词 |
| `activeToolkits` | `Set<string>` | 通过 `activate_toolkit` 动态解锁的域（`domain` / `mcp:<id>`） |
| `steers` / `queue` | `Array<object>` | `steers` 在下一安全边界注入；`queue` 在本轮完成后顺次开启新 `turn` |
| `sessionApprovals` | `{ write, command, mcp, workbench }` | 存储在 `sessionApprovalsMap`，跨 `startRun` 保留的「本会话允许」状态 |
| `shellCwd` / `checkpointTurnCtx` | `string / object` | 终端记忆工作目录；首次修改文件时懒创建的磁盘快照上下文 |
| `eventBuffer` / `eventSeq` | `Array / number` | 内存事件环形缓冲（上限 800 条）与递增序号，支撑断线重连回放 |

---

## 三、三层工具路由与智能并发调度

```mermaid
flowchart TD
    Core["1. 核心层: 17 个 CORE_TOOLS (每轮常驻)"] --> Gate["getToolsForSession 模式与策略门禁"]
    WB["2. 扩展域: 9 大域 52 工具 (Prompt 列摘要)"] -->|"activate_toolkit"| Active["run.activeToolkits"]
    MCP["3. MCP 层: ai-mcp-client.js"] -->|"全挂载或 mcp:id 激活"| Active
    Active --> Gate
    Gate --> Batch["executeToolBatch 智能批调度"]
    Batch -->|"连续只读切片 (并发<=6)"| Parallel["runWithConcurrency 并发执行"]
    Batch -->|"写 / 命令 / 交互工具"| Serial["串行屏障执行"]
    Parallel --> Order["按原始 toolCalls 下标保序回写"]
    Serial --> Order
```

### 1. 模式权限矩阵

| 模式 | 核心工具（`CORE_TOOLS`） | 工作台扩展域 | 外部 MCP |
| --- | --- | --- | --- |
| **`ask`**（只读问答，子代理默认） | 仅 7 个只读：`read_file`、`glob_files`、`search_files`、`list_files`、`read_image`、`web_search`、`web_fetch` | 全禁 | 全禁 |
| **`plan`**（只读规划） | 7 个只读 + `todo_write`、`ask_user`、`spawn_subagent`、`activate_toolkit` + `submit_plan` | 默认注入 `ui_state` / `workbench_state`；其余域仅开放 `readOnlyTools` | 全禁 |
| **`agent`**（全能力执行） | 全部 17 个（含 `write_file`、`replace_edit`、`run_command`、`generate_image`） | 受 `toolkitPolicy`（`enabled` / `readonly` / `disabled`）约束按需注入 | 已连接 MCP 全量/按需挂载 |

### 2. 9 大工作台扩展域（`dispatchStandardRendererTool` 往返渲染层，超时 `45000 ms`）

| 域（`domain`） | 模块 | 工具数 | 典型能力 |
| --- | --- | :---: | --- |
| `browser` | 内置浏览器 | 9 | 状态、打开、读页面元素、B 站字幕、点击/填表/滚动、截图、标签管理 |
| `git` | Git 版本控制 | 2 | 只读状态/日志/Diff/冲突查看；暂存/提交/推拉/切分支/解冲突 |
| `database` | 数据库工作台 | 4 | 连接管理、表结构、只读/写入 SQL、异步结果读取 |
| `ssh` | 远程与 SSH | 6 | 终端列举/打开/读写、单行命令、SFTP 列目录与上传下载 |
| `launch` | 进程管理 | 6 | 服务状态、启停/重启、最近日志、PID/端口就绪诊断 |
| `study` | 学习工作台 | 5 | 视频进度/字幕、截帧、时间跳转、联动创建/打开笔记 |
| `reader` | 阅读与书架 | 6 | 书架/书签、分页读正文/目录、摘录/笔记/章节总结、翻页 |
| `editor` | 编辑器大纲 | 6 | 读标签/选区、切标签/保存/分屏、Markdown/JSON 大纲、预览模式 |
| `project` | 项目与全局 UI | 8 | 项目列表/文件树、定位打开文件、读 UI/模块状态、查配置项 |

---

## 四、运行中干预与协程挂起恢复

```mermaid
sequenceDiagram
    participant UI as ai-panel.js
    participant RT as standard-agent-runtime.js
    participant LLM as ai-service.js

    UI->>RT: enqueueMessage() 入队 [下一轮]
    RT-->>UI: queue_update(queue, steers)
    opt 点击队列项「插入」提前
        UI->>RT: promoteQueuedToSteer(itemId)
        RT-->>UI: steer_queued + queue_update
    end
    opt 挂起交互
        RT->>UI: question / approval_request (waitWithAbort 挂起)
        UI->>RT: answerQuestion() / resolveApproval()
    end
    LLM-->>RT: 当前工具批结束，回到 runLoop 顶部
    RT->>RT: 排空 steers 注入对话上下文
    RT-->>UI: steer_applied + queue_update(steers=[])
    LLM-->>RT: toolCalls 为空且 steers 为空
    RT-->>UI: turn_complete -> startQueuedTurn 消费 queue
```

| 通道 / 事件 | 触发时机 | 前端展示与行为 |
| --- | --- | --- |
| `ai:standard:queue` / `dequeue` | 提交或撤回 `[下一轮]` 消息 | 在 `#ai-input-queue` 渲染「下一轮」项 |
| `ai:standard:steer` / `steerQueued` / `removeSteer` | 底部「插入」、`Ctrl+Enter` 或队列项「插入」提前 | 在 `#ai-input-queue` 渲染「下一步」项，安全边界生效前可撤回 |
| `ai:standard:editQueue` | 点击任意待发项「编辑」 | 弹窗编辑文本并实时同步 `queue` / `steers` |
| `waitWithAbort(signal, setup)` | `ask_user` 或 `requestApproval` | 非阻塞挂起工具协程；`abortRun()` 触发时立即清理监听并抛出 `AbortError` |

---

## 五、提示词、双阈值压缩与双协议流式层

```mermaid
flowchart TD
    Prompt["assembleSystemPrompt (7 段组装)"] --> San["sanitizeHistory (剔除孤立 tool_call / tool_result)"]
    San --> Check65{"使用率 >= 65%?"}
    Check65 -->|"是"| Prune["pruneOversizedToolResults (保留尾 4 条, 早于 >6000 字截头尾)"]
    Check65 -->|"否"| Check78{"使用率 >= 78%?"}
    Prune --> Check78
    Check78 -->|"是"| Compact["compactMessages (对齐工具组 -> LLM 4 节摘要 / 规则兜底)"]
    Check78 -->|"否"| Svc["aiService.chatStream (OpenAI/Anthropic 双协议 + 降级与退避)"]
    Compact --> Svc
```

| 子系统 | 关键常量 / 函数 | 内部策略 |
| --- | --- | --- |
| **System Prompt** | `assembleSystemPrompt` | 按顺序拼接：核心准则 → 工作区与模式 → 项目规则 → Skills 索引（读时白名单放行 `SKILL.md`）→ 长期记忆（≤ `3000` 字）→ 工具包与 MCP 目录 → `systemPromptExtra` |
| **Token 估算** | `estimateTextTokens` | 优先使用网关实测 `promptTokens`；兜底估算按 CJK `× 0.78`、ASCII `÷ 3.8`、符号 `÷ 2.4`、图像 `1000` tokens |
| **摘要压缩** | `compactMessages` | 固定 4 节结构（当前目标 / 已修改文件 / 关键结论 / 待办）；LLM 不可用时降级 `buildFallbackSummary`；若保留区首条为 `user` 则自动插过渡 `assistant` |
| **双协议流式** | `ai-service.js` | `convertMessagesToAnthropic`（合并同角色、过滤无签名 `thinking`、`cache_control`）；400 剥离 `reasoning_effort`/`stream_options` 重试；`429`/`503`/空输出前 EOF 指数退避 |
| **生图隔离** | `generateImage` | 探测 `/v1/images/generations`、下载 URL 上限 `20 MB`、MIME 嗅探，产物标记 `attachToModel: false` 仅前端预览不回注非视觉模型 |

---

## 六、代码编辑闭环、持久化终端与安全护栏

```mermaid
flowchart LR
    Req["write_file / replace_edit"] --> Path["canonicalizePath realpath 防逃逸"]
    Path --> Line["TextFormat 编码与行尾保真"]
    Line --> Snap["ai-checkpoint.js 首改字节快照"]
    Snap --> Write["atomicWrite 写盘"]
    Write --> Diag["ai-edit-diagnostics.js (2s 语法检查回注)"]
```

| 安全护栏 | 核心机制 | 拦截范围 / 行为 |
| --- | --- | --- |
| **路径沙盒** | `resolveProjectPath` + `canonicalizePath` | 沿已有父目录逐级 `realpathSync`，仅允许项目根目录及显式 `extraAllowedRoots`（白名单根自动跳过 Checkpoint） |
| **回滚防冲突** | `ai-checkpoint.js` | 回滚前比对当前磁盘文件 SHA-256，防静默覆盖 AI 改动后的人工编辑；支持单文件与整轮回滚 |
| **持久化 Shell** | `ai-shell-jobs.js` | 前台默认 `persistent: true` 按 `sessionId` 复用终端（保留 `cd`/env）；`SENSITIVE_ENV_RE` 脱敏凭据；`65536` 字节环形缓冲；`killProcessTree` 清理 Windows 子进程树 |
| **复合高危命令** | `splitCompoundCommand` + `isDangerousCommand` | 拆解 `&&`/`\|\|`/`&`/`;`/`\|`/换行逐段判定，覆盖 `rm -rf`、格式化、清库、`git push --force`/`reset --hard`、清空文件等；即使 `auto` 模式也强制弹审批 |
| **网络 SSRF** | `ai-web-tools.js` | 禁止非 `http`/`https`、`.localhost`/`.local`/`metadata.google.internal` 及 DNS 解析后的私有/环回/CGNAT/链路本地/IPv6 ULA 地址 |
| **记忆防泄密** | `detectSensitiveSecret` | 写入项目长期记忆前扫描潜在 API Key / Token / 私钥片段并阻断落盘 |

---

## 七、只读子代理与磁盘事件流持久化

```mermaid
flowchart TD
    subgraph Sub["1. 只读子代理隔离 (spawn_subagent)"]
        Parent["主 Agent 派发 (role, task, focus_paths)"] --> Isolate["subRun: mode='ask', isSubagent=true"]
        Isolate --> Cap{"rounds >= 8?"}
        Cap -->|"否"| Loop["只读 7 工具独立循环 (用量并入父 totalUsage)"] --> Cap
        Cap -->|"是"| Summary["撤除工具表并强制输出摘要返回"]
    end

    subgraph Persist["2. 磁盘事件流持久化 (ai-standard-session-store.js)"]
        Emit["emit(ev)"] --> Mem["内存环形缓冲 (<=800 条)"]
        Emit --> Shard["项目分片 (~/.myide/ai-standard-sessions/<sha256>/)"]
        Shard --> Files["index.json (<=60) / <id>.json / <id>.events.jsonl (<=2MB)"]
        Files --> Replay["runEvents(sessionId, afterSeq) 断线重连增量回放"]
    end
```

| 组件 | 关键上限与约束 | 工程价值 |
| --- | --- | --- |
| **`spawn_subagent`** | 只读 7 工具、`MAX_SUBAGENT_ROUNDS = 8`、禁递归、`isSubagent` 沙盒 | 隔离大范围代码定位噪音，不污染主上下文，同时复用父取消信号与 Token 账本 |
| **`ai-standard-session-store.js`** | `MAX_SESSIONS_PER_PROJECT = 60`、`MAX_EVENTS_FILE_BYTES = 2 MB`、原子写 + `fsync` | 解决 `localStorage` 配额膨胀与重启/切工程断线问题，支持跨工作区会话列举与实时事件重放 |
