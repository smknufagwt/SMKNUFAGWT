(function () {
    var KEY = 'nufa_cookie_ok';
    try { if (localStorage.getItem(KEY)) return; } catch (e) {}

    function build() {
        if (document.getElementById('cookie-notice')) return;
        var accent = 'var(--chat-gold-bright, var(--neon, #0f0))';
        var st = document.createElement('style');
        st.textContent =
            '#cookie-notice{position:fixed;left:50%;bottom:calc(12px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);width:min(94vw,520px);z-index:1300;display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:12px 14px;border-radius:12px;background:rgba(8,8,8,.96);color:#eee;border:1px solid ' + accent + ';box-shadow:0 0 18px rgba(0,0,0,.6);font:12px/1.5 var(--font-main,ui-monospace,Menlo,Consolas,monospace)}' +
            '#cookie-notice p{margin:0;flex:1 1 220px}' +
            '#cookie-notice a{color:inherit;text-decoration:underline}' +
            '#cookie-notice button{font:inherit;font-weight:700;min-height:40px;padding:8px 16px;border-radius:8px;cursor:pointer;border:1px solid ' + accent + ';background:' + accent + ';color:#000}';
        document.head.appendChild(st);

        var box = document.createElement('div');
        box.id = 'cookie-notice';
        box.setAttribute('role', 'region');
        box.setAttribute('aria-label', 'Pemberitahuan cookie');
        box.innerHTML = '<p>Situs ini memakai cookie dan penyimpanan lokal untuk menghitung pengunjung dan menyimpan pengaturanmu. Detail di <a href="/privacy">Kebijakan Privasi</a>.</p><button type="button">MENGERTI</button>';
        box.querySelector('button').addEventListener('click', function () {
            try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {}
            box.remove();
            st.remove();
        });
        document.body.appendChild(box);
    }

    setTimeout(build, 1200);
})();
