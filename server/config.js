/**
 * server/config.js · 路径与赛季配置
 *
 * 数据库放在 data/ 下，赛季按 30 天一轮，起始时间写在 run.ini 里。
 * 新手只需要知道：换目录、改赛季长度，改这个文件即可。
 */

'use strict';

const fs = require('fs');
const path = require('path');

module.exports = function createConfig(root) {
    const ROOT = root;
    const DB_DIR = path.join(ROOT, 'data');
    try { fs.mkdirSync(DB_DIR, { recursive: true }); } catch (e) { }

    const DB_ACCOUNTS = path.join(DB_DIR, 'accounts.db');
    const DB_AVATARS = path.join(DB_DIR, 'avatars.db');
    const DB_SOCIAL = path.join(DB_DIR, 'social.db');
    const DB_CHAT = path.join(DB_DIR, 'chat.db');
    const LEGACY_DB = path.join(ROOT, 'game.db');
    const RUN_INI = path.join(ROOT, 'run.ini');
    const SEASON_MS = 30 * 24 * 3600 * 1000;

    let RUN_CREATED = 0;
    function initRunIni() {
        try {
            const txt = fs.readFileSync(RUN_INI, 'utf8');
            const m = /created=(\d+)/.exec(txt);
            if (m) { RUN_CREATED = parseInt(m[1], 10); return; }
        } catch (e) { }
        let t = Date.now();
        try {
            const st = fs.statSync(RUN_INI);
            t = Math.floor(st.birthtimeMs || st.mtimeMs || t);
        } catch (e) { }
        RUN_CREATED = t;
        try { fs.writeFileSync(RUN_INI, 'created=' + RUN_CREATED + '\n'); } catch (e) { }
    }
    initRunIni();

    function seasonIndexAt(ts) {
        if (!ts || ts < RUN_CREATED) return 1;
        return Math.floor((ts - RUN_CREATED) / SEASON_MS) + 1;
    }

    return {
        DB_DIR, DB_ACCOUNTS, DB_AVATARS, DB_SOCIAL, DB_CHAT, LEGACY_DB, RUN_INI,
        SEASON_MS,
        /* 首次启动时间戳，赛季与首页统计都会用到 */
        get RUN_CREATED() { return RUN_CREATED; },
        seasonIndexAt,
        currentSeason: function () { return 'M' + seasonIndexAt(Date.now()); },
        seasonStartMs: function (idx) { return RUN_CREATED + (Math.max(1, idx) - 1) * SEASON_MS; }
    };
};
