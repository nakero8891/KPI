'use strict';

(function () {
  const DEFAULT_SERVER_URL = 'http://localhost:3005';
  const STATUS_LABELS = {
    chua_thuc_hien: 'Chưa thực hiện',
    dang_thuc_hien: 'Đang thực hiện',
    cho_xac_nhan: 'Chờ VPS xác nhận',
    hoan_thanh: 'Hoàn thành',
    qua_han: 'Quá hạn'
  };

  const state = {
    serverUrl: DEFAULT_SERVER_URL,
    token: '',
    user: null,
    departments: [],
    taskGroups: [],
    staff: [],
    today: new Date().toISOString().slice(0, 10),
    activeTab: 'incoming',
    tasksCache: [],
    lastOutgoingParsed: null,
    selectedTaskId: null,
    lastAppliedCaptureAt: 0
  };

  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg, type = 'success', durationMs = 5500) {
    const box = $('toastBox');
    const icon = type === 'success' ? '✅' : type === 'error' ? '❌' : 'ℹ️';
    box.innerHTML = `<span>${icon} ${esc(msg)}</span><button type="button" class="toast-close" aria-label="Đóng">×</button>`;
    box.className = `toast ${type}`;
    box.classList.remove('hidden');
    const closeBtn = box.querySelector('.toast-close');
    if (closeBtn) closeBtn.addEventListener('click', () => box.classList.add('hidden'));
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => box.classList.add('hidden'), durationMs);
  }

  function normalizeServerUrl(url) {
    const clean = String(url || DEFAULT_SERVER_URL).trim().replace(/\/+$/, '');
    return clean || DEFAULT_SERVER_URL;
  }

  async function apiFetch(path, options = {}) {
    const url = `${state.serverUrl}${path}`;
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    let res;
    try {
      res = await fetch(url, { ...options, headers });
    } catch {
      throw new Error(`Không kết nối được tới máy chủ (${state.serverUrl}). Hãy chạy start.bat trước.`);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Lỗi máy chủ (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function saveStorage(patch) {
    await chrome.storage.local.set(patch);
  }

  async function loadStorage() {
    const data = await chrome.storage.local.get([
      'snv_server_url',
      'snv_token',
      'snv_username',
      'snv_pending_selection',
      'snv_ioffice_capture'
    ]);
    state.serverUrl = normalizeServerUrl(data.snv_server_url || DEFAULT_SERVER_URL);
    state.token = data.snv_token || '';
    $('serverUrlInput').value = state.serverUrl;
    if (data.snv_username) $('loginUsername').value = data.snv_username;
    return data;
  }

  function showLoginView(allowCancel = false) {
    $('loginSection').classList.remove('hidden');
    $('mainSection').classList.add('hidden');
    $('btnCancelSettings').classList.toggle('hidden', !allowCancel);
  }

  function showMainView() {
    $('loginSection').classList.add('hidden');
    $('mainSection').classList.remove('hidden');
  }

  function setActiveTab(tab) {
    state.activeTab = tab === 'outgoing' ? 'outgoing' : 'incoming';
    $('tabIncoming').classList.toggle('active', state.activeTab === 'incoming');
    $('tabOutgoing').classList.toggle('active', state.activeTab === 'outgoing');
    $('incomingForm').classList.toggle('hidden', state.activeTab !== 'incoming');
    $('outgoingForm').classList.toggle('hidden', state.activeTab !== 'outgoing');
    if (state.activeTab === 'outgoing' && !state.tasksCache.length) {
      loadTasksForOutgoing();
    }
  }

  function setDetectBanner(direction, fromApi) {
    const banner = $('detectBanner');
    const dirLabel =
      direction === 'outgoing'
        ? '<strong>Văn bản đi (Phản hồi nhiệm vụ)</strong>'
        : '<strong>Văn bản đến (Giao nhiệm vụ)</strong>';
    const badge = fromApi
      ? '<span class="api-pill">API iOffice trực tiếp</span>'
      : '<span class="badge badge-status">Quét văn bản</span>';
    banner.innerHTML = `<span>Đã nhận diện: ${dirLabel}</span>${badge}`;
    banner.classList.remove('hidden');
  }

  function populateMetadataUI() {
    const u = state.user;
    $('userStatusText').textContent = `${u.display_name} (${u.role === 'VPS' ? 'Văn phòng Sở' : 'Phòng/Đơn vị'})`;

    const sourceSel = $('inSourceType');
    const vpsOptions = [
      { value: 'bo_nganh_tw', label: 'Bộ, ngành TW' },
      { value: 'ubnd_tinh', label: 'UBND tỉnh' },
      { value: 'so_nganh', label: 'Sở, ngành giao' },
      { value: 'vps_noi_bo', label: 'Nội bộ VPS' }
    ];
    const deptOptions = [
      { value: 'bo_nganh_tw', label: 'Bộ, ngành TW' },
      { value: 'ubnd_tinh', label: 'UBND tỉnh' },
      { value: 'so_nganh', label: 'Sở, ngành giao' },
      { value: 'phong_noi_bo', label: 'Nội bộ phòng' }
    ];
    const opts = u.role === 'VPS' ? vpsOptions : deptOptions;
    sourceSel.innerHTML = opts.map((o) => `<option value="${o.value}">${esc(o.label)}</option>`).join('');
    sourceSel.value = u.role === 'VPS' ? 'so_nganh' : 'phong_noi_bo';

    const deptSel = $('inOwnerDept');
    deptSel.innerHTML = state.departments.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('');
    deptSel.value = String(u.department_id);
    deptSel.disabled = u.role !== 'VPS';

    const groupSel = $('inTaskGroup');
    groupSel.innerHTML =
      '<option value="">-- Chọn nhóm (N1-N5) --</option>' +
      state.taskGroups.map((g) => `<option value="${g.id}">${esc(g.code)} - ${esc(g.name)}</option>`).join('');

    if (!$('inStartDate').value) $('inStartDate').value = state.today;
    if (!$('outIssueDate').value) $('outIssueDate').value = state.today;

    syncIncomingDynamicSections();
  }

  function renderCoordDepts(selectedIds = []) {
    const ownerId = Number($('inOwnerDept').value);
    const selectedSet = new Set(selectedIds.map(Number));
    const container = $('inCoordDeptsList');
    const candidates = state.departments.filter((d) => Number(d.id) !== ownerId);
    container.innerHTML = candidates
      .map(
        (d) => `
        <label class="check-item" title="${esc(d.name)}">
          <input type="checkbox" class="coord-dept-cb" value="${d.id}" ${selectedSet.has(Number(d.id)) ? 'checked' : ''}>
          <span>${esc(d.short_name || d.name)}</span>
        </label>`
      )
      .join('');
    $('inCoordSelectAll').checked =
      candidates.length > 0 && candidates.every((d) => selectedSet.has(Number(d.id)));
  }

  function renderInlineStaff(leadId = '', coordIds = []) {
    const deptStaff = state.staff.filter((s) => Number(s.department_id) === Number(state.user.department_id));
    const leadSel = $('inLeadStaff');
    leadSel.innerHTML =
      '<option value="">-- Chưa phân công --</option>' +
      deptStaff.map((s) => `<option value="${s.id}">${esc(s.full_name)} (${esc(s.position)})</option>`).join('');
    if (leadId) leadSel.value = String(leadId);

    const selectedLead = Number(leadSel.value || 0);
    const coordSet = new Set(coordIds.map(Number));
    const coordBox = $('inCoordStaffList');
    coordBox.innerHTML = deptStaff
      .filter((s) => Number(s.id) !== selectedLead)
      .map(
        (s) => `
        <label class="check-item" title="${esc(s.full_name)}">
          <input type="checkbox" class="coord-staff-cb" value="${s.id}" ${coordSet.has(Number(s.id)) ? 'checked' : ''}>
          <span>${esc(s.full_name)}</span>
        </label>`
      )
      .join('');
  }

  function syncIncomingDynamicSections() {
    if (!state.user) return;
    const isVps = state.user.role === 'VPS';
    const sourceType = $('inSourceType').value;

    if (isVps && sourceType === 'vps_noi_bo') {
      $('inOwnerDept').value = String(state.user.department_id);
      $('inOwnerDept').disabled = true;
    } else if (isVps) {
      $('inOwnerDept').disabled = false;
    }

    const showCoordDepts = isVps && sourceType !== 'vps_noi_bo';
    $('inCoordDeptsSection').classList.toggle('hidden', !showCoordDepts);
    if (showCoordDepts) {
      const currentChecked = Array.from(document.querySelectorAll('.coord-dept-cb:checked')).map((el) => Number(el.value));
      renderCoordDepts(currentChecked);
    }

    const canInlineAssign = Number($('inOwnerDept').value) === Number(state.user.department_id);
    if ($('inTaskGroupField')) $('inTaskGroupField').classList.toggle('hidden', !canInlineAssign);
    $('inInlineAssignSection').classList.toggle('hidden', !canInlineAssign);
    if (canInlineAssign) {
      const currentLead = $('inLeadStaff').value;
      const currentCoords = Array.from(document.querySelectorAll('.coord-staff-cb:checked')).map((el) => Number(el.value));
      renderInlineStaff(currentLead, currentCoords);
    }
  }

  async function checkDuplicateTaskCode(code) {
    const warn = $('duplicateWarning');
    const trimmed = String(code || '').trim();
    if (!trimmed || trimmed.length < 3) {
      warn.classList.add('hidden');
      return;
    }
    try {
      const res = await apiFetch(`/api/tasks?keyword=${encodeURIComponent(trimmed)}`);
      const exact = (res.tasks || []).filter(
        (t) => SNVParser.normalizeViText(t.task_code) === SNVParser.normalizeViText(trimmed)
      );
      if (exact.length) {
        warn.innerHTML = `⚠ Số văn bản <strong>${esc(trimmed)}</strong> đã có trên hệ thống (${exact.length} nhiệm vụ — chủ trì: ${esc(exact[0].owner_department_short_name || exact[0].owner_department_name)}). Hãy kiểm tra kỹ để tránh nhập trùng.`;
        warn.classList.remove('hidden');
      } else {
        warn.classList.add('hidden');
      }
    } catch {
      warn.classList.add('hidden');
    }
  }

  function applyIncomingParsed(parsed) {
    if (!parsed) return;
    $('incomingSuccessBox').classList.add('hidden');
    if (parsed.code) $('inTaskCode').value = parsed.code;
    if (parsed.title) $('inTitle').value = parsed.title;

    if (state.user.role === 'VPS' || parsed.source !== 'vps_noi_bo') {
      $('inSourceType').value = parsed.source;
    }

    if (parsed.startDate) $('inStartDate').value = parsed.startDate;
    if (parsed.dueDate) {
      $('inNoDeadline').checked = false;
      $('inDueDate').disabled = false;
      $('inDueDate').value = parsed.dueDate;
    } else {
      $('inNoDeadline').checked = true;
      $('inDueDate').disabled = true;
      $('inDueDate').value = '';
    }

    if (state.user.role === 'VPS' && parsed.ownerDept) {
      $('inOwnerDept').value = String(parsed.ownerDept.id);
    }
    syncIncomingDynamicSections();

    if (state.user.role === 'VPS' && parsed.ownerDept) {
      renderCoordDepts((parsed.coordDepts || []).map((d) => d.id));
    }

    if (!$('inInlineAssignSection').classList.contains('hidden')) {
      renderInlineStaff(
        parsed.leadStaff ? parsed.leadStaff.id : '',
        (parsed.coordStaff || []).map((s) => s.id)
      );
    }

    if (parsed.leaderDirective) {
      $('inNote').value = `Bút phê: ${parsed.leaderDirective}`;
    } else if (parsed.agency) {
      $('inNote').value = `Cơ quan ban hành: ${parsed.agency}`;
    }

    const summary = [];
    if (parsed.ownerDept) summary.push(`Chủ trì: <strong>${esc(parsed.ownerDept.short_name || parsed.ownerDept.name)}</strong>`);
    if (parsed.coordDepts && parsed.coordDepts.length) {
      summary.push(`Phối hợp: <strong>${esc(parsed.coordDepts.map((d) => d.short_name || d.name).join(', '))}</strong>`);
    }
    if (parsed.dueDate) summary.push(`Hạn: <strong>${esc(SNVParser.formatISOToVN(parsed.dueDate))}</strong>`);
    if (parsed.leadStaff) summary.push(`Tham mưu: <strong>${esc(parsed.leadStaff.full_name)}</strong>`);
    if (parsed.coordStaff && parsed.coordStaff.length) {
      summary.push(`CV phối hợp: <strong>${esc(parsed.coordStaff.map((s) => s.full_name).join(', '))}</strong>`);
    }

    const box = $('incomingParseSummary');
    box.innerHTML = summary.length
      ? `Đã bóc tách văn bản đến: ${summary.join(' • ')}`
      : 'Đã lấy thông tin cơ bản của văn bản đến. Hãy kiểm tra phòng chủ trì và hạn xử lý.';
    box.classList.remove('hidden');

    if (parsed.code) checkDuplicateTaskCode(parsed.code);
  }

  async function loadTasksForOutgoing() {
    try {
      const res = await apiFetch('/api/tasks');
      state.tasksCache = res.tasks || [];
      renderOutgoingTaskList();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderOutgoingTaskList() {
    const container = $('outTaskList');
    const keyword = SNVParser.normalizeViText($('outTaskSearch').value);
    const onlyOpen = $('outOnlyOpen').checked;

    const ranked = SNVParser.rankCandidateTasksForOutgoing(state.tasksCache, state.lastOutgoingParsed, state.user);
    const filtered = ranked.filter((t) => {
      if (onlyOpen && t.computed_status === 'hoan_thanh') return false;
      if (keyword) {
        const hay = SNVParser.normalizeViText(`${t.task_code} ${t.title} ${t.owner_department_name} ${t.owner_department_short_name}`);
        if (!hay.includes(keyword)) return false;
      }
      return true;
    });

    $('outTaskCount').textContent = `${filtered.length} nhiệm vụ`;

    if (!filtered.length) {
      container.innerHTML = '<div class="task-empty">Không tìm thấy nhiệm vụ phù hợp.</div>';
      return;
    }

    if (!state.selectedTaskId && filtered[0]._matchScore >= 70) {
      state.selectedTaskId = filtered[0].id;
      $('outSelectedTaskId').value = String(filtered[0].id);
      syncOutgoingActionOptions(filtered[0]);
    }

    container.innerHTML = filtered
      .slice(0, 40)
      .map((t) => {
        const isSelected = Number(state.selectedTaskId) === Number(t.id);
        const statusLabel = STATUS_LABELS[t.computed_status] || t.computed_status;
        const matchBadge = t._matchReasons.length
          ? `<span class="badge badge-match">${esc(t._matchReasons[0])}</span>`
          : '';
        const permHint = !t._canSubmitResult && !t._canVpsConfirm
          ? '<span class="badge badge-warn">Chỉ xem</span>'
          : '';
        return `
          <div class="task-item ${isSelected ? 'selected' : ''}" data-task-id="${t.id}">
            <div class="task-item-top">
              <span class="task-code">${esc(t.task_code)}</span>
              <div>
                ${matchBadge}
                ${permHint}
                <span class="badge badge-status">${esc(statusLabel)}</span>
              </div>
            </div>
            <div class="task-item-title">${esc(t.title)}</div>
            <div class="task-item-meta">Chủ trì: ${esc(t.owner_department_short_name || t.owner_department_name)} • Hạn: ${t.no_deadline ? 'Không thời hạn' : esc(SNVParser.formatISOToVN(t.due_date))}</div>
          </div>`;
      })
      .join('');

    container.querySelectorAll('.task-item').forEach((el) => {
      el.addEventListener('click', () => {
        const id = Number(el.getAttribute('data-task-id'));
        state.selectedTaskId = id;
        $('outSelectedTaskId').value = String(id);
        const found = filtered.find((x) => Number(x.id) === id);
        if (found) syncOutgoingActionOptions(found);
        renderOutgoingTaskList();
      });
    });
  }

  function syncOutgoingActionOptions(task) {
    const sel = $('outActionType');
    if (task._canSubmitResult) {
      sel.value = 'complete';
    } else if (task._canVpsConfirm) {
      sel.value = 'vps_confirm';
    }
  }

  function applyOutgoingParsed(parsed) {
    state.lastOutgoingParsed = parsed;
    if (!parsed) return;
    $('outgoingSuccessBox').classList.add('hidden');
    if (parsed.docCode) $('outDocCode').value = parsed.docCode;
    if (parsed.issueDate) $('outIssueDate').value = parsed.issueDate;
    if (parsed.title) $('outTitle').value = parsed.title;
    delete $('outResultContent').dataset.userEdited;
    if (parsed.suggestedResultContent) $('outResultContent').value = parsed.suggestedResultContent;

    const noteParts = [];
    if (parsed.signer) noteParts.push(`Người ký: ${parsed.signer}`);
    if (parsed.draftingUnit) noteParts.push(`Đơn vị soạn thảo: ${parsed.draftingUnit}`);
    if (parsed.drafter) noteParts.push(`Người soạn: ${parsed.drafter}`);
    if (parsed.recipients) noteParts.push(`Nơi nhận: ${parsed.recipients}`);
    if (noteParts.length) $('outNote').value = noteParts.join(' | ');

    const sum = [];
    if (parsed.docCode) sum.push(`Số VB đi: <strong>${esc(parsed.docCode)}</strong>`);
    if (parsed.issueDate) sum.push(`Ngày: <strong>${esc(SNVParser.formatISOToVN(parsed.issueDate))}</strong>`);
    if (parsed.drafter) sum.push(`Soạn thảo: <strong>${esc(parsed.drafter)}</strong>`);
    const box = $('outgoingParseSummary');
    box.innerHTML = sum.length
      ? `Đã lấy dữ liệu văn bản đi: ${sum.join(' • ')}`
      : 'Đã lấy thông tin văn bản đi. Hãy chọn nhiệm vụ cần phản hồi bên dưới.';
    box.classList.remove('hidden');

    // Hiển thị Văn bản liên quan đính kèm (từ API danh-sach-van-ban-lien-quan-dinh-kem)
    const relBox = $('relatedDocsBox');
    if (parsed.relatedDocs && parsed.relatedDocs.length) {
      const items = parsed.relatedDocs
        .map((r) => `<strong>${esc(r.code)}</strong>${r.title ? ` — ${esc(r.title)}` : ''}`)
        .join('<br>');
      relBox.innerHTML = `🔗 Văn bản liên quan (được phúc đáp):<br>${items}`;
      relBox.classList.remove('hidden');
    } else {
      relBox.classList.add('hidden');
    }

    state.selectedTaskId = null;
    $('outSelectedTaskId').value = '';
    if (state.tasksCache.length) {
      renderOutgoingTaskList();
    } else {
      loadTasksForOutgoing();
    }
  }

  /**
   * Ưu tiên nạp dữ liệu trực tiếp từ 4 API JSON VNPT-iOffice 4.0 đã bắt được.
   */
  function applyCapturedIOfficeApi(cap, preferredDirection = null, silent = false) {
    if (!cap || !state.user) return false;
    const dir = preferredDirection || cap.lastDirection || 'incoming';
    const ctx = {
      departments: state.departments,
      staff: state.staff,
      user: state.user,
      today: state.today
    };

    if (dir === 'outgoing' && cap.outgoing && cap.outgoing.detail) {
      const parsedOut = SNVParser.parseOutgoingFromIOfficeApi(cap.outgoing, ctx);
      if (parsedOut) {
        state.lastAppliedCaptureAt = cap.updatedAt || Date.now();
        setDetectBanner('outgoing', true);
        setActiveTab('outgoing');
        applyOutgoingParsed(parsedOut);
        if (!silent) showToast(`Đã tự động lấy Văn bản đi ${parsedOut.docCode || ''} từ API iOffice!`);
        return true;
      }
    }

    if (dir === 'incoming' && cap.incoming && (cap.incoming.detail || (cap.incoming.directives && cap.incoming.directives.length))) {
      const parsedIn = SNVParser.parseIncomingFromIOfficeApi(cap.incoming, ctx);
      if (parsedIn) {
        state.lastAppliedCaptureAt = cap.updatedAt || Date.now();
        setDetectBanner('incoming', true);
        setActiveTab('incoming');
        applyIncomingParsed(parsedIn);
        if (!silent) showToast(`Đã tự động lấy Văn bản đến ${parsedIn.code || ''} từ API iOffice!`);
        return true;
      }
    }
    return false;
  }

  function processExtractedText(rawText, pageMeta = {}, forcedDirection = null) {
    const clean = String(rawText || '').trim();
    if (!clean) {
      showToast('Chưa đọc được nội dung văn bản. Hãy mở chi tiết 1 văn bản trên VNPT-iOffice hoặc dùng "Dán thủ công".', 'info');
      return;
    }

    // Hỗ trợ dán trực tiếp JSON API vào ô "Dán thủ công"
    if (clean.startsWith('{') || clean.startsWith('[')) {
      try {
        const parsedJson = JSON.parse(clean);
        const ctx = { departments: state.departments, staff: state.staff, user: state.user, today: state.today };
        if (Array.isArray(parsedJson) && parsedJson[0] && 'noi_dung_chuyen' in parsedJson[0]) {
          const res = SNVParser.parseIncomingFromIOfficeApi({ directives: parsedJson }, ctx);
          if (res) {
            setDetectBanner('incoming', true);
            setActiveTab('incoming');
            applyIncomingParsed(res);
            showToast('Đã phân tích JSON Bút phê lãnh đạo!');
            return;
          }
        } else if (parsedJson && parsedJson.data && ('ma_van_ban_di_kc' in parsedJson.data || 'so_di' in parsedJson.data)) {
          const res = SNVParser.parseOutgoingFromIOfficeApi({ detail: parsedJson.data }, ctx);
          if (res) {
            setDetectBanner('outgoing', true);
            setActiveTab('outgoing');
            applyOutgoingParsed(res);
            showToast(`Đã phân tích JSON Văn bản đi ${res.docCode || ''}!`);
            return;
          }
        } else if (parsedJson && parsedJson.data && ('ma_van_ban_den_kc' in parsedJson.data || 'so_den' in parsedJson.data)) {
          const res = SNVParser.parseIncomingFromIOfficeApi({ detail: parsedJson.data }, ctx);
          if (res) {
            setDetectBanner('incoming', true);
            setActiveTab('incoming');
            applyIncomingParsed(res);
            showToast(`Đã phân tích JSON Văn bản đến ${res.code || ''}!`);
            return;
          }
        }
      } catch {
        // Không phải JSON hợp lệ -> rơi xuống phân tích text
      }
    }

    const dirInfo = SNVParser.detectDocumentDirection(clean, pageMeta);
    const direction = forcedDirection || dirInfo.direction;
    setDetectBanner(direction, false);

    const ctx = {
      departments: state.departments,
      staff: state.staff,
      user: state.user,
      today: state.today
    };

    if (direction === 'outgoing') {
      setActiveTab('outgoing');
      const parsedOut = SNVParser.parseOutgoingDocument(clean, ctx);
      if (parsedOut) {
        applyOutgoingParsed(parsedOut);
        showToast(`Đã lấy dữ liệu Văn bản đi ${parsedOut.docCode || ''}!`);
      } else {
        showToast('Chưa nhận diện đủ trường của Văn bản đi.', 'info');
      }
    } else {
      setActiveTab('incoming');
      const parsedIn = SNVParser.parseIncomingDocument(clean, ctx);
      if (parsedIn) {
        applyIncomingParsed(parsedIn);
        showToast(`Đã lấy dữ liệu Văn bản đến ${parsedIn.code || ''}!`);
      } else {
        showToast('Chưa nhận diện đủ trường của Văn bản đến.', 'info');
      }
    }
  }

  async function scanActiveTab() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

      // 1. Kiểm tra nếu đang ở trang vnptioffice.vn và đã có dữ liệu API bắt được gần đây
      const stored = await chrome.storage.local.get(['snv_ioffice_capture']);
      const cap = stored.snv_ioffice_capture;
      const isIOfficeTab = Boolean(tab && tab.url && /vnptioffice\.vn/i.test(tab.url));

      if (isIOfficeTab && cap && cap.updatedAt) {
        if (applyCapturedIOfficeApi(cap, null, false)) {
          return;
        }
      }

      if (!tab || !tab.id) {
        showToast('Không tìm thấy tab đang mở.', 'error');
        return;
      }
      if (/^(chrome|edge|about|chrome-extension):/i.test(tab.url || '')) {
        if (cap && cap.updatedAt && applyCapturedIOfficeApi(cap, null, false)) return;
        showToast('Hãy mở trang chi tiết văn bản trên VNPT-iOffice rồi bấm lại, hoặc dùng "Dán thủ công".', 'info');
        return;
      }

      // 1b. Nếu đang ở trang VNPT-iOffice mà chưa có dữ liệu API (do chưa F5), tự động tiêm hook ngay lập tức
      if (isIOfficeTab) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            files: ['ioffice_bridge.js']
          });
          await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            world: 'MAIN',
            files: ['ioffice_hook.js']
          });
        } catch {
          // Tiếp tục quét DOM dự phòng
        }
      }

      // 2. Dự phòng: quét DOM / đoạn bôi đen trên tab hiện tại
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: ['content.js']
      });
      const frames = (results || []).map((r) => r.result).filter(Boolean);
      const withSelection = frames.find((f) => f.selection && f.selection.length >= 10);
      if (withSelection) {
        processExtractedText(withSelection.selection, { url: withSelection.url || tab.url, title: tab.title });
        return;
      }

      if (cap && cap.updatedAt && applyCapturedIOfficeApi(cap, null, false)) {
        return;
      }

      if (!frames.length) {
        showToast('Chưa có dữ liệu. Hãy bấm mở chi tiết một văn bản trên VNPT-iOffice (hoặc tải lại trang iOffice 1 lần sau khi cài Extension).', 'info');
        return;
      }

      const scoreFrame = (f) => {
        const text = `${f.structuredText || ''}\n${f.bodyText || ''}`;
        let s = (f.structuredText || '').length * 2;
        if (/Trích\s*yếu|Số\s*,?\s*ký\s*hiệu|Bút\s*phê|Cơ\s*quan\s*ban\s*hành|Đơn\s*vị\s*soạn\s*thảo/i.test(text)) {
          s += 5000;
        }
        return s + Math.min((f.bodyText || '').length, 2000);
      };
      frames.sort((a, b) => scoreFrame(b) - scoreFrame(a));
      const best = frames[0];
      const combined = [best.structuredText, best.bodyText].filter(Boolean).join('\n\n');
      processExtractedText(combined, { url: best.url || tab.url, title: best.title || tab.title });
    } catch (err) {
      showToast(`Không thể quét trang hiện tại: ${err.message}. Hãy mở lại chi tiết văn bản trên iOffice hoặc dùng "Dán thủ công".`, 'error');
    }
  }

  async function initSession() {
    const storageData = await loadStorage();
    if (!state.token) {
      showLoginView(false);
      return;
    }
    try {
      const meta = await apiFetch('/api/meta');
      state.user = meta.user;
      state.departments = meta.departments || [];
      state.taskGroups = meta.task_groups || [];
      state.staff = meta.staff || [];
      state.today = meta.today || state.today;
      populateMetadataUI();
      showMainView();

      const pending = storageData.snv_pending_selection;
      if (pending && pending.text && Date.now() - pending.savedAt < 30000) {
        await chrome.storage.local.remove('snv_pending_selection');
        processExtractedText(pending.text, { url: pending.url, title: pending.title });
      } else if (storageData.snv_ioffice_capture && storageData.snv_ioffice_capture.updatedAt) {
        applyCapturedIOfficeApi(storageData.snv_ioffice_capture, null, true);
      } else {
        await scanActiveTab();
      }
    } catch (err) {
      if (err.status === 401) {
        state.token = '';
        await saveStorage({ snv_token: '' });
      }
      showLoginView(false);
      showToast(err.message, 'error');
    }
  }

  // Tự động đồng bộ realtime khi người dùng bấm sang văn bản khác trên VNPT-iOffice (rất tiện khi mở Side Panel!)
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes.snv_ioffice_capture || !state.user) return;
    const cap = changes.snv_ioffice_capture.newValue;
    if (cap && cap.updatedAt && cap.updatedAt !== state.lastAppliedCaptureAt) {
      applyCapturedIOfficeApi(cap, null, false);
    }
  });

  function bindEvents() {
    if (new URLSearchParams(window.location.search).get('mode') === 'sidepanel') {
      document.body.classList.add('sidepanel-mode');
      $('btnOpenSidePanel').classList.add('hidden');
    }

    $('btnOpenSidePanel').addEventListener('click', async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (chrome.sidePanel && chrome.sidePanel.open && tab && tab.id) {
          await chrome.sidePanel.open({ tabId: tab.id });
          window.close();
        }
      } catch {
        showToast('Trình duyệt hiện tại chưa hỗ trợ mở Side Panel.', 'info');
      }
    });

    $('btnOpenWebApp').addEventListener('click', () => {
      chrome.tabs.create({ url: state.serverUrl });
    });

    $('btnToggleSettings').addEventListener('click', () => {
      if ($('loginSection').classList.contains('hidden')) {
        showLoginView(Boolean(state.user));
      } else if (state.user) {
        showMainView();
      }
    });

    $('btnCancelSettings').addEventListener('click', () => {
      if (state.user) showMainView();
    });

    $('btnLogin').addEventListener('click', async () => {
      const serverUrl = normalizeServerUrl($('serverUrlInput').value);
      const username = $('loginUsername').value.trim();
      const password = $('loginPassword').value;
      if (!username || !password) {
        showToast('Vui lòng nhập tài khoản và mật khẩu.', 'error');
        return;
      }
      state.serverUrl = serverUrl;
      $('btnLogin').disabled = true;
      try {
        const res = await apiFetch('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password })
        });
        state.token = res.token;
        await saveStorage({
          snv_server_url: state.serverUrl,
          snv_token: state.token,
          snv_username: username
        });
        $('loginPassword').value = '';
        showToast(`Đăng nhập thành công: ${res.user.display_name}`);
        await initSession();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        $('btnLogin').disabled = false;
      }
    });

    $('loginPassword').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('btnLogin').click();
    });

    $('btnLogout').addEventListener('click', async () => {
      try {
        await apiFetch('/api/auth/logout', { method: 'POST' });
      } catch {
        // ignore
      }
      state.token = '';
      state.user = null;
      state.tasksCache = [];
      await saveStorage({ snv_token: '' });
      $('userStatusText').textContent = 'Chưa kết nối hệ thống';
      showLoginView(false);
      showToast('Đã đăng xuất.', 'info');
    });

    $('btnScanPage').addEventListener('click', scanActiveTab);

    $('btnToggleRawBox').addEventListener('click', () => {
      $('rawPasteSection').classList.toggle('hidden');
      if (!$('rawPasteSection').classList.contains('hidden')) {
        $('rawTextInput').focus();
      }
    });

    $('btnParseRaw').addEventListener('click', () => {
      processExtractedText($('rawTextInput').value, {}, null);
    });

    $('btnClearRaw').addEventListener('click', () => {
      $('rawTextInput').value = '';
    });

    $('tabIncoming').addEventListener('click', async () => {
      setActiveTab('incoming');
      const stored = await chrome.storage.local.get(['snv_ioffice_capture']);
      if (stored.snv_ioffice_capture && stored.snv_ioffice_capture.incoming) {
        applyCapturedIOfficeApi(stored.snv_ioffice_capture, 'incoming', true);
      }
    });

    $('tabOutgoing').addEventListener('click', async () => {
      setActiveTab('outgoing');
      const stored = await chrome.storage.local.get(['snv_ioffice_capture']);
      if (stored.snv_ioffice_capture && stored.snv_ioffice_capture.outgoing) {
        applyCapturedIOfficeApi(stored.snv_ioffice_capture, 'outgoing', true);
      }
    });

    $('inSourceType').addEventListener('change', syncIncomingDynamicSections);
    $('inOwnerDept').addEventListener('change', syncIncomingDynamicSections);
    $('inLeadStaff').addEventListener('change', () => {
      const currentCoords = Array.from(document.querySelectorAll('.coord-staff-cb:checked')).map((el) => Number(el.value));
      renderInlineStaff($('inLeadStaff').value, currentCoords);
    });

    $('inCoordSelectAll').addEventListener('change', (e) => {
      document.querySelectorAll('.coord-dept-cb').forEach((cb) => {
        cb.checked = e.target.checked;
      });
    });

    $('inNoDeadline').addEventListener('change', (e) => {
      $('inDueDate').disabled = e.target.checked;
      if (e.target.checked) $('inDueDate').value = '';
    });

    $('inTaskCode').addEventListener('blur', (e) => checkDuplicateTaskCode(e.target.value));

    $('incomingForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const taskCode = $('inTaskCode').value.trim();
      const title = $('inTitle').value.trim();
      const startDate = $('inStartDate').value;
      const noDeadline = $('inNoDeadline').checked;
      const dueDate = noDeadline ? '' : $('inDueDate').value;

      if (!taskCode || !title) {
        showToast('Vui lòng nhập Số, ký hiệu và Nội dung nhiệm vụ.', 'error');
        return;
      }
      if (!noDeadline && !dueDate) {
        showToast('Vui lòng nhập Hạn hoàn thành hoặc chọn "Không thời hạn".', 'error');
        return;
      }

      const canClassifyGroup = !$('inTaskGroupField')?.classList.contains('hidden');
      const payload = {
        task_code: taskCode,
        title,
        source_type: $('inSourceType').value,
        owner_department_id: Number($('inOwnerDept').value),
        start_date: startDate || state.today,
        due_date: dueDate,
        no_deadline: noDeadline,
        note: $('inNote').value.trim()
      };
      if (canClassifyGroup) {
        payload.task_group_id = $('inTaskGroup').value ? Number($('inTaskGroup').value) : null;
      }

      if (state.user.role === 'VPS' && payload.source_type !== 'vps_noi_bo') {
        payload.coordinating_department_ids = Array.from(document.querySelectorAll('.coord-dept-cb:checked')).map((el) =>
          Number(el.value)
        );
      }

      if (!$('inInlineAssignSection').classList.contains('hidden')) {
        const leadId = $('inLeadStaff').value ? Number($('inLeadStaff').value) : null;
        const coordStaffIds = Array.from(document.querySelectorAll('.coord-staff-cb:checked')).map((el) => Number(el.value));
        if (leadId) payload.lead_staff_id = leadId;
        if (coordStaffIds.length) {
          payload.coordinators = coordStaffIds.map((staff_id) => ({ staff_id }));
        }
      }

      $('btnSubmitIncoming').disabled = true;
      try {
        const res = await apiFetch('/api/tasks', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        state.tasksCache = [];
        const deptName = res.task.owner_department_short_name || res.task.owner_department_name || '';
        const dueLabel = res.task.no_deadline ? 'Không thời hạn' : SNVParser.formatISOToVN(res.task.due_date);
        const sBox = $('incomingSuccessBox');
        sBox.innerHTML = `
          <div class="success-box-title">✅ Thêm nhiệm vụ thành công!</div>
          <div>Số VB: <strong>${esc(res.task.task_code)}</strong> • Chủ trì: <strong>${esc(deptName)}</strong> • Hạn: <strong>${esc(dueLabel)}</strong></div>
          <button type="button" class="success-link" id="btnOpenAfterCreate">Xem trên Hệ thống Theo dõi Nhiệm vụ ↗</button>`;
        sBox.classList.remove('hidden');
        const openBtn = $('btnOpenAfterCreate');
        if (openBtn) openBtn.addEventListener('click', () => chrome.tabs.create({ url: state.serverUrl }));
        sBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        showToast(`Thêm nhiệm vụ ${res.task.task_code} thành công!`, 'success', 6500);
        $('duplicateWarning').classList.add('hidden');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        $('btnSubmitIncoming').disabled = false;
      }
    });

    $('outTaskSearch').addEventListener('input', renderOutgoingTaskList);
    $('outOnlyOpen').addEventListener('change', renderOutgoingTaskList);
    $('btnRefreshTasks').addEventListener('click', loadTasksForOutgoing);

    const syncSuggestedOutResult = () => {
      const docCode = $('outDocCode').value.trim();
      const issueDate = $('outIssueDate').value;
      const title = $('outTitle').value.trim();
      const parts = [];
      if (docCode && issueDate) parts.push(`Đã ban hành VB số ${docCode} ngày ${SNVParser.formatISOToVN(issueDate)}`);
      else if (docCode) parts.push(`Đã ban hành VB số ${docCode}`);
      if (title) parts.push(title);
      if (parts.length && !$('outResultContent').dataset.userEdited) {
        $('outResultContent').value = parts.join(': ');
      }
    };
    $('outDocCode').addEventListener('input', syncSuggestedOutResult);
    $('outIssueDate').addEventListener('change', syncSuggestedOutResult);
    $('outTitle').addEventListener('input', syncSuggestedOutResult);
    $('outResultContent').addEventListener('input', () => {
      $('outResultContent').dataset.userEdited = '1';
    });

    $('outgoingForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const taskId = Number($('outSelectedTaskId').value || state.selectedTaskId || 0);
      if (!taskId) {
        showToast('Vui lòng chọn một nhiệm vụ cần phản hồi trong danh sách.', 'error');
        return;
      }
      const actionType = $('outActionType').value;
      const resultContent = $('outResultContent').value.trim();
      const issueDate = $('outIssueDate').value || state.today;
      const note = $('outNote').value.trim();

      if (!resultContent) {
        showToast('Vui lòng nhập nội dung kết quả phản hồi.', 'error');
        return;
      }

      $('btnSubmitOutgoing').disabled = true;
      try {
        if (actionType === 'vps_confirm') {
          await apiFetch(`/api/tasks/${taskId}/confirm`, {
            method: 'POST',
            body: JSON.stringify({
              action: 'approved',
              note: note ? `${resultContent} (${note})` : resultContent
            })
          });
          const sBox = $('outgoingSuccessBox');
          sBox.innerHTML = `<div class="success-box-title">✅ Xác nhận hoàn thành nhiệm vụ thành công!</div><div>Trạng thái mới: <strong>Hoàn thành</strong></div>`;
          sBox.classList.remove('hidden');
          sBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          showToast('Đã xác nhận hoàn thành nhiệm vụ (VPS) thành công!', 'success', 6500);
        } else {
          const payload = {
            result_content: resultContent,
            completion_date: actionType === 'complete' ? issueDate : '',
            note
          };
          const res = await apiFetch(`/api/tasks/${taskId}/result`, {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          const statusMsg =
            res.task.computed_status === 'cho_xac_nhan'
              ? 'Đã gửi kết quả hoàn thành, chuyển trạng thái Chờ VPS xác nhận!'
              : res.task.computed_status === 'hoan_thanh'
                ? 'Đã ghi nhận hoàn thành nhiệm vụ thành công!'
                : 'Đã cập nhật tiến độ nhiệm vụ thành công!';
          const sBox = $('outgoingSuccessBox');
          sBox.innerHTML = `<div class="success-box-title">✅ Phản hồi nhiệm vụ thành công!</div><div>Số VB: <strong>${esc(res.task.task_code)}</strong> — ${esc(statusMsg)}</div>`;
          sBox.classList.remove('hidden');
          sBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          showToast(statusMsg, 'success', 6500);
        }
        await loadTasksForOutgoing();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        $('btnSubmitOutgoing').disabled = false;
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    initSession();
  });
})();
