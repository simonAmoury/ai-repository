"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { fixture, repositoryRoot, read, write, runCli } = require("./helpers");
const { installSkills, MANIFEST } = require("../src/core/skill-installer");
const MEMORY_RULE = "personal/rules/steering/memory-sync.md";

for (const [name, userFile, projectFile] of [
  ["codex", ".codex/AGENTS.md", "AGENTS.md"],
  ["claude", ".claude/CLAUDE.md", "CLAUDE.md"],
  ["kiro", ".kiro/steering/ai-repository-memory.md", ".kiro/steering/ai-repository.md"],
]) {
  test(name + " 全局记忆独立于项目安装，重复安装保留手写规则", (t) => {
    const { repo, home, project, cli } = fixture(t);
    const file = path.join(home, userFile);
    write(file, "custom\r\n");
    write(path.join(repo, MEMORY_RULE), "# GLOBAL_MEMORY");
    write(path.join(repo, "personal/rules/steering/demo.md"), "PROJECT_RULE");
    const install = () => {
      const result = cli(name, "skills");
      assert.equal(result.status, 0, result.stderr);
    };
    install();
    const first = read(file);
    assert.ok(first.startsWith("custom\r\n"));
    assert.equal(first.match(/GLOBAL_MEMORY/g)?.length, 1);
    install();
    assert.equal(read(file), first);
    const result = cli(name, "install", project);
    assert.equal(result.status, 0, result.stderr);
    const rules = read(path.join(project, projectFile));
    assert.match(rules, /PROJECT_RULE|demo.md/);
    assert.doesNotMatch(rules, /GLOBAL_MEMORY|memory-sync.md/);
    write(path.join(repo, MEMORY_RULE), "# UPDATED");
    install();
    assert.equal(read(file), first.replace("GLOBAL_MEMORY", "UPDATED"));
  });
}

test("隔离会话读取配置主工作区无需 Git，定向刷新与旧版安装均可定位记忆", (t) => {
  const { root, repo, home } = fixture(t);
  const skill = "personal/skills/managing-memory";
  const source = path.join(repo, skill);
  fs.cpSync(path.join(repositoryRoot, skill), source, { recursive: true });
  write(path.join(repo, "memory/global/lessons.md"), "shared");
  execFileSync("git", ["init", "-q", repo]);
  const run = (dir) => execFileSync(process.execPath, [path.join(dir, "resources/resolve-memory-root.js")], {
    env: { ...process.env, PATH: "" }, encoding: "utf8", stdio: "pipe",
  }).trim();
  const expected = path.join(repo, "memory");
  assert.equal(run(source), expected);
  const temp = path.join(root, "snapshot", skill);
  fs.cpSync(source, temp, { recursive: true });
  const dest = path.join(home, "skills");
  installSkills([{ name: "managing-memory", dir: temp }], dest, "copy", repo);
  const installed = path.join(dest, "managing-memory");
  assert.equal(run(installed), expected);
  const file = path.join(dest, MANIFEST);
  const manifest = JSON.parse(read(file));
  manifest.repositoryRoot = path.join(root, "missing");
  write(file, JSON.stringify(manifest));
  assert.throws(() => run(installed));
  delete manifest.repositoryRoot;
  manifest.skills["managing-memory"].source = source;
  write(file, JSON.stringify(manifest));
  assert.equal(run(installed), expected);
});

test("配置仓库和业务仓库各自使用主工作区，复制安装可在子目录读取", (t) => {
  const { root, repo, home } = fixture(t);
  const skill = "personal/skills/managing-memory";
  fs.cpSync(path.join(repositoryRoot, skill), path.join(repo, skill), { recursive: true });
  write(path.join(repo, "memory/global/lessons.md"), "shared");
  const business = path.join(root, "业务 项目");
  write(path.join(business, "src/example"), "demo");
  function linked(dir, name) {
    const target = path.join(root, name);
    const git = (...args) => execFileSync("git", ["-C", dir, "-c", "core.hooksPath=.test-no-hooks",
      "-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { stdio: "pipe" });
    git("init");
    git("add", ".");
    git("commit", "-m", "fixture");
    git("worktree", "add", "--detach", target);
    return target;
  }
  const config = linked(repo, "config-fix");
  const cwd = path.join(linked(business, "task-fix"), "src");
  const install = runCli(config, home, ["kiro", "skills"]);
  assert.equal(install.status, 0, install.stderr);
  const script = path.join(home, ".kiro/skills/managing-memory/resources/resolve-memory-root.js");
  const resolve = (...args) => execFileSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  assert.equal(resolve(), path.join(repo, "memory"));
  assert.equal(resolve("--project"), "业务 项目");
  assert.equal(resolve("--project", config), "repo");
  assert.equal(resolve("--project", home), "home");
  assert.throws(() => resolve("--project", path.join(root, "missing")));
  write(path.join(home, ".git"), "gitdir: missing");
  assert.throws(() => resolve("--project", home));
  assert.ok(runCli(config, home, ["memory", "status"]).stdout.includes(path.join(repo, "memory")));
});
