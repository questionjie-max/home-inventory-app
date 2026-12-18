# 更新日志 / Changelog

## v0.2.0 — 2026-12-18

首个开源版本（封版）。「必忘 · 你的生活小管家」。

### 功能

- 物品位置管理：拍照（选填）→ 起名 → 选位置；品牌 / 型号 / 价格 / 标签 / 备注
- 两级存放位置（房间 → 柜子 / 抽屉 / 箱子），Finder 式分栏浏览与位置选择器
- 找东西：名字、品牌、型号、标签、位置搜索；按位置 / 标签筛选
- 使用与放回闭环：还在原处 / 存在别处 / 使用 / 放回（原位或别处）；首页「使用中」提醒
- 家庭账号与权限：创建你的家、成员 4–6 位数字密码 + 提示、管理员分配编辑 / 位置权限、登录限流
- 标签、物品双向关联、关系图双视图（物品关联 / 存放位置）
- 统计：总览、总价、按房间分布、久未确认、最近动态
- 回收站（软删除 / 恢复 / 彻底删除）、管理员导出备份（ZIP）
- 演示数据（`SEED_DEMO=1`）

### 部署

- 单容器、零第三方依赖（Node 24 内置 SQLite），数据 = `app.db` + `photos/`
- `docker-compose.yml` 直接拉取 `docker.1ms.run/library/node:24-alpine` 运行 `node server.js`，避开 UGOS 默认源 403
- 绿联 NAS（UGOS Pro）实测部署步骤写入 README
- 保留 `Dockerfile`（`node:24-alpine`）供愿意自行构建的用户使用

### 文档与开源

- MIT License
- 中英文 README（安装、图文使用指南、FAQ、安全说明、技术细节）
- 界面截图 15 张（`screenshots/`）
- `docs/API.md`、`docs/REPORT.md`、`docs/LEDGER.md` 统一收进 `docs/`
- 品牌更名「必忘」，slogan「你的生活小管家」；设计系统 token 化、Lucide 图标统一

## v0.1.0 — 2026-12-14

- MVP：单容器 Node + SQLite、位置两级、记一件、搜索、详情、软删除回收站、ZIP 导出、`APP_PASSWORD` 门槛
