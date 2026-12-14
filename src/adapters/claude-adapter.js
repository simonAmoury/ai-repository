"use strict";

const fs = require("fs");
const path = require("path");
const { createHash } = require("node:crypto");
const { AgentAdapter } = require("./agent-adapter");
const { withLock } = require("../core/files");
const { applyUserSettings, planUserSettings } = require("../core/claude-user-settings");
const { generateHookMarkdown } = require("../core/hook-markdown");
const { findBlock, removeManagedBlock, updateManagedBlock } = require("../core/managed-block");
const { installProjectSupportFiles } = require("../core/project-support");

const START = "<!-- ai-repo-imports:start -->";
const END = "<!-- ai-repo-imports:end -->";

const HOOK_START = "<!-- ai-repository:hooks:begin -->";
const HOOK_END = "<!-- ai-repository:hooks:end -->";
// 旧版无标记的生成文件仅在内容完全匹配已发布版本时接管。
const LEGACY_HOOK_HASH = "2d94dd5c1dc4914cad0bd1e93ab59cfe035a3089d47f1b7525928c3e59f5693d";

function relativeImport(projectDir, repositoryRoot) {
  const paths = /^[a-z]:[\\/]/i.test(projectDir) ? path.win32 : path;
  const relative = paths.relative(projectDir, repositoryRoot).split(paths.sep).join("/");
  if (!relative) return ".";
  if (paths.isAbsolute(relative) || relative.startsWith(".")) return relative;
  return "./" + relative;
}

function planHooks(file, body) {
  const expected = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  let current = expected ?? "";
  const block = findBlock(current, HOOK_START, HOOK_END);
  const normalized = current.replace(/\r\n/g, "\n").trim();
  if (!block && (normalized === body || createHash("sha256").update(normalized).digest("hex") === LEGACY_HOOK_HASH)) {
    current = "";
  }
  if (!body && current === expected && !block) return null;
  const content = body ? updateManagedBlock(current, HOOK_START, HOOK_END, body)
    : removeManagedBlock(current, HOOK_START, HOOK_END);
  return { file, expected, content: content.trim() ? content : null };
}

class ClaudeAdapter extends AgentAdapter {
  constructor(options) {
    super(options, "claude");
    this.mcpDir = options.configDir ? this.userDir : this.homeDir;
  }

  userSettingsFile() {
    return path.join(this.userDir, "settings.json");
  }

  // 设置 CLAUDE_CONFIG_DIR 时，Claude 也会把 .claude.json 移到指定目录内。
  userMcpFile() {
    return path.join(this.mcpDir, ".claude.json");
  }

  installSkillFiles(options) {
    return this.installSkillsAt("Claude", "link", options);
  }

  syncChanges(scope) {
    if (!scope.settings) return super.syncChanges(scope);
    const desired = this.repository.claudeUserSettings();
    if (!Object.keys(desired).length) return super.syncChanges(scope);
    const file = this.userSettingsFile();
    return withLock(file, () => {
      const { changes, result } = planUserSettings(file, desired);
      const installed = super.syncChanges(scope, changes);
      this.logSettings(result);
      return installed;
    });
  }

  syncUserMcp() {
    return this.syncUserMcpAt("Claude", "json");
  }

  syncUserSettings(desired = this.repository.claudeUserSettings()) {
    if (!Object.keys(desired).length) return null;
    const file = this.userSettingsFile();
    const result = applyUserSettings(file, desired);
    this.logSettings(result);
    return result;
  }

  logSettings(result) {
    const { file } = result;
    this.output.log(result.changed
      ? `Claude 用户级设置已更新: ${file}（${result.keys.join(", ")}；需重启 Claude 生效）`
      : `Claude 用户级设置已是最新: ${file}`);
  }

  planProject(projectDir) {
    const project = this.resolveProjectDir(projectDir);

    const claudeDir = path.join(project, ".claude");

    // 保持原有 Claude 顺序，避免改变已在使用的 CLAUDE.md 行为。
    const hooks = this.repository.hooks(["company", "personal"]);
    const hookMarkdown = generateHookMarkdown(hooks, "scripts/ai-config.js");
    const hooksFile = path.join(claudeDir, "hooks-rules.md");
    const hooksChange = planHooks(hooksFile, hookMarkdown);

    const importRoot = relativeImport(project, this.repository.root);
    // 外部 @ 导入需要交互确认，未确认的终端和无交互会话会漏掉整组规则。
    const external = path.isAbsolute(importRoot) || importRoot === ".." || importRoot.startsWith("../");
    const block = [
      "<!-- 由 ai-repository/scripts/ai-config.js 自动维护，请勿手动编辑 start~end 之间的内容 -->",
    ];
    for (const [layer, title] of [["company", "公司规范"], ["personal", "个人规范"]]) {
      const entries = this.repository.steering([layer]);
      if (!entries.length) continue;
      block.push("", "## " + title, "");
      for (const entry of entries) {
        const source = `${layer}/rules/steering/${entry.name}`;
        const ref = `${importRoot}/${source}`;
        if (external || /\s/.test(ref)) block.push(`<!-- 来源 ${source} -->`, entry.content.trim(), "");
        else block.push("@" + ref, "");
      }
    }
    if (hookMarkdown) block.push("## Hook 规则（由 .rule.json 自动转换）", "", "@.claude/hooks-rules.md", "");

    const claudeFile = path.join(project, "CLAUDE.md");
    const initial = [
      "# 项目规则",
      "",
      "> 本入口由 `ai-repository/scripts/ai-config.js` 生成。",
      "> 分层优先级：**项目级（本节） > 公司规范 > 个人规范**。",
      "> 修改 Hook、内联规则或文件列表后重新接入，并在新会话中加载。",
      "",
      "## 项目级规则（最高优先级）",
      "",
      "<!-- 在此添加项目特有规则 -->",
      "",
      "（暂无项目特有规则）",
      "",
      "---",
      "",
    ].join("\n");
    const expected = fs.existsSync(claudeFile) ? fs.readFileSync(claudeFile, "utf8") : null;
    const content = updateManagedBlock(expected ?? initial, START, END, block.join("\n"));
    return { project, claudeFile, hooksFile, changes: [hooksChange, { file: claudeFile, content, expected }].filter(Boolean) };
  }

  installProject(projectDir) {
    const { project, claudeFile, hooksFile, changes } = this.planProject(projectDir);
    const guardFile = installProjectSupportFiles(this.repository, project, [], this.output, changes);
    const legacyMcp = path.join(project, ".mcp.json");
    if (fs.existsSync(legacyMcp)) this.warnLegacyProjectMcp([legacyMcp]);

    this.output.log(`Claude 项目接入完成: ${project}`);
    return { project, claudeFile, hooksFile, guardFile };
  }
}

module.exports = { ClaudeAdapter, relativeImport, planHooks };
