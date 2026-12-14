"use strict";

const fs = require("fs");
const path = require("path");
const { withLock, atomicWrite } = require("./files");
const { git } = require("./git-command");

function findGitExclude(projectDir) {
  try {
    const value = git(
      projectDir,
      ["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    return value || null;
  } catch {
    return null;
  }
}

function addLocalIgnores(projectDir, patterns) {
  const excludeFile = findGitExclude(projectDir);
  if (!excludeFile) return false;
  const root = git(projectDir, ["rev-parse", "--show-toplevel"]);
  const prefix = path.relative(root, projectDir).split(path.sep).join("/");
  const escaped = prefix.replace(/[*?[\]\\]/g, (char) => "\\" + char);
  const scoped = prefix ? patterns.map((pattern) => "/" + escaped + "/" + pattern) : patterns;
  return withLock(excludeFile, () => {
    const existing = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, "utf8") : "";
    const known = new Set(existing.split(/\r?\n/));
    const missing = [...new Set(scoped)].filter((pattern) => !known.has(pattern));
    if (!missing.length) return true;
    const eol = existing.includes("\r\n") ? "\r\n" : "\n";
    const newline = existing && !existing.endsWith("\n") ? eol : "";
    const block = ["", "# ai-repository 本地生成文件", ...missing, ""].join(eol);
    atomicWrite(excludeFile, existing + newline + block);
    return true;
  });
}

module.exports = { addLocalIgnores, findGitExclude };
