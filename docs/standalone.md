# ChiefChat 单插件开发版

当前团队日常使用请安装 [DS Bot Native 0.5.7](https://github.com/Yangshford/DS-Bot-Native/releases/tag/v0.5.7)。本分支用于验证将来的单包升级路径。

本地 Bots 和群聊直接使用当前 DSH 配置的 bot 数据目录，不要求登录团队服务。团队通讯在同一个侧栏中，仍须使用服务器地址和接入码。两个功能共享插件安装包，分身档案保持独立。未将本地 Bot 记忆、会话或工具权限开放给同事。历史资料只通过本人选择的初始化流程使用，公开代答仍以本人批准的问答为限。

## 团队看板

在左侧 Bots 上方打开「ChiefChat 看板」。仪表盘、定时任务、用量和设置与 Native 共用。点击成员卡的模型或权限可打开详情。用量只统计本地 Bot 和群聊。

「团队通讯」独立展示连接状态、同事单聊和群聊、未读数。连接后可进入会话、接待设置和数字分身初始化。打开看板不会发送消息或上传本地会话。

![隔离测试环境中的 4 个本地 Bot 和 1 个群聊](team-dashboard.png)

## 试用与退回

1. 先在测试环境中验证。退出 DSH，备份当前 DSH_HOME 下的 bot 和 chiefchat 目录。备份含敏感数据，请仅保存在本机。
2. 在同一 DSH 配置中停用 Native，保留数据并重启。若已使用旧 ChiefChat，请先停用旧插件。两版使用相同的插件名。不同时启用两个 Bot 引擎。
3. 从插件管理安装单个 ChiefChat 开发版 tgz，启用后打开本地 Chief。需要同事通讯时，另在「团队通讯」登录。公司服务器按原部署手册配置一次。
4. 要退回时，先停用开发版并重启，再启用 Native。若要恢复测试前备份，请另行保存试用期间产生的内容。不要用旧备份直接覆盖新记录。

## 开发构建

在 Linux 上用 Node.js 24、npm 和 GNU tar。先运行 npm ci，再运行以下命令，参数为 Native 0.5.8 离线包。版本、源码提交和 SHA-256 固定在 standalone/native.json。先在 [Native 看板源码](https://github.com/Yangshford/DS-Bot-Native/tree/d9e98e62ef47ae0d3e312f443186cc66b61502af) 根目录执行 `node scripts/pack-dsh-offline.mjs dist`，使用 Node 24.22.3、npm 11.9.0 和 pnpm 11.29.1。只有构建者需要该输入，试用者只装 dist 里的一个 ChiefChat 包。

```sh
npm run pack:standalone -- /path/to/yangyuchen-ds-bot-native-0.5.8.tgz
```

原 npm run pack 继续生成团队通讯插件 0.2.4，供原有部署使用。开发包不覆盖原有发布渠道。

## 已验证范围

- 在 WSL Ubuntu 的 DSH NEXT 2.0.29-next 桌面端和官方 DSH Web 0.3.0-rc.3 中，通过插件管理器只安装 ChiefChat 开发包。不登录团队服务即可打开本地 Chief，查看工作区图片、切换会话和重试缺图。
- 在 DSH Web 中先使用 Native 0.5.7 生成一段带图片的测试会话。停用 Native 后启用开发包，确认 Chief 标识不变，之前的图片仍能加载。再用本地服务上的两个测试账号收发消息并切回原 Chief。测试未使用公司数据。
- 尚未验证企业环境、大规模历史数据迁移、定时任务跨版本恢复或两个引擎同时启用。此开发包不用于生产部署。公开问答保持原有限制，不会把同事的请求转交给拥有本机工具权限的 Bot。

![单插件切换本地 Chief 和同事会话，使用模拟账号与本机消息服务](standalone.png)
