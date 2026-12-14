"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture, repositoryRoot, read } = require("./helpers");
const { parseToml } = require("../src/core/mcp-toml");
const { treeHash } = require("../src/core/skill-installer");

const roles = {
  backend: "backend-delivery",
  frontend: "frontend-delivery",
  qa: "qa-verification",
  reviewer: "independent-review",
  ops: "release-readiness",
};

for (const [agent, name] of Object.entries(roles)) {
  test(`${agent} 角色和按需资料可在三个客户端独立安装并读取`, (t) => {
    verifyRole(t, agent, name);
  });
}

function verifyRole(t, agent, name) {
  const { repo, home, cli } = fixture(t);
  const role = `personal/agents/${agent}.toml`;
  const skill = "personal/skills/" + name;
  for (const entry of [role, skill]) {
    fs.cpSync(path.join(repositoryRoot, entry), path.join(repo, entry), { recursive: true });
  }
  const source = parseToml(read(path.join(repo, role)));
  assert.equal(source.name, agent);
  assert.ok(source.developer_instructions.includes(name));
  const result = cli("all", "skills");
  assert.equal(result.status, 0, result.stderr);
  const expected = treeHash(path.join(repo, skill));
  for (const client of [".agents", ".claude", ".kiro"]) {
    const dir = path.join(home, client, "skills", name);
    assert.equal(treeHash(dir), expected);
    const entry = read(path.join(dir, "SKILL.md"));
    assert.ok(entry.split(/\r?\n/).includes("name: " + name));
    const links = [...entry.matchAll(/\]\((references\/[^)]+)\)/g)];
    assert.ok(links.length > 0);
    const files = fs.readdirSync(path.join(dir, "references")).map(file => "references/" + file);
    assert.deepEqual(new Set(links.map(match => match[1])), new Set(files));
    for (const [, file] of links) assert.ok(read(path.join(dir, file)).trim());
  }
  const codex = parseToml(read(path.join(home, `.codex/agents/${agent}.toml`)));
  assert.equal(codex.developer_instructions, source.developer_instructions);
  assert.ok(read(path.join(home, `.claude/agents/${agent}.md`)).endsWith(source.developer_instructions));
  assert.equal(JSON.parse(read(path.join(home, `.kiro/agents/${agent}.json`))).prompt, source.developer_instructions);
}
