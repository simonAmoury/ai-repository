"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { fixture, write, read, runCli } = require("./helpers");

function setup(t) {
  const { repo, root, home } = fixture(t);
  const global = path.join(root, "test-global.gitconfig");
  const codex = path.join(home, ".codex");
  const env = { ...process.env, AI_CONFIG_HOME: home, HOME: home, USERPROFILE: home, CODEX_HOME: codex,
    GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args) => {
    const result = spawnSync("git", ["-C", repo, "-c", "user.name=Tester", "-c", "user.email=test@example.invalid",
      "-c", "commit.gpgsign=false", ...args], { env, encoding: "utf8", timeout: 60000, stdio: "pipe" });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    // post-commit 等钩子不会改变 Git 退出码，保留真正的同步失败原因。
    assert.doesNotMatch(result.stderr, /用户配置自动同步失败/);
    return result.stdout.trim();
  };
  const cli = (...args) => runCli(repo, home, args, env);
  const succeed = (...args) => {
    const result = cli(...args);
    assert.equal(result.status, 0, result.stderr);
    return result;
  };
  const source = (name) => path.join(repo, "personal/codex/agents", name + ".toml");
  const target = (name) => path.join(codex, "agents", name + ".toml");
  const role = (name, content) => write(source(name),
    'name="' + name + '"\ndescription="test"\ndeveloper_instructions="' + content + '"\n');
  const skill = (name) => path.join(repo, "personal/skills", name, "SKILL.md");
  const copy = (name) => path.join(home, ".kiro/skills", name, "SKILL.md");
  const registered = () => {
    git("add", "--all");
    git("commit", "-m", "initial");
    succeed("codex", "skills");
    succeed("kiro", "skills");
    succeed("codex", "mcp");
    succeed("hooks", "install");
  };
  git("init", "-q");
  write(path.join(repo, "company/mcp/settings.json"), JSON.stringify({ mcpServers: { sample: { command: process.execPath } } }));
  return { repo, root, codex, global, git, cli, succeed, source, target, role, skill, copy, registered };
}

test("真实提交独立同步协作规则和记忆，跳过同一指令文件中含草稿的规则", (t) => {
  const { repo, root, git, succeed } = setup(t);
  const workflow = path.join(repo, "personal/rules/steering/agent-workflow.md");
  const memory = path.join(repo, "personal/rules/steering/memory-sync.md");
  write(workflow, "FLOW_1");
  write(memory, "MEMORY_1");
  git("add", "--all");
  git("commit", "-m", "initial");
  succeed("all", "skills");
  succeed("hooks", "install");
  function check(flow, memo) {
    for (const [rules, lessons = rules] of [
      [".codex/AGENTS.md"], [".claude/CLAUDE.md"],
      [".kiro/steering/ai-repository-workflow.md", ".kiro/steering/ai-repository-memory.md"],
    ]) {
      const readHome = (file) => read(path.join(root, "home", file));
      assert.ok(readHome(rules).includes(flow));
      assert.ok(readHome(lessons).includes(memo));
      assert.doesNotMatch(readHome(rules) + readHome(lessons), /DRAFT/);
    }
  }
  write(workflow, "FLOW_2");
  write(memory, "MEMORY_DRAFT");
  git("add", "--", workflow);
  git("commit", "-m", "workflow only");
  check("FLOW_2", "MEMORY_1");
  write(workflow, "FLOW_3");
  write(memory, "MEMORY_2");
  git("add", "--", workflow, memory);
  write(workflow, "FLOW_DRAFT");
  git("commit", "-m", "partial staging");
  check("FLOW_2", "MEMORY_2");

  // 下架记忆时同文件的协作规则仍有未提交草稿，不能把草稿带入用户配置。
  fs.unlinkSync(memory);
  git("add", "--", memory);
  git("commit", "-m", "remove memory");
  for (const file of [".codex/AGENTS.md", ".claude/CLAUDE.md", ".kiro/steering/ai-repository-workflow.md"]) {
    const data = read(path.join(root, "home", file));
    assert.match(data, /FLOW_2/);
    assert.doesNotMatch(data, /MEMORY_2|memory-sync|DRAFT/);
  }
  assert.ok(!fs.existsSync(path.join(root, "home/.kiro/steering/ai-repository-memory.md")));
});

