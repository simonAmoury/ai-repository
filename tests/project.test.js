"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { fixture, workspace, write, read, repositoryRoot } = require("./helpers");
const { RULES_START, RULES_END, renderInlineRules } = require("../src/core/inline-rules");
const { updateManagedBlock } = require("../src/core/managed-block");
const { RepositoryConfig } = require("../src/core/repository-config");
const { checkArtifactIgnores, checkSqlGuard } = require("../src/core/project-support");
const { ClaudeAdapter, relativeImport } = require("../src/adapters/claude-adapter");
const { KiroAdapter } = require("../src/adapters/kiro-adapter");
const { CodexAdapter } = require("../src/adapters/codex-adapter");

const repository = new RepositoryConfig(repositoryRoot);
const output = { log() {}, warn() {} };

test("旧版通用规则迁到手写规则之后，保留 BOM、CRLF 和特殊字符，不重复追加", (t) => {
  const { home, project } = workspace(t);
  const manual = "\ufeff# 本项目约定\r\n" + "项目内容$&$$".repeat(200) + "\r\n尾部必须可见\r\n";
  const legacy = updateManagedBlock(manual, RULES_START, RULES_END, "old", "prepend");
  for (const [Adapter, name] of [[CodexAdapter, "AGENTS.md"], [KiroAdapter, ".kiro/steering/ai-repository.md"]]) {
    const file = path.join(project, name);
    write(file, legacy);
    const adapter = new Adapter({ repository, homeDir: home, output });
    adapter.installProject(project);
    const first = read(file);
    assert.ok(first.startsWith(manual));
    assert.equal(first.indexOf(RULES_START), first.lastIndexOf(RULES_START));
    assert.ok(first.indexOf("尾部必须可见") < first.indexOf(RULES_START));
    assert.ok(Buffer.byteLength(first) < 32768);
    adapter.installProject(project);
    assert.equal(read(file), first);
  }
  const rules = renderInlineRules(repository, ["personal", "company"]);
  assert.ok(Buffer.byteLength(rules) < 16 * 1024);
  for (const text of ["Semaphore", "未启动", "engineering-conventions", "Maven", "服务、appid、env、cluster、key、value",
    "sql-guard.json", "logs/sql-audit.log", "MySQL SQL Guard", "全部都用中文提问、回答我"]) assert.ok(rules.includes(text));
  assert.doesNotMatch(rules, /DramaReach|Active code page: 936/);
});

test("项目文档过大时仍保留手写内容并告警", (t) => {
  const { home, project } = workspace(t);
  const warnings = [];
  const file = path.join(project, "AGENTS.md");
  const manual = "x".repeat(33000);
  write(file, manual);
  new CodexAdapter({ repository, homeDir: home, output: { log() {}, warn: (msg) => warnings.push(msg) } })
    .installProject(project);
  assert.match(warnings.join(" "), /project_doc_max_bytes/);
  assert.ok(read(file).startsWith(manual));
});

test("Claude 跨盘路径保持绝对路径，含空格的导入使用内联规则", (t) => {
  assert.equal(relativeImport("C:\\app", "D:\\hub\\ai-repository"), "D:/hub/ai-repository");
  assert.equal(relativeImport("D:\\app", "D:\\hub\\ai-repository"), "../hub/ai-repository");
  const { repo, project, home } = fixture(t);
  const root = path.join(repo, "source with spaces");
  write(path.join(root, "personal/rules/steering/demo.md"), "inline content");
  new ClaudeAdapter({ repository: new RepositoryConfig(root), homeDir: home, output }).installProject(project);
  const entry = read(path.join(project, "CLAUDE.md"));
  assert.match(entry, /inline content/);
  assert.doesNotMatch(entry, /source with spaces/);
});

