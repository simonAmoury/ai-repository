"use strict";

const path = require("node:path");
const { readTextIfPresent, statIfPresent } = require("./files");
const { findBlock, removeManagedBlock, updateManagedBlock } = require("./managed-block");
const { CLIENTS, specKitInstructions } = require("./client-profiles");

const USER_RULES = [
  { scope: "memory", name: "memory-sync", label: "长期记忆规则" },
  { scope: "workflow", name: "agent-workflow", label: "Agent 协作规则" },
].map((rule) => ({ ...rule, source: `personal/rules/steering/${rule.name}.md` }));

const SPEC = { scope: "specKit", name: "spec-kit", label: "Spec Kit 约定" };
const INSTRUCTIONS = [SPEC, ...USER_RULES];
const USER_SCOPES = ["roles", ...INSTRUCTIONS.map((rule) => rule.scope)];
const markers = (name) => [`<!-- ai-repository:${name}:begin -->`, `<!-- ai-repository:${name}:end -->`];

// 同一入口的各托管区必须相互独立，定向更新时也不能吞掉其他区块。
function checkBlocks(text) {
  const blocks = INSTRUCTIONS.map(({ name }) => findBlock(text, ...markers(name)))
    .filter(Boolean).sort((a, b) => a.from - b.from);
  if (blocks.some((block, i) => i > 0 && block.from < blocks[i - 1].to)) {
    throw new Error("用户指令托管区嵌套或交叉，请核对各区块的起止标记");
  }
}

function specKitSections(content) {
  return content.split(/(?=^#{1,2}[ \t]+)/m)
    .filter((section) => /^## GitHub Spec Kit[ \t]*(?:\r?\n|$)/.test(section));
}

function planUserRule(root, rule, file, output, previous, client) {
  const spec = rule === SPEC;
  const template = spec && specKitInstructions(root, client);
  const source = spec ? template?.source : path.join(root, rule.source);
  const body = spec ? template?.body ?? null : readTextIfPresent(source);
  if (body !== null && !body.trim()) throw new Error(`${rule.label}源文件为空: ${source}`);
  if (spec && body !== null && specKitSections(body.trim()).length !== 1) {
    throw new Error(`Spec Kit 约定缺少唯一章节: ${source}`);
  }

  const stat = statIfPresent(file);
  if (stat && !stat.isFile()) {
    output.warn?.(`保留链接或目录，请手动核对${rule.label}: ${file}`);
    return previous;
  }
  const expected = previous ? previous.expected : readTextIfPresent(file);
  const current = (previous ? previous.content : expected) ?? "";
  checkBlocks(current);
  const [start, end] = markers(rule.name);
  const block = findBlock(current, start, end);
  if (body === null) {
    if (!block) return previous;
    const rest = removeManagedBlock(current, start, end);
    return { file, expected, content: rest.trim() ? rest : null };
  }

  const legacy = spec && !block ? specKitSections(current) : [];
  const canonical = (text) => text.replace(/\r\n/g, "\n").trim();
  let content;
  if (!legacy.length) {
    content = updateManagedBlock(current, start, end, body);
  } else if (legacy.length === 1 && canonical(legacy[0]) === canonical(body)) {
    const eol = current.includes("\r\n") ? "\r\n" : "\n";
    const wrapped = [start, canonical(body).replace(/\n/g, eol), end].join(eol);
    content = current.replace(legacy[0].trimEnd(), () => wrapped);
  } else {
    output.warn?.(`保留已有自定义配置，请手动核对: ${file}`);
    return previous;
  }
  checkBlocks(content);
  return { file, expected, content };
}

function planUserRules(root, userDir, client, output, scope) {
  // Codex 和 Claude 共用一个入口，多个变更只能生成一次写入。Kiro 按规则分文件。
  const changes = new Map();
  for (const rule of INSTRUCTIONS) {
    if (scope && !scope[rule.scope]) continue;
    const file = client === "kiro" && rule !== SPEC
      ? path.join(userDir, "steering", `ai-repository-${rule.scope}.md`)
      : path.join(userDir, CLIENTS[client].instructions);
    try {
      const plan = planUserRule(root, rule, file, output, changes.get(file), client);
      if (plan) changes.set(file, plan);
    } catch (cause) {
      throw new Error(`无法同步 ${file}，${cause.message}`, { cause });
    }
  }
  return [...changes.values()];
}

module.exports = { USER_RULES, USER_SCOPES, planUserRule, planUserRules };
