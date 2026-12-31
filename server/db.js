/**
 * server/db.js · 数据库层
 *
 * 这个文件只和数据库打交道：建立连接、建表、写队列、成就判定。
 * 其他文件里看到的 db / adb / sdb / cdb 就是这里导出的四个库：
 *   db  账号与战绩（accounts.db）
 *   adb 头像数据（avatars.db）
 *   sdb 好友与私信（social.db）
 *   cdb 聊天与对局日志（chat.db）
 *
 * 新手改动点：加字段就改 upgradeSchema，加统计就改 refreshAchievements。
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

module.exports = function createDatabases(options) {
    const log = options.log;
    const ACHIEVEMENTS = options.achievements;
    const seasonIndexAt = options.seasonIndexAt;
    const storeLib = options.store;
    const DB_DIR = options.DB_DIR;
    const DB_ACCOUNTS = options.DB_ACCOUNTS;
    const DB_AVATARS = options.DB_AVATARS;
    const DB_SOCIAL = options.DB_SOCIAL;
    const DB_CHAT = options.DB_CHAT;
    const LEGACY_DB = options.LEGACY_DB;

    function upgradeSchema() {
    db.all("PRAGMA table_info(users)", [], (e0, cols) => {
        const have = {};
        (cols || []).forEach(c => { have[c.name] = 1; });
        const adds = [
            ['exp', 'INTEGER DEFAULT 0'],
            ['gold', 'INTEGER DEFAULT 0'],
            ['title', "TEXT DEFAULT ''"],
            ['namecard', "TEXT DEFAULT ''"],
            ['play_seconds', 'INTEGER DEFAULT 0'],
            ['banned', 'INTEGER DEFAULT 0'],
            ['achievements', "TEXT DEFAULT ''"],
            ['sec_q', "TEXT DEFAULT ''"],
            ['sec_a', "TEXT DEFAULT ''"],
            ['qq', "TEXT DEFAULT ''"],
            ['ban_until', "INTEGER DEFAULT 0"],
            ['ban_reason', "TEXT DEFAULT ''"],
            ['device_fp', "TEXT DEFAULT ''"],
            ['last_login_ip', "TEXT DEFAULT ''"],
            ['login_skip_left', "INTEGER DEFAULT 5"],
            ['auto_skip_login', "INTEGER DEFAULT 0"],
            ['deleted_at', "INTEGER DEFAULT 0"]
        ];
        let i = 0;
        const nextAdd = () => {
            if (i >= adds.length) return afterUsers();
            const pair = adds[i++];
            if (have[pair[0]]) return nextAdd();
            db.run("ALTER TABLE users ADD COLUMN " + pair[0] + " " + pair[1], () => nextAdd());
        };
        const afterUsers = () => {
            db.run("CREATE TABLE IF NOT EXISTS user_items(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, item_id TEXT, bought_at INTEGER)", () => {
                db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_user_item ON user_items(username, item_id)", () => {
                    db.all("PRAGMA table_info(match_history)", [], (e2, mcols) => {
                        const hasSeason = (mcols || []).some(c => c.name === 'season');
                        const go = () => {
                            sdb.run("CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY AUTOINCREMENT, reporter TEXT, reporter_nick TEXT, target TEXT, target_nick TEXT, room_id TEXT, reason TEXT, created_at INTEGER, status TEXT DEFAULT 'open')", () => { });
                            sdb.run("CREATE TABLE IF NOT EXISTS ban_appeals(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, nickname TEXT, reason TEXT, contact TEXT DEFAULT '', status TEXT DEFAULT 'open', reply TEXT DEFAULT '', created_at INTEGER, handled_at INTEGER)", () => { });
                            sdb.run("CREATE TABLE IF NOT EXISTS bug_reports(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, nickname TEXT, room_id TEXT, description TEXT, log_name TEXT, status TEXT DEFAULT 'open', created_at INTEGER, handled_at INTEGER)", () => { });
                            sdb.run("CREATE INDEX IF NOT EXISTS idx_appeal_status ON ban_appeals(status, id)", () => { });
                            sdb.run("CREATE INDEX IF NOT EXISTS idx_bug_status ON bug_reports(status, id)", () => { });
                            db.run("CREATE TABLE IF NOT EXISTS login_records(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, ip TEXT, fp TEXT, created_at INTEGER)", () => { });
                            db.run("CREATE INDEX IF NOT EXISTS idx_login_rec_user ON login_records(username, id)", () => { });
                            cdb.run("CREATE TABLE IF NOT EXISTS game_log(id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT, ts INTEGER, kind TEXT, text TEXT)", () => {
                                cdb.run("CREATE INDEX IF NOT EXISTS idx_gamelog_room ON game_log(room_id, id)", () => { });
                            });
                        };
                        if (hasSeason) return go();
                        db.run("ALTER TABLE match_history ADD COLUMN season TEXT DEFAULT ''", (e3) => {
                            if (e3) return go();
                            db.all("SELECT id, ended_at FROM match_history WHERE season IS NULL OR season = ''", [], (e4, rows) => {
                                (rows || []).forEach(r => {
                                    db.run("UPDATE match_history SET season = ? WHERE id = ?", ['M' + seasonIndexAt(r.ended_at || Date.now()), r.id]);
                                });
                                go();
                            });
                        });
                    });
                });
            });
        };
        nextAdd();
    });
}

function refreshAchievements(username, cb) {
    db.get("SELECT username, wins, total_games, play_seconds, achievements FROM users WHERE username = ?", [username], (e, u) => {
        if (e || !u) return cb && cb([]);
        const stats = {
            wins: u.wins || 0,
            total: u.total_games || 0,
            play_seconds: u.play_seconds || 0,
            wolfWins: 0,
            godWins: 0,
            items: 0
        };
        const finish = () => {
            const have = {};
            String(u.achievements || '').split(',').filter(Boolean).forEach(x => { have[x] = 1; });
            const newly = [];
            ACHIEVEMENTS.forEach(a => {
                let ok = false;
                if (a.id === 'first_win') ok = stats.wins >= 1;
                else if (a.id === 'ten_wins') ok = stats.wins >= 10;
                else if (a.id === 'fifty_games') ok = stats.total >= 50;
                else if (a.id === 'hundred_games') ok = stats.total >= 100;
                else if (a.id === 'one_hour') ok = stats.play_seconds >= 3600;
                else if (a.id === 'wolf_king') ok = stats.wolfWins >= 5;
                else if (a.id === 'guardian') ok = stats.godWins >= 5;
                else if (a.id === 'collector') ok = stats.items >= 3;
                if (ok && !have[a.id]) { have[a.id] = 1; newly.push(a); }
            });
            if (!newly.length) return cb && cb([]);
            const csv = Object.keys(have).join(',');
            db.run("UPDATE users SET achievements = ? WHERE username = ?", [csv, username], () => {
                newly.forEach(a => log('INFO', `${username} 解锁成就「${a.name}」`));
                cb && cb(newly);
            });
        };
        db.get("SELECT COUNT(*) AS n FROM match_history WHERE username = ? AND win = 1 AND role IN ('狼人','狼王')", [username], (e1, r1) => {
            stats.wolfWins = (r1 && r1.n) || 0;
            db.get("SELECT COUNT(*) AS n FROM match_history WHERE username = ? AND win = 1 AND role IN ('预言家','女巫','猎人','守卫')", [username], (e2, r2) => {
                stats.godWins = (r2 && r2.n) || 0;
                db.get("SELECT COUNT(*) AS n FROM user_items WHERE username = ?", [username], (e3, r3) => {
                    stats.items = (r3 && r3.n) || 0;
                    finish();
                });
            });
        });
    });
}

const STMT_CACHE_MAX = 512;
const NO_CACHE_SQL = /^(CREATE|ALTER|DROP|PRAGMA|VACUUM|ANALYZE|BEGIN|COMMIT|ROLLBACK)\b/i;

function tuneConnection(conn, label) {
    conn.configure('busyTimeout', 8000);
    conn.run('PRAGMA journal_mode = WAL', (e) => {
        if (e) log('WARN', label + ' 开启 WAL 失败：' + e.message);
    });
    conn.run('PRAGMA synchronous = NORMAL');
    conn.run('PRAGMA temp_store = MEMORY');
    conn.run('PRAGMA cache_size = -20000');
    conn.run('PRAGMA mmap_size = 268435456');
    conn.run('PRAGMA wal_autocheckpoint = 2000');
    conn.run('PRAGMA foreign_keys = ON');
}

function makeWriteQueue(conn, label, options) {
    const opts = options || {};
    const flushMs = opts.flushMs || 120;
    const maxBatch = opts.maxBatch || 300;
    const maxQueue = opts.maxQueue || 20000;
    let queue = [];
    let timer = null;

    function flush() {
        if (timer) { clearTimeout(timer); timer = null; }
        if (!queue.length) return;
        const batch = queue;
        queue = [];
        conn.serialize(function () {
            conn.run('BEGIN IMMEDIATE');
            batch.forEach(function (job) {
                conn.run(job.sql, job.params, function (err) {
                    if (err) log('Error', label + ' 批量写入失败：' + err.message);
                });
            });
            conn.run('COMMIT', function (err) {
                if (err) log('Error', label + ' 事务提交失败：' + err.message);
            });
        });
    }

    return {
        push(sql, params) {
            if (queue.length >= maxQueue) {
                log('WARN', label + ' 写入积压过多，已丢弃最早的一批');
                queue.splice(0, queue.length - maxQueue);
            }
            queue.push({ sql: sql, params: params || [] });
            if (queue.length >= maxBatch) return flush();
            if (!timer) timer = setTimeout(flush, flushMs);
            if (timer.unref) timer.unref();
        },
        flush: flush,
        get size() { return queue.length; }
    };
}

function withStatementCache(conn) {
    const cache = new Map();

    function stmtOf(sql) {
        if (NO_CACHE_SQL.test(sql)) {
            const st0 = conn.prepare(sql);
            st0.on('error', function (err) { log('Error', '语句执行失败：' + (err && err.message)); });
            return st0;
        }
        let st = cache.get(sql);
        if (st) return st;
        st = conn.prepare(sql);
        st.on('error', function (err) { log('Error', '语句执行失败：' + (err && err.message)); });
        if (cache.size >= STMT_CACHE_MAX) {
            const oldest = cache.keys().next().value;
            try { cache.get(oldest).finalize(); } catch (e) { }
            cache.delete(oldest);
        }
        cache.set(sql, st);
        return st;
    }

    function args(params, cb) {
        if (typeof params === 'function') return [[], params];
        return [params || [], cb];
    }

    return {
        get(sql, params, cb) {
            const [ps, done] = args(params, cb);
            if (!done) return stmtOf(sql).get(ps);
            stmtOf(sql).get(ps, done);
        },
        all(sql, params, cb) {
            const [ps, done] = args(params, cb);
            if (!done) return stmtOf(sql).all(ps);
            stmtOf(sql).all(ps, done);
        },
        run(sql, params, cb) {
            const [ps, done] = args(params, cb);
            if (!done) return stmtOf(sql).run(ps);
            stmtOf(sql).run(ps, done);
        },
        exec(sql, cb) { return conn.exec(sql, cb); },
        serialize(fn) { return conn.serialize(fn); },
        configure(key, value) { return conn.configure(key, value); },
        raw: conn
    };
}

const dbRaw  = storeLib.Database(DB_ACCOUNTS);
const adbRaw = storeLib.Database(DB_AVATARS);
const sdbRaw = storeLib.Database(DB_SOCIAL);
const cdbRaw = storeLib.Database(DB_CHAT);

tuneConnection(dbRaw, 'accounts.db');
tuneConnection(adbRaw, 'avatars.db');
tuneConnection(sdbRaw, 'social.db');
tuneConnection(cdbRaw, 'chat.db');

const db  = withStatementCache(dbRaw);
const adb = withStatementCache(adbRaw);
const sdb = withStatementCache(sdbRaw);
const cdb = withStatementCache(cdbRaw);

const chatQueue = makeWriteQueue(cdbRaw, 'chat_log');
const statQueue = makeWriteQueue(dbRaw, 'stats');



let __userCount = -1;
function userCountHint() {
    if (__userCount < 0) {
        db.get("SELECT COUNT(*) AS n FROM users", [], (e, r) => { if (!e && r) __userCount = r.n; });
    }
    return __userCount < 0 ? '?' : __userCount;
}

function initDatabases() {
    db.run("CREATE TABLE IF NOT EXISTS match_history(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, room_id TEXT, role TEXT, win INTEGER, ended_at INTEGER, match_id TEXT)", () => {
        db.run("CREATE INDEX IF NOT EXISTS idx_match_user ON match_history(username, ended_at)");
        /* 老库补 match_id 列：一局一人的唯一键，用来防止重复结算 */
        db.run("ALTER TABLE match_history ADD COLUMN match_id TEXT", () => {
            db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_match_id ON match_history(match_id)", () => { });
        });
    });
    db.run("CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE, password TEXT, nickname TEXT, wins INTEGER DEFAULT 0, total_games INTEGER DEFAULT 0, is_admin INTEGER DEFAULT 0, signature TEXT DEFAULT '', deleted_at INTEGER DEFAULT 0)", () => {
        db.all("PRAGMA table_info(users)", (err, cols) => {
            if (err || !cols) return;
            const needNick = !cols.some(c => c.name === 'nickname');
            const needAdmin = !cols.some(c => c.name === 'is_admin');
            const afterColumns = () => {
                adb.run("CREATE TABLE IF NOT EXISTS avatars(username TEXT PRIMARY KEY, data TEXT, updated_at INTEGER)", () => {
                    sdb.serialize(function () {
                        sdb.run("CREATE TABLE IF NOT EXISTS friends(id INTEGER PRIMARY KEY, owner TEXT, friend TEXT, created_at INTEGER)");
                        sdb.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_friend ON friends(owner, friend)");
                        sdb.run("CREATE TABLE IF NOT EXISTS pm(id INTEGER PRIMARY KEY AUTOINCREMENT, from_user TEXT, to_user TEXT, text TEXT, created_at INTEGER, read_flag INTEGER DEFAULT 0)");
                        sdb.run("CREATE TABLE IF NOT EXISTS friend_req(id INTEGER PRIMARY KEY AUTOINCREMENT, from_user TEXT, to_user TEXT, created_at INTEGER, status TEXT DEFAULT 'pending', seen INTEGER DEFAULT 0)");
                        sdb.run("CREATE INDEX IF NOT EXISTS idx_friend_to ON friends(friend)");
                        sdb.run("CREATE INDEX IF NOT EXISTS idx_pm_thread ON pm(to_user, id)");
                        sdb.run("CREATE INDEX IF NOT EXISTS idx_pm_from ON pm(from_user, id)");
                        sdb.run("CREATE INDEX IF NOT EXISTS idx_freq_to ON friend_req(to_user, status)");
                        sdb.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_freq ON friend_req(from_user, to_user)", () => {
                            cdb.serialize(function () {
                                cdb.run("CREATE TABLE IF NOT EXISTS chat_log(id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT, kind TEXT, user TEXT, nickname TEXT, text TEXT, created_at INTEGER)");
                                cdb.run("CREATE INDEX IF NOT EXISTS idx_chatlog_room ON chat_log(room_id, id)");
                                cdb.run("CREATE INDEX IF NOT EXISTS idx_chatlog_time ON chat_log(created_at)", () => {
                                    upgradeSchema();
                                    migrateLegacyDb();
                                });
                            });
                        });
                    });
                });
            };
            const needSignature = !cols.some(c => c.name === 'signature');
            const stepSignature = () => {
                if (!needSignature) return afterColumns();
                db.run("ALTER TABLE users ADD COLUMN signature TEXT DEFAULT ''", (eSig) => {
                    if (!eSig) log('INFO', '数据库迁移：accounts.db 的 users 表已添加 signature 列');
                    afterColumns();
                });
            };
            const stepAdmin = () => {
                if (!needAdmin) return stepSignature();
                db.run("ALTER TABLE users ADD COLUMN is_admin INTEGER DEFAULT 0", () => {
                    log('INFO', '数据库迁移：accounts.db 的 users 表已添加 is_admin 列');
                    stepSignature();
                });
            };
            if (!needNick) return stepAdmin();
            db.run("ALTER TABLE users ADD COLUMN nickname TEXT", () => {
                log('INFO', '数据库迁移：accounts.db 的 users 表已添加 nickname 列');
                stepAdmin();
            });
        });
    });
}

