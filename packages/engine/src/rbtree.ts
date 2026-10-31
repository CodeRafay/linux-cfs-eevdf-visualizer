// Hand-written red-black tree (CLRS ch. 13, null leaves instead of a sentinel).
//
// Mirrors what the kernel's run queue needs from lib/rbtree.c + rb_root_cached:
// - insert / remove by node handle, O(log n). remove() relinks nodes rather than
//   copying values, so handles held by callers stay valid.
// - a cached leftmost node, so min() is O(1) (rb_root_cached.rb_leftmost).
// - equal keys go to the right, so ties keep insertion order (as rb_add_cached does).
// - optional augment(node): recomputes per-node data from node + children
//   (EEVDF uses it for min_deadline). It is re-run on the path from each change
//   up to the root and after every rotation. It must depend only on the set of
//   values in the subtree (like a min), because a rotation leaves the nodes
//   above it untouched.

export type Color = 'red' | 'black';

export interface RBNode<T> {
  value: T;
  color: Color;
  left: RBNode<T> | null;
  right: RBNode<T> | null;
  parent: RBNode<T> | null;
}

export interface TreeShape<U> {
  value: U;
  color: Color;
  left: TreeShape<U> | null;
  right: TreeShape<U> | null;
}

export class RBTree<T> {
  root: RBNode<T> | null = null;
  private leftmost: RBNode<T> | null = null;
  private count = 0;

  constructor(
    private readonly less: (a: T, b: T) => boolean,
    private readonly augment?: (node: RBNode<T>) => void,
  ) {}

  get size(): number {
    return this.count;
  }

  min(): RBNode<T> | null {
    return this.leftmost;
  }

  insert(value: T): RBNode<T> {
    const node: RBNode<T> = { value, color: 'red', left: null, right: null, parent: null };
    let parent: RBNode<T> | null = null;
    let cur = this.root;
    let isLeftmost = true;
    while (cur) {
      parent = cur;
      if (this.less(value, cur.value)) cur = cur.left;
      else {
        cur = cur.right;
        isLeftmost = false;
      }
    }
    node.parent = parent;
    if (!parent) this.root = node;
    else if (this.less(value, parent.value)) parent.left = node;
    else parent.right = node;
    if (isLeftmost) this.leftmost = node;
    this.count++;
    this.propagate(node);
    this.insertFixup(node);
    return node;
  }

  remove(z: RBNode<T>): void {
    if (z === this.leftmost) this.leftmost = next(z);
    let y = z;
    let yColor = y.color;
    let x: RBNode<T> | null;
    let xParent: RBNode<T> | null;
    if (!z.left) {
      x = z.right;
      xParent = z.parent;
      this.transplant(z, z.right);
    } else if (!z.right) {
      x = z.left;
      xParent = z.parent;
      this.transplant(z, z.left);
    } else {
      y = minNode(z.right);
      yColor = y.color;
      x = y.right;
      if (y.parent === z) {
        xParent = y;
      } else {
        xParent = y.parent;
        this.transplant(y, y.right);
        y.right = z.right;
        y.right.parent = y;
      }
      this.transplant(z, y);
      y.left = z.left;
      y.left.parent = y;
      y.color = z.color;
    }
    z.left = z.right = z.parent = null;
    this.count--;
    this.propagate(xParent);
    if (yColor === 'black') this.deleteFixup(x, xParent);
  }

  *[Symbol.iterator](): IterableIterator<T> {
    for (let n = this.leftmost; n; n = next(n)) yield n.value;
  }

  // A detached copy of the tree's structure for drawing; later changes to the tree don't affect it.
  shape<U>(f: (value: T) => U): TreeShape<U> | null {
    const copy = (n: RBNode<T> | null): TreeShape<U> | null =>
      n && { value: f(n.value), color: n.color, left: copy(n.left), right: copy(n.right) };
    return copy(this.root);
  }

  // Throws if any red-black, ordering, cache or augment invariant is broken. For tests.
  checkInvariants(): void {
    if (this.root && this.root.color !== 'black') throw new Error('root is not black');
    if (this.root?.parent) throw new Error('root has a parent');
    let n = 0;
    const blackHeight = (node: RBNode<T> | null): number => {
      if (!node) return 1;
      n++;
      for (const c of [node.left, node.right]) {
        if (c && c.parent !== node) throw new Error('broken parent pointer');
        if (node.color === 'red' && c?.color === 'red') throw new Error('red node has a red child');
      }
      if (node.left && this.less(node.value, node.left.value)) throw new Error('left child greater than parent');
      if (node.right && this.less(node.right.value, node.value)) throw new Error('right child less than parent');
      const l = blackHeight(node.left);
      if (l !== blackHeight(node.right)) throw new Error('unequal black heights');
      if (this.augment) {
        const before = { ...node.value };
        this.augment(node);
        for (const k in before) if (!Object.is(before[k], node.value[k])) throw new Error('stale augmented value');
      }
      return l + (node.color === 'black' ? 1 : 0);
    };
    blackHeight(this.root);
    if (n !== this.count) throw new Error(`size ${this.count} but ${n} nodes`);
    if (this.leftmost !== (this.root ? minNode(this.root) : null)) throw new Error('stale leftmost cache');
    let prev: T | undefined;
    for (const v of this) {
      if (prev !== undefined && this.less(v, prev)) throw new Error('in-order sequence not sorted');
      prev = v;
    }
  }

