# REPORT —— 「放哪儿了」极简家庭物品位置管理 MVP

日期：2026-12-14
目标设备：绿联 DH4300 Plus（ARM64、UGOS Pro Docker）
工作目录：`~/workspace/home-inventory-app/`

## 做了什么

按硬约束实现的极简 MVP，单容器、零第三方依赖：

- **技术选型**：Node 24 单文件服务（`server.js`，内置 `node:http` + `node:sqlite`）+ 原生 HTML/CSS/JS 前端（`public/`），无构建步骤、无原生编译依赖，ARM64 天然可用。Dockerfile 用官方多架构镜像 `node:24-alpine`。
- **位置**：两级封顶（房间 → 柜子/抽屉/箱子），服务端强制校验第三级会被拒；录入时可现场新建房间或子位置。
- **物品**：照片 + 名字 + 位置，备注可选。照片前端 canvas 压缩到最长边 1280px、JPEG 后以 data URL 上传，服务端落盘到 `photos/`。
- **录入流程**：大号「＋记一件」→ 拍照/选图（`capture="environment"`，可不拍）→ 起名 → 选位置。位置记住上次选择（localStorage），连续录同一抽屉不用重选。
- **搜索**：首页大搜索框，匹配名字、备注、位置路径；首页默认显示最近添加。
- **改位置/编辑**：点开物品改名字、备注、位置。
- **删除**：软删除进回收站，可恢复、可彻底删除（连照片一起删）；删除有二次确认。
- **位置页**：按房间列出子位置及各自物品数，点进去看该位置全部物品。
- **家庭密码**：可选 `APP_PASSWORD` 环境变量，设置后需输入一次，HttpOnly cookie 记住一年；不设置则局域网免密。无多用户。
- **导出**：首页「导出备份（ZIP）」一键下载，含数据库快照（VACUUM INTO）、`locations.json`、`items.json`、全部照片。ZIP 为自实现 store 模式打包，零依赖。
- **数据**：`/data` 卷内 `app.db` + `photos/`，备份即拷目录。
- **演示数据**：`SEED_DEMO=1` 且库为空时预置 5 个房间、5 个子位置、6 件示例物品（SVG 占位图）；默认不预置。
- **容器细节**：端口 18765，`restart: unless-stopped`，健康检查打 `/api/me`；以 root 启动仅为把挂载的 `/data` 属主交给 `node` 用户，随后进程降权为 `node` 运行（UGOS 挂载目录通常 root 属主，直接 USER node 会写不进去，这是折中方案）。

## 没做什么（按约束刻意不做）

分类、标签、数量、价格、保修、AI 识别、账号权限体系、二维码（第二期）。没有加任何计划外功能。

## 测试证据（VM 本地 node 实测，2026-12-14）

VM 无 Docker，以下为 `node server.js` 直接启动后 curl 实测，全部通过：

| 用例 | 结果 |
|---|---|
| 首页 `GET /` | 200 |
| `SEED_DEMO=1` 预置位置/物品 | 10 个位置、6 件物品，路径如「玄关 › 鞋柜抽屉」 |
| 搜索「电钻」 | 命中 1 件，位置「阳台 › 储物柜」 |
| 建房间「厨房」→ 建子位置「吊柜」 | 成功，路径「厨房 › 吊柜」 |
| 建第三级位置 | 被拒：`{"error":"位置最多两级"}` |
| 加物品带照片上传（PNG data URL） | 成功，照片落盘 `photos/<ts>-<rand>.png`，返回 photo_url |
| PATCH 改位置 | 位置路径正确更新为「书房 › 书桌抽屉」 |
| DELETE → 回收站列表 → restore | 软删除、回收站可见、恢复后 deleted_at 清空 |
| 照片直达 `GET /photos/demo-1.svg` | 200 |
| 导出 ZIP | 22KB，Python `zipfile.testzip()` 校验通过（返回 None=无损坏）；内含 locations.json、items.json（7 条）、app.db、7 张照片 |
| 密码模式未登录访问 API | 401 |
| 密码模式错密码登录 | 401 |
| 密码模式对密码登录 + cookie 访问 | 200 |

**未验证项（诚实声明）**：VM 无 Docker，镜像构建未实测。Dockerfile 已静态自查：基础镜像 `node:24-alpine` 为官方多架构（arm64 可用）；COPY 路径与仓库结构一致；`DATA_DIR=/data` 与 compose volume `./data:/data` 对齐；EXPOSE 18765 与 compose 端口映射一致；健康检查用 alpine 自带 wget；降权逻辑在本地以 root 运行时未触发（本地未设 RUN_AS），逻辑为 chown + setgid/setuid，失败时降级为 root 继续运行并打日志，不会起不来。

## 界面截图（390×844，无头 Chromium，演示数据）

- `screenshots/01-home.png` —— 首页：搜索框 + 最近记的（照片卡片 + 位置）+ 大号「＋记一件」
- `screenshots/02-add.png` —— 录入弹层：拍照区、名字、位置选择（含现场新建）、备注
- `screenshots/03-search.png` —— 搜索「钥匙」结果：1 件，位置「玄关 › 鞋柜抽屉」

三张均已人工看过，布局正常、大按钮、中文 UI。

## 部署还差哪一步：镜像怎么送到 NAS

代码和 compose 已就绪，差的是把镜像弄到 DH4300 Plus 上。两条路径：

**路径 A：源码上传 NAS，compose 现场 build（推荐先走这条）**
- 做法：把 `home-inventory-app` 目录上传到 NAS，UGOS「Docker > 项目」粘贴现有 `docker-compose.yml`（含 `build: .`），首次启动在 NAS 上构建。
- 利：不用任何外部账号/仓库，数据不出家门；改代码后重新上传、重建即可。
- 弊：首次构建要等 1–3 分钟并拉取 `node:24-alpine` 基础镜像（约 50MB，国内拉 Docker Hub 可能慢，UGOS 可配镜像加速）；每次更新要手动重传源码。

**路径 B：推 GHCR 预构建镜像，NAS 只拉取**
- 做法：把代码推到 GitHub 仓库，GitHub Actions 构建 arm64 镜像推到 GHCR；compose 改为 `image: ghcr.io/<账号>/home-inventory-app:latest`（删 `build:`）。
- 利：NAS 上部署/更新都是一键拉取，版本可追溯，以后开源分享也方便（还能当抖音选题素材）。
- 弊：需要建仓库并配置 Actions；GHCR 在国内拉取同样可能慢；镜像公开则代码公开（本应用无敏感信息，可接受；也可设私有镜像但 NAS 拉取要配凭据，更麻烦）。

**推荐**：先走 A 把东西用起来、验证录入习惯是否坚持得住；用顺了、想迭代或分享时再走 B。按任务约束，未自行创建仓库、未推送任何东西。

## 文件清单

```
home-inventory-app/
  server.js            # 服务端（API、SQLite、ZIP 导出、密码、演示数据）
  public/
    index.html         # 页面结构 + 样式
    app.js             # 前端逻辑（搜索/录入/位置/回收站/照片压缩）
    manifest.json      # PWA 清单（加到主屏幕）
    icon.svg           # 图标
  Dockerfile           # node:24-alpine 多架构
  docker-compose.yml   # UGOS Pro「Docker > 项目」粘贴部署
  .dockerignore
  package.json
  README.md            # 中文部署/备份/用法说明
  REPORT.md            # 本文件
  screenshots/
    01-home.png  02-add.png  03-search.png
```
