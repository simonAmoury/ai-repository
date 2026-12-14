"use strict";

const fs = require("fs");
const path = require("path");
const { MEMORY_RULE } = require("./user-memory");
const { git } = require("./git-command");

const GIT_HOOKS = new Set([
  "applypatch-msg", "pre-applypatch", "post-applypatch", "pre-commit", "pre-merge-commit",
  "prepare-commit-msg", "commit-msg", "post-commit", "pre-rebase", "post-checkout", "post-merge",
  "pre-push", "pre-receive", "update", "proc-receive", "post-receive", "post-update", "push-to-checkout",
  "pre-auto-gc", "post-rewrite", "sendemail-validate", "fsmonitor-watchman", "p4-changelist",
  "p4-prepare-changelist", "p4-post-changelist", "p4-pre-submit", "post-index-change", "reference-transaction",
]);

function gitHooksStatus(repositoryRoot) {
  const desired = path.join(repositoryRoot, ".githooks");
  const effective = git(repositoryRoot, ["rev-parse", "--path-format=absolute", "--git-path", "hooks"]);
  if (!path.relative(desired, effective)) return { installed: true };
  // 读取实际生效的仓库、全局或系统设置，包括 includeIf 引入的路径。
  try {
    git(repositoryRoot, ["config", "--get", "core.hooksPath"]);
    return { conflict: `已有生效的 core.hooksPath，将保留现有 Hook: ${effective}` };
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  const active = fs.existsSync(effective) ? fs.readdirSync(effective).filter((name) => {
    if (!GIT_HOOKS.has(name)) return false;
    const file = path.join(effective, name);
    if (process.platform !== "win32" && !(fs.statSync(file).mode & 0o111)) return false;
    return fs.statSync(file).isFile();
  }) : [];
  if (active.length) return { conflict: `已有 Git Hook，未切换目录: ${active.join(", ")}` };
  return { installed: false };
}

function installGitHooks(repositoryRoot) {
  const hooksDir = path.join(repositoryRoot, ".githooks");
  if (!fs.existsSync(hooksDir)) throw new Error(`Git Hook 目录不存在: ${hooksDir}`);
  const { installed, conflict } = gitHooksStatus(repositoryRoot);
  if (conflict) throw new Error(conflict);
  if (!installed) git(repositoryRoot, ["config", "--local", "core.hooksPath", ".githooks"]);
  return { hooksPath: ".githooks", alreadyInstalled: installed };
}

const WATCHED = [
  MEMORY_RULE,
  "company/skills", "personal/skills", "personal/agents", "personal/spec-kit.md",
  "personal/codex/agents", "personal/codex/spec-kit.md",
  "personal/claude/user-settings.json", "company/claude/user-settings.json",
];

function paths(repositoryRoot, args) {
  return git(repositoryRoot, [...args, "--", ...WATCHED]).split("\0").filter(Boolean);
}

function changedSkillFiles(repositoryRoot, before, after) {
  if (!after) throw new Error("缺少目标提交，跳过自动同步");
  if (!before || /^0+$/.test(before)) {
    return paths(repositoryRoot, ["ls-tree", "-r", "--name-only", "-z", "--end-of-options", after]);
  }
  return paths(repositoryRoot, ["diff", "--name-only", "-z", "--no-renames", "--end-of-options", before, after]);
}

// 同名技能和 Claude 的用户设置分别跨两层合并，任何一层有本机草稿都要暂缓这一项。
function unit(file) {
  const skill = /^(?:personal|company)\/skills\/([^/]+)\//.exec(file);
  if (skill) return "skill:" + skill[1];
  const role = /^personal\/(?:codex\/)?agents\/([^/]+)\.toml$/.exec(file);
  if (role) return "role:" + role[1];
  if (file === MEMORY_RULE) return "memory";
  if (file === "personal/spec-kit.md" || file === "personal/codex/spec-kit.md") return "spec-kit";
  if (file.endsWith("/claude/user-settings.json")) return "claude-settings";
}

function selectedChanges(repositoryRoot, changed, output) {
  const pending = new Set(changed.map(unit).filter(Boolean));
  // --others 不使用 --exclude-standard，避免把忽略文件混入要复制的技能。
  const local = [
    ...paths(repositoryRoot, ["diff", "--name-only", "-z", "--no-renames", "HEAD"]),
    ...paths(repositoryRoot, ["ls-files", "--others", "-z"]),
  ];
  const key = (value) => process.platform === "win32" ? value.toLowerCase() : value;
  const dirty = new Set(local.map(unit).filter(Boolean).map(key));
  const skillNames = new Set(), roleNames = new Set();
  for (const item of pending) {
    if (dirty.has(key(item))) {
      output.warn?.(`[ai-repository] ${item} 含未提交内容，暂缓自动同步`);
      pending.delete(item);
    } else if (item.startsWith("skill:")) skillNames.add(item.slice(6));
    else if (item.startsWith("role:")) roleNames.add(item.slice(5));
  }
  return { skillNames, roleNames, memory: pending.has("memory"), specKit: pending.has("spec-kit"), settings: pending.has("claude-settings") };
}

function syncChangedFiles(repositoryRoot, changed, adapters, output) {
  if (!changed.length) return;
  const { belongsToRepository } = require("./skill-installer");
  const { skillNames, roleNames, memory, specKit, settings } = selectedChanges(repositoryRoot, changed, output);
  const errors = [];
  for (const [name, adapter] of Object.entries(adapters)) {
    const scope = {
      skills: skillNames.size > 0, skillNames,
      roles: roleNames.size > 0, roleNames,
      specKit, memory,
      settings: name === "claude" && settings,
    };
    if (!scope.memory && !scope.skills && !scope.roles && !scope.specKit && !scope.settings) continue;
    try {
      if (!belongsToRepository(adapter.skillsDirectory(), repositoryRoot, adapter.codexHome)) continue;
      output.log(`[ai-repository] 同步已接入的 ${name}，涉及 ${changed.length} 个路径`);
      adapter.syncChanges(scope);
    } catch (error) {
      errors.push(`${name} 同步失败，${error.message}`);
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
}

module.exports = { changedSkillFiles, gitHooksStatus, installGitHooks, syncChangedFiles };
