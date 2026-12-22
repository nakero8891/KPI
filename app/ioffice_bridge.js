'use strict';

/**
 * Chạy ở ISOLATED world trên *.vnptioffice.vn.
 * Nhận dữ liệu JSON từ ioffice_hook.js qua window.postMessage
 * và gom nhóm theo văn bản hiện tại vào chrome.storage.local (key: snv_ioffice_capture).
 */
(function installSNVIOfficeBridge() {
  if (window.__SNV_IOFFICE_BRIDGE_INSTALLED__) return;
  window.__SNV_IOFFICE_BRIDGE_INSTALLED__ = true;

  function parseQueryParam(urlStr, key) {
    try {
      const u = new URL(urlStr, window.location.origin);
      return u.searchParams.get(key) || '';
    } catch {
      const m = String(urlStr || '').match(new RegExp(`[?&]${key}=([^&]+)`));
      return m ? decodeURIComponent(m[1]) : '';
    }
  }

  let writeQueue = Promise.resolve();

  function updateCapture(msg) {
    writeQueue = writeQueue
      .then(async () => {
        const stored = await chrome.storage.local.get(['snv_ioffice_capture']);
        const cap = stored.snv_ioffice_capture || {
          lastDirection: 'incoming',
          incoming: null,
          outgoing: null,
          relatedByMaVb: {},
          updatedAt: 0
        };
        if (!cap.relatedByMaVb || typeof cap.relatedByMaVb !== 'object') {
          cap.relatedByMaVb = {};
        }

        const now = msg.capturedAt || Date.now();
        const kind = msg.kind;
        const payload = msg.payload;

        if (kind === 'incoming_detail') {
          const data = payload && payload.data ? payload.data : payload;
          if (!data || typeof data !== 'object') return;
          const maVbDen = String(data.ma_van_ban_den_kc || '');
          const maVbKc = String(data.ma_van_ban_kc || '');
          const prev = cap.incoming || {};
          const sameDoc = maVbDen && prev.maVanBanDen && String(prev.maVanBanDen) === maVbDen;
          const relatedDocs = (maVbKc && cap.relatedByMaVb[maVbKc]) || (sameDoc ? prev.relatedDocs : []) || [];
          cap.incoming = {
            maVanBanDen: maVbDen,
            maVanBanKc: maVbKc,
            detail: data,
            directives: sameDoc ? prev.directives || [] : [],
            relatedDocs,
            pageUrl: msg.pageUrl || '',
            capturedAt: now
          };
          cap.lastDirection = 'incoming';
          cap.updatedAt = now;
        } else if (kind === 'incoming_directives') {
          const list = Array.isArray(payload) ? payload : (Array.isArray(payload && payload.data) ? payload.data : []);
          const maVbDenFromUrl = parseQueryParam(msg.url, 'ma_van_ban_den');
          const prev = cap.incoming || {};
          const sameDoc = !maVbDenFromUrl || !prev.maVanBanDen || String(prev.maVanBanDen) === String(maVbDenFromUrl);
          cap.incoming = {
            maVanBanDen: maVbDenFromUrl || prev.maVanBanDen || '',
            maVanBanKc: sameDoc ? prev.maVanBanKc || '' : '',
            detail: sameDoc ? prev.detail || null : null,
            directives: list,
            relatedDocs: sameDoc ? prev.relatedDocs || [] : [],
            pageUrl: msg.pageUrl || prev.pageUrl || '',
            capturedAt: now
          };
          cap.lastDirection = 'incoming';
          cap.updatedAt = now;
        } else if (kind === 'outgoing_detail') {
          const data = payload && payload.data ? payload.data : payload;
          if (!data || typeof data !== 'object') return;
          const maVbDi = String(data.ma_van_ban_di_kc || '');
          const maVbKc = String(data.ma_van_ban_kc || '');
          const prev = cap.outgoing || {};
          const sameDoc = maVbDi && prev.maVanBanDi && String(prev.maVanBanDi) === maVbDi;
          const relatedDocs = (maVbKc && cap.relatedByMaVb[maVbKc]) || (sameDoc ? prev.relatedDocs : []) || [];
          cap.outgoing = {
            maVanBanDi: maVbDi,
            maVanBanKc: maVbKc,
            detail: data,
            relatedDocs,
            pageUrl: msg.pageUrl || '',
            capturedAt: now
          };
          cap.lastDirection = 'outgoing';
          cap.updatedAt = now;
        } else if (kind === 'related_docs') {
          const list = Array.isArray(payload && payload.data) ? payload.data : (Array.isArray(payload) ? payload : []);
          const maVb = String(parseQueryParam(msg.url, 'ma_van_ban') || '');
          if (maVb) {
            cap.relatedByMaVb[maVb] = list;
            // Giữ tối đa 15 văn bản gần nhất trong cache để tiết kiệm dung lượng storage
            const keys = Object.keys(cap.relatedByMaVb);
            if (keys.length > 15) {
              delete cap.relatedByMaVb[keys[0]];
            }
          }
          if (cap.outgoing && (!maVb || String(cap.outgoing.maVanBanKc) === maVb)) {
            cap.outgoing.relatedDocs = list;
            cap.outgoing.capturedAt = now;
          }
          if (cap.incoming && maVb && String(cap.incoming.maVanBanKc) === maVb) {
            cap.incoming.relatedDocs = list;
            cap.incoming.capturedAt = now;
          }
          cap.updatedAt = now;
        }

        await chrome.storage.local.set({ snv_ioffice_capture: cap });
      })
      .catch(() => {});
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== 'SNV_IOFFICE_HOOK' || !msg.kind) return;
    updateCapture(msg);
  });
})();
