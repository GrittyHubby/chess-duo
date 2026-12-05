/**
 * 1.2.1 relay proof: both phones are forced to iceTransportPolicy 'relay' (`?relay=1`), so a game can only
 * connect if the TURN relay works. Chromium + Chromium here (the sandbox blocks UDP, so this exercises the
 * TURN-over-TLS-443 path that strict carriers need). Also checks: the board loads, a move and a chat message cross.
 */
import { test, expect, chromium, type Page } from '@playwright/test';

async function phone(browser: any, me: string) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.addInitScript((who: string) => {
    localStorage.setItem('chessduo.settings.v1', JSON.stringify({ sound: false }));
    localStorage.setItem('chessduo.family.v1', JSON.stringify({ me: who }));
  }, me);
  const page = await context.newPage();
  // Record what ICE actually picks, per RTCPeerConnection.
  await page.addInitScript(() => {
    (window as any).__pcs = [];
    const Orig = window.RTCPeerConnection;
    (window as any).RTCPeerConnection = function (cfg: any, ...rest: any[]) {
      const pc = new Orig(cfg, ...rest);
      (window as any).__pcs.push({ pc, policy: cfg?.iceTransportPolicy, servers: (cfg?.iceServers ?? []).length });
      return pc;
    } as any;
    (window as any).RTCPeerConnection.prototype = Orig.prototype;
  });
  return { context, page };
}

async function selectedPairTypes(page: Page) {
  return page.evaluate(async () => {
    const out: any[] = [];
    for (const { pc, policy } of (window as any).__pcs) {
      if (pc.connectionState !== 'connected') continue;
      const stats = await pc.getStats();
      let pairId: string | undefined;
      stats.forEach((s: any) => { if (s.type === 'transport' && s.selectedCandidatePairId) pairId = s.selectedCandidatePairId; });
      const pair: any = pairId && stats.get(pairId);
      out.push({ policy, local: pair && stats.get(pair.localCandidateId)?.candidateType, remote: pair && stats.get(pair.remoteCandidateId)?.candidateType });
    }
    return out;
  });
}

test('relay-only: two phones connect through TURN alone, and a move and a chat message go through', async () => {
  test.setTimeout(150_000);
  const browser = await chromium.launch();
  try {
    // Mom <-> Kid 2 is a pair no other spec uses, so parallel specs never fight over a PeerJS id.
    const dad = await phone(browser, 'mom');
    const mom = await phone(browser, 'kid2');
    await dad.page.goto('/?relay=1');
    await dad.page.getByRole('button', { name: /Play Kid 2/ }).click();
    await expect(dad.page.locator('#fam-title')).toHaveText(/Waiting for Kid 2/, { timeout: 30_000 });
    await mom.page.goto('/?relay=1');
    await mom.page.getByRole('button', { name: /Play Mom/ }).click();
    // The guest's status line says it is going through the relay.
    await expect(mom.page.locator('#lobby-status, #room-pill')).toBeVisible({ timeout: 20_000 });
    await expect(dad.page.locator('.board .piece')).toHaveCount(32, { timeout: 90_000 });
    await expect(mom.page.locator('.board .piece')).toHaveCount(32, { timeout: 30_000 });

    for (const p of [dad.page, mom.page]) {
      const types = await selectedPairTypes(p);
      expect(types.length).toBeGreaterThan(0);
      for (const t of types) {
        expect(t.policy).toBe('relay');
        expect(t.local, JSON.stringify(types)).toBe('relay');
      }
      const dbg = await p.evaluate(() => (window as any).__chessDuoDebug);
      expect(dbg.iceMode).toBe('relay');
    }

    // chat through the relay
    await dad.page.locator('.act.chat').click();
    await dad.page.locator('#chat-in').fill('relay hello');
    await dad.page.locator('#chat-send').click();
    await expect(mom.page.locator('.act.chat .badge')).toHaveText('1', { timeout: 20_000 });
    await mom.page.locator('.act.chat').click();
    await expect(mom.page.locator('#chat-log .msg').first()).toContainText('relay hello');
    await dad.page.locator('.sheet-back').click({ position: { x: 10, y: 10 } });
    await mom.page.locator('.sheet-back').click({ position: { x: 10, y: 10 } });

    // a move through the relay
    let mover: Page | undefined;
    await expect.poll(async () => {
      for (const p of [dad.page, mom.page]) if (((await p.locator('#status').textContent()) ?? '').includes('Your move')) mover = p;
      return !!mover;
    }, { timeout: 20_000 }).toBe(true);
    await mover!.locator('.sq[data-sq="e2"]').click();
    await mover!.locator('.sq[data-sq="e4"]').click();
    await expect(dad.page.locator('#moves')).toContainText('e4', { timeout: 20_000 });
    await expect(mom.page.locator('#moves')).toContainText('e4', { timeout: 20_000 });
  } finally {
    await browser.close();
  }
});
