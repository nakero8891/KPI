'use strict';

const state = {
  user: null,
  departments: [],
  taskGroups: [],
  staff: [],
  tasks: [],
  today: '',
  activeTab: 'tasks',
  confirmQueueFilter: 'pending',
  adminMode: null,
  adminEditId: null,
  adminDepartments: [],
  adminStaff: [],
  adminStaffYear: ''
};

const SOURCE_CONFIG = {
  bo_nganh_tw:  { label: 'Bộ, ngành TW',  badge: 'bg-purple-100 text-purple-800 border-purple-200', dot: 'bg-purple-600' },
  ubnd_tinh:    { label: 'UBND tỉnh',     badge: 'bg-orange-100 text-orange-800 border-orange-200', dot: 'bg-orange-600' },
  so_nganh:     { label: 'Sở, ngành giao',badge: 'bg-blue-100 text-blue-800 border-blue-200',       dot: 'bg-blue-600' },
  vps_noi_bo:   { label: 'Nội bộ VPS',    badge: 'bg-slate-200 text-slate-800 border-slate-300',    dot: 'bg-slate-600' },
  phong_noi_bo: { label: 'Nội bộ phòng',  badge: 'bg-slate-100 text-slate-700 border-slate-300',    dot: 'bg-slate-500' }
};

const STATUS_CONFIG = {
  chua_thuc_hien: { label: 'Chưa thực hiện',   badge: 'bg-slate-100 text-slate-700 border-slate-300' },
  dang_thuc_hien: { label: 'Đang thực hiện',   badge: 'bg-sky-100 text-sky-800 border-sky-200' },
  cho_xac_nhan:   { label: 'Chờ VPS xác nhận', badge: 'bg-purple-100 text-purple-800 border-purple-300' },
  hoan_thanh:     { label: 'Hoàn thành',       badge: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  qua_han:        { label: 'Quá hạn',          badge: 'bg-rose-100 text-rose-800 border-rose-200' }
};

const TONE_CLASS = {
  neutral: 'bg-slate-100 text-slate-600 border-slate-200',
  info:    'bg-sky-50 text-sky-800 border-sky-200',
  warning: 'bg-amber-50 text-amber-800 border-amber-300 font-semibold',
  danger:  'bg-rose-100 text-rose-800 border-rose-300 font-bold',
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  pending: 'bg-purple-50 text-purple-800 border-purple-300 font-semibold'
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtDateVN(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function addMonthsClampClient(iso, months) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const total = (y * 12 + (m - 1)) + months;
  const ty = Math.floor(total / 12);
  const tm = ((total % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${ty}-${String(tm + 1).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
}

async function api(url, options = {}) {
  const opts = {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  };
  if (opts.body && typeof opts.body !== 'string') {
    opts.body = JSON.stringify(opts.body);
  }
  const resp = await fetch(url, opts);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (resp.status === 401 && url !== '/api/auth/login') {
      showLoginScreen();
    }
    throw new Error(data.error || `Lỗi ${resp.status}`);
  }
  return data;
}

function showToast(msg, type = 'success') {
  const box = document.getElementById('toastContainer');
  const el = document.createElement('div');
  const cls = type === 'error'
    ? 'bg-rose-700 border-rose-600 text-white'
    : type === 'info'
      ? 'bg-slate-800 border-slate-700 text-white'
      : 'bg-emerald-700 border-emerald-600 text-white';
  el.className = `${cls} border px-4 py-2.5 rounded-xl shadow-lg text-xs font-medium flex items-center gap-2 pointer-events-auto transition-opacity`;
  el.innerHTML = `<i class="fa-solid ${type === 'error' ? 'fa-circle-exclamation' : 'fa-circle-check'}"></i><span>${esc(msg)}</span>`;
  box.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 3400);
}

function openModal(id) { document.getElementById(id)?.classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id)?.classList.add('hidden'); }

// =========================================================================
// AUTH & BOOTSTRAP
// =========================================================================
function showLoginScreen() {
  state.user = null;
  document.getElementById('loginScreen').classList.remove('hidden');
  document.getElementById('appShell').classList.add('hidden');
}

function showAppShell() {
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');
}

function initTrackingYear(centerYear) {
  const sel = document.getElementById('headerTrackingYear');
  if (!sel) return;
  const fallbackYear = state.today ? Number(state.today.slice(0, 4)) : new Date().getFullYear();
  const baseYear = Number(centerYear) || (sel.value ? Number(sel.value) : fallbackYear);
  const years = [baseYear - 1, baseYear, baseYear + 1];
  sel.innerHTML = years.map((y) => `<option value="${y}">${y}</option>`).join('');
  sel.value = String(baseYear);
}

function getTrackingYear() {
  const sel = document.getElementById('headerTrackingYear');
  if (sel && sel.value) return sel.value;
  return state.today ? state.today.slice(0, 4) : String(new Date().getFullYear());
}

async function bootstrap() {
  try {
    const meta = await api('/api/meta');
    state.user = meta.user;
    state.departments = meta.departments;
    state.taskGroups = meta.task_groups;
    state.staff = meta.staff;
    state.today = meta.today;
    initTrackingYear();
    setupRoleUI();
    showAppShell();
    await switchTab('tasks');
  } catch {
    showLoginScreen();
  }
}

function setupRoleUI() {
  const u = state.user;
  const isVps = u.role === 'VPS';
  document.getElementById('headerUserName').textContent = u.display_name;
  document.getElementById('headerUserRole').textContent = isVps ? 'Quản trị • Văn phòng Sở' : `Tài khoản đơn vị (${u.department_short_name})`;

  document.getElementById('navConfirmTab').classList.toggle('hidden', !isVps);
  document.getElementById('navAdminTab').classList.toggle('hidden', !isVps);
  document.getElementById('deptFilterContainer').classList.toggle('hidden', !isVps);
  document.getElementById('vpsInternalToggleWrap').classList.toggle('hidden', !isVps);

  if (isVps) {
    document.getElementById('roleDescriptionText').innerHTML =
      'Tài khoản <strong>Văn phòng Sở</strong>: Quản trị hệ thống, giao nhiệm vụ cho các phòng, xác nhận hoàn thành và quản lý nhiệm vụ nội bộ VPS (không nhìn thấy nhiệm vụ nội bộ của các phòng).';
    document.getElementById('roleBadgeScope').textContent = 'Phạm vi: Nhiệm vụ VPS giao & Nội bộ VPS';
    document.getElementById('btnAddTaskLabel').textContent = 'Giao nhiệm vụ mới';
    document.getElementById('mainPanelTitle').innerHTML = '<i class="fa-solid fa-table-list text-blue-700"></i><span>DANH SÁCH NHIỆM VỤ VĂN PHÒNG SỞ QUẢN LÝ</span>';
  } else {
    document.getElementById('roleDescriptionText').innerHTML =
      `Tài khoản <strong>${esc(u.department_name)}</strong>: Tiếp nhận nhiệm vụ VPS giao, tự tạo/quản lý nhiệm vụ của phòng (đủ các nguồn giao), phân công 01 chủ trì &amp; nhiều người phối hợp.`;
    document.getElementById('roleBadgeScope').textContent = `Phạm vi: ${u.department_name}`;
    document.getElementById('btnAddTaskLabel').textContent = 'Thêm nhiệm vụ mới';
    document.getElementById('mainPanelTitle').innerHTML = `<span>DANH SÁCH NHIỆM VỤ — ${esc(u.department_name.toUpperCase())}</span>`;
  }

  // Populate filterDept
  const fDept = document.getElementById('filterDept');
  fDept.innerHTML = '<option value="">-- Tất cả các phòng --</option>' +
    state.departments.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('');

  // Populate filterSource phù hợp quyền
  const fSrc = document.getElementById('filterSource');
  fSrc.innerHTML = isVps
    ? `<option value="">-- Tất cả nguồn --</option>
       <option value="bo_nganh_tw">Bộ, ngành TW</option>
       <option value="ubnd_tinh">UBND tỉnh</option>
       <option value="so_nganh">Sở, ngành giao</option>
       <option value="vps_noi_bo">Nội bộ VPS</option>`
    : `<option value="">-- Tất cả nguồn --</option>
       <option value="bo_nganh_tw">Bộ, ngành TW</option>
       <option value="ubnd_tinh">UBND tỉnh</option>
       <option value="so_nganh">Sở, ngành giao</option>
       <option value="phong_noi_bo">Nội bộ phòng</option>`;
}

document.getElementById('formLogin').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('loginError');
  errEl.classList.add('hidden');
  try {
    await api('/api/auth/login', {
      method: 'POST',
      body: {
        username: document.getElementById('loginUsername').value.trim(),
        password: document.getElementById('loginPassword').value
      }
    });
    document.getElementById('loginPassword').value = '';
    await bootstrap();
    showToast('Đăng nhập thành công!');
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  }
});

async function handleLogout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
  showLoginScreen();
  showToast('Đã đăng xuất khỏi hệ thống.', 'info');
}

document.getElementById('formChangePassword').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/auth/change-password', {
      method: 'POST',
      body: {
        old_password: document.getElementById('oldPassword').value,
        new_password: document.getElementById('newPassword').value
      }
    });
    document.getElementById('formChangePassword').reset();
    closeModal('modalChangePassword');
    showToast('Đã đổi mật khẩu thành công!');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// =========================================================================
// TAB NAVIGATION
// =========================================================================
function switchTab(tab) {
  const isVps = state.user && state.user.role === 'VPS';
  if (!isVps && (tab === 'confirmations' || tab === 'admin')) {
    tab = 'tasks';
  }
  state.activeTab = tab;
  ['tasks', 'confirmations', 'kpi', 'reports', 'admin'].forEach((t) => {
    const el = document.getElementById(`tab-${t}`);
    if (el) el.classList.toggle('hidden', t !== tab);
  });
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    const active = btn.dataset.tab === tab;
    const shouldHide = !isVps && (btn.dataset.tab === 'confirmations' || btn.dataset.tab === 'admin');
    btn.className = `nav-tab px-3 py-1.5 rounded-lg text-xs transition cursor-pointer${active ? ' is-active' : ''}${shouldHide ? ' hidden' : ''}`;
  });
  if (tab === 'tasks') return loadTasks();
  if (tab === 'confirmations') return loadConfirmQueue(state.confirmQueueFilter);
  if (tab === 'kpi' && typeof window.loadKpiTab === 'function') return window.loadKpiTab();
  if (tab === 'reports') return loadReports();
  if (tab === 'admin') return loadAdminData();
}

// =========================================================================
// TASKS QUERY & RENDER
// =========================================================================
function buildTaskQueryParams() {
  const params = new URLSearchParams();
  params.set('progress', document.getElementById('filterProgress').value);
  params.set('period_type', document.getElementById('filterPeriodType').value);
  const pv = document.getElementById('filterPeriodVal').value;
  if (pv) params.set('period_val', pv);
  params.set('year', getTrackingYear());
  const src = document.getElementById('filterSource').value;
  if (src) params.set('source_type', src);
  if (state.user.role === 'VPS') {
    const d = document.getElementById('filterDept').value;
    if (d) params.set('department_id', d);
    params.set('include_vps_internal', document.getElementById('toggleVpsInternal').checked ? 'true' : 'false');
  }
  const kw = document.getElementById('filterKeyword').value.trim();
  if (kw) params.set('keyword', kw);
  return params;
}

async function loadTasks() {
  const params = buildTaskQueryParams();
  const data = await api(`/api/tasks?${params.toString()}`);
  state.tasks = data.tasks;
  state.today = data.today;

  const k = data.kpi;
  document.getElementById('kpiTotal').textContent = k.total;
  document.getElementById('kpiDoing').textContent = k.in_progress;
  document.getElementById('kpiPendingBadge').textContent = `${k.pending_confirm} chờ XN`;
  document.getElementById('kpiLate').textContent = k.overdue;
  document.getElementById('kpiDone').textContent = k.completed;
  document.getElementById('kpiDoneRate').textContent = `${k.completion_rate}%`;
  document.getElementById('kpiDoneDetail').textContent = `Đúng hạn: ${k.completed_ontime} • Trễ: ${k.completed_late}`;
  if (state.user.role === 'VPS') {
    document.getElementById('navPendingBadge').textContent = k.pending_confirm;
  }

  renderTasksTable();
  applyColumnVisibility();
}

