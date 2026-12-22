'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const { initDatabase, seedInitialData, hashPassword, verifyPassword } = require('./db');
const {
  getTodayISO,
  isValidISO,
  formatDateVN,
  addMonthsClamp,
  generateRecurrenceSchedule,
  requiresVpsConfirmation,
  computeTaskRuntimeState
} = require('./logic');
const { handleKpiRoutes } = require('./kpi_routes');

const SOURCE_LABELS = {
  bo_nganh_tw: 'Bộ, ngành TW',
  ubnd_tinh: 'UBND tỉnh',
  so_nganh: 'Sở, ngành giao',
  vps_noi_bo: 'Nội bộ VPS',
  phong_noi_bo: 'Nội bộ phòng'
};

const STATUS_LABELS = {
  chua_thuc_hien: 'Chưa thực hiện',
  dang_thuc_hien: 'Đang thực hiện',
  cho_xac_nhan: 'Chờ VPS xác nhận',
  hoan_thanh: 'Hoàn thành',
  qua_han: 'Quá hạn'
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function nowLocalStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function createAppServer(options = {}) {
  const dbPath = options.dbPath || path.join(__dirname, 'data', 'snv_tasks.db');
  const publicDir = options.publicDir || path.join(__dirname, 'public');
  const db = initDatabase(dbPath);
  seedInitialData(db, {
    defaultPassword: options.defaultPassword || 'Snv@2026',
    skipSampleTasks: Boolean(options.skipSampleTasks)
  });

  // In-memory session store: token -> { userId, createdAt }
  const sessions = new Map();

  function sendJson(res, statusCode, payload, extraHeaders = {}) {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    });
    res.end(body);
  }

  function readJsonBody(req) {
    return new Promise((resolve, reject) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
        if (raw.length > 15 * 1024 * 1024) {
          reject(new Error('PAYLOAD_TOO_LARGE'));
          req.destroy();
        }
      });
      req.on('end', () => {
        if (!raw.trim()) return resolve({});
        try {
          resolve(JSON.parse(raw));
        } catch {
          reject(new Error('INVALID_JSON'));
        }
      });
      req.on('error', reject);
    });
  }

  function parseCookies(req) {
    const header = req.headers.cookie || '';
    const map = {};
    for (const part of header.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
    return map;
  }

  function getAuthUser(req) {
    let token = '';
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else {
      const cookies = parseCookies(req);
      token = cookies.snv_session || '';
    }
    if (!token || !sessions.has(token)) return null;
    const sess = sessions.get(token);
    const user = db.prepare(`
      SELECT u.id, u.username, u.display_name, u.role, u.department_id, u.is_active,
             d.code AS department_code, d.name AS department_name, d.short_name AS department_short_name, d.is_vps
      FROM users u
      JOIN departments d ON d.id = u.department_id
      WHERE u.id = ?
    `).get(sess.userId);
    if (!user || !user.is_active) {
      sessions.delete(token);
      return null;
    }
    return { ...user, token };
  }

  function canViewTask(user, task) {
    if (!user || !task) return false;
    if (user.role === 'VPS') {
      // TC02: VPS chỉ nhìn thấy nhiệm vụ do VPS tạo/giao (gồm nhiệm vụ giao phòng & nội bộ VPS)
      // KHÔNG nhìn thấy nhiệm vụ nội bộ do các phòng tự tạo
      return task.created_by_role === 'VPS';
    }
    // TC13: Mỗi phòng chỉ nhìn thấy nhiệm vụ của chính phòng mình (chủ trì hoặc được giao phối hợp)
    if (Number(task.owner_department_id) === Number(user.department_id)) return true;
    const isCoordDept = db.prepare(
      'SELECT 1 FROM task_coordinating_departments WHERE task_id = ? AND department_id = ?'
    ).get(task.id, user.department_id);
    return Boolean(isCoordDept);
  }

  function canEditOriginalTask(user, task) {
    if (!user || !task) return false;
    if (user.role === 'VPS') {
      return task.created_by_role === 'VPS';
    }
    // TC03: Phòng không được sửa/xóa nội dung nhiệm vụ gốc do VPS giao
    return task.created_by_role === 'DEPARTMENT' && Number(task.owner_department_id) === Number(user.department_id);
  }

  function canAssignOrUpdateResult(user, task) {
    if (!user || !task) return false;
    if (user.role === 'VPS') {
      return task.created_by_role === 'VPS' && Number(task.owner_department_id) === Number(user.department_id);
    }
    return Number(task.owner_department_id) === Number(user.department_id);
  }

  function hydrateTasks(rows, todayISO) {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const placeholders = ids.map(() => '?').join(',');
    const assignments = db.prepare(`
      SELECT a.*, s.full_name, s.position, s.department_id AS staff_department_id
      FROM task_assignments a
      JOIN staff s ON s.id = a.staff_id
      WHERE a.task_id IN (${placeholders})
      ORDER BY CASE a.role WHEN 'lead' THEN 0 ELSE 1 END, a.id ASC
    `).all(...ids);

    const coordDepts = db.prepare(`
      SELECT cd.task_id, d.id, d.code, d.name, d.short_name
      FROM task_coordinating_departments cd
      JOIN departments d ON d.id = cd.department_id
      WHERE cd.task_id IN (${placeholders})
      ORDER BY d.sort_order ASC, d.id ASC
    `).all(...ids);

    const byTask = new Map();
    for (const a of assignments) {
      if (!byTask.has(a.task_id)) byTask.set(a.task_id, []);
      byTask.get(a.task_id).push(a);
    }

    const coordDeptByTask = new Map();
    for (const cd of coordDepts) {
      if (!coordDeptByTask.has(cd.task_id)) coordDeptByTask.set(cd.task_id, []);
      coordDeptByTask.get(cd.task_id).push({ id: cd.id, code: cd.code, name: cd.name, short_name: cd.short_name });
    }

    return rows.map((row) => {
      const list = byTask.get(row.id) || [];
      const lead = list.find((x) => x.role === 'lead') || null;
      const coordinators = list.filter((x) => x.role === 'coordinator');
      const coordinating_departments = coordDeptByTask.get(row.id) || [];
      const runtime = computeTaskRuntimeState({
        ...row,
        lead_staff_id: lead ? lead.staff_id : null
      }, todayISO);
      return {
        ...row,
        no_deadline: Boolean(row.no_deadline),
        lead,
        coordinators,
        coordinating_departments,
        ...runtime
      };
    });
  }

  function queryScopedAndFilteredTasks(user, searchParams) {
    const todayISO = getTodayISO(searchParams.get('today'));
    const progress = searchParams.get('progress') || 'all';
    const periodType = searchParams.get('period_type') || 'all';
    const periodVal = searchParams.get('period_val') || '';
    const yearVal = searchParams.get('year') || '';
    const sourceType = searchParams.get('source_type') || '';
    const departmentIdParam = searchParams.get('department_id') || '';
    const taskGroupIdParam = searchParams.get('task_group_id') || '';
    const confirmationStatusParam = searchParams.get('confirmation_status') || '';
    const keyword = (searchParams.get('keyword') || '').trim().toLowerCase();
    const includeVpsInternal = searchParams.get('include_vps_internal') !== 'false';

    // TC13: Chặn phòng truy vấn dữ liệu phòng khác qua tham số department_id
    if (user.role === 'DEPARTMENT' && departmentIdParam && Number(departmentIdParam) !== Number(user.department_id)) {
      const err = new Error('FORBIDDEN_CROSS_DEPARTMENT');
      err.statusCode = 403;
      throw err;
    }

    const where = [];
    const params = [];

    if (user.role === 'VPS') {
      where.push("t.created_by_role = 'VPS'");
      if (!includeVpsInternal) {
        where.push("t.source_type != 'vps_noi_bo'");
      }
    } else {
      where.push('(t.owner_department_id = ? OR EXISTS (SELECT 1 FROM task_coordinating_departments cd2 WHERE cd2.task_id = t.id AND cd2.department_id = ?))');
      params.push(user.department_id, user.department_id);
    }

    const rawRows = db.prepare(`
      SELECT t.*,
             d.name AS owner_department_name,
             d.short_name AS owner_department_short_name,
             cd.name AS created_by_unit_name,
             g.code AS task_group_code,
             g.name AS task_group_name,
             r.frequency AS recurrence_frequency,
             r.is_active AS recurrence_active,
             cu.display_name AS confirmed_by_name
      FROM tasks t
      JOIN departments d ON d.id = t.owner_department_id
      JOIN departments cd ON cd.id = t.created_by_unit_id
      LEFT JOIN task_groups g ON g.id = t.task_group_id
      LEFT JOIN task_recurrences r ON r.id = t.recurrence_id
      LEFT JOIN users cu ON cu.id = t.confirmed_by_user_id
      WHERE ${where.join(' AND ')}
      ORDER BY t.id DESC
    `).all(...params);

    const hydratedAll = hydrateTasks(rawRows, todayISO);

    // Lọc theo bộ lọc giao diện
    let filtered = hydratedAll.filter((t) => {
      if (sourceType && t.source_type !== sourceType) return false;
      if (user.role === 'VPS' && departmentIdParam && Number(t.owner_department_id) !== Number(departmentIdParam)) return false;
      if (taskGroupIdParam === 'none') { if (t.task_group_id) return false; }
      else if (taskGroupIdParam && Number(t.task_group_id) !== Number(taskGroupIdParam)) return false;
      if (confirmationStatusParam && t.confirmation_status !== confirmationStatusParam) return false;

      // Lọc năm theo dõi và kỳ báo cáo (ưu tiên hạn hoàn thành, nếu không thời hạn thì lấy ngày giao)
      const refDate = isValidISO(t.due_date) ? t.due_date : t.start_date;
      if (isValidISO(refDate)) {
        const [y, m] = refDate.split('-');
        if (yearVal && y !== yearVal) return false;
        if (periodType !== 'all') {
          const monthNum = parseInt(m, 10);
          const quarterNum = Math.ceil(monthNum / 3);
          if (periodType === 'month' && periodVal && monthNum !== parseInt(periodVal, 10)) return false;
          if (periodType === 'quarter' && periodVal && quarterNum !== parseInt(periodVal, 10)) return false;
        }
      }

      if (keyword) {
        const coordNames = (t.coordinators || []).map((c) => c.full_name).join(' ');
        const coordDeptNames = (t.coordinating_departments || []).map((d) => `${d.name} ${d.short_name}`).join(' ');
        const hay = `${t.task_code} ${t.title} ${t.owner_department_name} ${coordDeptNames} ${t.lead ? t.lead.full_name : ''} ${coordNames} ${t.result_content || ''} ${t.note || ''}`.toLowerCase();
        if (!hay.includes(keyword)) return false;
      }

      return true;
    });

    // Tính KPI trên tập đã lọc các tiêu chí thời gian/nguồn/phòng/từ khóa (trước khi lọc tab tiến độ)
    const kpiBase = filtered;
    const kpi = {
      total: kpiBase.length,
      in_progress: kpiBase.filter((t) => t.computed_status !== 'hoan_thanh').length,
      pending_confirm: kpiBase.filter((t) => t.computed_status === 'cho_xac_nhan').length,
      overdue: kpiBase.filter((t) => t.computed_status === 'qua_han').length,
      completed: kpiBase.filter((t) => t.computed_status === 'hoan_thanh').length,
      completed_ontime: kpiBase.filter((t) => t.computed_status === 'hoan_thanh' && t.completion_timeliness !== 'qua_han').length,
      completed_late: kpiBase.filter((t) => t.computed_status === 'hoan_thanh' && t.completion_timeliness === 'qua_han').length
    };
    kpi.completion_rate = kpi.total > 0 ? Math.round((kpi.completed / kpi.total) * 100) : 0;

    // Áp dụng bộ lọc trạng thái/tiến độ
    if (progress === 'chua_hoan_thanh') {
      filtered = filtered.filter((t) => t.computed_status !== 'hoan_thanh');
    } else if (progress === 'da_hoan_thanh') {
      filtered = filtered.filter((t) => t.computed_status === 'hoan_thanh');
    } else if (['chua_thuc_hien', 'dang_thuc_hien', 'cho_xac_nhan', 'qua_han', 'hoan_thanh'].includes(progress)) {
      filtered = filtered.filter((t) => t.computed_status === progress);
    }

    // Sắp xếp: nhiệm vụ có hạn gần nhất lên trước, không thời hạn xuống sau
    filtered.sort((a, b) => {
      const aHasDue = !a.no_deadline && isValidISO(a.due_date);
      const bHasDue = !b.no_deadline && isValidISO(b.due_date);
      if (aHasDue && !bHasDue) return -1;
      if (!aHasDue && bHasDue) return 1;
      if (aHasDue && bHasDue && a.due_date !== b.due_date) {
        return a.due_date.localeCompare(b.due_date);
      }
      return b.id - a.id;
    });

    return { tasks: filtered, kpi, today: todayISO };
  }

  function writeTaskAssignments(taskId, leadStaffId, leadDetail, leadDueDate, coordinators) {
    db.prepare('DELETE FROM task_assignments WHERE task_id = ?').run(taskId);
    const ins = db.prepare(`
      INSERT INTO task_assignments (task_id, staff_id, role, task_detail, due_date, is_completed, completed_date, result_note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    if (leadStaffId) {
      ins.run(taskId, Number(leadStaffId), 'lead', String(leadDetail || '').trim(), isValidISO(leadDueDate) ? leadDueDate : '', 0, '', '');
    }

    const seenCoord = new Set();
    if (Array.isArray(coordinators)) {
      for (const c of coordinators) {
        const sid = Number(c.staff_id);
        if (!sid || sid === Number(leadStaffId) || seenCoord.has(sid)) continue;
        seenCoord.add(sid);
        ins.run(
          taskId,
          sid,
          'coordinator',
          String(c.task_detail || '').trim(),
          isValidISO(c.due_date) ? c.due_date : '',
          c.is_completed ? 1 : 0,
          isValidISO(c.completed_date) ? c.completed_date : '',
          String(c.result_note || '').trim()
        );
      }
    }
  }

  function writeTaskCoordinatingDepartments(taskId, ownerDeptId, coordDeptIds) {
    db.prepare('DELETE FROM task_coordinating_departments WHERE task_id = ?').run(taskId);
    if (!Array.isArray(coordDeptIds) || !coordDeptIds.length) return;
    const ins = db.prepare('INSERT OR IGNORE INTO task_coordinating_departments (task_id, department_id) VALUES (?, ?)');
    const seen = new Set();
    for (const rawId of coordDeptIds) {
      const did = Number(rawId);
      if (!did || did === Number(ownerDeptId) || seen.has(did)) continue;
      const exists = db.prepare('SELECT id FROM departments WHERE id = ? AND is_active = 1').get(did);
      if (!exists) continue;
      seen.add(did);
      ins.run(taskId, did);
    }
  }

  function logTaskAction(taskId, user, actionType, detail) {
    db.prepare(`
      INSERT INTO task_logs (task_id, actor_user_id, actor_name, action_type, detail)
      VALUES (?, ?, ?, ?, ?)
    `).run(taskId, user.id, user.display_name, actionType, detail);
  }

  function serveStatic(req, res, pathname) {
    let relPath = pathname === '/' ? '/index.html' : pathname;
    relPath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(publicDir, relPath);
    if (!fullPath.startsWith(publicDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    });
    fs.createReadStream(fullPath).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = urlObj.pathname;
      const method = req.method.toUpperCase();

      // Static frontend
      if (!pathname.startsWith('/api/')) {
        return serveStatic(req, res, pathname);
      }

      // CORS cho Chrome Extension và môi trường cục bộ / mạng LAN nội bộ
      const origin = req.headers.origin || '';
      if (
        origin &&
        (origin.startsWith('chrome-extension://') ||
          origin.startsWith('moz-extension://') ||
          /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin))
      ) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
      }

      if (method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      // =====================================================================
      // 1. AUTH ENDPOINTS
      // =====================================================================
      if (pathname === '/api/auth/login' && method === 'POST') {
        const body = await readJsonBody(req);
        const username = String(body.username || '').trim().toLowerCase();
        const password = String(body.password || '');
        if (!username || !password) {
          return sendJson(res, 400, { error: 'Vui lòng nhập tên đăng nhập và mật khẩu.' });
        }
        const row = db.prepare(`
          SELECT u.*, d.code AS department_code, d.name AS department_name, d.short_name AS department_short_name, d.is_vps
          FROM users u
          JOIN departments d ON d.id = u.department_id
          WHERE lower(u.username) = ?
        `).get(username);

        if (!row || !verifyPassword(password, row.password_salt, row.password_hash)) {
          return sendJson(res, 401, { error: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
        }
        if (!row.is_active) {
          return sendJson(res, 403, { error: 'Tài khoản đơn vị này đã bị khóa. Vui lòng liên hệ Văn phòng Sở.' });
        }

        const token = crypto.randomBytes(32).toString('hex');
        sessions.set(token, { userId: row.id, createdAt: Date.now() });

        const userOut = {
          id: row.id,
          username: row.username,
          display_name: row.display_name,
          role: row.role,
          department_id: row.department_id,
          department_code: row.department_code,
          department_name: row.department_name,
          department_short_name: row.department_short_name,
          is_vps: Boolean(row.is_vps)
        };
        return sendJson(res, 200, { token, user: userOut }, {
          'Set-Cookie': `snv_session=${token}; HttpOnly; Path=/; SameSite=Lax`
        });
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        const user = getAuthUser(req);
        if (user && user.token) sessions.delete(user.token);
        return sendJson(res, 200, { ok: true }, {
          'Set-Cookie': 'snv_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax'
        });
      }

      // Tất cả endpoint bên dưới yêu cầu đăng nhập
      const user = getAuthUser(req);
      if (!user) {
        return sendJson(res, 401, { error: 'Phiên đăng nhập hết hạn hoặc chưa đăng nhập.' });
      }

      if (pathname === '/api/auth/me' && method === 'GET') {
        const { token, ...safeUser } = user;
        return sendJson(res, 200, { user: { ...safeUser, is_vps: Boolean(safeUser.is_vps) } });
      }

      if (pathname === '/api/auth/change-password' && method === 'POST') {
        const body = await readJsonBody(req);
        const oldPass = String(body.old_password || '');
        const newPass = String(body.new_password || '');
        if (newPass.length < 6) {
          return sendJson(res, 400, { error: 'Mật khẩu mới phải có ít nhất 6 ký tự.' });
        }
        const row = db.prepare('SELECT password_hash, password_salt FROM users WHERE id = ?').get(user.id);
        if (!verifyPassword(oldPass, row.password_salt, row.password_hash)) {
          return sendJson(res, 400, { error: 'Mật khẩu hiện tại không đúng.' });
        }
        const { hash, salt } = hashPassword(newPass);
        db.prepare('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?')
          .run(hash, salt, nowLocalStr(), user.id);
        return sendJson(res, 200, { ok: true });
      }

      // =====================================================================
      // 2. METADATA ENDPOINT
      // =====================================================================
      if (pathname === '/api/meta' && method === 'GET') {
        const departments = db.prepare('SELECT * FROM departments WHERE is_active = 1 ORDER BY sort_order ASC, id ASC').all();
        const task_groups = db.prepare('SELECT * FROM task_groups WHERE is_active = 1 ORDER BY sort_order ASC, id ASC').all();
        const staff = user.role === 'VPS'
          ? db.prepare('SELECT s.*, d.name AS department_name, d.short_name AS department_short_name FROM staff s JOIN departments d ON d.id = s.department_id WHERE s.is_active = 1 ORDER BY d.sort_order ASC, s.full_name ASC').all()
          : db.prepare('SELECT s.*, d.name AS department_name, d.short_name AS department_short_name FROM staff s JOIN departments d ON d.id = s.department_id WHERE s.is_active = 1 AND s.department_id = ? ORDER BY s.full_name ASC').all(user.department_id);

        const { token, ...safeUser } = user;
        return sendJson(res, 200, {
          user: { ...safeUser, is_vps: Boolean(safeUser.is_vps) },
          departments,
          task_groups,
          staff,
          today: getTodayISO()
        });
      }

      // =====================================================================
      // 3. TASKS CRUD, ASSIGNMENTS, RESULTS, CONFIRMATIONS, RECURRENCE, EXCEL
      // =====================================================================
      if (pathname === '/api/tasks/export/excel' && method === 'GET') {
        const { tasks, today } = queryScopedAndFilteredTasks(user, urlObj.searchParams);
        const rowsHtml = tasks.map((t, i) => {
          const leadName = t.lead ? `${t.lead.full_name} (${t.lead.position})` : 'Chưa phân công';
          const coordNames = (t.coordinators || []).map((c) => c.full_name).join('; ');
          const coordDeptNames = (t.coordinating_departments || []).map((d) => d.short_name || d.name).join(', ');
          return `
            <tr>
              <td style="text-align:center;">${i + 1}</td>
              <td>${escapeHtml(t.task_code)}</td>
              <td>${escapeHtml(t.title)}</td>
              <td>${escapeHtml(SOURCE_LABELS[t.source_type] || t.source_type)}</td>
              <td>${escapeHtml(t.owner_department_name)}</td>
              <td>${escapeHtml(coordDeptNames)}</td>
              <td>${escapeHtml(leadName)}</td>
              <td>${escapeHtml(coordNames)}</td>
              <td style="text-align:center;">${escapeHtml(formatDateVN(t.start_date))}</td>
              <td style="text-align:center;">${t.no_deadline ? 'Không thời hạn' : escapeHtml(formatDateVN(t.due_date))}</td>
              <td style="text-align:center;">${escapeHtml(t.progress_label)}</td>
              <td style="text-align:center;">${escapeHtml(STATUS_LABELS[t.computed_status] || t.computed_status)}</td>
              <td>${escapeHtml(t.result_content || '')}</td>
              <td style="text-align:center;">${t.completion_date ? escapeHtml(formatDateVN(t.completion_date)) : ''}</td>
              <td>${escapeHtml(t.note || '')}</td>
            </tr>`;
        }).join('');

        const html = `
          <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
          <head><meta charset="UTF-8"></head>
          <body>
            <h3 style="text-align:center;">UBND TỈNH SƠN LA - SỞ NỘI VỤ</h3>
            <h2 style="text-align:center;">BÁO CÁO TÌNH HÌNH THỰC HIỆN NHIỆM VỤ (${escapeHtml(user.department_name)})</h2>
            <p style="text-align:center;">Ngày xuất báo cáo: ${formatDateVN(today)} — Tổng số: ${tasks.length} nhiệm vụ</p>
            <table border="1" cellpadding="5" cellspacing="0">
              <thead>
                <tr style="background-color:#d9e1f2; font-weight:bold;">
                  <th>STT</th><th>Số, ký hiệu</th><th>Nội dung nhiệm vụ</th><th>Nguồn giao</th>
                  <th>Phòng chủ trì</th><th>Phòng phối hợp</th><th>Người thực hiện</th><th>Người phối hợp</th>
                  <th>Ngày giao</th><th>Hạn hoàn thành</th><th>Tiến độ</th><th>Trạng thái</th>
                  <th>Kết quả</th><th>Ngày hoàn thành</th><th>Ghi chú</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </body>
          </html>`;

        res.writeHead(200, {
          'Content-Type': 'application/vnd.ms-excel; charset=utf-8',
          'Content-Disposition': `attachment; filename="Bao_cao_Nhiem_vu_${user.department_code}_${today}.xls"`,
          'X-Export-Count': String(tasks.length)
        });
        return res.end('\ufeff' + html);
      }

      if (pathname === '/api/tasks' && method === 'GET') {
        const result = queryScopedAndFilteredTasks(user, urlObj.searchParams);
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/tasks' && method === 'POST') {
        const body = await readJsonBody(req);
        const taskCode = String(body.task_code || '').trim();
        const title = String(body.title || '').trim();
        const startDate = String(body.start_date || getTodayISO()).trim();
        const noDeadline = Boolean(body.no_deadline);
        const dueDate = noDeadline ? '' : String(body.due_date || '').trim();
        const note = String(body.note || '').trim();
        const rawTaskGroupId = body.task_group_id ? Number(body.task_group_id) : null;

        if (!taskCode || !title) {
          return sendJson(res, 400, { error: 'Vui lòng nhập đầy đủ Số, ký hiệu và Nội dung nhiệm vụ.' });
        }
        if (!isValidISO(startDate)) {
          return sendJson(res, 400, { error: 'Ngày giao nhiệm vụ không hợp lệ (YYYY-MM-DD).' });
        }
        if (!noDeadline && !isValidISO(dueDate)) {
          return sendJson(res, 400, { error: 'Hạn hoàn thành không hợp lệ hoặc hãy chọn Không thời hạn.' });
        }

        let sourceType = String(body.source_type || '').trim();
        let ownerDeptId = Number(body.owner_department_id || user.department_id);

        if (user.role === 'VPS') {
          if (!['bo_nganh_tw', 'ubnd_tinh', 'so_nganh', 'vps_noi_bo'].includes(sourceType)) {
            sourceType = 'so_nganh';
          }
          if (sourceType === 'vps_noi_bo') {
            ownerDeptId = user.department_id;
          }
          const deptExists = db.prepare('SELECT id, name FROM departments WHERE id = ? AND is_active = 1').get(ownerDeptId);
          if (!deptExists) {
            return sendJson(res, 400, { error: 'Phòng chủ trì không tồn tại.' });
          }
        } else {
          // Phòng chuyên môn được chọn tất cả nguồn giao (Bộ ngành TW, UBND tỉnh, Sở ngành, Nội bộ phòng) cho nhiệm vụ của chính phòng mình
          if (body.owner_department_id && Number(body.owner_department_id) !== Number(user.department_id)) {
            return sendJson(res, 403, { error: 'Phòng chỉ được tạo nhiệm vụ cho chính đơn vị mình.' });
          }
          if (!['bo_nganh_tw', 'ubnd_tinh', 'so_nganh', 'phong_noi_bo'].includes(sourceType)) {
            sourceType = 'phong_noi_bo';
          }
          ownerDeptId = user.department_id;
        }

        // Phòng nào tự phân loại và phân công phòng đó: VPS không phân loại nhóm nhiệm vụ (PL1) cho phòng khác
        const isOwnDepartment = Number(ownerDeptId) === Number(user.department_id);
        const taskGroupId = isOwnDepartment ? rawTaskGroupId : null;

        const rec = body.recurrence && body.recurrence.enabled ? body.recurrence : null;
        let createdIds = [];
        let recurrenceId = null;

        const insertTaskStmt = db.prepare(`
          INSERT INTO tasks (
            task_code, title, source_type, task_group_id,
            owner_department_id, created_by_unit_id, created_by_role, created_by_user_id,
            parent_task_id, recurrence_id, recurrence_index,
            start_date, due_date, no_deadline, status, note, confirmation_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'none')
        `);

        if (rec) {
          if (noDeadline) {
            return sendJson(res, 400, { error: 'Nhiệm vụ lặp lại bắt buộc phải có hạn hoàn thành kỳ đầu tiên.' });
          }
          const freq = rec.frequency === 'quarterly' ? 'quarterly' : 'monthly';
          const firstDue = isValidISO(rec.first_due_date) ? rec.first_due_date : dueDate;
          const endDate = isValidISO(rec.end_date) ? rec.end_date : '';
          const maxOcc = rec.max_occurrences ? parseInt(rec.max_occurrences, 10) : null;
          const schedule = generateRecurrenceSchedule({
            frequency: freq,
            firstDueDate: firstDue,
            endDate,
            maxOccurrences: maxOcc
          });
          if (!schedule.length) {
            return sendJson(res, 400, { error: 'Không sinh được lịch lặp lại hợp lệ. Vui lòng kiểm tra ngày bắt đầu và ngày kết thúc.' });
          }

          const recRes = db.prepare(`
            INSERT INTO task_recurrences (frequency, start_date, first_due_date, end_date, max_occurrences, is_active, created_by_user_id)
            VALUES (?, ?, ?, ?, ?, 1, ?)
          `).run(freq, startDate, firstDue, endDate, maxOcc, user.id);
          recurrenceId = Number(recRes.lastInsertRowid);

          let rootId = null;
          const stepMonths = freq === 'quarterly' ? 3 : 1;
          const canInlineAssign = Number(ownerDeptId) === Number(user.department_id);
          schedule.forEach((periodDue, idx) => {
            const periodCode = schedule.length > 1 ? `${taskCode}-K${idx + 1}` : taskCode;
            const periodStart = idx === 0 ? startDate : addMonthsClamp(startDate, idx * stepMonths);
            const initStatus = (canInlineAssign && body.lead_staff_id) ? 'dang_thuc_hien' : 'chua_thuc_hien';
            const resIns = insertTaskStmt.run(
              periodCode, title, sourceType, taskGroupId,
              ownerDeptId, user.department_id, user.role, user.id,
              rootId, recurrenceId, idx + 1,
              periodStart, periodDue, 0, initStatus, note
            );
            const tid = Number(resIns.lastInsertRowid);
            if (idx === 0) {
              rootId = tid;
              db.prepare('UPDATE task_recurrences SET root_task_id = ? WHERE id = ?').run(rootId, recurrenceId);
            }
            if (user.role === 'VPS' && sourceType !== 'vps_noi_bo' && Array.isArray(body.coordinating_department_ids)) {
              writeTaskCoordinatingDepartments(tid, ownerDeptId, body.coordinating_department_ids);
            }
            if (Number(ownerDeptId) === Number(user.department_id) && (body.lead_staff_id || (Array.isArray(body.coordinators) && body.coordinators.length))) {
              writeTaskAssignments(tid, body.lead_staff_id, body.lead_detail, body.lead_due_date, body.coordinators);
            }
            logTaskAction(tid, user, 'create', `Tạo nhiệm vụ định kỳ (${freq === 'quarterly' ? 'Quý' : 'Tháng'} - Kỳ ${idx + 1}/${schedule.length}, hạn ${formatDateVN(periodDue)}).`);
            createdIds.push(tid);
          });
        } else {
          const canInlineAssign = Number(ownerDeptId) === Number(user.department_id);
          const initStatus = (canInlineAssign && body.lead_staff_id) ? 'dang_thuc_hien' : 'chua_thuc_hien';
          const resIns = insertTaskStmt.run(
            taskCode, title, sourceType, taskGroupId,
            ownerDeptId, user.department_id, user.role, user.id,
            null, null, null,
            startDate, dueDate, noDeadline ? 1 : 0, initStatus, note
          );
          const tid = Number(resIns.lastInsertRowid);
          if (user.role === 'VPS' && sourceType !== 'vps_noi_bo' && Array.isArray(body.coordinating_department_ids)) {
            writeTaskCoordinatingDepartments(tid, ownerDeptId, body.coordinating_department_ids);
          }
          if (canInlineAssign && (body.lead_staff_id || (Array.isArray(body.coordinators) && body.coordinators.length))) {
            writeTaskAssignments(tid, body.lead_staff_id, body.lead_detail, body.lead_due_date, body.coordinators);
          }
          logTaskAction(tid, user, 'create', `Tạo nhiệm vụ mới (${SOURCE_LABELS[sourceType] || sourceType}).`);
          createdIds.push(tid);
        }

        const createdRows = db.prepare(`
          SELECT t.*, d.name AS owner_department_name, d.short_name AS owner_department_short_name,
                 cd.name AS created_by_unit_name, g.code AS task_group_code, g.name AS task_group_name
          FROM tasks t
          JOIN departments d ON d.id = t.owner_department_id
          JOIN departments cd ON cd.id = t.created_by_unit_id
          LEFT JOIN task_groups g ON g.id = t.task_group_id
          WHERE t.id IN (${createdIds.map(() => '?').join(',')})
          ORDER BY t.id ASC
        `).all(...createdIds);

        const hydrated = hydrateTasks(createdRows);
        return sendJson(res, 201, {
          task: hydrated[0],
          created_tasks: hydrated,
          recurrence_id: recurrenceId
        });
      }

      // Routes matching /api/tasks/:id...
      const taskMatch = pathname.match(/^\/api\/tasks\/(\d+)(?:\/([a-z-]+))?$/);
      if (taskMatch) {
        const taskId = Number(taskMatch[1]);
        const subAction = taskMatch[2] || '';

        const taskRow = db.prepare(`
          SELECT t.*, d.name AS owner_department_name, d.short_name AS owner_department_short_name,
                 cd.name AS created_by_unit_name, g.code AS task_group_code, g.name AS task_group_name,
                 r.frequency AS recurrence_frequency, r.is_active AS recurrence_active,
                 cu.display_name AS confirmed_by_name
          FROM tasks t
          JOIN departments d ON d.id = t.owner_department_id
          JOIN departments cd ON cd.id = t.created_by_unit_id
          LEFT JOIN task_groups g ON g.id = t.task_group_id
          LEFT JOIN task_recurrences r ON r.id = t.recurrence_id
          LEFT JOIN users cu ON cu.id = t.confirmed_by_user_id
          WHERE t.id = ?
        `).get(taskId);

        if (!taskRow) {
          return sendJson(res, 404, { error: 'Không tìm thấy nhiệm vụ.' });
        }

        if (!canViewTask(user, taskRow)) {
          return sendJson(res, 403, { error: 'Bạn không có quyền truy cập nhiệm vụ này.' });
        }

        // GET /api/tasks/:id
        if (!subAction && method === 'GET') {
          const todayISO = getTodayISO(urlObj.searchParams.get('today'));
          const [hydrated] = hydrateTasks([taskRow], todayISO);
          const results = db.prepare('SELECT * FROM task_results WHERE task_id = ? ORDER BY id DESC').all(taskId);
          const confirmations = db.prepare('SELECT * FROM task_confirmations WHERE task_id = ? ORDER BY id DESC').all(taskId);
          const logs = db.prepare('SELECT * FROM task_logs WHERE task_id = ? ORDER BY id DESC').all(taskId);
          const recurrence = taskRow.recurrence_id
            ? db.prepare('SELECT * FROM task_recurrences WHERE id = ?').get(taskRow.recurrence_id)
            : null;
          return sendJson(res, 200, { task: hydrated, results, confirmations, logs, recurrence });
        }

        // PUT /api/tasks/:id (Edit original task — TC03 & TC12!)
        if (!subAction && method === 'PUT') {
          if (!canEditOriginalTask(user, taskRow)) {
            return sendJson(res, 403, { error: 'Phòng không được sửa nội dung nhiệm vụ gốc do Văn phòng Sở giao.' });
          }
          const body = await readJsonBody(req);
          const updateScope = body.update_scope === 'future' ? 'future' : 'single';

          const nextCode = body.task_code !== undefined ? String(body.task_code).trim() : taskRow.task_code;
          const nextTitle = body.title !== undefined ? String(body.title).trim() : taskRow.title;
          const nextNote = body.note !== undefined ? String(body.note).trim() : taskRow.note;
          const nextNoDeadline = body.no_deadline !== undefined ? Boolean(body.no_deadline) : Boolean(taskRow.no_deadline);
          const nextStart = body.start_date !== undefined ? String(body.start_date).trim() : taskRow.start_date;
          const nextDue = nextNoDeadline ? '' : (body.due_date !== undefined ? String(body.due_date).trim() : taskRow.due_date);

          let nextSource = taskRow.source_type;
          let nextOwnerDept = taskRow.owner_department_id;
          if (user.role === 'VPS') {
            if (body.source_type && ['bo_nganh_tw', 'ubnd_tinh', 'so_nganh', 'vps_noi_bo'].includes(body.source_type)) {
              nextSource = body.source_type;
            }
            if (nextSource === 'vps_noi_bo') {
              nextOwnerDept = user.department_id;
            } else if (body.owner_department_id) {
              nextOwnerDept = Number(body.owner_department_id);
            }
          } else {
            if (body.source_type && ['bo_nganh_tw', 'ubnd_tinh', 'so_nganh', 'phong_noi_bo'].includes(body.source_type)) {
              nextSource = body.source_type;
            }
          }

          // Chỉ đơn vị chủ trì mới được phân loại nhóm nhiệm vụ (PL1); VPS không phân loại thay phòng khác
          const isOwnDeptAfterEdit = Number(nextOwnerDept) === Number(user.department_id);
          const ownerDeptChanged = Number(nextOwnerDept) !== Number(taskRow.owner_department_id);
          let nextGroupId = taskRow.task_group_id;
          if (isOwnDeptAfterEdit) {
            if (body.task_group_id !== undefined) { nextGroupId = body.task_group_id ? Number(body.task_group_id) : null; }
          } else if (ownerDeptChanged) {
            nextGroupId = null;
          }

          if (!nextCode || !nextTitle) {
            return sendJson(res, 400, { error: 'Số, ký hiệu và Nội dung nhiệm vụ không được để trống.' });
          }
          if (!isValidISO(nextStart)) {
            return sendJson(res, 400, { error: 'Ngày giao không hợp lệ.' });
          }
          if (!nextNoDeadline && !isValidISO(nextDue)) {
            return sendJson(res, 400, { error: 'Hạn hoàn thành không hợp lệ.' });
          }

          const ts = nowLocalStr();
          db.prepare(`
            UPDATE tasks
            SET task_code = ?, title = ?, source_type = ?, task_group_id = ?,
                owner_department_id = ?, start_date = ?, due_date = ?, no_deadline = ?,
                note = ?, updated_at = ?
            WHERE id = ?
          `).run(nextCode, nextTitle, nextSource, nextGroupId, nextOwnerDept, nextStart, nextDue, nextNoDeadline ? 1 : 0, nextNote, ts, taskId);

          if (user.role === 'VPS') {
            if (nextSource === 'vps_noi_bo') {
              writeTaskCoordinatingDepartments(taskId, nextOwnerDept, []);
            } else if (Array.isArray(body.coordinating_department_ids)) {
              writeTaskCoordinatingDepartments(taskId, nextOwnerDept, body.coordinating_department_ids);
            }
          }
          if (Number(nextOwnerDept) === Number(user.department_id) && (body.lead_staff_id !== undefined || body.coordinators !== undefined)) {
            writeTaskAssignments(taskId, body.lead_staff_id, body.lead_detail, body.lead_due_date, body.coordinators);
            if (body.lead_staff_id && taskRow.status === 'chua_thuc_hien') {
              db.prepare("UPDATE tasks SET status = 'dang_thuc_hien', updated_at = ? WHERE id = ?").run(ts, taskId);
            }
          }
          logTaskAction(taskId, user, 'edit', `Cập nhật thông tin nhiệm vụ (${updateScope === 'future' ? 'áp dụng cả các kỳ tương lai' : 'riêng kỳ này'}).`);

          let updatedFutureCount = 0;
          if (updateScope === 'future' && taskRow.recurrence_id) {
            // TC12: Chỉ cập nhật các kỳ tương lai CHƯA hoàn thành và có recurrence_index > kỳ hiện tại (KHÔNG chạm kỳ cũ / kỳ đã hoàn thành!)
            const futureRows = db.prepare(`
              SELECT id FROM tasks
              WHERE recurrence_id = ?
                AND recurrence_index > ?
                AND status != 'hoan_thanh'
                AND confirmation_status != 'approved'
                AND (completion_date IS NULL OR completion_date = '')
            `).all(taskRow.recurrence_id, taskRow.recurrence_index || 0);

            const updFuture = db.prepare(`
              UPDATE tasks
              SET title = ?, source_type = ?, task_group_id = ?, owner_department_id = ?, note = ?, updated_at = ?
              WHERE id = ?
            `);
            for (const fr of futureRows) {
              updFuture.run(nextTitle, nextSource, nextGroupId, nextOwnerDept, nextNote, ts, fr.id);
              if (user.role === 'VPS' && Array.isArray(body.coordinating_department_ids)) {
                writeTaskCoordinatingDepartments(fr.id, nextOwnerDept, nextSource === 'vps_noi_bo' ? [] : body.coordinating_department_ids);
              }
              logTaskAction(fr.id, user, 'edit_future', 'Tự động cập nhật nội dung từ nhiệm vụ gốc định kỳ.');
              updatedFutureCount++;
            }
          }

          const fresh = db.prepare(`
            SELECT t.*, d.name AS owner_department_name, d.short_name AS owner_department_short_name,
                   cd.name AS created_by_unit_name, g.code AS task_group_code, g.name AS task_group_name
            FROM tasks t
            JOIN departments d ON d.id = t.owner_department_id
            JOIN departments cd ON cd.id = t.created_by_unit_id
            LEFT JOIN task_groups g ON g.id = t.task_group_id
            WHERE t.id = ?
          `).get(taskId);
          return sendJson(res, 200, { task: hydrateTasks([fresh])[0], updated_future_count: updatedFutureCount });
        }

        // DELETE /api/tasks/:id (TC03)
        if (!subAction && method === 'DELETE') {
          if (!canEditOriginalTask(user, taskRow)) {
            return sendJson(res, 403, { error: 'Bạn không có quyền xóa nhiệm vụ do Văn phòng Sở giao.' });
          }
          db.prepare('DELETE FROM tasks WHERE id = ?').run(taskId);
          return sendJson(res, 200, { ok: true, deleted_id: taskId });
        }

        // POST /api/tasks/:id/stop-recurrence
        if (subAction === 'stop-recurrence' && method === 'POST') {
          if (!canEditOriginalTask(user, taskRow)) {
            return sendJson(res, 403, { error: 'Bạn không có quyền dừng lặp nhiệm vụ này.' });
          }
          if (!taskRow.recurrence_id) {
            return sendJson(res, 400, { error: 'Nhiệm vụ này không thuộc chuỗi lặp lại.' });
          }
          db.prepare('UPDATE task_recurrences SET is_active = 0, updated_at = ? WHERE id = ?')
            .run(nowLocalStr(), taskRow.recurrence_id);
          logTaskAction(taskId, user, 'stop_recurrence', 'Đã ngừng lặp lại chuỗi nhiệm vụ định kỳ (giữ nguyên các kỳ đã phát sinh).');
          return sendJson(res, 200, { ok: true });
        }

        // POST /api/tasks/:id/clone
        if (subAction === 'clone' && method === 'POST') {
          const body = await readJsonBody(req);
          const shiftMonths = Number(body.shift_months || 0);
          const newStart = isValidISO(body.start_date) ? body.start_date : getTodayISO();
          const newNoDeadline = body.no_deadline !== undefined ? Boolean(body.no_deadline) : Boolean(taskRow.no_deadline);
          let newDue = '';
          if (!newNoDeadline) {
            if (isValidISO(body.due_date)) {
              newDue = body.due_date;
            } else if (isValidISO(taskRow.due_date)) {
              newDue = shiftMonths > 0 ? addMonthsClamp(taskRow.due_date, shiftMonths) : taskRow.due_date;
            } else {
              newDue = addMonthsClamp(newStart, shiftMonths || 1);
            }
          }
          const newCode = String(body.task_code || `${taskRow.task_code}-NB`).trim();
          const newTitle = String(body.title || taskRow.title).trim();
          const newSource = user.role === 'VPS'
            ? taskRow.source_type
            : (taskRow.source_type === 'vps_noi_bo' ? 'phong_noi_bo' : taskRow.source_type);
          const newOwner = user.role === 'VPS' ? (body.owner_department_id ? Number(body.owner_department_id) : taskRow.owner_department_id) : user.department_id;

          const origCoordDepts = (user.role === 'VPS' && newSource !== 'vps_noi_bo')
            ? db.prepare('SELECT department_id FROM task_coordinating_departments WHERE task_id = ?').all(taskId).map((r) => r.department_id)
            : [];
          const sameOwner = Number(newOwner) === Number(taskRow.owner_department_id) && Number(newOwner) === Number(user.department_id);
          const clonedTaskGroupId = Number(newOwner) === Number(user.department_id) ? taskRow.task_group_id : null;
          const origAssignments = sameOwner
            ? db.prepare('SELECT staff_id, role, task_detail, due_date FROM task_assignments WHERE task_id = ?').all(taskId)
            : [];
          const origLead = origAssignments.find((a) => a.role === 'lead') || null;
          const origCoords = origAssignments.filter((a) => a.role === 'coordinator').map((a) => ({
            staff_id: a.staff_id,
            task_detail: a.task_detail || '',
            due_date: '',
            is_completed: false
          }));

          const insertCloneStmt = db.prepare(`
            INSERT INTO tasks (
              task_code, title, source_type, task_group_id,
              owner_department_id, created_by_unit_id, created_by_role, created_by_user_id,
              parent_task_id, recurrence_id, recurrence_index,
              start_date, due_date, no_deadline, status, note, confirmation_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'none')
          `);

          const rec = body.recurrence && body.recurrence.enabled ? body.recurrence : null;
          const createdIds = [];

          if (rec) {
            if (newNoDeadline || !isValidISO(newDue)) {
              return sendJson(res, 400, { error: 'Nhân bản lặp lại bắt buộc phải có hạn hoàn thành kỳ đầu tiên.' });
            }
            const freq = rec.frequency === 'quarterly' ? 'quarterly' : 'monthly';
            const firstDue = isValidISO(rec.first_due_date) ? rec.first_due_date : newDue;
            const endDate = isValidISO(rec.end_date) ? rec.end_date : '';
            const maxOcc = rec.max_occurrences ? parseInt(rec.max_occurrences, 10) : null;
            const schedule = generateRecurrenceSchedule({
              frequency: freq,
              firstDueDate: firstDue,
              endDate,
              maxOccurrences: maxOcc
            });
            if (!schedule.length) {
              return sendJson(res, 400, { error: 'Không sinh được lịch lặp lại hợp lệ. Vui lòng kiểm tra hạn hoàn thành và ngày kết thúc.' });
            }
            const recRes = db.prepare(`
              INSERT INTO task_recurrences (frequency, start_date, first_due_date, end_date, max_occurrences, is_active, created_by_user_id)
              VALUES (?, ?, ?, ?, ?, 1, ?)
            `).run(freq, newStart, firstDue, endDate, maxOcc, user.id);
            const recurrenceId = Number(recRes.lastInsertRowid);
            const stepMonths = freq === 'quarterly' ? 3 : 1;
            let rootId = null;

            schedule.forEach((periodDue, idx) => {
              const periodCode = schedule.length > 1 ? `${newCode}-K${idx + 1}` : newCode;
              const periodStart = idx === 0 ? newStart : addMonthsClamp(newStart, idx * stepMonths);
              const initStatus = origLead ? 'dang_thuc_hien' : 'chua_thuc_hien';
              const resIns = insertCloneStmt.run(
                periodCode, newTitle, newSource, clonedTaskGroupId,
                newOwner, user.department_id, user.role, user.id,
                idx === 0 ? taskId : rootId, recurrenceId, idx + 1,
                periodStart, periodDue, 0, initStatus, taskRow.note || ''
              );
              const tid = Number(resIns.lastInsertRowid);
              if (idx === 0) {
                rootId = tid;
                db.prepare('UPDATE task_recurrences SET root_task_id = ? WHERE id = ?').run(rootId, recurrenceId);
              }
              if (origCoordDepts.length) writeTaskCoordinatingDepartments(tid, newOwner, origCoordDepts);
              if (origLead || origCoords.length) {
                writeTaskAssignments(tid, origLead ? origLead.staff_id : null, origLead ? origLead.task_detail : '', '', origCoords);
              }
              logTaskAction(tid, user, 'clone', `Nhân bản định kỳ từ [${taskRow.task_code}] (${freq === 'quarterly' ? 'Quý' : 'Tháng'} - Kỳ ${idx + 1}/${schedule.length}, hạn ${formatDateVN(periodDue)}).`);
              createdIds.push(tid);
            });
          } else {
            const initStatus = origLead ? 'dang_thuc_hien' : 'chua_thuc_hien';
            const resIns = insertCloneStmt.run(
              newCode, newTitle, newSource, clonedTaskGroupId,
              newOwner, user.department_id, user.role, user.id,
              taskId, null, null,
              newStart, newDue, newNoDeadline ? 1 : 0, initStatus, taskRow.note || ''
            );
            const newId = Number(resIns.lastInsertRowid);
            if (origCoordDepts.length) writeTaskCoordinatingDepartments(newId, newOwner, origCoordDepts);
            if (origLead || origCoords.length) {
              writeTaskAssignments(newId, origLead ? origLead.staff_id : null, origLead ? origLead.task_detail : '', '', origCoords);
            }
            logTaskAction(newId, user, 'clone', `Nhân bản từ nhiệm vụ [${taskRow.task_code}].`);
            createdIds.push(newId);
          }

          const placeholders = createdIds.map(() => '?').join(',');
          const freshRows = db.prepare(`
            SELECT t.*, d.name AS owner_department_name, d.short_name AS owner_department_short_name,
                   cd.name AS created_by_unit_name, g.code AS task_group_code, g.name AS task_group_name,
                   r.frequency AS recurrence_frequency, r.is_active AS recurrence_active
            FROM tasks t
            JOIN departments d ON d.id = t.owner_department_id
            JOIN departments cd ON cd.id = t.created_by_unit_id
            LEFT JOIN task_groups g ON g.id = t.task_group_id
            LEFT JOIN task_recurrences r ON r.id = t.recurrence_id
            WHERE t.id IN (${placeholders})
            ORDER BY t.id ASC
          `).all(...createdIds);
          const hydrated = hydrateTasks(freshRows);
          return sendJson(res, 201, { task: hydrated[0], created_tasks: hydrated });
        }

        // PUT /api/tasks/:id/assignments (Phòng chủ trì phân công 1 chủ trì + N phối hợp & phân loại nhóm nhiệm vụ PL1 — TC10!)
        if (subAction === 'assignments' && method === 'PUT') {
          if (!canAssignOrUpdateResult(user, taskRow)) {
            return sendJson(res, 403, { error: 'Chỉ đơn vị chủ trì mới được phân công công chức và phân loại nhiệm vụ này.' });
          }
          const body = await readJsonBody(req);
          const leadStaffId = body.lead_staff_id ? Number(body.lead_staff_id) : null;
          const coordinators = Array.isArray(body.coordinators) ? body.coordinators : [];
          const ts = nowLocalStr();

          writeTaskAssignments(taskId, leadStaffId, body.lead_detail, body.lead_due_date, coordinators);
          let groupNote = '';
          if (body.task_group_id !== undefined) {
            const nextGroupId = body.task_group_id ? Number(body.task_group_id) : null;
            db.prepare('UPDATE tasks SET task_group_id = ?, updated_at = ? WHERE id = ?').run(nextGroupId, ts, taskId);
            const grp = nextGroupId ? db.prepare('SELECT code, name FROM task_groups WHERE id = ?').get(nextGroupId) : null;
            groupNote = `; Nhóm: ${grp ? grp.code : 'Chưa phân loại'}`;
          }
          if (leadStaffId && taskRow.status === 'chua_thuc_hien') {
            db.prepare("UPDATE tasks SET status = 'dang_thuc_hien', updated_at = ? WHERE id = ?").run(ts, taskId);
          }

          const leadName = leadStaffId
            ? (db.prepare('SELECT full_name FROM staff WHERE id = ?').get(leadStaffId)?.full_name || `#${leadStaffId}`)
            : 'Chưa phân công';
          logTaskAction(taskId, user, 'assign', `Cập nhật phân công: Chủ trì: ${leadName}; Phối hợp: ${coordinators.length} công chức${groupNote}.`);

          const freshRow = db.prepare(`
            SELECT t.*, d.name AS owner_department_name, d.short_name AS owner_department_short_name,
                   cd.name AS created_by_unit_name, g.code AS task_group_code, g.name AS task_group_name
            FROM tasks t
            JOIN departments d ON d.id = t.owner_department_id
            JOIN departments cd ON cd.id = t.created_by_unit_id
            LEFT JOIN task_groups g ON g.id = t.task_group_id
            WHERE t.id = ?
          `).get(taskId);
          const [hydrated] = hydrateTasks([freshRow || taskRow]);
          return sendJson(res, 200, { task: hydrated });
        }

        // POST /api/tasks/:id/result (Phòng chủ trì hoặc VPS cập nhật kết quả — TC04, TC07 & TC25!)
        if (subAction === 'result' && method === 'POST') {
          const isVpsDirectUpdate = user.role === 'VPS' && taskRow.created_by_role === 'VPS';
          if (!canAssignOrUpdateResult(user, taskRow) && !isVpsDirectUpdate) {
            return sendJson(res, 403, { error: 'Chỉ đơn vị chủ trì hoặc Văn phòng Sở mới được cập nhật kết quả nhiệm vụ này.' });
          }
          const body = await readJsonBody(req);
          const resultContent = String(body.result_content || '').trim();
          const completionDate = String(body.completion_date || '').trim();
          const note = body.note !== undefined ? String(body.note).trim() : (taskRow.note || '');

          if (!resultContent) {
            return sendJson(res, 400, { error: 'Vui lòng nhập nội dung kết quả thực hiện.' });
          }
          if (completionDate && !isValidISO(completionDate)) {
            return sendJson(res, 400, { error: 'Ngày hoàn thành không hợp lệ (YYYY-MM-DD).' });
          }

          const ts = nowLocalStr();
          const needsConfirm = requiresVpsConfirmation(taskRow);
          const vpsAutoApprove = Boolean(completionDate && needsConfirm && user.role === 'VPS');
          let nextStatus = taskRow.status;
          let nextConfirmStatus = taskRow.confirmation_status;
          let nextConfirmedAt = taskRow.confirmed_at || '';
          let nextConfirmedBy = taskRow.confirmed_by_user_id || null;
          let nextConfirmNote = taskRow.confirmation_note || '';

          if (completionDate) {
            if (vpsAutoApprove) {
              // VPS cập nhật kết quả trực tiếp cho đơn vị -> Hoàn thành ngay, không cần duyệt lại
              nextStatus = 'hoan_thanh';
              nextConfirmStatus = 'approved';
              nextConfirmedAt = ts;
              nextConfirmedBy = user.id;
              nextConfirmNote = note || 'Văn phòng Sở cập nhật kết quả và xác nhận hoàn thành trực tiếp.';
            } else if (needsConfirm) {
              // TC04: Phòng gửi kết quả nhiệm vụ VPS giao -> chuyển chờ VPS xác nhận
              nextStatus = 'cho_xac_nhan';
              nextConfirmStatus = 'pending';
            } else {
              // TC07: Nhiệm vụ nội bộ phòng hoặc nội bộ VPS -> tự hoàn thành, không cần VPS xác nhận
              nextStatus = 'hoan_thanh';
              nextConfirmStatus = 'none';
            }
          } else {
            nextStatus = 'dang_thuc_hien';
            if (nextConfirmStatus === 'pending') nextConfirmStatus = 'none';
          }

          db.prepare(`
            UPDATE tasks
            SET result_content = ?, completion_date = ?, note = ?, status = ?, confirmation_status = ?,
                confirmed_at = ?, confirmed_by_user_id = ?, confirmation_note = ?, updated_at = ?
            WHERE id = ?
          `).run(resultContent, completionDate, note, nextStatus, nextConfirmStatus, nextConfirmedAt, nextConfirmedBy, nextConfirmNote, ts, taskId);

          db.prepare(`
            INSERT INTO task_results (task_id, submitted_by_user_id, submitted_by_name, result_content, completion_date, note)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(taskId, user.id, user.display_name, resultContent, completionDate, note);

          if (vpsAutoApprove) {
            db.prepare(`
              INSERT INTO task_confirmations (task_id, action, acted_by_user_id, acted_by_name, note)
              VALUES (?, 'approved', ?, ?, ?)
            `).run(taskId, user.id, user.display_name, nextConfirmNote);
            logTaskAction(taskId, user, 'vps_complete_direct', `Văn phòng Sở cập nhật kết quả và xác nhận hoàn thành trực tiếp (ngày ${formatDateVN(completionDate)}).`);
          } else if (completionDate && needsConfirm) {
            db.prepare(`
              INSERT INTO task_confirmations (task_id, action, acted_by_user_id, acted_by_name, note)
              VALUES (?, 'submitted', ?, ?, ?)
            `).run(taskId, user.id, user.display_name, note || resultContent);
            logTaskAction(taskId, user, 'submit_result', `Gửi kết quả hoàn thành (ngày ${formatDateVN(completionDate)}) chờ Văn phòng Sở xác nhận.`);
          } else if (completionDate && !needsConfirm) {
            logTaskAction(taskId, user, 'complete_internal', `Tự xác nhận hoàn thành nhiệm vụ nội bộ ngày ${formatDateVN(completionDate)}.`);
          } else {
            logTaskAction(taskId, user, 'update_progress', `Cập nhật tiến độ: ${resultContent}`);
          }

          const fresh = db.prepare(`
            SELECT t.*, d.name AS owner_department_name, d.short_name AS owner_department_short_name,
                   cd.name AS created_by_unit_name, g.code AS task_group_code, g.name AS task_group_name
            FROM tasks t
            JOIN departments d ON d.id = t.owner_department_id
            JOIN departments cd ON cd.id = t.created_by_unit_id
            LEFT JOIN task_groups g ON g.id = t.task_group_id
            WHERE t.id = ?
          `).get(taskId);
          return sendJson(res, 200, { task: hydrateTasks([fresh])[0] });
        }

        // POST /api/tasks/:id/confirm (VPS xác nhận hoặc yêu cầu bổ sung — TC05, TC06 & TC25!)
        if (subAction === 'confirm' && method === 'POST') {
          if (user.role !== 'VPS') {
            return sendJson(res, 403, { error: 'Chỉ Văn phòng Sở mới có quyền xác nhận kết quả.' });
          }
          if (!requiresVpsConfirmation(taskRow)) {
            return sendJson(res, 400, { error: 'Nhiệm vụ nội bộ không thuộc diện cần Văn phòng Sở xác nhận.' });
          }
          const body = await readJsonBody(req);
          const action = body.action === 'revision_requested' ? 'revision_requested' : 'approved';
          const note = String(body.note || '').trim();
          const hasEditedResult = body.result_content !== undefined;
          const editedResultContent = hasEditedResult ? String(body.result_content || '').trim() : (taskRow.result_content || '');
          const hasEditedCompDate = body.completion_date !== undefined && String(body.completion_date || '').trim() !== '';
          const editedCompDateRaw = hasEditedCompDate ? String(body.completion_date || '').trim() : '';
          if (hasEditedCompDate && !isValidISO(editedCompDateRaw)) {
            return sendJson(res, 400, { error: 'Ngày hoàn thành không hợp lệ (YYYY-MM-DD).' });
          }
          const ts = nowLocalStr();

          if (action === 'approved') {
            // TC05 & TC25: VPS có thể chỉnh sửa nội dung kết quả và ngày hoàn thành ngay khi xác nhận
            const compDate = hasEditedCompDate
              ? editedCompDateRaw
              : (isValidISO(taskRow.completion_date) ? taskRow.completion_date : getTodayISO());
            const finalResultContent = editedResultContent || taskRow.result_content || '';
            const resultChanged = finalResultContent !== (taskRow.result_content || '') || compDate !== (taskRow.completion_date || '');

            db.prepare(`
              UPDATE tasks
              SET status = 'hoan_thanh', confirmation_status = 'approved',
                  result_content = ?, completion_date = ?, confirmed_at = ?, confirmed_by_user_id = ?,
                  confirmation_note = ?, updated_at = ?
              WHERE id = ?
            `).run(finalResultContent, compDate, ts, user.id, note, ts, taskId);

            if (resultChanged && finalResultContent) {
              db.prepare(`
                INSERT INTO task_results (task_id, submitted_by_user_id, submitted_by_name, result_content, completion_date, note)
                VALUES (?, ?, ?, ?, ?, ?)
              `).run(taskId, user.id, user.display_name, finalResultContent, compDate, note || 'VPS chỉnh sửa kết quả khi xác nhận');
            }

            db.prepare(`
              INSERT INTO task_confirmations (task_id, action, acted_by_user_id, acted_by_name, note)
              VALUES (?, 'approved', ?, ?, ?)
            `).run(taskId, user.id, user.display_name, note || 'Xác nhận hoàn thành.');
            logTaskAction(
              taskId,
              user,
              'approve',
              `VPS xác nhận hoàn thành${resultChanged ? ' (có cập nhật nội dung/ngày hoàn thành)' : ''}.${note ? ' Ghi chú: ' + note : ''}`
            );
          } else {
            // TC06 & TC22: Yêu cầu bổ sung hoặc xem xét, trả về nhiệm vụ đã xác nhận hoàn thành
            if (!note) {
              return sendJson(res, 400, { error: 'Vui lòng nhập lý do trả về / nội dung yêu cầu bổ sung.' });
            }
            const wasApproved = taskRow.confirmation_status === 'approved';
            db.prepare(`
              UPDATE tasks
              SET status = 'dang_thuc_hien', confirmation_status = 'revision_requested',
                  confirmed_at = NULL, confirmed_by_user_id = NULL,
                  confirmation_note = ?, updated_at = ?
              WHERE id = ?
            `).run(note, ts, taskId);
            db.prepare(`
              INSERT INTO task_confirmations (task_id, action, acted_by_user_id, acted_by_name, note)
              VALUES (?, 'revision_requested', ?, ?, ?)
            `).run(taskId, user.id, user.display_name, note);
            logTaskAction(
              taskId,
              user,
              'revision_requested',
              wasApproved
                ? `VPS xem xét lại và trả về nhiệm vụ đã xác nhận: ${note}`
                : `VPS yêu cầu bổ sung: ${note}`
            );
          }

          const fresh = db.prepare(`
            SELECT t.*, d.name AS owner_department_name, d.short_name AS owner_department_short_name,
                   cd.name AS created_by_unit_name, g.code AS task_group_code, g.name AS task_group_name,
                   cu.display_name AS confirmed_by_name
            FROM tasks t
            JOIN departments d ON d.id = t.owner_department_id
            JOIN departments cd ON cd.id = t.created_by_unit_id
            LEFT JOIN task_groups g ON g.id = t.task_group_id
            LEFT JOIN users cu ON cu.id = t.confirmed_by_user_id
            WHERE t.id = ?
          `).get(taskId);
          return sendJson(res, 200, { task: hydrateTasks([fresh])[0] });
        }
      }

      // =====================================================================
      // 4. REPORTS & STATISTICS (Tách riêng Chủ trì và Phối hợp — TC10!)
      // =====================================================================
      if (pathname === '/api/reports/summary' && method === 'GET') {
        const { tasks, kpi, today } = queryScopedAndFilteredTasks(user, urlObj.searchParams);

        const byDepartmentMap = new Map();
        const bySourceMap = new Map();
        const byGroupMap = new Map();
        const byStaffMap = new Map();
        const statusBreakdown = { total: 0, done_ontime: 0, done_late: 0, pending_confirm: 0, in_progress: 0, overdue: 0 };
        const byMonth = Array.from({ length: 12 }, (_, idx) => ({
          month: idx + 1,
          label: `T${idx + 1}`,
          total: 0,
          completed: 0,
          overdue: 0,
          in_progress: 0
        }));

        const ensureStaff = (s) => {
          if (!byStaffMap.has(s.staff_id)) {
            byStaffMap.set(s.staff_id, {
              staff_id: s.staff_id,
              full_name: s.full_name,
              position: s.position,
              lead_total: 0,
              lead_completed: 0,
              lead_ontime: 0,
              lead_late: 0,
              lead_overdue: 0,
              coord_total: 0,
              coord_completed: 0
            });
          }
          return byStaffMap.get(s.staff_id);
        };

        for (const t of tasks) {
          // Cơ cấu trạng thái
          statusBreakdown.total++;
          if (t.computed_status === 'hoan_thanh') {
            if (t.completion_timeliness === 'qua_han') statusBreakdown.done_late++;
            else statusBreakdown.done_ontime++;
          } else if (t.computed_status === 'cho_xac_nhan') {
            statusBreakdown.pending_confirm++;
          } else if (t.computed_status === 'qua_han') {
            statusBreakdown.overdue++;
          } else {
            statusBreakdown.in_progress++;
          }

          // Xu hướng theo tháng
          const refDate = isValidISO(t.due_date) ? t.due_date : t.start_date;
          if (isValidISO(refDate)) {
            const mIdx = parseInt(refDate.split('-')[1], 10) - 1;
            if (mIdx >= 0 && mIdx < 12) {
              byMonth[mIdx].total++;
              if (t.computed_status === 'hoan_thanh') byMonth[mIdx].completed++;
              else if (t.computed_status === 'qua_han') byMonth[mIdx].overdue++;
              else byMonth[mIdx].in_progress++;
            }
          }

          // Theo phòng
          if (!byDepartmentMap.has(t.owner_department_id)) {
            byDepartmentMap.set(t.owner_department_id, {
              department_id: t.owner_department_id,
              department_name: t.owner_department_name,
              department_short_name: t.owner_department_short_name || t.owner_department_name,
              total: 0, completed: 0, pending_confirm: 0, overdue: 0, in_progress: 0
            });
          }
          const dm = byDepartmentMap.get(t.owner_department_id);
          dm.total++;
          if (t.computed_status === 'hoan_thanh') dm.completed++;
          else {
            dm.in_progress++;
            if (t.computed_status === 'cho_xac_nhan') dm.pending_confirm++;
            if (t.computed_status === 'qua_han') dm.overdue++;
          }

          // Theo nguồn
          if (!bySourceMap.has(t.source_type)) {
            bySourceMap.set(t.source_type, {
              source_type: t.source_type,
              source_label: SOURCE_LABELS[t.source_type] || t.source_type,
              total: 0, completed: 0, overdue: 0
            });
          }
          const sm = bySourceMap.get(t.source_type);
          sm.total++;
          if (t.computed_status === 'hoan_thanh') sm.completed++;
          if (t.computed_status === 'qua_han') sm.overdue++;

          // Theo nhóm nhiệm vụ PL1
          const grpKey = t.task_group_code || 'CHUA_PL';
          if (!byGroupMap.has(grpKey)) {
            byGroupMap.set(grpKey, {
              group_code: grpKey,
              group_name: t.task_group_name || 'Chưa phân loại PL1',
              total: 0, completed: 0, overdue: 0
            });
          }
          const gm = byGroupMap.get(grpKey);
          gm.total++;
          if (t.computed_status === 'hoan_thanh') gm.completed++;
          if (t.computed_status === 'qua_han') gm.overdue++;

          // Theo công chức: Chủ trì vs Phối hợp tách bạch hoàn toàn (không tính trùng!)
          if (t.lead) {
            const st = ensureStaff(t.lead);
            st.lead_total++;
            if (t.computed_status === 'hoan_thanh') {
              st.lead_completed++;
              if (t.completion_timeliness === 'qua_han') st.lead_late++;
              else st.lead_ontime++;
            } else if (t.computed_status === 'qua_han') {
              st.lead_overdue++;
            }
          }
          for (const c of (t.coordinators || [])) {
            const st = ensureStaff(c);
            st.coord_total++;
            if (c.is_completed) st.coord_completed++;
          }
        }

        const groupOrder = { N1: 1, N2: 2, N3: 3, N4: 4, N5: 5, CHUA_PL: 6 };
        return sendJson(res, 200, {
          today,
          kpi,
          status_breakdown: statusBreakdown,
          by_month: byMonth,
          by_group: Array.from(byGroupMap.values()).sort((a, b) => (groupOrder[a.group_code] || 99) - (groupOrder[b.group_code] || 99)),
          by_department: Array.from(byDepartmentMap.values()).sort((a, b) => b.total - a.total),
          by_source: Array.from(bySourceMap.values()).sort((a, b) => b.total - a.total),
          by_staff: Array.from(byStaffMap.values()).sort((a, b) => (b.lead_total + b.coord_total) - (a.lead_total + a.coord_total))
        });
      }

      // =====================================================================
      // 5. ADMIN ENDPOINTS (CHỈ VĂN PHÒNG SỞ)
      // =====================================================================
      if (pathname.startsWith('/api/admin/')) {
        if (user.role !== 'VPS') {
          return sendJson(res, 403, { error: 'Chỉ tài khoản Văn phòng Sở mới có quyền quản trị hệ thống.' });
        }

        // Users
        if (pathname === '/api/admin/users' && method === 'GET') {
          const rows = db.prepare(`
            SELECT u.id, u.username, u.display_name, u.role, u.department_id, u.is_active, u.created_at,
                   d.code AS department_code, d.name AS department_name
            FROM users u
            JOIN departments d ON d.id = u.department_id
            ORDER BY d.sort_order ASC, u.id ASC
          `).all();
          return sendJson(res, 200, { users: rows });
        }

        if (pathname === '/api/admin/users' && method === 'POST') {
          const body = await readJsonBody(req);
          const username = String(body.username || '').trim().toLowerCase();
          const password = String(body.password || 'Snv@2026');
          const displayName = String(body.display_name || '').trim();
          const role = body.role === 'VPS' ? 'VPS' : 'DEPARTMENT';
          const departmentId = Number(body.department_id);
          if (!username || !displayName || !departmentId) {
            return sendJson(res, 400, { error: 'Thiếu thông tin tài khoản bắt buộc.' });
          }
          const { hash, salt } = hashPassword(password);
          try {
            const resIns = db.prepare(`
              INSERT INTO users (username, password_hash, password_salt, display_name, role, department_id, is_active)
              VALUES (?, ?, ?, ?, ?, ?, 1)
            `).run(username, hash, salt, displayName, role, departmentId);
            return sendJson(res, 201, { id: Number(resIns.lastInsertRowid) });
          } catch (e) {
            return sendJson(res, 409, { error: 'Tên đăng nhập đã tồn tại.' });
          }
        }

        const userIdMatch = pathname.match(/^\/api\/admin\/users\/(\d+)$/);
        if (userIdMatch && method === 'PUT') {
          const uid = Number(userIdMatch[1]);
          const body = await readJsonBody(req);
          const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
          if (!existing) return sendJson(res, 404, { error: 'Không tìm thấy tài khoản.' });
          if (uid === user.id && body.is_active === false) {
            return sendJson(res, 400, { error: 'Không thể tự khóa tài khoản đang đăng nhập.' });
          }
          const displayName = body.display_name !== undefined ? String(body.display_name).trim() : existing.display_name;
          const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;
          const departmentId = body.department_id !== undefined ? Number(body.department_id) : existing.department_id;
          let hash = existing.password_hash;
          let salt = existing.password_salt;
          if (body.new_password && String(body.new_password).length >= 6) {
            const hashed = hashPassword(body.new_password);
            hash = hashed.hash;
            salt = hashed.salt;
          }
          db.prepare(`
            UPDATE users SET display_name = ?, department_id = ?, is_active = ?, password_hash = ?, password_salt = ?, updated_at = ?
            WHERE id = ?
          `).run(displayName, departmentId, isActive, hash, salt, nowLocalStr(), uid);
          return sendJson(res, 200, { ok: true });
        }

        // Departments (Thêm, Sửa, Tạm dừng khi thay đổi cơ cấu tổ chức, Xóa khi chưa phát sinh dữ liệu)
        if (pathname === '/api/admin/departments' && method === 'GET') {
          const targetYear = String(urlObj.searchParams.get('year') || getTodayISO().slice(0, 4)).trim();
          const rows = db.prepare(`
            SELECT d.*,
              (
                SELECT COUNT(DISTINCT t.id)
                FROM tasks t
                WHERE (
                  t.owner_department_id = d.id
                  OR t.created_by_unit_id = d.id
                  OR EXISTS (SELECT 1 FROM task_coordinating_departments cd WHERE cd.task_id = t.id AND cd.department_id = d.id)
                )
                AND (substr(t.start_date, 1, 4) = ? OR substr(t.due_date, 1, 4) = ? OR substr(t.completion_date, 1, 4) = ?)
              ) AS tasks_in_year,
              (
                SELECT COUNT(DISTINCT t.id)
                FROM tasks t
                WHERE t.owner_department_id = d.id
                  OR t.created_by_unit_id = d.id
                  OR EXISTS (SELECT 1 FROM task_coordinating_departments cd WHERE cd.task_id = t.id AND cd.department_id = d.id)
              ) AS total_tasks,
              (SELECT COUNT(*) FROM staff s WHERE s.department_id = d.id) AS staff_count,
              (SELECT COUNT(*) FROM users u WHERE u.department_id = d.id) AS user_count
            FROM departments d
            ORDER BY d.is_active DESC, d.sort_order ASC, d.id ASC
          `).all(targetYear, targetYear, targetYear);
          return sendJson(res, 200, { departments: rows, year: targetYear });
        }
        if (pathname === '/api/admin/departments' && method === 'POST') {
          const body = await readJsonBody(req);
          const code = String(body.code || '').trim().toUpperCase();
          const name = String(body.name || '').trim();
          const shortName = String(body.short_name || code).trim();
          if (!code || !name) return sendJson(res, 400, { error: 'Vui lòng nhập mã và tên phòng.' });
          try {
            const r = db.prepare('INSERT INTO departments (code, name, short_name, is_vps, sort_order) VALUES (?, ?, ?, 0, 99)')
              .run(code, name, shortName);
            return sendJson(res, 201, { id: Number(r.lastInsertRowid) });
          } catch {
            return sendJson(res, 409, { error: 'Mã hoặc tên phòng đã tồn tại.' });
          }
        }
        const deptIdMatch = pathname.match(/^\/api\/admin\/departments\/(\d+)$/);
        if (deptIdMatch && method === 'PUT') {
          const did = Number(deptIdMatch[1]);
          const body = await readJsonBody(req);
          const existing = db.prepare('SELECT * FROM departments WHERE id = ?').get(did);
          if (!existing) return sendJson(res, 404, { error: 'Không tìm thấy phòng.' });
          if (existing.is_vps && body.is_active === false) {
            return sendJson(res, 400, { error: 'Không thể tạm dừng Văn phòng Sở (đơn vị quản trị hệ thống).' });
          }
          const nextCode = body.code !== undefined ? String(body.code).trim().toUpperCase() : existing.code;
          const nextName = body.name !== undefined ? String(body.name).trim() : existing.name;
          const nextShort = body.short_name !== undefined ? String(body.short_name).trim() : existing.short_name;
          if (!nextCode || !nextName) return sendJson(res, 400, { error: 'Mã và tên phòng không được để trống.' });
          try {
            db.prepare('UPDATE departments SET code = ?, name = ?, short_name = ?, is_active = ? WHERE id = ?')
              .run(
                nextCode,
                nextName,
                nextShort || nextCode,
                body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active,
                did
              );
            return sendJson(res, 200, { ok: true });
          } catch {
            return sendJson(res, 409, { error: 'Mã hoặc tên phòng đã tồn tại.' });
          }
        }
        if (deptIdMatch && method === 'DELETE') {
          const did = Number(deptIdMatch[1]);
          const existing = db.prepare('SELECT * FROM departments WHERE id = ?').get(did);
          if (!existing) return sendJson(res, 404, { error: 'Không tìm thấy phòng.' });
          if (existing.is_vps) {
            return sendJson(res, 400, { error: 'Không thể xóa Văn phòng Sở (đơn vị quản trị hệ thống).' });
          }
          const targetYear = String(urlObj.searchParams.get('year') || getTodayISO().slice(0, 4)).trim();
          const inYear = db.prepare(`
            SELECT COUNT(DISTINCT t.id) AS cnt
            FROM tasks t
            WHERE (
              t.owner_department_id = ?
              OR t.created_by_unit_id = ?
              OR EXISTS (SELECT 1 FROM task_coordinating_departments cd WHERE cd.task_id = t.id AND cd.department_id = ?)
            )
            AND (substr(t.start_date, 1, 4) = ? OR substr(t.due_date, 1, 4) = ? OR substr(t.completion_date, 1, 4) = ?)
          `).get(did, did, did, targetYear, targetYear, targetYear).cnt;
          if (inYear > 0) {
            return sendJson(res, 409, {
              error: `Không thể xóa đơn vị "${existing.name}" vì đã phát sinh ${inYear} nhiệm vụ trong năm ${targetYear}. Vui lòng chọn "Tạm dừng" (thay đổi cơ cấu tổ chức) để giữ nguyên lịch sử dữ liệu.`
            });
          }
          const totalTasks = db.prepare(`
            SELECT COUNT(DISTINCT t.id) AS cnt
            FROM tasks t
            WHERE t.owner_department_id = ?
              OR t.created_by_unit_id = ?
              OR EXISTS (SELECT 1 FROM task_coordinating_departments cd WHERE cd.task_id = t.id AND cd.department_id = ?)
          `).get(did, did, did).cnt;
          if (totalTasks > 0) {
            return sendJson(res, 409, {
              error: `Không thể xóa đơn vị "${existing.name}" vì đã có dữ liệu nhiệm vụ lịch sử. Vui lòng chọn "Tạm dừng" để giữ nguyên báo cáo các năm trước.`
            });
          }
          const staffCnt = db.prepare('SELECT COUNT(*) AS cnt FROM staff WHERE department_id = ?').get(did).cnt;
          const userCnt = db.prepare('SELECT COUNT(*) AS cnt FROM users WHERE department_id = ?').get(did).cnt;
          if (staffCnt > 0 || userCnt > 0) {
            return sendJson(res, 409, {
              error: `Không thể xóa đơn vị "${existing.name}" vì vẫn còn ${staffCnt} công chức và ${userCnt} tài khoản thuộc đơn vị. Hãy chuyển/xóa hết hoặc chọn "Tạm dừng".`
            });
          }
          db.prepare('DELETE FROM departments WHERE id = ?').run(did);
          return sendJson(res, 200, { ok: true, deleted_id: did });
        }

        // Staff (Thêm, Sửa, Tạm dừng khi chuyển công tác, Xóa khi không phát sinh nhiệm vụ trong năm)
        if (pathname === '/api/admin/staff' && method === 'GET') {
          const targetYear = String(urlObj.searchParams.get('year') || getTodayISO().slice(0, 4)).trim();
          const rows = db.prepare(`
            SELECT s.*, d.name AS department_name, d.short_name AS department_short_name,
              (
                SELECT COUNT(DISTINCT a.task_id)
                FROM task_assignments a
                JOIN tasks t ON t.id = a.task_id
                WHERE a.staff_id = s.id
                  AND (substr(t.start_date, 1, 4) = ? OR substr(t.due_date, 1, 4) = ? OR substr(t.completion_date, 1, 4) = ?)
              ) AS tasks_in_year,
              (
                SELECT COUNT(DISTINCT a.task_id)
                FROM task_assignments a
                WHERE a.staff_id = s.id
              ) AS total_tasks
            FROM staff s JOIN departments d ON d.id = s.department_id
            ORDER BY s.is_active DESC, d.sort_order ASC, s.full_name ASC
          `).all(targetYear, targetYear, targetYear);
          return sendJson(res, 200, { staff: rows, year: targetYear });
        }
        if (pathname === '/api/admin/staff' && method === 'POST') {
          const body = await readJsonBody(req);
          const fullName = String(body.full_name || '').trim();
          const position = String(body.position || 'Công chức').trim();
          const departmentId = Number(body.department_id);
          if (!fullName || !departmentId) return sendJson(res, 400, { error: 'Vui lòng nhập họ tên và chọn phòng.' });
          const r = db.prepare('INSERT INTO staff (department_id, full_name, position, email) VALUES (?, ?, ?, ?)')
            .run(departmentId, fullName, position, String(body.email || '').trim());
          return sendJson(res, 201, { id: Number(r.lastInsertRowid) });
        }
        const staffIdMatch = pathname.match(/^\/api\/admin\/staff\/(\d+)$/);
        if (staffIdMatch && method === 'PUT') {
          const sid = Number(staffIdMatch[1]);
          const body = await readJsonBody(req);
          const existing = db.prepare('SELECT * FROM staff WHERE id = ?').get(sid);
          if (!existing) return sendJson(res, 404, { error: 'Không tìm thấy công chức.' });
          const nextName = body.full_name !== undefined ? String(body.full_name).trim() : existing.full_name;
          if (!nextName) return sendJson(res, 400, { error: 'Họ và tên công chức không được để trống.' });
          db.prepare('UPDATE staff SET department_id = ?, full_name = ?, position = ?, email = ?, is_active = ? WHERE id = ?')
            .run(
              body.department_id !== undefined ? Number(body.department_id) : existing.department_id,
              nextName,
              body.position !== undefined ? String(body.position).trim() : existing.position,
              body.email !== undefined ? String(body.email).trim() : (existing.email || ''),
              body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active,
              sid
            );
          return sendJson(res, 200, { ok: true });
        }
        if (staffIdMatch && method === 'DELETE') {
          const sid = Number(staffIdMatch[1]);
          const existing = db.prepare('SELECT * FROM staff WHERE id = ?').get(sid);
          if (!existing) return sendJson(res, 404, { error: 'Không tìm thấy công chức.' });
          const targetYear = String(urlObj.searchParams.get('year') || getTodayISO().slice(0, 4)).trim();
          const inYear = db.prepare(`
            SELECT COUNT(DISTINCT a.task_id) AS cnt
            FROM task_assignments a
            JOIN tasks t ON t.id = a.task_id
            WHERE a.staff_id = ?
              AND (substr(t.start_date, 1, 4) = ? OR substr(t.due_date, 1, 4) = ? OR substr(t.completion_date, 1, 4) = ?)
          `).get(sid, targetYear, targetYear, targetYear).cnt;
          if (inYear > 0) {
            return sendJson(res, 409, {
              error: `Không thể xóa công chức "${existing.full_name}" vì đã phát sinh ${inYear} nhiệm vụ trong năm ${targetYear}. Vui lòng chọn "Tạm dừng" (chuyển công tác) để giữ nguyên lịch sử dữ liệu.`
            });
          }
          const totalAssign = db.prepare('SELECT COUNT(*) AS cnt FROM task_assignments WHERE staff_id = ?').get(sid).cnt;
          if (totalAssign > 0) {
            return sendJson(res, 409, {
              error: `Không thể xóa công chức "${existing.full_name}" vì đã có dữ liệu phân công nhiệm vụ lịch sử. Vui lòng chọn "Tạm dừng" để giữ nguyên báo cáo các năm trước.`
            });
          }
          db.prepare('DELETE FROM staff WHERE id = ?').run(sid);
          return sendJson(res, 200, { ok: true, deleted_id: sid });
        }

        // Task groups
        if (pathname === '/api/admin/task-groups' && method === 'GET') {
          return sendJson(res, 200, { task_groups: db.prepare('SELECT * FROM task_groups ORDER BY sort_order ASC, id ASC').all() });
        }
        if (pathname === '/api/admin/task-groups' && method === 'POST') {
          const body = await readJsonBody(req);
          const code = String(body.code || '').trim().toUpperCase();
          const name = String(body.name || '').trim();
          if (!code || !name) return sendJson(res, 400, { error: 'Vui lòng nhập mã và tên nhóm nhiệm vụ.' });
          try {
            const r = db.prepare('INSERT INTO task_groups (code, name, description, sort_order) VALUES (?, ?, ?, 99)')
              .run(code, name, String(body.description || '').trim());
            return sendJson(res, 201, { id: Number(r.lastInsertRowid) });
          } catch {
            return sendJson(res, 409, { error: 'Mã nhóm nhiệm vụ đã tồn tại.' });
          }
        }
        const groupIdMatch = pathname.match(/^\/api\/admin\/task-groups\/(\d+)$/);
        if (groupIdMatch && method === 'PUT') {
          const gid = Number(groupIdMatch[1]);
          const body = await readJsonBody(req);
          const existing = db.prepare('SELECT * FROM task_groups WHERE id = ?').get(gid);
          if (!existing) return sendJson(res, 404, { error: 'Không tìm thấy nhóm nhiệm vụ.' });
          db.prepare('UPDATE task_groups SET name = ?, description = ?, is_active = ? WHERE id = ?')
            .run(
              body.name !== undefined ? String(body.name).trim() : existing.name,
              body.description !== undefined ? String(body.description).trim() : existing.description,
              body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active,
              gid
            );
          return sendJson(res, 200, { ok: true });
        }
      }

      // Phân hệ Phần 2: Đánh giá, xếp loại công chức (30/70 điểm, Import iOffice, Chứng từ kế toán, Mẫu 02/03)
      if (pathname.startsWith('/api/kpi')) {
        const handled = await handleKpiRoutes({
          req, res, pathname, searchParams: urlObj.searchParams, method, user, db, sendJson, readJsonBody, nowLocalStr
        });
        if (handled !== false) return;
      }

      return sendJson(res, 404, { error: 'API endpoint không tồn tại.' });
    } catch (err) {
      if (err && err.statusCode === 403) {
        return sendJson(res, 403, { error: 'Bạn không có quyền truy cập dữ liệu của đơn vị khác.' });
      }
      if (err && err.message === 'INVALID_JSON') {
        return sendJson(res, 400, { error: 'Dữ liệu JSON không hợp lệ.' });
      }
      console.error('[SERVER ERROR]', err);
      return sendJson(res, 500, { error: 'Lỗi hệ thống nội bộ.' });
    }
  });

  return { server, db };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3005);
  const host = process.env.HOST || '127.0.0.1';
  const { server } = createAppServer();
  server.listen(port, host, () => {
    console.log(`He thong Theo doi Nhiem vu - So Noi vu tinh Son La dang chay tai: http://${host}:${port}`);
  });
}

module.exports = { createAppServer };
