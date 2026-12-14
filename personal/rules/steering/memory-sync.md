# 长期记忆

每次开发前加载用户级 `managing-memory`。运行 `node "<该技能目录>/resources/resolve-memory-root.js"` 获取共享记忆库绝对路径，项目名取目标仓库 Git 主工作区的目录名，不使用临时 worktree 名或分支名。用同一脚本加 `--project "<当前项目目录>"` 查询。若旧版脚本仍返回记忆库路径，在目标仓库执行 `git -c core.quotePath=false worktree list --porcelain`，取首条 `worktree` 路径的末级目录名。非 Git 项目用项目根目录名。定位失败时明确说明，勿在当前目录另建记忆库。

先读记忆库下的 `global/lessons.md` 和 `projects/<项目名>/` 中相关需求记忆，再用当前工作区代码核对 `code_anchors` 与历史结论。

任务完成时按需求更新项目记忆，记录核心逻辑、实现、踩坑及复核锚点，项目特有问题就地写完整。跨项目反复纠错先归入已有全局教训，确需新增时按编号递增。全局记忆由用户决定是否提交，不自动提交。
