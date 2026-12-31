"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const childProcess = require("child_process");
const test = require("node:test");
const { RepositoryConfig } = require("../src/core/repository-config");
const { addLocalIgnores } = require("../src/core/git-exclude");
const { changedSkillFiles, installGitHooks } = require("../src/core/git-hooks");
const { generateHookMarkdown } = require("../src/core/hook-markdown");
const { updateManagedBlock } = require("../src/core/managed-block");
const { installSkills, MANIFEST } = require("../src/core/skill-installer");
const { ensureScaffold, status: memoryStatus, memoryRoot } = require("../src/core/memory-store");
const { ClaudeAdapter } = require("../src/adapters/claude-adapter");
const { CodexAdapter } = require("../src/adapters/codex-adapter");
const { KiroAdapter } = require("../src/adapters/kiro-adapter");

const { repositoryRoot, workspace, write, read } = require("./helpers");

function silentOutput() {
  return { log() {}, warn() {} };
}

// MCP 用例只使用临时配置，避免读取开发机凭据或依赖被 Git 忽略的设置。
function mcpFixture(t) {
  const { root } = workspace(t);
  const dir = path.join(root, "company", "mcp");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({
    mcpServers: { mysql: { command: "test-mysql" }, codegraph: { command: "test-codegraph" } },
  }));
  return new RepositoryConfig(root);
}

