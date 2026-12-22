'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { createAppServer } = require('../server');
const { addMonthsClamp } = require('../logic');

function reqJson(port, method, urlPath, token, body) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (payload !== null) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      method,
      headers
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, json, text });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function runAllTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snv-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const { server, db } = createAppServer({ dbPath, skipSampleTasks: true });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const results = [];
  async function test(code, name, fn) {
    try {
      await fn();
      results.push({ code, name, pass: true });
      console.log(`[PASS] ${code}: ${name}`);
    } catch (err) {
      results.push({ code, name, pass: false, error: err.message });
      console.error(`[FAIL] ${code}: ${name} -> ${err.message}`);
    }
  }

  try {
    const loginVps = await reqJson(port, 'POST', '/api/auth/login', null, { username: 'vps', password: 'Snv@2026' });
    const loginA = await reqJson(port, 'POST', '/api/auth/login', null, { username: 'tccb', password: 'Snv@2026' });
    const loginB = await reqJson(port, 'POST', '/api/auth/login', null, { username: 'xdcq', password: 'Snv@2026' });

    assert.equal(loginVps.status, 200);
    assert.equal(loginA.status, 200);
    assert.equal(loginB.status, 200);

    const tokVps = loginVps.json.token;
    const tokA = loginA.json.token;
    const tokB = loginB.json.token;
    const deptAId = loginA.json.user.department_id;
    const deptBId = loginB.json.user.department_id;

    const metaA = await reqJson(port, 'GET', '/api/meta', tokA);
    const staffA1 = metaA.json.staff[0].id;
    const staffA2 = metaA.json.staff[1].id;

    let vpsTaskForA = null;
    let internalTaskA = null;
    let recurringTasks = [];

    await test('TC01', 'VPS tạo nhiệm vụ giao phòng A -> Phòng A nhìn thấy', async () => {
      const created = await reqJson(port, 'POST', '/api/tasks', tokVps, {
        task_code: '100/UBND-NC',
        title: 'Nhiệm vụ UBND tỉnh do VPS giao phòng A',
        source_type: 'ubnd_tinh',
        owner_department_id: deptAId,
        start_date: '2026-12-01',
        due_date: '2026-12-25',
        no_deadline: false
      });
      assert.equal(created.status, 201);
      vpsTaskForA = created.json.task;

      const listA = await reqJson(port, 'GET', '/api/tasks?progress=all', tokA);
      assert.equal(listA.status, 200);
      assert.ok(listA.json.tasks.some((t) => t.id === vpsTaskForA.id));
    });

    await test('TC02', 'Phòng A tạo nhiệm vụ nội bộ -> VPS không nhìn thấy (API & list)', async () => {
      const created = await reqJson(port, 'POST', '/api/tasks', tokA, {
        task_code: 'NB-A-01',
        title: 'Nhiệm vụ nội bộ riêng của phòng A',
        source_type: 'phong_noi_bo',
        start_date: '2026-12-01',
        due_date: '2026-12-28',
        no_deadline: false
      });
      assert.equal(created.status, 201);
      internalTaskA = created.json.task;

      const listVps = await reqJson(port, 'GET', '/api/tasks?progress=all', tokVps);
      assert.equal(listVps.json.tasks.some((t) => t.id === internalTaskA.id), false);

      const directGet = await reqJson(port, 'GET', `/api/tasks/${internalTaskA.id}`, tokVps);
      assert.equal(directGet.status, 403);
    });

    await test('TC03', 'Phòng A sửa/xóa nhiệm vụ VPS giao -> Không được phép (403)', async () => {
      const editRes = await reqJson(port, 'PUT', `/api/tasks/${vpsTaskForA.id}`, tokA, {
        title: 'Phòng A cố tình sửa nội dung gốc'
      });
      assert.equal(editRes.status, 403);

      const delRes = await reqJson(port, 'DELETE', `/api/tasks/${vpsTaskForA.id}`, tokA);
      assert.equal(delRes.status, 403);
    });

    await test('TC04', 'Phòng A gửi kết quả -> Chuyển chờ VPS xác nhận, không nhảy quá hạn', async () => {
      const res = await reqJson(port, 'POST', `/api/tasks/${vpsTaskForA.id}/result`, tokA, {
        result_content: 'Đã ban hành văn bản báo cáo UBND tỉnh',
        completion_date: '2026-12-20',
        note: 'Đề nghị VPS xác nhận'
      });
      assert.equal(res.status, 200);
      assert.equal(res.json.task.computed_status, 'cho_xac_nhan');
      assert.equal(res.json.task.confirmation_status, 'pending');

      const checkLater = await reqJson(port, 'GET', `/api/tasks/${vpsTaskForA.id}?today=2026-12-30`, tokVps);
      assert.equal(checkLater.json.task.computed_status, 'cho_xac_nhan');
      assert.equal(checkLater.json.task.waiting_confirm_days, 10);

      const vpsList = await reqJson(port, 'GET', '/api/tasks?progress=all', tokVps);
      assert.equal(vpsList.json.kpi.completed, 0);
    });

    await test('TC06', 'VPS yêu cầu bổ sung -> Phòng A tiếp tục cập nhật lại kết quả', async () => {
      const rev = await reqJson(port, 'POST', `/api/tasks/${vpsTaskForA.id}/confirm`, tokVps, {
        action: 'revision_requested',
        note: 'Bổ sung số hiệu văn bản ban hành'
      });
      assert.equal(rev.status, 200);
      assert.equal(rev.json.task.confirmation_status, 'revision_requested');
      assert.notEqual(rev.json.task.computed_status, 'hoan_thanh');

      const resubmit = await reqJson(port, 'POST', `/api/tasks/${vpsTaskForA.id}/result`, tokA, {
        result_content: 'Đã bổ sung số hiệu 450/BC-SNV ngày 21/12/2026',
        completion_date: '2026-12-21',
        note: 'Gửi lại lần 2'
      });
      assert.equal(resubmit.status, 200);
      assert.equal(resubmit.json.task.computed_status, 'cho_xac_nhan');
    });

    await test('TC05', 'VPS xác nhận kết quả -> Nhiệm vụ hoàn thành đúng hạn', async () => {
      const app = await reqJson(port, 'POST', `/api/tasks/${vpsTaskForA.id}/confirm`, tokVps, {
        action: 'approved',
        note: 'Đạt yêu cầu'
      });
      assert.equal(app.status, 200);
      assert.equal(app.json.task.computed_status, 'hoan_thanh');
      assert.equal(app.json.task.confirmation_status, 'approved');
      assert.equal(app.json.task.completion_timeliness, 'dung_han');
      assert.ok(app.json.task.confirmed_at);
    });

    await test('TC07', 'Phòng A tự hoàn thành nhiệm vụ nội bộ -> Hoàn thành ngay không cần VPS', async () => {
      const res = await reqJson(port, 'POST', `/api/tasks/${internalTaskA.id}/result`, tokA, {
        result_content: 'Đã hoàn thành rà soát nội bộ',
        completion_date: '2026-12-22'
      });
      assert.equal(res.status, 200);
      assert.equal(res.json.task.computed_status, 'hoan_thanh');
      assert.equal(res.json.task.confirmation_status, 'none');
    });

    await test('TC08', 'Nhiệm vụ không thời hạn -> Không báo quá hạn', async () => {
      const created = await reqJson(port, 'POST', '/api/tasks', tokVps, {
        task_code: 'TX-01',
        title: 'Nhiệm vụ thường xuyên không thời hạn',
        source_type: 'so_nganh',
        owner_department_id: deptAId,
        start_date: '2026-01-01',
        no_deadline: true
      });
      const check = await reqJson(port, 'GET', `/api/tasks/${created.json.task.id}?today=2027-12-31`, tokA);
      assert.notEqual(check.json.task.computed_status, 'qua_han');
      assert.equal(check.json.task.progress_label, 'Không thời hạn');
    });

    await test('TC09', 'Nhiệm vụ quá hạn -> Tự động tính ngày quá hạn theo ngày lịch', async () => {
      const created = await reqJson(port, 'POST', '/api/tasks', tokVps, {
        task_code: 'QH-01',
        title: 'Nhiệm vụ kiểm thử quá hạn',
        source_type: 'ubnd_tinh',
        owner_department_id: deptAId,
        start_date: '2026-12-01',
        due_date: '2026-12-10',
        no_deadline: false
      });
      const check = await reqJson(port, 'GET', `/api/tasks/${created.json.task.id}?today=2026-12-15`, tokA);
      assert.equal(check.json.task.computed_status, 'qua_han');
      assert.equal(check.json.task.days_overdue, 5);
    });

    await test('TC10', 'Một nhiệm vụ có người phối hợp -> Không tạo trùng nhiệm vụ chính', async () => {
      const beforeCount = (await reqJson(port, 'GET', '/api/tasks?progress=all', tokA)).json.tasks.length;
      const assignRes = await reqJson(port, 'PUT', `/api/tasks/${vpsTaskForA.id}/assignments`, tokA, {
        lead_staff_id: staffA1,
        lead_detail: 'Chủ trì chính',
        coordinators: [
          { staff_id: staffA2, task_detail: 'Phối hợp đối chiếu số liệu', due_date: '2026-12-20', is_completed: true }
        ]
      });
      assert.equal(assignRes.status, 200);
      assert.equal(assignRes.json.task.lead.staff_id, staffA1);
      assert.equal(assignRes.json.task.coordinators.length, 1);

      const afterCount = (await reqJson(port, 'GET', '/api/tasks?progress=all', tokA)).json.tasks.length;
      assert.equal(afterCount, beforeCount);

      const summary = await reqJson(port, 'GET', '/api/reports/summary', tokA);
      const s1 = summary.json.by_staff.find((s) => s.staff_id === staffA1);
      const s2 = summary.json.by_staff.find((s) => s.staff_id === staffA2);
      assert.equal(s1.lead_total, 1);
      assert.equal(s1.coord_total, 0);
      assert.equal(s2.lead_total, 0);
      assert.equal(s2.coord_total, 1);
      assert.equal(s2.coord_completed, 1);
    });

    await test('TC11', 'Nhiệm vụ lặp lại theo quý -> Sinh đúng 4 kỳ & xử lý chuẩn ngày cuối tháng', async () => {
      assert.equal(addMonthsClamp('2027-01-31', 1), '2027-02-28');
      assert.equal(addMonthsClamp('2028-01-31', 1), '2028-02-29');

      const recRes = await reqJson(port, 'POST', '/api/tasks', tokVps, {
        task_code: 'BC-QUY-2027',
        title: 'Báo cáo định kỳ theo quý năm 2027',
        source_type: 'so_nganh',
        owner_department_id: deptAId,
        start_date: '2027-01-15',
        due_date: '2027-03-15',
        no_deadline: false,
        recurrence: {
          enabled: true,
          frequency: 'quarterly',
          first_due_date: '2027-03-15',
          max_occurrences: 4
        }
      });
      assert.equal(recRes.status, 201);
      recurringTasks = recRes.json.created_tasks;
      assert.equal(recurringTasks.length, 4);
      assert.deepEqual(
        recurringTasks.map((t) => t.due_date),
        ['2027-03-15', '2027-06-15', '2027-09-15', '2027-12-15']
      );
    });

    await test('TC12', 'Sửa nhiệm vụ định kỳ (áp dụng kỳ tương lai) -> Không thay đổi kỳ cũ đã hoàn thành', async () => {
      await reqJson(port, 'POST', `/api/tasks/${recurringTasks[0].id}/result`, tokA, {
        result_content: 'Kết quả kỳ 1 đã chốt',
        completion_date: '2027-03-10'
      });
      await reqJson(port, 'POST', `/api/tasks/${recurringTasks[0].id}/confirm`, tokVps, {
        action: 'approved',
        note: 'OK kỳ 1'
      });

      const upd = await reqJson(port, 'PUT', `/api/tasks/${recurringTasks[1].id}`, tokVps, {
        title: 'Báo cáo định kỳ theo quý năm 2027 (Cập nhật mẫu mới)',
        update_scope: 'future'
      });
      assert.equal(upd.status, 200);
      assert.equal(upd.json.updated_future_count, 2);

      const k1 = await reqJson(port, 'GET', `/api/tasks/${recurringTasks[0].id}`, tokVps);
      const k3 = await reqJson(port, 'GET', `/api/tasks/${recurringTasks[2].id}`, tokVps);
      assert.equal(k1.json.task.title, 'Báo cáo định kỳ theo quý năm 2027');
      assert.equal(k1.json.task.result_content, 'Kết quả kỳ 1 đã chốt');
      assert.equal(k3.json.task.title, 'Báo cáo định kỳ theo quý năm 2027 (Cập nhật mẫu mới)');
    });

    await test('TC13', 'Phòng A truy cập dữ liệu phòng B -> Bị từ chối ở API (403)', async () => {
      const taskB = await reqJson(port, 'POST', '/api/tasks', tokB, {
        task_code: 'NB-B-01',
        title: 'Nhiệm vụ nội bộ phòng B',
        source_type: 'phong_noi_bo',
        start_date: '2026-12-01',
        due_date: '2026-12-25',
        no_deadline: false
      });
      assert.equal(taskB.status, 201);

      const directA = await reqJson(port, 'GET', `/api/tasks/${taskB.json.task.id}`, tokA);
      assert.equal(directA.status, 403);

      const queryCross = await reqJson(port, 'GET', `/api/tasks?department_id=${deptBId}`, tokA);
      assert.equal(queryCross.status, 403);
    });

    await test('TC14', 'VPS ẩn nhiệm vụ nội bộ VPS -> Chỉ ẩn hiển thị, không xóa dữ liệu', async () => {
      const vpsInt = await reqJson(port, 'POST', '/api/tasks', tokVps, {
        task_code: 'NB-VPS-TEST',
        title: 'Nhiệm vụ nội bộ VPS kiểm thử ẩn/hiện',
        source_type: 'vps_noi_bo',
        start_date: '2026-12-01',
        no_deadline: true
      });
      assert.equal(vpsInt.status, 201);

      const hiddenList = await reqJson(port, 'GET', '/api/tasks?progress=all&include_vps_internal=false', tokVps);
      assert.equal(hiddenList.json.tasks.some((t) => t.id === vpsInt.json.task.id), false);

      const shownList = await reqJson(port, 'GET', '/api/tasks?progress=all&include_vps_internal=true', tokVps);
      assert.equal(shownList.json.tasks.some((t) => t.id === vpsInt.json.task.id), true);
    });

    await test('TC15', 'Xuất Excel -> Số lượng và nội dung trùng khớp với bộ lọc hiện tại', async () => {
      const query = 'progress=all&source_type=ubnd_tinh';
      const listRes = await reqJson(port, 'GET', `/api/tasks?${query}`, tokVps);
      const excelRes = await reqJson(port, 'GET', `/api/tasks/export/excel?${query}`, tokVps);
      assert.equal(excelRes.status, 200);
      assert.equal(Number(excelRes.headers['x-export-count']), listRes.json.tasks.length);
      for (const t of listRes.json.tasks) {
        assert.ok(excelRes.text.includes(t.task_code));
      }
    });

    await test('TC16', 'VPS tạo nhiệm vụ nội bộ VPS -> Phân công trực tiếp công chức chủ trì & phối hợp ngay khi tạo', async () => {
      const metaVps = await reqJson(port, 'GET', '/api/meta', tokVps);
      const vpsStaff = metaVps.json.staff.filter((s) => Number(s.department_id) === Number(loginVps.json.user.department_id));
      assert.ok(vpsStaff.length >= 2);
      const res = await reqJson(port, 'POST', '/api/tasks', tokVps, {
        task_code: 'NB-VPS-INLINE',
        title: 'Nhiệm vụ VPS có phân công trực tiếp khi tạo',
        source_type: 'vps_noi_bo',
        start_date: '2026-12-01',
        due_date: '2026-12-25',
        lead_staff_id: vpsStaff[0].id,
        coordinators: [{ staff_id: vpsStaff[1].id, task_detail: 'Phối hợp kiểm tra' }]
      });
      assert.equal(res.status, 201);
      assert.equal(res.json.task.lead.staff_id, vpsStaff[0].id);
      assert.equal(res.json.task.coordinators.length, 1);
      assert.equal(res.json.task.coordinators[0].staff_id, vpsStaff[1].id);
    });

    await test('TC17', 'VPS giao nhiệm vụ có phòng phối hợp (kể cả chọn tất cả) -> Phòng phối hợp xem được nhưng không được sửa/gửi KQ', async () => {
      const metaVps = await reqJson(port, 'GET', '/api/meta', tokVps);
      const allOtherDeptIds = metaVps.json.departments.filter((d) => d.id !== deptAId).map((d) => d.id);
      const res = await reqJson(port, 'POST', '/api/tasks', tokVps, {
        task_code: 'PH-ALL-01',
        title: 'Nhiệm vụ toàn Sở phối hợp',
        source_type: 'ubnd_tinh',
        owner_department_id: deptAId,
        coordinating_department_ids: allOtherDeptIds,
        start_date: '2026-12-01',
        due_date: '2026-12-29'
      });
      assert.equal(res.status, 201);
      assert.equal(res.json.task.coordinating_departments.length, allOtherDeptIds.length);

      const viewB = await reqJson(port, 'GET', `/api/tasks/${res.json.task.id}`, tokB);
      assert.equal(viewB.status, 200);
      const editB = await reqJson(port, 'PUT', `/api/tasks/${res.json.task.id}`, tokB, { title: 'B sửa' });
      assert.equal(editB.status, 403);
      const resultB = await reqJson(port, 'POST', `/api/tasks/${res.json.task.id}/result`, tokB, { result_content: 'B nộp' });
      assert.equal(resultB.status, 403);
    });

    await test('TC18', 'Phòng chuyên môn tự tạo nhiệm vụ với đủ các nguồn giao + phân công trực tiếp -> VPS vẫn không thấy & phòng tự hoàn thành', async () => {
      const res = await reqJson(port, 'POST', '/api/tasks', tokA, {
        task_code: 'PHONG-UBND-01',
        title: 'Phòng tự nhập nhiệm vụ nguồn UBND tỉnh',
        source_type: 'ubnd_tinh',
        start_date: '2026-12-01',
        due_date: '2026-12-28',
        lead_staff_id: staffA1,
        coordinators: [{ staff_id: staffA2, task_detail: 'Phối hợp chuyên môn' }]
      });
      assert.equal(res.status, 201);
      assert.equal(res.json.task.source_type, 'ubnd_tinh');
      assert.equal(res.json.task.created_by_role, 'DEPARTMENT');
      assert.equal(res.json.task.lead.staff_id, staffA1);
      assert.equal(res.json.task.coordinators.length, 1);

      const vpsCheck = await reqJson(port, 'GET', `/api/tasks/${res.json.task.id}`, tokVps);
      assert.equal(vpsCheck.status, 403);

      const doneA = await reqJson(port, 'POST', `/api/tasks/${res.json.task.id}/result`, tokA, {
        result_content: 'Phòng tự hoàn thành',
        completion_date: '2026-12-20'
      });
      assert.equal(doneA.status, 200);
      assert.equal(doneA.json.task.computed_status, 'hoan_thanh');
    });

    await test('TC19', 'Danh mục nhóm nhiệm vụ PL1 (N1..N5, 100..500 điểm) & Danh bạ công chức thực tế', async () => {
      const metaVps = await reqJson(port, 'GET', '/api/meta', tokVps);
      const codes = metaVps.json.task_groups.map((g) => g.code);
      assert.deepEqual(codes, ['N1', 'N2', 'N3', 'N4', 'N5']);
      assert.deepEqual(metaVps.json.task_groups.map((g) => g.max_points), [100, 200, 300, 400, 500]);
      assert.ok(metaVps.json.staff.length >= 49);
      assert.ok(metaVps.json.staff.some((s) => s.full_name === 'Lường Thúy An' && s.email === 'anlt.snv@sonla.gov.vn'));
      assert.ok(metaVps.json.staff.some((s) => s.full_name === 'Nguyễn Tú Anh' && s.email === 'anhnt.snv@sonla.gov.vn'));
    });

    await test('TC20', 'Danh mục công chức: Thêm, sửa, tạm dừng (chuyển công tác), chặn xóa khi có NV trong năm & cho xóa khi chưa có NV', async () => {
      const addRes = await reqJson(port, 'POST', '/api/admin/staff', tokVps, {
        department_id: deptAId,
        full_name: 'Nguyễn Văn Kiểm Thử',
        position: 'Chuyên viên',
        email: 'kiemthu.snv@sonla.gov.vn'
      });
      assert.equal(addRes.status, 201);
      const newStaffId = addRes.json.id;

      const editRes = await reqJson(port, 'PUT', `/api/admin/staff/${newStaffId}`, tokVps, {
        department_id: deptAId,
        full_name: 'Nguyễn Văn Kiểm Thử (Đã sửa)',
        position: 'Chuyên viên chính',
        email: 'kiemthu2.snv@sonla.gov.vn'
      });
      assert.equal(editRes.status, 200);

      const pauseRes = await reqJson(port, 'PUT', `/api/admin/staff/${newStaffId}`, tokVps, { is_active: false });
      assert.equal(pauseRes.status, 200);
      const metaAfterPause = await reqJson(port, 'GET', '/api/meta', tokA);
      assert.equal(metaAfterPause.json.staff.some((s) => s.id === newStaffId), false);
      const adminList = await reqJson(port, 'GET', '/api/admin/staff', tokVps);
      assert.ok(adminList.json.staff.some((s) => s.id === newStaffId && s.is_active === 0));

      const delOk = await reqJson(port, 'DELETE', `/api/admin/staff/${newStaffId}`, tokVps);
      assert.equal(delOk.status, 200);

      const delBlocked = await reqJson(port, 'DELETE', `/api/admin/staff/${staffA1}?year=2026`, tokVps);
      assert.equal(delBlocked.status, 409);
    });

    await test('TC21', 'Danh mục phòng/đơn vị: Thêm, sửa, tạm dừng (cơ cấu tổ chức), chặn xóa khi có NV/công chức & cho xóa khi trống', async () => {
      const addRes = await reqJson(port, 'POST', '/api/admin/departments', tokVps, {
        code: 'P_TEST',
        name: 'Phòng Thử Nghiệm',
        short_name: 'P.TN'
      });
      assert.equal(addRes.status, 201);
      const newDeptId = addRes.json.id;

      const editRes = await reqJson(port, 'PUT', `/api/admin/departments/${newDeptId}`, tokVps, {
        code: 'P_TEST2',
        name: 'Phòng Thử Nghiệm (Sửa)',
        short_name: 'P.TN2'
      });
      assert.equal(editRes.status, 200);

      const pauseRes = await reqJson(port, 'PUT', `/api/admin/departments/${newDeptId}`, tokVps, { is_active: false });
      assert.equal(pauseRes.status, 200);
      const metaAfterPause = await reqJson(port, 'GET', '/api/meta', tokVps);
      assert.equal(metaAfterPause.json.departments.some((d) => d.id === newDeptId), false);
      const adminDepts = await reqJson(port, 'GET', '/api/admin/departments', tokVps);
      assert.ok(adminDepts.json.departments.some((d) => d.id === newDeptId && d.is_active === 0));

      const delOk = await reqJson(port, 'DELETE', `/api/admin/departments/${newDeptId}`, tokVps);
      assert.equal(delOk.status, 200);

      const delBlocked = await reqJson(port, 'DELETE', `/api/admin/departments/${deptAId}?year=2026`, tokVps);
      assert.equal(delBlocked.status, 409);

      const pauseVpsBlocked = await reqJson(port, 'PUT', `/api/admin/departments/${loginVps.json.user.department_id}`, tokVps, { is_active: false });
      assert.equal(pauseVpsBlocked.status, 400);
    });

    await test('TC22', 'Lọc Năm theo dõi (period_type=all) & VPS xem xét, trả về nhiệm vụ đã xác nhận hoàn thành', async () => {
      // 1. Tạo nhiệm vụ thuộc năm 2027 để kiểm tra bộ lọc năm trên header (period_type=all&year=2027 vs year=2026)
      const t2027 = await reqJson(port, 'POST', '/api/tasks', tokVps, {
        task_code: 'NV-2027-01',
        title: 'Nhiệm vụ kế hoạch năm 2027',
        source_type: 'ubnd_tinh',
        owner_department_id: deptAId,
        start_date: '2027-01-05',
        due_date: '2027-02-15'
      });
      assert.equal(t2027.status, 201);
      const id2027 = t2027.json.task.id;

      const list2027 = await reqJson(port, 'GET', '/api/tasks?progress=all&period_type=all&year=2027', tokVps);
      assert.ok(list2027.json.tasks.some((t) => t.id === id2027));
      const list2026 = await reqJson(port, 'GET', '/api/tasks?progress=all&period_type=all&year=2026', tokVps);
      assert.equal(list2026.json.tasks.some((t) => t.id === id2027), false);

      // 2. Phòng gửi KQ -> VPS xác nhận hoàn thành -> VPS xem xét lại và trả về
      const subRes = await reqJson(port, 'POST', `/api/tasks/${id2027}/result`, tokA, {
        result_content: 'Đã dự thảo kế hoạch 2027',
        completion_date: '2027-02-10'
      });
      assert.equal(subRes.status, 200);
      assert.equal(subRes.json.task.confirmation_status, 'pending');

      const appRes = await reqJson(port, 'POST', `/api/tasks/${id2027}/confirm`, tokVps, {
        action: 'approved',
        note: 'Đạt yêu cầu bước đầu'
      });
      assert.equal(appRes.status, 200);
      assert.equal(appRes.json.task.confirmation_status, 'approved');
      assert.equal(appRes.json.task.computed_status, 'hoan_thanh');

      const retRes = await reqJson(port, 'POST', `/api/tasks/${id2027}/confirm`, tokVps, {
        action: 'revision_requested',
        note: 'Cần cập nhật lại phụ lục số liệu theo văn bản mới'
      });
      assert.equal(retRes.status, 200);
      assert.equal(retRes.json.task.confirmation_status, 'revision_requested');
      assert.equal(retRes.json.task.status, 'dang_thuc_hien');
      assert.equal(retRes.json.task.confirmed_at, null);

      // 3. Phòng cập nhật gửi lại -> chuyển về pending
      const resubRes = await reqJson(port, 'POST', `/api/tasks/${id2027}/result`, tokA, {
        result_content: 'Đã cập nhật phụ lục số liệu mới',
        completion_date: '2027-02-12'
      });
      assert.equal(resubRes.status, 200);
      assert.equal(resubRes.json.task.confirmation_status, 'pending');
    });

    await test('TC23', 'Nhân bản nhiệm vụ: Hỗ trợ ngày giao/hạn mới & kích hoạt lặp lại định kỳ nhiều kỳ', async () => {
      const base = await reqJson(port, 'POST', '/api/tasks', tokA, {
        task_code: 'NB-GOC-01',
        title: 'Báo cáo định kỳ nhân bản',
        source_type: 'phong_noi_bo',
        start_date: '2026-01-10',
        due_date: '2026-01-31',
        lead_staff_id: staffA1,
        coordinators: [{ staff_id: staffA2 }]
      });
      assert.equal(base.status, 201);
      const baseId = base.json.created_tasks[0].id;

      // Nhân bản đơn lẻ với hạn mới rõ ràng
      const singleClone = await reqJson(port, 'POST', `/api/tasks/${baseId}/clone`, tokA, {
        task_code: 'NB-DON-01',
        start_date: '2026-02-01',
        due_date: '2026-02-28',
        shift_months: 1
      });
      assert.equal(singleClone.status, 201);
      assert.equal(singleClone.json.task.due_date, '2026-02-28');
      assert.equal(singleClone.json.task.lead.staff_id, staffA1);
      assert.equal(singleClone.json.task.coordinators.length, 1);

      // Nhân bản kèm kích hoạt lặp lại định kỳ theo quý (3 kỳ)
      const recClone = await reqJson(port, 'POST', `/api/tasks/${baseId}/clone`, tokA, {
        task_code: 'NB-LAP-01',
        start_date: '2026-03-01',
        due_date: '2026-03-31',
        recurrence: {
          enabled: true,
          frequency: 'quarterly',
          first_due_date: '2026-03-31',
          max_occurrences: 3
        }
      });
      assert.equal(recClone.status, 201);
      assert.equal(recClone.json.created_tasks.length, 3);
      assert.deepEqual(
        recClone.json.created_tasks.map((t) => t.due_date),
        ['2026-03-31', '2026-06-30', '2026-09-30']
      );
    });

    await test('TC24', 'Bóc tách VNPT-iOffice 4.0 + Bút phê lãnh đạo (Đơn vị chủ trì, phối hợp, hạn & chuyên viên tham mưu)', async () => {
      const vm = require('vm');
      const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const parserChunk = appSrc.slice(appSrc.indexOf('function parseVNDateToISO'), appSrc.indexOf('function applyParsedIOffice'));
      const depts = db.prepare('SELECT * FROM departments WHERE is_active = 1').all();
      const staffAll = db.prepare('SELECT * FROM staff WHERE is_active = 1').all();

      const sample = [
        'THÔNG TIN VĂN BẢN ĐẾN',
        'Trích yếu: V/v xin ý kiến vào hồ sơ dự thảo Nghị quyết của HĐND tỉnh quy định mức khoán kinh phí hoạt động đối với thôn, bản, tiểu khu, tổ dân phố trên địa bàn tỉnh Sơn La',
        '- Số đến: 57241',
        'Ngày đến: 16/12/2026',
        '- Số ký hiệu: 6733/STC-QLNS',
        'Ngày ban hành: 16/12/2026',
        'Cơ quan ban hành: Sở Tài Chính Tỉnh Sơn La',
        '- Lãnh đạo phê duyệt: Lường Thúy An',
        'Ngày duyệt: 20/12/2026',
        'Hạn xử lý:   ',
        'Bút phê lãnh đạo',
        'Nguyễn Thị Thu Hà - Văn Phòng Sở (17/12/2026 07:51:38)',
        'Chuyển: Văn Phòng Sở(Lường Thúy An )',
        'Lường Thúy An - Văn Phòng Sở (20/12/2026 11:48:54)',
        'Chuyển: Phòng Kế hoạch - Tài chính(Phạm Thị Vân Anh ) , Phòng Kế hoạch - Tài chính(Tòng Huy Hoàng ) , Phòng Xây dựng chính quyền(Nguyễn Đình Lợi )',
        'Nội dung: Phòng KHTC phối hợp XDCQ tham mưu trước 26/12/2026',
        'Cầm Thị Diện - Phòng Kế hoạch - Tài chính (21/12/2026 07:40:31)',
        'Chuyển: Phòng Kế hoạch - Tài chính(Tòng Huy Hoàng )',
        'Nội dung: Hoàng tm',
        'Vũ Ngọc Trung - Phòng Xây dựng chính quyền (21/12/2026 08:21:09)',
        'Chuyển: Phòng Xây dựng chính quyền(Nguyễn Thành Đại ) , Phòng Xây dựng chính quyền(Nguyễn Đình Lợi ) , Phòng Xây dựng chính quyền(Nguyễn Thị Then )',
        'Nội dung: Đ/c Lợi tham mưu',
        'Phiên bản 4.0.70'
      ].join('\n');

      const runParse = (role, deptCode) => {
        const d = depts.find((x) => x.code === deptCode);
        const ctx = { state: { user: { role, department_id: d.id }, departments: depts, staff: staffAll, today: '2026-12-22' } };
        vm.createContext(ctx);
        vm.runInContext(parserChunk, ctx);
        return ctx.parseIOfficeRawText(sample);
      };

      const resVps = runParse('VPS', 'VPS');
      assert.equal(resVps.code, '6733/STC-QLNS');
      assert.equal(resVps.source, 'so_nganh');
      assert.equal(resVps.dueDate, '2026-12-26');
      assert.equal(resVps.ownerDept.code, 'KHTC');
      assert.equal(resVps.coordDepts.map((d) => d.code).join(','), 'XDCQ');

      const resKhtc = runParse('DEPARTMENT', 'KHTC');
      assert.equal(resKhtc.leadStaff.full_name, 'Tòng Huy Hoàng');

      const resXdcq = runParse('DEPARTMENT', 'XDCQ');
      assert.equal(resXdcq.leadStaff.full_name, 'Nguyễn Đình Lợi');
    });

    const passed = results.filter((r) => r.pass).length;
    console.log(`\n=== KET QUA KIEM THU: ${passed}/${results.length} PASS ===`);
    if (passed !== results.length) process.exitCode = 1;
  } finally {
    server.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runAllTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
