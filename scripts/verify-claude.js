"use strict";

// 用真实 Claude Code 检查启动事件及发送给本机模拟端点的上下文，不使用账号和真实 API。
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const { clientFixture, read, write } = require("../tests/helpers");
const { RepositoryConfig } = require("../src/core/repository-config");
const { parseToml } = require("../src/core/mcp-toml");
const { SPEC_KIT } = require("../src/core/spec-kit");

const roles = ["backend", "frontend", "ops", "product", "qa", "reviewer"];
const childPrompt = (name) => `VERIFY_CHILD_${name} Return ok. No tool calls.`;

// 模型只发出确定的委派指令。角色发现、子会话创建和提示词加载均由客户端执行。
function delegate(request) {
  const input = JSON.stringify(request.messages);
  return input.includes('"VERIFY_MAIN"') && !input.includes('"tool_result"') && !input.includes("VERIFY_CHILD_");
}

test("Claude Code 实际调度六个子角色，加载共享技能、Spec Kit 和两层项目规则", async (t) => {
  const { repo, project, run, env } = clientFixture(t);
  write(path.join(project, "CLAUDE.md"), "# VERIFY_PROJECT_RULE\n");
  write(path.join(project, "sql-guard.json"), '{"allowedDatabases":["fixture"],"allowedOperations":["SELECT"]}');
  run(0, "claude", "skills");
  run(0, "claude", "install", project);
  const requests = [];
  const server = http.createServer((req, res) => {
    if (!req.url.startsWith("/v1/messages")) return res.writeHead(404).end();
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const request = JSON.parse(body);
      requests.push(request);
      const dispatch = delegate(request);
      const content = dispatch ? roles.map((name) => ({
        type: "tool_use", id: "toolu_" + name, name: "Agent",
        input: { description: "Verify role " + name, prompt: childPrompt(name), subagent_type: name },
      })) : [{ type: "text", text: "ok" }];
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        id: "msg_local", type: "message", role: "assistant", model: "claude-sonnet-4-6",
        content, stop_reason: dispatch ? "tool_use" : "end_turn", stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  Object.assign(env, {
    DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    ANTHROPIC_BASE_URL: "http://127.0.0.1:" + server.address().port, ANTHROPIC_API_KEY: "test-local",
  });
  // Windows 的系统临时目录可能位于真实用户主目录下，排除所有上级项目的入口与规则。
  const excludes = [];
  for (let dir = path.dirname(project); ; dir = path.dirname(dir)) {
    for (const file of ["CLAUDE.md", "CLAUDE.local.md", ".claude/CLAUDE.md", ".claude/rules/**", "AGENTS.md"]) {
      excludes.push(path.join(dir, file).split(path.sep).join("/"));
    }
    if (dir === path.dirname(dir)) break;
  }
  const args = ["-p", "VERIFY_MAIN", "--settings", JSON.stringify({ claudeMdExcludes: excludes }),
    "--output-format", "stream-json", "--verbose",
    "--no-session-persistence", "--strict-mcp-config", "--max-turns", "4", "--allowedTools", "Agent"];
  const child = spawn(process.env.CLAUDE_BIN || "claude", args, {
    env, cwd: project, windowsHide: true, timeout: 30000, stdio: ["ignore", "pipe", "ignore"],
  });
  let stdout = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  const [status] = await once(child, "close");
  assert.equal(status, 0, "请确认 CLAUDE_BIN 指向支持 stream-json 的 Claude Code 可执行文件");
  const events = stdout.trim().split("\n").map((line) => JSON.parse(line));
  const init = events.find((event) => event.subtype === "init");
  assert.ok(init && requests.length, "缺少启动事件或本地请求");
  const skills = new RepositoryConfig(repo).skills().map(({ name }) => name);
  for (const name of [...skills, ...SPEC_KIT]) assert.ok(init.skills.includes(name), `缺少技能 ${name}`);
  const completed = events.filter((event) => event.subtype === "task_notification" && event.status === "completed");
  assert.equal(completed.length, roles.length, "六个委派应分别有完成事件");
  for (const name of roles) {
    assert.ok(init.agents.includes(name), `缺少角色 ${name}`);
    const role = parseToml(read(path.join(repo, "personal/agents", name + ".toml")));
    const prompt = role.developer_instructions.trim();
    const child = requests.find((r) => r.system?.some((part) => part.text?.includes(prompt))
      && JSON.stringify(r.messages).includes(childPrompt(name)));
    assert.ok(child, `${name} 的子会话未收到对应的任务和完整角色指令`);
  }

  // 流式请求可能随后重试为普通请求，按单次请求检查指令是否重复。
  const main = requests.filter(delegate);
  assert.ok(main.length);
  for (const request of main) {
    const input = JSON.stringify(request.messages);
    for (const marker of ["VERIFY_PROJECT_RULE", "## GitHub Spec Kit", "# Agent 协作与过程产物",
      "每次开发前加载用户级", "变更影响边界", "代码作者名规则", "MySQL SQL Guard", "MySQL SQL Audit Log"]) {
      assert.equal(input.split(marker).length, 2, `上下文应只包含一份 ${marker}`);
    }
  }
});
