"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture, read, runCli, write } = require("./helpers");
const { treeHash } = require("../src/core/skill-installer");

test("doctor 对未接入环境只读，缺少安装或遇到未知客户端返回非零", (t) => {
  const { root, cli } = fixture(t);
  const before = treeHash(root);
  const result = cli("doctor");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /codex skills/);
  assert.match(result.stderr, /mcp init/);
  assert.equal(cli("doctor", "other").status, 1);
  assert.equal(treeHash(root), before);
});

test("doctor 检查三端安装和项目差异，不执行连接命令且不泄露配置", (t) => {
  const { root, cli, repo, home, project } = fixture(t);
  const settings = path.join(repo, "company/mcp/settings.json");
  const signal = path.join(root, "should-not-exist");
  const secret = "secret-not-for-output";
  write(settings, JSON.stringify({ mcpServers: { db: { command: process.execPath,
    args: ["-e", "require('fs').writeFileSync(" + JSON.stringify(signal) + ",'ran')"],
    env: { PASSWORD: secret } } } }));
  write(path.join(repo, "personal/skills/example/SKILL.md"), "original");
  write(path.join(repo, "company/rules/steering/feature.md"), "initial");
  write(path.join(project, "sql-guard.json"), '{"allowedDatabases":["test"],"allowedOperations":["SELECT"]}');
  for (const name of ["codex", "claude", "kiro"]) {
    for (const args of [["skills"], ["mcp"], ["install", project]]) {
      const setup = cli(name, ...args);
      assert.equal(setup.status, 0, setup.stderr);
    }
  }
  const before = treeHash(root);
  for (const args of [["doctor"], ["doctor", "claude", project], ["codex", "doctor", project], ["doctor", "kiro", project]]) {
    const result = cli(...args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /0 个错误，0 个提示/);
    assert.ok(!result.stdout.includes(secret));
  }
  assert.equal(treeHash(root), before);
  assert.ok(!fs.existsSync(signal));
  write(settings, '{ "sample": "secret-not-for-output", broken }');
  write(path.join(repo, "company/rules/steering/feature.md"), "changed");
  write(path.join(home, ".kiro/skills/example/SKILL.md"), "mine");
  const detected = cli("doctor", "kiro", project);
  assert.equal(detected.status, 1);
  assert.match(detected.stderr, /项目规则缺失或已过期/);
  assert.match(detected.stderr, /本地独立或已修改/);
  assert.match(detected.stderr, /无法解析/);
  assert.ok(!(detected.stdout + detected.stderr).includes(secret));
  assert.equal(read(path.join(home, ".kiro/skills/example/SKILL.md")), "mine");
});

test("Codex 自定义路径在真实 CLI 调用中一致，独立测试目录优先隔离", (t) => {
  const { root, repo, home } = fixture(t);
  const codex = path.join(root, "custom");
  write(path.join(repo, "personal/codex/agents/demo.toml"),
    'name="demo"\ndescription="agent"\ndeveloper_instructions="task"');
  write(path.join(repo, "company/mcp/settings.json"), '{"mcpServers":{"demo":{"command":"example"}}}');
  const env = { AI_CONFIG_HOME: "", HOME: home, USERPROFILE: home, CODEX_HOME: codex };
  const resolvedHome = require("node:child_process").execFileSync(process.execPath, ["-e",
    'process.stdout.write(require("node:os").homedir())'], { env: { ...process.env, ...env }, encoding: "utf8" });
  assert.equal(resolvedHome, home);
  for (const action of ["skills", "mcp"]) {
    const result = runCli(repo, home, ["codex", action], env);
    assert.equal(result.status, 0, result.stderr);
  }
  assert.ok(fs.existsSync(path.join(codex, "config.toml")));
  assert.ok(fs.existsSync(path.join(codex, "agents/demo.toml")));
  assert.ok(!fs.existsSync(path.join(home, ".codex")));
  assert.ok(fs.existsSync(path.join(home, ".agents/skills/.ai-repository-skills.json")));
  const isolated = runCli(repo, home, ["codex", "mcp"], { CODEX_HOME: codex });
  assert.equal(isolated.status, 0, isolated.stderr);
  assert.ok(fs.existsSync(path.join(home, ".codex/config.toml")));
});
