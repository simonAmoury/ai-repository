"use strict";

// 离线检查 JSON 与通用格式。登录后的发现与语义校验仍需 agent list / agent validate。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { clientFixture } = require("../tests/helpers");
const { treeHash } = require("../src/core/skill-installer");

test("真实 Kiro CLI 的只读格式检查识别六份通用角色，无需转换", (t) => {
  const { home, project, run, env } = clientFixture(t);
  run(0, "kiro", "skills");
  const dir = path.join(home, ".kiro/agents");
  const before = treeHash(dir);
  for (const folder of ["AppData/Roaming", "AppData/Local"]) {
    fs.mkdirSync(path.join(home, folder), { recursive: true });
  }
  const result = spawnSync(process.env.KIRO_BIN || "kiro-cli", ["agent", "upgrade", "--dry-run", dir], {
    cwd: project, windowsHide: true, timeout: 30000, encoding: "utf8",
    env: { ...env, KIRO_HOME: path.join(home, ".kiro"), KIRO_CLI_DISABLE_TELEMETRY: "1",
      APPDATA: path.join(home, "AppData/Roaming"), LOCALAPPDATA: path.join(home, "AppData/Local"),
      HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1", NO_COLOR: "1" },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, "请确认 KIRO_BIN 指向支持 agent upgrade --dry-run 的 Kiro CLI");
  const report = result.stdout + result.stderr;
  for (const name of ["backend", "frontend", "ops", "product", "qa", "reviewer"]) {
    assert.match(report, new RegExp(name + "\\.json\\s+already universal"));
  }
  assert.equal(treeHash(dir), before);
});
