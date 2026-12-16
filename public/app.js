'use strict';
const $ = (s) => document.querySelector(s);
const main = $('#main');
const sheetMask = $('#sheet-mask');
const sheet = $('#sheet');
const searchEl = $('#search');

let locations = [];
let allTags = [];
let currentTab = 'items';
let activeFilter = null; // { type:'location'|'tag', id, label }
let graphCtl = null;
let graphView = 'links'; // links = 物品与物品；storage = 存放空间与物品
let locBrowseRoomId = null; // 存放位置页当前展开的房间

// 账号 / 权限
let me = null;             // 当前登录成员（publicUser）
let authInfo = null;       // /api/me 最近一次结果
let homeName = '我的家';
let authScreen = false;    // 正在显示登录/建家页面
let appBound = false;      // 页签和 FAB 只绑定一次

function isAdmin() { return !!(me && me.is_admin); }
function canEditItems() { return !!(me && me.can_edit_items); }
function canManageLocations() { return !!(me && me.can_manage_locations); }

// 弹层 / 历史 / 请求状态
let sheetOpen = false;
let sheetGuard = null;      // 返回需要确认时返回提示文案
let sheetDismiss = null;    // 自定义关闭（回父层）；为空则真正关闭
let sheetBusy = 0;
let sheetHistory = false;
let lastFocused = null;

let renderSeq = 0;
let searchTimer = null;

const icon = window.icon;

function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('error', !!isError);
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 2400);
}
function toastErr(err) {
  const msg = err && err.message ? err.message : String(err || '出错了，再试一次');
  toast(msg, true);
}

async function api(path, options = {}) {
  let res;
  try {
    res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
  } catch {
    throw new Error('连不上家里的 NAS，请检查 WiFi 后重试');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(res.status >= 500 ? (data.error || '服务器出错了，稍后再试') : (data.error || '出错了，再试一次'));
    err.status = res.status;
    err.data = data;
    if (res.status === 401 && !path.startsWith('/api/login') && !path.startsWith('/api/setup') && path !== '/api/me') {
      handleSessionLost();
    }
    throw err;
  }
  return data;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let busyCount = 0;
function setBusy(on) {
  busyCount += on ? 1 : -1;
  if (busyCount < 0) busyCount = 0;
  document.body.classList.toggle('busy', busyCount > 0);
}

async function loadLocations() { locations = await api('/api/locations'); }
async function loadTags() { allTags = await api('/api/tags'); }
function locById(id) { return locations.find((l) => String(l.id) === String(id)); }

function locThumb(loc, cls = 'loc-thumb') {
  if (loc && loc.photo_url) {
    return `<img class="${cls}" src="${loc.photo_url}" alt="" loading="lazy" decoding="async">`;
  }
  const name = !loc ? 'map-pin-off' : (loc.parent_id ? 'archive' : 'door-open');
  return `<div class="${cls}">${icon(name, 24)}</div>`;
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

function fmtConfirmed(item) {
  if (!item.last_confirmed_at) return '还没确认过位置';
  const raw = item.last_confirmed_at;
  const t = new Date(raw.replace(' ', 'T'));
  if (isNaN(t)) return `最后确认：${raw.slice(0, 16)}`;
  const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((dayStart(new Date()) - dayStart(t)) / 86400000);
  if (days <= 0) return '今天确认过位置';
  if (days === 1) return '昨天确认过位置';
  if (days < 30) return `${days} 天前确认过位置`;
  if (days < 365) return `${Math.floor(days / 30)} 个月前确认过位置`;
  return `${Math.floor(days / 365)} 年前确认过位置`;
}

function emptyHtml({ iconName = 'inbox', title, desc = '', actions = '' }) {
  return `<div class="empty-wrap">
    <div class="empty-icon" aria-hidden="true">${icon(iconName, 26)}</div>
    <div class="empty-title">${title}</div>
    ${desc ? `<div class="empty-desc">${desc}</div>` : ''}
    ${actions ? `<div class="empty-actions">${actions}</div>` : ''}
  </div>`;
}

/* ---------------- 弹层壳 ---------------- */
function setBackgroundInert(on) {
  for (const el of [document.querySelector('header'), main, $('#btn-add')]) {
    if (!el) continue;
    if (on) el.setAttribute('inert', ''); else el.removeAttribute('inert');
  }
}

function pushSheetHistory() {
  if (!history.pushState) return;
  try {
    history.pushState({ sheet: true, tab: currentTab }, '', location.href);
    sheetHistory = true;
  } catch { sheetHistory = false; }
}

function openSheet({ title, html, foot = '', guard = null, onDismiss = null, nested = false, dismissLabel = null, scrollTop = 0, bodyClass = '' }) {
  if (!sheetOpen) {
    lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pushSheetHistory();
    sheetOpen = true;
    document.body.classList.add('sheet-open');
    setBackgroundInert(true);
  }
  sheetGuard = guard;
  sheetDismiss = onDismiss;
  sheetBusy = 0;
  sheet._pickToken = null;
  const closeLabel = dismissLabel || (nested ? '返回' : '关闭');
  const closeBtn = `<button type="button" class="sheet-x" id="sheet-x" aria-label="${esc(closeLabel)}">${icon(nested ? 'arrow-left' : 'x', 20)}</button>`;
  sheet.innerHTML = `
    <div class="sheet-head">
      ${nested ? closeBtn : ''}
      <h2 id="sheet-title">${title}</h2>
      ${nested ? '' : closeBtn}
    </div>
    <div class="sheet-body${bodyClass ? ' ' + bodyClass : ''}" id="sheet-body">${html}</div>
    ${foot ? `<div class="sheet-foot">${foot}</div>` : ''}`;
  sheet.setAttribute('aria-labelledby', 'sheet-title');
  sheet.setAttribute('aria-modal', 'true');
  sheetMask.classList.add('open');
  const body = $('#sheet-body');
  if (body) body.scrollTop = scrollTop || 0;
  $('#sheet-x').addEventListener('click', attemptSheetDismiss);
  requestAnimationFrame(() => {
    if (document.activeElement === $('#sheet-x')) return;
    try { sheet.focus({ preventScroll: true }); } catch { sheet.focus(); }
  });
}

function cleanupSheetDom() {
  sheetMask.classList.remove('open');
  sheet.innerHTML = '';
  sheetOpen = false;
  sheetGuard = null;
  sheetDismiss = null;
  sheetBusy = 0;
  document.body.classList.remove('sheet-open');
  setBackgroundInert(false);
  sheet.removeAttribute('aria-labelledby');
  const target = lastFocused;
  lastFocused = null;
  if (target && document.contains(target)) {
    try { target.focus({ preventScroll: true }); } catch {}
  }
}

function closeSheet({ fromPop = false } = {}) {
  if (!sheetOpen) return;
  cleanupSheetDom();
  if (sheetHistory) {
    sheetHistory = false;
    if (!fromPop) { try { history.back(); } catch {} }
  }
}

// 保存/删除成功后的程序化关闭：不调用 history.back()，避免与随后切页签竞态
function closeSheetProgrammatic() {
  if (!sheetOpen) return;
  cleanupSheetDom();
  if (sheetHistory) {
    sheetHistory = false;
    try { history.replaceState({ sheet: false, tab: currentTab }, '', urlFor(currentTab, searchEl.value.trim())); } catch {}
  }
}

function attemptSheetDismiss() {
  if (sheetBusy > 0) return;
  if (sheetGuard) {
    const msg = sheetGuard();
    if (msg) {
      const text = typeof msg === 'string' ? msg : '还有没保存的内容，确定放弃吗？';
      if (!confirm(text)) return;
    }
  }
  const dismiss = sheetDismiss;
  if (dismiss) { dismiss(); return; }
  closeSheet();
}

sheetMask.addEventListener('click', (e) => { if (e.target === sheetMask) attemptSheetDismiss(); });

document.addEventListener('keydown', (e) => {
  if (!sheetOpen) return;
  if (e.key === 'Escape') { e.preventDefault(); attemptSheetDismiss(); return; }
  if (e.key !== 'Tab') return;
  const focusables = [...sheet.querySelectorAll(
    'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])'
  )].filter((el) => el.offsetParent !== null);
  if (!focusables.length) { e.preventDefault(); sheet.focus(); return; }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && (document.activeElement === first || document.activeElement === sheet)) {
    e.preventDefault(); last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault(); first.focus();
  }
});

// 单个按钮/一组按钮的忙碌态封装；返回 fn 的结果
async function withBusy(btn, busyText, fn) {
  sheetBusy++;
  let original = null;
  const group = btn && btn.closest ? btn.closest('.choice-list, .pick-list, .row-btns, .sheet-foot') : null;
  const targets = btn ? [btn] : group ? [...group.querySelectorAll('button')] : [];
  for (const el of targets) {
    if (original === null && el === btn) original = el.innerHTML;
    el.disabled = true;
    el.setAttribute('aria-busy', 'true');
  }
  if (btn && busyText) btn.textContent = busyText;
  try {
    return await fn();
  } finally {
    sheetBusy = Math.max(0, sheetBusy - 1);
    for (const el of targets) {
      if (!document.contains(el)) continue;
      el.disabled = false;
      el.removeAttribute('aria-busy');
    }
    if (btn && busyText && original !== null && document.contains(btn)) btn.innerHTML = original;
  }
}

function setFieldError(input, msg) {
  if (!input) { toast(msg, true); return; }
  const field = input.closest('.field');
  if (!field) { toast(msg, true); return; }
  let err = field.querySelector('.field-error');
  if (!err) {
    err = document.createElement('div');
    err.className = 'field-error';
    err.setAttribute('role', 'alert');
    field.appendChild(err);
  }
  err.textContent = msg;
  input.setAttribute('aria-invalid', 'true');
  input.focus();
}
function clearFormErrors(root) {
  if (!root) return;
  root.querySelectorAll('.field-error').forEach((el) => el.remove());
  root.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
}

/* ---------------- 照片 / 标签 ---------------- */
function bindPhotoPicker(initialDataUrl, existingUrl) {
  let dataUrl = initialDataUrl || null;
  let remove = false;
  const pick = $('#photo-pick');
  const input = $('#photo-input');
  const rm = $('#photo-remove');
  const state = {
    get dataUrl() { return dataUrl; },
    get remove() { return remove; },
  };
  if (!pick || !input) return state;
  const render = () => {
    const preview = dataUrl || (!remove && existingUrl ? existingUrl : '');
    pick.classList.toggle('has-photo', !!preview);
    if (preview) {
      pick.innerHTML = `<img class="pick-thumb" src="${preview}" alt="已选照片预览"><span class="cam-text"><b>已选这张照片</b><span>点这里换一张</span></span>`;
    } else {
      pick.innerHTML = `<span class="cam-circle">${icon('camera', 24)}</span><span class="cam-text"><b>拍张照 / 选张图</b><span>选填 · 不拍也能记</span></span>`;
    }
    if (rm) rm.hidden = !preview;
  };
  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    if (!input.files[0]) return;
    try {
      dataUrl = await compressPhoto(input.files[0]);
      remove = false;
      render();
    } catch { toast('这张照片读不了，换一张试试', true); }
  });
  if (rm) rm.addEventListener('click', () => {
    dataUrl = null;
    remove = true;
    input.value = '';
    render();
  });
  render();
  return state;
}

function mountTagPicker(container, selectedIds, onChange) {
  const selected = new Set((selectedIds || []).map(String));
  let creating = false;
  const draw = (focusInput = false) => {
    if (!container) return;
    container.innerHTML = allTags.map((t) => {
      const on = selected.has(String(t.id));
      return `<button type="button" class="tag-chip ${on ? 'on' : ''}" data-tag-id="${t.id}" aria-pressed="${on}">#${esc(t.name)}</button>`;
    }).join('') + `
      <div class="tag-new">
        <input type="text" class="tag-new-input" placeholder="新建标签，如：手机" autocomplete="off" maxlength="30" aria-label="新建标签">
        <button type="button" class="tag-new-btn" aria-label="新建标签">${icon('plus', 18)}</button>
      </div>`;
    if (focusInput) container.querySelector('.tag-new-input')?.focus();
  };
  const create = async () => {
    if (creating) return;
    const input = container.querySelector('.tag-new-input');
    const name = input ? input.value.trim() : '';
    if (!name) return;
    creating = true;
    const btn = container.querySelector('.tag-new-btn');
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
    try {
      const tag = await api('/api/tags', { method: 'POST', body: JSON.stringify({ name }) });
      await loadTags();
      selected.add(String(tag.id));
      draw(true);
      if (onChange) onChange();
    } catch (err) {
      toastErr(err);
      const b = container.querySelector('.tag-new-btn');
      if (b) { b.disabled = false; b.removeAttribute('aria-busy'); }
    }
    creating = false;
  };
  if (container) {
    container.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-tag-id]');
      if (chip) {
        const id = chip.dataset.tagId;
        if (selected.has(id)) selected.delete(id); else selected.add(id);
        const on = selected.has(id);
        chip.classList.toggle('on', on);
        chip.setAttribute('aria-pressed', String(on));
        if (onChange) onChange();
        return;
      }
      if (e.target.closest('.tag-new-btn')) create();
    });
    container.addEventListener('keydown', (e) => {
      if (e.target.classList && e.target.classList.contains('tag-new-input') && e.key === 'Enter') {
        e.preventDefault();
        create();
      }
    });
  }
  draw();
  return { get: () => [...selected].map(Number) };
}

