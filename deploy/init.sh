#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
if test -e .env; then
  echo '.env 已存在，已保留原设置。'
  exit 0
fi
key=$(openssl rand -hex 32)
set -C
printf 'MQ_PASSWORD=%s\nAPI_PORT=8787\nQUOTA_MIB=2048\nDSH_ORIGINS=\n' "$key" >.env
echo '已创建 .env，请勿提交。使用内置 HTTPS 时请将公司签发的证书放入 deploy/tls。'
