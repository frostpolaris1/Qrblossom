# 托管指南（DEPLOY.md）

本目录是**纯静态站点**：无构建、无后端、无 API 依赖，任意静态文件服务器都能托管。
唯一硬性要求来自 WebGPU 本身：

> **必须通过 HTTPS（或 localhost）访问。** 浏览器只在安全上下文暴露 `navigator.gpu`，
> 普通 HTTP 域名下页面会直接显示"不支持 WebGPU"的降级卡片。

下面按长期维护成本从低到高给出四条路线，任选其一。

---

## 方案 A：GitHub Pages（推荐，零成本 + 自动 HTTPS）

适合：个人/项目长期展示，天然带版本管理。

1. 把本目录推送到 GitHub 仓库（可独立仓库，或现有仓库的 `docs/` 子目录）；
2. 仓库 **Settings → Pages → Source** 选 `Deploy from a branch`，选分支与根目录（或 `/docs`）；
3. 约一分钟后 `https://<用户名>.github.io/<仓库名>/` 生效，HTTPS 自动配置；
4. 自定义域名：仓库根放 `CNAME` 文件（内容为域名），DNS 加 CNAME 记录指向
   `<用户名>.github.io`，勾选 **Enforce HTTPS**。

后续更新 = `git push`，无需任何手工发布动作。

## 方案 B：Cloudflare Pages / Vercel / Netlify（免费额度充足）

适合：想要更快的全球边缘节点、预览环境、或不想用 GitHub。

- **Cloudflare Pages**：控制台直接拖拽本目录上传，或连接 Git 仓库；
  构建命令留空，输出目录填 `/`（纯静态无构建）；
- **Vercel / Netlify**：同理，Framework preset 选 **Other**，无构建命令。

三家都自动配 HTTPS + 全球 CDN，免费档对这种小页面完全够用。

## 方案 C：自有服务器（nginx + Let's Encrypt）

适合：已有自己的服务器与域名，想完全自主可控。

1. 上传文件，例如放到 `/var/www/blossom-qrcode/`；
2. nginx 站点配置：

```nginx
server {
    listen 443 ssl http2;
    server_name blossom.example.com;

    root /var/www/blossom-qrcode;
    index index.html;

    # 静态资源带指纹式缓存：目录结构稳定后可放心长缓存
    location ~* \.(js|css|png|svg)$ {
        expires 30d;
        add_header Cache-Control "public, immutable";
    }
    # 入口 HTML 不缓存，保证更新即时生效
    location = /index.html {
        add_header Cache-Control "no-cache";
    }

    gzip on;
    gzip_types text/css application/javascript image/svg+xml;
}

server {
    listen 80;
    server_name blossom.example.com;
    return 301 https://$host$request_uri;
}
```

3. 证书：`certbot --nginx -d blossom.example.com`（Let's Encrypt 自动续期）；
4. 可选加固：`add_header X-Content-Type-Options nosniff;` 等，按需添加。

## 方案 D：国内对象存储 + CDN（面向国内访问）

适合：主要受众在国内、已有备案域名。

1. 阿里云 OSS / 腾讯云 COS 新建 Bucket，上传全部文件，开静态网站托管；
2. 挂 CDN 加速域名（**必须配 HTTPS 证书**，否则 WebGPU 不可用）；
3. 注意：使用独立域名需 ICP 备案；缓存规则同方案 C（HTML no-cache，其余长缓存）。

---

## 长期维护建议

| 事项 | 建议 |
|------|------|
| 更新流程 | 仓库为唯一源；托管平台绑 Git 自动部署，避免手工上传造成漂移 |
| 缓存策略 | `index.html` 不缓存；js/css 改版时在 `<script src>` 加 `?v=日期` 查询参数强制刷新 |
| 兼容降级 | 页面自带 WebGPU 不可用提示卡；可在卡内附上最新 Chrome/Edge 下载链接 |
| 监控 | 纯静态无服务端，无需监控；如需访问统计，加载一段无阻塞的统计脚本即可 |
| 备份 | 托管平台之外，仓库本身即备份；开一个镜像远端更稳 |

## 上架前检查清单

- [ ] HTTPS 访问正常（地址栏无"不安全"标记）
- [ ] Chrome / Edge 打开能看到树，点击可切换平面视图
- [ ] 手机浏览器访问能正常扫码（平面视图 + 相机）
- [ ] `?text=` 分享链接在新设备打开能回填内容
- [ ] 8 个主题切换正常、背景色随主题过渡
