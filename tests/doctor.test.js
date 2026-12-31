"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { fixture, read, repositoryRoot, runCli, write } = require("./helpers");
const { MANIFEST, treeHash } = require("../src/core/skill-installer");

test("doctor 只读发现反向规则、历史整目录排除和同名文件冲突", (t) => {
  const { project, cli, repo } = fixture(t);
  const git = (...args) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8", stdio: "pipe" });
  git("init", "-q");
  write(path.join(repo, "company/mcp/settings.json"), '{"mcpServers":{}}');
  write(path.join(project, "sql-guard.json"), '{"allowedDatabases":["test"],"allowedOperations":["SELECT"]}');
  for (const args of [["skills"], ["mcp"], ["install", project]]) {
    const setup = cli("codex", ...args);
    assert.equal(setup.status, 0, setup.stderr);
  }
  const diagnose = () => cli("doctor", "codex", project);
  assert.match(diagnose().stdout, /0 个错误，0 个提示/);
  write(path.join(project, "spec/payment_spec.rb"), "business");
  write(path.join(project, ".gitignore"), "!/.agent-artifacts/\n!/.agent-artifacts/**\n");
  write(path.join(project, ".specify"), "occupied");
  assert.match(git("check-ignore", "-v", "--", ".agent-artifacts/task/main/log.txt"), /!\/\.agent-artifacts\//);
  const before = treeHash(project);
  const result = diagnose();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /未忽略示例 .agent-artifacts/);
  assert.match(result.stderr, /整目录规则可能隐藏业务测试/);
  assert.match(result.stderr, /\.specify\/ 存在同名文件/);
  assert.equal(treeHash(project), before);
});

test("doctor 检出用户工作流引用但整份未同步到源仓库的技能，只报告一次", (t) => {
  const { root, repo, cli } = fixture(t);
  write(path.join(repo, "company/mcp/settings.json"), '{"mcpServers":{}}');
  write(path.join(repo, "personal/rules/steering/agent-workflow.md"), "演示时使用 `slidev`");
  const setup = cli("all", "skills");
  assert.equal(setup.status, 0, setup.stderr);
  assert.equal(cli("all", "mcp").status, 0);
  const before = treeHash(root);
  const result = cli("doctor", "all");
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stderr.match(/引用的技能 slidev 缺少仓库源目录/g)?.length, 1);
  assert.equal(treeHash(root), before);
  write(path.join(repo, "personal/skills/slidev/SKILL.md"), "restored");
  assert.equal(cli("all", "skills").status, 0);
  const restored = cli("doctor", "all");
  assert.equal(restored.status, 0, restored.stderr);
});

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

test("默认与自定义 CODEX_HOME 共用技能后均能自检，只写当前目录且不接管第三个目录", (t) => {
  const { root, repo, home } = fixture(t);
  const standard = path.join(home, ".codex");
  const custom = path.join(root, "desktop profile");
  const other = path.join(root, "unregistered");
  const file = path.join(home, ".agents/skills", MANIFEST);
  const source = path.join(repo, "personal/rules/steering/agent-workflow.md");
  write(source, "workflow version 1");
  write(path.join(repo, "company/mcp/settings.json"), '{"mcpServers":{}}');
  const run = (profile, ...args) => runCli(repo, home, args, {
    AI_CONFIG_HOME: "", HOME: home, USERPROFILE: home, CODEX_HOME: profile,
  });
  const ok = (...args) => {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr);
  };
  for (const profile of [standard, custom]) {
    ok(profile, "codex", "skills");
    ok(profile, "codex", "mcp");
    if (profile === standard) assert.equal(JSON.parse(read(file)).codexHomes, undefined);
  }
  const both = JSON.parse(read(file));
  assert.deepEqual(both.codexHomes, [standard, custom].sort());
  assert.equal(both.codexHome, custom);
  for (const profile of [standard, custom]) ok(profile, "doctor", "codex");
  const before = treeHash(root);
  const missing = run(other, "doctor", "codex");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /未登记到当前仓库/);
  assert.equal(treeHash(root), before);
  write(source, "workflow version 2");
  ok(standard, "codex", "skills");
  ok(standard, "doctor", "codex");
  assert.match(read(path.join(custom, "AGENTS.md")), /version 1/);
  assert.match(run(custom, "doctor", "codex").stderr, /用户配置待同步/);
  ok(custom, "codex", "skills");
  assert.deepEqual(JSON.parse(read(file)), both);
  for (const profile of [standard, custom]) ok(profile, "doctor", "codex");

  // 另一份克隆首次接入时不继承旧仓库的目录授权。
  write(file, JSON.stringify({ ...both, repositoryRoot: path.join(root, "other-repo") }));
  ok(standard, "codex", "skills");
  assert.equal(JSON.parse(read(file)).codexHomes, undefined);
  assert.match(run(custom, "doctor", "codex").stderr, /未登记到当前仓库/);
  write(file, JSON.stringify({ ...both, codexHomes: [custom, "../other"] }));
  const corrupt = treeHash(root);
  const invalid = run(standard, "codex", "skills");
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Codex 目录登记无效/);
  assert.equal(treeHash(root), corrupt);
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
