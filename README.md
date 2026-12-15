# 放哪儿了 —— 个人家庭存储仓库（v0.2）

家里东西放哪了，记一下；要用时搜一下。
物品是节点，位置、标签、关联物品是它的链接。

- 单 Docker 容器，零第三方依赖（Node 24 内置 SQLite）
- 数据 = 一个 SQLite 文件 + 一个照片文件夹，备份就是拷目录
- 手机优先界面，iPhone Safari 打开，加到主屏幕当 App 用
- 适配绿联 NAS（UGOS Pro Docker），ARM64（DH4300 Plus）和 x86 均可

## 功能（v0.2）

- **录入（默认三步）**：拍照（选填）→ 起名 → 选存储位置。品牌、型号、价格、标签、备注收在折叠的「更多信息」里，不填也能存。位置记住上次选择；还没选过时显示「选择位置（也可以先不定）」，库里没有位置时提示先建房间并保留已填内容。没定位置也能存，之后点「找到了 → 选个位置放好」补上。
- **位置**：两级封顶（房间 → 柜子/抽屉/箱子）。位置可拍照、改名、换照片、写备注；房间的件数自动含下面子位置。
- **位置选择器**：带缩略图的底部弹层，可现场新建房间/柜子；「暂不指定位置」放在最底部、默认不勾选；从录入/编辑/找到流程返回时保留草稿。
- **标签**：录入时多选 + 快速新建；标签页看全部标签与件数，点标签筛选物品，可删除标签。
- **双链**：物品可关联其他物品（搜索添加、可移除）；详情页同时显示「关联物品」和「这些物品也关联了它」。
- **详情页**：照片、位置路径、标签、状态、确认时间；「找到了 / 放回去」主按钮固定在首屏易点位置；品牌/型号/价格、备注、关联在下方；底部「移到回收站 / 编辑」。没有照片时显示统一的线条包裹占位图。
- **找到了**（核心流程）：详情页点「找到了」→ 放回原处 / 换个位置 / 拿出来用了（未定位置的物品直接推荐「选个位置放好」）；已拿出的显示徽标，可「放回去」（原位或换位置，未定位置时推荐「选个位置放回」）。每次确认写入事件日志。
- **统计页**：物品/位置/标签数、已拿出、未定位置、有价格物品总价（注明件数）、按房间/标签分布、久未确认清单（默认 180 天）、最近动态。
- **图谱页**：从「更多」进入，可在两种关系之间切换：
  - **物品关联**：只看物品与物品之间的关联（在详情页「关联一件」建立），没有关联的物品不显示。
  - **存放位置**：看每个存放空间放了哪些物品，同时显示「房间 → 柜子/抽屉/箱子」的层级（虚线）；未定位置的物品不在此图，并提示数量。
  - 两种视图都支持拖动、缩放（放大/缩小/重置按钮 44px）；点物品看详情，点房间/柜子筛选该空间的物品。旧版混合视图接口仍保留兼容。
- **回收站**：从「更多」进入，支持在回收站内搜索；软删除，可恢复、可彻底删除（连照片一起删）。
- **导出备份**：在「更多 → 导出备份（ZIP）」一键下载 ZIP：`app.db` 快照 + `locations/items/tags/item_tags/item_links/events/metadata` JSON + 全部照片。
- **家庭密码**：可选 `APP_PASSWORD`，HttpOnly cookie 记住一年，无多用户。

## 界面与体验（2026-12-15 评审修订）

