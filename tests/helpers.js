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
  const result = childProcess.spawnSync(process.execPath, [path.join(repo, "scripts/ai-config.js"), ...args], {
    cwd: repo,
    env: { ...process.env, AI_CONFIG_HOME: home, CODEX_HOME: path.join(home, ".codex"), ...env },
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

module.exports = { fixture, read, repositoryRoot, runCli, workspace, write };
