// Ported from networkx 3.6.1 networkx/classes/multigraph.py, networkx/classes/graph.py,
// networkx/classes/reportviews.py, networkx/convert.py (from_dict_of_dicts) and
// networkx/algorithms/operators/all.py (compose_all) (BSD-3-Clause)
// Copyright (C) 2004-2025, NetworkX Developers
// Aric Hagberg <hagberg@lanl.gov>, Dan Schult <dschult@colgate.edu>, Pieter Swart <swart@lanl.gov>
//
// An undirected multigraph that reproduces networkx's iteration order exactly: nodes and each
// adjacency map are insertion-ordered, and `edges()` walks them the way `MultiEdgeView` does.
// Ink/Stitch's fill routing depends on that order, so do not "tidy" it.

import { GraphError } from './errors';

/** A fill-graph node: an (x, y) pair in px. */
export type Node = readonly [number, number];

/**
 * String identity of a Node. Python compares float tuples with `==`, so `-0.0` and `0.0` are one
 * node: `-0` is written as `0`. Other numbers use JS's shortest round-trip form.
 */
export function nodeKey(n: Node): string {
  const x = n[0] === 0 ? 0 : n[0];
  const y = n[1] === 0 ? 0 : n[1];
  return `${x},${y}`;
}

/** An edge key: networkx accepts any hashable; we use the string and integer keys it is used with. */
export type EdgeKey = string | number;

type KeyDict<E> = Map<EdgeKey, E>;

export class MultiGraph<N, E extends object> {
  /** node key -> the first node object inserted under it (as a Python dict keeps its first key), and its data. */
  private readonly node = new Map<string, { node: N; data: Record<string, unknown> }>();
  /** `_adj[u][v]` is a key dict shared by `u -> v` and `v -> u`. */
  private readonly adj = new Map<string, Map<string, KeyDict<E>>>();

  constructor(readonly keyOf: (n: N) => string) {}

  addNode(n: N, data?: Record<string, unknown>): void {
    const k = this.keyOf(n);
    const entry = this.node.get(k);
    if (entry === undefined) {
      this.node.set(k, { node: n, data: { ...data } });
      this.adj.set(k, new Map());
    } else if (data !== undefined) {
      Object.assign(entry.data, data);
    }
  }

  hasNode(n: N): boolean {
    return this.node.has(this.keyOf(n));
  }

  nodeData(n: N): Record<string, unknown> {
    const entry = this.node.get(this.keyOf(n));
    if (entry === undefined) throw new GraphError('node is not in the graph');
    return entry.data;
  }

  /** Nodes in insertion order. */
  nodes(): N[] {
    return [...this.node.values()].map((e) => e.node);
  }

  numberOfNodes(): number {
    return this.node.size;
  }

  numberOfEdges(): number {
    let twice = 0;
    for (const [uk, nbrs] of this.adj) {
      for (const [vk, kd] of nbrs) twice += uk === vk ? 2 * kd.size : kd.size;
    }
    return twice / 2;
  }

  /** networkx `is_empty`: no edges at all (a node with a self-loop is not empty). */
  isEmpty(): boolean {
    for (const nbrs of this.adj.values()) if (nbrs.size > 0) return false;
    return true;
  }

  /** The unused key networkx's `new_edge_key` picks: the pair's key count, bumped until unused. */
  private newEdgeKey(uk: string, vk: string): number {
    const kd = this.adj.get(uk)?.get(vk);
    if (kd === undefined) return 0;
    let key = kd.size;
    while (kd.has(key)) key += 1;
    return key;
  }

  /**
   * Adds an edge, adding missing nodes first (u, then v). Re-adding an existing `(u, v, key)`
   * updates its data in place and keeps its position. Returns the key.
   */
  addEdge(u: N, v: N, key?: EdgeKey, data?: E): EdgeKey {
    this.addNode(u);
    this.addNode(v);
    const uk = this.keyOf(u);
    const vk = this.keyOf(v);
    const k = key ?? this.newEdgeKey(uk, vk);
    const uAdj = this.adj.get(uk)!;
    const kd = uAdj.get(vk);
    if (kd !== undefined) {
      const dd = kd.get(k) ?? ({} as E);
      Object.assign(dd, data);
      kd.set(k, dd);
    } else {
      const dd = {} as E;
      Object.assign(dd, data);
      const fresh: KeyDict<E> = new Map([[k, dd]]);
      uAdj.set(vk, fresh);
      this.adj.get(vk)!.set(uk, fresh);
    }
    return k;
  }

  /** Deletes one edge; drops the neighbour from both adjacency maps when it was the pair's last key. */
  removeEdge(u: N, v: N, key: EdgeKey): void {
    const uk = this.keyOf(u);
    const vk = this.keyOf(v);
    const kd = this.adj.get(uk)?.get(vk);
    if (kd === undefined || !kd.delete(key)) {
      throw new GraphError('the edge is not in the graph');
    }
    if (kd.size === 0) {
      this.adj.get(uk)!.delete(vk);
      if (uk !== vk) this.adj.get(vk)!.delete(uk);
    }
  }