function renderTasksTable() {
  const tbody = document.getElementById('tasksTableBody');
  const list = state.tasks;
  if (!list.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="13" class="py-10 text-center text-slate-400">
          <i class="fa-regular fa-folder-open text-3xl mb-2 block text-slate-300"></i>
          <p class="font-medium text-slate-500">Không có nhiệm vụ nào phù hợp với điều kiện lọc hiện tại.</p>
        </td>
      </tr>`;
    document.getElementById('tableFooterInfo').textContent = 'Hiển thị 0 nhiệm vụ';
    return;
  }

  const isVps = state.user.role === 'VPS';
  tbody.innerHTML = list.map((t, idx) => {
    const src = SOURCE_CONFIG[t.source_type] || SOURCE_CONFIG.so_nganh;
    const st = STATUS_CONFIG[t.computed_status] || STATUS_CONFIG.chua_thuc_hien;
    const toneCls = TONE_CLASS[t.progress_tone] || TONE_CLASS.neutral;

    const isOwnerDept = Number(t.owner_department_id) === Number(state.user.department_id);
    const isCoordDeptView = !isVps && !isOwnerDept;
    const canEditOrig = isVps ? t.created_by_role === 'VPS' : (t.created_by_role === 'DEPARTMENT' && isOwnerDept);
    const canAssignOrRes = isOwnerDept;
    const canVpsConfirm = isVps && t.requires_vps_confirmation && t.confirmation_status === 'pending';
    const canVpsReviewApproved = isVps && t.requires_vps_confirmation && t.confirmation_status === 'approved';

    const leadHtml = t.lead
      ? `<span class="font-medium text-slate-800">${esc(t.lead.full_name)}</span><span class="block text-[10px] text-slate-400">${esc(t.lead.position)}</span>`
      : `<span class="italic text-slate-400 text-[11px]">Chưa phân công</span>`;

    const coordHtml = (t.coordinators && t.coordinators.length)
      ? t.coordinators.map((c) => `
          <div class="mb-1 last:mb-0 text-[11px] bg-amber-50/70 border border-amber-200/80 rounded px-1.5 py-0.5">
            <span class="font-semibold text-slate-800">${esc(c.full_name)}</span>
            ${c.is_completed ? '<span class="text-emerald-700 font-bold ml-1">✓</span>' : ''}
            ${c.due_date ? `<span class="text-[10px] text-slate-500 block">Hạn: ${fmtDateVN(c.due_date)}</span>` : ''}
          </div>`).join('')
      : '<span class="text-slate-300 text-[11px]">—</span>';

    const coordDeptsHtml = (t.coordinating_departments && t.coordinating_departments.length)
      ? `<div class="mt-1 text-[10px] text-indigo-700 bg-indigo-50/80 border border-indigo-200 rounded px-1.5 py-0.5"><strong>PH:</strong> ${esc(t.coordinating_departments.map((d) => d.short_name || d.name).join(', '))}</div>`
      : '';

    const coordRoleBadge = isCoordDeptView
      ? '<span class="inline-block mt-1 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-semibold">Đơn vị phối hợp</span>'
      : '';

    const recBadge = t.recurrence_id
      ? `<span class="inline-flex items-center gap-1 text-[10px] bg-indigo-50 text-indigo-700 border border-indigo-200 px-1.5 py-0.2 rounded mt-0.5">↻ ${t.recurrence_frequency === 'quarterly' ? 'Quý' : 'Tháng'} K${t.recurrence_index || 1}</span>`
      : '';

    const resultBox = t.result_content
      ? `<div class="mt-1.5 text-[11px] text-emerald-800 bg-emerald-50/70 border border-emerald-200/80 rounded-md px-2 py-1">
           <strong>KQ:</strong> ${esc(t.result_content)}
         </div>` : '';

    const revBox = t.confirmation_status === 'revision_requested' && t.confirmation_note
      ? `<div class="mt-1 text-[11px] text-rose-800 bg-rose-50 border border-rose-200 rounded-md px-2 py-1">
           <strong>VPS yêu cầu bổ sung:</strong> ${esc(t.confirmation_note)}
         </div>` : '';

    return `
      <tr class="hover:bg-blue-50/30 transition align-top">
        <td class="py-3 px-2.5 text-center font-semibold text-slate-500">${idx + 1}</td>
        <td class="py-3 px-2.5">
          <span class="font-bold text-slate-800 block">${esc(t.task_code)}</span>
          <span class="text-[10px] text-slate-400 block">Giao: ${fmtDateVN(t.start_date)}</span>
          ${recBadge}
        </td>
        <td class="py-3 px-2.5">
          <p class="font-medium text-slate-800 leading-snug">${esc(t.title)}</p>
          ${resultBox}${revBox}
        </td>
        <td class="py-3 px-2.5">
          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${src.badge}">
            <span class="w-1.5 h-1.5 rounded-full ${src.dot}"></span>${src.label}
          </span>
        </td>
        <td class="py-3 px-2.5 font-medium text-slate-700">${esc(t.owner_department_name)}${coordDeptsHtml}${coordRoleBadge}</td>
        <td class="py-3 px-2.5">${leadHtml}</td>
        <td class="py-3 px-2.5 col-coordinators">${coordHtml}</td>
        <td class="py-3 px-2.5 whitespace-nowrap">
          ${t.no_deadline ? '<span class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px]">Không hạn</span>' : `<span class="font-semibold text-slate-800">${fmtDateVN(t.due_date)}</span>`}
        </td>
        <td class="py-3 px-2.5 text-center">
          <span class="inline-block px-2 py-1 rounded-lg text-[11px] border ${toneCls}">${esc(t.progress_label)}</span>
        </td>
        <td class="py-3 px-2.5 text-center">
          <span class="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold border ${st.badge}">${st.label}</span>
        </td>
        <td class="py-3 px-2.5 text-center whitespace-nowrap col-completed_date">
          ${t.completion_date ? fmtDateVN(t.completion_date) : '<span class="text-slate-300">—</span>'}
        </td>
        <td class="py-3 px-2.5 col-note text-[11px] text-slate-600">${esc(t.note || '')}</td>
        <td class="py-3 px-2.5 no-print">
          <div class="flex flex-col gap-1 w-24 mx-auto">
            <button type="button" onclick="openResultModal(${t.id})" class="w-full px-2 py-1 ${canVpsConfirm ? 'bg-purple-600 hover:bg-purple-700' : canVpsReviewApproved ? 'bg-indigo-600 hover:bg-indigo-700' : isCoordDeptView ? 'bg-slate-600 hover:bg-slate-700' : 'bg-amber-500 hover:bg-amber-600'} text-white rounded text-[11px] font-semibold cursor-pointer">
              ${canVpsConfirm ? 'Xác nhận' : canVpsReviewApproved ? 'Xem / Trả về' : isCoordDeptView ? 'Chi tiết' : 'Kết quả'}
            </button>
            ${canAssignOrRes ? `<button type="button" onclick="openAssignModal(${t.id})" class="w-full px-2 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded text-[11px] font-semibold cursor-pointer">Phân công</button>` : ''}
            ${canEditOrig ? `<button type="button" onclick="openEditTaskModal(${t.id})" class="w-full px-2 py-1 bg-slate-600 hover:bg-slate-700 text-white rounded text-[11px] font-semibold cursor-pointer">Sửa</button>` : ''}
            ${!isCoordDeptView ? `<button type="button" onclick="openCloneModal(${t.id})" class="w-full px-2 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-[11px] font-semibold cursor-pointer">Nhân bản</button>` : ''}
            ${canEditOrig ? `<button type="button" onclick="deleteTask(${t.id}, '${esc(t.task_code)}')" class="w-full px-2 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded text-[11px] font-semibold cursor-pointer">Xóa</button>` : ''}
          </div>
        </td>
      </tr>`;
  }).join('');

  document.getElementById('tableFooterInfo').textContent = `Hiển thị ${list.length} nhiệm vụ (Cập nhật ngày ${fmtDateVN(state.today)})`;
}

function applyColumnVisibility() {
  document.querySelectorAll('.col-toggle').forEach((cb) => {
    const col = cb.dataset.col;
    document.querySelectorAll(`.col-${col}`).forEach((el) => {
      el.classList.toggle('hidden', !cb.checked);
    });
  });
}

function quickFilterProgress(val) {
  document.getElementById('filterProgress').value = val;
  loadTasks();
}

function resetFilters() {
  document.getElementById('filterProgress').value = 'chua_hoan_thanh';
  document.getElementById('filterPeriodType').value = 'all';
  document.getElementById('filterPeriodType').dispatchEvent(new Event('change'));
  document.getElementById('filterSource').value = '';
  document.getElementById('filterDept').value = '';
  document.getElementById('filterKeyword').value = '';
  document.getElementById('toggleVpsInternal').checked = true;
  loadTasks();
}

// =========================================================================
// ADD / EDIT TASK MODAL + RECURRENCE + iOFFICE PARSER
// =========================================================================
function populateTaskFormDropdowns() {
  const isVps = state.user.role === 'VPS';
  const srcEl = document.getElementById('taskSource');
  srcEl.innerHTML = isVps
    ? `<option value="bo_nganh_tw">Bộ, ngành TW (VPS giao phòng)</option>
       <option value="ubnd_tinh">UBND tỉnh (VPS giao phòng)</option>
       <option value="so_nganh" selected>Sở, ngành giao (VPS giao phòng)</option>
       <option value="vps_noi_bo">Nhiệm vụ nội bộ Văn phòng Sở</option>`
    : `<option value="bo_nganh_tw">Bộ, ngành TW</option>
       <option value="ubnd_tinh">UBND tỉnh</option>
       <option value="so_nganh">Sở, ngành giao</option>
       <option value="phong_noi_bo" selected>Nội bộ phòng</option>`;

  const deptEl = document.getElementById('taskDept');
  deptEl.innerHTML = state.departments.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('');
  deptEl.disabled = false;
  document.getElementById('taskDeptField').classList.toggle('hidden', !isVps);

  const grpEl = document.getElementById('taskGroup');
  grpEl.innerHTML = '<option value="">-- Chọn nhóm nhiệm vụ --</option>' +
    state.taskGroups.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join('');

  document.getElementById('taskInlineLeadStaff').innerHTML = staffOptionsHtml('');
  document.getElementById('taskInlineLeadDue').value = '';
  state.inlineCoordMetaMap = new Map();
  renderCoordStaffCheckboxes('taskInlineCoordList', 'taskInlineLeadStaff', 'taskInlineCoordsSelectAll', []);
  renderCoordDeptsCheckboxes([]);
  syncTaskFormDynamicSections();
}

function renderCoordDeptsCheckboxes(selectedIds = []) {
  const ownerId = Number(document.getElementById('taskDept').value || 0);
  const selSet = new Set((selectedIds || []).map(Number));
  const wrap = document.getElementById('taskCoordDeptsList');
  wrap.innerHTML = state.departments.map((d) => {
    const isOwner = Number(d.id) === ownerId;
    const checked = !isOwner && selSet.has(Number(d.id));
    return `
      <label class="inline-flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-lg border ${isOwner ? 'bg-slate-100 text-slate-400 border-slate-200' : 'bg-white text-slate-700 border-slate-200 cursor-pointer hover:bg-blue-50/50'}">
        <input type="checkbox" class="coord-dept-cb cursor-pointer" value="${d.id}" ${checked ? 'checked' : ''} ${isOwner ? 'disabled' : ''} />
        <span>${esc(d.name)}${isOwner ? ' (Chủ trì)' : ''}</span>
      </label>`;
  }).join('');
  syncCoordDeptsSelectAllState();
}

function syncCoordDeptsSelectAllState() {
  const cbs = Array.from(document.querySelectorAll('#taskCoordDeptsList .coord-dept-cb:not(:disabled)'));
  const allChecked = cbs.length > 0 && cbs.every((cb) => cb.checked);
  const selectAllEl = document.getElementById('taskCoordDeptsSelectAll');
  if (selectAllEl) selectAllEl.checked = allChecked;
}

function getCurrentDeptStaff() {
  const deptStaff = state.staff.filter((s) => Number(s.department_id) === Number(state.user.department_id));
  return deptStaff.length ? deptStaff : state.staff;
}

function renderCoordStaffCheckboxes(containerId, leadSelectId, selectAllId, selectedIds = []) {
  const leadId = Number(document.getElementById(leadSelectId)?.value || 0);
  const selSet = new Set((selectedIds || []).map(Number));
  const wrap = document.getElementById(containerId);
  const list = getCurrentDeptStaff();
  wrap.innerHTML = list.map((s) => {
    const isLead = leadId > 0 && Number(s.id) === leadId;
    const checked = !isLead && selSet.has(Number(s.id));
    return `
      <label class="inline-flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-lg border ${isLead ? 'bg-slate-100 text-slate-400 border-slate-200' : 'bg-white text-slate-700 border-slate-200 cursor-pointer hover:bg-amber-50/60'}">
        <input type="checkbox" class="coord-staff-cb cursor-pointer" value="${s.id}" ${checked ? 'checked' : ''} ${isLead ? 'disabled' : ''} />
        <span>${esc(s.full_name)} <span class="text-[10px] text-slate-400">(${esc(s.position)})</span>${isLead ? ' (Chủ trì)' : ''}</span>
      </label>`;
  }).join('') || '<span class="text-[11px] text-slate-400 italic">Chưa có danh sách công chức.</span>';
  syncCoordStaffSelectAllState(containerId, selectAllId);
}

function syncCoordStaffSelectAllState(containerId, selectAllId) {
  const cbs = Array.from(document.querySelectorAll(`#${containerId} .coord-staff-cb:not(:disabled)`));
  const allChecked = cbs.length > 0 && cbs.every((cb) => cb.checked);
  const selectAllEl = document.getElementById(selectAllId);
  if (selectAllEl) selectAllEl.checked = allChecked;
}

function syncTaskFormDynamicSections() {
  if (!state.user) return;
  const isVps = state.user.role === 'VPS';
  const srcVal = document.getElementById('taskSource').value;
  const deptEl = document.getElementById('taskDept');

  const grpField = document.getElementById('taskGroupField');
  const grpOtherNote = document.getElementById('taskGroupOtherDeptNote');
  if (isVps) {
    const isVpsInternal = srcVal === 'vps_noi_bo';
    deptEl.disabled = isVpsInternal;
    if (isVpsInternal) deptEl.value = state.user.department_id;
    const isOwnedByVps = isVpsInternal || Number(deptEl.value) === Number(state.user.department_id);
    document.getElementById('taskInlineAssignSection').classList.toggle('hidden', !isOwnedByVps);
    document.getElementById('taskCoordDeptsSection').classList.toggle('hidden', isVpsInternal);
    if (grpField) grpField.classList.toggle('hidden', !isOwnedByVps);
    if (grpOtherNote) grpOtherNote.classList.toggle('hidden', isOwnedByVps);
  } else {
    document.getElementById('taskCoordDeptsSection').classList.add('hidden');
    document.getElementById('taskInlineAssignSection').classList.remove('hidden');
    if (grpField) grpField.classList.remove('hidden');
    if (grpOtherNote) grpOtherNote.classList.add('hidden');
  }
}

function setNoDeadlineUI(checked) {
  const cb = document.getElementById('taskNoDeadline');
  const due = document.getElementById('taskDueDate');
  cb.checked = checked;
  due.disabled = checked;
  due.required = !checked;
  document.getElementById('dueReqMark').classList.toggle('hidden', checked);
  if (checked) {
    due.value = '';
    document.getElementById('recEnabled').checked = false;
    document.getElementById('recOptions').classList.add('hidden');
  }
}

function updateRecurrencePreview() {
  const wrap = document.getElementById('recPreviewList');
  if (!document.getElementById('recEnabled').checked) { wrap.innerHTML = ''; return; }
  const firstDue = document.getElementById('taskDueDate').value;
  const freq = document.getElementById('recFrequency').value;
  const count = Math.min(24, Math.max(1, parseInt(document.getElementById('recCount').value || '4', 10)));
  const endDate = document.getElementById('recEndDate').value;
  if (!firstDue) {
    wrap.innerHTML = '<span class="text-amber-700">Hãy chọn Hạn hoàn thành kỳ đầu tiên.</span>';
    return;
  }
  const step = freq === 'quarterly' ? 3 : 1;
  const items = [];
  for (let i = 0; i < count; i++) {
    const dt = i === 0 ? firstDue : addMonthsClampClient(firstDue, i * step);
    if (endDate && dt > endDate) break;
    items.push(`<span class="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 font-semibold">Kỳ ${i + 1}: ${fmtDateVN(dt)}</span>`);
  }
  wrap.innerHTML = items.join('') || '<span class="text-rose-600">Không có kỳ nào hợp lệ.</span>';
}

function openAddTaskModal() {
  document.getElementById('formTask').reset();
  document.getElementById('editTaskId').value = '';
  document.getElementById('editTaskRecurrenceId').value = '';
  document.getElementById('quickIOfficePasteBox').value = '';
  const summaryEl = document.getElementById('iofficeParseSummary');
  if (summaryEl) { summaryEl.classList.add('hidden'); summaryEl.innerHTML = ''; }
  document.getElementById('modalTaskFormTitle').innerHTML = `<span>${state.user.role === 'VPS' ? 'Văn phòng Sở giao nhiệm vụ mới' : 'Thêm nhiệm vụ mới'}</span>`;
  document.getElementById('iofficePasteSection').classList.remove('hidden');
  document.getElementById('recurrenceSection').classList.remove('hidden');
  document.getElementById('recOptions').classList.add('hidden');
  document.getElementById('editRecurrenceScopeSection').classList.add('hidden');

  populateTaskFormDropdowns();
  document.getElementById('taskStartDate').value = state.today || new Date().toISOString().slice(0, 10);
  setNoDeadlineUI(false);
  document.getElementById('taskDueDate').value = addMonthsClampClient(document.getElementById('taskStartDate').value, 1);
  openModal('modalTaskForm');
}

async function openEditTaskModal(taskId) {
  try {
    const { task } = await api(`/api/tasks/${taskId}`);
    document.getElementById('formTask').reset();
    document.getElementById('editTaskId').value = task.id;
    document.getElementById('editTaskRecurrenceId').value = task.recurrence_id || '';
    document.getElementById('modalTaskFormTitle').innerHTML = `<span>Sửa nhiệm vụ [${esc(task.task_code)}]</span>`;
    document.getElementById('iofficePasteSection').classList.add('hidden');
    document.getElementById('recurrenceSection').classList.add('hidden');
    document.getElementById('editRecurrenceScopeSection').classList.toggle('hidden', !task.recurrence_id);

    populateTaskFormDropdowns();
    document.getElementById('taskSource').value = task.source_type;
    document.getElementById('taskCode').value = task.task_code;
    document.getElementById('taskTitle').value = task.title;
    document.getElementById('taskDept').value = task.owner_department_id;
    document.getElementById('taskGroup').value = task.task_group_id || '';
    document.getElementById('taskStartDate').value = task.start_date;
    setNoDeadlineUI(Boolean(task.no_deadline));
    if (!task.no_deadline) document.getElementById('taskDueDate').value = task.due_date || '';
    document.getElementById('taskNote').value = task.note || '';

    renderCoordDeptsCheckboxes((task.coordinating_departments || []).map((d) => d.id));
    document.getElementById('taskInlineLeadStaff').innerHTML = staffOptionsHtml(task.lead ? task.lead.staff_id : '');
    document.getElementById('taskInlineLeadDue').value = task.lead ? (task.lead.due_date || '') : '';
    state.inlineCoordMetaMap = new Map((task.coordinators || []).map((c) => [Number(c.staff_id), c]));
    renderCoordStaffCheckboxes('taskInlineCoordList', 'taskInlineLeadStaff', 'taskInlineCoordsSelectAll', (task.coordinators || []).map((c) => c.staff_id));
    syncTaskFormDynamicSections();

    openModal('modalTaskForm');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function stopRecurrenceFromModal() {
  const id = document.getElementById('editTaskId').value;
  if (!id) return;
  try {
    await api(`/api/tasks/${id}/stop-recurrence`, { method: 'POST' });
    showToast('Đã ngừng lặp lại chuỗi nhiệm vụ (các kỳ đã phát sinh vẫn được giữ nguyên).');
    closeModal('modalTaskForm');
    loadTasks();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

document.getElementById('taskSource').addEventListener('change', function () {
  syncTaskFormDynamicSections();
  const selected = Array.from(document.querySelectorAll('#taskCoordDeptsList .coord-dept-cb:checked')).map((cb) => Number(cb.value));
  renderCoordDeptsCheckboxes(selected);
});
document.getElementById('taskDept').addEventListener('change', function () {
  const selected = Array.from(document.querySelectorAll('#taskCoordDeptsList .coord-dept-cb:checked')).map((cb) => Number(cb.value));
  renderCoordDeptsCheckboxes(selected);
  syncTaskFormDynamicSections();
});
document.getElementById('taskCoordDeptsSelectAll').addEventListener('change', function () {
  document.querySelectorAll('#taskCoordDeptsList .coord-dept-cb:not(:disabled)').forEach((cb) => {
    cb.checked = this.checked;
  });
});
document.getElementById('taskCoordDeptsList').addEventListener('change', function (e) {
  if (e.target.classList.contains('coord-dept-cb')) {
    syncCoordDeptsSelectAllState();
  }
});
document.getElementById('taskInlineLeadStaff').addEventListener('change', function () {
  const selected = Array.from(document.querySelectorAll('#taskInlineCoordList .coord-staff-cb:checked')).map((cb) => Number(cb.value));
  renderCoordStaffCheckboxes('taskInlineCoordList', 'taskInlineLeadStaff', 'taskInlineCoordsSelectAll', selected);
});
document.getElementById('taskInlineCoordsSelectAll').addEventListener('change', function () {
  document.querySelectorAll('#taskInlineCoordList .coord-staff-cb:not(:disabled)').forEach((cb) => {
    cb.checked = this.checked;
  });
});
document.getElementById('taskInlineCoordList').addEventListener('change', function (e) {
  if (e.target.classList.contains('coord-staff-cb')) {
    syncCoordStaffSelectAllState('taskInlineCoordList', 'taskInlineCoordsSelectAll');
  }
});
document.getElementById('taskNoDeadline').addEventListener('change', function () { setNoDeadlineUI(this.checked); });
document.getElementById('recEnabled').addEventListener('change', function () {
  if (this.checked) setNoDeadlineUI(false);
  document.getElementById('recOptions').classList.toggle('hidden', !this.checked);
  updateRecurrencePreview();
});
['taskDueDate', 'recFrequency', 'recCount', 'recEndDate'].forEach((id) => {
  document.getElementById(id).addEventListener('change', updateRecurrencePreview);
  document.getElementById(id).addEventListener('input', updateRecurrencePreview);
});

document.getElementById('formTask').addEventListener('submit', async (e) => {
  e.preventDefault();
  const editId = document.getElementById('editTaskId').value;
  const ownerDeptId = state.user.role === 'VPS' ? Number(document.getElementById('taskDept').value) : state.user.department_id;
  const canClassifyGroup = !document.getElementById('taskGroupField')?.classList.contains('hidden');
  const payload = {
    source_type: document.getElementById('taskSource').value,
    task_code: document.getElementById('taskCode').value.trim(),
    title: document.getElementById('taskTitle').value.trim(),
    owner_department_id: ownerDeptId,
    start_date: document.getElementById('taskStartDate').value,
    no_deadline: document.getElementById('taskNoDeadline').checked,
    due_date: document.getElementById('taskNoDeadline').checked ? '' : document.getElementById('taskDueDate').value,
    note: document.getElementById('taskNote').value.trim()
  };
  if (canClassifyGroup) {
    payload.task_group_id = document.getElementById('taskGroup').value ? Number(document.getElementById('taskGroup').value) : null;
  }

  if (state.user.role === 'VPS' && payload.source_type !== 'vps_noi_bo') {
    payload.coordinating_department_ids = Array.from(document.querySelectorAll('#taskCoordDeptsList .coord-dept-cb:checked'))
      .map((cb) => Number(cb.value));
  }

  const inlineVisible = !document.getElementById('taskInlineAssignSection').classList.contains('hidden');
  if (inlineVisible) {
    const leadVal = document.getElementById('taskInlineLeadStaff').value;
    payload.lead_staff_id = leadVal ? Number(leadVal) : null;
    payload.lead_due_date = document.getElementById('taskInlineLeadDue').value || '';
    const metaMap = state.inlineCoordMetaMap || new Map();
    payload.coordinators = Array.from(document.querySelectorAll('#taskInlineCoordList .coord-staff-cb:checked')).map((cb) => {
      const sid = Number(cb.value);
      const prev = metaMap.get(sid);
      return {
        staff_id: sid,
        task_detail: prev ? (prev.task_detail || '') : '',
        due_date: prev ? (prev.due_date || '') : '',
        is_completed: prev ? Boolean(prev.is_completed) : false
      };
    });
  }

  try {
    if (editId) {
      const scopeRadio = document.querySelector('input[name="updateScope"]:checked');
      payload.update_scope = scopeRadio ? scopeRadio.value : 'single';
      const res = await api(`/api/tasks/${editId}`, { method: 'PUT', body: payload });
      showToast(res.updated_future_count > 0
        ? `Đã cập nhật kỳ hiện tại và ${res.updated_future_count} kỳ tương lai!`
        : 'Đã cập nhật nhiệm vụ thành công!');
    } else {
      if (document.getElementById('recEnabled').checked) {
        payload.recurrence = {
          enabled: true,
          frequency: document.getElementById('recFrequency').value,
          first_due_date: payload.due_date,
          max_occurrences: parseInt(document.getElementById('recCount').value || '4', 10),
          end_date: document.getElementById('recEndDate').value || ''
        };
      }
      const res = await api('/api/tasks', { method: 'POST', body: payload });
      const n = (res.created_tasks || []).length;
      const firstCreated = (res.created_tasks && res.created_tasks[0]) || null;
      const refDate = firstCreated ? (firstCreated.due_date || firstCreated.start_date) : (payload.due_date || payload.start_date);
      const createdYear = refDate ? refDate.slice(0, 4) : '';
      let switchedYearNote = '';
      if (createdYear && createdYear !== getTrackingYear()) {
        initTrackingYear(Number(createdYear));
        switchedYearNote = ` (đã chuyển Năm theo dõi sang ${createdYear})`;
      }
      showToast((n > 1 ? `Đã tạo chuỗi ${n} kỳ nhiệm vụ định kỳ thành công!` : 'Đã tạo nhiệm vụ mới thành công!') + switchedYearNote);
    }
    closeModal('modalTaskForm');
    await loadTasks();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function deleteTask(id, code) {
  if (!confirm(`Bạn có chắc chắn muốn xóa nhiệm vụ [${code}]?`)) return;
  try {
    await api(`/api/tasks/${id}`, { method: 'DELETE' });
    showToast(`Đã xóa nhiệm vụ [${code}].`);
    await loadTasks();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// =========================================================================
// CLONE TASK (CÓ HIỂN THỊ THỜI GIAN & KÍCH HOẠT LẶP LẠI ĐỊNH KỲ)
// =========================================================================
function setCloneNoDeadlineUI(checked) {
  const cb = document.getElementById('cloneNoDeadline');
  const due = document.getElementById('cloneDueDate');
  cb.checked = checked;
  due.disabled = checked;
  due.required = !checked;
  document.getElementById('cloneDueReqMark').classList.toggle('hidden', checked);
  if (checked) {
    due.value = '';
    document.getElementById('cloneRecEnabled').checked = false;
    document.getElementById('cloneRecOptions').classList.add('hidden');
    document.getElementById('cloneRecPreviewList').innerHTML = '';
  }
}

function computeCloneDueDateFromShift() {
  const t = state.cloneSourceTask;
  if (!t) return;
  const shift = Number(document.getElementById('cloneShiftMonths').value || 0);
  const startVal = document.getElementById('cloneStartDate').value || state.today || new Date().toISOString().slice(0, 10);
  if (document.getElementById('cloneNoDeadline').checked) return;
  let nextDue = '';
  if (t.due_date) {
    nextDue = shift > 0 ? addMonthsClampClient(t.due_date, shift) : t.due_date;
  } else {
    nextDue = addMonthsClampClient(startVal, shift || 1);
  }
  document.getElementById('cloneDueDate').value = nextDue;
  updateCloneRecurrencePreview();
}

function updateCloneRecurrencePreview() {
  const wrap = document.getElementById('cloneRecPreviewList');
  if (!document.getElementById('cloneRecEnabled').checked) { wrap.innerHTML = ''; return; }
  const firstDue = document.getElementById('cloneDueDate').value;
  const freq = document.getElementById('cloneRecFrequency').value;
  const count = Math.min(24, Math.max(1, parseInt(document.getElementById('cloneRecCount').value || '4', 10)));
  const endDate = document.getElementById('cloneRecEndDate').value;
  if (!firstDue) {
    wrap.innerHTML = '<span class="text-amber-700">Hãy chọn Hạn hoàn thành kỳ đầu tiên.</span>';
    return;
  }
  const step = freq === 'quarterly' ? 3 : 1;
  const items = [];
  for (let i = 0; i < count; i++) {
    const dt = i === 0 ? firstDue : addMonthsClampClient(firstDue, i * step);
    if (endDate && dt > endDate) break;
    items.push(`<span class="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 font-semibold">Kỳ ${i + 1}: ${fmtDateVN(dt)}</span>`);
  }
  wrap.innerHTML = items.join('') || '<span class="text-rose-600">Không có kỳ nào hợp lệ.</span>';
}

function openCloneModal(taskId) {
  const t = state.tasks.find((x) => x.id === taskId);
  if (!t) return;
  state.cloneSourceTask = t;
  document.getElementById('formClone').reset();
  document.getElementById('cloneTaskId').value = t.id;
  document.getElementById('cloneOrigTitle').textContent = `[${t.task_code}] ${t.title}`;
  document.getElementById('cloneOrigDates').textContent = `Ngày giao gốc: ${fmtDateVN(t.start_date)} • Hạn HT gốc: ${t.no_deadline ? 'Không thời hạn' : fmtDateVN(t.due_date)}`;
  document.getElementById('cloneCode').value = `${t.task_code}-NB`;
  document.getElementById('cloneShiftMonths').value = '1';
  document.getElementById('cloneStartDate').value = state.today || new Date().toISOString().slice(0, 10);
  document.getElementById('cloneRecEnabled').checked = false;
  document.getElementById('cloneRecOptions').classList.add('hidden');
  document.getElementById('cloneRecPreviewList').innerHTML = '';
  setCloneNoDeadlineUI(Boolean(t.no_deadline));
  if (!t.no_deadline) computeCloneDueDateFromShift();
  openModal('modalClone');
}

document.getElementById('cloneShiftMonths').addEventListener('change', computeCloneDueDateFromShift);
document.getElementById('cloneNoDeadline').addEventListener('change', function () {
  setCloneNoDeadlineUI(this.checked);
  if (!this.checked) computeCloneDueDateFromShift();
});
document.getElementById('cloneRecEnabled').addEventListener('change', function () {
  if (this.checked) {
    setCloneNoDeadlineUI(false);
    if (!document.getElementById('cloneDueDate').value) computeCloneDueDateFromShift();
  }
  document.getElementById('cloneRecOptions').classList.toggle('hidden', !this.checked);
  updateCloneRecurrencePreview();
});
['cloneDueDate', 'cloneRecFrequency', 'cloneRecCount', 'cloneRecEndDate'].forEach((id) => {
  document.getElementById(id).addEventListener('change', updateCloneRecurrencePreview);
  document.getElementById(id).addEventListener('input', updateCloneRecurrencePreview);
});

document.getElementById('formClone').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('cloneTaskId').value;
  const noDeadline = document.getElementById('cloneNoDeadline').checked;
  const startDate = document.getElementById('cloneStartDate').value;
  const dueDate = noDeadline ? '' : document.getElementById('cloneDueDate').value;
  const body = {
    task_code: document.getElementById('cloneCode').value.trim(),
    shift_months: Number(document.getElementById('cloneShiftMonths').value),
    start_date: startDate,
    no_deadline: noDeadline,
    due_date: dueDate
  };
  if (document.getElementById('cloneRecEnabled').checked) {
    body.recurrence = {
      enabled: true,
      frequency: document.getElementById('cloneRecFrequency').value,
      first_due_date: dueDate,
      max_occurrences: parseInt(document.getElementById('cloneRecCount').value || '4', 10),
      end_date: document.getElementById('cloneRecEndDate').value || ''
    };
  }
  try {
    const res = await api(`/api/tasks/${id}/clone`, { method: 'POST', body });
    const n = (res.created_tasks || []).length || 1;
    const firstTask = (res.created_tasks && res.created_tasks[0]) || res.task;
    const refDate = firstTask ? (firstTask.due_date || firstTask.start_date) : (dueDate || startDate);
    const createdYear = refDate ? refDate.slice(0, 4) : '';
    let switchedYearNote = '';
    if (createdYear && createdYear !== getTrackingYear()) {
      initTrackingYear(Number(createdYear));
      switchedYearNote = ` (đã chuyển Năm theo dõi sang ${createdYear})`;
    }
    closeModal('modalClone');
    showToast((n > 1 ? `Đã nhân bản thành chuỗi ${n} kỳ định kỳ!` : 'Đã nhân bản nhiệm vụ thành công!') + switchedYearNote);
    await loadTasks();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// =========================================================================
// ASSIGNMENTS MODAL (1 LEAD + N COORDINATORS)
// =========================================================================
function staffOptionsHtml(selectedId = '') {
  const list = getCurrentDeptStaff();
  return '<option value="">-- Chọn công chức --</option>' +
    list.map((s) => `<option value="${s.id}" ${Number(selectedId) === Number(s.id) ? 'selected' : ''}>${esc(s.full_name)} (${esc(s.position)})</option>`).join('');
}

async function openAssignModal(taskId) {
  try {
    const { task } = await api(`/api/tasks/${taskId}`);
    document.getElementById('assignTaskId').value = task.id;
    document.getElementById('assignTaskTitle').textContent = `[${task.task_code}] ${task.title}`;
    const assignGrpEl = document.getElementById('assignTaskGroup');
    if (assignGrpEl) {
      assignGrpEl.innerHTML = '<option value="">-- Chưa phân loại nhóm (mặc định N2 khi tính điểm) --</option>' +
        (state.taskGroups || []).map((g) => `<option value="${g.id}" ${Number(task.task_group_id) === Number(g.id) ? 'selected' : ''}>${esc(g.name)}</option>`).join('');
    }
    document.getElementById('assignLeadStaff').innerHTML = staffOptionsHtml(task.lead ? task.lead.staff_id : '');
    document.getElementById('assignLeadDue').value = task.lead ? (task.lead.due_date || '') : '';
    document.getElementById('assignLeadDetail').value = task.lead ? (task.lead.task_detail || '') : '';

    const coords = task.coordinators || [];
    state.assignCoordDoneMap = new Map(coords.map((c) => [Number(c.staff_id), Boolean(c.is_completed)]));
    renderCoordStaffCheckboxes('coordinatorsList', 'assignLeadStaff', 'assignCoordsSelectAll', coords.map((c) => c.staff_id));
    document.getElementById('assignCoordDue').value = (coords.find((c) => c.due_date) || {}).due_date || '';
    document.getElementById('assignCoordDetail').value = (coords.find((c) => c.task_detail) || {}).task_detail || '';
    openModal('modalAssignments');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

document.getElementById('assignLeadStaff').addEventListener('change', function () {
  const selected = Array.from(document.querySelectorAll('#coordinatorsList .coord-staff-cb:checked')).map((cb) => Number(cb.value));
  renderCoordStaffCheckboxes('coordinatorsList', 'assignLeadStaff', 'assignCoordsSelectAll', selected);
});
document.getElementById('assignCoordsSelectAll').addEventListener('change', function () {
  document.querySelectorAll('#coordinatorsList .coord-staff-cb:not(:disabled)').forEach((cb) => {
    cb.checked = this.checked;
  });
});
document.getElementById('coordinatorsList').addEventListener('change', function (e) {
  if (e.target.classList.contains('coord-staff-cb')) {
    syncCoordStaffSelectAllState('coordinatorsList', 'assignCoordsSelectAll');
  }
});

document.getElementById('formAssignments').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('assignTaskId').value;
  const sharedDue = document.getElementById('assignCoordDue').value || '';
  const sharedDetail = document.getElementById('assignCoordDetail').value.trim();
  const doneMap = state.assignCoordDoneMap || new Map();
  const coordinators = Array.from(document.querySelectorAll('#coordinatorsList .coord-staff-cb:checked')).map((cb) => {
    const sid = Number(cb.value);
    return {
      staff_id: sid,
      task_detail: sharedDetail,
      due_date: sharedDue,
      is_completed: Boolean(doneMap.get(sid))
    };
  });

  try {
    const assignGrpEl = document.getElementById('assignTaskGroup');
    await api(`/api/tasks/${id}/assignments`, {
      method: 'PUT',
      body: {
        task_group_id: assignGrpEl && assignGrpEl.value ? Number(assignGrpEl.value) : null,
        lead_staff_id: document.getElementById('assignLeadStaff').value ? Number(document.getElementById('assignLeadStaff').value) : null,
        lead_due_date: document.getElementById('assignLeadDue').value,
        lead_detail: document.getElementById('assignLeadDetail').value.trim(),
        coordinators
      }
    });
    closeModal('modalAssignments');
    showToast('Đã lưu phân công & phân loại nhóm nhiệm vụ!');
    await loadTasks();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// =========================================================================
// RESULT & VPS CONFIRMATION MODAL
// =========================================================================
function setResToday() {
  document.getElementById('resCompletionDate').value = state.today || new Date().toISOString().slice(0, 10);
}

function setVpsConfirmToday() {
  document.getElementById('vpsConfirmCompletionDate').value = state.today || new Date().toISOString().slice(0, 10);
}

async function openResultModal(taskId) {
  try {
    const { task, logs } = await api(`/api/tasks/${taskId}`);
    document.getElementById('resTaskId').value = task.id;
    document.getElementById('resTaskCode').textContent = task.task_code;
    const src = SOURCE_CONFIG[task.source_type] || SOURCE_CONFIG.so_nganh;
    const st = STATUS_CONFIG[task.computed_status] || STATUS_CONFIG.chua_thuc_hien;
    document.getElementById('resTaskSource').innerHTML = `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold border ${src.badge}">${src.label}</span>`;
    document.getElementById('resTaskStatus').innerHTML = `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold border ${st.badge}">${st.label}</span>`;
    document.getElementById('resTaskMeta').textContent = `${task.owner_department_name} • Hạn: ${task.no_deadline ? 'Không thời hạn' : fmtDateVN(task.due_date)}`;
    document.getElementById('resTaskTitle').textContent = task.title;

    const revEl = document.getElementById('resRevisionBanner');
    if (task.confirmation_status === 'revision_requested' && task.confirmation_note) {
      revEl.innerHTML = `<i class="fa-solid fa-rotate-left mr-1"></i> Văn phòng Sở yêu cầu bổ sung: <strong>${esc(task.confirmation_note)}</strong>`;
      revEl.classList.remove('hidden');
    } else {
      revEl.classList.add('hidden');
    }

    const isOwner = Number(task.owner_department_id) === Number(state.user.department_id);
    const isVpsOtherDept = state.user.role === 'VPS' && task.requires_vps_confirmation && !isOwner;
    const hasRoomResult = Boolean((task.result_content || '').trim());

    // Khi phòng khác chưa nhập kết quả: VPS nhập trực tiếp trên form kết quả (giống nhiệm vụ giao VPS, không cần duyệt lại)
    // Khi phòng khác đã nhập kết quả: hiện modal xác nhận của VPS kèm nội dung phản hồi đã nhập (có thể chỉnh sửa)
    const showResultForm = isOwner || (isVpsOtherDept && !hasRoomResult);
    const showVpsBox = isVpsOtherDept && hasRoomResult;

    document.getElementById('formResult').classList.toggle('hidden', !showResultForm);
    document.getElementById('resContent').value = task.result_content || '';
    document.getElementById('resCompletionDate').value = task.completion_date || '';
    document.getElementById('resNote').value = task.note || '';
    document.getElementById('resModeHint').textContent = isVpsOtherDept
      ? 'Văn phòng Sở cập nhật kết quả trực tiếp cho đơn vị: khi nhập ngày hoàn thành và lưu, nhiệm vụ sẽ hoàn thành ngay (không cần duyệt lại).'
      : task.requires_vps_confirmation
        ? 'Nhiệm vụ do VPS giao: khi nhập ngày hoàn thành và lưu, hệ thống sẽ chuyển trạng thái Chờ VPS xác nhận.'
        : 'Nhiệm vụ nội bộ: khi nhập ngày hoàn thành và lưu, hệ thống tự xác nhận hoàn thành ngay.';

    const isApproved = task.confirmation_status === 'approved';
    document.getElementById('vpsConfirmBox').classList.toggle('hidden', !showVpsBox);
    document.getElementById('vpsConfirmResultContent').value = task.result_content || '';
    document.getElementById('vpsConfirmCompletionDate').value = task.completion_date || (state.today || new Date().toISOString().slice(0, 10));
    document.getElementById('vpsConfirmNote').value = '';
    const reviewBanner = document.getElementById('vpsApprovedReviewBanner');
    if (showVpsBox && isApproved) {
      const byInfo = task.confirmed_by_name ? ` bởi <strong>${esc(task.confirmed_by_name)}</strong>` : '';
      const atInfo = task.confirmed_at ? ` (${esc(task.confirmed_at)})` : '';
      reviewBanner.innerHTML = `Nhiệm vụ đã được xác nhận hoàn thành${byInfo}${atInfo}. Văn phòng Sở có thể chỉnh sửa kết quả rồi lưu lại hoặc trả về phòng yêu cầu bổ sung.`;
      reviewBanner.classList.remove('hidden');
    } else {
      reviewBanner.classList.add('hidden');
    }
    const btnApprove = document.getElementById('btnVpsApprove');
    const actionsWrap = document.getElementById('vpsConfirmActions');
    if (btnApprove) {
      btnApprove.classList.remove('hidden');
      btnApprove.textContent = isApproved ? 'Lưu chỉnh sửa kết quả' : 'Xác nhận hoàn thành';
    }
    if (actionsWrap) {
      actionsWrap.classList.remove('grid-cols-1');
      actionsWrap.classList.add('grid-cols-2');
    }

    document.getElementById('resLogCount').textContent = `${logs.length} lượt`;
    document.getElementById('resLogsContainer').innerHTML = logs.map((l) => `
      <div class="bg-slate-50 border border-slate-200 border-l-4 border-l-blue-600 rounded-lg p-2.5 text-xs">
        <div class="flex items-center justify-between text-[11px] mb-1">
          <span class="font-bold text-slate-800">${esc(l.actor_name)}</span>
          <span class="text-slate-400">${esc(l.created_at)}</span>
        </div>
        <p class="text-slate-700">${esc(l.detail)}</p>
      </div>`).join('');

    openModal('modalResult');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

document.getElementById('formResult').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('resTaskId').value;
  try {
    const { task } = await api(`/api/tasks/${id}/result`, {
      method: 'POST',
      body: {
        result_content: document.getElementById('resContent').value.trim(),
        completion_date: document.getElementById('resCompletionDate').value,
        note: document.getElementById('resNote').value.trim()
      }
    });
    closeModal('modalResult');
    showToast(task.computed_status === 'cho_xac_nhan'
      ? 'Đã gửi kết quả chờ Văn phòng Sở xác nhận!'
      : task.computed_status === 'hoan_thanh'
        ? 'Đã cập nhật kết quả và hoàn thành nhiệm vụ!'
        : 'Đã cập nhật kết quả thực hiện!');
    await loadTasks();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function submitVpsConfirm(action) {
  const id = document.getElementById('resTaskId').value;
  const note = document.getElementById('vpsConfirmNote').value.trim();
  const result_content = document.getElementById('vpsConfirmResultContent').value.trim();
  const completion_date = document.getElementById('vpsConfirmCompletionDate').value;
  if (action === 'approved' && !result_content) {
    showToast('Vui lòng nhập nội dung kết quả thực hiện.', 'error');
    return;
  }
  try {
    await api(`/api/tasks/${id}/confirm`, {
      method: 'POST',
      body: action === 'approved'
        ? { action, note, result_content, completion_date }
        : { action, note }
    });
    closeModal('modalResult');
    showToast(action === 'approved' ? 'Đã lưu kết quả và xác nhận hoàn thành nhiệm vụ!' : 'Đã trả về và gửi yêu cầu bổ sung về phòng!');
    if (state.activeTab === 'confirmations') await loadConfirmQueue(state.confirmQueueFilter);
    await loadTasks();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// =========================================================================
// VPS CONFIRMATION QUEUE TAB
// =========================================================================
async function loadConfirmQueue(statusFilter = 'pending') {
  state.confirmQueueFilter = statusFilter;
  document.querySelectorAll('.cq-btn').forEach((b) => {
    const active = b.dataset.cq === statusFilter;
    b.className = active
      ? 'cq-btn px-3 py-1.5 rounded-lg bg-white text-purple-800 shadow-xs cursor-pointer'
      : 'cq-btn px-3 py-1.5 rounded-lg text-slate-600 hover:text-slate-900 cursor-pointer';
  });

  const year = encodeURIComponent(getTrackingYear());
  const data = await api(`/api/tasks?progress=all&confirmation_status=${statusFilter}&include_vps_internal=false&year=${year}`);
  const tbody = document.getElementById('confirmQueueBody');
  if (!data.tasks.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="py-8 text-center text-slate-400">Không có nhiệm vụ nào trong mục này.</td></tr>';
    return;
  }
  tbody.innerHTML = data.tasks.map((t) => `
    <tr class="hover:bg-purple-50/30 align-top">
      <td class="py-3 px-3 font-bold text-slate-800">${esc(t.task_code)}</td>
      <td class="py-3 px-3">
        <p class="font-medium text-slate-800">${esc(t.title)}</p>
        ${t.result_content ? `<div class="mt-1 text-[11px] bg-emerald-50 border border-emerald-200 rounded px-2 py-1 text-emerald-800"><strong>KQ phòng gửi:</strong> ${esc(t.result_content)}</div>` : ''}
        ${t.confirmation_note ? `<div class="mt-1 text-[11px] bg-purple-50 border border-purple-200 rounded px-2 py-1 text-purple-800"><strong>Ý kiến VPS:</strong> ${esc(t.confirmation_note)}</div>` : ''}
      </td>
      <td class="py-3 px-3 font-medium">${esc(t.owner_department_name)}</td>
      <td class="py-3 px-3">${t.no_deadline ? 'Không hạn' : fmtDateVN(t.due_date)}</td>
      <td class="py-3 px-3">${t.completion_date ? fmtDateVN(t.completion_date) : '—'}</td>
      <td class="py-3 px-3"><span class="px-2 py-0.5 rounded-lg border text-[11px] ${TONE_CLASS[t.progress_tone]}">${esc(t.progress_label)}</span></td>
      <td class="py-3 px-3 text-center">
        <button type="button" onclick="openResultModal(${t.id})" class="px-3 py-1.5 bg-purple-700 hover:bg-purple-800 text-white rounded-lg text-[11px] font-semibold cursor-pointer">
          <i class="fa-solid fa-eye mr-1"></i> Xem &amp; Xử lý
        </button>
      </td>
    </tr>`).join('');
}

// =========================================================================
// REPORTS TAB (BỘ LỌC ĐỘC LẬP + 4 BIỂU ĐỒ SVG/CSS OFFLINE + 3 BẢNG CHI TIẾT)
// =========================================================================
state.reportChartMode = 'source';
state.reportFiltersReady = false;
state.lastReportData = null;

function initReportFilters() {
  const srcEl = document.getElementById('rptFilterSource');
  const deptWrap = document.getElementById('rptFilterDeptWrap');
  const deptEl = document.getElementById('rptFilterDept');
  const grpEl = document.getElementById('rptFilterGroup');
  const ptEl = document.getElementById('rptFilterPeriodType');
  const pvEl = document.getElementById('rptFilterPeriodVal');
  const progEl = document.getElementById('rptFilterProgress');
  if (!srcEl || !grpEl) return;

  const isVps = state.user && state.user.role === 'VPS';
  const prevSrc = srcEl.value;
  const srcList = isVps
    ? [
        ['bo_nganh_tw', 'Bộ, ngành TW'],
        ['ubnd_tinh', 'UBND tỉnh'],
        ['so_nganh', 'Sở, ngành'],
        ['vps_noi_bo', 'Nội bộ VPS']
      ]
    : [
        ['bo_nganh_tw', 'Bộ, ngành TW'],
        ['ubnd_tinh', 'UBND tỉnh'],
        ['so_nganh', 'Sở, ngành'],
        ['phong_noi_bo', 'Nội bộ phòng']
      ];
  srcEl.innerHTML = '<option value="">-- Tất cả nguồn --</option>' +
    srcList.map(([k, lbl]) => `<option value="${k}">${esc(lbl)}</option>`).join('');
  if (prevSrc) srcEl.value = prevSrc;

  if (deptWrap && deptEl) {
    deptWrap.classList.toggle('hidden', !isVps);
    if (isVps) {
      const prevDept = deptEl.value;
      deptEl.innerHTML = '<option value="">-- Tất cả các phòng --</option>' +
        (state.departments || []).map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('');
      if (prevDept) deptEl.value = prevDept;
    }
  }

  const prevGrp = grpEl.value;
  grpEl.innerHTML = '<option value="">-- Tất cả nhóm --</option>' +
    (state.taskGroups || []).map((g) => `<option value="${g.id}">${esc(g.code)} - ${esc(g.name)}</option>`).join('') +
    '<option value="none">Chưa phân loại PL1</option>';
  if (prevGrp) grpEl.value = prevGrp;

  if (!state.reportFiltersReady) {
    state.reportFiltersReady = true;
    ptEl.addEventListener('change', () => {
      syncReportPeriodValOptions();
      loadReports();
    });
    [pvEl, srcEl, deptEl, grpEl, progEl].forEach((el) => {
      if (el) el.addEventListener('change', () => loadReports());
    });
  }
}

function syncReportPeriodValOptions() {
  const pt = document.getElementById('rptFilterPeriodType')?.value || 'all';
  const pv = document.getElementById('rptFilterPeriodVal');
  if (!pv) return;
  if (pt === 'month') {
    pv.disabled = false;
    pv.className = 'w-full bg-white text-slate-700 border border-slate-300 rounded-lg px-2 py-1.5 text-xs font-medium';
    const curM = new Date().getMonth() + 1;
    pv.innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${i + 1 === curM ? 'selected' : ''}>Tháng ${i + 1}</option>`).join('');
  } else if (pt === 'quarter') {
    pv.disabled = false;
    pv.className = 'w-full bg-white text-slate-700 border border-slate-300 rounded-lg px-2 py-1.5 text-xs font-medium';
    const curQ = Math.ceil((new Date().getMonth() + 1) / 3);
    pv.innerHTML = [1, 2, 3, 4].map((q) => `<option value="${q}" ${q === curQ ? 'selected' : ''}>Quý ${q}</option>`).join('');
  } else {
    pv.disabled = true;
    pv.className = 'w-full bg-slate-100 text-slate-500 border border-slate-300 rounded-lg px-2 py-1.5 text-xs font-medium';
    pv.innerHTML = '<option value="">--</option>';
  }
}

function resetReportFilters() {
  const pt = document.getElementById('rptFilterPeriodType');
  if (pt) pt.value = 'all';
  syncReportPeriodValOptions();
  ['rptFilterSource', 'rptFilterDept', 'rptFilterGroup'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const prog = document.getElementById('rptFilterProgress');
  if (prog) prog.value = 'all';
  loadReports();
}

function buildReportQueryParams() {
  const params = new URLSearchParams();
  params.set('year', getTrackingYear());
  params.set('progress', document.getElementById('rptFilterProgress')?.value || 'all');
  const pt = document.getElementById('rptFilterPeriodType')?.value || 'all';
  params.set('period_type', pt);
  const pv = document.getElementById('rptFilterPeriodVal')?.value || '';
  if (pt !== 'all' && pv) params.set('period_val', pv);
  const src = document.getElementById('rptFilterSource')?.value || '';
  if (src) params.set('source_type', src);
  if (state.user && state.user.role === 'VPS') {
    const dept = document.getElementById('rptFilterDept')?.value || '';
    if (dept) params.set('department_id', dept);
    params.set('include_vps_internal', 'true');
  }
  const grp = document.getElementById('rptFilterGroup')?.value || '';
  if (grp) params.set('task_group_id', grp);
  return params;
}

function setReportChartTab(mode) {
  state.reportChartMode = mode;
  document.querySelectorAll('.rpt-chart-tab').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.rptmode === mode);
  });
  if (state.lastReportData) renderReportBreakdownChart(state.lastReportData);
}

function renderReportKpiCards(data) {
  const el = document.getElementById('reportKpiCards');
  if (!el) return;
  const sb = data.status_breakdown || { total: 0, done_ontime: 0, done_late: 0, pending_confirm: 0, in_progress: 0, overdue: 0 };
  const total = sb.total || 0;
  const done = (sb.done_ontime || 0) + (sb.done_late || 0);
  const donePct = total > 0 ? Math.round((done / total) * 100) : 0;
  const overduePct = total > 0 ? Math.round(((sb.overdue || 0) / total) * 100) : 0;
  const active = (sb.in_progress || 0) + (sb.pending_confirm || 0);

  el.innerHTML = `
    <div class="bg-white rounded-xl p-4 shadow-sm border border-slate-200 border-l-4 border-l-blue-600">
      <p class="text-[11px] font-semibold text-slate-500 uppercase">Tổng nhiệm vụ (theo lọc)</p>
      <p class="text-2xl font-bold text-slate-800 mt-1">${total}</p>
      <p class="text-[11px] text-slate-500 mt-0.5">Năm theo dõi ${esc(getTrackingYear())}</p>
    </div>
    <div class="bg-white rounded-xl p-4 shadow-sm border border-slate-200 border-l-4 border-l-emerald-600">
      <p class="text-[11px] font-semibold text-slate-500 uppercase">Đã hoàn thành</p>
      <div class="flex items-baseline gap-2 mt-1">
        <p class="text-2xl font-bold text-emerald-600">${done}</p>
        <span class="text-xs font-bold px-1.5 py-0.5 rounded" style="background:#ecfdf5;color:#047857;">${donePct}%</span>
      </div>
      <p class="text-[11px] text-slate-500 mt-0.5">Đúng hạn: <strong>${sb.done_ontime}</strong> • Trễ hạn: <strong>${sb.done_late}</strong></p>
    </div>
    <div class="bg-white rounded-xl p-4 shadow-sm border border-slate-200 border-l-4 border-l-amber-500">
      <p class="text-[11px] font-semibold text-slate-500 uppercase">Đang xử lý &amp; Chờ XN</p>
      <p class="text-2xl font-bold text-amber-600 mt-1">${active}</p>
      <p class="text-[11px] text-slate-500 mt-0.5">Đang làm: <strong>${sb.in_progress}</strong> • Chờ VPS XN: <strong>${sb.pending_confirm}</strong></p>
    </div>
    <div class="bg-white rounded-xl p-4 shadow-sm border border-slate-200 border-l-4 border-l-rose-600">
      <p class="text-[11px] font-semibold text-slate-500 uppercase">Quá hạn thực hiện</p>
      <div class="flex items-baseline gap-2 mt-1">
        <p class="text-2xl font-bold text-rose-600">${sb.overdue}</p>
        <span class="text-xs font-bold px-1.5 py-0.5 rounded" style="background:#fff1f2;color:#be123c;">${overduePct}%</span>
      </div>
      <p class="text-[11px] text-slate-500 mt-0.5">Chưa hoàn thành &amp; vượt hạn</p>
    </div>
  `;
}

function renderReportStatusDonut(data) {
  const el = document.getElementById('chartReportStatus');
  if (!el) return;
  const sb = data.status_breakdown || { total: 0, done_ontime: 0, done_late: 0, pending_confirm: 0, in_progress: 0, overdue: 0 };
  const total = sb.total || 0;
  if (!total) {
    el.innerHTML = '<div class="py-10 text-center text-xs text-slate-400">Không có nhiệm vụ nào khớp bộ lọc hiện tại.</div>';
    return;
  }
  const slices = [
    { label: 'Hoàn thành đúng hạn', value: sb.done_ontime, color: '#059669' },
    { label: 'Hoàn thành trễ hạn', value: sb.done_late, color: '#d97706' },
    { label: 'Chờ VPS xác nhận', value: sb.pending_confirm, color: '#7c3aed' },
    { label: 'Đang thực hiện', value: sb.in_progress, color: '#2563eb' },
    { label: 'Quá hạn', value: sb.overdue, color: '#dc2626' }
  ];
  const r = 64;
  const cx = 86;
  const cy = 86;
  const circum = 2 * Math.PI * r;
  let offset = 0;
  const circles = slices.filter((s) => s.value > 0).map((s) => {
    const seg = (s.value / total) * circum;
    const html = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="transparent" stroke="${s.color}" stroke-width="24" stroke-dasharray="${seg.toFixed(2)} ${(circum - seg).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}"><title>${esc(s.label)}: ${s.value} (${Math.round((s.value / total) * 100)}%)</title></circle>`;
    offset += seg;
    return html;
  }).join('');
  const donePct = Math.round(((sb.done_ontime + sb.done_late) / total) * 100);

  el.innerHTML = `
    <div class="flex flex-col sm:flex-row items-center gap-5">
      <svg viewBox="0 0 172 172" width="172" height="172" class="shrink-0">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="transparent" stroke="#e2e8f0" stroke-width="24"></circle>
        <g transform="rotate(-90 ${cx} ${cy})">${circles}</g>
        <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="22" font-weight="800" fill="#0f294a">${donePct}%</text>
        <text x="${cx}" y="${cy + 15}" text-anchor="middle" font-size="10" font-weight="600" fill="#64748b">Hoàn thành (${total})</text>
      </svg>
      <div class="flex-1 w-full space-y-2 text-xs">
        ${slices.map((s) => {
          const pct = Math.round((s.value / total) * 100);
          return `
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="inline-block rounded-full shrink-0" style="width:10px;height:10px;background:${s.color};"></span>
                <span class="text-slate-700 font-medium">${esc(s.label)}</span>
              </div>
              <div class="font-bold text-slate-800 whitespace-nowrap">${s.value} <span class="text-[11px] font-normal text-slate-500">(${pct}%)</span></div>
            </div>`;
        }).join('')}
      </div>
    </div>
  `;
}

function renderReportDeptChart(data) {
  const el = document.getElementById('chartReportDept');
  if (!el) return;
  const list = data.by_department || [];
  if (!list.length) {
    el.innerHTML = '<div class="py-10 text-center text-xs text-slate-400">Chưa có dữ liệu phòng/đơn vị theo bộ lọc.</div>';
    return;
  }
  const maxTotal = Math.max(...list.map((d) => d.total), 1);
  el.innerHTML = `
    <div class="space-y-3 text-xs">
      ${list.map((d) => {
        const normalInProg = Math.max(0, d.in_progress - d.pending_confirm - d.overdue);
        const barScale = (d.total / maxTotal) * 100;
        const wDone = d.total ? (d.completed / d.total) * 100 : 0;
        const wPend = d.total ? (d.pending_confirm / d.total) * 100 : 0;
        const wProg = d.total ? (normalInProg / d.total) * 100 : 0;
        const wOver = d.total ? (d.overdue / d.total) * 100 : 0;
        const pctDone = d.total ? Math.round((d.completed / d.total) * 100) : 0;
        return `
          <div>
            <div class="flex items-center justify-between gap-2 mb-1">
              <span class="font-semibold text-slate-700" title="${esc(d.department_name)}">${esc(d.department_short_name || d.department_name)}</span>
              <span class="text-[11px] text-slate-600 whitespace-nowrap"><strong>${d.total}</strong> NV • <span class="text-emerald-700 font-bold">${pctDone}% HT</span>${d.overdue ? ` • <span class="text-rose-600 font-bold">${d.overdue} quá hạn</span>` : ''}</span>
            </div>
            <div style="width:100%;height:14px;background:#f1f5f9;border-radius:999px;overflow:hidden;">
              <div style="width:${barScale.toFixed(1)}%;height:100%;display:flex;border-radius:999px;overflow:hidden;">
                ${wDone > 0 ? `<div style="width:${wDone.toFixed(1)}%;background:#059669;" title="Hoàn thành: ${d.completed}"></div>` : ''}
                ${wPend > 0 ? `<div style="width:${wPend.toFixed(1)}%;background:#7c3aed;" title="Chờ XN: ${d.pending_confirm}"></div>` : ''}
                ${wProg > 0 ? `<div style="width:${wProg.toFixed(1)}%;background:#3b82f6;" title="Đang làm: ${normalInProg}"></div>` : ''}
                ${wOver > 0 ? `<div style="width:${wOver.toFixed(1)}%;background:#dc2626;" title="Quá hạn: ${d.overdue}"></div>` : ''}
              </div>
            </div>
          </div>`;
      }).join('')}
      <div class="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200 text-[11px] text-slate-600">
        <span class="inline-flex items-center gap-1"><span style="width:9px;height:9px;border-radius:2px;background:#059669;display:inline-block;"></span> Hoàn thành</span>
        <span class="inline-flex items-center gap-1"><span style="width:9px;height:9px;border-radius:2px;background:#7c3aed;display:inline-block;"></span> Chờ XN</span>
        <span class="inline-flex items-center gap-1"><span style="width:9px;height:9px;border-radius:2px;background:#3b82f6;display:inline-block;"></span> Đang thực hiện</span>
        <span class="inline-flex items-center gap-1"><span style="width:9px;height:9px;border-radius:2px;background:#dc2626;display:inline-block;"></span> Quá hạn</span>
      </div>
    </div>
  `;
}

function renderReportMonthlyChart(data) {
  const el = document.getElementById('chartReportMonthly');
  if (!el) return;
  const months = data.by_month || [];
  const maxVal = Math.max(...months.map((m) => m.total), 1);
  const hasAny = months.some((m) => m.total > 0);
  if (!hasAny) {
    el.innerHTML = '<div class="py-10 text-center text-xs text-slate-400">Chưa có dữ liệu phát sinh theo tháng trong kỳ lọc.</div>';
    return;
  }
  const W = 540;
  const H = 195;
  const padL = 28;
  const padR = 10;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const slotW = plotW / 12;
  const barW = Math.min(22, slotW * 0.56);

  const gridLines = [0, 0.5, 1].map((ratio) => {
    const y = padT + plotH * (1 - ratio);
    const val = Math.round(maxVal * ratio);
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3,3" />
      <text x="${padL - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#64748b">${val}</text>`;
  }).join('');

  const bars = months.map((m, idx) => {
    const x = padL + idx * slotW + (slotW - barW) / 2;
    const hDone = (m.completed / maxVal) * plotH;
    const hProg = (m.in_progress / maxVal) * plotH;
    const hOver = (m.overdue / maxVal) * plotH;
    const yDone = padT + plotH - hDone;
    const yProg = yDone - hProg;
    const yOver = yProg - hOver;
    const topY = yOver;
    return `
      <g>
        ${hDone > 0 ? `<rect x="${x.toFixed(1)}" y="${yDone.toFixed(1)}" width="${barW.toFixed(1)}" height="${hDone.toFixed(1)}" fill="#059669" rx="2"><title>${m.label}: Hoàn thành ${m.completed}/${m.total}</title></rect>` : ''}
        ${hProg > 0 ? `<rect x="${x.toFixed(1)}" y="${yProg.toFixed(1)}" width="${barW.toFixed(1)}" height="${hProg.toFixed(1)}" fill="#3b82f6"><title>${m.label}: Đang làm ${m.in_progress}/${m.total}</title></rect>` : ''}
        ${hOver > 0 ? `<rect x="${x.toFixed(1)}" y="${yOver.toFixed(1)}" width="${barW.toFixed(1)}" height="${hOver.toFixed(1)}" fill="#dc2626" rx="2"><title>${m.label}: Quá hạn ${m.overdue}/${m.total}</title></rect>` : ''}
        ${m.total > 0 ? `<text x="${(x + barW / 2).toFixed(1)}" y="${Math.max(10, topY - 4).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="#334155">${m.total}</text>` : ''}
        <text x="${(x + barW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10" font-weight="600" fill="#475569">${m.label}</text>
      </g>`;
  }).join('');

  el.innerHTML = `
    <div class="overflow-x-auto">
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;max-height:215px;display:block;">
        ${gridLines}
        ${bars}
      </svg>
    </div>
    <div class="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200 text-[11px] text-slate-600">
      <span class="inline-flex items-center gap-1"><span style="width:9px;height:9px;border-radius:2px;background:#059669;display:inline-block;"></span> Hoàn thành</span>
      <span class="inline-flex items-center gap-1"><span style="width:9px;height:9px;border-radius:2px;background:#3b82f6;display:inline-block;"></span> Đang thực hiện / Chờ XN</span>
      <span class="inline-flex items-center gap-1"><span style="width:9px;height:9px;border-radius:2px;background:#dc2626;display:inline-block;"></span> Quá hạn</span>
    </div>
  `;
}

function renderReportBreakdownChart(data) {
  const el = document.getElementById('chartReportBreakdown');
  if (!el) return;
  const mode = state.reportChartMode || 'source';
  let items = [];
  if (mode === 'source') {
    items = (data.by_source || []).map((s) => ({
      label: s.source_label,
      total: s.total,
      done: s.completed,
      overdue: s.overdue,
      color: '#2563eb'
    }));
  } else if (mode === 'group') {
    const grpColors = { N1: '#64748b', N2: '#2563eb', N3: '#7c3aed', N4: '#d97706', N5: '#dc2626', CHUA_PL: '#94a3b8' };
    items = (data.by_group || []).map((g) => ({
      label: g.group_code === 'CHUA_PL' ? 'Chưa phân loại PL1' : `${g.group_code} (${g.group_name})`,
      total: g.total,
      done: g.completed,
      overdue: g.overdue,
      color: grpColors[g.group_code] || '#2563eb'
    }));
  } else {
    items = (data.by_staff || []).slice(0, 10).map((s) => ({
      label: `${s.full_name} (${s.position || 'CC'})`,
      total: s.lead_total,
      done: s.lead_completed,
      overdue: s.lead_overdue,
      extra: s.coord_total > 0 ? `+${s.coord_total} PH` : '',
      color: '#0284c7'
    })).filter((x) => x.total > 0 || x.extra);
  }

  if (!items.length) {
    el.innerHTML = '<div class="py-10 text-center text-xs text-slate-400">Chưa có dữ liệu cho mục biểu đồ này.</div>';
    return;
  }
  const maxVal = Math.max(...items.map((i) => i.total), 1);
  el.innerHTML = `
    <div class="space-y-2.5 text-xs">
      ${items.map((it) => {
        const wPct = it.total > 0 ? Math.max(4, (it.total / maxVal) * 100) : 0;
        const donePct = it.total > 0 ? Math.round((it.done / it.total) * 100) : 0;
        return `
          <div>
            <div class="flex items-center justify-between gap-2 mb-0.5">
              <span class="font-medium text-slate-700" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:65%;" title="${esc(it.label)}">${esc(it.label)}</span>
              <span class="text-[11px] text-slate-600 whitespace-nowrap"><strong>${it.total}</strong>${it.extra ? ` <span class="text-amber-700">(${esc(it.extra)})</span>` : ''} • <span class="text-emerald-700 font-semibold">${it.done} HT (${donePct}%)</span>${it.overdue ? ` • <span class="text-rose-600 font-semibold">${it.overdue} QH</span>` : ''}</span>
            </div>
            <div style="width:100%;height:11px;background:#f1f5f9;border-radius:999px;overflow:hidden;">
              <div style="width:${wPct.toFixed(1)}%;height:100%;background:${it.color};border-radius:999px;"></div>
            </div>
          </div>`;
      }).join('')}
    </div>
  `;
}

async function loadReports() {
  initReportFilters();
  const params = buildReportQueryParams();
  const data = await api(`/api/reports/summary?${params.toString()}`);
  state.lastReportData = data;

  renderReportKpiCards(data);
  renderReportStatusDonut(data);
  renderReportDeptChart(data);
  renderReportMonthlyChart(data);
  renderReportBreakdownChart(data);

  document.getElementById('reportByDeptBody').innerHTML = data.by_department.map((d) => `
    <tr>
      <td class="py-2.5 px-3 font-medium text-slate-800">${esc(d.department_name)}</td>
      <td class="py-2.5 px-2 text-center font-bold">${d.total}</td>
      <td class="py-2.5 px-2 text-center text-emerald-700 font-semibold">${d.completed}</td>
      <td class="py-2.5 px-2 text-center text-purple-700 font-semibold">${d.pending_confirm}</td>
      <td class="py-2.5 px-2 text-center text-rose-600 font-semibold">${d.overdue}</td>
    </tr>`).join('') || '<tr><td colspan="5" class="py-6 text-center text-slate-400">Chưa có dữ liệu</td></tr>';

  document.getElementById('reportBySourceBody').innerHTML = data.by_source.map((s) => `
    <tr>
      <td class="py-2.5 px-3 font-medium text-slate-800">${esc(s.source_label)}</td>
      <td class="py-2.5 px-2 text-center font-bold">${s.total}</td>
      <td class="py-2.5 px-2 text-center text-emerald-700 font-semibold">${s.completed}</td>
      <td class="py-2.5 px-2 text-center text-rose-600 font-semibold">${s.overdue}</td>
    </tr>`).join('') || '<tr><td colspan="4" class="py-6 text-center text-slate-400">Chưa có dữ liệu</td></tr>';

  document.getElementById('reportByStaffBody').innerHTML = data.by_staff.map((s) => `
    <tr>
      <td class="py-2.5 px-3 font-semibold text-slate-800">${esc(s.full_name)}</td>
      <td class="py-2.5 px-3 text-slate-600">${esc(s.position)}</td>
      <td class="py-2.5 px-2 text-center font-bold bg-blue-50/40">${s.lead_total}</td>
      <td class="py-2.5 px-2 text-center text-emerald-700 font-semibold bg-blue-50/40">${s.lead_ontime}</td>
      <td class="py-2.5 px-2 text-center text-amber-700 font-semibold bg-blue-50/40">${s.lead_late}</td>
      <td class="py-2.5 px-2 text-center text-rose-600 font-semibold bg-blue-50/40">${s.lead_overdue}</td>
      <td class="py-2.5 px-2 text-center font-bold bg-amber-50/40">${s.coord_total}</td>
      <td class="py-2.5 px-2 text-center text-emerald-700 font-semibold bg-amber-50/40">${s.coord_completed}</td>
    </tr>`).join('') || '<tr><td colspan="8" class="py-6 text-center text-slate-400">Chưa có phân công công chức</td></tr>';
}

// =========================================================================
// ADMIN TAB (VPS ONLY)
// =========================================================================
async function loadAdminData() {
  const year = encodeURIComponent(getTrackingYear());
  const [uRes, dRes, sRes, gRes] = await Promise.all([
    api('/api/admin/users'),
    api(`/api/admin/departments?year=${year}`),
    api(`/api/admin/staff?year=${year}`),
    api('/api/admin/task-groups')
  ]);
  state.adminDepartments = dRes.departments;
  state.departments = dRes.departments.filter((d) => Boolean(d.is_active));
  state.adminStaff = sRes.staff;
  state.adminStaffYear = sRes.year || (state.today ? state.today.slice(0, 4) : String(new Date().getFullYear()));
  state.staff = sRes.staff.filter((s) => Boolean(s.is_active));
  state.taskGroups = gRes.task_groups;

  const filterDeptEl = document.getElementById('adminStaffFilterDept');
  if (filterDeptEl) {
    const prevVal = filterDeptEl.value;
    filterDeptEl.innerHTML = '<option value="">-- Tất cả phòng --</option>' +
      state.adminDepartments.map((d) => `<option value="${d.id}">${esc(d.name)}${d.is_active ? '' : ' (Tạm dừng)'}</option>`).join('');
    filterDeptEl.value = prevVal;
  }

  document.getElementById('adminUsersBody').innerHTML = uRes.users.map((u) => `
    <tr>
      <td class="py-2 px-3 font-bold">${esc(u.username)}</td>
      <td class="py-2 px-3">${esc(u.department_name)}</td>
      <td class="py-2 px-2 text-center">
        <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold ${u.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-700'}">${u.is_active ? 'Hoạt động' : 'Đã khóa'}</span>
      </td>
      <td class="py-2 px-2 text-center">
        <button type="button" onclick="toggleUserActive(${u.id}, ${u.is_active ? 'false' : 'true'})" class="px-2 py-0.5 border rounded text-[11px] cursor-pointer ${u.is_active ? 'text-rose-700 border-rose-300 hover:bg-rose-50' : 'text-emerald-700 border-emerald-300 hover:bg-emerald-50'}">
          ${u.is_active ? 'Khóa' : 'Mở'}
        </button>
      </td>
    </tr>`).join('');

  const deptYear = dRes.year || state.adminStaffYear;
  document.getElementById('adminDeptsBody').innerHTML = dRes.departments.map((d) => {
    const active = Boolean(d.is_active);
    const isVps = Boolean(d.is_vps);
    const hasYearTasks = Number(d.tasks_in_year || 0) > 0;
    const hasAnyTasks = Number(d.total_tasks || 0) > 0;
    const hasMembers = Number(d.staff_count || 0) > 0 || Number(d.user_count || 0) > 0;
    const canDelete = !isVps && !hasYearTasks && !hasAnyTasks && !hasMembers;
    const delTitle = isVps
      ? 'Không thể xóa Văn phòng Sở'
      : hasYearTasks
        ? `Đã phát sinh ${d.tasks_in_year} nhiệm vụ năm ${deptYear} — không thể xóa, hãy dùng Tạm dừng`
        : hasAnyTasks
          ? 'Đã có dữ liệu nhiệm vụ lịch sử — không thể xóa, hãy dùng Tạm dừng'
          : hasMembers
            ? `Vẫn còn ${d.staff_count} công chức / ${d.user_count} tài khoản — hãy chuyển/xóa hết hoặc dùng Tạm dừng`
            : 'Xóa phòng/đơn vị khỏi danh mục';
    return `
      <tr class="${active ? '' : 'bg-slate-50/80 text-slate-400'}">
        <td class="py-2 px-3 font-bold">${esc(d.code)}</td>
        <td class="py-2 px-3">
          <div class="font-medium ${active ? 'text-slate-800' : 'text-slate-500'}">${esc(d.name)}</div>
          <div class="text-[10px] text-slate-400">Viết tắt: ${esc(d.short_name)}${hasYearTasks ? ` • ${d.tasks_in_year} NV năm ${esc(deptYear)}` : ''}</div>
        </td>
        <td class="py-2 px-2 text-center">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold ${active ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">${active ? 'Hoạt động' : 'Tạm dừng'}</span>
        </td>
        <td class="py-2 px-2 text-center whitespace-nowrap">
          <div class="inline-flex items-center gap-1">
            <button type="button" onclick="openEditAdminDeptModal(${d.id})" class="px-2 py-0.5 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded text-[11px] cursor-pointer">Sửa</button>
            ${!isVps ? `<button type="button" onclick="toggleDeptActive(${d.id}, ${active ? 'false' : 'true'})" class="px-2 py-0.5 border rounded text-[11px] cursor-pointer ${active ? 'text-amber-800 border-amber-300 hover:bg-amber-50' : 'text-emerald-700 border-emerald-300 hover:bg-emerald-50'}">${active ? 'Tạm dừng' : 'Kích hoạt'}</button>` : ''}
            <button type="button" onclick="deleteAdminDept(${d.id}, '${esc(d.name)}')" title="${esc(delTitle)}" ${canDelete ? '' : 'disabled'} class="px-2 py-0.5 border rounded text-[11px] ${canDelete ? 'text-rose-700 border-rose-300 hover:bg-rose-50 cursor-pointer' : 'text-slate-300 border-slate-200 bg-slate-50 cursor-not-allowed'}">Xóa</button>
          </div>
        </td>
      </tr>`;
  }).join('');

  renderAdminStaffTable();

  document.getElementById('adminGroupsBody').innerHTML = gRes.task_groups.map((g) => `
    <tr>
      <td class="py-2 px-3 font-bold">${esc(g.code)}</td>
      <td class="py-2 px-3">${esc(g.name)}</td>
    </tr>`).join('');
}

function renderAdminStaffTable() {
  const deptFilter = document.getElementById('adminStaffFilterDept')?.value || '';
  const kw = (document.getElementById('adminStaffSearch')?.value || '').trim().toLowerCase();
  const list = (state.adminStaff || []).filter((s) => {
    if (deptFilter && Number(s.department_id) !== Number(deptFilter)) return false;
    if (kw) {
      const hay = `${s.full_name} ${s.position || ''} ${s.email || ''} ${s.department_name || ''}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  const tbody = document.getElementById('adminStaffBody');
  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="py-6 text-center text-slate-400">Không tìm thấy công chức phù hợp.</td></tr>';
    return;
  }

  tbody.innerHTML = list.map((s) => {
    const active = Boolean(s.is_active);
    const hasYearTasks = Number(s.tasks_in_year || 0) > 0;
    const hasAnyTasks = Number(s.total_tasks || 0) > 0;
    const canDelete = !hasYearTasks && !hasAnyTasks;
    const deleteTitle = hasYearTasks
      ? `Đã phát sinh ${s.tasks_in_year} nhiệm vụ trong năm ${state.adminStaffYear} — không thể xóa, hãy dùng Tạm dừng`
      : hasAnyTasks
        ? 'Đã có dữ liệu nhiệm vụ lịch sử — không thể xóa, hãy dùng Tạm dừng'
        : 'Xóa công chức khỏi danh mục';
    return `
      <tr class="${active ? '' : 'bg-slate-50/80 text-slate-400'}">
        <td class="py-2 px-3">
          <div class="font-semibold ${active ? 'text-slate-800' : 'text-slate-500'}">${esc(s.full_name)}</div>
          ${s.email ? `<div class="text-[10px] text-slate-400">${esc(s.email)}</div>` : ''}
          ${hasYearTasks ? `<span class="inline-block mt-0.5 text-[10px] px-1.5 py-0.2 rounded bg-blue-50 text-blue-700 border border-blue-200">${s.tasks_in_year} NV năm ${esc(state.adminStaffYear)}</span>` : ''}
        </td>
        <td class="py-2 px-3 text-slate-600">${esc(s.position)}</td>
        <td class="py-2 px-3">${esc(s.department_short_name)}</td>
        <td class="py-2 px-2 text-center">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold ${active ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">${active ? 'Đang công tác' : 'Tạm dừng'}</span>
        </td>
        <td class="py-2 px-2 text-center whitespace-nowrap">
          <div class="inline-flex items-center gap-1">
            <button type="button" onclick="openEditAdminStaffModal(${s.id})" class="px-2 py-0.5 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded text-[11px] cursor-pointer">Sửa</button>
            <button type="button" onclick="toggleStaffActive(${s.id}, ${active ? 'false' : 'true'})" class="px-2 py-0.5 border rounded text-[11px] cursor-pointer ${active ? 'text-amber-800 border-amber-300 hover:bg-amber-50' : 'text-emerald-700 border-emerald-300 hover:bg-emerald-50'}">
              ${active ? 'Tạm dừng' : 'Kích hoạt'}
            </button>
            <button type="button" onclick="deleteAdminStaff(${s.id}, '${esc(s.full_name)}')" title="${esc(deleteTitle)}" ${canDelete ? '' : 'disabled'} class="px-2 py-0.5 border rounded text-[11px] ${canDelete ? 'text-rose-700 border-rose-300 hover:bg-rose-50 cursor-pointer' : 'text-slate-300 border-slate-200 bg-slate-50 cursor-not-allowed'}">
              Xóa
            </button>
          </div>
        </td>
      </tr>`;
  }).join('');
}

async function toggleUserActive(id, isActive) {
  try {
    await api(`/api/admin/users/${id}`, { method: 'PUT', body: { is_active: isActive } });
    showToast(isActive ? 'Đã mở khóa tài khoản.' : 'Đã khóa tài khoản.');
    loadAdminData();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function toggleStaffActive(id, isActive) {
  const msg = isActive
    ? 'Kích hoạt lại công chức này để tiếp tục phân công nhiệm vụ?'
    : 'Tạm dừng công chức này (chuyển công tác)? Lịch sử nhiệm vụ cũ vẫn được giữ nguyên và tên sẽ ẩn khỏi danh sách phân công mới.';
  if (!confirm(msg)) return;
  try {
    await api(`/api/admin/staff/${id}`, { method: 'PUT', body: { is_active: isActive } });
    showToast(isActive ? 'Đã kích hoạt lại công chức.' : 'Đã chuyển trạng thái công chức sang Tạm dừng.');
    loadAdminData();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function deleteAdminStaff(id, fullName) {
  if (!confirm(`Xóa vĩnh viễn công chức "${fullName}" khỏi danh mục?`)) return;
  try {
    await api(`/api/admin/staff/${id}`, { method: 'DELETE' });
    showToast(`Đã xóa công chức "${fullName}".`);
    loadAdminData();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openAdminUserModal() {
  state.adminMode = 'user';
  state.adminEditId = null;
  document.getElementById('adminModalTitle').textContent = 'Thêm tài khoản đơn vị';
  document.getElementById('adminModalFields').innerHTML = `
    <div><label class="block font-semibold mb-1">Tên đăng nhập *</label><input name="username" required class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Tên hiển thị *</label><input name="display_name" required class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Mật khẩu *</label><input name="password" value="Snv@2026" required class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Đơn vị *</label>
      <select name="department_id" class="w-full border rounded-lg px-3 py-2 bg-white">${state.departments.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select>
    </div>
    <div><label class="block font-semibold mb-1">Vai trò</label>
      <select name="role" class="w-full border rounded-lg px-3 py-2 bg-white"><option value="DEPARTMENT">Phòng chuyên môn</option><option value="VPS">Văn phòng Sở</option></select>
    </div>`;
  openModal('modalAdminEntity');
}

async function toggleDeptActive(id, isActive) {
  const msg = isActive
    ? 'Kích hoạt lại phòng/đơn vị này để tiếp tục giao nhiệm vụ?'
    : 'Tạm dừng phòng/đơn vị này (thay đổi cơ cấu tổ chức)? Lịch sử nhiệm vụ cũ vẫn được giữ nguyên và đơn vị sẽ ẩn khỏi danh sách giao việc mới.';
  if (!confirm(msg)) return;
  try {
    await api(`/api/admin/departments/${id}`, { method: 'PUT', body: { is_active: isActive } });
    showToast(isActive ? 'Đã kích hoạt lại đơn vị.' : 'Đã chuyển trạng thái đơn vị sang Tạm dừng.');
    loadAdminData();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function deleteAdminDept(id, deptName) {
  if (!confirm(`Xóa vĩnh viễn đơn vị "${deptName}" khỏi danh mục?`)) return;
  try {
    await api(`/api/admin/departments/${id}`, { method: 'DELETE' });
    showToast(`Đã xóa đơn vị "${deptName}".`);
    loadAdminData();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openAdminDeptModal() {
  state.adminMode = 'dept';
  state.adminEditId = null;
  document.getElementById('adminModalTitle').textContent = 'Thêm phòng / đơn vị';
  document.getElementById('adminModalFields').innerHTML = `
    <div><label class="block font-semibold mb-1">Mã phòng *</label><input name="code" required placeholder="VD: P_MOI" class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Tên đầy đủ *</label><input name="name" required class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Tên viết tắt</label><input name="short_name" class="w-full border rounded-lg px-3 py-2" /></div>`;
  openModal('modalAdminEntity');
}

function openEditAdminDeptModal(id) {
  const d = (state.adminDepartments || []).find((x) => Number(x.id) === Number(id));
  if (!d) return;
  state.adminMode = 'dept';
  state.adminEditId = d.id;
  document.getElementById('adminModalTitle').textContent = `Sửa phòng / đơn vị — ${d.name}`;
  document.getElementById('adminModalFields').innerHTML = `
    <div><label class="block font-semibold mb-1">Mã phòng *</label><input name="code" value="${esc(d.code)}" required ${d.is_vps ? 'readonly class="w-full border rounded-lg px-3 py-2 bg-slate-100 text-slate-500"' : 'class="w-full border rounded-lg px-3 py-2"'} /></div>
    <div><label class="block font-semibold mb-1">Tên đầy đủ *</label><input name="name" value="${esc(d.name)}" required class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Tên viết tắt</label><input name="short_name" value="${esc(d.short_name || '')}" class="w-full border rounded-lg px-3 py-2" /></div>`;
  openModal('modalAdminEntity');
}

function openAdminStaffModal() {
  state.adminMode = 'staff';
  state.adminEditId = null;
  document.getElementById('adminModalTitle').textContent = 'Thêm công chức vào danh mục';
  document.getElementById('adminModalFields').innerHTML = `
    <div><label class="block font-semibold mb-1">Họ và tên *</label><input name="full_name" required class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Chức vụ</label><input name="position" value="Công chức" class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Email công vụ</label><input name="email" type="email" placeholder="ten.snv@sonla.gov.vn" class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Thuộc đơn vị *</label>
      <select name="department_id" class="w-full border rounded-lg px-3 py-2 bg-white">${state.departments.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select>
    </div>`;
  openModal('modalAdminEntity');
}

function openEditAdminStaffModal(id) {
  const s = (state.adminStaff || []).find((x) => Number(x.id) === Number(id));
  if (!s) return;
  state.adminMode = 'staff';
  state.adminEditId = s.id;
  document.getElementById('adminModalTitle').textContent = `Sửa thông tin công chức — ${s.full_name}`;
  document.getElementById('adminModalFields').innerHTML = `
    <div><label class="block font-semibold mb-1">Họ và tên *</label><input name="full_name" value="${esc(s.full_name)}" required class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Chức vụ</label><input name="position" value="${esc(s.position || '')}" class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Email công vụ</label><input name="email" type="email" value="${esc(s.email || '')}" placeholder="ten.snv@sonla.gov.vn" class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Thuộc đơn vị *</label>
      <select name="department_id" class="w-full border rounded-lg px-3 py-2 bg-white">${state.departments.map((d) => `<option value="${d.id}" ${Number(d.id) === Number(s.department_id) ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>
    </div>`;
  openModal('modalAdminEntity');
}

function openAdminGroupModal() {
  state.adminMode = 'group';
  state.adminEditId = null;
  document.getElementById('adminModalTitle').textContent = 'Thêm nhóm nhiệm vụ';
  document.getElementById('adminModalFields').innerHTML = `
    <div><label class="block font-semibold mb-1">Mã nhóm *</label><input name="code" required placeholder="VD: N6" class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Tên nhóm nhiệm vụ *</label><input name="name" required class="w-full border rounded-lg px-3 py-2" /></div>
    <div><label class="block font-semibold mb-1">Mô tả</label><input name="description" class="w-full border rounded-lg px-3 py-2" /></div>`;
  openModal('modalAdminEntity');
}

document.getElementById('adminStaffFilterDept')?.addEventListener('change', renderAdminStaffTable);
document.getElementById('adminStaffSearch')?.addEventListener('input', renderAdminStaffTable);

document.getElementById('formAdminEntity').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const body = Object.fromEntries(fd.entries());
  const mapUrl = {
    user: '/api/admin/users',
    dept: '/api/admin/departments',
    staff: '/api/admin/staff',
    group: '/api/admin/task-groups'
  };
  try {
    const isEdit = Boolean(state.adminEditId);
    const url = isEdit ? `${mapUrl[state.adminMode]}/${state.adminEditId}` : mapUrl[state.adminMode];
    await api(url, { method: isEdit ? 'PUT' : 'POST', body });
    closeModal('modalAdminEntity');
    state.adminEditId = null;
    showToast(isEdit ? 'Đã cập nhật thông tin thành công!' : 'Đã lưu danh mục thành công!');
    loadAdminData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// =========================================================================
// VNPT-iOFFICE QUICK PASTE PARSER (GIỮ TỪ MẪU HTML)
// =========================================================================
function parseVNDateToISO(vn) {
  const m = String(vn || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return '';
  return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

function normalizeViText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findWordMatchIndex(normText, normToken) {
  if (!normText || !normToken) return -1;
  const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(normToken)}(?=$|[^a-z0-9])`, 'i');
  const m = re.exec(normText);
  if (!m) return -1;
  return m.index + (m[0].length - normToken.length);
}

const DEPT_ALIAS_BY_CODE = {
  VPS: ['vps', 'vp so', 'van phong so', 'van phong'],
  TCCB: ['tccb', 'tc-cb', 'tc cb', 'to chuc can bo', 'to chuc bien che', 'phong tccb'],
  XDCQ: ['xdcq', 'xdcq&cttn', 'xay dung chinh quyen', 'phong xdcq'],
  CCHC: ['cchc', 'cchc&vtlt', 'cai cach hanh chinh', 'phong cchc'],
  TDKT: ['tdkt', 'thi dua khen thuong', 'thi dua, khen thuong', 'ban tdkt', 'phong tdkt'],
  KHTC: ['khtc', 'kh-tc', 'kh tc', 'ke hoach tai chinh', 'ke hoach - tai chinh', 'phong khtc'],
  LDVL: ['ldvl', 'ncc', 'ncc&ldvl', 'nguoi co cong', 'lao dong viec lam', 'lao dong, viec lam', 'phong ldvl', 'phong ncc'],
  TTLTVLNCC: ['ttlt', 'ttltvlncc', 'tt ltvlncc', 'trung tam luu tru', 'trung tam']
};

function getDeptAliases(dept) {
  const code = String(dept.code || '').toUpperCase();
  const base = new Set(DEPT_ALIAS_BY_CODE[code] || []);
  if (dept.code) base.add(normalizeViText(dept.code));
  if (dept.short_name) {
    const sn = normalizeViText(dept.short_name);
    base.add(sn);
    base.add(sn.replace(/^(phong|p\.?|ban|tt\.?)\s+/i, '').trim());
  }
  if (dept.name) {
    const nm = normalizeViText(dept.name);
    base.add(nm);
    base.add(nm.replace(/^(phong|ban|trung tam)\s+/i, '').trim());
  }
  return Array.from(base).filter((a) => a && a.length >= 2);
}

function matchDepartmentByUnitLabel(unitLabel, departments) {
  const normUnit = normalizeViText(unitLabel);
  if (!normUnit || !departments || !departments.length) return null;
  let best = null;
  let bestLen = -1;
  for (const d of departments) {
    for (const alias of getDeptAliases(d)) {
      if (normUnit === alias || findWordMatchIndex(normUnit, alias) >= 0) {
        if (alias.length > bestLen) {
          best = d;
          bestLen = alias.length;
        }
      }
    }
  }
  return best;
}

function parseIOfficeDirectives(normalized) {
  const idx = normalized.search(/(?:Bút\s*phê\s*lãnh\s*đạo|Ý\s*kiến\s*chỉ\s*đạo|Bút\s*phê)\s*:?/i);
  let section = idx >= 0
    ? normalized.slice(idx).replace(/^(?:Bút\s*phê\s*lãnh\s*đạo|Ý\s*kiến\s*chỉ\s*đạo|Bút\s*phê)\s*:?\s*/i, '')
    : normalized;
  const footerIdx = section.search(/\n\s*(?:Phiên\s*bản\s+\d|©\s*\d{4}|Lời\s*mời\s*kết\s*bạn)/i);
  if (footerIdx >= 0) section = section.slice(0, footerIdx);

  const lines = section.split('\n').map((l) => l.trim()).filter(Boolean);
  const entries = [];
  let current = null;
  let lastField = '';
  const headerRe = /^(.+?)\s*[-–—]\s*(.+?)\s*\((\d{1,2}\/\d{1,2}\/\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)\)/;

  const parseTransferItems = (body, targetEntry) => {
    const itemRe = /([^,(]+?)\(([^)]+)\)/g;
    let m;
    while ((m = itemRe.exec(body)) !== null) {
      targetEntry.transferred.push({
        unit: m[1].replace(/^[,;\s]+/, '').trim(),
        person: m[2].trim()
      });
    }
  };

  for (const line of lines) {
    const hm = line.match(headerRe);
    if (hm && !/^[-•–]?\s*(?:Chuyển|Nội\s*dung)\s*:/i.test(line)) {
      if (current) entries.push(current);
      current = {
        actorName: hm[1].trim(),
        actorUnit: hm[2].trim(),
        timestamp: hm[3].trim(),
        transferred: [],
        content: ''
      };
      lastField = 'header';
      continue;
    }

    const contentInline = line.match(/^[-•–]?\s*Nội\s*dung\s*:\s*(.*)$/i);
    if (contentInline) {
      if (!current) {
        current = { actorName: '', actorUnit: '', timestamp: '', transferred: [], content: '' };
      }
      const text = contentInline[1].trim();
      current.content = current.content ? `${current.content} ${text}` : text;
      lastField = 'content';
      continue;
    }

    const transferInline = line.match(/^[-•–]?\s*Chuyển\s*:\s*(.*)$/i);
    if (transferInline) {
      if (!current) {
        current = { actorName: '', actorUnit: '', timestamp: '', transferred: [], content: '' };
      }
      const parts = transferInline[1].split(/\bNội\s*dung\s*:\s*/i);
      parseTransferItems(parts[0].trim(), current);
      if (parts[1]) {
        const text = parts[1].trim();
        current.content = current.content ? `${current.content} ${text}` : text;
        lastField = 'content';
      } else {
        lastField = 'transfer';
      }
      continue;
    }

    if (!current) continue;
    if (lastField === 'content') {
      current.content = `${current.content} ${line}`;
    } else if (lastField === 'transfer') {
      parseTransferItems(line, current);
    }
  }
  if (current) entries.push(current);
  return entries;
}

function detectDeadlineFromText(text, fallbackYear) {
  if (!text) return '';
  const fullMatch = text.match(/(?:trước(?:\s*ngày)?|hạn(?:\s*xử\s*lý|\s*hoàn\s*thành)?|chậm\s*nhất(?:\s*ngày)?|xong\s*trước(?:\s*ngày)?|ngày)\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{4})/i)
    || text.match(/(\d{1,2}\/\d{1,2}\/\d{4})/);
  if (fullMatch) return parseVNDateToISO(fullMatch[1]);
  const shortMatch = text.match(/(?:trước(?:\s*ngày)?|hạn(?:\s*xử\s*lý|\s*hoàn\s*thành)?|chậm\s*nhất(?:\s*ngày)?|xong\s*trước(?:\s*ngày)?)\s*:?\s*(\d{1,2})\/(\d{1,2})(?!\/\d)/i);
  if (shortMatch && fallbackYear) {
    return `${fallbackYear}-${shortMatch[2].padStart(2, '0')}-${shortMatch[1].padStart(2, '0')}`;
  }
  return '';
}

function detectDepartmentsFromDirective(content, departments) {
  if (!content || !departments || !departments.length) return { ownerDept: null, coordDepts: [] };
  const normContent = normalizeViText(content);
  const matches = [];
  for (const d of departments) {
    let earliest = -1;
    for (const alias of getDeptAliases(d)) {
      const pos = findWordMatchIndex(normContent, alias);
      if (pos >= 0 && (earliest < 0 || pos < earliest)) {
        earliest = pos;
      }
    }
    if (earliest >= 0) {
      matches.push({ dept: d, pos: earliest });
    }
  }
  matches.sort((a, b) => a.pos - b.pos);
  const ownerDept = matches.length ? matches[0].dept : null;
  let coordDepts = matches.slice(1).map((m) => m.dept);
  if (ownerDept && /(?:tat ca cac phong|cac phong|cac don vi|toan so)/i.test(normContent)) {
    coordDepts = departments.filter((d) => Number(d.id) !== Number(ownerDept.id));
  }
  return { ownerDept, coordDepts };
}

function detectStaffFromDirectives(entries, targetDeptId, staffList, departments) {
  if (!entries.length || !targetDeptId || !staffList || !staffList.length) {
    return { leadStaff: null, coordStaff: [], deptDirective: '' };
  }
  const deptStaff = staffList.filter((s) => Number(s.department_id) === Number(targetDeptId));
  if (!deptStaff.length) return { leadStaff: null, coordStaff: [], deptDirective: '' };

  const relevantEntries = entries.filter((e) => {
    const actorDept = matchDepartmentByUnitLabel(e.actorUnit, departments);
    return actorDept && Number(actorDept.id) === Number(targetDeptId);
  });
  const candidateEntries = relevantEntries.length ? [...relevantEntries, ...entries.filter((e) => !relevantEntries.includes(e))] : entries;

  const findStaffMatchesInEntry = (entry) => {
    const content = entry.content || '';
    const normContent = normalizeViText(content);
    const transferredNames = new Set(
      (entry.transferred || [])
        .filter((tr) => {
          const td = matchDepartmentByUnitLabel(tr.unit, departments);
          return !td || Number(td.id) === Number(targetDeptId);
        })
        .map((tr) => normalizeViText(tr.person))
    );

    const hits = [];
    if (normContent) {
      for (const s of deptStaff) {
        const normFull = normalizeViText(s.full_name);
        const parts = normFull.split(' ').filter(Boolean);
        if (!parts.length) continue;
        const given = parts[parts.length - 1];
        const lastTwo = parts.length >= 2 ? parts.slice(-2).join(' ') : '';
        const initials = parts.map((p) => p[0]).join('');
        const shortInit = parts.length >= 2 ? `${parts.slice(0, -1).map((p) => p[0]).join('')} ${given}` : '';
        const dottedInit = parts.length >= 2 ? `${parts.slice(0, -1).map((p) => p[0]).join('.')}.${given}` : '';

        const tokens = [
          { tok: normFull, prio: 4 },
          ...(lastTwo ? [{ tok: lastTwo, prio: 3 }] : []),
          ...(shortInit ? [{ tok: shortInit, prio: 3 }] : []),
          ...(dottedInit ? [{ tok: dottedInit, prio: 3 }] : []),
          ...(initials.length >= 3 ? [{ tok: initials, prio: 2 }] : []),
          ...(given.length >= 2 ? [{ tok: given, prio: 1 }] : [])
        ];

        let bestHit = null;
        for (const t of tokens) {
          const pos = findWordMatchIndex(normContent, t.tok);
          if (pos >= 0) {
            if (!bestHit || t.prio > bestHit.prio || (t.prio === bestHit.prio && pos < bestHit.pos)) {
              bestHit = { staff: s, pos, prio: t.prio, inTransfer: transferredNames.has(normFull) };
            }
          }
        }
        if (bestHit) hits.push(bestHit);
      }
    }

    const dedupByPos = new Map();
    for (const h of hits) {
      const key = `${h.pos}`;
      const prev = dedupByPos.get(key);
      if (!prev || h.prio > prev.prio || (h.prio === prev.prio && h.inTransfer && !prev.inTransfer)) {
        dedupByPos.set(key, h);
      }
    }
    const ordered = Array.from(dedupByPos.values()).sort((a, b) => a.pos - b.pos);
    if (ordered.length) {
      return {
        leadStaff: ordered[0].staff,
        coordStaff: ordered.slice(1).map((x) => x.staff),
        deptDirective: content
      };
    }

    const matchedTransferred = deptStaff.filter((s) => transferredNames.has(normalizeViText(s.full_name)));
    if (matchedTransferred.length === 1) {
      return { leadStaff: matchedTransferred[0], coordStaff: [], deptDirective: content };
    }
    return null;
  };

  for (let i = relevantEntries.length - 1; i >= 0; i--) {
    const found = findStaffMatchesInEntry(relevantEntries[i]);
    if (found) return found;
  }
  for (let i = candidateEntries.length - 1; i >= 0; i--) {
    if (relevantEntries.includes(candidateEntries[i])) continue;
    const found = findStaffMatchesInEntry(candidateEntries[i]);
    if (found) return found;
  }
  return { leadStaff: null, coordStaff: [], deptDirective: '' };
}

function parseIOfficeRawText(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const normalized = raw
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\t+/g, ' ')
    .replace(/\r\n?/g, '\n');

  let code = '';
  const codeMatch = normalized.match(/Số\s*(?:,\s*)?ký\s*hiệu\s*:\s*([^\n]+)/i);
  if (codeMatch) {
    code = codeMatch[1].split(/\s*[-–]\s*Ngày\s*ban\s*hành\s*:|\s*Cơ\s*quan\s*ban\s*hành\s*:|\s*Ngày\s*đến\s*:|\s*Số\s*đến\s*:/i)[0].trim();
  }
  let agency = '';
  const agencyMatch = normalized.match(/Cơ\s*quan\s*ban\s*hành\s*:\s*([^\n]+)/i);
  if (agencyMatch) {
    agency = agencyMatch[1].split(/\s*Nơi\s*lưu\s*bản\s*chính\s*:|\s*Người\s*ký\s*:|\s*Loại\s*văn\s*bản\s*:/i)[0].trim();
  }
  let source = 'so_nganh';
  if (/Bộ\s+|Chính\s*phủ|Thủ\s*tướng|Ban\s*Tổ\s*chức\s*Trung\s*ương/i.test(agency) || /\/BNV-|\/VPCP-|\/BTP-|\/BTC-/i.test(code)) {
    source = 'bo_nganh_tw';
  } else if (/UBND\s*tỉnh|Ủy\s*ban\s*nhân\s*dân\s*tỉnh|Tỉnh\s*ủy|HĐND\s*tỉnh/i.test(agency) || /\/UBND-|\/TU-|\/HĐND-/i.test(code)) {
    source = 'ubnd_tinh';
  }
  let title = '';
  const titleMatch = normalized.match(/Trích\s*yếu(?:\s*nội\s*dung)?\s*:\s*([\s\S]*?)(?=\n?\s*[-•–]?\s*(?:Số\s*đến\s*:|Số\s*(?:,\s*)?ký\s*hiệu\s*:|Cơ\s*quan\s*ban\s*hành\s*:|Hạn\s*xử\s*lý\s*:|Loại\s*văn\s*bản\s*:))/i);
  if (titleMatch) title = titleMatch[1].replace(/\s+/g, ' ').replace(/\s*[-–]\s*$/, '').trim();

  const startMatch = normalized.match(/(?:Ngày\s*ban\s*hành|Ngày\s*đến|Ngày\s*duyệt)\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i);
  const startDate = startMatch ? parseVNDateToISO(startMatch[1]) : '';
  const fallbackYear = startDate ? startDate.slice(0, 4) : (state.today ? state.today.slice(0, 4) : String(new Date().getFullYear()));
  const dueMatch = normalized.match(/Hạn\s*xử\s*lý\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i);
  let dueDate = dueMatch ? parseVNDateToISO(dueMatch[1]) : '';

  const approverMatch = normalized.match(/Lãnh\s*đạo\s*phê\s*duyệt\s*:\s*([^\n]+)/i);
  const approverName = approverMatch ? normalizeViText(approverMatch[1]) : '';

  const directives = parseIOfficeDirectives(normalized);
  let leaderDirective = '';
  let ownerDept = null;
  let coordDepts = [];

  const orderedLeaderEntries = [
    ...directives.filter((e) => approverName && normalizeViText(e.actorName) === approverName && e.content),
    ...directives.filter((e) => e.content)
  ];
  for (const entry of orderedLeaderEntries) {
    const det = detectDepartmentsFromDirective(entry.content, state.departments);
    if (det.ownerDept) {
      ownerDept = det.ownerDept;
      coordDepts = det.coordDepts;
      leaderDirective = entry.content;
      break;
    }
  }
  if (!leaderDirective && orderedLeaderEntries.length) {
    leaderDirective = orderedLeaderEntries[0].content;
  }

  if (!dueDate) {
    for (const entry of orderedLeaderEntries) {
      const d = detectDeadlineFromText(entry.content, fallbackYear);
      if (d) { dueDate = d; break; }
    }
  }

  const targetDeptId = state.user && state.user.role === 'DEPARTMENT'
    ? state.user.department_id
    : (ownerDept ? ownerDept.id : (state.user ? state.user.department_id : null));
  const staffDet = detectStaffFromDirectives(directives, targetDeptId, state.staff, state.departments);

  if (!code && !title && !ownerDept && !staffDet.leadStaff) return null;
  return {
    code,
    title,
    source,
    startDate,
    dueDate,
    ownerDept,
    coordDepts,
    leadStaff: staffDet.leadStaff,
    coordStaff: staffDet.coordStaff,
    leaderDirective,
    deptDirective: staffDet.deptDirective
  };
}

function applyParsedIOffice(parsed) {
  if (!parsed) return;
  if (parsed.code) document.getElementById('taskCode').value = parsed.code;
  if (parsed.title) document.getElementById('taskTitle').value = parsed.title;
  document.getElementById('taskSource').value = parsed.source;
  if (parsed.startDate) document.getElementById('taskStartDate').value = parsed.startDate;
  if (parsed.dueDate) {
    setNoDeadlineUI(false);
    document.getElementById('taskDueDate').value = parsed.dueDate;
  } else {
    setNoDeadlineUI(true);
  }

  if (state.user.role === 'VPS' && parsed.ownerDept) {
    document.getElementById('taskDept').value = String(parsed.ownerDept.id);
  }
  syncTaskFormDynamicSections();

  if (state.user.role === 'VPS' && parsed.ownerDept) {
    renderCoordDeptsCheckboxes((parsed.coordDepts || []).map((d) => d.id));
  }

  const inlineVisible = !document.getElementById('taskInlineAssignSection').classList.contains('hidden');
  if (inlineVisible && (parsed.leadStaff || (parsed.coordStaff && parsed.coordStaff.length))) {
    const leadId = parsed.leadStaff ? String(parsed.leadStaff.id) : '';
    const leadSel = document.getElementById('taskInlineLeadStaff');
    leadSel.innerHTML = staffOptionsHtml(leadId);
    leadSel.value = leadId;
    renderCoordStaffCheckboxes(
      'taskInlineCoordList',
      'taskInlineLeadStaff',
      'taskInlineCoordsSelectAll',
      (parsed.coordStaff || []).map((s) => s.id)
    );
  }

  const noteEl = document.getElementById('taskNote');
  if (noteEl && !noteEl.value.trim() && parsed.leaderDirective) {
    noteEl.value = `Bút phê: ${parsed.leaderDirective}`;
  }

  const summaryParts = [];
  if (parsed.ownerDept) summaryParts.push(`Chủ trì: <strong>${esc(parsed.ownerDept.short_name || parsed.ownerDept.name)}</strong>`);
  if (parsed.coordDepts && parsed.coordDepts.length) {
    summaryParts.push(`Phối hợp: <strong>${esc(parsed.coordDepts.map((d) => d.short_name || d.name).join(', '))}</strong>`);
  }
  if (parsed.dueDate) summaryParts.push(`Hạn: <strong>${fmtDateVN(parsed.dueDate)}</strong>`);
  if (parsed.leadStaff) summaryParts.push(`Tham mưu: <strong>${esc(parsed.leadStaff.full_name)}</strong>`);
  if (parsed.coordStaff && parsed.coordStaff.length) {
    summaryParts.push(`CV phối hợp: <strong>${esc(parsed.coordStaff.map((s) => s.full_name).join(', '))}</strong>`);
  }
  const summaryEl = document.getElementById('iofficeParseSummary');
  if (summaryEl) {
    summaryEl.innerHTML = summaryParts.length
      ? `Đã nhận diện từ bút phê: ${summaryParts.join(' • ')}`
      : 'Đã bóc tách thông tin văn bản (chưa thấy tên phòng/công chức khớp trong nội dung bút phê).';
    summaryEl.classList.remove('hidden');
  }
  showToast(`Đã bóc tách văn bản ${parsed.code || ''} từ VNPT-iOffice!`);
}

function parseFromPasteBoxNow() {
  const box = document.getElementById('quickIOfficePasteBox');
  const parsed = parseIOfficeRawText(box.value);
  if (parsed) applyParsedIOffice(parsed);
  else showToast('Chưa nhận diện được dữ liệu VNPT-iOffice trong ô dán.', 'info');
}

function openQuickImportFromIOffice() {
  openAddTaskModal();
  readFromClipboardToForm(true);
}

async function readFromClipboardToForm(silent) {
  try {
    const text = await navigator.clipboard.readText();
    const parsed = parseIOfficeRawText(text);
    if (parsed) {
      document.getElementById('quickIOfficePasteBox').value = text.trim();
      applyParsedIOffice(parsed);
    } else if (!silent) {
      showToast('Chưa nhận diện được văn bản VNPT-iOffice trong bộ nhớ tạm.', 'info');
    }
  } catch {
    if (!silent) showToast('Hãy nhấn Ctrl+V trực tiếp vào ô màu tím.', 'info');
    document.getElementById('quickIOfficePasteBox').focus();
  }
}

document.getElementById('quickIOfficePasteBox').addEventListener('input', function () {
  const parsed = parseIOfficeRawText(this.value);
  if (parsed) applyParsedIOffice(parsed);
});
document.getElementById('quickIOfficePasteBox').addEventListener('paste', function () {
  setTimeout(() => {
    const parsed = parseIOfficeRawText(this.value);
    if (parsed) applyParsedIOffice(parsed);
  }, 0);
});

// =========================================================================
// EXPORT EXCEL & PRINT
// =========================================================================
function exportExcel() {
  const params = buildTaskQueryParams();
  window.location.href = `/api/tasks/export/excel?${params.toString()}`;
}

function printReport() {
  document.getElementById('printReportSub').textContent = `Đơn vị: ${state.user.department_name} • Năm theo dõi: ${getTrackingYear()} • Ngày in: ${fmtDateVN(state.today)}`;
  window.print();
}

// =========================================================================
// FILTER EVENTS
// =========================================================================
document.getElementById('filterPeriodType').addEventListener('change', function () {
  const pv = document.getElementById('filterPeriodVal');
  pv.innerHTML = '';
  if (this.value === 'month') {
    pv.disabled = false;
    pv.className = 'w-full bg-white text-slate-700 border border-slate-300 rounded-lg px-2 py-1.5 text-xs font-medium';
    for (let i = 1; i <= 12; i++) pv.innerHTML += `<option value="${i}">Tháng ${i}</option>`;
  } else if (this.value === 'quarter') {
    pv.disabled = false;
    pv.className = 'w-full bg-white text-slate-700 border border-slate-300 rounded-lg px-2 py-1.5 text-xs font-medium';
    for (let i = 1; i <= 4; i++) pv.innerHTML += `<option value="${i}">Quý ${i}</option>`;
  } else {
    pv.disabled = true;
    pv.className = 'w-full bg-slate-100 text-slate-500 border border-slate-300 rounded-lg px-2 py-1.5 text-xs font-medium';
    pv.innerHTML = '<option value="">--</option>';
  }
  loadTasks();
});

['filterProgress', 'filterPeriodVal', 'filterSource', 'filterDept', 'toggleVpsInternal'].forEach((id) => {
  document.getElementById(id).addEventListener('change', loadTasks);
});
document.getElementById('headerTrackingYear').addEventListener('change', (e) => {
  initTrackingYear(Number(e.target.value));
  if (state.activeTab === 'tasks') loadTasks();
  else if (state.activeTab === 'confirmations') loadConfirmQueue(state.confirmQueueFilter);
  else if (state.activeTab === 'reports') loadReports();
  else if (state.activeTab === 'admin') loadAdminData();
});
document.getElementById('filterKeyword').addEventListener('input', () => {
  clearTimeout(window._kwTimer);
  window._kwTimer = setTimeout(loadTasks, 220);
});
document.querySelectorAll('.col-toggle').forEach((cb) => cb.addEventListener('change', applyColumnVisibility));

bootstrap();
