# 狼人杀 

## 一、项目概述

### 1. 项目简介

`wolf.js` 是一套可以自己部署的轻量狼人杀服务。服务端只有一个入口 `wolf.js`，部署页的路由也合并在这里，下载入口直接跳转到 GitHub 仓库；页面骨架、样式和前端脚本放在 `public/`

- 支持 4 到 8 人房间，包含狼人、好人、投票、夜晚行动和主持人流程；
- 支持账号注册、登录、头像、个性签名、排行榜、好友、私聊和近 10 场战绩；
- 支持房主邀请好友、拒绝玩家加入，以及房间内文字聊天和语音聊天；
- 支持 DeepSeek 机器人，由房主决定是否开启，也可以随时关闭；
- 背景音乐、按键音效、白天和夜晚主题都在前端本地加载；
- 不依赖外部数据库服务，账号和对局数据保存在本地 SQLite 文件中

### 2. 页面展示

以下为实际运行截图：

#### 大厅

![大厅截图](assets/screenshots/lobby.png)

#### 房间

![房间截图](assets/screenshots/room.png)

#### 玩家名片

![玩家名片截图](assets/screenshots/card.png)

#### 管理界面

![管理界面截图](assets/screenshots/admin.png)

### 3. 文件目录说明

| 文件或目录 | 用途 |
| --- | --- |
| `wolf.js` | 服务端入口，负责 Express、Socket.IO 和游戏逻辑 |
| `public/index.html` | 页面骨架 |
| `public/app.css` | 页面样式 |
| `public/app.js` | 前端脚本 |
| `package.json` | Node 依赖配置 |
| `audio/` | 背景音乐和按键音效 |
| `assets/` | GitHub 图标和截图 |
| `pictures/avatars/` | 玩家头像文件，首次上传时自动创建 |
| `notice.txt` | 游戏内更新公告，唯一公告来源 |
| `admin.ini` | 管理员首次运行标记，不保存密码 |
| `old/` | 历史版本源码 |
| `source/wolf-source.zip` | 当前版本的完整源码包 |

### 4. 首次运行生成的文件

首次启动会自动创建以下文件，不需要手动新建：

| 文件或目录 | 用途 |
| --- | --- |
| `admin.ini` | 管理员首次运行标记，密码只保存在 `data/accounts.db` |
| `data/accounts.db` | 账号、战绩和历史对局记录 |
| `data/avatars.db` | 头像索引，只记文件名，图片本体在 `pictures/avatars/` |
| `data/social.db` | 好友关系和私聊记录 |
| `data/chat.db` | 房间聊天记录 |
| `pictures/avatars/` | 头像图片文件 |
| `wolf.log` | 服务端运行日志 |

### 5. 运行环境

| 项目 | 要求 |
| --- | --- |
| Node.js | 18 或更新版本，推荐 Node 20/22 LTS |
| 操作系统 | Termux、Linux、macOS、Windows |
| 默认端口 | `8080` |
| 数据库 | 本地 SQLite，不需要额外安装数据库服务 |

---

## 二、本地部署

### 1. 安装环境

Termux 安装 Node 和解压工具：

```bash
pkg update
pkg install nodejs unzip
```

Windows 安装 Node.js LTS 后，在 PowerShell 里确认：

```powershell
node -v
npm -v
```

### 2. 解压

Linux 或 Termux：

```bash
mkdir -p ~/wolf
unzip -o ~/wolf/wolf.zip -d ~/wolf （以实际路径为准，下同）
cd ~/wolf
```

Windows PowerShell：

```powershell
Expand-Archive -Path .\wolf.zip -DestinationPath .\wolf -Force
cd .\wolf
```

确认目录里至少有：

```text
wolf.js
public/index.html
public/app.css
public/app.js
package.json
```

`audio/`、`assets/` 也建议一起保留，否则没有声音和 GitHub 图标

### 3. 安装依赖

```bash
npm install
```

`bcrypt` 和 `sqlite3` 带原生二进制，Termux、Linux、Windows 之间不能直接复制 `node_modules`，每个系统都要重新安装

### 4. 启动

Linux、Termux 和 Windows 命令相同：

```bash
node wolf.js
```

默认端口是 `8080`。浏览器打开：

```text
http://127.0.0.1:8080
```

手机和电脑在同一个 Wi-Fi 时，用电脑的局域网 IP 访问，例如：

