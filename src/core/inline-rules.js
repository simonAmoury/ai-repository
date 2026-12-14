"use strict";

const { findBlock, removeManagedBlock, updateManagedBlock } = require("./managed-block");
const { generateHookMarkdown } = require("./hook-markdown");

function renderInlineRules(repository, order) {
  const body = ["# 通用规范（来自 ai-repository，优先级为项目 > 公司 > 个人）", ""];
  for (const layer of order) {
    const title = layer === "company" ? "公司规范" : "个人规范";
    const steering = repository.steering([layer]);
    if (!steering.length) continue;
    body.push(`## ${title}`, "");
    for (const entry of steering) body.push(entry.content.trim(), "");
  }
  const hookMarkdown = generateHookMarkdown(repository.hooks(order));
  if (hookMarkdown) body.push(hookMarkdown, "");
  return body.join("\n");
}

const RULES_START = "<!-- ai-repository:begin (自动生成，请勿手动编辑此区块) -->";
const RULES_END = "<!-- ai-repository:end -->";
const DEFAULT_DOC_BYTES = 32 * 1024;

function projectRulesContent(current, body) {
  const block = findBlock(current, RULES_START, RULES_END);
  // 兼容早期把整个托管区放在文件顶部的安装，优先留出手写项目规则的加载空间。
  if (block && current.slice(block.to).trim()) {
    current = removeManagedBlock(current, RULES_START, RULES_END);
    current = current.replace("<!-- 在此添加项目特有规则；项目规则优先于上方通用规范。 -->",
      "<!-- 在此添加项目特有规则，项目规则优先于通用规范。 -->");
  }
  return updateManagedBlock(current, RULES_START, RULES_END, body);
}

module.exports = { DEFAULT_DOC_BYTES, projectRulesContent, renderInlineRules, RULES_END, RULES_START };