  /** `remove_edges_from`: edges that are not in the graph are ignored. */
  removeEdgesFrom(edges: Iterable<readonly [N, N, EdgeKey]>): void {
    for (const [u, v, key] of edges) {
      if (this.hasEdge(u, v, key)) this.removeEdge(u, v, key);
    }
  }

  hasEdge(u: N, v: N, key?: EdgeKey): boolean {
    const kd = this.adj.get(this.keyOf(u))?.get(this.keyOf(v));
    if (kd === undefined) return false;
    return key === undefined ? true : kd.has(key);
  }

  edgeData(u: N, v: N, key: EdgeKey): E {
    const dd = this.adj.get(this.keyOf(u))?.get(this.keyOf(v))?.get(key);
    if (dd === undefined) throw new GraphError('the edge is not in the graph');
    return dd;
  }

  /** The keys of the parallel edges between u and v, in insertion order (empty when not adjacent). */
  keys(u: N, v: N): EdgeKey[] {
    const kd = this.adj.get(this.keyOf(u))?.get(this.keyOf(v));
    return kd === undefined ? [] : [...kd.keys()];
  }

  /** Neighbours of n in adjacency (insertion) order. */
  neighbors(n: N): N[] {
    const nbrs = this.adj.get(this.keyOf(n));
    if (nbrs === undefined) throw new GraphError('node is not in the graph');
    return [...nbrs.keys()].map((k) => this.node.get(k)!.node);
  }

  /**
   * `edges(nbunch, keys=True, data=True)`: for each node n in node order (or nbunch order, skipping
   * unknown nodes), for each neighbour in adjacency order, for each key. An undirected edge is
   * reported once, from the first node visited. The data object is the live one.
   */
  edges(nbunch?: readonly N[]): [N, N, EdgeKey, E][] {
    const out: [N, N, EdgeKey, E][] = [];
    const seen = new Set<string>();
    const start: Iterable<N> =
      nbunch === undefined ? this.nodes() : nbunch.filter((n) => this.adj.has(this.keyOf(n)));
    for (const n of start) {
      const nk = this.keyOf(n);
      for (const [vk, kd] of this.adj.get(nk)!) {
        if (seen.has(vk)) continue;
        const nbr = this.node.get(vk)!.node;
        for (const [key, dd] of kd) out.push([n, nbr, key, dd]);
      }
      seen.add(nk);
    }
    return out;
  }

  /** Sum of key counts over neighbours; a self-loop counts 2. */
  degree(n: N): number {
    const nk = this.keyOf(n);
    const nbrs = this.adj.get(nk);
    if (nbrs === undefined) throw new GraphError('node is not in the graph');
    let deg = 0;
    for (const kd of nbrs.values()) deg += kd.size;
    const loop = nbrs.get(nk);
    return loop === undefined ? deg : deg + loop.size;
  }

  /**
   * networkx `G.copy()`: all nodes in order, then every `(u, v, key)` seen from each side of
   * `_adj` (so a later duplicate is a no-op update). The adjacency order of a copy can differ
   * from the original's; this reproduces that.
   */
  copy(): MultiGraph<N, E> {
    const g = new MultiGraph<N, E>(this.keyOf);
    for (const { node, data } of this.node.values()) g.addNode(node, data);
    for (const [uk, nbrs] of this.adj) {
      const u = this.node.get(uk)!.node;
      for (const [vk, kd] of nbrs) {
        const v = this.node.get(vk)!.node;
        for (const [key, dd] of kd) g.addEdge(u, v, key, dd);
      }
    }
    return g;
  }

  /**
   * networkx `MultiGraph(G)` (`from_dict_of_dicts`): nodes in order, then each pair's keys once,
   * from the side visited first. In networkx 3.6.1 this gives the same adjacency as `copy()`.
   */
  static fromGraph<N, E extends object>(src: MultiGraph<N, E>): MultiGraph<N, E> {
    const g = new MultiGraph<N, E>(src.keyOf);
    for (const { node } of src.node.values()) g.addNode(node);
    const seen = new Set<string>();
    for (const [uk, nbrs] of src.adj) {
      const u = src.node.get(uk)!.node;
      for (const [vk, kd] of nbrs) {
        if (seen.has(`${uk}\u0000${vk}`)) continue;
        const v = src.node.get(vk)!.node;
        for (const [key, dd] of kd) g.addEdge(u, v, key, dd);
        seen.add(`${vk}\u0000${uk}`);
      }
    }
    for (const { node, data } of src.node.values()) g.addNode(node, data);
    return g;
  }

  /**
   * networkx `compose(G, H)`: nodes of g then new nodes of h (data merged, h wins); edges of g
   * then h, keys preserved and data merged.
   */
  static compose<N, E extends object>(g: MultiGraph<N, E>, h: MultiGraph<N, E>): MultiGraph<N, E> {
    const r = new MultiGraph<N, E>(g.keyOf);
    for (const src of [g, h]) {
      for (const { node, data } of src.node.values()) r.addNode(node, data);
    }
    for (const src of [g, h]) {
      for (const [u, v, key, dd] of src.edges()) r.addEdge(u, v, key, dd);
    }
    return r;
  }
}
