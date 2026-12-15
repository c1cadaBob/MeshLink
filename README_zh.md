# MeshLink v0.2

MeshLink 基于 [frp-panel](https://github.com/vaalacat/frp-panel) 修改，沿用项目现有的 [GNU AGPL v3 许可证](./LICENSE)。截至 2026-12-13 的修改包括控制台界面重设计、地理拓扑、配置向导、WireGuard 手机接入与 Git 敏感信息保护。保留上游声明及内置 frp 服务端的许可证。

在一个 Web 控制台里管理 frp 内网穿透、WireGuard 设备组网和节点上的 JavaScript Worker 函数。

[文档](https://vaala.cat/frp-panel/) | [快速开始](https://vaala.cat/frp-panel/v2/getting-started/quickstart) | [MeshLink Blog 开发记录](https://vaala.cat/posts/frp-panel-doc/) | [截图/视频展示](https://vaala.cat/frp-panel/screenshots) | QQ 群：830620423

> [WireGuard 多跳智能组网功能开发笔记](https://vaala.cat/posts/frp-panel-with-wireguard/) 点开有好玩的 Demo 哦！

[中文首页](./README.md) | [English](./README_en.md)

<div align="center">
<a href="https://trendshift.io/repositories/7147" target="_blank"><img src="https://trendshift.io/api/badge/repositories/7147" alt="VaalaCat%2Ffrp-panel | Trendshift" style="width: 250px; height: 55px;" width="250" height="55"/></a>
</div>


## 核心能力

- **frp 内网穿透**。把内网网站或 TCP／UDP 服务通过隧道发布到公网，在控制台配置和查看隧道状态。
- **WireGuard 设备组网**。把不同网络里的设备连进同一个加密网络，按需配置多跳中继和子网路由。
- **边缘 Worker 函数**。在指定节点运行 JavaScript 函数，按需通过 frp 网关发布为服务。
- **统一节点程序**。各台被管理的设备运行 `frp-panel agent`，通过控制台接入并按需启用功能。

## 新手配置路径

1. 在「连接向导 → FRP 配置向导」选择用途：网站 / NAS、SSH、其他 TCP 或 UDP 服务。私有访问仍使用高级表单，需要配套访问者。
2. 添加服务所在设备：为设备命名，在「接入与凭据」选择目标系统和架构，将安装命令复制到那台设备的终端执行，等待页面显示在线。Windows 使用管理员 PowerShell；Linux / macOS 使用有 sudo 权限的账户。
3. 准备公网入口：已有网关可直接选用；自行搭建时，在有公网 IP 的服务器安装 Agent，再在新手向导填入口名称、服务器设备及公网 IP / 域名。连接端口默认 7000。
4. 创建服务：依次选择设备和入口，填写本地地址、本地端口、对外端口，核对后创建。系统会自动安排连接器和生成配置。
5. 查看详情中的实际运行状态，并从另一台设备测试访问。网关安全组与系统防火墙需要放行 TCP 7000（或自定义连接端口），以及服务对外端口对应的 TCP / UDP。

本地地址 `127.0.0.1` 指 Agent 所在环境本身。Agent 在 Docker 中运行时，它指容器，需要改填容器可以访问的服务地址。服务必须已经安装并正常运行；配置保存成功不代表公网已连通。

如果只需要网页终端或设备管理，可以先使用「远程访问」，无需先创建 FRP 网关。虚拟组网从「虚拟网络」创建网络开始，按向导配置接入节点，再选择「手机扫码接入」「电脑导入接入」或「添加 Agent 设备」。手机成员创建后直接显示 WireGuard 二维码，也可下载 `.conf` 在同一部手机导入。详细步骤见 [手机扫码接入指南](docs/v2/guides/wireguard-clients.md)。

高级配置保留原文编辑、协议、认证、隧道等选项。切换编辑方式会沿用现有草稿；不支持的配置需要在高级模式继续编辑。


## 架构概览

- **Master** 是控制面和配置中心，提供 Web 控制台与 HTTP API（默认 `9881`），通过 gRPC（默认 `9882`）向节点下发配置并接收状态。
- **Agent** 是运行在每台被管理设备上的统一节点程序，可按需运行网关（FRPS）、连接器（FRPC）、WireGuard 和 Worker。

## 容器热更新开发

二次开发可使用 [Docker Compose 开发环境](docs/development-containers.md)：Go 后端由 Air 自动重编译重启，Vite 前端支持热更新，SQLite 数据和依赖缓存使用独立持久卷。

## 社区与赞助

本项目完全开源，欢迎 Star、Issues、PR。
若 MeshLink 为您带来价值，欢迎赞助作者：

-  邮箱：me@vaala.cat

[NodeSupport](https://github.com/NodeSeekDev/NodeSupport) / [DartNode](https://dartnode.com) / [林枫云](https://www.dkdun.cn) 赞助了该项目

<div align="left">
  <a href="https://yxvm.com/">
    <img src="https://github.com/user-attachments/assets/0bd7087a-7994-4caf-a465-a428af19c5aa" width="300" />
  </a>
</div>
<div align="left">
  <a href="https://dartnode.com">
    <img src="docs/public/sponsors/dartnode.png" width="300" />
  </a>
</div>
<div align="left">
  <a href="https://www.dkdun.cn">
    <img src="https://www.dkdun.cn/themes/web/www/upload/local68c2dbb2ab148.png" width="300" />
  </a>
</div>

## 项目状态

[![Star History](https://api.star-history.com/svg?repos=vaalacat/frp-panel&type=Date)](https://www.star-history.com/#vaalacat/frp-panel&Date)

---

已有 v1 部署可参阅[从 v1 升级与数据库迁移](https://vaala.cat/frp-panel/v2/getting-started/migration)，也可以查阅[旧版 v1 文档](https://vaala.cat/frp-panel/quick-start)。
