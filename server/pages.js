const fs = require('fs');
const path = require('path');
const express = require('express');

function createPages(deps) {
const SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)',
    'Cross-Origin-Opener-Policy': 'same-origin'
};

const CONTENT_SECURITY_POLICY = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: https:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'"
].join('; ');

const STATUS_INFO = {
    // 1xx 信息
    100: { title: '继续处理', desc: '服务器先回了这句，表示请求已经收到，还没到最终结果，一般只在调试里看到' },
    101: { title: '切换协议', desc: '这是协议升级的中间状态，浏览器和服务器正在改用新的通信方式，不需要你做什么' },
    102: { title: '处理中', desc: '批量操作还没跑完，服务器先回这句表示正在处理，稍等就好' },
    103: { title: '早期提示', desc: '正式内容之前的一点预告，多用于页面加载优化，不影响正常使用' },
    // 2xx 成功
    200: { title: '请求成功', desc: '请求成功返回，正常打开页面看到的就是这个结果' },
    201: { title: '已经创建', desc: '提交的内容已经建成一条新记录，常见于注册完成或房间创建之后' },
    202: { title: '已经受理', desc: '服务器收下了请求，但还在后台排队处理，结果稍后才生效' },
    203: { title: '非权威来源', desc: '返回的是缓存或中转节点上的副本，和源站内容可能有些出入' },
    204: { title: '没有内容', desc: '操作已经完成，但这次没有内容要显示，所以页面是空的' },
    205: { title: '请重置', desc: '这一步结束了，需要把当前表单或视图清空后重新填写' },
    206: { title: '部分内容', desc: '只取回了文件的一部分，剩下的会按范围继续下载' },
    207: { title: '多项结果', desc: '一次请求里打包了好几个结果，需要分开查看' },
    208: { title: '已经记录', desc: '同样的内容之前已经上报过，这里不再重复记录' },
    226: { title: '已经处理', desc: '服务器返回的是处理后的结果，不是原始数据' },
    // 3xx 重定向
    300: { title: '多种选择', desc: '这个地址能对应好几种结果，服务器要你先挑一个再继续' },
    301: { title: '永久重定向', desc: '页面换了永久地址，旧链接会被带到新位置，收藏夹要更新一下' },
    302: { title: '临时重定向', desc: '页面只是临时挪到别处，过段时间还会回到原来的地址' },
    303: { title: '查看其他地址', desc: '处理完成后结果放在另一个地址上，需要再跳一步才能看到' },
    304: { title: '没有变化', desc: '本地缓存还是最新的，服务器让你继续用缓存，不用重新下载' },
    305: { title: '需经代理访问', desc: '这个状态早就不用了，应该直接访问目标地址' },
    307: { title: '临时重定向（保持方法）', desc: '临时换了地址，但提交方式不变，重发请求会到新位置' },
    308: { title: '永久重定向（保持方法）', desc: '地址永久变更，提交方式同样保持不变' },
    // 4xx 客户端错误
    400: { title: '请求有误', desc: '请求的内容有缺漏或格式不对，服务器解析不了，按提示检查后重新提交' },
    401: { title: '需要登录', desc: '这次请求没带上有效的登录凭证，或者登录已经过期，重新登录就好' },
    402: { title: '需要付费', desc: '这个入口需要先完成付费或授权，当前账号还没有这项权限' },
    403: { title: '禁止访问', desc: '这个地址是服务端自己用的文件或受限入口，只允许服务器读取，浏览器直接打开会被拒绝' },
    404: { title: '页面不存在', desc: '这个地址在服务器上找不到对应页面，多半是链接输错、页面已被移除，或者收藏的旧地址失效了' },
    405: { title: '方式不被允许', desc: '同一个地址被用错了访问方式，比如该提交表单的地方直接打开，或者该打开的地方发了提交' },
    406: { title: '无法匹配', desc: '服务器没法按你要求的格式返回内容，换回普通浏览器访问就行' },
    407: { title: '需要验证', desc: '访问之前还要通过一层代理身份验证，当前请求没有带上凭证' },
    408: { title: '请求超时', desc: '请求发出去后等太久都没传完，服务器已经放弃这次连接' },
    409: { title: '状态冲突', desc: '这次操作和当前状态冲突了，比如同一条记录已被处理过，刷新之后再试' },
    410: { title: '内容已删除', desc: '这个页面被彻底移除，不会再恢复，回到大厅重新进入' },
    411: { title: '缺少长度', desc: '请求没有说明内容有多长，服务器无法决定怎么接收' },
    412: { title: '条件不符', desc: '请求带的前置条件不成立，为避免出错，操作被取消了' },
    413: { title: '内容过大', desc: '提交的内容超过了服务器允许的大小，压缩或精简之后再试' },
    414: { title: '地址过长', desc: '地址太长，服务器没法处理，从游戏内正常入口进入' },
    415: { title: '格式不支持', desc: '提交的内容类型不是服务器认识的，接口只接收 JSON 格式' },
    416: { title: '范围无效', desc: '请求要的那段内容超出了文件实际大小' },
    417: { title: '期望落空', desc: '请求里提出的期望服务器做不到' },
    418: { title: '我是茶壶', desc: '这个地址只是个彩蛋，没有实际功能' },
    421: { title: '请求被误导', desc: '请求被发到了不负责这个域名的服务上，换个入口重试' },
    422: { title: '内容无法处理', desc: '格式没问题，但内容本身不符合要求，按提示改一下再提交' },
    423: { title: '已被锁定', desc: '目标正在被锁定处理，暂时不能修改' },
    424: { title: '前一步失败', desc: '这次操作依赖的上一步没有成功，先完成前面那步' },
    425: { title: '时机太早', desc: '请求来得太早，服务器还没准备好接收' },
    426: { title: '需要升级', desc: '当前的协议版本太旧，升级浏览器或客户端之后再访问' },
    428: { title: '需要条件', desc: '这个操作必须先带上条件信息，服务器才肯执行' },
    429: { title: '请求过于频繁', desc: '短时间内请求过于密集，触发了频次限制，请稍后重试' },
    431: { title: '头部过大', desc: '请求头太长，服务器放不下，清理一下浏览器扩展或 Cookie' },
    451: { title: '因故不可用', desc: '这个内容因相关规定无法在当前地区提供' },
    // 5xx 服务端错误
    500: { title: '服务器异常', desc: '服务器处理这次请求时出了意外，日志里已经记下，稍后再试' },
    501: { title: '尚未实现', desc: '这个功能服务器还没有实现，当前版本不支持' },
    502: { title: '网关连接失败', desc: '外层服务连不上后端的游戏进程，通常是后端没启动或正在重启' },
    503: { title: '服务维护中', desc: '服务器正在维护，暂停对外服务，请按公告时间稍后重试' },
    504: { title: '网关响应超时', desc: '外层服务等后端响应超时，后端可能卡住了，稍后再试' },
    505: { title: '版本不支持', desc: '服务器不支持请求使用的协议版本' },
    506: { title: '协商失败', desc: '内容协商本身配置有问题，选不出合适的返回格式' },
    507: { title: '空间不足', desc: '服务器存储空间不足，这次写入没有完成' },
    508: { title: '循环过多', desc: '处理过程中出现了循环引用，请求被中止' },
    510: { title: '需要扩展', desc: '请求需要额外的协议扩展支持才能继续' },
    511: { title: '需要认证', desc: '需要先在网络层面完成认证才能访问' }
};

