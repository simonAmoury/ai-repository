"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { withLock, applyChanges, readTextIfPresent, statIfPresent } = require("./files");
const { git, gitMatches } = require("./git-command");

function findGitExclude(projectDir) {
  try {
    const value = git(
      projectDir,
      ["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    return value ? path.resolve(value) : null;
  } catch (cause) {
    // 普通目录允许直接接入，已有 Git 标记却解析失败时不能绕过本地排除步骤。
    for (let dir = path.resolve(projectDir);; dir = path.dirname(dir)) {
      if (statIfPresent(path.join(dir, ".git"))) {
        throw new Error(`无法定位 Git 的 info/exclude，未更改项目。请核对 Git 和工作树: ${projectDir}`, { cause });
      }
      if (dir === path.dirname(dir)) break;
    }
    return null;
  }
}

function isIgnored(projectDir, file, { noIndex = false } = {}) {
  return gitMatches(projectDir, ["check-ignore", "-q", ...(noIndex ? ["--no-index"] : []), "--", file]);
}

function hasTrackedPath(projectDir, name, ignoreCase = ignoresCase(projectDir)) {
  // 在大小写不敏感的工作树中，普通路径参数可能漏掉仅存于索引的 Spec/。
  const magic = ignoreCase ? ":(icase,literal)" : ":(literal)";
  return gitMatches(projectDir, ["ls-files", "--error-unmatch", "--", magic + name]);
}

function ignoresCase(projectDir) {
  return git(projectDir, ["config", "--type=bool", "--default=false", "--get", "core.ignorecase"]) === "true";
}

// 本地排除也会隐藏将来新增的源码。仅为未占用的目录添加整目录规则。
function unusedDirectories(projectDir, directories, output) {
  if (!directories.length) return [];
  const ignoreCase = ignoresCase(projectDir);
  return directories.filter((name) => {
    const dir = path.join(projectDir, name);
    const stat = statIfPresent(dir);
    const empty = !stat || (stat.isDirectory() && !fs.readdirSync(dir).length);
    if (empty && !hasTrackedPath(projectDir, name, ignoreCase)) return true;
    output.warn?.(`${name}/ 已有内容、路径冲突或存在跟踪记录，未新增整目录排除。写入前请单独核对具体产物。`);
    return false;
  });
}

function addLocalIgnores(projectDir, patterns, projectChanges = [], { directories = [], output = console } = {}) {
  const excludeFile = findGitExclude(projectDir);
  if (!excludeFile) {
    applyChanges(projectChanges);
    return false;
  }
  const root = git(projectDir, ["rev-parse", "--show-toplevel"]);
  const prefix = path.relative(root, projectDir).split(path.sep).join("/");
  const escaped = prefix.replace(/[*?[\]\\]/g, (char) => "\\" + char);
  const scope = (pattern) => prefix ? "/" + escaped + "/" + pattern.replace(/^\//, "") : pattern;
  return withLock(excludeFile, () => {
    const expected = readTextIfPresent(excludeFile);
    const existing = expected ?? "";
    const known = new Set(existing.split(/\r?\n/));
    const missing = [...new Set(patterns.map(scope))].filter((pattern) => !known.has(pattern));
    const pending = directories.filter((name) => !known.has(scope(`/${name}/`)));
    for (const name of unusedDirectories(projectDir, pending, output)) missing.push(scope(`/${name}/`));
    if (!missing.length) {
      applyChanges(projectChanges);
      return true;
    }
    const eol = existing.includes("\r\n") ? "\r\n" : "\n";
    const newline = existing && !existing.endsWith("\n") ? eol : "";
    const block = ["", "# ai-repository 本地生成文件", ...missing, ""].join(eol);
    applyChanges([...projectChanges, { file: excludeFile, expected, content: existing + newline + block }]);
    return true;
  });
}

module.exports = { addLocalIgnores, findGitExclude, isIgnored, hasTrackedPath };
