// Ported from networkx 3.6.1 networkx/algorithms/matching.py (max_weight_matching) (BSD-3-Clause)
// Copyright (C) 2004-2025, NetworkX Developers
// Aric Hagberg <hagberg@lanl.gov>, Dan Schult <dschult@colgate.edu>, Pieter Swart <swart@lanl.gov>
//
// Edmonds' blossom algorithm for maximum-weight matching (Van Rantwijk's implementation, after
// Galil 1986). Ported literally, including dict iteration order (a JS Map keeps insertion order as
// a Python dict does), because the choice among equal-weight matchings depends on it. The
// `assert` statements are dropped except `verifyOptimum`, which networkx runs for integer weights.

import { GraphError } from './errors';

export interface WeightData {
  weight?: number;
}

/**
 * A minimal networkx `Graph`: simple, undirected, nodes and each adjacency map in insertion order.
 * Re-adding an edge updates its data in place and keeps its position.
 */
export class SimpleWeightedGraph<N, D extends WeightData = WeightData> {
  private readonly index = new Map<string, number>();
  private readonly list: N[] = [];
  private readonly adj: Map<number, D>[] = [];

  constructor(readonly keyOf: (n: N) => string) {}

  addNode(n: N): number {
    const k = this.keyOf(n);
    let i = this.index.get(k);
    if (i === undefined) {
      i = this.list.length;
      this.index.set(k, i);
      this.list.push(n);
      this.adj.push(new Map());
    }
    return i;
  }

  addEdge(u: N, v: N, data: D): void {
    const i = this.addNode(u);
    const j = this.addNode(v);
    const dd = this.adj[i]!.get(j) ?? ({} as D);
    Object.assign(dd, data);
    this.adj[i]!.set(j, dd);
    this.adj[j]!.set(i, dd);
  }

  /** Nodes in insertion order. */
  nodes(): N[] {
    return [...this.list];
  }

  neighbors(n: N): N[] {
    const i = this.index.get(this.keyOf(n));
    if (i === undefined) throw new GraphError('node is not in the graph');
    return [...this.adj[i]!.keys()].map((j) => this.list[j]!);
  }

  edgeData(u: N, v: N): D {
    const i = this.index.get(this.keyOf(u));
    const j = this.index.get(this.keyOf(v));
    const dd = i === undefined || j === undefined ? undefined : this.adj[i]!.get(j);
    if (dd === undefined) throw new GraphError('the edge is not in the graph');
    return dd;
  }

  /**
   * Index view for `maxWeightMatching` (node count, per-index neighbours with weights, and
   * `G.edges(data=True)`). Public only so this module's function can read it; not part of the
   * graph's API, and nothing outside this file calls it (#32).
   *
   * @internal
   */
  indexed(): { n: number; nbrs: [number, number][][]; edges: [number, number, number][] } {
    const nbrs = this.adj.map((m) =>
      [...m].map(([j, d]) => [j, d.weight ?? 1] as [number, number]),
    );
    const edges: [number, number, number][] = [];
    // `G.edges(data=True)`: each node in order, neighbours not yet visited as a source.
    for (let i = 0; i < this.adj.length; i++) {
      for (const [j, d] of this.adj[i]!) if (j >= i) edges.push([i, j, d.weight ?? 1]);
    }
    return { n: this.list.length, nbrs, edges };
  }
}

class Blossom {
  childs: V[] = [];
  edges: [number, number][] = [];
  mybestedges: [number, number][] | null = null;

  /** The blossom's leaf vertices, in the order networkx's generator yields them. */
  leaves(): number[] {
    const out: number[] = [];
    const stack: V[] = [...this.childs];
    while (stack.length > 0) {
      const t = stack.pop()!;
      if (t instanceof Blossom) stack.push(...t.childs);
      else out.push(t);
    }
    return out;
  }
}

/** A top-level blossom: a vertex (its index in the graph) or a non-trivial Blossom. */
type V = number | Blossom;
type Edge = [number, number];

/**
 * networkx `max_weight_matching(G, maxcardinality)` (matching.py:321). Returns each matched pair
 * once, in the order networkx's `matching_dict_to_set` visits `mate`.
 */
