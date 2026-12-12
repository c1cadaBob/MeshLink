# 当前服务器的生产部署

项目从当前源码构建为 `meshlink:local`，使用根目录的 `compose.yaml` 启动 Master。Go 程序内嵌已构建的 React 静态资源，不需要单独启动 Vite。容器以非 root 用户运行。

## 访问与配置

- 控制台：`http://212.189.107.185/`
- 节点 API：`http://212.189.107.185`
- 节点 RPC：`ws://212.189.107.185/api/v2/wsgrpc`
- 生产环境文件：项目根目录 `.env.production`，权限 `0600`。
- 初始管理员凭据：`/etc/meshlink/admin-credentials.json`，权限 `0600`。

控制台已按连接方式整理入口：`/connections` 为连接向导，`/frp` 为 FRP 配置向导，`/wireguard` 为虚拟组网，`/access` 为网页终端及临时隧道。操作说明见 [前端连接向导](frontend-connection-guide.md)。本次更新已通过 348 项测试、Lint、四种语言检查、生产构建，以及真实浏览器的桌面、手机、浅色和深色检查。上线后已验证登录、静态资源、WebSocket、FRPS/FRPC 运行状态与公网 `10022` SSH 转发。

主机 Caddy 监听 TCP 80，将 HTTP 和 WebSocket 请求转发到 `127.0.0.1:9881`。容器的 `9881` 和 `9882` 均只发布到本机。外部节点使用上述 WebSocket RPC 地址接入。

`AGENT_API_URL` 和 `AGENT_RPC_URL` 指定控制台展示的外部节点接入地址；`MASTER_API_PORT=9881` 和 `MASTER_RPC_PORT=9882` 保持为容器内实际监听端口。开发配置 `.env` 和 `compose.dev.yaml` 独立保留。

## 日常管理

在 `/opt/Projects/MeshLink` 执行：

```bash
# 查看容器及健康状态
docker compose ps

# 查看最近日志，持续跟踪新增输出
docker compose logs --tail=100 -f master

# 重启
docker compose restart master

# 修改 .env.production 后应用环境变量
docker compose up -d --wait

# 源码更新后重新构建并部署
docker compose build
docker compose up -d --wait

# 停止服务并保留数据库
docker compose down

# 查看初始管理员登录信息
sudo cat /etc/meshlink/admin-credentials.json
```

容器配置了 `unless-stopped` 自动重启策略、HTTP 健康检查和日志轮转（每个文件 10 MiB，保留 3 个文件）。Docker 服务已配置为随系统启动。

2026-12-10 部署验证已通过：TypeScript 检查、前端生产构建、Go 后端编译、管理员登录与身份确认、概览 API、外部节点地址、首页与 SPA 路由、引用的前端资源与 favicon、公网 IP 上的 WebSocket 升级握手。强制重建容器后再次通过上述运行验证，原管理员与数据库均保留；核心库和统计库的 SQLite 完整性检查均通过。此验证未接入实际业务节点。

## 节点连接被拒绝的排查

此部署通过 TCP 80 提供节点 WebSocket 通道。旧版控制台在 HTTP 页面中可能忽略服务端公布的 `AGENT_RPC_URL`，仍生成 `grpc://212.189.107.185:9882`；该端口仅绑定本机，远端节点会报 `connect: connection refused`。

已修复控制台的默认协议选择，使其使用服务端公布的 WebSocket 地址，同时保留用户主动选择的协议和地址。刷新控制台后重新复制命令；若浏览器的「连接设置」保存了自定义 gRPC 地址，清空该覆盖值，或在节点「接入与凭据」中选择 WebSocket。

已经下载的客户端无需重复下载。保留原节点 ID 和密钥，使用以下连接参数：

```bash
./frp-panel-linux-amd64 agent \
  --id '<控制台中的节点 ID>' \
  --secret '<控制台中的节点密钥>' \
  --api-url 'http://212.189.107.185' \
  --rpc-url 'ws://212.189.107.185/api/v2/wsgrpc'
```

WebSocket 地址不使用 `--tls-rpc` 或 `--tls-insecure-skip-verify`。本机已用独立临时节点通过公网 WebSocket 地址建立认证控制会话并成功执行节点 ping，随后删除了测试节点及其凭据。

## 本机 FRPS 网关与首个 SSH 客户端

当前主机已作为「本机公网节点」接入控制台，绑定「本机 FRPS」网关。节点程序由主机 systemd 服务 `frpp-agent-v02` 管理，配置文件为 `/etc/frpp-v02/agent.env`（0600），二进制文件为 `/usr/local/bin/frp-panel`。服务已启用开机启动，退出后每 5 秒重启；控制连接中断时程序会自行重连。

