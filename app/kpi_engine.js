'use strict';

const GROUP_FACTORS = { N1: 1, N2: 2, N3: 3, N4: 4, N5: 5 };

const COMMON_CRITERIA = [
  {
    group: 'I',
    groupTitle: 'Phẩm chất chính trị, phẩm chất đạo đức, văn hóa thực thi công vụ và ý thức kỷ luật, kỷ cương trong thực thi công vụ',
    groupMax: 10,
    items: [
      { key: 'c1_1', stt: '1', label: 'Phẩm chất chính trị, phẩm chất đạo đức, văn hóa thực thi công vụ', max: 5 },
      { key: 'c1_2', stt: '2', label: 'Ý thức kỷ luật, kỷ cương trong thực thi công vụ', max: 5 }
    ]
  },
  {
    group: 'II',
    groupTitle: 'Năng lực chuyên môn, nghiệp vụ theo yêu cầu của vị trí việc làm; khả năng đáp ứng yêu cầu thực thi nhiệm vụ được giao; tinh thần trách nhiệm trong thực thi công vụ; thái độ phục vụ người dân, doanh nghiệp và khả năng phối hợp với đồng nghiệp',
    groupMax: 10,
    items: [
      { key: 'c2_1', stt: '1', label: 'Năng lực chuyên môn, nghiệp vụ theo yêu cầu của vị trí việc làm', max: 2.5 },
      { key: 'c2_2', stt: '2', label: 'Khả năng đáp ứng yêu cầu thực thi nhiệm vụ được giao thường xuyên, đột xuất', max: 2.5 },
      { key: 'c2_3', stt: '3', label: 'Tinh thần trách nhiệm trong thực thi công vụ', max: 2.5 },
      { key: 'c2_4', stt: '4', label: 'Thái độ phục vụ người dân, doanh nghiệp và khả năng phối hợp với đồng nghiệp', max: 2.5 }
    ]
  },
  {
    group: 'III',
    groupTitle: 'Năng lực đổi mới, sáng tạo, dám nghĩ, dám làm, dám chịu trách nhiệm vì lợi ích chung trong thực thi công vụ',
    groupMax: 10,
    items: [
      { key: 'c3_1', stt: '1', label: 'Có sản phẩm, giải pháp đột phá, sáng tạo đem lại giá trị, hiệu quả thiết thực, tác động tích cực đến kết quả thực hiện nhiệm vụ của cơ quan, tổ chức, đơn vị.', max: 2.5 },
      { key: 'c3_2', stt: '2', label: 'Sẵn sàng tham gia thực hiện nhiệm vụ chính trị đặc biệt quan trọng, nhiệm vụ có tính chất đột xuất, phức tạp hoặc trong điều kiện khó khăn.', max: 2.5 },
      { key: 'c3_3', stt: '3', label: 'Có tinh thần chịu trách nhiệm trước kết quả công việc; chủ động nhận trách nhiệm khi có sai sót và có biện pháp khắc phục rõ ràng, cụ thể.', max: 2.5 },
      { key: 'c3_4', stt: '4', label: 'Chủ động đưa ra quyết định trong phạm vi thẩm quyền, không né tránh; có tinh thần tiên phong trong thực hiện những nhiệm vụ mới.', max: 2.5 }
    ]
  }
];

const OTHER_ENTRY_TYPES = [
  { entry_type: 'accounting_voucher', group_code: 'N2', label: 'Chứng từ kế toán (PL4 - STT 8 & 23, Nhóm 2)', factor: 2 },
  { entry_type: 'group_n1', group_code: 'N1', label: 'Nhiệm vụ khác - Nhóm 1 (N1 - Hệ số 1)', factor: 1 },
  { entry_type: 'group_n2', group_code: 'N2', label: 'Nhiệm vụ khác - Nhóm 2 (N2 - Hệ số 2)', factor: 2 },
  { entry_type: 'group_n3', group_code: 'N3', label: 'Nhiệm vụ khác - Nhóm 3 (N3 - Hệ số 3)', factor: 3 },
  { entry_type: 'group_n4', group_code: 'N4', label: 'Nhiệm vụ khác - Nhóm 4 (N4 - Hệ số 4)', factor: 4 },
  { entry_type: 'group_n5', group_code: 'N5', label: 'Nhiệm vụ khác - Nhóm 5 (N5 - Hệ số 5)', factor: 5 }
];

