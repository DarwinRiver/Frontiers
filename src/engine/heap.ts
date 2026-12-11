// A binary min-heap of pending action ends, ordered by time and then by the
// order they were started, so runs are repeatable.
export interface Due { time: number; seq: number; drone: number }

export class DueHeap {
  private items: Due[] = [];
  get size(): number { return this.items.length; }
  peek(): Due | undefined { return this.items[0]; }

  push(item: Due): void {
    const a = this.items;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!before(a[i], a[p])) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }

  pop(): Due | undefined {
    const a = this.items;
    if (a.length === 0) return undefined;
    const top = a[0], last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && before(a[l], a[m])) m = l;
        if (r < a.length && before(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}

const before = (a: Due, b: Due) => a.time < b.time || (a.time === b.time && a.seq < b.seq);
