/* ============================================================
 * tests/smoke.cjs — 无头冒烟测试（node tests/smoke.cjs）
 *
 * 不含 WebGPU 渲染（需浏览器），覆盖：
 *   1. QR 矩阵正确性（寻像图形 / 尺寸 / 超长拒绝）
 *   2. 体素数据一致性（数组长度、上限、暗模块成树）
 *   3. 主题色卡打包（长度 / 有限值 / 明暗 ramp 有序 / 扫码对比余量）
 *   4. WGSL 字符串静态检查（花括号配平 / 占位符残留 /
 *      pal.* 字段引用均存在于 Palette 结构）
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

let failures = 0;
function ok(cond, label, detail) {
  if (cond) {
    console.log('  ✓ ' + label + (detail ? '  [' + detail + ']' : ''));
  } else {
    failures++;
    console.error('  ✗ FAIL: ' + label + (detail ? '  [' + detail + ']' : ''));
  }
}

/* ---------- 加载（模拟经典脚本的全局注入） ---------- */
globalThis.qrcode = require(path.join(root, 'js/vendor/qrcode.js'));

function load(rel) {
  const code = fs.readFileSync(path.join(root, rel), 'utf8');
  new Function(code)();
}
load('js/themes.js');
load('js/scene.js');
load('js/shaders.js');

const Scene = globalThis.BlossomScene;
const Themes = globalThis.BlossomThemes;
const Shaders = globalThis.BlossomShaders;

/* ---------- 1. QR 矩阵 ---------- */
console.log('\n[1] QR matrix');
{
  const m = Scene.generateQRMatrix('https://enzo.fyi');
  const n = m.length;
  console.log('      enzo.fyi -> ' + n + 'x' + n);
  ok(n >= 21 && n <= 41, '尺寸在 v1..v6 范围内', String(n));
  ok(m[0][0] === true && m[0][n - 1] === true && m[n - 1][0] === true,
    '三个左/角寻像图形为暗模块');
  // 时序图案第 6 行应黑白交替
  let alternating = true;
  for (let c = 8; c < n - 8 - 1; c++) {
    if (m[6][c] === m[6][c + 1]) { alternating = false; break; }
  }
  ok(alternating, '时序图案交替', 'row 6');

  const long200 = 'https://example.com/' + 'a'.repeat(180);
  let threw = false;
  try { Scene.generateQRMatrix(long200); } catch (e) { threw = e.code === 'TOO_LARGE'; }
  ok(threw, '超长内容抛出 TOO_LARGE');

  const m2 = Scene.generateQRMatrix('https://example.com/' + 'a'.repeat(80));
  ok(m2.length <= 41, '~100 字符内容可容纳', String(m2.length));

  const empty = Scene.generateQRMatrix('');
  ok(empty.length >= 21, '空内容回退默认链接');
}

/* ---------- 2. 体素数据 ---------- */
console.log('\n[2] block data');
{
  const m = Scene.generateQRMatrix('https://enzo.fyi');
  const d = Scene.generateBlockData(m);
  ok(d.numBlocks > 0 && d.numBlocks <= Scene.C.MAX_BLOCKS,
    '方块数量在范围内', d.numBlocks + ' / ' + Scene.C.MAX_BLOCKS);
  ok(d.positions.length === d.numBlocks * 4, 'positions 长度一致');
  ok(d.baseY.length === d.types.length && d.types.length === d.numBlocks,
    'baseY/types 长度一致');
  ok(d.positions.every((v) => Number.isFinite(v)), 'positions 全部有限');

  // 暗模块应产生树冠层：存在 baseY > TRUNK_LAYERS*CUBE_HEIGHT 的花瓣块
  const canopyMin = Scene.C.TRUNK_LAYERS * Scene.C.CUBE_HEIGHT;
  const hasCanopy = d.types.some(
    (t, i) => t === Scene.BlockType.Petal && d.baseY[i] > canopyMin
  );
  ok(hasCanopy, '存在树冠层花瓣块');
  ok(d.types.includes(Scene.BlockType.Dirt), '存在土路（亮模块）');
  ok(
    d.types.includes(Scene.BlockType.Soil) && d.types.includes(Scene.BlockType.Stone),
    '存在空岛底座（泥土 + 岩石）'
  );
  ok(d.types.every((t) => t !== undefined && t <= 6), '无未知类型残留');

  // 地形：地面高度四档起伏，随种子（URL）变化，树冠跟随地面
  const d2 = Scene.generateBlockData(
    m,
    Scene.hashSeed(Scene.DEFAULT_QR_CONTENT)
  );
  const offsets = new Set();
  for (let i = 0; i < d2.types.length; i++) {
    if (d2.types[i] === Scene.BlockType.Dirt || d2.types[i] === Scene.BlockType.Grass) {
      offsets.add(+(d2.baseY[i] / Scene.C.CUBE_HEIGHT).toFixed(3));
    }
  }
  ok(
    offsets.size >= 2 && [...offsets].every((o) => [-0.5, 0, 0.5, 1].includes(o)),
    '地面高度落在 {-0.5, 0, +0.5, +1} 四档且不止一档',
    [...offsets].join('/')
  );
  const d3 = Scene.generateBlockData(m, 987654321);
  ok(
    JSON.stringify(d2.baseY) !== JSON.stringify(d3.baseY),
    '不同种子（URL）长出不同地形'
  );
  const canopyFloor = Scene.C.TRUNK_LAYERS * Scene.C.CUBE_HEIGHT - 0.5 * Scene.C.CUBE_HEIGHT;
  ok(
    d2.types.some(
      (t, i) => t === Scene.BlockType.Petal && d2.baseY[i] > canopyFloor + 11 * Scene.C.CUBE_HEIGHT
    ),
    '树冠底面跟随地形抬升'
  );
}

