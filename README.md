# 必忘 · 你的生活小管家

**家里的东西放哪了，搜一下就知道。**

v0.2 · [MIT License](LICENSE) · [English](README.en.md)

<p align="center">
  <img src="screenshots/01-home.png" width="23%" alt="首页" />
  <img src="screenshots/03-search.png" width="23%" alt="找东西" />
  <img src="screenshots/04-detail.png" width="23%" alt="物品详情" />
  <img src="screenshots/08-graph.png" width="23%" alt="关系图" />
</p>

「必忘」是一个给自己家用的**物品位置管理小工具**：换季的被子收在哪、备用钥匙在哪个抽屉、充电线放进了哪个盒子——记一下，用的时候搜一下就知道。

它跑在你自己家里的 NAS 或电脑上，**数据只存在自己家**：不注册账号、不联网、不上传云端。界面为手机优先设计，可以添加到主屏幕，用起来就像一个 App。

- 🐳 单个 Docker 容器，**零第三方依赖**（Node 24 内置 SQLite）
- 📱 手机优先界面，PWA，可添加到主屏幕
- 👨‍👩‍👧 一家人各自用 4–6 位数字密码登录，管理员给成员分配权限
- 💾 所有数据 = 一个 SQLite 文件 + 一个照片文件夹，备份就是拷走 `data/`
- 🖥️ 适配绿联 NAS（UGOS Pro），ARM64（DH4300 Plus 实测）与 x86 均可

> 名字叫「必忘」，记性最好。

---

## 目录

