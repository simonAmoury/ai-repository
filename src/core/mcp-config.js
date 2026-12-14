"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isRecord, readJsonObject, writeTextIfMissing } = require("./files");

const nonempty = (value) => typeof value === "string" && value.trim().length > 0;
const stringMap = (value) => isRecord(value) && Object.values(value).every((v) => typeof v === "string");
const stringList = (value) => Array.isArray(value) && value.every((v) => typeof v === "string");

function validEnvVar(item) {
  return typeof item === "string" || (isRecord(item) && typeof item.name === "string"
    && Object.keys(item).every((key) => key === "name" || key === "source")
    && [undefined, "local", "remote"].includes(item.source));
}

function validateServerFields(server, fail) {
  if (Object.hasOwn(server, "command") === Object.hasOwn(server, "url")
      || !nonempty(server.command ?? server.url)) fail("command / url");
  for (const key of ["args", "enabled_tools", "disabled_tools"]) {
    if (key in server && !stringList(server[key])) fail(key);
  }
  if ("env_vars" in server && (!Array.isArray(server.env_vars) || !server.env_vars.every(validEnvVar))) fail("env_vars");
  for (const key of ["env", "headers", "http_headers", "env_http_headers"]) {
    if (key in server && !stringMap(server[key])) fail(key);
  }
  for (const key of ["enabled", "disabled", "required"]) {
    if (key in server && typeof server[key] !== "boolean") fail(key);
  }
  for (const key of ["startup_timeout_sec", "tool_timeout_sec", "startup_timeout_ms"]) {
    if (key in server && (!Number.isFinite(server[key]) || server[key] < 0)) fail(key);
  }
}

function validateMcp(config, file) {
  if (!isRecord(config.mcpServers)) throw new Error(`mcpServers 必须是对象: ${file}`);
  for (const [name, server] of Object.entries(config.mcpServers)) {
    if (!nonempty(name) || /[\r\n]/.test(name) || !isRecord(server)) {
      throw new Error(`无效的 MCP Server: ${file}`);
    }
    const fail = (field) => { throw new Error(`MCP ${name} 的 ${field} 无效: ${file}`); };
    if (/<your[-_][^<>]+>/i.test(JSON.stringify(server))) {
      throw new Error(`MCP ${name} 仍含模板占位符，请先填写 ${file}`);
    }
    validateServerFields(server, fail);
  }
  return config;
}

function initMcp(root, homeDir, output = console) {
  let found = false;
  for (const layer of ["personal", "company"]) {
    const dir = path.join(root, layer, "mcp");
    const file = path.join(dir, "settings.json");
    const template = path.join(dir, "settings.template.json");
    if (!fs.existsSync(template)) continue;
    found = true;
    const config = readJsonObject(template);
    const home = path.resolve(homeDir).replace(/\\/g, "/");
    for (const server of Object.values(config.mcpServers)) {
      if (server.command) server.command = server.command.replaceAll("<your-home>", () => home);
    }
    const created = writeTextIfMissing(file, JSON.stringify(config, null, 2));
    output.log(`${created ? "已初始化" : "保留已有文件"}: ${file}`);
  }
  if (!found) throw new Error("未找到 mcp/settings.template.json");
  output.log("请填写占位符，删除不需要的 Server，核对可执行路径后执行 <agent> mcp。");
}

module.exports = { initMcp, stringList, validateMcp, validateServerFields };
