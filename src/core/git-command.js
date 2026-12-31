"use strict";

const childProcess = require("child_process");

function git(repositoryRoot, args, options = {}) {
  return childProcess.execFileSync(
    "git",
    ["-C", repositoryRoot, ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options },
  ).trim();
}

// 用于 check-ignore -q 和 ls-files --error-unmatch。忽略大目录的文件清单，只区分命中、未命中和执行错误。
function gitMatches(repositoryRoot, args) {
  try {
    childProcess.execFileSync("git", ["-C", repositoryRoot, ...args], { stdio: ["ignore", "ignore", "pipe"] });
    return true;
  } catch (error) {
    if (error.status === 1) return false;
    throw error;
  }
}

module.exports = { git, gitMatches };
