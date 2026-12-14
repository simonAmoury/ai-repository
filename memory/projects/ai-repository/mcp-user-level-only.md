---
id: ai-repository/mcp-user-level-only
scope: project
project: ai-repository
feature: mcp-user-level-only
updated: 2026-12-14
tags: [mcp, user-level, adapters, cli, claude, codex, kiro]
code_anchors:
  - path: src/core/mcp-config.js
    symbol: validateMcp
  - path: src/core/mcp-toml.js
    symbol: validateCodexServers
  - path: src/core/repository-config.js
    symbol: RepositoryConfig
  - path: src/core/user-mcp.js
    symbol: applyJsonMcpServers
  - path: src/core/user-mcp.js
    symbol: applyTomlMcpServers
  - path: src/adapters/agent-adapter.js
    symbol: syncUserMcpAt
  - path: src/core/cli-runner.js
    symbol: dispatchAgent
---

## 核心业务逻辑

MCP 统一为用户级，所有项目共用；`install` 不再生成任何项目级 MCP 文件。新增 `claude|codex|kiro mcp` 命令写入用户级配置：Claude `~/.claude.json` 根级 `mcpServers`，Codex `~/.codex/config.toml` 托管区，Kiro `~/.kiro/settings/mcp.json`。原 `claude mcp-sync`、`McpProjectRegistry`（`.ai-repository-local/mcp-projects.json`）与 `localStateDir` 参数已删除；`.gitignore` 中的 `.ai-repository-local/` 规则保留，防止残留文件误提交。

## 核心代码设计

`mcp init` 只补齐缺失的真实设置。个人模板提供 fastctx，公司模板提供 codegraph、mysql、mysql_qianyi。同步命令按需读取真实设置，校验结构、字段类型及占位符，支持 UTF-8 BOM。两层同名时公司优先。仅有一层时保留其他托管连接，两层齐全时按合并结果刷新 Codex 托管区。

Claude 与 Kiro 的 JSON 按名称合并，保留其他键和另加的连接。Codex 使用 TOML 解析器对比写入前后配置，保留手写同名连接及表外设置，纯排版差异跳过写入。写入前检查最终 TOML 的传输类型和字段类型，包含手写与保留的连接。命令传输不能混入 HTTP 请求头，URL 传输不能混入本地进程参数。缺少仓库 MCP 文件时，doctor 仍会只读核对已有 Codex 连接。用户 MCP、角色与用户约定共用 CODEX_HOME。脚本使用同目录临时文件和同步锁，发布前复核用户文件是否已被修改。

## 踩过的坑 / 反复纠错点

旧版回退到模板会误用占位符。字符串替换可能解释密码中的特殊字符。只靠正则识别服务表会漏掉引号与尾部注释。读取设置失败时避免把原始 JSON、TOML 或凭据片段写进错误消息。

`~/.claude.json` 还承载客户端状态。Git Hook、`skills` 与 `install` 都不写用户 MCP。旧项目级配置可能遮蔽用户级连接，检测到时提示并保留。JSON 合并不主动删除未声明的连接。

## 交叉验证提示

复核 `tests/mcp.test.js` 与 `tests/doctor.test.js`，覆盖真实配置缺失、两层覆盖、特殊字符、损坏文件、并发更新和隔离路径。用合成设置实跑三端，真实连接仅核对配置等价性。只读自检不证明服务可达或数据库授权正确。
