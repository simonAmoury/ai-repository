"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { isRecord, readJsonObject, readTextIfPresent, statIfPresent } = require("./files");
const { findBlock, updateManagedBlock } = require("./managed-block");
const { USER_RULES, USER_SCOPES, planUserRule } = require("./user-rules");
const { CLIENTS, sharedSources, specKitInstructions } = require("./client-profiles");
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

function planMarkedFile({ source, body }, file, output, name, prior, unverified) {
  const spec = !name;
  const start = spec ? "<!-- ai-repository:spec-kit:begin -->" : `# ai-repository:${name}:begin`;
  const end = spec ? "<!-- ai-repository:spec-kit:end -->" : `# ai-repository:${name}:end`;
  body = canonical(body);
  if (spec && specKitSections(body).length !== 1) throw new Error(`Spec Kit 约定缺少唯一章节: ${source}`);

  const stat = statIfPresent(file);
  if (stat && !stat.isFile()) {
    output.warn?.(`保留现有链接或目录，请核对配置: ${file}`);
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
    output.warn?.(`保留已有自定义配置，请手动核对: ${file}`);
    return null;
  }
  if (!spec) validateRole(content, name, file);
  const bounds = findBlock(content, start, end);
  return { file, content, expected, block: content.slice(bounds.from, bounds.to) };
}

// Markdown 的首行必须是 YAML 分隔符，JSON 不接受注释。两端都用完整文件摘要判断归属。
function nativeRoleContent(client, { name, description, developer_instructions: prompt }, resourceRoot) {
  if (client === "claude") {
    const body = prompt.endsWith("\n") ? prompt : prompt + "\n";
    return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${body}`;
  }
  return JSON.stringify({
    name, description, prompt, tools: ["*"], includeMcpJson: true,
    resources: [
      `file://${resourceRoot}/steering/**/*.md`, "file://.kiro/steering/**/*.md",
      `skill://${resourceRoot}/skills/*/SKILL.md`, "skill://.kiro/skills/*/SKILL.md",
    ],
  }, null, 2) + "\n";
}

function planRole({ client, source, file, name, output, prior, unverified, resourceRoot }) {
  const body = canonical(fs.readFileSync(source, "utf8"));
  const role = validateRole(body, name, source);
  if (client === "codex") return planMarkedFile({ source, body }, file, output, name, prior, unverified);
  if (client === "kiro") {
    const markdown = path.join(path.dirname(file), name + ".md");
    if (statIfPresent(markdown)) {
      output.warn?.(`Kiro 已有同名 Markdown 角色，请手动核对: ${markdown}`);
      return null;
    }
  }
  const stat = statIfPresent(file);
  if (stat && !stat.isFile()) {
    output.warn?.(`保留现有角色链接或目录: ${file}`);
    return null;
  }
  const content = nativeRoleContent(client, role, resourceRoot);
  const expected = readTextIfPresent(file);
  if (expected !== null && expected !== content && hash(expected) !== prior?.block) {
    output.warn?.(`保留已有自定义角色，请手动核对: ${file}`);
    return null;
  }
  return { file, expected, content, block: content };
}

function readRoles(file, source) {
  if (source === null) return {};
  const old = readJsonObject(file, { source });
  if (old.version !== 1 || old.generatedBy !== "ai-repository" || !isRecord(old.roles)
      || Object.entries(old.roles).some(([name, role]) => !validRole(name) || !isRecord(role)
        || !/^[a-f0-9]{64}$/.test(role.block))) {
    throw new Error(`角色安装清单无效: ${file}`);
  }
  return old.roles;
}

function planRoles(sources, userDir, client, output, { roleNames, unverified, homeDir }) {
  const resourceRoot = client === "kiro" && homeDir && path.relative(path.join(homeDir, ".kiro"), userDir)
    ? userDir.split(path.sep).join("/") : "~/.kiro";
  const manifest = path.join(userDir, ROLES_MANIFEST);
  const { extension } = CLIENTS[client];
  const changes = [];
  const expectedManifest = readTextIfPresent(manifest);
  const previous = readRoles(manifest, expectedManifest);
  const roles = Object.create(null);
  const target = (name) => path.join(userDir, "agents", name + extension);
  const selected = (name) => !roleNames || roleNames.has(name);
  // Git 不保存空目录。最后一个角色下架后仍须检查已登记文件的内容。
  // 同名时优先共享目录，未迁移的个人附加角色仍可独立升级、下架。
  const files = new Map();
  for (const source of sources) {
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".toml") && !files.has(entry.name)) {
        files.set(entry.name, path.join(source, entry.name));
      }
    }
  }
  for (const file of [...files.keys()].sort()) {
    const name = path.basename(file, ".toml");
    if (!selected(name)) continue;
    const prior = Object.hasOwn(previous, name) ? previous[name] : null;
    const plan = planRole({ client, source: files.get(file), file: target(name), name,
      output, prior, unverified, resourceRoot });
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
    const caseCollision = process.platform === "win32" && [...files.keys()].some((other) => other.toLowerCase() === (name + ".toml").toLowerCase());
    const installedBlock = client === "codex" ? expected.trim() : expected;
    if (!caseCollision && expected && hash(installedBlock) === prior.block) {
      changes.push({ file, expected, content: null });
    } else {
      output.warn?.(`角色已下架，保留本机自定义文件: ${file}`);
      roles[name] = prior;
    }
  }
  // 摘要丢失时，即使标记完整也无法确认是否被用户改过，不能据此删除或重新接管。
  const installed = path.join(userDir, "agents");
  if (client === "codex" && statIfPresent(installed)) {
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
  if (expectedManifest === null && !sources.length) return [];
  const ordered = Object.fromEntries(Object.keys(roles).sort().map((name) => [name, roles[name]]));
  const content = JSON.stringify({ version: 1, generatedBy: "ai-repository", roles: ordered }, null, 2) + "\n";
  return [...changes, { file: manifest, content, expected: expectedManifest }];
}

function planUserConfig(repositoryRoot, userDir, client, output, scope = {}) {
  // doctor 和默认安装会检查全部配置。指定同步项时只处理选中的项，避免带入同一文件中其他规则的草稿。
  const all = !USER_SCOPES.some((key) => Object.hasOwn(scope, key));
  const { roles = all, specKit = all, roleNames, unverified = (msg) => output.warn?.(msg) } = scope;
  const changes = [];
  const file = path.join(userDir, CLIENTS[client].instructions);
  const spec = specKit && specKitInstructions(repositoryRoot, client);
  let instructions = spec ? planMarkedFile(spec, file, output) : null;
  for (const rule of USER_RULES) {
    if (!all && !scope[rule.scope]) continue;
    if (client === "kiro") {
      const target = path.join(userDir, "steering", `ai-repository-${rule.scope}.md`);
      const plan = planUserRule(repositoryRoot, rule, target, output);
      if (plan) changes.push(plan);
    } else {
      instructions = planUserRule(repositoryRoot, rule, file, output, instructions);
    }
  }
  if (instructions) changes.push(instructions);
  if (roles) {
    const sources = sharedSources(repositoryRoot, "agents");
    changes.push(...planRoles(sources, userDir, client, output, { roleNames, unverified, homeDir: scope.homeDir }));
  }
  return changes;
}

module.exports = { planUserConfig, ROLES_MANIFEST, validateRole };
