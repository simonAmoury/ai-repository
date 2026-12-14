"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { fixture, read, write } = require("./helpers");
const { MANIFEST } = require("../src/core/skill-installer");

function setup(t) {
  const { repo, home, cli } = fixture(t);
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=Tester",
    "-c", "user.email=test@example.invalid", "-c", "core.hooksPath=.test-no-hooks", ...args],
  { encoding: "utf8", stdio: "pipe" }).trim();
  git("init");
  const commit = () => {
    git("add", "--all");
    git("commit", "-m", "test");
    return git("rev-parse", "HEAD");
  };
  const files = {
    memory: "personal/rules/steering/memory-sync.md",
    spec: "personal/codex/spec-kit.md", role: "personal/codex/agents/qa.toml",
    skill: "personal/skills/demo/SKILL.md", settings: "personal/claude/user-settings.json",
  };
  const update = (key, value) => write(path.join(repo, files[key]), value);
  const role = 'name = "qa"\ndescription = "sample"\ndeveloper_instructions = "example"\n';
  update("role", role);
  update("skill", "first");
  update("settings", '{"env":{"DEMO":"1"}}');
  let before = commit();
  const sync = () => {
    const next = commit();
    const result = cli("hooks", "sync-skills", before, next);
    before = next;
    return result;
  };
  return { home, cli, repo, sync, update, role };
}

test("Git Hook 按来源和变更范围同步，跳过未接入的客户端和 MCP", (t) => {
  const { home, cli, sync, update, role } = setup(t);
  const codex = path.join(home, ".codex/agents/qa.toml");
  const settings = path.join(home, ".claude/settings.json");
  const kiro = path.join(home, ".kiro/skills");
  fs.mkdirSync(kiro, { recursive: true });
  for (const agent of ["claude", "codex"]) assert.equal(cli(agent, "skills").status, 0);
  write(settings, '{"env":{"DEMO":"mine"}}');
  write(codex, read(codex).replace("example", "custom"));
  update("skill", "second");
  const result = sync();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(settings), '{"env":{"DEMO":"mine"}}');
  assert.match(read(codex), /custom/);
  assert.deepEqual(fs.readdirSync(kiro), []);
  update("memory", "GLOBAL_MEMORY");
  assert.equal(sync().status, 0);
  for (const file of [".codex/AGENTS.md", ".claude/CLAUDE.md"]) assert.match(read(path.join(home, file)), /GLOBAL_MEMORY/);
  assert.equal(fs.existsSync(path.join(home, ".kiro/steering")), false);
  update("spec", "## GitHub Spec Kit\n\nOnly instructions\n");
  assert.equal(sync().status, 0);
  assert.match(read(path.join(home, ".codex/AGENTS.md")), /Only instructions/);
  assert.equal(fs.existsSync(path.join(home, ".agents/skills/speckit-plan")), false);
  assert.match(read(codex), /custom/);
  write(codex, read(codex).replace("custom", "example"));
  update("role", role.replace("example", "updated"));
  assert.equal(sync().status, 0);
  assert.match(read(codex), /updated/);
  assert.equal(read(settings), '{"env":{"DEMO":"mine"}}');
  update("settings", '{"env":{"DEMO":"new"}}');
  assert.equal(sync().status, 0);
  assert.equal(JSON.parse(read(settings)).env.DEMO, "new");
  assert.equal(fs.existsSync(path.join(home, ".codex/config.toml")), false);
  assert.equal(fs.existsSync(path.join(home, ".claude.json")), false);
});

test("一个客户端清单损坏不会阻断其他客户端，异源仓库不自动接管", (t) => {
  const { home, cli, sync, update, repo } = setup(t);
  for (const agent of ["claude", "codex", "kiro"]) assert.equal(cli(agent, "skills").status, 0);
  const claude = path.join(home, ".claude/skills", MANIFEST);
  const codex = path.join(home, ".agents/skills", MANIFEST);
  const foreign = JSON.stringify({ ...JSON.parse(read(codex)), repositoryRoot: path.join(repo, "other") });
  write(codex, foreign);
  write(claude, "{broken");
  update("skill", "second");
  const result = sync();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /claude/);
  assert.equal(read(claude), "{broken");
  assert.equal(read(codex), foreign);
  assert.equal(read(path.join(home, ".kiro/skills/demo/SKILL.md")), "second");
});

test("仓库的 Claude 设置不接管本机令牌、模型或者 hooks", (t) => {
  const { cli, home, repo } = fixture(t);
  const file = path.join(home, ".claude/settings.json");
  const original = '{"model":"mine","env":{"ANTHROPIC_AUTH_TOKEN":"local"}}';
  write(file, original);
  for (const bad of [{ env: [] }, { env: { ANTHROPIC_AUTH_TOKEN: "bad-secret" } }, { model: "other" }, { hooks: {} }]) {
    write(path.join(repo, "personal/claude/user-settings.json"), JSON.stringify(bad));
    const result = cli("claude", "skills");
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stderr, /bad-secret/);
    assert.equal(read(file), original);
  }
});
