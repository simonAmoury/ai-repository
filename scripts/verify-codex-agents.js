"use strict";

// 由本机 Responses 测试端点指定任务。只验证真实客户端的角色分派与返回，不评估模型决策。
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const { clientFixture, read, write } = require("../tests/helpers");
const { parseToml } = require("../src/core/mcp-toml");

const roles = ["backend", "frontend", "ops", "product", "qa", "reviewer"];
const message = (name) => `VERIFY_CHILD_${name} Return ok. No tool calls.`;

function call(name, id, args) {
  return { type: "function_call", namespace: "multi_agent_v1", name, arguments: JSON.stringify(args),
    id: "fc_" + id, call_id: "call_" + id, status: "completed" };
}

function respond(res, id, output) {
  const meta = { id: "resp_" + id, object: "response", model: "gpt-5.4", created_at: Math.floor(Date.now() / 1000) };
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send("response.created", { response: { ...meta, status: "in_progress", output: [] } });
  output.forEach((item, index) => send("response.output_item.done", { output_index: index, item }));
  send("response.completed", { response: { ...meta, status: "completed", output,
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } });
  res.end();
}

test("真实 Codex CLI 创建六个具名角色并取得各自的完成结果", async (t) => {
  const { project, repo, env, run } = clientFixture(t);
  run(0, "codex", "skills");
  const prompts = new Map(roles.map((name) => [name,
    parseToml(read(path.join(repo, "personal/agents", name + ".toml"))).developer_instructions.trim()]));
  const received = new Set(), completed = new Set();
  let count = 0;
  const server = http.createServer((req, res) => {
    if (req.url !== "/v1/responses") return res.writeHead(404).end();
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (data) => { body += data; });
    req.on("end", () => {
      const id = ++count;
      if (id === 1) {
        return respond(res, id, roles.map((name) => call("spawn_agent", name,
          { agent_type: name, message: message(name), fork_context: false })));
      }
      for (const [name, prompt] of prompts) {
        if (body.includes(JSON.stringify(prompt).slice(1, -1)) && body.includes(message(name))) received.add(name);
      }
      const answers = JSON.parse(body).input.filter((item) => item.type === "function_call_output");
      const pending = new Set();
      for (const item of answers) {
        let result;
        try { result = JSON.parse(item.output); } catch { continue; }
        if (result.agent_id) pending.add(result.agent_id);
        for (const [key, status] of Object.entries(result.status ?? {})) {
          if (status.completed === "ok") completed.add(key);
        }
      }
      // wait_agent 在任一任务完成时就可能返回，只等待其余任务。
      const targets = [...pending].filter((key) => !completed.has(key));
      if (targets.length && id < roles.length * 3) {
        return respond(res, id, [call("wait_agent", "wait_" + id, { targets, timeout_ms: 10000 })]);
      }
      respond(res, id, [{ type: "message", id: "msg_" + id, role: "assistant", status: "completed",
        content: [{ type: "output_text", text: "ok", annotations: [] }] }]);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  write(path.join(env.CODEX_HOME, "config.toml"), `model="gpt-5.4"
model_provider="local_probe"
[model_providers.local_probe]
name="local_probe"
base_url="http://127.0.0.1:${server.address().port}/v1"
wire_api="responses"
requires_openai_auth=false
[agents]
max_threads=8
[analytics]
enabled=false
`);
  const args = ["exec", "--json", "--sandbox", "read-only", "VERIFY_SIX"];
  const win = process.platform === "win32";
  const child = spawn(win ? "cmd.exe" : "codex", win ? ["/d", "/c", "codex " + args.join(" ")] : args, {
    env, cwd: project, windowsHide: true, timeout: 35000, stdio: "ignore",
  });
  const [code] = await once(child, "close");
  assert.equal(code, 0, "请确认 Codex CLI 支持本地 Responses 端点和多 Agent 工具");
  assert.deepEqual(received, new Set(roles), "每个角色须收到自身完整指令和对应任务");
  assert.equal(completed.size, roles.length, "须收到六个不同子会话的完成结果");
});
