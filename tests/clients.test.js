"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture, read, write, runCli } = require("./helpers");
const { treeHash } = require("../src/core/skill-installer");
const { parseToml } = require("../src/core/mcp-toml");

function setup(t) {
  const workspace = fixture(t);
  const { home, repo, project, cli } = workspace;
  const source = path.join(repo, "personal/agents/qa.toml");
  const role = (prompt) => write(source,
    'name = "qa"\ndescription = "QA: 中文 #1"\ndeveloper_instructions = """\n' + prompt + '\n"""\n');
  const files = {
    claude: path.join(home, ".claude/agents/qa.md"),
    codex: path.join(home, ".codex/agents/qa.toml"),
    kiro: path.join(home, ".kiro/agents/qa.json"),
  };
  const ok = (...args) => {
    const result = cli(...args);
    assert.equal(result.status, 0, result.stderr);
    return result;
  };
  role("同一套规则 $&");
  write(path.join(repo, "personal/skills/demo/SKILL.md"), "demo");
  write(path.join(repo, "company/mcp/settings.json"), JSON.stringify({ mcpServers: { fixture: { command: process.execPath } } }));
  write(path.join(project, "sql-guard.json"), '{"allowedDatabases":["demo"],"allowedOperations":["SELECT"]}');
  return { ...workspace, files, source, role, ok };
}

test("三端升级将项目内的协作规则移到用户级，保留手写内容，doctor 只读检查过期和遮挡", (t) => {
  const { repo, home, project, cli, ok } = setup(t);
  const steering = path.join(repo, "personal/rules/steering");
  const old = path.join(steering, "old-workflow.md");
  const source = path.join(steering, "agent-workflow.md");
  const users = [".codex/AGENTS.md", ".claude/CLAUDE.md", ".kiro/steering/ai-repository-workflow.md"]
    .map((file) => path.join(home, file));
  const projects = ["AGENTS.md", "CLAUDE.md", ".kiro/steering/ai-repository.md"]
    .map((file) => path.join(project, file));
  write(old, "OLD_WORKFLOW");
  ok("all", "install", project);
  for (const file of projects) {
    assert.match(read(file), /OLD_WORKFLOW/);
    fs.appendFileSync(file, "\nPROJECT_CUSTOM\n");
  }
  fs.renameSync(old, source);
  write(source, "NEW_WORKFLOW\nline 2");
  const block = "custom\r\n<!-- ai-repository:agent-workflow:begin -->\r\nOLD_WORKFLOW\r\n<!-- ai-repository:agent-workflow:end -->\r\nkeep\r\n";
  for (const file of users) write(file, block);
  ok("all", "skills");
  for (const file of users) assert.equal(read(file), block.replace("OLD_WORKFLOW", "NEW_WORKFLOW\r\nline 2"));
  assert.match(cli("doctor", "all", project).stderr, /项目规则缺失或已过期/);
  ok("all", "install", project);
  for (const file of projects) {
    assert.match(read(file), /PROJECT_CUSTOM/);
    assert.doesNotMatch(read(file), /OLD_WORKFLOW|NEW_WORKFLOW|agent-workflow\.md/);
  }
  const before = [treeHash(home), treeHash(project)];
  ok("all", "skills");
  ok("all", "install", project);
  ok("doctor", "all", project);
  assert.deepEqual([treeHash(home), treeHash(project)], before);
  write(path.join(home, ".codex/AGENTS.override.md"), "other");
  write(source, "UPDATED_WORKFLOW");
  const prior = treeHash(home);
  const report = cli("doctor", "all", project);
  assert.equal(report.status, 1);
  assert.match(report.stderr, /AGENTS\.override\.md.*Agent 协作规则/);
  assert.equal(report.stderr.match(/用户配置待同步/g)?.length, 3);
  assert.doesNotMatch(report.stderr, /项目规则缺失或已过期/);
  assert.equal(treeHash(home), prior);
});

