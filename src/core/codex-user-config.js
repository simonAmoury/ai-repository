"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { applyChanges, isRecord, readJsonObject, statIfPresent, withLock } = require("./files");
const { findBlock, updateManagedBlock } = require("./managed-block");
const { parseToml } = require("./mcp-toml");

const ROLES_MANIFEST = ".ai-repository-roles.json";
const hash = (text) => createHash("sha256").update(text).digest("hex");
const canonical = (text) => text.replace(/\r\n/g, "\n").trim();
const validRole = (name) => /^[a-zA-Z0-9_-]+$/.test(name);

function specKitSections(content) {
  return content.split(/(?=^#{1,2}[ \t]+)/m)
    .filter((section) => /^## GitHub Spec Kit[ \t]*(?:\r?\n|$)/.test(section));
}

function validateRole(content, name, file) {
  const role = parseToml(content, file);
  if (!validRole(name) || role.name !== name || [role.description, role.developer_instructions]
    .some((value) => typeof value !== "string" || !value.trim())) {
    throw new Error(`角色 name 必须匹配文件名，description 和 developer_instructions 不能为空: ${file}`);
  }
  return role;
}

function planFile(source, file, name, output, prior) {
  const spec = name === "spec-kit";
  const start = spec ? "<!-- ai-repository:spec-kit:begin -->" : `# ai-repository:${name}:begin`;
  const end = spec ? "<!-- ai-repository:spec-kit:end -->" : `# ai-repository:${name}:end`;
  const body = canonical(fs.readFileSync(source, "utf8"));
  if (!spec) validateRole(body, name, source);
  else if (specKitSections(body).length !== 1) throw new Error(`Spec Kit 约定缺少唯一章节: ${source}`);

  const stat = statIfPresent(file);
  if (stat && !stat.isFile()) {
    output.warn?.(`Codex 保留现有链接或目录，请核对配置: ${file}`);
    return null;
  }
  const expected = stat ? fs.readFileSync(file, "utf8") : null;
  const current = expected ?? "";
  const block = findBlock(current, start, end);
  const legacy = block ? [] : spec ? specKitSections(current) : current.trim() ? [current] : [];
  const updated = updateManagedBlock(current, start, end, body);
  let content = updated;
  if (legacy.length === 1 && canonical(legacy[0]) === body) {
    const eol = current.includes("\r\n") ? "\r\n" : "\n";
    const replacement = [start, body.replace(/\n/g, eol), end].join(eol);
    content = current.replace(legacy[0].trimEnd(), () => replacement);
  } else if (legacy.length || (block && prior && updated !== current
      && hash(current.slice(block.from, block.to)) !== prior.block)) {
    output.warn?.(`Codex 保留已有自定义配置，请手动核对: ${file}`);
    return null;
  }
  if (!spec) validateRole(content, name, file);
  const bounds = findBlock(content, start, end);
  return { file, content, expected, block: content.slice(bounds.from, bounds.to) };
}

function readRoles(file) {
  if (!statIfPresent(file)) return {};
  const old = readJsonObject(file);
  if (old.version !== 1 || old.generatedBy !== "ai-repository" || !isRecord(old.roles)
      || Object.entries(old.roles).some(([name, role]) => !validRole(name) || !isRecord(role)
        || !/^[a-f0-9]{64}$/.test(role.block))) {
    throw new Error(`Codex 角色安装清单无效: ${file}`);
  }
  return old.roles;
}

function planRoles(source, codexHome, manifest, output) {
  const changes = [];
  const previous = readRoles(manifest);
  const roles = Object.create(null);
  const target = (name) => path.join(codexHome, "agents", name + ".toml");
  const files = fs.readdirSync(source, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".toml")).map((entry) => entry.name).sort();
  for (const file of files) {
    const name = path.basename(file, ".toml");
    const prior = Object.hasOwn(previous, name) ? previous[name] : null;
    const plan = planFile(path.join(source, file), target(name), name, output, prior);
    if (plan) {
      changes.push(plan);
      roles[name] = { block: hash(plan.block) };
    } else if (prior) roles[name] = prior;
  }
  for (const [name, prior] of Object.entries(previous)) {
    if (files.includes(name + ".toml")) continue;
    const file = target(name);
    const stat = statIfPresent(file);
    if (!stat) continue;
    const expected = stat.isFile() ? fs.readFileSync(file, "utf8") : "";
    // 只有文件全部属于托管区且内容与上一次安装完全一致时才下架。
    if (expected && hash(expected.trim()) === prior.block) {
      changes.push({ file, expected, content: null });
    } else {
      output.warn?.(`角色已下架，保留本机自定义文件: ${file}`);
      roles[name] = prior;
    }
  }
  const content = JSON.stringify({ version: 1, generatedBy: "ai-repository", roles }, null, 2) + "\n";
  return [...changes, { file: manifest, content }];
}

function planCodexUserConfig(repositoryRoot, codexHome, output, { roles = true, specKit = true } = {}) {
  const source = path.join(repositoryRoot, "personal", "codex");
  const roleDir = path.join(source, "agents");
  const spec = path.join(source, "spec-kit.md");
  const changes = [];
  if (specKit && fs.existsSync(spec)) {
    const item = planFile(spec, path.join(codexHome, "AGENTS.md"), "spec-kit", output);
    if (item) changes.push(item);
  }
  if (roles && fs.existsSync(roleDir)) {
    changes.push(...planRoles(roleDir, codexHome, path.join(codexHome, ROLES_MANIFEST), output));
  }
  return changes;
}

function installCodexUserConfig(repositoryRoot, codexHome, output = console, scope) {
  return withLock(path.join(codexHome, ROLES_MANIFEST), () => {
    const changes = planCodexUserConfig(repositoryRoot, codexHome, output, scope);
    for (const file of applyChanges(changes)) output.log(`Codex 用户配置已同步: ${file}`);
  });
}

module.exports = { installCodexUserConfig, planCodexUserConfig, ROLES_MANIFEST, validateRole };
