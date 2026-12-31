---
id: ai-repository/portable-configuration
scope: project
project: ai-repository
feature: portable-configuration
updated: 2026-12-31
tags: [codex, claude, kiro, agents, skills, git-hooks, spec-kit, doctor, migration]
code_anchors:
  - path: src/core/project-support.js
    symbol: installProjectSupportFiles
  - path: src/core/project-support.js
    symbol: checkArtifactIgnores
  - path: src/core/files.js
    symbol: publishFile
  - path: src/core/doctor.js
    symbol: checkWorkflowSkills
  - path: src/core/git-exclude.js
    symbol: addLocalIgnores
  - path: src/core/skill-installer.js
    symbol: installSkills
  - path: src/core/skill-installer.js
    symbol: belongsToRepository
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

Codex、Claude Code、Kiro 可分端运行，也可通过 `all skills`、`all install`、`all mcp`、`doctor all` 一次处理。每端分别执行，某端失败仍处理其余端并返回非零。每端共享六个角色、十五个共享技能（含六个专业技能和主 Agent 协作技能）、九个 Spec Kit 工作流和记忆库。主 Agent 按客户端的实际工具指定同名角色，Codex 用 `spawn_agent`，Claude Code 用 `Agent`，Kiro 使用具名子 Agent。MCP 仅在显式执行同步命令时写入。手写项目规则在通用规则之前，详细 Java 与工具示例由 engineering-conventions 按主题加载。

主工作流见 `personal/rules/steering/agent-workflow.md`。主 Agent 先核对授权阶段、可用材料、模式和角色限制，统一传递任务目录、验收项和必要上下文。只读分析不安装、初始化或改指针、任务和记忆。开发完成后由主 Agent 去重写回。正式 PRD 按 `personal/skills/product-management/references/deliverables.md` 在正文展示原型，无界面需求用流程图或状态图。用户仅要提纲或评审时不生成演示。把已跟踪的旧规格转成演示用普通任务临时目录，原工程除外。

## 核心代码设计

共享技能通过清单记录来源与副本摘要。Claude、Codex 优先链接，Kiro 使用实体副本。按目标卷的大小写规则匹配技能名。每个客户端先准备全部变更，清单写入失败时连同角色、用户约定、设置和技能一起回退。旧无摘要副本先保留备份。复制版 managing-memory 可从清单反查原仓库。

角色源为 `personal/agents/*.toml`，旧版 `personal/codex/agents` 中不同名的角色继续同步。检查 name、description 和 developer_instructions 后，Codex 写 TOML 托管区，Claude 写带 YAML 头的 Markdown，Kiro 写声明规则、技能与 MCP 来源的 JSON。清单按托管区或完整文件保存摘要，仅下架完全匹配的文件。用户目录按 CODEX_HOME、CLAUDE_CONFIG_DIR 和 KIRO_HOME 选择，AI_CONFIG_HOME 优先隔离三端。

Slidev 54.0.0 的官方技能在 personal/skills/slidev/SKILL.md，随三端 skills 分发。Windows 全局 CLI 与演示目录跨盘时遇到 Vite Invalid glob pattern，改用演示目录本地依赖并指定 Edge 后已验证构建、两页 PDF 和含中文文本的 pptx-editable。升级保留本地约定和许可。触发入口在 agent-workflow.md 的演示文稿交付段，多角色交接见 development-orchestration。仅安装技能不会更新主 Agent 的判断规则。用 scripts/verify-clients.js 核对三端分发，真实对话另按 tests/agent-workflow-scenarios.md 验收。

新 Spec 显式使用项目相对路径 `spec/spec-<需求短名>/`，并将同一路径写入 `.specify/feature.json` 的 `feature_directory`。Windows Specify CLI 1.4.9 实测清除环境变量后规划、任务和前置检查均能复用指针。环境变量会覆盖指针，规划前用 `-PathsOnly` 核对路径，旧需求保留原位。普通任务按 `.agent-artifacts/<日期-任务短名>/<角色>/` 归档，新 Spec 用需求下的 `.agent-artifacts/<角色>/`，再按 scripts、tmp、test、docs 分区。项目接入只追加作用于本项目的 Git 本地排除，已跟踪文件不受影响。复核 personal/spec-kit.md、personal/rules/steering/agent-workflow.md 与 tests/project.test.js。

同一用户入口的 Spec Kit、长期记忆和主 Agent 协作约定由 `planUserRules` 逐块合并，最终只写一次。Kiro 分文件处理。定向同步也检查标记是否独立完整，拒绝交叉、嵌套或空白源文件。删除源文件时移除对应托管区，保留手写正文、其他区块、已安装技能和提示词。旧版 Spec Kit 源仍在时继续使用它。

`personal/spec-kit.md` 按客户端渲染调用方式和恢复命令。Specify 只在临时目录运行，分别使用 codex、claude、kiro-cli 集成。Kiro 的同一份正文同时生成原生提示词与技能文件，保留缩进的多行描述。头部必须闭合、名称匹配、描述和正文非空。模板缺项时跳过整批生成。仅补齐缺项，保留同名目录和本地提示词。缺少 CLI 时其余项目继续安装，doctor 会报告错误。