const STATUS_CLASS_NAME = {
    1: '信息响应',
    2: '成功响应',
    3: '重定向',
    4: '客户端错误',
    5: '服务端错误'
};

const STATUS_CSS = `
:root{--bg:#e8f1fb;--ink:#10243c;--sub:#46596f;--dim:#8e928d;--line:rgba(18,20,18,.1);--card:#f7fafe;--btn:#1b4b8a;--btn-text:#f7fafe;--ghost:rgba(18,20,18,.035);--shadow:0 1px 0 rgba(255,255,255,.92) inset,0 0 0 1px rgba(18,20,18,.04),0 36px 72px -38px rgba(18,24,20,.55),0 12px 28px -20px rgba(18,24,20,.22)}
@media (prefers-color-scheme:dark){:root{--bg:#0f1215;--ink:#eceef0;--sub:#a6adb4;--dim:#737b83;--line:rgba(255,255,255,.09);--card:#171b1f;--btn:#e8f0fa;--btn-text:#111211;--ghost:rgba(255,255,255,.05);--shadow:0 1px 0 rgba(255,255,255,.07) inset,0 0 0 1px rgba(255,255,255,.04),0 38px 78px -38px rgba(0,0,0,.92),0 14px 32px -20px rgba(0,0,0,.65)}}
*{box-sizing:border-box;margin:0;padding:0}
html,body{min-height:100%}
body{min-height:100vh;background:var(--bg);color:var(--ink);font-family:"SF Pro Display","SF Pro Text",-apple-system,BlinkMacSystemFont,"PingFang SC","HarmonyOS Sans SC","MiSans","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased;display:flex;align-items:center;justify-content:center;padding:24px;overflow-x:hidden;position:relative;transition:background-color .3s ease,color .3s ease}
body::before{content:"";position:fixed;inset:0;pointer-events:none;background:none;opacity:0}
.bg{position:fixed;inset:0;pointer-events:none;overflow:hidden}
.bg svg{position:absolute;left:0;right:0;bottom:0;width:100%;height:40vh;min-height:210px;color:var(--ink)}
.bg .m1{opacity:.06}
.bg .m2{opacity:.095}
.card{position:relative;z-index:1;width:min(100%,430px);padding:40px 34px 30px;background:var(--card);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow);animation:rise .62s cubic-bezier(.22,.8,.26,1) both}
.card::after{content:"";position:absolute;left:34px;right:34px;top:0;height:1px;background:var(--line);pointer-events:none}
@media (prefers-color-scheme:dark){.card::after{background:var(--line)}}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:28px}
.kicker{font-size:9.5px;letter-spacing:.32em;color:var(--dim);font-weight:500}
.badge{font-family:"SF Mono",ui-monospace,Menlo,Consolas,monospace;font-size:10.5px;letter-spacing:.1em;color:var(--sub);border:1px solid var(--line);border-radius:8px;padding:4px 10px;font-variant-numeric:tabular-nums}
.num{font-family:"SF Pro Display","Helvetica Neue",Arial,sans-serif;font-size:clamp(74px,24vw,106px);font-weight:200;line-height:.88;letter-spacing:-.045em;font-variant-numeric:tabular-nums;color:var(--ink);margin-left:-5px}
.en{font-family:"SF Mono",ui-monospace,Menlo,Consolas,monospace;font-size:11.5px;letter-spacing:.2em;color:var(--sub);margin-top:14px}
.rule{height:1px;background:var(--line);margin:24px 0 20px}
h1{font-size:22px;font-weight:600;letter-spacing:.16em;line-height:1.4;margin-bottom:10px}
p{font-size:13.5px;line-height:1.95;color:var(--sub);letter-spacing:.03em;max-width:27em}
.actions{display:flex;gap:10px;margin-top:30px;flex-wrap:wrap}
a.btn,button.btn{flex:1 1 140px;display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:12px 18px;border-radius:12px;font:500 13.5px/1 inherit;letter-spacing:.18em;text-decoration:none;cursor:pointer;transition:transform .22s cubic-bezier(.22,.8,.26,1),box-shadow .22s,background-color .22s,border-color .22s,opacity .22s}
.primary{background:var(--btn);color:var(--btn-text);border:1px solid var(--btn);box-shadow:0 1px 0 rgba(255,255,255,.16) inset,0 12px 24px -14px rgba(16,20,16,.55)}
.ghost{background:var(--ghost);color:var(--ink);border:1px solid var(--line)}
.primary:hover,button.btn:hover{transform:translateY(-1px);box-shadow:0 1px 0 rgba(255,255,255,.18) inset,0 16px 30px -14px rgba(16,20,16,.5)}
.primary:active,button.btn:active{transform:translateY(0);opacity:.9}
a:focus-visible,button:focus-visible{outline:2px solid var(--sub);outline-offset:2px}
.foot{margin-top:26px;padding-top:16px;border-top:1px solid var(--line);font-size:10.5px;letter-spacing:.14em;color:var(--dim);display:flex;align-items:center;justify-content:flex-end;gap:14px}
.foot a{color:var(--sub);text-decoration:none;border-bottom:1px solid transparent;transition:color .2s,border-color .2s}
.foot a:hover{color:var(--ink);border-bottom-color:var(--line)}
@keyframes rise{from{opacity:0;transform:translateY(14px) scale(.992)}to{opacity:1;transform:translateY(0) scale(1)}}
@media (max-width:420px){.card{padding:34px 24px 24px;border-radius:12px}.card::after{left:24px;right:24px}h1{font-size:20px}}
@media (prefers-reduced-motion:reduce){.card{animation:none}a.btn,button.btn{transition:none}}

.tone-1{--tone:#4f657d}.tone-2{--tone:#3f6a52}.tone-3{--tone:#5a7592}.tone-4{--tone:#1b4b8a}.tone-5{--tone:#b3483d}
.tone-1,.tone-2,.tone-3,.tone-4,.tone-5{--tone-soft:rgba(80,96,112,.08)}
.tone-1 .num,.tone-2 .num,.tone-3 .num,.tone-4 .num,.tone-5 .num{color:var(--tone)}
.tone-1 .badge,.tone-2 .badge,.tone-3 .badge,.tone-4 .badge,.tone-5 .badge{color:var(--tone);border-color:color-mix(in srgb,var(--tone) 35%,transparent)}
.tone-1 .primary,.tone-2 .primary,.tone-3 .primary,.tone-4 .primary,.tone-5 .primary{background:var(--tone);border-color:var(--tone);color:#f7fafe}
.tone-1 .rule,.tone-2 .rule,.tone-3 .rule,.tone-4 .rule,.tone-5 .rule{background:color-mix(in srgb,var(--tone) 28%,var(--line))}

/* 索引页 */
body.idx-page{align-items:flex-start;padding:34px 20px 56px}
.card.idx{width:min(100%,900px);padding:32px 30px 26px}
.idx-top{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;padding-bottom:18px;border-bottom:1px solid var(--line)}
.idx-title{font-size:21px;font-weight:600;letter-spacing:.16em;margin-top:10px}
.idx-sub{font-size:11px;color:var(--dim);letter-spacing:.1em;padding-bottom:2px}
.idx-sec{margin-top:24px}
.idx-sec-h{display:flex;align-items:baseline;gap:10px;margin-bottom:12px;font-size:11px;letter-spacing:.24em;color:var(--sub)}
.idx-sec-h b{font-family:"SF Mono",ui-monospace,Menlo,Consolas,monospace;font-size:10.5px;letter-spacing:.04em;font-weight:500;color:var(--dim)}
.idx-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(152px,1fr));gap:8px}
.idx-item{display:flex;align-items:baseline;gap:9px;padding:11px 13px;border:1px solid var(--line);border-radius:12px;background:var(--ghost);text-decoration:none;color:var(--ink);transition:border-color .18s ease,background-color .18s ease,transform .18s ease}
.idx-item:hover{border-color:var(--sub);transform:translateY(-1px)}
.idx-item code{font-family:"SF Mono",ui-monospace,Menlo,Consolas,monospace;font-size:12.5px;letter-spacing:.02em}
.idx-item span{font-size:12px;color:var(--sub);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media (max-width:560px){.idx-top{flex-direction:column;align-items:flex-start;gap:8px}.idx-title{font-size:19px}body.idx-page{padding:20px 14px 40px}.card.idx{padding:26px 18px 20px;border-radius:12px}.idx-grid{grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:7px}.idx-item{padding:9px 11px}}
`;

