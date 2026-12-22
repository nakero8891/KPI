'use strict';

(function () {
  const GROUP_COLORS = {
    N1: { bg: '#f1f5f9', border: '#cbd5e1', badge: '#475569', text: '#0f172a' },
    N2: { bg: '#eff6ff', border: '#bfdbfe', badge: '#1d4ed8', text: '#1e3a8a' },
    N3: { bg: '#f0fdf4', border: '#bbf7d0', badge: '#15803d', text: '#14532d' },
    N4: { bg: '#fffbeb', border: '#fde68a', badge: '#b45309', text: '#78350f' },
    N5: { bg: '#fef2f2', border: '#fecaca', badge: '#b91c1c', text: '#7f1d1d' }
  };

  function escText(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function normSearch(s) {
    return String(s ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function buildDrawerUI() {
    if (document.getElementById('snvPlFab')) return;

    const style = document.createElement('style');
    style.textContent = `
      #snvPlFab {
        position: fixed;
        right: 20px;
        bottom: 20px;
        z-index: 90;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 10px 16px;
        border-radius: 9999px;
        background: linear-gradient(135deg, #0f294a, #1d4ed8);
        color: #ffffff;
        font-weight: 700;
        font-size: 13px;
        border: 2px solid #fbbf24;
        box-shadow: 0 8px 24px rgba(15, 41, 74, 0.35);
        cursor: pointer;
        transition: transform 0.15s ease, box-shadow 0.15s ease;
      }
      #snvPlFab:hover {
        transform: translateY(-2px);
        box-shadow: 0 12px 28px rgba(15, 41, 74, 0.45);
      }
      #snvPlBackdrop {
        position: fixed;
        inset: 0;
        z-index: 95;
        background: rgba(15, 23, 42, 0.38);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.2s ease;
      }
      #snvPlBackdrop.open {
        opacity: 1;
        pointer-events: auto;
      }
      #snvPlDrawer {
        position: fixed;
        top: 0;
        right: 0;
        bottom: 0;
        z-index: 100;
        width: 480px;
        max-width: 95vw;
        background: #ffffff;
        box-shadow: -8px 0 32px rgba(15, 23, 42, 0.22);
        display: flex;
        flex-direction: column;
        transform: translateX(102%);
        transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
      }
      #snvPlDrawer.open {
        transform: translateX(0);
      }
      .snv-pl-tab {
        padding: 8px 14px;
        font-size: 12px;
        font-weight: 700;
        border: none;
        border-bottom: 2px solid transparent;
        background: transparent;
        color: #475569;
        cursor: pointer;
      }
      .snv-pl-tab.active {
        color: #1d4ed8;
        border-bottom-color: #1d4ed8;
        background: #eff6ff;
      }
      @media print {
        #snvPlFab, #snvPlBackdrop, #snvPlDrawer { display: none !important; }
      }
    `;
    document.head.appendChild(style);

    // Floating Action Button
    const fab = document.createElement('button');
    fab.id = 'snvPlFab';
    fab.type = 'button';
    fab.title = 'Mở thanh tra cứu nhanh nhóm nhiệm vụ N1–N5 & PL4 (Phím tắt: Alt+H)';
    fab.innerHTML = `<span style="display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:9999px;background:#fbbf24;color:#0f294a;font-weight:900;font-size:13px;">?</span><span>Tra cứu PL1–PL4</span>`;
    fab.onclick = () => window.togglePlDrawer(true);
    document.body.appendChild(fab);

    // Backdrop
    const backdrop = document.createElement('div');
    backdrop.id = 'snvPlBackdrop';
    backdrop.onclick = () => window.togglePlDrawer(false);
    document.body.appendChild(backdrop);

    // Drawer
    const drawer = document.createElement('aside');
    drawer.id = 'snvPlDrawer';
    drawer.setAttribute('aria-label', 'Tra cứu nhóm nhiệm vụ PL1 và PL4');

    const sections = [...new Set((window.SNV_PL4_ITEMS || []).map((x) => x.s))];
    const secOptions = '<option value="">Tất cả phòng / nhóm chung</option>' +
      sections.map((s) => `<option value="${escText(s)}">${escText(s)}</option>`).join('');

    drawer.innerHTML = `
      <div style="background:#0f294a;color:#fff;padding:14px 16px;display:flex;align-items:center;justify-content:space-between;flex-shrink:0;border-bottom:3px solid #fbbf24;">
        <div>
          <div style="font-weight:800;font-size:14px;text-transform:uppercase;">Hướng dẫn chọn nhóm (N1–N5)</div>
          <div style="font-size:11px;color:#fde68a;">Theo PL1 &amp; PL4 (Quyết định ngày 01/11/2026)</div>
        </div>
        <button type="button" onclick="togglePlDrawer(false)" style="background:#ef4444;color:#fff;border:1px solid #dc2626;border-radius:8px;padding:5px 10px;font-size:12px;font-weight:700;cursor:pointer;">✕ Đóng</button>
      </div>

      <div style="display:flex;border-bottom:1px solid #e2e8f0;background:#f8fafc;flex-shrink:0;">
        <button type="button" id="snvPlTabBtn1" class="snv-pl-tab active" style="flex:1;" onclick="switchPlDrawerTab('pl1')">1. Phân loại N1–N5 (PL1)</button>
        <button type="button" id="snvPlTabBtn2" class="snv-pl-tab" style="flex:1;" onclick="switchPlDrawerTab('pl4')">2. Tra cứu công việc (${(window.SNV_PL4_ITEMS || []).length} mục PL4)</button>
      </div>

      <div id="snvPlPane1" style="flex:1 1 auto;min-height:0;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px;"></div>

      <div id="snvPlPane2" style="display:none;flex:1 1 auto;min-height:0;flex-direction:column;">
        <div style="padding:12px 14px;border-bottom:1px solid #e2e8f0;background:#f8fafc;display:flex;flex-direction:column;gap:8px;flex-shrink:0;">
          <input type="text" id="snvPlSearch" placeholder="Gõ từ khóa (VD: chứng từ, dự toán, quy chế, báo cáo...)" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:12px;background:#fff;" />
          <div style="display:flex;gap:8px;">
            <select id="snvPlSection" style="flex:1;padding:6px 8px;border:1px solid #cbd5e1;border-radius:8px;font-size:12px;background:#fff;">${secOptions}</select>
            <select id="snvPlGroup" style="width:110px;padding:6px 8px;border:1px solid #cbd5e1;border-radius:8px;font-size:12px;background:#fff;font-weight:700;">
              <option value="">Mọi nhóm</option>
              <option value="N1">N1 (x1)</option>
              <option value="N2">N2 (x2)</option>
              <option value="N3">N3 (x3)</option>
              <option value="N4">N4 (x4)</option>
              <option value="N5">N5 (x5)</option>
            </select>
          </div>
          <div id="snvPlResultCount" style="font-size:11px;color:#64748b;font-weight:600;"></div>
        </div>
        <div id="snvPlList" style="flex:1 1 auto;min-height:0;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:8px;"></div>
      </div>

      <div style="padding:8px 14px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;display:flex;justify-content:space-between;flex-shrink:0;">
        <span>Phím tắt: <strong>Alt + H</strong> mở nhanh</span>
        <span><strong>Esc</strong> để đóng</span>
      </div>
    `;
    document.body.appendChild(drawer);

    renderPl1Cards();
    renderPl4List();

    document.getElementById('snvPlSearch').addEventListener('input', renderPl4List);
    document.getElementById('snvPlSection').addEventListener('change', renderPl4List);
    document.getElementById('snvPlGroup').addEventListener('change', renderPl4List);
  }

  function renderPl1Cards() {
    const pane = document.getElementById('snvPlPane1');
    if (!pane) return;
    const groups = window.SNV_PL1_GROUPS || [];
    pane.innerHTML = groups.map((g) => {
      const col = GROUP_COLORS[g.code] || GROUP_COLORS.N2;
      return `
        <div style="border:1px solid ${col.border};background:${col.bg};border-radius:12px;padding:11px 13px;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
            <span style="font-weight:800;font-size:13px;color:${col.text};">${escText(g.name)}</span>
            <span style="background:${col.badge};color:#fff;padding:2px 8px;border-radius:9999px;font-size:11px;font-weight:800;">${g.max_points} điểm • Hệ số x${g.factor}</span>
          </div>
          <div style="font-size:12px;color:#1e293b;margin-bottom:4px;"><strong>Tính chất:</strong> ${escText(g.nature)}</div>
          <div style="font-size:11.5px;color:#334155;"><strong>Sản phẩm mẫu:</strong> ${escText(g.output)}</div>
          <div style="margin-top:7px;">
            <button type="button" onclick="quickFilterPl4Group('${g.code}')" style="background:#fff;border:1px solid ${col.border};color:${col.text};border-radius:6px;padding:3px 9px;font-size:11px;font-weight:700;cursor:pointer;">Xem ví dụ ${g.code} trong PL4 →</button>
          </div>
        </div>
      `;
    }).join('') + `
      <div style="border:1px dashed #94a3b8;background:#f8fafc;border-radius:10px;padding:10px 12px;font-size:11.5px;color:#334155;">
        <strong>Lưu ý đặc thù Kế toán:</strong> Mục <em>Chứng từ kế toán</em> (PL4, Phòng KHTC, STT 8 &amp; 23) xếp <strong>Nhóm 2 (hệ số x2)</strong> — nhập tại mục <strong>Nguồn 3</strong> trong biểu chấm điểm công chức.
      </div>
    `;
  }

  function renderPl4List() {
    const listEl = document.getElementById('snvPlList');
    const countEl = document.getElementById('snvPlResultCount');
    if (!listEl || !countEl) return;

    const kw = normSearch(document.getElementById('snvPlSearch')?.value || '');
    const sec = document.getElementById('snvPlSection')?.value || '';
    const grp = document.getElementById('snvPlGroup')?.value || '';

    const items = window.SNV_PL4_ITEMS || [];
    const matched = items.filter((it) => {
      if (sec && it.s !== sec) return false;
      if (grp && it.g !== grp) return false;
      if (kw) {
        const hay = normSearch(`${it.s} ${it.t} ${it.c} ${it.d}`);
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    const capped = matched.slice(0, 80);
    countEl.textContent = matched.length > 80
      ? `Tìm thấy ${matched.length} mục (hiển thị 80 mục đầu — hãy gõ thêm từ khóa để thu hẹp)`
      : `Tìm thấy ${matched.length} mục công việc phù hợp`;

    if (!capped.length) {
      listEl.innerHTML = '<div style="text-align:center;color:#94a3b8;padding:24px 8px;font-size:12px;">Không tìm thấy công việc phù hợp từ khóa.</div>';
      return;
    }

    listEl.innerHTML = capped.map((it) => {
      const col = GROUP_COLORS[it.g] || GROUP_COLORS.N2;
      return `
        <div style="border:1px solid #e2e8f0;border-left:4px solid ${col.badge};border-radius:8px;padding:9px 11px;background:#fff;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">
            <span style="font-size:10.5px;color:#64748b;font-weight:700;">${escText(it.s)}</span>
            <span style="background:${col.badge};color:#fff;padding:1px 7px;border-radius:9999px;font-size:10.5px;font-weight:800;white-space:nowrap;">${it.g} • x${it.f}</span>
          </div>
          <div style="font-size:12px;font-weight:700;color:#0f172a;margin-bottom:3px;">${escText(it.t)}</div>
          ${it.c ? `<div style="font-size:11.5px;color:#334155;margin-bottom:2px;"><strong>Chi tiết:</strong> ${escText(it.c)}</div>` : ''}
          ${it.d ? `<div style="font-size:11px;color:#475569;"><strong>Sản phẩm:</strong> ${escText(it.d)}</div>` : ''}
        </div>
      `;
    }).join('');
  }

  window.switchPlDrawerTab = function (tab) {
    const isPl1 = tab === 'pl1';
    document.getElementById('snvPlPane1').style.display = isPl1 ? 'flex' : 'none';
    document.getElementById('snvPlPane2').style.display = isPl1 ? 'none' : 'flex';
    document.getElementById('snvPlTabBtn1').classList.toggle('active', isPl1);
    document.getElementById('snvPlTabBtn2').classList.toggle('active', !isPl1);
    if (!isPl1) {
      setTimeout(() => document.getElementById('snvPlSearch')?.focus(), 120);
    }
  };

  window.quickFilterPl4Group = function (groupCode) {
    const grpEl = document.getElementById('snvPlGroup');
    if (grpEl) grpEl.value = groupCode;
    window.switchPlDrawerTab('pl4');
    renderPl4List();
  };

  window.togglePlDrawer = function (forceOpen) {
    const drawer = document.getElementById('snvPlDrawer');
    const backdrop = document.getElementById('snvPlBackdrop');
    if (!drawer || !backdrop) return;
    const willOpen = typeof forceOpen === 'boolean' ? forceOpen : !drawer.classList.contains('open');
    drawer.classList.toggle('open', willOpen);
    backdrop.classList.toggle('open', willOpen);
    if (willOpen) {
      // Nếu đang đăng nhập bằng tài khoản phòng cụ thể, mặc định gợi ý lọc theo phòng đó khi sang tab PL4
      const secEl = document.getElementById('snvPlSection');
      if (secEl && !secEl.dataset.autoSet && typeof state !== 'undefined' && state.user && state.user.role === 'DEPARTMENT') {
        const match = [...secEl.options].find((o) => normSearch(o.value) === normSearch(state.user.department_name));
        if (match) {
          secEl.value = match.value;
          secEl.dataset.autoSet = '1';
          renderPl4List();
        }
      }
    }
  };

  // Phím tắt Alt+H để mở/đóng nhanh; Esc ưu tiên đóng Drawer trước khi đóng modal phía sau
  document.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'h' || e.key === 'H')) {
      e.preventDefault();
      window.togglePlDrawer();
      return;
    }
    if (e.key === 'Escape') {
      const drawer = document.getElementById('snvPlDrawer');
      if (drawer && drawer.classList.contains('open')) {
        e.stopImmediatePropagation();
        window.togglePlDrawer(false);
      }
    }
  }, true);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', buildDrawerUI);
  } else {
    buildDrawerUI();
  }
})();
