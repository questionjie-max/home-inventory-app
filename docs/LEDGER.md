# 开发台账 —— 必忘 v0.2

> 记录每一块的改动、证据、未验证项。对应《放哪儿了-家庭存储仓库-全面方案.md》（历史方案文档名）第 12 节。
> 基线：v0.1 MVP（commit `chore: v0.1 MVP baseline`，来自交付 zip）。
> 分支：`v0.2`（本地 git，按方案“一块一提交、自合”执行；未建远程仓库、未推送）。

## 环境

- 开发机：macOS，Node v22.22.3（`node:sqlite` 有 ExperimentalWarning，功能正常）
- 目标运行时：Docker `node:24-alpine`（ARM64）
- 测试数据目录：`/tmp/fnl-v01-data`（v0.1 旧库样本）、`/tmp/fnl-v02-data`（升级后）
- 本地测试端口：18997 / 18998 / 18999（不占用正式 18765）

---

## 第 1 块：数据层迁移 + events + 位置计数修复

状态：**完成**

### 改动

- `server.js`
  - 启动迁移 `migrate()`：`locations` 加 `photo/note/deleted_at`；`items` 加 `brand/model/price/status/last_confirmed_at`；新建 `tags/item_tags/item_links/events/embeddings` 表与索引。全部 `pragma_table_info` 检查 + `ALTER TABLE`，幂等。
  - **不改 v0.1 列名**：继续用 `items.photo`、`locations` 原列，避免旧库照片丢失。
  - 事件日志 `logEvent()`：`created / moved / updated / deleted / restored` 已落。`found / taken_out / returned` 留给第 5 块。
  - 修 bug：位置物品计数改为「本位置 + 直属子位置」合计；`?location_id=` 筛选同样包含子位置（房间点进去能列出下属抽屉的物品）。
  - 修 bug：删除位置时把回收站物品也计入占用，避免恢复物品后位置路径为空；位置改为软删除。
  - 位置 PATCH（改名/备注/照片）与照片清理逻辑。
  - `itemView` 输出新字段；物品列表带 `tags`（第 3 块会用）。

### 证据

旧库样本：v0.1 代码 + `SEED_DEMO=1` 生成，另建「厨房 › 吊柜」并加“老库物品”（id=7）。用 v0.2 直接启动同一数据目录：

```
[boot] 放哪儿了 listening on http://0.0.0.0:18997  data=/tmp/fnl-v02-data
升级后 locations 计数：玄关 1 / 卧室 2 / 厨房 1 / 厨房 › 吊柜 1（修复前房间均为 0）
GET /api/items?location_id=1  → ["备用钥匙"]（修复前为空）
GET /api/items               → 7 条 v0.1 旧数据全部在，新列有默认值
```

事件链（新建 id=8 → 改位置 12→11 → 软删除 → 恢复）：

```
created  to=12
moved    from=12 to=11
deleted
restored
```

重复启动（第二次 `node server.js` 同一库）：无迁移报错，位置/物品数据不变。

删除保护：对仍有（回收站）物品的位置 12 调 DELETE → `400 {"error":"这个位置下面还有东西，先挪走再删"}`。

表结构：`items` 13 列、`locations` 7 列，新表 `tags/item_tags/item_links/events/embeddings` 均存在。

### 未验证 / 已知

- Docker 镜像仍未构建（本机无 Docker）；Node 24 下 `node:sqlite` 行为未实测，代码只用了 v0.1 已有的同一套 API。
- 旧库里的历史物品没有补 `created` 事件（设计如此：事件日志只记录升级后的行为；旧物品的“久未确认”回退到 `created_at`）。
- `GET /api/items/:id` 详情端点尚未实现（第 4 块）。

---

## 第 2 块：位置拍照 + 位置管理

状态：**完成**

### 改动

- 后端（第 1 块已铺好，本块补全）：`POST/PATCH /api/locations` 接受 `photo_data_url`、`remove_photo`、`note`；换照片时删除旧文件；`GET /api/locations` 返回 `photo_url`。
- 前端 `public/app.js`
  - 位置页改为卡片：房间/子位置均显示缩略图（无照片用 🚪/🗄️ 占位）、件数、备注；每个房间下可直接「＋ 加柜子/抽屉/箱子」。
  - 位置页每个位置有 ✏️，可改名、换照片、去照片、改备注。
  - 录入/详情里的位置 `<select>` 换成带缩略图的选择器：点开列出全部房间与子位置（带图），可在选择器里现场新建房间/子位置，取消可返回且保留已填内容。
  - 新建房间表单支持同时建一个子位置（沿用 v0.1 能力）并给房间拍照。
- `index.html`：新增位置卡片、缩略图、选择器样式。

### 证据

Playwright（390×844，演示库）走查：

- 位置页截图 `/tmp/pw-locations.png`：玄关缩略图为上传的蓝色 PNG；房间件数含子位置（玄关 1 件，鞋柜抽屉 1 件）。
- 位置编辑截图 `/tmp/pw-loc-edit.png`：照片预览、换照片、备注、去照片。
- 录入选择器截图 `/tmp/pw-picker.png`：每个位置带缩略图；「＋ 在「玄关」里加柜子/箱子」「＋ 新房间」。
- E2E：录入「测试相机」→ 选择器选「书房 › 书桌抽屉」→ 名字保留 → 保存成功，`GET /api/items?q=测试相机` 返回 `书房 › 书桌抽屉`。
- E2E：位置页新建「储物间」+ 子位置「货架」+ 上传照片 → API 返回 `储物间 /photos/<ts>.jpg`，子位置无照片正常。
- `node --check public/app.js` 通过；Playwright 无 pageerror。

