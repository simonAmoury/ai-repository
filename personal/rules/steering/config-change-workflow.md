# 配置变更流程

1. 在 ai-repository 源仓库维护配置。个人和公司规则分别放在 `personal/rules/steering/`、`company/rules/steering/`，三端共用的角色放在 `personal/agents/`，Spec Kit 约定放在 `personal/spec-kit.md`。先检查同主题文件，按主题合并，新增文件用小写短横线命名。说明触发条件、具体操作和实测依据。
2. 在源仓库执行 `node scripts/ai-config.js <agent> skills` 同步用户技能与相应设置，更新项目规则时执行 `node scripts/ai-config.js <agent> install <项目绝对路径>`。按实际使用的 codex、claude、kiro 选择命令，需要同时接入三端时使用 all。规则变更后重跑对应项目接入并核对生成结果。
3. 只在托管区外维护项目特有规则，Kiro 可使用同级独立 Markdown。不要手改生成区或用户目录里的派生文件。
