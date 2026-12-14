# 公司规范

公司级 AI 配置，优先级高于 `personal/`。

## 目录结构

```
company/
├── mcp/
│   └── settings.template.json   # codegraph、mysql、mysql_qianyi 初始化模板
├── rules/
│   ├── steering/                # 公司级规则（Markdown，通用）
│   │   └── code-author.md
│   └── hooks/
│       └── sql-guard.template.json
└── skills/                      # 公司级 Skills（全局安装，同名优先于 personal）
    └── write-online-sop/        # 上线 SOP 编写规范 + 模板
```

## 使用原则

- 公司规范优先级高于个人规范
- 由团队负责人维护
- 个人可在 `personal/` 叠加个人偏好
- 真实凭据版本 `settings.json` 已由 Git 忽略，仓库只存脱敏模板
- 使用 `node scripts/ai-config.js mcp init` 初始化缺失的本机配置。两个数据库连接各自核对授权、库名与启动命令，操作步骤见 [仓库说明](../README.md)。
