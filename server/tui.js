'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFile } = require('child_process');

module.exports = function createTui(ctx) {
    const { TUI, db, sdb, rooms, io, NOTICE_FILE, UPDATE_REPO, VERSION, ROOT, PORT, bcrypt, gracefulQuit, backupDatabases, beginShutdown, cancelShutdown, currentSeason, dbOverview, deleteUserByName, log, maskKey, readLogEntries, seasonStartMs, setDeepSeekKey, setUserBanned, setUserPassword, mailer, handleAppeal, resolveBugReport } = ctx;
    function getDS() { return ctx.DS_KEY; }
    function getShutdown() { return ctx.getShutdownAt(); }
const TUI_STATE_NAME = {
    waiting: '等待中', starting: '开局中', night: '夜晚', dawn: '天亮',
    day_discuss: '白天讨论', day_vote: '投票中', hunter_shoot: '猎人开枪', gameover: '已结束'
};

function vcharW(ch) {
    const c = ch.codePointAt(0);
    if (c >= 0x1100 && (c <= 0x115f || c === 0x2329 || c === 0x232a ||
        (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
        (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe6f) ||
        (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6))) return 2;
    return 1;
}
function vstrip(s) { return String(s).replace(/\x1b\[[0-9;]*m/g, ''); }
function vwidth(s) { let w = 0; for (const ch of vstrip(s)) w += vcharW(ch); return w; }
function vcut(s, max) {
    s = String(s);
    if (vwidth(s) <= max) return s;
    let out = '', w = 0;
    for (const ch of vstrip(s)) {
        const cw = vcharW(ch);
        if (w + cw > max - 1) break;
        out += ch; w += cw;
    }
    return out + '…';
}
function vpad(s, w) {
    const d = w - vwidth(s);
    return String(s) + (d > 0 ? ' '.repeat(d) : '');
}
function fmtDur(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const p = n => String(n).padStart(2, '0');
    if (h > 0) return h + ' 小时 ' + p(m) + ' 分';
    if (m > 0) return m + ' 分 ' + p(s) + ' 秒';
    return s + ' 秒';
}
function fmtClock(ts) {
    const d = new Date(ts || Date.now());
    const p = n => String(n).padStart(2, '0');
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function onlineListNow() {
    const seen = {};
    const list = [];
    io.sockets.sockets.forEach(function (sc) {
        if (!sc.userName || seen[sc.userName]) return;
        seen[sc.userName] = 1;
        list.push({ user: sc.userName, name: sc.userNickname || sc.userName, roomId: sc.roomId || '' });
    });
    return list;
}
function roomsListNow() {
    return Object.keys(rooms).map(function (id) {
        const r = rooms[id];
        return {
            id: id, state: r.state, max: r.maxPlayers, count: (r.players || []).length,
            host: (r.players[0] && (r.players[0].nickname || r.players[0].name)) || '',
            players: r.players || []
        };
    }).filter(r => r.count > 0);
}

function tuiLoadLogs() {
    TUI.logsCache = readLogEntries(Math.max(120, (process.stdout.rows || 30) * 3));
    TUI.logScroll = 0;
}
function tuiLoadDb() {
    TUI.dbLoading = true;
    dbOverview(function (dbs) {
        TUI.dbCache = dbs;
        TUI.dbLoading = false;
        TUI.schedule && TUI.schedule();
    });
}
function tuiRefreshCache() {
    sdb.all("SELECT id, reporter_nick, target_nick, reason, created_at FROM reports WHERE status = 'open' ORDER BY id DESC LIMIT 6", [], function (e, rows) {
        if (!e) TUI.reportsCache = rows || [];
    });
    sdb.get("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'", [], function (e, r) {
        if (!e && r) TUI.reportCount = r.n || 0;
    });
    sdb.all("SELECT id, username, reason, created_at FROM ban_appeals WHERE status = 'open' ORDER BY id ASC LIMIT 30", [], function (e, rows) {
        if (!e) TUI.appealsCache = rows || [];
    });
    sdb.get("SELECT COUNT(*) AS n FROM ban_appeals WHERE status = 'open'", [], function (e, r) {
        if (!e && r) TUI.appealCount = r.n || 0;
    });
    sdb.all("SELECT id, username, room_id, description, log_name, created_at FROM bug_reports WHERE status = 'open' ORDER BY id ASC LIMIT 40", [], function (e, rows) {
        if (!e) TUI.bugCache = rows || [];
    });
    sdb.get("SELECT COUNT(*) AS n FROM bug_reports WHERE status = 'open'", [], function (e, r) {
        if (!e && r) TUI.bugCount = r.n || 0;
    });
    db.all("SELECT id, username, nickname, wins, total_games, banned, exp, gold FROM users ORDER BY is_admin DESC, id ASC", [], function (e, rows) {
        if (!e) TUI.usersCache = rows || [];
    });
}

function vwrap(s, max) {
    s = String(s == null ? '' : s);
    max = Math.max(4, max);
    const out = [];
    s.split('\n').forEach(function (para) {
        if (!para) { out.push(''); return; }
        let line = '', w = 0;
        for (const ch of para) {
            const cw = vcharW(ch);
            if (w + cw > max) {
                out.push(line);
                line = '';
                w = 0;
            }
            line += ch;
            w += cw;
        }
        out.push(line);
    });
    return out;
}
function vwrapWords(s, max) {
    s = String(s == null ? '' : s);
    max = Math.max(4, max);
    const out = [];
    String(s).split('\n').forEach(function (para) {
        const toks = para.match(/\S+\s*/g) || [''];
        let cur = '', cw = 0;
        toks.forEach(function (raw) {
            const tok = raw.replace(/\s+$/, '');
            const tw = vwidth(tok);
            if (cw > 0 && cw + 1 + tw <= max) { cur += ' ' + tok; cw += 1 + tw; return; }
            if (cw > 0) { out.push(cur); cur = ''; cw = 0; }
            if (tw <= max) { cur = tok; cw = tw; return; }
            const chunks = vwrap(tok, max);
            chunks.forEach(function (c, i) {
                if (i < chunks.length - 1) out.push(c);
                else { cur = c; cw = vwidth(c); }
            });
        });
        out.push(cur);
    });
    return out;
}

/* ---------- 检查更新 ---------- */

function repoSlugOf(url) {
    const m = /github\.com[\/:]([^\/\s]+)\/([^\/\s#?]+)/i.exec(String(url || ''));
    return m ? (m[1] + '/' + m[2].replace(/\.git$/i, '')) : '';
}

function isoToLocal(iso) {
    const d = new Date(String(iso || ''));
    if (isNaN(d.getTime())) return '';
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
        + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function normalizeVersion(text) {
    const t = String(text || '').trim().replace(/^[vV]/, '');
    const m = /^\d{6,20}$/.exec(t);
    return m ? m[0] : '';
}

function cmpVersion(a, b) {
    const na = normalizeVersion(a), nb = normalizeVersion(b);
    if (!na || !nb) return 0;
    if (na.length !== nb.length) return na.length > nb.length ? 1 : -1;
    if (na === nb) return 0;
    return na > nb ? 1 : -1;
}

function httpText(url, cb, timeoutMs) {
    let done = false;
    const finish = function (err, text) { if (done) return; done = true; cb(err, text); };
    let req;
    try {
        req = https.get(url, {
            headers: { 'user-agent': 'werewolf/' + VERSION, 'accept': 'text/plain,application/xml,text/html' },
            timeout: timeoutMs || 6000
        }, function (res) {
            if (res.statusCode !== 200) { res.resume(); return finish(new Error('HTTP ' + res.statusCode)); }
            let buf = '';
            res.setEncoding('utf8');
            res.on('data', function (d) { buf += d; if (buf.length > 400000) req.destroy(new Error('响应过大')); });
            res.on('end', function () { finish(null, buf); });
            res.on('error', function (e) { finish(e); });
        });
        req.on('timeout', function () { req.destroy(new Error('超时')); });
        req.on('error', function (e) { finish(e); });
    } catch (e) { finish(e); }
}

function remoteVersion(cb) {
    const slug = repoSlugOf(UPDATE_REPO);
    if (!slug) return cb('');
    const branches = ['main', 'master'];
    const next = function () {
        if (!branches.length) return cb('');
        const br = branches.shift();
        httpText('https://raw.githubusercontent.com/' + slug + '/' + br + '/VERSION', function (err, txt) {
            if (!err) {
                const v = normalizeVersion(txt);
                if (v) return cb(v);
            }
            next();
        }, 6000);
    };
    next();
}

function remoteFromFeed(slug, branches, cb) {
    if (!branches.length) return cb(new Error('empty'));
    const br = branches.shift();
    httpText('https://github.com/' + slug + '/commits/' + br + '.atom', function (err, txt) {
        if (!err && txt) {
            const block = /<entry>([\s\S]*?)<\/entry>/.exec(txt);
            if (block) {
                const sha = /Grit::Commit\/([0-9a-f]{7,40})/.exec(block[1]);
                const t = /<title>([\s\S]*?)<\/title>/.exec(block[1]);
                const u = /<updated>([^<]+)<\/updated>/.exec(block[1]);
                if (sha) {
                    return cb(null, {
                        sha: sha[1].slice(0, 7),
                        full: sha[1],
                        date: u ? isoToLocal(u[1]) : '',
                        msg: t ? String(t[1]).replace(/\s+/g, ' ').trim().slice(0, 60) : ''
                    });
                }
            }
        }
        remoteFromFeed(slug, branches, cb);
    }, 6000);
}

function remoteFromGit(cb) {
    execFile('git', ['ls-remote', UPDATE_REPO, 'HEAD'], {
        timeout: 9000,
        env: Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo' })
    }, function (err, stdout) {
        const sha = String(stdout || '').trim().split(/\s+/)[0] || '';
        if (err || !/^[0-9a-f]{40}$/.test(sha)) return cb(err || new Error('empty'));
        cb(null, { sha: sha.slice(0, 7), full: sha, date: '', msg: '' });
    });
}

function remoteCommit(cb) {
    const slug = repoSlugOf(UPDATE_REPO);
    if (!slug) return cb(null, null);
    remoteFromFeed(slug, ['main', 'master'], function (e1, info) {
        if (!e1 && info) return cb(null, info);
        remoteFromGit(function (e2, info2) {
            cb(null, (!e2 && info2) ? info2 : null);
        });
    });
}

function updateLocal(cb) {
    if (!fs.existsSync(path.join(ROOT, '.git'))) return cb(null);
    execFile('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, timeout: 6000 }, function (e1, so1) {
        const sha = String(so1 || '').trim();
        if (e1 || !sha) return cb(null);
        execFile('git', ['log', '-1', '--format=%cd', '--date=format:%Y-%m-%d %H:%M'], { cwd: ROOT, timeout: 6000 }, function (e2, so2) {
            cb({ sha: sha, date: e2 ? '' : String(so2 || '').trim() });
        });
    });
}

function updateCheck(force) {
    const prev = TUI.update || {};
    if (prev.status === 'checking') return;
    if (!force && prev.at && (Date.now() - prev.at) < 60000 && prev.status !== 'error' && prev.status !== 'idle') {
        if (TUI.active) tuiRender();
        return;
    }
    TUI.update = { status: 'checking', at: prev.at || 0, local: null, version: '', remote: null, error: '' };
    if (TUI.active) tuiRender();

    const got = { local: null, version: '', remote: null };
    let pending = 3, settled = false;

    const complete = function () {
        if (settled) return;
        settled = true;
        const st = { at: Date.now(), local: got.local, version: got.version, remote: got.remote, error: '' };
        if (!got.version) {
            if (!got.remote) { st.status = 'error'; st.error = '读取不到仓库信息'; }
            else st.status = 'noversion';
        } else {
            const c = cmpVersion(got.version, VERSION);
            st.status = c > 0 ? 'behind' : (c === 0 ? 'latest' : 'ahead');
        }
        TUI.update = st;
        if (TUI.active) tuiRender();
        if (st.status === 'behind') log('INFO', '发现新版本 ' + got.version + '（本机 ' + VERSION + '），可在管理台「检查更新」查看');
        else if (st.status === 'latest') log('INFO', '检查更新：已是最新（' + got.version + '）');
    };
    const tick = function () { pending--; if (pending <= 0) complete(); };

    updateLocal(function (l) { got.local = l; tick(); });
    remoteVersion(function (v) { got.version = v || ''; tick(); });
    remoteCommit(function (e, info) { got.remote = info; tick(); });
    const guard = setTimeout(complete, 16000);
    if (guard.unref) guard.unref();
}

function updatePull(cb) {
    if (TUI.update && TUI.update.pulling) {
        if (typeof cb === 'function') cb({ ok: false, msg: '正在拉取更新，请稍候' });
        return;
    }
    TUI.update = Object.assign({ status: 'idle' }, TUI.update || {}, { pulling: true });
    if (!fs.existsSync(path.join(ROOT, '.git'))) {
        TUI.update.pulling = false;
        if (typeof cb === 'function') cb({ ok: false, msg: '不是 git 仓库，无法拉取；可执行 git clone ' + UPDATE_REPO });
        return tuiMessage('不是 git 仓库，无法拉取；可执行 git clone ' + UPDATE_REPO);
    }
    tuiMessage('正在拉取…');
    execFile('git', ['pull', '--ff-only'], {
        cwd: ROOT,
        timeout: 60000,
        env: Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo' })
    }, function (err, stdout, stderr) {
        TUI.update.pulling = false;
        if (err) {
            const line = String(stderr || '').trim().split('\n').filter(Boolean)[0] || err.message;
            const msg = '拉取失败：' + String(line).slice(0, 60);
            tuiMessage(msg);
            if (typeof cb === 'function') cb({ ok: false, msg: msg });
            return;
        }
        const lines = String(stdout || '').trim().split('\n').filter(Boolean);
        const detail = String(lines[lines.length - 1] || '完成').slice(0, 120);
        tuiMessage('已更新：' + detail.slice(0, 44) + '　重启服务后生效');
        updateCheck(true);
        if (typeof cb === 'function') cb({ ok: true, msg: '已拉取更新，重启服务后生效', detail: detail });
    });
}

function adminUpdateCheck(cb) {
    if (!TUI.update || TUI.update.status !== 'checking') updateCheck(true);
    const started = Date.now();
    (function wait() {
        const st = TUI.update || {};
        if (st.status !== 'checking' || Date.now() - started > 25000) return cb(st);
        setTimeout(wait, 200);
    })();
}

function dbCellValue(col, v) {
    if (v === null || v === undefined) return 'NULL';
    const name = String(col || '').toLowerCase();
    const txt = String(v);
    if (/^(password|passwd|pwd|token|api_?key|secret)$/.test(name)) return txt ? '••••••（' + txt.length + ' 位）' : '空';
    if (name === 'data' || txt.length > 64) return '（' + txt.length + ' 字节，已隐藏）';
    return txt;
}

function tuiHints(cells, cols) {
    if (!cells || !cells.length) return [];
    const KEY = '\x1b[90m', TXT = '\x1b[37m', X = '\x1b[0m';
    const kw = cells.reduce(function (m, c) { return Math.max(m, c[0].length); }, 0);
    const lw = cells.reduce(function (m, c) { return Math.max(m, vwidth(c[1])); }, 0);
    const cellW = kw + 2 + 2 + lw + 2;
    let per = Math.max(1, Math.floor((cols - 2) / cellW));
    per = Math.min(per, cells.length);
    const rows = [];
    for (let i = 0; i < cells.length; i += per) {
        const line = cells.slice(i, i + per).map(function (c) {
            return ' ' + KEY + '[' + c[0] + ']' + X + '  ' + TXT + vpad(c[1], lw) + '  ' + X;
        }).join('');
        rows.push(line.replace(/ +((?:\x1b\[0m)+)$/, '$1'));
    }
    return rows;
}

function tuiRender() {
    if (!TUI.active) return;
    const cols = Math.max(20, process.stdout.columns || 80);
    const rowsN = Math.max(12, process.stdout.rows || 24);
    const narrow = cols < 68;
    const wideHead = cols >= 76;
    const top = [];
    const body = [];
    const bottom = [];
    const DIM = '\x1b[90m', B = '\x1b[1m', INV = '\x1b[7m', R = '\x1b[31m', G = '\x1b[32m', Y = '\x1b[33m', C = '\x1b[36m', X = '\x1b[0m';
    const sep = DIM + '─'.repeat(Math.max(10, cols - 1)) + X;
    const idx = parseInt(currentSeason().slice(1), 10) || 1;
    const dayInSeason = Math.floor(Math.max(0, Date.now() - seasonStartMs(idx)) / 86400000) + 1;
    const pushWrapped = function (arr, text, color) {
        vwrap(text, cols - 1).forEach(function (ln) { arr.push((color || '') + ln + X); });
    };
    const headTitle = ' 狼人杀服务端  ' + VERSION;
    const headMeta = '端口 ' + PORT + '   运行 ' + fmtDur(process.uptime()) + '   赛季 ' + currentSeason() + ' 第 ' + dayInSeason + ' 天';
    const upTag = (TUI.update && /^behind/.test(TUI.update.status || '')) ? (Y + '  ↑ 有更新' + X) : '';
    if (wideHead) {
        const padN = Math.max(2, cols - vwidth(headTitle) - vwidth(headMeta) - 1);
        top.push(B + headTitle + X + ' '.repeat(padN) + DIM + headMeta + X + upTag);
    } else {
        top.push(B + headTitle + X);
        pushWrapped(top, '端口 ' + PORT + '   运行 ' + fmtDur(process.uptime()) + '   赛季 ' + currentSeason() + ' 第 ' + dayInSeason + ' 天', DIM);
        if (upTag) top.push(' ' + upTag.replace(/^\s+/, ''));
    }
    if (getShutdown()) {
        if (Date.now() >= getShutdown()) pushWrapped(top, '[停服维护中] 所有访问已重定向到 /fix/fix.html，按 Ctrl+N 可取消恢复', R + B);
        else {
            const left = Math.max(0, getShutdown() - Date.now());
            pushWrapped(top, '[停服公告] 距停服还有 ' + fmtDur(Math.floor(left / 1000)) + '，按 Ctrl+N 取消', Y + B);
        }
    }
    const screen = TUI.screen;

    if (TUI.message) {
        bottom.push('');
        vwrap(TUI.message, cols - 1).forEach(function (ln) { bottom.push(Y + ln + X); });
    }
    if (TUI.prompt) {
        bottom.push('');
        const masked = TUI.prompt.mask ? '*'.repeat(TUI.prompt.value.length) : TUI.prompt.value;
        vwrap(TUI.prompt.label + masked + '▌', cols - 1).forEach(function (ln) { bottom.push(B + ln + X); });
        vwrap(TUI.prompt.hint || 'Enter 确认  Esc 取消', cols - 1).forEach(function (ln) { bottom.push(DIM + ln + X); });
    } else if (screen === 'dbedit') {
        bottom.push('');
        tuiHints([
            ['Ctrl+B', '反馈处理'], ['Ctrl+Y', '申诉处理'], ['Ctrl+M', '域名邮件'], ['Ctrl+Alt+E', '改密'],
            ['Ctrl+Alt+S', '永久封禁'], ['Ctrl+Alt+X', '解除封禁']
        ], cols - 1).forEach(function (ln) { bottom.push(ln); });
    }
    if (!TUI.prompt) {
        if (screen === 'main') {
            bottom.push('');
            bottom.push(sep);
            const cells = cols >= 92 ? [
                ['Ctrl+R', '在线房间'], ['Ctrl+L', '运行日志'], ['Ctrl+D', '数据库内容'], ['Ctrl+A', 'DeepSeek Key'],
                ['Ctrl+S', '备份数据库'], ['Ctrl+E', '编辑数据库'], ['Ctrl+I', '公告文件'], ['Ctrl+N', '停服公告'],
                ['Ctrl+B', '反馈'], ['Ctrl+Y', '申诉'], ['Ctrl+M', '邮件'], ['Ctrl+Q', '优雅退出']
            ] : [
                ['Ctrl+R', '房间'], ['Ctrl+L', '日志'], ['Ctrl+D', '数据库'], ['Ctrl+A', 'Key'],
                ['Ctrl+S', '备份'], ['Ctrl+E', '编辑'], ['Ctrl+I', '公告'], ['Ctrl+N', '停服'],
                ['Ctrl+B', '反馈'], ['Ctrl+Y', '申诉'], ['Ctrl+M', '邮件'], ['Ctrl+Q', '退出']
            ];
            tuiHints(cells, cols - 1).forEach(function (ln) { bottom.push(ln); });
        } else if (screen === 'bugs') {
            tuiHints([['1–9', '处理对应 Bug'], ['Esc', '返回'], ['Ctrl+Q', '退出']], cols - 1).forEach(function (ln) { bottom.push(ln); });
        } else if (screen === 'appeals') {
            tuiHints([['1–9', '处理对应申诉'], ['Esc', '返回'], ['Ctrl+Q', '退出']], cols - 1).forEach(function (ln) { bottom.push(ln); });
        } else if (screen === 'mail') {
        const mc = TUI.mailCfg || mailer.getConfig();
        addTitle('域名邮件发信设置', '域名读取自 data/domian.txt');
        const rowsM = [
            ['1', '网站域名', mc.domain || '(未填，按1设置)'],
            ['2', 'Resend API Key', mc.apiKey ? '已设置 re_****（推荐）' : '(未填，按2设置)'],
            ['3', '发件前缀', mc.fromLocal || 'noreply'],
            ['4', '发件人名称', mc.fromName || '狼人杀'],
            ['5', '备用SMTP中继', mc.relayHost || '(空=不用中继)'],
            ['6', '中继端口/SSL', (mc.relayPort || 465) + ' / ' + (mc.relaySecure ? 'SSL' : 'STARTTLS')],
            ['7', '中继账号/密码', mc.relayUser ? (mc.relayUser + ' (已配密码)') : '(未配)']
        ];
        rowsM.forEach(function (r) {
            body.push(B + '[' + r[0] + '] ' + vpad(r[1], 15) + X + ' ' + vcut(String(r[2]), Math.max(4, cols - 23)));
        });
        body.push('');
        vwrap('当前发件地址：' + (mc.from || '(域名未填)'), Math.max(6, cols - 1)).forEach(function (ln) { body.push((mc.from ? G : Y) + ln + X); });
        vwrap(mailer.isConfigured() ? ('当前发件：' + mc.from + '，通道：' + (mc.apiKey ? '443 HTTPS接口(Resend)' : mc.relayHost ? 'SMTP中继' : '25端口MX直发(Termux慎用)')) : '尚未在 data/domian.txt 填入有效域名，验证码暂存 data/mail-outbox.log。', Math.max(6, cols - 1)).forEach(function (ln) { body.push((mailer.isConfigured() ? G : Y) + ln + X); });
        vwrap('Termux+CF隧道提示：隧道只管网页不管邮件；手机流量常封25端口且CF代理下SPF不匹配，强烈建议填Resend API Key（在Cloudflare DNS加其DKIM记录即可）。', Math.max(6, cols - 1)).forEach(function (ln) { body.push(DIM + ln + X); });
    } else if (screen === 'update') {
            bottom.push('');
            bottom.push(sep);
            tuiHints([['Enter', '重新检查'], ['Ctrl+P', '拉取更新'], ['Esc', '返回主界面']], cols - 1).forEach(function (ln) { bottom.push(ln); });
        } else {
            bottom.push('');
            bottom.push(sep);
            tuiHints([['Esc', '返回主界面'], ['Ctrl+Q', '优雅退出']], cols - 1).forEach(function (ln) { bottom.push(ln); });
        }
    }
    const bodyMax = Math.max(3, rowsN - top.length - bottom.length);
    const addTitle = function (title, hint) {
        top.push(sep);
        if (!narrow && hint) {
            if (vwidth(title + '  ' + hint) + 2 <= cols) top.push(B + title + X + DIM + '  ' + hint + X);
            else { top.push(B + title + X); vwrap(hint, cols - 1).forEach(function (ln) { top.push(DIM + ln + X); }); }
        } else {
            top.push(B + title + X);
            if (hint) vwrap(hint, cols - 1).forEach(function (ln) { top.push(DIM + ln + X); });
        }
    };

    if (screen === 'main') {
        const online = onlineListNow();
        const rl = roomsListNow();
        top.push(sep);
        const plainStats = '在线 ' + online.length + ' 人  房间 ' + rl.length + '  举报 ' + (TUI.reportCount || 0) + '  申诉 ' + (TUI.appealCount || 0) + '  反馈 ' + (TUI.bugCount || 0);
        pushWrapped(top, plainStats, B);
        pushWrapped(top, 'DeepSeek ' + (getDS() ? '已接入' : '未接入') + '  邮件 ' + (mailer.isConfigured() ? '已配置' : '域名未配') + '  快捷键见底部', DIM);
        if ((TUI.bugCount || 0) > 0) {
            pushWrapped(top, '[!] 有 ' + TUI.bugCount + ' 条未处理 Bug 反馈（按 Ctrl+B 查看与发放称号）', R + B);
        }
        if (TUI.bugFlash && Date.now() - TUI.bugFlash < 30000) {
            pushWrapped(top, '[新提醒] 刚刚收到玩家 Bug 反馈，日志已保存到 buglog/', R + B);
        }
        body.push(B + '在线用户（' + online.length + '）' + X);
        if (!online.length) body.push(DIM + '  暂无在线用户' + X);
        const twoLine = cols < 48;
        online.slice(0, (twoLine ? 5 : 6)).forEach(function (u) {
            const where = u.roomId ? ('房间 ' + u.roomId) : '大厅';
            if (cols >= 68) {
                body.push('  ' + B + vpad(vcut(u.name, 16), 18) + X + DIM + '账号 ' + vcut(u.user, 16) + X + '  ' + where);
            } else if (!twoLine) {
                body.push('  ' + B + vpad(vcut(u.name, 12), 14) + X + DIM + '@' + vcut(u.user, 12) + X + '  ' + where);
            } else {
                body.push('  ' + B + vcut(u.name, Math.max(4, cols - 6)) + X);
                body.push(DIM + '  @' + vcut(u.user, Math.max(4, cols - 7)) + '  ' + where + X);
            }
        });
        if (online.length > (twoLine ? 10 : 8)) body.push(DIM + '  … 还有 ' + (online.length - (twoLine ? 10 : 8)) + ' 人' + X);
        body.push('');
        body.push(B + '当前房间（' + rl.length + '）' + X);
        if (!rl.length) body.push(DIM + '  暂无房间' + X);
        rl.slice(0, 6).forEach(function (r) {
            const names = r.players.map(p => (p.nickname || p.name) + (p.isBot ? '[bot]' : '')).join('、');
            const st = TUI_STATE_NAME[r.state] || r.state;
            if (cols >= 68) {
                body.push('  ' + C + r.id + X + '  ' + vpad(st, 10) + ' ' + r.count + '/' + r.max + '  ' + DIM + '房主 ' + (r.host || '无') + X + '  ' + vcut(names, Math.max(10, cols - 46)));
            } else {
                body.push('  ' + C + r.id + X + '  ' + st + '  ' + r.count + '/' + r.max);
                body.push(DIM + '    ' + vcut('房主 ' + (r.host || '无') + '  玩家：' + names, Math.max(8, cols - 5)) + X);
            }
        });
        if (rl.length > 6) body.push(DIM + '  … 共 ' + rl.length + ' 个房间，按 Ctrl+R 查看全部' + X);
        body.push('');
        body.push(B + '最新举报' + X);
        if (!TUI.reportsCache || !TUI.reportsCache.length) body.push(DIM + '  暂无待处理举报' + X);
        (TUI.reportsCache || []).slice(0, 3).forEach(function (r) {
            const who = (r.reporter_nick || '') + ' 举报 ' + (r.target_nick || '');
            if (cols >= 68) {
                body.push('  ' + R + '#' + r.id + X + ' ' + DIM + fmtClock(r.created_at) + X + ' ' + who + '：' + vcut(r.reason || '', Math.max(10, cols - 42)));
            } else {
                body.push('  ' + R + '#' + r.id + X + ' ' + DIM + fmtClock(r.created_at) + X + ' ' + vcut(who, Math.max(6, cols - 21)));
                vwrap('理由：' + (r.reason || '无'), Math.max(6, cols - 5)).forEach(function (ln) { body.push(DIM + '    ' + ln + X); });
            }
        });
        if (body.length > bodyMax) {
            body.length = Math.max(0, bodyMax - 1);
            body.push(DIM + '… 内容较多，放大窗口查看全部' + X);
        }
    } else if (screen === 'rooms') {
        const rl = roomsListNow();
        addTitle('在线房间（' + rl.length + '）', '↑↓ 滚动  Esc 返回');
        const flat = [];
        rl.forEach(function (r) {
            const st = TUI_STATE_NAME[r.state] || r.state;
            if (cols >= 68) flat.push(B + '房间 ' + r.id + X + '  ' + C + st + X + '  ' + r.count + '/' + r.max + ' 人  ' + DIM + '房主 ' + (r.host || '无') + X);
            else {
                flat.push(B + '房间 ' + r.id + X + '  ' + C + st + X + '  ' + r.count + '/' + r.max + ' 人');
                flat.push(DIM + '  房主 ' + vcut(r.host || '无', Math.max(4, cols - 8)) + X);
            }
            r.players.forEach(function (p, i) {
                const role = r.state === 'gameover' || !p.alive ? ' [' + (p.role || '?') + (p.alive ? '' : '，已出局') + ']' : '';
                flat.push('  ' + vcut((i + 1) + '. ' + (p.nickname || p.name) + (p.isBot ? ' [机器人]' : '') + role + (p.isConnected === false ? ' [掉线]' : ''), Math.max(8, cols - 3)));
            });
            flat.push('');
        });
        TUI.roomsScroll = Math.min(Math.max(0, TUI.roomsScroll || 0), Math.max(0, flat.length - bodyMax));
        flat.slice(TUI.roomsScroll, TUI.roomsScroll + bodyMax).forEach(function (x) { body.push(x); });
        if (!flat.length) body.push(DIM + '  暂无房间' + X);
    } else if (screen === 'logs') {
        const all = TUI.logsCache || [];
        addTitle('运行日志', '共 ' + all.length + ' 条  ↑↓ / PgUp PgDn 滚动  Esc 返回');
        const flat = [];
        all.forEach(function (e) {
            const color = (e.tag === 'Error' || e.tag === 'BUG') ? R : (e.tag === 'WARN' ? Y : (e.tag === 'Msg' ? C : DIM));
            if (!narrow) {
                flat.push(DIM + vpad(e.time || '--:--:--', 8) + X + color + vpad('[' + e.tag + ']', 8) + X + vcut(e.text, Math.max(8, cols - 18)));
            } else {
                flat.push(DIM + (e.time || '--:--:--') + X + ' ' + color + '[' + e.tag + ']' + X);
                vwrap(e.text, Math.max(6, cols - 3)).forEach(function (ln) { flat.push('  ' + ln); });
            }
        });
        const endI = Math.max(0, flat.length - (TUI.logScroll || 0));
        const startI = Math.max(0, endI - bodyMax);
        flat.slice(startI, endI).forEach(function (x) { body.push(x); });
        if (!flat.length) body.push(DIM + '  暂无日志' + X);
    } else if (screen === 'db') {
        addTitle('数据库内容', 'data/*.db  密码与大字段已隐藏  ↑↓ / PgUp PgDn 滚动  Esc 返回');
        const flat = [];
        if (TUI.dbLoading && !TUI.dbCache) flat.push(DIM + '正在读取数据库…' + X);
        (TUI.dbCache || []).forEach(function (db) {
            flat.push(B + '■ ' + vcut(db.file, Math.max(6, cols - 4)) + X);
            if (!narrow) flat.push(DIM + '  (' + db.name + ')' + X);
            db.tables.forEach(function (t) {
                flat.push('  ' + C + '▸ ' + vcut(t.name, Math.max(4, cols - 12)) + X + '  ' + DIM + t.count + ' 行' + X);
                if (!narrow) {
                    flat.push(DIM + '    字段：' + vcut(t.columns.join(', '), Math.max(6, cols - 12)) + X);
                } else {
                    vwrapWords('字段：' + t.columns.join(', '), Math.max(6, cols - 5)).forEach(function (ln) { flat.push(DIM + '    ' + ln + X); });
                }
                (t.rows || []).slice(0, narrow ? 2 : 4).forEach(function (row) {
                    const vals = t.columns.map(c => c + '=' + dbCellValue(c, row[c])).join('  ');
                    if (!narrow) flat.push('    ' + vcut(vals, Math.max(6, cols - 6)));
                    else vwrapWords(vals, Math.max(6, cols - 5)).forEach(function (ln) { flat.push('    ' + ln); });
                });
                if (t.count > (narrow ? 2 : 4)) flat.push(DIM + '    … 其余 ' + (t.count - (narrow ? 2 : 4)) + ' 行' + X);
            });
            flat.push('');
        });
        TUI.dbScroll = Math.min(Math.max(0, TUI.dbScroll || 0), Math.max(0, flat.length - bodyMax));
        flat.slice(TUI.dbScroll, TUI.dbScroll + bodyMax).forEach(function (x) { body.push(x); });
    } else if (screen === 'dbedit') {
        addTitle('数据库编辑', '已解锁，30 分钟内有效  ↑↓ 选择  Esc 返回');
        const users = TUI.usersCache || [];
        const sel = Math.max(0, Math.min(TUI.sel || 0, Math.max(0, users.length - 1)));
        const flat = [];
        if (cols >= 76) {
            users.forEach(function (u, i) {
                const line = '#' + String(u.id).padStart(2, ' ') + ' ' + vpad(vcut(u.username, 16), 18)
                    + vpad(vcut(u.nickname || u.username, 14), 16)
                    + ' ' + (u.wins || 0) + '胜/' + (u.total_games || 0) + '场  金' + (u.gold || 0)
                    + (u.banned ? '  ' + R + '[已封禁]' + X : '')
                    + (u.is_admin ? '  ' + DIM + '[管理员]' + X : '');
                const clean = '#' + String(u.id).padStart(2, ' ') + ' ' + vpad(vcut(u.username, 16), 18) + vpad(vcut(u.nickname || u.username, 14), 16) + ' ' + (u.wins || 0) + '胜/' + (u.total_games || 0) + '场  金' + (u.gold || 0) + (u.banned ? '  [已封禁]' : '') + (u.is_admin ? '  [管理员]' : '');
                flat.push({ idx: i, line: i === sel ? INV + vpad(vcut(clean, cols - 2), cols - 2) + X : ' ' + line });
            });
        } else {
            users.forEach(function (u, i) {
                const tags = (u.is_admin ? ' [管理员]' : '') + (u.banned ? ' [已封禁]' : '');
                const l1 = '#' + String(u.id).padStart(2, ' ') + ' ' + vcut(u.nickname || u.username, Math.max(4, cols - 18)) + ' (' + vcut(u.username, 12) + ')' + tags;
                const l2 = '    ' + (u.wins || 0) + '胜/' + (u.total_games || 0) + '场  金币 ' + (u.gold || 0);
                [l1, l2].forEach(function (t) {
                    flat.push({ idx: i, line: i === sel ? INV + vpad(vcut(t, cols - 2), cols - 2) + X : '  ' + vcut(t, cols - 2) });
                });
            });
        }
        if (!users.length) body.push(DIM + '  暂无账号' + X);
        let off = TUI.editScroll || 0;
        const first = flat.findIndex(x => x.idx === sel);
        let last = first;
        for (let k = flat.length - 1; k >= 0; k--) { if (flat[k].idx === sel) { last = k; break; } }
        if (first >= 0) {
            if (first < off) off = first;
            if (last >= off + bodyMax) off = last - bodyMax + 1;
        }
        off = Math.max(0, Math.min(off, Math.max(0, flat.length - bodyMax)));
        TUI.editScroll = off;
        flat.slice(off, off + bodyMax).forEach(function (x) { body.push(x.line); });
    } else if (screen === 'update') {
        addTitle('检查更新', 'Ctrl+P 拉取　Esc 返回');
        const u = TUI.update || {};
        const lab = function (k) { return '  ' + DIM + vpad(k, 6) + X; };
        body.push(lab('仓库') + UPDATE_REPO);
        body.push(lab('本机') + 'VERSION ' + B + VERSION + X
            + (u.local ? DIM + '　提交 ' + u.local.sha + (u.local.date ? '　' + u.local.date : '') + X : DIM + '　压缩包部署' + X));
        const rv = u.version ? (B + u.version + X) : (DIM + '—' + X);
        const rc = u.remote ? (DIM + '　提交 ' + u.remote.sha + (u.remote.date ? '　' + u.remote.date : '') + X) : '';
        body.push(lab('远端') + 'VERSION ' + rv + rc);
        if (u.remote && u.remote.msg) body.push('        ' + DIM + vcut(u.remote.msg, Math.max(10, cols - 9)) + X);
        body.push('');
        if (u.status === 'checking') body.push(DIM + '  正在读取远端 VERSION…' + X);
        else if (u.status === 'latest') body.push('  ' + G + '●' + X + ' 已是最新' + DIM + '　版本号相同' + X);
        else if (u.status === 'behind') body.push('  ' + Y + '●' + X + ' 有新版本 ' + u.version + DIM + '　高于本机 ' + VERSION + '，按 Ctrl+P 拉取' + X);
        else if (u.status === 'ahead') body.push('  ' + DIM + '●' + X + ' 本地更新' + DIM + '　本机 ' + VERSION + ' 高于远端 ' + u.version + '，尚未发布' + X);
        else if (u.status === 'noversion') body.push('  ' + Y + '●' + X + ' 无法比较' + DIM + '　远端没有 VERSION 文件，仅显示最新提交' + X);
        else if (u.status === 'error') body.push('  ' + R + '●' + X + ' 检查失败' + DIM + '　' + vcut(u.error || '稍后再试', Math.max(10, cols - 14)) + X);
        else body.push(DIM + '  尚未检查' + X);
        body.push('');
        body.push(DIM + '  只比较 VERSION 里的版本号大小，拉取走快进合并' + X);
        body.push(DIM + '  更新后如依赖有变化，执行 npm install，再重启服务' + X);
    } else if (screen === 'bugs') {
        addTitle('Bug 反馈（buglog/）', '未处理优先  数字键 1-9 选择  Esc 返回');
        const list = TUI.bugCache || [];
        if (!list.length) body.push(DIM + '  暂无未处理 Bug 反馈' + X);
        list.slice(0, 9).forEach(function (it, i) {
            pushWrapped(body, (i + 1) + '. #' + it.id + ' ' + it.username + ' 房间 ' + (it.room_id || '-') + '  ' + fmtClock(it.created_at), R);
            vwrap('   ' + (it.description || ''), Math.max(6, cols - 3)).forEach(function (ln) { body.push(ln); });
            body.push(DIM + '   日志：' + (it.log_name || '') + '  查实发「细心的猎人」输入 y，驳回输入 n' + X);
        });
    } else if (screen === 'appeals') {
        addTitle('封禁申诉', '数字键 1-9 处理  通过会自动解封  Esc 返回');
        const list = TUI.appealsCache || [];
        if (!list.length) body.push(DIM + '  暂无待处理申诉' + X);
        list.slice(0, 9).forEach(function (it, i) {
            body.push(B + (i + 1) + '. #' + it.id + ' ' + it.username + X + ' ' + DIM + fmtClock(it.created_at) + X);
            vwrap('   ' + (it.reason || ''), Math.max(6, cols - 3)).forEach(function (ln) { body.push(ln); });
        });
    } else if (screen === 'mail') {
        const mc = TUI.mailCfg || mailer.getConfig();
        addTitle('QQ 邮件 SMTP 设置', '按数字键修改字段，保存后即时生效');
        const rowsM = [
            ['1', 'SMTP 服务器', mc.host],
            ['2', '端口', String(mc.port)],
            ['3', 'SMTP 账号', mc.user || '(未填)'],
            ['4', '授权码', mc.pass ? '••••••（已保存）' : '(未填)'],
            ['5', '发件邮箱', mc.from || '(未填)'],
            ['6', '发件人名称', mc.fromName || '狼人杀']
        ];
        rowsM.forEach(function (r) {
            body.push(B + '[' + r[0] + '] ' + vpad(r[1], 12) + X + ' ' + vcut(String(r[2]), Math.max(4, cols - 20)));
        });
        body.push('');
        vwrap('当前状态：' + (mailer.isConfigured() ? '已配置 SMTP，会真实发送邮件到 QQ邮箱' : '未配置完整 SMTP，验证码会写入 data/mail-outbox.log 方便测试'), Math.max(6, cols - 1)).forEach(function (ln) { body.push((mailer.isConfigured() ? G : Y) + ln + X); });
        vwrap('QQ 邮箱需在设置中开启 SMTP 服务并获取授权码（不是 QQ 登录密码），服务器一般填 smtp.qq.com，端口 465。', Math.max(6, cols - 1)).forEach(function (ln) { body.push(DIM + ln + X); });
    } else if (screen === 'notice') {
        addTitle('公告文件 notice.txt', '直接输入编辑，Enter 换行  [Ctrl+S] 保存  [Esc] 取消');
        const lines = vwrap(String(TUI.noticeText || ''), Math.max(6, cols - 2));
        if (lines.length) lines[lines.length - 1] += '▌';
        lines.slice(Math.max(0, lines.length - bodyMax)).forEach(function (ln) { body.push(ln); });
    }

    const out = top.concat(body.slice(0, bodyMax), bottom).slice(0, rowsN).join('\n');
    try { process.stdout.write('\x1b[?25l\x1b[2J\x1b[H' + out); } catch (e) { }
}

function tuiMessage(text) {
    TUI.message = String(text || '');
    if (TUI.active) tuiRender();
    clearTimeout(TUI.msgTimer);
    TUI.msgTimer = setTimeout(function () { TUI.message = ''; if (TUI.active) tuiRender(); }, 4000);
}

function tuiSelectedUser() {
    const users = TUI.usersCache || [];
    if (!users.length) return null;
    const i = Math.max(0, Math.min(TUI.sel || 0, users.length - 1));
    return users[i];
}

function tuiPromptSubmit() {
    const pr = TUI.prompt;
    if (!pr) return;
    TUI.prompt = null;
    if (pr.type === 'apikey') {
        if (!setDeepSeekKey(pr.value)) return tuiMessage('写入 Key 文件失败');
        tuiMessage(pr.value ? 'DeepSeek API Key 已更新' : 'DeepSeek API Key 已清空');
    } else if (pr.type === 'dbauth') {
        db.get("SELECT password FROM users WHERE username = 'admin'", [], function (e, row) {
            if (e || !row) return tuiMessage('读取管理员账号失败');
            let ok = false;
            try {
                ok = String(row.password || '').startsWith('$2')
                    ? bcrypt.compareSync(pr.value, row.password)
                    : String(row.password || '') === pr.value;
            } catch (e2) { ok = false; }
            if (!ok) { tuiRender(); return tuiMessage('管理员密码不正确'); }
            TUI.dbAuthUntil = Date.now() + 30 * 60 * 1000;
            TUI.screen = 'dbedit';
            TUI.sel = 0;
            TUI.editScroll = 0;
            tuiRefreshCache();
            tuiMessage('数据库编辑已解锁 30 分钟');
        });
    } else if (pr.type === 'newpwd') {
        setUserPassword(pr.username, pr.value, function (ok, msg) {
            tuiMessage(msg);
            tuiRefreshCache();
        });
    } else if (pr.type === 'confirm_delete') {
        deleteUserByName(pr.username, function (ok, msg) {
            tuiMessage(msg);
            tuiRefreshCache();
        });
    } else if (pr.type === 'appeal_action') {
        const v = String(pr.value || '').trim().toLowerCase();
        if (v === 'y') handleAppeal(pr.id, true, '申诉通过，已解除封禁', function (ok, msg) { tuiMessage(msg); tuiRefreshCache(); });
        else if (v === 'n') handleAppeal(pr.id, false, '申诉未通过，维持封禁', function (ok, msg) { tuiMessage(msg); tuiRefreshCache(); });
        else tuiMessage('请输入 y 或 n');
    } else if (pr.type === 'bug_action') {
        const v = String(pr.value || '').trim().toLowerCase();
        if (v === 'y') resolveBugReport(pr.id, true, function (ok, msg) { tuiMessage(msg); tuiRefreshCache(); });
        else if (v === 'n') resolveBugReport(pr.id, false, function (ok, msg) { tuiMessage(msg); tuiRefreshCache(); });
        else tuiMessage('请输入 y 或 n');
    } else if (pr.type === 'mail_field') {
        if (pr.field === 'domain') { mailer.saveDomain(pr.value); TUI.mailCfg = mailer.getConfig(); tuiMessage('已写入 data/domian.txt：' + TUI.mailCfg.domain); if (TUI.active) tuiRender(); return; }
        mailer.saveConfig({ [pr.field]: pr.value });
        TUI.mailCfg = mailer.getConfig();
        tuiMessage('已保存邮件设置：' + pr.field);
    }
    if (TUI.active) tuiRender();
}

function tuiConfirmRun(key) {
    if (key === 'n') {
        if (getShutdown()) { cancelShutdown(); tuiMessage('已取消停服公告，服务器恢复正常'); }
        else { beginShutdown(10); tuiMessage('已发布公告：十分钟后停服，全部重定向到 ./fix/fix.html'); }
    }
}

function tuiEsc() {
    if (TUI.prompt) { TUI.prompt = null; return; }
    if (TUI.screen === 'main') { tuiMessage('按 Ctrl+Q 可以优雅退出'); return; }
    TUI.screen = 'main';
    TUI.message = '';
}

function tuiCtrl(letter) {
    const screen = TUI.screen;
    /* 危险操作二次确认：五秒内再按同一个键才执行，其它键即取消 */
    const ask = TUI.ask;
    TUI.ask = null;
    if (ask && ask.key === letter && Date.now() <= ask.until) {
        if (ask.key === 'q') return gracefulQuit('终端 Ctrl+Q 优雅退出（已二次确认）');
        if (ask.key === 'n') { tuiConfirmRun('n'); return; }
    }
    if (letter === 'q') {
        TUI.ask = { key: 'q', until: Date.now() + 5000 };
        tuiMessage('再按一次 Ctrl+Q 确认退出服务器，其它键取消');
        return;
    }
    if (TUI.prompt) return;
    if (screen === 'notice') {
        if (letter === 's') {
            try {
                fs.writeFileSync(NOTICE_FILE, String(TUI.noticeText || ''));
                log('INFO', '管理员在终端修改了公告文件 notice.txt');
                TUI.message = '公告已保存';
                TUI.screen = 'main';
            } catch (e) { tuiMessage('保存失败：' + e.message); }
            return;
        }
        if (letter === 'i') { TUI.screen = 'main'; return; }
        return;
    }
    if (letter === 'b') { tuiRefreshCache(); TUI.screen = 'bugs'; return; }
    if (letter === 'y') { tuiRefreshCache(); TUI.screen = 'appeals'; return; }
    if (letter === 'm') { TUI.mailCfg = mailer.getConfig(); TUI.screen = 'mail'; return; }
    if (letter === 'u') {
        const again = TUI.screen === 'update';
        TUI.screen = 'update';
        updateCheck(again);
        if (TUI.active) tuiRender();
        return;
    }
    if (letter === 'p') {
        if (TUI.screen === 'update') updatePull();
        return;
    }
    if (letter === 'r') {
        TUI.screen = 'rooms'; TUI.roomsScroll = 0; return;
    }
    if (letter === 'l') {
        tuiLoadLogs(); TUI.screen = 'logs'; return;
    }
    if (letter === 'd') {
        TUI.screen = 'db'; TUI.dbScroll = 0; tuiLoadDb(); return;
    }
    if (letter === 'a') {
        TUI.prompt = { type: 'apikey', label: 'DeepSeek API Key（留空则清空）：', value: '', hint: 'Enter 保存　Esc 取消' };
        return;
    }
    if (letter === 's') {
        backupDatabases(function (out) {
            if (!out.length) return tuiMessage('备份失败，查看日志');
            tuiMessage('已备份 ' + out.length + ' 个数据库文件 [data/*.bak]');
        });
        return;
    }
    if (letter === 'e') {
        if (TUI.dbAuthUntil && TUI.dbAuthUntil > Date.now()) {
            TUI.screen = 'dbedit'; TUI.sel = 0; TUI.editScroll = 0; tuiRefreshCache(); return;
        }
        TUI.prompt = { type: 'dbauth', label: '请输入管理员密码：', value: '', mask: true, hint: '验证通过后可编辑数据库　Esc 取消' };
        return;
    }
    if (letter === 'n') {
        if (getShutdown()) {
            TUI.ask = { key: 'n', until: Date.now() + 5000 };
            tuiMessage('再按一次 Ctrl+N 确认取消停服公告，其它键取消');
            return;
        }
        TUI.ask = { key: 'n', until: Date.now() + 5000 };
        tuiMessage('再按一次 Ctrl+N 确认发布停服公告，十分钟后全部访问跳转维护页');
        return;
    }
    if (letter === 'i') {
        try { TUI.noticeText = fs.readFileSync(NOTICE_FILE, 'utf8'); } catch (e) { TUI.noticeText = ''; }
        TUI.screen = 'notice';
        return;
    }
}

function tuiCtrlAlt(letter) {
    if (TUI.screen !== 'dbedit' || TUI.prompt) return;
    if (!TUI.dbAuthUntil || TUI.dbAuthUntil < Date.now()) { TUI.screen = 'main'; return tuiMessage('数据库编辑授权已过期，请重新验证'); }
    const u = tuiSelectedUser();
    if (!u) return;
    if (letter === 'd') {
        TUI.prompt = { type: 'confirm_delete', username: u.username, label: '确认删除账号 ' + u.username + '？Enter 确认　Esc 取消', value: '', hint: '删除后无法恢复' };
    } else if (letter === 'e') {
        TUI.prompt = { type: 'newpwd', username: u.username, label: '为 ' + u.username + ' 设置新密码（4-32 位）：', value: '', hint: 'Enter 保存　Esc 取消' };
    } else if (letter === 's') {
        setUserBanned(u.username, true, function (ok, msg) { tuiMessage(msg); tuiRefreshCache(); });
    } else if (letter === 'x') {
        setUserBanned(u.username, false, function (ok, msg) { tuiMessage(msg); tuiRefreshCache(); });
    }
}

function tuiInputMove(delta) {
    const screen = TUI.screen;
    if (screen === 'dbedit') {
        const users = TUI.usersCache || [];
        TUI.sel = Math.max(0, Math.min(users.length - 1, (TUI.sel || 0) + delta));
    } else if (screen === 'logs') {
        const max = (TUI.logsCache || []).length * (process.stdout.columns < 68 ? 3 : 1);
        TUI.logScroll = Math.max(0, Math.min(max - 1, (TUI.logScroll || 0) - delta));
    } else if (screen === 'db') {
        TUI.dbScroll = Math.max(0, (TUI.dbScroll || 0) + delta);
    } else if (screen === 'rooms') {
        TUI.roomsScroll = Math.max(0, (TUI.roomsScroll || 0) + delta);
    }
}


function tuiQuickKey(ch) {
    if (TUI.screen === 'bugs' && ch >= '1' && ch <= '9') {
        const it = (TUI.bugCache || [])[Number(ch) - 1];
        if (it) TUI.prompt = { type: 'bug_action', id: it.id, label: '处理 Bug #' + it.id + '：输入 y（查实并发放称号）或 n（关闭）：', value: '', hint: 'Enter 确认  Esc 取消' };
    } else if (TUI.screen === 'appeals' && ch >= '1' && ch <= '9') {
        const it = (TUI.appealsCache || [])[Number(ch) - 1];
        if (it) TUI.prompt = { type: 'appeal_action', id: it.id, label: '处理申诉 #' + it.id + '：输入 y（解封）或 n（驳回）：', value: '', hint: 'Enter 确认  Esc 取消' };
    } else if (TUI.screen === 'mail' && ch >= '1' && ch <= '7') {
        const mc = TUI.mailCfg || mailer.getConfig();
        const defs = {
            '1': ['domain', '网站域名（写入 data/domian.txt）', mc.domain],
            '2': ['mail_api_key', 'Resend API Key（输入 re_ 开头密钥，留空清除）', mc.apiKey],
            '3': ['from_local', '发件前缀（默认 noreply）', mc.fromLocal],
            '4': ['smtp_from_name', '发件人显示名称', mc.fromName],
            '5': ['smtp_host', '备用SMTP中继地址（留空清除）', mc.relayHost],
            '6': ['smtp_port', '中继端口（465 SSL 或 587）', String(mc.relayPort || 465)],
            '7': ['smtp_user', '中继账号', mc.relayUser]
        };
        const d = defs[ch];
        TUI.prompt = { type: 'mail_field', field: d[0], label: d[1] + '：', value: d[2] || '', hint: 'Enter 保存  Esc 取消' };
    }
}

function tuiHandleChunk(buf) {
    let i = 0;
    while (i < buf.length) {
        const b = buf[i];
        if (b === 0x1b) {
            if (i + 1 < buf.length && (buf[i + 1] === 0x5b || buf[i + 1] === 0x4f)) {
                const rest = buf.slice(i).toString('ascii');
                let m = /^\x1b[[O][0-9;]*?([ABCDHF])/.exec(rest);
                if (m) {
                    if (m[1] === 'A') tuiInputMove(-1);
                    else if (m[1] === 'B') tuiInputMove(1);
                    i += m[0].length; continue;
                }
                m = /^\x1b\[(5|6)~/.exec(rest);
                if (m) {
                    const step = parseInt((process.stdout.rows || 30) * 0.6, 10);
                    tuiInputMove(m[1] === '5' ? -step : step);
                    i += m[0].length; continue;
                }
                m = /^\x1b\[[0-9;]*~?[A-Za-z]?/.exec(rest);
                i += (m && m[0].length) ? m[0].length : 1; continue;
            }
            if (i + 1 < buf.length && buf[i + 1] >= 1 && buf[i + 1] <= 26) {
                const ch = String.fromCharCode(64 + buf[i + 1]).toLowerCase();
                tuiCtrlAlt(ch);
                i += 2; continue;
            }
            tuiEsc();
            i++; continue;
        }
        if (b === 0x0d || b === 0x0a) {
            if (TUI.prompt) tuiPromptSubmit();
            else if (TUI.screen === 'notice') TUI.noticeText = String(TUI.noticeText || '') + '\n';
            else if (TUI.screen === 'update') updateCheck(true);
            i++; continue;
        }
        if (b === 0x7f || b === 0x08) {
            if (TUI.prompt) TUI.prompt.value = TUI.prompt.value.slice(0, -1);
            else if (TUI.screen === 'notice') {
                const arr = Array.from(String(TUI.noticeText || ''));
                arr.pop();
                TUI.noticeText = arr.join('');
            }
            i++; continue;
        }
        if (b === 0x09) { i++; continue; }
        if (b <= 0x1a) {
            const ch = String.fromCharCode(96 + b);
            tuiCtrl(ch);
            i++; continue;
        }
        let j = i;
        while (j < buf.length && buf[j] !== 0x1b && buf[j] > 0x1a && buf[j] !== 0x7f && buf[j] !== 0x08 && buf[j] !== 0x0d && buf[j] !== 0x0a) j++;
        const txt = buf.slice(i, j).toString('utf8');
        if (TUI.prompt) TUI.prompt.value += txt;
        else if (TUI.screen === 'notice') TUI.noticeText = String(TUI.noticeText || '') + txt;
        else if (TUI.screen === 'bugs' || TUI.screen === 'appeals' || TUI.screen === 'mail') txt.trim().split('').forEach(tuiQuickKey);
        i = j > i ? j : i + 1;
    }
    if (TUI.active) {
        if (TUI.renderTimer) clearTimeout(TUI.renderTimer);
        TUI.renderTimer = setTimeout(function () { TUI.renderTimer = null; tuiRender(); }, 40);
    }
}

function startTUI() {
    if (TUI.active) return;
    TUI.active = true;
    TUI.screen = 'main';
    TUI.sel = 0;
    TUI.logScroll = 0;
    TUI.dbScroll = 0;
    TUI.roomsScroll = 0;
    TUI.logsCache = [];
    TUI.dbCache = null;
    TUI.usersCache = [];
    TUI.reportsCache = [];
    TUI.reportCount = 0;
    TUI.update = TUI.update || { status: 'idle' };
    TUI.render = tuiRender;
    TUI.schedule = function () {
        if (TUI.renderTimer) return;
        TUI.renderTimer = setTimeout(function () { TUI.renderTimer = null; tuiRender(); }, 80);
    };
    TUI.refresh = setInterval(function () {
        if (!TUI.active) return;
        tuiRefreshCache();
        if (TUI.screen === 'logs') tuiLoadLogs();
        if (TUI.screen === 'dbedit' && TUI.dbAuthUntil && TUI.dbAuthUntil < Date.now()) {
            TUI.screen = 'main';
            tuiMessage('数据库编辑授权已过期');
        }
    }, 1500);
    if (TUI.refresh.unref) TUI.refresh.unref();
    tuiRefreshCache();
    try {
        process.stdin.setRawMode(true);
        process.stdin.resume();
        process.stdin.setEncoding('latin1');
    } catch (e) { }
    process.stdin.on('data', function (chunk) {
        let buf;
        if (Buffer.isBuffer(chunk)) buf = chunk;
        else if (typeof chunk === 'string') buf = Buffer.from(chunk, 'latin1');
        else buf = Buffer.from(String(chunk), 'latin1');
        tuiHandleChunk(buf);
    });
    process.stdout.on('resize', function () { tuiRender(); });
    process.on('exit', function () {
        try { if (process.stdin.isTTY) process.stdin.setRawMode(false); } catch (e) { }
        try { process.stdout.write('\x1b[?25h\x1b[0m\n'); } catch (e) { }
    });
    tuiRender();
    setTimeout(function () { if (TUI.active) updateCheck(false); }, 2500);
    const tick = setInterval(function () { if (TUI.active) tuiRender(); }, 1000);
    if (tick.unref) tick.unref();
}


    return { startTUI: startTUI, tuiRender: tuiRender, tuiRefreshCache: tuiRefreshCache };
};