test("Claude 更新、停用及标记损坏时不覆盖手写内容，两份文件先校验再提交", (t) => {
  const { repo, project, home } = fixture(t);
  const entry = path.join(project, "CLAUDE.md");
  const hook = path.join(project, ".claude/hooks-rules.md");
  const rule = path.join(repo, "personal/rules/hooks/test.rule.json");
  const manual = "# manual\n保留我 $&\n";
  const adapter = new ClaudeAdapter({ repository: new RepositoryConfig(repo), homeDir: home, output });
  const set = (enabled, name) => write(rule, JSON.stringify({ enabled, name, when: { type: "preToolUse" } }));
  write(hook, manual);
  set(true, "initial");
  adapter.installProject(project);
  const first = read(hook);
  assert.ok(first.startsWith(manual));
  assert.match(first, /initial/);
  const ok = read(entry);
  write(entry, ok + "\n<!-- ai-repo-imports:end -->\n");
  set(true, "another");
  assert.throws(() => adapter.installProject(project));
  assert.equal(read(hook), first);
  write(entry, ok);
  adapter.installProject(project);
  assert.match(read(hook), /another/);
  assert.doesNotMatch(read(hook), /initial/);
  set(false, "another");
  adapter.installProject(project);
  assert.equal(read(hook), manual);
  assert.doesNotMatch(read(entry), /@\.claude\/hooks-rules/);
  adapter.installProject(project);
  assert.equal(read(hook), manual);
});

test("三端接入均检查白名单，保持无效或定制文件原文，仅补齐缺失模板", (t) => {
  const { project, home } = workspace(t);
  const file = path.join(project, "sql-guard.json");
  const good = '{"allowedDatabases":["demo"],"allowedOperations":["SELECT"]}';
  assert.match(checkSqlGuard(file), /缺少/);
  for (const bad of ["[]", "{bad", "{}", good.replace("demo", "your_database"), good.replace("demo", "*"),
    good.replace("SELECT", "ANY"), good.replace('["demo"]', "[]"), good.replace('["SELECT"]', "[123]")]) {
    write(file, bad);
    assert.ok(checkSqlGuard(file));
  }
  fs.unlinkSync(file);
  for (const Adapter of [CodexAdapter, ClaudeAdapter, KiroAdapter]) {
    const warnings = [];
    const adapter = new Adapter({ repository, homeDir: home, output: { log() {}, warn: (msg) => warnings.push(msg) } });
    adapter.installProject(project);
    assert.ok(fs.existsSync(file));
    assert.match(warnings.join(" "), /sql-guard.json/);
    write(file, good);
    adapter.installProject(project);
    assert.equal(checkSqlGuard(file), null);
    assert.equal(read(file), good);
    assert.equal(warnings.length, 1);
    write(file, "{broken");
  }
});

test("Git 子目录中的审计日志仅在目标项目被排除，路径中的方括号按字面量处理", (t) => {
  const { project, home } = workspace(t);
  const git = (...args) => execFileSync("git", ["-C", project, ...args],
    { encoding: "utf8", stdio: "pipe" }).trim().replace(/\r\n/g, "\n");
  git("init");
  const sub = "packages/a [v1]";
  const dir = path.join(project, sub);
  fs.mkdirSync(dir, { recursive: true });
  const adapter = new CodexAdapter({ repository, homeDir: home, output });
  adapter.installProject(dir);
  adapter.installProject(dir);
  for (const name of ["sql-guard.json", "logs/sql-audit.log", ".agent-artifacts/run/qa/test/result.json",
    ".agent-artifacts/run/product/docs/plan.md", "spec/spec-export/spec.md",
    "spec/spec-export/.agent-artifacts/main/scripts/check.ps1", ".specify/feature.json"]) {
    const match = git("check-ignore", sub + "/" + name, "packages/a v/" + name, "packages/sibling/" + name);
    assert.equal(match, sub + "/" + name);
  }
  assert.ok(!fs.existsSync(path.join(project, ".gitignore")));
});

