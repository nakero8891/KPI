'use strict';

(function () {
  const kpiState = {
    config: null,
    activeSub: 'quarter',
    summaryQuarter: null,
    summaryAnnual: null,
    previewRows: [],
    previewMeta: null,
    previewFilter: 'all',
    savedIofficeDocs: [],
    savedFilter: 'all',
    selectedSavedDocIds: new Set(),
    linkContext: null,
    selectedLinkTaskId: null,
    convertContext: null,
    currentDetail: null,
    currentAnnualRow: null,
    activeModalTab: 'sources'
  };

  function getSelectedYear() {
    if (typeof getTrackingYear === 'function') return Number(getTrackingYear()) || new Date().getFullYear();
    return new Date().getFullYear();
  }

  function getSelectedQuarter() {
    const el = document.getElementById('kpiQuarter');
    return el ? Number(el.value) : Math.ceil((new Date().getMonth() + 1) / 3);
  }

  function getSelectedDeptId() {
    if (!state.user) return '';
    if (state.user.role !== 'VPS') return String(state.user.department_id);
    const el = document.getElementById('kpiDeptFilter');
    return el ? el.value : '';
  }

  function escapeHtml(str) {
    if (typeof esc === 'function') return esc(str);
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtNum(n) {
    const v = Math.round((Number(n) || 0) * 100) / 100;
    return String(v);
  }

  function ratingBadge(rating) {
    if (rating === 'Hoàn thành xuất sắc nhiệm vụ') {
      return '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[11px]">Xuất sắc</span>';
    }
    if (rating === 'Hoàn thành tốt nhiệm vụ') {
      return '<span class="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-bold text-[11px]">Hoàn thành tốt</span>';
    }
    if (rating === 'Hoàn thành nhiệm vụ') {
      return '<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[11px]">Hoàn thành</span>';
    }
    return '<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[11px]">Không HT</span>';
  }

  function statusBadge(status) {
    if (status === 'locked') return '<span class="px-2 py-0.5 rounded bg-slate-800 text-white font-semibold text-[11px]">Đã khóa sổ</span>';
    if (status === 'submitted') return '<span class="px-2 py-0.5 rounded bg-purple-100 text-purple-800 font-semibold text-[11px]">Đã gửi VPS</span>';
    return '<span class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold text-[11px]">Đang nhập</span>';
  }

  async function ensureKpiConfig() {
    if (!kpiState.config) {
      kpiState.config = await api('/api/kpi/config');
    }
    populateDeptFilter();
  }

  function populateDeptFilter() {
    const sel = document.getElementById('kpiDeptFilter');
    const wrap = document.getElementById('kpiDeptFilterWrap');
    if (!sel || !state.user) return;
    const isVps = state.user.role === 'VPS';
    if (wrap) wrap.classList.toggle('hidden', !isVps);
    const prev = sel.value;
    const depts = state.departments || [];
    if (isVps) {
      sel.innerHTML = '<option value="">Tất cả phòng / đơn vị thuộc Sở</option>' +
        depts.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('');
      if (prev) sel.value = prev;
    } else {
      sel.innerHTML = `<option value="${state.user.department_id}">${escapeHtml(state.user.department_name)}</option>`;
    }
  }

  window.loadKpiTab = async function () {
    await ensureKpiConfig();
    const curQ = Math.ceil((new Date().getMonth() + 1) / 3);
    const qSel = document.getElementById('kpiQuarter');
    if (qSel && !qSel.dataset.inited) {
      qSel.value = String(curQ);
      qSel.dataset.inited = '1';
    }
    await kpiRefreshActiveSub();
  };

  window.kpiSwitchSub = async function (sub) {
    kpiState.activeSub = sub;
    ['quarter', 'ioffice', 'annual'].forEach((s) => {
      const pane = document.getElementById(`kpi-sub-${s}`);
      if (pane) pane.classList.toggle('hidden', s !== sub);
    });
    document.querySelectorAll('.kpi-sub-btn').forEach((btn) => {
      const active = btn.dataset.kpisub === sub;
      btn.className = active
        ? 'kpi-sub-btn px-3 py-1.5 rounded-md font-semibold bg-white text-blue-800 shadow-xs cursor-pointer'
        : 'kpi-sub-btn px-3 py-1.5 rounded-md font-semibold text-slate-600 hover:text-slate-900 cursor-pointer';
    });
    const qBar = document.getElementById('kpiQuarterExportBar');
    const aBar = document.getElementById('kpiAnnualExportBar');
    if (qBar) qBar.classList.toggle('hidden', sub !== 'quarter');
    if (aBar) aBar.classList.toggle('hidden', sub !== 'annual');
    await kpiRefreshActiveSub();
  };

  window.kpiRefreshActiveSub = async function () {
    await ensureKpiConfig();
    if (kpiState.activeSub === 'quarter') return loadQuarterSummary();
    if (kpiState.activeSub === 'ioffice') return loadSavedIofficeDocs();
    if (kpiState.activeSub === 'annual') return loadAnnualSummary();
  };

  // =========================================================================
  // SUB 1: TỔNG HỢP QUÝ (MẪU SỐ 03)
  // =========================================================================
  async function loadQuarterSummary() {
    const year = getSelectedYear();
    const quarter = getSelectedQuarter();
    const deptId = getSelectedDeptId();
    const qs = new URLSearchParams({ year, quarter });
    if (deptId) qs.set('department_id', deptId);
    const data = await api(`/api/kpi/summary?${qs.toString()}`);
    kpiState.summaryQuarter = data;
    renderQuarterSummary(data);
  }

  function renderUnassignedTasksBox(data) {
    const box = document.getElementById('kpiUnassignedTasksBox');
    if (!box) return;
    const list = Array.isArray(data.unassigned_tasks) ? data.unassigned_tasks : [];
    if (!list.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    const allStaff = (state.staff || []).filter((s) => s.is_active !== 0);
    const staffOptsForDept = (deptId) => {
      const deptStaff = allStaff.filter((s) => Number(s.department_id) === Number(deptId));
      return '<option value="">-- Chọn công chức chủ trì --</option>' +
        deptStaff.map((s) => `<option value="${s.id}">${escapeHtml(s.full_name)}</option>`).join('');
    };
    const statusLabel = (st) => {
      if (st === 'hoan_thanh') return '<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">Đã hoàn thành</span>';
      if (st === 'cho_xac_nhan') return '<span class="px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 font-bold text-[10px]">Chờ xác nhận</span>';
      if (st === 'qua_han') return '<span class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-bold text-[10px]">Quá hạn</span>';
      return '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">Đang thực hiện</span>';
    };

    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="px-4 py-3 flex flex-wrap items-center justify-between gap-2" style="background:#dc2626;color:#ffffff;">
        <div>
          <div class="font-bold text-xs sm:text-sm">⚠ Yêu cầu bắt buộc trước khi đánh giá: Còn ${list.length} nhiệm vụ hệ thống Quý ${data.quarter}/${data.year} chưa gán công chức chủ trì</div>
          <div class="text-[11px]" style="color:#fee2e2;">Vui lòng chọn công chức chủ trì cho tất cả các nhiệm vụ dưới đây để đảm bảo đủ dữ liệu tính 70 điểm. Chức năng chấm điểm của phòng có nhiệm vụ thiếu chủ trì sẽ được mở khóa ngay sau khi gán đủ.</div>
        </div>
        <span class="px-2.5 py-1 rounded-full font-extrabold text-xs" style="background:#ffffff;color:#b91c1c;">Thiếu ${list.length} NV</span>
      </div>
      <div class="overflow-x-auto max-h-64 bg-white">
        <table class="w-full text-xs border-collapse">
          <thead class="bg-amber-50 text-slate-700 border-b border-amber-200 sticky top-0">
            <tr>
              <th class="p-2 text-center w-10">STT</th>
              <th class="p-2 text-left">Số, ký hiệu</th>
              <th class="p-2 text-left">Nội dung nhiệm vụ</th>
              <th class="p-2 text-center">Đơn vị / Nhóm</th>
              <th class="p-2 text-center">Hạn / Trạng thái</th>
              <th class="p-2 text-left" style="min-width:260px;">Gán công chức chủ trì</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200">
            ${list.map((t, i) => {
              const isMyDept = Number(t.owner_department_id) === Number(state.user.department_id);
              return `
              <tr class="hover:bg-amber-50/40">
                <td class="p-2 text-center font-semibold text-slate-500">${i + 1}</td>
                <td class="p-2 font-bold text-slate-800 whitespace-nowrap">${escapeHtml(t.task_code)}</td>
                <td class="p-2 text-slate-700">${escapeHtml(t.title)}${t.coordinator_count > 0 ? `<div class="text-[10px] text-slate-500 mt-0.5">(Đã có ${t.coordinator_count} người phối hợp, thiếu người chủ trì)</div>` : ''}</td>
                <td class="p-2 text-center whitespace-nowrap">
                  <div class="font-semibold text-slate-700">${escapeHtml(t.department_short_name)}</div>
                  <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[10px]">${escapeHtml(t.group_code || 'N2')}</span>
                </td>
                <td class="p-2 text-center whitespace-nowrap">
                  <div class="text-[11px] text-slate-600">${t.no_deadline ? 'Không thời hạn' : escapeHtml(t.due_date || '—')}</div>
                  <div class="mt-0.5">${statusLabel(t.status)}</div>
                </td>
                <td class="p-2">
                  ${isMyDept ? `
                  <div class="flex items-center gap-1.5">
                    <select id="kpiQuickLead_${t.id}" class="flex-1 border border-slate-300 rounded-lg px-2 py-1 text-xs bg-white font-medium">
                      ${staffOptsForDept(t.owner_department_id)}
                    </select>
                    <button type="button" onclick="kpiQuickAssignLead(${t.id})" class="px-2.5 py-1 rounded-lg font-bold text-xs cursor-pointer whitespace-nowrap" style="background:#1d4ed8;color:#ffffff;border:1px solid #1d4ed8;">Gán chủ trì</button>
                  </div>
                  ` : `
                  <span class="inline-block px-2 py-1 rounded text-[11px] font-semibold" style="background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;">Chờ ${escapeHtml(t.department_short_name)} tự gán chủ trì</span>
                  `}
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  window.kpiQuickAssignLead = async function (taskId) {
    const sel = document.getElementById(`kpiQuickLead_${taskId}`);
    const staffId = sel ? Number(sel.value) : 0;
    if (!staffId) {
      alert('Vui lòng chọn công chức chủ trì trước khi bấm Gán.');
      if (sel) sel.focus();
      return;
    }
    const res = await api(`/api/kpi/tasks/${taskId}/assign-lead`, {
      method: 'POST',
      body: JSON.stringify({ staff_id: staffId })
    });
    await loadQuarterSummary();
    if (typeof loadTasks === 'function') loadTasks();
    if (typeof showToast === 'function') {
      showToast(`Đã gán ${res.staff_name} chủ trì nhiệm vụ và tính lại điểm Quý!`);
    }
  };

  window.kpiFocusUnassignedBox = function (deptName, count) {
    const box = document.getElementById('kpiUnassignedTasksBox');
    if (box) {
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    alert(`Đơn vị "${deptName}" còn ${count} nhiệm vụ hệ thống trong kỳ chưa gán công chức chủ trì.\nVui lòng gán hoàn thiện chủ trì ở khung cảnh báo màu đỏ phía trên rồi mới thực hiện đánh giá.`);
  };

  function renderQuarterSummary(data) {
    renderUnassignedTasksBox(data);

    const alertEl = document.getElementById('kpiQuarterAlertBanner');
    if (alertEl) {
      if (data.exceeds_25_pct) {
        alertEl.className = 'rounded-xl px-4 py-2.5 text-xs font-semibold border bg-rose-50 border-rose-300 text-rose-800';
        alertEl.textContent = `Cảnh báo tỷ lệ Xuất sắc (Điều 12.5): Hiện đạt ${data.excellent_ratio_pct}% (${data.counts.xuat_sac}/${data.counts.xuat_sac + data.counts.tot} công chức từ Hoàn thành tốt trở lên) — VƯỢT mức trần 25%.`;
      } else if (data.exceeds_20_pct) {
        alertEl.className = 'rounded-xl px-4 py-2.5 text-xs font-semibold border bg-amber-50 border-amber-300 text-amber-800';
        alertEl.textContent = `Lưu ý tỷ lệ Xuất sắc (Điều 12.5): Hiện đạt ${data.excellent_ratio_pct}% (${data.counts.xuat_sac}/${data.counts.xuat_sac + data.counts.tot}) — Vượt mức thông thường 20% (chỉ áp dụng tối đa 25% nếu đơn vị được công nhận Hoàn thành xuất sắc).`;
      } else {
        alertEl.className = 'hidden';
      }
    }

    const avgTotal = data.rows.length
      ? fmtNum(data.rows.reduce((s, r) => s + r.totals.total_score, 0) / data.rows.length)
      : '0';
    const cardsEl = document.getElementById('kpiQuarterCards');
    if (cardsEl) {
      cardsEl.innerHTML = `
        <div class="bg-white rounded-xl p-3.5 border border-slate-200 border-l-4 border-l-blue-600">
          <p class="text-[11px] font-semibold text-slate-500 uppercase">Tổng công chức</p>
          <p class="text-xl font-bold text-slate-800 mt-0.5">${data.total_staff}</p>
          <p class="text-[11px] text-slate-400">Quý ${data.quarter}/${data.year}</p>
        </div>
        <div class="bg-white rounded-xl p-3.5 border border-slate-200 border-l-4 border-l-emerald-600">
          <p class="text-[11px] font-semibold text-slate-500 uppercase">Tỷ lệ Xuất sắc</p>
          <p class="text-xl font-bold ${data.exceeds_20_pct ? 'text-rose-600' : 'text-emerald-700'} mt-0.5">${data.excellent_ratio_pct}%</p>
          <p class="text-[11px] text-slate-500">XS: ${data.counts.xuat_sac} • Tốt: ${data.counts.tot} • HT: ${data.counts.hoan_thanh} • KHT: ${data.counts.khong_hoan_thanh}</p>
        </div>
        <div class="bg-white rounded-xl p-3.5 border border-slate-200 border-l-4 border-l-indigo-600">
          <p class="text-[11px] font-semibold text-slate-500 uppercase">Điểm trung bình</p>
          <p class="text-xl font-bold text-indigo-700 mt-0.5">${avgTotal} / 100</p>
          <p class="text-[11px] text-slate-400">30 chung + 70 nhiệm vụ</p>
        </div>
        <div class="bg-white rounded-xl p-3.5 border border-slate-200 border-l-4 border-l-purple-600">
          <p class="text-[11px] font-semibold text-slate-500 uppercase">Tiến độ chốt sổ</p>
          <p class="text-xl font-bold text-purple-700 mt-0.5">${data.counts.locked} khóa / ${data.counts.submitted} gửi</p>
          <p class="text-[11px] text-slate-400">Đang nhập: ${data.total_staff - data.counts.locked - data.counts.submitted}</p>
        </div>
      `;
    }

    const unassignedByDept = data.unassigned_by_dept || {};
    const tbody = document.getElementById('kpiQuarterTbody');
    if (!tbody) return;
    if (!data.rows.length) {
      tbody.innerHTML = '<tr><td colspan="13" class="p-6 text-center text-slate-400">Chưa có công chức nào trong phạm vi lọc.</td></tr>';
      return;
    }
    tbody.innerHTML = data.rows.map((r, idx) => {
      const missingCount = Number(unassignedByDept[r.staff.department_id] || 0);
      const evalBtnHtml = missingCount > 0
        ? `<button type="button" onclick="kpiFocusUnassignedBox('${escapeHtml(r.staff.department_name).replace(/'/g, "\\'")}', ${missingCount})" class="px-2.5 py-1 rounded font-semibold cursor-pointer" style="background:#fef2f2;color:#b91c1c;border:1px solid #fca5a5;" title="Còn ${missingCount} nhiệm vụ hệ thống của phòng chưa gán chủ trì">🔒 Thiếu ${missingCount} NV</button>`
        : `<button type="button" onclick="openKpiStaffModal(${r.staff.id})" class="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded font-semibold cursor-pointer">Chấm điểm</button>`;
      return `
      <tr class="hover:bg-slate-50">
        <td class="p-2.5 text-center font-semibold text-slate-500">${idx + 1}</td>
        <td class="p-2.5">
          <div class="font-bold text-slate-800">${escapeHtml(r.staff.full_name)}</div>
          <div class="text-[11px] text-slate-500">${escapeHtml(r.staff.department_short_name)} • ${escapeHtml(r.staff.position || 'Công chức')}</div>
        </td>
        <td class="p-2.5 text-center font-semibold">${r.sources.system_tasks.included_count}${r.sources.system_tasks.deferred_count ? `<span class="text-[10px] text-slate-400 block">(${r.sources.system_tasks.deferred_count} chưa hạn)</span>` : ''}</td>
        <td class="p-2.5 text-center font-semibold text-purple-700">${r.sources.ioffice_docs.count}</td>
        <td class="p-2.5 text-center font-semibold text-amber-700">${r.sources.other_entries.accounting_vouchers}</td>
        <td class="p-2.5 text-right font-bold text-slate-700">${fmtNum(r.totals.assigned_units)}</td>
        <td class="p-2.5 text-center text-[11px]">
          <span class="font-semibold text-slate-700">${r.totals.pct_quantity}%</span> /
          <span class="font-semibold ${r.totals.pct_quality < 100 ? 'text-rose-600' : 'text-emerald-700'}">${r.totals.pct_quality}%</span> /
          <span class="font-semibold ${r.totals.pct_progress < 100 ? 'text-amber-600' : 'text-emerald-700'}">${r.totals.pct_progress}%</span>
        </td>
        <td class="p-2.5 text-right font-bold text-blue-700">${fmtNum(r.totals.task_score_70)}</td>
        <td class="p-2.5 text-right font-bold text-slate-700">${fmtNum(r.totals.common_score)}</td>
        <td class="p-2.5 text-right font-extrabold text-sm ${r.totals.total_score >= 90 ? 'text-emerald-700' : (r.totals.total_score >= 70 ? 'text-blue-700' : 'text-rose-600')}">${fmtNum(r.totals.total_score)}</td>
        <td class="p-2.5">${ratingBadge(r.evaluation.effective_rating)}</td>
        <td class="p-2.5 text-center">${statusBadge(r.evaluation.status)}</td>
        <td class="p-2.5 text-center">
          <div class="flex items-center justify-center gap-1">
            ${evalBtnHtml}
            <button type="button" onclick="kpiExportSingleForm('mau03', ${r.staff.id}, 'html')" title="In / PDF Mẫu 03" class="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded font-semibold cursor-pointer border">In</button>
            <button type="button" onclick="kpiExportSingleForm('mau03', ${r.staff.id}, 'doc')" title="Tải Word Mẫu 03" class="px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-800 rounded font-semibold cursor-pointer border border-sky-200">Word</button>
          </div>
        </td>
      </tr>
    `;
    }).join('');
  }

  // =========================================================================
  // MODAL CHI TIẾT 3 NGUỒN 70 ĐIỂM & CHẤM 30 ĐIỂM CHUNG (MẪU SỐ 03)
  // =========================================================================
  window.openKpiStaffModal = async function (staffId, tab = 'sources') {
    if (kpiState.summaryQuarter && kpiState.summaryQuarter.rows) {
      const targetRow = kpiState.summaryQuarter.rows.find((r) => Number(r.staff.id) === Number(staffId));
      const missingCount = targetRow ? Number((kpiState.summaryQuarter.unassigned_by_dept || {})[targetRow.staff.department_id] || 0) : 0;
      if (missingCount > 0) {
        kpiFocusUnassignedBox(targetRow.staff.department_name, missingCount);
        return;
      }
    }
    const year = getSelectedYear();
    const quarter = getSelectedQuarter();
    const detail = await api(`/api/kpi/staff/${staffId}/quarter?year=${year}&quarter=${quarter}`);
    kpiState.currentDetail = detail;
    kpiState.activeModalTab = tab;
    renderKpiDetailModal(detail);
    openModal('modalKpiDetail');
    kpiSwitchModalTab(tab);
  };

  window.kpiSwitchModalTab = function (tab) {
    kpiState.activeModalTab = tab;
    document.getElementById('kpiModalPaneSources').classList.toggle('hidden', tab !== 'sources');
    document.getElementById('kpiModalPaneMau03').classList.toggle('hidden', tab !== 'mau03');
    document.querySelectorAll('.kpi-mtab').forEach((btn) => {
      const active = btn.dataset.kpimodaltab === tab;
      btn.className = active
        ? 'kpi-mtab px-3.5 py-2 font-bold border-b-2 border-blue-700 text-blue-800 cursor-pointer'
        : 'kpi-mtab px-3.5 py-2 font-semibold border-b-2 border-transparent text-slate-600 hover:text-slate-900 cursor-pointer';
    });
  };

  function renderKpiDetailModal(d) {
    document.getElementById('kpiModalTitle').textContent = `Đánh giá công chức: ${d.staff.full_name}`;
    document.getElementById('kpiModalSubtitle').textContent = `${d.staff.department_name} • Quý ${d.quarter}/${d.year} (Kỳ chốt: ${d.period.qStart} → ${d.period.qEnd})`;

    document.getElementById('kpiModalScoreBar').innerHTML = `
      <div class="flex flex-wrap items-center gap-3">
        <span class="px-2.5 py-1 rounded-lg bg-blue-100 text-blue-900 font-bold">Điểm nhiệm vụ: ${fmtNum(d.totals.task_score_70)} / 70</span>
        <span class="text-slate-600">(SL: <strong>${d.totals.pct_quantity}%</strong> • CL: <strong>${d.totals.pct_quality}%</strong> • TĐ: <strong>${d.totals.pct_progress}%</strong> • Tổng SP chuẩn: <strong>${fmtNum(d.totals.assigned_units)}</strong>)</span>
        <span class="px-2.5 py-1 rounded-lg bg-slate-200 text-slate-800 font-bold">Tiêu chí chung: ${fmtNum(d.totals.common_score)} / 30</span>
        <span class="px-3 py-1 rounded-lg bg-emerald-600 text-white font-extrabold">TỔNG: ${fmtNum(d.totals.total_score)} / 100</span>
      </div>
      <div class="flex items-center gap-2">
        ${ratingBadge(d.evaluation.effective_rating)}
        ${statusBadge(d.evaluation.status)}
      </div>
    `;

    renderModalSourcesPane(d);
    renderModalMau03Pane(d);
  }

  function renderModalSourcesPane(d) {
    const isOwnDeptStaff = Number(d.staff.department_id) === Number(state.user.department_id);
    const isLockedForMe = !isOwnDeptStaff || (d.evaluation.status === 'locked' && state.user.role !== 'VPS');
    const disabledAttr = isLockedForMe ? 'disabled' : '';

    // 1. Bảng Nhiệm vụ hệ thống
    const sysTasksHtml = d.sources.system_tasks.tasks.length
      ? d.sources.system_tasks.tasks.map((t, i) => `
          <tr class="hover:bg-slate-50">
            <td class="p-2 text-center">${i + 1}</td>
            <td class="p-2 font-semibold text-slate-700">${escapeHtml(t.task_code)}</td>
            <td class="p-2">${escapeHtml(t.title)}</td>
            <td class="p-2 text-center font-bold">${t.group_code}</td>
            <td class="p-2 text-center">${t.role === 'lead' ? '<span class="text-blue-700 font-bold">Chủ trì</span>' : 'Phối hợp'}</td>
            <td class="p-2 text-center">
              <div class="flex items-center justify-center gap-1">
                <input type="number" step="0.1" min="0" value="${t.weight}" data-aid="${t.assignment_id}"
                  onchange="kpiUpdateAssignmentWeight(${t.assignment_id}, this.value)" ${disabledAttr}
                  class="w-16 border border-slate-300 rounded px-1.5 py-0.5 text-center font-bold bg-white" title="Mặc định 100% (1 người) hoặc 60%/40% (nhiều người). Nhập số khác để chỉnh tay." />
              </div>
            </td>
            <td class="p-2 text-center">
              ${t.is_done
                ? (t.is_on_time ? '<span class="text-emerald-700 font-bold">Đúng hạn</span>' : '<span class="text-amber-700 font-bold">Trễ hạn (-25%)</span>')
                : '<span class="text-rose-600 font-bold">Quá hạn/Chưa HT</span>'}
            </td>
          </tr>
        `).join('')
      : '<tr><td colspan="7" class="p-3 text-center text-slate-400">Không có nhiệm vụ hệ thống nào thuộc kỳ tính điểm.</td></tr>';

    // Map adjustments Nguồn 1 theo N1..N5
    const adjMap = new Map((d.sources.system_tasks.adjustments || []).map((a) => [a.group_code, a]));
    const sysAdjRowsHtml = ['N1', 'N2', 'N3', 'N4', 'N5'].map((g) => {
      const a = adjMap.get(g) || {};
      return `<tr>
        <td class="p-1.5 font-bold text-slate-700">${g} (x${kpiState.config.group_factors[g]})</td>
        <td class="p-1"><input type="number" min="0" class="kpi-sadj w-14 border rounded px-1 py-0.5 text-center" data-g="${g}" data-f="quality_defect_1" value="${a.quality_defect_1 || 0}" ${disabledAttr} /></td>
        <td class="p-1"><input type="number" min="0" class="kpi-sadj w-14 border rounded px-1 py-0.5 text-center" data-g="${g}" data-f="quality_defect_2" value="${a.quality_defect_2 || 0}" ${disabledAttr} /></td>
        <td class="p-1"><input type="number" min="0" class="kpi-sadj w-14 border rounded px-1 py-0.5 text-center" data-g="${g}" data-f="quality_defect_3" value="${a.quality_defect_3 || 0}" ${disabledAttr} /></td>
        <td class="p-1"><input type="number" min="0" class="kpi-sadj w-14 border rounded px-1 py-0.5 text-center" data-g="${g}" data-f="quality_defect_4" value="${a.quality_defect_4 || 0}" ${disabledAttr} /></td>
        <td class="p-1 bg-amber-50/40"><input type="number" min="0" class="kpi-sadj w-14 border rounded px-1 py-0.5 text-center" data-g="${g}" data-f="late_1" value="${a.late_1 || 0}" ${disabledAttr} /></td>
        <td class="p-1 bg-amber-50/40"><input type="number" min="0" class="kpi-sadj w-14 border rounded px-1 py-0.5 text-center" data-g="${g}" data-f="late_2" value="${a.late_2 || 0}" ${disabledAttr} /></td>
        <td class="p-1 bg-amber-50/40"><input type="number" min="0" class="kpi-sadj w-14 border rounded px-1 py-0.5 text-center" data-g="${g}" data-f="late_3" value="${a.late_3 || 0}" ${disabledAttr} /></td>
        <td class="p-1 bg-amber-50/40"><input type="number" min="0" class="kpi-sadj w-14 border rounded px-1 py-0.5 text-center" data-g="${g}" data-f="late_4" value="${a.late_4 || 0}" ${disabledAttr} /></td>
      </tr>`;
    }).join('');

    // Map Nguồn 3 (Nhiệm vụ khác & Chứng từ kế toán)
    const otherMap = new Map((d.sources.other_entries.entries || []).map((o) => [o.entry_type, o]));
    const otherRowsHtml = kpiState.config.other_entry_types.map((t) => {
      const o = otherMap.get(t.entry_type) || {};
      const isAcc = t.entry_type === 'accounting_voucher';
      return `<tr class="${isAcc ? 'bg-amber-50/70' : ''}">
        <td class="p-1.5 font-bold ${isAcc ? 'text-amber-900' : 'text-slate-700'}">${escapeHtml(t.label)}</td>
        <td class="p-1 text-center"><input type="number" min="0" class="kpi-other w-16 border border-blue-300 rounded px-1.5 py-0.5 text-center font-bold bg-white" data-et="${t.entry_type}" data-f="total_count" value="${o.total_count || 0}" ${disabledAttr} /></td>
        <td class="p-1 text-center"><input type="number" min="0" class="kpi-other w-12 border rounded px-1 py-0.5 text-center bg-white" data-et="${t.entry_type}" data-f="late_1" value="${o.late_1 || 0}" ${disabledAttr} /></td>
        <td class="p-1 text-center"><input type="number" min="0" class="kpi-other w-12 border rounded px-1 py-0.5 text-center bg-white" data-et="${t.entry_type}" data-f="late_2" value="${o.late_2 || 0}" ${disabledAttr} /></td>
        <td class="p-1 text-center"><input type="number" min="0" class="kpi-other w-12 border rounded px-1 py-0.5 text-center bg-white" data-et="${t.entry_type}" data-f="late_3" value="${o.late_3 || 0}" ${disabledAttr} /></td>
        <td class="p-1 text-center"><input type="number" min="0" class="kpi-other w-12 border rounded px-1 py-0.5 text-center bg-white" data-et="${t.entry_type}" data-f="late_4" value="${o.late_4 || 0}" ${disabledAttr} /></td>
        <td class="p-1 text-center bg-rose-50/40"><input type="number" min="0" class="kpi-other w-12 border rounded px-1 py-0.5 text-center bg-white" data-et="${t.entry_type}" data-f="defect_1" value="${o.defect_1 || 0}" ${disabledAttr} /></td>
        <td class="p-1 text-center bg-rose-50/40"><input type="number" min="0" class="kpi-other w-12 border rounded px-1 py-0.5 text-center bg-white" data-et="${t.entry_type}" data-f="defect_2" value="${o.defect_2 || 0}" ${disabledAttr} /></td>
        <td class="p-1 text-center bg-rose-50/40"><input type="number" min="0" class="kpi-other w-12 border rounded px-1 py-0.5 text-center bg-white" data-et="${t.entry_type}" data-f="defect_3" value="${o.defect_3 || 0}" ${disabledAttr} /></td>
        <td class="p-1 text-center bg-rose-50/40"><input type="number" min="0" class="kpi-other w-12 border rounded px-1 py-0.5 text-center bg-white" data-et="${t.entry_type}" data-f="defect_4" value="${o.defect_4 || 0}" ${disabledAttr} /></td>
      </tr>`;
    }).join('');

    // Nguồn 2: Văn bản đi iOffice
    const ioDocsHtml = d.sources.ioffice_docs.docs.length
      ? d.sources.ioffice_docs.docs.map((doc, i) => `
          <tr>
            <td class="p-1.5 text-center">${i + 1}</td>
            <td class="p-1.5 font-semibold">${escapeHtml(doc.doc_code)}</td>
            <td class="p-1.5 text-center">${escapeHtml(doc.doc_date)}</td>
            <td class="p-1.5">${escapeHtml(doc.title)}</td>
            <td class="p-1.5 text-center font-bold">${doc.task_group_code}</td>
            <td class="p-1.5 text-center">${doc.quality_defect_count > 0 ? `<span class="text-rose-600 font-bold">Lỗi ${doc.quality_defect_count} lần (-${doc.quality_defect_count * 25}%)</span>` : '<span class="text-emerald-700">Đạt</span>'}</td>
          </tr>
        `).join('')
      : '<tr><td colspan="6" class="p-3 text-center text-slate-400">Chưa có văn bản đi iOffice nào được import cho công chức này trong quý.</td></tr>';

    document.getElementById('kpiModalPaneSources').innerHTML = `
      <!-- NGUỒN 1 -->
      <div class="border border-slate-200 rounded-xl overflow-hidden">
        <div class="px-4 py-2.5 bg-blue-50 border-b border-blue-200 flex items-center justify-between">
          <h4 class="font-bold text-blue-900">Nguồn 1: Nhiệm vụ giao trên hệ thống (${d.sources.system_tasks.included_count} nhiệm vụ tính điểm • ${d.sources.system_tasks.deferred_count} chưa đến hạn bỏ qua)</h4>
          <span class="font-bold text-blue-800">SP quy đổi: ${fmtNum(d.sources.system_tasks.assigned_units)}</span>
        </div>
        <div class="overflow-x-auto max-h-52">
          <table class="w-full text-xs border-collapse">
            <thead class="bg-slate-100 text-slate-700">
              <tr>
                <th class="p-2 w-8">#</th><th class="p-2 text-left">Số hiệu</th><th class="p-2 text-left">Nội dung nhiệm vụ</th>
                <th class="p-2">Nhóm</th><th class="p-2">Vai trò</th><th class="p-2">Hệ số quy đổi</th><th class="p-2">Tiến độ</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200">${sysTasksHtml}</tbody>
          </table>
        </div>
        <div class="p-3 bg-slate-50 border-t border-slate-200 space-y-2">
          <p class="font-bold text-slate-700">Nhập riêng số sản phẩm hệ thống chưa đảm bảo chất lượng / chậm bổ sung (mỗi lần -25%):</p>
          <div class="overflow-x-auto">
            <table class="w-full text-xs border-collapse text-center">
              <thead class="bg-slate-200/70">
                <tr>
                  <th class="p-1.5 text-left">Nhóm</th>
                  <th class="p-1.5">Lỗi CL 1 lần</th><th class="p-1.5">Lỗi CL 2 lần</th><th class="p-1.5">Lỗi CL 3 lần</th><th class="p-1.5">Lỗi CL 4 lần</th>
                  <th class="p-1.5 bg-amber-100/70">Chậm 1 lần</th><th class="p-1.5 bg-amber-100/70">Chậm 2 lần</th><th class="p-1.5 bg-amber-100/70">Chậm 3 lần</th><th class="p-1.5 bg-amber-100/70">Chậm 4 lần</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-200 bg-white">${sysAdjRowsHtml}</tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- NGUỒN 3: NHIỆM VỤ KHÁC & CHỨNG TỪ KẾ TOÁN -->
      <div class="border border-amber-300 rounded-xl overflow-hidden">
        <div class="px-4 py-2.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between">
          <h4 class="font-bold text-amber-900">Nguồn 3: Chứng từ kế toán (PL4) &amp; Nhiệm vụ khác ngoài hệ thống</h4>
          <span class="font-bold text-amber-900">SP quy đổi: ${fmtNum(d.sources.other_entries.assigned_units)}</span>
        </div>
        <div class="overflow-x-auto p-3">
          <table class="w-full text-xs border-collapse">
            <thead class="bg-slate-100 text-slate-700">
              <tr>
                <th class="p-1.5 text-left">Loại sản phẩm / Nhóm</th>
                <th class="p-1.5 text-center">Tổng SL</th>
                <th class="p-1.5 text-center">Chậm 1l</th><th class="p-1.5 text-center">Chậm 2l</th><th class="p-1.5 text-center">Chậm 3l</th><th class="p-1.5 text-center">Chậm 4l</th>
                <th class="p-1.5 text-center bg-rose-50">Lỗi CL 1l</th><th class="p-1.5 text-center bg-rose-50">Lỗi CL 2l</th><th class="p-1.5 text-center bg-rose-50">Lỗi CL 3l</th><th class="p-1.5 text-center bg-rose-50">Lỗi CL 4l</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200">${otherRowsHtml}</tbody>
          </table>
          <div class="mt-3 flex justify-end">
            <button type="button" onclick="kpiSaveOtherAndAdjustments()" ${disabledAttr} class="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold cursor-pointer border border-amber-600">
              Lưu Nguồn 3 &amp; Lỗi chất lượng hệ thống (Tính lại điểm 70)
            </button>
          </div>
        </div>
      </div>

      <!-- NGUỒN 2: VĂN BẢN ĐI iOFFICE -->
      <div class="border border-purple-200 rounded-xl overflow-hidden">
        <div class="px-4 py-2.5 bg-purple-50 border-b border-purple-200 flex items-center justify-between">
          <h4 class="font-bold text-purple-900">Nguồn 2: Văn bản đi tự sinh từ Sổ iOffice (${d.sources.ioffice_docs.count} văn bản • ${d.sources.ioffice_docs.defect_count} văn bản có cờ lỗi chất lượng)</h4>
          <span class="font-bold text-purple-800">SP quy đổi: ${fmtNum(d.sources.ioffice_docs.assigned_units)}</span>
        </div>
        <div class="overflow-x-auto max-h-48">
          <table class="w-full text-xs border-collapse">
            <thead class="bg-slate-100 text-slate-700">
              <tr><th class="p-1.5 w-8">#</th><th class="p-1.5 text-left">Số hiệu</th><th class="p-1.5">Ngày</th><th class="p-1.5 text-left">Trích yếu</th><th class="p-1.5">Nhóm</th><th class="p-1.5">Chất lượng</th></tr>
            </thead>
            <tbody class="divide-y divide-slate-200">${ioDocsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderModalMau03Pane(d) {
    const ev = d.evaluation;
    const isVps = state.user.role === 'VPS';
    const isOwnDeptStaff = Number(d.staff.department_id) === Number(state.user.department_id);
    const isLockedForMe = !isOwnDeptStaff || (ev.status === 'locked' && !isVps);
    const disabledAttr = isLockedForMe ? 'disabled' : '';

    const critRows = [];
    for (const grp of kpiState.config.common_criteria) {
      critRows.push(`<tr class="bg-slate-100 font-bold text-slate-800">
        <td class="p-2 text-center">${grp.group}</td>
        <td class="p-2">${escapeHtml(grp.groupTitle)}</td>
        <td class="p-2 text-center">${grp.groupMax}</td>
        <td class="p-2 text-center text-blue-800" id="kpiGrpSum_${grp.group}">-</td>
      </tr>`);
      for (const it of grp.items) {
        critRows.push(`<tr>
          <td class="p-2 text-center">${it.stt}</td>
          <td class="p-2">${escapeHtml(it.label)}</td>
          <td class="p-2 text-center font-semibold">${it.max}</td>
          <td class="p-1.5 text-center">
            <input type="number" step="0.5" min="0" max="${it.max}" value="${ev[it.key]}" data-ckey="${it.key}" data-cmax="${it.max}"
              oninput="kpiRecalcCommonScoreUI()" ${disabledAttr}
              class="kpi-crit-input w-20 border border-slate-300 rounded px-2 py-1 text-center font-bold bg-white" />
          </td>
        </tr>`);
      }
    }

    const ratingOpts = (selected) => '<option value="">-- Dùng mức hệ thống gợi ý --</option>' +
      kpiState.config.ratings.map((r) => `<option value="${escapeHtml(r)}" ${selected === r ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('');

    document.getElementById('kpiModalPaneMau03').innerHTML = `
      <table class="w-full text-xs border-collapse border border-slate-200">
        <thead class="bg-slate-200 text-slate-800">
          <tr><th class="p-2 w-10">TT</th><th class="p-2 text-left">Tiêu chí chung (Mẫu số 03)</th><th class="p-2 w-24">Tối đa</th><th class="p-2 w-28">Điểm chấm</th></tr>
        </thead>
        <tbody class="divide-y divide-slate-200">${critRows.join('')}</tbody>
        <tfoot class="bg-blue-50 font-bold">
          <tr><td colspan="2" class="p-2 text-center">TỔNG ĐIỂM TIÊU CHÍ CHUNG</td><td class="p-2 text-center">30</td><td class="p-2 text-center text-blue-800 text-sm" id="kpiCommonTotalUI">${fmtNum(d.totals.common_score)}</td></tr>
        </tfoot>
      </table>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
        <div>
          <label class="block font-semibold text-slate-700 mb-1">% Nhiệm vụ vượt mức yêu cầu (Điều 12.1: ≥30% để XS)</label>
          <input type="number" min="0" max="100" id="kpiExceedRate" value="${ev.exceed_rate_pct}" ${disabledAttr} class="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white" />
        </div>
        <div>
          <label class="block font-semibold text-slate-700 mb-1">Khắc phục hạn chế kỳ trước</label>
          <select id="kpiFixedPrior" ${disabledAttr} class="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">
            <option value="1" ${ev.fixed_prior_defects ? 'selected' : ''}>Đã khắc phục 100% / Không có</option>
            <option value="0" ${!ev.fixed_prior_defects ? 'selected' : ''}>Chưa khắc phục hết</option>
          </select>
        </div>
        <div>
          <label class="block font-semibold text-slate-700 mb-1">Trường hợp đặc biệt (Điều 3 &amp; 12.4)</label>
          <select id="kpiSpecialFlag" ${disabledAttr} class="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">
            <option value="none" ${ev.special_flag === 'none' ? 'selected' : ''}>Bình thường</option>
            <option value="under_50_days" ${ev.special_flag === 'under_50_days' ? 'selected' : ''}>Làm việc &lt; 50% ngày công quý (không quá HT)</option>
            <option value="disciplined" ${ev.special_flag === 'disciplined' ? 'selected' : ''}>Vi phạm kỷ luật (Không hoàn thành NV)</option>
          </select>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label class="block font-semibold text-slate-700 mb-1">4. Ưu điểm</label>
          <textarea id="kpiStrengths" rows="2" ${disabledAttr} class="w-full border border-slate-300 rounded-lg px-3 py-1.5">${escapeHtml(ev.strengths)}</textarea>
        </div>
        <div>
          <label class="block font-semibold text-slate-700 mb-1">5. Hạn chế, khuyết điểm</label>
          <textarea id="kpiWeaknesses" rows="2" ${disabledAttr} class="w-full border border-slate-300 rounded-lg px-3 py-1.5">${escapeHtml(ev.weaknesses)}</textarea>
        </div>
      </div>

      <div>
        <label class="block font-semibold text-slate-700 mb-1">6. Ý kiến nhận xét của cấp có thẩm quyền theo dõi, đánh giá</label>
        <textarea id="kpiLeaderComment" rows="2" ${disabledAttr} class="w-full border border-slate-300 rounded-lg px-3 py-1.5">${escapeHtml(ev.leader_comment)}</textarea>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label class="block font-semibold text-slate-700 mb-1">7. Đề xuất mức xếp loại (Gợi ý tự động: <strong class="text-blue-700">${escapeHtml(ev.suggested_rating)}</strong>)</label>
          <select id="kpiProposedRating" ${disabledAttr} class="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">${ratingOpts(ev.proposed_rating)}</select>
        </div>
        <div>
          <label class="block font-semibold text-slate-700 mb-1">Kết quả xếp loại của Giám đốc Sở ${isVps ? '' : '(Chỉ VPS chỉnh sửa)'}</label>
          <select id="kpiFinalRating" ${isVps ? '' : 'disabled'} class="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">${ratingOpts(ev.final_rating)}</select>
        </div>
      </div>

      <div class="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <button type="button" onclick="kpiExportSingleForm('mau03', ${d.staff.id}, 'html')" class="px-3 py-2 bg-slate-700 hover:bg-slate-800 text-white rounded-lg font-semibold cursor-pointer">In / PDF Mẫu 03</button>
          <button type="button" onclick="kpiExportSingleForm('mau03', ${d.staff.id}, 'doc')" class="px-3 py-2 bg-sky-700 hover:bg-sky-800 text-white rounded-lg font-semibold cursor-pointer">Tải Word Mẫu 03</button>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          ${!isLockedForMe ? `<button type="button" onclick="kpiSaveMau03('draft')" class="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg font-semibold cursor-pointer border">Lưu nháp</button>` : ''}
          ${!isLockedForMe ? `<button type="button" onclick="kpiSaveMau03('submitted')" class="px-3.5 py-2 bg-blue-700 hover:bg-blue-800 text-white rounded-lg font-bold cursor-pointer border border-blue-700">Gửi chốt quý lên VPS</button>` : ''}
          ${isVps && ev.status !== 'locked' ? `<button type="button" onclick="kpiSaveMau03('locked')" class="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-bold cursor-pointer border border-emerald-700">Khóa sổ quý</button>` : ''}
          ${isVps && ev.status === 'locked' ? `<button type="button" onclick="kpiSaveMau03('draft')" class="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold cursor-pointer border border-amber-600">Mở khóa để sửa</button>` : ''}
        </div>
      </div>
    `;
    kpiRecalcCommonScoreUI();
  }

  window.kpiRecalcCommonScoreUI = function () {
    if (!kpiState.config) return;
    let total = 0;
    for (const grp of kpiState.config.common_criteria) {
      let gSum = 0;
      for (const it of grp.items) {
        const inp = document.querySelector(`.kpi-crit-input[data-ckey="${it.key}"]`);
        const v = inp ? Math.max(0, Math.min(it.max, Number(inp.value) || 0)) : 0;
        gSum += v;
      }
      total += gSum;
      const gEl = document.getElementById(`kpiGrpSum_${grp.group}`);
      if (gEl) gEl.textContent = fmtNum(gSum);
    }
    const tEl = document.getElementById('kpiCommonTotalUI');
    if (tEl) tEl.textContent = fmtNum(total);
  };

  window.kpiUpdateAssignmentWeight = async function (assignmentId, value) {
    await api(`/api/kpi/assignments/${assignmentId}/weight`, {
      method: 'PUT',
      body: JSON.stringify({ weight_override: value === '' ? null : Number(value) })
    });
    if (kpiState.currentDetail) {
      await openKpiStaffModal(kpiState.currentDetail.staff.id, kpiState.activeModalTab);
      await loadQuarterSummary();
    }
  };

  window.kpiSaveOtherAndAdjustments = async function () {
    const d = kpiState.currentDetail;
    if (!d) return;
    const otherMap = {};
    document.querySelectorAll('.kpi-other').forEach((inp) => {
      const et = inp.dataset.et;
      const f = inp.dataset.f;
      if (!otherMap[et]) otherMap[et] = { entry_type: et };
      otherMap[et][f] = Number(inp.value) || 0;
    });
    const sysMap = {};
    document.querySelectorAll('.kpi-sadj').forEach((inp) => {
      const g = inp.dataset.g;
      const f = inp.dataset.f;
      if (!sysMap[g]) sysMap[g] = { group_code: g };
      sysMap[g][f] = Number(inp.value) || 0;
    });
    const updated = await api(`/api/kpi/staff/${d.staff.id}/other-entries`, {
      method: 'PUT',
      body: JSON.stringify({
        year: d.year,
        quarter: d.quarter,
        other_entries: Object.values(otherMap),
        system_adjustments: Object.values(sysMap)
      })
    });
    kpiState.currentDetail = updated;
    renderKpiDetailModal(updated);
    await loadQuarterSummary();
    if (typeof showToast === 'function') showToast('Đã lưu Nguồn 3 & tính lại điểm 70!');
  };

  window.kpiSaveMau03 = async function (nextStatus) {
    const d = kpiState.currentDetail;
    if (!d) return;
    const payload = {
      year: d.year,
      quarter: d.quarter,
      status: nextStatus,
      exceed_rate_pct: Number(document.getElementById('kpiExceedRate').value) || 0,
      fixed_prior_defects: document.getElementById('kpiFixedPrior').value === '1',
      special_flag: document.getElementById('kpiSpecialFlag').value,
      strengths: document.getElementById('kpiStrengths').value,
      weaknesses: document.getElementById('kpiWeaknesses').value,
      leader_comment: document.getElementById('kpiLeaderComment').value,
      proposed_rating: document.getElementById('kpiProposedRating').value,
      final_rating: document.getElementById('kpiFinalRating').value
    };
    document.querySelectorAll('.kpi-crit-input').forEach((inp) => {
      payload[inp.dataset.ckey] = Number(inp.value) || 0;
    });
    const updated = await api(`/api/kpi/staff/${d.staff.id}/quarter`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
    kpiState.currentDetail = updated;
    renderKpiDetailModal(updated);
    await loadQuarterSummary();
    if (typeof showToast === 'function') showToast('Đã lưu phiếu đánh giá Mẫu số 03!');
  };

  // =========================================================================
  // SUB 2: IMPORT SỔ VĂN BẢN ĐI iOFFICE
  // =========================================================================
  window.kpiPreviewIofficeFile = async function () {
    const fileInput = document.getElementById('kpiIofficeFile');
    if (!fileInput || !fileInput.files || !fileInput.files.length) {
      alert('Vui lòng chọn file Sổ thống kê văn bản đi (.xls) xuất từ iOffice.');
      return;
    }
    const file = fileInput.files[0];
    const html = await file.text();
    const year = getSelectedYear();
    const quarter = getSelectedQuarter();
    const deptId = getSelectedDeptId();

    const data = await api('/api/kpi/ioffice/preview', {
      method: 'POST',
      body: JSON.stringify({
        html,
        year,
        quarter,
        department_id: deptId || state.user.department_id
      })
    });
    kpiState.previewRows = data.rows || [];
    kpiState.previewMeta = { total_parsed: data.total_parsed };
    kpiState.previewFilter = 'all';
    renderIofficePreview();
  };

  function renderRefBadgesHtml(r) {
    const badges = [];
    if (r.has_ref_doc) {
      const refLabel = r.ref_reason ? `Có VB căn cứ (${r.ref_reason})` : 'Có VB căn cứ';
      badges.push(`<span class="inline-block px-1.5 py-0.5 rounded font-semibold text-[10px]" style="background:#fef3c7;color:#92400e;border:1px solid #fcd34d;">${escapeHtml(refLabel)}</span>`);
    }
    const sug = Array.isArray(r.suggested_tasks) ? r.suggested_tasks : [];
    if (sug.length > 0 && !r.is_excluded) {
      const top = sug[0];
      badges.push(`<span class="inline-block px-1.5 py-0.5 rounded font-semibold text-[10px]" style="background:#dbeafe;color:#1e40af;border:1px solid #93c5fd;" title="${escapeHtml(top.title)}">Gợi ý khớp NV #${escapeHtml(top.task_code)} (${escapeHtml(top.match_reason)})</span>`);
    }
    if (r.matched_task_code) {
      badges.push(`<span class="inline-block px-1.5 py-0.5 rounded font-semibold text-[10px]" style="background:#d1fae5;color:#065f46;border:1px solid #6ee7b7;">Đã gắn NV #${escapeHtml(r.matched_task_code)}</span>`);
    }
    return badges.length ? `<div class="mt-1 flex flex-wrap gap-1">${badges.join('')}</div>` : '';
  }

  function renderFilterPills(containerId, activeKey, items, onClickFnName) {
    const el = document.getElementById(containerId);
    if (!el) return;
    el.innerHTML = items.map((it) => {
      const active = activeKey === it.key;
      const st = active
        ? 'background:#1e3a8a;color:#ffffff;border:1px solid #1e3a8a;'
        : 'background:#ffffff;color:#334155;border:1px solid #cbd5e1;';
      return `<button type="button" onclick="${onClickFnName}('${it.key}')" class="px-2.5 py-1 rounded-full font-semibold cursor-pointer" style="${st}">${escapeHtml(it.label)} (${it.count})</button>`;
    }).join('');
  }

  window.kpiSetPreviewFilter = function (key) {
    kpiState.previewFilter = key;
    renderIofficePreview();
  };

  function renderIofficePreview() {
    const rows = kpiState.previewRows || [];
    const totalParsed = kpiState.previewMeta ? kpiState.previewMeta.total_parsed : rows.length;
    const validRows = rows.filter((r) => !r.is_excluded);
    const refRows = validRows.filter((r) => r.has_ref_doc);
    const sugRows = validRows.filter((r) => Array.isArray(r.suggested_tasks) && r.suggested_tasks.length > 0);
    const defectRows = validRows.filter((r) => r.is_quality_defect);
    const excludedRows = rows.filter((r) => r.is_excluded);
    const repliedCount = rows.filter((r) => r.is_replied_duplicate).length;
    const alreadyCount = rows.filter((r) => r.is_already_imported).length;
    const unmatchedStaffCount = validRows.filter((r) => !r.staff_id).length;

    document.getElementById('kpiIofficePreviewWrap').classList.remove('hidden');
    document.getElementById('kpiIofficeStats').innerHTML = `
      <span class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 font-semibold">Đọc được: ${totalParsed} VB (trong Q${getSelectedQuarter()}/${getSelectedYear()}: ${rows.length})</span>
      <span class="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 font-bold">Hợp lệ tính điểm: ${validRows.length}</span>
      <span class="px-2.5 py-1 rounded-lg font-bold" style="background:#fef3c7;color:#92400e;">Có VB căn cứ: ${refRows.length}</span>
      <span class="px-2.5 py-1 rounded-lg font-bold" style="background:#dbeafe;color:#1e40af;">Gợi ý khớp NV: ${sugRows.length}</span>
      <span class="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 font-semibold">Loại trùng đã phản hồi: ${repliedCount}</span>
      <span class="px-2.5 py-1 rounded-lg bg-slate-200 text-slate-700 font-semibold">Đã import: ${alreadyCount}</span>
      <span class="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-800 font-semibold">Cờ lỗi CL: ${defectRows.length}</span>
      ${unmatchedStaffCount ? `<span class="px-2.5 py-1 rounded-lg bg-purple-100 text-purple-800 font-semibold">Chưa khớp tên CC: ${unmatchedStaffCount}</span>` : ''}
    `;

    renderFilterPills('kpiPreviewFilterBar', kpiState.previewFilter, [
      { key: 'all', label: 'Tất cả', count: rows.length },
      { key: 'ref', label: 'Có VB căn cứ', count: refRows.length },
      { key: 'suggested', label: 'Gợi ý khớp NV', count: sugRows.length },
      { key: 'defect', label: 'Lỗi chất lượng', count: defectRows.length },
      { key: 'valid', label: 'Hợp lệ (Sẽ lưu)', count: validRows.length },
      { key: 'excluded', label: 'Đã loại / Đã ghép', count: excludedRows.length }
    ], 'kpiSetPreviewFilter');

    const allStaff = state.staff || [];
    const staffOptsHtml = (selectedId) => '<option value="">-- Tự thêm / Chọn CC --</option>' +
      allStaff.map((s) => `<option value="${s.id}" ${Number(s.id) === Number(selectedId) ? 'selected' : ''}>${escapeHtml(s.full_name)}</option>`).join('');

    const filteredWithIdx = rows.map((r, idx) => ({ r, idx })).filter(({ r }) => {
      const f = kpiState.previewFilter;
      if (f === 'ref') return !r.is_excluded && r.has_ref_doc;
      if (f === 'suggested') return !r.is_excluded && Array.isArray(r.suggested_tasks) && r.suggested_tasks.length > 0;
      if (f === 'defect') return !r.is_excluded && r.is_quality_defect;
      if (f === 'valid') return !r.is_excluded;
      if (f === 'excluded') return Boolean(r.is_excluded);
      return true;
    });

    const tbody = document.getElementById('kpiIofficePreviewTbody');
    if (!filteredWithIdx.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="p-4 text-center text-slate-400">Không có văn bản nào khớp bộ lọc đang chọn.</td></tr>';
      return;
    }
    tbody.innerHTML = filteredWithIdx.map(({ r, idx }) => {
      const hasSug = Array.isArray(r.suggested_tasks) && r.suggested_tasks.length > 0;
      const actionHtml = r.is_excluded
        ? '<span class="text-[11px] text-slate-400">—</span>'
        : `<div class="flex flex-col gap-1 items-center">
            <button type="button" onclick="openKpiLinkTaskModal('preview', ${idx})" class="px-2 py-0.5 rounded font-semibold cursor-pointer text-[11px] w-full" style="${hasSug ? 'background:#1d4ed8;color:#fff;border:1px solid #1d4ed8;' : 'background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;'}">${hasSug ? '★ Ghép NV gợi ý' : 'Ghép vào NV'}</button>
            <button type="button" onclick="openKpiConvertTaskModal('preview', ${idx})" class="px-2 py-0.5 rounded font-semibold cursor-pointer text-[11px] w-full" style="background:#fffbeb;color:#b45309;border:1px solid #fcd34d;">+ Tạo NV giao</button>
          </div>`;
      return `
      <tr class="${r.is_excluded ? 'bg-slate-100/80 text-slate-400' : (r.is_quality_defect ? 'bg-rose-50/40' : (r.has_ref_doc ? 'bg-amber-50/30' : ''))}">
        <td class="p-2 text-center">
          <input type="checkbox" ${!r.is_excluded ? 'checked' : ''} onchange="kpiTogglePreviewRow(${idx}, this.checked)" />
        </td>
        <td class="p-2 font-semibold whitespace-nowrap">${escapeHtml(r.doc_code)}</td>
        <td class="p-2 text-center whitespace-nowrap">${escapeHtml(r.doc_date_vn || r.doc_date)}</td>
        <td class="p-2 max-w-md">
          <div>${escapeHtml(r.title)}</div>
          ${renderRefBadgesHtml(r)}
        </td>
        <td class="p-2">
          <div class="text-[11px] font-semibold text-slate-700">${escapeHtml(r.drafter_name)}</div>
          <select onchange="kpiUpdatePreviewField(${idx}, 'staff_id', this.value ? Number(this.value) : null)" class="mt-0.5 border border-slate-300 rounded px-1.5 py-0.5 text-[11px] bg-white max-w-[160px]">
            ${staffOptsHtml(r.staff_id)}
          </select>
        </td>
        <td class="p-2 text-center">
          <select onchange="kpiUpdatePreviewField(${idx}, 'task_group_code', this.value)" class="border border-slate-300 rounded px-1.5 py-0.5 font-bold bg-white">
            ${['N1', 'N2', 'N3', 'N4', 'N5'].map((g) => `<option value="${g}" ${r.task_group_code === g ? 'selected' : ''}>${g}</option>`).join('')}
          </select>
        </td>
        <td class="p-2 text-center">
          <label class="inline-flex items-center gap-1 cursor-pointer">
            <input type="checkbox" ${r.is_quality_defect ? 'checked' : ''} onchange="kpiTogglePreviewDefect(${idx}, this.checked)" />
            <span class="${r.is_quality_defect ? 'text-rose-700 font-bold' : 'text-slate-500'}">${r.is_quality_defect ? '-25%' : 'Đạt'}</span>
          </label>
          ${r.quality_defect_reason ? `<div class="text-[10px] text-rose-600">${escapeHtml(r.quality_defect_reason)}</div>` : ''}
        </td>
        <td class="p-2 text-[11px]">
          ${r.is_excluded
            ? `<span class="text-amber-700 font-semibold">${escapeHtml(r.exclude_reason || 'Đã loại')}</span>`
            : '<span class="text-emerald-700 font-semibold">Sẽ lưu</span>'}
        </td>
        <td class="p-2 text-center">${actionHtml}</td>
      </tr>`;
    }).join('');
  }

  window.kpiTogglePreviewRow = function (idx, checked) {
    if (!kpiState.previewRows[idx]) return;
    kpiState.previewRows[idx].is_excluded = checked ? 0 : 1;
    if (!checked && !kpiState.previewRows[idx].exclude_reason) {
      kpiState.previewRows[idx].exclude_reason = 'Người dùng bỏ chọn';
    }
    renderIofficePreview();
  };

  window.kpiUpdatePreviewField = function (idx, field, val) {
    if (!kpiState.previewRows[idx]) return;
    kpiState.previewRows[idx][field] = val;
  };

  window.kpiTogglePreviewDefect = function (idx, checked) {
    if (!kpiState.previewRows[idx]) return;
    kpiState.previewRows[idx].is_quality_defect = checked ? 1 : 0;
    kpiState.previewRows[idx].quality_defect_count = checked ? 1 : 0;
    renderIofficePreview();
  };

  window.kpiApplyBulkGroup = function () {
    const g = document.getElementById('kpiBulkGroupSelect').value;
    kpiState.previewRows.forEach((r) => {
      if (!r.is_excluded) r.task_group_code = g;
    });
    renderIofficePreview();
  };

  window.kpiCommitIofficeImport = async function () {
    if (!kpiState.previewRows.length) return;
    const autoCreate = document.getElementById('kpiIofficeAutoCreateStaff').checked;
    const deptId = getSelectedDeptId() || state.user.department_id;
    const res = await api('/api/kpi/ioffice/commit', {
      method: 'POST',
      body: JSON.stringify({
        department_id: deptId,
        auto_create_staff: autoCreate,
        rows: kpiState.previewRows
      })
    });
    document.getElementById('kpiIofficePreviewWrap').classList.add('hidden');
    kpiState.previewRows = [];
    if (res.created_staff_count > 0 && typeof loadBootstrap === 'function') {
      await loadBootstrap();
    }
    await loadSavedIofficeDocs();
    if (typeof showToast === 'function') {
      showToast(`Đã lưu ${res.saved_count} văn bản đi tự sinh (bỏ qua ${res.skipped_excluded_count} trùng/loại${res.created_staff_count ? `, thêm mới ${res.created_staff_count} công chức` : ''}).`);
    }
  };

  window.kpiSetSavedFilter = function (key) {
    kpiState.savedFilter = key;
    renderSavedIofficeDocsTable();
  };

  async function loadSavedIofficeDocs() {
    const year = getSelectedYear();
    const quarter = getSelectedQuarter();
    const deptId = getSelectedDeptId();
    const showExclEl = document.getElementById('kpiSavedShowExcluded');
    const includeExcluded = showExclEl && showExclEl.checked ? '1' : '0';
    const qs = new URLSearchParams({ year, quarter, include_excluded: includeExcluded });
    if (deptId) qs.set('department_id', deptId);
    const data = await api(`/api/kpi/ioffice/docs?${qs.toString()}`);
    kpiState.savedIofficeDocs = data.docs || [];
    const existingIdSet = new Set(kpiState.savedIofficeDocs.map((d) => Number(d.id)));
    for (const sid of Array.from(kpiState.selectedSavedDocIds)) {
      if (!existingIdSet.has(sid)) kpiState.selectedSavedDocIds.delete(sid);
    }
    renderSavedIofficeDocsTable();
  }

  function getFilteredSavedIofficeDocs() {
    const docs = kpiState.savedIofficeDocs || [];
    const f = kpiState.savedFilter;
    return docs.filter((d) => {
      if (f === 'ref') return !d.is_excluded && d.has_ref_doc;
      if (f === 'suggested') return !d.is_excluded && Array.isArray(d.suggested_tasks) && d.suggested_tasks.length > 0;
      if (f === 'defect') return !d.is_excluded && d.quality_defect_count > 0;
      return true;
    });
  }

  function syncSavedSelectionUI() {
    const filtered = getFilteredSavedIofficeDocs();
    const selAll = document.getElementById('kpiSavedSelectAll');
    if (selAll) {
      const checkedInView = filtered.filter((d) => kpiState.selectedSavedDocIds.has(Number(d.id))).length;
      selAll.checked = filtered.length > 0 && checkedInView === filtered.length;
      selAll.indeterminate = checkedInView > 0 && checkedInView < filtered.length;
    }
    const btn = document.getElementById('kpiBulkDeleteSavedBtn');
    if (btn) {
      const cnt = kpiState.selectedSavedDocIds.size;
      btn.textContent = `Xóa đã chọn (${cnt})`;
      btn.disabled = cnt === 0;
      btn.style.opacity = cnt === 0 ? '0.5' : '1';
      btn.style.background = cnt > 0 ? '#dc2626' : '#fee2e2';
      btn.style.color = cnt > 0 ? '#ffffff' : '#b91c1c';
      btn.style.borderColor = cnt > 0 ? '#b91c1c' : '#fca5a5';
    }
  }

  window.kpiToggleSelectSavedDoc = function (id, checked) {
    const nid = Number(id);
    if (checked) kpiState.selectedSavedDocIds.add(nid);
    else kpiState.selectedSavedDocIds.delete(nid);
    syncSavedSelectionUI();
  };

  window.kpiToggleSelectAllSaved = function (checked) {
    const filtered = getFilteredSavedIofficeDocs();
    for (const d of filtered) {
      const nid = Number(d.id);
      if (checked) kpiState.selectedSavedDocIds.add(nid);
      else kpiState.selectedSavedDocIds.delete(nid);
    }
    renderSavedIofficeDocsTable();
  };

  window.kpiBulkDeleteSavedIofficeDocs = async function () {
    const ids = Array.from(kpiState.selectedSavedDocIds);
    if (!ids.length) return;
    const ok = confirm(`Bạn có chắc chắn muốn xóa ${ids.length} văn bản đi đã chọn khỏi danh sách tính điểm không?\nThao tác này không thể hoàn tác.`);
    if (!ok) return;
    const res = await api('/api/kpi/ioffice/docs/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ ids })
    });
    kpiState.selectedSavedDocIds.clear();
    await loadSavedIofficeDocs();
    if (typeof showToast === 'function') {
      showToast(`Đã xóa ${res.deleted_count} văn bản đi đã chọn.`);
    }
  };

  function renderSavedIofficeDocsTable() {
    const docs = kpiState.savedIofficeDocs || [];
    const activeDocs = docs.filter((d) => !d.is_excluded);
    const refDocs = activeDocs.filter((d) => d.has_ref_doc);
    const sugDocs = activeDocs.filter((d) => Array.isArray(d.suggested_tasks) && d.suggested_tasks.length > 0);
    const defectDocs = activeDocs.filter((d) => d.quality_defect_count > 0);

    document.getElementById('kpiSavedIofficeCount').textContent = `${activeDocs.length} VB tính Nguồn 2${docs.length > activeDocs.length ? ` • ${docs.length - activeDocs.length} đã ghép/chuyển NV` : ''}`;

    renderFilterPills('kpiSavedFilterBar', kpiState.savedFilter, [
      { key: 'all', label: 'Tất cả', count: docs.length },
      { key: 'ref', label: 'Có VB căn cứ', count: refDocs.length },
      { key: 'suggested', label: 'Gợi ý khớp NV', count: sugDocs.length },
      { key: 'defect', label: 'Lỗi CL', count: defectDocs.length }
    ], 'kpiSetSavedFilter');

    const filtered = getFilteredSavedIofficeDocs();

    const tbody = document.getElementById('kpiSavedIofficeTbody');
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="11" class="p-4 text-center text-slate-400">Không có văn bản đi iOffice nào phù hợp bộ lọc trong kỳ này.</td></tr>';
      syncSavedSelectionUI();
      return;
    }
    tbody.innerHTML = filtered.map((d, idx) => {
      const hasSug = Array.isArray(d.suggested_tasks) && d.suggested_tasks.length > 0;
      const isChecked = kpiState.selectedSavedDocIds.has(Number(d.id));
      const actionHtml = d.is_excluded
        ? `<span class="text-[11px] font-semibold text-emerald-700">${escapeHtml(d.exclude_reason || 'Đã chuyển sang Nguồn 1')}</span>`
        : `<div class="flex flex-col gap-1 items-center">
            <button type="button" onclick="openKpiLinkTaskModal('saved', ${d.id})" class="px-2 py-0.5 rounded font-semibold cursor-pointer text-[11px] w-full" style="${hasSug ? 'background:#1d4ed8;color:#fff;border:1px solid #1d4ed8;' : 'background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;'}">${hasSug ? '★ Ghép NV gợi ý' : 'Ghép vào NV'}</button>
            <button type="button" onclick="openKpiConvertTaskModal('saved', ${d.id})" class="px-2 py-0.5 rounded font-semibold cursor-pointer text-[11px] w-full" style="background:#fffbeb;color:#b45309;border:1px solid #fcd34d;">+ Tạo NV giao</button>
          </div>`;
      return `
      <tr class="${d.is_excluded ? 'bg-slate-100/70 text-slate-400' : (isChecked ? 'bg-rose-50/40' : 'hover:bg-slate-50')}">
        <td class="p-2 text-center">
          <input type="checkbox" ${isChecked ? 'checked' : ''} onchange="kpiToggleSelectSavedDoc(${d.id}, this.checked)" class="cursor-pointer" />
        </td>
        <td class="p-2 text-center">${idx + 1}</td>
        <td class="p-2 font-semibold whitespace-nowrap">${escapeHtml(d.doc_code)}</td>
        <td class="p-2 text-center whitespace-nowrap">${escapeHtml(d.doc_date)}</td>
        <td class="p-2 max-w-md">
          <div>${escapeHtml(d.title)}</div>
          ${renderRefBadgesHtml(d)}
        </td>
        <td class="p-2 font-medium">${escapeHtml(d.staff_name || d.drafter_name || '—')}</td>
        <td class="p-2 text-center">
          <select ${d.is_excluded ? 'disabled' : ''} onchange="kpiUpdateSavedIofficeDoc(${d.id}, { task_group_code: this.value })" class="border border-slate-300 rounded px-1.5 py-0.5 font-bold bg-white">
            ${['N1', 'N2', 'N3', 'N4', 'N5'].map((g) => `<option value="${g}" ${d.task_group_code === g ? 'selected' : ''}>${g}</option>`).join('')}
          </select>
        </td>
        <td class="p-2 text-center">
          <input type="number" min="0" max="4" ${d.is_excluded ? 'disabled' : ''} value="${d.quality_defect_count}" onchange="kpiUpdateSavedIofficeDoc(${d.id}, { quality_defect_count: Number(this.value) })" class="w-12 border rounded px-1 py-0.5 text-center ${d.quality_defect_count > 0 ? 'border-rose-400 text-rose-700 font-bold' : ''}" />
        </td>
        <td class="p-2 text-center">
          <input type="number" min="0" max="4" ${d.is_excluded ? 'disabled' : ''} value="${d.late_count}" onchange="kpiUpdateSavedIofficeDoc(${d.id}, { late_count: Number(this.value) })" class="w-12 border rounded px-1 py-0.5 text-center" />
        </td>
        <td class="p-2 text-center">${actionHtml}</td>
        <td class="p-2 text-center">
          <button type="button" onclick="kpiDeleteSavedIofficeDoc(${d.id})" class="px-2 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded border border-rose-200 cursor-pointer font-semibold">Xóa</button>
        </td>
      </tr>`;
    }).join('');
    syncSavedSelectionUI();
  }

  window.kpiUpdateSavedIofficeDoc = async function (id, patch) {
    await api(`/api/kpi/ioffice/docs/${id}`, {
      method: 'PUT',
      body: JSON.stringify(patch)
    });
    if (typeof showToast === 'function') showToast('Đã cập nhật văn bản đi.');
  };

  window.kpiDeleteSavedIofficeDoc = async function (id) {
    if (!confirm('Xóa văn bản này khỏi danh sách tính điểm?')) return;
    await api(`/api/kpi/ioffice/docs/${id}`, { method: 'DELETE' });
    await loadSavedIofficeDocs();
  };

  // =========================================================================
  // LỚP 1: GHÉP VĂN BẢN ĐI VÀO NHIỆM VỤ ĐANG CÓ
  // =========================================================================
  function resolveIofficeTarget(source, idxOrId) {
    if (source === 'preview') {
      const doc = kpiState.previewRows[idxOrId];
      return doc ? { source: 'preview', idx: idxOrId, ioffice_doc_id: null, doc } : null;
    }
    const doc = kpiState.savedIofficeDocs.find((d) => Number(d.id) === Number(idxOrId));
    return doc ? { source: 'saved', idx: null, ioffice_doc_id: doc.id, doc } : null;
  }

  window.openKpiLinkTaskModal = async function (source, idxOrId) {
    const ctx = resolveIofficeTarget(source, idxOrId);
    if (!ctx) return;
    kpiState.linkContext = ctx;
    const sug = Array.isArray(ctx.doc.suggested_tasks) ? ctx.doc.suggested_tasks : [];
    kpiState.selectedLinkTaskId = sug.length ? sug[0].id : null;

    const sugHtml = sug.length
      ? sug.map((t) => renderCandidateTaskRadio(t, t.id === kpiState.selectedLinkTaskId, true)).join('')
      : '<div class="p-3 rounded-lg bg-slate-50 border border-slate-200 text-slate-500">Không có nhiệm vụ gợi ý khớp tự động. Hãy tìm bên dưới theo số hiệu hoặc từ khóa.</div>';

    document.getElementById('kpiLinkTaskBody').innerHTML = `
      <div class="p-3 rounded-xl border border-blue-200 bg-blue-50/70 space-y-1">
        <div class="font-bold text-blue-900">Văn bản đi cần ghép: ${escapeHtml(ctx.doc.doc_code)} (${escapeHtml(ctx.doc.doc_date_vn || ctx.doc.doc_date)})</div>
        <div class="text-slate-700">${escapeHtml(ctx.doc.title)}</div>
        <div class="text-[11px] text-slate-500">Người soạn thảo: <strong>${escapeHtml(ctx.doc.staff_name || ctx.doc.drafter_name || '—')}</strong>${ctx.doc.ref_reason ? ` • <span style="color:#92400e;">${escapeHtml(ctx.doc.ref_reason)}</span>` : ''}</div>
      </div>

      <div class="space-y-1.5">
        <div class="font-bold text-slate-800">1. Nhiệm vụ gợi ý khớp tự động (${sug.length})</div>
        <div id="kpiLinkSuggestedList" class="space-y-1.5">${sugHtml}</div>
      </div>

      <div class="space-y-2 pt-2 border-t border-slate-200">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="font-bold text-slate-800">2. Tìm kiếm nhiệm vụ khác trên hệ thống</span>
          <label class="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
            <input type="checkbox" id="kpiLinkOnlyOpen" checked onchange="kpiSearchLinkTasks()" />
            <span>Chỉ hiện nhiệm vụ chưa hoàn thành</span>
          </label>
        </div>
        <div class="flex gap-2">
          <input type="text" id="kpiLinkSearchInput" placeholder="Nhập số ký hiệu VB đến hoặc từ khóa trích yếu..." oninput="kpiSearchLinkTasks()" class="flex-1 border border-slate-300 rounded-lg px-3 py-1.5 bg-white" />
          <button type="button" onclick="kpiSearchLinkTasks()" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg font-semibold border cursor-pointer">Tìm</button>
        </div>
        <div id="kpiLinkSearchResults" class="space-y-1.5 max-h-52 overflow-y-auto"></div>
      </div>
    `;
    openModal('modalKpiLinkTask');
    await kpiSearchLinkTasks();
  };

  function renderCandidateTaskRadio(t, checked, isSuggested) {
    const statusTxt = t.status === 'hoan_thanh'
      ? '<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">Đã HT</span>'
      : '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">Đang mở</span>';
    const dueTxt = t.no_deadline ? 'Không thời hạn' : (t.due_date || '—');
    return `
      <label onclick="kpiSelectLinkTask(${t.id})" class="flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer ${checked ? 'border-blue-600 bg-blue-50/70' : 'border-slate-200 hover:bg-slate-50'}">
        <input type="radio" name="kpiLinkTaskRadio" value="${t.id}" ${checked ? 'checked' : ''} class="mt-0.5" />
        <div class="flex-1 min-w-0">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-bold text-slate-800">#${escapeHtml(t.task_code)}</span>
            <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">${escapeHtml(t.group_code || 'N2')}</span>
            ${statusTxt}
            <span class="text-[11px] text-slate-500">Hạn: <strong>${escapeHtml(dueTxt)}</strong></span>
            ${isSuggested && t.match_reason ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold" style="background:#dbeafe;color:#1e40af;">${escapeHtml(t.match_reason)}</span>` : ''}
          </div>
          <div class="text-slate-700 mt-0.5">${escapeHtml(t.title)}</div>
        </div>
      </label>
    `;
  }

  window.kpiSelectLinkTask = function (taskId) {
    kpiState.selectedLinkTaskId = Number(taskId);
  };

  window.kpiSearchLinkTasks = async function () {
    const q = (document.getElementById('kpiLinkSearchInput')?.value || '').trim();
    const onlyOpen = document.getElementById('kpiLinkOnlyOpen')?.checked ? '1' : '0';
    const deptId = getSelectedDeptId();
    const qs = new URLSearchParams({ q, only_open: onlyOpen });
    if (deptId) qs.set('department_id', deptId);
    const data = await api(`/api/kpi/tasks/candidates?${qs.toString()}`);
    const wrap = document.getElementById('kpiLinkSearchResults');
    if (!wrap) return;
    const list = data.tasks || [];
    if (!list.length) {
      wrap.innerHTML = '<div class="p-3 text-center text-slate-400">Không tìm thấy nhiệm vụ nào phù hợp.</div>';
      return;
    }
    wrap.innerHTML = list.map((t) => renderCandidateTaskRadio(t, Number(t.id) === Number(kpiState.selectedLinkTaskId), false)).join('');
  };

  window.kpiSubmitLinkTask = async function () {
    const ctx = kpiState.linkContext;
    if (!ctx) return;
    const checkedRadio = document.querySelector('input[name="kpiLinkTaskRadio"]:checked');
    const taskId = checkedRadio ? Number(checkedRadio.value) : kpiState.selectedLinkTaskId;
    if (!taskId) {
      alert('Vui lòng chọn một nhiệm vụ để ghép.');
      return;
    }
    const markCompleted = Boolean(document.getElementById('kpiLinkMarkCompleted')?.checked);
    const payload = {
      task_id: taskId,
      mark_completed: markCompleted,
      ...(ctx.ioffice_doc_id ? { ioffice_doc_id: ctx.ioffice_doc_id } : { doc: ctx.doc })
    };
    const res = await api('/api/kpi/ioffice/link-task', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    closeModal('modalKpiLinkTask');
    if (ctx.source === 'preview' && kpiState.previewRows[ctx.idx]) {
      kpiState.previewRows[ctx.idx].is_excluded = 1;
      kpiState.previewRows[ctx.idx].exclude_reason = res.exclude_reason;
      kpiState.previewRows[ctx.idx].matched_task_code = res.task_code;
      kpiState.previewRows[ctx.idx].suggested_tasks = [];
      renderIofficePreview();
    }
    await loadSavedIofficeDocs();
    if (typeof loadTasks === 'function') loadTasks();
    if (typeof showToast === 'function') showToast(`Đã ghép VB ${ctx.doc.doc_code} vào nhiệm vụ #${res.task_code} và loại khỏi Nguồn 2!`);
  };

  // =========================================================================
  // LỚP 2: CHUYỂN HỒI TỐ VĂN BẢN ĐI THÀNH NHIỆM VỤ GIAO NGUỒN 1
  // =========================================================================
  window.openKpiConvertTaskModal = function (source, idxOrId) {
    const ctx = resolveIofficeTarget(source, idxOrId);
    if (!ctx) return;
    kpiState.convertContext = ctx;
    const d = ctx.doc;
    const firstRefCode = (Array.isArray(d.ref_doc_codes) && d.ref_doc_codes.length) ? d.ref_doc_codes[0] : '';
    const allStaff = state.staff || [];
    const staffOpts = '<option value="">-- Chọn công chức chủ trì --</option>' +
      allStaff.map((s) => `<option value="${s.id}" ${Number(s.id) === Number(d.staff_id) ? 'selected' : ''}>${escapeHtml(s.full_name)}</option>`).join('');

    const sourceOpts = [
      ['ubnd_tinh', 'Văn bản chỉ đạo của UBND tỉnh / HĐND tỉnh'],
      ['bo_nganh_tw', 'Văn bản chỉ đạo của Bộ Nội vụ / Bộ ngành TW'],
      ['so_nganh', 'Văn bản phối hợp Sở, ban, ngành / UBND xã, phường'],
      ['vps_noi_bo', 'Nhiệm vụ Lãnh đạo Sở / Văn phòng Sở giao'],
      ['phong_noi_bo', 'Nhiệm vụ nội bộ phòng chuyên môn']
    ].map(([val, lbl]) => `<option value="${val}" ${val === 'so_nganh' ? 'selected' : ''}>${lbl}</option>`).join('');

    document.getElementById('formKpiConvertTask').innerHTML = `
      <div class="p-3 rounded-xl border border-amber-200 bg-amber-50/70 space-y-1">
        <div class="font-bold text-amber-900">Văn bản đi phản hồi: ${escapeHtml(d.doc_code)} • Ngày hoàn thành: <strong>${escapeHtml(d.doc_date)}</strong></div>
        <div class="text-slate-700">${escapeHtml(d.title)}</div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block font-semibold text-slate-700 mb-1">Số, ký hiệu VB căn cứ (Mã NV) <span class="text-rose-600">*</span></label>
          <input type="text" id="convTaskCode" required value="${escapeHtml(firstRefCode)}" placeholder="VD: 32/2026/NQ-HĐND hoặc 1234/UBND-TH" class="w-full border border-slate-300 rounded-lg px-3 py-1.5 bg-white font-semibold" />
        </div>
        <div>
          <label class="block font-semibold text-slate-700 mb-1">Nguồn giao nhiệm vụ</label>
          <select id="convSourceType" class="w-full border border-slate-300 rounded-lg px-3 py-1.5 bg-white">${sourceOpts}</select>
        </div>
      </div>

      <div>
        <label class="block font-semibold text-slate-700 mb-1">Nội dung nhiệm vụ giao <span class="text-rose-600">*</span></label>
        <textarea id="convTitle" rows="2" required class="w-full border border-slate-300 rounded-lg px-3 py-1.5 bg-white">${escapeHtml(d.title)}</textarea>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block font-semibold text-slate-700 mb-1">Công chức chủ trì <span class="text-rose-600">*</span></label>
          <select id="convLeadStaff" class="w-full border border-slate-300 rounded-lg px-3 py-1.5 bg-white font-medium">${staffOpts}</select>
          ${!d.staff_id && d.drafter_name ? `<div class="text-[10px] text-amber-700 mt-0.5">Nếu để trống, hệ thống tự tạo công chức "${escapeHtml(d.drafter_name)}".</div>` : ''}
        </div>
        <div>
          <label class="block font-semibold text-slate-700 mb-1">Nhóm nhiệm vụ (PL1)</label>
          <select id="convGroupCode" class="w-full border border-slate-300 rounded-lg px-3 py-1.5 bg-white font-bold">
            ${['N1', 'N2', 'N3', 'N4', 'N5'].map((g) => `<option value="${g}" ${d.task_group_code === g ? 'selected' : ''}>${g} (x${kpiState.config.group_factors[g]})</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="block font-semibold text-slate-700 mb-1">Ngày giao (Ngày VB căn cứ)</label>
          <input type="date" id="convStartDate" value="${escapeHtml(d.doc_date)}" class="w-full border border-slate-300 rounded-lg px-3 py-1.5 bg-white" />
        </div>
        <div>
          <div class="flex items-center justify-between mb-1">
            <label class="font-semibold text-slate-700">Thời hạn hoàn thành</label>
            <label class="inline-flex items-center gap-1 text-[11px] text-blue-700 cursor-pointer">
              <input type="checkbox" id="convNoDeadline" onchange="kpiUpdateConvertTimelinessHint()" />
              <span>Không thời hạn</span>
            </label>
          </div>
          <input type="date" id="convDueDate" value="${escapeHtml(d.doc_date)}" oninput="kpiUpdateConvertTimelinessHint()" class="w-full border border-slate-300 rounded-lg px-3 py-1.5 bg-white" />
          <div id="convTimelinessHint" class="mt-1 text-[11px] font-semibold"></div>
        </div>
      </div>

      <div>
        <label class="block font-semibold text-slate-700 mb-1">Ghi chú (tùy chọn)</label>
        <input type="text" id="convNote" placeholder="VD: Bổ sung hồi tố do sơ xuất chưa nhập VB đến..." class="w-full border border-slate-300 rounded-lg px-3 py-1.5 bg-white" />
      </div>

      <div class="pt-3 border-t border-slate-200 flex justify-end gap-2">
        <button type="button" onclick="closeModal('modalKpiConvertTask')" class="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-semibold cursor-pointer border">Hủy</button>
        <button type="submit" class="px-4 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold cursor-pointer" style="border:1px solid #b45309;">Tạo nhiệm vụ giao &amp; Loại khỏi Nguồn 2</button>
      </div>
    `;
    kpiUpdateConvertTimelinessHint();
    openModal('modalKpiConvertTask');
  };

  window.kpiUpdateConvertTimelinessHint = function () {
    const ctx = kpiState.convertContext;
    const hintEl = document.getElementById('convTimelinessHint');
    if (!ctx || !hintEl) return;
    const noDl = Boolean(document.getElementById('convNoDeadline')?.checked);
    const dueInput = document.getElementById('convDueDate');
    if (dueInput) dueInput.disabled = noDl;
    if (noDl) {
      hintEl.innerHTML = '<span class="text-emerald-700">→ Tính hoàn thành đúng hạn (không thời hạn).</span>';
      return;
    }
    const dueDate = dueInput ? dueInput.value : '';
    const docDate = ctx.doc.doc_date || '';
    if (!dueDate || !docDate) { hintEl.innerHTML = ''; return; }
    if (docDate <= dueDate) {
      hintEl.innerHTML = `<span class="text-emerald-700">✓ Đúng / trước hạn (Ngày VB đi ${docDate} ≤ Hạn ${dueDate}) — 100% tiến độ.</span>`;
    } else {
      hintEl.innerHTML = `<span class="text-rose-600">⚠ Trễ hạn (Ngày VB đi ${docDate} &gt; Hạn ${dueDate}) — Nguồn 1 sẽ tự tính trễ 1 lần (-25% tiến độ).</span>`;
    }
  };

  window.kpiSubmitConvertTask = async function (e) {
    e.preventDefault();
    const ctx = kpiState.convertContext;
    if (!ctx) return;
    const payload = {
      ...(ctx.ioffice_doc_id ? { ioffice_doc_id: ctx.ioffice_doc_id } : { doc: ctx.doc }),
      task_code: document.getElementById('convTaskCode').value.trim(),
      source_type: document.getElementById('convSourceType').value,
      title: document.getElementById('convTitle').value.trim(),
      staff_id: document.getElementById('convLeadStaff').value ? Number(document.getElementById('convLeadStaff').value) : null,
      task_group_code: document.getElementById('convGroupCode').value,
      start_date: document.getElementById('convStartDate').value,
      due_date: document.getElementById('convDueDate').value,
      no_deadline: Boolean(document.getElementById('convNoDeadline').checked),
      note: document.getElementById('convNote').value.trim()
    };
    const res = await api('/api/kpi/ioffice/convert-to-task', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    closeModal('modalKpiConvertTask');
    if (ctx.source === 'preview' && kpiState.previewRows[ctx.idx]) {
      kpiState.previewRows[ctx.idx].is_excluded = 1;
      kpiState.previewRows[ctx.idx].exclude_reason = res.exclude_reason;
      kpiState.previewRows[ctx.idx].matched_task_code = res.task_code;
      kpiState.previewRows[ctx.idx].suggested_tasks = [];
      renderIofficePreview();
    }
    await loadSavedIofficeDocs();
    if (typeof loadTasks === 'function') loadTasks();
    if (typeof showToast === 'function') {
      showToast(`Đã tạo hồi tố nhiệm vụ #${res.task_code} (${res.is_on_time ? 'Đúng hạn' : 'Trễ hạn'}) và loại khỏi Nguồn 2!`);
    }
  };

  // =========================================================================
  // SUB 3: TỔNG HỢP NĂM (MẪU SỐ 02)
  // =========================================================================
  async function loadAnnualSummary() {
    const year = getSelectedYear();
    const deptId = getSelectedDeptId();
    const qs = new URLSearchParams({ year });
    if (deptId) qs.set('department_id', deptId);
    const data = await api(`/api/kpi/annual?${qs.toString()}`);
    kpiState.summaryAnnual = data;
    renderAnnualSummary(data);
  }

  function renderAnnualSummary(data) {
    const tbody = document.getElementById('kpiAnnualTbody');
    if (!tbody) return;
    if (!data.rows.length) {
      tbody.innerHTML = '<tr><td colspan="11" class="p-6 text-center text-slate-400">Chưa có dữ liệu công chức.</td></tr>';
      return;
    }
    const fmtQ = (q) => (q.has_data ? fmtNum(q.score) : '<span class="text-slate-300">—</span>');
    tbody.innerHTML = data.rows.map((r, idx) => `
      <tr class="hover:bg-slate-50">
        <td class="p-2.5 text-center font-semibold text-slate-500">${idx + 1}</td>
        <td class="p-2.5">
          <div class="font-bold text-slate-800">${escapeHtml(r.staff.full_name)}</div>
          <div class="text-[11px] text-slate-500">${escapeHtml(r.staff.department_short_name)}</div>
        </td>
        <td class="p-2.5 text-right">${fmtQ(r.quarters.q1)}</td>
        <td class="p-2.5 text-right">${fmtQ(r.quarters.q2)}</td>
        <td class="p-2.5 text-right font-bold bg-blue-50/50 text-blue-800">${r.avg_6m ? fmtNum(r.avg_6m) : '—'}</td>
        <td class="p-2.5 text-right">${fmtQ(r.quarters.q3)}</td>
        <td class="p-2.5 text-right">${fmtQ(r.quarters.q4)}</td>
        <td class="p-2.5 text-right font-extrabold bg-emerald-50/60 text-emerald-800">${r.avg_year ? fmtNum(r.avg_year) : '—'}</td>
        <td class="p-2.5">${ratingBadge(r.annual_eval.self_rating || r.suggested_rating)}</td>
        <td class="p-2.5">${r.annual_eval.final_rating ? ratingBadge(r.annual_eval.final_rating) : '<span class="text-slate-400">Chưa chốt</span>'}</td>
        <td class="p-2.5 text-center">
          <div class="flex items-center justify-center gap-1">
            <button type="button" onclick="openKpiAnnualModal(${r.staff.id})" class="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-semibold cursor-pointer">Mẫu 02</button>
            <button type="button" onclick="kpiExportSingleForm('mau02', ${r.staff.id}, 'html')" class="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded font-semibold cursor-pointer border">In</button>
            <button type="button" onclick="kpiExportSingleForm('mau02', ${r.staff.id}, 'doc')" class="px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-800 rounded font-semibold cursor-pointer border border-sky-200">Word</button>
          </div>
        </td>
      </tr>
    `).join('');
  }

  window.openKpiAnnualModal = function (staffId) {
    if (!kpiState.summaryAnnual) return;
    const row = kpiState.summaryAnnual.rows.find((r) => Number(r.staff.id) === Number(staffId));
    if (!row) return;
    kpiState.currentAnnualRow = row;
    const isVps = state.user.role === 'VPS';
    const opts = (sel) => '<option value="">-- Chọn mức xếp loại --</option>' +
      kpiState.config.ratings.map((rt) => `<option value="${escapeHtml(rt)}" ${sel === rt ? 'selected' : ''}>${escapeHtml(rt)}</option>`).join('');

    document.getElementById('kpiAnnualModalTitle').textContent = `Mẫu số 02 Năm ${row.year} — ${row.staff.full_name}`;
    document.getElementById('formKpiAnnual').innerHTML = `
      <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 grid grid-cols-5 gap-2 text-center">
        <div><div class="text-[11px] text-slate-500">Quý I</div><div class="font-bold">${row.quarters.q1.has_data ? row.quarters.q1.score : '—'}</div></div>
        <div><div class="text-[11px] text-slate-500">Quý II</div><div class="font-bold">${row.quarters.q2.has_data ? row.quarters.q2.score : '—'}</div></div>
        <div><div class="text-[11px] text-slate-500">Quý III</div><div class="font-bold">${row.quarters.q3.has_data ? row.quarters.q3.score : '—'}</div></div>
        <div><div class="text-[11px] text-slate-500">Quý IV</div><div class="font-bold">${row.quarters.q4.has_data ? row.quarters.q4.score : '—'}</div></div>
        <div class="bg-emerald-100 rounded-lg py-0.5"><div class="text-[11px] text-emerald-800">TB Năm</div><div class="font-extrabold text-emerald-900">${row.avg_year}</div></div>
      </div>
      ${row.has_failed_quarter ? '<div class="bg-rose-50 border border-rose-200 text-rose-800 rounded-lg p-2 font-semibold">Lưu ý (Điều 15.1.d): Công chức có quý Không hoàn thành nhiệm vụ — không xếp loại Xuất sắc cả năm.</div>' : ''}
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block font-semibold text-slate-700 mb-1">II. Công chức tự xếp loại</label>
          <select id="annSelfRating" class="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">${opts(row.annual_eval.self_rating || row.suggested_rating)}</select>
        </div>
        <div>
          <label class="block font-semibold text-slate-700 mb-1">III. Xếp loại của Giám đốc Sở ${isVps ? '' : '(VPS nhập)'}</label>
          <select id="annFinalRating" ${isVps ? '' : 'disabled'} class="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">${opts(row.annual_eval.final_rating)}</select>
        </div>
      </div>
      <div>
        <label class="block font-semibold text-slate-700 mb-1">IV. Đề xuất phương án xử lý (nếu có)</label>
        <textarea id="annHandling" rows="2" class="w-full border border-slate-300 rounded-lg px-3 py-1.5">${escapeHtml(row.annual_eval.handling_proposal)}</textarea>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <input type="text" id="annNoteQ1" placeholder="Ghi chú Quý I" value="${escapeHtml(row.annual_eval.note_q1)}" class="border border-slate-300 rounded-lg px-2.5 py-1.5" />
        <input type="text" id="annNoteQ2" placeholder="Ghi chú Quý II" value="${escapeHtml(row.annual_eval.note_q2)}" class="border border-slate-300 rounded-lg px-2.5 py-1.5" />
        <input type="text" id="annNoteQ3" placeholder="Ghi chú Quý III" value="${escapeHtml(row.annual_eval.note_q3)}" class="border border-slate-300 rounded-lg px-2.5 py-1.5" />
        <input type="text" id="annNoteQ4" placeholder="Ghi chú Quý IV" value="${escapeHtml(row.annual_eval.note_q4)}" class="border border-slate-300 rounded-lg px-2.5 py-1.5" />
      </div>
      <div class="pt-3 border-t border-slate-200 flex justify-end gap-2">
        <button type="button" onclick="closeModal('modalKpiAnnual')" class="px-4 py-2 bg-slate-100 rounded-lg font-semibold cursor-pointer border">Đóng</button>
        <button type="submit" class="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-bold cursor-pointer border border-emerald-700">Lưu Mẫu số 02</button>
      </div>
    `;
    document.getElementById('formKpiAnnual').onsubmit = async (e) => {
      e.preventDefault();
      await api(`/api/kpi/staff/${row.staff.id}/annual`, {
        method: 'PUT',
        body: JSON.stringify({
          year: row.year,
          self_rating: document.getElementById('annSelfRating').value,
          final_rating: document.getElementById('annFinalRating').value,
          handling_proposal: document.getElementById('annHandling').value,
          note_q1: document.getElementById('annNoteQ1').value,
          note_q2: document.getElementById('annNoteQ2').value,
          note_q3: document.getElementById('annNoteQ3').value,
          note_q4: document.getElementById('annNoteQ4').value
        })
      });
      closeModal('modalKpiAnnual');
      await loadAnnualSummary();
      if (typeof showToast === 'function') showToast('Đã lưu Phiếu xếp loại năm (Mẫu số 02)!');
    };
    openModal('modalKpiAnnual');
  };

  // =========================================================================
  // XUẤT / IN BIỂU MẪU (PDF PRINT, WORD .DOC, EXCEL .XLS)
  // =========================================================================
  window.kpiExportSingleForm = function (formType, staffId, format) {
    const qs = new URLSearchParams({
      year: getSelectedYear(),
      quarter: getSelectedQuarter(),
      staff_id: staffId,
      format
    });
    window.open(`/api/kpi/export/${formType}?${qs.toString()}`, '_blank');
  };

  window.kpiExportBatchForm = function (formType, format) {
    const qs = new URLSearchParams({
      year: getSelectedYear(),
      quarter: getSelectedQuarter(),
      format
    });
    const deptId = getSelectedDeptId();
    if (deptId) qs.set('department_id', deptId);
    window.open(`/api/kpi/export/${formType}?${qs.toString()}`, '_blank');
  };

  window.kpiExportSummaryExcel = function (mode) {
    const qs = new URLSearchParams({
      year: getSelectedYear(),
      quarter: getSelectedQuarter(),
      mode
    });
    const deptId = getSelectedDeptId();
    if (deptId) qs.set('department_id', deptId);
    window.open(`/api/kpi/export/summary-excel?${qs.toString()}`, '_blank');
  };

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    for (const mid of ['modalKpiLinkTask', 'modalKpiConvertTask', 'modalKpiAnnual', 'modalKpiDetail']) {
      const el = document.getElementById(mid);
      if (el && !el.classList.contains('hidden')) {
        closeModal(mid);
        return;
      }
    }
  });
})();
