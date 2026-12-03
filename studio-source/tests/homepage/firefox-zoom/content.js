document.addEventListener('pf-test-zoom', async () => {
  const root = document.documentElement;
  const actual = await browser.runtime.sendMessage({zoom: Number(root.dataset.testZoom)});
  root.setAttribute('data-applied-zoom', String(actual));
});
