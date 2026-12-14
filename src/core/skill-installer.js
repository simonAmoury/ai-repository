"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { ensureDir, isRecord, readJsonObject, statIfPresent, withLock, writeText } = require("./files");

const MANIFEST = ".ai-repository-skills.json";

function checkName(name) {
  if (!/^[a-z0-9][a-z0-9_.-]*$/i.test(name) || name.endsWith(".")) {
    throw new Error("Skill 名称无效，请核对安装清单及来源目录");
  }
}

function readManifest(destination) {
  const file = path.join(destination, MANIFEST);
  const stat = statIfPresent(file);
  if (!stat) return { version: 1, skills: {} };
  if (!stat.isFile()) throw new Error(`Skill 清单必须是普通文件: ${file}`);
  const value = readJsonObject(file);
  if (value.version !== 1 || !isRecord(value.skills)
      || (value.generatedBy && value.generatedBy !== "ai-repository")) {
    throw new Error(`无法识别 Skill 安装清单: ${file}`);
  }
  for (const [name, entry] of Object.entries(value.skills)) {
    checkName(name);
    if (!isRecord(entry) || !["link", "copy"].includes(entry.mode)
        || typeof entry.source !== "string" || !path.isAbsolute(entry.source)
        || ("sha256" in entry && !/^[a-f0-9]{64}$/.test(entry.sha256))) {
      throw new Error(`Skill 清单记录无效: ${file} (${name})`);
    }
  }
  return value;
}

function belongsToRepository(destination, root, codexHome) {
  const manifest = readManifest(destination);
  if (manifest.generatedBy !== "ai-repository") return false;
  if (manifest.codexHome && (!codexHome || path.relative(codexHome, manifest.codexHome))) return false;
  if (manifest.repositoryRoot) return path.relative(root, manifest.repositoryRoot) === "";
  // 接受旧版清单时，至少有一个来源，并且每条记录均指向本仓库。
  const entries = Object.entries(manifest.skills);
  return entries.length > 0 && entries.every(([name, { source }]) =>
    ["personal", "company"].some((layer) => !path.relative(path.join(root, layer, "skills", name), source)));
}

function treeHash(dir) {
  const digest = createHash("sha256");
  function visit(folder) {
    for (const name of fs.readdirSync(folder).sort()) {
      const file = path.join(folder, name);
      const stat = fs.lstatSync(file);
      let hash;
      if (stat.isDirectory()) hash = "dir";
      else if (stat.isFile()) hash = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      else if (stat.isSymbolicLink()) hash = "link:" + fs.readlinkSync(file);
      else throw new Error(`无法验证非普通文件: ${file}`);
      digest.update(JSON.stringify([path.relative(dir, file).split(path.sep).join("/"), hash]));
      if (stat.isDirectory()) visit(file);
    }
  }
  visit(dir);
  return digest.digest("hex");
}

function pointsTo(target, source) {
  const link = fs.readlinkSync(target);
  return path.relative(path.resolve(path.dirname(target), link), source) === "";
}

function managedState(target, entry) {
  const stat = statIfPresent(target);
  if (!stat) return "absent";
  if (!entry) return "conflict";
  if (entry.mode === "link") return stat.isSymbolicLink() && pointsTo(target, entry.source) ? "managed" : "conflict";
  if (!stat.isDirectory()) return "conflict";
  if (!entry.sha256) return "legacy";
  return treeHash(target) === entry.sha256 ? "managed" : "conflict";
}

function stageSkill(source, staged, mode) {
  if (mode === "link") {
    try {
      fs.symlinkSync(source, staged, process.platform === "win32" ? "junction" : "dir");
      return { mode: "link", source };
    } catch (error) {
      if (!["EPERM", "EACCES", "ENOSYS", "ENOTSUP", "EINVAL", "UNKNOWN"].includes(error.code)) throw error;
    }
  }
  const sha256 = treeHash(source);
  fs.cpSync(source, staged, { recursive: true, verbatimSymlinks: true });
  if (treeHash(staged) !== sha256) throw new Error(`Skill 副本校验失败: ${source}`);
  return { mode: "copy", source, sha256 };
}

