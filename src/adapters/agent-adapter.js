"use strict";

const fs = require("fs");
const path = require("path");
const { CLIENTS, sharedSources } = require("../core/client-profiles");
const { applyChanges, withLock } = require("../core/files");
const { planUserConfig, ROLES_MANIFEST } = require("../core/agent-user-config");
const { USER_SCOPES } = require("../core/user-rules");
const { planClientSpecKit } = require("../core/spec-kit");
const { installSkills } = require("../core/skill-installer");
const { applyJsonMcpServers, applyTomlMcpServers } = require("../core/user-mcp");

class AgentAdapter {
  constructor({ repository, homeDir, configDir, output = console, runSpecify }, client) {
    this.client = client;
    this.runSpecify = runSpecify;
    this.repository = repository;
    this.homeDir = homeDir;
    this.userDir = path.resolve(configDir || path.join(homeDir, "." + client));
    this.output = output;
  }

  planUserConfig(output, scope) {
    return planUserConfig(this.repository.root, this.userDir, this.client, output, { ...scope, homeDir: this.homeDir });
  }

  installSkillsAt(label, mode = "link", options = {}) {
    const destination = this.skillsDirectory();
    const result = installSkills(this.repository.skills(), destination, mode, this.repository.root, this.codexHome, options);
    this.output.log(`${label} Skills: ${destination}`);
    this.output.log(`  链接 ${result.linked.length} / 复制 ${result.copied.length} / 删除 ${result.removed.length} / 跳过 ${result.skipped.length}`);
    if (result.skipped.length) this.output.warn?.(`保留本机自定义或已修改的 Skills: ${result.skipped.join(", ")}`);
    for (const backup of result.backups) this.output.warn?.(`旧版 Skill 副本已备份: ${backup}`);
    return { destination, ...result };
  }

  // MCP 统一写入用户级配置，所有项目共用，不再生成项目级 MCP 文件。
  syncUserMcpAt(label, format) {
    const file = this.userMcpFile();
    const servers = this.repository.mcp().mcpServers || {};
    const apply = format === "toml" ? applyTomlMcpServers : applyJsonMcpServers;
    const missing = this.repository.missingMcpLayers();
    if (missing.length) this.output.warn?.(`缺少 ${missing.join(", ")} 层的 settings.json，保留未声明的连接`);
    const result = apply(file, servers, { preserveMissing: missing.length > 0 });
    this.output.log(result.changed
      ? `${label} 用户级 MCP 已更新: ${file}（${result.servers.join(", ") || "无"}；需重启 ${label} 生效）`
      : `${label} 用户级 MCP 已是最新: ${file}`);
    if (result.skipped.length) {
      this.output.warn?.(`以下 MCP 已由用户手写配置管理，未覆盖: ${result.skipped.join(", ")}`);
    }
    return result;
  }

  // 旧版本生成的项目级 MCP 会覆盖用户级同名 Server，只提示、不自动删除。
  warnLegacyProjectMcp(files) {
    for (const file of files) {
      this.output.warn?.(`检测到项目级 MCP 配置，会覆盖用户级同名 Server，如不再需要请手动清理: ${file}`);
    }
  }

  userMcpFile() {
    throw new Error("子类必须实现 userMcpFile()");
  }

  syncUserMcp() {
    throw new Error("子类必须实现 syncUserMcp()");
  }

  resolveProjectDir(projectDir) {
    const project = path.resolve(projectDir);
    if (!fs.existsSync(project) || !fs.statSync(project).isDirectory()) {
      throw new Error(`项目目录不存在: ${project}`);
    }
    return project;
  }

  skillsDirectory() {
    return path.join(this.userDir, "skills");
  }

  installSkillFiles() {
    throw new Error("子类必须实现 installSkillFiles()");
  }

  installSkills() {
    const userConfig = Object.fromEntries(USER_SCOPES.map((key) => [key, true]));
    return this.syncChanges({ skills: true, ...userConfig, settings: true, restore: true });
  }

  syncChanges(scope, settings = []) {
    if (!USER_SCOPES.some((key) => scope[key])) return this.publish(scope, settings);
    return withLock(path.join(this.userDir, ROLES_MANIFEST), () => {
      const files = this.planUserConfig(this.output, scope);
      const result = this.publish(scope, [...files, ...settings]);
      for (const { file, expected, content } of files) {
        if (expected !== content) this.output.log(`${CLIENTS[this.client].label} 用户配置已同步: ${file}`);
      }
      return result;
    });
  }

  publish(scope, files) {
    if (!scope.skills) return applyChanges(files);
    const options = { names: scope.skillNames, files };
    let official;
    if (scope.restore && sharedSources(this.repository.root, "spec-kit.md").length) {
      options.prepareExtra = (staging) => {
        official = planClientSpecKit(this.skillsDirectory(), staging, {
          output: this.output, run: this.runSpecify, client: this.client,
        });
        return official;
      };
    }
    const result = this.installSkillFiles(options);
    if (official?.changes.length) {
      this.output.log(`已补齐 Spec Kit Skills: ${official.changes.map(({ target }) => path.basename(target)).join(", ")}`);
    }
    if (official?.files.length) this.output.log(`已补齐 Kiro 提示词 ${official.files.length} 个`);
    return result;
  }

  installProject() {
    throw new Error("子类必须实现 installProject()");
  }
}

module.exports = { AgentAdapter };
