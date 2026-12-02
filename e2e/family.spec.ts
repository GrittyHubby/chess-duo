/**
 * 1.2.0 family play: no room codes. Two browser contexts find each other through the deterministic
 * pair id; whoever opens first hosts, the other joins as guest. Also: #play links, simultaneous
 * opens, and a seat swap when the host leaves.
 */
import { test, expect, chromium, webkit, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = 'shots/1.2.0';
mkdirSync(SHOTS, { recursive: true });
const FLAGS = { args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] };

async function phone(browser: Browser, me: string | null, vp = { width: 390, height: 844 }) {
  const context: BrowserContext = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await context.addInitScript((who) => {
    localStorage.setItem('chessduo.settings.v1', JSON.stringify({ sound: false }));
    if (who && !localStorage.getItem('chessduo.family.v1')) localStorage.setItem('chessduo.family.v1', JSON.stringify({ me: who }));
  }, me);
  const page = await context.newPage();
  return { context, page };
}
const boardReady = (p: Page) => expect(p.locator('.board .piece')).toHaveCount(32, { timeout: 60_000 });

async function move(pages: Page[], from: string, to: string) {
  let mover: Page | undefined;
  await expect
    .poll(async () => {
      for (const p of pages) if (((await p.locator('#status').textContent()) ?? '').includes('Your move')) mover = p;
      return !!mover;
    }, { timeout: 20_000 })
    .toBe(true);
  await mover!.locator(`.sq[data-sq="${from}"]`).click();
  await mover!.locator(`.sq[data-sq="${to}"]`).click();
}

test('no code: first phone waits, second phone taps Play and they connect and chat', async () => {
  const browser = await chromium.launch(FLAGS);
  try {
    const dad = await phone(browser, 'dad');
    const mom = await phone(browser, null); // brand-new phone: sees the one-time picker
    await dad.page.goto('/');
    await dad.page.screenshot({ path: `${SHOTS}/family-iphone-390x844-1-home.png` });
    await dad.page.getByRole('button', { name: /Play Mom/ }).click();
    await expect(dad.page.locator('#fam-title')).toHaveText(/Waiting for Mom/, { timeout: 30_000 });
    await expect(dad.page.getByRole('button', { name: 'Share link' })).toBeVisible();
    await dad.page.screenshot({ path: `${SHOTS}/family-iphone-390x844-2-waiting-share-link.png` });

    await mom.page.goto('/');
    await expect(mom.page.getByText('Who are you?')).toBeVisible();
    await mom.page.screenshot({ path: `${SHOTS}/family-iphone-390x844-0-picker.png` });
    await mom.page.getByRole('button', { name: 'Mom' }).click();
    await expect(mom.page.getByRole('button', { name: /Play Dad/ })).toBeVisible();
    await expect(mom.page.getByText('Join with code')).toHaveCount(0); // codes hidden by default
    await mom.page.getByRole('button', { name: /Play Dad/ }).click();
    await boardReady(dad.page);
    await boardReady(mom.page);
    await expect(dad.page.locator('#room-pill')).toContainText('vs Mom');
    await expect(mom.page.locator('#room-pill')).toContainText('vs Dad');
    await expect(dad.page.locator('.pname').first()).toContainText('Mom');

    // chat works over the code-less link; the taunt follows who you're playing (Mom is neither dad nor kid)
    await dad.page.locator('.act.chat').click();
    await expect(dad.page.locator('.chip', { hasText: 'Nice try 😎' })).toHaveCount(1);
    await dad.page.locator('#chat-in').fill('Hi Mom, prepare to lose');
    await dad.page.locator('#chat-send').click();
    await expect(mom.page.locator('.act.chat .badge')).toHaveText('1', { timeout: 15_000 });
    await mom.page.locator('.act.chat').click();
    await expect(mom.page.locator('#chat-log .msg').first()).toContainText('Hi Mom, prepare to lose');
    await expect(mom.page.locator('.chip', { hasText: 'Nice try, old man' })).toHaveCount(1); // Mom is playing Dad
    await mom.page.locator('#chat-in').fill('We will see 😏');
    await mom.page.locator('#chat-send').click();
    await expect(dad.page.locator('#chat-log .msg')).toHaveCount(2, { timeout: 15_000 });
    await dad.page.locator('.sheet-back').click({ position: { x: 10, y: 10 } });
    await mom.page.locator('.sheet-back').click({ position: { x: 10, y: 10 } });
    await move([dad.page, mom.page], 'e2', 'e4');
    await expect(dad.page.locator('#moves')).toContainText('e4');
    await expect(mom.page.locator('#moves')).toContainText('e4');
  } finally {
    await browser.close();
  }
});

