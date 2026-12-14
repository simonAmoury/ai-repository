"use strict";

// 用真实 Claude Code 检查启动事件及发送给本机模拟端点的上下文，不使用账号和真实 API。
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const { clientFixture, write } = require("../tests/helpers");
const { RepositoryConfig } = require("../src/core/repository-config");
const { SPEC_KIT } = require("../src/core/spec-kit");

test("Claude Code 会话实际发现角色、共享技能和 Spec Kit，读取外部项目的两层规则与 SQL 约定", async (t) => {
  const { repo, home, project, run } = clientFixture(t);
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
      requests.push(body);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        id: "msg_local", type: "message", role: "assistant", model: "claude-sonnet-4-6",
        content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const pass = /^(path|pathext|comspec|systemroot|windir|temp|tmp|programfiles|programfiles\(x86\)|os|processor_architecture)$/i;
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => pass.test(key))),
    HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
    APPDATA: path.join(home, "AppData/Roaming"), LOCALAPPDATA: path.join(home, "AppData/Local"),
    DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", GIT_CONFIG_NOSYSTEM: "1",
    ANTHROPIC_BASE_URL: "http://127.0.0.1:" + server.address().port, ANTHROPIC_API_KEY: "test-local",
    HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1", NO_PROXY: "127.0.0.1,localhost",
  };
  const args = ["-p", "verify", "--output-format", "stream-json", "--verbose",
    "--no-session-persistence", "--strict-mcp-config", "--max-turns", "1"];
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
  for (const name of ["backend", "frontend", "ops", "product", "qa", "reviewer"]) {
    assert.ok(init.agents.includes(name), `缺少角色 ${name}`);
  }
  const input = requests.join("\n");
  for (const marker of ["VERIFY_PROJECT_RULE", "GitHub Spec Kit", "Agent 协作与过程产物", "变更影响边界", "代码作者名规则",
    "MySQL SQL Guard", "MySQL SQL Audit Log"]) {
    assert.ok(input.includes(marker), `上下文缺少 ${marker}`);
  }
});
