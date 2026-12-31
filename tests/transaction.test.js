"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { fixture, workspace, write, read, repositoryRoot } = require("./helpers");
const { CodexAdapter } = require("../src/adapters/codex-adapter");
const { ClaudeAdapter } = require("../src/adapters/claude-adapter");
const { KiroAdapter } = require("../src/adapters/kiro-adapter");
const { RepositoryConfig } = require("../src/core/repository-config");
const { SPEC_KIT } = require("../src/core/spec-kit");
const { MANIFEST } = require("../src/core/skill-installer");
const { applyChanges } = require("../src/core/files");

const output = { log() {}, warn() {} };
const role = (description) => 'name="qa"\ndescription="' + description + '"\ndeveloper_instructions="test"';

test("Windows 配置原子替换短暂被占用时重试，其他平台直接报告错误", (t) => {
  const { home } = workspace(t);
  const file = path.join(home, "roles.json");
  write(file, "before");
  const rename = fs.renameSync;
  let attempts = 0;
  t.mock.method(fs, "renameSync", (from, to) => {
    attempts++;
    if (attempts <= 2) throw Object.assign(new Error("busy"), { code: attempts === 1 ? "EPERM" : "EBUSY" });
    return rename(from, to);
  });
  const publish = () => applyChanges([{ file, expected: "before", content: "after" }]);
  if (process.platform === "win32") {
    assert.deepEqual(publish(), [file]);
    assert.equal(attempts, 3);
    assert.equal(read(file), "after");
  } else {
    assert.throws(publish, { code: "EPERM" });
    assert.equal(attempts, 1);
    assert.equal(read(file), "before");
  }
  assert.deepEqual(fs.readdirSync(home), ["roles.json"]);
});

test("替换受阻期间手写内容发生变化时停止重试，保留新内容", (t) => {
  const { home } = workspace(t);
  const file = path.join(home, "settings.json");
  write(file, "before");
  let attempts = 0;
  t.mock.method(fs, "renameSync", () => {
    attempts++;
    write(file, "manual");
    throw Object.assign(new Error("busy"), { code: "EPERM" });
  });
  assert.throws(() => applyChanges([{ file, expected: "before", content: "after" }]),
    process.platform === "win32" ? /同步期间配置已变化/ : /busy/);
  assert.equal(attempts, 1);
  assert.equal(read(file), "manual");
  assert.deepEqual(fs.readdirSync(home), ["settings.json"]);
});

test("替换前重验也可能暂时遇忙，必须在读到原内容后才能继续", (t) => {
  const { home } = workspace(t);
  const file = path.join(home, "roles.json");
  write(file, "before");
  const rename = fs.renameSync;
  const readFile = fs.readFileSync;
  let state = "ready";
  t.mock.method(fs, "renameSync", (from, to) => {
    if (state === "ready") {
      state = "busy";
      throw Object.assign(new Error("busy"), { code: "EPERM" });
    }
    assert.equal(state, "checked");
    return rename(from, to);
  });
  t.mock.method(fs, "readFileSync", (name, ...args) => {
    if (name === file && state === "busy") {
      state = "retry";
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    }
    if (name === file && state === "retry") state = "checked";
    return readFile(name, ...args);
  });
  const publish = () => applyChanges([{ file, content: "after" }]);
  if (process.platform === "win32") {
    assert.deepEqual(publish(), [file]);
    assert.equal(read(file), "after");
  } else {
    assert.throws(publish, { code: "EPERM" });
    assert.equal(readFile(file, "utf8"), "before");
  }
});

test("持续占用有重试上限，失败时回退同批其他已写入文件", (t) => {
  const { home } = workspace(t);
  const file = path.join(home, "roles.json");
  const first = path.join(home, "first.json");
  write(file, "before");
  let attempts = 0;
  let waitMs = 0;
  t.mock.method(Atomics, "wait", (_view, _index, _value, ms) => { waitMs += ms; });
  t.mock.method(fs, "renameSync", () => {
    attempts++;
    throw Object.assign(new Error("busy"), { code: "EBUSY" });
  });
  assert.throws(() => applyChanges([{ file: first, expected: null, content: "new" },
    { file, expected: "before", content: "after" }]), { code: "EBUSY" });
  assert.equal(attempts, process.platform === "win32" ? 8 : 1);
  assert.equal(waitMs, process.platform === "win32" ? 2575 : 0);
  assert.equal(read(file), "before");
  assert.deepEqual(fs.readdirSync(home), ["roles.json"]);
});

