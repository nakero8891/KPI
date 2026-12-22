'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SNVParser = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DEPT_ALIAS_BY_CODE = {
    VPS: ['vps', 'vp so', 'van phong so', 'van phong'],
    TCCB: ['tccb', 'tc-cb', 'tc cb', 'to chuc can bo', 'to chuc bien che', 'phong tccb'],
    XDCQ: ['xdcq', 'xdcq&cttn', 'xay dung chinh quyen', 'phong xdcq'],
    CCHC: ['cchc', 'cchc&vtlt', 'cai cach hanh chinh', 'phong cchc'],
    TDKT: ['tdkt', 'thi dua khen thuong', 'thi dua, khen thuong', 'ban tdkt', 'phong tdkt'],
    KHTC: ['khtc', 'kh-tc', 'kh tc', 'ke hoach tai chinh', 'ke hoach - tai chinh', 'phong khtc'],
    LDVL: [
      'ldvl',
      'ncc',
      'ncc&ldvl',
      'nguoi co cong',
      'lao dong viec lam',
      'lao dong, viec lam',
      'phong ldvl',
      'phong ncc'
    ],
    TTLTVLNCC: ['ttlt', 'ttltvlncc', 'tt ltvlncc', 'trung tam luu tru', 'trung tam']
  };

  function parseVNDateToISO(vn) {
    const str = String(vn || '').trim();
    if (!str) return '';
    // Đã là ISO YYYY-MM-DD hoặc YYYY-MM-DDTHH:mm:ss
    const isoM = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoM) return `${isoM[1]}-${isoM[2]}-${isoM[3]}`;
    // DD/MM/YYYY hoặc DD-MM-YYYY (có thể kèm giờ phía sau)
    const m = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    if (!m) return '';
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return '';
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function formatISOToVN(iso) {
    const m = String(iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return String(iso || '');
    return `${m[3]}/${m[2]}/${m[1]}`;
  }

  function normalizeViText(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function escapeRegex(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function findWordMatchIndex(normText, normToken) {
    if (!normText || !normToken) return -1;
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(normToken)}(?=$|[^a-z0-9])`, 'i');
    const m = re.exec(normText);
    if (!m) return -1;
    return m.index + (m[0].length - normToken.length);
  }

  function cleanRawText(raw) {
    return String(raw || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[\u200b-\u200d\ufeff]/g, '')
      .replace(/\t+/g, ' ')
      .replace(/\r\n?/g, '\n');
  }

  function inferSourceType(agency, code) {
    const a = String(agency || '');
    const c = String(code || '');
    if (
      /Bộ\s+|Chính\s*phủ|Thủ\s*tướng|Ban\s*Tổ\s*chức\s*Trung\s*ương|Quốc\s*hội/i.test(a) ||
      /\/BNV-|\/VPCP-|\/BTP-|\/BTC-|\/CP\b|\/TTg\b/i.test(c)
    ) {
      return 'bo_nganh_tw';
    }
    if (
      /UBND\s*tỉnh|Ủy\s*ban\s*nhân\s*dân\s*tỉnh|Tỉnh\s*ủy|HĐND\s*tỉnh/i.test(a) ||
      /\/UBND-|\/TU-|\/HĐND-|\/UBND\b|-UBND\b/i.test(c)
    ) {
      return 'ubnd_tinh';
    }
    return 'so_nganh';
  }

  function getDeptAliases(dept) {
    const code = String(dept.code || '').toUpperCase();
    const base = new Set(DEPT_ALIAS_BY_CODE[code] || []);
    if (dept.code) base.add(normalizeViText(dept.code));
    if (dept.short_name) {
      const sn = normalizeViText(dept.short_name);
      base.add(sn);
      base.add(sn.replace(/^(phong|p\.?|ban|tt\.?)\s+/i, '').trim());
    }
    if (dept.name) {
      const nm = normalizeViText(dept.name);
      base.add(nm);
      base.add(nm.replace(/^(phong|ban|trung tam)\s+/i, '').trim());
    }
    return Array.from(base).filter((a) => a && a.length >= 2);
  }

  function matchDepartmentByUnitLabel(unitLabel, departments) {
    const normUnit = normalizeViText(unitLabel);
    if (!normUnit || !departments || !departments.length) return null;
    let best = null;
    let bestLen = -1;
    for (const d of departments) {
      for (const alias of getDeptAliases(d)) {
        if (normUnit === alias || findWordMatchIndex(normUnit, alias) >= 0) {
          if (alias.length > bestLen) {
            best = d;
            bestLen = alias.length;
          }
        }
      }
    }
    return best;
  }

  function detectDeadlineFromText(text, fallbackYear) {
    if (!text) return '';
    const fullMatch =
      text.match(/(?:trước(?:\s*ngày)?|hạn(?:\s*xử\s*lý|\s*hoàn\s*thành)?|chậm\s*nhất(?:\s*ngày)?|xong\s*trước(?:\s*ngày)?|ngày)\s*:?\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})/i) ||
      text.match(/(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})/);
    if (fullMatch) return parseVNDateToISO(fullMatch[1]);
    const shortMatch = text.match(
      /(?:trước(?:\s*ngày)?|hạn(?:\s*xử\s*lý|\s*hoàn\s*thành)?|chậm\s*nhất(?:\s*ngày)?|xong\s*trước(?:\s*ngày)?)\s*:?\s*(\d{1,2})[\/\-](\d{1,2})(?![\/\-]\d)/i
    );
    if (shortMatch && fallbackYear) {
      return `${fallbackYear}-${shortMatch[2].padStart(2, '0')}-${shortMatch[1].padStart(2, '0')}`;
    }
    return '';
  }

  function detectDepartmentsFromDirective(content, departments) {
    if (!content || !departments || !departments.length) return { ownerDept: null, coordDepts: [] };
    const normContent = normalizeViText(content);
    const matches = [];
    for (const d of departments) {
      let earliest = -1;
      for (const alias of getDeptAliases(d)) {
        const pos = findWordMatchIndex(normContent, alias);
        if (pos >= 0 && (earliest < 0 || pos < earliest)) {
          earliest = pos;
        }
      }
      if (earliest >= 0) {
        matches.push({ dept: d, pos: earliest });
      }
    }
    matches.sort((a, b) => a.pos - b.pos);
    const ownerDept = matches.length ? matches[0].dept : null;
    let coordDepts = matches.slice(1).map((m) => m.dept);
    if (ownerDept && /(?:tat ca cac phong|cac phong|cac don vi|toan so)/i.test(normContent)) {
      coordDepts = departments.filter((d) => Number(d.id) !== Number(ownerDept.id));
    }
    return { ownerDept, coordDepts };
  }

  function matchStaffInContent(content, deptStaff, priorityNamesSet) {
    const normContent = normalizeViText(content);
    const hits = [];
    if (normContent) {
      for (const s of deptStaff) {
        const normFull = normalizeViText(s.full_name);
        const parts = normFull.split(' ').filter(Boolean);
        if (!parts.length) continue;
        const given = parts[parts.length - 1];
        const lastTwo = parts.length >= 2 ? parts.slice(-2).join(' ') : '';
        const initials = parts.map((p) => p[0]).join('');
        const shortInit = parts.length >= 2 ? `${parts.slice(0, -1).map((p) => p[0]).join('')} ${given}` : '';
        const dottedInit = parts.length >= 2 ? `${parts.slice(0, -1).map((p) => p[0]).join('.')}.${given}` : '';

        const tokens = [
          { tok: normFull, prio: 4 },
          ...(lastTwo ? [{ tok: lastTwo, prio: 3 }] : []),
          ...(shortInit ? [{ tok: shortInit, prio: 3 }] : []),
          ...(dottedInit ? [{ tok: dottedInit, prio: 3 }] : []),
          ...(initials.length >= 3 ? [{ tok: initials, prio: 2 }] : []),
          ...(given.length >= 2 ? [{ tok: given, prio: 1 }] : [])
        ];

        let bestHit = null;
        for (const t of tokens) {
          const pos = findWordMatchIndex(normContent, t.tok);
          if (pos >= 0) {
            if (!bestHit || t.prio > bestHit.prio || (t.prio === bestHit.prio && pos < bestHit.pos)) {
              bestHit = {
                staff: s,
                pos,
                prio: t.prio,
                inTransfer: priorityNamesSet ? priorityNamesSet.has(normFull) : false
              };
            }
          }
        }
        if (bestHit) hits.push(bestHit);
      }
    }

    const dedupByPos = new Map();
    for (const h of hits) {
      const key = `${h.pos}`;
      const prev = dedupByPos.get(key);
      if (!prev || h.prio > prev.prio || (h.prio === prev.prio && h.inTransfer && !prev.inTransfer)) {
        dedupByPos.set(key, h);
      }
    }
    const ordered = Array.from(dedupByPos.values()).sort((a, b) => a.pos - b.pos);
    if (ordered.length) {
      return {
        leadStaff: ordered[0].staff,
        coordStaff: ordered.slice(1).map((x) => x.staff)
      };
    }

    if (priorityNamesSet && priorityNamesSet.size) {
      const matched = deptStaff.filter((s) => priorityNamesSet.has(normalizeViText(s.full_name)));
      if (matched.length === 1) {
        return { leadStaff: matched[0], coordStaff: [] };
      }
    }
    return null;
  }

  // =========================================================================
  // PHẦN 1: PHÂN TÍCH TRỰC TIẾP TỪ 4 API JSON VNPT-iOFFICE 4.0 (CHÍNH XÁC 100%)
  // =========================================================================

  /**
   * Bóc tách Văn bản đến từ JSON của 2 API:
   * - POST /api/van-ban-den/van-ban-den-chi-tiet (detail)
   * - GET  /api/van-ban-den/but-phe-lanh-dao-chuoi (directives)
   */
  function parseIncomingFromIOfficeApi(captured, context = {}) {
    const rawDetail = captured && captured.detail ? (captured.detail.data || captured.detail) : null;
    const directives = Array.isArray(captured && captured.directives)
      ? captured.directives
      : Array.isArray(captured && captured.directives && captured.directives.data)
        ? captured.directives.data
        : [];
    if (!rawDetail && !directives.length) return null;

    const d = rawDetail || {};
    const departments = context.departments || [];
    const staff = context.staff || [];
    const user = context.user || null;
    const today = context.today || new Date().toISOString().slice(0, 10);

    const code = String(d.so_ky_hieu || '').trim();
    const title = String(d.trich_yeu || '').replace(/\s+/g, ' ').trim();
    const agency = String(d.ten_co_quan_ban_hanh || d.ten_don_vi_gui || '').trim();
    const source = inferSourceType(agency, code);
    const startDate =
      parseVNDateToISO(d.ngay_ban_hanh) ||
      parseVNDateToISO(d.ngay_den) ||
      parseVNDateToISO(d.ngay_duyet) ||
      '';
    const fallbackYear = startDate ? startDate.slice(0, 4) : today.slice(0, 4);

    let dueDate =
      parseVNDateToISO(d.han_xu_ly_vn) ||
      parseVNDateToISO(d.han_xu_ly) ||
      parseVNDateToISO(d.han_xu_ly_chung) ||
      '';

    // 1. Phân tích chuỗi bút phê lãnh đạo (directives)
    const entriesWithContent = directives.filter((e) => e && String(e.noi_dung_chuyen || '').trim());
    const approverNorm = normalizeViText(d.ten_nguoi_duyet || d.ho_va_ten_can_bo_gui || '');

    let ownerDept = null;
    let coordDepts = [];
    let leaderDirective = String(d.but_phe_cb_duyet || '').trim();

    // Ưu tiên bút phê từ Lãnh đạo Sở / Chánh Văn phòng (người duyệt)
    const orderedLeaderEntries = [
      ...entriesWithContent.filter((e) => approverNorm && normalizeViText(e.ho_va_ten_can_bo) === approverNorm),
      ...entriesWithContent.filter((e) => /văn\s*phòng\s*sở|giám\s*đốc|lãnh\s*đạo\s*sở/i.test(`${e.ten_don_vi || ''} ${e.ten_chuc_vu || ''}`)),
      ...entriesWithContent
    ];
    const seenEntry = new Set();
    const uniqueLeaderEntries = orderedLeaderEntries.filter((e) => {
      const k = e.ma_xu_ly_den || `${e.ho_va_ten_can_bo}|${e.ngay_nhan}`;
      if (seenEntry.has(k)) return false;
      seenEntry.add(k);
      return true;
    });

    // Bước A: Tìm phòng chủ trì / phối hợp từ nội dung bút phê (ví dụ "Phòng KHTC tham mưu")
    if (leaderDirective) {
      const det0 = detectDepartmentsFromDirective(leaderDirective, departments);
      if (det0.ownerDept) {
        ownerDept = det0.ownerDept;
        coordDepts = det0.coordDepts;
      }
    }
    if (!ownerDept) {
      for (const entry of uniqueLeaderEntries) {
        const text = String(entry.noi_dung_chuyen || '').trim();
        const det = detectDepartmentsFromDirective(text, departments);
        if (det.ownerDept) {
          ownerDept = det.ownerDept;
          coordDepts = det.coordDepts;
          if (!leaderDirective) leaderDirective = text;
          break;
        }
      }
    }

    // Bước B: Đối chiếu bổ sung từ ten_nguoi_nhan có ma_yeu_cau === 2 (xử lý chính/phối hợp, LOẠI TRỪ ma_yeu_cau === 3 xem để biết)
    for (const entry of uniqueLeaderEntries) {
      const recipients = Array.isArray(entry.ten_nguoi_nhan) ? entry.ten_nguoi_nhan : [];
      const actionRecipients = recipients.filter((r) => Number(r.ma_yeu_cau) === 2);
      if (!actionRecipients.length) continue;

      const deptIdsFromAction = [];
      for (const r of actionRecipients) {
        const matched = matchDepartmentByUnitLabel(r.ten_don_vi_nhan, departments);
        if (matched && !deptIdsFromAction.some((x) => Number(x.id) === Number(matched.id))) {
          deptIdsFromAction.push(matched);
        }
      }
      if (!ownerDept && deptIdsFromAction.length) {
        ownerDept = deptIdsFromAction[0];
        coordDepts = deptIdsFromAction.slice(1);
        if (!leaderDirective && entry.noi_dung_chuyen) {
          leaderDirective = String(entry.noi_dung_chuyen).trim();
        }
        break;
      } else if (ownerDept && !coordDepts.length && deptIdsFromAction.length > 1) {
        coordDepts = deptIdsFromAction.filter((x) => Number(x.id) !== Number(ownerDept.id));
        break;
      }
    }

    // Tìm hạn xử lý trong bút phê nếu trường han_xu_ly trên iOffice bị trống
    if (!dueDate) {
      for (const text of [leaderDirective, ...entriesWithContent.map((e) => e.noi_dung_chuyen)]) {
        const detDue = detectDeadlineFromText(text, fallbackYear);
        if (detDue) {
          dueDate = detDue;
          break;
        }
      }
    }

    // Bước C: Phân tích tầng Phòng chuyên môn -> Công chức chủ trì & phối hợp
    const targetDeptId =
      user && user.role === 'DEPARTMENT'
        ? user.department_id
        : ownerDept
          ? ownerDept.id
          : user
            ? user.department_id
            : null;

    let leadStaff = null;
    let coordStaff = [];
    let deptDirective = '';

    if (targetDeptId && staff.length) {
      const deptStaff = staff.filter((s) => Number(s.department_id) === Number(targetDeptId));
      if (deptStaff.length) {
        // Tìm các bước chuyển từ lãnh đạo phòng đích (ví dụ: Cầm Thị Diện - Phó Trưởng phòng KHTC)
        const deptEntries = directives.filter((e) => {
          const md = matchDepartmentByUnitLabel(e.ten_don_vi, departments);
          return md && Number(md.id) === Number(targetDeptId);
        });
        const scanOrder = [...deptEntries.reverse(), ...directives.filter((e) => !deptEntries.includes(e)).reverse()];

        for (const entry of scanOrder) {
          const recipients = Array.isArray(entry.ten_nguoi_nhan) ? entry.ten_nguoi_nhan : [];
          // Chỉ lấy người nhận có ma_yeu_cau === 2 thuộc phòng đích
          const actionNames = new Set(
            recipients
              .filter((r) => Number(r.ma_yeu_cau) === 2)
              .filter((r) => {
                const rd = matchDepartmentByUnitLabel(r.ten_don_vi_nhan, departments);
                return !rd || Number(rd.id) === Number(targetDeptId);
              })
              .map((r) => normalizeViText(r.ho_va_ten_can_bo_nhan))
          );

          const text = String(entry.noi_dung_chuyen || '').trim();
          const matched = matchStaffInContent(text, deptStaff, actionNames);
          if (matched && matched.leadStaff) {
            leadStaff = matched.leadStaff;
            coordStaff = matched.coordStaff;
            deptDirective = text;
            break;
          }
        }
      }
    }

    // Tổng hợp ghi chú bút phê gọn gàng (cả tầng Sở và tầng Phòng)
    const directiveNotes = [];
    for (const entry of entriesWithContent) {
      const who = [entry.ho_va_ten_can_bo, entry.ten_chuc_vu].filter(Boolean).join(' - ');
      const txt = String(entry.noi_dung_chuyen || '').trim();
      if (txt) {
        directiveNotes.push(who ? `${who}: ${txt}` : txt);
      }
    }
    const fullDirectiveSummary = directiveNotes.length ? directiveNotes.join(' | ') : leaderDirective;

    return {
      fromApi: true,
      code,
      agency,
      title,
      source,
      startDate,
      dueDate,
      ownerDept,
      coordDepts,
      leadStaff,
      coordStaff,
      leaderDirective: fullDirectiveSummary,
      deptDirective,
      maVanBanDen: d.ma_van_ban_den_kc || null,
      soDen: d.so_den || null
    };
  }

  /**
   * Bóc tách Văn bản đi từ JSON của 2 API:
   * - GET /api/van-ban-di/chi-tiet-van-ban-di (detail)
   * - GET /api/van-ban/danh-sach-van-ban-lien-quan-dinh-kem (relatedDocs)
   */
  function parseOutgoingFromIOfficeApi(captured, context = {}) {
    const rawDetail = captured && captured.detail ? (captured.detail.data || captured.detail) : null;
    if (!rawDetail || typeof rawDetail !== 'object') return null;

    const departments = context.departments || [];
    const relatedList = Array.isArray(captured && captured.relatedDocs)
      ? captured.relatedDocs
      : Array.isArray(captured && captured.relatedDocs && captured.relatedDocs.data)
        ? captured.relatedDocs.data
        : [];

    const docCode = String(rawDetail.so_ky_hieu || '').trim();
    const issueDate =
      parseVNDateToISO(rawDetail.ngay_ban_hanh) ||
      parseVNDateToISO(rawDetail.ngay_ban_hanh_out) ||
      parseVNDateToISO(rawDetail.ngay_ban_hanh_n) ||
      parseVNDateToISO(rawDetail.ngay_ban_hanh_vet_xu_ly_edoc) ||
      parseVNDateToISO(rawDetail.ngay_di) ||
      '';
    const title = String(rawDetail.trich_yeu || '').replace(/\s+/g, ' ').trim();
    const signer = String(rawDetail.nguoi_ky || rawDetail.ten_nguoi_duyet || '').trim();
    const draftingUnit = String(rawDetail.phong_ban_soan || '').trim();
    const matchedDept = matchDepartmentByUnitLabel(draftingUnit, departments);
    const drafter = String(rawDetail.ten_can_bo_soan || rawDetail.can_bo_soan || rawDetail.can_bo_tao || '').trim();
    const recipients = String(rawDetail.noi_nhan || rawDetail.noi_nhan_van_ban || rawDetail.chuoi_don_vi_nhan || '').trim();

    // 1. Ưu tiên cao nhất: Văn bản liên quan đính kèm từ API danh-sach-van-ban-lien-quan-dinh-kem
    const relatedDocsNormalized = relatedList
      .filter((r) => r && (r.so_ky_hieu || r.trich_yeu))
      .map((r) => ({
        code: String(r.so_ky_hieu || '').trim(),
        title: String(r.trich_yeu || '').replace(/\s+/g, ' ').trim(),
        maVanBanKc: r.ma_van_ban_kc || r.ma_van_ban_lien_quan || null
      }));

    const primaryRefCodes = [];
    const seenPrimary = new Set();
    const pushPrimary = (c) => {
      const clean = String(c || '').trim();
      const k = normalizeViText(clean).replace(/\s+/g, '');
      if (!k || k === normalizeViText(docCode).replace(/\s+/g, '') || seenPrimary.has(k)) return;
      seenPrimary.add(k);
      primaryRefCodes.push(clean);
    };

    for (const r of relatedDocsNormalized) {
      if (r.code) pushPrimary(r.code);
    }
    if (rawDetail.so_ky_hieu_vb_duoc_phuc_dap) pushPrimary(rawDetail.so_ky_hieu_vb_duoc_phuc_dap);
    if (rawDetail.tra_loi_van_ban_den) {
      for (const c of extractReferencedDocCodes(String(rawDetail.tra_loi_van_ban_den), docCode)) {
        pushPrimary(c);
      }
    }

    // 2. Dự phòng: số văn bản xuất hiện trong trích yếu văn bản đi
    const secondaryRefCodes = extractReferencedDocCodes(title, docCode).filter(
      (c) => !seenPrimary.has(normalizeViText(c).replace(/\s+/g, ''))
    );

    const referencedCodes = [...primaryRefCodes, ...secondaryRefCodes];

    const parts = [];
    if (docCode && issueDate) {
      parts.push(`Đã ban hành VB số ${docCode} ngày ${formatISOToVN(issueDate)}`);
    } else if (docCode) {
      parts.push(`Đã ban hành VB số ${docCode}`);
    } else if (issueDate) {
      parts.push(`Đã ban hành văn bản ngày ${formatISOToVN(issueDate)}`);
    }
    if (title) parts.push(title);

    return {
      fromApi: true,
      docCode,
      issueDate,
      title,
      signer,
      draftingUnit,
      matchedDept,
      drafter,
      recipients,
      relatedDocs: relatedDocsNormalized,
      primaryRefCodes,
      referencedCodes,
      suggestedResultContent: parts.join(': ')
    };
  }

  // =========================================================================
  // PHẦN 2: PHÂN TÍCH DỰ PHÒNG TỪ TEXT / DOM (DÁN THỦ CÔNG HOẶC BÔI ĐEN)
  // =========================================================================

  function parseIOfficeDirectives(normalized) {
    const idx = normalized.search(/(?:Bút\s*phê\s*lãnh\s*đạo|Ý\s*kiến\s*chỉ\s*đạo|Bút\s*phê|Lịch\s*sử\s*xử\s*lý)\s*:?/i);
    let section = idx >= 0
      ? normalized.slice(idx).replace(/^(?:Bút\s*phê\s*lãnh\s*đạo|Ý\s*kiến\s*chỉ\s*đạo|Bút\s*phê|Lịch\s*sử\s*xử\s*lý)\s*:?\s*/i, '')
      : normalized;
    const footerIdx = section.search(/\n\s*(?:Phiên\s*bản\s+\d|©\s*\d{4}|Lời\s*mời\s*kết\s*bạn)/i);
    if (footerIdx >= 0) section = section.slice(0, footerIdx);

    const lines = section.split('\n').map((l) => l.trim()).filter(Boolean);
    const entries = [];
    let current = null;
    let lastField = '';
    const headerRe = /^(.+?)\s*[-–—]\s*(.+?)\s*\((\d{1,2}\/\d{1,2}\/\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)\)/;

    const parseTransferItems = (body, targetEntry) => {
      const itemRe = /([^,(]+?)\(([^)]+)\)/g;
      let m;
      while ((m = itemRe.exec(body)) !== null) {
        targetEntry.transferred.push({
          unit: m[1].replace(/^[,;\s]+/, '').trim(),
          person: m[2].trim()
        });
      }
    };

    for (const line of lines) {
      const hm = line.match(headerRe);
      if (hm && !/^[-•–]?\s*(?:Chuyển|Nội\s*dung)\s*:/i.test(line)) {
        if (current) entries.push(current);
        current = {
          actorName: hm[1].trim(),
          actorUnit: hm[2].trim(),
          timestamp: hm[3].trim(),
          transferred: [],
          content: ''
        };
        lastField = 'header';
        continue;
      }

      const contentInline = line.match(/^[-•–]?\s*Nội\s*dung\s*:\s*(.*)$/i);
      if (contentInline) {
        if (!current) {
          current = { actorName: '', actorUnit: '', timestamp: '', transferred: [], content: '' };
        }
        const text = contentInline[1].trim();
        current.content = current.content ? `${current.content} ${text}` : text;
        lastField = 'content';
        continue;
      }

      const transferInline = line.match(/^[-•–]?\s*Chuyển\s*:\s*(.*)$/i);
      if (transferInline) {
        if (!current) {
          current = { actorName: '', actorUnit: '', timestamp: '', transferred: [], content: '' };
        }
        const parts = transferInline[1].split(/\bNội\s*dung\s*:\s*/i);
        parseTransferItems(parts[0].trim(), current);
        if (parts[1]) {
          const text = parts[1].trim();
          current.content = current.content ? `${current.content} ${text}` : text;
          lastField = 'content';
        } else {
          lastField = 'transfer';
        }
        continue;
      }

      if (!current) continue;
      if (lastField === 'content') {
        current.content = `${current.content} ${line}`;
      } else if (lastField === 'transfer') {
        parseTransferItems(line, current);
      }
    }
    if (current) entries.push(current);
    return entries;
  }

  function detectStaffFromDirectives(entries, targetDeptId, staffList, departments) {
    if (!entries.length || !targetDeptId || !staffList || !staffList.length) {
      return { leadStaff: null, coordStaff: [], deptDirective: '' };
    }
    const deptStaff = staffList.filter((s) => Number(s.department_id) === Number(targetDeptId));
    if (!deptStaff.length) return { leadStaff: null, coordStaff: [], deptDirective: '' };

    const relevantEntries = entries.filter((e) => {
      const actorDept = matchDepartmentByUnitLabel(e.actorUnit, departments);
      return actorDept && Number(actorDept.id) === Number(targetDeptId);
    });
    const candidateEntries = relevantEntries.length
      ? [...relevantEntries, ...entries.filter((e) => !relevantEntries.includes(e))]
      : entries;

    for (let i = candidateEntries.length - 1; i >= 0; i--) {
      const entry = candidateEntries[i];
      const transferredNames = new Set(
        (entry.transferred || [])
          .filter((tr) => {
            const td = matchDepartmentByUnitLabel(tr.unit, departments);
            return !td || Number(td.id) === Number(targetDeptId);
          })
          .map((tr) => normalizeViText(tr.person))
      );
      const found = matchStaffInContent(entry.content || '', deptStaff, transferredNames);
      if (found) {
        return { ...found, deptDirective: entry.content || '' };
      }
    }
    return { leadStaff: null, coordStaff: [], deptDirective: '' };
  }

  function detectDocumentDirection(rawText, pageMeta = {}) {
    const normalized = cleanRawText(rawText);
    const metaText = `${pageMeta.url || ''} ${pageMeta.title || ''}`;
    let inScore = 0;
    let outScore = 0;

    if (/van[-_ ]?ban[-_ ]?den|vbden|doc[-_ ]?in|incoming/i.test(metaText)) inScore += 4;
    if (/van[-_ ]?ban[-_ ]?di|vbdi|doc[-_ ]?out|outgoing/i.test(metaText)) outScore += 4;

    if (/Văn\s*bản\s*đến/i.test(normalized)) inScore += 3;
    if (/Số\s*đến\s*:/i.test(normalized)) inScore += 3;
    if (/Ngày\s*đến\s*:/i.test(normalized)) inScore += 3;
    if (/Bút\s*phê\s*lãnh\s*đạo/i.test(normalized)) inScore += 3;
    if (/Cơ\s*quan\s*ban\s*hành\s*:/i.test(normalized)) inScore += 2;
    if (/Hạn\s*xử\s*lý\s*:/i.test(normalized)) inScore += 2;

    if (/Văn\s*bản\s*đi/i.test(normalized)) outScore += 4;
    if (/Đơn\s*vị\s*soạn\s*thảo\s*:/i.test(normalized)) outScore += 3;
    if (/Người\s*soạn\s*thảo\s*:|Chuyên\s*viên\s*soạn\s*thảo\s*:/i.test(normalized)) outScore += 3;
    if (/Nơi\s*nhận\s*:/i.test(normalized)) outScore += 2;
    if (/Số\s*(?:văn\s*bản\s*đi|đi)\s*:/i.test(normalized)) outScore += 3;
    if (/Trả\s*lời\s*văn\s*bản\s*:|Phúc\s*đáp\s*văn\s*bản/i.test(normalized)) outScore += 3;
    if (/\/SNV-/i.test(normalized) && !/Số\s*đến\s*:/i.test(normalized)) outScore += 2;

    return {
      direction: outScore > inScore ? 'outgoing' : 'incoming',
      inScore,
      outScore
    };
  }

  function parseIncomingDocument(raw, context = {}) {
    if (!raw || typeof raw !== 'string') return null;
    const normalized = cleanRawText(raw);
    const departments = context.departments || [];
    const staff = context.staff || [];
    const user = context.user || null;
    const today = context.today || new Date().toISOString().slice(0, 10);

    let code = '';
    const codeMatch = normalized.match(/Số\s*(?:,\s*)?ký\s*hiệu\s*:\s*([^\n]+)/i)
      || normalized.match(/Số\s*(?:hiệu|văn\s*bản)\s*:\s*([^\n]+)/i);
    if (codeMatch) {
      const cand = codeMatch[1]
        .split(/\s*[-–]\s*Ngày\s*ban\s*hành\s*:|\s*Cơ\s*quan\s*ban\s*hành\s*:|\s*Ngày\s*đến\s*:|\s*Số\s*đến\s*:|\s*Loại\s*văn\s*bản\s*:|\s*Trích\s*yếu\s*:?/i)[0]
        .trim();
      if (cand && !/^(?:trích\s*yếu|ngày\s*ban\s*hành|cơ\s*quan\s*ban\s*hành|số\s*đến|loại\s*văn\s*bản|người\s*ký)$/i.test(cand)) {
        code = cand;
      }
    }

    let agency = '';
    const agencyMatch = normalized.match(/Cơ\s*quan\s*ban\s*hành\s*:\s*([^\n]+)/i);
    if (agencyMatch) {
      agency = agencyMatch[1]
        .split(/\s*Nơi\s*lưu\s*bản\s*chính\s*:|\s*Người\s*ký\s*:|\s*Loại\s*văn\s*bản\s*:|\s*Ngày\s*ban\s*hành\s*:/i)[0]
        .trim();
    }

    const source = inferSourceType(agency, code);

    let title = '';
    const titleMatch = normalized.match(
      /Trích\s*yếu(?:\s*nội\s*dung)?\s*:\s*([\s\S]*?)(?=\n?\s*[-•–]?\s*(?:Số\s*đến\s*:|Số\s*(?:,\s*)?ký\s*hiệu\s*:|Cơ\s*quan\s*ban\s*hành\s*:|Hạn\s*xử\s*lý\s*:|Loại\s*văn\s*bản\s*:|Ngày\s*ban\s*hành\s*:|Ngày\s*đến\s*:|Độ\s*khẩn\s*:|Người\s*ký\s*:|Tệp\s*đính\s*kèm|Bút\s*phê|$))/i
    );
    if (titleMatch) {
      title = titleMatch[1].replace(/\s+/g, ' ').replace(/\s*[-–]\s*$/, '').trim();
    }

    const startMatch = normalized.match(/(?:Ngày\s*ban\s*hành|Ngày\s*đến|Ngày\s*duyệt)\s*:\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})/i);
    const startDate = startMatch ? parseVNDateToISO(startMatch[1]) : '';
    const fallbackYear = startDate ? startDate.slice(0, 4) : today.slice(0, 4);

    const dueMatch = normalized.match(/Hạn\s*xử\s*lý\s*:\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})/i);
    let dueDate = dueMatch ? parseVNDateToISO(dueMatch[1]) : '';

    const approverMatch = normalized.match(/Lãnh\s*đạo\s*phê\s*duyệt\s*:\s*([^\n]+)/i);
    const approverName = approverMatch ? normalizeViText(approverMatch[1]) : '';

    const directives = parseIOfficeDirectives(normalized);
    let leaderDirective = '';
    let ownerDept = null;
    let coordDepts = [];

    const orderedLeaderEntries = [
      ...directives.filter((e) => approverName && normalizeViText(e.actorName) === approverName && e.content),
      ...directives.filter((e) => e.content)
    ];

    for (const entry of orderedLeaderEntries) {
      const det = detectDepartmentsFromDirective(entry.content, departments);
      if (det.ownerDept) {
        ownerDept = det.ownerDept;
        coordDepts = det.coordDepts;
        leaderDirective = entry.content;
        break;
      }
    }
    if (!leaderDirective && orderedLeaderEntries.length) {
      leaderDirective = orderedLeaderEntries[0].content;
    }

    if (!dueDate) {
      for (const entry of orderedLeaderEntries) {
        const d = detectDeadlineFromText(entry.content, fallbackYear);
        if (d) {
          dueDate = d;
          break;
        }
      }
    }

    const targetDeptId =
      user && user.role === 'DEPARTMENT'
        ? user.department_id
        : ownerDept
          ? ownerDept.id
          : user
            ? user.department_id
            : null;
    const staffDet = detectStaffFromDirectives(directives, targetDeptId, staff, departments);

    if (!code && !title && !ownerDept && !staffDet.leadStaff) return null;
    return {
      fromApi: false,
      code,
      agency,
      title,
      source,
      startDate,
      dueDate,
      ownerDept,
      coordDepts,
      leadStaff: staffDet.leadStaff,
      coordStaff: staffDet.coordStaff,
      leaderDirective,
      deptDirective: staffDet.deptDirective
    };
  }

  function extractReferencedDocCodes(text, excludeCode = '') {
    if (!text) return [];
    const normExclude = normalizeViText(excludeCode).replace(/\s+/g, '');
    const found = [];
    const seen = new Set();

    const docCodeRe = /\b(\d{1,5}(?:[A-Za-z])?\/[A-Za-zĐđÂĂÊÔƠƯÁÀẢÃẠẤẦẨẪẬẮẰẲẴẶÉÈẺẼẸẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌỐỒỔỖỘỚỜỞỠỢÚÙỦŨỤỨỪỬỮỰÝỲỶỸỴ0-9]+(?:-[A-Za-zĐđ0-9]+)*)\b/g;
    let m;
    while ((m = docCodeRe.exec(text)) !== null) {
      const candidate = m[1].trim();
      if (/^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?$/.test(candidate)) continue;
      if (/^\d+\/\d+$/.test(candidate)) continue;
      const normCand = normalizeViText(candidate).replace(/\s+/g, '');
      if (!normCand || normCand === normExclude || seen.has(normCand)) continue;
      seen.add(normCand);
      found.push(candidate);
    }
    return found;
  }

  function parseOutgoingDocument(raw, context = {}) {
    if (!raw || typeof raw !== 'string') return null;
    const normalized = cleanRawText(raw);
    const departments = context.departments || [];

    let docCode = '';
    const codeMatch =
      normalized.match(/Số\s*(?:,\s*)?ký\s*hiệu\s*(?:văn\s*bản\s*đi)?\s*:\s*([^\n]+)/i) ||
      normalized.match(/Số\s*(?:văn\s*bản\s*đi|hiệu|văn\s*bản|đi)\s*:\s*([^\n]+)/i);
    if (codeMatch) {
      docCode = codeMatch[1]
        .split(/\s*[-–]\s*Ngày\s*ban\s*hành\s*:|\s*Ngày\s*ban\s*hành\s*:|\s*Ngày\s*ký\s*:|\s*Loại\s*văn\s*bản\s*:|\s*Người\s*ký\s*:/i)[0]
        .trim();
    }

    let issueDate = '';
    const dateMatch = normalized.match(
      /(?:Ngày\s*ban\s*hành|Ngày\s*ký|Ngày\s*phát\s*hành|Ngày\s*văn\s*bản|Ngày\s*gửi)\s*:\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})/i
    );
    if (dateMatch) {
      issueDate = parseVNDateToISO(dateMatch[1]);
    }

    let title = '';
    const titleMatch = normalized.match(
      /Trích\s*yếu(?:\s*nội\s*dung)?\s*:\s*([\s\S]*?)(?=\n?\s*[-•–]?\s*(?:Số\s*(?:,\s*)?ký\s*hiệu\s*:|Số\s*đi\s*:|Ngày\s*ban\s*hành\s*:|Ngày\s*ký\s*:|Loại\s*văn\s*bản\s*:|Đơn\s*vị\s*soạn\s*thảo\s*:|Người\s*ký\s*:|Người\s*soạn\s*thảo\s*:|Chuyên\s*viên\s*soạn\s*thảo\s*:|Nơi\s*nhận\s*:|Trả\s*lời\s*văn\s*bản\s*:|Tệp\s*đính\s*kèm|$))/i
    );
    if (titleMatch) {
      title = titleMatch[1].replace(/\s+/g, ' ').replace(/\s*[-–]\s*$/, '').trim();
    }

    let signer = '';
    const signerMatch = normalized.match(/(?:Người\s*ký|Lãnh\s*đạo\s*ký)\s*:\s*([^\n]+)/i);
    if (signerMatch) {
      signer = signerMatch[1].split(/\s*Ngày\s*ký\s*:|\s*Chức\s*vụ\s*:|\s*Đơn\s*vị\s*soạn\s*thảo\s*:/i)[0].trim();
    }

    let draftingUnit = '';
    const unitMatch = normalized.match(/(?:Đơn\s*vị\s*soạn\s*thảo|Phòng\s*soạn\s*thảo|Đơn\s*vị\s*trình)\s*:\s*([^\n]+)/i);
    if (unitMatch) {
      draftingUnit = unitMatch[1].split(/\s*Người\s*soạn\s*thảo\s*:|\s*Chuyên\s*viên\s*:|\s*Người\s*ký\s*:/i)[0].trim();
    }
    const matchedDept = matchDepartmentByUnitLabel(draftingUnit, departments);

    let drafter = '';
    const drafterMatch = normalized.match(/(?:Người\s*soạn\s*thảo|Chuyên\s*viên\s*soạn\s*thảo|Người\s*tạo)\s*:\s*([^\n]+)/i);
    if (drafterMatch) {
      drafter = drafterMatch[1].split(/\s*Ngày\s*tạo\s*:|\s*Đơn\s*vị\s*:/i)[0].trim();
    }

    let recipients = '';
    const recMatch = normalized.match(/(?:Nơi\s*nhận|Cơ\s*quan\s*nhận)\s*:\s*([^\n]+)/i);
    if (recMatch) {
      recipients = recMatch[1].trim();
    }

    const replyFieldMatch = normalized.match(/(?:Trả\s*lời\s*văn\s*bản|Phúc\s*đáp\s*văn\s*bản|Văn\s*bản\s*đến\s*liên\s*quan)\s*:\s*([^\n]+)/i);
    const refFromField = replyFieldMatch ? extractReferencedDocCodes(replyFieldMatch[1], docCode) : [];
    const refFromTitle = extractReferencedDocCodes(title, docCode);
    const refFromAll = extractReferencedDocCodes(normalized, docCode);

    const referencedCodes = [];
    const seenRef = new Set();
    for (const c of [...refFromField, ...refFromTitle, ...refFromAll]) {
      const k = normalizeViText(c);
      if (!seenRef.has(k)) {
        seenRef.add(k);
        referencedCodes.push(c);
      }
    }

    if (!docCode && !title && !referencedCodes.length) return null;

    const parts = [];
    if (docCode && issueDate) {
      parts.push(`Đã ban hành VB số ${docCode} ngày ${formatISOToVN(issueDate)}`);
    } else if (docCode) {
      parts.push(`Đã ban hành VB số ${docCode}`);
    } else if (issueDate) {
      parts.push(`Đã ban hành văn bản ngày ${formatISOToVN(issueDate)}`);
    }
    if (title) parts.push(title);

    return {
      fromApi: false,
      docCode,
      issueDate,
      title,
      signer,
      draftingUnit,
      matchedDept,
      drafter,
      recipients,
      relatedDocs: [],
      primaryRefCodes: refFromField,
      referencedCodes,
      suggestedResultContent: parts.join(': ')
    };
  }

  function tokenizeKeywords(text) {
    const stop = new Set([
      've', 'viec', 'bao', 'cao', 'cong', 'van', 'cua', 'cho', 'cac', 'tren', 'dia', 'ban',
      'tinh', 'son', 'la', 'so', 'noi', 'vu', 'nam', 'thang', 'ngay', 'theo', 'gui', 'v/v',
      'trien', 'khai', 'thuc', 'hien', 'ket', 'qua', 'tra', 'loi', 'phuc', 'dap', 'de', 'nghi'
    ]);
    return new Set(
      normalizeViText(text)
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 2 && !stop.has(w))
    );
  }

  /**
   * Xếp hạng danh sách nhiệm vụ phù hợp nhất để phản hồi bằng văn bản đi.
   * Ưu tiên tuyệt đối (+150 điểm) cho văn bản nằm trong API danh-sach-van-ban-lien-quan-dinh-kem!
   */
  function rankCandidateTasksForOutgoing(tasks, outgoingParsed, user) {
    const primaryRefs = (outgoingParsed && outgoingParsed.primaryRefCodes) || [];
    const normPrimary = primaryRefs.map((r) => normalizeViText(r).replace(/\s+/g, ''));
    const allRefs = (outgoingParsed && outgoingParsed.referencedCodes) || [];
    const normAll = allRefs.map((r) => normalizeViText(r).replace(/\s+/g, ''));

    // Tập từ khóa từ trích yếu văn bản đi + trích yếu văn bản liên quan
    const relatedTitles = ((outgoingParsed && outgoingParsed.relatedDocs) || []).map((r) => r.title || '').join(' ');
    const outTokens = tokenizeKeywords(`${(outgoingParsed && outgoingParsed.title) || ''} ${relatedTitles}`);

    return (tasks || [])
      .map((t) => {
        let score = 0;
        const reasons = [];
        const normTaskCode = normalizeViText(t.task_code || '').replace(/\s+/g, '');

        // 1. Khớp trực tiếp với Văn bản liên quan đính kèm / văn bản được phúc đáp
        let matchedPrimary = false;
        for (let i = 0; i < normPrimary.length; i++) {
          const nr = normPrimary[i];
          if (!nr || !normTaskCode) continue;
          if (normTaskCode === nr) {
            score += 150;
            reasons.push(`Khớp VB liên quan ${primaryRefs[i]}`);
            matchedPrimary = true;
            break;
          } else if (normTaskCode.includes(nr) || nr.includes(normTaskCode)) {
            score += 110;
            reasons.push(`Gần khớp VB liên quan ${primaryRefs[i]}`);
            matchedPrimary = true;
            break;
          }
        }

        // 2. Nếu chưa khớp primary, kiểm tra các số VB khác trong trích yếu
        if (!matchedPrimary) {
          for (let i = 0; i < normAll.length; i++) {
            const nr = normAll[i];
            if (!nr || !normTaskCode) continue;
            if (normTaskCode === nr) {
              score += 100;
              reasons.push(`Khớp số VB ${allRefs[i]}`);
              break;
            } else if (normTaskCode.includes(nr) || nr.includes(normTaskCode)) {
              score += 70;
              reasons.push(`Gần khớp số VB ${allRefs[i]}`);
              break;
            }
          }
        }

        // 3. Điểm trùng từ khóa trích yếu
        if (outTokens.size > 0) {
          const taskTokens = tokenizeKeywords(t.title || '');
          let overlap = 0;
          for (const tok of outTokens) {
            if (taskTokens.has(tok)) overlap++;
          }
          if (overlap > 0) {
            const sim = Math.round((overlap / Math.max(outTokens.size, 1)) * 40);
            score += sim;
            if (overlap >= 2) reasons.push(`Trùng ${overlap} từ khóa`);
          }
        }

        if (t.computed_status !== 'hoan_thanh') {
          score += 10;
        }

        const isOwner = user ? Number(t.owner_department_id) === Number(user.department_id) : false;
        const canSubmitResult = user
          ? user.role === 'VPS'
            ? t.created_by_role === 'VPS' && isOwner
            : isOwner
          : false;
        const canVpsConfirm = Boolean(
          user && user.role === 'VPS' && t.created_by_role === 'VPS' && !isOwner && t.computed_status === 'cho_xac_nhan'
        );

        return {
          ...t,
          _matchScore: score,
          _matchReasons: reasons,
          _canSubmitResult: canSubmitResult,
          _canVpsConfirm: canVpsConfirm
        };
      })
      .sort((a, b) => {
        if (b._matchScore !== a._matchScore) return b._matchScore - a._matchScore;
        return Number(b.id) - Number(a.id);
      });
  }

  return {
    DEPT_ALIAS_BY_CODE,
    parseVNDateToISO,
    formatISOToVN,
    normalizeViText,
    inferSourceType,
    matchDepartmentByUnitLabel,
    parseIOfficeDirectives,
    detectDeadlineFromText,
    detectDepartmentsFromDirective,
    detectStaffFromDirectives,
    detectDocumentDirection,
    parseIncomingFromIOfficeApi,
    parseOutgoingFromIOfficeApi,
    parseIncomingDocument,
    extractReferencedDocCodes,
    parseOutgoingDocument,
    rankCandidateTasksForOutgoing
  };
});