| 项目 | 配置 |
| --- | --- |
| 网关隧道入口 | `tcp://212.189.107.185:7000` |
| 隧道认证 | 随机 token 和平台身份认证 |
| 隧道 TLS | 强制启用 |
| 允许的 TCP/UDP 服务端口 | `10000–29999` |
| 客户端节点 | 现有 `frpc` 节点 |
| 连接器 | `frpc → 本机 FRPS` |
| SSH 服务 | 公网 `212.189.107.185:10022` → 客户端 `127.0.0.1:22` |

客户端执行安装脚本并成功连接后，FRPC 会自动领取上述配置并开启 SSH 转发。首次连接前 `10022` 不监听；客户端断开后也不能通过该端口登录。目标机器需已运行 SSH 服务，登录账号和 SSH 密钥/密码沿用目标机器的设置。

通用 Linux amd64 安装器位于 `scripts/install-agent.sh`，公开下载地址为 `http://212.189.107.185/downloads/install-agent.sh`。安装器不含凭据，接收节点 ID 与 secret 后下载当前服务器构建的二进制，校验 SHA-256，安装为 systemd 服务。它会保留已有节点配置中的其他选项，并拒绝覆盖另一节点的身份。

包含现有 `frpc` 节点凭据的完整命令已保存到 `/etc/meshlink/install-frpc.sh`（0600），该文件不通过 HTTP 提供。资源 ID 保存在 `/etc/meshlink/gateway-deployment.json`（0600）。

客户端连接后，从另一台机器登录：

```bash
ssh -p 10022 testdev@212.189.107.185
```

主机和客户端均可用以下命令查看节点状态与日志：

```bash
sudo systemctl status frpp-agent-v02 --no-pager
sudo journalctl -u frpp-agent-v02 -n 50 --no-pager
sudo journalctl -u frpp-agent-v02 -f
```

验证已实际完成：在本机执行完整的下载、校验、安装和服务启动流程；通过独立临时节点连接公网控制通道和 TCP 7000，验证 FRPC 认证与实际 TCP 流量转发后清理测试资源。客户端的最终 SSH 登录需在目标机器执行安装脚本后验证。

下载目录 `/usr/share/meshlink-downloads` 由 Caddy 的 `/downloads/*` 路由提供，只包含通用安装器、公开二进制及校验文件。后续更新构建时，应同步该目录的二进制、校验文件和安装器内的 SHA-256；主机网关使用独立的 systemd 程序，需要同步更新并重启。

## 数据持久化

数据库保存在 Docker 命名卷 `meshlink_master-data`：

- `/data/frpp-v02/master.db`：核心数据库。
- `/data/frpp-v02/master-log.db`：日志统计数据库。
- `/data/frpp-v02/logs`：历史日志目录。

`docker compose down` 和容器重建会保留数据。`docker compose down -v` 会删除数据库卷，不要用于日常停止或更新。备份时同时保存数据卷与 `.env.production`，后者包含会话与凭据所用的全局密钥。对 SQLite 做文件级备份前，先执行 `docker compose stop master`，复制完整数据目录后再启动服务。

## Caddy 和域名

部署配置模板位于 `docker/Caddyfile.production`；主机实际加载 `/etc/caddy/Caddyfile`。部署前的原配置备份为 `/etc/caddy/Caddyfile.before-meshlink`。

如需使用域名，将 DNS 指向本机公网 IP，放行 TCP 80/443，把 Caddy 站点地址 `:80` 改为实际域名。Caddy 会自动申请和续期 HTTPS 证书。随后在 `.env.production` 更新：

```dotenv
MASTER_API_HOST=panel.example.com
MASTER_RPC_HOST=panel.example.com
MASTER_API_SCHEME=https
AGENT_API_URL=https://panel.example.com
AGENT_RPC_URL=wss://panel.example.com/api/v2/wsgrpc
APP_COOKIE_SECURE=true
```

最后执行：

```bash
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
docker compose up -d --wait
```

## 在另一台服务器复用

复制项目后，将 `.env.production.example` 复制为 `.env.production`，生成独立随机密钥并填写该服务器的访问地址，执行 `chmod 600 .env.production`，然后 `docker compose up -d --build --wait`。按 `docker/Caddyfile.production` 配置主机 Caddy，在本机访问后端注册首个管理员，再开放外部访问。`APP_ENABLE_REGISTER=false` 允许创建首个管理员，随后关闭公开注册。
