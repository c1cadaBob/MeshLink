#!/bin/sh
set -eu

mkdir -p /app/www/out /data/frpp-v02 /tmp/meshlink-dev

if [ ! -f /app/www/out/index.html ]; then
    printf '%s\n' '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>MeshLink API</title><p>开发前端运行在 Vite，请访问宿主机的 9890 端口（或 DEV_WEB_PORT 配置的端口）。此端口仅提供后端 API。</p></html>' > /app/www/out/index.html
fi

exec air -c /app/.air.toml