test("接入不隐藏现有业务测试、项目模板和索引里尚未提交的文件，仅在空目录添加整目录排除", (t) => {
  const { project, home } = workspace(t);
  const git = (...args) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8", stdio: "pipe" });
  git("init", "-q");
  const manual = "# 手写规则\n/tmp/\n";
  const exclude = path.join(project, ".git/info/exclude");
  write(exclude, manual);
  const warnings = [];
  const adapter = new CodexAdapter({ repository, homeDir: home, output: { log() {}, warn: (msg) => warnings.push(msg) } });
  const sub = "apps/支付 [v1]";
  const dir = path.join(project, sub);
  write(path.join(dir, "spec/payment_spec.rb"), "test");
  write(path.join(dir, ".specify/templates/plan.md"), "template");
  git("add", "--", sub + "/.specify/templates/plan.md");
  fs.unlinkSync(path.join(dir, ".specify/templates/plan.md"));
  fs.rmdirSync(path.join(dir, ".specify/templates"));
  fs.mkdirSync(path.join(dir, ".agent-artifacts"));
  adapter.installProject(dir);
  const before = read(exclude);
  assert.ok(before.startsWith(manual));
  assert.ok(warnings.some((msg) => msg.startsWith("spec/")));
  assert.ok(warnings.some((msg) => msg.startsWith(".specify/")));
  const probe = sub + "/.agent-artifacts/task/qa/test/log.txt";
  assert.equal(git("-c", "core.quotePath=false", "check-ignore", "--", probe, sub + "/spec/payment_spec.rb", sub + "/spec/new_spec.rb",
    sub + "/.specify/templates/new.md").trim(), probe);
  adapter.installProject(dir);
  assert.equal(read(exclude), before);
  assert.equal(read(path.join(dir, "spec/payment_spec.rb")), "test");
  assert.ok(!fs.existsSync(path.join(project, ".gitignore")));
});

test("忽略大小写时不隐藏只留在索引中的 Spec 测试，已有规则覆盖同名业务文件时提示", (t) => {
  const { project, home } = workspace(t);
  const git = (...args) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8", stdio: "pipe" });
  git("init", "-q");
  git("config", "core.ignorecase", "true");
  const file = path.join(project, "Spec/payment_spec.rb");
  write(file, "test");
  git("add", "--", "Spec/payment_spec.rb");
  fs.unlinkSync(file);
  fs.rmdirSync(path.dirname(file));
  const exclude = path.join(project, ".git/info/exclude");
  new CodexAdapter({ repository, homeDir: home, output }).installProject(project);
  assert.doesNotMatch(read(exclude), /^\/spec\/$/m);
  fs.appendFileSync(exclude, "\n/spec/\n");
  const diagnose = () => {
    const warnings = [];
    checkArtifactIgnores(project, { warn(message) { warnings.push(message); } });
    return warnings.join("\n");
  };
  assert.match(diagnose(), /整目录规则可能隐藏业务测试/);
  git("rm", "--cached", "--", "Spec/payment_spec.rb");
  fs.mkdirSync(path.join(project, "spec/spec-order-export"), { recursive: true });
  assert.equal(diagnose(), "");
  write(path.join(project, "spec/spec-order-export/spec.md"), "requirements");
  assert.equal(diagnose(), "");
  write(path.join(project, "spec/spec-helper.rb"), "test");
  assert.match(diagnose(), /整目录规则可能隐藏业务测试/);
  fs.unlinkSync(path.join(project, "spec/spec-helper.rb"));
  write(path.join(project, "spec/spec-mock/one.js"), "test");
  assert.match(diagnose(), /整目录规则可能隐藏业务测试/);
});

test("Claude 在项目外的规则内联到入口，项目内的源保留动态导入", (t) => {
  const { repo, project, home } = fixture(t);
  const rule = "personal/rules/steering/language.md";
  write(path.join(repo, rule), "EXTERNAL_RULE_VISIBLE");
  const adapter = new ClaudeAdapter({ repository: new RepositoryConfig(repo), homeDir: home, output });
  adapter.installProject(project);
  assert.match(read(path.join(project, "CLAUDE.md")), /EXTERNAL_RULE_VISIBLE/);
  adapter.installProject(repo);
  const internal = read(path.join(repo, "CLAUDE.md"));
  assert.ok(internal.includes("@./" + rule));
  assert.doesNotMatch(internal, /EXTERNAL_RULE_VISIBLE/);
});