### 未验证 / 已知

- 位置照片同样走前端 canvas 压缩（最长边 1280、JPEG），但位置照片刚建时子位置不能单独拍照（可建好后 ✏️ 补）。
- 位置删除仍没有 UI 入口（v0.1 也没有）；API 已具备，避免误删先不放。

---

## 第 3 块：物品扩展字段 + 标签

状态：**完成**

### 改动

- 后端
  - `POST/PATCH /api/items` 接受 `brand/model/price/tags`；`tags` 支持 id、名字或 `{id,name}`，不存在的名字自动建标签；整体替换。
  - `GET /api/tags`（含非删除物品数）、`POST /api/tags`、`DELETE /api/tags/:id`。
  - `POST/DELETE /api/items/:id/tags`（单个打/去标签）。
  - `GET /api/items?tag=` 筛选；搜索命中品牌、型号、标签名（此前已有名字/备注/位置）。
  - 标签变化写 `updated` 事件。
- 前端
  - 录入/详情表单把品牌、型号、价格、标签、备注收进折叠的「更多信息」；标签支持多选与输入框快速新建（新建后自动选中）。
  - 新增「标签」页：标签列表 + 物品数 + 删除；点标签筛选物品，列表标题显示 `#标签 里有 N 件`。
  - 物品卡片显示标签小徽章。
  - 顶部标签栏改为可横向滚动，为后续统计/图谱页留位。

### 证据

API：

```
POST /api/items {name:华为手机, brand:华为, model:Mate 60, price:5999, tags:[手机,数码], location_id:6}
→ 201，tags 返回 [{id:1,手机},{id:2,数码}]
GET /api/tags → 手机 1 件、数码 1 件
GET /api/items?q=华为     → 命中（品牌）
GET /api/items?q=数码     → 命中（标签名）
GET /api/items?tag=1      → 华为手机
POST /api/tags {冬衣} → id=3；POST /api/items/7/tags {tag_id:3} 成功；DELETE 后 tags 恢复为 手机/数码
```

UI（Playwright 390×844）：

- 录入「索尼耳机」展开更多信息，填品牌/型号/价格，勾「手机」并新建「音频」→ 新建标签自动选中；截图 `/tmp/pw-add-more.png`。
- 标签页显示 手机 2 件 / 数码 1 件 / 音频 1 件；截图 `/tmp/pw-tags.png`。
- 点「音频」→ 标题 `#音频 里有 1 件`；打开详情 → 品牌/型号/价格回显；改价 1999 保存，API 复查为 1999。
- 无 pageerror，`node --check` 通过。

### 未验证 / 已知

- 标签重命名未做（方案只要求增删）。
- 标签删除直接生效，确认框提示“物品不会被删，只去掉标签”。

---

## 第 4 块：详情页 + 双向关联

状态：**完成**

### 改动

- 后端
  - `GET /api/items/:id` 返回完整详情：物品字段 + 标签 + `links`（我关联的）+ `backlinks`（关联我的）。
  - `POST /api/items/:id/links {linked_item_id}`、`DELETE /api/items/:id/links?linked_item_id=`；已存在反向关联时不重复建；取消关联时两个方向一起删；关联变化写 `updated` 事件。
- 前端
  - 物品详情页：照片、名字+状态徽标、位置路径、最后确认时间、标签、品牌/型号/价格、备注、「关联物品」「被关联」列表，可点进对方详情、可取消关联。
  - 「＋ 关联一件」打开搜索选择器，排除自己与已关联项。
  - 「编辑」进入表单（名字/位置/更多信息/标签），保存后回到详情；回收站物品详情保留恢复/彻底删除。
- 物品列表点击改为按 id 拉详情，避免列表数据不全。

### 证据

```
GET /api/items/7 → tags [手机,数码] links [] backlinks []
POST /api/items/7/links {linked_item_id:1} → 7.links [备用钥匙]
GET /api/items/1 → 1.backlinks [华为手机]
POST /api/items/1/links {linked_item_id:7}（反向重复）→ 不新建
POST /api/items/7/links {linked_item_id:7} → 400 不能关联自己
DELETE /api/items/1/links?linked_item_id=7 → 两边 links/backlinks 都清空
```

UI（Playwright）：详情页截图 `/tmp/pw-detail-link.png`；关联选择器 `/tmp/pw-link-picker.png`；编辑页 `/tmp/pw-detail-edit.png`；打开「备用钥匙」显示「被关联：华为手机」`/tmp/pw-backlink.png`。无 pageerror。

### 未验证 / 已知

- 关联关系按“存单向、展示双向”实现；两个方向同时存在时会在两边各出现一次（去重只对完全相同的方向生效，反向添加会被忽略）。
- 详情页尚未展示事件时间线（方案未要求，统计页有最近动态）。

---

## 第 5 块：找到了流程

状态：**完成**

### 改动

