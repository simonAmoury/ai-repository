"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const childProcess = require("node:child_process");

const repositoryRoot = path.resolve(__dirname, "..");

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ai-config-test-"));
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  fs.mkdirSync(home);
  fs.mkdirSync(project);
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  return { root, home, project };
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
}

function read(file) {
  return fs.readFileSync(file, "utf8");
}

function runCli(repo, home, args, env = {}) {
  return invokeCli(repo, args, {
    ...process.env, AI_CONFIG_HOME: home, CODEX_HOME: path.join(home, ".codex"), ...env,
  });
}

function invokeCli(repo, args, env) {
  const result = childProcess.spawnSync(process.execPath, [path.join(repo, "scripts/ai-config.js"), ...args], {
    cwd: repo,
    env,
    encoding: "utf8",
    timeout: 60000,
  });
  if (result.error) throw result.error;
  return result;
}

function fixture(t) {
  const space = workspace(t);
  const repo = path.join(space.root, "repo");
  for (const dir of ["src", "scripts", ".githooks"]) {
    fs.cpSync(path.join(repositoryRoot, dir), path.join(repo, dir), { recursive: true });
  }
  return { ...space, repo, cli: (...args) => runCli(repo, space.home, args) };
}

// 集成测试只取公开源文件，不复制本机 MCP、长期记忆、Git 配置或用户目录。
function clientFixture(t) {
  const space = fixture(t);
  const { root, home, repo } = space;
  // 真实客户端只继承运行所需的环境变量，不继承登录令牌、外部服务地址和用户设置。
  const pass = /^(path|pathext|comspec|systemroot|windir|temp|tmp|programfiles|programfiles\(x86\)|os|processor_architecture)$/i;
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => pass.test(key))),
    HOME: home, USERPROFILE: home, AI_CONFIG_HOME: home, CODEX_HOME: path.join(home, ".codex"),
    CLAUDE_CONFIG_DIR: path.join(home, ".claude"), GIT_CONFIG_GLOBAL: path.join(root, "global.gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1", GIT_CEILING_DIRECTORIES: root, KIRO_HOME: path.join(home, ".kiro"),
    APPDATA: path.join(home, "AppData/Roaming"), LOCALAPPDATA: path.join(home, "AppData/Local"),
    HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1", NO_PROXY: "127.0.0.1,localhost",
  };
  for (const folder of [env.APPDATA, env.LOCALAPPDATA]) fs.mkdirSync(folder, { recursive: true });
  // TEMP 也可能位于另一个工作区内，不能让项目安装或记忆定位落到上级仓库。
  childProcess.execFileSync("git", ["init", "-q"], { cwd: space.project, env, windowsHide: true });
  for (const sub of ["personal/agents", "personal/spec-kit.md", "personal/claude/user-settings.json",
    "personal/skills", "company/skills", "personal/rules", "company/rules"]) {
    fs.cpSync(path.join(repositoryRoot, sub), path.join(repo, sub), { recursive: true });
  }
  write(path.join(repo, "company/mcp/settings.json"), '{"mcpServers":{}}');
  const run = (expected, ...args) => {
    const result = invokeCli(repo, args, env);
    if (result.status !== expected) {
      throw new Error(`${args.join(" ")} 退出码 ${result.status}，预期 ${expected}\n${result.stderr}`);
    }
    return result;
  };
  return { ...space, env, run };
}

module.exports = { clientFixture, fixture, read, repositoryRoot, runCli, workspace, write };