for (const deleted of [false, true]) {
  test(`同批失败后回退${deleted ? "删除" : "更新"}时保留并发写入，明确报告回退不完整`, (t) => {
    const { home } = workspace(t);
    const file = path.join(home, "first.json");
    const last = path.join(home, "last.json");
    write(file, "before");
    write(last, "before");
    const rename = fs.renameSync;
    const flush = fs.fsyncSync;
    let rollback = false;
    t.mock.method(fs, "renameSync", (from, to) => {
      if (to !== last) return rename(from, to);
      rollback = true;
      throw new Error("publish failed");
    });
    t.mock.method(fs, "fsyncSync", (fd) => {
      flush(fd);
      if (rollback) write(file, "manual");
    });
    assert.throws(() => applyChanges([{ file, content: deleted ? null : "updated" }, { file: last, content: "new" }]),
      (error) => /部分文件未能回退/.test(error.message) && error.cause?.message === "publish failed");
    assert.equal(read(file), "manual");
    assert.equal(read(last), "before");
    assert.deepEqual(fs.readdirSync(home).sort(), ["first.json", "last.json"]);
  });
}

const exclusiveCreate = process.platform === "win32" ? "copyFileSync" : "linkSync";

test("配置首次发布时并发出现同名文件，保留该文件并撤销本轮其他修改", (t) => {
  const { home } = workspace(t);
  const first = path.join(home, "first.json");
  const file = path.join(home, "new.json");
  write(first, "original");
  const create = fs[exclusiveCreate];
  t.mock.method(fs, exclusiveCreate, (from, to, ...args) => {
    if (to === file) write(file, "manual");
    return create(from, to, ...args);
  });
  assert.throws(() => applyChanges([{ file: first, content: "replacement" }, { file, expected: null, content: "new" }]),
    /配置已由其他程序创建/);
  assert.equal(read(file), "manual");
  assert.equal(read(first), "original");
  assert.deepEqual(fs.readdirSync(home).sort(), ["first.json", "new.json"]);
});

test("新文件已发布但临时文件清理失败时仍回退，双重故障保留原始错误", (t) => {
  const { home } = workspace(t);
  const file = path.join(home, "new.json");
  const unlink = fs.unlinkSync;
  const mock = t.mock.method(fs, "unlinkSync", (name) => {
    if (name.endsWith(".tmp")) throw new Error("cleanup failed");
    return unlink(name);
  });
  assert.throws(() => applyChanges([{ file, content: "new" }]), /cleanup failed/);
  assert.equal(fs.existsSync(file), false);
  t.mock.method(fs, exclusiveCreate, () => { throw new Error("publish failed"); });
  assert.throws(() => applyChanges([{ file, content: "new" }]), (error) =>
    error instanceof AggregateError && error.errors[0].message === "publish failed" && error.errors[1].message === "cleanup failed");
  mock.mock.restore();
  assert.equal(fs.existsSync(file), false);
});

test("Codex 和 Claude 在其他步骤失败时不留下新角色、被删的角色或新技能", (t) => {
  const { repo, home, cli } = fixture(t);
  const qa = path.join(repo, "personal/codex/agents/qa.toml");
  const active = path.join(home, ".codex/agents/qa.toml");
  const settings = path.join(home, ".claude/settings.json");
  write(qa, role("initial"));
  write(path.join(repo, "personal/skills/demo/SKILL.md"), "test");
  write(path.join(repo, "personal/claude/user-settings.json"), '{"env":{"DEMO":"test"}}');
  for (const client of ["codex", "claude"]) assert.equal(cli(client, "skills").status, 0);
  const original = read(active);
  const manifest = read(path.join(home, ".codex/.ai-repository-roles.json"));
  write(qa, role("new"));
  write(path.join(repo, "personal/skills/new/notes.md"), "incomplete");
  assert.equal(cli("codex", "skills").status, 1);
  assert.equal(read(active), original);
  fs.unlinkSync(qa);
  assert.equal(cli("codex", "skills").status, 1);
  assert.equal(read(active), original);
  assert.equal(read(path.join(home, ".codex/.ai-repository-roles.json")), manifest);
  write(path.join(repo, "personal/skills/new/SKILL.md"), "ready");
  write(settings, "{broken");
  assert.equal(cli("claude", "skills").status, 1);
  assert.equal(read(settings), "{broken");
  assert.ok(!fs.existsSync(path.join(home, ".claude/skills/new")));
  assert.equal(cli("codex", "skills").status, 0);
  assert.ok(!fs.existsSync(active));
});

function failRename(t, file) {
  const rename = fs.renameSync;
  return t.mock.method(fs, "renameSync", (from, to) => {
    if (to === file) throw new Error("simulated failure");
    return rename(from, to);
  });
}

function generate(cmd, args, { cwd }) {
  for (const name of SPEC_KIT) {
    write(path.join(cwd, "project/.agents/skills", name, "SKILL.md"), "---\nname: " + name + "\ndescription: official\n---\ncontent");
  }
  return { status: 0 };
}

