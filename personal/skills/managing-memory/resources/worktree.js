"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function mainWorktree(dir) {
  // Hook 可继承另一仓库的定位变量，不能让它们覆盖 cwd。
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"]) delete env[key];
  let root = dir;
  while (!fs.existsSync(path.join(root, ".git"))) {
    const parent = path.dirname(root);
    if (parent === root) return null;
    root = parent;
  }
  const result = spawnSync("git", ["worktree", "list", "--porcelain", "-z"],
    { cwd: dir, env, encoding: "utf8", windowsHide: true });
  // 首项是主工作区。-z 避免带空格或中文的目录被 Git 转义。
  const first = result.stdout?.split("\0\0", 1)[0];
  if (result.status !== 0 || !first?.startsWith("worktree ") || first.includes("\0bare")) {
    throw new Error("无法定位 Git 主工作区，请检查 git worktree list: " + dir);
  }
  return path.normalize(first.split("\0", 1)[0].slice("worktree ".length));
}

module.exports = { mainWorktree };
