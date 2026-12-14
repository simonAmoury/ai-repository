"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture, read, workspace, write } = require("./helpers");
const { SPEC_KIT, restoreSpecKit, specKitStatus } = require("../src/core/spec-kit");
const { installCodexUserConfig } = require("../src/core/codex-user-config");

function setup(t) {
  const { repo, home } = fixture(t);
  const source = (name) => path.join(repo, "personal/codex/agents", name + ".toml");
  const target = (name) => path.join(home, "agents", name + ".toml");
  const role = (name) => 'name = "' + name + '"\ndescription = "role"\ndeveloper_instructions = "task"\n';
  const warnings = [];
  const install = () => installCodexUserConfig(repo, home, { warn: (msg) => warnings.push(msg), log() {} });
  for (const name of ["qa", "backend", "ops"]) write(source(name), role(name));
  return { source, target, role, install, warnings, home, repo };
}

test("旧 Codex 接口保留排除式范围，新协作规则支持独立同步和全量安装", (t) => {
  const { repo, home, target, install } = setup(t);
  const file = path.join(home, "AGENTS.md");
  write(path.join(repo, "personal/codex/spec-kit.md"), "## GitHub Spec Kit\nfixture");
  write(path.join(repo, "personal/rules/steering/memory-sync.md"), "MEMORY_ONLY");
  write(path.join(repo, "personal/rules/steering/agent-workflow.md"), "COORDINATOR");
  const sync = (scope) => installCodexUserConfig(repo, home, { log() {} }, scope);
  sync({ roles: false });
  const before = read(file);
  assert.match(before, /GitHub Spec Kit/);
  assert.match(before, /MEMORY_ONLY/);
  assert.doesNotMatch(before, /COORDINATOR/);
  assert.ok(!fs.existsSync(target("qa")));
  sync({ specKit: false, memory: false });
  assert.match(read(target("qa")), /task/);
  assert.equal(read(file), before);
  sync({ workflow: true });
  assert.match(read(file), /COORDINATOR/);
  const updated = read(file);
  install();
  assert.equal(read(file), updated);
});

test("验证全部源角色、用户合并结果和标记再写入，单项异常不部分升级", (t) => {
  const { source, target, install, role, home } = setup(t);
  install();
  const before = read(target("backend"));
  write(source("backend"), role("backend").replace("task", "new"));
  for (const invalid of ['name = "qa"', role("other"), role("qa") + "bad ="]) {
    write(source("qa"), invalid);
    assert.throws(install);
    assert.equal(read(target("backend")), before);
  }
  write(source("qa"), role("qa"));
  const original = read(target("qa"));
  for (const extra of ["# ai-repository:qa:end", 'name = "other"']) {
    write(target("qa"), original + extra);
    assert.throws(install);
    assert.equal(read(target("backend")), before);
    assert.equal(read(target("qa")), original + extra);
  }
  write(target("qa"), original);
  const rename = fs.renameSync;
  write(source("qa"), role("qa").replace("task", "new"));
  t.mock.method(fs, "renameSync", (from, to) => {
    if (to === target("qa")) throw new Error("write failure");
    return rename(from, to);
  });
  assert.throws(install, /write failure/);
  assert.equal(read(target("backend")), before);
  assert.ok(fs.existsSync(home));
});

test("仅下架内容未变的自管角色，自定义内容和无关角色保留", (t) => {
  const { source, target, install, role, warnings } = setup(t);
  install();
  write(target("custom"), role("custom"));
  const edited = read(target("qa")).replace("task", "mine");
  write(target("qa"), edited);
  fs.appendFileSync(target("ops"), "# local addition\n");
  install();
  assert.equal(read(target("qa")), edited);
  for (const name of ["qa", "ops", "backend"]) fs.unlinkSync(source(name));
  install();
  assert.ok(!fs.existsSync(target("backend")));
  assert.equal(read(target("custom")), role("custom"));
  assert.match(read(target("ops")), /local addition/);
  assert.equal(read(target("qa")), edited);
  assert.match(warnings.join(" "), /qa/);
});

test("Spec Kit 在隔离目录一次补齐九个技能，保留本机目录，重复执行不初始化项目", (t) => {
  const { home, project } = workspace(t);
  const dir = path.join(home, ".agents/skills");
  const first = path.join(dir, SPEC_KIT[0], "SKILL.md");
  write(first, "customized");
  const generate = (cmd, args, { cwd }) => {
    assert.equal(cmd, "specify");
    assert.notEqual(cwd, project);
    assert.ok(args.includes("codex") && args.includes("--non-interactive"));
    for (const name of SPEC_KIT) {
      write(path.join(cwd, "project/.agents/skills", name, "SKILL.md"), '---\nname: "' + name + '"\ndescription: official\n---\nexample');
    }
    return { status: 0 };
  };
  const output = { warn() {}, log() {} };
  assert.equal(restoreSpecKit(dir, output, generate).length, 8);
  assert.equal(read(first), "customized");
  assert.deepEqual(specKitStatus(dir), { missing: [], custom: [SPEC_KIT[0]] });
  assert.deepEqual(restoreSpecKit(dir, output, () => assert.fail("unexpected init")), []);
  assert.equal(fs.existsSync(path.join(project, ".specify")), false);
});

test("缺少 Specify 或模板不完整时明确告警，不留下半套技能", (t) => {
  const { home } = workspace(t);
  const messages = [];
  for (const outcome of [{ error: { code: "ENOENT" } }, { status: 1 }, { status: 0 }]) {
    restoreSpecKit(home, { warn: (m) => messages.push(m) }, () => outcome);
    assert.deepEqual(fs.readdirSync(home), []);
  }
  assert.equal(messages.length, 3);
  assert.ok(messages.every((m) => m.includes("codex skills")));
});

test("Specify 输出中有截断技能时不安装该批中的其他技能", (t) => {
  const { home } = workspace(t);
  const warnings = [];
  const result = restoreSpecKit(home, { log() {}, warn: (msg) => warnings.push(msg) }, (cmd, args, { cwd }) => {
    for (const name of SPEC_KIT) {
      const body = name === "speckit-plan" ? "" : "content";
      write(path.join(cwd, "project/.agents/skills", name, "SKILL.md"),
        `---\nname: ${name}\ndescription: official\n---\n${body}`);
    }
    return { status: 0 };
  });
  assert.deepEqual(result, []);
  assert.deepEqual(fs.readdirSync(home), []);
  assert.match(warnings.join(" "), /输出不完整/);
});
