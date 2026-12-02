import { chromium, webkit } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const out = resolve('shots/1.1.1');
mkdirSync(out, { recursive: true });
const url = 'http://127.0.0.1:4173/';
const widths = [320, 360, 390, 412, 1280];

async function shoot(kind, launch) {
  const browser = await launch({ args: kind === 'chromium' ? ['--disable-features=WebRtcHideLocalIpsWithMdns'] : [] });
  try {
    for (const w of widths) {
      const h = w >= 1000 ? 800 : 800;
      const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'networkidle' });
      await page.getByRole('heading', { name: /Daddy's Amazing Chess App/i }).waitFor();
      const path = `${out}/home-${kind}-${w}.png`;
      await page.screenshot({ path, fullPage: false });
      const box = await page.locator('h1.wordmark').boundingBox();
      const rook = await page.locator('h1.wordmark .rook').first().boundingBox();
      const text = await page.locator('h1.wordmark .wordmark-text').boundingBox();
      const fs = await page.locator('h1.wordmark').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const rooks = await page.locator('h1.wordmark .rook').evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height };
        }),
      );
      const tb = await page.locator('h1.wordmark .wordmark-text').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
      const leftGap = tb.x - (rooks[0].x + rooks[0].w);
      const rightGap = rooks[1].x - (tb.x + tb.w);
      const overflowLeft = rooks[0].x < 0 || (box && box.x < -0.5);
      const overflowRight = box && box.x + box.width > w + 0.5;
      console.log(
        `${kind} ${w}: font=${fs.toFixed(1)} rook=${rook?.width.toFixed(1)}x${rook?.height.toFixed(1)} text=${text?.width.toFixed(1)}x${text?.height.toFixed(1)} wordmark=${box?.width.toFixed(1)}x${box?.height.toFixed(1)} leftGap=${leftGap.toFixed(1)} rightGap=${rightGap.toFixed(1)} overflow=${overflowLeft||overflowRight} -> ${path}`,
      );
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

await shoot('chromium', (o) => chromium.launch(o));
await shoot('webkit', () => webkit.launch());
