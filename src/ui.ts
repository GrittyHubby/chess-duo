// Small DOM helpers: escaping, toasts, bottom sheets, confirm dialogs.
export const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

let toastHost: HTMLDivElement | null = null;
export function toast(html: string, opts: { ms?: number; cls?: string; action?: { label: string; run: () => void } } = {}) {
  if (!toastHost) {
    toastHost = document.createElement('div');
    toastHost.className = 'toasts';
    toastHost.setAttribute('role', 'status');
    toastHost.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastHost);
  }
  const t = document.createElement('div');
  t.className = 'toast' + (opts.cls ? ' ' + opts.cls : '');
  t.innerHTML = `<span>${html}</span>`;
  if (opts.action) {
    const b = document.createElement('button');
    b.textContent = opts.action.label;
    b.onclick = () => {
      opts.action!.run();
      t.remove();
    };
    t.appendChild(b);
  }
  toastHost.appendChild(t);
  requestAnimationFrame(() => t.classList.add('in'));
  setTimeout(() => {
    t.classList.remove('in');
    setTimeout(() => t.remove(), 300);
  }, opts.ms ?? 2600);
}

export interface SheetHandle {
  el: HTMLDivElement;
  close(): void;
}
const openSheets: SheetHandle[] = [];

/** A modal bottom sheet. `onClose` runs once however it closes. */
export function sheet(html: string, opts: { onClose?: () => void; dismissable?: boolean; cls?: string } = {}): SheetHandle {
  const back = document.createElement('div');
  back.className = 'sheet-back';
  const el = document.createElement('div');
  el.className = 'sheet ' + (opts.cls ?? '');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.innerHTML = `<div class="grip"></div>${html}`;
  back.appendChild(el);
  document.body.appendChild(back);
  requestAnimationFrame(() => back.classList.add('in'));
  let closed = false;
  const h: SheetHandle = {
    el,
    close() {
      if (closed) return;
      closed = true;
      const i = openSheets.indexOf(h);
      if (i >= 0) openSheets.splice(i, 1);
      back.classList.remove('in');
      setTimeout(() => back.remove(), 250);
      opts.onClose?.();
    },
  };
  if (opts.dismissable !== false)
    back.addEventListener('pointerdown', (e) => {
      if (e.target === back) h.close();
    });
  el.querySelectorAll<HTMLElement>('[data-close]').forEach((b) => b.addEventListener('click', () => h.close()));
  openSheets.push(h);
  return h;
}
export function closeAllSheets() {
  [...openSheets].forEach((s) => s.close());
}

export function confirmSheet(title: string, body: string, ok: string, opts: { danger?: boolean; cancel?: string } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    let result = false;
    const s = sheet(
      `<h2>${title}</h2><p class="muted">${body}</p>
       <div class="row gap">
         <button class="btn ghost" data-close>${opts.cancel ?? 'Cancel'}</button>
         <button class="btn ${opts.danger ? 'danger' : 'primary'}" data-ok>${ok}</button>
       </div>`,
      { onClose: () => resolve(result) },
    );
    s.el.querySelector<HTMLButtonElement>('[data-ok]')!.onclick = () => {
      result = true;
      s.close();
    };
  });
}
