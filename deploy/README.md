# 官网部署（founduai.com）

`founduai.com` 官网的唯一源码在本仓库，唯一发布入口是 `deploy/deploy-site.sh`。

## 服务器布局（host `foundu`）

| 项 | 路径 |
|---|---|
| 网站根（nginx `server_name founduai.com` → `root`） | `/srv/foundu/landing` |
| 源码（非公开，不在网站根下） | `/srv/foundu/website-src/fancywebpage` |
| 发布备份 | `/srv/foundu/landing-backups/<TS>/index.html` |
| 留资服务 | Docker 容器 `fancywebpage`（1Panel，`/opt/1panel/runtime/node/fancywebpage`），监听 `127.0.0.1:8768`，nginx `/api/` 反代见 `deploy/api-location.conf` |

网站根只放构建产物。`bsa/`、`genux/` 等同域其它子页不归本仓库，发布脚本不碰它们。

## 发布

```bash
npm ci
./deploy/deploy-site.sh
```

脚本：`npm run build:site`（`one/` 一页站，`base=/`，产物 `dist/`）→ rsync 到 host →
备份当前 `index.html` → 覆盖 `index.html` 与 `assets/ data/ fonts/ brand-144.png logo.png ball-map.webp` → 校验线上标题与构建资源。

## 变更源码后的自查

```bash
npm run build:site      # tsc --noEmit + vite build
npm test                # node --test（纯函数 / 留资服务）
```