function git(repo, ...args) {
  return childProcess.execFileSync(
    "git",
    ["-C", repo, ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
}

test("统一配置按公司优先合并 MCP 与 Skill", (t) => {
  const repository = new RepositoryConfig(repositoryRoot);
  const mcp = mcpFixture(t).mcp().mcpServers;
  const skills = repository.skills();
  assert.ok(mcp.mysql);
  assert.ok(mcp.codegraph);
  assert.ok(skills.some((skill) => skill.name === "write-online-sop" && skill.layer === "company"));
  assert.ok(skills.some((skill) => skill.name === "terminal-title" && skill.layer === "personal"));
});

test("Claude 适配保持原入口、用户级 Skills 与项目生成物，不生成项目 MCP", (t) => {
  const { home, project } = workspace(t);
  const adapter = new ClaudeAdapter({
    repository: new RepositoryConfig(repositoryRoot),
    homeDir: home,
    output: silentOutput(),
  });

  adapter.installProject(project);
  const claudeFile = path.join(project, "CLAUDE.md");
  const first = fs.readFileSync(claudeFile, "utf8");
  assert.match(first, /ai-repo-imports:start/);
  assert.ok(!first.includes("personal/rules/steering/agent-workflow.md"));
  assert.match(first, /personal\/rules\/steering\/language\.md/);
  assert.ok(fs.existsSync(path.join(project, ".claude", "hooks-rules.md")));
  assert.equal(fs.existsSync(path.join(project, ".mcp.json")), false);
  assert.ok(fs.existsSync(path.join(project, "sql-guard.json")));

  fs.appendFileSync(claudeFile, "\n## 手写规则\n保留我\n", "utf8");
  adapter.installProject(project);
  const second = fs.readFileSync(claudeFile, "utf8");
  assert.equal((second.match(/ai-repo-imports:start/g) || []).length, 1);
  assert.match(second, /## 手写规则\n保留我/);

  const skills = adapter.installSkills();
  assert.equal(skills.destination, path.join(home, ".claude", "skills"));
  assert.ok(fs.existsSync(path.join(skills.destination, "terminal-title", "SKILL.md")));
  assertUserWorkflow(path.join(home, ".claude/CLAUDE.md"), second);
});

function assertUserWorkflow(file, projectRules) {
  const source = path.join(repositoryRoot, "personal/rules/steering/agent-workflow.md");
  const workflow = fs.readFileSync(source, "utf8").replace(/\r\n/g, "\n").trim();
  const instructions = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const start = "<!-- ai-repository:agent-workflow:begin -->";
  const end = "<!-- ai-repository:agent-workflow:end -->";
  assert.ok(instructions.includes([start, workflow, end].join("\n")));
  assert.equal(instructions.split(workflow).length, 2);
  assert.ok(!projectRules.replace(/\r\n/g, "\n").includes(workflow));
}

test("定向刷新协作规则不读取无关草稿，遇到重复标记不改写用户文件", (t) => {
  const { home, root } = workspace(t);
  const repo = path.join(root, "repository");
  write(path.join(repo, "personal/agents/qa.toml"), "unfinished");
  write(path.join(repo, "personal/spec-kit.md"), "unfinished");
  write(path.join(repo, "personal/rules/steering/memory-sync.md"), "draft");
  write(path.join(repo, "personal/rules/steering/agent-workflow.md"), "current");
  const adapter = new CodexAdapter({ repository: new RepositoryConfig(repo), homeDir: home, output: silentOutput() });
  const file = path.join(home, ".codex/AGENTS.md");
  adapter.syncChanges({ workflow: true });
  const block = "<!-- ai-repository:agent-workflow:begin -->\ncurrent\n<!-- ai-repository:agent-workflow:end -->\n";
  assert.equal(read(file), block);
  adapter.syncUserConfig({ workflow: true });
  assert.equal(read(file), block);
  write(file, block + block);
  assert.throws(() => adapter.syncChanges({ workflow: true }), /托管区标记/);
  assert.equal(read(file), block + block);
});

test("Codex 适配生成 AGENTS.md 与用户级 Skills，不生成项目 MCP", (t) => {
  const { home, project } = workspace(t);
  const adapter = new CodexAdapter({
    runSpecify: () => ({ status: 1 }),
    repository: new RepositoryConfig(repositoryRoot),
    homeDir: home,
    output: silentOutput(),
  });

  git(project, "init");
  adapter.installProject(project);
  const agentsFile = path.join(project, "AGENTS.md");
  const first = fs.readFileSync(agentsFile, "utf8");
  assert.match(first, /ai-repository:begin/);
  assert.match(first, /全部都用中文提问、回答我/);
  assert.match(first, /MySQL SQL Guard/);
  for (const area of ["scripts", "tmp", "test", "docs"]) {
    const file = `.agent-artifacts/20261229-run/qa/${area}/output.md`;
    assert.equal(git(project, "check-ignore", file, "nested/" + file, area + "/source.md"), file);
  }
  for (const file of ["spec/spec-export/spec.md", "spec/spec-export/contracts/api.json", ".specify/feature.json"]) {
    assert.equal(git(project, "check-ignore", file, "nested/" + file, "specs/001-old/spec.md", "src/main.js"), file);
  }
  assert.equal(fs.existsSync(path.join(project, ".codex", "config.toml")), false);

  fs.appendFileSync(agentsFile, "\n## 项目手写规则\n保留我\n", "utf8");
  adapter.installProject(project);
  const second = fs.readFileSync(agentsFile, "utf8");
  assert.equal((second.match(/<!-- ai-repository:begin \(自动生成，请勿手动编辑此区块\) -->/g) || []).length, 1);
  assert.match(second, /## 项目手写规则\n保留我/);

  const skills = adapter.installSkills();
  assert.equal(skills.destination, path.join(home, ".agents", "skills"));
  assert.ok(fs.existsSync(path.join(skills.destination, "write-online-sop", "SKILL.md")));
  assertUserWorkflow(path.join(home, ".codex/AGENTS.md"), second);
});

test("codex skills 在新机器安装原有角色、reviewer 和 Spec Kit 用户约定，重复执行内容一致", (t) => {
  const { home, project } = workspace(t);
  const codexHome = path.join(home, ".codex");
  const script = path.join(repositoryRoot, "scripts", "ai-config.js");
  function runInstall() {
    childProcess.execFileSync(process.execPath, [script, "codex", "skills"], {
      cwd: project,
      env: { ...process.env, PATH: path.dirname(process.execPath), AI_CONFIG_HOME: home, CODEX_HOME: codexHome },
      stdio: "pipe",
    });
  }

  runInstall();
  const agentsDir = path.join(codexHome, "agents");
  const names = ["backend", "frontend", "ops", "product", "qa", "reviewer"];
  assert.deepEqual(fs.readdirSync(agentsDir).sort(), names.map((name) => name + ".toml"));
  const roles = new Map();
  for (const name of names) {
    const filename = name + ".toml";
    const source = fs.readFileSync(path.join(repositoryRoot, "personal", "agents", filename), "utf8");
    const role = fs.readFileSync(path.join(agentsDir, filename), "utf8");
    assert.equal(role.replace(/\r\n/g, "\n").trim(),
      [`# ai-repository:${name}:begin`, source.replace(/\r\n/g, "\n").trim(), `# ai-repository:${name}:end`].join("\n"));
    assert.ok(role.includes(`name = "${name}"`));
    assert.match(role, /^developer_instructions\s*=\s*"""/m);
    for (const area of ["scripts", "tmp", "test", "docs"]) {
      assert.ok(role.includes(area + "/"));
    }
    assert.ok(role.includes(`<任务根目录>/${name}/`));
    assert.ok(role.includes("只读时不写临时文件"));
    roles.set(filename, role);
  }
  const instructionsFile = path.join(codexHome, "AGENTS.md");
  const instructions = fs.readFileSync(instructionsFile, "utf8");
  assert.match(roles.get("qa.toml"), /mysql_qianyi/);
  assert.match(roles.get("qa.toml"), /sql-guard\.json.*实际库名/);
  assert.ok(instructions.includes(".agent-artifacts/<日期-任务短名>/"));
  assert.ok(instructions.includes("spec/spec-<需求短名>/.agent-artifacts/"));
  assert.ok(instructions.includes("git check-ignore -q -- <文件>"));
  assert.match(instructions, /只读分析不初始化/);
  assert.ok(instructions.includes("SPECIFY_FEATURE_DIRECTORY=spec/spec-<需求短名>"));
  assert.ok(instructions.includes('{"feature_directory":"spec/spec-order-export"}'));
  assert.match(instructions, /specify init --here --integration none --script ps --non-interactive --force/);
  assert.equal(fs.existsSync(path.join(project, ".specify")), false);

  runInstall();
  for (const [filename, role] of roles) {
    assert.equal(fs.readFileSync(path.join(agentsDir, filename), "utf8"), role);
  }
  assert.equal(fs.readFileSync(instructionsFile, "utf8"), instructions);
});

test("Codex 接管相同的旧 QA 和 Spec Kit 约定，后续更新保留其他用户规则", (t) => {
  const { root, home } = workspace(t);
  const repo = path.join(root, "repository");
  const source = path.join(repo, "personal", "codex");
  const target = path.join(home, ".codex");
  fs.mkdirSync(path.join(source, "agents"), { recursive: true });
  fs.mkdirSync(path.join(target, "agents"), { recursive: true });
  const role = 'name = "qa"\ndescription = "QA v1"\ndeveloper_instructions = "Run tests."\n';
  const rules = "## GitHub Spec Kit\n\nSpec Kit v1\n";
  const roleSource = path.join(source, "agents", "qa.toml");
  const rulesSource = path.join(source, "spec-kit.md");
  const roleTarget = path.join(target, "agents", "qa.toml");
  const rulesTarget = path.join(target, "AGENTS.md");
  fs.writeFileSync(roleSource, role);
  fs.writeFileSync(rulesSource, rules);
  fs.writeFileSync(roleTarget, role.replace(/\n/g, "\r\n"));
  fs.writeFileSync(rulesTarget, `# 个人规则\n\n${rules}\n## 手写工作习惯\n保留我\n`.replace(/\n/g, "\r\n"));

  function install() {
    const adapter = new CodexAdapter({
    runSpecify: () => ({ status: 1 }),
      repository: new RepositoryConfig(repo), homeDir: home, output: silentOutput(),
    });
    adapter.installSkills();
  }
  install();
  fs.writeFileSync(roleSource, role.replace("QA v1", "QA v2"));
  fs.writeFileSync(rulesSource, rules.replace("Spec Kit v1", "Spec Kit v2"));
  install();
  assert.match(fs.readFileSync(roleTarget, "utf8"), /QA v2/);
  const updated = fs.readFileSync(rulesTarget, "utf8");
  assert.match(updated, /Spec Kit v2/);
  assert.doesNotMatch(updated, /Spec Kit v1/);
  assert.equal((updated.match(/^## GitHub Spec Kit\s*$/gm) || []).length, 1);
  assert.match(updated, /^# 个人规则$/m);
  assert.match(updated, /## 手写工作习惯\r?\n保留我/);
});

test("Codex 跳过手写同名 QA 和自定义 Spec Kit 章节并提示冲突", (t) => {
  const { home } = workspace(t);
  const target = path.join(home, ".codex");
  const roleFile = path.join(target, "agents", "qa.toml");
  const rulesFile = path.join(target, "AGENTS.md");
  fs.mkdirSync(path.dirname(roleFile), { recursive: true });
  const role = 'name = "qa"\ndescription = "My QA"\ndeveloper_instructions = "Custom checks."\n';
  const rules = "# 我的规则\n\n## GitHub Spec Kit\n\n使用自己的初始化流程。\n";
  fs.writeFileSync(roleFile, role);
  fs.writeFileSync(rulesFile, rules);
  const warnings = [];
  const adapter = new CodexAdapter({
    runSpecify: () => ({ status: 1 }),
    repository: new RepositoryConfig(repositoryRoot),
    homeDir: home,
    output: { log() {}, warn(message) { warnings.push(message); } },
  });
  adapter.installSkills();
  assert.equal(fs.readFileSync(roleFile, "utf8"), role);
  assert.ok(fs.existsSync(path.join(target, "agents", "backend.toml")));
  const [custom, memory] = fs.readFileSync(rulesFile, "utf8").split("<!-- ai-repository:memory-sync:begin -->");
  assert.equal(custom, rules + "\n");
  assert.match(memory, /global\/lessons.md/);
  assert.match(warnings.join("\n"), /qa/i);
  assert.match(warnings.join("\n"), /spec.kit|AGENTS\.md/i);
});

test("Kiro 适配生成项目 steering 与用户级 Skills，不生成项目 MCP", (t) => {
  const { home, project } = workspace(t);
  const adapter = new KiroAdapter({
    repository: new RepositoryConfig(repositoryRoot),
    homeDir: home,
    output: silentOutput(),
  });

  adapter.installProject(project);
  const steeringFile = path.join(project, ".kiro", "steering", "ai-repository.md");
  const first = fs.readFileSync(steeringFile, "utf8");
  assert.match(first, /ai-repository:begin/);
  assert.match(first, /全部都用中文提问、回答我/);
  assert.match(first, /MySQL SQL Guard/);
  assert.equal(fs.existsSync(path.join(project, ".kiro", "settings", "mcp.json")), false);
  assert.ok(fs.existsSync(path.join(project, "sql-guard.json")));

  fs.appendFileSync(steeringFile, "\n## 项目手写规则\n保留我\n", "utf8");
  adapter.installProject(project);
  const second = fs.readFileSync(steeringFile, "utf8");
  assert.equal((second.match(/<!-- ai-repository:begin \(自动生成，请勿手动编辑此区块\) -->/g) || []).length, 1);
  assert.match(second, /## 项目手写规则\n保留我/);

  const skills = adapter.installSkills();
  assert.equal(skills.destination, path.join(home, ".kiro", "skills"));
  assert.ok(fs.existsSync(path.join(skills.destination, "write-online-sop", "SKILL.md")));
  assertUserWorkflow(path.join(home, ".kiro/steering/ai-repository-workflow.md"), second);
});

// Kiro 的 skill 扫描是 readdir(withFileTypes) + isDirectory()，junction/symlink 会被整条跳过，
// 因此 Kiro 必须落实体目录。这条断言是防回归的唯一防线：改回链接安装时它会立即失败。
test("Kiro Skills 必须落实体目录，不能用链接", (t) => {
  const { home } = workspace(t);
  const adapter = new KiroAdapter({
    repository: new RepositoryConfig(repositoryRoot),
    homeDir: home,
    output: silentOutput(),
  });

  const skills = adapter.installSkills();
  assert.ok(skills.copied.length > 0, "Kiro 应以复制方式安装 Skill");
  assert.equal(skills.linked.length, 0, "Kiro 不能以链接方式安装 Skill");

  for (const name of skills.copied) {
    const stat = fs.lstatSync(path.join(skills.destination, name));
    assert.equal(stat.isSymbolicLink(), false, `${name} 被安装成了链接`);
    assert.equal(stat.isDirectory(), true, `${name} 未被 readdir 判定为目录`);
  }

  // 复现 Kiro 的扫描逻辑：每个 Skill 都必须能通过 isDirectory() 过滤。
  const scanned = fs.readdirSync(skills.destination, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  for (const name of skills.copied) {
    assert.ok(scanned.includes(name), `${name} 会被 Kiro 的目录扫描跳过`);
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(skills.destination, MANIFEST), "utf8"));
  for (const name of skills.copied) {
    assert.equal(manifest.skills[name].mode, "copy");
  }
});

test("Kiro 用户级 MCP 写入 JSON 并按名称合并仓库 Server", (t) => {
  const { home } = workspace(t);
  const userMcp = path.join(home, ".kiro", "settings", "mcp.json");
  fs.mkdirSync(path.dirname(userMcp), { recursive: true });
  fs.writeFileSync(userMcp, JSON.stringify({ mcpServers: { manual: { command: "manual-tool" } } }), "utf8");

  const adapter = new KiroAdapter({
    repository: mcpFixture(t),
    homeDir: home,
    output: silentOutput(),
  });
  const result = adapter.syncUserMcp();
  assert.equal(result.changed, true);

  const value = JSON.parse(fs.readFileSync(userMcp, "utf8"));
  assert.equal(value.mcpServers.manual.command, "manual-tool");
  assert.ok(value.mcpServers.mysql);
  assert.ok(value.mcpServers.codegraph);
  assert.equal(adapter.syncUserMcp().changed, false);
});

test("Codex 用户级 MCP 写入 TOML 托管区并跳过手写同名 Server", (t) => {
  const { home } = workspace(t);
  const userMcp = path.join(home, ".codex", "config.toml");
  fs.mkdirSync(path.dirname(userMcp), { recursive: true });
  fs.writeFileSync(
    userMcp,
    "[mcp_servers.mysql]\ncommand = \"custom-mysql\"\n\n[mcp_servers.manual]\ncommand = \"manual-tool\"\n",
    "utf8",
  );

  const adapter = new CodexAdapter({
    runSpecify: () => ({ status: 1 }),
    repository: mcpFixture(t),
    homeDir: home,
    output: silentOutput(),
  });
  const result = adapter.syncUserMcp();
  assert.equal(result.changed, true);
  assert.deepEqual(result.skipped, ["mysql"]);

  const content = fs.readFileSync(userMcp, "utf8");
  assert.equal((content.match(/\[mcp_servers\.mysql\]/g) || []).length, 1);
  assert.match(content, /command = "custom-mysql"/);
  assert.match(content, /\[mcp_servers\.manual\]/);
  assert.match(content, /\[mcp_servers\.codegraph\]/);
  assert.match(content, /ai-repository:mcp:begin/);
  assert.equal(adapter.syncUserMcp().changed, false);
});

test("Claude 用户级 MCP 写入 ~/.claude.json 并合并现有内容", (t) => {
  const { home } = workspace(t);
  const userMcp = path.join(home, ".claude.json");
  fs.mkdirSync(path.dirname(userMcp), { recursive: true });
  fs.writeFileSync(userMcp, JSON.stringify({
    projects: [{ path: "/path/to/project" }],
    mcpServers: { manual: { command: "manual-tool" } },
  }, null, 2), "utf8");

  const adapter = new ClaudeAdapter({
    repository: mcpFixture(t),
    homeDir: home,
    output: silentOutput(),
  });
  const result = adapter.syncUserMcp();
  assert.equal(result.changed, true);

  const value = JSON.parse(fs.readFileSync(userMcp, "utf8"));
  assert.deepEqual(value.projects, [{ path: "/path/to/project" }]);
  assert.equal(value.mcpServers.manual.command, "manual-tool");
  assert.ok(value.mcpServers.mysql);
  assert.ok(value.mcpServers.codegraph);
  assert.equal(adapter.syncUserMcp().changed, false);
});

test("Claude 用户级 MCP 在文件缺失时新建、在 JSON 损坏时中止", (t) => {
  const { home } = workspace(t);
  const adapter = new ClaudeAdapter({
    repository: mcpFixture(t),
    homeDir: home,
    output: silentOutput(),
  });

  adapter.syncUserMcp();
  const userMcp = path.join(home, ".claude.json");
  const value = JSON.parse(fs.readFileSync(userMcp, "utf8"));
  assert.ok(value.mcpServers.mysql);

  fs.writeFileSync(userMcp, "{ broken json", "utf8");
  assert.throws(() => adapter.syncUserMcp(), /无法解析/);
  assert.equal(fs.readFileSync(userMcp, "utf8"), "{ broken json");
});

test("受管的复制 Skill 可刷新并删除已下架 Skill", (t) => {
  const { home } = workspace(t);
  const source = path.join(home, "source");
  const destination = path.join(home, "skills");
  const sourceSkill = path.join(source, "demo");
  fs.mkdirSync(sourceSkill, { recursive: true });
  fs.mkdirSync(path.join(destination, "demo"), { recursive: true });
  fs.mkdirSync(path.join(destination, "removed"), { recursive: true });
  fs.writeFileSync(path.join(sourceSkill, "SKILL.md"), "new", "utf8");
  fs.writeFileSync(path.join(destination, "demo", "SKILL.md"), "old", "utf8");
  fs.writeFileSync(path.join(destination, "removed", "SKILL.md"), "old", "utf8");
  fs.writeFileSync(path.join(destination, MANIFEST), JSON.stringify({
    version: 1,
    skills: {
      demo: { mode: "copy", source: sourceSkill },
      removed: { mode: "copy", source: path.join(source, "removed") },
    },
  }), "utf8");

  const result = installSkills([{ name: "demo", dir: sourceSkill }], destination);
  assert.equal(fs.readFileSync(path.join(destination, "demo", "SKILL.md"), "utf8"), "new");
  assert.deepEqual(result.removed, ["removed"]);
  assert.equal(fs.existsSync(path.join(destination, "removed")), false);
});

test("Git Hook 只识别 Skill 路径变化并可安全安装", (t) => {
  const { project } = workspace(t);
  git(project, "init");
  git(project, "config", "user.name", "Codex Test");
  git(project, "config", "user.email", "codex@example.invalid");
  fs.mkdirSync(path.join(project, ".githooks"), { recursive: true });
  fs.writeFileSync(path.join(project, "README.md"), "one\n", "utf8");
  git(project, "add", ".");
  git(project, "commit", "-m", "init");
  const first = git(project, "rev-parse", "HEAD");

  fs.writeFileSync(path.join(project, "README.md"), "two\n", "utf8");
  git(project, "add", ".");
  git(project, "commit", "-m", "docs");
  const second = git(project, "rev-parse", "HEAD");
  assert.deepEqual(changedSkillFiles(project, first, second), []);

  const skillDir = path.join(project, "personal", "skills", "demo");
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(skillDir, "SKILL.md"), "demo\n", "utf8");
  git(project, "add", ".");
  git(project, "commit", "-m", "skill");
  const third = git(project, "rev-parse", "HEAD");
  assert.deepEqual(changedSkillFiles(project, second, third), ["personal/skills/demo/SKILL.md"]);

  const installed = installGitHooks(project);
  assert.equal(installed.hooksPath, ".githooks");
  assert.equal(git(project, "config", "--local", "--get", "core.hooksPath"), ".githooks");
});

function createMcpRepository(root, host) {
  const companyMcp = path.join(root, "company", "mcp");
  fs.mkdirSync(companyMcp, { recursive: true });
  fs.writeFileSync(path.join(companyMcp, "settings.json"), JSON.stringify({
    mcpServers: {
      demo: {
        type: "stdio",
        command: "demo-mcp",
        env: { DEMO_HOST: host },
      },
    },
  }, null, 2), "utf8");
}

test("记忆库骨架幂等创建", (t) => {
  const { root } = workspace(t);
  const repo = path.join(root, "repository");
  fs.mkdirSync(repo, { recursive: true });

  const first = ensureScaffold(repo);
  assert.equal(first.root, memoryRoot(repo));
  assert.ok(first.created.includes(".gitignore"));
  assert.ok(fs.existsSync(path.join(first.root, "global", "lessons.md")));
  assert.ok(fs.existsSync(path.join(first.root, "projects")));

  const gitignore = fs.readFileSync(path.join(first.root, ".gitignore"), "utf8");
  assert.match(gitignore, /projects.*纳入版本库/);

  fs.writeFileSync(path.join(first.root, "global", "lessons.md"), "custom", "utf8");
  const second = ensureScaffold(repo);
  assert.deepEqual(second.created, []);
  assert.equal(fs.readFileSync(path.join(first.root, "global", "lessons.md"), "utf8"), "custom");
});

test("记忆库 status 统计教训条目与项目记忆", (t) => {
  const { root } = workspace(t);
  const repo = path.join(root, "repository");
  fs.mkdirSync(repo, { recursive: true });
  ensureScaffold(repo);
  const store = memoryRoot(repo);

  fs.writeFileSync(
    path.join(store, "global", "lessons.md"),
    "# 全局教训\n\n### L-001 甲\n\n### L-002 乙\n",
    "utf8",
  );
  const projectDir = path.join(store, "projects", "demo-project");
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(path.join(projectDir, "feature-a.md"), "---\n---\n", "utf8");

  const result = memoryStatus(repo);
  assert.equal(result.exists, true);
  assert.equal(result.lessons, 2);
  assert.deepEqual(result.projects, [{ project: "demo-project", memories: ["feature-a.md"] }]);
});

test("RepositoryConfig 保持配置选择、层级覆盖与稳定排序", (t) => {
  const { root } = workspace(t);
  const repositoryDir = path.join(root, "repository");
  for (const layer of ["personal", "company"]) {
    fs.mkdirSync(path.join(repositoryDir, layer, "rules", "steering"), { recursive: true });
    fs.mkdirSync(path.join(repositoryDir, layer, "rules", "hooks"), { recursive: true });
    fs.mkdirSync(path.join(repositoryDir, layer, "mcp"), { recursive: true });
    fs.mkdirSync(path.join(repositoryDir, layer, "skills"), { recursive: true });
  }

  fs.writeFileSync(path.join(repositoryDir, "personal", "rules", "steering", "z.md"), "personal-z", "utf8");
  fs.writeFileSync(path.join(repositoryDir, "personal", "rules", "steering", "a.md"), "personal-a", "utf8");
  fs.writeFileSync(path.join(repositoryDir, "company", "rules", "steering", "b.md"), "company-b", "utf8");
  fs.writeFileSync(path.join(repositoryDir, "personal", "mcp", "settings.template.json"), JSON.stringify({
    mcpServers: { shared: { command: "personal-template" }, personal: { command: "personal" } },
  }), "utf8");
  fs.writeFileSync(path.join(repositoryDir, "personal", "mcp", "settings.json"), JSON.stringify({
    mcpServers: { shared: { command: "personal-real" }, personal: { command: "personal" } },
  }), "utf8");
  fs.writeFileSync(path.join(repositoryDir, "company", "mcp", "settings.template.json"), JSON.stringify({
    mcpServers: { shared: { command: "company" }, company: { command: "company" } },
  }), "utf8");
  fs.mkdirSync(path.join(repositoryDir, "personal", "skills", "shared"));
  fs.mkdirSync(path.join(repositoryDir, "personal", "skills", "personal-only"));
  fs.mkdirSync(path.join(repositoryDir, "company", "skills", "shared"));
  fs.mkdirSync(path.join(repositoryDir, "company", "skills", "company-only"));
  const personalGuard = path.join(repositoryDir, "personal", "rules", "hooks", "sql-guard.template.json");
  const companyGuard = path.join(repositoryDir, "company", "rules", "hooks", "sql-guard.template.json");
  fs.writeFileSync(personalGuard, "{}", "utf8");
  fs.writeFileSync(companyGuard, "{}", "utf8");

  const repository = new RepositoryConfig(repositoryDir);
  assert.deepEqual(repository.steering().map((entry) => `${entry.layer}:${entry.name}`), [
    "personal:a.md",
    "personal:z.md",
    "company:b.md",
  ]);
  assert.deepEqual(repository.mcp(), {
    mcpServers: {
      shared: { command: "personal-real" },
      personal: { command: "personal" },
    },
  });
  assert.deepEqual(repository.skills().map((skill) => `${skill.name}:${skill.layer}`), [
    "company-only:company",
    "personal-only:personal",
    "shared:company",
  ]);
  assert.equal(repository.layers.personal.mcpFile, path.join(repositoryDir, "personal", "mcp", "settings.json"));
  assert.equal(repository.sqlGuardTemplate(), companyGuard);
});

test("托管区更新保持精确位置、手写内容与异常行为", () => {
  const start = "<!-- start -->";
  const end = "<!-- end -->";
  assert.equal(updateManagedBlock("", start, end, " body "), "<!-- start -->\nbody\n<!-- end -->\n");
  assert.equal(
    updateManagedBlock("手写\n", start, end, "body", "prepend"),
    "<!-- start -->\nbody\n<!-- end -->\n\n手写\n",
  );
  assert.equal(
    updateManagedBlock("前\n<!-- start -->\n旧\n<!-- end -->\n后\n", start, end, "新"),
    "前\n<!-- start -->\n新\n<!-- end -->\n后\n",
  );
  assert.throws(() => updateManagedBlock(`内容\n${start}\n`, start, end, "body"), /托管区标记不完整/);
});

test("Claude 用户级设置只覆盖托管键并保留本机密钥", (t) => {
  const { home } = workspace(t);
  const settingsFile = path.join(home, ".claude", "settings.json");
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify({
    env: { ANTHROPIC_AUTH_TOKEN: "sk-secret", ANTHROPIC_BASE_URL: "https://proxy.example.com" },
    model: "opus[1m]",
    hooks: { SessionStart: [{ matcher: "startup" }] },
  }, null, 2), "utf8");

  const adapter = new ClaudeAdapter({
    repository: new RepositoryConfig(repositoryRoot),
    homeDir: home,
    output: silentOutput(),
  });
  const result = adapter.syncUserSettings();

  const value = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  assert.equal(value.env.ENABLE_TOOL_SEARCH, "true");
  assert.equal(value.env.ANTHROPIC_AUTH_TOKEN, "sk-secret");
  assert.equal(value.env.ANTHROPIC_BASE_URL, "https://proxy.example.com");
  assert.equal(value.model, "opus[1m]");
  assert.equal(value.hooks.SessionStart[0].matcher, "startup");
  assert.equal(result.changed, true);

  assert.equal(adapter.syncUserSettings().changed, false);
});

test("Claude 用户级设置在无文件时新建、在文件损坏时中止", (t) => {
  const { home } = workspace(t);
  const adapter = new ClaudeAdapter({
    repository: new RepositoryConfig(repositoryRoot),
    homeDir: home,
    output: silentOutput(),
  });

  adapter.syncUserSettings();
  const settingsFile = path.join(home, ".claude", "settings.json");
  assert.equal(JSON.parse(fs.readFileSync(settingsFile, "utf8")).env.ENABLE_TOOL_SEARCH, "true");

  fs.writeFileSync(settingsFile, "{ broken json", "utf8");
  assert.throws(() => adapter.syncUserSettings(), /无法解析/);
  assert.equal(fs.readFileSync(settingsFile, "utf8"), "{ broken json");
});

test("Hook Markdown 保持过滤、分组和格式化规则", () => {
  const entries = [
    { value: { name: "禁用", enabled: false } },
    { value: { name: "后置", enabled: true, when: { type: "postToolUse", toolTypes: ["SQL"] }, then: { prompt: "步骤 1 执行\n1a. 子项" } } },
    { value: { name: "前置", enabled: true, when: { type: "preToolUse", toolTypes: ["Bash"] }, then: { prompt: "Step 1 Check\n普通规则\n{\"ok\":true}" } } },
  ];
  const markdown = generateHookMarkdown(entries, "generator.js");
  assert.equal(markdown, [
    "# Hook 规则（自动生成）",
    "",
    "> 由 `generator.js` 从 `.rule.json` 自动转换，请勿手动编辑。",
    "",
    "## 工具使用前规则",
    "",
    "### 前置",
    "",
    "**触发时机:** 使用 `Bash` 类型工具之前",
    "",
    "**必须遵守以下规则:**",
    "",
    "**Step 1 Check**",
    "- 普通规则",
    "  ```",
    "  {\"ok\":true}",
    "  ```",
    "",
    "## 工具使用后规则",
    "",
    "### 后置",
    "",
    "**触发时机:** 使用 `SQL` 类型工具之后",
    "",
    "**必须执行以下操作:**",
    "",
    "**步骤 1 执行**",
    "  - 1a. 子项",
  ].join("\n"));
  assert.equal(generateHookMarkdown([{ value: { enabled: false } }]), null);
});

test("Git 本地排除规则幂等追加且不修改项目 gitignore", (t) => {
  const { project } = workspace(t);
  assert.equal(addLocalIgnores(project, ["sql-guard.json"]), false);
  git(project, "init");
  const gitignore = path.join(project, ".gitignore");
  fs.writeFileSync(gitignore, "node_modules/\n", "utf8");

  assert.equal(addLocalIgnores(project, ["sql-guard.json"]), true);
  assert.equal(addLocalIgnores(project, ["sql-guard.json"]), true);
  const excludeFile = git(project, "rev-parse", "--path-format=absolute", "--git-path", "info/exclude");
  const exclude = fs.readFileSync(excludeFile, "utf8");
  assert.equal((exclude.match(/# ai-repository 本地生成文件/g) || []).length, 1);
  assert.equal((exclude.match(/^sql-guard\.json$/gm) || []).length, 1);
  assert.equal(fs.readFileSync(gitignore, "utf8"), "node_modules/\n");
});

test("CLI 保持帮助与错误出口契约", () => {
  const script = path.join(repositoryRoot, "scripts", "ai-config.js");
  const help = childProcess.spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /AI 配置手动接入脚本/);
  assert.equal(help.stderr, "");

  const unsupported = childProcess.spawnSync(process.execPath, [script, "unknown", "install"], { encoding: "utf8" });
  assert.equal(unsupported.status, 1);
  assert.equal(unsupported.stdout, "");
  assert.match(unsupported.stderr, /^\[ERROR\] 不支持的 Agent: unknown/);
});
