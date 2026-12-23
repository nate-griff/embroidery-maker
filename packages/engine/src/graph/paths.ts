// Ported from networkx 3.6.1 networkx/algorithms/components/connected.py,
// networkx/algorithms/shortest_paths/unweighted.py, networkx/algorithms/shortest_paths/weighted.py
// and networkx/algorithms/shortest_paths/generic.py (BSD-3-Clause)
// Copyright (C) 2004-2025, NetworkX Developers
// Aric Hagberg <hagberg@lanl.gov>, Dan Schult <dschult@colgate.edu>, Pieter Swart <swart@lanl.gov>

import { GraphError, NoPathError, NodeNotFoundError, PointlessConceptError } from './errors';
import type { MultiGraph } from './multigraph';

export { GraphError, NoPathError, NodeNotFoundError, PointlessConceptError } from './errors';

/** networkx `is_connected`: one BFS from the first node reaches every node. Throws on an empty graph. */
export function isConnected<N, E extends object>(g: MultiGraph<N, E>): boolean {
  const n = g.numberOfNodes();
  if (n === 0) throw new PointlessConceptError('Connectivity is undefined for the null graph.');
  const source = g.nodes()[0]!;
  const seen = new Set<string>([g.keyOf(source)]);
  let next: N[] = [source];
  while (next.length > 0) {
    const level = next;
    next = [];
    for (const v of level) {
      for (const w of g.neighbors(v)) {
        const wk = g.keyOf(w);
        if (!seen.has(wk)) {
          seen.add(wk);
          next.push(w);
        }
      }
      if (seen.size === n) return true;
    }
  }
  return seen.size === n;
}

function checkEnds<N, E extends object>(g: MultiGraph<N, E>, source: N, target: N): void {
  if (!g.hasNode(source)) throw new NodeNotFoundError('Source is not in G');
  if (!g.hasNode(target)) throw new NodeNotFoundError('Target is not in G');
}

/** networkx `bidirectional_shortest_path`: BFS from both ends, expanding the smaller fringe (forward on ties). */
export function bidirectionalShortestPath<N, E extends object>(
  g: MultiGraph<N, E>,
  source: N,
  target: N,
): N[] {
  checkEnds(g, source, target);
  const key = g.keyOf;
  const sk = key(source);
  const tk = key(target);
  if (sk === tk) return [source];

  // pred[w] = predecessor on the way from the source (null at the source); succ likewise to the target.
  const pred = new Map<string, N | null>([[sk, null]]);
  const succ = new Map<string, N | null>([[tk, null]]);
  const nodeOf = new Map<string, N>([
    [sk, source],
    [tk, target],
  ]);
  let forward: N[] = [source];
  let reverse: N[] = [target];
  let meet: string | undefined;

  search: while (forward.length > 0 && reverse.length > 0) {
    if (forward.length <= reverse.length) {
      const level = forward;
      forward = [];
      for (const v of level) {
        for (const w of g.neighbors(v)) {
          const wk = key(w);
          if (!pred.has(wk)) {
            forward.push(w);
            if (!nodeOf.has(wk)) nodeOf.set(wk, w);
            pred.set(wk, v);
          }
          if (succ.has(wk)) {
            meet = wk;
            break search;
          }
        }
      }
    } else {
      const level = reverse;
      reverse = [];
      for (const v of level) {
        for (const w of g.neighbors(v)) {
          const wk = key(w);
          if (!succ.has(wk)) {
            succ.set(wk, v);
            if (!nodeOf.has(wk)) nodeOf.set(wk, w);
            reverse.push(w);
          }
          if (pred.has(wk)) {
            meet = wk;
            break search;
          }
        }
      }
    }
  }
  if (meet === undefined) throw new NoPathError('No path between source and target.');

  const path: N[] = [];
  let w: N | null = nodeOf.get(meet)!;
  while (w !== null) {
    path.push(w);
    w = pred.get(key(w))!;
  }
  path.reverse();
  w = succ.get(key(path[path.length - 1]!))!;
  while (w !== null) {
    path.push(w);
    w = succ.get(key(w))!;
  }
  return path;
}

interface HeapItem {
  dist: number;
  count: number;
  node: string;
}

/** Binary min-heap on (dist, count): the order of networkx's `heapq` tuples `(dist, next(c), node)`. */
class Heap {
  private readonly a: HeapItem[] = [];
  get length(): number {
    return this.a.length;
  }
  private less(i: number, j: number): boolean {
    const x = this.a[i]!;
    const y = this.a[j]!;
    return x.dist < y.dist || (x.dist === y.dist && x.count < y.count);
  }
  push(item: HeapItem): void {
    const a = this.a;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      [a[i], a[p]] = [a[p]!, a[i]!];
      i = p;
    }
  }
  pop(): HeapItem {
    const a = this.a;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && this.less(l, m)) m = l;
        if (r < a.length && this.less(r, m)) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m]!, a[i]!];
        i = m;
      }
    }
    return top;
  }
}

