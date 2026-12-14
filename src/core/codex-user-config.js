"use strict";

const path = require("node:path");
const { applyChanges, withLock } = require("./files");
const { planUserConfig, ROLES_MANIFEST, validateRole } = require("./agent-user-config");

// 兼容直接调用 Codex 用户配置接口的旧脚本。
function planCodexUserConfig(repositoryRoot, codexHome, output, scope) {
  return planUserConfig(repositoryRoot, codexHome, "codex", output, scope);
}

function installCodexUserConfig(repositoryRoot, codexHome, output = console, scope) {
  return withLock(path.join(codexHome, ROLES_MANIFEST), () => {
    const changes = planCodexUserConfig(repositoryRoot, codexHome, output, scope);
    for (const file of applyChanges(changes)) output.log(`Codex 用户配置已同步: ${file}`);
  });
}

module.exports = { installCodexUserConfig, planCodexUserConfig, ROLES_MANIFEST, validateRole };
