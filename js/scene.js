/* ============================================================
 * scene.js — QR 矩阵生成 + 体素场景生成
 *
 * 移植自原项目的 utils/qr-matrix.ts 与 utils/block-generator.ts，
 * 移除苦力怕（第四趟）与爆破阻力数据。
 *
 * QR → 场景映射（与原版一致）：
 *   亮模块 → 土路（平坦、高亮度，扫码的"白"）
 *   暗模块 → 按到网格中心距离分三种：
 *     d < TRUNK_RADIUS            → 树干（向上堆 TRUNK_LAYERS 层）
 *     d ≥ canopyOuterRadius       → 草地
 *     其余                        → 花冠层 + 地面落瓣
 * ============================================================ */

(function (global) {
  'use strict';

  /* 与原项目 constants.ts 一致的共享常量 */
  const C = {
    BLOCK_SIZE: 0.0245,
    CUBE_HEIGHT: 0.0245,
    TRUNK_RADIUS: 2.5,
    TRUNK_LAYERS: 12,
    MAX_CANOPY_LAYERS: 12,
    CANOPY_OUTER_RADIUS_FACTOR: 0.46,
    MAX_GRID_SIZE: 41, // v6 QR 上限；超出则提示内容过长
    ISO_ANGLE_Y: 0.78,
    ISO_ANGLE_X: -0.55,
    FLAT_ANGLE_Y: 0.0,
    FLAT_ANGLE_X: -1.5708,
    LERP_SPEED: 4.0,
    VIEW_SCALE_3D: 1.6,
    VIEW_SCALE_2D: 2.1,
    Y_OFFSET_2D: 0.08,
    X_OFFSET_2D: 0.015,
  };
  C.MAX_BLOCKS = C.MAX_GRID_SIZE * C.MAX_GRID_SIZE * 18;

  const DEFAULT_QR_CONTENT = 'https://frostpolaris.cn';

  /* 方块类型（原 types.ts 基础上：去掉 Creeper，新增空岛底座材质） */
  const BlockType = {
    Dirt: 0,
    Petal: 1,
    Bark: 2,
    Grass: 3,
    FallenPetals: 4,
    Soil: 5,
    Stone: 6,
  };

  /**
   * 生成 QR 布尔矩阵。matrix[row][col] === true 为暗模块。
   * @throws {Error} code==='TOO_LARGE' 时内容过长
   */
  function generateQRMatrix(content) {
    const text = content && content.length ? content : DEFAULT_QR_CONTENT;
    let matrix = tryLevel(text, 'M');
    if (!matrix) matrix = tryLevel(text, 'L');
    if (!matrix) {
      const err = new Error('QR 内容过长，无法放入 ' + C.MAX_GRID_SIZE + '×' + C.MAX_GRID_SIZE + ' 网格');
      err.code = 'TOO_LARGE';
      throw err;
    }
    return matrix;
  }

  function tryLevel(text, ecc) {
    try {
      const qr = qrcode(0, ecc);
      qr.addData(text);
      qr.make();
      const size = qr.getModuleCount();
      if (size > C.MAX_GRID_SIZE) return null;
      const m = [];
      for (let row = 0; row < size; row++) {
        const line = [];
        for (let col = 0; col < size; col++) line.push(qr.isDark(row, col));
        m.push(line);
      }
      return m;
    } catch (e) {
      if (e && e.code === 'TOO_LARGE') throw e;
      return null; // 编码失败（非法字符等）→ 换纠错级再试 / 最终走默认内容
    }
  }

  /** 有机变化的伪随机函数（与原版一致） */
  function pseudoRandom(col, row, seed) {
    const s = Math.sin(col * 127.1 + row * 311.7 + seed * 43.7) * 43758.5;
    return s - Math.floor(s);
  }

  /**
   * 由 QR 矩阵生成体素数据（三趟：地面 / 树干 / 花冠）。
   * positions 每块 [col, row, 0, 0]；baseY 为方块底部世界高度。
   */
  function generateBlockData(matrix) {
    const gridSize = matrix.length;
    const cx = gridSize / 2;
    const cy = gridSize / 2;

    const positions = [];
    const baseY = [];
    const types = [];
    let blockCount = 0;

    const canopyBaseHeight = C.TRUNK_LAYERS * C.CUBE_HEIGHT;
    const canopyOuterRadius = gridSize * C.CANOPY_OUTER_RADIUS_FACTOR;

    const push = (col, row, layerY, type) => {
      if (blockCount >= C.MAX_BLOCKS) return; // 岛体等装饰超容时静默截断
      positions.push(col, row, 0, 0);
      baseY.push(layerY);
      types.push(type);
      blockCount++;
    };

    // 第一趟：地面层（土路 / 树干底座 / 草地 / 落瓣）
    for (let row = 0; row < gridSize; row++) {
      for (let col = 0; col < gridSize; col++) {
        const isQrDark = matrix[row][col];
        const dx = col - cx;
        const dy = row - cy;
        const dist = Math.sqrt(dx * dx + dy * dy);

        let type = BlockType.Dirt;
        if (!isQrDark) {
          type = BlockType.Dirt;
        } else if (dist < C.TRUNK_RADIUS) {
          type = BlockType.Bark;
        } else if (dist >= canopyOuterRadius) {
          type = BlockType.Grass;
        } else {
          type = BlockType.FallenPetals;
        }
        push(col, row, 0, type);
      }
    }

    // 第二趟：树干竖直堆叠（跳过第 0 层，第一趟已放）
    for (let row = 0; row < gridSize; row++) {
      for (let col = 0; col < gridSize; col++) {
        if (!matrix[row][col]) continue;
        const dx = col - cx;
        const dy = row - cy;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < C.TRUNK_RADIUS) {
          for (let layer = 1; layer < C.TRUNK_LAYERS; layer++) {
            push(col, row, layer * C.CUBE_HEIGHT, BlockType.Bark);
          }
        }
      }
    }

    // 第三趟：穹顶形花冠
    for (let row = 0; row < gridSize; row++) {
      for (let col = 0; col < gridSize; col++) {
        if (!matrix[row][col]) continue;
        const dx = col - cx;
        const dy = row - cy;
        const dist = Math.sqrt(dx * dx + dy * dy);

        if (dist < canopyOuterRadius) {
          const t = 1 - dist / canopyOuterRadius;

          // 穹顶：中心层数多、边缘少（3..12 层）
          const layersHere = Math.max(
            3,
            Math.round(C.MAX_CANOPY_LAYERS * (0.25 + 0.75 * t * t))
          );

          for (let layer = 0; layer < layersHere; layer++) {
            const layerY = canopyBaseHeight + layer * C.CUBE_HEIGHT;
            const domeOffset = Math.floor(t * 3) * C.CUBE_HEIGHT;
            push(col, row, layerY + domeOffset, BlockType.Petal);
          }

          // 顶部随机加块制造有机轮廓
          const extraCount = Math.floor(pseudoRandom(col, row, 500) * 4);
          for (let e = 0; e < extraCount; e++) {
            const extraLayer = layersHere + e;
            const domeOffset = Math.floor(t * 3) * C.CUBE_HEIGHT;
            push(
              col,
              row,
              canopyBaseHeight + extraLayer * C.CUBE_HEIGHT + domeOffset,
              BlockType.Petal
            );
          }
        }
      }
    }

    // 第四趟：空岛底座 —— 顶面之下逐层收窄的悬浮岛体。
    // 类 Minecraft 空岛：顶面之下先 2 层泥土，往下是岩石，
    // 深度由"到中心距离 + 每格噪声"共同决定，边缘浅、中心深，
    // 底缘参差形成倒悬的岛底。俯视时完全被 QR 顶面遮挡，只影响 3D 观感。
    for (let row = 0; row < gridSize; row++) {
      for (let col = 0; col < gridSize; col++) {
        const dx = (col + 0.5 - cx) / (gridSize / 2);
        const dy = (row + 0.5 - cy) / (gridSize / 2);
        const d = Math.min(1, Math.sqrt(dx * dx + dy * dy)); // 0 中心 .. 1 边缘
        const n = pseudoRandom(col, row, 900);
        const base = 2 + 7 * Math.pow(1 - d, 1.4); // 边缘 2 层，中心约 9 层
        const depth = Math.max(1, Math.round(base * (0.65 + 0.7 * n)));
        for (let k = 1; k <= depth; k++) {
          const type = k <= 2 ? BlockType.Soil : BlockType.Stone;
          push(col, row, -k * C.CUBE_HEIGHT, type);
        }
      }
    }

    return { positions, baseY, types, gridSize, numBlocks: blockCount };
  }

  global.BlossomScene = {
    C,
    BlockType,
    DEFAULT_QR_CONTENT,
    generateQRMatrix,
    generateBlockData,
  };
})(globalThis);
