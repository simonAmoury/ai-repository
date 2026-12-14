---
id: ai-repository/portable-configuration
scope: project
project: ai-repository
feature: portable-configuration
updated: 2026-12-14
tags: [codex, skills, git-hooks, spec-kit, doctor, migration]
code_anchors:
  - path: src/core/skill-installer.js
    symbol: installSkills
  - path: src/core/codex-user-config.js
    symbol: planCodexUserConfig
  - path: src/core/spec-kit.js
    symbol: restoreSpecKit
  - path: src/core/git-hooks.js
    symbol: syncChangedFiles
  - path: src/core/inline-rules.js
    symbol: projectRulesContent
  - path: src/core/doctor.js
    symbol: doctor
  - path: personal/skills/deploy-to-vercel/resources/deploy-common.sh
    symbol: stage_project
---

## 核心业务逻辑

三个客户端保留各自的 skills、install 和 mcp 入口。Codex 用户安装包含六个独立角色、Spec Kit 约定和缺失的九个官方技能。CLI 仅在隔离目录生成技能，保留同名自建内容。手写项目规则在通用规则之前，详细 Java 与工具示例由 engineering-conventions 按主题加载。

## 核心代码设计

共享技能通过清单记录来源与副本摘要。Claude、Codex 优先链接，Kiro 使用实体副本。同步先准备新内容，提交清单失败时回退。旧无摘要副本先保留备份。复制版 managing-memory 可从清单反查原仓库。角色按源文件及目标 TOML 共同校验，仅下架未修改且完整托管的文件。

Git Hook 按目录与仓库归属分别同步技能、角色、用户约定或 Claude 设置。doctor 复用同步计划做只读对比。项目接入检查 SQL 白名单并排除本机审计文件，实际权限依赖服务端。两个 Vercel 入口共用打包和预览轮询逻辑，各自保留服务地址。

## 踩过的坑 / 反复纠错点

用户目录存在不等于本仓库已接入。即使是已托管的链接，也需要确认指向未变。默认项目规则过长会挤掉手写内容。部署打包时，两份忽略文件内的反选规则可能相互覆盖，需要独立计算。预览 4xx、5xx 超时都应作为失败处理。

## 交叉验证提示

运行 `node --test tests` 并在干净副本重复三端安装。Node.js 18 在省略测试目录时也可能扫描本地 Python 环境里的第三方脚本。复核 `doctor codex <项目>`、`codex debug prompt-input` 的项目首尾标记与技能发现情况。打包测试使用本地模拟响应。真实配置、数据库操作、网络发布与测试隔离。
