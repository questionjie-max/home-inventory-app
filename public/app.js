'use strict';
const $ = (s) => document.querySelector(s);
const main = $('#main');
const sheetMask = $('#sheet-mask');
const sheet = $('#sheet');

let locations = [];
let allTags = [];
let currentTab = 'items'; // items | locations | tags | trash（后续加 stats | graph）
let filterLocationId = null;
let filterTagId = null;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(t._timer);
  t._timer = setTimeout(() => (t.style.display = 'none'), 2200);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '出错了，再试一次');
  return data;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function loadLocations() {
  locations = await api('/api/locations');
}

async function loadTags() {
  allTags = await api('/api/tags');
}

function locById(id) {
  return locations.find((l) => String(l.id) === String(id));
}

// 位置缩略图：有照片用照片，没有用图标占位
function locThumb(loc, cls = 'loc-thumb') {
  if (loc && loc.photo_url) return `<img class="${cls}" src="${loc.photo_url}" alt="">`;
  const icon = loc ? (loc.parent_id ? '🗄️' : '🚪') : '📦';
  return `<div class="${cls}">${icon}</div>`;
}

function locationOptions(selectedId) {
  const rooms = locations.filter((l) => !l.parent_id);
  let html = '<option value="">（先不定位置）</option>';
  for (const room of rooms) {
    html += `<option value="${room.id}" ${String(selectedId) === String(room.id) ? 'selected' : ''}>${esc(room.name)}</option>`;
    for (const child of locations.filter((l) => l.parent_id === room.id)) {
      html += `<option value="${child.id}" ${String(selectedId) === String(child.id) ? 'selected' : ''}>&nbsp;&nbsp;└ ${esc(child.name)}</option>`;
    }
  }
  return html;
}

// 照片压缩：最长边 1280，JPEG
function compressPhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = reject;
    img.src = url;
  });
}

// ---------- 弹层 ----------
function openSheet(html) {
  sheet.innerHTML = html;
  sheetMask.classList.add('open');
  sheet.scrollTop = 0;
}
function closeSheet() {
  sheetMask.classList.remove('open');
  sheet.innerHTML = '';
}
sheetMask.addEventListener('click', (e) => { if (e.target === sheetMask) closeSheet(); });

// 给一个弹层里的照片选择器绑定逻辑，返回读取/修改状态的函数
function bindPhotoPicker(initialDataUrl, existingUrl) {
  let dataUrl = initialDataUrl || null;
  let remove = false;
  const pick = () => $('#photo-pick');
  const input = $('#photo-input');
  const render = () => {
    const preview = dataUrl || (!remove && existingUrl ? existingUrl : '');
    pick().innerHTML = preview
      ? `<img src="${preview}" alt="">`
      : `<span class="cam">📷</span><span>拍张照 / 选张图（也可以不拍）</span>`;
    const rm = $('#photo-remove');
    if (rm) rm.style.display = preview ? '' : 'none';
  };
  pick().addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    if (!input.files[0]) return;
    try {
      dataUrl = await compressPhoto(input.files[0]);
      remove = false;
      render();
    } catch { toast('这张照片读不了，换一张试试'); }
  });
  const rm = $('#photo-remove');
  if (rm) rm.addEventListener('click', () => {
    dataUrl = null;
    remove = true;
    input.value = '';
    render();
  });
  render();
  return {
    get dataUrl() { return dataUrl; },
    get remove() { return remove; },
  };
}

// 标签多选（含快速新建），返回当前选中的 id 数组
function mountTagPicker(container, selectedIds, onChange) {
  const selected = new Set((selectedIds || []).map(String));
  const draw = () => {
    container.innerHTML = allTags.map((t) =>
      `<button type="button" class="tag-chip ${selected.has(String(t.id)) ? 'on' : ''}" data-tag-id="${t.id}">#${esc(t.name)}</button>`
    ).join('') + `
      <div class="tag-new">
        <input type="text" class="tag-new-input" placeholder="新建标签，如：手机" autocomplete="off">
        <button type="button" class="tag-new-btn">＋</button>
      </div>`;
  };
  container.addEventListener('click', async (e) => {
    const chip = e.target.closest('[data-tag-id]');
    if (chip) {
      const id = chip.dataset.tagId;
      if (selected.has(id)) selected.delete(id); else selected.add(id);
      draw();
      if (onChange) onChange();
      return;
    }
    if (e.target.closest('.tag-new-btn')) {
      const input = container.querySelector('.tag-new-input');
      const name = input.value.trim();
      if (!name) return;
      try {
        const tag = await api('/api/tags', { method: 'POST', body: JSON.stringify({ name }) });
        await loadTags();
        selected.add(String(tag.id));
        draw();
        if (onChange) onChange();
      } catch (err) { toast(err.message); }
    }
  });
  draw();
  return { get: () => [...selected].map(Number) };
}

