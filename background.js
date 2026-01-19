// Service worker for the extension

// Handle extension icon click - open settings
chrome.action.onClicked.addListener((tab) => {
  chrome.tabs.create({
    url: chrome.runtime.getURL('settings.html')
  });
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  // Open settings
  if (request.action === 'openSettings') {
    chrome.tabs.create({
      url: chrome.runtime.getURL('settings.html')
    });
    sendResponse({ success: true });
  }

  return true;
});