  // Recompute augmented data from node up to the root.
  private propagate(node: RBNode<T> | null): void {
    if (!this.augment) return;
    for (; node; node = node.parent) this.augment(node);
  }

  private transplant(u: RBNode<T>, v: RBNode<T> | null): void {
    if (!u.parent) this.root = v;
    else if (u === u.parent.left) u.parent.left = v;
    else u.parent.right = v;
    if (v) v.parent = u.parent;
  }

  private rotateLeft(x: RBNode<T>): void {
    const y = x.right!;
    x.right = y.left;
    if (y.left) y.left.parent = x;
    this.transplant(x, y);
    y.left = x;
    x.parent = y;
    this.augment?.(x);
    this.augment?.(y);
  }

  private rotateRight(x: RBNode<T>): void {
    const y = x.left!;
    x.left = y.right;
    if (y.right) y.right.parent = x;
    this.transplant(x, y);
    y.right = x;
    x.parent = y;
    this.augment?.(x);
    this.augment?.(y);
  }

  private insertFixup(z: RBNode<T>): void {
    while (z.parent?.color === 'red') {
      const p = z.parent;
      const g = p.parent!; // a red node is never the root, so g exists
      if (p === g.left) {
        const u = g.right;
        if (u?.color === 'red') {
          // case 1: red uncle -> recolour, move up
          p.color = u.color = 'black';
          g.color = 'red';
          z = g;
        } else {
          if (z === p.right) {
            // case 2: inner child -> rotate into case 3
            z = p;
            this.rotateLeft(z);
          }
          // case 3: outer child -> recolour and rotate grandparent
          z.parent!.color = 'black';
          g.color = 'red';
          this.rotateRight(g);
        }
      } else {
        const u = g.left;
        if (u?.color === 'red') {
          p.color = u.color = 'black';
          g.color = 'red';
          z = g;
        } else {
          if (z === p.left) {
            z = p;
            this.rotateRight(z);
          }
          z.parent!.color = 'black';
          g.color = 'red';
          this.rotateLeft(g);
        }
      }
    }
    this.root!.color = 'black';
  }

  // x carries an "extra black"; xParent is tracked separately because x may be null.
  private deleteFixup(x: RBNode<T> | null, xParent: RBNode<T> | null): void {
    while (x !== this.root && (!x || x.color === 'black')) {
      const p = xParent!;
      if (x === p.left) {
        let w = p.right!; // sibling exists: its side has black height >= 2
        if (w.color === 'red') {
          // case 1: red sibling -> rotate so the sibling is black
          w.color = 'black';
          p.color = 'red';
          this.rotateLeft(p);
          w = p.right!;
        }
        if (!isRed(w.left) && !isRed(w.right)) {
          // case 2: both nephews black -> recolour sibling, move extra black up
          w.color = 'red';
          x = p;
          xParent = p.parent;
        } else {
          if (!isRed(w.right)) {
            // case 3: far nephew black -> rotate sibling into case 4
            w.left!.color = 'black';
            w.color = 'red';
            this.rotateRight(w);
            w = p.right!;
          }
          // case 4: far nephew red -> rotate parent, done
          w.color = p.color;
          p.color = 'black';
          w.right!.color = 'black';
          this.rotateLeft(p);
          x = this.root;
          xParent = null;
        }
      } else {
        let w = p.left!;
        if (w.color === 'red') {
          w.color = 'black';
          p.color = 'red';
          this.rotateRight(p);
          w = p.left!;
        }
        if (!isRed(w.left) && !isRed(w.right)) {
          w.color = 'red';
          x = p;
          xParent = p.parent;
        } else {
          if (!isRed(w.left)) {
            w.right!.color = 'black';
            w.color = 'red';
            this.rotateLeft(w);
            w = p.left!;
          }
          w.color = p.color;
          p.color = 'black';
          w.left!.color = 'black';
          this.rotateRight(p);
          x = this.root;
          xParent = null;
        }
      }
    }
    if (x) x.color = 'black';
  }
}

function isRed<T>(n: RBNode<T> | null): boolean {
  return n?.color === 'red';
}

function minNode<T>(n: RBNode<T>): RBNode<T> {
  while (n.left) n = n.left;
  return n;
}

// In-order successor (rb_next).
export function next<T>(n: RBNode<T>): RBNode<T> | null {
  if (n.right) return minNode(n.right);
  let p = n.parent;
  while (p && n === p.right) {
    n = p;
    p = p.parent;
  }
  return p;
}