// ---------- 位置：新建 / 编辑 ----------
function openLocationForm({ parentId = null, location = null, onDone, onCancel } = {}) {
  const isEdit = !!location;
  const parent = parentId ? locById(parentId) : null;
  const title = isEdit ? '编辑位置' : parent ? `在「${esc(parent.name)}」里加一个位置` : '建一个房间';
  openSheet(`
    <h2>${title}</h2>
    <div class="field">
      <button class="photo-pick loc-photo-pick" id="photo-pick" type="button"></button>
      <input type="file" id="photo-input" accept="image/*" capture="environment" hidden>
      <button class="btn btn-ghost" id="photo-remove" type="button" style="margin-top:8px; padding:10px; font-size:15px; display:none;">去掉照片</button>
    </div>
    <div class="field">
      <label>${parent || (isEdit && location.parent_id) ? '柜子 / 抽屉 / 箱子的名字' : '房间名字'}</label>
      <input type="text" id="loc-name" value="${isEdit ? esc(location.name) : ''}" placeholder="${parent || (isEdit && location.parent_id) ? '比如：衣柜顶层箱' : '比如：卧室'}" autocomplete="off">
    </div>
    ${!isEdit && !parent ? `
    <div class="field">
      <label>里面具体放哪（可空着，以后再加）</label>
      <input type="text" id="loc-child" placeholder="比如：书桌抽屉" autocomplete="off">
    </div>` : ''}
    <div class="field">
      <label>备注（可空）</label>
      <input type="text" id="loc-note" value="${isEdit ? esc(location.note || '') : ''}" placeholder="比如：靠窗那组柜子" autocomplete="off">
    </div>
    <div class="row-btns">
      <button class="btn btn-ghost" id="loc-cancel">取消</button>
      <button class="btn btn-primary" id="loc-save">保存</button>
    </div>`);
  $('#loc-name').focus();
  const photo = bindPhotoPicker(null, isEdit ? location.photo_url : null);
  $('#loc-cancel').addEventListener('click', () => (onCancel ? onCancel() : closeSheet()));
  $('#loc-save').addEventListener('click', async (e) => {
    const name = $('#loc-name').value.trim();
    if (!name) return toast('先起个名字');
    e.target.disabled = true;
    try {
      const payload = { name, note: $('#loc-note').value.trim() };
      if (photo.dataUrl) payload.photo_data_url = photo.dataUrl;
      if (photo.remove) payload.remove_photo = true;
      let finalId;
      if (isEdit) {
        await api(`/api/locations/${location.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        finalId = location.id;
      } else {
        const created = await api('/api/locations', {
          method: 'POST',
          body: JSON.stringify({ ...payload, parent_id: parentId }),
        });
        finalId = created.id;
        const childInput = $('#loc-child');
        if (childInput && childInput.value.trim()) {
          const child = await api('/api/locations', {
            method: 'POST',
            body: JSON.stringify({ name: childInput.value.trim(), parent_id: created.id }),
          });
          finalId = child.id;
        }
      }
      await loadLocations();
      toast('位置存好了');
      if (onDone) onDone(finalId);
      else { closeSheet(); render(); }
    } catch (err) {
      e.target.disabled = false;
      toast(err.message);
    }
  });
}

// ---------- 位置选择器（带缩略图） ----------
function openLocationPicker({ currentId, onPick, onCancel }) {
  const goBack = () => (onCancel ? onCancel() : closeSheet());
  const rooms = locations.filter((l) => !l.parent_id);
  const childrenOf = (room) => locations.filter((l) => l.parent_id === room.id);
  openSheet(`
    <h2>放在哪</h2>
    <div class="pick-list">
      <button class="pick-item" data-pick="">
        <div class="loc-thumb">📦</div>
        <span>（先不定位置）</span>
        ${String(currentId || '') === '' ? '<span class="tick">✓</span>' : ''}
      </button>
      ${rooms.map((room) => `
        <button class="pick-item" data-pick="${room.id}">
          ${locThumb(room)}
          <span>${esc(room.name)}</span>
          ${String(currentId) === String(room.id) ? '<span class="tick">✓</span>' : ''}
        </button>
        ${childrenOf(room).map((child) => `
          <button class="pick-item child" data-pick="${child.id}">
            ${locThumb(child)}
            <span>${esc(child.name)}</span>
            ${String(currentId) === String(child.id) ? '<span class="tick">✓</span>' : ''}
          </button>`).join('')}
        <div class="pick-sub">
          <button class="btn btn-ghost" data-add-child="${room.id}" type="button">＋ 在「${esc(room.name)}」里加柜子/箱子</button>
        </div>`).join('')}
    </div>
    <div class="row-btns">
      <button class="btn btn-ghost" id="pick-cancel">返回</button>
      <button class="btn btn-primary" id="pick-new-room">＋ 新房间</button>
    </div>`);
  $('#pick-cancel').addEventListener('click', goBack);
  $('#pick-new-room').addEventListener('click', () => {
    openLocationForm({
      parentId: null,
      onDone: (id) => onPick(id),
      onCancel: () => openLocationPicker({ currentId, onPick, onCancel }),
    });
  });
  sheet.querySelectorAll('[data-pick]').forEach((el) => el.addEventListener('click', () => {
    onPick(el.dataset.pick ? Number(el.dataset.pick) : null);
  }));
  sheet.querySelectorAll('[data-add-child]').forEach((el) => el.addEventListener('click', () => {
    openLocationForm({
      parentId: Number(el.dataset.addChild),
      onDone: (id) => onPick(id),
      onCancel: () => openLocationPicker({ currentId, onPick, onCancel }),
    });
  }));
}

// ---------- 物品列表 ----------
async function renderItems() {
  const q = $('#search').value.trim();
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (filterLocationId) params.set('location_id', filterLocationId);
  if (filterTagId) params.set('tag', filterTagId);
  if (currentTab === 'trash') params.set('trash', '1');
  const items = await api('/api/items?' + params.toString());

  let title;
  if (currentTab === 'trash') title = '回收站（点开可恢复）';
  else if (q) title = `搜到 ${items.length} 件`;
  else if (filterLocationId) {
    const loc = locById(filterLocationId);
    title = `${loc ? loc.path : ''} 里有 ${items.length} 件`;
  } else if (filterTagId) {
    const tag = allTags.find((t) => String(t.id) === String(filterTagId));
    title = `#${tag ? tag.name : ''} 里有 ${items.length} 件`;
  } else title = items.length ? '最近记的' : '';

  if (!items.length) {
    main.innerHTML = `<div class="empty">${
      currentTab === 'trash'
        ? '回收站是空的'
        : q
          ? `没搜到「${esc(q)}」<br>是不是还没记过？点下面「＋记一件」`
          : '还没有记录<br>点下面「＋记一件」，把第一件容易忘的东西记下来'
    }</div>` + footerHtml();
    bindFooter();
    return;
  }
  main.innerHTML =
    `<div class="section-title">${esc(title)}${filterLocationId || filterTagId ? ` <button class="link-btn" id="clear-filters">看全部</button>` : ''}</div><div class="grid">` +
    items.map((it) => `
      <button class="card" data-item="${it.id}">
        ${it.status === 'taken_out' ? '<span class="card-badge">已拿出</span>' : (!it.location_id ? '<span class="card-badge unloc">未定位置</span>' : '')}
        ${it.photo_url ? `<img src="${it.photo_url}" alt="">` : '<div class="no-photo">📦</div>'}
        <div class="body">
          <div class="name">${esc(it.name)}</div>
          <div class="loc">📍 ${esc(it.location_path)}</div>
          ${it.tags && it.tags.length ? `<div class="mini-tags">${it.tags.map((t) => `<span>#${esc(t.name)}</span>`).join('')}</div>` : ''}
        </div>
      </button>`).join('') +
    '</div>' + footerHtml();
  main.querySelectorAll('[data-item]').forEach((el) =>
    el.addEventListener('click', () => openItemDetail(Number(el.dataset.item))));
  const clearBtn = $('#clear-filters');
  if (clearBtn) clearBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    filterLocationId = null;
    filterTagId = null;
    renderItems();
  });
  bindFooter();
}

function footerHtml() {
  return `<div class="footer-link">
    <a href="/api/export">导出备份（ZIP）</a>
  </div>`;
}
function bindFooter() { /* 导出是普通链接，无需绑定 */ }

// ---------- 位置页 ----------
function renderLocations() {
  const rooms = locations.filter((l) => !l.parent_id);
  if (!rooms.length) {
    main.innerHTML = `<div class="empty">还没有位置<br>先建一个房间，比如「卧室」「阳台」</div>
      <button class="add-loc-btn" id="add-room">＋ 建一个房间</button>`;
  } else {
    main.innerHTML =
      '<div class="section-title">点一个位置，看里面有什么</div>' +
      rooms.map((room) => {
        const children = locations.filter((l) => l.parent_id === room.id);
        return `
        <div class="loc-card">
          <div class="loc-head">
            <button class="loc-main" data-loc="${room.id}">
              ${locThumb(room)}
              <span class="loc-text">
                <span class="loc-name">${esc(room.name)}</span>
                <span class="loc-sub">${room.item_count} 件${room.note ? ' · ' + esc(room.note) : ''}</span>
              </span>
            </button>
            <button class="icon-btn" data-edit-loc="${room.id}" title="编辑位置">✏️</button>
          </div>
          ${children.map((child) => `
          <div class="loc-child">
            <button class="loc-main" data-loc="${child.id}">
              ${locThumb(child)}
              <span class="loc-text">
                <span class="loc-name">${esc(child.name)}</span>
                <span class="loc-sub">${child.item_count} 件${child.note ? ' · ' + esc(child.note) : ''}</span>
              </span>
            </button>
            <button class="icon-btn" data-edit-loc="${child.id}" title="编辑位置">✏️</button>
          </div>`).join('')}
          <div class="loc-foot">
            <button class="loc-add-child" data-add-child="${room.id}">＋ 加柜子 / 抽屉 / 箱子</button>
          </div>
        </div>`;
      }).join('') +
      '<button class="add-loc-btn" id="add-room">＋ 建一个房间</button>';
  }
  main.querySelectorAll('[data-loc]').forEach((el) =>
    el.addEventListener('click', () => {
      filterLocationId = Number(el.dataset.loc);
      switchTab('items');
    }));
  main.querySelectorAll('[data-edit-loc]').forEach((el) => el.addEventListener('click', (e) => {
    e.stopPropagation();
    const loc = locById(el.dataset.editLoc);
    if (loc) openLocationForm({ location: loc });
  }));
  main.querySelectorAll('[data-add-child]').forEach((el) => el.addEventListener('click', (e) => {
    e.stopPropagation();
    openLocationForm({ parentId: Number(el.dataset.addChild) });
  }));
  const addBtn = $('#add-room');
  if (addBtn) addBtn.addEventListener('click', () => openLocationForm({ parentId: null }));
}

let graphCtl = null;

function stopGraph() {
  if (graphCtl) { graphCtl.destroy(); graphCtl = null; }
}

async function render() {
  await Promise.all([loadLocations(), loadTags()]);
  if (currentTab !== 'graph') stopGraph();
  if (currentTab === 'locations') renderLocations();
  else if (currentTab === 'tags') renderTags();
  else if (currentTab === 'stats') await renderStats();
  else if (currentTab === 'graph') await renderGraphPage();
  else await renderItems();
}

// ---------- 图谱页 ----------
async function renderGraphPage(showAll = false) {
  stopGraph();
  main.innerHTML = `
    <div class="graph-wrap">
      <canvas id="graph-canvas"></canvas>
      <div class="graph-tools">
        <button id="graph-zoom-in" title="放大">＋</button>
        <button id="graph-zoom-out" title="缩小">－</button>
        <button id="graph-reset" title="重置视图">⟲</button>
      </div>
      <div class="graph-legend">
        <span><i class="dot item"></i>物品</span>
        <span><i class="dot room"></i>位置</span>
        <span><i class="dot tag"></i>标签</span>
      </div>
      <div class="graph-note" id="graph-note">加载中…</div>
    </div>`;
  const data = await api('/api/graph' + (showAll ? '?full=1' : ''));
  const canvas = $('#graph-canvas');
  graphCtl = window.drawGraph(canvas, data, {
    onNodeClick(node) {
      if (node.kind === 'item') openItemDetail(node.item_id);
      else if (node.kind === 'tag') {
        filterTagId = node.tag_id;
        filterLocationId = null;
        switchTab('items');
      } else {
        filterLocationId = node.location_id;
        filterTagId = null;
        switchTab('items');
      }
    },
  });
  $('#graph-zoom-in').addEventListener('click', () => graphCtl && graphCtl.zoomIn());
  $('#graph-zoom-out').addEventListener('click', () => graphCtl && graphCtl.zoomOut());
  $('#graph-reset').addEventListener('click', () => graphCtl && graphCtl.reset());
  window.__graph = graphCtl;
  const note = $('#graph-note');
  if (data.truncated) {
    note.innerHTML = `共 ${data.total_items} 件，只显示有关联的 ${data.shown_items} 件
      <button class="link-btn" id="graph-show-all">显示全部</button>`;
    $('#graph-show-all').addEventListener('click', () => renderGraphPage(true));
  } else {
    note.innerHTML = `${data.total_items} 件物品 · 点节点查看，拖动整理`;
  }
}

// ---------- 统计页 ----------
const EVENT_LABEL = {
  created: '记下了', moved: '换了位置', found: '找到了', taken_out: '拿出来了',
  returned: '放回去了', updated: '改了信息', deleted: '移到回收站', restored: '恢复了',
};

function money(n) {
  return Number(n || 0).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function barsHtml(list) {
  if (!list.length) return '<div class="detail-empty">还没有数据</div>';
  const max = Math.max(1, ...list.map((x) => x.count));
  return list.map((x) => `
    <div class="bar-row">
      <div class="bar-head"><span>${esc(x.name)}</span><span>${x.count} 件</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.max(2, Math.round(x.count / max * 100))}%"></div></div>
    </div>`).join('');
}

function eventText(e) {
  const name = e.item_name || '（已删除的物品）';
  const label = EVENT_LABEL[e.type] || e.type;
  if (e.type === 'moved') return `${name}：${e.from_path || '未定位置'} → ${e.to_path || '未定位置'}`;
  if (e.type === 'returned') return `${name}：放回 ${e.to_path || '原位'}`;
  if (e.type === 'taken_out') return `${name}：从 ${e.from_path || '原位置'} 拿出`;
  if (e.type === 'created') return `${name}：记在 ${e.to_path || '未定位置'}`;
  return `${name}：${label}`;
}

async function renderStats() {
  const [s, unused, events] = await Promise.all([
    api('/api/stats'),
    api('/api/stats/unused?days=180'),
    api('/api/events?limit=20'),
  ]);
  main.innerHTML = `
    <div class="stat-grid">
      <div class="stat-tile"><div class="stat-num">${s.item_count}</div><div class="stat-label">物品</div></div>
      <div class="stat-tile"><div class="stat-num">${s.location_count}</div><div class="stat-label">位置</div></div>
      <div class="stat-tile"><div class="stat-num">${s.tag_count}</div><div class="stat-label">标签</div></div>
      <div class="stat-tile"><div class="stat-num ${s.taken_out ? 'warn' : ''}">${s.taken_out}</div><div class="stat-label">已拿出</div></div>
      <div class="stat-tile"><div class="stat-num ${s.unlocated ? 'warn' : ''}">${s.unlocated}</div><div class="stat-label">未定位置</div></div>
      <div class="stat-tile"><div class="stat-num price">¥${money(s.priced_total)}</div><div class="stat-label">${s.priced_count} 件有价格</div></div>
    </div>

    <div class="section-title">按房间分布</div>
    ${barsHtml(s.by_room)}

    <div class="section-title">按标签分布</div>
    ${barsHtml(s.by_tag)}

    <div class="section-title">久未确认（${unused.days} 天以上，${unused.items.length} 件）</div>
    ${unused.items.length ? unused.items.slice(0, 10).map((it) => `
      <button class="unused-row" data-unused-item="${it.id}">
        <span class="unused-main">
          <span class="unused-name">${esc(it.name)}</span>
          <span class="loc-sub">${esc(it.location_path)}</span>
        </span>
        <span class="unused-days">${it.days_since} 天没确认</span>
      </button>`).join('') : '<div class="detail-empty">半年内都确认过，挺好</div>'}

    <div class="section-title">最近动态</div>
    ${events.length ? events.map((e) => `
      <button class="event-row" ${e.item_id ? `data-event-item="${e.item_id}"` : ''}>
        <span class="event-type">${esc(EVENT_LABEL[e.type] || e.type)}</span>
        <span class="event-text">${esc(eventText(e))}</span>
        <span class="event-time">${esc(e.created_at.slice(5, 16))}</span>
      </button>`).join('') : '<div class="detail-empty">还没有动态</div>'}

    <div class="section-title">回收站：${s.trash_count} 件</div>
    <div class="footer-link"><a href="/api/export">导出备份（ZIP）</a></div>`;
  main.querySelectorAll('[data-unused-item]').forEach((el) => el.addEventListener('click', () => {
    openItemDetail(Number(el.dataset.unusedItem));
  }));
  main.querySelectorAll('[data-event-item]').forEach((el) => el.addEventListener('click', () => {
    openItemDetail(Number(el.dataset.eventItem));
  }));
}

// ---------- 标签页 ----------
function renderTags() {
  if (!allTags.length) {
    main.innerHTML = `<div class="empty">还没有标签<br>录入物品时展开「更多信息」就能加，比如「冬衣」「证件」「线材」</div>`;
    return;
  }
  main.innerHTML =
    '<div class="section-title">点一个标签，看有哪些东西</div>' +
    allTags.map((t) => `
      <div class="tag-row-wrap">
        <button class="tag-row" data-tag="${t.id}">
          <span class="tag-hash">#</span><span>${esc(t.name)}</span>
          <span class="count">${t.item_count} 件</span>
        </button>
        <button class="tag-del" data-del-tag="${t.id}" data-name="${esc(t.name)}" title="删除标签">✕</button>
      </div>`).join('');
  main.querySelectorAll('[data-tag]').forEach((el) => el.addEventListener('click', () => {
    filterTagId = Number(el.dataset.tag);
    filterLocationId = null;
    switchTab('items');
  }));
  main.querySelectorAll('[data-del-tag]').forEach((el) => el.addEventListener('click', async () => {
    if (!confirm(`删除标签「${el.dataset.name}」？物品不会被删，只是去掉这个标签。`)) return;
    try {
      await api(`/api/tags/${el.dataset.delTag}`, { method: 'DELETE' });
      await loadTags();
      toast('标签已删除');
      renderTags();
    } catch (err) { toast(err.message); }
  }));
}

function syncTabs() {
  for (const t of ['items', 'locations', 'tags', 'stats', 'graph', 'trash']) {
    const el = $('#tab-' + t);
    if (el) el.classList.toggle('active', t === currentTab);
  }
}

function switchTab(tab) {
  currentTab = tab;
  if (tab !== 'items') filterLocationId = null;
  syncTabs();
  $('#btn-add').style.display = (tab === 'trash' || tab === 'graph') ? 'none' : '';
  render().catch((e) => toast(e.message));
}

$('#tab-items').addEventListener('click', () => {
  filterLocationId = null;
  filterTagId = null;
  switchTab('items');
});
$('#tab-locations').addEventListener('click', () => switchTab('locations'));
$('#tab-tags').addEventListener('click', () => { filterTagId = null; switchTab('tags'); });
$('#tab-stats').addEventListener('click', () => switchTab('stats'));
$('#tab-graph').addEventListener('click', () => switchTab('graph'));
$('#tab-trash').addEventListener('click', () => switchTab('trash'));

let searchTimer;
$('#search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (currentTab !== 'items' && currentTab !== 'trash') switchTab('items');
    else renderItems().catch((e) => toast(e.message));
  }, 250);
});