/* ---------------- 位置表单 / 选择器 ---------------- */
function openLocationForm({ parentId = null, location = null, nested = false, onDone, onDismiss } = {}) {
  const isEdit = !!location;
  const parent = parentId ? locById(parentId) : null;
  const isChild = !!(parent || (isEdit && location.parent_id));
  const title = isEdit ? '编辑位置' : parent ? `在「${esc(parent.name)}」里加一个位置` : '建一个房间';
  openSheet({
    title,
    nested: !!nested,
    onDismiss: onDismiss || null,
    html: `
      <div class="field">
        <label for="photo-pick">照片（选填）</label>
        <div class="photo-field">
          <button class="photo-pick" id="photo-pick" type="button"></button>
          <button class="photo-remove" id="photo-remove" type="button" hidden aria-label="去掉照片">${icon('x', 16)}去掉</button>
        </div>
        <input type="file" id="photo-input" accept="image/*" capture="environment" hidden>
      </div>
      <div class="field">
        <label for="loc-name">${isChild ? '柜子 / 抽屉 / 箱子的名字' : '房间名字'}</label>
        <input type="text" id="loc-name" value="${isEdit ? esc(location.name) : ''}" placeholder="${isChild ? '比如：衣柜顶层箱' : '比如：卧室'}" autocomplete="off" maxlength="40">
      </div>
      ${!isEdit && !parent ? `
      <div class="field">
        <label for="loc-child">里面具体放哪（选填）</label>
        <input type="text" id="loc-child" placeholder="比如：书桌抽屉" autocomplete="off" maxlength="40">
      </div>` : ''}
      <div class="field">
        <label for="loc-note">备注（选填）</label>
        <input type="text" id="loc-note" value="${isEdit ? esc(location.note || '') : ''}" placeholder="比如：靠窗那组柜子" autocomplete="off" maxlength="200">
      </div>`,
    foot: `
      <button class="btn btn-ghost" id="loc-cancel" type="button">取消</button>
      <button class="btn btn-primary" id="loc-save" type="button">保存</button>`,
  });
  const photo = bindPhotoPicker(null, isEdit ? location.photo_url : null);
  $('#loc-cancel').addEventListener('click', attemptSheetDismiss);
  $('#loc-save').addEventListener('click', async (e) => {
    const form = $('#sheet-body');
    clearFormErrors(form);
    const nameInput = $('#loc-name');
    const name = nameInput.value.trim();
    if (!name) { setFieldError(nameInput, '先给位置起个名字'); return; }
    await withBusy(e.currentTarget, '保存中…', async () => {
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
        if (onDone) await onDone(finalId);
        else { closeSheetProgrammatic(); render().catch(toastErr); }
      } catch (err) {
        toastErr(err);
      }
    });
  });
}

function openLocationPicker({ currentId, mode = 'pick', allowEmpty = true, onPick, onDismiss, initialRoomId } = {}) {
  const rooms = locations.filter((l) => !l.parent_id);
  const childrenOf = (room) => locations.filter((l) => l.parent_id === room.id);
  const title = mode === 'move' ? '挪到哪了？' : mode === 'return' ? '放回哪里？' : '选择位置';
  const current = locById(currentId);
  let selectedRoomId = null;
  if (initialRoomId != null && rooms.some((r) => String(r.id) === String(initialRoomId))) {
    selectedRoomId = initialRoomId;
  } else if (current) {
    selectedRoomId = current.parent_id || current.id;
  }
  const isCurrent = (id) => String(currentId == null ? '' : currentId) === String(id);
  const tick = (id) => isCurrent(id) ? `<span class="tick">${icon('check', 18)}</span>` : '';
  const emptyPick = `<button class="picker-skip pick-empty" type="button" data-pick="">
      <span class="pick-ic">${icon('map-pin-off', 20)}</span>
      <span class="pick-text2"><span>暂不指定位置</span></span>
    </button>`;

  const roomRow = (room) => {
    const on = String(room.id) === String(selectedRoomId);
    return `<button class="finder-row finder-room${on ? ' on' : ''}" type="button" data-room="${room.id}" aria-pressed="${on ? 'true' : 'false'}"${on ? ' aria-controls="finder-right"' : ''}>
        ${locThumb(room)}
        <span class="finder-name">${esc(room.name)}</span>
        <span class="finder-chev" aria-hidden="true">${icon('chevron-right', 16)}</span>
      </button>`;
  };

  const rightHtml = (room) => {
    const children = childrenOf(room);
    return `<div class="finder-head"><b>${esc(room.name)}</b> 里的位置</div>
      <div class="finder-list">
        ${children.map((child) => `
          <button class="finder-row finder-opt${isCurrent(child.id) ? ' on' : ''}" type="button" data-pick="${child.id}">
            ${locThumb(child)}
            <span class="finder-text"><span>${esc(child.name)}</span></span>
            ${tick(child.id)}
          </button>`).join('')}
        ${children.length ? '' : '<div class="finder-empty">这个房间还没有柜子或抽屉，可以直接放整个房间。</div>'}
        <button class="finder-row finder-opt${isCurrent(room.id) ? ' on' : ''}" type="button" data-pick="${room.id}">
          <span class="finder-ic" aria-hidden="true">${icon('door-open', 18)}</span>
          <span class="finder-text"><span>整个房间</span><span class="finder-sub">不细分到柜子 / 抽屉</span></span>
          ${tick(room.id)}
        </button>
        ${canManageLocations() ? `<button class="finder-action" type="button" data-add-child="${room.id}">${icon('plus', 16)}加柜子 / 抽屉</button>` : ''}
      </div>`;
  };

  const selectedRoom = selectedRoomId == null ? null : rooms.find((r) => String(r.id) === String(selectedRoomId));
  const finderHtml = `<div class="loc-finder${selectedRoom ? ' two' : ''}" id="loc-finder">
      <div class="finder-col finder-left" role="region" aria-label="房间">
        <div class="finder-head">房间</div>
        <div class="finder-list">
          ${rooms.map(roomRow).join('')}
        </div>
      </div>
      <div class="finder-col finder-right" id="finder-right" role="region" aria-label="具体位置"${selectedRoom ? '' : ' hidden'}>
        ${selectedRoom ? rightHtml(selectedRoom) : ''}
      </div>
    </div>`;

  const body = rooms.length
    ? `${finderHtml}${allowEmpty ? emptyPick : ''}`
    : emptyHtml({
        iconName: 'door-open',
        title: '还没有位置',
        desc: canManageLocations()
          ? '先建一个房间，比如「卧室」「阳台」，以后东西就能按房间找了。'
          : '请管理员先建一个房间，比如「卧室」「阳台」。',
      }) + (allowEmpty ? emptyPick : '');

  openSheet({
    title,
    nested: true,
    dismissLabel: '返回上一步',
    onDismiss: onDismiss || null,
    html: body,
    bodyClass: rooms.length ? 'picker-body' : '',
    foot: canManageLocations()
      ? `<button class="btn btn-ghost" id="pick-cancel" type="button">取消</button>
      <button class="btn btn-outline" id="pick-new-room" type="button">${icon('plus', 16)}新房间</button>`
      : `<button class="btn btn-ghost" id="pick-cancel" type="button">取消</button>`,
  });
  $('#pick-cancel').addEventListener('click', attemptSheetDismiss);
  const pickNewRoom = $('#pick-new-room');
  if (pickNewRoom) pickNewRoom.addEventListener('click', () => {
    openLocationForm({
      parentId: null,
      nested: true,
      onDone: (id) => onPick(id),
      onDismiss: () => openLocationPicker({ currentId, mode, allowEmpty, onPick, onDismiss, initialRoomId: selectedRoomId }),
    });
  });

  const handlePick = async (el) => {
    if (sheetBusy > 0) return;
    const value = el.dataset.pick ? Number(el.dataset.pick) : null;
    const token = Symbol('pick');
    sheet._pickToken = token;
    sheet.querySelectorAll('[data-pick], [data-room], [data-add-child]').forEach((b) => { b.disabled = true; });
    try {
      await onPick(value);
    } catch (err) {
      toastErr(err);
    } finally {
      if (sheet._pickToken === token) {
        sheet.querySelectorAll('[data-pick], [data-room], [data-add-child]').forEach((b) => { b.disabled = false; });
      }
    }
  };

  const finder = $('#loc-finder');
  if (finder) {
    finder.addEventListener('click', (e) => {
      if (sheetBusy > 0) return;
      const pickEl = e.target.closest('[data-pick]');
      if (pickEl) { handlePick(pickEl); return; }
      const roomEl = e.target.closest('.finder-room');
      if (roomEl) {
        const id = Number(roomEl.dataset.room);
        if (String(id) === String(selectedRoomId)) return;
        const room = rooms.find((r) => String(r.id) === String(id));
        if (!room) return;
        selectedRoomId = id;
        finder.classList.add('two');
        finder.querySelectorAll('.finder-room').forEach((b) => {
          const on = String(b.dataset.room) === String(selectedRoomId);
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
          if (on) b.setAttribute('aria-controls', 'finder-right'); else b.removeAttribute('aria-controls');
        });
        const right = $('#finder-right');
        if (right) {
          right.hidden = false;
          right.innerHTML = rightHtml(room);
          const list = right.querySelector('.finder-list');
          if (list) list.scrollTop = 0;
        }
        return;
      }
      const addEl = e.target.closest('[data-add-child]');
      if (addEl && canManageLocations()) {
        openLocationForm({
          parentId: Number(addEl.dataset.addChild),
          nested: true,
          onDone: (id) => onPick(id),
          onDismiss: () => openLocationPicker({ currentId, mode, allowEmpty, onPick, onDismiss, initialRoomId: selectedRoomId }),
        });
      }
    });
  }
  sheet.querySelectorAll('.pick-empty[data-pick]').forEach((el) => el.addEventListener('click', () => handlePick(el)));
}

/* ---------------- 物品列表 ---------------- */
function scopeChipsHtml(q) {
  let chips = '';
  if (q) {
    chips += `<span class="scope-chip">搜索：<b>${esc(q)}</b><button type="button" class="scope-x" data-clear-q aria-label="清空搜索：${esc(q)}">${icon('x', 14)}</button></span>`;
  } else if (activeFilter) {
    const label = activeFilter.type === 'tag' ? `#${activeFilter.label}` : activeFilter.label;
    const kind = activeFilter.type === 'location' ? '位置' : '标签';
    chips += `<span class="scope-chip">${kind}：<b>${esc(label)}</b><button type="button" class="scope-x" data-clear-filter aria-label="移除筛选：${esc(activeFilter.label)}">${icon('x', 14)}</button></span>`;
  }
  return chips ? `<div class="scope-row">${chips}</div>` : '';
}

function clearSearch() {
  searchEl.value = '';
  updateUrl();
  renderItems().catch(toastErr);
}
function clearFilter() {
  activeFilter = null;
  updateUrl();
  renderItems().catch(toastErr);
}
function clearAllScope() {
  searchEl.value = '';
  activeFilter = null;
  updateUrl();
  renderItems().catch(toastErr);
}

function homeActionsHtml() {
  return `<div class="home-actions" role="group" aria-label="常用操作">
    <button class="home-action home-action-add" id="home-add" type="button">
      <span class="home-action-ic" aria-hidden="true">${icon('plus', 22)}</span>
      <span class="home-action-title">记一件</span>
      <span class="home-action-desc">存东西 · 拍照选位置</span>
    </button>
    <button class="home-action home-action-loc" id="home-locations" type="button">
      <span class="home-action-ic" aria-hidden="true">${icon('map-pin', 22)}</span>
      <span class="home-action-title">存放位置</span>
      <span class="home-action-desc">按房间、柜子找</span>
    </button>
  </div>`;
}

function homeInUseHtml(items) {
  if (!items.length) return '';
  return `<section class="inuse" aria-labelledby="inuse-title">
    <div class="inuse-head">
      <h2 class="inuse-title" id="inuse-title">${icon('hand', 16)}使用中<span class="inuse-count">${items.length}</span></h2>
      <span class="inuse-hint">用完记得放回去</span>
    </div>
    <div class="inuse-list">
      ${items.map((it) => `
        <div class="inuse-row">
          <button class="inuse-main" type="button" data-item="${it.id}" aria-label="查看「${esc(it.name)}」">
            ${it.photo_url
              ? `<img class="inuse-thumb" src="${it.photo_url}" alt="" loading="lazy" decoding="async">`
              : `<span class="inuse-thumb ph" aria-hidden="true">${icon('package', 20)}</span>`}
            <span class="inuse-text">
              <span class="inuse-name">${esc(it.name)}</span>
              <span class="inuse-loc">${it.location_path ? '原位置：' + esc(it.location_path) : '还没有定位置'}</span>
            </span>
          </button>
          <button class="inuse-return" type="button" data-return-item="${it.id}" aria-label="放回「${esc(it.name)}」">${icon('rotate-ccw', 16)}放回</button>
        </div>`).join('')}
    </div>
  </section>`;
}