for (const failAt of ["speckit-implement", "skills-manifest"]) {
  test("Codex 晚期故障完整回退共享技能、角色、Spec Kit 和清单 " + failAt, (t) => {
    const { repo, home } = fixture(t);
    const codex = path.join(home, ".codex");
    const dir = path.join(home, ".agents/skills");
    const adapter = new CodexAdapter({ repository: new RepositoryConfig(repo), homeDir: home, output, runSpecify: generate });
    const source = path.join(repo, "personal/codex/agents/qa.toml");
    write(source, role("initial"));
    write(path.join(repo, "personal/skills/first/SKILL.md"), "1");
    write(path.join(codex, "AGENTS.md"), "personal\n");
    adapter.installSkills();
    const keep = path.join(dir, "speckit-plan/SKILL.md");
    write(keep, "local");
    const saved = ["agents/qa.toml", "AGENTS.md", ".ai-repository-roles.json"].map((file) => path.join(codex, file));
    saved.push(path.join(dir, MANIFEST), keep);
    const originals = saved.map(read);
    write(source, role("new"));
    write(path.join(repo, "personal/skills/second/SKILL.md"), "2");
    write(path.join(repo, "personal/codex/spec-kit.md"), "## GitHub Spec Kit\n\nrules");
    write(path.join(repo, "personal/rules/steering/memory-sync.md"), "GLOBAL_MEMORY");
    write(path.join(repo, "personal/rules/steering/agent-workflow.md"), "GLOBAL_WORKFLOW");
    const mock = failRename(t, path.join(dir, failAt === "skills-manifest" ? MANIFEST : failAt));
    assert.throws(() => adapter.installSkills(), /simulated failure/);
    assert.deepEqual(saved.map(read), originals);
    assert.deepEqual(fs.readdirSync(dir).sort(), [MANIFEST, "first", "speckit-plan"].sort());
    mock.mock.restore();
    adapter.installSkills();
    assert.match(read(saved[0]), /new/);
    assert.match(read(saved[1]), /GLOBAL_MEMORY/);
    assert.match(read(saved[1]), /GLOBAL_WORKFLOW/);
    assert.equal(read(keep), "local");
    for (const name of SPEC_KIT) assert.ok(fs.existsSync(path.join(dir, name, "SKILL.md")));
  });
}

test("Claude 配置提交后发生清单写入失败，会恢复原有设置与技能", (t) => {
  const { repo, home } = fixture(t);
  const dir = path.join(home, ".claude/skills");
  const file = path.join(home, ".claude/settings.json");
  const original = '{"env":{"LOCAL":"mine"}}';
  const adapter = new ClaudeAdapter({ repository: new RepositoryConfig(repo), homeDir: home, output });
  adapter.installSkills();
  const manifest = read(path.join(dir, MANIFEST));
  write(file, original);
  write(path.join(repo, "personal/skills/demo/SKILL.md"), "demo");
  write(path.join(repo, "personal/claude/user-settings.json"), '{"env":{"REMOTE":"new"}}');
  failRename(t, path.join(dir, MANIFEST));
  assert.throws(() => adapter.installSkills(), /simulated failure/);
  assert.equal(read(file), original);
  assert.deepEqual(fs.readdirSync(dir), [MANIFEST]);
  assert.equal(read(path.join(dir, MANIFEST)), manifest);
});

for (const [Adapter, name, entry] of [
  [CodexAdapter, "codex", "AGENTS.md"], [ClaudeAdapter, "claude", "CLAUDE.md"],
  [KiroAdapter, "kiro", ".kiro/steering/ai-repository.md"],
]) {
  test(name + " 的项目入口、Hook、白名单和 Git 本地排除在锁冲突与发布失败时全部恢复", (t) => {
    const { home, project } = workspace(t);
    const adapter = new Adapter({ repository: new RepositoryConfig(repositoryRoot), homeDir: home, output });
    execFileSync("git", ["init", "-q", project]);
    const exclude = path.join(project, ".git/info/exclude");
    const current = read(exclude);
    const guard = path.join(project, "sql-guard.json");
    const main = path.join(project, entry);
    const hooks = path.join(project, ".claude/hooks-rules.md");
    write(main, "# manual\r\n");
    const assertOriginal = () => {
      assert.equal(read(main), "# manual\r\n");
      assert.equal(read(exclude), current);
      assert.equal(fs.existsSync(guard), false);
      assert.equal(fs.existsSync(hooks), false);
    };
    write(exclude + ".lock", "another process");
    assert.throws(() => adapter.installProject(project), /同步锁/);
    assertOriginal();
    assert.equal(read(exclude + ".lock"), "another process");
    fs.unlinkSync(exclude + ".lock");
    const mock = failRename(t, exclude);
    assert.throws(() => adapter.installProject(project), /simulated failure/);
    assertOriginal();
    mock.mock.restore();
    adapter.installProject(project);
    assert.match(read(main), /ai-repo/);
    assert.ok(fs.existsSync(guard));
    assert.match(read(exclude), /logs\/sql-audit\.log/);
  });
}

