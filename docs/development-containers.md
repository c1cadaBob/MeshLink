# 容器热更新开发环境

本配置专用于二次开发，不替代生产环境的 `Dockerfile` 和 `Dockerfile.standalone`。仅需宿主机安装 Docker Engine 和 Docker Compose，无需安装 Go、Node.js 或 pnpm。

## 首次启动

在项目根目录执行：

```sh
cp .env.dev.example .env
mkdir -p www/out www/node_modules
```

将 `.env` 中的 `APP_GLOBAL_SECRET` 替换成随机密钥，例如通过 `openssl rand -hex 32` 生成。已有 `.env` 时不要覆盖，保留原密钥并按需补充示例中的配置。

```sh
docker compose -f compose.dev.yaml up -d --build
docker compose -f compose.dev.yaml logs -f
```

首次启动需要下载工具链和依赖并编译 Go 后端，可能耗时数分钟。前端在后端健康检查通过后启动。

若网络无法访问默认 Go 模块代理，可在 `.env` 中设置 `GOPROXY=https://goproxy.cn,https://proxy.golang.org,direct`，然后重新构建。该配置同时用于 Air 安装和后端依赖下载，不会关闭 Go 的依赖校验。

- 开发页面：`http://127.0.0.1:9890`，前端 `/api` 请求及 WebSocket 自动代理到后端。
- 后端 API：`http://127.0.0.1:9881`，此端口不提供完整前端页面。
- 节点 gRPC：`127.0.0.1:9882`。

首次打开页面后注册自己的管理员账户。项目允许第一个用户注册；之后默认关闭开放注册。不预设账户或密码。

默认端口仅绑定宿主机回环地址，避免未初始化的控制台暴露在公网。远程开发建议使用 SSH 隧道：

```sh
ssh -L 9890:127.0.0.1:9890 user@your-server
```

随后在本机访问 `http://127.0.0.1:9890`。确实需要局域网访问时，可将 `.env` 中的 `DEV_WEB_BIND_IP` 改为 `0.0.0.0`，并通过防火墙限制可信来源。Vite 开发服务器不要直接暴露到公网。

外部 Agent 接入时，将 `MASTER_API_HOST`、`MASTER_RPC_HOST` 设置成 Agent 能访问到的宿主机地址，并按需调整 API/RPC 的绑定地址、防火墙和映射端口。通过 Vite 代理的 WebSocket 地址可使用 `ws://宿主机:9890/api/v2/wsgrpc`；正式公网接入应使用带 TLS 的反向代理。

## 热更新和依赖

- 修改 `www/src`、`www/public`：Vite 自动更新浏览器，通常无需手动刷新。
- 修改后端 `.go`、`go.mod`、`go.sum`：Air 自动重编译并重启 Master。编译失败会记录到后端日志，修复并保存后会再次构建。测试文件和前端目录不触发后端重编译。
- 后端重启期间已有 WebSocket/gRPC 连接可能短暂断开；Go 热更新是自动重编译重启，不是无中断替换。
- 修改前端 `package.json` 或锁文件：运行 `docker compose -f compose.dev.yaml restart frontend`，会重新执行锁文件安装。
- 修改 `.env`：运行 `docker compose -f compose.dev.yaml up -d --force-recreate`。
- 修改 `Dockerfile.dev` 或工具链版本：运行 `docker compose -f compose.dev.yaml up -d --build`。

源码以只读 bind mount 挂载，直接使用宿主机编辑器开发。Go 缓存、pnpm store、`node_modules`、前端构建产物和开发用嵌入占位页均放在 Docker 命名卷内，不会在源码目录生成 root 所有的依赖目录。Go 要求嵌入 `www/out`，后端会在独立卷生成占位页，无需先构建生产前端；前端的 `pnpm build` 输出使用另一个独立卷，不会替换这个占位页。

首次启动前的 `mkdir` 只创建空挂载点，需由宿主机当前用户执行。不要省略：源码挂载为只读时，Docker 无法在其中自动创建缺失的嵌套卷挂载点。

日常只需在宿主机修改源码。需要通过容器更新锁文件、执行 `go mod tidy` 或生成源码时，可仅为一次性工具容器覆盖成可写挂载，例如：

```sh
docker compose -f compose.dev.yaml run --rm --no-deps -v "$PWD:/app:rw" backend go mod tidy
docker compose -f compose.dev.yaml run --rm --no-deps -v "$PWD:/app:rw" frontend pnpm install --lockfile-only
```

这些命令在项目根目录执行，会实际修改宿主机文件。工具容器默认以 root 运行，新生成源码时请检查文件所有权；日常服务仍保持只读挂载。安装或移除前端依赖时也可将第二条命令替换成对应的 `pnpm add` 或 `pnpm remove` 命令，完成后重启前端。

## 常用命令

```sh
docker compose -f compose.dev.yaml ps
docker compose -f compose.dev.yaml logs -f backend frontend
docker compose -f compose.dev.yaml exec backend sh
docker compose -f compose.dev.yaml exec frontend sh
docker compose -f compose.dev.yaml exec backend go test ./conf ./utils/...
docker compose -f compose.dev.yaml exec frontend pnpm test
docker compose -f compose.dev.yaml down
```

前端构建和检查也可以在容器中运行：

```sh
docker compose -f compose.dev.yaml exec frontend pnpm build
docker compose -f compose.dev.yaml exec frontend pnpm typecheck
docker compose -f compose.dev.yaml exec frontend pnpm lint
docker compose -f compose.dev.yaml exec frontend pnpm check:i18n
```

当前配置仅运行 Master 和 Web 开发服务器，不启动 Agent，也不授予 `privileged` 或宿主机网络权限。FRP、WireGuard、Worker 的端到端联调需要另行接入 Agent；TUN、网络管理和 workerd 等权限或依赖应按实际功能单独配置。

## 数据持久化与备份

SQLite 数据库和历史日志保存在 `backend-data` 命名卷，普通重启、重新构建或 `down` 均不会删除数据。默认 Compose 项目名为 `meshlink-dev`。

一致性备份时先停止后端，再复制数据，最后重新启动：

```sh
docker compose -f compose.dev.yaml stop backend
docker compose -f compose.dev.yaml cp backend:/data/frpp-v02 ./meshlink-data-backup
docker compose -f compose.dev.yaml start backend
```

**不要运行 `docker compose -f compose.dev.yaml down -v`，除非确认要删除开发数据库、日志和所有依赖缓存。** `.env` 包含密钥，不应提交到版本控制；备份数据库时也需要妥善保存对应密钥。
