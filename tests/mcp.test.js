"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture, read, write, workspace, repositoryRoot } = require("./helpers");
const { applyTomlMcpServers, applyJsonMcpServers } = require("../src/core/user-mcp");
const { updateManagedBlock } = require("../src/core/managed-block");
const toml = require("../src/vendor/smol-toml-1.9.1.cjs");

test("模板只能初始化，缺失或含占位符的真实配置不覆盖三端已有连接", (t) => {
  const { repo, home, cli } = fixture(t);
  const files = { claude: ".claude.json", codex: ".codex/config.toml", kiro: ".kiro/settings/mcp.json" };
  const source = path.join(repo, "company/mcp/settings.json");
  for (const layer of ["personal", "company"]) {
    const relative = layer + "/mcp/settings.template.json";
    write(path.join(repo, relative), read(path.join(repositoryRoot, relative)));
  }
  write(source, JSON.stringify({ mcpServers: { mysql: { command: "working-mysql" } } }));
  const installed = {};
  for (const [agent, rel] of Object.entries(files)) {
    const run = cli(agent, "mcp");
    assert.equal(run.status, 0, run.stderr);
    installed[agent] = read(path.join(home, rel));
    assert.doesNotMatch(installed[agent], /<your-/);
  }
  fs.unlinkSync(source);
  for (const step of ["missing", "template"]) {
    if (step === "template") {
      assert.equal(cli("mcp", "init").status, 0);
      assert.ok(JSON.parse(read(source)).mcpServers.mysql_qianyi);
    }
    for (const [agent, rel] of Object.entries(files)) {
      const run = cli(agent, "mcp");
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /settings\.json|占位/);
      assert.equal(read(path.join(home, rel)), installed[agent]);
    }
  }
  write(source, '{"mcpServers":{"mine":{"command":"existing"}}}');
  assert.equal(cli("mcp", "init").status, 0);
  assert.match(read(source), /existing/);
});

test("真实配置支持 BOM，格式错误仅影响关联命令，错误信息保护设置值", (t) => {
  const { repo, cli } = fixture(t);
  const file = path.join(repo, "company/mcp/settings.json");
  write(file, '\ufeff{"mcpServers":{"sample":{"command":"sample"}}}');
  assert.equal(cli("kiro", "mcp").status, 0);
  write(file, 'private-test-value');
  for (const args of [["memory", "status"], ["kiro", "skills"], ["codex", "install"]]) {
    const result = cli(...args);
    assert.equal(result.status, 0, result.stderr);
  }
  const result = cli("claude", "mcp");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /settings\.json/);
  assert.doesNotMatch(result.stderr, /private-test-value/);
});

test("保留手写 TOML、配置类型和特殊字符，重复同步保持逐字相同", (t) => {
  const { home } = workspace(t);
  const file = path.join(home, "config.toml");
  const sample = { command: "local", args: ["--test"], enabled: false, startup_timeout_sec: 60,
    enabled_tools: ["a"], env: { TEST: "x$$zz$&a$'b$\u0060c" } };
  for (const header of ["[mcp_servers.mysql] # note", "[mcp_servers.'mysql']", '[ mcp_servers . "mysql" ]']) {
    const manual = header + '\r\ncommand = "manual"\r\n';
    write(file, manual);
    const desired = { mysql: { command: "repo" }, "server.one": sample };
    const sync = () => applyTomlMcpServers(file, desired);
    assert.deepEqual(sync().skipped, ["mysql"]);
    const installed = read(file);
    assert.ok(installed.startsWith(manual));
    const parsed = toml.parse(installed).mcp_servers;
    assert.equal(parsed.mysql.command, "manual");
    assert.deepEqual(JSON.parse(JSON.stringify(parsed["server.one"])), sample);
    assert.equal(sync().changed, false);
    assert.equal(read(file), installed);
  }
});

test("双标记、反序标记、损坏 TOML 与 JSON 类型错误均拒绝改写", (t) => {
  const { home } = workspace(t);
  const file = path.join(home, "config");
  const start = "# ai-repository:mcp:begin";
  const end = "# ai-repository:mcp:end";
  for (const content of [[end, start], [start, end, start, end], [start], ["[broken"]]) {
    write(file, content.join("\n"));
    assert.throws(() => applyTomlMcpServers(file, { example: { command: "test" } }));
    assert.equal(read(file), content.join("\n"));
  }
  for (const bad of ["[]", "null", '{"mcpServers":[{}]}', '{"mcpServers":"custom"}']) {
    write(file, bad);
    assert.throws(() => applyJsonMcpServers(file, { example: { command: "test" } }));
    assert.equal(read(file), bad);
  }
  const body = "x$$a$&b";
  assert.equal(updateManagedBlock("first\nBEGIN\nold\nEND\nlast", "BEGIN", "END", body),
    "first\nBEGIN\n" + body + "\nEND\nlast");
});

test("Codex 的角色、用户约定和 MCP 共用自定义目录", (t) => {
  const { repo, root, home } = fixture(t);
  const userDir = path.join(root, "custom");
  const { CodexAdapter } = require("../src/adapters/codex-adapter");
  const { RepositoryConfig } = require("../src/core/repository-config");
  const adapter = new CodexAdapter({repository: new RepositoryConfig(repo), homeDir: home, codexHome: userDir});
  assert.equal(adapter.userMcpFile(), path.join(userDir, "config.toml"));
});

