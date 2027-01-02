/* =====================================================================
   public/app.js · 多人对局前端交互
   无构建步骤，由 wolf.js 直接以 /app.js 提供，版本号跟随页面注入
   读代码建议从 window.onload（文件底部）开始，再按下面的分段查找：
     01 房主阶段提示与操作区   02 身份徽章、语音       03 弹层、登录注册、账号设置
     04 管理控制台             05 大厅、玩家名片、商城   06 QQ、滚动、通用工具
     07 私聊与好友             08 建房、加房、房间操作   09 阶段与房间状态渲染
     10 结算、排行榜、音效与启动
   约定：后端接口优先走 getJson/postJson（自动带 token）；所有拼进 innerHTML 的
   用户输入必须过 escHtml；弹层统一由 id 管理显示状态；本文件不写样式，样式在 app.css
   ===================================================================== */
const $ = (id) => document.getElementById(id), ce = (t) => document.createElement(t);
    const each = (list, fn) => Array.prototype.forEach.call(list, fn);
    window.__APP_OK__ = true;
    (function () {
        const box = document.querySelector('.stars');
        if (!box || box.children.length) return;
        let seed = 20261121;
        const rnd = () => {
            seed = (seed * 1103515245 + 12345) % 2147483648;
            return seed / 2147483648;
        };
        for (let i = 0; i < 72; i++) {
            const dot = ce('span');
            const size = (1 + rnd() * 1.6).toFixed(2) + 'px';
            dot.style.left = (rnd() * 100).toFixed(2) + '%';
            dot.style.top = (rnd() * 62).toFixed(2) + '%';
            dot.style.width = size;
            dot.style.height = size;
            dot.style.opacity = (0.4 + rnd() * 0.55).toFixed(2);
            box.appendChild(dot);
        }
    })();
    (function () {
        const art = document.querySelector('.landscape');
        if (!art) return;
        function fitArt() {
            art.setAttribute('preserveAspectRatio',
                window.innerWidth <= 480 ? 'xMidYMax slice' : 'none');
        }
        fitArt();
        window.addEventListener('resize', fitArt);
    })();
    const VERSION = '202612312310';
    window.__VERSION__ = VERSION;

/* ── 01 房主阶段提示与操作区 ── */
    function showNetBanner(text, isErr) {
        const el = $('net-banner');
        if (!el) return;
        el.innerText = text;
        el.className = 'show' + (isErr ? '' : ' ok');
        if (!isErr) setTimeout(() => { el.className = ''; }, 2500);
    }
    (function healthCheck() {
        const url = '/api/version?t=' + Date.now();
        fetch(url, { cache: 'no-store' })
            .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .then(d => { window.__SERVER_VERSION__ = d.version || ''; })
            .catch(e => showNetBanner('服务器未连通[' + (e.message || '网络错误') + ']，登录一定失败，请先查隧道', true));
    })();

    let socket;
    try {
        socket = io({ transports: ['websocket', 'polling'], reconnection: true });
    } catch (e) {
        console.error('[socket.io 初始化失败]', e);
        showNetBanner('socket.io 客户端没加载成功，实时联机不可用[请检查 /socket.io/socket.io.js]', true);
        socket = { on: function () {}, emit: function () {}, connected: false, id: null };
    }
    let currentUser = sessionStorage.getItem('wolf_user') || '';
    let currentNickname = sessionStorage.getItem('wolf_nick') || '';
    let currentHostName = '';
    let currentRoomId = sessionStorage.getItem('wolf_room') || '';
    let selectedRoomId = '';

    function setRoomTab(tab) {
        const view = $('room-view');
        if (!view) return;
        view.setAttribute('data-tab', tab === 'chat' ? 'chat' : 'main');
        document.querySelectorAll('.room-tab').forEach(function (b) {
            b.classList.toggle('on', b.getAttribute('data-tab') === tab);
        });
    }
    let myRole = '';
    let currentPhase = 'waiting';
    let currentNightStep = '';
    let witchPendingKill = '';
    let hunterName = '';
    let lastGuardTarget = '';
    let isReady = false;
    let isAlive = true;
    let selectedTarget = '';
    let hasActed = false;
    let hostText = '';
    let lastListSig = '';
    let lastRoomData = null;

    const hostQueue = [];
    let hostShowing = false;
    let lastRenderedState = '';
    let hostTimer = null;
    const HOST_DURATION_DEFAULT = 3600;
    const HOST_DURATION_FAST = 2400;

    function showNextHostMsg() {
        if (hostTimer) { clearTimeout(hostTimer); hostTimer = null; }
        if (!hostQueue.length) { hostShowing = false; return; }
        hostShowing = true;
        const text = hostQueue.shift();
        hostText = text;
        const el = $('host-text');
        if (el) {
            el.innerHTML = hostHtml(text);
            el.classList.remove('host-in');
            void el.offsetWidth;
            el.classList.add('host-in');
        }
        const dur = hostQueue.length >= 3 ? HOST_DURATION_FAST : HOST_DURATION_DEFAULT;
        hostTimer = setTimeout(function () {
            hostTimer = null;
            if (hostQueue.length) showNextHostMsg();
            else hostShowing = false;
        }, dur);
    }

    function pushHostMsg(text, urgent) {
        if (!text) return;
        if (urgent) {
            hostQueue.length = 0;
            if (hostTimer) { clearTimeout(hostTimer); hostTimer = null; }
            hostShowing = false;
        }
        hostQueue.push(text);
        if (!hostShowing) showNextHostMsg();
    }

    function hostHtml(t) {
        return escHtml(String(t)).split('[[').join('<span class="dead-name">[').split(']]').join(']</span>');
    }

    function setHostText(text) { pushHostMsg(text, true); }

    function clearActionRows() {
        document.querySelectorAll('.action-row').forEach(function (r) { r.style.display = 'none'; });
        document.querySelectorAll('.action-btn').forEach(function (b) { b.classList.remove('active'); });
        if (currentPhase !== 'night' && currentPhase !== 'hunter_shoot') {
            selectedTarget = '';
            document.querySelectorAll('.player-item').forEach(function (p) { p.classList.remove('selected'); });
        }
    }

    function seatLetter(i) {
        let n = Math.max(0, parseInt(i, 10) || 0), s = '';
        do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
        return s;
    }
    function seatOf(name) {
        if (!lastRoomData) return '';
        const i = lastRoomData.players.findIndex(function (p) { return p.name === name; });
        if (i < 0) return '';
        return lastRoomData.players[i].seat || seatLetter(i);
    }
    function nickOf(name) {
        if (!lastRoomData) return name;
        const p = lastRoomData.players.find(function (x) { return x.name === name; });
        const nick = (p && (p.nickname || p.name)) || name;
        const seat = seatOf(name);
        return seat ? seat + ' ' + nick : nick;
    }

    let skyTimer = null;
    let skyIsNight = document.body.classList.contains('night-mode');
    function systemPrefersDark() {
        return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    }
    function applySky(wantNight) {
        if (systemPrefersDark()) wantNight = true;
        if (wantNight === skyIsNight) { if (skyTimer) { clearTimeout(skyTimer); skyTimer = null; } return; }
        if (skyTimer) clearTimeout(skyTimer);
        const delay = wantNight ? 0 : 120;
        skyTimer = setTimeout(function () {
            skyTimer = null;
            skyIsNight = wantNight;
            document.body.classList.toggle('night-mode', wantNight);
            document.documentElement.style.colorScheme = wantNight ? 'dark' : 'light';
        }, delay);
    }

    if (window.matchMedia) {
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        const onSysTheme = function () { applySky(mq.matches ? true : (currentPhase === 'night')); };
        if (mq.addEventListener) mq.addEventListener('change', onSysTheme);
        else if (mq.addListener) mq.addListener(onSysTheme);
        setTimeout(function () { if (mq.matches) applySky(true); }, 60);
    }

    function hidePanelNow() {
        const panel = $('action-panel');
        if (!panel) return;
        panel.classList.remove('on');
        panel.style.display = 'none';
        hideDock();
    }

    const DOCK_BTNS = {
        'guard-actions': [['守护', 'guard'], ['跳过', 'skip']],
        'wolf-actions': [['杀', 'kill'], ['不杀', 'skip']],
        'seer-actions': [['查验', 'check']],
        'witch-actions': [['用解药', 'save'], ['用毒药', 'poison'], ['跳过', 'skip']],
        'hunter-actions': [['开枪', 'shoot'], ['放弃', 'skip']],
        'day-actions': [['结束发言，准备投票', 'endDiscussion']]
    };

    function isWolfNightLike() {
        return currentPhase === 'night' && currentNightStep === 'wolf';
    }

    function hideDock() {
        const dock = $('action-dock');
        if (!dock) return;
        dock.style.display = 'none';
        dock.dataset.row = '';
        dock.innerHTML = '';
    }

    function showRowNow(rowId) {
        const panel = $('action-panel');
        if (panel) { panel.classList.remove('on'); panel.style.display = 'none'; }

        const dock = $('action-dock');
        if (!dock) return;

        let btns = DOCK_BTNS[rowId] || [];
        let tip = '';
        if (hasActed && rowId !== 'day-actions') {
            btns = [];
            tip = isWolfNightLike() ? '' : '你这一阶段已经行动过了，等其他人';
        }
        let tipHtml = '';
        if (rowId === 'witch-actions') {
            const kill = witchPendingKill || '';
            const usedSave = !!(lastRoomData && lastRoomData.antidoteUsed);
            const usedPoison = !!(lastRoomData && lastRoomData.poisonUsed);
            if (kill && !usedSave) btns = [['用解药救 ' + kill, 'save']].concat(btns.slice(1));
            if (kill) {
                tip = '昨晚' + kill + '倒在了血泊中';
                tipHtml = '昨晚<span class="tip-strong">' + escHtml(kill) + '</span>倒在了血泊中';
            } else {
                tip = '今晚没有人被袭击';
            }
            if (usedSave) tip += '（解药已用完）';
            if (usedPoison) tip += '（毒药已用完）';
        }
        const sig = rowId + '|' + btns.map(function (b) { return b[0]; }).join(',') + '|' + tip;
        if (dock.dataset.sig === sig && dock.style.display !== 'none' && dock.children.length) return;

        dock.dataset.sig = sig;
        dock.dataset.row = rowId;
        dock.innerHTML = '';
        dock.style.display = 'flex';

        if (tip) {
            const t = ce('div');
            t.className = 'dock-tip';
            if (tipHtml) t.innerHTML = tipHtml + (tip.indexOf('（') >= 0 ? '<span class="dock-tip-extra">' + tip.slice(tip.indexOf('（')) + '</span>' : '');
            else t.innerText = tip;
            dock.appendChild(t);
        }
        btns.forEach(function (pair) {
            const btn = ce('button');
            btn.type = 'button';
            btn.className = 'dock-btn';
            btn.innerText = pair[0];
            btn.onclick = function () {
                if (pair[1] === 'endDiscussion') return endDiscussion();
                setAction(pair[1], btn);
            };
            dock.appendChild(btn);
        });
        if (!btns.length && !tip) hideDock();
    }

    function paintActionPanel(room) {
        if (!room || !room.state) return;
        const me = (room.players || []).filter(function (p) { return p.name === currentUser; })[0];
        if (!me) return;
        if (room.state === 'night') {
            if (!me.alive) return hidePanelNow();
            if (me.hasActed && !isWolfRole(me.role)) return hidePanelNow();
            if (room.nightStep === 'guard' && me.role === '守卫') return showRowNow('guard-actions');
            if (room.nightStep === 'wolf' && isWolfRole(me.role)) return showRowNow('wolf-actions');
            if (room.nightStep === 'witch' && me.role === '女巫') return showRowNow('witch-actions');
            if (room.nightStep === 'seer' && me.role === '预言家') return showRowNow('seer-actions');
            return hidePanelNow();
        }
        if (room.state === 'hunter_shoot') {
            if (room.hunterName === me.name && !me.hasActed) return showRowNow('hunter-actions');
            return hidePanelNow();
        }
        if (room.state === 'day_discuss') {
            if (!me.alive || me.hasActed) return hidePanelNow();
            return showRowNow('day-actions');
        }
        hidePanelNow();
    }

    function desiredRow(room) {
        if (!room || !room.state) return '';
        const me = (room.players || []).filter(function (p) { return p.name === currentUser; })[0];
        if (!me) return '';
        if (room.state === 'night') {
            if (!me.alive) return '';
            if (me.hasActed && !isWolfRole(me.role)) return '';
            if (room.nightStep === 'guard' && me.role === '守卫') return 'guard-actions';
            if (room.nightStep === 'wolf' && isWolfRole(me.role)) return 'wolf-actions';
            if (room.nightStep === 'witch' && me.role === '女巫') return 'witch-actions';
            if (room.nightStep === 'seer' && me.role === '预言家') return 'seer-actions';
            return '';
        }
        if (room.state === 'hunter_shoot') return (room.hunterName === me.name && !me.hasActed) ? 'hunter-actions' : '';
        if (room.state === 'day_discuss') return (!me.alive || me.hasActed) ? '' : 'day-actions';
        return '';
    }

    function repaintTick() {
        if (!currentRoomId || !lastRoomData) return;
        if (lastRoomData.state === 'waiting' || lastRoomData.state === 'gameover') return;
        const want = desiredRow(lastRoomData);
        const panel = $('action-panel');
        if (!panel) return;
        let nowRow = '';
        panel.querySelectorAll('.action-row').forEach(function (r) {
            if (r.style.display !== 'none' && r.children.length) nowRow = r.id;
        });
        if (want === nowRow) {
            if (want && panel.style.display !== 'flex') {
                panel.style.display = 'flex';
                panel.classList.add('on');
            }
            if (!want) syncPanelEmpty();
            return;
        }
        if (want) showRowNow(want);
        else hidePanelNow();
    }

    if (!window.__panelTick) window.__panelTick = setInterval(repaintTick, 700);

    function refreshPanel() {
        refreshPanelCore();
        syncPanelEmpty();
        paintActionPanel(lastRoomData);
    }

    function syncPanelEmpty() {
        const panel = $('action-panel');
        if (!panel) return;
        if (panel.style.display === 'none') return;
        const rows = panel.querySelectorAll('.action-row');
        let any = false;
        rows.forEach(function (r) {
            if (r.style.display !== 'none' && r.children.length) any = true;
        });
        if (!any) panel.style.display = 'none';
    }

    function refreshPanelCore() {
        const panel = $('action-panel');
        const input = $('chat-input');
        if (!panel || !input) return;

        clearActionRows();

        applySky(currentPhase === 'night');

        if (currentPhase === 'hunter_shoot') {
            if (currentUser === hunterName && !hasActed) {
                showRowNow('hunter-actions');
                input.disabled = true;
                input.placeholder = '请选择开枪目标';
            } else {
                hidePanelNow();
                input.disabled = true;
                input.placeholder = '等待猎人开枪';
            }
            return;
        }

        if (!isAlive) {
            hidePanelNow();
            input.disabled = true;
            input.placeholder = '你已出局，仍然不能看见身份，静看局势';
            return;
        }

        if (currentPhase === 'night') {
            if (hasActed && !(currentNightStep === 'wolf' && isWolfRole(myRole))) {
                hidePanelNow();
                input.disabled = true;
                input.placeholder = '天黑，禁止发言';
                return;
            }

            if (currentNightStep === 'guard' && myRole === '守卫') {
                showRowNow('guard-actions');
                input.disabled = true;
                input.placeholder = '天黑，禁止发言';
            } else if (currentNightStep === 'wolf' && isWolfRole(myRole)) {
                showRowNow('wolf-actions');
                input.disabled = false;
                input.placeholder = hasActed ? '已提交,可重新选一次' : '可以和队友交流，不会被别人看见';
            } else if (currentNightStep === 'witch' && myRole === '女巫') {
                showRowNow('witch-actions');
                input.disabled = true;
                input.placeholder = '天黑，禁止发言';
                const saveBtn = $('witch-save-btn');
                const usedSave = !!(lastRoomData && lastRoomData.antidoteUsed);
                const usedPoison = !!(lastRoomData && lastRoomData.poisonUsed);
                const poisonBtn = $('witch-poison-btn');
                if (usedSave) {
                    saveBtn.innerText = '解药已用完';
                    saveBtn.disabled = true;
                } else if (witchPendingKill) {
                    const meObj = ((lastRoomData && lastRoomData.players) || []).filter(function (x) { return x.name === currentUser; })[0];
                    const myNick = meObj ? (meObj.nickname || meObj.name) : '';
                    if (witchPendingKill === myNick) {
                        saveBtn.innerText = '狼人目标是你，不能自救';
                        saveBtn.disabled = true;
                    } else {
                        saveBtn.innerText = '用解药救 ' + witchPendingKill;
                        saveBtn.disabled = false;
                    }
                } else {
                    saveBtn.innerText = '用解药[平安夜]';
                    saveBtn.disabled = true;
                }
                if (poisonBtn) {
                    if (usedPoison) { poisonBtn.innerText = '毒药已用完'; poisonBtn.disabled = true; }
                    else { poisonBtn.innerText = '用毒药'; poisonBtn.disabled = false; }
                }
            } else if (currentNightStep === 'seer' && myRole === '预言家') {
                showRowNow('seer-actions');
                input.disabled = true;
                input.placeholder = '天黑，禁止发言';
            } else {
                hidePanelNow();
                input.disabled = true;
                input.placeholder = '天黑，禁止发言';
            }
        } else if (currentPhase === 'day_discuss') {
            input.disabled = false;
            input.placeholder = '天亮了，请讨论';
            if (hasActed) {
                hidePanelNow();
            } else {
                showRowNow('day-actions');
            }
        } else if (currentPhase === 'day_vote') {
            hidePanelNow();
            input.disabled = false;
            const total = lastRoomData ? lastRoomData.players.filter(function (p) { return p.alive; }).length : 0;
            const done = lastRoomData ? Object.keys(lastRoomData.votes || {}).length : 0;
            input.placeholder = '投票中[' + done + '/' + total + ']，可继续讨论';
        } else {
            hidePanelNow();
            input.disabled = false;
            input.placeholder = currentPhase === 'waiting'
                ? '输入消息'
                : '输入讨论内容';
        }
    }

    socket.on('connect', function () {
        if (currentUser) socket.emit('identify', { token: userToken, nickname: currentNickname || currentUser });
        if (currentUser && currentRoomId) {
            socket.emit('joinRoom', { roomId: currentRoomId, user: currentUser, nickname: currentNickname || currentUser });
        }
    });


    const WOLF_ROLES = ['狼人', '狼王'];
