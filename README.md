# Werewolf · 狼人杀

一个可直接在浏览器运行的多人实时狼人杀服务端，基于 Node.js、Express 与 Socket.IO。
数据库驱动自动选择：装了 `sqlite3` 原生模块就用它，没装则回退到 Node.js 自带的 `node:sqlite`，因此在手机 Termux、无编译环境或低配服务器上同样可以直接启动。

![房间界面](screenshot/room.jpg)

## 功能

- 多房间对局：创建房间、房间码加入、快速匹配，房主可设置人数与角色配置
- 完整流程：夜晚行动、白天发言、投票放逐，包含预言家、女巫、猎人、守卫、白痴、狼王等角色
- 实时通信：基于 Socket.IO 的聊天、私聊、系统消息与对局状态同步
- 账号体系：登录与注册统一入口，滑块验证、邮箱验证码、登录设备比对
- 管理后台：概览、安全与反馈、账号管理、运营内容、系统与数据分类页签，支持封禁、申诉、公告与版本检查
- 终端控制台：服务器在终端中以 TUI 呈现，可查看房间、日志、数据库，处理反馈与申诉
- 状态页：覆盖常见 HTTP 状态码，说明触发原因，并提供返回游戏与意见反馈入口

| 首页 | 大厅 |
| --- | --- |
| ![首页](screenshot/home.jpg) | ![大厅](screenshot/lobby.jpg) |

## 快速开始

推荐 Node.js **22.5 或以上**，此时无需安装任何数据库模块（自带 `node:sqlite`）。Node 18–22.4 需先执行 `npm install sqlite3` 使用原生驱动。

```bash
npm install --omit=dev
node wolf.js
```

默认监听 `8080`，可用环境变量指定端口：

```bash
PORT=8300 node wolf.js
```

首次启动会在终端输出管理员账号与初始密码，并生成 `admin.ini`、`run.ini` 等运行配置，请及时修改密码。
数据库文件位于 `data/`，首次运行自动创建。

## 配置

| 文件 | 作用 |
| --- | --- |
| `admin.ini` | 管理员账号与密码，首次启动自动生成 |
| `run.ini` | 端口、对局默认人数等运行参数 |
| `mail.ini` | 邮箱验证码发信配置 |
| `data/domian.txt` | 站点域名，用于拼装发件地址与分享链接 |

### 数据库驱动

服务端会自动选择驱动，不需要改代码：

- 默认使用 Node.js 自带的 `node:sqlite`（Node 22.5 以上内置，零安装零编译，Termux 可用）
- 如果项目里安装了 `npm install sqlite3`，会自动改用原生驱动，性能和报错信息都是 sqlite3 原生的

启动时终端会打印当前使用的驱动，例如 `数据库驱动：sqlite3（npm 原生模块）`。
数据库文件在 `data/` 下，是标准 SQLite 格式，可以直接用 `sqlite3 data/accounts.db` 查看。

安装原生驱动时如果终端出现 `install scripts blocked because they are not covered by allowScripts`，说明 npm 没有执行 sqlite3 的预编译脚本，二进制文件不会被下载，服务端会回退到 `node:sqlite`。按提示放行后重新编译即可：

```bash
npm install-scripts approve sqlite3
npm rebuild sqlite3
```

启动日志里出现下面这行，说明原生驱动没有生效，此时业务仍可正常运行：

```
[WARN] 检测到 sqlite3 目录但原生模块未能加载，已回退到 node:sqlite
```

部署在反向代理之后时，设置环境变量 `TRUST_PROXY=1`，服务端会读取 `X-Forwarded-For` 以获得真实客户端 IP。
反向代理需要同时转发 HTTP 与 WebSocket 流量。

## 邮箱验证码

未配置发信时，验证码会写入 `data/mail-outbox.log`，便于本机调试。
正式部署建议在 `mail.ini` 中配置 HTTPS 邮件接口或 SMTP 中继：

```ini
mail_api_key=re_xxxxxxxx
smtp_host=smtp.example.com
smtp_port=465
smtp_secure=true
smtp_user=account@example.com
smtp_pass=授权码
```

验证码为 6 位数字，30 分钟内有效，同一用途每 2 分钟最多发送一次。

