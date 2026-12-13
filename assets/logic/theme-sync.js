(function () {
    var P = [
        ['#ffffff', '#a8f0f7'], ['#0f0', '#1fb835'], ['#00f0ff', '#14b3b3'], ['#FF3333', '#e03a3a'],
        ['#FFFF66', '#c2c200'], ['#D966FF', '#a64dd1'], ['#FF8040', '#d9640f'], ['#FF10F0', '#d11fb0']
    ];
    function rgb(h) {
        h = h.replace('#', '');
        if (h.length === 3) h = h.replace(/./g, '$&$&');
        var n = parseInt(h, 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255].join(', ');
    }
    function apply() {
        var i = NaN;
        try { i = parseInt(localStorage.getItem('nufa_theme'), 10); } catch (e) {}
        var t = P[i];
        if (!t) return;
        var r = rgb(t[0]), s = document.documentElement.style;
        s.setProperty('--neon', t[0]);
        s.setProperty('--neon-dim', t[1]);
        s.setProperty('--neon-rgb', r);
        s.setProperty('--accent', t[0]);
        s.setProperty('--accent-rgb', r);
        s.setProperty('--border', 'rgba(' + r + ', 0.25)');
        s.setProperty('--blob-a', 'rgba(' + r + ', 0.18)');
        var m = document.querySelector('meta[name="theme-color"]:not([media])');
        if (m) m.setAttribute('content', t[0]);
    }
    apply();
    document.addEventListener('DOMContentLoaded', apply);
    window.addEventListener('storage', function (e) { if (e.key === 'nufa_theme') apply(); });
})();