- **统一图标**：全站界面、演示占位图、PWA 图标不再用 emoji，统一为开源 **Lucide** 线条图标（内联 SVG，离线零依赖，不引用 CDN/图标字体）。详见下方「图标与开源许可」。
- **首页三入口**：默认首页只有顶部大搜索框（提示「找东西它在哪？」）、大号蓝色「记一件」（存东西：拍照、起名、选位置）和白底「存放位置」两个大按钮；默认不显示物品列表、不显示悬浮「记一件」，输入关键词后才在原地显示搜索结果，清空搜索回到三个入口。空库首页同样是这三个入口。
- **五个页签**：找东西 / 存放位置 / 标签 / 统计 / 更多；关系图、回收站、导出备份收进「更多」页（旧深链 `?tab=graph`、`?tab=trash` 仍可用）。页签纯文字、44px 高，390px 宽一行放下；更窄屏幕可横向滚动。
- **搜索与筛选**：顶部搜索始终全局搜索（回收站页签内则搜回收站），会清掉位置/标签筛选；当前范围用可移除的圆角筛选条显示（`搜索：… ×` / `位置：… ×` / `#标签 ×`）。搜索/筛选结果显示在首页，无结果时给出「记下「关键词」」和「清除搜索」，不再误提示“是不是还没记过”。
- **弹层**：固定头部（标题 + 关闭/返回）+ 可滚动内容区 + 固定底部操作栏。嵌套弹层（位置选择器、找到/返回、关联选择器等）点返回回到上一层并保留草稿；有未保存修改时关闭会二次确认；保存中忽略误触并禁用按钮防连点；支持 Esc 关闭、焦点限制在弹层内、关闭后焦点回到触发处。
- **浏览历史**：打开弹层、切换页签会写入浏览器历史（`pushState`），手机返回键可关闭弹层/回到上一页签；搜索与筛选同步到地址栏（`replaceState`），支持 `?tab=stats`、`?q=电钻`、`#add` 直达。
- **反馈与校验**：加载时顶部进度条；表单错误显示在字段下方并聚焦；保存/恢复/删除/关联/标签删除均有忙碌态；网络失败和 5xx 给出中文提示（如「连不上家里的 NAS，请检查 WiFi 后重试」）；列表/统计/图谱加载失败有「重试」按钮。
- **可访问性与可读性**：`role="dialog"`/`aria-modal`/`aria-labelledby`、背景 `inert`、`:focus-visible` 焦点环、toast `aria-live`、图标按钮均有 `aria-label`/`title`、表单 `label for`；正文对比度 ≥ WCAG AA，输入框字号 ≥16px，可点控件高度 ≥44px；图片懒加载。
- **空状态引导**：搜索结果、位置/标签/统计/图谱/回收站各有对应说明和下一步按钮（如搜索无结果时可「记下「关键词」」或清除搜索；空库首页只保留三个入口）。

## 在绿联 NAS 上部署（UGOS Pro）

### 第一步：把源码上传到 NAS
把本目录（`home-inventory-app`）整个上传到 NAS，比如放在 `docker/home-inventory-app`。
可以用绿联 App / 网页文件管理上传，或 SMB 挂载后拷贝。

### 第二步：用 Docker「项目」部署
1. 打开 NAS 的 **Docker** 应用（没装的话先在应用中心安装）
2. 进入 **项目 → 创建**
3. 项目名填 `home-inventory`，把 `docker-compose.yml` 的内容整段粘贴进去
4. 确认项目目录指向刚才上传源码的那个文件夹（compose 里的 `build: .` 和 `./data` 都是相对这个目录）
5. 点部署/启动。第一次会在 NAS 上构建镜像，DH4300 Plus 上大约 1–3 分钟
6. 启动后手机连家里 WiFi，浏览器打开 `http://NAS的局域网IP:18765`

> NAS 的局域网 IP 在绿联 App 或路由器后台能看到，建议在路由器里给 NAS 绑一个固定 IP，免得以后地址变了。
> 想先看演示：把 compose 里的 `SEED_DEMO=0` 改成 `1`（仅空库时写入演示数据：8 件物品、标签、关联、不同确认时间、位置照片）。

### 可选：设置家庭密码
默认局域网内免密打开。如果想加一道密码，编辑 compose 里这一行，去掉前面的 `#` 并改密码：

```yaml
      - APP_PASSWORD=改成你家的密码
```

重新部署后，手机第一次打开输入一次即可，cookie 记住一年。不做多用户，全家共用一个密码。

### 手机加到主屏幕
iPhone Safari 打开页面后：点底部**分享按钮 → 添加到主屏幕**，桌面上就会出现「放哪儿了」图标，点开全屏使用，和 App 一样。

