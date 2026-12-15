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

---

# v0.2 开发报告（2026-12-15）

在 v0.1 MVP 上按《放哪儿了-家庭存储仓库-全面方案.md》第 12 节顺序完成八个块，分支 `v0.2`，逐块提交，证据见 `docs/LEDGER.md`。

## 做了什么

1. **数据层**：幂等迁移（`locations` 加 photo/note/deleted_at；`items` 加 brand/model/price/status/last_confirmed_at；新建 tags/item_tags/item_links/events/embeddings）；事件日志 created/moved/updated/deleted/restored。**保留 v0.1 列名 `items.photo`**，旧库照片不丢。
2. **位置拍照**：位置可拍照/换照片/去照片/备注；位置页卡片化带缩略图；录入与详情用带缩略图的位置选择器，可在选择器内新建房间/子位置。
3. **扩展字段 + 标签**：品牌/型号/价格/标签/备注收进折叠「更多信息」；标签多选与快速新建；标签页（件数、删除、点击筛选）；搜索命中品牌/型号/标签名。
4. **详情页 + 双链**：`GET /api/items/:id` 返回标签、关联、被关联；详情页集中展示；关联搜索选择器；两个方向都可取消。
5. **找到了流程**：放回原处 / 换个位置 / 拿出来用了；「放回去」支持原位或换位置；列表与详情状态徽标；每次操作写事件。
6. **统计页**：总览、按房间/标签分布（CSS 条形）、久未确认清单、最近动态、回收站件数。
7. **图谱页**：`public/graph.js` 原生 canvas 力导向；三类节点/三类边；拖动、平移、缩放、点节点跳转；>300 件物品默认降级，可「显示全部」。
8. **API/导出/清账**：README 补全端点清单；导出 ZIP 增加 tags/item_tags/item_links/events/metadata；演示数据升级（8 件物品、9 个标签、2 条关联、位置照片、200/300/320 天未确认样本）；截图更新。

## 测试证据

环境：macOS，Node v22.22.3；本地端口 18996/18997/18998/18999；Playwright Chromium 390×844。

- **旧库升级**：v0.1 代码 + `SEED_DEMO=1` 生成旧库（含「厨房 › 吊柜」与“老库物品”），v0.2 直接启动同一数据目录：7 条旧物品全在，新列有默认值；重复启动无迁移报错。
- **修复 v0.1 缺陷**：位置计数含子位置（玄关 1 件、卧室 2 件）；`?location_id=房间` 能列出子位置物品；删除仍有（含回收站）物品的位置被拒绝。
- **API**：tags CRUD / 打去标签 / 关联增删（反向去重、禁止自关联）/ found 三分支 / return / stats / unused / events / graph / export 均逐条 curl 验证（见台账）。
- **导出**：ZIP 含 metadata.json、locations/items/tags/item_tags/item_links/events JSON、app.db、13 张照片；Python `zipfile.testzip()` 返回 None。
- **UI**：Playwright 走通录入（标签快速新建、位置选择器保留已填内容）、详情（关联/被关联）、找到了三分支、放回去、标签筛选、统计点击、图谱点「客厅」→「客厅 里有 2 件」、点「#手机」→「#手机 里有 2 件」；全程无 pageerror。
- **图谱降级**：批量造到 313 件物品，默认 `shown_items=2, truncated=true`；`?full=1` 返回 326 节点/317 边，前端可渲染。

截图在 `screenshots/`：01 首页、02 录入、03 搜索、04 详情、05 标签、06 统计、07 位置、08 关系图（存放位置视图）、09 更多、10 关系图（物品关联视图）。（2026-12-15 体验修订后已重新生成，02 改为默认折叠首屏，见下节。）

## 未验证（诚实声明）

- **Docker 镜像构建仍未实测**（本机无 Docker）；Dockerfile/compose 未改动，仍为 `node:24-alpine` 多架构、`/data` 卷、18765 端口。Node 24 下 `node:sqlite` 行为未实测（代码只使用 v0.1 相同 API）。
- 手机真机双指缩放图谱未验证（Pointer Events 实现，桌面滚轮与按钮已验证）。
- 家庭密码模式只做了代码路径保持，未在 v0.2 改动；建议部署时再走一遍登录。
- SQLite 在 Node 22 下仍打印 ExperimentalWarning，属预期。

