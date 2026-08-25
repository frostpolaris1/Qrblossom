/* ============================================================
 * tests/diag-sample.cjs — 从平面截图逐模块采样亮度，
 * 与真实 QR 矩阵比对，定位解码失败的根因。
 *
 * 用法：node tests/diag-sample.cjs <png> [themeIndex]
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

globalThis.qrcode = require(path.join(__dirname, '../js/vendor/qrcode.js'));
new Function(
  fs.readFileSync(path.join(__dirname, '../js/scene.js'), 'utf8')
)();
const Scene = globalThis.BlossomScene;

const file = process.argv[2];
const png = PNG.sync.read(fs.readFileSync(file));
const { width, height, data } = png;

const lumAt = (x, y) => {
  const i = (y * width + x) * 4;
  return (
    (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255
  );
};

// 1) 密度法找画板包围盒：以页面角落像素为背景参考色，
//    统计与背景差异显著的像素（对任意深浅的页面背景都成立），
//    排除滚动条、边框等零星暗像素
const bgI = (3 * width + 3) * 4;
const bgR = data[bgI], bgG = data[bgI + 1], bgB = data[bgI + 2];
const colCnt = new Array(width).fill(0);
const rowCnt = new Array(height).fill(0);
const xMaxScan = width - 40; // 排除右缘滚动条
for (let y = 0; y < height; y++) {
  for (let x = 0; x < xMaxScan; x++) {
    const i = (y * width + x) * 4;
    if (
      Math.abs(data[i] - bgR) > 26 ||
      Math.abs(data[i + 1] - bgG) > 26 ||
      Math.abs(data[i + 2] - bgB) > 26
    ) {
      colCnt[x]++;
      rowCnt[y]++;
    }
  }
}
const denseCols = colCnt.map((c) => c > 100);
const denseRows = rowCnt.map((c) => c > 100);
let minX = denseCols.indexOf(true);
let maxX = denseCols.lastIndexOf(true);
let minY = denseRows.indexOf(true);
let maxY = denseRows.lastIndexOf(true);
if (minX < 0 || minY < 0) {
  console.error('未找到画板');
  process.exit(1);
}
console.log(`plate bbox: x ${minX}..${maxX}  y ${minY}..${maxY}`);
// 画板含 4 模块宽静区边环：按比例收缩到 QR 数据区再采样
const m = Scene.generateQRMatrix('https://enzo.fyi');
const n = m.length;
const RING = 4;
const plateW = maxX - minX + 1;
const plateH = maxY - minY + 1;
const qrX = minX + plateW * (RING / (n + 2 * RING));
const qrY = minY + plateH * (RING / (n + 2 * RING));
const qrW = plateW * (n / (n + 2 * RING));
const qrH = plateH * (n / (n + 2 * RING));
console.log(`qr area: x ${qrX.toFixed(0)}..${(qrX + qrW).toFixed(0)}  y ${qrY.toFixed(0)}..${(qrY + qrH).toFixed(0)}`);

// 2) 逐模块采样中心 5×5 平均亮度
const cell = qrW / n;
const lums = [];
for (let row = 0; row < n; row++) {
  lums[row] = [];
  for (let col = 0; col < n; col++) {
    const cx = Math.round(qrX + (col + 0.5) * cell);
    const cy = Math.round(qrY + (row + 0.5) * qrH / n);
    let sum = 0, cnt = 0;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        sum += lumAt(cx + dx, cy + dy);
        cnt++;
      }
    lums[row][col] = sum / cnt;
  }
}

// 3) Otsu 全局阈值二值化
const flat = lums.flat();
const hist = new Array(256).fill(0);
flat.forEach((l) => hist[Math.min(255, Math.round(l * 255))]++);
let sum = 0;
for (let i = 0; i < 256; i++) sum += i * hist[i];
let sumB = 0, wB = 0, maxVar = 0, thresh = 128;
for (let t = 0; t < 256; t++) {
  wB += hist[t];
  if (!wB) continue;
  const wF = flat.length - wB;
  if (!wF) break;
  sumB += t * hist[t];
  const mB = sumB / wB;
  const mF = (sum - sumB) / wF;
  const v = wB * wF * (mB - mF) * (mB - mF);
  if (v > maxVar) { maxVar = v; thresh = t; }
}
console.log(`otsu threshold: ${(thresh / 255).toFixed(3)}`);

// 4) 与真实矩阵比对（QR 暗模块应更暗）
let mismatch = 0;
const mismatchCells = [];
for (let row = 0; row < n; row++)
  for (let col = 0; col < n; col++) {
    const readDark = lums[row][col] * 255 < thresh;
    if (readDark !== m[row][col]) {
      mismatch++;
      if (mismatchCells.length < 12)
        mismatchCells.push(`(${col},${row}) lum=${lums[row][col].toFixed(3)} expect=${m[row][col] ? 'dark' : 'light'}`);
    }
  }
console.log(`mismatches: ${mismatch}/${n * n}`);
mismatchCells.forEach((s) => console.log('  ' + s));

// 5) 亮度分布统计：暗模块均值 vs 亮模块均值
let dSum = 0, dN = 0, lSum = 0, lN = 0;
for (let row = 0; row < n; row++)
  for (let col = 0; col < n; col++) {
    if (m[row][col]) { dSum += lums[row][col]; dN++; }
    else { lSum += lums[row][col]; lN++; }
  }
console.log(`dark mean=${(dSum / dN).toFixed(3)}  light mean=${(lSum / lN).toFixed(3)}  gap=${((lSum - dSum) / lN).toFixed(3)}`);