// ---------- 录入 ----------
function openAdd(init = {}) {
  let photoDataUrl = init.photoDataUrl || null;
  let locId = init.locationId !== undefined ? init.locationId : (localStorage.getItem('last_location_id') || '');
  if (locId && !locById(locId)) locId = '';
  let moreOpen = !!init.moreOpen;
  let tagState = null;
  const snapshot = () => ({
    name: $('#item-name') ? $('#item-name').value : (init.name || ''),
    note: $('#item-note') ? $('#item-note').value : (init.note || ''),
    brand: $('#item-brand') ? $('#item-brand').value : (init.brand || ''),
    model: $('#item-model') ? $('#item-model').value : (init.model || ''),
    price: $('#item-price') ? $('#item-price').value : (init.price ?? ''),
    photoDataUrl,
    locationId: locId,
    tagIds: tagState ? tagState.get() : (init.tagIds || []),
    moreOpen,
  });

  openSheet(`
    <h2>记一件</h2>
    <div class="field">
      <button class="photo-pick" id="photo-pick" type="button"></button>
      <input type="file" id="photo-input" accept="image/*" capture="environment" hidden>
    </div>
    <div class="field">
      <label>这是什么</label>
      <input type="text" id="item-name" value="${esc(init.name || '')}" placeholder="比如：备用钥匙" autocomplete="off">
    </div>
    <div class="field">
      <label>放在哪</label>
      <button class="pick-row" id="add-pick-loc" type="button">
        ${locThumb(locById(locId))}
        <span class="pick-text">${locId ? esc(locById(locId).path) : '（先不定位置）'}</span>
        <span class="arrow">›</span>
      </button>
    </div>
    <details class="more" id="more-box" ${moreOpen ? 'open' : ''}>
      <summary>更多信息（品牌 / 型号 / 价格 / 标签 / 备注）</summary>
      <div class="field">
        <label>品牌（可空）</label>
        <input type="text" id="item-brand" value="${esc(init.brand || '')}" placeholder="比如：华为" autocomplete="off">
      </div>
      <div class="field">
        <label>型号（可空）</label>
        <input type="text" id="item-model" value="${esc(init.model || '')}" placeholder="比如：Mate 60" autocomplete="off">
      </div>
      <div class="field">
        <label>价格（元，可空）</label>
        <input type="text" id="item-price" inputmode="decimal" value="${esc(init.price ?? '')}" placeholder="比如：5999" autocomplete="off">
      </div>
      <div class="field">
        <label>标签</label>
        <div class="tag-picker" id="add-tags"></div>
      </div>
      <div class="field">
        <label>备注（可空）</label>
        <input type="text" id="item-note" value="${esc(init.note || '')}" placeholder="比如：和电池放一起" autocomplete="off">
      </div>
    </details>
    <div class="row-btns">
      <button class="btn btn-ghost" id="add-cancel">取消</button>
      <button class="btn btn-primary" id="add-save">记好了</button>
    </div>`);

  const photoState = bindPhotoPicker2(photoDataUrl);
  tagState = mountTagPicker($('#add-tags'), init.tagIds || []);
  $('#more-box').addEventListener('toggle', () => { moreOpen = $('#more-box').open; });

  $('#add-pick-loc').addEventListener('click', () => {
    const keep = snapshot();
    keep.photoDataUrl = photoState.get();
    openLocationPicker({
      currentId: locId,
      onPick: (id) => { locId = id || ''; openAdd({ ...keep, locationId: id || '' }); },
      onCancel: () => openAdd(keep),
    });
  });

  $('#add-cancel').addEventListener('click', closeSheet);
  $('#add-save').addEventListener('click', async (e) => {
    const name = $('#item-name').value.trim();
    if (!name) return toast('先给它起个名字');
    e.target.disabled = true;
    try {
      await api('/api/items', {
        method: 'POST',
        body: JSON.stringify({
          name,
          note: $('#item-note').value.trim(),
          brand: $('#item-brand').value.trim(),
          model: $('#item-model').value.trim(),
          price: $('#item-price').value.trim() === '' ? null : Number($('#item-price').value.trim()),
          tags: tagState.get(),
          location_id: locId ? Number(locId) : null,
          photo_data_url: photoState.get(),
        }),
      });
      if (locId) localStorage.setItem('last_location_id', locId);
      closeSheet();
      toast(`记好了：${name}`);
      filterLocationId = null;
      filterTagId = null;
      switchTab('items');
    } catch (err) {
      e.target.disabled = false;
      toast(err.message);
    }
  });
}