## 数据与备份

所有数据都在项目目录的 `data/` 文件夹里：

```
data/
  app.db      # SQLite 数据库（位置/物品/标签/关联/事件）
  photos/     # 物品照片与位置照片
```

备份方法任选其一：
1. **拷目录**：把 `data/` 整个拷到电脑/移动硬盘。恢复时拷回来重启容器即可。
2. **页面导出**：「更多 → 导出备份（ZIP）」，含数据库快照、全部表 JSON 与照片。

建议把 `data/` 纳入 NAS 已有的备份计划（如绿联的备份/同步任务）。

**升级兼容**：v0.1 旧库直接启动 v0.2 会自动加列/建表（幂等），原有位置、物品、照片不丢；重复启动不报错。演示占位图只在 `SEED_DEMO=1` 且空库首次生成时使用新的 Lucide 线条图，已有演示库里的旧占位图不会自动替换（不影响使用，可删库重种或手动换图）。

## 日常用法

- **记一件**：首页点「记一件」大按钮 → 拍照（可不拍）→ 起名 → 选位置 → 记好了。更多信息折叠在下面；没定位置也能先记。
- **位置**：点首页「存放位置」大按钮或顶部页签；两级封顶——房间 → 柜子/抽屉/箱子；位置页可给位置拍照、改名、加子位置。
- **找东西**：首页搜索框打名字、品牌、型号、标签或位置里的词，结果直接显示在首页；位置页点房间/柜子、标签页点标签也能筛；搜索/筛选范围用筛选条显示，点 × 清除后回到三个入口。首页默认不展示全部物品清单。
- **找到了**：点开物品 → 找到了 → 放回原处 / 换位置 / 拿出来用了。拿出来用的记得之后点「放回去」。
- **关联**：详情页「关联一件」把相关物品串起来。
- **更多**：关系图（可切换「物品关联 / 存放位置」两种视图）、回收站（可在里面搜索、恢复、彻底删除）、导出备份（ZIP）都在这里。
- **删错了**：删除先进回收站，可恢复；回收站里可彻底删除。删除/取消关联/删标签都有确认。

只记**容易忘的**：线材、工具、证件、备用钥匙、换季用品、说明书。天天用的东西不用记。

## 本地运行（不用 Docker）

```bash
node server.js            # 默认端口 18765，数据在 ./data
SEED_DEMO=1 node server.js  # 带演示数据启动（仅库为空时预置）
APP_PASSWORD=xxx node server.js
```

需要 Node ≥ 22.5（用到内置 `node:sqlite`；Node 22 会有一条 ExperimentalWarning）。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `18765` | 监听端口 |
| `DATA_DIR` | `./data`（Docker 内 `/data`） | 数据目录 |
| `APP_PASSWORD` | 空 | 设置后需输入家庭密码 |
| `SEED_DEMO` | `0` | `1` 时且库为空则预置演示位置/物品/标签/关联 |

## API（v0.2，为二期 MCP 封装做准备）