/* ── 02 身份徽章、语音 ── */
    function isWolfRole(r) { return WOLF_ROLES.indexOf(r) >= 0; }
    const ROLE_INFO = {
        '狼人': { faction: 'wolf', hint: '夜晚与狼队商议，击杀一名玩家' },
        '狼王': { faction: 'wolf', hint: '被放逐或毒杀后，可以开枪带走一人' },
        '预言家': { faction: 'god', hint: '每晚查验一名玩家的阵营' },
        '女巫': { faction: 'god', hint: '拥有一瓶解药和一瓶毒药' },
        '猎人': { faction: 'god', hint: '出局时可以开枪带走一人' },
        '守卫': { faction: 'god', hint: '每晚守护一人，不能连续守同一人' },
        '白痴': { faction: 'god', hint: '被放逐时翻牌免死，之后失去投票权' },
        '平民': { faction: 'villager', hint: '没有技能，用发言和投票找出狼人' }
    };
    function setRoleBadge(role) {
        myRole = role || '';
        const rt = $('role-text');
        const badge = $('my-role-badge');
        const hint = $('role-hint');
        const emblem = badge ? badge.querySelector('.role-emblem') : null;
        if (!role) {
            if (rt) { rt.innerText = ''; rt.style.color = ''; }
            if (hint) hint.innerText = '';
            if (emblem) emblem.innerText = '';
            if (badge) {
                badge.style.display = 'none';
                badge.removeAttribute('data-role');
                badge.removeAttribute('data-faction');
            }
            return;
        }
        const info = ROLE_INFO[role] || { faction: 'villager', hint: '' };
        if (rt) { rt.innerText = role; rt.style.color = ''; }
        if (hint) hint.innerText = info.hint;
        if (emblem) emblem.innerText = String(role).charAt(0);
        if (badge) {
            badge.style.display = 'flex';
            badge.dataset.role = role;
            badge.dataset.faction = info.faction;
        }
    }
    socket.on('assignRole', function (role) {
        setRoleBadge(role);
        if (role) { roleRevealShown = false; showRoleReveal(role); }
        const box = $('chat-box');
        if (box) box.innerHTML = '';
    });

    socket.on('hostMsg', function (msg) {
        const text = (msg && typeof msg === 'object') ? String(msg.text || '') : String(msg || '');
        pushHostMsg(text, false);
    });


    let voiceOn = false;
    let voiceStream = null;
    let voiceCtx = null;
    let voiceLevelTimer = 0;
    let voiceCount = 0;
    let voiceBusy = false;
    const voicePeers = new Map();

    const MIC_ICON_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
        + '<rect x="9" y="2.6" width="6" height="10.4" rx="3"/>'
        + '<path d="M5.2 11a6.8 6.8 0 0 0 13.6 0"/>'
        + '<path d="M12 17.8V21"/><path d="M8.6 21h6.8"/>'
        + '</svg>';
    const MIC_ICON_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
        + '<rect x="9" y="2.6" width="6" height="10.4" rx="3"/>'
        + '<path d="M5.2 11a6.8 6.8 0 0 0 10.8 5.4"/>'
        + '<path d="M12 17.8V21"/><path d="M8.6 21h6.8"/>'
        + '<path d="M3.4 3.4l17.2 17.2"/>'
        + '</svg>';

    function setSpeakDot(name, on) {
        document.querySelectorAll('.p-speak').forEach(function (el) {
            if (el.getAttribute('data-name') === name) el.classList.toggle('on', !!on);
        });
    }
    function clearSpeakDots() {
        document.querySelectorAll('.p-speak').forEach(function (el) { el.classList.remove('on'); });
    }
    function voiceTip(msg, isErr) {
        const el = $('voice-tip');
        if (!el) return;
        if (!msg) { el.style.display = 'none'; el.innerText = ''; return; }
        el.style.display = 'block';
        el.className = 'voice-tip' + (isErr ? '' : ' ok');
        el.innerText = msg;
        clearTimeout(el._timer);
        if (!isErr) el._timer = setTimeout(function () { el.style.display = 'none'; }, 5000);
    }
    function voiceStatusUI() {
        const mic = $('mic-btn');
        if (mic) {
            mic.innerHTML = voiceOn ? MIC_ICON_ON : MIC_ICON_OFF;
            mic.classList.toggle('on', voiceOn);
            mic.title = voiceOn ? '闭麦' : '开麦';
            mic.setAttribute('aria-label', voiceOn ? '闭麦' : '开麦');
        }
    }
    function voiceKickAudio() {
        document.querySelectorAll('#voice-audios audio').forEach(function (a) {
            const pr = a.play();
            if (pr && pr.catch) pr.catch(function () { });
        });
    }
    document.addEventListener('click', voiceKickAudio, true);

    function voiceAttachMic(pc) {
        if (!voiceStream) return false;
        let ok = false;
        voiceStream.getTracks().forEach(function (t) {
            try { pc.addTrack(t, voiceStream); ok = true; } catch (e) { }
        });
        return ok;
    }
    function voiceCreatePeer(id, name, initiator, withMic) {
        if (!id) return null;
        let entry = voicePeers.get(id);
        if (entry) return entry;
        let pc;
        try {
            pc = new RTCPeerConnection({
                iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }]
            });
        } catch (e) { return null; }
        entry = { pc: pc, name: name || '玩家', pending: [], remoteSet: false, hasMic: false };
        voicePeers.set(id, entry);

        pc.onicecandidate = function (ev) {
            if (ev.candidate) socket.emit('voiceSignal', { to: id, signal: { candidate: ev.candidate } });
        };
        pc.ontrack = function (ev) {
            const stream = (ev.streams && ev.streams[0]) || new MediaStream([ev.track]);
            let a = $('va-' + id);
            if (!a) {
                a = ce('audio');
                a.id = 'va-' + id;
                a.autoplay = true;
                a.playsInline = true;
                a.style.display = 'none';
                $('voice-audios').appendChild(a);
            }
            a.srcObject = stream;
            const pr = a.play();
            if (pr && pr.catch) pr.catch(function () {
                voiceTip('点一下页面任意位置，恢复语音声音', true);
            });
        };
        pc.onconnectionstatechange = function () {
            if (pc.connectionState === 'failed' || pc.connectionState === 'closed') voiceDropPeer(id);
        };
        if (withMic && voiceStream) entry.hasMic = voiceAttachMic(pc);
        if (initiator) voiceOfferTo(id, entry);
        return entry;
    }
    function voiceOfferTo(id, entry) {
        try {
            entry.pc.createOffer()
                .then(function (offer) { return entry.pc.setLocalDescription(offer); })
                .then(function () { socket.emit('voiceSignal', { to: id, signal: { sdp: entry.pc.localDescription } }); })
                .catch(function () { voiceDropPeer(id); });
        } catch (e) { }
    }
    function voiceDropPeer(id) {
        const entry = voicePeers.get(id);
        if (entry) {
            try { entry.pc.close(); } catch (e) { }
            voicePeers.delete(id);
            setSpeakDot(entry.name, false);
        }
        const a = $('va-' + id);
        if (a) { try { a.srcObject = null; } catch (e) { } a.remove(); }
    }
    function voiceListenSpeakers(peers) {
        (peers || []).forEach(function (p) {
            if (!p || !p.id) return;
            if (voicePeers.has(p.id)) return;
            voiceCreatePeer(p.id, p.nickname || p.name, true, voiceOn);
        });
        voiceStatusUI();
    }
    function voiceConnectAudience(peers) {
        (peers || []).forEach(function (p) {
            if (!p || !p.id) return;
            let entry = voicePeers.get(p.id);
            if (!entry) {
                voiceCreatePeer(p.id, p.nickname || p.name, true, true);
                return;
            }
            if (voiceStream && !entry.hasMic) {
                entry.hasMic = voiceAttachMic(entry.pc);
                voiceOfferTo(p.id, entry);
            }
        });
        voiceStatusUI();
    }

    function startLocalVoiceLevel() {
        stopLocalVoiceLevel();
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx || !voiceStream) return;
            const ctx = new Ctx();
            voiceCtx = ctx;
            const src = ctx.createMediaStreamSource(voiceStream);
            const ana = ctx.createAnalyser();
            ana.fftSize = 512;
            ana.smoothingTimeConstant = 0.65;
            src.connect(ana);
            const buf = new Uint8Array(ana.frequencyBinCount);
            let last = false;
            voiceLevelTimer = setInterval(function () {
                if (!voiceOn) return;
                ana.getByteFrequencyData(buf);
                let sum = 0;
                for (let i = 0; i < buf.length; i++) sum += buf[i];
                const level = sum / buf.length;
                const now = level > 38;
                if (now !== last) {
                    last = now;
                    setSpeakDot(currentUser, now);
                    socket.emit('voiceSpeaking', { on: now });
                }
            }, 150);
        } catch (e) { }
    }
    function stopLocalVoiceLevel() {
        if (voiceLevelTimer) { clearInterval(voiceLevelTimer); voiceLevelTimer = 0; }
        if (voiceCtx) { try { voiceCtx.close(); } catch (e) { } voiceCtx = null; }
    }

    async function toggleMic() {
        if (voiceBusy) return;
        if (voiceOn) { micMute(); return; }
        if (!window.isSecureContext) {
            voiceTip('语音聊天需要 HTTPS 访问（localhost 除外）当前是 HTTP，浏览器会直接拒绝麦克风', true);
            return;
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.RTCPeerConnection) {
            voiceTip('当前浏览器不支持语音聊天', true);
            return;
        }
        const reuse = voiceStream && voiceStream.getAudioTracks().some(function (t) { return t.readyState === 'live'; });
        voiceBusy = true;
        try {
            if (!reuse) {
                voiceTip('正在申请麦克风权限…', false);
                voiceStream = await navigator.mediaDevices.getUserMedia({
                    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
                    video: false
                });
            }
        } catch (e) {
            voiceStream = null;
            voiceBusy = false;
            const msg = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')
                ? '麦克风权限被拒绝请在浏览器地址栏左侧允许麦克风后重试'
                : e && e.name === 'NotFoundError'
                    ? '没有检测到麦克风设备'
                    : '打不开麦克风：' + ((e && e.name) || '未知错误');
            voiceTip(msg, true);
            return;
        }
        voiceBusy = false;
        voiceStream.getTracks().forEach(function (t) { t.enabled = true; });
        voiceOn = true;
        voiceStatusUI();
        socket.emit('voiceOn');
        startLocalVoiceLevel();
        voiceTip('麦克风已打开，房间里所有人都能听见你', false);
        Array.from(voicePeers.entries()).forEach(function (pair) {
            const entry = pair[1];
            if (voiceStream && !entry.hasMic) {
                entry.hasMic = voiceAttachMic(entry.pc);
                voiceOfferTo(pair[0], entry);
            }
        });
    }

    function micMute() {
        voiceOn = false;
        stopLocalVoiceLevel();
        if (voiceStream) {
            voiceStream.getTracks().forEach(function (t) { t.enabled = false; });
        }
        setSpeakDot(currentUser, false);
        socket.emit('voiceOff');
        voiceStatusUI();
        voiceTip('已闭麦，仍然可以收听其他人', false);
    }

    function stopVoice(hard) {
        const wasOn = voiceOn || !!voiceStream;
        voiceOn = false;
        stopLocalVoiceLevel();
        if (voiceStream) {
            try { voiceStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { }
            voiceStream = null;
        }
        Array.from(voicePeers.keys()).forEach(voiceDropPeer);
        voicePeers.clear();
        clearSpeakDots();
        if (wasOn) socket.emit('voiceOff');
        if (hard) voiceCount = 0;
        voiceStatusUI();
        if (hard) voiceTip('语音已关闭', false);
    }

    socket.on('voiceAudience', function (d) {
        voiceConnectAudience(d && d.peers);
    });
    socket.on('voiceSpeakers', function (d) {
        voiceListenSpeakers(d && d.peers);
    });
    socket.on('voiceNewcomer', function (p) {
        if (!voiceOn || !p || !p.id) return;
        voiceCreatePeer(p.id, p.nickname || p.name, true, true);
    });
    socket.on('voicePeerOn', function (p) {
        if (p) voiceTip((p.nickname || p.name) + ' 开麦了', false);
    });
    socket.on('voicePeerMute', function (p) {
        if (!p) return;
        const entry = voicePeers.get(p.id);
        if (entry) setSpeakDot(entry.name, false);
        voiceTip((p.nickname || p.name || '对方') + ' 闭麦了', false);
    });
    socket.on('voicePeerOff', function (p) {
        voiceDropPeer(p && p.id);
        if (p) voiceTip((p.nickname || p.name || '对方') + ' 离开了语音', false);
    });
    socket.on('voiceState', function (d) {
        voiceCount = (d && typeof d.on === 'number') ? d.on : 0;
        voiceStatusUI();
    });
    socket.on('voiceSpeaking', function (d) { if (d && typeof d.name === 'string' && d.name) setSpeakDot(d.name, !!d.on); });
    socket.on('voiceSignal', async function (msg) {
        if (!msg || !msg.from) return;
        let entry = voicePeers.get(msg.from);
        if (!entry) {
            voiceCreatePeer(msg.from, msg.name || '玩家', false, voiceOn);
            entry = voicePeers.get(msg.from);
            if (!entry) return;
        }
        const pc = entry.pc;
        const signal = msg.signal || {};
        try {
            if (signal.sdp) {
                if (signal.sdp.type === 'offer') {
                    await pc.setRemoteDescription(signal.sdp);
                    entry.remoteSet = true;
                    for (const c of entry.pending) { try { await pc.addIceCandidate(c); } catch (e) { } }
                    entry.pending = [];
                    const answer = await pc.createAnswer();
                    await pc.setLocalDescription(answer);
                    socket.emit('voiceSignal', { to: msg.from, signal: { sdp: pc.localDescription } });
                } else if (signal.sdp.type === 'answer') {
                    await pc.setRemoteDescription(signal.sdp);
                    entry.remoteSet = true;
                    for (const c of entry.pending) { try { await pc.addIceCandidate(c); } catch (e) { } }
                    entry.pending = [];
                }
            } else if (signal.candidate) {
                if (entry.remoteSet) await pc.addIceCandidate(signal.candidate).catch(function () { });
                else entry.pending.push(signal.candidate);
            }
        } catch (e) { }
    });
    socket.on('disconnect', function () {
        if (voiceOn || voiceStream || voicePeers.size) {
            stopVoice(true);
            voiceTip('连接已断开，语音已停止，重连后可重新开麦', true);
        }
    });
    window.addEventListener('beforeunload', function () { if (voiceOn) stopVoice(true); });

    voiceStatusUI();

    socket.on('phaseDeadline', function (data) {
        phaseDeadline = data && data.at ? data : null;
        if (lastRoomData) applyRoomUpdate(lastRoomData);
    });

    socket.on('nudge', function (data) {
        const from = (data && data.from) || '房主';
        uiConfirm(from + ' 在催你准备，现在就去点「准备就绪」吗？', function () { toggleReady(); });
    });

    socket.on('witchInfo', function (data) {
        witchPendingKill = data.pendingKill || '';
        if (myRole === '女巫' && currentPhase === 'night' && currentNightStep === 'witch') {
            refreshPanel();
        }
    });

    socket.on('guardInfo', function (data) {
        lastGuardTarget = data.lastTarget || '';
    });

/* ── 03 弹层、登录注册、账号设置 ── */
    function resetAuthBtn() {
        const btn = $('login-submit');
        if (btn) { btn.disabled = false; btn.innerText = '登录'; }
        const box = $('msg-box');
        if (box) { box.style.display = 'none'; box.innerText = ''; }
    }
    function keepSubmitVisible() {
        const btn = $('login-submit');
        if (!btn) return;
        const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
        const r = btn.getBoundingClientRect();
        if (r.bottom > vh - 12 || r.top < 8) {
            btn.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
    }
    let uiDialogCb = null;
    function uiDialogClose(ok) {
        const d = $('ui-dialog');
        if (d) d.style.display = 'none';
        const cb = uiDialogCb;
        uiDialogCb = null;
        if (cb) cb(!!ok);
    }
    function openUiDialog(text, showCancel, onOk, onCancel, okText) {
        const box = $('ui-dialog');
        if (!box) return;
        $('ui-dialog-text').innerText = String(text || '');
        $('ui-dialog-cancel').style.display = showCancel ? '' : 'none';
        $('ui-dialog-ok').innerText = okText || (showCancel ? '确定' : '知道了');
        uiDialogCb = function (ok) {
            if (ok) { if (onOk) onOk(); return; }
            if (onCancel) onCancel();
        };
        box.style.display = 'flex';
    }
    function uiConfirm(text, onOk, onCancel, okText) { openUiDialog(text, true, onOk, onCancel, okText); }
    function uiAlert(text, onOk) { openUiDialog(text, false, onOk, null); }

    function noticeToHtml(text) {
        const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
        const sections = [];
        let title = '更新公告';
        let cur = null;
        function addSection(red, name) {
            cur = { red: !!red, title: String(name || ''), items: [] };
            sections.push(cur);
            return cur;
        }
        function addItem(item) {
            if (!cur) addSection(false, '');
            cur.items.push(String(item || ''));
        }
        lines.forEach(function (raw) {
            const line = String(raw || '').trim();
            if (!line || line.charAt(0) === ';' || line.indexOf('//') === 0) return;
            if (/^#\s+/.test(line)) {
                title = line.replace(/^#\s+/, '');
                return;
            }
            if (/^##\s+/.test(line)) {
                let name = line.replace(/^##\s+/, '');
                let red = false;
                if (/^!red\s+/i.test(name)) { red = true; name = name.replace(/^!red\s+/i, ''); }
                if (/^\[red\]\s*/i.test(name)) { red = true; name = name.replace(/^\[red\]\s*/i, ''); }
                addSection(red, name);
                return;
            }
            if (/^(?:-|\*|·)\s+/.test(line)) {
                addItem(line.replace(/^(?:-|\*|·)\s+/, ''));
                return;
            }
            if (/^(?:[ivxlcdm]+|\d+)[.、)]\s+/i.test(line)) {
                addItem(line);
                return;
            }
            addItem(line);
        });
        let html = '';
        sections.forEach(function (sec) {
            if (sec.title) html += '<div class="notice-sec' + (sec.red ? ' red' : '') + '">' + escHtml(sec.title) + '</div>';
            sec.items.forEach(function (item) {
                if (item.trim()) html += '<div class="notice-item">' + escHtml(item) + '</div>';
            });
        });
        if (!sections.length) html = '<div class="notice-item">' + escHtml(text || '暂无公告') + '</div>';
        return { title: title, html: html };
    }

    function loadUpdateNotice() {
        const body = $('notice-body');
        const heading = $('notice-title');
        if (!body) return Promise.resolve();
        body.innerHTML = '<div class="notice-item">正在读取公告…</div>';
        return fetch('/api/notice', { cache: 'no-store' })
            .then(function (res) { return res.json(); })
            .then(function (data) {
                if (!data || data.ok === false) {
                    if (heading) heading.textContent = '更新公告';
                    body.innerHTML = '<div class="notice-item">没有找到公告文件 notice.txt，请把公告文本放到服务端根目录</div>';
                    return;
                }
                const parsed = noticeToHtml(data.text || '');
                if (heading) heading.textContent = parsed.title;
                body.innerHTML = parsed.html;
            })
            .catch(function () {
                if (heading) heading.textContent = '更新公告';
                body.innerHTML = '<div class="notice-item">公告读取失败，请检查根目录的 notice.txt</div>';
            });
    }

    function showUpdateNotice() {
        const box = $('notice-dialog');
        if (!box) return;
        loadUpdateNotice().then(function () {
            const body = $('notice-body');
            if (body) body.scrollTop = 0;
            box.style.display = 'flex';
        });
    }
    function closeUpdateNotice() {
        const box = $('notice-dialog');
        if (box) box.style.display = 'none';
    }

    function closeAuth() {
        $('auth-modal').style.display = 'none';
        const ae = document.activeElement;
        if (ae && ae.blur) ae.blur();
    }

    let forgotUser = '';
    function forgotMsg(text, isErr) {
        const box = $('forgot-msg');
        box.innerText = text;
        box.className = 'msg ' + (isErr ? 'err' : 'ok');
        box.style.display = 'block';
        if (!isErr) setTimeout(function () { if (box.innerText === text) box.style.display = 'none'; }, 3500);
    }
    function closeForgot() {
        const modal = $('forgot-modal');
        if (modal) modal.style.display = 'none';
    }
    function closeProfile() {
        $('profile-modal').style.display = 'none';
    }
    function pfMsg(text, isErr) {
        const box = $('pf-msg');
        box.innerText = text;
        box.className = 'msg ' + (isErr ? 'err' : 'ok');
        box.style.display = 'block';
    }
    let __lastAuthTap = 0;
    function authTapOnce() {
        const now = Date.now();
        if (now - __lastAuthTap < 500) return false;
        __lastAuthTap = now;
        return true;
    }
    function pointInEl(x, y, el) {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    }
    document.addEventListener('pointerdown', function (e) {
        const m = $('auth-modal');
        if (!m || !m.style.display || m.style.display === 'none') return;
        if (!pointInEl(e.clientX, e.clientY, $('login-submit'))) return;
        login();
    }, { capture: true, passive: true });

    document.addEventListener('contextmenu', function (e) {
        const t = e.target && e.target.closest ? e.target.closest('button, .mp-btn, .btn, .action-btn') : null;
        if (t) e.preventDefault();
    }, true);

    window.addEventListener('error', function (e) {
        try {
            const where = e && e.lineno ? '[' + (e.lineno) + '行]' : '';
            showMsg('页面脚本异常' + where + '：' + ((e && e.message) || '未知错误'), true);
            console.error('页面脚本异常', e && e.message, e && e.filename, e && e.lineno);
        } catch (x) { }
    });
    window.addEventListener('unhandledrejection', function (e) {
        try { showMsg('请求异常：' + ((e && e.reason && e.reason.message) || '未知错误'), true); } catch (x) {}
    });
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', function () {
            const m = $('auth-modal');
            if (m && getComputedStyle(m).display !== 'none') keepSubmitVisible();
        });
    }
    ['l-user', 'l-pwd'].forEach(function (id) {
        const el = $(id);
        if (el) el.addEventListener('focus', function () { setTimeout(keepSubmitVisible, 350); });
    });
    (function () {
        const m = $('auth-modal');
        if (!m) return;
        m.addEventListener('touchstart', function (e) {
            if (e.target === m) {
                const ae = document.activeElement;
                if (ae && ae.blur) ae.blur();
            }
        }, { passive: true });
    })();

    async function postJson(url, body) {
        if (userToken && body && typeof body === 'object' && !body.token) body.token = userToken;
        const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, 10000);
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                signal: ctrl ? ctrl.signal : undefined
            });
            const text = await res.text();
            let parsed = null;
            try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
            if (!res.ok) {
                if (isSessionExpiredMsg(res.status, parsed)) { handleSessionExpired(); return parsed || { ok: false, msg: '登录状态已失效' }; }
                if (parsed && parsed.msg) return parsed;
                throw new Error('HTTP ' + res.status);
            }
            if (!parsed) throw new Error('返回内容不是 JSON[可能是网关错误页]');
            return parsed;
        } finally { clearTimeout(timer); }
    }
    async function getJson(url) {
        const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, 10000);
        try {
            const res = await fetch(url, {
                headers: userToken ? { 'x-auth-token': userToken } : {},
                signal: ctrl ? ctrl.signal : undefined
            });
            const text = await res.text();
            let parsed = null;
            try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
            if (!res.ok) {
                if (isSessionExpiredMsg(res.status, parsed)) { handleSessionExpired(); return parsed || { ok: false, msg: '登录状态已失效' }; }
                if (parsed && parsed.msg) return parsed;
                throw new Error('HTTP ' + res.status);
            }
            if (!parsed) throw new Error('返回内容不是 JSON');
            return parsed;
        } finally { clearTimeout(timer); }
    }
    async function authRequest(path, params) {
        let firstErr = null;
        try { return await postJson(path, params); } catch (e) { firstErr = e; }
        try {
            const q = Object.assign({}, params);
            delete q.token;
            return await getJson(path + '?' + new URLSearchParams(q).toString());
        }
        catch (e) { throw firstErr; }
    }
    function showMsg(text, isErr) {
        const box = $('msg-box');
        box.innerText = text;
        box.className = 'msg ' + (isErr ? 'err' : 'ok');
        box.style.display = 'block';
        setTimeout(function () { box.style.display = 'none'; }, 3000);
    }
    /* 登录状态失效：清掉本地登录态并回到登录入口，由用户主动重新登录 */
    let sessionExpiredRedirecting = false;
    function isSessionExpiredMsg(status, d) {
        if (status !== 401 || !d || !d.msg) return false;
        const m = String(d.msg).trim();
        /* 只认服务端明确的会话失效文案，避免「请先登录并进入该房间后再查看日志」这类权限提示把人踢下线 */
        return m === '请先登录' || m === '登录状态已失效' || m === '登录状态已失效，请重新登录';
    }
    /* 失效提示条：当前页先显示，再自动跳转登录界面 */
    function showSessionExpiredToast() {
        let el = $('session-expired-toast');
        if (!el) {
            el = ce('div');
            el.id = 'session-expired-toast';
            el.setAttribute('data-dn', '');
            el.setAttribute('role', 'alert');
            el.innerText = '登录状态已失效，请重新登录';
            document.body.appendChild(el);
        }
        el.classList.add('on');
        setTimeout(function () { el.classList.remove('on'); }, 3000);
    }
    function handleSessionExpired() {
        if (sessionExpiredRedirecting) return;
        const hadSession = !!(userToken || localStorage.getItem('wolf_token') || sessionStorage.getItem('wolf_user'));
        localStorage.removeItem('wolf_token');
        sessionStorage.removeItem('wolf_user');
        sessionStorage.removeItem('wolf_nick');
        sessionStorage.removeItem('wolf_admin');
        sessionStorage.removeItem('wolf_admin_token');
        sessionStorage.removeItem('wolf_room');
        userToken = '';
        currentUser = '';
        /* 本来就没有登录态：不跳转，避免未登录页面被 401 反复刷新 */
        if (!hadSession) return;
        sessionExpiredRedirecting = true;
        sessionStorage.setItem('wolf_relogin', '1');
        showSessionExpiredToast();
        setTimeout(function () { location.replace(location.pathname + location.search); }, 1200);
    }
    function logout() {
        sessionStorage.removeItem('wolf_user');
        localStorage.removeItem('wolf_token');
        userToken = '';
        sessionStorage.removeItem('wolf_admin');
        sessionStorage.removeItem('wolf_admin_token');
        adminToken = '';
        showAdminEntry(false);
        sessionStorage.removeItem('wolf_room');
        if (currentRoomId) socket.emit('leaveRoom', { roomId: currentRoomId, user: currentUser });
        location.href = location.pathname;
    }
    let adminToken = sessionStorage.getItem('wolf_admin_token') || '';
    let userToken = localStorage.getItem('wolf_token') || '';

