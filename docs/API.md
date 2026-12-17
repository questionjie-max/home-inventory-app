# 必忘 API 文档（v0.2）

除公开账号入口外，所有 `/api/*`（和 `/photos/*`）都要求登录 cookie（`home_inv_session`，HttpOnly、SameSite=Lax，一年有效）；未登录返回 `401`，还没有任何成员时返回 `401` + `setup_required: true`。写入类接口还受成员权限限制（`403`）。返回 JSON。

## 公开账号入口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/me` | `{setup_required, authed, home_name, user, app_password_gate}`——判断建家 / 登录 / 家名 |
| GET | `/api/auth/members` | 登录页成员列表：`{home_name, setup_required, members:[{id,name,hint}]}`（只含启用的成员） |
| POST | `/api/setup` | 仅在还没有成员时可调用：`{home_name,name,passcode,hint,legacy_password?}` 创建第一位管理员并登录 |
| POST | `/api/login` | `{user_id, passcode}` 登录；连错 5 次等 30 秒（`429`） |
| POST | `/api/logout` | 删除当前会话并清 cookie |

## 业务接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/items?q=&tag=&location_id=&status=&trash=1` | 搜索/筛选（location_id 含子位置；q 匹配名字/备注/品牌/型号/标签/位置；`status=taken_out` 列出使用中的物品） |
| GET | `/api/items/:id` | 详情：物品 + tags + links（我关联的）+ backlinks（关联我的），含 `taken_out_at` |
| POST | `/api/items` | 新建：`{name, location_id?, note?, brand?, model?, price?, tags?: [名字或 id], photo_data_url?}`；任何成员可建，带 tags 需「可改物品信息」 |
| PATCH | `/api/items/:id` | 修改（字段同上，`remove_photo: true` 可去照片；位置变化记 moved 事件）——需「可改物品信息」 |
| DELETE | `/api/items/:id` | 软删除进回收站（需「可改物品信息」）；`?permanent=1` 彻底删除（仅管理员，清照片/标签/关联/事件） |
| POST | `/api/items/:id/restore` | 从回收站恢复（需「可改物品信息」） |
| POST | `/api/items/:id/found` | `{action: "keep"\|"move"\|"take_out", location_id?}`：还在原处 / 换位置 / 拿出来用；任何成员可用 |
| POST | `/api/items/:id/return` | `{location_id?}` 放回去（不传则回原位，传则放到别处）；任何成员可用 |
| POST / DELETE | `/api/items/:id/tags` | 打标签 `{tag_id}` 或 `{name}` / 去标签 `?tag_id=`——需「可改物品信息」 |
| POST / DELETE | `/api/items/:id/links` | 关联 `{linked_item_id}` / 取消关联 `?linked_item_id=`——需「可改物品信息」 |
| GET / POST | `/api/locations` | 列表（含 photo_url、path、item_count）/ 新建 `{name, parent_id?, note?, photo_data_url?}`（新建需「可管理位置」） |
| PATCH / DELETE | `/api/locations/:id` | 改名/备注/照片 `{name?, note?, photo_data_url?, remove_photo?}` / 删除（有子位置或任何物品时拒绝，含回收站）——需「可管理位置」 |
| GET / POST | `/api/tags` | 标签列表（含 item_count）/ 新建 `{name}`（新建需「可改物品信息」） |
| DELETE | `/api/tags/:id` | 删除标签（只解绑，不删物品；需「可改物品信息」） |
| GET / POST | `/api/users` | 成员列表 / 新建 `{name, passcode, hint?, role?, can_edit_items?, can_manage_locations?}`——仅管理员 |
| PATCH | `/api/users/:id` | 改称呼/密码/提示/权限/启用状态——仅管理员；重置密码或停用会踢掉该成员已有会话 |
| GET | `/api/stats` | 总览 + by_room + by_tag |
| GET | `/api/stats/unused?days=180` | 久未确认清单（按 COALESCE(last_confirmed_at, created_at)） |
| GET | `/api/events?limit=20` | 最近动态（事件 + 物品名 + 新旧位置路径 + 操作人 `user_name`） |
| GET | `/api/graph?view=links` 或 `?view=storage` | 关系图。`view=links`：物品关联节点/边；`view=storage`：房间/柜子/物品 + 房间→柜子层级 + 存放边；不传 `view` 保留旧混合视图（含标签；物品 > 300 件默认降级，可加 `full=1` 显示全部） |
| GET | `/api/export` | 导出 ZIP（仅管理员；含数据库快照与密码哈希，注意保管） |
| GET | `/photos/:file` | 照片文件（需登录） |

## 示例

先登录拿 cookie：

```bash
curl -s -c /tmp/fnl.cookie 'http://localhost:18765/api/auth/members'
curl -s -b /tmp/fnl.cookie -X POST http://localhost:18765/api/login \
  -H 'Content-Type: application/json' -d '{"user_id":1,"passcode":"1234"}'
curl -s -b /tmp/fnl.cookie 'http://localhost:18765/api/items?q=华为'
curl -s -b /tmp/fnl.cookie 'http://localhost:18765/api/items/7'
curl -s -b /tmp/fnl.cookie -X POST http://localhost:18765/api/items -H 'Content-Type: application/json' \
  -d '{"name":"华为手机","brand":"华为","model":"Mate 60","price":5999,"tags":["手机"],"location_id":6}'
curl -s -b /tmp/fnl.cookie -X POST http://localhost:18765/api/items/7/found -H 'Content-Type: application/json' \
  -d '{"action":"take_out"}'
curl -s -b /tmp/fnl.cookie 'http://localhost:18765/api/items?status=taken_out'
curl -s -b /tmp/fnl.cookie -X POST http://localhost:18765/api/items/7/return \
  -H 'Content-Type: application/json' -d '{}'
curl -s -b /tmp/fnl.cookie 'http://localhost:18765/api/stats/unused?days=180'
```

事件类型：`created / moved / found / taken_out / returned / updated / deleted / restored`，每条记录带操作成员。