// 录入/详情里共用的照片状态绑定：直接返回 dataUrl，便于重开弹层时保留
function bindPhotoPicker2(initialDataUrl) {
  let dataUrl = initialDataUrl || null;
  const input = $('#photo-input');
  const pick = $('#photo-pick');
  const render = () => {
    pick.innerHTML = dataUrl
      ? `<img src="${dataUrl}" alt="">`
      : `<span class="cam">📷</span><span>拍张照（也可以不拍）</span>`;
  };
  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    if (!input.files[0]) return;
    try {
      dataUrl = await compressPhoto(input.files[0]);
      render();
    } catch { toast('这张照片读不了，换一张试试'); }
  });
  render();
  return { get: () => dataUrl };
}
$('#btn-add').addEventListener('click', () => openAdd());

// ---------- 详情 / 关联 / 编辑 / 删除 ----------
async function openItemDetail(id, { edit = false } = {}) {
  try {
    const item = await api(`/api/items/${id}`);
    if (edit) openDetailEdit(item);
    else openDetailView(item);
  } catch (e) { toast(e.message); }
}

function statusBadge(item) {
  if (item.deleted_at) return '';
  if (item.status === 'taken_out') return '<span class="badge badge-out">已拿出</span>';
  if (!item.location_id) return '<span class="badge badge-unlocated">未定位置</span>';
  return '';
}

