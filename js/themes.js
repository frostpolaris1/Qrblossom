/* ============================================================
 * themes.js — 花木主题色卡
 *
 * 每套主题与原项目着色器的调色板结构一一对应：
 *   - 花瓣 ramp ×4（树冠 = QR 暗模块）
 *   - 树皮 ramp ×4（中心树干 = QR 暗模块）
 *   - 草地 ramp ×5（树冠外草地 = QR 暗模块）
 *   - 落瓣/落叶层 ramp ×4 + 底面 ×1（树冠下地面装饰）
 *   - 土路 ramp ×3（QR 亮模块，必须保持高亮度供扫码）
 *   - 光照四元组（太阳 / 环境 / 天空补光 / 地面反弹光）
 *   - 背景色、软阴影色调、三面着色 tint
 *
 * 可扫性约定：土路顶面亮度 ≥ ~0.95，花木顶面按主题压暗；
 * 白花系（梨花 / 杏花 / 玉兰）额外调低 groundShadowScale，
 * 避免树影把脚下土路压得比花瓣更暗而造成局部反相。
 *
 * 所有 hex 经 /255 归一后直接进入原项目的 ACES + gamma(1/2.2)
 * 管线 —— 原项目源码中的常量正是同一取值空间。
 * ============================================================ */

(function (global) {
  'use strict';

  function hex(h) {
    const n = parseInt(h.replace('#', ''), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  const THEMES = [
    {
      id: 'sakura',
      label: '樱花',
      dot: ['#b34061', '#3e7a28'],
      note: '原版配色，提取自 enzomanuelmangano/demos 源码常量',
      bg: '#edd1d8', // 藕色（《中国传统色彩》#EDD1D8，樱花的浅雅衍生调）
      fg: '#3a2c33',
      sun: [1.15, 1.05, 0.95],
      ambient: [0.35, 0.38, 0.45],
      skyFill: [0.85, 0.9, 0.95],
      bounce: [0.5, 0.65, 0.42],
      shadow: { color: '#1a1f26', strength: 0.08 },
      groundShadowScale: 0.35,
      tints: {
        top: [1.1, 1.08, 1.02],
        side: [0.95, 0.95, 0.98],
        bottom: [0.6, 0.62, 0.7],
      },
      dirt: ['#fffaf0', '#f5efe1', '#ebe0d1'],
      petal: ['#b34061', '#942e4d', '#751f3d', '#5c122e'],
      bark: ['#571e12', '#42210d', '#331708', '#240f05'],
      grass: { bright: '#1f6114', mid: '#12470d', dark: '#0d2e0a', brown: '#47401f', olive: '#525926' },
      fallen: { bl: '#856b4d', bd: '#6b5238', gl: '#617a47', gd: '#526b3d' },
      fallenBottom: '#736b52',
    },
    {
      id: 'pear',
      label: '梨花',
      dot: ['#9dad85', '#3e7a28'],
      note: '白瓣青萼：真实梨花为纯白五瓣、花药紫红、新绿春草；花瓣 ramp 取"阴影下的白花瓣"档位（青灰绿），保证 ACES 后仍有扫码对比',
      bg: '#bbcdc5', // 蟹壳青
      fg: '#2c3830',
      sun: [1.12, 1.08, 0.98],
      ambient: [0.38, 0.42, 0.44],
      skyFill: [0.86, 0.91, 0.9],
      bounce: [0.55, 0.66, 0.46],
      shadow: { color: '#20281f', strength: 0.07 },
      groundShadowScale: 0.12,
      tints: {
        top: [1.04, 1.03, 1.0],
        side: [0.96, 0.97, 0.95],
        bottom: [0.62, 0.64, 0.6],
      },
      dirt: ['#fffbf2', '#faf3e2', '#f0e6cf'],
      petal: ['#758663', '#6a7c59', '#586a4a', '#43563b'],
      bark: ['#665650', '#52443c', '#40332b', '#2e251d'],
      grass: { bright: '#54973a', mid: '#3e7a28', dark: '#2a5c1c', brown: '#6b5a3a', olive: '#77804a' },
      fallen: { bl: '#d9dec8', bd: '#c2cba4', gl: '#aebd8e', gd: '#93a876' },
      fallenBottom: '#8a9070',
    },
    {
      id: 'peach',
      label: '桃花',
      dot: ['#db6e92', '#6e4234'],
      note: '桃红花瓣由浅至深渐变，红褐光滑树皮，暖 ivory 环境；ramp 整体下压保证扫码对比',
      bg: '#f3d3e7', // 水红
      fg: '#3d2c36',
      sun: [1.16, 1.06, 0.94],
      ambient: [0.4, 0.38, 0.44],
      skyFill: [0.88, 0.9, 0.96],
      bounce: [0.62, 0.54, 0.44],
      shadow: { color: '#2b2126', strength: 0.08 },
      groundShadowScale: 0.35,
      tints: {
        top: [1.09, 1.05, 1.01],
        side: [0.96, 0.94, 0.96],
        bottom: [0.63, 0.59, 0.62],
      },
      dirt: ['#fff8ef', '#f8eedd', '#efe2ca'],
      petal: ['#d67f9c', '#cb6488', '#b74a70', '#9c3354'],
      bark: ['#6e4234', '#5a342a', '#452820', '#321d17'],
      grass: { bright: '#549b30', mid: '#3b7d22', dark: '#27591a', brown: '#6e5a34', olive: '#7d8748' },
      fallen: { bl: '#eccbd1', bd: '#d6aab6', gl: '#a8bd84', gd: '#8fa66c' },
      fallenBottom: '#8f7f74',
    },
    {
      id: 'apricot',
      label: '杏花',
      dot: ['#b7939b', '#65392b'],
      note: '白晕粉边含苞纯红；杏树皮红褐色显著加重；花瓣取灰粉"阴天杏花"档位保证扫码',
      bg: '#fcefe8', // 鱼肚白
      fg: '#3d332b',
      sun: [1.15, 1.07, 0.95],
      ambient: [0.4, 0.4, 0.45],
      skyFill: [0.87, 0.91, 0.95],
      bounce: [0.6, 0.58, 0.44],
      shadow: { color: '#29231e', strength: 0.075 },
      groundShadowScale: 0.12,
      tints: {
        top: [1.05, 1.02, 1.02],
        side: [0.96, 0.94, 0.95],
        bottom: [0.63, 0.6, 0.61],
      },
      dirt: ['#fffaf1', '#faf1de', '#f0e4cb'],
      petal: ['#a8848f', '#977180', '#7f5c69', '#654551'],
      bark: ['#7a4a36', '#65392b', '#4f2c20', '#391f16'],
      grass: { bright: '#5a9a38', mid: '#417e29', dark: '#2c5c1d', brown: '#75613c', olive: '#828a4e' },
      fallen: { bl: '#efd9cd', bd: '#dfbfaf', gl: '#b5c08e', gd: '#9cad74' },
      fallenBottom: '#94876f',
    },
    {
      id: 'crabapple',
      label: '海棠',
      dot: ['#dc6188', '#492c30'],
      note: '海棠含苞深红、绽后玫粉（"胭脂色"），紫褐枝干，微粉背景',
      bg: '#f2dce4', // 海棠主色衍生（玫粉混白）
      fg: '#3d2a31',
      sun: [1.14, 1.04, 0.97],
      ambient: [0.39, 0.37, 0.45],
      skyFill: [0.87, 0.89, 0.96],
      bounce: [0.63, 0.5, 0.47],
      shadow: { color: '#281e26', strength: 0.08 },
      groundShadowScale: 0.35,
      tints: {
        top: [1.09, 1.05, 1.03],
        side: [0.96, 0.94, 0.97],
        bottom: [0.63, 0.59, 0.64],
      },
      dirt: ['#fff7f0', '#f7ebdf', '#eddccb'],
      petal: ['#d56690', '#c94e7a', '#b13a68', '#92264e'],
      bark: ['#5c3a3e', '#492c30', '#382123', '#281719'],
      grass: { bright: '#4e922e', mid: '#377820', dark: '#245315', brown: '#674f30', olive: '#757d45' },
      fallen: { bl: '#e5c3cb', bd: '#cfa0ae', gl: '#a9bb83', gd: '#8fa769' },
      fallenBottom: '#907779',
    },
    {
      id: 'magnolia',
      label: '玉兰',
      dot: ['#a79c86', '#454140'],
      note: '玉兰纯白厚瓣先花后叶（Wikipedia: "10–16 cm white flowers"），树皮粗糙深灰；花瓣取象牙灰褐阴影档位保证扫码',
      bg: '#e9e7ef', // 银白
      fg: '#33333b',
      sun: [1.12, 1.06, 1.0],
      ambient: [0.38, 0.39, 0.44],
      skyFill: [0.87, 0.91, 0.96],
      bounce: [0.52, 0.58, 0.46],
      shadow: { color: '#22252a', strength: 0.08 },
      groundShadowScale: 0.12,
      tints: {
        top: [1.04, 1.03, 1.0],
        side: [0.95, 0.95, 0.97],
        bottom: [0.61, 0.61, 0.64],
      },
      dirt: ['#fffaf3', '#faf2e2', '#f0e6d4'],
      petal: ['#7d7461', '#6f6754', '#5c5545', '#494237'],
      bark: ['#575350', '#454140', '#34322f', '#252320'],
      grass: { bright: '#408230', mid: '#2c6422', dark: '#1d4a18', brown: '#5e5136', olive: '#6c7244' },
      fallen: { bl: '#e7dfd2', bd: '#d1c7b3', gl: '#b4b79b', gd: '#99a483' },
      fallenBottom: '#8f8a78',
    },
    {
      id: 'jacaranda',
      label: '蓝花楹',
      dot: ['#9182d4', '#4f433c'],
      note: '蓝紫花海（Wikipedia: "violet-colored flowers"，"turns the city blue and purple"），灰褐薄树皮；落花为标志性紫色花毯',
      bg: '#d6ecf0', // 月白
      fg: '#2c313d',
      sun: [1.1, 1.05, 1.02],
      ambient: [0.37, 0.38, 0.47],
      skyFill: [0.85, 0.89, 0.97],
      bounce: [0.48, 0.46, 0.62],
      shadow: { color: '#20222e', strength: 0.08 },
      groundShadowScale: 0.35,
      tints: {
        top: [1.05, 1.04, 1.08],
        side: [0.94, 0.95, 1.0],
        bottom: [0.6, 0.61, 0.68],
      },
      dirt: ['#fff9f4', '#f8efe8', '#eee1d6'],
      petal: ['#8f7fd0', '#7c6cc4', '#6453b2', '#4b3c96'],
      bark: ['#63564e', '#4f433c', '#3d332d', '#2b2520'],
      grass: { bright: '#478a38', mid: '#336d2a', dark: '#22511e', brown: '#5f5538', olive: '#6b7247' },
      fallen: { bl: '#cdc4e8', bd: '#b2a6d9', gl: '#8f86c0', gd: '#6e67a1' },
      fallenBottom: '#6a6790',
    },
    {
      id: 'autumn',
      label: '秋日银杏',
      dot: ['#dca92c', '#5c4a22'],
      note: '银杏秋叶"深藏红花黄"（Wikipedia: "deep saffron yellow"）；整体环境变黄——米黄背景、金色低阳、赭石草坪；金色 ramp 下压保证扫码',
      bg: '#d3b17d', // 枯黄
      fg: '#3d3226',
      sun: [1.25, 1.08, 0.78],
      ambient: [0.45, 0.4, 0.3],
      skyFill: [0.93, 0.88, 0.68],
      bounce: [0.68, 0.55, 0.3],
      shadow: { color: '#2e2618', strength: 0.09 },
      groundShadowScale: 0.3,
      tints: {
        top: [1.12, 1.06, 0.9],
        side: [0.98, 0.93, 0.84],
        bottom: [0.66, 0.6, 0.5],
      },
      dirt: ['#fff6e0', '#f9ecd0', '#eedfbf'],
      petal: ['#9c741a', '#916c15', '#78570e', '#5d4209'],
      bark: ['#5e5142', '#4a4033', '#383026', '#282218'],
      grass: { bright: '#857434', mid: '#7e6c30', dark: '#615326', brown: '#5c4a22', olive: '#6e6a2e' },
      fallen: { bl: '#e0a94e', bd: '#b97e2e', gl: '#8f5e1f', gd: '#6b4519' },
      fallenBottom: '#7a5a28',
    },
  ];

  /* ------------------------------------------------------------
   * packTheme — 把主题对象打包成 WGSL Palette 结构的 30 个 vec4
   * 字段顺序必须与 shaders.js 中 PaletteStruct 完全一致。
   * ------------------------------------------------------------ */

  function packTheme(t) {
    const f = [];
    const push = (...c) => c.forEach((v) => f.push(v));

    push(...hex(t.bg), 1);                                   // bg
    push(...t.sun, 0);                                       // sun
    push(...t.ambient, 0);                                   // ambient
    push(...t.skyFill, 0);                                   // skyFill
    push(...t.bounce, 0);                                    // bounce
    push(...hex(t.shadow.color), t.shadow.strength);         // shadowTint
    push(...t.tints.top, t.groundShadowScale);               // topWarmTint
    push(...t.tints.side, 0);                                // sideTint
    push(...t.tints.bottom, 0);                              // bottomTint

    t.dirt.forEach((c) => push(...hex(c), 0));               // dirt0..2
    t.petal.forEach((c) => push(...hex(c), 0));              // petal0..3
    t.bark.forEach((c) => push(...hex(c), 0));               // bark0..3

    const g = t.grass;
    [g.bright, g.mid, g.dark, g.brown, g.olive].forEach((c) => push(...hex(c), 0));

    const fl = t.fallen;
    [fl.bl, fl.bd, fl.gl, fl.gd].forEach((c) => push(...hex(c), 0));
    push(...hex(t.fallenBottom), 0);                         // fallenBottom

    return new Float32Array(f); // 30 × vec4 = 120 floats = 480 bytes
  }

  global.BlossomThemes = { THEMES, packTheme };
})(globalThis);
