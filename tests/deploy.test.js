"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const { workspace, read, write, repositoryRoot } = require("./helpers");

const bash = process.platform === "win32"
  ? path.resolve(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "../../../bin/bash.exe")
  : "bash";
const scripts = path.join(repositoryRoot, "personal/skills/deploy-to-vercel/resources");
const response = JSON.stringify({ previewUrl: "https://preview.invalid", claimUrl: "https://claim.invalid" });

// Both launchers source the implementation in this shell. curl and sleep are
// local functions, so no test submits a project or waits on a network response.
const mock = [
  'set -euo pipefail',
  'export TMPDIR="$PWD/temp"',
  'mkdir -p "$TMPDIR"',
  'sleep() { :; }',
  'curl() {',
  '  local output="" archive="" endpoint=""',
  '  while (( $# )); do',
  '    case "$1" in',
  '      -o) shift; output="$1" ;;',
  '      file=@*) archive="${1#file=@}" ;;',
  '      https://*/api/deploy) endpoint="$1" ;;',
  '    esac',
  '    shift',
  '  done',
  '  if [[ -n "$archive" ]]; then',
  '    echo "$endpoint" > endpoint',
  '    cp -- "$archive" bundle.tgz',
  '    printf "%s" "$MOCK_JSON" > "$output"',
  '    printf "%s" "$MOCK_UPLOAD"',
  '  else',
  '    echo hit >> polls',
  '    printf "%s" "$MOCK_POLL"',
  '  fi',
  '}',
  'readonly -f curl sleep',
  'entry="$1"; shift',
  'source "$entry" "$@"',
].join("\n");

function run(root, launcher, input, { upload = 200, poll = 200, json = response } = {}) {
  const result = spawnSync(bash, ["-c", mock, "test", path.join(scripts, launcher).replaceAll("\\", "/"), input], {
    cwd: root, encoding: "utf8", timeout: 30000,
    env: { ...process.env, MOCK_UPLOAD: String(upload), MOCK_POLL: String(poll), MOCK_JSON: json,
      HTTPS_PROXY: "http://127.0.0.1:1", NO_PROXY: "", BASH_ENV: "" },
  });
  assert.ifError(result.error);
  assert.deepEqual(fs.readdirSync(path.join(root, "temp")), []);
  return result;
}

function contents(root) {
  return execFileSync(bash, ["-c", "tar -tzf bundle.tgz"], { cwd: root, encoding: "utf8" });
}

test("Codex 部署入口在隔离目录打包，遵循两种忽略文件，保留空格、隐藏文件及框架检测", (t) => {
  const { root, project } = workspace(t);
  write(path.join(project, "package.json"), '{"dependencies":{"next":"test"}}');
  write(path.join(project, "src/nested/.gitignore"), "secret.txt\n");
  write(path.join(project, ".gitignore"), "blocked/\n*.private\n!file.secret\n");
  write(path.join(project, ".vercelignore"), "excluded/\nfile.secret\n!a.private\n");
  for (const name of ["src/nested/secret.txt", "blocked/test", "a.private", "excluded/test", "file.secret",
    ".vercel/project.json", ".env", "src/.env.local", "logs/sql-audit.log", "node_modules/dep/file",
    ".agent-artifacts/run/qa/test/secret.json", ".agent-artifacts/run/main/docs/private.md",
    "spec/spec-export/private.md", ".specify/private.json",
    "file with spaces", "src/public.txt", ".hidden"]) write(path.join(project, name), "fixture");
  execFileSync("git", ["init", "-q", project]);
  execFileSync("git", ["-C", project, "add", "-f", "blocked/test"]);
  const result = run(root, "deploy-codex.sh", "project");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), JSON.parse(response));
  assert.match(result.stderr, /framework: nextjs/);
  assert.match(read(path.join(root, "endpoint")), /codex-deploy-skills\.vercel\.sh/);
  const list = contents(root);
  assert.match(list, /file with spaces/);
  assert.match(list, /\.hidden/);
  assert.match(list, /src\/public\.txt/);
  assert.doesNotMatch(list, /secret|blocked|private|excluded|\.vercel\/|\.env|node_modules|sql-audit|\.git\//);
});

test("Claude 部署入口支持无 Git 的单页目录，重命名仅发生在暂存区", (t) => {
  const { root, project } = workspace(t);
  write(path.join(project, "some name.html"), "hello");
  const result = run(root, "deploy.sh", "project");
  assert.equal(result.status, 0, result.stderr);
  assert.match(read(path.join(root, "endpoint")), /claude-skills-deploy\.vercel\.com/);
  assert.match(contents(root), /index\.html/);
  assert.deepEqual(fs.readdirSync(project), ["some name.html"]);
});

for (const [label, options, polls] of [
  ["上传拒绝", { upload: 400 }, 0], ["返回损坏 JSON", { json: "broken" }, 0],
  ["预览 404", { poll: 404 }, 1], ["持续 503", { poll: 503 }, 60],
]) {
  test("部署失败不报告成功，保留原始压缩包与清理临时目录 — " + label, (t) => {
    const { root } = workspace(t);
    const archive = path.join(root, "my project.tgz");
    write(archive, "original");
    const result = run(root, "deploy.sh", "my project.tgz", options);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(read(archive), "original");
    assert.equal(result.stdout, "");
    const records = path.join(root, "polls");
    assert.equal(fs.existsSync(records) ? read(records).trim().split("\n").length : 0, polls);
    if (polls) assert.match(result.stderr, /https:\/\/preview\.invalid/);
  });
}

test("两个备用入口尊重真实 Git 仓库的本地排除与上级规则，非 Git 项目也排除 SQL 白名单", (t) => {
  const { root, project } = workspace(t);
  const git = (...args) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-q");
  const dir = path.join(project, "client");
  write(path.join(project, ".gitignore"), "/client/parent-only.txt\n");
  write(path.join(dir, ".vercelignore"), "!notes.local\n");
  write(path.join(dir, "index.html"), "page");
  write(path.join(root, "user-ignore"), "*.global-only\n");
  git("config", "core.excludesFile", path.join(root, "user-ignore").replaceAll("\\", "/"));
  write(path.join(dir, "draft.global-only"), "not public");
  write(path.join(dir, "assets/keep file.txt"), "public");
  for (const file of ["sql-guard.json", "notes.local", "parent-only.txt", "logs/sql-audit.log", "other/.private-data"]) {
    write(path.join(dir, file), "fixture");
  }
  const exclude = git("rev-parse", "--path-format=absolute", "--git-path", "info/exclude");
  fs.appendFileSync(exclude, "\n/client/sql-guard.json\n/client/notes.local\n.private-data\n", "utf8");
  git("add", "-f", "client/notes.local");
  const before = git("status", "--short");
  for (const entry of ["deploy.sh", "deploy-codex.sh"]) {
    const result = run(root, entry, "project/client");
    assert.equal(result.status, 0, result.stderr);
    const included = contents(root);
    assert.match(included, /keep file\.txt/);
    assert.match(included, /index\.html/);
    assert.doesNotMatch(included, /sql-guard|notes\.local|parent-only|audit|private-data|global-only/);
    assert.equal(git("status", "--short"), before);
  }
  write(path.join(root, "plain/sql-guard.json"), "private");
  write(path.join(root, "plain/page.html"), "public");
  const plain = run(root, "deploy.sh", "plain");
  assert.equal(plain.status, 0, plain.stderr);
  assert.doesNotMatch(contents(root), /sql-guard/);
});
