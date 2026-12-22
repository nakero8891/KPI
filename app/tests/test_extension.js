'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createAppServer } = require('../server');
const SNVParser = require('../../chrome-extension/parser');

async function runExtensionTests() {
  let passed = 0;
  function ok(name) {
    passed++;
    console.log(`  [PASS] ${name}`);
  }

  console.log('=== KIEM THU CHROME EXTENSION & API TICH HOP ===');

  // 1. Kiem tra manifest.json hop le
  const manifestPath = path.join(__dirname, '..', '..', 'chrome-extension', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.action && manifest.action.default_popup === 'popup.html');
  assert.ok(manifest.side_panel && manifest.side_panel.default_path.startsWith('popup.html'));
  ok('EXT-01: manifest.json chuan MV3, ho tro Popup & Side Panel');

  // 2. Kiem tra bo phan tich Van ban den (Giao nhiem vu)
  const sampleDepts = [
    { id: 1, code: 'VPS', name: 'Văn phòng Sở', short_name: 'VPS' },
    { id: 2, code: 'TCCB', name: 'Phòng Tổ chức cán bộ', short_name: 'TCCB' },
    { id: 3, code: 'CCHC', name: 'Phòng Cải cách hành chính', short_name: 'CCHC' },
    { id: 4, code: 'KHTC', name: 'Phòng Kế hoạch - Tài chính', short_name: 'KHTC' }
  ];
  const sampleStaff = [
    { id: 11, department_id: 2, full_name: 'Nguyễn Văn Hùng', position: 'Chuyên viên' },
    { id: 12, department_id: 2, full_name: 'Lê Thị Hoa', position: 'Chuyên viên' }
  ];

  const incomingRaw = `
    Văn bản đến
    Số đến: 456
    Số, ký hiệu: 88/UBND-NC
    Ngày ban hành: 20/12/2026
    Cơ quan ban hành: UBND tỉnh Sơn La
    Trích yếu: V/v rà soát biên chế hành chính năm 2027 trên địa bàn tỉnh
    Lãnh đạo phê duyệt: Nguyễn Minh Tuấn
    Bút phê lãnh đạo:
    Nguyễn Minh Tuấn - Lãnh đạo Sở (20/12/2026 09:15)
    - Nội dung: Giao phòng TCCB chủ trì, phối hợp CCHC và KHTC tham mưu báo cáo trước ngày 28/12/2026.
    Trần Văn Bình - Phòng Tổ chức cán bộ (20/12/2026 10:00)
    - Nội dung: Đ/c Nguyễn Văn Hùng chủ trì tham mưu, đ/c Hoa phối hợp.
  `;

  const dirIn = SNVParser.detectDocumentDirection(incomingRaw, { url: '/vbden/detail', title: 'Chi tiet van ban den' });
  assert.equal(dirIn.direction, 'incoming');

  const parsedIn = SNVParser.parseIncomingDocument(incomingRaw, {
    departments: sampleDepts,
    staff: sampleStaff,
    user: { role: 'VPS', department_id: 1 },
    today: '2026-12-22'
  });
  assert.equal(parsedIn.code, '88/UBND-NC');
  assert.equal(parsedIn.source, 'ubnd_tinh');
  assert.equal(parsedIn.startDate, '2026-12-20');
  assert.equal(parsedIn.dueDate, '2026-12-28');
  assert.equal(parsedIn.ownerDept.code, 'TCCB');
  assert.deepEqual(parsedIn.coordDepts.map((d) => d.code), ['CCHC', 'KHTC']);
  assert.equal(parsedIn.leadStaff.full_name, 'Nguyễn Văn Hùng');
  assert.deepEqual(parsedIn.coordStaff.map((s) => s.full_name), ['Lê Thị Hoa']);
  ok('EXT-02: Boc tach Van ban den (so, nguon, han, but phe chu tri/phoi hop, chuyen vien)');

  // 3. Kiem tra bo phan tich Van ban di (Phan hoi nhiem vu)
  const outgoingRaw = `
    Chi tiết Văn bản đi
    Số, ký hiệu: 215/BC-SNV
    Ngày ban hành: 25/12/2026
    Trích yếu: Báo cáo kết quả rà soát biên chế hành chính năm 2027 (thực hiện Công văn số 88/UBND-NC của UBND tỉnh)
    Đơn vị soạn thảo: Phòng Tổ chức cán bộ
    Người ký: Giám đốc Sở
    Nơi nhận: UBND tỉnh Sơn La
  `;

  const dirOut = SNVParser.detectDocumentDirection(outgoingRaw, { url: '/vbdi/detail', title: 'Chi tiet van ban di' });
  assert.equal(dirOut.direction, 'outgoing');

  const parsedOut = SNVParser.parseOutgoingDocument(outgoingRaw, { departments: sampleDepts });
  assert.equal(parsedOut.docCode, '215/BC-SNV');
  assert.equal(parsedOut.issueDate, '2026-12-25');
  assert.equal(parsedOut.matchedDept.code, 'TCCB');
  assert.ok(parsedOut.referencedCodes.includes('88/UBND-NC'));
  assert.ok(parsedOut.suggestedResultContent.includes('215/BC-SNV'));
  assert.ok(parsedOut.suggestedResultContent.includes('25/12/2026'));
  ok('EXT-03: Boc tach Van ban di & tu dong phat hien so van ban den duoc phuc dap');

  // 4. Kiem tra xep hang khop nhiem vu
  const ranked = SNVParser.rankCandidateTasksForOutgoing(
    [
      { id: 1, task_code: '12/BNV-CCVC', title: 'Báo cáo cải cách hành chính quý IV', owner_department_id: 3, created_by_role: 'VPS', computed_status: 'dang_thuc_hien' },
      { id: 2, task_code: '88/UBND-NC', title: 'V/v rà soát biên chế hành chính năm 2027', owner_department_id: 2, created_by_role: 'VPS', computed_status: 'dang_thuc_hien' }
    ],
    parsedOut,
    { role: 'DEPARTMENT', department_id: 2 }
  );
  assert.equal(ranked[0].id, 2);
  assert.ok(ranked[0]._matchScore >= 100);
  assert.equal(ranked[0]._canSubmitResult, true);
  ok('EXT-04: Tu dong xep hang nhiem vu khop so van ban den len dau danh sach');

  // 5. Kiem tra End-to-End voi server.js (CORS + Bearer token + Tao NV tu VB den + Phan hoi tu VB di)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snv-ext-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const { server, db } = createAppServer({ dbPath, skipSampleTasks: true });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = ['http:', '', `127.0.0.1:${port}`].join('/');
  const extOrigin = ['chrome-extension:', '', 'abcdefghijklmnopabcdefghijklmnop'].join('/');

  try {
    // 5a. Preflight OPTIONS CORS
    const preflight = await fetch(`${baseUrl}/api/tasks`, {
      method: 'OPTIONS',
      headers: {
        Origin: extOrigin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, Authorization'
      }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), extOrigin);
    ok('EXT-05: Server ho tro CORS & OPTIONS preflight cho chrome-extension');

    // 5b. VPS dang nhap & tao nhiem vu tu Van ban den
    const loginVps = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: extOrigin },
      body: JSON.stringify({ username: 'vps', password: 'Snv@2026' })
    });
    assert.equal(loginVps.status, 200);
    assert.equal(loginVps.headers.get('access-control-allow-origin'), extOrigin);
    const vpsData = await loginVps.json();
    assert.ok(vpsData.token);

    const metaRes = await fetch(`${baseUrl}/api/meta`, {
      headers: { Authorization: `Bearer ${vpsData.token}`, Origin: extOrigin }
    });
    const meta = await metaRes.json();
    const tccbDept = meta.departments.find((d) => d.code === 'TCCB');
    const cchcDept = meta.departments.find((d) => d.code === 'CCHC');

    const createRes = await fetch(`${baseUrl}/api/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${vpsData.token}`,
        Origin: extOrigin
      },
      body: JSON.stringify({
        task_code: parsedIn.code,
        title: parsedIn.title,
        source_type: parsedIn.source,
        owner_department_id: tccbDept.id,
        coordinating_department_ids: [cchcDept.id],
        start_date: parsedIn.startDate,
        due_date: parsedIn.dueDate,
        no_deadline: false,
        note: `Bút phê: ${parsedIn.leaderDirective}`
      })
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.task.task_code, '88/UBND-NC');
    ok('EXT-06: Tao nhiem vu tu Van ban den qua API bang Bearer token thanh cong');

    // 5c. Phong TCCB dang nhap & gui phan hoi tu Van ban di
    const loginTccb = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: extOrigin },
      body: JSON.stringify({ username: 'tccb', password: 'Snv@2026' })
    });
    const tccbData = await loginTccb.json();

    const submitRes = await fetch(`${baseUrl}/api/tasks/${created.task.id}/result`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tccbData.token}`,
        Origin: extOrigin
      },
      body: JSON.stringify({
        result_content: parsedOut.suggestedResultContent,
        completion_date: parsedOut.issueDate,
        note: 'Người ký: Giám đốc Sở'
      })
    });
    assert.equal(submitRes.status, 200);
    const submitted = await submitRes.json();
    assert.equal(submitted.task.computed_status, 'cho_xac_nhan');
    assert.ok(submitted.task.result_content.includes('215/BC-SNV'));
    ok('EXT-07: Gui phan hoi nhiem vu tu Van ban di (chuyen Cho VPS xac nhan) thanh cong');

    // 5d. VPS xac nhan hoan thanh
    const confirmRes = await fetch(`${baseUrl}/api/tasks/${created.task.id}/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${vpsData.token}`,
        Origin: extOrigin
      },
      body: JSON.stringify({
        action: 'approved',
        note: 'Đã kiểm tra VB đi số 215/BC-SNV'
      })
    });
    assert.equal(confirmRes.status, 200);
    const confirmed = await confirmRes.json();
    assert.equal(confirmed.task.computed_status, 'hoan_thanh');
    ok('EXT-08: VPS xac nhan hoan thanh nhiem vu tu Extension thanh cong');
  } finally {
    server.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\nKET QUA: ${passed}/${passed} PASS!`);
}

runExtensionTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