## 文件清单（v0.2 增量）

```
server.js            # +迁移/事件/标签/关联/找到了/统计/图谱/导出升级/演示数据
public/
  index.html         # +位置卡片、标签、详情、统计、图谱样式与页签
  app.js             # +位置选择器、标签、详情、找到流程、统计、图谱入口
  graph.js           # 新增：零依赖 canvas 力导向图谱
docs/LEDGER.md       # 新增：逐块开发台账与证据
README.md            # 更新为 v0.2 功能与 API 清单
REPORT.md            # 本文件追加 v0.2 章节
screenshots/         # 8 张 390×844 截图（替换 v0.1 三张）
package.json         # version 0.2.0
```

## 部署

部署方式不变，仍见 README 的 UGOS Pro 步骤。升级已有 v0.1 部署时：备份 `data/` → 替换源码 → 重新构建启动，启动时自动迁移。

版本号与是否开源/推送远程仓库仍由 yifeng 拍板；本次只在本地 `v0.2` 分支提交，未创建远程仓库、未推送。

---

# v0.2 体验评审与图标统一修订（2026-12-15）

本次按用户要求完成两件事：① 全站去掉 emoji，换成一个开源图标集并保持视觉一致；② 用多智能体评审会找出的使用逻辑 / 交互设计 / UX·UI / 可访问性问题，落地一轮体验修订。接口语义、数据表结构、迁移、导出格式、零依赖与单容器硬约束均保持不变。

## 评审会怎么开的

用 Workflow 编排 9 个只读子 agent（`wf_7b60e359-3bc`，9/9 完成、0 报错）：

- **6 位评审**分别从六个维度实测 390×844 界面并提问题：找东西搜索与筛选、导航与信息架构、详情页·找到了·删除恢复、可访问性与全站视觉样式、录入/编辑弹层与导航 URL 状态、全局图标系统。共 36 条发现（P0 为 0，多数为 P1）。
- **3 位裁决人**（产品工程、UX 负责人、图标视觉）独立给出排序决策，汇总为 D1–D8 并形成本轮实施清单；不适合本轮做的进入「暂缓」清单。

## 落地内容

1. **图标统一（D1）**：引入 Lucide（ISC）内联 SVG 图标系统。
   - 新增 `public/icons.js`：内嵌 61 个 Lucide v0.469.0 图标的路径数据，`window.icon(name, size, cls)` 直接输出内联 SVG（`currentColor`、`aria-hidden`）。
   - 重写 `public/index.html` 与 `public/app.js` 的全部图标用法：品牌、搜索、页签外的按钮、卡片/详情缺图占位、事件图标、图谱工具等；去掉全部 emoji 与全角字符图标。
   - 新增应用图标：`public/icon.svg` 与 `public/icons/icon-180.png`、`icon-192.png`、`icon-512.png`、`icon-maskable-512.png`（蓝底白色 Lucide `package-search`，由 Playwright 渲染生成）；`manifest.json` 更新为 PNG + maskable + SVG 回退。
   - `server.js` 的 `seedDemo()` 改为用同一组 Lucide 路径生成演示占位 SVG（5 个房间 + 8 件物品，低饱和底色 + `#475569` 线条），不再写 emoji `<text>`。
   - 许可与归属：`public/icons/LICENSE-lucide.txt`、`THIRD_PARTY_NOTICES.md`；README 增加「图标与开源许可」。
2. **搜索与筛选（D2）**：单一 `activeFilter`（位置或标签）；顶部搜索始终全局、清掉筛选；回收站内搜索限定回收站；`搜索：… ×` / `位置：… ×` / `#标签 ×` 可移除筛选条；无结果空状态改为「没搜到「X」」+「记下「X」」+「清除搜索」，去掉误导的“是不是还没记过”；保存后清空搜索/筛选并展示新物品；位置筛选含子位置。
3. **弹层体系（D3/D4）**：所有弹层改为 flex 壳（固定头部 / 可滚动 `.sheet-body` / 固定底部操作栏）；详情页照片限高 220px、无照片占位、首屏可见「找到了 / 放回去」主按钮，信息/关联在后，底部次要操作为「移到回收站 / 编辑」；找到/放回选项改为 40px 图标块 + 标题 + 说明 + 推荐项优先；拍照区改为紧凑横条（56px 预览 + 独立去掉按钮）；编辑默认折叠「更多信息」、底部保存常驻。
   - 嵌套弹层返回保留草稿（名称/备注/品牌/型号/价格/照片/位置/标签/新标签输入/更多信息展开态/滚动位置）。
   - 顶层弹层脏检查用原生 `confirm`；请求进行中 `sheetBusy` 阻断关闭（全流程忙碌态 + 按钮禁用防连点）。
   - 最小 History API：顶层弹层打开 `pushState`、`popstate` 关闭；页签切换 `pushState`，搜索 `replaceState`；支持 `?tab=`、`?q=`、`#add` 深链，未知 tab 回退找东西。