- 后端
  - `POST /api/items/:id/found {action: keep|move|take_out, location_id?}`
    - `keep`：`status=in_place`、`last_confirmed_at=now`、事件 `found`
    - `move`：校验新位置、更新 `location_id` 与确认时间、事件 `moved`（记 from/to）
    - `take_out`：`status=taken_out`、事件 `taken_out`
  - `POST /api/items/:id/return {location_id?}`：恢复 `in_place`、更新确认时间（可同时改位置）、事件 `returned`。
  - 已软删除物品拒绝操作；非法 action / 缺位置返回 400。
- 前端
  - 详情页主按钮：位置正常时「找到了」，已拿出时「放回去」。
  - 「找到了」三选一弹层：放回原处（显示当前位置）/ 换个位置（打开位置选择器）/ 拿出来用了（二次说明）。
  - 「放回去」：放回原位 / 换个位置放回。
  - 列表卡片左上角徽标：`已拿出` 或 `未定位置`；详情标题旁同样有徽标。
  - 每次操作后刷新列表与详情。

### 证据

API（物品 7）：

```
found keep  → in_place, last_confirmed_at=2026-12-15 00:30:56, 事件 found
found move {location_id:5} → 位置 书房, 事件 moved from=6 to=5
found move 无位置 → 400 选一个新位置
found take_out → taken_out, 事件 taken_out
return {} → in_place, 位置不变, 事件 returned from=5 to=5
return {location_id:6} → 位置 书房 › 书桌抽屉, 事件 returned from=5 to=6
```

UI（Playwright）：三分支弹层 `/tmp/pw-found-choice.png`；拿出后详情徽标与列表徽标（`/tmp/pw-takenout-list.png` 显示「已拿出」「未定位置」）；放回去弹层 `/tmp/pw-return-choice.png`；改位置后详情显示「客厅」。最终 API 状态 `in_place 客厅`。无 pageerror。

### 未验证 / 已知

- 「拿出来用了」不改变 `location_id`（保留最后已知位置），符合“知道它原来在哪”的用途。
- 放回去目前没有“暂缓/稍后提醒”入口，属于二期 agent 提醒范畴。

---

## 第 6 块：统计页

状态：**完成**

### 改动

- 后端
  - `GET /api/stats`：物品数、位置数、标签数、已拿出、未定位置、回收站数、有价格件数与总价（仅统计有价格的，不假装是全部家当）；按房间（含子位置）与按标签分布。
  - `GET /api/stats/unused?days=180`：按 `COALESCE(last_confirmed_at, created_at)` 升序，返回 `days_since`，上限 100 条。
  - `GET /api/events?limit=20`：事件 + 物品名 + 新旧位置路径 + detail JSON。
- 前端
  - 新增「统计」页：6 个数字卡片、按房间/按标签条形图（纯 CSS，无图表库）、久未确认清单（点击进详情）、最近动态（点击进详情）、回收站件数。
  - 顶部标签栏 5 个页签，横向可滚动。

### 证据

```
GET /api/stats
{ item_count:8, location_count:10, tag_count:3, taken_out:0, unlocated:1, trash_count:0,
  priced_count:2, priced_total:7998,
  by_room:[卧室2,客厅2,玄关1,阳台1,书房1],
  by_tag:[手机2,数码1,音频1] }
GET /api/stats/unused?days=180 → 电钻 712 天（测试库手工把 last_confirmed_at 改为 2025-01-01）
GET /api/events?limit=5 → moved/returned/taken_out 等，带 from_path/to_path
```

UI（Playwright）：`/tmp/pw-stats.png`、`/tmp/pw-stats-bottom.png`；数字与 API 一致；点击久未确认「电钻」能打开详情。无 pageerror。

### 未验证 / 已知

- 统计为实时查询，未做缓存；家庭数据量级足够。
- 久未确认清单只显示前 10 条（接口最多 100 条），完整清单留给二期 MCP 工具。

---

## 第 7 块：图谱页

状态：**完成**

### 改动

- 后端 `GET /api/graph[?full=1]`：返回物品/房间/子位置/标签三类节点，以及物品—位置、物品—标签、物品—物品三类边；物品 > 300 件且未传 `full=1` 时，只返回“有关联（item_links）的物品”，并给出 `truncated/total_items/shown_items`。
- 前端 `public/graph.js`（新文件，零依赖）：
  - 原生 canvas 力导向：中心引力、节点斥力、边弹簧，跑约 300 帧后自然停住，拖动时局部加热。
  - 三类节点颜色区分，节点大小随连接数；已拿出物品加红圈。
  - 支持拖动节点、拖拽空白平移、滚轮/双指/按钮缩放、重置视图。
  - 点击节点跳转：物品→详情，位置→该位置物品列表，标签→该标签物品列表。
  - 降级提示与「显示全部」开关。
- `index.html` 新增「图谱」页签、画布容器、图例与工具按钮；图谱页隐藏「＋记一件」浮动按钮。

### 证据

```
GET /api/graph → nodes 21（room 5 / sublocation 5 / tag 3 / item 8），edges 12，truncated false
批量插入到 313 件物品：
  GET /api/graph          → nodes 15, shown_items 2, truncated true
  GET /api/graph?full=1   → nodes 326, edges 317, shown_items 313
```

UI（Playwright 390×844）：

- 图谱截图 `/tmp/pw-graph.png`；降级提示 `/tmp/pw-graph-truncated.png`；点「显示全部」后 313 件正常渲染 `/tmp/pw-graph-full.png`，无 pageerror。
- 点击「客厅」节点 → 列表标题「客厅 里有 2 件」；点击「#手机」标签节点 → 「#手机 里有 2 件」。
- 缩放按钮生效；初始直达 `?tab=graph` 时浮动按钮已隐藏。

