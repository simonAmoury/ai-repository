"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { workspace, write, read, repositoryRoot } = require("./helpers");
const { MANIFEST, belongsToRepository, installSkills } = require("../src/core/skill-installer");

test("旧清单只继承同仓库且有明确登记的 Codex 目录，拒绝相对根路径", (t) => {
  const { root, home } = workspace(t);
  const dest = path.join(home, "skills");
  const file = path.join(dest, MANIFEST);
  const first = path.join(home, "first");
  const second = path.join(home, "second");
  const source = path.join(root, "personal/skills/demo");
  write(path.join(source, "SKILL.md"), "demo");
  const legacy = {
    version: 1, generatedBy: "ai-repository", skills: { demo: { mode: "copy", source } },
  };
  write(file, JSON.stringify(legacy));
  assert.equal(belongsToRepository(dest, root, first), false);
  assert.equal(belongsToRepository(dest, root), true);
  write(file, JSON.stringify({ ...legacy, codexHome: first }));
  assert.equal(belongsToRepository(dest, root, first), true);
  installSkills([{ name: "demo", dir: source }], dest, "copy", root, second);
  assert.deepEqual(JSON.parse(read(file)).codexHomes, [first, second]);
  assert.equal(belongsToRepository(dest, root, first), true);
  assert.equal(belongsToRepository(dest, root, second), true);
  assert.equal(belongsToRepository(dest, root), false);
  assert.equal(belongsToRepository(dest, path.join(root, "other"), first), false);
  write(file, JSON.stringify({ ...legacy, codexHome: first, repositoryRoot: "." }));
  const before = read(file);
  assert.throws(() => installSkills([], dest, "copy", root, second), /仓库目录无效/);
  assert.equal(read(file), before);
});

function setup(t) {
  const { home, root } = workspace(t);
  const dest = path.join(home, "skills");
  const dir = path.join(root, "source/demo");
  write(path.join(dir, "SKILL.md"), "source");
  const skill = { name: "demo", dir };
  const target = path.join(dest, skill.name);
  const manifest = path.join(dest, MANIFEST);
  const install = (skills = [skill], mode = "copy") => installSkills(skills, dest, mode);
  return { dest, dir, skill, target, manifest, install, root };
}

function link(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.symlinkSync(source, target, process.platform === "win32" ? "junction" : "dir");
}

test("未托管链接、被改指的链接和被替换的实体目录保持完整", (t) => {
  const { dest, dir, target, root, manifest, install } = setup(t);
  const manual = path.join(root, "manual");
  write(path.join(manual, "SKILL.md"), "mine");
  link(manual, target);
  assert.deepEqual(install().skipped, ["demo"]);
  assert.equal(fs.realpathSync(target), fs.realpathSync(manual));
  fs.unlinkSync(target);
  install(undefined, "link");
  assert.equal(fs.realpathSync(target), fs.realpathSync(dir));
  fs.unlinkSync(target);
  link(manual, target);
  assert.deepEqual(install([]).skipped, ["demo"]);
  assert.equal(fs.realpathSync(target), fs.realpathSync(manual));
  fs.unlinkSync(target);
  install(undefined, "link");
  fs.unlinkSync(target);
  write(path.join(target, "SKILL.md"), "local-copy");
  assert.deepEqual(install().skipped, ["demo"]);
  assert.equal(read(path.join(target, "SKILL.md")), "local-copy");
  assert.deepEqual(fs.readdirSync(dest).sort(), [path.basename(manifest), "demo"]);
});

test("副本检测修改和新增文件，升级与下架均保留本地改动，恢复后可继续更新", (t) => {
  const { dir, install, target, manifest } = setup(t);
  install();
  const before = read(manifest);
  const local = path.join(target, "my-notes");
  write(local, "local");
  write(path.join(dir, "SKILL.md"), "updated");
  assert.deepEqual(install().skipped, ["demo"]);
  assert.deepEqual(install([]).skipped, ["demo"]);
  assert.equal(read(local), "local");
  assert.equal(read(manifest), before);
  fs.unlinkSync(local);
  install();
  assert.equal(read(path.join(target, "SKILL.md")), "updated");
  assert.deepEqual(install([]).removed, ["demo"]);
  assert.ok(!fs.existsSync(target));
});

