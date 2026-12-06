/* chat-app.js — router SPA untuk /chat (landing + navigasi room + thread realtime).
   Auth: Firebase Google Sign-In (AuthHelper) pada Firebase app bernama 'chat' — terpisah dari
   app default yg dipakai GlobalChat halaman utama. Data: Cloud Firestore project server-nufa
   (profiles, rooms/{id}/messages, room_access_requests, room_members, chat_presence). */
(function () {
    'use strict';

    // Handler OAuth Google hanya terdaftar di domain bawaan proyek (bukan nufabase.web.app)
    const AUTH_DOMAIN = 'server-nufa.firebaseapp.com';

    const CLASS_ROOM_IDS = [
        'pemasaran-1', 'otomotif-1',
        'pemasaran-2', 'otomotif-2',
        'pemasaran-3', 'otomotif-3',
    ];
    const ROOM_LABELS = {
        'public': 'Umum',
        'announcement': 'Pengumuman',
        'pemasaran-1': 'Pemasaran 1', 'otomotif-1': 'Otomotif 1',
        'pemasaran-2': 'Pemasaran 2', 'otomotif-2': 'Otomotif 2',
        'pemasaran-3': 'Pemasaran 3', 'otomotif-3': 'Otomotif 3',
    };
    const ALL_ROOM_IDS = ['public', 'announcement'].concat(CLASS_ROOM_IDS);

    const ACCOUNT_HINT_MESSAGES = [
        'Klik gembok ini untuk login 👉',
        'Login Google, cukup 1x klik 👉',
    ];

    let db = null;
    let currentUser = null;
    let isAdmin = false;
    let threadUnsub = null;
    let currentRoomId = null;
    let hintHandle = null;
    let hintIndex = 0;
    let unreadUnsubs = [];
    let accessibleRooms = [];
    let unreadMap = {}; // { roomId: count }
    let presenceUnsub = null;
    let presenceInterval = null;
    let presenceBeat = null;
    let currentPresenceUid = null;
    let presenceState = {}; // { uid: { name, room, ts } } (sudah disaring < 90 dtk)
    let presenceRaw = {};   // dokumen mentah terakhir dari snapshot

    const msgSel = (id) => '[data-msg-id="' + (window.CSS && CSS.escape ? CSS.escape(String(id)) : String(id)) + '"]';

    function roomMsgs(roomId) { return db.collection('rooms').doc(roomId).collection('messages'); }

    // Format: 14.35 · 6 Okt 26 (jam.menit · tanggal bulan tahun-2-digit)
    function msgTime(ts) {
        let d = new Date(Date.now());
        if (ts && typeof ts.toDate === 'function') d = ts.toDate();
        else if (ts instanceof Date) d = ts;
        else if (ts && ts.seconds) d = new Date(ts.seconds * 1000);
        else if (ts) d = new Date(ts);
        const p = (n) => String(n).padStart(2, '0');
        const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
        return p(d.getHours()) + '.' + p(d.getMinutes()) + ' · ' + d.getDate() + ' ' + mon[d.getMonth()] + ' ' + String(d.getFullYear()).slice(-2);
    }

    function setMsgTime(timeEl, msg) {
        timeEl.textContent = msgTime(msg.created_at);
        const tag = msg.edited_by_admin === true ? ' · diedit oleh admin' : (msg.edited_at !== undefined ? ' · diedit' : '');
        if (!tag) return;
        const span = document.createElement('span');
        span.className = 'chat-edited-tag';
        span.textContent = tag;
        timeEl.appendChild(span);
    }

    function cycleAccountHint(el) {
        if (!window.ScrambleFX) return;
        const text = ACCOUNT_HINT_MESSAGES[hintIndex % ACCOUNT_HINT_MESSAGES.length];
        hintIndex++;
        hintHandle = window.ScrambleFX.run(el, text, {
            perCharMs: 35, tickMs: 30, holdMs: 2600, loop: false,
            onDone: () => {
                if (currentUser) return; // login kejadian di tengah cycle, biarin handler login yang ambil alih
                hintHandle = setTimeout(() => cycleAccountHint(el), 2600);
            },
        });
    }

    function updateAccountHint() {
        const el = document.getElementById('chat-account-hint');
        if (!el || !window.ScrambleFX) return;
        stopAccountHint();

        if (currentUser) {
            const label = currentUser.email || currentUser.displayName || 'Akun tersambung';
            el.classList.remove('is-scrambling');
            el.classList.add('is-visible');
            el.classList.remove('is-identity');
            el.classList.add('is-signed');
            el.title = label;
            // rainbow nyala tepat saat huruf terakhir ter-lock (onDone), bukan timer tebakan
            hintHandle = window.ScrambleFX.run(el, label, {
                perCharMs: 60, tickMs: 35, holdMs: 0, loop: false,
                onDone: () => el.classList.add('is-identity'),
            });
        } else {
            el.classList.remove('is-identity', 'is-signed');
            el.classList.add('is-visible');
            el.removeAttribute('title');
            hintIndex = 0;
            cycleAccountHint(el);
        }
    }

    function stopAccountHint() {
        if (hintHandle) {
            if (typeof hintHandle.stop === 'function') hintHandle.stop();
            else clearTimeout(hintHandle);
            hintHandle = null;
        }
    }

    function showChatToast(msg) {
        let toast = document.getElementById('chatapp-toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'chatapp-toast';
            toast.className = 'chatapp-toast';
            document.getElementById('chat-view').appendChild(toast);
        }
        toast.textContent = msg;
        toast.classList.add('is-visible');
        clearTimeout(toast._hideTimer);
        toast._hideTimer = setTimeout(() => toast.classList.remove('is-visible'), 5000);
    }

    function pathToRoomId(pathname) {
        const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean); // ['chat', 'pemasaran', '1']
        if (parts.length <= 1) return null; // '/chat' saja = landing
        if (parts[1] === 'info') return 'info';
        if (parts[1] === 'public') return 'public';
        if (parts[1] === 'announcement') return 'announcement';
        if (parts.length === 3) {
            const id = parts[1] + '-' + parts[2];
            if (CLASS_ROOM_IDS.includes(id)) return id;
        }
        return 'unknown';
    }

    function isChatPath(pathname) {
        return pathname === '/chat' || pathname.startsWith('/chat/');
    }

    function teardownThread() {
        if (threadUnsub) threadUnsub();
        threadUnsub = null;
        currentRoomId = null;
        trackPresence();
    }

    function showRoomList() {
        document.getElementById('chat-room-list').hidden = false;
        document.getElementById('chat-room-placeholder').hidden = true;
        document.getElementById('chat-room-thread').hidden = true;
        teardownThread();
        if (currentUser) computeUnreadCounts();
        updateMyRooms();
        renderPoll();
    }

    function showPlaceholderText(msg) {
        document.getElementById('chat-room-list').hidden = true;
        document.getElementById('chat-room-thread').hidden = true;
        teardownThread();
        const box = document.getElementById('chat-room-placeholder');
        const text = document.getElementById('chat-room-placeholder-text');
        box.hidden = false;
        text.textContent = msg;
        const existingBtn = box.querySelector('.chat-request-btn');
        if (existingBtn) existingBtn.remove();
    }

    function canWriteToRoom(roomId) {
        if (roomId === 'public') return true;
        if (roomId === 'announcement') return isAdmin;
        return false; // room kelas: writable ditentukan eksplisit oleh renderClassRoomGate
    }

    function scrollThreadToBottom(el) {
        el.scrollTop = el.scrollHeight;
    }

    const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

    // Waktu kirim (ms) dari created_at; belum ada timestamp server (pesan lokal pending) = paling baru
    function msgMillis(msg) {
        const t = msg.created_at;
        if (t && typeof t.toMillis === 'function') return t.toMillis();
        if (t && t.seconds) return t.seconds * 1000;
        return Date.now();
    }

    function dayLabel(ms) {
        const d = new Date(ms), now = new Date(), yest = new Date(now);
        yest.setDate(now.getDate() - 1);
        const key = (x) => x.getFullYear() * 10000 + x.getMonth() * 100 + x.getDate();
        if (key(d) === key(now)) return 'Hari ini';
        if (key(d) === key(yest)) return 'Kemarin';
        return d.getDate() + ' ' + MONTHS_ID[d.getMonth()] + ' ' + String(d.getFullYear()).slice(-2);
    }

    // Sisipkan urut waktu kirim, lalu id.
    function insertSorted(container, el) {
        const items = container.querySelectorAll('.chat-thread-msg');
        let ref = null;
        for (let i = items.length - 1; i >= 0; i--) {
            const o = items[i];
            if (o._ts < el._ts || (o._ts === el._ts && o.dataset.msgId <= el.dataset.msgId)) break;
            ref = o;
        }
        container.insertBefore(el, ref);
    }

    function inOrder(el) {
        let p = el.previousElementSibling;
        while (p && !p.classList.contains('chat-thread-msg')) p = p.previousElementSibling;
        let n = el.nextElementSibling;
        while (n && !n.classList.contains('chat-thread-msg')) n = n.nextElementSibling;
        return (!p || p._ts <= el._ts) && (!n || n._ts >= el._ts);
    }

    // Bangun ulang pemisah tanggal (Hari ini / Kemarin / 6 Okt 26) di antara pesan
    function refreshDaySeparators(container) {
        container.querySelectorAll('.chat-day-sep').forEach((n) => n.remove());
        let last = '';
        container.querySelectorAll('.chat-thread-msg').forEach((el) => {
            const d = new Date(el._ts);
            const key = d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
            if (key === last) return;
            last = key;
            const sep = document.createElement('div');
            sep.className = 'chat-day-sep';
            sep.textContent = dayLabel(el._ts);
            container.insertBefore(sep, el);
        });
    }

    function setContent(el, raw) {
        const html = ChatFormat.toHtml(raw);
        el.querySelector('.chat-thread-msg-content').innerHTML = html;
        el.classList.toggle('has-embed', /chat-media|chat-yt-facade|drive-facade|maps-facade/.test(html));
    }

    // Hanya foto profil Google (https://lh*.googleusercontent.com) yang dirender; ukuran dinormalkan
    // ke satu URL per pengguna (=s64-c) supaya browser meng-cache dan memakainya ulang di semua pesan.
    function safeAvatar(u, size) {
        if (typeof u !== 'string' || u.length > 500) return '';
        if (!/^https:\/\/lh[0-9]\.googleusercontent\.com\//i.test(u)) return '';
        return u.replace(/=s\d+(-c)?$/i, '') + '=s' + size + '-c';
    }

    function avatarEl(msg, isOwn) {
        const label = String(msg.display_name || 'Anonim').trim() || 'Anonim';
        const wrap = document.createElement('span');
        wrap.className = 'chat-avatar';
        wrap.setAttribute('aria-hidden', 'true');
        let hue = 0;
        const seed = String(msg.user_id || label);
        for (let i = 0; i < seed.length; i++) hue = (hue * 31 + seed.charCodeAt(i)) % 360;
        wrap.style.setProperty('--av-h', String(hue));
        wrap.textContent = Array.from(label)[0].toUpperCase();
        // Pesan lama tanpa photo_url: untuk pesan sendiri pakai foto akun yang sedang login
        const url = safeAvatar(msg.photo_url || (isOwn && currentUser ? currentUser.photoURL : ''), 64);
        if (url) {
            const img = document.createElement('img');
            img.alt = '';
            img.loading = 'lazy';
            img.decoding = 'async';
            img.referrerPolicy = 'no-referrer';
            img.onerror = () => img.remove(); // gagal muat -> huruf inisial tetap tampil
            img.src = url;
            wrap.appendChild(img);
        }
        return wrap;
    }

    function buildMessageEl(msg) {
        const isOwn = !!(currentUser && msg.user_id === currentUser.uid);
        const el = document.createElement('div');
        el.className = 'chat-thread-msg' + (isOwn ? ' is-own' : '');
        el.dataset.msgId = msg.id;
        el._raw = msg.content;
        el._ts = msgMillis(msg);

        const name = document.createElement('span');
        name.className = 'chat-thread-msg-name';
        name.textContent = msg.user_email || (isOwn && currentUser && currentUser.email) || msg.display_name || 'Anonim';

        const content = document.createElement('span');
        content.className = 'chat-thread-msg-content chat-text';

        const time = document.createElement('span');
        time.className = 'chat-thread-msg-time';
        setMsgTime(time, msg);

        const head = document.createElement('div');
        head.className = 'chat-thread-msg-head';
        head.appendChild(avatarEl(msg, isOwn));
        head.appendChild(name);
        el.appendChild(head);
        el.appendChild(content);
        el.appendChild(time);
        setContent(el, msg.content);

        if (isOwn) {
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'chat-thread-msg-edit';
            edit.title = 'Edit pesan';
            edit.innerHTML = '<i class="fa-solid fa-pen"></i>';
            edit.onclick = () => startEdit(el);
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'chat-thread-msg-del';
            del.title = 'Hapus pesan';
            del.innerHTML = '<i class="fa-solid fa-trash"></i>';
            del.onclick = () => deleteMessage(msg.id, el);
            el.appendChild(edit);
            el.appendChild(del);
        }
        return el;
    }

    function appendMessageEl(container, msg) {
        insertSorted(container, buildMessageEl(msg));
        const items = container.querySelectorAll('.chat-thread-msg');
        for (let i = 0; i < items.length - 200; i++) items[i].remove();
    }

    // Muat awal (belum ada pesan): urutkan lalu tempel sekali lewat fragment, bukan O(n²) insertSorted
    function appendMessagesBatch(container, msgs) {
        const els = msgs.map(buildMessageEl).sort((a, b) => a._ts - b._ts ||
            (a.dataset.msgId < b.dataset.msgId ? -1 : a.dataset.msgId > b.dataset.msgId ? 1 : 0));
        const frag = document.createDocumentFragment();
        els.forEach((el) => frag.appendChild(el));
        container.appendChild(frag);
        const items = container.querySelectorAll('.chat-thread-msg');
        for (let i = 0; i < items.length - 200; i++) items[i].remove();
    }

    // Dokumen 'modified': isi diedit atau created_at server terisi.
    function updateMessageEl(container, msg) {
        const el = container.querySelector(msgSel(msg.id));
        if (!el) return;
        el._raw = msg.content;
        if (!el.classList.contains('is-editing')) setContent(el, msg.content);
        setMsgTime(el.querySelector('.chat-thread-msg-time'), msg);
        el._ts = msgMillis(msg);
        if (!inOrder(el)) { el.remove(); insertSorted(container, el); }
        refreshDaySeparators(container);
        ChatFormat.observe(container);
    }

    function endEdit(el) {
        const box = el.querySelector('.chat-edit-box');
        if (box) box.remove();
        el.querySelector('.chat-thread-msg-content').hidden = false;
        el.classList.remove('is-editing');
    }

    // Edit inline: hanya pemilik pesan (rules Firestore juga memaksa user_id == auth.uid)
    function startEdit(el) {
        if (el.classList.contains('is-editing')) return;
        const id = el.dataset.msgId, roomId = currentRoomId;
        el.classList.add('is-editing');
        el.querySelector('.chat-thread-msg-content').hidden = true;

        const box = document.createElement('div');
        box.className = 'chat-edit-box';
        const ta = document.createElement('textarea');
        ta.className = 'chat-edit-input';
        ta.maxLength = 2048;
        ta.rows = 3;
        ta.value = el._raw || '';
        const row = document.createElement('div');
        row.className = 'chat-edit-actions';
        const save = document.createElement('button');
        save.type = 'button';
        save.className = 'chat-edit-save';
        save.textContent = 'Simpan';
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'chat-edit-cancel';
        cancel.textContent = 'Batal';
        row.appendChild(save);
        row.appendChild(cancel);
        box.appendChild(ta);
        box.appendChild(row);
        el.insertBefore(box, el.querySelector('.chat-thread-msg-time'));
        ta.focus();

        const doSave = async () => {
            const text = ta.value.trim().slice(0, 2048);
            if (!text) { showChatToast('Pesan tidak boleh kosong.'); return; }
            if (text === el._raw) { endEdit(el); return; }
            const bad = ChatFormat.validateEmbeds(text);
            if (bad) { showChatToast('Format .' + bad + ' tak didukung — edit tidak disimpan.'); return; }
            save.disabled = true;
            try {
                await roomMsgs(roomId).doc(id).update({
                    content: text,
                    edited_at: firebase.firestore.FieldValue.serverTimestamp(),
                    edited_by_admin: firebase.firestore.FieldValue.delete(),
                });
                el._raw = text;
                setContent(el, text);
                endEdit(el);
                ChatFormat.observe(el.parentElement);
            } catch (e) {
                save.disabled = false;
                showChatToast(e.code === 'permission-denied' ? 'Tidak bisa mengedit pesan ini.' : 'Gagal menyimpan edit.');
            }
        };
        save.onclick = doSave;
        cancel.onclick = () => endEdit(el);
        ta.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); doSave(); }
            else if (e.key === 'Escape') endEdit(el);
        });
    }

    function removeMessageEl(container, id) {
        const el = container.querySelector(msgSel(id));
        if (el) el.remove();
        refreshDaySeparators(container);
        if (!container.querySelector('.chat-thread-msg')) {
            container.innerHTML = '<p class="chat-thread-empty">Belum ada pesan.</p>';
        }
    }

    async function deleteMessage(id, el) {
        if (!db || !currentUser) return;
        if (!window.confirm('Hapus pesan ini?')) return;
        el.classList.add('is-deleting');
        try {
            await roomMsgs(currentRoomId).doc(id).delete();
            // penghapusan visual final ditangani listener onSnapshot (lihat openThread)
        } catch (e) {
            el.classList.remove('is-deleting');
            showChatToast('Gagal hapus pesan: ' + (e.message || e.code));
        }
    }

    async function openThread(roomId, writableOverride) {
        document.getElementById('chat-room-list').hidden = true;
        document.getElementById('chat-room-placeholder').hidden = true;
        document.getElementById('chat-room-thread').hidden = false;

        document.getElementById('chat-thread-title').textContent = ROOM_LABELS[roomId] || roomId;
        renderOnlineBadges();
        const list = document.getElementById('chat-thread-messages');
        const form = document.getElementById('chat-thread-form');
        const note = document.getElementById('chat-thread-readonly-note');
        const existingBtn = note.parentElement.querySelector('.chat-request-btn');
        if (existingBtn) existingBtn.remove();

        const writable = writableOverride !== undefined ? writableOverride : canWriteToRoom(roomId);
        form.hidden = !writable;
        note.hidden = writable;
        const gear = document.getElementById('chat-settings-btn');
        gear.hidden = !currentUser; // semua room (read/write), wajib login
        if (!currentUser) { document.getElementById('chat-settings-panel').hidden = true; gear.classList.remove('on'); }
        if (!writable) {
            note.textContent = roomId === 'announcement'
                ? 'Hanya admin yang bisa mengirim pesan di Pengumuman.'
                : 'Kamu tidak punya akses tulis di ruang ini — cuma bisa baca.';
        }

        markRoomRead(roomId);

        if (currentRoomId === roomId && threadUnsub) return; // sudah kebuka, cuma toggle permission
        teardownThread();
        currentRoomId = roomId;
        trackPresence();

        list.innerHTML = '<p class="chat-thread-loading">Memuat pesan...</p>';

        threadUnsub = roomMsgs(roomId).orderBy('created_at', 'desc').limit(100).onSnapshot((snap) => {
            if (currentRoomId !== roomId || !threadUnsub) return;
            // Diukur sebelum DOM berubah: auto-scroll hanya bila pembaca memang di dasar (tidak menyeret saat membaca riwayat)
            const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 150;
            if (list.querySelector('.chat-thread-loading') || list.querySelector('.chat-thread-empty')) list.innerHTML = '';
            const firstLoad = !list.querySelector('.chat-thread-msg');
            snap.docChanges().forEach((c) => {
                if (c.type === 'removed') removeMessageEl(list, c.doc.id);
                else if (c.type === 'modified') updateMessageEl(list, { id: c.doc.id, ...c.doc.data() });
            });
            const added = snap.docChanges().filter((c) => c.type === 'added')
                .map((c) => ({ id: c.doc.id, ...c.doc.data() }));
            if (firstLoad && added.length > 1) appendMessagesBatch(list, added);
            else added.forEach((m) => appendMessageEl(list, m));
            refreshDaySeparators(list);
            ChatFormat.observe(list);
            if (added.length) {
                const mine = !!currentUser && added.some((m) => m.user_id === currentUser.uid);
                if (firstLoad || nearBottom || mine) scrollThreadToBottom(list);
                markRoomRead(roomId);
            }
            if (!snap.docs.length && !list.children.length) list.innerHTML = '<p class="chat-thread-empty">Belum ada pesan.</p>';
        }, (err) => {
            if (currentRoomId !== roomId) return;
            list.innerHTML = '<p class="chat-thread-empty">Gagal memuat pesan' +
                (err && err.code === 'permission-denied' ? ', atau kamu tidak punya akses.' : '') + '.</p>';
        });
    }

    let sendSkip = 0, sendSkipUid = null; // tingkat varian yang terakhir berhasil, per user

    async function sendMessage(roomId, content) {
        const text = content.trim().slice(0, 2048);
        if (!db || !currentUser || !text) return;
        const doc = {
            room_id: roomId, user_id: currentUser.uid,
            display_name: (currentUser.displayName || 'Anonim').slice(0, 60),
            content: text, created_at: firebase.firestore.FieldValue.serverTimestamp(),
        };
        const photo = safeAvatar(currentUser.photoURL, 64);
        const email = currentUser.email ? String(currentUser.email).slice(0, 120) : '';
        // Tangga fallback: rules lama menolak field tambahan (user_email / photo_url) -> turunkan bertahap
        const variants = [];
        if (photo && email) variants.push({ photo_url: photo, user_email: email });
        if (email) variants.push({ user_email: email });
        if (photo) variants.push({ photo_url: photo });
        variants.push({});
        let err = null;
        const start = sendSkipUid === currentUser.uid ? Math.min(sendSkip, variants.length - 1) : 0;
        for (let k = start; k < variants.length; k++) {
            try {
                await roomMsgs(roomId).add({ ...doc, ...variants[k] });
                sendSkip = k; sendSkipUid = currentUser.uid;
                return;
            } catch (e) {
                err = e;
                if (e.code !== 'permission-denied') break;
            }
        }
        showChatToast(err && err.code === 'permission-denied' ? 'Tidak punya akses tulis di ruang ini.' : 'Gagal kirim pesan.');
    }

    function accessRequestDocId(uid, roomId) { return uid + '_' + roomId; }

    async function loadAccess() {
        accessibleRooms = ['public', 'announcement'];
        if (isAdmin) { accessibleRooms = ALL_ROOM_IDS.slice(); return; }
        try {
            const s = await db.collection('room_members').where('user_id', '==', currentUser.uid).get();
            s.forEach((d) => { const r = d.data().room_id; if (CLASS_ROOM_IDS.includes(r)) accessibleRooms.push(r); });
        } catch (e) { /* biarin: cuma public & announcement */ }
    }

    async function renderClassRoomGate(roomId) {
        if (isAdmin) { await openThread(roomId, true); return; }
        const uid = currentUser.uid, docId = accessRequestDocId(uid, roomId);
        const [memSnap, reqSnap, others] = await Promise.all([
            db.collection('room_members').doc(docId).get().catch(() => null),
            db.collection('room_access_requests').doc(docId).get().catch(() => null),
            db.collection('room_access_requests').where('user_id', '==', uid)
                .where('status', 'in', ['pending', 'approved']).get().catch(() => ({ docs: [] })),
        ]);
        if (memSnap && memSnap.exists) {
            if (!accessibleRooms.includes(roomId)) { accessibleRooms.push(roomId); setupUnreadChannel(); }
            await openThread(roomId, true);
            return;
        }
        if (readPolicy === 'open') {
            await openThread(roomId, false);
            document.getElementById('chat-thread-readonly-note').textContent = 'Mode baca terbuka (hasil voting): kamu bisa membaca, tapi hanya anggota kelas yang bisa menulis.';
            return;
        }
        const status = reqSnap && reqSnap.exists ? reqSnap.data().status : null;
        const elsewhere = others.docs.some((d) => d.data().room_id !== roomId);
        showAccessGate(roomId, status, elsewhere);
    }

    function showAccessGate(roomId, status, elsewhere) {
        const label = ROOM_LABELS[roomId];
        const text = status === 'pending' ? 'Permintaan akses ke "' + label + '" menunggu persetujuan admin.'
            : elsewhere ? 'Kamu sudah aktif/mengajukan di kelas lain, jadi room ini terkunci.'
            : status === 'rejected' ? 'Permintaan akses ke "' + label + '" ditolak admin. Kamu bisa minta ulang.'
            : 'Ruang ini khusus anggota kelas. Ajukan akses ke admin.';
        showPlaceholderText(text);
        if (status === 'pending' || elsewhere) return;
        const box = document.getElementById('chat-room-placeholder');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chat-back-btn chat-request-btn';
        btn.style.marginTop = '12px';
        btn.textContent = 'Minta Akses ke Kelas Ini';
        btn.onclick = async () => {
            btn.disabled = true;
            btn.textContent = 'Mengirim...';
            try {
                await db.collection('room_access_requests').doc(accessRequestDocId(currentUser.uid, roomId)).set({
                    user_id: currentUser.uid, room_id: roomId, status: 'pending',
                    user_name: currentUser.displayName || '', user_email: currentUser.email || '',
                    requested_at: firebase.firestore.FieldValue.serverTimestamp(),
                });
                showChatToast('Permintaan terkirim, tunggu persetujuan admin.');
                refreshRoomStatuses();
                showAccessGate(roomId, 'pending', false);
            } catch (e) {
                showChatToast('Gagal mengirim permintaan.');
                btn.textContent = 'Minta Akses ke Kelas Ini';
                btn.disabled = false;
            }
        };
        box.appendChild(btn);
    }

    async function enterRoom(roomId) {
        if (roomId === 'unknown') {
            showPlaceholderText('Room tidak ditemukan.');
            return;
        }
        if (!currentUser) {
            showPlaceholderText('Masuk dengan Google dulu untuk mengakses "' + (ROOM_LABELS[roomId] || roomId) + '".');
            return;
        }
        if (!db) {
            showPlaceholderText('Layanan chat belum siap, coba lagi sebentar.');
            return;
        }
        if (roomId === 'public' || roomId === 'announcement') {
            document.getElementById('chat-room-placeholder').hidden = true;
            await openThread(roomId);
            return;
        }
        await renderClassRoomGate(roomId);
    }

    function showInfo() {
        document.getElementById('chat-room-list').hidden = true;
        document.getElementById('chat-room-placeholder').hidden = true;
        document.getElementById('chat-room-thread').hidden = true;
        teardownThread();
        const term = window.location.hash === '#term' ? document.getElementById('term') : null;
        if (term) { term.open = true; requestAnimationFrame(() => term.scrollIntoView()); }
        else window.scrollTo(0, 0);
    }

    function render() {
        const chatView = document.getElementById('chat-view');
        if (!chatView) return;
        const roomId = pathToRoomId(window.location.pathname);
        const info = document.getElementById('chat-info-view');
        if (info) info.hidden = roomId !== 'info';
        document.documentElement.classList.toggle('chat-lock', !!roomId && roomId !== 'info' && roomId !== 'unknown');
        document.documentElement.classList.toggle('chat-info-open', roomId === 'info');
        document.querySelectorAll('.chat-room-item[data-room]').forEach((a) => a.classList.toggle('is-active', a.dataset.room === roomId));
        if (roomId === 'info') { showInfo(); return; }
        if (!roomId) showRoomList();
        else enterRoom(roomId);
    }

    function navigate(path) {
        if (window.location.pathname === path) { render(); return; }
        window.history.pushState({}, '', path);
        render();
    }

    function bindNav() {
        document.getElementById('chat-room-list').addEventListener('click', (e) => {
            const item = e.target.closest('.chat-room-item');
            if (!item) return;
            e.preventDefault();
            navigate(item.getAttribute('href'));
        });

        const onlineTotalBtn = document.getElementById('chatapp-online-total');
        if (onlineTotalBtn) {
            onlineTotalBtn.addEventListener('click', () => {
                const listEl = document.getElementById('chatapp-online-list');
                if (listEl) { listEl.hidden = !listEl.hidden; if (!listEl.hidden) renderGlobalOnlineWidget(); }
            });
        }

        const notifBtn = document.getElementById('chat-notif-btn');
        if (notifBtn) notifBtn.addEventListener('click', toggleNotif);

        // Link footer ke Info: kalau sudah di halaman Info, blok dan beri pesan sistem
        document.addEventListener('click', (e) => {
            const a = e.target.closest('.chat-footer-link[href="/chat/info"]');
            if (!a) return;
            e.preventDefault();
            if (pathToRoomId(window.location.pathname) === 'info') showChatToast('Sistem: Anda sudah berada di sini (Info, Aturan & Privasi).');
            else navigate('/chat/info');
        });

        document.getElementById('chat-back-btn').addEventListener('click', () => navigate('/chat'));
        document.getElementById('chat-thread-back-btn').addEventListener('click', () => navigate('/chat'));
        const infoBack = document.getElementById('chat-info-back-btn');
        if (infoBack) infoBack.addEventListener('click', () => navigate('/chat'));

        // Roda gigi (semua room, wajib login): teks 80-150%, facade/embed 90-250%, tema
        const gear = document.getElementById('chat-settings-btn');
        const panel = document.getElementById('chat-settings-panel');
        const tRange = document.getElementById('chat-font-range');
        const eRange = document.getElementById('chat-embed-range');
        const syncSettings = () => {
            tRange.value = ChatPrefs.scale;
            eRange.value = ChatPrefs.embedScale;
            document.getElementById('chat-font-val').textContent = ChatPrefs.scale + '%';
            document.getElementById('chat-embed-val').textContent = ChatPrefs.embedScale + '%';
            panel.querySelectorAll('[data-media-pref]').forEach((c) => { c.checked = !!window.MediaPrefs[c.dataset.mediaPref]; });
            panel.querySelectorAll('[data-theme-opt]').forEach((b) => b.classList.toggle('on', b.dataset.themeOpt === ChatPrefs.theme));
        };
        const closePanel = () => { panel.hidden = true; gear.classList.remove('on'); };
        gear.addEventListener('click', (e) => {
            e.stopPropagation();
            panel.hidden = !panel.hidden;
            gear.classList.toggle('on', !panel.hidden);
            if (!panel.hidden) syncSettings();
        });
        document.addEventListener('click', (e) => {
            if (!panel.hidden && !panel.contains(e.target) && !gear.contains(e.target)) closePanel();
        });
        tRange.addEventListener('input', () => { ChatPrefs.setScale(Number(tRange.value)); syncSettings(); });
        eRange.addEventListener('input', () => { ChatPrefs.setEmbedScale(Number(eRange.value)); syncSettings(); });
        // Pengaturan media memakai key localStorage yang sama dengan beranda (sinkron otomatis)
        panel.addEventListener('change', (e) => {
            const c = e.target.closest('[data-media-pref]');
            if (!c) return;
            window.MediaPrefs.set(c.dataset.mediaPref, c.checked);
            showChatToast('Pengaturan media disimpan. Berlaku untuk media yang tampil berikutnya.');
        });
        window.addEventListener('mediaprefs', () => { if (!panel.hidden) syncSettings(); });
        panel.addEventListener('click', (e) => {
            const f = e.target.closest('[data-font]');
            if (f) { ChatPrefs.setScale(ChatPrefs.scale + (f.dataset.font === '+' ? 5 : -5)); syncSettings(); return; }
            const m = e.target.closest('[data-embed]');
            if (m) { ChatPrefs.setEmbedScale(ChatPrefs.embedScale + (m.dataset.embed === '+' ? 10 : -10)); syncSettings(); return; }
            const t = e.target.closest('[data-theme-opt]');
            if (t) { ChatPrefs.setTheme(t.dataset.themeOpt); syncSettings(); return; }
            if (e.target.closest('[data-prefs-reset]')) { ChatPrefs.reset(); syncSettings(); }
        });

        const form = document.getElementById('chat-thread-form');
        const input = document.getElementById('chat-thread-input');
        const grow = () => { input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px'; };
        input.addEventListener('input', grow);
        input.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                if (form.requestSubmit) form.requestSubmit();
                else form.dispatchEvent(new Event('submit', { cancelable: true }));
            }
        });

        // Sisip pasangan simbol di sekitar teks terpilih (atau placeholder kalau belum memilih)
        const wrap = (before, after, placeholder) => {
            input.focus();
            const start = input.selectionStart, end = input.selectionEnd, val = input.value;
            const sel = val.slice(start, end) || placeholder;
            input.value = val.slice(0, start) + before + sel + after + val.slice(end);
            input.setSelectionRange(start + before.length, start + before.length + sel.length);
            grow();
        };
        document.getElementById('chat-format-bar').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-fmt]');
            if (!btn) return;
            switch (btn.dataset.fmt) {
                case 'bold': wrap('*', '*', 'tebal'); break;
                case 'underline': wrap('_', '_', 'garis bawah'); break;
                case 'strike': wrap('~', '~', 'coret'); break;
                case 'quote-inline': wrap('"', '"', 'kutip'); break;
                case 'link': wrap('[', '](https://)', 'teks link'); break;
                case 'media': wrap('[', ']{https://}', 'alt gambar-video-Display'); break;
                case 'info': {
                    const help = document.getElementById('chat-format-help');
                    help.hidden = !help.hidden;
                    btn.classList.toggle('on', !help.hidden);
                    break;
                }
            }
        });

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            if (!currentRoomId) return;
            const value = input.value;
            if (!value.trim()) return;
            const bad = ChatFormat.validateEmbeds(value);
            if (bad) { showChatToast('Format .' + bad + ' tak didukung — pesan tidak dikirim.'); return; }
            input.value = '';
            input.style.height = '';
            sendMessage(currentRoomId, value);
        });

        window.addEventListener('popstate', render);

        document.getElementById('chat-account-btn').addEventListener('click', async () => {
            if (!db || !window.AuthHelper) return;
            if (currentUser) {
                openLogoutModal();
            } else {
                try {
                    await window.AuthHelper.signIn();
                } catch (err) {
                    const msg = window.AuthHelper.authErrorMessage(err);
                    if (msg) showChatToast(msg);
                }
            }
        });
    }

    function accountGlyph(name) {
        const i = document.createElement('i');
        i.className = 'fa-solid ' + name;
        i.setAttribute('aria-hidden', 'true');
        return i;
    }

    function updateAccountIcon() {
        const iconEl = document.getElementById('chat-account-icon');
        const greetEl = document.getElementById('chat-room-greeting');
        if (!iconEl) return;
        const btnEl = iconEl.closest('.chat-account-btn');
        if (btnEl) btnEl.classList.toggle('is-signed', !!currentUser);
        if (currentUser && /^https:\/\//i.test(currentUser.photoURL || '')) {
            iconEl.classList.remove('is-locked');
            const img = document.createElement('img');
            img.src = currentUser.photoURL;
            img.alt = 'Akun';
            img.referrerPolicy = 'no-referrer';
            iconEl.replaceChildren(img);
        } else if (currentUser) {
            iconEl.classList.remove('is-locked');
            iconEl.replaceChildren(accountGlyph('fa-user'));
        } else {
            iconEl.classList.add('is-locked');
            iconEl.replaceChildren(accountGlyph('fa-lock'));
        }
        if (greetEl) {
            if (currentUser) {
                const firstName = (currentUser.displayName || '').split(' ')[0] || 'Sobat NUFA';
                greetEl.textContent = 'Selamat datang di obrolan NufaBase, ' + firstName + ' 🖐️\nMasih dalam tahap pengembangan (Beta).\nTips: ganti nama di akun Google kamu, nama di sini otomatis ikut berubah.';
                greetEl.hidden = false;
            } else {
                greetEl.hidden = true;
            }
        }
        renderNotifBtn();
        updateAccountHint();
    }

    function refreshRoomStatuses() {
        if (!db || !currentUser) {
            document.querySelectorAll('.chat-room-status').forEach((el) => {
                el.textContent = 'Masuk untuk minta akses';
                el.removeAttribute('data-state');
            });
            return;
        }
        if (isAdmin) { // admin sudah punya akses baca & tulis ke semua ruang
            document.querySelectorAll('.chat-room-status').forEach((el) => { el.textContent = 'Akses penuh'; el.setAttribute('data-state', 'approved'); });
            return;
        }
        db.collection('room_access_requests')
            .where('user_id', '==', currentUser.uid)
            .get()
            .then((snap) => {
                const byRoom = {};
                snap.docs.forEach((doc) => { const r = doc.data(); byRoom[r.room_id] = r.status; });
                document.querySelectorAll('.chat-room-status').forEach((el) => {
                    const status = byRoom[el.getAttribute('data-status')];
                    if (!status) {
                        el.textContent = 'Belum diminta';
                        el.removeAttribute('data-state');
                    } else if (status === 'pending') {
                        el.textContent = 'Menunggu persetujuan';
                        el.setAttribute('data-state', 'pending');
                    } else if (status === 'approved') {
                        el.textContent = el.closest('#chat-room-mine') ? 'Kelasmu' : 'Disetujui';
                        el.setAttribute('data-state', 'approved');
                    } else {
                        el.textContent = 'Ditolak';
                        el.setAttribute('data-state', 'rejected');
                    }
                });
            })
            .catch(() => {});
    }

    function lastReadStorageKey() {
        return currentUser ? 'chatLastRead:' + currentUser.uid : null;
    }

    function getLastReadMap() {
        const key = lastReadStorageKey();
        if (!key) return {};
        try { return JSON.parse(localStorage.getItem(key) || '{}'); } catch (e) { return {}; }
    }

    function setLastReadMap(map) {
        const key = lastReadStorageKey();
        if (!key) return;
        try { localStorage.setItem(key, JSON.stringify(map)); } catch (e) { /* storage penuh/diblok, abaikan */ }
    }

    function markRoomRead(roomId) {
        if (!currentUser) return;
        const map = getLastReadMap();
        map[roomId] = new Date().toISOString();
        setLastReadMap(map);
        unreadMap[roomId] = 0;
        renderUnreadBadges();
    }

    function roomIdToPath(roomId) {
        if (roomId === 'public' || roomId === 'announcement') return '/chat/' + roomId;
        const idx = roomId.lastIndexOf('-');
        return '/chat/' + roomId.slice(0, idx) + '/' + roomId.slice(idx + 1);
    }

    function notifyServiceWorkerBadge(count) {
        if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return;
        try {
            navigator.serviceWorker.controller.postMessage({ type: 'SET_UNREAD_BADGE', payload: { count: count } });
        } catch (e) { /* SW belum siap, abaikan */ }
    }

    function renderUnreadBadges() {
        let total = 0;
        ALL_ROOM_IDS.forEach((roomId) => {
            const badge = document.querySelector('[data-unread="' + roomId + '"]');
            const count = unreadMap[roomId] || 0;
            total += count;
            if (badge) {
                badge.textContent = count > 99 ? '99+' : String(count);
                badge.hidden = count === 0;
            }
        });
        const dot = document.getElementById('nav-chat-unread-dot');
        if (dot) dot.hidden = total === 0;
        notifyServiceWorkerBadge(total);
    }

    async function countUnread(roomId, sinceDate) {
        try {
            const snap = await roomMsgs(roomId).where('created_at', '>', sinceDate).limit(100).get();
            return snap.size || 0;
        } catch (e) { return 0; }
    }

    async function computeUnreadCounts() {
        if (!db || !currentUser) return;
        const rooms = accessibleRooms.slice();
        const map = getLastReadMap();
        if (!Object.keys(map).length) {
            // baru pertama kali: jangan hitung histori lama sebagai unread
            const now = new Date().toISOString();
            rooms.forEach((id) => { map[id] = now; });
            setLastReadMap(map);
        }
        const counts = await Promise.all(
            rooms.map((id) => countUnread(id, new Date(map[id] || '1970-01-01T00:00:00Z')))
        );
        rooms.forEach((id, i) => { unreadMap[id] = counts[i]; });
        renderUnreadBadges();
    }

    // Satu tombol bel untuk semua ruang; notifikasi di-collapse jadi satu (tag sama)
    const K_NOTIF = 'nufa_chat_notif_all';
    function notifOn() {
        if (!('Notification' in window) || Notification.permission !== 'granted') return false;
        let v = null;
        try { v = localStorage.getItem(K_NOTIF); } catch (e) { /* storage diblok */ }
        return v !== 'off';
    }

    function renderNotifBtn() {
        const b = document.getElementById('chat-notif-btn');
        if (!b) return;
        const on = notifOn();
        b.hidden = !currentUser || !('Notification' in window);
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
        b.title = on ? 'Notifikasi menyala untuk semua ruang' : 'Notifikasi mati';
        b.innerHTML = '<i class="fa-solid fa-bell' + (on ? '' : '-slash') + '"></i>';
    }

    async function toggleNotif() {
        if (notifOn()) {
            try { localStorage.setItem(K_NOTIF, 'off'); } catch (e) { /* abaikan */ }
            showChatToast('Notifikasi chat dimatikan.');
        } else {
            if (Notification.permission === 'default') await Notification.requestPermission().catch(() => {});
            if (Notification.permission === 'granted') {
                try { localStorage.setItem(K_NOTIF, 'on'); } catch (e) { /* abaikan */ }
                showChatToast('Notifikasi menyala untuk semua ruang chat.');
            } else {
                showChatToast('Izin notifikasi ditolak. Aktifkan lewat pengaturan browser.');
            }
        }
        renderNotifBtn();
    }

    function maybeNotify(msg) {
        if (!notifOn()) return;
        try {
            const body = window.ChatFormat ? ChatFormat.toPlainText(msg.content) : msg.content;
            const n = new Notification('Chat NUFABASE', {
                body: (ROOM_LABELS[msg.room_id] || msg.room_id) + ' • ' + (msg.display_name || 'Pesan baru') + ': ' + body,
                icon: '/appcover.jpg',
                tag: 'nufa-chat-all',
                renotify: true,
            });
            n.onclick = () => {
                window.focus();
                navigate(roomIdToPath(msg.room_id));
                n.close();
            };
        } catch (e) { /* browser nolak/gak dukung, abaikan */ }
    }

    // Kelas yang sudah disetujui naik ke kotak "Kelasmu" dengan animasi FLIP (tiap masuk/akses chat)
    function placeHome(el) {
        const idx = CLASS_ROOM_IDS.indexOf(el.dataset.room);
        const next = Array.from(el._home.querySelectorAll('.chat-room-item'))
            .find((x) => CLASS_ROOM_IDS.indexOf(x.dataset.room) > idx);
        el._home.insertBefore(el, next || null);
    }

    // Setelah naik ke kotak Kelasmu, label hijau "Disetujui" berganti "Kelasmu"
    function syncMineLabels() {
        document.querySelectorAll('.chat-room-item-class .chat-room-status[data-state="approved"]').forEach((s) => {
            s.textContent = s.closest('#chat-room-mine') ? 'Kelasmu' : 'Disetujui';
        });
    }

    function updateMyRooms() {
        const box = document.getElementById('chat-room-mine'), list = document.getElementById('chat-room-list');
        if (!box || !list || !list.getClientRects().length) return; // daftar belum terlihat: ditunda sampai showRoomList
        const want = currentUser && !isAdmin ? CLASS_ROOM_IDS.filter((id) => accessibleRooms.includes(id)) : [];
        const moves = Array.from(document.querySelectorAll('.chat-room-item-class'))
            .filter((el) => (el.parentElement === box) !== want.includes(el.dataset.room));
        if (!moves.length) return;
        const info = document.querySelector('.chat-info-link'); // link Info sudah ada di footer: slotnya diganti kotak Kelasmu
        const all = Array.from(document.querySelectorAll('.chat-room-item')).filter((el) => el !== info);
        const first = new Map(all.map((el) => [el, el.getBoundingClientRect().top]));
        moves.forEach((el) => {
            if (!el._home) el._home = el.parentElement;
            if (want.includes(el.dataset.room)) box.appendChild(el); else placeHome(el);
        });
        box.hidden = !box.querySelector('.chat-room-item');
        if (info) info.hidden = !box.hidden;
        document.querySelectorAll('.chat-room-group:not(.chat-room-mine)').forEach((g) => { g.hidden = !g.querySelector('.chat-room-item'); });
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) { syncMineLabels(); return; }
        all.forEach((el) => {
            const dy = first.get(el) - el.getBoundingClientRect().top;
            if (!dy) return;
            el.style.transition = 'none';
            el.style.transform = 'translateY(' + dy + 'px)';
        });
        const rising = moves.filter((el) => want.includes(el.dataset.room));
        rising.forEach((el) => el.classList.add('is-rising')); // naik di atas item lain (menimpa Info)
        void list.offsetWidth; // paksa reflow supaya transisi jalan
        all.forEach((el) => {
            if (!el.style.transform) return;
            el.style.transition = 'transform 0.55s cubic-bezier(0.22, 1, 0.36, 1)';
            el.style.transform = '';
            setTimeout(() => { el.style.transition = ''; }, 650);
        });
        setTimeout(syncMineLabels, 560);
        setTimeout(() => rising.forEach((el) => {
            el.classList.remove('is-rising');
            el.classList.add('is-promoted');
            setTimeout(() => el.classList.remove('is-promoted'), 1300);
        }), 560);
    }

    function teardownUnreadChannel() {
        unreadUnsubs.forEach((u) => u());
        unreadUnsubs = [];
    }

    // Satu listener per room yang boleh diakses, hanya pesan setelah login
    function setupUnreadChannel() {
        teardownUnreadChannel();
        if (!db || !currentUser) return;
        const uid = currentUser.uid, startTs = new Date();
        unreadUnsubs = accessibleRooms.map((roomId) =>
            roomMsgs(roomId).where('created_at', '>', startTs).onSnapshot((snap) => {
                snap.docChanges().forEach((change) => {
                    if (change.type !== 'added') return;
                    const msg = change.doc.data();
                    if (msg.user_id === uid || roomId === currentRoomId) return;
                    unreadMap[roomId] = (unreadMap[roomId] || 0) + 1;
                    renderUnreadBadges();
                    maybeNotify({ room_id: roomId, display_name: msg.display_name, content: msg.content });
                });
            }, () => {})
        );
    }

    // ── presence: 1 channel global (bukan 8 channel per-room — lebih hemat
    //    koneksi, penting buat device/koneksi low-end). Tiap user nge-track
    //    { name, room }; room null = lagi di hub /chat, bukan di room manapun.
    function computeOnlineCounts() {
        const counts = {};
        Object.values(presenceState).forEach((entry) => {
            if (entry && entry.room) counts[entry.room] = (counts[entry.room] || 0) + 1;
        });
        return counts;
    }

    function renderOnlineBadges() {
        const counts = computeOnlineCounts();
        ALL_ROOM_IDS.forEach((roomId) => {
            const count = counts[roomId] || 0;
            const item = document.querySelector('.chat-room-item[data-room="' + roomId + '"]');
            if (item) {
                let badge = item.querySelector('.chat-room-online');
                if (!badge) {
                    badge = document.createElement('span');
                    badge.className = 'chat-room-online';
                    item.insertBefore(badge, item.querySelector('.chat-room-sub, .chat-room-status') || null);
                }
                badge.textContent = count + ' online';
                badge.hidden = count === 0;
            }
            if (roomId === currentRoomId) {
                const threadBadge = document.getElementById('chat-thread-online');
                if (threadBadge) {
                    threadBadge.textContent = count + ' online';
                    threadBadge.hidden = count === 0;
                }
            }
        });
        renderGlobalOnlineWidget();
    }

    function renderGlobalOnlineWidget() {
        const totalEl = document.getElementById('chatapp-online-total');
        if (!totalEl) return;
        const entries = Object.values(presenceState);
        const countEl = totalEl.querySelector('.chatapp-online-count');
        if (countEl) countEl.textContent = entries.length;
        totalEl.hidden = entries.length === 0;

        const listEl = document.getElementById('chatapp-online-list');
        if (!listEl || listEl.hidden) return; // daftar tertutup: render ditunda sampai dibuka
        listEl.innerHTML = '';
        entries
            .slice()
            .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
            .forEach((entry) => {
                const row = document.createElement('div');
                row.className = 'chatapp-online-row';
                const dot = document.createElement('span');
                dot.className = 'chatapp-online-dot';
                const name = document.createElement('span');
                name.className = 'chatapp-online-name';
                name.textContent = entry.name || 'Anonim';
                const where = document.createElement('span');
                where.className = 'chatapp-online-where';
                where.textContent = entry.room ? (ROOM_LABELS[entry.room] || entry.room) : 'Beranda';
                row.appendChild(dot);
                row.appendChild(name);
                row.appendChild(where);
                listEl.appendChild(row);
            });
    }

    function onPresenceVisibility() {
        if (document.visibilityState === 'visible' && presenceBeat) presenceBeat();
        else if (document.visibilityState === 'hidden' && currentPresenceUid && db) {
            db.collection('chat_presence').doc(currentPresenceUid).delete().catch(() => {});
        }
    }

    function onPresencePageHide() {
        if (currentPresenceUid && db) db.collection('chat_presence').doc(currentPresenceUid).delete().catch(() => {});
    }

    function trackPresence() {
        if (presenceBeat) presenceBeat();
    }

    function teardownPresenceChannel() {
        if (presenceInterval) { clearInterval(presenceInterval); presenceInterval = null; }
        if (presenceUnsub) { presenceUnsub(); presenceUnsub = null; }
        if (currentPresenceUid && db) db.collection('chat_presence').doc(currentPresenceUid).delete().catch(() => {});
        currentPresenceUid = null;
        presenceBeat = null;
        document.removeEventListener('visibilitychange', onPresenceVisibility);
        window.removeEventListener('pagehide', onPresencePageHide);
        presenceState = {};
        presenceRaw = {};
        renderOnlineBadges();
    }

    function applyPresence(force) {
        const now = Date.now(), data = {};
        Object.keys(presenceRaw).forEach((id) => { const d = presenceRaw[id]; if (d && d.ts && now - d.ts < 90000) data[id] = d; });
        const changed = force || Object.keys(data).length !== Object.keys(presenceState).length;
        presenceState = data;
        if (changed) renderOnlineBadges();
    }

    // Heartbeat 30s ke chat_presence/{uid}; entri dianggap online kalau ts < 90s
    function setupPresenceChannel() {
        teardownPresenceChannel();
        if (!db || !currentUser) return;
        const uid = currentUser.uid;
        currentPresenceUid = uid;
        presenceBeat = () => {
            db.collection('chat_presence').doc(uid).set({
                name: currentUser.displayName || currentUser.email || 'Anonim',
                room: currentRoomId || null,
                ts: Date.now(),
                online_at: firebase.firestore.FieldValue.serverTimestamp(),
                expire_at: firebase.firestore.Timestamp.fromMillis(Date.now() + 864e5),
            }).catch(() => {});
        };
        presenceBeat();
        presenceInterval = setInterval(() => {
            if (document.visibilityState !== 'hidden') presenceBeat(); // tab tersembunyi: doc sudah dihapus, jangan dibuat lagi
            applyPresence(false);
        }, 30000);
        document.addEventListener('visibilitychange', onPresenceVisibility);
        window.addEventListener('pagehide', onPresencePageHide);
        presenceUnsub = db.collection('chat_presence').onSnapshot((snap) => {
            const raw = {};
            snap.forEach((doc) => { raw[doc.id] = doc.data(); });
            presenceRaw = raw;
            applyPresence(true);
        }, () => {});
    }

    function initServices() {
        if (typeof firebase === 'undefined' || !firebase.firestore || !firebase.auth || !window.AuthHelper) return;
        if (typeof FIREBASE_CONFIG === 'undefined' || !FIREBASE_CONFIG.apiKey || FIREBASE_CONFIG.apiKey.startsWith('%%')) return;
        const app = firebase.apps.find((a) => a.name === 'chat') || firebase.initializeApp({ ...FIREBASE_CONFIG, authDomain: AUTH_DOMAIN }, 'chat');
        window.AuthHelper.use(app);
        db = app.firestore();

        const auth = app.auth();
        if (auth.useDeviceLanguage) auth.useDeviceLanguage();
        window.AuthHelper.settleRedirectResult(auth).catch(() => {});

        auth.onAuthStateChanged(async (user) => {
            currentUser = user;
            isAdmin = false;
            accessibleRooms = [];
            if (!user) { readPolicy = 'closed'; myVote = null; }
            updateAccountIcon();
            if (user) {
                // Cache akses terakhir → kelas disetujui langsung dikenali, koreksi menyusul dari server
                try {
                    const c = JSON.parse(localStorage.getItem('chatAccess:' + user.uid) || '[]');
                    accessibleRooms = ['public', 'announcement'].concat(c.filter((r) => CLASS_ROOM_IDS.includes(r)));
                    updateMyRooms();
                } catch (e) { /* cache rusak, abaikan */ }
                window.AuthHelper.ensureProfile(user); // tidak perlu ditunggu
                // 3 query independen jalan paralel (sebelumnya berurutan = 4x round-trip)
                const roleP = window.AuthHelper.resolveRole(user), accessP = loadAccess(), pollP = loadPoll();
                isAdmin = (await roleP).isAdmin;
                await Promise.all([accessP, pollP]);
                if (isAdmin) accessibleRooms = ALL_ROOM_IDS.slice();
                else try { localStorage.setItem('chatAccess:' + user.uid, JSON.stringify(accessibleRooms.filter((r) => CLASS_ROOM_IDS.includes(r)))); } catch (e) { /* storage penuh */ }
                computeUnreadCounts();
                setupUnreadChannel();
                setupPresenceChannel();
            } else {
                teardownThread();
                teardownUnreadChannel();
                teardownPresenceChannel();
                unreadMap = {};
                renderUnreadBadges();
            }
            refreshRoomStatuses();
            updateMyRooms();
            renderPoll();
            if (isChatPath(window.location.pathname)) render();
        });
    }


    // ── logout confirm ──────────────────────────────────────────
    function openLogoutModal() {
        const m = document.getElementById('chat-logout-modal');
        if (!m) { window.AuthHelper.signOut(); return; }
        m.hidden = false;
        document.getElementById('chat-logout-cancel').focus();
    }

    function bindLogoutModal() {
        const m = document.getElementById('chat-logout-modal');
        if (!m) return;
        const close = () => { m.hidden = true; };
        document.getElementById('chat-logout-cancel').addEventListener('click', close);
        m.addEventListener('click', (e) => { if (e.target === m) close(); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !m.hidden) close(); });
        document.getElementById('chat-logout-ok').addEventListener('click', async () => {
            close();
            await window.AuthHelper.signOut();
        });
    }

    // ── polling akses baca kelas (terbanyak menang; seri/kosong = tertutup) ──
    const POLL_COOLDOWN_MS = 24 * 60 * 60 * 1000;
    let readPolicy = 'closed';
    let pollTally = { open: 0, closed: 0 };
    let myVote = null;

    async function loadPoll() {
        if (!db || !currentUser) return;
        const [t, v] = await Promise.all([
            db.collection('polls').doc('read_access').get().catch(() => null),
            db.collection('poll_votes').doc(currentUser.uid + '_read_access').get().catch(() => null),
        ]);
        const d = t && t.exists ? t.data() : {};
        pollTally = { open: d.open || 0, closed: d.closed || 0 };
        myVote = v && v.exists ? v.data().choice : null;
        readPolicy = pollTally.open > pollTally.closed ? 'open' : 'closed';
    }

    function pollDismissKey() { return currentUser ? 'chatPollDismissed:' + currentUser.uid : null; }

    function renderPoll() {
        const box = document.getElementById('chat-poll');
        if (!box) return;
        const key = pollDismissKey();
        let dismissed = 0;
        try { dismissed = key ? Number(localStorage.getItem(key)) || 0 : 0; } catch (e) { /* abaikan */ }
        const show = !!(currentUser && db && (Date.now() - dismissed) >= POLL_COOLDOWN_MS);
        box.hidden = !show;
        if (!show) return;
        const total = pollTally.open + pollTally.closed;
        ['open', 'closed'].forEach((c) => {
            const pct = total ? Math.round(pollTally[c] / total * 100) : 0;
            box.querySelector('[data-pct="' + c + '"]').textContent = myVote ? pct + '%' : '';
            box.querySelector('[data-bar="' + c + '"]').style.width = myVote ? pct + '%' : '0';
            box.querySelector('.chat-poll-opt[data-choice="' + c + '"]').classList.toggle('is-picked', myVote === c);
        });
        document.getElementById('chat-poll-foot').textContent = (myVote ? 'Terima kasih! Ketuk pilihanmu lagi untuk membatalkan, atau pilih yang lain untuk mengganti. ' : '') +
            total + ' suara · Aturan saat ini: ' + (readPolicy === 'open' ? 'siapa saja boleh membaca' : 'hanya anggota kelas yang boleh membaca');
    }

    async function castVote(choice) {
        if (!db || !currentUser) return;
        const clearing = choice === myVote; // ketuk pilihan yang sama lagi = batalkan suara
        const btns = document.querySelectorAll('#chat-poll .chat-poll-opt');
        btns.forEach((b) => { b.disabled = true; });
        const batch = db.batch();
        const tallyRef = db.collection('polls').doc('read_access');
        const next = { open: pollTally.open, closed: pollTally.closed };
        const voteRef = db.collection('poll_votes').doc(currentUser.uid + '_read_access');
        if (myVote) next[myVote] = Math.max(0, next[myVote] - 1);
        if (clearing) {
            batch.delete(voteRef);
        } else {
            next[choice] += 1;
            batch.set(voteRef, {
                user_id: currentUser.uid, poll_id: 'read_access', choice: choice,
                voted_at: firebase.firestore.FieldValue.serverTimestamp(),
            });
        }
        batch.set(tallyRef, next);
        try {
            await batch.commit();
            pollTally = next; myVote = clearing ? null : choice;
            readPolicy = pollTally.open > pollTally.closed ? 'open' : 'closed';
        } catch (e) {
            await loadPoll(); // counter basi / ditolak rules: sinkron ulang
            showChatToast('Gagal mengirim suara, coba lagi.');
        }
        btns.forEach((b) => { b.disabled = false; });
        renderPoll();
    }

    function bindPoll() {
        const box = document.getElementById('chat-poll');
        if (!box) return;
        box.querySelectorAll('.chat-poll-opt').forEach((b) => b.addEventListener('click', () => castVote(b.dataset.choice)));
        document.getElementById('chat-poll-x').addEventListener('click', () => {
            const key = pollDismissKey();
            if (key) { try { localStorage.setItem(key, String(Date.now())); } catch (e) { /* abaikan */ } }
            box.hidden = true;
        });
    }

    function init() {
        if (!document.getElementById('chat-view')) return;
        bindNav();
        bindLogoutModal();
        bindPoll();
        render();
        initServices();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
