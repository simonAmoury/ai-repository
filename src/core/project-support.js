"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { readJsonObject, statIfPresent, withLock } = require("./files");
const { addLocalIgnores, findGitExclude, isIgnored, hasTrackedPath } = require("./git-exclude");

const ARTIFACT_PROBES = {
  ".agent-artifacts": "20261229-order-export/main/tmp/output.json",
  spec: "spec-order-export/spec.md",
  ".specify": "feature.json",
};

function containsOtherFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).some((entry) => {
    if (!entry.isDirectory() || !/^spec-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name)) return true;
    const files = fs.readdirSync(path.join(dir, entry.name));
    return files.length > 0 && !files.includes("spec.md");
  });
}

function checkArtifactIgnores(project, report) {
  if (!findGitExclude(project)) return;
  for (const [name, example] of Object.entries(ARTIFACT_PROBES)) {
    const dir = path.join(project, name);
    const stat = statIfPresent(dir);
    if (stat && !stat.isDirectory()) {
      report.warn(`${name}/ 存在同名文件或链接，不能直接写入过程产物`);
      continue;
    }
    const file = name + "/" + example;
    if (!isIgnored(project, file)) {
      report.warn(`Git 未忽略示例 ${file}，写入前请核对跟踪状态及具体路径的排除规则`);
    } else if (name === "spec" && isIgnored(project, "spec/", { noIndex: true })) {
      if ((stat && containsOtherFiles(dir)) || hasTrackedPath(project, name)) {
        report.warn("spec/ 已有其他内容或跟踪记录，整目录规则可能隐藏业务测试。请核对已有排除规则");
      }
    }
  }
}

const OPERATIONS = new Set([
  "SELECT", "SHOW", "DESCRIBE", "DESC", "EXPLAIN", "USE", "INSERT", "UPDATE", "DELETE", "CREATE",
  "REPLACE", "ALTER", "DROP", "TRUNCATE", "RENAME", "CALL", "SET", "START", "COMMIT", "ROLLBACK",
  "BEGIN", "SAVEPOINT", "ANALYZE", "OPTIMIZE", "CHECK", "GRANT", "REVOKE", "LOCK", "UNLOCK",
]);

function checkSqlGuard(file) {
  if (!fs.existsSync(file)) return "缺少 sql-guard.json";
  let config;
  try { config = readJsonObject(file); } catch { return "sql-guard.json 无法解析为 JSON 对象"; }
  const { allowedDatabases, allowedOperations } = config;
  const validList = (list) => Array.isArray(list) && list.length > 0
    && list.every((item) => typeof item === "string" && item.trim() && item === item.trim());
  if (!validList(allowedDatabases) || !validList(allowedOperations)) {
    return "sql-guard.json 的 allowedDatabases 与 allowedOperations 均须为非空字符串数组";
  }
  if (allowedDatabases.some((db) => /[<>*%]|^your[-_]database/i.test(db))) {
    return "sql-guard.json 仍含占位符或通配符，请填写实际授权的数据库名";
  }
  if (!allowedOperations.every((op) => OPERATIONS.has(op.toUpperCase()))) {
    return "sql-guard.json 的 allowedOperations 存在无效操作，请逐项确认 SQL 操作名";
  }
  return null;
}

function installProjectSupportFiles(repository, project, generatedFiles, output = console, changes = []) {
  const guardFile = path.join(project, "sql-guard.json");
  const patterns = generatedFiles.map((file) => path.relative(project, file).split(path.sep).join("/"));
  return withLock(path.join(project, ".ai-repository-install"), () => {
    const template = repository.sqlGuardTemplate();
    const planned = [...changes];
    if (template && !statIfPresent(guardFile)) {
      planned.push({ file: guardFile, expected: null, content: fs.readFileSync(template, "utf8") });
    }
    // 入口、白名单、排除文件共同提交，无法取得 Git 锁时不发布任何内容。
    addLocalIgnores(project, [...patterns, "sql-guard.json", "logs/sql-audit.log"], planned,
      { directories: Object.keys(ARTIFACT_PROBES), output });
    const warning = checkSqlGuard(guardFile);
    if (warning) output.warn?.(`${warning}。按项目规则暂停使用 SQL MCP，数据库权限需单独配置。`);
    return guardFile;
  });
}

module.exports = { checkArtifactIgnores, checkSqlGuard, installProjectSupportFiles };
