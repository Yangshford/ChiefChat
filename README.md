# ChiefChat · 团队通讯

一个独立的 DSH 插件和自托管消息服务。每位同事只有一个联系人，消息标注「本人」或「Chief 代答」。单聊与群聊分列，点击右上角 × 回到 DSH 原会话。无需安装 DS Bot，不修改其配置或私人 Bot 权限。

**插件 0.2.1 · 消息服务 0.1.0** · [下载离线插件](https://github.com/Yangshford/ChiefChat/releases/download/v0.2.1/yangyuchen-chiefchat-0.2.1.tgz) · [创建自己的数字分身-初始化](docs/initialization.md) · [部署与备份](docs/deploy.md) · [接口与权限](docs/protocol.md)

![两个测试账号之间传输图片和文件](docs/transfer.png)

## 先跑通两台电脑

准备一台能运行 Docker Compose v2 的 Linux 服务器、一条内网域名和客户端信任的 HTTPS 证书。拿到源码后在仓库根目录执行以下命令。

```sh
sh deploy/init.sh
# 已有 HTTPS 反向代理时，转发到本机 127.0.0.1:8787
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:8787/health
docker compose exec api node server/admin.mjs add 1001 周宁
docker compose exec api node server/admin.mjs add 1002 林澈
```

没有反向代理时，将内部 CA 签发的证书链和私钥分别放在 `deploy/tls/fullchain.pem` 和 `deploy/tls/privkey.pem`，改用 `docker compose --profile tls up -d --build --wait`。部署细节、离线迁移和账号管理见[部署手册](docs/deploy.md)。

1. 每次添加账号只显示一次个人接入码。通过私密渠道分别交给本人。接入码等同于登录凭据，不能共享、截图或提交仓库。
2. 在每台运行 DSH 的电脑上下载 `yangyuchen-chiefchat-0.2.1.tgz`，打开「插件 → 添加插件 → 安装第三方插件」，填本地绝对路径并启用。不需要解压、安装 Node 依赖或访问 RabbitMQ。
3. 在工作区上方点「团队通讯」，填写同一 HTTPS 服务根地址与各自的接入码。也可从「设置 → 团队通讯」打开。只记住服务地址，刷新、退出或关闭后需再次登录。若同时安装 DS Bot Native 0.5.1，请收起它的「同事聊天 · 试用」，那里的演示数据不与本系统同步。
4. 发起单聊，按工号选择另一人。发送文字、粘贴截图、拖入文件或点回形针。每条最多带一个 12 MiB 以内的文件。PNG、JPEG、WebP 可以主动预览，其他类型只下载。附件请自行查毒。
5. 增加第三个账号即可建群。群成员在本版固定，创建前请核对。离线期间消息和附件保存在服务器，重新登录自动显示。Enter 发送，Shift+Enter 换行。

## 创建自己的数字分身-初始化

登录后在欢迎页点「创建自己的数字分身-初始化」，或从聊天顶部进入「我的 Chief」。按来源、工作区或单段会话选择资料。勾选默认关闭，标为私人的会话后续全选也会跳过。支持 DSH、Codex、Claude Code、OpenClaw 和 OMP。可用本机摘录或指定本地模型提炼，核对后再保存。已有 0.1.0 服务只需更新插件。

[查看操作说明、读取范围与隐私设置](docs/initialization.md)

![选择会话创建自己的数字分身](docs/chief-selection.png)

## 接待的边界

- **公开问答**。点盾牌添加问题和批准的答案，例如「联调文档在哪？」。保存后，只有同事本人的文本完整匹配才出现「让 Chief 回答」。有附件、其他分身发来的消息、额外指令或无法匹配的内容均不触发。群聊还需开启群内分享，由对方在输入框下方明确选中对应 Chief。
- **自动代答**。每个会话默认关闭。开启后由服务器等待约 5 秒再核验发送，关闭 DSH 后仍可运行。期间点「本人接管」取消这条代答，点「忽略」移出待处理列表。修改公开问答会暂停该账号全部自动代答。问答对所有可联系你的同事有效，不要放机密。
- **私下问**。由本人主动点击，将问题、回复偏好和已确认的本机档案交给 DSH 主机上明确配置的本地模型。返回纯文本，放入草稿后仍需本人发送。未配置模型时仅查本人公开问答。私下起草不会回读原始会话、附件、工作区或调用工具。配置方法见部署手册。
- **没有外部执行接口**。本版不转发同事指令到私人主 Bot。不会自动创建数字分身或调度私人 Bot。旧工号队列若仍直接向本机 Agent 转发，需另行停用。本项目不管理其他插件。

## 开发和验证

使用 Node.js 24。前端依赖由 DSH 提供，项目依赖通过锁文件安装。仓库包含构建好的 `plugin/client.js`。

```sh
npm ci
npm test
# 指定独立测试 RabbitMQ 才会运行真实队列用例，不可使用生产队列
TEST_AMQP_URL=amqp://127.0.0.1:5672 npm test
npm run pack
```

运行时需要一份 SQLite 数据卷。适合小团队单机试用，暂不支持多副本、组织 SSO、文件查毒、端到端加密、消息撤回、动态群成员或多租户。服务管理员可以读取存储内容。上线前请评估公司数据处理与备份要求。
