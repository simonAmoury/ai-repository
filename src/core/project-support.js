"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { copyIfMissing, readJsonObject } = require("./files");
const { addLocalIgnores } = require("./git-exclude");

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

function installProjectSupportFiles(repository, project, generatedFiles, output = console) {
  const guardFile = path.join(project, "sql-guard.json");
  copyIfMissing(repository.sqlGuardTemplate(), guardFile);
  const warning = checkSqlGuard(guardFile);
  if (warning) output.warn?.(`${warning}。按项目规则暂停使用 SQL MCP，数据库权限需单独配置。`);
  const generatedPatterns = generatedFiles.map((file) => path.relative(project, file).split(path.sep).join("/"));
  addLocalIgnores(project, [...generatedPatterns, "sql-guard.json", "logs/sql-audit.log"]);
  return guardFile;
}

module.exports = { checkSqlGuard, installProjectSupportFiles };
