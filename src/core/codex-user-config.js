"use strict";

const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
const { ensureDir } = require("./files");

function specKitSections(content) {
  return content.split(/(?=^#{1,2}[ \t]+)/m)
    .filter((section) => /^## GitHub Spec Kit[ \t]*(?:\r?\n|$)/.test(section));
}

function canonical(text) {
  return text.replace(/\r\n/g, "\n").trim();
}

function installManagedFile(source, target, start, end, findLegacy, output) {
  if (!fs.existsSync(source)) return;
  const body = canonical(fs.readFileSync(source, "utf8"));
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) {
    output.warn?.(`Codex 保留现有链接或目录，请核对配置: ${target}`);
    return;
  }
  const current = stat ? fs.readFileSync(target, "utf8") : "";
  const newline = current.includes("\r\n") ? "\r\n" : "\n";
  const block = [start, body.replace(/\n/g, newline), end].join(newline);
  let next;
  if (current.includes(start) || current.includes(end)) {
    const first = current.indexOf(start);
    const last = current.indexOf(end);
    if (first < 0 || last < first || first !== current.lastIndexOf(start) || last !== current.lastIndexOf(end)) {
      throw new Error(`Codex 托管区标记异常，请检查: ${target}`);
    }
    next = current.slice(0, first) + block + current.slice(last + end.length);
  } else {
    const legacy = findLegacy(current);
    if (legacy.length > 1 || (legacy.length === 1 && canonical(legacy[0]) !== body)) {
      output.warn?.(`Codex 保留已有自定义配置，请手动核对: ${target}`);
      return;
    }
    if (legacy.length) {
      next = current.replace(legacy[0].trimEnd(), () => block);
    } else {
      const prefix = current && !current.endsWith("\n") ? current + newline : current;
      next = (prefix ? prefix + newline : "") + block + newline;
    }
  }
  if (next === current) return;
  ensureDir(path.dirname(target));
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, next, { flag: "wx", mode: stat?.mode ?? 0o600 });
    fs.renameSync(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  output.log(`Codex 用户配置已同步: ${target}`);
}

function installCodexUserConfig(repositoryRoot, codexHome, output) {
  const source = path.join(repositoryRoot, "personal", "codex");
  const roleDir = path.join(source, "agents");
  if (fs.existsSync(roleDir)) {
    const roleFiles = fs.readdirSync(roleDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".toml"))
      .map((entry) => entry.name).sort();
    for (const file of roleFiles) {
      const name = path.basename(file, ".toml");
      installManagedFile(path.join(roleDir, file), path.join(codexHome, "agents", file),
        `# ai-repository:${name}:begin`, `# ai-repository:${name}:end`, (text) => text.trim() ? [text] : [], output);
    }
  }
  installManagedFile(path.join(source, "spec-kit.md"), path.join(codexHome, "AGENTS.md"),
    "<!-- ai-repository:spec-kit:begin -->", "<!-- ai-repository:spec-kit:end -->", specKitSections, output);
}

module.exports = { installCodexUserConfig };
