/**
 * Regression: Chromium ↔ WebKit stands in for Android Chrome ↔ iPhone Safari.
 * The first ICE attempt allows every path and must pick a direct one on a LAN. A relay-only
 * retry happens only after that attempt fails (as on networks that block UDP).
 */
import { test, expect, chromium, webkit, type Page, type Browser } from '@playwright/test';

async function boot(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } });
  await context.addInitScript(() => localStorage.setItem('chessduo.family.v1', JSON.stringify({ me: 'dad' })));
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByText('Other ways to join')).toBeVisible({ timeout: 15_000 });
  return { context, page };
}

async function debug(page: Page) {
  return page.evaluate(() => (window as any).__chessDuoDebug);
}

async function waitForBoard(page: Page, ms: number) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if ((await page.locator('.board .piece').count()) === 32) return Date.now() - start;
    await page.waitForTimeout(400);
  }
  return -1;
}

test('Chromium host + WebKit guest can play, preferring the direct path', async () => {
  // Expose local IPs so host candidates work on this machine (same idea as Safari on a LAN).
  const chrome = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const safari = await webkit.launch();
  try {
    const host = await boot(chrome);
    const guest = await boot(safari);

    await host.page.getByRole('button', { name: /Other ways to join/ }).click(); // the room-code flow is hidden by default
    await host.page.getByText('Create online game').click();
    await host.page.locator('#f-name').fill('Dad');
    await host.page.locator('#go').click();
    await expect(host.page.locator('.code span')).toHaveCount(5, { timeout: 20_000 });
    const room = (await host.page.locator('.code').innerText()).replace(/\s+/g, '');
    expect(room).toMatch(/^[A-Z0-9]{5}$/);

    await guest.page.getByRole('button', { name: /Other ways to join/ }).click();
    await guest.page.getByText('Join with code').click();
    await guest.page.locator('#f-name').fill('Sam');
    await guest.page.locator('#f-code').fill(room);
    const t0 = Date.now();
    await guest.page.locator('#go').click();

    const hostMs = await waitForBoard(host.page, 55_000);
    const guestMs = await waitForBoard(guest.page, 10_000);
    if (hostMs < 0 || guestMs < 0) {
      const hdbg = await debug(host.page);
      const gdbg = await debug(guest.page);
      const hTxt = (await host.page.locator('#lobby-status, #status, h2').allInnerTexts()).join(' | ');
      const gTxt = (await guest.page.locator('#lobby-status, #status, h2').allInnerTexts()).join(' | ');
      await host.page.screenshot({ path: 'test-results/host-lobby.png', fullPage: true });
      await guest.page.screenshot({ path: 'test-results/guest-lobby.png', fullPage: true });
      throw new Error(`did not reach the board (${Date.now() - t0}ms)\nhost: ${hTxt} ${JSON.stringify(hdbg)}\nguest: ${gTxt} ${JSON.stringify(gdbg)}`);
    }

    const hdbg = await debug(host.page);
    const gdbg = await debug(guest.page);
    // This launch exposes local IPs (LAN-like, as with Safari on Wi-Fi). The first,
    // unchanged 1.0.2 ICE attempt must succeed — falling back here would mean we broke that path.
    expect(gdbg?.usedFallback, `guest should stay on the direct path: ${JSON.stringify(gdbg)} (board in ${hostMs}ms)`).toBe(false);
    expect(gdbg?.iceMode).toBe('direct');
    expect(hdbg?.usedFallback).toBe(false);
    expect(hdbg?.iceMode).toBe('direct');

    await host.page.locator('.sq[data-sq="e2"]').click();
    await host.page.locator('.sq[data-sq="e4"]').click();
    await expect(host.page.locator('#moves')).toContainText('e4', { timeout: 10_000 });
    await expect(guest.page.locator('#moves')).toContainText('e4', { timeout: 15_000 });
  } finally {
    await chrome.close();
    await safari.close();
  }
});
