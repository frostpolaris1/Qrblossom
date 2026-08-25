/* ============================================================
 * tests/decode-screenshot.cjs — 用 jsQR 解码平面视角截图，
 * 实证验证各主题的可扫性。
 *
 * 流程模拟真实扫码器的感兴趣区域行为：
 *   1. 密度法定位画板包围盒（排除页面文字/滚动条干扰）
 *   2. 裁剪画板 + 24px 静区
 *   3. 裁剪区域内 Otsu 二值化
 *   4. jsQR 解码
 *
 * 用法：node tests/decode-screenshot.cjs <png> [png2 ...]
 * ============================================================ */

'use strict';

const fs = require('fs');
const { PNG } = require('pngjs');
const jsQR = require('jsqr');

function otsu(lums) {
  const hist = new Array(256).fill(0);
  for (const l of lums) hist[Math.min(255, Math.round(l * 255))]++;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, maxVar = 0, thresh = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = lums.length - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > maxVar) { maxVar = v; thresh = t; }
  }
  return thresh / 255;
}

function tryDecode(png) {
  const { width, height, data } = png;
  const lumAt = (x, y) => {
    const i = (y * width + x) * 4;
    return (
      (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255
    );
  };

  // 1) 密度法定位画板：以页面角落像素为背景参考色，
  //    统计与背景差异显著的像素（对任意深浅的页面背景都成立）
  const bgAt = (x, y) => {
    const i = (y * width + x) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const [bgR, bgG, bgB] = bgAt(3, 3);
  const distinct = (x, y) => {
    const i = (y * width + x) * 4;
    return (
      Math.abs(data[i] - bgR) > 26 ||
      Math.abs(data[i + 1] - bgG) > 26 ||
      Math.abs(data[i + 2] - bgB) > 26
    );
  };
  const xMaxScan = width - 40;
  const colCnt = new Array(width).fill(0);
  const rowCnt = new Array(height).fill(0);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < xMaxScan; x++)
      if (distinct(x, y)) { colCnt[x]++; rowCnt[y]++; }
  const cols = colCnt.map((c, i) => (c > 100 ? i : -1)).filter((i) => i >= 0);
  const rows = rowCnt.map((c, i) => (c > 100 ? i : -1)).filter((i) => i >= 0);
  if (!cols.length || !rows.length) return null;
  const minX = cols[0], maxX = cols[cols.length - 1];
  const minY = rows[0], maxY = rows[rows.length - 1];

  // 2) 裁剪 + 静区
  const M = 24;
  const x0 = Math.max(0, minX - M), y0 = Math.max(0, minY - M);
  const w = Math.min(width - x0, maxX - minX + 1 + M * 2);
  const h = Math.min(height - y0, maxY - minY + 1 + M * 2);
  const lums = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) lums[y * w + x] = lumAt(x0 + x, y0 + y);

  // 3) 区域内 Otsu + 4) 解码（正相与反相各试一次）
  const t = otsu(lums);
  const bin = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = lums[i] < t ? 0 : 255;
    bin[i * 4] = bin[i * 4 + 1] = bin[i * 4 + 2] = v;
    bin[i * 4 + 3] = 255;
  }
  const direct = jsQR(bin, w, h);
  if (direct && direct.data) return direct.data;
  for (let i = 0; i < w * h; i++) {
    bin[i * 4] = bin[i * 4 + 1] = bin[i * 4 + 2] = 255 - bin[i * 4];
  }
  const inv = jsQR(bin, w, h);
  return inv && inv.data ? inv.data : null;
}

let failures = 0;
for (const file of process.argv.slice(2)) {
  const png = PNG.sync.read(fs.readFileSync(file));
  const text = tryDecode(png);
  if (text) {
    console.log(`✓ ${file} -> "${text}"`);
  } else {
    failures++;
    console.error(`✗ ${file} -> 解码失败`);
  }
}
process.exit(failures ? 1 : 0);
