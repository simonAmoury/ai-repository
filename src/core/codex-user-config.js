"use strict";

const path = require("node:path");
const { applyChanges, withLock } = require("./files");
const { planUserConfig, ROLES_MANIFEST, validateRole } = require("./agent-user-config");

// 兼容直接调用 Codex 用户配置接口的旧脚本。
function planCodexUserConfig(repositoryRoot, codexHome, output, scope = {}) {
  // 旧接口允许只排除部分配置。保留旧的缺省值，不让旧调用意外写入新增的协作规则。
  if (!Object.hasOwn(scope, "workflow") && ["roles", "specKit", "memory"].some((key) => Object.hasOwn(scope, key))) {
    scope = { roles: true, specKit: true, memory: true, workflow: false, ...scope };
  }
  return planUserConfig(repositoryRoot, codexHome, "codex", output, scope);
}

function installCodexUserConfig(repositoryRoot, codexHome, output = console, scope) {
  return withLock(path.join(codexHome, ROLES_MANIFEST), () => {
    const changes = planCodexUserConfig(repositoryRoot, codexHome, output, scope);
    for (const file of applyChanges(changes)) output.log(`Codex 用户配置已同步: ${file}`);
  });
}

module.exports = { installCodexUserConfig, planCodexUserConfig, ROLES_MANIFEST, validateRole };
