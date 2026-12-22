'use strict';

/**
 * Chạy ở MAIN world (document_start) trên *.vnptioffice.vn.
 * Lắng nghe chỉ-đọc (read-only) phản hồi JSON của 4 API VNPT-iOffice 4.0:
 *  1. /api/van-ban-den/van-ban-den-chi-tiet
 *  2. /api/van-ban-den/but-phe-lanh-dao-chuoi
 *  3. /api/van-ban-di/chi-tiet-van-ban-di
 *  4. /api/van-ban/danh-sach-van-ban-lien-quan-dinh-kem
 * Hỗ trợ đầy đủ cả window.fetch và XMLHttpRequest (kể cả responseType = 'json' của Angular HttpClient).
 */
(function installSNVIOfficeHook() {
  if (window.__SNV_IOFFICE_HOOK_INSTALLED__) return;
  window.__SNV_IOFFICE_HOOK_INSTALLED__ = true;

  function classifyApiUrl(urlStr) {
    const u = String(urlStr || '');
    if (u.includes('/api/van-ban-den/van-ban-den-chi-tiet')) return 'incoming_detail';
    if (u.includes('/api/van-ban-den/but-phe-lanh-dao-chuoi')) return 'incoming_directives';
    if (u.includes('/api/van-ban-di/chi-tiet-van-ban-di')) return 'outgoing_detail';
    if (u.includes('/api/van-ban/danh-sach-van-ban-lien-quan-dinh-kem')) return 'related_docs';
    return null;
  }

  function emitCaptured(kind, url, payload) {
    try {
      if (!payload || typeof payload !== 'object') return;
      window.postMessage(
        {
          source: 'SNV_IOFFICE_HOOK',
          kind,
          url: String(url || ''),
          pageUrl: window.location.href || '',
          pageTitle: document.title || '',
          payload,
          capturedAt: Date.now()
        },
        '*'
      );
    } catch {
      // Ignore postMessage errors
    }
  }

  // 1. Hook window.fetch
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      const req = args[0];
      const reqUrl = typeof req === 'string' ? req : (req && req.url ? req.url : '');
      const kind = classifyApiUrl(reqUrl);
      const promise = origFetch.apply(this, args);
      if (kind) {
        promise
          .then((response) => {
            if (!response || !response.ok) return;
            const cloned = response.clone();
            cloned
              .json()
              .then((json) => emitCaptured(kind, response.url || reqUrl, json))
              .catch(() => {});
          })
          .catch(() => {});
      }
      return promise;
    };
  }

  // 2. Hook XMLHttpRequest (hỗ trợ cả responseType === 'json' của Angular HttpClient và text thông thường)
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__snvApiUrl = String(url || '');
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    const kind = classifyApiUrl(this.__snvApiUrl);
    if (kind) {
      this.addEventListener('load', function () {
        try {
          if (this.status < 200 || this.status >= 300) return;
          let json = null;
          if (this.responseType === 'json') {
            json = this.response;
          } else if (!this.responseType || this.responseType === 'text') {
            if (this.responseText) json = JSON.parse(this.responseText);
          } else if (this.responseType === 'blob' && this.response && typeof this.response.text === 'function') {
            this.response.text().then((txt) => {
              try {
                emitCaptured(kind, this.responseURL || this.__snvApiUrl, JSON.parse(txt));
              } catch {
                // ignore
              }
            });
            return;
          }
          if (json) {
            emitCaptured(kind, this.responseURL || this.__snvApiUrl, json);
          }
        } catch {
          // Ignore non-JSON responses
        }
      });
    }
    return origSend.apply(this, args);
  };
})();