const STATUS_JS = [
    "(function(){",
    "var b=document.getElementById('back-btn');",
    "if(b)b.addEventListener('click',function(){if(history.length>1){history.back();}else{location.href='/';}});",
    "(function(){var a=document.getElementById('fb-link');if(!a)return;var qq='3693257606',ua=navigator.userAgent||'',win=/Windows/i.test(ua),mob=/Android|iPhone|iPad|iPod|Mobile/i.test(ua);if(!win&&!mob)return;var web=a.href;a.removeAttribute('target');a.removeAttribute('rel');a.href=win?('tencent://message/?uin='+qq+'&Site=qq&Menu=yes'):('mqq://im/chat?chat_type=wpa&uin='+qq+'&version=1&src_type=web');a.title='直接拉起 QQ';var fell=false,t=0;a.addEventListener('click',function(){fell=false;clearTimeout(t);var ob=function(){fell=true;clearTimeout(t);window.removeEventListener('blur',ob);};window.addEventListener('blur',ob);t=setTimeout(function(){window.removeEventListener('blur',ob);if(!fell&&!document.hidden)window.location.href=web;},2400);});})();",
    "})();"
].join('');

function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const STATUS_FALLBACK = { title: '请求未完成', desc: '请求没有顺利完成，请回到游戏重新尝试' };