### 未验证 / 已知

- 手机上的双指缩放未在真机验证（Playwright 只能模拟点击）；Pointer Events 实现，桌面滚轮已验证。
- 300+ 节点全量显示时布局较慢但可用（约 2–3 秒稳定），默认降级避免此情况。
- 房间节点在没有物品直接挂在房间本身时会呈孤立点（层级靠子位置承载），方案未要求房间—子位置边，未添加。

---

## 第 8 块：API 文档 + 导出升级 + 尾部清账

状态：**完成**

### 改动

- 导出 ZIP 升级：`metadata.json`（版本/导出时间/各表条数）+ `locations/items/tags/item_tags/item_links/events` JSON + `app.db` 快照 + 全部照片。
- README 重写为 v0.2：功能清单、部署步骤、备份内容、完整 API 端点表与 curl 示例、事件类型、升级兼容说明。
- `package.json` 版本 0.2.0。
- 演示数据升级：8 件物品（含华为手机/羽绒服）、9 个标签、2 条物品关联、5 张房间照片、200/300/320 天未确认样本；每件物品写 `created` 事件。
- 截图重做 8 张（390×844）：首页、录入展开、搜索、详情、标签、统计、位置、图谱。
- REPORT.md 追加 v0.2 章节（做了什么、测试证据、未验证项、文件清单、部署说明）。

### 证据

- 新库 `SEED_DEMO=1`：位置 10 个（5 个房间有照片）、物品 8 件、标签 9 个（冬衣/数码各 2 件）、关联 2 条；久未确认返回羽绒服 320 天、换季被子 300 天、电钻 200 天。
- 导出 ZIP：metadata + 6 份表 JSON + app.db + 13 张照片，`zipfile.testzip()` 为 None；metadata counts 与库一致。
- 密码模式（18995 端口 + `APP_PASSWORD`）：未登录 API/照片均 401；页面弹密码框；错密码提示「密码不对」；正确密码后显示 8 张卡片；无 pageerror。
- 截图人工检查：面板无溢出、中文正常、按钮可点。

### 未验证 / 已知

- Docker 构建、Node 24 运行时、手机真机双指缩放，仍未验证（与 REPORT 一致）。
- 导出仍在内存里拼完整 ZIP（v0.1 遗留），大照片库可能吃内存；v0.3 改为流式写盘。
- `screenshots/02-add.png` 展示的是展开后的「更多信息」区域，照片/名字在弹层更上方（同一弹层，滚动可见）。

---

---

## 第 9 块：体验评审修订 + Lucide 图标统一（2026-12-15）

状态：**完成**

### 改动

- **图标**：新增 `public/icons.js`（Lucide v0.469.0，61 个图标路径 + `window.icon()` 内联 SVG）、`public/icons/LICENSE-lucide.txt`、`THIRD_PARTY_NOTICES.md`；新增 `public/icons/icon-180/192/512/maskable-512.png` 并替换 `public/icon.svg`（Lucide `package-search`）；`manifest.json` 更新；`server.js` 的 `seedDemo()` 占位图改为 Lucide 线条 SVG（5 个位置图 + 8 个物品图，无 emoji）；全站去掉 emoji/字符图标。
- **导航**：6 页签改为 5 页签（找东西/存放位置/标签/统计/更多），图谱/回收站/导出备份收进「更多」；旧深链 `?tab=graph`、`?tab=trash` 保留；非列表页隐藏悬浮「记一件」。
- **搜索/筛选**：单一 `activeFilter`；全局搜索清筛选；回收站内搜索；可移除筛选条；无结果空状态（记下「X」/清除搜索）；位置筛选含子位置；筛选/搜索同步 URL。
- **弹层**：flex 壳（头/滚动体/底栏）；嵌套返回保留完整草稿；顶层脏关闭确认；请求中阻断关闭；忙碌态与防连点；详情首屏 CTA；找到/放回选项卡片化；编辑默认折叠、价格/名称内联校验；未定位置分支文案与推荐项。
- **历史/URL**：顶层弹层与页签切换 `pushState`，`popstate` 处理；搜索 `replaceState`；`?tab=`/`?q=`/`#add` 深链；未知 tab 回退；返回「更多」优先历史回退。
- **反馈/无障碍**：中文网络/5xx 错误；加载条/加载行/重试；`role=dialog` + `aria-modal` + `aria-labelledby` + 背景 `inert` + 焦点陷阱/Esc/焦点还原；全控件 ≥44px、输入 ≥16px、对比度 AA；图片懒加载。
- **文档/截图**：README 更新功能、体验、图标许可；REPORT 追加本轮章节；截图重出 01–08，新增 09-more.png。

### 评审会

- Workflow `wf_7b60e359-3bc`：6 名评审（搜索筛选、导航 IA、详情/找到/删除、可访问性/视觉、录入弹层/URL、图标系统）产出 36 条发现（P0=0）；3 名裁决人给出 D1–D8 决策与暂缓清单。9/9 agent 成功、0 报错。

### 证据

