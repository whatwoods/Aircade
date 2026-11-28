// 横屏布局截图：pnpm tsx scripts/wide-shots.ts <输出目录> [宽x高 ...]
import { chromium } from 'playwright-core';

const out = process.argv[2] ?? 'wide-shots';
const sizes = (process.argv.length > 3 ? process.argv.slice(3) : ['1920x1080', '1440x900', '1280x720', '390x844']).map((s) => s.split('x').map(Number));
const url = process.env.URL ?? 'http://localhost:5104/?debug=1&seed=7';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
for (const [w, h] of sizes) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  page.on('console', (m) => m.type() === 'error' && console.log('console', m.text()));
  await page.goto(url);
  await page.waitForFunction(() => (window as any).__game);
  await page.waitForTimeout(800);
  await page.evaluate(() => { const g = (window as any).__game; g.skipTutorial(); g.gotoRound(6); });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/${w}x${h}-arrange.png` });
  const r = await page.evaluate(() => { const g = (window as any).__game; return g.itemRect(g.state().bag[0].uid); });
  if (r) {
    await page.mouse.click(r.x + r.w / 2, r.y + r.h / 2);
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${out}/${w}x${h}-detail.png` });
    await page.mouse.click(5, h - 5);
    await page.waitForTimeout(500);
  }
  await page.evaluate(() => (window as any).__game.startBattle());
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `${out}/${w}x${h}-battle.png` });
  await page.evaluate(() => (window as any).__game.timeScale?.(8));
  await page.waitForFunction(() => (window as any).__game.state().phase === 'result', null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/${w}x${h}-result.png` });
  await page.close();
}
await browser.close();
