"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { CLIENTS } = require("./client-profiles");
const { statIfPresent } = require("./files");
const { runDirectoryUpdate } = require("./skill-installer");

const SPEC_KIT = [
  "analyze", "checklist", "clarify", "constitution", "converge", "implement", "plan", "specify", "tasks",
].map((name) => "speckit-" + name);

function specKitHelp(client) {
  return `安装 Specify CLI（uv tool install --python 3.12 specify-cli==1.4.9），然后重新执行 ${client} skills`;
}

function promptName(skill) {
  return skill.replace("speckit-", "speckit.") + ".md";
}

// 只在闭合的头部读取字段，防止正文中的示例名称让截断模板通过自检。
function templateParts(text) {
  const start = /^---[ \t]*\r?\n/.exec(text);
  if (!start) return null;
  const rest = text.slice(start[0].length);
  const end = /^---[ \t]*\r?\n/m.exec(rest);
  if (!end) return null;
  const header = rest.slice(0, end.index);
  const body = rest.slice(end.index + end[0].length);
  // 按顶层字段取原文，保留 Kiro 提示词中折叠或分行描述的缩进。
  const fields = header.split(/\r?\n(?=\S)/);
  const descriptions = fields.filter((field) => /^description:(?:\s|$)/.test(field));
  if (descriptions.length !== 1 || !body.trim()) return null;
  const descriptionField = descriptions[0].trimEnd();
  const [first, ...lines] = descriptionField.slice("description:".length).split(/\r?\n/);
  const value = first.trim();
  if (/^#|^(?:null|~|(["'])\s*\1)(?:\s+#.*)?$/i.test(value)) return null;
  if ((!value || /^[|>]/.test(value)) && !lines.join("").trim()) return null;
  return { header, descriptionField, body };
}

function skillReady(dir, name) {
  const file = path.join(dir, name, "SKILL.md");
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
  const parts = templateParts(fs.readFileSync(file, "utf8"));
  if (!parts) return false;
  const names = [...parts.header.matchAll(/^name:[ \t]+([^\r\n]*)/gm)];
  const value = names[0]?.[1].trim();
  return names.length === 1 && [name, `"${name}"`, `'${name}'`].includes(value);
}

function specKitStatus(dir, client = "codex") {
  const missing = [], custom = [];
  for (const name of SPEC_KIT) {
    if (!statIfPresent(path.join(dir, name))) missing.push(name);
    else if (!skillReady(dir, name)) custom.push(name);
    if (client === "kiro") {
      const file = path.join(dir, "..", "prompts", promptName(name));
      const stat = statIfPresent(file);
      if (!stat) missing.push(promptName(name));
      else if (!stat.isFile() || !fs.readFileSync(file, "utf8").trim()) custom.push(promptName(name));
    }
  }
  return { missing, custom };
}

function buildKiroSkills(project, generated) {
  const prompts = new Map();
  for (const name of SPEC_KIT) {
    const file = path.join(project, ".kiro", "prompts", promptName(name));
    if (!statIfPresent(file)?.isFile()) return null;
    const content = fs.readFileSync(file, "utf8");
    const parts = templateParts(content);
    if (!parts) return null;
    const folder = path.join(generated, name);
    fs.mkdirSync(folder, { recursive: true });
    const skill = `---\nname: ${name}\n${parts.descriptionField}\n---\n${parts.body}`;
    fs.writeFileSync(path.join(folder, "SKILL.md"), skill, { flag: "wx" });
    prompts.set(promptName(name), content);
  }
  return prompts;
}

// 使用已安装 CLI 自带的模板。只在隔离目录初始化，不修改任何工作项目或已存在的同名目录。
function planClientSpecKit(dir, staging, { client = "codex", output = console, run = spawnSync } = {}) {
  const empty = { changes: [], files: [] };
  const { missing, custom } = specKitStatus(dir, client);
  const help = specKitHelp(client);
  if (custom.length) output.warn?.(`保留已有 Spec Kit 目录，请核对现有文件: ${custom.join(", ")}`);
  if (!missing.length) return empty;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "ai-repository-spec-kit-"));
  try {
    const args = ["init", "project", "--integration", CLIENTS[client].integration, "--script", "ps", "--non-interactive", "--ignore-agent-tools"];
    const result = run("specify", args, { cwd: temp, encoding: "utf8", windowsHide: true, timeout: 60000 });
    if (result.error || result.status !== 0) {
      const reason = result.error?.code === "ENOENT" ? "未找到 specify" : "specify init 失败";
      output.warn?.(`${reason}，尚缺 ${missing.length} 项 Spec Kit 配置。${help}`);
      return empty;
    }
    const project = path.join(temp, "project");
    const generated = path.join(project, CLIENTS[client].skills);
    // Specify 为 Kiro CLI 输出原生提示词，同时为 Kiro 自定义角色提供可按需读取的技能。
    const files = [];
    if (client === "kiro") {
      const prompts = buildKiroSkills(project, generated);
      if (!prompts) {
        output.warn?.(`Specify CLI 输出不完整，未安装 Kiro 提示词和技能。${help}`);
        return empty;
      }
      for (const [name, content] of prompts) {
        if (missing.includes(name)) files.push({ file: path.join(dir, "..", "prompts", name), expected: null, content });
      }
    }
    if (!SPEC_KIT.every((name) => skillReady(generated, name))) {
      output.warn?.(`Specify CLI 输出不完整，未安装 Spec Kit Skills。${help}`);
      return empty;
    }
    const changes = SPEC_KIT.filter((name) => missing.includes(name)).map((name) => {
      const staged = path.join(staging, "official-" + name);
      fs.cpSync(path.join(generated, name), staged, { recursive: true });
      return { target: path.join(dir, name), staged, state: "absent" };
    });
    return { changes, files };
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

// 保留旧脚本使用的 Codex 目录计划接口。
function planSpecKit(dir, staging, output = console, run = spawnSync) {
  return planClientSpecKit(dir, staging, { output, run }).changes;
}

function restoreSpecKit(dir, output = console, run = spawnSync) {
  const installed = runDirectoryUpdate(dir, (staging) => {
    const changes = planSpecKit(dir, staging, output, run);
    return { changes, files: [], result: changes.map(({ target }) => path.basename(target)) };
  });
  if (installed.length) output.log(`已补齐 Spec Kit Skills: ${installed.join(", ")}`);
  return installed;
}

module.exports = {
  planClientSpecKit, planSpecKit, restoreSpecKit, SPEC_KIT, SPEC_KIT_HELP: specKitHelp("codex"), specKitHelp, specKitStatus,
};
