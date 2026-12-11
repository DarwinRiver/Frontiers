// Runs browser.html in headless Chromium with Playwright and prints the log
// node browser-run.cjs [query string]
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('pageerror', e => console.error('page error:', e.message));
  await page.goto('http://localhost:8080/browser.html' + (process.argv[2] || ''));
  await page.waitForFunction(() => window.benchResults, null, { timeout: 0 });
  console.log(await page.textContent('#log'));
  await browser.close();
})();
