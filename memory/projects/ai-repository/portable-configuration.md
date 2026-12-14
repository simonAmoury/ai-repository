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
  - path: src/core/codex-documents.js
    symbol: checkProjectDocuments
  - path: src/core/doctor.js
    symbol: doctor
  - path: personal/skills/deploy-to-vercel/resources/deploy-common.sh
    symbol: stage_project
---

## 核心业务逻辑

三个客户端保留各自的 skills、install 和 mcp 入口。Codex 用户安装包含六个独立角色、Spec Kit 约定和缺失的九个官方技能。CLI 仅在隔离目录生成技能，保留同名自建内容。手写项目规则在通用规则之前，详细 Java 与工具示例由 engineering-conventions 按主题加载。

## 核心代码设计

共享技能通过清单记录来源与副本摘要。Claude、Codex 优先链接，Kiro 使用实体副本。按目标卷的大小写规则匹配技能名。每个客户端先准备全部变更，清单写入失败时连同角色、用户约定、设置和技能一起回退。旧无摘要副本先保留备份。复制版 managing-memory 可从清单反查原仓库。角色按源文件及目标 TOML 共同校验，即使源目录消失，也仅下架摘要未变化且完整托管的文件。摘要缺失且内容无法确认时保留并报告。

注册时保护当前生效的 Git Hook。提交、切换、合并时按仓库归属和变更名称同步技能、角色、用户约定或 Claude 设置，跳过有未提交内容的项。已建立的技能链接仍会反映工作区内容。doctor 复用同步计划做只读对比。项目入口、生成的 Hook、白名单与 Git 排除一起更新，任一步写入失败时回退，实际权限依赖服务端。两个 Vercel 入口共用打包和预览轮询逻辑，各自保留服务地址。

## 踩过的坑 / 反复纠错点

用户目录存在不等于本仓库已接入。即使是已托管的链接，也需要确认指向未变。上级文档占用字节额度，同级空的 AGENTS.override.md 也会遮挡 AGENTS.md。显式不信任项目时保留原始信任设置。部署打包时，两份忽略文件内的反选规则可能相互覆盖，需要独立计算，并核对仓库本地排除和上级目录的 Git 规则。预览 4xx、5xx 超时都应作为失败处理。

## 交叉验证提示

运行 `node --test tests` 并在干净副本重复三端安装。Node.js 18 在省略测试目录时也可能扫描本地 Python 环境里的第三方脚本。安装 Specify 和 Codex CLI 后运行 `node --test scripts/verify-codex.js`，在临时用户目录对照 `doctor codex <项目>` 和 `codex debug prompt-input`。打包测试使用本地模拟响应。真实配置、数据库操作、网络发布与测试隔离。
