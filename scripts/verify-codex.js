"use strict";

// 与离线单测分开运行。仅使用临时用户目录和合成配置，不读取仓库的 MCP 设置。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const { fixture, read, repositoryRoot, runCli, write } = require("../tests/helpers");
const { parseToml } = require("../src/core/mcp-toml");
const { SPEC_KIT } = require("../src/core/spec-kit");
const { RepositoryConfig } = require("../src/core/repository-config");

test("真实 Codex 发现用户角色、共享技能和完整项目规则，诊断与实际读取结果一致", (t) => {
  const { root, repo, home, project } = fixture(t);
  const dir = path.join(project, "app");
  const codex = path.join(home, ".codex");
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: codex, AI_CONFIG_HOME: home,
    GIT_CONFIG_GLOBAL: path.join(root, "global.gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
  for (const sub of ["personal/codex", "personal/skills", "company/skills", "personal/rules", "company/rules"]) {
    fs.cpSync(path.join(repositoryRoot, sub), path.join(repo, sub), { recursive: true });
  }
  execFileSync("git", ["init", "-q", project], { env });
  write(path.join(dir, "AGENTS.md"), "# VERIFY_PROJECT_RULE\n");
  write(path.join(dir, "sql-guard.json"), '{"allowedDatabases":["fixture"],"allowedOperations":["SELECT"]}');
  write(path.join(repo, "company/mcp/settings.json"), '{"mcpServers":{}}');
  const run = (expected, ...args) => {
    const result = runCli(repo, home, args, env);
    assert.equal(result.status, expected, result.stderr);
    return result;
  };
  const prompt = () => {
    const win = process.platform === "win32";
    const result = spawnSync(win ? "cmd.exe" : "codex",
      win ? ["/d", "/c", "codex debug prompt-input verify"] : ["debug", "prompt-input", "verify"],
      { cwd: dir, env, windowsHide: true, encoding: "utf8", timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, "请确认已安装支持 debug prompt-input 的 Codex CLI");
    return result.stdout;
  };
  run(0, "codex", "skills");
  run(0, "codex", "mcp");
  assert.ok(prompt().includes("ai-repository:memory-sync:begin"));
  run(0, "codex", "install", dir);
  run(0, "doctor", "codex", dir);
  const text = prompt();
  const repository = new RepositoryConfig(repo);
  const markers = ["VERIFY_PROJECT_RULE", "MySQL SQL Guard", "ai-repository:end", "GitHub Spec Kit", "ai-repository:memory-sync:begin",
    ...repository.skills().map((item) => item.name), ...SPEC_KIT];
  for (const marker of markers) assert.ok(text.includes(marker), `提示词缺失 ${marker}`);
  for (const name of fs.readdirSync(path.join(repo, "personal/codex/agents")).filter((n) => n.endsWith(".toml"))) {
    const role = parseToml(read(path.join(repo, "personal/codex/agents", name)));
    assert.ok(text.includes(role.description), `未发现角色 ${name}`);
  }
  assert.ok(!fs.existsSync(path.join(dir, ".specify")));
  const agents = path.join(dir, "AGENTS.md");
  const before = read(agents);
  const parent = path.join(project, "AGENTS.md");
  const override = path.join(dir, "AGENTS.override.md");
  for (const [file, value] of [[parent, "字".repeat(10900)], [override, ""], [override, "OVERRIDE_ONLY"]]) {
    write(file, value);
    run(1, "doctor", "codex", dir);
    run(1, "codex", "install", dir);
    assert.equal(read(agents), before);
    assert.equal(read(file), value);
    assert.ok(!prompt().includes("ai-repository:end"));
    fs.unlinkSync(file);
  }
  const globalOverride = path.join(codex, "AGENTS.override.md");
  write(globalOverride, "GLOBAL_OVERRIDE_ONLY");
  assert.match(run(0, "doctor", "codex", dir).stderr, /AGENTS\.override\.md/);
  assert.ok(prompt().includes("GLOBAL_OVERRIDE_ONLY"));
  write(globalOverride, " \n");
  assert.doesNotMatch(run(0, "doctor", "codex", dir).stderr, /AGENTS\.override\.md/);
  assert.ok(prompt().includes("GitHub Spec Kit"));
  fs.unlinkSync(globalOverride);
  const config = path.join(codex, "config.toml");
  const original = read(config);
  const untrusted = original + "\n[projects.'" + project + "']\ntrust_level = \"untrusted\"\n";
  write(config, untrusted);
  run(1, "doctor", "codex", dir);
  run(1, "codex", "install", dir);
  assert.ok(!prompt().includes("VERIFY_PROJECT_RULE"));
  assert.equal(read(config), untrusted);
  write(config, original);
  run(0, "doctor", "codex", dir);
  assert.ok(prompt().includes("ai-repository:end"));
});
