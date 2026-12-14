#!/usr/bin/env node
"use strict";

// 从本脚本真实位置向上查找 ai-repository 根（同时含 memory/ 与 scripts/ai-config.js），
// 打印其中的 memory 绝对路径。兼容 skill 以软链方式安装到 ~/.<tool>/skills 的情形。

const fs = require("fs");
const path = require("path");
const { mainWorktree } = require("./worktree");

function findMemory(dir) {
  for (;;) {
    if (fs.existsSync(path.join(dir, "scripts", "ai-config.js"))) {
      // 与 memory status 一致。主工作区可直接读取，只有 .git 为文件时才需要跨工作区查询。
      // Windows 隔离会话能读取已安装的配置，但 Git 可能拒绝查询另一用户拥有的配置仓库。
      const git = fs.statSync(path.join(dir, ".git"), { throwIfNoEntry: false });
      const main = git?.isFile() && mainWorktree(dir);
      const memory = path.join(main || dir, "memory");
      return fs.existsSync(memory) ? memory : null;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function resolveMemoryRoot() {
  const real = fs.realpathSync(__dirname);
  // Kiro 和未取得链接权限的安装使用实体副本，真实来源由同级安装清单记录。
  const manifest = path.resolve(real, "..", "..", ".ai-repository-skills.json");
  if (!fs.existsSync(manifest)) return findMemory(real);
  try {
    const value = JSON.parse(fs.readFileSync(manifest, "utf8").replace(/^\uFEFF/, ""));
    const record = value.skills?.["managing-memory"];
    if (value.generatedBy !== "ai-repository" || value.version !== 1 || record?.mode !== "copy"
        || !path.isAbsolute(record.source) || path.basename(record.source) !== "managing-memory") return null;
    // 单项刷新可能来自临时工作区。优先使用登记的配置仓库，旧清单仍按技能来源查找。
    if (value.repositoryRoot !== undefined) {
      if (!path.isAbsolute(value.repositoryRoot)
          || !fs.existsSync(path.join(value.repositoryRoot, "scripts", "ai-config.js"))) return null;
      return findMemory(fs.realpathSync(value.repositoryRoot));
    }
    return findMemory(fs.realpathSync(record.source));
  } catch {
    return null;
  }
}

if (process.argv[2] === "--project") {
  const dir = path.resolve(process.argv[3] || ".");
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    process.stderr.write("项目目录不存在: " + dir + "\n");
    process.exitCode = 1;
  } else {
    console.log(path.basename(mainWorktree(dir) || dir));
  }
} else {
  const root = resolveMemoryRoot();
  if (root) console.log(root);
  else {
    process.stderr.write("未找到 ai-repository/memory，请确认 ai-repository 位置或运行 memory init\n");
    process.exitCode = 1;
  }
}
