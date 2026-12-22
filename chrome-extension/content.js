'use strict';

/**
 * Dự phòng: Chạy trên từng frame của tab hiện tại (qua chrome.scripting.executeScript)
 * để trích xuất văn bản bôi đen hoặc bảng/form khi không có dữ liệu API VNPT-iOffice.
 * Đã loại trừ hoàn toàn hàng tiêu đề bảng (thead / toàn bộ th) và giá trị trùng tên nhãn cột.
 */
(function extractSNVDocumentFromFrame() {
  try {
    const clean = (s) =>
      String(s || '')
        .replace(/\u00a0/g, ' ')
        .replace(/[\u200b-\u200d\ufeff]/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    const selection = window.getSelection ? clean(window.getSelection().toString()) : '';

    const KNOWN_LABEL_RE =
      /^(?:số\s*,?\s*ký\s*hiệu|số\s*ký\s*hiệu|số\s*hiệu|số\s*đến|số\s*đi|số\s*văn\s*bản(?:\s*đi)?|ngày\s*ban\s*hành|ngày\s*đến|ngày\s*ký|ngày\s*phát\s*hành|ngày\s*duyệt|cơ\s*quan\s*ban\s*hành|trích\s*yếu(?:\s*nội\s*dung)?|hạn\s*xử\s*lý|loại\s*văn\s*bản|người\s*ký|lãnh\s*đạo\s*ký|lãnh\s*đạo\s*phê\s*duyệt|đơn\s*vị\s*soạn\s*thảo|phòng\s*soạn\s*thảo|người\s*soạn\s*thảo|chuyên\s*viên\s*soạn\s*thảo|nơi\s*nhận|cơ\s*quan\s*nhận|trả\s*lời\s*văn\s*bản|bút\s*phê(?:\s*lãnh\s*đạo)?|ý\s*kiến\s*chỉ\s*đạo|độ\s*khẩn|độ\s*mật|tệp\s*đính\s*kèm|trạng\s*thái|thao\s*tác)$/i;

    const structuredLines = [];
    const seenLines = new Set();
    const pushLine = (label, value) => {
      const l = clean(label).replace(/[:：*]+$/, '').trim();
      const v = clean(value).replace(/^[:：]\s*/, '').trim();
      if (!l || !v || l.length > 60 || v.length > 2000) return;
      if (l.toLowerCase() === v.toLowerCase()) return;
      // Chặn tuyệt đối trường hợp ghép 2 tiêu đề cột bảng thành "Số ký hiệu: Trích yếu"
      if (KNOWN_LABEL_RE.test(v)) return;
      const line = `${l}: ${v}`;
      if (!seenLines.has(line)) {
        seenLines.add(line);
        structuredLines.push(line);
      }
    };

    const rows = document.querySelectorAll('tr');
    for (const tr of rows) {
      // Bỏ qua toàn bộ hàng tiêu đề bảng danh sách
      if (tr.closest('thead')) continue;
      const cells = Array.from(tr.children).filter((el) => el.tagName === 'TD' || el.tagName === 'TH');
      if (cells.length < 2 || cells.length > 6) continue;
      if (cells.every((c) => c.tagName === 'TH')) continue;

      for (let i = 0; i < cells.length - 1; i += 2) {
        const label = clean(cells[i].innerText).replace(/[:：*]+$/, '').trim();
        if (!KNOWN_LABEL_RE.test(label)) continue;
        const valCell = cells[i + 1];
        const inputEl = valCell.querySelector('input:not([type="hidden"]), textarea, select');
        let val = '';
        if (inputEl) {
          if (inputEl.tagName === 'SELECT') {
            val = inputEl.options[inputEl.selectedIndex] ? inputEl.options[inputEl.selectedIndex].text : '';
          } else {
            val = inputEl.value || '';
          }
        }
        if (!val) val = valCell.innerText;
        pushLine(label, val);
      }
    }

    let bodyText = '';
    const activeModals = Array.from(
      document.querySelectorAll('.modal.in, .modal.show, [role="dialog"], .ui-dialog:not([style*="display: none"])')
    ).filter((el) => el.offsetParent !== null && clean(el.innerText).length > 40);

    if (activeModals.length) {
      bodyText = activeModals[activeModals.length - 1].innerText || '';
    } else if (document.body) {
      bodyText = document.body.innerText || '';
    }

    return {
      url: window.location.href || '',
      title: document.title || '',
      selection,
      structuredText: structuredLines.join('\n'),
      bodyText: bodyText.slice(0, 40000)
    };
  } catch (err) {
    return {
      url: '',
      title: '',
      selection: '',
      structuredText: '',
      bodyText: '',
      error: String(err && err.message ? err.message : err)
    };
  }
})();