```
node --check server.js public/app.js public/icons.js   → 通过
app.js 使用图标 31 个，LUCIDE_PATHS 61 个，缺失 0
全仓 emoji 扫描（public/**、server.js、icon.svg、manifest.json）→ 0 命中
e2e.py（Playwright 390×844，独立库）→ 54 PASS / 0 FAIL / 0 pageerror
e2e2.py（含搜索筛选、CRUD、回收站、编辑关联、历史、触控尺寸、字号、溢出）→ 83 PASS / 0 FAIL / 0 pageerror
e2e3.py（空库五页空状态、焦点陷阱/inert/Esc、空库建房间、断网/渲染失败重试、对比度核算）→ 37 PASS / 0 FAIL
登录（APP_PASSWORD 测试服务）→ 错密码 toast「密码不对」；正确密码后 8 张卡片，无 pageerror
截图：390×844 共 9 张；演示库 8 物品/10 位置/9 标签/0 回收站
```

### 未验证 / 已知

- Docker 构建、ARM64 真机、Node 24 运行时未实测；真机 iOS Safari 的 `inert`/键盘/图谱双指手势未实测。
- 旧演示库不会自动替换旧占位图文件；删库重新 `SEED_DEMO=1` 才会看到新线条占位图。
- 图标实现用 `icons.js` 直接内联 `<path>`，未采用裁决建议的 `<use>` sprite（规避 iOS/WebView 兼容与大段 symbol；仍零依赖离线性）。
- 嵌套弹层用 `onDismiss` 重开父层，不是 DOM 栈；浏览器返回键关闭整个弹层而非逐层退回。
- 暂缓项见 REPORT 本轮章节（撤销 snackbar、图谱深度重写、分页/缩略图、流式 ZIP、深色模式等）。

---

---

## 第 10 块：关系图双视图（2026-12-15）

状态：**完成**

### 改动

- `GET /api/graph` 新增 `view=links|storage`：
  - `links` 只返回有关联的物品与去重物品—物品边，附 `link_count`。
  - `storage` 返回有效位置 + 已定位置物品，增加 `房间→子位置` 的 `contains` 边与 `物品→位置` 的 `stored` 边，附 `location_count`/`unlocated_items`。
  - 不传 `view` 保留旧混合视图（含标签、300 件降级），向后兼容。
- `public/app.js` 图谱页增加「物品关联 / 存放位置」切换（44px、`aria-pressed`），分别渲染图例、图注、canvas `aria-label` 与空状态；默认物品关联。
- `public/graph.js` 支持 `labelItems` 选项；`contains` 层级边用虚线、`stored` 边用浅橙色实线。
- `public/index.html` 新增 `.graph-view` 分段控件样式，图谱容器高度为新增切换条留出空间。
- README / REPORT 更新；截图 `08-graph.png` 改为存放位置视图，新增 `10-graph-links.png`。

### 证据

```
GET /api/graph?view=links   → shown_items 4, link_count 2, nodes 4, edges 2
GET /api/graph?view=storage → shown_items 8, location_count 10, unlocated_items 0, nodes 18, edges 13
                              contains 5 + stored 8
GET /api/graph              → nodes 27, edges 21（兼容旧混合视图）
```

Playwright 390×844：

- 两个模式按钮 44px，默认物品关联；图注「2 条关联 · 4 件物品」，图例仅物品。
- 切存放位置后图注「8 件物品 · 10 个存放空间」，图例物品/房间/柜子，aria 含 5 房间/5 柜子；可切回。
- 物品节点打开详情；存放位置视图点「玄关」→「玄关 里有 1 件」+ 位置筛选条；无 pageerror。
- 空库两种视图空状态与跳转按钮正常。

### 未验证 / 已知

- 存放位置视图不做 300 件降级，超大库布局可能变慢。
- 未定位置物品不入图，只提示数量；旧混合视图仅保留 API 兼容，页面不再展示标签节点。

---

## 第 11 块：首页三入口改版（2026-12-15）

状态：**完成**

### 改动

- 用户确认：首页默认不显示物品列表，只有三个大入口——顶部大搜索框（placeholder「找东西它在哪？」）、大按钮「记一件」、大按钮「存放位置」；输入关键词后才在原地显示搜索结果。
- `public/app.js`：新增 `homeActionsHtml()`；`renderItems()` 默认首页直接渲染动作区并 return（不请求 `/api/items`）；移除旧首页列表/「共 N 件」标题/空库 `#empty-add` 分支；`#home-add` → `openAdd()`，`#home-locations` → `switchTab('locations', { clearSearch: true })`；`updateAddBtn()` 默认首页隐藏 FAB + `body.no-fab`，搜索/筛选结果恢复 FAB；各渲染出口同步状态。
- `public/index.html`：新增 `.home-actions/.home-action*` 样式；`.search-wrap .search` 高 52px（不影响弹层内 `.search`）；`body.no-fab` 底部留白；初始 placeholder 更新。
- 文档/截图：README、REPORT 追加第 11 块；重出 `01-home.png`、`03-search.png`。

### 证据

```
node --check public/app.js → 通过
Playwright 390/360/320：默认首页 2 个动作按钮、无列表/无空态/无 FAB/无溢出；按钮高 116px（宽 173/158/138）
对比度：记一件标题 5.17 / 副标题 4.75；存放位置标题 16.37 / 副标题 7.56（AA）
空库：默认同三入口；建房间 → 位置筛选 → 看全部回三入口；记一件保存 → 搜索可得；无结果 → 清除回三入口
搜索/筛选/位置/标签/回收站/*pageerror* → 0
```

### 未验证 / 已知