function fmtConfirmed(item) {
  if (!item.last_confirmed_at) return '还没确认过位置';
  return `最后确认：${item.last_confirmed_at.slice(0, 16)}`;
}

function linkListHtml(list) {
  if (!list.length) return '<div class="detail-empty">还没有</div>';
  return list.map((l) => `
    <div class="link-item">
      <button class="link-open" data-open-item="${l.id}">
        ${l.photo_url ? `<img class="link-thumb" src="${l.photo_url}" alt="">` : '<div class="link-thumb">📦</div>'}
        <span class="link-text">
          <span class="link-name">${esc(l.name)}</span>
          <span class="loc-sub">${esc(l.location_path)}</span>
        </span>
      </button>
      <button class="link-x" data-unlink="${l.id}" title="取消关联">✕</button>
    </div>`).join('');
}

function openDetailView(item) {
  if (item.deleted_at) {
    openSheet(`
      ${item.photo_url ? `<img class="detail-photo" src="${item.photo_url}" alt="">` : ''}
      <h2>${esc(item.name)}</h2>
      <div class="detail-loc">📍 ${esc(item.location_path)}</div>
      ${item.tags.length ? `<div class="chip-row">${item.tags.map((t) => `<span class="tag-chip on">#${esc(t.name)}</span>`).join('')}</div>` : ''}
      <div class="row-btns">
        <button class="btn btn-ghost" id="d-close">关闭</button>
        <button class="btn btn-primary" id="d-restore">恢复</button>
        <button class="btn btn-danger" id="d-purge">彻底删除</button>
      </div>`);
    $('#d-close').addEventListener('click', closeSheet);
    $('#d-restore').addEventListener('click', async () => {
      await api(`/api/items/${item.id}/restore`, { method: 'POST', body: '{}' });
      closeSheet(); toast('已恢复'); render();
    });
    $('#d-purge').addEventListener('click', async () => {
      if (!confirm(`彻底删除「${item.name}」？照片也会一起删掉。`)) return;
      await api(`/api/items/${item.id}?permanent=1`, { method: 'DELETE' });
      closeSheet(); toast('已彻底删除'); render();
    });
    return;
  }
  const hasMore = item.brand || item.model || item.price != null || item.note;
  openSheet(`
    ${item.photo_url ? `<img class="detail-photo" src="${item.photo_url}" alt="">` : ''}
    <div class="detail-title-row">
      <h2>${esc(item.name)}</h2>
      ${statusBadge(item)}
    </div>
    <div class="detail-loc">📍 ${esc(item.location_path)}</div>
    <div class="detail-confirm">${fmtConfirmed(item)}</div>
    ${item.tags.length ? `<div class="chip-row">${item.tags.map((t) => `<span class="tag-chip on">#${esc(t.name)}</span>`).join('')}</div>` : ''}
    ${hasMore ? `
    <div class="info-grid">
      ${item.brand ? `<div class="info-item"><span>品牌</span><b>${esc(item.brand)}</b></div>` : ''}
      ${item.model ? `<div class="info-item"><span>型号</span><b>${esc(item.model)}</b></div>` : ''}
      ${item.price != null ? `<div class="info-item"><span>价格</span><b>¥ ${esc(item.price)}</b></div>` : ''}
    </div>
    ${item.note ? `<div class="note-box">${esc(item.note)}</div>` : ''}` : ''}

    <div class="link-section">
      <h3>关联物品 <button class="link-btn" id="add-link">＋ 关联一件</button></h3>
      ${linkListHtml(item.links)}
      <h3>被关联</h3>
      ${linkListHtml(item.backlinks)}
    </div>

    ${item.status === 'taken_out'
      ? '<button class="btn btn-primary wide-btn" id="d-return">放回去</button>'
      : '<button class="btn btn-primary wide-btn" id="d-found">找到了</button>'}
    <div class="row-btns">
      <button class="btn btn-danger" id="d-delete">删除</button>
      <button class="btn btn-ghost" id="d-edit">编辑</button>
      <button class="btn btn-primary" id="d-close">关闭</button>
    </div>`);

  $('#d-close').addEventListener('click', closeSheet);
  $('#d-edit').addEventListener('click', () => openDetailEdit(item));
  $('#add-link').addEventListener('click', () => openLinkPicker(item));
  const foundBtn = $('#d-found');
  if (foundBtn) foundBtn.addEventListener('click', () => openFoundSheet(item));
  const returnBtn = $('#d-return');
  if (returnBtn) returnBtn.addEventListener('click', () => openReturnSheet(item));
  $('#d-delete').addEventListener('click', async () => {
    if (!confirm(`把「${item.name}」移到回收站？`)) return;
    await api(`/api/items/${item.id}`, { method: 'DELETE' });
    closeSheet(); toast('已移到回收站'); render();
  });
  sheet.querySelectorAll('[data-open-item]').forEach((el) => el.addEventListener('click', () => {
    openItemDetail(Number(el.dataset.openItem));
  }));
  sheet.querySelectorAll('[data-unlink]').forEach((el) => el.addEventListener('click', async () => {
    try {
      await api(`/api/items/${item.id}/links?linked_item_id=${el.dataset.unlink}`, { method: 'DELETE' });
      toast('已取消关联');
      openItemDetail(item.id);
    } catch (e) { toast(e.message); }
  }));
}

