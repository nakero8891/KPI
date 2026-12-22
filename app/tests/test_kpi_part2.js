'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createAppServer } = require('../server');
const { detectQualityDefect, suggestTaskGroup } = require('../kpi_engine');

function requestJson(port, method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      method,
      headers: {
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      }
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, body: parsed, raw: data });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snv-kpi-p2-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const { server, db } = createAppServer({ dbPath, skipSampleTasks: true });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  let passed = 0;
  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  [PASS] ${name}`);
    } catch (err) {
      console.error(`  [FAIL] ${name}:`, err.message);
      throw err;
    }
  }

  try {
    // Login VPS, KHTC, TCCB
    const vpsLogin = await requestJson(port, 'POST', '/api/auth/login', { username: 'vps', password: 'Snv@2026' });
    const khtcLogin = await requestJson(port, 'POST', '/api/auth/login', { username: 'khtc', password: 'Snv@2026' });
    const tccbLogin = await requestJson(port, 'POST', '/api/auth/login', { username: 'tccb', password: 'Snv@2026' });
    const vpsToken = vpsLogin.body.token;
    const khtcToken = khtcLogin.body.token;
    const tccbToken = tccbLogin.body.token;

    const khtcDept = db.prepare("SELECT * FROM departments WHERE code = 'KHTC'").get();
    const khtcStaff = db.prepare('SELECT * FROM staff WHERE department_id = ? ORDER BY id ASC').all(khtcDept.id);
    assert.ok(khtcStaff.length >= 2, 'KHTC must have seeded staff');
    const st1 = khtcStaff[0];
    const st2 = khtcStaff[1];

    const grpN2 = db.prepare("SELECT id FROM task_groups WHERE code = 'N2'").get().id;
    const grpN4 = db.prepare("SELECT id FROM task_groups WHERE code = 'N4'").get().id;

    await test('KPI-01: Nhận diện lỗi chất lượng & tránh nhận nhầm dự thảo thay thế Nghị định', async () => {
      assert.equal(detectQualityDefect('Tờ trình phê duyệt dự toán ( thay thế bản đã gửi)').isDefect, true);
      assert.equal(detectQualityDefect('Quyết định thu hồi kinh phí (bản gửi lại)').isDefect, true);
      assert.equal(detectQualityDefect('THÔNG BÁO Đính chính nội dung mai táng phí').isDefect, true);
      assert.equal(detectQualityDefect('Công văn thu hồi, hủy bỏ Quyết định số 6778/QĐ-SNV').isDefect, true);
      assert.equal(detectQualityDefect('V/v tham gia ý kiến vào dự thảo Nghị định thay thế Nghị định số 23/2024/NĐ-CP').isDefect, false);
      assert.equal(suggestTaskGroup('106/QĐ-SNV', 'Quyết định ban hành Quy chế thực hiện chế độ tiền thưởng'), 'N3');
      assert.equal(suggestTaskGroup('4062/SNV-KHTC', 'V/v cử công chức tham dự Lớp bồi dưỡng'), 'N1');
    });

    await test('KPI-02: Nguồn 1 — Bỏ qua NV chưa hoàn thành & chưa đến hạn; chia hệ số 60/40 nhiều người & weight_override', async () => {
      // Task A: VPS giao cho KHTC (không phân loại nhóm, không gán chuyên viên), KHTC tự phân loại N4 (4.0) & giao 2 người (60/40)
      const tA = await requestJson(port, 'POST', '/api/tasks', {
        task_code: '100/UBND-TH',
        title: 'Tham mưu dự toán Q4',
        source_type: 'ubnd_tinh',
        task_group_id: grpN4,
        owner_department_id: khtcDept.id,
        start_date: '2026-10-05',
        due_date: '2026-11-15'
      }, vpsToken);
      assert.equal(tA.status, 201);
      assert.equal(tA.body.task.task_group_id, null, 'VPS không được phân loại nhóm nhiệm vụ cho phòng khác');
      await requestJson(port, 'PUT', `/api/tasks/${tA.body.task.id}/assignments`, {
        task_group_id: grpN4,
        lead_staff_id: st1.id,
        coordinators: [{ staff_id: st2.id }]
      }, khtcToken);
      await requestJson(port, 'POST', `/api/tasks/${tA.body.task.id}/result`, {
        result_content: 'Đã ban hành Công văn số 3852/SNV-KHTC ngày 01/12/2026',
        completion_date: '2026-11-10'
      }, vpsToken);

      // Task B: N2 (2.0) chưa hoàn thành NHƯNG chưa đến hạn (due_date 2026-12-30 > today 2026-12-22) -> PHẢI bỏ qua
      const tB = await requestJson(port, 'POST', '/api/tasks', {
        task_code: '101/UBND-TH',
        title: 'Nhiệm vụ chưa đến hạn',
        source_type: 'ubnd_tinh',
        task_group_id: grpN2,
        owner_department_id: khtcDept.id,
        start_date: '2026-12-01',
        due_date: '2026-12-30'
      }, vpsToken);
      await requestJson(port, 'PUT', `/api/tasks/${tB.body.task.id}/assignments`, {
        lead_staff_id: st1.id,
        coordinators: []
      }, khtcToken);

      const d1 = await requestJson(port, 'GET', `/api/kpi/staff/${st1.id}/quarter?year=2026&quarter=4&today=2026-12-22`, undefined, khtcToken);
      assert.equal(d1.status, 200);
      assert.equal(d1.body.sources.system_tasks.included_count, 1);
      assert.equal(d1.body.sources.system_tasks.deferred_count, 1);
      assert.equal(d1.body.sources.system_tasks.assigned_units, 2.4);
      assert.equal(d1.body.totals.task_score_70, 70);

      const d2 = await requestJson(port, 'GET', `/api/kpi/staff/${st2.id}/quarter?year=2026&quarter=4&today=2026-12-22`, undefined, khtcToken);
      assert.equal(d2.body.sources.system_tasks.assigned_units, 1.6);

      // Test weight_override
      const aid1 = d1.body.sources.system_tasks.tasks[0].assignment_id;
      const ov = await requestJson(port, 'PUT', `/api/kpi/assignments/${aid1}/weight`, { weight_override: 3.0 }, khtcToken);
      assert.equal(ov.status, 200);
      const d1After = await requestJson(port, 'GET', `/api/kpi/staff/${st1.id}/quarter?year=2026&quarter=4&today=2026-12-22`, undefined, khtcToken);
      assert.equal(d1After.body.sources.system_tasks.assigned_units, 3.0);
    });

    await test('KPI-03: Nguồn 2 — Import Sổ VB đi iOffice loại trừ VB trùng đã phản hồi & trừ 25% lỗi chất lượng', async () => {
      const sampleHtml = `<html><body><table>
        <tr><td>STT</td><td>Số, ký hiệu văn bản</td><td>Ngày tháng văn bản</td><td>Tên loại và trích yếu nội dung văn bản</td><td>Người ký</td><td>Nơi nhận văn bản</td><td>Người soạn thảo</td><td>Phòng ban soạn thảo</td></tr>
        <tr><td>1</td><td>3852/SNV-KHTC</td><td>01/12/2026</td><td>V/v đối chiếu BHYT (trùng đã phản hồi ở Task A)</td><td>Nguyễn Thanh Tịnh</td><td></td><td>${st1.full_name}</td><td>Phòng Kế hoạch - Tài chính</td></tr>
        <tr><td>2</td><td>3905/SNV-KHTC</td><td>03/12/2026</td><td>V/v tham gia ý kiến Bảng giá thuế</td><td>Nguyễn Thanh Tịnh</td><td></td><td>${st1.full_name}</td><td>Phòng Kế hoạch - Tài chính</td></tr>
        <tr><td>3</td><td>3906/SNV-KHTC</td><td>04/12/2026</td><td>Công văn gửi lại (thay thế bản đã gửi)</td><td>Nguyễn Thanh Tịnh</td><td></td><td>${st1.full_name}</td><td>Phòng Kế hoạch - Tài chính</td></tr>
      </table></body></html>`;

      const prev = await requestJson(port, 'POST', '/api/kpi/ioffice/preview', {
        html: sampleHtml,
        department_id: khtcDept.id,
        year: 2026,
        quarter: 4
      }, khtcToken);
      assert.equal(prev.status, 200);
      assert.equal(prev.body.excluded_replied_count, 1, 'Phải loại trừ 3852/SNV-KHTC đã phản hồi');
      assert.equal(prev.body.valid_count, 2);
      assert.equal(prev.body.defect_flagged_count, 1, 'Phải gắn cờ lỗi chất lượng cho dòng 3');

      const commit = await requestJson(port, 'POST', '/api/kpi/ioffice/commit', {
        department_id: khtcDept.id,
        auto_create_staff: true,
        rows: prev.body.rows
      }, khtcToken);
      assert.equal(commit.status, 200);
      assert.equal(commit.body.saved_count, 2);
      assert.equal(commit.body.skipped_excluded_count, 1);

      const d1 = await requestJson(port, 'GET', `/api/kpi/staff/${st1.id}/quarter?year=2026&quarter=4&today=2026-12-22`, undefined, khtcToken);
      assert.equal(d1.body.sources.ioffice_docs.count, 2);
      assert.equal(d1.body.sources.ioffice_docs.defect_count, 1);
      // 2 docs N2 (2+2=4): quality = 2 + 2*0.75 = 3.5
      assert.equal(d1.body.sources.ioffice_docs.assigned_units, 4);
      assert.equal(d1.body.sources.ioffice_docs.quality_units, 3.5);
    });

    await test('KPI-04: Nguồn 3 — Chứng từ kế toán (PL4 hệ số 2) & Nhiệm vụ khác chậm/lỗi CL 1-4 lần', async () => {
      const saveRes = await requestJson(port, 'PUT', `/api/kpi/staff/${st2.id}/other-entries`, {
        year: 2026,
        quarter: 4,
        other_entries: [
          { entry_type: 'accounting_voucher', total_count: 10, late_1: 1, late_2: 0, late_3: 0, late_4: 0, defect_1: 0, defect_2: 1, defect_3: 0, defect_4: 0 },
          { entry_type: 'group_n1', total_count: 5, late_1: 0, late_2: 0, late_3: 0, late_4: 0, defect_1: 0, defect_2: 0, defect_3: 0, defect_4: 0 }
        ],
        system_adjustments: [
          { group_code: 'N1', quality_defect_1: 0, quality_defect_2: 0, quality_defect_3: 0, quality_defect_4: 0, late_1: 0, late_2: 0, late_3: 0, late_4: 0 }
        ]
      }, khtcToken);
      assert.equal(saveRes.status, 200);
      assert.equal(saveRes.body.sources.other_entries.accounting_vouchers, 10);
      // 10 vouchers * 2 = 20; 5 N1 * 1 = 5 => total s3 assigned = 25
      assert.equal(saveRes.body.sources.other_entries.assigned_units, 25);
      // progress penalty: 1*0.25*2 = 0.5 => 24.5; quality penalty: 1*0.5*2 = 1.0 => 24.0
      assert.equal(saveRes.body.sources.other_entries.progress_units, 24.5);
      assert.equal(saveRes.body.sources.other_entries.quality_units, 24);
    });

    await test('KPI-05: Phân quyền Phòng & VPS, Chốt 30 điểm Mẫu 03, Khóa sổ & Mẫu 02 Năm', async () => {
      // TCCB không được xem/sửa công chức của KHTC
      const cross = await requestJson(port, 'GET', `/api/kpi/staff/${st1.id}/quarter?year=2026&quarter=4`, undefined, tccbToken);
      assert.equal(cross.status, 403);

      // KHTC không được khóa sổ
      const lockDenied = await requestJson(port, 'PUT', `/api/kpi/staff/${st1.id}/quarter`, {
        year: 2026, quarter: 4, status: 'locked'
      }, khtcToken);
      assert.equal(lockDenied.status, 403);

      // KHTC gửi chốt quý lên VPS
      const subRes = await requestJson(port, 'PUT', `/api/kpi/staff/${st1.id}/quarter`, {
        year: 2026, quarter: 4, c1_1: 5, c1_2: 5, c2_1: 2.5, c2_2: 2.5, c2_3: 2.5, c2_4: 2.5,
        c3_1: 2.5, c3_2: 2.5, c3_3: 2.5, c3_4: 2.5,
        exceed_rate_pct: 40, fixed_prior_defects: true, strengths: 'Hoàn thành tốt', status: 'submitted'
      }, khtcToken);
      assert.equal(subRes.status, 200);
      assert.equal(subRes.body.totals.common_score, 30);
      assert.equal(subRes.body.evaluation.status, 'submitted');

      // VPS khóa sổ & chốt xếp loại Giám đốc
      const lockOk = await requestJson(port, 'PUT', `/api/kpi/staff/${st1.id}/quarter`, {
        year: 2026, quarter: 4, final_rating: 'Hoàn thành xuất sắc nhiệm vụ', status: 'locked'
      }, vpsToken);
      assert.equal(lockOk.status, 200);
      assert.equal(lockOk.body.evaluation.status, 'locked');

      // Sau khi khóa sổ, phòng không sửa được nữa
      const editAfterLock = await requestJson(port, 'PUT', `/api/kpi/staff/${st1.id}/quarter`, {
        year: 2026, quarter: 4, strengths: 'Sửa lậu'
      }, khtcToken);
      assert.equal(editAfterLock.status, 403);

      // Lưu Mẫu 02 năm
      const annSave = await requestJson(port, 'PUT', `/api/kpi/staff/${st1.id}/annual`, {
        year: 2026, self_rating: 'Hoàn thành xuất sắc nhiệm vụ', final_rating: 'Hoàn thành xuất sắc nhiệm vụ', handling_proposal: 'Đề nghị khen thưởng'
      }, vpsToken);
      assert.equal(annSave.status, 200);
      assert.ok(annSave.body.avg_year > 90);
    });

    await test('KPI-06: Xuất biểu mẫu Mẫu 03 (HTML/Word), Mẫu 02 (HTML/Word) & Excel tổng hợp', async () => {
      const m03Html = await requestJson(port, 'GET', `/api/kpi/export/mau03?year=2026&quarter=4&staff_id=${st1.id}&format=html`, undefined, vpsToken);
      assert.equal(m03Html.status, 200);
      assert.ok(m03Html.raw.includes('PHIẾU THEO DÕI, ĐÁNH GIÁ CÔNG CHỨC'));
      assert.ok(m03Html.raw.includes(st1.full_name));

      const m03Doc = await requestJson(port, 'GET', `/api/kpi/export/mau03?year=2026&quarter=4&staff_id=${st1.id}&format=doc`, undefined, vpsToken);
      assert.equal(m03Doc.status, 200);
      assert.ok(String(m03Doc.headers['content-type']).includes('msword'));

      const m02Doc = await requestJson(port, 'GET', `/api/kpi/export/mau02?year=2026&staff_id=${st1.id}&format=doc`, undefined, vpsToken);
      assert.equal(m02Doc.status, 200);
      assert.ok(m02Doc.raw.includes('PHIẾU XẾP LOẠI CHẤT LƯỢNG CÔNG CHỨC'));

      const xls = await requestJson(port, 'GET', `/api/kpi/export/summary-excel?year=2026&quarter=4&mode=quarter`, undefined, vpsToken);
      assert.equal(xls.status, 200);
      assert.ok(String(xls.headers['content-type']).includes('ms-excel'));
      assert.ok(xls.raw.includes('BẢNG TỔNG HỢP KẾT QUẢ THEO DÕI, ĐÁNH GIÁ CÔNG CHỨC'));
    });

    await test('KPI-07: 3 lớp đối chiếu VB đi có VB căn cứ (Lớp 3 gắn nhãn, Lớp 1 ghép NV, Lớp 2 chuyển hồi tố NV giao)', async () => {
      const gN2 = db.prepare("SELECT id FROM task_groups WHERE code = 'N2'").get();
      // 1. Tạo 1 nhiệm vụ đang mở (chưa có kết quả phản hồi) với mã 32/2026/NQ-HĐND
      const openTaskRes = await requestJson(port, 'POST', '/api/tasks', {
        task_code: '32/2026/NQ-HĐND',
        title: 'Tham gia ý kiến văn bản UBND tỉnh triển khai Nghị quyết 32/2026/NQ-HĐND',
        source_type: 'ubnd_tinh',
        task_group_id: gN2.id,
        owner_department_id: khtcDept.id,
        start_date: '2026-11-01',
        due_date: '2026-11-15',
        lead_staff_id: st1.id
      }, khtcToken);
      assert.equal(openTaskRes.status, 201);
      const openTaskId = openTaskRes.body.task.id;

      // 2. Preview file iOffice gồm 2 VB: 1 VB có căn cứ khớp NV đang mở, 1 VB có căn cứ bị bỏ sót chưa nhập hệ thống
      const sampleHtml = `<table>
        <tr><th>STT</th><th>Số, ký hiệu văn bản</th><th>Ngày tháng văn bản</th><th>Tên loại và trích yếu nội dung văn bản</th><th>Người ký</th><th>Người soạn thảo</th><th>Phòng ban soạn thảo</th></tr>
        <tr><td>1</td><td>3584/SNV-KHTC</td><td>10/11/2026</td><td>Công văn V/v tham gia ý kiến đối với dự thảo văn bản của UBND tỉnh triển khai Nghị quyết số 32/2026/NQ-HĐND</td><td>Lương Thị Như Hoa</td><td>${st1.full_name}</td><td>Phòng KHTC</td></tr>
        <tr><td>2</td><td>3699/SNV-KHTC</td><td>20/11/2026</td><td>Công văn phúc đáp Công văn số 888/STC-NS về rà soát dự toán chi hoạt động</td><td>Lương Thị Như Hoa</td><td>${st1.full_name}</td><td>Phòng KHTC</td></tr>
      </table>`;

      const prev = await requestJson(port, 'POST', '/api/kpi/ioffice/preview', {
        html: sampleHtml, year: 2026, quarter: 4, department_id: khtcDept.id
      }, khtcToken);
      assert.equal(prev.status, 200);
      assert.equal(prev.body.ref_doc_count, 2);
      assert.ok(prev.body.suggested_match_count >= 1);

      const row1 = prev.body.rows.find((r) => r.doc_code === '3584/SNV-KHTC');
      const row2 = prev.body.rows.find((r) => r.doc_code === '3699/SNV-KHTC');
      assert.equal(row1.has_ref_doc, 1);
      assert.ok(row1.ref_doc_codes.includes('32/2026/NQ-HĐND'));
      assert.ok(row1.suggested_tasks.some((t) => t.id === openTaskId));
      assert.equal(row2.has_ref_doc, 1);
      assert.ok(row2.ref_doc_codes.includes('888/STC-NS'));

      // 3. Lớp 1: Ghép row1 vào nhiệm vụ đang mở #32/2026/NQ-HĐND
      const linkRes = await requestJson(port, 'POST', '/api/kpi/ioffice/link-task', {
        task_id: openTaskId,
        mark_completed: true,
        doc: row1
      }, khtcToken);
      assert.equal(linkRes.status, 200);
      assert.equal(linkRes.body.task_id, openTaskId);

      // Kiểm tra nhiệm vụ đã chuyển sang hoàn thành và có mã VB đi trong kết quả
      const linkedTask = db.prepare('SELECT status, completion_date, result_content FROM tasks WHERE id = ?').get(openTaskId);
      assert.equal(linkedTask.status, 'hoan_thanh');
      assert.equal(linkedTask.completion_date, '2026-11-10');
      assert.ok(linkedTask.result_content.includes('3584/SNV-KHTC'));

      // 4. Lớp 2: Chuyển hồi tố row2 thành nhiệm vụ giao Nguồn 1 (hạn 18/11 -> trễ hạn vì VB đi ngày 20/11)
      const convRes = await requestJson(port, 'POST', '/api/kpi/ioffice/convert-to-task', {
        doc: row2,
        task_code: '888/STC-NS',
        source_type: 'so_nganh',
        title: 'Rà soát dự toán chi hoạt động theo Công văn 888/STC-NS',
        staff_id: st1.id,
        task_group_code: 'N2',
        start_date: '2026-11-12',
        due_date: '2026-11-18',
        no_deadline: false
      }, khtcToken);
      assert.equal(convRes.status, 200);
      assert.equal(convRes.body.task_code, '888/STC-NS');
      assert.equal(convRes.body.is_on_time, false);

      // Cả 2 VB đi đều đã được loại khỏi Nguồn 2 (is_excluded = 1), không bị tính trùng
      const activeDocs = await requestJson(port, 'GET', `/api/kpi/ioffice/docs?year=2026&quarter=4&department_id=${khtcDept.id}`, undefined, khtcToken);
      assert.ok(!activeDocs.body.docs.some((d) => d.doc_code === '3584/SNV-KHTC' || d.doc_code === '3699/SNV-KHTC'));

      // Khi bật include_excluded=1 thì vẫn tra cứu được lịch sử ghép/chuyển
      const allDocs = await requestJson(port, 'GET', `/api/kpi/ioffice/docs?year=2026&quarter=4&department_id=${khtcDept.id}&include_excluded=1`, undefined, khtcToken);
      assert.ok(allDocs.body.docs.some((d) => d.doc_code === '3584/SNV-KHTC' && d.matched_task_id === openTaskId));
      assert.ok(allDocs.body.docs.some((d) => d.doc_code === '3699/SNV-KHTC' && d.matched_task_id === convRes.body.task_id));

      // 5. Xóa hàng loạt (bulk-delete): phòng khác không được xóa chéo (403), phòng sở hữu xóa hàng loạt thành công
      const idsToDel = allDocs.body.docs.filter((d) => d.doc_code === '3584/SNV-KHTC' || d.doc_code === '3699/SNV-KHTC').map((d) => d.id);
      assert.equal(idsToDel.length, 2);
      const crossDel = await requestJson(port, 'POST', '/api/kpi/ioffice/docs/bulk-delete', { ids: idsToDel }, tccbToken);
      assert.equal(crossDel.status, 403);
      const bulkDelOk = await requestJson(port, 'POST', '/api/kpi/ioffice/docs/bulk-delete', { ids: idsToDel }, khtcToken);
      assert.equal(bulkDelOk.status, 200);
      assert.equal(bulkDelOk.body.deleted_count, 2);
    });

    await test('KPI-08: Phát hiện nhiệm vụ hệ thống chưa gán chủ trì, chặn đánh giá (409) & mở khóa sau khi gán nhanh', async () => {
      const gN2 = db.prepare("SELECT id FROM task_groups WHERE code = 'N2'").get();
      // Tạo nhiệm vụ quá hạn trong Q4/2026 nhưng KHÔNG gán công chức chủ trì
      const unRes = await requestJson(port, 'POST', '/api/tasks', {
        task_code: '999/UBND-KT',
        title: 'Nhiệm vụ thiếu người chủ trì để kiểm thử chốt đánh giá',
        source_type: 'ubnd_tinh',
        task_group_id: gN2.id,
        owner_department_id: khtcDept.id,
        start_date: '2026-11-01',
        due_date: '2026-11-20'
      }, vpsToken);
      assert.equal(unRes.status, 201);
      const unTaskId = unRes.body.task.id;

      // 1. Summary Quý IV phải liệt kê đúng nhiệm vụ thiếu chủ trì này
      const sum1 = await requestJson(port, 'GET', `/api/kpi/summary?year=2026&quarter=4&department_id=${khtcDept.id}`, undefined, khtcToken);
      assert.equal(sum1.status, 200);
      assert.ok(sum1.body.unassigned_tasks.some((t) => t.id === unTaskId));
      assert.ok(sum1.body.unassigned_by_dept[khtcDept.id] >= 1);

      // 2. Thử lưu đánh giá Mẫu 03 cho công chức st2 -> phải bị chặn 409
      const blocked = await requestJson(port, 'PUT', `/api/kpi/staff/${st2.id}/quarter`, {
        year: 2026, quarter: 4, strengths: 'Thử lưu khi còn NV thiếu chủ trì'
      }, khtcToken);
      assert.equal(blocked.status, 409);

      // 3. Gán nhanh chủ trì ngay trên giao diện đánh giá
      const assignRes = await requestJson(port, 'POST', `/api/kpi/tasks/${unTaskId}/assign-lead`, {
        staff_id: st2.id
      }, khtcToken);
      assert.equal(assignRes.status, 200);
      assert.equal(assignRes.body.staff_id, st2.id);

      // 4. Sau khi gán xong, unassigned_tasks không còn nhiệm vụ đó và cho phép lưu đánh giá bình thường (200)
      const sum2 = await requestJson(port, 'GET', `/api/kpi/summary?year=2026&quarter=4&department_id=${khtcDept.id}`, undefined, khtcToken);
      assert.equal(sum2.status, 200);
      assert.ok(!sum2.body.unassigned_tasks.some((t) => t.id === unTaskId));

      const allowed = await requestJson(port, 'PUT', `/api/kpi/staff/${st2.id}/quarter`, {
        year: 2026, quarter: 4, strengths: 'Đã gán đủ chủ trì'
      }, khtcToken);
      assert.equal(allowed.status, 200);
    });

    await test('KPI-09: Phòng nào đánh giá phòng đó — VPS không giao chuyên viên & không phân loại nhóm cho phòng khác, nhưng vẫn được phản hồi hoàn thiện NV', async () => {
      const vpsDept = db.prepare("SELECT * FROM departments WHERE code = 'VPS'").get();
      const vpsStaff = db.prepare('SELECT * FROM staff WHERE department_id = ? ORDER BY id ASC').all(vpsDept.id);

      // 1. VPS giao nhiệm vụ cho KHTC kèm thử truyền task_group_id & lead_staff_id -> server phải bỏ qua cả 2
      const tOther = await requestJson(port, 'POST', '/api/tasks', {
        task_code: '888/UBND-NC',
        title: 'Nhiệm vụ kiểm thử phân quyền VPS vs Phòng',
        source_type: 'ubnd_tinh',
        owner_department_id: khtcDept.id,
        task_group_id: grpN4,
        lead_staff_id: st1.id,
        start_date: '2026-11-05',
        due_date: '2026-11-25'
      }, vpsToken);
      assert.equal(tOther.status, 201);
      assert.equal(tOther.body.task.task_group_id, null);
      assert.equal(tOther.body.task.lead, null);
      const tid = tOther.body.task.id;

      // 2. VPS sửa nhiệm vụ giao KHTC và thử gán task_group_id -> vẫn phải giữ null
      const editOther = await requestJson(port, 'PUT', `/api/tasks/${tid}`, {
        task_group_id: grpN4
      }, vpsToken);
      assert.equal(editOther.status, 200);
      assert.equal(editOther.body.task.task_group_id, null);

      // 3. VPS thử gán chuyên viên qua /assignments hoặc /api/kpi/tasks/:id/assign-lead -> 403
      const vpsAssign1 = await requestJson(port, 'PUT', `/api/tasks/${tid}/assignments`, {
        lead_staff_id: st1.id, task_group_id: grpN4
      }, vpsToken);
      assert.equal(vpsAssign1.status, 403);
      const vpsAssign2 = await requestJson(port, 'POST', `/api/kpi/tasks/${tid}/assign-lead`, {
        staff_id: st1.id
      }, vpsToken);
      assert.equal(vpsAssign2.status, 403);

      // 4. VPS thử sửa Nguồn 3 của chuyên viên phòng KHTC -> 403
      const vpsOtherEntries = await requestJson(port, 'PUT', `/api/kpi/staff/${st1.id}/other-entries`, {
        year: 2026, quarter: 4, other_entries: []
      }, vpsToken);
      assert.equal(vpsOtherEntries.status, 403);

      // 5. VPS VẪN ĐƯỢC thêm phản hồi/kết quả để hoàn thiện nhiệm vụ cho phòng khác -> 200
      const vpsFeedback = await requestJson(port, 'POST', `/api/tasks/${tid}/result`, {
        result_content: 'VPS cập nhật phản hồi hoàn thiện văn bản 888',
        completion_date: '2026-11-20'
      }, vpsToken);
      assert.equal(vpsFeedback.status, 200);
      assert.equal(vpsFeedback.body.task.status, 'hoan_thanh');

      // 6. Phòng KHTC tự phân loại nhóm & gán chuyên viên -> 200
      const khtcAssign = await requestJson(port, 'PUT', `/api/tasks/${tid}/assignments`, {
        task_group_id: grpN4,
        lead_staff_id: st1.id,
        coordinators: []
      }, khtcToken);
      assert.equal(khtcAssign.status, 200);
      assert.equal(khtcAssign.body.task.task_group_id, grpN4);
      assert.equal(khtcAssign.body.task.lead.staff_id, st1.id);

      // 7. Với nhiệm vụ của chính VPS (vps_noi_bo), VPS vẫn tự phân loại & gán chuyên viên bình thường
      const tOwnVps = await requestJson(port, 'POST', '/api/tasks', {
        task_code: 'NB-VPS-99',
        title: 'Nhiệm vụ nội bộ VPS',
        source_type: 'vps_noi_bo',
        owner_department_id: vpsDept.id,
        task_group_id: grpN2,
        lead_staff_id: vpsStaff[0] ? vpsStaff[0].id : null,
        start_date: '2026-11-05',
        due_date: '2026-11-25'
      }, vpsToken);
      assert.equal(tOwnVps.status, 201);
      assert.equal(tOwnVps.body.task.task_group_id, grpN2);
    });

    console.log(`\nALL KPI PART 2 TESTS PASSED: ${passed}/9`);
  } finally {
    server.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
