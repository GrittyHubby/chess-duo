// In-memory, ordered, droppable pair of links for simulating two phones.
import type { Link } from '../src/session';
import type { Msg } from '../src/protocol';

export class FakeLink implements Link {
  open = true;
  peer!: FakeLink;
  queue: Msg[] = [];
  onMessage: (m: unknown) => void = () => {};
  onClose: () => void = () => {};
  sent: Msg[] = [];
  constructor(public auto = true) {}
  send(m: Msg) {
    if (!this.open) return;
    this.sent.push(m);
    // JSON round trip like a real data channel.
    const copy = JSON.parse(JSON.stringify(m));
    if (this.peer.auto) this.peer.onMessage(copy);
    else this.peer.queue.push(copy);
  }
  deliver() {
    const q = this.queue;
    this.queue = [];
    for (const m of q) this.onMessage(m);
  }
  close() {
    if (!this.open) return;
    this.open = false;
    this.peer.open = false;
    this.onClose();
    this.peer.onClose();
  }
}

export function pair(auto = true): [FakeLink, FakeLink] {
  const a = new FakeLink(auto);
  const b = new FakeLink(auto);
  a.peer = b;
  b.peer = a;
  return [a, b];
}