test("旧版无摘要副本升级前留下可恢复备份", (t) => {
  const { dir, install, target, manifest } = setup(t);
  write(path.join(target, "SKILL.md"), "edited-v1");
  write(manifest, JSON.stringify({ version: 1, skills: { demo: { mode: "copy", source: dir } } }));
  const result = install();
  assert.equal(read(path.join(result.backups[0], "SKILL.md")), "edited-v1");
  assert.equal(read(path.join(target, "SKILL.md")), "source");
  assert.deepEqual(install().backups, []);
});

test("错误来源、异常清单或写入中断均保留旧副本和记录", (t) => {
  const { root, skill, dir, install, target, manifest } = setup(t);
  install();
  const before = read(manifest);
  write(path.join(dir, "SKILL.md"), "changed");
  assert.throws(() => install([skill, { name: "new", dir: path.join(root, "missing") }]));
  assert.equal(read(manifest), before);
  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", (from, to) => {
    if (to === manifest) throw new Error("disk full");
    return rename(from, to);
  });
  assert.throws(() => install(), /disk full/);
  assert.equal(read(path.join(target, "SKILL.md")), "source");
  assert.equal(read(manifest), before);
  for (const bad of ["{bad", '{"version":1,"skills":{"../other":{"mode":"copy","source":"/src"}}}']) {
    write(manifest, bad);
    assert.throws(() => install());
    assert.equal(read(manifest), bad);
    assert.equal(read(path.join(target, "SKILL.md")), "source");
  }
});

test("复制安装的 managing-memory 可通过清单定位到原仓库", (t) => {
  const { dest } = setup(t);
  const dir = path.join(repositoryRoot, "personal/skills/managing-memory");
  installSkills([{ name: "managing-memory", dir }], dest, "copy", repositoryRoot);
  const script = path.join(dest, "managing-memory/resources/resolve-memory-root.js");
  const result = execFileSync(process.execPath, [script], { encoding: "utf8" }).trim();
  assert.equal(result, require("../src/core/memory-store").memoryRoot(repositoryRoot));
});

test("所有共享 Skill 的名称、描述和元数据可供跨工具发现", () => {
  const { RepositoryConfig } = require("../src/core/repository-config");
  for (const { name, dir } of new RepositoryConfig(repositoryRoot).skills()) {
    const content = read(path.join(dir, "SKILL.md"));
    const header = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    assert.ok(header, name);
    assert.match(header[1], new RegExp("^name: " + name + "\\s*$", "m"));
    assert.match(header[1], /^description:\s+\S+/m);
    assert.doesNotMatch(header[1], /^version:/m);
  }
});

test("Windows 下仅改变目录名大小写时三个客户端一次升级成功，二次同步一致", (t) => {
  const { fixture } = require("./helpers");
  const { repo, home, cli } = fixture(t);
  const base = path.join(repo, "personal/skills");
  write(path.join(base, "My-skill/SKILL.md"), "old");
  const agents = { codex: ".agents", claude: ".claude", kiro: ".kiro" };
  for (const agent of Object.keys(agents)) assert.equal(cli(agent, "skills").status, 0);
  fs.renameSync(path.join(base, "My-skill"), path.join(base, "my-skill"));
  write(path.join(base, "my-skill/SKILL.md"), "current");
  for (const [agent, parent] of Object.entries(agents)) {
    const dir = path.join(home, parent, "skills");
    for (let pass = 0; pass < 2; pass++) {
      const sync = cli(agent, "skills");
      assert.equal(sync.status, 0, sync.stderr);
      assert.equal(sync.stderr, "");
      assert.ok(fs.readdirSync(dir).includes("my-skill"), agent);
      assert.equal(read(path.join(dir, "my-skill/SKILL.md")), "current");
      assert.deepEqual(Object.keys(JSON.parse(read(path.join(dir, MANIFEST))).skills), ["my-skill"]);
    }
  }
});
