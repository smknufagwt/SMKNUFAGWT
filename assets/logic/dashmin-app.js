/* dashmin-app.js — admin dashboard: approve/reject akses room kelas & kelola member.
   Auth: Firebase Google Sign-In yang sama dengan /chat, digate oleh profiles/{uid}.is_admin di Firestore. */
(function () {
    'use strict';

    const ROOM_LABELS = {
        'pemasaran-1': 'Pemasaran 1', 'otomotif-1': 'Otomotif 1',
        'pemasaran-2': 'Pemasaran 2', 'otomotif-2': 'Otomotif 2',
        'pemasaran-3': 'Pemasaran 3', 'otomotif-3': 'Otomotif 3',
    };
    const ADMIN_EMAILS = ['smknufagwt@gmail.com'];

    let db = null;
    let adminUid = null;
    let pendingUnsub = null;
    let allMembers = [];
    let memberSearchQuery = '';
    let pendingItems = [];
    let adminItems = [];

    const el = {};

    function cacheEls() {
        ['gate', 'gate-text', 'gate-btn', 'dashboard', 'nav-user', 'logout-btn',
         'pending-list', 'members-list', 'pending-title', 'members-title',
         'stat-pending', 'stat-members', 'stat-admins', 'admins-list', 'admins-title',
         'add-admin-form', 'add-admin-email', 'add-admin-btn',
         'member-search', 'member-search-clear',
         'chat-title', 'chat-sources', 'chat-search', 'chat-search-clear', 'chat-info', 'chat-refresh',
         'chat-delall', 'chat-list', 'chat-more', 'modal', 'modal-title', 'modal-body', 'modal-input',
         'modal-progress', 'modal-cancel', 'modal-confirm',
         'edit-modal', 'edit-title', 'edit-body', 'edit-input', 'edit-count', 'edit-status',
         'edit-cancel', 'edit-save',
         'hist-btn', 'hist-count', 'hist-modal', 'hist-info', 'hist-search', 'hist-search-clear',
         'hist-list', 'hist-refresh', 'hist-close', 'hist-done',
         'detail-panel', 'detail-icon', 'detail-title', 'detail-info', 'detail-search', 'detail-search-clear',
         'detail-list', 'detail-close',
         'confirm-modal', 'confirm-title', 'confirm-body', 'confirm-target', 'confirm-input',
         'confirm-ok', 'confirm-cancel'].forEach((id) => {
            el[id] = document.getElementById('dashmin-' + id);
        });
    }

    const SVG_NS = 'http://www.w3.org/2000/svg';

    function icon(name) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('class', 'dm-ico');
        svg.setAttribute('aria-hidden', 'true');
        const use = document.createElementNS(SVG_NS, 'use');
        use.setAttribute('href', '#i-' + name);
        svg.appendChild(use);
        return svg;
    }

    function loaderNode(text, sub) {
        const d = document.createElement('div');
        d.className = 'cyber-loader';
        d.setAttribute('role', 'status');
        d.setAttribute('aria-live', 'polite');
        d.innerHTML = '<span class="cl-core" aria-hidden="true"><i></i><i></i><i></i></span>'
            + '<span class="cl-text">' + text + '<span class="cl-dots">...</span></span>'
            + '<span class="cl-bar" aria-hidden="true"></span>'
            + '<span class="cl-sub">' + (sub || '// SINKRONISASI FIRESTORE') + '</span>';
        return d;
    }

    function emptyNode(text, iconName) {
        const p = document.createElement('p');
        p.className = 'dashmin-empty';
        if (iconName) p.appendChild(icon(iconName));
        p.appendChild(document.createTextNode(text));
        return p;
    }

    const IP_RE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]*:[0-9a-f:.]+)$/i;
    const EMAIL_RE = /^[^\s@]+@[^\s@]+$/;

    // Badge bulat: voice note = "VN", IP = "IP", email = inisial dari nama email, selain itu inisial nama
    function initials(label, kind) {
        if (kind === 'voice') return 'VN';
        const s = String(label == null ? '' : label).trim();
        if (IP_RE.test(s)) return 'IP';
        const isMail = EMAIL_RE.test(s);
        const base = isMail ? s.split('@')[0].replace(/\d+/g, ' ') : s;
        const parts = base.split(/[\s._+\-]+/).filter(Boolean).slice(0, 2);
        return parts.map((p) => p[0]).join('').toUpperCase() || s.charAt(0).toUpperCase() || '?';
    }

    function avatarEl(label, kind) {
        const av = document.createElement('div');
        av.className = 'dashmin-avatar';
        av.textContent = initials(label, kind);
        return av;
    }

    function showToast(msg) {
        let toast = document.getElementById('dashmin-toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'dashmin-toast';
            toast.className = 'dashmin-toast';
            document.body.appendChild(toast);
        }
        toast.textContent = msg;
        toast.classList.add('is-visible');
        clearTimeout(toast._hideTimer);
        toast._hideTimer = setTimeout(() => toast.classList.remove('is-visible'), 5000);
    }

    // Tombol aksi berbahaya: klik 1 = minta konfirmasi, klik 2 (dalam 4 detik) = eksekusi
    function twoStep(btn, action) {
        const idle = btn.textContent;
        let timer = 0;
        const disarm = () => {
            clearTimeout(timer);
            timer = 0;
            btn.classList.remove('is-armed');
            btn.textContent = idle;
        };
        btn.addEventListener('click', () => {
            if (!timer) {
                btn.classList.add('is-armed');
                btn.textContent = 'Yakin? Klik lagi';
                timer = setTimeout(disarm, 4000);
                return;
            }
            disarm();
            action();
        });
        btn.addEventListener('blur', () => { if (timer) disarm(); });
    }

    // Konfirmasi dengan mengetik ulang email target; resolve true hanya bila cocok persis
    let confirmResolve = null;
    let confirmTarget = '';

    function confirmMatches() {
        return el['confirm-input'].value.trim().toLowerCase() === confirmTarget;
    }

    function typedConfirm(opts) {
        return new Promise((resolve) => {
            if (confirmResolve) confirmResolve(false);
            confirmResolve = resolve;
            confirmTarget = String(opts.target).trim().toLowerCase();
            el['confirm-title'].textContent = opts.title;
            el['confirm-body'].textContent = opts.body;
            el['confirm-target'].textContent = opts.target;
            el['confirm-ok'].textContent = opts.okLabel;
            el['confirm-input'].value = '';
            el['confirm-ok'].disabled = true;
            el['confirm-modal'].hidden = false;
            el['confirm-input'].focus({ preventScroll: true });
        });
    }

    function closeConfirm(result) {
        el['confirm-modal'].hidden = true;
        const done = confirmResolve;
        confirmResolve = null;
        if (done) done(result);
    }

    function bindConfirm() {
        el['confirm-input'].addEventListener('input', () => { el['confirm-ok'].disabled = !confirmMatches(); });
        el['confirm-input'].addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && confirmMatches()) { e.preventDefault(); closeConfirm(true); }
        });
        el['confirm-ok'].addEventListener('click', () => { if (confirmMatches()) closeConfirm(true); });
        el['confirm-cancel'].addEventListener('click', () => closeConfirm(false));
        el['confirm-modal'].addEventListener('click', (e) => { if (e.target === el['confirm-modal']) closeConfirm(false); });
    }

    // Detail kartu ringkasan (pending / member / admin / room): panel inline, bukan modal.
    // Klik kartu (Chevron) membuka/menutup panel; klik tiap item membuka detailnya sendiri.
    let detailKey = '';
    let detailQuery = '';
    const detailOpen = new Set();

    function fmtDate(v, withTime) {
        const d = v && typeof v.toDate === 'function' ? v.toDate() : (v ? new Date(v) : null);
        if (!d || Number.isNaN(d.getTime())) return '';
        return withTime ? d.toLocaleString('id-ID') : d.toLocaleDateString('id-ID');
    }

    const DETAIL_VIEWS = {
        pending: {
            title: 'Permintaan Pending', icon: 'clock', empty: 'Tidak ada permintaan pending.',
            rows: () => pendingItems.map((p) => ({
                key: p.id, label: personLabel(p), right: fmtDate(p.requested_at, false),
                fields: [['Email', p.user_email || '-'], ['Kelas', ROOM_LABELS[p.room_id] || p.room_id], ['Diminta', fmtDate(p.requested_at, true)]],
            })),
        },
        members: {
            title: 'Member Kelas', icon: 'user', empty: 'Belum ada member kelas.',
            rows: () => allMembers.map((m) => ({
                key: m.id, label: personLabel(m), right: fmtDate(m.approved_at, false),
                fields: [['Email', m.user_email || '-'], ['Kelas', ROOM_LABELS[m.room_id] || m.room_id], ['Sejak', fmtDate(m.approved_at, false)]],
            })),
        },
        admins: {
            title: 'Daftar Admin', icon: 'shield', empty: 'Belum ada admin terdaftar.',
            rows: () => adminItems.map((a) => {
                const master = ADMIN_EMAILS.includes((a.email || '').toLowerCase()) || a.is_master;
                return {
                    key: a.id || a.email, label: a.full_name || a.email || 'Admin', right: master ? 'Master' : 'Admin',
                    fields: [['Email', a.email || a.id || '-'], ['Peran', master ? 'Master' : 'Admin']],
                };
            }),
        },
        rooms: {
            title: 'Daftar Room', icon: 'grid', empty: 'Tidak ada room.',
            rows: () => {
                const rooms = [['public', 'Publik'], ['announcement', 'Pengumuman']].concat(Object.entries(ROOM_LABELS));
                return rooms.map(([key, label]) => {
                    if (!ROOM_LABELS[key]) return { key: key, label: label, right: 'Terbuka', fields: [['Jenis', 'Ruang umum'], ['Akses', 'Terbuka untuk semua']] };
                    const mem = allMembers.filter((m) => m.room_id === key).length;
                    const pen = pendingItems.filter((p) => p.room_id === key).length;
                    return { key: key, label: label, right: 'Kelas', fields: [['Jenis', 'Kelas'], ['Member', String(mem)], ['Pending', String(pen)]] };
                });
            },
        },
    };

    function detailItem(x) {
        const id = String(x.key != null ? x.key : x.label);
        const open = detailOpen.has(id);
        const item = document.createElement('div');
        item.className = 'dashmin-acc-item' + (open ? ' is-open' : '');
        item.setAttribute('role', 'listitem');

        const head = document.createElement('button');
        head.type = 'button';
        head.className = 'dashmin-acc-head';
        head.setAttribute('aria-expanded', String(open));
        head.appendChild(avatarEl(x.label));
        const name = document.createElement('span');
        name.className = 'dashmin-row-name dashmin-acc-name';
        name.textContent = x.label;
        head.appendChild(name);
        if (x.right) {
            const right = document.createElement('span');
            right.className = 'dashmin-hist-time';
            right.textContent = x.right;
            head.appendChild(right);
        }

        const body = document.createElement('div');
        body.className = 'dashmin-acc-body';
        body.hidden = !open;
        x.fields.filter((f) => f[1]).forEach((f) => {
            const line = document.createElement('div');
            line.className = 'dashmin-acc-field';
            const k = document.createElement('span');
            k.className = 'dashmin-acc-key';
            k.textContent = f[0];
            const v = document.createElement('span');
            v.className = 'dashmin-acc-val';
            v.textContent = f[1];
            line.append(k, v);
            body.appendChild(line);
        });

        head.addEventListener('click', () => {
            const now = !item.classList.contains('is-open');
            item.classList.toggle('is-open', now);
            head.setAttribute('aria-expanded', String(now));
            body.hidden = !now;
            if (now) detailOpen.add(id); else detailOpen.delete(id);
        });
        item.append(head, body);
        return item;
    }

    function renderDetail() {
        const view = DETAIL_VIEWS[detailKey];
        if (!view) return;
        const q = detailQuery.trim().toLowerCase();
        const all = view.rows();
        const shown = !q ? all : all.filter((x) => (x.label + ' ' + x.fields.map((f) => f[1]).join(' ')).toLowerCase().includes(q));
        el['detail-info'].textContent = (q ? shown.length + ' dari ' + all.length : all.length) + ' data';
        if (!all.length) { el['detail-list'].replaceChildren(emptyNode(view.empty, view.icon)); return; }
        if (!shown.length) { el['detail-list'].replaceChildren(emptyNode('Tidak ada data yang cocok.', 'search')); return; }
        const frag = document.createDocumentFragment();
        shown.forEach((x) => frag.appendChild(detailItem(x)));
        el['detail-list'].replaceChildren(frag);
    }

    function refreshDetail() {
        if (detailKey && el['detail-panel']) renderDetail();
    }

    function syncStatCards() {
        document.querySelectorAll('.dashmin-stat[data-stat]').forEach((b) => {
            b.setAttribute('aria-expanded', String(b.dataset.stat === detailKey));
        });
    }

    function openDetail(key) {
        const view = DETAIL_VIEWS[key];
        if (!view) return;
        detailKey = key;
        detailQuery = '';
        detailOpen.clear();
        el['detail-search'].value = '';
        el['detail-search-clear'].hidden = true;
        el['detail-title'].textContent = view.title;
        el['detail-icon'].setAttribute('href', '#i-' + view.icon);
        renderDetail();
        el['detail-panel'].hidden = false;
        syncStatCards();
        el['detail-panel'].scrollIntoView({ block: 'nearest' });
    }

    function closeDetail() {
        el['detail-panel'].hidden = true;
        detailKey = '';
        detailOpen.clear();
        syncStatCards();
    }

    function bindDetail() {
        document.querySelectorAll('.dashmin-stat[data-stat]').forEach((b) => {
            b.addEventListener('click', () => {
                if (detailKey === b.dataset.stat) closeDetail(); else openDetail(b.dataset.stat);
            });
        });
        el['detail-close'].addEventListener('click', closeDetail);
        el['detail-search'].addEventListener('input', (e) => {
            detailQuery = e.target.value;
            el['detail-search-clear'].hidden = !detailQuery;
            renderDetail();
        });
        el['detail-search-clear'].addEventListener('click', () => {
            detailQuery = '';
            el['detail-search'].value = '';
            el['detail-search-clear'].hidden = true;
            renderDetail();
        });
    }

    function personLabel(req) {
        return (req && (req.user_name || req.user_email)) || (req && req.user_id) || 'Anonim';
    }

    async function loadPending() {
        el['pending-list'].replaceChildren(loaderNode('Memuat permintaan'));
        try {
            const snap = await db.collection('room_access_requests')
                .where('status', '==', 'pending')
                .orderBy('requested_at', 'asc')
                .get();
            const data = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

            pendingItems = data;
            refreshDetail();
            if (el['stat-pending']) el['stat-pending'].textContent = String(data.length);
            if (el['pending-title']) el['pending-title'].textContent = 'Permintaan Akses Kelas (' + data.length + ')';
            if (!data.length) {
                el['pending-list'].replaceChildren(emptyNode('Tidak ada permintaan pending.', 'check'));
                return;
            }

            el['pending-list'].innerHTML = '';
            data.forEach((req) => {
                const row = document.createElement('div');
                row.className = 'dashmin-row';

                const label = personLabel(req);
                row.appendChild(avatarEl(label));

                const info = document.createElement('div');
                info.className = 'dashmin-row-info';
                const name = document.createElement('div');
                name.className = 'dashmin-row-name';
                name.textContent = label;
                const sub = document.createElement('div');
                sub.className = 'dashmin-row-sub';
                const when = req.requested_at && typeof req.requested_at.toDate === 'function'
                    ? req.requested_at.toDate()
                    : (req.requested_at ? new Date(req.requested_at) : new Date());
                sub.textContent = (req.user_email || '-') + ' • ' + (ROOM_LABELS[req.room_id] || req.room_id) + ' — ' + when.toLocaleString('id-ID');
                info.appendChild(name);
                info.appendChild(sub);

                const actions = document.createElement('div');
                actions.className = 'dashmin-row-actions';

                const approveBtn = document.createElement('button');
                approveBtn.className = 'dashmin-action-btn is-approve';
                approveBtn.type = 'button';
                approveBtn.textContent = 'Setujui';
                approveBtn.addEventListener('click', () => decideRequest(req, 'approved', approveBtn, rejectBtn));

                const rejectBtn = document.createElement('button');
                rejectBtn.className = 'dashmin-action-btn is-reject';
                rejectBtn.type = 'button';
                rejectBtn.textContent = 'Tolak';
                rejectBtn.addEventListener('click', () => decideRequest(req, 'rejected', approveBtn, rejectBtn));

                actions.appendChild(approveBtn);
                actions.appendChild(rejectBtn);

                row.appendChild(info);
                row.appendChild(actions);
                el['pending-list'].appendChild(row);
            });
        } catch (e) {
            el['pending-list'].innerHTML = '<p class="dashmin-empty">Gagal memuat permintaan.</p>';
        }
    }

    async function decideRequest(req, status, approveBtn, rejectBtn) {
        approveBtn.disabled = true;
        rejectBtn.disabled = true;

        const batch = db.batch();
        batch.update(db.collection('room_access_requests').doc(req.id), {
            status: status,
            decided_at: firebase.firestore.FieldValue.serverTimestamp(),
            decided_by: adminUid,
        });
        if (status === 'approved') {
            batch.set(db.collection('room_members').doc(req.user_id + '_' + req.room_id), {
                user_id: req.user_id, room_id: req.room_id,
                user_name: req.user_name || '', user_email: req.user_email || '',
                approved_at: firebase.firestore.FieldValue.serverTimestamp(),
            });
        }
        try { await batch.commit(); } catch (e) {
            approveBtn.disabled = false;
            rejectBtn.disabled = false;
            showToast('Gagal memproses: ' + (e.code || e.message));
            return;
        }

        loadPending();
        loadMembers();
    }

    async function loadMembers() {
        el['members-list'].replaceChildren(loaderNode('Memuat member'));
        try {
            const snap = await db.collection('room_members').get();
            allMembers = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
            refreshDetail();
            allMembers.sort((a, b) => (a.room_id === b.room_id
                ? (a.user_name || '').localeCompare(b.user_name || '')
                : (a.room_id || '').localeCompare(b.room_id || '')));
            if (el['stat-members']) el['stat-members'].textContent = String(allMembers.length);
            applyMemberFilter();
        } catch (e) {
            el['members-list'].innerHTML = '<p class="dashmin-empty">Gagal memuat member.</p>';
        }
    }

    function applyMemberFilter() {
        const q = memberSearchQuery.trim().toLowerCase();
        const filtered = !q ? allMembers : allMembers.filter((m) => {
            const label = personLabel(m).toLowerCase();
            const email = (m.user_email || '').toLowerCase();
            return label.includes(q) || email.includes(q);
        });
        renderMembers(filtered, q);
    }

    function renderMembers(data, activeQuery) {
        if (el['members-title']) {
            el['members-title'].textContent = 'Member per Kelas (' + (activeQuery ? filteredCountLabel(data.length, allMembers.length) : data.length) + ')';
        }
        if (!allMembers.length) {
            el['members-list'].innerHTML = '<p class="dashmin-empty">Belum ada member kelas.</p>';
            return;
        }
        if (!data.length) {
            el['members-list'].replaceChildren(emptyNode('Tidak ada member yang cocok dengan pencarian.', 'search'));
            return;
        }

        el['members-list'].innerHTML = '';
        let lastRoom = null;
        data.forEach((m) => {
            if (m.room_id !== lastRoom) {
                const label = document.createElement('div');
                label.className = 'dashmin-group-label';
                label.textContent = ROOM_LABELS[m.room_id] || m.room_id;
                el['members-list'].appendChild(label);
                lastRoom = m.room_id;
            }

            const row = document.createElement('div');
            row.className = 'dashmin-row';

            const personName = personLabel(m);
            row.appendChild(avatarEl(personName));

            const info = document.createElement('div');
            info.className = 'dashmin-row-info';
            const name = document.createElement('div');
            name.className = 'dashmin-row-name';
            name.textContent = personName;
            const sub = document.createElement('div');
            sub.className = 'dashmin-row-sub';
            const since = m.approved_at && typeof m.approved_at.toDate === 'function'
                ? m.approved_at.toDate()
                : (m.approved_at ? new Date(m.approved_at) : new Date());
            sub.textContent = (m.user_email || '-') + ' • Sejak ' + since.toLocaleDateString('id-ID');
            info.appendChild(name);
            info.appendChild(sub);

            const actions = document.createElement('div');
            actions.className = 'dashmin-row-actions';
            const revokeBtn = document.createElement('button');
            revokeBtn.className = 'dashmin-action-btn is-revoke';
            revokeBtn.type = 'button';
            revokeBtn.textContent = 'Cabut';
            twoStep(revokeBtn, async () => {
                revokeBtn.disabled = true;
                try {
                    const b = db.batch();
                    b.delete(db.collection('room_members').doc(m.id));
                    b.delete(db.collection('room_access_requests').doc(m.user_id + '_' + m.room_id));
                    await b.commit();
                } catch (e) {
                    revokeBtn.disabled = false;
                    showToast('Gagal mencabut: ' + (e.code || e.message));
                    return;
                }
                loadMembers();
            });
            const promoteBtn = document.createElement('button');
            promoteBtn.className = 'dashmin-action-btn is-approve';
            promoteBtn.type = 'button';
            promoteBtn.textContent = 'Jadikan Admin';
            promoteBtn.addEventListener('click', async () => {
                const ok = await typedConfirm({
                    title: 'Jadikan Admin',
                    body: 'Ketik ulang email berikut untuk mengonfirmasi pengangkatan admin:',
                    target: m.user_email || personName,
                    okLabel: 'Jadikan Admin',
                });
                if (!ok) return;
                promoteBtn.disabled = true;
                try {
                    await db.collection('profiles').doc(m.user_id).update({ is_admin: true });
                    showToast((m.user_email || personName) + ' kini admin.');
                    loadAdmins();
                } catch (e) { showToast('Gagal: ' + (e.message || e.code)); promoteBtn.disabled = false; }
            });
            actions.appendChild(promoteBtn);
            actions.appendChild(revokeBtn);

            row.appendChild(info);
            row.appendChild(actions);
            el['members-list'].appendChild(row);
        });
    }

    function filteredCountLabel(shown, total) {
        return shown + '/' + total;
    }

    function bindMemberSearch() {
        el['member-search'].addEventListener('input', (e) => {
            memberSearchQuery = e.target.value;
            el['member-search-clear'].hidden = !memberSearchQuery;
            applyMemberFilter();
        });
        el['member-search-clear'].addEventListener('click', () => {
            memberSearchQuery = '';
            el['member-search'].value = '';
            el['member-search-clear'].hidden = true;
            applyMemberFilter();
            el['member-search'].focus();
        });
    }

    function subscribePending() {
        if (pendingUnsub) { pendingUnsub(); pendingUnsub = null; }
        let first = true; // snapshot pertama = data awal, sudah dimuat loadPending() saat init
        pendingUnsub = db.collection('room_access_requests')
            .where('status', '==', 'pending')
            .onSnapshot(() => { if (first) { first = false; return; } loadPending(); }, () => {});
    }


    // ── Riwayat login: daftar email di koleksi profiles (ditulis ensureProfile tiap login) ──
    const HIST_MAX = 300;
    let histItems = [];
    let histQuery = '';
    let histLoading = false;
    let histError = '';
    let histReturnFocus = null;

    function toDate(v) {
        if (!v) return null;
        if (typeof v.toDate === 'function') return v.toDate();
        const d = new Date(v);
        return Number.isNaN(d.getTime()) ? null : d;
    }

    function timeAgo(date) {
        if (!date) return 'Waktu tidak tercatat';
        const sec = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
        if (sec < 60) return 'Baru saja';
        const min = Math.floor(sec / 60);
        if (min < 60) return min + ' menit lalu';
        const hr = Math.floor(min / 60);
        if (hr < 24) return hr + ' jam lalu';
        const day = Math.floor(hr / 24);
        if (day < 30) return day + ' hari lalu';
        return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    function histAvatar(item) {
        const av = avatarEl(item.name || item.email);
        if (/^https:\/\//i.test(item.avatar)) {
            const img = document.createElement('img');
            img.alt = '';
            img.loading = 'lazy';
            img.decoding = 'async';
            img.referrerPolicy = 'no-referrer';
            img.addEventListener('error', () => img.remove(), { once: true });
            img.addEventListener('load', () => { av.textContent = ''; av.appendChild(img); }, { once: true });
            img.src = item.avatar;
        }
        return av;
    }

    function renderHistory() {
        const list = el['hist-list'];
        if (!list) return;
        const q = histQuery.trim().toLowerCase();
        const shown = !q ? histItems : histItems.filter((h) =>
            h.email.toLowerCase().includes(q) || h.name.toLowerCase().includes(q));

        el['hist-info'].textContent = histLoading ? 'Memuat riwayat...'
            : histError ? 'Gagal memuat riwayat.'
                : (q ? shown.length + ' dari ' + histItems.length : histItems.length) + ' email pernah login'
                    + (histItems.length >= HIST_MAX ? ' (' + HIST_MAX + ' terbaru)' : '');
        el['hist-refresh'].disabled = histLoading;

        if (histLoading) { list.replaceChildren(loaderNode('Memuat riwayat')); return; }
        if (histError) { list.replaceChildren(emptyNode(histError, 'x')); return; }
        if (!histItems.length) { list.replaceChildren(emptyNode('Belum ada email yang tercatat.', 'mail')); return; }
        if (!shown.length) { list.replaceChildren(emptyNode('Tidak ada email yang cocok.', 'search')); return; }

        const frag = document.createDocumentFragment();
        shown.forEach((h) => {
            const row = document.createElement('div');
            row.className = 'dashmin-row';
            row.setAttribute('role', 'listitem');
            row.appendChild(histAvatar(h));

            const info = document.createElement('div');
            info.className = 'dashmin-row-info';
            const name = document.createElement('div');
            name.className = 'dashmin-row-name';
            name.textContent = h.email;
            const isMaster = ADMIN_EMAILS.includes(h.email.toLowerCase());
            if (isMaster || h.isAdmin) {
                const badge = document.createElement('span');
                badge.className = 'dashmin-badge ' + (isMaster ? 'is-master' : 'is-admin');
                badge.textContent = isMaster ? 'Master' : 'Admin';
                name.appendChild(badge);
            }
            const sub = document.createElement('div');
            sub.className = 'dashmin-row-sub';
            sub.textContent = h.name || 'Tanpa nama';
            info.append(name, sub);

            const time = document.createElement('div');
            time.className = 'dashmin-hist-time';
            time.textContent = timeAgo(h.time);
            if (h.time) time.title = h.time.toLocaleString('id-ID');

            row.append(info, time);
            frag.appendChild(row);
        });
        list.replaceChildren(frag);
    }

    async function loadHistory() {
        if (histLoading || !db) return;
        histLoading = true;
        histError = '';
        renderHistory();
        try {
            const snap = await db.collection('profiles').orderBy('last_login', 'desc').limit(HIST_MAX).get();
            histItems = snap.docs.map((doc) => {
                const d = doc.data();
                return {
                    id: doc.id,
                    email: String(d.email || ''),
                    name: String(d.full_name || ''),
                    avatar: String(d.avatar_url || ''),
                    isAdmin: d.is_admin === true,
                    time: toDate(d.last_login),
                };
            }).filter((h) => h.email);
            if (el['hist-count']) {
                el['hist-count'].textContent = String(histItems.length);
                el['hist-count'].hidden = false;
            }
        } catch (e) {
            histError = 'Gagal memuat riwayat: ' + (e.code || e.message);
        } finally {
            histLoading = false;
            renderHistory();
        }
    }

    function openHistory() {
        histReturnFocus = document.activeElement;
        el['hist-modal'].hidden = false;
        loadHistory();
        el['hist-modal'].querySelector('.dashmin-modal-card').focus({ preventScroll: true });
    }

    function closeHistory() {
        el['hist-modal'].hidden = true;
        if (histReturnFocus && typeof histReturnFocus.focus === 'function') histReturnFocus.focus({ preventScroll: true });
        histReturnFocus = null;
    }

    function bindHistory() {
        if (!el['hist-btn']) return;
        el['hist-btn'].addEventListener('click', openHistory);
        el['hist-refresh'].addEventListener('click', loadHistory);
        el['hist-close'].addEventListener('click', closeHistory);
        el['hist-done'].addEventListener('click', closeHistory);
        el['hist-modal'].addEventListener('click', (e) => { if (e.target === el['hist-modal']) closeHistory(); });
        el['hist-search'].addEventListener('input', (e) => {
            histQuery = e.target.value;
            el['hist-search-clear'].hidden = !histQuery;
            renderHistory();
        });
        el['hist-search-clear'].addEventListener('click', () => {
            histQuery = '';
            el['hist-search'].value = '';
            el['hist-search-clear'].hidden = true;
            renderHistory();
            el['hist-search'].focus();
        });
    }

    function resetHistory() {
        histItems = [];
        histQuery = '';
        histError = '';
        if (el['hist-search']) el['hist-search'].value = '';
        if (el['hist-search-clear']) el['hist-search-clear'].hidden = true;
        if (el['hist-count']) el['hist-count'].hidden = true;
        if (el['hist-btn']) el['hist-btn'].hidden = true;
        if (el['hist-modal']) el['hist-modal'].hidden = true;
        if (detailKey) closeDetail();
        if (el['confirm-modal'] && !el['confirm-modal'].hidden) closeConfirm(false);
    }

    function showGate(text, showBtn) {
        el.gate.hidden = false;
        el.dashboard.hidden = true;
        el['gate-text'].textContent = text;
        el['gate-btn'].hidden = !showBtn;
        resetHistory();
    }

    async function loadAdmins() {
        if (!el['admins-list']) return;
        el['admins-list'].replaceChildren(loaderNode('Memuat admin'));
        try {
            const snap = await db.collection('profiles').where('is_admin', '==', true).get();
            let adminList = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

            // Pastikan master admin selalu ada di list
            ADMIN_EMAILS.forEach((email) => {
                if (!adminList.some((a) => (a.email || '').toLowerCase() === email.toLowerCase())) {
                    adminList.push({ id: 'master_' + email, email: email, full_name: 'Master Admin', is_master: true });
                }
            });

            adminItems = adminList;
            refreshDetail();
            if (el['stat-admins']) el['stat-admins'].textContent = String(adminList.length);
            if (el['admins-title']) el['admins-title'].textContent = 'Kelola Admin (' + adminList.length + ')';

            if (!adminList.length) {
                el['admins-list'].innerHTML = '<p class="dashmin-empty">Belum ada admin terdaftar.</p>';
                return;
            }

            el['admins-list'].innerHTML = '';
            adminList.forEach((adm) => {
                const row = document.createElement('div');
                row.className = 'dashmin-row';

                const label = adm.full_name || adm.email || 'Admin';
                row.appendChild(avatarEl(label));

                const info = document.createElement('div');
                info.className = 'dashmin-row-info';
                const name = document.createElement('div');
                name.className = 'dashmin-row-name';
                name.textContent = label;
                const sub = document.createElement('div');
                sub.className = 'dashmin-row-sub';
                sub.textContent = adm.email || adm.id;
                info.appendChild(name);
                info.appendChild(sub);

                const actions = document.createElement('div');
                actions.className = 'dashmin-row-actions';

                const isMaster = ADMIN_EMAILS.includes((adm.email || '').toLowerCase()) || adm.is_master;
                if (isMaster) {
                    const badge = document.createElement('span');
                    badge.className = 'dashmin-badge is-master';
                    badge.append(icon('star'), 'Master');
                    actions.appendChild(badge);
                } else {
                    const revokeBtn = document.createElement('button');
                    revokeBtn.className = 'dashmin-action-btn is-revoke';
                    revokeBtn.type = 'button';
                    revokeBtn.textContent = 'Cabut Admin';
                    twoStep(revokeBtn, async () => {
                        revokeBtn.disabled = true;
                        try {
                            await db.collection('profiles').doc(adm.id).update({ is_admin: false });
                            showToast('Status admin dicabut dari ' + (adm.email || label));
                            loadAdmins();
                        } catch (e) {
                            showToast('Gagal mencabut admin: ' + (e.message || e.code));
                            revokeBtn.disabled = false;
                        }
                    });
                    actions.appendChild(revokeBtn);
                }

                row.appendChild(info);
                row.appendChild(actions);
                el['admins-list'].appendChild(row);
            });
        } catch (e) {
            const errP = document.createElement('p');
            errP.className = 'dashmin-empty';
            errP.textContent = 'Gagal memuat admin: ' + (e.message || e.code);
            el['admins-list'].replaceChildren(errP);
        }
    }

    function bindAdminForm() {
        if (!el['add-admin-form']) return;
        el['add-admin-form'].addEventListener('submit', async (e) => {
            e.preventDefault();
            const emailInput = el['add-admin-email'];
            const targetEmail = (emailInput.value || '').trim().toLowerCase();
            if (!targetEmail) return;

            const submitBtn = el['add-admin-btn'];
            submitBtn.disabled = true;
            const submitLabel = submitBtn.querySelector('span') || submitBtn;
            submitLabel.textContent = 'Memproses...';

            try {
                const snap = await db.collection('profiles')
                    .where('email', '==', targetEmail)
                    .limit(1)
                    .get();

                if (snap.empty) {
                    showToast('User ' + targetEmail + ' belum terdaftar. Minta calon admin login ke /chat sekali dulu.');
                } else {
                    const targetDoc = snap.docs[0];
                    await db.collection('profiles').doc(targetDoc.id).update({ is_admin: true });
                    showToast(targetEmail + ' berhasil diangkat sebagai admin.');
                    emailInput.value = '';
                    loadAdmins();
                }
            } catch (err) {
                showToast('Gagal mengangkat admin: ' + (err.message || err.code));
            } finally {
                submitBtn.disabled = false;
                submitLabel.textContent = 'Angkat Admin';
            }
        });
    }

    // ── Moderasi chat: lihat, hapus satu per satu, atau hapus semua per sumber ──
    const CHAT_PAGE = 30;
    const WIPE_PAGE = 200;
    const BATCH_MAX = 450;
    const VOICE_RE = /\{voice:([A-Za-z0-9]{20})\}/g;

    function pickRoomMsg(d) {
        const t = d.created_at && typeof d.created_at.toDate === 'function' ? d.created_at.toDate() : null;
        return {
            name: d.display_name || d.user_id || 'Anonim', sub: d.user_email || '', text: d.content, time: t,
            edited: d.edited_at !== undefined, byAdmin: d.edited_by_admin === true,
        };
    }
    function roomSource(key, label) {
        return { key: key, label: label, path: 'rooms/' + key + '/messages', orderBy: 'created_at', textField: 'content', pick: pickRoomMsg };
    }
    const CHAT_SOURCES = [{
        key: 'global', label: 'Global Live Chat', path: 'global_chat', orderBy: 'ts', textField: 'text',
        pick: (d) => ({
            name: d.ip || 'anon',
            sub: d.uid ? 'uid ' + String(d.uid).slice(0, 8) : '',
            text: d.text,
            time: d.ts ? new Date(d.ts) : null,
            edited: d.edited_at !== undefined, byAdmin: d.edited_by_admin === true,
        }),
    }, roomSource('public', 'Publik'), roomSource('announcement', 'Pengumuman')]
        .concat(Object.keys(ROOM_LABELS).map((k) => roomSource(k, ROOM_LABELS[k])));

    let chatSrc = CHAT_SOURCES[0];
    let chatItems = [];
    let chatLast = null;
    let chatDone = false;
    let chatLoading = false;
    let chatError = '';
    let chatQuery = '';
    let chatBusy = false;
    let chatReq = 0;

    function resetChat() {
        chatReq++;
        chatItems = [];
        chatLast = null;
        chatDone = false;
        chatLoading = false;
        chatError = '';
    }

    function voiceRefs(text) {
        const out = [];
        String(text || '').replace(VOICE_RE, (m, id) => { out.push(db.collection('voice_notes').doc(id)); return m; });
        return out;
    }

    async function commitDeletes(refs) {
        for (let i = 0; i < refs.length; i += BATCH_MAX) {
            const b = db.batch();
            refs.slice(i, i + BATCH_MAX).forEach((r) => b.delete(r));
            await b.commit();
        }
    }

    function syncChips() {
        Array.prototype.forEach.call(el['chat-sources'].children, (b) => {
            const on = b.dataset.key === chatSrc.key;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    }

    async function loadChat(reset) {
        const src = chatSrc;
        if (reset) {
            resetChat();
        } else if (chatLoading || chatDone) {
            return;
        }
        const req = chatReq;
        chatLoading = true;
        renderChat();
        try {
            let q = db.collection(src.path).orderBy(src.orderBy, 'desc').limit(CHAT_PAGE);
            if (chatLast) q = q.startAfter(chatLast);
            const snap = await q.get();
            if (req !== chatReq) return;
            snap.docs.forEach((doc) => chatItems.push({ id: doc.id, ref: doc.ref, data: doc.data() }));
            if (snap.docs.length) chatLast = snap.docs[snap.docs.length - 1];
            if (snap.size < CHAT_PAGE) chatDone = true;
            chatError = '';
        } catch (e) {
            if (req !== chatReq) return;
            chatError = e.code || e.message || 'error';
        } finally {
            if (req === chatReq) { chatLoading = false; renderChat(); }
        }
    }

    function chatMatches(item, q) {
        const v = chatSrc.pick(item.data);
        return (String(v.text || '') + ' ' + v.name + ' ' + v.sub).toLowerCase().includes(q);
    }

    function renderChat() {
        const list = el['chat-list'];
        const q = chatQuery.trim().toLowerCase();
        const shown = q ? chatItems.filter((i) => chatMatches(i, q)) : chatItems;

        el['chat-title'].textContent = 'Moderasi Chat' + (chatItems.length ? ' (' + chatItems.length + (chatDone ? '' : '+') + ')' : '');
        el['chat-info'].textContent = chatSrc.label + ' • ' + chatItems.length + ' dimuat' + (chatDone ? '' : ', masih ada')
            + (q ? ' • ' + shown.length + ' cocok' : '');
        el['chat-delall'].disabled = chatBusy || !chatItems.length;
        el['chat-more'].hidden = chatDone || !chatItems.length;
        el['chat-more'].disabled = chatLoading;
        if (chatLoading) el['chat-more'].innerHTML = '<i class="cl-mini" aria-hidden="true"></i>Memuat...';
        else el['chat-more'].textContent = 'Muat lebih banyak';

        list.textContent = '';
        const note = (msg) => {
            const p = document.createElement('p');
            p.className = 'dashmin-empty';
            p.textContent = msg;
            list.appendChild(p);
        };
        if (chatError) {
            note('Gagal memuat: ' + chatError + (chatError === 'permission-denied' ? ' — pastikan firestore.rules terbaru sudah ter-deploy.' : ''));
            return;
        }
        if (!chatItems.length) {
            if (chatLoading) list.appendChild(loaderNode('Memuat pesan'));
            else note('Belum ada pesan di sumber ini.');
            return;
        }
        if (!shown.length) { note('Tidak ada pesan yang cocok dengan pencarian.'); return; }
        shown.forEach((item) => list.appendChild(chatRow(item)));
    }

    function chatRow(item) {
        const v = chatSrc.pick(item.data);
        const row = document.createElement('div');
        row.className = 'dashmin-row dashmin-chat-row';
        row.appendChild(avatarEl(v.name, hasVoice(v.text) ? 'voice' : ''));

        const info = document.createElement('div');
        info.className = 'dashmin-row-info';
        const name = document.createElement('div');
        name.className = 'dashmin-row-name';
        name.textContent = v.name;
        if (v.edited || v.byAdmin) {
            const badge = document.createElement('span');
            badge.className = 'dashmin-badge';
            badge.textContent = v.byAdmin ? 'diedit oleh admin' : 'diedit';
            name.appendChild(badge);
        }
        const text = document.createElement('div');
        text.className = 'dashmin-chat-text';
        text.textContent = String(v.text == null ? '' : v.text).replace(VOICE_RE, '').trim() || '(kosong)';
        text.addEventListener('click', () => text.classList.toggle('is-open'));
        const sub = document.createElement('div');
        sub.className = 'dashmin-row-sub';
        sub.textContent = [v.sub, v.time ? v.time.toLocaleString('id-ID') : ''].filter(Boolean).join(' • ');
        info.appendChild(name);
        info.appendChild(text);
        info.appendChild(sub);

        const actions = document.createElement('div');
        actions.className = 'dashmin-row-actions';
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'dashmin-action-btn is-edit';
        edit.textContent = 'Edit';
        if (hasVoice(v.text)) {
            edit.disabled = true;
            edit.title = 'Pesan suara tidak bisa diedit';
        }
        edit.addEventListener('click', () => openEditModal(item));
        actions.appendChild(edit);
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'dashmin-action-btn is-revoke';
        del.textContent = 'Hapus';
        del.addEventListener('click', () => {
            if (!del.classList.contains('is-armed')) {
                del.classList.add('is-armed');
                del.textContent = 'Yakin?';
                del._t = setTimeout(() => { del.classList.remove('is-armed'); del.textContent = 'Hapus'; }, 3000);
                return;
            }
            clearTimeout(del._t);
            deleteChatItem(item, del);
        });
        actions.appendChild(del);

        row.appendChild(info);
        row.appendChild(actions);
        return row;
    }

    async function deleteChatItem(item, btn) {
        btn.disabled = true;
        try {
            await commitDeletes([item.ref].concat(voiceRefs(chatSrc.pick(item.data).text)));
        } catch (e) {
            btn.disabled = false;
            btn.classList.remove('is-armed');
            btn.textContent = 'Hapus';
            showToast('Gagal menghapus: ' + (e.code || e.message));
            return;
        }
        chatItems = chatItems.filter((i) => i !== item);
        renderChat();
        showToast('Pesan dihapus.');
    }

    function hasVoice(text) {
        return /\{voice:[A-Za-z0-9]{20}\}/.test(String(text || ''));
    }

    let editItem = null;
    let editSrc = null;
    let editBusy = false;
    const EDIT_MAX = 2048;

    function editValue() { return el['edit-input'].value.trim(); }

    function syncEditState() {
        const len = el['edit-input'].value.length;
        const v = editValue();
        const orig = String(editSrc.pick(editItem.data).text == null ? '' : editSrc.pick(editItem.data).text);
        el['edit-count'].textContent = len + '/' + EDIT_MAX;
        el['edit-count'].classList.toggle('is-over', len > EDIT_MAX);
        el['edit-save'].disabled = editBusy || !v || len > EDIT_MAX || v === orig.trim();
    }

    function openEditModal(item) {
        if (chatBusy || editBusy) return;
        const v = chatSrc.pick(item.data);
        if (hasVoice(v.text)) return;
        editItem = item;
        editSrc = chatSrc;
        el['edit-title'].textContent = 'Edit pesan — ' + chatSrc.label;
        el['edit-body'].textContent = v.name + (v.time ? ' • ' + v.time.toLocaleString('id-ID') : '');
        el['edit-input'].value = String(v.text == null ? '' : v.text);
        el['edit-input'].disabled = false;
        el['edit-status'].textContent = '';
        el['edit-cancel'].disabled = false;
        syncEditState();
        el['edit-modal'].hidden = false;
        el['edit-input'].focus();
    }

    function closeEditModal() {
        if (editBusy) return;
        el['edit-modal'].hidden = true;
        editItem = null;
        editSrc = null;
    }

    async function saveEdit() {
        if (editBusy || !editItem) return;
        const item = editItem;
        const src = editSrc;
        const text = editValue();
        if (!text || text.length > EDIT_MAX) return;
        editBusy = true;
        el['edit-save'].disabled = true;
        el['edit-cancel'].disabled = true;
        el['edit-input'].disabled = true;
        el['edit-status'].textContent = 'Menyimpan...';
        const patch = {
            edited_at: firebase.firestore.FieldValue.serverTimestamp(),
            edited_by_admin: true,
        };
        patch[src.textField] = text;
        try {
            await item.ref.update(patch);
        } catch (e) {
            editBusy = false;
            el['edit-input'].disabled = false;
            el['edit-cancel'].disabled = false;
            el['edit-status'].textContent = 'Gagal menyimpan: ' + (e.code || e.message)
                + (e.code === 'permission-denied' ? ' — pastikan firestore.rules terbaru sudah ter-deploy.' : '');
            syncEditState();
            return;
        }
        editBusy = false;
        const next = Object.assign({}, item.data, { edited_at: new Date(), edited_by_admin: true });
        next[src.textField] = text;
        item.data = next;
        el['edit-modal'].hidden = true;
        editItem = null;
        editSrc = null;
        if (src === chatSrc) renderChat();
        showToast('Pesan diedit.');
    }

    function openWipeModal() {
        if (chatBusy || !chatItems.length) return;
        el['modal-title'].textContent = 'Hapus semua — ' + chatSrc.label;
        el['modal-body'].textContent = 'Semua dokumen di "' + chatSrc.path + '" (termasuk yang belum dimuat) dan pesan suara '
            + 'terkaitnya akan dihapus permanen. Tindakan ini tidak bisa dibatalkan.';
        el['modal-input'].value = '';
        el['modal-input'].disabled = false;
        el['modal-progress'].textContent = '';
        el['modal-confirm'].disabled = true;
        el['modal-cancel'].disabled = false;
        el.modal.hidden = false;
        el['modal-input'].focus();
    }

    function closeModal() {
        if (chatBusy) return;
        el.modal.hidden = true;
    }

    async function runWipe() {
        if (chatBusy || el['modal-input'].value !== 'HAPUS') return;
        const src = chatSrc;
        chatBusy = true;
        el['modal-input'].disabled = true;
        el['modal-confirm'].disabled = true;
        el['modal-cancel'].disabled = true;
        el['chat-delall'].disabled = true;
        let total = 0;
        let ok = true;
        try {
            for (let round = 0; round < 500; round++) {
                const snap = await db.collection(src.path).limit(WIPE_PAGE).get();
                if (snap.empty) break;
                const refs = [];
                snap.docs.forEach((d) => {
                    refs.push(d.ref);
                    voiceRefs(src.pick(d.data()).text).forEach((r) => refs.push(r));
                });
                await commitDeletes(refs);
                total += snap.size;
                el['modal-progress'].textContent = 'Terhapus ' + total + ' dokumen...';
                if (snap.size < WIPE_PAGE) break;
            }
        } catch (e) {
            ok = false;
            el['modal-progress'].textContent = 'Gagal setelah ' + total + ' dokumen: ' + (e.code || e.message);
            showToast('Gagal menghapus: ' + (e.code || e.message));
        }
        chatBusy = false;
        el['modal-cancel'].disabled = false;
        if (ok) {
            el.modal.hidden = true;
            showToast(total + ' dokumen dihapus dari ' + src.label + '.');
        }
        if (src === chatSrc) loadChat(true);
    }

    function bindChatMod() {
        CHAT_SOURCES.forEach((src) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'dashmin-chip';
            b.dataset.key = src.key;
            b.textContent = src.label;
            b.addEventListener('click', () => {
                if (chatBusy || src === chatSrc) return;
                chatSrc = src;
                syncChips();
                loadChat(true);
            });
            el['chat-sources'].appendChild(b);
        });
        syncChips();

        el['chat-search'].addEventListener('input', (e) => {
            chatQuery = e.target.value;
            el['chat-search-clear'].hidden = !chatQuery;
            renderChat();
        });
        el['chat-search-clear'].addEventListener('click', () => {
            chatQuery = '';
            el['chat-search'].value = '';
            el['chat-search-clear'].hidden = true;
            renderChat();
            el['chat-search'].focus();
        });
        el['chat-refresh'].addEventListener('click', () => { if (!chatBusy) loadChat(true); });
        el['chat-more'].addEventListener('click', () => loadChat(false));
        el['chat-delall'].addEventListener('click', openWipeModal);

        el['modal-input'].addEventListener('input', (e) => {
            el['modal-confirm'].disabled = chatBusy || e.target.value !== 'HAPUS';
        });
        el['modal-confirm'].addEventListener('click', runWipe);
        el['edit-input'].addEventListener('input', syncEditState);
        el['edit-input'].addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !el['edit-save'].disabled) saveEdit();
        });
        el['edit-save'].addEventListener('click', saveEdit);
        el['edit-cancel'].addEventListener('click', closeEditModal);
        el['edit-modal'].addEventListener('click', (e) => { if (e.target === el['edit-modal']) closeEditModal(); });
        el['modal-cancel'].addEventListener('click', closeModal);
        el.modal.addEventListener('click', (e) => { if (e.target === el.modal) closeModal(); });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            if (!el['confirm-modal'].hidden) closeConfirm(false);
            else if (!el['hist-modal'].hidden) closeHistory();
            else if (!el['edit-modal'].hidden) closeEditModal();
            else if (!el.modal.hidden) closeModal();
            else if (detailKey) closeDetail();
        });
    }

    function showDashboard(user) {
        el.gate.hidden = true;
        el.dashboard.hidden = false;
        el['nav-user'].textContent = user.displayName || user.email || '';
        el['hist-btn'].hidden = false;
        loadPending();
        loadMembers();
        loadAdmins();
        loadChat(true);
        subscribePending();
    }

    async function handleAuthChange(user) {
        if (pendingUnsub) { pendingUnsub(); pendingUnsub = null; }

        if (!user) {
            adminUid = null;
            resetChat();
            showGate('Login dengan akun Google admin untuk masuk /dashmin.', true);
            return;
        }

        const role = await window.AuthHelper.resolveRole(user);
        if (!role.isAdmin) {
            adminUid = null;
            resetChat();
            showGate('Akun ini (' + (user.email || user.displayName) + ') tidak punya akses admin.', false);
            return;
        }
        await window.AuthHelper.ensureProfile(user);
        adminUid = user.uid;
        showDashboard(user);
    }

    function bindGate() {
        el['gate-btn'].addEventListener('click', async () => {
            try {
                const out = await window.AuthHelper.signIn();
                if (!out) return;
                if (out.ok) return; // onAuthStateChanged yang lanjutin
            } catch (err) {
                const msg = window.AuthHelper.authErrorMessage(err);
                if (msg) showToast(msg);
            }
        });
        el['logout-btn'].addEventListener('click', () => firebase.auth().signOut());
    }

    function init() {
        cacheEls();
        bindGate();
        bindMemberSearch();
        bindAdminForm();
        bindChatMod();
        bindHistory();
        bindDetail();
        bindConfirm();

        if (typeof firebase === 'undefined' || !firebase.firestore || !firebase.auth) {
            showGate('Layanan belum siap, muat ulang halaman.', false);
            return;
        }
        if (typeof FIREBASE_CONFIG === 'undefined' || !FIREBASE_CONFIG.apiKey || FIREBASE_CONFIG.apiKey.startsWith('%%')) {
            showGate('Konfigurasi belum lengkap.', false);
            return;
        }
        if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
        db = firebase.firestore();

        const auth = firebase.auth();
        if (auth.useDeviceLanguage) auth.useDeviceLanguage();
        if (window.AuthHelper) window.AuthHelper.settleRedirectResult(auth).catch(() => {});

        auth.onAuthStateChanged(handleAuthChange);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();