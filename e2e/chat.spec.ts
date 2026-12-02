/**
 * 1.2.0 chat: two browser contexts (host + guest via #join) over the real PeerJS/WebRTC path.
 * Runs at Android-size (360x740) and iPhone-size (390x844) and saves screenshots to shots/1.2.0/.
 */
import { test, expect, chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = 'shots/1.2.0';
mkdirSync(SHOTS, { recursive: true });

const SIZES = [
  { tag: 'android-360x740', width: 360, height: 740 },
  { tag: 'iphone-390x844', width: 390, height: 844 },
];

async function phone(browser: Browser, vp: { width: number; height: number }, me: 'dad' | 'mom' | 'kid1' | 'kid2') {
  const context: BrowserContext = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await context.addInitScript(
    (who) => {
      if (!localStorage.getItem('chessduo.family.v1')) localStorage.setItem('chessduo.family.v1', JSON.stringify({ me: who }));
      if (!localStorage.getItem('chessduo.settings.v1')) localStorage.setItem('chessduo.settings.v1', JSON.stringify({ sound: false }));
    },
    me,
  );
  const page = await context.newPage();
  return { context, page };
}

async function boardReady(page: Page) {
  await expect(page.locator('.board .piece')).toHaveCount(32, { timeout: 60_000 });
}

async function sendTyped(page: Page, text: string) {
  await page.locator('#chat-in').fill(text);
  await page.locator('#chat-send').click();
}

const lines = (page: Page) => page.locator('#chat-log .msg').allInnerTexts();

for (const vp of SIZES) {
  test(`chat: host + guest, badge, taunt, persistence, layout @ ${vp.tag}`, async () => {
    const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
    try {
      const host = await phone(browser, vp, 'dad');
      const guest = await phone(browser, vp, 'kid1');

      // No room code: Dad opens first and waits; Kid 1 taps "Play Dad" and the phones find each other.
      await host.page.goto('/');
      await host.page.getByRole('button', { name: /Play Kid 1/ }).click();
      await expect(host.page.locator('#fam-title')).toHaveText(/Waiting for Kid 1/, { timeout: 30_000 });
      await guest.page.goto('/');
      await guest.page.getByRole('button', { name: /Play Dad/ }).click();
      await boardReady(host.page);
      await boardReady(guest.page);

      // Chat button is there, no badge yet; page doesn't scroll sideways; board geometry is stable.
      await expect(host.page.locator('.act.chat')).toBeVisible();
      await expect(guest.page.locator('.act.chat .badge')).toHaveCount(0);
      const box0 = await guest.page.locator('.board').boundingBox();
      for (const p of [host.page, guest.page]) {
        expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const b = await p.locator('.act.chat').boundingBox();
        expect(b!.x).toBeGreaterThanOrEqual(0);
        expect(b!.x + b!.width).toBeLessThanOrEqual(vp.width);
        expect(b!.y + b!.height).toBeLessThanOrEqual(vp.height);
      }

      // Host chats (typed) and sends a ready-made taunt. Guest's sheet is closed: badge + toast preview.
      await host.page.locator('.act.chat').click();
      await expect(host.page.locator('.sheet.chat')).toBeVisible();
      await expect(host.page.locator('.taunts .chip')).toHaveCount(6);
      await expect(host.page.locator('.taunts .chip', { hasText: 'Nice try, kid' })).toHaveCount(1);
      await sendTyped(host.page, 'Ready to lose, kid? 😏');
      await expect(host.page.locator('#chat-in')).toBeFocused(); // keyboard stays up after sending
      await host.page.waitForTimeout(300); // light rate limit between sends
      await host.page.locator('.chip', { hasText: 'Checkmate incoming' }).click();

      await expect(guest.page.locator('.act.chat .badge')).toHaveText('2', { timeout: 15_000 });
      await expect(guest.page.locator('.toast').last()).toContainText('Dad');
      const box1 = await guest.page.locator('.board').boundingBox();
      expect(box1).toEqual(box0); // the badge doesn't move the board
      await guest.page.screenshot({ path: `${SHOTS}/${vp.tag}-1-game-unread-badge.png` });

      // Guest opens the sheet: unread clears, both lines are there from "Dad"; guest sends a taunt + typed text.
      await guest.page.locator('.act.chat').click();
      await expect(guest.page.locator('.act.chat .badge')).toHaveCount(0);
      const g1 = await lines(guest.page);
      expect(g1).toHaveLength(2);
      expect(g1[0]).toContain('Dad');
      expect(g1[0]).toContain('Ready to lose, kid? 😏');
      expect(g1[1]).toContain('Checkmate incoming 😏');
      await expect(guest.page.locator('.chip', { hasText: 'Nice try, old man' })).toHaveCount(1); // Kid role
      await guest.page.locator('.chip', { hasText: 'Nice try, old man' }).click();
      await guest.page.waitForTimeout(300);
      await sendTyped(guest.page, "Your <b>knight</b> is hanging & so is your dignity");

      // Host's sheet is open: both arrive live, no badge, markup shown as text.
      await expect(host.page.locator('#chat-log .msg')).toHaveCount(4, { timeout: 15_000 });
      await expect(host.page.locator('.act.chat .badge')).toHaveCount(0);
      const h = await lines(host.page);
      expect(h[2]).toContain('Kid 1');
      expect(h[2]).toContain('Nice try, old man 😎');
      expect(h[3]).toContain('Your <b>knight</b> is hanging & so is your dignity');
      expect(await host.page.locator('#chat-log b').count()).toBe(0);
      expect(h[0]).toContain('You');
      for (const [p, tag] of [[host.page, 'host-chat-sheet'], [guest.page, 'guest-chat-sheet']] as const) {
        const input = await p.locator('#chat-in').boundingBox();
        expect(input!.y + input!.height).toBeLessThanOrEqual(vp.height); // input visible
        const sheet = await p.locator('.sheet.chat').boundingBox();
        expect(sheet!.height).toBeLessThanOrEqual(vp.height * 0.6); // leaves the top of the screen free
        await p.screenshot({ path: `${SHOTS}/${vp.tag}-2-${tag}.png` });
      }

      // A message that arrives while the guest is on the game view -> unread persists across a reload.
      await guest.page.keyboard.press('Escape');
      await guest.page.locator('.sheet-back').click({ position: { x: 10, y: 10 } });
      await expect(guest.page.locator('.sheet.chat')).toHaveCount(0);
      await host.page.waitForTimeout(300);
      await sendTyped(host.page, 'Still thinking?');
      await expect(guest.page.locator('.act.chat .badge')).toHaveText('1', { timeout: 15_000 });
      await guest.page.reload();
      await expect(guest.page.locator('.act.chat .badge')).toHaveText('1', { timeout: 30_000 });

      // Reload the host: the saved game resumes and the transcript comes back with it.
      await host.page.reload();
      await expect(host.page.locator('.act.chat')).toBeVisible({ timeout: 30_000 });
      await host.page.locator('.act.chat').click();
      const after = await lines(host.page);
      expect(after).toHaveLength(5);
      expect(after[4]).toContain('Still thinking?');
      expect(after[4]).toContain('You');
      // …and the reconnected guest sees live messages again.
      await boardReady(guest.page);
      await expect(guest.page.locator('.conn-dot.ok, .conn-dot.good, .conn-dot').first()).toBeVisible();
      await host.page.waitForTimeout(300);
      await expect.poll(async () => {
        await sendTyped(host.page, 'back online');
        return guest.page.locator('.act.chat .badge').count();
      }, { timeout: 30_000, intervals: [1500] }).toBeGreaterThan(0);
      await host.page.screenshot({ path: `${SHOTS}/${vp.tag}-3-host-after-reload.png` });

      await host.context.close();
      await guest.context.close();
    } finally {
      await browser.close();
    }
  });
}

test('pass & play has no chat button', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('chessduo.family.v1', JSON.stringify({ me: 'dad' })));
  await page.goto('/');
  await page.getByText('Pass & play').click();
  await page.locator('#go').click();
  await expect(page.locator('.board .piece')).toHaveCount(32);
  await expect(page.locator('.act.chat')).toHaveCount(0);
  await expect(page.locator('[data-act="emote"]')).toHaveCount(0);
});
