import { describe, expect, it } from 'vitest';
import { mulberry32, randInt } from './prng';
import { RBTree, type RBNode } from './rbtree';

interface Item {
  key: number;
  id: number;
  d: number; // secondary value, like an EEVDF deadline
  minD: number; // augmented: min d over the subtree, like min_deadline
}

const byKey = (a: Item, b: Item) => a.key < b.key;
const minD = (n: RBNode<Item>) => {
  n.value.minD = Math.min(n.value.d, n.left?.value.minD ?? Infinity, n.right?.value.minD ?? Infinity);
};

describe('RBTree', () => {
  it('handles the empty tree', () => {
    const t = new RBTree<number>((a, b) => a < b);
    expect(t.size).toBe(0);
    expect(t.min()).toBeNull();
    expect([...t]).toEqual([]);
    t.checkInvariants();
  });

  it('keeps sorted order and caches the leftmost node', () => {
    const t = new RBTree<number>((a, b) => a < b);
    for (const k of [5, 3, 8, 1, 4, 7, 9, 2, 6]) t.insert(k);
    t.checkInvariants();
    expect([...t]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(t.min()!.value).toBe(1);
    t.remove(t.min()!);
    expect(t.min()!.value).toBe(2);
    t.checkInvariants();
  });

  it('puts equal keys after existing ones (FIFO among ties)', () => {
    const t = new RBTree<{ k: number; tag: string }>((a, b) => a.k < b.k);
    for (const tag of ['a', 'b', 'c', 'd']) t.insert({ k: 1, tag });
    t.insert({ k: 0, tag: 'z' });
    expect([...t].map((v) => v.tag)).toEqual(['z', 'a', 'b', 'c', 'd']);
    t.checkInvariants();
  });

  it('stays balanced on sorted inserts (height <= 2 log2(n+1))', () => {
    const t = new RBTree<number>((a, b) => a < b);
    const n = 1023;
    for (let i = 0; i < n; i++) t.insert(i);
    const height = (x: RBNode<number> | null): number => (x ? 1 + Math.max(height(x.left), height(x.right)) : 0);
    expect(height(t.root)).toBeLessThanOrEqual(2 * Math.log2(n + 1));
    t.checkInvariants();
  });

  it('shape() copies structure and colours, detached from later changes', () => {
    const t = new RBTree<number>((a, b) => a < b);
    for (const k of [5, 3, 8, 1, 4, 7, 9, 2, 6]) t.insert(k);
    const s = t.shape((v) => v * 10)!;
    type S = NonNullable<typeof s>;
    const inorder = (n: S | null): number[] => (n ? [...inorder(n.left), n.value, ...inorder(n.right)] : []);
    const same = (n: S | null, r: RBNode<number> | null): boolean =>
      n === r || (!!n && !!r && n.value === r.value * 10 && n.color === r.color && same(n.left, r.left) && same(n.right, r.right));
    expect(inorder(s)).toEqual([...t].map((v) => v * 10));
    expect(same(s, t.root)).toBe(true);
    const before = JSON.stringify(s);
    t.insert(0);
    t.remove(t.root!);
    expect(JSON.stringify(s)).toBe(before);
    expect(new RBTree<number>((a, b) => a < b).shape((v) => v)).toBeNull();
  });

  // Each corruption must be caught, otherwise a passing checkInvariants() proves nothing.
  // Tree built from keys [1, 0, 2]: black root 1 with red children 0 and 2.
  const internals = (t: RBTree<Item>) => t as unknown as { leftmost: unknown; count: number };
  const corruptions: [string, (t: RBTree<Item>) => void][] = [
    ['root is not black', (t) => void (t.root!.color = 'red')],
    ['unequal black heights', (t) => void (t.root!.left!.color = 'black')],
    ['red node has a red child', (t) => {
      const l = t.root!.left!;
      l.left = { value: { key: -1, id: 9, d: 9, minD: 9 }, color: 'red', left: null, right: null, parent: l };
    }],
    ['broken parent pointer', (t) => void (t.root!.left!.parent = null)],
    ['left child greater than parent', (t) => void (t.root!.left!.value.key = 99)],
    ['right child less than parent', (t) => void (t.root!.right!.value.key = -1)],
    ['stale augmented value', (t) => void (t.root!.value.minD = -5)],
    ['stale leftmost cache', (t) => void (internals(t).leftmost = t.root)],
    ['size 7 but 3 nodes', (t) => void (internals(t).count = 7)],
  ];
  it.each(corruptions)('detects: %s', (msg, corrupt) => {
    const t = new RBTree<Item>(byKey, minD);
    for (const key of [1, 0, 2]) t.insert({ key, id: key, d: key, minD: 0 });
    t.checkInvariants();
    corrupt(t);
    expect(() => t.checkInvariants()).toThrow(msg);
  });

  it('property: random inserts/removes match a sorted-array oracle, invariants and augment hold', () => {
    const rng = mulberry32(2024);
    const t = new RBTree<Item>(byKey, minD);
    let live: { node: RBNode<Item>; item: Item }[] = [];
    for (let op = 0, id = 0; op < 5000; op++) {
      if (live.length === 0 || rng() < 0.55) {
        const item = { key: randInt(rng, 0, 200), id: id++, d: randInt(rng, 0, 1000), minD: 0 };
        live.push({ node: t.insert(item), item });
      } else {
        const victim = live[randInt(rng, 0, live.length - 1)]!;
        t.remove(victim.node);
        live = live.filter((x) => x !== victim);
      }
      t.checkInvariants();
      expect(t.size).toBe(live.length);
      // Oracle: stable sort by key keeps insertion order among ties, as the tree does.
      const want = [...live].sort((a, b) => a.item.key - b.item.key).map((x) => x.item.id);
      expect([...t].map((v) => v.id)).toEqual(want);
      expect(t.root?.value.minD ?? Infinity).toBe(Math.min(...live.map((x) => x.item.d)));
    }
  }, 30_000); // full O(n) invariant check after each of 5000 ops
});
