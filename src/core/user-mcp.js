"use strict";

const { isDeepStrictEqual } = require("node:util");
const { atomicWrite, isRecord, readJsonObject, readTextIfPresent, withLock } = require("./files");
const { findBlock, removeManagedBlock, updateManagedBlock } = require("./managed-block");
const { parseServers, parseToml, renderMcpServers, validateCodexServers } = require("./mcp-toml");

const TOML_START = "# ai-repository:mcp:begin";
const TOML_END = "# ai-repository:mcp:end";

function planJsonMcp(file, servers, source = readTextIfPresent(file)) {
  const current = readJsonObject(file, { optional: true, source });
  if ("mcpServers" in current && !isRecord(current.mcpServers)) {
    throw new Error(`mcpServers 必须是对象: ${file}`);
  }
  const merged = { ...current, mcpServers: { ...current.mcpServers, ...servers } };
  return {
    content: JSON.stringify(merged, null, 2) + "\n",
    changed: !isDeepStrictEqual(merged, current),
    servers: Object.keys(servers).sort(), skipped: [],
  };
}

function planTomlMcp(file, servers, { preserveMissing = false } = {}, source = readTextIfPresent(file)) {
  const current = source ?? "";
  const block = findBlock(current, TOML_START, TOML_END);
  const unmanaged = removeManagedBlock(current, TOML_START, TOML_END);
  const previous = parseServers(current, file);
  const manual = parseServers(unmanaged, file);
  let desired = servers;
  if (block) {
    const managed = parseToml(current.slice(block.from, block.to), file);
    const { mcp_servers: old, ...outside } = parseToml(current, file);
    const { mcp_servers: user, ...retained } = parseToml(unmanaged, file);
    if (Object.keys(managed).some((key) => key !== "mcp_servers")
        || !isDeepStrictEqual(outside, retained)) {
      throw new Error(`MCP 标记包含非托管设置或位于字符串内: ${file}`);
    }
    if (preserveMissing) desired = { ...managed.mcp_servers, ...servers };
  }
  const rendered = renderMcpServers(desired, unmanaged, file);
  const content = updateManagedBlock(current, TOML_START, TOML_END, rendered.text || "# 无需生成的 MCP Server");
  const next = parseServers(content, file);
  validateCodexServers(next, file);
  const written = Object.keys(desired).filter((name) => !rendered.skipped.includes(name)).sort();
  if (written.some((name) => !Object.hasOwn(next, name))
      || Object.keys(manual).some((name) => !isDeepStrictEqual(previous[name], next[name]))) {
    throw new Error(`同步会改变手写的 MCP 配置，已中止: ${file}`);
  }
  // 不为纯格式差异重写旧版托管区，例如原来使用内联 env 表的配置。
  const changed = content !== current && (!block || !isDeepStrictEqual(parseToml(current, file), parseToml(content, file)));
  return { content: changed ? content : current, changed, servers: written, skipped: rendered.skipped };
}

function applyPlan(file, plan) {
  return withLock(file, () => {
    const expected = readTextIfPresent(file);
    const { content, ...result } = plan(expected);
    if (result.changed) atomicWrite(file, content, { expected });
    return { file, ...result };
  });
}

function applyJsonMcpServers(file, servers) {
  return applyPlan(file, (source) => planJsonMcp(file, servers, source));
}

function applyTomlMcpServers(file, servers, options) {
  return applyPlan(file, (source) => planTomlMcp(file, servers, options, source));
}

module.exports = { applyJsonMcpServers, applyTomlMcpServers, planJsonMcp, planTomlMcp, TOML_END, TOML_START };