/* ── 04 管理控制台 ── */
    function showAdminEntry(on) {
        const b = $('admin-btn');
        if (b) b.style.display = on ? 'inline-block' : 'none';
    }
    function restoreAdminEntry() {
        adminToken = sessionStorage.getItem('wolf_admin_token') || '';
        showAdminEntry(sessionStorage.getItem('wolf_admin') === '1' && !!adminToken);
    }

    function admToast(text) {
        let t = $('adm-toast');
        if (!t) {
            t = ce('div');
            t.id = 'adm-toast';
            document.body.appendChild(t);
        }
        t.innerText = text;
        t.className = 'show';
        clearTimeout(admToast._timer);
        admToast._timer = setTimeout(function () { t.className = ''; }, 2200);
    }

    function admEsc(x) {
        return String(x === null || x === undefined ? '' : x)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    async function admApi(path, body) {
        const opt = { cache: 'no-store', headers: { 'x-admin-token': adminToken } };
        if (body) {
            opt.method = 'POST';
            opt.headers['Content-Type'] = 'application/json';
            opt.body = JSON.stringify(body);
        }
        try {
            const res = await fetch(path + '?t=' + encodeURIComponent(adminToken), opt);
            let data = null;
            try { data = await res.json(); } catch (e) { data = null; }
            if (!res.ok) return { ok: false, msg: (data && data.msg) || ('服务器返回 HTTP ' + res.status) };
            return data || { ok: false, msg: '返回内容为空' };
        } catch (e) {
            return { ok: false, msg: '连不上服务器：' + e.message };
        }
    }

    let admDbToken = '';
    let admPollTimer = null;
    let admOverview = null;
    let admCardPendingFile = null;
    let admCards = [];

    function admCardPickFile(file) {
        if (!file) return;
        if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type || '')) {
            admToast('请选择 PNG、JPG、WebP 或 GIF 图片');
            const bad = $('adm-card-file');
            if (bad) bad.value = '';
            return;
        }
        admCardPendingFile = file;
        const nameEl = $('adm-card-file-name');
        if (nameEl) nameEl.innerText = file.name;
        const base = file.name.replace(/\.[^.]+$/, '');
        const parts = base.split(/\s*[-－—]\s*/);
        let nm = base, pr = 300, ds = '';
        if (parts.length >= 2 && parts[0].trim() && /^\d+$/.test(parts[1])) {
            nm = parts[0].trim();
            pr = Math.min(1000000, parseInt(parts[1], 10));
            ds = parts.slice(2).join('-').trim();
        }
        const ni = $('adm-card-name'); if (ni) ni.value = nm.slice(0, 40);
        const pi = $('adm-card-price'); if (pi) pi.value = String(pr);
        const di = $('adm-card-desc'); if (di) di.value = ds;
        const reader = new FileReader();
        reader.onload = function () {
            const pv = $('adm-card-new-preview');
            if (pv) { pv.src = String(reader.result || ''); pv.style.display = 'block'; }
        };
        reader.readAsDataURL(file);
    }

    function admCardCompress(file, cb) {
        const reader = new FileReader();
        reader.onload = function () {
            const img = new Image();
            img.onload = function () {
                try {
                    const maxW = 1400, maxH = 1800;
                    const scale = Math.min(1, maxW / img.width, maxH / img.height);
                    const w = Math.max(1, Math.round(img.width * scale));
                    const h = Math.max(1, Math.round(img.height * scale));
                    const cv = ce('canvas');
                    cv.width = w; cv.height = h;
                    const g = cv.getContext('2d');
                    g.fillStyle = '#fff';
                    g.fillRect(0, 0, w, h);
                    g.drawImage(img, 0, 0, w, h);
                    cb(cv.toDataURL('image/jpeg', 0.86));
                } catch (e) { cb(''); }
            };
            img.onerror = function () { cb(''); };
            img.src = reader.result;
        };
        reader.onerror = function () { cb(''); };
        reader.readAsDataURL(file);
    }

    function admCardFieldValues(name, priceRaw, desc) {
        const n = String(name || '').trim();
        const p = Number(priceRaw);
        if (!n) return { err: '请填写名片名称' };
        if (String(priceRaw).trim() === '' || !Number.isFinite(p) || p < 0 || p > 1000000 || Math.floor(p) !== p) {
            return { err: '价格需要是 0 到 1000000 之间的整数金币' };
        }
        return { name: n.slice(0, 40), price: p, desc: String(desc || '').trim().slice(0, 80) || '自定义图片名片' };
    }

    async function admCardUpload() {
        if (!admCardPendingFile) return admToast('请先点「选择图片」选一张名片图片');
        const v = admCardFieldValues($('adm-card-name').value, $('adm-card-price').value, $('adm-card-desc').value);
        if (v.err) return admToast(v.err);
        const btn = $('adm-card-upload-btn');
        if (btn) { btn.disabled = true; btn.innerText = '正在处理…'; }
        try {
            const data = await new Promise(function (resolve) { admCardCompress(admCardPendingFile, resolve); });
            if (!data) return admToast('图片读取失败，换一张图片试试');
            const d = await admApi('/api/admin/cards/upload', { data: data, name: v.name, price: v.price, desc: v.desc });
            if (!d.ok) return admToast(d.msg || '上传失败');
            admToast(d.msg || '名片已上架');
            admCardPendingFile = null;
            const f = $('adm-card-file'); if (f) f.value = '';
            const ni = $('adm-card-name'); if (ni) ni.value = '';
            const pi = $('adm-card-price'); if (pi) pi.value = '300';
            const di = $('adm-card-desc'); if (di) di.value = '';
            const ne = $('adm-card-file-name'); if (ne) ne.innerText = '还没有选择图片';
            const pv = $('adm-card-new-preview'); if (pv) { pv.style.display = 'none'; pv.removeAttribute('src'); }
            await loadAdminCards();
        } finally {
            if (btn) { btn.disabled = false; btn.innerText = '上传并上架'; }
        }
    }

    async function loadAdminCards() {
        const d = await admApi('/api/admin/cards');
        if (!d.ok) { admToast(d.msg || '读取名片失败'); return; }
        admCards = d.cards || [];
        const cnt = $('adm-card-count');
        if (cnt) cnt.innerText = admCards.length ? (admCards.length + ' 张') : '还没有名片';
        const box = $('adm-cards-list');
        if (!box) return;
        if (!admCards.length) {
            box.innerHTML = '<div class="adm-empty">还没有上架名片，选一张图片、填好名称和价格就能添加</div>';
            return;
        }
        box.innerHTML = admCards.map(function (c) {
            return '<div class="adm-card-row" data-file="' + admEsc(c.file) + '">'
                + '<img class="adm-card-thumb" src="' + admEsc(c.image) + '" alt="">'
                + '<div class="adm-card-row-fields">'
                + '<input class="adm-card-input adm-card-rname" type="text" maxlength="40" value="' + admEsc(c.name) + '" placeholder="名称">'
                + '<input class="adm-card-input adm-card-rprice" type="number" min="0" max="1000000" step="1" value="' + Number(c.price) + '" placeholder="金币">'
                + '<input class="adm-card-input adm-card-rdesc" type="text" maxlength="80" value="' + admEsc(c.desc) + '" placeholder="描述">'
                + '</div>'
                + '<div class="adm-card-row-acts"><button class="adm-btn" type="button" data-adm-card-save>保存</button><button class="adm-btn danger" type="button" data-adm-card-del>删除</button></div>'
                + '</div>';
        }).join('');
        each(box.querySelectorAll('.adm-card-row'), function (row) {
            const file = row.getAttribute('data-file');
            const saveBtn = row.querySelector('[data-adm-card-save]');
            const delBtn = row.querySelector('[data-adm-card-del]');
            if (saveBtn) saveBtn.onclick = function () { admCardRowSave(row, file); };
            if (delBtn) delBtn.onclick = function () { admCardRowDelete(row, file); };
        });
    }

    async function admCardRowSave(row, file) {
        const v = admCardFieldValues(
            row.querySelector('.adm-card-rname') ? row.querySelector('.adm-card-rname').value : '',
            row.querySelector('.adm-card-rprice') ? row.querySelector('.adm-card-rprice').value : '',
            row.querySelector('.adm-card-rdesc') ? row.querySelector('.adm-card-rdesc').value : ''
        );
        if (v.err) return admToast(v.err);
        const d = await admApi('/api/admin/cards/save', { file: file, name: v.name, price: v.price, desc: v.desc });
        if (!d.ok) return admToast(d.msg || '保存失败');
        admToast(d.msg || '名片已保存');
        await loadAdminCards();
    }

    function admCardRowDelete(row, file) {
        const c = admCards.find(function (x) { return x.file === file; });
        const name = c ? c.name : '这张名片';
        uiConfirm('确定删除「' + name + '」吗？\n删除后不能恢复；如果已经有玩家购买或正在穿戴，会提示不能删除', async function () {
            const d = await admApi('/api/admin/cards/delete', { file: file });
            if (!d.ok) return admToast(d.msg || '删除失败');
            admToast(d.msg || '名片已删除');
            await loadAdminCards();
        }, null, '确认删除');
    }

    let admUpdate = { status: 'idle' };
    let admUpdateBusy = false;

    function admUpdateRender(st) {
        if (st) admUpdate = st;
        const s = admUpdate || {};
        const state = s.status || 'idle';
        const stateEl = $('adm-update-state');
        const info = $('adm-update-info');
        const checkBtn = $('adm-update-check-btn');
        const pullBtn = $('adm-update-pull-btn');
        let stateText = '未检查';
        if (state === 'checking') stateText = '检查中…';
        else if (state === 'pulling') stateText = '拉取中…';
        else if (state === 'behind') stateText = '发现新版本';
        else if (state === 'latest') stateText = '已是最新';
        else if (state === 'ahead') stateText = '本地版本较新';
        else if (state === 'noversion') stateText = '无法比较版本';
        else if (state === 'error') stateText = '检查失败';
        const lines = ['当前版本 ' + (s.currentVersion || VERSION)];
        if (s.local && s.local.sha) lines.push('本地提交 ' + s.local.sha + (s.local.date ? '（' + s.local.date + '）' : ''));
        if (state === 'behind') lines.push('远端版本 ' + (s.version || '') + '，可以拉取更新');
        else if (state === 'latest' || state === 'ahead') lines.push('远端版本 ' + (s.version || ''));
        else if (state === 'noversion') lines.push('远端没有 VERSION 文件，可查看最新提交后决定是否拉取');
        else if (state === 'error') lines.push(s.error || '读取不到仓库信息，请稍后再试');
        if (s.remote && s.remote.sha) lines.push('最新提交 ' + s.remote.sha + (s.remote.date ? '（' + s.remote.date + '）' : '') + (s.remote.msg ? ' ' + s.remote.msg : ''));
        if (state !== 'checking' && state !== 'pulling' && state !== 'idle' && state !== 'error') lines.push('更新后需要重启服务才生效');
        if (stateEl) stateEl.innerText = stateText;
        if (info) info.innerText = lines.join('\n');
        const busy = admUpdateBusy || state === 'checking' || state === 'pulling';
        if (checkBtn) checkBtn.disabled = busy;
        if (pullBtn) pullBtn.disabled = busy;
    }

    async function admCheckUpdate() {
        if (admUpdateBusy) return;
        admUpdateBusy = true;
        admUpdateRender({ status: 'checking', currentVersion: VERSION });
        try {
            const d = await admApi('/api/admin/update/check', {});
            if (!d || d.ok === false) {
                admUpdateRender({ status: 'error', error: (d && d.msg) || '检查失败', currentVersion: VERSION });
                admToast((d && d.msg) || '检查失败');
                return;
            }
            admUpdateRender(d);
            if (d.status === 'behind') admToast('发现新版本 ' + d.version);
            else if (d.status === 'latest') admToast('已经是最新版本');
            else if (d.status === 'error') admToast('检查失败：' + (d.error || '请稍后再试'));
        } finally {
            admUpdateBusy = false;
            admUpdateRender();
        }
    }

    async function admPullUpdate() {
        if (admUpdateBusy) return;
        admUpdateBusy = true;
        admUpdateRender({ status: 'pulling', currentVersion: VERSION });
        admToast('正在拉取更新…');
        try {
            const d = await admApi('/api/admin/update/pull', {});
            if (!d || d.ok === false) {
                admUpdateRender({ status: 'error', error: (d && d.msg) || '拉取失败', currentVersion: VERSION });
                admToast((d && d.msg) || '拉取失败');
                return;
            }
            admToast(d.msg || '已拉取更新，重启服务后生效');
            admUpdateBusy = false;
            await admCheckUpdate();
        } finally {
            admUpdateBusy = false;
            admUpdateRender();
        }
    }

    function closeAdminPanel() {
        if (admPollTimer) { clearInterval(admPollTimer); admPollTimer = null; }
        backToLobby();
    }

    async function loadAdminOverview(silent) {
        const d = await admApi('/api/admin/overview');
        if (!d.ok) { if (!silent) admToast(d.msg || '读取失败'); return; }
        admOverview = d;
        const meta = $('adm-meta');
        if (meta) meta.innerText = [d.version, d.season, '在线 ' + (d.online || []).length, '账号 ' + (d.accounts || []).length].join('   ');
        renderAdminOnline(d.online || []);
        renderAdminRooms(d.rooms || []);
        renderAdminReports(d.reports || []);
        renderAdminAccounts(d.accounts || []);
        const dsState = $('adm-ds-state');
        if (dsState) dsState.innerText = d.dsReady ? ('已配置 ' + (d.dsKeyMasked || '')) : '未配置';
        const banner = $('adm-shutdown');
        const cancelBtn = $('adm-cancel-shutdown');
        if (d.shutdownAt) {
            if (banner) {
                banner.style.display = 'block';
                if (Date.now() >= d.shutdownAt) banner.innerText = '已进入停服维护状态，所有访问重定向至 /fix/fix.html';
                else {
                    const left = Math.max(0, Math.floor((d.shutdownAt - Date.now()) / 1000));
                    banner.innerText = '停服公告已发布：' + Math.floor(left / 60) + ' 分 ' + String(left % 60).padStart(2, '0') + ' 秒后停服，期间暂停匹配与聊天';
                }
            }
            if (cancelBtn) cancelBtn.style.display = 'inline-flex';
        } else {
            if (banner) banner.style.display = 'none';
            if (cancelBtn) cancelBtn.style.display = 'none';
        }
    }

    function renderAdminOnline(list) {
        const box = $('adm-online');
        const cnt = $('adm-online-count');
        if (cnt) cnt.innerText = '[' + list.length + ']';
        if (!list.length) { box.innerHTML = '<div class="adm-empty">暂无在线用户</div>'; return; }
        box.innerHTML = list.map(function (u) {
            return '<div class="adm-line"><span class="adm-dot"></span><span>' + admEsc(u.name) + '</span><span class="adm-dim">' + admEsc(u.user) + '</span><span class="adm-dim">' + (u.roomId ? ('房间 ' + admEsc(u.roomId)) : '大厅') + '</span></div>';
        }).join('');
    }

    function renderAdminReports(list) {
        const box = $('adm-reports');
        const cnt = $('adm-report-count');
        if (cnt) cnt.innerText = '[' + list.length + ']';
        if (!box) return;
        if (!list.length) { box.innerHTML = '<div class="adm-empty">暂无待处理举报</div>'; return; }
        box.innerHTML = '';
        list.forEach(function (r) {
            const row = ce('div');
            row.className = 'adm-report';
            const dt = new Date(r.createdAt || 0);
            const p = n => String(n).padStart(2, '0');
            row.innerHTML = '<div class="adm-report-main"><span class="adm-report-id">#' + r.id + '</span>'
                + '<span>' + admEsc(r.reporterNick || r.reporter) + ' 举报 ' + admEsc(r.targetNick || r.target) + '</span>'
                + '<span class="adm-dim">' + (r.roomId ? '房间 ' + admEsc(r.roomId) + '　' : '') + p(dt.getMonth() + 1) + '-' + p(dt.getDate()) + ' ' + p(dt.getHours()) + ':' + p(dt.getMinutes()) + '</span></div>'
                + '<div class="adm-report-reason">' + admEsc(r.reason || '') + '</div>';
            const btn = ce('button');
            btn.className = 'adm-btn';
            btn.innerText = '标记已处理';
            btn.onclick = function () {
                uiConfirm('把举报 #' + r.id + ' 标记为已处理？', function () {
                    admDbAction('report_done', r.id);
                });
            };
            row.appendChild(btn);
            box.appendChild(row);
        });
    }

    function admLabel(text) {
        const el = ce('div');
        el.className = 'adm-edit-label';
        el.innerText = text;
        return el;
    }

    function admLockUi() {
        const lock = $('adm-db-lock');
        const auth = $('adm-db-auth');
        if (admDbToken) {
            if (lock) lock.innerText = '数据库编辑已解锁 30 分钟';
            if (auth) auth.style.display = 'none';
        } else {
            if (lock) lock.innerText = '数据库编辑未解锁，删除、改密、封禁、解封、清零需要验证管理员密码';
            if (auth) auth.style.display = 'flex';
        }
    }

    async function admDbAuth() {
        const inp = $('adm-db-pwd');
        const pwd = inp ? inp.value : '';
        if (!pwd) return admToast('请输入管理员密码');
        const d = await admApi('/api/admin/db/auth', { password: pwd });
        admToast(d.msg || (d.ok ? '已验证' : '验证失败'));
        if (d.ok) {
            admDbToken = d.dbToken || '';
            if (inp) inp.value = '';
            admLockUi();
        }
    }

    async function admDbAction(op, id, extra) {
        const body = Object.assign({ op: op, dbToken: admDbToken }, extra || {});
        if (id !== undefined && id !== null) body.id = id;
        const d = await admApi('/api/admin/action', body);
        if (d.needDbAuth) {
            admDbToken = '';
            admLockUi();
            admToast('请先在「账号管理」顶部输入管理员密码解锁数据库编辑');
            return;
        }
        admToast(d.msg || (d.ok ? '已完成' : '操作失败'));
        if (d.ok) loadAdminOverview(true);
    }

    const ADM_STATE_NAME = {
        waiting: '等待中', starting: '开局中', night: '夜晚', dawn: '天亮',
        day_discuss: '白天讨论', day_vote: '投票中', hunter_shoot: '猎人开枪', gameover: '已结束'
    };

    function renderAdminRooms(list) {
        const box = $('adm-rooms');
        const cnt = $('adm-room-count');
        if (cnt) cnt.innerText = '[' + list.length + ']';
        box.innerHTML = '';
        if (!list.length) { box.innerHTML = '<div class="adm-empty">现在没有房间在开</div>'; return; }
        list.forEach(function (r) {
            const line = ce('div');
            line.className = 'adm-room';
            const ps = (r.players || []).map(function (p) {
                return admEsc(p.name) + (p.host ? '(房主)' : '') + (p.bot ? '[bot]' : '') + (r.state === 'gameover' ? '[' + admEsc(p.role) + ']' : '');
            }).join('、');
            line.innerHTML = '<div class="adm-room-top"><span class="adm-room-id">房间 ' + admEsc(r.id) + '</span><span>'
                + (ADM_STATE_NAME[r.state] || admEsc(r.state)) + '　' + r.count + '/' + r.max + ' 人</span></div>'
                + '<div class="adm-room-players">' + (ps || '暂无玩家') + '</div>';
            box.appendChild(line);
        });
    }

    async function admAction(op, id, extra) {
        const body = Object.assign({ op: op }, extra || {});
        if (id !== undefined && id !== null) body.id = id;
        const d = await admApi('/api/admin/action', body);
        admToast(d.msg || (d.ok ? '已完成' : '操作失败'));
        if (d.ok) loadAdminOverview(true);
    }

    async function admBackup() {
        admToast('正在备份数据库…');
        const d = await admApi('/api/admin/backup', {});
        admToast(d.ok ? (d.msg + (d.files ? '：' + d.files.join('、') : '')) : (d.msg || '备份失败'));
    }

    async function admLoadLogs() {
        const panel = $('adm-log-panel');
        const box = $('adm-log-box');
        panel.style.display = 'block';
        box.innerHTML = '<div class="adm-empty">读取中…</div>';
        const d = await admApi('/api/admin/logs?limit=200');
        if (!d.ok) { box.innerHTML = '<div class="adm-empty">' + admEsc(d.msg || '读取失败') + '</div>'; return; }
        const lines = d.lines || [];
        box.innerHTML = lines.length ? lines.map(function (l) {
            return '<div class="adm-log-line"><span class="adm-log-t">' + admEsc(l.time || '') + '</span>'
                + '<span class="adm-log-tag t-' + admEsc(l.tag || 'LOG') + '">' + admEsc(l.tag || 'LOG') + '</span>'
                + '<span class="adm-log-text">' + admEsc(l.text || '') + '</span></div>';
        }).join('') : '<div class="adm-empty">暂无日志</div>';
        box.scrollTop = box.scrollHeight;
        panel.scrollIntoView({ block: 'nearest' });
    }

    async function admLoadDb() {
        const panel = $('adm-db-panel');
        const box = $('adm-db-box');
        panel.style.display = 'block';
        box.innerHTML = '<div class="adm-empty">读取中…</div>';
        const d = await admApi('/api/admin/db');
        if (!d.ok) { box.innerHTML = '<div class="adm-empty">' + admEsc(d.msg || '读取失败') + '</div>'; return; }
        box.innerHTML = (d.dbs || []).map(function (db) {
            let h = '<div class="adm-db-file">' + admEsc(db.file) + '</div>';
            (db.tables || []).forEach(function (t) {
                h += '<div class="adm-db-table"><div class="adm-db-tname">' + admEsc(t.name) + ' <span>' + t.count + ' 行</span></div>';
                if (t.rows && t.rows.length) {
                    h += '<div class="adm-db-scroll"><table class="adm-table"><thead><tr>' + t.columns.map(c => '<th>' + admEsc(c) + '</th>').join('') + '</tr></thead><tbody>';
                    t.rows.forEach(function (row) {
                        h += '<tr>' + t.columns.map(function (c) {
                            const v = row[c];
                            return '<td>' + admEsc(v === null || v === undefined ? '' : String(v)) + '</td>';
                        }).join('') + '</tr>';
                    });
                    h += '</tbody></table></div>';
                } else h += '<div class="adm-empty">空表</div>';
                h += '</div>';
            });
            return h;
        }).join('');
        panel.scrollIntoView({ block: 'nearest' });
    }

    async function admSaveDs() {
        const inp = $('adm-ds-key');
        const key = inp ? inp.value.trim() : '';
        const d = await admApi('/api/admin/deepseek', { key: key });
        admToast(d.msg || (d.ok ? '已保存' : '保存失败'));
        if (d.ok) { if (inp) inp.value = ''; loadAdminOverview(true); }
    }

    async function admLoadNotice() {
        const d = await admApi('/api/admin/notice');
        if (d.ok) { const el = $('adm-notice'); if (el) el.value = d.text || ''; }
    }

    async function admSaveNotice() {
        const el = $('adm-notice');
        const d = await admApi('/api/admin/notice', { text: el ? el.value : '' });
        admToast(d.msg || (d.ok ? '公告已保存' : '保存失败'));
    }

    async function admShutdown(action) {
        if (action === 'start') {
            uiConfirm('发布停服公告？十分钟后全部重定向到维护页，期间暂停匹配与聊天', async function () {
                const d = await admApi('/api/admin/shutdown', { action: 'start' });
                admToast(d.msg || '已发布');
                loadAdminOverview(true);
            });
        } else {
            const d = await admApi('/api/admin/shutdown', { action: 'cancel' });
            admToast(d.msg || '已取消');
            loadAdminOverview(true);
        }
    }

    function admQuit() {
        uiConfirm('确定优雅退出服务端？会先写入队列并关闭数据库', async function () {
            const d = await admApi('/api/admin/quit', {});
            admToast(d.msg || '正在退出');
        });
    }

