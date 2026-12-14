"use strict";

const fs = require("fs");
const path = require("path");
const { AgentAdapter } = require("./agent-adapter");
const { applyChanges } = require("../core/files");
const { DEFAULT_DOC_BYTES, projectRulesContent, renderInlineRules } = require("../core/inline-rules");
const { installProjectSupportFiles } = require("../core/project-support");
const { TOML_START } = require("../core/user-mcp");
const { restoreSpecKit } = require("../core/spec-kit");
const { installCodexUserConfig } = require("../core/codex-user-config");

class CodexAdapter extends AgentAdapter {
  constructor(options) {
    super(options);
    this.runSpecify = options.runSpecify;
    this.codexHome = options.codexHome || path.join(this.homeDir, ".codex");
  }

  skillsDirectory() {
    return path.join(this.homeDir, ".agents", "skills");
  }

  userMcpFile() {
    return path.join(this.codexHome, "config.toml");
  }

  installSkillFiles() {
    return this.installSkillsAt("Codex");
  }

  syncUserConfig(scope) {
    return installCodexUserConfig(this.repository.root, this.codexHome, this.output, scope);
  }

  installSkills() {
    this.syncUserConfig();
    const result = this.installSkillFiles();
    if (fs.existsSync(path.join(this.repository.root, "personal", "codex", "spec-kit.md"))) {
      restoreSpecKit(result.destination, this.output, this.runSpecify);
    }
    return result;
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
    const bytes = Buffer.byteLength(content);
    if (bytes > DEFAULT_DOC_BYTES) {
      this.output.warn?.(`AGENTS.md 共 ${bytes} 字节，超过默认 32 KiB，请精简或核对 project_doc_max_bytes。`);
    }
    applyChanges(changes);

    const guardFile = installProjectSupportFiles(this.repository, project, [], this.output);
    const legacyConfig = path.join(project, ".codex", "config.toml");
    if (fs.existsSync(legacyConfig) && fs.readFileSync(legacyConfig, "utf8").includes(TOML_START)) {
      this.warnLegacyProjectMcp([legacyConfig]);
    }

    this.output.log(`Codex 项目接入完成: ${project}`);
    return { project, agentsFile, guardFile };
  }
}

module.exports = { CodexAdapter };