- [功能](#功能)
- [屏幕截图](#屏幕截图)
- [安装部署](#安装部署)
  - [方式一：Docker Compose（通用）](#方式一docker-compose通用)
  - [方式二：绿联 NAS（UGOS Pro）](#方式二绿联-nasugos-pro)
  - [方式三：不用 Docker，直接运行](#方式三不用-docker直接运行)
- [使用方法（手把手）](#使用方法手把手)
- [环境变量](#环境变量)
- [数据、备份与升级](#数据备份与升级)
- [常见问题 FAQ](#常见问题-faq)
- [安全说明](#安全说明)
- [技术细节（给开发者）](#技术细节给开发者)
- [参与贡献与许可](#参与贡献与许可)

---

## 功能

- **记一件**：拍照（选填）→ 起名 → 选位置，三步存好。品牌、型号、价格、标签、备注收在折叠的「更多信息」里，不填也能存；没定位置也能先记下来。
- **找东西**：首页搜索框支持名字、品牌、型号、标签、位置名；也可以从「存放位置」或「标签」页签里点着找。
- **存放位置**：两级封顶——**房间 → 柜子 / 抽屉 / 箱子**。分栏浏览，像文件管理器一样一层层点进去；位置可以拍照、写备注。
- **使用与放回**：东西拿出来了点「使用」，首页自动出现「使用中」提醒；用完了点「放回」，可以放回原位或放到别处。
- **一次确认**：打开物品点「还在原处」就能确认它还在这里；点「存在别处」直接换位置。
- **家庭成员**：管理员添加家人，每人自己的 4–6 位数字密码 + 提示语；可分配「可改物品信息」「可管理位置」权限。
- **标签与关联**：一件东西可以贴多个标签；相关物品可以互相关联。
- **关系图**：两种视图——「物品关联」看物品之间的关系，「存放位置」看每个房间、柜子里放了什么。
- **统计**：数量、总价、按房间分布、久未确认清单、最近动态。
- **回收站**：删除先进回收站，可以恢复；管理员可彻底删除。
- **导出备份**：管理员一键下载 ZIP（数据库快照 + JSON + 全部照片）。

## 屏幕截图

| 首页 | 记一件 | 找东西 |
|:---:|:---:|:---:|
| <img src="screenshots/01-home.png" width="220" alt="首页" /> | <img src="screenshots/02-add.png" width="220" alt="记一件" /> | <img src="screenshots/03-search.png" width="220" alt="找东西" /> |

| 物品详情 | 存放位置 | 选位置 |
|:---:|:---:|:---:|
| <img src="screenshots/04-detail.png" width="220" alt="物品详情" /> | <img src="screenshots/07-locations.png" width="220" alt="存放位置" /> | <img src="screenshots/11-location-picker.png" width="220" alt="选位置" /> |

| 关系图 · 存放位置 | 统计 | 创建你的家 |
|:---:|:---:|:---:|
| <img src="screenshots/08-graph.png" width="220" alt="关系图" /> | <img src="screenshots/06-stats.png" width="220" alt="统计" /> | <img src="screenshots/13-setup.png" width="220" alt="创建你的家" /> |

更多截图见 `screenshots/` 文件夹。

---

## 安装部署

### 你需要什么

- 一台**常开**的设备：NAS、家里的旧电脑、小主机都可以
- 装了 **Docker**（推荐），或者 **Node.js ≥ 22.5**（不用 Docker 时用）
- 手机 / 电脑和设备连在**同一个 WiFi 或局域网**里

### 方式一：Docker Compose（通用）

适用于 NAS、电脑、服务器。

1. 下载本仓库：`git clone https://github.com/questionjie-max/home-inventory-app.git`（或点 GitHub 页面上的 **Code → Download ZIP** 解压）
2. 进入目录，确认 `docker-compose.yml` 和 `server.js` 在同一个文件夹
3. 启动：

   ```bash
   docker compose up -d
   ```
4. 浏览器打开 **http://localhost:18765**

> `docker-compose.yml` 默认用国内可访问的镜像源 `docker.1ms.run/library/node:24-alpine` 直接拉取 Node 镜像运行，**不需要在 NAS 上构建**，也绕开了部分 NAS 默认镜像源返回 403 的问题。
> 如果你的网络能直连 Docker Hub，把 `image` 改成 `node:24-alpine` 即可；也可以把 `image:` 一行换成 `build: .`，用仓库里的 `Dockerfile` 自行构建。

数据会自动保存在 compose 文件同目录的 `data/` 里（`app.db` + `photos/`），备份时拷走这个文件夹就行。

### 方式二：绿联 NAS（UGOS Pro）

以下步骤在绿联 DH4300 Plus（UGOS Pro）上实际验证通过。

1. 把本项目文件夹（`home-inventory-app`）上传到 NAS 的共享文件夹，例如
   `共享文件夹 / 产品应用 / 必忘 / home-inventory-app`
2. 在绿联桌面打开 **Docker** → 左侧 **项目** → **创建**（或导入项目）
3. 项目名填 `home-inventory`，把本仓库 `docker-compose.yml` 的内容**整段粘贴**进去
4. 确认「配置文件路径」指向第 1 步上传的 `home-inventory-app` 文件夹（compose 里的 `./` 和 `./data` 都是相对这个目录）
5. 点 **部署** / **重新部署**。第一次会从镜像源拉取 `node:24-alpine`（约 1 分钟，不用构建）
6. 等状态变成 **运行中**，点 **日志** 能看到类似这行就成功了：

   ```
   [boot] 必忘 listening on http://0.0.0.0:18765  data=/data
   ```
7. 查看 NAS 的局域网 IP：**控制面板 → 网络设置 → 网络连接 → LAN1**（形如 `192.168.1.100`）
8. 手机 / 电脑连上家里 WiFi，浏览器打开 **http://NAS的IP:18765**

小贴士：

- ✅ 容器配置了 `restart: unless-stopped`：NAS 开机后会自动启动，**不需要一直开着电脑或绿联云 App**
- ✅ 建议在路由器后台给 NAS 的 MAC 绑定固定 IP（DHCP 静态分配），访问地址就不会变；端口 `18765` 固定不变
- ✅ 部署失败（尤其日志里出现 `403 Forbidden` / `docker.nju.edu.cn`）请看[常见问题](#常见问题-faq)

### 方式三：不用 Docker，直接运行

需要 Node.js ≥ 22.5（用到内置的 `node:sqlite`）：

```bash
node server.js                     # 默认 http://localhost:18765，数据在 ./data
SEED_DEMO=1 node server.js         # 空库时预置演示数据，先看看效果
APP_PASSWORD=xxxx node server.js     # 首次建家门口令（只作门槛，不是日常登录密码）
```

### 想先看演示数据

把 compose 里的 `SEED_DEMO=0` 改成 `SEED_DEMO=1`，重新部署。首次启动且库为空时会写入一套演示数据（8 件物品、10 个位置、标签、关联、位置照片）。打开页面、完成「创建你的家」后即可看到。

> 正式使用前把 `SEED_DEMO` 改回 `0`，或删除 `data/` 后重新部署即可得到干净的家。

### 手机添加到主屏幕

- **iPhone**：Safari 打开页面 → 底部「分享」按钮 → 「添加到主屏幕」
- **Android**：Chrome 打开页面 → 右上角菜单 → 「安装应用 / 添加到主屏幕」

---

## 使用方法（手把手）

### 1. 第一次打开：创建你的家

<img src="screenshots/13-setup.png" width="260" align="right" alt="创建你的家" />

第一次打开会进入「创建你的家」：

1. **家 / 仓库的名字**：比如「我的家」
2. **管理员怎么称呼**：比如「爸爸」「妈妈」
3. **管理员密码**：4–6 位数字（比如 2580）
4. **密码提示**：选填，忘了密码时登录页会显示这句提示

点「创建我的家」，你就成为管理员。之后家人打开页面，先选「谁在用？」再输入各自的密码。

> 如果部署时设置了 `APP_PASSWORD`，这一步会先要求输入这个门槛密码（只在还没有任何成员时有效）。

<br clear="all" />

### 2. 记一件

<img src="screenshots/02-add.png" width="260" align="right" alt="记一件" />

首页点 **记一件**：

1. **拍张照 / 选张图**（选填，不拍也能记）
2. **这是什么**：写名字，比如「备用钥匙」
3. **放在哪**：选位置（房间 → 柜子 / 抽屉，也可以新建）；不想选就留空，之后点开物品再选
4. 需要的话展开 **更多信息**：品牌、型号、价格、标签、备注
5. 点 **记好了**

<br clear="all" />

### 3. 找东西

<img src="screenshots/03-search.png" width="260" align="right" alt="找东西" />

首页搜索框输入名字、品牌、型号、标签或位置名，结果直接显示在下面。

也可以不搜索：

- 点 **存放位置**：按房间 → 柜子 / 抽屉一层层点进去找
- 点 **标签**：按标签筛选

搜完点筛选条上的 × 就回到首页。

<br clear="all" />

### 4. 确认位置、拿出来用、用完放回

<img src="screenshots/04-detail.png" width="260" align="right" alt="物品详情" />

点开一件物品，首屏就能做这些事：

- **还在原处**：确认它没被挪走（会记录确认时间）
- **使用**：拿出去用了，物品会标记为「使用中」，首页出现提醒
- **存在别处**：直接选一个新位置
- 还没定位置时，会显示「选个位置放好」

<br clear="all" />

<img src="screenshots/12-home-in-use.png" width="260" align="right" alt="首页的使用中提醒" />

东西拿出来了，首页两个大入口下面会出现 **使用中 N** 清单，每行都有「放回」按钮：

- 点 **放回** → 选「放回原位」或「放到别处」
- 点物品名字 → 看详情

<br clear="all" />

### 5. 存放位置

<img src="screenshots/07-locations.png" width="260" align="right" alt="存放位置" />

位置只有两级：**房间 → 柜子 / 抽屉 / 箱子**。

- 左栏是房间，点一个房间，右栏展开它的柜子 / 抽屉和「整个房间」
- 右栏可以 **＋ 加柜子 / 抽屉**，左栏底部可以 **＋ 新房间**
- 点铅笔可以改名、写备注、换照片
- 点某个位置就筛出放在那里的全部物品

<br clear="all" />

### 6. 标签

<img src="screenshots/05-tags.png" width="260" align="right" alt="标签" />

录入物品时可以多选标签或当场新建。标签页能看到所有标签和件数，点标签就是筛选，点垃圾桶可以删标签（只解绑，不删物品）。

<br clear="all" />

### 7. 关系图

<img src="screenshots/08-graph.png" width="260" align="right" alt="关系图" />

在 **更多 → 关系图** 里，有两种视图可以切换：

- **物品关联**：物品和物品之间的关联（在物品详情页点「关联一件」建立）
- **存放位置**：每个房间、柜子里放了什么

可以拖动整理、放大缩小，点物品看详情，点房间 / 柜子筛选。

<br clear="all" />

### 8. 统计

<img src="screenshots/06-stats.png" width="260" align="right" alt="统计" />

「统计」页看总览：物品数、位置数、标签数、使用中、未定位置、有价格的物品总价、按房间分布、久未确认清单（默认 180 天）、最近动态（带操作人）。

<br clear="all" />

### 9. 家庭成员

<img src="screenshots/14-members.png" width="260" align="right" alt="家庭成员" />

管理员在 **更多 → 家庭成员** 里添加家人：设称呼、4–6 位数字密码、密码提示，并勾选权限：

- **可改物品信息**：编辑、删除、恢复物品，管标签和关联
- **可管理位置**：新建、修改、删除房间和柜子
- 所有成员都能查看、搜索、记一件、确认、使用、挪动和放回

右上角的头像可以切换成员或退出登录。

<br clear="all" />

### 10. 回收站、导出备份

<img src="screenshots/09-more.png" width="260" align="right" alt="更多" />

- **回收站**：删掉的物品先进这里，可以恢复；管理员可彻底删除（连照片一起删）
- **导出备份（ZIP）**（仅管理员）：一键下载 `app.db` 快照、全部表 JSON 和全部照片

<br clear="all" />

### 小建议

只记**容易忘的**：线材、工具、证件、备用钥匙、换季用品、说明书。天天随手放的东西不用记——不然录入本身就成了负担。

---

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `18765` | 服务监听端口 |
| `DATA_DIR` | `./data`（Docker 内为 `/data`） | 数据目录：`app.db` 与 `photos/` |
| `SEED_DEMO` | `0` | 设为 `1` 且数据库为空时，写入一套演示数据（建家后可见） |
| `APP_PASSWORD` | 空 | **首次建家门槛**：只在还没有任何成员时校验一次，建家后不再参与日常登录 |
| `RUN_AS` | 空 | 设为 `node` 时，容器以 root 启动后会把 `DATA_DIR` 属主交给该用户并降权运行（`Dockerfile` 默认设置；当前 compose 未设置，以 root 运行以兼容 NAS 挂载目录） |

---

## 数据、备份与升级

所有数据都在项目目录（或容器数据卷）的 `data/` 里：

```
data/
  app.db      # SQLite 数据库：位置 / 物品 / 标签 / 关联 / 事件 / 家庭成员 / 会话
  photos/     # 物品照片与位置照片
```

### 备份方法

1. **拷目录**：把整个 `data/` 拷到电脑 / 移动硬盘 / 网盘。恢复时拷回原位，重启容器即可。
2. **页面导出**（仅管理员）：**更多 → 导出备份（ZIP）**，包含数据库快照、各表 JSON 与全部照片。
   > ⚠️ ZIP 里的 `app.db` 含有成员密码哈希和登录会话，请只保存在自己信任的地方，不要随手发到群里。
3. **NAS 备份计划**：把 `data/` 加进 NAS 自带的备份 / 快照任务（如绿联的备份、同步、快照）。

### 升级

1. 拉取新代码（`git pull`）或覆盖新的源码文件
2. 在 Docker 项目里点「重新部署」
3. 数据不受影响：旧数据库启动时会自动加列 / 加表（幂等），原来的位置、物品、照片都会保留

---

## 常见问题 FAQ

**Q：部署时报错 `failed to solve: node:24-alpine … https://docker.nju.edu.cn/… 403 Forbidden`？**

A：这是 NAS 的 Docker 默认镜像加速源（`docker.nju.edu.cn`）返回 403 导致的。本仓库的 `docker-compose.yml` 已经改成直接拉取 `docker.1ms.run/library/node:24-alpine` 并运行 `node server.js`，**不再在 NAS 上 build**，按文档重新部署即可。如果那个源也不通，可以把 `image` 换成其他镜像源，例如 `docker.m.daocloud.io/library/node:24-alpine`。

**Q：网页打不开 / 一直转圈？**

A：依次检查：① 手机和 NAS 是否在同一个 WiFi / 局域网；② 地址里的 IP 是否是 NAS 当前的 IP（NAS 控制面板 → 网络设置 → 网络连接）；③ 端口是否为 `18765`；④ Docker 项目状态是否「运行中」；⑤ 路由器 / NAS 防火墙是否拦了这个端口。

**Q：`192.168.x.x:18765` 这个 IP 会变吗？**

A：端口 `18765` 不会变；IP 是路由器 DHCP 分配的，重启路由器或租期满后可能变化。建议在路由器后台按 NAS 的 MAC 做 DHCP 静态绑定（保留地址），这样就不会变。变了也不影响数据，重新看下 NAS 的 IP 即可。

**Q：在外面能用吗？**

A：默认只在家里局域网可用（不暴露公网，更安全）。在外面想查，推荐在 NAS 和手机上都安装 **Tailscale**（同一账号组网，之后访问 `http://NAS的Tailscale IP:18765`）。**不要**把 18765 端口直接映射到公网——这 4–6 位数字密码是给家里用的家庭门禁。

**Q：忘记密码怎么办？**

A：管理员可以在「更多 → 家庭成员」里给其他人重置密码。如果管理员自己忘了：在 NAS 上停掉容器，删除 `data/app.db` 后重新部署，会重新进入「创建你的家」（原数据会丢失——所以请定期导出备份）。

**Q：端口 18765 被占用了怎么办？**

A：把 compose 里的 `ports` 改成 `"18766:18765"`（冒号前是主机端口），重新部署后访问 `http://NAS的IP:18766`。

**Q：需要一直开着电脑或绿联云 App 吗？**

A：不用。容器跑在 NAS 上，并且配置了 `restart: unless-stopped`，NAS 开机自动启动。手机打开网页时也不需要打开绿联云 App。

**Q：怎么把「必忘」放到手机主屏幕？**

A：iPhone 用 Safari 打开 → 分享 → 添加到主屏幕；Android 用 Chrome 打开 → 菜单 → 安装应用 / 添加到主屏幕。点开就是全屏，和 App 一样。

**Q：照片存哪？会被压缩吗？**

A：照片存在 `data/photos/`。上传前浏览器会把照片压缩到最长边 1280px 的 JPEG，一张通常几十到一两百 KB，省空间、加载快。

**Q：可以几个人一起用吗？**

A：可以。一家人各自用自己的密码登录，任何成员都能看、搜、记一件、确认、使用、挪动、放回；修改物品和管理位置可以按成员单独授权。

**Q：数据库会很大吗？性能如何？**

A：SQLite 单文件，很轻；容器常驻内存约 12MB。关系图在物品超过 300 件时会自动降级以保证流畅。

**Q：怎么改回从 Dockerfile 构建？**

A：把 `docker-compose.yml` 里的 `image: docker.1ms.run/library/node:24-alpine` 一行换成 `build: .`，并删掉 `working_dir`、`command`、`- ./:/app` 那行卷挂载即可（`Dockerfile` 已在仓库里，会以 `node` 用户运行）。前提是你的 Docker 能正常拉取 `node:24-alpine`。

---

## 安全说明

- 本项目设计为**家庭局域网内使用**。请不要把 `18765` 端口直接映射到公网；需要外网访问请用 Tailscale 等组网工具。
- 成员密码是 4–6 位数字 + 提示语，定位是**家庭内的小门禁**，不是互联网账号系统。密码用 `scrypt` 加盐哈希存储；会话 token 数据库只存 sha256；cookie 为 `HttpOnly` + `SameSite=Lax`。
- 所有成员默认都能看、搜、记一件、使用、挪动、放回；只有「改物品信息 / 管理位置」做成权限；成员管理、导出备份、彻底删除仅管理员可用。
- 登录连续输错 5 次，当前成员 + IP 会被锁定 30 秒；停用成员或重置密码会让该成员的会话立刻失效。
- **无遥测、无广告、不联网**：不接任何外部 AI / 云服务，不加载 CDN 资源，图标全部内联。
- 管理员导出的备份 ZIP 含数据库快照（包含成员密码哈希和会话）与全部照片，请只保存在自己信任的地方。

---

## 技术细节（给开发者）

- **架构**：`server.js` 单文件 Node HTTP 服务（内置 `node:http` + `node:sqlite` + `node:crypto`）+ `public/` 原生 HTML / CSS / JS 前端（`app.js`、`graph.js`、`index.html`）。没有构建步骤，没有 npm 依赖，没有 CDN。
- **要求**：Node.js ≥ 22.5（使用内置 `node:sqlite`；Node 22 会有一条 ExperimentalWarning）。
- **数据库**：SQLite 单文件 `data/app.db`，启动时自动建表 / 迁移（`CREATE TABLE IF NOT EXISTS` 与幂等 `ALTER TABLE`）。
- **照片**：浏览器端 canvas 压缩（最长边 1280px，JPEG）→ data URL 上传 → 服务端落盘 `data/photos/`。
- **API**：完整接口与示例见 [docs/API.md](docs/API.md)。
- **目录结构**：

  ```
  server.js                # HTTP 服务 + SQLite 数据层 + API
  public/                  # 前端单页应用（index.html / app.js / graph.js / 图标）
  Dockerfile               # 可选：node:24-alpine 构建镜像
  docker-compose.yml       # 一键部署（默认直接运行 node:24-alpine 镜像）
  screenshots/             # 界面截图
  docs/API.md              # API 文档
  docs/LEDGER.md           # 开发台账（实现细节与验证记录）
  docs/REPORT.md           # 开发报告（设计取舍与评审记录）
  THIRD_PARTY_NOTICES.md   # 第三方素材许可（Lucide 图标 ISC）
  ```

- **环境变量**见上；**数据目录**默认 `./data`。
- 更多实现细节与设计取舍见 [docs/REPORT.md](docs/REPORT.md) 和 [docs/LEDGER.md](docs/LEDGER.md)。

---

## 参与贡献与许可

- 欢迎提 Issue 反馈 bug、提 PR 改进；不保证响应时间，请保持友善。
- 本项目采用 [MIT License](LICENSE)。
- 界面图标来自 [Lucide](https://lucide.dev/)（ISC License），详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

如果这个小工具帮到了你，给个 ⭐ 就是最大的鼓励。
