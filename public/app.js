'use strict';
const $ = (s) => document.querySelector(s);
const main = $('#main');
const sheetMask = $('#sheet-mask');
const sheet = $('#sheet');

let locations = [];
let currentTab = 'items'; // items | locations | trash
let filterLocationId = null;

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

// ---------- 列表 ----------
async function renderItems() {
  const q = $('#search').value.trim();
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (filterLocationId) params.set('location_id', filterLocationId);
  if (currentTab === 'trash') params.set('trash', '1');
  const items = await api('/api/items?' + params.toString());

  let title;
  if (currentTab === 'trash') title = '回收站（点开可恢复）';
  else if (q) title = `搜到 ${items.length} 件`;
  else if (filterLocationId) {
    const loc = locations.find((l) => l.id === filterLocationId);
    title = `${loc ? loc.path : ''} 里有 ${items.length} 件`;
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
    `<div class="section-title">${esc(title)}</div><div class="grid">` +
    items.map((it) => `
      <button class="card" data-item="${it.id}">
        ${it.photo_url ? `<img src="${it.photo_url}" alt="">` : '<div class="no-photo">📦</div>'}
        <div class="body">
          <div class="name">${esc(it.name)}</div>
          <div class="loc">📍 ${esc(it.location_path)}</div>
        </div>
      </button>`).join('') +
    '</div>' + footerHtml();
  main.querySelectorAll('[data-item]').forEach((el) =>
    el.addEventListener('click', () => openDetail(items.find((i) => i.id == el.dataset.item))));
  bindFooter();
}

function footerHtml() {
  return `<div class="footer-link">
    <a href="/api/export">导出备份（ZIP）</a>
  </div>`;
}
function bindFooter() { /* 导出是普通链接，无需绑定 */ }

function renderLocations() {
  const rooms = locations.filter((l) => !l.parent_id);
  if (!rooms.length) {
    main.innerHTML = `<div class="empty">还没有位置<br>先建一个房间，比如「卧室」「阳台」</div>
      <button class="add-loc-btn" id="add-room">＋ 建一个房间</button>`;
  } else {
    main.innerHTML =
      '<div class="section-title">点一个位置，看里面有什么</div>' +
      rooms.map((room) => `
        <div class="loc-room">
          <button class="loc-row" data-loc="${room.id}">
            <span>🚪 ${esc(room.name)}</span>
            <span class="count">${room.item_count} 件</span><span class="arrow">›</span>
          </button>
          ${locations.filter((l) => l.parent_id === room.id).map((child) => `
            <button class="loc-row child" data-loc="${child.id}">
              <span>🗄️ ${esc(child.name)}</span>
              <span class="count">${child.item_count} 件</span><span class="arrow">›</span>
            </button>`).join('')}
        </div>`).join('') +
      '<button class="add-loc-btn" id="add-room">＋ 建一个房间</button>';
  }
  main.querySelectorAll('[data-loc]').forEach((el) =>
    el.addEventListener('click', () => {
      filterLocationId = Number(el.dataset.loc);
      switchTab('items');
    }));
  const addBtn = $('#add-room');
  if (addBtn) addBtn.addEventListener('click', () => openNewLocation(null));
}

async function render() {
  await loadLocations();
  if (currentTab === 'locations') renderLocations();
  else await renderItems();
}

function switchTab(tab) {
  currentTab = tab;
  if (tab !== 'items') filterLocationId = null;
  for (const t of ['items', 'locations', 'trash']) {
    $('#tab-' + t).classList.toggle('active', t === tab);
  }
  $('#btn-add').style.display = tab === 'trash' ? 'none' : '';
  render().catch((e) => toast(e.message));
}

$('#tab-items').addEventListener('click', () => { filterLocationId = null; switchTab('items'); });
$('#tab-locations').addEventListener('click', () => switchTab('locations'));
$('#tab-trash').addEventListener('click', () => switchTab('trash'));

let searchTimer;
$('#search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (currentTab === 'locations') switchTab('items');
    else renderItems().catch((e) => toast(e.message));
  }, 250);
});

