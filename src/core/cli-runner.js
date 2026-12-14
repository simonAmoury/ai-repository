"use strict";

const { doctor } = require("./doctor");
const { initMcp } = require("./mcp-config");
const { changedSkillFiles, installGitHooks, syncChangedFiles } = require("./git-hooks");
const { ensureScaffold, status: memoryStatus } = require("./memory-store");

function parseInvocation(argv) {
  const [, , agentName, action = "help", ...args] = argv;
  return { agentName, action, args };
}

function dispatchHooks({ action, args, adapters, repositoryRoot, output }) {
  if (action === "install") {
    const result = installGitHooks(repositoryRoot);
    output.log(result.alreadyInstalled ? "Git Hooks 已安装，无需重复配置" : "Git Hooks 安装完成: core.hooksPath=.githooks");
    return;
  }
  if (action === "sync-skills") {
    const changed = changedSkillFiles(repositoryRoot, args[0], args[1]);
    return syncChangedFiles(repositoryRoot, changed, adapters, output);
  }
  throw new Error(`不支持的 Hook 操作: ${action}`);
}

function dispatchMemory({ action, repositoryRoot, output }) {
  if (action === "init") {
    const result = ensureScaffold(repositoryRoot);
    output.log(`记忆库根目录: ${result.root}`);
    output.log(result.created.length ? `已创建: ${result.created.join(", ")}` : "记忆库骨架已存在，无需创建");
    return;
  }
  if (action === "status") {
    const result = memoryStatus(repositoryRoot);
    output.log(`记忆库根目录: ${result.root}`);
    if (!result.exists) {
      output.log("记忆库尚未初始化，请先执行: node scripts/ai-config.js memory init");
      return;
    }
    output.log(`全局教训条目: ${result.lessons}`);
    if (!result.projects.length) {
      output.log("项目记忆: 暂无");
    } else {
      output.log("项目记忆:");
      for (const entry of result.projects) {
        output.log(`  - ${entry.project}: ${entry.memories.length ? entry.memories.join(", ") : "（空）"}`);
      }
    }
    return;
  }
  throw new Error(`不支持的 Memory 操作: ${action}`);
}

function dispatchAgent({ agentName, normalizedAgent, action, args, adapters }) {
  const adapter = adapters[normalizedAgent];
  if (!Object.hasOwn(adapters, normalizedAgent)) throw new Error(`不支持的 Agent: ${agentName}（仅支持 claude、codex、kiro、all）`);
  if (action === "skills") adapter.installSkills();
  else if (action === "install") return adapter.installProject(args[0] || process.cwd());
  else if (action === "mcp") adapter.syncUserMcp();
  else throw new Error(`不支持的操作: ${action}`);
}

function dispatchInvocation({ agentName, action, args, adapters, repositoryRoot, output = console }) {
  const normalizedAgent = agentName.toLowerCase();
  if (normalizedAgent === "doctor" || action === "doctor") {
    const agent = normalizedAgent === "doctor" ? (action === "help" ? null : action.toLowerCase()) : normalizedAgent;
    if (args.length > 1) throw new Error("用法: doctor [codex|claude|kiro|all] [项目目录]");
    return doctor({ adapters, repositoryRoot, agent, project: args[0], output });
  }
  if (normalizedAgent === "mcp" && action === "init") {
    return initMcp(repositoryRoot, adapters.codex.homeDir, output);
  }
  if (normalizedAgent === "hooks") {
    dispatchHooks({ action, args, adapters, repositoryRoot, output });
    return;
  }
  if (normalizedAgent === "memory") {
    dispatchMemory({ action, repositoryRoot, output });
    return;
  }
  if (normalizedAgent === "all") {
    if (!["skills", "install", "mcp"].includes(action)) throw new Error(`不支持的操作: ${action}`);
    let errors = 0;
    for (const name of Object.keys(adapters)) {
      try {
        const result = dispatchAgent({ agentName: name, normalizedAgent: name, action, args, adapters });
        if (result?.errors) errors += result.errors;
      } catch (error) {
        output.error(`[ERROR] ${name} ${action} 失败，${error.message}`);
        errors++;
      }
    }
    return { errors };
  }
  return dispatchAgent({ agentName, normalizedAgent, action, args, adapters });
}

module.exports = { dispatchInvocation, parseInvocation };