/* ── 05 大厅、玩家名片、商城 ── */
    function enterLobby() {
        setTimeout(refreshRooms, 80);
        resetPageScroll();
        if (currentUser) socket.emit('identify', { token: userToken, nickname: currentNickname || currentUser });
        closeAuth();
        $('top-login-btn').style.display = 'none';
        document.querySelector('.intro-container').style.display = 'none';
        $('game-section').style.display = 'flex';
        $('cur-user').innerText = currentNickname || currentUser;
        loadLobbyProgress();

        if (currentRoomId) {
            $('lobby-view').style.display = 'none';
            $('room-view').style.display = 'block';
            $('show-room-id').innerText = currentRoomId;
        } else {
            backToLobby();
        }
    }
    function backToLobby() {
        resetPageScroll();
        sessionStorage.removeItem('wolf_room');
        currentRoomId = '';
        $('lobby-view').style.display = 'block';
        $('room-view').style.display = 'none';
        $('rank-view').style.display = 'none';
        var admView = $('admin-view');
        if (admView) admView.style.display = 'none';
        var friView = $('friends-view');
        if (friView) friView.style.display = 'none';
        var seasonView = $('season-view');
        if (seasonView) seasonView.style.display = 'none';
        var shopView = $('shop-view');
        if (shopView) shopView.style.display = 'none';
        if (typeof admPollTimer !== 'undefined' && admPollTimer) { clearInterval(admPollTimer); admPollTimer = null; }
        $('action-panel').style.display = 'none';
        isReady = false;
        currentNightStep = '';
        witchPendingKill = '';
        hunterName = '';
        lastGuardTarget = '';
        hostText = '';
        lastRenderedState = '';
        hostQueue.length = 0;
        if (hostTimer) { clearTimeout(hostTimer); hostTimer = null; }
        hostShowing = false;
        lastListSig = '';
        const lobbyTitle = $('lobby-card-title');
        if (lobbyTitle) lobbyTitle.innerText = '开始一局';
        delete document.body.dataset.phase;
        const roomView = $('room-view');
        if (roomView) roomView.dataset.phase = 'waiting';
        document.body.classList.remove('night-mode');
        document.documentElement.style.colorScheme = 'light';
    }
    function leaveRoom() {
        if (voiceOn || voiceStream || voicePeers.size) stopVoice(true);
        setRoomTab('main');
        const keepRoom = currentPhase !== 'waiting' && currentRoomId;
        const roomId = currentRoomId;
        socket.emit('leaveRoom', { roomId: currentRoomId, user: currentUser });
        clearRoomState();
        backToLobby();
        if (keepRoom) {
            $('join-id').value = roomId;
            const tip = $('lobby-card-title');
            if (tip) tip.innerText = '本局还没结束，输入房间码可回到对局';
        }
    }
    async function refreshRooms() {
        if (document.hidden) return;
        const lobby = $('lobby-view');
        if (!lobby || lobby.style.display === 'none') return;
        try {
            const res = await fetch('/api/rooms');
            const data = await res.json();
            $('rb-online').innerText = (data.online || 0) + ' 人';
            const ol = $('rb-online-list');
            if (!data.onlinePlayers || data.onlinePlayers.length === 0) {
                ol.innerHTML = '<div class="rb-empty"><b>大厅暂无玩家</b><small>邀请好友开始对局</small></div>';
            } else {
                ol.innerHTML = data.onlinePlayers.map(function (p) {
                    const initial = Array.from(String(p.name || '?').trim())[0] || '?';
                    return '<span class="rb-on' + (p.roomId ? ' in-room' : '') + '">'
                        + '<span class="rb-ava">' + escHtml(initial) + '</span>'
                        + '<span class="rb-on-txt"><b>' + escHtml(p.name) + '</b><em>'
                        + (p.roomId ? '房间 ' + escHtml(p.roomId) : '在大厅') + '</em></span></span>';
                }).join('');
            }
            const list = $('rb-list');
            const openRooms = (data.rooms || []).filter(function (r) {
                return r.state === 'waiting' && r.players.length < r.maxPlayers;
            });
            const roomCount = $('rb-room-count');
            if (roomCount) roomCount.innerText = openRooms.length + ' 间';
            if (openRooms.length === 0) {
                list.innerHTML = '<li class="rb-empty"><b>还没有开放中的房间</b><small>创建一桌，等待朋友加入</small></li>';
                return;
            }
            list.innerHTML = openRooms.map(function (r) {
                const stateText = r.state === 'waiting' ? '等待中'
                    : (r.state === 'gameover' ? '已结束' : '对局中');
                const stateCls = r.state === 'waiting' ? '' : (r.state === 'gameover' ? ' gone' : ' live');
                const humans = [];
                let botCount = 0;
                r.players.forEach(function (p) {
                    if (p.bot) { botCount++; return; }
                    const mark = p.away ? '已离开' : (p.online ? '' : '掉线');
                    const nm = escHtml(p.name);
                    humans.push('<span' + (mark ? ' class="off"' : '') + '>'
                        + (p.host ? '<span class="rb-host">' + nm + '</span>' : nm) + (mark ? ' ' + mark : '') + '</span>');
                });
                if (botCount) humans.push('<span class="off">机器人 ×' + botCount + '</span>');
                const names = humans.join('、');
                const sel = (selectedRoomId === r.id) ? ' selected' : '';
                return '<li class="rb-item' + sel + '" data-id="' + r.id + '">'
                    + '<div class="rb-body"><div class="rb-top"><span class="rb-id">' + r.id + '</span>'
                    + '<span class="rb-state' + stateCls + '">' + stateText + '</span>'
                    + '<span class="rb-count">' + r.players.length + '/' + r.maxPlayers + '</span></div>'
                    + '<div class="rb-names">' + names + '</div></div>'
                    + '<button class="rb-join" type="button">加入</button></li>';
            }).join('');
            const stillThere = openRooms.some(function (r) { return r.id === selectedRoomId; });
            if (!stillThere) selectedRoomId = '';
            each(list.querySelectorAll('.rb-item'), function (el) {
                el.onclick = function () {
                    selectedRoomId = el.dataset.id;
                    $('join-id').value = selectedRoomId;
                    list.querySelectorAll('.rb-item').forEach(function (x) { x.classList.remove('selected'); });
                    el.classList.add('selected');
                    $('lobby-card-title').innerText = '已选择房间 ' + selectedRoomId + '，点右侧「加入」';
                };
                const jb = el.querySelector('.rb-join');
                if (jb) jb.onclick = function (e) {
                    e.stopPropagation();
                    const id = el.dataset.id;
                    if (id) doJoinRoom(id);
                };
            });
        } catch (e) { }
    }
    setInterval(refreshRooms, 4000);

    function avatarPlaceholder() {
        return AV_DEFAULT;
    }

    let cardTarget = '';

    function canInviteToRoom() {
        const r = lastRoomData;
        return !!(currentUser && currentRoomId && r && r.state === 'waiting'
            && r.players && r.players.length < r.maxPlayers);
    }

    function inviteFriend(name) {
        if (!name) return;
        if (!currentRoomId) return uiAlert('先进一个房间，再邀请好友');
        if (!canInviteToRoom()) return uiAlert('房间已开始或已满员，无法邀请');
        socket.emit('inviteFriend', { roomId: currentRoomId, target: name });
    }

    function cardInvite() {
        if (!cardTarget) return;
        inviteFriend(cardTarget);
    }

    function coinIcon() {
        return '<svg class="coin-ico" viewBox="0 0 24 24" fill="none" aria-hidden="true">'
            + '<circle cx="12" cy="12" r="8.8" stroke="currentColor" stroke-width="1.7"/>'
            + '<circle cx="12" cy="12" r="4.5" stroke="currentColor" stroke-width="1.2" opacity=".55"/></svg>';
    }
    function fmtPlayTime(sec) {
        sec = Math.max(0, Math.floor(sec || 0));
        const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
        if (h > 0) return h + ' 小时 ' + m + ' 分钟';
        if (m > 0) return m + ' 分钟';
        return sec + ' 秒';
    }
    function fmtDay(ts) {
        const d = new Date(ts || 0);
        return d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0');
    }

    let cardCssLinks = [];
    function applyCardCss(urls) {
        (cardCssLinks || []).forEach(function (l) { if (l && l.parentNode) l.parentNode.removeChild(l); });
        cardCssLinks = [];
        (urls || []).forEach(function (u) {
            if (!u) return;
            const l = document.createElement('link');
            l.rel = 'stylesheet';
            l.href = u;
            l.setAttribute('data-card-css', '');
            document.head.appendChild(l);
            cardCssLinks.push(l);
        });
    }

    /* ---------- 图片名片与身份牌提示 ---------- */
    function svgEsc(t) {
        return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c];
        });
    }
    function svgDataUrl(svg) {
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    }
    function wrapSvgText(text, maxChars, maxLines) {
        const chars = Array.from(String(text == null ? '' : text).trim());
        if (!chars.length) return [];
        const lines = [];
        let cut = false;
        for (let i = 0; i < chars.length; i += maxChars) {
            lines.push(chars.slice(i, i + maxChars).join(''));
            if (lines.length === maxLines && i + maxChars < chars.length) { cut = true; break; }
        }
        if (cut && lines.length) {
            const last = Array.from(lines[lines.length - 1]);
            last[last.length - 1] = '…';
            lines[lines.length - 1] = last.join('');
        }
        return lines;
    }
    const ROLE_STYLE = {
        '狼人': { bg: '#3d191c', fg: '#e9f2fb', accent: '#e7a45c' },
        '狼王': { bg: '#2f1418', fg: '#e9f2fb', accent: '#f2c15d' },
        '预言家': { bg: '#0f2f3a', fg: '#e9f2fb', accent: '#edd08a' },
        '女巫': { bg: '#163328', fg: '#e9f2fb', accent: '#a9dfbe' },
        '猎人': { bg: '#362719', fg: '#e9f2fb', accent: '#efb06b' },
        '守卫': { bg: '#142c42', fg: '#e9f2fb', accent: '#9dc9f2' },
        '白痴': { bg: '#302540', fg: '#e9f2fb', accent: '#d5b5ee' },
        '平民': { bg: '#243239', fg: '#e9f2fb', accent: '#cfc4ac' }
    };
    function roleEmblemSvg(role, fg, accent) {
        const st = 'fill="none" stroke="' + accent + '" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"';
        const soft = 'fill="none" stroke="' + fg + '" stroke-opacity=".72" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"';
        if (role === '狼人' || role === '狼王') {
            const crown = role === '狼王' ? '<path d="M222 198 L234 164 L250 188 L260 156 L270 188 L286 164 L298 198 Z" fill="' + accent + '" stroke="' + accent + '" stroke-width="3" stroke-linejoin="round"/>' : '';
            return crown
                + '<path d="M192 222 L224 198 L248 222 L270 204 L292 222 L316 198 L348 222 L336 270 L308 310 L260 334 L212 310 L184 270 Z" ' + st + '/>'
                + '<path d="M228 258 L246 266 M292 258 L274 266" stroke="' + accent + '" stroke-width="9" stroke-linecap="round"/>'
                + '<path d="M248 298 L260 308 L272 298" ' + soft + '/>';
        }
        if (role === '预言家') {
            return '<circle cx="260" cy="270" r="72" ' + st + '/>'
                + '<path d="M202 270 Q260 212 318 270 Q260 328 202 270 Z" ' + soft + '/>'
                + '<circle cx="260" cy="270" r="18" fill="' + accent + '"/>'
                + '<path d="M260 168 V190 M260 350 V372 M164 270 H186 M334 270 H356" stroke="' + accent + '" stroke-width="5" stroke-linecap="round" opacity=".75"/>';
        }
        if (role === '女巫') {
            return '<path d="M238 192 H282 V226 L318 294 A70 70 0 1 1 202 294 L238 226 Z" ' + st + '/>'
                + '<path d="M232 198 H288" stroke="' + accent + '" stroke-width="9" stroke-linecap="round"/>'
                + '<path d="M216 298 Q260 270 304 298" ' + soft + '/>'
                + '<circle cx="242" cy="326" r="8" fill="' + fg + '" fill-opacity=".75"/>'
                + '<circle cx="280" cy="314" r="5" fill="' + fg + '" fill-opacity=".6"/>';
        }
        if (role === '猎人') {
            return '<circle cx="260" cy="270" r="70" ' + st + '/>'
                + '<circle cx="260" cy="270" r="36" ' + soft + '/>'
                + '<circle cx="260" cy="270" r="8" fill="' + accent + '"/>'
                + '<path d="M260 174 V222 M260 318 V366 M164 270 H212 M308 270 H356" stroke="' + accent + '" stroke-width="6" stroke-linecap="round"/>';
        }
        if (role === '守卫') {
            return '<path d="M260 190 L330 216 V274 C330 322 302 350 260 372 C218 350 190 322 190 274 V216 Z" ' + st + '/>'
                + '<circle cx="260" cy="270" r="15" fill="' + accent + '"/>'
                + '<path d="M252 282 L247 318 H273 L268 282 Z" fill="' + accent + '"/>';
        }
        if (role === '白痴') {
            return '<path d="M208 250 Q260 204 312 250 Q318 306 260 332 Q202 306 208 250 Z" ' + st + '/>'
                + '<circle cx="235" cy="270" r="10" fill="' + fg + '" fill-opacity=".8"/>'
                + '<circle cx="285" cy="270" r="10" fill="' + fg + '" fill-opacity=".8"/>'
                + '<path d="M238 302 Q260 318 282 302" ' + soft + '/>'
                + '<path d="M260 192 L276 210 L260 228 L244 210 Z" fill="' + accent + '"/>';
        }
        return '<path d="M198 264 L260 208 L322 264 M210 256 V334 H310 V256" ' + st + '/>'
            + '<rect x="244" y="286" width="32" height="48" fill="' + accent + '"/>';
    }
    function buildRoleArtSvg(role) {
        const info = ROLE_INFO[role] || { faction: 'villager', hint: '' };
        const st = ROLE_STYLE[role] || ROLE_STYLE['平民'];
        const display = "STZhongsong, 'Songti SC', 'Noto Serif SC', 'SimSun', serif";
        const ui = "'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', Arial, sans-serif";
        const faction = info.faction === 'wolf' ? '狼人阵营' : (info.faction === 'god' ? '神职' : '平民阵营');
        const hint = wrapSvgText(info.hint, 16, 2);
        const hintPart = hint.map(function (line, i) {
            return '<text x="260" y="' + (574 + i * 30) + '" text-anchor="middle" font-family="' + display + '" font-size="22" fill="' + st.fg + '" fill-opacity=".86" letter-spacing="1">' + svgEsc(line) + '</text>';
        }).join('');
        return '<svg xmlns="http://www.w3.org/2000/svg" width="520" height="700" viewBox="0 0 520 700">'
            + '<rect width="520" height="700" fill="' + st.bg + '"/>'
            + '<rect x="18" y="18" width="484" height="664" rx="26" fill="none" stroke="' + st.fg + '" stroke-opacity=".32" stroke-width="2"/>'
            + '<rect x="30" y="30" width="460" height="640" rx="18" fill="none" stroke="' + st.accent + '" stroke-opacity=".5" stroke-width="1"/>'
            + '<text x="50" y="78" font-family="' + ui + '" font-size="18" font-weight="700" fill="' + st.accent + '" letter-spacing="6">身份牌</text>'
            + '<text x="470" y="78" text-anchor="end" font-family="' + ui + '" font-size="15" fill="' + st.fg + '" fill-opacity=".56" letter-spacing="2">' + faction + '</text>'
            + '<circle cx="260" cy="270" r="140" fill="' + st.fg + '" fill-opacity=".05"/>'
            + '<circle cx="260" cy="270" r="132" fill="none" stroke="' + st.accent + '" stroke-opacity=".34" stroke-width="1.5"/>'
            + '<circle cx="260" cy="270" r="112" fill="none" stroke="' + st.accent + '" stroke-opacity=".24" stroke-width="1" stroke-dasharray="4 8"/>'
            + roleEmblemSvg(role, st.fg, st.accent)
            + '<text x="260" y="502" text-anchor="middle" font-family="' + display + '" font-size="74" font-weight="700" fill="' + st.fg + '" letter-spacing="8">' + svgEsc(role) + '</text>'
            + '<line x1="186" y1="532" x2="334" y2="532" stroke="' + st.accent + '" stroke-width="3" stroke-linecap="round"/>'
            + hintPart
            + '<text x="260" y="654" text-anchor="middle" font-family="' + ui + '" font-size="13" fill="' + st.fg + '" fill-opacity=".45" letter-spacing="2">只有你能看到这张身份牌</text>'
            + '</svg>';
    }
    let roleRevealShown = false;
    let roleRevealTimer = 0;
    function showRoleReveal(role) {
        if (!role || !ROLE_INFO[role]) return;
        const box = $('role-reveal');
        const art = $('role-reveal-art');
        if (!box) return;
        if (art) {
            art.src = svgDataUrl(buildRoleArtSvg(role));
            art.alt = '你的身份：' + role + '，' + ROLE_INFO[role].hint;
        }
        box.style.display = 'flex';
        roleRevealShown = true;
        if (roleRevealTimer) clearTimeout(roleRevealTimer);
        roleRevealTimer = setTimeout(closeRoleReveal, 15000);
    }
    function closeRoleReveal() {
        const box = $('role-reveal');
        if (box) box.style.display = 'none';
        if (roleRevealTimer) { clearTimeout(roleRevealTimer); roleRevealTimer = 0; }
    }

    async function openCard(name) {
        if (!name) return;
        const d = await getJson('/api/card?user=' + encodeURIComponent(name));
        if (!d || !d.ok) return uiAlert((d && d.msg) || '读取失败');
        const c = d.card;
        cardTarget = c.user;
        $('card-nick').innerText = c.nickname;
        const titleTag = $('card-title-tag');
        if (titleTag) {
            titleTag.style.display = c.title ? 'inline-block' : 'none';
            titleTag.innerText = c.title || '';
        }
        $('card-sub').innerText =
            (c.isAdmin ? '管理员' : '玩家') + '（' + (c.online ? '在线' : '离线') + '）' + (c.banned ? '　已封禁' : '');
        const rpg = $('card-rpg');
        if (rpg) rpg.innerHTML = '<span class="card-rpg-lv">Lv.' + c.level + '</span>'
            + '<span class="card-rpg-rank">' + escHtml(c.rank) + '</span>'
            + '<span class="card-rpg-gold">' + coinIcon() + '<b>' + c.gold + '</b></span>'
            + '<span class="card-rpg-time">对局时长 ' + fmtPlayTime(c.playSeconds) + '</span>';
        $('card-stats').innerText = c.wins + ' 胜 / ' + c.total + ' 场'
            + (c.total > 0 ? '　胜率 ' + Math.round(c.wins / c.total * 100) + '%' : '　还没完成一局');
        const signEl = $('card-sign');
        signEl.innerText = c.signature || '还没有写个性签名';
        signEl.className = 'card-sign' + (c.signature ? '' : ' empty');
        const seasonsEl = $('card-seasons');
        if (seasonsEl) {
            const ss = c.seasons || [];
            seasonsEl.innerHTML = ss.length ? ss.map(function (x) {
                return '<span class="season-chip' + (x.season === c.season ? ' cur' : '') + '"><b>' + escHtml(x.season) + '</b>'
                    + x.wins + '胜/' + x.games + '场</span>';
            }).join('') : '<span class="card-empty">还没有赛季记录</span>';
        }
        const achEl = $('card-ach');
        if (achEl) {
            const aa = c.achievements || [];
            achEl.innerHTML = aa.length ? aa.map(function (a) {
                return '<span class="ach-chip" title="' + escHtml(a.desc) + '">' + escHtml(a.name) + '</span>';
            }).join('') : '<span class="card-empty">还没有解锁成就</span>';
        }
        const histEl = $('card-history');
        const hist = c.history || [];
        if (hist.length) {
            histEl.innerHTML = hist.map(function (h) {
                const d = new Date(h.endedAt || 0);
                const ds = (d.getMonth() + 1) + '/' + d.getDate();
                const result = h.win ? '<span class="card-hist-win">胜</span>' : '<span class="card-hist-loss">负</span>';
                return '<div class="card-hist-row"><span class="card-hist-role">' + escHtml(h.role || '未知')
                    + '</span><span class="card-hist-date">' + (h.season ? escHtml(h.season) + '　' : '') + ds + '</span>' + result + '</div>';
            }).join('');
        } else {
            histEl.innerHTML = '<div class="card-hist-empty">近 10 场还没有记录</div>';
        }
        const avatarUrl = c.avatar || avatarPlaceholder(c.nickname);
        $('card-avatar').src = avatarUrl;
        const sheet = $('card-sheet');
        const art = $('card-art');
        const hasArt = !!c.bg;
        if (sheet) {
            sheet.className = 'auth-card card-sheet';
            sheet.dataset.cardUser = c.user || '';
        }
        const hero = $('card-hero');
        if (hero) hero.className = 'card-hero' + (hasArt ? ' has-art' : '');
        if (art) {
            if (hasArt) {
                art.src = c.bg;
                art.alt = (c.nickname || '玩家') + '的玩家名片';
                art.style.display = 'block';
            } else {
                art.removeAttribute('src');
                art.alt = '玩家名片';
                art.style.display = 'none';
            }
        }
        applyCardCss(Array.isArray(c.cardCss) ? c.cardCss : []);
        const btn = $('card-fri-btn');
        btn.style.display = c.isMe ? 'none' : 'block';
        btn.disabled = false;
        if (c.isFriend) {
            btn.dataset.mode = 'remove'; btn.innerText = '移除好友';
        } else if (c.friendReq === 'out') {
            btn.dataset.mode = 'pending'; btn.innerText = '申请已发送'; btn.disabled = true;
        } else if (c.friendReq === 'in') {
            btn.dataset.mode = 'confirm'; btn.innerText = '对方已申请你';
        } else {
            btn.dataset.mode = 'add'; btn.innerText = '加为好友';
        }
        $('card-pm-btn').style.display = (!c.isMe && c.isFriend) ? 'block' : 'none';
        $('card-invite-btn').style.display = (!c.isMe && c.isFriend && canInviteToRoom()) ? 'block' : 'none';
        const rbtn = $('card-report-btn');
        if (rbtn) { rbtn.style.display = c.isMe ? 'none' : 'block'; rbtn.disabled = false; }
        $('card-modal').style.display = 'flex';
    }
    function closeCard() { $('card-modal').style.display = 'none'; }

    let reportTargetName = '', reportRoomId = '';
    function openReport() {
        if (!cardTarget) return;
        reportTargetName = cardTarget;
        reportRoomId = currentRoomId || '';
        $('report-target').innerText = '举报 ' + $('card-nick').innerText + '（' + cardTarget + '）';
        $('report-reason').value = '';
        $('report-modal').style.display = 'flex';
    }
    function closeReport() { $('report-modal').style.display = 'none'; }
    async function submitReport() {
        const reason = $('report-reason').value.trim();
        if (!reason) return uiAlert('请填写举报原因');
        const btn = $('report-submit');
        if (btn) btn.disabled = true;
        try {
            const d = await postJson('/api/report', { target: reportTargetName, reason: reason, roomId: reportRoomId });
            if (d && d.ok) { closeReport(); uiAlert(d.msg || '举报已提交'); }
            else uiAlert((d && d.msg) || '提交失败');
        } catch (e) { uiAlert('提交失败，请稍后重试'); }
        if (btn) btn.disabled = false;
    }

    async function openGameLog() {
        const rid = currentRoomId;
        if (!rid) return uiAlert('先进房间再查看记录');
        $('log-room-id').innerText = '房间 ' + rid;
        const list = $('log-list');
        list.innerHTML = '<div class="log-empty">读取中…</div>';
        $('log-modal').style.display = 'flex';
        try {
            const d = await getJson('/api/gamelog?room=' + encodeURIComponent(rid));
            if (!d || !d.ok) { list.innerHTML = '<div class="log-empty">' + escHtml((d && d.msg) || '还没有对局记录') + '</div>'; return; }
            const KIND = { start: '开局', night: '夜晚', vote: '投票', end: '结算', day: '白天' };
            const events = d.events || [];
            if (!events.length) { list.innerHTML = '<div class="log-empty">还没有对局记录</div>'; return; }
            list.innerHTML = events.map(function (ev) {
                const dt = new Date(ev.t || 0);
                const p = n => String(n).padStart(2, '0');
                const tm = p(dt.getHours()) + ':' + p(dt.getMinutes()) + ':' + p(dt.getSeconds());
                return '<div class="log-row k-' + escHtml(ev.kind || 'log') + '"><span class="log-time">' + tm + '</span>'
                    + '<span class="log-kind">' + (KIND[ev.kind] || '记录') + '</span>'
                    + '<span class="log-text">' + escHtml(ev.text || '') + '</span></div>';
            }).join('');
            list.scrollTop = list.scrollHeight;
        } catch (e) {
            list.innerHTML = '<div class="log-empty">读取失败，请稍后再试</div>';
        }
    }
    function closeGameLog() { $('log-modal').style.display = 'none'; }

    async function loadLobbyProgress() {
        if (!currentUser || !userToken) return;
        try {
            const d = await getJson('/api/card?user=' + encodeURIComponent(currentUser));
            if (!d || !d.ok || !d.card) return;
            const c = d.card;
            const av = $('lobby-avatar');
            if (av) av.src = c.avatar || avatarPlaceholder(currentNickname || currentUser);
            const el = $('lobby-progress');
            if (!el) return;
            el.innerHTML = '<span class="lp-item lp-lv">Lv.' + c.level + '</span>'
                + '<span class="lp-item lp-rank">' + escHtml(c.rank) + '</span>'
                + '<span class="lp-item lp-season">' + escHtml(c.season) + '</span>'
                + (c.title ? '<span class="lp-item lp-title">' + escHtml(c.title) + '</span>' : '')
                + '<span class="lp-item lp-gold">' + coinIcon() + '<b>' + c.gold + '</b></span>';
        } catch (e) { }
    }

    let shopData = null, shopKind = 'title';
    let profileCards = [];
    function setShopKind(kind) {
        shopKind = kind === 'card' ? 'card' : 'title';
        renderShop();
    }
    function openCardShop() {
        closeProfile();
        shopKind = 'card';
        showShop();
    }
    function openCardPreview(card) {
        if (!card || !card.image) return;
        const modal = $('card-preview-modal');
        if (!modal) return;
        $('card-preview-img').src = card.image;
        $('card-preview-img').alt = (card.name || '名片') + '预览';
        $('card-preview-name').innerText = card.name || '名片';
        $('card-preview-desc').innerText = card.desc || '';
        modal.style.display = 'flex';
    }
    function closeCardPreview() {
        const modal = $('card-preview-modal');
        if (modal) modal.style.display = 'none';
    }
    function hideMainViews(keepId) {
        ['lobby-view', 'rank-view', 'season-view', 'shop-view', 'friends-view', 'room-view', 'admin-view'].forEach(function (id) {
            const el = $(id);
            if (el) el.style.display = (id === keepId) ? 'block' : 'none';
        });
        $('action-panel').style.display = 'none';
        resetPageScroll();
    }
    async function showShop() {
        hideMainViews('shop-view');
        await loadShop();
    }
    async function loadShop() {
        const d = await getJson('/api/shop');
        if (!d || !d.ok) { admToast((d && d.msg) || '读取商城失败'); return; }
        shopData = d;
        const gEl = $('shop-gold-num');
        if (gEl) gEl.innerText = d.gold;
        renderShop();
    }
    function renderShop() {
        const box = $('shop-list');
        if (!box || !shopData) return;
        const isCard = shopKind === 'card';
        const descEl = $('shop-desc');
        if (descEl) descEl.innerText = isCard ? '名片就是图片，点开可以看预览；购买后可以穿戴，在账号设置里随时更换' : '挑一个称号，显示在你的名片上';
        each(document.querySelectorAll('.shop-tab'), function (tab) {
            const on = tab.dataset.kind === shopKind;
            tab.classList.toggle('on', on);
            tab.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        box.classList.toggle('shop-grid-cards', isCard);
        const items = (shopData.items || []).filter(function (it) { return it.kind === shopKind; });
        if (!items.length) {
            box.innerHTML = '<div class="shop-empty">' + (isCard ? '还没有可购买的名片，把图片放进 img/cards/ 后刷新页面' : '还没有上架称号') + '</div>';
            return;
        }
        box.innerHTML = items.map(function (it) {
            const tag = it.equipped ? '<span class="shop-state on">使用中</span>'
                : (it.owned ? '<span class="shop-state">已拥有</span>' : '<span class="shop-price">' + coinIcon() + '<b>' + it.price + '</b></span>');
            const btn = it.owned
                ? (it.equipped ? '' : '<button class="shop-btn" type="button" data-act="equip" data-id="' + it.id + '">使用</button>')
                : '<button class="shop-btn" type="button" data-act="buy" data-id="' + it.id + '">购买</button>';
            if (it.kind === 'card') {
                const thumb = it.image
                    ? '<button class="shop-card-thumb" type="button" data-act="preview" data-id="' + escHtml(it.id) + '" aria-label="预览' + escHtml(it.name) + '"><img loading="lazy" src="' + escHtml(it.image) + '" alt="' + escHtml(it.name) + '"></button>'
                    : '<div class="shop-card-thumb shop-card-noimg">暂无图片</div>';
                const preview = it.image ? '<button class="shop-preview-link" type="button" data-act="preview" data-id="' + escHtml(it.id) + '">查看大图</button>' : '';
                return '<div class="shop-item shop-card-item' + (it.equipped ? ' on' : '') + '">' + thumb + preview
                    + '<div class="shop-item-name">' + escHtml(it.name) + '</div>'
                    + '<div class="shop-item-desc">' + escHtml(it.desc) + '</div>'
                    + '<div class="shop-item-foot">' + tag + btn + '</div></div>';
            }
            return '<div class="shop-item' + (it.equipped ? ' on' : '') + '">'
                + '<div class="shop-item-name">' + escHtml(it.name) + '</div>'
                + '<div class="shop-item-desc">' + escHtml(it.desc) + '</div>'
                + '<div class="shop-item-foot">' + tag + btn + '</div></div>';
        }).join('');
        each(box.querySelectorAll('button'), function (b) {
            b.onclick = function () {
                if (b.dataset.act === 'buy') askBuyShopItem(b.dataset.id);
                else if (b.dataset.act === 'preview') {
                    const it = (shopData.items || []).find(function (x) { return x.id === b.dataset.id; });
                    if (it) openCardPreview(it);
                }
                else doEquipShopItem(b.dataset.id);
            };
        });
    }
    function askBuyShopItem(id) {
        const it = (shopData.items || []).find(function (x) { return x.id === id; });
        if (!it) return;
        const have = shopData.gold || 0;
        if (have < it.price) return uiAlert('金币不足，还差 ' + (it.price - have) + ' 金币');
        uiConfirm('商品：' + it.name + '\n价格：' + it.price + ' 金币\n余额：' + have + ' 金币\n购买后：' + (have - it.price) + ' 金币\n\n购买后不能退换，确认要买吗？', async function () {
            const d = await postJson('/api/shop/buy', { itemId: id });
            admToast((d && d.msg) || '操作完成');
            if (d && d.ok) { await loadShop(); loadLobbyProgress(); }
        }, null, '确认购买');
    }
    async function doEquipShopItem(id) {
        const d = await postJson('/api/shop/equip', { itemId: id });
        admToast((d && d.msg) || '操作完成');
        if (d && d.ok) { await loadShop(); loadLobbyProgress(); }
    }

    function buildProfileCardHero(c) {
        const hasArt = !!c.bg;
        return '<button type="button" class="pf-card-view" title="点击查看我的名片">'
            + '<div class="card-sheet">'
            + '<div class="card-hero' + (hasArt ? ' has-art' : '') + '">'
            + (hasArt ? '<img class="card-art" src="' + escHtml(c.bg) + '" alt="">' : '')
            + '<div class="card-top">'
            + '<img class="avatar-lg" src="' + escHtml(c.avatar || avatarPlaceholder(c.nickname)) + '" alt="">'
            + '<div class="card-top-text">'
            + '<div class="card-nick-row"><span class="card-nick">' + escHtml(c.nickname || '') + '</span>'
            + (c.title ? '<span class="card-title-tag">' + escHtml(c.title) + '</span>' : '')
            + '</div>'
            + '<div class="card-sub">' + (c.isAdmin ? '管理员' : '玩家') + '（' + (c.online ? '在线' : '离线') + '）'
            + (c.banned ? '　已封禁' : '') + '</div>'
            + '<div class="card-sign' + (c.signature ? '' : ' empty') + '">'
            + escHtml(c.signature || '还没有写个性签名') + '</div>'
            + '</div></div></div></div></button>';
    }

    async function refreshProfileCards() {
        const res = await Promise.all([
            getJson('/api/shop'),
            getJson('/api/card?user=' + encodeURIComponent(currentUser))
        ]);
        const d = res[0], cd = res[1];
        if (!d || !d.ok) return;
        profileCards = (d.items || []).filter(function (x) { return x.kind === 'card'; });
        const owned = profileCards.filter(function (x) { return x.owned; });
        const cur = profileCards.find(function (x) { return x.equipped; }) || null;
        const curName = $('pf-card-cur');
        if (curName) curName.innerText = cur ? cur.name : '默认文字名片';
        const curBox = $('pf-card-current');
        const me = (cd && cd.ok && cd.card) ? cd.card : null;
        if (curBox && me) {
            applyCardCss(Array.isArray(me.cardCss) ? me.cardCss : []);
            curBox.innerHTML = buildProfileCardHero(me);
            const view = curBox.querySelector('.pf-card-view');
            if (view) view.onclick = function () { openCard(currentUser); };
        }
        const list = $('pf-card-list');
        if (!list) return;
        if (!owned.length) {
            list.innerHTML = '<div class="pf-card-empty">还没有名片，去商城购买后可以在这里更换</div>';
            return;
        }
        list.innerHTML = owned.map(function (it) {
            const thumb = it.image
                ? '<button type="button" class="pf-card-item-thumb" title="点击查看大图"><img src="' + escHtml(it.image) + '" alt="' + escHtml(it.name) + '"></button>'
                : '<span class="pf-card-item-thumb"></span>';
            const act = it.equipped ? '<span class="shop-state on">使用中</span>'
                : '<button class="shop-btn" type="button" data-wear-card="' + escHtml(it.id) + '">穿戴</button>';
            return '<div class="pf-card-item' + (it.equipped ? ' on' : '') + '">' + thumb
                + '<div class="pf-card-item-meta"><span class="pf-card-item-name">' + escHtml(it.name) + '</span>'
                + '<span class="pf-card-item-desc">' + escHtml(it.desc) + '</span></div>' + act + '</div>';
        }).join('');
        each(list.querySelectorAll('.pf-card-item-thumb'), function (btn, idx) {
            btn.onclick = function () { openCardPreview(owned[idx]); };
        });
        each(list.querySelectorAll('[data-wear-card]'), function (btn) {
            btn.onclick = function () { wearNamecard(btn.dataset.wearCard); };
        });
    }
    async function wearNamecard(id) {
        const d = await postJson('/api/shop/equip', { itemId: id });
        if (!d || !d.ok) { admToast((d && d.msg) || '操作失败'); return; }
        admToast(d.msg || '已穿戴');
        await refreshProfileCards();
        if (shopData) await loadShop();
    }
    async function resetNamecard() {
        const d = await postJson('/api/shop/equip', { itemId: '', kind: 'card' });
        if (!d || !d.ok) { admToast((d && d.msg) || '操作失败'); return; }
        admToast(d.msg || '已恢复默认名片');
        await refreshProfileCards();
        if (shopData) await loadShop();
    }

    async function showSeason() {
        hideMainViews('season-view');
        try {
            const d = await getJson('/api/season?user=' + encodeURIComponent(currentUser));
            if (!d || !d.ok) return admToast((d && d.msg) || '读取赛季失败');
            $('season-sub').innerText = d.current + ' 赛季';
            const leftDays = Math.max(0, Math.ceil((d.seasonEnd - Date.now()) / 86400000));
            $('season-hero').innerHTML =
                '<div class="season-hero-main"><span class="season-name">' + escHtml(d.current) + '</span>'
                + '<span class="season-left">剩余 ' + leftDays + ' 天</span></div>'
                + '<div class="season-range">' + fmtDay(d.seasonStart) + ' — ' + fmtDay(d.seasonEnd) + '</div>';
            const t = d.total || { games: 0, wins: 0 };
            $('season-total').innerHTML = '生涯合计　<b>' + t.games + '</b> 场　<b>' + t.wins + '</b> 胜'
                + (t.games > 0 ? '　胜率 ' + Math.round(t.wins / t.games * 100) + '%' : '');
            const list = $('season-list');
            const seasons = d.seasons || [];
            if (!seasons.length) {
                list.innerHTML = '<div class="season-empty">还没有赛季记录，完成第一局就会出现在这里</div>';
            } else {
                list.innerHTML = seasons.slice().reverse().map(function (s) {
                    const rate = s.games > 0 ? Math.round(s.wins / s.games * 100) + '%' : '—';
                    return '<div class="season-row' + (s.season === d.current ? ' cur' : '') + '">'
                        + '<span class="season-row-name">' + escHtml(s.season) + (s.season === d.current ? ' 当前' : '') + '</span>'
                        + '<span>' + s.games + ' 场</span><span>' + s.wins + ' 胜</span><span>胜率 ' + rate + '</span></div>';
                }).join('');
            }
        } catch (e) { admToast('读取赛季失败'); }
    }

    async function cardFriendAction() {
        const btn = $('card-fri-btn');
        if (!cardTarget) return;
        const mode = btn.dataset.mode;
        if (mode === 'pending') return uiAlert('申请已经发出去了，等对方确认');
        if (mode === 'confirm') { closeCard(); return showFriends(); }
        if (mode === 'remove') {
            const who = $('card-nick').innerText || cardTarget;
            return uiConfirm('确定把「' + who + '」从好友中移除吗？\n移除后需要重新申请才能再加为好友', function () {
                doCardFriendAction('remove');
            });
        }
        doCardFriendAction('add');
    }

    async function doCardFriendAction(mode) {
        const btn = $('card-fri-btn');
        if (!cardTarget) return;
        const d = await postJson('/api/friend/' + (mode === 'remove' ? 'remove' : 'add'), { user: currentUser, target: cardTarget });
        if (!d || !d.ok) return uiAlert((d && d.msg) || '操作失败');
        if (mode === 'remove') {
            btn.dataset.mode = 'add'; btn.innerText = '加为好友';
        } else {
            btn.dataset.mode = 'pending'; btn.innerText = '申请已发送'; btn.disabled = true;
        }
        uiAlert(d.msg || '已处理');
    }

/* ── 06 QQ、滚动、通用工具 ── */
    function qqLaunchInfo() {
        const qq = '3693257606';
        const web = 'https://wpa.qq.com/msgrd?v=3&uin=' + qq + '&site=qq&menu=yes';
        const ua = navigator.userAgent || '';
        if (/Windows/i.test(ua)) {
            return { platform: 'windows', url: 'tencent://message/?uin=' + qq + '&Site=qq&Menu=yes', web: web };
        }
        if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
            return { platform: 'mobile', url: 'mqq://im/chat?chat_type=wpa&uin=' + qq + '&version=1&src_type=web', web: web };
        }
        return { platform: 'web', url: web, web: web };
    }
    let qqLaunchTimer = 0;
    let qqBlurHandler = null;
    function openQQ() {
        const info = qqLaunchInfo();
        if (info.platform === 'web') {
            window.open(info.web, '_blank', 'noopener');
            return;
        }
        let fell = false;
        if (qqLaunchTimer) clearTimeout(qqLaunchTimer);
        if (qqBlurHandler) window.removeEventListener('blur', qqBlurHandler);
        const onBlur = function () {
            fell = true;
            if (qqLaunchTimer) { clearTimeout(qqLaunchTimer); qqLaunchTimer = 0; }
            window.removeEventListener('blur', onBlur);
            if (qqBlurHandler === onBlur) qqBlurHandler = null;
        };
        qqBlurHandler = onBlur;
        window.addEventListener('blur', onBlur);
        try { location.href = info.url; } catch (e) { fell = false; }
        qqLaunchTimer = setTimeout(function () {
            qqLaunchTimer = 0;
            window.removeEventListener('blur', onBlur);
            if (qqBlurHandler === onBlur) qqBlurHandler = null;
            if (fell || document.hidden) return;
            const tip = info.platform === 'windows'
                ? '没有拉起 QQ，请确认电脑已安装并登录 Windows 版 QQ，并允许浏览器打开外部应用；也可以打开网页版会话'
                : '没有拉起 QQ，可能是 QQ 不是最新版本，或者浏览器拦了跳转；也可以打开网页版会话';
            uiConfirm(tip, function () { window.open(info.web, '_blank', 'noopener'); }, null, '打开网页版');
        }, 4000);
    }

    /* ---------- 滚动 ---------- */
    let viewScroll = { lobby: 0, room: 0 };
    function pageScroller() { return $('scroll-layer'); }
    function pageScrollTo(y) {
        const el = pageScroller();
        if (!el) return;
        el.scrollTop = Math.max(0, y || 0);
    }
    // 只有贴着底部时才跟随新内容，避免把正在翻记录的人拽回来
    function stickBottom(box, force) {
        if (!box) return;
        const gap = box.scrollHeight - box.scrollTop - box.clientHeight;
        if (force || gap < 72) box.scrollTop = box.scrollHeight;
    }
    // 切换视图时归位，避免停在上一屏的中段
    function resetPageScroll() { pageScrollTo(0); }
    document.addEventListener('keydown', function (e) {
        const t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        const el = pageScroller();
        if (!el) return;
        const step = Math.round(el.clientHeight * 0.82);
        if (e.key === 'PageDown') { el.scrollTop += step; e.preventDefault(); }
        else if (e.key === 'PageUp') { el.scrollTop -= step; e.preventDefault(); }
        else if (e.key === 'Home' && !e.ctrlKey && !e.metaKey) { el.scrollTop = 0; e.preventDefault(); }
        else if (e.key === 'End') { el.scrollTop = el.scrollHeight; e.preventDefault(); }
    }, { passive: false });
    // 弹层打开时锁住底层滚动，手机上不会出现背景跟着滑动
    (function lockPageScroll() {
        const ids = ['auth-modal', 'forgot-modal', 'profile-modal', 'ui-dialog', 'notice-dialog', 'card-modal', 'pm-modal', 'report-modal', 'log-modal', 'settle-modal', 'role-reveal', 'card-preview-modal'];
        const sync = function () {
            const open = ids.some(function (id) {
                const el = $(id);
                return el && getComputedStyle(el).display !== 'none';
            });
            const el = pageScroller();
            if (el) el.style.overflowY = open ? 'hidden' : '';
            document.body.classList.toggle('modal-open', open);
        };
        const obs = new MutationObserver(sync);
        ids.forEach(function (id) {
            const el = $(id);
            if (el) obs.observe(el, { attributes: true, attributeFilter: ['style', 'class'] });
        });
        sync();
    })();
    (function setupModalA11y() {
        const names = {
            'auth-modal': '登录与注册', 'profile-modal': '账号设置', 'card-modal': '玩家名片',
            'pm-modal': '私聊', 'report-modal': '举报玩家', 'log-modal': '对局记录',
            'ui-dialog': '操作确认', 'notice-dialog': '更新公告', 'settle-modal': '本局结算', 'role-reveal': '身份牌提示',
            'card-preview-modal': '名片预览', 'forgot-modal': '找回密码'
        };
        Object.keys(names).forEach(function (id) {
            const el = $(id);
            if (!el) return;
            el.setAttribute('role', 'dialog');
            el.setAttribute('aria-modal', 'true');
            el.setAttribute('aria-label', names[id]);
        });
        document.addEventListener('keydown', function (e) {
            if (e.key !== 'Escape') return;
            const opened = function (id) {
                const el = $(id);
                return !!(el && getComputedStyle(el).display !== 'none');
            };
            if (opened('ui-dialog')) { uiDialogClose(false); e.preventDefault(); return; }
            if (opened('role-reveal')) { closeRoleReveal(); e.preventDefault(); return; }
            if (opened('card-preview-modal')) { closeCardPreview(); e.preventDefault(); return; }
            if (opened('report-modal')) { closeReport(); e.preventDefault(); return; }
            if (opened('log-modal')) { closeGameLog(); e.preventDefault(); return; }
            if (opened('pm-modal')) { closePm(); e.preventDefault(); return; }
            if (opened('card-modal')) { closeCard(); e.preventDefault(); return; }
            if (opened('profile-modal')) { closeProfile(); e.preventDefault(); return; }
            if (opened('forgot-modal')) { closeForgot(); e.preventDefault(); return; }
            if (opened('auth-modal')) { closeAuth(); e.preventDefault(); return; }
            if (opened('notice-dialog')) { closeUpdateNotice(); e.preventDefault(); return; }
            if (opened('mark-menu')) { closeMarkMenu(); e.preventDefault(); }
        });
    })();

    let pmPeer = '', pmPeerNick = '', pmOldest = 0, pmMore = false, pmMsgs = [];
    function escHtml(t) {
        return String(t).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function pmTime(ts) {
        const d = new Date(ts || 0);
        let h = d.getHours(), m = d.getMinutes();
        return (h < 10 ? '0' + h : h) + ':' + (m < 10 ? '0' + m : m);
    }

/* ── 07 私聊与好友 ── */
    async function openPm(peer, nick) {
        if (!peer || peer === currentUser) return;
        pmPeer = peer;
        pmPeerNick = nick || peer;
        pmOldest = 0;
        pmMore = false;
        pmMsgs = [];
        $('card-modal').style.display = 'none';
        $('pm-modal').style.display = 'flex';
        $('pm-peer').innerText = pmPeerNick;
        $('pm-text').value = '';
        $('pm-body').innerHTML = '<div class="pm-empty">正在读取</div>';
        await loadPm();
    }
    function closePm() { $('pm-modal').style.display = 'none'; pmPeer = ''; }

    function pmLines(list) {
        return list.map(function (m) {
            return '<div class="pm-line' + (m.mine ? ' me' : '') + '">'
                + '<div class="pm-bubble">' + escHtml(m.text) + '</div>'
                + '<div class="pm-tm">' + pmTime(m.t) + '</div></div>';
        }).join('');
    }

    function renderPm() {
        const box = $('pm-body');
        if (!box) return;
        if (!pmMsgs.length) {
            box.innerHTML = '<div class="pm-empty">暂无聊天记录</div>';
            return;
        }
        box.innerHTML = (pmMore ? '<div class="pm-more" data-act="loadPm" data-arg="1">查看更早的记录</div>' : '')
            + pmLines(pmMsgs);
    }

    async function loadPm(older) {
        if (!pmPeer) return;
        const box = $('pm-body');
        const url = '/api/pm/thread?user=' + encodeURIComponent(currentUser)
            + '&peer=' + encodeURIComponent(pmPeer)
            + (older && pmOldest ? '&before=' + pmOldest : '');
        const d = await getJson(url);
        if (!d || !d.ok) { box.innerHTML = '<div class="pm-empty">' + escHtml((d && d.msg) || '读取失败') + '</div>'; return; }
        if (!d.list.length) {
            if (!older) renderPm();
            return;
        }
        pmOldest = d.list[0].id;
        pmMore = !!d.hasMore;
        const keep = older ? (box.scrollHeight - box.scrollTop) : 0;
        pmMsgs = older ? d.list.concat(pmMsgs) : d.list;
        renderPm();
        if (older) box.scrollTop = box.scrollHeight - keep;
        else stickBottom(box);
    }

    async function sendPm() {
        if (!pmPeer) return;
        const inp = $('pm-text');
        const text = String(inp.value || '').trim();
        if (!text) return;
        inp.value = '';
        const d = await postJson('/api/pm/send', { user: currentUser, to: pmPeer, text: text });
        if (!d || !d.ok) { uiAlert((d && d.msg) || '发送失败'); inp.value = text; return; }
        loadPm();
    }

    async function showFriends() {
        $('lobby-view').style.display = 'none';
        $('room-view').style.display = 'none';
        $('rank-view').style.display = 'none';
        var av = $('admin-view');
        if (av) av.style.display = 'none';
        $('friends-view').style.display = 'block';
        $('fri-search').value = '';
        loadFriends();
    }

    async function loadFriends() {
        const box = $('fri-list');
        if (!currentUser) return;
        const d = await getJson('/api/friends?user=' + encodeURIComponent(currentUser));
        if (!d || !d.ok) { box.innerHTML = '<div class="adm-empty">' + ((d && d.msg) || '读取失败') + '</div>'; return; }
        $('fri-count').innerText = d.list.length + ' 位';
        loadFriendRequests();
        if (!d.list.length) {
            box.innerHTML = '<div class="fri-empty"><span class="fri-empty-mark" aria-hidden="true">✦</span><b>好友列表还是空的</b><small>在房间里点别人的头像，就能加为好友</small></div>';
            return;
        }
        box.innerHTML = d.list.map(function (f) {
            const unread = f.unread ? '<span class="fri-unread">' + f.unread + '</span>' : '';
            return '<div class="fri-row">'
                + '<img class="avatar-sm" src="' + (f.avatar || avatarPlaceholder(f.nickname)) + '" alt="">'
                + '<div class="fri-main"><span class="fri-name" data-n="' + f.nickname + '">' + f.nickname + '</span>'
                + (f.signature ? '<span class="fri-sign">' + escHtml(f.signature) + '</span>' : '')
                + '</div>'
                + unread
                + '<span class="fri-state' + (f.online ? ' on' : '') + '">' + (f.online ? '在线' : '离线') + '</span>'
                + (canInviteToRoom() ? '<span class="fri-act" data-inv="' + f.user + '">邀请</span>' : '')
                + '<span class="fri-act" data-pm="' + f.user + '">聊天</span>'
                + '<span class="fri-act" data-u="' + f.user + '">名片</span></div>';
        }).join('');
        each(box.querySelectorAll('.fri-act'), function (el) {
            if (el.dataset.pm) {
                const nm = el.parentNode.querySelector('.fri-name');
                el.onclick = function () { openPm(el.dataset.pm, nm ? nm.innerText : el.dataset.pm); };
            } else if (el.dataset.inv) {
                el.onclick = function () { inviteFriend(el.dataset.inv); };
            } else {
                el.onclick = function () { openCard(el.dataset.u); };
            }
        });
    }

    async function loadFriendRequests() {
        const box = $('fri-req-list');
        const title = $('fri-req-title');
        if (!box || !currentUser) return;
        let d = null;
        try { d = await getJson('/api/friend/requests?user=' + encodeURIComponent(currentUser)); } catch (e) { }
        const list = (d && d.ok && d.list) || [];
        if (!list.length) {
            box.style.display = 'none';
            box.innerHTML = '';
            if (title) title.style.display = 'none';
            return;
        }
        box.style.display = 'block';
        if (title) title.style.display = 'block';
        box.innerHTML = list.map(function (r) {
            return '<div class="fri-req" data-id="' + r.id + '">'
                + '<img src="' + (r.avatar || avatarPlaceholder(r.nickname)) + '" alt="">'
                + '<span class="fri-req-name">' + escHtml(r.nickname) + ' 想加你为好友</span>'
                + '<button class="fri-req-act ok" data-act="ok">同意</button>'
                + '<button class="fri-req-act no" data-act="no">拒绝</button></div>';
        }).join('');
        each(box.querySelectorAll('.fri-req-act'), function (el) {
            el.onclick = async function () {
                const row = el.closest('.fri-req');
                const id = parseInt(row.dataset.id, 10);
                const d2 = await postJson('/api/friend/' + (el.dataset.act === 'ok' ? 'accept' : 'reject'), { user: currentUser, id: id });
                if (!d2 || !d2.ok) return uiAlert((d2 && d2.msg) || '操作失败');
                loadFriends();
            };
        });
    }

    async function addFriendByName() {
        const inp = $('fri-search');
        const name = String(inp.value || '').trim();
        if (!name) return uiAlert('输入对方的账号名');
        if (name === currentUser) return uiAlert('不能加自己');
        const d = await postJson('/api/friend/add', { user: currentUser, target: name });
        if (!d || !d.ok) return uiAlert((d && d.msg) || '添加失败');
        inp.value = '';
        uiAlert(d.msg || '好友申请已发送');
        loadFriends();
    }

    function compressImage(file, size, cb) {
        const reader = new FileReader();
        reader.onload = function () {
            const img = new Image();
            img.onload = function () {
                try {
                    const s = Math.min(img.width, img.height);
                    const cv = ce('canvas');
                    cv.width = size; cv.height = size;
                    cv.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
                    cb(cv.toDataURL('image/jpeg', 0.82));
                } catch (e) { cb(''); }
            };
            img.onerror = function () { cb(''); };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    }

    function roomCodeScore(a, b) {
        let same = 0;
        for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] === b[i]) same++;
        return same;
    }
    function lobbyTip(text) {
        const t = $('lobby-card-title');
        if (t) t.innerText = text;
    }
/* ── 08 建房、加房、房间操作 ── */
    async function fetchRoomList() {
        try {
            const d = await getJson('/api/rooms');
            return (d && d.rooms) || [];
        } catch (e) { return null; }
    }
    function doJoinRoom(rid) {
        clearRoomState();
        currentRoomId = String(rid).trim();
        sessionStorage.setItem('wolf_room', currentRoomId);
        $('lobby-view').style.display = 'none';
        $('room-view').style.display = 'block';
        resetPageScroll();
        $('show-room-id').innerText = currentRoomId;
        socket.emit('joinRoom', { roomId: currentRoomId, user: currentUser, nickname: currentNickname || currentUser });
    }
    async function quickJoin() {
        const rooms = await fetchRoomList();
        if (!rooms) return lobbyTip('连不上服务器，稍后再试');
        let best = null;
        rooms.forEach(function (r) {
            if (r.state !== 'waiting') return;
            if (!r.players.length) return;
            if (r.players.length >= r.maxPlayers) return;
            if (!best || r.players.length > best.players.length) best = r;
        });
        if (!best) {
            lobbyTip('暂无可加入房间，正在为你创建');
            createRoom();
            return;
        }
        lobbyTip('已匹配到房间 ' + best.id + '，正在进入');
        doJoinRoom(best.id);
    }

    function createRoom() { socket.emit('createRoom', { user: currentUser, nickname: currentNickname || currentUser }); }
    socket.on('friendAlert', function (d) {
        if (!d) return;
        if (d.type === 'request') uiAlert(d.from + ' 想加你为好友，去「好友」里同意');
        else if (d.type === 'accepted') uiAlert(d.from + ' 同意了你的好友申请');
        if ($('friends-view').style.display !== 'none') loadFriends();
    });

    socket.on('roomInvite', function (d) {
        if (!d || !d.roomId) return;
        const who = d.fromNickname || d.from || '好友';
        uiConfirm(who + ' 邀请你加入房间 ' + d.roomId + '（' + (d.playerCount || 0) + '/' + (d.maxPlayers || 6) + '），现在加入吗？',
            function () {
                socket.emit('inviteReply', { to: d.from, roomId: d.roomId, accepted: true });
                doJoinRoom(d.roomId);
            },
            function () {
                socket.emit('inviteReply', { to: d.from, roomId: d.roomId, accepted: false });
                uiAlert('已拒绝这次房间邀请');
            });
    });

    socket.on('inviteResult', function (d) {
        if (d && d.msg) uiAlert(d.msg);
    });

    socket.on('joinDenied', function (d) {
        sessionStorage.removeItem('wolf_room');
        currentRoomId = '';
        backToLobby();
        uiAlert((d && d.reason) || '房主拒绝了你加入该房间');
    });

    socket.on('pmAlert', function (d) {
        if (!d) return;
        if (pmPeer === d.from) { loadPm(); return; }
        if ($('friends-view').style.display !== 'none') loadFriends();
    });

    socket.on('roomCreated', function (roomId) {
        clearRoomState();
        currentRoomId = roomId;
        sessionStorage.setItem('wolf_room', currentRoomId);
        $('lobby-view').style.display = 'none';
        $('room-view').style.display = 'block';
        resetPageScroll();
        $('show-room-id').innerText = roomId;
        socket.emit('joinRoom', { roomId: roomId, user: currentUser, nickname: currentNickname || currentUser });
    });
    async function joinRoom() {
        const raw = $('join-id').value;
        const rid = String(raw || '').trim().replace(/[^0-9]/g, '');
        if (!rid) return lobbyTip('先输入 6 位房间码');
        if (rid.length !== 6) return lobbyTip('房间码是 6 位数字，检查一下');

        const rooms = await fetchRoomList();
        if (!rooms) return doJoinRoom(rid);
        if (rooms.some(function (r) { return r.id === rid; })) return doJoinRoom(rid);

        let best = null, bestScore = 0;
        rooms.forEach(function (r) {
            const score = roomCodeScore(rid, r.id);
            if (score > bestScore) { bestScore = score; best = r; }
        });
        if (best && bestScore >= 4) {
            uiConfirm('没有 ' + rid + ' 这个房间，最接近的是 ' + best.id + '，要进这个吗？', function () {
                $('join-id').value = best.id;
                doJoinRoom(best.id);
            });
            return;
        }
        lobbyTip('没有 ' + rid + ' 这个房间，对照一下房间页上的码');
    }
    function toggleReady() {
        isReady = !isReady;
        const btn = $('ready-btn');
        btn.innerText = isReady ? '取消准备' : '准备就绪';
        btn.classList.toggle('is-ready', isReady);

        if (lastRoomData) {
            const me = lastRoomData.players.find(function (p) { return p.name === currentUser; });
            if (me) { me.isReady = isReady; applyRoomUpdate(lastRoomData); }
        }
        socket.emit('toggleReady', { roomId: currentRoomId, user: currentUser, ready: isReady });
    }
    let phaseDeadline = null;
    let myVoteTarget = '';

    let myMarks = {};
    let marksRoomTag = '';
    function marksKey() { return 'wolfMark_' + currentRoomId + '_' + currentUser; }
    function loadMarks() {
        const tag = currentRoomId + '_' + currentUser;
        if (tag === marksRoomTag) return;
        marksRoomTag = tag;
        try { myMarks = JSON.parse(localStorage.getItem(marksKey()) || '{}') || {}; }
        catch (e) { myMarks = {}; }
    }
    function saveMarks() {
        try { localStorage.setItem(marksKey(), JSON.stringify(myMarks)); } catch (e) {}
    }
    function markOf(name) { return myMarks[name] || ''; }

    const AV_DEFAULT = '/avatar-default';
    const MARK_TAG_SVG = '<svg class="p-mark-tag" viewBox="0 0 24 24" aria-hidden="true">'
        + '<path d="M3.2 12.6l9.4-9.4h8.2v8.2l-9.4 9.4z"/>'
        + '<circle cx="17.2" cy="6.8" r="1.4"/></svg>';
    const MARK_OPTS = [
        { k: 'wolf',     t: '狼人',   s: '狼' },
        { k: 'good',     t: '好人',   s: '好' },
        { k: 'villager', t: '平民',   s: '民' },
        { k: 'seer',     t: '预言家', s: '预' },
        { k: 'witch',    t: '女巫',   s: '女' },
        { k: 'hunter',   t: '猎人',   s: '猎' },
        { k: 'guard',    t: '守卫',   s: '守' }
    ];
    function markLabel(k) {
        const o = MARK_OPTS.find(x => x.k === k);
        return o ? o.t : '';
    }

    function closeMarkMenu() {
        const m = $('mark-menu');
        if (m) m.classList.remove('show');
    }
    function setMark(name, k) {
        if (!k) delete myMarks[name];
        else myMarks[name] = k;
        saveMarks();
        closeMarkMenu();
        if (lastRoomData) applyRoomUpdate(lastRoomData);
    }
    function openMarkMenu(name, el) {
        const menu = $('mark-menu');
        if (!menu) return;
        const cur = markOf(name);
        menu.innerHTML = '';
        const title = ce('div');
        title.style.cssText = 'flex:1 1 100%;font-size:11.5px;color:var(--text-dim);padding:2px 2px 4px;';
        title.innerText = '标记 ' + nickOf(name) + '（只有你自己能看到）';
        menu.appendChild(title);
        MARK_OPTS.forEach(o => {
            const b = ce('button');
            b.innerText = o.t;
            b.className = cur === o.k ? 'act' : '';
            b.onclick = function (e) { e.stopPropagation(); setMark(name, o.k); };
            menu.appendChild(b);
        });
        const clr = ce('button');
        clr.innerText = '清除标记';
        clr.style.cssText = 'flex:1 1 100%;color:var(--text-sub);';
        clr.onclick = function (e) { e.stopPropagation(); setMark(name, ''); };
        menu.appendChild(clr);

        menu.classList.add('show');
        const r = el.getBoundingClientRect();
        const mw = 198, mh = menu.offsetHeight || 200;
        let left = Math.min(Math.max(8, r.left), window.innerWidth - mw - 8);
        let top = r.bottom + 6;
        if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
        menu.style.left = left + 'px';
        menu.style.top = top + 'px';
    }
    document.addEventListener('click', function (e) {
        const menu = $('mark-menu');
        if (menu && menu.classList.contains('show') && !menu.contains(e.target)) closeMarkMenu();
    }, true);

    const pfFile = $('pf-avatar-file');
    if (pfFile) {
        pfFile.addEventListener('change', function () {
            const file = this.files && this.files[0];
            if (!file) return;
            compressImage(file, 96, function (dataUrl) {
                if (!dataUrl) return pfMsg('这张图片读不出来，换一张试试', true);
                postJson('/api/avatar', { user: currentUser, data: dataUrl }).then(function (d) {
                    if (!d || !d.ok) return pfMsg((d && d.msg) || '头像上传失败', true);
                    $('pf-avatar').src = dataUrl;
                    if (lastRoomData) {
                        const me = lastRoomData.players.find(function (p) { return p.name === currentUser; });
                        if (me) { me.avatar = dataUrl; applyRoomUpdate(lastRoomData); }
                    }
                    pfMsg('头像已更新', false);
                }).catch(function () { pfMsg('连不上服务器，头像没传到', true); });
            });
            this.value = '';
        });
    }

    function nudgeReady() {
        if (!currentRoomId) return;
        socket.emit('nudgeReady', { roomId: currentRoomId });
    }

    let startLock = false;
    function startGame() {
        if (startLock) return;
        startLock = true;
        setTimeout(function () { startLock = false; }, 2500);
        const forceRole = new URLSearchParams(location.search).get('role') || '';
        socket.emit('startGame', { roomId: currentRoomId, forceRole: forceRole });
    }
    function endGame() {
        if (!currentRoomId) return;
        uiConfirm('强制结束本局？对局会立即结束，本局不结算胜负，所有玩家留在房间等待下一局',
            function () { socket.emit('endGameMock', currentRoomId); });
    }
    let maxPlayersCur = 6;

    const ROLE_PLAN = {
        4: ['狼人', '预言家', '平民', '平民'],
        5: ['狼人', '预言家', '女巫', '平民', '平民'],
        6: ['狼人', '狼人', '预言家', '女巫', '平民', '平民'],
        7: ['狼人', '狼人', '预言家', '女巫', '守卫', '平民', '平民'],
        8: ['狼人', '狼人', '预言家', '女巫', '猎人', '平民', '平民', '平民'],
        9: ['狼人', '狼人', '狼人', '预言家', '女巫', '猎人', '平民', '平民', '平民'],
        10: ['狼人', '狼人', '狼人', '预言家', '女巫', '猎人', '白痴', '平民', '平民', '平民'],
        11: ['狼人', '狼人', '狼王', '预言家', '女巫', '猎人', '守卫', '平民', '平民', '平民', '平民'],
        12: ['狼人', '狼人', '狼人', '狼王', '预言家', '女巫', '猎人', '白痴', '平民', '平民', '平民', '平民']
    };
    function paintLineup(n) {
        const box = $('room-lineup');
        if (!box) return;
        const plan = ROLE_PLAN[n] || ROLE_PLAN[6];
        const order = ['狼王', '狼人', '预言家', '女巫', '猎人', '守卫', '白痴', '平民'];
        const count = {};
        plan.forEach(function (r) { count[r] = (count[r] || 0) + 1; });
        const parts = order.filter(function (r) { return count[r]; }).map(function (r) {
            return '<span class="lineup-chip' + (r === '平民' ? ' is-folk' : '') + '">' + r + '<b>' + count[r] + '</b></span>';
        });
        box.innerHTML = '<span class="lineup-label">本局配置</span>' + parts.join('');
    }
    function paintMaxPlayers() {
        const el = $('max-players-val');
        if (el) el.innerText = maxPlayersCur + ' 人';
        paintLineup(maxPlayersCur);
    }
    function toggleDeepSeek() {
        if (!lastRoomData) return;
        const host = lastRoomData.players[0];
        if (!host || host.name !== currentUser) return uiAlert('只有房主可以开关 DeepSeek');
        if (!lastRoomData.dsReady) return uiAlert('服务器未配置 DeepSeek Key，请填写 data/APIKEY.key 后重启');
        socket.emit('toggleDeepSeek', { on: !lastRoomData.useDeepSeek });
    }

    function stepMaxPlayers(d) {
        const sizes = [4, 5, 6, 7, 8, 9, 10, 11, 12];
        const i = Math.max(0, sizes.indexOf(maxPlayersCur));
        const ni = Math.min(sizes.length - 1, Math.max(0, i + d));
        if (ni === i) return;
        maxPlayersCur = sizes[ni];
        paintMaxPlayers();
        socket.emit('setMaxPlayers', { roomId: currentRoomId, maxPlayers: maxPlayersCur });
    }
    function setMaxPlayers() {
        socket.emit('setMaxPlayers', { roomId: currentRoomId, maxPlayers: maxPlayersCur });
    }
    function fillBots() { socket.emit('debugFill', { roomId: currentRoomId }); }

    function sendChat() {
        if (!isAlive) return uiAlert('你已出局，请默默观战');
        const input = $('chat-input');
        const text = input.value.trim();
        if (text) {
            if (currentPhase === 'night') {
                if (isWolfRole(myRole) && currentNightStep === 'wolf') {
                    socket.emit('wolfChat', { roomId: currentRoomId, user: currentUser, text: text });
                }
            } else {
                socket.emit('chat', { roomId: currentRoomId, user: currentUser, text: text });
            }
            input.value = '';
        }
    }

    function endDiscussion() {
        hasActed = true;
        socket.emit('endDiscussion', { roomId: currentRoomId, user: currentUser });
        setHostText('你已结束发言，等待其他玩家准备投票');
        $('action-panel').style.display = 'none';
    }

    function copyRoomCode() {
        const code = $('show-room-id').innerText;
        if (!code) return;
        navigator.clipboard.writeText(code).then(function () {
            const toast = ce('div');
            toast.className = 'toast';
            toast.innerText = '房间码已复制: ' + code;
            document.body.appendChild(toast);
            setTimeout(function () { toast.remove(); }, 2000);
        }).catch(function () {
            uiAlert('复制失败，请手动长按选择复制');
        });
    }

    function chatLine(data, kind) {
        const box = $('chat-box');
        if (!box) return;
        const empty = box.querySelector('.chat-empty');
        if (empty) empty.remove();
        const div = ce('div');
        div.className = 'chat-msg' + (kind === 'wolf' ? ' wolf-msg' : '')
            + (data.user === currentUser ? ' me' : '');
        const seatTag = seatOf(data.user);
        const who = (seatTag ? seatTag + ' ' : '') + (data.nickname || data.user);
        if (kind === 'wolf') {
            div.innerHTML = '<span class="wolf-chat">[狼队频道] ' + escHtml(who) + '：</span>' + escHtml(data.text);
        } else {
            div.innerHTML = '<span class="name' + (data.user === currentHostName ? ' host-name' : '') + '">'
                + escHtml(who) + '：</span>' + escHtml(data.text);
        }
        box.appendChild(div);
    }

    socket.on('chatHistory', function (list) {
        const box = $('chat-box');
        if (!box) return;
        if (!list || !list.length) {
            box.innerHTML = '';
            box.appendChild(chatPlaceholder());
            return;
        }
        box.innerHTML = '';
        list.forEach(function (m) { chatLine(m, m.kind); });
        const hint = ce('div');
        hint.className = 'chat-msg sys-msg';
        hint.innerHTML = '<span class="sys">系统：</span>以上是服务器保存的聊天记录';
        box.appendChild(hint);
        stickBottom(box, true);
    });

    socket.on('chat', function (data) {
        const box = $('chat-box');
        chatLine(data, 'say');
        stickBottom(box);
    });
    socket.on('wolfChat', function (data) {
        const box = $('chat-box');
        chatLine(data, 'wolf');
        stickBottom(box);
    });
    socket.on('systemMsg', function (msg) {
        const box = $('chat-box');
        if (!box) return;
        const placeholder = box.querySelector('.chat-empty');
        if (placeholder) placeholder.remove();
        const raw = String(msg == null ? '' : msg);
        const last = box.lastElementChild;
        if (last && last.dataset && last.dataset.sysText === raw) {
            const n = (Number(last.dataset.sysN) || 1) + 1;
            last.dataset.sysN = String(n);
            last.innerHTML = '<span class="sys">系统：</span>' + hostHtml(raw)
                + ' <span class="sys-count">×' + n + '</span>';
        } else {
            const div = ce('div');
            div.className = 'chat-msg sys-msg';
            div.dataset.sysText = raw;
            div.dataset.sysN = '1';
            div.innerHTML = '<span class="sys">系统：</span>' + hostHtml(raw);
            box.appendChild(div);
        }
        stickBottom(box);
    });
    socket.on('typing', function (data) {
        const el = $('typing-hint');
        if (!el) return;
        if (data && data.on) {
            el.innerText = data.name + ' 正在输入';
            el.style.display = 'block';
        } else {
            el.innerText = '';
            el.style.display = 'none';
        }
    });

    socket.on('privateMsg', function (msg) {
        const box = $('chat-box');
        const div = ce('div');
        div.className = 'chat-msg private-msg';
        div.innerHTML = '<span class="private">[小队内]</span>' + msg;
        box.appendChild(div);
        stickBottom(box);
    });

/* ── 09 阶段与房间状态渲染 ── */
    function phaseLabelText() {
        if (currentPhase === 'night') {
            const stepLabels = { guard: '守卫行动', wolf: '狼人行动', witch: '女巫行动', seer: '预言家行动' };
            return '[NIGHT] ' + (stepLabels[currentNightStep] || '天黑请闭眼');
        }
        if (currentPhase === 'day_discuss') return '[DAY] 发言讨论';
        if (currentPhase === 'day_vote') return '[VOTE] 投票放逐';
        if (currentPhase === 'hunter_shoot') return '[HUNTER] 选择开枪目标';
        return '对局进行中';
    }

    let barKey = '';
    function renderPhaseBar() {
        const line = $('phase-line');
        const wrap = $('phase-bar');
        const cnt = $('phase-count');
        const label = $('phase-label');
        if (!line || !wrap) return;
        const live = phaseDeadline && lastRoomData
            && lastRoomData.state !== 'waiting' && lastRoomData.state !== 'gameover';
        const remain = live ? (phaseDeadline.at - Date.now()) / 1000 : 0;
        if (!live || remain <= 0.2) {
            barKey = '';
            line.classList.remove('on', 'urgent');
            wrap.innerHTML = '<i></i>';
            if (label) label.innerText = '';
            if (cnt) { cnt.innerText = ''; cnt.className = ''; }
            return;
        }

        line.classList.add('on');
        line.classList.toggle('urgent', remain <= 6);
        if (label) label.innerText = phaseLabelText();
        if (cnt) {
            cnt.innerText = Math.ceil(remain) + ' 秒';
            cnt.className = remain <= 6 ? 'urgent' : '';
        }
        const key = String(phaseDeadline.at);
        if (key === barKey && wrap.firstChild) {
            wrap.firstChild.className = remain <= 6 ? 'urgent' : '';
            return;
        }
        barKey = key;
        wrap.innerHTML = '<i class="' + (remain <= 6 ? 'urgent' : '') + '"></i>';
        if (wrap.firstChild) wrap.firstChild.style.animationDuration = remain + 's';
    }

    function applyRoomUpdate(room) {
        if (room && room.state === 'waiting') {
            setRoleBadge('');
            roleRevealShown = false;
            const revealBox = $('role-reveal');
            if (revealBox && revealBox.style.display !== 'none') closeRoleReveal();
        }
        loadMarks();

        lastRoomData = room;
        currentPhase = room.state;
        currentNightStep = room.nightStep || '';
        hunterName = room.hunterName || '';
        currentHostName = (room.players[0] && room.players[0].name) || '';

        const me = room.players.find(function (p) { return p.name === currentUser; });
        if (me) {
            isAlive = me.alive;
            hasActed = !!me.hasActed;
            if (me.role && me.role !== '未分配') {
                setRoleBadge(me.role);
                if (room.state !== 'waiting' && room.state !== 'gameover' && !roleRevealShown) showRoleReveal(me.role);
            } else {
                setRoleBadge('');
            }
        }

        const view = $('room-view');
        if (view) {
            view.classList.toggle('is-waiting', room.state === 'waiting');
            view.dataset.phase = room.state || 'waiting';
        }
        document.body.dataset.phase = room.state || 'waiting';
        const stateLabels = {
            waiting: '等待中', night: '夜晚', day_discuss: '白天讨论',
            day_vote: '投票中', hunter_shoot: '猎人行动', gameover: '已结束'
        };
        const statePill = $('room-state-pill');
        if (statePill) {
            statePill.className = 'room-state-pill state-' + (room.state || 'waiting');
            const stateText = $('room-state-text');
            if (stateText) stateText.innerText = stateLabels[room.state] || '对局中';
        }
        const pcEl = $('pl-count');
        if (pcEl) pcEl.innerText = room.players.length + ' / ' + room.maxPlayers;
        if (room.maxPlayers && room.maxPlayers !== maxPlayersCur) { maxPlayersCur = room.maxPlayers; paintMaxPlayers(); }
        else paintLineup(room.maxPlayers || maxPlayersCur);

        const list = $('player-list');
        list.innerHTML = '';
        list.classList.toggle('voting', room.state === 'day_vote');

        const listSig = room.players.map(function (p) { return p.name; }).join('|');
        const shouldAnimate = listSig !== lastListSig;
        lastListSig = listSig;

        let allReady = true;
        const isHost = room.players.length > 0 && room.players[0].name === currentUser;


        const fillBtn = $('fill-btn');
        const endBtn = $('end-btn');
        if (fillBtn) {
            const roomFull = room.players.length >= room.maxPlayers;
            fillBtn.style.display = (isHost && room.state === 'waiting' && !roomFull) ? 'block' : 'none';
            fillBtn.disabled = roomFull;
            fillBtn.innerText = '填充机器人';
        }
        if (endBtn) {
            endBtn.style.display = (isHost && room.state !== 'waiting' && room.state !== 'gameover')
                ? 'block' : 'none';
            endBtn.innerText = '强制结束';
        }
        const dsBtn = $('ds-btn');
        if (dsBtn) {
            dsBtn.style.display = isHost ? 'inline-flex' : 'none';
            dsBtn.setAttribute('aria-pressed', room.useDeepSeek ? 'true' : 'false');
            dsBtn.classList.toggle('on', !!room.useDeepSeek);
            dsBtn.disabled = !room.dsReady;
            dsBtn.title = 'AI 聊天 ' + (room.useDeepSeek ? '[ON]' : '[OFF]') + '（' + (room.dsReady ? '房主可随时开关' : '服务器未配置 AI 密钥，暂时无法开启') + '）';
        }
        const voteCounts = {};
        if (room.state === 'day_vote' && room.votes) {
            Object.keys(room.votes).forEach(function (voter) {
                const t = room.votes[voter];
                if (t && t !== 'skip' && t !== 'undefined') voteCounts[t] = (voteCounts[t] || 0) + 1;
            });
        }
        room.players.forEach(function (p, idx) {
            const div = ce('div');
            div.className = 'player-item';
            if (!p.alive) div.className += ' dead';
            if (p.name === currentUser) div.className += ' me';
            if (p.isBot) div.className += ' bot';
            if (isWolfRole(p.role) && isWolfRole(myRole) && p.name !== currentUser) div.className += ' wolf-mate';
            if (idx === 0 && !p.isBot) div.className += ' is-host';
            if (shouldAnimate) {
                div.className += ' enter';
                div.style.setProperty('--d', Math.min(idx, 8) * 32 + 'ms');
            }

            let roleDisplay = '';
            const spectating = !isAlive && room.state !== 'waiting';
            if (room.state === 'gameover' || spectating) {
                const wolfCls = isWolfRole(p.role) ? ' p-role wolf' : ' p-role';
                roleDisplay = ' <span class="' + wolfCls + '">' + p.role + '</span>';
            }

            let tag = '';
            if (p.away) tag = ' <span class="p-tag">暂时离开</span>';
            else if (!p.isConnected) tag = ' <span class="p-tag">掉线</span>';
            else if (p.isBot && room.state === 'waiting') tag = ' <span class="p-tag p-tag-bot">机器人</span>';
            else if (p.isReady && !(idx === 0 && room.state === 'waiting'))
                tag = ' <span class="p-tag p-tag-ready">已准备</span>';
            if (room.state === 'day_vote' && room.votes && room.votes[p.name]) {
                tag += ' <span class="vote-tag">已投</span>';
            }
            let countHtml = '';
            if (room.state === 'day_vote' && voteCounts[p.name]) {
                countHtml = '<span class="vote-count">' + voteCounts[p.name] + ' 票</span>';
            }
            if (p.away || !p.isConnected) div.className += ' offline';

            const showName = p.nickname || p.name;
            div.dataset.name = p.name;
            div.dataset.idx = String(idx);
            const barHtml = '';
            let markHtml = '';
            if (room.state !== 'waiting' && p.name !== currentUser) {
                const mk = markOf(p.name);
                markHtml = '<span class="p-mark' + (mk ? ' on-' + mk : ' empty') + '"'
                    + ' title="' + (mk ? markLabel(mk) : '标记') + '">' + (mk ? markLabel(mk) : MARK_TAG_SVG) + '</span>';
            }
            const tagHtml = tag ? '<span class="p-tags">' + tag + '</span>' : '';
            const isWolfMate = isWolfRole(p.role) && isWolfRole(myRole) && p.name !== currentUser;
            const mateTag = isWolfMate
                ? '<span class="p-tags"><span class="p-tag p-tag-wolf">' + (p.role === '狼王' ? '狼王' : '狼人') + '</span></span>' : '';
            const idiotTag = (p.idiotRevealed && p.alive)
                ? '<span class="p-tags"><span class="p-tag">白痴 已翻牌</span></span>' : '';
            const hasAvatar = !p.isBot && !!p.avatar;
            div.className += ' has-av';
            const avHtml = '<span class="p-avatar"' + (hasAvatar ? ' title="看名片"' : '')
                + '><img src="' + (hasAvatar ? p.avatar : AV_DEFAULT) + '" alt=""></span>';
            const seatTxt = p.seat || seatLetter(idx);
            div.innerHTML = avHtml + '<span class="p-main"><span class="p-speak" data-name="' + escHtml(p.name) + '"></span><span class="p-seat">' + escHtml(seatTxt) + '</span> '
                + '<span class="p-name">' + escHtml(showName) + '</span>'
                + roleDisplay + '</span>' + mateTag + idiotTag + tagHtml + countHtml + barHtml + markHtml;

            const avEl = div.querySelector('.p-avatar');
            if (avEl) {
                if (p.isBot) avEl.style.cursor = 'default';
                else avEl.onclick = function (e) { e.stopPropagation(); openCard(p.name); };
            }

            const mkEl = div.querySelector('.p-mark');
            if (mkEl) mkEl.onclick = function (e) { e.stopPropagation(); openMarkMenu(p.name, mkEl); };

            if (isHost && idx > 0 && room.state === 'waiting') {
                const ops = ce('span');
                ops.className = 'card-ops';

                if (!p.isBot && p.isConnected && !p.away) {
                    const tr = ce('span');
                    tr.className = 'op-btn';
                    tr.innerText = '转让';
                    tr.onclick = function (e) {
                        e.stopPropagation();
                        uiConfirm('把房主转让给 ' + showName + '？', function () {
                            socket.emit('transferHost', { roomId: currentRoomId, target: p.name });
                        });
                    };
                    ops.appendChild(tr);
                }

                const kick = ce('span');
                kick.className = 'op-btn op-danger';
                kick.innerText = '移出';
                kick.onclick = function (e) {
                    e.stopPropagation();
                    uiConfirm('确定把 ' + showName + ' 移出房间？', function () {
                        socket.emit('kickPlayer', { roomId: currentRoomId, target: p.name });
                    });
                };
                ops.appendChild(kick);

                const rej = ce('span');
                rej.className = 'op-btn op-danger';
                rej.innerText = '拒绝';
                rej.onclick = function (e) {
                    e.stopPropagation();
                    uiConfirm('拒绝 ' + showName + ' 加入房间？拒绝后 TA 不能再进入本房间', function () {
                        socket.emit('kickPlayer', { roomId: currentRoomId, target: p.name, ban: true });
                    });
                };
                ops.appendChild(rej);

                div.appendChild(ops);
            }
            const hostName = room.players[0] ? room.players[0].name : '';
            if (!p.isReady && !p.isBot && p.name !== currentUser && p.name !== hostName) allReady = false;

            div.onclick = function () {
                if (!p.alive) return;
                if (p.name === currentUser) return;
                if (room.state === 'hunter_shoot') {
                    if (currentUser === hunterName && !hasActed) selectTarget(p.name);
                    return;
                }
                if (!isAlive) return;
                selectTarget(p.name);
            };
            list.appendChild(div);
        });

        if (lastRenderedState !== room.state) {
            const phaseHint = {
                night: '天黑请闭眼，等待天亮',
                day_discuss: '天亮了，请依次发言',
                day_vote: '投票开始，选出你要放逐的人',
                hunter_shoot: '猎人请选择是否开枪'
            }[room.state];
            if (phaseHint) setHostText(phaseHint);
            lastRenderedState = room.state;
        }

        if (room.state === 'waiting' || room.state === 'gameover') {
            const fullRoom = room.players.length >= room.maxPlayers;
            setHostText(room.state === 'gameover'
                ? '本局结束，房主可直接再开一局'
                : (fullRoom ? '玩家已到齐' : '等待玩家加入'));
            $('ready-btn').style.display = isHost ? 'none' : 'block';
            if (isHost) {
                $('host-settings').style.display = 'flex';
                maxPlayersCur = room.maxPlayers;
                paintMaxPlayers();

                const btn = $('start-btn');
                btn.style.display = 'block';
                btn.innerText = (allReady && room.players.length === room.maxPlayers)
                    ? '全员就绪，开始游戏'
                    : (room.players.length < room.maxPlayers
                        ? '还差 ' + (room.maxPlayers - room.players.length) + ' 人'
                        : '等待其他玩家准备');
                btn.disabled = !(allReady && room.players.length === room.maxPlayers);
                const nudgeBtn = $('nudge-btn');
                const waitingReady = room.players.filter((x, i) => i > 0 && !x.isBot && !x.isReady && x.isConnected && !x.away);
                if (nudgeBtn) {
                    nudgeBtn.style.display = waitingReady.length ? 'block' : 'none';
                    nudgeBtn.innerText = '催促准备[' + waitingReady.length + ']';
                }
            } else {
                $('host-settings').style.display = 'none';
                $('start-btn').style.display = 'none';
                $('nudge-btn').style.display = 'none';
            }
            $('action-panel').style.display = 'none';
            hideDock();
        } else {
            $('ready-btn').style.display = 'none';
            $('start-btn').style.display = 'none';
            $('nudge-btn').style.display = 'none';
            $('host-settings').style.display = 'none';
        }

        myVoteTarget = (lastRoomData && lastRoomData.votes && lastRoomData.votes[currentUser]) || '';
        if (currentPhase !== 'day_vote') myVoteTarget = '';

        refreshPanel();
        renderPhaseBar();
    }

    socket.on('roomUpdate', function (room) { loadMarks(); applyRoomUpdate(room); paintActionPanel(room); });

    function selectTarget(name) {
        const canChange = currentPhase === 'day_vote'
            || (currentPhase === 'night' && currentNightStep === 'wolf');
        if (hasActed && currentPhase !== 'hunter_shoot' && !canChange) return;
        const list = $('player-list').children;
        for (let i = 0; i < list.length; i++) {
            list[i].classList.remove('selected');
            if (list[i].dataset.name === name) {
                list[i].classList.add('selected');
            }
        }
        selectedTarget = name;

        if (currentPhase === 'night') {
            const actNow = hasActed && !(currentNightStep === 'wolf' && isWolfRole(myRole));
            if (actNow) { setHostText('这一阶段你已经行动过了，等其他人'); return; }
            const label = currentNightStep === 'wolf' ? '击杀'
                : currentNightStep === 'seer' ? '查验'
                : currentNightStep === 'guard' ? '守护'
                : currentNightStep === 'witch' ? '对' : '';
            setHostText('已选中 ' + nickOf(name) + '，点下方按钮确认' + (label && label !== '对' ? ' ' + label : ''));
            return;
        }

        if (currentPhase === 'hunter_shoot' && currentUser === hunterName) {
            if (hasActed) { setHostText('你已经开过枪了'); return; }
            setHostText('已选中 ' + nickOf(name) + '，点下方按钮确认开枪');
            return;
        }

        if (currentPhase === 'day_vote') {
            if (myVoteTarget && myVoteTarget === name) {
                uiConfirm('撤销你投给 ' + nickOf(name) + ' 的票？', function () {
                    socket.emit('action', {
                        roomId: currentRoomId,
                        user: currentUser,
                        phase: 'day_vote',
                        actionType: 'unvote'
                    });
                    myVoteTarget = '';
                    hasActed = false;
                    setHostText('已撤销投票，可以重新选择');
                });
                return;
            }
            uiConfirm('投票放逐 ' + nickOf(name) + '？', function () {
                socket.emit('action', {
                    roomId: currentRoomId,
                    user: currentUser,
                    target: name,
                    phase: 'day_vote',
                    actionType: 'vote'
                });
                hasActed = true;
                myVoteTarget = name;
                const total = lastRoomData ? lastRoomData.players.filter(function (p) { return p.alive; }).length : 0;
                const done = lastRoomData ? Object.keys(lastRoomData.votes || {}).length + 1 : 1;
                setHostText('你已投票给 ' + nickOf(name) + '[' + done + '/' + total + ']；再点同一个人可撤销，点别人可改投');
            }, function () {
                setHostText('已取消投票');
            });
        }
    }

    function setAction(actionType, btn) {
        const isHunterPhase = currentPhase === 'hunter_shoot';
        const isWolfNight = currentPhase === 'night' && currentNightStep === 'wolf';
        if (!isHunterPhase && !isAlive) {
            setHostText('你已经出局，这一局不能再行动了');
            return;
        }
        if (!isHunterPhase && hasActed && !isWolfNight) {
            setHostText('这一阶段你已经行动过了，等其他人');
            return;
        }
        if (isHunterPhase && (currentUser !== hunterName || hasActed)) return;

        document.querySelectorAll('.action-btn').forEach(function (b) { b.classList.remove('active'); });
        if (btn) btn.classList.add('active');

        if (actionType === 'skip') {
            socket.emit('action', {
                roomId: currentRoomId,
                user: currentUser,
                actionType: 'skip',
                phase: currentPhase,
                step: currentNightStep
            });
            hasActed = true;
            $('action-panel').style.display = 'none';
            hideDock();
            setHostText(isHunterPhase ? '你选择了不开枪' : '你选择了跳过');
            return;
        }

        if (actionType === 'save') {
            if (!witchPendingKill) return;
            socket.emit('action', {
                roomId: currentRoomId,
                user: currentUser,
                actionType: 'save',
                phase: currentPhase,
                step: currentNightStep
            });
            hasActed = true;
            $('action-panel').style.display = 'none';
            hideDock();
            setHostText('你用解药救了 ' + witchPendingKill);
            return;
        }

        if (!selectedTarget) {
            setHostText('请先点击上方玩家列表选择目标');
            return;
        }

        let actionName = '';
        if (actionType === 'kill') actionName = '击杀';
        if (actionType === 'check') actionName = '查验';
        if (actionType === 'poison') actionName = '使用毒药毒';
        if (actionType === 'guard') actionName = '守护';
        if (actionType === 'shoot') actionName = '开枪带走';

        if (actionType === 'guard' && selectedTarget === lastGuardTarget) {
            setHostText('不能连续两晚守护同一个人');
            return;
        }

        const target = selectedTarget;
        const isWolfKill = actionType === 'kill' && currentPhase === 'night' && currentNightStep === 'wolf';
        uiConfirm('确认' + actionName + ' ' + nickOf(target) + '？', function () {
            socket.emit('action', {
                roomId: currentRoomId,
                user: currentUser,
                target: target,
                phase: currentPhase,
                step: currentNightStep,
                actionType: actionType
            });
            hasActed = true;
            if (isWolfKill) {
                setHostText('已发出：击杀 ' + nickOf(target) + '想改刀就点别的玩家再按「击杀」，同一晚可以改');
                return;
            }
            $('action-panel').style.display = 'none';
            hideDock();
            if (actionType === 'check') {
                setHostText('正在查验 ' + nickOf(target) + '');
            } else if (actionType === 'shoot') {
                setHostText('你开枪带走了 ' + nickOf(target) + '！');
            } else {
                setHostText('你已提交操作，等待主持人');
            }
        }, function () {
            setHostText('已取消，可重新选目标');
        });
    }

    socket.on('phaseChange', function (data) {
        phaseDeadline = null;
        currentPhase = data.phase;
        if (data.phase && data.phase !== 'gameover') {
            const sm = $('settle-modal');
            if (sm && sm.style.display === 'flex') sm.style.display = 'none';
        }
        currentNightStep = data.step || '';
        hasActed = false;
        hostQueue.length = 0;
        hostShowing = false;
        if (hostTimer) { clearTimeout(hostTimer); hostTimer = null; }
        if (data.msg) pushHostMsg(data.msg, true);
        refreshPanel();
        [200, 600, 1200, 2000, 3000].forEach(function (ms) {
            setTimeout(function () { paintActionPanel(lastRoomData); }, ms);
        });
    });

    socket.on('seerResult', function (data) {
        const resultText = data.result === '狼人' ? '狼人' : '好人';
        pushHostMsg('查验结果：' + data.target + ' 的阵营是 ' + resultText + '', true);
    });

    socket.on('gameEnded', function (msg) {
        currentPhase = 'gameover';
        hasActed = true;
        $('action-panel').style.display = 'none';
        setHostText(msg);
        pushHostMsg(msg, true);
        const forced = String(msg || '').indexOf('强制结束') >= 0;
        let win = null;
        if (!forced && myRole) win = String(msg).indexOf('狼人') >= 0 ? isWolfRole(myRole) : !isWolfRole(myRole);
        openSettle(forced
            ? { title: '本局已被房主结束', note: '本局不计金币，也不扣金币' }
            : { win: win, title: win ? '你赢了' : '你输了', note: '正在结算…' });
    });

    socket.on('gameSettle', function (d) { if (d) fillSettle(d); });

/* ── 10 结算、排行榜、音效与启动 ── */
    function openSettle(o) {
        o = o || {};
        const box = $('settle-modal');
        if (!box) return;
        box.dataset.result = o.win === true ? 'win' : (o.win === false ? 'lose' : 'neutral');
        $('settle-kicker').innerText = o.kicker || '本局结算';
        const t = $('settle-title');
        t.innerText = o.title || '本局结束';
        t.className = 'settle-title' + (o.win === false ? ' lose' : '');
        $('settle-gold').className = '';
        $('settle-gold').innerText = '—';
        $('settle-balance').innerHTML = '—';
        $('settle-level').innerHTML = '—';
        $('settle-exp').innerText = '—';
        $('settle-fill').style.width = '0%';
        $('settle-note').innerText = o.note || '正在结算…';
        box.style.display = 'flex';
    }

    function fillSettle(d) {
        const box = $('settle-modal');
        if (!box) return;
        if (!currentRoomId) {
            admToast('上局结算：金币 ' + (d.goldDelta > 0 ? '+' : '') + d.goldDelta + '，余额 ' + d.gold + '，Lv.' + d.level);
            return;
        }
        const t = $('settle-title');
        box.dataset.result = d.win ? 'win' : 'lose';
        t.innerText = d.win ? '你赢了' : '你输了';
        t.className = 'settle-title' + (d.win ? '' : ' lose');
        const g = $('settle-gold');
        g.className = d.goldDelta < 0 ? 'minus' : '';
        g.innerHTML = coinIcon() + (d.goldDelta > 0 ? '+' : '') + d.goldDelta;
        $('settle-balance').innerHTML = coinIcon() + d.gold;
        const lv = $('settle-level');
        lv.innerHTML = d.level > d.levelBefore
            ? '<span class="lv-dim">Lv.' + d.levelBefore + ' →</span> Lv.' + d.level + ' ' + escHtml(d.rank)
            : 'Lv.' + d.level + ' ' + escHtml(d.rank);
        $('settle-exp').innerText = '+' + d.expDelta + '   ' + (d.exp % 100) + ' / 100';
        $('settle-fill').style.width = Math.min(100, Math.max(0, d.exp % 100)) + '%';
        const note = [];
        if (d.win) note.push('胜利按等级发金币，' + d.levelBefore + ' 级 ' + (d.levelBefore * 10) + ' 枚');
        else note.push('失利按等级扣金币，' + d.levelBefore + ' 级 ' + d.levelBefore + ' 枚');
        if (d.goldDelta === 0 && !d.win) note.push('余额不足，本次未扣');
        if (d.level > d.levelBefore) note.push('等级提升 ' + d.levelBefore + ' → ' + d.level);
        $('settle-note').innerText = note.join('，');
        box.style.display = 'flex';
        loadLobbyProgress();
    }

    function chatPlaceholder() {
        const bg = ce('div');
        bg.className = 'chat-empty';
        bg.innerHTML = '<span class="chat-empty-mark" aria-hidden="true">✦</span>'
            + '<b>还没有人说话</b><small>发送消息，等待玩家加入</small>';
        return bg;
    }

    function clearRoomState() {
        const chat = $('chat-box');
        if (chat) { chat.innerHTML = ''; chat.appendChild(chatPlaceholder()); }
        const role = $('role-text');
        if (role) role.innerText = '';
        const host = $('host-text');
        if (host) host.innerHTML = '';
        const list = $('player-list');
        if (list) list.innerHTML = '';
        const ap = $('action-panel');
        if (ap) { ap.style.display = 'none'; ap.innerHTML = ''; }
        setRoleBadge('');
        closeRoleReveal();
        roleRevealShown = false;
        currentPhase = 'waiting';
        currentNightStep = '';
        witchPendingKill = '';
        hunterName = '';
        lastGuardTarget = '';
        isAlive = true;
        hostText = '';
        maxPlayersCur = 6;
        if (skyTimer) { clearTimeout(skyTimer); skyTimer = null; }
        skyIsNight = false;
        delete document.body.dataset.phase;
        document.body.classList.remove('night-mode');
        document.documentElement.style.colorScheme = 'light';
    }

    function leaveRoomAfterGame() {
        if (voiceOn || voiceStream || voicePeers.size) stopVoice(true);
        clearRoomState();
        currentRoomId = '';
        sessionStorage.removeItem('wolf_room');
        backToLobby();
    }
    let shutdownBannerTimer = null;
    function showShutdownBanner(at) {
        const el = $('shutdown-banner');
        if (!el) return;
        el.classList.add('on');
        el.style.display = 'flex';
        document.body.classList.add('shutdown-on');
        clearInterval(shutdownBannerTimer);
        const tick = function () {
            const left = Math.max(0, Math.floor((at - Date.now()) / 1000));
            el.innerText = '服务器将在 ' + Math.floor(left / 60) + ' 分 ' + String(left % 60).padStart(2, '0') + ' 秒后停服维护';
        };
        tick();
        shutdownBannerTimer = setInterval(tick, 1000);
    }
    socket.on('shutdownNotice', function (d) { if (d && d.at) showShutdownBanner(d.at); });
    socket.on('shutdownCancel', function () {
        const el = $('shutdown-banner');
        if (el) { el.classList.remove('on'); el.style.display = 'none'; }
        document.body.classList.remove('shutdown-on');
        clearInterval(shutdownBannerTimer);
    });
    socket.on('serverShutdown', function () { location.href = '/fix/fix.html'; });

    socket.on('errorMsg', function (msg) {
        if (msg && (msg.indexOf('登录状态已失效') >= 0 || String(msg).trim() === '请先登录')) {
            handleSessionExpired();
            return;
        }
        uiAlert('系统消息：' + msg);
    });

    socket.on('kicked', function (data) {
        uiAlert((data && data.reason) || '你已被房主移出房间', function () {
            sessionStorage.removeItem('wolf_room');
            currentRoomId = '';
            backToLobby();
        });
    });

    async function showRank() {
        $('lobby-view').style.display = 'none';
        $('rank-view').style.display = 'block';
        const res = await fetch('/api/leaderboard');
        const data = await res.json();
        const list = $('rank-list');
        list.innerHTML = '';
        if (data.length === 0) {
            list.innerHTML = '<li class="rank-empty"><span class="rank-empty-mark" aria-hidden="true">✦</span><b>榜单还没有名字</b><small>完成第一局，让这里记住你</small></li>';
        } else {
            data.forEach(function (row, i) {
                const li = ce('li');
                li.className = 'rank-item';
                li.innerHTML = '<span class="rank-no' + (i < 3 ? ' top' : '') + '">' + (i + 1) + '</span>'
                    + '<div class="rank-user"><img class="rank-avatar" src="'
                    + (row.avatar || AV_DEFAULT) + '" alt=""><span class="rank-name">'
                    + escHtml(row.nickname || row.username) + '</span></div>'
                    + '<div class="rank-score"><b>' + row.win_rate + '%</b><small>'
                    + row.wins + ' 胜 / ' + row.total_games + ' 场</small></div>';
                li.onclick = function () { openCard(row.username); };
                list.appendChild(li);
            });
        }
    }

    const SND = { on: true, bgm: null, tap: null, lastClick: 0, bgmFailed: false };
    const BGM_FILE = '/audio/bgm.mp3';
    const SFX_FILE = '/audio/click.mp3';

    function sfxClick() {
        if (!SND.on) return;
        const now = Date.now();
        if (now - SND.lastClick < 55) return;
        SND.lastClick = now;
        try {
            if (!SND.tap) {
                SND.tap = new Audio(SFX_FILE);
                SND.tap.preload = 'auto';
                SND.tap.volume = 0.42;
            }
            SND.tap.currentTime = 0;
            const pr = SND.tap.play();
            if (pr && pr.catch) pr.catch(function () { });
        } catch (e) { }
    }

    function bgmStart() {
        if (!SND.on || SND.bgmFailed) return;
        try {
            if (!SND.bgm) {
                SND.bgm = new Audio(BGM_FILE);
                SND.bgm.loop = true;
                SND.bgm.preload = 'auto';
                SND.bgm.volume = 0.58;
                SND.bgm.addEventListener('error', function () {
                    SND.bgmFailed = true;
                    const b = $('sound-btn');
                    if (b) b.title = '背景音乐文件读取失败：检查 audio/bgm.mp3';
                });
            }
            if (!SND.bgm.paused) {
                SND.bgmBlocked = false;
                const b = $('sound-btn');
                if (b && SND.on) b.title = '关闭声音';
            }
            if (SND.bgm.paused) {
                const pr = SND.bgm.play();
                if (pr && pr.catch) pr.catch(function () {
                    SND.bgmBlocked = true;
                    const b = $('sound-btn');
                    if (b) b.title = '点一下页面或按钮即可播放背景音乐';
                });
            }
        } catch (e) { }
    }

    function bgmStop() {
        try {
            if (SND.bgm && !SND.bgm.paused) SND.bgm.pause();
        } catch (e) { }
    }

    const SND_ICON_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M4 9v6h3.6L12 19V5L7.6 9H4z"/>'
        + '<path d="M15.6 9.2a4 4 0 0 1 0 5.6"/>'
        + '<path d="M18.3 6.8a7.4 7.4 0 0 1 0 10.4"/>'
        + '</svg>';
    const SND_ICON_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M4 9v6h3.6L12 19V5L7.6 9H4z"/>'
        + '<path d="M16 10l4 4"/>'
        + '<path d="M20 10l-4 4"/>'
        + '</svg>';

    function applySoundUI() {
        const b = $('sound-btn');
        if (!b) return;
        b.innerHTML = SND.on ? SND_ICON_ON : SND_ICON_OFF;
        b.className = 'sound-btn' + (SND.on ? ' on' : '');
        b.setAttribute('aria-label', SND.on ? '关闭声音' : '打开声音');
        b.title = SND.on ? '关闭声音' : '打开声音';
    }

    function toggleSound() {
        SND.on = !SND.on;
        try { localStorage.setItem('wolf_sound', SND.on ? '1' : '0'); } catch (e) { }
        applySoundUI();
        if (SND.on) {
            SND.bgmFailed = false;
            bgmStart();
            sfxClick();
        } else {
            bgmStop();
        }
    }

    function initSound() {
        try { SND.on = localStorage.getItem('wolf_sound') !== '0'; } catch (e) { SND.on = true; }
        applySoundUI();
        bgmStart();
        const unlock = function (e) {
            try {
                if (!SND.on) return;
                bgmStart();
                const target = e && e.target;
                if (target && target.closest && target.closest('button, .btn, .action-btn, a, input, select, textarea, [role="button"]')) {
                    sfxClick();
                }
            } catch (err) { console.warn('声音初始化失败', err); }
        };
        if (window.PointerEvent) {
            document.addEventListener('pointerdown', unlock, true);
        } else {
            document.addEventListener('touchstart', unlock, { capture: true, passive: true });
        }
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' || e.key === ' ') unlock(e);
        }, true);
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) bgmStop();
            else if (SND.on) bgmStart();
        });
    }

    window.onload = async function () {
        initSound();
        setInterval(renderPhaseBar, 500);
        restoreAdminEntry();

        if (currentUser && !userToken) {
            sessionStorage.removeItem('wolf_user');
            currentUser = '';
            currentNickname = '';
        }

        if (sessionStorage.getItem('wolf_relogin') === '1') {
            sessionStorage.removeItem('wolf_relogin');
            openAuth();
            showMsg('登录状态已失效，请重新登录', true);
        }

        const joinId = new URLSearchParams(location.search).get('join');
        if (joinId) {
            sessionStorage.setItem('wolf_room', joinId);
            currentRoomId = joinId;
        }

        const sLog = $('settle-log');
        if (sLog) sLog.onclick = function () {
            const a = ce('a');
            a.href = '/api/roomlog?room=' + encodeURIComponent(currentRoomId || '');
            a.download = 'wolf-' + (currentRoomId || 'log') + '.log';
            document.body.appendChild(a);
            a.click();
            a.remove();
        };
        const sHall = $('settle-hall');
        if (sHall) sHall.onclick = function () { $('settle-modal').style.display = 'none'; leaveRoomAfterGame(); };
        const sStay = $('settle-stay');
        if (sStay) sStay.onclick = function () { $('settle-modal').style.display = 'none'; };

        if (currentUser) {
            enterLobby();
            if (currentRoomId && socket.connected) {
                socket.emit('joinRoom', { roomId: currentRoomId, user: currentUser, nickname: currentNickname || currentUser });
            }
        }
    };


