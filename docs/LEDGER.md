# 开发台账 —— 放哪儿了 v0.2

> 记录每一块的改动、证据、未验证项。对应《放哪儿了-家庭存储仓库-全面方案.md》第 12 节。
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
