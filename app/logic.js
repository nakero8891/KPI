'use strict';

/**
 * Nghiệp vụ cốt lõi: xử lý ngày lịch, tiến độ, trạng thái, lặp lại tháng/quý
 * Không loại trừ thứ Bảy, Chủ nhật, ngày lễ (theo đặc tả II.3).
 */

function getTodayISO(overrideToday) {
  if (overrideToday && /^\d{4}-\d{2}-\d{2}$/.test(overrideToday)) {
    return overrideToday;
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isValidISO(str) {
  if (!str || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function formatDateVN(iso) {
  if (!isValidISO(iso)) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function diffCalendarDays(fromISO, toISO) {
  if (!isValidISO(fromISO) || !isValidISO(toISO)) return null;
  const [y1, m1, d1] = fromISO.split('-').map(Number);
  const [y2, m2, d2] = toISO.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86400000);
}

/**
 * Cộng số tháng vào ngày ISO, xử lý chuẩn ngày 29/30/31 cuối tháng.
 * VD: 2027-01-31 + 1 tháng -> 2027-02-28
 *     2028-01-31 + 1 tháng -> 2028-02-29
 *     2027-03-15 + 3 tháng -> 2027-06-15
 */
function addMonthsClamp(isoDate, monthsToAdd) {
  if (!isValidISO(isoDate)) return null;
  const [y, m, d] = isoDate.split('-').map(Number);
  const targetTotalMonths = (y * 12 + (m - 1)) + monthsToAdd;
  const targetYear = Math.floor(targetTotalMonths / 12);
  const targetMonthIndex = ((targetTotalMonths % 12) + 12) % 12; // 0..11
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, lastDayOfTargetMonth);
  return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

/**
 * Sinh danh sách ngày hạn hoàn thành cho nhiệm vụ lặp lại.
 * - frequency: 'monthly' (1 tháng) | 'quarterly' (3 tháng)
 * - firstDueDate: ngày hạn kỳ đầu tiên (ISO)
 * - endDate: ngày kết thúc (tùy chọn, ISO)
 * - maxOccurrences: số kỳ tối đa (mặc định: nếu có endDate thì tối đa 60, không có thì 4 kỳ cho quý / 12 kỳ cho tháng)
 */
function generateRecurrenceSchedule({ frequency, firstDueDate, endDate, maxOccurrences }) {
  if (!isValidISO(firstDueDate)) return [];
  const step = frequency === 'quarterly' ? 3 : 1;
  const hasEnd = isValidISO(endDate);
  const limit = Number.isInteger(maxOccurrences) && maxOccurrences > 0
    ? Math.min(maxOccurrences, 60)
    : (hasEnd ? 60 : (frequency === 'quarterly' ? 4 : 12));

  const dates = [];
  for (let i = 0; i < limit; i++) {
    const due = i === 0 ? firstDueDate : addMonthsClamp(firstDueDate, i * step);
    if (hasEnd && due > endDate) break;
    dates.push(due);
  }
  return dates;
}

/**
 * Xác định nhiệm vụ có cần VPS xác nhận hoàn thành không.
 * Theo bảng mục I.2:
 * - UBND tỉnh / Bộ ngành TW / Sở ngành giao thông qua VPS (created_by_role = 'VPS', source_type != 'vps_noi_bo'): CẦN VPS xác nhận
 * - VPS tự giao nhiệm vụ nội bộ (source_type = 'vps_noi_bo'): KHÔNG cần
 * - Phòng tự giao nhiệm vụ nội bộ (created_by_role = 'DEPARTMENT' hoặc source_type = 'phong_noi_bo'): KHÔNG cần
 */
function requiresVpsConfirmation(task) {
  if (!task) return false;
  if (task.created_by_role !== 'VPS') return false;
  if (task.source_type === 'vps_noi_bo' || task.source_type === 'phong_noi_bo') return false;
  if (Number(task.owner_department_id) === Number(task.created_by_unit_id)) return false;
  return true;
}

/**
 * Tính trạng thái hiển thị & thông tin tiến độ theo quy tắc II.2 & II.3.
 * Quy tắc quan trọng:
 * - Nhiệm vụ đã gửi kết quả chờ VPS xác nhận -> giữ trạng thái `cho_xac_nhan`,
 *   KHÔNG chuyển thành `qua_han` chỉ vì VPS chưa duyệt. Hiển thị riêng số ngày chờ xác nhận.
 * - Nhiệm vụ không thời hạn -> không bao giờ báo quá hạn.
 */
function computeTaskRuntimeState(task, todayISO) {
  const today = getTodayISO(todayISO);
  const needsConfirm = requiresVpsConfirmation(task);
  const noDeadline = Boolean(task.no_deadline) || !isValidISO(task.due_date);

  let computedStatus = 'chua_thuc_hien';
  let completionTimeliness = null; // 'dung_han' | 'qua_han' | 'khong_thoi_han'
  let daysRemaining = null;
  let daysOverdue = null;
  let daysEarlyOrLate = null; // >= 0: sớm/đúng hạn, < 0: trễ
  let waitingConfirmDays = null;
  let progressLabel = '';
  let progressTone = 'neutral'; // 'neutral' | 'info' | 'warning' | 'danger' | 'success' | 'pending'

  const isCompleted = needsConfirm
    ? task.confirmation_status === 'approved'
    : Boolean(isValidISO(task.completion_date) || task.status === 'hoan_thanh');

  if (isCompleted) {
    computedStatus = 'hoan_thanh';
    const compDate = isValidISO(task.completion_date) ? task.completion_date : today;
    if (noDeadline) {
      completionTimeliness = 'khong_thoi_han';
      progressLabel = `Hoàn thành (${formatDateVN(compDate)})`;
      progressTone = 'success';
    } else {
      const diff = diffCalendarDays(compDate, task.due_date); // due - comp
      daysEarlyOrLate = diff;
      if (diff >= 0) {
        completionTimeliness = 'dung_han';
        progressLabel = diff === 0
          ? `Đúng hạn (${formatDateVN(compDate)})`
          : `Sớm ${diff} ngày (${formatDateVN(compDate)})`;
        progressTone = 'success';
      } else {
        completionTimeliness = 'qua_han';
        progressLabel = `Hoàn thành trễ ${Math.abs(diff)} ngày (${formatDateVN(compDate)})`;
        progressTone = 'warning';
      }
    }
  } else if (needsConfirm && task.confirmation_status === 'pending') {
    computedStatus = 'cho_xac_nhan';
    const refWait = isValidISO(task.completion_date) ? task.completion_date : today;
    waitingConfirmDays = Math.max(0, diffCalendarDays(refWait, today) || 0);
    progressLabel = waitingConfirmDays === 0
      ? 'Chờ VPS xác nhận (hôm nay)'
      : `Chờ VPS xác nhận (${waitingConfirmDays} ngày)`;
    progressTone = 'pending';
  } else {
    // Chưa hoàn thành & không chờ xác nhận
    if (noDeadline) {
      const hasProgress = Boolean((task.result_content && task.result_content.trim()) || task.lead_staff_id || task.confirmation_status === 'revision_requested');
      computedStatus = hasProgress ? 'dang_thuc_hien' : 'chua_thuc_hien';
      progressLabel = 'Không thời hạn';
      progressTone = 'neutral';
    } else {
      const diff = diffCalendarDays(today, task.due_date); // due - today
      if (diff < 0) {
        computedStatus = 'qua_han';
        daysOverdue = Math.abs(diff);
        progressLabel = `Quá hạn ${daysOverdue} ngày`;
        progressTone = 'danger';
      } else {
        daysRemaining = diff;
        const hasProgress = Boolean((task.result_content && task.result_content.trim()) || task.lead_staff_id || task.confirmation_status === 'revision_requested');
        computedStatus = hasProgress ? 'dang_thuc_hien' : 'chua_thuc_hien';
        if (diff === 0) {
          progressLabel = 'Đến hạn hôm nay';
          progressTone = 'warning';
        } else if (diff <= 3) {
          progressLabel = `Còn ${diff} ngày`;
          progressTone = 'warning';
        } else {
          progressLabel = `Còn ${diff} ngày`;
          progressTone = 'info';
        }
      }
    }
  }

  return {
    requires_vps_confirmation: needsConfirm,
    computed_status: computedStatus,
    completion_timeliness: completionTimeliness,
    days_remaining: daysRemaining,
    days_overdue: daysOverdue,
    days_early_or_late: daysEarlyOrLate,
    waiting_confirm_days: waitingConfirmDays,
    progress_label: progressLabel,
    progress_tone: progressTone
  };
}

module.exports = {
  getTodayISO,
  isValidISO,
  formatDateVN,
  diffCalendarDays,
  addMonthsClamp,
  generateRecurrenceSchedule,
  requiresVpsConfirmation,
  computeTaskRuntimeState
};