- 无「全部物品」浏览入口；未定位置且无标签物品只能搜索。
- 首页不再有旧空库引导；空库与有数据默认首页外观一致。

---

## 第 12 块：位置选择器双栏泳道（2026-12-15）

状态：**完成**

### 改动

- `public/app.js` 重写 `openLocationPicker()`：左栏房间（第 1 步）→ 右栏该房间的柜子/抽屉、整个房间（第 2 步）、加柜子/抽屉；两栏独立滚动；「暂不指定位置」在两栏下方。自动预选当前房间/子位置；建子位置或新房间取消回原房间、保存直接选中；保留 `onPick`/`onDismiss` 语义。
- `public/index.html`：新增 `.loc-lanes / .lane-*` 样式，删除旧 `.pick-item.child`、`.pick-sub`；保留 `.pick-item` 给关联选择器使用。
- 文档/截图：新增 `screenshots/11-location-picker.png`；README、REPORT、LEDGER 更新。

### 证据

```
picker_new.py（Playwright 390×844，独立演示库）→ 37 PASS / 0 FAIL / 0 pageerror
空库位置选择：还没有位置 + 暂不指定位置 + 新房间 → 建房间 → 加柜子 → 保存物品 → 通过
320/360/390：无横向溢出；lane-room 48px、lane-opt ≥54px、lane-add 44px、pick-empty 58px
```

### 未验证 / 已知

- 右栏一次只显示一个房间；长名称在 320px 下换行。


---

## 第 13 块：位置选择器改为 Finder 式分栏（2026-12-15）

状态：**完成**

### 改动

- `public/app.js`：`openSheet()` 新增可选 `bodyClass`；重写 `openLocationPicker()` 为分栏：左栏房间整行（蓝底选中 + 箭头），右栏该房间子位置/整个房间/加子位置；新建时初始单栏、选房间展开右栏，已有位置直接两栏并预选/打勾；保留空位置、新房间、嵌套取消与 `onPick` 语义。
- `public/index.html`：删除 `.loc-lanes / .lane-*`，新增 `.sheet-body.picker-body`、`.loc-finder / .finder-col / .finder-row / .finder-head / .finder-action / .picker-skip` 等全出血分栏样式；`.pick-item` 仍留给关联选择器。
- 文档/截图：重新生成 `screenshots/11-location-picker.png`；README、REPORT、LEDGER 更新。

### 证据

```
picker_new.py（Playwright 390×844 + 360/320，独立演示库）→ 49 PASS / 0 FAIL / 0 pageerror
e2e_new.py（录入/详情/挪动/放回回归，独立演示库）→ 54 PASS / 0 FAIL
empty_picker.py（空库位置选择）→ 6 PASS / 0 FAIL
320/360/390：无横向溢出；320 两栏 128/192px；行高 ≥48px
```

### 未验证 / 已知

- 单栏初始态房间少时下方留白较多。
- 320px 下较长名称换行/省略，未做额外缩写。


---

## 第 14 块：存放位置页改为同款分栏浏览（2026-12-15）

状态：**完成**

### 改动

- `public/app.js`：`renderLocations()` 重写为 Finder 式分栏（左栏房间 + 新房间，右栏子位置 / 整个房间 / 加子位置 / 编辑）；新增 `locBrowseRoomId` 保留当前房间；`render()` 进入其他页签时移除 `loc-tab-main`。
- `public/index.html`：新增 `main.loc-tab-main`、`.loc-page`、`.loc-browser`、`.loc-edit-btn`、`.loc-item`、`.loc-room-head` 等样式；删除旧 `.loc-card / .loc-head / .loc-main / .loc-child / .loc-foot / .loc-add-child / .add-loc-btn / .icon-btn` 等不再使用的样式。
- 文档/截图：重新生成 `screenshots/07-locations.png`；README、REPORT、LEDGER 更新。

### 证据

```
locations_finder.py（390×844 + 360/320 + 空库）→ 48 PASS / 0 FAIL / 0 pageerror
home_new.py（390/360/320）→ 全过
home_new2.py（空库 + 首页流程）→ 全过
home_regress.py（首页/搜索/回收站/深链/触控/无溢出）→ 全过
```

### 未验证 / 已知

- 房间少时单栏/双栏下方留白较多。
- 选中房间状态不跨刷新持久化。

---

## 第 15 块：「使用中 / 取出 / 放回」闭环（2026-12-15）

状态：**完成**

### 改动

- `server.js`：`items` 加 `taken_out_at`（`ensureColumn` 幂等迁移）；`itemView` 输出；`status=taken_out` 按取出时间倒序；`found(keep/move)` 与 `return` 清空 `taken_out_at`，`found(take_out)` 写入；事件与 `last_confirmed_at` 保持原语义。API 路径/参数/返回兼容。
- `public/app.js`：详情页按状态给按钮——已定位「还在原处」+「使用 / 存在别处」；未定位「选个位置放好」+「使用」；已取出「放回去」。新增 `openReturnSheet()`（放回原位 / 放到别处，或未定位时选位置放回，支持从首页直接打开）与 `doReturn()`；首页默认态在三个入口下渲染「使用中 N」区（`homeInUseHtml`），拉 `/api/items?status=taken_out`，每行「放回」，无取出物品不占位。
- `public/index.html`：新增 `.inuse*`、`.detail-actions` 样式。
- 文档/截图：README、REPORT、LEDGER 更新；新增 `screenshots/12-home-in-use.png`，重出 `04-detail.png`。