/* ── 2026.12.31 更新：统一入口、滑块、QQ邮箱、封禁与申诉、问题反馈、主持语音、后台分类 ── */
const SLIDERS = {
    lg: { bound: false, pct: 12, moved: false, startT: 0, dragMs: 0, id: '', track: [] },
    fg: { bound: false, pct: 12, moved: false, startT: 0, dragMs: 0, id: '', track: [] },
    rg: { bound: false, pct: 12, moved: false, startT: 0, dragMs: 0, id: '', track: [] }
};
let lgEmailChallenge = '';
let forgotState = { user: '', qq: '' };
let pfMailUseQq = false;
let forgotMailUseQq = false;
let bindMailUseQq = false;
let pendingReg = null;
function isQqDigits(s) { return /^[1-9]\d{4,11}$/.test(String(s || '').trim()); }
function mailContactValid(s) {
    const v = String(s || '').trim();
    return isQqDigits(v) || (v.length <= 64 && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(v));
}
function mailAddressOf(s) { const v = String(s || '').trim(); return isQqDigits(v) ? v + '@qq.com' : v; }
function mailShown(d) { return (d && (d.maskedMail || ((d.maskedQq || '') + '@qq.com'))) || ''; }
function applyMailMode(useQq, labelEl, inputEl, linkEl) {
    if (labelEl) labelEl.innerText = useQq ? 'QQ 号' : '邮箱';
    if (inputEl) {
        inputEl.value = '';
        inputEl.placeholder = useQq
            ? (inputEl.dataset.qqPlaceholder || '常用 QQ 号（5-12 位），验证码发到 QQ号@qq.com')
            : (inputEl.dataset.mailPlaceholder || '常用邮箱，如 name@example.com');
    }
    if (linkEl) linkEl.innerText = useQq ? '我似乎有邮箱，改用邮箱' : '我似乎没有邮箱';
}
function togglePfMailMode() {
    pfMailUseQq = !pfMailUseQq;
    applyMailMode(pfMailUseQq, $('pf-mail-label'), $('pf-qq'), $('pf-mail-toggle'));
}
function toggleForgotMailMode() {
    forgotMailUseQq = !forgotMailUseQq;
    applyMailMode(forgotMailUseQq, $('forgot-mail-label'), $('forgot-qq'), $('forgot-mail-toggle'));
}
let banUiState = { banned: false, banUntil: 0, banReason: '', offset: 0 };
let bugTargetRoom = '';
let __pfSkipLeft = 5, __pfAutoSkip = false;

