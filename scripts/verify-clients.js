"use strict";

// 真实 Specify CLI，三端文件验收。客户端是否能在会话中加载，需另用对应客户端复核。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { clientFixture, read, write } = require("../tests/helpers");
const { parseToml } = require("../src/core/mcp-toml");
const { RepositoryConfig } = require("../src/core/repository-config");
const { treeHash } = require("../src/core/skill-installer");
const { SPEC_KIT } = require("../src/core/spec-kit");

test("换机实测三端的六个角色、主 Agent 协作、技能、Spec Kit、记忆、项目规则、合成 MCP 和重复安装", (t) => {
  const { repo, home, project, env, run } = clientFixture(t);
  const at = (file) => path.join(home, file);
  const repository = new RepositoryConfig(repo);
  const skills = repository.skills();
  const roles = ["backend", "frontend", "ops", "product", "qa", "reviewer"];
  assert.deepEqual(fs.readdirSync(path.join(repo, "personal/agents")).filter((n) => n.endsWith(".toml")).sort(),
    roles.map((n) => n + ".toml"));
  const coordinator = "development-orchestration";
  for (const skill of [coordinator, "managing-memory", "slidev"]) {
    assert.ok(skills.some(({ name }) => name === skill), "工作流依赖的技能缺失 " + skill);
  }
  const workflow = read(path.join(repo, "personal/rules/steering/agent-workflow.md")).trim().replace(/\r\n/g, "\n");
  const memory = read(path.join(repo, "personal/rules/steering/memory-sync.md")).trim().replace(/\r\n/g, "\n");
  for (const marker of [coordinator, "`slidev`", "main/docs/presentation/", "`spawn_agent`", "`agent_type`", "`Agent`", "`subagent_type`", "`subagent`", "`use_subagent`"]) {
    assert.ok(workflow.includes(marker), "协作规则缺少 " + marker);
  }
  const fixtureMcp = { mcpServers: { fixture: { command: process.execPath, args: ["--version"] } } };
  write(path.join(repo, "personal/mcp/settings.json"), JSON.stringify(fixtureMcp));
  write(path.join(project, "sql-guard.json"), '{"allowedDatabases":["fixture"],"allowedOperations":["SELECT"]}');
  run(0, "memory", "init");
  const install = () => {
    run(0, "all", "skills");
    run(0, "all", "install", project);
    run(0, "all", "mcp");
    const result = run(0, "doctor", "all", project);
    assert.match(result.stdout, /0 个错误，0 个提示/, result.stderr);
  };
  install();
  for (const name of roles) {
    const source = parseToml(read(path.join(repo, "personal/agents", name + ".toml")));
    assert.deepEqual(parseToml(read(at(`.codex/agents/${name}.toml`))), source);
    const claude = read(at(`.claude/agents/${name}.md`));
    const expected = `---\nname: ${name}\ndescription: ${JSON.stringify(source.description)}\n---\n\n`;
    assert.equal(claude.trimEnd(), (expected + source.developer_instructions).trimEnd());
    const kiro = JSON.parse(read(at(`.kiro/agents/${name}.json`)));
    assert.equal(kiro.name, name);
    assert.equal(kiro.prompt, source.developer_instructions);
    assert.equal(kiro.description, source.description);
    assert.ok(kiro.includeMcpJson && !kiro.allowedTools && !kiro.permissions);
    for (const root of ["~/.kiro", ".kiro"]) {
      assert.ok(kiro.resources.includes("file://" + root + "/steering/**/*.md"), name);
      assert.ok(kiro.resources.includes("skill://" + root + "/skills/*/SKILL.md"), name);
    }
  }
  for (const [client, dir, rules, invocation] of [
    ["codex", ".agents/skills", ".codex/AGENTS.md", "$speckit-*"],
    ["claude", ".claude/skills", ".claude/CLAUDE.md", "/speckit-*"],
    ["kiro", ".kiro/skills", ".kiro/steering/spec-kit.md", "/speckit.*"],
  ]) {
    const instructions = read(at(rules));
    assert.ok(instructions.includes(invocation) && instructions.includes(`ai-config.js ${client} skills`));
    assert.doesNotMatch(instructions, /{{\w+}}/);
    for (const [scope, source] of [["workflow", workflow], ["memory", memory]]) {
      const globalRules = client === "kiro" ? read(at(`.kiro/steering/ai-repository-${scope}.md`)) : instructions;
      assert.equal(globalRules.replace(/\r\n/g, "\n").split(source).length, 2, `${client} 应只包含一份 ${scope}`);
    }
    for (const skill of [coordinator, "slidev"]) {
      const main = at(path.join(dir, skill));
      const entry = read(path.join(main, "SKILL.md"));
      assert.ok(entry.split(/\r?\n/).includes("name: " + skill));
      const references = new Set(Array.from(entry.matchAll(/\]\(references\/([^#)]+)(?:#[^)]*)?\)/g), (m) => m[1]));
      assert.deepEqual(references, new Set(fs.readdirSync(path.join(main, "references"))));
      if (skill === "slidev") assert.ok(references.has("core-exporting.md"));
      for (const file of references) assert.ok(read(path.join(main, "references", file)).trim());
    }
    for (const { name, dir: source } of skills) assert.equal(treeHash(at(path.join(dir, name))), treeHash(source));
    const resolver = at(path.join(dir, "managing-memory/resources/resolve-memory-root.js"));
    const root = execFileSync(process.execPath, [resolver], { env, cwd: project, encoding: "utf8" }).trim();
    assert.equal(path.relative(root, path.join(repo, "memory")), "");
    const name = execFileSync(process.execPath, [resolver, "--project", project], { env, cwd: project, encoding: "utf8" });
    assert.equal(name.trim(), path.basename(project));
    for (const name of SPEC_KIT) {
      const skill = read(at(path.join(dir, name, "SKILL.md")));
      assert.ok(skill.includes(name));
      if (client !== "kiro") continue;
      const prompt = read(at(".kiro/prompts/" + name.replace("-", ".") + ".md"));
      const body = prompt.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
      assert.ok(body.trim() && skill.endsWith(body), name);
    }
  }
  for (const file of ["AGENTS.md", "CLAUDE.md", ".kiro/steering/ai-repository.md"]) {
    let text = read(path.join(project, file));
    assert.doesNotMatch(text, /agent-workflow\.md|development-orchestration|memory-sync\.md|每次开发前加载用户级/);
    if (file === "CLAUDE.md") {
      assert.match(text, /@\.claude\/hooks-rules\.md/);
      text += read(path.join(project, ".claude/hooks-rules.md"));
    }
    for (const marker of ["变更影响边界", "代码作者名规则", "MySQL SQL Guard", "MySQL SQL Audit Log"]) {
      assert.ok(text.includes(marker), `${file} 缺少 ${marker}`);
    }
  }
  assert.ok(!fs.existsSync(path.join(project, ".specify")));
  const state = () => [treeHash(home), treeHash(project)];
  const first = state();
  install();
  assert.deepEqual(state(), first);

  const prompt = at(".kiro/prompts/speckit.plan.md");
  const original = read(prompt);
  fs.unlinkSync(prompt);
  assert.match(run(1, "doctor", "kiro").stderr, /speckit\.plan\.md/);
  run(0, "kiro", "skills");
  assert.equal(read(prompt), original);
  write(prompt, "# custom prompt");
  const skill = at(".kiro/skills/speckit-plan");
  const hash = treeHash(skill);
  fs.rmSync(skill, { recursive: true });
  run(0, "kiro", "skills");
  assert.equal(treeHash(skill), hash);
  assert.equal(read(prompt), "# custom prompt");
  run(0, "doctor", "all", project);
});

test("Windows 下实际 Specify 模板按指针续做新旧规格，临时环境变量不改指针或任务", {
  skip: process.platform !== "win32",
}, (t) => {
  const { project, env, run } = clientFixture(t);
  const at = (...parts) => path.join(project, ...parts);
  const call = (exe, args, vars = {}) => execFileSync(exe, args, {
    cwd: project, env: { ...env, ...vars }, encoding: "utf8", windowsHide: true, timeout: 60000, stdio: "pipe",
  }).trim();
  const git = (...args) => call("git", args);
  git("config", "user.name", "Local Test");
  git("config", "user.email", "local@example.invalid");
  git("config", "core.hooksPath", ".no-hooks");
  run(0, "all", "install", project);
  assert.ok(!fs.existsSync(at(".specify")));
  const name = "spec/spec-order-export";
  const old = "specs/001-old";
  for (const file of [name + "/spec.md", ".specify/feature.json", name + "/.agent-artifacts/qa/test/demo.log"]) {
    git("check-ignore", "-q", "--", file);
  }
  call("specify", ["init", "--here", "--integration", "none", "--script", "ps", "--non-interactive", "--force"]);
  const resolve = (vars) => JSON.parse(call("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy",
    "Bypass", "-File", at(".specify/scripts/powershell/check-prerequisites.ps1"), "-Json", "-PathsOnly"], vars)).FEATURE_DIR;
  for (const dir of [name, old]) {
    write(at(dir, "spec.md"), "# Demo");
    write(at(dir, "tasks.md"), "- [ ] T004");
  }
  for (const [primary, other] of [[name, old], [old, name]]) {
    write(at(".specify/feature.json"), JSON.stringify({ custom: "keep", feature_directory: primary }));
    const before = treeHash(project);
    assert.equal(path.relative(at(primary), resolve()), "");
    assert.equal(path.relative(at(other), resolve({ SPECIFY_FEATURE_DIRECTORY: other })), "");
    assert.equal(path.relative(at(primary), resolve()), "");
    assert.equal(treeHash(project), before);
  }
});