### 证据

```
e2e_new.py（390×844，独立演示库）→ 54 PASS / 0 FAIL
picker_new.py → 49 PASS / 0 FAIL
home_new.py / home_new2.py / home_regress.py → 全过
auth_flow.py：使用 → 详情「放回去」→ 首页「使用中」+ 原位置 → 放回原位 → 使用中清空；无 pageerror
截图：12-home-in-use.png、04-detail.png 人工检查正常
```

### 未验证 / 已知

- 使用中列表不分页；没有到期提醒；没有领取人字段（事件有操作人）。
- 使用中物品不提供「存在别处」，需先放回再换位置。
- 旧数据无 `taken_out_at` 时排序退回 `updated_at`。

---

## 第 16 块：家庭账号、创建你的家与成员权限（2026-12-15）

状态：**完成**

### 改动

- `server.js`：新增 `settings / users / sessions` 表与 `events.user_id`；scrypt 加盐密码 + 常量时间比较；sha256 会话 token、HttpOnly/SameSite=Lax 一年 cookie `home_inv_session`；登录限流（成员+IP 5 次错锁 30 秒）；`AsyncLocalStorage` 记录操作人并带进事件。
- 公开入口：`GET /api/me`、`GET /api/auth/members`、`POST /api/setup`（仅零成员，`APP_PASSWORD` 只在此作为门槛）、`POST /api/login`、`POST /api/logout`；其余 `/api/*` 与 `/photos/*` 要求登录。成员管理 `GET/POST /api/users`、`PATCH /api/users/:id`（仅管理员；重名 409、密码 4–6 位数字、至少保留一位启用管理员、改密/停用清会话）。
- 权限：所有成员可看/搜、记一件（不带标签）、keep/move/take_out/return；「可改物品信息」管编辑/标签/关联/回收站恢复与软删；「可管理位置」管位置增改删；管理员独有成员管理、导出、彻底删除。服务端 403 强制 + 前端隐藏无权入口。
- `public/app.js` / `public/index.html`：`initAuth()` 启动判断；「创建你的家」两步引导（家名/管理员/密码/提示/可选成员）；「谁在用？」成员选择 → 密码页（提示语、内联错误）；顶部头像/名字 → 账号弹层（切换成员、退出、家庭成员）；家庭成员列表与成员表单（权限勾选、启用开关、自助保护）；登录/建家页隐藏导航与 FAB。
- 文档：README、REPORT、LEDGER、`docker-compose.yml` 同步（APP_PASSWORD 仅为首次建家门槛）。

### 证据

```
auth_api.py（HTTP cookie，含 APP_PASSWORD 门槛/权限/停用/重置/限流/事件操作人）→ PASS
auth_flow.py（390×844 建家 → 成员管理 → 切换登录 → 权限 → 使用/放回）→ PASS，无 pageerror
auth_320.py（320×844 建家/登录/成员表单/详情/使用中/账号/成员管理无横向溢出）→ PASS
roles_ui.py（无权限与仅编辑权限的界面门禁、切换成员）→ PASS
回归：e2e_new 54 PASS、picker_new 49 PASS、locations_finder 48 PASS、home_new/home_new2/home_regress/empty_picker 全过
截图：13-setup.png、14-members.png、15-login.png、09-more.png 更新，人工检查 390 宽正常
```

### 未验证 / 已知

- 只做「改物品信息 / 管理位置」两项权限；未拆分“可存放不可取用”。
- 非管理员改密码需管理员重置；无找回流程、无“退出所有设备”。
- 4–6 位数字密码只适合家庭局域网；不暴露公网。
- 未设 `APP_PASSWORD` 时首位访问者即管理员（初始竞态）。
- 导出 ZIP 含密码哈希与会话，需提醒管理员保管。

---

## 第 17 块：UI 字体、设计系统与整体信息架构审查（2026-12-16）

状态：**完成**

### 改动

- 参考 Apple HIG 与用户 GitHub 收藏的 `meta/astryx` 设计规范（排版层级 / 移动端排版 / 颜色强调 / 主题 token / visual-update 评审模板），只借鉴原则与 token 方法，不引入组件库、网络字体或任何依赖。
- `public/index.html`：设计 token 化——系统字体栈 + 7 级字号角色（28/24/19/17/16/15/14/13/12px）、行高与等宽数字；暖中性画布 `#f4f3ef`、白卡片、细线分隔；单一主色 `#0b5fe6` 与成对语义色；圆角/阴影/过渡变量；毛玻璃吸顶页头、分段式页签（≤359px 横向滚动 + 渐隐）、大标题页头、分组卡片、48px 输入框 + 4px 焦点环、50px 按钮、toast 模糊；保留安全区、减弱动效、原有类名/ID。
- `public/app.js`：仅标记收口——「更多」分「工具 / 家庭与数据」两组；「标签」加页头并分组列表；「统计」加页头并把分布条、未定位、最近事件分别收进卡片；关系图加页标题。交互、接口、权限逻辑不变。
- `public/graph.js` / `public/manifest.json`：画布与图标色对齐新画布色，标签用系统字体栈。
- README 增加「视觉系统」小节；REPORT / LEDGER 记录本块；15 张截图重拍。

