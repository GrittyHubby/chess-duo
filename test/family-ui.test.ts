// @vitest-environment happy-dom
// Family play UI: first-run picker, home buttons, #play links, lobby, and host/guest arbitration.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({ taken: false, made: [] as { id?: string; dialed: string[] }[] }));

vi.mock('peerjs', () => {
  class FakePeer {
    handlers: Record<string, ((...a: unknown[]) => void)[]> = {};
    open = false;
    destroyed = false;
    disconnected = false;
    rec: { id?: string; dialed: string[] };
    constructor(public id?: unknown) {
      this.rec = { id: typeof id === 'string' ? id : undefined, dialed: [] };
      world.made.push(this.rec);
      setTimeout(() => {
        if (typeof id === 'string' && world.taken) this.emit('error', { type: 'unavailable-id' });
        else {
          this.open = true;
          this.emit('open', id);
        }
      }, 0);
    }
    on(ev: string, fn: (...a: unknown[]) => void) {
      (this.handlers[ev] ||= []).push(fn);
      return this;
    }
    emit(ev: string, ...a: unknown[]) {
      (this.handlers[ev] || []).forEach((f) => f(...a));
    }
    connect(id: string) {
      this.rec.dialed.push(id);
      return { on() {}, close() {}, open: false };
    }
    reconnect() {}
    destroy() {
      this.destroyed = true;
    }
  }
  return { default: FakePeer };
});

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const text = () => document.body.textContent ?? '';
const $ = (s: string) => document.querySelector(s) as HTMLElement;
// Every boot() re-imports main.ts, whose window listeners would otherwise pile up and react to the next test's URL.
const added: [string, any, any][] = [];
const origAdd = window.addEventListener.bind(window);
window.addEventListener = ((t: string, f: any, o: any) => {
  added.push([t, f, o]);
  origAdd(t, f, o);
}) as any;
async function boot(url = '/chess-duo/') {
  for (const [t, f, o] of added) window.removeEventListener(t, f, o);
  added.length = 0;
  vi.resetModules();
  document.body.innerHTML = '<div id="app"></div>';
  history.replaceState(null, '', url);
  await import('../src/main');
  await wait(5);
}

beforeEach(() => {
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
  localStorage.clear();
  sessionStorage.clear();
  world.taken = false;
  world.made.length = 0;
});

describe('who are you?', () => {
  it('first run asks once, then shows Play buttons for everyone else', async () => {
    await boot();
    expect(text()).toContain('Who are you?');
    for (const n of ['Dad', 'Mom', 'Kid 1', 'Kid 2']) expect(text()).toContain(n);
    $('[data-who="mom"]').click();
    expect(text()).toContain('Play Dad');
    expect(text()).toContain('Play Kid 1');
    expect(text()).toContain('Play Kid 2');
    expect(text()).not.toContain('Play Mom');
    expect(JSON.parse(localStorage.getItem('chessduo.family.v1')!).me).toBe('mom');
    await boot(); // remembered
    expect(text()).not.toContain('Who are you?');
    expect(text()).toContain('Play Dad');
  });

  it('names are editable locally and show up on the buttons', async () => {
    await boot();
    $('[data-act="rename"]').click();
    (document.querySelector('input[data-who="kid1"]') as HTMLInputElement).value = 'Sam';
    (document.querySelector('#go') as HTMLElement).click();
    expect(text()).toContain('Sam');
    $('[data-who="dad"]').click();
    expect(text()).toContain('Play Sam');
    expect(JSON.parse(localStorage.getItem('chessduo.family.v1')!).names.kid1).toBe('Sam');
  });

  it('room codes are hidden behind "Other ways to join" and still work', async () => {
    localStorage.setItem('chessduo.family.v1', JSON.stringify({ me: 'dad' }));
    await boot();
    expect(text()).not.toContain('Join with code');
    $('[data-act="more-ways"]').click();
    expect(text()).toContain('Join with code');
    expect(text()).toContain('Create online game');
    $('[data-act="join"]').click();
    expect(document.querySelector('#f-code')).toBeTruthy();
  });
});

describe('opening a game with someone', () => {
  const dad = () => localStorage.setItem('chessduo.family.v1', JSON.stringify({ me: 'dad' }));

  it('Play Mom: first phone hosts, waits for Mom, and offers a share link', async () => {
    dad();
    await boot();
    $('[data-act="play"][data-who="mom"]').click();
    await wait(10);
    expect(text()).toContain('Waiting for Mom');
    expect($('[data-act="share"]')).toBeTruthy();
    expect(world.made[0].id).toMatch(/^chessduo-fam-v1-[0-9a-f]{20}$/);
    const saved = JSON.parse(localStorage.getItem('chessduo.online.v1')!);
    expect(saved.role).toBe('host');
    expect(saved.peer).toBe('mom');
    expect(saved.state.names.host).toBe('Dad');
    expect(saved.state.personas.host).toBe('dad');
    expect(saved.state.room).toMatch(/^fam-/);
  });

  it('id already taken: becomes the guest and dials that same id', async () => {
    dad();
    await boot();
    world.taken = true;
    $('[data-act="play"][data-who="mom"]').click();
    await wait(20);
    expect(text()).toContain('Joining Mom');
    const hostTry = world.made.find((m) => m.id)!;
    const dial = world.made.find((m) => m.dialed.length)!;
    expect(dial.dialed[0]).toBe(hostTry.id);
    expect(dial.id).toBeUndefined(); // the guest uses a throwaway id
    expect(JSON.parse(localStorage.getItem('chessduo.online.v1') ?? 'null')).toBeNull(); // nothing to save until the host's state arrives
  });

  it('both phones compute the same id for the pair', async () => {
    dad();
    await boot();
    $('[data-act="play"][data-who="kid2"]').click();
    await wait(10);
    const dadId = world.made[0].id;
    localStorage.clear();
    localStorage.setItem('chessduo.family.v1', JSON.stringify({ me: 'kid2' }));
    world.made.length = 0;
    await boot();
    $('[data-act="play"][data-who="dad"]').click();
    await wait(10);
    expect(world.made[0].id).toBe(dadId);
  });

  it('a #play link goes straight into that game', async () => {
    dad();
    await boot('/chess-duo/#play=kid1');
    await wait(10);
    expect(location.hash).toBe('');
    expect(text()).toContain('Waiting for Kid 1');
  });

  it('a #play link on a brand-new phone: pick who you are, then straight in', async () => {
    await boot('/chess-duo/#play=dad');
    expect(text()).toContain('Who are you?');
    $('[data-who="kid1"]').click();
    await wait(10);
    expect(text()).toContain('Waiting for Dad');
  });

  it('your own #play link does nothing but explain', async () => {
    dad();
    await boot('/chess-duo/#play=dad');
    expect(text()).toContain('Play Mom');
    expect(text()).toContain('link is for someone else');
  });

  it('the Share link text names the sender and carries #play=<sender>', async () => {
    dad();
    const shared: { text?: string; url?: string }[] = [];
    (navigator as any).share = async (d: { text: string; url: string }) => void shared.push(d);
    await boot();
    $('[data-act="play"][data-who="mom"]').click();
    await wait(10);
    $('[data-act="share"]').click();
    await wait(10);
    expect(shared[0].url).toMatch(/#play=dad$/);
    expect(shared[0].text).toContain('Dad is waiting');
    delete (navigator as any).share;
  });
});
