"use strict";

const fs = require("fs");
const path = require("path");
const { isRecord, readJsonObject } = require("./files");
const { USER_RULES } = require("./user-rules");
const { validateMcp } = require("./mcp-config");

function listFiles(dir, suffix) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith(suffix))
    .sort()
    .map((name) => path.join(dir, name));
}

// 按命令读取所需配置。无关的本地设置损坏不应阻断查询记忆或安装项目规则。
function loadLayer(root, layer) {
  const dir = path.join(root, layer);
  const settings = path.join(dir, "claude", "user-settings.json");
  const realMcp = path.join(dir, "mcp", "settings.json");
  const skillsDir = path.join(dir, "skills");
  return {
    get steering() {
      return listFiles(path.join(dir, "rules", "steering"), ".md")
        .filter((file) => !USER_RULES.some((rule) => file === path.join(root, rule.source)))
        .map((file) => ({ layer, file, name: path.basename(file), content: fs.readFileSync(file, "utf8") }));
    },
    get hooks() {
      return listFiles(path.join(dir, "rules", "hooks"), ".rule.json")
        .map((file) => ({ layer, file, name: path.basename(file), value: readJsonObject(file) }));
    },
    get skills() {
      if (!fs.existsSync(skillsDir)) return [];
      return fs.readdirSync(skillsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((entry) => ({ layer, name: entry.name, dir: path.join(skillsDir, entry.name) }));
    },
    get mcpFile() {
      return fs.existsSync(realMcp) ? realMcp : null;
    },
    get mcp() {
      return this.mcpFile ? validateMcp(readJsonObject(realMcp), realMcp) : { mcpServers: {} };
    },
    get claudeUserSettings() {
      if (!fs.existsSync(settings)) return {};
      const value = readJsonObject(settings);
      if ("env" in value && (!isRecord(value.env) || Object.values(value.env).some((v) => typeof v !== "string"))) {
        throw new Error(`env 必须是字符串键值对: ${settings}`);
      }
      if (["model", "hooks"].some((key) => key in value)
          || ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"].some((key) => key in (value.env || {}))) {
        throw new Error(`拒绝从仓库覆盖 Claude 本机密钥、model 或 hooks: ${settings}`);
      }
      return value;
    },
  };
}

class RepositoryConfig {
  constructor(root) {
    this.root = path.resolve(root);
    this.layers = {
      personal: loadLayer(this.root, "personal"),
      company: loadLayer(this.root, "company"),
    };
  }

  steering(order = ["personal", "company"]) {
    return order.flatMap((layer) => this.layers[layer].steering);
  }

  hooks(order = ["personal", "company"]) {
    return order.flatMap((layer) => this.layers[layer].hooks);
  }

  missingMcpLayers() {
    return Object.keys(this.layers).filter((name) => !this.layers[name].mcpFile);
  }

  mcp() {
    if (this.missingMcpLayers().length === 2) {
      throw new Error("缺少 mcp/settings.json，请执行 node scripts/ai-config.js mcp init 并填写真实配置");
    }
    const personal = this.layers.personal.mcp.mcpServers || {};
    const company = this.layers.company.mcp.mcpServers || {};
    return { mcpServers: { ...personal, ...company } };
  }

  skills() {
    const merged = new Map();
    for (const skill of this.layers.personal.skills) merged.set(skill.name, skill);
    for (const skill of this.layers.company.skills) merged.set(skill.name, skill);
    return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  claudeUserSettings() {
    const personal = this.layers.personal.claudeUserSettings;
    const company = this.layers.company.claudeUserSettings;
    const merged = { ...personal, ...company };
    if (personal.env || company.env) merged.env = { ...personal.env, ...company.env };
    return merged;
  }

  sqlGuardTemplate() {
    const candidates = [
      path.join(this.root, "company", "rules", "hooks", "sql-guard.template.json"),
      path.join(this.root, "personal", "rules", "hooks", "sql-guard.template.json"),
    ];
    return candidates.find((file) => fs.existsSync(file)) || null;
  }
}

module.exports = { RepositoryConfig };
