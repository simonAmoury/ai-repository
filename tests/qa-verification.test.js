"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture, repositoryRoot, read } = require("./helpers");
const { parseToml } = require("../src/core/mcp-toml");
const { treeHash } = require("../src/core/skill-installer");

test("QA 角色和按需验证资料可在三个客户端独立安装并读取", (t) => {
  const { repo, home, cli } = fixture(t);
  const name = "qa-verification";
  const role = "personal/agents/qa.toml";
  const skill = "personal/skills/" + name;
  for (const entry of [role, skill]) {
    fs.cpSync(path.join(repositoryRoot, entry), path.join(repo, entry), { recursive: true });
  }
  const source = parseToml(read(path.join(repo, role)));
  assert.ok(source.developer_instructions.includes(name));
  const result = cli("all", "skills");
  assert.equal(result.status, 0, result.stderr);
  const expected = treeHash(path.join(repo, skill));
  for (const client of [".agents", ".claude", ".kiro"]) {
    const dir = path.join(home, client, "skills", name);
    assert.equal(treeHash(dir), expected);
    const links = [...read(path.join(dir, "SKILL.md")).matchAll(/\]\((references\/[^)]+)\)/g)];
    assert.ok(links.length > 0);
    for (const [, file] of links) assert.ok(read(path.join(dir, file)).trim());
  }
  const codex = parseToml(read(path.join(home, ".codex/agents/qa.toml")));
  assert.equal(codex.developer_instructions, source.developer_instructions);
  assert.ok(read(path.join(home, ".claude/agents/qa.md")).endsWith(source.developer_instructions));
  assert.equal(JSON.parse(read(path.join(home, ".kiro/agents/qa.json"))).prompt, source.developer_instructions);
});
