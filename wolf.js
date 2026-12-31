#!/usr/bin/env node
'use strict';
/**
 * wolf.js · 启动器
 * 只做三件事：屏蔽无关的实验性提示、拉起服务、处理退出信号。
 * 游戏逻辑、接口、界面都不在这里。
 */

/* Node 22 的 node:sqlite 会打印一条 ExperimentalWarning，属于正常现象，这里过滤掉，
   其它警告照常输出，方便排查真正的问题 */
process.removeAllListeners('warning');
process.on('warning', (w) => {
    if (w && w.name === 'ExperimentalWarning' && /SQLite/i.test(w.message || '')) return;
    console.warn(w && w.stack ? w.stack : w);
});

const core = require('./server/core');

let instance = null;
let shuttingDown = false;

function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    if (!instance) return process.exit(0);
    instance.close().then(() => process.exit(0), () => process.exit(1));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

core.start({
    port: parseInt(process.env.PORT, 10) || 8080,
    root: __dirname,
    onQuit: shutdown
}).then((handle) => {
    instance = handle;
}).catch((err) => {
    console.error(err);
    process.exit(1);
});
