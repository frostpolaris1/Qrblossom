/* ============================================================
 * shaders.js — WGSL 着色器（移植自原项目 shaders/*.ts）
 *
 * 相对原项目的改动：
 *   - 移除苦力怕 rig、爆破弹道、碎片翻滚、重建、镜头震动
 *   - 调色板从硬编码常量改为 Palette uniform（30 × vec4），
 *     切换主题零重编译；字段顺序对应 themes.js 的 packTheme
 *   - 新增花瓣飘落氛围层（billboard 面片，平面扫码时淡出）
 *
 * 光照模型与原版一致：
 *   diffuse = albedo × (ambient + sun·NdSun·0.65
 *             + skyFill·NdUp·0.25 + bounce·0.2)
 *   输出前 ACES filmic × 1.05 曝光 + pow(1/2.2) gamma
 * ============================================================ */

(function (global) {
  'use strict';

  const C = global.BlossomScene.C;

  // 注入 WGSL 的浮点字面量：整数补 .0
  const f = (v) => (Number.isInteger(v) ? v + '.0' : String(v));

  // 花瓣飘落实例数（单 draw call；量级与树冠冠幅匹配）
  const PETAL_COUNT = 96;

  /* ---------- 公共结构 ---------- */

  const frameStruct = /* wgsl */ `
struct Frame {
  aspectRatio: f32,
  time: f32,
  blockCount: f32,
  progress: f32,
  gridSize: f32,
  petalAlpha: f32,
  pad0: f32,
  flatScale: f32,
  lift3D: f32,
  lift2D: f32,
  scale3D: f32,
  pad4: f32, pad5: f32, pad6: f32, pad7: f32, pad8: f32,
}
`;

  // 与 themes.js packTheme 的写入顺序严格一致（34 × vec4 = 544B）
  const paletteStruct = /* wgsl */ `
struct Palette {
  bg: vec4f,
  sun: vec4f,
  ambient: vec4f,
  skyFill: vec4f,
  bounce: vec4f,
  shadowTint: vec4f,   // rgb 色调, a = 强度
  topWarmTint: vec4f,  // rgb 顶面暖色调, a = 树冠投影地面缩放
  sideTint: vec4f,
  bottomTint: vec4f,
  dirtLight: vec4f, dirtMid: vec4f, dirtDark: vec4f,
  petal0: vec4f, petal1: vec4f, petal2: vec4f, petal3: vec4f,
  bark0: vec4f, bark1: vec4f, bark2: vec4f, bark3: vec4f,
  grassBright: vec4f, grassMid: vec4f, grassDark: vec4f,
  grassBrown: vec4f, grassOlive: vec4f,
  fallenBL: vec4f, fallenBD: vec4f, fallenGL: vec4f, fallenGD: vec4f,
  fallenBottom: vec4f,
  soilA: vec4f, soilB: vec4f,
  stoneA: vec4f, stoneB: vec4f,
}
`;

  /* ---------- 公共工具 ---------- */

  const shaderUtils = /* wgsl */ `
fn hash31(p: f32) -> vec3f {
  var q = fract(vec3f(p * 0.1031, p * 0.1030, p * 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}

fn hash11(p: f32) -> f32 {
  return fract(sin(p * 78.233) * 43758.5453);
}

fn acesFilm(x: vec3f) -> vec3f {
  let a = 2.51; let b = 0.03; let c = 2.43; let d = 0.59; let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}
`;

  // 场景 → 裁剪空间的共享投影（等轴测 ⇄ 俯视插值），含深度
  const projFn = /* wgsl */ `
const ISO_Y = ${f(C.ISO_ANGLE_Y)};
const ISO_X = ${f(C.ISO_ANGLE_X)};
const FLAT_Y = ${f(C.FLAT_ANGLE_Y)};
const FLAT_X = ${f(C.FLAT_ANGLE_X)};
const VIEW_SCALE_2D = ${f(C.VIEW_SCALE_2D)};
const X_OFFSET_2D = ${f(C.X_OFFSET_2D)};

fn projXZ(p: vec3f) -> vec3f {
  let progress = uniforms.progress;
  let aY = mix(ISO_Y, FLAT_Y, progress);
  let aX = mix(ISO_X, FLAT_X, progress);
  let cy = cos(aY); let sy = sin(aY);
  let cx = cos(aX); let sx = sin(aX);
  let ry_x = p.x * cy - p.z * sy;
  let ry_z = p.x * sy + p.z * cy;
  let rx_y = p.y * cx - ry_z * sx;
  let rx_z = p.y * sx + ry_z * cx;
  // scale3D 由 JS 按画布尺寸与空岛包络自适应计算后传入
  let viewScale = mix(uniforms.scale3D, uniforms.flatScale, progress);
  let ar = uniforms.aspectRatio;
  let scaleX = viewScale / max(ar, 1.0);
  let scaleY = viewScale / max(1.0 / ar, 1.0);
  let xOff = mix(0.0, X_OFFSET_2D, progress);
  // 垂直位置：3D 时抬升让树居中偏高（底座悬在面板上方），
  // 平面时居中（面板已淡出，扫码区最大化）
  let liftY = mix(uniforms.lift3D, uniforms.lift2D, progress);
  return vec3f(
    (ry_x + xOff) * scaleX,
    rx_y * scaleY - liftY,
    rx_z * 0.05 + 0.5
  );
}
`;

  const bindingsSimple = `
@group(0) @binding(0) var<uniform> uniforms: Frame;
@group(0) @binding(1) var<uniform> pal: Palette;
`;

  /* ============================================================
   * 天空 —— 全屏三角形，纯主题背景色
   * ============================================================ */

  const skyVertexShader = /* wgsl */ `
${frameStruct}
${paletteStruct}
${bindingsSimple}

struct SkyOut {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn main(@builtin(vertex_index) vi: u32) -> SkyOut {
  var tri = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f(3.0, -1.0),
    vec2f(-1.0, 3.0)
  );
  let p = tri[vi];
  var o: SkyOut;
  o.position = vec4f(p, 1.0, 1.0);
  o.uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return o;
}
`;

  const skyFragmentShader = /* wgsl */ `
${frameStruct}
${paletteStruct}
${bindingsSimple}

@fragment
fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  return vec4f(pal.bg.rgb, 1.0);
}
`;

  /* ============================================================
   * 地面软阴影 —— 高斯衰减椭圆，随场景一起被投影；
   * 视角压平过程中沿光向轻微偏移（保留原版细节）
   * ============================================================ */

  const shadowVertexShader = /* wgsl */ `
${frameStruct}
${paletteStruct}
${shaderUtils}
${projFn}
${bindingsSimple}

struct ShadowOut {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn main(@builtin(vertex_index) vi: u32) -> ShadowOut {
  var quadVerts = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0)
  );

  let qv = quadVerts[vi];
  var o: ShadowOut;
  o.uv = qv * 0.5 + 0.5;

  let gridSize = uniforms.gridSize;
  let blockSize = ${f(C.BLOCK_SIZE)};
  let halfGrid = gridSize * blockSize * 0.5;
  let shadowScale = 0.85;

  let progress = uniforms.progress;
  let shadowHeight = 0.48;
  let lightDirXZ = vec2f(-0.5, -0.5);
  let shadowOffset = -lightDirXZ * shadowHeight * 0.35 * (1.0 - progress);

  let localX = qv.x * halfGrid * shadowScale + shadowOffset.x;
  let localY = -shadowHeight;
  let localZ = qv.y * halfGrid * shadowScale + shadowOffset.y;

  let pp = projXZ(vec3f(localX, localY, localZ));
  o.position = vec4f(pp.xy, 0.99, 1.0);
  return o;
}
`;

  const shadowFragmentShader = /* wgsl */ `
${frameStruct}
${paletteStruct}
${bindingsSimple}

@fragment
fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let centered = uv * 2.0 - 1.0;
  let dist = length(centered);

  let falloff = exp(-dist * dist * 2.5);
  let alpha = pal.shadowTint.a * falloff;
  return vec4f(pal.shadowTint.rgb * alpha, alpha);
}
`;

  /* ============================================================
   * 方块 —— 每块 36 顶点由 vertex_index 程序化生成，
   * per-block 数据来自三个只读 storage buffer
   * ============================================================ */

  const blocksVertexShader = /* wgsl */ `
${frameStruct}
${paletteStruct}
${shaderUtils}
${projFn}

@group(0) @binding(0) var<uniform> uniforms: Frame;
@group(0) @binding(2) var<storage, read> blockTypes: array<u32>;
@group(0) @binding(3) var<storage, read> blockPositions: array<vec4f>;
@group(0) @binding(4) var<storage, read> blockBaseY: array<f32>;

const BLOCK = ${f(C.BLOCK_SIZE)};

struct BlockOutput {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) normal: vec3f,
  @location(2) blockType: f32,
  @location(3) col: f32,
  @location(4) row: f32,
  @location(5) layer: f32,
}

@vertex
fn main(@builtin(vertex_index) vertexIndex: u32) -> BlockOutput {
  var output: BlockOutput;
  let blockIdx = vertexIndex / 36u;
  let localVertIdx = vertexIndex % 36u;
  let faceIdx = localVertIdx / 6u;
  let vertIdx = localVertIdx % 6u;

  let blockCount = u32(uniforms.blockCount);
  if (blockIdx >= blockCount) {
    output.position = vec4f(0.0, 0.0, -10.0, 1.0);
    return output;
  }

  let posData = blockPositions[blockIdx];
  let typePacked = blockTypes[blockIdx];

  let gridSize = uniforms.gridSize;
  let halfGrid = gridSize * BLOCK * 0.5;
  let cubeSize = BLOCK;
  let h = cubeSize;
  let hw = cubeSize * 0.5;
  let hd = cubeSize * 0.5;

  output.col = posData.x;
  output.row = posData.y;
  output.layer = blockBaseY[blockIdx] / BLOCK;
  output.blockType = f32(typePacked);

  let restCentre = vec3f(
    posData.x * BLOCK - halfGrid,
    blockBaseY[blockIdx] + h * 0.5,
    // z 轴镜像：平面俯视（FLAT_ANGLE_X=-π/2）时 NDC +y 朝上，
    // 不镜像会让 QR 相对矩阵垂直翻转（镜像图无法被解码器识别）
    halfGrid - posData.y * BLOCK
  );

  // 六个面由顶点索引推出；offset 绕方块中心对称，
  // normal 供片元做方向光照
  var quadVerts = array<vec2f, 6>(
    vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0),
    vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0)
  );
  let qv = quadVerts[vertIdx];

  var offset = vec3f(0.0);
  var normal = vec3f(0.0);
  if (faceIdx == 0u) {
    offset = vec3f((qv.x - 0.5) * cubeSize, hw, (qv.y - 0.5) * cubeSize);
    normal = vec3f(0.0, 1.0, 0.0);
  } else if (faceIdx == 1u) {
    offset = vec3f((qv.x - 0.5) * cubeSize, -hw, (0.5 - qv.y) * cubeSize);
    normal = vec3f(0.0, -1.0, 0.0);
  } else if (faceIdx == 2u) {
    offset = vec3f((qv.x - 0.5) * cubeSize, (qv.y - 0.5) * h, hd);
    normal = vec3f(0.0, 0.0, 1.0);
  } else if (faceIdx == 3u) {
    offset = vec3f((0.5 - qv.x) * cubeSize, (qv.y - 0.5) * h, -hd);
    normal = vec3f(0.0, 0.0, -1.0);
  } else if (faceIdx == 4u) {
    offset = vec3f(hw, (qv.y - 0.5) * h, (qv.x - 0.5) * cubeSize);
    normal = vec3f(1.0, 0.0, 0.0);
  } else {
    offset = vec3f(-hw, (qv.y - 0.5) * h, (0.5 - qv.x) * cubeSize);
    normal = vec3f(-1.0, 0.0, 0.0);
  }

  output.uv = qv;
  output.normal = normal;

  let pp = projXZ(restCentre + offset);
  output.position = vec4f(pp.xy, pp.z, 1.0);
  return output;
}
`;

  const blocksFragmentShader = /* wgsl */ `
${frameStruct}
${paletteStruct}
${shaderUtils}
${bindingsSimple}

@fragment
fn main(
  @location(0) uv: vec2f,
  @location(1) normalIn: vec3f,
  @location(2) blockTypeIn: f32,
  @location(3) colIn: f32,
  @location(4) rowIn: f32,
  @location(5) layerIn: f32
) -> @location(0) vec4f {
  let N = normalize(normalIn);
  let blockType = i32(blockTypeIn + 0.5);
  let progress = uniforms.progress;

  let sunDir = normalize(vec3f(-0.5, 0.8, -0.5));
  let NdSun = max(dot(N, sunDir), 0.0);
  let NdUp = max(dot(N, vec3f(0.0, 1.0, 0.0)), 0.0);

  // ---------------- 每块噪声（与原版一致的两路哈希） --------
  let layer = layerIn;
  let seed = vec2f(colIn, rowIn);
  let blockSeed = seed.x * 17.3 + seed.y * 31.1 + layer * 73.7;
  let noise1 = fract(sin(blockSeed) * 43758.5);
  let noise2 = fract(sin(blockSeed * 1.7 + 127.1) * 43758.5);

  // ---------------- 树冠在地面的投影 ------------------------
  let gridSize = uniforms.gridSize;
  let cx = gridSize * 0.5;
  let cy = gridSize * 0.5;
  let dx = colIn - (cx + 1.5);
  let dy = rowIn - (cy + 1.5);
  let distFromShadowCenter = sqrt(dx * dx + dy * dy);
  let canopyRadius = gridSize * 0.46;
  let trunkRadius = 2.5;
  let shadowT = 1.0 - smoothstep(trunkRadius, canopyRadius, distFromShadowCenter);
  // 白花系主题缩小该系数，防止土路被压得比花瓣更暗（见 themes.js）
  let treeShadow = 1.0 - shadowT * 0.35 * pal.topWarmTint.a;

  // 花冠自遮挡：下层更暗
  let maxCanopyLayer = 15.0;
  let layerRatio = min(layer / maxCanopyLayer, 1.0);
  let canopyAO = 0.65 + layerRatio * 0.35;

  var albedo = vec3f(0.5);

  // ==========================================================
  // 顶面 —— 扫码器唯一看到的面
  // ==========================================================
  if (N.y > 0.5) {
    let topWarm = pal.topWarmTint.rgb;

    if (blockType == 0) {
      // 土路（QR 亮模块）：保持最高亮度。
      // 画板外的格子属于静区边环——不做树影、压平噪声，
      // 保持均匀浅色，给扫码器一个稳定的静区。
      var outside = false;
      if (colIn < 0.0 || colIn >= gridSize || rowIn < 0.0 || rowIn >= gridSize) {
        outside = true;
      }
      var dirtColor = pal.dirtMid.rgb;
      let t = noise1;
      if (t < 0.5) {
        dirtColor = mix(pal.dirtLight.rgb, pal.dirtMid.rgb, t / 0.5);
      } else {
        dirtColor = mix(pal.dirtMid.rgb, pal.dirtDark.rgb, (t - 0.5) / 0.5);
      }
      if (outside) {
        dirtColor = pal.dirtLight.rgb * (0.985 + 0.03 * noise1);
      }
      let shift = (noise2 - 0.5) * 0.1;
      let shade = select(treeShadow, 1.0, outside);
      let shiftScale = select(1.0, 0.3, outside);
      albedo = dirtColor * (1.0 + shift * shiftScale) * shade * topWarm;

    } else if (blockType == 1) {
      // 花瓣（QR 暗模块 · 树冠）
      var cherryColor = pal.petal1.rgb;
      let t = noise1;
      if (t < 0.33) {
        cherryColor = mix(pal.petal0.rgb, pal.petal1.rgb, t / 0.33);
      } else if (t < 0.66) {
        cherryColor = mix(pal.petal1.rgb, pal.petal2.rgb, (t - 0.33) / 0.33);
      } else {
        cherryColor = mix(pal.petal2.rgb, pal.petal3.rgb, (t - 0.66) / 0.34);
      }
      let shift = (noise2 - 0.5) * 0.07; // ±3.5%：抖动过大会把最浅花瓣推过扫码阈值
      cherryColor = cherryColor * (1.0 + shift);

      // 边缘圆角变暗在压平（扫码）时淡出，保证对比纯净
      let edgeX = min(uv.x, 1.0 - uv.x);
      let edgeY = min(uv.y, 1.0 - uv.y);
      let edgeDist = min(edgeX, edgeY);
      let roundedEdge = smoothstep(0.0, 0.12, edgeDist);
      let edgeDarken = mix(0.88, 1.0, roundedEdge);
      let finalEdge = mix(edgeDarken, 1.0, progress);

      albedo = cherryColor * topWarm * canopyAO * finalEdge;

    } else if (blockType == 2) {
      // 树干
      var barkColor = pal.bark1.rgb;
      let t = noise1;
      if (t < 0.33) {
        barkColor = mix(pal.bark0.rgb, pal.bark1.rgb, t / 0.33);
      } else if (t < 0.66) {
        barkColor = mix(pal.bark1.rgb, pal.bark2.rgb, (t - 0.33) / 0.33);
      } else {
        barkColor = mix(pal.bark2.rgb, pal.bark3.rgb, (t - 0.66) / 0.34);
      }
      let shift = (noise2 - 0.5) * 0.2;
      barkColor = barkColor * (1.0 + shift);

      let trunkMaxLayer = 12.0;
      let heightRatio = min(layer / trunkMaxLayer, 1.0);
      let aoShadow = 0.6 + heightRatio * 0.4;

      let edgeX = min(uv.x, 1.0 - uv.x);
      let edgeY = min(uv.y, 1.0 - uv.y);
      let edgeDist = min(edgeX, edgeY);
      let cornerDist = length(vec2f(0.5 - abs(uv.x - 0.5), 0.5 - abs(uv.y - 0.5)));
      let roundedEdge = smoothstep(0.0, 0.18, edgeDist) * smoothstep(0.25, 0.5, cornerDist);
      let edgeAO = mix(0.55, 1.0, roundedEdge);

      albedo = barkColor * aoShadow * edgeAO * topWarm;

    } else if (blockType == 3) {
      // 草地（QR 暗模块 · 冠外）
      var grassColor = pal.grassMid.rgb;
      let t = noise1;
      if (t < 0.3) {
        grassColor = mix(pal.grassBright.rgb, pal.grassMid.rgb, t / 0.3);
      } else if (t < 0.6) {
        grassColor = mix(pal.grassMid.rgb, pal.grassDark.rgb, (t - 0.3) / 0.3);
      } else if (t < 0.8) {
        grassColor = mix(pal.grassDark.rgb, pal.grassBrown.rgb, (t - 0.6) / 0.2);
      } else {
        grassColor = mix(pal.grassBrown.rgb, pal.grassOlive.rgb, (t - 0.8) / 0.2);
      }
      let shift = (noise2 - 0.5) * 0.08; // ±4%：草地抖动过大会把最浅档推过扫码阈值
      albedo = grassColor * (1.0 + shift) * topWarm;

    } else if (blockType == 5) {
      // 空岛泥土顶面（正常视角几乎不可见，被 QR 层覆盖）
      albedo = pal.soilA.rgb * topWarm;
    } else if (blockType == 6) {
      albedo = pal.stoneA.rgb * topWarm;
    } else {
      // 落瓣层（树冠下装饰）
      var fallenColor = pal.fallenBL.rgb;
      if (noise1 < 0.5) {
        fallenColor = mix(pal.fallenBL.rgb, pal.fallenBD.rgb, noise2);
      } else {
        fallenColor = mix(pal.fallenGL.rgb, pal.fallenGD.rgb, noise2);
      }
      let shift = (noise2 - 0.5) * 0.15;
      albedo = fallenColor * (1.0 + shift) * treeShadow * topWarm;
    }

  // ==========================================================
  // 侧面
  // ==========================================================
  } else if (abs(N.z) > 0.5 || abs(N.x) > 0.5) {
    let sunLight = max(dot(N, sunDir), 0.0);
    let shade = 0.3 + sunLight * 0.65;
    let tint = pal.sideTint.rgb;

    if (blockType == 0) {
      var dirtColor = pal.dirtMid.rgb;
      let t = noise1;
      if (t < 0.33) {
        dirtColor = mix(pal.dirtLight.rgb, pal.dirtMid.rgb, t / 0.33);
      } else if (t < 0.66) {
        dirtColor = mix(pal.dirtMid.rgb, pal.dirtDark.rgb, (t - 0.33) / 0.33);
      } else {
        dirtColor = pal.dirtDark.rgb * (1.0 - (t - 0.66) * 0.3);
      }
      let shift = (noise2 - 0.5) * 0.2;
      albedo = dirtColor * (1.0 + shift) * shade * tint;

    } else if (blockType == 1) {
      var cherryColor = pal.petal1.rgb;
      let t = noise1;
      if (t < 0.33) {
        cherryColor = mix(pal.petal0.rgb, pal.petal1.rgb, t / 0.33);
      } else if (t < 0.66) {
        cherryColor = mix(pal.petal1.rgb, pal.petal2.rgb, (t - 0.33) / 0.33);
      } else {
        cherryColor = mix(pal.petal2.rgb, pal.petal3.rgb, (t - 0.66) / 0.34);
      }
      let shift = (noise2 - 0.5) * 0.25;
      cherryColor = cherryColor * (1.0 + shift);

      let edgeX = min(uv.x, 1.0 - uv.x);
      let edgeY = min(uv.y, 1.0 - uv.y);
      let edgeDist = min(edgeX, edgeY);
      let roundedEdge = smoothstep(0.0, 0.12, edgeDist);
      let edgeDarken = mix(0.7, 1.0, roundedEdge);

      albedo = cherryColor * shade * tint * canopyAO * edgeDarken;

    } else if (blockType == 2) {
      var barkColor = pal.bark1.rgb;
      let t = noise1;
      if (t < 0.33) {
        barkColor = mix(pal.bark0.rgb, pal.bark1.rgb, t / 0.33);
      } else if (t < 0.66) {
        barkColor = mix(pal.bark1.rgb, pal.bark2.rgb, (t - 0.33) / 0.33);
      } else {
        barkColor = mix(pal.bark2.rgb, pal.bark3.rgb, (t - 0.66) / 0.34);
      }
      let shift = (noise2 - 0.5) * 0.2;
      barkColor = barkColor * (1.0 + shift);

      let trunkMaxLayer = 12.0;
      let heightRatio = min(layer / trunkMaxLayer, 1.0);
      let aoShadow = 0.55 + heightRatio * 0.45;
      let edgeX = min(uv.x, 1.0 - uv.x);
      let edgeY = min(uv.y, 1.0 - uv.y);
      let edgeDist = min(edgeX, edgeY);
      let roundedEdge = smoothstep(0.0, 0.15, edgeDist);
      let edgeAO = mix(0.5, 1.0, roundedEdge);
      let verticalAO = 0.8 + uv.y * 0.2;

      albedo = barkColor * aoShadow * verticalAO * edgeAO * shade * tint;

    } else if (blockType == 3) {
      var grassColor = pal.grassMid.rgb;
      let t = noise1;
      if (t < 0.3) {
        grassColor = mix(pal.grassBright.rgb, pal.grassMid.rgb, t / 0.3);
      } else if (t < 0.6) {
        // 原版修正过的分段（避免负系数外推导致侧面偏亮）
        grassColor = mix(pal.grassMid.rgb, pal.grassDark.rgb, (t - 0.3) / 0.3);
      } else if (t < 0.8) {
        grassColor = mix(pal.grassDark.rgb, pal.grassBrown.rgb, (t - 0.6) / 0.2);
      } else {
        grassColor = mix(pal.grassBrown.rgb, pal.grassOlive.rgb, (t - 0.8) / 0.2);
      }
      let shift = (noise2 - 0.5) * 0.2;
      albedo = grassColor * (1.0 + shift) * shade * tint;

    } else if (blockType == 5 || blockType == 6) {
      // 空岛底座：上层数土、下层岩石，按深度插值；
      // 明暗噪声是"块级常量"（整块一档），不是逐像素渐变——像素风的关键
      let isSoil = blockType == 5;
      let ca = select(pal.stoneA.rgb, pal.soilA.rgb, isSoil);
      let cb = select(pal.stoneB.rgb, pal.soilB.rgb, isSoil);
      let t = clamp(-layer / 7.0, 0.0, 1.0);
      var islandColor = mix(ca, cb, t);
      islandColor *= 0.88 + 0.24 * noise1;
      albedo = islandColor * shade * tint;

    } else {
      var fallenColor = mix(pal.fallenBD.rgb, pal.fallenGD.rgb, noise1 * 0.6);
      let shift = (noise2 - 0.5) * 0.15;
      albedo = fallenColor * (1.0 + shift) * shade * tint;
    }

  // ==========================================================
  // 底面
  // ==========================================================
  } else {
    let bottomTint = pal.bottomTint.rgb;
    if (blockType == 0) {
      albedo = pal.dirtDark.rgb * 0.5 * bottomTint;
    } else if (blockType == 1) {
      albedo = pal.petal3.rgb * 0.5 * bottomTint;
    } else if (blockType == 2) {
      albedo = pal.bark3.rgb * 0.5 * bottomTint;
    } else if (blockType == 3) {
      albedo = pal.grassDark.rgb * 0.5 * bottomTint;
    } else if (blockType == 5) {
      albedo = pal.soilB.rgb * 0.55 * bottomTint;
    } else if (blockType == 6) {
      albedo = pal.stoneB.rgb * 0.55 * bottomTint;
    } else {
      albedo = pal.fallenBottom.rgb * 0.6 * bottomTint;
    }
  }

  // ---------------- 最终光照 + 色调映射 ----------------------
  let diffuse = albedo *
    (pal.ambient.rgb +
     pal.sun.rgb * NdSun * 0.65 +
     pal.skyFill.rgb * NdUp * 0.25 +
     pal.bounce.rgb * 0.2);

  var hdr = diffuse;
  hdr = acesFilm(hdr * 1.05);
  hdr = pow(hdr, vec3f(1.0 / 2.2));

  return vec4f(hdr, 1.0);
}
`;

  /* ============================================================
   * 花瓣飘落氛围 —— 单 draw call 实例化 billboard 面片；
   * 全部属性由 instance_index 哈希推导，无 CPU 粒子状态；
   * 压平扫码时整体淡出（frame.petalAlpha 由 JS 计算）
   * ============================================================ */

  const petalsVertexShader = /* wgsl */ `
${frameStruct}
${paletteStruct}
${shaderUtils}
${projFn}
${bindingsSimple}

const BLOCK = ${f(C.BLOCK_SIZE)};
const PETALS = ${PETAL_COUNT}u;

struct PetalOut {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) mixAmt: f32,
  @location(2) alphaFac: f32,
  @location(3) alphaVar: f32,
}

@vertex
fn main(
  @builtin(vertex_index) vi: u32,
  @builtin(instance_index) ii: u32
) -> PetalOut {
  var quadVerts = array<vec2f, 6>(
    vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0),
    vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0)
  );
  let qv = quadVerts[vi];

  let h = hash31(f32(ii) * 7.31 + 13.7);
  let h4 = hash11(f32(ii) * 1.93 + 4.71);

  // 散布圆与"树冠投影阴影"严格对齐：
  //   圆心 = 网格 (cx+1.5, cy+1.5) 块（与片元树影同心），
  //   半径 = 0.46 × gridSize 块的 85%，摆动后仍有硬性半径钳制，
  //   保证粒子量与范围都不超出树冠投影范围。
  let shadowCx = 1.5 * BLOCK;
  let shadowCz = 1.5 * BLOCK;
  let span = uniforms.gridSize * BLOCK * ${f(C.CANOPY_OUTER_RADIUS_FACTOR)} * 0.85;

  // 下落区间：树冠底面 → 地面（不高于树冠，不遮挡树冠）
  let topY = ${f(C.TRUNK_LAYERS)} * BLOCK;

  let speed = 0.05 + 0.07 * h.x;               // 循环 / 秒
  let yNorm = 1.0 - fract(h4 + uniforms.time * speed);
  let y = yNorm * topY;

  // 摆幅收敛到 ±0.6 块以内，避免粒子荡出投影圆
  let swayAmp = BLOCK * (0.3 + 0.45 * h.y) * (0.3 + 0.5 * (1.0 - yNorm));
  var x = shadowCx + (h.y - 0.5) * 2.0 * span
        + sin(uniforms.time * (0.5 + h.x * 0.9) + h.z * 6.2832) * swayAmp;
  var z = shadowCz + (h.z - 0.5) * 2.0 * span
        + cos(uniforms.time * (0.4 + h4 * 0.8) + h.y * 6.2832) * swayAmp * 0.7;

  // 硬性半径钳制：任何相位下都不越出阴影圆
  let off = vec2f(x - shadowCx, z - shadowCz);
  let dist = length(off);
  if (dist > span) {
    let k = span / dist;
    x = shadowCx + off.x * k;
    z = shadowCz + off.y * k;
  }

  // 像素小粒：约 1/3 块方砖，远小于旧版的半块
  let size = BLOCK * (0.3 + 0.22 * h.z);

  // 世界空间 billboard 基向量 = 投影旋转的逆作用到裁剪轴
  let progress = uniforms.progress;
  let aY = mix(ISO_Y, FLAT_Y, progress);
  let aX = mix(ISO_X, FLAT_X, progress);
  let saY = sin(aY); let caY = cos(aY);
  let saX = sin(aX); let caX = cos(aX);
  let wRight = vec3f(caY, 0.0, -saY);
  let wUp = vec3f(-saX * saY, caX, -saX * caY);

  // 翻转飘动：绕视线缓慢旋转基向量
  let phi = uniforms.time * (1.2 + 2.0 * h.x) + h.z * 6.2832;
  let fp = vec3f(cos(phi), sin(phi), 0.0);
  let rB = wRight * fp.x + wUp * fp.y;
  let uB = wUp * fp.x - wRight * fp.y;

  let centre = vec3f(x, y, z);
  var o: PetalOut;
  let corner = centre + rB * ((qv.x - 0.5) * size) + uB * ((qv.y - 0.5) * size);
  let pp = projXZ(corner);
  o.position = vec4f(pp.xy, pp.z, 1.0);
  o.uv = qv;
  o.mixAmt = h.x;
  o.alphaFac = smoothstep(0.02, 0.16, yNorm);
  o.alphaVar = 0.55 + 0.4 * fract(h.y * 7.77); // 每粒 0.55~0.95 半透明
  return o;
}
`;

  const petalsFragmentShader = /* wgsl */ `
${frameStruct}
${paletteStruct}
${bindingsSimple}

@fragment
fn main(
  @location(0) uv: vec2f,
  @location(1) mixAmt: f32,
  @location(2) alphaFac: f32,
  @location(3) alphaVar: f32
) -> @location(0) vec4f {
  // 像素粒子：硬边方块 + 对角线二分明暗（左上亮、右下暗），
  // 半透明、小尺寸，向 Minecraft 的方块粒子看齐
  let lightSide = step(uv.x + uv.y, 1.0);
  var col = mix(pal.petal1.rgb, pal.petal0.rgb, mixAmt);
  col *= mix(0.8, 1.1, lightSide);

  let a = alphaFac * alphaVar * clamp(uniforms.petalAlpha, 0.0, 1.0);
  return vec4f(col * a, a);
}
`;

  const api = {
    skyVertexShader,
    skyFragmentShader,
    shadowVertexShader,
    shadowFragmentShader,
    blocksVertexShader,
    blocksFragmentShader,
    petalsVertexShader,
    petalsFragmentShader,
    PETAL_COUNT,
  };

  global.BlossomShaders = api;
})(globalThis);