test("all 分发同一份角色、技能、项目规则和显式 MCP，自检只读且两种写法一致", (t) => {
  const { files, home, project, ok } = setup(t);
  ok("all", "skills");
  const codex = parseToml(read(files.codex));
  const claude = read(files.claude);
  const kiro = JSON.parse(read(files.kiro));
  assert.equal(claude, '---\nname: qa\ndescription: "QA: 中文 #1"\n---\n\n' + codex.developer_instructions);
  assert.equal(kiro.name, codex.name);
  assert.equal(kiro.description, codex.description);
  assert.equal(kiro.prompt, codex.developer_instructions);
  assert.equal(kiro.includeMcpJson, true);
  assert.ok(kiro.resources.includes("skill://~/.kiro/skills/*/SKILL.md"));
  assert.ok(kiro.resources.includes("file://.kiro/steering/**/*.md"));
  assert.ok(!kiro.allowedTools && !kiro.permissions);
  ok("all", "install", project);
  for (const file of ["AGENTS.md", "CLAUDE.md", ".kiro/steering/ai-repository.md"]) {
    assert.match(read(path.join(project, file)), /ai-repo/);
  }
  const mcps = [".claude.json", ".codex/config.toml", ".kiro/settings/mcp.json"].map((f) => path.join(home, f));
  assert.ok(mcps.every((file) => !fs.existsSync(file)));
  ok("all", "mcp");
  for (const file of mcps) assert.match(read(file), /fixture/);
  const before = [treeHash(home), treeHash(project)];
  for (const args of [["doctor", "all", project], ["all", "doctor", project]]) {
    const result = ok(...args);
    assert.match(result.stdout, /0 个错误，0 个提示/);
    for (const client of ["claude", "codex", "kiro"]) assert.match(result.stdout, new RegExp(client + ".*qa", "i"));
  }
  assert.deepEqual([treeHash(home), treeHash(project)], before);
  ok("all", "skills");
  ok("all", "install", project);
  ok("all", "mcp");
  assert.deepEqual([treeHash(home), treeHash(project)], before);
});

test("三端升级与下架均保护手写和修改过的角色，同名 Kiro Markdown 优先保留", (t) => {
  const { files, ok, role, source, cli } = setup(t);
  const alternate = files.kiro.replace(".json", ".md");
  write(alternate, "# user");
  write(files.claude, "# custom");
  const first = ok("all", "skills");
  assert.match(first.stderr, /qa\.md/);
  assert.equal(read(files.claude), "# custom");
  assert.equal(read(alternate), "# user");
  assert.ok(!fs.existsSync(files.kiro));
  fs.unlinkSync(alternate);
  fs.unlinkSync(files.claude);
  ok("all", "skills");
  role("新版规则");
  for (const client of Object.keys(files)) assert.equal(cli("doctor", client).status, 1);
  ok("all", "skills");
  for (const file of Object.values(files)) assert.match(read(file), /新版规则/);
  write(files.claude, read(files.claude) + "用户备注");
  write(files.kiro, read(files.kiro).replace("新版规则", "我的角色"));
  role("下一版");
  ok("all", "skills");
  fs.unlinkSync(source);
  fs.rmdirSync(path.dirname(source));
  ok("all", "skills");
  assert.ok(!fs.existsSync(files.codex));
  assert.match(read(files.claude), /用户备注/);
  assert.match(read(files.kiro), /我的角色/);
});

test("某一端故障时 all 返回非零并完成其他端，修复后可安全重试", (t) => {
  const { files, ok, home, cli } = setup(t);
  const settings = path.join(home, ".claude/settings.json");
  write(settings, "{bad");
  const lock = path.join(home, ".claude/.ai-repository-roles.json.lock");
  write(lock, "locked");
  const failed = cli("all", "skills");
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /claude.*失败/i);
  assert.ok(!fs.existsSync(files.claude));
  assert.ok(fs.existsSync(files.codex) && fs.existsSync(files.kiro));
  assert.equal(read(lock), "locked");
  assert.equal(read(settings), "{bad");
  fs.unlinkSync(lock);
  write(settings, "{}");
  ok("all", "skills");
  assert.ok(fs.existsSync(files.claude));
});

test("缺少 Specify 时三端仍安装角色与适配后的约定，不触碰已有规则和项目文件", (t) => {
  const { repo, home, files, project } = setup(t);
  write(path.join(repo, "personal/spec-kit.md"), "## GitHub Spec Kit\n\n{{invocation}} / {{client}} skills / {{integration}}\n");
  const locations = [".codex/AGENTS.md", ".claude/CLAUDE.md", ".kiro/steering/spec-kit.md"];
  for (const file of locations) write(path.join(home, file), "# local rules\r\n");
  const result = runCli(repo, home, ["all", "skills"], { PATH: path.dirname(process.execPath) });
  assert.equal(result.status, 0, result.stderr);
  for (const [i, client] of ["codex", "claude", "kiro"].entries()) {
    const body = read(path.join(home, locations[i]));
    assert.ok(body.startsWith("# local rules\r\n"));
    assert.ok(body.includes(client + " skills"));
    assert.ok(!body.includes("{{"));
    assert.ok(fs.existsSync(files[client]));
    assert.ok(result.stderr.includes(client + " skills"));
  }
  assert.ok(!fs.existsSync(path.join(project, ".specify")));
});

