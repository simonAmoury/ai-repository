"use strict";

const path = require("path");
const { withLock, applyChanges, readTextIfPresent, statIfPresent } = require("./files");
const { git } = require("./git-command");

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

function addLocalIgnores(projectDir, patterns, projectChanges = []) {
  const excludeFile = findGitExclude(projectDir);
  if (!excludeFile) {
    applyChanges(projectChanges);
    return false;
  }
  const root = git(projectDir, ["rev-parse", "--show-toplevel"]);
  const prefix = path.relative(root, projectDir).split(path.sep).join("/");
  const escaped = prefix.replace(/[*?[\]\\]/g, (char) => "\\" + char);
  const scoped = prefix ? patterns.map((pattern) => "/" + escaped + "/" + pattern.replace(/^\//, "")) : patterns;
  return withLock(excludeFile, () => {
    const expected = readTextIfPresent(excludeFile);
    const existing = expected ?? "";
    const known = new Set(existing.split(/\r?\n/));
    const missing = [...new Set(scoped)].filter((pattern) => !known.has(pattern));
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

module.exports = { addLocalIgnores, findGitExclude };