function migrateLegacyDb() {
    const marker = path.join(DB_DIR, '.split_migrated');
    if (fs.existsSync(marker)) return;
    if (!fs.existsSync(LEGACY_DB)) {
        try { fs.writeFileSync(marker, new Date().toISOString()); } catch (e) { }
        return;
    }
    let old = null;
    try { old = storeLib.Database(LEGACY_DB); } catch (e) { old = null; }
    if (!old) return;

    old.all("SELECT * FROM users", [], (e1, users) => {
        (users || []).forEach(u => {
            db.run("INSERT OR IGNORE INTO users(username, password, nickname, wins, total_games, is_admin) VALUES (?, ?, ?, ?, ?, ?)",
                [u.username, u.password, u.nickname || u.username, u.wins || 0, u.total_games || 0, u.is_admin || 0]);
            if (u.avatar) adb.run("INSERT OR REPLACE INTO avatars(username, data, updated_at) VALUES (?, ?, ?)",
                [u.username, u.avatar, Date.now()]);
        });
        old.all("SELECT owner, friend, created_at FROM friends", [], (e2, fr) => {
            (fr || []).forEach(f => sdb.run("INSERT OR IGNORE INTO friends(owner, friend, created_at) VALUES (?, ?, ?)",
                [f.owner, f.friend, f.created_at || Date.now()]));
            old.all("SELECT from_user, to_user, text, created_at, read_flag FROM pm", [], (e3, pms) => {
                (pms || []).forEach(m => sdb.run("INSERT INTO pm(from_user, to_user, text, created_at, read_flag) VALUES (?, ?, ?, ?, ?)",
                    [m.from_user, m.to_user, m.text, m.created_at || Date.now(), m.read_flag || 0]));
                old.all("SELECT room_id, kind, user, nickname, text, created_at FROM chat_log", [], (e4, logs) => {
                    (logs || []).forEach(c => cdb.run("INSERT INTO chat_log(room_id, kind, user, nickname, text, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                        [c.room_id, c.kind, c.user, c.nickname, c.text, c.created_at || Date.now()]));
                    try {
                        old.close();
                        fs.renameSync(LEGACY_DB, LEGACY_DB + '.bak');
                    } catch (e) { }
                    try { fs.writeFileSync(marker, new Date().toISOString()); } catch (e) { }
                    log('INFO', '检测到旧的 game.db，已按类型拆分迁移到 data/ 下的独立数据库，原文件保留为 game.db.bak');
                });
            });
        });
    });
}

/* 定义完成后立即执行一次，确保表结构就绪 */
// initDatabases() 由 core 调用

    return {
        db, adb, sdb, cdb,
        dbRaw, adbRaw, sdbRaw, cdbRaw,
        chatQueue, statQueue,
        userCountHint,
        initDatabases,
        upgradeSchema,
        migrateLegacyDb,
        refreshAchievements
    };
};
