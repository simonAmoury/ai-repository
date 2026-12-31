"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { applyChanges, ensureDir, isRecord, readJsonObject, readTextIfPresent, statIfPresent, withLock } = require("./files");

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
  const validPath = (dir) => typeof dir === "string" && path.isAbsolute(dir) && !dir.includes("\0");
  if ("repositoryRoot" in value && !validPath(value.repositoryRoot)) {
    throw new Error(`Skill 清单的仓库目录无效: ${file}`);
  }
  if (("codexHome" in value && !validPath(value.codexHome))
      || ("codexHomes" in value && (!Array.isArray(value.codexHomes) || !value.codexHomes.every(validPath)
        || !value.codexHomes.includes(value.codexHome)))) {
    throw new Error(`Skill 清单的 Codex 目录登记无效: ${file}`);
  }
  for (const [name, entry] of Object.entries(value.skills)) {
    checkName(name);
    if (!isRecord(entry) || !["link", "copy"].includes(entry.mode)
        || !validPath(entry.source)
        || ("sha256" in entry && !/^[a-f0-9]{64}$/.test(entry.sha256))) {
      throw new Error(`Skill 清单记录无效: ${file} (${name})`);
    }
  }
  return value;
}

function registeredHomes(manifest) {
  return manifest.codexHomes ?? (manifest.codexHome ? [manifest.codexHome] : []);
}

function matchesRepository(manifest, root) {
  if (manifest.generatedBy !== "ai-repository") return false;
  if (manifest.repositoryRoot) return path.relative(root, manifest.repositoryRoot) === "";
  // 接受旧版清单时，至少有一个来源，并且每条记录均指向本仓库。
  const entries = Object.entries(manifest.skills);
  return entries.length > 0 && entries.every(([name, { source }]) =>
    ["personal", "company"].some((layer) => !path.relative(path.join(root, layer, "skills", name), source)));
}

function belongsToRepository(destination, root, codexHome) {
  const manifest = readManifest(destination);
  if (!matchesRepository(manifest, root)) return false;
  const homes = registeredHomes(manifest);
  return codexHome ? homes.some((home) => !path.relative(codexHome, home)) : !homes.length;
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

function planInstall(skills, destination, mode, repositoryRoot, staging, names) {
  const previous = readManifest(destination);
  const next = { version: 1, generatedBy: "ai-repository", repositoryRoot, skills: Object.create(null) };
  const result = { linked: [], copied: [], removed: [], skipped: [], backups: [] };
  // 通过本次生成的暂存目录检测目标卷的大小写规则，兼容大小写敏感的 Windows 目录。
  const insensitive = fs.existsSync(path.join(destination, path.basename(staging).replace(".ai-", ".AI-")));
  const key = (name) => insensitive ? name.toLowerCase() : name;
  const selected = names && new Set([...names].map(key));
  const priorNames = new Map();
  for (const [name, record] of Object.entries(previous.skills)) {
    if (priorNames.has(key(name))) throw new Error(`Skill 清单名称冲突: ${name}`);
    priorNames.set(key(name), name);
    if (selected && !selected.has(key(name))) next.skills[name] = record;
  }
  const desired = new Map();
  for (const { name, dir } of skills) {
    if (selected && !selected.has(key(name))) continue;
    checkName(name);
    const source = path.resolve(dir);
    const relative = path.relative(source, destination);
    if ((!path.isAbsolute(relative) && !relative.split(path.sep).includes(".."))
        || !statIfPresent(path.join(source, "SKILL.md"))?.isFile()) {
      throw new Error(`Skill 来源无效或缺少 SKILL.md: ${source}`);
    }
    if (desired.has(key(name))) throw new Error(`Skill 名称重复: ${name}`);
    desired.set(key(name), { name, source });
  }

  const changes = [];
  for (const id of new Set([...desired.keys(), ...priorNames.keys()])) {
    if (selected && !selected.has(id)) continue;
    const priorName = priorNames.get(id);
    const { name = priorName, source } = desired.get(id) ?? {};
    const target = path.join(destination, name);
    const original = path.join(destination, priorName ?? name);
    const prior = priorName ? previous.skills[priorName] : null;
    const state = managedState(original, prior);
    if (state === "conflict") {
      result.skipped.push(name);
      if (prior) next.skills[priorName] = prior;
      continue;
    }
    if (source && state !== "absent" && priorName === name && prior.mode === mode) {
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
    const change = { target, original, state, prior };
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
  // 局部更新也保持与完整安装相同的记录顺序，避免只因 Hook 执行顺序而重写清单。
  next.skills = Object.fromEntries(Object.entries(next.skills).sort(([a], [b]) => a.localeCompare(b)));
  return { changes, previous, next, result };
}

// 所有来源验证与复制均在替换之前完成。清单最后提交，任何一步失败都逆序恢复。
function runDirectoryUpdate(destination, prepare) {
  return withLock(path.join(destination, MANIFEST), () => {
    const staging = fs.mkdtempSync(path.join(destination, ".ai-repository-stage-"));
    const undo = [];
    let cleanup = true;
    try {
      const { changes, files, result } = prepare(staging);
      for (const { target, original = target, backup, staged, state, prior } of changes) {
        if (state !== managedState(original, prior)) throw new Error(`同步期间目标已变化: ${target}`);
        if (backup) {
          ensureDir(path.dirname(backup));
          fs.renameSync(original, backup);
          undo.push(() => fs.renameSync(backup, original));
        }
        if (staged) {
          fs.renameSync(staged, target);
          undo.push(() => fs.renameSync(target, staged));
        }
      }
      applyChanges(files);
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

function installSkills(skills, destination, mode = "link", repositoryRoot, codexHome, options = {}) {
  return runDirectoryUpdate(destination, (staging) => {
    const file = path.join(destination, MANIFEST);
    const expected = readTextIfPresent(file);
    const { changes, previous, next, result } = planInstall(skills, destination, mode, repositoryRoot, staging, options.names);
    if (codexHome) {
      // 多个 CODEX_HOME 共用用户技能。只保留同仓库显式接入的目录，不遍历其他目录写入。
      next.codexHome = path.resolve(codexHome);
      if (repositoryRoot && matchesRepository(previous, repositoryRoot)) {
        const others = registeredHomes(previous).filter((home) => path.relative(next.codexHome, home));
        if (others.length) next.codexHomes = [...others, next.codexHome].sort();
      }
    }
    const prepared = options.prepareExtra?.(staging);
    const extra = Array.isArray(prepared) ? { changes: prepared } : prepared;
    if (extra) changes.push(...extra.changes);
    const files = [...(options.files ?? []), ...(extra?.files ?? [])];
    files.push({ file, expected, content: JSON.stringify(next, null, 2) + "\n" });
    return { changes, files, result };
  });
}

module.exports = {
  belongsToRepository, installSkills, managedState, MANIFEST, readManifest, runDirectoryUpdate, treeHash,
};
