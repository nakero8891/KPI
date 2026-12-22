'use strict';

const crypto = require('node:crypto');
const { getTodayISO } = require('./logic');
const {
  GROUP_FACTORS,
  COMMON_CRITERIA,
  OTHER_ENTRY_TYPES,
  RATINGS,
  round2,
  normalizeDocCode,
  normalizeName,
  detectRefDocSignals,
  findSuggestedTasksForDoc,
  parseIOfficeOutgoingHtml,
  collectRepliedDocCodes,
  computeStaffQuarterKpi,
  getUnassignedLeadTasksForQuarter,
  computeSummaryQuarter,
  computeStaffAnnualKpi,
  renderMau03Html,
  renderMau02Html,
  renderQuarterSummaryExcelHtml,
  renderAnnualSummaryExcelHtml
} = require('./kpi_engine');

async function handleKpiRoutes({ req, res, pathname, searchParams, method, user, db, sendJson, readJsonBody, nowLocalStr }) {
  if (!pathname.startsWith('/api/kpi')) return false;

  const isVps = user.role === 'VPS';

  function resolveScopedDepartmentId(requestedDeptId) {
    if (!isVps) {
      if (requestedDeptId && Number(requestedDeptId) !== Number(user.department_id)) {
        const err = new Error('FORBIDDEN_CROSS_DEPARTMENT');
        err.statusCode = 403;
        throw err;
      }
      return Number(user.department_id);
    }
    return requestedDeptId ? Number(requestedDeptId) : null;
  }

  function ensureStaffAccess(staffId) {
    const st = db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(staffId));
    if (!st) return null;
    if (!isVps && Number(st.department_id) !== Number(user.department_id)) {
      const err = new Error('FORBIDDEN_CROSS_DEPARTMENT');
      err.statusCode = 403;
      throw err;
    }
    return st;
  }

  function loadCandidateTasksForMatching(deptId, year) {
    const minDate = `${(Number(year) || new Date().getFullYear()) - 1}-01-01`;
    const where = ['t.start_date >= ?'];
    const params = [minDate];
    if (deptId) {
      where.push('t.owner_department_id = ?');
      params.push(Number(deptId));
    }
    if (isVps) {
      where.push("(t.source_type != 'phong_noi_bo' OR t.owner_department_id = ?)");
      params.push(Number(user.department_id));
    }
    const tasks = db.prepare(`
      SELECT t.id, t.task_code, t.title, t.status, t.start_date, t.due_date, t.no_deadline,
             t.owner_department_id, COALESCE(tg.code, 'N2') AS group_code
      FROM tasks t
      LEFT JOIN task_groups tg ON tg.id = t.task_group_id
      WHERE ${where.join(' AND ')}
      ORDER BY t.id DESC
      LIMIT 500
    `).all(...params);
    if (!tasks.length) return [];
    const ids = tasks.map((t) => t.id);
    const assigns = db.prepare(`
      SELECT task_id, staff_id FROM task_assignments
      WHERE task_id IN (${ids.map(() => '?').join(',')})
    `).all(...ids);
    const mapStaff = new Map();
    for (const a of assigns) {
      if (!mapStaff.has(a.task_id)) mapStaff.set(a.task_id, []);
      mapStaff.get(a.task_id).push(Number(a.staff_id));
    }
    return tasks.map((t) => ({ ...t, staff_ids: mapStaff.get(t.id) || [] }));
  }

  function upsertExcludedIofficeDocFromPayload({ doc, deptId, staffId, matchedTaskId, excludeReason, now }) {
    const gCode = GROUP_FACTORS[doc.task_group_code] ? doc.task_group_code : 'N2';
    const refSig = detectRefDocSignals(doc.title, doc.doc_code);
    const refCodesStr = (Array.isArray(doc.ref_doc_codes) ? doc.ref_doc_codes : refSig.ref_doc_codes).join(', ');
    db.prepare(`
      INSERT INTO kpi_ioffice_docs (
        department_id, staff_id, year, quarter, doc_code, doc_date, title, signer,
        drafter_name, dept_name_raw, task_group_code, is_quality_defect, quality_defect_count,
        late_count, is_excluded, exclude_reason, matched_task_id, has_ref_doc, ref_doc_codes,
        import_batch_id, created_by_user_id, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(department_id, year, doc_code, doc_date, drafter_name) DO UPDATE SET
        staff_id=COALESCE(excluded.staff_id, kpi_ioffice_docs.staff_id),
        is_excluded=1,
        exclude_reason=excluded.exclude_reason,
        matched_task_id=excluded.matched_task_id,
        has_ref_doc=excluded.has_ref_doc,
        ref_doc_codes=excluded.ref_doc_codes,
        updated_at=excluded.updated_at
    `).run(
      deptId, staffId || null, Number(doc.year) || new Date().getFullYear(), Number(doc.quarter) || 1,
      String(doc.doc_code || '').trim(), String(doc.doc_date || '').trim(),
      String(doc.title || '').trim(), String(doc.signer || '').trim(),
      String(doc.drafter_name || '').trim(), String(doc.dept_name_raw || '').trim(),
      gCode, doc.is_quality_defect ? 1 : 0, Number(doc.quality_defect_count || 0), Number(doc.late_count || 0),
      1, excludeReason, matchedTaskId, refSig.has_ref_doc, refCodesStr,
      'linked', user.id, now, now
    );
  }

  // 1. GET /api/kpi/config
  if (pathname === '/api/kpi/config' && method === 'GET') {
    return sendJson(res, 200, {
      group_factors: GROUP_FACTORS,
      common_criteria: COMMON_CRITERIA,
      other_entry_types: OTHER_ENTRY_TYPES,
      ratings: RATINGS
    });
  }

  // 2. GET /api/kpi/summary
  if (pathname === '/api/kpi/summary' && method === 'GET') {
    const year = Number(searchParams.get('year')) || new Date().getFullYear();
    const quarter = Number(searchParams.get('quarter')) || Math.ceil((new Date().getMonth() + 1) / 3);
    const deptId = resolveScopedDepartmentId(searchParams.get('department_id'));
    const todayISO = getTodayISO(searchParams.get('today'));
    const summary = computeSummaryQuarter(db, {
      year, quarter, departmentId: deptId, asOfDateISO: todayISO,
      excludeOtherDeptInternal: isVps && !deptId,
      viewerDeptId: user.department_id
    });
    return sendJson(res, 200, summary);
  }

  // 2b. POST /api/kpi/tasks/:taskId/assign-lead (Phòng chủ trì tự gán nhanh công chức chủ trì & phân loại nhóm trước khi đánh giá)
  const assignLeadMatch = pathname.match(/^\/api\/kpi\/tasks\/(\d+)\/assign-lead$/);
  if (assignLeadMatch && method === 'POST') {
    const taskId = Number(assignLeadMatch[1]);
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
    if (!task) return sendJson(res, 404, { error: 'Không tìm thấy nhiệm vụ.' });
    if (Number(task.owner_department_id) !== Number(user.department_id)) {
      return sendJson(res, 403, { error: 'Phòng nào tự phân công phòng đó — chỉ đơn vị chủ trì nhiệm vụ mới được gán công chức chủ trì và phân loại nhóm nhiệm vụ.' });
    }
    const body = await readJsonBody(req);
    const staffId = Number(body.staff_id);
    if (!staffId) return sendJson(res, 400, { error: 'Vui lòng chọn công chức chủ trì.' });
    const st = db.prepare('SELECT * FROM staff WHERE id = ? AND is_active = 1').get(staffId);
    if (!st) return sendJson(res, 404, { error: 'Không tìm thấy công chức.' });
    if (Number(st.department_id) !== Number(task.owner_department_id)) {
      return sendJson(res, 400, { error: 'Công chức chủ trì phải thuộc đúng phòng/đơn vị chủ trì nhiệm vụ.' });
    }
    const now = nowLocalStr();
    if (body.task_group_id !== undefined) {
      const nextGroupId = body.task_group_id ? Number(body.task_group_id) : null;
      db.prepare('UPDATE tasks SET task_group_id = ?, updated_at = ? WHERE id = ?').run(nextGroupId, now, taskId);
    }
    const isDone = task.status === 'hoan_thanh' ? 1 : 0;
    const compDate = isDone ? (task.completion_date || '') : '';
    const existingForStaff = db.prepare('SELECT id FROM task_assignments WHERE task_id = ? AND staff_id = ?').get(taskId, staffId);
    db.prepare("UPDATE task_assignments SET role = 'coordinator', updated_at = ? WHERE task_id = ? AND role = 'lead'").run(now, taskId);
    if (existingForStaff) {
      db.prepare("UPDATE task_assignments SET role = 'lead', is_completed = ?, completed_date = CASE WHEN completed_date = '' THEN ? ELSE completed_date END, updated_at = ? WHERE id = ?")
        .run(isDone, compDate, now, existingForStaff.id);
    } else {
      db.prepare(`
        INSERT INTO task_assignments (task_id, staff_id, role, task_detail, due_date, is_completed, completed_date, result_note, created_at, updated_at)
        VALUES (?, ?, 'lead', 'Chủ trì thực hiện', ?, ?, ?, '', ?, ?)
      `).run(taskId, staffId, task.due_date || '', isDone, compDate, now, now);
    }
    db.prepare(`
      INSERT INTO task_logs (task_id, actor_user_id, actor_name, action_type, detail, created_at)
      VALUES (?, ?, ?, 'assign_lead_kpi', ?, ?)
    `).run(taskId, user.id, user.display_name, `Gán công chức chủ trì (${st.full_name}) để hoàn thiện dữ liệu đánh giá công chức.`, now);
    return sendJson(res, 200, { ok: true, task_id: taskId, staff_id: staffId, staff_name: st.full_name });
  }

  // 3. GET /api/kpi/staff/:staffId/quarter
  const staffQuarterMatch = pathname.match(/^\/api\/kpi\/staff\/(\d+)\/quarter$/);
  if (staffQuarterMatch && method === 'GET') {
    const staff = ensureStaffAccess(staffQuarterMatch[1]);
    if (!staff) return sendJson(res, 404, { error: 'Không tìm thấy công chức.' });
    const year = Number(searchParams.get('year')) || new Date().getFullYear();
    const quarter = Number(searchParams.get('quarter')) || Math.ceil((new Date().getMonth() + 1) / 3);
    const todayISO = getTodayISO(searchParams.get('today'));
    const detail = computeStaffQuarterKpi(db, staff.id, year, quarter, todayISO);
    return sendJson(res, 200, detail);
  }

  // 4. PUT /api/kpi/staff/:staffId/quarter (Lưu 30 điểm chung, nhận xét, đề xuất/chốt xếp loại)
  if (staffQuarterMatch && method === 'PUT') {
    const staff = ensureStaffAccess(staffQuarterMatch[1]);
    if (!staff) return sendJson(res, 404, { error: 'Không tìm thấy công chức.' });
    const body = await readJsonBody(req);
    const year = Number(body.year) || new Date().getFullYear();
    const quarter = Number(body.quarter) || 1;
    const todayISO = getTodayISO(body.today);

    const existing = db.prepare('SELECT * FROM kpi_evaluations WHERE staff_id = ? AND year = ? AND quarter = ?')
      .get(staff.id, year, quarter);

    if (existing && existing.status === 'locked' && !isVps) {
      return sendJson(res, 403, { error: 'Phiếu đánh giá kỳ này đã được Văn phòng Sở khóa sổ. Liên hệ VPS để mở khóa.' });
    }

    const unassigned = getUnassignedLeadTasksForQuarter(db, {
      year, quarter, departmentId: staff.department_id, asOfDateISO: todayISO
    });
    if (unassigned.length > 0) {
      return sendJson(res, 409, {
        error: `Còn ${unassigned.length} nhiệm vụ hệ thống thuộc Quý ${quarter}/${year} chưa gán công chức chủ trì. Vui lòng gán hoàn thiện chủ trì rồi mới thực hiện đánh giá.`,
        unassigned_tasks: unassigned
      });
    }

    const isOwnDeptStaff = Number(staff.department_id) === Number(user.department_id);
    const clamp = (v, max) => Math.max(0, Math.min(max, round2(Number(v ?? max))));
    // Phòng nào đánh giá phòng đó: VPS khi duyệt phiếu của phòng khác chỉ được chốt xếp loại Giám đốc & khóa/mở sổ, không ghi đè điểm/nhận xét của phòng
    const c1_1 = isOwnDeptStaff ? clamp(body.c1_1 ?? existing?.c1_1 ?? 5, 5) : clamp(existing?.c1_1 ?? 5, 5);
    const c1_2 = isOwnDeptStaff ? clamp(body.c1_2 ?? existing?.c1_2 ?? 5, 5) : clamp(existing?.c1_2 ?? 5, 5);
    const c2_1 = isOwnDeptStaff ? clamp(body.c2_1 ?? existing?.c2_1 ?? 2.5, 2.5) : clamp(existing?.c2_1 ?? 2.5, 2.5);
    const c2_2 = isOwnDeptStaff ? clamp(body.c2_2 ?? existing?.c2_2 ?? 2.5, 2.5) : clamp(existing?.c2_2 ?? 2.5, 2.5);
    const c2_3 = isOwnDeptStaff ? clamp(body.c2_3 ?? existing?.c2_3 ?? 2.5, 2.5) : clamp(existing?.c2_3 ?? 2.5, 2.5);
    const c2_4 = isOwnDeptStaff ? clamp(body.c2_4 ?? existing?.c2_4 ?? 2.5, 2.5) : clamp(existing?.c2_4 ?? 2.5, 2.5);
    const c3_1 = isOwnDeptStaff ? clamp(body.c3_1 ?? existing?.c3_1 ?? 2.5, 2.5) : clamp(existing?.c3_1 ?? 2.5, 2.5);
    const c3_2 = isOwnDeptStaff ? clamp(body.c3_2 ?? existing?.c3_2 ?? 2.5, 2.5) : clamp(existing?.c3_2 ?? 2.5, 2.5);
    const c3_3 = isOwnDeptStaff ? clamp(body.c3_3 ?? existing?.c3_3 ?? 2.5, 2.5) : clamp(existing?.c3_3 ?? 2.5, 2.5);
    const c3_4 = isOwnDeptStaff ? clamp(body.c3_4 ?? existing?.c3_4 ?? 2.5, 2.5) : clamp(existing?.c3_4 ?? 2.5, 2.5);
    const commonScore = Math.min(30, round2(c1_1 + c1_2 + c2_1 + c2_2 + c2_3 + c2_4 + c3_1 + c3_2 + c3_3 + c3_4));

    const exceedRatePct = isOwnDeptStaff ? Math.max(0, Math.min(100, round2(Number(body.exceed_rate_pct ?? existing?.exceed_rate_pct ?? 0)))) : Number(existing?.exceed_rate_pct ?? 0);
    const fixedPriorDefects = isOwnDeptStaff ? (body.fixed_prior_defects !== undefined ? (body.fixed_prior_defects ? 1 : 0) : (existing ? existing.fixed_prior_defects : 1)) : (existing ? existing.fixed_prior_defects : 1);
    const specialFlag = isOwnDeptStaff && ['none', 'under_50_days', 'disciplined'].includes(body.special_flag)
      ? body.special_flag
      : (existing?.special_flag || 'none');

    const strengths = isOwnDeptStaff && body.strengths !== undefined ? String(body.strengths) : (existing?.strengths || '');
    const weaknesses = isOwnDeptStaff && body.weaknesses !== undefined ? String(body.weaknesses) : (existing?.weaknesses || '');
    const leaderComment = isOwnDeptStaff && body.leader_comment !== undefined ? String(body.leader_comment) : (existing?.leader_comment || '');
    const proposedRating = isOwnDeptStaff && body.proposed_rating !== undefined ? String(body.proposed_rating) : (existing?.proposed_rating || '');
    const finalRating = isVps
      ? (body.final_rating !== undefined ? String(body.final_rating) : (existing?.final_rating || ''))
      : (existing?.final_rating || '');

    let nextStatus = existing?.status || 'draft';
    if (body.status && ['draft', 'submitted', 'locked'].includes(body.status)) {
      if (body.status === 'locked' && !isVps) {
        return sendJson(res, 403, { error: 'Chỉ Văn phòng Sở mới có quyền khóa sổ đánh giá.' });
      }
      nextStatus = body.status;
    }

    // Tính lại điểm 70 mới nhất từ 3 nguồn
    const computed = computeStaffQuarterKpi(db, staff.id, year, quarter, todayISO);
    const taskScore70 = computed.totals.task_score_70;
    const totalScore = Math.min(100, round2(commonScore + taskScore70));
    const now = nowLocalStr();

    const submittedAt = nextStatus === 'submitted' ? (existing?.submitted_at || now) : (existing?.submitted_at || '');
    const submittedBy = nextStatus === 'submitted' ? (existing?.submitted_by_user_id || user.id) : (existing?.submitted_by_user_id || null);
    const lockedAt = nextStatus === 'locked' ? now : (nextStatus === 'draft' ? '' : (existing?.locked_at || ''));
    const lockedBy = nextStatus === 'locked' ? user.id : (nextStatus === 'draft' ? null : (existing?.locked_by_user_id || null));

    db.prepare(`
      INSERT INTO kpi_evaluations (
        staff_id, department_id, year, quarter,
        c1_1, c1_2, c2_1, c2_2, c2_3, c2_4, c3_1, c3_2, c3_3, c3_4,
        common_score, task_score_70, total_score, pct_quantity, pct_quality, pct_progress,
        exceed_rate_pct, fixed_prior_defects, special_flag,
        strengths, weaknesses, leader_comment, proposed_rating, final_rating,
        status, submitted_at, submitted_by_user_id, locked_at, locked_by_user_id, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(staff_id, year, quarter) DO UPDATE SET
        c1_1=excluded.c1_1, c1_2=excluded.c1_2,
        c2_1=excluded.c2_1, c2_2=excluded.c2_2, c2_3=excluded.c2_3, c2_4=excluded.c2_4,
        c3_1=excluded.c3_1, c3_2=excluded.c3_2, c3_3=excluded.c3_3, c3_4=excluded.c3_4,
        common_score=excluded.common_score, task_score_70=excluded.task_score_70, total_score=excluded.total_score,
        pct_quantity=excluded.pct_quantity, pct_quality=excluded.pct_quality, pct_progress=excluded.pct_progress,
        exceed_rate_pct=excluded.exceed_rate_pct, fixed_prior_defects=excluded.fixed_prior_defects, special_flag=excluded.special_flag,
        strengths=excluded.strengths, weaknesses=excluded.weaknesses, leader_comment=excluded.leader_comment,
        proposed_rating=excluded.proposed_rating, final_rating=excluded.final_rating,
        status=excluded.status, submitted_at=excluded.submitted_at, submitted_by_user_id=excluded.submitted_by_user_id,
        locked_at=excluded.locked_at, locked_by_user_id=excluded.locked_by_user_id, updated_at=excluded.updated_at
    `).run(
      staff.id, staff.department_id, year, quarter,
      c1_1, c1_2, c2_1, c2_2, c2_3, c2_4, c3_1, c3_2, c3_3, c3_4,
      commonScore, taskScore70, totalScore,
      computed.totals.pct_quantity, computed.totals.pct_quality, computed.totals.pct_progress,
      exceedRatePct, fixedPriorDefects, specialFlag,
      strengths, weaknesses, leaderComment, proposedRating, finalRating,
      nextStatus, submittedAt, submittedBy, lockedAt, lockedBy, now
    );

    const updated = computeStaffQuarterKpi(db, staff.id, year, quarter, todayISO);
    return sendJson(res, 200, updated);
  }

  // 5. PUT /api/kpi/staff/:staffId/other-entries (Lưu Nguồn 3: Nhiệm vụ khác, Chứng từ KT & Lỗi CL hệ thống)
  const otherEntriesMatch = pathname.match(/^\/api\/kpi\/staff\/(\d+)\/other-entries$/);
  if (otherEntriesMatch && method === 'PUT') {
    const staff = ensureStaffAccess(otherEntriesMatch[1]);
    if (!staff) return sendJson(res, 404, { error: 'Không tìm thấy công chức.' });
    if (Number(staff.department_id) !== Number(user.department_id)) {
      return sendJson(res, 403, { error: 'Phòng nào đánh giá phòng đó — chỉ đơn vị quản lý công chức mới được cập nhật Nguồn 3 và lỗi chất lượng.' });
    }
    const body = await readJsonBody(req);
    const year = Number(body.year) || new Date().getFullYear();
    const quarter = Number(body.quarter) || 1;
    const todayISO = getTodayISO(body.today);

    const evalRow = db.prepare('SELECT status FROM kpi_evaluations WHERE staff_id = ? AND year = ? AND quarter = ?')
      .get(staff.id, year, quarter);
    if (evalRow && evalRow.status === 'locked' && !isVps) {
      return sendJson(res, 403, { error: 'Kỳ đánh giá đã bị khóa sổ.' });
    }

    const now = nowLocalStr();
    const nonNegInt = (v) => Math.max(0, Math.floor(Number(v) || 0));

    // Lưu Nguồn 3 (kpi_other_entries)
    if (Array.isArray(body.other_entries)) {
      const validMap = new Map(OTHER_ENTRY_TYPES.map((t) => [t.entry_type, t.group_code]));
      const upsertOther = db.prepare(`
        INSERT INTO kpi_other_entries (
          staff_id, department_id, year, quarter, entry_type, group_code,
          total_count, late_1, late_2, late_3, late_4,
          defect_1, defect_2, defect_3, defect_4, note, updated_by_user_id, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(staff_id, year, quarter, entry_type) DO UPDATE SET
          total_count=excluded.total_count,
          late_1=excluded.late_1, late_2=excluded.late_2, late_3=excluded.late_3, late_4=excluded.late_4,
          defect_1=excluded.defect_1, defect_2=excluded.defect_2, defect_3=excluded.defect_3, defect_4=excluded.defect_4,
          note=excluded.note, updated_by_user_id=excluded.updated_by_user_id, updated_at=excluded.updated_at
      `);
      for (const item of body.other_entries) {
        const gCode = validMap.get(item.entry_type);
        if (!gCode) continue;
        upsertOther.run(
          staff.id, staff.department_id, year, quarter, item.entry_type, gCode,
          nonNegInt(item.total_count),
          nonNegInt(item.late_1), nonNegInt(item.late_2), nonNegInt(item.late_3), nonNegInt(item.late_4),
          nonNegInt(item.defect_1), nonNegInt(item.defect_2), nonNegInt(item.defect_3), nonNegInt(item.defect_4),
          String(item.note || ''), user.id, now
        );
      }
    }

    // Lưu điều chỉnh lỗi chất lượng & số lần chậm (1-4 lần) của Nguồn 1 (Nhiệm vụ hệ thống)
    if (Array.isArray(body.system_adjustments)) {
      const upsertAdj = db.prepare(`
        INSERT INTO kpi_system_task_adjustments (
          staff_id, department_id, year, quarter, group_code,
          quality_defect_1, quality_defect_2, quality_defect_3, quality_defect_4,
          late_1, late_2, late_3, late_4, note, updated_by_user_id, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(staff_id, year, quarter, group_code) DO UPDATE SET
          quality_defect_1=excluded.quality_defect_1, quality_defect_2=excluded.quality_defect_2,
          quality_defect_3=excluded.quality_defect_3, quality_defect_4=excluded.quality_defect_4,
          late_1=excluded.late_1, late_2=excluded.late_2, late_3=excluded.late_3, late_4=excluded.late_4,
          note=excluded.note, updated_by_user_id=excluded.updated_by_user_id, updated_at=excluded.updated_at
      `);
      for (const adj of body.system_adjustments) {
        if (!GROUP_FACTORS[adj.group_code]) continue;
        upsertAdj.run(
          staff.id, staff.department_id, year, quarter, adj.group_code,
          nonNegInt(adj.quality_defect_1), nonNegInt(adj.quality_defect_2), nonNegInt(adj.quality_defect_3), nonNegInt(adj.quality_defect_4),
          nonNegInt(adj.late_1), nonNegInt(adj.late_2), nonNegInt(adj.late_3), nonNegInt(adj.late_4),
          String(adj.note || ''), user.id, now
        );
      }
    }

    const updated = computeStaffQuarterKpi(db, staff.id, year, quarter, todayISO);
    return sendJson(res, 200, updated);
  }

  // 6. PUT /api/kpi/assignments/:assignmentId/weight (Chỉnh tay hệ số quy đổi cho công chức trên nhiệm vụ nhiều người)
  const assignWeightMatch = pathname.match(/^\/api\/kpi\/assignments\/(\d+)\/weight$/);
  if (assignWeightMatch && method === 'PUT') {
    const aid = Number(assignWeightMatch[1]);
    const assign = db.prepare(`
      SELECT a.*, s.department_id FROM task_assignments a
      JOIN staff s ON s.id = a.staff_id
      WHERE a.id = ?
    `).get(aid);
    if (!assign) return sendJson(res, 404, { error: 'Không tìm thấy bản ghi phân công.' });
    if (Number(assign.department_id) !== Number(user.department_id)) {
      return sendJson(res, 403, { error: 'Phòng nào đánh giá phòng đó — chỉ đơn vị quản lý công chức mới được chỉnh hệ số quy đổi.' });
    }
    const body = await readJsonBody(req);
    const val = (body.weight_override === '' || body.weight_override === null || body.weight_override === undefined)
      ? null
      : Math.max(0, round2(Number(body.weight_override)));
    db.prepare('UPDATE task_assignments SET weight_override = ?, updated_at = ? WHERE id = ?')
      .run(val, nowLocalStr(), aid);
    return sendJson(res, 200, { ok: true, id: aid, weight_override: val });
  }

  // 7. POST /api/kpi/ioffice/preview (Phân tích file Sổ văn bản đi iOffice, loại trừ trùng VB đã phản hồi)
  if (pathname === '/api/kpi/ioffice/preview' && method === 'POST') {
    const body = await readJsonBody(req);
    const html = String(body.html || '');
    if (!html.trim()) return sendJson(res, 400, { error: 'Thiếu nội dung file Sổ văn bản đi iOffice.' });

    const targetDeptId = resolveScopedDepartmentId(body.department_id) || Number(user.department_id);
    const filterYear = body.year ? Number(body.year) : null;
    const filterQuarter = body.quarter ? Number(body.quarter) : null;

    const parsed = parseIOfficeOutgoingHtml(html);
    const repliedCodes = collectRepliedDocCodes(db);

    // Kiểm tra các văn bản đã import trước đó trong DB
    const existingDocs = db.prepare('SELECT doc_code, doc_date, drafter_name FROM kpi_ioffice_docs WHERE department_id = ?')
      .all(targetDeptId);
    const existingSet = new Set(existingDocs.map((d) => `${normalizeDocCode(d.doc_code)}|${d.doc_date}|${normalizeName(d.drafter_name)}`));

    // Danh sách công chức để khớp theo tên
    const allStaff = db.prepare('SELECT id, full_name, department_id FROM staff WHERE is_active = 1').all();
    const deptStaffMap = new Map();
    const globalStaffMap = new Map();
    for (const s of allStaff) {
      const key = normalizeName(s.full_name);
      globalStaffMap.set(key, s);
      if (Number(s.department_id) === Number(targetDeptId)) {
        deptStaffMap.set(key, s);
      }
    }

    const candidateTasks = loadCandidateTasksForMatching(targetDeptId, filterYear);

    const previewRows = [];
    let excludedRepliedCount = 0;
    let alreadyImportedCount = 0;
    let defectFlaggedCount = 0;
    let unmatchedStaffCount = 0;
    let refDocCount = 0;
    let suggestedMatchCount = 0;

    for (const d of parsed.docs) {
      if (filterYear && d.year !== filterYear) continue;
      if (filterQuarter && d.quarter !== filterQuarter) continue;

      const normCode = normalizeDocCode(d.doc_code);
      const isReplied = normCode && repliedCodes.has(normCode);
      const dupKey = `${normCode}|${d.doc_date}|${normalizeName(d.drafter_name)}`;
      const isAlreadyImported = existingSet.has(dupKey);

      const nameKey = normalizeName(d.drafter_name);
      const matchedStaff = deptStaffMap.get(nameKey) || globalStaffMap.get(nameKey) || null;

      let isExcluded = 0;
      let excludeReason = '';
      if (isReplied) {
        isExcluded = 1;
        excludeReason = 'Trùng văn bản đã phản hồi trên hệ thống nhiệm vụ';
        excludedRepliedCount++;
      } else if (isAlreadyImported) {
        isExcluded = 1;
        excludeReason = 'Đã import trước đó';
        alreadyImportedCount++;
      }

      const rowWithStaff = {
        ...d,
        department_id: matchedStaff ? matchedStaff.department_id : targetDeptId,
        staff_id: matchedStaff ? matchedStaff.id : null,
        matched_staff_name: matchedStaff ? matchedStaff.full_name : '',
        is_replied_duplicate: Boolean(isReplied),
        is_already_imported: Boolean(isAlreadyImported),
        is_excluded: isExcluded,
        exclude_reason: excludeReason
      };

      const suggestedTasks = isExcluded ? [] : findSuggestedTasksForDoc(rowWithStaff, candidateTasks);
      rowWithStaff.suggested_tasks = suggestedTasks;

      if (!isExcluded && d.is_quality_defect) defectFlaggedCount++;
      if (!isExcluded && !matchedStaff) unmatchedStaffCount++;
      if (!isExcluded && d.has_ref_doc) refDocCount++;
      if (!isExcluded && suggestedTasks.length > 0) suggestedMatchCount++;

      previewRows.push(rowWithStaff);
    }

    return sendJson(res, 200, {
      header_dept: parsed.headerDept,
      period_note: parsed.periodNote,
      total_parsed: parsed.docs.length,
      total_in_period: previewRows.length,
      excluded_replied_count: excludedRepliedCount,
      already_imported_count: alreadyImportedCount,
      valid_count: previewRows.filter((r) => !r.is_excluded).length,
      defect_flagged_count: defectFlaggedCount,
      unmatched_staff_count: unmatchedStaffCount,
      ref_doc_count: refDocCount,
      suggested_match_count: suggestedMatchCount,
      rows: previewRows
    });
  }

  // 8. POST /api/kpi/ioffice/commit (Lưu danh sách văn bản đi iOffice sau khi xem trước & chỉnh nhóm)
  if (pathname === '/api/kpi/ioffice/commit' && method === 'POST') {
    const body = await readJsonBody(req);
    const rows = Array.isArray(body.rows) ? body.rows : [];
    const requestedDept = body.department_id ? Number(body.department_id) : Number(user.department_id);
    if (requestedDept !== Number(user.department_id)) {
      return sendJson(res, 403, { error: 'Phòng nào tự import Sổ văn bản đi phòng đó — không thể import thay đơn vị khác.' });
    }
    const targetDeptId = Number(user.department_id);
    const autoCreateStaff = Boolean(body.auto_create_staff);
    const batchId = 'imp_' + crypto.randomBytes(6).toString('hex');
    const now = nowLocalStr();

    const staffCache = new Map();
    for (const s of db.prepare('SELECT id, full_name, department_id FROM staff').all()) {
      staffCache.set(`${s.department_id}|${normalizeName(s.full_name)}`, s.id);
    }

    const insertStaff = db.prepare('INSERT INTO staff (department_id, full_name, position, email) VALUES (?, ?, ?, ?)');
    const upsertDoc = db.prepare(`
      INSERT INTO kpi_ioffice_docs (
        department_id, staff_id, year, quarter, doc_code, doc_date, title, signer,
        drafter_name, dept_name_raw, task_group_code, is_quality_defect, quality_defect_count,
        late_count, is_excluded, exclude_reason, has_ref_doc, ref_doc_codes,
        import_batch_id, created_by_user_id, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(department_id, year, doc_code, doc_date, drafter_name) DO UPDATE SET
        staff_id=excluded.staff_id,
        task_group_code=excluded.task_group_code,
        is_quality_defect=excluded.is_quality_defect,
        quality_defect_count=excluded.quality_defect_count,
        late_count=excluded.late_count,
        is_excluded=excluded.is_excluded,
        exclude_reason=excluded.exclude_reason,
        has_ref_doc=excluded.has_ref_doc,
        ref_doc_codes=excluded.ref_doc_codes,
        updated_at=excluded.updated_at
    `);

    let savedCount = 0;
    let skippedExcludedCount = 0;
    let createdStaffCount = 0;

    for (const r of rows) {
      if (r.is_excluded) {
        skippedExcludedCount++;
        continue;
      }
      const deptId = Number(user.department_id);
      let staffId = r.staff_id ? Number(r.staff_id) : null;
      const drafterName = String(r.drafter_name || '').trim();

      if (!staffId && drafterName && autoCreateStaff) {
        const key = `${deptId}|${normalizeName(drafterName)}`;
        if (staffCache.has(key)) {
          staffId = staffCache.get(key);
        } else {
          const ins = insertStaff.run(deptId, drafterName, 'Công chức', '');
          staffId = Number(ins.lastInsertRowid);
          staffCache.set(key, staffId);
          createdStaffCount++;
        }
      }

      const gCode = GROUP_FACTORS[r.task_group_code] ? r.task_group_code : 'N2';
      const isDefect = r.is_quality_defect ? 1 : 0;
      const defCnt = isDefect ? Math.max(1, Math.min(4, Number(r.quality_defect_count || 1))) : 0;
      const lateCnt = Math.max(0, Math.min(4, Number(r.late_count || 0)));
      const refSig = detectRefDocSignals(r.title, r.doc_code);
      const refCodesStr = (Array.isArray(r.ref_doc_codes) ? r.ref_doc_codes : refSig.ref_doc_codes).join(', ');

      upsertDoc.run(
        deptId, staffId, Number(r.year), Number(r.quarter),
        String(r.doc_code || '').trim(), String(r.doc_date || '').trim(),
        String(r.title || '').trim(), String(r.signer || '').trim(),
        drafterName, String(r.dept_name_raw || '').trim(),
        gCode, isDefect, defCnt, lateCnt,
        0, '', refSig.has_ref_doc, refCodesStr,
        batchId, user.id, now, now
      );
      savedCount++;
    }

    return sendJson(res, 200, {
      ok: true,
      batch_id: batchId,
      saved_count: savedCount,
      skipped_excluded_count: skippedExcludedCount,
      created_staff_count: createdStaffCount
    });
  }

  // 9. GET /api/kpi/ioffice/docs
  if (pathname === '/api/kpi/ioffice/docs' && method === 'GET') {
    const year = Number(searchParams.get('year')) || new Date().getFullYear();
    const quarter = searchParams.get('quarter') ? Number(searchParams.get('quarter')) : null;
    const deptId = resolveScopedDepartmentId(searchParams.get('department_id'));
    const staffId = searchParams.get('staff_id') ? Number(searchParams.get('staff_id')) : null;
    const includeExcluded = searchParams.get('include_excluded') === '1';

    const where = ['d.year = ?'];
    const params = [year];
    if (!includeExcluded) where.push('d.is_excluded = 0');
    if (quarter) { where.push('d.quarter = ?'); params.push(quarter); }
    if (deptId) { where.push('d.department_id = ?'); params.push(deptId); }
    if (staffId) { where.push('d.staff_id = ?'); params.push(staffId); }

    const rawDocs = db.prepare(`
      SELECT d.*, s.full_name AS staff_name, dep.short_name AS department_short_name,
             mt.task_code AS matched_task_code, mt.title AS matched_task_title
      FROM kpi_ioffice_docs d
      LEFT JOIN staff s ON s.id = d.staff_id
      JOIN departments dep ON dep.id = d.department_id
      LEFT JOIN tasks mt ON mt.id = d.matched_task_id
      WHERE ${where.join(' AND ')}
      ORDER BY d.is_excluded ASC, d.doc_date DESC, d.id DESC
    `).all(...params);

    const candidateTasks = loadCandidateTasksForMatching(deptId, year);
    const docs = rawDocs.map((d) => {
      const refSig = detectRefDocSignals(d.title, d.doc_code);
      const enriched = {
        ...d,
        has_ref_doc: d.has_ref_doc || refSig.has_ref_doc,
        ref_doc_codes: refSig.ref_doc_codes,
        ref_reason: refSig.ref_reason
      };
      enriched.suggested_tasks = d.is_excluded ? [] : findSuggestedTasksForDoc(enriched, candidateTasks);
      return enriched;
    });
    return sendJson(res, 200, { docs });
  }

  // 9b. GET /api/kpi/tasks/candidates (Tìm kiếm nhiệm vụ của đơn vị để ghép VB đi — Lớp 1)
  if (pathname === '/api/kpi/tasks/candidates' && method === 'GET') {
    const deptId = resolveScopedDepartmentId(searchParams.get('department_id'));
    const q = String(searchParams.get('q') || '').trim();
    const onlyOpen = searchParams.get('only_open') === '1';
    const where = ['1=1'];
    const params = [];
    if (deptId) { where.push('t.owner_department_id = ?'); params.push(deptId); }
    if (isVps) {
      where.push("(t.source_type != 'phong_noi_bo' OR t.owner_department_id = ?)");
      params.push(Number(user.department_id));
    }
    if (onlyOpen) where.push("t.status != 'hoan_thanh'");
    if (q) {
      where.push('(t.task_code LIKE ? OR t.title LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }
    const tasks = db.prepare(`
      SELECT t.id, t.task_code, t.title, t.status, t.start_date, t.due_date, t.no_deadline,
             COALESCE(tg.code, 'N2') AS group_code, dep.short_name AS department_short_name
      FROM tasks t
      LEFT JOIN task_groups tg ON tg.id = t.task_group_id
      JOIN departments dep ON dep.id = t.owner_department_id
      WHERE ${where.join(' AND ')}
      ORDER BY CASE WHEN t.status != 'hoan_thanh' THEN 0 ELSE 1 END, t.id DESC
      LIMIT 40
    `).all(...params);
    return sendJson(res, 200, { tasks });
  }

  // 9c. POST /api/kpi/ioffice/link-task (Lớp 1: Ghép VB đi vào nhiệm vụ đang có & loại khỏi Nguồn 2)
  if (pathname === '/api/kpi/ioffice/link-task' && method === 'POST') {
    const body = await readJsonBody(req);
    const taskId = Number(body.task_id);
    if (!taskId) return sendJson(res, 400, { error: 'Vui lòng chọn nhiệm vụ cần ghép.' });

    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
    if (!task) return sendJson(res, 404, { error: 'Không tìm thấy nhiệm vụ trong hệ thống.' });
    if (Number(task.owner_department_id) !== Number(user.department_id)) {
      return sendJson(res, 403, { error: 'Phòng nào tự đối chiếu phòng đó — không thể ghép văn bản đi vào nhiệm vụ của đơn vị khác.' });
    }

    let ioDoc = null;
    if (body.ioffice_doc_id) {
      ioDoc = db.prepare('SELECT * FROM kpi_ioffice_docs WHERE id = ?').get(Number(body.ioffice_doc_id));
      if (!ioDoc) return sendJson(res, 404, { error: 'Không tìm thấy văn bản đi đã lưu.' });
      if (Number(ioDoc.department_id) !== Number(user.department_id)) {
        return sendJson(res, 403, { error: 'Bạn không có quyền thao tác dữ liệu đơn vị khác.' });
      }
    }

    const doc = ioDoc || body.doc;
    if (!doc || !doc.doc_code) {
      return sendJson(res, 400, { error: 'Thiếu thông tin văn bản đi để ghép.' });
    }

    const now = nowLocalStr();
    const docDate = String(doc.doc_date || getTodayISO()).trim();
    const markCompleted = body.mark_completed !== false;
    const replyLine = `Đã ban hành VB ${doc.doc_code} ngày ${docDate}: ${doc.title || ''}`.trim();
    const newResultContent = task.result_content
      ? (task.result_content.includes(doc.doc_code) ? task.result_content : `${task.result_content}\n${replyLine}`)
      : replyLine;

    if (markCompleted && task.status !== 'hoan_thanh') {
      const confStatus = (isVps || task.source_type === 'phong_noi_bo') ? 'approved' : task.confirmation_status;
      db.prepare(`
        UPDATE tasks
        SET status = 'hoan_thanh', completion_date = ?, result_content = ?,
            confirmation_status = ?, updated_at = ?
        WHERE id = ?
      `).run(docDate, newResultContent, confStatus, now, task.id);
      db.prepare(`
        UPDATE task_assignments
        SET is_completed = 1, completed_date = CASE WHEN completed_date = '' THEN ? ELSE completed_date END, updated_at = ?
        WHERE task_id = ?
      `).run(docDate, now, task.id);
    } else {
      db.prepare('UPDATE tasks SET result_content = ?, updated_at = ? WHERE id = ?')
        .run(newResultContent, now, task.id);
    }

    db.prepare(`
      INSERT INTO task_results (task_id, submitted_by_user_id, submitted_by_name, result_content, completion_date, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(task.id, user.id, user.display_name, replyLine, docDate, 'Ghép tự động từ Sổ văn bản đi iOffice', now);

    db.prepare(`
      INSERT INTO task_logs (task_id, actor_user_id, actor_name, action_type, detail, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(task.id, user.id, user.display_name, 'link_ioffice_doc', `Ghép văn bản đi ${doc.doc_code} (ngày ${docDate}) vào nhiệm vụ #${task.task_code}.`, now);

    const excludeReason = `Đã ghép vào NV #${task.task_code}`;
    if (ioDoc) {
      db.prepare(`
        UPDATE kpi_ioffice_docs
        SET is_excluded = 1, matched_task_id = ?, exclude_reason = ?, updated_at = ?
        WHERE id = ?
      `).run(task.id, excludeReason, now, ioDoc.id);
    } else {
      const deptId = isVps ? Number(doc.department_id || task.owner_department_id) : Number(user.department_id);
      upsertExcludedIofficeDocFromPayload({
        doc, deptId, staffId: doc.staff_id || null, matchedTaskId: task.id, excludeReason, now
      });
    }

    return sendJson(res, 200, {
      ok: true,
      task_id: task.id,
      task_code: task.task_code,
      exclude_reason: excludeReason
    });
  }

  // 9d. POST /api/kpi/ioffice/convert-to-task (Lớp 2: Chuyển hồi tố VB đi thành nhiệm vụ giao Nguồn 1)
  if (pathname === '/api/kpi/ioffice/convert-to-task' && method === 'POST') {
    const body = await readJsonBody(req);
    let ioDoc = null;
    if (body.ioffice_doc_id) {
      ioDoc = db.prepare('SELECT * FROM kpi_ioffice_docs WHERE id = ?').get(Number(body.ioffice_doc_id));
      if (!ioDoc) return sendJson(res, 404, { error: 'Không tìm thấy văn bản đi đã lưu.' });
      if (Number(ioDoc.department_id) !== Number(user.department_id)) {
        return sendJson(res, 403, { error: 'Bạn không có quyền thao tác dữ liệu đơn vị khác.' });
      }
    }

    const doc = ioDoc || body.doc;
    if (!doc || !doc.doc_code) {
      return sendJson(res, 400, { error: 'Thiếu thông tin văn bản đi.' });
    }

    const requestedDept = Number(body.department_id || doc.department_id || user.department_id);
    if (requestedDept !== Number(user.department_id)) {
      return sendJson(res, 403, { error: 'Phòng nào tự phân công phòng đó — không thể tạo nhiệm vụ và gán chuyên viên cho đơn vị khác.' });
    }
    const deptId = Number(user.department_id);
    const taskCode = String(body.task_code || '').trim();
    const title = String(body.title || doc.title || '').trim();
    if (!taskCode) return sendJson(res, 400, { error: 'Vui lòng nhập Số, ký hiệu văn bản căn cứ / mã nhiệm vụ.' });
    if (!title) return sendJson(res, 400, { error: 'Vui lòng nhập nội dung nhiệm vụ.' });

    const validSources = ['bo_nganh_tw', 'ubnd_tinh', 'so_nganh', 'vps_noi_bo', 'phong_noi_bo'];
    const sourceType = validSources.includes(body.source_type) ? body.source_type : 'so_nganh';
    const groupCode = GROUP_FACTORS[body.task_group_code] ? body.task_group_code : (doc.task_group_code || 'N2');
    const tgRow = db.prepare('SELECT id FROM task_groups WHERE code = ?').get(groupCode);
    const taskGroupId = tgRow ? tgRow.id : null;

    const docDate = String(doc.doc_date || getTodayISO()).trim();
    const startDate = String(body.start_date || docDate).trim();
    const noDeadline = body.no_deadline ? 1 : 0;
    const dueDate = noDeadline ? '' : String(body.due_date || docDate).trim();
    const now = nowLocalStr();

    // Xử lý công chức chủ trì
    let leadStaffId = body.staff_id ? Number(body.staff_id) : (doc.staff_id ? Number(doc.staff_id) : null);
    if (!leadStaffId && doc.drafter_name) {
      const normDrafter = normalizeName(doc.drafter_name);
      const found = db.prepare('SELECT id, full_name FROM staff WHERE department_id = ?').all(deptId)
        .find((s) => normalizeName(s.full_name) === normDrafter);
      if (found) {
        leadStaffId = found.id;
      } else {
        const insSt = db.prepare('INSERT INTO staff (department_id, full_name, position, email) VALUES (?, ?, ?, ?)')
          .run(deptId, String(doc.drafter_name).trim(), 'Công chức', '');
        leadStaffId = Number(insSt.lastInsertRowid);
      }
    }
    if (!leadStaffId) {
      return sendJson(res, 400, { error: 'Vui lòng chọn công chức chủ trì thực hiện nhiệm vụ.' });
    }

    const replyLine = `Đã ban hành VB ${doc.doc_code} ngày ${docDate}: ${doc.title || ''}`.trim();
    const note = String(body.note || '').trim() || `Chuyển hồi tố từ Sổ VB đi iOffice (${doc.doc_code})`;
    const confStatus = (isVps || sourceType === 'phong_noi_bo') ? 'approved' : 'none';

    const insTask = db.prepare(`
      INSERT INTO tasks (
        task_code, title, source_type, task_group_id,
        owner_department_id, created_by_unit_id, created_by_role, created_by_user_id,
        start_date, due_date, no_deadline, status,
        completion_date, result_content, note, confirmation_status, confirmed_at, confirmed_by_user_id,
        created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,'hoan_thanh',?,?,?,?,?,?,?,?)
    `).run(
      taskCode, title, sourceType, taskGroupId,
      deptId, user.department_id, user.role, user.id,
      startDate, dueDate, noDeadline,
      docDate, replyLine, note, confStatus,
      confStatus === 'approved' ? now : '', confStatus === 'approved' ? user.id : null,
      now, now
    );
    const newTaskId = Number(insTask.lastInsertRowid);

    const insAssign = db.prepare(`
      INSERT INTO task_assignments (task_id, staff_id, role, task_detail, due_date, is_completed, completed_date, result_note, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    `);
    insAssign.run(newTaskId, leadStaffId, 'lead', 'Chủ trì thực hiện', dueDate, docDate, replyLine, now, now);

    const coordIds = Array.isArray(body.coordinator_ids) ? body.coordinator_ids.map(Number).filter((id) => id && id !== leadStaffId) : [];
    for (const cid of Array.from(new Set(coordIds))) {
      insAssign.run(newTaskId, cid, 'coordinator', 'Phối hợp thực hiện', dueDate, docDate, '', now, now);
    }

    db.prepare(`
      INSERT INTO task_results (task_id, submitted_by_user_id, submitted_by_name, result_content, completion_date, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(newTaskId, user.id, user.display_name, replyLine, docDate, 'Tạo hồi tố từ Sổ VB đi iOffice', now);

    db.prepare(`
      INSERT INTO task_logs (task_id, actor_user_id, actor_name, action_type, detail, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(newTaskId, user.id, user.display_name, 'convert_from_ioffice', `Tạo hồi tố nhiệm vụ giao #${taskCode} từ VB đi ${doc.doc_code} (ngày HT: ${docDate}).`, now);

    const excludeReason = `Đã chuyển thành NV giao #${taskCode}`;
    if (ioDoc) {
      db.prepare(`
        UPDATE kpi_ioffice_docs
        SET is_excluded = 1, matched_task_id = ?, exclude_reason = ?, updated_at = ?
        WHERE id = ?
      `).run(newTaskId, excludeReason, now, ioDoc.id);
    } else {
      upsertExcludedIofficeDocFromPayload({
        doc, deptId, staffId: leadStaffId, matchedTaskId: newTaskId, excludeReason, now
      });
    }

    const isOnTime = noDeadline || !dueDate || docDate <= dueDate;
    return sendJson(res, 200, {
      ok: true,
      task_id: newTaskId,
      task_code: taskCode,
      is_on_time: isOnTime,
      exclude_reason: excludeReason
    });
  }

  // 10a. POST /api/kpi/ioffice/docs/bulk-delete (Xóa hàng loạt văn bản đi đã import)
  if (pathname === '/api/kpi/ioffice/docs/bulk-delete' && method === 'POST') {
    const body = await readJsonBody(req);
    const rawIds = Array.isArray(body.ids) ? body.ids : [];
    const ids = Array.from(new Set(rawIds.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0)));
    if (!ids.length) {
      return sendJson(res, 400, { error: 'Vui lòng chọn ít nhất một văn bản đi để xóa.' });
    }
    const placeholders = ids.map(() => '?').join(',');
    const rows = db.prepare(`SELECT id, department_id FROM kpi_ioffice_docs WHERE id IN (${placeholders})`).all(...ids);
    if (!rows.length) {
      return sendJson(res, 200, { ok: true, deleted_count: 0 });
    }
    if (rows.some((r) => Number(r.department_id) !== Number(user.department_id))) {
      return sendJson(res, 403, { error: 'Phòng nào quản lý dữ liệu phòng đó — không thể xóa văn bản của đơn vị khác.' });
    }
    const delIds = rows.map((r) => r.id);
    const delRes = db.prepare(`DELETE FROM kpi_ioffice_docs WHERE id IN (${delIds.map(() => '?').join(',')})`).run(...delIds);
    return sendJson(res, 200, { ok: true, deleted_count: Number(delRes.changes || delIds.length) });
  }

  // 10. PUT / DELETE /api/kpi/ioffice/docs/:id
  const iofficeDocMatch = pathname.match(/^\/api\/kpi\/ioffice\/docs\/(\d+)$/);
  if (iofficeDocMatch && method === 'PUT') {
    const id = Number(iofficeDocMatch[1]);
    const doc = db.prepare('SELECT * FROM kpi_ioffice_docs WHERE id = ?').get(id);
    if (!doc) return sendJson(res, 404, { error: 'Không tìm thấy văn bản đi đã import.' });
    if (Number(doc.department_id) !== Number(user.department_id)) {
      return sendJson(res, 403, { error: 'Phòng nào phân loại dữ liệu phòng đó — không thể chỉnh sửa văn bản của đơn vị khác.' });
    }
    const body = await readJsonBody(req);
    const gCode = GROUP_FACTORS[body.task_group_code] ? body.task_group_code : doc.task_group_code;
    const staffId = body.staff_id !== undefined ? (body.staff_id ? Number(body.staff_id) : null) : doc.staff_id;
    const defCnt = body.quality_defect_count !== undefined
      ? Math.max(0, Math.min(4, Number(body.quality_defect_count)))
      : (body.is_quality_defect !== undefined ? (body.is_quality_defect ? 1 : 0) : doc.quality_defect_count);
    const lateCnt = body.late_count !== undefined ? Math.max(0, Math.min(4, Number(body.late_count))) : doc.late_count;

    db.prepare(`
      UPDATE kpi_ioffice_docs
      SET staff_id = ?, task_group_code = ?, is_quality_defect = ?, quality_defect_count = ?, late_count = ?, updated_at = ?
      WHERE id = ?
    `).run(staffId, gCode, defCnt > 0 ? 1 : 0, defCnt, lateCnt, nowLocalStr(), id);
    return sendJson(res, 200, { ok: true });
  }

  if (iofficeDocMatch && method === 'DELETE') {
    const id = Number(iofficeDocMatch[1]);
    const doc = db.prepare('SELECT * FROM kpi_ioffice_docs WHERE id = ?').get(id);
    if (!doc) return sendJson(res, 404, { error: 'Không tìm thấy văn bản đi đã import.' });
    if (Number(doc.department_id) !== Number(user.department_id)) {
      return sendJson(res, 403, { error: 'Phòng nào quản lý dữ liệu phòng đó — không thể xóa văn bản của đơn vị khác.' });
    }
    db.prepare('DELETE FROM kpi_ioffice_docs WHERE id = ?').run(id);
    return sendJson(res, 200, { ok: true });
  }

  // 11. GET /api/kpi/annual
  if (pathname === '/api/kpi/annual' && method === 'GET') {
    const year = Number(searchParams.get('year')) || new Date().getFullYear();
    const deptId = resolveScopedDepartmentId(searchParams.get('department_id'));
    const todayISO = getTodayISO(searchParams.get('today'));

    const where = ['s.is_active = 1'];
    const params = [];
    if (deptId) { where.push('s.department_id = ?'); params.push(deptId); }
    const staffList = db.prepare(`
      SELECT s.id FROM staff s JOIN departments d ON d.id = s.department_id
      WHERE ${where.join(' AND ')}
      ORDER BY d.sort_order ASC, s.full_name ASC
    `).all(...params);

    const rows = staffList.map((st) => computeStaffAnnualKpi(db, st.id, year, todayISO)).filter(Boolean);
    return sendJson(res, 200, { year, total_staff: rows.length, rows });
  }

  // 12. PUT /api/kpi/staff/:staffId/annual (Lưu Mẫu số 02 Năm)
  const staffAnnualMatch = pathname.match(/^\/api\/kpi\/staff\/(\d+)\/annual$/);
  if (staffAnnualMatch && method === 'PUT') {
    const staff = ensureStaffAccess(staffAnnualMatch[1]);
    if (!staff) return sendJson(res, 404, { error: 'Không tìm thấy công chức.' });
    const body = await readJsonBody(req);
    const year = Number(body.year) || new Date().getFullYear();
    const existing = db.prepare('SELECT * FROM kpi_annual_evaluations WHERE staff_id = ? AND year = ?').get(staff.id, year);
    if (existing && existing.status === 'locked' && !isVps) {
      return sendJson(res, 403, { error: 'Phiếu xếp loại năm đã được khóa sổ.' });
    }
    const isOwnDeptStaff = Number(staff.department_id) === Number(user.department_id);
    const finalRating = isVps ? String(body.final_rating ?? existing?.final_rating ?? '') : (existing?.final_rating || '');
    const status = (body.status && ['draft', 'submitted', 'locked'].includes(body.status) && (body.status !== 'locked' || isVps))
      ? body.status
      : (existing?.status || 'draft');

    db.prepare(`
      INSERT INTO kpi_annual_evaluations (
        staff_id, department_id, year, self_rating, final_rating, handling_proposal,
        note_q1, note_q2, note_q3, note_q4, status, updated_by_user_id, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(staff_id, year) DO UPDATE SET
        self_rating=excluded.self_rating, final_rating=excluded.final_rating,
        handling_proposal=excluded.handling_proposal,
        note_q1=excluded.note_q1, note_q2=excluded.note_q2, note_q3=excluded.note_q3, note_q4=excluded.note_q4,
        status=excluded.status, updated_by_user_id=excluded.updated_by_user_id, updated_at=excluded.updated_at
    `).run(
      staff.id, staff.department_id, year,
      isOwnDeptStaff ? String(body.self_rating ?? existing?.self_rating ?? '') : String(existing?.self_rating ?? ''),
      finalRating,
      String(body.handling_proposal ?? existing?.handling_proposal ?? ''),
      isOwnDeptStaff ? String(body.note_q1 ?? existing?.note_q1 ?? '') : String(existing?.note_q1 ?? ''),
      isOwnDeptStaff ? String(body.note_q2 ?? existing?.note_q2 ?? '') : String(existing?.note_q2 ?? ''),
      isOwnDeptStaff ? String(body.note_q3 ?? existing?.note_q3 ?? '') : String(existing?.note_q3 ?? ''),
      isOwnDeptStaff ? String(body.note_q4 ?? existing?.note_q4 ?? '') : String(existing?.note_q4 ?? ''),
      status, user.id, nowLocalStr()
    );
    return sendJson(res, 200, computeStaffAnnualKpi(db, staff.id, year, getTodayISO(body.today)));
  }

  // 13. EXPORT / PRINT: Mẫu số 03 (HTML / Word .doc)
  if (pathname === '/api/kpi/export/mau03' && method === 'GET') {
    const year = Number(searchParams.get('year')) || new Date().getFullYear();
    const quarter = Number(searchParams.get('quarter')) || 1;
    const staffId = searchParams.get('staff_id');
    const deptId = resolveScopedDepartmentId(searchParams.get('department_id'));
    const format = (searchParams.get('format') || 'html').toLowerCase();
    const todayISO = getTodayISO(searchParams.get('today'));

    let list = [];
    if (staffId) {
      const st = ensureStaffAccess(staffId);
      if (!st) return sendJson(res, 404, { error: 'Không tìm thấy công chức.' });
      list = [computeStaffQuarterKpi(db, st.id, year, quarter, todayISO)];
    } else {
      const summary = computeSummaryQuarter(db, { year, quarter, departmentId: deptId, asOfDateISO: todayISO });
      list = summary.rows;
    }

    const forWord = format === 'doc';
    const html = renderMau03Html(list, { forWord });
    const filename = `Mau_so_03_Q${quarter}_${year}.${forWord ? 'doc' : 'html'}`;
    res.writeHead(200, {
      'Content-Type': forWord ? 'application/msword; charset=utf-8' : 'text/html; charset=utf-8',
      ...(forWord ? { 'Content-Disposition': `attachment; filename="${filename}"` } : {}),
      'Cache-Control': 'no-store'
    });
    res.end(forWord ? '\uFEFF' + html : html);
    return true;
  }

  // 14. EXPORT / PRINT: Mẫu số 02 (HTML / Word .doc)
  if (pathname === '/api/kpi/export/mau02' && method === 'GET') {
    const year = Number(searchParams.get('year')) || new Date().getFullYear();
    const staffId = searchParams.get('staff_id');
    const deptId = resolveScopedDepartmentId(searchParams.get('department_id'));
    const format = (searchParams.get('format') || 'html').toLowerCase();
    const todayISO = getTodayISO(searchParams.get('today'));

    let list = [];
    if (staffId) {
      const st = ensureStaffAccess(staffId);
      if (!st) return sendJson(res, 404, { error: 'Không tìm thấy công chức.' });
      list = [computeStaffAnnualKpi(db, st.id, year, todayISO)];
    } else {
      const where = ['s.is_active = 1'];
      const params = [];
      if (deptId) { where.push('s.department_id = ?'); params.push(deptId); }
      const staffList = db.prepare(`
        SELECT s.id FROM staff s JOIN departments d ON d.id = s.department_id
        WHERE ${where.join(' AND ')} ORDER BY d.sort_order ASC, s.full_name ASC
      `).all(...params);
      list = staffList.map((st) => computeStaffAnnualKpi(db, st.id, year, todayISO)).filter(Boolean);
    }

    const forWord = format === 'doc';
    const html = renderMau02Html(list, { forWord });
    const filename = `Mau_so_02_Nam_${year}.${forWord ? 'doc' : 'html'}`;
    res.writeHead(200, {
      'Content-Type': forWord ? 'application/msword; charset=utf-8' : 'text/html; charset=utf-8',
      ...(forWord ? { 'Content-Disposition': `attachment; filename="${filename}"` } : {}),
      'Cache-Control': 'no-store'
    });
    res.end(forWord ? '\uFEFF' + html : html);
    return true;
  }

  // 15. EXPORT EXCEL: Bảng tổng hợp Quý / Năm (.xls)
  if (pathname === '/api/kpi/export/summary-excel' && method === 'GET') {
    const year = Number(searchParams.get('year')) || new Date().getFullYear();
    const quarter = Number(searchParams.get('quarter')) || 1;
    const mode = (searchParams.get('mode') || 'quarter').toLowerCase();
    const deptId = resolveScopedDepartmentId(searchParams.get('department_id'));
    const todayISO = getTodayISO(searchParams.get('today'));
    const deptRow = deptId ? db.prepare('SELECT name FROM departments WHERE id = ?').get(deptId) : null;
    const deptLabel = deptRow ? deptRow.name : 'Toàn Sở Nội vụ tỉnh Sơn La';

    let html = '';
    let filename = '';
    if (mode === 'annual') {
      const where = ['s.is_active = 1'];
      const params = [];
      if (deptId) { where.push('s.department_id = ?'); params.push(deptId); }
      const staffList = db.prepare(`
        SELECT s.id FROM staff s JOIN departments d ON d.id = s.department_id
        WHERE ${where.join(' AND ')} ORDER BY d.sort_order ASC, s.full_name ASC
      `).all(...params);
      const rows = staffList.map((st) => computeStaffAnnualKpi(db, st.id, year, todayISO)).filter(Boolean);
      html = renderAnnualSummaryExcelHtml(rows, year, deptLabel);
      filename = `Tong_hop_xep_loai_Nam_${year}.xls`;
    } else {
      const summary = computeSummaryQuarter(db, { year, quarter, departmentId: deptId, asOfDateISO: todayISO });
      html = renderQuarterSummaryExcelHtml(summary, deptLabel);
      filename = `Tong_hop_danh_gia_Q${quarter}_${year}.xls`;
    }

    res.writeHead(200, {
      'Content-Type': 'application/vnd.ms-excel; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store'
    });
    res.end('\uFEFF' + html);
    return true;
  }

  return false;
}

module.exports = { handleKpiRoutes };