/* ---------- 3. 主题色卡 ---------- */
console.log('\n[3] themes');
{
  ok(Themes.THEMES.length === 4, '共 4 套主题（色相互异）',
    String(Themes.THEMES.length));
  ok(new Set(Themes.THEMES.map((t) => t.id)).size === 4, '主题 id 唯一');

  const lum = (hexStr) => {
    const v = parseInt(hexStr.slice(1), 16);
    const r = ((v >> 16) & 255) / 255;
    const g = ((v >> 8) & 255) / 255;
    const b = (v & 255) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  // 复现着色器输出管线：albedo × 光照和 ≈1.276 → ACES → gamma(1/2.2)
  const aces = (x) => {
    const num = x * (2.51 * x + 0.03);
    const den = x * (2.43 * x + 0.59) + 0.14;
    return Math.min(1, Math.max(0, num / den));
  };
  const outLum = (hexStr) => Math.pow(aces(lum(hexStr) * 1.276), 1 / 2.2);

  for (const t of Themes.THEMES) {
    const packed = Themes.packTheme(t);
    ok(packed.length === 136 && [...packed].every((v) => Number.isFinite(v)),
      t.id + ': 打包 136 floats 全部有限');
    ok(t.fg && /^#[0-9a-f]{6}$/i.test(t.fg), t.id + ': 前景色 fg 已配置', t.fg);
    ok(lum(t.bg) >= 0.88 && lum(t.bg) <= 0.97,
      t.id + ': 背景为极浅静区色（亮度对齐亮模块）', t.bg + ' L=' + lum(t.bg).toFixed(2));
    ok(lum(t.fg) <= 0.4, t.id + ': 前景色为深色墨系', 'L=' + lum(t.fg).toFixed(2));
    ok(lum(t.dirt[0]) > lum(t.petal[0]) + 0.25,
      t.id + ': 土路亮于最亮花瓣（raw 余量）',
      'dirt0=' + lum(t.dirt[0]).toFixed(2) + ' petal0=' + lum(t.petal[0]).toFixed(2));
    const dOut = outLum(t.dirt[0]);
    const pOut = outLum(t.petal[1]);
    ok(dOut - pOut >= 0.05,
      t.id + ': ACES 后扫码输出差 ≥0.05',
      'dirt=' + dOut.toFixed(3) + ' petal1=' + pOut.toFixed(3) + ' Δ=' + (dOut - pOut).toFixed(3));
    ok(lum(t.petal[0]) >= lum(t.petal[1]) - 1e-9 &&
       lum(t.petal[1]) >= lum(t.petal[2]) - 1e-9 &&
       lum(t.petal[2]) >= lum(t.petal[3]) - 1e-9,
      t.id + ': 花瓣 ramp 由亮到暗有序');
  }

  const white = ['pear'].map((id) =>
    Themes.THEMES.find((t) => t.id === id));
  ok(white.every((t) => t.groundShadowScale < 0.2),
    '白花系主题 groundShadowScale 已调低');
}

/* ---------- 4. WGSL 静态检查 ---------- */
console.log('\n[4] wgsl static checks');
{
  const names = [
    'skyVertexShader', 'skyFragmentShader',
    'shadowVertexShader', 'shadowFragmentShader',
    'blocksVertexShader', 'blocksFragmentShader',
    'petalsVertexShader', 'petalsFragmentShader',
  ];
  for (const name of names) {
    const src = Shaders[name];
    ok(typeof src === 'string' && src.length > 50, name + ' 存在');
    const open = (src.match(/{/g) || []).length;
    const close = (src.match(/}/g) || []).length;
    ok(open === close && open > 0, name + ' 花括号配平', open + '=' + close);
    ok(!src.includes('PLACEHOLDER') && !src.includes('undefined'),
      name + ' 无占位符残留');
  }

  // pal.* 引用必须都在 Palette 结构里
  const structSrc = Shaders.skyFragmentShader;
  const declared = new Set();
  const bodyStart = structSrc.indexOf('struct Palette {');
  const bodyEnd = structSrc.indexOf('}', bodyStart);
  const body = structSrc.slice(bodyStart, bodyEnd);
  for (const mm of body.matchAll(/(\w+):\s*vec4f/g)) declared.add(mm[1]);

  const frag = Shaders.blocksFragmentShader + Shaders.shadowFragmentShader +
    Shaders.petalsFragmentShader + Shaders.skyFragmentShader;
  const used = new Set();
  for (const mm of frag.matchAll(/\bpal\.(\w+)/g)) used.add(mm[1]);
  const missing = [...used].filter((f2) => !declared.has(f2));
  ok(missing.length === 0, '所有 pal.* 字段已声明',
    missing.length ? 'missing: ' + missing.join(',') : used.size + ' 个字段');

  // PETALS 常量已正确内插
  ok(/const PETALS = 160u;/.test(Shaders.petalsVertexShader),
    'PETALS 实例数已内插');
}

console.log('\n' + (failures ? `✗ ${failures} 项失败` : '✓ 全部通过'));
process.exit(failures ? 1 : 0);
