/* ============================================================
 * main.js — 页面装配：输入、主题切换、视角点击、降级提示
 * ============================================================ */

(function (global) {
  'use strict';

  const { THEMES } = global.BlossomThemes;
  const Scene = global.BlossomScene;

  let renderer = null;
  let currentTheme = 0;
  let inputTimer = null;

  const els = {};

  function $(id) {
    return document.getElementById(id);
  }

  function boot() {
    els.stage = $('stage');
    els.canvas = $('gpu-canvas');
    els.hint = $('hint');
    els.fallback = $('fallback');
    els.input = $('qr-input');
    els.chip = $('size-chip');
    els.share = $('share-btn');
    els.themeBar = $('theme-bar');

    buildThemeBar();

    // 分享链接：?text= 参数回填输入框
    const params = new URLSearchParams(location.search);
    const shared = params.get('text');
    if (shared) els.input.value = shared;

    global.addEventListener('resize', () => renderer && renderer.resize());

    // 点击画布：3D ⇄ 平面（扫码）视图
    els.stage.addEventListener('click', () => {
      if (!renderer) return;
      const flat = !renderer.flatTarget;
      renderer.setFlat(flat);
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

    // 复制分享链接
    els.share.addEventListener('click', () => {
      const url = shareUrl();
      const done = () => {
        els.share.classList.add('copied');
        els.share.textContent = '✓ 已复制';
        setTimeout(() => {
          els.share.classList.remove('copied');
          els.share.textContent = '复制分享链接';
        }, 1600);
      };
      const fail = () => {
        // 剪贴板 API 不可用（file:// 等）时的兜底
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
    });

    init();
  }

  /** 当前内容的分享链接（?text= 编码） */
  function shareUrl() {
    const base = location.href.split('?')[0].split('#')[0];
    const content = els.input.value.trim() || Scene.DEFAULT_QR_CONTENT;
    return base + '?text=' + encodeURIComponent(content);
  }

  /** 把当前内容同步进地址栏，方便直接复制转发 */
  function syncUrl() {
    const content = els.input.value.trim();
    try {
      if (!content || content === Scene.DEFAULT_QR_CONTENT) {
        history.replaceState(null, '', location.pathname);
      } else {
        history.replaceState(null, '', '?text=' + encodeURIComponent(content));
      }
    } catch (_) {
      // file:// 等环境下 replaceState 可能被拒绝，静默跳过
    }
  }

  async function init() {
    try {
      renderer = await global.BlossomRenderer.create(els.canvas);
    } catch (err) {
      if (err && err.code === 'NO_WEBGPU') {
        els.fallback.classList.add('show');
        els.canvas.style.display = 'none';
        els.themeBar.style.display = 'none';
        els.input.disabled = true;
        els.chip.textContent = 'WebGPU 不可用';
      } else {
        throw err;
      }
      return;
    }

    applyTheme(currentTheme, /* first */ true);
    regenerate();
    renderer.start();
  }

  function buildThemeBar() {
    THEMES.forEach((t, i) => {
      const btn = document.createElement('button');
      btn.className = 'theme-btn';
      btn.type = 'button';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', 'false');
      btn.title = t.note || '';
      btn.style.color = t.dot[0];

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
      els.themeBar.appendChild(btn);
    });
  }

  function applyTheme(index, first) {
    currentTheme = index;
    const t = THEMES[index];
    THEMES.forEach((th) => {
      th._btn.classList.toggle('active', th === t);
      th._btn.setAttribute('aria-checked', th === t ? 'true' : 'false');
    });
    document.documentElement.style.setProperty('--page-bg', t.bg);
    document.documentElement.style.setProperty('--page-fg', t.fg || '#1a1a1a');
    document.documentElement.style.setProperty('--accent', t.dot[0]);
    if (renderer) renderer.setTheme(t);
    else if (!first) throw new Error('renderer not ready');
  }

  function regenerate() {
    const content = els.input.value.trim() || Scene.DEFAULT_QR_CONTENT;
    try {
      const matrix = Scene.generateQRMatrix(content);
      const data = Scene.generateBlockData(matrix);
      renderer.setBlockData(data);

      els.input.classList.remove('invalid');
      els.chip.classList.remove('warn');
      els.chip.textContent = `${matrix.length}×${matrix.length} · ${data.numBlocks} 方块`;
      syncUrl();
    } catch (err) {
      if (err && err.code === 'TOO_LARGE') {
        els.input.classList.add('invalid');
        els.chip.classList.add('warn');
        els.chip.textContent = '内容过长（≤41×41 网格）';
      } else {
        throw err;
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(globalThis);