// ---------- 找到了 / 放回去 ----------
function openFoundSheet(item) {
  openSheet(`
    <h2>找到了「${esc(item.name)}」</h2>
    <div class="choice-list">
      <button class="choice" data-found="keep">
        <b>放回原处</b><span>确认还在：${esc(item.location_path)}</span>
      </button>
      <button class="choice" data-found="move">
        <b>换个位置</b><span>它被挪到别处了，选个新位置</span>
      </button>
      <button class="choice" data-found="take_out">
        <b>拿出来用了</b><span>标记「已拿出」，用完记得放回去</span>
      </button>
    </div>
    <button class="btn btn-ghost" id="found-cancel" style="width:100%;">取消</button>`);
  $('#found-cancel').addEventListener('click', () => openItemDetail(item.id));
  sheet.querySelectorAll('[data-found]').forEach((el) => el.addEventListener('click', async () => {
    const action = el.dataset.found;
    if (action === 'move') {
      openLocationPicker({
        currentId: item.location_id,
        onPick: async (locId) => {
          if (!locId) { toast('选一个具体位置'); return; }
          await doFound(item, 'move', locId);
        },
        onCancel: () => openFoundSheet(item),
      });
      return;
    }
    await doFound(item, action, null);
  }));
}

async function doFound(item, action, locationId) {
  try {
    const updated = await api(`/api/items/${item.id}/found`, {
      method: 'POST',
      body: JSON.stringify({ action, location_id: locationId || undefined }),
    });
    toast(action === 'take_out' ? '已标记拿出，记得放回去' : action === 'move' ? '位置已更新' : '确认好了');
    await render();
    openItemDetail(updated.id);
  } catch (e) { toast(e.message); }
}

