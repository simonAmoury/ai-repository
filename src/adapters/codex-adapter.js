"use strict";

const fs = require("fs");
const path = require("path");
const { AgentAdapter } = require("./agent-adapter");
const { checkProjectDocuments } = require("../core/codex-documents");
const { projectRulesContent, renderInlineRules } = require("../core/inline-rules");
const { installProjectSupportFiles } = require("../core/project-support");
const { TOML_START } = require("../core/user-mcp");
const { installCodexUserConfig } = require("../core/codex-user-config");

class CodexAdapter extends AgentAdapter {
  constructor(options) {
    super({ ...options, configDir: options.codexHome }, "codex");
    this.codexHome = this.userDir;
  }

  skillsDirectory() {
    return path.join(this.homeDir, ".agents", "skills");
  }

  userMcpFile() {
    return path.join(this.codexHome, "config.toml");
  }

  installSkillFiles(options) {
    return this.installSkillsAt("Codex", "link", options);
  }

  syncUserConfig(scope) {
    return installCodexUserConfig(this.repository.root, this.codexHome, this.output, scope);
  }

  syncUserMcp() {
    return this.syncUserMcpAt("Codex", "toml");
  }

  planProject(projectDir) {
    const project = this.resolveProjectDir(projectDir);

    // Codex 将完整规则写入 AGENTS.md；个人在前、公司在后，确保公司规则优先。
    const body = renderInlineRules(this.repository, ["personal", "company"]);

    const agentsFile = path.join(project, "AGENTS.md");
    const projectTemplate = [
      "# 项目级规范",
      "",
      "<!-- 在此添加项目特有规则，项目规则优先于通用规范。 -->",
      "",
      "（暂无项目特有规则）",
      "",
    ].join("\n");
    const expected = fs.existsSync(agentsFile) ? fs.readFileSync(agentsFile, "utf8") : null;
    const content = projectRulesContent(expected ?? projectTemplate, body);
    return { project, agentsFile, changes: [{ file: agentsFile, content, expected }] };
  }

  installProject(projectDir) {
    const { project, agentsFile, changes } = this.planProject(projectDir);
    const { content } = changes[0];
    const { issues } = checkProjectDocuments(project, this.codexHome, content);
    if (issues.length) {
      for (const issue of issues) this.output.warn?.(`[ERROR] ${issue} 未更改项目。`);
      return { project, agentsFile, errors: issues.length };
    }
    const guardFile = installProjectSupportFiles(this.repository, project, [], this.output, changes);
    const legacyConfig = path.join(project, ".codex", "config.toml");
    if (fs.existsSync(legacyConfig) && fs.readFileSync(legacyConfig, "utf8").includes(TOML_START)) {
      this.warnLegacyProjectMcp([legacyConfig]);
    }

    this.output.log(`Codex 项目接入完成: ${project}`);
    return { project, agentsFile, guardFile };
  }
}

module.exports = { CodexAdapter };
