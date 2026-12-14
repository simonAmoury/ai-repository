"use strict";

const { applyChanges, isRecord, readJsonObject, readTextIfPresent, withLock } = require("./files");

// 用户级 settings.json 由本机自行维护（含密钥、hooks、model），
// 这里只覆盖仓库声明的托管键，其余原样保留。
function mergeUserSettings(current, desired) {
  const entries = Object.entries(desired).map(([key, value]) => [
    key, isRecord(value) && isRecord(current[key]) ? { ...current[key], ...value } : value,
  ]);
  return { ...current, ...Object.fromEntries(entries) };
}

function managedKeys(desired) {
  return Object.entries(desired).flatMap(([key, value]) => (
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.keys(value).map((child) => `${key}.${child}`)
      : [key]
  ));
}

function readSettings(file, source) {
  const current = readJsonObject(file, { optional: true, source });
  if ("env" in current && !isRecord(current.env)) throw new Error(`env 必须是对象: ${file}`);
  return current;
}

function planUserSettings(file, desired) {
  const expected = readTextIfPresent(file);
  const current = readSettings(file, expected);
  const merged = mergeUserSettings(current, desired);
  const changed = JSON.stringify(merged) !== JSON.stringify(current);
  const changes = changed ? [{ file, expected, content: JSON.stringify(merged, null, 2) + "\n" }] : [];
  return { changes, result: { file, changed, keys: managedKeys(desired) } };
}

function applyUserSettings(file, desired) {
  return withLock(file, () => {
    const { changes, result } = planUserSettings(file, desired);
    applyChanges(changes);
    return result;
  });
}

module.exports = { applyUserSettings, planUserSettings, managedKeys, mergeUserSettings, readSettings };