function statusInfo(code) {
    return STATUS_INFO[code] || STATUS_FALLBACK;
}

const STATUS_EN = {
    100: 'Continue', 101: 'Switching Protocols', 102: 'Processing', 103: 'Early Hints',
    200: 'OK', 201: 'Created', 202: 'Accepted', 203: 'Non-Authoritative Information',
    204: 'No Content', 205: 'Reset Content', 206: 'Partial Content', 207: 'Multi-Status',
    208: 'Already Reported', 226: 'IM Used',
    300: 'Multiple Choices', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other',
    304: 'Not Modified', 305: 'Use Proxy', 307: 'Temporary Redirect', 308: 'Permanent Redirect',
    400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required', 403: 'Forbidden',
    404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable',
    407: 'Proxy Authentication Required', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone',
    411: 'Length Required', 412: 'Precondition Failed', 413: 'Content Too Large',
    414: 'URI Too Long', 415: 'Unsupported Media Type', 416: 'Range Not Satisfiable',
    417: 'Expectation Failed', 418: "I'm a Teapot", 421: 'Misdirected Request',
    422: 'Unprocessable Content', 423: 'Locked', 424: 'Failed Dependency', 425: 'Too Early',
    426: 'Upgrade Required', 428: 'Precondition Required', 429: 'Too Many Requests',
    431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons',
    500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway',
    503: 'Service Unavailable', 504: 'Gateway Timeout', 505: 'HTTP Version Not Supported',
    506: 'Variant Also Negotiates', 507: 'Insufficient Storage', 508: 'Loop Detected',
    510: 'Not Extended', 511: 'Network Authentication Required'
};