所有接口在启用 `APP_PASSWORD` 时都需要登录 cookie（`POST /api/login`），返回 JSON。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/me` | 是否开启密码、当前是否已登录 |
| POST | `/api/login` | `{password}` 登录 |
| GET | `/api/items?q=&tag=&location_id=&status=&trash=1` | 搜索/筛选（location_id 含子位置；q 匹配名字/备注/品牌/型号/标签/位置；status=taken_out 等） |
| GET | `/api/items/:id` | 详情：物品 + tags + links（我关联的）+ backlinks（关联我的） |
| POST | `/api/items` | 新建：`{name, location_id?, note?, brand?, model?, price?, tags?: [名字或 id], photo_data_url?}` |
| PATCH | `/api/items/:id` | 修改（字段同上，`remove_photo: true` 可去照片；位置变化记 moved 事件） |
| DELETE | `/api/items/:id` | 软删除进回收站；`?permanent=1` 彻底删除（清照片/标签/关联/事件） |
| POST | `/api/items/:id/restore` | 从回收站恢复 |
| POST | `/api/items/:id/found` | `{action: "keep"\|"move"\|"take_out", location_id?}` |
| POST | `/api/items/:id/return` | `{location_id?}` 放回去（可同时改位置） |
| POST / DELETE | `/api/items/:id/tags` | 打标签 `{tag_id}` 或 `{name}` / 去标签 `?tag_id=` |
| POST / DELETE | `/api/items/:id/links` | 关联 `{linked_item_id}` / 取消关联 `?linked_item_id=` |
| GET / POST | `/api/locations` | 列表（含 photo_url、path、item_count）/ 新建 `{name, parent_id?, note?, photo_data_url?}` |
| PATCH / DELETE | `/api/locations/:id` | 改名/备注/照片 `{name?, note?, photo_data_url?, remove_photo?}` / 删除（有子位置或任何物品时拒绝，含回收站） |
| GET / POST | `/api/tags` | 标签列表（含 item_count）/ 新建 `{name}` |
| DELETE | `/api/tags/:id` | 删除标签（只解绑，不删物品） |
| GET | `/api/stats` | 总览 + by_room + by_tag |
| GET | `/api/stats/unused?days=180` | 久未确认清单（按 COALESCE(last_confirmed_at, created_at)） |
| GET | `/api/events?limit=20` | 最近动态（事件 + 物品名 + 新旧位置路径） |
| GET | `/api/graph?view=links` 或 `?view=storage` | 关系图。`view=links`：物品关联节点/边；`view=storage`：房间/柜子/物品 + 房间→柜子层级 + 存放边；不传 `view` 保留旧混合视图（含标签；物品 > 300 件默认降级，可加 `full=1` 显示全部） |
| GET | `/api/export` | 导出 ZIP |
| GET | `/photos/:file` | 照片文件（需登录） |

示例：

```bash
curl -s 'http://localhost:18765/api/items?q=华为'
curl -s 'http://localhost:18765/api/items/7'
curl -s -X POST http://localhost:18765/api/items -H 'Content-Type: application/json' \
  -d '{"name":"华为手机","brand":"华为","model":"Mate 60","price":5999,"tags":["手机"],"location_id":6}'
curl -s -X POST http://localhost:18765/api/items/7/found -H 'Content-Type: application/json' \
  -d '{"action":"take_out"}'
curl -s 'http://localhost:18765/api/stats/unused?days=180'
```

事件类型：`created / moved / found / taken_out / returned / updated / deleted / restored`。

## 图标与开源许可

- 图标集：[Lucide](https://lucide.dev/) `lucide-static` v0.469.0，**ISC License**，可免费用于个人与商业项目。
- 使用方式：`public/icons.js` 内嵌用到的 61 个 Lucide 图标的路径数据（24×24、`stroke="currentColor"`、`stroke-width="2"`），通过 `window.icon(name, size)` 直接生成内联 SVG。不依赖字体、CDN 或运行时网络请求；浏览器端零第三方依赖。
- 图标也用于：演示数据的占位图（`server.js` 中同一批 Lucide 路径，输出到 `photos/demo-*.svg`）、PWA 应用图标（`public/icon.svg`、`public/icons/icon-*.png`，由 Lucide `package-search` 绘制）、页面内嵌的品牌/搜索/加号等小图标。
- 许可文件：`public/icons/LICENSE-lucide.txt`（ISC 原文）与根目录 `THIRD_PARTY_NOTICES.md`（归属、用途与许可全文）。
- 未使用任何 emoji 或字符图标；界面里出现的符号均来自 Lucide 内联 SVG（品牌名、`#` 标签前缀与中文标点除外）。

## 安全说明

- 设计为**局域网内使用**。不要把 18765 端口直接映射到公网。
- 不在家想查：用 Tailscale 组网，或绿联自带的远程访问，不要裸奔公网。
- 家庭密码是简单的一道门（cookie 校验），不是多用户权限体系。
- 不接任何外部 AI / 向量服务；`embeddings` 表已建好但为空，第三期再议。