export function maxWeightMatching<N, D extends WeightData>(
  g: SimpleWeightedGraph<N, D>,
  maxCardinality = false,
): [N, N][] {
  const nodes = g.nodes();
  const { n: nNodes, nbrs, edges: allEdges } = g.indexed();
  if (nNodes === 0) return [];

  // weight of the (i, j) edge, for the slack function: adjacency lookups by index
  const wmap: Map<number, number>[] = nbrs.map((l) => new Map(l));
  const gnodes: number[] = nodes.map((_, i) => i);

  let maxweight = 0;
  let allinteger = true;
  for (const [i, j, wt] of allEdges) {
    if (i !== j && wt > maxweight) maxweight = wt;
    // networkx tests the type (`type(wt) in (int, long)`); weights here are numbers, so a float
    // that happens to be whole (2.0) counts as an integer. Harmless: the integer path only halves
    // slack with floor and runs verifyOptimum, both exact for whole numbers (#32).
    allinteger = allinteger && Number.isInteger(wt);
  }

  const mate = new Map<number, number>();
  const label = new Map<V, number | null>();
  const labeledge = new Map<V, Edge | null>();
  const inblossom = new Map<number, V>(gnodes.map((v) => [v, v]));
  const blossomparent = new Map<V, Blossom | null>(gnodes.map((v) => [v, null]));
  const blossombase = new Map<V, number>(gnodes.map((v) => [v, v]));
  const bestedge = new Map<V, Edge | null>();
  const dualvar = new Map<number, number>(gnodes.map((v) => [v, maxweight]));
  const blossomdual = new Map<Blossom, number>();
  const allowedge = new Set<string>();
  const queue: number[] = [];

  const lab = (x: V): number | null => label.get(x) ?? null;
  const ek = (v: number, w: number) => `${v},${w}`;
  const setAllowed = (v: number, w: number) => {
    allowedge.add(ek(v, w));
    allowedge.add(ek(w, v));
  };
  const par = (x: V): Blossom | null => blossomparent.get(x) ?? null;

  // 2 * slack of edge (v, w) (does not work inside blossoms).
  const slack = (v: number, w: number): number =>
    dualvar.get(v)! + dualvar.get(w)! - 2 * (wmap[v]!.get(w) ?? 1);

  // Assign label t to the top-level blossom containing vertex w, coming through an edge from v.
  const assignLabel = (w: number, t: number, v: number | null): void => {
    const b = inblossom.get(w)!;
    label.set(w, t);
    label.set(b, t);
    const le: Edge | null = v !== null ? [v, w] : null;
    labeledge.set(w, le);
    labeledge.set(b, le);
    bestedge.set(w, null);
    bestedge.set(b, null);
    if (t === 1) {
      // b became an S-vertex/blossom; add it(s vertices) to the queue.
      if (b instanceof Blossom) queue.push(...b.leaves());
      else queue.push(b);
    } else if (t === 2) {
      // b became a T-vertex/blossom; assign label S to its mate.
      const base = blossombase.get(b)!;
      assignLabel(mate.get(base)!, 1, base);
    }
  };

  // Trace back from v and w to discover either a new blossom or an augmenting path. Returns the
  // base vertex of the new blossom, or null if an augmenting path was found.
  const scanBlossom = (v0: number, w0: number): number | null => {
    const path: V[] = [];
    let base: number | null = null;
    let v: number | null = v0;
    let w: number | null = w0;
    while (v !== null) {
      let b: V = inblossom.get(v)!;
      if ((label.get(b)! & 4) !== 0) {
        base = blossombase.get(b)!;
        break;
      }
      path.push(b);
      label.set(b, 5);
      const le: Edge | null = labeledge.get(b) ?? null;
      if (le === null) {
        // The base of blossom b is single; stop tracing this path.
        v = null;
      } else {
        v = le[0];
        b = inblossom.get(v)!;
        // b is a T-blossom; trace one more step back.
        v = labeledge.get(b)![0];
      }
      // Swap v and w so that we alternate between both paths.
      if (w !== null) {
        const t: number | null = v;
        v = w;
        w = t;
      }
    }
    for (const b of path) label.set(b, 1);
    return base;
  };

  // Construct a new blossom with given base, through S-vertices v and w.
  const addBlossom = (base: number, v0: number, w0: number): void => {
    let v = v0;
    let w = w0;
    const bb = inblossom.get(base)!;
    let bv = inblossom.get(v)!;
    let bw = inblossom.get(w)!;
    const b = new Blossom();
    blossombase.set(b, base);
    blossomparent.set(b, null);
    blossomparent.set(bb, b);
    const path: V[] = (b.childs = []);
    const edgs: Edge[] = (b.edges = [[v, w]]);
    // Trace back from v to base.
    while (bv !== bb) {
      blossomparent.set(bv, b);
      path.push(bv);
      edgs.push(labeledge.get(bv)!);
      v = labeledge.get(bv)![0];
      bv = inblossom.get(v)!;
    }
    path.push(bb);
    path.reverse();
    edgs.reverse();
    // Trace back from w to base.
    while (bw !== bb) {
      blossomparent.set(bw, b);
      path.push(bw);
      const le = labeledge.get(bw)!;
      edgs.push([le[1], le[0]]);
      w = le[0];
      bw = inblossom.get(w)!;
    }
    label.set(b, 1);
    labeledge.set(b, labeledge.get(bb) ?? null);
    blossomdual.set(b, 0);
    // Relabel vertices.
    for (const leaf of b.leaves()) {
      if (lab(inblossom.get(leaf)!) === 2) queue.push(leaf);
      inblossom.set(leaf, b);
    }
    // Compute b.mybestedges.
    const bestedgeto = new Map<V, Edge>();
    for (const sub of path) {
      let nblist: Edge[];
      if (sub instanceof Blossom) {
        if (sub.mybestedges !== null) {
          nblist = sub.mybestedges;
          sub.mybestedges = null;
        } else {
          nblist = [];
          for (const lv of sub.leaves()) {
            for (const [x] of nbrs[lv]!) if (lv !== x) nblist.push([lv, x]);
          }
        }
      } else {
        nblist = [];
        for (const [x] of nbrs[sub]!) if (sub !== x) nblist.push([sub, x]);
      }
      for (const k of nblist) {
        let [i, j] = k;
        if (inblossom.get(j) === b) [i, j] = [j, i];
        const bj = inblossom.get(j)!;
        if (
          bj !== b &&
          label.get(bj) === 1 &&
          (!bestedgeto.has(bj) || slack(i, j) < slack(...bestedgeto.get(bj)!))
        ) {
          bestedgeto.set(bj, k);
        }
      }
      // Forget about least-slack edge of the subblossom.
      bestedge.set(sub, null);
    }
    b.mybestedges = [...bestedgeto.values()];
    // Select bestedge[b].
    let mybestedge: Edge | null = null;
    let mybestslack = 0;
    bestedge.set(b, null);
    for (const k of b.mybestedges) {
      const kslack = slack(...k);
      if (mybestedge === null || kslack < mybestslack) {
        mybestedge = k;
        mybestslack = kslack;
      }
    }
    bestedge.set(b, mybestedge);
  };

  // Expand the given top-level blossom (networkx's trampoline, kept as a stack of generators).
  const expandBlossom = (b0: Blossom, endstage: boolean): void => {
    function* recurse(b: Blossom): Generator<Blossom, void, undefined> {
      // Convert sub-blossoms into top-level blossoms.
      for (const s of b.childs) {
        blossomparent.set(s, null);
        if (s instanceof Blossom) {
          if (endstage && blossomdual.get(s) === 0) {
            yield s;
          } else {
            for (const v of s.leaves()) inblossom.set(v, s);
          }
        } else {
          inblossom.set(s, s);
        }
      }
      // If we expand a T-blossom during a stage, its sub-blossoms must be relabeled.
      if (!endstage && label.get(b) === 2) {
        const entrychild = inblossom.get(labeledge.get(b)![1])!;
        let j = b.childs.indexOf(entrychild);
        let jstep: number;
        if ((j & 1) !== 0) {
          j -= b.childs.length;
          jstep = 1;
        } else {
          jstep = -1;
        }
        let [v, w] = labeledge.get(b)!;
        while (j !== 0) {
          // Relabel the T-sub-blossom.
          let p: number;
          let q: number;
          if (jstep === 1) [p, q] = b.edges.at(j)!;
          else [q, p] = b.edges.at(j - 1)!;
          label.set(w, null);
          label.set(q, null);
          assignLabel(w, 2, v);
          // Step to the next S-sub-blossom and note its forward edge.
          setAllowed(p, q);
          j += jstep;
          if (jstep === 1) [v, w] = b.edges.at(j)!;
          else [w, v] = b.edges.at(j - 1)!;
          // Step to the next T-sub-blossom.
          setAllowed(v, w);
          j += jstep;
        }
        // Relabel the base T-sub-blossom WITHOUT stepping through to its mate.
        const bw = b.childs.at(j)!;
        label.set(w, 2);
        label.set(bw, 2);
        labeledge.set(w, [v, w]);
        labeledge.set(bw, [v, w]);
        bestedge.set(bw, null);
        // Continue along the blossom until we get back to entrychild.
        j += jstep;
        while (b.childs.at(j) !== entrychild) {
          const bv = b.childs.at(j)!;
          if (label.get(bv) === 1) {
            j += jstep;
            continue;
          }
          let vv: number;
          if (bv instanceof Blossom) {
            // Python's `for v in leaves: if label.get(v): break` leaves v at the last leaf if none match.
            const lv = bv.leaves();
            vv = lv[lv.length - 1]!;
            for (const x of lv) {
              if (label.get(x)) {
                vv = x;
                break;
              }
            }
          } else {
            vv = bv;
          }
          // If the sub-blossom contains a reachable vertex, assign label T to it.
          if (label.get(vv)) {
            label.set(vv, null);
            label.set(mate.get(blossombase.get(bv)!)!, null);
            assignLabel(vv, 2, labeledge.get(vv)![0]);
          }
          j += jstep;
        }
      }
      // Remove the expanded blossom entirely.
      label.delete(b);
      labeledge.delete(b);
      bestedge.delete(b);
      blossomparent.delete(b);
      blossombase.delete(b);
      blossomdual.delete(b);
    }
    const stack = [recurse(b0)];
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const r = top.next();
      if (r.done) stack.pop();
      else stack.push(recurse(r.value));
    }
  };

  // Swap matched/unmatched edges over an alternating path through blossom b between v and the base.
  const augmentBlossom = (b0: Blossom, v0: number): void => {
    function* recurse(b: Blossom, v: number): Generator<[Blossom, number], void, undefined> {
      // Bubble up through the blossom tree from vertex v to an immediate sub-blossom of b.
      let t: V = v;
      while (par(t) !== b) t = par(t)!;
      if (t instanceof Blossom) yield [t, v];
      const i = b.childs.indexOf(t);
      let j = i;
      let jstep: number;
      if ((i & 1) !== 0) {
        j -= b.childs.length;
        jstep = 1;
      } else {
        jstep = -1;
      }
      // Move along the blossom until we get to the base.
      while (j !== 0) {
        j += jstep;
        t = b.childs.at(j)!;
        let w: number;
        let x: number;
        if (jstep === 1) [w, x] = b.edges.at(j)!;
        else [x, w] = b.edges.at(j - 1)!;
        if (t instanceof Blossom) yield [t, w];
        j += jstep;
        t = b.childs.at(j)!;
        if (t instanceof Blossom) yield [t, x];
        // Match the edge connecting those sub-blossoms.
        mate.set(w, x);
        mate.set(x, w);
      }
      // Rotate the list of sub-blossoms to put the new base at the front.
      b.childs = [...b.childs.slice(i), ...b.childs.slice(0, i)];
      b.edges = [...b.edges.slice(i), ...b.edges.slice(0, i)];
      blossombase.set(b, blossombase.get(b.childs[0]!)!);
    }
    const stack = [recurse(b0, v0)];
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const r = top.next();
      if (r.done) stack.pop();
      else stack.push(recurse(...r.value));
    }
  };

  // Swap matched/unmatched edges over an alternating path between two single vertices.
  const augmentMatching = (v: number, w: number): void => {
    for (const [s0, j0] of [
      [v, w],
      [w, v],
    ] as const) {
      let s = s0;
      let j = j0;
      for (;;) {
        const bs = inblossom.get(s)!;
        if (bs instanceof Blossom) augmentBlossom(bs, s);
        mate.set(s, j);
        const le = labeledge.get(bs) ?? null;
        if (le === null) break;
        const t = le[0];
        const bt = inblossom.get(t)!;
        // Trace one more step back.
        [s, j] = labeledge.get(bt)!;
        if (bt instanceof Blossom) augmentBlossom(bt, j);
        mate.set(j, s);
      }
    }
  };

  // Verify that the optimum solution has been reached (networkx runs this for integer weights).
  const verifyOptimum = (): void => {
    const fail = (): never => {
      throw new GraphError('max_weight_matching: optimum verification failed');
    };
    const duals = [...dualvar.values()];
    const vdualoffset = maxCardinality ? Math.max(0, -Math.min(...duals)) : 0;
    if (Math.min(...duals) + vdualoffset < 0) fail();
    if (blossomdual.size > 0 && Math.min(...blossomdual.values()) < 0) fail();
    for (const [i, j, wt] of allEdges) {
      if (i === j) continue;
      let s = dualvar.get(i)! + dualvar.get(j)! - 2 * wt;
      const iblossoms: V[] = [i];
      const jblossoms: V[] = [j];
      while (par(iblossoms[iblossoms.length - 1]!) !== null) {
        iblossoms.push(par(iblossoms[iblossoms.length - 1]!)!);
      }
      while (par(jblossoms[jblossoms.length - 1]!) !== null) {
        jblossoms.push(par(jblossoms[jblossoms.length - 1]!)!);
      }
      iblossoms.reverse();
      jblossoms.reverse();
      for (let k = 0; k < Math.min(iblossoms.length, jblossoms.length); k++) {
        const bi = iblossoms[k]!;
        if (bi !== jblossoms[k]) break;
        s += 2 * blossomdual.get(bi as Blossom)!;
      }
      if (s < 0) fail();
      if (mate.get(i) === j || mate.get(j) === i) {
        if (mate.get(i) !== j || mate.get(j) !== i) fail();
        if (s !== 0) fail();
      }
    }
    for (const v of gnodes) {
      if (!mate.has(v) && dualvar.get(v)! + vdualoffset !== 0) fail();
    }
    for (const [b, z] of blossomdual) {
      if (z > 0) {
        if (b.edges.length % 2 !== 1) fail();
        for (let k = 1; k < b.edges.length; k += 2) {
          const [i, j] = b.edges[k]!;
          if (mate.get(i) !== j || mate.get(j) !== i) fail();
        }
      }
    }
  };

  // Main loop: continue until no further improvement is possible.
  for (;;) {
    // Each iteration is a "stage": it finds an augmenting path and uses it to improve the matching.
    label.clear();
    labeledge.clear();
    bestedge.clear();
    for (const b of blossomdual.keys()) b.mybestedges = null;
    allowedge.clear();
    queue.length = 0;
    // Label single blossoms/vertices with S and put them in the queue.
    for (const v of gnodes) {
      if (!mate.has(v) && lab(inblossom.get(v)!) === null) assignLabel(v, 1, null);
    }
    let augmented = false;
    for (;;) {
      // Each iteration is a "substage": find an augmenting path, or pump slack out of the duals.
      while (queue.length > 0 && !augmented) {
        const v = queue.pop()!;
        for (const [w] of nbrs[v]!) {
          if (w === v) continue; // ignore self-loops
          const bv = inblossom.get(v)!;
          const bw = inblossom.get(w)!;
          if (bv === bw) continue; // internal to a blossom
          let kslack = 0;
          if (!allowedge.has(ek(v, w))) {
            kslack = slack(v, w);
            if (kslack <= 0) setAllowed(v, w);
          }
          if (allowedge.has(ek(v, w))) {
            if (lab(bw) === null) {
              // (C1) w is a free vertex; label w with T and its mate with S.
              assignLabel(w, 2, v);
            } else if (lab(bw) === 1) {
              // (C2) w is an S-vertex (not in the same blossom): new blossom or augmenting path.
              const base = scanBlossom(v, w);
              if (base !== null) {
                addBlossom(base, v, w);
              } else {
                augmentMatching(v, w);
                augmented = true;
                break;
              }
            } else if (lab(w) === null) {
              // w is inside a T-blossom but not yet reached from outside the blossom.
              label.set(w, 2);
              labeledge.set(w, [v, w]);
            }
          } else if (lab(bw) === 1) {
            // Keep track of the least-slack non-allowable edge to a different S-blossom.
            const be = bestedge.get(bv) ?? null;
            if (be === null || kslack < slack(...be)) bestedge.set(bv, [v, w]);
          } else if (lab(w) === null) {
            // w is a free vertex (or unreached inside a T-blossom) we cannot reach yet.
            const be = bestedge.get(w) ?? null;
            if (be === null || kslack < slack(...be)) bestedge.set(w, [v, w]);
          }
        }
      }
      if (augmented) break;

      // No augmenting path under these constraints; compute delta and reduce slack.
      let deltatype = -1;
      let delta = 0;
      let deltaedge: Edge | null = null;
      let deltablossom: Blossom | null = null;
      // delta1: the minimum value of any vertex dual.
      if (!maxCardinality) {
        deltatype = 1;
        delta = Math.min(...dualvar.values());
      }
      // delta2: the minimum slack on any edge between an S-vertex and a free vertex.
      for (const v of gnodes) {
        const be = bestedge.get(v) ?? null;
        if (lab(inblossom.get(v)!) === null && be !== null) {
          const d = slack(...be);
          if (deltatype === -1 || d < delta) {
            delta = d;
            deltatype = 2;
            deltaedge = be;
          }
        }
      }
      // delta3: half the minimum slack on any edge between a pair of S-blossoms.
      for (const b of blossomparent.keys()) {
        const be = bestedge.get(b) ?? null;
        if (par(b) === null && lab(b) === 1 && be !== null) {
          const kslack = slack(...be);
          const d = allinteger ? Math.floor(kslack / 2) : kslack / 2;
          if (deltatype === -1 || d < delta) {
            delta = d;
            deltatype = 3;
            deltaedge = be;
          }
        }
      }
      // delta4: minimum z variable of any T-blossom.
      for (const [b, z] of blossomdual) {
        if (par(b) === null && lab(b) === 2 && (deltatype === -1 || z < delta)) {
          delta = z;
          deltatype = 4;
          deltablossom = b;
        }
      }
      if (deltatype === -1) {
        // Max-cardinality optimum reached; do a final delta update to make it verifiable.
        deltatype = 1;
        delta = Math.max(0, Math.min(...dualvar.values()));
      }
      // Update dual variables according to delta.
      for (const v of gnodes) {
        const l = lab(inblossom.get(v)!);
        if (l === 1) dualvar.set(v, dualvar.get(v)! - delta);
        else if (l === 2) dualvar.set(v, dualvar.get(v)! + delta);
      }
      for (const b of [...blossomdual.keys()]) {
        if (par(b) === null) {
          if (lab(b) === 1) blossomdual.set(b, blossomdual.get(b)! + delta);
          else if (lab(b) === 2) blossomdual.set(b, blossomdual.get(b)! - delta);
        }
      }
      // Take action at the point where minimum delta occurred.
      if (deltatype === 1) {
        break; // optimum reached
      } else if (deltatype === 2 || deltatype === 3) {
        const [v, w] = deltaedge!;
        setAllowed(v, w);
        queue.push(v);
      } else {
        expandBlossom(deltablossom!, false);
      }
    }
    if (!augmented) break;
    // End of a stage; expand all S-blossoms which have zero dual.
    for (const b of [...blossomdual.keys()]) {
      if (!blossomdual.has(b)) continue; // already expanded
      if (par(b) === null && lab(b) === 1 && blossomdual.get(b) === 0) expandBlossom(b, true);
    }
  }
  if (allinteger) verifyOptimum();

  // matching_dict_to_set
  const out: [N, N][] = [];
  const seen = new Set<string>();
  for (const [u, v] of mate) {
    if (seen.has(ek(v, u)) || seen.has(ek(u, v))) continue;
    seen.add(ek(u, v));
    out.push([nodes[u]!, nodes[v]!]);
  }
  return out;
}
