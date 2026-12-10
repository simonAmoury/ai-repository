# AI Repository

公司级与个人级 AI 配置的单一事实来源，通过统一核心转换为 Claude Code、Codex 或 Kiro 所需格式。

## 分层与优先级

```text
项目级 > 公司级（company/） > 个人级（personal/）
```

- `company/`：公司规则、MCP、Skills，优先级高于个人配置。
- `personal/`：个人规则、MCP、Skills 和 Codex 角色提示词。
- 同名 MCP Server 和 Skill 由公司级覆盖个人级。
- 当前适配 Claude Code、Codex 与 Kiro。

## 目录结构

```text
ai-repository/
├── .githooks/                    # Skill 变化后的用户级自动同步 Hook
├── company/
│   ├── mcp/
│   ├── rules/
│   └── skills/
├── personal/
│   ├── codex/                 # 用户级角色提示词和 Spec Kit 约定
│   ├── mcp/
│   ├── rules/
│   └── skills/
├── src/
│   ├── core/                 # 统一加载、合并、转换和文件处理
│   └── adapters/             # Claude/Codex/Kiro 策略适配器
├── scripts/
│   └── ai-config.js          # 唯一入口
└── tests/
```

## 新机器首次配置

Git 不会随仓库自动启用已提交的 `.githooks`。因此，每次在新机器首次克隆 `ai-repository` 后，需要完成一次用户级 Skill 安装和 Hook 注册：

```powershell
git clone git@github.com:simonAmoury/ai-repository.git D:\hub\ai-repository
cd D:\hub\ai-repository

# 创建本机公司级 MCP 真实配置，并填写主机、用户名、密码等真实值
Copy-Item company\mcp\settings.template.json company\mcp\settings.json
# 编辑 company\mcp\settings.json 后，再写入用户级 MCP

# 按实际使用的 Agent 安装用户级 Skills、settings 和 MCP；不使用的 Agent 可以跳过
node scripts\ai-config.js claude skills
node scripts\ai-config.js claude mcp
node scripts\ai-config.js codex skills   # 同时恢复五个用户级角色和 Spec Kit 使用约定
node scripts\ai-config.js codex mcp
node scripts\ai-config.js kiro skills
node scripts\ai-config.js kiro mcp

# 为当前 ai-repository 启用 Skill 自动同步 Hook
node scripts\ai-config.js hooks install

# 初始化跨会话长期记忆库骨架（幂等，不覆盖已有内容）
node scripts\ai-config.js memory init
```

`hooks install` 会把 `core.hooksPath=.githooks` 写入当前仓库的本地 `.git/config`。该配置不会提交到远端，所以每台新机器、每份新克隆都需要执行一次；同一份仓库无需重复执行。

使用 Spec Kit 的新机器还需恢复官方 CLI 和九个用户级技能，见下文「恢复 Spec Kit 用户级技能」。

## 手动接入

Claude/Codex 项目接入均为手动执行，不注册 Agent 会话 Hook，也不会自动拉取仓库。用户级 Skill 的 Git 变更自动同步见后文。

```bash
# Claude：用户级安装 Skills 和 settings
node scripts/ai-config.js claude skills

# Claude：接入项目
node scripts/ai-config.js claude install /path/to/project

# Codex：安装用户级 Skills、五个角色和 Spec Kit 约定
node scripts/ai-config.js codex skills

# Codex：接入项目
node scripts/ai-config.js codex install /path/to/project

# Kiro：用户级安装 Skills
node scripts/ai-config.js kiro skills

# Kiro：接入项目
node scripts/ai-config.js kiro install /path/to/project
```

不传项目目录时可显式使用当前目录：

```bash
node /path/to/ai-repository/scripts/ai-config.js codex install .
```

### Windows 使用示例

假设配置仓库位于 `D:\hub\ai-repository`，需要接入的项目位于 `D:\hub\awswaf`，可在 PowerShell 中执行：

```powershell
# 用户级安装 Claude Skills：写入当前用户的 ~/.claude/skills，通常每台机器只需执行一次
node D:\hub\ai-repository\scripts\ai-config.js claude skills

# 用户级安装 Codex Skills：写入当前用户的 ~/.agents/skills，通常每台机器只需执行一次
node D:\hub\ai-repository\scripts\ai-config.js codex skills

# 将 Claude 项目配置接入 D:\hub\awswaf
node D:\hub\ai-repository\scripts\ai-config.js claude install D:\hub\awswaf

# 将 Codex 项目配置接入 D:\hub\awswaf
node D:\hub\ai-repository\scripts\ai-config.js codex install D:\hub\awswaf

# 用户级安装 Kiro Skills：写入当前用户的 ~/.kiro/skills，通常每台机器只需执行一次
node D:\hub\ai-repository\scripts\ai-config.js kiro skills

# 将 Kiro 项目配置接入 D:\hub\awswaf
node D:\hub\ai-repository\scripts\ai-config.js kiro install D:\hub\awswaf
```

