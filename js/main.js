/* ============================================================
 * main.js — 页面装配：预设主题 4×2、四路颜色自定义（hex）、
 *           QR 内容输入、分享链接、视角切换、降级提示
 *
 * 自定义颜色映射：页面 → bg；地面 → grass.mid；
 *                 树干 → bark[1]；花叶 → petal[1]
 * ============================================================ */

(function (global) {
  'use strict';

  const { THEMES } = global.BlossomThemes;
  const Scene = global.BlossomScene;

  const COLOR_ROLES = [
    { id: 'bg', input: 'c-bg', swatch: 'swatch-bg', label: '页面' },
    { id: 'ground', input: 'c-ground', swatch: 'swatch-ground', label: '地面' },
    { id: 'bark', input: 'c-bark', swatch: 'swatch-bark', label: '树干' },
    { id: 'petal', input: 'c-petal', swatch: 'swatch-petal', label: '花叶' },
  ];

  let renderer = null;
  let currentTheme = 0;
  const custom = { bg: null, ground: null, bark: null, petal: null };
  let inputTimer = null;

  const els = {};

  function $(id) {
    return document.getElementById(id);
  }

  /** 当前主题 + 自定义覆盖合成出的有效主题对象 */
  function effectiveTheme() {
    const t = THEMES[currentTheme];
    const eff = Object.assign({}, t, {
      grass: Object.assign({}, t.grass),
    });
    if (custom.bg) eff.bg = custom.bg;
    if (custom.ground) eff.grass.mid = custom.ground;
    if (custom.bark) eff.bark = t.bark.slice();
    if (custom.bark) eff.bark[1] = custom.bark;
    if (custom.petal) eff.petal = t.petal.slice();
    if (custom.petal) eff.petal[1] = custom.petal;
    return eff;
  }

  function boot() {
    els.canvas = $('gpu-canvas');
    els.hint = $('hint');
    els.fallback = $('fallback');
    els.input = $('qr-input');
    els.share = $('share-btn');
    els.themeGrid = $('theme-grid');
    els.footer = $('footer');

    buildThemeGrid();
    buildColorInputs();

    // 分享链接：?text= 回填内容，?theme= 回填主题
    const params = new URLSearchParams(location.search);
    const shared = params.get('text');
    if (shared) els.input.value = shared;
    const sharedTheme = parseInt(params.get('theme') || '', 10);
    if (!Number.isNaN(sharedTheme) && sharedTheme >= 0 && sharedTheme < THEMES.length) {
      currentTheme = sharedTheme;
    }

    global.addEventListener('resize', () => {
      if (!renderer) return;
      renderer.resize();
      syncDock();
    });
    // 像素字体加载会改变浮窗高度，加载完成后重新实测
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => syncDock());
    }

    // 点击画布：3D ⇄ 平面（扫码）视图；平面时淡出底部浮窗，扫码区最大化
    els.canvas.addEventListener('click', () => {
      if (!renderer) return;
      const flat = !renderer.flatTarget;
      renderer.setFlat(flat);
      document.body.classList.toggle('flat', flat);
      els.hint.textContent = flat
        ? '当前为平面扫码视图，点击返回 3D'
        : '点击画面：3D 视角 ⇄ 平面扫码';
    });

    els.input.addEventListener('input', () => {
      clearTimeout(inputTimer);
      inputTimer = setTimeout(regenerate, 250);
    });
    els.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        clearTimeout(inputTimer);
        regenerate();
      }
    });

    els.share.addEventListener('click', copyShareLink);

    init();
  }

  async function init() {
    try {
      renderer = await global.BlossomRenderer.create(els.canvas);
    } catch (err) {
      if (err && err.code === 'NO_WEBGPU') {
        els.fallback.classList.add('show');
        els.canvas.style.display = 'none';
        document.getElementById('dock').style.display = 'none';
        els.input.disabled = true;
      } else {
        throw err;
      }
      return;
    }

    applyTheme(currentTheme);
    regenerate();
    renderer.start();
    global.__blossom = renderer; // 调试/验证用
    syncDock();
  }

  /** 实测底部浮窗高度（含底距），供渲染器预留构图带 */
  function syncDock() {
    if (!renderer) return;
    const dock = document.getElementById('dock');
    if (dock) renderer.dockPx = dock.offsetHeight + 14;
  }

  /* ---------------- 预设主题 4×2 ---------------- */

  function buildThemeGrid() {
    THEMES.forEach((t, i) => {
      const btn = document.createElement('button');
      btn.className = 'theme-btn';
      btn.type = 'button';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', 'false');
      btn.title = t.note || '';

      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = `linear-gradient(135deg, ${t.dot[0]} 0 55%, ${t.dot[1]} 55% 100%)`;

      const label = document.createElement('span');
      label.textContent = t.label;

      btn.appendChild(dot);
      btn.appendChild(label);
      btn.addEventListener('click', () => {
        if (renderer) applyTheme(i);
      });
      t._btn = btn;
      els.themeGrid.appendChild(btn);
    });
  }

  function applyTheme(index) {
    currentTheme = index;
    custom.bg = custom.ground = custom.bark = custom.petal = null;

    THEMES.forEach((t) => {
      t._btn.classList.toggle('active', t === THEMES[index]);
      t._btn.setAttribute('aria-checked', t === THEMES[index] ? 'true' : 'false');
    });

    syncColorInputs();
    applyEffective();
  }

  /* ---------------- 颜色自定义 ---------------- */

  function buildColorInputs() {
    COLOR_ROLES.forEach((role) => {
      const input = $(role.input);
      const swatch = $(role.swatch);
      role._input = input;
      role._swatch = swatch;
      input.addEventListener('input', () => onColorInput(role));
    });
  }

  function syncColorInputs() {
    const t = THEMES[currentTheme];
    const values = {
      bg: t.bg,
      ground: t.grass.mid,
      bark: t.bark[1],
      petal: t.petal[1],
    };
    COLOR_ROLES.forEach((role) => {
      role._input.value = values[role.id];
      role._swatch.style.background = values[role.id];
      role._input.classList.remove('invalid');
    });
  }

  function onColorInput(role) {
    let v = role._input.value.trim();
    if (v && v[0] !== '#') v = '#' + v;
    const valid = /^#[0-9a-fA-F]{6}$/.test(v);
    role._input.classList.toggle('invalid', !!v && !valid);
    if (!valid) return;

    custom[role.id] = v.toLowerCase();
    role._swatch.style.background = v.toLowerCase();
    if (renderer) applyEffective();
  }

  function applyEffective() {
    const eff = effectiveTheme();
    renderer.setTheme(eff);
    document.documentElement.style.setProperty('--page-bg', eff.bg);
    document.documentElement.style.setProperty('--page-fg', eff.fg);
    document.documentElement.style.setProperty('--accent', eff.petal[1]);
  }

  /* ---------------- QR 内容与分享 ---------------- */

  function regenerate() {
    const content = els.input.value.trim() || Scene.DEFAULT_QR_CONTENT;
    try {
      const matrix = Scene.generateQRMatrix(content);
      const data = Scene.generateBlockData(matrix);
      renderer.setBlockData(data);
      els.input.classList.remove('invalid');
      syncUrl();
    } catch (err) {
      if (err && err.code === 'TOO_LARGE') {
        els.input.classList.add('invalid');
        els.hint.textContent = '内容过长：二维码超出 41×41 网格，请换短链接';
      } else {
        throw err;
      }
    }
  }

  function shareUrl() {
    const base = location.href.split('?')[0].split('#')[0];
    const content = els.input.value.trim() || Scene.DEFAULT_QR_CONTENT;
    const theme = currentTheme > 0 ? '&theme=' + currentTheme : '';
    return base + '?text=' + encodeURIComponent(content) + theme;
  }

  function syncUrl() {
    const content = els.input.value.trim();
    try {
      const theme = currentTheme > 0 ? '&theme=' + currentTheme : '';
      if (!content || content === Scene.DEFAULT_QR_CONTENT) {
        history.replaceState(null, '', location.pathname + (theme ? '?theme=' + currentTheme : ''));
      } else {
        history.replaceState(null, '', '?text=' + encodeURIComponent(content) + theme);
      }
    } catch (_) {
      // file:// 等环境下 replaceState 可能被拒绝，静默跳过
    }
  }

  function copyShareLink() {
    const url = shareUrl();
    const done = () => {
      els.share.classList.add('copied');
      setTimeout(() => els.share.classList.remove('copied'), 1200);
    };
    const fail = () => {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (_) {}
      document.body.removeChild(ta);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, fail);
    } else {
      fail();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(globalThis);
