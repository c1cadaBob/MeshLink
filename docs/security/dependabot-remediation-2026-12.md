# 依赖漏洞审查与修复记录

审查日期：2026-12-13。仓库所有者报告了 220 条 Dependabot 漏洞告警。本次审查调用 GitHub 告警 API 时返回 401，因此无法将远端告警记录与本地依赖图逐条对应。

升级前，本地审计在 `www` 中发现 53 个存在漏洞的依赖包实例，在 `docs` 中发现 25 个。Go 的 `govulncheck` 输出了 1,760 条源码扫描记录，其中包含重复调用路径；按 OSV 漏洞编号和受影响模块归并后，共计 75 项不同的 Go 漏洞发现。

受影响的 pnpm 依赖尽量在现有版本范围内升级。通过工作区的版本覆盖配置，将间接依赖 `dompurify`、`linkify-it`、`lodash-es`、Vite 和 esbuild 升级到已修复版本。修复后，两个工作区的 pnpm 审计均报告 0 条告警。

Go 依赖已升级到修复版本。FRP 锁定为 v0.70.1，修复相关 FRP 漏洞，并从当前依赖图中移除了 `github.com/pion/dtls/v2`。本地 `internal/frpserver` 分支保留自定义的监听器清理逻辑，代理与 HTTP 路由实现则来自升级后的模块。最终 `govulncheck -scan=module` 扫描报告为 0 项发现。

已完成的验证包括：前端单元测试（362 项通过）、ESLint、国际化检查（4 种语言、1,510 个翻译键）、前端生产构建、VitePress 文档构建、定向 Go 回归测试，以及按包串行执行的 Go 测试。Go 测试跳过了需要 WireGuard 内核能力的用例和以下 4 个网络集成测试：`TestWorkerAgentTwoAgentLifecycle`、`TestServicePublishingAgentEndToEnd`、`TestWireGuardAgentEndToEnd`、`TestUpdatePeer_DoesNotReplaceSiblingOnSameAgent`。通过直接关闭底层 HTTP 监听器修复启动竞态后，监听器回滚回归测试 `TestWireGuardStartFailureClosesWSServerAndClearsTransports` 已通过。

以上结果仅覆盖 pnpm audit 和 govulncheck 扫描到的依赖元数据与源码路径。由于无法取得远端告警记录，不能据此确认 GitHub 上 220 条告警逐条关闭的数量。