async function renderItems(token = ++renderSeq) {
  searchEl.placeholder = currentTab === 'trash' ? '在回收站里搜…' : '找东西它在哪？';
  const q = searchEl.value.trim();
  if (currentTab === 'trash' && activeFilter) activeFilter = null;
  if (q && currentTab === 'items') activeFilter = null;
  const filter = q ? null : activeFilter;
  if (currentTab === 'items' && !q && !filter) {
    let inUse = [];
    try { inUse = await api('/api/items?status=taken_out'); } catch (e) { inUse = []; }
    if (token !== renderSeq) return;
    main.innerHTML = homeActionsHtml() + homeInUseHtml(inUse);
    bindListEvents(inUse);
    updateAddBtn();
    return;
  }
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (currentTab !== 'trash' && !q && activeFilter) {
    if (activeFilter.type === 'location') params.set('location_id', activeFilter.id);
    else params.set('tag', activeFilter.id);
  }
  if (currentTab === 'trash') params.set('trash', '1');
  const items = await api('/api/items?' + params.toString());
  if (token !== renderSeq) return;

  const isTrash = currentTab === 'trash';
  let title;
  if (isTrash) title = q ? `回收站里搜到 ${items.length} 件` : '回收站 · 点开可恢复';
  else if (q) title = `搜到 ${items.length} 件`;
  else if (filter) {
    title = filter.type === 'location'
      ? `${esc(filter.label)} 里有 ${items.length} 件`
      : `#${esc(filter.label)} 里有 ${items.length} 件`;
  } else title = `共 ${items.length} 件`;

  const backRow = isTrash
    ? `<button class="back-row" id="back-more" type="button">${icon('arrow-left', 18)}更多</button>`
    : '';
  const hasScope = Boolean(q || (!isTrash && filter));
  const head = `${backRow}
    <div class="list-head">
      <div class="section-title">${title}${hasScope ? ` <button class="link-btn" id="clear-scope" type="button">看全部</button>` : ''}</div>
      ${hasScope ? scopeChipsHtml(q) : ''}
    </div>`;

  if (!items.length) {
    let empty;
    if (isTrash && !q) {
      empty = emptyHtml({ iconName: 'inbox', title: '回收站是空的', desc: '删掉的东西会先放在这里，可以恢复。' });
    } else if (isTrash && q) {
      empty = emptyHtml({
        iconName: 'search-x',
        title: `回收站里没有匹配「${esc(q)}」的`,
        desc: '换个词试试，或者清除搜索。',
        actions: `<button class="btn btn-ghost" id="empty-clear-q" type="button">清除搜索</button>`,
      });
    } else if (q) {
      const short = q.length > 12 ? q.slice(0, 12) + '…' : q;
      empty = emptyHtml({
        iconName: 'search-x',
        title: `没搜到「${esc(q)}」`,
        desc: '换个词试试，或者清除搜索、换个位置或标签筛选。',
        actions: `<button class="btn btn-primary" id="empty-record" type="button">${icon('plus', 18)}记下「${esc(short)}」</button>
                  <button class="btn btn-ghost" id="empty-clear-q" type="button">清除搜索</button>`,
      });
    } else if (filter) {
      empty = emptyHtml({
        iconName: filter.type === 'location' ? 'map-pin' : 'tags',
        title: `${filter.type === 'location' ? esc(filter.label) : '#' + esc(filter.label)} 里还没有东西`,
        desc: '换个位置看看，或者先记一件放进来。',
        actions: `<button class="btn btn-ghost" id="empty-clear-filter" type="button">看全部</button>`,
      });
    }
    main.innerHTML = head + empty;
    bindListEvents(items);
    updateAddBtn();
    return;
  }

  main.innerHTML = head + '<div class="grid">' +
    items.map((it) => `
      <button class="card" type="button" data-item="${it.id}">
        ${it.status === 'taken_out' ? '<span class="card-badge">使用中</span>' : (!it.location_id ? '<span class="card-badge unloc">未定位置</span>' : '')}
        ${it.photo_url
          ? `<img src="${it.photo_url}" alt="" loading="lazy" decoding="async">`
          : `<div class="no-photo" aria-hidden="true">${icon('package', 44)}</div>`}
        <div class="body">
          <div class="name">${esc(it.name)}</div>
          <div class="loc" title="${esc(it.location_path)}">${icon(it.location_id ? 'map-pin' : 'map-pin-off', 14)}<span>${esc(it.location_path)}</span></div>
          ${it.tags && it.tags.length ? `<div class="mini-tags">${it.tags.map((t) => `<span>#${esc(t.name)}</span>`).join('')}</div>` : ''}
        </div>
      </button>`).join('') +
    '</div>';
  bindListEvents(items);
  updateAddBtn();
}

function bindListEvents(items) {
  const tokens = main.querySelectorAll('[data-item]');
  tokens.forEach((el) => el.addEventListener('click', () => {
    openItemDetail(Number(el.dataset.item), { back: null });
  }));
  main.querySelectorAll('[data-return-item]').forEach((el) => el.addEventListener('click', (e) => {
    e.stopPropagation();
    const item = items.find((x) => String(x.id) === String(el.dataset.returnItem));
    if (item) openReturnSheet(item, { fromHome: true });
  }));
  const on = (sel, ev, fn) => { const el = main.querySelector(sel); if (el) el.addEventListener(ev, fn); };
  on('#home-add', 'click', () => openAdd());
  on('#home-locations', 'click', () => switchTab('locations', { clearSearch: true }));
  on('#back-more', 'click', backToMore);
  on('#clear-scope', 'click', clearAllScope);
  on('#empty-clear-q', 'click', clearSearch);
  main.querySelectorAll('[data-clear-q]').forEach((el) => el.addEventListener('click', clearSearch));
  const onClearFilter = () => { activeFilter = null; updateUrl(); renderItems().catch(toastErr); };
  on('#empty-clear-filter', 'click', onClearFilter);
  main.querySelectorAll('[data-clear-filter]').forEach((el) => el.addEventListener('click', onClearFilter));
  on('#empty-record', 'click', () => openAdd({ name: searchEl.value.trim() }));
}

/* ---------------- 位置页 ---------------- */
function renderLocations() {
  const rooms = locations.filter((l) => !l.parent_id);
  const afterNewRoom = (id) => {
    closeSheetProgrammatic();
    const loc = locById(id);
    locBrowseRoomId = loc && loc.parent_id ? loc.parent_id : id;
    render().catch(toastErr);
  };
  if (!rooms.length) {
    locBrowseRoomId = null;
    main.innerHTML = emptyHtml({
      iconName: 'door-open',
      title: '还没有位置',
      desc: canManageLocations()
        ? '先建一个房间，比如「卧室」「阳台」，以后东西就能按房间找了。'
        : '请管理员先建一个房间，比如「卧室」「阳台」。',
      actions: canManageLocations()
        ? `<button class="btn btn-primary" id="empty-add-room" type="button">${icon('plus', 18)}建一个房间</button>`
        : '',
    });
    const emptyAdd = $('#empty-add-room');
    if (emptyAdd) emptyAdd.addEventListener('click', () => openLocationForm({ parentId: null, onDone: afterNewRoom }));
    return;
  }
  if (locBrowseRoomId != null && !rooms.some((r) => String(r.id) === String(locBrowseRoomId))) locBrowseRoomId = null;
  main.classList.add('loc-tab-main');
  const selectedRoom = locBrowseRoomId == null ? null : rooms.find((r) => String(r.id) === String(locBrowseRoomId));
  const editBtn = (loc) => canManageLocations()
    ? `<button class="loc-edit-btn" type="button" data-edit-loc="${loc.id}" title="编辑位置「${esc(loc.name)}」" aria-label="编辑位置「${esc(loc.name)}」">${icon('pencil', 16)}</button>`
    : '';
  const pickLoc = (id) => {
    const loc = locById(id);
    if (!loc) return;
    searchEl.value = '';
    activeFilter = { type: 'location', id: Number(loc.id), label: loc.path || loc.name };
    switchTab('items');
  };

  const roomRow = (room) => {
    const on = String(room.id) === String(locBrowseRoomId);
    return `<button class="finder-row finder-room${on ? ' on' : ''}" type="button" data-room="${room.id}" aria-pressed="${on ? 'true' : 'false'}"${on ? ' aria-controls="loc-right"' : ''}>
        ${locThumb(room)}
        <span class="finder-name">${esc(room.name)}</span>
        <span class="finder-chev" aria-hidden="true">${icon('chevron-right', 16)}</span>
      </button>`;
  };

  const rightHtml = (room) => {
    const children = locations.filter((l) => l.parent_id === room.id);
    return `<div class="finder-head loc-room-head">
        <b>${esc(room.name)}</b><span class="loc-head-count">${room.item_count} 件</span>
        ${editBtn(room)}
      </div>
      <div class="finder-list">
        ${children.map((child) => `
          <div class="loc-item">
            <button class="finder-row finder-opt" type="button" data-loc="${child.id}" aria-label="查看「${esc(room.name)} › ${esc(child.name)}」里的物品">
              ${locThumb(child)}
              <span class="finder-text"><span>${esc(child.name)}</span><span class="finder-sub">${child.item_count} 件${child.note ? ' · ' + esc(child.note) : ''}</span></span>
              <span class="finder-chev" aria-hidden="true">${icon('chevron-right', 16)}</span>
            </button>
            ${editBtn(child)}
          </div>`).join('')}
        ${children.length ? '' : '<div class="finder-empty">这个房间还没有柜子或抽屉。</div>'}
        <button class="finder-row finder-opt" type="button" data-loc="${room.id}" aria-label="查看「${esc(room.name)}」里的全部物品">
          <span class="finder-ic" aria-hidden="true">${icon('door-open', 18)}</span>
          <span class="finder-text"><span>整个房间</span><span class="finder-sub">看全部 ${room.item_count} 件${room.note ? ' · ' + esc(room.note) : ''}</span></span>
          <span class="finder-chev" aria-hidden="true">${icon('chevron-right', 16)}</span>
        </button>
        ${canManageLocations() ? `<button class="finder-action" type="button" data-add-child="${room.id}">${icon('plus', 16)}加柜子 / 抽屉</button>` : ''}
      </div>`;
  };

  main.innerHTML = `<div class="loc-page">
      <div class="loc-browser${selectedRoom ? ' two' : ''}" id="loc-browser">
        <div class="finder-col finder-left" role="region" aria-label="房间">
          <div class="finder-head">房间</div>
          <div class="finder-list">
            ${rooms.map(roomRow).join('')}
          </div>
          ${canManageLocations() ? `<button class="finder-action" id="add-room" type="button">${icon('plus', 16)}新房间</button>` : ''}
        </div>
        <div class="finder-col finder-right" id="loc-right" role="region" aria-label="房间里的位置"${selectedRoom ? '' : ' hidden'}>
          ${selectedRoom ? rightHtml(selectedRoom) : ''}
        </div>
      </div>
    </div>`;

  const browser = $('#loc-browser');
  const leftCol = browser.querySelector('.finder-left');
  leftCol.addEventListener('click', (e) => {
    const addBtn = e.target.closest('#add-room');
    if (addBtn && canManageLocations()) {
      openLocationForm({ parentId: null, onDone: afterNewRoom });
      return;
    }
    const roomEl = e.target.closest('.finder-room');
    if (!roomEl) return;
    const id = Number(roomEl.dataset.room);
    if (String(id) === String(locBrowseRoomId)) return;
    const room = rooms.find((r) => String(r.id) === String(id));
    if (!room) return;
    locBrowseRoomId = id;
    browser.classList.add('two');
    browser.querySelectorAll('.finder-room').forEach((b) => {
      const on = String(b.dataset.room) === String(locBrowseRoomId);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (on) b.setAttribute('aria-controls', 'loc-right'); else b.removeAttribute('aria-controls');
    });
    const right = $('#loc-right');
    if (right) {
      right.hidden = false;
      right.innerHTML = rightHtml(room);
      const list = right.querySelector('.finder-list');
      if (list) list.scrollTop = 0;
    }
  });

  $('#loc-right').addEventListener('click', (e) => {
    const locEl = e.target.closest('[data-loc]');
    if (locEl) { pickLoc(locEl.dataset.loc); return; }
    const editEl = e.target.closest('[data-edit-loc]');
    if (editEl && canManageLocations()) {
      const loc = locById(editEl.dataset.editLoc);
      if (loc) openLocationForm({ location: loc });
      return;
    }
    const addEl = e.target.closest('[data-add-child]');
    if (addEl && canManageLocations()) openLocationForm({ parentId: Number(addEl.dataset.addChild) });
  });
}

/* ---------------- 更多页 ---------------- */
async function renderMore(token = ++renderSeq) {
  let trashCount = null;
  try { const s = await api('/api/stats'); trashCount = s.trash_count; } catch {}
  if (token !== renderSeq) return;
  main.innerHTML = `
    <div class="page-head"><h2 class="page-title">更多</h2></div>
    <div class="group-title">工具</div>
    <div class="more-list">
      <button class="more-row" type="button" id="more-graph">
        <span class="more-ic">${icon('network', 20)}</span>
        <span class="more-text"><b>关系图</b><span>看物品之间、物品和位置怎么连在一起</span></span>
        <span class="more-chev">${icon('chevron-right', 18)}</span>
      </button>
      <button class="more-row" type="button" id="more-trash">
        <span class="more-ic tone-orange">${icon('trash-2', 20)}</span>
        <span class="more-text"><b>回收站</b><span>删掉的东西可恢复${trashCount != null ? ` · ${trashCount} 件` : ''}</span></span>
        <span class="more-chev">${icon('chevron-right', 18)}</span>
      </button>
    </div>
    ${isAdmin() ? `
    <div class="group-title">家庭与数据</div>
    <div class="more-list">
      <button class="more-row" type="button" id="more-members">
        <span class="more-ic tone-green">${icon('house', 20)}</span>
        <span class="more-text"><b>家庭成员</b><span>添加成员，设置密码和使用权限</span></span>
        <span class="more-chev">${icon('chevron-right', 18)}</span>
      </button>
      <a class="more-row" href="/api/export">
        <span class="more-ic tone-purple">${icon('download', 20)}</span>
        <span class="more-text"><b>导出备份（ZIP）</b><span>下载数据库与全部照片</span></span>
        <span class="more-chev">${icon('chevron-right', 18)}</span>
      </a>
    </div>` : ''}`;
  $('#more-graph').addEventListener('click', () => switchTab('graph'));
  $('#more-trash').addEventListener('click', () => switchTab('trash'));
  const moreMembers = $('#more-members');
  if (moreMembers) moreMembers.addEventListener('click', () => openMembersSheet());
}

/* ---------------- 图谱页 ---------------- */
function stopGraph() {
  if (graphCtl) { graphCtl.destroy(); graphCtl = null; }
  window.__graph = null;
}

function handleGraphNode(node) {
  if (!node) return;
  if (node.kind === 'item') openItemDetail(node.item_id);
  else if (node.kind === 'tag') {
    searchEl.value = '';
    activeFilter = { type: 'tag', id: node.tag_id, label: node.label };
    switchTab('items');
  } else {
    searchEl.value = '';
    const loc = locById(node.location_id);
    activeFilter = { type: 'location', id: node.location_id, label: (loc && loc.path) || node.label };
    switchTab('items');
  }
}

