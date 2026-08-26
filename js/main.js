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
  let pendingCustom = null; // 从 ?c= 恢复的自定义颜色
  let inputTimer = null;
  let shareTimer = null;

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
    els.genError = $('gen-error');
    els.themeGrid = $('theme-grid');

    buildThemeGrid();
    buildColorInputs();

    // 分享链接：?t= 回填内容（兼容旧 ?text=），?m= 回填主题（兼容 ?theme=），
    // ?k= 回填自定义颜色（兼容 ?c=，四路逗号分隔，可带可不带 #）
    const params = new URLSearchParams(location.search);
    const shared = params.get('t') ?? params.get('text');
    if (shared) els.input.value = shared;
    const sharedTheme = parseInt(params.get('m') ?? params.get('theme') ?? '', 10);
    if (!Number.isNaN(sharedTheme) && sharedTheme >= 0 && sharedTheme < THEMES.length) {
      currentTheme = sharedTheme;
    }
    const sharedColors = params.get('k') ?? params.get('c');
    if (sharedColors) {
      const parts = sharedColors.split(',');
      const ids = ['bg', 'ground', 'bark', 'petal'];
      const restored = {};
      ids.forEach((id, i) => {
        let v = (parts[i] || '').trim();
        if (v && v[0] !== '#') v = '#' + v;
        if (/^#[0-9a-fA-F]{6}$/.test(v)) restored[id] = v.toLowerCase();
      });
      if (Object.keys(restored).length) pendingCustom = restored;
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

    // 点击/回车画布：3D ⇄ 平面（扫码）视图；平面时淡出底部浮窗，扫码区最大化
    const toggleView = () => {
      if (!renderer) return;
      const flat = !renderer.flatTarget;
      renderer.setFlat(flat);
      document.body.classList.toggle('flat', flat);
      els.hint.textContent = flat
        ? '当前为平面扫码视图，点击返回 3D'
        : '点击画面：3D 视角 ⇄ 平面扫码';
    };
    els.canvas.addEventListener('click', toggleView);
    els.canvas.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleView();
      }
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

    loadBeian();

    init();
  }

  /**
   * 备案信息外部读写：
   *   1. 优先读全局 window.QRBLOSSOM_BEIAN = { text, href? }
   *   2. 否则 fetch 同目录 beian.json（由部署方维护，见 beian.example.json）
   * 两者都不可用或格式非法时保持隐藏（默认不显示）。
   * 渲染只用 textContent，href 仅接受 http(s)/相对路径，避免注入。
   */
  async function loadBeian() {
    const el = document.getElementById('beian');
    if (!el) return;
    let info = null;
    if (global.QRBLOSSOM_BEIAN && typeof global.QRBLOSSOM_BEIAN.text === 'string') {
      info = global.QRBLOSSOM_BEIAN;
    }
    if (!info) {
      try {
        const res = await fetch('beian.json', { cache: 'no-cache' });
        if (res.ok) {
          const data = await res.json();
          if (data && typeof data.text === 'string' && data.text.trim()) info = data;
        }
      } catch (_) {
        /* file:// 或无文件时静默保持隐藏 */
      }
    }
    const text = info && typeof info.text === 'string' ? info.text.trim() : '';
    if (!text) {
      el.hidden = true;
      return;
    }
    el.textContent = text;
    if (typeof info.href === 'string' && /^(https?:\/\/|\/)/.test(info.href)) {
      el.href = info.href;
    } else {
      el.removeAttribute('href');
    }
    el.hidden = false;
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
    if (pendingCustom) {
      Object.assign(custom, pendingCustom);
      pendingCustom = null;
      syncColorInputs(true);
      applyEffective();
    }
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
    syncUrl();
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

  function syncColorInputs(keepCustom) {
    const t = THEMES[currentTheme];
    const values = {
      bg: (keepCustom && custom.bg) || t.bg,
      ground: (keepCustom && custom.ground) || t.grass.mid,
      bark: (keepCustom && custom.bark) || t.bark[1],
      petal: (keepCustom && custom.petal) || t.petal[1],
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
    syncUrl();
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
      // 地形种子来自内容：不同网址长出不同的地面起伏
      const data = Scene.generateBlockData(matrix, Scene.hashSeed(content));
      renderer.setBlockData(data);
      els.input.classList.remove('invalid');
      els.genError.hidden = true;
      syncUrl();
    } catch (err) {
      if (err && err.code === 'TOO_LARGE') {
        els.input.classList.add('invalid');
        els.genError.hidden = false; // 画布上醒目提示：当前显示的是上一张有效二维码
        els.hint.textContent = '内容过长：二维码超出 41×41 网格，请换短链接';
        // 冷加载时没有"上一张"可保留（场景为空）——回退用默认内容生成，
        // 保证页面始终有树；输入框与警示保持原样供用户修改
        if (renderer && renderer.numBlocks === 0) {
          try {
            const fbMatrix = Scene.generateQRMatrix(Scene.DEFAULT_QR_CONTENT);
            renderer.setBlockData(
              Scene.generateBlockData(fbMatrix, Scene.hashSeed(Scene.DEFAULT_QR_CONTENT))
            );
          } catch (_) {}
        }
      } else {
        throw err;
      }
    }
  }

  /** 分享链接：text + theme + 自定义颜色全部编入参数（短键名减小二维码体积） */
  function shareUrl() {
    const base = location.href.split('?')[0].split('#')[0];
    const params = new URLSearchParams();
    const content = els.input.value.trim();
    if (content && content !== Scene.DEFAULT_QR_CONTENT) {
      params.set('t', content);
    }
    if (currentTheme > 0) params.set('m', String(currentTheme));
    const colors = [custom.bg, custom.ground, custom.bark, custom.petal];
    if (colors.some(Boolean)) {
      params.set('k', colors.map((c) => (c ? c.replace('#', '') : '')).join(','));
    }
    const qs = params.toString();
    return base + (qs ? '?' + qs : '');
  }

  function syncUrl() {
    try {
      const qs = shareUrl().split('?')[1] || '';
      history.replaceState(null, '', qs ? '?' + qs : location.pathname);
    } catch (_) {
      // file:// 等环境下 replaceState 可能被拒绝，静默跳过
    }
  }

  function copyShareLink() {
    // 直接由页面状态构建分享链接（内容/主题/自定义颜色），
    // 不依赖地址栏——file:// 等环境下 replaceState 会失败，
    // 读 location.href 会漏掉全部分享参数
    const url = shareUrl();
    const flash = () => {
      els.share.classList.add('copied');
      if (shareTimer) clearTimeout(shareTimer);
      shareTimer = setTimeout(() => {
        els.share.classList.remove('copied');
        els.share.blur();
        shareTimer = null;
      }, 1200);
    };
    const fail = () => {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) {}
      document.body.removeChild(ta);
      if (ok) flash();
      els.share.blur();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(flash, fail);
    } else {
      fail();
    }
    els.share.blur(); // 清掉点击后的聚焦态，避免"按下变色不回弹"的观感
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(globalThis);