function openReturnSheet(item) {
  openSheet(`
    <h2>把「${esc(item.name)}」放回去</h2>
    <div class="choice-list">
      <button class="choice" data-return="here">
        <b>放回原位</b><span>${esc(item.location_path)}</span>
      </button>
      <button class="choice" data-return="other">
        <b>换个位置放回</b><span>选一个新位置</span>
      </button>
    </div>
    <button class="btn btn-ghost" id="return-cancel" style="width:100%;">取消</button>`);
  $('#return-cancel').addEventListener('click', () => openItemDetail(item.id));
  sheet.querySelectorAll('[data-return]').forEach((el) => el.addEventListener('click', async () => {
    if (el.dataset.return === 'here') { await doReturn(item, null); return; }
    openLocationPicker({
      currentId: item.location_id,
      onPick: async (locId) => {
        if (!locId) { toast('选一个具体位置'); return; }
        await doReturn(item, locId);
      },
      onCancel: () => openReturnSheet(item),
    });
  }));
}

async function doReturn(item, locationId) {
  try {
    const updated = await api(`/api/items/${item.id}/return`, {
      method: 'POST',
      body: JSON.stringify(locationId ? { location_id: locationId } : {}),
    });
    toast('放回去了');
    await render();
    openItemDetail(updated.id);
  } catch (e) { toast(e.message); }
}

// 从物品里搜一件来关联
async function openLinkPicker(item) {
  const exclude = new Set([item.id, ...item.links.map((l) => l.id), ...item.backlinks.map((l) => l.id)]);
  openSheet(`
    <h2>关联一件东西</h2>
    <div class="field">
      <input type="search" id="link-search" class="search" placeholder="🔍 搜名字、品牌、型号…" autocomplete="off">
    </div>
    <div id="link-results" class="pick-list"></div>
    <div class="row-btns">
      <button class="btn btn-ghost" id="link-back">返回</button>
    </div>`);
  $('#link-back').addEventListener('click', () => openItemDetail(item.id));
  const results = $('#link-results');
  const draw = async (q = '') => {
    const items = await api('/api/items?' + new URLSearchParams(q ? { q } : {}).toString());
    const list = items.filter((i) => !exclude.has(i.id));
    results.innerHTML = list.length ? list.map((i) => `
      <button class="pick-item" data-link="${i.id}">
        ${i.photo_url ? `<img class="loc-thumb" src="${i.photo_url}" alt="">` : '<div class="loc-thumb">📦</div>'}
        <span class="pick-text2">
          <span>${esc(i.name)}</span>
          <span class="loc-sub">${esc(i.location_path)}</span>
        </span>
      </button>`).join('') : '<div class="empty" style="padding:24px 0;">没有可关联的东西</div>';
    results.querySelectorAll('[data-link]').forEach((el) => el.addEventListener('click', async () => {
      try {
        await api(`/api/items/${item.id}/links`, {
          method: 'POST',
          body: JSON.stringify({ linked_item_id: Number(el.dataset.link) }),
        });
        toast('已关联');
        openItemDetail(item.id);
      } catch (e) { toast(e.message); }
    }));
  };
  let t;
  $('#link-search').addEventListener('input', (e) => {
    clearTimeout(t);
    t = setTimeout(() => draw(e.target.value.trim()).catch((err) => toast(err.message)), 250);
  });
  $('#link-search').focus();
  draw().catch((e) => toast(e.message));
}

