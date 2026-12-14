"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { applyChanges, isRecord, readJsonObject, readTextIfPresent, statIfPresent, withLock } = require("./files");
const { findBlock, updateManagedBlock } = require("./managed-block");
const { parseToml } = require("./mcp-toml");
const { planUserMemory } = require("./user-memory");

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

function planFile(source, file, name, output, prior, unverified) {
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
  if (!spec && block && !prior && updated !== current) {
    unverified(`角色清单缺少该托管区的摘要，保留与仓库不同的文件，请手动核对: ${file}`);
    return null;
  }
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

function readRoles(file, source) {
  if (source === null) return {};
  const old = readJsonObject(file, { source });
  if (old.version !== 1 || old.generatedBy !== "ai-repository" || !isRecord(old.roles)
      || Object.entries(old.roles).some(([name, role]) => !validRole(name) || !isRecord(role)
        || !/^[a-f0-9]{64}$/.test(role.block))) {
    throw new Error(`Codex 角色安装清单无效: ${file}`);
  }
  return old.roles;
}

function planRoles(source, codexHome, manifest, output, roleNames, unverified) {
  const changes = [];
  const expectedManifest = readTextIfPresent(manifest);
  const previous = readRoles(manifest, expectedManifest);
  const roles = Object.create(null);
  const target = (name) => path.join(codexHome, "agents", name + ".toml");
  const selected = (name) => !roleNames || roleNames.has(name);
  // Git 不保存空目录。最后一个角色下架后仍须检查已登记文件的内容。
  const entries = statIfPresent(source) ? fs.readdirSync(source, { withFileTypes: true }) : [];
  const files = new Set(entries.filter((entry) => entry.isFile() && entry.name.endsWith(".toml"))
    .map((entry) => entry.name).sort());
  for (const file of files) {
    const name = path.basename(file, ".toml");
    if (!selected(name)) continue;
    const prior = Object.hasOwn(previous, name) ? previous[name] : null;
    const plan = planFile(path.join(source, file), target(name), name, output, prior, unverified);
    if (plan) {
      changes.push(plan);
      roles[name] = { block: hash(plan.block) };
    } else if (prior) roles[name] = prior;
  }
  for (const [name, prior] of Object.entries(previous)) {
    if (!selected(name)) {
      roles[name] = prior;
      continue;
    }
    if (files.has(name + ".toml")) continue;
    const file = target(name);
    const stat = statIfPresent(file);
    if (!stat) continue;
    const expected = stat.isFile() ? fs.readFileSync(file, "utf8") : "";
    // 只有文件全部属于托管区且内容与上一次安装完全一致时才下架。
    const caseCollision = process.platform === "win32" && [...files].some((other) => other.toLowerCase() === (name + ".toml").toLowerCase());
    if (!caseCollision && expected && hash(expected.trim()) === prior.block) {
      changes.push({ file, expected, content: null });
    } else {
      output.warn?.(`角色已下架，保留本机自定义文件: ${file}`);
      roles[name] = prior;
    }
  }
  // 摘要丢失时，即使标记完整也无法确认是否被用户改过，不能据此删除或重新接管。
  const installed = path.join(codexHome, "agents");
  if (statIfPresent(installed)) {
    for (const entry of fs.readdirSync(installed, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".toml") || files.has(entry.name)) continue;
      const name = path.basename(entry.name, ".toml");
      if (!validRole(name) || !selected(name) || Object.hasOwn(previous, name)) continue;
      const file = target(name);
      if (fs.readFileSync(file, "utf8").includes(`# ai-repository:${name}:begin`)) {
        unverified(`角色清单和仓库均缺少该角色，已保留带托管标记的文件，请手动核对: ${file}`);
      }
    }
  }
  if (expectedManifest === null && !statIfPresent(source)) return [];
  const ordered = Object.fromEntries(Object.keys(roles).sort().map((name) => [name, roles[name]]));
  const content = JSON.stringify({ version: 1, generatedBy: "ai-repository", roles: ordered }, null, 2) + "\n";
  return [...changes, { file: manifest, content, expected: expectedManifest }];
}

function planCodexUserConfig(repositoryRoot, codexHome, output, { roles = true, specKit = true, memory = true, roleNames, unverified = (msg) => output.warn?.(msg) } = {}) {
  const source = path.join(repositoryRoot, "personal", "codex");
  const roleDir = path.join(source, "agents");
  const spec = path.join(source, "spec-kit.md");
  const changes = [];
  const file = path.join(codexHome, "AGENTS.md");
  let instructions = specKit && fs.existsSync(spec) ? planFile(spec, file, "spec-kit", output) : null;
  if (memory) instructions = planUserMemory(repositoryRoot, file, output, instructions);
  if (instructions) changes.push(instructions);
  const manifest = path.join(codexHome, ROLES_MANIFEST);
  if (roles) {
    changes.push(...planRoles(roleDir, codexHome, manifest, output, roleNames, unverified));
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
