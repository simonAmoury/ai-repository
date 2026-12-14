"use strict";

const { atomicWrite, isRecord, readJsonObject, readTextIfPresent, withLock } = require("./files");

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

function applyUserSettings(file, desired) {
  return withLock(file, () => {
    const expected = readTextIfPresent(file);
    const current = readSettings(file, expected);
    const merged = mergeUserSettings(current, desired);
    const changed = JSON.stringify(merged) !== JSON.stringify(current);
    if (changed) atomicWrite(file, JSON.stringify(merged, null, 2) + "\n", { expected });
    return { file, changed, keys: managedKeys(desired) };
  });
}

module.exports = { applyUserSettings, managedKeys, mergeUserSettings, readSettings };