function codeSentPopup(text) {
    if (!text) return;
    uiAlert(String(text));
}

function wSetMsg(id, text, isErr) {
    const el = $(id);
    if (!el) return;
    el.innerText = text || '';
    el.className = 'msg ' + (isErr ? 'err' : 'ok');
    el.style.display = text ? 'block' : 'none';
}

function deviceFingerprint() {
    try {
        if (window.__devFpCache) return window.__devFpCache;
        const c = document.createElement('canvas');
        c.width = 64; c.height = 16;
        const ctx = c.getContext('2d');
        if (ctx) { ctx.fillStyle = '#4a4d48'; ctx.font = '12px sans-serif'; ctx.fillText('wolf-fp', 4, 12); }
        const raw = [navigator.userAgent, navigator.language, (navigator.languages || []).join(','), navigator.platform,
            screen.width, screen.height, screen.colorDepth, window.devicePixelRatio, navigator.hardwareConcurrency || 0,
            Intl.DateTimeFormat().resolvedOptions().timeZone || '', c.toDataURL().slice(-120)].join('|');
        let h1 = 0x811c9dc5, h2 = 0x01000193;
        for (let i = 0; i < raw.length; i++) {
            const v = raw.charCodeAt(i);
            h1 = Math.imul(h1 ^ v, 16777619);
            h2 = Math.imul(h2 ^ v, 2246822519);
        }
        window.__devFpCache = (h1 >>> 0).toString(16) + (h2 >>> 0).toString(16) + raw.length.toString(16);
        return window.__devFpCache;
    } catch (e) { return 'fp-' + String(navigator.userAgent || '').length; }
}

