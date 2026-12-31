# AI Repository

Codex、Claude Code 和 Kiro 共用主 Agent 协作规则、六个专业角色、按需加载的技能、九个 Spec Kit 工作流、项目规则、长期记忆和 MCP 配置。角色和规则各维护一份，按客户端格式分发。项目手写规则优先于公司规则，公司规则优先于个人规则。同名技能和 MCP Server 以公司层为准。

## 新机器快速接入

需要 Node.js 18.19 或更新版本和 Git。命令从 ai-repository 根目录执行，入口为 [scripts/ai-config.js](scripts/ai-config.js)，无需运行 npm install。Windows 下使用 Spec Kit 时，先准备 uv 和 [Specify CLI 1.4.9](https://pypi.org/project/specify-cli/1.4.9/)。

```powershell
git clone https://github.com/simonAmoury/ai-repository.git D:\hub\ai-repository
Set-Location D:\hub\ai-repository
uv tool install --python 3.12 'specify-cli==1.4.9'
uv tool update-shell
```

重开 PowerShell，确认 `specify` 已进入 PATH。已有 CLI 和仓库时直接执行下面的接入命令。把示例项目目录替换为目标项目的实际绝对路径。

```powershell
Set-Location D:\hub\ai-repository
node scripts/ai-config.js all skills
node scripts/ai-config.js hooks install
node scripts/ai-config.js memory init
node scripts/ai-config.js all install D:\hub\awswaf
node scripts/ai-config.js doctor all D:\hub\awswaf
```

只用一端时，将 `all` 换成 `codex`、`claude` 或 `kiro`。`all` 会为三端都写入配置，包括尚未安装的客户端。各端分别提交变更，一端失败时继续处理其余两端，最后返回非零退出码，可单独重试失败端。`install` 省略目录时使用当前目录。接入不会自动拉取仓库、安装客户端或同步 MCP 凭据。更新后新开对应客户端会话。

## 命令与写入范围

| 命令 | 效果 |
|---|---|
| `<agent> skills` | 安装或刷新共享技能、主 Agent 协作规则、长期记忆规则、专业角色与 Spec Kit，Claude 另合并用户设置 |
| `<agent> install [项目目录]` | 更新项目入口的托管区，补齐 SQL 白名单模板并检查现有配置 |
| `mcp init` | 用脱敏模板初始化尚不存在的本机配置文件 |
| `<agent> mcp` | 读取真实配置，显式同步到指定客户端的用户级 MCP |
| `hooks install` | 为这份克隆登记本地 Git Hook |
| `memory init`、`memory status` | 补齐记忆库骨架或只读查看统计 |
| `doctor [<agent>] [项目目录]` | 只读检查用户级配置及可选项目，不启动 MCP 或查询数据库 |
| `--help` | 查看完整命令列表 |

`<agent>` 可取 `all`、`codex`、`claude` 或 `kiro`。`doctor` 默认检查已登记的客户端，未发现登记时检查全部三端。`doctor all` 和 `all doctor` 始终检查三端。缺失安装、格式损坏、项目规则过期等错误返回非零退出码。用户级规则引用了 `managing-memory`、`development-orchestration` 或 `slidev`，但仓库缺少相应技能目录时，也会报错。可选组件缺失、手写冲突和未配置白名单会单独列为提示。结果只反映本地文件与可执行文件位置，无法证明账号授权或远端服务可用。

| 客户端 | 用户技能 | 项目规则 | 用户级 MCP |
|---|---|---|---|
| Codex | `~/.agents/skills/` | `AGENTS.md` | `~/.codex/config.toml` |
| Claude | `~/.claude/skills/` | `CLAUDE.md`、`.claude/hooks-rules.md` | `~/.claude.json` |
| Kiro | `~/.kiro/skills/` | `.kiro/steering/ai-repository.md` | `~/.kiro/settings/mcp.json` |

可按实际客户端选择自定义用户目录。测试时设置 `AI_CONFIG_HOME` 会统一隔离三端的用户文件并忽略以下三个变量。项目目录及仓库内的真实配置仍按原路径读取。

- `CODEX_HOME` 决定 Codex 角色、用户约定和 MCP 的位置。共享技能仍在 `~/.agents/skills/`。默认目录与桌面客户端目录共存时，分别在对应环境执行一次 `codex skills`。同一仓库会保留两处登记。同步与 Git Hook 仅写当前环境的角色和约定，不向其他目录复制配置或凭据。切换源仓库后重新登记。旧清单缺少目录登记时需在对应环境显式运行 `codex skills`，仓库根或目录字段为相对路径时会报错并保留原文件。
- 在关联工作区运行 `doctor` 时，若客户端登记在同一仓库的主工作区，会按当前分支逐项比对技能来源和内容，并提示实际登记位置。其他克隆的登记和内容不一致的技能仍会报错。诊断不会迁移安装，也不改变 Git Hook 的同步来源。
- [`CLAUDE_CONFIG_DIR`](https://code.claude.com/docs/en/settings) 同时重定向 Claude 的技能、角色、用户设置、约定和 `.claude.json`。
- [`KIRO_HOME`](https://kiro.dev/docs/cli/reference/settings/) 在 Kiro CLI v3 指定全局配置的绝对路径。相对路径、卷根、用户主目录及其上级会回到 `~/.kiro`。

## 三端共用的专业角色与 Spec Kit

[角色源文件](personal/agents/) 中的 `developer_instructions` 可独立复制，也可在会话中按名称选择。日常任务直接使用对应角色即可。涉及多个阶段时，产品给出验收样例，开发对齐契约，QA 提供验证证据，reviewer 复核变更，运维核对发布和恢复条件。按需选择环节。

| 角色与完整提示词 | 可直接使用的任务示例 | 参考来源 |
|---|---|---|
| [前端开发 frontend](personal/agents/frontend.toml) | 用 frontend 修改订单筛选页。沿用现有组件，验证快速切换条件和接口失败后的页面反馈。 | [Awesome Copilot · Vue](https://github.com/github/awesome-copilot/blob/main/instructions/vue.instructions.md)、[Vercel · Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/blob/main/command.md) |
| [后端开发 backend](personal/agents/backend.toml) | 用 backend 修复订单回调的重复入账。沿调用链找出写入点，用同一业务键回调两次，核对实际入账次数。 | [Awesome Copilot · Spring Boot](https://github.com/github/awesome-copilot/blob/main/instructions/springboot.instructions.md) |
| [测试 qa](personal/agents/qa.toml) | 用 qa 验收订单状态变更。给出预期和实际结果，并标明哪些来自浏览器、模拟接口或真实联调。 | [Awesome Copilot · QA](https://github.com/github/awesome-copilot/blob/main/agents/qa-subagent.agent.md)、[Playwright · Best Practices](https://playwright.dev/docs/best-practices) |
| [产品 product](personal/agents/product.toml) | 用 product 梳理订单撤销需求。给出允许撤销的状态、两个验收样例，以及需要业务确认的冲突口径。 | [Awesome Copilot · PRD](https://github.com/github/awesome-copilot/blob/main/agents/prd.agent.md)、[GitHub Spec Kit · 需求模板](https://github.com/github/spec-kit/blob/main/templates/spec-template.md) |
| [运维 ops](personal/agents/ops.toml) | 用 ops 为包含 Apollo 配置和 DDL 的版本编写上线 SOP。写清依赖顺序、自检、停止发布的条件及数据恢复范围。 | [Awesome Copilot · DevOps](https://awesome-copilot.github.com/instruction/devops-core-principles/)、[Google SRE · 灰度发布](https://sre.google/workbook/canarying-releases/)、[Google SRE · 故障处置](https://sre.google/workbook/incident-response/) |
| [独立审查 reviewer](personal/agents/reviewer.toml) | 用 reviewer 检查本次换机配置的旧版兼容性，按影响排序并提供可复现证据。 | 本仓库的配置升级与回归实践 |

前端按目标项目的框架版本和锁文件工作，后端按实际 Mapper、构建工具与事务边界验证。QA 保留 gmee-scm 主测试库与 Qianyi 测试库的只读核对约定。

`all skills` 从 [personal/agents/](personal/agents/) 读取统一的 TOML 源文件，检查名称、描述和指令，再生成各端原生角色。用户级 [Spec Kit 约定](personal/spec-kit.md) 会使用对应客户端的命令。

| 客户端 | 角色文件 | 用户约定 | 以规划为例 |
|---|---|---|---|
| Codex | `~/.codex/agents/qa.toml` | `~/.codex/AGENTS.md` | `$speckit-plan` |
| [Claude Code](https://code.claude.com/docs/en/sub-agents) | `~/.claude/agents/qa.md` | `~/.claude/CLAUDE.md` | [`/speckit-plan`](https://github.com/github/spec-kit/blob/main/docs/integrations/claude.md) |
| [Kiro](https://kiro.dev/docs/custom-agents/configuration-reference/) | `~/.kiro/agents/qa.json` | `~/.kiro/steering/spec-kit.md` | [技能](https://kiro.dev/docs/skills/) `speckit-plan`，或 [CLI v3 提示词](https://kiro.dev/docs/cli/chat/manage-prompts/) `/speckit.plan` |

- 首次可接管内容完全一致的旧文件，存在同名自定义角色时保留并提示。`.ai-repository-roles.json` 记录上次安装的 SHA-256。Codex 核对托管区，Claude 与 Kiro 核对完整文件。下架时只删除内容与登记摘要一致、完全由仓库管理的文件。丢失清单后，用 `doctor all` 核对再重跑 `all skills`。旧版 `personal/codex/` 下的附加角色仍会同步，同名时优先使用共享源。新模板缺失时兼容旧版 Spec Kit 约定。
- 缺少工作流时，安装脚本在临时目录调用本机 `specify init project --integration <集成名> --script ps --non-interactive --ignore-agent-tools`。三端分别使用 `codex`、`claude` 和 `kiro-cli`。Kiro 保留 `~/.kiro/prompts/speckit.*.md`，并从同一份正文生成按需加载的技能。已有同名目录和提示词保留原文。脚本检查技能头部的起止分隔符、名称、描述和非空正文。已安装的文件未通过检查时保留并提示，生成的模板不完整时跳过整批安装。Kiro 角色声明用户与项目的规则、技能和 MCP 来源，工具执行仍受客户端权限控制。
- 找不到 Specify CLI 或输出不完整时，安装其他配置并提示缺项，`doctor` 报错。装好 CLI 后重跑 `all skills`。项目接入不会初始化 `.specify`。咨询、只读分析和只转换既有材料时，不安装、不改指针和任务。首次获准写入且缺少该目录时，核对路径、排除和自定义文件后在目标项目运行 `specify init --here --integration none --script ps --non-interactive --force`。已有项目复用原配置。使用 CLI 分派工作流时选择项目对应的集成。

### 如何选择研发模式

运行一次 `node scripts/ai-config.js all skills` 后，新开会话直接描述需求。主 Agent 先判断流程，再选择角色。明确指定模式时以你的选择为准。新项目无需先安装项目规则即可使用主 Agent 协作规则。

| 日常说法 | 处理方式 |
|---|---|
| 修改订单列表空状态文案 | 轻量模式，主 Agent 直接修改和验证 |
| 按现有接口给订单列表增加多选筛选 | 标准模式，按需调度角色 |
| 新建跨系统对账模块，支持差异处理和撤销 | 先说明风险，等你选择 Spec 或标准模式再动手 |
| 标准模式处理对账需求，只用 backend 和 qa | 直接按指定流程和角色执行 |
| Spec 模式，先澄清需求，暂不编码 | 直接进入指定阶段，无需再次确认 |
| 继续上次的对账 Spec | 核对已有规格、任务与代码，接着未完成的步骤做 |

复杂度取决于改动影响。解释库存字段通常走轻量模式，修改跨仓扣减规则则先询问。等待选择时只做必要的只读核对。拒绝 Spec 后按标准模式继续，仍验证高风险路径。已有 `.specify/` 不会让所有新任务自动进入 Spec。

### 谁维护联调规范和进度

主 Agent 在多角色协作、跨端契约变更、Spec 续做和跨阶段复测时按需读取 [研发协作技能](personal/skills/development-orchestration/SKILL.md)。简单问答、普通单项委派和等待模式确认都跳过。这个技能由现有主 Agent 使用，专业角色仍为六个。

| 工作 | 已选 Spec | 标准模式 |
|---|---|---|
| 需求与验收 | 复用 `spec.md` 的需求编号和验收场景 | 复用工单、对话和现有验收条件 |
| 设计与联调 | 引用项目已有设计，通常在 `plan.md`、`contracts/` 和 `quickstart.md` | 根据现有接口和调用方，只补齐会影响实现的约定 |
| 进度 | 实施流程统一维护 `tasks.md`，子角色返回证据。项目已有的阶段检查照常执行 | 优先使用现有记录，普通任务在对话内汇总。确需跨会话交接时才保存简短记录 |
| 交付 | 按原任务与验收编号核对当前版本的实现、联调和复测结果 | 按相同标准核对本次约定的行为 |

例如后端接口和前端页面分别完成时，可以勾选各自已完成的实现任务。若联调只跑过模拟接口，要求真实请求的联调任务仍待办。主 Agent 负责安排联调、收回结果、按原任务更新进度。修复接口后只重验受影响的调用方和相邻行为。无需另写一份联调规范或进度表。规格质量清单 `checklists/` 的勾选仅表示相应评审结果。

### 角色如何选择工作深度

主 Agent 按用户要求、风险和依赖选择角色。每个角色再按影响选择需要的检查。明确的小改动直接验证，跨模块或高风险问题才读取相应的专题资料。只要一个结论时无需整套文档。

| 角色与技能 | 直接处理 | 需要深入时交接什么 |
|---|---|---|
| [产品](personal/skills/product-management/SKILL.md) | 已明确的单条口径 | 需求范围、决策缺口、验收样例 |
| [后端](personal/skills/backend-delivery/SKILL.md) | 低风险局部行为 | 契约、数据口径、提交边界、兼容证据 |
| [前端](personal/skills/frontend-delivery/SKILL.md) | 文案与局部样式 | 操作、请求、视图状态、失败恢复和页面证据 |
| [测试](personal/skills/qa-verification/SKILL.md) | 单一断言或测试摘要 | 验收覆盖、复现数据、真实与模拟范围、复测结论 |
| [审查](personal/skills/independent-review/SKILL.md) | 单个确定性反例 | 触发条件、影响、证据强度与修复复核 |
| [运维](personal/skills/release-readiness/SKILL.md) | 单项只读状态核对 | 依赖顺序、放量与停止条件、数据恢复边界 |

角色、协作规则与配套技能随 `node scripts/ai-config.js all skills` 分发。复用 managing-memory、engineering-conventions 和 write-online-sop，无需另外安装规格或经验管理框架。外部实践与用户案例见各技能参考页，仅用于选择验证方法，不要求业务项目采用同一技术栈。

### Product 什么时候介入

[产品角色](personal/agents/product.toml) 负责业务判断。[product-management](personal/skills/product-management/SKILL.md) 提供按需读取的澄清、规则、模板和验收方法。[managing-memory](personal/skills/managing-memory/SKILL.md) 继续管理跨会话经验。两者共用现有记忆库，不增加经验提取流程。

| 场景 | 行动与停止点 |
|---|---|
| 改标签、改明确的默认值 | 主 Agent 直接处理。手动指定 product 时只回答该项，不展开 PRD |
| 已有清楚的需求和验收条件 | 直接安排对应执行角色，跳过重复产品分析 |
| 业务口径冲突、需要需求说明 | product 先整理证据和影响，通常每轮问 1–3 个关键问题，给方案和理由。只暂停受影响部分 |
| 多状态、跨系统或高风险 | 未选模式先确认。选择标准后仍检查失败与恢复，选择 Spec 后沿用原规格和编号 |

例如“只基于下面的材料梳理批量审核的业务规则和验收条件，先不开发”。需要交接时，READY 表示需求可交接，PARTIAL 列出可推进与受阻部分，BLOCKED 说明必须先决定的事项。这些状态不代表测试已通过。

交付正式或精简 PRD 时，正文嵌入关键页面原型图，按需求编号核对角色、操作、反馈、异常和权限差异。无界面需求提供流程图或状态图。仅有外链或无法核对渲染时标明缺口。只读评审、提纲和用户明确限定的纯文字输出按原范围处理，详见[交付模板](personal/skills/product-management/references/deliverables.md)。

### 演示文稿工作流

只要提纲、文字汇报或评审意见时不会创建幻灯片。请求制作演示文稿时，主 Agent 默认加载 [Slidev](personal/skills/slidev/SKILL.md)，用户指定的工具和已有工程优先。根据材料按需核实业务口径、实现与验收证据，再制作、预览和检查交付文件。

| 日常说法 | 预期行为 |
|---|---|
| 把这周的进展做成给管理层看的 5 页 PPT | 复用本周材料，区分已交付、待验证与风险，生成并检查 PPTX |
| 根据订单导出的 Spec 做评审演示，导出 PDF | 新规格用需求下的 `presentation/`，旧规格临时工程用普通任务根下的 `main/docs/presentation/`。原工程优先，不改进度与指针 |
| 只列评审提纲 | 仅回答提纲，不创建演示工程 |

### 多角色协作与本地产物

[协作规则](personal/rules/steering/agent-workflow.md) 写入用户级 `~/.codex/AGENTS.md`、`~/.claude/CLAUDE.md` 或 `~/.kiro/steering/ai-repository-workflow.md` 的 `ai-repository:agent-workflow` 托管区。手动指定优先，其余任务由主 Agent 自动选择最少的专业角色。仅主 Agent 调度，名额不足时分批执行。客户端或会话限制委派时，主 Agent 说明缺口和实际验证范围。

同一个角色名可以在三端使用。例如指定 `qa` 时，Codex 通过 `spawn_agent` 的 `agent_type` 选择角色，[Claude Code](https://code.claude.com/docs/en/sub-agents) 通过 `Agent` 的 `subagent_type` 选择角色，[Kiro](https://kiro.dev/docs/chat/subagents/) 按名字委派给自定义子 Agent。[Kiro CLI](https://kiro.dev/docs/cli/reference/built-in-tools/) 提供 `subagent` 和别名 `use_subagent`。

| 你可以这样说 | 预期分工 |
|---|---|
| 解释订单状态枚举 | 主 Agent 直接回答 |
| 标准模式修复重复扣款并验证 | backend 修复，qa 复测，reviewer 独立复核 |
| 新增订单批量审核页面及接口 | backend 和 frontend 对齐契约，qa 验收，按需追加其他角色 |
| 只用 reviewer 审查这个改动 | 只调用 reviewer |
| 自动安排，再加 ops 核对回滚方案 | 在自动选择基础上加入 ops |
| 本次不用子 Agent | 主 Agent 独立完成 |

### 规格与临时文件存放位置

已有需求沿用原路径。Git 忽略只影响未跟踪文件，不会迁移旧规格、取消跟踪或在其他电脑间同步。正式源码、可复用脚本、回归测试和交付文档仍按项目约定存放。只读时不生成过程文件。数据库只读查询仍需按项目要求审计，禁止任何本地写入时不执行需要写日志的 SQL MCP。

以订单导出为例，按需创建以下目录。普通任务按日期和短名归档，Spec 任务在同一个需求目录内持续更新。每个角色只使用自己的子目录，主 Agent 使用 `main/`。

```text
spec/spec-order-export/
├── spec.md、plan.md、tasks.md、research.md、data-model.md、quickstart.md
├── contracts/、checklists/
└── .agent-artifacts/qa/test/
.specify/feature.json                    # Spec Kit 当前需求指针
.agent-artifacts/20261229-order-export/
├── main/scripts/                        # 临时脚本
├── main/tmp/                            # 下载、转换等中间文件
├── qa/test/                             # 样例、截图、日志、报告
└── reviewer/docs/                       # 草稿与审查记录
```

新 Spec 显式传入 `SPECIFY_FEATURE_DIRECTORY=spec/spec-order-export`，并在 `.specify/feature.json` 中保存 `{"feature_directory":"spec/spec-order-export"}`。共享模板和脚本仍在 `.specify/`。这是三端 Agent 的执行约定，手动调用外部工具时也要指定对应路径。环境变量优先于指针，切换需求时检查实际解析目录。

升级时先刷新用户级 `skills`，再对已接入项目执行对应的 `install <项目目录>`。接入仅为未占用目录追加本地排除 `/spec/`、`/.specify/`、`/.agent-artifacts/`，子项目带路径前缀。已有内容、同名文件、链接或跟踪记录时不新增整目录规则，保留原排除和手写内容。已有业务测试时，新需求只按实际路径追加如 `/spec/spec-order-export/`，确保 `spec/payment_spec.rb` 仍可跟踪。

Git 会对反向规则给出 `-v` 输出。写入前先核对目标未被跟踪，再逐个文件使用 `-q`。退出码 0 表示已忽略，1 表示未忽略，其他错误需排查。未生效时停止对应写入，用 `git check-ignore -v -- <文件>` 查看来源。以下命令在项目根目录运行，路径按任务替换。

```powershell
git check-ignore -q -- spec/spec-order-export/spec.md
$LASTEXITCODE
git check-ignore -q -- .specify/feature.json
$LASTEXITCODE
git check-ignore -q -- .agent-artifacts/20261229-order-export/main/tmp/output.json
$LASTEXITCODE
```

`doctor all <项目目录>` 只读检查示例路径和旧的整目录规则。整目录排除下存在普通业务文件、跟踪记录，或非空的 `spec-*` 子目录缺 `spec.md` 时提示核对，保留原规则。已按单项排除的项目可能收到示例未忽略的提示，最终以实际目标为准。

## 用户技能与 Git Hook

[个人配置](personal/README.md) 与 [公司配置](company/README.md) 共同提供共享技能。Claude 和 Codex 优先采用目录链接，权限或平台不支持时复制。Kiro 始终使用实体副本以便目录扫描。`skills` 不向项目内安装这些技能。

- `.ai-repository-skills.json` 记录来源、目标模式、复制内容的 SHA-256 和仓库归属。同名自建目录、未托管链接、已改指的链接和手改副本均保留。旧版缺少摘要且内容有差异的副本先保留到技能目录同级的 `.ai-repository-backups/`，再升级。按命令输出的路径复核旧内容。
- 每个客户端先准备并校验新内容，再替换旧目标，最后写清单。同一次安装中的技能、角色、用户约定与设置遇到写入错误会逆序回退。仅修改技能目录名大小写也能在一次同步内生效。报告遗留锁时先确认没有运行中的同步进程，再核对具体锁文件。仓库迁移后重新运行对应的 `skills`。
- Windows 上首次创建配置用独占复制，遇到同名文件保留原件。首次复制过程中断时需核对文件完整性。已有文件用同目录重命名替换，遇到 EPERM 或 EBUSY 最多重试 7 次，累计等待约 2.6 秒。重试和回退时发现手改就停止对该文件的操作，报告需复核的路径。不要删除目标强行重试。
- `hooks install` 只修改本克隆的 `core.hooksPath=.githooks`，若已有其他生效路径（含全局或系统配置）或默认目录中有启用的 Hook，会停止登记并提示，保留原有 Hook。每份克隆执行一次。
- 提交、切换分支和合并后，只同步本次变更涉及且已登记的内容。同名技能涉及两层目录，Claude 设置也会跨层合并。其中任一层有未提交内容时会暂缓对应项，其他无冲突的项照常处理。自动同步失败时 Git 操作可继续。整理好草稿后，可手动执行对应的 `skills`。目录链接始终指向工作区，源文件编辑会直接可见。

| 变化路径 | 自动动作 |
|---|---|
| `company/skills/`、`personal/skills/` | 仅同步变更的技能到已接入的客户端 |
| `personal/agents/` | 仅同步变更的角色到已接入的各端 |
| `personal/rules/steering/memory-sync.md` | 同步已接入客户端的用户级长期记忆规则 |
| `personal/rules/steering/agent-workflow.md` | 单独同步主 Agent 协作规则，保留同一文件的其他托管区和手写内容 |
| `personal/spec-kit.md` | 向已接入的各端同步用户级 Spec Kit 约定，不在 Hook 中运行初始化 |
| `personal/claude/user-settings.json`、`company/claude/user-settings.json` | 仅合并已接入的 Claude 用户设置 |
| MCP、项目规则、普通文档 | 不自动改写用户 MCP 或项目文件 |

Claude 用户设置合入 `~/.claude/settings.json`。公司层同名键优先，`env` 按键合并。当前源配置启用 `ENABLE_TOOL_SEARCH`，自定义服务地址需支持相应工具能力。本机令牌、API Key、模型及运行时 hooks 保留。格式错误时中止。

删除记忆、协作或 Spec Kit 的源文件后，已接入的客户端会在同步时移除相应托管区。旧版 Spec Kit 来源仍在时继续使用旧版。保留其余规则、手写内容和已安装的技能及提示词。若源文件内容为空白，或托管标记不完整、重复、嵌套、交叉，则停止该端的本次更新。用 `doctor all` 定位并修正后重跑 `all skills`。

## 项目规则与 SQL

- `personal/rules/steering/`、`company/rules/steering/` 存放常用规范，`rules/hooks/*.rule.json` 转换为工具使用前后的文字规则。Codex 和 Kiro 将手写内容放在通用规范之前。详细 Java 规范及工具示例见 [engineering-conventions](personal/skills/engineering-conventions/SKILL.md)。更新项目规则后重跑对应的 `install`。长期记忆和主 Agent 协作规则由 `skills` 单独同步。Kiro 自有规则还可放在同目录其他 Markdown 文件中。
- `codex install` 与 `doctor codex <项目目录>` 按 [Codex 项目规则的读取顺序](https://developers.openai.com/codex/guides/agents-md/) 核对上级与当前文档的 UTF-8 字节数，默认合计上限 32 KiB。检查会考虑 `project_root_markers`、备用文件名、用户和可信目录的 `project_doc_max_bytes`。同级 `AGENTS.override.md`（包括空文件）遮挡入口、项目显式标为 `untrusted` 或额度不足时，两条命令均返回非零，安装保留原文件及信任设置。按需合并手写规则、精简内容或调整限额后再接入。启动参数和管理员配置可能影响实际加载结果，可在目标目录用 `codex debug prompt-input verify` 本地复核，避免公开完整提示词。
- Claude 用 `@` 导入项目内可直接引用的规则和 Hook。由于[外部导入需要确认](https://code.claude.com/docs/en/memory)，项目目录以外、跨盘或路径含空格的规范直接写入托管区。更新内联内容、文件清单或 Hook 后重新接入。旧版 Hook 文件仅在内容完全匹配已知生成版本时接管，手写内容通过独立托管区保留。标记重复、缺失或顺序错误时中止。
- `sql-guard.json` 仅在缺失时从模板创建。`allowedDatabases` 填实际授权的库名，`allowedOperations` 按最小需要填写操作，例如 `["SELECT"]`。禁用未填、空白或损坏的白名单对应的 SQL 操作。连接别名不能替代库名。
- SQL Guard 和审计规则指导 Agent 行为。真实访问控制依赖数据库账号权限及 MCP 服务端。按约定把执行记录追加到 `logs/sql-audit.log`，脱敏凭据和个人信息。在 Git 项目中这两个本机文件加入 `.git/info/exclude`，不修改项目 `.gitignore`。已被跟踪的文件需另外核查。每端独立将项目入口、生成的 Hook、白名单模板及本地排除规则作为一组更新，锁冲突时不写入，写入失败时回退已提交的文件。

## MCP 与凭据

```powershell
node scripts/ai-config.js mcp init
# 核对本机的两个 settings.json，填写实际值，删除不使用的服务条目后再同步
node scripts/ai-config.js all mcp
node scripts/ai-config.js doctor all
```

`all mcp` 会把真实连接信息写入三端各自的用户级文件。只希望某一端使用时，执行 `codex mcp`、`claude mcp` 或 `kiro mcp` 对应的单端命令。`skills`、`install` 和 Git Hook 均不分发凭据。

1. 个人模板含 `fastctx`，初始化时替换主目录占位符，请核对平台与可执行路径。公司模板含 `codegraph`、`mysql`、`mysql_qianyi`。分别填写两个数据库连接的主机、端口、用户名、密码和库名，按本机环境核对启动命令。服务可单独删除，无需注册未使用的连接。
2. 只有 Git 忽略的 `personal/mcp/settings.json` 和 `company/mcp/settings.json` 参与实际同步。模板仅用于初始化。没有真实文件、占位符未填、字段类型错误或配置损坏时中止写入。凭据只保存在本机。
3. Claude 和 Kiro 按 Server 名称合并 JSON，保留本机其他键及另加的 Server。仓库已下架的名称需要手动核对。Codex 只维护 `# ai-repository:mcp:begin` 与 `# ai-repository:mcp:end` 之间的配置，托管区外同名手写配置优先。仅提供一层真实配置时保留其他托管连接。两层齐全时才按合并后的列表更新整个托管区。Codex 还会检查合并后配置的传输类型和字段，包含手写及保留的连接。`command` 使用本地参数和环境变量，`url` 使用 HTTP 请求头等远程字段，混用时拒绝写入并报告连接名和字段。
4. `install` 遇到旧项目级 `.mcp.json`、含历史托管区的 `.codex/config.toml` 或 `.kiro/settings/mcp.json` 只提示。项目级配置可能影响同名用户级连接，核实后再处理。MCP 更新后重启客户端。

## 记忆与验证

升级时从长期保留的 ai-repository 主工作区执行 `node scripts/ai-config.js codex skills`（Claude、Kiro 分别换用 `claude`、`kiro`），再新开会话。规则写入用户级 `~/.codex/AGENTS.md`、`~/.claude/CLAUDE.md` 或 `~/.kiro/steering/ai-repository-memory.md` 的独立托管区。新项目和新 worktree 无需先执行项目安装即可读取。旧项目重跑对应的 `install` 可清除项目托管区里的旧规则。

[记忆库](memory/README.md) 由三个客户端共享。解析脚本和 `memory init/status` 使用 ai-repository 主工作区的 `memory/`。用 `node personal/skills/managing-memory/resources/resolve-memory-root.js --project "<项目路径>"` 查看项目名。Git 项目按主工作区目录名归档，非 Git 项目传项目根目录。主 Agent 在授权材料范围内读取并用当前实现复核记忆，子 Agent 只返回需记录的脱敏事实。只读任务、纯咨询和没有新增事实时不写回。`memory/global/lessons.md` 放跨项目教训，`memory/projects/<项目名>/<需求>.md` 放需求逻辑、实现、踩坑和复核锚点。按 [managing-memory](personal/skills/managing-memory/SKILL.md) 约定去重和脱敏。全局记忆由用户决定是否提交。

```powershell
node scripts/ai-config.js memory status
node --test "tests/*.test.js"
```

先运行离线测试。装好 Specify CLI 后，可按需运行以下独立验收。各脚本使用临时用户目录，MCP 列表为空或仅含本地示例。实际委派与进度回写另按 [主 Agent 对话回归](tests/agent-workflow-scenarios.md) 和 [产品对话回归](tests/product-scenarios.md) 验证。

| 命令 | 验证范围 |
|---|---|
| `node --test scripts/verify-clients.js` | 三端全部角色和技能、Slidev 入口及引用、真实 Specify 模板、Windows 新旧规格只读路径与环境变量覆盖、记忆路径、项目规则、合成 MCP、重复安装与 Kiro 单项恢复 |
| `node --test scripts/verify-codex.js` | 调用真实 `codex debug prompt-input`，检查会话读取结果、文档额度、同级覆盖与信任设置 |
| `node --test scripts/verify-codex-agents.js` | 用 `codex exec` 分派六个指定角色，检查各自的完整指令、任务和完成结果 |
| `node --test scripts/verify-claude.js` | 用 Claude Code 分派六个指定角色，检查各自的完整指令、任务和完成事件，并核对技能与用户、项目规则。可设置 `CLAUDE_BIN` 指向可执行文件 |
| `node --test scripts/verify-kiro.js` | 用 `agent upgrade --dry-run` 检查六份 JSON 的通用格式，已在 Kiro CLI 3.10.2 和 3.14.0 验证。可设置 `KIRO_BIN` 指向可执行文件 |

Codex 和 Claude Code 的委派验收使用隔离用户目录，模拟 API 在本机返回固定工具调用。真实客户端负责创建子会话、加载角色和返回结果。测试不需要模型账号，也不评估模型自行选角的效果。Claude Code 通过 [claudeMdExcludes](https://code.claude.com/docs/en/memory) 排除临时项目上级目录的规则，避免本机配置混入结果。

离线格式检查无法确认 Kiro 的字段语义或会话加载结果。在已登录的 Kiro CLI 上用 `kiro-cli agent list` 查看角色，再用 `kiro-cli agent validate --path "$HOME\.kiro\agents\qa.json"` 检查具体角色。未登录时 CLI 可能要求先登录。

本机 Node.js 24 使用上述文件匹配命令，直接把 `tests` 目录传给 `--test` 会报找不到模块。旧版 Node.js 在 PowerShell 中可用 `node --test (Get-ChildItem -Path tests -Filter *.test.js -File).FullName`。限定 `tests/` 可避免递归发现 `.ai-repository-local/` 中第三方工具自带的测试。仓库测试使用临时项目、模拟 MCP 配置和模拟部署响应。部署测试需要 Bash、Git 和 tar，Windows 可使用 Git for Windows。测试不会用真实配置访问数据库或上传项目。入口分发位于 [cli-runner.js](src/core/cli-runner.js)，三端差异位于 [adapters](src/adapters/)，离线 TOML 依赖及校验方式见 [依赖说明](src/vendor/README.md)。