async function renderGraphPage(view = graphView, showAll = false, token = ++renderSeq) {
  graphView = view === 'storage' ? 'storage' : 'links';
  stopGraph();
  setBusy(true);
  main.setAttribute('aria-busy', 'true');
  const header = `
    <button class="back-row" id="back-more" type="button">${icon('arrow-left', 18)}更多</button>
    <div class="page-head graph-head"><h2 class="page-title">关系图</h2></div>
    <div class="graph-view" role="group" aria-label="关系图类型">
      <button class="graph-view-btn${graphView === 'links' ? ' active' : ''}" type="button"
        data-graph-view="links" aria-pressed="${graphView === 'links'}">${icon('link-2', 18)}物品关联</button>
      <button class="graph-view-btn${graphView === 'storage' ? ' active' : ''}" type="button"
        data-graph-view="storage" aria-pressed="${graphView === 'storage'}">${icon('map-pin', 18)}存放位置</button>
    </div>`;
  const bindChrome = () => {
    $('#back-more').addEventListener('click', backToMore);
    main.querySelectorAll('[data-graph-view]').forEach((el) => el.addEventListener('click', () => {
      if (el.dataset.graphView === graphView) return;
      renderGraphPage(el.dataset.graphView);
    }));
  };
  try {
    let data;
    try {
      data = await api('/api/graph?' + new URLSearchParams({ view: graphView, ...(showAll ? { full: '1' } : {}) }).toString());
    } catch (e) {
      if (token !== renderSeq) return;
      main.innerHTML = header + emptyHtml({
        iconName: 'triangle-alert',
        title: '关系图没加载出来',
        desc: esc(e.message),
        actions: `<button class="btn btn-primary" id="graph-retry" type="button">重试</button>`,
      });
      bindChrome();
      $('#graph-retry').addEventListener('click', () => renderGraphPage(graphView));
      return;
    }
    if (token !== renderSeq) return;

    if (!data.nodes.length) {
      const isLinks = graphView === 'links';
      main.innerHTML = header + emptyHtml({
        iconName: isLinks ? 'link-2' : 'map-pin',
        title: isLinks ? '还没有物品之间的关联' : '还没有存放关系',
        desc: isLinks
          ? '在物品详情里点「关联一件」，相关的物品就会连起来。'
          : '先建一个房间，把物品放进去，这里就能看到每个空间放了什么。',
        actions: isLinks
          ? `<button class="btn btn-primary" id="graph-go-items" type="button">去找一件物品</button>
             <button class="btn btn-ghost" id="graph-add" type="button">${icon('plus', 18)}记一件</button>`
          : `<button class="btn btn-primary" id="graph-go-locations" type="button">去建位置</button>
             <button class="btn btn-ghost" id="graph-add" type="button">${icon('plus', 18)}记一件</button>`,
      });
      bindChrome();
      const goItems = $('#graph-go-items');
      if (goItems) goItems.addEventListener('click', () => switchTab('items', { clearSearch: true }));
      const goLocations = $('#graph-go-locations');
      if (goLocations) goLocations.addEventListener('click', () => switchTab('locations'));
      const addBtn = $('#graph-add');
      if (addBtn) addBtn.addEventListener('click', () => openAdd());
      return;
    }

    const isLinks = graphView === 'links';
    const itemCount = data.nodes.filter((n) => n.kind === 'item').length;
    const roomCount = data.nodes.filter((n) => n.kind === 'room').length;
    const subCount = data.nodes.filter((n) => n.kind === 'sublocation').length;
    const hasOut = data.nodes.some((n) => n.kind === 'item' && n.status === 'taken_out');
    const ariaLabel = isLinks
      ? `物品关联图：${itemCount} 件物品、${data.link_count || 0} 条关联`
      : `存放位置关系图：${roomCount} 个房间、${subCount} 个柜子、${itemCount} 件物品`;

    main.innerHTML = header + `
      <div class="graph-wrap">
        <canvas id="graph-canvas" role="img" aria-label="${ariaLabel}"></canvas>
        <div class="graph-tools">
          <button id="graph-zoom-in" type="button" title="放大" aria-label="放大图谱">${icon('zoom-in', 20)}</button>
          <button id="graph-zoom-out" type="button" title="缩小" aria-label="缩小图谱">${icon('zoom-out', 20)}</button>
          <button id="graph-reset" type="button" title="重置视图" aria-label="重置图谱视图">${icon('rotate-ccw', 20)}</button>
        </div>
        <div class="graph-legend">
          <span><i class="dot item"></i>物品</span>
          ${isLinks ? '' : '<span><i class="dot room"></i>房间</span><span><i class="dot sub"></i>柜子</span>'}
          ${hasOut ? '<span><i class="dot out"></i>使用中</span>' : ''}
        </div>
        <div class="graph-note" id="graph-note">加载中…</div>
      </div>`;

    const canvas = $('#graph-canvas');
    graphCtl = window.drawGraph(canvas, data, {
      onNodeClick: handleGraphNode,
      labelItems: !isLinks && data.shown_items <= 80,
    });
    window.__graph = graphCtl;
    $('#graph-zoom-in').addEventListener('click', () => graphCtl && graphCtl.zoomIn());
    $('#graph-zoom-out').addEventListener('click', () => graphCtl && graphCtl.zoomOut());
    $('#graph-reset').addEventListener('click', () => graphCtl && graphCtl.reset());
    bindChrome();
    const note = $('#graph-note');
    if (isLinks) {
      note.textContent = `${data.link_count || 0} 条关联 · ${itemCount} 件物品 · 点节点查看，拖动整理`;
    } else {
      const unlocated = data.unlocated_items || 0;
      note.textContent = `${itemCount} 件物品 · ${data.location_count || 0} 个存放空间` +
        (unlocated ? ` · ${unlocated} 件未定位置未显示` : '') + ' · 点节点查看，拖动整理';
    }
  } finally {
    setBusy(false);
    if (token === renderSeq) main.removeAttribute('aria-busy');
  }
}

/* ---------------- 统计页 ---------------- */
const EVENT_LABEL = {
  created: '记下了', moved: '换了位置', found: '找到了', taken_out: '开始使用',
  returned: '放回去了', updated: '改了信息', deleted: '移到回收站', restored: '恢复了',
};
const EVENT_ICON = {
  created: 'plus', moved: 'arrow-right-left', found: 'circle-check', taken_out: 'hand',
  returned: 'rotate-ccw', updated: 'pencil', deleted: 'trash-2', restored: 'archive-restore',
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
  if (e.type === 'taken_out') return `${name}：从 ${e.from_path || '原位置'} 拿出，标记使用中`;
  if (e.type === 'created') return `${name}：记在 ${e.to_path || '未定位置'}`;
  return `${name}：${label}`;
}

async function renderStats(token = ++renderSeq) {
  const [s, unused, events] = await Promise.all([
    api('/api/stats'),
    api('/api/stats/unused?days=180'),
    api('/api/events?limit=20'),
  ]);
  if (token !== renderSeq) return;
  if (s.item_count === 0) {
    main.innerHTML = emptyHtml({
      iconName: 'chart-column',
      title: '还没有统计',
      desc: '记下几件东西后，这里会告诉你家里有什么、哪些很久没确认。',
      actions: `<button class="btn btn-primary" id="stats-add" type="button">${icon('plus', 18)}记一件</button>`,
    });
    $('#stats-add').addEventListener('click', () => openAdd());
    return;
  }
  const tile = (num, label, iconName, warn = false) => `
    <div class="stat-tile${warn ? ' is-warn' : ''}">
      <span class="stat-ic" aria-hidden="true">${icon(iconName, 18)}</span>
      <div class="stat-num${warn ? ' warn' : ''}">${num}</div>
      <div class="stat-label">${label}</div>
    </div>`;
  main.innerHTML = `
    <div class="page-head"><h2 class="page-title">统计</h2></div>
    <div class="stat-grid">
      ${tile(s.item_count, '物品', 'package')}
      ${tile(s.location_count, '位置', 'map-pin')}
      ${tile(s.tag_count, '标签', 'tags')}
      ${tile(s.taken_out, '使用中', 'hand', s.taken_out > 0)}
      ${tile(s.unlocated, '未定位置', 'map-pin-off', s.unlocated > 0)}
      <div class="stat-tile stat-price">
        <span class="stat-ic" aria-hidden="true">${icon('wallet', 20)}</span>
        <div class="stat-main">
          <div class="stat-num">¥${money(s.priced_total)}</div>
          <div class="stat-label">${s.priced_count} 件有价格</div>
        </div>
      </div>
    </div>

    <div class="section-title">${icon('map-pin', 16)}按房间分布</div>
    <div class="group-card bars-card">${barsHtml(s.by_room)}</div>

    <div class="section-title">${icon('tags', 16)}按标签分布</div>
    <div class="group-card bars-card">${barsHtml(s.by_tag)}</div>

    <div class="section-title">${icon('clock', 16)}久未确认（${unused.days} 天以上，${unused.items.length} 件）</div>
    ${unused.items.length
      ? `<div class="group-card">${unused.items.slice(0, 10).map((it) => `
      <button class="unused-row" type="button" data-unused-item="${it.id}">
        <span class="unused-main">
          <span class="unused-name">${esc(it.name)}</span>
          <span class="loc-sub">${esc(it.location_path)}</span>
        </span>
        <span class="unused-days">${it.days_since} 天没确认</span>
      </button>`).join('')}</div>`
      : '<div class="detail-empty">半年内都确认过，挺好</div>'}

    <div class="section-title">${icon('clock', 16)}最近动态</div>
    ${events.length
      ? `<div class="group-card">${events.map((e) => `
      <button class="event-row" type="button" ${e.item_id ? `data-event-item="${e.item_id}"` : ''}>
        <span class="event-ic" aria-hidden="true">${icon(EVENT_ICON[e.type] || 'clock', 16)}</span>
        <span class="event-text">${esc(eventText(e))}</span>
        <span class="event-time">${esc(e.created_at.slice(5, 16))}</span>
      </button>`).join('')}</div>`
      : '<div class="detail-empty">还没有动态</div>'}

    <div class="linked-row">
      <span>回收站：${s.trash_count} 件</span>
      <button class="link-btn" id="stats-trash" type="button">查看回收站</button>
    </div>`;
  main.querySelectorAll('[data-unused-item]').forEach((el) => el.addEventListener('click', () => {
    openItemDetail(Number(el.dataset.unusedItem));
  }));
  main.querySelectorAll('[data-event-item]').forEach((el) => el.addEventListener('click', () => {
    openItemDetail(Number(el.dataset.eventItem));
  }));
  $('#stats-trash').addEventListener('click', () => switchTab('trash'));
}

/* ---------------- 标签页 ---------------- */
function renderTags() {
  const tagsHead = `<div class="page-head"><h2 class="page-title">标签</h2><p class="page-sub">按标签找东西，也方便录入时归类</p></div>`;
  if (!allTags.length) {
    main.innerHTML = tagsHead + emptyHtml({
      iconName: 'tags',
      title: '还没有标签',
      desc: '录入物品时展开「更多信息」就能加，比如「冬衣」「证件」「线材」。',
      actions: `<button class="btn btn-primary" id="tags-add" type="button">${icon('plus', 18)}记一件</button>`,
    });
    $('#tags-add').addEventListener('click', () => openAdd({ moreOpen: true }));
    return;
  }
  main.innerHTML = tagsHead +
    `<div class="tag-list">` +
    allTags.map((t) => `
      <div class="tag-row-wrap">
        <button class="tag-row" type="button" data-tag="${t.id}">
          <span class="tag-hash">${icon('tag', 18)}</span>
          <span class="tag-name">${esc(t.name)}</span>
          <span class="count">${t.item_count} 件</span>
        </button>
        ${canEditItems() ? `<button class="tag-del" type="button" data-del-tag="${t.id}" data-name="${esc(t.name)}" title="删除标签「${esc(t.name)}」" aria-label="删除标签「${esc(t.name)}」">${icon('trash-2', 18)}</button>` : ''}
      </div>`).join('') + `</div>`;
  main.querySelectorAll('[data-tag]').forEach((el) => el.addEventListener('click', () => {
    const tag = allTags.find((t) => String(t.id) === el.dataset.tag);
    if (!tag) return;
    searchEl.value = '';
    activeFilter = { type: 'tag', id: Number(tag.id), label: tag.name };
    switchTab('items');
  }));
  main.querySelectorAll('[data-del-tag]').forEach((el) => el.addEventListener('click', async () => {
    if (!confirm(`删除标签「${el.dataset.name}」？物品不会被删，只是去掉这个标签。`)) return;
    const btn = el;
    await withBusy(btn, '', async () => {
      try {
        await api(`/api/tags/${el.dataset.delTag}`, { method: 'DELETE' });
        await loadTags();
        toast('标签已删除');
        renderTags();
      } catch (err) { toastErr(err); }
    });
  }));
}

/* ---------------- 渲染与导航 ---------------- */
const VALID_TABS = ['items', 'locations', 'tags', 'stats', 'more', 'graph', 'trash'];
const TAB_MAP = { items: 'items', locations: 'locations', tags: 'tags', stats: 'stats', more: 'more', graph: 'more', trash: 'more' };
const TAB_HASH = { items: 'items', locations: 'locations', tags: 'tags', stats: 'stats', more: 'more' };
const TAB_CLICK = ['items', 'locations', 'tags', 'stats', 'more'];

function urlFor(tab, q) {
  const params = new URLSearchParams();
  if (tab && tab !== 'items') params.set('tab', tab);
  if (q) params.set('q', q);
  const s = params.toString();
  return location.pathname + (s ? '?' + s : '');
}

function updateUrl(push = false, prevTab = null) {
  if (!history.replaceState) return;
  try {
    const url = urlFor(currentTab, searchEl.value.trim());
    if (push) history.pushState({ sheet: false, tab: currentTab, prevTab }, '', url);
    else history.replaceState({ sheet: false, tab: currentTab }, '', url);
  } catch {}
}

function backToMore() {
  const st = history.state;
  if (st && st.prevTab === 'more' && st.tab === currentTab) {
    try { history.back(); return; } catch {}
  }
  switchTab('more', { push: false, clearSearch: true });
}

function syncTabs() {
  const activeKey = TAB_MAP[currentTab] || 'items';
  for (const key of TAB_CLICK) {
    const el = $('#tab-' + key);
    if (!el) continue;
    const active = key === activeKey;
    el.classList.toggle('active', active);
    if (active) {
      el.setAttribute('aria-current', 'page');
      try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch {}
    } else {
      el.removeAttribute('aria-current');
    }
  }
}

function updateAddBtn() {
  const onHome = currentTab === 'items' && !searchEl.value.trim() && !activeFilter;
  const hide = onHome || ['trash', 'graph', 'more', 'stats'].includes(currentTab);
  const btn = $('#btn-add');
  if (btn) btn.style.display = hide ? 'none' : '';
  document.body.classList.toggle('no-fab', hide);
}

function switchTab(tab, { push = true, clearSearch = false } = {}) {
  if (!VALID_TABS.includes(tab)) tab = 'items';
  const prevTab = currentTab;
  if (clearSearch) searchEl.value = '';
  currentTab = tab;
  if (tab !== 'items') activeFilter = null;
  syncTabs();
  updateAddBtn();
  updateUrl(push, prevTab);
  render().catch(toastErr);
}

