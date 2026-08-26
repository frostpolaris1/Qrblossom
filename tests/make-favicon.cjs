/* 生成像素风 favicon.png（32×32，五瓣花，硬边无抗锯齿） */
'use strict';
const fs = require('fs');
const { PNG } = require('pngjs');

const S = 32;
const img = new PNG({ width: S, height: S });
const CX = 15.5, CY = 16.5;

const petals = [];
for (let k = 0; k < 5; k++) {
  const a = (k * 72 * Math.PI) / 180 - Math.PI / 2;
  petals.push([CX + Math.cos(a) * 6.5, CY + Math.sin(a) * 6.5]);
}

for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    const px = x + 0.5, py = y + 0.5;
    let r = 0, g = 0, b = 0, a = 0;

    // 花瓣：所属最近花瓣中心，距离 ≤6 内部，5.2~6 深色描边
    for (const [pcx, pcy] of petals) {
      const d = Math.hypot(px - pcx, py - pcy);
      if (d <= 6) {
        if (d > 5.2) { r = 179; g = 64; b = 97; }   // #B34061 描边
        else { r = 217; g = 115; b = 157; }          // #D9739D 瓣面
        a = 255;
        break;
      }
    }
    // 花芯
    const dc = Math.hypot(px - CX, py - CY);
    if (dc <= 4.2) {
      if (dc > 3.4) { r = 179; g = 64; b = 97; }
      else { r = 247; g = 208; b = 107; }            // #F7D06B 花芯
      a = 255;
    }

    const i = (y * S + x) * 4;
    img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = a;
  }
}

fs.writeFileSync('favicon.png', PNG.sync.write(img));
console.log('favicon.png written:', fs.statSync('favicon.png').size, 'bytes');