const RATINGS = [
  'Hoàn thành xuất sắc nhiệm vụ',
  'Hoàn thành tốt nhiệm vụ',
  'Hoàn thành nhiệm vụ',
  'Không hoàn thành nhiệm vụ'
];

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)));
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function vnDateToISO(vnStr) {
  const m = String(vnStr || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return '';
  const dd = m[1].padStart(2, '0');
  const mm = m[2].padStart(2, '0');
  const yyyy = m[3];
  return `${yyyy}-${mm}-${dd}`;
}

function getQuarterFromISO(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return { year: new Date().getFullYear(), quarter: 1 };
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  const quarter = Math.min(4, Math.max(1, Math.ceil(month / 3)));
  return { year, quarter };
}

function getQuarterRange(year, quarter) {
  const y = Number(year);
  const q = Number(quarter);
  const startMonth = (q - 1) * 3 + 1;
  const endMonth = q * 3;
  const endDay = new Date(y, endMonth, 0).getDate();
  return {
    qStart: `${y}-${String(startMonth).padStart(2, '0')}-01`,
    qEnd: `${y}-${String(endMonth).padStart(2, '0')}-${String(endDay).padStart(2, '0')}`
  };
}

function normalizeDocCode(code) {
  return String(code || '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/Đ/g, 'D')
    .replace(/^0+/, '');
}

function normalizeName(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectQualityDefect(title) {
  const raw = String(title || '').replace(/\s+/g, ' ').trim();
  const lower = raw.toLowerCase();

  if (/thay\s+thế\s+bản\s+đã\s+gửi/i.test(lower)) {
    return { isDefect: true, reason: 'Trích yếu có "thay thế bản đã gửi"' };
  }
  if (/bản\s+gửi\s+lại/i.test(lower)) {
    return { isDefect: true, reason: 'Trích yếu có "bản gửi lại"' };
  }
  if (/đính\s+chính/i.test(lower)) {
    return { isDefect: true, reason: 'Văn bản đính chính nội dung đã ban hành' };
  }
  if (/thu\s+hồi\s*,\s*hủy\s+bỏ\s+(quyết\s+định|công\s+văn|thông\s+báo|tờ\s+trình|báo\s+cáo)/i.test(lower)) {
    return { isDefect: true, reason: 'Văn bản thu hồi, hủy bỏ văn bản đã ban hành' };
  }
  // Tránh nhận nhầm "dự thảo Nghị định/Thông tư thay thế Nghị định/Thông tư..."
  const isDraftComment = /tham\s+gia\s+ý\s+kiến|góp\s+ý.*dự\s+thảo/i.test(lower);
  if (!isDraftComment && /thay\s+thế\s+(công\s+văn|thông\s+báo|quyết\s+định|tờ\s+trình|báo\s+cáo|văn\s+bản|số|\d+\/)/i.test(lower)) {
    return { isDefect: true, reason: 'Văn bản thay thế văn bản đã gửi trước đó' };
  }
  return { isDefect: false, reason: '' };
}

const VN_STOPWORDS = new Set([
  've', 'viec', 'cua', 'cac', 'cho', 'voi', 'tai', 'tren', 'duoi', 'trong', 'ngoai',
  'nam', 'ngay', 'thang', 'quy', 'tinh', 'son', 'la', 'so', 'noi', 'vu', 'ubnd',
  'cong', 'van', 'bao', 'cao', 'to', 'trinh', 'quyet', 'dinh', 'ke', 'hoach',
  'thong', 'giay', 'moi', 'phieu', 'du', 'thao', 'vv', 'theo', 'gui', 'ban',
  'hanh', 'thuc', 'hien', 'trien', 'khai', 'chi', 'dao', 'ket', 'qua', 'don', 'vi'
]);

function tokenizeVnText(text) {
  const norm = normalizeName(text);
  if (!norm) return [];
  const tokens = norm.split(' ').filter((w) => w.length >= 2 && !VN_STOPWORDS.has(w) && !/^[0-9]+$/.test(w));
  return Array.from(new Set(tokens));
}

function extractRefDocCodes(title, ownDocCode) {
  const raw = String(title || '');
  const ownNorm = normalizeDocCode(ownDocCode);
  // Hỗ trợ cả dạng 1234/UBND-TH và 32/2026/NQ-HĐND
  const pattern = /\b\d{1,5}(?:\/\d{4})?\s*\/\s*[A-ZĐÀ-Ỹ0-9]+(?:-[A-ZĐÀ-Ỹ0-9]+)*\b/gi;
  const matches = raw.match(pattern) || [];
  const seen = new Set();
  const codes = [];
  for (const m of matches) {
    const cleaned = m.replace(/\s+/g, '');
    const norm = normalizeDocCode(cleaned);
    if (!norm || norm === ownNorm || seen.has(norm)) continue;
    // Tránh nhầm ngày tháng kiểu 19/10/2026
    if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(cleaned)) continue;
    seen.add(norm);
    codes.push(cleaned);
  }
  return codes;
}

function detectRefDocSignals(title, ownDocCode) {
  const raw = String(title || '').replace(/\s+/g, ' ').trim();
  const lower = raw.toLowerCase();
  const refCodes = extractRefDocCodes(raw, ownDocCode);

  const keywordChecks = [
    { re: /phúc\s+đáp/i, label: 'Phúc đáp văn bản' },
    { re: /trả\s+lời\s+(công\s+văn|văn\s+bản|đơn|kiến\s+nghị|đề\s+nghị)/i, label: 'Trả lời văn bản/kiến nghị' },
    { re: /tham\s+gia\s+ý\s+kiến|góp\s+ý\s+(vào\s+)?dự\s+thảo|cho\s+ý\s+kiến\s+đối\s+với/i, label: 'Tham gia ý kiến theo yêu cầu' },
    { re: /theo\s+(công\s+văn|văn\s+bản|tờ\s+trình|quyết\s+định|kế\s+hoạch|thông\s+báo|nghị\s+quyết|chỉ\s+thị|hướng\s+dẫn|đề\s+nghị|yêu\s+cầu|chỉ\s+đạo)/i, label: 'Thực hiện theo văn bản chỉ đạo' },
    { re: /(thực\s+hiện|triển\s+khai)\s+(công\s+văn|văn\s+bản|quyết\s+định|kế\s+hoạch|nghị\s+quyết|chỉ\s+thị|thông\s+báo|chỉ\s+đạo)/i, label: 'Triển khai/thực hiện VB cấp trên' },
    { re: /báo\s+cáo\s+(kết\s+quả\s+thực\s+hiện|tình\s+hình\s+thực\s+hiện|giải\s+trình)/i, label: 'Báo cáo kết quả/giải trình' },
    { re: /thẩm\s+định\s+(hồ\s+sơ|dự\s+toán|kế\s+hoạch|phương\s+án|đề\s+án)/i, label: 'Thẩm định theo đề nghị' }
  ];

  let matchedKeyword = '';
  for (const k of keywordChecks) {
    if (k.re.test(lower)) {
      matchedKeyword = k.label;
      break;
    }
  }

  // Không gắn cờ VB căn cứ chỉ vì dòng trích yếu ghi "thay thế bản đã gửi" mà không có mã khác
  const isOnlyReplaceSelf = detectQualityDefect(raw).isDefect && refCodes.length === 0 && !matchedKeyword;
  const hasRef = !isOnlyReplaceSelf && (refCodes.length > 0 || Boolean(matchedKeyword));

  const reasons = [];
  if (refCodes.length > 0) reasons.push(`Trích dẫn ${refCodes.slice(0, 2).join(', ')}`);
  if (matchedKeyword) reasons.push(matchedKeyword);

  return {
    has_ref_doc: hasRef ? 1 : 0,
    ref_doc_codes: refCodes,
    ref_reason: reasons.join(' • ')
  };
}

function findSuggestedTasksForDoc(doc, candidateTasks) {
  if (!Array.isArray(candidateTasks) || !candidateTasks.length) return [];
  const refCodesNorm = new Set((doc.ref_doc_codes || []).map((c) => normalizeDocCode(c)));
  const titleNormUpper = String(doc.title || '').toUpperCase().replace(/\s+/g, '');
  const docTokens = tokenizeVnText(doc.title);
  const docTokenSet = new Set(docTokens);
  const docStaffId = doc.staff_id ? Number(doc.staff_id) : null;
  const docDateMs = doc.doc_date ? Date.parse(doc.doc_date) : NaN;

  const scored = [];
  for (const t of candidateTasks) {
    let score = 0;
    const reasons = [];

    const taskCodeNorm = normalizeDocCode(t.task_code);
    const exactCodeMatch = Boolean(taskCodeNorm) && (
      refCodesNorm.has(taskCodeNorm) ||
      (taskCodeNorm.length >= 4 && titleNormUpper.includes(taskCodeNorm))
    );
    if (exactCodeMatch) {
      score += 65;
      reasons.push(`Khớp mã VB ${t.task_code}`);
    }

    // Tương đồng từ khóa tiêu đề
    const taskTokens = tokenizeVnText(t.title);
    if (docTokenSet.size > 0 && taskTokens.length > 0) {
      let overlap = 0;
      for (const tk of taskTokens) {
        if (docTokenSet.has(tk)) overlap++;
      }
      const minLen = Math.min(docTokenSet.size, taskTokens.length);
      const ratio = minLen > 0 ? overlap / minLen : 0;
      if (overlap >= 2 && ratio >= 0.25) {
        const kwScore = Math.min(35, Math.round(ratio * 35));
        score += kwScore;
        reasons.push(`Khớp ${overlap} từ khóa`);
      }
    }

    // Khớp công chức chủ trì / phối hợp
    const staffIds = Array.isArray(t.staff_ids) ? t.staff_ids : [];
    if (docStaffId && staffIds.includes(docStaffId)) {
      score += 15;
      reasons.push('Cùng công chức');
    }

    // Ưu tiên nhiệm vụ chưa hoàn thành
    if (t.status !== 'hoan_thanh') {
      score += 10;
    }

    // Gần thời gian ban hành (sau ngày giao <= 120 ngày)
    if (!Number.isNaN(docDateMs) && t.start_date) {
      const startMs = Date.parse(t.start_date);
      if (!Number.isNaN(startMs)) {
        const diffDays = (docDateMs - startMs) / 86400000;
        if (diffDays >= -3 && diffDays <= 120) {
          score += 5;
        } else if (diffDays < -15) {
          score -= 15;
        }
      }
    }

    if (exactCodeMatch || (score >= 30 && reasons.some((r) => r.startsWith('Khớp')))) {
      scored.push({
        id: t.id,
        task_code: t.task_code,
        title: t.title,
        status: t.status,
        start_date: t.start_date,
        due_date: t.due_date,
        no_deadline: t.no_deadline,
        group_code: t.group_code || 'N2',
        score,
        match_reason: reasons.join(' • ')
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || (a.status === 'hoan_thanh' ? 1 : -1));
  return scored.slice(0, 3);
}

function suggestTaskGroup(docCode, title) {
  const code = String(docCode || '').toUpperCase();
  const text = String(title || '').toLowerCase();

  // Nhóm 5: Văn bản QPPL, nghị quyết HĐND, chiến lược, chương trình hành động toàn tỉnh
  if (/(nghị\s+quyết\s+quy\s+phạm|chương\s+trình\s+hành\s+động|chiến\s+lược\s+phát\s+triển|báo\s+cáo\s+đánh\s+giá\s+tác\s+động)/i.test(text) && !/tham\s+gia\s+ý\s+kiến/i.test(text)) {
    return 'N5';
  }
  // Nhóm 4: Đề án, Dự án, Kế hoạch triển khai cấp tỉnh, thẩm định dự toán/kế hoạch đấu thầu, thiết kế kỹ thuật
  if (/(đề\s+án|thiết\s+kế\s+kỹ\s+thuật|thẩm\s+định\s+dự\s+toán|kế\s+hoạch\s+đấu\s+thầu|kế\s+hoạch\s+triển\s+khai)/i.test(text) && !/tham\s+gia\s+ý\s+kiến/i.test(text)) {
    return 'N4';
  }
  // Nhóm 3: Quy chế, Báo cáo sơ kết/tổng kết, Hướng dẫn chuyên môn, Kiểm tra, Tờ trình phê duyệt dự án/chủ trương
  if (/(quy\s+chế\s+|sơ\s+kết|tổng\s+kết|hướng\s+dẫn\s+thực\s+hiện|kết\s+quả\s+kiểm\s+tra|phê\s+duyệt\s+chủ\s+trương|phê\s+duyệt\s+dự\s+toán)/i.test(text) && !/tham\s+gia\s+ý\s+kiến/i.test(text)) {
    return 'N3';
  }
  // Nhóm 1: Giấy mời, giấy đi đường, cử công chức đi học/họp, thông báo nội bộ đơn giản
  if (/\/(GM|GĐĐ)-/i.test(code) || /(giấy\s+mời|giấy\s+đi\s+đường|cử\s+công\s+chức\s+tham\s+dự|cử\s+đầu\s+mối|đăng\s+ký\s+tham\s+dự)/i.test(text)) {
    return 'N1';
  }
  // Mặc định Nhóm 2: Báo cáo định kỳ, Công văn chuyên môn, Quyết định phân bổ/công bố công khai, Thông báo, Tờ trình, Phiếu ý kiến
  return 'N2';
}

function parseIOfficeOutgoingHtml(htmlText) {
  const src = String(htmlText || '');
  const tables = src.match(/<table[\s\S]*?<\/table>/gi) || [];
  let headerDept = '';
  let periodNote = '';
  const docs = [];

  for (const tbl of tables) {
    const trs = tbl.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    const parsedRows = trs.map((tr) => {
      const cells = tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) || [];
      return cells.map((c) => stripTags(c));
    });

    // Tìm bảng dữ liệu chính dựa theo hàng tiêu đề chứa "Số, ký hiệu"
    const headerIdx = parsedRows.findIndex((r) =>
      r.some((c) => /số\s*,?\s*ký\s*hiệu/i.test(c)) && r.some((c) => /trích\s*yếu/i.test(c))
    );

    if (headerIdx === -1) {
      // Bảng tiêu đề đầu trang
      for (const r of parsedRows) {
        const joined = r.join(' ').trim();
        if (!periodNote && /tổng\s+hợp\s+văn\s+bản/i.test(joined)) periodNote = joined;
        if (!headerDept && r[0] && /^(phòng|văn\s+phòng|trung\s+tâm)/i.test(r[0])) headerDept = r[0];
      }
      continue;
    }

    const headerRow = parsedRows[headerIdx].map((h) => h.toLowerCase());
    const colIdx = {
      stt: headerRow.findIndex((h) => /^stt$/i.test(h)),
      doc_code: headerRow.findIndex((h) => /số.*ký\s*hiệu/i.test(h)),
      doc_date: headerRow.findIndex((h) => /ngày\s*tháng/i.test(h)),
      title: headerRow.findIndex((h) => /trích\s*yếu/i.test(h)),
      signer: headerRow.findIndex((h) => /người\s*ký/i.test(h)),
      drafter: headerRow.findIndex((h) => /người\s*soạn/i.test(h)),
      dept: headerRow.findIndex((h) => /phòng\s*ban\s*soạn/i.test(h))
    };

    for (let i = headerIdx + 1; i < parsedRows.length; i++) {
      const r = parsedRows[i];
      if (!r.length) continue;
      const docCode = colIdx.doc_code >= 0 ? (r[colIdx.doc_code] || '').trim() : '';
      const title = colIdx.title >= 0 ? (r[colIdx.title] || '').trim() : '';
      if (!docCode && !title) continue;
      const dateRaw = colIdx.doc_date >= 0 ? (r[colIdx.doc_date] || '').trim() : '';
      const docDateISO = vnDateToISO(dateRaw);
      const { year, quarter } = getQuarterFromISO(docDateISO);
      const drafter = colIdx.drafter >= 0 ? (r[colIdx.drafter] || '').trim() : '';
      const deptRaw = colIdx.dept >= 0 ? (r[colIdx.dept] || '').trim() : headerDept;
      const signer = colIdx.signer >= 0 ? (r[colIdx.signer] || '').trim() : '';
      const defect = detectQualityDefect(title);
      const suggestedGroup = suggestTaskGroup(docCode, title);
      const refSig = detectRefDocSignals(title, docCode);

      docs.push({
        row_index: i - headerIdx,
        doc_code: docCode,
        doc_date: docDateISO,
        doc_date_vn: dateRaw,
        year,
        quarter,
        title,
        signer,
        drafter_name: drafter,
        dept_name_raw: deptRaw,
        task_group_code: suggestedGroup,
        is_quality_defect: defect.isDefect ? 1 : 0,
        quality_defect_count: defect.isDefect ? 1 : 0,
        quality_defect_reason: defect.reason,
        late_count: 0,
        has_ref_doc: refSig.has_ref_doc,
        ref_doc_codes: refSig.ref_doc_codes,
        ref_reason: refSig.ref_reason
      });
    }
  }

  return { headerDept, periodNote, docs };
}

function collectRepliedDocCodes(db) {
  // Thu thập tất cả số ký hiệu văn bản đã phản hồi trong tasks.result_content, task_results.result_content và tasks.task_code
  const texts = [];
  const tRows = db.prepare("SELECT task_code, result_content FROM tasks WHERE result_content != '' OR status = 'hoan_thanh'").all();
  for (const r of tRows) {
    if (r.result_content) texts.push(r.result_content);
  }
  const rRows = db.prepare("SELECT result_content FROM task_results WHERE result_content != ''").all();
  for (const r of rRows) {
    if (r.result_content) texts.push(r.result_content);
  }

  const codeSet = new Set();
  const codePattern = /\b\d{1,5}\s*\/\s*[A-ZĐÀ-Ỹ0-9]+(?:-[A-ZĐÀ-Ỹ0-9]+)*\b/gi;
  for (const t of texts) {
    const matches = String(t).match(codePattern) || [];
    for (const m of matches) {
      codeSet.add(normalizeDocCode(m));
    }
  }
  return codeSet;
}

function computeTaskAssignmentWeight(taskGroupCode, assignments, targetStaffId) {
  const baseFactor = GROUP_FACTORS[taskGroupCode] || 2;
  const target = assignments.find((a) => Number(a.staff_id) === Number(targetStaffId));
  if (!target) return 0;
  if (target.weight_override !== null && target.weight_override !== undefined && Number(target.weight_override) >= 0) {
    return round2(Number(target.weight_override));
  }
  if (assignments.length <= 1) return baseFactor;

  const leads = assignments.filter((a) => a.role === 'lead');
  const coords = assignments.filter((a) => a.role === 'coordinator');
  if (leads.length > 0 && coords.length > 0) {
    if (target.role === 'lead') {
      return round2((baseFactor * 0.6) / leads.length);
    }
    return round2((baseFactor * 0.4) / coords.length);
  }
  return round2(baseFactor / assignments.length);
}

function suggestRatingFromScore({ totalScore, pctQty, pctProgress, exceedRatePct, fixedPriorDefects, specialFlag }) {
  if (specialFlag === 'disciplined' || totalScore < 50) {
    return 'Không hoàn thành nhiệm vụ';
  }
  if (specialFlag === 'under_50_days') {
    return 'Hoàn thành nhiệm vụ';
  }
  if (totalScore >= 90 && pctQty >= 100 && pctProgress >= 100 && Number(exceedRatePct || 0) >= 30 && Number(fixedPriorDefects ?? 1) === 1) {
    return 'Hoàn thành xuất sắc nhiệm vụ';
  }
  if (totalScore >= 70 && pctQty >= 100 && pctProgress >= 100) {
    return 'Hoàn thành tốt nhiệm vụ';
  }
  if (totalScore >= 50) {
    return 'Hoàn thành nhiệm vụ';
  }
  return 'Không hoàn thành nhiệm vụ';
}

function computeStaffQuarterKpi(db, staffId, year, quarter, asOfDateISO) {
  const staff = db.prepare(`
    SELECT s.*, d.code AS department_code, d.name AS department_name, d.short_name AS department_short_name
    FROM staff s
    JOIN departments d ON d.id = s.department_id
    WHERE s.id = ?
  `).get(staffId);
  if (!staff) return null;

  const { qStart, qEnd } = getQuarterRange(year, quarter);
  const cutoffDate = asOfDateISO && asOfDateISO < qEnd ? asOfDateISO : qEnd;

  // 1. NGUỒN 1: NHIỆM VỤ GIAO TRÊN HỆ THỐNG
  const myTaskRows = db.prepare(`
    SELECT t.*, COALESCE(tg.code, 'N2') AS group_code
    FROM tasks t
    JOIN task_assignments ta ON ta.task_id = t.id
    LEFT JOIN task_groups tg ON tg.id = t.task_group_id
    WHERE ta.staff_id = ?
      AND (
        (t.start_date >= ? AND t.start_date <= ?)
        OR (t.due_date != '' AND t.due_date >= ? AND t.due_date <= ?)
      )
    GROUP BY t.id
    ORDER BY t.due_date ASC, t.id ASC
  `).all(staffId, qStart, qEnd, qStart, qEnd);

  const systemTasksIncluded = [];
  const systemTasksDeferred = [];
  let s1Assigned = 0;
  let s1Qty = 0;
  let s1Quality = 0;
  let s1Progress = 0;
  let s1LateCountAuto = 0;

  if (myTaskRows.length > 0) {
    const taskIds = myTaskRows.map((t) => t.id);
    const ph = taskIds.map(() => '?').join(',');
    const allAssigns = db.prepare(`SELECT * FROM task_assignments WHERE task_id IN (${ph})`).all(...taskIds);
    const assignMap = new Map();
    for (const a of allAssigns) {
      if (!assignMap.has(a.task_id)) assignMap.set(a.task_id, []);
      assignMap.get(a.task_id).push(a);
    }

    for (const t of myTaskRows) {
      const isDone = t.status === 'hoan_thanh';
      const hasDeadline = !t.no_deadline && Boolean(t.due_date);
      // Quy tắc 1: Nhiệm vụ chưa hoàn thành nhưng CHƯA đến hạn -> không sử dụng tính điểm
      if (!isDone && (!hasDeadline || t.due_date > cutoffDate)) {
        systemTasksDeferred.push({
          id: t.id,
          task_code: t.task_code,
          title: t.title,
          group_code: t.group_code,
          start_date: t.start_date,
          due_date: t.due_date,
          status: t.status,
          reason: 'Chưa hoàn thành và chưa đến hạn'
        });
        continue;
      }

      const assigns = assignMap.get(t.id) || [];
      const myAssign = assigns.find((a) => Number(a.staff_id) === Number(staffId));
      const weight = computeTaskAssignmentWeight(t.group_code, assigns, staffId);

      s1Assigned += weight;
      let isOnTime = false;
      let isLateDone = false;
      if (isDone) {
        s1Qty += weight;
        s1Quality += weight;
        if (!hasDeadline || (t.completion_date && t.completion_date <= t.due_date)) {
          isOnTime = true;
          s1Progress += weight;
        } else {
          isLateDone = true;
          s1LateCountAuto++;
          // Hoàn thành trễ hạn: trừ 25% điểm tiến độ của SP đó
          s1Progress += weight * 0.75;
        }
      }

      systemTasksIncluded.push({
        id: t.id,
        task_code: t.task_code,
        title: t.title,
        group_code: t.group_code,
        role: myAssign ? myAssign.role : 'lead',
        assignment_id: myAssign ? myAssign.id : null,
        weight_override: myAssign ? myAssign.weight_override : null,
        weight,
        start_date: t.start_date,
        due_date: t.due_date,
        completion_date: t.completion_date,
        status: t.status,
        is_done: isDone,
        is_on_time: isOnTime,
        is_late_done: isLateDone
      });
    }
  }

  // Áp dụng bảng nhập riêng lỗi chất lượng & số lần chậm (1-4 lần) cho nhiệm vụ hệ thống
  const sysAdjs = db.prepare(`
    SELECT * FROM kpi_system_task_adjustments
    WHERE staff_id = ? AND year = ? AND quarter = ?
  `).all(staffId, year, quarter);
  let s1QualityPenalty = 0;
  let s1ExtraLatePenalty = 0;
  for (const adj of sysAdjs) {
    const f = GROUP_FACTORS[adj.group_code] || 1;
    s1QualityPenalty += (adj.quality_defect_1 * 0.25 + adj.quality_defect_2 * 0.5 + adj.quality_defect_3 * 0.75 + adj.quality_defect_4 * 1.0) * f;
    s1ExtraLatePenalty += (adj.late_1 * 0.25 + adj.late_2 * 0.5 + adj.late_3 * 0.75 + adj.late_4 * 1.0) * f;
  }
  s1Quality = Math.max(0, s1Quality - s1QualityPenalty);
  s1Progress = Math.max(0, s1Progress - s1ExtraLatePenalty);

  // 2. NGUỒN 2: VĂN BẢN ĐI TỰ SINH IMPORT TỪ SỔ VĂN BẢN ĐI iOFFICE
  const iofficeDocs = db.prepare(`
    SELECT * FROM kpi_ioffice_docs
    WHERE staff_id = ? AND year = ? AND quarter = ? AND is_excluded = 0
    ORDER BY doc_date ASC, id ASC
  `).all(staffId, year, quarter);

  let s2Assigned = 0;
  let s2Qty = 0;
  let s2Quality = 0;
  let s2Progress = 0;
  let s2DefectDocs = 0;

  for (const d of iofficeDocs) {
    const f = GROUP_FACTORS[d.task_group_code] || 2;
    const defCnt = Math.min(4, Math.max(0, Number(d.quality_defect_count || (d.is_quality_defect ? 1 : 0))));
    const lateCnt = Math.min(4, Math.max(0, Number(d.late_count || 0)));
    if (defCnt > 0) s2DefectDocs++;
    s2Assigned += f;
    s2Qty += f;
    s2Quality += f * Math.max(0, 1 - 0.25 * defCnt);
    s2Progress += f * Math.max(0, 1 - 0.25 * lateCnt);
  }

  // 3. NGUỒN 3: NHIỆM VỤ KHÁC & CHỨNG TỪ KẾ TOÁN
  const otherRows = db.prepare(`
    SELECT * FROM kpi_other_entries
    WHERE staff_id = ? AND year = ? AND quarter = ?
  `).all(staffId, year, quarter);

  let s3Assigned = 0;
  let s3Qty = 0;
  let s3Quality = 0;
  let s3Progress = 0;
  let accountingVoucherCount = 0;

  for (const o of otherRows) {
    const f = GROUP_FACTORS[o.group_code] || 1;
    const tot = Math.max(0, Number(o.total_count || 0));
    if (o.entry_type === 'accounting_voucher') accountingVoucherCount += tot;
    const totalUnits = tot * f;
    const latePen = (o.late_1 * 0.25 + o.late_2 * 0.5 + o.late_3 * 0.75 + o.late_4 * 1.0) * f;
    const defPen = (o.defect_1 * 0.25 + o.defect_2 * 0.5 + o.defect_3 * 0.75 + o.defect_4 * 1.0) * f;
    s3Assigned += totalUnits;
    s3Qty += totalUnits;
    s3Progress += Math.max(0, totalUnits - latePen);
    s3Quality += Math.max(0, totalUnits - defPen);
  }

  // TỔNG HỢP 70 ĐIỂM (ĐIỀU 7, 8, 9)
  const totalAssigned = round2(s1Assigned + s2Assigned + s3Assigned);
  const totalQty = round2(s1Qty + s2Qty + s3Qty);
  const totalQuality = round2(s1Quality + s2Quality + s3Quality);
  const totalProgress = round2(s1Progress + s2Progress + s3Progress);

  let pctQty = 0;
  let pctQuality = 0;
  let pctProgress = 0;
  let taskScore70 = 0;

  if (totalAssigned > 0) {
    pctQty = round2((totalQty / totalAssigned) * 100);
    pctQuality = round2((totalQuality / totalAssigned) * 100);
    pctProgress = round2((totalProgress / totalAssigned) * 100);
    const avgPct = (pctQty + pctQuality + pctProgress) / 3;
    taskScore70 = Math.min(70, round2((avgPct / 100) * 70));
  }

  // 4. ĐỌC PHIẾU ĐÁNH GIÁ 30 ĐIỂM CHUNG (MẪU 03)
  const evalRow = db.prepare(`
    SELECT * FROM kpi_evaluations WHERE staff_id = ? AND year = ? AND quarter = ?
  `).get(staffId, year, quarter);

  const criteriaValues = {
    c1_1: evalRow ? Number(evalRow.c1_1) : 5,
    c1_2: evalRow ? Number(evalRow.c1_2) : 5,
    c2_1: evalRow ? Number(evalRow.c2_1) : 2.5,
    c2_2: evalRow ? Number(evalRow.c2_2) : 2.5,
    c2_3: evalRow ? Number(evalRow.c2_3) : 2.5,
    c2_4: evalRow ? Number(evalRow.c2_4) : 2.5,
    c3_1: evalRow ? Number(evalRow.c3_1) : 2.5,
    c3_2: evalRow ? Number(evalRow.c3_2) : 2.5,
    c3_3: evalRow ? Number(evalRow.c3_3) : 2.5,
    c3_4: evalRow ? Number(evalRow.c3_4) : 2.5
  };
  const commonScore = Math.min(30, round2(Object.values(criteriaValues).reduce((acc, v) => acc + v, 0)));
  const totalScore = Math.min(100, round2(commonScore + taskScore70));

  const exceedRatePct = evalRow ? Number(evalRow.exceed_rate_pct || 0) : 0;
  const fixedPriorDefects = evalRow ? Number(evalRow.fixed_prior_defects ?? 1) : 1;
  const specialFlag = evalRow ? (evalRow.special_flag || 'none') : 'none';

  const suggestedRating = suggestRatingFromScore({
    totalScore,
    pctQty,
    pctProgress,
    exceedRatePct,
    fixedPriorDefects,
    specialFlag
  });

  return {
    staff: {
      id: staff.id,
      full_name: staff.full_name,
      position: staff.position,
      department_id: staff.department_id,
      department_code: staff.department_code,
      department_name: staff.department_name,
      department_short_name: staff.department_short_name
    },
    year: Number(year),
    quarter: Number(quarter),
    period: { qStart, qEnd, cutoffDate },
    sources: {
      system_tasks: {
        included_count: systemTasksIncluded.length,
        deferred_count: systemTasksDeferred.length,
        late_auto_count: s1LateCountAuto,
        assigned_units: round2(s1Assigned),
        qty_units: round2(s1Qty),
        quality_units: round2(s1Quality),
        progress_units: round2(s1Progress),
        quality_penalty_units: round2(s1QualityPenalty),
        extra_late_penalty_units: round2(s1ExtraLatePenalty),
        tasks: systemTasksIncluded,
        deferred: systemTasksDeferred,
        adjustments: sysAdjs
      },
      ioffice_docs: {
        count: iofficeDocs.length,
        defect_count: s2DefectDocs,
        assigned_units: round2(s2Assigned),
        qty_units: round2(s2Qty),
        quality_units: round2(s2Quality),
        progress_units: round2(s2Progress),
        docs: iofficeDocs
      },
      other_entries: {
        accounting_vouchers: accountingVoucherCount,
        assigned_units: round2(s3Assigned),
        qty_units: round2(s3Qty),
        quality_units: round2(s3Quality),
        progress_units: round2(s3Progress),
        entries: otherRows
      }
    },
    totals: {
      assigned_units: totalAssigned,
      qty_units: totalQty,
      quality_units: totalQuality,
      progress_units: totalProgress,
      pct_quantity: pctQty,
      pct_quality: pctQuality,
      pct_progress: pctProgress,
      task_score_70: taskScore70,
      common_score: commonScore,
      total_score: totalScore
    },
    evaluation: {
      exists: Boolean(evalRow),
      ...criteriaValues,
      exceed_rate_pct: exceedRatePct,
      fixed_prior_defects: fixedPriorDefects,
      special_flag: specialFlag,
      strengths: evalRow ? (evalRow.strengths || '') : '',
      weaknesses: evalRow ? (evalRow.weaknesses || '') : '',
      leader_comment: evalRow ? (evalRow.leader_comment || '') : '',
      proposed_rating: evalRow ? (evalRow.proposed_rating || '') : '',
      final_rating: evalRow ? (evalRow.final_rating || '') : '',
      suggested_rating: suggestedRating,
      effective_rating: (evalRow && (evalRow.final_rating || evalRow.proposed_rating)) || suggestedRating,
      status: evalRow ? evalRow.status : 'draft',
      submitted_at: evalRow ? (evalRow.submitted_at || '') : '',
      locked_at: evalRow ? (evalRow.locked_at || '') : ''
    }
  };
}

function getUnassignedLeadTasksForQuarter(db, { year, quarter, departmentId, asOfDateISO, excludeOtherDeptInternal = false, viewerDeptId = null }) {
  const { qStart, qEnd } = getQuarterRange(year, quarter);
  const cutoffDate = asOfDateISO && asOfDateISO < qEnd ? asOfDateISO : qEnd;

  const where = [
    `((t.start_date >= ? AND t.start_date <= ?) OR (t.due_date != '' AND t.due_date >= ? AND t.due_date <= ?))`,
    `NOT EXISTS (SELECT 1 FROM task_assignments ta WHERE ta.task_id = t.id AND ta.role = 'lead')`
  ];
  const params = [qStart, qEnd, qStart, qEnd];

  if (departmentId) {
    where.push('t.owner_department_id = ?');
    params.push(Number(departmentId));
  }
  if (excludeOtherDeptInternal && viewerDeptId) {
    where.push("(t.source_type != 'phong_noi_bo' OR t.owner_department_id = ?)");
    params.push(Number(viewerDeptId));
  }

  const raw = db.prepare(`
    SELECT t.id, t.task_code, t.title, t.owner_department_id, t.start_date, t.due_date,
           t.no_deadline, t.status, t.completion_date, t.source_type,
           COALESCE(tg.code, 'N2') AS group_code,
           d.name AS department_name, d.short_name AS department_short_name,
           (SELECT COUNT(*) FROM task_assignments c WHERE c.task_id = t.id AND c.role = 'coordinator') AS coordinator_count
    FROM tasks t
    JOIN departments d ON d.id = t.owner_department_id
    LEFT JOIN task_groups tg ON tg.id = t.task_group_id
    WHERE ${where.join(' AND ')}
    ORDER BY d.sort_order ASC, t.due_date ASC, t.id ASC
  `).all(...params);

  // Chỉ yêu cầu gán với các nhiệm vụ thuộc diện tính điểm trong kỳ (bỏ qua NV chưa hoàn thành & chưa đến hạn)
  return raw.filter((t) => {
    const isDone = t.status === 'hoan_thanh';
    const hasDeadline = !t.no_deadline && Boolean(t.due_date);
    if (!isDone && (!hasDeadline || t.due_date > cutoffDate)) return false;
    return true;
  });
}

function computeSummaryQuarter(db, { year, quarter, departmentId, asOfDateISO, excludeOtherDeptInternal = false, viewerDeptId = null }) {
  const where = ['s.is_active = 1'];
  const params = [];
  if (departmentId) {
    where.push('s.department_id = ?');
    params.push(Number(departmentId));
  }
  const staffList = db.prepare(`
    SELECT s.id FROM staff s
    JOIN departments d ON d.id = s.department_id
    WHERE ${where.join(' AND ')}
    ORDER BY d.sort_order ASC, s.full_name ASC
  `).all(...params);

  const rows = [];
  for (const st of staffList) {
    const res = computeStaffQuarterKpi(db, st.id, year, quarter, asOfDateISO);
    if (res) rows.push(res);
  }

  const unassignedTasks = getUnassignedLeadTasksForQuarter(db, {
    year, quarter, departmentId, asOfDateISO, excludeOtherDeptInternal, viewerDeptId
  });
  const unassignedByDept = {};
  for (const ut of unassignedTasks) {
    unassignedByDept[ut.owner_department_id] = (unassignedByDept[ut.owner_department_id] || 0) + 1;
  }

  // Thống kê tỷ lệ xếp loại (Điều 12.5: Xuất sắc <= 20% số Hoàn thành tốt trở lên, tối đa 25% nếu đơn vị xuất sắc)
  const counts = {
    xuat_sac: 0,
    tot: 0,
    hoan_thanh: 0,
    khong_hoan_thanh: 0,
    submitted: 0,
    locked: 0
  };
  for (const r of rows) {
    const rating = r.evaluation.effective_rating;
    if (rating === 'Hoàn thành xuất sắc nhiệm vụ') counts.xuat_sac++;
    else if (rating === 'Hoàn thành tốt nhiệm vụ') counts.tot++;
    else if (rating === 'Hoàn thành nhiệm vụ') counts.hoan_thanh++;
    else counts.khong_hoan_thanh++;
    if (r.evaluation.status === 'submitted') counts.submitted++;
    if (r.evaluation.status === 'locked') counts.locked++;
  }
  const goodOrAbove = counts.xuat_sac + counts.tot;
  const excellentRatioPct = goodOrAbove > 0 ? round2((counts.xuat_sac / goodOrAbove) * 100) : 0;

  return {
    year: Number(year),
    quarter: Number(quarter),
    total_staff: rows.length,
    counts,
    excellent_ratio_pct: excellentRatioPct,
    exceeds_20_pct: excellentRatioPct > 20,
    exceeds_25_pct: excellentRatioPct > 25,
    unassigned_tasks: unassignedTasks,
    unassigned_by_dept: unassignedByDept,
    rows
  };
}

function computeStaffAnnualKpi(db, staffId, year, asOfDateISO) {
  const qResults = [1, 2, 3, 4].map((q) => computeStaffQuarterKpi(db, staffId, year, q, asOfDateISO));
  if (!qResults[0]) return null;
  const staff = qResults[0].staff;
  const scores = qResults.map((r) => r.totals.total_score);
  const ratings = qResults.map((r) => r.evaluation.effective_rating);
  const hasData = qResults.map((r) => r.totals.assigned_units > 0 || r.evaluation.exists);

  const activeScores = scores.filter((_, i) => hasData[i]);
  const avg6m = (hasData[0] || hasData[1])
    ? round2(((hasData[0] ? scores[0] : 0) + (hasData[1] ? scores[1] : 0)) / ((hasData[0] ? 1 : 0) + (hasData[1] ? 1 : 0)))
    : 0;
  const avgYear = activeScores.length > 0
    ? round2(activeScores.reduce((a, b) => a + b, 0) / activeScores.length)
    : 0;

  // Điều 15.1.d: có 01 quý Không hoàn thành thì không xếp loại Xuất sắc cả năm
  const hasFailedQuarter = qResults.some((r, i) => hasData[i] && r.evaluation.effective_rating === 'Không hoàn thành nhiệm vụ');
  const excellentQuartersCount = qResults.filter((r, i) => hasData[i] && r.evaluation.effective_rating === 'Hoàn thành xuất sắc nhiệm vụ').length;

  let suggestedAnnualRating = 'Hoàn thành nhiệm vụ';
  if (avgYear >= 90 && !hasFailedQuarter) suggestedAnnualRating = 'Hoàn thành xuất sắc nhiệm vụ';
  else if (avgYear >= 70) suggestedAnnualRating = 'Hoàn thành tốt nhiệm vụ';
  else if (avgYear >= 50) suggestedAnnualRating = 'Hoàn thành nhiệm vụ';
  else suggestedAnnualRating = 'Không hoàn thành nhiệm vụ';

  const ann = db.prepare('SELECT * FROM kpi_annual_evaluations WHERE staff_id = ? AND year = ?').get(staffId, year);

  return {
    staff,
    year: Number(year),
    quarters: {
      q1: { score: scores[0], rating: ratings[0], has_data: hasData[0], task_70: qResults[0].totals.task_score_70, common_30: qResults[0].totals.common_score },
      q2: { score: scores[1], rating: ratings[1], has_data: hasData[1], task_70: qResults[1].totals.task_score_70, common_30: qResults[1].totals.common_score },
      q3: { score: scores[2], rating: ratings[2], has_data: hasData[2], task_70: qResults[2].totals.task_score_70, common_30: qResults[2].totals.common_score },
      q4: { score: scores[3], rating: ratings[3], has_data: hasData[3], task_70: qResults[3].totals.task_score_70, common_30: qResults[3].totals.common_score }
    },
    avg_6m: avg6m,
    avg_year: avgYear,
    has_failed_quarter: hasFailedQuarter,
    excellent_quarters_count: excellentQuartersCount,
    suggested_rating: suggestedAnnualRating,
    annual_eval: {
      self_rating: ann ? (ann.self_rating || '') : '',
      final_rating: ann ? (ann.final_rating || '') : '',
      handling_proposal: ann ? (ann.handling_proposal || '') : '',
      note_q1: ann ? (ann.note_q1 || '') : '',
      note_q2: ann ? (ann.note_q2 || '') : '',
      note_q3: ann ? (ann.note_q3 || '') : '',
      note_q4: ann ? (ann.note_q4 || '') : '',
      status: ann ? ann.status : 'draft'
    }
  };
}

// =========================================================================
// BIỂU MẪU IN / WORD / EXCEL (MẪU SỐ 03, MẪU SỐ 02, BẢNG TỔNG HỢP)
// =========================================================================

function buildDocWrapper(title, bodyHtml, { forWord = false, landscape = false } = {}) {
  const wordNs = forWord
    ? ' xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"'
    : '';
  return `<!DOCTYPE html>
<html lang="vi"${wordNs}>
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 20mm 15mm 20mm 25mm; }
  body { font-family: "Times New Roman", Times, serif; font-size: 13pt; line-height: 1.35; color: #000; margin: 0; padding: ${forWord ? '0' : '16px'}; background: ${forWord ? '#fff' : '#f1f5f9'}; }
  .sheet { background: #fff; max-width: ${landscape ? '297mm' : '210mm'}; margin: 0 auto 20px auto; padding: ${forWord ? '0' : '18mm 15mm 18mm 22mm'}; box-shadow: ${forWord ? 'none' : '0 2px 10px rgba(0,0,0,.12)'}; page-break-after: always; }
  .sheet:last-child { page-break-after: auto; }
  table.hdr { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
  table.hdr td { vertical-align: top; text-align: center; padding: 2px; border: none; }
  table.grid { width: 100%; border-collapse: collapse; margin: 8px 0 12px 0; font-size: 12pt; }
  table.grid th, table.grid td { border: 1px solid #000; padding: 5px 6px; vertical-align: middle; }
  table.grid th { font-weight: bold; text-align: center; background: #f8fafc; }
  .center { text-align: center; }
  .right { text-align: right; }
  .bold { font-weight: bold; }
  .italic { font-style: italic; }
  .title { text-align: center; font-weight: bold; font-size: 14pt; text-transform: uppercase; margin: 10px 0 2px 0; }
  .sub { text-align: center; font-style: italic; margin: 0 0 12px 0; }
  .sec { font-weight: bold; margin: 10px 0 6px 0; }
  .line { margin: 4px 0; }
  .chk { display: inline-block; width: 14px; height: 14px; border: 1px solid #000; text-align: center; line-height: 13px; font-size: 11pt; margin-right: 6px; }
  .no-print { text-align: center; margin-bottom: 14px; }
  .btn { padding: 8px 16px; background: #1d4ed8; color: #fff; border: none; border-radius: 6px; cursor: pointer; font-family: sans-serif; font-size: 13px; font-weight: bold; margin: 0 4px; }
  @media print {
    body { background: #fff; padding: 0; }
    .sheet { box-shadow: none; padding: 0; margin: 0; max-width: none; }
    .no-print { display: none; }
  }
</style>
</head>
<body>
${forWord ? '' : '<div class="no-print"><button class="btn" onclick="window.print()">In / Lưu PDF</button></div>'}
${bodyHtml}
</body>
</html>`;
}

function renderMau03SingleSheet(data) {
  const ev = data.evaluation;
  const tot = data.totals;
  const st = data.staff;
  const rowsHtml = [];
  for (const grp of COMMON_CRITERIA) {
    const grpSum = round2(grp.items.reduce((s, it) => s + Number(ev[it.key] || 0), 0));
    rowsHtml.push(`<tr>
      <td class="center bold">${grp.group}</td>
      <td class="bold">${escapeHtml(grp.groupTitle)}</td>
      <td class="center bold">${grp.groupMax}</td>
      <td class="center bold">${grpSum}</td>
    </tr>`);
    for (const it of grp.items) {
      rowsHtml.push(`<tr>
        <td class="center">${it.stt}</td>
        <td>${escapeHtml(it.label)}</td>
        <td class="center">${String(it.max).replace('.', ',')}</td>
        <td class="center">${String(Number(ev[it.key] || 0)).replace('.', ',')}</td>
      </tr>`);
    }
  }
  rowsHtml.push(`<tr>
    <td colspan="2" class="center bold">TỔNG CỘNG</td>
    <td class="center bold">30</td>
    <td class="center bold">${String(tot.common_score).replace('.', ',')}</td>
  </tr>`);

  return `<div class="sheet">
    <div class="right bold italic" style="font-size:11pt;margin-bottom:4px;">Mẫu số 03</div>
    <table class="hdr">
      <tr>
        <td style="width:42%">
          <div>UBND TỈNH SƠN LA</div>
          <div class="bold" style="text-decoration:underline;">SỞ NỘI VỤ</div>
        </td>
        <td style="width:58%">
          <div class="bold">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
          <div class="bold" style="text-decoration:underline;">Độc lập - Tự do - Hạnh phúc</div>
        </td>
      </tr>
    </table>
    <div class="title">PHIẾU THEO DÕI, ĐÁNH GIÁ CÔNG CHỨC</div>
    <div class="sub">Quý ${data.quarter} năm ${data.year}</div>

    <div class="line">Họ và tên: <strong>${escapeHtml(st.full_name)}</strong></div>
    <div class="line">Chức vụ, chức danh: ${escapeHtml(st.position || 'Công chức')}</div>
    <div class="line">Đơn vị công tác: ${escapeHtml(st.department_name)}</div>

    <div class="sec">I. KẾT QUẢ THEO DÕI, ĐÁNH GIÁ THEO TIÊU CHÍ CHUNG</div>
    <table class="grid">
      <thead>
        <tr>
          <th style="width:7%">TT</th>
          <th style="width:65%">Tiêu chí chấm điểm</th>
          <th style="width:14%">Điểm tối đa</th>
          <th style="width:14%">Điểm cá nhân tự chấm</th>
        </tr>
      </thead>
      <tbody>${rowsHtml.join('')}</tbody>
    </table>

    <div class="sec">II. TỔNG HỢP KẾT QUẢ THEO DÕI, ĐÁNH GIÁ CÔNG CHỨC</div>
    <div class="line">1. Điểm tiêu chí chung: <strong>${String(tot.common_score).replace('.', ',')} / 30 điểm</strong></div>
    <div class="line">2. Điểm tiêu chí kết quả thực hiện nhiệm vụ: <strong>${String(tot.task_score_70).replace('.', ',')} / 70 điểm</strong>
      <span class="italic" style="font-size:11.5pt;">(SL: ${tot.pct_quantity}%, CL: ${tot.pct_quality}%, TĐ: ${tot.pct_progress}% — Tổng SP quy đổi: ${tot.assigned_units} đv chuẩn)</span>
    </div>
    <div class="line">3. Tổng điểm theo dõi, đánh giá công chức: <strong>${String(tot.total_score).replace('.', ',')} / 100 điểm</strong></div>
    <div class="line">4. Ưu điểm: ${escapeHtml(ev.strengths || '.......................................................................................................................................')}</div>
    <div class="line">5. Hạn chế, khuyết điểm: ${escapeHtml(ev.weaknesses || '.........................................................................................................................')}</div>
    <div class="line">6. Ý kiến nhận xét của cấp có thẩm quyền theo dõi, đánh giá: ${escapeHtml(ev.leader_comment || '...................................................................................')}</div>
    <div class="line">7. Đề xuất mức xếp loại: <strong>${escapeHtml(ev.effective_rating)}</strong></div>

    <table class="hdr" style="margin-top:22px;">
      <tr>
        <td style="width:50%">
          <div class="italic">Sơn La, ngày ..... tháng ..... năm ${data.year}</div>
          <div class="bold">CÔNG CHỨC TỰ ĐÁNH GIÁ</div>
          <div class="italic" style="font-size:11pt;">(Ký tên, ghi rõ họ tên)</div>
          <div style="height:56px;"></div>
          <div class="bold">${escapeHtml(st.full_name)}</div>
        </td>
        <td style="width:50%">
          <div class="italic">Sơn La, ngày ..... tháng ..... năm ${data.year}</div>
          <div class="bold">GIÁM ĐỐC</div>
          <div style="height:70px;"></div>
          <div class="bold">Lương Thị Như Hoa</div>
        </td>
      </tr>
    </table>
  </div>`;
}

function renderMau03Html(listOrSingle, options = {}) {
  const list = Array.isArray(listOrSingle) ? listOrSingle : [listOrSingle];
  const body = list.map((d) => renderMau03SingleSheet(d)).join('\n');
  return buildDocWrapper('Mẫu số 03 - Phiếu theo dõi, đánh giá công chức', body, options);
}

function renderMau02SingleSheet(annData) {
  const st = annData.staff;
  const q = annData.quarters;
  const ev = annData.annual_eval;
  const selfR = ev.self_rating || annData.suggested_rating;
  const finalR = ev.final_rating || '';
  const fmt = (v, has) => (has ? String(v).replace('.', ',') : '');

  const renderCheckList = (selected) => RATINGS.map((r) =>
    `<div class="line"><span class="chk">${selected === r ? 'X' : '&nbsp;'}</span> ${escapeHtml(r)}</div>`
  ).join('');

  return `<div class="sheet">
    <div class="right bold italic" style="font-size:11pt;margin-bottom:4px;">Mẫu số 02</div>
    <table class="hdr">
      <tr>
        <td style="width:42%">
          <div>UBND TỈNH SƠN LA</div>
          <div class="bold" style="text-decoration:underline;">SỞ NỘI VỤ</div>
        </td>
        <td style="width:58%">
          <div class="bold">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
          <div class="bold" style="text-decoration:underline;">Độc lập - Tự do - Hạnh phúc</div>
        </td>
      </tr>
    </table>
    <div class="title">PHIẾU XẾP LOẠI CHẤT LƯỢNG CÔNG CHỨC</div>
    <div class="sub">Năm ${annData.year}</div>

    <div class="line">Họ và tên: <strong>${escapeHtml(st.full_name)}</strong></div>
    <div class="line">Chức vụ, chức danh: ${escapeHtml(st.position || 'Công chức')}</div>
    <div class="line">Đơn vị công tác: ${escapeHtml(st.department_name)}</div>

    <div class="sec">I. TỔNG HỢP KẾT QUẢ THEO DÕI, ĐÁNH GIÁ</div>
    <table class="grid">
      <thead>
        <tr>
          <th style="width:18%">Quý</th>
          <th style="width:32%">Tổng điểm theo dõi, đánh giá</th>
          <th style="width:50%">Ghi chú</th>
        </tr>
      </thead>
      <tbody>
        <tr><td class="center">I</td><td class="center bold">${fmt(q.q1.score, q.q1.has_data)}</td><td>${escapeHtml(ev.note_q1)}</td></tr>
        <tr><td class="center">II</td><td class="center bold">${fmt(q.q2.score, q.q2.has_data)}</td><td>${escapeHtml(ev.note_q2)}</td></tr>
        <tr><td class="center">III</td><td class="center bold">${fmt(q.q3.score, q.q3.has_data)}</td><td>${escapeHtml(ev.note_q3)}</td></tr>
        <tr><td class="center">IV</td><td class="center bold">${fmt(q.q4.score, q.q4.has_data)}</td><td>${escapeHtml(ev.note_q4)}</td></tr>
        <tr><td class="center bold">Tổng điểm trung bình cả năm</td><td class="center bold">${String(annData.avg_year).replace('.', ',')}</td><td>${annData.has_failed_quarter ? 'Có quý Không hoàn thành nhiệm vụ' : ''}</td></tr>
      </tbody>
    </table>

    <div class="sec">II. CÔNG CHỨC TỰ ĐÁNH GIÁ, XẾP LOẠI CHẤT LƯỢNG</div>
    ${renderCheckList(selfR)}

    <div class="sec">III. KẾT QUẢ XẾP LOẠI CHẤT LƯỢNG CỦA CẤP CÓ THẨM QUYỀN</div>
    ${renderCheckList(finalR)}

    <div class="sec">IV. ĐỀ XUẤT PHƯƠNG ÁN XỬ LÝ</div>
    <div class="line">${escapeHtml(ev.handling_proposal || '................................................................................................................................................')}</div>

    <table class="hdr" style="margin-top:22px;">
      <tr>
        <td style="width:50%">
          <div class="italic">Sơn La, ngày ..... tháng ..... năm ${annData.year}</div>
          <div class="bold">CÔNG CHỨC TỰ XẾP LOẠI</div>
          <div class="italic" style="font-size:11pt;">(Ký tên, ghi rõ họ tên)</div>
          <div style="height:56px;"></div>
          <div class="bold">${escapeHtml(st.full_name)}</div>
        </td>
        <td style="width:50%">
          <div class="italic">Sơn La, ngày ..... tháng ..... năm ${annData.year}</div>
          <div class="bold">GIÁM ĐỐC</div>
          <div style="height:70px;"></div>
          <div class="bold">Lương Thị Như Hoa</div>
        </td>
      </tr>
    </table>
  </div>`;
}

function renderMau02Html(listOrSingle, options = {}) {
  const list = Array.isArray(listOrSingle) ? listOrSingle : [listOrSingle];
  const body = list.map((d) => renderMau02SingleSheet(d)).join('\n');
  return buildDocWrapper('Mẫu số 02 - Phiếu xếp loại chất lượng công chức', body, options);
}

function renderQuarterSummaryExcelHtml(summary, deptLabel) {
  const rowsHtml = summary.rows.map((r, idx) => `<tr>
    <td style="text-align:center;">${idx + 1}</td>
    <td>${escapeHtml(r.staff.full_name)}</td>
    <td>${escapeHtml(r.staff.department_name)}</td>
    <td style="text-align:center;">${r.sources.system_tasks.included_count}</td>
    <td style="text-align:center;">${r.sources.ioffice_docs.count}</td>
    <td style="text-align:center;">${r.sources.other_entries.accounting_vouchers}</td>
    <td style="text-align:right;">${r.totals.assigned_units}</td>
    <td style="text-align:right;">${r.totals.pct_quantity}%</td>
    <td style="text-align:right;">${r.totals.pct_quality}%</td>
    <td style="text-align:right;">${r.totals.pct_progress}%</td>
    <td style="text-align:right;font-weight:bold;">${r.totals.task_score_70}</td>
    <td style="text-align:right;font-weight:bold;">${r.totals.common_score}</td>
    <td style="text-align:right;font-weight:bold;">${r.totals.total_score}</td>
    <td>${escapeHtml(r.evaluation.effective_rating)}</td>
    <td style="text-align:center;">${r.evaluation.status === 'locked' ? 'Đã khóa' : (r.evaluation.status === 'submitted' ? 'Đã gửi VPS' : 'Nháp')}</td>
  </tr>`).join('');

  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="UTF-8" /></head>
<body>
<table border="1" style="border-collapse:collapse;font-family:'Times New Roman';font-size:11pt;">
  <tr><td colspan="15" style="font-weight:bold;font-size:13pt;text-align:center;">BẢNG TỔNG HỢP KẾT QUẢ THEO DÕI, ĐÁNH GIÁ CÔNG CHỨC QUÝ ${summary.quarter}/${summary.year}</td></tr>
  <tr><td colspan="15" style="text-align:center;font-style:italic;">Đơn vị: ${escapeHtml(deptLabel || 'Toàn Sở Nội vụ tỉnh Sơn La')} • Tỷ lệ Xuất sắc: ${summary.excellent_ratio_pct}% (${summary.counts.xuat_sac}/${summary.counts.xuat_sac + summary.counts.tot})</td></tr>
  <tr style="background:#dbeafe;font-weight:bold;text-align:center;">
    <th>STT</th><th>Họ và tên</th><th>Phòng/Đơn vị</th>
    <th>NV hệ thống</th><th>VB đi iOffice</th><th>Chứng từ KT</th>
    <th>Tổng SP quy đổi</th><th>% Số lượng</th><th>% Chất lượng</th><th>% Tiến độ</th>
    <th>Điểm NV (70)</th><th>Điểm chung (30)</th><th>Tổng điểm (100)</th>
    <th>Mức xếp loại</th><th>Trạng thái</th>
  </tr>
  ${rowsHtml}
</table>
</body></html>`;
}

function renderAnnualSummaryExcelHtml(annualRows, year, deptLabel) {
  const rowsHtml = annualRows.map((r, idx) => `<tr>
    <td style="text-align:center;">${idx + 1}</td>
    <td>${escapeHtml(r.staff.full_name)}</td>
    <td>${escapeHtml(r.staff.department_name)}</td>
    <td style="text-align:right;">${r.quarters.q1.has_data ? r.quarters.q1.score : ''}</td>
    <td style="text-align:right;">${r.quarters.q2.has_data ? r.quarters.q2.score : ''}</td>
    <td style="text-align:right;font-weight:bold;">${r.avg_6m || ''}</td>
    <td style="text-align:right;">${r.quarters.q3.has_data ? r.quarters.q3.score : ''}</td>
    <td style="text-align:right;">${r.quarters.q4.has_data ? r.quarters.q4.score : ''}</td>
    <td style="text-align:right;font-weight:bold;">${r.avg_year || ''}</td>
    <td>${escapeHtml(r.annual_eval.self_rating || r.suggested_rating)}</td>
    <td>${escapeHtml(r.annual_eval.final_rating || '')}</td>
    <td>${escapeHtml(r.annual_eval.handling_proposal || '')}</td>
  </tr>`).join('');

  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="UTF-8" /></head>
<body>
<table border="1" style="border-collapse:collapse;font-family:'Times New Roman';font-size:11pt;">
  <tr><td colspan="12" style="font-weight:bold;font-size:13pt;text-align:center;">BẢNG TỔNG HỢP XẾP LOẠI CHẤT LƯỢNG CÔNG CHỨC NĂM ${year}</td></tr>
  <tr><td colspan="12" style="text-align:center;font-style:italic;">Đơn vị: ${escapeHtml(deptLabel || 'Toàn Sở Nội vụ tỉnh Sơn La')}</td></tr>
  <tr style="background:#dbeafe;font-weight:bold;text-align:center;">
    <th>STT</th><th>Họ và tên</th><th>Phòng/Đơn vị</th>
    <th>Quý I</th><th>Quý II</th><th>TB 6 tháng</th>
    <th>Quý III</th><th>Quý IV</th><th>TB Cả năm</th>
    <th>Tự xếp loại</th><th>Xếp loại GĐ Sở</th><th>Đề xuất xử lý</th>
  </tr>
  ${rowsHtml}
</table>
</body></html>`;
}

module.exports = {
  GROUP_FACTORS,
  COMMON_CRITERIA,
  OTHER_ENTRY_TYPES,
  RATINGS,
  round2,
  normalizeDocCode,
  normalizeName,
  detectQualityDefect,
  extractRefDocCodes,
  detectRefDocSignals,
  findSuggestedTasksForDoc,
  suggestTaskGroup,
  parseIOfficeOutgoingHtml,
  collectRepliedDocCodes,
  computeTaskAssignmentWeight,
  suggestRatingFromScore,
  computeStaffQuarterKpi,
  getUnassignedLeadTasksForQuarter,
  computeSummaryQuarter,
  computeStaffAnnualKpi,
  renderMau03Html,
  renderMau02Html,
  renderQuarterSummaryExcelHtml,
  renderAnnualSummaryExcelHtml
};
