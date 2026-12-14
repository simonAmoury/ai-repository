"use strict";

const fs = require("node:fs");
const path = require("node:path");

// 共用同一份提示词。每个客户端的发现目录、角色格式和 Specify 集成各自独立。
const CLIENTS = {
  codex: {
    label: "Codex", extension: ".toml", instructions: "AGENTS.md",
    integration: "codex", invocation: "$speckit-*", skills: ".agents/skills",
  },
  claude: {
    label: "Claude Code", extension: ".md", instructions: "CLAUDE.md",
    integration: "claude", invocation: "/speckit-*", skills: ".claude/skills",
  },
  kiro: {
    label: "Kiro", extension: ".json", instructions: "steering/spec-kit.md",
    integration: "kiro-cli", invocation: "speckit-*", skills: ".kiro/skills",
  },
};

function sharedSources(root, name) {
  const personal = path.join(root, "personal");
  return [path.join(personal, name), path.join(personal, "codex", name)].filter((file) => fs.existsSync(file));
}

function specKitInstructions(root, client) {
  const [source] = sharedSources(root, "spec-kit.md");
  if (!source) return null;
  const { invocation, integration } = CLIENTS[client];
  const text = fs.readFileSync(source, "utf8");
  // 兼容迁移前写死了 Codex 命令的旧版约定。
  const template = source === path.join(root, "personal", "spec-kit.md") ? text
    : text.replaceAll("$speckit-*", "{{invocation}}")
      .replaceAll("ai-config.js codex skills", "ai-config.js {{client}} skills")
      .replaceAll("project's Codex integration", "project's {{integration}} integration");
  const body = template.replaceAll("{{invocation}}", () => invocation)
    .replaceAll("{{promptAlias}}", client === "kiro" ? " or a `/speckit.*` CLI prompt" : "")
    .replaceAll("{{client}}", client)
    .replaceAll("{{integration}}", client === "codex" ? "Codex" : integration);
  return { source, body };
}

module.exports = { CLIENTS, sharedSources, specKitInstructions };
