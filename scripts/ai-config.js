#!/usr/bin/env node
"use strict";

const os = require("os");
const path = require("path");
const { dispatchInvocation, parseInvocation } = require("../src/core/cli-runner");
const { RepositoryConfig } = require("../src/core/repository-config");
const { ClaudeAdapter } = require("../src/adapters/claude-adapter");
const { CodexAdapter } = require("../src/adapters/codex-adapter");
const { KiroAdapter } = require("../src/adapters/kiro-adapter");

function usage() {
  console.log(`AI 配置手动接入脚本

用法:
  node scripts/ai-config.js doctor [codex|claude|kiro|all] [项目目录]
  node scripts/ai-config.js all skills
  node scripts/ai-config.js all install [项目目录]
  node scripts/ai-config.js all mcp
  node scripts/ai-config.js mcp init
  node scripts/ai-config.js claude skills
  node scripts/ai-config.js claude mcp
  node scripts/ai-config.js claude install [项目目录]
  node scripts/ai-config.js codex skills
  node scripts/ai-config.js codex mcp
  node scripts/ai-config.js codex install [项目目录]
  node scripts/ai-config.js kiro skills
  node scripts/ai-config.js kiro mcp
  node scripts/ai-config.js kiro install [项目目录]
  node scripts/ai-config.js hooks install
  node scripts/ai-config.js memory init
  node scripts/ai-config.js memory status

说明:
  - doctor 只读检查已登记的客户端、角色、MCP 和可选项目规则，不建立数据库连接
  - skills 分发主 Agent 协作与长期记忆规则、共享技能、专业角色和 Spec Kit，Claude 同时合并用户设置
  - all 对已支持的所有客户端逐个执行，任一端失败返回非零。MCP 由单独的 mcp 命令同步
  - mcp init 仅初始化缺失的 settings.json，模板不能直接同步
  - mcp 将 MCP 写入用户级配置（Claude ~/.claude.json、Codex ~/.codex/config.toml、Kiro ~/.kiro/settings/mcp.json），只覆盖仓库声明的同名 Server
  - install 不再生成项目级 MCP；只更新脚本托管区，不覆盖项目手写规则和已有安全配置
  - hooks install 为当前 ai-repository 注册 Git Hooks，按变更范围同步已接入的用户级配置
  - memory init 在 ai-repository/memory 下创建记忆库骨架（幂等，不覆盖已有内容）
  - memory status 打印记忆库根目录与统计，供 Agent 定位记忆库位置
`);
}

function main(argv) {
  const { agentName, action, args } = parseInvocation(argv);
  const defaultDoctor = agentName?.toLowerCase() === "doctor" && argv.length === 3;
  if (!defaultDoctor && (!agentName || ["help", "-h", "--help"].includes(agentName) || ["help", "-h", "--help"].includes(action))) {
    usage();
    return;
  }

  const repositoryRoot = path.resolve(__dirname, "..");
  const repository = new RepositoryConfig(repositoryRoot);
  const homeDir = process.env.AI_CONFIG_HOME || os.homedir();
  const profiles = process.env.AI_CONFIG_HOME ? {} : process.env;
  const adapters = {
    claude: new ClaudeAdapter({ repository, homeDir, configDir: profiles.CLAUDE_CONFIG_DIR }),
    codex: new CodexAdapter({ repository, homeDir, codexHome: profiles.CODEX_HOME }),
    kiro: new KiroAdapter({ repository, homeDir, configDir: profiles.KIRO_HOME }),
  };

  const result = dispatchInvocation({ agentName, action, args, adapters, repositoryRoot });
  if (result?.errors) process.exitCode = 1;
}

if (require.main === module) {
  try {
    main(process.argv);
  } catch (error) {
    console.error(`[ERROR] ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { main };