test("子目录的上级 Git 工作树损坏时不将其当作普通目录发布白名单和项目规则", (t) => {
  const { home, project } = workspace(t);
  const dir = path.join(project, "client");
  fs.mkdirSync(dir);
  write(path.join(project, ".git"), "gitdir: missing-worktree\n");
  for (const Adapter of [CodexAdapter, ClaudeAdapter, KiroAdapter]) {
    const adapter = new Adapter({ repository: new RepositoryConfig(repositoryRoot), homeDir: home, output });
    assert.throws(() => adapter.installProject(dir), /Git.*exclude/);
    assert.deepEqual(fs.readdirSync(dir), []);
  }
});

for (const [client, Adapter, entry] of [
  ["kiro", KiroAdapter, "steering/spec-kit.md"], ["claude", ClaudeAdapter, "CLAUDE.md"],
]) {
  test(client + " 角色、约定、官方技能及附带文件共用回退，失败后可重试并保留本地修改", (t) => {
    const { home, repo } = fixture(t);
    const dir = path.join(home, "." + client);
    const skills = path.join(dir, "skills");
    const manifest = path.join(skills, MANIFEST);
    const settings = path.join(dir, "settings.json");
    const user = path.join(dir, entry);
    const native = path.join(dir, "agents", client === "kiro" ? "qa.json" : "qa.md");
    const prompts = path.join(dir, "prompts");
    let calls = 0;
    const runSpecify = (cmd, args, { cwd }) => {
      calls++;
      assert.equal(cmd, "specify");
      assert.equal(args[args.indexOf("--integration") + 1], client === "kiro" ? "kiro-cli" : "claude");
      for (const name of SPEC_KIT) {
        if (client === "kiro") {
          const file = name.replace("speckit-", "speckit.") + ".md";
          write(path.join(cwd, "project/.kiro/prompts", file), "---\ndescription: example\n---\n\nRun " + name);
        } else {
          write(path.join(cwd, "project/.claude/skills", name, "SKILL.md"), "---\nname: " + name + "\ndescription: official\n---\ncontent");
        }
      }
      return { status: 0 };
    };
    const adapter = new Adapter({ repository: new RepositoryConfig(repo), homeDir: home, output, runSpecify });
    adapter.installSkills();
    const before = read(manifest);
    write(user, "manual\n");
    write(settings, '{"env":{"LOCAL":"custom"}}');
    if (client === "kiro") write(path.join(prompts, "speckit.plan.md"), "local prompt");
    write(path.join(repo, "personal/agents/qa.toml"), role("sample"));
    write(path.join(repo, "personal/spec-kit.md"), "## GitHub Spec Kit\n\n{{client}} skills");
    write(path.join(repo, "personal/claude/user-settings.json"), '{"env":{"NEW":"new"}}');
    write(path.join(repo, "personal/skills/demo/SKILL.md"), "demo");
    const mock = failRename(t, manifest);
    assert.throws(() => adapter.installSkills(), /simulated failure/);
    assert.equal(read(manifest), before);
    assert.equal(read(user), "manual\n");
    assert.equal(read(settings), '{"env":{"LOCAL":"custom"}}');
    assert.ok(!fs.existsSync(native));
    assert.ok(!fs.existsSync(path.join(dir, ".ai-repository-roles.json")));
    assert.deepEqual(fs.readdirSync(skills), [MANIFEST]);
    if (client === "kiro") assert.deepEqual(fs.readdirSync(prompts), ["speckit.plan.md"]);
    mock.mock.restore();
    adapter.installSkills();
    adapter.installSkills();
    assert.equal(calls, 2);
    assert.match(read(native), /sample/);
    assert.match(read(user), /^manual\n/);
    for (const name of SPEC_KIT) assert.ok(read(path.join(skills, name, "SKILL.md")).includes(name));
    if (client === "kiro") {
      assert.equal(fs.readdirSync(prompts).length, 9);
      assert.equal(read(path.join(prompts, "speckit.plan.md")), "local prompt");
      assert.match(read(path.join(skills, "speckit-plan/SKILL.md")), /Run speckit-plan/);
    } else {
      assert.deepEqual(JSON.parse(read(settings)).env, { LOCAL: "custom", NEW: "new" });
    }
  });
}