test("真实提交只同步已提交的技能与角色，保留无关未暂存修改、删除和新增", (t) => {
  const { git, role, skill, copy, target, source, registered } = setup(t);
  for (const name of ["ops", "qa", "frontend"]) role(name, "published");
  for (const name of ["first", "other"]) write(skill(name), "published");
  registered();
  role("frontend", "draft");
  fs.unlinkSync(source("ops"));
  role("untracked", "untracked");
  role("qa", "qa2");
  write(skill("first"), "updated");
  write(skill("other"), "local notes");
  write(path.join(path.dirname(skill("broken")), "README.md"), "incomplete");
  git("add", "--", source("qa"), skill("first"));
  git("commit", "-m", "only qa and first");
  assert.match(read(target("qa")), /qa2/);
  assert.match(read(target("frontend")), /published/);
  assert.match(read(target("ops")), /published/);
  assert.ok(!fs.existsSync(target("untracked")));
  assert.equal(read(copy("first")), "updated");
  assert.equal(read(copy("other")), "published");
  const manifest = path.join(path.dirname(path.dirname(copy("first"))), ".ai-repository-skills.json");
  assert.deepEqual(Object.keys(JSON.parse(read(manifest)).skills), ["first", "other"]);
});

test("同一角色或技能有额外未提交内容时暂缓该项，干净的项目可同步", (t) => {
  const { git, role, skill, copy, target, source, registered } = setup(t);
  role("qa", "old");
  role("ops", "old");
  write(skill("example"), "old");
  registered();
  role("qa", "committed");
  role("ops", "committed");
  write(skill("example"), "committed");
  git("add", "--", source("qa"), source("ops"), skill("example"));
  role("qa", "local-draft");
  write(path.join(path.dirname(skill("example")), "untracked.txt"), "local-only");
  git("commit", "-m", "partial staging");
  assert.match(read(target("qa")), /old/);
  assert.match(read(target("ops")), /committed/);
  assert.equal(read(copy("example")), "old");
  assert.ok(!fs.existsSync(path.join(path.dirname(copy("example")), "untracked.txt")));
  git("add", "--", source("qa"), "personal/skills/example");
  git("commit", "-m", "finish changes");
  assert.match(read(target("qa")), /local-draft/);
  assert.equal(read(copy("example")), "committed");
});

test("Git 真的移除了最后一个角色目录时回收完整托管文件，保留用户文件", (t) => {
  const { role, git, source, target, codex, registered, succeed } = setup(t);
  role("ops", "published");
  role("qa", "published");
  registered();
  fs.appendFileSync(target("ops"), "# hand-written\n");
  git("rm", "--", "personal/codex/agents/ops.toml", "personal/codex/agents/qa.toml");
  git("commit", "-m", "remove directory");
  assert.equal(fs.existsSync(path.dirname(source("qa"))), false);
  assert.ok(!fs.existsSync(target("qa")));
  assert.match(read(target("ops")), /hand-written/);
  assert.deepEqual(Object.keys(JSON.parse(read(path.join(codex, ".ai-repository-roles.json"))).roles), ["ops"]);
  succeed("codex", "skills");
  assert.match(succeed("doctor", "codex").stderr, /ops/);
});

test("角色清单丢失时自检报错，重新安装可恢复摘要，后续下架无残留", (t) => {
  const { role, target, source, registered, codex, cli, succeed } = setup(t);
  role("qa", "published");
  registered();
  const manifest = path.join(codex, ".ai-repository-roles.json");
  fs.unlinkSync(manifest);
  const diagnosis = cli("doctor", "codex");
  assert.equal(diagnosis.status, 1);
  assert.match(diagnosis.stderr, /roles\.json|角色清单/);
  assert.equal(fs.existsSync(manifest), false);
  succeed("codex", "skills");
  assert.ok(fs.existsSync(manifest));
  fs.unlinkSync(source("qa"));
  fs.rmdirSync(path.dirname(source("qa")));
  assert.equal(cli("doctor", "codex").status, 1);
  succeed("codex", "skills");
  assert.equal(fs.existsSync(target("qa")), false);
  succeed("doctor", "codex");
});

test("Git Hook 注册保护全局或默认 Hook，并保持同路径幂等", (t) => {
  const { global, root, repo, git, cli, succeed } = setup(t);
  const custom = path.join(root, "existing hooks").replaceAll("\\", "/");
  write(global, '[core]\n hooksPath = "' + custom + '"\n');
  const conflict = cli("hooks", "install");
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /hooksPath/);
  assert.equal(git("config", "--get", "core.hooksPath"), custom);
  fs.unlinkSync(global);
  const file = path.join(repo, ".git/hooks/pre-commit");
  write(file, "#!/bin/sh\nexit 0\n");
  fs.chmodSync(file, 0o755);
  const defaultHook = cli("hooks", "install");
  assert.equal(defaultHook.status, 1);
  assert.match(defaultHook.stderr, /pre-commit/);
  assert.match(git("rev-parse", "--git-path", "hooks/pre-commit"), /\.git\/hooks\/pre-commit/);
  assert.equal(read(file), "#!/bin/sh\nexit 0\n");
  fs.unlinkSync(file);
  succeed("hooks", "install");
  assert.match(succeed("hooks", "install").stdout, /已安装/);
  assert.equal(git("config", "--local", "--get", "core.hooksPath"), ".githooks");
});

