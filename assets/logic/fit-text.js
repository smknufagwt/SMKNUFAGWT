(function () {
    'use strict';
    const root = document.documentElement;

    function fit() {
        const vv = window.visualViewport;
        const w = Math.min(window.innerWidth || 0, vv ? vv.width * (vv.scale || 1) : Infinity) || window.innerWidth;
        const fs = parseFloat(getComputedStyle(root).fontSize) || 16;
        const em = w / fs;
        root.style.setProperty('--text-scale', (fs / 16).toFixed(2));
        root.style.setProperty('--fit-pad', Math.max(12, Math.min(30, Math.round(w * 0.05))) + 'px');
        root.dataset.fit = em < 22 ? 'tight' : em < 32 ? 'compact' : 'normal';
    }

    function init() {
        fit();
        window.addEventListener('resize', fit);
        window.addEventListener('orientationchange', fit);
        if (window.visualViewport) window.visualViewport.addEventListener('resize', fit);
        if (window.ResizeObserver && document.body) {
            const probe = document.createElement('div');
            probe.setAttribute('aria-hidden', 'true');
            probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:1rem;height:0';
            document.body.appendChild(probe);
            new ResizeObserver(fit).observe(probe);
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
