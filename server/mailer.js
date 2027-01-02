'use strict';
const fs = require('fs');
const path = require('path');
const net = require('net');
const tls = require('tls');
const dns = require('dns');
const http = require('http');
const https = require('https');

function readIni(file) {
    const out = {};
    try {
        String(fs.readFileSync(file, 'utf8')).split(/\r?\n/).forEach(line => {
            const s = line.trim();
            if (!s || s[0] === '#' || s[0] === ';') return;
            const i = s.indexOf('=');
            if (i > 0) out[s.slice(0, i).trim().toLowerCase()] = s.slice(i + 1).trim();
        });
    } catch (e) { }
    return out;
}

function encodeHeader(text) {
    const s = String(text || '');
    if (/^[\x20-\x7e]*$/.test(s)) return s;
    return '=?UTF-8?B?' + Buffer.from(s, 'utf8').toString('base64') + '?=';
}

function cleanDomain(raw) {
    let s = String(raw || '').split(/\r?\n/).map(l => l.trim()).filter(l => l && l[0] !== '#')[0] || '';
    s = s.replace(/^https?:\/\//i, '').split('/')[0].split('?')[0].trim().toLowerCase();
    s = s.replace(/:\d+$/, '').replace(/\.$/, '');
    if (!/^(?=.{4,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z]{2,})+$/.test(s)) return '';
    return s;
}

function b64Lines(text) {
    return Buffer.from(String(text || ''), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
}

function buildMessage(opts) {
    const fromHeader = (opts.fromName ? encodeHeader(opts.fromName) + ' <' : '<') + opts.from + '>';
    const id = Date.now().toString(36) + '.' + Math.random().toString(36).slice(2, 10) + '@' + opts.ehlo;
    const head = [
        'From: ' + fromHeader,
        'Reply-To: <' + opts.from + '>',
        'To: <' + opts.to + '>',
        'Subject: ' + encodeHeader(opts.subject),
        'Date: ' + new Date().toUTCString(),
        'Message-ID: <' + id + '>',
        'MIME-Version: 1.0',
        'X-Mailer: WolfMailer-Node'
    ];
    let tail;
    if (opts.html) {
        // multipart/alternative：纯文本兜底 + HTML 装饰正文
        const boundary = 'wolf-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
        const alt = [
            'Content-Type: multipart/alternative; boundary="' + boundary + '"',
            '',
            '--' + boundary,
            'Content-Type: text/plain; charset=UTF-8',
            'Content-Transfer-Encoding: base64',
            '',
            b64Lines(opts.text),
            '--' + boundary,
            'Content-Type: text/html; charset=UTF-8',
            'Content-Transfer-Encoding: base64',
            '',
            b64Lines(opts.html),
            '--' + boundary + '--'
        ];
        const inline = Array.isArray(opts.inline) ? opts.inline.filter(p => p && p.data && p.cid) : [];
        if (!inline.length) {
            tail = alt;
        } else {
            // multipart/related：HTML 用 cid: 引用内嵌图片（邮件客户端会丢弃内联 SVG）
            const rbound = 'wolfr-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
            tail = ['Content-Type: multipart/related; type="multipart/alternative"; boundary="' + rbound + '"', ''];
            tail.push('--' + rbound);
            tail = tail.concat(alt);
            inline.forEach(p => {
                tail.push('--' + rbound);
                tail.push('Content-Type: ' + (p.type || 'image/png') + '; name="' + (p.name || 'image.png') + '"');
                tail.push('Content-Transfer-Encoding: base64');
                tail.push('Content-ID: <' + p.cid + '>');
                tail.push('Content-Disposition: inline; filename="' + (p.name || 'image.png') + '"');
                tail.push('');
                tail.push(Buffer.from(p.data).toString('base64').replace(/(.{76})/g, '$1\r\n'));
            });
            tail.push('--' + rbound + '--');
        }
    } else {
        tail = [
            'Content-Type: text/plain; charset=UTF-8',
            'Content-Transfer-Encoding: base64',
            '',
            b64Lines(opts.text)
        ];
    }
    return head.concat(tail).join('\r\n').replace(/\r?\n\./g, '\r\n..');
}

function smtpSession(opts) {
    return new Promise((resolve, reject) => {
        let sock = opts.secure ? tls.connect({ host: opts.host, port: opts.port, servername: opts.servername || opts.host, rejectUnauthorized: false }) : net.connect({ host: opts.host, port: opts.port });
        let buffer = '';
        let lines = [];
        let waiter = null;
        let settled = false;
        const timer = setTimeout(() => finish(new Error('SMTP 连接超时（请确认服务器出站端口已放行）')), opts.timeout || 20000);

        function finish(err) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { sock.destroy(); } catch (e) { }
            if (err) reject(err); else resolve(true);
        }

        function pump() {
            let idx;
            while ((idx = buffer.indexOf('\n')) >= 0) {
                const raw = buffer.slice(0, idx).replace(/\r$/, '');
                buffer = buffer.slice(idx + 1);
                const m = /^(\d{3})([ -])(.*)$/.exec(raw);
                if (!m) continue;
                lines.push(raw);
                if (m[2] === '-') continue;
                const batch = lines.join('\n');
                lines = [];
                const w = waiter;
                if (w) { waiter = null; w.resolve(batch); }
            }
        }

        function attachSocketEvents(s) {
            s.on('error', err => { if (waiter) { const w = waiter; waiter = null; w.reject(err); } else finish(err); });
            s.on('data', chunk => { buffer += chunk.toString('utf8'); pump(); });
        }
        attachSocketEvents(sock);

        function nextReply(codes) {
            return new Promise((res, rej) => {
                waiter = {
                    resolve: batch => {
                        if (codes && !codes.includes(Number(batch.slice(0, 3)))) rej(new Error('SMTP 返回异常：' + batch));
                        else res(batch);
                    },
                    reject: rej
                };
                pump();
            });
        }
        function cmd(text, codes) {
            sock.write(text + '\r\n');
            return nextReply(codes);
        }

        (async () => {
            await new Promise((res, rej) => {
                const t = setTimeout(() => rej(new Error('SMTP 连接超时')), 10000);
                const ev = opts.secure ? 'secureConnect' : 'connect';
                sock.once(ev, () => { clearTimeout(t); res(); });
                sock.once('error', e => { clearTimeout(t); rej(e); });
            });
            const banner = await nextReply([220]);
            const ehlo1 = await cmd('EHLO ' + opts.ehlo, [250]);
            if (opts.allowStartTls && /^250[ -]STARTTLS/im.test(ehlo1)) {
                await cmd('STARTTLS', [220]);
                sock.removeAllListeners('data');
                sock.removeAllListeners('error');
                buffer = ''; lines = [];
                sock = tls.connect({ socket: sock, servername: opts.servername || opts.host, rejectUnauthorized: false });
                attachSocketEvents(sock);
                await new Promise((res, rej) => {
                    const t = setTimeout(() => rej(new Error('STARTTLS 握手超时')), 10000);
                    sock.once('secureConnect', () => { clearTimeout(t); res(); });
                    sock.once('error', e => { clearTimeout(t); rej(e); });
                });
                await cmd('EHLO ' + opts.ehlo, [250]);
            }
            if (opts.user) {
                await cmd('AUTH LOGIN', [334, 235, 503]);
                await cmd(Buffer.from(opts.user).toString('base64'), [334, 235]);
                if (opts.pass) await cmd(Buffer.from(opts.pass).toString('base64'), [235, 503]);
            }
            await cmd('MAIL FROM:<' + opts.from + '>', [250]);
            await cmd('RCPT TO:<' + opts.to + '>', [250, 251]);
            await cmd('DATA', [354]);
            const msg = buildMessage(opts);
            await cmd(msg + '\r\n.', [250]);
            sock.write('QUIT\r\n');
            finish(null);
        })().catch(e => finish(e));
    });
}

function postJsonUrl(rawUrl, headers, payload, timeout) {
    return new Promise((resolve, reject) => {
        let u;
        try { u = new URL(rawUrl); } catch (e) { return reject(new Error('邮件 API 地址格式不正确')); }
        const mod = u.protocol === 'http:' ? http : https;
        const body = Buffer.from(JSON.stringify(payload), 'utf8');
        const req = mod.request(u, {
            method: 'POST',
            headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': body.length }, headers || {}),
            timeout: timeout || 15000
        }, res => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', c => { if (text.length < 8192) text += c; });
            res.on('end', () => {
                if (res.statusCode >= 200 && res.statusCode < 300) resolve(text);
                else reject(new Error('邮件接口 HTTP ' + res.statusCode + ' ' + text.slice(0, 200)));
            });
        });
        req.on('timeout', () => { req.destroy(new Error('邮件 API 请求超时')); });
        req.on('error', reject);
        req.write(body);
        req.end();
    });
}

