'use strict';
const crypto = require('crypto');

/* 缺口与滑块共用同一个图形和同一个尺寸（每轮随机选形状 + 随机大小），脚本无法假定固定轮廓 */
const SHAPE_NAMES = ['square', 'circle', 'triangle', 'diamond'];

function shapePath(shape, w, h) {
    const cx = w / 2, cy = h / 2;
    if (shape === 'circle') return 'M' + cx + ' 0 A' + cx + ' ' + cy + ' 0 0 1 ' + cx + ' ' + h + ' A' + cx + ' ' + cy + ' 0 0 1 ' + cx + ' 0 Z';
    if (shape === 'triangle') return 'M' + cx + ' 0 L' + w + ' ' + h + ' H0 Z';
    if (shape === 'diamond') return 'M' + cx + ' 0 L' + w + ' ' + cy + ' L' + cx + ' ' + h + ' L0 ' + cy + ' Z';
    return 'M0 0 H' + w + ' V' + h + ' H0 Z';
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
        items.set(id, { target: target, shape: shape, w: w, h: h, created: Date.now(), expires: Date.now() + 180000, tries: 0 });
        const x = Math.round((target / 100 * 300 - w / 2) * 100) / 100;
        const y = Math.round(((44 - h) / 2) * 100) / 100;
        const bars = [24, 68, 112, 156, 200, 244].map(v => '<line x1="' + v + '" y1="0" x2="' + (v - 16) + '" y2="44"/>').join('');
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 44" preserveAspectRatio="none">'
            + '<rect width="300" height="44" fill="#e4eefa"/>'
            + '<g stroke="#b9cbe0" stroke-width="1">' + bars + '</g>'
            + '<path d="' + piece + '" transform="translate(' + x + ',' + y + ')" fill="#a9c0d9" stroke="#5a7592" stroke-width="1.2"/></svg>';
        return {
            ok: true, id: id, pieceSvg: svg, piecePath: piece,
            pieceViewBox: '0 0 ' + w + ' ' + h,
            /* 百分比形式交给前端，避免前端写死尺寸 */
            pieceBox: {
                widthPct: Math.round(w / 300 * 1000000) / 10000,
                heightPct: Math.round(h / 44 * 1000000) / 10000,
                topPct: Math.round(y / 44 * 1000000) / 10000,
                halfPct: Math.round(w / 2 / 300 * 1000000) / 10000
            },
            expiresIn: 180
        };
    }

    function verify(id, pct, dragMs) {
        const rec = items.get(String(id || ''));
        if (!rec || rec.expires < Date.now()) {
            items.delete(String(id || ''));
            return { ok: false, msg: '滑块验证已失效，请重新拖动滑块' };
        }
        rec.tries++;
        if (rec.tries > 8) { items.delete(String(id || '')); return { ok: false, msg: '滑块验证次数过多，请重试' }; }
        const p = Number(pct);
        const elapsed = Number(dragMs) || (Date.now() - rec.created);
        if (!Number.isFinite(p) || Math.abs(p - rec.target) > 5 || elapsed < 160) {
            return { ok: false, msg: '请把滑块拖到缺口位置' };
        }
        items.delete(String(id || ''));
        return { ok: true };
    }
    return { create, verify };
}

module.exports = { createSliderCaptcha };