test("两层实名覆盖仅使用真实配置，缺失一层时保留已有的其他连接", (t) => {
  const { repo, home, cli } = fixture(t);
  const user = path.join(home, ".codex/config.toml");
  const file = (layer) => path.join(repo, layer, "mcp/settings.json");
  const save = (layer, servers) => write(file(layer), JSON.stringify({ mcpServers: servers }));
  save("personal", { shared: { command: "user" }, keep: { command: "extra" } });
  save("company", { shared: { command: "company" }, mysql: { command: "demo" } });
  assert.equal(cli("codex", "mcp").status, 0);
  assert.equal(toml.parse(read(user)).mcp_servers.shared.command, "company");
  fs.unlinkSync(file("personal"));
  save("company", { shared: { command: "company-v2" }, mysql: { command: "demo" } });
  assert.equal(cli("codex", "mcp").status, 0);
  assert.equal(toml.parse(read(user)).mcp_servers.keep.command, "extra");
  save("personal", {});
  assert.equal(cli("codex", "mcp").status, 0);
  assert.equal(toml.parse(read(user)).mcp_servers.keep, undefined);
});

test("无效对象、连接字段类型错误或未替换的占位符不会覆盖已同步的连接", (t) => {
  const { repo, cli, home } = fixture(t);
  const source = path.join(repo, "personal/mcp/settings.json");
  const file = path.join(home, ".claude.json");
  write(file, '{"mcpServers":{"local":{"command":"working"}}}');
  const original = read(file);
  for (const item of [{}, { mcpServers: [] }, ...[
    null, {}, { url: "test", command: "duplicate" }, { command: " " }, { command: "x", args: "string" },
    { command: "x", enabled: "false" }, { command: "x", env: { PASSWORD: "<your-password>" } },
    { command: "x", env: [1] }, { command: "x", tool_timeout_sec: "5" },
  ].map((local) => ({ mcpServers: { local } }))]) {
    write(source, JSON.stringify(item));
    const result = cli("claude", "mcp");
    assert.notEqual(result.status, 0);
    assert.equal(read(file), original);
  }
});

test("旧版内联环境变量表与新格式等价时不改写，有实际变化时保留类型与手写区", (t) => {
  const { home } = workspace(t);
  const file = path.join(home, "config.toml");
  const original = ['model = "demo"', '# ai-repository:mcp:begin', '[mcp_servers.demo]',
    'command = "tool"', 'env = { A = "v" }', '# ai-repository:mcp:end', ''].join("\n");
  write(file, original);
  const demo = { command: "tool", type: "stdio", env: { A: "v" } };
  assert.equal(applyTomlMcpServers(file, { demo }).changed, false);
  assert.equal(read(file), original);
  const http = { url: "https://example.invalid", disabled: true, headers: { "X-Custom": "value" } };
  assert.equal(applyTomlMcpServers(file, { demo, http }).changed, true);
  const parsed = toml.parse(read(file));
  assert.equal(parsed.model, "demo");
  assert.equal(parsed.mcp_servers.http.enabled, false);
  assert.equal(parsed.mcp_servers.http.http_headers["X-Custom"], "value");
});

test("行内示例不作标记，跨行字符串中的伪标记保留原文并拒绝写入", (t) => {
  const { home } = workspace(t);
  const file = path.join(home, "config.toml");
  const sample = 'sample = """\n# ai-repository:mcp:begin\nexample\n# ai-repository:mcp:end\n"""\n';
  write(file, sample);
  assert.throws(() => applyTomlMcpServers(file, { local: { command: "existing" } }));
  assert.equal(read(file), sample);
  const prose = 'Examples include BEGIN and END.';
  assert.ok(updateManagedBlock(prose, "BEGIN", "END", "content").startsWith(prose));
});

test("发布前用户配置已被其他客户端更新时中止，保留并发写入并清理临时文件", (t) => {
  const { home } = workspace(t);
  const file = path.join(home, "settings.json");
  const before = '{"mcpServers":{}}';
  const latest = '{"mcpServers":{},"uiState":"concurrent"}';
  write(file, before);
  const sync = fs.fsyncSync;
  t.mock.method(fs, "fsyncSync", (fd) => {
    sync(fd);
    write(file, latest);
  });
  assert.throws(() => applyJsonMcpServers(file, { demo: { command: "new" } }), /同步期间配置已变化/);
  assert.equal(read(file), latest);
  assert.deepEqual(fs.readdirSync(home), ["settings.json"]);
});

test("现存同步锁拒绝并发写入，其他进程的锁与文件均保持原样", (t) => {
  const { home } = workspace(t);
  const file = path.join(home, "config.toml");
  write(file, 'model = "local"');
  write(file + ".lock", "another process");
  assert.throws(() => applyTomlMcpServers(file, { example: { command: "sample" } }), /同步锁/);
  assert.equal(read(file + ".lock"), "another process");
  assert.equal(read(file), 'model = "local"');
});