test('#play link on a brand-new phone: pick who you are, then straight into the game', async () => {
  const browser = await chromium.launch(FLAGS);
  try {
    const dad = await phone(browser, 'dad');
    const kid = await phone(browser, null, { width: 360, height: 740 });
    await dad.page.goto('/');
    await dad.page.getByRole('button', { name: /Play Kid 1/ }).click();
    await expect(dad.page.locator('#fam-title')).toHaveText(/Waiting for Kid 1/, { timeout: 30_000 });
    await kid.page.goto('/#play=dad');
    await expect(kid.page.getByText('Who are you?')).toBeVisible();
    await kid.page.getByRole('button', { name: 'Kid 1' }).click();
    await boardReady(kid.page);
    await boardReady(dad.page);
    await expect(kid.page.locator('#room-pill')).toContainText('vs Dad');
    await expect(kid.page).not.toHaveURL(/play=/);
    await kid.page.screenshot({ path: `${SHOTS}/family-android-360x740-3-connected-via-link.png` });
  } finally {
    await browser.close();
  }
});

test('both phones open at the same moment: exactly one hosts, both connect', async () => {
  const browser = await chromium.launch(FLAGS);
  try {
    const a = await phone(browser, 'kid1');
    const b = await phone(browser, 'kid2');
    await a.page.goto('/');
    await b.page.goto('/');
    await Promise.all([
      a.page.getByRole('button', { name: /Play Kid 2/ }).click(),
      b.page.getByRole('button', { name: /Play Kid 1/ }).click(),
    ]);
    await boardReady(a.page);
    await boardReady(b.page);
    const roles = await Promise.all([a.page, b.page].map((p) => p.evaluate(() => JSON.parse(localStorage.getItem('chessduo.online.v1')!).role)));
    expect(roles.sort()).toEqual(['guest', 'host']);
    await move([a.page, b.page], 'e2', 'e4');
    await expect(a.page.locator('#moves')).toContainText('e4');
    await expect(b.page.locator('#moves')).toContainText('e4');
  } finally {
    await browser.close();
  }
});

test('host leaves: the other phone takes the host seat and the game carries on when the first phone comes back', async () => {
  test.setTimeout(150_000);
  const browser = await chromium.launch(FLAGS);
  try {
    const dad = await phone(browser, 'dad');
    const mom = await phone(browser, 'mom');
    await dad.page.goto('/');
    await dad.page.getByRole('button', { name: /Play Mom/ }).click();
    await expect(dad.page.locator('#fam-title')).toHaveText(/Waiting for Mom/, { timeout: 30_000 });
    await mom.page.goto('/');
    await mom.page.getByRole('button', { name: /Play Dad/ }).click();
    await boardReady(dad.page);
    await boardReady(mom.page);
    const role = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem('chessduo.online.v1')!).role);
    expect(await role(dad.page)).toBe('host');
    expect(await role(mom.page)).toBe('guest');
    await move([dad.page, mom.page], 'e2', 'e4');
    await move([dad.page, mom.page], 'e7', 'e5');
    await expect(mom.page.locator('#moves')).toContainText('e5');
    // chat before the swap
    await dad.page.locator('.act.chat').click();
    await dad.page.locator('#chat-in').fill('before the swap');
    await dad.page.locator('#chat-send').click();
    await expect(mom.page.locator('.act.chat .badge')).toHaveText('1', { timeout: 15_000 });

    await dad.page.close(); // Dad's phone goes away
    // Mom notices, gives up waiting for the host, and takes the host seat herself.
    await expect.poll(() => role(mom.page), { timeout: 60_000, intervals: [1000] }).toBe('host');
    expect(await mom.page.locator('#moves').textContent()).toContain('e5'); // same game

    const back = await dad.context.newPage(); // Dad reopens the app (same phone storage)
    await back.goto('/');
    await boardReady(back);
    await boardReady(mom.page);
    await expect(back.locator('#room-pill')).toContainText('vs Mom');
    expect(await role(back)).toBe('guest');
    await expect(back.locator('#moves')).toContainText('e5'); // resumed, not restarted
    // the game continues, with the same player on move, and chat history is on the right side
    await move([back, mom.page], 'g1', 'f3');
    await expect(back.locator('#moves')).toContainText('Nf3');
    await expect(mom.page.locator('#moves')).toContainText('Nf3');
    await back.locator('.act.chat').click();
    await expect(back.locator('#chat-log .msg.me')).toContainText('before the swap'); // still Dad's own line
  } finally {
    await browser.close();
  }
});

test('Android-like Chromium + iPhone-like WebKit connect without a code and chat', async () => {
  test.setTimeout(120_000);
  const chrome = await chromium.launch(FLAGS);
  const safari = await webkit.launch();
  try {
    const dad = await phone(chrome, 'dad');
    const kid = await phone(safari, 'kid2');
    await dad.page.goto('/');
    await dad.page.getByRole('button', { name: /Play Kid 2/ }).click();
    await expect(dad.page.locator('#fam-title')).toHaveText(/Waiting for Kid 2/, { timeout: 30_000 });
    await kid.page.goto('/');
    await kid.page.getByRole('button', { name: /Play Dad/ }).click();
    await boardReady(dad.page);
    await boardReady(kid.page);
    await kid.page.locator('.act.chat').click();
    await kid.page.locator('.chip', { hasText: 'Nice try, old man' }).click();
    await expect(dad.page.locator('.act.chat .badge')).toHaveText('1', { timeout: 15_000 });
    await kid.page.screenshot({ path: `${SHOTS}/family-webkit-iphone-chat-sheet.png` });
  } finally {
    await safari.close();
    await chrome.close();
  }
});
