# 长期记忆

主 Agent 每次开发前加载用户级 `managing-memory`，统一读取与写回。用户限定材料时遵守范围，不补入其他项目经验。子 Agent 只接收相关上下文，返回核实过的脱敏事实，不并发写记忆。

运行 `node "<该技能目录>/resources/resolve-memory-root.js"` 获取共享记忆库路径，加 `--project "<当前项目目录>"` 获取目标 Git 主工作区目录名。旧脚本仍返回路径时，在目标仓库执行 `git -c core.quotePath=false worktree list --porcelain`，取首条 `worktree` 路径末级目录名。非 Git 项目用项目根目录名。定位失败时说明，不就地新建记忆库。

先读 `global/lessons.md` 和 `projects/<项目名>/` 中相关记忆，在当前工作区核对 `code_anchors`。只读、纯咨询或无新增事实时不写。开发完成后按需求合并核心逻辑、实现、踩坑与复核锚点。项目特有问题就地写完整，跨项目反复纠错先归入已有全局教训，确需新增才递增编号。提交由用户决定。
