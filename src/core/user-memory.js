"use strict";

const path = require("node:path");
const { readTextIfPresent, statIfPresent } = require("./files");
const { updateManagedBlock } = require("./managed-block");

const MEMORY_RULE = "personal/rules/steering/memory-sync.md";

function planUserMemory(root, file, output, previous) {
  const body = readTextIfPresent(path.join(root, MEMORY_RULE));
  if (!body?.trim()) return previous;
  const stat = statIfPresent(file);
  if (stat && !stat.isFile()) {
    output.warn?.("保留链接或目录，请手动核对长期记忆规则: " + file);
    return previous;
  }
  // Codex 和 Claude 的记忆规则与 Spec Kit 共用用户指令文件，合并后只提交一次写入。
  const expected = previous ? previous.expected : readTextIfPresent(file);
  const content = updateManagedBlock(previous?.content ?? expected ?? "",
    "<!-- ai-repository:memory-sync:begin -->", "<!-- ai-repository:memory-sync:end -->", body);
  return { file, expected, content };
}

module.exports = { MEMORY_RULE, planUserMemory };
