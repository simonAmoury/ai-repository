"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { statIfPresent, withLock } = require("./files");

const SPEC_KIT = [
  "analyze", "checklist", "clarify", "constitution", "converge", "implement", "plan", "specify", "tasks",
].map((name) => "speckit-" + name);

const SPEC_KIT_HELP = "安装 Specify CLI（uv tool install --python 3.12 specify-cli==1.4.9），然后重新执行 codex skills";

function skillReady(dir, name) {
  const file = path.join(dir, name, "SKILL.md");
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
  const text = fs.readFileSync(file, "utf8");
  return /^---\r?\n/.test(text) && new RegExp(`^name:\\s*["']?${name}["']?\\s*$`, "m").test(text);
}

function specKitStatus(dir) {
  const missing = [], custom = [];
  for (const name of SPEC_KIT) {
    if (!statIfPresent(path.join(dir, name))) missing.push(name);
    else if (!skillReady(dir, name)) custom.push(name);
  }
  return { missing, custom };
}

// 使用已安装 CLI 自带的模板。只在隔离目录初始化，不修改任何工作项目或已存在的同名目录。
function restoreSpecKit(dir, output = console, run = spawnSync) {
  return withLock(path.join(dir, ".ai-repository-spec-kit"), () => {
    const { missing, custom } = specKitStatus(dir);
    if (custom.length) output.warn?.(`保留已有 Spec Kit 目录，请核对 SKILL.md: ${custom.join(", ")}`);
    if (!missing.length) return [];
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "ai-repository-spec-kit-"));
    let stage;
    const installed = [];
    try {
      const args = ["init", "project", "--integration", "codex", "--script", "ps", "--non-interactive", "--ignore-agent-tools"];
      const result = run("specify", args, { cwd: temp, encoding: "utf8", windowsHide: true, timeout: 60000 });
      if (result.error || result.status !== 0) {
        const reason = result.error?.code === "ENOENT" ? "未找到 specify" : "specify init 失败";
        output.warn?.(`${reason}，尚缺 ${missing.length} 个 Spec Kit Skills。${SPEC_KIT_HELP}`);
        return [];
      }
      const generated = path.join(temp, "project", ".agents", "skills");
      if (!SPEC_KIT.every((name) => skillReady(generated, name))) {
        output.warn?.(`Specify CLI 输出不完整，未安装 Spec Kit Skills。${SPEC_KIT_HELP}`);
        return [];
      }
      stage = fs.mkdtempSync(path.join(dir, ".ai-repository-spec-kit-"));
      for (const name of missing) {
        fs.cpSync(path.join(generated, name), path.join(stage, name), { recursive: true });
      }
      for (const name of missing) {
        const target = path.join(dir, name);
        if (statIfPresent(target)) continue;
        fs.renameSync(path.join(stage, name), target);
        installed.push(name);
      }
      output.log(`已补齐 Spec Kit Skills: ${installed.join(", ")}`);
      return installed;
    } finally {
      if (stage) fs.rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

module.exports = { restoreSpecKit, SPEC_KIT, SPEC_KIT_HELP, specKitStatus };