async function loadSlider(prefix) {
    const st = SLIDERS[prefix];
    if (!st) return;
    try {
        const res = await fetch('/api/captcha/slider', { cache: 'no-store' });
        const d = await res.json();
        if (!d.ok) return;
        st.id = d.id; st.pct = 10; st.moved = false; st.dragMs = 0; st.track = [];
        const art = $(prefix + '-slider-art');
        if (art && d.bg) {
            let img = art.querySelector('img');
            if (!img) { img = document.createElement('img'); img.alt = ''; img.draggable = false; art.appendChild(img); }
            img.src = d.bg;
        }
        const pieceEl = $(prefix + '-slider-piece');
        if (pieceEl) {
            const svg = pieceEl.querySelector('svg');
            const path = pieceEl.querySelector('path');
            if (svg && d.pieceViewBox) svg.setAttribute('viewBox', d.pieceViewBox);
            if (path && d.piecePath) path.setAttribute('d', d.piecePath);
            /* 尺寸用服务端给的百分比，缺口与滑块来自同一组数字 */
            if (d.pieceBox) {
                st.halfPct = d.pieceBox.halfPct;
                pieceEl.style.width = d.pieceBox.widthPct + '%';
                pieceEl.style.height = d.pieceBox.heightPct + '%';
                pieceEl.style.top = d.pieceBox.topPct + '%';
            }
        }
        paintSlider(prefix);
        const state = $(prefix + '-slider-state');
        if (state) { state.innerText = '未完成验证'; state.classList.remove('ok'); }
        const tip = $(prefix + '-slider-tip');
        if (tip) tip.innerText = '按住滑块，拖到缺口位置';
    } catch (e) { }
}

function paintSlider(prefix) {
    const st = SLIDERS[prefix];
    const piece = $(prefix + '-slider-piece'), fill = $(prefix + '-slider-fill'), handle = $(prefix + '-slider-handle');
    if (piece) piece.style.left = 'calc(' + st.pct + '% - ' + (st.halfPct || 4.6667) + '%)';
    if (fill) fill.style.width = st.pct + '%';
    if (handle) handle.style.left = 'calc(' + st.pct + '% - 20px)';
}

function bindSlider(prefix) {
    const st = SLIDERS[prefix];
    if (!st || st.bound) return;
    st.bound = true;
    let dragging = false, trackRect = null;
    /* 轨迹点 [t(ms), x(pct)]：服务端用它判断这是不是一次真实拖动 */
    const pushPoint = function (t) {
        const last = st.track[st.track.length - 1];
        if (last && t < last[0]) return;
        if (last && last[0] === t && last[1] === st.pct) return;
        st.track.push([t, st.pct]);
        if (st.track.length > 150) {
            const keep = [st.track[0]];
            for (let i = 1; i < st.track.length - 1; i += 2) keep.push(st.track[i]);
            keep.push(st.track[st.track.length - 1]);
            st.track = keep;
        }
    };
    const move = function (clientX) {
        if (!trackRect || !trackRect.width) return;
        st.pct = Math.max(2, Math.min(98, Math.round((clientX - trackRect.left) / trackRect.width * 1000) / 10));
        st.moved = true;
        pushPoint(Math.max(0, Date.now() - st.startT));
        paintSlider(prefix);
        const tip = $(prefix + '-slider-tip');
        if (tip) tip.innerText = '松开即可';
    };
    const onMove = function (e) { if (dragging) move(e.clientX); };
    const onUp = function () {
        if (!dragging) return;
        dragging = false;
        st.dragMs = Math.max(200, Date.now() - st.startT);
        /* 补一个抬手指的点，使轨迹终点时刻与服务端看到的 dragMs 一致 */
        if (st.track.length) pushPoint(st.dragMs);
        const state = $(prefix + '-slider-state');
        if (state && st.moved) { state.innerText = '滑块已就位（提交时校验）'; state.classList.add('ok'); }
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
    };
    const onDown = function (e) {
        const track = $(prefix + '-slider-track');
        if (!track) return;
        e.preventDefault();
        trackRect = track.getBoundingClientRect();
        dragging = true;
        st.startT = Date.now();
        st.track = [];
        move(e.clientX);
        document.addEventListener('pointermove', onMove);
        document.addEventListener('pointerup', onUp);
    };
    ['slider-bar', 'slider-track'].forEach(function (suffix) {
        const el = $(prefix + '-' + suffix);
        if (el) el.addEventListener('pointerdown', onDown);
    });
}

function captchaPayload(prefix) {
    const st = SLIDERS[prefix];
    return { captchaId: st.id, captchaPct: st.pct, dragMs: st.dragMs || 0, captchaTrack: st.track || [] };
}

function resetEmailStep() {
    lgEmailChallenge = '';
    if ($('auth-email-step')) $('auth-email-step').style.display = 'none';
    if ($('auth-bind-step')) $('auth-bind-step').style.display = 'none';
    if ($('auth-main-fields')) $('auth-main-fields').style.display = 'block';
    if ($('login-email-code')) $('login-email-code').value = '';
}

async function openAuth() {
    if ($('auth-modal')) $('auth-modal').style.display = 'flex';
    toggleAuth('login');
    loadSlider('lg');
}

function toggleAuth(type) {
    const lf = $('login-form');
    if (lf) lf.style.display = 'block';
    if ($('auth-title')) $('auth-title').innerText = '登录 / 注册';
    if ($('auth-subtitle')) $('auth-subtitle').innerText = '账号已存在直接登录，不存在则自动创建';
    if ($('auth-kicker')) $('auth-kicker').innerText = '多人对局';
    pendingReg = null;
    resetEmailStep();
    if (SLIDERS.lg.moved) loadSlider('lg');
}
function register() { login(); }

function finishUiLogin(data, fallbackUser) {
    currentUser = data.username || fallbackUser;
    currentNickname = data.nickname || currentUser;
    sessionStorage.setItem('wolf_user', currentUser);
    sessionStorage.setItem('wolf_nick', currentNickname);
    sessionStorage.setItem('wolf_admin', data.isAdmin ? '1' : '0');
    if (data.token) { userToken = data.token; localStorage.setItem('wolf_token', userToken); }
    if (data.adminToken) { adminToken = data.adminToken; sessionStorage.setItem('wolf_admin_token', adminToken); }
    applyBanState(data);
    showAdminEntry(!!data.isAdmin);
    if ($('auth-modal')) $('auth-modal').style.display = 'none';
    enterLobby();
    showUpdateNotice();
    if (data.needBindQq) setTimeout(function () { showMsg('账号尚未绑定邮箱，可在账号设置里绑定，便于找回密码与异常登录验证', false); }, 400);
}

async function login() {
    if (lgEmailChallenge && $('auth-email-step') && $('auth-email-step').style.display !== 'none') return submitLoginEmailCode();
    const now = Date.now();
    if (window.__loginTapAt && now - window.__loginTapAt < 900) return;
    window.__loginTapAt = now;
    const u = $('l-user') ? $('l-user').value.trim() : '';
    const p = $('l-pwd') ? $('l-pwd').value : '';
    if (!u || !p) return showMsg('请填写账号和密码', true);
    if (!SLIDERS.lg.moved) return showMsg('请先拖动滑块完成验证', true);
    const btn = $('login-submit');
    if (btn) { btn.disabled = true; btn.innerText = '验证中…'; }
    try {
        const data = await postJson('/api/auth', Object.assign({ user: u, pwd: p, fp: deviceFingerprint() }, captchaPayload('lg')));
        if (!data || data.ok !== true) {
            if (data && data.msg) showMsg(data.msg, true); else showMsg('登录失败，请稍后重试', true);
            loadSlider('lg');
            return;
        }
        if (data.needRegMail) {
            pendingReg = data;
            showBindStep();
            return;
        }
        if (data.needEmailCode) {
            lgEmailChallenge = data.challenge;
            if ($('auth-main-fields')) $('auth-main-fields').style.display = 'none';
            if ($('auth-email-step')) $('auth-email-step').style.display = 'block';
            const tip = $('auth-code-tip');
            if (tip) tip.innerText = (data.reason || '登录环境有变化') + '，已向 ' + mailShown(data) + ' 发送 6 位验证码（30 分钟内有效）' + (data.devCode ? '。本机测试码：' + data.devCode : '');
            codeSentPopup('已向 ' + mailShown(data) + ' 发送 6 位验证码，30 分钟内有效，请查收邮件');
            wSetMsg('msg-box', '', false);
            if ($('login-email-code')) $('login-email-code').focus();
            return;
        }
        finishUiLogin(data, u);
    } catch (e) {
        showMsg('网络异常，请稍后重试', true);
        loadSlider('lg');
    } finally {
        if (btn) { btn.disabled = false; btn.innerText = '进入对局'; }
    }
}

async function submitLoginEmailCode() {
    const code = $('login-email-code') ? $('login-email-code').value.trim() : '';
    if (!/^\d{6}$/.test(code)) return showMsg('请输入 6 位数字验证码', true);
    const btn = $('login-code-submit');
    if (btn) btn.disabled = true;
    try {
        const data = await postJson('/api/auth/login-code', { challenge: lgEmailChallenge, code: code });
        if (!data || !data.ok) { showMsg((data && data.msg) || '验证失败', true); return; }
        finishUiLogin(data, currentUser);
    } catch (e) { showMsg('网络异常，请稍后重试', true); }
    finally { if (btn) btn.disabled = false; }
}
async function resendLoginEmailCode() {
    if (!lgEmailChallenge) return;
    const d = await postJson('/api/auth/resend-code', { challenge: lgEmailChallenge });
    const ok = !!(d && d.ok);
    const text = (d && d.msg) || (ok ? '已重新发送' : '发送失败');
    showMsg(text, !ok);
    if (d && d.devCode) $('login-email-code').value = d.devCode;
    if (ok) codeSentPopup(text);
}
function cancelEmailStep() { pendingReg = null; resetEmailStep(); loadSlider('lg'); }

function showBindStep() {
    if ($('auth-main-fields')) $('auth-main-fields').style.display = 'none';
    if ($('auth-email-step')) $('auth-email-step').style.display = 'none';
    if ($('auth-bind-step')) $('auth-bind-step').style.display = 'block';
    if ($('bind-mail')) $('bind-mail').value = '';
    bindMailUseQq = true;
    applyMailMode(true, null, $('bind-mail'), null);
    backBindStep1();
}

function backBindStep1() {
    if ($('auth-bind-step1')) $('auth-bind-step1').style.display = 'block';
    if ($('auth-bind-step2')) $('auth-bind-step2').style.display = 'none';
    if ($('bind-code')) $('bind-code').value = '';
    wSetMsg('msg-box', '', false);
    loadSlider('rg');
}

