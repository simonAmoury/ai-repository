"use strict";

const fs = require("fs");
const path = require("path");
const { AgentAdapter } = require("./agent-adapter");
const { projectRulesContent, renderInlineRules } = require("../core/inline-rules");
const { installProjectSupportFiles } = require("../core/project-support");

// 与 Kiro CLI V3 一致，主目录、主目录的上级、卷根目录和相对路径均使用默认配置。
function kiroConfigDir(home, dir) {
  if (!dir || !path.isAbsolute(dir)) return;
  const candidate = path.resolve(dir);
  if (candidate === path.parse(candidate).root) return;
  const fromCandidate = path.relative(candidate, home);
  if (path.isAbsolute(fromCandidate) || fromCandidate === ".." || fromCandidate.startsWith(".." + path.sep)) {
    return candidate;
  }
}

class KiroAdapter extends AgentAdapter {
  constructor(options) {
    super({ ...options, configDir: kiroConfigDir(options.homeDir, options.configDir) }, "kiro");
  }

  userMcpFile() {
    return path.join(this.userDir, "settings", "mcp.json");
  }

  // Kiro 的 skill 扫描是 readdir(withFileTypes) + isDirectory() 过滤，
  // junction 会被判成 link 而整条跳过，因此必须落实体目录而非链接。
  installSkillFiles(options) {
    return this.installSkillsAt("Kiro", "copy", options);
  }

  syncUserMcp() {
    return this.syncUserMcpAt("Kiro", "json");
  }

  planProject(projectDir) {
    const project = this.resolveProjectDir(projectDir);

    // Kiro steering 的 #[[file:...]] 只能引用工作区内文件，无法指向本仓库，
    // 因此与 Codex 一样内联完整规则；个人在前、公司在后，确保公司规则优先。
    const body = renderInlineRules(this.repository, ["personal", "company"]);

    // Kiro steering 是多文件目录，项目自有规则放在同目录其他 .md 中，本文件只承载 ai-repository 托管区。
    const steeringFile = path.join(project, ".kiro", "steering", "ai-repository.md");
    const expected = fs.existsSync(steeringFile) ? fs.readFileSync(steeringFile, "utf8") : null;
    const content = projectRulesContent(expected ?? "", body);
    return { project, steeringFile, changes: [{ file: steeringFile, content, expected }] };
  }

  installProject(projectDir) {
    const { project, steeringFile, changes } = this.planProject(projectDir);
    const guardFile = installProjectSupportFiles(this.repository, project, [], this.output, changes);
    const legacyMcp = path.join(project, ".kiro", "settings", "mcp.json");
    if (fs.existsSync(legacyMcp)) this.warnLegacyProjectMcp([legacyMcp]);

    this.output.log(`Kiro 项目接入完成: ${project}`);
    return { project, steeringFile, guardFile };
  }
}

module.exports = { KiroAdapter };
