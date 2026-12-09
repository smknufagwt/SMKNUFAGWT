/* earth-func.js — Bumi berputar di header Global Live Chat.
   Klik bumi = tampilkan / sembunyikan toolbar chat (format teks, pengaturan, perlebar panel).
   Default tampil untuk pengunjung baru; pilihan disimpan di localStorage dan dipakai lagi saat halaman dibuka. */
(function () {
    'use strict';

    const KEY = 'nufa_chat_tools';

    function readSaved() {
        try { const v = localStorage.getItem(KEY); return v === null ? true : v === 'on'; } catch (e) { return true; }
    }

    function save(on) {
        try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (e) { /* storage penuh/diblok, abaikan */ }
    }

    function apply(on) {
        const panel = document.getElementById('chat-panel');
        const btn = document.getElementById('earth-toggle');
        if (!panel || !btn) return;
        panel.classList.toggle('tools-on', on);
        const label = on ? 'Sembunyikan toolbar chat' : 'Tampilkan toolbar chat';
        btn.setAttribute('aria-pressed', String(on));
        btn.setAttribute('aria-label', label);
        btn.title = label;
    }

    function init() {
        const btn = document.getElementById('earth-toggle');
        if (!btn) return;
        let on = readSaved();
        apply(on);
        btn.addEventListener('click', () => {
            on = !on;
            apply(on);
            save(on);
            if (typeof AudioFX !== 'undefined' && AudioFX && typeof AudioFX.click === 'function') AudioFX.click();
        });
        window.addEventListener('storage', (e) => {
            if (e.key !== KEY) return;
            on = e.newValue === 'on';
            apply(on);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