test("无仓库 MCP 配置时 doctor 仍逐端报告损坏的 JSON，并保留本机文件", (t) => {
  const { home, cli } = fixture(t);
  for (const [client, relative] of [["claude", ".claude.json"], ["kiro", ".kiro/settings/mcp.json"]]) {
    assert.equal(cli(client, "skills").status, 0);
    const file = path.join(home, relative);
    write(file, '{"mcpServers":[],"env":"DO_NOT_LOG"}');
    const result = cli("doctor", client);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /mcpServers 必须是对象/);
    assert.doesNotMatch(result.stderr, /DO_NOT_LOG/);
    assert.equal(read(file), '{"mcpServers":[],"env":"DO_NOT_LOG"}');
  }
});

test("旧目录保留的附加角色也分发到三端，同名角色优先使用共享源", (t) => {
  const { home, repo, ok, files } = setup(t);
  const legacy = path.join(repo, "personal/codex/agents");
  write(path.join(legacy, "qa.toml"), 'name="qa"\ndescription="legacy"\ndeveloper_instructions="obsolete"');
  write(path.join(legacy, "extra.toml"), 'name="extra"\ndescription="custom"\ndeveloper_instructions="legacy role"');
  ok("all", "skills");
  for (const file of Object.values(files)) {
    assert.match(read(file), /同一套规则/);
    assert.match(read(file.replace("qa.", "extra.")), /legacy role/);
  }
  assert.ok(fs.existsSync(path.join(home, ".kiro/agents/extra.json")));
  fs.unlinkSync(path.join(legacy, "extra.toml"));
  ok("all", "skills");
  for (const file of Object.values(files)) assert.ok(!fs.existsSync(file.replace("qa.", "extra.")));
});