邮件正文模板默认取 `server/mail-template.html`，可直接修改这个文件调整样式。
如果需要单独定制，把模板复制成 `data/emali.txt`，服务会优先使用它，可用的占位符有
`{{code}}`、`{{scene}}`、`{{domain}}`、`{{from}}`。其中 `{{scene}}` 是动作词，按用途分别传`注册`、`登录`、`重置密码`、`绑定邮箱`，标题因此显示为「注册验证码」「登录验证码」等，不会再出现重复的「验证」。
正文结构分三段，都用 `<img src="cid:...">` 而不是 CSS 背景图：
顶部是场景头图（`cid:wolf-hero@mail`，取自 `public/mail-hero.jpg`：星点、冷月、扁平云、三层山脊、松林剪影，
下缘渐隐到底色），中间是单栏卡片（小标、标题、有效期、验证码与复制按钮），
卡片下沿是山脊带（`cid:wolf-ridge@mail`，取自 `public/mail-ridge.png`）。
手机邮箱会丢弃背景图和事件属性，所以不用背景铺底、也不用脚本。
邮件里做不到“点一下就复制”，也就不放按钮：验证码整段可长按选中（`user-select:all`），
下方一行小字提示长按复制，点了不会跳站。
配色与夜间模式同一套：底色 `#0b0f14`、卡片 `#0e1a28`、页脚 `#0a1420`、强调 `#8fb6e2`。
图片被邮箱拦截时回退为同色深底，文字仍然可读。

## 目录结构

```
wolf.js            启动器，只负责拉起服务
server/core.js     服务装配：HTTP 接口、对局规则、实时通信
server/config.js   路径、数据库位置、赛季计算
server/db.js       数据库连接、建表、成就判定
server/content.js  商店、称号、角色配置、机器人台词（改内容先看这里）
server/logs.js     运行日志与对局日志
server/pages.js    页面模板与 HTTP 状态页
server/tui.js      终端控制台
server/mailer.js   验证码邮件发送
server/mail-template.html  验证码邮件正文模板
server/captcha.js  滑块验证
server/store.js    SQLite 封装
public/            前端页面、样式与交互脚本
vendor/            纯 JS bcrypt（bcryptjs 缺失时的兜底）
assets/ pictures/  角色牌、头像等静态资源
log/               对局日志，文件名形如 房间号_20261231193000.log
buglog/            玩家反馈时上传的日志副本
screenshot/        仓库展示截图
```

## 代码结构

服务端按职责拆成小文件，每个文件只做一件事，从入口往下读更容易理解：

| 文件 | 一句话职责 | 想改什么去这里 |
| --- | --- | --- |
| `server/content.js` | 纯数据与纯计算 | 商品价格、称号、各人数局角色配置、机器人台词 |
| `server/db.js` | 数据表与读写 | 新增字段、建表语句、成就判定 |
| `server/store.js` | 数据库驱动 | 有 npm `sqlite3` 就用它，没有则回退 Node 自带 `node:sqlite` |
| `server/config.js` | 路径与赛季 | 数据库位置、赛季起始时间 |
| `server/logs.js` | 日志 | 日志格式、对局日志文件名 |
| `server/core.js` | 装配与流程 | 接口、房间流程、Socket 事件，文件内有四节导航注释 |
| `public/app.js` | 前端交互 | 弹层、房间渲染、管理后台，文件顶部有分段索引 |
| `public/app.css` | 样式 | 主题色在「主调色板」变量块，其余用 `var()` 引用 |

新手阅读顺序：`content.js` → `db.js` → `core.js` 的「接口」一节 → 「对局规则」一节 → 「实时通信」一节 → `public/app.js`。
多数定制需求只需要改 `content.js` 的数据或 `app.css` 的调色板，不必改动流程代码。

## 数据与隐私

- 账号、对局记录、金币与称号保存在 `data/` 下的数据库文件中
- 登录时会记录 IP 与设备指纹，仅用于识别异常登录，可在账号设置中关闭验证码登录
- 玩家提交反馈时会上传当前对局日志副本到 `buglog/`，用于定位问题
- 对局结算在一次数据库事务内完成，并给每局写入唯一键，重复触发不会重复发放金币
- 删除账号时先写入删除标记，再分步清理各库数据；中途失败会在下次启动时继续清理

## 许可

MIT