```text
http://192.168.1.10:8080
```

Windows 第一次启动如果弹出防火墙提示，允许 Node 访问局域网。

只替换 `wolf.js` 不够，`public/` 里的页面资源必须一起保留，否则打开页面会缺样式和按钮

### 5. 管理员

- 账号：`admin`
- 首次启动默认密码：`admin`
- 密码以哈希形式保存在 `data/accounts.db`，`admin.ini` 只记录首次运行标记，不保存明文密码

登录后在顶栏「管理」里可以改管理员密码，改完立即生效，重启不会被覆盖。

如果忘记密码，把根目录 `admin.ini` 里的 `firstrun` 改成 `true`，重启会把密码重置为默认 `admin`，登录后再改；重置后该文件会自动改回 `false`

---

## 三、更新方式

整包解压最省事。至少覆盖 `wolf.js`、`public/`、`audio/` 和 `notice.txt`，再重启 Node。

`source/wolf-source.zip` 是当前版本的完整源码，解压后可以直接运行；GitHub 仓库里也是同一份代码。

服务端逻辑全在 `wolf.js`，页面样式和脚本从 `public/` 读入内存，改完必须重启进程才会生效

## 四、历史版本

归档源码都在 `old/` 目录，`/old/:文件名` 可以直接下载；界面上的下载入口统一跳转到 GitHub 仓库，不再提供目录列表页

## 五、安全说明

- 首次登录后尽快修改默认管理员密码；
- 公网部署建议加 HTTPS 和反向代理访问控制；

- 服务端默认只接受同源连接，需要跨域时用环境变量 `WOLF_ORIGIN` 指定；
- 已内置请求限流、输入长度裁剪和安全响应头，堆栈信息只写日志不回显到页面。

## 六、本版改动

版本 202612060410，主要改动如下：

| 方向 | 改动 |
| --- | --- |
| 文件结构 | 部署页的路由合并进 `wolf.js`，去掉 `server/` 目录，只需维护一个入口；下载入口直接跳转 GitHub |
| 数据库 | 四个 SQLite 库开启 WAL 与 `busy_timeout`，语句预编译缓存复用；聊天和战绩写入合并成批量事务，补齐好友、私信、聊天记录的查询索引，连接启用 mmap 与 20MB 页缓存 |
| 安全 | 补安全响应头与 CSP、`/api` 分级限流、输入长度裁剪、恒定时间比较密钥、统一错误处理，页面不再回显堆栈 |
| 界面 | 按钮、卡片、列表、文字统一为灰黑、灰、浅灰、白，去掉重复的主题变量；背景的天空、云、日月、雪山、松林保留原有配色，不参与灰阶化 |
| 管理员 | 密码改为只存于数据库，`admin.ini` 不再保存明文密码，游戏内改密重启后不会被覆盖 |
| 头像 | 图片改存 `pictures/avatars/` 文件，数据库只记文件名；上传校验真实图片格式与大小 |
| 头像 | 默认头像换成灰阶渐变底加线框人形，首字母头像同步统一，夜间模式自动反相 |
| 文案 | 名片和房间列表里的圆点间隔符改成中文括号；房主标记由五角星改为粗体；默认头像统一成 `assets/avatar-default.svg` 一个文件 |
| 代码 | 去掉源码里的注释和多余终端提示 |
| 狼人视角 | 狼队友不再在顶部单独提示，改为在玩家所在行整行标红并用白色文字注明「狼人」 |

## 七、反向代理与 HTTPS

服务本身只监听 HTTP，域名和证书交给前面的 Nginx 或 Cloudflare Tunnel。用 Nginx 时：

```nginx
server {
    listen 443 ssl http2;
    server_name wolf.example.com;

    ssl_certificate     /etc/letsencrypt/live/wolf.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/wolf.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

走代理后所有请求的来源都会变成 `127.0.0.1`，限流会误伤，启动时加环境变量让服务读取真实 IP：

```bash
TRUST_PROXY=1 node wolf.js
```

只用 Cloudflare Tunnel 时不需要开这个变量，隧道会自己带上 `CF-Connecting-IP`，但限流仍按隧道出口计算，建议把登录限流放宽或改成按账号限制。

`pictures/`、`data/`、`admin.ini`、`wolf.log`、`.wolf_token_key` 都是运行数据，上传 GitHub 时要加进 `.gitignore`