- **字体粗细 / 字号 / 风格统一（二次审查）**：用户反馈粗细、大小仍不统一后，把所有样式里的临时字号/字重/行高收成严格 token——7 级字号（24/20/17/16/14/13/12px）、3 档字重（400 常规 / 600 半粗 / 700 粗体，取消 500）、4 档行高（1.2/1.3/1.5/1.6）；中文默认不加字距，仅 24/20 标题用 -.01em；`.auth-passcode` 保留 24px 与 0.25em 数字间距；画布图谱标签独立为 10px。按角色重排：页签与次级操作统一 14/600，列表主名称与按钮统一 16（名称/按钮 600、正文 400），说明统一 13/400，小徽标 12/600，区块标题 17/600，弹层/空态标题 20/700，页面与统计大数字 24/700；「更多信息」折叠行改回 14/600 不再换行；「更多」页、标签、使用中行一致。
- **跨页一致性收口**：用户指出「存放位置」与其他页签视觉不一致后复查全站——存放位置页与选位置弹层统一为卡片行（未选白卡、选中蓝底白字卡、圆角 14、细边和轻阴影），右栏改为暖灰画布 + 白卡片，编辑按钮统一 44px 白卡小按钮，房间数量做成胶囊标签，「加柜子 / 抽屉」为虚线圆角动作行、「新房间」为浅蓝底按钮；标签 / 更多 / 使用中列表行统一 64px 高、36px 圆角图标底、16px/600 标题；输入框统一 48px、按钮统一 50px、列表标题统一 24px；`render()` 每次切换页签同步搜索框占位符，修复离开回收站后仍显示「在回收站里搜…」的残留。

### 证据

```
ui_audit.py 390/360/320：0 溢出、0 pageerror、输入字号均 ≥16、可点控件均 ≥44（范围 chip × 36px 视觉 + 伪元素扩到 44）、
  320px 页签 328/288 可横滚、390/360 一行放下、关系图完整露出。
对比度：主色白底 5.54 / 浅蓝 5.01 / 画布 4.99；三级文字 6.06 / 5.46 / 5.21；语义色对 5.72–6.88（均 ≥ AA）。
回归：e2e_new 54、picker_new 49、locations_finder 48、home_new2、home_regress、empty_picker、roles_ui 全过；
  auth_api、auth_flow、auth_320 全过；return_check 四路径全过；无错误。
截图 01–15 全部更新并人工检查 390 宽；320 / 360 由 ui_audit 与既有 auth_320、picker/locations 测试覆盖。
补充一致性测量（390 宽）：标签/更多/使用中行高 64；标题统一 24px/700；输入框 48px/12px 圆角；弹层主按钮 50px/14px 圆角；位置卡片圆角 14、选中蓝底、编辑按钮 44×44；320 宽下 4 字位置名不换行、列宽 128/192、无横向溢出；一致性改造后全部回归与 ui_audit 再跑一遍仍全过。
字体 token 核对：样式表内 font-size 仅出现 var(--fs-title/heading/subhead/body/label/footnote/caption)，font-weight 仅 var(--fw-regular/semibold/bold)，line-height 仅 var(--lh-tight/heading/body/relaxed)，letter-spacing 仅 0 / var(--ls-tight) / 密码输入 .25em；Playwright 遍历首页、记一件、选位置、详情、标签、统计、更多、回收站、存放位置 390/360/320 九类页面可见文本，计算字号仅 {12,13,14,16,17,20,24}、字重仅 {400,600,700}，越界项 0、横向溢出 0、pageerror 0；回归与截图再次全部通过/更新。
```

### 未验证 / 已知

- 未做暗色模式；未重画 PWA 图标/启动图。
- 字体依赖设备系统中文字体（苹果设备苹方），未打包/加载任何网络字体。
- 关系图长标签在窄屏可能贴近边缘，可拖动缩放。
- 对比度按 sRGB 公式计算；未在真机 iOS Safari 上逐屏实测。

---

## 第 18 块：品牌更名「必忘」与 slogan 锁定组合（2026-12-16）

状态：**完成**

### 改动

- 产品名统一改为**必忘**，slogan 为**你的生活小管家**。
- `public/index.html` / `public/app.js`：页头与建家/登录页统一品牌锁定组合「屋形图标 + 必忘 + 细分隔线 + 你的生活小管家」；页头 20/700 + 12/400，登录页 24/700 + 13/400，均用字体 token；页头品牌弹性伸缩，320 宽不溢出。
- `<title>`、`apple-mobile-web-app-title`、`manifest.json`、`icon.svg` 与 4 个 PNG 图标、`server.js` 导出元数据与启动日志、`package.json`、`docker-compose.yml` 注释同步；图标改为新主色渐变。
- 技术标识（目录/镜像/容器名、端口、数据结构、数据目录）保持不变；README / REPORT / LEDGER 更新；15 张截图重拍。

### 证据

```
390/360/320 页头：slogan 完整显示，320 宽管理员胶囊与品牌间距 8px，无横向溢出、无 pageerror。
登录/建家页 auth-brand 320 无溢出；manifest 合法；图标尺寸 180/192/512/512 正确。
全部回归套件通过（含 auth_flow / auth_320 / auth_api / ui_audit）；截图 01–15 更新。
```

### 未验证 / 已知

- iOS 主屏幕已安装图标/名称需重新添加才刷新缓存。
- 图标沿用包裹 + 放大镜图形，仅更新品牌渐变；目录/容器/镜像技术名未改。
