"use strict";

const toml = require("../vendor/smol-toml-1.9.1.cjs");
const { isRecord } = require("./files");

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

module.exports = { parseServers, parseToml, renderMcpServers };
