# 个人规范

公司同名配置优先。完整命令和接入策略见 [仓库说明](../README.md)。

| 位置 | 作用 |
|---|---|
| [agents](agents/) | frontend、backend、qa、product、ops、reviewer 六个角色的共享源文件，按三端原生格式生成 |
| [spec-kit.md](spec-kit.md) | 按客户端命令渲染的 Spec Kit 用户约定 |
| [claude/user-settings.json](claude/user-settings.json) | Claude 用户设置的托管键 |
| [mcp/settings.template.json](mcp/settings.template.json) | 个人 MCP 初始化模板，实际配置只留在本机 |
| [memory-sync.md](rules/steering/memory-sync.md) | 三端用户级长期记忆规则，随 skills 同步 |
| [agent-workflow.md](rules/steering/agent-workflow.md) | 用户级模式选择、角色调度和产物路径，随 skills 同步 |
| [development-orchestration](skills/development-orchestration/SKILL.md) | 主 Agent 按需协调多角色分工、Spec 续做和复测，沿用现有设计与任务清单 |
| [rules/steering](rules/steering/) | 常用规范与按需加载的参考指引 |
| [rules/hooks](rules/hooks/) | 使用 SQL 前后的行为约定和白名单模板 |
| [skills](skills/) | 三端共享技能 |
| [slidev](skills/slidev/SKILL.md) | 用 Markdown 制作汇报、技术分享及评审演示，支持网页、PDF 和 PPTX。技能随三端同步，Node 依赖按演示工程安装。 |

[个人技能](skills/) 包括六个专业角色的配套技能、主 Agent 协作和通用工具。公司技能 `write-online-sop` 一并安装。更新用户级内容用 `node scripts/ai-config.js all skills`。更新项目规则或清除旧项目中的协作规则副本时用 `node scripts/ai-config.js all install <项目目录>`。只接入一端时，将 `all` 换成 `codex`、`claude` 或 `kiro`。
