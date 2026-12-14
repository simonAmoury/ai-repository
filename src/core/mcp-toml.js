"use strict";

const toml = require("../vendor/smol-toml-1.9.1.cjs");
const path = require("node:path");
const { isRecord } = require("./files");
const { stringList, validateServerFields } = require("./mcp-config");

function parseToml(content, file = "TOML") {
  try {
    return toml.parse(content.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(`TOML 无法解析，请检查语法、表名或重复定义: ${file}`);
  }
}

function parseServers(content, file) {
  const { mcp_servers: servers = {} } = parseToml(content, file);
  if (!isRecord(servers) || !Object.values(servers).every(isRecord)) {
    throw new Error(`mcp_servers 必须是配置表: ${file}`);
  }
  return servers;
}

// 语法正确的 TOML 仍可能被 Codex 的传输配置拒绝。校验转换后的最终配置，
// 包括手写和从旧托管区保留下来的连接，不将 Codex 限制施加给 JSON 客户端。
function validateCodexServers(servers, file) {
  const localOnly = ["args", "cwd", "env", "env_vars"];
  const httpOnly = ["http_headers", "env_http_headers", "http_headers_helper", "http_headers_helper_env_vars",
    "bearer_token_env_var", "oauth_resource", "oauth", "auth"];
  for (const [name, server] of Object.entries(servers)) {
    const fail = (field) => { throw new Error(`Codex MCP ${name} 的 ${field} 与传输类型或字段格式不符: ${file}`); };
    validateServerFields(server, fail);
    const local = Object.hasOwn(server, "command");
    for (const key of [...(local ? httpOnly : localOnly), "bearer_token"]) {
      if (Object.hasOwn(server, key)) fail(key);
    }
    for (const key of ["cwd", "bearer_token_env_var", "oauth_resource", "name", "environment_id", "http_headers_helper"]) {
      if (Object.hasOwn(server, key) && typeof server[key] !== "string") fail(key);
    }
    for (const key of ["scopes", "omit_tools_from", "http_headers_helper_env_vars"]) {
      if (key in server && !stringList(server[key])) fail(key);
    }
    if ("http_headers_helper_env_vars" in server && !path.isAbsolute(server.http_headers_helper ?? "")) fail("http_headers_helper");
    if ("supports_parallel_tool_calls" in server && typeof server.supports_parallel_tool_calls !== "boolean") {
      fail("supports_parallel_tool_calls");
    }
    if ("startup_timeout_ms" in server && !Number.isSafeInteger(server.startup_timeout_ms)) fail("startup_timeout_ms");
    const maxBytes = server.tool_input_schema_max_bytes;
    if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) fail("tool_input_schema_max_bytes");
    if ("tools" in server && (!isRecord(server.tools) || !Object.values(server.tools).every(isRecord))) fail("tools");
  }
}

function codexFields(config) {
  // Codex 通过 command / url 判断传输类型。保留其他设置及其原本的数据类型。
  const { type, disabled, headers, ...fields } = config;
  if (disabled !== undefined && fields.enabled === undefined) fields.enabled = !disabled;
  if (headers !== undefined && fields.http_headers === undefined) fields.http_headers = headers;
  return fields;
}

function renderMcpServers(servers, existingContent = "", file) {
  const existing = parseServers(existingContent, file);
  const skipped = [];
  const desired = Object.create(null);
  for (const name of Object.keys(servers).sort()) {
    if (Object.hasOwn(existing, name)) skipped.push(name);
    else desired[name] = codexFields(servers[name]);
  }
  let text = "";
  if (Object.keys(desired).length) {
    try {
      text = toml.stringify({ mcp_servers: desired }).trimEnd();
    } catch {
      throw new Error(`MCP 配置无法转换为 TOML，请核对字段类型: ${file}`);
    }
  }
  return { text, skipped };
}

module.exports = { parseServers, parseToml, renderMcpServers, validateCodexServers };