function bindTabClicks() {
  searchEl.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if (currentTab !== 'items' && currentTab !== 'trash') {
        currentTab = 'items';
        syncTabs();
        updateAddBtn();
      }
      if (currentTab === 'items') activeFilter = null;
      updateUrl(false);
      render().catch(toastErr);
    }, 220);
  });
  $('#tab-items').addEventListener('click', () => {
    searchEl.value = '';
    activeFilter = null;
    switchTab('items', { push: currentTab !== 'items', clearSearch: true });
  });
  for (const key of ['locations', 'tags', 'stats', 'more']) {
    $('#tab-' + key).addEventListener('click', () => {
      if (currentTab === key) return;
      switchTab(key, { clearSearch: true });
    });
  }
}

async function render() {
  const token = ++renderSeq;
  setBusy(true);
  main.classList.remove('loc-tab-main');
  searchEl.placeholder = currentTab === 'trash' ? '在回收站里搜…' : '找东西它在哪？';
  if (currentTab !== 'graph') stopGraph();
  main.setAttribute('aria-busy', 'true');
  try {
    await Promise.all([loadLocations(), loadTags()]);
    if (token !== renderSeq) return;
    if (currentTab === 'locations') renderLocations();
    else if (currentTab === 'tags') renderTags();
    else if (currentTab === 'stats') await renderStats(token);
    else if (currentTab === 'graph') await renderGraphPage(graphView, false, token);
    else if (currentTab === 'more') await renderMore(token);
    else await renderItems(token);
  } catch (e) {
    if (token === renderSeq) {
      main.innerHTML = emptyHtml({
        iconName: 'triangle-alert',
        title: '加载失败',
        desc: esc(e.message || '出错了，再试一次'),
        actions: `<button class="btn btn-primary" id="retry-render" type="button">${icon('rotate-ccw', 18)}重试</button>`,
      });
      const retry = $('#retry-render');
      if (retry) retry.addEventListener('click', () => render());
      toastErr(e);
    }
  } finally {
    if (token === renderSeq) {
      setBusy(false);
      main.removeAttribute('aria-busy');
    }
  }
}

window.addEventListener('popstate', () => {
  if (sheetOpen) {
    sheetHistory = false;
    sheetGuard = null;
    sheetDismiss = null;
    closeSheet({ fromPop: true });
  }
  const params = new URLSearchParams(location.search);
  let tab = params.get('tab');
  if (!VALID_TABS.includes(tab)) tab = 'items';
  const q = params.get('q') || '';
  if (searchEl.value !== q) searchEl.value = q;
  if (tab !== currentTab) {
    currentTab = tab;
    activeFilter = null;
    syncTabs();
    updateAddBtn();
    render().catch(toastErr);
  }
});

/* ---------------- 录入 ---------------- */
function openAdd(init = {}) {
  let photoDataUrl = init.photoDataUrl || null;
  let locId = init.locationId !== undefined ? init.locationId : (localStorage.getItem('last_location_id') || '');
  if (locId && !locById(locId)) locId = '';
  let moreOpen = !!init.moreOpen;
  let tagState = null;
  let photoState = null;
  const base = init._base || {
    name: init.name || '',
    note: init.note || '',
    brand: init.brand || '',
    model: init.model || '',
    price: init.price ?? '',
    photo: init.photoDataUrl || null,
    locationId: locId,
    tagIds: (init.tagIds || []).map(String),
  };
  const buildSnapshot = () => ({
    name: $('#item-name') ? $('#item-name').value : (init.name || ''),
    note: $('#item-note') ? $('#item-note').value : (init.note || ''),
    brand: $('#item-brand') ? $('#item-brand').value : (init.brand || ''),
    model: $('#item-model') ? $('#item-model').value : (init.model || ''),
    price: $('#item-price') ? $('#item-price').value : (init.price ?? ''),
    photoDataUrl: photoState ? photoState.dataUrl : photoDataUrl,
    locationId: locId,
    tagIds: tagState ? tagState.get() : (init.tagIds || []),
    pendingTagText: $('.tag-new-input') ? $('.tag-new-input').value : (init.pendingTagText || ''),
    moreOpen: $('#more-box') ? $('#more-box').open : moreOpen,
    scrollTop: $('#sheet-body') ? $('#sheet-body').scrollTop : (init.scrollTop || 0),
    _base: base,
  });
  const draftDirty = () => {
    const s = buildSnapshot();
    return s.name.trim() !== String(base.name || '').trim() ||
      s.note.trim() !== String(base.note || '').trim() ||
      s.brand.trim() !== String(base.brand || '').trim() ||
      s.model.trim() !== String(base.model || '').trim() ||
      String(s.price).trim() !== String(base.price ?? '').trim() ||
      (s.photoDataUrl || null) !== (base.photo || null) ||
      String(s.locationId || '') !== String(base.locationId || '') ||
      JSON.stringify([...s.tagIds].map(String).sort()) !== JSON.stringify([...base.tagIds].map(String).sort());
  };

  openSheet({
    title: '记一件',
    guard: () => (draftDirty() ? '还没记好，确定放弃吗？' : ''),
    scrollTop: init.scrollTop || 0,
    html: `
      <div class="field">
        <div class="photo-field">
          <button class="photo-pick" id="photo-pick" type="button"></button>
          <button class="photo-remove" id="photo-remove" type="button" hidden aria-label="去掉照片">${icon('x', 16)}去掉</button>
        </div>
        <input type="file" id="photo-input" accept="image/*" capture="environment" hidden>
      </div>
      <div class="field">
        <label for="item-name">这是什么</label>
        <input type="text" id="item-name" value="${esc(init.name || '')}" placeholder="比如：备用钥匙" autocomplete="off" maxlength="60">
      </div>
      <div class="field">
        <label for="add-pick-loc">放在哪</label>
        <button class="pick-row" id="add-pick-loc" type="button">
          ${locThumb(locById(locId))}
          <span class="pick-text">${locId ? esc(locById(locId).path) : '选择位置（也可以先不定）'}</span>
          <span class="arrow">${icon('chevron-right', 20)}</span>
        </button>
        ${!locations.length ? (canManageLocations()
          ? `<div class="inline-hint">还没有位置，先建一个房间（比如卧室）
          <button class="link-btn" id="add-new-room" type="button">${icon('plus', 14)}新建房间</button></div>`
          : `<div class="inline-hint">还没有位置，请管理员先建一个房间</div>`) : ''}
      </div>
      <details class="more" id="more-box" ${moreOpen ? 'open' : ''}>
        <summary><span>更多信息（品牌 / 型号 / 价格 / 标签 / 备注）</span><span class="more-caret">${icon('chevron-down', 18)}</span></summary>
        <div class="field">
          <label for="item-brand">品牌（选填）</label>
          <input type="text" id="item-brand" value="${esc(init.brand || '')}" placeholder="比如：华为" autocomplete="off" maxlength="60">
        </div>
        <div class="field">
          <label for="item-model">型号（选填）</label>
          <input type="text" id="item-model" value="${esc(init.model || '')}" placeholder="比如：Mate 60" autocomplete="off" maxlength="60">
        </div>
        <div class="field">
          <label for="item-price">价格（元，选填）</label>
          <input type="text" id="item-price" inputmode="decimal" value="${esc(init.price ?? '')}" placeholder="比如：5999" autocomplete="off" maxlength="10">
        </div>
        ${canEditItems() ? `<div class="field">
          <label>标签</label>
          <div class="tag-picker" id="add-tags" role="group" aria-label="标签"></div>
        </div>` : ''}
        <div class="field">
          <label for="item-note">备注（选填）</label>
          <input type="text" id="item-note" value="${esc(init.note || '')}" placeholder="比如：和电池放一起" autocomplete="off" maxlength="1000">
        </div>
      </details>`,
    foot: `
      <button class="btn btn-ghost" id="add-cancel" type="button">取消</button>
      <button class="btn btn-primary" id="add-save" type="button">记好了</button>`,
  });

  photoState = bindPhotoPicker(photoDataUrl, null);
  const addTagsEl = $('#add-tags');
  tagState = addTagsEl ? mountTagPicker(addTagsEl, init.tagIds || []) : { get: () => [] };
  if (init.pendingTagText) {
    const ti = $('.tag-new-input');
    if (ti) ti.value = init.pendingTagText;
  }
  $('#more-box').addEventListener('toggle', () => { moreOpen = $('#more-box').open; });

  $('#add-pick-loc').addEventListener('click', () => {
    const keep = buildSnapshot();
    openLocationPicker({
      currentId: locId,
      mode: 'pick',
      allowEmpty: true,
      onPick: (id) => { locId = id || ''; openAdd({ ...keep, locationId: id || '' }); },
      onDismiss: () => openAdd(keep),
    });
  });
  const newRoomBtn = $('#add-new-room');
  if (newRoomBtn) newRoomBtn.addEventListener('click', () => {
    const keep = buildSnapshot();
    openLocationForm({
      parentId: null,
      nested: true,
      onDone: (id) => { locId = id; openAdd({ ...keep, locationId: id }); },
      onDismiss: () => openAdd(keep),
    });
  });

  $('#add-cancel').addEventListener('click', attemptSheetDismiss);
  $('#add-save').addEventListener('click', async (e) => {
    const root = $('#sheet-body');
    clearFormErrors(root);
    const nameInput = $('#item-name');
    const name = nameInput.value.trim();
    if (!name) { setFieldError(nameInput, '先给它起个名字'); return; }
    const priceRaw = $('#item-price').value.trim();
    let price = null;
    if (priceRaw !== '') {
      const n = Number(priceRaw);
      if (!Number.isFinite(n) || n < 0 || n > 9999999) {
        setFieldError($('#item-price'), '价格填 0–9999999 之间的数字，比如 5999');
        return;
      }
      price = n;
    }
    await withBusy(e.currentTarget, '保存中…', async () => {
      try {
        await api('/api/items', {
          method: 'POST',
          body: JSON.stringify({
            name,
            note: $('#item-note').value.trim(),
            brand: $('#item-brand').value.trim(),
            model: $('#item-model').value.trim(),
            price,
            tags: tagState.get(),
            location_id: locId ? Number(locId) : null,
            photo_data_url: photoState.dataUrl,
          }),
        });
        if (locId) localStorage.setItem('last_location_id', locId);
        searchEl.value = '';
        activeFilter = null;
        currentTab = 'items';
        syncTabs();
        updateAddBtn();
        closeSheetProgrammatic();
        updateUrl(false);
        toast(locId ? `记好了：${name}` : `记好了：${name} · 还没放位置，记得补上`);
        render().catch(toastErr);
      } catch (err) {
        toastErr(err);
      }
    });
  });
}

/* ---------------- 详情 / 关联 / 编辑 / 删除 ---------------- */
async function openItemDetail(id, opts = {}) {
  const back = opts.back || null;
  openSheet({
    title: '加载中…',
    nested: !!back,
    onDismiss: back || null,
    html: `<div class="loading-row" role="status">${icon('loader-circle', 20, 'spin')} 加载中…</div>`,
  });
  sheet._loadId = id;
  try {
    const item = await api(`/api/items/${id}`);
    if (!sheetOpen || sheet._loadId !== id) return;
    if (opts.edit) openDetailEdit(item, opts);
    else openDetailView(item, opts);
  } catch (e) {
    if (!sheetOpen || sheet._loadId !== id) return;
    openSheet({
      title: '没加载出来',
      nested: !!back,
      onDismiss: back || null,
      html: emptyHtml({
        iconName: 'circle-alert',
        title: '没加载出来',
        desc: esc(e.message),
        actions: `<button class="btn btn-primary" id="detail-retry" type="button">重试</button>`,
      }),
    });
    const retry = $('#detail-retry');
    if (retry) retry.addEventListener('click', () => openItemDetail(id, opts));
  }
}

function statusBadge(item) {
  if (item.deleted_at) return '';
  if (item.status === 'taken_out') return `<span class="badge badge-out">${icon('hand', 13)}使用中</span>`;
  if (!item.location_id) return `<span class="badge badge-unlocated">未定位置</span>`;
  return '';
}

function linkListHtml(list, canUnlink = canEditItems()) {
  return list.map((l) => `
    <div class="link-item">
      <button class="link-open" type="button" data-open-item="${l.id}">
        ${l.photo_url
          ? `<img class="link-thumb" src="${l.photo_url}" alt="" loading="lazy" decoding="async">`
          : `<div class="link-thumb" aria-hidden="true">${icon('package', 20)}</div>`}
        <span class="link-text">
          <span class="link-name">${esc(l.name)}</span>
          <span class="loc-sub">${esc(l.location_path)}</span>
        </span>
      </button>
      ${canUnlink ? `<button class="link-x" type="button" data-unlink="${l.id}" data-name="${esc(l.name)}" title="取消关联「${esc(l.name)}」" aria-label="取消关联「${esc(l.name)}」">${icon('unlink', 18)}</button>` : ''}
    </div>`).join('');
}

