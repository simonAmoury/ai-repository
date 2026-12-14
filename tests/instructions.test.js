"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { fixture, read, write } = require("./helpers");

function setup(t) {
  const { repo, home, project, cli } = fixture(t);
  execFileSync("git", ["init", "-q", project]);
  const cwd = path.join(project, "nested/app");
  const file = path.join(cwd, "AGENTS.md");
  const config = path.join(home, ".codex/config.toml");
  const ok = (...args) => {
    const result = cli(...args);
    assert.equal(result.status, 0, result.stderr);
  };
  write(file, "# manual\n");
  write(path.join(cwd, "sql-guard.json"), '{"allowedDatabases":["demo"],"allowedOperations":["SELECT"]}');
  write(path.join(repo, "personal/rules/steering/check.md"), "RULES_BEGIN\n" + "x".repeat(300) + "\nRULES_END");
  write(path.join(repo, "company/mcp/settings.json"), '{"mcpServers":{}}');
  ok("codex", "skills");
  ok("codex", "mcp");
  ok("codex", "install", cwd);
  const size = fs.statSync(file).size;
  const install = () => cli("codex", "install", cwd);
  const doctor = () => cli("doctor", "codex", cwd);
  return { repo, cwd, config, file, size, project, install, doctor };
}

test("父目录按实际 UTF-8 字节计入 Codex 限额，截断前阻止发布，提高限额后恢复", (t) => {
  const { project, config, file, size, install, doctor } = setup(t);
  const parent = path.join(project, "AGENTS.md");
  const before = read(file);
  write(parent, "字".repeat(10900));
  for (const action of [install, doctor]) {
    const result = action();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /project_doc_max_bytes/);
    assert.match(result.stderr, /32768/);
    assert.equal(read(file), before);
    assert.doesNotMatch(result.stdout, /接入完成/);
  }
  const configBody = read(config);
  write(config, "project_doc_max_bytes = " + (32700 + size) + "\n" + configBody);
  assert.equal(install().status, 0);
  assert.equal(doctor().status, 0);
  write(config, "project_doc_max_bytes = " + (32700 + size - 1) + "\n" + configBody);
  assert.equal(doctor().status, 1);
  write(config, "project_doc_max_bytes = 0\n" + configBody);
  assert.equal(install().status, 1);
});

test("Codex 的同级 override 优先，空文件也不能使 doctor 误报成功，冲突不覆盖原文", (t) => {
  const { repo, cwd, file, install, doctor } = setup(t);
  const override = path.join(cwd, "AGENTS.override.md");
  const before = read(file);
  write(path.join(repo, "personal/rules/steering/check.md"), "new content");
  for (const body of ["# custom override", "", "  "]) {
    write(override, body);
    for (const action of [doctor, install]) {
      const result = action();
      assert.equal(result.status, 1);
      assert.match(result.stderr, /AGENTS\.override\.md/);
      assert.equal(read(file), before);
      assert.equal(read(override), body);
    }
  }
  fs.unlinkSync(override);
  assert.equal(install().status, 0);
  assert.match(read(file), /new content/);
  assert.equal(doctor().status, 0);
});

test("按项目根标记、父级覆盖、备用文件名和可信项目配置判断读取范围", (t) => {
  const { project, config, file, install, doctor } = setup(t);
  const before = read(file);
  const original = read(config);
  write(path.join(project, "GUIDE.md"), "b".repeat(40000));
  write(config, 'project_doc_fallback_filenames = ["GUIDE.md"]\n' + original);
  assert.equal(doctor().status, 1);
  write(path.join(project, "AGENTS.override.md"), "parent");
  assert.equal(doctor().status, 0);
  write(path.join(project, "AGENTS.override.md"), "x".repeat(40000));
  write(config, 'project_root_markers = []\n' + original);
  assert.equal(doctor().status, 0);
  write(config, 'project_root_markers = [".workspace"]\n' + original);
  write(path.join(project, ".workspace"), "");
  assert.equal(doctor().status, 1);
  write(path.join(project, "AGENTS.override.md"), "parent");
  write(path.join(project, ".codex/config.toml"), 'project_doc_max_bytes = 20\n');
  write(config, original);
  assert.equal(doctor().status, 0);
  write(config, original + "\n[projects.'" + project + "']\ntrust_level = \"trusted\"\n");
  assert.equal(doctor().status, 1);
  assert.equal(install().status, 1);
  assert.equal(read(file), before);
});

test("显式不信任时保留信任设置与项目原文，精确目录的信任优先于 Git 根目录", (t) => {
  const { project, cwd, config, file, install, doctor } = setup(t);
  const original = read(config);
  const current = read(file);
  const untrusted = original + "\n[projects.'" + project + "']\ntrust_level = \"untrusted\"\n";
  write(config, untrusted);
  for (const action of [doctor, install]) {
    const result = action();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /untrusted/);
    assert.equal(read(config), untrusted);
    assert.equal(read(file), current);
  }
  write(config, untrusted + "\n[projects.'" + cwd + "']\ntrust_level = \"trusted\"\n");
  assert.equal(doctor().status, 0);
  assert.equal(install().status, 0);
  write(config, original + "\n[projects.'" + cwd + "']\ntrust_level = \"untrusted\"\n");
  assert.equal(doctor().status, 1);
});
