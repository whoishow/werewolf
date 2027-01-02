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

/* 缺口与干扰块填充色和背景一致，只有 1px 描边：整块亮度没有差别，按像素均值挑不出来 */
const BG_RGB = [228, 238, 250];
const LINE_RGB = [190, 207, 227];

/* 每块描边的总暗量随机（不是深浅随机）：平方、圆、三角的周长不同，只有按总暗量随机才不泄露"哪块是缺口" */
function edgeColor(contrast) {
    return [BG_RGB[0] - contrast - 4, BG_RGB[1] - contrast - 2, BG_RGB[2] - contrast];
}

/* 形状边界像素（1px 描边） */
function ringPixels(shape, w, h) {
    const out = [];
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
        if (!insideShape(shape, px + 0.5, py + 0.5, w, h)) continue;
        const isEdge = !insideShape(shape, px - 0.5, py + 0.5, w, h)
            || !insideShape(shape, px + 1.5, py + 0.5, w, h)
            || !insideShape(shape, px + 0.5, py - 0.5, w, h)
            || !insideShape(shape, px + 0.5, py + 1.5, w, h);
        if (isEdge) out.push([px, py]);
    }
    return out;
}

/* 画一块形状：内部填 fill，边界像素画 edge */
function drawShapeBlock(put, shape, w, h, dx, dy, fill) {
    const ring = ringPixels(shape, w, h);
    const ringSet = new Set(ring.map(function (p) { return p[1] * w + p[0]; }));
    const totalDark = 1400 + crypto.randomInt(2200);
    const contrast = Math.max(16, Math.min(52, Math.round(totalDark / Math.max(ring.length, 1))));
    const edge = edgeColor(contrast);
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
        if (!insideShape(shape, px + 0.5, py + 0.5, w, h)) continue;
        const isEdge = ringSet.has(py * w + px);
        if (isEdge) put(dx + px, dy + py, edge[0], edge[1], edge[2]);
        else put(dx + px, dy + py, fill[0], fill[1], fill[2]);
    }
}

/* 缺口位置只存在于像素里，接口不再下发坐标 */
function drawBoard(shape, w, h, x, y, decoys) {
    const rgb = Buffer.alloc(IMG_W * IMG_H * 3);
    const put = function (px, py, r, g, b) {
        if (px < 0 || px >= IMG_W || py < 0 || py >= IMG_H) return;
        const i = (py * IMG_W + px) * 3;
        rgb[i] = r; rgb[i + 1] = g; rgb[i + 2] = b;
    };
    for (let py = 0; py < IMG_H; py++) for (let px = 0; px < IMG_W; px++) put(px, py, BG_RGB[0], BG_RGB[1], BG_RGB[2]);
    /* 干扰斜线：位置、斜率、长度都随机 */
    for (let k = 0; k < 9; k++) {
        const x0 = crypto.randomInt(IMG_W + 60) - 60;
        const y0 = crypto.randomInt(IMG_H);
        const slope = Math.random() * 2 - 1;
        const len = 30 + crypto.randomInt(50);
        for (let t = 0; t < len; t++) put(Math.round(x0 + t), Math.round(y0 + t * slope), LINE_RGB[0], LINE_RGB[1], LINE_RGB[2]);
    }
    /* 干扰块：与缺口同尺寸、同样只有 1px 描边，形状取缺口以外的三种 */
    (decoys || []).forEach(function (d) {
        drawShapeBlock(put, d.shape, d.w, d.h, d.x, d.y, BG_RGB);
    });
    /* 缺口：填充与背景同色，只有 1px 描边 */
    drawShapeBlock(put, shape, w, h, Math.round(x), Math.round(y), BG_RGB);
    /* 噪点覆盖整图（含缺口）：人能看清形状，脚本难以按纯色切块 */
    for (let py = 0; py < IMG_H; py++) for (let px = 0; px < IMG_W; px++) {
        const i = (py * IMG_W + px) * 3;
        const d = Math.round(Math.random() * 32 - 16);
        rgb[i] = Math.max(0, Math.min(255, rgb[i] + d));
        rgb[i + 1] = Math.max(0, Math.min(255, rgb[i + 1] + d));
        rgb[i + 2] = Math.max(0, Math.min(255, rgb[i + 2] + d));
    }
    return rgb;
}

/* 干扰块：与缺口同尺寸同描边，形状取缺口以外的三种（同尺寸让按窗口均值/暗度挑不出来） */
function buildDecoys(shape, w, h, holeX) {
    const out = [];
    const count = 5 + crypto.randomInt(3);
    const others = SHAPE_NAMES.filter(function (s) { return s !== shape; });
    const taken = [{ x: holeX, w: w }];
    for (let i = 0; i < count; i++) {
        for (let attempt = 0; attempt < 200; attempt++) {
            const dShape = others[crypto.randomInt(others.length)];
            const dx = 2 + crypto.randomInt(IMG_W - w - 4);
            const clash = taken.some(function (t) { return Math.abs(dx - t.x) < (w + t.w) / 2 + 7; });
            if (clash) continue;
            taken.push({ x: dx, w: w });
            out.push({ shape: dShape, w: w, h: h, x: dx, y: Math.round((44 - h) / 2) });
            break;
        }
    }
    return out;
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
        const bg = 'data:image/png;base64,' + encodePng(IMG_W, IMG_H, drawBoard(shape, w, h, x, y, buildDecoys(shape, w, h, x))).toString('base64');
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
