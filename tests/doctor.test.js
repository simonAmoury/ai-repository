"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture, read, repositoryRoot, runCli, write } = require("./helpers");
const { MANIFEST, treeHash } = require("../src/core/skill-installer");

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

test("doctor 从关联工作区核对已登记的主工作区，检测内容差异且拒绝其他克隆", (t) => {
  const { root, cli, repo, home } = fixture(t);
  const skill = "personal/skills/managing-memory";
  fs.cpSync(path.join(repositoryRoot, skill), path.join(repo, skill), { recursive: true });
  const entry = "personal/skills/example/SKILL.md";
  write(path.join(repo, entry), "same");
  const git = (...args) => require("node:child_process").execFileSync("git", ["-C", repo, "-c", "core.hooksPath=.no-hooks",
    "-c", "core.autocrlf=false",
    "-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { stdio: "pipe" });
  git("init");
  git("add", ".");
  git("commit", "-m", "fixture");
  const branch = path.join(root, "临时 linked");
  const unrelated = path.join(root, "another");
  git("worktree", "add", "--detach", branch);
  git("clone", "--local", repo, unrelated);
  const result = cli("all", "skills");
  assert.equal(result.status, 0, result.stderr);
  const before = treeHash(home);
  const inspect = (dir) => runCli(dir, home, ["doctor", "all"]);
  const same = inspect(branch);
  assert.equal(same.status, 0, same.stderr);
  assert.equal(same.stdout.match(/登记在主工作区/g)?.length, 3);
  const other = inspect(unrelated);
  assert.equal(other.status, 1);
  assert.equal(other.stderr.match(/未登记到当前仓库/g)?.length, 3);
  write(path.join(branch, entry), "changed");
  const drift = inspect(branch);
  assert.equal(drift.status, 1);
  assert.equal(drift.stderr.match(/example 缺失、来源有变化或副本过期/g)?.length, 3);
  assert.equal(treeHash(home), before);

  // Kiro 安装的是实体副本。即便内容完全相同，清单中的单项来源也不能越过登记仓库。
  write(path.join(branch, entry), "same");
  const file = path.join(home, ".kiro/skills", MANIFEST);
  const manifest = JSON.parse(read(file));
  manifest.skills.example.source = path.join(unrelated, "personal/skills/example");
  write(file, JSON.stringify(manifest));
  const mixed = inspect(branch);
  assert.equal(mixed.status, 1);
  assert.match(mixed.stderr, /kiro 的 example 缺失、来源有变化或副本过期/);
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

test("Claude 和 Kiro 自定义目录覆盖角色、技能、约定和 MCP，隔离模式忽略外部目录", (t) => {
  const { root, repo, home } = fixture(t);
  const claude = path.join(root, "team claude");
  const kiro = path.join(root, "team kiro");
  const profile = { CLAUDE_CONFIG_DIR: claude, KIRO_HOME: kiro };
  const env = { ...profile, AI_CONFIG_HOME: "", HOME: home, USERPROFILE: home };
  write(path.join(repo, "personal/agents/qa.toml"), 'name="qa"\ndescription="agent"\ndeveloper_instructions="task"');
  write(path.join(repo, "personal/skills/demo/SKILL.md"), "example");
  write(path.join(repo, "personal/claude/user-settings.json"), '{"env":{"TEST":"1"}}');
  write(path.join(repo, "company/mcp/settings.json"), '{"mcpServers":{}}');
  for (const [client, dir, files] of [
    ["claude", claude, ["agents/qa.md", "settings.json", ".claude.json"]],
    ["kiro", kiro, ["agents/qa.json", "settings/mcp.json"]],
  ]) {
    for (const action of ["skills", "mcp", "doctor"]) {
      const result = runCli(repo, home, [client, action], env);
      assert.equal(result.status, 0, result.stderr);
    }
    for (const file of [...files, "skills/demo/SKILL.md"]) assert.ok(fs.existsSync(path.join(dir, file)), file);
    assert.ok(!fs.existsSync(path.join(home, "." + client)));
  }
  assert.ok(!fs.existsSync(path.join(home, ".claude.json")));
  const resources = JSON.parse(read(path.join(kiro, "agents/qa.json"))).resources;
  assert.ok(resources.includes("skill://" + kiro.split(path.sep).join("/") + "/skills/*/SKILL.md"));
  assert.ok(!resources.some((r) => r.includes("~/.kiro")));
  write(path.join(repo, "personal/spec-kit.md"), "## GitHub Spec Kit\n{{client}} skills\n");
  for (const client of ["claude", "kiro"]) {
    const result = runCli(repo, home, [client, "skills"], { ...env, PATH: path.dirname(process.execPath) });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.match(read(path.join(claude, "CLAUDE.md")), /claude skills/);
  assert.match(read(path.join(kiro, "steering/spec-kit.md")), /kiro skills/);
  const unchanged = [treeHash(claude), treeHash(kiro)];
  for (const action of ["skills", "mcp"]) {
    const result = runCli(repo, home, ["all", action], { ...profile, PATH: path.dirname(process.execPath) });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.ok(fs.existsSync(path.join(home, ".claude.json")));
  assert.ok(fs.existsSync(path.join(home, ".kiro/settings/mcp.json")));
  assert.deepEqual([treeHash(claude), treeHash(kiro)], unchanged);
});

test("Kiro CLI 的相对路径、卷根、主目录或其上级均回到默认目录", (t) => {
  const { KiroAdapter } = require("../src/adapters/kiro-adapter");
  const { root, home } = fixture(t);
  for (const configDir of ["relative", root, home, path.parse(home).root]) {
    const adapter = new KiroAdapter({ homeDir: home, configDir });
    assert.equal(adapter.userDir, path.join(home, ".kiro"));
  }
});