function openDetailView(item, { back = null } = {}) {
  if (item.deleted_at) {
    openSheet({
      title: '回收站里的物品',
      nested: true,
      onDismiss: () => { closeSheet(); },
      html: `
        ${item.photo_url ? `<img class="detail-photo" src="${item.photo_url}" alt="" loading="lazy" decoding="async">` : ''}
        <div class="detail-title-row"><h2>${esc(item.name)}</h2></div>
        <div class="detail-title-row">
          <div class="detail-loc">${icon('map-pin', 18)}<span>${esc(item.location_path)}</span></div>
        </div>
        <div class="detail-confirm">恢复后会回到这个位置。</div>
        ${item.tags.length ? `<div class="chip-row">${item.tags.map((t) => `<span class="tag-chip on">#${esc(t.name)}</span>`).join('')}</div>` : ''}`,
      foot: `${isAdmin() ? `<button class="btn btn-danger" id="d-purge" type="button">${icon('trash-2', 18)}彻底删除</button>` : ''}
        ${canEditItems() ? `<button class="btn btn-primary" id="d-restore" type="button">${icon('archive-restore', 18)}恢复</button>` : ''}`,
    });
    const restoreBtn = $('#d-restore');
    if (restoreBtn) restoreBtn.addEventListener('click', async (e) => {
      await withBusy(e.currentTarget, '恢复中…', async () => {
        try {
          await api(`/api/items/${item.id}/restore`, { method: 'POST', body: '{}' });
          closeSheetProgrammatic();
          toast('已恢复');
          render().catch(toastErr);
        } catch (err) { toastErr(err); }
      });
    });
    const purgeBtn = $('#d-purge');
    if (purgeBtn) purgeBtn.addEventListener('click', async (e) => {
      if (!confirm(`彻底删除「${item.name}」？照片也会一起删掉，不能恢复。`)) return;
      await withBusy(e.currentTarget, '删除中…', async () => {
        try {
          await api(`/api/items/${item.id}?permanent=1`, { method: 'DELETE' });
          closeSheetProgrammatic();
          toast('已彻底删除');
          render().catch(toastErr);
        } catch (err) { toastErr(err); }
      });
    });
    return;
  }

  const hasMore = item.brand || item.model || item.price != null || item.note;
  let primary = '';
  if (item.status === 'taken_out') {
    primary = `<button class="btn btn-primary wide-btn" id="d-return" type="button">${icon('rotate-ccw', 20)}放回去</button>`;
  } else if (item.location_id) {
    primary = `<button class="btn btn-primary wide-btn" id="d-keep" type="button">${icon('circle-check', 20)}还在原处</button>
      <div class="detail-actions">
        <button class="btn btn-outline" id="d-use" type="button">${icon('hand', 18)}使用</button>
        <button class="btn btn-outline" id="d-move" type="button">${icon('arrow-right-left', 18)}存在别处</button>
      </div>`;
  } else {
    primary = `<button class="btn btn-primary wide-btn" id="d-move" type="button">${icon('map-pin', 20)}选个位置放好</button>
      <div class="detail-actions one">
        <button class="btn btn-outline" id="d-use" type="button">${icon('hand', 18)}使用</button>
      </div>`;
  }

  openSheet({
    title: esc(item.name),
    nested: !!back,
    onDismiss: back || null,
    html: `
      ${item.photo_url
        ? `<img class="detail-photo" src="${item.photo_url}" alt="${esc(item.name)}" loading="lazy" decoding="async">`
        : `<div class="detail-photo ph" aria-hidden="true">${icon('package', 44)}</div>`}
      <div class="detail-title-row">
        <div class="detail-loc">${icon('map-pin', 18)}<span>${esc(item.location_path)}</span></div>
        ${statusBadge(item)}
      </div>
      <div class="detail-confirm" title="${esc(item.last_confirmed_at || '')}">${esc(fmtConfirmed(item))}</div>
      ${item.tags.length ? `<div class="chip-row">${item.tags.map((t) => `<span class="tag-chip on">#${esc(t.name)}</span>`).join('')}</div>` : ''}
      ${primary}
      ${hasMore ? `
      <div class="info-grid">
        ${item.brand ? `<div class="info-item"><span>品牌</span><b>${esc(item.brand)}</b></div>` : ''}
        ${item.model ? `<div class="info-item"><span>型号</span><b>${esc(item.model)}</b></div>` : ''}
        ${item.price != null ? `<div class="info-item"><span>价格</span><b>¥ ${esc(item.price)}</b></div>` : ''}
      </div>
      ${item.note ? `<div class="note-box">${esc(item.note)}</div>` : ''}` : ''}
      <div class="link-section">
        <h3>${icon('link-2', 16)}关联物品</h3>
        ${item.links.length ? linkListHtml(item.links) : '<div class="detail-empty">还没有关联的物品</div>'}
        ${canEditItems() ? `<button class="link-add-btn" id="add-link" type="button">${icon('link', 16)}关联一件</button>` : ''}
        ${item.backlinks.length ? `
          <h3>${icon('link-2', 16)}这些物品也关联了它</h3>
          ${linkListHtml(item.backlinks)}` : ''}
      </div>`,
    foot: canEditItems()
      ? `<button class="btn btn-danger" id="d-delete" type="button">${icon('trash-2', 18)}移到回收站</button>
      <button class="btn btn-ghost" id="d-edit" type="button">${icon('pencil', 18)}编辑</button>`
      : '',
  });

  const editBtn = $('#d-edit');
  if (editBtn) editBtn.addEventListener('click', () => openDetailEdit(item, { back }));
  const addLinkBtn = $('#add-link');
  if (addLinkBtn) addLinkBtn.addEventListener('click', () => openLinkPicker(item, { back: back || null }));
  const runFound = (btn, action) => withBusy(btn, '', async () => {
    try { await doFound(item, action); } catch (err) { toastErr(err); }
  });
  const keepBtn = $('#d-keep');
  if (keepBtn) keepBtn.addEventListener('click', () => runFound(keepBtn, 'keep'));
  const useBtn = $('#d-use');
  if (useBtn) useBtn.addEventListener('click', () => runFound(useBtn, 'take_out'));
  const moveBtn = $('#d-move');
  if (moveBtn) moveBtn.addEventListener('click', () => {
    openLocationPicker({
      currentId: item.location_id || null,
      mode: 'move',
      allowEmpty: false,
      onPick: async (locId) => {
        if (!locId) { toast('选一个具体位置', true); return; }
        await doFound(item, 'move', locId);
      },
      onDismiss: () => openItemDetail(item.id, { back }),
    });
  });
  const returnBtn = $('#d-return');
  if (returnBtn) returnBtn.addEventListener('click', () => openReturnSheet(item, { back }));
  const delBtn = $('#d-delete');
  if (delBtn) delBtn.addEventListener('click', async (e) => {
    if (!confirm(`把「${item.name}」移到回收站？`)) return;
    await withBusy(e.currentTarget, '处理中…', async () => {
      try {
        await api(`/api/items/${item.id}`, { method: 'DELETE' });
        closeSheetProgrammatic();
        toast('已移到回收站');
        render().catch(toastErr);
      } catch (err) { toastErr(err); }
    });
  });
  sheet.querySelectorAll('[data-open-item]').forEach((el) => el.addEventListener('click', () => {
    openItemDetail(Number(el.dataset.openItem), { back: () => openItemDetail(item.id, { back }) });
  }));
  sheet.querySelectorAll('[data-unlink]').forEach((el) => el.addEventListener('click', async () => {
    if (!confirm(`取消和「${el.dataset.name}」的关联？`)) return;
    await withBusy(el, '', async () => {
      try {
        await api(`/api/items/${item.id}/links?linked_item_id=${el.dataset.unlink}`, { method: 'DELETE' });
        toast('已取消关联');
        openItemDetail(item.id, { back });
      } catch (err) { toastErr(err); }
    });
  }));
}

/* ---------------- 找到了 / 放回去 ---------------- */
function choiceHtml(attr, value, iconName, title, desc, recommended = false) {
  return `<button class="choice${recommended ? ' recommended' : ''}" type="button" data-${attr}="${value}">
    <span class="choice-icon" aria-hidden="true">${icon(iconName, 20)}</span>
    <span class="choice-text"><b>${title}</b><span>${desc}</span></span>
    <span class="chev" aria-hidden="true">${icon('chevron-right', 18)}</span>
  </button>`;
}

async function doFound(item, action, locationId) {
  const updated = await api(`/api/items/${item.id}/found`, {
    method: 'POST',
    body: JSON.stringify({ action, location_id: locationId || undefined }),
  });
  toast(action === 'take_out' ? '已放进「使用中」，用完记得放回' : action === 'move' ? '位置已更新' : '确认好了');
  await render();
  openItemDetail(updated.id);
}

function openReturnSheet(item, { back = null, fromHome = false } = {}) {
  const backToDetail = () => openItemDetail(item.id, { back });
  const hasLoc = !!item.location_id;
  openSheet({
    title: `把「${esc(item.name)}」放回去`,
    nested: !fromHome,
    onDismiss: fromHome ? null : backToDetail,
    html: `
      <div class="choice-list">
        ${hasLoc
          ? choiceHtml('return', 'here', 'rotate-ccw', '放回原位', esc(item.location_path), true)
          : choiceHtml('return', 'other', 'map-pin', '选个位置放回', '它还没有位置，选一下放在哪', true)}
        ${hasLoc ? choiceHtml('return', 'other', 'arrow-right-left', '放到别处', '选一个新位置') : ''}
      </div>`,
    foot: `<button class="btn btn-ghost" id="return-cancel" type="button">取消</button>`,
  });
  $('#return-cancel').addEventListener('click', () => attemptSheetDismiss());
  const setDisabled = (on) => sheet.querySelectorAll('.choice').forEach((b) => {
    b.disabled = on;
    if (on) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy');
  });
  sheet.querySelectorAll('[data-return]').forEach((el) => el.addEventListener('click', async () => {
    if (sheetBusy > 0) return;
    if (el.dataset.return === 'other') {
      openLocationPicker({
        currentId: hasLoc ? item.location_id : null,
        mode: 'return',
        allowEmpty: false,
        onPick: async (locId) => {
          if (!locId) { toast('选一个具体位置', true); return; }
          await doReturn(item, locId, { fromHome });
        },
        onDismiss: () => openReturnSheet(item, { back, fromHome }),
      });
      return;
    }
    setDisabled(true);
    sheetBusy++;
    try {
      await doReturn(item, null, { fromHome });
    } catch (e) {
      toastErr(e);
      setDisabled(false);
    } finally {
      sheetBusy = Math.max(0, sheetBusy - 1);
    }
  }));
}

async function doReturn(item, locationId, { fromHome = false } = {}) {
  const updated = await api(`/api/items/${item.id}/return`, {
    method: 'POST',
    body: JSON.stringify(locationId ? { location_id: locationId } : {}),
  });
  toast('放回去了');
  if (fromHome) {
    closeSheetProgrammatic();
    await render();
  } else {
    await render();
    openItemDetail(updated.id);
  }
}

/* ---------------- 关联选择器 ---------------- */
function openLinkPicker(item, { back = null } = {}) {
  const backToDetail = () => openItemDetail(item.id, { back });
  const exclude = new Set([item.id, ...item.links.map((l) => l.id), ...item.backlinks.map((l) => l.id)]);
  openSheet({
    title: '关联一件东西',
    nested: true,
    onDismiss: backToDetail,
    html: `
      <div class="field">
        <label class="sr-only" for="link-search">搜索要关联的物品</label>
        <div class="search-wrap">
          <span class="search-ic" aria-hidden="true">${icon('search', 20)}</span>
          <input type="search" id="link-search" class="search" placeholder="搜名字、品牌、型号…" autocomplete="off" maxlength="60">
        </div>
      </div>
      <div id="link-results" class="pick-list" aria-live="polite"></div>`,
  });
  const results = $('#link-results');
  const draw = async (q = '') => {
    const token = ++linkPickerSeq;
    try {
      const items = await api('/api/items?' + new URLSearchParams(q ? { q } : {}).toString());
      if (token !== linkPickerSeq || !sheetOpen) return;
      const list = items.filter((i) => !exclude.has(i.id));
      results.innerHTML = list.length ? list.map((i) => `
        <button class="pick-item" type="button" data-link="${i.id}">
          ${i.photo_url
            ? `<img class="loc-thumb" src="${i.photo_url}" alt="" loading="lazy" decoding="async">`
            : `<div class="loc-thumb" aria-hidden="true">${icon('package', 20)}</div>`}
          <span class="pick-text2">
            <span>${esc(i.name)}</span>
            <span class="loc-sub">${esc(i.location_path)}</span>
          </span>
        </button>`).join('') : `<div class="empty">${icon('package-search', 24)}<div>没有可关联的东西</div></div>`;
      results.querySelectorAll('[data-link]').forEach((el) => el.addEventListener('click', async () => {
        if (sheetBusy > 0) return;
        const token2 = Symbol('link');
        sheet._pickToken = token2;
        results.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        try {
          await api(`/api/items/${item.id}/links`, {
            method: 'POST',
            body: JSON.stringify({ linked_item_id: Number(el.dataset.link) }),
          });
          toast('已关联');
          openItemDetail(item.id, { back });
        } catch (err) {
          toastErr(err);
          if (sheet._pickToken === token2) results.querySelectorAll('button').forEach((b) => { b.disabled = false; });
        }
      }));
    } catch (err) {
      if (token === linkPickerSeq) { results.innerHTML = `<div class="empty">${esc(err.message)}</div>`; toastErr(err); }
    }
  };
  let linkPickerTimer = null;
  $('#link-search').addEventListener('input', (e) => {
    clearTimeout(linkPickerTimer);
    linkPickerTimer = setTimeout(() => draw(e.target.value.trim()), 250);
  });
  if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) $('#link-search').focus();
  draw();
}
let linkPickerSeq = 0;