// ---------- 弹层 ----------
function openSheet(html) {
  sheet.innerHTML = html;
  sheetMask.classList.add('open');
}
function closeSheet() {
  sheetMask.classList.remove('open');
  sheet.innerHTML = '';
}
sheetMask.addEventListener('click', (e) => { if (e.target === sheetMask) closeSheet(); });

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

// 新建位置（roomId 为空=建房间；否则在该房间下建柜子/抽屉/箱子）
function openNewLocation(parentId, onDone) {
  const parent = parentId ? locations.find((l) => l.id === parentId) : null;
  openSheet(`
    <h2>${parent ? `在「${esc(parent.name)}」里加一个位置` : '建一个房间'}</h2>
    <div class="field">
      <label>${parent ? '柜子 / 抽屉 / 箱子的名字' : '房间名字'}</label>
      <input type="text" id="loc-name" placeholder="${parent ? '比如：衣柜顶层箱' : '比如：卧室'}" autocomplete="off">
    </div>
    ${!parent ? `
    <div class="field">
      <label>里面具体放哪（可空着，以后再加）</label>
      <input type="text" id="loc-child" placeholder="比如：书桌抽屉" autocomplete="off">
    </div>` : ''}
    <div class="row-btns">
      <button class="btn btn-ghost" id="loc-cancel">取消</button>
      <button class="btn btn-primary" id="loc-save">保存</button>
    </div>`);
  $('#loc-name').focus();
  $('#loc-cancel').addEventListener('click', closeSheet);
  $('#loc-save').addEventListener('click', async () => {
    const name = $('#loc-name').value.trim();
    if (!name) return toast('先起个名字');
    try {
      const created = await api('/api/locations', {
        method: 'POST',
        body: JSON.stringify({ name, parent_id: parentId }),
      });
      let finalId = created.id;
      const childInput = $('#loc-child');
      if (childInput && childInput.value.trim()) {
        const child = await api('/api/locations', {
          method: 'POST',
          body: JSON.stringify({ name: childInput.value.trim(), parent_id: created.id }),
        });
        finalId = child.id;
      }
      await loadLocations();
      toast('位置建好了');
      if (onDone) onDone(finalId);
      else { closeSheet(); render(); }
    } catch (e) { toast(e.message); }
  });
}

// ---------- 录入 ----------
function openAdd() {
  const lastLoc = localStorage.getItem('last_location_id') || '';
  let photoDataUrl = null;
  openSheet(`
    <h2>记一件</h2>
    <div class="field">
      <button class="photo-pick" id="photo-pick" type="button">
        <span class="cam">📷</span><span>拍张照（也可以不拍）</span>
      </button>
      <input type="file" id="photo-input" accept="image/*" capture="environment" hidden>
    </div>
    <div class="field">
      <label>这是什么</label>
      <input type="text" id="item-name" placeholder="比如：备用钥匙" autocomplete="off">
    </div>
    <div class="field">
      <label>放在哪</label>
      <select id="item-location">${locationOptions(lastLoc)}</select>
      <div style="margin-top:10px; display:flex; gap:10px;">
        <button class="btn btn-ghost" id="new-room" type="button" style="font-size:16px; padding:12px;">＋ 新房间</button>
        <button class="btn btn-ghost" id="new-sub" type="button" style="font-size:16px; padding:12px;">＋ 新柜子/箱子</button>
      </div>
    </div>
    <div class="field">
      <label>备注（可空）</label>
      <input type="text" id="item-note" placeholder="比如：和电池放一起" autocomplete="off">
    </div>
    <div class="row-btns">
      <button class="btn btn-ghost" id="add-cancel">取消</button>
      <button class="btn btn-primary" id="add-save">记好了</button>
    </div>`);

  const pick = $('#photo-pick');
  const input = $('#photo-input');
  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    if (!input.files[0]) return;
    try {
      photoDataUrl = await compressPhoto(input.files[0]);
      pick.innerHTML = `<img src="${photoDataUrl}" alt="">`;
    } catch { toast('这张照片读不了，换一张试试'); }
  });

  const refreshLocationSelect = (selectedId) => {
    $('#item-location').innerHTML = locationOptions(selectedId);
  };
  $('#new-room').addEventListener('click', () => {
    const keep = { name: $('#item-name').value, note: $('#item-note').value, photoDataUrl };
    openNewLocation(null, (newId) => { openAdd(); restoreAdd(keep, newId); });
  });
  $('#new-sub').addEventListener('click', () => {
    const sel = $('#item-location').value;
    const selLoc = locations.find((l) => String(l.id) === String(sel));
    const roomId = selLoc ? (selLoc.parent_id || selLoc.id) : null;
    if (!roomId) return toast('先选一个房间，再往里面加柜子/箱子');
    const keep = { name: $('#item-name').value, note: $('#item-note').value, photoDataUrl };
    openNewLocation(roomId, (newId) => { openAdd(); restoreAdd(keep, newId); });
  });
  function restoreAdd(keep, locId) {
    $('#item-name').value = keep.name || '';
    $('#item-note').value = keep.note || '';
    refreshLocationSelect(locId);
    if (keep.photoDataUrl) {
      photoDataUrl = keep.photoDataUrl;
      $('#photo-pick').innerHTML = `<img src="${photoDataUrl}" alt="">`;
    }
  }

  $('#add-cancel').addEventListener('click', closeSheet);
  $('#add-save').addEventListener('click', async (e) => {
    const name = $('#item-name').value.trim();
    if (!name) return toast('先给它起个名字');
    const locationId = $('#item-location').value || null;
    e.target.disabled = true;
    try {
      await api('/api/items', {
        method: 'POST',
        body: JSON.stringify({
          name,
          note: $('#item-note').value.trim(),
          location_id: locationId ? Number(locationId) : null,
          photo_data_url: photoDataUrl,
        }),
      });
      if (locationId) localStorage.setItem('last_location_id', locationId);
      closeSheet();
      toast(`记好了：${name}`);
      filterLocationId = null;
      switchTab('items');
    } catch (err) {
      e.target.disabled = false;
      toast(err.message);
    }
  });
}
$('#btn-add').addEventListener('click', openAdd);

