# 部署、账号和数据维护

## 拓扑

```text
DSH / Agents Anywhere 渲染窗口 ── HTTPS 443 ── 反向代理 ── api:8787
        │                                                ├── SQLite 数据卷（含文件）
        └── 本人点击私下问 → DSH 主机回环模型               └── RabbitMQ 内部网络
```

每个团队一套服务。插件页面必须能访问服务地址，DSH 主机不需要安装 RabbitMQ。与同事已有容器没有兼容性假设。请使用独立的 RabbitMQ 实例或专用虚拟主机，不与原队列混用。消息以 SQLite 为准，队列负责唤醒长轮询。仅部署一个 API 实例。

## 两种 HTTPS 入口

1. 在目标机获取本仓库或版本附件中的源码。在项目目录执行 `sh deploy/init.sh`，生成权限为 600 的 `.env` 和随机队列密码。不要把它放进 Docker 镜像或 Git 仓库。重复运行会保留现有设置。首次部署后不要只改 .env 中的密码，已有 RabbitMQ 数据卷不会自动同步。
2. 已有公司反向代理时，运行 `docker compose up -d --build --wait`。把一个专用域名的根路径代理到 `http://127.0.0.1:8787`。代理须透传 Authorization、Origin、OPTIONS 和请求体，允许至少 13 MB 上传，读超时大于 25 秒。不要记录 Authorization 或表单正文。
3. 需要项目自带 HTTPS 时，用公司内网 CA 签发的域名证书，将完整证书链和私钥分别放在 `deploy/tls/fullchain.pem` 与 `deploy/tls/privkey.pem`。执行 `docker compose --profile tls up -d --build --wait`。更新证书后运行 `docker compose --profile tls restart https`。客户端需信任该证书链。不要关闭 TLS 校验。
4. 防火墙只需允许公司内部访问 443。API 映射到服务器回环地址，RabbitMQ 没有宿主端口。默认使用 8787，可在 .env 设置 API_PORT。QUOTA_MIB 默认为 2048，限制每位发送者的累计附件量。附件无自动过期策略，请设置磁盘告警。DSH_ORIGINS 留空时允许跨来源请求，但数据接口仍强制校验个人接入码。确认桌面端实际 Origin 后可按逗号设置许可名单，例如 `http://127.0.0.1:10000,https://dsh.example.com`。嵌入式客户端的来源可能不同。
5. 在服务器上检查 `docker compose ps` 和 `curl -fsS http://127.0.0.1:8787/health`。正常为 `{"ok":true,"queue":"ready"}`。retrying 表示后台重连，消息依然入库，但同步最多可能延迟一个长轮询周期。local 表示未配置队列，单进程内直接通知。
6. 在客户端使用浏览器访问 `https://你的域名/health` 检查 DNS 和证书。登录插件时只填根地址，不带 /health、账号、查询参数或密钥。

## 内网不能拉取镜像时

在能访问镜像仓库和 npm 且与内网服务器架构相同的构建机上，使用相同版本的源码执行以下操作。打包的是镜像，不含账号、消息、证书或队列密码。

```sh
sh deploy/init.sh
docker compose build api
docker compose --profile tls pull broker https
docker image save chiefchat-api:latest rabbitmq:4-alpine caddy:2-alpine | gzip > chiefchat-images.tar.gz
sha256sum chiefchat-images.tar.gz
```

将镜像包及同版本项目源码传入内网，验证哈希。内网服务器重新生成自己的 .env，放好 TLS 证书。

```sh
docker load -i chiefchat-images.tar.gz
sh deploy/init.sh
docker compose --profile tls up -d --no-build --pull never --wait
```

若使用现有反向代理，可去掉 `--profile tls`。生产团队宜把镜像锁定到内部仓库审定的摘要。本项目附带的离线服务包提供另一种方式，包含 npm 运行依赖，不含 Docker 镜像、Node.js 或 RabbitMQ 可执行文件。

## 账号

管理员在服务器执行以下命令。工号支持字母、数字、点、横线和下划线，保留前导零。

```sh
docker compose exec api node server/admin.mjs add 1001 周宁
docker compose exec api node server/admin.mjs add 1002 林澈
docker compose exec api node server/admin.mjs add 1003 沈岚
docker compose exec api node server/admin.mjs list
docker compose exec api node server/admin.mjs rotate 1001
docker compose exec api node server/admin.mjs disable 1003
```

新接入码随机产生，数据库只保留摘要。rotate 会重新启用该账号并撤销原码，disable 禁止登录。两者都会关闭此账号的自动代答。已发出的消息或已下载文件不会从其他同事处消失。接入码无自动过期时间，离职或泄漏时应立即撤销。请只在受信任的 DSH 环境安装，其他插件可能共享客户端进程。

## 可选的本机起草模型

在**运行 DSH 的主机**上安装受信任的本地纯文本推理服务，支持 `POST http://127.0.0.1:11434/v1/chat/completions`，返回非流式 `choices[0].message.content`。给启动 DSH 的进程配置以下环境变量并重启。桌面启动器未必继承终端环境变量。

```sh
export CHIEFCHAT_LOCAL_MODEL='替换成本机已安装的模型名称'
export CHIEFCHAT_LOCAL_PORT=11434
```

仅限 DSH 所有者使用。插件 0.2.2 支持[创建自己的数字分身-初始化](initialization.md)。选择本地模型生成档案时，插件按段发送筛选后的用户文本。「私下问 → 仅问本机」会发送问题、回复偏好和本人已保存的档案。以上内容均发给回环模型，不交给团队消息服务，不调用工具。模型服务需独立禁用执行能力和网络转发，不可将端口映射到有工具权限的 Agent。服务可能记录输入，请按公司要求配置。接待设置只保存公开问答，不提供把模型建议自动外发的开关。

## 备份与恢复

使用 SQLite 在线备份，复制文件时不要直接拷贝运行中的主库。备份包含所有消息、文件、账号摘要及公开问答，应加密并限制权限。

```sh
backup=$(docker compose exec -T api node backup.mjs)
docker compose cp "api:$backup" ./chief-backup.sqlite
```

备份会在数据卷中保留一份，请纳入磁盘容量管理。恢复时先保留原卷，在**新的空卷**上执行，避免旧 WAL 文件混入。使用相同版本服务、停掉客户端写入、核对新卷和备份路径后再切换流量。以下示例在独立项目中创建新的卷，不覆盖原项目。

```sh
docker compose -p chiefrestore run --rm --no-deps -T api node -e "process.stdin.pipe(require('fs').createWriteStream('/data/chief.sqlite',{flags:'wx'}))" < chief-backup.sqlite
```

恢复后的旧码和代答配置也会恢复。对离职人员、已轮换的账号和有自动代答的账号先执行 disable 或 rotate，再启用网关。切勿运行带 -v 的 down 命令清除业务卷。

## 本机快速验证

在源码目录执行 `npm ci`。若使用发行版的独立服务压缩包则无需 npm 安装。在有 Node.js 24 的机器上执行以下命令。

```sh
node server/admin.mjs add 1001 周宁
node server/admin.mjs add 1002 林澈
node server/main.mjs
```

插件填 `http://127.0.0.1:8787`。未提供 AMQP_URL 时由进程直接通知。服务默认只监听回环地址，DATA_DIR 默认 ./data。内网访问请使用前述 HTTPS 部署。
