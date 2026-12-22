'use strict';

const fs = require('node:fs');
const path = require('node:path');

const serverPath = process.argv[2] || 'D:\\KPI v2\\app\\server.js';

if (!fs.existsSync(serverPath)) {
  console.error('[LOI] Khong tim thay tep:', serverPath);
  process.exit(1);
}

let src = fs.readFileSync(serverPath, 'utf8');
const hasCRLF = src.includes('\r\n');
const normalized = src.replace(/\r\n/g, '\n');

if (normalized.includes('const isVpsDirectUpdate = user.role === \'VPS\' && taskRow.created_by_role === \'VPS\';')) {
  console.log('[OK] server.js da duoc cap nhat quyen VPS phan hoi truc tiep truoc do.');
  process.exit(0);
}

const oldBlock = `        // POST /api/tasks/:id/result (Phòng/VPS cập nhật kết quả — TC04 & TC07!)
        if (subAction === 'result' && method === 'POST') {
          if (!canAssignOrUpdateResult(user, taskRow)) {
            return sendJson(res, 403, { error: 'Chỉ đơn vị chủ trì mới được cập nhật kết quả nhiệm vụ này.' });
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
          let nextStatus = taskRow.status;
          let nextConfirmStatus = taskRow.confirmation_status;

          if (completionDate) {
            if (needsConfirm) {
              // TC04: Nhiệm vụ VPS giao -> chuyển chờ VPS xác nhận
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

          db.prepare(\`
            UPDATE tasks
            SET result_content = ?, completion_date = ?, note = ?, status = ?, confirmation_status = ?, updated_at = ?
            WHERE id = ?
          \`).run(resultContent, completionDate, note, nextStatus, nextConfirmStatus, ts, taskId);

          db.prepare(\`
            INSERT INTO task_results (task_id, submitted_by_user_id, submitted_by_name, result_content, completion_date, note)
            VALUES (?, ?, ?, ?, ?, ?)
          \`).run(taskId, user.id, user.display_name, resultContent, completionDate, note);

          if (completionDate && needsConfirm) {
            db.prepare(\`
              INSERT INTO task_confirmations (task_id, action, acted_by_user_id, acted_by_name, note)
              VALUES (?, 'submitted', ?, ?, ?)
            \`).run(taskId, user.id, user.display_name, note || resultContent);
            logTaskAction(taskId, user, 'submit_result', \`Gửi kết quả hoàn thành (ngày \${formatDateVN(completionDate)}) chờ Văn phòng Sở xác nhận.\`);
          } else if (completionDate && !needsConfirm) {
            logTaskAction(taskId, user, 'complete_internal', \`Tự xác nhận hoàn thành nhiệm vụ nội bộ ngày \${formatDateVN(completionDate)}.\`);
          } else {
            logTaskAction(taskId, user, 'update_progress', \`Cập nhật tiến độ: \${resultContent}\`);
          }`;

const newBlock = `        // POST /api/tasks/:id/result (Phòng chủ trì hoặc VPS cập nhật kết quả — TC04 & TC07!)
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

          db.prepare(\`
            UPDATE tasks
            SET result_content = ?, completion_date = ?, note = ?, status = ?, confirmation_status = ?,
                confirmed_at = ?, confirmed_by_user_id = ?, confirmation_note = ?, updated_at = ?
            WHERE id = ?
          \`).run(resultContent, completionDate, note, nextStatus, nextConfirmStatus, nextConfirmedAt, nextConfirmedBy, nextConfirmNote, ts, taskId);

          db.prepare(\`
            INSERT INTO task_results (task_id, submitted_by_user_id, submitted_by_name, result_content, completion_date, note)
            VALUES (?, ?, ?, ?, ?, ?)
          \`).run(taskId, user.id, user.display_name, resultContent, completionDate, note);

          if (vpsAutoApprove) {
            db.prepare(\`
              INSERT INTO task_confirmations (task_id, action, acted_by_user_id, acted_by_name, note)
              VALUES (?, 'approved', ?, ?, ?)
            \`).run(taskId, user.id, user.display_name, nextConfirmNote);
            logTaskAction(taskId, user, 'vps_complete_direct', \`Văn phòng Sở cập nhật kết quả và xác nhận hoàn thành trực tiếp (ngày \${formatDateVN(completionDate)}).\`);
          } else if (completionDate && needsConfirm) {
            db.prepare(\`
              INSERT INTO task_confirmations (task_id, action, acted_by_user_id, acted_by_name, note)
              VALUES (?, 'submitted', ?, ?, ?)
            \`).run(taskId, user.id, user.display_name, note || resultContent);
            logTaskAction(taskId, user, 'submit_result', \`Gửi kết quả hoàn thành (ngày \${formatDateVN(completionDate)}) chờ Văn phòng Sở xác nhận.\`);
          } else if (completionDate && !needsConfirm) {
            logTaskAction(taskId, user, 'complete_internal', \`Tự xác nhận hoàn thành nhiệm vụ nội bộ ngày \${formatDateVN(completionDate)}.\`);
          } else {
            logTaskAction(taskId, user, 'update_progress', \`Cập nhật tiến độ: \${resultContent}\`);
          }`;

if (!normalized.includes(oldBlock)) {
  console.error('[LOI] Khong khop doan ma POST /api/tasks/:id/result trong server.js. Khong co thay doi nao duoc ghi.');
  process.exit(1);
}

const backupPath = `${serverPath}.bak`;
fs.copyFileSync(serverPath, backupPath);
const updated = normalized.replace(oldBlock, newBlock);
fs.writeFileSync(serverPath, hasCRLF ? updated.replace(/\n/g, '\r\n') : updated, 'utf8');
console.log('[OK] Da sao luu:', backupPath);
console.log('[OK] Da cap nhat quyen VPS phan hoi truc tiep (khong can duyet) vao:', serverPath);