// ---------- 详情 / 改位置 / 删除 ----------
function openDetail(item) {
  const inTrash = !!item.deleted_at;
  openSheet(`
    ${item.photo_url ? `<img class="detail-photo" src="${item.photo_url}" alt="">` : ''}
    <h2>${esc(item.name)}</h2>
    <div class="detail-loc">📍 ${esc(item.location_path)}</div>
    ${inTrash ? `
      <div class="row-btns">
        <button class="btn btn-ghost" id="d-close">关闭</button>
        <button class="btn btn-primary" id="d-restore">恢复</button>
        <button class="btn btn-danger" id="d-purge">彻底删除</button>
      </div>` : `
      <div class="field">
        <label>名字</label>
        <input type="text" id="d-name" value="${esc(item.name)}" autocomplete="off">
      </div>
      <div class="field">
        <label>放在哪（挪地方了就改这里）</label>
        <select id="d-location">${locationOptions(item.location_id)}</select>
      </div>
      <div class="field">
        <label>备注</label>
        <input type="text" id="d-note" value="${esc(item.note)}" autocomplete="off">
      </div>
      <div class="row-btns">
        <button class="btn btn-danger" id="d-delete">删除</button>
        <button class="btn btn-ghost" id="d-close">关闭</button>
        <button class="btn btn-primary" id="d-save">保存</button>
      </div>`}`);
  $('#d-close').addEventListener('click', closeSheet);
  if (inTrash) {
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
  $('#d-save').addEventListener('click', async () => {
    try {
      await api(`/api/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: $('#d-name').value.trim(),
          note: $('#d-note').value.trim(),
          location_id: $('#d-location').value ? Number($('#d-location').value) : null,
        }),
      });
      closeSheet(); toast('保存好了'); render();
    } catch (e) { toast(e.message); }
  });
  $('#d-delete').addEventListener('click', async () => {
    if (!confirm(`把「${item.name}」移到回收站？`)) return;
    await api(`/api/items/${item.id}`, { method: 'DELETE' });
    closeSheet(); toast('已移到回收站'); render();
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
    await render();
    if (location.hash === '#add') openAdd();
  } catch (e) {
    main.innerHTML = `<div class="empty">连不上服务<br>${esc(e.message)}</div>`;
  }
})();