async function sendBindRegCode() {
    const mail = $('bind-mail') ? $('bind-mail').value.trim() : '';
    if (!mail) return showMsg('请填写常用 QQ 号', true);
    if (!isQqDigits(mail)) return showMsg('QQ 号需为 5-12 位数字', true);
    if (!SLIDERS.rg.moved) return showMsg('请先拖动滑块完成验证', true);
    const regToken = (pendingReg && pendingReg.regToken) || '';
    if (!regToken) { showMsg('注册已过期，请返回重新填写账号和密码', true); resetEmailStep(); return; }
    const btn = $('bind-send-btn');
    if (btn) btn.disabled = true;
    try {
        const d = await postJson('/api/qq/reg-send-code', Object.assign({ email: mail, regToken: regToken }, captchaPayload('rg')));
        if (!d || !d.ok) {
            showMsg((d && d.msg) || '验证码发送失败', true);
            loadSlider('rg');
            return;
        }
        if ($('bind-target')) $('bind-target').innerText = '验证码已发至 ' + mailAddressOf(mail) + '，30 分钟内有效，请查收邮件';
        if ($('auth-bind-step1')) $('auth-bind-step1').style.display = 'none';
        if ($('auth-bind-step2')) $('auth-bind-step2').style.display = 'block';
        showMsg(d.outbox ? '服务器未配置 SMTP，验证码已写入服务器 data/mail-outbox.log' + (d.devCode ? '（本机测试码：' + d.devCode + '）' : '') : '验证码已发送，请查收邮件', false);
        codeSentPopup(d.outbox ? '验证码已生成（服务器未配置 SMTP，已写入 data/mail-outbox.log' + (d.devCode ? '，本机测试码：' + d.devCode : '') + '）' : '验证码已发送到 ' + mailAddressOf(mail) + '，30 分钟内有效，请查收邮件');
        if ($('bind-code')) $('bind-code').focus();
    } catch (e) {
        showMsg('网络异常，请稍后重试', true);
        loadSlider('rg');
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function submitBindRegCode() {
    const code = $('bind-code') ? $('bind-code').value.trim() : '';
    if (!/^\d{6}$/.test(code)) return showMsg('请输入 6 位数字验证码', true);
    const mail = $('bind-mail') ? $('bind-mail').value.trim() : '';
    const regToken = (pendingReg && pendingReg.regToken) || '';
    if (!regToken) { showMsg('注册已过期，请返回重新填写账号和密码', true); resetEmailStep(); return; }
    const btn = $('bind-submit');
    if (btn) btn.disabled = true;
    try {
        const d = await postJson('/api/qq/reg-bind', { email: mail, code: code, regToken: regToken });
        if (!d || !d.ok) { showMsg((d && d.msg) || '注册失败', true); return; }
        const fallback = (pendingReg && pendingReg.username) || '';
        pendingReg = null;
        if ($('auth-bind-step')) $('auth-bind-step').style.display = 'none';
        finishUiLogin(d, fallback);
        uiAlert('注册成功，邮箱已绑定：' + (d.qq || mailAddressOf(mail)));
    } catch (e) { showMsg('网络异常，请稍后重试', true); }
    finally { if (btn) btn.disabled = false; }
}

function backToRegForm() {
    pendingReg = null;
    resetEmailStep();
    loadSlider('lg');
}

function openForgot() {
    if ($('auth-modal')) $('auth-modal').style.display = 'none';
    if ($('forgot-modal')) $('forgot-modal').style.display = 'flex';
    forgotState = { user: $('l-user') ? $('l-user').value.trim() : '', qq: '' };
    if ($('forgot-user')) $('forgot-user').value = forgotState.user;
    forgotMailUseQq = false;
    applyMailMode(false, $('forgot-mail-label'), $('forgot-qq'), $('forgot-mail-toggle'));
    forgotBack();
    wSetMsg('forgot-msg', '', false);
    loadSlider('fg');
}
function forgotBack() {
    if ($('forgot-step1')) $('forgot-step1').style.display = 'block';
    if ($('forgot-step2')) $('forgot-step2').style.display = 'none';
}
async function forgotNext() {
    const u = $('forgot-user') ? $('forgot-user').value.trim() : '';
    const qq = $('forgot-qq') ? $('forgot-qq').value.trim() : '';
    if (!u || !qq) return wSetMsg('forgot-msg', forgotMailUseQq ? '请填写账号和 QQ 号' : '请填写账号和邮箱', true);
    if (!mailContactValid(qq)) return wSetMsg('forgot-msg', forgotMailUseQq ? 'QQ 号需为 5-12 位数字' : '请填写正确的邮箱地址', true);
    if (!SLIDERS.fg.moved) return wSetMsg('forgot-msg', '请先拖动滑块完成验证', true);
    const mail = qq;
    const d = await postJson('/api/forgot/send-code', Object.assign({ user: u, email: mail }, captchaPayload('fg')));
    if (!d || !d.ok) { wSetMsg('forgot-msg', (d && d.msg) || '发送失败', true); loadSlider('fg'); return; }
    forgotState = { user: u, qq: mail };
    if ($('forgot-target')) $('forgot-target').innerText = '验证码已发至 ' + mailAddressOf(mail) + '（若账号已绑定其他邮箱会被拦截），30 分钟内有效，2 分钟内最多发一次';
    if ($('forgot-step1')) $('forgot-step1').style.display = 'none';
    if ($('forgot-step2')) $('forgot-step2').style.display = 'block';
    wSetMsg('forgot-msg', d.outbox ? '服务器未配置 SMTP，验证码已写入服务器 data/mail-outbox.log' + (d.devCode ? '（本机测试码：' + d.devCode + '）' : '') : '验证码已发送到邮箱，请查收邮件', false);
    codeSentPopup(d.outbox ? '验证码已生成（服务器未配置 SMTP，已写入 data/mail-outbox.log' + (d.devCode ? '，本机测试码：' + d.devCode : '') + '）' : '验证码已发送到 ' + mailAddressOf(mail) + '，30 分钟内有效，请查收邮件');
    loadSlider('fg');
}
async function forgotReset() {
    const code = $('forgot-code') ? $('forgot-code').value.trim() : '';
    const pwd = $('forgot-pwd') ? $('forgot-pwd').value : '';
    if (!/^\d{6}$/.test(code)) return wSetMsg('forgot-msg', '请填写邮件里的 6 位验证码', true);
    if (pwd.length < 6) return wSetMsg('forgot-msg', '新密码至少 6 位', true);
    const d = await postJson('/api/forgot/reset', { user: forgotState.user, email: forgotState.qq, code: code, newPwd: pwd });
    if (!d || !d.ok) return wSetMsg('forgot-msg', (d && d.msg) || '重置失败', true);
    wSetMsg('forgot-msg', '密码已重置，即将返回登录', false);
    const u = forgotState.user;
    setTimeout(function () { closeForgot(); openAuth(); if ($('l-user')) $('l-user').value = u; }, 900);
}

function refreshSkipUi() {
    const st = $('pf-skip-state'), btn = $('pf-skip-btn');
    if (st) st.innerText = '剩余 ' + __pfSkipLeft + ' 次，当前' + (__pfAutoSkip ? '已开启' : '已关闭');
    if (btn) btn.innerText = __pfAutoSkip ? '关闭自动跳过' : ('开启自动跳过（剩 ' + __pfSkipLeft + ' 次）');
}

function openProfile() {
    const av = $('pf-avatar');
    if (av) av.src = avatarPlaceholder(currentNickname || currentUser);
    if ($('pf-nick')) $('pf-nick').value = currentNickname || currentUser;
    if ($('pf-sign')) $('pf-sign').value = '';
    if ($('pf-old')) $('pf-old').value = '';
    if ($('pf-new')) $('pf-new').value = '';
    if ($('pf-qq')) $('pf-qq').value = '';
    if ($('pf-qq-code')) $('pf-qq-code').value = '';
    wSetMsg('pf-msg', '', false);
    getJson('/api/card?user=' + encodeURIComponent(currentUser)).then(function (d) {
        if (!d || !d.ok || !d.card) return;
        const c = d.card;
        if (av && c.avatar) av.src = c.avatar;
        if ($('pf-sign')) $('pf-sign').value = c.signature || '';
        pfMailUseQq = isQqDigits(c.qq || '');
        applyMailMode(pfMailUseQq, $('pf-mail-label'), $('pf-qq'), $('pf-mail-toggle'));
        if ($('pf-qq')) $('pf-qq').value = c.qq || '';
        if ($('pf-qq-state')) $('pf-qq-state').innerText = c.qq ? '已绑定 ' + (c.qqMasked || '') : '尚未绑定';
        __pfSkipLeft = c.loginSkipLeft === undefined ? 5 : c.loginSkipLeft;
        __pfAutoSkip = !!c.autoSkipLogin;
        refreshSkipUi();
        if ($('pf-stats')) $('pf-stats').innerHTML =
            '<span class="st">Lv.' + c.level + '</span><span class="st">' + escHtml(c.rank) + '</span>'
            + '<span class="st">' + coinIcon() + '<b>' + (c.gold || 0) + '</b></span>'
            + '<span class="st">' + (c.wins || 0) + ' 胜 / ' + (c.total || 0) + ' 场</span>'
            + '<span class="st">时长 ' + fmtPlayTime(c.playSeconds) + '</span>'
            + (c.title ? '<span class="st">' + escHtml(c.title) + '</span>' : '');
    }).catch(function () {});
    refreshProfileCards();
    $('profile-modal').style.display = 'flex';
}

async function sendBindCode() {
    const qq = $('pf-qq') ? $('pf-qq').value.trim() : '';
    if (!mailContactValid(qq)) return pfMsg(pfMailUseQq ? '请先填写 5-12 位 QQ 号' : '请先填写正确的邮箱地址', true);
    const d = await postJson('/api/qq/send-bind-code', { email: qq });
    const ok = !!(d && d.ok);
    pfMsg((d && d.msg || '发送失败') + (d && d.devCode ? '（本机测试码：' + d.devCode + '）' : ''), !ok);
    if (d && d.devCode && $('pf-qq-code')) $('pf-qq-code').value = d.devCode;
    if (ok) codeSentPopup((d.msg || '验证码已发送') + (d.devCode ? '（本机测试码：' + d.devCode + '）' : ''));
}

async function toggleSkipLogin() {
    const d = await postJson('/api/security/skip-pref', { enabled: !__pfAutoSkip });
    if (d && d.ok) { __pfAutoSkip = !!d.autoSkipLogin; if (d.loginSkipLeft !== undefined) __pfSkipLeft = d.loginSkipLeft; refreshSkipUi(); }
    pfMsg(d.msg || '操作完成', !d || !d.ok);
}

async function saveProfile() {
    const nick = $('pf-nick').value.trim(), sign = $('pf-sign').value.trim();
    const oldPwd = $('pf-old').value, newPwd = $('pf-new').value;
    const qq = $('pf-qq').value.trim(), qqCode = $('pf-qq-code').value.trim();
    if (!nick) return pfMsg('昵称不能为空', true);
    if (!oldPwd) return pfMsg('请输入当前密码（修改邮箱或密码时都需要验证）', true);
    if (qq && !mailContactValid(qq)) return pfMsg(pfMailUseQq ? 'QQ 号需为 5-12 位数字' : '请填写正确的邮箱地址', true);
    const data = await postJson('/api/profile', { user: currentUser, oldPwd: oldPwd, nickname: nick, newPwd: newPwd, signature: sign, email: qq, qqCode: qqCode });
    if (!data || !data.ok) return pfMsg((data && data.msg) || '保存失败', true);
    if (data.token) { userToken = data.token; localStorage.setItem('wolf_token', userToken); }
    currentNickname = data.nickname;
    sessionStorage.setItem('wolf_nick', currentNickname);
    if ($('cur-user')) $('cur-user').innerText = currentNickname;
    socket.emit('identify', { token: userToken, nickname: currentNickname });
    pfMsg('已保存' + (data.hasQq ? '，邮箱绑定已更新' : ''), false);
    if ($('pf-qq-state') && data.qq) $('pf-qq-state').innerText = '已绑定 ' + qq.slice(0, 2) + '****' + qq.slice(-2);
    setTimeout(closeProfile, 1100);
}

function effectiveBanLeft() {
    if (!banUiState.banned) return 0;
    if (!banUiState.banUntil) return -1;
    return Math.max(0, banUiState.banUntil - (Date.now() + (banUiState.offset || 0)));
}
function fmtDur(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
}
const BAN_BANNER_RESHOW_MS = 10000;
let banBannerHideTimer = null;
let banBannerHiddenUntil = 0;
function banBannerDismissed() { return banBannerHiddenUntil > Date.now(); }
function resetBanBannerDismiss() {
    banBannerHiddenUntil = 0;
    if (banBannerHideTimer) { clearTimeout(banBannerHideTimer); banBannerHideTimer = null; }
}
function dismissBanBanner() {
    if (!banUiState.banned) return;
    const box = $('ban-banner');
    if (!box || box.style.display === 'none') return;
    box.style.display = 'none';
    banBannerHiddenUntil = Date.now() + BAN_BANNER_RESHOW_MS;
    if (banBannerHideTimer) clearTimeout(banBannerHideTimer);
    banBannerHideTimer = setTimeout(function () {
        banBannerHideTimer = null;
        banBannerHiddenUntil = 0;
        renderBanBanner();
    }, BAN_BANNER_RESHOW_MS);
}
document.addEventListener('click', function (e) {
    if (!banUiState.banned || banBannerDismissed()) return;
    const t = e.target;
    if (t && t.closest && t.closest('#ban-banner')) return;
    dismissBanBanner();
}, true);

function applyBanState(d) {
    if (!d || typeof d.banned !== 'boolean') return;
    const wasBanned = banUiState.banned;
    if (!d.banned) resetBanBannerDismiss();
    else if (!wasBanned) resetBanBannerDismiss();
    banUiState = {
        banned: d.banned,
        banUntil: d.banUntil || 0,
        banReason: d.banReason || '',
        offset: d.serverNow ? (d.serverNow - Date.now()) : (banUiState.offset || 0)
    };
    renderBanBanner();
}
function renderBanBanner() {
    const box = $('ban-banner');
    if (!box) return;
    box.style.display = (banUiState.banned && !banBannerDismissed()) ? 'flex' : 'none';
    document.body.classList.toggle('account-banned', !!banUiState.banned);
    if (banUiState.banned) {
        const left = effectiveBanLeft();
        const sub = left < 0 ? '永久封禁' : fmtDur(left);
        if ($('ban-banner-sub')) $('ban-banner-sub').innerText = sub;
    }
    const cu = $('cur-user');
    if (cu) cu.classList.toggle('is-banned', !!banUiState.banned);
    ['l-user', 'l-pwd'].forEach(function (id) { const e = $(id); if (e) e.classList.toggle('is-banned', !!banUiState.banned); });
}
setInterval(function () {
    if (!banUiState.banned) return;
    renderBanBanner();
    if ($('appeal-modal') && $('appeal-modal').style.display === 'flex') renderAppealStatus();
    if (effectiveBanLeft() === 0) {
        getJson('/api/ban/my').then(d => { if (d && d.ok) applyBanState(d); }).catch(() => {});
    }
}, 1000);

socket.on('banState', function (d) { applyBanState(d); });
socket.on('roomUpdate', function (r) {
    if (currentRoomId) { try { sessionStorage.setItem('wolf_last_room', currentRoomId); } catch (e) { } }
});

const _wCreateRoom = createRoom;
createRoom = function () { if (banUiState.banned) return openAppealModal(); return _wCreateRoom.apply(this, arguments); };
const _wJoinRoom = joinRoom;
joinRoom = function () { if (banUiState.banned) return openAppealModal(); return _wJoinRoom.apply(this, arguments); };
const _wSendChat = sendChat;
sendChat = function () { if (banUiState.banned) return wSetMsg('msg-box', '账号已被封禁', true); return _wSendChat.apply(this, arguments); };

function appealTimeText(ts) {
    const n = Number(ts || 0);
    if (!n) return '';
    const d = new Date(n), p = v => (v < 10 ? '0' : '') + v;
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function updateAppealCount() {
    const t = $('appeal-reason'), c = $('appeal-count');
    if (t && c) c.innerText = t.value.length + ' / 300';
}
function renderAppealStatus() {
    const tag = $('appeal-status-tag'), text = $('appeal-status-text');
    if (!tag || !text) return;
    const left = effectiveBanLeft();
    if (left < 0) { tag.innerText = '[PERMANENT]'; text.innerText = '永久封禁'; }
    else { tag.innerText = '[BANNED]'; text.innerText = fmtDur(left); }
}
function renderAppealHistory(list) {
    const box = $('appeal-history');
    if (!box) return;
    const chips = { open: ['[OPEN]', 'wait'], approved: ['[APPROVED]', 'ok'], rejected: ['[REJECTED]', 'bad'] };
    if (!(list || []).length) { box.innerHTML = '<div class="adm-empty">还没有提交过申诉</div>'; return; }
    box.innerHTML = list.map(function (a) {
        const c = chips[a.status] || ['[UNKNOWN]', 'wait'];
        return '<div class="ap-row">'
            + '<div class="ap-row-head"><span class="ap-chip ' + c[1] + '">' + c[0] + '</span>'
            + '<span class="ap-row-id">#' + escHtml(String(a.id)) + '</span>'
            + '<span class="ap-row-time">' + escHtml(appealTimeText(a.created_at)) + '</span></div>'
            + '<p class="ap-row-reason">' + escHtml(a.reason || '') + '</p>'
            + (a.reply ? '<div class="ap-row-reply"><b>管理员回复</b>　' + escHtml(a.reply) + '</div>' : '')
            + '</div>';
    }).join('');
}
function openAppealModal() {
    if ($('appeal-modal')) $('appeal-modal').style.display = 'flex';
    wSetMsg('appeal-msg', '', false);
    updateAppealCount();
    renderAppealStatus();
    getJson('/api/ban/my').then(function (d) {
        if (!d || !d.ok) return;
        applyBanState(d);
        renderAppealStatus();
        renderAppealHistory(d.appeals || []);
    }).catch(() => {});
}
function closeAppealModal() { if ($('appeal-modal')) $('appeal-modal').style.display = 'none'; }
async function submitAppeal() {
    const t = $('appeal-reason') ? $('appeal-reason').value.trim() : '';
    const d = await postJson('/api/ban/appeal', { reason: t });
    wSetMsg('appeal-msg', d.msg || (d.ok ? '已提交' : '提交失败'), !d.ok);
    if (d.ok) { if ($('appeal-reason')) $('appeal-reason').value = ''; updateAppealCount(); openAppealModal(); }
}

function openBugModal(rid) {
    bugTargetRoom = String(rid || currentRoomId || '').trim();
    let last = '';
    try { last = sessionStorage.getItem('wolf_last_room') || ''; } catch (e) { }
    const showRoom = bugTargetRoom || last;
    if ($('bug-room-tip')) $('bug-room-tip').innerText = showRoom ? ('房间 ' + showRoom + '，提交时会自动上传该局日志到服务器 buglog/') : '未指定房间号，将只提交问题描述与服务器现有日志';
    if ($('bug-modal')) $('bug-modal').style.display = 'flex';
    wSetMsg('bug-msg', '', false);
}
function closeBugModal() { if ($('bug-modal')) $('bug-modal').style.display = 'none'; }
async function submitBugReport() {
    const text = $('bug-desc') ? $('bug-desc').value.trim() : '';
    const d = await postJson('/api/bug/report', { roomId: bugTargetRoom || currentRoomId || '', description: text });
    wSetMsg('bug-msg', d.msg || (d.ok ? '已提交' : '提交失败'), !d.ok);
    if (d.ok) { if ($('bug-desc')) $('bug-desc').value = ''; setTimeout(closeBugModal, 1400); }
}

/* 管理后台分类与专属面板 */
let admLastAcc = [];
function admSwitchCat(cat) {
    const cats = ['overview', 'moderation', 'accounts', 'content', 'system'];
    if (cats.indexOf(cat) < 0) cat = 'overview';
    document.querySelectorAll('.adm-cat').forEach(b => {
        const on = b.getAttribute('data-cat') === cat;
        b.classList.toggle('on', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    cats.forEach(c => { const p = $('acat-' + c); if (p) p.classList.toggle('active', c === cat); });
    try { sessionStorage.setItem('wolf_adm_cat', cat); } catch (e) { }
    if (cat === 'system') { loadMailConfig(); loadGameLogsList(); }
}
async function admGet(path) {
    const sep = path.indexOf('?') >= 0 ? '&' : '?';
    const r = await fetch(path + sep + 't=' + encodeURIComponent(adminToken), { headers: { 'x-admin-token': adminToken } });
    return r.json();
}
async function openAdminPanel() {
    if (!adminToken) return admToast('管理状态已失效，请退出后重新登录');
    hideMainViews('admin-view');
    $('admin-view').style.display = 'block';
    loadAdminOverview();
    admLoadNotice();
    loadAdminCards();
    admUpdateRender({ status: 'idle', currentVersion: VERSION });
    let cat = 'overview';
    try { cat = sessionStorage.getItem('wolf_adm_cat') || 'overview'; } catch (e) { }
    admSwitchCat(cat);
    if (window.innerWidth <= 640) {
        document.querySelectorAll('details.adm-fold-auto').forEach(function (d) { d.open = false; });
    }
    if (admPollTimer) clearInterval(admPollTimer);
    admPollTimer = setInterval(function () { const v = $('admin-view'); if (v && v.style.display !== 'none') loadAdminOverview(true); }, 4000);
}
const _origLoadAdminOverview = loadAdminOverview;
loadAdminOverview = async function (silent) {
    await _origLoadAdminOverview(silent);
    renderModerationExtras();
};

function banLeftText(a) {
    if (!a.banned) return '';
    if (!a.banUntil) return '永久封禁，可解封';
    const left = Math.max(0, (a.banUntil || 0) - Date.now());
    return '剩余 ' + fmtDur(left);
}
function renderAdminAccountsFiltered() {
    const q = ($('adm-acc-search') ? $('adm-acc-search').value.trim().toLowerCase() : '');
    const list = admLastAcc.filter(a => !q || String(a.username).toLowerCase().includes(q) || String(a.nickname || '').toLowerCase().includes(q));
    drawAdminAccounts(list);
}
function renderAdminAccounts(list) {
    admLastAcc = list || [];
    admLockUi();
    if (document.activeElement && $('adm-accounts') && $('adm-accounts').contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
    renderAdminAccountsFiltered();
}
function drawAdminAccounts(list) {
    const box = $('adm-accounts');
    if (!box) return;
    if (!list.length) { box.innerHTML = '<div class="adm-empty">没有匹配的账号</div>'; return; }
    box.innerHTML = '';
    list.forEach(function (a) {
        const row = ce('div');
        row.className = 'adm-acc' + (a.banned ? ' is-banned-row' : '');
        const head = ce('div');
        head.className = 'adm-acc-head';
        head.innerHTML = '<span class="adm-acc-name' + (a.banned ? ' banned-red' : '') + '">' + admEsc(a.nickname) + '</span>'
            + '<span class="adm-tag">' + admEsc(a.username) + '</span>'
            + (a.isAdmin ? '<span class="adm-tag">管理员</span>' : '')
            + (a.banned ? '<span class="adm-tag bad">已封禁</span><span class="adm-ban-left">' + admEsc(banLeftText(a)) + '</span>' : '')
            + '<span class="adm-acc-stat">Lv.' + a.level + '  ' + admEsc(a.rank) + '  ' + (a.wins || 0) + '/' + (a.total || 0) + ' 场  金币 ' + (a.gold || 0) + (a.title ? '  称号 ' + admEsc(a.title) : '') + '</span>';
        row.appendChild(head);
        const ops = ce('div');
        ops.className = 'adm-ops';
        const editBtn = ce('button'); editBtn.className = 'adm-btn'; editBtn.innerText = '资料与 QQ';
        const edit = ce('div'); edit.className = 'adm-edit'; edit.style.display = 'none';
        editBtn.onclick = function () { const open = edit.style.display !== 'block'; edit.style.display = open ? 'block' : 'none'; editBtn.innerText = open ? '收起' : '资料与 QQ'; };
        ops.appendChild(editBtn);
        if (!a.banned) {
            const sel = ce('select'); sel.className = 'adm-ban-sel';
            sel.innerHTML = '<option value="10">封禁10分钟</option><option value="60">封禁1小时</option><option value="1440">封禁24小时</option><option value="0">永久封禁</option>';
            ops.appendChild(sel);
            const bBtn = ce('button'); bBtn.className = 'adm-btn danger'; bBtn.innerText = '封禁';
            bBtn.disabled = !!a.isAdmin;
            bBtn.onclick = function () {
                const mins = Number(sel.value) || 0;
                uiConfirm(mins ? ('封禁 ' + a.username + ' 共 ' + mins + ' 分钟？封禁期间对方仍可登录查看倒计时与申诉，但不能聊天和开局。') : ('永久封禁 ' + a.username + '？永久封禁后对方仍可申诉，管理员可随时解封。'), function () {
                    admDbAction('ban', a.id, { durationMin: mins, reason: '管理员操作封禁' });
                });
            };
            ops.appendChild(bBtn);
        } else {
            const ub = ce('button'); ub.className = 'adm-btn'; ub.innerText = '解除封禁';
            ub.onclick = function () { admDbAction('unban', a.id); };
            ops.appendChild(ub);
        }
        const delBtn = ce('button'); delBtn.className = 'adm-btn danger'; delBtn.innerText = '删除';
        delBtn.disabled = !!a.isAdmin;
        delBtn.onclick = function () { uiConfirm('确定删除账号 ' + a.username + '？不可恢复', function () { admDbAction('delete', a.id); }); };
        ops.appendChild(delBtn);
        row.appendChild(ops);

        edit.innerHTML = '<div class="adm-edit-2"><div><div class="adm-edit-label">昵称</div><input type="text" class="e-nick" maxlength="12" value="' + admEsc(a.nickname).replace(/"/g, '&quot;') + '"></div>'
            + '<div><div class="adm-edit-label">金币</div><input type="number" class="e-gold" value="' + (a.gold || 0) + '"></div></div>'
            + '<div class="adm-edit-label">个性签名</div><input type="text" class="e-sign" maxlength="60" value="' + admEsc(a.signature || '').replace(/"/g, '&quot;') + '">'
            + '<div class="adm-edit-label">绑定邮箱（用于邮箱验证码找回与二次验证）</div>';
        const qqRow = ce('div'); qqRow.className = 'adm-inline';
        const qqIn = ce('input'); qqIn.type = 'text'; qqIn.value = a.qq || ''; qqIn.placeholder = '邮箱或 QQ号，留空可清空';
        const qqBtn = ce('button'); qqBtn.className = 'adm-btn'; qqBtn.innerText = '保存QQ';
        qqBtn.onclick = function () { admDbAction('setqq', a.id, { email: qqIn.value.trim() }); };
        qqRow.appendChild(qqIn); qqRow.appendChild(qqBtn); edit.appendChild(qqRow);
        edit.appendChild(admLabel('修改密码（需解锁数据库）'));
        const pRow = ce('div'); pRow.className = 'adm-inline';
        const pIn = ce('input'); pIn.type = 'text'; pIn.placeholder = '新密码（6-64位）';
        const pBtn = ce('button'); pBtn.className = 'adm-btn'; pBtn.innerText = '改密';
        pBtn.onclick = function () { if (pIn.value.length < 6) return admToast('新密码至少 6 位'); admDbAction('password', a.id, { password: pIn.value }); };
        pRow.appendChild(pIn); pRow.appendChild(pBtn); edit.appendChild(pRow);
        const sv = ce('button'); sv.className = 'adm-btn'; sv.innerText = '保存资料';
        sv.onclick = function () { admDbAction('save', a.id, { nickname: edit.querySelector('.e-nick').value.trim(), gold: edit.querySelector('.e-gold').value, signature: edit.querySelector('.e-sign').value }); };
        edit.appendChild(sv);
        row.appendChild(edit);
        box.appendChild(row);
    });
}

function renderModerationExtras() {
    if (!admOverview) return;
    const appeals = admOverview.appeals || [], bugs = admOverview.bugs || [];
    const apBox = $('adm-appeals'), bgBox = $('adm-bugs');
    if ($('adm-appeal-count')) $('adm-appeal-count').innerText = '[' + appeals.length + ']';
    if ($('adm-bug-count')) $('adm-bug-count').innerText = '[' + bugs.length + ']';
    const total = appeals.length + bugs.length + (admOverview.reports || []).length;
    const badge = $('adm-mod-badge');
    if (badge) { badge.style.display = total ? 'inline-block' : 'none'; badge.innerText = total; }
    if (apBox) apBox.innerHTML = appeals.length ? appeals.map(a => '<div class="mod-item"><div class="mod-head"><b>#' + a.id + ' ' + admEsc(a.username) + '</b><span>' + new Date(a.created_at).toLocaleString() + '</span></div><p>' + admEsc(a.reason || '') + '</p><div class="adm-ops"><button class="adm-btn" data-act="admDbAct" data-arg="appeal_ok" data-id="' + a.id + '">通过并解封</button><button class="adm-btn" data-act="admDbAct" data-arg="appeal_no" data-id="' + a.id + '">驳回申诉</button></div></div>').join('') : '<div class="adm-empty">暂无待处理申诉</div>';
    if (bgBox) bgBox.innerHTML = bugs.length ? bugs.map(b => '<div class="mod-item bug"><div class="mod-head"><b>#' + b.id + ' ' + admEsc(b.username) + ' 房间 ' + admEsc(b.room_id || '-') + '</b><span>' + new Date(b.created_at).toLocaleString() + '</span></div><p>' + admEsc(b.description || '') + '</p><div class="adm-dim small">日志：buglog/' + admEsc(b.log_name || '') + '</div><div class="adm-ops"><button class="adm-btn" data-act="viewBugLog" data-id="' + b.id + '">查看附带日志</button><button class="adm-btn ok-btn" data-act="admBugOk" data-id="' + b.id + '" data-user="' + admEsc(b.username) + '">查实并发称号</button><button class="adm-btn" data-act="admDbAct" data-arg="bug_no" data-id="' + b.id + '">关闭</button></div></div>').join('') : '<div class="adm-empty">暂无未处理的问题反馈</div>';
}
async function viewBugLog(id, btn) {
    const d = await admGet('/api/admin/buglog?id=' + id);
    let pre = btn.parentNode.parentNode.querySelector('.adm-bug-pre');
    if (!pre) { pre = ce('pre'); pre.className = 'adm-bug-pre'; btn.parentNode.parentNode.appendChild(pre); }
    pre.style.display = pre.style.display === 'block' ? 'none' : 'block';
    pre.textContent = d.text || d.msg || '(无内容)';
}
async function saveMailConfig() {
    const body = {
        domain: $('mc-domain').value.trim(),
        from_local: $('mc-from-local').value.trim() || 'admin',
        smtp_from_name: $('mc-from-name').value.trim() || '狼人杀',
        smtp_host: $('mc-host').value.trim(),
        smtp_port: Number($('mc-port').value) || 465,
        smtp_user: $('mc-user').value.trim(),
        smtp_secure: $('mc-secure') ? $('mc-secure').value : 'true'
    };
    if ($('mc-pass').value.trim()) body.smtp_pass = $('mc-pass').value.trim();
    if ($('mc-api-key') && $('mc-api-key').value.trim()) body.api_key = $('mc-api-key').value.trim();
    const d = await admApi('/api/admin/mail', body);
    admToast(d.msg || '已保存');
    loadMailConfig();
}
async function loadMailConfig() {
    try {
        const d = await admGet('/api/admin/mail');
        if (!d.ok) return;
        if ($('mc-domain')) $('mc-domain').value = d.domain || (d.config && d.config.domain) || '';
        if ($('mc-from-local')) $('mc-from-local').value = (d.config && d.config.from_local) || 'admin';
        if ($('mc-from-name')) $('mc-from-name').value = (d.config && d.config.smtp_from_name) || '狼人杀';
        if ($('mc-host')) $('mc-host').value = (d.config && d.config.smtp_host) || '';
        if ($('mc-port')) $('mc-port').value = (d.config && d.config.smtp_port) || 465;
        if ($('mc-secure') && d.config) $('mc-secure').value = d.config.smtp_secure ? 'true' : 'false';
        if ($('mc-api-key')) $('mc-api-key').placeholder = d.config && d.config.hasApiKey ? 'Resend API Key 已保存（留空则不修改）' : '推荐：Resend API Key（re_xxx，填后走 443 接口）';
        if ($('mc-user')) $('mc-user').value = (d.config && d.config.smtp_user) || '';
        if ($('mc-pass')) $('mc-pass').value = '';
        if ($('mc-state')) $('mc-state').innerText = d.configured ? '已配置域名' : '待填写域名';
        if ($('mc-usage')) $('mc-usage').innerText = d.domain ? ('当前发件地址：' + d.from + '；投递方式：' + (d.config.mode === 'api' ? '443 HTTPS API（推荐）' : d.config.mode === 'relay' ? 'SMTP 中继（' + d.config.smtp_host + '）' : '25 端口 MX 直发（Termux 手机流量慎用）')) : '请先填入域名保存，或直接编辑 data/domian.txt。';
    } catch (e) { }
}
async function loadGameLogsList() {
    try {
        const d = await admGet('/api/admin/gamelogs');
        const sel = $('adm-game-file');
        if (!d.ok || !sel) return;
        sel.innerHTML = '<option value="">选择房间日志文件（log/）</option>' + (d.files || []).map(f => '<option value="' + admEsc(f.name) + '">' + admEsc(f.name) + '</option>').join('');
    } catch (e) { }
}
async function readSelectedGameLog() {
    const sel = $('adm-game-file');
    const box = $('adm-game-log-box');
    if (!sel || !sel.value || !box) return;
    box.textContent = '读取中…';
    const d = await admGet('/api/admin/gamelogs?file=' + encodeURIComponent(sel.value));
    box.textContent = d.text || d.msg || '(空日志)';
}

const _oldWindowOnload = window.onload;
window.onload = async function () {
    document.querySelectorAll('[data-dn]').forEach(function (el) { el.style.display = 'none'; el.removeAttribute('data-dn'); });
    bindSlider('lg'); bindSlider('fg'); bindSlider('rg');
    const _apReason = $('appeal-reason');
    if (_apReason) { _apReason.addEventListener('input', updateAppealCount); updateAppealCount(); }
    loadSlider('lg');
    await _oldWindowOnload();
    const _sLog = $('settle-log');
    if (_sLog) { _sLog.onclick = function () { openGameLog(); }; _sLog.innerText = '查看对局日志'; }
    if (userToken) getJson('/api/ban/my').then(d => { if (d && d.ok) applyBanState(d); }).catch(() => {});
};

/* ── 全局动作分派（取代内联 onclick/onkeydown，CSP 无需 unsafe-inline） ── */
const UI_ACT_NAMES = new Set([
    'addFriendByName', 'admBackup', 'admCardUpload', 'admDbAuth',
    'admLoadDb', 'admLoadLogs', 'admSaveDs', 'admSaveNotice', 'backBindStep1', 'backToLobby',
    'backToRegForm', 'cancelEmailStep', 'cardFriendAction', 'cardInvite', 'closeAdminPanel', 'closeAppealModal',
    'closeAuth', 'closeBugModal', 'closeCard', 'closeCardPreview', 'closeForgot', 'closeGameLog',
    'closePm', 'closeProfile', 'closeReport', 'closeRoleReveal', 'closeUpdateNotice', 'copyRoomCode',
    'createRoom', 'endDiscussion', 'endGame', 'fillBots', 'forgotBack', 'forgotNext',
    'forgotReset', 'joinRoom', 'leaveRoom', 'loadAdminOverview', 'loadGameLogsList', 'login',
    'logout', 'nudgeReady', 'openAdminPanel', 'openAppealModal', 'openAuth', 'openCardShop',
    'openForgot', 'openProfile', 'openQQ', 'openReport', 'quickJoin', 'readSelectedGameLog',
    'renderAdminAccountsFiltered', 'resendLoginEmailCode', 'resetNamecard', 'saveMailConfig', 'saveProfile', 'sendBindCode',
    'sendBindRegCode', 'sendChat', 'sendPm', 'showFriends', 'showRank', 'showSeason',
    'showShop', 'showUpdateNotice', 'startGame', 'submitAppeal', 'submitBindRegCode', 'submitBugReport',
    'submitLoginEmailCode', 'submitReport', 'toggleDeepSeek', 'toggleForgotMailMode', 'toggleMic', 'togglePfMailMode',
    'toggleReady', 'toggleRoomMore', 'toggleSkipLogin', 'toggleSound'
]);

const UI_ACTS = {
    setAction: (el) => setAction(el.dataset.arg, el),
    admSwitchCat: (el) => admSwitchCat(el.dataset.arg),
    setRoomTab: (el) => setRoomTab(el.dataset.arg),
    setShopKind: (el) => setShopKind(el.dataset.arg),
    loadSlider: (el) => loadSlider(el.dataset.arg),
    uiDialogClose: (el) => uiDialogClose(el.dataset.arg === 'true'),
    stepMaxPlayers: (el) => stepMaxPlayers(Number(el.dataset.arg)),
    panelHide: (el) => { const p = $(el.dataset.arg); if (p) p.style.display = 'none'; },
    openStatusPage: () => {
        const w = window.open('', '_blank');
        postJson('/api/admin/status-ticket', {}).then(function (d) {
            if (d && d.ok && d.ticket) {
                const url = '/status/?k=' + encodeURIComponent(d.ticket);
                if (w) w.location.href = url; else window.location.href = url;
                return;
            }
            if (w) w.close();
            uiAlert((d && d.msg) || '状态页打开失败，请重新登录', null);
        }).catch(function () {
            if (w) w.close();
            uiAlert('状态页打开失败，请检查网络后重试', null);
        });
    },
    openPmFromCard: () => openPm(cardTarget, $('card-nick').innerText),
    bugReportAuto: () => openBugModal(currentRoomId || sessionStorage.getItem('wolf_last_room') || ''),
    bugReportHere: () => openBugModal(currentRoomId),
    roomMoreBugReport: () => { uiCall('closeRoomMore'); openBugModal(currentRoomId); },
    roomMoreGameLog: () => { uiCall('closeRoomMore'); openGameLog(); },
    admCardPickFile: (el) => admCardPickFile(el.files[0]),
    backdropClose: (el, e) => { if (e.target === el) uiDispatch(el.dataset.arg, el, e); },
    loadPm: (el) => loadPm(el.dataset.arg === '1'),
    admAction: (el) => admAction(el.dataset.arg, Number(el.dataset.id)),
    admDbAct: (el) => admDbAction(el.dataset.arg, Number(el.dataset.id)),
    viewBugLog: (el) => viewBugLog(Number(el.dataset.id), el),
    admBugOk: (el) => uiConfirm('确认问题属实并给 ' + (el.dataset.user || '') + ' 发放称号「细心的猎人」？',
        function () { admDbAction('bug_ok', Number(el.dataset.id)); })
};

function uiCall(name, el, e) {
    const fn = window[name];
    if (typeof fn === 'function') fn.call(el, e);
}

function uiDispatch(name, el, e) {
    if (!name) return;
    if (Object.prototype.hasOwnProperty.call(UI_ACTS, name)) { UI_ACTS[name](el, e); return; }
    if (!UI_ACT_NAMES.has(name)) return;
    uiCall(name, el, e);
}

document.addEventListener('click', function (e) {
    const el = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (el) uiDispatch(el.dataset.act, el, e);
});

document.addEventListener('input', function (e) {
    const el = e.target && e.target.closest ? e.target.closest('[data-input]') : null;
    if (el) uiDispatch(el.dataset.input, el, e);
});

document.addEventListener('change', function (e) {
    const el = e.target && e.target.closest ? e.target.closest('[data-change]') : null;
    if (el) uiDispatch(el.dataset.change, el, e);
});

document.addEventListener('keydown', function (e) {
    const el = e.target && e.target.closest ? e.target.closest('[data-key]') : null;
    if (!el) return;
    const name = el.dataset.key;
    if (e.key !== 'Enter' && !(e.key === ' ' && name === 'copyRoomCode')) return;
    e.preventDefault();
    uiDispatch(name, el, e);
});

document.addEventListener('submit', function (e) {
    const f = e.target && e.target.closest ? e.target.closest('form[data-submit="off"]') : null;
    if (f) e.preventDefault();
});