/**
 * networkx `_weight_function` for a multigraph: the minimum over parallel edges of
 * `data[weight] ?? 1`. A non-numeric weight also counts as 1 (networkx would use it as is and fail
 * or compare oddly); the fill only ever stores numbers (#32).
 */
function pairWeight<N, E extends object>(g: MultiGraph<N, E>, u: N, v: N, weight: string): number {
  let best = Infinity;
  for (const key of g.keys(u, v)) {
    const raw = (g.edgeData(u, v, key) as Record<string, unknown>)[weight];
    const w = typeof raw === 'number' ? raw : 1;
    if (w < best) best = w;
  }
  return best;
}

/**
 * networkx `bidirectional_dijkstra`: returns `[distance, path]`. Heap ties break by push order,
 * as networkx's `(dist, next(counter), node)` entries do.
 */
export function bidirectionalDijkstra<N, E extends object>(
  g: MultiGraph<N, E>,
  source: N,
  target: N,
  weight = 'weight',
): [number, N[]] {
  checkEnds(g, source, target);
  const key = g.keyOf;
  const sk = key(source);
  const tk = key(target);
  if (sk === tk) return [0, [source]];

  const dists: Map<string, number>[] = [new Map(), new Map()];
  const preds: Map<string, N | null>[] = [new Map([[sk, null]]), new Map([[tk, null]])];
  const nodeOf = new Map<string, N>([
    [sk, source],
    [tk, target],
  ]);
  const seen: Map<string, number>[] = [new Map([[sk, 0]]), new Map([[tk, 0]])];
  const fringe = [new Heap(), new Heap()];
  let counter = 0;
  fringe[0]!.push({ dist: 0, count: counter++, node: sk });
  fringe[1]!.push({ dist: 0, count: counter++, node: tk });

  const path = (curr: string, direction: 0 | 1): N[] => {
    const ret: N[] = [];
    let c: N | null = nodeOf.get(curr)!;
    while (c !== null) {
      ret.push(c);
      c = preds[direction]!.get(key(c))!;
    }
    return direction === 0 ? ret.reverse() : ret;
  };

  let finaldist: number | undefined;
  let meetnode: string | undefined;
  let direction: 0 | 1 = 1;
  while (fringe[0]!.length > 0 && fringe[1]!.length > 0) {
    direction = direction === 0 ? 1 : 0;
    const other = direction === 0 ? 1 : 0;
    const { dist, node: vk } = fringe[direction]!.pop();
    if (dists[direction]!.has(vk)) continue;
    dists[direction]!.set(vk, dist);
    if (dists[other]!.has(vk)) {
      // scanned in both directions: done
      const m = meetnode!;
      const back = preds[1]!.get(m)!;
      const first = path(m, 0);
      const second = back === null ? [] : path(key(back), 1);
      return [finaldist!, [...first, ...second]];
    }
    const v = nodeOf.get(vk)!;
    for (const w of g.neighbors(v)) {
      const wk = key(w);
      const cost = direction === 0 ? pairWeight(g, v, w, weight) : pairWeight(g, w, v, weight);
      const vwLength = dist + cost;
      const done = dists[direction]!.get(wk);
      if (done !== undefined) {
        if (vwLength < done) throw new GraphError('Contradictory paths found: negative weights?');
      } else {
        const s = seen[direction]!.get(wk);
        if (s === undefined || vwLength < s) {
          seen[direction]!.set(wk, vwLength);
          if (!nodeOf.has(wk)) nodeOf.set(wk, w);
          fringe[direction]!.push({ dist: vwLength, count: counter++, node: wk });
          preds[direction]!.set(wk, v);
          const o = seen[other]!.get(wk);
          if (o !== undefined) {
            const total = vwLength + o;
            if (finaldist === undefined || finaldist > total) {
              finaldist = total;
              meetnode = wk;
            }
          }
        }
      }
    }
  }
  throw new NoPathError('No path between source and target.');
}

/** networkx `shortest_path(G, s, t, weight)`: unweighted BFS when `weight` is omitted, else bidirectional Dijkstra. */
export function shortestPath<N, E extends object>(
  g: MultiGraph<N, E>,
  source: N,
  target: N,
  weight?: string,
): N[] {
  return weight === undefined
    ? bidirectionalShortestPath(g, source, target)
    : bidirectionalDijkstra(g, source, target, weight)[1];
}
