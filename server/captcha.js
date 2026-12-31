'use strict';
const crypto = require('crypto');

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
        const piece = 'M0 0 H9 C9 -5 19 -5 19 0 H28 V22 H19 C19 27 9 27 9 22 H0 Z';
        items.set(id, { target: target, created: Date.now(), expires: Date.now() + 180000, tries: 0 });
        const x = Math.round((target / 100 * 300 - 14) * 10) / 10;
        const y = 11;
        const bars = [24, 68, 112, 156, 200, 244].map(v => '<line x1="' + v + '" y1="0" x2="' + (v - 16) + '" y2="44"/>').join('');
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 44" preserveAspectRatio="none">'
            + '<rect width="300" height="44" fill="#e4eefa"/>'
            + '<g stroke="#b9cbe0" stroke-width="1">' + bars + '</g>'
            + '<path d="' + piece + '" transform="translate(' + x + ',' + y + ')" fill="#a9c0d9" stroke="#5a7592" stroke-width="1.2"/></svg>';
        return {
            ok: true, id: id, pieceSvg: svg, piecePath: piece,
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
