# 离线 TOML 解析器

[smol-toml 1.9.1](https://github.com/squirrelchat/smol-toml) 用于角色和用户级 MCP 的解析、类型保留与生成结果校验。仓库保存 [npm 发布包](https://registry.npmjs.org/smol-toml/-/smol-toml-1.9.1.tgz) 中原样的 `package/dist/index.cjs`，以便新机器直接执行 Node 命令。BSD-3-Clause 许可证及版权声明保留在源文件顶部。

- 发布包的 npm integrity 为 `sha512-j7WyPdf0CJoutMzMoPLF/bVXHtKZIT9Rb4eGeEbWw8X2t5oirjPgpL+OpaENZrILYaXqYwnVH+qgUwVbl+pUJQ==`。
- [smol-toml-1.9.1.cjs](smol-toml-1.9.1.cjs) 的 SHA-256 为 `f9029370259e9a43a2f3e64fa1d39e72f3598188380ace83a0abb8261fa33555`。

升级时在独立临时目录运行 `npm pack smol-toml@<版本> --ignore-scripts`，核对发布包完整性、许可证与 Node.js 兼容性。提取原始 CJS 文件，更新文件名、引用和摘要，执行 `node --test tests`。
