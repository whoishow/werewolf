/**
 * server/logs.js · 日志模块
 *
 * 负责三件事：
 *   1. 终端与控制台的运行日志（log 函数）
 *   2. 写入 wolf.log 文件，方便事后排查
 *   3. 每个房间的对局日志（log/房间号_启动时间.log）和反馈日志目录（buglog/）
 *
 * 新手改动点：想调整日志颜色、对局日志的文件名规则，都在这个文件里。
 */

'use strict';

const fs = require('fs');
const path = require('path');

/* 终端里不同日志标签的颜色，只影响控制台显示 */
const LOG_COLOR = {
    BUG:   '\x1b[31m',
    INFO:  '\x1b[90m',
    LOGIN: '\x1b[32m',
    SIGN:  '\x1b[32m',
    Msg:   '\x1b[34m',
    WARN:  '\x1b[33m',
    Error: '\x1b[31m'
};

const ROLE_LOG_COLORS = [
    ['狼人',   '\x1b[31m'],
    ['狼王',   '\x1b[91m'],
    ['平民',   '\x1b[32m'],
    ['预言家', '\x1b[35m'],
    ['猎人',   '\x1b[33m'],
    ['守卫',   '\x1b[34m'],
    ['女巫',   '\x1b[38;5;110m']
];

function createLogs(options) {
    const ROOT = options.root;
    const shared = options.shared || {};

    const logStream = fs.createWriteStream(path.join(ROOT, 'wolf.log'), { flags: 'a' });

    /* 终端界面状态：TUI 打开时日志不再直接打到终端，而是交给 TUI 渲染 */
    const TUI = { active: false, logs: [], dirty: false, schedule: null, message: '', refresh: null, render: null };

    const GAME_LOG_DIR = path.join(ROOT, 'log');
    const BUG_LOG_DIR = path.join(ROOT, 'buglog');
    try {
        fs.mkdirSync(GAME_LOG_DIR, { recursive: true });
        fs.mkdirSync(BUG_LOG_DIR, { recursive: true });
    } catch (e) { }

    function stamp() {
        const d = new Date();
        const p = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ` +
               `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }

    function stamp14(ts) {
        const d = new Date(ts || Date.now());
        const p = n => String(n).padStart(2, '0');
        return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
    }

    /* 让日志里的角色名带上颜色，便于一眼分辨身份 */
    function paintRoleNames(text) {
        let out = String(text);
        ROLE_LOG_COLORS.forEach(function (pair) {
            out = out.split(pair[0]).join(pair[1] + pair[0] + '\x1b[0m');
        });
        return out;
    }

    /* 房间号出现在日志里时，把房主昵称也加粗显示 */
    function ownerNamesIn(text) {
        try {
            const rooms = shared.rooms || {};
            const names = [];
            (text.match(/\d{6}/g) || []).forEach(id => {
                const room = rooms[id];
                if (room && room.players && room.players[0] && room.players[0].name) {
                    names.push(room.players[0].name);
                }
            });
            return names.filter(n => text.indexOf(n) > -1);
        } catch (e) { return []; }
    }

    function log(tag, text) {
        const body = String(text).replace(/\r?\n/g, '\\n');
        if (!body.trim()) return;
        if (/^[=\-_*~#·—─+]{3,}$/.test(body.trim())) return;

        const label = `[${String(tag)}]`;
        const line = `${label} ${stamp()} ${body}`;

        TUI.logs.push({ tag: String(tag), time: stamp(), text: body });
        if (TUI.logs.length > 800) TUI.logs.shift();

        if (TUI.active) {
            TUI.dirty = true;
            if (TUI.schedule) TUI.schedule();
            logStream.write(line + '\n');
            return;
        }
        if (process.stdout.isTTY) {
            let colored = paintRoleNames(body);
            ownerNamesIn(body).forEach(name => {
                if (ROLE_LOG_COLORS.some(pair => name.indexOf(pair[0]) >= 0)) return;
                colored = colored.split(name).join(`\x1b[1m${name}\x1b[0m`);
            });
            process.stdout.write(`${LOG_COLOR[tag] || ''}${label}\x1b[0m ${stamp()} ${colored}\n`);
        } else {
            process.stdout.write(line + '\n');
        }
        logStream.write(line + '\n');
    }

    /* 对局日志：每个房间一个文件，文件名是「房间号_启动时间.log」 */
    function writeRoomLogLine(roomId, line) {
        const rooms = shared.rooms || {};
        const room = rooms[roomId];
        let fn = room && room.logName;
        if (!fn || !/^\d{4,8}_\d{14}\.log$/.test(fn)) {
            fn = String(roomId) + '_' + stamp14(Date.now()) + '.log';
            if (room) room.logName = fn;
        }
        fs.appendFile(path.join(GAME_LOG_DIR, fn), line + '\n', () => { });
    }

    function findRoomLogFile(roomId, preferredName) {
        if (preferredName && /^\d{4,8}_\d{14}\.log$/.test(preferredName)) {
            const p = path.join(GAME_LOG_DIR, preferredName);
            if (fs.existsSync(p)) return p;
        }
        let files = [];
        try {
            files = fs.readdirSync(GAME_LOG_DIR).filter(f => f.indexOf(String(roomId) + '_') === 0 && /\.log$/.test(f)).sort();
        } catch (e) { }
        return files.length ? path.join(GAME_LOG_DIR, files[files.length - 1]) : '';
    }

    return { TUI, log, stamp, stamp14, paintRoleNames, GAME_LOG_DIR, BUG_LOG_DIR, writeRoomLogLine, findRoomLogFile };
}

module.exports = createLogs;
