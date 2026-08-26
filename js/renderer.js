/* ============================================================
 * renderer.js — WebGPU 渲染器
 *
 * 绘制顺序（与原版一致）：
 *   天空(全屏三角) → 地面软阴影(四边形) → 方块(深度写入) → 花瓣(最后、预乘混合)
 *
 * 缓冲布局：
 *   binding 0  uniform  Frame (16 f32)
 *   binding 1  uniform  Palette (30 × vec4)
 *   binding 2  storage  blockTypes   array<u32>
 *   binding 3  storage  blockPositions array<vec4f>
 *   binding 4  storage  blockBaseY   array<f32>
 *
 * 每帧 CPU 只写 Frame 一个小 uniform；视角插值、噪声、光照
 * 全部在 GPU 侧完成。
 * ============================================================ */

(function (global) {
  'use strict';

  const C = global.BlossomScene.C;
  const S = global.BlossomShaders;
  const { packTheme } = global.BlossomThemes;

  const FRAME_FLOATS = 16;
  const PALETTE_FLOATS = 136;

  class BlossomRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.device = null;
      this.context = null;
      this.depthTexture = null;

      this.frameBuffer = null;
      this.paletteBuffer = null;
      this.typeBuffer = null;
      this.posBuffer = null;
      this.baseYBuffer = null;

      this.blockBG = null; // 方块管线 bind group
      this.simpleBG = null; // 天空 / 阴影 / 花瓣 bind group

      this.numBlocks = 0;
      this.gridSize = 25;

      this.rawProgress = 0;
      this.flatTarget = false;
      this.startTime = Date.now();
      this.lastFrameTime = Date.now();
      this.rafId = null;
      this.stopped = false;

      this.frameData = new Float32Array(FRAME_FLOATS);
      // 底部浮窗预留高度：由 main.js 实测 #dock 高度后写入（含底部间距）
      this.dockPx = 235;
      // 无障碍：用户偏好减少动态时不撒花瓣
      this.reducedMotion =
        typeof global.matchMedia === 'function' &&
        global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    /* ---------------- 初始化 ---------------- */

    async init() {
      if (!navigator.gpu) throw noWebGPU();
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) throw noWebGPU();
      const device = (this.device = await adapter.requestDevice());
      // 设备丢失（驱动重置/标签页休眠回收）时停住渲染循环，避免报错刷屏
      device.lost.then((info) => {
        this.stop();
        console.warn('WebGPU device lost:', info.reason || info.message);
      });

      this.context = this.canvas.getContext('webgpu');
      if (!this.context) throw noWebGPU();
      const format = navigator.gpu.getPreferredCanvasFormat();
      this.format = format;
      this.context.configure({ device, format, alphaMode: 'premultiplied' });

      this.resize();

      /* ----- 缓冲 ----- */
      this.frameBuffer = device.createBuffer({
        size: FRAME_FLOATS * 4,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.paletteBuffer = device.createBuffer({
        size: PALETTE_FLOATS * 4,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.typeBuffer = device.createBuffer({
        size: C.MAX_BLOCKS * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.posBuffer = device.createBuffer({
        size: C.MAX_BLOCKS * 16,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.baseYBuffer = device.createBuffer({
        size: C.MAX_BLOCKS * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });

      /* ----- 布局与绑组 ----- */
      const simpleLayout = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
          { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        ],
      });
      const blockLayout = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
          { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
          { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
          { binding: 3, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
          { binding: 4, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        ],
      });

      this.simpleBG = device.createBindGroup({
        layout: simpleLayout,
        entries: [
          { binding: 0, resource: { buffer: this.frameBuffer } },
          { binding: 1, resource: { buffer: this.paletteBuffer } },
        ],
      });
      this.blockBG = device.createBindGroup({
        layout: blockLayout,
        entries: [
          { binding: 0, resource: { buffer: this.frameBuffer } },
          { binding: 1, resource: { buffer: this.paletteBuffer } },
          { binding: 2, resource: { buffer: this.typeBuffer } },
          { binding: 3, resource: { buffer: this.posBuffer } },
          { binding: 4, resource: { buffer: this.baseYBuffer } },
        ],
      });

      /* ----- 管线 ----- */
      const premultiplied = {
        color: {
          srcFactor: 'one',
          dstFactor: 'one-minus-src-alpha',
          operation: 'add',
        },
        alpha: {
          srcFactor: 'one',
          dstFactor: 'one-minus-src-alpha',
          operation: 'add',
        },
      };

      const skyPipeline = createPipeline(device, format, simpleLayout, {
        vertex: S.skyVertexShader,
        fragment: S.skyFragmentShader,
        depthWrite: false,
        depthCompare: 'always',
      });

      const shadowPipeline = createPipeline(device, format, simpleLayout, {
        vertex: S.shadowVertexShader,
        fragment: S.shadowFragmentShader,
        depthWrite: false,
        depthCompare: 'always',
        blend: premultiplied,
      });

      const blocksPipeline = createPipeline(device, format, blockLayout, {
        vertex: S.blocksVertexShader,
        fragment: S.blocksFragmentShader,
        depthWrite: true,
        depthCompare: 'less',
      });

      // 花瓣：最后绘制，读深度不写深度，被树干正确遮挡
      const petalsPipeline = createPipeline(device, format, simpleLayout, {
        vertex: S.petalsVertexShader,
        fragment: S.petalsFragmentShader,
        depthWrite: false,
        depthCompare: 'less',
        blend: premultiplied,
      });

      this.pipelines = { skyPipeline, shadowPipeline, blocksPipeline, petalsPipeline };
      return this;
    }

    /* ---------------- 公开接口 ---------------- */

    setTheme(theme) {
      this.device.queue.writeBuffer(this.paletteBuffer, 0, packTheme(theme));
    }

    setBlockData(data) {
      const { types, positions, baseY, gridSize, numBlocks } = data;
      this.gridSize = gridSize;
      this.numBlocks = numBlocks;

      const paddedTypes = new Uint32Array(C.MAX_BLOCKS);
      paddedTypes.set(types);
      this.device.queue.writeBuffer(this.typeBuffer, 0, paddedTypes);

      const paddedPos = new Float32Array(C.MAX_BLOCKS * 4);
      paddedPos.set(positions);
      this.device.queue.writeBuffer(this.posBuffer, 0, paddedPos);

      const paddedBaseY = new Float32Array(C.MAX_BLOCKS);
      paddedBaseY.set(baseY);
      this.device.queue.writeBuffer(this.baseYBuffer, 0, paddedBaseY);
    }

    /** @param flat true = 俯视扫码视图 */
    setFlat(flat) {
      this.flatTarget = flat;
    }

    resize() {
      // 像素风：DPR 锁 1，配合 CSS image-rendering: pixelated
      // 呈现 Minecraft 式的块状渲染质感；4x MSAA 提供基础抗锯齿
      const w = Math.max(1, Math.round(this.canvas.clientWidth));
      const h = Math.max(1, Math.round(this.canvas.clientHeight));
      if (w === this.canvas.width && h === this.canvas.height && this.depthTexture) return;
      this.canvas.width = w;
      this.canvas.height = h;
      if (this.depthTexture) this.depthTexture.destroy();
      if (this.msaaTexture) this.msaaTexture.destroy();
      this.depthTexture = this.device.createTexture({
        size: [w, h],
        format: 'depth24plus',
        sampleCount: 4,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      this.msaaTexture = this.device.createTexture({
        size: [w, h],
        format: this.format,
        sampleCount: 4,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
    }

    start() {
      const loop = () => {
        if (this.stopped) return;
        this.renderFrame();
        this.rafId = requestAnimationFrame(loop);
      };
      this.rafId = requestAnimationFrame(loop);
    }

    stop() {
      this.stopped = true;
      if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    }

    /* ---------------- 每帧 ---------------- */

    renderFrame() {
      const now = Date.now();
      const dt = Math.min((now - this.lastFrameTime) / 1000, 0.05);
      this.lastFrameTime = now;

      // 视角插值：指数趋近 + easeInOutCubic（与原版一致）
      const target = this.flatTarget ? 1 : 0;
      this.rawProgress += (target - this.rawProgress) * Math.min(1, C.LERP_SPEED * dt);
      if (Math.abs(this.rawProgress - target) < 0.001) this.rawProgress = target;
      let p = this.rawProgress;
      const progress =
        p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;

      const time = (now - this.startTime) / 1000;
      // 扫码模式下花瓣整体淡出；偏好减少动态的用户始终不撒花瓣
      const petalAlpha =
        this.reducedMotion ? 0 : Math.max(0, 1 - progress * 1.25);

      // 视图缩放与垂直位置自适应：
      //  - 3D：树 + 空岛整体落在"屏幕顶 ∼ 底部浮窗上沿"的带内，树居中偏高
      //  - 平面：浮窗淡出，画板居中并占画布短边 ~85%
      // 等轴测下屏幕 y = p.y·cos(aX) + (p.x·sin(aY)+p.z·cos(aY))·(−sin(aX))，
      // 水平深度会把后上角推高、前下角压低，包络必须按投影公式算。
      // 注意：浮窗上沿的 NDC = 2·dockPx/h − 1（可为负），
      // 写成 1 − 2·dockPx/h 会在高分辨率下把场景压成一条。
      const aspect = this.canvas.width / this.canvas.height;
      const bottomNdc = (2 * this.dockPx) / this.canvas.height - 1;
      const topNdc = 1 - (2 * 28) / this.canvas.height; // 顶部预留 28px（Logo 行）
      const cxI = Math.cos(C.ISO_ANGLE_X);
      const sxI = Math.abs(Math.sin(C.ISO_ANGLE_X));
      const half = (this.gridSize * C.BLOCK_SIZE) / 2;
      const depthSpan = half * (Math.sin(C.ISO_ANGLE_Y) + Math.cos(C.ISO_ANGLE_Y));
      const sceneTop = (C.TRUNK_LAYERS + C.MAX_CANOPY_LAYERS + 7) * C.BLOCK_SIZE;
      const sceneBottom = -13 * C.BLOCK_SIZE; // 空岛最深层
      const topIso = sceneTop * cxI + depthSpan * sxI;
      const bottomIso = sceneBottom * cxI - depthSpan * sxI;
      // 竖屏（ar<1）时投影的 scaleY 会多除一个 1/ar，
      // 缩放上限相应放宽，否则树在手机上只占屏幕一小条
      const cap = aspect < 1 ? 2.2 : C.VIEW_SCALE_3D;
      const v3d = Math.min(
        cap,
        ((topNdc - bottomNdc) * Math.max(1 / aspect, 1)) / (topIso - bottomIso)
      );
      // lift 必须用实际的纵向缩放（v3d/max(1/ar,1)）反推
      const yScale = v3d / Math.max(1 / aspect, 1);
      const lift3d = bottomIso * yScale - bottomNdc;

      const plateWorld = this.gridSize * C.BLOCK_SIZE;
      const flatCap = aspect < 1 ? 2.9 : C.VIEW_SCALE_2D;
      const flatScale = Math.min(
        flatCap,
        (1.7 * Math.max(1 / aspect, 1)) / plateWorld,
        (1.7 * Math.max(aspect, 1)) / plateWorld
      );

      const u = this.frameData;
      u[0] = aspect;
      u[1] = time;
      u[2] = this.numBlocks;
      u[3] = progress;
      u[4] = this.gridSize;
      u[5] = petalAlpha;
      u[7] = flatScale;
      u[8] = lift3d;
      u[9] = 0; // lift2D：平面视图居中
      u[10] = v3d; // scale3D：自适应 3D 缩放
      this.device.queue.writeBuffer(this.frameBuffer, 0, u);

      const enc = this.device.createCommandEncoder();
      const view = this.context.getCurrentTexture().createView();
      const pass = enc.beginRenderPass({
        colorAttachments: [
          {
            view: this.msaaTexture.createView(),
            resolveTarget: view,
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'discard',
          },
        ],
        depthStencilAttachment: {
          view: this.depthTexture.createView(),
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'discard',
        },
      });

      pass.setPipeline(this.pipelines.skyPipeline);
      pass.setBindGroup(0, this.simpleBG);
      pass.draw(3);

      pass.setPipeline(this.pipelines.shadowPipeline);
      pass.setBindGroup(0, this.simpleBG);
      pass.draw(6);

      pass.setPipeline(this.pipelines.blocksPipeline);
      pass.setBindGroup(0, this.blockBG);
      pass.draw(36 * this.numBlocks);

      if (petalAlpha > 0.004) {
        pass.setPipeline(this.pipelines.petalsPipeline);
        pass.setBindGroup(0, this.simpleBG);
        pass.draw(6, S.PETAL_COUNT);
      }

      pass.end();
      this.device.queue.submit([enc.finish()]);
    }
  }

  function createPipeline(device, format, layout, opts) {
    return device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: {
        module: device.createShaderModule({ code: opts.vertex }),
        entryPoint: 'main',
      },
      fragment: {
        module: device.createShaderModule({ code: opts.fragment }),
        entryPoint: 'main',
        targets: [{ format, blend: opts.blend ?? undefined }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: {
        depthWriteEnabled: opts.depthWrite,
        depthCompare: opts.depthCompare,
        format: 'depth24plus',
      },
      multisample: { count: 4 }, // MSAA 抗锯齿
    });
  }

  function noWebGPU() {
    const err = new Error('WebGPU unavailable');
    err.code = 'NO_WEBGPU';
    return err;
  }

  global.BlossomRenderer = { create: async (canvas) => new BlossomRenderer(canvas).init() };
})(globalThis);
