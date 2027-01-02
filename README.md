# Werewolf · 狼人杀

一个可以在浏览器里直接玩的多人狼人杀。开一个服务，大家用房间码聚到一起，就能开局。

![房间界面](screenshot/room.jpg)

## 玩家怎么玩

1. 打开服务地址，注册一个账号（需要填邮箱并收一次验证码）
2. 进入大厅，创建房间或输入房间码加入
3. 房主选人数和角色配置，开始游戏
4. 夜晚按身份行动，白天发言、投票放逐

常见的角色都有：狼人、狼王、预言家、女巫、猎人、守卫、白痴等，具体看房主怎么配。

| 首页 | 大厅 |
| --- | --- |
| ![首页](screenshot/home.jpg) | ![大厅](screenshot/lobby.jpg) |

## 自己搭一个

需要有 Node.js（推荐 22.5 或以上），装好之后三条命令：

```bash
npm install --omit=dev
node wolf.js
```

然后用浏览器打开 `http://localhost:8080`。

第一次启动会在终端打印管理员账号和初始密码，记下来，登录后改掉。

想在别的端口跑：

```bash
PORT=8300 node wolf.js
```

服务启动后，终端里会显示一个控制台，可以看房间、日志、数据库，处理玩家反馈和申诉。

## 配置

| 文件 | 说明 |
| --- | --- |
| `admin.ini` | 管理员账号和密码，首次启动自动生成 |
| `run.ini` | 端口、对局默认人数等运行参数 |
| `mail.ini` | 邮箱验证码的发信配置 |
| `data/domian.txt` | 你的站点域名，用来拼发件地址和分享链接 |

### 邮箱验证码

不配置发信也能跑：验证码会写进 `data/mail-outbox.log`，方便自己本机测试。

要让别人真正收到邮件，在 `mail.ini` 里填一个发信渠道：

```ini
mail_api_key=re_xxxxxxxx
smtp_host=smtp.example.com
smtp_port=465
smtp_secure=true
smtp_user=account@example.com
smtp_pass=授权码
```

验证码是 6 位数字，30 分钟内有效，同一用途每 2 分钟最多发一次。

### 放在服务器上

如果前面挂了 Nginx 之类的反向代理，启动时加上 `TRUST_PROXY=1`，服务才能拿到玩家真实 IP：

```bash
TRUST_PROXY=1 node wolf.js
```

反向代理要同时转发 HTTP 和 WebSocket。

### 数据库

不用装数据库软件。账号、对局记录、金币称号都存在 `data/` 下的单个文件里，启动时自动创建。

- 默认用 Node.js 自带的数据库模块，零安装
- 想用原生驱动就执行 `npm install sqlite3`，服务会自动改用它
- 启动日志里打印的「数据库驱动」一行就是当前用的哪个

## 手机能跑吗

能。Termux 装好 Node.js 后同样 `npm install --omit=dev && node wolf.js` 即可，不需要编译环境。

## 关于数据

- 账号、对局记录、金币和称号都存在 `data/` 下
- 登录时会记录 IP 和设备信息，只用来识别异常登录
- 玩家提交反馈时会附带当前对局日志副本，放在 `buglog/`，用于定位问题
- 删除账号会先打标记再分步清理，中途失败下次启动会接着清完

## 想改代码

```
wolf.js            启动器
server/core.js     接口、房间流程、实时通信
server/content.js  商店、称号、角色配置、机器人台词（改内容先看这里）
server/db.js       数据表与读写
server/captcha.js  滑块验证
server/pages.js    页面与状态页
server/mailer.js   验证码邮件
server/tui.js      终端控制台
public/            前端页面、样式、脚本（app.css 顶部的调色板变量改主题色）
data/              数据库与运行数据
log/               对局日志
buglog/            玩家反馈上传的日志
```

多数定制需求只要改 `server/content.js` 里的数据，或者改 `public/app.css` 的配色变量，不用动流程代码。
信件的样式在 `server/mail-template.html`，想单独定制就复制成 `data/emali.txt`，可用占位符 `{{code}}` `{{scene}}` `{{domain}}` `{{from}}`。

## 许可

MIT