function planInstall(skills, destination, mode, repositoryRoot, staging) {
  const previous = readManifest(destination);
  const next = { version: 1, generatedBy: "ai-repository", repositoryRoot, skills: Object.create(null) };
  const result = { linked: [], copied: [], removed: [], skipped: [], backups: [] };
  const desired = new Map();
  for (const { name, dir } of skills) {
    checkName(name);
    const source = path.resolve(dir);
    const relative = path.relative(source, destination);
    if ((!path.isAbsolute(relative) && !relative.split(path.sep).includes(".."))
        || !statIfPresent(path.join(source, "SKILL.md"))?.isFile()) {
      throw new Error(`Skill 来源无效或缺少 SKILL.md: ${source}`);
    }
    if (desired.has(name)) throw new Error(`Skill 名称重复: ${name}`);
    desired.set(name, source);
  }

  const changes = [];
  for (const name of new Set([...desired.keys(), ...Object.keys(previous.skills)])) {
    const source = desired.get(name);
    const target = path.join(destination, name);
    const prior = Object.hasOwn(previous.skills, name) ? previous.skills[name] : null;
    const state = managedState(target, prior);
    if (state === "conflict") {
      result.skipped.push(name);
      if (prior) next.skills[name] = prior;
      continue;
    }
    if (source && state !== "absent" && prior.mode === mode) {
      if (mode === "link" && pointsTo(target, source)) {
        next.skills[name] = prior;
        result.linked.push(name);
        continue;
      }
      if (mode === "copy") {
        const sha256 = treeHash(source);
        if (sha256 === (prior.sha256 ?? treeHash(target))) {
          next.skills[name] = { mode, source, sha256 };
          result.copied.push(name);
          continue;
        }
      }
    }
    const change = { target, state, prior };
    if (state !== "absent") {
      if (state === "legacy") {
        const dir = path.join(path.dirname(destination), ".ai-repository-backups", path.basename(staging));
        change.backup = path.join(dir, name);
        result.backups.push(change.backup);
      } else {
        change.backup = path.join(staging, "old-" + name);
      }
    }
    if (source) {
      change.staged = path.join(staging, "new-" + name);
      const entry = stageSkill(source, change.staged, mode);
      next.skills[name] = entry;
      result[entry.mode === "link" ? "linked" : "copied"].push(name);
    } else if (change.backup) {
      result.removed.push(name);
    }
    changes.push(change);
  }
  return { changes, next, result };
}

// 所有来源验证与复制均在替换之前完成。清单最后提交，任何一步失败都逆序恢复。
function installSkills(skills, destination, mode = "link", repositoryRoot, codexHome) {
  const file = path.join(destination, MANIFEST);
  return withLock(file, () => {
    const staging = fs.mkdtempSync(path.join(destination, ".ai-repository-stage-"));
    const undo = [];
    let cleanup = true;
    try {
      const { changes, next, result } = planInstall(skills, destination, mode, repositoryRoot, staging);
      if (codexHome) next.codexHome = path.resolve(codexHome);
      for (const { target, backup, staged, state, prior } of changes) {
        if (state !== managedState(target, prior)) throw new Error(`同步期间目标已变化: ${target}`);
        if (backup) {
          ensureDir(path.dirname(backup));
          fs.renameSync(target, backup);
          undo.push(() => fs.renameSync(backup, target));
        }
        if (staged) {
          fs.renameSync(staged, target);
          undo.push(() => fs.renameSync(target, staged));
        }
      }
      writeText(file, JSON.stringify(next, null, 2));
      return result;
    } catch (error) {
      for (const restore of undo.reverse()) {
        try { restore(); } catch { cleanup = false; }
      }
      if (!cleanup) throw new Error(`部分 Skill 无法自动恢复，已保留暂存目录: ${staging}`, { cause: error });
      throw error;
    } finally {
      if (cleanup) fs.rmSync(staging, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

module.exports = { belongsToRepository, installSkills, managedState, MANIFEST, readManifest, treeHash };