test("旧版约定按客户端替换命令，新版模板保留正文中的 Codex 示例", (t) => {
  const { specKitInstructions } = require("../src/core/client-profiles");
  const { repo } = fixture(t);
  const old = "## GitHub Spec Kit\n$speckit-* ai-config.js codex skills project's Codex integration";
  write(path.join(repo, "personal/codex/spec-kit.md"), old);
  assert.equal(specKitInstructions(repo, "codex").body, old);
  assert.match(specKitInstructions(repo, "claude").body, /\/speckit-\* ai-config.js claude skills project's claude integration/);
  assert.match(specKitInstructions(repo, "kiro").body, /speckit-\* ai-config.js kiro skills project's kiro-cli integration/);
  write(path.join(repo, "personal/spec-kit.md"), old + " {{client}}");
  assert.equal(specKitInstructions(repo, "kiro").body, old + " kiro");
});

test("三端接入与 MCP 同步均明确报告部分失败，已成功的一端可重复执行", (t) => {
  const { cli, ok, home, project } = setup(t);
  const override = path.join(project, "AGENTS.override.md");
  write(override, "project override");
  const install = cli("all", "install", project);
  assert.equal(install.status, 1);
  assert.match(install.stderr, /AGENTS\.override\.md/);
  assert.ok(!fs.existsSync(path.join(project, "AGENTS.md")));
  const claude = read(path.join(project, "CLAUDE.md"));
  const kiro = read(path.join(project, ".kiro/steering/ai-repository.md"));
  fs.unlinkSync(override);
  ok("all", "install", project);
  assert.equal(read(path.join(project, "CLAUDE.md")), claude);
  assert.equal(read(path.join(project, ".kiro/steering/ai-repository.md")), kiro);
  assert.ok(fs.existsSync(path.join(project, "AGENTS.md")));

  const broken = path.join(home, ".claude.json");
  write(broken, "{broken");
  const result = cli("all", "mcp");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /claude mcp 失败/);
  assert.equal(read(broken), "{broken");
  const config = path.join(home, ".codex/config.toml");
  const mcp = path.join(home, ".kiro/settings/mcp.json");
  const before = [read(config), read(mcp)];
  for (const text of before) assert.match(text, /fixture/);
  write(broken, "{}");
  ok("all", "mcp");
  assert.match(read(broken), /fixture/);
  assert.deepEqual([read(config), read(mcp)], before);
});

test("Kiro 官方模板缺项时不写入半套提示词或技能，角色与原有配置可用", (t) => {
  const { KiroAdapter } = require("../src/adapters/kiro-adapter");
  const { RepositoryConfig } = require("../src/core/repository-config");
  const { SPEC_KIT } = require("../src/core/spec-kit");
  const { repo, home, files } = setup(t);
  const warnings = [];
  const prompts = path.join(home, ".kiro/prompts");
  write(path.join(prompts, "speckit.plan.md"), "custom");
  write(path.join(repo, "personal/spec-kit.md"), "## GitHub Spec Kit\n{{client}} skills\n");
  const adapter = new KiroAdapter({
    repository: new RepositoryConfig(repo), homeDir: home, output: { log() {}, warn: (m) => warnings.push(m) },
    runSpecify(command, args, { cwd }) {
      for (const name of SPEC_KIT.slice(0, -1)) {
        write(path.join(cwd, "project/.kiro/prompts", name.replace("-", ".") + ".md"),
          "---\ndescription: generated\n---\nbody");
      }
      return { status: 0 };
    },
  });
  adapter.installSkills();
  assert.ok(warnings.some((message) => message.includes("输出不完整")));
  assert.match(read(files.kiro), /同一套规则/);
  assert.deepEqual(fs.readdirSync(prompts), ["speckit.plan.md"]);
  assert.equal(read(path.join(prompts, "speckit.plan.md")), "custom");
  assert.ok(!fs.readdirSync(adapter.skillsDirectory()).some((entry) => entry.startsWith("speckit-")));
});

test("三端自检只识别有完整元数据和正文的 Spec Kit 技能，保留本机损坏文件并报告", (t) => {
  const { SPEC_KIT } = require("../src/core/spec-kit");
  const { repo, home, ok } = setup(t);
  write(path.join(repo, "personal/spec-kit.md"), "## GitHub Spec Kit\n{{client}} skills");
  const wrong = [
    (name) => `---\nname: ${name}\n`,
    (name) => `---\ndescription: demo\n---\nname: ${name}\n`,
    (name) => `---\nname: ${name}\ndescription: demo\n---\n \n`,
    (name) => `---\nname: ${name}\ndescription: ""\n---\ntext\n`,
    (name) => `---\nname: "${name}'\ndescription: demo\n---\ntext\n`,
    (name) => `---\n---\nname: ${name}\ndescription: demo\n---\ntext\n`,
    (name) => `---\nname: ${name}\ndescription: good\ndescription: ""\n---\ntext\n`,
  ];
  for (const folder of [".agents", ".claude", ".kiro"]) {
    for (const [index, name] of SPEC_KIT.entries()) {
      const good = `---\r\nname: "${name}"\r\ndescription: demo\r\n---\r\ncontent`;
      write(path.join(home, folder, "skills", name, "SKILL.md"), wrong[index]?.(name) ?? good);
      if (folder === ".kiro") write(path.join(home, folder, "prompts", name.replace("-", ".") + ".md"), "custom");
    }
  }
  const install = ok("all", "skills");
  for (const name of SPEC_KIT.slice(0, wrong.length)) assert.ok(install.stderr.includes(name), name);
  const before = treeHash(home);
  // doctor 只检查可执行文件的位置，离线测试不依赖机器上安装的 Specify。
  const fake = path.join(repo, process.platform === "win32" ? "specify.exe" : "specify");
  write(fake, "");
  fs.chmodSync(fake, 0o755);
  const report = runCli(repo, home, ["doctor", "all"], { PATH: repo });
  assert.equal(report.status, 0, report.stderr);
  assert.doesNotMatch(report.stdout, /九个技能和 specify 命令均已找到/);
  for (const client of ["codex", "claude", "kiro"]) {
    assert.ok(report.stderr.includes(client + " 已有 Spec Kit 文件 " + SPEC_KIT.slice(0, wrong.length).join(", ")));
  }
  ok("all", "skills");
  assert.equal(treeHash(home), before);
});

test("Kiro 转换保留折叠和分行描述，空的描述块不能生成半套技能", (t) => {
  const { planClientSpecKit, SPEC_KIT } = require("../src/core/spec-kit");
  const { home, repo } = fixture(t);
  const dir = path.join(home, ".kiro/skills");
  const plan = (empty) => planClientSpecKit(dir, path.join(repo, "stage"), {
    client: "kiro", output: { warn() {} },
    run(command, args, { cwd }) {
      for (const [i, name] of SPEC_KIT.entries()) {
        const style = i % 2 ? "|" : ">-";
        const content = empty && !i ? "  " : "  先核对需求\r\n  再执行命令";
        write(path.join(cwd, "project/.kiro/prompts", name.replace("-", ".") + ".md"),
          `---\r\ndescription: ${style}\r\n${content}\r\nother: ignored\r\n---\r\nbody`);
      }
      return { status: 0 };
    },
  });
  assert.deepEqual(plan(true), { changes: [], files: [] });
  const { changes, files } = plan(false);
  assert.equal(files.length, SPEC_KIT.length);
  assert.equal(changes.length, SPEC_KIT.length);
  for (const [i, { staged }] of changes.entries()) {
    const skill = read(path.join(staged, "SKILL.md")).replace(/\r\n/g, "\n");
    assert.equal(skill, `---\nname: ${SPEC_KIT[i]}\ndescription: ${i % 2 ? "|" : ">-"}\n  先核对需求\n  再执行命令\n---\nbody`);
  }
});
