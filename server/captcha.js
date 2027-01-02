'use strict';
const crypto = require('crypto');
const zlib = require('zlib');

/* 缺口与滑块共用同一个图形和同一个尺寸（每轮随机选形状 + 随机大小），脚本无法假定固定轮廓 */
const SHAPE_NAMES = ['square', 'circle', 'triangle', 'diamond'];
const IMG_W = 300, IMG_H = 44;

function shapePath(shape, w, h) {
    const cx = w / 2, cy = h / 2;
    if (shape === 'circle') return 'M' + cx + ' 0 A' + cx + ' ' + cy + ' 0 0 1 ' + cx + ' ' + h + ' A' + cx + ' ' + cy + ' 0 0 1 ' + cx + ' 0 Z';
    if (shape === 'triangle') return 'M' + cx + ' 0 L' + w + ' ' + h + ' H0 Z';
    if (shape === 'diamond') return 'M' + cx + ' 0 L' + w + ' ' + cy + ' L' + cx + ' ' + h + ' L0 ' + cy + ' Z';
    return 'M0 0 H' + w + ' V' + h + ' H0 Z';
}

/* 点是否落在形状内（局部坐标 0..w, 0..h） */
function insideShape(shape, px, py, w, h) {
    const cx = w / 2, cy = h / 2;
    if (shape === 'circle') { const dx = (px - cx) / cx, dy = (py - cy) / cy; return dx * dx + dy * dy <= 1; }
    if (shape === 'triangle') return py >= 0 && py <= h && Math.abs(px - cx) <= (py / h) * (w / 2);
    if (shape === 'diamond') return Math.abs(px - cx) / cx + Math.abs(py - cy) / cy <= 1;
    return px >= 0 && px <= w && py >= 0 && py <= h;
}

let CRC_TABLE = null;
function crc32(buf) {
    if (!CRC_TABLE) {
        CRC_TABLE = new Int32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
            CRC_TABLE[n] = c;
        }
    }
    let c = -1;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
}

function pngChunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
}

function encodePng(w, h, rgb) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; ihdr[9] = 2; /* 8 位 RGB */
    const stride = w * 3;
    const raw = Buffer.alloc((stride + 1) * h);
    for (let y = 0; y < h; y++) {
        raw[y * (stride + 1)] = 0;
        rgb.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
    }
    const idat = zlib.deflateSync(raw, { level: 9 });
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))
    ]);
}

/* 缺口位置只存在于像素里，接口不再下发坐标 */
function drawBoard(shape, w, h, x, y) {
    const rgb = Buffer.alloc(IMG_W * IMG_H * 3);
    const put = function (px, py, r, g, b) {
        if (px < 0 || px >= IMG_W || py < 0 || py >= IMG_H) return;
        const i = (py * IMG_W + px) * 3;
        rgb[i] = r; rgb[i + 1] = g; rgb[i + 2] = b;
    };
    for (let py = 0; py < IMG_H; py++) for (let px = 0; px < IMG_W; px++) put(px, py, 228, 238, 250);
    /* 干扰斜线：位置、斜率、长度都随机；颜色与缺口填充相同，脚本没法靠颜色把缺口单独挑出来 */
    for (let k = 0; k < 9; k++) {
        const x0 = crypto.randomInt(IMG_W + 60) - 60;
        const y0 = crypto.randomInt(IMG_H);
        const slope = Math.random() * 2 - 1;
        const len = 30 + crypto.randomInt(50);
        for (let t = 0; t < len; t++) put(Math.round(x0 + t), Math.round(y0 + t * slope), 190, 207, 227);
    }
    /* 缺口：比背景略深的一段色块，无额外描边 */
    const dx = Math.round(x), dy = Math.round(y);
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
        if (!insideShape(shape, px + 0.5, py + 0.5, w, h)) continue;
        put(dx + px, dy + py, 190, 207, 227);
    }
    /* 噪点覆盖整图（含缺口）：人能看清形状，脚本难以按纯色切块 */
    for (let py = 0; py < IMG_H; py++) for (let px = 0; px < IMG_W; px++) {
        const i = (py * IMG_W + px) * 3;
        const d = Math.round(Math.random() * 44 - 22);
        rgb[i] = Math.max(0, Math.min(255, rgb[i] + d));
        rgb[i + 1] = Math.max(0, Math.min(255, rgb[i + 1] + d));
        rgb[i + 2] = Math.max(0, Math.min(255, rgb[i + 2] + d));
    }
    return rgb;
}

function createSliderCaptcha() {
    const items = new Map();
    function cleanup() {
        const now = Date.now();
        items.forEach((v, k) => { if (v.expires < now) items.delete(k); });
    }
    setInterval(cleanup, 60000).unref();

    function create() {
        cleanup();
        const id = crypto.randomBytes(12).toString('hex');
        const target = Math.round((22 + Math.random() * 62) * 10) / 10;
        const shape = SHAPE_NAMES[crypto.randomInt(SHAPE_NAMES.length)];
        /* 尺寸每轮随机：宽 24-32、高 18-24（基准坐标 300x44），缺口与滑块同用这一组 */
        const w = 24 + crypto.randomInt(9);
        const h = 18 + crypto.randomInt(7);
        const piece = shapePath(shape, w, h);
        items.set(id, { target: target, shape: shape, w: w, h: h, created: Date.now(), expires: Date.now() + 180000 });
        const x = Math.round((target / 100 * 300 - w / 2) * 100) / 100;
        const y = Math.round(((44 - h) / 2) * 100) / 100;
        const bg = 'data:image/png;base64,' + encodePng(IMG_W, IMG_H, drawBoard(shape, w, h, x, y)).toString('base64');
        return {
            ok: true, id: id, bg: bg,
            piecePath: piece,
            pieceViewBox: '0 0 ' + w + ' ' + h,
            /* 百分比形式交给前端，避免前端写死尺寸；只给尺寸与纵向位置，不含缺口横向位置 */
            pieceBox: {
                widthPct: Math.round(w / 300 * 1000000) / 10000,
                heightPct: Math.round(h / 44 * 1000000) / 10000,
                topPct: Math.round(((44 - h) / 2) / 44 * 1000000) / 10000,
                halfPct: Math.round(w / 2 / 300 * 1000000) / 10000
            },
            expiresIn: 180
        };
    }

    function verify(id, pct, dragMs) {
        const key = String(id || '');
        const rec = items.get(key);
        if (!rec || rec.expires < Date.now()) {
            items.delete(key);
            return { ok: false, msg: '滑块验证已失效，请重新拖动滑块' };
        }
        /* 一道题只允许提交一次：无论对错都立即作废，脚本无法靠反复试错猜中位置 */
        items.delete(key);
        const p = Number(pct);
        const elapsed = Number(dragMs) || (Date.now() - rec.created);
        if (!Number.isFinite(p) || Math.abs(p - rec.target) > 3 || elapsed < 160) {
            return { ok: false, msg: '请把滑块拖到缺口位置' };
        }
        return { ok: true };
    }

    return { create, verify };
}

module.exports = { createSliderCaptcha };
