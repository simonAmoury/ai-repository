"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture, repositoryRoot, read } = require("./helpers");
const { parseToml } = require("../src/core/mcp-toml");

test("三端安装 Product 时保留完整指令、按需参考文件和已有记忆技能", (t) => {
  const { repo, home, cli } = fixture(t);
  const role = "personal/agents/product.toml";
  const skill = "product-management";
  for (const name of [role, "personal/skills/" + skill, "personal/skills/managing-memory"]) {
    fs.cpSync(path.join(repositoryRoot, name), path.join(repo, name), { recursive: true });
  }
  const expected = parseToml(read(path.join(repo, role))).developer_instructions;
  assert.ok(expected.includes(skill));
  assert.match(expected, /PRD.*原型图.*流程图或状态图/);
  const result = cli("all", "skills");
  assert.equal(result.status, 0, result.stderr);
  const installed = [
    [".agents", parseToml(read(path.join(home, ".codex/agents/product.toml"))).developer_instructions],
    [".claude", read(path.join(home, ".claude/agents/product.md")).split("---\n\n").pop()],
    [".kiro", JSON.parse(read(path.join(home, ".kiro/agents/product.json"))).prompt],
  ];
  for (const [client, instructions] of installed) {
    assert.equal(instructions.trim(), expected.trim());
    const base = path.join(home, client, "skills");
    assert.ok(fs.existsSync(path.join(base, "managing-memory/SKILL.md")));
    const content = read(path.join(base, skill, "SKILL.md"));
    assert.match(content, /PRD.*原型图/);
    const template = read(path.join(base, skill, "references/deliverables.md"));
    assert.match(template, /嵌入关键页面原型图/);
    assert.match(template, /无界面.*流程图或状态图/);
    const links = [...content.matchAll(/\]\((references\/[^)]+\.md)\)/g)].map(m => m[1]);
    const files = fs.readdirSync(path.join(repo, "personal/skills", skill, "references"));
    assert.ok(files.length);
    assert.deepEqual(links.sort(), files.map(file => "references/" + file).sort());
    for (const link of links) {
      assert.equal(read(path.join(base, skill, link)), read(path.join(repo, "personal/skills", skill, link)));
    }
  }
});