注册时保护当前生效的 Git Hook。提交、切换、合并时按仓库归属和变更名称同步技能、角色、用户约定或 Claude 设置，跳过有未提交内容的项。已建立的技能链接仍会反映工作区内容。doctor 复用同步计划做只读对比。项目入口、生成的 Hook、白名单与 Git 排除一起更新，任一步写入失败时回退，实际权限依赖服务端。两个 Vercel 入口共用打包和预览轮询逻辑，各自保留服务地址。

接入用 `unusedDirectories` 仅为未占用、无 Git 跟踪记录的产物根目录追加整目录排除。已有业务测试时改按需求精确排除。doctor 根据当前主规则核对三个关键技能源目录，并检查具体路径示例和旧的整目录排除，保留手写内容。仅按现存目录枚举会漏掉整个丢失的 Slidev。三端验收还需核对入口、引用和实际技能树。

## 踩过的坑 / 反复纠错点

- Git 2.56.1.windows.1 遇到反选时，`check-ignore -v` 输出规则且可退出 0。对单个目标用 `-q` 判断，只有诊断历史整目录规则才用 `--no-index`。工作区删除而索引仍在的 `Spec/` 可能被小写路径漏掉，按 core.ignorecase 处理。测试覆盖已跟踪、仅索引、反选、旧排除和中文子目录。
- Windows 并行同步时替换角色清单和入口曾报 EPERM。真实共享读句柄可复现。仅对替换时的 EPERM、EBUSY 做有限重试，累计等待上限 2575 毫秒。重试前核对文件类型与原内容，变化即停止，不删除目标绕过占用。持续失败由 applyChanges 按批回退。回退还需比较刚发布的内容，恢复删除时独占创建，保留期间出现的手改。新建成功要在清理临时文件前计入回退清单。

Claude Code 在未确认跨目录导入时可能漏掉外部规范，项目以外或路径含空格的规则需内联，项目内部仍可用 `@` 引用。Kiro CLI 的 `agent upgrade --dry-run` 只说明 JSON 及通用格式情况，登录后再检查角色发现和字段。用户目录存在不等于本仓库已接入。即使是已托管的链接，也需要确认指向未变。上级文档占用字节额度，同级空的 AGENTS.override.md 也会遮挡 AGENTS.md。显式不信任项目时保留原始信任设置。部署打包时，两份忽略文件内的反选规则可能相互覆盖，需要独立计算，并核对仓库本地排除和上级目录的 Git 规则。预览 4xx、5xx 超时都应作为失败处理。

- 2026-12-31 本机 Node.js 24.24.0、Git 2.56.1.windows.1 交替运行三端 Git 钩子测试。首次用硬链接发布后，有 4/12 轮后续替换持续报 EPERM，独占复制组为 0/12。Windows 新建用 `COPYFILE_EXCL` 防止覆盖，其他平台保留硬链接。已有文件仍走同卷重命名。首次复制不保证进程中断时的完整性，不把相关性推断为特定软件占用。Git 提交成功不会传播 post-commit 的失败退出码，测试还需核对钩子标准错误。

- 默认 Codex 和桌面客户端有不同的 `CODEX_HOME`，但共用 `~/.agents/skills/`。只记最后一次目录时，另一端即使文件一致也会报告未登记。保留旧字段 `codexHome`，同仓库多目录才增加 `codexHomes`。读取时逐项检查，绝对路径无效时不接管，跨仓库不继承。缺仓库根的旧清单仅在所有技能都指向同一仓库且有明确目录登记时沿用。Hook 只处理当前显式接入的目录。需要在最后一次安装完成后分别切换到两个目录做只读自检，交替安装后立即检查各自目录会漏掉问题。

## 交叉验证提示

2026-12-31 最终合并验收 145/145，含仓库回归、三端客户端脚本和一项临时 Windows 共享读句柄测试。修复后单独重复 Git 提交、切换分支、合并和部分暂存场景 12/12。默认与桌面 Codex 环境在最后一次同步后各跑 `doctor all .`，均为 0 错误、0 提示。Codex 与 Claude 使用本地模拟端点验证角色加载与委派，Kiro 只做 CLI 通用格式检查，未验证登录会话中的实际选择。

本机 Node.js 24.24.0 用 `node --test "tests/*.test.js"`，直接传 `tests` 目录会报模块缺失。Node.js 18 在省略测试目录时也可能扫描本地 Python 环境里的第三方脚本。安装 Specify CLI 后运行 `node --test scripts/verify-clients.js` 核对三端输出、单项恢复和重复执行。Windows 另用真实 PowerShell 模板交替验证新旧规格指针和环境覆盖，核对项目快照不变。`scripts/verify-codex.js` 检查真实提示词。`scripts/verify-codex-agents.js` 和 `scripts/verify-claude.js` 在隔离目录用本机模拟端点发出固定工具调用，检查六个真实子会话的角色指令、任务和完成结果，模型自行选角另验。Codex 的 `wait_agent` 可能只返回部分结果，需按 ID 等齐。Claude 在 Windows 上可能读取临时项目上级目录的配置，需用 `claudeMdExcludes` 排除。`scripts/verify-kiro.js` 用真实 CLI 检查格式。打包测试使用本地模拟响应。真实配置、数据库操作、网络发布与测试隔离。
