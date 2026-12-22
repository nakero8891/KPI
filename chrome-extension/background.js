'use strict';

chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: 'snv-open-sidepanel',
        title: 'Mở bảng SNV Sơn La (Lấy văn bản đến/đi)',
        contexts: ['page', 'selection', 'frame']
      });
    });
  } catch {
    // Ignore context menu setup errors
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'snv-open-sidepanel' || !tab || !tab.id) return;
  if (info.selectionText) {
    await chrome.storage.local.set({
      snv_pending_selection: {
        text: info.selectionText,
        url: tab.url || '',
        title: tab.title || '',
        savedAt: Date.now()
      }
    });
  }
  if (chrome.sidePanel && chrome.sidePanel.open) {
    try {
      await chrome.sidePanel.open({ tabId: tab.id });
    } catch {
      // Fallback
    }
  }
});
