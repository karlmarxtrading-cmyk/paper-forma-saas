browser.runtime.onMessage.addListener(async ({zoom}, sender) => {
  await browser.tabs.setZoom(sender.tab.id, zoom);
  return browser.tabs.getZoom(sender.tab.id);
});
