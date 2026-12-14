"use strict";

const path = require("node:path");
const { readTextIfPresent, statIfPresent } = require("./files");
const { updateManagedBlock } = require("./managed-block");

const USER_RULES = [
  { scope: "memory", name: "memory-sync", label: "长期记忆规则" },
  { scope: "workflow", name: "agent-workflow", label: "Agent 协作规则" },
].map((rule) => ({ ...rule, source: `personal/rules/steering/${rule.name}.md` }));

const USER_SCOPES = ["roles", "specKit", ...USER_RULES.map((rule) => rule.scope)];

function planUserRule(root, rule, file, output, previous) {
  const body = readTextIfPresent(path.join(root, rule.source));
  if (!body?.trim()) return previous;
  const stat = statIfPresent(file);
  if (stat && !stat.isFile()) {
    output.warn?.(`保留链接或目录，请手动核对${rule.label}: ${file}`);
    return previous;
  }
  // Codex 和 Claude 的规则与 Spec Kit 共用用户指令文件，合并后只提交一次写入。
  const expected = previous ? previous.expected : readTextIfPresent(file);
  const content = updateManagedBlock(previous?.content ?? expected ?? "",
    `<!-- ai-repository:${rule.name}:begin -->`, `<!-- ai-repository:${rule.name}:end -->`, body);
  return { file, expected, content };
}

module.exports = { USER_RULES, USER_SCOPES, planUserRule };