function renderStatusPage(code, customDesc) {
    const info = statusInfo(code);
    const desc = customDesc ? String(customDesc) : info.desc;
    const safeTitle = escapeHtml(info.title);
    const safeDesc = escapeHtml(desc);
    const en = STATUS_EN[code] || '';
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>${code} / ${safeTitle} / 狼人杀</title>
<link rel="stylesheet" href="/status.css">
</head>
<body class="tone-${Math.floor(code / 100)}">
<div class="bg" aria-hidden="true">
<svg viewBox="0 0 1440 360" preserveAspectRatio="none"><path class="m1" fill="currentColor" d="M0 268 L170 150 L310 226 L470 76 L620 216 L770 118 L930 236 L1090 134 L1250 226 L1440 112 L1440 360 L0 360 Z"/></svg>
<svg viewBox="0 0 1440 360" preserveAspectRatio="none"><path class="m2" fill="currentColor" d="M0 312 L150 232 L300 286 L480 188 L650 276 L830 206 L1010 286 L1180 214 L1440 292 L1440 360 L0 360 Z"/></svg>
</div>
<main class="card">
<div class="top"><span class="kicker">STATUS</span><span class="badge">HTTP ${code}</span></div>
<div class="num">${code}</div>
${en ? '<div class="en">' + en + '</div>' : ''}
<div class="rule"></div>
<h1>${safeTitle}</h1>
<p>${safeDesc}</p>
<div class="actions">
<a class="btn primary" href="/">返回游戏</a>
<button class="btn ghost" type="button" id="back-btn">返回上一页</button>
</div>
<div class="foot"><a href="https://wpa.qq.com/msgrd?v=3&uin=3693257606&site=qq&menu=yes" id="fb-link" target="_blank" rel="noopener">意见反馈</a></div>
<script src="/status.js"></script>
</main>
</body>
</html>`;
}

function renderStatusIndex() {
    const groups = {};
    Object.keys(STATUS_INFO).map(Number).sort((a, b) => a - b).forEach(function (code) {
        const head = Math.floor(code / 100);
        (groups[head] = groups[head] || []).push(code);
    });
    let sections = '';
    Object.keys(groups).sort().forEach(function (head) {
        const items = groups[head].map(function (code) {
            return '<a class="idx-item" href="/status/' + code + '" title="' + code + ' ' + escapeHtml(STATUS_EN[code] || '') + '"><code>' + code + '</code><span>'
                + escapeHtml(STATUS_INFO[code].title) + '</span></a>';
        }).join('');
        sections += '<section class="idx-sec"><div class="idx-sec-h">' + head + 'xx<b>'
            + escapeHtml(STATUS_CLASS_NAME[head] || '') + '</b></div><div class="idx-grid">' + items + '</div></section>';
    });
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>状态页面 / 狼人杀</title>
<link rel="stylesheet" href="/status.css">
</head>
<body class="idx-page">
<div class="bg" aria-hidden="true">
<svg viewBox="0 0 1440 360" preserveAspectRatio="none"><path class="m1" fill="currentColor" d="M0 268 L170 150 L310 226 L470 76 L620 216 L770 118 L930 236 L1090 134 L1250 226 L1440 112 L1440 360 L0 360 Z"/></svg>
<svg viewBox="0 0 1440 360" preserveAspectRatio="none"><path class="m2" fill="currentColor" d="M0 312 L150 232 L300 286 L480 188 L650 276 L830 206 L1010 286 L1180 214 L1440 292 L1440 360 L0 360 Z"/></svg>
</div>
<main class="card idx">
<div class="idx-top">
<div><span class="kicker">STATUS</span><div class="idx-title">状态页面</div></div>
<span class="idx-sub">${Object.keys(STATUS_INFO).length} 个状态码&nbsp;&nbsp;&nbsp;浅色与深色自适应</span>
</div>
${sections}
<div class="foot"><a href="https://wpa.qq.com/msgrd?v=3&uin=3693257606&site=qq&menu=yes" id="fb-link" target="_blank" rel="noopener">意见反馈</a></div>
<script src="/status.js"></script>
</main>
</body>
</html>`;
}

function ensureStatusPages(dir) {
    try {
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        const files = { 'index.html': renderStatusIndex() };
        Object.keys(STATUS_INFO).forEach(function (code) {
            files[code + '.html'] = renderStatusPage(Number(code));
        });
        Object.keys(files).forEach(function (name) {
            const full = path.join(dir, name);
            try {
                if (fs.existsSync(full) && fs.readFileSync(full, 'utf8') === files[name]) return;
                fs.writeFileSync(full, files[name]);
            } catch (e) {
                console.error('写入状态页 ' + name + ' 失败：' + e.message);
            }
        });
    } catch (e) {
        console.error('生成状态页失败：' + e.message);
    }
}

