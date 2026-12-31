"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture, read, write } = require("./helpers");
const { treeHash } = require("../src/core/skill-installer");
const { RepositoryConfig } = require("../src/core/repository-config");
const { ClaudeAdapter } = require("../src/adapters/claude-adapter");
const { CodexAdapter } = require("../src/adapters/codex-adapter");
const { KiroAdapter } = require("../src/adapters/kiro-adapter");

const memory = "personal/rules/steering/memory-sync.md";
const workflow = "personal/rules/steering/agent-workflow.md";
const spec = "personal/spec-kit.md";
const block = (name, text) => `<!-- ai-repository:${name}:begin -->\n${text}\n<!-- ai-repository:${name}:end -->`;
const output = { log() {}, warn() {} };

test("三端按源下架用户约定，保留其他区块、手写内容和已有技能，自检只读", (t) => {
  const { repo, home, cli } = fixture(t);
  const entries = [".codex/AGENTS.md", ".claude/CLAUDE.md", ".kiro/steering/ai-repository-memory.md"];
  const keep = "\uFEFF# 本机\r\n手写 $&\r\n";
  for (const file of entries) write(path.join(home, file), keep);
  const skill = path.join(home, ".kiro/skills/speckit-plan/SKILL.md");
  write(skill, "local");
  write(path.join(repo, memory), "FIRST_MEMORY");
  write(path.join(repo, workflow), "FIRST_FLOW");
  const run = (...args) => {
    const r = cli(...args);
    assert.equal(r.status, 0, r.stderr);
  };
  run("all", "skills");
  fs.unlinkSync(path.join(repo, memory));
  const before = treeHash(home);
  const stale = cli("doctor", "all");
  assert.equal(stale.status, 1);
  assert.equal(stale.stderr.match(/用户配置待同步/g)?.length, 3);
  assert.equal(treeHash(home), before);
  run("all", "skills");
  for (const file of entries) {
    const text = read(path.join(home, file));
    assert.ok(text.startsWith(keep));
    assert.doesNotMatch(text, /FIRST_MEMORY|memory-sync/);
    if (!file.startsWith(".kiro")) assert.match(text, /FIRST_FLOW/);
  }
  const kiro = path.join(home, ".kiro/steering/ai-repository-workflow.md");
  assert.match(read(kiro), /FIRST_FLOW/);
  fs.unlinkSync(path.join(repo, workflow));
  run("all", "skills");
  assert.equal(fs.existsSync(kiro), false);
  for (const file of entries) assert.equal(read(path.join(home, file)), keep);
  run("doctor", "all");
  const clean = treeHash(home);
  run("all", "skills");
  assert.equal(treeHash(home), clean);
  assert.equal(read(skill), "local");
});

test("空白源不能清除历史指令，修复空白后一次写入同文件的多个变更", (t) => {
  const { repo, home, cli } = fixture(t);
  write(path.join(repo, memory), "MEMORY");
  write(path.join(repo, workflow), "FLOW");
  const install = cli("all", "skills");
  assert.equal(install.status, 0, install.stderr);
  const before = treeHash(home);
  fs.unlinkSync(path.join(repo, memory));
  write(path.join(repo, workflow), " \r\n");
  for (const args of [["all", "skills"], ["doctor", "all"]]) {
    const result = cli(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /agent-workflow\.md/);
    assert.equal(treeHash(home), before);
  }
  write(path.join(repo, workflow), "FLOW_V2");
  const refresh = cli("all", "skills");
  assert.equal(refresh.status, 0, refresh.stderr);
  for (const file of [".codex/AGENTS.md", ".claude/CLAUDE.md", ".kiro/steering/ai-repository-workflow.md"]) {
    const text = read(path.join(home, file));
    assert.doesNotMatch(text, /MEMORY/);
    assert.equal(text, block("agent-workflow", "FLOW_V2") + "\n");
  }
});

test("三端仅清除已下架的 Spec Kit 约定，不能恢复同次移除的区块或删用户文件", (t) => {
  const { repo, home } = fixture(t);
  write(path.join(repo, spec), "## GitHub Spec Kit\n{{client}} skills");
  write(path.join(repo, memory), "MEMORY");
  const adapters = [CodexAdapter, ClaudeAdapter, KiroAdapter].map(Adapter =>
    new Adapter({ repository: new RepositoryConfig(repo), homeDir: home, output }));
  const files = [".codex/AGENTS.md", ".claude/CLAUDE.md", ".kiro/steering/spec-kit.md"];
  for (const client of adapters) client.syncChanges({ specKit: true, memory: true });
  for (const file of files) assert.match(read(path.join(home, file)), /GitHub Spec Kit/);
  fs.unlinkSync(path.join(repo, spec));
  fs.unlinkSync(path.join(repo, memory));
  write(path.join(repo, workflow), "NEW_FLOW");
  for (const client of adapters) client.syncChanges({ specKit: true, memory: true, workflow: true });
  for (const file of files.slice(0, 2)) assert.equal(read(path.join(home, file)), block("agent-workflow", "NEW_FLOW") + "\n");
  assert.ok(!fs.existsSync(path.join(home, files[2])));
  assert.ok(!fs.existsSync(path.join(home, ".kiro/steering/ai-repository-memory.md")));
  write(path.join(home, files[2]), "## GitHub Spec Kit\nhandwritten");
  adapters[2].syncChanges({ specKit: true });
  assert.equal(read(path.join(home, files[2])), "## GitHub Spec Kit\nhandwritten");
});

test("定向同步和自检拒绝嵌套、交叉、残缺及来源中夹带的其他用户区块", (t) => {
  const { repo, home, cli } = fixture(t);
  const source = path.join(repo, memory);
  for (const [Adapter, name, relative] of [
    [CodexAdapter, "codex", ".codex/AGENTS.md"], [ClaudeAdapter, "claude", ".claude/CLAUDE.md"],
    [KiroAdapter, "kiro", ".kiro/steering/ai-repository-memory.md"],
  ]) {
    const adapter = new Adapter({ repository: new RepositoryConfig(repo), homeDir: home, output });
    const file = path.join(home, relative);
    const nested = block("memory-sync", block("agent-workflow", "DRAFT"));
    const crossed = block("memory-sync", "<!-- ai-repository:spec-kit:begin -->\nDRAFT") + "\n<!-- ai-repository:spec-kit:end -->";
    for (const [current, body] of [
      [nested, "MEMO"], [crossed, "MEMO"], [block("memory-sync", "<!-- ai-repository:agent-workflow:begin -->"), "MEMO"],
      ["handwritten", block("agent-workflow", "DRAFT")],
    ]) {
      write(file, current);
      write(source, body);
      assert.throws(() => adapter.syncChanges({ memory: true }), /托管区/);
      const result = cli("doctor", name);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /托管区/);
      assert.ok(result.stderr.includes(file), result.stderr);
      assert.equal(read(file), current);
    }
  }
});
