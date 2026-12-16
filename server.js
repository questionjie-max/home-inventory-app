'use strict';
/*
 * 必忘 —— 你的生活小管家（极简家庭物品位置管理）
 * 单文件服务：Node 内置 http + node:sqlite，零第三方依赖。
 * 数据目录（DATA_DIR）：app.db（SQLite）+ photos/（照片）
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');

const reqContext = new AsyncLocalStorage();
const { DatabaseSync } = require('node:sqlite');

const PORT = parseInt(process.env.PORT || '18765', 10);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PHOTO_DIR = path.join(DATA_DIR, 'photos');
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const SEED_DEMO = process.env.SEED_DEMO === '1';
const PUBLIC_DIR = path.join(__dirname, 'public');

fs.mkdirSync(PHOTO_DIR, { recursive: true });

// Docker 里以 root 启动时，先把 /data 属主交给 node 用户再降权运行。
// 这样 UGOS 挂载的 ./data（通常 root 属主）也能写，且进程本体非 root。
if (typeof process.getuid === 'function' && process.getuid() === 0 && process.env.RUN_AS) {
  try {
    const { execFileSync } = require('node:child_process');
    execFileSync('chown', ['-R', process.env.RUN_AS, DATA_DIR]);
    process.setgid(process.env.RUN_AS);
    process.setuid(process.env.RUN_AS);
    console.log(`[boot] dropped privileges to ${process.env.RUN_AS}`);
  } catch (e) {
    console.warn('[boot] could not drop privileges, continuing as root:', e.message);
  }
}

const db = new DatabaseSync(path.join(DATA_DIR, 'app.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS locations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    parent_id INTEGER REFERENCES locations(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    location_id INTEGER REFERENCES locations(id),
    photo TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    deleted_at TEXT
  );
`);

// ---------- 迁移（幂等；兼容 v0.1 旧库，不丢数据） ----------
// 原则：只加列/加表，不改旧列名（v0.1 的 items.photo 继续用），重复启动不报错。
function hasColumn(table, column) {
  return db.prepare(
    "SELECT COUNT(*) AS c FROM pragma_table_info(?) WHERE name = ?"
  ).get(table, column).c > 0;
}
function ensureColumn(table, column, ddl) {
  if (!hasColumn(table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}

function migrate() {
  // v0.2 位置：照片、备注、软删除
  ensureColumn('locations', 'photo', 'TEXT');
  ensureColumn('locations', 'note', 'TEXT');
  ensureColumn('locations', 'deleted_at', 'TEXT');
  // v0.2 物品：扩展字段、状态、最后确认时间
  ensureColumn('items', 'brand', 'TEXT');
  ensureColumn('items', 'model', 'TEXT');
  ensureColumn('items', 'price', 'REAL');
  ensureColumn('items', 'status', "TEXT NOT NULL DEFAULT 'in_place'");
  ensureColumn('items', 'last_confirmed_at', 'TEXT');
  ensureColumn('items', 'taken_out_at', 'TEXT');
  // v0.2 新表（一次建好；embeddings 第三期才填充）
  db.exec(`
    CREATE TABLE IF NOT EXISTS tags (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS item_tags (
      item_id INTEGER NOT NULL REFERENCES items(id),
      tag_id  INTEGER NOT NULL REFERENCES tags(id),
      PRIMARY KEY (item_id, tag_id)
    );
    CREATE TABLE IF NOT EXISTS item_links (
      item_id        INTEGER NOT NULL REFERENCES items(id),
      linked_item_id INTEGER NOT NULL REFERENCES items(id),
      created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      PRIMARY KEY (item_id, linked_item_id),
      CHECK (item_id <> linked_item_id)
    );
    CREATE TABLE IF NOT EXISTS events (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id          INTEGER REFERENCES items(id),
      type             TEXT NOT NULL,
      from_location_id INTEGER,
      to_location_id   INTEGER,
      detail           TEXT,
      created_at       TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS embeddings (
      item_id    INTEGER PRIMARY KEY REFERENCES items(id),
      model      TEXT NOT NULL,
      vector     BLOB NOT NULL,
      text_hash  TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id                   INTEGER PRIMARY KEY AUTOINCREMENT,
      name                 TEXT NOT NULL UNIQUE,
      role                 TEXT NOT NULL DEFAULT 'member',
      passcode_hash        TEXT NOT NULL,
      passcode_salt        TEXT NOT NULL,
      hint                 TEXT NOT NULL DEFAULT '',
      can_edit_items       INTEGER NOT NULL DEFAULT 0,
      can_manage_locations INTEGER NOT NULL DEFAULT 0,
      active               INTEGER NOT NULL DEFAULT 1,
      created_at           TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at           TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      last_login_at        TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_events_item ON events(item_id);
    CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at);
    CREATE INDEX IF NOT EXISTS idx_item_tags_tag ON item_tags(tag_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  `);
  ensureColumn('events', 'user_id', 'INTEGER');
}
migrate();

// 事件日志：只追加不修改，是统计与 agent 提醒的事实来源
function logEvent(type, itemId, { from = null, to = null, detail = null } = {}) {
  const userId = reqContext.getStore()?.userId || null;
  db.prepare(
    `INSERT INTO events (item_id, type, from_location_id, to_location_id, detail, user_id)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(itemId, type, from, to, detail ? JSON.stringify(detail) : null, userId);
}

// ---------- 演示数据（仅 SEED_DEMO=1 且库为空时） ----------
function seedDemo() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM locations').get().c;
  if (count > 0) return;
  // 占位图用 Lucide 线条图标（ISC 许可见 THIRD_PARTY_NOTICES.md），不用 emoji
  const DEMO_ICON_PATHS = {
    'door-open': '<path d="M13 4h3a2 2 0 0 1 2 2v14"/><path d="M2 20h3"/><path d="M13 20h9"/><path d="M10 12v.01"/><path d="M13 4.562v16.157a1 1 0 0 1-1.242.97L5 20V5.562a2 2 0 0 1 1.515-1.94l4-1A2 2 0 0 1 13 4.561Z"/>',
    'sprout': '<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>',
    'book-open': '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
    'bed-double': '<path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8"/><path d="M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M12 4v6"/><path d="M2 18h20"/>',
    'sofa': '<path d="M20 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v3"/><path d="M2 16a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v1.5a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5V11a2 2 0 0 0-4 0z"/><path d="M4 18v2"/><path d="M20 18v2"/><path d="M12 4v9"/>',
    'key-round': '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
    'drill': '<path d="M10 18a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H5a3 3 0 0 1-3-3 1 1 0 0 1 1-1z"/><path d="M13 10H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1l-.81 3.242a1 1 0 0 1-.97.758H8"/><path d="M14 4h3a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-3"/><path d="M18 6h4"/><path d="m5 10-2 8"/><path d="m7 18 2-8"/>',
    'cable': '<path d="M17 21v-2a1 1 0 0 1-1-1v-1a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1"/><path d="M19 15V6.5a1 1 0 0 0-7 0v11a1 1 0 0 1-7 0V9"/><path d="M21 21v-2h-4"/><path d="M3 5h4V3"/><path d="M7 5a1 1 0 0 1 1 1v1a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a1 1 0 0 1 1-1V3"/>',
    'book-marked': '<path d="M10 2v8l3-3 3 3V2"/><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/>',
    'smartphone': '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
    'shirt': '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
  };
  const svgFile = (file, color, iconName) => {
    const inner = DEMO_ICON_PATHS[iconName] || '';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 640 640">` +
      `<rect width="640" height="640" fill="${color}"/>` +
      `<g transform="translate(200 200) scale(10)" color="#475569" fill="none" stroke="#475569" ` +
      `stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${inner}</g></svg>`;
    fs.writeFileSync(path.join(PHOTO_DIR, file), svg);
  };
  const insLoc = db.prepare('INSERT INTO locations (name, parent_id) VALUES (?, ?)');
  const loc = (name, parent = null) => Number(insLoc.run(name, parent).lastInsertRowid);
  const xuanguan = loc('玄关'); const xuanguanDrawer = loc('鞋柜抽屉', xuanguan);
  const yangtai = loc('阳台'); const yangtaiCabinet = loc('储物柜', yangtai);
  const shufang = loc('书房'); const deskDrawer = loc('书桌抽屉', shufang);
  const woshi = loc('卧室'); const wardrobeBox = loc('衣柜顶层箱', woshi);
  const keting = loc('客厅'); const tvCabinet = loc('电视柜', keting);

  // 位置照片（演示用 SVG 占位图）+ 备注
  const locPhotos = [
    [xuanguan, 'door-open', '#dbeafe', '进门左手边'],
    [yangtai, 'sprout', '#dcfce7', '洗衣机旁边'],
    [shufang, 'book-open', '#fef3c7', '靠窗那组柜子'],
    [woshi, 'bed-double', '#fce7f3', ''],
    [keting, 'sofa', '#ede9fe', ''],
  ];
  const updLoc = db.prepare('UPDATE locations SET photo = ?, note = ? WHERE id = ?');
  locPhotos.forEach(([id, iconName, color, note], i) => {
    const file = `demo-loc-${i + 1}.svg`;
    svgFile(file, color, iconName);
    updLoc.run(file, note, id);
  });

  // [名字, 位置, 图标, 颜色, 备注, 品牌, 型号, 价格, 标签, 几天前确认]
  const demoItems = [
    ['备用钥匙', xuanguanDrawer, 'key-round', '#fef3c7', '大门和车钥匙各一把', '', '', null, ['钥匙'], 2],
    ['电钻', yangtaiCabinet, 'drill', '#dbeafe', '电池和钻头在同一个盒子里', '博世', 'GSB 120', 399, ['工具'], 200],
    ['充电线一盒', deskDrawer, 'cable', '#dcfce7', 'Type-C 和 Lightning 都有', '', '', null, ['数码', '线材'], 10],
    ['护照', wardrobeBox, 'book-marked', '#ede9fe', '全家三本放一起', '', '', null, ['证件'], 30],
    ['换季被子', wardrobeBox, 'bed-double', '#fce7f3', '', '', '', null, ['冬衣', '床品'], 300],
    ['说明书文件夹', tvCabinet, 'book-open', '#ffedd5', '家电说明书都在这', '', '', null, ['说明书'], 5],
    ['华为手机', deskDrawer, 'smartphone', '#e0f2fe', '主手机，保修到明年', '华为', 'Mate 60', 5999, ['手机', '数码'], 1],
    ['羽绒服', wardrobeBox, 'shirt', '#ffe4e6', '去年冬天买的', '波司登', 'B8014', 899, ['冬衣'], 320],
  ];
  const insItem = db.prepare(
    `INSERT INTO items (name, note, location_id, photo, brand, model, price, last_confirmed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now','localtime', ?))`
  );
  const ids = {};
  demoItems.forEach(([name, locId, iconName, color, note, brand, model, price, tags, daysAgo], i) => {
    const file = `demo-${i + 1}.svg`;
    svgFile(file, color, iconName);
    const info = insItem.run(
      name, note, locId, file, brand || null, model || null, price,
      `-${daysAgo} days`
    );
    const id = Number(info.lastInsertRowid);
    ids[name] = id;
    setItemTags(id, tags);
    logEvent('created', id, { to: locId });
  });
  // 双向关联演示
  const link = db.prepare('INSERT OR IGNORE INTO item_links (item_id, linked_item_id) VALUES (?, ?)');
  link.run(ids['华为手机'], ids['充电线一盒']);
  link.run(ids['护照'], ids['备用钥匙']);
  console.log('[seed] demo data inserted');
}
if (SEED_DEMO) seedDemo();

// ---------- 工具 ----------
function locationPath(id) {
  if (!id) return '未定位置';
  const parts = [];
  let cur = db.prepare('SELECT id, name, parent_id FROM locations WHERE id = ?').get(id);
  while (cur) {
    parts.unshift(cur.name);
    cur = cur.parent_id
      ? db.prepare('SELECT id, name, parent_id FROM locations WHERE id = ?').get(cur.parent_id)
      : null;
  }
  return parts.join(' › ');
}

function itemView(row) {
  return {
    id: row.id,
    name: row.name,
    note: row.note,
    location_id: row.location_id,
    location_path: locationPath(row.location_id),
    photo_url: row.photo ? `/photos/${row.photo}` : null,
    brand: row.brand || null,
    model: row.model || null,
    price: row.price === null || row.price === undefined ? null : row.price,
    status: row.status || 'in_place',
    last_confirmed_at: row.last_confirmed_at || null,
    taken_out_at: row.taken_out_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at,
  };
}

// 某个位置及其直属子位置（两级封顶，所以一层就够）
function locationAndChildren(id) {
  const n = Number(id);
  return [n, ...db.prepare('SELECT id FROM locations WHERE parent_id = ?').all(n).map((r) => r.id)];
}

function activeLocations() {
  return db.prepare('SELECT * FROM locations WHERE deleted_at IS NULL ORDER BY parent_id IS NOT NULL, id').all();
}

// 详情页用的完整视图：物品 + 标签 + 关联（我关联的）+ 被关联（关联我的）
function detailView(row) {
  const brief = (r) => ({
    id: r.id,
    name: r.name,
    photo_url: r.photo ? `/photos/${r.photo}` : null,
    location_path: locationPath(r.location_id),
    status: r.status || 'in_place',
    deleted_at: r.deleted_at || null,
  });
  const links = db.prepare(
    `SELECT i.* FROM item_links l JOIN items i ON i.id = l.linked_item_id
     WHERE l.item_id = ? AND i.deleted_at IS NULL ORDER BY i.name`
  ).all(row.id).map(brief);
  const backlinks = db.prepare(
    `SELECT i.* FROM item_links l JOIN items i ON i.id = l.item_id
     WHERE l.linked_item_id = ? AND i.deleted_at IS NULL ORDER BY i.name`
  ).all(row.id).map(brief);
  return {
    ...itemView(row),
    tags: tagsForItems([row.id])[row.id] || [],
    links,
    backlinks,
  };
}

function cleanText(v) {
  const s = String(v ?? '').trim();
  return s || null;
}

// 批量取物品标签，避免列表页 N+1 查询
function tagsForItems(ids) {
  const map = {};
  const uniq = [...new Set(ids.map(Number).filter(Boolean))];
  if (!uniq.length) return map;
  const rows = db.prepare(
    `SELECT it.item_id, t.id, t.name FROM item_tags it JOIN tags t ON t.id = it.tag_id
     WHERE it.item_id IN (${uniq.map(() => '?').join(',')}) ORDER BY t.name`
  ).all(...uniq);
  for (const r of rows) (map[r.item_id] ||= []).push({ id: r.id, name: r.name });
  return map;
}

function normalizeTagName(v) {
  return String(v ?? '').trim().slice(0, 30);
}

// 按名字找标签，没有就建；返回 id
function ensureTag(name) {
  const n = normalizeTagName(name);
  if (!n) return null;
  const existing = db.prepare('SELECT id FROM tags WHERE name = ?').get(n);
  if (existing) return existing.id;
  return Number(db.prepare('INSERT INTO tags (name) VALUES (?)').run(n).lastInsertRowid);
}

// tags 可以是标签 id、标签名或 {id,name} 的数组；整体替换
function resolveTagId(t) {
  if (t && typeof t === 'object') {
    if (t.id) {
      const row = db.prepare('SELECT id FROM tags WHERE id = ?').get(Number(t.id));
      if (row) return row.id;
    }
    return ensureTag(t.name);
  }
  const s = String(t ?? '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const row = db.prepare('SELECT id FROM tags WHERE id = ?').get(Number(s));
    return row ? row.id : null;
  }
  return ensureTag(s);
}

function setItemTags(itemId, tags) {
  db.prepare('DELETE FROM item_tags WHERE item_id = ?').run(itemId);
  if (!Array.isArray(tags)) return;
  const ids = new Set(tags.map(resolveTagId).filter(Boolean));
  const ins = db.prepare('INSERT OR IGNORE INTO item_tags (item_id, tag_id) VALUES (?, ?)');
  for (const id of ids) ins.run(itemId, id);
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function readBody(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}

// 照片以 data URL 上传（前端已压缩），落盘为文件
function savePhoto(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(dataUrl || '');
  if (!m) throw new Error('照片格式不对');
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 3 * 1024 * 1024) throw new Error('照片太大');
  const file = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(PHOTO_DIR, file), buf);
  return file;
}

// ---------- 家庭账号：成员 + 4-6 位数字密码 + 会话 ----------
// APP_PASSWORD 现在只作为首次建库前的一道门槛（防止局域网里别人抢先创建），
// 建好家之后由家庭成员和各自密码接管。
const SESSION_COOKIE = 'home_inv_session';
const SESSION_TTL_MS = 365 * 24 * 3600 * 1000;
const PASSCODE_RE = /^\d{4,6}$/;
const loginFails = new Map();

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}
function hashPasscode(passcode, salt) {
  return crypto.scryptSync(String(passcode), salt, 32).toString('hex');
}
function makePasscode(passcode) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: hashPasscode(passcode, salt) };
}
function checkPasscode(passcode, salt, hash) {
  try {
    const a = Buffer.from(hashPasscode(passcode, salt), 'hex');
    const b = Buffer.from(hash || '', 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
function sessionTokenFromReq(req) {
  return parseCookies(req)[SESSION_COOKIE] || null;
}
function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie',
    `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}; SameSite=Lax`);
}
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax`);
}
function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + SESSION_TTL_MS;
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(sha256(token), userId, expires);
  setSessionCookie(res, token);
  return token;
}
function userFromReq(req) {
  const token = sessionTokenFromReq(req);
  if (!token) return null;
  const hash = sha256(token);
  const row = db.prepare(
    `SELECT u.*, s.expires_at AS session_expires_at, s.token_hash AS session_token_hash
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`
  ).get(hash);
  if (!row) return null;
  if (!row.active || row.session_expires_at <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
    return null;
  }
  return row;
}
function dropSessionsForUser(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}
function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}
function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}
function publicUser(u) {
  const isAdmin = u.role === 'admin';
  return {
    id: u.id,
    name: u.name,
    role: u.role,
    is_admin: isAdmin,
    can_edit_items: !!(isAdmin || u.can_edit_items),
    can_manage_locations: !!(isAdmin || u.can_manage_locations),
  };
}
function adminUserView(u) {
  return {
    ...publicUser(u),
    hint: u.hint || '',
    active: !!u.active,
    created_at: u.created_at,
    last_login_at: u.last_login_at || null,
  };
}
function requireAdmin(req, res) {
  if (req.user && req.user.role === 'admin') return true;
  sendJson(res, 403, { error: '只有管理员可以做这件事' });
  return false;
}
function canEditItems(user) {
  return !!user && (user.role === 'admin' || !!user.can_edit_items);
}
function canManageLocations(user) {
  return !!user && (user.role === 'admin' || !!user.can_manage_locations);
}
function requireEditItems(req, res) {
  if (canEditItems(req.user)) return true;
  sendJson(res, 403, { error: '当前成员没有编辑物品的权限' });
  return false;
}
function requireManageLocations(req, res) {
  if (canManageLocations(req.user)) return true;
  sendJson(res, 403, { error: '当前成员没有管理位置的权限' });
  return false;
}

// ---------- ZIP 打包（store 模式，零依赖） ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function makeZip(entries) {
  // entries: [{name, data:Buffer}]
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 文件名
    local.writeUInt16LE(0, 8); // store
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, e.data);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(e.data.length, 20);
    cen.writeUInt32LE(e.data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += local.length + nameBuf.length + e.data.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, end]);
}

function exportZip() {
  const locations = db.prepare('SELECT * FROM locations ORDER BY id').all();
  const items = db.prepare('SELECT * FROM items ORDER BY id').all()
    .map((r) => ({ ...r, location_path: locationPath(r.location_id) }));
  const tags = db.prepare('SELECT * FROM tags ORDER BY id').all();
  const itemTags = db.prepare('SELECT * FROM item_tags ORDER BY item_id, tag_id').all();
  const itemLinks = db.prepare('SELECT * FROM item_links ORDER BY item_id, linked_item_id').all();
  const events = db.prepare('SELECT * FROM events ORDER BY id').all();
  const meta = {
    app: '必忘',
    version: '0.2.0',
    exported_at: new Date().toISOString(),
    counts: {
      locations: locations.length,
      items: items.length,
      tags: tags.length,
      item_tags: itemTags.length,
      item_links: itemLinks.length,
      events: events.length,
    },
  };
  const json = (name, value) => ({ name, data: Buffer.from(JSON.stringify(value, null, 2)) });
  const entries = [
    json('metadata.json', meta),
    json('locations.json', locations),
    json('items.json', items),
    json('tags.json', tags),
    json('item_tags.json', itemTags),
    json('item_links.json', itemLinks),
    json('events.json', events),
  ];
  // 数据库快照（VACUUM INTO 保证一致性）
  const tmpDb = path.join(DATA_DIR, `.export-${Date.now()}.db`);
  db.exec(`VACUUM INTO '${tmpDb.replace(/'/g, "''")}'`);
  entries.push({ name: 'app.db', data: fs.readFileSync(tmpDb) });
  fs.unlinkSync(tmpDb);
  for (const f of fs.readdirSync(PHOTO_DIR)) {
    entries.push({ name: `photos/${f}`, data: fs.readFileSync(path.join(PHOTO_DIR, f)) });
  }
  return makeZip(entries);
}

// ---------- 路由 ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const server = http.createServer((req, res) => reqContext.run({ userId: null }, async () => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    const userCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
    const homeName = getSetting('home_name') || '我的家';

    // ---- 公开的账号入口 ----
    if (pathname === '/api/me' && req.method === 'GET') {
      const user = userCount ? userFromReq(req) : null;
      return sendJson(res, 200, {
        setup_required: userCount === 0,
        authed: !!user,
        auth_required: true,
        app_password_gate: userCount === 0 && !!APP_PASSWORD,
        home_name: homeName,
        user: user ? publicUser(user) : null,
      });
    }
    if (pathname === '/api/auth/members' && req.method === 'GET') {
      const members = db.prepare('SELECT * FROM users WHERE active = 1 ORDER BY id').all()
        .map((u) => ({ id: u.id, name: u.name, hint: u.hint || '' }));
      return sendJson(res, 200, { home_name: homeName, members, setup_required: userCount === 0 });
    }
    if (pathname === '/api/setup' && req.method === 'POST') {
      if (userCount > 0) return sendJson(res, 409, { error: '这个家已经创建好了' });
      const body = await readJson(req);
      if (APP_PASSWORD && String(body.legacy_password || '') !== APP_PASSWORD) {
        return sendJson(res, 403, { error: '原家庭密码不对' });
      }
      const home = String(body.home_name || '').trim().slice(0, 30) || '我的家';
      const name = String(body.name || '').trim().slice(0, 20);
      const passcode = String(body.passcode || '');
      const hint = String(body.hint || '').trim().slice(0, 40);
      if (!name) return sendJson(res, 400, { error: '写下管理员怎么称呼' });
      if (!PASSCODE_RE.test(passcode)) return sendJson(res, 400, { error: '密码请用 4-6 位数字' });
      const { salt, hash } = makePasscode(passcode);
      const info = db.prepare(
        `INSERT INTO users (name, role, passcode_hash, passcode_salt, hint, can_edit_items, can_manage_locations, active)
         VALUES (?, 'admin', ?, ?, ?, 1, 1, 1)`
      ).run(name, hash, salt, hint);
      const id = Number(info.lastInsertRowid);
      setSetting('home_name', home);
      createSession(res, id);
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      return sendJson(res, 201, { ok: true, home_name: home, user: publicUser(row) });
    }
    if (pathname === '/api/login' && req.method === 'POST') {
      if (userCount === 0) return sendJson(res, 409, { error: '请先创建你的家', setup_required: true });
      const body = await readJson(req);
      const userId = Number(body.user_id || 0);
      const passcode = String(body.passcode || '');
      const user = db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(userId);
      const key = `${userId}:${req.socket.remoteAddress || ''}`;
      const nowMs = Date.now();
      const fail = loginFails.get(key);
      if (fail && fail.until > nowMs) {
        return sendJson(res, 429, { error: `试错太多次了，${Math.ceil((fail.until - nowMs) / 1000)} 秒后再试` });
      }
      if (!user || !checkPasscode(passcode, user.passcode_salt, user.passcode_hash)) {
        const cur = fail && fail.until && fail.until <= nowMs ? { count: 0, until: 0 } : (fail || { count: 0, until: 0 });
        cur.count += 1;
        if (cur.count >= 5) { cur.count = 0; cur.until = nowMs + 30000; }
        loginFails.set(key, cur);
        return sendJson(res, 401, { error: '密码不对，再试试' });
      }
      loginFails.delete(key);
      db.prepare("UPDATE users SET last_login_at = datetime('now','localtime') WHERE id = ?").run(user.id);
      createSession(res, user.id);
      return sendJson(res, 200, { ok: true, home_name: homeName, user: publicUser(user) });
    }
    if (pathname === '/api/logout' && req.method === 'POST') {
      const token = sessionTokenFromReq(req);
      if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
      clearSessionCookie(res);
      return sendJson(res, 200, { ok: true });
    }

    // ---- 其余 API 和照片都要先登录 ----
    if (pathname.startsWith('/api/') || pathname.startsWith('/photos/')) {
      if (userCount === 0) return sendJson(res, 401, { error: '请先创建你的家', setup_required: true });
      const user = userFromReq(req);
      if (!user) return sendJson(res, 401, { error: '请先选择成员并输入密码' });
      req.user = user;
      const ctx = reqContext.getStore();
      if (ctx) ctx.userId = user.id;
    }

    // ---- 家庭成员管理（仅管理员） ----
    if (pathname === '/api/users' && req.method === 'GET') {
      if (!requireAdmin(req, res)) return;
      const users = db.prepare('SELECT * FROM users ORDER BY id').all().map(adminUserView);
      return sendJson(res, 200, { users });
    }
    if (pathname === '/api/users' && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const body = await readJson(req);
      const name = String(body.name || '').trim().slice(0, 20);
      const passcode = String(body.passcode || '');
      const hint = String(body.hint || '').trim().slice(0, 40);
      const role = body.role === 'admin' ? 'admin' : 'member';
      if (!name) return sendJson(res, 400, { error: '写下成员怎么称呼' });
      if (!PASSCODE_RE.test(passcode)) return sendJson(res, 400, { error: '密码请用 4-6 位数字' });
      const dup = db.prepare('SELECT id FROM users WHERE name = ?').get(name);
      if (dup) return sendJson(res, 409, { error: '已经有同名成员了' });
      const { salt, hash } = makePasscode(passcode);
      const info = db.prepare(
        `INSERT INTO users (name, role, passcode_hash, passcode_salt, hint, can_edit_items, can_manage_locations, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        name, role, hash, salt, hint,
        role === 'admin' || body.can_edit_items ? 1 : 0,
        role === 'admin' || body.can_manage_locations ? 1 : 0
      );
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(info.lastInsertRowid));
      return sendJson(res, 201, adminUserView(row));
    }
    const userMatch = /^\/api\/users\/(\d+)$/.exec(pathname);
    if (userMatch && req.method === 'PATCH') {
      if (!requireAdmin(req, res)) return;
      const target = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(userMatch[1]));
      if (!target) return sendJson(res, 404, { error: '没找到这位成员' });
      const body = await readJson(req);
      const name = body.name !== undefined ? String(body.name).trim().slice(0, 20) : target.name;
      if (!name) return sendJson(res, 400, { error: '名字不能为空' });
      const role = body.role !== undefined ? (body.role === 'admin' ? 'admin' : 'member') : target.role;
      const active = body.active !== undefined ? (body.active ? 1 : 0) : target.active;
      if (role !== 'admin' || !active) {
        const others = db.prepare(
          "SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1 AND id <> ?"
        ).get(target.id).c;
        if (others === 0) return sendJson(res, 400, { error: '至少要保留一位启用的管理员' });
      }
      const dup = db.prepare('SELECT id FROM users WHERE name = ? AND id <> ?').get(name, target.id);
      if (dup) return sendJson(res, 409, { error: '已经有同名成员了' });
      const hint = body.hint !== undefined ? String(body.hint).trim().slice(0, 40) : target.hint;
      const passcode = body.passcode ? String(body.passcode) : '';
      if (passcode && !PASSCODE_RE.test(passcode)) {
        return sendJson(res, 400, { error: '密码请用 4-6 位数字' });
      }
      let salt = target.passcode_salt;
      let hash = target.passcode_hash;
      if (passcode) { const made = makePasscode(passcode); salt = made.salt; hash = made.hash; }
      const canEdit = role === 'admin' ? 1 : (body.can_edit_items !== undefined ? (body.can_edit_items ? 1 : 0) : target.can_edit_items);
      const canManage = role === 'admin' ? 1 : (body.can_manage_locations !== undefined ? (body.can_manage_locations ? 1 : 0) : target.can_manage_locations);
      db.prepare(
        `UPDATE users SET name = ?, role = ?, hint = ?, can_edit_items = ?, can_manage_locations = ?,
         active = ?, passcode_hash = ?, passcode_salt = ?,
         updated_at = datetime('now','localtime') WHERE id = ?`
      ).run(name, role, hint, canEdit, canManage, active, hash, salt, target.id);
      if (passcode || !active) dropSessionsForUser(target.id);
      if (target.id === req.user.id && active && passcode) {
        createSession(res, target.id);
      } else if (target.id === req.user.id && !active) {
        clearSessionCookie(res);
      }
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id);
      return sendJson(res, 200, adminUserView(row));
    }

    // ---- API ----
    if (pathname === '/api/locations' && req.method === 'GET') {
      const rows = activeLocations();
      const counts = {};
      for (const r of db.prepare(
        'SELECT location_id, COUNT(*) AS c FROM items WHERE deleted_at IS NULL GROUP BY location_id'
      ).all()) counts[r.location_id] = r.c;
      return sendJson(res, 200, rows.map((r) => ({
        ...r,
        path: locationPath(r.id),
        photo_url: r.photo ? `/photos/${r.photo}` : null,
        // 房间的件数含其下柜子/抽屉/箱子的物品
        item_count: locationAndChildren(r.id).reduce((sum, lid) => sum + (counts[lid] || 0), 0),
      })));
    }

    if (pathname === '/api/locations' && req.method === 'POST') {
      if (!requireManageLocations(req, res)) return;
      const body = await readJson(req);
      const name = body.name;
      if (!name || !String(name).trim()) return sendJson(res, 400, { error: '位置名字不能为空' });
      let parentId = body.parent_id || null;
      if (parentId) {
        const parent = db.prepare('SELECT * FROM locations WHERE id = ? AND deleted_at IS NULL').get(parentId);
        if (!parent) return sendJson(res, 400, { error: '上级位置不存在' });
        if (parent.parent_id) return sendJson(res, 400, { error: '位置最多两级' });
      }
      const dup = db.prepare(
        'SELECT id FROM locations WHERE name = ? AND parent_id IS ? AND deleted_at IS NULL'
      ).get(String(name).trim(), parentId);
      if (dup) return sendJson(res, 200, { id: dup.id, path: locationPath(dup.id), existed: true });
      const photo = body.photo_data_url ? savePhoto(body.photo_data_url) : null;
      const info = db.prepare('INSERT INTO locations (name, parent_id, note, photo) VALUES (?, ?, ?, ?)')
        .run(String(name).trim(), parentId, String(body.note || '').trim(), photo);
      const id = Number(info.lastInsertRowid);
      return sendJson(res, 201, { id, path: locationPath(id) });
    }

    const locMatch = /^\/api\/locations\/(\d+)$/.exec(pathname);
    if (locMatch && req.method === 'PATCH') {
      if (!requireManageLocations(req, res)) return;
      const id = Number(locMatch[1]);
      const row = db.prepare('SELECT * FROM locations WHERE id = ? AND deleted_at IS NULL').get(id);
      if (!row) return sendJson(res, 404, { error: '位置不存在' });
      const body = await readJson(req);
      const name = body.name !== undefined ? String(body.name).trim() : row.name;
      if (!name) return sendJson(res, 400, { error: '位置名字不能为空' });
      const note = body.note !== undefined ? String(body.note).trim() : row.note;
      let photo = row.photo;
      if (body.remove_photo) photo = null;
      if (body.photo_data_url) photo = savePhoto(body.photo_data_url);
      const dup = db.prepare(
        'SELECT id FROM locations WHERE name = ? AND parent_id IS ? AND deleted_at IS NULL AND id <> ?'
      ).get(name, row.parent_id, id);
      if (dup) return sendJson(res, 400, { error: '同一层已经有同名位置了' });
      db.prepare('UPDATE locations SET name = ?, note = ?, photo = ? WHERE id = ?').run(name, note, photo, id);
      if (row.photo && row.photo !== photo) {
        fs.rmSync(path.join(PHOTO_DIR, row.photo), { force: true });
      }
      return sendJson(res, 200, {
        id, name, note, photo_url: photo ? `/photos/${photo}` : null, path: locationPath(id),
      });
    }

    if (locMatch && req.method === 'DELETE') {
      if (!requireManageLocations(req, res)) return;
      const id = Number(locMatch[1]);
      const row = db.prepare('SELECT * FROM locations WHERE id = ? AND deleted_at IS NULL').get(id);
      if (!row) return sendJson(res, 404, { error: '位置不存在' });
      const child = db.prepare(
        'SELECT COUNT(*) AS c FROM locations WHERE parent_id = ? AND deleted_at IS NULL'
      ).get(id).c;
      // 回收站里的物品也算：否则恢复后会指向一个不存在的位置
      const itemCount = db.prepare('SELECT COUNT(*) AS c FROM items WHERE location_id = ?').get(id).c;
      if (child > 0 || itemCount > 0) {
        return sendJson(res, 400, { error: '这个位置下面还有东西，先挪走再删' });
      }
      db.prepare("UPDATE locations SET deleted_at = datetime('now','localtime') WHERE id = ?").run(id);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/items' && req.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim();
      const locationId = url.searchParams.get('location_id');
      const tagId = url.searchParams.get('tag');
      const status = url.searchParams.get('status');
      const trash = url.searchParams.get('trash') === '1';
      let rows = db.prepare(
        `SELECT * FROM items WHERE deleted_at IS ${trash ? 'NOT NULL' : 'NULL'}
         ORDER BY updated_at DESC, id DESC`
      ).all();
      if (locationId) {
        const ids = locationAndChildren(locationId).map(String);
        rows = rows.filter((r) => ids.includes(String(r.location_id)));
      }
      if (tagId) {
        const tagged = new Set(db.prepare('SELECT item_id FROM item_tags WHERE tag_id = ?')
          .all(Number(tagId)).map((r) => r.item_id));
        rows = rows.filter((r) => tagged.has(r.id));
      }
      if (status) rows = rows.filter((r) => (r.status || 'in_place') === status);
      if (status === 'taken_out') {
        rows.sort((a, b) => String(b.taken_out_at || b.updated_at || '').localeCompare(String(a.taken_out_at || a.updated_at || '')));
      }
      if (q) {
        const kw = q.toLowerCase();
        const tagMap = tagsForItems(rows.map((r) => r.id));
        rows = rows.filter((r) =>
          r.name.toLowerCase().includes(kw) ||
          (r.note || '').toLowerCase().includes(kw) ||
          (r.brand || '').toLowerCase().includes(kw) ||
          (r.model || '').toLowerCase().includes(kw) ||
          (tagMap[r.id] || []).some((t) => t.name.toLowerCase().includes(kw)) ||
          locationPath(r.location_id).toLowerCase().includes(kw));
      }
      return sendJson(res, 200, rows.map((r) => ({ ...itemView(r), tags: tagsForItems([r.id])[r.id] || [] })));
    }

    if (pathname === '/api/items' && req.method === 'POST') {
      const body = await readJson(req);
      if (Array.isArray(body.tags) && body.tags.length && !canEditItems(req.user)) {
        return sendJson(res, 403, { error: '当前成员没有编辑物品的权限' });
      }
      if (!body.name || !String(body.name).trim()) {
        return sendJson(res, 400, { error: '给它起个名字吧' });
      }
      const photo = body.photo_data_url ? savePhoto(body.photo_data_url) : null;
      const price = body.price === undefined || body.price === null || body.price === ''
        ? null : Number(body.price);
      if (price !== null && !Number.isFinite(price)) return sendJson(res, 400, { error: '价格得是数字' });
      const info = db.prepare(
        `INSERT INTO items (name, note, location_id, photo, brand, model, price, last_confirmed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))`
      ).run(
        String(body.name).trim(), String(body.note || '').trim(), body.location_id || null, photo,
        cleanText(body.brand), cleanText(body.model), price
      );
      const id = Number(info.lastInsertRowid);
      if (Array.isArray(body.tags)) setItemTags(id, body.tags);
      logEvent('created', id, { to: body.location_id || null });
      const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
      return sendJson(res, 201, { ...itemView(row), tags: tagsForItems([id])[id] || [] });
    }

    // ---- 标签 ----
    if (pathname === '/api/tags' && req.method === 'GET') {
      const rows = db.prepare(
        `SELECT t.id, t.name, t.created_at, COUNT(i.id) AS item_count
         FROM tags t
         LEFT JOIN item_tags it ON it.tag_id = t.id
         LEFT JOIN items i ON i.id = it.item_id AND i.deleted_at IS NULL
         GROUP BY t.id ORDER BY item_count DESC, t.name`
      ).all();
      return sendJson(res, 200, rows);
    }

    if (pathname === '/api/tags' && req.method === 'POST') {
      if (!requireEditItems(req, res)) return;
      const body = await readJson(req);
      const name = normalizeTagName(body.name);
      if (!name) return sendJson(res, 400, { error: '标签名不能为空' });
      const existing = db.prepare('SELECT * FROM tags WHERE name = ?').get(name);
      if (existing) return sendJson(res, 200, { ...existing, existed: true });
      const info = db.prepare('INSERT INTO tags (name) VALUES (?)').run(name);
      return sendJson(res, 201, db.prepare('SELECT * FROM tags WHERE id = ?').get(Number(info.lastInsertRowid)));
    }

    const tagMatch = /^\/api\/tags\/(\d+)$/.exec(pathname);
    if (tagMatch && req.method === 'DELETE') {
      if (!requireEditItems(req, res)) return;
      const id = Number(tagMatch[1]);
      db.prepare('DELETE FROM item_tags WHERE tag_id = ?').run(id);
      db.prepare('DELETE FROM tags WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }

    const itemTagsMatch = /^\/api\/items\/(\d+)\/tags$/.exec(pathname);
    if (itemTagsMatch) {
      if (req.method === 'POST' || req.method === 'DELETE') {
        if (!requireEditItems(req, res)) return;
      }
      const id = Number(itemTagsMatch[1]);
      const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
      if (!row) return sendJson(res, 404, { error: '没找到这件东西' });
      if (req.method === 'POST') {
        const body = await readJson(req);
        const tagId = body.tag_id ? resolveTagId(Number(body.tag_id)) : ensureTag(body.name);
        if (!tagId) return sendJson(res, 400, { error: '标签名不能为空' });
        db.prepare('INSERT OR IGNORE INTO item_tags (item_id, tag_id) VALUES (?, ?)').run(id, tagId);
        if (!row.deleted_at) logEvent('updated', id, { detail: { fields: ['tags'] } });
        return sendJson(res, 200, { ok: true, tags: tagsForItems([id])[id] || [] });
      }
      if (req.method === 'DELETE') {
        const tagId = Number(url.searchParams.get('tag_id') || 0);
        db.prepare('DELETE FROM item_tags WHERE item_id = ? AND tag_id = ?').run(id, tagId);
        if (!row.deleted_at) logEvent('updated', id, { detail: { fields: ['tags'] } });
        return sendJson(res, 200, { ok: true, tags: tagsForItems([id])[id] || [] });
      }
    }

    // ---------- 找到了 / 放回去 ----------
    const itemActionMatch = /^\/api\/items\/(\d+)\/(found|return)$/.exec(pathname);
    if (itemActionMatch && req.method === 'POST') {
      const id = Number(itemActionMatch[1]);
      const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
      if (!row || row.deleted_at) return sendJson(res, 404, { error: '没找到这件东西' });
      const body = await readJson(req);
      const now = "datetime('now','localtime')";
      const requireLocation = (locId) => {
        if (!locId) return null;
        return db.prepare('SELECT id FROM locations WHERE id = ? AND deleted_at IS NULL').get(Number(locId));
      };

      if (itemActionMatch[2] === 'found') {
        const action = body.action || 'keep';
        if (action === 'keep') {
          db.prepare(`UPDATE items SET status = 'in_place', last_confirmed_at = ${now},
            taken_out_at = NULL, updated_at = ${now} WHERE id = ?`).run(id);
          logEvent('found', id, { to: row.location_id, detail: { action: 'keep' } });
        } else if (action === 'move') {
          if (!body.location_id) return sendJson(res, 400, { error: '选一个新位置' });
          const loc = requireLocation(body.location_id);
          if (!loc) return sendJson(res, 400, { error: '新位置不存在' });
          db.prepare(`UPDATE items SET status = 'in_place', location_id = ?, last_confirmed_at = ${now},
            taken_out_at = NULL, updated_at = ${now} WHERE id = ?`).run(loc.id, id);
          logEvent('moved', id, { from: row.location_id, to: loc.id, detail: { source: 'found' } });
        } else if (action === 'take_out') {
          db.prepare(`UPDATE items SET status = 'taken_out', taken_out_at = ${now}, updated_at = ${now} WHERE id = ?`).run(id);
          logEvent('taken_out', id, { from: row.location_id });
        } else {
          return sendJson(res, 400, { error: '不认识的操作' });
        }
      } else {
        let newLocId = row.location_id;
        if (body.location_id !== undefined && body.location_id !== null) {
          const loc = requireLocation(body.location_id);
          if (!loc) return sendJson(res, 400, { error: '位置不存在' });
          newLocId = loc.id;
        }
        db.prepare(`UPDATE items SET status = 'in_place', location_id = ?, last_confirmed_at = ${now},
          taken_out_at = NULL, updated_at = ${now} WHERE id = ?`).run(newLocId, id);
        logEvent('returned', id, { from: row.location_id, to: newLocId });
      }
      return sendJson(res, 200, detailView(db.prepare('SELECT * FROM items WHERE id = ?').get(id)));
    }

    // ---------- 图谱：物品关联 / 存放位置 / 兼容旧的混合视图 ----------
    if (pathname === '/api/graph' && req.method === 'GET') {
      const full = url.searchParams.get('full') === '1';
      const viewParam = url.searchParams.get('view') || 'all';
      const view = viewParam === 'links' || viewParam === 'storage' ? viewParam : 'all';
      const items = db.prepare(
        'SELECT id, name, location_id, status FROM items WHERE deleted_at IS NULL ORDER BY id'
      ).all();
      const locations = activeLocations();
      const locationIds = new Set(locations.map((l) => l.id));
      const itemIds = new Set(items.map((i) => i.id));
      const tags = db.prepare('SELECT id, name FROM tags ORDER BY name').all();
      const itemTags = db.prepare('SELECT item_id, tag_id FROM item_tags').all();

      // 只保留两端都还在的物品关联，并去重（双向只画一条）
      const linkPairs = [];
      const seenLinks = new Set();
      for (const l of db.prepare('SELECT item_id, linked_item_id FROM item_links').all()) {
        if (!itemIds.has(l.item_id) || !itemIds.has(l.linked_item_id)) continue;
        const key = [l.item_id, l.linked_item_id].sort((a, b) => a - b).join('-');
        if (seenLinks.has(key)) continue;
        seenLinks.add(key);
        linkPairs.push(l);
      }

      // 视图一：只看物品与物品之间的关联
      if (view === 'links') {
        const linkedIds = new Set();
        for (const l of linkPairs) { linkedIds.add(l.item_id); linkedIds.add(l.linked_item_id); }
        const shown = items.filter((i) => linkedIds.has(i.id));
        const nodes = shown.map((i) => ({
          id: `item:${i.id}`, kind: 'item', label: i.name, item_id: i.id, status: i.status,
        }));
        const edges = linkPairs.map((l) => ({
          source: `item:${l.item_id}`, target: `item:${l.linked_item_id}`, type: 'linked',
        }));
        return sendJson(res, 200, {
          view, nodes, edges,
          total_items: items.length,
          shown_items: shown.length,
          link_count: edges.length,
          truncated: false,
          threshold: 300,
        });
      }

      // 视图二：存放空间（房间 → 柜子/箱子）+ 每个空间里的物品
      if (view === 'storage') {
        const located = items.filter((i) => i.location_id && locationIds.has(Number(i.location_id)));
        const nodes = [];
        const edges = [];
        for (const l of locations) {
          nodes.push({
            id: `loc:${l.id}`, kind: l.parent_id ? 'sublocation' : 'room', label: l.name,
            location_id: l.id,
          });
        }
        // 房间 → 子位置的层级边，让“哪个柜子属于哪个房间”可见
        for (const l of locations) {
          if (l.parent_id && locationIds.has(l.parent_id)) {
            edges.push({ source: `loc:${l.parent_id}`, target: `loc:${l.id}`, type: 'contains' });
          }
        }
        for (const i of located) {
          nodes.push({ id: `item:${i.id}`, kind: 'item', label: i.name, item_id: i.id, status: i.status });
          edges.push({ source: `item:${i.id}`, target: `loc:${i.location_id}`, type: 'stored' });
        }
        return sendJson(res, 200, {
          view, nodes, edges,
          total_items: items.length,
          shown_items: located.length,
          location_count: locations.length,
          unlocated_items: items.length - located.length,
          link_count: 0,
          truncated: false,
          threshold: 300,
        });
      }

      // 兼容旧调用：混合视图（物品 / 位置 / 标签 + 三类边）
      const linkedIds = new Set();
      for (const l of linkPairs) { linkedIds.add(l.item_id); linkedIds.add(l.linked_item_id); }
      const truncated = items.length > 300 && !full;
      const shown = truncated ? items.filter((i) => linkedIds.has(i.id)) : items;
      const shownIds = new Set(shown.map((i) => i.id));

      const nodes = [];
      const edges = [];
      for (const l of locations) {
        nodes.push({
          id: `loc:${l.id}`, kind: l.parent_id ? 'sublocation' : 'room', label: l.name,
          location_id: l.id,
        });
      }
      for (const t of tags) {
        nodes.push({ id: `tag:${t.id}`, kind: 'tag', label: t.name, tag_id: t.id });
      }
      for (const i of shown) {
        nodes.push({ id: `item:${i.id}`, kind: 'item', label: i.name, item_id: i.id, status: i.status });
        if (i.location_id) edges.push({ source: `item:${i.id}`, target: `loc:${i.location_id}` });
      }
      for (const it of itemTags) {
        if (shownIds.has(it.item_id)) edges.push({ source: `item:${it.item_id}`, target: `tag:${it.tag_id}` });
      }
      for (const l of linkPairs) {
        if (!shownIds.has(l.item_id) || !shownIds.has(l.linked_item_id)) continue;
        edges.push({ source: `item:${l.item_id}`, target: `item:${l.linked_item_id}` });
      }
      const tagIds = new Set(tags.map((t) => t.id));
      return sendJson(res, 200, {
        view: 'all',
        nodes,
        edges: edges.filter((e) => {
          const ok = (id) => id.startsWith('item:')
            ? shownIds.has(Number(id.slice(5)))
            : id.startsWith('loc:') ? locationIds.has(Number(id.slice(4))) : tagIds.has(Number(id.slice(4)));
          return ok(e.source) && ok(e.target);
        }),
        total_items: items.length,
        shown_items: shown.length,
        truncated,
        threshold: 300,
      });
    }

    // ---------- 统计 / 久未确认 / 最近动态 ----------
    if (pathname === '/api/stats' && req.method === 'GET') {
      const totals = db.prepare(
        `SELECT COUNT(*) AS item_count,
                SUM(CASE WHEN status = 'taken_out' THEN 1 ELSE 0 END) AS taken_out,
                SUM(CASE WHEN location_id IS NULL THEN 1 ELSE 0 END) AS unlocated,
                SUM(CASE WHEN price IS NOT NULL THEN 1 ELSE 0 END) AS priced_count,
                SUM(price) AS priced_total
         FROM items WHERE deleted_at IS NULL`
      ).get();
      const trash_count = db.prepare('SELECT COUNT(*) AS c FROM items WHERE deleted_at IS NOT NULL').get().c;
      const location_count = db.prepare('SELECT COUNT(*) AS c FROM locations WHERE deleted_at IS NULL').get().c;
      const tag_count = db.prepare('SELECT COUNT(*) AS c FROM tags').get().c;

      const counts = {};
      for (const r of db.prepare(
        'SELECT location_id, COUNT(*) AS c FROM items WHERE deleted_at IS NULL GROUP BY location_id'
      ).all()) counts[r.location_id] = r.c;
      const by_room = activeLocations().filter((l) => !l.parent_id).map((room) => ({
        id: room.id,
        name: room.name,
        count: locationAndChildren(room.id).reduce((sum, lid) => sum + (counts[lid] || 0), 0),
      })).sort((a, b) => b.count - a.count);

      const by_tag = db.prepare(
        `SELECT t.id, t.name, COUNT(i.id) AS count
         FROM tags t
         JOIN item_tags it ON it.tag_id = t.id
         JOIN items i ON i.id = it.item_id AND i.deleted_at IS NULL
         GROUP BY t.id ORDER BY count DESC, t.name`
      ).all();

      return sendJson(res, 200, {
        item_count: totals.item_count || 0,
        location_count,
        tag_count,
        taken_out: totals.taken_out || 0,
        unlocated: totals.unlocated || 0,
        trash_count,
        priced_count: totals.priced_count || 0,
        priced_total: totals.priced_total || 0,
        by_room,
        by_tag,
      });
    }

    if (pathname === '/api/stats/unused' && req.method === 'GET') {
      const days = Math.min(3650, Math.max(1, parseInt(url.searchParams.get('days') || '180', 10) || 180));
      const rows = db.prepare(
        `SELECT *, CAST(julianday('now','localtime') - julianday(COALESCE(last_confirmed_at, created_at)) AS INTEGER) AS days_since
         FROM items
         WHERE deleted_at IS NULL
           AND COALESCE(last_confirmed_at, created_at) <= datetime('now','localtime', ?)
         ORDER BY COALESCE(last_confirmed_at, created_at) ASC
         LIMIT 100`
      ).all(`-${days} days`);
      return sendJson(res, 200, { days, items: rows.map((r) => ({ ...itemView(r), days_since: r.days_since })) });
    }

    if (pathname === '/api/events' && req.method === 'GET') {
      const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit') || '20', 10) || 20));
      const rows = db.prepare(
        `SELECT e.*, i.name AS item_name, u.name AS user_name
         FROM events e LEFT JOIN items i ON i.id = e.item_id LEFT JOIN users u ON u.id = e.user_id
         ORDER BY e.id DESC LIMIT ?`
      ).all(limit).map((e) => ({
        id: e.id,
        item_id: e.item_id,
        item_name: e.item_name,
        user_id: e.user_id || null,
        user_name: e.user_name || null,
        type: e.type,
        from_location_id: e.from_location_id,
        to_location_id: e.to_location_id,
        from_path: e.from_location_id ? locationPath(e.from_location_id) : null,
        to_path: e.to_location_id ? locationPath(e.to_location_id) : null,
        detail: e.detail ? JSON.parse(e.detail) : null,
        created_at: e.created_at,
      }));
      return sendJson(res, 200, rows);
    }

    // ---------- 物品关联（双向链接；存单向，查询时两个方向都算） ----------
    const itemLinksMatch = /^\/api\/items\/(\d+)\/links$/.exec(pathname);
    if (itemLinksMatch) {
      if (req.method === 'POST' || req.method === 'DELETE') {
        if (!requireEditItems(req, res)) return;
      }
      const id = Number(itemLinksMatch[1]);
      const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
      if (!row) return sendJson(res, 404, { error: '没找到这件东西' });
      if (req.method === 'POST') {
        const body = await readJson(req);
        const otherId = Number(body.linked_item_id || 0);
        if (!otherId || otherId === id) return sendJson(res, 400, { error: '不能关联自己' });
        const other = db.prepare('SELECT * FROM items WHERE id = ? AND deleted_at IS NULL').get(otherId);
        if (!other) return sendJson(res, 404, { error: '要关联的东西不存在' });
        const existing = db.prepare(
          'SELECT 1 FROM item_links WHERE (item_id = ? AND linked_item_id = ?) OR (item_id = ? AND linked_item_id = ?)'
        ).get(id, otherId, otherId, id);
        if (!existing) {
          db.prepare('INSERT INTO item_links (item_id, linked_item_id) VALUES (?, ?)').run(id, otherId);
          logEvent('updated', id, { detail: { fields: ['links'], linked_item_id: otherId } });
        }
        return sendJson(res, 200, detailView(row));
      }
      if (req.method === 'DELETE') {
        const otherId = Number(url.searchParams.get('linked_item_id') || 0);
        db.prepare(
          'DELETE FROM item_links WHERE (item_id = ? AND linked_item_id = ?) OR (item_id = ? AND linked_item_id = ?)'
        ).run(id, otherId, otherId, id);
        logEvent('updated', id, { detail: { fields: ['links'], unlinked_item_id: otherId } });
        return sendJson(res, 200, detailView(row));
      }
    }

    const itemMatch = /^\/api\/items\/(\d+)(\/restore)?$/.exec(pathname);
    if (itemMatch) {
      const id = Number(itemMatch[1]);
      const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
      if (!row) return sendJson(res, 404, { error: '没找到这件东西' });
      if (req.method === 'GET') return sendJson(res, 200, detailView(row));
      if (itemMatch[2] === '/restore' && req.method === 'POST') {
        if (!requireEditItems(req, res)) return;
        db.prepare("UPDATE items SET deleted_at = NULL, updated_at = datetime('now','localtime') WHERE id = ?").run(id);
        logEvent('restored', id);
        return sendJson(res, 200, itemView(db.prepare('SELECT * FROM items WHERE id = ?').get(id)));
      }
      if (req.method === 'PATCH') {
        if (!requireEditItems(req, res)) return;
        const body = await readJson(req);
        const name = body.name !== undefined ? String(body.name).trim() : row.name;
        if (!name) return sendJson(res, 400, { error: '名字不能为空' });
        const note = body.note !== undefined ? String(body.note).trim() : row.note;
        const locId = body.location_id !== undefined ? (body.location_id || null) : row.location_id;
        const brand = body.brand !== undefined ? cleanText(body.brand) : row.brand;
        const model = body.model !== undefined ? cleanText(body.model) : row.model;
        let price = row.price;
        if (body.price !== undefined) {
          price = body.price === null || body.price === '' ? null : Number(body.price);
          if (price !== null && !Number.isFinite(price)) return sendJson(res, 400, { error: '价格得是数字' });
        }
        let photo = row.photo;
        if (body.remove_photo) photo = null;
        if (body.photo_data_url) photo = savePhoto(body.photo_data_url);
        const moved = String(locId) !== String(row.location_id);
        db.prepare(
          `UPDATE items SET name = ?, note = ?, location_id = ?, photo = ?, brand = ?, model = ?, price = ?,
           updated_at = datetime('now','localtime')${moved || body.confirm ? ", last_confirmed_at = datetime('now','localtime')" : ''}
           WHERE id = ?`
        ).run(name, note, locId, photo, brand, model, price, id);
        if (row.photo && row.photo !== photo) fs.rmSync(path.join(PHOTO_DIR, row.photo), { force: true });
        if (Array.isArray(body.tags)) setItemTags(id, body.tags);
        if (moved) logEvent('moved', id, { from: row.location_id, to: locId });
        else logEvent('updated', id, { detail: { fields: Object.keys(body).filter((k) => k !== 'photo_data_url') } });
        return sendJson(res, 200, itemView(db.prepare('SELECT * FROM items WHERE id = ?').get(id)));
      }
      if (req.method === 'DELETE') {
        if (url.searchParams.get('permanent') === '1') {
          if (!requireAdmin(req, res)) return;
          db.prepare('DELETE FROM item_tags WHERE item_id = ?').run(id);
          db.prepare('DELETE FROM item_links WHERE item_id = ? OR linked_item_id = ?').run(id, id);
          db.prepare('DELETE FROM events WHERE item_id = ?').run(id);
          db.prepare('DELETE FROM items WHERE id = ?').run(id);
          if (row.photo) fs.rmSync(path.join(PHOTO_DIR, row.photo), { force: true });
        } else {
          if (!requireEditItems(req, res)) return;
          db.prepare("UPDATE items SET deleted_at = datetime('now','localtime') WHERE id = ?").run(id);
          logEvent('deleted', id);
        }
        return sendJson(res, 200, { ok: true });
      }
    }

    if (pathname === '/api/export' && req.method === 'GET') {
      if (!requireAdmin(req, res)) return;
      const zip = exportZip();
      const stamp = new Date().toISOString().slice(0, 10);
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="home-inventory-${stamp}.zip"`,
      });
      return res.end(zip);
    }

    // ---- 照片 ----
    if (pathname.startsWith('/photos/')) {
      const file = path.basename(decodeURIComponent(pathname.slice('/photos/'.length)));
      const full = path.join(PHOTO_DIR, file);
      if (!fs.existsSync(full)) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'private, max-age=86400',
      });
      return fs.createReadStream(full).pipe(res);
    }

    // ---- 静态前端 ----
    const fileName = pathname === '/' ? 'index.html' : pathname.slice(1);
    const full = path.join(PUBLIC_DIR, fileName);
    if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('页面不存在');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    return fs.createReadStream(full).pipe(res);
  } catch (e) {
    console.error(e);
    return sendJson(res, 500, { error: e.message || '服务器出错了' });
  }
}));

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[boot] 必忘 listening on http://0.0.0.0:${PORT}  data=${DATA_DIR}` +
    (APP_PASSWORD ? '  (家庭密码已开启)' : '  (免密，局域网模式)'));
});
