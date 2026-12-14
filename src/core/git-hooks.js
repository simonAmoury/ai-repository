"use strict";

const fs = require("fs");
const path = require("path");
const { git } = require("./git-command");

function installGitHooks(repositoryRoot) {
  const hooksDir = path.join(repositoryRoot, ".githooks");
  if (!fs.existsSync(hooksDir)) throw new Error(`Git Hook 目录不存在: ${hooksDir}`);

  let current = "";
  try {
    current = git(repositoryRoot, ["config", "--local", "--get", "core.hooksPath"]);
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  if (current && current !== ".githooks") {
    throw new Error(`当前仓库已配置 core.hooksPath=${current}，为避免覆盖现有 Hook，未自动修改`);
  }
  if (!current) git(repositoryRoot, ["config", "--local", "core.hooksPath", ".githooks"]);
  return { hooksPath: ".githooks", alreadyInstalled: current === ".githooks" };
}

const WATCHED = [
  "company/skills", "personal/skills", "personal/codex/agents", "personal/codex/spec-kit.md",
  "personal/claude/user-settings.json", "company/claude/user-settings.json",
];

function changedSkillFiles(repositoryRoot, before, after) {
  // 缺少可比较的提交时不推断用户设置已变化。
  const fallback = WATCHED.slice(0, 2);
  if (!before || !after || /^0+$/.test(before)) return fallback;
  try {
    const output = git(repositoryRoot, [
      "diff", "--name-only", "--no-renames", "--end-of-options", before, after, "--", ...WATCHED,
    ]);
    return output ? output.split(/\r?\n/).filter(Boolean) : [];
  } catch {
    return fallback;
  }
}

function syncChangedFiles(repositoryRoot, changed, adapters, output) {
  if (!changed.length) return;
  const { belongsToRepository } = require("./skill-installer");
  const skills = changed.some((file) => /^(company|personal)\/skills(\/|$)/.test(file));
  const roles = changed.some((file) => file.startsWith("personal/codex/agents/"));
  const specKit = changed.includes("personal/codex/spec-kit.md");
  const settings = changed.some((file) => file.endsWith("/claude/user-settings.json"));
  const errors = [];
  for (const [name, adapter] of Object.entries(adapters)) {
    const codex = name === "codex" && (roles || specKit);
    const claude = name === "claude" && settings;
    if (!skills && !codex && !claude) continue;
    try {
      if (!belongsToRepository(adapter.skillsDirectory(), repositoryRoot, adapter.codexHome)) continue;
      output.log(`[ai-repository] 同步已接入的 ${name}，涉及 ${changed.length} 个路径`);
      if (skills) adapter.installSkillFiles();
      if (codex) adapter.syncUserConfig({ roles, specKit });
      if (claude) adapter.syncUserSettings();
    } catch (error) {
      errors.push(`${name} 同步失败，${error.message}`);
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
}

module.exports = { changedSkillFiles, installGitHooks, syncChangedFiles };
