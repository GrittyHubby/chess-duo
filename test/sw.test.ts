// The service worker template run in a Node vm with a fake, origin-wide CacheStorage:
// two Chess Duo builds under different sub-paths of one origin must not delete each other's caches.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const template = readFileSync(new URL('../sw-template.js', import.meta.url), 'utf8');

function cacheStorage() {
  const store = new Map<string, Map<string, string>>();
  const open = async (name: string) => {
    if (!store.has(name)) store.set(name, new Map());
    const c = store.get(name)!;
    return {
      addAll: async (urls: string[]) => urls.forEach((u) => c.set(u, 'body:' + u)),
      put: async (req: { url: string }, res: string) => c.set(req.url, res),
      match: async (req: string | { url: string }) => c.get(typeof req === 'string' ? req : req.url),
    };
  };
  return {
    store,
    api: {
      open,
      keys: async () => [...store.keys()],
      delete: async (n: string) => store.delete(n),
      match: async () => undefined,
    },
  };
}

async function runWorker(caches: ReturnType<typeof cacheStorage>, scope: string, version: string) {
  const handlers: Record<string, (e: any) => void> = {};
  const self = {
    registration: { scope, active: null },
    location: new URL(scope),
    clients: { claim: async () => {} },
    skipWaiting: () => {},
    addEventListener: (t: string, fn: (e: any) => void) => (handlers[t] = fn),
  };
  const src = template.replace('__VERSION__', version).replace('__ASSETS__', JSON.stringify(['./', './index.html', './assets/app.js']));
  vm.runInNewContext(src, { self, caches: caches.api, URL, Promise, console });
  const fire = async (type: string, extra: object = {}) => {
    let p: Promise<unknown> = Promise.resolve();
    handlers[type]({ waitUntil: (x: Promise<unknown>) => (p = x), respondWith: (x: Promise<unknown>) => (p = x), ...extra });
    return p;
  };
  await fire('install');
  await fire('activate');
  return { fire };
}

describe('service worker cache scoping', () => {
  it("one sub-path's activation never deletes another sub-path's cache", async () => {
    const cs = cacheStorage();
    await runWorker(cs, 'https://u.github.io/alpha/', '1.0.2-aaa');
    await runWorker(cs, 'https://u.github.io/beta/', '1.0.2-bbb');
    const names = [...cs.store.keys()];
    expect(names).toEqual(['chess-duo|https://u.github.io/alpha/|1.0.2-aaa', 'chess-duo|https://u.github.io/beta/|1.0.2-bbb']);
    // an unrelated app's cache on the same origin is untouched too
    cs.store.set('other-app-v1', new Map());
    await runWorker(cs, 'https://u.github.io/beta/', '1.0.3-ccc'); // beta updates
    expect([...cs.store.keys()].sort()).toEqual(
      ['chess-duo|https://u.github.io/alpha/|1.0.2-aaa', 'chess-duo|https://u.github.io/beta/|1.0.3-ccc', 'other-app-v1'].sort(),
    );
  });

  it('migrates away the unscoped 1.0.0/1.0.1 cache names', async () => {
    const cs = cacheStorage();
    cs.store.set('chess-duo-1.0.1-77859140a6', new Map());
    await runWorker(cs, 'https://u.github.io/chess-duo/', '1.0.2-ddd');
    expect([...cs.store.keys()]).toEqual(['chess-duo|https://u.github.io/chess-duo/|1.0.2-ddd']);
  });

  it('serves the app shell offline from its own scope only', async () => {
    const cs = cacheStorage();
    const alpha = await runWorker(cs, 'https://u.github.io/alpha/', 'a');
    let served: unknown;
    const req = { method: 'GET', mode: 'navigate', url: 'https://u.github.io/alpha/' };
    await alpha.fire('fetch', { request: req, respondWith: (p: Promise<unknown>) => (served = p) });
    expect(await served).toBe('body:https://u.github.io/alpha/index.html');
  });
});
