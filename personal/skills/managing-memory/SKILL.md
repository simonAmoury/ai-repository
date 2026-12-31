---
name: managing-memory
description: 开发前查阅长期记忆，核对当前工作区，再按需求合并已验证的实现与教训。主 Agent 统一维护 Claude、Codex 和 Kiro 共用的 ai-repository/memory，遵守只读与材料范围。
allowed-tools: "Bash(node:*), Read, Write, Glob, Grep"
metadata:
  version: "1.3.0"
---

# 长期记忆管理

## 使用边界

- 用户限定材料时只用授权来源。只读、纯咨询或没有新增事实时不初始化、不写回。主 Agent 统一处理，子 Agent 返回脱敏事实与证据。
- 记忆只提供历史线索。定位失败、权限不足或锚点消失时说明影响，不在业务项目另建记忆库，不把历史结论当作本次实测。
- 不记录密钥、凭据、个人敏感信息和大段代码。只做获准的本地更新，提交与同步到远端由用户决定。

## 定位与核实

在目标项目中运行以下两条命令，替换技能目录和项目路径。

```bash
node "<本技能目录>/resources/resolve-memory-root.js"
node "<本技能目录>/resources/resolve-memory-root.js" --project "<当前项目目录>"
```

1. 第一条返回 ai-repository 主工作区下的 `memory/` 绝对路径。实体副本优先用安装清单，旧清单按技能来源定位。仓库迁移后在获准配置时重新运行对应的 `skills` 命令。记忆库确实缺失且获准初始化时，在配置仓库运行 `node scripts/ai-config.js memory init`。
2. 第二条返回目标 Git 主工作区目录名。即使从 linked worktree 的子目录运行也使用同一项目名。旧脚本若返回路径，取 `git -c core.quotePath=false worktree list --porcelain` 首条 `worktree` 末级目录名。非 Git 项目传项目根目录。
3. 先读 `global/lessons.md`。按文件名和 `tags` 筛选 `projects/<项目名>/`，完整阅读命中条目。逐个核对 `code_anchors` 在当前工作区的实现和调用方。发现漂移时说明差异，按最新实现和用户已确认的要求处理。

## 项目记忆

同一需求只维护一份 `projects/<项目名>/<需求短名>.md`，例如 `projects/pac-platform/order-export.md`。写前先查重，已有文件增量更新，修正失效锚点。新文件用 `resources/project-memory.template.md`。

- 保留 YAML 字段 `id`（如 `pac-platform/order-export`）、`scope: project`、`project`、`feature`（小写短横线）、`updated`（如 `2026-12-31`）、`tags` 和 `code_anchors`。锚点用仓库相对路径 `path` 和稳定的 `symbol`，或已核实的 `table`、`apollo` 等。
- 正文沿用核心业务逻辑、核心代码设计、踩过的坑与反复纠错点、交叉验证提示四段。写清约束、为何这样实现、失败条件、修复和复验依据。项目内交代完整上下文，不引用可能变化的全局教训编号。

## 全局教训

只把跨项目反复出现的问题归入 `global/lessons.md`。优先合并同类项，补充案例和必要的适用条件。确需新增才按现有最大编号递增，沿用 `resources/global-lesson.template.md`。标题、问题本质和正确做法概括通用原因，案例保留日期、场景、错误做法、正确做法与可复核的脱敏细节。整理时保留原案例和无关修改。