/* ---------------- 编辑物品 ---------------- */
function openDetailEdit(item, opts = {}) {
  const { back = null, base: baseOverride = null, scrollTop = 0, pendingTagText: initPendingTag = '' } = opts;
  const base = baseOverride || {
    name: item.name || '',
    note: item.note || '',
    brand: item.brand || '',
    model: item.model || '',
    price: item.price === null || item.price === undefined ? '' : String(item.price),
    location_id: item.location_id || null,
    tagIds: (item.tags || []).map((t) => String(t.id)),
  };
  const saved = opts._state || null;
  let cur = {
    name: saved ? saved.name : base.name,
    note: saved ? saved.note : base.note,
    brand: saved ? saved.brand : base.brand,
    model: saved ? saved.model : base.model,
    price: saved ? saved.price : base.price,
    location_id: saved ? saved.location_id : base.location_id,
    tagIds: saved ? saved.tagIds.slice() : base.tagIds.slice(),
    pendingTagText: initPendingTag,
    moreOpen: saved ? !!saved.moreOpen : false,
  };
  let moreOpen = !!cur.moreOpen;
  let tagState = null;
  const backToDetail = () => openItemDetail(item.id, { back });
  const snap = () => ({
    name: $('#d-name') ? $('#d-name').value : cur.name,
    note: $('#d-note') ? $('#d-note').value : cur.note,
    brand: $('#d-brand') ? $('#d-brand').value : cur.brand,
    model: $('#d-model') ? $('#d-model').value : cur.model,
    price: $('#d-price') ? $('#d-price').value : cur.price,
    location_id: cur.location_id,
    tagIds: tagState ? tagState.get().map(String) : cur.tagIds,
    pendingTagText: $('.tag-new-input') ? $('.tag-new-input').value : cur.pendingTagText,
    moreOpen: $('#d-more') ? $('#d-more').open : moreOpen,
    scrollTop: $('#sheet-body') ? $('#sheet-body').scrollTop : scrollTop,
  });
  const dirty = () => {
    const s = snap();
    return s.name.trim() !== base.name.trim() ||
      s.note.trim() !== base.note.trim() ||
      s.brand.trim() !== base.brand.trim() ||
      s.model.trim() !== base.model.trim() ||
      String(s.price).trim() !== base.price.trim() ||
      String(s.location_id || '') !== String(base.location_id || '') ||
      JSON.stringify([...s.tagIds].sort()) !== JSON.stringify([...base.tagIds].map(String).sort());
  };
  const reopen = (state) => {
    openDetailEdit(item, { back, base, scrollTop: state.scrollTop, pendingTagText: state.pendingTagText, _state: state });
  };
  openSheet({
    title: `编辑「${esc(item.name)}」`,
    nested: true,
    onDismiss: backToDetail,
    guard: () => (dirty() ? '改了还没保存，确定放弃吗？' : ''),
    scrollTop,
    html: `
      <div class="field">
        <label for="d-name">名字</label>
        <input type="text" id="d-name" value="${esc(cur.name)}" autocomplete="off" maxlength="60">
      </div>
      <div class="field">
        <label for="d-pick-loc">放在哪（挪地方了就改这里）</label>
        <button class="pick-row" id="d-pick-loc" type="button">
          ${locThumb(locById(cur.location_id))}
          <span class="pick-text">${cur.location_id ? esc((locById(cur.location_id) && locById(cur.location_id).path) || item.location_path) : '未定位置'}</span>
          <span class="arrow">${icon('chevron-right', 20)}</span>
        </button>
      </div>
      <details class="more" id="d-more" ${moreOpen ? 'open' : ''}>
        <summary><span>更多信息（品牌 / 型号 / 价格 / 标签 / 备注）</span><span class="more-caret">${icon('chevron-down', 18)}</span></summary>
        <div class="field">
          <label for="d-brand">品牌（选填）</label>
          <input type="text" id="d-brand" value="${esc(cur.brand)}" autocomplete="off" maxlength="60">
        </div>
        <div class="field">
          <label for="d-model">型号（选填）</label>
          <input type="text" id="d-model" value="${esc(cur.model)}" autocomplete="off" maxlength="60">
        </div>
        <div class="field">
          <label for="d-price">价格（元，选填）</label>
          <input type="text" id="d-price" inputmode="decimal" value="${esc(cur.price)}" autocomplete="off" maxlength="10">
        </div>
        <div class="field">
          <label>标签</label>
          <div class="tag-picker" id="d-tags" role="group" aria-label="标签"></div>
        </div>
        <div class="field">
          <label for="d-note">备注（选填）</label>
          <input type="text" id="d-note" value="${esc(cur.note || '')}" autocomplete="off" maxlength="1000">
        </div>
      </details>`,
    foot: `
      <button class="btn btn-ghost" id="d-cancel" type="button">取消</button>
      <button class="btn btn-primary" id="d-save" type="button">保存</button>`,
  });
  tagState = mountTagPicker($('#d-tags'), cur.tagIds || []);
  if (initPendingTag) {
    const ti = $('.tag-new-input');
    if (ti) ti.value = initPendingTag;
  }
  $('#d-more').addEventListener('toggle', () => { moreOpen = $('#d-more').open; });
  $('#d-cancel').addEventListener('click', () => {
    if (dirty() && !confirm('改了还没保存，确定放弃吗？')) return;
    sheetGuard = null;
    backToDetail();
  });
  $('#d-pick-loc').addEventListener('click', () => {
    const keep = snap();
    openLocationPicker({
      currentId: cur.location_id,
      mode: 'pick',
      allowEmpty: true,
      onPick: (id) => { keep.location_id = id || null; reopen(keep); },
      onDismiss: () => reopen(keep),
    });
  });
  $('#d-save').addEventListener('click', async (e) => {
    const root = $('#sheet-body');
    clearFormErrors(root);
    const nameInput = $('#d-name');
    const now = snap();
    if (!now.name.trim()) { setFieldError(nameInput, '名字不能空着'); return; }
    const priceRaw = String(now.price).trim();
    let price = null;
    if (priceRaw !== '') {
      const n = Number(priceRaw);
      if (!Number.isFinite(n) || n < 0 || n > 9999999) {
        setFieldError($('#d-price'), '价格填 0–9999999 之间的数字，比如 5999');
        return;
      }
      price = n;
    }
    await withBusy(e.currentTarget, '保存中…', async () => {
      try {
        await api(`/api/items/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: now.name.trim(),
            note: now.note.trim(),
            brand: now.brand.trim(),
            model: now.model.trim(),
            price,
            tags: tagState.get(),
            location_id: now.location_id ? Number(now.location_id) : null,
          }),
        });
        toast('保存好了');
        await render();
        openItemDetail(item.id, { back });
      } catch (err) {
        toastErr(err);
      }
    });
  });
}

/* ---------------- 家庭账号：建家 / 登录 / 成员管理 ---------------- */
function authBrandHtml() {
  return `<div class="auth-brand"><span class="brand-icon" aria-hidden="true">${icon('house', 18)}</span><span class="brand-name">必忘</span><span class="brand-divider" aria-hidden="true"></span><span class="brand-slogan">你的生活小管家</span></div>`;
}

function permissionSummary(u) {
  if (!u) return '';
  if (u.is_admin) return '管理员 · 可编辑物品 · 可管理位置';
  const parts = [];
  if (u.can_edit_items) parts.push('可编辑物品');
  if (u.can_manage_locations) parts.push('可管理位置');
  return parts.length ? parts.join(' · ') : '可使用和记一件';
}

function paintHeaderUser() {
  const chip = $('#user-chip');
  if (!chip) return;
  if (!me) { chip.hidden = true; return; }
  chip.hidden = false;
  $('#user-avatar').textContent = (me.name || '?').slice(0, 1);
  $('#user-name').textContent = me.name || '';
  chip.setAttribute('aria-label', `账号与成员：${me.name || ''}`);
  chip.onclick = () => openAccountSheet();
}

function handleSessionLost() {
  if (authScreen) return;
  me = null;
  if (sheetOpen) closeSheetProgrammatic();
  stopGraph();
  showLogin().catch(() => {});
}

async function refreshMe() {
  try {
    const info = await api('/api/me');
    authInfo = info;
    homeName = info.home_name || homeName;
    me = info.authed ? info.user : null;
  } catch {
    me = null;
  }
  return me;
}

function openAccountSheet() {
  if (!me) return;
  openSheet({
    title: '账号与成员',
    html: `
      <div class="account-line">
        <span class="member-avatar" aria-hidden="true">${esc((me.name || '?').slice(0, 1))}</span>
        <span class="member-text">
          <b>${esc(me.name)}${me.is_admin ? ' · 管理员' : ''}</b>
          <span>${esc(homeName)} · ${esc(permissionSummary(me))}</span>
        </span>
      </div>
      <div class="more-list">
        ${isAdmin() ? `<button class="more-row" type="button" id="acct-members">
          <span class="more-ic">${icon('house', 22)}</span>
          <span class="more-text"><b>家庭成员</b><span>添加成员、设密码和权限</span></span>
          <span class="more-chev">${icon('chevron-right', 18)}</span>
        </button>` : ''}
        <button class="more-row" type="button" id="acct-switch">
          <span class="more-ic">${icon('log-out', 22)}</span>
          <span class="more-text"><b>切换成员</b><span>退出当前成员，换一位家人使用</span></span>
          <span class="more-chev">${icon('chevron-right', 18)}</span>
        </button>
      </div>`,
    foot: `<button class="btn btn-ghost" id="acct-close" type="button">关闭</button>`,
  });
  $('#acct-close').addEventListener('click', attemptSheetDismiss);
  const memBtn = $('#acct-members');
  if (memBtn) memBtn.addEventListener('click', () => openMembersSheet({ nested: true, onDismiss: () => openAccountSheet() }));
  $('#acct-switch').addEventListener('click', () => doLogout());
}

async function openMembersSheet({ nested = false, onDismiss = null } = {}) {
  let users;
  try {
    users = (await api('/api/users')).users;
  } catch (e) {
    toastErr(e);
    if (e.status === 403) { await refreshMe(); openAccountSheet(); }
    return;
  }
  const rows = users.map((u) => `
    <div class="member-row">
      <button class="member-main" type="button" data-edit-member="${u.id}" aria-label="编辑成员「${esc(u.name)}」">
        <span class="member-avatar" aria-hidden="true">${esc((u.name || '?').slice(0, 1))}</span>
        <span class="member-text">
          <b>${esc(u.name)}${me && u.id === me.id ? '（我）' : ''}</b>
          <span class="member-badges">
            ${u.is_admin ? '<span class="member-badge admin">管理员</span>' : ''}
            ${!u.is_admin && u.can_edit_items ? '<span class="member-badge">可编辑物品</span>' : ''}
            ${!u.is_admin && u.can_manage_locations ? '<span class="member-badge">可管理位置</span>' : ''}
            ${!u.is_admin && !u.can_edit_items && !u.can_manage_locations ? '<span class="member-badge">可使用</span>' : ''}
            ${u.active ? '' : '<span class="member-badge off">已停用</span>'}
          </span>
        </span>
      </button>
      <button class="member-edit" type="button" data-edit-member="${u.id}">编辑</button>
    </div>`).join('');
  openSheet({
    title: '家庭成员',
    nested,
    onDismiss,
    html: `
      <p class="auth-note">所有成员都能查看、搜索、记一件、使用和放回物品。需要改物品信息或管理房间位置时，再给对应权限。</p>
      <div class="member-list">${rows}</div>`,
    foot: `<button class="btn btn-ghost" id="members-close" type="button">${nested ? '返回' : '完成'}</button>
           <button class="btn btn-primary" id="member-add" type="button">${icon('plus', 18)}加成员</button>`,
  });
  $('#members-close').addEventListener('click', attemptSheetDismiss);
  const reopen = () => openMembersSheet({ nested, onDismiss });
  $('#member-add').addEventListener('click', () => openMemberForm(null, { onDone: reopen, onDismiss: reopen }));
  sheet.querySelectorAll('[data-edit-member]').forEach((el) => el.addEventListener('click', () => {
    const u = users.find((x) => String(x.id) === String(el.dataset.editMember));
    if (u) openMemberForm(u, { onDone: reopen, onDismiss: reopen });
  }));
}

function openMemberForm(member, { onDone, onDismiss } = {}) {
  const isEdit = !!member;
  const isSelf = isEdit && me && member.id === me.id;
  const roleAdmin = isEdit ? !!member.is_admin : false;
  const canEdit = isEdit ? !!member.can_edit_items : false;
  const canManage = isEdit ? !!member.can_manage_locations : false;
  const active = isEdit ? !!member.active : true;
  openSheet({
    title: isEdit ? `编辑成员「${esc(member.name)}」` : '添加成员',
    nested: !!isEdit || !!onDismiss,
    onDismiss: onDismiss || null,
    html: `
      <div class="field">
        <label for="mf-name">怎么称呼</label>
        <input type="text" id="mf-name" value="${isEdit ? esc(member.name) : ''}" placeholder="比如：妈妈" autocomplete="off" maxlength="20">
      </div>
      <div class="field">
        <label for="mf-passcode">${isEdit ? '新密码（4-6 位数字，留空不改）' : '密码（4-6 位数字）'}</label>
        <input type="password" id="mf-passcode" class="auth-passcode" inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="${isEdit ? '不改就留空' : '比如 1357'}">
      </div>
      <div class="field">
        <label for="mf-hint">密码提示（选填）</label>
        <input type="text" id="mf-hint" value="${isEdit ? esc(member.hint || '') : ''}" placeholder="比如：生日月份" autocomplete="off" maxlength="40">
      </div>
      <div class="field">
        <label>权限</label>
        <label class="check-row"><input type="checkbox" id="mf-admin" ${roleAdmin ? 'checked' : ''}><span>设为管理员<small>可以管理家庭成员和导出备份，默认拥有全部权限</small></span></label>
        <label class="check-row"><input type="checkbox" id="mf-edit" ${canEdit || roleAdmin ? 'checked' : ''} ${roleAdmin ? 'disabled' : ''}><span>可编辑物品<small>改名字/备注、删到回收站、加减标签、关联物品</small></span></label>
        <label class="check-row"><input type="checkbox" id="mf-loc" ${canManage || roleAdmin ? 'checked' : ''} ${roleAdmin ? 'disabled' : ''}><span>可管理位置<small>新建、改名、删除房间和柜子 / 抽屉</small></span></label>
        <p class="auth-note" style="margin-top:0;">所有成员都可以查看、搜索、记一件、使用和放回物品。</p>
      </div>
      ${isEdit ? `<div class="field">
        <label>账号状态</label>
        <label class="check-row"><input type="checkbox" id="mf-active" ${active ? 'checked' : ''} ${isSelf ? 'disabled' : ''}><span>启用这位成员<small>${isSelf ? '不能停用自己，避免把自己锁在外面' : '停用后不能登录，记过的东西和记录都保留'}</small></span></label>
      </div>` : ''}`,
    foot: `<button class="btn btn-ghost" id="mf-cancel" type="button">取消</button>
           <button class="btn btn-primary" id="mf-save" type="button">保存</button>`,
  });
  const adminCb = $('#mf-admin'), editCb = $('#mf-edit'), locCb = $('#mf-loc');
  const syncAdmin = () => {
    const admin = adminCb.checked;
    editCb.disabled = admin;
    locCb.disabled = admin;
    if (admin) { editCb.checked = true; locCb.checked = true; }
  };
  adminCb.addEventListener('change', syncAdmin);
  $('#mf-cancel').addEventListener('click', () => { if (onDismiss) onDismiss(); else closeSheet(); });
  $('#mf-save').addEventListener('click', async (e) => {
    clearFormErrors($('#sheet-body'));
    const nameInput = $('#mf-name'), passInput = $('#mf-passcode');
    const name = nameInput.value.trim();
    const passcode = passInput.value.trim();
    if (!name) { setFieldError(nameInput, '写下成员怎么称呼'); return; }
    if (!isEdit && !/^\d{4,6}$/.test(passcode)) { setFieldError(passInput, '密码请用 4-6 位数字'); return; }
    if (isEdit && passcode && !/^\d{4,6}$/.test(passcode)) { setFieldError(passInput, '密码请用 4-6 位数字'); return; }
    const payload = {
      name,
      hint: $('#mf-hint').value.trim(),
      role: adminCb.checked ? 'admin' : 'member',
      can_edit_items: adminCb.checked ? true : editCb.checked,
      can_manage_locations: adminCb.checked ? true : locCb.checked,
    };
    if (passcode) payload.passcode = passcode;
    if (isEdit) payload.active = isSelf ? true : $('#mf-active').checked;
    await withBusy(e.currentTarget, '保存中…', async () => {
      try {
        if (isEdit) await api(`/api/users/${member.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        else await api('/api/users', { method: 'POST', body: JSON.stringify(payload) });
        toast(isEdit ? '成员已更新' : `已添加：${name}`);
        if (isSelf) {
          await refreshMe();
          if (!me) { doLogout(); return; }
          paintHeaderUser();
          render().catch(() => {});
        }
        if (onDone) await onDone(); else closeSheetProgrammatic();
      } catch (err) {
        toastErr(err);
      }
    });
  });
}

function showSetup() {
  authScreen = true;
  me = null;
  document.body.classList.add('auth-locked');
  const chip = $('#user-chip');
  if (chip) chip.hidden = true;
  main.classList.remove('loc-tab-main');
  const gate = !!(authInfo && authInfo.app_password_gate);
  main.innerHTML = `<div class="auth-page">
    ${authBrandHtml()}
    <p class="auth-lead">先建一个家，再把家人加进来。以后每人用自己的密码进入，一起记、一起找。</p>
    <div class="auth-card">
      <h2>创建你的家</h2>
      <p class="auth-sub">你是第一位管理员，之后可以添加家庭成员、设置权限。</p>
      <div class="field">
        <label for="setup-home">家 / 仓库的名字</label>
        <input type="text" id="setup-home" value="${esc(homeName || '我的家')}" maxlength="30" autocomplete="off">
      </div>
      <div class="field">
        <label for="setup-name">管理员怎么称呼</label>
        <input type="text" id="setup-name" placeholder="比如：爸爸、妈妈" maxlength="20" autocomplete="off">
      </div>
      <div class="field">
        <label for="setup-passcode">管理员密码（4-6 位数字）</label>
        <input type="password" id="setup-passcode" class="auth-passcode" inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="比如 2580">
      </div>
      <div class="field">
        <label for="setup-hint">密码提示（选填）</label>
        <input type="text" id="setup-hint" placeholder="比如：家里的门牌号" maxlength="40" autocomplete="off">
      </div>
      ${gate ? `<div class="field">
        <label for="setup-legacy">部署时设置的家庭密码</label>
        <input type="password" id="setup-legacy" autocomplete="off" placeholder="APP_PASSWORD">
      </div>` : ''}
      <p class="auth-note">${icon('lock', 13)} 密码只保存在你自己的 NAS 里，用 4-6 位数字就好，方便家里人记。</p>
      <button class="btn btn-primary wide-btn" id="setup-submit" type="button">创建我的家</button>
    </div>
  </div>`;
  $('#setup-submit').addEventListener('click', async (e) => {
    clearFormErrors(main);
    const homeInput = $('#setup-home'), nameInput = $('#setup-name');
    const passInput = $('#setup-passcode'), hintInput = $('#setup-hint'), legacyInput = $('#setup-legacy');
    const payload = {
      home_name: homeInput.value.trim() || '我的家',
      name: nameInput.value.trim(),
      passcode: passInput.value.trim(),
      hint: hintInput.value.trim(),
      legacy_password: legacyInput ? legacyInput.value : '',
    };
    if (!payload.name) { setFieldError(nameInput, '写下管理员怎么称呼'); return; }
    if (!/^\d{4,6}$/.test(payload.passcode)) { setFieldError(passInput, '密码请用 4-6 位数字'); return; }
    await withBusy(e.currentTarget, '创建中…', async () => {
      try {
        const res = await api('/api/setup', { method: 'POST', body: JSON.stringify(payload) });
        me = res.user;
        homeName = res.home_name || payload.home_name;
        authInfo = { ...(authInfo || {}), setup_required: false, authed: true, home_name: homeName, user: me };
        toast('家建好了');
        showSetupMembers();
      } catch (err) {
        toastErr(err);
      }
    });
  });
}

async function showSetupMembers() {
  authScreen = true;
  document.body.classList.add('auth-locked');
  main.innerHTML = `<div class="auth-page">
    ${authBrandHtml()}
    <p class="auth-lead">「${esc(homeName)}」建好了。可以把家人加进来，也可以先跳过，以后在「账号与成员」里再加。</p>
    <div class="auth-card" id="setup-members-card">
      <h2>添加家庭成员</h2>
      <p class="auth-sub">每个人用自己的 4-6 位数字密码进入；都可以查看、记一件、使用和放回。</p>
      <div id="setup-member-list"></div>
      <div class="field">
        <label for="sm-name">怎么称呼</label>
        <input type="text" id="sm-name" maxlength="20" placeholder="比如：妈妈" autocomplete="off">
      </div>
      <div class="field">
        <label for="sm-passcode">密码（4-6 位数字）</label>
        <input type="password" id="sm-passcode" class="auth-passcode" inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="比如 1357">
      </div>
      <div class="field">
        <label for="sm-hint">密码提示（选填）</label>
        <input type="text" id="sm-hint" maxlength="40" placeholder="比如：生日月份" autocomplete="off">
      </div>
      <label class="check-row"><input type="checkbox" id="sm-edit"><span>可编辑物品<small>改名字/备注、删到回收站、加减标签、关联物品</small></span></label>
      <label class="check-row"><input type="checkbox" id="sm-loc"><span>可管理位置<small>新建、改名、删除房间和柜子 / 抽屉</small></span></label>
      <button class="btn btn-outline wide-btn" id="sm-add" type="button" style="margin-top:10px;">${icon('plus', 18)}添加这位成员</button>
      <button class="btn btn-primary wide-btn" id="setup-done" type="button" style="margin-top:10px;">进入首页</button>
    </div>
  </div>`;
  const refreshAdded = async () => {
    let added = [];
    try { added = (await api('/api/users')).users.filter((u) => u.id !== me.id); } catch { added = []; }
    const list = $('#setup-member-list');
    if (!list) return;
    list.innerHTML = added.length ? `<div class="member-list">${added.map((u) => `
      <div class="member-row">
        <span class="member-avatar" aria-hidden="true">${esc((u.name || '?').slice(0, 1))}</span>
        <span class="member-text"><b>${esc(u.name)}</b>
        <span class="member-badges">
          ${u.can_edit_items ? '<span class="member-badge">可编辑物品</span>' : ''}
          ${u.can_manage_locations ? '<span class="member-badge">可管理位置</span>' : ''}
          ${!u.can_edit_items && !u.can_manage_locations ? '<span class="member-badge">可使用</span>' : ''}
        </span></span>
      </div>`).join('')}</div>` : '';
  };
  await refreshAdded();
  $('#sm-add').addEventListener('click', async (e) => {
    clearFormErrors($('#setup-members-card'));
    const nameInput = $('#sm-name'), passInput = $('#sm-passcode');
    const payload = {
      name: nameInput.value.trim(),
      passcode: passInput.value.trim(),
      hint: $('#sm-hint').value.trim(),
      role: 'member',
      can_edit_items: $('#sm-edit').checked,
      can_manage_locations: $('#sm-loc').checked,
    };
    if (!payload.name) { setFieldError(nameInput, '写下成员怎么称呼'); return; }
    if (!/^\d{4,6}$/.test(payload.passcode)) { setFieldError(passInput, '密码请用 4-6 位数字'); return; }
    await withBusy(e.currentTarget, '添加中…', async () => {
      try {
        await api('/api/users', { method: 'POST', body: JSON.stringify(payload) });
        toast(`已添加：${payload.name}`);
        nameInput.value = ''; passInput.value = ''; $('#sm-hint').value = '';
        $('#sm-edit').checked = false; $('#sm-loc').checked = false;
        await refreshAdded();
      } catch (err) {
        toastErr(err);
      }
    });
  });
  $('#setup-done').addEventListener('click', () => startApp());
}

async function showLogin() {
  authScreen = true;
  me = null;
  document.body.classList.add('auth-locked');
  const chip = $('#user-chip');
  if (chip) chip.hidden = true;
  main.classList.remove('loc-tab-main');
  let data;
  try {
    data = await api('/api/auth/members');
  } catch (e) {
    main.innerHTML = emptyHtml({
      iconName: 'triangle-alert',
      title: '连不上服务',
      desc: esc(e.message || '请检查服务有没有启动'),
      actions: `<button class="btn btn-primary" id="boot-retry" type="button">重试</button>`,
    });
    const retry = $('#boot-retry');
    if (retry) retry.addEventListener('click', () => location.reload());
    return;
  }
  if (data.setup_required) {
    try { authInfo = await api('/api/me'); } catch { authInfo = null; }
    return showSetup();
  }
  homeName = data.home_name || homeName;
  const members = data.members || [];
  main.innerHTML = `<div class="auth-page" id="login-page">
    ${authBrandHtml()}
    <p class="auth-lead">${esc(homeName)} · 选一位成员，输入自己的密码。</p>
    <div class="auth-card" id="login-card"></div>
  </div>`;
  const card = $('#login-card');
  const paintList = () => {
    card.innerHTML = `<h2>谁在用？</h2>
      <p class="auth-sub">每位家人有自己的密码，东西大家一起看、一起记。</p>
      ${members.length ? `<div class="auth-members">${members.map((m) => `
        <button class="auth-member" type="button" data-member-id="${m.id}">
          <span class="auth-avatar" aria-hidden="true">${esc((m.name || '?').slice(0, 1))}</span>
          <span class="auth-member-text"><b>${esc(m.name)}</b><span>${m.hint ? '有密码提示' : '点击输入密码'}</span></span>
          <span class="more-chev" aria-hidden="true">${icon('chevron-right', 18)}</span>
        </button>`).join('')}</div>` : '<div class="auth-hint">还没有可用的成员，请管理员在「账号与成员」里添加或启用成员。</div>'}`;
    card.querySelectorAll('[data-member-id]').forEach((el) => el.addEventListener('click', () => {
      const m = members.find((x) => String(x.id) === String(el.dataset.memberId));
      if (m) paintPass(m);
    }));
  };
  const paintPass = (m) => {
    card.innerHTML = `
      <button class="auth-back" id="auth-back" type="button">${icon('arrow-left', 18)}换个成员</button>
      <div class="auth-who">
        <span class="auth-avatar" aria-hidden="true">${esc((m.name || '?').slice(0, 1))}</span>
        <div><b>${esc(m.name)}</b><span>${esc(homeName)}</span></div>
      </div>
      ${m.hint
        ? `<div class="auth-hint">${icon('key-round', 15)} 密码提示：${esc(m.hint)}</div>`
        : '<div class="auth-hint">没有设置密码提示，想想自己设的 4-6 位数字。</div>'}
      <div class="field">
        <label class="sr-only" for="login-passcode">密码</label>
        <input class="auth-passcode" id="login-passcode" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="输入密码">
      </div>
      <button class="btn btn-primary wide-btn" id="login-submit" type="button">进入</button>`;
    const input = $('#login-passcode');
    const btn = $('#login-submit');
    $('#auth-back').addEventListener('click', paintList);
    input.focus();
    const submit = async () => {
      if (btn.disabled) return;
      clearFormErrors(card);
      const passcode = input.value.trim();
      if (!/^\d{4,6}$/.test(passcode)) { setFieldError(input, '请输入 4-6 位数字密码'); return; }
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.textContent = '进入中…';
      try {
        const res = await api('/api/login', { method: 'POST', body: JSON.stringify({ user_id: m.id, passcode }) });
        me = res.user;
        homeName = res.home_name || homeName;
        authInfo = { ...(authInfo || {}), authed: true, user: me, home_name: homeName, setup_required: false };
        toast(`你好，${me.name}`);
        startApp();
      } catch (e) {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
        btn.textContent = '进入';
        input.value = '';
        setFieldError(input, e.message || '密码不对，再试试');
      }
    };
    btn.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  };
  paintList();
}

async function doLogout() {
  try { await api('/api/logout', { method: 'POST', body: '{}' }); } catch {}
  me = null;
  if (sheetOpen) closeSheetProgrammatic();
  stopGraph();
  await showLogin();
}

async function startApp() {
  authScreen = false;
  document.body.classList.remove('auth-locked');
  if (!me) { await showLogin(); return; }
  paintHeaderUser();
  const params = new URLSearchParams(location.search);
  const tab = params.get('tab');
  if (VALID_TABS.includes(tab)) currentTab = tab;
  const q = params.get('q');
  if (q) searchEl.value = q;
  if (!appBound) {
    appBound = true;
    bindTabClicks();
    $('#btn-add').addEventListener('click', () => openAdd());
  }
  syncTabs();
  updateAddBtn();
  const wantAdd = location.hash === '#add';
  updateUrl(false);
  await render();
  if (wantAdd) openAdd();
}

/* ---------------- 启动 ---------------- */
async function initAuth() {
  try {
    authInfo = await api('/api/me');
    homeName = authInfo.home_name || '我的家';
    if (authInfo.setup_required) return showSetup();
    if (!authInfo.authed) return showLogin();
    me = authInfo.user;
    return startApp();
  } catch (e) {
    document.body.classList.add('auth-locked');
    main.innerHTML = emptyHtml({
      iconName: 'triangle-alert',
      title: '连不上服务',
      desc: esc(e.message || '请检查服务有没有启动'),
      actions: `<button class="btn btn-primary" id="boot-retry" type="button">重试</button>`,
    });
    const retry = $('#boot-retry');
    if (retry) retry.addEventListener('click', () => location.reload());
  }
}

initAuth();