function wantsHtmlPage(req) {
    if (!req || !req.path) return false;
    if (req.path.indexOf('/api/') === 0 || req.path.indexOf('/socket.io') === 0) return false;
    const accept = String((req.headers && req.headers.accept) || '');
    if (accept.indexOf('text/html') === -1) return false;
    if (/\.(?:js|css|map|png|jpe?g|gif|svg|ico|webp|avif|mp3|wav|ogg|m4a|zip|gz|woff2?|ttf|otf|json|txt|xml)$/i.test(req.path)) return false;
    return true;
}
function sendStatusPage(req, res, status, detail) {
    if (res.headersSent) return;
    const code = Number(status) || 500;
    const info = STATUS_INFO[code] || { title: '请求未完成', desc: detail || '请求没有顺利完成，请回到游戏重新尝试' };
    if (req && req.path && req.path.indexOf('/api/') === 0) {
        const msg = detail || (code === 404 ? '接口不存在' : code === 405 ? '请求方式不被允许' : code === 413 ? '内容太大' : code === 400 ? '请求格式错误' : code === 429 ? '操作太频繁，请稍后再试' : code === 503 ? '服务器暂时不可用' : code >= 500 ? '服务器内部错误' : info.title);
        return res.status(code).json({ ok: false, msg });
    }
    if (wantsHtmlPage(req)) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
        return res.status(code).type('html').send(renderStatusPage(code, detail));
    }
    res.status(code).type('text/plain; charset=utf-8').send(detail || info.title);
}

    function applySecurity(app) {
        app.use((req, res, next) => {
            Object.keys(SECURITY_HEADERS).forEach(function (k) { res.setHeader(k, SECURITY_HEADERS[k]); });
            if (!/^\/(api|socket\.io)\//.test(req.path)) res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
            next();
        });
    }


    function registerPages(app, options) {
    const ROOT = options.root;
    const VERSION = options.version;
    const GITHUB_REPO = options.githubRepo || 'https://github.com/whoishow/werewolf';
    const adminTokens = options.adminTokens;
    const adminTokenOf = options.adminTokenOf;
    const statusTicketCheck = options.statusTicketCheck || function () { return ''; };
    const statusSessionValid = options.statusSessionValid || function () { return false; };

    const PUBLIC_DIR = path.join(ROOT, 'public');
const PAGE_HTML = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8').replace(/__VERSION__/g, VERSION);
const PAGE_JS = fs.readFileSync(path.join(PUBLIC_DIR, 'app.js'), 'utf8');
const PAGE_CSS = fs.readFileSync(path.join(PUBLIC_DIR, 'app.css'), 'utf8');

try { new Function(PAGE_JS); }
catch (e) { console.error('页面脚本语法错误：' + e.message); }

app.get('/app.js', (req, res) => {
    res.set('Content-Type', 'application/javascript; charset=utf-8');
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.send(PAGE_JS);
});

app.get('/app.css', (req, res) => {
    res.set('Content-Type', 'text/css; charset=utf-8');
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.send(PAGE_CSS);
});

app.get('/', (req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    res.send(PAGE_HTML);
});



    app.use('/assets', express.static(path.join(ROOT, 'assets')));
    app.use('/img', express.static(path.join(ROOT, 'img'), { maxAge: '0' }));

const DEPLOY_CSS = `
    :root{--bg:#e8f1fb;--surface:#f7fafe;--surface-2:#eef4fb;--text:#10243c;--sub:#46596f;--dim:#8e928d;--line:rgba(18,20,18,.09);--line-2:rgba(18,20,18,.14);--accent:#10243c;--accent-text:#f7fafe;--ghost:rgba(18,20,18,.05);--shadow:0 1px 0 rgba(255,255,255,.9) inset,0 30px 60px -40px rgba(18,24,20,.5)}
    @media (prefers-color-scheme:dark){:root{--bg:#0f1215;--surface:#171b1f;--surface-2:#1e2328;--text:#eceef0;--sub:#a6adb4;--dim:#737b83;--line:rgba(255,255,255,.08);--line-2:rgba(255,255,255,.14);--accent:#eceef0;--accent-text:#0e1114;--ghost:rgba(255,255,255,.05);--shadow:0 1px 0 rgba(255,255,255,.06) inset,0 30px 60px -40px rgba(0,0,0,.9)}}
    *{box-sizing:border-box}
    body{margin:0;background:var(--bg);color:var(--text);font-family:"SF Pro Display",-apple-system,BlinkMacSystemFont,"PingFang SC","HarmonyOS Sans SC","MiSans","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased;line-height:1.8}
    .wrap{width:100%;max-width:840px;margin:0 auto;padding:36px 20px 64px}
    .top{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:22px;flex-wrap:wrap}
    .kicker{font-size:10px;letter-spacing:.32em;color:var(--dim);margin:0;text-transform:uppercase}
    .gh{display:inline-flex;align-items:center;gap:8px;height:38px;padding:0 14px;border:1px solid var(--line-2);border-radius:999px;background:var(--surface);color:var(--sub);text-decoration:none;font-size:12px;letter-spacing:.04em;white-space:nowrap;transition:color .2s,border-color .2s,transform .2s}
    .gh:hover{color:var(--text);border-color:var(--text);transform:translateY(-1px)}
    .gh img{width:18px;height:18px;display:block;opacity:.8}
    .actions{display:flex;flex-wrap:wrap;gap:10px;margin:0 0 22px}
    .btn{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:0 22px;border:1px solid var(--accent);border-radius:14px;background:var(--accent);color:var(--accent-text);text-decoration:none;font-size:13.5px;letter-spacing:.12em;transition:transform .2s,opacity .2s}
    .btn:hover{transform:translateY(-1px);opacity:.92}
    .btn.ghost{background:var(--ghost);color:var(--text);border-color:var(--line-2)}
    .md{background:var(--surface);border:1px solid var(--line);border-radius:26px;box-shadow:var(--shadow);padding:40px 38px 44px}
    .md h1{font-size:27px;line-height:1.35;margin:0 0 18px;letter-spacing:.02em;font-weight:600}
    .md h2{font-size:17px;margin:34px 0 12px;padding-bottom:10px;border-bottom:1px solid var(--line);letter-spacing:.06em;font-weight:600}
    .md h3{font-size:15px;margin:24px 0 8px;letter-spacing:.04em}
    .md h4{font-size:13.5px;margin:18px 0 6px;color:var(--sub)}
    .md p{margin:0 0 12px;color:var(--sub);font-size:14px}
    .md li{margin:0 0 7px;color:var(--sub);font-size:14px}
    .md ul,.md ol{margin:0 0 16px;padding-left:20px}
    .md a{color:var(--text);text-decoration:none;border-bottom:1px solid var(--line-2)}
    .md a:hover{border-bottom-color:var(--text)}
    .md code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;background:var(--surface-2);border:1px solid var(--line);border-radius:6px;padding:1px 5px}
    .md pre{margin:12px 0 18px;padding:16px 18px;background:var(--surface-2);border:1px solid var(--line);border-radius:14px;overflow-x:auto;line-height:1.8}
    .md pre code{background:none;border:0;padding:0;font-size:12.5px}
    .md blockquote{margin:0 0 16px;padding:12px 16px;border-left:2px solid var(--line-2);background:var(--surface-2);border-radius:0 12px 12px 0;color:var(--sub);font-size:13.5px}
    .md img{display:block;width:100%;max-width:700px;height:auto;margin:16px auto 22px;border:1px solid var(--line);border-radius:14px;background:var(--surface-2)}
    .md table{width:100%;border-collapse:collapse;margin:12px 0 20px;font-size:13px}
    .md th,.md td{border-bottom:1px solid var(--line);padding:10px 12px;text-align:left;vertical-align:top}
    .md th{background:var(--surface-2);color:var(--text);font-weight:600;letter-spacing:.04em}
    .md tr:last-child td{border-bottom:0}
    .md hr{border:0;border-top:1px solid var(--line);margin:28px 0}
    .foot{margin-top:26px;color:var(--dim);font-size:11px;text-align:center;letter-spacing:.14em}
    @media(max-width:560px){.wrap{padding:22px 14px 44px}.md{padding:26px 20px 30px;border-radius:20px}.md h1{font-size:21px}.md h2{font-size:16px}.btn{flex:1 1 auto}.actions{gap:8px}.gh{height:34px;padding:0 11px;font-size:11px}}
`;

    function sendCss(res, body) {
        res.set('Content-Type', 'text/css; charset=utf-8');
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
        res.send(body);
    }

    app.get('/status.css', (req, res) => sendCss(res, STATUS_CSS));
    app.get('/deploy.css', (req, res) => sendCss(res, DEPLOY_CSS));

    app.get('/status.js', (req, res) => {
        res.set('Content-Type', 'application/javascript; charset=utf-8');
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
        res.send(STATUS_JS);
    });

    const STATUS_DIR = path.join(ROOT, 'status');
    ensureStatusPages(STATUS_DIR);
    const STATUS_COOKIE = 'wolf_status';
    function statusCookieOf(req) {
        const raw = String((req.headers && req.headers.cookie) || '');
        const m = /(?:^|;\s*)wolf_status=([A-Za-z0-9_-]{16,})/.exec(raw);
        return m ? m[1] : '';
    }
    function statusCookieHeader(sid) {
        return STATUS_COOKIE + '=' + sid + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=7200';
    }
    function statusViewAllowed(req) {
        const exp = adminTokens.get(adminTokenOf(req));
        if (exp && exp >= Date.now()) return true;
        if (statusSessionValid(statusCookieOf(req))) return true;
        const viaProxy = req.headers['x-forwarded-for'] || req.headers['x-real-ip']
            || req.headers['cf-connecting-ip'] || req.headers['forwarded'];
        if (viaProxy) return false;
        const remote = (req.socket && req.socket.remoteAddress) || '';
        return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    }
    app.use('/status', (req, res, next) => {
        const ticket = (req.query && req.query.k) ? String(req.query.k) : '';
        if (ticket) {
            const sid = statusTicketCheck(ticket);
            if (!sid) return sendStatusPage(req, res, 404);
            res.setHeader('Set-Cookie', statusCookieHeader(sid));
            const rest = req.path === '/' ? '/' : req.path;
            return res.redirect(302, '/status' + rest);
        }
        if (statusViewAllowed(req)) return next();
        return sendStatusPage(req, res, 404);
    }, express.static(STATUS_DIR, { index: 'index.html', maxAge: '0' }));
    app.get('/status/:code', (req, res) => {
        if (!statusViewAllowed(req)) return sendStatusPage(req, res, 404);
        const code = Number(req.params.code);
        if (!STATUS_INFO[code]) return sendStatusPage(req, res, 404);
        res.status(code >= 400 && code <= 599 ? code : 200).type('html').send(renderStatusPage(code));
    });

    function mdInline(text) {
    let t = escapeHtml(text);
    t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (_, alt, url) {
        const raw = url.replace(/&amp;/g, '&');
        if (!/^(https?:\/\/|\/|assets\/)/.test(raw)) return alt;
        return '<img src="' + escapeHtml(raw) + '" alt="' + alt + '" loading="lazy">';
    });
    t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_, label, url) {
        const raw = url.replace(/&amp;/g, '&');
        if (!/^(https?:\/\/|mailto:|#|\/)/.test(raw)) return label;
        const ext = raw.indexOf('http') === 0 ? ' target="_blank" rel="noopener"' : '';
        return '<a href="' + escapeHtml(raw) + '"' + ext + '>' + label + '</a>';
    });
    return t;
    }

    function renderMarkdown(md) {
    const lines = String(md || '').split(/\r?\n/);
    let html = '';
    let list = '';
    let code = null;
    const closeList = function () {
        if (list) { html += '</' + list + '>'; list = ''; }
    };
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const t = line.trim();
        if (code !== null) {
            if (/^```/.test(t)) {
                html += '<pre><code>' + escapeHtml(code.join('\n')) + '</code></pre>';
                code = null;
            } else {
                code.push(line);
            }
            continue;
        }
        if (t.indexOf('```') === 0) { closeList(); code = []; continue; }
        if (!t) { closeList(); continue; }
        if (/^#{1,4}\s+/.test(t)) {
            closeList();
            const level = t.match(/^#+/)[0].length;
            html += '<h' + level + '>' + mdInline(t.replace(/^#+\s+/, '')) + '</h' + level + '>';
            continue;
        }
        if (t.charAt(0) === '|' && i + 1 < lines.length) {
            const sep = lines[i + 1].trim();
            if (/^\|?[\s:|-]+\|?$/.test(sep) && sep.indexOf('-') >= 0) {
                closeList();
                const cells = r => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(x => x.trim());
                const head = cells(line);
                i += 2;
                const rows = [];
                while (i < lines.length && lines[i].trim().charAt(0) === '|') {
                    rows.push(cells(lines[i]));
                    i++;
                }
                i--;
                html += '<table class="md-table"><thead><tr>' + head.map(x => '<th>' + mdInline(x) + '</th>').join('') + '</tr></thead><tbody>';
                rows.forEach(r => {
                    html += '<tr>' + head.map((_, k) => '<td>' + mdInline(r[k] || '') + '</td>').join('') + '</tr>';
                });
                html += '</tbody></table>';
                continue;
            }
        }
        if (/^---+$/.test(t)) { closeList(); html += '<hr>'; continue; }
        if (/^>\s?/.test(t)) { closeList(); html += '<blockquote>' + mdInline(t.replace(/^>\s?/, '')) + '</blockquote>'; continue; }
        if (/^[-*]\s+/.test(t)) {
            if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; }
            html += '<li>' + mdInline(t.replace(/^[-*]\s+/, '')) + '</li>';
            continue;
        }
        if (/^\d+\.\s+/.test(t)) {
            if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; }
            html += '<li>' + mdInline(t.replace(/^\d+\.\s+/, '')) + '</li>';
            continue;
        }
        closeList();
        html += '<p>' + mdInline(t) + '</p>';
    }
    if (code !== null) html += '<pre><code>' + escapeHtml(code.join('\n')) + '</code></pre>';
    closeList();
    return html;
    }

    app.get(['/download', '/download/'], (req, res) => {
    res.redirect(302, GITHUB_REPO);
    });

    app.get(['/old', '/old/'], (req, res) => {
    res.redirect(302, GITHUB_REPO);
    });

    app.get('/deploy', (req, res) => {
    let readme = '';
    try { readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'); }
    catch (e) { readme = '# 狼人杀\n\nREADME.md 还没有生成'; }
    const body = renderMarkdown(readme);
    const html = `<!doctype html>
    <html lang="zh-CN"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>狼人杀服务端源码与部署</title>
    <link rel="stylesheet" href="/deploy.css"></head><body><div class="wrap">
    <div class="top"><p class="kicker">WEREWOLF / DEPLOY</p><a class="gh" href="${GITHUB_REPO}" target="_blank" rel="noopener" title="打开 GitHub 仓库，查看详细部署步骤"><img src="/assets/github.svg" alt="GitHub"><span>去 GitHub 查看详细信息</span></a></div>
    <div class="actions"><a class="btn" href="${GITHUB_REPO}" target="_blank" rel="noopener">前往仓库</a><a class="btn ghost" href="/" rel="noopener">返回游戏</a></div>
    <article class="md">${body}</article>
    <p class="foot">狼人杀 ${VERSION} 服务端源码与部署</p>
    </div></body></html>`;
    res.type('html').send(html);
    });

    

    }

    return {
        register: registerPages,
        applySecurity: applySecurity,
        sendStatusPage: sendStatusPage,
        renderStatusPage: renderStatusPage,
        ensureStatusPages: ensureStatusPages,
        STATUS_INFO: STATUS_INFO
    };
}

module.exports = { createPages };
