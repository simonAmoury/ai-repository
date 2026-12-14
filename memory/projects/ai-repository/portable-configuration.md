---
id: ai-repository/portable-configuration
scope: project
project: ai-repository
feature: portable-configuration
updated: 2026-12-14
tags: [codex, claude, kiro, agents, skills, git-hooks, spec-kit, doctor, migration]
code_anchors:
  - path: src/core/skill-installer.js
    symbol: installSkills
  - path: src/core/agent-user-config.js
    symbol: planUserConfig
  - path: src/core/user-rules.js
    symbol: planUserRules
  - path: src/core/client-profiles.js
    symbol: specKitInstructions
  - path: src/adapters/agent-adapter.js
    symbol: syncChanges
  - path: src/core/spec-kit.js
    symbol: planClientSpecKit
  - path: src/core/spec-kit.js
    symbol: templateParts
  - path: src/core/git-hooks.js
    symbol: syncChangedFiles
  - path: src/core/inline-rules.js
    symbol: projectRulesContent
  - path: src/core/codex-documents.js
    symbol: checkProjectDocuments
  - path: src/core/doctor.js
    symbol: doctor
  - path: personal/skills/deploy-to-vercel/resources/deploy-common.sh
    symbol: stage_project
---

## 核心业务逻辑

Codex、Claude Code、Kiro 可分端运行，也可通过 `all skills`、`all install`、`all mcp`、`doctor all` 一次处理。每端分别执行，某端失败仍处理其余端并返回非零。每端共享六个角色、十四个共享技能（含六个专业技能和主 Agent 协作技能）、九个 Spec Kit 工作流和记忆库。主 Agent 按客户端的实际工具指定同名角色，Codex 用 `spawn_agent`，Claude Code 用 `Agent`，Kiro 使用具名子 Agent。MCP 仅在显式执行同步命令时写入。手写项目规则在通用规则之前，详细 Java 与工具示例由 engineering-conventions 按主题加载。

## 核心代码设计

共享技能通过清单记录来源与副本摘要。Claude、Codex 优先链接，Kiro 使用实体副本。按目标卷的大小写规则匹配技能名。每个客户端先准备全部变更，清单写入失败时连同角色、用户约定、设置和技能一起回退。旧无摘要副本先保留备份。复制版 managing-memory 可从清单反查原仓库。

角色源为 `personal/agents/*.toml`，旧版 `personal/codex/agents` 中不同名的角色继续同步。检查 name、description 和 developer_instructions 后，Codex 写 TOML 托管区，Claude 写带 YAML 头的 Markdown，Kiro 写声明规则、技能与 MCP 来源的 JSON。清单按托管区或完整文件保存摘要，仅下架完全匹配的文件。用户目录按 CODEX_HOME、CLAUDE_CONFIG_DIR 和 KIRO_HOME 选择，AI_CONFIG_HOME 优先隔离三端。

同一用户入口的 Spec Kit、长期记忆和主 Agent 协作约定由 `planUserRules` 逐块合并，最终只写一次。Kiro 分文件处理。定向同步也检查标记是否独立完整，拒绝交叉、嵌套或空白源文件。删除源文件时移除对应托管区，保留手写正文、其他区块、已安装技能和提示词。旧版 Spec Kit 源仍在时继续使用它。

`personal/spec-kit.md` 按客户端渲染调用方式和恢复命令。Specify 只在临时目录运行，分别使用 codex、claude、kiro-cli 集成。Kiro 的同一份正文同时生成原生提示词与技能文件，保留缩进的多行描述。头部必须闭合、名称匹配、描述和正文非空。模板缺项时跳过整批生成。仅补齐缺项，保留同名目录和本地提示词。缺少 CLI 时其余项目继续安装，doctor 会报告错误。

注册时保护当前生效的 Git Hook。提交、切换、合并时按仓库归属和变更名称同步技能、角色、用户约定或 Claude 设置，跳过有未提交内容的项。已建立的技能链接仍会反映工作区内容。doctor 复用同步计划做只读对比。项目入口、生成的 Hook、白名单与 Git 排除一起更新，任一步写入失败时回退，实际权限依赖服务端。两个 Vercel 入口共用打包和预览轮询逻辑，各自保留服务地址。

## 踩过的坑 / 反复纠错点

Claude Code 在未确认跨目录导入时可能漏掉外部规范，项目以外或路径含空格的规则需内联，项目内部仍可用 `@` 引用。Kiro CLI 的 `agent upgrade --dry-run` 只说明 JSON 及通用格式情况，登录后再检查角色发现和字段。用户目录存在不等于本仓库已接入。即使是已托管的链接，也需要确认指向未变。上级文档占用字节额度，同级空的 AGENTS.override.md 也会遮挡 AGENTS.md。显式不信任项目时保留原始信任设置。部署打包时，两份忽略文件内的反选规则可能相互覆盖，需要独立计算，并核对仓库本地排除和上级目录的 Git 规则。预览 4xx、5xx 超时都应作为失败处理。

## 交叉验证提示

运行 `node --test tests` 并在干净副本重复三端安装。Node.js 18 在省略测试目录时也可能扫描本地 Python 环境里的第三方脚本。安装 Specify CLI 后运行 `node --test scripts/verify-clients.js` 核对三端输出、单项恢复和重复执行。`scripts/verify-codex.js` 检查真实提示词。`scripts/verify-codex-agents.js` 和 `scripts/verify-claude.js` 在隔离目录用本机模拟端点发出固定工具调用，检查六个真实子会话的角色指令、任务和完成结果，模型自行选角另验。Codex 的 `wait_agent` 可能只返回部分结果，需按 ID 等齐。Claude 在 Windows 上可能读取临时项目上级目录的配置，需用 `claudeMdExcludes` 排除。`scripts/verify-kiro.js` 用真实 CLI 检查格式。打包测试使用本地模拟响应。真实配置、数据库操作、网络发布与测试隔离。
