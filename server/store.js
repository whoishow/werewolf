'use strict';
/**
 * server/store.js · 数据库驱动
 *
 * 两个驱动，接口完全一致，业务代码不用关心用的是哪个：
 *   A. npm 的 sqlite3（原生模块）：装了就用它，性能和报错最标准
 *   B. Node 自带的 node:sqlite：没装 sqlite3 时自动回退，零编译，Termux 可用
 *
 * 想切到原生驱动：在项目目录执行 npm install sqlite3，重启即可，无需改代码。
 * 接口约定：
 *   db.run(sql, params, cb) / db.get / db.all / db.exec / db.prepare
 *   db.serialize(fn) / db.configure('busyTimeout', ms) / db.flushSync() / db.close(cb)
 *   回调里的 this 带 changes / lastID
 */
const fs = require('fs');
const path = require('path');

function ensureDir(file) {
    if (!file || file === ':memory:') return;
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch (e) { }
}

/* ==================== 驱动 A：npm sqlite3 ==================== */
function makeNativeDriver(sqlite3) {
    /* 原生驱动是异步的，所以每次调用都单独 prepare 再 finalize，
       不复用语句对象，避免同一语句并发执行时报 database table is locked */
    class Statement {
        constructor(db, sql) {
            this.db = db;
            this.sql = String(sql);
        }
        _call(method, params, cb) {
            const done = typeof cb === 'function' ? cb : null;
            const ps = Array.isArray(params) ? params : (params === undefined || params === null ? [] : [params]);
            if (this.db.closed) {
                const err = new Error('数据库连接已关闭');
                if (done) return done.call(null, err);
                return;
            }
            let st;
            try { st = this.db.raw.prepare(this.sql); } catch (e) {
                if (done) return done.call(null, e);
                console.error(e);
                return;
            }
            /* 语句级别的错误已经通过回调返回，这里兜底，防止进程被 error 事件带崩 */
            st.on('error', function () { });
            try {
                st[method](ps, function (err, row) {
                    const self = this;
                    try { st.finalize(); } catch (e) { }
                    if (done) done.call(self, err, row);
                });
            } catch (e) {
                try { st.finalize(); } catch (x) { }
                if (done) done.call(null, e);
                else console.error(e);
            }
        }
        get(params, cb) { return this._call('get', params, cb); }
        all(params, cb) { return this._call('all', params, cb); }
        run(params, cb) { return this._call('run', params, cb); }
        on(ev, fn) {
            /* 兼容旧接口：语句级错误已单独兜底，这里只记录不抛出 */
            if (ev === 'error' && typeof fn === 'function') this._onError = fn;
            return this;
        }
        finalize() { return this; }
        reset() { return this; }
    }

    class Database {
        constructor(file) {
            this.file = file || ':memory:';
            ensureDir(this.file);
            this.raw = new sqlite3.Database(this.file);
            this.closed = false;
            /* 连接级错误同样兜底，避免未捕获的 error 事件让进程退出 */
            this.raw.on('error', function (err) {
                console.error('[sqlite3] ' + (err && err.message ? err.message : err));
            });
            /* WAL 兼顾写入速度与断电安全，checkpoint 时把内容合回主文件 */
            this.raw.run('PRAGMA journal_mode = WAL');
            this.raw.run('PRAGMA synchronous = NORMAL');
        }
        prepare(sql) { return new Statement(this, sql); }
        run(sql, params, cb) { return new Statement(this, sql).run(params, cb); }
        get(sql, params, cb) { return new Statement(this, sql).get(params, cb); }
        all(sql, params, cb) { return new Statement(this, sql).all(params, cb); }
        exec(sql, cb) { return this.raw.exec(String(sql), cb); }
        serialize(fn) { this.raw.serialize(fn); return this; }
        configure(key, value) { try { this.raw.configure(key, value); } catch (e) { } return this; }
        /* 原生驱动是异步的：这里排队一个 checkpoint，备份延时 150ms 后才复制，足够完成 */
        flushSync() {
            if (this.closed) return;
            try { this.raw.run('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) { }
        }
        checkpoint(cb) {
            if (this.closed) { if (cb) cb(null); return this; }
            try { this.raw.run('PRAGMA wal_checkpoint(TRUNCATE)', cb || function () { }); } catch (e) { if (cb) cb(e); }
            return this;
        }
        markDirty() { return this; }
        close(cb) {
            if (this.closed) { if (cb) cb(null); return; }
            this.closed = true;
            this.raw.close(cb || function () { });
        }
    }

    return {
        async init() { return module.exports; },
        Database: function (file) { return new Database(file); },
        driverName: 'sqlite3（npm 原生模块）',
        closeQuietly(db) { try { db.close(); } catch (e) { } }
    };
}

/* ==================== 驱动 B：node:sqlite ==================== */
function makeBuiltinDriver() {
    let DatabaseSync = null;
    try { DatabaseSync = require('node:sqlite').DatabaseSync; } catch (e) { DatabaseSync = null; }

    /* 数组按位置绑定；对象按 SQL 里的占位符顺序取值 */
    function toParams(sql, params) {
        if (params === undefined || params === null) return [];
        if (Array.isArray(params)) return params;
        if (typeof params === 'object' && !(params instanceof Date) && !Buffer.isBuffer(params)) {
            const names = [];
            const re = /[@:$]([A-Za-z0-9_]+)/g;
            let m;
            const text = String(sql);
            while ((m = re.exec(text)) !== null) names.push(m[1]);
            const out = [];
            names.forEach(function (n) {
                if (Object.prototype.hasOwnProperty.call(params, n)) out.push(params[n]);
            });
            if (out.length) return out;
            return Object.keys(params).map(function (k) { return params[k]; });
        }
        return [params];
    }

    /* BigInt 转普通数字，避免 JSON 序列化报错 */
    function plain(row) {
        if (!row) return row;
        let touched = false;
        const out = {};
        Object.keys(row).forEach(function (k) {
            const v = row[k];
            if (typeof v === 'bigint') { out[k] = Number(v); touched = true; }
            else out[k] = v;
        });
        return touched ? out : row;
    }

    class Statement {
        constructor(db, sql) {
            this.db = db;
            this.sql = String(sql);
        }
        _split(params, cb) {
            const done = typeof cb === 'function' ? cb : (typeof params === 'function' ? params : null);
            const ps = (typeof params === 'function' || params === undefined) ? [] : params;
            return [toParams(this.sql, ps), done];
        }
        get(params, cb) {
            const [ps, done] = this._split(params, cb);
            let row, err = null;
            try { row = plain(this.db._prepare(this.sql).get(...ps)); } catch (e) { err = e; }
            if (done) { done.call(this, err, row); return this; }
            if (err) throw err;
            return row;
        }
        all(params, cb) {
            const [ps, done] = this._split(params, cb);
            let rows = [], err = null;
            try { rows = this.db._prepare(this.sql).all(...ps).map(plain); } catch (e) { err = e; }
            if (done) { done.call(this, err, rows); return this; }
            if (err) throw err;
            return rows;
        }
        run(params, cb) {
            const [ps, done] = this._split(params, cb);
            let ctx = { lastID: 0, changes: 0 }, err = null;
            try {
                const r = this.db._prepare(this.sql).run(...ps);
                ctx = { lastID: Number(r.lastInsertRowid || 0), changes: Number(r.changes || 0) };
            } catch (e) { err = e; }
            if (done) { done.call(ctx, err || undefined); return this; }
            if (err) throw err;
            return ctx;
        }
        on() { return this; }
        finalize() { return this; }
        reset() { return this; }
    }

    class Database {
        constructor(file) {
            if (!DatabaseSync) {
                throw new Error('没有可用的数据库驱动：请执行 npm install sqlite3，或把 Node.js 升级到 22.5 以上');
            }
            this.file = file || ':memory:';
            ensureDir(this.file);
            this.raw = new DatabaseSync(this.file);
            this.closed = false;
            this.stmts = new Map();
            /* WAL 兼顾写入速度与断电安全，checkpoint 时把内容合回主文件 */
            try { this.raw.exec('PRAGMA journal_mode = WAL'); } catch (e) { }
            try { this.raw.exec('PRAGMA synchronous = NORMAL'); } catch (e) { }
        }
        _prepare(sql) {
            let st = this.stmts.get(sql);
            if (st) return st;
            if (this.stmts.size >= 256) this.stmts.clear();
            st = this.raw.prepare(sql);
            this.stmts.set(sql, st);
            return st;
        }
        prepare(sql) { return new Statement(this, sql); }
        run(sql, params, cb) { return this.prepare(sql).run(params, cb); }
        get(sql, params, cb) { return this.prepare(sql).get(params, cb); }
        all(sql, params, cb) { return this.prepare(sql).all(params, cb); }
        exec(sql, cb) {
            try {
                this.raw.exec(String(sql));
                if (cb) cb(null);
            } catch (e) {
                if (cb) cb(e); else throw e;
            }
            return this;
        }
        configure(key, value) {
            const k = String(key).toLowerCase();
            if (k === 'busytimeout' || k === 'timeout') {
                try { this.raw.exec('PRAGMA busy_timeout = ' + (Number(value) || 8000)); } catch (e) { }
            }
            return this;
        }
        serialize(fn) {
            if (typeof fn === 'function') fn();
            return this;
        }
        flushSync() {
            if (this.closed) return;
            try { this.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) { }
        }
        checkpoint(cb) {
            try { this.flushSync(); if (cb) cb(null); } catch (e) { if (cb) cb(e); }
            return this;
        }
        markDirty() { return this; }
        close(cb) {
            try {
                if (!this.closed) { this.flushSync(); this.stmts.clear(); this.raw.close(); this.closed = true; }
                if (cb) cb(null);
            } catch (e) { if (cb) cb(e); }
        }
    }

    return {
        async init() { return module.exports; },
        Database: function (file) { return new Database(file); },
        driverName: 'node:sqlite（Node.js 自带）',
        closeQuietly(db) { try { db.close(); } catch (e) { } }
    };
}

/* 优先原生 sqlite3，没有或加载失败就回退 Node 自带的 node:sqlite */
let native = null;
let nativeError = '';
try {
    native = require('sqlite3');
    /* 能 require 不代表能用：原生二进制缺失或 ABI 不匹配时会在创建连接时失败，这里试开一个内存库确认 */
    const probe = new native.Database(':memory:');
    probe.close(() => { });
} catch (e) {
    native = null;
    /* 根本没装 sqlite3 属于正常情况，不提示；装了但加载失败才提示 */
    if (e && e.code !== 'MODULE_NOT_FOUND') {
        nativeError = (e.message || String(e)).split('\n')[0];
    }
}

const driver = native ? makeNativeDriver(native) : makeBuiltinDriver();
/* 装了 sqlite3 但原生二进制没编译好时，把这个原因带到启动日志里，避免以为在用原生驱动 */
driver.nativeError = nativeError;
module.exports = driver;
