## GitHub Spec Kit

用户调用 `{{invocation}}` 技能{{promptAlias}}，或明确要求使用 GitHub Spec Kit 时，从目标项目根目录执行指定阶段。优先复用项目配置、脚本和模板。咨询和只读分析不初始化、不安装、不建分支、不改指针或任务、不运行有写入副作用的钩子。缺前提时列出缺口，继续可做的只读核对。

首次获准写入且缺少 `.specify/` 时，先按过程产物规则检查路径、Git 排除和自定义文件，确认不会覆盖后在目标根运行 `specify init --here --integration none --script ps --non-interactive --force`。缺少所需用户技能时，在 ai-repository 用已安装的 Specify CLI 执行 `node scripts/ai-config.js {{client}} skills` 恢复。用户要求由 Agent 调度 CLI 工作流时使用项目的 {{integration}} 集成。

新需求显式传入 `SPECIFY_FEATURE_DIRECTORY=spec/spec-<需求短名>`，例如 `spec/spec-order-export`，替代模板默认的 `specs/`，重名追加序号。规格、计划、任务、研究、数据模型、快速入门、契约、检查清单和阶段报告放在同一需求目录。共享脚本、模板和指针留在项目根的 `.specify/`。临时材料遵循过程产物规则。

创建或明确切换需求时，仅更新 `.specify/feature.json` 的 `feature_directory`，例如 `{"feature_directory":"spec/spec-order-export"}`，保留其他配置。续做复用原目录，包括已有的 `specs/`。切换阶段先检查环境变量与指针，用 `check-prerequisites.ps1 -Json -PathsOnly` 或项目等效命令核对 `FEATURE_DIR`。定位冲突先确认，不在默认目录另起一份。环境变量仅限本次调用。
