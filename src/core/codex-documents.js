"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { readTextIfPresent } = require("./files");
const { DEFAULT_DOC_BYTES } = require("./inline-rules");
const { parseToml } = require("./mcp-toml");

function readConfig(dir) {
  const file = path.join(dir, "config.toml");
  const text = readTextIfPresent(file);
  return text === null ? {} : parseToml(text, file);
}

function fileNames(config, key, fallback) {
  const names = config[key] ?? fallback;
  if (!Array.isArray(names) || names.some((name) => typeof name !== "string" || name.includes("\0"))) {
    throw new Error(`请检查 Codex ${key}，应为字符串数组`);
  }
  if (key === "project_root_markers") return names;
  // 备用文档只接受当前目录下的文件名。Codex 会略过带路径的候选项。
  return names.filter((name) => name && name !== "." && name !== ".." && !/[\\/]/.test(name) && !path.isAbsolute(name));
}

function projectChain(dir, markers) {
  const dirs = [];
  for (;;) {
    dirs.push(dir);
    if (markers.some((marker) => fs.existsSync(path.resolve(dir, marker)))) return dirs.reverse();
    if (path.dirname(dir) === dir) return [dirs[0]];
    dir = path.dirname(dir);
  }
}

// Codex 按目录选择一个文件。仅空白的文件不占用额度，也不再回退到同级普通文件。
function parentBytes(dir, names, remaining) {
  if (remaining <= 0) return 0;
  for (const name of names) {
    const file = path.join(dir, name);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    const size = Math.min(stat.size, remaining);
    const buffer = Buffer.alloc(Math.min(size, 8192));
    const fd = fs.openSync(file, "r");
    try {
      for (let offset = 0; offset < size;) {
        const count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, size - offset), offset);
        if (!count) break;
        if (buffer.toString("utf8", 0, count).trim()) return stat.size;
        offset += count;
      }
    } finally {
      fs.closeSync(fd);
    }
    return 0;
  }
  return 0;
}

function checkProjectDocuments(project, codexHome, content) {
  const user = readConfig(codexHome);
  const cwd = path.resolve(project);
  const dirs = projectChain(cwd, fileNames(user, "project_root_markers", [".git"]));
  // 文档根标记可自定义，信任设置却按精确目录和 Git 根目录解析。
  const gitRoot = projectChain(cwd, [".git"])[0];
  const projects = Object.entries(user.projects ?? {}).filter(([key]) => path.isAbsolute(key));
  const trust = (dir) => projects.find(([key]) => !path.relative(key, dir))?.[1]?.trust_level;
  const gitTrust = fs.existsSync(path.join(gitRoot, ".git")) ? trust(gitRoot) : undefined;
  const config = { ...user };
  for (const dir of dirs) {
    if ((trust(dir) ?? gitTrust) === "trusted") Object.assign(config, readConfig(path.join(dir, ".codex")));
  }
  const limit = config.project_doc_max_bytes ?? DEFAULT_DOC_BYTES;
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error("project_doc_max_bytes 必须是非负整数");
  const bytes = Buffer.byteLength(content);
  if ((trust(cwd) ?? gitTrust) === "untrusted") {
    return { bytes, parents: 0, limit, issues: ["Codex 将该项目标记为 untrusted，不会加载项目规则。已保留原有信任设置。"] };
  }
  const names = ["AGENTS.override.md", "AGENTS.md", ...fileNames(config, "project_doc_fallback_filenames", [])];
  let parents = 0;
  for (const dir of dirs.slice(0, -1)) parents += parentBytes(dir, names, limit - parents);
  const issues = [];
  const override = path.join(project, "AGENTS.override.md");
  if (fs.statSync(override, { throwIfNoEntry: false })?.isFile()) {
    issues.push(`${override} 优先于同级 AGENTS.md，即使文件为空也会遮挡项目规则，请先核对并合并。`);
  }
  if (bytes + parents > limit || limit === 0) {
    issues.push(`上级规则 ${parents} 字节，项目 AGENTS.md ${bytes} 字节，无法在 project_doc_max_bytes = ${limit} 内完整加载。请精简规则或提高限额。`);
  }
  return { bytes, parents, limit, issues };
}

module.exports = { checkProjectDocuments };