如果只使用 Codex，只需执行 `codex skills` 和 `codex install` 两条命令。`skills` 是用户级安装，不会写入 `D:\hub\awswaf`；`install` 才会在目标项目中生成或更新 Agent 配置。

## Skill 更新自动同步

首次完成用户级 Skill 安装后，在 `ai-repository` 根目录执行一次：

```powershell
node scripts\ai-config.js hooks install
```

该命令为当前仓库设置 `core.hooksPath=.githooks`。注册后，以下 Git 操作如果修改了 `company/skills/` 或 `personal/skills/`，会自动刷新用户级 Skills：

- `git pull` / `git merge`；
- 切换分支；
- 本地提交 Skill 变更。

同步规则：

- 已安装 `~/.claude/skills` 时同步 Claude；
- 已安装 `~/.agents/skills` 时同步 Codex；
- 已安装 `~/.kiro/skills` 时同步 Kiro；
- 未使用过的 Agent 不会被自动安装；
- 软链接 Skill 会重建链接；复制回退的 Skill 通过受管清单安全更新；
- 仅普通代码或文档变化时不会触发 Skill 同步；
- 自动同步失败只输出警告，不会阻断 Git 操作。

如果仓库已经配置了其他 `core.hooksPath`，安装命令会停止并提示冲突，不会覆盖已有 Hook。

## Claude 策略

### Skills

Claude Skills 安装到用户级 `~/.claude/skills/`：

- 优先创建指向本仓库 Skill 目录的链接；
- 链接失败时回退为复制；
- 已存在且不是链接的同名目录会保留，不覆盖。

Skills 不使用 `@import`，也不安装到项目 `.claude/skills/`。

### 项目生成物

| 文件 | 作用 |
|---|---|
| `CLAUDE.md` | 项目规则入口；托管区通过 `@import` 动态引用本仓库 steering |
| `.claude/hooks-rules.md` | `.rule.json` 转换后的文本规则 |
| `sql-guard.json` | SQL 白名单模板，已存在时不覆盖 |

## Codex 策略

### Skills

Codex Skills 安装到用户级 `~/.agents/skills/`，链接及覆盖策略与 Claude 一致。

### 五个工作角色的提示词

每个角色文件的 `developer_instructions` 都是一份可独立复制的中文提示词。在 Codex 中可直接按角色名分派任务。下表给出工作示例及编写时参考的公开原文。

