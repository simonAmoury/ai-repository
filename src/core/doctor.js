"use strict";

const { USER_RULES } = require("./user-rules");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { mergeUserSettings, readSettings } = require("./claude-user-settings");
const { CLIENTS, specKitInstructions } = require("./client-profiles");
const { statIfPresent } = require("./files");
const { gitHooksStatus } = require("./git-hooks");
const { mainRepositoryRoot } = require("./memory-store");
const { checkProjectDocuments } = require("./codex-documents");
const { parseServers, validateCodexServers } = require("./mcp-toml");
const { checkArtifactIgnores, checkSqlGuard } = require("./project-support");
const { belongsToRepository, managedState, MANIFEST, readManifest, treeHash } = require("./skill-installer");
const { specKitHelp, specKitStatus } = require("./spec-kit");
const { planJsonMcp, planTomlMcp } = require("./user-mcp");

// 仅查找可执行文件，不启动任何 MCP、不访问网络、不回显命令参数和环境变量。
function available(command) {
  const dirs = path.isAbsolute(command) ? [""] : (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const suffixes = process.platform === "win32" ? ["", ...(process.env.PATHEXT || ".EXE;.CMD;.BAT").split(";")] : [""];
  return dirs.some((dir) => suffixes.some((ext) => {
    const file = path.join(dir.replace(/^"|"$/g, ""), command + ext);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch { return false; }
  }));
}

// 仅按目录枚举会漏掉整份未带到新电脑的技能。自定义规则未引用时不强制安装。
function checkWorkflowSkills(repository, report) {
  const skills = new Set(repository.skills().map(({ name }) => name));
  for (const rule of USER_RULES) {
    const source = path.join(repository.root, rule.source);
    if (!statIfPresent(source)) continue;
    const body = fs.readFileSync(source, "utf8");
    for (const name of ["development-orchestration", "managing-memory", "slidev"]) {
      if (body.includes("`" + name + "`") && !skills.has(name)) {
        report.error(`${rule.label}引用的技能 ${name} 缺少仓库源目录，请先恢复来源再同步`);
      }
    }
  }
}

function checkSkills(adapter, name, report) {
  const { repository } = adapter;
  const dir = adapter.skillsDirectory();
  let main;
  if (!belongsToRepository(dir, repository.root, adapter.codexHome)) {
    // 只读诊断允许从同一仓库的关联工作区比对主工作区安装。Hook 仍严格按原登记目录同步。
    main = mainRepositoryRoot(repository.root);
    if (!path.relative(main, repository.root) || !belongsToRepository(dir, main, adapter.codexHome)) {
      report.error(`${name} 未登记到当前仓库，请执行 ${name} skills`);
      return;
    }
    report.info(`${name} 登记在主工作区 ${main}，按当前工作区校验技能内容，自动同步来源不变`);
  }
  const records = readManifest(dir).skills;
  const expected = repository.skills();
  for (const { name: skill, dir: source } of expected) {
    const target = path.join(dir, skill);
    const record = Object.hasOwn(records, skill) ? records[skill] : undefined;
    const state = managedState(target, record);
    if (state === "conflict") {
      report.warn(`${name} 的 ${skill} 为本地独立或已修改的技能，保留现有文件`);
      continue;
    }
    const fromMain = main && record && path.relative(main, record.source) === path.relative(repository.root, source);
    if (state !== "managed" || (!fromMain && path.relative(source, record.source))
        || !fs.existsSync(path.join(target, "SKILL.md")) || (name === "kiro" && record.mode !== "copy")
        || (record.mode === "copy" && treeHash(source) !== record.sha256)
        || (fromMain && record.mode === "link" && treeHash(source) !== treeHash(target))) {
      report.error(`${name} 的 ${skill} 缺失、来源有变化或副本过期，请执行 ${name} skills`);
    }
  }
  for (const skill of Object.keys(records)) {
    if (!expected.some((item) => item.name === skill)) report.warn(`${name} 仍登记已下架的 ${skill}，请核对本机副本`);
  }
  report.info(`${name} 已检查 ${expected.length} 个共享技能，目录 ${dir}`);
}

function checkUserConfig(adapter, client, report) {
  const { label, extension } = CLIENTS[client];
  const changes = adapter.planUserConfig(report, { unverified: report.error });
  const drift = changes.filter(({ expected, content }) => expected !== content);
  if (drift.length) {
    report.error(`${label} 用户配置待同步，执行 ${client} skills 处理 ${drift.map((c) => path.basename(c.file)).join(", ")}`);
  }
  const names = changes.filter((item) => item.content !== null && item.expected === item.content
    && path.dirname(item.file) === path.join(adapter.userDir, "agents"))
    .map(({ file }) => path.basename(file, extension));
  report.info(`${label} 托管角色 ${names.length} 个（${names.join(", ")}）`);
}

function checkSpecKit(adapter, client, report) {
  const spec = specKitInstructions(adapter.repository.root, client);
  const override = path.join(adapter.userDir, "AGENTS.override.md");
  if (client === "codex" && fs.statSync(override, { throwIfNoEntry: false })?.isFile()) {
    const body = fs.readFileSync(override, "utf8").replace(/\r\n/g, "\n").trim();
    for (const rule of USER_RULES) {
      const source = path.join(adapter.repository.root, rule.source);
      if (body && fs.existsSync(source) && !body.includes(fs.readFileSync(source, "utf8").replace(/\r\n/g, "\n").trim())) {
        report.warn(`${override} 优先于用户 AGENTS.md，请核对该文件是否包含${rule.label}`);
      }
    }
    if (body && spec && !body.includes(spec.body.replace(/\r\n/g, "\n").trim())) {
      report.warn(`${override} 优先于用户 AGENTS.md，请核对该文件是否包含 Spec Kit 约定`);
    }
  }
  if (!spec) return;
  const { missing, custom } = specKitStatus(adapter.skillsDirectory(), client);
  const cliFound = available("specify");
  if (missing.length || custom.length || !cliFound) {
    if (missing.length) report.error(`${client} Spec Kit 缺少 ${missing.join(", ")}`);
    if (custom.length) report.warn(`请检查 ${client} 已有 Spec Kit 文件 ${custom.join(", ")}`);
    if (!cliFound) report.error("PATH 中未找到 specify");
    report.info(specKitHelp(client));
  } else report.info(`${client} Spec Kit 九个技能和 specify 命令均已找到`);
}

function checkMcp(adapter, name, report) {
  const { repository } = adapter;
  const file = adapter.userMcpFile();
  // 自检同时核对本机正在使用的配置和下一次同步计划，允许 mcp 命令单独修复旧托管区。
  if (name === "codex" && fs.existsSync(file)) {
    validateCodexServers(parseServers(fs.readFileSync(file, "utf8"), file), file);
  }
  const missing = repository.missingMcpLayers();
  if (missing.length === 2) {
    if (name !== "codex" && fs.existsSync(file)) planJsonMcp(file, {});
    report.warn(`${name} 未配置仓库 MCP，需要时执行 mcp init 并填写 settings.json`);
    return;
  }
  const servers = repository.mcp().mcpServers;
  const plan = name === "codex" ? planTomlMcp(file, servers, { preserveMissing: missing.length > 0 })
    : planJsonMcp(file, servers);
  if (missing.length) report.info(`${name} 仅使用已配置的层，缺少 ${missing.join(", ")} 的 settings.json`);
  if (plan.skipped.length) report.warn(`${name} 使用手写的同名 MCP 配置: ${plan.skipped.join(", ")}`);
  if (plan.changed) report.warn(`${name} 用户级 MCP 与仓库有差异，核对后执行 ${name} mcp`);
  for (const [alias, server] of Object.entries(servers)) {
    if (server.command && !plan.skipped.includes(alias) && !available(server.command)) {
      report.warn(`${name} 的 ${alias} 可执行文件未找到，请检查安装位置或 PATH`);
    }
  }
  report.info(`${name} 仓库声明的 MCP: ${Object.keys(servers).sort().join(", ") || "无"}（未连接）`);
}

function checkProject(adapter, name, project, report) {
  const { changes } = adapter.planProject(project);
  if (changes.some(({ expected, content }) => content !== expected)) {
    report.error(`${name} 项目规则缺失或已过期，请执行 ${name} install "${project}"`);
  }
  if (name === "codex") {
    const { bytes, parents, limit, issues } = checkProjectDocuments(project, adapter.codexHome, changes[0].expected ?? "");
    report.info(`项目 AGENTS.md 为 ${bytes} 字节，上级 ${parents} 字节，限额 ${limit} 字节`);
    for (const issue of issues) report.error(issue);
  }
}

function doctor({ adapters, repositoryRoot, agent, project, output = console }) {
  const clients = Object.keys(adapters);
  const selected = agent && agent !== "all" ? [agent] : clients.filter((name) =>
    agent === "all" || statIfPresent(path.join(adapters[name].skillsDirectory(), MANIFEST)));
  if (!selected.length) selected.push(...clients);
  let errors = 0, warnings = 0;
  const report = {
    info(message) { output.log("[INFO] " + message); },
    warn(message) { warnings++; output.warn("[WARN] " + message); },
    error(message) { errors++; output.error("[ERROR] " + message); },
  };
  const check = (callback) => {
    try { callback(); } catch (error) { report.error(error.message); }
  };
  report.info(`Node ${process.version}，仓库 ${repositoryRoot}`);
  if (!available("git")) report.warn("PATH 中未找到 git，Git Hook 与本地排除规则不可用");
  else if (fs.existsSync(path.join(repositoryRoot, ".git"))) {
    check(() => {
      const { installed, conflict } = gitHooksStatus(repositoryRoot);
      if (!installed) report.warn(conflict || "当前仓库未启用 .githooks，需要自动同步时执行 hooks install");
    });
  }
  for (const name of selected) {
    if (!Object.hasOwn(adapters, name)) throw new Error(`不支持的 Agent: ${name}`);
    const adapter = adapters[name];
    if (name === selected[0]) check(() => checkWorkflowSkills(adapter.repository, report));
    check(() => checkSkills(adapter, name, report));
    check(() => checkUserConfig(adapter, name, report));
    check(() => checkSpecKit(adapter, name, report));
    if (name === "claude") check(() => {
      const current = readSettings(adapter.userSettingsFile());
      if (!isDeepStrictEqual(current, mergeUserSettings(current, adapter.repository.claudeUserSettings()))) {
        report.warn("Claude 用户设置待同步，请执行 claude skills");
      }
    });
    check(() => checkMcp(adapter, name, report));
    if (project) check(() => checkProject(adapter, name, project, report));
  }
  if (project) {
    check(() => checkArtifactIgnores(project, report));
    const issue = checkSqlGuard(path.resolve(project, "sql-guard.json"));
    if (issue) report.warn(`${issue}。按项目约定暂停使用 SQL MCP。`);
    else report.info("项目 SQL 白名单结构有效，数据库授权需独立核对");
  }
  output.log(`检查完成，${errors} 个错误，${warnings} 个提示。未写入配置或执行 SQL。`);
  return { errors, warnings };
}

module.exports = { available, doctor };