// 编辑现有物品（详情里的「编辑」）
function openDetailEdit(item) {
  const cur = {
    name: item.name,
    note: item.note,
    location_id: item.location_id,
    brand: item.brand || '',
    model: item.model || '',
    price: item.price === null || item.price === undefined ? '' : item.price,
    tagIds: (item.tags || []).map((t) => t.id),
    moreOpen: true,
  };
  let moreOpen = true;
  let tagState = null;
  const snap = () => ({
    name: $('#d-name') ? $('#d-name').value : cur.name,
    note: $('#d-note') ? $('#d-note').value : cur.note,
    brand: $('#d-brand') ? $('#d-brand').value : cur.brand,
    model: $('#d-model') ? $('#d-model').value : cur.model,
    price: $('#d-price') ? $('#d-price').value : cur.price,
    location_id: cur.location_id,
    tagIds: tagState ? tagState.get() : cur.tagIds,
    moreOpen,
  });

  openSheet(`
    <h2>编辑「${esc(item.name)}」</h2>
    <div class="field">
      <label>名字</label>
      <input type="text" id="d-name" value="${esc(cur.name)}" autocomplete="off">
    </div>
    <div class="field">
      <label>放在哪（挪地方了就改这里）</label>
      <button class="pick-row" id="d-pick-loc" type="button">
        ${locThumb(locById(cur.location_id))}
        <span class="pick-text">${cur.location_id ? esc(locById(cur.location_id)?.path || item.location_path) : '（先不定位置）'}</span>
        <span class="arrow">›</span>
      </button>
    </div>
    <details class="more" id="d-more" open>
      <summary>更多信息（品牌 / 型号 / 价格 / 标签 / 备注）</summary>
      <div class="field">
        <label>品牌（可空）</label>
        <input type="text" id="d-brand" value="${esc(cur.brand)}" autocomplete="off">
      </div>
      <div class="field">
        <label>型号（可空）</label>
        <input type="text" id="d-model" value="${esc(cur.model)}" autocomplete="off">
      </div>
      <div class="field">
        <label>价格（元，可空）</label>
        <input type="text" id="d-price" inputmode="decimal" value="${esc(cur.price)}" autocomplete="off">
      </div>
      <div class="field">
        <label>标签</label>
        <div class="tag-picker" id="d-tags"></div>
      </div>
      <div class="field">
        <label>备注</label>
        <input type="text" id="d-note" value="${esc(cur.note || '')}" autocomplete="off">
      </div>
    </details>
    <div class="row-btns">
      <button class="btn btn-ghost" id="d-cancel">取消</button>
      <button class="btn btn-primary" id="d-save">保存</button>
    </div>`);
  tagState = mountTagPicker($('#d-tags'), cur.tagIds || []);
  $('#d-more').addEventListener('toggle', () => { moreOpen = $('#d-more').open; });
  $('#d-cancel').addEventListener('click', () => openItemDetail(item.id));
  $('#d-pick-loc').addEventListener('click', () => {
    const keep = snap();
    openLocationPicker({
      currentId: cur.location_id,
      onPick: (id) => {
        cur.location_id = id;
        openDetailEdit({ ...item, ...keep, location_id: id, tags: allTags.filter((t) => keep.tagIds.includes(t.id)) });
      },
      onCancel: () => openDetailEdit({ ...item, ...keep, tags: allTags.filter((t) => keep.tagIds.includes(t.id)) }),
    });
  });
  $('#d-save').addEventListener('click', async (e) => {
    try {
      const now = snap();
      e.target.disabled = true;
      await api(`/api/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: now.name.trim(),
          note: now.note.trim(),
          brand: now.brand.trim(),
          model: now.model.trim(),
          price: String(now.price).trim() === '' ? null : Number(now.price),
          tags: tagState.get(),
          location_id: cur.location_id ? Number(cur.location_id) : null,
        }),
      });
      toast('保存好了');
      await render();
      openItemDetail(item.id);
    } catch (err) {
      e.target.disabled = false;
      toast(err.message);
    }
  });
}

// ---------- 家庭密码 ----------
async function checkAuth() {
  const me = await api('/api/me');
  if (me.auth_required && !me.authed) {
    main.innerHTML = `
      <div class="login-box">
        <div style="font-size:56px;">🔐</div>
        <h2>输入家庭密码</h2>
        <div class="field"><input type="text" id="pwd" placeholder="家庭密码" autocomplete="off"
          style="text-align:center; -webkit-text-security: disc;"></div>
        <button class="btn btn-primary" id="pwd-btn" style="width:100%;">进去</button>
      </div>`;
    $('#btn-add').style.display = 'none';
    const submit = async () => {
      try {
        await api('/api/login', { method: 'POST', body: JSON.stringify({ password: $('#pwd').value }) });
        $('#btn-add').style.display = '';
        render();
      } catch (e) { toast(e.message); }
    };
    $('#pwd-btn').addEventListener('click', submit);
    $('#pwd').addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    return false;
  }
  return true;
}

// ---------- 启动 ----------
(async () => {
  try {
    if (!(await checkAuth())) return;
    const params = new URLSearchParams(location.search);
    if (params.get('q')) $('#search').value = params.get('q');
    if (params.get('tab')) currentTab = params.get('tab');
    syncTabs();
    $('#btn-add').style.display = (currentTab === 'trash' || currentTab === 'graph') ? 'none' : '';
    await render();
    if (location.hash === '#add') openAdd();
  } catch (e) {
    main.innerHTML = `<div class="empty">连不上服务<br>${esc(e.message)}</div>`;
  }
})();