| 角色与完整提示词 | 可直接使用的任务示例 | 参考来源 |
|---|---|---|
| [前端开发 frontend](personal/codex/agents/frontend.toml) | 用 frontend 修改订单筛选页。沿用现有组件，验证快速切换条件和接口失败后的页面反馈。 | [Awesome Copilot · Vue](https://github.com/github/awesome-copilot/blob/main/instructions/vue.instructions.md)、[Vercel · Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/blob/main/command.md) |
| [后端开发 backend](personal/codex/agents/backend.toml) | 用 backend 修复订单回调的重复入账。沿调用链找出写入点，用同一业务键回调两次，核对实际入账次数。 | [Awesome Copilot · Spring Boot](https://github.com/github/awesome-copilot/blob/main/instructions/springboot.instructions.md) |
| [测试 qa](personal/codex/agents/qa.toml) | 用 qa 验收订单状态变更。给出预期和实际结果，并标明哪些来自浏览器、模拟接口或真实联调。 | [Awesome Copilot · QA](https://github.com/github/awesome-copilot/blob/main/agents/qa-subagent.agent.md)、[Playwright · Best Practices](https://playwright.dev/docs/best-practices) |
| [产品 product](personal/codex/agents/product.toml) | 用 product 梳理订单撤销需求。给出允许撤销的状态、两个验收样例，以及需要业务确认的冲突口径。 | [Awesome Copilot · PRD](https://github.com/github/awesome-copilot/blob/main/agents/prd.agent.md)、[GitHub Spec Kit · 需求模板](https://github.com/github/spec-kit/blob/main/templates/spec-template.md) |
| [运维 ops](personal/codex/agents/ops.toml) | 用 ops 为包含 Apollo 配置和 DDL 的版本编写上线 SOP。写清依赖顺序、自检、停止发布的条件及数据恢复范围。 | [Awesome Copilot · DevOps](https://awesome-copilot.github.com/instruction/devops-core-principles/)、[Google SRE · 灰度发布](https://sre.google/workbook/canarying-releases/)、[Google SRE · 故障处置](https://sre.google/workbook/incident-response/) |

这些提示词按当前项目调整。CPS、CRM 和 KOC 前端均使用 Vue 3 和 Element Plus，但版本与脚本各异，前端角色以目标项目的清单为准。后端角色沿用实际 Mapper、事务边界和构建方式。QA 保留 gmee-scm 主测试库与 Qianyi 测试库的只读核对约定。产品按项目要求回查业务口径，运维沿用已有的上线 SOP 模板。

### 换机恢复工作角色与 Spec Kit 约定

在仓库根目录执行 `node scripts/ai-config.js codex skills`，然后新开 Codex 会话。脚本将 `personal/codex/agents/*.toml` 安装到 `~/.codex/agents/`，并将 [Spec Kit 约定](personal/codex/spec-kit.md) 合入 `~/.codex/AGENTS.md`。设置了 `CODEX_HOME` 时使用该目录。修改提示词后重跑同一命令即可同步。

首次安装会接管正文与源文件一致的旧角色和旧 Spec Kit 章节。已有同名自定义内容时，脚本保留原文并提示路径。后续同步更新各自的托管区。需要数据库验证时，由当前会话提供对应的 MCP 连接。

### 恢复 Spec Kit 用户级技能

本配置使用 GitHub Spec Kit 1.4.9。Windows 新机准备好 `uv` 后，执行以下命令安装 CLI，再重开 PowerShell 使 `specify` 进入 PATH。[官方发行包](https://pypi.org/project/specify-cli/1.4.9/)

```powershell
uv tool install --python 3.12 'specify-cli==1.4.9'
uv tool update-shell
```

在临时目录生成该版本的 Codex 技能，将完整技能目录复制到用户级位置。下面的命令保留已有的同名技能。

```powershell
$templateDir = Join-Path ([IO.Path]::GetTempPath()) ('speckit-codex-' + [guid]::NewGuid())
specify init $templateDir --integration codex --script ps --non-interactive --ignore-agent-tools
if ($LASTEXITCODE -ne 0) { throw 'Spec Kit 模板生成失败' }

$skillsDir = Join-Path $env:USERPROFILE '.agents\skills'
New-Item -ItemType Directory -Force -Path $skillsDir | Out-Null
$skills = @(Get-ChildItem -LiteralPath (Join-Path $templateDir '.agents\skills') -Directory -Filter 'speckit-*')
if ($skills.Count -ne 9) { throw '请核对 Spec Kit 版本和生成的技能目录' }
foreach ($skill in $skills) {
    $target = Join-Path $skillsDir $skill.Name
    if (Test-Path -LiteralPath $target) { Write-Output "保留现有技能 $target"; continue }
    Copy-Item -LiteralPath $skill.FullName -Destination $target -Recurse -ErrorAction Stop
}
```

日常使用时从目标项目根目录运行 `$speckit-*`。首次在缺少 `.specify` 的项目执行功能工作流时，使用 `specify init --here --integration none --script ps --non-interactive --force`。已有项目复用原配置、模板和脚本。一般咨询直接答复。用户要求由 CLI 分派 Agent 工作流时，使用项目级 Codex 集成。

### 项目生成物

| 文件 | 作用 |
|---|---|
| `AGENTS.md` | 写入完整公司/个人规则；只更新 ai-repository 托管区 |
| `sql-guard.json` | SQL 白名单模板，已存在时不覆盖 |

Codex 不支持本仓库使用的 Claude `@import` 接线方式，因此规则源变更后需要重新执行一次 `codex install`。Skill 使用目录链接时无需重装。

## Kiro 策略

### Skills

Kiro Skills 安装到用户级 `~/.kiro/skills/`，链接及覆盖策略与 Claude 一致。

### 项目生成物

| 文件 | 作用 |
|---|---|
| `.kiro/steering/ai-repository.md` | 写入完整公司/个人规则与 Hook 规则；只更新 ai-repository 托管区 |
| `sql-guard.json` | SQL 白名单模板，已存在时不覆盖 |

Kiro steering 的 `#[[file:...]]` 只能引用工作区内文件，无法指向本仓库，因此与 Codex 一样内联完整规则，规则源变更后需要重新执行一次 `kiro install`。Skill 使用目录链接时无需重装。

`.kiro/steering/` 是多文件目录，项目自有规则放在同目录其他 `.md` 中即可，脚本只维护 `ai-repository.md` 的托管区。

## MCP 与凭据

- 新机器首次使用时，先复制公司级模板：

  ```powershell
  Copy-Item company\mcp\settings.template.json company\mcp\settings.json
  ```

- 打开 `company/mcp/settings.json`，将 `<your-host>`、`<your-user>`、`<your-password>` 等占位符替换为本机真实配置，然后执行对应 Agent 的 `mcp` 命令。
- `company/mcp/settings.json` 已被 Git 忽略，只保存在本机；远端只保留脱敏的 `settings.template.json`。
- 每层优先读取被 Git 忽略的 `mcp/settings.json`，缺失时读取 `settings.template.json`。
- 先加载个人 MCP，再以公司同名 Server 覆盖。
- MCP 统一为用户级，所有项目共用；`install` 不再生成任何项目级 MCP 文件。
- `sql-guard.json` 会加入目标项目的 `.git/info/exclude`，不会修改项目 `.gitignore`。
- 不要把真实凭据提交到仓库。

### 用户级 MCP

```powershell
node scripts\ai-config.js claude mcp   # 写入 ~/.claude.json 根级 mcpServers
node scripts\ai-config.js codex mcp    # 写入 ~/.codex/config.toml 的 MCP 托管区
node scripts\ai-config.js kiro mcp     # 写入 ~/.kiro/settings/mcp.json
```

- 更新 `mcp/settings.json` 后重跑对应命令，再重启 Agent 生效。
- Claude/Kiro 的 JSON 按 Server 名称合并：只覆盖仓库声明的同名 Server，本机自加的 Server 和其他键（如 `~/.claude.json` 中的项目状态）原样保留。
- Codex 只替换 `# ai-repository:mcp:begin/end` 托管区；托管区外已手写的同名 Server 优先保留并跳过。
- 从仓库删除的 Server 不会自动从 Claude/Kiro 的用户级 JSON 移除，需要手动清理。
- 文件格式损坏时中止并报错，不覆盖原文件。
- 旧版本生成的项目级 MCP（`.mcp.json`、`.codex/config.toml` 托管区、`.kiro/settings/mcp.json`）不会自动删除；`install` 检测到时会提示。项目级同名 Server 会覆盖用户级，确认不再需要后请手动清理。

### Claude 用户级 settings 托管

`node scripts/ai-config.js claude skills` 除了安装 Skills，还会合并 `~/.claude/settings.json`，托管以下配置项：

- **托管键（可进版本库）**：`env.ENABLE_TOOL_SEARCH`、`env.ANTHROPIC_BASE_URL`（去密钥化的 base URL）
- **本机保留键（不覆盖）**：`env.ANTHROPIC_AUTH_TOKEN`、`hooks`、`model`、`env` 中其他自定义键

合并规则：

- 公司级配置覆盖个人级（`company/claude/user-settings.json` > `personal/claude/user-settings.json`）。
- 现有 `~/.claude/settings.json` 中的托管键会被仓库值覆盖；本机保留键原样保留。
- 文件不存在时新建；格式损坏时中止并报错，不覆盖原文件。
- 当前仓库已托管 `ENABLE_TOOL_SEARCH: "true"`（在非第一方 `ANTHROPIC_BASE_URL` 环境下强制开启 tool search，需代理支持 `tool_reference`）。

## 长期记忆

跨会话、跨工具（Claude / Codex / Kiro 共用）的长期记忆存放在仓库根的 `memory/` 目录，与规则、Skill 一样是单一事实来源，但由 Agent 直接按绝对路径读写，不经适配器分发。

```text
memory/
├── global/lessons.md              # 全局级：跨项目通用错误 / 反复纠错点（纳入版本库）
└── projects/<项目名>/<需求>.md      # 业务需求级：核心逻辑/设计/该需求特有的坑（纳入版本库）
```

- 版本控制：`global/` 与 `projects/` 均提交并随 `git pull` 跨机器同步。项目记忆里不得写入密钥、凭据、大段代码原文。
- 命令：`memory init` 幂等创建骨架，`memory status` 打印记忆库根目录与统计（供 Agent 定位）。
- 行为约定：由个人规则 `memory-sync.md`（何时读写）与 `managing-memory` Skill（格式与流程）共同约束。开发前先查记忆并与最新代码交叉验证，任务完成即沉淀。

## 测试

```bash
node --test tests/ai-config.test.js
```

测试覆盖 Claude 兼容生成物、三种用户级 Skill 目录、Codex 与 Kiro 生成物、幂等更新、手写规则保留和用户级 MCP 合并保护。