test("清单丢失且源已变更或已删除时不覆盖本机托管区，诊断指出不明来源", (t) => {
  const { role, source, target, registered, codex, cli, succeed } = setup(t);
  role("qa", "published");
  role("ops", "published");
  registered();
  const manifest = path.join(codex, ".ai-repository-roles.json");
  fs.unlinkSync(manifest);
  const local = read(target("qa")).replace("published", "manual");
  write(target("qa"), local);
  const orphan = read(target("ops"));
  fs.unlinkSync(source("ops"));
  role("qa", "upgrade");
  const result = succeed("codex", "skills");
  assert.match(result.stderr, /qa\.toml/);
  assert.match(result.stderr, /ops\.toml/);
  assert.equal(read(target("qa")), local);
  assert.equal(read(target("ops")), orphan);
  assert.deepEqual(JSON.parse(read(manifest)).roles, {});
  const report = cli("doctor", "codex");
  assert.equal(report.status, 1);
  assert.match(report.stderr, /ops\.toml/);
  assert.match(report.stderr, /qa\.toml/);
  fs.unlinkSync(manifest);
  fs.unlinkSync(source("qa"));
  fs.rmdirSync(path.dirname(source("qa")));
  assert.equal(cli("doctor", "codex").status, 1);
  assert.equal(fs.existsSync(manifest), false);
});

test("从旧目录迁移到共享源后，三端随真实提交、分支切换和合并只更新干净的角色和约定", (t) => {
  const { repo, root, role, source, git, succeed } = setup(t);
  const home = path.join(root, "home");
  const targets = [
    [".codex/agents/qa.toml", ".codex/AGENTS.md", ".agents/skills"],
    [".claude/agents/qa.md", ".claude/CLAUDE.md", ".claude/skills"],
    [".kiro/agents/qa.json", ".kiro/steering/spec-kit.md", ".kiro/skills"],
  ];
  role("qa", "original");
  role("ops", "stable");
  git("add", "--all");
  git("commit", "-m", "legacy");
  const main = git("branch", "--show-current");
  succeed("all", "skills");
  succeed("hooks", "install");
  git("switch", "-c", "shared");
  git("mv", "personal/codex/agents", "personal/agents");
  const dir = path.join(repo, "personal/agents");
  const qa = path.join(dir, "qa.toml");
  write(qa, read(qa).replace("original", "shared-version"));
  const spec = path.join(repo, "personal/spec-kit.md");
  write(spec, "## GitHub Spec Kit\n\nSAMPLE {{client}} skills");
  git("add", "--", qa, spec);
  git("commit", "-m", "move shared sources");
  const verify = (pattern) => {
    for (const [target, , skills] of targets) {
      assert.match(read(path.join(home, target)), pattern);
      assert.ok(!fs.existsSync(path.join(home, skills, "speckit-plan")));
    }
  };
  verify(/shared-version/);
  for (const [, instructions] of targets) {
    const client = instructions.split("/")[0].slice(1);
    assert.ok(read(path.join(home, instructions)).includes("SAMPLE " + client + " skills"));
  }
  git("switch", main);
  assert.ok(fs.existsSync(source("qa")));
  verify(/original/);
  git("merge", "--ff-only", "shared");
  verify(/shared-version/);
  const ops = path.join(dir, "ops.toml");
  write(qa, read(qa).replace("shared-version", "partial"));
  write(ops, read(ops).replace("stable", "next-version"));
  git("add", "--", qa, ops);
  write(qa, read(qa).replace("partial", "local-draft"));
  git("commit", "-m", "partial staging");
  verify(/shared-version/);
  for (const [target] of targets) {
    assert.match(read(path.join(home, target.replace("qa.", "ops."))), /next-version/);
  }
  for (const name of [".claude.json", ".codex/config.toml", ".kiro/settings/mcp.json", ".kiro/prompts"]) {
    assert.ok(!fs.existsSync(path.join(home, name)));
  }
});