4. **导航（D5）**：页签收拢为 5 个纯文字页签「找东西 / 存放位置 / 标签 / 统计 / 更多」，390px 一行放下，<360px 横向滚动并加渐隐提示；「更多」页放关系图、回收站（带件数）、导出备份（ZIP）；列表与统计页不再放导出脚链；图谱/回收站/统计/更多隐藏「记一件」悬浮钮；关系图与回收站顶部有返回「更多」行（从更多进入时走 `history.back()`，避免历史栈重复；深链则替换为更多页）。
5. **首次使用与文案（D6）**：未记住上次位置时位置选择器行文案为「选择位置（也可以先不定）」；空库录入时提示先建房间并可从录入页直接建，返回后保留草稿；「暂不指定位置」移到底部、默认不勾选；未定位置保存提示补位置；未定位置物品的「找到了」不含「放回原处」，推荐「选个位置放好」或「拿出来用了」；未定位置物品的「放回去」推荐「选个位置放回」；服务端 `found keep` / `return` 语义未改（没有新增 400 拦截）；空库首页/统计/图谱给出定位说明与下一步按钮；文案统一「选填」，关联反链标题改为「这些物品也关联了它」。
6. **反馈与校验（D7）**：`api()` 网络失败提示「连不上家里的 NAS，请检查 WiFi 后重试」，5xx 中文兜底，保留业务错误；toast 区分普通/错误；`withBusy` 负责按钮禁用、`aria-busy` 与「保存中…/处理中…」；加载条与加载行；列表/统计/图谱/启动失败有「重试」；名称必填、价格 0–9999999 校验显示在字段下方并聚焦（`aria-invalid` + `.field-error[role=alert]`）；各输入加 `maxlength`；图片懒加载；渲染用序号防竞态。
7. **可访问性与视觉（D8）**：设计令牌与 AA 对比度配色；弹层 `role="dialog"`/`aria-modal`/`aria-labelledby`、背景 `inert`、Tab 焦点陷阱、Esc 关闭、关闭后焦点还原；`nav aria-label` + 页签 `aria-current="page"`；图标按钮 `aria-label`/`title`；表单 `label for`；标签多选 `aria-pressed`；搜索框 `sr-only` label；`:focus-visible` 焦点环；toast `aria-live`；输入框 ≥16px、可点控件高度 ≥44px、主体文字对比度 ≥4.5:1。

## 与裁决的偏差 / 实现取舍

- **内联 SVG 方式**：图标裁决建议 `<svg><use href="#…"></use></svg>` sprite；实际采用 `icons.js` 直接输出 `<path>` 的内联 SVG。原因：避免 iOS/旧 WebView 对 `<use>` 外部/跨文档引用的兼容问题，也不向 HTML 塞大段 symbol；仍是零依赖、离线、统一规格。
- **嵌套弹层的实现**：不维护完整 DOM 栈，而是单个弹层壳 + `onDismiss` 回调重开父层并回填快照。行为上满足“返回保留草稿”，实现更小；浏览器返回键直接关闭整个弹层（不做逐层回退），与“最小 History API”裁决一致。
- **返回「更多」行**：正常从更多页进入关系图/回收站时用 `history.back()` 回到更多；若从统计页的“查看回收站”或外部深链进入，则把当前历史项替换为更多页。这样页签历史不出现重复的“更多”。
- **图标选择**：应用图标采纳图标视觉裁决的建议，用 `package-search`（包裹 + 放大镜）而非单纯 `package`。
- **服务端**：`seedDemo()` 仅替换占位图生成方式，未改动表结构、接口行为与校验；未加“keep 但无位置返回 400”的新限制（按裁决本轮不做）。

