'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

function hashPassword(password, salt) {
  const usedSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), usedSalt, 64).toString('hex');
  return { hash, salt: usedSalt };
}

function verifyPassword(password, salt, expectedHash) {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function initDatabase(dbPath) {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  // 12 bảng dữ liệu chính (11 bảng Đặc tả + bảng phòng phối hợp)
  db.exec(`
    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL UNIQUE,
      short_name TEXT NOT NULL,
      is_vps INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('VPS', 'DEPARTMENT')),
      department_id INTEGER NOT NULL REFERENCES departments(id),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      full_name TEXT NOT NULL,
      position TEXT NOT NULL DEFAULT 'Công chức',
      email TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS task_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      max_points INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS task_recurrences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      root_task_id INTEGER,
      frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'quarterly')),
      start_date TEXT NOT NULL,
      first_due_date TEXT NOT NULL,
      end_date TEXT DEFAULT '',
      max_occurrences INTEGER DEFAULT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_code TEXT NOT NULL,
      title TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK (source_type IN ('bo_nganh_tw', 'ubnd_tinh', 'so_nganh', 'vps_noi_bo', 'phong_noi_bo')),
      task_group_id INTEGER REFERENCES task_groups(id),
      owner_department_id INTEGER NOT NULL REFERENCES departments(id),
      created_by_unit_id INTEGER NOT NULL REFERENCES departments(id),
      created_by_role TEXT NOT NULL CHECK (created_by_role IN ('VPS', 'DEPARTMENT')),
      created_by_user_id INTEGER REFERENCES users(id),
      parent_task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
      recurrence_id INTEGER REFERENCES task_recurrences(id) ON DELETE SET NULL,
      recurrence_index INTEGER DEFAULT NULL,
      start_date TEXT NOT NULL,
      due_date TEXT DEFAULT '',
      no_deadline INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'chua_thuc_hien',
      completion_date TEXT DEFAULT '',
      result_content TEXT DEFAULT '',
      note TEXT DEFAULT '',
      confirmation_status TEXT NOT NULL DEFAULT 'none' CHECK (confirmation_status IN ('none', 'pending', 'approved', 'revision_requested')),
      confirmed_at TEXT DEFAULT '',
      confirmed_by_user_id INTEGER REFERENCES users(id),
      confirmation_note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS task_coordinating_departments (
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      PRIMARY KEY (task_id, department_id)
    );

    CREATE TABLE IF NOT EXISTS task_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      staff_id INTEGER NOT NULL REFERENCES staff(id),
      role TEXT NOT NULL CHECK (role IN ('lead', 'coordinator')),
      task_detail TEXT DEFAULT '',
      due_date TEXT DEFAULT '',
      is_completed INTEGER NOT NULL DEFAULT 0,
      completed_date TEXT DEFAULT '',
      result_note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS task_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      submitted_by_user_id INTEGER REFERENCES users(id),
      submitted_by_name TEXT NOT NULL,
      result_content TEXT NOT NULL,
      completion_date TEXT DEFAULT '',
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS task_confirmations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      action TEXT NOT NULL CHECK (action IN ('submitted', 'approved', 'revision_requested')),
      acted_by_user_id INTEGER REFERENCES users(id),
      acted_by_name TEXT NOT NULL,
      note TEXT DEFAULT '',
      acted_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS task_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      actor_user_id INTEGER REFERENCES users(id),
      actor_name TEXT NOT NULL,
      action_type TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_owner_dept ON tasks(owner_department_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_created_role ON tasks(created_by_role);
    CREATE INDEX IF NOT EXISTS idx_tasks_recurrence ON tasks(recurrence_id);
    CREATE INDEX IF NOT EXISTS idx_coord_depts_task ON task_coordinating_departments(task_id);
    CREATE INDEX IF NOT EXISTS idx_coord_depts_dept ON task_coordinating_departments(department_id);
    CREATE INDEX IF NOT EXISTS idx_assignments_task ON task_assignments(task_id);
    CREATE INDEX IF NOT EXISTS idx_assignments_staff ON task_assignments(staff_id);
    CREATE INDEX IF NOT EXISTS idx_logs_task ON task_logs(task_id);
  `);

  // Migration an toàn cho DB cũ nếu chưa có cột max_points ở task_groups
  const tgCols = db.prepare('PRAGMA table_info(task_groups)').all();
  if (!tgCols.some((c) => c.name === 'max_points')) {
    db.exec('ALTER TABLE task_groups ADD COLUMN max_points INTEGER NOT NULL DEFAULT 0;');
  }

  // Migration an toàn cho DB cũ: thêm weight_override cho task_assignments (chia hệ số quy đổi nhiều người)
  const taCols = db.prepare('PRAGMA table_info(task_assignments)').all();
  if (!taCols.some((c) => c.name === 'weight_override')) {
    db.exec('ALTER TABLE task_assignments ADD COLUMN weight_override REAL DEFAULT NULL;');
  }

  // Các bảng Phần 2: Đánh giá, xếp loại công chức (Thang 100 điểm: 30 chung + 70 nhiệm vụ)
  db.exec(`
    CREATE TABLE IF NOT EXISTS kpi_ioffice_docs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      staff_id INTEGER REFERENCES staff(id),
      year INTEGER NOT NULL,
      quarter INTEGER NOT NULL CHECK (quarter BETWEEN 1 AND 4),
      doc_code TEXT NOT NULL,
      doc_date TEXT NOT NULL,
      title TEXT NOT NULL,
      signer TEXT DEFAULT '',
      drafter_name TEXT DEFAULT '',
      dept_name_raw TEXT DEFAULT '',
      task_group_code TEXT NOT NULL DEFAULT 'N2' CHECK (task_group_code IN ('N1','N2','N3','N4','N5')),
      is_quality_defect INTEGER NOT NULL DEFAULT 0,
      quality_defect_count INTEGER NOT NULL DEFAULT 0,
      late_count INTEGER NOT NULL DEFAULT 0,
      is_excluded INTEGER NOT NULL DEFAULT 0,
      exclude_reason TEXT DEFAULT '',
      import_batch_id TEXT DEFAULT '',
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_kpi_ioffice_unique
      ON kpi_ioffice_docs(department_id, year, doc_code, doc_date, drafter_name);
    CREATE INDEX IF NOT EXISTS idx_kpi_ioffice_period
      ON kpi_ioffice_docs(department_id, year, quarter, staff_id);

    CREATE TABLE IF NOT EXISTS kpi_other_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER NOT NULL REFERENCES staff(id),
      department_id INTEGER NOT NULL REFERENCES departments(id),
      year INTEGER NOT NULL,
      quarter INTEGER NOT NULL CHECK (quarter BETWEEN 1 AND 4),
      entry_type TEXT NOT NULL CHECK (entry_type IN ('group_n1','group_n2','group_n3','group_n4','group_n5','accounting_voucher')),
      group_code TEXT NOT NULL CHECK (group_code IN ('N1','N2','N3','N4','N5')),
      total_count INTEGER NOT NULL DEFAULT 0,
      late_1 INTEGER NOT NULL DEFAULT 0,
      late_2 INTEGER NOT NULL DEFAULT 0,
      late_3 INTEGER NOT NULL DEFAULT 0,
      late_4 INTEGER NOT NULL DEFAULT 0,
      defect_1 INTEGER NOT NULL DEFAULT 0,
      defect_2 INTEGER NOT NULL DEFAULT 0,
      defect_3 INTEGER NOT NULL DEFAULT 0,
      defect_4 INTEGER NOT NULL DEFAULT 0,
      note TEXT DEFAULT '',
      updated_by_user_id INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(staff_id, year, quarter, entry_type)
    );

    CREATE TABLE IF NOT EXISTS kpi_system_task_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER NOT NULL REFERENCES staff(id),
      department_id INTEGER NOT NULL REFERENCES departments(id),
      year INTEGER NOT NULL,
      quarter INTEGER NOT NULL CHECK (quarter BETWEEN 1 AND 4),
      group_code TEXT NOT NULL CHECK (group_code IN ('N1','N2','N3','N4','N5')),
      quality_defect_1 INTEGER NOT NULL DEFAULT 0,
      quality_defect_2 INTEGER NOT NULL DEFAULT 0,
      quality_defect_3 INTEGER NOT NULL DEFAULT 0,
      quality_defect_4 INTEGER NOT NULL DEFAULT 0,
      late_1 INTEGER NOT NULL DEFAULT 0,
      late_2 INTEGER NOT NULL DEFAULT 0,
      late_3 INTEGER NOT NULL DEFAULT 0,
      late_4 INTEGER NOT NULL DEFAULT 0,
      note TEXT DEFAULT '',
      updated_by_user_id INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(staff_id, year, quarter, group_code)
    );

    CREATE TABLE IF NOT EXISTS kpi_evaluations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER NOT NULL REFERENCES staff(id),
      department_id INTEGER NOT NULL REFERENCES departments(id),
      year INTEGER NOT NULL,
      quarter INTEGER NOT NULL CHECK (quarter BETWEEN 1 AND 4),
      c1_1 REAL NOT NULL DEFAULT 5,
      c1_2 REAL NOT NULL DEFAULT 5,
      c2_1 REAL NOT NULL DEFAULT 2.5,
      c2_2 REAL NOT NULL DEFAULT 2.5,
      c2_3 REAL NOT NULL DEFAULT 2.5,
      c2_4 REAL NOT NULL DEFAULT 2.5,
      c3_1 REAL NOT NULL DEFAULT 2.5,
      c3_2 REAL NOT NULL DEFAULT 2.5,
      c3_3 REAL NOT NULL DEFAULT 2.5,
      c3_4 REAL NOT NULL DEFAULT 2.5,
      common_score REAL NOT NULL DEFAULT 30,
      task_score_70 REAL NOT NULL DEFAULT 0,
      total_score REAL NOT NULL DEFAULT 0,
      pct_quantity REAL NOT NULL DEFAULT 0,
      pct_quality REAL NOT NULL DEFAULT 0,
      pct_progress REAL NOT NULL DEFAULT 0,
      exceed_rate_pct REAL NOT NULL DEFAULT 0,
      fixed_prior_defects INTEGER NOT NULL DEFAULT 1,
      special_flag TEXT NOT NULL DEFAULT 'none' CHECK (special_flag IN ('none','under_50_days','disciplined')),
      strengths TEXT DEFAULT '',
      weaknesses TEXT DEFAULT '',
      leader_comment TEXT DEFAULT '',
      proposed_rating TEXT DEFAULT '',
      final_rating TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','locked')),
      submitted_at TEXT DEFAULT '',
      submitted_by_user_id INTEGER REFERENCES users(id),
      locked_at TEXT DEFAULT '',
      locked_by_user_id INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(staff_id, year, quarter)
    );

    CREATE TABLE IF NOT EXISTS kpi_annual_evaluations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER NOT NULL REFERENCES staff(id),
      department_id INTEGER NOT NULL REFERENCES departments(id),
      year INTEGER NOT NULL,
      self_rating TEXT DEFAULT '',
      final_rating TEXT DEFAULT '',
      handling_proposal TEXT DEFAULT '',
      note_q1 TEXT DEFAULT '',
      note_q2 TEXT DEFAULT '',
      note_q3 TEXT DEFAULT '',
      note_q4 TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','locked')),
      updated_by_user_id INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(staff_id, year)
    );
  `);

  // Migration an toàn cho kpi_ioffice_docs (3 lớp đối chiếu VB căn cứ & ghép/chuyển nhiệm vụ giao)
  const ioCols = db.prepare('PRAGMA table_info(kpi_ioffice_docs)').all();
  if (!ioCols.some((c) => c.name === 'matched_task_id')) {
    db.exec('ALTER TABLE kpi_ioffice_docs ADD COLUMN matched_task_id INTEGER DEFAULT NULL REFERENCES tasks(id) ON DELETE SET NULL;');
  }
  if (!ioCols.some((c) => c.name === 'has_ref_doc')) {
    db.exec('ALTER TABLE kpi_ioffice_docs ADD COLUMN has_ref_doc INTEGER NOT NULL DEFAULT 0;');
  }
  if (!ioCols.some((c) => c.name === 'ref_doc_codes')) {
    db.exec("ALTER TABLE kpi_ioffice_docs ADD COLUMN ref_doc_codes TEXT DEFAULT '';");
  }

  return db;
}

function seedInitialData(db, options = {}) {
  const existingDepts = db.prepare('SELECT COUNT(*) AS cnt FROM departments').get();
  if (existingDepts.cnt > 0) return;

  const defaultPass = options.defaultPassword || 'Snv@2026';

  // 1. Cơ cấu tổ chức Sở Nội vụ tỉnh Sơn La (8 đơn vị)
  const departments = [
    { code: 'VPS', name: 'Văn phòng Sở', short_name: 'VPS', is_vps: 1, sort_order: 1 },
    { code: 'TCCB', name: 'Phòng Tổ chức cán bộ', short_name: 'TCCB', is_vps: 0, sort_order: 2 },
    { code: 'XDCQ', name: 'Phòng Xây dựng chính quyền', short_name: 'XDCQ', is_vps: 0, sort_order: 3 },
    { code: 'CCHC', name: 'Phòng Cải cách hành chính', short_name: 'CCHC', is_vps: 0, sort_order: 4 },
    { code: 'TDKT', name: 'Phòng Thi đua, khen thưởng', short_name: 'TĐKT', is_vps: 0, sort_order: 5 },
    { code: 'KHTC', name: 'Phòng Kế hoạch - Tài chính', short_name: 'KHTC', is_vps: 0, sort_order: 6 },
    { code: 'LDVL', name: 'Phòng Người có công và lao động, việc làm', short_name: 'NCC&LĐVL', is_vps: 0, sort_order: 7 },
    { code: 'TTLTVLNCC', name: 'Trung tâm Lưu trữ, việc làm, người có công', short_name: 'TT LTVLNCC', is_vps: 0, sort_order: 8 }
  ];

  const insertDept = db.prepare(
    'INSERT INTO departments (code, name, short_name, is_vps, sort_order) VALUES (?, ?, ?, ?, ?)'
  );
  const deptIds = {};
  for (const d of departments) {
    const res = insertDept.run(d.code, d.name, d.short_name, d.is_vps, d.sort_order);
    deptIds[d.code] = Number(res.lastInsertRowid);
  }

  // 2. Tài khoản đơn vị (1 tài khoản VPS + 1 tài khoản cho mỗi phòng/đơn vị)
  const insertUser = db.prepare(
    'INSERT INTO users (username, password_hash, password_salt, display_name, role, department_id) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const userIds = {};
  for (const d of departments) {
    const username = d.code.toLowerCase();
    const { hash, salt } = hashPassword(defaultPass);
    const role = d.is_vps ? 'VPS' : 'DEPARTMENT';
    const res = insertUser.run(username, hash, salt, d.name, role, deptIds[d.code]);
    userIds[d.code] = Number(res.lastInsertRowid);
  }

  // 3. Danh mục nhóm nhiệm vụ chuẩn theo PL1. Phân loại SPCV (Phụ lục II.1 - Tiêu chí 70 điểm)
  const groups = [
    {
      code: 'N1',
      name: 'Nhóm 1 (N1) - Đơn giản, lặp lại, có biểu mẫu (100 điểm)',
      description: 'Công việc đơn giản, thường xuyên lặp lại, có biểu mẫu hướng dẫn hoặc bổ trợ, phục vụ. Sản phẩm: Văn bản hành chính, trao đổi nội bộ có sẵn biểu mẫu (công văn thông báo nội bộ, mẫu đăng ký, giấy đi đường...).',
      max_points: 100,
      sort_order: 1
    },
    {
      code: 'N2',
      name: 'Nhóm 2 (N2) - Chuyên môn nghiệp vụ thường xuyên (200 điểm)',
      description: 'Công việc chuyên môn nghiệp vụ diễn ra thường xuyên, đã có quy định, quy trình hướng dẫn; cần tổng hợp số liệu, viết báo cáo, phân tích, giải trình. Sản phẩm: Báo cáo định kỳ, đột xuất, báo cáo tổng hợp về 1 lĩnh vực chuyên môn.',
      max_points: 200,
      sort_order: 2
    },
    {
      code: 'N3',
      name: 'Nhóm 3 (N3) - Nghiên cứu, báo cáo chuyên đề phức tạp (300 điểm)',
      description: 'Công việc nghiên cứu, báo cáo chuyên đề về một lĩnh vực chuyên môn cụ thể; phát sinh tình huống tương đối phức tạp, chưa có quy định hướng dẫn cụ thể, đòi hỏi chuyên môn sâu và tư duy tổng hợp.',
      max_points: 300,
      sort_order: 3
    },
    {
      code: 'N4',
      name: 'Nhóm 4 (N4) - Nghiên cứu, kế hoạch triển khai cấp tỉnh (400 điểm)',
      description: 'Công việc nghiên cứu, Kế hoạch triển khai lĩnh vực chuyên môn có phạm vi áp dụng trên địa bàn tỉnh, phải nghiên cứu nhiều tài liệu, văn bản QPPL. Sản phẩm: Văn bản, Quyết định, kế hoạch triển khai, chương trình hành động cấp tỉnh.',
      max_points: 400,
      sort_order: 4
    },
    {
      code: 'N5',
      name: 'Nhóm 5 (N5) - Văn bản QPPL, chiến lược, liên ngành toàn tỉnh (500 điểm)',
      description: 'Công việc nghiên cứu có tính mới, liên quan nhiều lĩnh vực/ngành, nhiều bên tham gia, phạm vi toàn tỉnh; dự báo, hoạch định chiến lược, chủ trương lớn. Sản phẩm: Nghị quyết, Quyết định QPPL của UBND tỉnh; văn bản tham mưu chủ trương, chính sách, định hướng chiến lược.',
      max_points: 500,
      sort_order: 5
    }
  ];
  const insertGroup = db.prepare(
    'INSERT INTO task_groups (code, name, description, max_points, sort_order) VALUES (?, ?, ?, ?, ?)'
  );
  const groupIds = {};
  for (const g of groups) {
    const res = insertGroup.run(g.code, g.name, g.description, g.max_points, g.sort_order);
    groupIds[g.code] = Number(res.lastInsertRowid);
  }

  // 4. Danh mục công chức thực tế Sở Nội vụ tỉnh Sơn La (từ Tra cứu danh bạ)
  const staffSeed = [
    // Văn phòng Sở (8)
    ['VPS', 'Lường Thúy An', 'Công chức', 'anlt.snv@sonla.gov.vn'],
    ['VPS', 'Nguyễn Thị Thu Hà', 'Công chức', 'hantt.snv@sonla.gov.vn'],
    ['VPS', 'Quàng Thị Kim', 'Công chức', 'kimqt.snv@sonla.gov.vn'],
    ['VPS', 'Nguyễn Tiến Thành', 'Công chức', 'thanhnt.snv@sonla.gov.vn'],
    ['VPS', 'Nguyễn Thị Hòa', 'Công chức', 'hoant.snv@sonla.gov.vn'],
    ['VPS', 'Lò Thị Hường', 'Công chức', 'huonglt.snv@sonla.gov.vn'],
    ['VPS', 'Mùa A Trang', 'Công chức', 'trangma.snv@sonla.gov.vn'],
    ['VPS', 'Nguyễn Văn Thương', 'Công chức', 'thuongnv.snv@sonla.gov.vn'],

    // Phòng Tổ chức cán bộ (10)
    ['TCCB', 'Nguyễn Tú Anh', 'Công chức', 'anhnt.snv@sonla.gov.vn'],
    ['TCCB', 'Vũ Quốc Cường', 'Công chức', 'cuongvq.snv@sonla.gov.vn'],
    ['TCCB', 'Chu Thị Luyến', 'Công chức', 'luyenct.snv@sonla.gov.vn'],
    ['TCCB', 'Lê Anh Văn', 'Công chức', 'vanla.snv@sonla.gov.vn'],
    ['TCCB', 'Lò Thị Ngọc', 'Công chức', 'ngoclt.snv@sonla.gov.vn'],
    ['TCCB', 'Hoàng Văn Nam', 'Công chức', 'namhv.snv@sonla.gov.vn'],
    ['TCCB', 'Lò Đại Dương', 'Công chức', 'duongld.snv@sonla.gov.vn'],
    ['TCCB', 'Nguyễn Thanh Tùng', 'Công chức', 'tungnt.snv@sonla.gov.vn'],
    ['TCCB', 'Lường Thị Hà', 'Công chức', 'halt.snv@sonla.gov.vn'],
    ['TCCB', 'Nguyễn Thúy Sâm', 'Công chức', 'samnt.snv@sonla.gov.vn'],

    // Phòng Xây dựng chính quyền (7)
    ['XDCQ', 'Vũ Ngọc Trung', 'Công chức', 'trungvn.snv@sonla.gov.vn'],
    ['XDCQ', 'Nguyễn Thị Then', 'Công chức', 'thennt.snv@sonla.gov.vn'],
    ['XDCQ', 'Nguyễn Đình Lợi', 'Công chức', 'loind.snv@sonla.gov.vn'],
    ['XDCQ', 'Nguyễn Thành Đại', 'Công chức', 'daint.snv@sonla.gov.vn'],
    ['XDCQ', 'Nguyễn Thị Thanh Hòa', 'Công chức', 'hoantt.snv@sonla.gov.vn'],
    ['XDCQ', 'Nguyễn Thị Thúy', 'Công chức', 'thuynt.snv@sonla.gov.vn'],
    ['XDCQ', 'Phạm Hồng Quân', 'Công chức', 'quanph.snv@sonla.gov.vn'],

    // Phòng Cải cách hành chính (6)
    ['CCHC', 'Nguyễn Thị Thu Hồng', 'Công chức', 'hongnt.snv@sonla.gov.vn'],
    ['CCHC', 'Đỗ Khắc Vinh', 'Công chức', 'vinhdk.snv@sonla.gov.vn'],
    ['CCHC', 'Khúc Thị Thu Hằng', 'Công chức', 'hangktt.snv@sonla.gov.vn'],
    ['CCHC', 'Hoàng Diễm Lệ', 'Công chức', 'lehd.snv@sonla.gov.vn'],
    ['CCHC', 'Phan Thanh Thủy', 'Công chức', 'thuypt.snv@sonla.gov.vn'],
    ['CCHC', 'Quàng Thị Minh Nguyệt', 'Công chức', 'nguyetqtm.snv@sonla.gov.vn'],

    // Phòng Thi đua, khen thưởng (5)
    ['TDKT', 'Phạm Minh Hải', 'Công chức', 'haipm.snv@sonla.gov.vn'],
    ['TDKT', 'Đinh Thùy Vui', 'Công chức', 'vuidt.snv@sonla.gov.vn'],
    ['TDKT', 'Nguyễn Thị Ngọc Hà', 'Công chức', 'hantn.snv@sonla.gov.vn'],
    ['TDKT', 'Hoàng Hương Hà', 'Công chức', 'hahth.snv@sonla.gov.vn'],
    ['TDKT', 'Nguyễn Thị Biển', 'Công chức', 'biennt.snv@sonla.gov.vn'],

    // Phòng Kế hoạch - Tài chính (5)
    ['KHTC', 'Cầm Thị Diện', 'Công chức', 'dienct.snv@sonla.gov.vn'],
    ['KHTC', 'Phạm Thị Vân Anh', 'Công chức', 'anhptv.snv@sonla.gov.vn'],
    ['KHTC', 'Vũ Thị Tuyết Lan', 'Công chức', 'lanvtt.snv@sonla.gov.vn'],
    ['KHTC', 'Nguyễn Thị Khánh Huyền', 'Công chức', 'huyenntk.snv@sonla.gov.vn'],
    ['KHTC', 'Tòng Huy Hoàng', 'Công chức', 'hoangth.snv@sonla.gov.vn'],

    // Phòng Người có công và lao động, việc làm (8)
    ['LDVL', 'Doãn Thị Thu Huyền', 'Công chức', 'huyendtt.snv@sonla.gov.vn'],
    ['LDVL', 'Bùi Ngọc Tư', 'Công chức', 'tubn.snv@sonla.gov.vn'],
    ['LDVL', 'Lê Thị Phương Thúy', 'Công chức', 'thuyltp.snv@sonla.gov.vn'],
    ['LDVL', 'Lê Thị Quí', 'Công chức', 'quilt.snv@sonla.gov.vn'],
    ['LDVL', 'Nguyễn Phương Thảo', 'Công chức', 'thaopt.snv@sonla.gov.vn'],
    ['LDVL', 'Nguyễn Huyền Trang', 'Công chức', 'trangnh.snv@sonla.gov.vn'],
    ['LDVL', 'Đỗ Thanh Lam', 'Công chức', 'lamdt.snv@sonla.gov.vn'],
    ['LDVL', 'Lù Văn Phái', 'Công chức', 'phailv.snv@sonla.gov.vn'],

    // Trung tâm Lưu trữ, việc làm, người có công (các bộ phận trực thuộc theo danh bạ)
    ['TTLTVLNCC', 'Ban Giám đốc Trung tâm', 'Bộ phận trực thuộc', ''],
    ['TTLTVLNCC', 'Phòng Hành chính tổng hợp', 'Bộ phận trực thuộc', ''],
    ['TTLTVLNCC', 'Phòng Dịch vụ việc làm', 'Bộ phận trực thuộc', ''],
    ['TTLTVLNCC', 'Phòng Lưu trữ lịch sử', 'Bộ phận trực thuộc', ''],
    ['TTLTVLNCC', 'Phòng Điều dưỡng người có công', 'Bộ phận trực thuộc', '']
  ];
  const insertStaff = db.prepare(
    'INSERT INTO staff (department_id, full_name, position, email) VALUES (?, ?, ?, ?)'
  );
  const staffIds = {};
  for (const [deptCode, fullName, position, email] of staffSeed) {
    const res = insertStaff.run(deptIds[deptCode], fullName, position, email);
    staffIds[fullName] = Number(res.lastInsertRowid);
  }

  // 5. Cấu hình hệ thống
  db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('agency_name', 'Sở Nội vụ tỉnh Sơn La')").run();
  db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('province_name', 'UBND tỉnh Sơn La')").run();
  db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('version', '1.1.0')").run();

  if (options.skipSampleTasks) return;

  // 6. Dữ liệu nhiệm vụ mẫu ban đầu
  const insertTask = db.prepare(`
    INSERT INTO tasks (
      task_code, title, source_type, task_group_id,
      owner_department_id, created_by_unit_id, created_by_role, created_by_user_id,
      start_date, due_date, no_deadline, status,
      completion_date, result_content, note, confirmation_status, confirmed_at, confirmed_by_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertAssign = db.prepare(`
    INSERT INTO task_assignments (task_id, staff_id, role, task_detail, due_date, is_completed)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertCoordDept = db.prepare(`
    INSERT INTO task_coordinating_departments (task_id, department_id) VALUES (?, ?)
  `);
  const insertLog = db.prepare(`
    INSERT INTO task_logs (task_id, actor_user_id, actor_name, action_type, detail)
    VALUES (?, ?, ?, ?, ?)
  `);

  // Task 1: VPS giao Phòng TCCB chủ trì, phối hợp XDCQ & KHTC
  const t1 = Number(insertTask.run(
    '4512/BNV-CCVC',
    'Tổng hợp báo cáo thống kê số lượng, chất lượng đội ngũ cán bộ, công chức năm 2026 gửi Bộ Nội vụ',
    'bo_nganh_tw', groupIds.N2,
    deptIds.TCCB, deptIds.VPS, 'VPS', userIds.VPS,
    '2026-12-01', '2026-12-28', 0, 'dang_thuc_hien',
    '', 'Đã tổng hợp xong số liệu 75 xã, phường; đang rà soát khối sở, ngành.', '', 'none', '', null
  ).lastInsertRowid);
  insertCoordDept.run(t1, deptIds.XDCQ);
  insertCoordDept.run(t1, deptIds.KHTC);
  insertAssign.run(t1, staffIds['Nguyễn Tú Anh'], 'lead', 'Chủ trì tổng hợp toàn tỉnh', '2026-12-26', 0);
  insertAssign.run(t1, staffIds['Vũ Quốc Cường'], 'coordinator', 'Đối chiếu số liệu khối đơn vị sự nghiệp', '2026-12-24', 0);
  insertLog.run(t1, userIds.VPS, 'Văn phòng Sở', 'create', 'VPS tạo và giao nhiệm vụ cho Phòng Tổ chức cán bộ (Phối hợp: XDCQ, KHTC).');

  // Task 2: VPS giao Phòng XDCQ (UBND tỉnh, quá hạn)
  const t2 = Number(insertTask.run(
    '2980/UBND-TH',
    'Kiểm tra, nghiệm thu hồ sơ điều chỉnh địa giới hành chính cấp xã đợt 2 năm 2026',
    'ubnd_tinh', groupIds.N4,
    deptIds.XDCQ, deptIds.VPS, 'VPS', userIds.VPS,
    '2026-11-01', '2026-12-15', 0, 'qua_han',
    '', 'Đang hoàn thiện biên bản nghiệm thu thực địa.', '', 'none', '', null
  ).lastInsertRowid);
  insertAssign.run(t2, staffIds['Vũ Ngọc Trung'], 'lead', 'Chủ trì nghiệm thu', '2026-12-14', 0);
  insertLog.run(t2, userIds.VPS, 'Văn phòng Sở', 'create', 'VPS giao Phòng Xây dựng chính quyền theo chỉ đạo UBND tỉnh.');

  // Task 3: VPS giao Phòng CCHC (chờ VPS xác nhận)
  const t3 = Number(insertTask.run(
    '118/KH-SNV',
    'Báo cáo định kỳ công tác cải cách hành chính tháng 12/2026 của Sở Nội vụ',
    'so_nganh', groupIds.N2,
    deptIds.CCHC, deptIds.VPS, 'VPS', userIds.VPS,
    '2026-12-05', '2026-12-25', 0, 'cho_xac_nhan',
    '2026-12-20', 'Đã hoàn thành dự thảo Báo cáo số 412/BC-SNV và gửi Văn phòng Sở rà soát.', 'Đề nghị VPS xác nhận hoàn thành.', 'pending', '', null
  ).lastInsertRowid);
  insertAssign.run(t3, staffIds['Nguyễn Thị Thu Hồng'], 'lead', 'Chủ trì báo cáo CCHC', '2026-12-20', 1);
  insertLog.run(t3, userIds.VPS, 'Văn phòng Sở', 'create', 'VPS giao nhiệm vụ báo cáo CCHC tháng 12/2026.');
  insertLog.run(t3, userIds.CCHC, 'Phòng Cải cách hành chính', 'submit_result', 'Gửi kết quả thực hiện (ngày HT: 20/12/2026), chờ VPS xác nhận.');
  db.prepare(`
    INSERT INTO task_confirmations (task_id, action, acted_by_user_id, acted_by_name, note)
    VALUES (?, 'submitted', ?, 'Phòng Cải cách hành chính', 'Đề nghị VPS xác nhận hoàn thành.')
  `).run(t3, userIds.CCHC);

  // Task 4: Nhiệm vụ nội bộ VPS (không thời hạn, có phân công công chức chủ trì + phối hợp)
  const t4 = Number(insertTask.run(
    'NB-VPS-01',
    'Thường trực tiếp nhận, xử lý và luân chuyển văn bản đi - đến trên hệ thống VNPT-iOffice',
    'vps_noi_bo', groupIds.N1,
    deptIds.VPS, deptIds.VPS, 'VPS', userIds.VPS,
    '2026-01-02', '', 1, 'dang_thuc_hien',
    '', 'Thực hiện thường xuyên, đảm bảo luân chuyển 100% văn bản trong ngày.', '', 'none', '', null
  ).lastInsertRowid);
  insertAssign.run(t4, staffIds['Lường Thúy An'], 'lead', 'Văn thư thường trực', '', 0);
  insertAssign.run(t4, staffIds['Nguyễn Thị Thu Hà'], 'coordinator', 'Hỗ trợ rà soát văn bản đi', '', 0);
  insertLog.run(t4, userIds.VPS, 'Văn phòng Sở', 'create', 'Khởi tạo nhiệm vụ nội bộ Văn phòng Sở (không thời hạn).');

  // Task 5: Nhiệm vụ nội bộ Phòng TCCB (VPS KHÔNG ĐƯỢC NHÌN THẤY!)
  const t5 = Number(insertTask.run(
    'NB-TCCB-01',
    'Rà soát hồ sơ nâng bậc lương thường xuyên và trước thời hạn Quý IV/2026 (Nội bộ phòng)',
    'phong_noi_bo', groupIds.N2,
    deptIds.TCCB, deptIds.TCCB, 'DEPARTMENT', userIds.TCCB,
    '2026-12-02', '2026-12-29', 0, 'dang_thuc_hien',
    '', 'Đã thẩm định 18/25 hồ sơ.', '', 'none', '', null
  ).lastInsertRowid);
  insertAssign.run(t5, staffIds['Chu Thị Luyến'], 'lead', 'Rà soát danh sách nâng lương', '2026-12-27', 0);
  insertLog.run(t5, userIds.TCCB, 'Phòng Tổ chức cán bộ', 'create', 'Phòng tự tạo nhiệm vụ nội bộ.');

  // Task 6: Nhiệm vụ VPS giao Phòng TCCB đã được VPS xác nhận hoàn thành đúng hạn
  const t6 = Number(insertTask.run(
    '3210/UBND-NC',
    'Tham mưu Kế hoạch tổ chức kỳ thi tuyển dụng công chức tỉnh Sơn La năm 2026',
    'ubnd_tinh', groupIds.N4,
    deptIds.TCCB, deptIds.VPS, 'VPS', userIds.VPS,
    '2026-11-10', '2026-12-10', 0, 'hoan_thanh',
    '2026-12-08', 'Đã trình UBND tỉnh ban hành Kế hoạch số 289/KH-UBND ngày 08/12/2026.', '', 'approved', '2026-12-09 09:30:00', userIds.VPS
  ).lastInsertRowid);
  insertAssign.run(t6, staffIds['Nguyễn Tú Anh'], 'lead', 'Chủ trì tham mưu kế hoạch', '2026-12-08', 1);
  insertLog.run(t6, userIds.VPS, 'Văn phòng Sở', 'approve', 'VPS xác nhận hoàn thành đúng hạn.');
}

module.exports = {
  initDatabase,
  seedInitialData,
  hashPassword,
  verifyPassword
};
