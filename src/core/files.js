"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readTextIfPresent(file) {
  return statIfPresent(file) ? fs.readFileSync(file, "utf8") : null;
}

function readJsonObject(file, { optional = false, source } = {}) {
  if (source === undefined) source = optional ? readTextIfPresent(file) : fs.readFileSync(file, "utf8");
  if (optional && source === null) return {};
  const raw = source.replace(/^\uFEFF/, "");
  if (optional && !raw.trim()) return {};
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    // JSON.parse 的错误可能含原文片段，不能把凭据带进日志。
    throw new Error(`JSON 无法解析，已中止写入: ${file}`);
  }
  if (!isRecord(value)) throw new Error(`配置根节点必须是对象: ${file}`);
  return value;
}

function statIfPresent(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false });
}

// Windows 上文件短暂被占用时，原子替换可能返回 EPERM 或 EBUSY。重试前确认目标没有被他人改写。
function publishFile(temp, file, original) {
  const delays = [25, 50, 100, 200, 400, 800, 1000];
  for (let attempt = 0; ; attempt++) {
    try {
      if (attempt > 0) {
        const current = statIfPresent(file);
        const unchanged = original ? current?.isFile() && fs.readFileSync(file).equals(original) : !current;
        if (!unchanged) throw new Error(`同步期间配置已变化: ${file}`);
      }
      return fs.renameSync(temp, file);
    } catch (error) {
      if (process.platform !== "win32" || !["EPERM", "EBUSY"].includes(error.code) || attempt >= delays.length) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delays[attempt]);
    }
  }
}

// 先在同目录写完临时文件。首次创建必须排他，已有文件用同卷重命名替换。
function atomicWrite(file, content, { exclusive = false, expected, onPublished } = {}) {
  ensureDir(path.dirname(file));
  const stat = statIfPresent(file);
  if (stat && exclusive) return false;
  if (stat && !stat.isFile()) throw new Error(`拒绝替换链接或非普通文件: ${file}`);
  const data = Buffer.from(content);
  const original = stat && fs.readFileSync(file);
  if (original?.equals(data)) return false;
  const temp = file + "." + randomUUID() + ".tmp";
  const fd = fs.openSync(temp, "wx", 0o600);
  let failure;
  try {
    try {
      fs.writeFileSync(fd, data);
      if (stat && process.platform !== "win32") fs.fchmodSync(fd, stat.mode & 0o777);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (expected !== undefined) {
      const current = statIfPresent(file) ? fs.readFileSync(file, "utf8") : null;
      if (current !== expected) throw new Error(`同步期间配置已变化: ${file}`);
    }
    if (!exclusive) publishFile(temp, file, original);
    // 本机 Windows 用硬链接新建的配置，后续 Git 钩子替换时可能持续遇到 EPERM。
    else if (process.platform === "win32") fs.copyFileSync(temp, file, fs.constants.COPYFILE_EXCL);
    else fs.linkSync(temp, file);
    // 新文件创建成功即已发布。临时文件清理失败时，事务也需要回退这一次写入。
    onPublished?.();
    return true;
  } catch (error) {
    if (exclusive && error.code === "EEXIST") return false;
    failure = error;
    throw error;
  } finally {
    try {
      if (statIfPresent(temp)) fs.unlinkSync(temp);
    } catch (cleanup) {
      if (!failure) throw cleanup;
      throw new AggregateError([failure, cleanup], `${failure.message}。临时文件清理失败: ${temp}`);
    }
  }
}

function withLock(file, action) {
  ensureDir(path.dirname(file));
  const lock = file + ".lock";
  try {
    fs.writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(`同步锁已存在，请确认没有同步进程后再处理: ${lock}`);
  }
  try {
    return action();
  } finally {
    fs.unlinkSync(lock);
  }
}

// 一组文件先整体预检，再按顺序提交。写入失败时仅回退本次已经发布的内容。
function applyChanges(changes) {
  const planned = changes.filter(Boolean).map(({ file, content, expected }) => {
    const stat = statIfPresent(file);
    if (stat && !stat.isFile()) throw new Error(`拒绝替换链接或非普通文件: ${file}`);
    const before = stat ? fs.readFileSync(file, "utf8") : null;
    if (expected !== undefined && before !== expected) throw new Error(`同步期间配置已变化: ${file}`);
    return { file, content, before };
  }).filter(({ content, before }) => content !== before);
  const applied = [];
  try {
    for (const change of planned) {
      const { file, content, before } = change;
      const current = statIfPresent(file) ? fs.readFileSync(file, "utf8") : null;
      if (current !== before) throw new Error(`同步期间配置已变化: ${file}`);
      if (content === null) {
        fs.unlinkSync(file);
        applied.push(change);
      } else if (!atomicWrite(file, content, {
        exclusive: before === null, expected: before, onPublished: () => applied.push(change),
      })) {
        throw new Error(`配置已由其他程序创建: ${file}`);
      }
    }
  } catch (error) {
    const failed = [];
    for (const { file, before, content } of applied.reverse()) {
      try {
        const current = statIfPresent(file) ? fs.readFileSync(file, "utf8") : null;
        if (current !== content) failed.push(file);
        else if (before === null) fs.unlinkSync(file);
        else if (!atomicWrite(file, before, { expected: content, exclusive: content === null })) failed.push(file);
      } catch { failed.push(file); }
    }
    if (failed.length) throw new Error(`部分文件未能回退，请检查: ${failed.join(", ")}`, { cause: error });
    throw error;
  }
  return planned.map(({ file }) => file);
}

function withNewline(content) {
  return content.endsWith("\n") ? content : content + "\n";
}

function writeText(file, content) {
  return atomicWrite(file, withNewline(content));
}

function writeTextIfMissing(file, content) {
  return atomicWrite(file, withNewline(content), { exclusive: true });
}

function copyIfMissing(source, target) {
  if (!source || statIfPresent(target)) return false;
  return atomicWrite(target, fs.readFileSync(source), { exclusive: true });
}

module.exports = {
  applyChanges, atomicWrite, copyIfMissing, ensureDir, isRecord, readJsonObject, readTextIfPresent, statIfPresent, withLock,
  withNewline, writeText, writeTextIfMissing,
};