## 本轮暂缓（明确未做）

撤销 snackbar / 自定义确认框；`taken_out_at`；图谱深度重写（fitView、可访问 HTML 列表、形状编码）；筛选/详情的完整 URL 路由状态；服务端长度校验；分页/虚拟滚动/缩略图服务；流式 ZIP；首页双分区；编辑时更换照片；标签改名/合并；深色模式；新功能与 MCP；服务端 keep 无位置 400。

## 测试证据（2026-12-15，本机 Node 22，Playwright Chromium 390×844）

- **静态检查**：`node --check` 通过 `server.js`、`public/app.js`、`public/icons.js`；`app.js` 使用的 31 个图标名在 `LUCIDE_PATHS` 中全部存在；全仓扫描（`public/`、`server.js`、`icon.svg`、`manifest.json`）无 emoji 字符。
- **端到端脚本 1（54 项断言全过）**：三步录入、空名校验、价格校验、位置选择器（无默认勾选、空选项在底部、返回保留草稿/更多信息展开态/价格）、脏关闭确认（取消/确认）、清洁关闭不打扰、慢请求下保存按钮禁用与「保存中…」、防连点只新增 1 件、未定位置录入与提示、未定位置详情与「找到了」两选项/「放回去」单选项、放回后状态恢复、详情主按钮首屏可见（首屏滚动为 0）、有位置物品的找到了三分支（放回原处/换位置/拿出来用了）、放回去原位、浏览器返回关闭弹层。
- **端到端脚本 2（83 项断言全过）**：全局搜索/筛选范围条清除/无结果「记下「X」」预填、统计页搜索自动回找东西、位置筛选含子位置、标签筛选、新建标签并删除标签（物品保留）、位置页新建房间+子位置+编辑、更多页 3 行与导出链接、图谱图例/工具按钮 44px/返回更多/高亮更多、统计页、页签历史回退、关联搜索添加/返回/取消关联确认（取消与确认两路）、编辑（默认折叠、选择器返回保留、脏取消确认、保存后详情显示新备注）、删除进回收站、回收站搜索（无结果/有结果/清除）、恢复、再次删除并彻底删除、回收站返回更多、未知 tab 回退、`?tab=trash` / `?q=电钻` / `#add` 深链、全部可见控件高度 ≥44px、输入框字号 ≥16px、无横向溢出、无可见 emoji。
- **端到端脚本 3（37 项断言全过）**：空库五页空状态文案与按钮、弹层焦点进入/陷阱/还原、背景 `inert` 开关、Esc 关闭、空库录入内联建房间提示、空选择器提示与新建房间（取消回选择器、返回回录入并保留草稿）、断网保存中文错误与按钮恢复、渲染失败「重试」恢复、添加后统计/图谱有数据；对比度程序核算 9 组关键配色均 ≥4.5:1（最低 5.17）。
- **登录**：`APP_PASSWORD` 模式下页面显示锁图标与密码框；错密码 toast「密码不对」；正确密码后正常加载 8 件演示物品，无 pageerror。
- **演示数据与截图**：`SEED_DEMO=1` 新库生成 10 个位置、8 件物品、9 个标签、2 条关联、0 回收站；占位图均为 Lucide 线条 SVG；重新生成 `screenshots/01-home` 至 `08-graph`，新增 `09-more.png`，人工检查布局正常。

## 仍未验证（诚实声明）

- Docker 镜像构建、ARM64 NAS 实机、Node 24 运行时仍未在本机验证（本轮未改 Dockerfile/compose）。
- 手机真机（iOS Safari）的 `<datalist>` 无、`inert`、软键盘避让、图谱双指缩放未真机验证；逻辑依赖现代浏览器标准能力。
- 旧演示库（含旧 emoji 占位图文件）不会自动重绘占位图；需删库重新 `SEED_DEMO=1` 才会看到新线条占位图。

## 文件清单（本轮增量）