function createMailer(rootDir) {
    const iniFile = path.join(rootDir, 'mail.ini');
    const domainFile = path.join(rootDir, 'data', 'domian.txt');
    const domainFileAlt = path.join(rootDir, 'data', 'domain.txt');
    const outboxFile = path.join(rootDir, 'data', 'mail-outbox.log');
    const templateFile = path.join(rootDir, 'data', 'emali.txt');
    const templateFileAlt = path.join(rootDir, 'data', 'email.txt');
    /* 内置模板：data/ 下没有自定义模板时使用，随仓库一起发布 */
    const templateBuiltin = path.join(__dirname, 'mail-template.html');
    const lastSent = new Map();

    function readTemplate() {
        for (const f of [templateFile, templateFileAlt, templateBuiltin]) {
            try {
                const t = fs.readFileSync(f, 'utf8');
                if (t.trim()) return t;
            } catch (e) { }
        }
        return '';
    }

    // 邮件正文里的 cid 图片：整张场景图、山脊带，作为内嵌附件发送（客户端会屏蔽 CSS 背景图，所以都用 img）
    const inlineAssets = [
        { cid: 'wolf-hero@mail', file: 'mail-hero.jpg', type: 'image/jpeg' },
        { cid: 'wolf-ridge@mail', file: 'mail-ridge.png', type: 'image/png' }
    ];
    function buildInlineParts(html) {
        if (!html) return [];
        const out = [];
        inlineAssets.forEach(a => {
            if (!new RegExp('cid:' + a.cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(html)) return;
            try {
                const dirs = [path.join(rootDir, 'public'), path.join(rootDir, 'data')];
                for (const d of dirs) {
                    const f = path.join(d, a.file);
                    if (fs.existsSync(f)) { out.push({ cid: a.cid, type: a.type, name: a.file, data: fs.readFileSync(f) }); break; }
                }
            } catch (e) { }
        });
        return out;
    }
    function inlineToDataUri(html, parts) {
        if (!html || !parts || !parts.length) return html;
        let out = html;
        parts.forEach(p => {
            const uri = 'data:' + (p.type || 'image/png') + ';base64,' + Buffer.from(p.data).toString('base64');
            out = out.split('cid:' + p.cid).join(uri);
        });
        return out;
    }

    // 用 data/emali.txt 的 HTML 模板渲染正文（{{scene}} / {{code}} / {{domain}} / {{from}}）
    function renderTemplate(scene, code) {
        const tpl = readTemplate();
        if (!tpl) return '';
        const c = getConfig();
        const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
        return tpl
            .replace(/\{\{\s*scene\s*\}\}/g, esc(scene || '邮箱'))
            .replace(/\{\{\s*code\s*\}\}/g, esc(code || ''))
            .replace(/\{\{\s*domain\s*\}\}/g, esc(c.domain || ''))
            .replace(/\{\{\s*from\s*\}\}/g, esc(c.from || ''));
    }

    function getDomain() {
        for (const f of [domainFile, domainFileAlt]) {
            try {
                const d = cleanDomain(fs.readFileSync(f, 'utf8'));
                if (d) return d;
            } catch (e) { }
        }
        return cleanDomain(process.env.WOLF_DOMAIN || '');
    }

    function saveDomain(raw) {
        const clean = cleanDomain(raw);
        if (!clean) throw new Error('域名格式不正确，请填形如 wolf.example.com 的域名（不要带路径）');
        fs.mkdirSync(path.dirname(domainFile), { recursive: true });
        fs.writeFileSync(domainFile, clean + '\n', { mode: 0o644 });
        return clean;
    }

    function getConfig() {
        const ini = readIni(iniFile);
        const domain = getDomain();
        const fromLocal = (ini.from_local || 'admin').replace(/[^a-zA-Z0-9._-]/g, '') || 'admin';
        const relayPort = Number(ini.smtp_port || 465);
        const relaySecure = ini.smtp_secure !== undefined ? String(ini.smtp_secure).toLowerCase() === 'true' : (relayPort === 465);
        return {
            domain: domain,
            domainFile: domainFile,
            fromLocal: fromLocal,
            from: domain ? (fromLocal + '@' + domain) : '',
            fromName: ini.smtp_from_name || '狼人杀',
            apiKey: ini.mail_api_key || process.env.RESEND_API_KEY || '',
            apiUrl: ini.mail_api_url || 'https://api.resend.com/emails',
            relayHost: ini.smtp_host || '',
            relayPort: relayPort,
            relaySecure: relaySecure,
            relayUser: ini.smtp_user || '',
            relayPass: ini.smtp_pass || ''
        };
    }

    function isConfigured() {
        return !!getDomain();
    }

    function saveConfig(patch) {
        const cur = readIni(iniFile);
        Object.keys(patch || {}).forEach(k => {
            if (patch[k] !== undefined) {
                if (patch[k] === '') delete cur[k]; else cur[k] = String(patch[k]).trim();
            }
        });
        const lines = Object.keys(cur).sort().map(k => k + '=' + cur[k]);
        fs.writeFileSync(iniFile, lines.join('\n') + '\n', { mode: 0o600 });
    }

    function remainingCooldown(key) {
        const t = lastSent.get(key) || 0;
        return Math.max(0, Math.ceil((120000 - (Date.now() - t)) / 1000));
    }
    function touch(key) { lastSent.set(key, Date.now()); }

    async function resolveMxHosts(rcptDomain) {
        try {
            const mx = await dns.promises.resolveMx(rcptDomain);
            mx.sort((a, b) => a.priority - b.priority);
            if (mx.length) return mx.map(x => x.exchange);
        } catch (e) { }
        return [rcptDomain];
    }

    async function sendDirect(opts) {
        const rcptDomain = opts.to.split('@')[1];
        const hosts = opts.mxHosts || await resolveMxHosts(rcptDomain);
        let lastErr = null;
        for (const h of hosts.slice(0, 4)) {
            try {
                await smtpSession({
                    host: h, port: opts.port || 25, secure: false, allowStartTls: true,
                    ehlo: opts.domain, servername: h, from: opts.from, fromName: opts.fromName,
                    to: opts.to, subject: opts.subject, text: opts.text, html: opts.html, inline: opts.inline, timeout: 20000
                });
                return { via: h };
            } catch (e) { lastErr = e; }
        }
        throw lastErr || new Error('未找到可投递的邮件服务器');
    }

    async function sendCodeMail(to, subject, code, sceneLabel) {
        fs.mkdirSync(path.dirname(outboxFile), { recursive: true });
        const c = getConfig();
        const body = '你的' + (sceneLabel || '邮箱') + '验证码是：' + code + '\n\n验证码 30 分钟内有效，每个用途最多每 2 分钟发送一次。\n如果这不是你的操作，请忽略本邮件。';
        const html = renderTemplate(sceneLabel || '验证', code);
        if (html) {
            try {
                // 本地预览无法解析 cid:，写成 data URI 便于浏览器直接查看
                const preview = inlineToDataUri(html, buildInlineParts(html));
                fs.writeFileSync(path.join(rootDir, 'data', 'mail-preview.html'), preview, { mode: 0o644 });
            } catch (e) { }
        }
        if (!isConfigured()) {
            const line = '[' + new Date().toISOString() + '] 收件人=' + to + ' 用途=' + (sceneLabel || '验证码') + ' 6位验证码=' + code + '（未在 data/domian.txt 配置域名，写入本地记录）\n';
            fs.appendFileSync(outboxFile, line, { mode: 0o600 });
            return { sent: false, outbox: true, msg: '已生成验证码（未在 data/domian.txt 填入网站域名，已暂存到 data/mail-outbox.log）' };
        }
        const mode = c.apiKey ? 'api' : (c.relayHost ? 'relay' : 'domain');
        const inline = buildInlineParts(html);
        try {
            if (mode === 'api') {
                await postJsonUrl(c.apiUrl, { Authorization: 'Bearer ' + c.apiKey }, {
                    from: (c.fromName ? c.fromName + ' <' + c.from + '>' : c.from),
                    to: [to], subject: subject, text: body, html: html ? inlineToDataUri(html, inline) : undefined
                });
            } else if (mode === 'relay') {
                await smtpSession({
                    host: c.relayHost, port: c.relayPort || 465, secure: c.relaySecure, allowStartTls: !c.relaySecure,
                    ehlo: c.domain, from: c.from, fromName: c.fromName,
                    user: c.relayUser || '', pass: c.relayPass || '',
                    to: to, subject: subject, text: body, html: html || undefined, inline: inline
                });
            } else {
                await sendDirect({ domain: c.domain, from: c.from, fromName: c.fromName, to: to, subject: subject, text: body, html: html || undefined, inline: inline });
            }
            fs.appendFileSync(outboxFile, '[' + new Date().toISOString() + '] 已发送 收件人=' + to + ' 发件人=' + c.from + ' 通道=' + mode + '\n', { mode: 0o600 });
        } catch (e) {
            fs.appendFileSync(outboxFile, '[' + new Date().toISOString() + '] 发送失败 收件人=' + to + ' 发件人=' + c.from + ' 通道=' + mode + ' 原因=' + e.message + '\n', { mode: 0o600 });
            throw e;
        }
        return { sent: true, outbox: false, msg: '验证码已用 ' + c.from + ' 发送至 ' + to + '（' + (mode === 'api' ? '443 HTTPS接口' : mode === 'relay' ? 'SMTP中继' : '域名MX直发') + '）' };
    }

    return { getConfig, isConfigured, saveConfig, getDomain, saveDomain, remainingCooldown, touch, sendCodeMail, smtpSession, sendDirect, renderTemplate, templateFile, domainFile, outboxFile };
}

module.exports = { createMailer, cleanDomain };