```
public/icons.js                     # 新增：Lucide 内联 SVG 图标表 + icon()
public/icons/LICENSE-lucide.txt     # 新增：Lucide ISC 许可原文
public/icons/icon-180.png           # 新增：apple-touch-icon
public/icons/icon-192.png / icon-512.png / icon-maskable-512.png  # 新增：PWA 图标
public/icon.svg                     # 替换：Lucide package-search 矢量图标
public/manifest.json                # 更新：PNG + maskable + SVG 回退、主题/背景色
THIRD_PARTY_NOTICES.md              # 新增：第三方图标归属与许可
public/index.html                   # 重写样式与结构：5 页签、弹层壳、图标、更多页、无障碍样式
public/app.js                       # 重写前端逻辑：图标、筛选、弹层/历史/草稿、校验、重试、更多页
server.js                           # 仅改 seedDemo 占位图生成与演示图标映射
screenshots/01…08.png               # 重新生成
screenshots/09-more.png             # 新增更多页截图
README.md / REPORT.md / docs/LEDGER.md  # 文档更新
```

本次仅在本地 `main` 提交，未创建远程仓库、未推送；版本号是否升级仍由 yifeng 决定。

---

# 关系图双视图追加（2026-12-15）

按用户反馈，关系图不再只有混合展示，而是可以明确切换两种关系：

1. **物品关联**：只显示物品与物品之间的关联（来自详情页「关联一件」）。没有关联的物品不进入图，避免孤立点；没有关联时给出空状态和「去找一件物品 / 记一件」。
2. **存放位置**：显示所有房间、柜子/抽屉/箱子与已放好位置的物品；物品连到它所在的空间，房间与子位置之间用虚线连出层级。未定位置物品不显示，并在图注里提示数量。点房间/柜子会跳到该空间物品列表（房间含子位置），点物品打开详情。

## 实现

- **API**：`GET /api/graph?view=links|storage`。
  - `links`：仅返回有关联的物品节点和去重后的物品—物品边；附 `link_count`。
  - `storage`：返回全部有效位置节点、已定位置物品节点、`房间→子位置` 层级边（`type:"contains"`）与 `物品→位置` 存放边（`type:"stored"`）；附 `location_count`、`unlocated_items`。
  - 不传 `view` 时保留旧混合视图（含标签与 300 件降级逻辑），老调用方不受影响。
- **前端**：关系图页新增「物品关联 / 存放位置」分段切换（44px 高、`aria-pressed`），默认物品关联；两种视图各自更新图例、图注、canvas `aria-label` 与空状态。房间→柜子的层级边用虚线区分，物品→空间边用实线。存放位置视图在物品数 ≤80 时常显物品名称，便于直接看出“哪个空间放了什么”。
- **未改**：节点点击跳转、缩放/拖动/重置、图谱页入口与返回逻辑不变；未引入第三方图库或网络资源。

## 证据

```
GET /api/graph?view=links   → view=links,   total_items 8, shown_items 4, link_count 2,  nodes 4, edges 2（无位置/标签节点）
GET /api/graph?view=storage → view=storage, total_items 8, shown_items 8, location_count 10, unlocated_items 0,
                              nodes 18, edges 13（5 条 contains + 8 条 stored）
GET /api/graph              → view=all, nodes 27, edges 21（旧混合视图兼容）
```

Playwright 390×844：

- 两个模式按钮存在且高度 ≥44px；默认「物品关联」激活，图注「2 条关联 · 4 件物品」，图例只有物品。
- 切到「存放位置」后图注「8 件物品 · 10 个存放空间」，图例为物品/房间/柜子，canvas `aria-label` 含 5 个房间、5 个柜子；切回物品关联正常。
- 点「华为手机」节点打开详情；切到存放位置后点「玄关」节点 → 列表「玄关 里有 1 件」+ 位置筛选条；无 pageerror。
- 空库：物品关联空状态「还没有物品之间的关联」；存放位置空状态「还没有存放关系」；「去建位置」可跳到位置页。
- 截图更新：`08-graph.png` 为存放位置视图，新增 `10-graph-links.png` 为物品关联视图。

## 未验证 / 已知

- 存放位置视图不按 300 件降级，超大库（数千件）时力导向布局可能变慢；家庭规模预期可接受，后续可加“按房间折叠/只显示当前房间”等策略。
- 未定位置物品不进入存放位置图，只在图注提示数量；如需查看未定位置物品请回物品列表。
- 旧混合视图仍可由 API 直接调用，但页面不再提供标签节点视图；标签筛选仍在标签页。
